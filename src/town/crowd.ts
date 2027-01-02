import * as THREE from 'three';
import type { Roofline } from './skyline';

/** Une série d'objets répétés, sa copie où ne restent que ceux que l'on voit, et celle des rétroviseurs et des reflets, où ne restent que les plus proches. */
interface Pair {
  all: THREE.InstancedMesh;
  few: THREE.InstancedMesh;
  close: THREE.InstancedMesh | null;
  mask: number;
}

const M = new THREE.Matrix4();

/**
 * Objets répétés : arbres, voitures garées, lampadaires, bancs. La ville remplit ses séries avec tout ce qui est à portée, puis tout est envoyé à la carte
 * graphique et calculé, même ce qui est à côté de l'image ou derrière un immeuble. Ici, l'image du joueur est dessinée avec une copie triée : hors champ et
 * caché sont retirés, et seul ce qui a changé est renvoyé. Les rétroviseurs, la caméra de recul et la rue reflétée dans la peinture, qui regardent ailleurs,
 * ont la leur : tout ce qui est proche, de tous les côtés. Une seule de ces petites images coûtait, en ville, plus de triangles que l'écran entier. Les séries
 * d'origine ne sont pas touchées.
 */
export class Crowd {
  readonly group = new THREE.Group();
  private readonly pairs: Pair[] = [];
  private readonly planes = new THREE.Frustum();
  private on = false;
  /** Objets gardés, et objets à portée, à la dernière image. */
  kept = 0;
  total = 0;

  constructor(root: THREE.Object3D) {
    this.group.matrixAutoUpdate = false;
    root.traverse((o) => {
      const all = o as THREE.InstancedMesh;
      // une donnée de plus par exemplaire ne suivrait pas le tri
      if (!all.isInstancedMesh || all.morphTexture || Object.values(all.geometry.attributes).some((a) => (a as THREE.InstancedBufferAttribute).isInstancedBufferAttribute)) return;
      this.pairs.push({ all, few: this.twin(all), close: null, mask: 0 });
    });
  }
  private twin(all: THREE.InstancedMesh): THREE.InstancedMesh {
    const few = new THREE.InstancedMesh(all.geometry, all.material, all.instanceMatrix.count);
    few.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    few.frustumCulled = false;
    few.matrixAutoUpdate = few.matrixWorldAutoUpdate = false;
    few.receiveShadow = all.receiveShadow;
    few.renderOrder = all.renderOrder;
    few.count = 0;
    few.visible = false;
    this.colour(all, few);
    this.group.add(few);
    return few;
  }
  /** Même sorte de teintes par exemplaire que l'original. */
  private colour(all: THREE.InstancedMesh, few: THREE.InstancedMesh): void {
    const c = all.instanceColor;
    if (!c) {
      few.instanceColor = null;
      return;
    }
    const Kind = c.array.constructor as new (n: number) => Float32Array;
    few.instanceColor = new THREE.InstancedBufferAttribute(new Kind(few.instanceMatrix.count * c.itemSize), c.itemSize, c.normalized);
    few.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }

  /** Trie pour cette caméra. @param roofs ce que cachent les immeubles ; `null` : rien. */
  sort(cam: THREE.Camera, roofs: Roofline | null): void {
    this.planes.setFromProjectionMatrix(M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    this.kept = this.total = 0;
    for (const { all, few } of this.pairs) {
      this.total += this.pick(all, few, roofs, null, 0);
      this.kept += few.count;
    }
  }
  /** Ce qui est à moins de tant de mètres d'ici, de tous les côtés : à rappeler avant de dessiner un rétroviseur ou un reflet (voir `during`). */
  gather(at: THREE.Vector3, reach: number, roofs: Roofline | null): void {
    for (const p of this.pairs) this.pick(p.all, (p.close ??= this.twin(p.all)), roofs, at, reach);
  }

  /** @returns combien d'objets étaient à portée. */
  private pick(all: THREE.InstancedMesh, few: THREE.InstancedMesh, roofs: Roofline | null, at: THREE.Vector3 | null, reach: number): number {
    const n = all.visible && all.parent?.visible !== false ? Math.min(all.count, few.instanceMatrix.count) : 0;
    if (few.geometry !== all.geometry) few.geometry = all.geometry;
    if (few.material !== all.material) few.material = all.material;
    if (!!all.instanceColor !== !!few.instanceColor) this.colour(all, few);
    if (!n) {
      few.count = 0;
      few.visible = false;
      return 0;
    }
    const g = all.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const { center: c, radius: r } = g.boundingSphere!;
    const from = all.instanceMatrix.array;
    const to = few.instanceMatrix.array;
    const tint = all.instanceColor?.array;
    const paint = few.instanceColor?.array;
    const size = all.instanceColor?.itemSize ?? 0;
    const { planes } = this.planes;
    let k = 0;
    // premier et dernier exemplaires changés
    let [m0, m1, c0, c1] = [Infinity, -1, Infinity, -1];
    for (let i = 0; i < n; i++) {
      const o = 16 * i;
      const x = from[o] * c.x + from[o + 4] * c.y + from[o + 8] * c.z + from[o + 12];
      const y = from[o + 1] * c.x + from[o + 5] * c.y + from[o + 9] * c.z + from[o + 13];
      const z = from[o + 2] * c.x + from[o + 6] * c.y + from[o + 10] * c.z + from[o + 14];
      // l'objet peut être étiré : son plus grand côté compte
      const s = Math.max(from[o] * from[o] + from[o + 1] * from[o + 1] + from[o + 2] * from[o + 2], from[o + 4] * from[o + 4] + from[o + 5] * from[o + 5] + from[o + 6] * from[o + 6], from[o + 8] * from[o + 8] + from[o + 9] * from[o + 9] + from[o + 10] * from[o + 10]);
      const R = r * Math.sqrt(s) + 0.2;
      let out = false;
      if (at) out = (x - at.x) * (x - at.x) + (z - at.z) * (z - at.z) > (reach + R) * (reach + R);
      else
        for (let q = 0; q < 6 && !out; q++) {
          const f = planes[q];
          out = f.normal.x * x + f.normal.y * y + f.normal.z * z + f.constant < -R;
        }
      if (out || (roofs !== null && roofs.hides(x - R, x + R, z - R, z + R, y + R))) continue;
      const d = 16 * k;
      let same = true;
      for (let q = 0; q < 16; q++)
        if (to[d + q] !== from[o + q]) {
          to[d + q] = from[o + q];
          same = false;
        }
      if (!same) {
        if (k < m0) m0 = k;
        m1 = k;
      }
      if (tint && paint) {
        let like = true;
        for (let q = 0; q < size; q++)
          if (paint[size * k + q] !== tint[size * i + q]) {
            paint[size * k + q] = tint[size * i + q];
            like = false;
          }
        if (!like) {
          if (k < c0) c0 = k;
          c1 = k;
        }
      }
      k++;
    }
    few.count = k;
    few.visible = k > 0;
    if (m1 >= 0) send(few.instanceMatrix, 16 * m0, 16 * (m1 - m0 + 1));
    if (c1 >= 0) send(few.instanceColor!, size * c0, size * (c1 - c0 + 1));
    return n;
  }

  /**
   * Dessine avec les séries triées ; toutes les autres vues gardent les complètes. @param close celles de `gather`, pour un rétroviseur ou un reflet ; sinon
   * celles de l'image du joueur.
   */
  during(draw: () => void, close = false): void {
    if (this.on) return draw();
    this.on = true;
    for (const p of this.pairs) {
      p.mask = p.all.layers.mask;
      p.few.layers.mask = close ? 0 : p.mask;
      if (p.close) p.close.layers.mask = close ? p.mask : 0;
      if (!close || p.close) p.all.layers.mask = 0;
    }
    this.group.visible = true;
    try {
      draw();
    } finally {
      for (const p of this.pairs) p.all.layers.mask = p.mask;
      this.group.visible = false;
      this.on = false;
    }
  }
}
function send(a: THREE.InstancedBufferAttribute, start: number, count: number): void {
  // un envoi encore en attente n'est pas oublié
  const waiting = a.updateRanges.length > 0;
  if (!waiting) a.addUpdateRange(start, count);
  else {
    const q = a.updateRanges[0];
    const end = Math.max(q.start + q.count, start + count);
    q.start = Math.min(q.start, start);
    q.count = end - q.start;
  }
  a.needsUpdate = true;
}
