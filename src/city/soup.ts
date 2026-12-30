import * as THREE from 'three';
import { lift } from './relief';

type V3 = readonly [number, number, number];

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

  vertex(p: V3, n: V3, u: number, v: number): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(this.tint[0], this.tint[1], this.tint[2]);
    for (let i = 0; i < this.names.size; i++) this.extra.push(this.data[i]);
    this.uv.push(u, v);
    if (this.names.low) this.low.push(lift(p[0], p[2]));
    return this.n++;
  }

  face(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** Quadrilatère dont les coordonnées de texture sont constantes (couche et largeur, pour les sols). */
  quadFlat(a: V3, b: V3, c: V3, d: V3, u: number, v: number): void {
    this.quad(a, b, c, d, u, v, u, v);
  }

  /** Quadrilatère a-b-c-d (sens direct vu de face), coordonnées de texture de a à c. */
  quad(a: V3, b: V3, c: V3, d: V3, u0 = 0, v0 = 0, u1 = 1, v1 = 1): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const wx = d[0] - a[0];
    const wy = d[1] - a[1];
    const wz = d[2] - a[2];
    let nx = uy * wz - uz * wy;
    let ny = uz * wx - ux * wz;
    let nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const n: V3 = [nx, ny, nz];
    const i = this.vertex(a, n, u0, v0);
    this.vertex(b, n, u1, v0);
    this.vertex(c, n, u1, v1);
    this.vertex(d, n, u0, v1);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  tri(a: V3, b: V3, c: V3, ta: [number, number] = [0, 0], tb: [number, number] = [1, 0], tc: [number, number] = [0.5, 1]): void {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const q: V3 = [n[0] / l, n[1] / l, n[2] / l];
    const i = this.vertex(a, q, ta[0], ta[1]);
    this.vertex(b, q, tb[0], tb[1]);
    this.vertex(c, q, tc[0], tc[1]);
    this.idx.push(i, i + 1, i + 2);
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
