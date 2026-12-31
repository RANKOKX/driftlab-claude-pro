import { Vector3 } from 'three';
import type { Surface } from '../sim/surfaces';
import type { Terrain } from '../sim/world';
import { LAKE, inCountry, lakeAt, roadAt } from './country';
import { CURB, EW, HILLS_Z, NS, PAD, RIVER, SEA_Y, blockIndex, groundHeight, plotAt, type CityPlan, type Patch } from './layout';
import { lift, type Land } from './relief';
import { MEDIAN, MEDIANS, onRoad } from './roads';
import { unbend } from './warp';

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

/** Relief de la ville pour la physique, dans les coordonnées du monde : rues en pente, trottoirs, rivière, plage, campagne. */
export function cityTerrain(plan: CityPlan): Terrain {
  const patches = new PatchIndex(plan.patches);
  const boulevard = EW[0];
  const inMedian = (x: number, z: number): boolean => Math.abs(z - boulevard.at) < MEDIAN && MEDIANS.some(([a, b]) => x > a && x < b);
  const over = (x: number, z: number): number => {
    if (z < EW[0].at + 3 && z > EW[EW.length - 1].at && x > NS[0].at && x < NS[NS.length - 1].at) {
      if (blockIndex(x, z) || inMedian(x, z)) return lift(x, z) + CURB;
    } else if (plotAt(x, z)) return lift(x, z) + CURB;
    // les routes de campagne commencent dans la ville : leur rampe passe au-dessus du sol des derniers pâtés
    const r = inCountry(x, z) || (z > HILLS_Z && z < HILLS_Z + 60) ? roadAt(x, z) : null;
    return r && r.d < r.half ? r.y : groundHeight(x, z);
  };
  const height = (X: number, Z: number): number => over(...unbend(X, Z));
  const bare = (X: number, Z: number): number => groundHeight(...unbend(X, Z));
  const n1 = new Vector3();
  return {
    height,
    slow: (X, Z) => inCountry(...unbend(X, Z)),
    normal: (x, z, out) => {
      const e = 0.6;
      const a = bare(x + e, z) - bare(x - e, z);
      const b = bare(x, z + e) - bare(x, z - e);
      return out.copy(n1.set(-a, 2 * e, -b).normalize());
    },
    surface: (X, Z) => {
      const [x, z] = unbend(X, Z);
      const p = patches.at(x, z);
      if (p && !(p.y > CURB + 1)) return KIND[p.kind];
      if (inCountry(x, z)) {
        const r = roadAt(x, z);
        if (r && r.d < r.half) return r.r.kind === 'terre' ? 'terre' : r.r.kind === 'vol' ? 'beton' : 'asphalte';
        const h = groundHeight(x, z);
        if (h < SEA_Y - 0.12 || (h < LAKE.y - 0.15 && lakeAt(x, z) < 1.2)) return 'eau';
        if (x < -575 && h < 1.6) return 'sable';
        return z < HILLS_Z && z > -1900 ? 'terre' : 'herbe';
      }
      const h = groundHeight(x, z);
      if (x < -575 && z < -236) return h < SEA_Y - 0.12 ? 'eau' : 'sable';
      if (x < -600) return 'eau';
      if (Math.abs(x - RIVER.x) < RIVER.top && z < RIVER.z1) return Math.abs(x - RIVER.x) < 1.7 && h < -RIVER.depth - 0.1 ? 'eau' : 'beton';
      if (x > PAD.x0 && x < PAD.x1 && z > PAD.z0 && z < PAD.z1) return 'beton';
      if (blockIndex(x, z)) return 'beton';
      return onRoad(x, z) ? 'asphalte' : 'terre';
    },
    relief: (X, Z) => {
      const [x, z] = unbend(X, Z);
      const e = 2.6;
      const h = over(x, z);
      const m = Math.max(over(x + e, z), over(x - e, z), over(x, z + e), over(x, z - e));
      const r = inCountry(x, z) ? roadAt(x, z) : null;
      const wild = r ? r.d > r.half - 0.5 : inCountry(x, z);
      return Math.max(0, m - h) + (wild || x < -575 || (Math.abs(x - RIVER.x) < RIVER.top + 3 && z < RIVER.z1) ? 0.5 : 0);
    },
  };
}
/** Altitude du sol nu en un point du monde (ni trottoir ni pont). */
export const worldGround = (X: number, Z: number): number => groundHeight(...unbend(X, Z));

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

/** Lit de la rivière : profil exact ; des sections tous les 10 m pour suivre les méandres. */
export function riverSheet(): { pos: Float32Array; idx: Uint32Array } {
  const xs = [-RIVER.top, -RIVER.bottom, -2.8, -1.2, 1.2, 2.8, RIVER.bottom, RIVER.top];
  const zs = [RIVER.z0, RIVER.z0 + 36, RIVER.z0 + 40, RIVER.z0 + 62];
  for (let k = 0; k <= 16; k++) zs.push(RIVER.z1 - RIVER.ramp * (1 - k / 16) - (k ? 0 : 24), ...(k ? [] : [RIVER.z1 - RIVER.ramp]));
  for (const [k, z] of [...zs].entries()) if (k) zs.push(...steps(zs[k - 1], z, 10).slice(1, -1));
  zs.sort((p, q) => p - q);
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
