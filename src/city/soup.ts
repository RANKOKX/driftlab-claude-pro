import * as THREE from 'three';
import { lift } from './relief';
import { bend, bendNormal, bent, through, type Frame } from './warp';

type V3 = readonly [number, number, number];

/** Écart toléré (m) entre une face plane et la courbe qu'elle remplace : au-delà, la face est coupée. */
const SAG = 0.045;
/** En combien couper le segment p-q pour qu'il suive la courbure de la ville ? */
function pieces(p: V3, q: V3): number {
  const l = Math.hypot(q[0] - p[0], q[2] - p[2]);
  if (l < 7) return 1;
  const [mx, mz] = [(p[0] + q[0]) / 2, (p[2] + q[2]) / 2];
  if (!bent(mx, mz) && !bent(p[0], p[2]) && !bent(q[0], q[2])) return 1;
  let dev = 0;
  // au milieu, et aux quarts pour les longues faces qui ondulent
  for (const t of l > 60 ? [0.25, 0.5, 0.75] : [0.5]) {
    const [ax, az] = bend(p[0], p[2]);
    const [bx, bz] = bend(q[0], q[2]);
    const [cx, cz] = bend(p[0] + (q[0] - p[0]) * t, p[2] + (q[2] - p[2]) * t);
    dev = Math.max(dev, Math.hypot(cx - ax - (bx - ax) * t, cz - az - (bz - az) * t));
  }
  return Math.min(40, Math.max(l > 60 ? Math.ceil(l / 40) : 1, Math.ceil(Math.sqrt(dev / SAG))));
}
const mix3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Accumulateur de quadrilatères : tout un quartier finit en un seul maillage, donc un seul appel de dessin. */
export class Soup {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private extra: number[] = [];
  private uv: number[] = [];
  /** Altitude du sol sous chaque sommet : la crasse et la lueur des lampadaires montent depuis là. */
  private low: number[] = [];
  private idx: number[] = [];
  private n = 0;
  /** Valeurs recopiées sur chaque sommet ajouté. */
  readonly tint: [number, number, number] = [1, 1, 1];
  readonly data: number[];

  constructor(private readonly names: { extra: string; size: number; uv: string; low?: boolean }) {
    this.data = new Array<number>(names.size).fill(0);
  }

  get empty(): boolean {
    return this.n === 0;
  }

  color(hex: number, k = 1): this {
    // sRVB → linéaire, comme les autres matières
    const f = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * k;
    this.tint[0] = f(((hex >> 16) & 255) / 255);
    this.tint[1] = f(((hex >> 8) & 255) / 255);
    this.tint[2] = f((hex & 255) / 255);
    return this;
  }

  /** Repère de l'objet en cours, s'il est rigide ; sinon chaque sommet suit la courbure de la ville. */
  frame: Frame | null = null;

  /** Passe du plan au monde. */
  private at(p: V3): V3 {
    const [x, z] = this.frame ? through(this.frame, p[0], p[2]) : bend(p[0], p[2]);
    return [x, p[1], z];
  }

  /** Sommet donné dans le plan. */
  vertex(p: V3, n: V3, u: number, v: number): number {
    const f = this.frame;
    const q: V3 = f ? [n[0] * f.c - n[2] * f.s, n[1], n[0] * f.s + n[2] * f.c] : bendNormal(p[0], p[2], n);
    return this.raw(this.at(p), q, u, v, p);
  }

  private raw(p: V3, n: V3, u: number, v: number, plan: V3): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(this.tint[0], this.tint[1], this.tint[2]);
    for (let i = 0; i < this.names.size; i++) this.extra.push(this.data[i]);
    this.uv.push(u, v);
    if (this.names.low) this.low.push(lift(plan[0], plan[2]));
    return this.n++;
  }

  face(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** Quadrilatère dont les coordonnées de texture sont constantes (couche et largeur, pour les sols). */
  quadFlat(a: V3, b: V3, c: V3, d: V3, u: number, v: number): void {
    this.quad(a, b, c, d, u, v, u, v);
  }

  /** Quadrilatère a-b-c-d (sens direct vu de face), coordonnées de texture de a à c. Une longue face est coupée pour suivre la courbure. */
  quad(a: V3, b: V3, c: V3, d: V3, u0 = 0, v0 = 0, u1 = 1, v1 = 1): void {
    const [nu, nv] = this.frame ? [1, 1] : [Math.max(pieces(a, b), pieces(d, c)), Math.max(pieces(a, d), pieces(b, c))];
    if (nu === 1 && nv === 1) return this.flat(a, b, c, d, u0, v0, u1, v1);
    const at = (s: number, t: number): V3 => mix3(mix3(a, b, s), mix3(d, c, s), t);
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const [s0, s1, t0, t1] = [i / nu, (i + 1) / nu, j / nv, (j + 1) / nv];
        this.flat(at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1), u0 + (u1 - u0) * s0, v0 + (v1 - v0) * t0, u0 + (u1 - u0) * s1, v0 + (v1 - v0) * t1);
      }
  }

  private flat(a: V3, b: V3, c: V3, d: V3, u0: number, v0: number, u1: number, v1: number): void {
    const [A, B, C, D] = [this.at(a), this.at(b), this.at(c), this.at(d)];
    // les deux diagonales donnent la normale, même quand un bord est réduit à un point
    const n = cross(C[0] - A[0], C[1] - A[1], C[2] - A[2], D[0] - B[0], D[1] - B[1], D[2] - B[2]);
    const i = this.raw(A, n, u0, v0, a);
    this.raw(B, n, u1, v0, b);
    this.raw(C, n, u1, v1, c);
    this.raw(D, n, u0, v1, d);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  tri(a: V3, b: V3, c: V3, ta: [number, number] = [0, 0], tb: [number, number] = [1, 0], tc: [number, number] = [0.5, 1]): void {
    const n = this.frame ? 1 : Math.max(pieces(a, b), pieces(b, c), pieces(c, a));
    const put = (p: V3, q: V3, r: V3, up: [number, number], uq: [number, number], ur: [number, number]): void => {
      const [P, Q, R] = [this.at(p), this.at(q), this.at(r)];
      const m = cross(Q[0] - P[0], Q[1] - P[1], Q[2] - P[2], R[0] - P[0], R[1] - P[1], R[2] - P[2]);
      const i = this.raw(P, m, up[0], up[1], p);
      this.raw(Q, m, uq[0], uq[1], q);
      this.raw(R, m, ur[0], ur[1], r);
      this.idx.push(i, i + 1, i + 2);
    };
    if (n === 1) return put(a, b, c, ta, tb, tc);
    const at = (i: number, j: number): [V3, [number, number]] => {
      const [s, t] = [i / n, j / n];
      const w = 1 - s - t;
      return [[a[0] * w + b[0] * s + c[0] * t, a[1] * w + b[1] * s + c[1] * t, a[2] * w + b[2] * s + c[2] * t], [ta[0] * w + tb[0] * s + tc[0] * t, ta[1] * w + tb[1] * s + tc[1] * t]];
    };
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n - j; i++) {
        const [p, q, r] = [at(i, j), at(i + 1, j), at(i, j + 1)];
        put(p[0], q[0], r[0], p[1], q[1], r[1]);
        if (i + j < n - 1) {
          const m = at(i + 1, j + 1);
          put(q[0], m[0], r[0], q[1], m[1], r[1]);
        }
      }
  }

  /** Maillage indexé déjà fait ; normales lissées. `at` donne les coordonnées de texture. */
  sheet(p: Float32Array, index: ArrayLike<number>, at: (x: number, y: number, z: number) => [number, number], tone?: (x: number, y: number, z: number, ny: number) => void, normal?: (x: number, z: number) => [number, number, number]): void {
    const count = p.length / 3;
    const nor = new Float32Array(p.length);
    if (normal) for (let i = 0; i < count; i++) nor.set(normal(p[3 * i], p[3 * i + 2]), 3 * i);
    else for (let q = 0; q < index.length; q += 3) {
      const [a, b, c] = [index[q] * 3, index[q + 1] * 3, index[q + 2] * 3];
      const ux = p[b] - p[a];
      const uy = p[b + 1] - p[a + 1];
      const uz = p[b + 2] - p[a + 2];
      const wx = p[c] - p[a];
      const wy = p[c + 1] - p[a + 1];
      const wz = p[c + 2] - p[a + 2];
      const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
      for (const k of [a, b, c]) for (let e = 0; e < 3; e++) nor[k + e] += n[e];
    }
    const base = this.n;
    for (let i = 0; i < count; i++) {
      const k = 3 * i;
      const l = Math.hypot(nor[k], nor[k + 1], nor[k + 2]) || 1;
      const n: V3 = [nor[k] / l, nor[k + 1] / l, nor[k + 2] / l];
      const t = at(p[k], p[k + 1], p[k + 2]);
      tone?.(p[k], p[k + 1], p[k + 2], n[1]);
      this.vertex([p[k], p[k + 1], p[k + 2]], n, t[0], t[1]);
    }
    for (let i = 0; i < index.length; i++) this.idx.push(base + index[i]);
  }

  /** Boîte droite. `faces` : lesquelles dessiner (+x, −x, +y, −y, +z, −z). */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, faces = 0b111111, s = 1, lean?: readonly [number, number]): void {
    const [mx, mz] = [(x0 + x1) / 2, (z0 + z1) / 2];
    // `lean` : la boîte épouse une pente (m par m, vers +x et +z)
    const p = (x: number, y: number, z: number): V3 => [x, lean ? y + (x - mx) * lean[0] + (z - mz) * lean[1] : y, z];
    if (faces & 1) this.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), 0, 0, (z1 - z0) * s, (y1 - y0) * s);
    if (faces & 2) this.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), 0, 0, (z1 - z0) * s, (y1 - y0) * s);
    if (faces & 4) this.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), 0, 0, (x1 - x0) * s, (z1 - z0) * s);
    if (faces & 8) this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), 0, 0, (x1 - x0) * s, (z1 - z0) * s);
    if (faces & 16) this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), 0, 0, (x1 - x0) * s, (y1 - y0) * s);
    if (faces & 32) this.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), 0, 0, (x1 - x0) * s, (y1 - y0) * s);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute(this.names.extra, new THREE.BufferAttribute(new Float32Array(this.extra), this.names.size));
    g.setAttribute(this.names.uv, new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    if (this.names.low) g.setAttribute('aLow', new THREE.BufferAttribute(new Float32Array(this.low), 1));
    g.setIndex(this.n > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.idx), 1) : new THREE.BufferAttribute(new Uint16Array(this.idx), 1));
    g.computeBoundingSphere();
    this.pos = this.nor = this.col = this.extra = this.uv = this.low = this.idx = [];
    return g;
  }
}

function cross(ux: number, uy: number, uz: number, wx: number, wy: number, wz: number): V3 {
  const [x, y, z] = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

/** Un accumulateur par quartier de `size` mètres, pour que la carte graphique ignore ce qui est hors champ. */
export class SoupGrid {
  readonly cells = new Map<string, Soup>();
  constructor(private readonly make: () => Soup, private readonly size = 260) {}
  at(x: number, z: number): Soup {
    const k = `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`;
    let s = this.cells.get(k);
    if (!s) this.cells.set(k, (s = this.make()));
    return s;
  }
  meshes(mat: THREE.Material, each: (m: THREE.Mesh) => void): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const s of this.cells.values()) {
      if (s.empty) continue;
      const m = new THREE.Mesh(s.build(), mat);
      m.matrixAutoUpdate = false;
      each(m);
      out.push(m);
    }
    return out;
  }
}
