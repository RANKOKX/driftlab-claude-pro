import { describe, motorOf, type HidDevice, type Motor } from './hidForce';
import { forget, listen } from './hidPad';
import { isGamepad, match, padName, pads, readSteer, saveProfile, type Wheel } from './wheel';

interface Hid {
  getDevices: () => Promise<HidDevice[]>;
  requestDevice: (o: { filters: { vendorId?: number; usagePage?: number; usage?: number }[] }) => Promise<HidDevice[]>;
  addEventListener?: (type: 'connect' | 'disconnect', f: (e: { device: HidDevice }) => void) => void;
}
const hid = (): Hid | undefined => (typeof navigator === 'undefined' ? undefined : (navigator as unknown as { hid?: Hid }).hid);
type Rumble = { playEffect: (type: string, o: { duration: number; strongMagnitude: number; weakMagnitude: number }) => Promise<unknown>; reset?: () => Promise<unknown> };
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

/** Ce que la voiture veut faire sentir pendant cette image. */
export interface Feel {
  /** Couple dans la colonne de direction, tel que les mains le sentent (N·m, + = le volant veut partir à gauche). */
  torque: number;
  /** Secousses de basse fréquence (chocs, trottoirs, glissade) et vibrations fines (ABS, limiteur, route), de 0 à 1. */
  heavy: number;
  fine: number;
  /** Vitesse (m/s) : la direction s'allège en ralentissant, et se libère à l'arrêt. */
  speed: number;
  /** Butée de la direction de la voiture (rad). */
  lock: number;
  /** Accélérateur (0 à 1) : en relançant à la sortie d'un virage, la voiture se redresse et le volant avec elle. */
  gas: number;
  /** Angle (rad) entre l'avant de la voiture et là où elle va vraiment : zéro en virage normal, grand en dérapage. */
  slide: number;
}

/** Où en est le retour de force. */
export type ForceState =
  /** Aucun volant en vue. */
  | 'absent'
  /** Volant en mode manette : il se durcit tout seul, le jeu n'a pas accès à son moteur. */
  | 'manette'
  /** Volant en mode force, moteur pas encore confié au jeu. */
  | 'a activer'
  /** Le jeu commande le moteur. */
  | 'moteur'
  /** L'appareil choisi n'annonce pas de moteur. */
  | 'sans moteur'
  /** Ce navigateur ne donne pas accès au matériel. */
  | 'impossible';

/** Réglages tout faits : la part du moteur que le jeu peut utiliser au plus. */
export const FORCES: readonly (readonly [number, string])[] = [
  [0, 'Coupée'],
  [0.22, 'Légère'],
  [0.4, 'Normale'],
  [0.7, 'Ferme'],
];

/**
 * Couple de la colonne (N·m) → part du moteur, de −1 à 1. Les petits couples passent en entier, les gros s'arrondissent : le volant parle, mais ne
 * se bloque jamais. Presque rien à l'arrêt, tout au-dessus de 25 km/h.
 */
export function shape(torque: number, speed: number): number {
  const t = clamp((Math.abs(speed) - 0.6) / 6.4, 0, 1);
  return (torque / (Math.abs(torque) + 4.5)) * (0.1 + 0.9 * t * t * (3 - 2 * t));
}

/** Part du moteur que le retour au centre peut prendre quand son curseur est à fond. */
const PULL = 0.6;
/**
 * Retour au centre : la chasse des roues avant ramène le volant droit dès que l'on roule. Rien à l'arrêt ni en marche arrière ; plein effet vers 35 km/h,
 * et dès 18 km/h quand on accélère : la relance redresse la voiture, donc le volant.
 * En dérapage il s'efface : c'est alors le couple calculé des pneus qui emmène le volant en contre-braquage, comme en vrai.
 * @param turn angle du volant (rad, + = gauche). @param full butée (rad). @returns poussée de −1 à 1, + = vers la gauche.
 */
export function homing(turn: number, full: number, speed: number, slide: number, gas = 0): number {
  const a = Math.abs(turn);
  const g = clamp(gas, 0, 1);
  const v = clamp((speed - 1) / (9 - 5 * g), 0, 1);
  const s = clamp((Math.abs(slide) - 0.1) / 0.2, 0, 1);
  // une part arrive dès les premiers degrés, pour vaincre les frottements du volant ; le reste monte avec l'angle
  const pull = 0.4 * Math.min(1, a / 0.2) + 0.6 * Math.min(1, a / Math.max(0.55 * full, 0.5));
  return -Math.sign(turn) * Math.min(1, pull * (1 + 0.45 * g)) * v * v * (3 - 2 * v) * (1 - s * s * (3 - 2 * s));
}

/** Essai du moteur : une petite poussée à gauche, une à droite, pour voir de quel côté le volant part vraiment. */
interface Trial {
  step: 'attente' | 'gauche' | 'pause' | 'droite';
  t: number;
  from: number;
  moved: [number, number];
}

/**
 * Retour vers les mains. Un volant à moteur reçoit le couple calculé dans la colonne, plafonné et adouci ; il est libre à l'arrêt, dans les menus et
 * dès que le jeu ne répond plus. Un volant à vibreur ne reçoit que de courtes secousses, si le joueur les veut.
 */
export class Force {
  /** Moteur ouvert par WebHID, s'il y en a un. */
  motor: Motor | null = null;
  message = '';
  private device: HidDevice | null = null;
  /** Appareil choisi par le joueur, mais sans moteur annoncé. */
  private mute = '';
  private value = 0;
  private sent = 0;
  private due = 0;
  private busy = 0;
  /** Dernière image du jeu : sans nouvelle, la force est coupée. */
  private beat = 0;
  /** Arrivée en douceur : 0 au départ, 1 après une seconde de conduite. */
  private ready = 0;
  private torque = 0;
  private turn = 0;
  private rate = 0;
  private trial: Trial | null = null;
  /** Résultat du dernier essai, à montrer au joueur. */
  result = '';
  private tired = 0;
  private pause = 0;
  private shook = false;

  constructor(private readonly wheel: Wheel) {
    window.addEventListener('pagehide', () => void this.stop());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.stop();
    });
    window.setInterval(() => {
      if (this.motor && this.sent !== 0 && performance.now() - this.beat > 250) this.send(0);
    }, 120);
    const h = hid();
    h?.addEventListener?.('connect', () => void this.resume());
    h?.addEventListener?.('disconnect', (e) => {
      forget(e.device);
      if (e.device === this.device) this.lost('Volant débranché.');
    });
    void this.resume();
  }

  /** Ce navigateur sait-il parler à un moteur de volant ? */
  get possible(): boolean {
    return !!hid();
  }
  /** Le volant a-t-il un vibreur que le navigateur sait commander ? */
  get canRumble(): boolean {
    return !!this.actuator();
  }

  get state(): ForceState {
    if (this.motor) return 'moteur';
    const now = pads();
    const mine = this.wheel.device(now) ?? now.find((p) => !isGamepad(p)) ?? now[0];
    if (!mine) return 'absent';
    if (isGamepad(mine)) return 'manette';
    if (!this.possible) return 'impossible';
    return this.mute ? 'sans moteur' : 'a activer';
  }

  /** Le joueur avait confié le moteur au jeu, mais le navigateur l'a oublié (volant rebranché, navigateur relancé). */
  get forgotten(): boolean {
    return !this.motor && this.wheel.profile.on && !!this.wheel.profile.motor && this.state === 'a activer';
  }

  private actuator(): Rumble | null {
    const { devices, steer } = this.wheel.profile;
    try {
      const list = (navigator.getGamepads?.() ?? []).filter((g): g is Gamepad => !!g && g.connected);
      const g = list.find((q) => q.id === devices[steer?.dev ?? 0]) ?? null;
      const a = (g as unknown as { vibrationActuator?: Rumble } | null)?.vibrationActuator;
      return a && typeof a.playEffect === 'function' ? a : null;
    } catch {
      return null;
    }
  }

  /** Reprend sans rien demander un appareil déjà autorisé. */
  private async resume(): Promise<void> {
    if (this.motor) return;
    try {
      for (const d of (await hid()?.getDevices()) ?? []) if (await this.open(d)) return;
    } catch {
      // pas d'appareil : on continue sans
    }
  }

  private async open(d: HidDevice): Promise<boolean> {
    const m = motorOf(d);
    try {
      if (!d.opened) await d.open();
      listen(d);
      if (!m) return false;
      await m.start(this.wheel.profile.range);
      this.device = d;
      this.motor = m;
      this.mute = '';
      this.message = '';
      this.value = this.sent = this.busy = 0;
      if (this.wheel.profile.motor !== m.name) {
        this.wheel.profile.motor = m.name;
        saveProfile(this.wheel.profile);
      }
      return true;
    } catch (e) {
      this.message = 'Le volant est reconnu mais refuse les commandes. Ferme le logiciel du volant et les autres jeux, débranche-le, rebranche-le, puis réessaie.';
      console.warn('[volant] ouverture refusée :', e);
      return false;
    }
  }

  /** À appeler dans un clic : le navigateur montre la liste des appareils, le joueur choisit son volant. `all` : montre aussi ceux qui ne se disent pas volants. */
  async authorize(all = false): Promise<boolean> {
    const h = hid();
    if (!h) {
      this.message = 'Ce navigateur ne sait pas commander un moteur de volant. Ouvre le jeu dans Chrome ou Edge, sur ordinateur.';
      return false;
    }
    try {
      const list = await h.requestDevice({ filters: all ? [] : [{ usagePage: 1, usage: 4 }, { usagePage: 1, usage: 5 }, { usagePage: 1, usage: 8 }, { usagePage: 2 }, { usagePage: 0x0f }] });
      if (!list.length) {
        this.message = 'Aucun appareil choisi.';
        return false;
      }
      for (const d of list) if (await this.open(d)) return true;
      this.seen = list;
      if (!list.some((d) => motorOf(d))) {
        this.mute = list[0].productName || 'Cet appareil';
        this.message = `${this.mute} n’annonce pas de moteur au navigateur dans ce mode.`;
      }
    } catch {
      this.message = 'Le navigateur n’a pas pu ouvrir l’appareil.';
    }
    return false;
  }
  private seen: HidDevice[] = [];

  /** Ce que l'ordinateur voit du volant, à copier pour le montrer à quelqu'un. */
  async report(): Promise<string> {
    const known = await (hid()?.getDevices() ?? Promise.resolve([])).catch(() => []);
    const list = [...new Set([...known, ...this.seen])];
    return [
      `Driftlab, volant : ${this.state}${this.message ? ` (${this.message})` : ''}`,
      navigator.userAgent,
      ...pads().map((p) => `manette « ${p.id} » ${p.standard ? 'standard' : 'libre'} axes ${p.axes.map((x) => x.toFixed(2)).join(' ')} boutons ${p.buttons.length}`),
      ...(list.length ? list.map(describe) : ['aucun appareil autorisé par WebHID']),
    ].join('\n');
  }

  /** Lance l'essai : le volant bouge doucement tout seul, et le sens du moteur se corrige si besoin. */
  test(): void {
    this.result = this.motor ? 'Lâche le volant : il va bouger tout doucement…' : '';
    this.trial = { step: 'attente', t: 0, from: 0, moved: [0, 0] };
    if (!this.motor) this.shake(0.7, 0.4, 160);
  }
  get testing(): boolean {
    return !!this.trial;
  }

  /** Position (rad, + = gauche) et vitesse du volant du joueur. */
  private sense(dt: number): void {
    const p = this.wheel.profile;
    const now = p.steer ? readSteer(p.steer, match(p.devices, pads())) * ((p.range * Math.PI) / 360) : 0;
    if (dt > 0) this.rate += ((now - this.turn) / Math.max(dt, 0.004) - this.rate) * (1 - Math.exp(-dt / 0.03));
    this.turn = now;
  }

  private probe(q: Trial, dt: number): number {
    q.t += dt;
    if (!this.motor) {
      if (q.t > 0.4) this.trial = null;
      return 0;
    }
    if (q.step === 'attente' || q.step === 'pause') {
      if (q.t > (q.step === 'pause' ? 0.7 : 0.6)) Object.assign(q, { step: q.step === 'pause' ? 'droite' : 'gauche', t: 0, from: this.turn });
      return 0;
    }
    const k = q.step === 'gauche' ? 0 : 1;
    const gone = this.turn - q.from;
    q.moved[k] = Math.abs(gone) > Math.abs(q.moved[k]) ? gone : q.moved[k];
    if (Math.abs(gone) > 0.14 || q.t > 1.3) {
      if (k === 0) Object.assign(q, { step: 'pause', t: 0 });
      else this.judge(q.moved);
      return 0;
    }
    // la poussée monte peu à peu, et cesse dès que le volant a bougé de quelques degrés
    return (k ? -1 : 1) * (0.08 + 0.52 * Math.min(1, q.t / 1.2));
  }

  /** Le volant est-il parti du côté demandé ? */
  private judge([left, right]: [number, number]): void {
    this.trial = null;
    const p = this.wheel.profile;
    const score = left - right;
    if (Math.abs(score) < 0.06) {
      this.result = p.steer ? 'Le volant n’a pas bougé. Vérifie que son alimentation est branchée, que tu ne le tiens pas, puis réessaie.' : 'Règle d’abord l’axe du volant.';
      return;
    }
    if (score < 0) {
      p.invert = !p.invert;
      saveProfile(p);
    }
    this.result = score < 0 ? 'C’est bon : le sens du moteur était inversé, il vient d’être corrigé.' : 'C’est bon : le moteur répond, dans le bon sens.';
  }

  /** @param feel null quand personne ne conduit (menu, garage, pause) : le volant est alors libre. */
  update(dt: number, feel: Feel | null): void {
    this.beat = performance.now();
    if (!this.motor && !this.wheel.profile.rumble && !this.trial) return;
    const p = this.wheel.profile;
    const cap = clamp(p.force, 0, 1);
    this.sense(dt);
    let target = 0;
    if (this.trial) target = this.probe(this.trial, dt);
    else if (feel && this.motor && cap > 0) {
      this.ready = Math.min(1, this.ready + dt / 1.2);
      this.torque += (feel.torque - this.torque) * (1 - Math.exp(-dt / 0.03));
      const moving = clamp(Math.abs(feel.speed) / 4, 0, 1);
      target = cap * shape(this.torque, feel.speed);
      // un peu de frein sur la vitesse du volant : il revient au centre sans se mettre à osciller
      const pull = p.recenter ? PULL * clamp(p.center, 0, 1) : 0;
      const full = Math.min((p.range * Math.PI) / 360, feel.lock);
      target += pull * homing(this.turn, full, feel.speed, feel.slide, feel.gas);
      target -= clamp(this.rate * (0.014 + 0.07 * pull), -0.14 - 0.4 * pull, 0.14 + 0.4 * pull) * (0.35 + 0.65 * moving);
      // chocs, trottoirs, ABS : un tremblement court par-dessus
      const now = this.beat;
      target += cap * moving * (0.22 * Math.min(1, feel.heavy) * Math.sin(now * 0.12) + 0.09 * Math.min(1, feel.fine) * Math.sin(now * 0.41));
      // volant à longue course : butée douce là où s'arrête la direction de la voiture
      const over = Math.abs(this.turn) - feel.lock;
      if (over > 0 && (p.range * Math.PI) / 360 > feel.lock * 1.03 && (p.ratio === 1 || p.ratio === 0)) target -= Math.sign(this.turn) * Math.min(1, over * 1.6);
      const most = Math.max(cap, pull);
      target = clamp(target, -most, most) * this.ready;
    } else this.ready = this.torque = 0;
    // jamais d'à-coup : la consigne met au moins un dixième de seconde à traverser toute sa course
    this.value += clamp(target - this.value, -9 * dt, 9 * dt);
    if (target === 0 && Math.abs(this.value) < 0.01) this.value = 0;
    if (p.rumble && !this.motor) this.vibrate(dt, feel);
    if (this.motor && (this.due -= dt) <= 0) {
      this.due = 0.008;
      if (Math.abs(this.value - this.sent) > 0.004 || (this.value === 0 && this.sent !== 0)) this.send(this.value);
    }
  }

  private send(f: number): void {
    const m = this.motor;
    const now = performance.now();
    // un ordre à la fois ; s'il ne revient pas, le volant est considéré comme perdu plutôt que bloqué
    if (!m) return;
    if (this.busy) {
      if (now - this.busy > 900) this.lost('Le volant ne répond plus. Débranche-le et rebranche-le.');
      return;
    }
    this.busy = now;
    this.sent = f;
    m.push(this.wheel.profile.invert ? -f : f)
      .catch(() => this.lost('Volant débranché.'))
      .finally(() => (this.busy = 0));
  }

  private lost(why: string): void {
    this.motor = null;
    this.device = null;
    this.trial = null;
    this.value = this.sent = this.busy = 0;
    this.message = why;
  }

  /** Vibreur : une courte secousse quand quelque chose arrive. Ce qui dure s'éteint de lui-même. */
  private vibrate(dt: number, feel: Feel | null): void {
    if (!feel) {
      this.tired = 0;
      if (this.shook) {
        this.shook = false;
        void this.actuator()?.reset?.().catch(() => undefined);
      }
      return;
    }
    const level = clamp(Math.max(feel.heavy, feel.fine * 0.7), 0, 1);
    const fresh = level - this.tired;
    this.tired += (level - this.tired) * (1 - Math.exp(-dt / (level > this.tired ? 0.3 : 0.7)));
    if ((this.pause -= dt) > 0 || fresh < 0.18) return;
    this.pause = 0.16;
    this.shake(feel.heavy > feel.fine ? 0.6 * fresh : 0, 0.5 * fresh, 70);
  }

  private shake(strong: number, weak: number, ms: number): void {
    this.shook = true;
    this.actuator()?.playEffect('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }).catch(() => undefined);
  }

  async stop(): Promise<void> {
    this.value = this.sent = this.ready = 0;
    this.trial = null;
    // le moteur d'abord : la page est peut-être en train de se fermer
    const off = this.motor?.stop().catch(() => undefined);
    if (this.shook) void this.actuator()?.reset?.().catch(() => undefined);
    this.shook = false;
    await off;
  }

  get deviceName(): string {
    return this.device?.productName || (this.mute ? padName(this.mute) : '');
  }
}
