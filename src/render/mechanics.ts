import * as THREE from 'three';
import { valveLift } from '../sim/engine';
import { DEG, TAU, clamp, smoothstep, wrap } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { ARROWS, Focus, FlowLine, curveOf, tubeOf, type System, type Tag } from './focus';
import { box, cyl, merge, roundedBox, setUV, v3 } from './geo';
import { PEDAL } from './cockpit';
import type { Materials } from './materials';
import {
  DECK,
  beltPath,
  beltRibbon,
  buildAlternator,
  buildBattery,
  buildClutch,
  buildCutEngine,
  buildDiffCut,
  buildDiffGears,
  buildGearboxCut,
  buildManifold,
  buildStarter,
  exhaustCurve,
  runnerCurve,
  sprocket,
  throttlePos,
} from './parts/cutawayParts';
import { COLLECTOR_LOCAL, CYL_PITCH, buildConrod, buildCrankshaft, buildDifferential, buildExhaust, buildGearbox, buildPiston, buildPropshaft, cylX } from './parts/powertrainParts';
import { buildCamshaft, buildValve, buildValveSpring } from './parts/valveParts';
import { SHIFT_TRAVEL, shiftGate } from './shiftGate';
import type { TechMaterials } from './techMaterials';

export const ENGINE_POS = new THREE.Vector3(1.05, -0.24, 0);
export const GEARBOX_X = 0.72;
export const DIFF_Y = -0.235;

type G = THREE.BufferGeometry;
type M = THREE.Material;

function add(geo: G, mat: M, parent: THREE.Object3D, cast = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/**
 * Horloge d'affichage : à 850 tr/min le vilebrequin fait déjà 85° par image, l'œil ne verrait que du scintillement. En vue technique,
 * TOUTES les pièces tournantes liées au moteur sont donc affichées avec le même facteur de ralenti (k), affiché à l'écran.
 * Rapports de transmission, phases et engrènements restent exacts ; les vitesses viennent de la simulation.
 */
export class VisualClock {
  psi = 0; // angle de cycle moteur 0..4π
  dPsi = 0;
  input = 0;
  counter = 0;
  prop = 0;
  carrier = 0;
  left = 0;
  right = 0;
  spider = 0;
  pinion = 0;
  alternator = 0;
  readonly gears: number[] = [];
  k = 1;

  /** @param dt temps simulé écoulé (s) ; `rate` = temps simulé / temps réel ; `slow` = limiter la vitesse visible. */
  update(v: Vehicle, dt: number, rate: number, slow: boolean): void {
    const e = v.engine;
    const gb = v.gearbox;
    const wL = v.corners[2].omega;
    const wR = v.corners[3].omega;
    const wC = v.shafts.carrier;
    const wP = gb.finalRatio * wC;
    const ref = Math.max(Math.abs(e.omega), Math.abs(v.inputOmega), Math.abs(wP) * 0.8) * rate;
    const target = slow ? Math.min(1, (4 + 4 * clamp(e.rpm / 7500, 0, 1)) / Math.max(ref, 1e-3)) : 1;
    this.k += (target - this.k) * (rate > 0 ? 1 - Math.exp(-dt / rate / 0.2) : 0);
    const h = dt * this.k;
    this.dPsi = e.omega * h;
    this.psi = wrap(this.psi + this.dPsi, 2 * TAU);
    const di = v.inputOmega * h;
    const [a, b] = gb.spec.inputStage;
    this.input = wrap(this.input + di, TAU);
    this.counter = wrap(this.counter + (di * a) / b, TAU);
    this.prop = wrap(this.prop + wP * h, TAU);
    this.carrier = wrap(this.carrier + wC * h, TAU);
    this.left = wrap(this.left + wL * h, TAU);
    this.right = wrap(this.right + wR * h, TAU);
    this.spider = wrap(this.spider + 0.5 * (wL - wR) * h, TAU);
    this.pinion = wrap(this.pinion + e.omega * 12 * h, TAU);
    this.alternator = wrap(this.alternator + e.omega * v.electrical.spec.alternator.ratio * h, TAU);
    for (let i = 0; i < gb.gearCount; i++) this.gears[i] = wrap((this.gears[i] ?? 0) + di / gb.forward[i], TAU);
  }
}

export type Stroke = 'admission' | 'compression' | 'combustion' | 'échappement';
/** Temps du cycle à la phase φ (°, 0 = PMH d'allumage). */
export const strokeAt = (deg: number): Stroke => (deg < 180 ? 'combustion' : deg < 360 ? 'échappement' : deg < 540 ? 'admission' : 'compression');

export interface Label {
  title: string;
  tabs: System[];
  /** Système ouvert au clic (vue d'ensemble). */
  goto?: System;
  at: THREE.Vector3 | (() => THREE.Vector3);
  value: (v: Vehicle) => string;
  /** Cadrage du zoom au clic (azimut, élévation, distance) ; par défaut, celui du système, rapproché. */
  zoom?: [az: number, el: number, dist: number];
}

/** Flèche d'effort : tige et pointe, longueur ajustée à chaque image. */
class Arrow {
  readonly group = new THREE.Group();
  private readonly shaft: THREE.Mesh;
  private readonly tip: THREE.Mesh;
  private readonly head: number;
  private static readonly Y = new THREE.Vector3(0, 1, 0);
  private readonly d = new THREE.Vector3();

  constructor(mat: THREE.Material, r: number) {
    this.head = r * 5;
    this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 14).translate(0, 0.5, 0), mat);
    this.tip = new THREE.Mesh(new THREE.ConeGeometry(r * 2.5, r * 5, 18).translate(0, r * 2.5, 0), mat);
    this.group.add(this.shaft, this.tip);
  }

  /** Pointe en (x, y, z) si la flèche appuie (dy < 0), départ en (x, y, z) sinon ; `len` = 0 : cachée. */
  set(x: number, y: number, z: number, dx: number, dy: number, dz: number, len: number): void {
    const on = ARROWS.on && len > 0.004 && !this.shaft.userData.off;
    this.shaft.visible = this.tip.visible = on;
    if (!on) return;
    this.group.quaternion.setFromUnitVectors(Arrow.Y, this.d.set(dx, dy, dz));
    const back = dy < 0 ? len : 0;
    this.group.position.set(x - dx * back, y - dy * back, z - dz * back);
    const h = Math.min(this.head, len * 0.6);
    this.tip.scale.setScalar(h / this.head);
    this.shaft.scale.y = Math.max(len - h, 1e-3);
    this.tip.position.y = len - h;
  }
}

/** Flèche courbe autour d'un arbre : sa longueur suit le couple, son sens aussi. */
class TorqueArc {
  readonly group = new THREE.Group();
  private readonly tube: THREE.Mesh;
  private readonly tip: THREE.Mesh;
  private readonly N = 60;

  constructor(mat: THREE.Material, private readonly R: number, private readonly wheel: boolean) {
    const at = (u: number): THREE.Vector3 => this.point(u);
    class Arc extends THREE.Curve<THREE.Vector3> {
      constructor() {
        super();
      }
      getPoint(u: number, target = new THREE.Vector3()): THREE.Vector3 {
        return target.copy(at(u));
      }
    }
    const r = R * 0.06 + 0.003;
    this.tube = new THREE.Mesh(new THREE.TubeGeometry(new Arc(), this.N, r, 8, false), mat);
    this.tip = new THREE.Mesh(new THREE.ConeGeometry(r * 2.6, r * 5.5, 16).translate(0, r * 2, 0), mat);
    this.group.add(this.tube, this.tip);
  }

  /** Point à la fraction u du tour (300°), dans le sens de marche : arbre longitudinal (axe X) ou roue (axe Z). */
  private point(u: number): THREE.Vector3 {
    const a = u * 5.2;
    return this.wheel ? new THREE.Vector3(this.R * Math.sin(a), this.R * Math.cos(a), 0) : new THREE.Vector3(0, this.R * Math.cos(a), -this.R * Math.sin(a));
  }

  set(f: number): void {
    const on = ARROWS.on && Math.abs(f) > 0.015 && !this.tube.userData.off;
    this.tube.visible = this.tip.visible = on;
    if (!on) return;
    const u = clamp(Math.abs(f), 0.05, 0.98);
    this.tube.geometry.setDrawRange(0, Math.max(1, Math.round(u * this.N)) * 48);
    const p = this.point(u);
    const q = this.point(u - 0.01);
    this.tip.position.copy(p);
    this.tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().sub(q).normalize());
    if (this.wheel) this.group.scale.x = Math.sign(f);
    else this.group.scale.z = Math.sign(f);
  }
}

/** Couleur d'un gaz qui rayonne, selon sa température (K). */
function flameColor(T: number, out: THREE.Color): THREE.Color {
  return out.copy(C_EX).lerp(C_HOT, smoothstep(800, 1500, T)).lerp(C_WHITE, 0.75 * smoothstep(1500, 2700, T));
}

const C_IN = new THREE.Color(0x3d8df0);
const C_COMP = new THREE.Color(0x22b98a);
const C_HOT = new THREE.Color(0xff5a12);
const C_WHITE = new THREE.Color(0xfff0b8);
const C_EX = new THREE.Color(0x8d8178);

/**
 * Groupe motopropulseur, circuits et efforts, dessinés en écorché et animés par l'état de la simulation. Lecture seule :
 * rien ici ne modifie la physique.
 */
export class Mechanics {
  readonly clock = new VisualClock();
  readonly engine = new THREE.Group();
  readonly labels: Label[] = [];
  /** Pièces fixées à l'avant de la caisse : elles reculent avec la tôle. Géométries dans le repère châssis, et groupes à décaler. */
  readonly onBody: THREE.BufferGeometry[] = [];
  readonly carried: { g: THREE.Object3D; p: THREE.Vector3 }[] = [];
  private readonly crank = new THREE.Group();
  private readonly pistons: THREE.Mesh[] = [];
  private readonly rods: THREE.Mesh[] = [];
  private readonly gas: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; flame: THREE.Mesh; fmat: THREE.MeshBasicMaterial }[] = [];
  /** Poussée des gaz sur chaque piston (flèches) et teinte des bielles selon leur effort. */
  private readonly push: Arrow[] = [];
  private readonly rodMats: THREE.MeshStandardMaterial[] = [];
  private readonly arcs: { arc: TorqueArc; torque: (v: Vehicle) => number; ref: number }[] = [];
  private readonly thrust: Arrow[] = [];
  private readonly sparks: THREE.Mesh[] = [];
  private readonly sprays: THREE.Mesh[] = [];
  private readonly air: FlowLine[] = [];
  private readonly burnt: FlowLine[] = [];
  private readonly valves: { mesh: THREE.Mesh; spring: THREE.Mesh; cyl: number; intake: boolean }[] = [];
  private readonly cams: THREE.Group[] = [];
  private readonly throttle = new THREE.Group();
  /** Axe du papillon : le câble d'accélérateur s'enroule sur sa came. */
  readonly throttleGroup = this.throttle;
  /** Levier et tringles de boîte : colonne (−1 = 1-2, 0 = 3-4, 1 = 5-6, −1,6 = marche arrière) et rangée (−1..1), partagées par le levier et les baladeurs. */
  readonly shift = { col: 0, row: 0 };
  private readonly belts: { path: { z: number; y: number; a: number }[]; ribs: THREE.InstancedMesh; x: number; r: number; s: number; every: number }[] = [];
  private readonly manifoldMat: THREE.MeshStandardMaterial;
  // électricité
  private readonly rotor = new THREE.Group();
  private readonly armature = new THREE.Group();
  private readonly pinion: THREE.Mesh;
  private readonly plunger: THREE.Mesh;
  private readonly cells: THREE.Mesh[] = [];
  private readonly wires: { flow: FlowLine; amps: (v: Vehicle) => number }[] = [];
  private readonly chargeMat: THREE.MeshBasicMaterial;
  // transmission
  private readonly disc = new THREE.Group();
  private readonly plate = new THREE.Group();
  private readonly spring: THREE.Mesh;
  private readonly bearing: THREE.Mesh;
  private readonly frictionMat: THREE.MeshStandardMaterial;
  private readonly inputG = new THREE.Group();
  private readonly counterG = new THREE.Group();
  private readonly mainG = new THREE.Group();
  private readonly free: THREE.Mesh[] = [];
  private readonly fixed: THREE.Mesh[] = [];
  private readonly stage: THREE.Mesh[] = [];
  private readonly sleeves: THREE.Group[] = [];
  private readonly sleeveX: number[];
  private readonly idler: THREE.Mesh;
  private readonly revMain: THREE.Mesh;
  private readonly revX: number;
  private readonly prop = new THREE.Group();
  private readonly ringG = new THREE.Group();
  private readonly spiders: THREE.Mesh[] = [];
  private readonly sideL: THREE.Mesh;
  private readonly sideR: THREE.Mesh;
  private readonly diffPinion: THREE.Mesh;
  // carburant
  private readonly fuelFlow: FlowLine[] = [];
  // freins
  private readonly mc: THREE.Mesh[] = [];
  private readonly pushrod: THREE.Mesh;
  private readonly diaphragm: THREE.Mesh;
  private readonly lineMats: THREE.MeshStandardMaterial[] = [];
  private readonly absLed: THREE.MeshBasicMaterial;
  readonly hoseStart: THREE.Vector3[] = [];
  private time = 0;

  constructor(private readonly v: Vehicle, m: Materials, private readonly t: TechMaterials, private readonly focus: Focus, parent: THREE.Object3D) {
    const spec = v.spec;
    const es = spec.engine;
    const n = es.cylinders;
    const eg = this.engine;
    eg.position.copy(ENGINE_POS);
    parent.add(eg);
    const E: System[] = ['moteur'];

    // ---------------------------------------------------------------- moteur
    const ce = buildCutEngine(es);
    focus.tag(add(ce.metal, t.castAlu, eg), E);
    focus.tag(add(ce.cut, t.cut, eg), E);
    focus.tag(add(ce.liner, t.liner, eg), E);
    focus.tag(add(ce.headMetal, t.castAlu, eg), E);
    const hg = focus.tag(add(ce.headGlass, t.caseGlass, eg), E, true);
    hg.renderOrder = 4;
    focus.tag(add(ce.pan, t.darkAlu, eg), E);
    focus.tag(add(ce.plenum, t.plenum, eg), E);
    const run = focus.tag(add(ce.runners, t.caseGlass, eg), E, true);
    run.renderOrder = 4;
    focus.tag(add(ce.plugs, m.chrome, eg), ['moteur', 'electricite']);
    const tb = focus.tag(add(ce.throttleBody, t.caseGlass, eg), E, true);
    tb.renderOrder = 4;
    this.throttle.position.copy(throttlePos(n));
    focus.tag(add(ce.throttlePlate, t.cam, this.throttle), E);
    eg.add(this.throttle);
    this.manifoldMat = t.manifold;
    focus.tag(add(buildManifold(es), this.manifoldMat, eg, true), E);
    focus.tag(add(buildExhaust(COLLECTOR_LOCAL(es).add(ENGINE_POS)), m.exhaust, parent, true), []); // ligne d'échappement : vue d'ensemble seulement

    const phases = Array.from({ length: n }, (_, c) => wrap(-v.engine.fireOffset(c), TAU));
    const cp = buildCrankshaft(es, phases);
    focus.tag(add(cp.crank, t.crank, this.crank), E);
    focus.tag(add(cp.pulley, t.darkAlu, this.crank), ['moteur', 'electricite']);
    eg.add(this.crank);
    const pg = buildPiston(es);
    const rg = buildConrod(es);
    const gasGeo = new THREE.CylinderGeometry(es.bore / 2 - 0.0008, es.bore / 2 - 0.0008, 1, 32, 1, false).translate(0, 0.5, 0);
    const flameGeo = new THREE.CylinderGeometry(1, 1, 1, 36, 1, false).translate(0, 0.5, 0);
    const sprayGeo = new THREE.ConeGeometry(0.02, 0.07, 14, 1, true).translate(0, -0.035, 0);
    for (let c = 0; c < n; c++) {
      this.pistons.push(focus.tag(add(pg, t.piston, eg), E));
      const rm = t.rod.clone();
      this.rodMats.push(rm);
      this.rods.push(focus.tag(add(rg, rm, eg), E));
      const mat = new THREE.MeshBasicMaterial({ color: 0x3d8df0, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false });
      const gm = focus.tag(add(gasGeo, mat, eg), E, true);
      gm.receiveShadow = false;
      gm.renderOrder = 2;
      // gaz brûlés : disque lumineux qui grandit depuis la bougie, au rayon de flamme calculé
      const fmat = new THREE.MeshBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false });
      const flame = focus.tag(add(flameGeo, fmat, eg), E, true);
      flame.receiveShadow = false;
      flame.renderOrder = 3;
      this.gas.push({ mesh: gm, mat, flame, fmat });
      const ar = new Arrow(t.force, 0.011);
      eg.add(focus.tag(ar.group, ['chaine', 'moteur', 'only'], true));
      this.push.push(ar);
      const sp = focus.tag(add(new THREE.SphereGeometry(0.011, 12, 8), t.spark, eg), ['moteur', 'electricite'], true);
      sp.position.set(cylX(c, n), DECK - 0.004, 0);
      sp.renderOrder = 5;
      this.sparks.push(sp);
      const spray = focus.tag(add(sprayGeo, t.spray, eg), ['moteur', 'carburant'], true);
      spray.position.set(cylX(c, n), DECK + 0.068, -0.108);
      spray.rotation.x = -0.95; // vers la soupape d'admission
      spray.renderOrder = 5;
      this.sprays.push(spray);
      const a = new FlowLine(runnerCurve(cylX(c, n)), 0.034, 0.0052, t.airBead);
      const b = new FlowLine(exhaustCurve(c, n), 0.04, 0.0055, t.gasBead);
      eg.add(focus.tag(a.mesh, E, true), focus.tag(b.mesh, E, true));
      this.air.push(a);
      this.burnt.push(b);
    }
    this.buildValvetrain(eg, m);

    // distribution : chaîne vilebrequin → deux arbres à cames (rapport 2:1)
    const camY = DECK + 0.132;
    const tx = (n * CYL_PITCH) / 2 + 0.036;
    focus.tag(add(sprocket(14, 0.0112, 0.007).translate(tx, 0, 0), t.chain, this.crank), E);
    this.addBelt(eg, [{ z: 0, y: 0, r: 0.0122 }, { z: 0.024, y: camY, r: 0.0232 }, { z: -0.024, y: camY, r: 0.0232 }], tx, 0.007, 0.0122, t.chain, 3, E);
    // courroie d'accessoires : poulie de vilebrequin → alternateur
    const beltX = (n * CYL_PITCH) / 2 + 0.06;
    const rCrank = 0.062;
    const rAlt = rCrank / spec.electrical.alternator.ratio;
    const alt = v3(beltX, 0.075, -0.2);
    this.addBelt(eg, [{ z: 0, y: 0, r: rCrank + 0.002 }, { z: alt.z, y: alt.y, r: rAlt + 0.002 }], beltX, 0.016, rCrank, t.belt, 6, ['moteur', 'electricite']);

    // ---------------------------------------------------------------- électricité
    const EL: System[] = ['electricite'];
    const ag = new THREE.Group();
    ag.position.set(beltX - 0.066, alt.y, alt.z);
    eg.add(ag);
    const ap = buildAlternator(rAlt, 0.066);
    const ah = focus.tag(add(ap.housing, t.caseGlass, ag), EL, true);
    ah.renderOrder = 4;
    focus.tag(add(ap.stator, t.lead, ag), EL);
    focus.tag(add(ap.windings, t.copper, ag), EL);
    focus.tag(add(ap.rotor, t.chain, this.rotor), EL);
    focus.tag(add(ap.rotorCoil, t.copper, this.rotor), EL);
    ag.add(this.rotor);

    const flyX = -(n * CYL_PITCH) / 2 - 0.045;
    const sg = new THREE.Group();
    const starterPos = v3(flyX + 0.03, -0.032, 0.15);
    sg.position.copy(starterPos);
    eg.add(sg);
    const st = buildStarter();
    const sh = focus.tag(add(st.housing, t.caseGlass, sg), EL, true);
    sh.renderOrder = 4;
    focus.tag(add(st.field, t.lead, sg), EL);
    focus.tag(add(st.armature, t.copper, this.armature), EL);
    this.pinion = focus.tag(add(st.pinion, t.cam, this.armature), EL);
    focus.tag(add(st.solenoid, t.darkAlu, sg), EL);
    this.plunger = focus.tag(add(st.plunger, m.chrome, sg), EL);
    sg.add(this.armature);

    const bat = v3(1.72, -0.16, 0.33);
    const bg = new THREE.Group();
    bg.position.copy(bat);
    parent.add(bg);
    this.carried.push({ g: bg, p: bat.clone() });
    const bp = buildBattery();
    const bs = focus.tag(add(bp.shell, t.battery, bg), EL, true);
    bs.renderOrder = 4;
    focus.tag(add(bp.plates, t.lead, bg), EL);
    focus.tag(add(bp.posts, m.steel, bg), EL);
    focus.tag(add(bp.capPlus, t.cablePlus, bg), EL);
    focus.tag(add(bp.capMinus, t.cableMinus, bg), EL);
    this.chargeMat = t.charge;
    for (const x of bp.cellX) {
      const c = focus.tag(add(bp.cell, this.chargeMat, bg), EL);
      c.position.set(x, -0.082, 0.079);
      this.cells.push(c);
    }
    const ecu = v3(1.72, -0.17, -0.33);
    const ecuG = merge([roundedBox(0.17, 0.035, 0.12, 0.006), ...Array.from({ length: 7 }, (_, i) => box(0.004, 0.01, 0.11, (i - 3) * 0.022, 0.022, 0)), box(0.1, 0.02, 0.025, 0, 0, 0.07)]).translate(ecu.x, ecu.y, ecu.z);
    focus.tag(add(setUV(ecuG, 6), t.plastic, parent), EL);
    this.onBody.push(ecuG);

    const at = (p: THREE.Vector3): [number, number, number] => [ENGINE_POS.x + p.x, ENGINE_POS.y + p.y, ENGINE_POS.z + p.z];
    const plus: [number, number, number] = [bat.x + 0.095, bat.y + 0.115, bat.z + 0.055];
    const minus: [number, number, number] = [bat.x - 0.095, bat.y + 0.115, bat.z + 0.055];
    const sTerm = at(v3(starterPos.x + 0.135, starterPos.y + 0.066, starterPos.z + 0.008));
    const aTerm = at(v3(beltX - 0.115, alt.y + 0.03, alt.z));
    const wire = (c: THREE.CatmullRomCurve3, r: number, mat: M, amps: (v: Vehicle) => number, sys: System[] = EL): void => {
      const tube = tubeOf(c, r, 70);
      this.onBody.push(tube);
      focus.tag(add(tube, mat, parent), sys);
      const f = new FlowLine(c, 0.055, r * 1.75, t.current);
      parent.add(focus.tag(f.mesh, sys, true));
      this.wires.push({ flow: f, amps });
    };
    // courant conventionnel : du + vers les récepteurs, retour par la masse
    wire(curveOf(plus, [plus[0] - 0.02, plus[1] + 0.05, plus[2] + 0.02], [1.5, -0.03, 0.34], [1.24, -0.2, 0.27], sTerm), 0.0065, t.cablePlus, (x) => x.electrical.starterCurrent);
    wire(curveOf(aTerm, [aTerm[0] - 0.01, aTerm[1] + 0.05, aTerm[2] - 0.06], [1.42, -0.02, -0.26], [1.58, 0.02, -0.02], [1.76, 0.02, 0.26], plus), 0.0055, t.cablePlus, (x) => x.electrical.alternatorCurrent);
    wire(curveOf([1.26, -0.24, 0.06], [1.42, -0.3, 0.2], [1.56, -0.2, 0.36], minus), 0.0065, t.cableMinus, (x) => x.electrical.batteryCurrent);
    wire(curveOf([ecu.x, ecu.y + 0.02, ecu.z + 0.08], [1.5, 0.02, -0.2], [1.3, 0.12, -0.06], [1.19, 0.095, 0], [0.91, 0.095, 0]), 0.0035, t.cableSig, (x) => (x.engine.ignition && x.engine.ecuPowered ? 8 : 0));
    const tk = spec.fuel.tank;
    const pump = v3(tk.cx + spec.fuel.pickup.x, tk.cy + tk.ly / 2, tk.cz + spec.fuel.pickup.z);

    // ---------------------------------------------------------------- carburant : pompe → conduite → rampe → injecteurs
    const FU: System[] = ['carburant'];
    const railY = DECK + 0.118;
    const railZ = -0.112;
    const railA = at(v3(cylX(n - 1, n) - 0.03, railY, railZ));
    const railB = at(v3(cylX(0, n) + 0.03, railY, railZ));
    const line = curveOf([pump.x, pump.y + 0.04, pump.z], [tk.cx + 0.33, -0.2, -0.12], [-0.95, -0.345, -0.21], [0.45, -0.34, -0.21], [0.74, -0.18, -0.22], [0.82, 0.03, -0.16], railA);
    focus.tag(add(tubeOf(line, 0.0075, 160), t.fuelLine, parent), FU);
    const rail = new THREE.LineCurve3(v3(...railA), v3(...railB));
    focus.tag(add(tubeOf(rail, 0.0105, 2), t.fuelLine, parent), ['carburant', 'moteur']);
    for (const [c, sp] of [
      [line, 0.075],
      [rail, 0.05],
    ] as const) {
      const f = new FlowLine(c, sp, 0.0062, t.fuelBead);
      parent.add(focus.tag(f.mesh, ['carburant', 'moteur'], true));
      this.fuelFlow.push(f);
    }
    const inj = merge(Array.from({ length: n }, (_, c) => merge([cyl(0.0065, 0.042, 'y', 12).translate(cylX(c, n), railY - 0.03, railZ + 0.001), cyl(0.0095, 0.014, 'y', 6).translate(cylX(c, n), railY - 0.022, railZ + 0.001)])));
    focus.tag(add(setUV(inj, 8), t.cam, eg), ['carburant', 'moteur']);
    focus.tag(add(setUV(merge([cyl(0.024, tk.ly * 0.8, 'y', 18).translate(pump.x, tk.cy, pump.z), cyl(0.034, 0.008, 'y', 18).translate(pump.x, tk.cy - tk.ly / 2 + 0.008, pump.z)]), 6), t.darkAlu, parent), ['carburant', 'electricite']);

    // ---------------------------------------------------------------- embrayage
    const TR: System[] = ['transmission'];
    const cl = buildClutch();
    const cg = new THREE.Group();
    cg.position.set(flyX, 0, 0);
    eg.add(cg);
    const flyG = new THREE.Group();
    flyG.position.set(flyX, 0, 0);
    this.crank.add(flyG);
    focus.tag(add(cl.flywheel, t.flywheel, flyG), ['transmission', 'moteur', 'electricite']);
    focus.tag(add(cl.marks, t.current, flyG), TR, true);
    this.frictionMat = t.friction;
    focus.tag(add(cl.disc, this.frictionMat, this.disc), TR);
    focus.tag(add(cl.discHub, t.cam, this.disc), TR);
    focus.tag(add(cl.plate, t.pressure, this.plate), TR);
    focus.tag(add(cl.plateMark, t.current, this.plate), TR, true);
    this.spring = focus.tag(add(cl.spring, t.chain, this.plate), TR);
    this.spring.position.x = -0.008;
    this.bearing = focus.tag(add(cl.bearing, m.chrome, cg), TR);
    cg.add(this.disc, this.plate);
    focus.tag(add(cl.bell.translate(flyX - 0.03, 0, 0), t.castAlu, eg), TR);

    // ---------------------------------------------------------------- boîte
    const gb = buildGearbox(spec.gearbox);
    const gbg = new THREE.Group();
    gbg.position.set(GEARBOX_X, ENGINE_POS.y, 0);
    parent.add(gbg);
    const gc = buildGearboxCut(spec.gearbox, gb.gearX, gb.centerDistance);
    focus.tag(add(gc.casing, t.castAlu, gbg), TR);
    focus.tag(add(gc.cut, t.cut, gbg), TR);
    focus.tag(add(gb.inputShaft, t.prop, this.inputG), TR);
    this.stage.push(focus.tag(add(gb.inputGear, t.gearFree, this.inputG), TR), focus.tag(add(gb.counterInputGear, t.gearIn, this.counterG), TR));
    focus.tag(add(gb.counterShaft, t.prop, this.counterG), TR);
    gb.fixedGears.forEach((g) => this.fixed.push(focus.tag(add(g, t.gearIn, this.counterG), TR)));
    focus.tag(add(gb.mainShaft, t.prop, this.mainG), TR);
    gb.freeGears.forEach((g) => this.free.push(focus.tag(add(g, t.gearFree, gbg), TR)));
    this.sleeveX = gc.sleeveX;
    gc.sleeveX.forEach((x) => {
      const g = new THREE.Group();
      g.position.x = x;
      const spin = focus.tag(add(gc.sleeve, t.sleeve, g), TR);
      spin.userData.spin = true;
      focus.tag(add(gc.fork, m.chrome, g), TR);
      gbg.add(g);
      this.sleeves.push(g);
    });
    const revC = add(gc.revCounter.translate(gc.revX, 0, 0), t.gearIn, this.counterG);
    revC.position.y = -gb.centerDistance;
    // le contre-arbre tourne autour de son propre axe : pivot décalé
    this.revX = gc.revX;
    this.idler = focus.tag(add(gc.revIdler, t.spider, gbg), TR);
    this.idler.position.copy(gc.idlerPos);
    this.revMain = focus.tag(add(gc.revMain, t.gearFree, gbg), TR);
    this.revMain.position.set(gc.revX, 0, 0);
    focus.tag(revC, TR);
    // les pièces du contre-arbre sont construites à y = −entraxe : on les ramène autour de l'axe avant de tourner
    this.counterG.children.forEach((o) => {
      if (o !== revC) o.position.y += gb.centerDistance;
      else o.position.y = 0;
    });
    this.counterG.position.y = -gb.centerDistance;
    gbg.add(this.inputG, this.counterG, this.mainG);

    // ---------------------------------------------------------------- arbre, pont
    const pr = buildPropshaft();
    const bx = -(spec.wheelbase * spec.frontWeight);
    const start = v3(GEARBOX_X - 0.64, ENGINE_POS.y, 0);
    const end = v3(bx + 0.215 - 0.03, DIFF_Y - 0.03, 0);
    const len = end.distanceTo(start);
    const holder = new THREE.Group();
    holder.position.copy(start);
    holder.lookAt(end);
    holder.rotateY(-Math.PI / 2);
    parent.add(holder);
    const tube = add(pr.tube, t.prop, this.prop, true);
    tube.scale.set(len, 1, 1);
    const stripe = add(box(len * 0.86, 0.0016, 0.009, len / 2, 0.0296, 0), t.current, this.prop);
    for (const x of [0.02, len - 0.02]) add(pr.joint, t.sleeve, this.prop).position.set(x, 0, 0);
    holder.add(this.prop);
    focus.tag(stripe, TR, true);
    focus.tag(this.prop, TR);

    const d = buildDifferential(spec.gearbox.finalDrive);
    const dc = buildDiffCut();
    const dg = new THREE.Group();
    dg.position.set(bx, DIFF_Y, 0);
    parent.add(dg);
    focus.tag(add(dc.shell, t.castAlu, dg), TR);
    focus.tag(add(dc.cut, t.cut, dg), TR);
    const di = buildDiffGears(spec.gearbox.finalDrive);
    focus.tag(add(di.ring, t.ring, this.ringG), TR);
    focus.tag(add(di.cage, t.chain, this.ringG), TR);
    for (const up of [true, false]) {
      const holderY = new THREE.Group();
      if (!up) holderY.rotation.z = Math.PI; // le second satellite est le même, retourné
      this.ringG.add(holderY);
      this.spiders.push(focus.tag(add(di.spider, t.spider, holderY), TR));
    }
    this.sideR = focus.tag(add(di.side, t.sleeve, dg), TR);
    const flip = new THREE.Group();
    flip.rotation.y = Math.PI;
    dg.add(flip);
    this.sideL = focus.tag(add(di.side, t.sleeve, flip), TR);
    this.diffPinion = focus.tag(add(d.pinion, t.gearLit, dg), TR);
    this.diffPinion.position.set(0.115, -0.03, 0);
    dg.add(this.ringG);

    // ---------------------------------------------------------------- freinage hydraulique
    const FR: System[] = ['freins'];
    const bz = PEDAL.brakeZ;
    const by = PEDAL.rod;
    const boosterG = merge([new THREE.CylinderGeometry(0.105, 0.105, 0.075, 40, 1, true).rotateZ(Math.PI / 2), new THREE.SphereGeometry(0.105, 32, 8, 0, TAU, 0, Math.PI / 2).scale(1, 0.28, 1).rotateZ(-Math.PI / 2).translate(0.037, 0, 0), new THREE.SphereGeometry(0.105, 32, 8, 0, TAU, 0, Math.PI / 2).scale(1, 0.28, 1).rotateZ(Math.PI / 2).translate(-0.037, 0, 0)]).translate(0.56, by, bz);
    focus.tag(add(boosterG, t.caseGlass, parent), FR, true).renderOrder = 4;
    this.diaphragm = focus.tag(add(cyl(0.098, 0.005, 'x', 36), t.belt, parent), FR);
    this.diaphragm.position.set(0.56, by, bz);
    this.pushrod = focus.tag(add(cyl(0.007, 0.16, 'x', 12), m.chrome, parent), FR);
    this.pushrod.position.set(0.52, by, bz);
    focus.tag(add(new THREE.CylinderGeometry(0.021, 0.021, 0.16, 24, 1, true).rotateZ(Math.PI / 2).translate(0.68, by, bz), t.caseGlass, parent), FR, true).renderOrder = 4;
    for (let i = 0; i < 2; i++) this.mc.push(focus.tag(add(merge([cyl(0.0185, 0.012, 'x', 24), cyl(0.0185, 0.004, 'x', 24).translate(0.014, 0, 0), cyl(0.006, 0.03, 'x', 10).translate(0.01, 0, 0)]), t.brakePiston, parent), FR));
    this.mc.forEach((p) => p.position.set(0, by, bz));
    focus.tag(add(roundedBox(0.13, 0.05, 0.06, 0.01).translate(0.68, by + 0.058, bz), t.reservoir, parent), FR);
    const abs = v3(0.98, -0.1, -0.5);
    focus.tag(add(roundedBox(0.09, 0.07, 0.07, 0.006).translate(abs.x, abs.y, abs.z), t.darkAlu, parent), FR);
    focus.tag(add(cyl(0.024, 0.05, 'x', 18).translate(abs.x - 0.068, abs.y, abs.z), t.plastic, parent), FR);
    this.absLed = new THREE.MeshBasicMaterial({ color: 0x20242b, toneMapped: false });
    focus.tag(add(new THREE.SphereGeometry(0.009, 12, 8).translate(abs.x, abs.y + 0.04, abs.z), this.absLed, parent), FR);
    const xf = v.corners[0].x;
    const xb = v.corners[2].x;
    this.hoseStart.push(v3(xf - 0.12, 0, -0.5), v3(xf - 0.12, 0, 0.5), v3(xb + 0.16, -0.06, -0.5), v3(xb + 0.16, -0.06, 0.5));
    const P = (q: THREE.Vector3): [number, number, number] => [q.x, q.y, q.z];
    const lines = [
      curveOf(P(abs), [abs.x + 0.03, abs.y + 0.07, abs.z - 0.03], P(this.hoseStart[0])),
      curveOf(P(abs), [1.3, -0.12, -0.46], [1.52, -0.16, -0.25], [1.52, -0.16, 0.12], [1.4, -0.14, 0.36], P(this.hoseStart[1])),
      curveOf(P(abs), [0.8, -0.36, -0.45], [-0.2, -0.38, -0.45], [-0.9, -0.36, -0.45], P(this.hoseStart[2])),
      curveOf(P(abs), [0.8, -0.385, -0.42], [-0.2, -0.4, -0.42], [-0.85, -0.38, -0.36], [-0.95, -0.36, 0.2], P(this.hoseStart[3])),
    ];
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x3c8f63, roughness: 0.35, metalness: 0.2, emissive: 0x25ff8f, emissiveIntensity: 0 });
      this.lineMats.push(mat);
      focus.tag(add(tubeOf(lines[i], 0.0052, 110), mat, parent), FR);
    }
    const feed = new THREE.MeshStandardMaterial({ color: 0x3c8f63, roughness: 0.35, metalness: 0.2, emissive: 0x25ff8f, emissiveIntensity: 0 });
    this.lineMats.push(feed);
    for (const x of [0.65, 0.73]) focus.tag(add(tubeOf(curveOf([x, by - 0.02, bz], [x + 0.06, by - 0.09, bz - 0.04], [abs.x - 0.09, abs.y + 0.05, abs.z + 0.02], P(abs)), 0.0052, 40), feed, parent), FR);

    // ---------------------------------------------------------------- efforts : couples le long de la chaîne, poussée au sol
    const only: Tag[] = ['chaine', 'only'];
    const arcAt = (host: THREE.Object3D, x: number, y: number, z: number, R: number, ref: number, torque: (v: Vehicle) => number, wheel = false): TorqueArc => {
      const a = new TorqueArc(t.torque, R, wheel);
      a.group.position.set(x, y, z);
      host.add(focus.tag(a.group, only, true));
      this.arcs.push({ arc: a, torque, ref });
      return a;
    };
    arcAt(parent, ENGINE_POS.x + (n * CYL_PITCH) / 2 + 0.1, ENGINE_POS.y, 0, 0.1, 260, (x) => x.engine.gasMean);
    arcAt(parent, GEARBOX_X + 0.03, ENGINE_POS.y, 0, 0.185, 260, (x) => x.clutchTorque);
    arcAt(parent, -0.35, -0.25, 0, 0.075, 900, (x) => x.clutchTorque * Math.abs(x.gearbox.ratio));
    for (const i of [2, 3]) {
      const c = v.corners[i];
      arcAt(parent, c.x, c.geom.wheel0[1], c.side * (c.geom.wheel0[0] + 0.24), 0.24, 2200, (x) => (i === 2 ? x.driveL : x.driveR), true);
      const a = new Arrow(t.grip, 0.02);
      parent.add(focus.tag(a.group, only, true));
      this.thrust.push(a);
    }

    // ---------------------------------------------------------------- étiquettes
    this.buildLabels({ bat, alt: v3(...at(v3(beltX, alt.y, alt.z))), starter: v3(...at(v3(starterPos.x + 0.08, starterPos.y, starterPos.z + 0.03))), ecu, abs, pump, railB: v3(...railB), bx });
  }

  get hoseMaterials(): THREE.Material[] {
    return this.lineMats.slice(0, 4);
  }

  private buildValvetrain(eg: THREE.Group, m: Materials): void {
    const { t, v, focus } = this;
    const spec = v.spec.engine;
    const th = spec.thermo;
    const n = spec.cylinders;
    const E: System[] = ['moteur'];
    const geoI = buildValve(th.intakeValve.diameter);
    const geoE = buildValve(th.exhaustValve.diameter);
    const springGeo = buildValveSpring();
    for (let c = 0; c < n; c++)
      for (const intake of [true, false])
        for (const dx of [-0.019, 0.019]) {
          const z = intake ? -0.024 : 0.024;
          const x = cylX(c, n) + dx;
          const mm = focus.tag(add(intake ? geoI : geoE, intake ? t.valveIn : t.valveEx, eg), E);
          mm.position.set(x, DECK - 0.001, z);
          const sp = focus.tag(add(springGeo, m.spring, eg), E);
          sp.position.set(x, DECK + 0.045, z);
          this.valves.push({ mesh: mm, spring: sp, cyl: c, intake });
        }
    for (const intake of [true, false]) {
      const vs = intake ? th.intakeValve : th.exhaustValve;
      const peak = ((vs.open + vs.close) / 2) * DEG;
      const lobes: { x: number; angle: number }[] = [];
      for (let c = 0; c < n; c++) for (const dx of [-0.019, 0.019]) lobes.push({ x: cylX(c, n) + dx, angle: (peak + v.engine.fireOffset(c)) / 2 + Math.PI });
      const g = new THREE.Group();
      g.position.set(0, DECK + 0.132, intake ? -0.024 : 0.024);
      focus.tag(add(buildCamshaft(lobes, n * 0.092 + 0.04), t.cam, g), E);
      focus.tag(add(sprocket(28, 0.0222, 0.007).translate((n * CYL_PITCH) / 2 + 0.036, 0, 0), t.chain, g), E);
      focus.tag(add(cyl(0.006, 0.03, 'x', 12).translate((n * CYL_PITCH) / 2 + 0.024, 0, 0), t.chain, g), E);
      eg.add(g);
      this.cams.push(g);
    }
  }

  private addBelt(parent: THREE.Object3D, p: { z: number; y: number; r: number }[], x: number, width: number, r: number, mat: M, every: number, sys: System[]): void {
    const path = beltPath(p);
    const band = mat.clone() as THREE.MeshStandardMaterial;
    band.side = THREE.DoubleSide;
    this.focus.tag(add(beltRibbon(path, x, width), band, parent), sys);
    const count = Math.floor(path.length / every);
    const ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(width * 1.05, 0.003, 0.0028), this.t.chain, count);
    ribs.frustumCulled = false;
    parent.add(this.focus.tag(ribs, sys));
    this.belts.push({ path, ribs, x, r, s: 0, every });
  }

  private readonly bm = new THREE.Matrix4();
  private readonly bq = new THREE.Quaternion();
  private readonly bp = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly ax = new THREE.Vector3(1, 0, 0);

  private updateBelts(dPsi: number): void {
    for (const b of this.belts) {
      const step = 0.004;
      b.s = wrap(b.s + dPsi * b.r, step * b.every);
      const off = b.s / step;
      const N = b.path.length;
      for (let i = 0; i < b.ribs.count; i++) {
        const u = i * b.every + off;
        const k = Math.floor(u);
        const f = u - k;
        const A = b.path[k % N];
        const B = b.path[(k + 1) % N];
        this.bp.set(b.x, A.y + (B.y - A.y) * f, A.z + (B.z - A.z) * f);
        // la nervure (longue en Z) est couchée sur la courroie : rotation autour de X telle que Z local suive la tangente
        this.bq.setFromAxisAngle(this.ax, -A.a);
        this.bm.compose(this.bp, this.bq, this.one);
        b.ribs.setMatrixAt(i, this.bm);
      }
      b.ribs.instanceMatrix.needsUpdate = true;
    }
  }

  /** @param dt temps simulé (s) depuis l'image précédente ; `rate` = ralenti global ; `slow` = limiter la vitesse visible des arbres. */
  update(dt: number, rate: number, slow: boolean): void {
    const { v, clock: k, t } = this;
    const e = v.engine;
    const spec = v.spec.engine;
    const n = spec.cylinders;
    this.time += dt / Math.max(rate, 1e-3);
    k.update(v, dt, rate, slow);

    // ---- bielle-manivelle exacte, gaz, soupapes
    this.crank.rotation.x = -wrap(k.psi, TAU);
    const r = e.kin.r;
    const th = spec.thermo;
    const spraying = e.fuelFlowKgs > 0;
    for (let c = 0; c < n; c++) {
      const phi = wrap(k.psi - e.fireOffset(c), 2 * TAU);
      const deg = phi / DEG;
      const a = wrap(phi, TAU);
      const x = cylX(c, n);
      const wrist = r + e.kin.l - e.kin.drop(a);
      this.pistons[c].position.set(x, wrist, 0);
      this.rods[c].position.set(x, r * Math.cos(a), -r * Math.sin(a));
      this.rods[c].rotation.x = e.kin.rodAngle(a);
      const li = valveLift(deg, th.intakeValve.open, th.intakeValve.close, th.intakeValve.maxLift);
      const le = valveLift(deg, th.exhaustValve.open, th.exhaustValve.close, th.exhaustValve.maxLift);
      for (const val of this.valves) {
        if (val.cyl !== c) continue;
        const lift = val.intake ? li : le;
        val.mesh.position.y = DECK - 0.001 - lift;
        val.spring.scale.y = 1 - lift / 0.06;
      }
      // gaz : couleur et densité d'après la pression et la température réellement calculées dans CE cylindre à cet angle
      const bin = Math.min(179, Math.floor(deg / 4));
      const tr = e.traces[c];
      const T = tr.T[bin];
      const xb = tr.x[bin];
      const g = this.gas[c];
      const crown = wrist + 0.0147;
      const top = Math.max(DECK - crown, 0.0012);
      g.mesh.position.set(x, crown, 0);
      g.mesh.scale.y = top;
      const s = strokeAt(deg);
      const flaming = xb > 0.004 && xb < 0.97 && (deg > 600 || deg < 180);
      g.flame.visible = flaming && !g.flame.userData.off;
      if (flaming) {
        const rf = clamp(tr.r[bin], 0.003, spec.bore / 2 - 0.0012);
        g.flame.position.set(x, crown + 0.0004, 0);
        g.flame.scale.set(rf, top - 0.0006, rf);
        flameColor(tr.Tb[bin], g.fmat.color);
      }
      if (!flaming && s === 'combustion' && T > 750) {
        flameColor(T, g.mat.color);
        g.mat.opacity = 0.62 + 0.36 * smoothstep(1100, 2500, T);
      } else if (s === 'échappement' && T > 600) {
        g.mat.color.copy(C_EX);
        g.mat.opacity = 0.6;
      } else {
        const q = clamp((tr.p[bin] / 1e5 - 1) / 14, 0, 1);
        g.mat.color.copy(C_IN).lerp(C_COMP, q);
        g.mat.opacity = 0.48 + 0.4 * q;
      }
      // poussée des gaz (Newton) : 10 cm = 25 kN ; effort de bielle : rouge en compression, bleu en traction
      const F = tr.gas[bin];
      this.push[c].set(x, crown, 0.056, 0, -1, 0, F > 250 ? Math.min(0.012 + F / 250000, 0.2) : 0);
      const Fr = tr.rod[bin];
      const rm = this.rodMats[c];
      rm.emissive.setHex(Fr > 0 ? 0xff2a10 : 0x1060ff);
      rm.emissiveIntensity = Math.min(Math.abs(Fr) / 22000, 1) * 0.9;
      const sparkOn = e.ignition && e.plugs[c] && e.omega > 9 && Math.abs(wrap(deg - (720 - e.sparkAdv) + 360, 720) - 360) < 9;
      this.sparks[c].visible = sparkOn && !this.sparks[c].userData.off;
      this.sparks[c].scale.setScalar(0.8 + 0.6 * Math.abs(Math.sin(this.time * 90)));
      // l'injecteur est ouvert juste avant la soupape : durée réelle commandée par le calculateur
      const eoi = wrap(th.intakeValve.close + 440, 720);
      this.sprays[c].visible = spraying && wrap(eoi - deg, 720) < Math.max(e.injDeg, 8) && !this.sprays[c].userData.off;
      this.air[c].update(k.dPsi * 0.03, li > 0.0008 && e.omega > 1);
      this.burnt[c].update(k.dPsi * 0.045, le > 0.0008 && e.omega > 1 && e.traces[c].T[60] > 600);
    }
    for (const g of this.cams) g.rotation.x = -k.psi / 2;
    this.engine.rotation.x = v.mountAngle; // le bloc bascule sur ses supports sous l'effet du couple
    for (const a of this.arcs) a.arc.set(a.torque(v) / a.ref);
    for (let i = 0; i < 2; i++) {
      const c = v.corners[i + 2];
      this.thrust[i].set(c.x, c.pose.wheel[1] - c.reff + 0.03, c.side * (c.pose.wheel[0] + 0.3), Math.sign(c.fx) || 1, 0, 0, Math.min(Math.abs(c.fx) / 4500, 1.2));
    }
    this.updateBelts(k.dPsi);
    // papillon : angle réel (° depuis la fermeture), repère de rotation vertical
    this.throttle.rotation.y = e.throttleAngle * DEG;
    // collecteur : il rougit avec la température calculée des gaz d'échappement
    const glow = smoothstep(560, 1050, e.exhaustTempC);
    this.manifoldMat.emissive.setRGB(1, 0.07 + 0.14 * glow, 0);
    this.manifoldMat.emissiveIntensity = glow * 0.75;

    // ---- électricité
    const el = v.electrical;
    this.rotor.rotation.x = -k.alternator;
    this.armature.rotation.x = el.contactClosed ? k.pinion : this.armature.rotation.x;
    const throwX = el.contactClosed ? -0.028 : 0;
    this.pinion.position.x += (throwX - this.pinion.position.x) * (1 - Math.exp(-dt / Math.max(rate, 1e-3) / 0.03));
    this.plunger.position.x = -this.pinion.position.x;
    const ds = dt; // les billes vont à la vitesse de l'intensité (échelle visuelle)
    for (const w of this.wires) {
      const I = w.amps(v);
      w.flow.update(Math.sign(I) * Math.min(0.06 + 0.004 * Math.abs(I), 1.4) * ds, Math.abs(I) > 0.5);
    }
    for (const c of this.cells) c.scale.y = Math.max(0.0015, 0.135 * el.soc);
    this.chargeMat.color.setHex(el.soc < 0.25 ? 0xff4b3e : el.soc < 0.5 ? 0xffb020 : 0x3fe08a);

    // ---- carburant : vitesse des billes proportionnelle au débit
    const flow = v.fuel.flowLph;
    for (const f of this.fuelFlow) f.update((0.05 + 0.012 * flow) * ds, flow > 0.05 && !v.fuel.starved);

    // ---- embrayage : le jeu est amplifié (≈ ×10), le patinage se lit sur les repères jaunes
    const eng = v.clutch.engagement();
    const gap = 0.007 * (1 - eng);
    this.disc.position.x = -0.0155 - gap;
    this.plate.position.x = -0.0262 - 2 * gap;
    this.bearing.position.x = this.plate.position.x - 0.034 + 0.01 * v.clutch.pedal;
    this.disc.rotation.x = -k.input;
    this.plate.rotation.x = this.crank.rotation.x;
    const ch = smoothstep(160, 560, v.clutch.liningC);
    this.frictionMat.emissive.setRGB(1, 0.18 + 0.3 * ch, 0.02);
    this.frictionMat.emissiveIntensity = ch * 1.8;

    // ---- boîte
    this.inputG.rotation.x = -k.input;
    this.counterG.rotation.x = k.counter;
    this.mainG.rotation.x = -k.prop;
    const gb = v.gearbox;
    this.moveShift(dt / Math.max(rate, 1e-3));
    this.free.forEach((g, i) => {
      g.rotation.x = -(k.gears[i] ?? 0);
      const lit = gb.gear === i + 1;
      const dead = gb.synchro[i] <= 0;
      this.focus.setMaterial(g, lit ? t.gearLit : dead ? t.cut : t.gearFree);
      this.focus.setMaterial(this.fixed[i], lit ? t.gearLit : t.gearIn);
    });
    this.focus.setMaterial(this.stage[0], gb.gear !== 0 ? t.gearLit : t.gearFree);
    this.focus.setMaterial(this.stage[1], gb.gear !== 0 ? t.gearLit : t.gearIn);
    const { col, row } = this.shift;
    this.sleeves.forEach((s, i) => {
      s.position.x = this.sleeveX[i] + (Math.abs(col - (i - 1)) < 0.5 ? SHIFT_TRAVEL * row : 0);
      s.children[0].rotation.x = -k.prop;
    });
    const [nc, ni, no] = gb.spec.reverse;
    const rev = col < -1.4 ? row : 0;
    this.idler.position.x = this.revX - 0.021 * (1 - rev);
    this.idler.rotation.x = (-k.counter * nc) / ni;
    this.revMain.rotation.x = gb.gear === -1 ? -k.prop : (k.counter * nc) / no;
    this.focus.setMaterial(this.idler, gb.gear === -1 ? t.gearLit : t.spider);

    // ---- arbre et pont
    this.prop.rotation.x = -k.prop;
    this.ringG.rotation.z = -k.carrier;
    this.sideL.rotation.z = k.left; // pièce retournée : sens inversé dans son repère
    this.sideR.rotation.z = -k.right;
    this.spiders[0].rotation.y = k.spider;
    this.spiders[1].rotation.y = k.spider; // retourné : tourne à l'opposé du premier dans le repère du pont
    this.diffPinion.rotation.x = -k.prop;

    // ---- freins : poussoir, membrane du servo, pistons de maître-cylindre, pression dans les conduites
    const bk = v.brakes;
    const travel = bk.pedalTravel / bk.spec.pedalRatio; // bras de levier de la pédale : la tige avance quatre fois moins que le pied
    this.pushrod.position.x = PEDAL.x + 0.08 + travel;
    this.diaphragm.position.x = 0.55 + travel * 0.7;
    this.mc[0].position.x = 0.63 + travel;
    this.mc[1].position.x = 0.7 + travel * 0.75;
    for (let i = 0; i < 4; i++) {
      const p = clamp(bk.wheelP[i] / 8e6, 0, 1);
      this.lineMats[i].emissiveIntensity = Math.sqrt(p) * 1.1;
    }
    this.lineMats[4].emissiveIntensity = Math.sqrt(clamp(bk.mcPressure / 8e6, 0, 1)) * 1.1;
    this.absLed.color.setHex(bk.absActive.some(Boolean) ? (Math.sin(this.time * 60) > 0 ? 0xffc020 : 0x553a00) : 0x20242b);
  }

  /** Levier et tringles : retour au point mort, changement de colonne, puis enclenchement à la vitesse du synchro. */
  private moveShift(dt: number): void {
    const gb = this.v.gearbox;
    const s = this.shift;
    const [col, dir] = shiftGate(gb.targetGear);
    const k = 1 - Math.exp(-dt / 0.035);
    if (dir === 0 || Math.abs(s.col - col) > 0.05) {
      s.row += (0 - s.row) * k; // quitte le rapport avant de traverser la grille
      if (dir !== 0 && Math.abs(s.row) < 0.2) s.col += clamp(col - s.col, -14 * dt, 14 * dt);
      else if (dir === 0) s.col += (0 - s.col) * k * 0.4;
    } else {
      s.col = col;
      s.row += (dir * smoothstep(0.1, 1, gb.shiftProgress) - s.row) * k;
    }
    if (gb.grindTimer > 0) s.row = 0.18 * Math.sin(this.time * 140);
  }

  /** Abscisse d'un baladeur au repos (repère châssis). */
  sleeveWorldX(i: number): number {
    return GEARBOX_X + this.sleeveX[i];
  }

  private buildLabels(p: Record<'bat' | 'alt' | 'starter' | 'ecu' | 'abs' | 'pump' | 'railB', THREE.Vector3> & { bx: number }): void {
    const L = this.labels;
    const f = (x: number, d = 0): string => (Math.abs(x) < 0.5 * 10 ** -d ? (0).toFixed(d) : x.toFixed(d)).replace('.', ',').replace('-', '−');
    const n = this.v.spec.engine.cylinders;
    const e = (x: number, y: number, z: number): THREE.Vector3 => v3(ENGINE_POS.x + x, ENGINE_POS.y + y, ENGINE_POS.z + z);
    const cor = (i: number, dy = 0): (() => THREE.Vector3) => {
      const c = this.v.corners[i];
      const q = v3(0, 0, 0);
      return () => q.set(c.x, c.pose.wheel[1] + dy, c.side * (c.pose.wheel[0] - 0.02));
    };
    // vue d'ensemble : un repère par système, cliquable
    L.push(
      { title: 'Moteur 4 temps', tabs: ['ensemble'], goto: 'moteur', at: e(0, 0.24, 0.05), value: (v) => (v.engine.running ? `${f(v.rpm)} tr/min` : 'arrêté') },
      { title: 'Batterie', tabs: ['ensemble'], goto: 'electricite', at: p.bat, value: (v) => `${f(v.electrical.voltage, 1)} V · ${f(v.electrical.soc * 100)} %` },
      { title: 'Alternateur', tabs: ['ensemble'], goto: 'electricite', at: p.alt, value: (v) => `${f(v.electrical.alternatorCurrent)} A` },
      { title: 'Réservoir d’essence', tabs: ['ensemble'], goto: 'carburant', at: v3(this.v.spec.fuel.tank.cx, this.v.spec.fuel.tank.cy + 0.06, 0.25), value: (v) => `${f(v.fuel.volumeL, 1)} L` },
      { title: 'Embrayage et boîte', tabs: ['ensemble'], goto: 'transmission', at: v3(0.45, ENGINE_POS.y + 0.06, 0), value: (v) => (v.gearbox.gear === 0 ? 'point mort' : v.gearbox.gear === -1 ? 'marche arrière' : `rapport ${v.gearbox.gear}`) },
      { title: 'Différentiel', tabs: ['ensemble'], goto: 'transmission', at: v3(p.bx, DIFF_Y + 0.08, 0), value: (v) => `${f(v.diffTempC)} °C` },
      { title: 'Freins', tabs: ['ensemble'], goto: 'freins', at: cor(1, 0.12), value: (v) => `${f(Math.max(...v.brakes.discT))} °C` },
      { title: 'Pneus et suspension', tabs: ['ensemble'], goto: 'chassis', at: cor(3, 0.3), value: (v) => `${f(Math.max(...v.tires.map((x) => x.surfC)))} °C` },
    );
    // chaîne complète, dans l'ordre où l'énergie circule
    const kN = (x: number): string => f(x / 1000, 1);
    const tk0 = this.v.spec.fuel.tank;
    const thrust = (v: Vehicle): number => v.corners[2].fx + v.corners[3].fx;
    L.push(
      { title: '1. Essence', tabs: ['chaine'], goto: 'carburant', at: v3(tk0.cx, tk0.cy + 0.05, 0.2), value: (v) => `${f(v.engine.fuelFlowKgs * 1000, 2)} g/s à ${f(v.engine.rail.bar, 1)} bar` },
      { title: '2. Combustion', tabs: ['chaine'], goto: 'moteur', at: e(cylX(0, n), DECK - 0.02, 0.03), value: (v) => (v.engine.power.chemical > 300 ? `${f(v.engine.pmaxBar)} bar · ${f(Math.max(...v.engine.traces[0].Tb) - 273)} °C` : 'pas de flamme') },
      { title: '3. Poussée sur un piston', tabs: ['chaine'], goto: 'moteur', at: () => this.pistons[1].position.clone().add(ENGINE_POS).add(v3(0, 0.01, 0.04)), value: (v) => `${kN(Math.max(...v.engine.traces[1].gas))} kN max` },
      { title: '4. Vilebrequin', tabs: ['chaine'], goto: 'moteur', at: e(cylX(2, n), -0.03, 0.03), value: (v) => `${f(v.engine.gasMean)} N·m à ${f(v.rpm)} tr/min` },
      { title: '5. Embrayage', tabs: ['chaine'], goto: 'transmission', at: e(-0.26, 0.11, 0), value: (v) => `${f(v.clutchTorque)} N·m` },
      { title: '6. Boîte de vitesses', tabs: ['chaine'], goto: 'transmission', at: v3(0.42, ENGINE_POS.y + 0.05, 0), value: (v) => (v.gearbox.ratio === 0 ? 'point mort' : `×${f(Math.abs(v.gearbox.ratio), 2)} → ${f(v.clutchTorque * Math.abs(v.gearbox.ratio))} N·m`) },
      { title: '7. Pont et roues', tabs: ['chaine'], goto: 'transmission', at: v3(p.bx, DIFF_Y + 0.08, 0), value: (v) => `×${f(v.gearbox.finalRatio, 2)} → ${f(v.driveL + v.driveR)} N·m` },
      { title: '8. Poussée des pneus', tabs: ['chaine'], goto: 'chassis', at: cor(3, -0.3), value: (v) => `${f(thrust(v))} N · ${f(-v.longDecel * (Math.sign(v.speed) || 1), 1)} m/s²` },
    );
    // moteur
    L.push(
      { title: 'Arbres à cames', tabs: ['moteur'], at: e(0.06, DECK + 0.145, 0.024), value: () => 'demi-régime' },
      { title: 'Soupapes', tabs: ['moteur'], at: e(cylX(3, n), DECK + 0.05, 0.03), value: () => 'bleu : admission · orange : échappement' },
      { title: 'Flamme', tabs: ['moteur'], zoom: [86, -5, 0.42], at: e(cylX(0, n), DECK - 0.005, 0.044), value: (v) => (v.engine.power.chemical > 300 ? `${f(Math.max(...v.engine.traces[0].Tb) - 273)} °C · ${f(v.engine.burnDeg)}° de vilebrequin` : 'éteinte') },
      { title: 'Pistons', tabs: ['moteur'], at: () => this.pistons[0].position.clone().add(ENGINE_POS).add(v3(0, 0, 0.04)), value: (v) => `${f(v.engine.pmaxBar)} bar · ${f(Math.max(...v.engine.traces[0].gas) / 1000, 1)} kN` },
      { title: 'Bielles', tabs: ['moteur'], at: () => this.rods[1].position.clone().add(ENGINE_POS).add(v3(0, 0.07, 0.01)), value: () => 'rouge : poussée · bleu : traction' },
      { title: 'Vilebrequin', tabs: ['moteur'], at: e(cylX(2, n) + 0.046, -0.03, 0.02), value: (v) => `${f(v.rpm)} tr/min` },
      { title: 'Papillon des gaz', tabs: ['moteur'], zoom: [20, 24, 0.7], at: e(0.255, DECK + 0.1, -0.185), value: (v) => `${f(v.engine.throttleAngle)}° · ${f(v.engine.airFlowKgs * 1000, 1)} g/s d’air` },
      { title: 'Collecteur d’échappement', tabs: ['moteur'], at: e(-0.12, DECK - 0.01, 0.24), value: (v) => `${f(v.engine.exhaustTempC)} °C` },
      { title: 'Volant moteur', tabs: ['moteur'], at: e(-0.229, -0.1, 0.05), value: () => 'régularise la rotation' },
    );
    // carburant
    const tk = this.v.spec.fuel.tank;
    L.push(
      { title: 'Réservoir', tabs: ['carburant'], at: v3(tk.cx - 0.1, tk.cy + 0.03, tk.lz / 2 - 0.05), value: (v) => `${f(v.fuel.volumeL, 1)} L sur ${f(v.fuel.spec.capacityL)}` },
      { title: 'Pompe', tabs: ['carburant'], at: p.pump.clone().add(v3(0, 0.04, 0)), value: (v) => (v.fuel.dry ? 'aspire de l’air' : v.engine.rail.volts > 4 ? `${f(v.engine.rail.pumpFlow * 3.6e6)} L/h` : 'arrêtée') },
      { title: 'Conduite', tabs: ['carburant'], at: v3(-0.2, -0.34, -0.21), value: (v) => `${f(v.fuel.flowLph, 1)} L/h` },
      { title: 'Rampe et injecteurs', tabs: ['carburant'], at: p.railB, value: (v) => `${f(v.engine.rail.bar, 1)} bar · ${v.engine.dfco ? 'injection coupée' : v.engine.fuelFlowKgs > 0 ? `λ ${f(v.engine.lambda, 2)}` : 'fermés'}` },
    );
    // électricité
    L.push(
      { title: 'Batterie', tabs: ['electricite'], at: p.bat.clone().add(v3(0, 0.06, 0.05)), value: (v) => `${f(v.electrical.voltage, 1)} V · ${v.electrical.batteryCurrent > 0.5 ? `débite ${f(v.electrical.batteryCurrent)} A` : v.electrical.batteryCurrent < -0.5 ? `reçoit ${f(-v.electrical.batteryCurrent)} A` : 'au repos'}` },
      { title: 'Démarreur', tabs: ['electricite'], zoom: [96, 16, 0.75], at: p.starter, value: (v) => (v.electrical.contactClosed ? `${f(v.electrical.starterCurrent)} A · pignon engagé` : 'pignon au repos') },
      { title: 'Alternateur', tabs: ['electricite'], zoom: [18, 20, 0.8], at: p.alt, value: (v) => (v.electrical.alternatorActive ? `${f(v.electrical.alternatorCurrent)} A` : 'ne charge pas') },
      { title: 'Calculateur', tabs: ['electricite'], at: p.ecu, value: (v) => (v.engine.ignition ? (v.engine.ecuPowered ? 'alimenté' : 'sans tension') : 'contact coupé') },
      { title: 'Bougies', tabs: ['electricite'], at: e(cylX(1, n), DECK + 0.1, 0), value: (v) => `avance ${f(v.engine.sparkAdv)}°` },
      { title: 'Pompe à essence', tabs: ['electricite'], at: p.pump, value: (v) => `${f(v.harness.get('pompe').V, 1)} V · ${f(v.harness.get('pompe').I, 1)} A` },
    );
    // freins
    const disc = (i: number) => (v: Vehicle): string => `${f(v.brakes.wheelP[i] / 1e5)} bar · ${f(v.brakes.discT[i])} °C${v.brakes.absActive[i] ? ' · ABS' : ''}`;
    L.push(
      { title: 'Servofrein', tabs: ['freins'], zoom: [-120, 24, 1.1], at: v3(0.56, 0.2, PEDAL.brakeZ), value: (v) => `vide ${f(v.brakes.vacuum * 100)} %` },
      { title: 'Maître-cylindre', tabs: ['freins'], zoom: [-100, 26, 0.8], at: v3(0.7, 0.12, PEDAL.brakeZ), value: (v) => `${f(v.brakes.mcPressure / 1e5)} bar` },
      { title: 'Bloc ABS', tabs: ['freins'], zoom: [-60, 34, 1], at: p.abs, value: (v) => (v.brakes.absEnabled ? (v.brakes.absActive.some(Boolean) ? 'en action' : 'prêt') : 'coupé') },
      { title: 'Disque avant gauche', tabs: ['freins'], zoom: [-150, 24, 1.15], at: cor(0, 0.1), value: disc(0) },
      { title: 'Disque avant droit', tabs: ['freins'], zoom: [150, 24, 1.15], at: cor(1, 0.1), value: disc(1) },
      { title: 'Disque arrière gauche', tabs: ['freins'], zoom: [-150, 24, 1.15], at: cor(2, 0.1), value: disc(2) },
      { title: 'Disque arrière droit', tabs: ['freins'], zoom: [150, 24, 1.15], at: cor(3, 0.1), value: disc(3) },
    );
    // transmission
    L.push(
      { title: 'Embrayage', tabs: ['transmission'], zoom: [104, 12, 0.85], at: e(-0.25, 0.1, 0), value: (v) => `${f(v.clutch.engagement() * 100)} % serré · ${f(v.clutch.liningC)} °C` },
      { title: 'Arbre primaire', tabs: ['transmission'], at: v3(GEARBOX_X - 0.02, ENGINE_POS.y + 0.02, 0), value: (v) => `${f((v.inputOmega * 30) / Math.PI)} tr/min` },
      { title: 'Rapport engagé', tabs: ['transmission'], at: () => v3(GEARBOX_X - 0.14 - 0.058 * (clamp(this.v.gearbox.targetGear, 1, 6) - 1), ENGINE_POS.y + 0.07, 0), value: (v) => (v.gearbox.isShifting ? 'synchronisation…' : v.gearbox.gear === 0 ? 'point mort' : `${v.gearbox.gear === -1 ? 'marche arrière' : v.gearbox.gear} · ×${f(Math.abs(v.gearbox.ratio), 2)}`) },
      { title: 'Arbre de transmission', tabs: ['transmission'], at: v3(-0.45, -0.24, 0), value: (v) => `${f((v.gearbox.finalRatio * 0.5 * (v.corners[2].omega + v.corners[3].omega) * 30) / Math.PI)} tr/min` },
      { title: 'Différentiel', tabs: ['transmission'], zoom: [150, 44, 0.95], at: v3(p.bx, DIFF_Y + 0.09, 0), value: (v) => `écart G/D ${f((Math.abs(v.corners[2].omega - v.corners[3].omega) * 30) / Math.PI)} tr/min` },
      { title: 'Roue arrière gauche', tabs: ['transmission'], at: cor(2), value: (v) => `${f(v.driveL)} N·m` },
      { title: 'Roue arrière droite', tabs: ['transmission'], at: cor(3), value: (v) => `${f(v.driveR)} N·m` },
    );
    // pneus et châssis
    const names = ['Avant gauche', 'Avant droit', 'Arrière gauche', 'Arrière droit'];
    names.forEach((title, i) => L.push({ title, tabs: ['chassis'], at: cor(i, 0.34), value: (v) => (v.corners[i].lost ? '⚠ roue arrachée' : v.tires[i].hole > 0 || v.tires[i].carcass < 1 ? `⚠ ${v.tires[i].condition} · ${f(v.tires[i].pressureBar, 1)} bar` : `${f(v.corners[i].fn / 9.81)} kg · ${f(v.tires[i].surfC)} °C · ${f(v.tires[i].pressureBar, 1)} bar`) }));
  }
}
