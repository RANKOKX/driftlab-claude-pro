/**
 * Réseau des voies de circulation, dans les coordonnées du monde : chaque rue, l'autoroute et les routes de campagne deviennent des voies orientées,
 * reliées aux carrefours par des trajectoires de traversée. Les conducteurs (`traffic.ts`) suivent ces lignes, courbes comprises.
 */
import { ROUTES, along, route, type Route } from './country';
import { lift } from './relief';
import { ENDS, JUNCTIONS, PAINT, ROADS, type Road } from './roads';
import { EW, FREEWAY } from './site';
import { bend } from './warp';

/** Une voie : ligne orientée, point par point (position, abscisse, dévers, vitesse permise par la courbe). */
export interface Lane {
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  s: Float32Array;
  bank: Float32Array;
  v: Float32Array;
  L: number;
  next: Lane[];
  /** Carrefour au bout de la voie (absent pour une traversée). */
  node: Cross | null;
  /** Traversée : carrefour franchi, sinon null. */
  via: Cross | null;
  /** Traversées de ce carrefour qu'on ne peut emprunter en même temps que celle-ci. */
  clash: Set<Lane>;
  /** 0 tout droit, 1 à gauche, −1 à droite. */
  turn: number;
  /** Pour les feux : 0 nord-sud, 1 est-ouest. */
  axis: number;
  /** Voitures voulues par mètre. */
  rate: number;
}
export interface Cross {
  x: number;
  z: number;
  /** Feux tricolores : rangs des deux rues. */
  lights: { i: number; j: number } | null;
}

/** Bout de voie qui arrive à un carrefour ou en part. */
interface Stub {
  lane: Lane;
  /** Rang depuis l'axe (0 : à gauche), nombre de voies de ce sens. */
  k: number;
  of: number;
  /** Direction de marche (dans le plan), et point de passage. */
  dx: number;
  dz: number;
  px: number;
  pz: number;
}
type P3 = [number, number, number, number]; // x, y, z du monde, dévers

/** Fabrique une voie à partir de ses points ; `vmax` : limite, réduite dans les courbes, avec le freinage nécessaire en amont. */
function lane(p: P3[], vmax: number, axis: number, rate: number, straight = false): Lane {
  const n = p.length;
  const a = (): Float32Array => new Float32Array(n);
  const q: Lane = { n, x: a(), y: a(), z: a(), s: a(), bank: a(), v: a(), L: 0, next: [], node: null, via: null, clash: new Set(), turn: 0, axis, rate };
  p.forEach(([x, y, z, b], i) => {
    (q.x[i] = x), (q.y[i] = y), (q.z[i] = z), (q.bank[i] = b);
    if (i) q.s[i] = q.s[i - 1] + Math.hypot(x - p[i - 1][0], z - p[i - 1][2]);
  });
  q.L = q.s[n - 1];
  for (let i = 0; i < n; i++) {
    const [u, w] = [Math.max(0, i - 2), Math.min(n - 1, i + 2)];
    let k = 0;
    if (w - u >= 2 && !straight) {
      const m = (u + w) >> 1;
      const t0 = Math.atan2(q.z[m] - q.z[u], q.x[m] - q.x[u]);
      const t1 = Math.atan2(q.z[w] - q.z[m], q.x[w] - q.x[m]);
      k = Math.abs(Math.atan2(Math.sin(t1 - t0), Math.cos(t1 - t0))) / Math.max(0.5, (q.s[w] - q.s[u]) / 2);
    }
    q.v[i] = Math.min(vmax, Math.sqrt(2.6 / Math.max(k, 1e-5)));
  }
  for (let i = n - 2; i >= 0; i--) q.v[i] = Math.min(q.v[i], Math.sqrt(q.v[i + 1] ** 2 + 2 * 1.9 * (q.s[i + 1] - q.s[i])));
  return q;
}

export const LANES: Lane[] = [];
const crossings: { c: Cross; into: Stub[]; out: Stub[] }[] = [];
const spot = (x: number, z: number, lights: Cross['lights'] = null): (typeof crossings)[number] => {
  const c = { c: { x, z, lights }, into: [], out: [] };
  crossings.push(c);
  return c;
};

// ---------------------------------------------------------------- rues de la ville et des banlieues
const nodes = JUNCTIONS.map((j) => ({ j, c: spot(j.x, j.z, j.i >= 0 && j.j >= 0 && j.j < EW.length ? { i: j.i, j: j.j } : null) }));
const byCell = new Map<string, typeof nodes>();
for (const n of nodes) {
  const k = `${Math.floor(n.j.x / 100)},${Math.floor(n.j.z / 100)}`;
  const l = byCell.get(k);
  if (l) l.push(n);
  else byCell.set(k, [n]);
}
/** Carrefour dont un bord passe par ce point du plan. */
function nodeAt(x: number, z: number): (typeof nodes)[number]['c'] | null {
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++)
      for (const { j, c } of byCell.get(`${Math.floor(x / 100) + a},${Math.floor(z / 100) + b}`) ?? []) if (Math.abs(x - j.x) <= j.hx + 1.2 && Math.abs(z - j.z) <= j.hz + 1.2) return c;
  return null;
}
/** Voies d'une rue dans un sens : distance à l'axe, vers la droite du conducteur. */
function offsets(r: Road): number[] {
  if (r.paint === PAINT.sens) return [-4, -0.45];
  if (r.paint === PAINT.ruelle) return [1.75];
  return r.w >= 20 ? [2, 5.7] : [r.w >= 16 ? 2.4 : 2.1];
}
/** Relie une voie posée dans le plan à ses deux carrefours. */
function hang(q: Lane, k: number, of: number, a: P3, b: P3, ca: (typeof crossings)[number] | null, cb: (typeof crossings)[number] | null, da: [number, number], db: [number, number]): void {
  LANES.push(q);
  if (ca) ca.out.push({ lane: q, k, of, dx: da[0], dz: da[1], px: a[0], pz: a[2] });
  if (cb) {
    cb.into.push({ lane: q, k, of, dx: db[0], dz: db[1], px: b[0], pz: b[2] });
    q.node = cb.c;
  }
}
/** Bouts de rue où commence une route de campagne. */
const doors: { x: number; z: number; c: (typeof crossings)[number] }[] = [];
const doorAt = (x: number, z: number): (typeof crossings)[number] | null => doors.find((d) => Math.hypot(d.x - x, d.z - z) < 9)?.c ?? null;
for (const e of [ENDS.est, ENDS.ouest, ENDS.moulins]) doors.push({ ...e, c: spot(e.x, e.z) });

/** Les voies s'arrêtent un peu avant le carrefour : on y tourne plus large. */
const TRIM = 4;
for (const r of ROADS) {
  const whole = Math.abs(r.b - r.a);
  if (whole < 14) continue;
  const sg = Math.sign(r.b - r.a);
  const [r0, r1, L] = [r.a + sg * TRIM, r.b - sg * TRIM, whole - 2 * TRIM];
  const P = (s: number, o: number): [number, number] => (r.axis === 'x' ? [r0 + (r1 - r0) * s, r.at + o] : [r.at + o, r0 + (r1 - r0) * s]);
  const [ea, eb]: [number, number][] = r.axis === 'x' ? [[r.a, r.at], [r.b, r.at]] : [[r.at, r.a], [r.at, r.b]];
  const [na, nb] = [nodeAt(...ea) ?? doorAt(...ea), nodeAt(...eb) ?? doorAt(...eb)];
  for (const way of r.paint === PAINT.sens ? [1] : [1, -1]) {
    const [ca, cb] = way > 0 ? [na, nb] : [nb, na];
    const dir = Math.sign(r.b - r.a) * way;
    const d: [number, number] = r.axis === 'x' ? [dir, 0] : [0, dir];
    const os = offsets(r);
    os.forEach((o, k) => {
      // à droite du sens de marche : (−dz, dx)
      const side = r.axis === 'x' ? d[0] * o : -d[1] * o;
      const n = Math.max(2, Math.ceil(L / 7));
      const p: P3[] = [];
      for (let i = 0; i <= n; i++) {
        const [x, z] = P(way > 0 ? i / n : 1 - i / n, side);
        const [X, Z] = bend(x, z);
        p.push([X, lift(x, z), Z, 0]);
      }
      const small = r.paint === PAINT.ruelle;
      const q = lane(p, small ? 9.5 : os.length > 1 ? 14.5 : 11.5, r.axis === 'x' ? 1 : 0, small ? 1 / 170 : os.length > 1 ? 1 / 62 : 1 / 78);
      const [fa, fb] = [P(way > 0 ? 0 : 1, side), P(way > 0 ? 1 : 0, side)];
      hang(q, k, os.length, [fa[0], 0, fa[1], 0], [fb[0], 0, fb[1], 0], ca, cb, d, d);
    });
  }
}

// ---------------------------------------------------------------- autoroute : trois voies par sens, prolongées par la voie rapide de l'est
const east = spot(FREEWAY.x1 + 158, FREEWAY.z);
for (const dir of [1, -1])
  [2.8, 6.4, 10].forEach((o, k) => {
    const p: P3[] = [];
    const [a, b] = [FREEWAY.x0 + 24, FREEWAY.x1 + 150];
    const n = Math.round((b - a) / 10);
    for (let i = 0; i <= n; i++) {
      const x = a + ((b - a) * (dir > 0 ? i : n - i)) / n;
      const z = FREEWAY.z + dir * o;
      const [X, Z] = bend(x, z);
      // la rampe de l'est descend au niveau de la plaine
      const t = Math.min(1, Math.max(0, (x - FREEWAY.x1) / 150));
      p.push([X, FREEWAY.y * (1 - t * t * (3 - 2 * t)), Z, 0]);
    }
    const q = lane(p, 27 - 0.5 * o, 1, 1 / 85);
    const end = (x: number): P3 => [x, 0, FREEWAY.z + dir * o, 0];
    if (dir > 0) hang(q, k, 3, end(a), end(b), null, east, [1, 0], [1, 0]);
    else hang(q, k, 3, end(b), end(a), east, null, [-1, 0], [-1, 0]);
  });

// ---------------------------------------------------------------- routes de campagne, coupées à chaque embranchement
const SKIP = new Set(['stands', 'phare', 'aero', 'vol', 'circuit', 'piste']);
const joints = new Map<string, { s: number; half: number; c: (typeof crossings)[number] }[]>();
for (const r of ROUTES) {
  if (SKIP.has(r.id)) continue;
  joints.set(r.id, r.joints.filter((j) => !SKIP.has(j.route)).map((j) => {
    const p = along(r, j.s);
    return { s: j.s, half: j.half, c: spot(p.x, p.z) };
  }).sort((a, b) => a.s - b.s));
}
const lanesOf = (r: Route): number[] => (r.kind === 'rapide' ? [2.2, 6] : [r.half * 0.5]);
for (const r of ROUTES) {
  const js = joints.get(r.id);
  if (!js) continue;
  /** Carrefour où aboutit un bout de la route : sur une autre route, à une rue de la ville, ou rien. */
  const end = (e: 'a' | 'b'): { c: (typeof crossings)[number] | null; trim: number } => {
    const on = r[e];
    if (on) {
      const j = joints.get(on.on)?.reduce((p, q) => (Math.abs(q.s - on.s) < Math.abs(p.s - on.s) ? q : p));
      return { c: j?.c ?? null, trim: route(on.on).half + 5 };
    }
    const p = r.pts[e === 'a' ? 0 : r.pts.length - 1];
    if (r.id === 'rapide' && e === 'a') return { c: east, trim: 6 };
    const n = nodeAt(p.x, p.z);
    if (n) return { c: n, trim: 9 };
    return { c: doorAt(p.x, p.z), trim: 5 };
  };
  const [A, B] = r.closed ? [null, null] : [end('a'), end('b')];
  // tronçons entre carrefours
  const cuts: { s0: number; s1: number; c0: (typeof crossings)[number] | null; c1: (typeof crossings)[number] | null }[] = [];
  if (r.closed) js.forEach((j, i) => {
    const q = js[(i + 1) % js.length];
    cuts.push({ s0: j.s + j.half + 6, s1: (i + 1 < js.length ? q.s : q.s + r.length) - q.half - 6, c0: j.c, c1: q.c });
  });
  else {
    let [s, c] = [A!.trim, A!.c];
    for (const j of js) {
      cuts.push({ s0: s, s1: j.s - j.half - 6, c0: c, c1: j.c });
      [s, c] = [j.s + j.half + 6, j.c];
    }
    cuts.push({ s0: s, s1: r.length - B!.trim, c0: c, c1: B!.c });
  }
  for (const { s0, s1, c0, c1 } of cuts) {
    if (s1 - s0 < 12) continue;
    for (const way of [1, -1])
      lanesOf(r).forEach((o, k, os) => {
        const n = Math.max(2, Math.ceil((s1 - s0) / 6));
        const p: P3[] = [];
        const ends: { px: number; pz: number; dx: number; dz: number }[] = [];
        for (let i = 0; i <= n; i++) {
          const q = along(r, way > 0 ? s0 + ((s1 - s0) * i) / n : s1 - ((s1 - s0) * i) / n);
          const [x, z] = [q.x + q.rx * o * way, q.z + q.rz * o * way];
          const [X, Z] = bend(x, z);
          p.push([X, q.y + way * o * q.bank, Z, way * q.bank]);
          if (i === 0 || i === n) ends.push({ px: x, pz: z, dx: q.rz * way, dz: -q.rx * way });
        }
        const [a, b] = ends;
        const q = lane(p, r.v * 0.95, 0, r.kind === 'rapide' ? 1 / 130 : 1 / 260);
        const [ca, cb] = way > 0 ? [c0, c1] : [c1, c0];
        hang(q, k, os.length, [a.px, 0, a.pz, 0], [b.px, 0, b.pz, 0], ca, cb, [a.dx, a.dz], [b.dx, b.dz]);
      });
  }
}

// ---------------------------------------------------------------- traversées des carrefours
for (const { c, into, out } of crossings) {
  const all: Lane[] = [];
  for (const a of into) {
    for (const b of out) {
      const cross = a.dx * b.dz - a.dz * b.dx; // positif : virage à droite (z vers le sud)
      const dot = a.dx * b.dx + a.dz * b.dz;
      if (dot < -0.72) continue; // demi-tour
      const turn = dot > 0.72 ? 0 : cross > 0 ? -1 : 1;
      if (turn === 0 && b.k !== Math.min(a.k, b.of - 1) && !(b.of > a.of && b.k === a.k)) continue;
      if (turn === -1 && (a.k !== a.of - 1 || b.k !== b.of - 1)) continue;
      if (turn === 1 && (a.k !== 0 || b.k !== 0)) continue;
      // courbe de Bézier : l'intersection des deux directions sert de point de contrôle
      const [ux, uz] = [b.px - a.px, b.pz - a.pz];
      const D = Math.hypot(ux, uz);
      const den = a.dx * b.dz - a.dz * b.dx;
      let t = Math.abs(den) > 0.05 ? (ux * b.dz - uz * b.dx) / den : D / 2;
      if (!(t > 0.05 * D) || t > 1.6 * D) t = D / 2;
      const [cx, cz] = [a.px + a.dx * t, a.pz + a.dz * t];
      const n = Math.max(4, Math.ceil(D / 2));
      const [ya, yb] = [a.lane.y[a.lane.n - 1], b.lane.y[0]];
      const [ba, bb] = [a.lane.bank[a.lane.n - 1], b.lane.bank[0]];
      const p: P3[] = [];
      for (let i = 0; i <= n; i++) {
        const f = i / n;
        const g = 1 - f;
        const [X, Z] = bend(g * g * a.px + 2 * g * f * cx + f * f * b.px, g * g * a.pz + 2 * g * f * cz + f * f * b.pz);
        p.push([X, ya + (yb - ya) * f, Z, ba + (bb - ba) * f]);
      }
      const q = lane(p, turn === 0 ? Math.min(a.lane.v[a.lane.n - 1], c === east.c ? 24 : 14.5) : turn < 0 ? 5.6 : 7.4, a.lane.axis, 0, turn === 0);
      q.via = c;
      q.turn = turn;
      q.next = [b.lane];
      a.lane.next.push(q);
      all.push(q);
      LANES.push(q);
    }
  }
  // deux traversées se gênent si leurs lignes passent à moins d'une largeur de voiture
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const [p, q] = [all[i], all[j]];
      if (p.x[0] === q.x[0] && p.z[0] === q.z[0]) continue; // même départ : on se suit
      let hit = false;
      for (let a = 0; a < p.n && !hit; a++) for (let b = 0; b < q.n && !hit; b++) hit = (p.x[a] - q.x[b]) ** 2 + (p.z[a] - q.z[b]) ** 2 < 7.6;
      if (hit) (p.clash.add(q), q.clash.add(p));
    }
}

// ---------------------------------------------------------------- on retire les impasses, de proche en proche ; le bout ouest de l'autoroute reste
{
  const portal = (q: Lane): boolean => !q.via && !q.node && q.n > 100;
  for (let again = true; again; ) {
    again = false;
    for (let k = LANES.length - 1; k >= 0; k--) {
      const q = LANES[k];
      q.next = q.next.filter((n) => n.rate >= 0);
      if (q.next.length || portal(q)) continue;
      q.rate = -1;
      LANES.splice(k, 1);
      again = true;
    }
  }
}

/** Position, altitude, cap et dévers sur une voie. */
export function onLane(q: Lane, s: number, hint: number, out: { x: number; y: number; z: number; yaw: number; bank: number }): number {
  let i = Math.min(q.n - 2, Math.max(0, hint));
  while (i > 0 && q.s[i] > s) i--;
  while (i < q.n - 2 && q.s[i + 1] < s) i++;
  const t = Math.min(1, Math.max(0, (s - q.s[i]) / Math.max(1e-6, q.s[i + 1] - q.s[i])));
  out.x = q.x[i] + (q.x[i + 1] - q.x[i]) * t;
  out.y = q.y[i] + (q.y[i + 1] - q.y[i]) * t;
  out.z = q.z[i] + (q.z[i + 1] - q.z[i]) * t;
  out.bank = q.bank[i] + (q.bank[i + 1] - q.bank[i]) * t;
  // cap lissé : moyenne des directions des tronçons voisins
  const dir = (k: number): [number, number] => {
    const l = Math.hypot(q.x[k + 1] - q.x[k], q.z[k + 1] - q.z[k]) || 1;
    return [(q.x[k + 1] - q.x[k]) / l, (q.z[k + 1] - q.z[k]) / l];
  };
  const [ax, az] = dir(i);
  const o = t < 0.5 ? Math.max(0, i - 1) : Math.min(q.n - 2, i + 1);
  const [bx, bz] = dir(o);
  const w = Math.abs(t - 0.5);
  out.yaw = Math.atan2(-(az * (1 - w) + bz * w), ax * (1 - w) + bx * w);
  return i;
}
/** Vitesse permise à cet endroit. */
export const paceAt = (q: Lane, i: number): number => q.v[Math.min(q.n - 1, i + 1)];

/** Points des voies rangés par cases : où faire apparaître une voiture. */
const GRID = 64;
const grid = new Map<number, { q: Lane; i: number }[]>();
const at = (a: number, b: number): number => a * 4096 + b;
for (const q of LANES) {
  if (q.via || q.rate <= 0) continue;
  for (let i = 1; i < q.n - 1; i++) {
    const k = at(Math.floor(q.x[i] / GRID), Math.floor(q.z[i] / GRID));
    const l = grid.get(k);
    if (l) l.push({ q, i });
    else grid.set(k, [{ q, i }]);
  }
}
/** Points de voie autour d'un endroit (cases entières). */
export function around(x: number, z: number, r: number, f: (q: Lane, i: number) => void): void {
  for (let a = Math.floor((x - r) / GRID); a <= Math.floor((x + r) / GRID); a++) for (let b = Math.floor((z - r) / GRID); b <= Math.floor((z + r) / GRID); b++) for (const { q, i } of grid.get(at(a, b)) ?? []) f(q, i);
}
