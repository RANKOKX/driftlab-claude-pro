import { Vector3 } from 'three';
import type { Surface } from '../sim/surfaces';
import type { Terrain } from '../sim/world';
import { CURB, EW, HILLS_Z, LOT, NS, PAD, RIVER, ROAD_HALF, SEA_Y, blockIndex, groundHeight, hillRoadAt, smooth, type CityPlan, type Patch } from './layout';
import { CITY, EAST, lift, type Land } from './relief';
import { MEDIAN, MEDIANS, onRoad } from './roads';

/** Sols particuliers rangés par case, pour savoir sur quoi roule une roue. */
class PatchIndex {
  private readonly cells = new Map<number, Patch[]>();
  constructor(patches: readonly Patch[]) {
    for (const p of patches)
      for (let i = Math.floor(p.x0 / 40); i <= Math.floor(p.x1 / 40); i++)
        for (let j = Math.floor(p.z0 / 40); j <= Math.floor(p.z1 / 40); j++) {
          const k = i * 4096 + j;
          const c = this.cells.get(k);
          if (c) c.push(p);
          else this.cells.set(k, [p]);
        }
  }
  /** Le dernier posé gagne (une allée par-dessus une pelouse). */
  at(x: number, z: number): Patch | null {
    let best: Patch | null = null;
    for (const p of this.cells.get(Math.floor(x / 40) * 4096 + Math.floor(z / 40)) ?? []) if (x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1) best = p;
    return best;
  }
}

const KIND: Record<Patch['kind'], Surface> = { herbe: 'herbe', beton: 'beton', paves: 'paves', parking: 'asphalte', terre: 'terre', eau: 'eau', bois: 'paves', asphalte: 'asphalte', sable: 'sable' };

/** Relief de la ville pour la physique : rues en pente, trottoirs, rivière, plage, collines. */
export function cityTerrain(plan: CityPlan): Terrain {
  const patches = new PatchIndex(plan.patches);
  const boulevard = EW[0];
  const inMedian = (x: number, z: number): boolean => Math.abs(z - boulevard.at) < MEDIAN && MEDIANS.some(([a, b]) => x > a && x < b);
  const height = (x: number, z: number): number => {
    if (z < EW[0].at + 3 && z > EW[EW.length - 1].at && x > NS[0].at && x < NS[NS.length - 1].at) {
      if (blockIndex(x, z) || inMedian(x, z)) return lift(x, z) + CURB;
    }
    return groundHeight(x, z);
  };
  const n1 = new Vector3();
  return {
    height,
    normal: (x, z, out) => {
      const e = 0.6;
      const a = groundHeight(x + e, z) - groundHeight(x - e, z);
      const b = groundHeight(x, z + e) - groundHeight(x, z - e);
      return out.copy(n1.set(-a, 2 * e, -b).normalize());
    },
    surface: (x, z) => {
      const p = patches.at(x, z);
      if (p) return KIND[p.kind];
      const h = groundHeight(x, z);
      if (x < -575 && z < -236) return h < SEA_Y - 0.12 ? 'eau' : 'sable';
      if (x < -600) return 'eau';
      if (z < HILLS_Z) return (hillRoadAt(x, z)?.d ?? 99) < ROAD_HALF ? 'asphalte' : 'terre';
      if (Math.abs(x - RIVER.x) < RIVER.top && z < RIVER.z1) return Math.abs(x - RIVER.x) < 1.7 && h < -RIVER.depth - 0.1 ? 'eau' : 'beton';
      if (x > PAD.x0 && x < PAD.x1 && z > PAD.z0 && z < PAD.z1) return 'beton';
      if (blockIndex(x, z)) return 'beton';
      return onRoad(x, z) ? 'asphalte' : 'terre';
    },
    relief: (x, z) => {
      const e = 2.6;
      const h = height(x, z);
      const m = Math.max(height(x + e, z), height(x - e, z), height(x, z + e), height(x, z - e));
      return Math.max(0, m - h) + (z < HILLS_Z || x < -575 || (Math.abs(x - RIVER.x) < RIVER.top + 3 && z < RIVER.z1) ? 0.5 : 0);
    },
  };
}

export interface Sheet {
  pos: Float32Array;
  idx: Uint32Array;
  nx: number;
  nz: number;
}

/** Lignes d'un quadrillage régulier. */
export const steps = (a: number, b: number, step: number): number[] => {
  const n = Math.max(1, Math.round((b - a) / step));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
};
/** Complète des lignes existantes pour qu'aucun intervalle ne dépasse `wide`. */
const dense = (lines: number[], wide: number): number[] => {
  const L = [...new Set(lines)].sort((p, q) => p - q);
  const out = [L[0]];
  for (let k = 1; k < L.length; k++) {
    if (L[k] - L[k - 1] < 0.02) continue;
    const n = Math.ceil((L[k] - L[k - 1]) / wide - 1e-6);
    for (let i = 1; i <= n; i++) out.push(L[k - 1] + ((L[k] - L[k - 1]) * i) / n);
  }
  return out;
};
const cut = (L: readonly number[], a: number, b: number): number[] => [a, ...L.filter((v) => v > a + 0.01 && v < b - 0.01), b];

/** Nappe du terrain sur des lignes données. Sous la route des collines, elle s'abaisse un peu : c'est le ruban de chaussée qui porte. */
export function terrainSheet(X: readonly number[], Z: readonly number[]): Sheet {
  const nx = X.length - 1;
  const nz = Z.length - 1;
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const [x, z] = [X[i], Z[j]];
      const r = z < HILLS_Z + 1 ? hillRoadAt(x, z) : null;
      const k = 3 * (j * (nx + 1) + i);
      pos[k] = x;
      // sauf au bord du parking de l'observatoire, où l'on quitte la route de plain-pied
      const lot = Math.max(LOT.x0 - x, x - LOT.x1, LOT.z0 - z, z - LOT.z1);
      pos[k + 1] = groundHeight(x, z) - (r && z < HILLS_Z ? 0.55 * (1 - smooth(ROAD_HALF + 5, ROAD_HALF + 14, r.d)) * smooth(2, 16, lot) : 0) - (lot < 4 ? 0.04 : 0);
      pos[k + 2] = z;
    }
  return { pos, idx: grid(nx, nz), nx, nz };
}
function grid(nx: number, nz: number, keep: (i: number, j: number) => boolean = () => true): Uint32Array {
  const idx: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      if (!keep(i, j)) continue;
      const a = j * (nx + 1) + i;
      const b = a + nx + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  return new Uint32Array(idx);
}
/** Sol nu d'une nappe de relief, exactement sur ses lignes (partie comprise entre les bornes). `hole` : bande laissée vide (rivière). */
export function landSheet(L: Land, x0 = -Infinity, x1 = Infinity, z0 = -Infinity, z1 = Infinity, hole?: [number, number]): Sheet {
  const X = L.X.filter((x) => x >= x0 - 0.01 && x <= x1 + 0.01);
  const Z = L.Z.filter((z) => z >= z0 - 0.01 && z <= z1 + 0.01);
  const pos = new Float32Array(X.length * Z.length * 3);
  let k = 0;
  for (const z of Z) for (const x of X) (pos[k++] = x), (pos[k++] = L.at(x, z)), (pos[k++] = z);
  return { pos, idx: grid(X.length - 1, Z.length - 1, hole && ((i) => X[i + 1] <= hole[0] + 0.01 || X[i] >= hole[1] - 0.01)), nx: X.length - 1, nz: Z.length - 1 };
}

/** Quartiers de collines proches : mêmes lignes que la ville au contact, mailles de 9 m au plus. L'œil et la physique lisent les mêmes. */
const HILL_SIDE = 250;
const nearX = dense([...CITY.X, ...EAST.X.filter((x) => x < 1425), ...steps(-575, 1425, HILL_SIDE)], 9);
export const HILLS: { X: number[]; Z: number[] }[] = [];
for (let x = -575; x < 1425; x += HILL_SIDE) for (let z = -2400; z < HILLS_Z - 1; z += 292) HILLS.push({ X: cut(nearX, x, x + HILL_SIDE), Z: steps(z, z + 292, 8.1) });
/** Lignes nord-sud de la lisière entre la ville et les collines : celles des deux nappes qui s'y touchent. */
export const borderX = (a: number, b: number): number[] => cut([...nearX.filter((x) => x < 1425), ...dense([1425, ...EAST.X.filter((x) => x > 1425)], 9)], a, b);
/** Collines lointaines, à grandes mailles. */
export const FAR_HILLS: { X: number[]; Z: number[] }[] = [
  ...Array.from({ length: 5 }, (_, i) => ({ X: steps(-575 + 955 * i, 380 + 955 * i, 70), Z: steps(-5200, -2400, 70) })),
  { X: cut(dense([...EAST.X], 62), 1425, 5200), Z: steps(-2400, HILLS_Z, 60) },
];

/** Lit de la rivière : profil exact, sans maille. */
export function riverSheet(): { pos: Float32Array; idx: Uint32Array } {
  const xs = [-RIVER.top, -RIVER.bottom, -2.8, -1.2, 1.2, 2.8, RIVER.bottom, RIVER.top];
  const zs = [RIVER.z0, RIVER.z0 + 36, RIVER.z0 + 40, RIVER.z0 + 62];
  for (let k = 0; k <= 16; k++) zs.push(RIVER.z1 - RIVER.ramp * (1 - k / 16) - (k ? 0 : 24), ...(k ? [] : [RIVER.z1 - RIVER.ramp]));
  const pos: number[] = [];
  for (const z of zs) for (const x of xs) pos.push(RIVER.x + x, groundHeight(RIVER.x + x * 0.99999, z === RIVER.z1 ? z - 1e-4 : z), z);
  const idx: number[] = [];
  const n = xs.length;
  for (let j = 0; j < zs.length - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + n;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

/** Ruban de route : sections perpendiculaires à l'axe. Donne le dessus (portant), et de quoi poser les barrières. */
export interface RibbonFrame {
  p: Vector3;
  /** Vers la droite (horizontal), et abscisse le long de l'axe. */
  r: Vector3;
  s: number;
}
export function ribbonFrames(pts: readonly (readonly [number, number, number])[]): RibbonFrame[] {
  const out: RibbonFrame[] = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    if (i > 0) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const l = Math.hypot(dx, dz) || 1;
    out.push({ p: new Vector3(...pts[i]), r: new Vector3(-dz / l, 0, dx / l), s });
  }
  return out;
}
