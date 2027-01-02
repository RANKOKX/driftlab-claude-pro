import * as THREE from 'three';

/*
 * La voiture d'un ami, vue de loin. Une vraie voiture du jeu, ce sont des centaines de pièces et cinquante mille triangles. À soixante mètres, elle tient
 * dans quelques dizaines de pixels : il en suffit alors d'une seule pièce, à la bonne couleur, avec ses feux. Elle est tirée de la vraie, quelle que soit la
 * carrosserie : les points voisins de moins de dix centimètres sont confondus, et tout part à la carte graphique en un seul ordre.
 */

/** Ce qu'il faut savoir d'une voiture dessinée pour en tirer sa version de loin. */
export interface Shown {
  root: THREE.Object3D;
  /** Matières de l'habitacle et de la mécanique : derrière des vitres sombres, on ne les voit pas de loin. */
  stuff: { cabin: ReadonlySet<THREE.Material>; works: ReadonlySet<THREE.Material> };
}
/** Écart en dessous duquel deux points n'en font plus qu'un (m). */
const CELL = 0.1;
/** Feux différents que l'on garde : position, stop, clignotants, phares… */
const LAMPS = 16;

interface Look {
  color: THREE.Color;
  rough: number;
  metal: number;
  lamp: number;
  /** Rang qui sépare le clair du sombre : la jante ne doit pas déteindre sur le pneu. */
  tone: number;
}

/** Couleur moyenne d'une image, en lumière ; blanc si elle ne se lit pas. */
function meanOf(t: THREE.Texture | null): THREE.Color {
  const c = new THREE.Color(1, 1, 1);
  const image = t?.image as (CanvasImageSource & { width?: number; data?: unknown }) | null | undefined;
  if (!image || !image.width || image.data || typeof document === 'undefined') return c;
  try {
    const q = document.createElement('canvas');
    q.width = q.height = 8;
    const g = q.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(image, 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k] / 255;
    c.setRGB(sum[0] / 64, sum[1] / 64, sum[2] / 64, t!.colorSpace === THREE.SRGBColorSpace ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace);
  } catch {
    // image d'un autre site ou compressée : sa couleur ne se lit pas
  }
  return c;
}

export class Distant {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly lamps: { mat: THREE.MeshStandardMaterial; to: THREE.Vector3 }[] = [];

  /** À appeler quand la voiture est à sa place habituelle, capot fermé, vue de loin : ce qui est caché à ce moment-là n'y sera pas. */
  constructor(car: Shown) {
    const glow = { value: Array.from({ length: LAMPS }, () => new THREE.Vector3()) };
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    mat.userData.rank = 0;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uGlow = glow;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\nattribute vec3 aLook; uniform vec3 uGlow[ ${LAMPS} ]; varying vec2 vLook; varying vec3 vGlow;`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLook = aLook.xy; vGlow = aLook.z > 0.5 ? uGlow[ int( aLook.z + 0.5 ) - 1 ] : vec3( 0.0 );');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vLook; varying vec3 vGlow;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vLook.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vLook.y;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vGlow;');
    };
    mat.customProgramCacheKey = () => 'voiture-de-loin';
    this.mesh = new THREE.Mesh(this.shape(car, glow.value), mat);
    this.mesh.name = 'voiture de loin';
    this.mesh.visible = false;
    this.mesh.matrixAutoUpdate = false;
  }

  /** Nombre de triangles. */
  get triangles(): number {
    return (this.mesh.geometry.index?.count ?? 0) / 3;
  }
  place(p: THREE.Vector3, q: THREE.Quaternion): void {
    this.mesh.matrix.compose(p, q, ONE);
    this.mesh.matrixWorldNeedsUpdate = true;
  }
  /** Ses feux brillent comme ceux de la vraie. */
  light(): void {
    for (const { mat, to } of this.lamps) to.set(mat.emissive.r, mat.emissive.g, mat.emissive.b).multiplyScalar(mat.emissiveIntensity);
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  // ---------------------------------------------------------------- la forme

  private look(m: THREE.Material, glow: THREE.Vector3[]): Look | null {
    const q = m as THREE.MeshStandardMaterial;
    if (!m.visible || !m.colorWrite || m.blending === THREE.AdditiveBlending || !q.color) return null;
    // une vitre : sombre et lisse, comme on la voit du dehors
    if (m.transparent && m.opacity < 0.97) return { color: q.color.clone().multiplyScalar(0.25).lerp(NIGHT, 0.6), rough: 0.08, metal: 0, lamp: 0, tone: 0 };
    const e = q.emissive as THREE.Color | undefined;
    let lamp = 0;
    if (e && e.r + e.g + e.b > 0 && this.lamps.length < LAMPS) {
      this.lamps.push({ mat: q, to: glow[this.lamps.length] });
      lamp = this.lamps.length;
    }
    const color = q.color.clone().multiply(meanOf(q.map ?? null));
    return { color, tone: color.r + color.g + color.b > 0.3 ? 1 : 0, rough: clamp01(q.roughness ?? 0.6), metal: clamp01(q.metalness ?? 0), lamp };
  }

  private shape({ root, stuff }: Shown, glow: THREE.Vector3[]): THREE.BufferGeometry {
    root.updateMatrixWorld(true);
    const home = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const looks = new Map<THREE.Material, Look | null>();
    // chaque case de dix centimètres garde la place moyenne de ses points ; et un sommet par côté où ils regardent, pour que les arêtes restent nettes
    const spots = new Map<number, number>();
    const at: number[] = [];
    const many: number[] = [];
    const points = new Map<number, number>();
    const cell: number[] = [];
    const normal: number[] = [];
    const color: number[] = [];
    const look: number[] = [];
    const faces: number[] = [];
    const m = new THREE.Matrix4();
    const nm = new THREE.Matrix3();
    const [p, n] = [new THREE.Vector3(), new THREE.Vector3()];
    const put = (pos: THREE.BufferAttribute, nor: THREE.BufferAttribute | undefined, i: number, l: Look): number => {
      p.fromBufferAttribute(pos, i).applyMatrix4(m);
      if (nor) n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
      else n.set(0, 1, 0);
      const c = ((Math.round(p.x / CELL) + 64) & 127) | (((Math.round(p.y / CELL) + 64) & 127) << 7) | (((Math.round(p.z / CELL) + 64) & 127) << 14);
      let s = spots.get(c);
      if (s === undefined) {
        spots.set(c, (s = many.length));
        many.push(0);
        at.push(0, 0, 0);
      }
      many[s]++;
      at[3 * s] += p.x;
      at[3 * s + 1] += p.y;
      at[3 * s + 2] += p.z;
      const [ax, ay, az] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
      const face = ax >= ay && ax >= az ? (n.x > 0 ? 0 : 1) : ay >= az ? (n.y > 0 ? 2 : 3) : n.z > 0 ? 4 : 5;
      const key = c + 2097152 * (face + 8 * (l.tone + 2 * l.lamp));
      let v = points.get(key);
      if (v === undefined) {
        points.set(key, (v = cell.length));
        cell.push(s);
        normal.push(0, 0, 0);
        color.push(0, 0, 0, 0);
        look.push(0, 0, l.lamp);
      }
      normal[3 * v] += n.x;
      normal[3 * v + 1] += n.y;
      normal[3 * v + 2] += n.z;
      color[4 * v] += l.color.r;
      color[4 * v + 1] += l.color.g;
      color[4 * v + 2] += l.color.b;
      color[4 * v + 3]++;
      look[3 * v] += l.rough;
      look[3 * v + 1] += l.metal;
      return v;
    };
    const visit = (o: THREE.Object3D): void => {
      if (!o.visible) return;
      const q = o as THREE.Mesh;
      if (q.isMesh && q.layers.mask && !(q as THREE.InstancedMesh).isInstancedMesh && q.geometry?.getAttribute('position')) {
        m.multiplyMatrices(home, q.matrixWorld);
        nm.getNormalMatrix(m);
        const flip = m.determinant() < 0;
        const g = q.geometry;
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        const nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
        const index = g.index?.array;
        const all = index ? index.length : pos.count;
        const list = Array.isArray(q.material) ? g.groups.map((r) => ({ mat: (q.material as THREE.Material[])[r.materialIndex ?? 0], from: r.start, to: Math.min(all, r.start + r.count) })) : [{ mat: q.material, from: 0, to: all }];
        const end = Math.min(all, g.drawRange.start + g.drawRange.count);
        for (const { mat, from, to } of list) {
          if (!mat || stuff.cabin.has(mat) || stuff.works.has(mat)) continue;
          let l = looks.get(mat);
          if (l === undefined) looks.set(mat, (l = this.look(mat, glow)));
          if (!l) continue;
          for (let i = Math.max(from, g.drawRange.start); i + 2 < Math.min(to, end); i += 3) {
            const a = put(pos, nor, index ? index[i] : i, l);
            const b = put(pos, nor, index ? index[i + 1] : i + 1, l);
            const c = put(pos, nor, index ? index[i + 2] : i + 2, l);
            // un triangle plus petit qu'une case a disparu
            if (cell[a] === cell[b] || cell[b] === cell[c] || cell[a] === cell[c]) continue;
            if (flip) faces.push(a, c, b);
            else faces.push(a, b, c);
          }
        }
      }
      for (const c of o.children) visit(c);
    };
    visit(root);
    const nv = cell.length;
    const [P, N, C, L] = [new Float32Array(3 * nv), new Float32Array(3 * nv), new Float32Array(3 * nv), new Float32Array(3 * nv)];
    for (let v = 0; v < nv; v++) {
      const s = cell[v];
      const k = 1 / (color[4 * v + 3] || 1);
      const d = Math.hypot(normal[3 * v], normal[3 * v + 1], normal[3 * v + 2]) || 1;
      for (let i = 0; i < 3; i++) {
        P[3 * v + i] = at[3 * s + i] / many[s];
        N[3 * v + i] = normal[3 * v + i] / d;
        C[3 * v + i] = color[4 * v + i] * k;
      }
      L[3 * v] = Math.max(0.12, look[3 * v] * k);
      L[3 * v + 1] = look[3 * v + 1] * k;
      L[3 * v + 2] = look[3 * v + 2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    g.setAttribute('color', new THREE.BufferAttribute(C, 3));
    g.setAttribute('aLook', new THREE.BufferAttribute(L, 3));
    g.setIndex(nv > 65535 ? new THREE.BufferAttribute(new Uint32Array(faces), 1) : new THREE.BufferAttribute(new Uint16Array(faces), 1));
    g.computeBoundingSphere();
    return g;
  }
}
const ONE = new THREE.Vector3(1, 1, 1);
const NIGHT = new THREE.Color(0.012, 0.014, 0.017);
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
