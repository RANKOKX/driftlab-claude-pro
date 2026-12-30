import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const Y = new THREE.Vector3(0, 1, 0);

/** Fusionne des géométries (toutes converties en non-indexées avec position/normal/uv). */
export function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared = list.map((g) => {
    let n = g.index ? g.toNonIndexed() : g;
    if (!n.getAttribute('uv')) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.getAttribute('position').count * 2), 2));
    if (!n.getAttribute('normal')) n.computeVertexNormals();
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
    return n;
  });
  const out = mergeGeometries(prepared, false);
  if (!out) throw new Error('fusion de géométries impossible');
  return out;
}

/** Oriente l'axe Y d'une géométrie vers l'axe demandé. */
export function along(g: THREE.BufferGeometry, axis: 'x' | 'y' | 'z'): THREE.BufferGeometry {
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  return g;
}

export const at = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0): THREE.BufferGeometry => g.translate(x, y, z);

export function cyl(r: number, h: number, axis: 'x' | 'y' | 'z' = 'y', seg = 24, r2 = r): THREE.BufferGeometry {
  return along(new THREE.CylinderGeometry(r2, r, h, seg, 1, false), axis);
}

/** Cylindre (ou cône tronqué) entre deux points. */
export function tubeBetween(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 12, r2 = r): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r2, r, len, seg, 1, false);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, dir.clone().normalize()));
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  return g.translate(mid.x, mid.y, mid.z);
}

export const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

export function sphere(r: number, x = 0, y = 0, z = 0, seg = 16): THREE.BufferGeometry {
  return new THREE.SphereGeometry(r, seg, Math.max(8, seg >> 1)).translate(x, y, z);
}

export function box(w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

/** Boîte aux arêtes arrondies (extrusion d'un rectangle arrondi + biseau). */
export function roundedBox(w: number, h: number, d: number, r = 0.01, seg = 3): THREE.BufferGeometry {
  const rr = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4);
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + rr, y);
  s.lineTo(x + w - rr, y);
  s.quadraticCurveTo(x + w, y, x + w, y + rr);
  s.lineTo(x + w, y + h - rr);
  s.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  s.lineTo(x + rr, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - rr);
  s.lineTo(x, y + rr);
  s.quadraticCurveTo(x, y, x + rr, y);
  const bevel = Math.min(rr * 0.6, d / 4);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(d - 2 * bevel, 1e-3), bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: seg, curveSegments: 4 });
  g.translate(0, 0, -(d - 2 * bevel) / 2);
  return g;
}

/** Engrenage droit à dents trapézoïdales, axe Z, épaisseur `width` centrée. */
export function gearGeometry(teeth: number, module: number, width: number, bore = 0.008, hub = 0): THREE.BufferGeometry {
  const rp = (teeth * module) / 2;
  const rt = rp + module; // tête
  const rr = rp - 1.25 * module; // pied
  const pts: THREE.Vector2[] = [];
  const pitch = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * pitch;
    const q = [-0.5, -0.30, -0.17, 0.17, 0.30, 0.5];
    const r = [rr, rr, rt, rt, rr, rr];
    for (let k = 0; k < 6; k++) pts.push(new THREE.Vector2(Math.cos(a + q[k] * pitch) * r[k], Math.sin(a + q[k] * pitch) * r[k]));
  }
  const shape = new THREE.Shape(pts);
  const hole = new THREE.Path();
  hole.absarc(0, 0, bore, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 6 });
  g.translate(0, 0, -width / 2);
  if (hub > 0) return merge([g, along(new THREE.CylinderGeometry(hub, hub, width * 1.5, 20), 'z')]);
  return g;
}

/** Ressort hélicoïdal de longueur unitaire le long de Y (à mettre à l'échelle en Y). */
export function helixSpring(radius: number, wire: number, coils: number, seg = 160): THREE.BufferGeometry {
  class Helix extends THREE.Curve<THREE.Vector3> {
    constructor() {
      super();
    }
    getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
      const a = t * coils * Math.PI * 2;
      return target.set(Math.cos(a) * radius, t * 0.94 + 0.03, Math.sin(a) * radius);
    }
  }
  return new THREE.TubeGeometry(new Helix(), seg * coils, wire, 8, false);
}

/** Arbre cannelé (section à N cannelures) pour qu'une rotation soit visible. */
export function flutedShaft(radius: number, length: number, flutes = 8, axis: 'x' | 'y' | 'z' = 'y'): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const n = flutes * 4;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = i % 4 === 1 || i % 4 === 2 ? radius : radius * 0.82;
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: length, bevelEnabled: false });
  g.translate(0, 0, -length / 2); // axe Z centré
  g.rotateX(-Math.PI / 2); // Z -> Y
  return along(g, axis);
}

export function setUV(g: THREE.BufferGeometry, scale = 1): THREE.BufferGeometry {
  // projection triplanaire simple pour donner des UV aux primitives dépourvues
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    if (ax >= ay && ax >= az) (uv[i * 2] = pos.getZ(i) * scale), (uv[i * 2 + 1] = pos.getY(i) * scale);
    else if (ay >= az) (uv[i * 2] = pos.getX(i) * scale), (uv[i * 2 + 1] = pos.getZ(i) * scale);
    else (uv[i * 2] = pos.getX(i) * scale), (uv[i * 2 + 1] = pos.getY(i) * scale);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Un sommet sans normale donnerait un pixel sans valeur : il prend celle d'une de ses faces, ou la verticale. */
export function mendNormals(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const P = g.getAttribute('position');
  const N = g.getAttribute('normal');
  if (!P || !N) return g;
  const bad = new Set<number>();
  for (let i = 0; i < N.count; i++) if (!(Math.hypot(N.getX(i), N.getY(i), N.getZ(i)) > 0.2)) bad.add(i);
  if (!bad.size) return g;
  for (const i of bad) N.setXYZ(i, 0, 1, 0);
  const idx = g.index;
  const n = idx ? idx.count : P.count;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t + 2 < n; t += 3) {
    const k = idx ? [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)] : [t, t + 1, t + 2];
    if (!k.some((i) => bad.has(i))) continue;
    a.fromBufferAttribute(P, k[0]);
    b.fromBufferAttribute(P, k[1]).sub(a);
    c.fromBufferAttribute(P, k[2]).sub(a);
    b.cross(c);
    if (b.lengthSq() < 1e-14) continue;
    b.normalize();
    for (const i of k) if (bad.has(i)) N.setXYZ(i, b.x, b.y, b.z);
  }
  N.needsUpdate = true;
  return g;
}

export function geometryStats(g: THREE.BufferGeometry): { box: THREE.Box3; vertices: number; finite: boolean } {
  g.computeBoundingBox();
  const p = g.getAttribute('position');
  let finite = true;
  for (let i = 0; i < p.count * 3; i++) if (!Number.isFinite((p.array as Float32Array)[i])) finite = false;
  return { box: g.boundingBox!.clone(), vertices: p.count, finite };
}
