import { BODIES, FAMILIES, type FamilyId } from '../bodies/catalog';
import { ENGINES } from '../vehicles/parts/engines';
import type { MotorPlace } from '../vehicles/types';
import { MOTIFS } from './motifs';
import { AEROS, AIDS, AUX_BATTERIES, BRAKES, DIFFS, EXHAUSTS, FINISHES, GEARBOXES, GLOWS, GLOW_FX, GRILLES, HORNS, HV_BATTERIES, KITS, LEDS, MOTORS, NITROS, REGENS, RIMS, SEATS, STEERINGS, SUSPENSIONS, TANKS, TIPS, TIRES, TOPS, WEIGHTS, WHEELS, type AeroId, type Finish, type GlowFx, type GlowId, type GrilleStyle, type HornId, type KitId, type LedStyle, type SeatStyle, type TipStyle, type TopId, type WheelStyle } from './parts';

export type Energy = 'essence' | 'diesel' | 'hybride' | 'electrique';
/** Roues entraînées par le moteur thermique ; `aucune` : il ne fait que produire du courant (hybride série). */
export type Drive = 'traction' | 'propulsion' | 'integrale' | 'aucune';

/** Une voiture du garage : la liste des pièces choisies. C'est elle qui est enregistrée, tout le reste s'en déduit. */
export interface CarConfig {
  v: 1;
  id: string;
  name: string;
  /** `origine` : le coupé du début ; sinon une des 80 carrosseries. */
  body: string;
  energy: Energy;
  engine: string;
  gearbox: string;
  drive: Drive;
  motors: Partial<Record<MotorPlace, string>>;
  battery: string;
  aux: string;
  diff: string;
  tires: string;
  /** −1 étroits, 0 d'origine, 1 larges, 2 très larges. */
  tireWidth: number;
  rims: string;
  rimSize: number; // pouces, 0 = d'origine
  rimColor: string;
  brakes: string;
  caliper: string;
  suspension: string;
  height: number; // mm par rapport à la suspension choisie
  steering: string;
  tank: string;
  aids: string;
  regen: string;
  aero: AeroId;
  led: LedStyle;
  grille: GrilleStyle;
  paint: string;
  finish: Finish;
  /** Dessin de la peinture ('' : aucun), sa deuxième couleur, sa taille (1 : normale) et le numéro de course ('' : aucun). */
  motif: string;
  second: string;
  motifSize: number;
  number: string;
  roof: string; // '' = comme la caisse
  leather: string;
  accent: string;
  tint: number; // 0 vitres claires … 3 très sombres
  plate: string;
  // ---- préparation
  tune: number; // 0 de série … 3 compétition
  exhaust: string;
  tips: TipStyle;
  nitro: string;
  weight: string;
  /** Couleur de l'arceau, '' : aucun. */
  cage: string;
  final: number; // %, pont plus court (> 0) ou plus long
  // ---- géométrie, tout en écart par rapport à la suspension choisie
  camberF: number; // °
  camberR: number;
  spacerF: number; // mm par roue
  spacerR: number;
  stiff: number; // %
  balance: number; // −50 sage … +50 joueuse
  bias: number; // points de freinage en plus à l'avant
  pressure: number; // bar
  // ---- style
  kit: KitId;
  kitColor: string;
  hood: string;
  mirrors: string;
  top: TopId;
  beam: string;
  smoked: boolean;
  glow: GlowId;
  glowColor: string;
  glowFx: GlowFx;
  wheel: WheelStyle;
  seats: SeatStyle;
  stitch: string;
  horn: HornId;
  letters: string;
  smoke: string;
}

/** La voiture de Driftlab telle qu'elle a toujours été. */
export const ORIGINAL: CarConfig = {
  v: 1,
  id: 'origine',
  name: 'Coupé d’origine',
  body: 'origine',
  energy: 'essence',
  engine: 'i4-20a',
  gearbox: 'man6',
  drive: 'propulsion',
  motors: {},
  battery: '',
  aux: 'a-50',
  diff: 'lsd',
  tires: 'sport',
  tireWidth: 0,
  rims: 'dix',
  rimSize: 0,
  rimColor: '',
  brakes: 'sport',
  caliper: '#c01822',
  suspension: 'sport',
  height: 0,
  steering: 'route',
  tank: 't-55',
  aids: 'abs',
  regen: 'normale',
  aero: 'origine',
  led: 'origine',
  grille: 'origine',
  paint: '',
  finish: 'metal',
  motif: '',
  second: '#f4f5f6',
  motifSize: 1,
  number: '',
  roof: '',
  leather: '#26272b',
  accent: '#8a4f2c',
  tint: 1,
  plate: 'DRIFTLAB',
  tune: 0,
  exhaust: 'serie',
  tips: 'origine',
  nitro: '',
  weight: 'complet',
  cage: '',
  final: 0,
  camberF: 0,
  camberR: 0,
  spacerF: 0,
  spacerR: 0,
  stiff: 0,
  balance: 0,
  bias: 0,
  pressure: 0,
  kit: 'aucun',
  kitColor: 'noir',
  hood: '',
  mirrors: '',
  top: '',
  beam: '#ffe9c6',
  smoked: false,
  glow: 'aucune',
  glowColor: 'mode',
  glowFx: 'fixe',
  wheel: 'rond',
  seats: 'serie',
  stitch: '',
  horn: 'double',
  letters: '',
  smoke: '',
};
/** Rien n'a été changé : c'est la voiture d'origine, au boulon près. */
export const isOriginal = (c: CarConfig): boolean => c.body === 'origine' && (Object.keys(ORIGINAL) as (keyof CarConfig)[]).every((k) => k === 'id' || k === 'name' || JSON.stringify(c[k]) === JSON.stringify(ORIGINAL[k]));

/** Tout ce qui change la mécanique, sans la décoration : deux voitures de même clé roulent exactement pareil. */
const PLAIN: (keyof CarConfig)[] = ['id', 'name', 'paint', 'finish', 'motif', 'second', 'motifSize', 'number', 'roof', 'leather', 'accent', 'tint', 'plate', 'rimColor', 'caliper', 'led', 'grille', 'tips', 'kitColor', 'hood', 'mirrors', 'beam', 'smoked', 'glow', 'glowColor', 'glowFx', 'wheel', 'seats', 'stitch', 'horn', 'letters', 'smoke'];
export const mechanics = (c: CarConfig): string => JSON.stringify({ ...c, cage: c.cage ? 1 : 0, ...Object.fromEntries(PLAIN.map((k) => [k, 0])) });

type Preset = Partial<CarConfig>;
/** Équipement de départ de chaque famille : cohérent, pour qu'une carrosserie choisie roule tout de suite bien. */
const FAMILY: Record<FamilyId, Preset> = {
  citadine: { engine: 'i3-10t', gearbox: 'man6', drive: 'traction', diff: 'libre', tires: 'route', brakes: 'serie', suspension: 'route', tank: 't-35', aids: 'route', steering: 'douce', finish: 'metal' },
  berline: { engine: 'i4-20t', gearbox: 'auto8', drive: 'propulsion', diff: 'libre', tires: 'route', brakes: 'serie', suspension: 'route', tank: 't-55', aids: 'route', finish: 'metal' },
  sport: { engine: 'i6-30t', gearbox: 'dct7', drive: 'propulsion', diff: 'lsd', tires: 'sport', brakes: 'sport', suspension: 'sport', tank: 't-55', aids: 'sport', steering: 'sport', finish: 'metal' },
  supercar: { engine: 'v8-40t', gearbox: 'dct8', drive: 'propulsion', diff: 'piste', tires: 'semi', brakes: 'ceramique', suspension: 'piste', tank: 't-80', aids: 'sport', steering: 'sport', aux: 'a-li', finish: 'nacre' },
  suv: { engine: 'i6-30t', gearbox: 'auto8', drive: 'integrale', diff: 'libre', tires: 'route', brakes: 'sport', suspension: 'route', tank: 't-80', aids: 'route', steering: 'douce', aux: 'a-80', finish: 'metal' },
  '4x4': { energy: 'diesel', engine: 'd6-30t', gearbox: 'auto8', drive: 'integrale', diff: 'vis', tires: 'boue', brakes: 'serie', suspension: 'rehausse', tank: 't-130', aids: 'route', steering: 'douce', aux: 'a-120', finish: 'uni' },
  pickup: { engine: 'v8-50a', gearbox: 'auto10', drive: 'integrale', diff: 'lsd', tires: 'boue', brakes: 'serie', suspension: 'route', tank: 't-130', aids: 'route', steering: 'douce', aux: 'a-80', finish: 'metal' },
  limousine: { engine: 'v12-60t', gearbox: 'auto8', drive: 'propulsion', diff: 'libre', tires: 'route', brakes: 'sport', suspension: 'air', tank: 't-80', aids: 'route', steering: 'douce', aux: 'a-80', finish: 'metal', tint: 3, leather: '#e6ded0' },
};
/** Quelques carrosseries arrivent avec un équipement qui leur ressemble. */
const SPECIAL: Record<string, Preset> = {
  'cit-ricochet': { engine: 'i4-20t', diff: 'vis', tires: 'sport', suspension: 'sport', brakes: 'sport', paint: '#f7b500' },
  'cit-zephyrine': { energy: 'electrique', motors: { avant: 'e-120' }, battery: 'p-52', tires: 'eco', rims: 'aero', paint: '#e8e2d2' },
  'cit-trefle': { energy: 'electrique', motors: { arriere: 'e-70' }, battery: 'h-25', tires: 'eco', paint: '#1f8a4c' },
  'cit-cube': { energy: 'hybride', engine: 'i4-18h', gearbox: 'cvt', motors: { boite: 'b-90' }, battery: 'h-2', paint: '#7ec8e3' },
  'ber-meandre': { energy: 'electrique', motors: { avant: 'e-120', arriere: 'e-220' }, battery: 'p-77', rims: 'aero', paint: '#8d9a99' },
  'ber-corvin': { engine: 'v8-40t', drive: 'integrale', tires: 'sport', paint: '#12225c' },
  'ber-sillage': { energy: 'hybride', engine: 'i4-20t', motors: { boite: 'b-90' }, battery: 'h-14' },
  'spo-nebuleuse': { engine: 'f6-40a', gearbox: 'man6', paint: '#c3c7cc' },
  'spo-harmattan': { engine: 'v8-62c', gearbox: 'man6', tires: 'drift', paint: '#ff5a00', finish: 'uni', exhaust: 'libre', smoke: '#ff9a2a', camberF: -2 },
  'spo-ketch': { engine: 'i4-20a', gearbox: 'man6', tank: 't-35', paint: '#0b3d2e' },
  'spo-silex': { engine: 'i6-30t', gearbox: 'man6', drive: 'integrale', aero: 'aileron', paint: '#0067b1' },
  'spo-ravin': { engine: 'i5-25t', gearbox: 'seq6', drive: 'integrale', diff: 'piste', suspension: 'rehausse', paint: '#f4f5f6', finish: 'uni', top: 'rampe', weight: 'course', cage: '#c01822', seats: 'baquet', exhaust: 'sport' },
  'sup-quasar': { energy: 'electrique', motors: { avant: 'e-220', arriere: 'e-2x350' }, battery: 'p-125', paint: '#5b2a86' },
  'sup-obsidienne': { engine: 'v12-65a', drive: 'integrale', paint: '#0c0d0f' },
  'sup-orage': { engine: 'v10-52a', paint: '#f7b500' },
  'sup-rapace': { energy: 'hybride', engine: 'v8-40t', motors: { avant: 'e-2x130', vilebrequin: 'v-70' }, battery: 'h-8', paint: '#1f8a4c' },
  'sup-aiguillon': { engine: 'f4-24t', gearbox: 'man6', tank: 't-35' },
  'sup-adagio': { engine: 'v12-60t', paint: '#e8e2d2' },
  'sup-flibustier': { energy: 'hybride', engine: 'v6-30t', gearbox: 'seq6', motors: { avant: 'e-320' }, battery: 'h-8', tires: 'slick', paint: '#f4f5f6' },
  'suv-rivage': { energy: 'electrique', motors: { avant: 'e-160a', arriere: 'e-220' }, battery: 'p-100', rims: 'aero', paint: '#4b5056' },
  'suv-saccade': { engine: 'v8-40t', tires: 'sport', suspension: 'sport', brakes: 'ceramique', paint: '#1f8a4c' },
  'suv-pollen': { energy: 'hybride', engine: 'i4-18h', gearbox: 'cvt', drive: 'traction', motors: { boite: 'b-90', arriere: 'e-70' }, battery: 'h-2', roof: '#f4f5f6', paint: '#f7b500' },
  'pic-colosse': { energy: 'diesel', engine: 'd8-67t', aux: 'a-120' },
  'pic-arete': { energy: 'electrique', motors: { avant: 'e-220', arriere: 'e-2x250' }, battery: 'p-190', paint: '#c3c7cc', finish: 'satin' },
  'pic-fulgure': { engine: 'v8-62c', drive: 'propulsion', tires: 'sport', suspension: 'sport', paint: '#ff5a00' },
  'pic-lagon': { engine: 'i4-20t', drive: 'traction', tires: 'route', paint: '#00a3a1' },
  'lim-nocturne': { energy: 'electrique', motors: { avant: 'e-160a', arriere: 'e-320' }, battery: 'p-125', paint: '#12225c' },
  'lim-chancellerie': { energy: 'hybride', engine: 'i6-30t', motors: { boite: 'b-145' }, battery: 'h-25' },
};

/** Teintes et jantes de départ, tirées à tour de rôle : deux voisines du catalogue ne se ressemblent pas. */
const LOOKS: Record<FamilyId, [paints: string, rims: string]> = {
  citadine: ['#0067b1 #c8102e #f4f5f6 #00a3a1 #c86bb8 #1f8a4c #7f858c #f7b500 #12225c #ff5a00', 'cinqdouble cinq multi blade etoile'],
  berline: ['#4b5056 #12225c #f4f5f6 #7a0f1c #c3c7cc #0c0d0f #0b3d2e #8d9a99 #0067b1 #b08d57', 'multi cinqdouble blade turbine cinq'],
  sport: ['#c8102e #f7b500 #0067b1 #c3c7cc #1f8a4c #ff5a00 #f4f5f6 #5b2a86 #12225c #8d9a99', 'cinqdouble croise blade etoile course'],
  supercar: ['#ff5a00 #c8102e #d8e04a #0067b1 #f4f5f6 #7a0f1c #00a3a1 #c3c7cc #5b2a86 #1f8a4c', 'course croise etoile blade monobloc'],
  suv: ['#0b3d2e #f4f5f6 #7f858c #12225c #7a0f1c #b08d57 #0c0d0f #00a3a1 #c3c7cc #6b4a2f', 'turbine cinq multi blade etoile'],
  '4x4': ['#7c8f6a #e8e2d2 #ff5a00 #4b5056 #f7b500 #7ec8e3 #6b4a2f #c8102e #f4f5f6 #0b3d2e', 'acier etoile cinq'],
  pickup: ['#c8102e #0067b1 #f4f5f6 #4b5056 #f7b500 #1f8a4c #0c0d0f #b08d57 #7a0f1c #8d9a99', 'etoile acier cinq blade'],
  limousine: ['#0c0d0f #f4f5f6 #12225c #7a0f1c #c3c7cc #0b3d2e #6b4a2f #4b5056 #e8e2d2 #5b2a86', 'toile multi turbine'],
};
const looks = (family: FamilyId, body: string): Preset => {
  const k = Math.max(0, BODIES.filter((b) => b.family === family).findIndex((b) => b.id === body));
  const [paints, rims] = LOOKS[family].map((q) => q.split(' '));
  return { paint: paints[k % paints.length], rims: rims[k % rims.length] };
};

const FAMILY_OF = new Map(BODIES.map((b) => [b.id, b.family]));
let serial = 0;
export const newId = (): string => `v${Date.now().toString(36)}${(serial++).toString(36)}`;

/** Voiture neuve sur cette carrosserie, avec l'équipement qui lui va. */
export function starter(body: string, id = newId()): CarConfig {
  if (body === 'origine') return { ...ORIGINAL, motors: {}, id };
  const b = BODIES.find((q) => q.id === body) ?? BODIES[0];
  return legal({ ...ORIGINAL, motors: {}, ...FAMILY[b.family], ...looks(b.family, b.id), ...SPECIAL[b.id], id, name: b.name, body: b.id });
}
export const familyOf = (body: string): FamilyId => FAMILY_OF.get(body) ?? 'sport';
export const familyName = (body: string): string => FAMILIES.find((f) => f.id === familyOf(body))?.name ?? '';
/** Le moteur thermique est-il derrière les sièges ? */
export const isMid = (body: string): boolean => BODIES.find((b) => b.id === body)?.design.engine === 'central';

/** Carrosseries découvertes : rien ne tient sur leur toit. */
const OPEN = new Set(BODIES.filter((b) => b.design.rear === 'cabriolet').map((b) => b.id));
export const isOpen = (body: string): boolean => OPEN.has(body);
const known = <T extends { id: string }>(list: readonly T[], id: unknown, fallback: string): string => (list.some((p) => p.id === id) ? (id as string) : fallback);
const color = (c: unknown, d: string): string => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : d);

/** Couple maximal que l'embrayage reçoit : au-delà, la courroie d'une variation continue ne tiendrait pas. */
export const CVT_MAX = 430;
export const engineTorque = (id: string): number => {
  const cal = TORQUE.get(id);
  return cal ?? 210;
};
const TORQUE = new Map<string, number>();
/** Renseigné une fois par la fabrique (relevés du banc). */
export const setTorque = (id: string, nm: number): void => void TORQUE.set(id, nm);

/**
 * Ramène une liste de pièces à une voiture qui peut exister : une électrique n'a pas de boîte, un moteur central n'entraîne pas les roues
 * avant seules, une hybride a au moins un moteur électrique… Sert aussi à relire une sauvegarde ancienne ou abîmée.
 */
export function legal(q: Partial<CarConfig>): CarConfig {
  const c: CarConfig = { ...ORIGINAL, ...q, v: 1, motors: { ...(q.motors ?? {}) } };
  c.body = c.body === 'origine' || FAMILY_OF.has(c.body) ? c.body : 'origine';
  c.name = String(c.name ?? '').slice(0, 28) || 'Ma voiture';
  c.id = String(c.id || newId());
  c.plate = String(c.plate ?? '').toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 9);
  if (!['essence', 'diesel', 'hybride', 'electrique'].includes(c.energy)) c.energy = 'essence';
  c.engine = known(ENGINES, c.engine, 'i4-20a');
  const fuel = (id: string): string => ENGINES.find((e) => e.id === id)!.fuel;
  if (c.energy === 'essence' && fuel(c.engine) !== 'essence') c.engine = 'i4-20t';
  if (c.energy === 'diesel' && fuel(c.engine) !== 'diesel') c.engine = 'd4-20t';
  c.gearbox = known(GEARBOXES, c.gearbox, 'man6');
  if (c.gearbox === 'cvt' && engineTorque(c.engine) * [1, 1.15, 1.3, 1.6][Number(c.tune) || 0] > CVT_MAX) c.gearbox = 'auto8';
  // moteurs électriques
  for (const p of ['vilebrequin', 'boite', 'avant', 'arriere'] as MotorPlace[]) {
    const m = MOTORS.find((x) => x.id === c.motors[p]);
    if (!m || !m.places.includes(p)) delete c.motors[p];
  }
  if (c.energy === 'essence' || c.energy === 'diesel') {
    c.motors = {};
    c.battery = '';
  } else if (c.energy === 'electrique') {
    delete c.motors.vilebrequin;
    delete c.motors.boite;
    if (!c.motors.avant && !c.motors.arriere) c.motors.arriere = 'e-220';
    c.battery = known(HV_BATTERIES, c.battery, 'p-77');
    if (!HV_BATTERIES.find((b) => b.id === c.battery)!.floor && c.battery !== 'h-25') c.battery = 'p-77';
  } else {
    if (!Object.keys(c.motors).length) c.motors = isMid(c.body) ? { avant: 'e-120' } : { arriere: 'e-120' };
    c.battery = known(HV_BATTERIES, c.battery, 'h-14');
    if (HV_BATTERIES.find((b) => b.id === c.battery)!.floor) c.battery = 'h-25';
    // un moteur 48 V ne se branche pas sur 400 volts, et inversement
    const mild = Object.values(c.motors).every((m) => m === 'v-48');
    if (mild) c.battery = 'h-48';
    else {
      if (c.motors.vilebrequin === 'v-48') delete c.motors.vilebrequin;
      if (c.battery === 'h-48') c.battery = 'h-2';
    }
  }
  if (!['traction', 'propulsion', 'integrale', 'aucune'].includes(c.drive)) c.drive = 'propulsion';
  if (c.drive === 'aucune' && (c.energy !== 'hybride' || (!c.motors.avant && !c.motors.arriere))) c.drive = isMid(c.body) ? 'propulsion' : 'traction';
  if (c.drive === 'aucune') {
    // le moteur thermique entraîne une génératrice en bout de vilebrequin
    delete c.motors.boite;
    c.motors.vilebrequin = 'v-70';
  }
  if (isMid(c.body) && c.drive === 'traction') c.drive = 'propulsion';
  c.aux = known(AUX_BATTERIES, c.aux, 'a-50');
  c.diff = known(DIFFS, c.diff, 'libre');
  c.tires = known(TIRES, c.tires, 'sport');
  c.tireWidth = Math.max(-1, Math.min(2, Math.round(Number(c.tireWidth) || 0)));
  c.rims = known(RIMS, c.rims, 'dix');
  c.rimSize = Math.max(0, Math.min(24, Math.round(Number(c.rimSize) || 0)));
  c.brakes = known(BRAKES, c.brakes, 'sport');
  c.suspension = known(SUSPENSIONS, c.suspension, 'route');
  c.height = Math.max(-40, Math.min(80, Math.round(Number(c.height) || 0)));
  c.steering = known(STEERINGS, c.steering, 'route');
  c.tank = known(TANKS, c.tank, 't-55');
  c.aids = known(AIDS, c.aids, 'route');
  c.regen = known(REGENS, c.regen, 'normale');
  c.aero = known(AEROS, c.aero, 'origine') as AeroId;
  c.finish = known(FINISHES, c.finish, 'metal') as Finish;
  c.motif = known(MOTIFS, c.motif, '');
  c.second = color(c.second, '#f4f5f6');
  c.motifSize = Math.max(0.4, Math.min(2, Math.round((Number(c.motifSize) || 1) * 20) / 20));
  c.number = String(c.number ?? '').replace(/[^0-9]/g, '').slice(0, 3);
  c.led = (LEDS.some(([k]) => k === c.led) ? c.led : 'origine') as LedStyle;
  c.grille = (GRILLES.some(([k]) => k === c.grille) ? c.grille : 'origine') as GrilleStyle;
  c.paint = c.paint === '' ? '' : color(c.paint, '#c8102e');
  if (c.body !== 'origine' && c.paint === '') c.paint = '#c8102e';
  c.roof = c.roof === '' ? '' : color(c.roof, '');
  c.rimColor = c.rimColor === '' || c.rimColor === 'chrome' ? c.rimColor : color(c.rimColor, '');
  c.caliper = color(c.caliper, '#c01822');
  c.leather = color(c.leather, '#26272b');
  c.accent = color(c.accent, '#8a4f2c');
  c.tint = Math.max(0, Math.min(3, Math.round(Number(c.tint) || 0)));
  // préparation, géométrie, style
  const within = (x: unknown, a: number, b: number, step: number): number => Math.round(Math.max(a, Math.min(b, Math.round((Number(x) || 0) / step) * step)) * 100) / 100;
  const among = <T extends string>(list: readonly (readonly [T, string])[], x: unknown, d: T): T => (list.some(([k]) => k === x) ? (x as T) : d);
  c.tune = c.energy === 'electrique' ? 0 : within(c.tune, 0, 3, 1);
  c.exhaust = known(EXHAUSTS, c.exhaust, 'serie');
  c.tips = among(TIPS, c.tips, 'origine');
  c.nitro = c.energy === 'electrique' ? '' : known(NITROS, c.nitro, '');
  c.weight = known(WEIGHTS, c.weight, 'complet');
  c.cage = c.cage === '' ? '' : color(c.cage, '');
  c.final = c.energy === 'electrique' ? 0 : within(c.final, -20, 30, 2);
  c.camberF = within(c.camberF, -6, 2, 0.5);
  c.camberR = within(c.camberR, -6, 2, 0.5);
  c.spacerF = within(c.spacerF, 0, 40, 5);
  c.spacerR = within(c.spacerR, 0, 40, 5);
  c.stiff = within(c.stiff, -40, 60, 5);
  c.balance = within(c.balance, -50, 50, 5);
  c.bias = within(c.bias, -12, 12, 1);
  c.pressure = within(c.pressure, -0.8, 0.8, 0.1);
  c.kit = c.body === 'origine' ? 'aucun' : (known(KITS, c.kit, 'aucun') as KitId);
  c.kitColor = c.kitColor === 'carbone' || c.kitColor === 'caisse' ? c.kitColor : c.kitColor === 'noir' ? 'noir' : color(c.kitColor, 'noir');
  c.hood = c.hood === '' || c.hood === 'carbone' ? c.hood : color(c.hood, '');
  c.mirrors = c.mirrors === '' || c.mirrors === 'carbone' ? c.mirrors : color(c.mirrors, '');
  c.top = (TOPS.some((t) => t.id === c.top) && !(OPEN.has(c.body) && c.top) ? c.top : '') as TopId;
  c.beam = color(c.beam, ORIGINAL.beam);
  c.smoked = !!c.smoked;
  c.glow = known(GLOWS, c.glow, 'aucune') as GlowId;
  c.glowColor = c.glowColor === 'mode' ? 'mode' : color(c.glowColor, 'mode');
  c.glowFx = among(GLOW_FX, c.glowFx, 'fixe');
  c.wheel = among(WHEELS, c.wheel, 'rond');
  c.seats = among(SEATS, c.seats, 'serie');
  c.stitch = c.stitch === '' ? '' : color(c.stitch, '');
  c.horn = known(HORNS, c.horn, 'double') as HornId;
  c.letters = c.letters === '' ? '' : color(c.letters, '');
  c.smoke = c.smoke === '' ? '' : color(c.smoke, '');
  return c;
}
