import * as THREE from 'three';
import type { EMotor } from '../../sim/electric';
import { TAU, clamp, smoothstep } from '../../sim/math';
import type { MotorSpec } from '../../vehicles/types';
import { FlowLine, tubeOf, type System } from '../focus';
import { box, cyl, flutedShaft, gearGeometry, merge, roundedBox, setUV, v3 } from '../geo';
import type { VisualClock } from '../mechShared';
import { meshPhase } from '../parts/powertrainParts';
import { put } from './engineUnit';
import type { Ctx } from './gearUnit';

type G = THREE.BufferGeometry;
export const HV: System[] = ['traction'];
const TRX: System[] = ['traction', 'transmission'];

/** Teintes propres à la haute tension : orange réglementaire, pôles nord et sud. */
export interface HvMaterials {
  cable: THREE.MeshStandardMaterial;
  bead: THREE.MeshBasicMaterial;
  back: THREE.MeshBasicMaterial;
  north: THREE.MeshStandardMaterial;
  south: THREE.MeshStandardMaterial;
  coil: THREE.MeshBasicMaterial;
  iron: THREE.MeshStandardMaterial;
  shell: THREE.MeshStandardMaterial;
}
export function hvMaterials(): HvMaterials {
  const std = (color: number, roughness: number, metalness = 0.2): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  return {
    cable: std(0xf07010, 0.5, 0),
    bead: new THREE.MeshBasicMaterial({ color: 0xffd23c, toneMapped: false }),
    back: new THREE.MeshBasicMaterial({ color: 0x3fe08a, toneMapped: false }),
    north: std(0xd8433a, 0.4),
    south: std(0x3a78d8, 0.4),
    coil: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    iron: std(0x79828e, 0.55, 0.5),
    shell: std(0x2b3038, 0.5, 0.35),
  };
}

/** Encombrement d'un moteur (m) : le couple demande du volume de rotor, la puissance de la vitesse. */
export function motorSize(s: MotorSpec, ring: boolean): { R: number; L: number } {
  if (s.kind === 'axial') return { R: 0.128 * Math.pow(s.torque / 830, 0.3), L: s.torque > 500 ? 0.085 : 0.056 };
  if (ring) return { R: 0.142, L: 0.05 + 0.03 * clamp(s.torque / 420, 0.5, 1) };
  return { R: 0.083 * Math.pow(s.torque / 280, 0.27), L: 0.145 * Math.pow(s.torque / 280, 0.42) };
}

/**
 * Machine électrique en écorché, axe X. Les bobines s'allument selon le courant réel de chaque phase : on voit le champ tourner et entraîner
 * le rotor, exactement à sa vitesse avec des aimants, un peu plus vite avec une cage de cuivre (glissement).
 */
export class MotorUnit {
  readonly group = new THREE.Group();
  readonly rotor = new THREE.Group();
  readonly R: number;
  readonly L: number;
  private readonly coils: THREE.InstancedMesh;
  private readonly slots: number[] = [];
  private readonly wound: THREE.MeshStandardMaterial;
  private static readonly P = new THREE.Color(1.6, 0.62, 0.16);
  private static readonly N = new THREE.Color(0.16, 0.62, 1.7);
  private static readonly OFF = new THREE.Color(0.2, 0.11, 0.05);

  /**
   * @param index rang du moteur dans l'horloge d'affichage ; `ring` : moteur annulaire autour d'un arbre ; `open` : angle (rad) de la fenêtre
   * découpée dans le stator, mesuré autour de X depuis +Y vers +Z.
   */
  constructor(c: Ctx, hv: HvMaterials, parent: THREE.Object3D, readonly spec: MotorSpec, readonly motor: EMotor, private readonly index: number, ring = false, open = Math.PI / 2, shaft = 0.02) {
    const { t, focus } = c;
    const { R, L } = motorSize(spec, ring);
    this.R = R;
    this.L = L;
    parent.add(this.group);
    const add = (geo: G, mat: THREE.Material, to: THREE.Object3D = this.group, hide = false, order = 0): THREE.Mesh => put(geo, mat, to, focus, HV, hide, order);
    this.group.add(this.rotor);
    const p = motor.poles;
    const around = (g: G, a: number): G => g.rotateX(a); // de +Y vers +Z
    const wound = (this.wound = t.copper.clone());
    if (spec.kind === 'axial') {
      // disque à aimants pris entre deux couronnes de bobines
      const gap = L / 2 - 0.012;
      const bobs = 3 * p;
      const ends: THREE.Matrix4[] = [];
      const cores: G[] = [];
      for (const s of [-1, 1])
        for (let j = 0; j < bobs; j++) {
          const a = (j * TAU) / bobs;
          const m = new THREE.Matrix4().makeRotationX(a).multiply(new THREE.Matrix4().makeTranslation(s * (gap - 0.004), R * 0.68, 0));
          ends.push(m);
          this.slots.push(2 * j);
          cores.push(new THREE.BoxGeometry(0.022, R * 0.36, 0.019).applyMatrix4(m));
        }
      add(setUV(merge(cores), 8), hv.iron);
      const cg = new THREE.TorusGeometry(R * 0.17, 0.0058, 8, 18).scale(0.62, 1.12, 1).rotateY(Math.PI / 2);
      this.coils = new THREE.InstancedMesh(cg, hv.coil, ends.length);
      ends.forEach((m, i) => this.coils.setMatrixAt(i, m));
      const mags: G[][] = [[], []];
      for (let j = 0; j < 2 * p; j++) {
        const a = (j * TAU) / (2 * p);
        const sh = new THREE.Shape();
        const w = (0.86 * TAU) / (2 * p) / 2;
        sh.absarc(0, 0, R * 0.9, -w, w, false);
        sh.absarc(0, 0, R * 0.46, w, -w, true);
        mags[j % 2].push(new THREE.ExtrudeGeometry(sh, { depth: 0.013, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -0.0065).rotateY(Math.PI / 2).rotateX(a));
      }
      add(setUV(merge(mags[0]), 8), hv.north, this.rotor);
      add(setUV(merge(mags[1]), 8), hv.south, this.rotor);
      add(setUV(merge([cyl(R * 0.46, 0.012, 'x', 40), cyl(shaft + 0.012, L, 'x', 24), cyl(shaft, L + 0.05, 'x', 24), box(0.0145, R * 0.1, 0.007, 0, R * 0.95, 0)]), 8), t.chain, this.rotor);
      add(new THREE.CylinderGeometry(R + 0.012, R + 0.012, L + 0.016, 48, 1, true).rotateZ(Math.PI / 2), t.caseGlass, this.group, true, 4);
    } else {
      const inner = R * (ring ? 0.8 : 0.66);
      const n = 6 * p;
      const teeth: G[] = [];
      const ends: THREE.Matrix4[] = [];
      const wrapA = (a: number): number => Math.abs(Math.atan2(Math.sin(a - open), Math.cos(a - open)));
      for (let j = 0; j < n; j++) {
        const a = (j * TAU) / n;
        if (wrapA(a) < 0.92) continue; // fenêtre
        teeth.push(around(box(L, R - inner - 0.004, ((TAU * inner) / n) * 0.46, 0, (R + inner) / 2, 0), a));
        const b = a + Math.PI / n;
        if (wrapA(b) < 0.92) continue;
        for (const s of [-1, 1]) {
          ends.push(new THREE.Matrix4().makeRotationX(b).multiply(new THREE.Matrix4().makeTranslation(s * (L / 2 + 0.008), (R + inner) / 2, 0)));
          this.slots.push(j);
        }
        teeth.push(); // cuivre dans l'encoche : dessiné avec les têtes de bobine
      }
      // culasse feuilletée, ouverte sur la fenêtre
      const sh = new THREE.Shape();
      const [a0, a1] = [open + 0.92, open + TAU - 0.92];
      const P = (a: number, r: number): [number, number] => [Math.sin(a) * r, Math.cos(a) * r]; // (z, y)
      const N = 40;
      for (let i = 0; i <= N; i++) {
        const q = P(a0 + ((a1 - a0) * i) / N, R);
        if (i) sh.lineTo(...q);
        else sh.moveTo(...q);
      }
      for (let i = N; i >= 0; i--) sh.lineTo(...P(a0 + ((a1 - a0) * i) / N, R - 0.012));
      teeth.push(new THREE.ExtrudeGeometry(sh, { depth: L, bevelEnabled: false }).translate(0, 0, -L / 2).rotateY(-Math.PI / 2));
      add(setUV(merge(teeth), 8), hv.iron);
      const lips: G[] = [a0, a1].map((a) => around(box(L, 0.013, 0.0018, 0, R - 0.006, 0), a));
      add(merge(lips), t.cut);
      this.coils = new THREE.InstancedMesh(new THREE.CapsuleGeometry(((TAU * inner) / n) * 0.3, R - inner - 0.01, 4, 8), hv.coil, ends.length);
      ends.forEach((m, i) => this.coils.setMatrixAt(i, m));
      const bars: G[] = [];
      for (let i = 0; i < ends.length; i += 2) bars.push(new THREE.BoxGeometry(L + 0.008, (R - inner) * 0.72, ((TAU * inner) / n) * 0.34).applyMatrix4(new THREE.Matrix4().multiplyMatrices(ends[i], new THREE.Matrix4().makeTranslation(L / 2 + 0.008, 0, 0))));
      add(setUV(merge(bars), 8), wound);
      // rotor
      const rr = inner - 0.0025;
      if (spec.kind === 'asynchrone') {
        add(setUV(cyl(rr - 0.004, L * 0.94, 'x', 48), 8), hv.iron, this.rotor);
        const bars2: G[] = [ringX(rr * 0.72, rr, 0.008).translate(L * 0.485, 0, 0), ringX(rr * 0.72, rr, 0.008).translate(-L * 0.485, 0, 0)];
        for (let j = 0; j < 28; j++) bars2.push(around(box(L * 0.97, 0.007, 0.0052, 0, rr - 0.0035, 0), (j * TAU) / 28));
        add(setUV(merge(bars2), 8), t.copper, this.rotor);
      } else {
        add(setUV(cyl(rr - 0.0045, L * 0.94, 'x', 48), 8), hv.iron, this.rotor);
        const mags: G[][] = [[], []];
        const w = ((0.8 * TAU) / (2 * p)) / 2;
        for (let j = 0; j < 2 * p; j++) {
          const s2 = new THREE.Shape();
          s2.absarc(0, 0, rr, -w, w, false);
          s2.absarc(0, 0, rr - 0.006, w, -w, true);
          mags[j % 2].push(new THREE.ExtrudeGeometry(s2, { depth: L * 0.92, bevelEnabled: false, curveSegments: 8 }).translate(0, 0, -L * 0.46).rotateY(Math.PI / 2).rotateX((j * TAU) / (2 * p)));
        }
        add(setUV(merge(mags[0]), 8), hv.north, this.rotor);
        add(setUV(merge(mags[1]), 8), hv.south, this.rotor);
      }
      add(setUV(merge([cyl(shaft, L + 0.06, 'x', 24), cyl(shaft + 0.01, L + 0.012, 'x', 24)]), 8), t.chain, this.rotor);
      add(new THREE.CylinderGeometry(R + 0.011, R + 0.011, L + 0.045, 48, 1, true).rotateZ(Math.PI / 2), t.caseGlass, this.group, true, 4);
    }
    this.coils.frustumCulled = false;
    this.group.add(focus.tag(this.coils, HV));
    for (let i = 0; i < this.coils.count; i++) this.coils.setColorAt(i, MotorUnit.OFF);
  }

  private readonly col = new THREE.Color();
  /** @param sense sens d'affichage : −1 si l'arbre tourne à l'envers du repère. */
  update(k: VisualClock, sense = 1): void {
    const m = this.motor;
    this.rotor.rotation.x = -sense * (k.rotors[this.index] ?? 0);
    const load = clamp(Math.hypot(m.iq, m.id * 0.7) / m.iMax, 0, 1);
    const amp = load > 0.004 ? 0.25 + 0.75 * Math.sqrt(load) : 0;
    const lead = (m.iq >= 0 ? 1 : -1) * (Math.PI / 2); // le champ devance le rotor d'un quart de pas polaire quand il pousse
    const th = (k.fields[this.index] ?? 0) + lead;
    for (let i = 0; i < this.slots.length; i++) {
      const B = Math.cos(th + (sense * this.slots[i] * Math.PI) / 3) * amp;
      this.col.copy(MotorUnit.OFF).lerp(B > 0 ? MotorUnit.P : MotorUnit.N, Math.abs(B));
      this.coils.setColorAt(i, this.col);
    }
    if (this.coils.instanceColor) this.coils.instanceColor.needsUpdate = true;
    const hot = smoothstep(95, 185, m.winding);
    this.wound.emissive.setRGB(1, 0.16 + 0.2 * hot, 0.02);
    this.wound.emissiveIntensity = hot * 1.4;
  }
}

function ringX(r0: number, r1: number, t: number): G {
  const s = new THREE.Shape();
  s.absarc(0, 0, r1, 0, TAU, false);
  const h = new THREE.Path();
  h.absarc(0, 0, r0, 0, TAU, true);
  s.holes.push(h);
  return new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 40 }).translate(0, 0, -t / 2).rotateY(Math.PI / 2);
}

/** Implantation d'un pont électrique : axe des roues, plan des engrenages, sens de sortie du moteur. */
export interface EAxleSite {
  x: number;
  y: number;
  /** Plan des engrenages (z châssis) pour chaque moteur, et côté où sort son corps (+1 = vers la droite). */
  gear: number[];
  body: (1 | -1)[];
  /** Moteur devant (+1) ou derrière (−1) l'axe des roues, et montée de son axe (m). */
  ahead: 1 | -1;
  up: number;
}

/**
 * Pont électrique : un ou deux moteurs parallèles à l'essieu, chacun suivi d'un réducteur à deux étages. La grande roue est solidaire de la
 * cage du différentiel, ou directement de l'arbre de roue quand il y a un moteur par roue.
 */
export class EAxle {
  readonly motors: MotorUnit[] = [];
  readonly inverterAt: THREE.Vector3[] = [];
  private readonly gears: { mid: THREE.Group; big: THREE.Group; r1: number; r2: number }[] = [];
  readonly spans: { from: number; to: number }[] = [];

  constructor(c: Ctx, hv: HvMaterials, parent: THREE.Object3D, spec: MotorSpec, motors: EMotor[], first: number, site: EAxleSite) {
    const { t, focus } = c;
    // repère du pont : X = axe des roues (vers la droite), Z = vers l'arrière de la voiture
    const g = new THREE.Group();
    g.position.set(site.x, site.y, 0);
    g.rotation.y = -Math.PI / 2;
    parent.add(g);
    const add = (geo: G, mat: THREE.Material, to: THREE.Object3D, hide = false, order = 0): THREE.Mesh => put(geo, mat, to, focus, TRX, hide, order);
    const { R, L } = motorSize(spec, false);
    motors.forEach((m, i) => {
      const zg = site.gear[i];
      const out = site.body[i];
      const total = spec.ratio;
      const s1 = total > 6 ? Math.sqrt(total) * 1.06 : Math.sqrt(total) * 1.0;
      const n1 = 21;
      const n2 = Math.round(n1 * s1);
      const n3 = 19;
      const n4 = Math.round((n3 * total) / (n2 / n1));
      // grande roue ≈ 9 cm de rayon, premier étage plus fin ; l'entraxe total laisse passer l'arbre de roue sous le moteur
      const m2 = clamp(0.186 / n4, 0.0016, 0.0042);
      const C2 = ((n3 + n4) * m2) / 2;
      const want = Math.max(R + 0.042, 0.128);
      const m1 = clamp(((want - 0.35 * C2) * 1.25) / (n1 + n2), 0.0013, 0.0028);
      const C1 = ((n1 + n2) * m1) / 2;
      const D = clamp(want, Math.abs(C2 - C1) + 0.004, C1 + C2 - 0.003);
      const dir = Math.atan2(site.up, D); // montée de l'axe moteur
      const ax = -site.ahead; // Z local : arrière
      const M = [Math.sin(dir) * D, ax * Math.cos(dir) * D]; // (y, z) du moteur
      // position de l'arbre intermédiaire : triangle C1, C2, D, replié vers le haut
      const a = (C2 * C2 - C1 * C1 + D * D) / (2 * D);
      const h = Math.sqrt(Math.max(C2 * C2 - a * a, 0));
      const u = [M[0] / D, M[1] / D];
      const I = [u[0] * a + Math.abs(u[1]) * h, u[1] * a - u[0] * h * Math.sign(u[1] || 1)];
      const w1 = 0.02;
      const w2 = 0.026;
      const x1 = zg + out * 0.024; // premier étage, côté moteur
      const x2 = zg;
      const unit = new MotorUnit(c, hv, g, spec, m, first + i, false, site.ahead > 0 ? -Math.PI / 2 + 0.5 : Math.PI / 2 - 0.5, 0.012);
      const bx = x1 + out * (0.03 + L / 2 + 0.02);
      unit.group.position.set(bx, M[0], M[1]);
      this.motors.push(unit);
      this.spans.push({ from: Math.min(x2, bx + (out * L) / 2), to: Math.max(x2, bx + (out * L) / 2) });
      const ext = Math.abs(bx - x1);
      put(setUV(merge([cyl(0.0095, ext, 'x', 16).translate(-out * ext * 0.5, 0, 0), gearGeometry(n1, m1, w1, 0.0095).rotateZ(meshPhase(n2, n1)).rotateY(Math.PI / 2).translate(-out * ext, 0, 0)]), 8), t.gearIn, unit.rotor, focus, TRX);
      const mid = new THREE.Group();
      mid.position.set(0, I[0], I[1]);
      g.add(mid);
      add(setUV(merge([gearGeometry(n2, m1, w1 * 0.9, 0.01).rotateY(Math.PI / 2).translate(x1, 0, 0), flutedShaft(0.0125, 0.075, 8, 'x').translate(zg + out * 0.012, 0, 0)]), 8), t.gearFree, mid);
      add(setUV(gearGeometry(n3, m2, w2, 0.012).rotateZ(meshPhase(n4, n3)).rotateY(Math.PI / 2).translate(x2, 0, 0), 8), t.gearIn, mid);
      const big = new THREE.Group();
      g.add(big);
      const holes = merge([gearGeometry(n4, m2, w2 * 0.9, Math.max((n4 * m2) / 2 - 0.02, 0.03)), ...Array.from({ length: 5 }, (_, q) => box(Math.max((n4 * m2) / 2 - 0.045, 0.012), 0.014, 0.008, ((n4 * m2) / 2 - 0.018 + 0.03) / 2, 0, 0).rotateZ((q * TAU) / 5)), cyl(0.032, 0.022, 'z', 24)]).rotateY(Math.PI / 2);
      add(setUV(holes.translate(x2, 0, 0), 8), t.gearLit, big);
      this.gears.push({ mid, big, r1: n2 / n1, r2: n4 / n3 });
      // carter du réducteur : verre, contour des trois axes
      const rad = Math.max((n4 * m2) / 2 + 0.014, 0.06);
      const lo = Math.min(-rad, I[0] - 0.05, M[0] - 0.05);
      const hi = Math.max(rad, I[0] + (n2 * m1) / 2 + 0.012, M[0] + 0.05);
      const zmin = Math.min(-rad, M[1] - 0.05);
      const zmax = Math.max(rad, M[1] + 0.05);
      add(roundedBox(0.085, hi - lo, zmax - zmin, 0.02).translate(zg + out * 0.012, (hi + lo) / 2, (zmin + zmax) / 2), t.caseGlass, g, true, 4);
      this.inverterAt.push(v3(site.x - M[1], site.y + M[0] + R + 0.05, bx));
    });
  }

  /** @param carrier angle de la cage (ou des roues gauche et droite quand il y a deux moteurs). */
  update(k: VisualClock, angles: number[]): void {
    this.gears.forEach((q, i) => {
      const w = angles[Math.min(i, angles.length - 1)];
      q.big.rotation.x = -w;
      q.mid.rotation.x = w * q.r2;
      this.motors[i].update(k, 1);
    });
  }
}

/**
 * Batterie haute tension : modules dont la hauteur de charge se lit, barres de cuivre, relais principaux qui se ferment au contact,
 * calculateur. Elle rougit si elle chauffe.
 */
export class HvPack {
  readonly group = new THREE.Group();
  readonly terminals: [THREE.Vector3, THREE.Vector3];
  private readonly level: THREE.InstancedMesh;
  private readonly levelMat: THREE.MeshStandardMaterial;
  private readonly relays: THREE.Group[] = [];
  private readonly cells: { x: number; z: number }[] = [];
  private readonly h: number;
  private readonly led: THREE.MeshBasicMaterial;

  constructor(private readonly c: Ctx, hv: HvMaterials, parent: THREE.Object3D, at: [number, number, number], size: [number, number, number], floor: boolean) {
    const { t, focus, v } = c;
    const g = this.group;
    g.position.set(...at);
    parent.add(g);
    const [lx, ly, lz] = size;
    const add = (geo: G, mat: THREE.Material, to: THREE.Object3D = g, hide = false, order = 0): THREE.Mesh => put(geo, mat, to, focus, HV, hide, order);
    add(roundedBox(lx, ly, lz, 0.014), t.battery, g, true, 4);
    add(setUV(box(lx * 0.985, 0.006, lz * 0.985, 0, -ly / 2 + 0.006, 0), 4), hv.shell);
    // modules : deux rangées sous le plancher, un bloc compact sinon
    const nx = floor ? Math.max(4, Math.round((lx - 0.28) / 0.34)) : Math.max(2, Math.round(lx / 0.16));
    const nz = floor ? 2 : Math.max(1, Math.round(lz / 0.3));
    const ex = floor ? 0.24 : 0.02;
    const mx = (lx - ex - 0.03) / nx;
    const mz = (lz - 0.05) / nz;
    const h = (this.h = ly - 0.035);
    const trays: G[] = [];
    const bars: G[] = [];
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        const x = lx / 2 - ex - 0.015 - (i + 0.5) * mx;
        const z = -lz / 2 + 0.025 + (j + 0.5) * mz;
        this.cells.push({ x, z });
        for (const s of [-1, 1]) trays.push(box(0.004, h, mz * 0.94, x + (s * mx * 0.94) / 2, -0.004, z), box(mx * 0.94, h, 0.004, x, -0.004, z + (s * mz * 0.94) / 2));
        const n = Math.max(3, Math.round(mx / 0.05));
        for (let q = 0; q < n; q++) trays.push(box(0.0025, h * 0.94, mz * 0.9, x - mx * 0.45 + ((q + 0.5) * mx * 0.9) / n, -0.004, z));
        if (i < nx - 1) bars.push(box(mx * 0.5, 0.004, 0.03, x - mx / 2, h / 2 + 0.002, z + (i % 2 ? 0.25 : -0.25) * mz));
      }
    if (nz > 1) bars.push(box(0.03, 0.004, mz, lx / 2 - ex - 0.015 - (nx - 0.5) * mx, h / 2 + 0.002, 0));
    add(setUV(merge(trays), 6), t.lead);
    if (bars.length) add(setUV(merge(bars), 8), t.copper);
    this.levelMat = new THREE.MeshStandardMaterial({ color: 0x2fae6b, roughness: 0.45, emissive: 0x2fae6b, emissiveIntensity: 0.55, transparent: true, opacity: 0.85 });
    this.level = new THREE.InstancedMesh(new THREE.BoxGeometry(mx * 0.9, 1, mz * 0.9).translate(0, 0.5, 0), this.levelMat, this.cells.length);
    this.level.frustumCulled = false;
    g.add(focus.tag(this.level, HV));
    // boîtier de relais : deux contacts mobiles et le calculateur de batterie
    const bx = floor ? lx / 2 - 0.12 : lx / 2 - 0.05;
    const by = floor ? 0 : ly / 2 + 0.035;
    const bz = floor ? lz * 0.24 : 0;
    add(setUV(roundedBox(floor ? 0.17 : 0.1, floor ? h * 0.8 : 0.05, floor ? lz * 0.36 : 0.16, 0.006).translate(bx, by, floor ? -lz * 0.24 : -0.02), 6), t.plastic);
    this.led = new THREE.MeshBasicMaterial({ color: 0x20242b, toneMapped: false });
    add(new THREE.SphereGeometry(0.007, 10, 8).translate(bx, by + (floor ? h * 0.42 : 0.028), floor ? -lz * 0.24 : -0.02), this.led);
    const tz = [bz - 0.05, bz + 0.05];
    for (const z of tz) {
      const r = new THREE.Group();
      r.position.set(bx, by + 0.012, z);
      add(setUV(box(0.05, 0.005, 0.016), 8), t.copper, r);
      g.add(r);
      this.relays.push(r);
      add(setUV(merge([box(0.014, 0.02, 0.018, bx - 0.022, by, z), box(0.014, 0.02, 0.018, bx + 0.022, by, z), cyl(0.012, 0.022, 'y', 16).translate(bx, by - 0.018, z)]), 8), t.darkAlu);
    }
    this.terminals = [v3(at[0] + bx + 0.03, at[1] + by, at[2] + tz[0]), v3(at[0] + bx + 0.03, at[1] + by, at[2] + tz[1])];
    void v;
  }

  private readonly m4 = new THREE.Matrix4();
  update(real: number): void {
    const b = this.c.v.power!.battery;
    const y = Math.max(0.004, this.h * 0.92 * clamp(b.soc, 0, 1));
    this.cells.forEach((q, i) => this.level.setMatrixAt(i, this.m4.makeScale(1, y, 1).setPosition(q.x, -this.h / 2 - 0.002, q.z)));
    this.level.instanceMatrix.needsUpdate = true;
    const s = b.soc;
    this.levelMat.color.setHex(s < 0.15 ? 0xd8402e : s < 0.35 ? 0xe09a1c : 0x2fae6b);
    this.levelMat.emissive.copy(this.levelMat.color).lerp(new THREE.Color(1, 0.12, 0.02), smoothstep(42, 66, b.temp));
    const k = 1 - Math.exp(-real / 0.05);
    for (const r of this.relays) r.position.y += ((b.closed && !b.cut ? 0 : 0.012) + (r.userData.y ??= r.position.y) - r.position.y) * k;
    this.led.color.setHex(b.cut ? 0xff3020 : b.closed ? 0x30ff90 : 0x20242b);
  }
}

/** Onduleur : trois modules de puissance, un condensateur, une carte de commande. Les modules s'éclairent avec le courant de leur phase. */
export class Inverter {
  readonly group = new THREE.Group();
  private readonly legs: THREE.MeshBasicMaterial[] = [];
  readonly dc: THREE.Vector3;
  readonly ac: THREE.Vector3[];

  constructor(c: Ctx, hv: HvMaterials, parent: THREE.Object3D, at: THREE.Vector3, private readonly motor: EMotor, private readonly index: number, scale = 1) {
    const { t, focus } = c;
    const g = this.group;
    g.position.copy(at);
    g.scale.setScalar(scale);
    parent.add(g);
    const add = (geo: G, mat: THREE.Material, hide = false, order = 0): THREE.Mesh => put(geo, mat, g, focus, HV, hide, order);
    add(roundedBox(0.19, 0.075, 0.2, 0.01), t.caseGlass, true, 4);
    add(setUV(merge([box(0.18, 0.01, 0.19, 0, -0.03, 0), ...Array.from({ length: 8 }, (_, i) => box(0.18, 0.012, 0.004, 0, -0.022, -0.085 + i * 0.024))]), 6), t.darkAlu);
    add(setUV(cyl(0.021, 0.15, 'z', 20).translate(-0.06, 0.006, 0), 6), hv.shell);
    add(setUV(box(0.075, 0.003, 0.17, 0.03, 0.026, 0), 6), new THREE.MeshStandardMaterial({ color: 0x1f7a4c, roughness: 0.6 }));
    for (let i = 0; i < 3; i++) {
      const m = new THREE.MeshBasicMaterial({ color: 0x301808, toneMapped: false });
      this.legs.push(m);
      add(box(0.06, 0.016, 0.044, 0.03, -0.006, (i - 1) * 0.056), m);
    }
    this.dc = at.clone().add(v3(-0.095 * scale, 0, 0));
    this.ac = [-1, 0, 1].map((i) => at.clone().add(v3(0.095 * scale, -0.01 * scale, i * 0.03 * scale)));
  }

  update(k: VisualClock): void {
    const load = clamp(Math.abs(this.motor.iq) / this.motor.iMax, 0, 1);
    const th = k.fields[this.index] ?? 0;
    this.legs.forEach((m, i) => {
      const a = Math.abs(Math.cos(th - (i * TAU) / 3)) * Math.sqrt(load);
      m.color.setRGB(0.18 + 1.5 * a, 0.09 + 0.62 * a, 0.04 + 0.08 * a);
    });
  }
}

/** Câbles orange : continu entre batterie et onduleurs, alternatif vers les moteurs. Les billes vont dans le sens de l'énergie. */
export class HvCables {
  private readonly dc: { a: FlowLine; b: FlowLine; motors: EMotor[] }[] = [];

  constructor(private readonly c: Ctx, private readonly hv: HvMaterials, private readonly parent: THREE.Object3D) {}

  tube(curve: THREE.Curve<THREE.Vector3>, r: number, seg = 60): void {
    put(tubeOf(curve, r, seg), this.hv.cable, this.parent, this.c.focus, HV);
  }
  /** Liaison continue : jaune quand la batterie donne, verte quand elle reçoit. */
  link(curve: THREE.Curve<THREE.Vector3>, motors: EMotor[], r = 0.0085): void {
    this.tube(curve, r, Math.max(30, Math.round(curve.getLength() / 0.03)));
    const a = new FlowLine(curve, 0.07, r * 1.6, this.hv.bead);
    const b = new FlowLine(curve, 0.07, r * 1.6, this.hv.back);
    for (const f of [a, b]) this.parent.add(this.c.focus.tag(f.mesh, HV, true));
    this.dc.push({ a, b, motors });
  }
  update(dt: number): void {
    for (const q of this.dc) {
      const P = q.motors.reduce((s, m) => s + m.power, 0);
      const s = Math.min(0.08 + Math.sqrt(Math.abs(P)) / 260, 1.6) * dt;
      q.a.update(s, P > 120);
      q.b.update(-s, P < -120);
    }
  }
}
