/**
 * La campagne autour de la ville : montagnes et lac au nord, côte escarpée à l'ouest, plaine et collines au sud et à l'est. Le terrain est une
 * formule ; les routes y sont tracées par leurs points de passage, puis le terrain est entaillé ou remblayé le long de chacune, comme le ferait un
 * chantier. Le dessin, la physique, la circulation et la carte lisent les mêmes routes et la même altitude.
 */
import { HILLS_Z, RIVER, clamp01, fbm, lerp, noise2, smooth } from './site';
import { LAND, hillLift, lift } from './relief';

// ---------------------------------------------------------------------------------------------------- terrain nu
/** Lac de montagne : centre, demi-axes, altitude de l'eau. */
export const LAKE = { x: 250, z: -2990, rx: 300, rz: 185, y: 92 };
/** Village : centre et altitude du replat. */
export const VILLAGE = { x: 1690, z: -2230, r: 250, y: 64 };
/** Phare, au bout du cap. */
export const LIGHT = { x: -745, z: -2060 };

/** Avancée de la côte vers l'ouest (m) : caps et criques au nord de la plage. */
export function cape(z: number): number {
  if (z > -1240) return 0;
  const k = smooth(-1240, -1480, z);
  const c = 78 * (0.5 + 0.5 * Math.sin(z / 171 + 1.9)) + 34 * (0.5 + 0.5 * Math.sin(z / 71 + 0.4)) + 105 * Math.exp(-(((z - LIGHT.z) / 95) ** 2));
  return k * c;
}

/** Collines au nord : crêtes et ravins, presque plats au contact de la ville, puis de vraies montagnes. */
function hill(x: number, z: number): number {
  const d = HILLS_Z - z;
  if (d <= 0) return 0;
  const rise = smooth(0, 460, d);
  const ridge = 1 - Math.abs(2 * fbm(x / 330 + 3.1, z / 330) - 1);
  let h = rise * (26 + 128 * ridge * ridge + 62 * fbm(x / 160, z / 160 + 40)) * smooth(0, 60, d);
  const far = smooth(620, 1700, d);
  if (far > 0) {
    const crest = 1 - Math.abs(2 * fbm(x / 1050 + 1.3, z / 1050 + 6.4) - 1);
    const big = 30 + 330 * crest * crest * smooth(700, 2600, d) + 130 * fbm(x / 470 + 7.7, z / 470) + 26 * fbm(x / 90, z / 90 + 3);
    h = lerp(h, big, far);
  }
  // plus bas vers la mer
  return h * (1 - 0.5 * smooth(-380, -620, x));
}

/** Distance au bord du lac, en parts de rayon : moins de 1 dans l'eau. */
export function lakeAt(x: number, z: number): number {
  if (Math.abs(x - LAKE.x) > 3 * LAKE.rx || Math.abs(z - LAKE.z) > 3 * LAKE.rz) return 9;
  return Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) + 0.3 * (noise2(x / 120 + 4, z / 120) - 0.5);
}

/** Fond de mer et plages (x à l'ouest de la côte). `d` : distance au rivage, vers le large. */
const seabed = (d: number): number => -0.9 * smooth(0, 26, d) - 6.5 * smooth(20, 150, d);
function beach(z: number, d: number): number {
  const dune = 0.25 * Math.sin(z / 23) * smooth(4, 14, d) * (1 - smooth(20, 45, d));
  return d < 42 ? -0.9 * smooth(6, 42, d) + dune : -0.9 - 6.5 * smooth(42, 170, d);
}

/** Terrain sans routes. */
export function wild(x: number, z: number): number {
  if (z >= HILLS_Z) return lift(x, z);
  let h = hill(x, z) + hillLift(x, z);
  // lac : un bassin et des rives douces
  const q = lakeAt(x, z);
  if (q < 2.4) {
    h = Math.max(h, LAKE.y + 1.2 + 30 * Math.max(0, q - 1.02) ** 1.4);
    h = lerp(LAKE.y + 1.2 + 9 * Math.max(0, q - 1.02), h, smooth(1.12, 1.9, q));
    if (q < 1.06) h = lerp(LAKE.y - 9 * (1 - q * q) - 0.5, h, smooth(0.94, 1.06, q));
  }
  // village : un replat en pente douce
  const v = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
  if (v < 620) h = lerp(VILLAGE.y + 0.015 * (VILLAGE.x - x) - 0.05 * (z - VILLAGE.z) + 5 * (noise2(x / 130, z / 130) - 0.5), h, smooth(VILLAGE.r, 620, v));
  // côte : la falaise descend à la mer
  const e = -575 - cape(z) - x;
  if (e > -40) {
    const low = 1 - smooth(-40, 0, e) * 0.35;
    h = e > 0 ? lerp(h * low, seabed(e), smooth(0, 26, e)) : h * low;
    if (e > 0) h = lerp(beach(z, e), h, smooth(-1236, -1300, z));
  }
  return h;
}

// ---------------------------------------------------------------------------------------------------- routes
export type RouteKind = 'route' | 'rapide' | 'piste' | 'terre' | 'vol';
/** Point d'une route : axe, abscisse, dévers (m par m, positif : le bord droit est plus haut), direction de la droite, demi-largeur. */
export interface RoutePoint {
  x: number;
  y: number;
  z: number;
  s: number;
  bank: number;
  rx: number;
  rz: number;
  half: number;
  /** Courbure (1/m), positive vers la gauche. */
  k: number;
}
/** Embranchement : une autre route quitte celle-ci à l'abscisse `s`, du côté `side` (1 : à droite). */
export interface Joint {
  s: number;
  side: number;
  half: number;
  route: string;
  end: 'a' | 'b';
}
export interface Route {
  id: string;
  name: string;
  kind: RouteKind;
  half: number;
  closed: boolean;
  /** Vitesse conseillée (m/s). */
  v: number;
  pts: RoutePoint[];
  length: number;
  joints: Joint[];
  /** Ce que touche chaque bout : une autre route, ou une rue de la ville. */
  a: { on: string; s: number } | null;
  b: { on: string; s: number } | null;
}
type Key = [number, number];
interface Def {
  id: string;
  name: string;
  kind: RouteKind;
  half: number;
  v: number;
  keys: Key[];
  closed?: boolean;
  /** Pente la plus forte. */
  slope?: number;
  /** Route sur laquelle commence ou finit celle-ci : le premier ou dernier point s'y accroche. */
  from?: string;
  to?: string;
  /** Altitude imposée aux bouts libres (rue de la ville). */
  y0?: number;
  y1?: number;
  bank?: number;
}

export const ROUTES: Route[] = [];
const byId = new Map<string, Route>();
export const route = (id: string): Route => byId.get(id)!;
const STEP = 5;

/** Courbe lisse par des points de passage (Catmull-Rom centripète), rééchantillonnée tous les `STEP` mètres. */
function trace(keys: Key[], closed: boolean): Key[] {
  const n = keys.length;
  const at = (i: number): Key => (closed ? keys[((i % n) + n) % n] : i < 0 ? [2 * keys[0][0] - keys[1][0], 2 * keys[0][1] - keys[1][1]] : i >= n ? [2 * keys[n - 1][0] - keys[n - 2][0], 2 * keys[n - 1][1] - keys[n - 2][1]] : keys[i]);
  const fine: Key[] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const P = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const t = [0];
    for (let k = 1; k < 4; k++) t.push(t[k - 1] + Math.sqrt(Math.max(0.01, Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]))));
    const L = Math.hypot(P[2][0] - P[1][0], P[2][1] - P[1][1]);
    const m = Math.max(4, Math.ceil(L / 1.5));
    for (let q = 0; q < m; q++) {
      const u = t[1] + ((t[2] - t[1]) * q) / m;
      const mix = (a: Key, b: Key, ta: number, tb: number): Key => [(a[0] * (tb - u) + b[0] * (u - ta)) / (tb - ta), (a[1] * (tb - u) + b[1] * (u - ta)) / (tb - ta)];
      const [A1, A2, A3] = [mix(P[0], P[1], t[0], t[1]), mix(P[1], P[2], t[1], t[2]), mix(P[2], P[3], t[2], t[3])];
      const [B1, B2] = [mix(A1, A2, t[0], t[2]), mix(A2, A3, t[1], t[3])];
      fine.push(mix(B1, B2, t[1], t[2]));
    }
  }
  fine.push(closed ? [...keys[0]] : [...keys[n - 1]]);
  const cum = [0];
  for (let i = 1; i < fine.length; i++) cum.push(cum[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
  const total = cum[cum.length - 1];
  const m = Math.max(2, Math.round(total / STEP));
  const out: Key[] = [];
  for (let q = 0, i = 0; q <= m; q++) {
    const s = (total * q) / m;
    while (i < cum.length - 2 && cum[i + 1] < s) i++;
    const f = (s - cum[i]) / Math.max(1e-9, cum[i + 1] - cum[i]);
    out.push([fine[i][0] + (fine[i + 1][0] - fine[i][0]) * f, fine[i][1] + (fine[i + 1][1] - fine[i][1]) * f]);
  }
  return out;
}

/** Point d'une route à l'abscisse `s`, sur la courbe lisse qui passe par ses points. */
export function along(r: Route, s: number): RoutePoint {
  const { pts } = r;
  if (r.closed) s = ((s % r.length) + r.length) % r.length;
  const f = Math.min(pts.length - 1.0001, Math.max(0, (s / r.length) * (pts.length - 1)));
  return between(r, Math.floor(f), f - Math.floor(f), s);
}
function between(r: Route, i: number, t: number, s: number): RoutePoint {
  const { pts } = r;
  const n = pts.length;
  const [a, b] = [pts[i], pts[i + 1]];
  const o = pts[i > 0 ? i - 1 : r.closed ? n - 2 : 0];
  const c = pts[i + 2 < n ? i + 2 : r.closed ? 1 : n - 1];
  const m = (p: number, q: number): number => p + (q - p) * t;
  const cr = (p0: number, p1: number, p2: number, p3: number): number => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  const [rx, rz] = [m(a.rx, b.rx), m(a.rz, b.rz)];
  const l = Math.hypot(rx, rz) || 1;
  return { x: cr(o.x, a.x, b.x, c.x), y: m(a.y, b.y), z: cr(o.z, a.z, b.z, c.z), s, bank: m(a.bank, b.bank), rx: rx / l, rz: rz / l, half: m(a.half, b.half), k: m(a.k, b.k) };
}
const smoothed = new Map<Route, RoutePoint[]>();
/** Points resserrés dans les virages : ce que l'on dessine et ce sur quoi on roule. */
export function finePoints(r: Route): RoutePoint[] {
  const was = smoothed.get(r);
  if (was) return was;
  const out: RoutePoint[] = [];
  for (let i = 0; i < r.pts.length - 1; i++) {
    const [a, b] = [r.pts[i], r.pts[i + 1]];
    const k = Math.max(Math.abs(a.k), Math.abs(b.k));
    const m = k > 1 / 60 ? 4 : k > 1 / 180 ? 3 : k > 1 / 700 ? 2 : 1;
    for (let q = 0; q < m; q++) out.push(q ? between(r, i, q / m, a.s + ((b.s - a.s) * q) / m) : a);
  }
  out.push(r.pts[r.pts.length - 1]);
  smoothed.set(r, out);
  return out;
}
/** Abscisse du point d'une route le plus proche. */
export function nearestOn(r: Route, x: number, z: number): number {
  let [best, s] = [1e9, 0];
  for (const p of r.pts) {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < best) [best, s] = [d, p.s];
  }
  return s;
}

/** Terrain d'avant les routes (le replat de l'observatoire s'y ajoute une fois la route des collines tracée). */
let nude = wild;

/** Trace une route : plan, profil en long limité en pente, dévers dans les virages, raccord aux routes qu'elle rejoint. */
function lay(d: Def): Route {
  const keys = d.keys.map((k): Key => [...k]);
  const closed = d.closed ?? false;
  const r: Route = { id: d.id, name: d.name, kind: d.kind, half: d.half, closed, v: d.v, pts: [], length: 0, joints: [], a: null, b: null };
  /** Bouts accrochés : le tracé part perpendiculairement de l'axe de l'autre route. */
  const hook = (id: string, end: 'a' | 'b'): { m: RoutePoint; main: Route; side: number } => {
    const main = byId.get(id)!;
    const [p, q] = end === 'a' ? [keys[0], keys[1]] : [keys[keys.length - 1], keys[keys.length - 2]];
    const m = along(main, nearestOn(main, p[0], p[1]));
    const side = (q[0] - m.x) * m.rx + (q[1] - m.z) * m.rz > 0 ? 1 : -1;
    const out: Key = [m.x + side * m.rx * (main.half + 17), m.z + side * m.rz * (main.half + 17)];
    if (end === 'a') keys.splice(0, 1, [m.x, m.z], out);
    else keys.splice(keys.length - 1, 1, out, [m.x, m.z]);
    main.joints.push({ s: m.s, side, half: d.half, route: d.id, end });
    r[end] = { on: id, s: m.s };
    return { m, main, side };
  };
  const A = d.from ? hook(d.from, 'a') : null;
  const B = d.to ? hook(d.to, 'b') : null;
  const P = trace(keys, closed);
  const n = P.length;
  const ds: number[] = [0];
  for (let i = 1; i < n; i++) ds.push(Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const S = [0];
  for (let i = 1; i < n; i++) S.push(S[i - 1] + ds[i]);
  const total = (r.length = S[n - 1]);
  const wrap = (i: number): number => (closed ? ((i % (n - 1)) + (n - 1)) % (n - 1) : Math.min(n - 1, Math.max(0, i)));

  // ---------------------------------------------------------------- profil en long
  let h = P.map(([x, z]) => nude(x, z));
  const average = (v: number[], w: number): number[] => {
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      let t = 0;
      for (let q = -w; q <= w; q++) t += v[wrap(i + q)];
      out[i] = t / (2 * w + 1);
    }
    return out;
  };
  for (const w of [9, 7, 5]) h = average(h, w);
  const slope = d.slope ?? 0.085;
  const y0 = A ? A.m.y : d.y0;
  const y1 = B ? B.m.y : d.y1;
  // la surface de la grande route se prolonge jusqu'à son bord
  const flat0 = A ? A.main.half + 2 : 3;
  const flat1 = B ? B.main.half + 2 : 3;
  const pin = (y: number, d0: number, flat: number, v: number): number => {
    const e = Math.max(0, d0 - flat);
    return Math.min(y + slope * e, Math.max(y - slope * e, lerp(y, v, smooth(0, 150, e))));
  };
  for (let i = 0; i < n; i++) {
    if (y0 !== undefined) h[i] = pin(y0, S[i], flat0, h[i]);
    if (y1 !== undefined) h[i] = pin(y1, total - S[i], flat1, h[i]);
  }
  const up = [...h];
  const lo = [...h];
  for (let pass = 0; pass < (closed ? 3 : 1); pass++) {
    for (let i = 1; i < n; i++) (up[i] = Math.max(up[i], up[i - 1] - slope * ds[i])), (lo[i] = Math.min(lo[i], lo[i - 1] + slope * ds[i]));
    for (let i = n - 2; i >= 0; i--) (up[i] = Math.max(up[i], up[i + 1] - slope * ds[i + 1])), (lo[i] = Math.min(lo[i], lo[i + 1] + slope * ds[i + 1]));
    if (closed) (up[0] = up[n - 1] = Math.max(up[0], up[n - 1])), (lo[0] = lo[n - 1] = Math.min(lo[0], lo[n - 1]));
  }
  for (let i = 0; i < n; i++) h[i] = (up[i] + lo[i]) / 2;
  const keep = (i: number): boolean => (y0 !== undefined && S[i] <= flat0 + 1) || (y1 !== undefined && total - S[i] <= flat1 + 1);
  for (let it = 0; it < 36; it++) h = h.map((v, i) => (keep(i) || (!closed && (i === 0 || i === n - 1)) ? v : (h[wrap(i - 1)] + 2 * v + h[wrap(i + 1)]) / 4));
  if (closed) h[n - 1] = h[0];

  // ---------------------------------------------------------------- droite, courbure, dévers
  const R: Key[] = P.map((_, i) => {
    const [a, b] = [P[wrap(i - 1)], P[wrap(i + 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
  });
  let k = P.map((_, i) => {
    const [a, b] = [R[wrap(i - 1)], R[wrap(i + 1)]];
    const cross = a[0] * b[1] - a[1] * b[0];
    const span = !closed && (i === 0 || i === n - 1) ? STEP : 2 * STEP;
    return -Math.asin(Math.max(-1, Math.min(1, cross))) / span;
  });
  k = average(k, 2);
  const most = d.bank ?? (d.kind === 'piste' ? 0.09 : d.kind === 'vol' ? 0 : 0.055);
  let bank = k.map((v) => Math.max(-most, Math.min(most, v * (d.kind === 'piste' ? 6 : d.kind === 'rapide' ? 16 : 2.6))));
  bank = average(average(bank, 4), 3);
  /** Pente de la grande route, vue en travers de celle qui la rejoint. */
  const tilt = (j: typeof A, i: number): number => {
    if (!j) return 0;
    const [p, q] = [along(j.main, j.m.s - 4), along(j.main, j.m.s + 4)];
    const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    return ((q.y - p.y) / l) * (((q.x - p.x) / l) * R[i][0] + ((q.z - p.z) / l) * R[i][1]);
  };
  /** Dévers de la grande route : celle qui la rejoint en suit la surface. */
  const over = (j: typeof A, d0: number): number => (j ? j.m.bank * j.side * Math.min(d0, j.main.half) : 0);
  for (let i = 0; i < n; i++) {
    const [da, db] = [S[i], total - S[i]];
    if (A) {
      bank[i] = lerp(tilt(A, i), bank[i], smooth(flat0 + 1, flat0 + 32, da));
      h[i] += over(A, da) * (1 - smooth(flat0, flat0 + 40, da)) - 0.025 * (1 - smooth(A.main.half - 1, A.main.half + 6, da));
    }
    if (B) {
      bank[i] = lerp(tilt(B, i), bank[i], smooth(flat1 + 1, flat1 + 32, db));
      h[i] += over(B, db) * (1 - smooth(flat1, flat1 + 40, db)) - 0.025 * (1 - smooth(B.main.half - 1, B.main.half + 6, db));
    }
  }
  for (let i = 0; i < n; i++) {
    // évasement aux embranchements
    const wide = (j: typeof A, d0: number): number => (j ? 8 * (1 - clamp01((d0 - j.main.half + 1) / 11)) ** 2 : 0);
    r.pts.push({ x: P[i][0], y: h[i], z: P[i][1], s: S[i], bank: bank[i], rx: R[i][0], rz: R[i][1], half: d.half + Math.max(wide(A, S[i]), wide(B, total - S[i])), k: k[i] });
  }
  rank.set(r, ROUTES.length);
  ROUTES.push(r);
  byId.set(r.id, r);
  link(r);
  return r;
}

// ---------------------------------------------------------------- recherche de la route la plus proche
const CELL = 32;
/** Huit tronçons à la suite, dans un cercle : s'il est trop loin, on ne les regarde pas un par un. */
interface Bunch {
  r: Route;
  i0: number;
  i1: number;
  x: number;
  z: number;
  /** Rayon du cercle, chaussée comprise ; altitudes extrêmes. */
  rad: number;
  lo: number;
  hi: number;
}
const cells = new Map<number, Bunch[]>();
const key = (i: number, j: number): number => i * 4096 + j;
function link(r: Route): void {
  for (let i0 = 0; i0 < r.pts.length - 1; i0 += 8) {
    const i1 = Math.min(i0 + 8, r.pts.length - 1);
    const p = r.pts.slice(i0, i1 + 1);
    const x = (Math.min(...p.map((q) => q.x)) + Math.max(...p.map((q) => q.x))) / 2;
    const z = (Math.min(...p.map((q) => q.z)) + Math.max(...p.map((q) => q.z))) / 2;
    const tip = Math.max(...p.map((q) => q.half * Math.abs(q.bank)));
    const b: Bunch = { r, i0, i1, x, z, rad: Math.max(...p.map((q) => Math.hypot(q.x - x, q.z - z) + q.half)), lo: Math.min(...p.map((q) => q.y)) - tip - 5, hi: Math.max(...p.map((q) => q.y)) + tip + 5 }; // marge : quelques profils sont retouchés ensuite
    const seen = new Set<number>();
    for (let i = i0; i < i1; i++) {
      const [a, c] = [Math.floor(r.pts[i].x / CELL), Math.floor(r.pts[i].z / CELL)];
      for (let u = -2; u <= 2; u++) for (let w = -2; w <= 2; w++) seen.add(key(a + u, c + w));
    }
    for (const k of seen) {
      const c = cells.get(k);
      if (c) c.push(b);
      else cells.set(k, [b]);
    }
  }
}
export interface Near {
  r: Route;
  /** Rang du tronçon, abscisse, distance à l'axe, écart signé vers la droite, altitude de la chaussée (dévers compris), demi-largeur ici. */
  i: number;
  s: number;
  d: number;
  o: number;
  y: number;
  half: number;
}
const hit = { t: 0, d: 0, o: 0, y: 0 };
/** Position d'un point par rapport à un tronçon. */
function project(x: number, z: number, a: RoutePoint, b: RoutePoint): typeof hit {
  const [ux, uz] = [b.x - a.x, b.z - a.z];
  const t = clamp01(((x - a.x) * ux + (z - a.z) * uz) / (ux * ux + uz * uz || 1));
  const [dx, dz] = [x - a.x - ux * t, z - a.z - uz * t];
  hit.t = t;
  hit.d = Math.hypot(dx, dz);
  hit.o = dx * (a.rx + (b.rx - a.rx) * t) + dz * (a.rz + (b.rz - a.rz) * t);
  const half = a.half + (b.half - a.half) * t;
  hit.y = a.y + (b.y - a.y) * t + Math.max(-half, Math.min(half, hit.o)) * (a.bank + (b.bank - a.bank) * t);
  return hit;
}
/** Route la plus proche d'un point (à moins d'une soixantaine de mètres). */
export function roadAt(x: number, z: number): Near | null {
  const c = cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (!c) return null;
  let best = 1e9;
  let out: Near | null = null;
  for (const g of c) {
    if (Math.sqrt((x - g.x) ** 2 + (z - g.z) ** 2) - g.rad >= best) continue;
    const { r } = g;
    for (let i = g.i0; i < g.i1; i++) {
      const [a, b] = [r.pts[i], r.pts[i + 1]];
      const q = project(x, z, a, b);
      const half = a.half + (b.half - a.half) * q.t;
      if (q.d - half >= best) continue;
      best = q.d - half;
      if (!out) out = { r, i, s: 0, d: 0, o: 0, y: 0, half: 0 };
      out.r = r;
      out.i = i;
      out.s = a.s + (b.s - a.s) * q.t;
      out.d = q.d;
      out.o = q.o;
      out.y = q.y;
      out.half = half;
    }
  }
  return out;
}

/** Bas-côté presque plat, puis raccord au terrain ; talus de déblai et de remblai les plus raides. */
const VERGE = 4;
const BLEND = 24;
const legs: { key: number; d: number; y: number }[] = [];
const rank = new Map<Route, number>();
/** Entaille ou remblaie le terrain le long des routes. */
function carve(x: number, z: number, h: number): number {
  const c = cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (!c) return h;
  legs.length = 0;
  let [lo, hi] = [-1e9, 1e9];
  for (const g of c) {
    const { r } = g;
    const far = Math.sqrt((x - g.x) ** 2 + (z - g.z) ** 2) - g.rad;
    if (far >= BLEND) {
      // trop loin pour toucher la route : ces tronçons ne comptent que s'ils peuvent encore borner la pente du terrain
      const t = far - VERGE;
      const w = 0.02 * Math.max(0, t - 34) ** 2;
      if (g.lo - 0.1 + 0.85 * t + w >= hi && g.hi - 0.1 - 0.62 * t - w <= lo) continue;
    }
    for (let i = g.i0; i < g.i1; i++) {
      const [a, b] = [r.pts[i], r.pts[i + 1]];
      const q = project(x, z, a, b);
      const half = a.half + (b.half - a.half) * q.t;
      const e = q.d - half;
      if (e < BLEND) {
        // un seul point par tronçon de 40 m : les deux bras d'une épingle comptent chacun
        const k = rank.get(r)! * 4096 + (i >> 3);
        const l = legs.find((o) => o.key === k);
        if (!l) legs.push({ key: k, d: e, y: q.y });
        else if (e < l.d) (l.d = e), (l.y = q.y);
      }
      const t = Math.max(0, e - VERGE);
      const w = 0.02 * Math.max(0, t - 34) ** 2; // loin de la route, le terrain reprend ses droits
      hi = Math.min(hi, q.y - 0.1 + 0.85 * t + w);
      lo = Math.max(lo, q.y - 0.1 - 0.62 * t - w);
    }
  }
  if (legs.length) {
    let [sum, y, cover] = [0, 0, 0];
    for (const l of legs) {
      const w = 1 - smooth(VERGE, BLEND, l.d);
      const q = w * w + 1e-6;
      sum += q;
      y += q * l.y;
      cover = Math.max(cover, w);
    }
    h = lerp(h, y / sum - 0.1, cover);
    if (cover === 1) return h; // sur la route et son bas-côté
  }
  return lo > hi ? (lo + hi) / 2 : Math.min(Math.max(h, lo), hi);
}

// ---------------------------------------------------------------------------------------------------- le réseau
/** Route des collines : lacets du chemin jusqu'à l'observatoire. */
export const HILL_ROAD = lay({
  id: 'colline', name: 'Route des Collines', kind: 'route', half: 5.2, v: 14, slope: 0.09, y0: lift(-30, -1182) + 0.02,
  keys: [[-30, -1182], [-30, -1262], [18, -1322], [110, -1342], [196, -1378], [206, -1446], [128, -1492], [30, -1498], [-62, -1522], [-116, -1588], [-86, -1662], [2, -1690], [104, -1692], [196, -1722], [252, -1790], [312, -1838], [392, -1842], [452, -1800]],
});
{
  // arrivée à plat sur le parking de l'observatoire
  const p = HILL_ROAD.pts;
  const y = p[p.length - 9].y;
  for (let i = p.length - 9; i < p.length; i++) (p[i].y = y), (p[i].bank *= Math.max(0, (p.length - 5 - i) / 4));
}
export const HILL_TOP = HILL_ROAD.pts[HILL_ROAD.pts.length - 1];
/** Parking de l'observatoire, au bout de la route. */
export const LOT = { x0: 442, x1: 524, z0: -1838, z1: -1796 };

/** Terrain sans routes, avec la terrasse de l'observatoire : devant, le versant s'ouvre sur la ville ; derrière, il se relève en pente douce. */
function land(x: number, z: number): number {
  let h = wild(x, z);
  if (z > HILLS_Z || Math.abs(x - 480) > 320 || Math.abs(z + 1794) > 640) return h;
  const base = hillLift(x, z);
  const dz = z + 1764;
  const open = (1 - smooth(130, 300, Math.abs(x - 470))) * smooth(-2010, -1850, z);
  const cap = HILL_TOP.y - 1.5 - (dz > 0 ? 0.27 : 0.6) * dz;
  const cutOpen = (v: number): number => (v > cap ? lerp(v, Math.max(cap, base + 0.35 * (v - base)), open) : v);
  if (dz <= 0) h = cutOpen(h);
  h = lerp(HILL_TOP.y, h, smooth(64, 118, Math.hypot(x - 480, z + 1794)));
  return dz > 0 ? cutOpen(h) : h;
}
nude = land;

lay({ id: 'lac', name: 'Tour du Lac', kind: 'route', half: 4.6, v: 16, closed: true, slope: 0.07, keys: ring(LAKE.x, LAKE.z, 1.3 * LAKE.rx, 1.34 * LAKE.rz, 14) });
lay({
  id: 'col', name: 'Route du Col', kind: 'route', half: 4.8, v: 15, slope: 0.095, from: 'colline', to: 'lac',
  keys: [[372, -1842], [356, -1905], [420, -1985], [540, -2012], [668, -2040], [742, -2118], [700, -2206], [586, -2222], [506, -2284], [548, -2368], [676, -2380], [796, -2420], [838, -2510], [764, -2580], [640, -2570], [560, -2612], [598, -2684], [716, -2690], [800, -2740], [778, -2826], [690, -2860], [600, -2900]],
});
lay({
  id: 'corniche', name: 'Route de la Corniche', kind: 'route', half: 4.8, v: 17, slope: 0.085, from: 'lac', y1: lift(-548, -1184) + 0.02,
  keys: [[-60, -2850], [-110, -2770], [-90, -2680], [-150, -2600], [-240, -2580], [-330, -2610], [-420, -2590], [-500, -2560], ...coast(-2480, -1330, 92, 40), [-552, -1250], [-548, -1184]],
});
lay({
  id: 'cretes', name: 'Route des Crêtes', kind: 'route', half: 4.8, v: 17, slope: 0.085, from: 'col', y1: lift(1650, -1184) + 0.02,
  keys: [[806, -2760], [890, -2768], [980, -2712], [1070, -2690], [1160, -2738], [1236, -2806], [1306, -2752], [1330, -2670], [1420, -2620], [1490, -2540], [1600, -2470], [1680, -2370], [1694, -2230], [1690, -2090], [1752, -1980], [1728, -1860], [1618, -1790], [1590, -1670], [1682, -1570], [1730, -1450], [1662, -1340], [1650, -1260], [1650, -1184]],
});
lay({ id: 'lavoir', name: 'Rue du Lavoir', kind: 'route', half: 3.6, v: 9, slope: 0.08, from: 'cretes', to: 'cretes', keys: [[1690, -2345], [1770, -2352], [1826, -2290], [1838, -2205], [1790, -2125], [1690, -2118]] });
lay({ id: 'vergers', name: 'Rue des Vergers', kind: 'route', half: 3.6, v: 9, slope: 0.08, from: 'cretes', to: 'cretes', keys: [[1690, -2300], [1612, -2318], [1556, -2262], [1548, -2180], [1596, -2112], [1690, -2150]] });
lay({
  id: 'rapide', name: 'Voie Rapide de l’Est', kind: 'rapide', half: 8.4, v: 34, slope: 0.06, y0: 0.03, to: 'cretes',
  keys: [[1278, -210], [1420, -211], [1640, -214], [1900, -196], [2120, -186], [2330, -236], [2490, -380], [2560, -590], [2540, -820], [2470, -1040], [2450, -1270], [2520, -1500], [2500, -1730], [2360, -1910], [2160, -2000], [1960, -2020], [1720, -2010]],
});
lay({
  id: 'sud', name: 'Route des Moulins', kind: 'route', half: 4.8, v: 21, slope: 0.075, from: 'rapide', y1: lift(-302, 604) + 0.02,
  keys: [[2330, -236], [2392, -60], [2470, 130], [2486, 340], [2420, 540], [2436, 740], [2350, 930], [2170, 1040], [1960, 1030], [1770, 1110], [1560, 1100], [1380, 1190], [1180, 1170], [1010, 1260], [820, 1240], [640, 1330], [440, 1290], [290, 1200], [110, 1240], [-60, 1190], [-210, 1230], [-370, 1160], [-450, 1010], [-440, 860], [-500, 730], [-430, 625], [-302, 604]],
});
lay({ id: 'moulins', name: 'Chemin du Moulin', kind: 'route', half: 4.2, v: 14, slope: 0.08, y0: lift(390, 962) + 0.02, to: 'sud', keys: [[390, 962], [398, 1030], [360, 1120], [380, 1200], [386, 1290]] });
lay({
  id: 'circuit', name: 'Circuit du Grand Virage', kind: 'piste', half: 6.4, v: 40, closed: true, slope: 0.06,
  keys: [[1560, 886], [1760, 906], [1960, 896], [2130, 872], [2226, 780], [2190, 668], [2070, 632], [1960, 684], [1850, 672], [1812, 584], [1900, 506], [2050, 498], [2168, 432], [2134, 336], [1990, 322], [1846, 384], [1716, 398], [1626, 338], [1520, 372], [1500, 480], [1590, 566], [1616, 656], [1520, 716], [1470, 806]],
});
lay({ id: 'stands', name: 'Accès du Circuit', kind: 'route', half: 4.2, v: 14, slope: 0.07, y0: lift(1202, 604) + 0.02, to: 'circuit', keys: [[1202, 604], [1290, 604], [1370, 650], [1410, 740], [1480, 800]] });
lay({ id: 'vol', name: 'Aérodrome', kind: 'vol', half: 19, v: 70, slope: 0.02, y0: 0.05, y1: 0.05, keys: [[1420, 40], [1860, 40], [2290, 40]] });
lay({ id: 'aero', name: 'Route de l’Aérodrome', kind: 'route', half: 4.2, v: 14, slope: 0.05, from: 'rapide', to: 'vol', keys: [[1520, -212], [1522, -120], [1500, -40], [1500, 40]] });
lay({ id: 'est', name: 'Traverse de l’Est', kind: 'route', half: 4.4, v: 15, slope: 0.08, y0: lift(2332, -740) + 0.02, to: 'rapide', keys: [[2332, -740], [2400, -742], [2470, -770], [2546, -760]] });
lay({
  id: 'piste', name: 'Piste des Ravins', kind: 'terre', half: 3.7, v: 13, slope: 0.12, from: 'cretes', to: 'cretes',
  keys: [[1030, -2700], [1000, -2640], [1040, -2570], [1130, -2540], [1120, -2450], [1010, -2400], [950, -2300], [1020, -2210], [1140, -2190], [1220, -2100], [1180, -1990], [1080, -1930], [1090, -1820], [1200, -1770], [1320, -1810], [1420, -1740], [1500, -1650], [1600, -1690]],
});
lay({ id: 'phare', name: 'Chemin du Phare', kind: 'route', half: 3.4, v: 10, slope: 0.09, from: 'corniche', keys: [[-700, -2060], [-742, -2050], [-768, -2064]] });

/** Points de passage d'une boucle autour d'un centre. */
function ring(x: number, z: number, rx: number, rz: number, n: number): Key[] {
  return Array.from({ length: n }, (_, i): Key => {
    const a = (i / n) * 2 * Math.PI;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    // le long de la rive réelle, qui n'est pas une ellipse
    let k = 1;
    for (let q = 0; q < 12; q++) k *= 1 + 0.6 * (1.3 - lakeAt(x + rx * k * c, z + rz * k * s)) * 0.8;
    return [x + rx * k * c, z + rz * k * s];
  });
}
/** Points de passage le long de la côte, à `inland` mètres du bord. */
function coast(z0: number, z1: number, step: number, inland: number): Key[] {
  const n = Math.round(Math.abs(z1 - z0) / step);
  return Array.from({ length: n + 1 }, (_, i): Key => {
    const z = z0 + ((z1 - z0) * i) / n;
    return [-575 - cape(z) + inland, z];
  });
}

/** Le point est-il dans la partie dessinée par tuiles (hors de la ville, des banlieues et de la plaine) ? */
export function inCountry(x: number, z: number): boolean {
  if (z < HILLS_Z) return true;
  if (z < LAND.z0) return x >= LAND.ce;
  if (z < LAND.z1) return x >= LAND.cp;
  return x >= LAND.cx || z >= LAND.cs || (x <= LAND.cw && z >= LAND.czw && x > LAND.xq);
}

/** Altitude du sol nu (sans trottoirs ni ponts), dans le plan. */
export function groundHeight(x: number, z: number): number {
  if (z < HILLS_Z) return carve(x, z, land(x, z));
  // plage à l'ouest de la ville ; quai vertical au port
  if (x < -575) {
    if (z < -236) return beach(z, -575 - x);
    if (x < -600) return -7;
    if (z < LAND.z1) return 0;
  }
  if (Math.abs(x - RIVER.x) < RIVER.top && z < RIVER.z1) return riverHeight(x, z);
  return inCountry(x, z) ? carve(x, z, lift(x, z)) : lift(x, z);
}
function riverHeight(x: number, z: number): number {
  const a = Math.abs(x - RIVER.x);
  const side = 1 - clamp01((a - RIVER.bottom) / (RIVER.top - RIVER.bottom));
  // rampes d'accès aux deux bouts
  const south = 1 - smooth(RIVER.z1 - RIVER.ramp, RIVER.z1, z);
  const north = clamp01((z - RIVER.z0) / 40);
  // petit canal d'étiage au milieu, en pente douce : on peut le traverser en dérive
  const flat = smooth(RIVER.z1 - RIVER.ramp, RIVER.z1 - RIVER.ramp - 24, z) * smooth(RIVER.z0 + 40, RIVER.z0 + 62, z);
  return -RIVER.depth * Math.min(side, south, north) - 0.24 * (1 - clamp01((a - 1.2) / 1.6)) * flat;
}
