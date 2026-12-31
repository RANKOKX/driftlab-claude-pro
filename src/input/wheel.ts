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
  v: 2;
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
  /** Part du moteur que le jeu peut utiliser au plus (0 : coupé, 1 : tout), vibrations, sens inversé. */
  force: number;
  rumble: boolean;
  invert: boolean;
  /** Le volant revient tout seul vers le centre en roulant, et avec quelle force (0 à 1). */
  recenter: boolean;
  center: number;
  /** Nom du moteur que le joueur a autorisé : le jeu propose de le réactiver quand le navigateur l'a oublié. */
  motor: string;
}
export const blankProfile = (): WheelProfile => ({
  v: 2, on: false, devices: [], steer: null, throttle: null, brake: null, clutch: null, shifter: 'aucun', gears: {}, up: null, down: null, buttons: {},
  range: 270, ratio: 0, curve: 1.3, dead: 0.01, force: 0.4, rumble: false, invert: false, recenter: true, center: 0.5, motor: '',
});

const KEY = 'driftlab-volant';
/** Tous les volants déjà réglés : un même volant a deux noms, l'un en mode manette, l'autre en mode force. */
const LIST = 'driftlab-volants';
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
  const old = (p.v as number) !== 2; // premiers réglages : force et vibrations étaient bien trop fortes, on repart des nouvelles valeurs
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
    v: 2,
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
    force: old ? d.force : num(p.force, d.force, 0, 1),
    rumble: !old && p.rumble === true,
    invert: p.invert === true,
    recenter: p.recenter !== false,
    center: num(p.center, d.center, 0, 1),
    motor: typeof p.motor === 'string' ? p.motor.slice(0, 80) : '',
  };
}
export function loadProfile(): WheelProfile {
  try {
    return readProfile(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return blankProfile();
  }
}
export function loadProfiles(): WheelProfile[] {
  try {
    const q = JSON.parse(localStorage.getItem(LIST) ?? '[]');
    return Array.isArray(q) ? q.map(readProfile).filter((p) => p.steer) : [];
  } catch {
    return [];
  }
}
const steerName = (p: WheelProfile): string => (p.steer ? (p.devices[p.steer.dev] ?? '') : '');
/** Enregistre le volant du moment, et le garde aussi parmi les volants connus. */
export function saveProfile(p: WheelProfile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
    if (!p.steer) return;
    const rest = loadProfiles().filter((q) => !same(steerName(q), steerName(p)));
    localStorage.setItem(LIST, JSON.stringify([p, ...rest].slice(0, 6)));
  } catch {
    // navigation privée : le réglage dure le temps de la partie
  }
}

/** Instantané d'un appareil : assez pour lire et pour apprendre, sans dépendre du navigateur (utile aux essais). */
export interface PadState {
  id: string;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
  /** Le navigateur le prend pour une manette de jeu ordinaire. */
  standard?: boolean;
}
/** Volants autorisés par le joueur et lus directement (`hidPad.ts`). */
export const hidPads: PadState[] = [];
export const pads = (): PadState[] => {
  let list: PadState[] = [];
  try {
    list = (navigator.getGamepads?.() ?? []).filter((g): g is Gamepad => !!g && g.connected).map((g) => ({ id: g.id, axes: g.axes, buttons: g.buttons, standard: g.mapping === 'standard' }));
  } catch {
    // manettes interdites par le navigateur
  }
  // le même volant n'est jamais compté deux fois : la liste du navigateur passe d'abord
  return hidPads.length ? [...list, ...hidPads.filter((h) => !list.some((g) => model(g.id) !== '' && model(g.id) === /\[([0-9a-f:]{9})\]$/.exec(h.id)?.[1]))] : list;
};
/** Volant en mode manette (X-Input) : le navigateur voit une manette de Xbox, et rien de son moteur. */
export const isGamepad = (p: PadState): boolean => p.standard === true || /xinput|x-?box|360 controller/i.test(p.id);
/** Nom à montrer au joueur, sans les numéros que le navigateur ajoute. */
export const padName = (id: string): string => id.replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').replace(/\s*[([].*$/, '').trim() || 'Volant';
/** Marque et modèle, en chiffres : Chrome et Firefox ne les écrivent pas pareil. */
const model = (id: string): string => {
  const c = /vendor:\s*([0-9a-f]{1,4})\s+product:\s*([0-9a-f]{1,4})/i.exec(id) ?? /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i.exec(id);
  return c ? `${c[1].padStart(4, '0')}:${c[2].padStart(4, '0')}`.toLowerCase() : '';
};
const same = (a: string, b: string): boolean => a === b || (model(a) !== '' && model(a) === model(b));

/** Appareils du profil, dans l'ordre où ils ont été enregistrés (deux appareils identiques restent distincts). */
export function match(devices: readonly string[], now: readonly PadState[]): (PadState | null)[] {
  const left = [...now];
  return devices.map((id) => {
    const exact = left.findIndex((p) => p.id === id);
    const k = exact < 0 ? left.findIndex((p) => same(p.id, id)) : exact;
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

  /** Appareil qui porte l'axe du volant, s'il est branché. */
  device(now: readonly PadState[] = pads()): PadState | null {
    const { steer, devices } = this.profile;
    return steer ? match(devices, now)[steer.dev] : null;
  }

  /**
   * Le volant réglé n'est plus là, mais un autre déjà réglé l'est : on passe au sien. C'est ce qui arrive quand le volant change de mode (manette
   * ou force) : pour l'ordinateur, c'est un autre appareil.
   */
  adopt(now: readonly PadState[] = pads()): boolean {
    if (!now.length || this.device(now)) return false;
    const p = loadProfiles().find((q) => match(q.devices, now)[q.steer!.dev]);
    if (!p) return false;
    this.profile = p;
    saveProfile(p);
    return true;
  }

  /** Volant branché que personne n'a encore réglé (les manettes ordinaires n'ont besoin de rien). */
  newcomer(now: readonly PadState[] = pads()): PadState | null {
    if (!now.length || this.device(now)) return null;
    return now.find((p) => !isGamepad(p) && p.axes.length > 0 && !/wireless controller|dualshock|dualsense|joy-con|pro controller/i.test(p.id)) ?? null;
  }
  private look = 0;

  /** @param lock angle de butée du volant de la voiture (rad). */
  update(lock: number, now: readonly PadState[] = pads()): WheelState | null {
    let p = this.profile;
    if (!p.steer) {
      this.present = false;
      return null;
    }
    let at = match(p.devices, now);
    if (!at[p.steer.dev] && now.length && ++this.look % 30 === 0 && this.adopt(now)) {
      p = this.profile;
      at = match(p.devices, now);
    }
    this.present = !!at[p.steer!.dev];
    if (!this.present) this.awake.clear();
    if (!this.present || !p.on) return null;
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

/** Bout de course d'un axe pendant une étape, et tout ce qu'il a parcouru. */
export interface End {
  at: number;
  gap: number;
}
/**
 * Butées du volant. Rien ne se valide tout seul : on retient tout ce que chaque axe a parcouru, aussi lentement que le joueur le veut, et c'est lui
 * qui dit « j'y suis ». S'il a déjà relâché le volant, le point le plus loin compte quand même.
 */
export class Sweep {
  private readonly axes: { from: number; low: number; high: number; last: 'bas' | 'haut' | '' }[][] = [];
  constructor(now: readonly PadState[]) {
    this.track(now);
  }

  track(now: readonly PadState[]): void {
    now.forEach((p, d) => {
      const list = (this.axes[d] ??= []);
      p.axes.forEach((x, n) => {
        const a = (list[n] ??= { from: x, low: x, high: x, last: '' });
        // une pédale annonce 0 tant qu'on ne l'a pas touchée, puis saute à son vrai repos : ce saut n'est pas un mouvement
        if (a.from === 0 && a.low === 0 && a.high === 0 && Math.abs(x) > 0.9) a.from = a.low = a.high = x;
        a.low = Math.min(a.low, x);
        a.high = Math.max(a.high, x);
        // dernier bout atteint, en laissant de côté celui d'où l'axe est parti
        const span = a.high - a.low;
        if (x < a.low + 0.08 * span && a.from - a.low > 0.25 * span) a.last = 'bas';
        else if (x > a.high - 0.08 * span && a.high - a.from > 0.25 * span) a.last = 'haut';
      });
    });
  }

  /** Bout atteint par chaque axe : le dernier visité, même si le volant est déjà revenu au milieu. */
  ends(now: readonly PadState[]): End[][] {
    return now.map((p, d) =>
      p.axes.map((x, n) => {
        const a = this.axes[d]?.[n];
        if (!a || !a.last) return { at: x, gap: 0 };
        const at = a.last === 'bas' ? a.low : a.high;
        // parti de la butée, dégagé un peu, puis revenu : la butée, c'est là où il est
        if (Math.abs(x) > 0.85 && Math.abs(at) < 0.85 && Math.abs(x - a.from) < 0.1) return { at: x, gap: a.high - a.low };
        return { at, gap: a.high - a.low };
      }),
    );
  }

  /** Axe qui a le plus bougé depuis le début : d'où il est parti, où il est, et tout ce qu'il a parcouru. */
  moved(now: readonly PadState[]): { dev: number; n: number; x: number; from: number; low: number; high: number; gap: number; up: boolean } | null {
    let out: ReturnType<Sweep['moved']> = null;
    now.forEach((p, dev) =>
      p.axes.forEach((x, n) => {
        const a = this.axes[dev]?.[n];
        if (!a || Math.abs(x) > 1.05) return; // une croix directionnelle vaut plus de 1 au repos
        const gap = a.high - a.low;
        if (!out || gap > out.gap) out = { dev, n, x, from: a.from, low: a.low, high: a.high, gap, up: a.last === 'haut' };
      }),
    );
    return out;
  }
}
/** Axe du volant : il a bougé aux deux étapes, et ses bouts à gauche et à droite sont les plus éloignés. Une pédale effleurée au passage ne trompe pas. */
export const steerOf = (left: readonly End[][], right: readonly End[][]): SteerSource | null => {
  let out: SteerSource | null = null;
  let best = 0.25;
  left.forEach((list, dev) =>
    list.forEach((l, n) => {
      const r = right[dev]?.[n];
      const far = r ? Math.abs(l.at - r.at) : 0;
      if (!r || l.gap < 0.15 || r.gap < 0.15 || Math.abs(l.at) > 1.05 || Math.abs(r.at) > 1.05 || far <= best) return;
      best = far;
      out = { dev, n, left: l.at, right: r.at, center: (l.at + r.at) / 2 };
    }),
  );
  return out;
};
const RANGES = [180, 270, 360, 540, 720, 900, 1080];
/** Rotation totale, déduite d'un quart de tour : `part` est la part de toute la course que ce quart de tour a prise. */
export const rangeOf = (part: number): number | null => {
  if (!(part > 0.04)) return null;
  const r = 90 / part;
  const near = RANGES.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a));
  return Math.abs(near - r) < 0.13 * near ? near : Math.min(1440, Math.max(90, Math.round(r / 10) * 10));
};

/**
 * « J'y suis » avec les mains sur le volant : un bouton gardé appuyé presque une seconde. Un simple appui ne compte pas, on en frôle toujours un en
 * tournant ; les pédales et gâchettes, progressives, non plus.
 */
export class Nod {
  private readonly held = new Map<string, number>();
  private readonly soft = new Set<string>();
  private first = true;
  /** Part de l'appui déjà faite (0 à 1). */
  level = 0;
  update(now: readonly PadState[], dt: number, skip?: Source | null): boolean {
    let most = 0;
    now.forEach((p, d) =>
      p.buttons.forEach((b, n) => {
        const k = `${d}/${n}`;
        if ((b.value > 0.03 && b.value < 0.97) || (p.standard && (n === 6 || n === 7))) this.soft.add(k);
        if (this.soft.has(k) || (skip?.kind === 'bouton' && skip.dev === d && skip.n === n) || !(b.pressed || b.value > 0.9)) return void this.held.delete(k);
        // déjà enfoncé en arrivant (levier resté dans un rapport, interrupteur) : il ne dit rien
        const t = this.first ? -Infinity : (this.held.get(k) ?? 0) + dt;
        this.held.set(k, t);
        most = Math.max(most, t);
      }),
    );
    this.first = false;
    this.level = Math.min(1, most / 0.7);
    return most > 0.7;
  }
}

/** Repère quelle commande le joueur est en train de montrer. On l'alimente image par image. */
export class Learner {
  private readonly base: { axes: number[]; buttons: number[] }[];
  private readonly low: number[][];
  private readonly high: number[][];
  private hold = 0;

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

  /** Commande qui bouge le plus en ce moment, pour la montrer : sa part de course (0 à 1). */
  level = 0;

  /** Pédale enfoncée puis relâchée : sa course complète. Une pédale peut aussi n'être qu'un bouton. */
  pedal(now: readonly PadState[], dt: number): Source | null {
    this.track(now);
    this.level = 0;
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
        if (gap > 0.35) this.level = Math.max(this.level, Math.min(1, Math.abs(x - rest) / Math.max(gap, 0.9)));
        if (gap < 0.35 || Math.abs(x - rest) > 0.16 * gap) return;
        if (!out || gap > out.gap) out = { gap, s: { kind: 'axe', dev, n, from: x, to: up > down ? this.high[dev][n] : this.low[dev][n] } };
      });
      p.buttons.forEach((b, n) => {
        const key = `${dev}/${n}`;
        this.top.set(key, Math.max(this.top.get(key) ?? 0, b.value, b.pressed ? 1 : 0));
        if (p.standard && (n === 6 || n === 7)) this.level = Math.max(this.level, b.value);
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
