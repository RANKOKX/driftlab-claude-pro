import * as THREE from 'three';

export interface Spot {
  x: number;
  y: number;
  z: number;
  /** Matrice complète (16 nombres) rangée dans le tableau commun. */
  color?: number;
}

const CELL = 40;
/** Champ de vision (à plat) : direction du regard, cosinus du demi-angle devant, et derrière (rétroviseurs ; −1 : tout, 2 : rien). */
export interface Sight {
  x: number;
  z: number;
  front: number;
  back: number;
}
export const ALL_ROUND: Sight = { x: 1, z: 0, front: -1, back: -1 };
/** Autour de la caméra, tout est gardé : ombres, reflets et objets qui dépassent dans l'image. */
const KEEP = 45;
const UP = new THREE.Vector3(0, 1, 0);
const N = new THREE.Vector3();
const T = new THREE.Quaternion();
/** Cap autour de la verticale, puis inclinaison dans la pente du terrain (m par m, vers +x et +z). */
export function leaning(rot: number, tilt: readonly [number, number] | undefined, out: THREE.Quaternion): THREE.Quaternion {
  out.setFromAxisAngle(UP, rot);
  return tilt ? out.premultiply(T.setFromUnitVectors(UP, N.set(-tilt[0], 1, -tilt[1]).normalize())) : out;
}

/**
 * Série d'objets identiques. Seuls ceux qui sont assez proches partent à la carte graphique : en détail tout près, simplifiés plus loin,
 * absents au-delà. La liste n'est refaite que lorsque la caméra a bougé de quelques mètres.
 */
export class Pool {
  readonly near: THREE.InstancedMesh;
  readonly far: THREE.InstancedMesh | null;
  readonly count: number;
  private readonly mat: Float32Array;
  private readonly col: Float32Array | null;
  private readonly alive: Uint8Array;
  private readonly cells = new Map<number, number[]>();
  private cx = 1e9;
  private cz = 1e9;
  dirty = true;
  /** Portées (m) : détaillé, puis simplifié ; multipliées par le réglage de distance. */
  constructor(near: THREE.BufferGeometry, far: THREE.BufferGeometry | null, material: THREE.Material, spots: readonly { x: number; y: number; z: number; rot: number; s: number; long?: number; tint?: number; tilt?: [number, number] }[], private readonly reach: [number, number], cap = 1600) {
    const n = (this.count = spots.length);
    this.mat = new Float32Array(16 * n);
    this.alive = new Uint8Array(n).fill(1);
    this.col = spots.some((s) => s.tint !== undefined) ? new Float32Array(3 * n) : null;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    spots.forEach((s, i) => {
      m.compose(new THREE.Vector3(s.x, s.y, s.z), leaning(s.rot, s.tilt, q), new THREE.Vector3(s.s * (s.long ?? 1), s.s, s.s)).toArray(this.mat, 16 * i);
      if (this.col) c.setHex(s.tint ?? 0xffffff).toArray(this.col, 3 * i);
      this.link(i, s.x, s.z);
    });
    const mk = (g: THREE.BufferGeometry, size: number): THREE.InstancedMesh => {
      const k = Math.max(1, Math.min(n, size));
      const mesh = new THREE.InstancedMesh(g, material, k);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (this.col) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3 * k), 3);
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = true;
      return mesh;
    };
    this.near = mk(near, far ? Math.min(cap, 700) : cap);
    this.far = far ? mk(far, cap) : null;
  }

  private key(x: number, z: number): number {
    return Math.floor(x / CELL) * 8192 + Math.floor(z / CELL);
  }
  private link(i: number, x: number, z: number): void {
    const k = this.key(x, z);
    const c = this.cells.get(k);
    if (c) c.push(i);
    else this.cells.set(k, [i]);
  }

  hide(i: number): void {
    this.alive[i] = 0;
    this.dirty = true;
  }
  /** Repose un exemplaire là où un choc l'a laissé. */
  put(i: number, m: THREE.Matrix4): void {
    const c = this.cells.get(this.key(this.mat[16 * i + 12], this.mat[16 * i + 14]));
    const at = c?.indexOf(i) ?? -1;
    if (at >= 0) c!.splice(at, 1);
    m.toArray(this.mat, 16 * i);
    this.link(i, m.elements[12], m.elements[14]);
    this.alive[i] = 1;
    this.dirty = true;
  }
  matrix(i: number, out: THREE.Matrix4): THREE.Matrix4 {
    return out.fromArray(this.mat, 16 * i);
  }
  color(i: number, out: THREE.Color): THREE.Color {
    return this.col ? out.fromArray(this.col, 3 * i) : out.setRGB(1, 1, 1);
  }

  /** Exemplaires vivants à moins de `r` mètres. */
  around(x: number, z: number, r: number, f: (i: number, d2: number) => void): void {
    const r2 = r * r;
    for (let a = Math.floor((x - r) / CELL); a <= Math.floor((x + r) / CELL); a++)
      for (let b = Math.floor((z - r) / CELL); b <= Math.floor((z + r) / CELL); b++) {
        const c = this.cells.get(a * 8192 + b);
        if (!c) continue;
        for (const i of c) {
          if (!this.alive[i]) continue;
          const dx = this.mat[16 * i + 12] - x;
          const dz = this.mat[16 * i + 14] - z;
          const d = dx * dx + dz * dz;
          if (d < r2) f(i, d);
        }
      }
  }

  private readonly seen: Sight = { ...ALL_ROUND };
  private k = 0;
  /**
   * Ce qui est derrière la caméra ou sur ses côtés n'est pas envoyé à la carte graphique. La liste n'est refaite que si la caméra a avancé de
   * quelques mètres ou tourné de quelques degrés : `sight` contient déjà la marge qu'il faut.
   */
  update(x: number, z: number, k: number, sight: Sight = ALL_ROUND): void {
    const o = this.seen;
    if (!this.dirty && k === this.k && Math.hypot(x - this.cx, z - this.cz) < 7 && o.front === sight.front && o.back === sight.back && o.x * sight.x + o.z * sight.z > 0.993) return;
    this.dirty = false;
    this.k = k;
    this.cx = x;
    this.cz = z;
    Object.assign(o, sight);
    const [r0, r1] = [this.reach[0] * k, this.reach[1] * k];
    const lim = this.far ? r0 * r0 : r1 * r1;
    let n = 0;
    let f = 0;
    const [A, B] = [this.near, this.far];
    const capA = A.instanceMatrix.count;
    const capB = B?.instanceMatrix.count ?? 0;
    const { x: sx, z: sz, front, back } = sight;
    const all = front <= -1;
    this.around(x, z, r1, (i, d) => {
      if (!all && d > KEEP * KEEP) {
        const c = ((this.mat[16 * i + 12] - x) * sx + (this.mat[16 * i + 14] - z) * sz) / Math.sqrt(d);
        if (c < front && -c < back) return;
      }
      if (d < lim && n < capA) {
        this.copy(i, A, n++);
      } else if (B && f < capB) this.copy(i, B, f++);
    });
    this.flush(A, n);
    if (B) this.flush(B, f);
  }
  private copy(i: number, m: THREE.InstancedMesh, k: number): void {
    const a = m.instanceMatrix.array as Float32Array;
    const s = this.mat;
    for (let q = 0, p = 16 * i, o = 16 * k; q < 16; q++) a[o + q] = s[p + q];
    if (this.col && m.instanceColor) {
      const c = m.instanceColor.array as Float32Array;
      c[3 * k] = this.col[3 * i];
      c[3 * k + 1] = this.col[3 * i + 1];
      c[3 * k + 2] = this.col[3 * i + 2];
    }
  }
  private flush(m: THREE.InstancedMesh, n: number): void {
    m.count = n;
    m.visible = n > 0;
    m.instanceMatrix.clearUpdateRanges();
    m.instanceMatrix.addUpdateRange(0, 16 * n);
    m.instanceMatrix.needsUpdate = n > 0;
    if (m.instanceColor) {
      m.instanceColor.clearUpdateRanges();
      m.instanceColor.addUpdateRange(0, 3 * n);
      m.instanceColor.needsUpdate = n > 0;
    }
  }
  /** Remplit une série à part (carte d'ombre) avec tous les exemplaires proches. */
  fill(m: THREE.InstancedMesh, x: number, z: number, r: number): void {
    let n = 0;
    const cap = m.instanceMatrix.count;
    this.around(x, z, r, (i) => {
      if (n < cap) this.copy(i, m, n++);
    });
    this.flush(m, n);
  }
}
