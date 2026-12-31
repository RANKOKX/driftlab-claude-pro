import type { SteeringSpec } from '../vehicles/types';
import { clamp } from './math';
import type { SusPose, SuspensionGeometry } from './suspensionGeometry';

const SUB = 8; // sous-pas de la direction : l'assistance rend la colonne très raide

/**
 * Biellette et bras de fusée d'une roue avant. Repère du coin : x vers l'avant, y vers le haut, s vers l'extérieur.
 * La roue ne reçoit pas un angle : la crémaillère déplace la rotule intérieure, la biellette a une longueur fixe, et la roue tourne autour
 * de son pivot jusqu'à ce que la longueur soit respectée. L'écart d'angle entre les deux roues en virage (Ackermann) et le petit braquage
 * parasite sur bosse sortent de cette géométrie.
 */
export class SteerLinkage {
  /** Rotule extérieure, depuis la rotule inférieure (fusée au repos). */
  readonly tie: readonly [number, number, number];
  /** Rotule intérieure au repos (repère châssis, s vers l'extérieur ; x depuis l'essieu). */
  readonly inner: readonly [number, number, number];
  readonly axis: readonly [number, number, number];
  /** Avance de la rotule inférieure due à la chasse. */
  readonly ballX: number;
  readonly length: number;
  phi = 0;
  /** dφ/ds de la rotule intérieure (rad/m). */
  ratio = 0;
  private readonly out: [number, number, number] = [0, 0, 0];

  constructor(private readonly geom: SuspensionGeometry, spec: SteeringSpec) {
    const uy = geom.upperBall0[1] - geom.lowerBall0[1];
    const us = geom.upperBall0[0] - geom.lowerBall0[0];
    const hy = geom.wheel0[1] - geom.lowerBall0[1];
    const c = Math.tan(spec.caster);
    const n = Math.hypot(uy, us, uy * c);
    this.axis = [(-uy * c) / n, uy / n, us / n];
    this.ballX = hy * c;
    this.tie = [spec.arm[0], hy + spec.arm[1], (us * (hy + spec.arm[1])) / uy + spec.arm[2]];
    this.inner = [spec.arm[0] + spec.innerSet, geom.lowerBall0[1] + this.tie[1] + spec.innerDrop, spec.innerHalf];
    const t = this.outer(geom.lowerBall0[0], geom.lowerBall0[1], geom.uprightAngle0, 0);
    this.length = Math.hypot(t[0] - this.inner[0], t[1] - this.inner[1], t[2] - this.inner[2]);
  }

  /** Position de la rotule extérieure pour une fusée posée en (s, y), inclinée, et braquée de φ. */
  outer(lbS: number, lbY: number, uprightAngle: number, phi: number): [number, number, number] {
    const [ax, ay, as] = this.axis;
    const x = this.tie[0] - this.ballX;
    const y = this.tie[1];
    const s = this.tie[2];
    const C = Math.cos(phi);
    const S = Math.sin(phi);
    const d = (ax * x + ay * y + as * s) * (1 - C);
    const rx = x * C + (ay * s - as * y) * S + ax * d;
    const ry = y * C + (as * x - ax * s) * S + ay * d;
    const rs = s * C + (ax * y - ay * x) * S + as * d;
    const a = uprightAngle - this.geom.uprightAngle0;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    this.out[0] = rx + this.ballX;
    this.out[1] = lbY + ry * ca + rs * sa;
    this.out[2] = lbS + rs * ca - ry * sa;
    return this.out;
  }

  /** Angle de roue φ qui respecte la longueur de biellette. `ds` : déplacement de la rotule intérieure vers l'extérieur ; `dL` : raccourcissement (biellette pliée). */
  solve(pose: SusPose, ds: number, dL: number): number {
    const L2 = (this.length - dL) ** 2;
    const is = this.inner[2] + ds;
    const f = (phi: number): number => {
      const t = this.outer(pose.lowerBall[0], pose.lowerBall[1], pose.uprightAngle, phi);
      return (t[0] - this.inner[0]) ** 2 + (t[1] - this.inner[1]) ** 2 + (t[2] - is) ** 2 - L2;
    };
    let phi = this.phi;
    let slope = 1;
    for (let i = 0; i < 4; i++) {
      const g = f(phi);
      slope = (f(phi + 1e-4) - g) / 1e-4;
      if (Math.abs(slope) < 1e-5) break;
      const step = clamp(g / slope, -0.2, 0.2);
      phi = clamp(phi - step, -1.1, 1.1);
      if (Math.abs(step) < 1e-7) break;
    }
    this.phi = phi;
    const t = this.outer(pose.lowerBall[0], pose.lowerBall[1], pose.uprightAngle, phi);
    this.ratio = Math.abs(slope) > 1e-5 ? (2 * (t[2] - is)) / slope : 0;
    return phi;
  }
}

export interface SteerWheelInput {
  pose: SusPose;
  /** Moment du pneu autour du pivot (N·m, + = tourne la roue vers la gauche). */
  moment: number;
  /** Frottement sec du pneu qui pivote sur place (N·m). */
  scrub: number;
}

export interface SteeringInputs {
  /** Angle de volant voulu par le conducteur (rad, + = gauche) et couple maximal de ses mains (N·m). */
  target: number;
  hands: number;
  speed: number;
  /** Tension disponible pour l'assistance (V). */
  volts: number;
  /** Vrai volant : le volant du jeu suit celui du joueur sans retard. */
  direct?: boolean;
}

/**
 * Direction à crémaillère : les mains tournent le volant ; la colonne (barre de torsion) se vrille ; le pignon pousse la crémaillère,
 * aidé par le moteur d'assistance qui lit cette torsion ; les biellettes tirent et poussent les bras de fusée. En retour, les pneus
 * poussent la crémaillère : le volant se recentre tout seul et contre-braque de lui-même en dérive.
 */
export class Steering {
  readonly left: SteerLinkage;
  readonly right: SteerLinkage;
  /** Volant : angle (rad, + = gauche) et vitesse. */
  wheel = 0;
  wheelRate = 0;
  /** Crémaillère : déplacement (m, + = vers la gauche de la voiture) et vitesse. */
  rack = 0;
  rackRate = 0;
  /** Couples et efforts (N·m, N) : mains, torsion de colonne, assistance, biellettes gauche et droite. */
  handTorque = 0;
  columnTorque = 0;
  assistForce = 0;
  rodL = 0;
  rodR = 0;
  /** Raccourcissement des biellettes pliées (m) ; cassées : la roue n'est plus tenue. */
  readonly short = [0, 0];
  readonly broken = [false, false];
  /** Courant du moteur d'assistance (A). */
  amps = 0;
  private assist = 0;
  private readonly free = [0, 0];
  private readonly freeRate = [0, 0];

  constructor(readonly spec: SteeringSpec, geomL: SuspensionGeometry, geomR: SuspensionGeometry) {
    this.left = new SteerLinkage(geomL, spec);
    this.right = new SteerLinkage(geomR, spec);
  }

  /** Angle de la colonne au niveau du pignon (rad). */
  get pinion(): number {
    return this.rack / this.spec.pinionRadius;
  }

  /** Volant en butée (rad). */
  get lock(): number {
    return this.spec.rackTravel / this.spec.pinionRadius;
  }

  /** Assistance selon le mode de conduite (1 : normale ; moins : volant plus ferme). */
  help = 1;
  /** Avance un pas et retourne les angles des deux roues (rad, + = gauche). */
  step(dt: number, inp: SteeringInputs, l: SteerWheelInput, r: SteerWheelInput): [number, number] {
    const s = this.spec;
    const h = dt / SUB;
    const rp = s.pinionRadius;
    // dérivées δ/crémaillère des deux roues (le moment des pneus remonte par là)
    const kL = this.broken[0] ? 0 : -this.left.ratio * -1;
    const kR = this.broken[1] ? 0 : -this.right.ratio;
    this.rodL = l.moment * kL;
    this.rodR = r.moment * kR;
    const load = this.rodL + this.rodR;
    const mass = s.rackMass + s.wheelYawInertia * (kL * kL + kR * kR);
    const dry = s.rackFriction + l.scrub * Math.abs(kL) + r.scrub * Math.abs(kR);
    const powered = clamp((inp.volts - 8) / 3, 0, 1);
    const gain = (this.help * s.assistGain / (1 + Math.abs(inp.speed) / s.assistFade)) * powered;
    const maxRate = inp.direct ? 40 : 17; // rad/s : un conducteur ne tourne pas le volant plus vite
    const follow = inp.direct ? 45 : 14;
    let hand = 0;
    for (let i = 0; i < SUB; i++) {
      const want = clamp(follow * (inp.target - this.wheel), -maxRate, maxRate);
      hand = clamp(1.6 * (want - this.wheelRate), -inp.hands, inp.hands);
      const twist = this.wheel - this.rack / rp;
      const Tc = s.torsionBar * twist + s.columnDamping * (this.wheelRate - this.rackRate / rp);
      this.columnTorque = Tc;
      // volant
      const a = this.wheelRate + (h * (hand - Tc)) / s.wheelInertia;
      const df = (h * s.columnFriction) / s.wheelInertia;
      this.wheelRate = Math.abs(a) <= df ? 0 : a - Math.sign(a) * df;
      this.wheel += h * this.wheelRate;
      // moteur électrique : pousse la crémaillère en proportion de la torsion mesurée
      this.assist += (clamp((gain * Tc) / rp, -s.assistMax * powered, s.assistMax * powered) - this.assist) * (1 - Math.exp(-h / 0.004));
      const over = Math.abs(this.rack) - s.rackTravel;
      const stop = over > 0 ? -Math.sign(this.rack) * 4e6 * over : 0;
      const F = Tc / rp + this.assist + load + stop - s.rackDamping * this.rackRate - (over > 0 ? 9000 * this.rackRate : 0);
      const b = this.rackRate + (h * F) / mass;
      const dd = (h * dry) / mass;
      this.rackRate = Math.abs(b) <= dd ? 0 : b - Math.sign(b) * dd;
      this.rack += h * this.rackRate;
    }
    this.handTorque = hand;
    this.assistForce = this.assist;
    // puissance électrique : travail mécanique (rendement 70 %) + pertes Joule du moteur qui tient l'effort
    const P = Math.max(0, (this.assist * this.rackRate) / 0.7) + 280 * (this.assist / s.assistMax) ** 2;
    this.amps = powered > 0 ? P / Math.max(inp.volts, 6) : 0;

    const dL = this.angle(0, dt, this.left, this.rack, l);
    const dR = this.angle(1, dt, this.right, -this.rack, r);
    return [-dL, dR];
  }

  /** Angle local d'une roue : tenu par la biellette, ou libre si elle est cassée (le pneu la fait alors tourner comme il veut). */
  private angle(i: 0 | 1, dt: number, link: SteerLinkage, ds: number, w: SteerWheelInput): number {
    if (!this.broken[i]) {
      this.free[i] = link.solve(w.pose, ds, this.short[i]);
      this.freeRate[i] = 0;
      return this.free[i];
    }
    const side = i === 0 ? -1 : 1;
    const a = this.freeRate[i] + (dt * (w.moment * side - 6 * this.freeRate[i])) / this.spec.wheelYawInertia;
    const df = (dt * (w.scrub + 8)) / this.spec.wheelYawInertia;
    this.freeRate[i] = Math.abs(a) <= df ? 0 : a - Math.sign(a) * df;
    this.free[i] += dt * this.freeRate[i];
    if (Math.abs(this.free[i]) > 0.85) {
      this.free[i] = Math.sign(this.free[i]) * 0.85;
      this.freeRate[i] = 0;
    }
    link.phi = this.free[i];
    return this.free[i];
  }

  /** Choc sur une roue : la biellette flambe en compression (elle raccourcit), ou s'arrache en traction. @returns vrai si elle vient de casser. */
  overload(i: 0 | 1, moment: number, dt: number): boolean {
    if (this.broken[i]) return false;
    const link = i === 0 ? this.left : this.right;
    const F = moment * (i === 0 ? link.ratio : -link.ratio); // effort transmis à la crémaillère
    const outward = i === 0 ? -F : F; // > 0 : la roue tire la rotule vers l'extérieur
    const s = this.spec;
    if (outward > s.rodPull) {
      this.broken[i] = true;
      return true;
    }
    if (-outward > s.rodBuckle) this.short[i] = Math.min(0.05, this.short[i] + Math.min((-outward - s.rodBuckle) / s.rodBuckle, 2) * 0.35 * dt);
    return false;
  }

  reset(): void {
    this.wheel = this.wheelRate = this.rack = this.rackRate = 0;
    this.handTorque = this.columnTorque = this.assistForce = this.assist = this.rodL = this.rodR = this.amps = 0;
    this.short.fill(0);
    this.broken.fill(false);
    this.free.fill(0);
    this.freeRate.fill(0);
    this.left.phi = this.right.phi = 0;
  }
}

/**
 * Chasse au sol d'un pneu (modèle « brosse ») : la poussée latérale s'exerce derrière le centre du contact, de moins en moins à mesure que
 * la gomme glisse. C'est elle qui rend le volant léger juste avant la perte d'adhérence.
 * @param a demi-longueur de l'aire de contact (m) ; @param sigma glissement rapporté au pic.
 */
export function pneumaticTrail(a: number, sigma: number): number {
  const q = clamp(sigma / 1.6, 0, 1);
  return ((a / 3) * (1 - q) ** 3) / (1 - q + (q * q) / 3);
}
