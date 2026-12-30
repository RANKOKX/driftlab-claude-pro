import { EW, NS, PAD, RIVER } from './layout';

/** Route du sud : relie la sortie de la rivière, l'aire d'essai et les rues. */
export const SOUTH = { at: 162, w: 13, name: 'Route des Docks' };
/** Trottoir et plate-bande entre les rues et l'autoroute. */
export const SOUTH_END = SOUTH.at - SOUTH.w / 2;

/** Marquage au sol, calculé par le nuanceur des routes (`groundMaterial`). */
export const PAINT = { nu: 0, rue: 1, avenue: 2, sens: 3, autoroute: 4, bretelle: 5, colline: 6, parking: 7, essai: 8 } as const;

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
  /** Rangs des rues qui s'y croisent (`EW.length` : route du sud). */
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
