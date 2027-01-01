import * as THREE from 'three';

/*
 * Nombre de points de la carrosserie. Chaque point est recalculé quand la tôle se froisse, et chaque triangle est dessiné à chaque image : en qualité
 * moyenne et basse, ceux qui ne changent presque rien à la forme sont retirés. La tôle garde de quoi plier : aucune arête ne dépasse la longueur permise.
 */

/** Finesse de la prochaine voiture fabriquée : 0 légère (minimale, basse, mobile), 1 moyenne, 2 entière. */
export const MESH: { level: 0 | 1 | 2 } = { level: 2 };
/** Plus longue arête laissée à la tôle (m), et écart d'angle permis entre l'ancienne surface et la nouvelle (rad). */
export const LONG = [0.11, 0.09, 0.055] as const;
const TURN = [0.22, 0.18] as const;

/** Triangles déjà choisis, par pièce : changer de jantes ne fait pas recompter la carrosserie. */
const known = new Map<string, Uint32Array>();

/**
 * Retire les points superflus d'une pièce. Son contour ne bouge pas : les jours entre portière, aile et capot restent nets.
 * @param rough multiplie les tolérances : plus grand pour un siège que pour une aile. @param keep endroits où rien n'est retiré (trappes).
 * @param dark pièce noire ou sombre : son éclairage ne se voit pas, seule sa forme compte.
 */
export function thin(g: THREE.BufferGeometry, rough = 1, keep: readonly THREE.Vector3[] = [], dark = false, level = MESH.level): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (level === 2 || !p || p.count < 120) return g;
  let sum = 0;
  for (let i = 0; i < p.count; i++) sum += p.getX(i) * 1.7 + p.getY(i) * 3.1 + p.getZ(i) * ((i % 97) + 1);
  const key = `${level} ${rough} ${dark} ${p.count} ${g.index?.count ?? 0} ${sum.toFixed(4)}`;
  let tris = known.get(key);
  if (!tris) {
    tris = reduce(g, p, TURN[level] * rough, LONG[level] * rough, keep, dark);
    if (known.size > 500) known.clear();
    known.set(key, tris);
  }
  return pick(g, tris);
}

/** Géométrie réduite aux points que ces triangles utilisent. */
function pick(g: THREE.BufferGeometry, tris: Uint32Array): THREE.BufferGeometry {
  const slot = new Int32Array(g.getAttribute('position').count).fill(-1);
  const from: number[] = [];
  const index = new Uint32Array(tris.length);
  for (let i = 0; i < tris.length; i++) {
    const a = tris[i];
    if (slot[a] < 0) slot[a] = from.push(a) - 1;
    index[i] = slot[a];
  }
  const out = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes) as [string, THREE.BufferAttribute][]) {
    const s = a.itemSize;
    const d = new Float32Array(from.length * s);
    from.forEach((k, i) => {
      for (let c = 0; c < s; c++) d[i * s + c] = a.getComponent(k, c);
    });
    out.setAttribute(name, new THREE.BufferAttribute(d, s));
  }
  out.setIndex(new THREE.BufferAttribute(from.length > 65535 ? index : Uint16Array.from(index), 1));
  out.userData = g.userData;
  g.dispose();
  return out;
}

/** @returns les triangles gardés, écrits avec les points d'origine. */
function reduce(g: THREE.BufferGeometry, p: THREE.BufferAttribute, turn: number, long: number, keep: readonly THREE.Vector3[], dark: boolean): Uint32Array {
  const n = p.count;
  const P = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) (P[3 * i] = p.getX(i)), (P[3 * i + 1] = p.getY(i)), (P[3 * i + 2] = p.getZ(i));
  const N = dark ? undefined : (g.getAttribute('normal') as THREE.BufferAttribute | undefined);
  const U = dark ? undefined : (g.getAttribute('uv') as THREE.BufferAttribute | undefined);
  // `point` : même place ; `corner` : même place, même éclairage, même image. Un bord d'image sépare des coins posés au même point.
  const point = new Uint32Array(n);
  const corner = new Uint32Array(n);
  const places = new Map<string, number>();
  const corners = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const a = `${Math.round(P[3 * i] * 2e4)},${Math.round(P[3 * i + 1] * 2e4)},${Math.round(P[3 * i + 2] * 2e4)}`;
    const b = `${a};${N ? `${Math.round(N.getX(i) * 24)},${Math.round(N.getY(i) * 24)},${Math.round(N.getZ(i) * 24)}` : ''};${U ? `${Math.round(U.getX(i) * 400)},${Math.round(U.getY(i) * 400)}` : ''}`;
    if (!places.has(a)) places.set(a, i);
    if (!corners.has(b)) corners.set(b, i);
    point[i] = places.get(a)!;
    corner[i] = corners.get(b)!;
  }
  const ix = g.index?.array;
  const T: number[] = [];
  for (let k = 0, c = ix ? ix.length : n; k + 2 < c; k += 3) {
    const [a, b, d] = [0, 1, 2].map((h) => corner[ix ? ix[k + h] : k + h]);
    if (point[a] !== point[b] && point[b] !== point[d] && point[a] !== point[d]) T.push(a, b, d);
  }
  const m = T.length / 3;
  const live = new Uint8Array(m).fill(1);
  const face = new Float32Array(3 * m);
  const at: number[][] = Array.from({ length: n }, () => []);
  const normal = (a: number, b: number, c: number, out: Float32Array, o: number): number => {
    const [ax, ay, az] = [P[3 * a], P[3 * a + 1], P[3 * a + 2]];
    const [ux, uy, uz] = [P[3 * b] - ax, P[3 * b + 1] - ay, P[3 * b + 2] - az];
    const [vx, vy, vz] = [P[3 * c] - ax, P[3 * c + 1] - ay, P[3 * c + 2] - az];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(x, y, z);
    const k = l > 1e-12 ? 1 / l : 0;
    out[o] = x * k;
    out[o + 1] = y * k;
    out[o + 2] = z * k;
    return l / 2;
  };
  for (let t = 0; t < m; t++) {
    normal(T[3 * t], T[3 * t + 1], T[3 * t + 2], face, 3 * t);
    for (let h = 0; h < 3; h++) at[point[T[3 * t + h]]].push(t);
  }
  const gap = (a: number, b: number): number => Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
  const fixed = (a: number): boolean => keep.some((q) => Math.hypot(P[3 * a] - q.x, P[3 * a + 1] - q.y, P[3 * a + 2] - q.z) < 0.2);
  const least = Math.cos(turn);
  const soft = Math.cos(0.6 * turn);
  const tmp = new Float32Array(3);

  interface Link {
    n: number;
    /** Coin de ce point → coin du voisin, relevés dans les triangles qu'ils partagent. */
    pair: Map<number, number>;
    /** L'arête sépare deux éclairages (pli de la tôle) : un même coin aurait deux équivalents. */
    split: boolean;
  }
  /** Voisins d'un point. */
  const around = (u: number): Map<number, Link> => {
    const out = new Map<number, Link>();
    for (const t of at[u]) {
      const h = point[T[3 * t]] === u ? 0 : point[T[3 * t + 1]] === u ? 1 : 2;
      const own = T[3 * t + h];
      for (const s of [1, 2]) {
        const c = T[3 * t + ((h + s) % 3)];
        let l = out.get(point[c]);
        if (!l) out.set(point[c], (l = { n: 0, pair: new Map(), split: false }));
        l.n++;
        if ((l.pair.get(own) ?? c) !== c) l.split = true;
        l.pair.set(own, c);
      }
    }
    return out;
  };

  /** Retire le point `u` en le ramenant sur un voisin, si la surface n'y perd presque rien. */
  const drop = (u: number, touched: Uint8Array): boolean => {
    const ring = around(u);
    const rim: number[] = [];
    for (const [v, l] of ring) {
      if (l.n > 2) return false;
      if (l.n === 1) rim.push(v);
    }
    if (rim.length && rim.length !== 2) return false;
    if (rim.length) {
      // contour : seulement là où il est droit, à un millimètre près
      const [a, b] = rim;
      const L = gap(a, b);
      if (L < 1e-6) return false;
      const k = ((P[3 * u] - P[3 * a]) * (P[3 * b] - P[3 * a]) + (P[3 * u + 1] - P[3 * a + 1]) * (P[3 * b + 1] - P[3 * a + 1]) + (P[3 * u + 2] - P[3 * a + 2]) * (P[3 * b + 2] - P[3 * a + 2])) / (L * L);
      const off = Math.hypot(P[3 * u] - P[3 * a] - k * (P[3 * b] - P[3 * a]), P[3 * u + 1] - P[3 * a + 1] - k * (P[3 * b + 1] - P[3 * a + 1]), P[3 * u + 2] - P[3 * a + 2] - k * (P[3 * b + 2] - P[3 * a + 2]));
      if (k < 0.02 || k > 0.98 || off > 0.0012) return false;
    }
    const own = new Set(at[u].map((t) => (point[T[3 * t]] === u ? T[3 * t] : point[T[3 * t + 1]] === u ? T[3 * t + 1] : T[3 * t + 2])));
    let best = -1;
    let score = least;
    for (const v of rim.length ? rim : ring.keys()) {
      const l = ring.get(v)!;
      if (l.split || l.pair.size !== own.size) continue; // un de ses coins n'a pas un équivalent, et un seul, sur ce voisin
      if (N && [...l.pair].some(([a, b]) => N.getX(a) * N.getX(b) + N.getY(a) * N.getY(b) + N.getZ(a) * N.getZ(b) < soft)) continue; // un reflet y serait déformé
      let worst = 1;
      for (const t of at[u]) {
        const c = [T[3 * t], T[3 * t + 1], T[3 * t + 2]];
        if (c.some((q) => point[q] === v)) continue;
        const d = c.map((q) => (point[q] === u ? v : q));
        if (d.some((q) => q !== v && gap(q, v) > long)) {
          worst = -1;
          break;
        }
        const area = normal(d[0], d[1], d[2], tmp, 0);
        worst = Math.min(worst, area < 1e-7 ? -1 : tmp[0] * face[3 * t] + tmp[1] * face[3 * t + 1] + tmp[2] * face[3 * t + 2]);
        if (worst <= score) break;
      }
      if (worst <= score) continue;
      let common = 0;
      const seen = new Set<number>();
      for (const t of at[v]) for (let h = 0; h < 3; h++) seen.add(point[T[3 * t + h]]);
      for (const w of ring.keys()) if (w !== v && seen.has(w)) common++;
      if (common !== l.n) continue; // la surface se pincerait
      score = worst;
      best = v;
    }
    if (best < 0) return false;
    const { pair } = ring.get(best)!;
    for (const t of at[u]) {
      const h = [0, 1, 2].map((k) => T[3 * t + k]);
      if (h.some((q) => point[q] === best)) {
        live[t] = 0;
        for (const q of h) if (point[q] !== u) at[point[q]] = at[point[q]].filter((x) => x !== t);
        continue;
      }
      for (let k = 0; k < 3; k++) if (point[h[k]] === u) T[3 * t + k] = pair.get(h[k])!;
      at[best].push(t);
    }
    at[u] = [];
    for (const v of ring.keys()) touched[v] = 1;
    return true;
  };

  let todo = [...new Set(point)].filter((u) => at[u].length && !fixed(u));
  for (let pass = 0; pass < 4 && todo.length; pass++) {
    // le plus plat d'abord
    const flat = new Map<number, number>();
    for (const u of todo) {
      let [x, y, z] = [0, 0, 0];
      for (const t of at[u]) (x += face[3 * t]), (y += face[3 * t + 1]), (z += face[3 * t + 2]);
      const l = Math.hypot(x, y, z) || 1;
      let w = 1;
      for (const t of at[u]) w = Math.min(w, (x * face[3 * t] + y * face[3 * t + 1] + z * face[3 * t + 2]) / l);
      flat.set(u, w);
    }
    todo.sort((a, b) => flat.get(b)! - flat.get(a)!);
    const touched = new Uint8Array(n);
    let gone = 0;
    for (const u of todo) if (!touched[u] && flat.get(u)! > least - 0.05 && drop(u, touched)) gone++;
    todo = todo.filter((u) => at[u].length);
    if (gone < todo.length * 0.01) break;
  }
  const out: number[] = [];
  for (let t = 0; t < m; t++) if (live[t]) out.push(T[3 * t], T[3 * t + 1], T[3 * t + 2]);
  return Uint32Array.from(out);
}
