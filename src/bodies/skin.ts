import * as THREE from 'three';
import { mix, type Grid, type Vtx } from './surface';

/** Surface d'où vient un triangle : caisse basse, dessus (capot, malle), vitrage, pavillon. */
export type Surf = 0 | 1 | 2 | 3;

export interface Tri {
  a: number;
  b: number;
  c: number;
  s: Surf;
  part: string;
  mat: string;
}

export type Field = (v: Vtx) => number;

/** Distance signée à un polygone (négative dedans). Points dans l'ordre, sens quelconque. */
export function polygon(pts: readonly (readonly [number, number])[], round = 0): (x: number, y: number) => number {
  const p = round > 0 ? shrink(pts, round) : pts.map((q) => [...q] as [number, number]);
  const n = p.length;
  return (x, y) => {
    let d = Infinity;
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [ax, ay] = p[i];
      const [bx, by] = p[j];
      const ex = bx - ax;
      const ey = by - ay;
      const wx = x - ax;
      const wy = y - ay;
      const t = Math.min(1, Math.max(0, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1)));
      const dx = wx - ex * t;
      const dy = wy - ey * t;
      d = Math.min(d, dx * dx + dy * dy);
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return (inside ? -1 : 1) * Math.sqrt(d) - round;
  };
}

/** Rentre chaque côté d'un polygone de `r` : après arrondi, il retrouve sa taille. */
function shrink(pts: readonly (readonly [number, number])[], r: number): [number, number][] {
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) area += pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1];
  const s = Math.sign(area) || 1;
  const line = (i: number): { x: number; y: number; dx: number; dy: number } => {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % n];
    const l = Math.hypot(bx - ax, by - ay) || 1;
    const dx = (bx - ax) / l;
    const dy = (by - ay) / l;
    return { x: ax - dy * r * s, y: ay + dx * r * s, dx, dy };
  };
  return pts.map((q, i) => {
    const a = line((i + n - 1) % n);
    const b = line(i);
    const det = a.dx * b.dy - a.dy * b.dx;
    if (Math.abs(det) < 1e-6) return [b.x, b.y];
    const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / det;
    void q;
    return [a.x + a.dx * t, a.y + a.dy * t];
  });
}

/** Maximum adouci : intersection de deux régions, coin arrondi de rayon k. */
export const smax = (k: number, ...f: number[]): number => {
  let m = f[0];
  for (let i = 1; i < f.length; i++) {
    const a = m;
    const b = f[i];
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    m = Math.max(a, b) + h * h * k * 0.25;
  }
  return m;
};

/** Distance signée à une droite (positive à gauche du sens a → b). */
export const side = (ax: number, ay: number, bx: number, by: number): ((x: number, y: number) => number) => {
  const l = Math.hypot(bx - ax, by - ay) || 1;
  const nx = -(by - ay) / l;
  const ny = (bx - ax) / l;
  return (x, y) => (x - ax) * nx + (y - ay) * ny;
};

/**
 * Peau d'une demi-carrosserie. Les ouvertures, joints, vitres et optiques y sont découpés le long de courbes exactes : un triangle à cheval sur une
 * courbe est coupé en deux, si bien que les bords sont nets quelle que soit la finesse du maillage.
 */
export class Skin {
  readonly v: Vtx[] = [];
  t: Tri[] = [];

  add(g: Grid, s: Surf, part = 'caisse', mat = 'paint'): void {
    const o = this.v.length;
    this.v.push(...g.p);
    for (let j = 0; j < g.rows - 1; j++)
      for (let i = 0; i < g.cols - 1; i++) {
        const a = o + j * g.cols + i;
        const b = a + 1;
        const c = a + g.cols;
        const d = c + 1;
        // diagonale la plus courte : pas de facettes étirées dans les coins
        const P = this.v;
        const ad = (P[a].x - P[d].x) ** 2 + (P[a].y - P[d].y) ** 2 + (P[a].z - P[d].z) ** 2;
        const bc = (P[b].x - P[c].x) ** 2 + (P[b].y - P[c].y) ** 2 + (P[b].z - P[c].z) ** 2;
        const push = (x: number, y: number, z: number): void => {
          const [p, q, r] = [P[x], P[y], P[z]];
          const ux = q.x - p.x;
          const uy = q.y - p.y;
          const uz = q.z - p.z;
          const vx = r.x - p.x;
          const vy = r.y - p.y;
          const vz = r.z - p.z;
          if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-9) this.t.push({ a: x, b: y, c: z, s, part, mat });
        };
        if (ad < bc) {
          push(a, c, d);
          push(a, d, b);
        } else {
          push(a, c, b);
          push(b, c, d);
        }
      }
  }

  /** Affine le maillage le long d'une courbe : toute arête plus longue que `size` et proche du bord est coupée en deux. */
  refine(f: Field, size: number, where: (t: Tri) => boolean, passes = 3): void {
    const { v } = this;
    for (let k = 0; k < passes; k++) {
      const val = new Map<number, number>();
      const F = (i: number): number => {
        let q = val.get(i);
        if (q === undefined) val.set(i, (q = f(v[i])));
        return q;
      };
      const mid = new Map<number, number>();
      const N = 4194304;
      // l'arête est coupée dès qu'un des deux triangles qui la partagent est concerné : aucun trou au raccord
      const cutEdge = (i: number, j: number): boolean => {
        const l = Math.hypot(v[i].x - v[j].x, v[i].y - v[j].y, v[i].z - v[j].z);
        return l > size && Math.min(Math.abs(F(i)), Math.abs(F(j))) < 0.8 * l;
      };
      const marked = new Set<number>();
      const key = (i: number, j: number): number => (i < j ? i * N + j : j * N + i);
      for (const t of this.t) {
        if (!where(t)) continue;
        for (const [i, j] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]] as const) if (cutEdge(i, j)) marked.add(key(i, j));
      }
      if (!marked.size) return;
      const half = (i: number, j: number): number => {
        const q = key(i, j);
        if (!marked.has(q)) return -1;
        let m = mid.get(q);
        if (m === undefined) {
          m = v.length;
          v.push(mix(v[i], v[j], 0.5));
          mid.set(q, m);
        }
        return m;
      };
      const out: Tri[] = [];
      for (const t of this.t) {
        const ab = half(t.a, t.b);
        const bc = half(t.b, t.c);
        const ca = half(t.c, t.a);
        const n = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 1 : 0) + (ca >= 0 ? 1 : 0);
        const T = (a: number, b: number, c: number): void => void out.push({ ...t, a, b, c });
        if (n === 0) out.push(t);
        else if (n === 3) {
          T(t.a, ab, ca);
          T(ab, t.b, bc);
          T(ca, bc, t.c);
          T(ab, bc, ca);
        } else {
          // on tourne le triangle pour se ramener à deux cas
          let [a, b, c, p, q, r] = [t.a, t.b, t.c, ab, bc, ca];
          if (n === 1) {
            while (p < 0) [a, b, c, p, q, r] = [b, c, a, q, r, p];
            T(a, p, c);
            T(p, b, c);
          } else {
            while (r >= 0) [a, b, c, p, q, r] = [b, c, a, q, r, p];
            T(p, b, q);
            T(a, p, q);
            T(a, q, c);
          }
        }
      }
      this.t = out;
    }
  }

  /** Coupe la peau le long de f = 0 et applique `inside` aux triangles où f < 0 (et `outside` aux autres). */
  cut(f: Field, where: (t: Tri) => boolean, inside: (t: Tri) => void, outside?: (t: Tri) => void): void {
    const { v } = this;
    const val = new Map<number, number>();
    const F = (i: number): number => {
      let q = val.get(i);
      if (q === undefined) {
        q = f(v[i]);
        if (Math.abs(q) < 1e-6) q = 1e-6;
        val.set(i, q);
      }
      return q;
    };
    const N = 4194304;
    const mid = new Map<number, number>();
    const cross = (i: number, j: number): number => {
      const k = i < j ? i * N + j : j * N + i;
      let m = mid.get(k);
      if (m === undefined) {
        const [p, q] = i < j ? [i, j] : [j, i];
        m = v.length;
        v.push(mix(v[p], v[q], F(p) / (F(p) - F(q))));
        val.set(m, 0);
        mid.set(k, m);
      }
      return m;
    };
    const out: Tri[] = [];
    const put = (t: Tri, a: number, b: number, c: number, neg: boolean): void => {
      const n = { ...t, a, b, c };
      if (neg) inside(n);
      else outside?.(n);
      out.push(n);
    };
    for (const t of this.t) {
      if (!where(t)) {
        out.push(t);
        continue;
      }
      const s = [F(t.a) < 0, F(t.b) < 0, F(t.c) < 0];
      const n = s.filter(Boolean).length;
      if (n === 0 || n === 3) {
        if (n) inside(t);
        else outside?.(t);
        out.push(t);
        continue;
      }
      // sommet isolé en premier
      let [a, b, c] = [t.a, t.b, t.c];
      const lone = n === 1;
      while (F(a) < 0 !== lone || F(b) < 0 === lone) [a, b, c] = [b, c, a];
      const p = cross(a, b);
      const q = cross(a, c);
      put(t, a, p, q, lone);
      put(t, p, b, c, !lone);
      put(t, p, c, q, !lone);
    }
    this.t = out;
  }

  /** Arêtes de bord d'une région : celles qu'un seul de ses triangles possède. */
  border(where: (t: Tri) => boolean): [number, number][] {
    const N = 4194304;
    const m = new Map<number, [number, number] | null>();
    for (const t of this.t) {
      if (!where(t)) continue;
      for (const [i, j] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]] as const) {
        const k = i < j ? i * N + j : j * N + i;
        m.set(k, m.has(k) ? null : [i, j]);
      }
    }
    return [...m.values()].filter((e): e is [number, number] => !!e);
  }
}

/** Assemble des triangles en géométrie indexée ; `flip` : autre côté de la voiture (symétrie par rapport au plan médian). */
export class Builder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, w = 0): number {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, w);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** Quadrilatère à deux faces de normale commune. */
  quad(p: readonly THREE.Vector3[], n?: THREE.Vector3): void {
    const N = n ?? new THREE.Vector3().subVectors(p[1], p[0]).cross(new THREE.Vector3().subVectors(p[2], p[0])).normalize();
    const k = p.map((q, i) => this.vert(q.x, q.y, q.z, N.x, N.y, N.z, i === 1 || i === 2 ? 1 : 0, i > 1 ? 1 : 0));
    // sens des triangles accordé à la normale demandée : une matière à deux faces s'éclaire selon ce sens
    const g = new THREE.Vector3().subVectors(p[2], p[0]).cross(new THREE.Vector3().subVectors(p[3], p[1]));
    if (n && g.dot(n) < 0) {
      this.tri(k[0], k[2], k[1]);
      this.tri(k[0], k[3], k[2]);
      return;
    }
    this.tri(k[0], k[1], k[2]);
    this.tri(k[0], k[2], k[3]);
  }

  add(g: THREE.BufferGeometry): void {
    const o = this.pos.length / 3;
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) this.vert(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), u?.getX(i) ?? 0, u?.getY(i) ?? 0);
    const ix = g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, i) => i);
    for (const i of ix) this.idx.push(o + i);
  }

  mirror(): Builder {
    const b = new Builder();
    for (let i = 0; i < this.pos.length; i += 3) {
      b.pos.push(this.pos[i], this.pos[i + 1], -this.pos[i + 2]);
      b.nor.push(this.nor[i], this.nor[i + 1], -this.nor[i + 2]);
    }
    b.uv.push(...this.uv);
    for (let i = 0; i < this.idx.length; i += 3) b.idx.push(this.idx[i], this.idx[i + 2], this.idx[i + 1]);
    return b;
  }

  get empty(): boolean {
    return this.idx.length === 0;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setIndex(this.idx);
    return g;
  }
}
