/**
 * Vrai volant, pédales et levier de vitesses. Le navigateur les voit comme des manettes : des axes et des boutons sans nom, dans un ordre
 * différent pour chaque marque. Le joueur montre donc une fois chaque commande (`ui/wheelSetup.ts`), et ce fichier la relit ensuite.
 */

/** D'où vient une commande : un axe parcouru entre deux valeurs, un bouton, ou un cran de croix directionnelle (axe à valeurs fixes). */
export type Source = { dev: number } & ({ kind: 'axe'; n: number; from: number; to: number } | { kind: 'bouton'; n: number } | { kind: 'cran'; n: number; at: number });
export interface SteerSource {
  dev: number;
  n: number;
  left: number;
  right: number;
  center: number;
}
export const WHEEL_ACTIONS = {
  frein_main: 'Frein à main',
  demarrer: 'Démarrer, couper le moteur',
  camera: 'Changer de caméra',
  vue: 'Vue mécanique ou technique',
  klaxon: 'Klaxon',
  phares: 'Phares',
  gauche: 'Clignotant gauche',
  droite: 'Clignotant droit',
  portieres: 'Portières',
  nitro: 'Nitro',
  ecran: 'Écran de bord',
  conduite: 'Mode de conduite',
  carte: 'Carte',
  refaire: 'Réparer et revenir',
  auto: 'Boîte automatique ou manuelle',
  menu: 'Réglages',
} as const;
export type WheelAction = keyof typeof WHEEL_ACTIONS;
export type Gear = 'R' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8';
export const GEARS: Gear[] = ['1', '2', '3', '4', '5', '6', '7', '8', 'R'];

export interface WheelProfile {
  v: 1;
  on: boolean;
  /** Appareils reconnus, par le nom que leur donne le navigateur. */
  devices: string[];
  steer: SteerSource | null;
  throttle: Source | null;
  brake: Source | null;
  clutch: Source | null;
  shifter: 'aucun' | 'h' | 'sequentiel';
  gears: Partial<Record<Gear, Source>>;
  up: Source | null;
  down: Source | null;
  buttons: Partial<Record<WheelAction, Source>>;
  /** Rotation totale du volant, d'une butée à l'autre (°). */
  range: number;
  /** Combien la direction du jeu tourne pour ce volant : 1 = angle réel, plus = moins de tours de bras. 0 = automatique. */
  ratio: number;
  /** Progressivité autour du centre (1 : linéaire). */
  curve: number;
  /** Zone morte au centre (part de la course). */
  dead: number;
  /** Force du retour (0 à 1,5), vibrations, sens inversé. */
  force: number;
  rumble: boolean;
  invert: boolean;
}
export const blankProfile = (): WheelProfile => ({ v: 1, on: false, devices: [], steer: null, throttle: null, brake: null, clutch: null, shifter: 'aucun', gears: {}, up: null, down: null, buttons: {}, range: 270, ratio: 0, curve: 1.3, dead: 0.01, force: 0.7, rumble: true, invert: false });

const KEY = 'driftlab-volant';
const num = (x: unknown, d: number, a: number, b: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : d);
const source = (q: unknown): Source | null => {
  const s = q as Source | null;
  if (!s || typeof s !== 'object' || !Number.isInteger(s.dev) || !Number.isInteger(s.n)) return null;
  if (s.kind === 'bouton') return { kind: 'bouton', dev: s.dev, n: s.n };
  if (s.kind === 'cran' && Number.isFinite(s.at)) return { kind: 'cran', dev: s.dev, n: s.n, at: s.at };
  if (s.kind === 'axe' && Number.isFinite(s.from) && Number.isFinite(s.to) && Math.abs(s.to - s.from) > 0.05) return { kind: 'axe', dev: s.dev, n: s.n, from: s.from, to: s.to };
  return null;
};
/** Relit un profil enregistré : tout ce qui est abîmé est laissé de côté, le reste sert. */
export function readProfile(q: unknown): WheelProfile {
  const p = (q ?? {}) as Partial<WheelProfile>;
  const d = blankProfile();
  const st = p.steer as SteerSource | null | undefined;
  const list = <K extends string>(keys: readonly K[], from: unknown): Partial<Record<K, Source>> => {
    const out: Partial<Record<K, Source>> = {};
    for (const k of keys) {
      const s = source((from as Record<string, unknown> | undefined)?.[k]);
      if (s) out[k] = s;
    }
    return out;
  };
  return {
    v: 1,
    on: p.on === true,
    devices: Array.isArray(p.devices) ? p.devices.filter((x): x is string => typeof x === 'string').slice(0, 6) : [],
    steer: st && [st.dev, st.n, st.left, st.right, st.center].every((x) => Number.isFinite(x)) && Math.abs(st.left - st.right) > 0.1 ? { dev: st.dev, n: st.n, left: st.left, right: st.right, center: st.center } : null,
    throttle: source(p.throttle),
    brake: source(p.brake),
    clutch: source(p.clutch),
    shifter: p.shifter === 'h' || p.shifter === 'sequentiel' ? p.shifter : 'aucun',
    gears: list(GEARS, p.gears),
    up: source(p.up),
    down: source(p.down),
    buttons: list(Object.keys(WHEEL_ACTIONS) as WheelAction[], p.buttons),
    range: num(p.range, d.range, 90, 1440),
    ratio: num(p.ratio, d.ratio, 0, 6),
    curve: num(p.curve, d.curve, 0.6, 2.5),
    dead: num(p.dead, d.dead, 0, 0.2),
    force: num(p.force, d.force, 0, 1.5),
    rumble: p.rumble !== false,
    invert: p.invert === true,
  };
}
export function loadProfile(): WheelProfile {
  try {
    return readProfile(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return blankProfile();
  }
}
export function saveProfile(p: WheelProfile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // navigation privée : le réglage dure le temps de la partie
  }
}

/** Instantané d'un appareil : assez pour lire et pour apprendre, sans dépendre du navigateur (utile aux essais). */
export interface PadState {
  id: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}
export const pads = (): PadState[] => {
  try {
    return (navigator.getGamepads?.() ?? []).filter((g): g is Gamepad => !!g && g.connected).map((g) => ({ id: g.id, axes: g.axes, buttons: g.buttons }));
  } catch {
    return [];
  }
};

/** Appareils du profil, dans l'ordre où ils ont été enregistrés (deux appareils identiques restent distincts). */
export function match(devices: readonly string[], now: readonly PadState[]): (PadState | null)[] {
  const left = [...now];
  return devices.map((id) => {
    const k = left.findIndex((p) => p.id === id);
    return k < 0 ? null : left.splice(k, 1)[0];
  });
}

/** Valeur d'une commande, de 0 (repos) à 1 (à fond). */
export function read(s: Source | null | undefined, at: readonly (PadState | null)[]): number {
  const p = s ? at[s.dev] : null;
  if (!s || !p) return 0;
  if (s.kind === 'bouton') {
    const b = p.buttons[s.n];
    return b ? b.value || (b.pressed ? 1 : 0) : 0;
  }
  const x = p.axes[s.n];
  if (x === undefined) return 0;
  if (s.kind === 'cran') return Math.abs(x - s.at) < 0.08 ? 1 : 0;
  // 4 % de jeu au repos, 3 % avant la butée : une pédale usée n'effleure pas les freins et arrive bien à fond
  return Math.min(1, Math.max(0, ((x - s.from) / (s.to - s.from) - 0.04) / 0.93));
}

/** Position du volant, de −1 (à fond à droite) à 1 (à fond à gauche). */
export function readSteer(s: SteerSource | null, at: readonly (PadState | null)[]): number {
  const x = s ? at[s.dev]?.axes[s.n] : undefined;
  if (!s || x === undefined) return 0;
  const l = (x - s.center) / (s.left - s.center || 1e-6);
  const r = (x - s.center) / (s.right - s.center || 1e-6);
  const left = Math.sign(x - s.center) === Math.sign(s.left - s.center);
  return Math.min(1, Math.max(-1, left ? l : -r));
}

export interface WheelState {
  /** Angle du volant du jeu (rad, + = gauche). */
  angle: number;
  /** Position brute (−1 à 1, + = gauche). */
  turn: number;
  throttle: number;
  brake: number;
  clutch: number;
  /** Rapport engagé au levier en H ; null : pas de levier en H. */
  gear: number | null;
  /** Le levier vient de bouger. */
  moved: boolean;
  up: boolean;
  down: boolean;
  held: (a: WheelAction) => boolean;
  hit: (a: WheelAction) => boolean;
}

/** Relit le volant à chaque image. */
export class Wheel {
  profile: WheelProfile = loadProfile();
  /** Vu à la dernière lecture : sert à montrer « volant débranché ». */
  present = false;
  private gear: number | null = null;
  private was = new Set<string>();
  /** Pédales qui ont déjà donné une vraie valeur. */
  private readonly awake = new Set<string>();

  /** Le profil est-il utilisable (au moins le volant) ? */
  get ready(): boolean {
    return this.profile.on && !!this.profile.steer;
  }

  /** @param lock angle de butée du volant de la voiture (rad). */
  update(lock: number, now: readonly PadState[] = pads()): WheelState | null {
    const p = this.profile;
    if (!this.ready) {
      this.present = false;
      return null;
    }
    const at = match(p.devices, now);
    this.present = !!at[p.steer!.dev];
    if (!this.present) {
      this.awake.clear();
      return null;
    }
    const turn = readSteer(p.steer, at);
    const a = Math.max(0, Math.abs(turn) - p.dead) / (1 - p.dead);
    const half = (p.range * Math.PI) / 360;
    // angle réel du volant ; un volant à faible course est démultiplié pour garder toute la direction de la voiture
    const ratio = p.ratio || Math.max(1, lock / half);
    const lin = a * half;
    const angle = Math.sign(turn) * Math.min(lock, ratio > 1 ? half * ratio * Math.pow(a, p.curve) : lin);
    const down = new Set<string>();
    /**
     * Pédale à axe : tant que personne ne l'a touchée, le navigateur annonce 0, qui se lirait comme une pédale à moitié enfoncée (frein qui
     * traîne, embrayage qui patine : la voiture ne dépasse plus 20 km/h). Elle compte pour relâchée jusqu'à sa première vraie valeur.
     */
    const pedal = (s: Source | null): number => {
      if (s?.kind === 'axe' && Math.abs(s.from) > 0.2) {
        const key = `${s.dev}/${s.n}`;
        const x = at[s.dev]?.axes[s.n];
        if (x !== undefined && x !== 0) this.awake.add(key);
        if (!this.awake.has(key)) return 0;
      }
      return read(s, at);
    };
    const state = (k: string, s: Source | null | undefined): boolean => {
      const on = read(s, at) > (this.was.has(k) ? 0.35 : 0.55);
      if (on) down.add(k);
      return on;
    };
    for (const k of Object.keys(p.buttons) as WheelAction[]) state(k, p.buttons[k]);
    state('+', p.shifter === 'aucun' ? null : p.up);
    state('-', p.shifter === 'aucun' ? null : p.down);
    let gear: number | null = null;
    if (p.shifter === 'h') {
      gear = 0;
      for (const g of GEARS) if (state(`g${g}`, p.gears[g])) gear = g === 'R' ? -1 : Number(g);
    }
    const moved = gear !== null && this.gear !== null && gear !== this.gear;
    this.gear = gear;
    const was = this.was;
    this.was = down;
    return {
      angle,
      turn,
      throttle: pedal(p.throttle),
      brake: pedal(p.brake),
      clutch: pedal(p.clutch),
      gear,
      moved,
      up: down.has('+') && !was.has('+'),
      down: down.has('-') && !was.has('-'),
      held: (k) => down.has(k),
      hit: (k) => down.has(k) && !was.has(k),
    };
  }
}

// ================================================================ apprentissage

/** Repère quelle commande le joueur est en train de montrer. On l'alimente image par image. */
export class Learner {
  private readonly base: { axes: number[]; buttons: number[] }[];
  private readonly low: number[][];
  private readonly high: number[][];
  private hold = 0;
  private best: { dev: number; n: number } | null = null;

  constructor(start: readonly PadState[], private readonly skip: readonly { dev: number; n: number }[] = []) {
    this.base = start.map((p) => ({ axes: [...p.axes], buttons: p.buttons.map((b) => b.value) }));
    this.low = this.base.map((b) => [...b.axes]);
    this.high = this.base.map((b) => [...b.axes]);
  }

  private track(now: readonly PadState[]): void {
    now.forEach((p, d) => {
      const base = this.base[d];
      if (!base) return;
      p.axes.forEach((x, n) => {
        // beaucoup d'appareils annoncent 0 tant qu'on n'a rien touché : la première vraie valeur remplace ce faux repos
        if (base.axes[n] === 0 && this.low[d][n] === 0 && this.high[d][n] === 0 && Math.abs(x) > 0.9) base.axes[n] = this.low[d][n] = this.high[d][n] = x;
        this.low[d][n] = Math.min(this.low[d][n], x);
        this.high[d][n] = Math.max(this.high[d][n], x);
      });
    });
  }

  /** Axe qui s'est le plus écarté de son repos. */
  private farthest(now: readonly PadState[]): { dev: number; n: number; gap: number } | null {
    let out: { dev: number; n: number; gap: number } | null = null;
    now.forEach((p, dev) => {
      const base = this.base[dev];
      if (!base) return;
      p.axes.forEach((x, n) => {
        if (Math.abs(x) > 1.05 || this.skip.some((s) => s.dev === dev && s.n === n)) return; // les croix directionnelles valent plus de 1 au repos
        const gap = Math.abs(x - base.axes[n]);
        if (gap > (out?.gap ?? 0)) out = { dev, n, gap };
      });
    });
    return out;
  }

  /** Volant tenu en butée : axe et valeur dès qu'il ne bouge plus depuis une demi-seconde. */
  steer(now: readonly PadState[], dt: number, only?: { dev: number; n: number }): { dev: number; n: number; at: number } | null {
    this.track(now);
    const f = only ? { ...only, gap: Math.abs((now[only.dev]?.axes[only.n] ?? 0) - (this.base[only.dev]?.axes[only.n] ?? 0)) } : this.farthest(now);
    if (!f || f.gap < 0.3) {
      this.hold = 0;
      return null;
    }
    const x = now[f.dev].axes[f.n];
    const still = this.best?.dev === f.dev && this.best.n === f.n && Math.abs(x - this.last) < 0.012;
    this.best = f;
    if (!still) this.last = x;
    this.hold = still ? this.hold + dt : 0;
    return this.hold > 0.5 ? { dev: f.dev, n: f.n, at: x } : null;
  }
  private last = 9;

  /** Pédale enfoncée puis relâchée : sa course complète. Une pédale peut aussi n'être qu'un bouton. */
  pedal(now: readonly PadState[], dt: number): Source | null {
    this.track(now);
    let out: { s: Source; gap: number } | null = null;
    now.forEach((p, dev) => {
      const base = this.base[dev];
      if (!base) return;
      p.axes.forEach((x, n) => {
        if (this.skip.some((s) => s.dev === dev && s.n === n)) return;
        const rest = base.axes[n];
        if (Math.abs(rest) > 1.05) return;
        const up = this.high[dev][n] - rest;
        const down = rest - this.low[dev][n];
        const gap = Math.max(up, down);
        if (gap < 0.35 || Math.abs(x - rest) > 0.16 * gap) return;
        if (!out || gap > out.gap) out = { gap, s: { kind: 'axe', dev, n, from: x, to: up > down ? this.high[dev][n] : this.low[dev][n] } };
      });
      p.buttons.forEach((b, n) => {
        const key = `${dev}/${n}`;
        this.top.set(key, Math.max(this.top.get(key) ?? 0, b.value, b.pressed ? 1 : 0));
        if (!out && (this.top.get(key) ?? 0) > 0.75 && b.value < 0.15 && !b.pressed && !(base.buttons[n] > 0.5) && !this.skip.some((s) => s.dev === dev && s.n === 1000 + n)) out = { gap: 0.3, s: { kind: 'bouton', dev, n } };
      });
    });
    this.hold = out ? this.hold + dt : 0;
    return out && this.hold > 0.35 ? (out as { s: Source }).s : null;
  }
  private readonly top = new Map<string, number>();

  /** Bouton, cran de croix ou axe tout ou rien (palettes, levier) qui vient d'être actionné. */
  press(now: readonly PadState[]): Source | null {
    for (let dev = 0; dev < now.length; dev++) {
      const base = this.base[dev];
      if (!base) continue;
      const p = now[dev];
      for (let n = 0; n < p.buttons.length; n++) {
        const on = p.buttons[n].pressed || p.buttons[n].value > 0.6;
        if (on && !(base.buttons[n] > 0.5)) return { kind: 'bouton', dev, n };
        if (!on) base.buttons[n] = 0;
      }
      for (let n = 0; n < p.axes.length; n++) {
        const x = p.axes[n];
        if (Math.abs(base.axes[n]) > 1.05 && Math.abs(x) <= 1.05) return { kind: 'cran', dev, n, at: Math.round(x * 1000) / 1000 };
      }
    }
    return null;
  }
}
/** Nom lisible d'une commande enregistrée. */
export const sourceName = (s: Source | SteerSource | null | undefined, devices: readonly string[] = []): string => {
  if (!s) return 'non réglé';
  const d = devices.length > 1 ? ` (appareil ${s.dev + 1})` : '';
  if (!('kind' in s)) return `axe ${s.n + 1}${d}`;
  return `${s.kind === 'axe' ? 'axe' : s.kind === 'cran' ? 'croix' : 'bouton'} ${s.n + 1}${d}`;
};
