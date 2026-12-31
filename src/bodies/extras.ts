import * as THREE from 'three';
import { clamp, smoothstep } from '../sim/math';
import type { KitId, TopId } from '../garage/parts';
import type { Design, PartId } from './build';
import type { BodySurface, Vtx } from './surface';

/** Accessoires montés au garage : kit carrosserie, équipement de toit, arceau. Tout est taillé aux cotes de la carrosserie choisie. */
export type ExtraMat = 'kit' | 'rivet' | 'noir' | 'alu' | 'gomme' | 'phare' | 'planche' | 'bande' | 'bidon' | 'arceau';
export interface Extra {
  mat: ExtraMat;
  geo: THREE.BufferGeometry;
  part: PartId;
}

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const mirror = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const q = g.index ? g.toNonIndexed() : g.clone();
  const p = q.getAttribute('position') as THREE.BufferAttribute;
  const n = q.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    p.setZ(i, -p.getZ(i));
    n.setZ(i, -n.getZ(i));
  }
  // sens des faces retourné
  for (const a of [p, n]) {
    const d = a.array as Float32Array;
    for (let t = 0; t < p.count; t += 3) for (let k = 0; k < 3; k++) [d[3 * (t + 1) + k], d[3 * (t + 2) + k]] = [d[3 * (t + 2) + k], d[3 * (t + 1) + k]];
  }
  return q;
};
/** Profil fermé balayé le long d'une suite de sections : chaque section donne la même quantité de points. */
function sweep(rings: THREE.Vector3[][], caps = true): THREE.BufferGeometry {
  const m = rings[0].length;
  const pos: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): void => void [a, b, c, a, c, d].forEach((q) => pos.push(q.x, q.y, q.z));
  for (let i = 1; i < rings.length; i++) for (let k = 0; k < m; k++) quad(rings[i - 1][k], rings[i - 1][(k + 1) % m], rings[i][(k + 1) % m], rings[i][k]);
  if (caps)
    for (const [r, flip] of [[rings[0], true], [rings[rings.length - 1], false]] as const)
      for (let k = 1; k < m - 1; k++) {
        const t = flip ? [r[0], r[k + 1], r[k]] : [r[0], r[k], r[k + 1]];
        for (const q of t) pos.push(q.x, q.y, q.z);
      }
  // sections données dans un sens ou dans l'autre : on retourne les faces si le volume ressort négatif
  let vol = 0;
  for (let i = 0; i < pos.length; i += 9) vol += pos[i] * (pos[i + 4] * pos[i + 8] - pos[i + 7] * pos[i + 5]) - pos[i + 1] * (pos[i + 3] * pos[i + 8] - pos[i + 6] * pos[i + 5]) + pos[i + 2] * (pos[i + 3] * pos[i + 7] - pos[i + 6] * pos[i + 4]);
  if (caps && vol < 0) for (let i = 0; i < pos.length; i += 9) for (let k = 3; k < 6; k++) [pos[i + k], pos[i + k + 3]] = [pos[i + k + 3], pos[i + k]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const tube = (pts: THREE.Vector3[], r: number, seg = 40, tension = 0.1): THREE.BufferGeometry => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', tension), seg, r, 12);

/** Bord bas de la caisse, de l'avant à l'arrière, côté droit. */
const hem = (S: BodySurface): Vtx[] => S.lower.p.slice(0, S.lower.cols);

function blade(points: Vtx[], out: (v: Vtx) => number, thick: number, drop: number): THREE.BufferGeometry | null {
  if (points.length < 2) return null;
  const rings = points.map((q) => {
    const l = Math.hypot(q.nx, q.nz) || 1;
    const [nx, nz] = [q.nx / l, q.nz / l];
    const o = out(q);
    const y = q.y - drop;
    const at = (d: number, h: number): THREE.Vector3 => V(q.x + nx * d, y + h, Math.max(q.z + nz * d, 0));
    return [at(-0.06, 0), at(o, 0), at(o * 0.98, thick * 0.55), at(-0.01, thick), at(-0.06, thick)];
  });
  return sweep(rings);
}

export function kit(d: Design, S: BodySurface, id: KitId): Extra[] {
  const out: Extra[] = [];
  if (id === 'aucun') return out;
  const s = S.s;
  const both = (mat: ExtraMat, geo: THREE.BufferGeometry | null, part: PartId = 'caisse'): void => {
    if (!geo) return;
    out.push({ mat, geo, part }, { mat, geo: mirror(geo), part });
  };
  const edge = hem(S);
  // ---- lame avant : suit le contour du bouclier au ras du sol
  const nose = edge.filter((q) => q.x > s.archF + 0.05);
  both('kit', blade(nose, (q) => 0.03 + 0.045 * smoothstep(s.archF, s.archF + 0.35, q.x), 0.018, 0.012), 'bouclierAV');
  const wing = nose[Math.floor(nose.length * 0.72)];
  if (wing) both('kit', sweep([0, 1].map((k) => [[0.02, -0.01], [-0.17, -0.01], [-0.15, 0.085], [0, 0.03]].map(([x, y]) => V(wing.x + x, wing.y + y, wing.z + 0.012 + 0.01 * k)))), 'bouclierAV');
  if (id === 'lame') return out;
  // ---- bas de caisse
  const sill = edge.filter((q) => q.x < -(s.archF + 0.06) && q.x > -s.wb + s.archR + 0.06 && q.z > 0.4);
  both('kit', blade(sill, (q) => 0.045 + 0.02 * smoothstep(-(s.archF + 0.5), -s.wb + s.archR, q.x), 0.05, 0.02));
  if (sill.length > 3) {
    const q = sill[sill.length - 1];
    both('kit', sweep([0, 1].map((k) => [[0.16, 0.02], [0, 0.02], [-0.02, 0.12], [0.02, 0.12]].map(([x, y]) => V(q.x + x, q.y + y, q.z + 0.03 + 0.012 * k)))));
  }
  // ---- diffuseur : plan incliné qui rejoint le bord du bouclier arrière en suivant sa courbe, et ailettes dessous
  {
    const rear = edge.filter((q) => q.x < -s.wb - 0.3 * s.archR).sort((a, b) => a.z - b.z);
    /** Bord bas du bouclier à cette distance de l'axe. */
    const lip = (z: number): [number, number] => {
      const i = Math.max(1, rear.findIndex((q) => q.z >= Math.abs(z)));
      const [a, b] = [rear[i - 1], rear[i]];
      const t = clamp((Math.abs(z) - a.z) / Math.max(b.z - a.z, 1e-4), 0, 1);
      return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
    };
    if (rear.length > 3) {
      const x0 = Math.min(S.xr + 0.55, -s.wb - s.archR * 0.55);
      const w = Math.min(0.62, S.half * 0.66);
      const y0 = s.gc - 0.03;
      const n = 14;
      const sheet = sweep(Array.from({ length: n + 1 }, (_, k) => {
        const z = -w + (2 * w * k) / n;
        const [x, y] = lip(z);
        return [V(x0, y0, z), V(x0, y0 + 0.012, z), V(x + 0.012, y - 0.002, z), V(x + 0.004, y - 0.016, z)];
      }));
      out.push({ mat: 'kit', geo: sheet, part: 'bouclierAR' });
      for (const e of [-0.9, -0.54, -0.18, 0.18, 0.54, 0.9]) {
        const z = e * w;
        const [x, y] = lip(z);
        const f = sweep([0, 1].map((k) => [V(x0 + 0.05, y0 + 0.006, z + 0.009 * (k - 0.5)), V(x0 + 0.08, y0 - 0.014, z + 0.009 * (k - 0.5)), V(x + 0.03, y - 0.075, z + 0.009 * (k - 0.5)), V(x + 0.006, y - 0.01, z + 0.009 * (k - 0.5))]));
        out.push({ mat: 'kit', geo: f, part: 'bouclierAR' });
      }
    }
  }
  if (id !== 'large') return out;
  // ---- élargisseurs rivetés : une arche par roue, collée au flanc
  for (const [cx, R, r] of [[0, s.archF, s.rF], [-s.wb, s.archR, s.rR]] as const) {
    const cy = r - 0.02;
    const low = Math.asin(clamp((s.gc + 0.02 - cy) / (R + 0.03), -0.6, 0.2));
    const rings: THREE.Vector3[][] = [];
    const n = 44;
    const skin = (x: number, y: number): number => S.onSide(x, Math.min(y, S.shoulder(x) - 0.02)).z;
    for (let i = 0; i <= n; i++) {
      const t = low + ((Math.PI - 2 * low) * i) / n;
      const at = (k: number, z: number): THREE.Vector3 => {
        const x = cx + Math.cos(t) * k;
        const y = cy + Math.sin(t) * k;
        return V(x, y, skin(cx + Math.cos(t) * (R + 0.05), cy + Math.sin(t) * (R + 0.05)) + z);
      };
      rings.push([at(R - 0.012, -0.05), at(R - 0.014, 0.05), at(R + 0.006, 0.056), at(R + 0.045, 0.034), at(R + 0.085, 0.008), at(R + 0.085, -0.03)]);
    }
    both('kit', sweep(rings));
    const heads: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      const t = low + 0.12 + ((Math.PI - 2 * low - 0.24) * i) / 8;
      const [x, y] = [cx + Math.cos(t) * (R + 0.066), cy + Math.sin(t) * (R + 0.066)];
      heads.push(new THREE.SphereGeometry(0.0075, 10, 6).translate(x, y, skin(cx + Math.cos(t) * (R + 0.05), cy + Math.sin(t) * (R + 0.05)) + 0.021));
    }
    for (const h of heads) both('rivet', h.index ? h.toNonIndexed() : h);
  }
  return out;
}

/** Équipement de toit. */
export function topGear(S: BodySurface, id: TopId): Extra[] {
  const out: Extra[] = [];
  if (!id) return out;
  const s = S.s;
  const add = (mat: ExtraMat, geo: THREE.BufferGeometry): void => void out.push({ mat, geo, part: 'caisse' });
  const half = S.half - Math.max(s.hipF, s.hipR) - s.lean - s.ledge - s.tumble - 0.08;
  const roof = (x: number): number => S.roofY(clamp(x, s.roofEnd, s.header));
  const [a, b] = [s.header - 0.22, s.roofEnd + 0.16];
  const L = a - b;
  if (id === 'rampe') {
    const x = s.header - 0.05;
    const y = roof(x) + 0.075;
    const w = Math.min(half * 0.9, 0.62);
    add('noir', new THREE.BoxGeometry(0.075, 0.075, 2 * w).translate(x, y, 0));
    for (const e of [-1, 1]) add('noir', new THREE.BoxGeometry(0.03, 0.09, 0.02).translate(x - 0.02, y - 0.045, e * w * 0.86));
    const n = 8;
    for (let i = 0; i < n; i++) add('phare', new THREE.CylinderGeometry(0.03, 0.03, 0.012, 18).rotateZ(Math.PI / 2).translate(x + 0.039, y, -w * 0.9 + (1.8 * w * i) / (n - 1)));
    return out;
  }
  // deux barres en travers, sur quatre pieds
  const span = Math.min(L * 0.66, 0.95);
  const mid = (a + b) / 2;
  const xs = [mid + span / 2, mid - span / 2];
  const deck = Math.max(...xs.map(roof)) + 0.095;
  for (const x of xs) {
    add('alu', new THREE.CapsuleGeometry(0.014, 2 * half + 0.06, 6, 12).rotateX(Math.PI / 2).scale(1.8, 1, 1).translate(x, deck, 0));
    for (const e of [-1, 1]) add('noir', tube([V(x, deck - 0.004, e * (half - 0.06)), V(x, (deck + roof(x)) / 2, e * (half - 0.02)), V(x, roof(x) - 0.028, e * (half + 0.03))], 0.017, 10));
  }
  if (id === 'coffre') {
    const g = new THREE.SphereGeometry(1, 40, 22);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const [lx, ly, lz] = [Math.min(0.98, L * 0.62), 0.185, 0.39];
    for (let i = 0; i < p.count; i++) {
      const sq = (v: number, k: number): number => Math.sign(v) * Math.pow(Math.abs(v), k);
      const u = sq(p.getX(i), 0.62);
      const v = sq(p.getY(i), 0.5);
      const w = sq(p.getZ(i), 0.55);
      const taper = 1 - 0.28 * smoothstep(0.1, 1, u);
      p.setXYZ(i, u * lx, v > 0 ? v * ly * (0.72 + 0.28 * smoothstep(1, -0.2, u)) : v * ly * 0.42, w * lz * taper);
    }
    g.computeVertexNormals();
    add('noir', g.toNonIndexed().translate(mid, deck + 0.095, 0.12));
    add('alu', new THREE.BoxGeometry(2 * lx * 0.7, 0.006, 0.012).translate(mid, deck + 0.1, 0.12 + lz * 0.99));
  } else if (id === 'galerie') {
    const [lx, lz] = [Math.min(L * 0.92, 1.7), 2 * half + 0.05];
    for (const h of [0.02, 0.13]) add('noir', tube([V(mid + lx / 2, deck + h, 0), V(mid + lx / 2, deck + h, lz / 2), V(mid - lx / 2, deck + h, lz / 2), V(mid - lx / 2, deck + h, -lz / 2), V(mid + lx / 2, deck + h, -lz / 2), V(mid + lx / 2, deck + h, 0)], 0.012, 90, 0.02));
    for (let i = 0; i <= 8; i++) add('noir', new THREE.BoxGeometry(0.03, 0.012, lz).translate(mid - lx / 2 + (lx * i) / 8, deck + 0.018, 0));
    for (const e of [-1, 1]) for (let i = 0; i <= 5; i++) add('noir', new THREE.CylinderGeometry(0.008, 0.008, 0.12, 8).translate(mid - lx / 2 + (lx * i) / 5, deck + 0.075, (e * lz) / 2));
    const R = s.rR * 0.92;
    add('gomme', new THREE.TorusGeometry(R - 0.09, 0.09, 14, 40).rotateX(Math.PI / 2).translate(mid - lx / 2 + R + 0.04, deck + 0.12, 0));
    add('alu', new THREE.CylinderGeometry(R - 0.13, R - 0.11, 0.09, 32).translate(mid - lx / 2 + R + 0.04, deck + 0.1, 0));
    for (const z of [-0.18, 0.02]) add('bidon', new THREE.BoxGeometry(0.34, 0.36, 0.15).translate(mid + lx / 2 - 0.26, deck + 0.21, z + 0.1));
  } else if (id === 'surf') {
    for (const [z, k, m] of [[-0.24, 1, 'planche'], [0.26, 0.94, 'bidon']] as const) {
      const g = new THREE.SphereGeometry(1, 44, 14);
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      const [lx, lz] = [1.08 * k, 0.25 * k];
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i);
        const w = p.getZ(i);
        const width = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.6)), 0.55) / Math.max(Math.sqrt(1 - u * u), 0.05);
        p.setXYZ(i, u * lx, p.getY(i) * 0.034 + 0.16 * Math.pow(Math.max(u, 0), 3) + 0.03 * Math.pow(Math.max(-u, 0), 3), w * lz * Math.min(width, 1.6));
      }
      g.computeVertexNormals();
      add(m, g.toNonIndexed().translate(mid + 0.05, deck + 0.05, z));
      add('bande', new THREE.BoxGeometry(1.6 * k, 0.004, 0.03).translate(mid + 0.02, deck + 0.086, z));
      const fin = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.13, 0), new THREE.Vector2(-0.05, 0.17), new THREE.Vector2(-0.07, 0.15)]);
      add('noir', new THREE.ExtrudeGeometry(fin, { depth: 0.008, bevelEnabled: false }).translate(mid - 0.82 * k, deck + 0.075, z - 0.004));
    }
    for (const x of xs) add('bande', new THREE.BoxGeometry(0.035, 0.006, 1.1).translate(x, deck + 0.095, 0));
  }
  return out;
}

/** Arceau à six points : arche derrière les sièges, montants le long du pare-brise, croix, jambes de force. */
export function rollCage(d: Design, S: BodySurface, eye: [number, number, number], floor: number): Extra[] {
  const s = S.s;
  const out: Extra[] = [];
  const open = d.rear === 'cabriolet';
  const top = S.half - Math.max(s.hipF, s.hipR) - s.lean - s.ledge - s.tumble - 0.13;
  const wide = S.half - Math.max(s.hipF, s.hipR) - s.tuck - 0.17;
  const xb = eye[0] - 0.46;
  const roof = (x: number): number => (open ? Math.min(S.roofY(clamp(x, s.roofEnd, s.header)), eye[1] + 0.2) : S.roofY(clamp(x, s.roofEnd, s.header)) - 0.075);
  const belt = s.sh[2];
  const R = 0.0205;
  const add = (pts: THREE.Vector3[], tension = 0.08, r = R): void => void out.push({ mat: 'arceau', geo: tube(pts, r, 60, tension), part: 'caisse' });
  // devant les yeux : tubes plus fins, plaqués au montant et à la traverse du pare-brise
  const slim = 0.0155;
  // arche principale
  add([V(xb, floor, -wide), V(xb, belt, -wide), V(xb, roof(xb) - 0.06, -top), V(xb, roof(xb), -top + 0.09), V(xb, roof(xb), top - 0.09), V(xb, roof(xb) - 0.06, top), V(xb, belt, wide), V(xb, floor, wide)]);
  const at = (y: number, z: number): THREE.Vector3 => V(xb, y, z);
  add([at(floor + 0.08, -wide), at(roof(xb) - 0.08, top - 0.04)]);
  add([at(floor + 0.08, wide), at(roof(xb) - 0.08, -top + 0.04)]);
  add([at(eye[1] - 0.17, -wide), at(eye[1] - 0.17, wide)]);
  for (const e of [-1, 1]) {
    if (!open) {
      const xh = s.header + 0.03;
      add([V(xb, roof(xb) - 0.03, e * (top - 0.02)), V(xh, roof(xh) + 0.012, e * (top - 0.02)), V(s.cowl - 0.1, belt + 0.02, e * (wide + 0.06)), V(s.cowl - 0.14, floor, e * (wide + 0.03))], 0.05, slim);
      add([V(xb, floor + 0.3, e * wide), V(s.cowl - 0.2, floor + 0.12, e * wide)]);
    }
    const xr = d.engine === 'central' || d.rear === 'benne' ? xb - 0.05 : Math.max(-s.wb - 0.05, xb - 0.95);
    if (xr < xb - 0.2) add([V(xb, roof(xb) - 0.06, e * (top - 0.05)), V(xr, Math.max(floor + 0.3, 2 * s.rR), e * wide * 0.8)]);
  }
  if (!open) add([V(s.header + 0.03, roof(s.header) + 0.012, -top + 0.03), V(s.header + 0.03, roof(s.header) + 0.02, 0), V(s.header + 0.03, roof(s.header) + 0.012, top - 0.03)], 0.08, slim);
  return out;
}
