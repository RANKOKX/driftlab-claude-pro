import * as THREE from 'three';
import type { Corner } from '../sim/corner';
import { clamp, smoothstep } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { Cluster } from '../ui/cluster';
import type { Materials } from './materials';
import type { ModelResult } from './carModel';
import { BodyPanels } from './bodyPanels';
import { BodyTech } from './bodyTech';
import { Deformer } from './deform';
import {
  BODY,
  EYE,
  LEVER,
  PEDALS,
  STEERING,
  buildBody,
  buildCabin,
} from './parts/bodyParts';
import {
  buildBallEnd,
  buildCrossmember,
  buildDamperBody,
  buildDamperRod,
  buildDamperTop,
  buildHalfshaft,
  buildKnuckle,
  buildRod,
  buildSpring,
  buildWishbone,
} from './parts/suspensionParts';
import { DISC_FACE_IN, DISC_FACE_OUT, buildBrake, buildRim, buildTireGeometry } from './parts/wheelParts';
import { cyl, merge, tubeBetween, v3 } from './geo';
import { buildFuelParts } from './parts/fuelParts';
import { Focus, type System } from './focus';
import { DIFF_Y, ENGINE_POS, Mechanics } from './mechanics';
import { createTechMaterials, type TechMaterials } from './techMaterials';

export type BodyMode = 0 | 1 | 2 | 3; // 0 pleine, 1 fantôme, 2 sans carrosserie, 3 mécanique seule

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const tmpD = new THREE.Vector3();

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, cast = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Pose un objet de longueur unité (axe Y) entre deux points, avec mise à l'échelle optionnelle. */
function place(obj: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, stretch: boolean): number {
  tmpC.subVectors(b, a);
  const len = tmpC.length();
  obj.position.copy(a);
  if (len > 1e-6) obj.quaternion.setFromUnitVectors(Y_AXIS, tmpC.multiplyScalar(1 / len));
  if (stretch) obj.scale.set(1, Math.max(len, 1e-4), 1);
  return len;
}

interface CornerView {
  c: Corner;
  cg: THREE.Group;
  lowerArm: THREE.Group;
  upperArm: THREE.Group;
  upright: THREE.Group;
  steerPivot: THREE.Group;
  spin: THREE.Group;
  spring: THREE.Mesh;
  damperBody: THREE.Mesh;
  damperRod: THREE.Mesh;
  damperTop: THREE.Mesh;
  tieRod: THREE.Mesh;
  tieEnd: THREE.Mesh;
  tieInner: THREE.Mesh;
  kpAxis: THREE.Vector3;
  tiePoint: THREE.Vector3;
  tieRest: THREE.Vector3;
  upperAngle0: number;
  shaft?: { holder: THREE.Group; shaft: THREE.Mesh; inner: THREE.Mesh; outer: THREE.Mesh; bootIn: THREE.Mesh; bootOut: THREE.Mesh };
  discMat: THREE.MeshStandardMaterial;
  padIn: THREE.Mesh;
  padOut: THREE.Mesh;
  hub: THREE.Group;
  pistonsIn: THREE.Mesh;
  pistonsOut: THREE.Mesh;
  hose: THREE.Mesh;
  tireMat: THREE.MeshStandardMaterial;
  arrows: { load: THREE.Group; grip: THREE.Group };
  index: number;
}

export class CarView {
  readonly root = new THREE.Group();
  readonly bodyGroup = new THREE.Group();
  readonly cabinGroup = new THREE.Group();
  readonly mechGroup = new THREE.Group();
  /** Moteur, boîte, arbre, pont, échappement, traverses : invisibles derrière un modèle de carrosserie en vue normale (visibles en vue fantôme/mécanique). */
  private readonly drivelineGroup = new THREE.Group();
  readonly cluster: Cluster;
  private readonly v: Vehicle;
  private readonly m: Materials;
  private readonly corners: CornerView[] = [];
  private readonly steeringWheel = new THREE.Group();
  private readonly pedals: THREE.Group[] = [];
  private readonly lever = new THREE.Group();
  private readonly shellMeshes: THREE.Mesh[] = [];
  private frame = 0;
  private mode: BodyMode = 0;
  /** Position de l'œil du conducteur (châssis) : remplacée par celle du modèle 3D s'il en fournit une. */
  readonly eye = EYE.clone();
  private modelRes: ModelResult | null = null;
  private liquid: THREE.Mesh | null = null;
  private liquidGrid = { x: 14, z: 10 };
  private liquidMat: THREE.MeshPhysicalMaterial | null = null;
  readonly tech: TechMaterials;
  readonly focus: Focus;
  readonly mech: Mechanics;
  readonly deform: Deformer;
  readonly bodyTech: BodyTech;
  panels: BodyPanels | null = null;
  private readonly baseColors = new Map<THREE.Material, THREE.Color>();
  private lastChar = -1;
  private holeMarker: THREE.Mesh | null = null;
  private bayLight: THREE.PointLight | null = null;
  hoodOpen = false;
  /** Pièces tournantes au ralenti même carrosserie fermée (fenêtre « moteur en direct »). */
  slowParts = false;
  private readonly brakeLamps: THREE.MeshStandardMaterial[] = [];
  /** Boîte « capot » (repère châssis) découpée dans la carrosserie : x, y, z. */
  private readonly hoodPlanes: THREE.Plane[] = [
    new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0.45),
    new THREE.Plane(new THREE.Vector3(1, 0, 0), -2.35),
    new THREE.Plane(new THREE.Vector3(0, -1, 0), -0.12),
    new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.7),
    new THREE.Plane(new THREE.Vector3(0, 0, -1), -0.62),
    new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.62),
  ];
  private readonly worldPlanes = this.hoodPlanes.map((p) => p.clone());
  private readonly cabinStatic: THREE.Object3D[] = [];
  private readonly cabinControls: THREE.Object3D[] = [];
  private readonly ownSteering: THREE.Object3D[] = [];
  private dial: THREE.Mesh | null = null;
  private modelSteer: { pivot: THREE.Group; axis: THREE.Vector3 } | null = null;
  /** Pièces extérieures du modèle : matière d'origine, et appartenance à la « peau » (seule visible en radiographie). */
  private readonly modelSkin: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[]; skin: boolean }[] = [];

  constructor(vehicle: Vehicle, materials: Materials) {
    this.v = vehicle;
    this.m = materials;
    this.root.add(this.bodyGroup, this.cabinGroup, this.mechGroup);
    this.mechGroup.add(this.drivelineGroup);
    this.buildBody();
    this.buildCabin();
    this.tech = createTechMaterials(materials);
    this.focus = new Focus(this.tech.dim);
    this.mech = new Mechanics(vehicle, materials, this.tech, this.focus, this.drivelineGroup);
    this.deform = new Deformer(vehicle.crash);
    this.bodyTech = new BodyTech(vehicle, this.tech, this.focus, this.drivelineGroup, this.root, this.deform, this.mech);
    this.buildFuelTank();
    this.buildCorners();
    this.cluster = new Cluster();
    const dial = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.13), new THREE.MeshBasicMaterial({ map: this.cluster.texture }));
    dial.position.set(0.16, 0.255, -0.36);
    dial.rotation.set(0, -Math.PI / 2, 0);
    dial.rotateX(0.0);
    this.cabinGroup.add(dial);
    this.dial = dial;
    this.setBodyMode(0);
  }

  // ------------------------------------------------------------------ carrosserie et habitacle
  private buildBody(): void {
    const { m, v } = this;
    const L = v.spec.wheelbase;
    const a = L * (1 - v.spec.frontWeight);
    const b = L * v.spec.frontWeight;
    const yc = -v.spec.cgHeight + v.spec.front.tire.radius;
    const p = buildBody([
      { x: a, y: yc, radius: 0.372 },
      { x: -b, y: yc, radius: 0.372 },
    ]);
    const shell = mesh(p.shell, m.paint, this.bodyGroup, true);
    const inner = mesh(p.inner, m.innerShell, this.bodyGroup);
    this.shellMeshes.push(shell, inner);
    mesh(p.glass, m.glass, this.bodyGroup);
    mesh(p.wheelWells, m.wheelWell, this.bodyGroup);
    mesh(p.trim, m.trim, this.bodyGroup);
    mesh(p.lensFront, m.lensFront, this.bodyGroup);
    mesh(p.lampsFront, m.lampFront, this.bodyGroup);
    mesh(p.lampsRear, m.lampRear, this.bodyGroup);
    mesh(p.chrome, m.chrome, this.bodyGroup);
    mesh(p.carbon, m.carbon, this.bodyGroup, true);
    mesh(p.mirrors, m.paint, this.bodyGroup, true);
  }

  private buildCabin(): void {
    const { m } = this;
    const c = buildCabin();
    this.cabinStatic.push(mesh(c.dash, m.dash, this.cabinGroup), mesh(c.trim, m.trim, this.cabinGroup), mesh(c.floor, m.fabric, this.cabinGroup));
    for (const z of [-0.36, 0.36]) {
      const cushion = mesh(c.seatCushion, m.leather, this.cabinGroup);
      this.cabinStatic.push(cushion);
      cushion.position.set(-0.4, -0.2, z);
      const back = mesh(c.seatBack, m.leather, this.cabinGroup);
      this.cabinStatic.push(back);
      back.position.set(-0.64, -0.17, z);
      back.rotation.z = 0.25;
      const cushion2 = mesh(c.seatCushion, m.leather, this.cabinGroup);
      this.cabinStatic.push(cushion2);
      cushion2.position.set(-1.2, -0.2, z * 1.05);
      cushion2.scale.set(0.9, 0.8, 0.9);
      const back2 = mesh(c.seatBack, m.leather, this.cabinGroup);
      this.cabinStatic.push(back2);
      back2.position.set(-1.38, -0.17, z * 1.05);
      back2.rotation.z = 0.5;
      back2.scale.set(0.8, 0.75, 0.9);
    }
    // volant
    this.steeringWheel.position.copy(STEERING.hub);
    const tilt = new THREE.Group();
    tilt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), STEERING.normal);
    this.steeringWheel.add(tilt);
    const spinner = new THREE.Group();
    tilt.add(spinner);
    mesh(c.steeringWheel, m.leather, spinner);
    mesh(c.steeringHub, m.trim, spinner);
    this.cabinGroup.add(this.steeringWheel);
    this.steeringWheel.userData.spinner = spinner;
    this.ownSteering.push(this.steeringWheel, mesh(c.column, m.trim, this.cabinGroup));
    // pédales articulées en tête
    [PEDALS.clutchZ, PEDALS.brakeZ, PEDALS.throttleZ].forEach((z, i) => {
      const g = new THREE.Group();
      g.position.set(PEDALS.x, PEDALS.y + 0.22, z);
      const arm = mesh(c.pedalArm, m.steel, g);
      arm.rotation.z = Math.PI;
      const pad = mesh(c.pedalPad, i === 2 ? m.trim : m.steel, g);
      pad.position.set(0.0, -0.22, 0);
      this.cabinGroup.add(g);
      this.pedals.push(g);
      this.cabinControls.push(g);
    });
    // levier de vitesses
    this.lever.position.copy(LEVER);
    mesh(c.leverShaft, m.steel, this.lever);
    mesh(c.leverKnob, m.leather, this.lever);
    this.cabinGroup.add(this.lever);
    this.cabinControls.push(this.lever);
    const mirror = mesh(c.mirror, m.trim, this.cabinGroup);
    mirror.position.set(0.12, 0.6, -0.04);
    this.cabinStatic.push(mirror);
  }

  /** Ouvre (découpe) la zone capot de la carrosserie pour voir le moteur en vue normale. */
  setHood(open: boolean): void {
    if (this.panels) {
      // capot articulé du modèle : il s'ouvre pour de vrai
      const p = this.v.panel('capot');
      if (open !== p.isOpen) p.toggle();
      return;
    }
    this.hoodOpen = open;
    const mats = new Set<THREE.Material>([this.m.paint, this.m.innerShell, this.m.glass, this.m.trim, this.m.carbon, this.m.chrome]);
    this.bodyGroup.traverse((o) => {
      const mm = (o as THREE.Mesh).material;
      if (mm) (Array.isArray(mm) ? mm : [mm]).forEach((x) => mats.add(x));
    });
    if (this.modelRes) for (const x of this.modelRes.materials) mats.add(x);
    for (const mat of mats) {
      mat.clippingPlanes = open ? this.worldPlanes : null;
      mat.clipIntersection = open;
      mat.clipShadows = open;
      mat.needsUpdate = true;
    }
    this.drivelineGroup.visible = !this.modelRes || this.mode >= 1 || open;
    if (this.bayLight) this.bayLight.intensity = open ? 1.2 : 0;
  }

  // ------------------------------------------------------------------ carburant
  private buildFuelTank(): void {
    const { m, v } = this;
    const spec = v.spec.fuel;
    const f = buildFuelParts(spec);
    const FU: System[] = ['carburant'];
    const shell = this.focus.tag(mesh(f.shell, this.tech.caseGlass, this.drivelineGroup), FU);
    shell.position.set(spec.tank.cx, spec.tank.cy, spec.tank.cz);
    shell.renderOrder = 4;
    this.focus.tag(mesh(f.fittings, m.steel, this.drivelineGroup), FU);
    this.liquidMat = this.tech.fuel;
    const liq = new THREE.Mesh(f.liquid, this.liquidMat);
    liq.position.set(spec.tank.cx, spec.tank.cy - spec.tank.ly / 2 + 0.002, spec.tank.cz);
    liq.renderOrder = 1;
    this.drivelineGroup.add(this.focus.tag(liq, FU, true));
    this.liquid = liq;
    const marker = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.008, 8, 24), new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2a1a, emissiveIntensity: 1.5 }));
    marker.rotation.x = Math.PI / 2;
    marker.visible = false;
    this.drivelineGroup.add(marker);
    this.holeMarker = marker;
    this.bayLight = new THREE.PointLight(0xfff4e0, 0, 2.2, 1.8);
    this.bayLight.position.set(ENGINE_POS.x, ENGINE_POS.y + 0.55, 0);
    this.root.add(this.bayLight);
    this.liquidGrid = { x: f.gridX, z: f.gridZ };
  }

  /** Surface du carburant : sommet de la boîte déplacé selon la pente de la surface libre (ballottement) et le niveau réels. */
  private updateFuelTank(): void {
    const liq = this.liquid;
    if (!liq) return;
    const fuel = this.v.fuel;
    const pos = liq.geometry.getAttribute('position') as THREE.BufferAttribute;
    const t = fuel.spec.tank;
    const w = t.lx * 0.985;
    const d = t.lz * 0.985;
    for (let i = 0; i < pos.count; i++) {
      // sommets du haut : y = 1 (réglé en hauteur de liquide), sommets du bas : y = 0
      const ux = pos.getX(i);
      const uz = pos.getZ(i);
      const isTop = (liq.geometry as THREE.BoxGeometry).userData.top?.[i] ?? pos.getY(i) > 0.5;
      if (!(liq.geometry as THREE.BoxGeometry).userData.top) {
        const arr: boolean[] = [];
        for (let k = 0; k < pos.count; k++) arr.push(pos.getY(k) > 0.5);
        (liq.geometry as THREE.BoxGeometry).userData.top = arr;
      }
      if (isTop) {
        const depth = fuel.depthAt(ux * (t.lx / w), uz * (t.lz / d));
        pos.setY(i, Math.max(depth, 0.0005)); // vagues : celles du calcul, rien d'ajouté
      } else pos.setY(i, 0);
    }
    pos.needsUpdate = true;
    liq.geometry.computeVertexNormals();
    liq.visible = fuel.volumeL > 0.01 && !liq.userData.off;
    if (this.liquidMat) this.liquidMat.emissive.setRGB(0.1 + fuel.engulf * 0.6, 0.02 + fuel.engulf * 0.18, 0);
    if (this.holeMarker) {
      const h = fuel.holes[0];
      this.holeMarker.visible = !!h;
      if (h) this.holeMarker.position.set(t.cx + h.x, t.cy - t.ly / 2 - 0.004, t.cz + h.z);
    }
  }

  /** Carbonisation de la carrosserie (suie) et vitres encrassées, d'après les dégâts. */
  private updateChar(): void {
    const c = this.v.damage.body;
    if (Math.abs(c - this.lastChar) < 0.005) return;
    this.lastChar = c;
    const mats: THREE.Material[] = [this.m.paint];
    if (this.modelRes) for (const mat of this.modelRes.materials) if (mat.name.endsWith('-paint')) mats.push(mat);
    for (const mat of mats) {
      const pm = mat as THREE.MeshPhysicalMaterial;
      if (!this.baseColors.has(mat)) this.baseColors.set(mat, pm.color.clone());
      pm.color.copy(this.baseColors.get(mat)!).lerp(new THREE.Color(0x0a0908), c * 0.88);
      pm.roughness = 0.34 + c * 0.55;
      pm.clearcoat = 1 - c * 0.9;
    }
    this.m.glass.opacity = this.mode === 1 ? 0.1 : 0.38 + c * 0.4;
  }

  // ------------------------------------------------------------------ coins : suspension, freins, roues
  private buildCorners(): void {
    const { m, v } = this;
    const tires = { front: buildTireGeometry(v.spec.front.tire), rear: buildTireGeometry(v.spec.rear.tire) };
    const rimF = buildRim(v.spec.front.tire.rimDiameter, v.spec.front.tire.rimWidth);
    const rimR = buildRim(v.spec.rear.tire.rimDiameter, v.spec.rear.tire.rimWidth);
    const brakeF = buildBrake(v.spec.front.brake.discRadius);
    const brakeR = buildBrake(v.spec.rear.brake.discRadius);
    const spring = buildSpring();
    const dBody = buildDamperBody();
    const dRod = buildDamperRod();
    const dTop = buildDamperTop();
    const rodG = buildRod();
    const ball = buildBallEnd();
    const hs = buildHalfshaft();
    const pistonG = merge([-0.22, 0.22].map((a) => cyl(0.016, 0.02, 'z', 18).translate(Math.cos(Math.PI - 0.38 + a) * 0.142, Math.sin(Math.PI - 0.38 + a) * 0.142, 0)));
    const CH: System[] = ['chassis'];
    const FR: System[] = ['freins'];
    const [fl, fr, rl, rr] = v.corners;
    void fr;
    void rr;
    // traverses
    const x0 = fl.x;
    const x1 = rl.x;
    this.focus.tag(mesh(buildCrossmember(fl.geom, x0, 0.17), m.arm, this.drivelineGroup), CH);
    this.focus.tag(mesh(buildCrossmember(rl.geom, x1, 0.17), m.arm, this.drivelineGroup), CH);
    this.focus.tag(mesh(tubeBetween(v3(x0 - 0.118, -0.218, -0.3), v3(x0 - 0.118, -0.218, 0.3), 0.017, 12), m.steel, this.drivelineGroup), CH);

    v.corners.forEach((c, idx) => {
      const g = c.geom;
      const front = c.axle.steered;
      const cg = new THREE.Group();
      cg.position.set(c.x, 0, 0);
      cg.scale.z = c.side;
      this.mechGroup.add(cg);
      const lowerP = buildWishbone(g.lowerInner, g.lowerBall0, [0.16, 0.18]);
      const upperP = buildWishbone(g.upperInner, g.upperBall0, [0.13, 0.15], 0.012);
      const lowerArm = new THREE.Group();
      lowerArm.position.set(0, g.lowerInner[1], g.lowerInner[0]);
      mesh(lowerP.arm, m.arm, lowerArm, true);
      mesh(lowerP.rubber, m.rubber, lowerArm);
      mesh(lowerP.steel, m.steel, lowerArm);
      const upperArm = new THREE.Group();
      upperArm.position.set(0, g.upperInner[1], g.upperInner[0]);
      mesh(upperP.arm, m.arm, upperArm, true);
      mesh(upperP.rubber, m.rubber, upperArm);
      mesh(upperP.steel, m.steel, upperArm);
      cg.add(lowerArm, upperArm);

      const upright = new THREE.Group();
      cg.add(upright);
      const upperRel: [number, number] = [g.upperBall0[0] - g.lowerBall0[0], g.upperBall0[1] - g.lowerBall0[1]];
      const hubRel: [number, number] = [g.wheel0[0] - g.lowerBall0[0], g.wheel0[1] - g.lowerBall0[1]];
      const kn = buildKnuckle(upperRel, hubRel);
      const steerPivot = new THREE.Group();
      upright.add(steerPivot);
      mesh(kn.body, m.castIron, steerPivot, true);
      mesh(kn.joints, m.steel, upright);
      const kpAxis = new THREE.Vector3(0, upperRel[1], upperRel[0]).normalize();

      const hub = new THREE.Group();
      hub.position.set(0, hubRel[1], hubRel[0]);
      hub.rotation.set(c.axle.staticCamber, c.axle.toeIn, 0);
      steerPivot.add(hub);
      const br = idx < 2 ? brakeF : brakeR;
      const rimP = idx < 2 ? rimF : rimR;
      this.calipers.push(this.focus.tag(mesh(br.caliperBody, m.caliper, hub, true), FR));
      const padIn = this.focus.tag(mesh(br.padIn, this.tech.pad, hub), FR);
      const padOut = this.focus.tag(mesh(br.padOut, this.tech.pad, hub), FR);
      const k = (idx < 2 ? v.spec.front : v.spec.rear).brake.discRadius / 0.165;
      const pistonsIn = this.focus.tag(mesh(pistonG, this.tech.brakePiston, hub), FR);
      const pistonsOut = this.focus.tag(mesh(pistonG, this.tech.brakePiston, hub), FR);
      pistonsIn.scale.set(k, k, 1);
      pistonsOut.scale.set(k, k, 1);
      padIn.position.z = DISC_FACE_IN;
      padOut.position.z = DISC_FACE_OUT;
      this.focus.tag(mesh(br.caliperHardware, m.steel, hub), FR);
      const spin = new THREE.Group();
      hub.add(spin);
      const discMat = m.discs[idx];
      this.focus.tag(mesh(br.disc, discMat, spin, true), FR);
      this.focus.tag(mesh(br.hub, m.steel, spin), c.axle.driven ? ['freins', 'transmission'] : FR);
      mesh(rimP.barrel, m.rimBarrel, spin, true);
      mesh(rimP.spokes, m.rim, spin, true);
      mesh(rimP.hardware, m.hardware, spin);
      const tireMat = (c.side < 0 ? m.tireL : m.tireR).clone();
      mesh(front ? tires.front : tires.rear, tireMat, spin, true);

      const sp = mesh(spring, m.spring, cg, true);
      const db = mesh(dBody, m.damper, cg, true);
      const dr = mesh(dRod, m.steel, cg);
      const dt = mesh(dTop, m.steel, cg);
      const tie = mesh(rodG, m.steel, cg);
      const tieEnd = mesh(ball, m.steel, cg);
      const tieInner = mesh(ball, m.steel, cg);
      const hose = this.focus.tag(mesh(rodG, m.rubber, this.drivelineGroup), FR);
      const arrows = { load: this.arrow(this.tech.load, cg), grip: this.arrow(this.tech.grip, cg) };
      const cv: CornerView = {
        hub,
        pistonsIn,
        pistonsOut,
        hose,
        tireMat,
        arrows,
        c,
        cg,
        lowerArm,
        upperArm,
        upright,
        steerPivot,
        spin,
        spring: sp,
        damperBody: db,
        damperRod: dr,
        damperTop: dt,
        tieRod: tie,
        tieEnd,
        tieInner,
        kpAxis,
        tiePoint: kn.tieRodPoint.clone(),
        tieRest: new THREE.Vector3(),
        upperAngle0: Math.atan2(g.upperBall0[1] - g.upperInner[1], g.upperBall0[0] - g.upperInner[0]),
        discMat,
        padIn,
        padOut,
        index: idx,
      };
      if (c.axle.driven) {
        const holder = new THREE.Group();
        const shaft = mesh(hs.shaft, m.steel, holder, true);
        const inner = mesh(hs.jointInner, m.steel, holder);
        const outer = mesh(hs.jointOuter, m.steel, holder);
        const bootIn = mesh(hs.boot, m.rubber, holder);
        const bootOut = mesh(hs.boot, m.rubber, holder);
        cg.add(this.focus.tag(holder, ['transmission']));
        cv.shaft = { holder, shaft, inner, outer, bootIn, bootOut };
      }
      this.focus.tag(cg, CH); // tout le reste du coin : bras, fusée, ressort, amortisseur, jante, pneu
      this.corners.push(cv);
    });
    // position de repos de la rotule de biellette (repère coin) pour fixer la longueur de la barre
    this.mechGroup.updateMatrixWorld(true);
    for (const cv of this.corners) {
      this.updateCorner(cv, true);
    }
  }

  private readonly calipers: THREE.Mesh[] = [];

  /** Flèche d'effort (longueur ajustée à chaque image) : tige unité le long de Y + pointe. */
  private arrow(mat: THREE.Material, parent: THREE.Object3D): THREE.Group {
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 14).translate(0, 0.5, 0), mat);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.046, 0.1, 18).translate(0, 0.05, 0), mat);
    g.add(shaft, tip);
    g.userData.shaft = shaft;
    g.userData.tip = tip;
    g.visible = false;
    this.focus.tag(g, ['chassis']);
    parent.add(g);
    return g;
  }

  private setArrow(g: THREE.Group, len: number): void {
    g.visible = this.focus.current === 'chassis' && len > 0.03;
    if (!g.visible) return;
    (g.userData.shaft as THREE.Mesh).scale.y = Math.max(len - 0.08, 0.01);
    (g.userData.tip as THREE.Mesh).position.y = Math.max(len - 0.08, 0.01);
  }

  private updateCorner(cv: CornerView, rest = false, lag = 0): void {
    const { c } = cv;
    const g = c.geom;
    const p = c.pose;
    cv.lowerArm.rotation.x = -(p.lowerAngle - g.lowerAngle0);
    const thU = Math.atan2(p.upperBall[1] - g.upperInner[1], p.upperBall[0] - g.upperInner[0]);
    cv.upperArm.rotation.x = -(thU - cv.upperAngle0);
    cv.upright.position.set(0, p.lowerBall[1], p.lowerBall[0]);
    cv.upright.rotation.x = -(p.uprightAngle - g.uprightAngle0);
    cv.steerPivot.quaternion.setFromAxisAngle(cv.kpAxis, (c.steer + c.bent) * c.side);
    cv.spin.rotation.z = -(c.spin - c.omega * lag); // interpolation entre deux pas physiques
    // rougeoiement : rouge sombre dès ~250 °C (lisibilité), orange vif vers 800 °C
    const heat = smoothstep(230, 800, c.temp);
    cv.discMat.emissive.setRGB(0.55 + 0.45 * heat, 0.02 + 0.42 * heat * heat, 0.0);
    cv.discMat.emissiveIntensity = heat * 2.4;
    // garnitures : elles se rapprochent du disque avec la pression d'étrier et s'amincissent avec l'usure
    const bs = this.v.brakes;
    const gap = bs.padGap(cv.index);
    cv.padIn.position.z = DISC_FACE_IN - gap;
    cv.padOut.position.z = DISC_FACE_OUT + gap;
    const thick = Math.max(bs.padThickness[cv.index] / c.axle.brake.padThickness, 0.12);
    cv.padIn.scale.z = thick;
    cv.padOut.scale.z = thick;
    // pistons d'étrier : poussés par la pression, au contact du dos des garnitures
    cv.pistonsIn.position.z = cv.padIn.position.z - 0.004 * thick - 0.01;
    cv.pistonsOut.position.z = cv.padOut.position.z + 0.004 * thick + 0.01;
    // charge verticale (vert) et adhérence utilisée (orange) au contact : 1 m = 8 kN
    const yc = p.wheel[1] - c.reff + 0.03;
    const zc = p.wheel[0] + c.axle.tire.width / 2 + 0.1;
    cv.arrows.load.position.set(0, yc, zc);
    this.setArrow(cv.arrows.load, c.fn / 8000);
    const F = Math.hypot(c.fx, c.fy);
    cv.arrows.grip.position.set(0, yc, zc);
    if (F > 1) {
      // fx : vers l'avant de la roue ; fy : vers la droite (repère du coin : Z vers l'extérieur)
      const cs = Math.cos(c.steer);
      const sn = Math.sin(c.steer);
      cv.arrows.grip.quaternion.setFromUnitVectors(Y_AXIS, tmpC.set((c.fx * cs + c.fy * sn) / F, 0, ((c.fy * cs - c.fx * sn) / F) * c.side));
    }
    this.setArrow(cv.arrows.grip, F / 8000);
    // vue « pneus » : température de surface en couleur (bleu froid → vert idéal → rouge trop chaud)
    const heatT = this.focus.current === 'chassis' ? 0.55 : 0;
    cv.tireMat.emissiveIntensity = heatT;
    if (heatT > 0) tireColor(this.v.tires[cv.index].surfC, cv.tireMat.emissive);

    // ressort et amortisseur entre l'appui châssis et le triangle inférieur
    const top = tmpA.set(0, g.springTop[1], g.springTop[0]);
    const bot = tmpB.set(
      0,
      g.lowerInner[1] + g.springArmT * (p.lowerBall[1] - g.lowerInner[1]),
      g.lowerInner[0] + g.springArmT * (p.lowerBall[0] - g.lowerInner[0]),
    );
    const L = place(cv.spring, bot, top, true);
    place(cv.damperBody, bot, top, false);
    cv.damperTop.position.copy(top);
    cv.damperTop.quaternion.copy(cv.damperBody.quaternion);
    const rodStart = tmpD.copy(bot).addScaledVector(tmpC.subVectors(top, bot).normalize(), 0.28);
    place(cv.damperRod, rodStart, top, true);
    cv.damperRod.scale.y = Math.max(L - 0.28, 0.01);
    void L;

    // biellette de direction : extrémité extérieure suit la fusée, extrémité intérieure sur la crémaillère (longueur constante)
    cv.cg.updateMatrixWorld(true);
    cv.steerPivot.updateWorldMatrix(true, false);
    const tie = cv.steerPivot.localToWorld(tmpA.copy(cv.tiePoint));
    cv.cg.worldToLocal(tie);
    if (rest) cv.tieRest.copy(tie);
    const rackZ = 0.3;
    const L0 = Math.max(cv.tieRest.z - rackZ, 0.1);
    const dx = tie.x - cv.tieRest.x;
    const dy = tie.y - cv.tieRest.y;
    const dz = Math.sqrt(Math.max(L0 * L0 - dx * dx - dy * dy, 1e-4));
    const inner = tmpB.set(cv.tieRest.x, cv.tieRest.y, tie.z - dz);
    place(cv.tieRod, inner, tie, true);
    cv.tieEnd.position.copy(tie);
    cv.tieInner.position.copy(inner);

    // demi-arbre (arrière) : du porte-satellites au moyeu, avec cardans et soufflets
    if (cv.shaft) {
      const D = tmpA.set(0, DIFF_Y, 0.3);
      const H = tmpB.set(0, p.wheel[1], p.wheel[0] - 0.045);
      const dir = tmpC.subVectors(H, D);
      const len = dir.length();
      dir.multiplyScalar(1 / len);
      const s = cv.shaft;
      s.holder.position.copy(D);
      s.holder.quaternion.setFromUnitVectors(Y_AXIS, dir);
      s.shaft.scale.y = Math.max(len - 0.12, 0.05);
      s.shaft.position.y = 0.06;
      s.shaft.rotation.y = -(cv.index === 2 ? this.mech.clock.left : this.mech.clock.right); // même ralenti d'affichage que le pont
      s.inner.position.y = -0.02;
      s.outer.position.y = len - 0.07;
      s.bootIn.position.y = 0.03;
      s.bootOut.position.y = len - 0.17;
    }

    // flexible de frein : du point fixe sur la caisse à l'étrier, il suit le débattement et le braquage
    if (!rest) {
      const start = this.mech.hoseStart[cv.index];
      const k = c.axle.brake.discRadius / 0.165;
      const endP = cv.hub.localToWorld(tmpA.set(-0.13 * k, 0.09 * k, -0.06));
      this.root.worldToLocal(endP);
      place(cv.hose, start, endP, true);
    }
  }

  // ------------------------------------------------------------------ mise à jour par image
  /** @param dt temps simulé depuis l'image précédente ; `rate` : ralenti (1 = temps réel) ; `lag` : retard de l'image sur le dernier pas physique (s). */
  update(pos: THREE.Vector3, quat: THREE.Quaternion, dt = 0, rate = 1, lag = 0): void {
    const { v } = this;
    this.root.position.copy(pos);
    this.root.quaternion.copy(quat);
    this.mech.update(dt, rate, this.mode !== 0 || this.hoodOpen || this.slowParts);
    this.updateBody(dt);

    this.updateCornersAll(lag);
    this.updateFuelTank();
    this.updateChar();
    const braking = v.brakeEff > 0.05 && v.electrical.voltage > 6;
    const hs = v.harness;
    const tail = clamp(hs.get('arriere').V / 13, 0, 1.2);
    const stop = clamp(hs.get('stop').V / 13, 0, 1.2);
    for (const mat of this.brakeLamps) mat.emissiveIntensity = 0.15 + 1.5 * tail + 4.5 * stop;
    const lm = this.panels?.lamps;
    if (lm)
      for (const i of [0, 1] as const) {
        const beam = i ? hs.beamR : hs.beamL;
        const turn = (i ? hs.turnR : hs.turnL)[0].flux / 280;
        lm.jour[i]?.emissive.setRGB(0.95, 0.97, 1);
        if (lm.jour[i]) lm.jour[i].emissiveIntensity = beam.ok ? 2.6 * clamp(hs.get('jour').V / 13, 0, 1.1) : 0;
        lm.phare[i]?.emissive.setRGB(1, 0.93, 0.78);
        if (lm.phare[i]) lm.phare[i].emissiveIntensity = (6 * beam.flux) / 1500;
        lm.cligno[i]?.emissive.setRGB(1, 0.42, 0.02);
        if (lm.cligno[i]) lm.cligno[i].emissiveIntensity = 5 * turn;
      }
    this.m.lampRear.emissiveIntensity = braking ? 3 : 0.55;
    this.m.lampFront.emissiveIntensity = v.electrical.headlights && v.electrical.voltage > 9 ? 2.4 : 0.25;
    if (this.hoodOpen) {
      this.root.updateMatrixWorld(true);
      for (let i = 0; i < 6; i++) this.worldPlanes[i].copy(this.hoodPlanes[i]).applyMatrix4(this.root.matrixWorld);
    }

    // habitacle : volant, pédales, levier
    const spinner = this.steeringWheel.userData.spinner as THREE.Group;
    spinner.rotation.z = v.steerAngle * 14;
    if (this.modelSteer) this.modelSteer.pivot.quaternion.setFromAxisAngle(this.modelSteer.axis, v.steerAngle * 14);
    this.pedals[0].rotation.z = v.clutch.pedal * 0.32;
    this.pedals[1].rotation.z = v.brakeEff * 0.3;
    this.pedals[2].rotation.z = v.throttleEff * 0.3;
    const gear = v.gearbox.targetGear;
    const col = gear === 1 || gear === 2 ? -1 : gear === 3 || gear === 4 ? 0 : gear === 0 ? 0 : 1;
    const row = gear === 0 ? 0 : gear === -1 ? -1 : gear % 2 === 1 ? 1 : -1;
    this.lever.rotation.set(0.11 * col, 0, -0.14 * row);
    if ((this.frame++ & 3) === 0) this.cluster.draw(v);
  }

  /** Tôle, portières, faisceau et lampes ; la mécanique apparaît dès qu'un panneau s'ouvre. */
  private updateBody(dt: number): void {
    const { v } = this;
    this.panels?.update();
    if (!this.panels) this.deform.update();
    this.bodyTech.update(dt, this.mode === 0 ? null : this.focus.current);
    if (!this.modelRes) return;
    const peek = v.panels.some((p) => p.detached || p.angle > 0.04) || v.crash.absorbed > 4000;
    this.drivelineGroup.visible = this.mode >= 1 || this.hoodOpen || peek;
    for (const s of this.modelSkin) if (s.mesh.userData.gone !== undefined) s.mesh.visible = !!s.mesh.userData.base && !s.mesh.userData.gone;
    const w = this.panels!.windshield;
    const g = this.panels!.windshieldMaterial;
    const skin = this.modelSkin.find((s) => s.mesh === w);
    if (w && skin && skin.mat !== g) {
      skin.mat = g;
      if (this.mode !== 1) w.material = g;
    }
  }

  private updateCornersAll(lag: number): void {
    this.root.updateMatrixWorld(true);
    for (const cv of this.corners) this.updateCorner(cv, false, lag);
  }

  /** Position de l'œil du conducteur (monde). */
  eyeWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.root.localToWorld(out.copy(this.eye));
  }

  /**
   * Remplace la carrosserie procédurale par un modèle 3D chargé. Les roues, freins, suspensions, moteur, boîte et pont restent
   * ceux de la simulation ; l'habitacle statique n'est remplacé que si le modèle en fournit un.
   */
  attachModel(res: ModelResult): void {
    this.modelRes = res;
    this.root.add(res.root);
    if (res.eye) this.eye.copy(res.eye);
    if (res.hasInterior) {
      this.cabinStatic.forEach((o) => (o.visible = false));
      const keep = res.manifest.keepControls === true;
      this.cabinControls.forEach((o) => (o.visible = keep));
      if (this.dial) {
        const c = res.manifest.cluster;
        this.dial.visible = !!c || keep;
        if (c) {
          this.dial.position.set(...c.position);
          this.dial.rotation.set(0, -Math.PI / 2 + ((c.yawDeg ?? 0) * Math.PI) / 180, 0);
          this.dial.rotateX(((c.pitchDeg ?? 0) * Math.PI) / 180);
          this.dial.scale.set((c.width ?? 0.3) / 0.3, (c.height ?? 0.13) / 0.13, 1);
        }
      }
    }
    // volant du modèle : il tourne comme le volant du jeu (rotation autour de son axe réel), le volant procédural disparaît
    if (res.steering) {
      this.ownSteering.forEach((o) => (o.visible = false));
      const pivot = new THREE.Group();
      this.root.add(pivot);
      pivot.position.copy(res.steering.center);
      this.root.updateMatrixWorld(true);
      pivot.attach(res.steering.node);
      this.modelSteer = { pivot, axis: res.steering.axis.clone() };
    }
    // la caisse du modèle est découpée en panneaux mobiles et déformables
    this.panels = new BodyPanels(res, this.v, this.deform, this.m.glass, this.root, new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.8, side: THREE.BackSide }));
    for (const mm of this.panels.exterior) {
      const names = (Array.isArray(mm.material) ? mm.material : [mm.material]).map((x) => x.name).join('/');
      this.modelSkin.push({ mesh: mm, mat: mm.material, skin: /paint|glass|mirror_case|lens/i.test(names) || mm.material === this.m.glass || mm.material === this.m.carbon });
    }
    for (const mat of res.materials) if (/^(LED_Red|Lens_Red)$/i.test(mat.name)) {
      const std = mat as THREE.MeshStandardMaterial;
      std.emissive?.setHex(0xff1a10);
      this.brakeLamps.push(std);
    }
    this.setBodyMode(this.mode);
  }

  setBodyMode(mode: BodyMode): void {
    this.mode = mode;
    const { m } = this;
    const ghost = mode === 1;
    const model = this.modelRes;
    for (const mat of [m.paint, m.innerShell]) {
      mat.transparent = ghost;
      mat.opacity = ghost ? 0.08 : 1;
      mat.depthWrite = !ghost;
      mat.needsUpdate = true;
    }
    this.shellMeshes.forEach((s) => (s.castShadow = !ghost && mode === 0));
    this.bodyGroup.visible = !model && mode <= 1;
    this.drivelineGroup.visible = !model || mode >= 1 || this.hoodOpen;
    this.cabinGroup.visible = mode <= 2;
    m.glass.opacity = ghost ? 0.1 : 0.38;
    this.calipers.forEach((c) => this.focus.setMaterial(c, mode === 0 ? m.caliper : this.tech.caliperGlass));
    if (model) {
      // radiographie : seule la peau du modèle reste, réduite à ses contours ; sans carrosserie : seul l'habitacle du modèle reste
      model.root.visible = mode === 0 || mode === 1 || mode === 2;
      for (const s of this.modelSkin) {
        s.mesh.material = ghost ? this.tech.bodyXray : s.mat;
        s.mesh.visible = s.mesh.userData.base = ghost ? s.skin : mode === 0;
        s.mesh.castShadow = mode === 0;
        s.mesh.renderOrder = ghost ? 6 : 0;
      }
      model.root.traverse((o) => {
        const mm = o as THREE.Mesh;
        if (mm.isMesh && mm.userData.interior === undefined) mm.userData.interior = !this.modelSkin.some((s) => s.mesh === mm) && mm.visible;
        if (mm.isMesh && mm.userData.interior) mm.visible = !ghost;
      });
    }
    if (ghost) this.cabinGroup.visible = false;
    if (this.modelSteer) this.modelSteer.pivot.visible = mode !== 1 && mode !== 3;
    if (mode === 0) this.focus.apply(null);
  }

  /** Isole un système (vue technique) ; `null` : toutes les pièces en matière réelle. */
  setFocus(sys: System | null): void {
    // en gros plan, les pièces estompées et la carrosserie s'effacent davantage
    const close = sys !== null && sys !== 'ensemble' && sys !== 'chaine';
    this.tech.dim.uniforms.uE.value = close ? 0.075 : 0.13;
    this.tech.dim.uniforms.uB.value = close ? 0.0015 : 0.004;
    this.tech.bodyXray.uniforms.uE.value = sys === 'moteur' || sys === 'transmission' ? 0.12 : close ? 0.26 : 0.42;
    this.focus.apply(sys);
  }

  get bodyMode(): BodyMode {
    return this.mode;
  }
}

/** Couleur de température de gomme (°C). */
export function tireColor(c: number, out: THREE.Color): THREE.Color {
  const stops: [number, number, number, number][] = [
    [20, 0.1, 0.3, 0.95],
    [60, 0.05, 0.55, 0.7],
    [85, 0.08, 0.75, 0.3],
    [115, 0.9, 0.7, 0.05],
    [150, 0.95, 0.3, 0.02],
    [200, 0.9, 0.02, 0.02],
  ];
  let i = 0;
  while (i < stops.length - 2 && c > stops[i + 1][0]) i++;
  const [t0, r0, g0, b0] = stops[i];
  const [t1, r1, g1, b1] = stops[i + 1];
  const u = clamp((c - t0) / (t1 - t0), 0, 1);
  return out.setRGB(r0 + (r1 - r0) * u, g0 + (g1 - g0) * u, b0 + (b1 - b0) * u);
}

export { BODY };
