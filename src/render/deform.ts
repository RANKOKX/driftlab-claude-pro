import * as THREE from 'three';
import { ORIGINAL_PLAN, type BodyPlan } from '../sim/bodyPlan';
import type { CrashBody } from '../sim/body';

const K = 8; // points de tôle qui influencent un sommet

interface Item {
  geo: THREE.BufferGeometry;
  rest: Float32Array;
  normal: Float32Array;
  n0: Float32Array; // normales géométriques au repos, par sommet soudé
  weld: Uint32Array;
  welds: number;
  idx: Uint16Array;
  w: Float32Array;
  fold: number;
  hood: boolean;
  scratch: boolean;
  bent: boolean;
  gain: number;
}

/**
 * Applique la tôle calculée (CrashBody) aux maillages. Chaque sommet suit les points de peau les plus proches ; là où la tôle est
 * comprimée elle ne peut pas rétrécir, donc elle ondule : l'amplitude des plis vient de la longueur à caser (A = λ·√ε / π).
 */
export class Deformer {
  private readonly items: Item[] = [];
  private readonly strain: Float64Array;
  private version = 0;
  private readonly near: { j: number; d: number }[][];

  /** Charnière et longueur du capot : il se cabre en son milieu quand l'avant recule. */
  private readonly hood: [number, number];
  private readonly nose: number;

  constructor(private readonly crash: CrashBody, plan: BodyPlan = ORIGINAL_PLAN) {
    const cap = plan.panels.find((p) => p.id === 'capot');
    this.hood = cap ? [cap.hinge[0], 2 * cap.half[0]] : [0.64, 1.3];
    this.nose = plan.at(1.6, 0, 0)[0];
    const N = crash.nodes;
    this.strain = new Float64Array(N.length);
    this.near = N.map((a, i) =>
      N.map((b, j) => ({ j, d: a.p.distanceTo(b.p) }))
        .filter((q) => q.j !== i && q.d < 0.36)
        .sort((p, q) => p.d - q.d)
        .slice(0, 10)
        .map((q) => ({ j: q.j, d: Math.max(q.d, 0.05) })), // deux points presque confondus ne font pas un pli infini
    );
  }

  /** @param fold ondulation de la tôle (1 = tôle fine, 0 = pièce qui suit sans plisser). La géométrie doit être indexée, dans le repère châssis. */
  add(geo: THREE.BufferGeometry, fold = 1, opt: { hood?: boolean; scratch?: boolean; gain?: number } = {}): void {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const n = pos.count;
    if (!geo.index) geo.setIndex(Array.from({ length: n }, (_, i) => i));
    const rest = new Float32Array(pos.array as Float32Array);
    const normal = new Float32Array((geo.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array);
    const idx = new Uint16Array(n * K);
    const w = new Float32Array(n * K);
    const nodes = this.crash.nodes;
    const best: { j: number; d: number }[] = [];
    for (let i = 0; i < n; i++) {
      const x = rest[3 * i];
      const y = rest[3 * i + 1];
      const z = rest[3 * i + 2];
      best.length = 0;
      for (let j = 0; j < nodes.length; j++) {
        const p = nodes[j].p;
        const d = (p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2;
        if (best.length <= K || d < best[K].d) {
          let k = Math.min(best.length, K);
          while (k > 0 && best[k - 1].d > d) {
            best[k] = best[k - 1];
            k--;
          }
          best[k] = { j, d };
        }
      }
      const R = Math.sqrt(best[K].d);
      let s = 0;
      for (let k = 0; k < K; k++) {
        const a = Math.max(0, 1 - Math.sqrt(best[k].d) / R) ** 2 + 1e-5;
        idx[i * K + k] = best[k].j;
        w[i * K + k] = a;
        s += a;
      }
      for (let k = 0; k < K; k++) w[i * K + k] /= s;
    }
    const map = new Map<string, number>();
    const weld = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const key = `${Math.round(rest[3 * i] * 1e4)},${Math.round(rest[3 * i + 1] * 1e4)},${Math.round(rest[3 * i + 2] * 1e4)}`;
      let q = map.get(key);
      if (q === undefined) map.set(key, (q = map.size));
      weld[i] = q;
    }
    pos.setUsage(THREE.DynamicDrawUsage);
    if (opt.scratch) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    const it: Item = { geo, rest, normal, weld, welds: map.size, n0: new Float32Array(0), idx, w, fold, hood: !!opt.hood, scratch: !!opt.scratch, bent: false, gain: opt.gain ?? 1 };
    it.n0 = this.faceNormals(it, rest);
    this.items.push(it);
  }

  private faceNormals(it: Item, p: ArrayLike<number>): Float32Array {
    const out = new Float32Array(it.welds * 3);
    const ix = it.geo.index!.array;
    for (let k = 0; k < ix.length; k += 3) {
      const a = 3 * ix[k];
      const b = 3 * ix[k + 1];
      const c = 3 * ix[k + 2];
      const ux = p[b] - p[a];
      const uy = p[b + 1] - p[a + 1];
      const uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a];
      const vy = p[c + 1] - p[a + 1];
      const vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      for (const v of [a, b, c]) {
        const q = 3 * it.weld[v / 3];
        out[q] += nx;
        out[q + 1] += ny;
        out[q + 2] += nz;
      }
    }
    for (let i = 0; i < it.welds; i++) {
      const l = Math.hypot(out[3 * i], out[3 * i + 1], out[3 * i + 2]) || 1;
      out[3 * i] /= l;
      out[3 * i + 1] /= l;
      out[3 * i + 2] /= l;
    }
    return out;
  }

  /**
   * Relevé de la peinture d'un flanc, au repos, à moins de `r` mètres du point (x, y) : écart à l'axe et normale de la tôle la plus à l'extérieur.
   * Sert à poser une pièce exactement sur la carrosserie.
   */
  flank(x: number, y: number, side: number, r: number): { geo: THREE.BufferGeometry | null; at: (x: number, y: number) => { z: number; n: [number, number, number] } | null } {
    const tris: { it: Item; a: number; b: number; c: number }[] = [];
    for (const it of this.items) {
      if (!it.scratch) continue;
      const p = it.rest;
      const ix = it.geo.index!.array;
      for (let k = 0; k < ix.length; k += 3) {
        const [a, b, c] = [3 * ix[k], 3 * ix[k + 1], 3 * ix[k + 2]];
        if (p[a + 2] * side < 0.3) continue;
        if (Math.min(p[a], p[b], p[c]) > x + r || Math.max(p[a], p[b], p[c]) < x - r || Math.min(p[a + 1], p[b + 1], p[c + 1]) > y + r || Math.max(p[a + 1], p[b + 1], p[c + 1]) < y - r) continue;
        tris.push({ it, a, b, c });
      }
    }
    let geo: THREE.BufferGeometry | null = null;
    const at = (px: number, py: number): { z: number; n: [number, number, number] } | null => {
      let best: { z: number; n: [number, number, number] } | null = null;
      for (const { it, a, b, c } of tris) {
        const p = it.rest;
        const d = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1]);
        if (Math.abs(d) < 1e-9) continue;
        const v = ((px - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (py - p[a + 1])) / d;
        const w = ((p[b] - p[a]) * (py - p[a + 1]) - (px - p[a]) * (p[b + 1] - p[a + 1])) / d;
        if (v < -0.002 || w < -0.002 || v + w > 1.002) continue;
        const u = 1 - v - w;
        const z = u * p[a + 2] + v * p[b + 2] + w * p[c + 2];
        if (best && z * side <= best.z * side) continue;
        const m = it.normal;
        const n: [number, number, number] = [u * m[a] + v * m[b] + w * m[c], u * m[a + 1] + v * m[b + 1] + w * m[c + 1], u * m[a + 2] + v * m[b + 2] + w * m[c + 2]];
        const l = (Math.hypot(...n) || 1) * (n[2] * side < 0 ? -1 : 1);
        best = { z, n: [n[0] / l, n[1] / l, n[2] / l] };
        geo = it.geo;
      }
      return best;
    };
    at(x, y);
    return { geo, at };
  }

  /** @returns vrai si la tôle vient d'être recalculée. */
  update(): boolean {
    const c = this.crash;
    if (c.version === this.version) return false;
    this.version = c.version;
    const { u } = c;
    for (let i = 0; i < c.nodes.length; i++) {
      let e = 0;
      for (const { j, d } of this.near[i]) e = Math.max(e, Math.hypot(u[3 * i] - u[3 * j], u[3 * i + 1] - u[3 * j + 1], u[3 * i + 2] - u[3 * j + 2]) / d);
      this.strain[i] = Math.min(e, 1);
    }
    // capot : articulé derrière, poussé devant, il se plie en accent circonflexe
    let front = 0;
    let nf = 0;
    c.nodes.forEach((n, i) => {
      if (n.region === 'capot' && n.p.x > this.nose) {
        front -= u[3 * i];
        nf++;
      }
    });
    const short = Math.max(0, front / nf) / 1.3;
    const arch = Math.min(0.24, 0.45 * ((2 * 1.3) / Math.PI) * Math.sqrt(short));

    for (const it of this.items) {
      const pos = it.geo.getAttribute('position') as THREE.BufferAttribute;
      const P = pos.array as Float32Array;
      const col = it.scratch ? ((it.geo.getAttribute('color') as THREE.BufferAttribute).array as Float32Array) : null;
      const n = it.rest.length / 3;
      let any = false;
      for (let i = 0; i < n; i++) {
        let ux = 0;
        let uy = 0;
        let uz = 0;
        let e = 0;
        let sc = 0;
        for (let k = i * K; k < i * K + K; k++) {
          const j = it.idx[k];
          const w = it.w[k];
          ux += w * u[3 * j];
          uy += w * u[3 * j + 1];
          uz += w * u[3 * j + 2];
          e += w * this.strain[j];
          sc += w * c.scratch[j];
        }
        const x = it.rest[3 * i];
        const y = it.rest[3 * i + 1];
        const z = it.rest[3 * i + 2];
        ux *= it.gain;
        uy *= it.gain;
        uz *= it.gain;
        const m = Math.hypot(ux, uy, uz);
        let off = 0;
        if (m > 0.002) {
          any = true;
          if (it.fold > 0) {
            // plis perpendiculaires au sens de la compression ; longueur d'onde irrégulière comme sur une vraie tôle
            const s = (x * ux + y * uy + z * uz) / m;
            const t = Math.sin(3.1 * x + 5.3 * z + 1.7 * y) * 1.7 + Math.sin(9.7 * z - 6.1 * x + 5 * y + 1.3) * 1.1 + Math.sin(23 * z + 8 * x) * 0.35;
            const big = it.hood ? 0.31 : 0.19;
            const A = Math.min((big * Math.sqrt(e)) / Math.PI, 0.05) * it.fold * Math.min(m / 0.06, 1);
            // arêtes vives (onde en dents) plutôt que vagues rondes, et zones restées lisses entre deux plis
            const crease = (q: number): number => 0.62 * Math.asin(Math.sin(q)) * 0.6366 + 0.38 * Math.sin(q);
            const calm = 0.35 + 0.65 * Math.max(0, Math.min(1, 0.5 + 0.7 * Math.sin(6.3 * x - 7.1 * z + 4 * y + 0.8) * Math.cos(4.7 * z + 3.3 * x)));
            off = A * calm * (0.72 * crease((2 * Math.PI * s) / big + t) + 0.3 * crease((2 * Math.PI * s) / 0.083 + 1.9 * t + 4 * z) * (1 - calm * 0.5));
          }
        }
        let py = y + uy + off * it.normal[3 * i + 1];
        if (it.hood && arch > 0.004) {
          any = true;
          const s = Math.max(0, Math.min((x - this.hood[0]) / this.hood[1], 1));
          py += arch * Math.pow(Math.sin(Math.PI * Math.pow(s, 0.85)), 1.6) * (1 - 0.25 * Math.abs(z));
        }
        P[3 * i] = x + ux + off * it.normal[3 * i];
        P[3 * i + 1] = py;
        P[3 * i + 2] = z + uz + off * it.normal[3 * i + 2];
        if (col) {
          const q = 1 - 0.72 * Math.min(1, sc) - 0.12 * Math.min(1, 4 * e * e);
          col[3 * i] = col[3 * i + 1] = col[3 * i + 2] = q;
        }
      }
      if (col) it.geo.getAttribute('color').needsUpdate = true;
      if (!any && !it.bent) continue;
      it.bent = any;
      pos.needsUpdate = true;
      this.normals(it, P);
      it.geo.computeBoundingSphere();
    }
    return true;
  }

  /** Fait tourner chaque normale d'origine comme la facette a tourné : les arrêtes et arrondis dessinés restent nets. */
  private normals(it: Item, P: Float32Array): void {
    const n1 = this.faceNormals(it, P);
    const N = it.geo.getAttribute('normal') as THREE.BufferAttribute;
    const A = N.array as Float32Array;
    const n0 = it.n0;
    for (let i = 0; i < A.length / 3; i++) {
      const q = 3 * it.weld[i];
      const ax = n0[q];
      const ay = n0[q + 1];
      const az = n0[q + 2];
      const bx = n1[q];
      const by = n1[q + 1];
      const bz = n1[q + 2];
      const cx = ay * bz - az * by;
      const cy = az * bx - ax * bz;
      const cz = ax * by - ay * bx;
      const d = ax * bx + ay * by + az * bz;
      const nx = it.normal[3 * i];
      const ny = it.normal[3 * i + 1];
      const nz = it.normal[3 * i + 2];
      const f = (cx * nx + cy * ny + cz * nz) / (1 + Math.max(d, -0.9));
      A[3 * i] = nx * d + (cy * nz - cz * ny) + cx * f;
      A[3 * i + 1] = ny * d + (cz * nx - cx * nz) + cy * f;
      A[3 * i + 2] = nz * d + (cx * ny - cy * nx) + cz * f;
    }
    N.needsUpdate = true;
  }
}
