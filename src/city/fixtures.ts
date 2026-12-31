import * as THREE from 'three';
import { FACADES as F, FREEWAY, HILLS_Z, RIVER, groundHeight, type CityPlan, type PropAt } from './layout';
import { Kit } from './kit';
import type { Soup, SoupGrid } from './soup';
import { placed, rigid } from './warp';

type V3 = [number, number, number];

function mat(s: Soup, hex: number, k = 1, layer: number = F.mur, seed = 3): Soup {
  s.color(hex, k);
  s.data[0] = layer;
  s.data[1] = seed;
  s.data[2] = s.data[3] = 4;
  return s;
}

/** Cylindre (ou cône) vertical, avec ou sans dessus. */
function cyl(s: Soup, x: number, y: number, z: number, r0: number, r1: number, h: number, seg = 14, cap = true, uv = 0.25): void {
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const b = ((i + 1) / seg) * Math.PI * 2;
    const [ca, sa, cb, sb] = [Math.cos(a), -Math.sin(a), Math.cos(b), -Math.sin(b)];
    const u0 = i * ((2 * Math.PI * r0) / seg) * uv;
    const u1 = (i + 1) * ((2 * Math.PI * r0) / seg) * uv;
    const i0 = s.vertex([x + ca * r0, y, z + sa * r0], [ca, 0, sa], u0, 0);
    s.vertex([x + cb * r0, y, z + sb * r0], [cb, 0, sb], u1, 0);
    s.vertex([x + cb * r1, y + h, z + sb * r1], [cb, 0, sb], u1, h * uv);
    s.vertex([x + ca * r1, y + h, z + sa * r1], [ca, 0, sa], u0, h * uv);
    s.face(i0, i0 + 1, i0 + 2);
    s.face(i0, i0 + 2, i0 + 3);
    if (cap && r1 > 0.02) s.tri([x + ca * r1, y + h, z + sa * r1], [x + cb * r1, y + h, z + sb * r1], [x, y + h, z]);
  }
}
/** Poutre carrée entre deux points. */
function beam(s: Soup, a: V3, b: V3, t: number): void {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const L = d.length();
  d.divideScalar(L);
  const u = new THREE.Vector3(0, 1, 0).cross(d);
  if (u.lengthSq() < 1e-4) u.set(1, 0, 0);
  u.normalize().multiplyScalar(t / 2);
  const v = d.clone().cross(u);
  const p = (q: V3, i: number, j: number): V3 => [q[0] + u.x * i + v.x * j, q[1] + u.y * i + v.y * j, q[2] + u.z * i + v.z * j];
  const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let k = 0; k < 4; k++) {
    const [i0, j0] = c[k];
    const [i1, j1] = c[(k + 1) % 4];
    s.quad(p(a, i0, j0), p(a, i1, j1), p(b, i1, j1), p(b, i0, j0), 0, 0, t / 4, L / 4);
  }
}

/** Mécanismes animés du décor : pompes à pétrole, grande roue. */
export interface Machines {
  beams: THREE.InstancedMesh | null;
  derricks: PropAt[];
  wheel: THREE.Group;
  /** Rotors des éoliennes. */
  rotors: THREE.InstancedMesh;
  mills: PropAt[];
  /** Faisceau du phare (la nuit). */
  beacon: THREE.Group;
}

/** Équipements fixes, fondus avec les bâtiments : toitures, cuves, cheminées, pylônes, grues, jetée, observatoire, lettres sur la colline. */
export function buildFixtures(plan: CityPlan, grid: SoupGrid): void {
  for (const p of plan.props) {
    const s = grid.at(p.x, p.z);
    const { x, y, z } = p;
    // un objet garde ses angles droits, tourné comme le sol qui le porte
    s.frame = p.kind === 'lettres' ? null : rigid(x, z);
    switch (p.kind) {
      case 'clim': {
        const w = 1.1 * p.s;
        mat(s, [0xb9bdc0, 0xa3a8ab, 0xcfd1cd][p.v], 0.95).box(x - w, x + w, y + 0.12, y + 0.12 + 1.1 * p.s, z - 0.8 * p.s, z + 0.8 * p.s, 0b110111, 0.25);
        if (p.v) cyl(mat(s, 0x3a3f43), x, y + 0.12 + 1.1 * p.s, z, 0.45 * p.s, 0.45 * p.s, 0.12, 10);
        break;
      }
      case 'antenne':
        cyl(mat(s, 0xc7cbce), x, y, z, 0.16 * p.s, 0.05 * p.s, 11 * p.s, 5, false);
        mat(s, 0xb33427).box(x - 0.16, x + 0.16, y + 11 * p.s, y + 11 * p.s + 0.4, z - 0.16, z + 0.16);
        break;
      case 'poteau':
        cyl(mat(s, 0x8d9396), x, y, z, 0.16, 0.14, 9.2, 8);
        break;
      case 'poste':
        cyl(mat(s, 0xf0ede4), x, y, z, 0.2, 0.2, 5.1, 12, false);
        break;
      case 'chateau':
        for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) beam(mat(s, 0x6c5a4c), [x + 2.2 * i, y, z + 2.2 * j], [x + 1.5 * i, y + 8, z + 1.5 * j], 0.24);
        cyl(mat(s, 0x8a6a4e), x, y + 8, z, 2.5, 2.5, 3.6, 18);
        cyl(mat(s, 0x5f4a3b), x, y + 11.6, z, 2.8, 0.05, 1.7, 18, false);
        break;
      case 'citerne':
        cyl(mat(s, [0xe9e6dc, 0xd7d9d6, 0xe4d9c0][p.v % 3]), x, y, z, 9, 9, 10.6, 36);
        cyl(mat(s, 0xb9b6ac), x, y + 10.6, z, 9.05, 9.05, 0.5, 36);
        cyl(mat(s, 0xa04a2c), x, y + 3, z, 9.04, 9.04, 0.7, 36, false);
        // escalier en spirale
        for (let q = 0; q < 26; q++) {
          const a = q * 0.075 + p.v;
          mat(s, 0x7d8286).box(x + Math.cos(a) * 9.45 - 0.45, x + Math.cos(a) * 9.45 + 0.45, y + q * 0.41, y + q * 0.41 + 0.07, z + Math.sin(a) * 9.45 - 0.45, z + Math.sin(a) * 9.45 + 0.45);
        }
        break;
      case 'cheminee':
        cyl(mat(s, 0xa4553c, 1, F.mur), x, y, z, 1.9, 1.35, 34 * p.s, 16);
        for (const t of [0.72, 0.86]) cyl(mat(s, 0xeeeae0), x, y + 34 * p.s * t, z, 1.9 - 0.55 * t + 0.03, 1.9 - 0.55 * (t + 0.06) + 0.03, 34 * p.s * 0.06, 16, false);
        break;
      case 'derrick':
        derrick(s, p);
        break;
      case 'pylone':
        pylon(s, x, y, z);
        break;
      case 'grue':
        crane(s, x, z);
        break;
      case 'coupole': {
        const r = 5 * p.s;
        cyl(mat(s, 0xf0ece1), x, y, z, r * 1.06, r * 1.06, 1.5 * p.s, 28);
        dome(mat(s, 0x4e7f74), x, y + 1.5 * p.s, z, r, 28);
        break;
      }
      case 'lettres':
        letters(grid, x, z);
        break;
      case 'silo':
        cyl(mat(s, 0xcfd4d6, 1, F.ondulee), x, y - 1.5, z, 3, 3, 14.5, 22, false, 0.4);
        dome(mat(s, 0xb7bdc0), x, y + 13, z, 3.05, 22);
        break;
      case 'eolienne':
        cyl(mat(s, 0xf1f3f3), x, y - 2, z, 2.1, 1.1, 62, 20, true);
        break;
      case 'phare': {
        for (let q = 0; q < 6; q++) cyl(mat(s, q % 2 ? 0xc8352a : 0xf6f3ea), x, y + q * 4 - (q ? 0 : 2), z, 3.6 - q * 0.22, 3.6 - (q + 1) * 0.22, q ? 4 : 6, 26, q === 5);
        cyl(mat(s, 0x3a3f44), x, y + 24, z, 3.1, 3.1, 0.35, 26);
        cyl(mat(s, 0x3a3f44), x, y + 24.35, z, 1.75, 1.75, 0.5, 20);
        cyl(mat(s, 0xffffff, 1, F.verreBleu), x, y + 24.85, z, 1.6, 1.6, 2.2, 20, false, 0.9);
        cyl(mat(s, 0xc8352a), x, y + 27.05, z, 2, 0.2, 1.6, 20, false);
        for (let q = 0; q < 20; q++) {
          const a = (q / 20) * 6.283;
          beam(mat(s, 0xe8e4da), [x + Math.cos(a) * 3, y + 24.3, z + Math.sin(a) * 3], [x + Math.cos(a) * 3, y + 25.4, z + Math.sin(a) * 3], 0.06);
        }
        cyl(mat(s, 0xe8e4da), x, y + 25.36, z, 3.02, 3.02, 0.08, 26, false);
        break;
      }
      default:
    }
    s.frame = null;
  }
  wires(plan, grid);
  // portiques de signalisation au-dessus de l'autoroute
  for (const q of plan.signs) if (q.id >= 15 && q.id <= 19 && q.z > FREEWAY.z) for (const h of [6.2, 8.2]) beam(mat(grid.at(q.x, q.z), 0x8d9396), [q.x, FREEWAY.y + h, FREEWAY.z - FREEWAY.half + 0.4], [q.x, FREEWAY.y + h, FREEWAY.z + FREEWAY.half - 0.4], 0.22);
  ship(grid);
}

function dome(s: Soup, x: number, y: number, z: number, r: number, seg: number): void {
  const n = 9;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < seg; i++) {
      const P = (a: number, b: number): V3 => {
        const u = (a / seg) * Math.PI * 2;
        const v = (b / n) * (Math.PI / 2);
        return [Math.cos(u) * Math.cos(v), Math.sin(v), -Math.sin(u) * Math.cos(v)];
      };
      const N = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)];
      // fente du télescope
      const slit = i === 3 && j < 8;
      const k = slit ? 0.25 : 1;
      const t = [...s.tint];
      for (let q = 0; q < 3; q++) s.tint[q] = t[q] * k;
      const a = s.vertex([x + N[0][0] * r, y + N[0][1] * r, z + N[0][2] * r], N[0], i * 0.4, j * 0.3);
      s.vertex([x + N[1][0] * r, y + N[1][1] * r, z + N[1][2] * r], N[1], (i + 1) * 0.4, j * 0.3);
      s.vertex([x + N[2][0] * r, y + N[2][1] * r, z + N[2][2] * r], N[2], (i + 1) * 0.4, (j + 1) * 0.3);
      s.vertex([x + N[3][0] * r, y + N[3][1] * r, z + N[3][2] * r], N[3], i * 0.4, (j + 1) * 0.3);
      s.face(a, a + 1, a + 2);
      s.face(a, a + 2, a + 3);
      for (let q = 0; q < 3; q++) s.tint[q] = t[q];
    }
}

/** Partie fixe d'une pompe à pétrole ; le balancier est animé à part (`machines`). */
function derrick(s: Soup, p: PropAt): void {
  const c = Math.cos(p.rot);
  const n = Math.sin(p.rot);
  const at = (a: number, y: number, b: number): V3 => [p.x + a * c + b * n, p.y + y, p.z - a * n + b * c];
  mat(s, 0x4b5156);
  for (const b of [-0.8, 0.8]) {
    beam(s, at(-1.6, 0, b), at(0, 5, b * 0.35), 0.26);
    beam(s, at(1.6, 0, b), at(0, 5, b * 0.35), 0.26);
  }
  mat(s, 0x8e8b82);
  beam(s, at(-5.4, 0.3, 0), at(5.4, 0.3, 0), 0.6);
  mat(s, 0x3b6e8c);
  beam(s, at(-4.6, 0.6, 0), at(-4.6, 2.2, 0), 1.5);
  mat(s, 0x9a9d9c);
  beam(s, at(4.9, 0, 0), at(4.9, 1.5, 0), 0.35);
}

export function buildMachines(plan: CityPlan, material: THREE.Material): Machines {
  const derricks = plan.props.filter((p) => p.kind === 'derrick').map(placed);
  const mills = plan.props.filter((p) => p.kind === 'eolienne').map(placed);
  // rotor : moyeu et trois pales vrillées ; nacelle à part, qui ne tourne pas
  const r3 = new Kit();
  r3.mt(0xf1f3f3, 0.45).add(new THREE.SphereGeometry(1.5, 18, 12));
  for (let q = 0; q < 3; q++) {
    const blade = new THREE.CylinderGeometry(0.16, 1.05, 29, 8, 5).scale(1, 1, 0.24).translate(0, 15.4, 0);
    r3.move(0, 0, 0.4, 0, 0, (q * 2 * Math.PI) / 3).mt(0xf4f6f6, 0.42).add(blade).move();
  }
  const rotors = new THREE.InstancedMesh(r3.build(), material, Math.max(1, mills.length));
  rotors.frustumCulled = false;
  const k = new Kit();
  // balancier : poutre, tête de cheval, contrepoids
  k.mt(0xd3a02a, 0.55).box(9.6, 0.45, 0.35, 0, 0.1, 0);
  k.box(0.7, 2.3, 0.42, 4.7, -0.35, 0).box(0.35, 1.3, 0.42, 5.1, -0.3, 0);
  k.mt(0x3b4045, 0.6).box(1.5, 1.3, 1, -4.5, -0.1, 0);
  const beams = new THREE.InstancedMesh(k.build(), material, Math.max(1, derricks.length));
  beams.frustumCulled = false;
  beams.receiveShadow = true;

  // grande roue au bout de la jetée
  const wheel = new THREE.Group();
  const w = new Kit();
  const R = 13;
  const N = 16;
  for (const z of [-1.5, 1.5])
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const b = ((i + 1) / N) * Math.PI * 2;
      const m = (a + b) / 2;
      const L = 2 * R * Math.sin(Math.PI / N);
      w.move(Math.cos(m) * R * 0.98, Math.sin(m) * R * 0.98, z, 0, 0, m).mt(0xf2efe8, 0.5).box(0.16, L + 0.1, 0.16);
      w.move(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, z, 0, 0, a).mt(0xf2efe8, 0.5).box(R, 0.1, 0.1);
      // ampoules le long de la jante
      for (let q = 0; q < 3; q++) {
        const t = a + ((b - a) * q) / 3;
        w.move(Math.cos(t) * R, Math.sin(t) * R, z + Math.sign(z) * 0.12).mt([0xff5d8f, 0xffd34d, 0x38f0d8][q], 0.4, 0, 1.2).box(0.16, 0.16, 0.08);
      }
    }
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    w.move(Math.cos(a) * R * 0.98, Math.sin(a) * R * 0.98, 0).mt(0xb9b4a9, 0.5).box(0.12, 0.12, 3);
  }
  w.move(0, 0, 0, Math.PI / 2).mt(0x8d9396, 0.4).cyl(0.5, 0.5, 4.4, 14, 0, -2.2);
  const rim = new THREE.Mesh(w.build(), material);
  wheel.add(rim);
  const g = new Kit();
  g.mt(0xffffff, 0.5, 1).cyl(1.05, 0.9, 1, 12, 0, -2.35).mt(0xf6f1e4, 0.6).cyl(1.2, 0.05, 0.6, 12, 0, -0.15).mt(0x8d9396, 0.5);
  for (const s of [-1, 1]) g.box(0.05, 1.3, 0.05, s * 0.9, -0.8, 0);
  g.cyl(0.05, 0.05, 0.7, 6, 0, 0.1);
  const cabins = new THREE.InstancedMesh(g.build(), material, N);
  const col = new THREE.Color();
  for (let i = 0; i < N; i++) cabins.setColorAt(i, col.setHex([0xe0503a, 0xf0b429, 0x2f8f83, 0x3a6fb0][i % 4]));
  cabins.name = 'cabines';
  cabins.frustumCulled = false;
  wheel.add(cabins);
  wheel.position.set(-832, 18.2, -740);
  rim.castShadow = rim.receiveShadow = false;
  // phare : deux pinceaux de lumière opposés, qui s'effacent en s'éloignant
  const beacon = new THREE.Group();
  const lamp = plan.props.find((p) => p.kind === 'phare');
  if (lamp) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 32;
    const g2 = c.getContext('2d')!;
    const im = g2.createImageData(128, 32);
    for (let j = 0; j < 32; j++) for (let i = 0; i < 128; i++) {
      const [u, v] = [i / 127, (j / 31 - 0.5) / (0.06 + 0.44 * (i / 127))];
      const a = (1 - u) ** 1.7 * Math.exp(-v * v * 3) * Math.min(1, u * 40);
      im.data.set([255 * a, 246 * a, 214 * a, 255], 4 * (j * 128 + i));
    }
    g2.putImageData(im, 0, 0);
    const m = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false });
    for (const a of [0, Math.PI]) for (const t of [0, Math.PI / 2]) beacon.add(new THREE.Mesh(new THREE.PlaneGeometry(420, 90).translate(211, 0, 0).rotateX(t).rotateY(a), m));
    beacon.position.set(lamp.x, lamp.y + 26, lamp.z);
    beacon.visible = false;
  }
  return { beams, derricks, wheel, rotors, mills, beacon };
}

const M = new THREE.Matrix4();
const M2 = new THREE.Matrix4();
/** Fait tourner la roue et balancer les pompes. */
export function animateMachines(m: Machines, t: number): void {
  m.derricks.forEach((p, i) => {
    M.makeRotationY(p.rot).setPosition(p.x, p.y + 5.1, p.z);
    M2.makeRotationZ(0.24 * Math.sin(t * (0.9 + 0.06 * (i % 4)) + i));
    m.beams!.setMatrixAt(i, M.multiply(M2));
  });
  m.beams!.instanceMatrix.needsUpdate = true;
  m.mills.forEach((p, i) => {
    M.makeRotationY(p.rot).setPosition(p.x + 3.2 * Math.sin(p.rot), p.y + 60.6, p.z + 3.2 * Math.cos(p.rot));
    m.rotors.setMatrixAt(i, M.multiply(M2.makeRotationZ(-t * (0.95 + 0.07 * (i % 4)) - i * 1.7)));
  });
  m.rotors.instanceMatrix.needsUpdate = true;
  m.beacon.rotation.y = -t * 0.75;
  const a = t * 0.13;
  m.wheel.children[0].rotation.z = a;
  const cab = m.wheel.children[1] as THREE.InstancedMesh;
  for (let i = 0; i < cab.count; i++) {
    const b = a + (i / cab.count) * Math.PI * 2;
    cab.setMatrixAt(i, M.makeRotationZ(0.05 * Math.sin(t * 0.8 + i)).setPosition(Math.cos(b) * 12.75, Math.sin(b) * 12.75, 0));
  }
  cab.instanceMatrix.needsUpdate = true;
}

/** Pylône à haute tension en treillis. */
function pylon(s: Soup, x: number, y: number, z: number): void {
  mat(s, 0x9ba1a3);
  const H = 27;
  const half = (h: number): number => (h < 17 ? 2.6 - (h / 17) * 1.8 : 0.8 - ((h - 17) / 10) * 0.45);
  const lev = [0, 6, 11, 15, 18, 21, 24, H];
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) for (let k = 0; k < lev.length - 1; k++) beam(s, [x + i * half(lev[k]), y + lev[k], z + j * half(lev[k])], [x + i * half(lev[k + 1]), y + lev[k + 1], z + j * half(lev[k + 1])], 0.16);
  for (let k = 0; k < lev.length - 1; k++) {
    const [a, b] = [half(lev[k]), half(lev[k + 1])];
    const q = k % 2 ? 1 : -1;
    beam(s, [x - a * q, y + lev[k], z - a], [x + b * q, y + lev[k + 1], z - b], 0.09);
    beam(s, [x + a * q, y + lev[k], z + a], [x - b * q, y + lev[k + 1], z + b], 0.09);
    beam(s, [x - a, y + lev[k], z + a * q], [x - b, y + lev[k + 1], z - b * q], 0.09);
    beam(s, [x + a, y + lev[k], z - a * q], [x + b, y + lev[k + 1], z + b * q], 0.09);
  }
  for (const h of [18, 22, 26]) {
    beam(s, [x, y + h, z - 5], [x, y + h, z + 5], 0.22);
    for (const d of [-4.8, 4.8]) beam(mat(s, 0x4d3f38), [x, y + h, z + d], [x, y + h - 1.3, z + d], 0.14);
    mat(s, 0x9ba1a3);
  }
}
function wires(plan: CityPlan, grid: SoupGrid): void {
  const P = plan.props.filter((p) => p.kind === 'pylone').sort((a, b) => a.x - b.x);
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i];
    const b = P[i + 1];
    for (const h of [16.7, 20.7, 24.7])
      for (const d of [-4.8, 4.8]) {
        const n = 9;
        const at = (t: number): V3 => [a.x + (b.x - a.x) * t, h - 4 * 3.4 * t * (1 - t) * ((b.x - a.x) / 92), a.z + d];
        for (let k = 0; k < n; k++) beam(mat(grid.at(a.x, a.z), 0x2c3033), at(k / n), at((k + 1) / n), 0.05);
      }
  }
}

/** Portique à conteneurs du port. */
function crane(s: Soup, x: number, z: number): void {
  mat(s, 0xd8482b);
  for (const j of [-9, 9]) {
    for (const i of [-11, 11]) beam(s, [x + i, 0, z + j], [x + i, 34, z + j], 1.3);
    beam(s, [x - 11, 12, z + j], [x + 11, 12, z + j], 1.1);
    beam(s, [x - 11, 33.5, z + j], [x + 11, 33.5, z + j], 1.2);
    beam(s, [x - 11, 12, z + j], [x + 11, 33, z + j], 0.6);
    beam(s, [x + 11, 34, z + j], [x + 2, 50, z + j * 0.4], 0.8);
    beam(s, [x - 11, 34, z + j], [x + 2, 50, z + j * 0.4], 0.8);
  }
  for (const i of [-11, 11]) for (const h of [12, 33.5]) beam(s, [x + i, h, z - 9], [x + i, h, z + 9], 1);
  // flèche au-dessus de l'eau et haubans
  for (const j of [-2.4, 2.4]) {
    beam(s, [x - 58, 36, z + j], [x + 24, 36, z + j], 1);
    beam(mat(s, 0xc7cbce), [x + 2, 50, z + j], [x - 50, 36.5, z + j], 0.22);
    beam(s, [x + 2, 50, z + j], [x - 28, 36.5, z + j], 0.22);
    mat(s, 0xd8482b);
  }
  for (let q = -54; q < 24; q += 8) beam(s, [x + q, 36, z - 2.4], [x + q, 36, z + 2.4], 0.35);
  mat(s, 0xf0ede4).box(x + 12, x + 22, 37, 41, z - 3, z + 3, 0b111111, 0.25);
  mat(s, 0x2b2f35).box(x - 34, x - 28, 32.4, 35, z - 1.6, z + 1.6);
  for (const j of [-1.2, 1.2]) beam(mat(s, 0x33383c), [x - 31, 32.4, z + j], [x - 31, 17, z + j], 0.1);
  mat(s, 0xe0b030).box(x - 37, x - 25, 16.4, 17, z - 1.3, z + 1.3);
}

/** Porte-conteneurs à quai. */
function ship(grid: SoupGrid): void {
  const [cx, z0, z1] = [-619, -108, 128];
  const s = grid.at(-598, 0);
  const hull = (y0: number, y1: number, hex: number): void => {
    mat(s, hex);
    const half = 14.5;
    const nz = 14;
    const w = (t: number): number => half * Math.min(1, 1.05 * Math.sin(Math.PI * Math.min(0.5, t * 2.2 + 0.05)) ** 0.6) * (t > 0.94 ? 1 - (t - 0.94) * 4 : 1);
    for (let i = 0; i < nz; i++) {
      const [a, b] = [i / nz, (i + 1) / nz];
      const [za, zb] = [z0 + (z1 - z0) * a, z0 + (z1 - z0) * b];
      const [wa, wb] = [w(a), w(b)];
      s.quad([cx + wa * 0.93, y0, za], [cx + wb * 0.93, y0, zb], [cx + wb, y1, zb], [cx + wa, y1, za].slice() as V3, 0, 0, 4, 2);
      s.quad([cx - wb * 0.93, y0, zb], [cx - wa * 0.93, y0, za], [cx - wa, y1, za], [cx - wb, y1, zb], 0, 0, 4, 2);
      if (hex !== 0x8d2f27) s.quad([cx - wa, y1, za], [cx + wa, y1, za].slice() as V3, [cx + wb, y1, zb], [cx - wb, y1, zb], 0, 0, 4, 4);
    }
  };
  // les faces sont vues des deux côtés : on les double en retournant l'ordre
  hull(-2.4, 0.6, 0x8d2f27);
  hull(0.6, 9.5, 0x24405e);
  const C = [0xb23a2a, 0x2a5f8f, 0xd58a2a, 0x3b7a57, 0x8a8f94, 0xd9d5cb];
  for (let r = 0; r < 12; r++) for (let c = 0; c < 9; c++) {
    const n = 2 + ((r * 5 + c * 3) % 4);
    const x = cx - 11.2 + c * 2.8;
    const z = z0 + 40 + r * 12.8;
    if (z > z1 - 40) continue;
    for (let k = 0; k < n; k++) {
      mat(s, C[(r * 7 + c * 5 + k * 3) % 6], 0.9, F.ondulee, r + c);
      s.box(x - 1.22, x + 1.22, 9.5 + 2.6 * k, 9.5 + 2.6 * k + 2.55, z, z + 12.1, 0b110111, 0.62);
    }
  }
  mat(s, 0xf0ede4, 1, F.hotel, 9);
  s.data[2] = 3;
  s.data[3] = 3;
  s.box(cx - 12, cx + 12, 9.5, 30, z1 - 32, z1 - 20, 0b110111, 0.32);
  mat(s, 0xe0b030).box(cx - 3, cx + 3, 30, 36, z1 - 30, z1 - 24);
}

/** Lettres géantes DRIFTLAB plantées sur la colline, au-dessus de la ville. */
function letters(grid: SoupGrid, cx: number, z: number): void {
  // chaque lettre : traits dans une case de 4 × 6
  const L: Record<string, [number, number, number, number][]> = {
    D: [[0, 0, 0, 6], [0, 6, 2.6, 6], [0, 0, 2.6, 0], [2.6, 6, 4, 4.4], [4, 4.4, 4, 1.6], [4, 1.6, 2.6, 0]],
    R: [[0, 0, 0, 6], [0, 6, 3.6, 6], [3.6, 6, 3.6, 3.2], [3.6, 3.2, 0, 3.2], [1.6, 3.2, 3.8, 0]],
    I: [[2, 0, 2, 6]],
    F: [[0, 0, 0, 6], [0, 6, 3.8, 6], [0, 3.3, 3, 3.3]],
    T: [[2, 0, 2, 6], [0, 6, 4, 6]],
    L: [[0, 0, 0, 6], [0, 0, 3.6, 0]],
    A: [[0, 0, 2, 6], [2, 6, 4, 0], [0.8, 2.2, 3.2, 2.2]],
    B: [[0, 0, 0, 6], [0, 6, 3.2, 6], [3.2, 6, 3.2, 3.3], [0, 3.2, 3.8, 3.2], [3.8, 3.2, 3.8, 0], [3.8, 0, 0, 0]],
  };
  const k = 3.6;
  [...'DRIFTLAB'].forEach((c, i) => {
    const ox = cx + (i - 4) * 19.3 + 2.4;
    // chaque lettre se pose sur la pente ; la rangée ondule comme les vraies
    const g = Math.max(groundHeight(ox, z), groundHeight(ox + 13, z), groundHeight(ox + 6, z - 4)) + 0.6;
    const s = grid.at(ox, z);
    for (const [a, b, d, e] of L[c]) {
      mat(s, 0xf7f5ef, 1.15);
      beam(s, [ox + a * k, g + b * k, z], [ox + d * k, g + e * k, z], 2.3);
    }
    mat(s, 0x6d6257);
    for (const a of [0.4, 3.4]) {
      beam(s, [ox + a * k, g + 0.5, z], [ox + a * k, groundHeight(ox + a * k, z) - 1, z], 0.3);
      beam(s, [ox + a * k, g + 16, z - 0.8], [ox + a * k, groundHeight(ox + a * k, z - 10) - 0.5, z - 10], 0.3);
    }
  });
}

export const RIVER_X = RIVER.x;
export const HILLS = HILLS_Z;
