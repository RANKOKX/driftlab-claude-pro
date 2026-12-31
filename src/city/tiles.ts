/**
 * Tuiles de campagne : le terrain est maillé finement près des routes, de plus en plus large au loin. Le dessin et la physique lisent les mêmes
 * tuiles. Les glissières de sécurité sont posées là où le terrain tombe au bord de la chaussée.
 */
import { HILLS_Z, smooth } from './site';
import { LAND } from './relief';
import { LOT, ROUTES, along, groundHeight, roadAt, type Route } from './country';

export interface Tile {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Côté des mailles (m). */
  step: number;
}
export interface Sheet {
  pos: Float32Array;
  nor: Float32Array;
  idx: Uint32Array;
  nx: number;
  nz: number;
}

/** Fin du monde dessiné (m). */
export const FAR = 5200;
/** Parties de la carte couvertes par des tuiles : tout ce qui n'est ni la ville, ni les banlieues, ni la plaine. */
const REGIONS: [number, number, number, number][] = [
  [-800, FAR, -FAR, HILLS_Z],
  [LAND.ce, FAR, HILLS_Z, LAND.z0],
  [LAND.cp, FAR, LAND.z0, LAND.z1],
  [LAND.cx, FAR, LAND.z1, LAND.cs],
  [LAND.xq, FAR, LAND.cs, FAR],
  [LAND.xq, LAND.cw, LAND.czw, LAND.cs],
];

const spots: [number, number, number][] = ROUTES.flatMap((r) => r.pts.filter((_, i) => i % 3 === 0).map((p): [number, number, number] => [p.x, p.z, p.half]));
/** Distance d'un rectangle à la route la plus proche. */
function away(x0: number, x1: number, z0: number, z1: number): number {
  let best = 1e9;
  for (const [x, z, h] of spots) {
    const d = Math.hypot(Math.max(x0 - x, x - x1, 0), Math.max(z0 - z, z - z1, 0)) - h;
    if (d < best) best = d;
  }
  return best;
}

export const TILES: Tile[] = [];
for (const [x0, x1, z0, z1] of REGIONS) {
  const cut = (a0: number, a1: number, b0: number, b1: number, size: number): void => {
    const d = away(a0, a1, b0, b1);
    // la côte découpée se voit de loin depuis la mer et la plage
    const shore = a0 < -560 && b1 > -3500 && b0 < HILLS_Z;
    if (size > 480 ? d > 520 && !shore : size > 240 ? d > 230 && !shore : true) {
      TILES.push({ x0: a0, x1: a1, z0: b0, z1: b1, step: size > 480 ? 64 : size > 240 ? 32 : d > 46 && !shore ? 16 : 7.5 });
      return;
    }
    const h = size / 2;
    for (const [p, q] of a1 - a0 > h + 1 ? [[a0, a0 + h], [a0 + h, a1]] : [[a0, a1]]) for (const [r, s] of b1 - b0 > h + 1 ? [[b0, b0 + h], [b0 + h, b1]] : [[b0, b1]]) cut(p, q, r, s, h);
  };
  for (let x = x0; x < x1 - 1; x += 960) for (let z = z0; z < z1 - 1; z += 960) cut(x, Math.min(x + 960, x1), z, Math.min(z + 960, z1), 960);
}

const lines = (a: number, b: number, step: number): number[] => {
  const n = Math.max(1, Math.round((b - a) / step));
  return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
};
/** Altitude du terrain dessiné : un peu plus bas que la chaussée, qui est posée par-dessus. */
export function bedHeight(x: number, z: number): number {
  let y = groundHeight(x, z);
  const lot = Math.max(LOT.x0 - x, x - LOT.x1, LOT.z0 - z, z - LOT.z1);
  if (lot < 4) y -= 0.04;
  const r = z < HILLS_Z || x > LAND.cp || z > LAND.czw ? roadAt(x, z) : null;
  if (r && r.d < r.half + 11) y -= 0.55 * (1 - smooth(r.half + 3.5, r.half + 11, r.d)) * smooth(2, 16, lot);
  return y;
}
const done = new Map<Tile, Sheet>();
/** Maillage d'une tuile (gardé : la physique et le dessin lisent le même). */
export function tileSheet(t: Tile): Sheet {
  const was = done.get(t);
  if (was) return was;
  const s = sheetOn(lines(t.x0, t.x1, t.step), lines(t.z0, t.z1, t.step));
  done.set(t, s);
  return s;
}
/** Maillage du terrain sur des lignes données ; les normales viennent des mailles elles-mêmes. */
export function sheetOn(X: readonly number[], Z: readonly number[]): Sheet {
  const [nx, nz] = [X.length - 1, Z.length - 1];
  // une rangée de plus tout autour, pour des normales sans couture
  const XX = [2 * X[0] - X[1], ...X, 2 * X[nx] - X[nx - 1]];
  const ZZ = [2 * Z[0] - Z[1], ...Z, 2 * Z[nz] - Z[nz - 1]];
  const w = nx + 3;
  const h = new Float32Array(w * (nz + 3));
  for (let j = 0; j < nz + 3; j++) for (let i = 0; i < w; i++) h[j * w + i] = bedHeight(XX[i], ZZ[j]);
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  const nor = new Float32Array(pos.length);
  let k = 0;
  for (let j = 1; j <= nz + 1; j++)
    for (let i = 1; i <= nx + 1; i++, k += 3) {
      const q = j * w + i;
      pos[k] = XX[i];
      pos[k + 1] = h[q];
      pos[k + 2] = ZZ[j];
      const a = (h[q + 1] - h[q - 1]) / (XX[i + 1] - XX[i - 1]);
      const b = (h[q + w] - h[q - w]) / (ZZ[j + 1] - ZZ[j - 1]);
      const l = Math.hypot(a, 1, b);
      nor[k] = -a / l;
      nor[k + 1] = 1 / l;
      nor[k + 2] = -b / l;
    }
  const idx: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + nx + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  return { pos, nor, idx: new Uint32Array(idx), nx, nz };
}

// ---------------------------------------------------------------------------------------------------- glissières
export interface Rail {
  r: Route;
  side: number;
  /** Abscisses de début et de fin. */
  a: number;
  b: number;
}
/** Le point est-il dans un embranchement (sans marquage ni glissière) ? `side` : ne compter que ceux de ce côté. */
export function inJoint(r: Route, s: number, margin: number, side = 0): boolean {
  return r.joints.some((j) => (!side || j.side === side) && Math.abs(j.s - s) < j.half + margin);
}
/** Glissières : côté du vide, et tout le long de la voie rapide. */
export const RAILS: Rail[] = [];
for (const r of ROUTES) {
  if (r.kind !== 'route' && r.kind !== 'rapide') continue;
  for (const side of [-1, 1]) {
    const want = r.pts.map((p) => {
      if (inJoint(r, p.s, 11, side)) return false;
      if ((r.a && p.s < 26) || (r.b && r.length - p.s < 26) || (!r.closed && (p.s < 8 || r.length - p.s < 8))) return false;
      if (r.kind === 'rapide') return true;
      const drop = (d: number): number => p.y - groundHeight(p.x + side * p.rx * (r.half + d), p.z + side * p.rz * (r.half + d));
      return drop(8) > 2.3 || drop(15) > 5.5;
    });
    const spans: [number, number][] = [];
    for (let i = 0; i < want.length; i++) {
      if (!want[i]) continue;
      const s = r.pts[i].s;
      const last = spans[spans.length - 1];
      if (last && s - last[1] < 24 && !inJoint(r, (s + last[1]) / 2, 11, side)) last[1] = s;
      else spans.push([s, s]);
    }
    for (const [a, b] of spans) if (b - a > 14) RAILS.push({ r, side, a, b });
  }
}
/** Points d'une glissière, tous les 5 m : pied de la lisse, dans le plan. */
export function railPoints(q: Rail): [number, number, number][] {
  const n = Math.max(1, Math.round((q.b - q.a) / 5));
  return Array.from({ length: n + 1 }, (_, i): [number, number, number] => {
    const p = along(q.r, q.a + ((q.b - q.a) * i) / n);
    const o = q.side * (q.r.half + 0.55);
    return [p.x + p.rx * o, p.y + q.side * q.r.half * p.bank - 0.12, p.z + p.rz * o];
  });
}
