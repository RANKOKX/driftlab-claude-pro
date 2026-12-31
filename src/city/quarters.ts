import * as THREE from 'three';
import type { SoupGrid } from './soup';

/**
 * Niveaux de détail de la ville et de la campagne. Près de la voiture, chaque quartier de 260 m garde tout son dessin. Plus loin, il est remplacé
 * par une version où ce qui ne ferait pas deux pixels (garde-corps, bordures, corniches, poteaux) a disparu et où les collines sont maillées plus
 * large. Très loin, seize quartiers simplifiés ne font plus qu'un seul maillage, donc un seul ordre de dessin.
 */

const BLOCK = 4; // quartiers par côté d'un grand bloc
const EDGE = 25; // m, hystérésis : un quartier ne clignote pas quand on roule sur la limite

interface Zone {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
interface Quarter extends Zone {
  full: THREE.Mesh;
  lite: THREE.Mesh | null;
  fine: boolean;
}
interface Block extends Zone {
  all: Quarter[];
  whole: THREE.Mesh | null;
  split: boolean;
}

const away = (q: Zone, x: number, z: number): number => Math.hypot(Math.max(q.x0 - x, x - q.x1, 0), Math.max(q.z0 - z, z - q.z1, 0));

export class Quarters {
  readonly meshes: THREE.Mesh[] = [];
  /** Dessins complets, pour les cartes d'ombre. */
  readonly full: THREE.BufferGeometry[] = [];
  private readonly blocks: Block[] = [];
  private at = { x: 1e9, z: 1e9, r: 0 };

  /** @param thin épaisseur (m) sous laquelle une face disparaît au loin. @param coarse maille (m) des terrains simplifiés, 0 : aucun terrain. */
  constructor(grid: SoupGrid, material: THREE.Material, thin: number, coarse: number) {
    const by = new Map<string, Block>();
    for (const [key, soup] of grid.cells) {
      if (soup.empty) continue;
      const g = soup.build();
      this.full.push(g);
      g.computeBoundingBox();
      const b = g.boundingBox!;
      const mesh = (geo: THREE.BufferGeometry): THREE.Mesh => {
        const m = new THREE.Mesh(geo, material);
        m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false;
        m.receiveShadow = true;
        this.meshes.push(m);
        return m;
      };
      const small = simplify(g, thin, coarse);
      const q: Quarter = { x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z, full: mesh(g), lite: small ? mesh(small) : null, fine: true };
      const [i, j] = key.split(',').map((n) => Math.floor(Number(n) / BLOCK));
      const k = `${i},${j}`;
      const o = by.get(k);
      if (o) o.all.push(q);
      else by.set(k, { x0: 0, x1: 0, z0: 0, z1: 0, all: [q], whole: null, split: true });
    }
    for (const b of by.values()) {
      b.x0 = Math.min(...b.all.map((q) => q.x0));
      b.x1 = Math.max(...b.all.map((q) => q.x1));
      b.z0 = Math.min(...b.all.map((q) => q.z0));
      b.z1 = Math.max(...b.all.map((q) => q.z1));
      const lite = b.all.flatMap((q) => (q.lite ? [q.lite.geometry] : []));
      if (lite.length > 1) {
        const m = new THREE.Mesh(join(lite), material);
        m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false;
        m.receiveShadow = true;
        this.meshes.push(m);
        b.whole = m;
      }
      this.blocks.push(b);
    }
  }

  /** Choisit la finesse de chaque quartier d'après la distance. @param r rayon (m) du dessin complet autour de la caméra. */
  update(x: number, z: number, r: number): void {
    const { at } = this;
    if (r === at.r && Math.hypot(x - at.x, z - at.z) < 10) return;
    this.at = { x, z, r };
    for (const b of this.blocks) {
      const d = away(b, x, z);
      b.split = !b.whole || d < r + (b.split ? EDGE : 0);
      if (b.whole) b.whole.visible = !b.split;
      for (const q of b.all) {
        if (b.split) q.fine = away(q, x, z) < r + (q.fine ? EDGE : 0);
        q.full.visible = b.split && q.fine;
        if (q.lite) q.lite.visible = b.split && !q.fine;
      }
    }
  }
}

/** Assemble des maillages de même nature en un seul. */
function join(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const total = list.reduce((n, g) => n + g.getAttribute('position').count, 0);
  for (const name of Object.keys(list[0].attributes)) {
    const size = list[0].getAttribute(name).itemSize;
    const a = new Float32Array(total * size);
    let at = 0;
    for (const g of list) {
      const src = g.getAttribute(name).array as Float32Array;
      a.set(src, at);
      at += src.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(a, size));
  }
  const n = list.reduce((k, g) => k + g.index!.count, 0);
  const idx = total > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  let [at, base] = [0, 0];
  for (const g of list) {
    const src = g.index!.array;
    for (let i = 0; i < src.length; i++) idx[at + i] = src[i] + base;
    at += src.length;
    base += g.getAttribute('position').count;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

/**
 * Version lointaine d'un quartier : les faces plus minces que `thin` disparaissent ; les terrains de campagne (repérés par leur marquage négatif)
 * sont remaillés à `coarse` mètres, sur des sommets déjà existants, donc à leur vraie hauteur.
 */
function simplify(g: THREE.BufferGeometry, thin: number, coarse: number): THREE.BufferGeometry | null {
  const P = g.getAttribute('position').array as Float32Array;
  const idx = g.index!.array;
  const road = coarse ? (g.getAttribute('aRoad') as THREE.BufferAttribute | undefined) : undefined;
  const sol = road ? (g.getAttribute('aSol').array as Float32Array) : null;
  const R = road?.array as Float32Array | undefined;
  const n = P.length / 3;
  // sommets de terrain regroupés par case : le premier rencontré près du centre représente les autres
  const chief = new Int32Array(n).fill(-1);
  if (R && sol) {
    const best = new Map<number, number>();
    const far = new Float32Array(n);
    // cases calées sur le coin des tuiles : leurs bords gardent les mêmes sommets des deux côtés, donc aucun jour
    let [x0, z0] = [Infinity, Infinity];
    for (let i = 0; i < n; i++) if (R[4 * i + 3] < 0) (x0 = Math.min(x0, P[3 * i])), (z0 = Math.min(z0, P[3 * i + 2]));
    const at = (x: number, o: number): number => Math.round((x - o) / coarse);
    const key = (i: number): number => (at(P[3 * i], x0) * 4096 + at(P[3 * i + 2], z0)) * 8 + sol[2 * i];
    for (let i = 0; i < n; i++) {
      if (R[4 * i + 3] >= 0) continue;
      const [x, z] = [P[3 * i], P[3 * i + 2]];
      // une jupe pend sous son bord : à distance égale, c'est le sommet du haut qui compte
      far[i] = Math.hypot(x - x0 - at(x, x0) * coarse, z - z0 - at(z, z0) * coarse) - 0.02 * P[3 * i + 1];
      const k = key(i);
      const b = best.get(k);
      if (b === undefined || far[i] < far[b]) best.set(k, i);
    }
    for (let i = 0; i < n; i++) if (R[4 * i + 3] < 0) chief[i] = best.get(key(i))!;
  }
  const keep: number[] = [];
  for (let i = 0; i < idx.length; i += 3) {
    let [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
    if (chief[a] >= 0 && chief[b] >= 0 && chief[c] >= 0) {
      [a, b, c] = [chief[a], chief[b], chief[c]];
      if (a === b || b === c || a === c) continue;
      // un regroupement peut retourner une face : on la laisse, le terrain est vu d'en haut
      if (!up(P, a, b, c)) [b, c] = [c, b];
    } else if (height(P, a, b, c) < thin) continue;
    keep.push(a, b, c);
  }
  if (!keep.length) return null;
  // on ne garde que les sommets qui servent
  const to = new Int32Array(n).fill(-1);
  const from: number[] = [];
  for (let i = 0; i < keep.length; i++) {
    const v = keep[i];
    if (to[v] < 0) to[v] = from.push(v) - 1;
    keep[i] = to[v];
  }
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(g.attributes)) {
    const src = g.getAttribute(name);
    const s = src.itemSize;
    const a = new Float32Array(from.length * s);
    const o = src.array as Float32Array;
    from.forEach((v, i) => {
      for (let k = 0; k < s; k++) a[i * s + k] = o[v * s + k];
      // terrain simplifié : un peu plus bas, pour ne jamais recouvrir une route
      if (name === 'position' && chief[v] >= 0) a[i * s + 1] -= 0.45;
    });
    out.setAttribute(name, new THREE.BufferAttribute(a, s));
  }
  out.setIndex(new THREE.BufferAttribute(from.length > 65535 ? new Uint32Array(keep) : new Uint16Array(keep), 1));
  out.computeBoundingSphere();
  return out;
}

const up = (P: Float32Array, a: number, b: number, c: number): boolean => (P[3 * b + 2] - P[3 * a + 2]) * (P[3 * c] - P[3 * a]) - (P[3 * b] - P[3 * a]) * (P[3 * c + 2] - P[3 * a + 2]) >= 0;

/** Plus petite hauteur d'un triangle (m) : l'épaisseur de ce qu'il dessine. */
function height(P: Float32Array, a: number, b: number, c: number): number {
  const [ux, uy, uz] = [P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]];
  const [vx, vy, vz] = [P[3 * c] - P[3 * a], P[3 * c + 1] - P[3 * a + 1], P[3 * c + 2] - P[3 * a + 2]];
  const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  return area / Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(vx - ux, vy - uy, vz - uz), 1e-9);
}
