import * as THREE from 'three';
import { TAU, clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import type { Station } from './cockpit';
import { curveOf, tubeOf, type Focus, type System } from './focus';
import { box, cyl, gearGeometry, helixSpring, merge, setUV, tubeBetween, v3 } from './geo';
import type { Materials } from './materials';
import type { MechView } from './mechShared';
import { Mechanics } from './mechanics';
import { ModularMechanics } from './modular/mechanics';
import { SHIFT_TRAVEL, SHIFT_Y, SHIFT_Z } from './shiftGate';
import type { TechMaterials } from './techMaterials';

const UP = new THREE.Vector3(0, 1, 0);
const D: System[] = ['direction'];
const f = (x: number, d = 0): string => (Math.abs(x) < 0.5 * 10 ** -d ? (0).toFixed(d) : x.toFixed(d)).replace('.', ',').replace('-', '−');

/** Arbre entre deux points : l'axe local Y va de `a` vers `b`, `spin` tourne autour. */
function shaftGroup(a: THREE.Vector3, b: THREE.Vector3, parent: THREE.Object3D): { spin: THREE.Group; length: number; holder: THREE.Group } {
  const holder = new THREE.Group();
  const d = b.clone().sub(a);
  const length = d.length();
  holder.position.copy(a);
  holder.quaternion.setFromUnitVectors(UP, d.divideScalar(length));
  const spin = new THREE.Group();
  holder.add(spin);
  parent.add(holder);
  return { spin, length, holder };
}

/** Mâchoire de cardan au bout d'un arbre (deux oreilles et l'axe du croisillon), le long de X ou de Z. */
function yoke(y: number, along: 'x' | 'z', sign: 1 | -1): THREE.BufferGeometry {
  const parts = [cyl(0.0125, 0.016, 'y', 16).translate(0, y - sign * 0.026, 0), cyl(0.0052, 0.036, along, 12).translate(0, y, 0)];
  for (const s of [-1, 1]) {
    const o = s * 0.0145;
    parts.push(along === 'x' ? box(0.006, 0.034, 0.014, o, y - sign * 0.012, 0) : box(0.014, 0.034, 0.006, 0, y - sign * 0.012, o));
  }
  return merge(parts);
}

/**
 * Tringlerie des commandes, du poste de conduite aux organes : ce que le conducteur touche est relié pièce par pièce à ce qui agit.
 * Volant → colonne → barre de torsion → pignon → crémaillère → biellettes → roues ; pédales → câble, maître-cylindre, fourchette ;
 * levier → tringles → baladeurs ; frein à main → câble. Chaque pièce est posée d'après l'état de la simulation.
 */
export class Linkages {
  readonly group = new THREE.Group();
  private readonly upper: THREE.Group[] = [];
  private readonly lower: THREE.Group;
  private readonly torsion: THREE.MeshStandardMaterial;
  private readonly rackG = new THREE.Group();
  private readonly nut = new THREE.Group();
  private readonly motor = new THREE.Group();
  private readonly motorMat: THREE.MeshStandardMaterial;
  private readonly boots: THREE.Mesh[] = [];
  private readonly rails: THREE.Mesh[] = [];
  private readonly gas: THREE.Mesh[] = [];
  private readonly ferrule: THREE.Mesh[] = [];
  private readonly clutchRod: THREE.Mesh | null = null;
  private readonly clutchPiston: THREE.Mesh | null = null;
  private readonly slaveRod: THREE.Mesh | null = null;
  private readonly signal: THREE.MeshStandardMaterial | null = null;
  private readonly fork = new THREE.Group();
  private readonly clutchLine: THREE.MeshStandardMaterial;
  private readonly equalizer: THREE.Mesh;
  private readonly eqAt: THREE.Vector3;
  private readonly hbCable: THREE.MeshStandardMaterial;
  private readonly hbFront: THREE.Mesh;
  /** Crémaillère : axe de la barre au repos (repère châssis). */
  readonly rack: THREE.Vector3;
  private readonly pinionAt: THREE.Vector3;

  constructor(private readonly v: Vehicle, m: Materials, t: TechMaterials, focus: Focus, parent: THREE.Object3D, private readonly mech: MechView, private readonly desk: Station) {
    const { pedal: PEDAL, wheel: WHEEL, handbrake: HANDBRAKE, lever: LEVER } = desk;
    const own = mech instanceof Mechanics;
    parent.add(this.group);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, to: THREE.Object3D = this.group, sys: System[] = D, hide = false): THREE.Mesh => {
      const q = new THREE.Mesh(geo, mat);
      q.castShadow = true;
      q.receiveShadow = true;
      to.add(focus.tag(q, sys, hide));
      return q;
    };
    const steel = t.chain;
    const link = v.steering.left;
    const x0 = v.corners[0].x;
    const R = (this.rack = v3(x0 + link.inner[0], link.inner[1], 0));
    const spec = v.steering.spec;

    // ------------------------------------------------------------ colonne : volant → joints de cardan → barre de torsion → pignon
    const axis = v3(Math.cos(WHEEL.tilt), -Math.sin(WHEEL.tilt), 0);
    const pin = v3(0.9, -0.436, 0).normalize(); // axe du pignon, en travers de la crémaillère
    const n = v3(-pin.y, pin.x, 0); // du pignon vers la barre
    const P = (this.pinionAt = R.clone().addScaledVector(n, -(0.0098 + spec.pinionRadius)).add(v3(0, 0, -0.2)));
    const J0 = WHEEL.hub.clone().addScaledVector(axis, 0.02);
    const J1 = WHEEL.hub.clone().addScaledVector(axis, 0.45);
    const J2 = P.clone().addScaledVector(pin, -0.14);
    const top = shaftGroup(J0, J1, this.group);
    add(setUV(merge([cyl(0.0105, top.length - 0.03, 'y', 18).translate(0, (top.length - 0.03) / 2, 0), cyl(0.0112, 0.05, 'y', 6).translate(0, 0.03, 0), yoke(top.length, 'x', 1)]), 8), steel, top.spin);
    const jacket = add(cyl(0.024, 0.24, 'y', 28).translate(0, 0.17, 0), t.caseGlass, top.holder, D, true);
    jacket.renderOrder = 4;
    add(merge([0.06, 0.28].map((y) => cyl(0.023, 0.014, 'y', 24).translate(0, y, 0))), t.darkAlu, top.holder); // roulements de colonne
    const mid = shaftGroup(J1, J2, this.group);
    add(setUV(merge([yoke(0, 'z', -1), cyl(0.0085, mid.length * 0.56, 'y', 6).translate(0, 0.03 + mid.length * 0.28, 0), cyl(0.0125, mid.length * 0.4, 'y', 18).translate(0, mid.length * 0.76 - 0.03, 0), yoke(mid.length, 'x', 1)]), 8), steel, mid.spin);
    const inn = shaftGroup(J2, P, this.group);
    this.torsion = new THREE.MeshStandardMaterial({ color: 0xd9b24a, metalness: 0.4, roughness: 0.35, emissive: 0xff6a10, emissiveIntensity: 0 });
    add(setUV(merge([yoke(0, 'z', -1), cyl(0.0095, 0.03, 'y', 18).translate(0, 0.041, 0)]), 8), steel, inn.spin);
    this.upper.push(top.spin, mid.spin, inn.spin);
    this.lower = new THREE.Group();
    inn.holder.add(this.lower);
    // repères de part et d'autre de la barre de torsion : leur écart est la torsion mesurée par le capteur
    add(cyl(0.0042, 0.05, 'y', 12).translate(0, 0.081, 0), this.torsion, this.lower);
    add(box(0.003, 0.012, 0.02, 0, 0.055, 0.009), t.current, inn.spin, D, true);
    add(merge([cyl(0.0095, 0.016, 'y', 18).translate(0, 0.108, 0), box(0.003, 0.012, 0.02, 0, 0.072, 0.009)]), steel, this.lower);
    add(gearGeometry(7, (2 * spec.pinionRadius) / 7, 0.036, 0.003).rotateX(Math.PI / 2).translate(0, inn.length, 0), t.gearLit, this.lower);
    const ph = add(cyl(0.0225, 0.075, 'y', 28).translate(0, inn.length - 0.03, 0), t.caseGlass, inn.holder, D, true);
    ph.renderOrder = 4;

    // ------------------------------------------------------------ crémaillère, vis à billes et moteur d'assistance
    this.rackG.position.copy(R);
    this.group.add(this.rackG);
    const half = spec.innerHalf;
    const pitch = Math.PI * ((2 * spec.pinionRadius) / 7);
    const teeth: THREE.BufferGeometry[] = [];
    for (let z = -0.285; z < -0.115; z += pitch) teeth.push(box(0.018, 0.0055, pitch * 0.46, 0, 0, z));
    const teethG = merge(teeth);
    teethG.translate(0, -0.0098, 0).rotateZ(Math.atan2(n.y, n.x) - Math.PI / 2);
    add(setUV(merge([cyl(0.011, 2 * half - 0.02, 'z', 22), teethG]), 8), t.prop, this.rackG);
    const thread = helixSpring(0.0113, 0.0016, 22, 18).scale(1, 0.24, 1).rotateX(Math.PI / 2).translate(0, 0, 0.08);
    add(thread, t.cam, this.rackG);
    for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.0165, 18, 12).translate(0, 0, s * half), m.chrome, this.rackG);
    const hs = add(merge([cyl(0.021, 0.6, 'z', 30).translate(R.x, R.y, 0), cyl(0.034, 0.05, 'z', 30).translate(R.x, R.y, 0.2)]), t.caseGlass, this.group, D, true);
    hs.renderOrder = 4;
    add(merge([-0.24, 0.26].flatMap((z) => [box(0.05, 0.016, 0.03, R.x - 0.012, R.y - 0.028, z), cyl(0.008, 0.02, 'y', 12).translate(R.x - 0.03, R.y - 0.036, z)])), t.darkAlu);
    this.nut.position.set(R.x, R.y, 0.2);
    this.group.add(this.nut);
    add(merge([gearGeometry(34, 0.0014, 0.012, 0.0125), cyl(0.0175, 0.034, 'z', 24)]), t.cam, this.nut);
    const mz = 0.125;
    const my = R.y - 0.062;
    this.motor.position.set(R.x, my, mz);
    this.group.add(this.motor);
    this.motorMat = t.copper.clone();
    this.motorMat.emissive.setHex(0xff5a10);
    this.motorMat.emissiveIntensity = 0;
    add(merge(Array.from({ length: 6 }, (_, i) => box(0.012, 0.02, 0.07, 0, 0.014, 0).rotateZ((i * TAU) / 6))), this.motorMat, this.motor);
    add(merge([cyl(0.005, 0.17, 'z', 14).translate(0, 0, 0.02), gearGeometry(13, 0.0014, 0.012, 0.004).translate(0, 0, 0.075)]), steel, this.motor);
    const mh = add(cyl(0.031, 0.1, 'z', 32).translate(R.x, my, mz), t.caseGlass, this.group, D, true);
    mh.renderOrder = 4;
    const gap = R.y - my;
    add(merge([box(0.0022, gap, 0.012, R.x + 0.0245, R.y - gap / 2, 0.2).rotateZ(0), box(0.0022, gap, 0.012, R.x - 0.0245, R.y - gap / 2, 0.2)]), t.belt);
    const bootPts: THREE.Vector2[] = [];
    for (let i = 0; i <= 20; i++) bootPts.push(new THREE.Vector2(0.0195 - 0.0065 * (i / 20) + (i % 2 ? 0.0055 : 0), i / 20));
    const bootG = new THREE.LatheGeometry(bootPts, 22).rotateX(Math.PI / 2);
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.85, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    for (let i = 0; i < 2; i++) this.boots.push(add(bootG, bootMat, this.group));

    // ------------------------------------------------------------ accélérateur : câble de la pédale au papillon
    const cableMat = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.55 });
    const s0 = v3(PEDAL.x + 0.075, PEDAL.gasPivot + 0.064, PEDAL.gasZ);
    if (own) {
    const TH = mech.ports.throttle!;
    const qy = TH.y + 0.062;
    const quad = cyl(0.0155, 0.008, 'y', 26).translate(0, 0.062, 0);
    (mech as Mechanics).throttleGroup.add(focus.tag(new THREE.Mesh(merge([quad, cyl(0.004, 0.06, 'y', 10).translate(0, 0.034, 0), box(0.012, 0.006, 0.005, -0.004, 0.062, -0.014)]), t.cam), ['direction', 'moteur']));
    const s1 = v3(TH.x - 0.075, qy, TH.z - 0.0155);
    add(tubeOf(curveOf([s0.x, s0.y, s0.z], [0.7, 0.12, -0.3], [0.92, 0.17, -0.31], [1.1, 0.15, -0.26], [s1.x, s1.y, s1.z]), 0.0042, 70), cableMat, this.group, ['direction', 'moteur']);
    add(merge([cyl(0.0065, 0.018, 'x', 12).translate(s0.x, s0.y, s0.z), cyl(0.0065, 0.018, 'x', 12).translate(s1.x, s1.y, s1.z), box(0.004, 0.05, 0.02, s1.x, s1.y - 0.02, s1.z)]), t.darkAlu, this.group, ['direction', 'moteur']);
    for (let i = 0; i < 2; i++) {
      this.gas.push(add(cyl(0.0016, 1, 'x', 8).translate(0.5, 0, 0), m.chrome, this.group, ['direction', 'moteur']));
      this.ferrule.push(add(new THREE.SphereGeometry(0.0048, 12, 8), t.current, this.group, ['direction', 'moteur']));
    }
    this.gas[0].position.set(PEDAL.x, s0.y, s0.z);
    this.gas[1].position.copy(s1);
    } else {
      // pédale électronique : un capteur d'angle, deux fils jusqu'au calculateur, qui commande papillon, injecteurs et onduleurs
      const ecu = (mech as ModularMechanics).at.ecu;
      this.signal = new THREE.MeshStandardMaterial({ color: 0x2f63c9, roughness: 0.5, emissive: 0x3a8cff, emissiveIntensity: 0 });
      const SG: System[] = ['direction', 'electricite'];
      add(merge([box(0.05, 0.05, 0.03, s0.x - 0.05, PEDAL.gasPivot, PEDAL.gasZ + 0.03), cyl(0.013, 0.04, 'z', 16).translate(s0.x - 0.05, PEDAL.gasPivot, PEDAL.gasZ + 0.02)]), t.plastic, this.group, SG);
      const a = v3(s0.x - 0.03, PEDAL.gasPivot + 0.02, PEDAL.gasZ + 0.03);
      const mid1 = v3((a.x + ecu.x) / 2, Math.max(a.y, ecu.y) + 0.12, (a.z + ecu.z) / 2);
      for (const d of [-0.006, 0.006]) add(tubeOf(new THREE.CatmullRomCurve3([v3(a.x, a.y, a.z + d), v3(mid1.x, mid1.y, mid1.z + d), v3(ecu.x - 0.06, ecu.y + 0.03, ecu.z + d), v3(ecu.x - 0.04, ecu.y, ecu.z + d)], false, 'catmullrom', 0.3), 0.0032, 50), this.signal, this.group, SG);
    }

    // ------------------------------------------------------------ embrayage : maître-cylindre, conduite, cylindre récepteur, fourchette
    const CL: System[] = ['direction', 'transmission'];
    const cz = PEDAL.clutchZ;
    this.clutchLine = new THREE.MeshStandardMaterial({ color: 0x3f6fb5, roughness: 0.35, metalness: 0.2, emissive: 0x3a8cff, emissiveIntensity: 0 });
    const port = v.gearbox.hasPedal ? mech.ports.clutch : null;
    if (port) {
    this.clutchRod = add(cyl(0.005, 0.075, 'x', 12).translate(0.0375, 0, 0), m.chrome, this.group, CL);
    const mcyl = add(cyl(0.0125, 0.11, 'x', 24).translate(PEDAL.x + 0.14, PEDAL.rod, cz), t.caseGlass, this.group, CL, true);
    mcyl.renderOrder = 4;
    this.clutchPiston = add(merge([cyl(0.0105, 0.01, 'x', 20), cyl(0.0105, 0.004, 'x', 20).translate(0.012, 0, 0)]), t.brakePiston, this.group, CL);
    // cylindre récepteur et fourchette : repère du volant moteur, tourné avec le moteur s'il est en travers
    this.bell.position.copy(port);
    this.bell.rotation.y = mech.engine.rotation.y;
    this.group.add(this.bell);
    this.bell.updateMatrix();
    const slave = v3(0.012, -0.01, -0.205);
    const sIn = v3(slave.x + 0.075, slave.y, slave.z).applyMatrix4(this.bell.matrix);
    const far = Math.abs(sIn.x - PEDAL.x) > 1.2;
    const fy = 0.075 - v.plan.reach.low;
    const px = PEDAL.x + 0.195;
    add(tubeOf(own ? curveOf([0.695, PEDAL.rod, cz], [0.735, 0.05, cz + 0.02], [0.74, -0.12, -0.4], [0.86, -0.22, -0.27], [sIn.x, sIn.y, sIn.z])
      : far ? curveOf([px, PEDAL.rod, cz], [px + 0.04, PEDAL.rod - 0.08, cz + 0.02], [px + 0.02, fy + 0.04, cz + 0.1], [px - 0.2, fy, -0.3], [(px + sIn.x) / 2, fy, -0.3], [sIn.x + 0.25, fy + 0.02, -0.28], [sIn.x + 0.06, sIn.y - 0.02, sIn.z - 0.02], [sIn.x, sIn.y, sIn.z])
      : curveOf([px, PEDAL.rod, cz], [px + 0.04, PEDAL.rod - 0.06, cz + 0.02], [(px + sIn.x) / 2 + 0.03, (PEDAL.rod + sIn.y) / 2 - 0.05, (cz + sIn.z) / 2 - 0.04], [sIn.x, sIn.y, sIn.z]), 0.0046, 80), this.clutchLine, this.group, CL);
    const sc = add(cyl(0.0145, 0.07, 'x', 24).translate(slave.x + 0.04, slave.y, slave.z), t.caseGlass, this.bell, CL, true);
    sc.renderOrder = 4;
    this.slaveRod = add(merge([cyl(0.0125, 0.012, 'x', 20).translate(0.03, 0, 0), cyl(0.004, 0.07, 'x', 10).translate(-0.01, 0, 0)]), m.chrome, this.bell, CL);
    this.slaveRod.position.copy(slave);
    this.fork.position.set(-0.062, -0.01, -0.105);
    this.bell.add(this.fork);
    add(setUV(merge([box(0.012, 0.022, 0.2, 0, 0, 0.0), box(0.01, 0.05, 0.02, 0, 0, 0.088)]), 8), t.sleeve, this.fork, CL);
    add(cyl(0.008, 0.05, 'y', 14), m.steel, this.fork, CL);
    }

    // ------------------------------------------------------------ tringles de boîte : une par fourchette, au-dessus du carter
    const boxY = mech.engine.position.y + 0.1;
    const gv = own ? null : (mech as ModularMechanics).gears;
    const along = own || (v.gearbox.kind === 'manuelle' && v.spec.layout?.kind === 'long' && gv && gv.sleeveX.length > 0);
    const sy = SHIFT_Y + desk.cab.dy;
    if (along) {
      const xs = own ? [0, 1, 2].map((i) => (mech as Mechanics).sleeveWorldX(i)) : gv!.sleeveX.map((x) => x + mech.engine.position.x);
      xs.forEach((x, i) => {
        const z = (i - 1) * SHIFT_Z;
        const g = merge([tubeBetween(v3(LEVER.x, sy, z), v3(x, sy, z), 0.0036, 10), tubeBetween(v3(x, sy, z), v3(x, boxY, 0), 0.0036, 8), box(0.016, 0.012, 0.0072, LEVER.x, sy, z)]);
        this.rails.push(add(setUV(g, 8), t.sleeve, this.group, CL));
      });
    } else if (gv) {
      // deux câbles pour une boîte à levier éloignée, un simple fil pour un sélecteur électronique
      const cable = v.gearbox.kind === 'manuelle';
      const to = (mech as ModularMechanics).at.gearbox!(3).clone().add(v3(0, 0.08, 0));
      const fy = 0.08 - v.plan.reach.low;
      const s = Math.sign(to.x - LEVER.x) || 1;
      const close = Math.abs(to.x - LEVER.x) < 0.75;
      const path = (d: number): THREE.Vector3[] => close ? [v3(LEVER.x, sy, d), v3((LEVER.x + to.x) / 2, Math.min(sy, to.y) + 0.03, d * 2 + to.z * 0.5), v3(to.x, to.y, to.z + d * 2)] : [v3(LEVER.x, sy, d), v3(LEVER.x + s * 0.12, (sy + fy) / 2, d * 2), v3(LEVER.x + s * 0.3, fy + 0.03, d * 3 + 0.05), v3(to.x - s * 0.3, fy + 0.05, d * 3 + 0.05), v3(to.x - s * 0.08, to.y + 0.04, to.z + d * 2), v3(to.x, to.y, to.z + d * 2)];
      for (const d of cable ? [-0.012, 0.012] : [0]) add(tubeOf(new THREE.CatmullRomCurve3(path(d), false, 'catmullrom', 0.3), cable ? 0.0052 : 0.003, 70), cable ? cableMat : t.cableSig, this.group, CL);
    }

    // ------------------------------------------------------------ frein à main : câble, palonnier, deux gaines vers l'arrière
    const HB: System[] = ['direction', 'freins'];
    this.hbCable = new THREE.MeshStandardMaterial({ color: 0x30343b, roughness: 0.5, emissive: 0xff7a1a, emissiveIntensity: 0 });
    this.hbFront = add(cyl(0.0024, 1, 'x', 8).translate(-0.5, 0, 0), this.hbCable, this.group, HB);
    this.equalizer = add(merge([box(0.012, 0.01, 0.09), cyl(0.005, 0.03, 'x', 10).translate(0.012, 0, 0)]), t.cam, this.group, HB);
    const xr = v.corners[2].x;
    const eq = (this.eqAt = own ? v3(-0.82, -0.275, 0.012) : v3(Math.max(HANDBRAKE.x - 0.46, xr + 0.3), Math.max(HANDBRAKE.y - 0.175, 0.085 - v.plan.reach.low), 0.012));
    const wy = own ? -0.1 : v.corners[2].geom.wheel0[1] + 0.06;
    const wz = own ? 0.7 : v.corners[2].geom.wheel0[0] - 0.06;
    for (const s of [-1, 1]) add(tubeOf(curveOf([eq.x - 0.04, eq.y - 0.015, s * 0.04], [Math.max(eq.x - 0.2, xr + 0.24), eq.y - 0.045, s * 0.12], [xr + 0.22, eq.y - 0.025, s * 0.4], [xr + 0.14, wy - 0.07, s * (wz - 0.06)], [xr + 0.1, wy, s * wz]), 0.0042, 50), this.hbCable, this.group, HB);

    this.labels();
  }

  private readonly bell = new THREE.Group();

  update(): void {
    const { v } = this;
    const { pedal: PEDAL, handbrake: HANDBRAKE } = this.desk;
    const s = v.steering;
    for (const g of this.upper) g.rotation.y = -s.wheel;
    this.lower.rotation.y = -s.pinion;
    this.torsion.emissiveIntensity = clamp(Math.abs(s.columnTorque) / 9, 0, 1) * 1.4;
    this.rackG.position.z = -s.rack;
    this.nut.rotation.z = (s.rack / 0.007) * TAU;
    this.motor.rotation.z = this.nut.rotation.z * (34 / 13);
    this.motorMat.emissiveIntensity = clamp(Math.abs(s.assistForce) / s.spec.assistMax, 0, 1) * 1.6;
    const half = s.spec.innerHalf;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const L = Math.max(half - side * s.rack - 0.292, 0.02);
      const b = this.boots[i];
      b.position.set(this.rack.x, this.rack.y, side * 0.292);
      b.scale.set(1, 1, side * L);
    }
    // accélérateur
    if (this.signal) this.signal.emissiveIntensity = 1.3 * v.throttleEff;
    if (this.gas.length) {
    const pull = 0.065 * Math.sin(0.32 * v.throttleEff);
    const px = PEDAL.x - pull;
    this.gas[0].position.x = px;
    this.gas[0].scale.x = PEDAL.x + 0.075 - px;
    this.gas[1].scale.x = 0.075;
    this.ferrule[0].position.set(px + 0.018, this.gas[0].position.y, this.gas[0].position.z);
    this.ferrule[1].position.set(this.gas[1].position.x + 0.045 - pull, this.gas[1].position.y, this.gas[1].position.z);
    }
    // embrayage : 13 cm à la pédale, 3,2 cm au maître-cylindre, 2 cm au récepteur, 1 cm à la butée
    const c = v.clutch.pedal;
    if (this.clutchRod && this.clutchPiston && this.slaveRod) {
    const push = 0.0325 * c;
    this.clutchRod.position.set(PEDAL.x + push, PEDAL.rod, PEDAL.clutchZ);
    this.clutchPiston.position.set(PEDAL.x + 0.088 + push, PEDAL.rod, PEDAL.clutchZ);
    this.clutchLine.emissiveIntensity = Math.sqrt(clamp(c, 0, 1)) * 0.9;
    const back = 0.012 * c;
    this.slaveRod.position.x = 0.012 - back;
    this.fork.rotation.y = -Math.asin(clamp(back / 0.1, -0.3, 0.3));
    }
    // boîte
    const sh = this.mech.shift;
    this.rails.forEach((r, i) => (r.position.x = Math.abs(sh.col - (i - 1)) < 0.5 ? SHIFT_TRAVEL * sh.row : 0));
    // frein à main
    const h = v.handbrakeEff;
    this.hbCable.emissiveIntensity = h * 1.1;
    const { y: ey } = this.eqAt;
    const ex = this.eqAt.x + 0.014 * h;
    this.equalizer.position.set(ex, ey, 0.012);
    const a = 0.06 + 0.5 * h;
    const hx = HANDBRAKE.x + 0.03 * Math.sin(a);
    const hy = HANDBRAKE.y - 0.03 * Math.cos(a);
    const dir = v3(ex + 0.02 - hx, ey - hy, 0.012 - HANDBRAKE.z);
    this.hbFront.position.set(hx, hy, HANDBRAKE.z);
    this.hbFront.scale.x = dir.length();
    this.hbFront.quaternion.setFromUnitVectors(v3(-1, 0, 0), dir.normalize());
  }

  private labels(): void {
    const { pedal: PEDAL, wheel: WHEEL, handbrake: HANDBRAKE, lever: LEVER, cab } = this.desk;
    const own = this.mech instanceof Mechanics;
    const s = this.v.steering;
    const deg = (r: number): string => f((r * 180) / Math.PI);
    const c = this.v.corners;
    const side = (x: number): string => (Math.abs(x) < 0.01 ? 'droit devant' : x > 0 ? 'à gauche' : 'à droite');
    const R = this.rack;
    const tie = (i: 0 | 1): (() => THREE.Vector3) => {
      const q = v3(0, 0, 0);
      const l = i ? s.right : s.left;
      return () => q.set(R.x + 0.02, R.y + 0.02, (i ? 1 : -1) * (l.inner[2] + 0.13));
    };
    const rod = (x: number, broken: boolean, short: number): string => (broken ? '⚠ arrachée' : short > 0.004 ? `⚠ pliée de ${f(short * 1000)} mm` : `${x === 0 || Math.abs(x) < 20 ? 'aucun effort' : `${f(Math.abs(x))} N`}`);
    this.mech.labels.push(
      { title: 'Volant', tabs: D, zoom: [-150, 24, 1.1], at: WHEEL.hub.clone().add(v3(0, 0.17, 0)), value: () => `${f(Math.abs((s.wheel * 180) / Math.PI))}° ${side(s.wheel)} · mains ${f(Math.abs(s.handTorque), 1)} N·m` },
      { title: 'Colonne et cardans', tabs: D, at: v3(0.518 + cab.dx, -0.002 + cab.dy, WHEEL.hub.z), value: () => `${f(Math.abs(s.columnTorque), 1)} N·m transmis` },
      { title: 'Barre de torsion', tabs: D, zoom: [-52, 28, 0.55], at: this.pinionAt.clone().add(v3(-0.05, 0.03, 0)), value: () => `vrillée de ${f(Math.abs(((s.wheel - s.pinion) * 180) / Math.PI), 1)}°` },
      { title: 'Pignon et crémaillère', tabs: D, zoom: [-60, 14, 0.5], at: () => v3(R.x, R.y, -0.2 - s.rack), value: () => `${f(Math.abs(s.rack) * 1000)} mm ${side(s.rack)}` },
      { title: 'Moteur d’assistance', tabs: D, zoom: [28, 12, 0.6], at: v3(R.x + 0.03, R.y - 0.062, 0.125), value: () => (s.amps > 0.3 ? `${f(Math.abs(s.assistForce))} N · ${f(s.amps, 1)} A` : 'au repos') },
      { title: 'Biellette gauche', tabs: D, at: tie(0), value: () => rod(s.rodL, s.broken[0], s.short[0]) },
      { title: 'Biellette droite', tabs: D, at: tie(1), value: () => rod(s.rodR, s.broken[1], s.short[1]) },
      { title: 'Roue avant gauche', tabs: D, at: () => v3(c[0].x, c[0].pose.wheel[1] + 0.3, -c[0].pose.wheel[0]), value: () => `${deg(Math.abs(c[0].steer))}°` },
      { title: 'Roue avant droite', tabs: D, at: () => v3(c[1].x, c[1].pose.wheel[1] + 0.3, c[1].pose.wheel[0]), value: () => `${deg(Math.abs(c[1].steer))}°` },
      { title: 'Accélérateur', tabs: D, zoom: [-140, 20, 0.8], at: v3(PEDAL.x - 0.01, PEDAL.pad + 0.055, PEDAL.gasZ), value: (v) => `${f(v.throttleEff * 100)} %${own || this.mech.ports.throttle ? ` · papillon ${f(v.engine.throttleAngle)}°` : ' · signal au calculateur'}` },
      { title: 'Pédale de frein', tabs: D, zoom: [-140, 20, 0.8], at: v3(PEDAL.x - 0.02, PEDAL.pad + 0.015, PEDAL.brakeZ), value: (v) => `${f(v.brakes.pedalForce)} N · ${f(v.brakes.pedalTravel * 1000)} mm` },
      ...(this.clutchRod ? [{ title: 'Pédale d’embrayage', tabs: D, zoom: [-140, 20, 0.8] as [number, number, number], at: v3(PEDAL.x - 0.02, PEDAL.pad + 0.035, PEDAL.clutchZ), value: (v: Vehicle) => `${f(v.clutch.pedal * 100)} % · disque ${f(v.clutch.engagement() * 100)} % serré` }] : []),
      { title: 'Levier et tringles', tabs: D, zoom: [-140, 34, 0.9], at: v3(LEVER.x, LEVER.y + 0.125, 0), value: (v) => (v.gearbox.isShifting && v.gearbox.kind !== 'double' && v.gearbox.kind !== 'automatique' ? 'synchronisation…' : v.gearbox.gear === 0 ? 'point mort' : v.gearbox.gear === -1 ? 'marche arrière' : `rapport ${v.gearbox.gear}`) },
      { title: 'Frein à main', tabs: D, zoom: [150, 30, 1.1], at: HANDBRAKE.clone().add(v3(0.15, 0.03, 0)), value: (v) => (v.handbrakeEff > 0.03 ? `câble tendu à ${f(v.handbrakeEff * 100)} %` : 'desserré') },
    );
  }
}
