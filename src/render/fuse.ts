import * as THREE from 'three';

/*
 * Chaque maillage est un ordre de dessin que le processeur prépare un par un. La voiture en compte plusieurs centaines, alors que la plupart de ses
 * pièces ne bougent jamais l'une par rapport à l'autre : fondues par matière, elles se dessinent en quelques ordres, exactement pareilles.
 */

interface Piece {
  geo: THREE.BufferGeometry;
  m: THREE.Matrix4;
}
const V = new THREE.Vector3();

/** Assemble des géométries en une seule, chacune posée par sa matrice. Une donnée absente d'une pièce vaut zéro. */
export function joined(list: readonly Piece[], names: readonly string[]): THREE.BufferGeometry {
  let nv = 0;
  let ni = 0;
  for (const { geo } of list) {
    const n = geo.getAttribute('position').count;
    nv += n;
    ni += geo.index ? geo.index.count : n;
  }
  const size = names.map((k) => list.find((p) => p.geo.getAttribute(k))?.geo.getAttribute(k).itemSize ?? 2);
  const data = size.map((s) => new Float32Array(nv * s));
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const nm = new THREE.Matrix3();
  let v0 = 0;
  let i0 = 0;
  for (const { geo, m } of list) {
    const n = geo.getAttribute('position').count;
    nm.getNormalMatrix(m);
    const still = m.elements.every((e, i) => Math.abs(e - (i % 5 ? 0 : 1)) < 1e-7);
    names.forEach((name, k) => {
      const a = geo.getAttribute(name) as THREE.BufferAttribute | undefined;
      if (!a) return;
      const out = data[k];
      const s = size[k];
      // pièce déjà à sa place : recopie d'un bloc
      if ((still || (name !== 'position' && name !== 'normal')) && a.array instanceof Float32Array && !(a as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return out.set(a.array.subarray(0, n * s), v0 * s);
      for (let i = 0, o = v0 * s; i < n; i++, o += s) {
        if (name === 'position' || name === 'normal') {
          V.set(a.getX(i), a.getY(i), a.getZ(i));
          if (name === 'position') V.applyMatrix4(m);
          else V.applyMatrix3(nm).normalize();
          out[o] = V.x;
          out[o + 1] = V.y;
          out[o + 2] = V.z;
        } else for (let c = 0; c < s; c++) out[o + c] = a.getComponent(i, c);
      }
    });
    const src = geo.index?.array;
    const c = src ? src.length : n;
    const mirrored = m.determinant() < 0; // pièce retournée : ses faces le sont aussi
    for (let i = 0; i < c; i++) {
      const j = mirrored ? i - (i % 3) + ((3 - (i % 3)) % 3) : i;
      idx[i0 + i] = v0 + (src ? src[j] : j);
    }
    v0 += n;
    i0 += c;
  }
  const g = new THREE.BufferGeometry();
  names.forEach((k, i) => g.setAttribute(k, new THREE.BufferAttribute(data[i], size[i])));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

/**
 * Fond pour de bon les pièces fixes d'un ensemble. `movers` : les groupes qui bougent (volant, pédales, aiguilles) ; ce qu'ils portent est fondu à part et
 * continue de les suivre. À appeler avant que d'autres ne gardent une référence sur ces pièces.
 */
export function fuse(root: THREE.Object3D, movers: readonly THREE.Object3D[] = []): void {
  const free = new Set(movers);
  const bins = new Map<string, { mesh: THREE.Mesh; m: THREE.Matrix4 }[]>();
  const later: THREE.Object3D[] = [];
  const go = (o: THREE.Object3D, m: THREE.Matrix4): void => {
    for (const c of o.children) {
      if (free.has(c)) {
        later.push(c);
        continue;
      }
      if (c.matrixAutoUpdate) c.updateMatrix();
      const w = new THREE.Matrix4().multiplyMatrices(m, c.matrix);
      const q = c as THREE.Mesh;
      const mat = q.material as THREE.Material;
      if (q.isMesh && !(q as THREE.InstancedMesh).isInstancedMesh && !Array.isArray(q.material) && !mat.transparent && !q.name && q.visible && q.geometry.drawRange.count === Infinity) {
        const key = `${mat.uuid} ${q.castShadow} ${q.receiveShadow} ${q.renderOrder} ${q.layers.mask}`;
        const b = bins.get(key);
        if (b) b.push({ mesh: q, m: w });
        else bins.set(key, [{ mesh: q, m: w }]);
      }
      go(c, w);
    }
  };
  go(root, new THREE.Matrix4());
  const gone: THREE.Mesh[] = [];
  for (const list of bins.values()) {
    if (list.length < 2) continue;
    const first = list[0].mesh;
    const one = new THREE.Mesh(joined(list.map(({ mesh, m }) => ({ geo: mesh.geometry, m })), ['position', 'normal', 'uv']), first.material);
    one.castShadow = first.castShadow;
    one.receiveShadow = first.receiveShadow;
    one.renderOrder = first.renderOrder;
    one.layers.mask = first.layers.mask;
    root.add(one);
    for (const { mesh } of list) gone.push(mesh);
  }
  for (const mesh of gone) {
    if (mesh.children.length) {
      // elle portait autre chose : un repère vide prend sa place
      const g = new THREE.Group();
      g.position.copy(mesh.position);
      g.quaternion.copy(mesh.quaternion);
      g.scale.copy(mesh.scale);
      g.add(...mesh.children);
      mesh.parent!.add(g);
    }
    mesh.removeFromParent();
  }
  for (const o of later) fuse(o, movers);
}

interface Part {
  mesh: THREE.Mesh;
  mask: number;
  visible: boolean;
  mat: THREE.Material | THREE.Material[];
  /** Versions de la forme et des rayures : elles changent quand la tôle est froissée. */
  shape: number;
  marks: number;
  /** Fondue avec les autres ; vitre : dessinée à part, mais son ombre est dans la silhouette. */
  taken: boolean;
  veiled: boolean;
}
interface Frame {
  o: THREE.Object3D;
  visible: boolean;
  m: Float64Array;
}

/** Les deux silhouettes qui font l'ombre : tôles à une face, pièces à deux faces. Jamais dessinées dans l'image. */
const ONE = new THREE.MeshBasicMaterial();
const TWO = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

/**
 * Carrosserie au repos. Tant qu'aucun panneau ne bouge, que rien n'est froissé, transparent ou démonté, les pièces sont remplacées par leur version fondue ;
 * au moindre changement, elles reviennent aussitôt, chacune avec sa vie propre. Le calcul de la voiture n'en sait rien.
 */
export class Rest {
  readonly group = new THREE.Group();
  /** Ombre de la caisse, à n'afficher que pendant le dessin de la carte d'ombre. */
  readonly shades: THREE.Mesh[] = [];
  on = false;
  private readonly parts: Part[] = [];
  private readonly frames: Frame[] = [];
  private calm = 0;
  private wait = 0.15;
  private stale = true;

  constructor(private readonly root: THREE.Object3D, meshes: Iterable<THREE.Mesh>) {
    const frames = new Set<THREE.Object3D>();
    for (const mesh of meshes) {
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) continue;
      this.parts.push({ mesh, mask: mesh.layers.mask, visible: false, mat: mesh.material, shape: -1, marks: -1, taken: false, veiled: false });
      for (let o = mesh.parent; o && o !== root; o = o.parent) frames.add(o);
    }
    for (const o of frames) this.frames.push({ o, visible: true, m: new Float64Array(16) });
    root.add(this.group);
  }

  /** Relève l'état de chaque pièce. @returns vrai si quelque chose a changé depuis la dernière fois. */
  private look(): boolean {
    let moved = false;
    for (const f of this.frames) {
      const { o, m } = f;
      if (o.matrixAutoUpdate) o.updateMatrix();
      const e = o.matrix.elements;
      for (let i = 0; i < 16; i++)
        if (Math.abs(e[i] - m[i]) > 1e-6) {
          m[i] = e[i];
          moved = true;
        }
      if (o.visible !== f.visible) (f.visible = o.visible), (moved = true);
    }
    for (const p of this.parts) {
      const q = p.mesh;
      const a = q.geometry.attributes;
      const shape = (a.position as THREE.BufferAttribute).version;
      const marks = (a.color as THREE.BufferAttribute | undefined)?.version ?? 0;
      if (q.visible === p.visible && q.material === p.mat && shape === p.shape && marks === p.marks) continue;
      p.visible = q.visible;
      p.mat = q.material;
      p.shape = shape;
      p.marks = marks;
      moved = true;
    }
    return moved;
  }

  /**
   * À appeler quand toutes les pièces sont à leur place pour l'image. @param allowed faux en vue technique, ou quand la caisse est coupée.
   * @returns vrai si la caisse vient de passer d'un état à l'autre.
   */
  update(dt: number, allowed: boolean): boolean {
    const moved = this.look();
    if (moved) this.stale = true;
    if (moved || !allowed) {
      this.calm = 0;
      if (!this.on) return false;
      this.split();
      return true;
    }
    if (this.on || (this.calm += dt) < this.wait) return false;
    this.wait = 1.2;
    if (this.stale && !this.same()) this.build();
    this.stale = false;
    this.on = this.group.visible = true;
    for (const p of this.parts) if (p.taken) p.mesh.layers.mask = 0;
    this.hold();
    return true;
  }

  /** Les vitres gardent leur dessin, mais leur ombre est déjà dans la silhouette. */
  hold(): void {
    for (const p of this.parts) if (p.veiled) p.mesh.castShadow = false;
  }

  /** Rend les pièces d'origine. */
  split(): void {
    this.on = this.group.visible = false;
    for (const p of this.parts) {
      if (p.taken) p.mesh.layers.mask = p.mask;
      if (p.veiled) p.mesh.castShadow = true;
    }
  }

  /** État pour lequel les pièces ont été fondues : une portière ouverte puis refermée le retrouve, il n'y a alors rien à refaire. */
  private made: { m: Float64Array[]; parts: Omit<Part, 'mesh' | 'mask' | 'taken' | 'veiled'>[] } | null = null;
  private same(): boolean {
    const { made } = this;
    if (!made) return false;
    if (!this.frames.every((f, i) => f.m.every((v, k) => Math.abs(v - made.m[i][k]) < 1e-5))) return false;
    return this.parts.every((p, i) => {
      const q = made.parts[i];
      return p.visible === q.visible && p.mat === q.mat && p.shape === q.shape && p.marks === q.marks;
    });
  }

  private build(): void {
    this.made = { m: this.frames.map((f) => f.m.slice()), parts: this.parts.map(({ visible, mat, shape, marks }) => ({ visible, mat, shape, marks })) };
    this.clear();
    const bins = new Map<string, { mesh: THREE.Mesh; m: THREE.Matrix4 }[]>();
    const cast: [Piece[], Piece[]] = [[], []];
    const shown = (o: THREE.Object3D | null): boolean => !o || o === this.root || (o.visible && shown(o.parent));
    for (const p of this.parts) {
      const { mesh } = p;
      const mat = mesh.material as THREE.Material;
      const there = !Array.isArray(mesh.material) && mesh.visible && !mesh.userData.gone && shown(mesh.parent);
      p.taken = there && !mat.transparent;
      p.veiled = there && mat.transparent && mesh.castShadow;
      if (!p.taken && !p.veiled) continue;
      const m = new THREE.Matrix4();
      for (let o: THREE.Object3D | null = mesh; o && o !== this.root; o = o.parent) {
        if (o.matrixAutoUpdate) o.updateMatrix();
        m.premultiply(o.matrix);
      }
      if (mesh.castShadow) cast[mat.side === THREE.DoubleSide ? 1 : 0].push({ geo: mesh.geometry, m });
      if (!p.taken) continue;
      const names = Object.keys(mesh.geometry.attributes).sort().join();
      const key = `${mat.uuid} ${mesh.receiveShadow} ${mesh.renderOrder} ${names}`;
      const b = bins.get(key);
      if (b) b.push({ mesh, m });
      else bins.set(key, [{ mesh, m }]);
    }
    for (const list of bins.values()) {
      const { mesh } = list[0];
      const one = new THREE.Mesh(joined(list.map((q) => ({ geo: q.mesh.geometry, m: q.m })), Object.keys(mesh.geometry.attributes)), mesh.material);
      one.receiveShadow = mesh.receiveShadow;
      one.renderOrder = mesh.renderOrder;
      this.group.add(one);
    }
    cast.forEach((list, i) => {
      if (!list.length) return;
      const s = new THREE.Mesh(joined(list, ['position']), i ? TWO : ONE);
      s.castShadow = true;
      s.visible = false;
      this.group.add(s);
      this.shades.push(s);
    });
    for (const o of this.group.children) o.matrixAutoUpdate = false;
  }

  private clear(): void {
    for (const o of [...this.group.children]) {
      (o as THREE.Mesh).geometry.dispose();
      o.removeFromParent();
    }
    this.shades.length = 0;
  }

  dispose(): void {
    this.split();
    this.clear();
    this.group.removeFromParent();
  }
}
