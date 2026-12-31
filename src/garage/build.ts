import { BODIES, bodyOf, type FamilyId } from '../bodies/catalog';
import type { Design } from '../bodies/build';
import { ShapePlan, surfaceOf } from '../bodies/plan';
import type { BodySurface } from '../bodies/surface';
import { ORIGINAL_PLAN, shiftedPlan } from '../sim/bodyPlan';
import { DEG, clamp, interp } from '../sim/math';
import { ENGINES, engineSpec } from '../vehicles/parts/engines';
import { litres } from '../vehicles/parts/engineKit';
import { sportCoupe } from '../vehicles/sportCoupe';
import type { AxleSpec, CarSpec, ElectricSpec, EngineSpec, GearboxSpec, MotorPlace, PowerLayout, TireSpec } from '../vehicles/types';
import { ORIGINAL, legal, mechanics, setTorque, type CarConfig } from './config';
import { AEROS, AIDS, AUX_BATTERIES, BRAKES, DIFFS, EXHAUSTS, GEARBOXES, HV_BATTERIES, KITS, MOTORS, NITROS, REGENS, RIMS, STEERINGS, SUSPENSIONS, TANKS, TIRES, TOPS, WEIGHTS, byId } from './parts';

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const PETROL = 0.745;
const DIESEL = 0.832;

/** Ce que la fabrique doit savoir d'une carrosserie, dans le repère de dessin (x = 0 à l'essieu avant, y = 0 au sol). */
interface Base {
  family: FamilyId;
  wb: number;
  xf: number;
  xr: number;
  W: number;
  H: number;
  gc: number;
  rF: number;
  rR: number;
  cowl: number;
  header: number;
  seat: number;
  hood: (x: number) => number;
  /** Demi-largeur de caisse au-dessus de chaque roue. */
  halfF: number;
  halfR: number;
  shell: number; // kg, caisse nue avec vitres, sièges, planche de bord
  cd: number;
  cl: number;
  mid: boolean;
  open: boolean;
  benne: boolean;
  /** Largeur de pneu et hauteur de flanc d'origine, avant et arrière. */
  tireF: number;
  tireR: number;
  wall: number;
  design: Design | null;
  surface: BodySurface | null;
}

/** Masse de la caisse nue (kg par m³ d'encombrement), traînée et appui, largeurs de pneus, flanc. */
const FAMILY: Record<FamilyId, { shell: number; cd: number; cl: number; tires: [number, number]; wall: number }> = {
  citadine: { shell: 72, cd: 0.31, cl: 0, tires: [0.195, 0.195], wall: 0.1 },
  berline: { shell: 80, cd: 0.27, cl: 0.02, tires: [0.235, 0.245], wall: 0.1 },
  sport: { shell: 78, cd: 0.31, cl: 0.14, tires: [0.255, 0.285], wall: 0.088 },
  supercar: { shell: 73, cd: 0.34, cl: 0.62, tires: [0.265, 0.335], wall: 0.08 },
  suv: { shell: 85, cd: 0.33, cl: 0, tires: [0.265, 0.265], wall: 0.115 },
  '4x4': { shell: 92, cd: 0.46, cl: -0.04, tires: [0.275, 0.275], wall: 0.165 },
  pickup: { shell: 75, cd: 0.41, cl: -0.04, tires: [0.275, 0.275], wall: 0.16 },
  limousine: { shell: 94, cd: 0.29, cl: 0, tires: [0.255, 0.255], wall: 0.105 },
};
/** Carrosseries dessinées pour glisser dans l'air. */
const SLICK = new Set(['cit-zephyrine', 'ber-meandre', 'suv-rivage', 'lim-nocturne', 'sup-quasar', 'spo-nebuleuse']);

function baseOf(c: CarConfig): Base {
  if (c.body === 'origine')
    return {
      family: 'sport', wb: 2.62, xf: 0.9624, xr: -3.6376, W: 1.96, H: 1.3, gc: 0.19, rF: 0.3568, rR: 0.3728, cowl: -0.5576, header: -1.31, seat: -1.78,
      hood: (x) => interp([[-0.56, 0.93], [0.2, 0.88], [0.96, 0.78]], x), halfF: 1.032, halfR: 1.092, shell: 860, cd: 0.307, cl: 0.12, mid: false, open: false, benne: false,
      tireF: 0.309, tireR: 0.384, wall: 0.084, design: null, surface: null,
    };
  const b = bodyOf(c.body) ?? BODIES[0];
  const d = b.design;
  const S = surfaceOf(b.id, d);
  const s = S.s;
  const F = FAMILY[b.family];
  const L = S.xf - S.xr;
  const open = d.rear === 'cabriolet';
  return {
    family: b.family, wb: s.wb, xf: S.xf, xr: S.xr, W: s.W, H: s.H, gc: s.gc, rF: s.rF, rR: s.rR, cowl: s.cowl, header: s.header,
    seat: Math.max(Math.min(s.cowl - 1.24, s.header - 0.44), d.pillarB - 0.1),
    hood: (x) => S.spine(x), halfF: S.onSide(0, s.rF).z, halfR: S.onSide(-s.wb, s.rR).z,
    shell: F.shell * L * s.W * s.H * (open ? 1.0 : 1), cd: F.cd * (SLICK.has(b.id) ? 0.78 : 1) * (open ? 1.13 : 1), cl: F.cl, mid: d.engine === 'central', open, benne: d.rear === 'benne',
    tireF: F.tires[0] * clamp(s.rF / 0.34, 0.88, 1.12), tireR: F.tires[1] * clamp(s.rR / 0.34, 0.88, 1.12), wall: F.wall * clamp(s.rR / (b.family === '4x4' || b.family === 'pickup' ? 0.405 : 0.345), 0.85, 1.25), design: d, surface: S,
  };
}

/** Diamètres de jante possibles sur une carrosserie (pouces) et celui d'origine, à l'avant et à l'arrière. */
export function rimRange(c: CarConfig): { min: number; max: number; base: number } {
  const b = baseOf(c);
  const r = Math.min(b.rF, b.rR);
  const inches = (wall: number): number => (2 * (r - wall)) / 0.0254;
  const base = Math.round(inches(b.wall));
  return { min: Math.max(13, Math.min(base, Math.ceil(inches(Math.min(b.wall * 1.75, r * 0.5))))), max: Math.min(24, Math.max(base, Math.floor(inches(0.055)))), base };
}

interface Lump {
  m: number;
  x: number;
  y: number;
}

/** Couple et puissance maximaux relevés au banc (N·m, W). */
export function peak(e: EngineSpec): { torque: number; torqueRpm: number; power: number; powerRpm: number } {
  let [torque, torqueRpm, power, powerRpm] = [0, 0, 0, 0];
  for (const [r, t] of e.torqueCurve) {
    if (r > e.limiterRpm + 60) continue;
    if (t > torque) [torque, torqueRpm] = [t, r];
    const p = (t * r * Math.PI) / 30;
    if (p > power) [power, powerRpm] = [p, r];
  }
  return { torque, torqueRpm, power, powerRpm };
}
for (const e of ENGINES) setTorque(e.id, peak(engineSpec(e.id, sportCoupe.engine)).torque);

/** Entraxe des cylindres et longueur du bloc. */
export function blockSize(e: EngineSpec): { pitch: number; rows: number; length: number } {
  const rows = e.layout ? Math.max(...e.layout.row) : e.cylinders - 1;
  const pitch = e.layout?.kind === 'w' ? e.bore * 1.55 : e.bore + 0.0065;
  return { pitch, rows, length: rows * pitch + e.bore + 0.066 };
}

/** Encombrement au-dessus du vilebrequin (m), relevé sur les moteurs dessinés. */
const TALL: Record<string, number> = {
  'i3-10t': 0.355, 'i4-16a': 0.365, 'i4-18h': 0.38, 'i4-20a': 0.375, 'i4-20t': 0.39, 'i5-25t': 0.39, 'i6-30a': 0.38, 'i6-30t': 0.385, 'f4-24t': 0.36, 'f6-40a': 0.315,
  'v6-30t': 0.42, 'v8-50a': 0.43, 'v8-40t': 0.42, 'v8-62c': 0.475, 'v10-52a': 0.43, 'v12-65a': 0.43, 'v12-60t': 0.445, 'w16-80t': 0.41, 'd4-20t': 0.39, 'd6-30t': 0.38, 'd8-67t': 0.505,
};

/** Roue complète : jante, pneu, disque, moyeu et bras. */
function wheel(c: CarConfig, r: number, width: number, inches: number, brakeKg: number, heavy: number): { tire: TireSpec; rimR: number } {
  const t = byId(TIRES, c.tires);
  const rim = byId(RIMS, c.rims);
  const rimR = (inches * 0.0254) / 2;
  const wall = r - rimR;
  const rimWidth = width * 0.86;
  const rimKg = rim.mass * Math.pow(inches / 19, 1.8) * Math.pow(width / 0.25, 0.7);
  const tireKg = 10.5 * (r / 0.34) * (width / 0.25) * Math.pow(wall / 0.1, 0.25) * t.mass;
  return {
    rimR,
    tire: {
      radius: r,
      width,
      aspect: Math.round((100 * wall) / width),
      rimDiameter: inches,
      rimWidth,
      mu0: t.mu,
      fz0: 3200 * (width / 0.27) * (r / 0.35),
      loadSensitivity: t.load,
      kappaPeak: t.kappa,
      alphaPeak: t.alpha * clamp(0.82 + wall * 1.9, 0.9, 1.15),
      relaxLength: t.relax * clamp(0.7 + 3 * wall, 0.85, 1.25),
      vertStiffness: 2.55e5 * Math.pow(width / 0.27, 0.6) * Math.pow(0.1 / wall, 0.35) * Math.pow(heavy, 0.75),
      vertDamping: 1250 * Math.sqrt(heavy),
      rollingResistance: t.rr,
      wheelInertia: 0.74 * rimKg * rimR * rimR + 0.84 * tireKg * r * r + 0.5 * brakeKg * 0.03 + 0.14,
      unsprungMass: rimKg + tireKg + brakeKg + 13 * heavy,
      compound: c.tires === 'sport' ? undefined : t.compound,
    },
  };
}

/** Rapports : du premier (démarrage) au dernier (vitesse maximale), écarts qui se resserrent en montant. */
function gearbox(c: CarConfig, e: EngineSpec, torque: number, r: number, vMax: number, heavy: number): GearboxSpec {
  const g = byId(GEARBOXES, c.gearbox);
  const w = (e.limiterRpm * Math.PI) / 30;
  const v1 = (clamp((e.limiterRpm / 7000) * 66 * Math.pow(clamp(torque / (300 * heavy), 0.5, 2.6), 0.22), 34, 98) * (g.speeds >= 8 ? 0.86 : g.kind === 'sequentielle' ? 1.18 : 1)) / 3.6;
  const first = (w * r) / v1;
  const last = Math.min((w * r) / (g.over * vMax), first / 2.4);
  const strong = Math.max(1, torque / g.torque);
  // le convertisseur laisse le moteur monter à son régime de couple au démarrage
  const stallRpm = e.diesel ? 1750 : clamp(peak(e).torqueRpm * 0.62, 1900, 2900);
  const capacity = (0.82 * interp(e.torqueCurve, stallRpm)) / Math.pow((stallRpm * Math.PI) / 30, 2);
  if (g.kind === 'cvt') {
    const fd = clamp(first / 2.7, 3.2, 6.6);
    const ring = Math.round(11 * fd * (1 + c.final / 100));
    const low = (first * 11) / Math.round(11 * fd);
    return { kind: 'cvt', converter: { stall: 1.8, capacity }, span: [low, low / 6.6], inputStage: [28, 28], forwardPairs: [[24, Math.round(24 * low)]], reverse: [12, 20, 34], finalDrive: [11, ring], inputInertia: 0.05, propInertia: 0.03, efficiency: g.efficiency, shiftTime: g.shift };
  }
  const fd = clamp(Math.sqrt(first * last) / 1.22, 2.5, 5.6);
  const ring = Math.round(11 * fd);
  const axle = Math.max(16, Math.round(11 * fd * (1 + c.final / 100)));
  const S = 90;
  const pairs = Array.from({ length: g.speeds }, (_, k): [number, number] => {
    const ratio = (first * Math.pow(last / first, Math.pow(k / (g.speeds - 1), 0.9)) * 11) / ring;
    const a = clamp(Math.round(S / (1 + ratio)), 11, 72);
    return [a, S - a];
  });
  const auto = g.kind === 'automatique';
  return {
    kind: g.kind,
    converter: auto ? { stall: 1.95, capacity } : undefined,
    inputStage: [28, 28],
    forwardPairs: pairs,
    reverse: [12, 20, Math.round(12 * clamp((first * 11) / ring, 2.6, 4.4))],
    finalDrive: [11, axle],
    inputInertia: 0.022 * Math.pow(torque / 210, 0.7) + 0.008,
    propInertia: 0.05 * Math.sqrt(heavy),
    efficiency: g.efficiency - 0.004 * (strong - 1),
    shiftTime: g.shift,
  };
}

/** Puissance électrique que la batterie et les moteurs peuvent réellement donner (W). */
export function electricPower(e: ElectricSpec | undefined): number {
  if (!e) return 0;
  return Math.min(e.battery.power * 0.92, e.motors.reduce((s, m) => s + m.power * m.count, 0));
}

const specs = new Map<string, CarSpec>();
/** Fiche complète d'une voiture du garage. Chaque nombre vient des pièces choisies ; la voiture d'origine garde sa fiche intacte. */
export function buildSpec(config: CarConfig): CarSpec {
  const c = legal(config);
  const key = mechanics(c);
  if (key === mechanics(ORIGINAL)) return sportCoupe;
  const old = specs.get(key);
  if (old) return { ...old, name: c.name };
  const b = baseOf(c);
  const ev = c.energy === 'electrique';
  const part = ENGINES.find((e) => e.id === c.engine)!;
  const engine = engineSpec(part.id, sportCoupe.engine, c.tune);
  const pipe = byId(EXHAUSTS, c.exhaust);
  const kit = byId(KITS, c.kit);
  const load = byId(TOPS, c.top);
  const trim = byId(WEIGHTS, c.weight);
  const nos = byId(NITROS, c.nitro);
  const pk = ev ? { torque: 0, torqueRpm: 0, power: 0, powerRpm: 0 } : peak(engine);
  const L = litres(engine);
  const block = blockSize(engine);
  const gb = byId(GEARBOXES, c.gearbox);
  const sus = byId(SUSPENSIONS, c.suspension);
  const brk = byId(BRAKES, c.brakes);
  const aid = byId(AIDS, c.aids);
  const st = byId(STEERINGS, c.steering);
  const diff = byId(DIFFS, c.diff);
  const aero = byId(AEROS, c.aero);
  const aux = byId(AUX_BATTERIES, c.aux);
  const hv = c.battery ? HV_BATTERIES.find((h) => h.id === c.battery)! : null;
  const motors = (Object.entries(c.motors) as [MotorPlace, string][]).map(([place, id]) => ({ place, ...MOTORS.find((m) => m.id === id)!.spec }));
  const series = c.drive === 'aucune';
  const mech = !ev && !series;
  const front = !mech ? 0 : c.drive === 'traction' ? 1 : c.drive === 'propulsion' ? 0 : b.mid ? 0.32 : b.family === '4x4' || b.family === 'pickup' ? 0.46 : 0.4;

  // ---------------------------------------------------------------- implantation
  const gc = b.gc;
  const L0 = block.length;
  const kind: PowerLayout['kind'] = ev ? 'aucun' : b.mid ? 'central' : (mech && front === 1) || series ? 'transversal' : 'long';
  let fly: number;
  let crankX: number;
  let crankZ = 0;
  if (kind === 'central') {
    fly = -b.wb + 0.2;
    crankX = fly + 0.045 + L0 / 2;
  } else if (kind === 'transversal') {
    // moteur en travers devant l'essieu, boîte à gauche, pont sur l'axe des roues
    crankX = 0.17;
    fly = clamp(-0.02 - L0 / 2 + 0.24, -0.3, 0.05); // écart à droite de l'axe où se trouve le volant
    crankZ = fly + 0.045 + L0 / 2;
  } else {
    fly = Math.min(b.cowl + 0.1, b.xf - 0.45 - L0);
    crankX = fly + 0.045 + L0 / 2;
  }
  // hauteur du vilebrequin : assez haut pour le volant et le carter d'huile, assez bas pour tenir sous le capot
  const flat = engine.layout?.kind === 'plat';
  const roofs = [-0.5, -0.2, 0.1, 0.4, 0.55].map((k) => b.hood(kind === 'transversal' ? crankX + k * 0.6 : crankX + k * L0));
  const under = Math.min(...roofs) - 0.045 - (TALL[part.id] ?? 0.42);
  const four = kind === 'long' && mech && front > 0;
  const wish = kind === 'central' ? (flat ? gc + 0.2 : gc + 0.125) : four ? Math.max(b.rF + 0.01, gc + 0.17) : gc + 0.17;
  const crankY = Math.max(Math.min(wish, under), gc + 0.09);
  const bell = clamp((crankY - gc) / 0.17, 0.72, 1);
  const tankL = ev ? 1 : byId(TANKS, c.tank).litres;
  const vol = (tankL * 1.15) / 1000;
  // réservoir : sous le coffre, dans le nez si le moteur est derrière, le long du châssis pour un pick-up
  const T = b.benne ? { x: b.cowl - 2.15, y: gc + 0.2, z: -0.5, lx: clamp(vol / (0.24 * 0.42), 0.5, 1.5), lz: 0.42 } : b.mid ? { x: 0.3, y: 0, z: 0, lx: 0.46, lz: 0.78 } : { x: -b.wb - 0.4, y: 0, z: 0, lx: clamp((-b.wb - b.xr - 0.34) * 0.95, 0.34, 0.62), lz: clamp(b.W * 0.5, 0.75, 1.0) };
  const ly = vol / (T.lx * T.lz);
  if (!b.benne) T.y = b.mid ? Math.min(gc + 0.17 + ly / 2, b.hood(0.3) - 0.1 - ly / 2) : gc + 0.05 + ly / 2 + 0.03;
  const small = hv && !hv.floor;
  const hvSize: [number, number, number] = !hv ? [0, 0, 0] : hv.floor ? [Math.min(b.wb - 0.98, 3.1), clamp(hv.spec.mass / 1950 / (Math.min(b.wb - 0.98, 3.1) * Math.min(b.W - 0.52, 1.42)), 0.1, 0.24), Math.min(b.W - 0.52, 1.42)] : b.mid ? [clamp(hv.spec.mass / 1700 / 0.07, 0.28, 1.0), 0.26, 0.27] : [0.42, clamp(hv.spec.mass / 1650 / 0.42, 0.1, 0.27), 1.0];
  const hvAt: [number, number, number] = !hv ? [0, 0, 0] : hv.floor ? [-b.wb / 2 - 0.02, gc + hvSize[1] / 2 + 0.012, 0] : b.mid ? [b.cowl - 0.75, gc + 0.17, 0] : [-b.wb + 0.55, gc + 0.24 + hvSize[1] / 2, 0];

  // ---------------------------------------------------------------- masses, pièce par pièce
  const strong = Math.max(1, pk.torque / gb.torque);
  const lumps: Lump[] = [];
  const put = (m: number, x: number, y: number): void => void lumps.push({ m, x, y });
  put(b.shell * trim.keep, -b.wb * (b.benne ? 0.5 : b.mid ? 0.5 : 0.53), 0.37 * b.H);
  put(75, b.seat + 0.1, gc + 0.42);
  if (!ev) {
    put(part.mass, crankX, crankY + 0.13);
    const gx = kind === 'long' ? fly - 0.4 : kind === 'central' ? fly - 0.45 : crankX - 0.05;
    if (mech) put(gb.mass * (0.8 + 0.2 * strong), gx, crankY);
    put(Math.max(9, 24 + 4 * Math.sqrt(L) + pipe.mass), kind === 'central' ? b.xr + 0.4 : -b.wb * 0.7, gc + 0.12); // échappement
    put(12 + 5.5 * Math.sqrt(pk.power / 1e5), b.xf - 0.22, gc + 0.3); // radiateur, liquide, ventilateur
    if (mech && kind === 'long') put(20 + 0.012 * pk.torque, -b.wb * 0.62, b.rR);
    if (mech && front < 1) put(24 + 0.018 * pk.torque + diff.mass, -b.wb, b.rR);
    if (mech && front > 0) put(20 + 0.012 * pk.torque + (front === 1 ? diff.mass : 0), 0, b.rF);
    if (mech && front > 0 && front < 1) put(22, kind === 'long' ? fly - 0.6 : fly + 0.1, crankY);
  }
  const fuelRho = part.fuel === 'diesel' ? DIESEL : PETROL;
  if (!ev) put((tankL / 2) * fuelRho + tankL * 0.09, T.x, T.y);
  put(aux.mass, b.mid ? 0.35 : b.xf - 0.35, gc + 0.42);
  for (const m of motors) {
    const kg = m.mass * m.count;
    if (m.place === 'avant') put(kg, 0, b.rF);
    else if (m.place === 'arriere') put(kg, -b.wb, b.rR);
    else put(kg, kind === 'transversal' ? crankX : fly, crankY);
  }
  if (hv) {
    put(hv.spec.mass, hvAt[0], hvAt[1]);
    put(14 + 0.00002 * hv.spec.power, b.mid ? b.cowl - 0.3 : ev ? 0.1 : -b.wb + 0.2, gc + 0.4); // onduleur, chargeur, câbles
  }
  if (aero.mass) put(aero.mass, b.xr + 0.2, b.H);
  if (kit.mass) put(kit.mass, -b.wb / 2, gc + 0.05);
  if (load.mass) put(load.mass, b.seat - 0.3, b.H + 0.12);
  if (c.cage) put(27, b.seat - 0.2, 0.62 * b.H);
  if (nos.kg) put(nos.kg * 2.4, b.mid ? 0.3 : -b.wb - 0.3, gc + 0.35);
  if (sus.mass) put(sus.mass, -b.wb / 2, 0.45);

  // roues et freins : leur poids dépend un peu de celui de la voiture
  const rough = lumps.reduce((s, l) => s + l.m, 0) + 150;
  const heavy = clamp(rough / 1340, 0.6, 2.8);
  const wk = [0.9, 1, 1.1, 1.2][c.tireWidth + 1];
  const range = rimRange(c);
  const inches = c.rimSize ? clamp(c.rimSize, range.min, range.max) : range.base;
  const rearInches = b.rR > b.rF + 0.012 ? Math.min(inches + 1, 24) : inches;
  const wF = b.tireF * wk;
  const wR = b.tireR * wk;
  const discR = (inR: number): number => Math.min(brk.size * inR, inR - 0.032);
  const [inF, inR] = [(inches * 0.0254) / 2, (rearInches * 0.0254) / 2];
  const kgF = brk.mass * Math.pow(discR(inF) / 0.18, 2) * 1.1;
  const kgR = brk.mass * Math.pow(discR(inR) / 0.18, 2) * 0.85;
  const f = wheel(c, b.rF, wF, inches, kgF, heavy);
  const r = wheel(c, b.rR, wR, rearInches, kgR, heavy);
  put(2 * f.tire.unsprungMass, 0, b.rF);
  put(2 * r.tire.unsprungMass, -b.wb, b.rR);

  const mass = lumps.reduce((s, l) => s + l.m, 0);
  const gx = lumps.reduce((s, l) => s + l.m * l.x, 0) / mass;
  const gy = lumps.reduce((s, l) => s + l.m * l.y, 0) / mass;
  const frontWeight = clamp(1 + gx / b.wb, 0.3, 0.68);
  const cgBack = b.wb * (1 - frontWeight);
  const lift = sus.lift + c.height / 1000;
  const cg0 = c.body === 'origine' ? 0.5 : gy;
  const cgHeight = cg0 + lift;
  const sprung = mass - 2 * (f.tire.unsprungMass + r.tire.unsprungMass);
  const long = b.xf - b.xr;
  // inertie de chaque masse autour du centre de gravité ; la caisse est répartie sur toute sa longueur
  const shell = b.shell / sprung;
  const spread = (a: number, q: number): number => ((a * a + q * q) / 12) * b.shell;
  const point = (fn: (l: Lump) => number): number => lumps.slice(1, -2).reduce((s, l) => s + l.m * fn(l), 0);
  void shell;
  const inertia = {
    roll: 1.12 * spread(b.W, b.H) + point((l) => (l.y - gy) ** 2 + 0.05),
    yaw: 0.92 * spread(long, b.W) + point((l) => (l.x - gx) ** 2 + 0.07) + (hv?.floor ? (hv.spec.mass * hvSize[0] ** 2) / 12 : 0),
    pitch: 0.92 * spread(long, b.H) + point((l) => (l.x - gx) ** 2 + (l.y - gy) ** 2 + 0.05) + (hv?.floor ? (hv.spec.mass * hvSize[0] ** 2) / 12 : 0),
  };

  // ---------------------------------------------------------------- chaîne motrice
  const crankMotor = motors.find((m) => m.place === 'vilebrequin' || m.place === 'boite');
  const torque = pk.torque + (crankMotor ? crankMotor.torque * crankMotor.ratio : 0);
  const cdA = b.cd * 0.83 * b.W * b.H * (c.rims === 'aero' ? 0.96 : 1) * (1 + 0.9 * lift) + aero.drag + kit.drag + load.drag + (b.design?.spoiler === 'aileron' && c.aero === 'origine' ? 0.05 : 0);
  const mechPower = pk.power * 0.9 + (crankMotor ? crankMotor.power * 0.8 : 0);
  const vMax = clamp(Math.cbrt((2 * Math.max(mechPower - 9.81 * mass * 0.012 * 50, 3e4)) / (1.2 * cdA)), 34, 118);
  const gearSpec: GearboxSpec = mech ? gearbox(c, engine, Math.max(torque, 90), front === 1 ? b.rF : b.rR, vMax, heavy) : { kind: 'reducteur', inputStage: [28, 28], forwardPairs: [[20, 60]], reverse: [20, 20, 60], finalDrive: [11, 33], inputInertia: 0.02, propInertia: 0.02, efficiency: 0.97, shiftTime: 0.1 };
  const first = mech ? (gearSpec.forwardPairs[0][1] / gearSpec.forwardPairs[0][0]) * (gearSpec.finalDrive[1] / gearSpec.finalDrive[0]) : 0;
  const axleT = Math.max(torque * first * (front > 0 && front < 1 ? 0.7 : 1), ...motors.filter((m) => m.place === 'avant' || m.place === 'arriere').map((m) => m.torque * m.ratio * m.count));
  const shaft = clamp(0.027 * Math.cbrt(axleT / 3490), 0.022, 0.055);
  const electric: ElectricSpec | undefined = hv && motors.length ? { motors, battery: hv.spec, lift: byId(REGENS, c.regen).lift, series: series || undefined } : undefined;

  // ---------------------------------------------------------------- trains roulants
  const wide = c.kit === 'large' ? 0.022 : 0;
  const trackF = b.halfF - wF / 2 - 0.014 + c.spacerF / 1000 + wide;
  const trackR = b.halfR - wR / 2 - 0.014 + c.spacerR / 1000 + wide;
  const firm = 1 + c.stiff / 100;
  const tail = c.balance / 100;
  const drift = c.suspension === 'drift';
  const corner = (share: number): number => (sprung * share) / 2;
  const rate = (share: number, k: number): number => Math.pow(2 * Math.PI * sus.hz, 2) * corner(share) * k * firm;
  const damp = (share: number, k: number): [number, number] => {
    const cc = 2 * Math.sqrt(rate(share, k) * corner(share));
    return [sus.zeta * 0.84 * cc, sus.zeta * 1.58 * cc];
  };
  const travel = Math.max(0.05, 0.085 * sus.travel + 0.5 * lift);
  const share = clamp(frontWeight, 0.38, 0.62);
  const need = (mass / 1340) * brk.clamp;
  const axle = (isF: boolean): AxleSpec => {
    const w = isF ? f : r;
    const s = isF ? frontWeight : 1 - frontWeight;
    const k = isF ? 1.02 : drift ? 0.82 : 1.05;
    const [bump, rebound] = damp(s, k);
    const R = discR(w.rimR);
    const eff = R * 0.775;
    const area = 2.513e-3 * need * (w.tire.radius / 0.357) * (0.155 / eff) * (isF ? 0.55 + 0.87 * share : 0.577 * Math.pow((1 - share) / 0.48, 1.1));
    return {
      trackHalf: isF ? trackF : trackR,
      wheelRate: rate(s, k),
      damperBump: bump,
      damperRebound: rebound,
      antiRoll: rate(s, k) * sus.roll * (isF ? (mech && front === 1 ? 0.2 : 0.25) : drift ? 0.05 : mech && front === 1 ? 0.21 : 0.13) * clamp(cgHeight / 0.5, 1, 1.5) * (isF ? 1 - 1.1 * tail : 1 + 1.3 * tail),
      bumpTravel: travel,
      droopTravel: Math.max(0.06, 0.102 * sus.travel - 0.3 * lift),
      staticCamber: (isF ? -1 : -1.4) * (c.suspension === 'piste' ? 1.9 : c.suspension === 'drift' && isF ? 3 : c.suspension === 'confort' || c.suspension === 'rehausse' ? 0.4 : 1) * DEG + (isF ? c.camberF : c.camberR) * DEG,
      toeIn: isF ? 0 : 0.0007,
      steered: isF,
      driven: isF ? front > 0 || motors.some((m) => m.place === 'avant') : (mech && front < 1) || motors.some((m) => m.place === 'arriere'),
      tire: w.tire,
      brake: { discRadius: R, padEffRadius: eff, pistonArea: area, padArea: 0.0095 * (isF ? 1 : 0.8) * Math.sqrt(need), padThickness: isF ? 0.012 : 0.011, discThermalMass: (isF ? 2400 : 1800) * brk.heat * Math.pow(R / 0.19, 2), padThermalMass: (isF ? 1400 : 1100) * Math.sqrt(need), coolingArea: 0.3 * Math.pow(R / 0.2, 2) * (brk.ceramic ? 1.15 : 1) },
    };
  };
  // rotules : elles tiennent dans la jante, et la tête d'amortisseur reste sous le capot
  const ball = 0.19 * clamp(f.rimR / 0.262, 0.68, 1.02);
  const top = clamp(b.hood(0) - b.rF - 0.075, 0.3, 0.56);
  const arm = Math.min(0.46, trackF - 0.27);

  // ---------------------------------------------------------------- électricité 12 V
  const big = ev ? 0.5 : clamp((60 + 28 * L * (part.fuel === 'diesel' ? 1.6 : 1)) / 116, 0.75, 3.4);
  const E = sportCoupe.electrical;

  const stage = b.surface && b.design ? new ShapePlan(c.body, { design: b.design, surface: b.surface, cgBack, cgHeight: cg0, mass, engineFront: !ev && !b.mid }) : shiftedPlan(ORIGINAL_PLAN, cgBack - 2.62 * (1 - 0.52), { strength: clamp(mass / 1340, 0.8, 2), engineFront: !ev });
  const X = (x: number): number => x + cgBack;
  const Y = (y: number): number => y - cg0;
  const layout: PowerLayout = {
    kind,
    crank: [X(crankX), Y(crankY), crankZ],
    pitch: block.pitch,
    length: L0,
    flywheel: kind === 'transversal' ? fly : X(fly),
    bell,
    diffF: four ? Math.max(Math.min(Y(b.rF - 0.03) - lift, Y(crankY - 0.105)), Y(gc + 0.075)) : Y(b.rF - 0.03) - lift,
    diffR: Y(b.rR - 0.03) - lift,
    hv: hv ? { at: [X(hvAt[0]), Y(hvAt[1]), hvAt[2]], size: hvSize, floor: hv.floor } : null,
    aux: b.mid ? [X(0.42), Y(gc + 0.3), 0.52] : [X(Math.min(b.xf - 0.36, 0.52)), Y(Math.max(gc + 0.22, b.rF + 0.02)), 0.4],
  };
  void small;

  const spec: CarSpec = {
    name: c.name,
    mass,
    cgHeight,
    wheelbase: b.wb,
    frontWeight,
    inertia,
    length: long,
    width: b.W,
    height: b.H,
    engine,
    gearbox: gearSpec,
    clutch: { maxTorque: Math.max(1.5 * torque * (1 + nos.shot), 160), biteStart: 0.22, biteEnd: 0.72 },
    diff: { ...diff.spec, preload: diff.spec.preload * (diff.id === 'soude' ? 1 : clamp(torque / 260, 0.8, 2.6)), shaft },
    front: axle(true),
    rear: axle(false),
    sus: { lowerBall: [-0.045, -ball], upperBall: [-0.085, ball], lowerInner: [-arm, -ball], upperInner: [-arm + 0.08, ball - 0.02], springTop: [-0.3 * (arm / 0.46), top], springArmT: 0.7 },
    steering: {
      ...sportCoupe.steering,
      maxAngle: st.lock,
      rackTravel: 0.125 * Math.sin(st.lock),
      pinionRadius: 0.0078 * st.quick,
      innerHalf: Math.min(0.4, trackF - 0.36),
      wheelYawInertia: 0.75 * (f.tire.unsprungMass / 38) * Math.pow(b.rF / 0.357, 2),
      rackFriction: 220 * Math.sqrt(heavy),
      rackDamping: 2800 * Math.sqrt(heavy),
      assistGain: 11 * st.assist * clamp(heavy, 0.8, 2.2),
      assistMax: 9000 * clamp(heavy, 0.9, 2.4) * Math.max(1, st.assist),
      rodBuckle: 24000 * clamp(heavy, 0.9, 2),
      rodPull: 34000 * clamp(heavy, 0.9, 2),
    },
    brakeSystem: { ...sportCoupe.brakeSystem, biasFront: clamp(sportCoupe.brakeSystem.biasFront + c.bias / 100, 0.36, 0.7), handbrake: { maxTorque: 1500 * heavy }, absDefault: aid.abs, ...(front > 0 || electric || aid.stability !== undefined ? { selectLow: true, absRear: [0.09, 0.06] as [number, number] } : {}) },
    drive: mech && front > 0 ? { front, lock: front === 1 ? 0 : torque * (b.family === '4x4' || b.family === 'pickup' ? 5 : 2.6), gain: front === 1 ? 0 : clamp(0.2 * torque, 40, 320) } : undefined,
    electric,
    thermal: ev ? false : undefined,
    traction: aid.traction,
    stability: aid.stability,
    hull: { front: X(b.xf), rear: -X(b.xr), halfWidth: b.W / 2 },
    layout,
    plan: stage,
    electrical: {
      ...E,
      battery: { ...E.battery, capacityAh: aux.ah, rIntFull: aux.r, rIntEmptyExtra: 5.5 * aux.r },
      starter: { ...E.starter, motorR: E.starter.motorR / big, releaseTime: 0.08 },
      alternator: { ...E.alternator, maxA: Math.round(95 * clamp(heavy, 1, 2)) },
      loads: ev ? { ...E.loads, ignitionA: 5, pumpA: 0.2 } : E.loads,
    },
    fuel: {
      capacityL: tankL,
      initialL: ev ? 0 : tankL * 0.75,
      referenceL: ev ? 0 : tankL / 2,
      density: ev ? PETROL : fuelRho,
      lhv: part.fuel === 'diesel' ? 42.8e6 : 43e6,
      tank: { cx: X(T.x), cy: Y(T.y), cz: T.z, lx: T.lx, ly: ev ? 0.02 : ly, lz: T.lz },
      pickup: { x: -0.12 * (T.lx / 0.55), z: 0 },
      pickupMinDepth: 0.006,
      lowFuelL: Math.max(4, tankL * 0.12),
      refuelRateLps: 0.9,
    },
    activeDampers: c.suspension === 'air' || undefined,
    tirePressure: c.pressure || undefined,
    nitro: nos.kg ? { kg: nos.kg, shot: nos.shot } : undefined,
    aero: { cdA, clA: b.cl + aero.lift + kit.lift + (b.design?.spoiler === 'aileron' && c.aero === 'origine' ? 0.7 : 0), rho: 1.2 },
  };
  void lerp;
  specs.set(key, spec);
  return spec;
}

/** Chiffres clés affichés dans le garage, tirés de la fiche. */
export interface Figures {
  power: number; // W au total
  thermal: number;
  electric: number;
  torque: number;
  mass: number;
  front: number; // part du poids sur l'avant
  litres: number;
  range: number; // km
  cdA: number;
}
export function figures(c: CarConfig, spec = buildSpec(c)): Figures {
  const p = spec.thermal === false ? null : peak(spec.engine);
  const el = electricPower(spec.electric);
  // consommation à 110 km/h stabilisés : traînée et roulement
  const v = 30.6;
  const F = 0.5 * 1.2 * spec.aero.cdA * v * v + spec.mass * 9.81 * spec.rear.tire.rollingResistance;
  const kwh100 = (F * 1e5) / 3.6e6;
  const elec = spec.electric ? (spec.electric.battery.kWh * 0.9) / (kwh100 / 0.88 / 100) : 0;
  // moteur : l'effort d'avancement plus ses propres frottements (d'autant plus lourds que la cylindrée est grosse et la boîte courte)
  let fuel = 0;
  if (p) {
    const g = spec.gearbox;
    const last = g.forwardPairs[g.forwardPairs.length - 1];
    const ratio = (g.inputStage[1] / g.inputStage[0]) * (g.kind === 'cvt' && g.span ? g.span[1] : last[1] / last[0]) * (g.finalDrive[1] / g.finalDrive[0]);
    const revs = clamp((v / spec.rear.tire.radius) * ratio, spec.engine.idleRpm * 0.157, 420); // rad/s
    const drag = (spec.engine.diesel ? 1.25e5 : 1.6e5) * (litres(spec.engine) / 1000) * (revs / (4 * Math.PI));
    const burn = (F * v + drag) / (spec.engine.diesel ? 0.42 : 0.38); // W de carburant
    fuel = ((spec.fuel.capacityL * spec.fuel.density * spec.fuel.lhv) / burn) * (v / 1000);
  }
  return { power: (p?.power ?? 0) + el, thermal: p?.power ?? 0, electric: el, torque: p?.torque ?? 0, mass: spec.mass, front: spec.frontWeight, litres: p ? litres(spec.engine) : 0, range: elec + fuel, cdA: spec.aero.cdA };
}
