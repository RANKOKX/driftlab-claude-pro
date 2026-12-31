/**
 * Ce qui habite la campagne : forêts, rochers, village, chalets du lac, villas de la corniche, fermes, éoliennes, circuit et aérodrome. Tout est posé
 * d'après les routes et le terrain (`country.ts`), jamais à la main sur une grille.
 */
import { SEA_Y, noise2, smooth } from './site';
import { LAKE, LIGHT, ROUTES, VILLAGE, along, cape, groundHeight, lakeAt, nearestOn, roadAt, route, type Route } from './country';
import { TILES, inJoint } from './tiles';
import { rigid, type Frame } from './warp';
import type { CityPlan, FACADES, PropKind, Volume } from './layout';

interface Tools {
  rnd: () => number;
  range: (a: number, b: number) => number;
  pick: <T>(a: readonly T[]) => T;
  vol: (o: Partial<Volume> & Pick<Volume, 'x' | 'z' | 'w' | 'd' | 'h'>) => Volume;
  prop: (kind: PropKind, x: number, z: number, rot?: number, s?: number, v?: number, above?: number) => void;
  propAt: (kind: PropKind, x: number, z: number, rot: number, s: number, v: number, y: number) => void;
  car: (x: number, z: number, rot: number, above?: number) => void;
  F: typeof FACADES;
}

/** Trottoirs de village le long d'une route : côté, tronçon, largeur. */
export const WALKS: { r: Route; side: number; a: number; b: number; w: number }[] = [];
{
  const c = route('cretes');
  const [a, b] = [nearestOn(c, 1690, -2372), nearestOn(c, 1690, -2070)];
  for (const side of [-1, 1]) WALKS.push({ r: c, side, a, b, w: 2.4 });
  for (const id of ['lavoir', 'vergers']) {
    const r = route(id);
    for (const side of [-1, 1]) WALKS.push({ r, side, a: 14, b: r.length - 14, w: 1.8 });
  }
}

const TILE = [0xf0e4cf, 0xe5cfae, 0xf4efe4, 0xdcc3a0, 0xe9d8c8, 0xcfd6d2];
const WOOD = [0x8a5a3a, 0x9c6b45, 0x74492f];

export function countryside(P: CityPlan, t: Tools): void {
  const { rnd, range, pick, vol, prop, propAt, F } = t;
  /** Emplacements déjà pris : rien ne pousse au milieu d'une maison. */
  const taken: [number, number, number][] = [];
  const free = (x: number, z: number, r: number): boolean => taken.every(([a, b, q]) => (a - x) ** 2 + (b - z) ** 2 > (q + r) ** 2);
  const clear = (x: number, z: number, r: number): boolean => {
    const q = roadAt(x, z);
    return !q || q.d - q.half > r;
  };
  /** Pose des volumes d'équerre entre eux autour d'un point, tournés de `rot` : plancher au point le plus haut du terrain, soubassement au plus bas. */
  const build = (x: number, z: number, rot: number, parts: (Partial<Volume> & Pick<Volume, 'w' | 'd' | 'h'> & { a?: number; b?: number; up?: number })[]): { f: Frame; y: number } => {
    const f = rigid(x, z, rot);
    const [c, s] = [Math.cos(rot), Math.sin(rot)];
    let [lo, hi] = [1e9, -1e9];
    for (const p of parts) {
      if (p.up) continue;
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) {
        const [u, v] = [(p.a ?? 0) + (i * p.w) / 2, (p.b ?? 0) + (j * p.d) / 2];
        const y = groundHeight(x + u * c + v * s, z - u * s + v * c);
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
    }
    const y = Math.max(lo + 0.15, hi - 0.25);
    let r = 0;
    for (const { a = 0, b = 0, up = 0, ...o } of parts) {
      vol({ ...o, x: x + a, z: z + b, y: y + up, ...(up ? {} : { foot: lo - 0.4 }), frame: f });
      r = Math.max(r, Math.hypot(a, b) + Math.hypot(o.w, o.d) / 2);
    }
    taken.push([x, z, r]);
    return { f, y };
  };
  /** Point au bord d'une route : à `off` mètres du bord de la chaussée, et cap qui regarde la route. */
  const beside = (r: Route, s: number, side: number, off: number): { x: number; z: number; rot: number } => {
    const p = along(r, s);
    const o = side * (r.half + off);
    // façade avant : +z local ; elle doit regarder l'axe, donc −side·droite
    return { x: p.x + p.rx * o, z: p.z + p.rz * o, rot: Math.atan2(-side * p.rx, -side * p.rz) };
  };
  const stands = (x: number, z: number, r: number): boolean => clear(x, z, r) && free(x, z, r) && lakeAt(x, z) > 1.12;

  /** Dénivelé du terrain sous une maison (m) : trop de pente, et il faudrait un mur de soubassement énorme. */
  const fall = (q: { x: number; z: number; rot: number }, w: number, d: number): number => {
    const [c, s] = [Math.cos(q.rot), Math.sin(q.rot)];
    const h = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].map(([a, b]) => groundHeight(q.x + (c * a * w + s * b * d) / 2, q.z + (-s * a * w + c * b * d) / 2));
    return Math.max(...h) - Math.min(...h);
  };
  /** Le terrain le plus plat à portée de la route, des deux côtés ; `null` si tout est trop pentu. */
  const plot = (r: Route, s: number, offs: number[], sides: number[], w: number, d: number, most: number, clearance: number): { x: number; z: number; rot: number } | null => {
    let best: { x: number; z: number; rot: number } | null = null;
    let low = most;
    for (const side of sides)
      for (const o of offs) {
        const q = beside(r, s, side, o);
        const f = fall(q, w, d);
        if (f < low && stands(q.x, q.z, clearance)) [low, best] = [f, q];
      }
    return best;
  };

  // ------------------------------------------------------------------ village
  const cottage = (x: number, z: number, rot: number, tall: boolean): void => {
    const [w, d] = [range(9, 12.5), range(8.5, 11)];
    const tint = pick(TILE);
    const h = tall ? pick([5.9, 5.9, 8.6]) : pick([3.3, 5.8]);
    const shop = tall && rnd() < 0.45;
    const parts: Parameters<typeof build>[3] = [{ w, d, h: h + (shop ? 1.4 : 0), style: F.maison, tint, top: rnd() < 0.7 ? 'pignonX' : 'croupe', ...(shop ? { ground: F.boutique, gh: 4.2 } : {}) }];
    if (!tall && rnd() < 0.6) parts.push({ a: (rnd() < 0.5 ? -1 : 1) * (w / 2 + 2.5), b: 1, w: 5, d: 6.4, h: 2.9, style: F.garage, tint, top: 'pignonZ' });
    if (rnd() < 0.3) parts.push({ a: range(-2, 2), b: -d / 2 - 2, w: 5.4, d: 4.2, h: 3, style: F.maison, tint, top: 'pignonZ' });
    build(x, z, rot, parts);
  };
  for (const { r, side, a, b, w } of WALKS) {
    const main = r.id === 'cretes';
    for (let s = a + 8; s < b - 6; s += range(main ? 13.4 : 17, main ? 15.5 : 24)) {
      if (inJoint(r, s, 9, side) || rnd() < 0.05) continue;
      const q = beside(r, s, side, w + (main ? 6.4 : range(8, 13)));
      if (stands(q.x, q.z, 5.2)) cottage(q.x, q.z, q.rot, main);
    }
    for (let s = a + 12; s < b; s += 27) {
      if (inJoint(r, s, 4, side)) continue;
      const p = along(r, s);
      const o = side * (r.half + 0.5);
      if (side > 0 === (Math.round(s / 27) % 2 === 0)) propAt('lampadaire', p.x + p.rx * o, p.z + p.rz * o, Math.atan2(side * p.rz, -side * p.rx), 1, 0, p.y + 0.12);
    }
  }
  // église au milieu du village, sur sa butte ; lavoir et tilleuls autour
  {
    const [x, z] = [1624, -2214];
    const { f, y } = build(x, z, 0.35, [
      { w: 24, d: 11, h: 8.5, style: F.colonial, tint: 0xf4efe2, top: 'pignonX' },
      { a: -14.6, w: 6.4, d: 6.4, h: 21, style: F.mur, tint: 0xf4efe2, top: 'croupe' },
      { a: 12.8, w: 6, d: 7.4, h: 6, style: F.colonial, tint: 0xf4efe2, top: 'croupe' },
    ]);
    P.signs.push({ x: x - 14.6, y: y + 17.2, z: z + 3.3, w: 2.4, h: 2.4, face: 0, id: 0, frame: f });
    for (let k = 0; k < 11; k++) {
      const a = (k / 11) * 6.283;
      const [px, pz] = [x + Math.cos(a) * 27, z + Math.sin(a) * 23];
      if (clear(px, pz, 3)) propAt('arbre', px, pz, rnd() * 6, range(0.8, 1.15), 0, groundHeight(px, pz) - 0.1);
    }
  }

  // ------------------------------------------------------------------ chalets autour du lac, et ponton
  const lake = route('lac');
  for (let s = 30; s < lake.length; s += range(34, 78)) {
    const q = plot(lake, s, [10, 14, 19, 25], rnd() < 0.62 ? [1, -1] : [-1, 1], 11, 13, 2.3, 7);
    if (!q || inJoint(lake, s, 14)) continue;
    build(q.x, q.z, q.rot, [
      { w: range(9, 12), d: range(8, 10), h: 5.4, style: F.colonial, tint: pick(WOOD), top: 'pignonZ' },
      { b: 5.6, w: 9, d: 2.4, h: 0.5, style: F.mur, tint: 0x8a6a4a, top: 'plat' },
    ]);
  }
  {
    const p = along(lake, nearestOn(lake, LAKE.x, LAKE.z + 260));
    const [x, z] = [p.x, p.z - 26];
    P.ribbons.push({ id: 'ponton', kind: 'jetee', half: 2.4, thickness: 0.4, left: [[6, 60]], right: [[6, 60]], pts: Array.from({ length: 7 }, (_, i): [number, number, number] => [x, LAKE.y + 1.1, z - i * 8]) });
  }

  // ------------------------------------------------------------------ corniche : villas face à la mer, phare
  const sea = route('corniche');
  for (let s = 700; s < sea.length - 220; s += range(38, 84)) {
    const q = plot(sea, s, [12, 17, 23, 30], [1], 18, 11, 3.4, 9);
    if (!q || inJoint(sea, s, 18) || q.x < along(sea, s).x) continue;
    const w = range(14, 20);
    build(q.x, q.z, q.rot, [
      { w, d: 10, h: 3.6, style: F.verreBleu, tint: 0xffffff, top: 'plat' },
      { a: range(-3, 3), b: -2, up: 3.6, w: w * 0.62, d: 8.4, h: 3.3, style: F.stuc, tint: pick([0xf6f1e8, 0xf0e4d2, 0xe9e2d6]), top: 'plat', solid: false },
    ]);
  }
  {
    const y = groundHeight(LIGHT.x, LIGHT.z);
    propAt('phare', LIGHT.x, LIGHT.z, 0, 1, 0, y);
    taken.push([LIGHT.x, LIGHT.z, 7]);
    build(LIGHT.x + 9, LIGHT.z + 12, 0.4, [{ w: 11, d: 7.5, h: 3.4, style: F.maison, tint: 0xf7f4ec, top: 'pignonX' }]);
  }

  // ------------------------------------------------------------------ campagne du sud : fermes, silos, bottes de paille, éoliennes
  const south = route('sud');
  for (let s = 420; s < south.length - 300; s += range(230, 380)) {
    const side = rnd() < 0.5 ? 1 : -1;
    const q = beside(south, s, side, range(34, 52));
    if (inJoint(south, s, 40) || !stands(q.x, q.z, 20)) continue;
    const { y } = build(q.x, q.z, q.rot + range(-0.3, 0.3), [
      { a: -15, w: 12, d: 9.5, h: 5.8, style: F.maison, tint: pick(TILE), top: 'pignonX' },
      { a: 8, b: -8, w: 26, d: 14, h: 6.6, style: F.tole, tint: pick([0xa84432, 0x8f3a2c, 0xb8bdb9]), top: 'pignonX' },
      { a: 20, b: 9, w: 15, d: 9, h: 4.6, style: F.tole, tint: 0xc9ced2, top: 'pignonZ' },
    ]);
    for (const k of [0, 1]) propAt('silo', q.x + Math.cos(q.rot) * (27 + k * 7.2), q.z - Math.sin(q.rot) * (27 + k * 7.2), 0, 1, 0, y - 1);
    for (let k = 0; k < 12; k++) {
      const [x, z] = [q.x + range(-46, 46), q.z + range(-46, 46)];
      if (clear(x, z, 8) && free(x, z, 1)) propAt('botte', x, z, rnd() * 6, 1, 0, groundHeight(x, z));
    }
  }
  for (const [x, z] of [[2700, -120], [2745, 90], [2690, 300], [2735, 520], [2660, 720], [2720, 930], [2570, 1130], [1560, 1330], [1330, 1400], [1100, 1440], [860, 1470], [-120, 1420], [-330, 1390]]) {
    propAt('eolienne', x, z, 0.4 + 0.2 * rnd(), 1, 0, groundHeight(x, z) - 0.5);
    taken.push([x, z, 9]);
  }

  // ------------------------------------------------------------------ circuit : stands, tribunes, portique, murs de pneus
  const track = route('circuit');
  {
    // ligne droite des stands : au sud du tracé
    const s0 = nearestOn(track, 1760, 906);
    const south_ = along(track, s0).rz > 0 ? 1 : -1;
    for (let k = -2; k <= 2; k++) {
      const q = beside(track, s0 + k * 34, south_, 19);
      build(q.x, q.z, q.rot, Array.from({ length: 6 }, (_, i) => ({ b: 6 - i * 2, w: 30, d: 2.02, h: 1.1 + i * 0.95, style: F.mur, tint: [0xd8dbdd, 0xc63a2b][(k + 2) % 2], top: 'plat' as const })).concat([{ b: -7.4, w: 30, d: 1.2, h: 11.5, style: F.mur, tint: 0xb8bec4, top: 'plat' as const }]));
      const f = P.volumes[P.volumes.length - 1];
      vol({ x: q.x, z: q.z - 0.5, y: f.y + 11.5, w: 31, d: 15, h: 0.6, style: F.mur, tint: 0xf0f2f4, top: 'plat', solid: false, frame: f.frame });
      for (const e of [-14.6, 0, 14.6]) vol({ x: q.x + e, z: q.z + 6.4, y: f.y - 0.5, w: 0.34, d: 0.34, h: 12, style: F.mur, tint: 0x23272d, top: 'aucun', frame: f.frame });
    }
    const q = beside(track, s0, -south_, 24);
    build(q.x, q.z, q.rot, [
      { w: 108, d: 13, h: 5.2, style: F.garage, tint: 0xe9ecee, top: 'plat' },
      { b: -2, up: 5.2, w: 60, d: 8, h: 3.6, style: F.verreNoir, tint: 0xffffff, top: 'plat', solid: false },
    ]);
    // portique de départ
    const p = along(track, s0 + 24);
    const f = rigid(p.x, p.z, Math.atan2(-p.rz, p.rx));
    for (const e of [-1, 1]) vol({ x: p.x + e * (track.half + 2.6), z: p.z, y: p.y - 0.6, w: 0.7, d: 0.7, h: 7.6, style: F.mur, tint: 0x23272d, top: 'aucun', frame: f });
    vol({ x: p.x, z: p.z, y: p.y + 6, w: 2 * track.half + 6, d: 0.8, h: 1.5, style: F.mur, tint: 0xc63a2b, top: 'plat', solid: false, frame: f });
  }
  // murs de pneus à la corde des grands virages, côté extérieur
  for (let s = 0; s < track.length; s += 2.4) {
    const p = along(track, s);
    if (Math.abs(p.k) < 1 / 95 || inJoint(track, s, 16)) continue;
    const side = p.k > 0 ? 1 : -1;
    const o = side * (track.half + 13);
    const [x, z] = [p.x + p.rx * o, p.z + p.rz * o];
    if (clear(x, z, 8)) propAt('pneus', x, z, Math.atan2(-p.rz, p.rx), 1, Math.floor(s / 2.4) % 2, groundHeight(x, z));
  }

  // ------------------------------------------------------------------ aérodrome : hangars, tour, manche à air
  for (let k = 0; k < 4; k++) build(1600 + k * 58, 122, Math.PI, [{ w: 46, d: 34, h: 10, style: F.tole, ground: F.garage, gh: 6.4, tint: [0xb9c4cb, 0xd6cdb8, 0x9fb3ad, 0xc9ced2][k], top: 'pignonZ' }]);
  build(1560, 104, 0, [
    { w: 7, d: 7, h: 15, style: F.beton, tint: 0xe6e2d8, top: 'plat' },
    { up: 15, w: 9.4, d: 9.4, h: 3.6, style: F.verreVert, tint: 0xffffff, top: 'plat', solid: false },
  ]);

  // ------------------------------------------------------------------ balises de virage
  for (const r of ROUTES) {
    if (r.kind === 'piste' || r.kind === 'vol') continue;
    for (let s = 14; s < r.length - 14; s += 11) {
      const p = along(r, s);
      if (Math.abs(p.k) < 1 / (r.kind === 'rapide' ? 260 : 62)) continue;
      const side = p.k > 0 ? 1 : -1;
      if (inJoint(r, s, 8, side)) continue;
      const o = side * (r.half + 1.7);
      propAt('virage', p.x + p.rx * o, p.z + p.rz * o, Math.atan2(-p.rz, p.rx) + (side > 0 ? 0 : Math.PI), 1, side > 0 ? 0 : 1, p.y - 0.25);
    }
  }

  // ------------------------------------------------------------------ forêts, maquis, rochers : autour des routes, là où l'on passe
  for (const q of TILES) {
    if (q.step > 16) continue;
    const near = q.step < 10;
    const area = ((q.x1 - q.x0) * (q.z1 - q.z0)) / 57600;
    const N = Math.round((near ? 300 : 170) * area);
    for (let k = 0; k < N; k++) {
      const x = range(q.x0, q.x1);
      const z = range(q.z0, q.z1);
      const y = groundHeight(x, z);
      if (y < SEA_Y + 1.2 || lakeAt(x, z) < 1.05) continue;
      const north = z < -1236;
      const wood = noise2(x / 190 + 9, z / 190 + 2) * 0.62 + noise2(x / 60, z / 60 + 5) * 0.38;
      if (north) {
        const high = smooth(-1900, -2350, z);
        const dense = high > 0.5 ? smooth(0.3, 0.62, wood) : 0.5 * smooth(0.44, 0.75, wood);
        if (Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < 230 && rnd() < 0.72) continue;
        // à-pic : rien n'y pousse, sinon des buissons accrochés entre les rochers
        if (Math.hypot(groundHeight(x + 2.5, z) - y, groundHeight(x, z + 2.5) - y) > 1.85) {
          if (!clear(x, z, 3.4) || !free(x, z, 1)) continue;
          if (rnd() < 0.34) propAt('rocher', x, z, rnd() * 6, range(0.8, 3.2), Math.floor(rnd() * 3), y - 0.45);
          else if (rnd() < 0.3) propAt('buisson', x, z, rnd() * 6, range(0.6, 1.3), Math.floor(rnd() * 3), y - 0.3);
          continue;
        }
        if (rnd() < dense && clear(x, z, 3.4) && free(x, z, 1.5)) {
          if (rnd() < high * 0.86) propAt('sapin', x, z, rnd() * 6, range(0.65, 1.45), Math.floor(rnd() * 3), y - 0.2);
          else propAt('arbre', x, z, rnd() * 6, range(0.45, 1.1), rnd() < 0.75 ? 2 : 0, y - 0.2);
        } else if (rnd() < 0.62 && clear(x, z, 1.8) && free(x, z, 0)) propAt('buisson', x, z, rnd() * 6, range(0.7, 2.1), Math.floor(rnd() * 3), y - 0.15);
        else if (rnd() < 0.28 && clear(x, z, 3.2) && free(x, z, 1)) propAt('rocher', x, z, rnd() * 6, range(0.5, 2.4) * (rnd() < 0.12 ? 1.7 : 1), Math.floor(rnd() * 3), y - 0.2);
      } else {
        // plaine : arbres en haies le long des parcelles, bosquets, buissons
        if (Math.abs(z - 40) < 70 && x > 1380 && x < 2330) continue;
        if (x > 1440 && x < 2260 && z > 290 && z < 930 && rnd() < 0.8) continue;
        const u = Math.min(Math.abs(((x + 0.3 * z) / 150) % 1), Math.abs(1 - (((x + 0.3 * z) / 150) % 1)));
        const line = u < 0.035 ? 0.7 : 0;
        if (rnd() < Math.max(line, 0.55 * smooth(0.52, 0.78, wood)) && clear(x, z, 4) && free(x, z, 2)) propAt('arbre', x, z, rnd() * 6, range(0.6, 1.25), Math.floor(rnd() * 2) * 2, y - 0.15);
        else if (rnd() < 0.2 && clear(x, z, 2) && free(x, z, 0)) propAt('buisson', x, z, rnd() * 6, range(0.6, 1.6), Math.floor(rnd() * 3), y - 0.15);
      }
    }
  }
  // cyprès et arbres d'alignement à l'entrée du village et le long de la route du sud
  for (let s = 60; s < south.length - 60; s += 14) {
    if (noise2(s / 260, 3.3) < 0.52) continue;
    for (const side of [-1, 1]) {
      const p = along(south, s);
      const o = side * (south.half + 4.6);
      const [x, z] = [p.x + p.rx * o, p.z + p.rz * o];
      if (!inJoint(south, s, 10) && free(x, z, 1)) propAt('arbre', x, z, rnd() * 6, range(0.85, 1.1), 0, groundHeight(x, z) - 0.15);
    }
  }

  // ------------------------------------------------------------------ lieux où l'on peut aller
  const spot = (id: string, name: string, r: Route, s: number, dir = 1): void => {
    const p = along(r, s);
    const o = (dir * (r.kind === 'rapide' ? 5.6 : r.kind === 'route' ? r.half / 2 : 0));
    const yaw = Math.atan2(-(dir * -p.rx), dir * p.rz);
    P.places.push({ id, name, x: p.x + p.rx * o, z: p.z + p.rz * o, y: p.y + o * p.bank, yaw });
  };
  spot('col', 'Route du Col', route('col'), 60);
  spot('lac', 'Lac des Cèdres', lake, nearestOn(lake, -84, -3132));
  spot('corniche', 'Corniche et phare', sea, nearestOn(sea, -575 - cape(-2160) + 40, -2160));
  spot('village', 'Village de Saint-Piston', route('cretes'), nearestOn(route('cretes'), 1690, -2380));
  spot('rapide', 'Voie rapide', route('rapide'), 40);
  spot('circuit', 'Circuit', track, nearestOn(track, 1700, 902));
  spot('vol', 'Aérodrome', route('vol'), 30);
  spot('piste', 'Piste de terre', route('piste'), 40);
  spot('moulins', 'Route des Moulins', south, 1500);
}
