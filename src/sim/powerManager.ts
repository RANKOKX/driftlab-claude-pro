import type { ElectricSpec, MotorPlace } from '../vehicles/types';
import { EMotor, HvBattery } from './electric';
import { RPM_TO_RAD, clamp, smoothstep } from './math';

/** Comportement choisi par le conducteur d'une hybride. */
export type HybridMode = 'auto' | 'electrique' | 'sport' | 'recharge';
export const MODES: HybridMode[] = ['auto', 'electrique', 'sport', 'recharge'];

export interface PowerIn {
  on: boolean; // contact mis
  throttle: number;
  brake: number;
  speed: number; // m/s, signée
  reverse: boolean;
  neutral: boolean;
  /** Vitesses (rad/s) : vilebrequin, entrée de boîte, couronnes, écarts des planétaires (demi-différence). */
  crank: number;
  input: number;
  carrierF: number;
  carrierR: number;
  halfF: number;
  halfR: number;
  radius: number; // m, roue
  mass: number;
  engineRunning: boolean;
  idle: number; // tr/min
  limiter: number;
  /** Rapport global engagé (0 au point mort) et couple maximal du moteur thermique en ce moment (N·m). */
  ratio: number;
  engineMax: number;
  /** Couple de freinage hydraulique total pédale à fond (N·m aux roues), part avant. */
  brakeFull: number;
  brakeFront: number;
  absActive: boolean;
  /** Lacet voulu moins lacet mesuré (rad/s, > 0 : il faut tourner davantage à gauche). */
  yawError: number;
  /** Antipatinage : couple gardé sur chaque pont (0..1). */
  keepF: number;
  keepR: number;
  /** Même chose au freinage : part de récupération permise sur chaque pont, réduite dès que ses roues glissent. */
  safeF: number;
  safeR: number;
}

export interface PowerUnit {
  place: MotorPlace;
  ratio: number;
  count: 1 | 2;
  motors: EMotor[];
}

/**
 * Calculateur de puissance d'une voiture électrique ou hybride. À chaque instant il décide qui pousse : moteur thermique, moteurs électriques
 * ou les deux ; il récupère l'énergie au lever de pied et au freinage, et ne demande jamais à la batterie plus qu'elle ne peut donner.
 */
export class PowerManager {
  readonly battery: HvBattery;
  readonly units: PowerUnit[];
  mode: HybridMode = 'auto';
  /** Récupération au lever de pied selon le mode de conduite. */
  liftScale = 1;
  /** Pont électrique mis au repos (deux roues motrices), et ponts à parts égales (quatre roues bloquées). */
  rest: MotorPlace | null = null;
  even = false;
  /** Le moteur thermique est-il demandé ? */
  engineOn: boolean;
  /** Accélérateur transmis au moteur thermique (0..1). */
  pedal = 0;
  /** Couples appliqués (N·m) : sur le vilebrequin, à l'entrée de la boîte, sur chaque couronne ; écarts gauche/droite des moteurs jumelés. */
  crank = 0;
  input = 0;
  front = 0;
  rear = 0;
  apartF = 0;
  apartR = 0;
  /** Part du freinage de chaque essieu faite par les moteurs (0..1). */
  regenF = 0;
  regenR = 0;
  /** Puissance électrique totale (W, > 0 : la batterie se vide). */
  power = 0;
  /** Courant demandé par le réseau 12 V (W). */
  aux = 0;
  /** Part de puissance permise : 1 en bonne santé, moins en mode secours après un choc. */
  limp = 1;
  /** Attente avant que le calculateur referme les relais ouverts par un choc (s). */
  private rearm = 0;
  private timer = 0;
  private held = 0;
  private closing = 0;
  private readonly thermal: boolean;

  constructor(readonly spec: ElectricSpec, thermal: boolean) {
    this.thermal = thermal;
    this.battery = new HvBattery(spec.battery);
    this.units = spec.motors.map((m) => ({ place: m.place, ratio: m.ratio, count: m.count, motors: Array.from({ length: m.count }, () => new EMotor(m, spec.battery.volts)) }));
    this.engineOn = false;
  }

  get ready(): boolean {
    return this.battery.live;
  }
  unit(place: MotorPlace): PowerUnit | undefined {
    return this.units.find((u) => u.place === place);
  }
  /** Inertie des rotors ramenée à la couronne (kg·m²) ; 0 si les moteurs sont jumelés (chacun tourne avec sa roue). */
  inertia(place: MotorPlace): number {
    const u = this.unit(place);
    return u ? u.count * u.motors[0].spec.inertia * u.ratio * u.ratio : 0;
  }
  twin(place: MotorPlace): number {
    const u = this.unit(place);
    return u && u.count === 2 ? 0.5 * u.motors[0].spec.inertia * u.ratio * u.ratio : -1;
  }

  /** Choc violent : la haute tension est coupée, la voiture file en roue libre ; deux secondes plus tard elle repart en mode secours. */
  trip(): void {
    this.battery.cut = true;
    this.rearm = 2;
    this.limp = 0.5;
  }

  private speeds(u: PowerUnit, i: PowerIn): number[] {
    if (u.place === 'vilebrequin') return [i.crank * u.ratio];
    if (u.place === 'boite') return [i.input * u.ratio];
    const [D, S] = u.place === 'avant' ? [i.carrierF, i.halfF] : [i.carrierR, i.halfR];
    return u.count === 2 ? [(D + S) * u.ratio, (D - S) * u.ratio] : [D * u.ratio];
  }

  step(dt: number, i: PowerIn): void {
    const b = this.battery;
    if (b.cut && i.on && this.rearm > 0 && (this.rearm -= dt) <= 0) {
      b.cut = false;
      this.closing = 0;
    }
    // relais principaux : précharge, puis fermeture
    this.closing = i.on ? Math.min(1, this.closing + dt / 0.5) : 0;
    b.closed = this.closing >= 1;
    this.crank = this.input = this.front = this.rear = this.apartF = this.apartR = 0;
    this.regenF = this.regenR = 0;
    this.pedal = i.throttle;
    if (!b.live) {
      // relais en train de se fermer : on attend de savoir qui démarre ; batterie morte : le thermique se débrouille seul
      this.engineOn = this.thermal && i.on && !this.spec.series && this.closing >= 1;
      this.held = 9;
      for (const u of this.units) this.speeds(u, i).forEach((w, k) => u.motors[k].step(dt, 0, w, 0, false));
      this.power = 0;
      b.step(dt, 0);
      return;
    }
    const dir = i.neutral ? 0 : i.reverse ? -1 : 1;
    const v = b.volts;
    const speeds = this.units.map((u) => this.speeds(u, i));
    const limits = this.units.map((u, n) => u.motors.map((m, k) => m.limit(speeds[n][k], v).torque));
    /** Couple maximal de chaque groupe, ramené à la roue. */
    const wheelMax = (u: PowerUnit, n: number): number => (u.place === 'vilebrequin' || u.place === this.rest ? 0 : limits[n].reduce((s, t) => s + t, 0) * u.ratio * (u.place === 'boite' ? Math.abs(i.ratio) : 1));
    const emMax = this.units.reduce((s, u, n) => s + wheelMax(u, n), 0);
    this.decide(dt, i, emMax);

    // ---- demande : accélérateur, lever de pied, frein
    const lifted = 1 - smoothstep(0.02, 0.12, i.throttle);
    const rolling = Math.abs(i.speed);
    const fade = smoothstep(0.8, 3.5, rolling);
    const way = i.speed >= 0 ? 1 : -1;
    const push = this.assist(i);
    // récupération : pied levé, puis tout ce que la pédale de frein demande, dans la limite de l'adhérence et de la batterie
    const lift = this.spec.lift * this.liftScale * i.mass * i.radius * lifted * fade;
    const wantF = i.brake * i.brakeFull * i.brakeFront;
    const wantR = i.brake * i.brakeFull * (1 - i.brakeFront);
    const calm = i.absActive ? 0.4 : 1;
    let demand = 0;
    const want: number[][] = this.units.map((u, n) => {
      const lim = limits[n];
      if (u.place === 'vilebrequin') return [this.crankTorque(i, lim[0], speeds[n][0])];
      const toWheel = u.ratio * (u.place === 'boite' ? Math.abs(i.ratio) : 1);
      if (toWheel === 0 || dir === 0 || u.place === this.rest) return lim.map(() => 0);
      const keep = u.place === 'avant' ? i.keepF : u.place === 'arriere' ? i.keepR : Math.min(i.keepF, i.keepR);
      const mine = wheelMax(u, n) / Math.max(emMax, 1);
      const other = this.units.some((q) => q.place === 'avant') && this.units.some((q) => q.place === 'arriere');
      // deux ponts électriques : l'avant dort à petite charge, il se réveille quand on appuie
      const wake = other && u.place === 'avant' && !this.even && this.rest !== 'arriere' ? smoothstep(0.18, 0.55, i.throttle) * 0.85 + 0.15 : 1;
      let t = push * lim.reduce((s, x) => s + x, 0) * wake * keep * dir;
      const front = u.place === 'avant';
      const share = front ? wantF : wantR;
      const safe = front ? i.safeF : i.safeR;
      const brakeT = Math.min(share, lim.reduce((s, x) => s + x, 0) * toWheel * 0.95) * fade * calm * safe;
      const back = (lift * mine * safe + brakeT) / toWheel;
      if (t === 0 || i.brake > 0.05) t = i.brake > 0.05 ? -back * way : t - back * way;
      else t -= (lift * mine * safe * way) / toWheel;
      if (i.brake > 0.02 && share > 1) {
        const part = clamp(brakeT / share, 0, 1);
        if (front) this.regenF = Math.max(this.regenF, part);
        else this.regenR = Math.max(this.regenR, part);
      }
      if (u.count === 1) return [t];
      // moteurs jumelés : ils tournent la voiture en poussant davantage d'un côté
      const total = lim[0] + lim[1];
      const steerT = clamp(i.yawError * 900 * (i.mass / 1500), -0.45 * total * u.ratio, 0.45 * total * u.ratio) * smoothstep(4, 10, rolling) * (0.3 + 0.7 * Math.abs(push)) / u.ratio;
      const half = 0.5 * t;
      return [clamp(half - 0.5 * steerT, -lim[0], lim[0]), clamp(half + 0.5 * steerT, -lim[1], lim[1])];
    });
    // ---- la batterie fixe la limite : tout le monde réduit d'autant
    this.units.forEach((u, n) => want[n].forEach((t, k) => (demand += t * speeds[n][k] + (t * speeds[n][k] > 0 ? 0.06 : -0.04) * Math.abs(t * speeds[n][k]))));
    demand += this.aux;
    const cap = demand > 0 ? (b.maxOut * this.limp) / Math.max(demand, 1) : b.maxIn / Math.max(-demand, 1);
    const k0 = clamp(cap, 0, 1);
    if (k0 < 1 && demand < 0) {
      this.regenF *= k0;
      this.regenR *= k0;
    }
    let P = this.aux;
    this.units.forEach((u, n) => {
      let sum = 0;
      let gap = 0;
      u.motors.forEach((m, k) => {
        const helps = want[n][k] * speeds[n][k] * demand > 0;
        const T = m.step(dt, want[n][k] * (helps ? k0 : 1), speeds[n][k], v, true);
        P += m.power;
        sum += T;
        gap += k === 0 ? T : -T;
      });
      const eta = sum * speeds[n][0] >= 0 ? 0.975 : 1 / 0.975;
      if (u.place === 'vilebrequin') this.crank += sum * u.ratio;
      else if (u.place === 'boite') this.input += sum * u.ratio * eta;
      else if (u.place === 'avant') {
        this.front += sum * u.ratio * eta;
        this.apartF = u.count === 2 ? gap * u.ratio : 0;
      } else {
        this.rear += sum * u.ratio * eta;
        this.apartR = u.count === 2 ? gap * u.ratio : 0;
      }
    });
    this.power = P;
    b.step(dt, P);
  }

  /** Faut-il le moteur thermique ? Il ne démarre et ne s'arrête jamais plus d'une fois toutes les quelques secondes. */
  private decide(dt: number, i: PowerIn, emMax: number): void {
    if (!this.thermal) {
      this.engineOn = false;
      return;
    }
    this.held += dt;
    const soc = this.battery.soc;
    const can = this.units.some((u) => u.place !== 'vilebrequin' && u.place !== this.rest);
    let want = this.engineOn;
    if (!can) want = true; // le moteur électrique ne peut pas entraîner la voiture seul
    else if (this.spec.series) {
      const need = this.power > 0.75 * this.battery.spec.power;
      if (soc < (this.mode === 'recharge' ? 0.94 : this.mode === 'electrique' ? 0.08 : 0.5) || (need && this.mode !== 'electrique') || this.mode === 'sport') want = true;
      else if (soc > (this.mode === 'recharge' ? 0.97 : this.mode === 'electrique' ? 0.14 : 0.62) && !(need && this.mode !== 'electrique')) want = false;
    } else {
      // force que les moteurs électriques peuvent donner seuls, en part de la demande
      const alone = emMax / Math.max(emMax + i.engineMax * Math.max(Math.abs(i.ratio), 4), 1);
      const limit = clamp(alone * 1.3, 0.2, 0.75);
      const fast = Math.abs(i.speed) > 36;
      if (this.mode === 'sport' || this.mode === 'recharge') want = true;
      else if (this.mode === 'electrique') want = soc < 0.08 || (this.engineOn && soc < 0.14); // batterie seule, tant qu'il en reste
      else if (soc < 0.2 || i.throttle > limit || fast) {
        want = true;
        this.timer = 0;
      } else if (i.throttle < 0.6 * limit && soc > 0.26 && !fast) {
        this.timer += dt;
        if (this.timer > 1.8) want = false;
      }
    }
    if (want !== this.engineOn && (want || this.held > 4)) {
      this.engineOn = want;
      this.held = this.timer = 0;
    }
  }

  /** Part de leur couple que les moteurs électriques donnent pour l'accélérateur du moment (négatif : ils font générateur). */
  private assist(i: PowerIn): number {
    const x = i.throttle;
    const soc = this.battery.soc;
    if (!this.thermal || this.spec.series) return Math.pow(x, 1.25);
    if (!this.engineOn || !i.engineRunning) {
      // seul : la course de pédale utile s'arrête où le thermique prend le relais
      const span = this.mode === 'electrique' ? 1 : 0.62;
      return Math.pow(clamp(x / span, 0, 1), 1.15);
    }
    const low = smoothstep(0.06, 0.16, soc);
    if (this.mode === 'sport') return smoothstep(0.05, 0.75, x) * low;
    const goal = this.mode === 'recharge' ? 0.97 : 0.5;
    const boost = smoothstep(this.mode === 'recharge' ? 0.8 : 0.5, this.mode === 'recharge' ? 1 : 0.92, x) * low;
    const gen = soc < goal && x > 0.04 && x < 0.75 && Math.abs(i.speed) > 4 ? -0.3 * clamp((goal - soc) / 0.15, 0, 1) * (1 - boost) : 0;
    if (gen < 0) this.pedal = clamp(x - gen * 0.55, 0, 1); // le thermique pousse un peu plus pour charger
    return boost + gen;
  }

  /** Moteur en bout de vilebrequin : il lance le thermique, l'aide à bas régime, ou fait du courant. */
  private crankTorque(i: PowerIn, max: number, w: number): number {
    if (!this.engineOn) {
      this.pedal = 0;
      // arrêt demandé : il freine le vilebrequin
      return i.crank > 5 ? -Math.min(max, 0.25 * max) : 0;
    }
    if (!i.engineRunning) return i.crank < i.idle * RPM_TO_RAD * 0.9 ? 0.85 * max : 0;
    const soc = this.battery.soc;
    if (this.spec.series) {
      // groupe électrogène : le thermique tourne au régime qui donne la puissance demandée, la génératrice le retient
      const need = clamp((this.power + (0.7 - soc) * 60e3) / Math.max(max * w, 2e4), 0.25, 1);
      const goal = (i.idle + (0.72 * i.limiter - i.idle) * need) * RPM_TO_RAD;
      this.pedal = clamp(0.35 + 0.65 * need + 0.004 * (goal - i.crank), 0, 1);
      return -clamp((i.crank - goal) * max * 0.03 + max * 0.55 * need, 0, max);
    }
    const alone = !this.units.some((u) => u.place !== 'vilebrequin');
    const goal = this.mode === 'recharge' ? 0.97 : 0.55;
    if (i.throttle > (this.mode === 'recharge' ? 0.85 : 0.5) && soc > 0.1) return max * smoothstep(0.45, 0.8, i.throttle) * (alone || this.mode === 'sport' ? 1 : 0.6);
    if (i.throttle < 0.03 && i.crank > i.idle * RPM_TO_RAD * 1.4) return -0.8 * max;
    if (soc >= goal) return 0;
    // la génératrice ne prend que ce que le thermique a en trop : une petite part de son couple à bas régime, davantage une fois lancé, et presque
    // rien quand la voiture démarre
    const turn = i.crank / (i.idle * RPM_TO_RAD);
    const spare = 0.42 * i.engineMax * clamp((turn - 1.15) / 1.6, 0, 1) * smoothstep(2, 9, Math.abs(i.speed) + (i.neutral || i.throttle < 0.03 ? 9 : 0)) * (1 - 0.7 * i.throttle);
    if (spare > 0) this.pedal = clamp(Math.max(this.pedal, i.throttle + 0.75 * (spare / Math.max(i.engineMax, 1))), 0, 1);
    return -Math.min(max * 0.35, spare) * clamp((goal - soc) / 0.12, 0, 1);
  }

  /** Recharge sur une borne : puissance que la batterie accepte (W). */
  charge(dt: number, watts: number): void {
    const b = this.battery;
    const was = b.closed;
    b.closed = true;
    b.step(dt, -Math.min(watts, b.spec.charge * 1.2 * clamp((1.02 - b.soc) / 0.22, 0.05, 1)));
    b.closed = was;
  }

  reset(): void {
    this.limp = 1;
    this.rearm = 0;
    this.battery.reset();
    this.units.forEach((u) => u.motors.forEach((m) => m.reset()));
    this.engineOn = false;
    this.closing = this.timer = this.held = this.power = 0;
    this.crank = this.input = this.front = this.rear = this.apartF = this.apartR = this.regenF = this.regenR = 0;
  }
}
