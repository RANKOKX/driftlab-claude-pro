import { EW, NS, PAD, RIVER } from './site';
import { LAND, SUBURB } from './relief';

/** Route du sud : relie la sortie de la rivière, l'aire d'essai et les rues. */
export const SOUTH = { at: 162, w: 13, name: 'Route des Docks' };
/** Trottoir et plate-bande entre les rues et l'autoroute. */
export const SOUTH_END = SOUTH.at - SOUTH.w / 2;

/** Marquage au sol, calculé par le nuanceur des routes (`groundMaterial`). */
export const PAINT = { nu: 0, rue: 1, avenue: 2, sens: 3, autoroute: 4, bretelle: 5, colline: 6, parking: 7, essai: 8, route: 9, rapide: 10, circuit: 11, piste: 12, ruelle: 13 } as const;

/**
 * Tronçon de chaussée entre deux carrefours, posé à y = 0. `s` court de `a` vers `b` le long de l'axe ; `x` va vers la droite de celui qui
 * roule dans ce sens.
 */
export interface Road {
  axis: 'x' | 'z';
  at: number;
  a: number;
  b: number;
  w: number;
  paint: number;
  name: string;
}
/** Carrefour : rectangle sans marquage. */
export interface Junction {
  x: number;
  z: number;
  hx: number;
  hz: number;
  /** Rangs des rues qui s'y croisent (`EW.length` : route du sud ; −1 : banlieue). */
  i: number;
  j: number;
}

/** Terre-plein du boulevard des Palmiers : demi-largeur. */
export const MEDIAN = 2;

export const ROADS: Road[] = [];
export const JUNCTIONS: Junction[] = [];

const north = EW.length - 1;
const add = (axis: 'x' | 'z', at: number, a: number, b: number, w: number, paint: number, name: string): void => void (Math.abs(b - a) > 1 && ROADS.push({ axis, at, a, b, w, paint, name }));

for (const [i, s] of NS.entries()) {
  const paint = s.w >= 20 ? PAINT.avenue : PAINT.rue;
  for (let j = 0; j < north; j++) add('z', s.at, EW[j].at - EW[j].w / 2, EW[j + 1].at + EW[j + 1].w / 2, s.w, paint, s.name);
  // vers le sud : jusqu'au port, à l'aire d'essai ou à la route des docks
  const top = EW[0].at + EW[0].w / 2;
  if (i < 2) add('z', s.at, -180, top, s.w, paint, s.name);
  else if (s.at > PAD.x0 && s.at < PAD.x1) {
    add('z', s.at, SOUTH_END, PAD.z1, s.w, paint, s.name);
    add('z', s.at, PAD.z0, top, s.w, paint, s.name);
  } else add('z', s.at, SOUTH_END, top, s.w, paint, s.name);
  for (let j = 0; j < EW.length; j++) JUNCTIONS.push({ x: s.at, z: EW[j].at, hx: s.w / 2, hz: EW[j].w / 2, i, j });
  if (i >= 2) JUNCTIONS.push({ x: s.at, z: SOUTH.at, hx: s.w / 2, hz: SOUTH.w / 2, i, j: EW.length });
}
for (const [j, s] of [...EW, { ...SOUTH }].entries())
  for (let i = j === EW.length ? 2 : 0; i < NS.length - 1; i++) {
    const a = NS[i].at + NS[i].w / 2;
    const b = NS[i + 1].at - NS[i + 1].w / 2;
    if (j === 0) {
      // boulevard : deux chaussées à sens unique de part et d'autre du terre-plein
      add('x', s.at + 8, a, b, 12, PAINT.sens, s.name);
      add('x', s.at - 8, b, a, 12, PAINT.sens, s.name);
    } else add('x', s.at, a, b, s.w, s.w >= 20 ? PAINT.avenue : PAINT.rue, s.name);
  }

// ---------------------------------------------------------------------------------------------------- banlieues
/** Largeur des rues de banlieue. */
export const LANE = 10.5;
/** Rue droite du plan, coupée à chaque croisement (position et demi-largeur de la rue croisée). */
function street(axis: 'x' | 'z', at: number, w: number, cross: [number, number][], name: string): void {
  const c = [...cross].sort((p, q) => p[0] - q[0]);
  for (let k = 1; k < c.length; k++) add(axis, at, c[k - 1][0] + c[k - 1][1], c[k][0] - c[k][1], w, PAINT.ruelle, name);
}
const H = LANE / 2;
const series = (a: number, b: number, step: number): number[] => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => a + i * step);
/** Axes des rues de chaque banlieue. */
export const GRID = {
  est: { X: series(SUBURB.est.x0, SUBURB.est.x1, SUBURB.est.dx), Z: series(SUBURB.est.z0, SUBURB.est.z1, SUBURB.est.dz) },
  sud: { X: series(SUBURB.sud.x0, SUBURB.sud.x1, SUBURB.sud.dx), Z: series(SUBURB.sud.z0, SUBURB.sud.z1, SUBURB.sud.dz) },
};
/** Rues de la ville prolongées jusqu'à la banlieue sud. */
export const DOWN = [-160, 230, 490, 820];
/** Bouts de rue où commence une route de campagne : est, ouest et est de la banlieue sud, sud. */
export const ENDS = { est: { x: 2332, z: -740 }, ouest: { x: LAND.cw - 2, z: 604 }, circuit: { x: LAND.cx + 2, z: 604 }, moulins: { x: 390, z: LAND.cs + 2 } };
{
  const { X, Z } = GRID.est;
  const names = ['Rue du Levant', 'Rue des Lilas', 'Rue des Cerisiers', 'Rue du Moulin', 'Rue des Écoles', 'Rue des Tilleuls', 'Rue du Stade', 'Rue des Peupliers', 'Rue de la Source', 'Rue des Vignes', 'Rue des Crêtes'];
  X.forEach((x, i) => street('z', x, LANE, Z.map((z) => [z, H]), names[i % names.length]));
  for (const z of Z) {
    const cross: [number, number][] = [[NS[NS.length - 1].at, NS[NS.length - 1].w / 2], ...X.map((x): [number, number] => [x, H])];
    if (z === ENDS.est.z) cross.push([ENDS.est.x, 0]);
    street('x', z, LANE, cross, EW.find((s) => s.at === z)?.name ?? 'Rue de l’Est');
  }
  for (const x of X) for (const z of Z) JUNCTIONS.push({ x, z, hx: H, hz: H, i: -1, j: -1 });
}
{
  const { X, Z } = GRID.sud;
  const names = ['Rue des Dunes', 'Rue du Phare', 'Rue des Pins', 'Rue des Oliviers', 'Rue du Marché', 'Rue du Lac', 'Rue des Figuiers', 'Rue du Four', 'Rue des Roses', 'Rue du Puits', 'Rue des Amandiers', 'Rue du Soleil'];
  X.forEach((x, i) => {
    const cross = Z.map((z): [number, number] => [z, H]);
    if (x === ENDS.moulins.x) cross.push([ENDS.moulins.z, 0]);
    street('z', x, LANE, cross, names[i % names.length]);
  });
  for (const z of Z) {
    const cross = X.map((x): [number, number] => [x, H]);
    if (z === Z[0]) for (const at of DOWN) cross.push([at, NS.find((s) => s.at === at)!.w / 2]);
    if (z === ENDS.ouest.z) cross.push([ENDS.ouest.x, 0], [ENDS.circuit.x, 0]);
    street('x', z, LANE, cross, 'Rue du Sud');
  }
  for (const x of X) for (const z of Z) JUNCTIONS.push({ x, z, hx: H, hz: H, i: -1, j: -1 });
  // les quatre rues de la ville qui descendent jusqu'ici
  for (const at of DOWN) {
    const s = NS.find((q) => q.at === at)!;
    add('z', at, Z[0] - H, SOUTH.at + SOUTH.w / 2, s.w, s.w >= 20 ? PAINT.avenue : PAINT.rue, s.name);
    JUNCTIONS.push({ x: at, z: Z[0], hx: s.w / 2, hz: H, i: -1, j: -1 });
  }
}
/** Pâtés de maisons des banlieues, trottoirs compris. */
export const PLOTS: { x0: number; x1: number; z0: number; z1: number; est: boolean }[] = [];
for (const [g, est] of [[GRID.est, true], [GRID.sud, false]] as const)
  for (let i = 0; i < g.X.length - 1; i++) for (let j = 0; j < g.Z.length - 1; j++) PLOTS.push({ x0: g.X[i] + H, x1: g.X[i + 1] - H, z0: g.Z[j] + H, z1: g.Z[j + 1] - H, est });

const CELL = 64;
const cells = new Map<number, ({ x0: number; x1: number; z0: number; z1: number })[]>();
const put = (r: { x0: number; x1: number; z0: number; z1: number }): void => {
  for (let i = Math.floor(r.x0 / CELL); i <= Math.floor(r.x1 / CELL); i++)
    for (let j = Math.floor(r.z0 / CELL); j <= Math.floor(r.z1 / CELL); j++) {
      const k = i * 4096 + j;
      const c = cells.get(k);
      if (c) c.push(r);
      else cells.set(k, [r]);
    }
};
/** Emprise d'un tronçon. */
export function roadRect(r: Road): { x0: number; x1: number; z0: number; z1: number } {
  const lo = Math.min(r.a, r.b);
  const hi = Math.max(r.a, r.b);
  return r.axis === 'x' ? { x0: lo, x1: hi, z0: r.at - r.w / 2, z1: r.at + r.w / 2 } : { x0: r.at - r.w / 2, x1: r.at + r.w / 2, z0: lo, z1: hi };
}
for (const r of ROADS) put(roadRect(r));
for (const q of JUNCTIONS) put({ x0: q.x - q.hx, x1: q.x + q.hx, z0: q.z - q.hz, z1: q.z + q.hz });

/** Un point est-il sur une chaussée de la ville (hors ponts et autoroute) ? */
export function onRoad(x: number, z: number): boolean {
  for (const r of cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) ?? []) if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) return true;
  return false;
}

/** Tronçons du terre-plein central du boulevard, entre les carrefours. */
export const MEDIANS: [number, number][] = NS.slice(0, -1)
  .map((s, i): [number, number] => [s.at + s.w / 2 + 3.5, NS[i + 1].at - NS[i + 1].w / 2 - 3.5])
  .filter(([a, b]) => !(a < RIVER.x && b > RIVER.x));
