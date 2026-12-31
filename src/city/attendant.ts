import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Kit } from './kit';

/** Articulations, dans l'ordre des os : position au repos (debout, bras le long du corps, tourné vers +x, y en haut, z à droite) et os parent. */
const JOINTS: [string, number, number, number, number][] = [
  ['bassin', -1, 0, 0.95, 0],
  ['buste', 0, 0, 1.04, 0],
  ['tete', 1, 0.005, 1.5, 0],
  ['brasG', 1, 0, 1.425, -0.2],
  ['avantBrasG', 3, 0, 1.145, -0.2],
  ['brasD', 1, 0, 1.425, 0.2],
  ['avantBrasD', 5, 0, 1.145, 0.2],
  ['cuisseG', 0, 0, 0.92, -0.095],
  ['jambeG', 7, 0, 0.5, -0.1],
  ['piedG', 8, 0, 0.085, -0.1],
  ['cuisseD', 0, 0, 0.92, 0.095],
  ['jambeD', 10, 0, 0.5, 0.1],
  ['piedD', 11, 0, 0.085, 0.1],
];
/** Longueur du bras et de l'avant-bras, jusqu'au creux de la main. */
const [ARM, FORE] = [0.28, 0.315];

export interface Outfit {
  jacket: number;
  trousers: number;
  cap: number;
  skin: number;
  hair: number;
}

/** Dessin d'un pompiste, chaque morceau attaché à son os. */
export function attendantGeometry(o: Outfit): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const bone = (i: number, draw: (k: Kit) => void): void => {
    const k = new Kit();
    draw(k);
    const g = k.build();
    const n = g.getAttribute('position').count;
    const idx = new Uint16Array(4 * n);
    const w = new Float32Array(4 * n);
    for (let q = 0; q < n; q++) (idx[4 * q] = i), (w[4 * q] = 1);
    g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
    parts.push(g);
  };
  const cap = (r: number, l: number, x: number, y: number, z: number, sx = 1, sz = 1): THREE.BufferGeometry => new THREE.CapsuleGeometry(r, l, 4, 12).scale(sx, 1, sz).translate(x, y, z);
  const ball = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, a = 14, b = 10): THREE.BufferGeometry => new THREE.SphereGeometry(r, a, b).scale(sx, sy, sz).translate(x, y, z);
  const band = 0xe9eef0;
  bone(0, (k) => {
    k.mt(o.trousers, 0.9).add(ball(0.13, 0, 0.945, 0, 0.92, 0.95, 1.28));
    k.mt(0x2a2320, 0.6).add(new THREE.CylinderGeometry(0.132, 0.132, 0.036, 18, 1, true).scale(0.9, 1, 1.24).translate(0, 1.012, 0)).box(0.012, 0.03, 0.045, 0.122, 1.012, 0);
  });
  bone(1, (k) => {
    // veste : buste, épaules, col, bandes réfléchissantes, fermeture et badge
    k.mt(o.jacket, 0.82).add(new THREE.CylinderGeometry(0.168, 0.138, 0.36, 20, 3).scale(0.74, 1, 1.12).translate(0, 1.21, 0));
    k.add(ball(0.168, 0, 1.39, 0, 0.74, 0.5, 1.12, 20, 10)).add(ball(0.139, 0, 1.03, 0, 0.75, 0.32, 1.12, 18, 8));
    for (const s of [-1, 1]) k.add(ball(0.068, 0, 1.42, s * 0.17, 1.02, 0.92, 1));
    k.mt(band, 0.35, 0, 0.12);
    for (const y of [1.13, 1.27]) k.add(new THREE.CylinderGeometry(0.1455 + (y - 1.03) * 0.083, 0.1455 + (y - 1.07) * 0.083, 0.034, 20, 1, true).scale(0.75, 1, 1.125).translate(0, y, 0));
    k.mt(0x1a1c1e, 0.7).box(0.006, 0.34, 0.01, 0.124, 1.23, 0);
    k.mt(0xffffff, 0.5).box(0.006, 0.03, 0.055, 0.125, 1.335, -0.075);
    k.mt(o.jacket, 0.85).add(new THREE.CylinderGeometry(0.062, 0.078, 0.06, 16, 1, true).translate(0.004, 1.475, 0));
    k.mt(o.skin, 0.7).cyl(0.054, 0.05, 0.1, 14, 0.004, 1.46, 0);
  });
  bone(2, (k) => {
    k.mt(o.skin, 0.62).add(ball(0.1, 0.012, 1.635, 0, 1, 1.2, 0.84, 20, 16));
    k.add(ball(0.052, 0.045, 1.56, 0, 0.95, 0.72, 0.95)); // menton
    k.add(ball(0.0165, 0.114, 1.622, 0, 0.9, 1.15, 0.8, 8, 6));
    for (const s of [-1, 1]) {
      k.mt(o.skin, 0.65).add(ball(0.024, 0.0, 1.627, s * 0.083, 0.75, 1.15, 0.4, 8, 6));
      k.mt(0xf6f4f0, 0.3).add(ball(0.0125, 0.0985, 1.652, s * 0.034, 0.5, 0.7, 1, 8, 6));
      k.mt(0x20160f, 0.2).add(ball(0.007, 0.1035, 1.652, s * 0.034, 0.6, 0.95, 0.95, 8, 6));
      k.mt(o.hair, 0.9).box(0.008, 0.007, 0.034, 0.1005, 1.673, s * 0.034);
    }
    k.mt(0x9a5a4c, 0.6).box(0.006, 0.008, 0.042, 0.1025, 1.583, 0);
    k.mt(o.hair, 0.95).add(new THREE.SphereGeometry(0.104, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.6).rotateZ(0.62).scale(1, 1.17, 0.88).translate(0.002, 1.64, 0));
    // casquette
    k.mt(o.cap, 0.75).add(new THREE.SphereGeometry(0.109, 18, 9, 0, Math.PI * 2, 0, Math.PI * 0.46).scale(1, 0.98, 0.88).translate(0.012, 1.676, 0));
    k.add(new THREE.CylinderGeometry(0.082, 0.082, 0.009, 18, 1, false, 0, Math.PI).scale(1.05, 1, 0.98).rotateZ(-0.12).translate(0.086, 1.69, 0));
    k.mt(band, 0.6).box(0.006, 0.03, 0.05, 0.116, 1.722, 0);
  });
  for (const [s, up, lo] of [[-1, 3, 4], [1, 5, 6]] as const) {
    const z = s * 0.2;
    bone(up, (k) => k.mt(o.jacket, 0.82).add(cap(0.054, 0.21, 0, 1.29, z)).mt(band, 0.35, 0, 0.12).cyl(0.0555, 0.0555, 0.03, 14, 0, 1.24, z, true));
    bone(lo, (k) => {
      k.mt(o.jacket, 0.82).add(cap(0.0465, 0.13, 0, 1.065, z)).cyl(0.044, 0.042, 0.03, 14, 0, 0.935, z);
      k.mt(o.skin, 0.68).cyl(0.029, 0.03, 0.03, 10, 0, 0.912, z);
      // main gantée, doigts repliés autour de ce qu'elle tient
      k.mt(0x24272b, 0.8).add(ball(0.045, 0.006, 0.868, z, 0.78, 1.05, 0.62)).add(ball(0.034, 0.03, 0.838, z, 0.85, 0.7, 1.15)).add(cap(0.0125, 0.03, 0.028, 0.878, z - s * 0.028));
    });
  }
  for (const [s, up, lo, ft] of [[-1, 7, 8, 9], [1, 10, 11, 12]] as const) {
    const z = s * 0.1;
    bone(up, (k) => k.mt(o.trousers, 0.9).cyl(0.066, 0.088, 0.42, 16, 0, 0.5, z).add(ball(0.0675, 0.002, 0.5, z)));
    bone(lo, (k) => k.mt(o.trousers, 0.9).cyl(0.053, 0.064, 0.4, 16, 0, 0.1, z).mt(band, 0.35, 0, 0.12).cyl(0.0595, 0.0605, 0.03, 16, 0, 0.27, z, true));
    bone(ft, (k) => {
      k.mt(0x17181a, 0.7).add(cap(0.048, 0.13, 0, 0, 0, 1, 0.9).rotateZ(Math.PI / 2).scale(1, 0.92, 1).translate(0.052, 0.052, z));
      k.mt(0x3a3026, 0.95).box(0.222, 0.02, 0.078, 0.052, 0.01, z);
    });
  }
  const g = mergeGeometries(parts, false)!;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.35);
  return g;
}

const V = new THREE.Vector3();
const D1 = new THREE.Vector3();
const D2 = new THREE.Vector3();
const POLE = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
const QA = new THREE.Quaternion();
const QB = new THREE.Quaternion();
const QC = new THREE.Quaternion();
const QS = new THREE.Quaternion();
const SPINE = new THREE.Quaternion();
const HIPS = new THREE.Vector3();
const E = new THREE.Euler();
const near = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
const angle = (a: number): number => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

/**
 * Un pompiste. Sa marche avance au rythme de la distance réellement parcourue, donc ses pieds ne glissent pas ; ses mains vont chercher un point
 * de l'espace (poignée du pistolet, trappe) par calcul du coude, et reviennent d'elles-mêmes le long du corps.
 */
export class Attendant {
  readonly mesh: THREE.SkinnedMesh;
  readonly pos = new THREE.Vector3();
  yaw = 0;
  /** Point que chaque main veut atteindre (monde) ; `null` : le bras se balance. */
  right: THREE.Vector3 | null = null;
  left: THREE.Vector3 | null = null;
  /** Ce qu'il regarde. */
  look: THREE.Vector3 | null = null;
  /** Salut de la main droite, de 0 à 1. */
  wave = 0;
  /** Vitesse de marche (m/s), relevée sur son déplacement. */
  speed = 0;
  private readonly bones: THREE.Bone[] = [];
  private readonly hold = [0, 0];
  private readonly reach = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly last = new THREE.Vector3();
  private phase = 0;
  private t: number;
  private nod = [0, 0];
  private greet = 0;
  private lean = 0;

  constructor(g: THREE.BufferGeometry, m: THREE.Material, seed: number) {
    const all = JOINTS.map(([name, p, x, y, z]) => {
      const b = new THREE.Bone();
      b.name = name;
      const q = p < 0 ? [0, 0, 0, 0, 0] : JOINTS[p];
      b.position.set(x - (q[2] as number), y - (q[3] as number), z - (q[4] as number));
      return b;
    });
    JOINTS.forEach(([, p], i) => p >= 0 && all[p].add(all[i]));
    this.bones = all;
    this.mesh = new THREE.SkinnedMesh(g, m);
    this.mesh.add(all[0]);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(all));
    this.mesh.boundingSphere = g.boundingSphere!.clone();
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.t = seed * 7.3;
  }

  place(p: THREE.Vector3, yaw: number): void {
    this.pos.copy(p);
    this.last.copy(p);
    this.yaw = yaw;
  }

  /** Point donné dans le repère de son corps (devant, haut, droite), dans le monde. */
  local(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const [c, s] = [Math.cos(this.yaw), Math.sin(this.yaw)];
    return out.set(this.pos.x + x * c + z * s, this.pos.y + y, this.pos.z - x * s + z * c);
  }

  /** Avance vers un point ; @returns vrai une fois arrivé. */
  go(to: THREE.Vector3, v: number, dt: number): boolean {
    const [dx, dz] = [to.x - this.pos.x, to.z - this.pos.z];
    const d = Math.hypot(dx, dz);
    if (d < 0.03) return true;
    const s = Math.min(d, v * dt);
    this.pos.x += (dx / d) * s;
    this.pos.z += (dz / d) * s;
    this.face(Math.atan2(-dz, dx), dt, 9);
    return d - s < 0.03;
  }
  face(yaw: number, dt: number, rate = 6): boolean {
    const e = angle(yaw - this.yaw);
    this.yaw = angle(this.yaw + e * near(rate, dt));
    return Math.abs(e) < 0.08;
  }

  private limb(i: 0 | 1, to: THREE.Vector3 | null, dt: number, swing: number, spine: THREE.Quaternion, hips: THREE.Vector3): void {
    const z = i ? 0.2 : -0.2;
    const [up, lo] = i ? [this.bones[5], this.bones[6]] : [this.bones[3], this.bones[4]];
    if (to) {
      if (this.hold[i] < 0.02) this.reach[i].copy(to);
      this.reach[i].lerp(to, near(16, dt));
    }
    const k = (this.hold[i] += ((to ? 1 : 0) - this.hold[i]) * near(to ? 8 : 5, dt));
    // bras libre : il se balance avec la marche, coude un peu plié
    const g = i ? this.greet : 0;
    QA.setFromEuler(E.set((i ? 1 : -1) * -0.1 - g * 0.5, 0, swing * 0.75 + g * 2.55));
    QB.setFromEuler(E.set(g * 0.42 * Math.sin(this.t * 9), 0, 0.16 + Math.max(0, swing) * 0.7 + g * 0.4));
    if (k > 0.01) {
      // cible dans le repère du buste
      const [c, s] = [Math.cos(this.yaw), Math.sin(this.yaw)];
      const [wx, wy, wz] = [this.reach[i].x - this.pos.x, this.reach[i].y - this.pos.y, this.reach[i].z - this.pos.z];
      V.set(wx * c - wz * s, wy, wx * s + wz * c).sub(hips);
      V.y -= 1.04;
      V.applyQuaternion(QC.copy(spine).invert());
      V.y -= 1.425 - 1.04;
      V.z -= z;
      const d = Math.min(Math.max(V.length(), 0.12), (ARM + FORE) * 0.995);
      V.setLength(d);
      const a = Math.acos(THREE.MathUtils.clamp((ARM * ARM + d * d - FORE * FORE) / (2 * ARM * d), -1, 1));
      POLE.set(-0.55, -0.75, z * 2.2);
      D2.copy(V).normalize();
      POLE.addScaledVector(D2, -POLE.dot(D2)).normalize();
      D1.copy(D2).multiplyScalar(Math.cos(a)).addScaledVector(POLE, Math.sin(a));
      const qa = QS.setFromUnitVectors(DOWN, D1);
      D2.copy(V).addScaledVector(D1, -ARM).normalize().applyQuaternion(QC.copy(qa).invert());
      QC.setFromUnitVectors(DOWN, D2);
      QA.slerp(qa, k);
      QB.slerp(QC, k);
    }
    up.quaternion.copy(QA);
    lo.quaternion.copy(QB);
  }

  update(dt: number): void {
    if (dt <= 0) return;
    this.t += dt;
    const { bones: b } = this;
    const moved = Math.hypot(this.pos.x - this.last.x, this.pos.z - this.last.z);
    this.last.copy(this.pos);
    this.speed += (moved / dt - this.speed) * near(10, dt);
    const w = Math.min(1, this.speed / 1.1);
    this.phase += (moved / 0.74) * Math.PI;
    const [s, c] = [Math.sin(this.phase), Math.cos(this.phase)];
    this.greet += (this.wave - this.greet) * near(6, dt);
    const breath = Math.sin(this.t * 1.55);
    const sway = Math.sin(this.t * 0.62) * (1 - w);
    const hips = HIPS.set(0, -0.012 - w * 0.022 + w * 0.02 * Math.cos(2 * this.phase), 0.022 * sway);
    b[0].position.set(hips.x, 0.95 + hips.y, hips.z);
    b[0].quaternion.setFromEuler(E.set(0.03 * sway, -0.1 * w * s, 0));
    // penché vers ce qu'il fait
    const low = Math.max(this.right ? 1.05 - (this.right.y - this.pos.y) : 0, this.left ? 1.05 - (this.left.y - this.pos.y) : 0, 0);
    this.lean += (Math.min(0.5, low * 1.1) - this.lean) * near(5, dt);
    const spine = SPINE.setFromEuler(E.set(-0.03 * sway, 0.14 * w * s, -0.02 - 0.05 * w - this.lean + 0.008 * breath));
    b[1].quaternion.copy(spine);
    // tête
    let [yaw, pitch] = [0.25 * Math.sin(this.t * 0.31) * Math.sin(this.t * 0.73) * (1 - w), 0];
    if (this.look) {
      const [cy, sy] = [Math.cos(this.yaw), Math.sin(this.yaw)];
      const [dx, dz] = [this.look.x - this.pos.x, this.look.z - this.pos.z];
      const [fx, fz] = [dx * cy - dz * sy, dx * sy + dz * cy];
      yaw = THREE.MathUtils.clamp(Math.atan2(-fz, fx), -1.15, 1.15);
      pitch = THREE.MathUtils.clamp(Math.atan2(this.look.y - this.pos.y - 1.62, Math.hypot(fx, fz)), -0.7, 0.4);
    }
    this.nod[0] += (yaw - this.nod[0]) * near(5, dt);
    this.nod[1] += (pitch - this.nod[1]) * near(5, dt);
    b[2].quaternion.setFromEuler(E.set(0, this.nod[0], this.nod[1] + this.lean * 0.6, 'YZX'));
    // jambes : cuisse, genou, cheville
    for (const [q, i] of [[s, 7], [-s, 10]] as const) {
      const cq = i === 7 ? c : -c;
      const swing = Math.max(0, cq); // la jambe revient devant : genou plié
      b[i].quaternion.setFromEuler(E.set(-0.03 * sway, 0, w * (0.44 * q + 0.08 * swing) + 0.02));
      b[i + 1].quaternion.setFromEuler(E.set(0, 0, -w * (0.16 + 0.85 * swing * swing) - 0.03));
      b[i + 2].quaternion.setFromEuler(E.set(0, 0, w * (0.25 * swing - 0.18 * Math.min(0, q)) + 0.01));
    }
    this.limb(0, this.left, dt, w * s * 0.62, spine, hips);
    this.limb(1, this.right, dt, -w * s * 0.62, spine, hips);
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = this.yaw;
  }
}
