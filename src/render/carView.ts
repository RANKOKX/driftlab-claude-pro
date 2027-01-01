import * as THREE from 'three';
import type { PanelId } from '../sim/body';
import type { Corner } from '../sim/corner';
import { clamp, smoothstep } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { faults } from '../faults';
import type { CarConfig } from '../garage/config';
import { TIRES, byId, type RimStyle } from '../garage/parts';
import { Cockpit, stationOf, type Station } from './cockpit';
import type { Materials } from './materials';
import type { ModelResult } from './carModel';
import { BodyPanels } from './bodyPanels';
import { BodyTech } from './bodyTech';
import { Deformer } from './deform';
import { GenBody, dress } from './genBody';
import { Glow } from './glow';
import { Linkages } from './linkages';
import { buildBody, buildCabin } from './parts/bodyParts';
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
import { buildRimStyle } from './parts/rimStyles';
import { DISC_FACE_IN, DISC_FACE_OUT, buildBrake, buildTireGeometry, type Tread } from './parts/wheelParts';
import { cyl, merge } from './geo';
import { buildTank } from './parts/tank';
import { evenTire } from './evenTire';
import { Filling } from './filling';
import { WheelRooms } from './clearance';
import { buildBay } from './bay';
import { Flaps } from './flaps';
import { portsOf } from '../sim/ports';
import { Rest } from './fuse';
import { ARROWS, Focus, type System } from './focus';
import type { MechView } from './mechShared';
import { Mechanics } from './mechanics';
import { ModularMechanics } from './modular/mechanics';
import { Mirrors, innerGlass, innerTurn } from './mirrors';
import { setMotif } from './motifs';
import { wetPaint } from './wet';
import { SeeThrough } from './seeThrough';
import type { Shell } from './shell';
import { createTechMaterials, type TechMaterials } from './techMaterials';
import type { Stuff } from './texturePacks';
import { FOLD, MESH } from './thin';
import { TireShape } from './tireShape';

/** 0 carrosserie (réglable de pleine à transparente), 1 sans carrosserie, 2 mécanique seule. */
export type BodyMode = 0 | 1 | 2;

const Y_AXIS = new THREE.Vector3(0, 1, 0);
/** Matière des formes qui ne servent qu'à l'ombre. */
const SHADE = new THREE.MeshBasicMaterial();
/** Pneu sans sculpture : facettes autour de la roue, et en travers, par palier de qualité (voir `thin.ts`). */
const ROUND = [[56, 12], [64, 14], [80, 18], [128, 24], [192, 32], [192, 32]] as const;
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

/** Forme fabriquée à la première demande. */
interface LazyShape {
  (): THREE.BufferGeometry;
  drop(): void;
}

interface CornerView {
  c: Corner;
  cg: THREE.Group;
  lowerArm: THREE.Group;
  upperArm: THREE.Group;
  upright: THREE.Group;
  steerPivot: THREE.Group;
  spin: THREE.Group;
  /** Jante et pneu : ce qui s'en va quand la roue s'arrache (le disque et le moyeu restent). */
  wheel: THREE.Group;
  shape: TireShape;
  spring: THREE.Mesh;
  damperBody: THREE.Mesh;
  damperRod: THREE.Mesh;
  damperTop: THREE.Mesh;
  tieRod: THREE.Mesh;
  tieMat: THREE.MeshStandardMaterial;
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
  /** Poste de conduite vivant : le même dans les deux vues. */
  readonly cockpit: Cockpit;
  /** Coupe « voir à travers », commune à la conduite et à la vue technique. */
  readonly see: SeeThrough;
  readonly links: Linkages;
  /** Roues arrachées : elles vivent dans le monde, plus dans la voiture. */
  readonly looseWheels = new THREE.Group();
  /** Vue technique : une pièce peut être isolée, les autres s'estompent. */
  technical = false;
  private readonly v: Vehicle;
  private readonly m: Materials;
  private readonly corners: CornerView[] = [];
  private mode: BodyMode = 0;
  /** Position de l'œil du conducteur (châssis) : remplacée par celle du modèle 3D s'il en fournit une. */
  readonly eye: THREE.Vector3;
  readonly mirrors: Mirrors;
  private modelRes: ModelResult | null = null;
  private liquid: THREE.Mesh | null = null;
  private liquidGrid = { x: 14, z: 10 };
  private liquidMat: THREE.MeshPhysicalMaterial | null = null;
  readonly tech: TechMaterials;
  readonly focus: Focus;
  readonly mech: MechView;
  readonly deform: Deformer;
  readonly bodyTech: BodyTech;
  /** Place prise par les roues : tuyaux et câbles passent autour. */
  private readonly rooms: WheelRooms;
  private filling: Filling | null = null;
  /** Compartiment moteur simplifié : il se froisse avec la tôle, et se montre si elle s'ouvre alors que la vraie mécanique n'est pas chargée. */
  private readonly bay = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 }));
  /** LED d'ambiance, dedans et dessous. */
  readonly glow: Glow;
  private lampTint = new THREE.Color(1, 0.93, 0.78);
  /** Position des commandes et du conducteur dans cette carrosserie. */
  readonly desk: Station;
  /** Caisse fabriquée d'après la configuration du garage ; `null` : modèle 3D d'origine. */
  gen: GenBody | null = null;
  panels: Shell | null = null;
  /** Trappe à carburant et prise de charge. */
  flaps: Flaps | null = null;
  private readonly baseColors = new Map<THREE.Material, THREE.Color>();
  private lastChar = -1;
  private holeMarker: THREE.Mesh | null = null;
  /** Pièces tournantes au ralenti pour être lisibles, ou à leur vraie vitesse. */
  slowParts = true;
  private readonly brakeLamps: THREE.MeshStandardMaterial[] = [];
  private readonly cabinStatic: THREE.Object3D[] = [];
  /** Pièces de carrosserie : matière d'origine, appartenance à la « peau » (seule visible en radiographie), et garniture ou tôle. */
  private readonly skins: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[]; skin: boolean; trim: boolean }[] = [];
  private readonly interior: THREE.Mesh[] = [];

  constructor(vehicle: Vehicle, materials: Materials, readonly config: CarConfig | null = null) {
    this.v = vehicle;
    this.m = materials;
    const made = !!config && config.body !== 'origine';
    this.see = new SeeThrough(vehicle.plan.reach);
    this.desk = stationOf(vehicle.plan.cab);
    this.glow = new Glow(config, vehicle);
    this.root.add(this.glow.tubes);
    this.cockpit = new Cockpit(materials, vehicle, this.desk, config, this.glow.strip);
    this.eye = this.cockpit.eye.clone();
    this.mirrors = new Mirrors(this.root, this.eye, (mesh, mat) => {
      const skin = this.skins.find((q) => q.mesh === mesh);
      if (skin) skin.mat = mat;
      if (mesh.material !== this.tech.bodyXray) mesh.material = mat;
    }, new THREE.Vector3(...vehicle.plan.at(0.12, 0.6, 0)));
    this.root.add(this.bodyGroup, this.cabinGroup, this.mechGroup, this.cockpit.group);
    this.mechGroup.add(this.drivelineGroup);
    if (!made) {
      this.buildBody();
      this.buildCabin();
    }
    this.tech = createTechMaterials(materials);
    this.focus = new Focus(this.tech.dim);
    this.mech = vehicle.spec.layout ? new ModularMechanics(vehicle, materials, this.tech, this.focus, this.drivelineGroup, this.desk, config?.tips) : new Mechanics(vehicle, materials, this.tech, this.focus, this.drivelineGroup);
    for (const o of this.mech.outer) this.root.add(o);
    this.deform = new Deformer(vehicle.crash, vehicle.plan);
    this.links = new Linkages(vehicle, materials, this.tech, this.focus, this.drivelineGroup, this.mech, this.desk);
    this.rooms = new WheelRooms(vehicle);
    this.bodyTech = new BodyTech(vehicle, this.tech, this.focus, this.drivelineGroup, this.root, this.deform, this.mech, this.rooms);
    if (vehicle.thermal) this.buildFuelTank();
    this.bay.name = 'baie';
    this.bay.visible = false;
    this.root.add(this.bay);
    this.buildCorners();
    this.focus.tag(this.cockpit.controls, ['direction']);
    const meshes = (g: THREE.Object3D): THREE.Mesh[] => {
      const out: THREE.Mesh[] = [];
      g.traverse((o) => (o as THREE.Mesh).isMesh && out.push(o as THREE.Mesh));
      return out;
    };
    for (const o of meshes(this.bodyGroup)) this.addSkin(o, true, false);
    for (const o of meshes(this.cockpit.trim)) this.addSkin(o, true, true);
    for (const o of meshes(this.cabinGroup)) this.addInterior(o);
    if (made) this.attachMade(config);
    if (config) {
      this.dressLamps(config);
      this.letter(config.letters);
    }
    this.applyBody();
  }

  // ------------------------------------------------------------------ carrosserie et habitacle
  private addSkin(o: THREE.Mesh, skin: boolean, trim: boolean): void {
    for (const mat of Array.isArray(o.material) ? o.material : [o.material]) this.see.clip(mat);
    this.skins.push({ mesh: o, mat: o.material, skin, trim });
    if (skin) this.see.addGhost(o, this.tech.bodyXray);
  }

  private addInterior(o: THREE.Mesh): void {
    for (const mat of Array.isArray(o.material) ? o.material : [o.material]) this.see.clip(mat);
    this.interior.push(o);
  }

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
    mesh(p.shell, m.paint, this.bodyGroup, true);
    mesh(p.inner, m.innerShell, this.bodyGroup);
    mesh(p.glass, m.glass, this.bodyGroup);
    mesh(p.wheelWells, m.wheelWell, this.bodyGroup);
    mesh(p.trim, m.trim.clone(), this.bodyGroup);
    mesh(p.lensFront, m.lensFront, this.bodyGroup);
    mesh(p.lampsFront, m.lampFront, this.bodyGroup);
    mesh(p.lampsRear, m.lampRear, this.bodyGroup);
    mesh(p.chrome, m.chrome.clone(), this.bodyGroup);
    mesh(p.carbon, m.carbon.clone(), this.bodyGroup, true);
    mesh(p.mirrors, m.paint, this.bodyGroup, true);
  }

  private buildCabin(): void {
    const { m } = this;
    const c = buildCabin();
    this.cabinStatic.push(mesh(c.floor, m.fabric, this.cabinGroup));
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
    const mirror = mesh(c.mirror, m.trim.clone(), this.cabinGroup);
    mirror.position.set(0.12, 0.6, -0.04);
    this.cabinStatic.push(mirror);
  }

  /** Ouvre ou ferme le capot (sans modèle 3D : la coupe avance jusqu'au tablier). */
  toggleHood(): void {
    if (this.panels) this.v.panel('capot').toggle();
    else this.see.target = this.see.target > 0 ? 0 : 0.42;
  }

  // ------------------------------------------------------------------ carburant
  private buildFuelTank(): void {
    const { m, v } = this;
    const spec = v.spec.fuel;
    const f = buildTank(v, portsOf(v).carburant ?? undefined, this.rooms);
    const FU: System[] = ['carburant'];
    const shell = this.focus.tag(mesh(f.shell, this.tech.caseGlass, this.drivelineGroup), FU);
    shell.position.set(spec.tank.cx, spec.tank.cy, spec.tank.cz);
    shell.renderOrder = 4;
    this.focus.tag(mesh(f.fittings, m.steel, this.drivelineGroup), FU);
    // goulot transparent, comme le réservoir : on voit l'essence y descendre pendant le plein
    this.focus.tag(mesh(f.neck, this.tech.caseGlass, this.drivelineGroup), FU).renderOrder = 4;
    this.filling = new Filling(v, f.path, this.tech.fuel, new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), this.drivelineGroup, this.focus);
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
    if (this.gen) mats.push(this.gen.coats.paint, this.gen.coats.roof, this.gen.coats.hood, this.gen.coats.shell, this.gen.coats.kit);
    if (this.modelRes) for (const mat of this.modelRes.materials) if (mat.name.endsWith('-paint')) mats.push(mat);
    for (const mat of mats) {
      const pm = mat as THREE.MeshPhysicalMaterial;
      if (!this.baseColors.has(mat)) this.baseColors.set(mat, pm.color.clone());
      pm.color.copy(this.baseColors.get(mat)!).lerp(new THREE.Color(0x0a0908), c * 0.88);
      const [rough, coat] = [(pm.userData.rough as number | undefined) ?? 0.34, (pm.userData.coat as number | undefined) ?? 1];
      pm.roughness = rough + c * (0.89 - rough);
      pm.clearcoat = coat * (1 - c * 0.9);
    }
    this.tint();
  }

  // ------------------------------------------------------------------ coins : suspension, freins, roues
  private buildCorners(): void {
    const { m, v } = this;
    const tread: Tread = this.config ? byId(TIRES, this.config.tires).tread : 'sport';
    const style: RimStyle = (this.config?.rims as RimStyle | undefined) ?? 'dix';
    // la gomme sculptée est lourde à fabriquer : elle ne l'est que le jour où on la regarde de près, jamais en qualité basse
    const once = (make: () => THREE.BufferGeometry): LazyShape => {
      let made: THREE.BufferGeometry | null = null;
      return Object.assign(() => (made ??= make()), { drop: () => made?.dispose() });
    };
    const tires = { front: once(() => buildTireGeometry(v.spec.front.tire, 576, 76, tread)), rear: once(() => buildTireGeometry(v.spec.rear.tire, 576, 76, tread)) };
    // vu de la route, un pneu n'a pas besoin de plus de points que la voiture entière : quatre pneus de 192 × 32 pesaient une fois et demie la caisse d'un mobile
    const [around, across] = ROUND[MESH.level];
    const plain = (t: typeof v.spec.front.tire): THREE.BufferGeometry => evenTire(buildTireGeometry(t, around, across, tread), around + 1, across + 1);
    const lite = { front: plain(v.spec.front.tire), rear: plain(v.spec.rear.tire) };
    const rimF = buildRimStyle(style, v.spec.front.tire.rimDiameter, v.spec.front.tire.rimWidth);
    const rimR = buildRimStyle(style, v.spec.rear.tire.rimDiameter, v.spec.rear.tire.rimWidth);
    this.dressWheels();
    const thick = (v.spec.diff.shaft ?? 0.027) / 0.027;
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

    v.corners.forEach((c, idx) => {
      const g = c.geom;
      const front = c.axle.steered;
      const cg = new THREE.Group();
      cg.position.set(c.x, 0, 0);
      cg.scale.z = c.side;
      this.mechGroup.add(cg);
      const lowerP = buildWishbone(g.lowerInner, g.lowerBall0, [0.16, 0.18]);
      const upperP = buildWishbone(g.upperInner, g.upperBall0, [0.13, 0.15], 0.012);
      // essieu avant : la chasse avance la rotule basse et recule la haute, la roue pivote autour de la droite qui les joint
      const link = front ? (idx === 0 ? v.steering.left : v.steering.right) : null;
      const upperRel: [number, number] = [g.upperBall0[0] - g.lowerBall0[0], g.upperBall0[1] - g.lowerBall0[1]];
      const hubRel: [number, number] = [g.wheel0[0] - g.lowerBall0[0], g.wheel0[1] - g.lowerBall0[1]];
      const kpAxis = link ? new THREE.Vector3(...link.axis) : new THREE.Vector3(0, upperRel[1], upperRel[0]).normalize();
      const xLow = link?.ballX ?? 0;
      const lowerArm = new THREE.Group();
      lowerArm.position.set(xLow, g.lowerInner[1], g.lowerInner[0]);
      mesh(lowerP.arm, m.arm, lowerArm, true);
      mesh(lowerP.rubber, m.rubber, lowerArm);
      mesh(lowerP.steel, m.steel, lowerArm);
      const upperArm = new THREE.Group();
      upperArm.position.set(xLow + (kpAxis.x / kpAxis.y) * upperRel[1], g.upperInner[1], g.upperInner[0]);
      mesh(upperP.arm, m.arm, upperArm, true);
      mesh(upperP.rubber, m.rubber, upperArm);
      mesh(upperP.steel, m.steel, upperArm);
      cg.add(lowerArm, upperArm);

      const upright = new THREE.Group();
      cg.add(upright);
      const kn = buildKnuckle(upperRel, hubRel, link ? new THREE.Vector3(...link.tie) : undefined);
      const steerPivot = new THREE.Group();
      upright.add(steerPivot);
      // fusée dessinée à l'aplomb du moyeu : on la décale pour que le pivot passe par la rotule basse
      const kb = mesh(kn.body, m.castIron, steerPivot, true);
      kb.position.x = -xLow;
      const kj = mesh(kn.joints, m.steel, steerPivot);
      kj.position.x = -xLow;

      const hub = new THREE.Group();
      hub.position.set(-xLow, hubRel[1], hubRel[0]);
      hub.rotation.set(c.axle.staticCamber, c.axle.toeIn, 0);
      steerPivot.add(hub);
      const br = idx < 2 ? brakeF : brakeR;
      const rimP = idx < 2 ? rimF : rimR;
      const jaw = this.focus.tag(mesh(br.caliperBody, this.caliperMat, hub, true), FR);
      this.calipers.push(jaw);
      const padIn = this.focus.tag(mesh(br.padIn, this.tech.pad, hub), FR);
      const padOut = this.focus.tag(mesh(br.padOut, this.tech.pad, hub), FR);
      const k = (idx < 2 ? v.spec.front : v.spec.rear).brake.discRadius / 0.165;
      const pistonsIn = this.focus.tag(mesh(pistonG, this.tech.brakePiston, hub), FR);
      const pistonsOut = this.focus.tag(mesh(pistonG, this.tech.brakePiston, hub), FR);
      pistonsIn.scale.set(k, k, 1);
      pistonsOut.scale.set(k, k, 1);
      padIn.position.z = DISC_FACE_IN;
      padOut.position.z = DISC_FACE_OUT;
      const bolts = this.focus.tag(mesh(br.caliperHardware, m.steel, hub), FR);
      const spin = new THREE.Group();
      hub.add(spin);
      const discMat = m.discs[idx];
      const plateau = this.focus.tag(mesh(br.disc, discMat, spin, true), FR);
      const nave = this.focus.tag(mesh(br.hub, m.steel, spin), c.axle.driven ? ['freins', 'transmission'] : FR);
      const wheel = new THREE.Group();
      spin.add(wheel);
      const barrel = mesh(rimP.barrel, this.barrelMat, wheel, true);
      const face = mesh(rimP.spokes, this.rimMat, wheel, true);
      const nuts = mesh(rimP.hardware, m.hardware, wheel);
      this.behind.push(kb, kj, pistonsIn, pistonsOut, bolts, nave);
      this.pads.push(padIn, padOut);
      this.across.push(jaw, plateau, barrel, nuts);
      const tireMat = (c.side < 0 ? m.tireL : m.tireR).clone();
      const shape = new TireShape(c.axle.tire, tireMat);
      shape.mesh = mesh(front ? lite.front : lite.rear, tireMat, wheel, true);
      this.round.push(barrel, face, shape.mesh);
      this.tireLod.push({ mesh: shape.mesh, fine: front ? tires.front : tires.rear, lite: front ? lite.front : lite.rear });

      const sp = mesh(spring, m.spring, cg, true);
      const db = mesh(dBody, m.damper, cg, true);
      const dr = mesh(dRod, m.steel, cg);
      const dt = mesh(dTop, m.steel, cg);
      const tieMat = this.tech.chain.clone();
      const tie = mesh(rodG, tieMat, cg, true);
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
        wheel,
        shape,
        spring: sp,
        damperBody: db,
        damperRod: dr,
        damperTop: dt,
        tieRod: tie,
        tieMat,
        tieEnd,
        tieInner,
        kpAxis,
        tiePoint: kn.tieRodPoint.clone().add(new THREE.Vector3(-xLow, 0, 0)),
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
        for (const q of [inner, outer]) q.scale.set(thick, 1, thick);
        shaft.scale.set(thick, 1, thick);
        cg.add(this.focus.tag(holder, ['transmission']));
        cv.shaft = { holder, shaft, inner, outer, bootIn, bootOut };
      }
      if (front) for (const o of [tie, tieEnd, tieInner, kb]) this.focus.tag(o, ['chassis', 'direction']);
      // tout sauf le porte-moyeu et sa roue : un groupe à part, qu'on n'affiche que si l'on peut le voir
      const guts = new THREE.Group();
      for (const o of [...cg.children]) if (o !== upright) guts.add(o);
      cg.add(guts);
      this.guts.push(guts);
      const main = new Set<THREE.Object3D>(wheel.children);
      upright.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.castShadow && !main.has(o)) this.minor.push(o as THREE.Mesh);
      });
      this.focus.tag(cg, CH); // tout le reste du coin : bras, fusée, ressort, amortisseur, jante, pneu
      this.corners.push(cv);
    });
    // vue de loin, l'ombre d'une roue est celle d'un cylindre plein ; du dehors comme du siège, on ne voit pas ce qui se cache derrière la jante
    for (const cv of this.corners) {
      const t = cv.c.axle.tire;
      const s = new THREE.Mesh(new THREE.CylinderGeometry(t.radius * 0.975, t.radius * 0.975, t.width * 0.9, 22).rotateX(Math.PI / 2), SHADE);
      s.castShadow = true;
      s.visible = false;
      cv.wheel.add(s);
      this.wheelShades.push(s);
    }
    // position de repos de la rotule de biellette (repère coin) pour fixer la longueur de la barre
    this.mechGroup.updateMatrixWorld(true);
    for (const cv of this.corners) {
      this.updateCorner(cv, true);
    }
  }

  private readonly calipers: THREE.Mesh[] = [];
  private caliperMat!: THREE.MeshStandardMaterial;
  private rimMat!: THREE.Material;
  private barrelMat!: THREE.Material;

  /** Couleurs de jantes et d'étriers choisies au garage ; celles d'origine sinon. */
  dressWheels(c: CarConfig | null = this.config): void {
    const { m } = this;
    if (!this.rimMat) {
      const custom = !!c;
      this.caliperMat = custom ? m.caliper.clone() : m.caliper;
      this.rimMat = custom ? (c.rims === 'monobloc' ? m.carbon.clone() : m.rim.clone()) : m.rim;
      this.barrelMat = custom ? (c.rims === 'monobloc' ? m.carbon.clone() : m.rimBarrel.clone()) : m.rimBarrel;
    }
    if (!c) return;
    const chrome = c.rimColor === 'chrome';
    const paint = (mat: THREE.Material, dark: number): void => {
      const q = mat as THREE.MeshStandardMaterial;
      if (c.rims === 'monobloc') return;
      // jante laquée : une couleur nette, sans la texture de métal brut de la jante d'origine
      q.map = q.normalMap = q.roughnessMap = q.metalnessMap = q.aoMap = null;
      q.color.set(chrome ? '#e3e6ea' : c.rimColor || '#c9ccd1').multiplyScalar(dark);
      const l = q.color.getHSL({ h: 0, s: 0, l: 0 }).l;
      q.metalness = chrome ? 1 : l > 0.75 || l < 0.03 ? 0.15 : 0.72;
      q.roughness = chrome ? 0.07 : 0.33;
    };
    paint(this.rimMat, 1);
    paint(this.barrelMat, 0.72);
    this.caliperMat.color.set(c.caliper);
  }

  /** Repeint la voiture sans la reconstruire : caisse, toit, cuir, vitres, jantes, étriers. */
  recolor(c: CarConfig): void {
    this.dressWheels(c);
    this.gen?.recolor(c, this.m);
    this.glow.config = c;
    this.dressLamps(c);
    this.letter(c.letters);
    this.cockpit.dress(c);
    this.paintModel(c);
    this.baseColors.clear();
    this.lastChar = -1;
  }

  /** Couleur des phares. */
  private dressLamps(c: CarConfig): void {
    if (c.beam === '#ffe9c6') this.lampTint.setRGB(1, 0.93, 0.78);
    else this.lampTint.set(c.beam);
  }
  /** Couleur des faisceaux sur la route. */
  get beamColor(): string {
    return this.config?.beam ?? '#ffe9c6';
  }

  /** Lettrage des pneus : une couronne de texte posée sur chaque flanc extérieur. */
  private readonly rings: THREE.Mesh[] = [];
  private ringMat: THREE.MeshStandardMaterial | null = null;
  private letter(color: string): void {
    if (!color) {
      for (const r of this.rings) r.visible = false;
      return;
    }
    this.ringMat ??= new THREE.MeshStandardMaterial({ map: letterTexture(), transparent: true, alphaTest: 0.35, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.ringMat.color.set(color);
    if (!this.rings.length)
      for (const cv of this.corners) {
        const t = cv.c.axle.tire;
        const r = (t.rimDiameter * 0.0254) / 2;
        const g = new THREE.RingGeometry(r + 0.22 * (t.radius - r), r + 0.86 * (t.radius - r), 72, 5);
        const p = g.getAttribute('position') as THREE.BufferAttribute;
        const uv = g.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) {
          const k = Math.hypot(p.getX(i), p.getY(i));
          const u = (k - r) / (t.radius - r);
          uv.setXY(i, 0.5 + (0.5 * p.getX(i)) / t.radius, 0.5 + (0.5 * p.getY(i)) / t.radius);
          // le flanc est bombé : la couronne en suit la courbe
          p.setZ(i, (t.width / 2) * (1.0 - 0.32 * (u - 0.56) ** 2) + 0.0018);
        }
        g.computeVertexNormals();
        const q = new THREE.Mesh(g, this.ringMat);
        q.receiveShadow = true;
        cv.wheel.add(q);
        this.focus.tag(q, ['chassis']);
        this.rings.push(q);
      }
    for (const r of this.rings) r.visible = true;
  }

  /** Peinture du modèle 3D d'origine : sa teinte de naissance, ou celle choisie au garage. */
  private readonly ownPaint: { mat: THREE.MeshPhysicalMaterial; born: THREE.MeshPhysicalMaterial }[] = [];
  private paintModel(c: CarConfig | null): void {
    const { reach } = this.v.plan;
    const centre = (id: PanelId): number => {
      const q = this.v.panel(id).spec;
      return q.hinge[0] + q.center[0];
    };
    for (const { mat, born } of this.ownPaint) {
      const free = !c || (c.paint === '' && c.motif === '' && c.finish === 'metal' && !c.number);
      if (free) {
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalness', 'roughness', 'clearcoat', 'clearcoatRoughness', 'iridescence', 'envMapIntensity', 'specularIntensity'] as const) (mat[k] as unknown) = born[k];
        mat.normalScale.copy(born.normalScale);
        mat.color.copy(born.color);
        mat.userData = {};
        mat.needsUpdate = true;
      } else dress(mat, c.paint || `#${born.color.getHexString()}`, c.finish, this.m);
      setMotif(mat, { motif: c?.motif ?? '', second: c?.second ?? '', size: c?.motifSize ?? 1, number: c?.number ?? '' }, { front: reach.front, rear: -reach.rear, half: reach.side, ground: this.v.plan.at(0, -0.31, 0)[1], belt: this.v.plan.at(0, 0.3, 0)[1], door: centre('porteG'), hood: centre('capot') });
    }
  }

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
    g.visible = ARROWS.on && this.focus.current === 'chassis' && len > 0.03;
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
    const link = c.axle.steered ? (cv.index === 0 ? this.v.steering.left : this.v.steering.right) : null;
    cv.upright.position.set(link?.ballX ?? 0, p.lowerBall[1], p.lowerBall[0]);
    cv.upright.rotation.x = -(p.uprightAngle - g.uprightAngle0);
    cv.steerPivot.quaternion.setFromAxisAngle(cv.kpAxis, (link ? link.phi : 0) + c.bent * c.side);
    cv.spin.rotation.z = -(c.spin - c.omega * lag); // interpolation entre deux pas physiques
    // bras, ressorts, arbres et flexibles : posés seulement quand on peut les voir
    const near = rest || this.lod === 1 || this.lod < 0;
    // rougeoiement : rouge sombre dès ~250 °C (lisibilité), orange vif vers 800 °C
    const heat = smoothstep(230, 800, c.temp);
    cv.discMat.emissive.setRGB(0.55 + 0.45 * heat, 0.02 + 0.42 * heat * heat, 0.0);
    cv.discMat.emissiveIntensity = heat * 2.4;
    if (!near) return;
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
    const top = tmpA.set(0, g.springTop[1] - 0.055, g.springTop[0]); // coupelle d'appui : sous le capot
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

    // biellette : rotule extérieure sur la fusée ; rotule intérieure au bout de la crémaillère (avant) ou sur la caisse (arrière)
    cv.cg.updateMatrixWorld(true);
    cv.steerPivot.updateWorldMatrix(true, false);
    const tie = cv.steerPivot.localToWorld(tmpA.copy(cv.tiePoint));
    cv.cg.worldToLocal(tie);
    const st = this.v.steering;
    const inner = tmpB;
    if (link) inner.set(link.inner[0], link.inner[1], link.inner[2] - c.side * st.rack);
    else {
      if (rest) cv.tieRest.copy(tie);
      const rackZ = 0.3;
      const L0 = Math.max(cv.tieRest.z - rackZ, 0.1);
      const dx = tie.x - cv.tieRest.x;
      const dy = tie.y - cv.tieRest.y;
      inner.set(cv.tieRest.x, cv.tieRest.y, tie.z - Math.sqrt(Math.max(L0 * L0 - dx * dx - dy * dy, 1e-4)));
    }
    cv.tieEnd.position.copy(tie);
    cv.tieInner.position.copy(inner);
    if (link && st.broken[cv.index]) tie.lerp(inner, 0.42).add(tmpC.set(0, -0.05, 0)); // arrachée : elle pend à la crémaillère
    place(cv.tieRod, inner, tie, true);
    if (link) {
      // effort dans la barre : rouge quand elle pousse, bleu quand elle tire (vue « direction »)
      const F = (cv.index === 0 ? -st.rodL : st.rodR) * 1;
      const on = this.focus.current === 'direction';
      cv.tieMat.emissive.setHex(F > 0 ? 0x1060ff : 0xff2a10);
      cv.tieMat.emissiveIntensity = on ? Math.min(Math.abs(F) / 1800, 1) * 0.9 : 0;
    }

    // demi-arbre (arrière) : du porte-satellites au moyeu, avec cardans et soufflets
    if (cv.shaft) {
      const j = this.mech.joint(cv.index);
      const D = tmpA.set(j.x - c.x, j.y, j.z * c.side);
      const H = tmpB.set(0, p.wheel[1], p.wheel[0] - 0.045);
      const dir = tmpC.subVectors(H, D);
      const len = dir.length();
      dir.multiplyScalar(1 / len);
      const s = cv.shaft;
      s.holder.position.copy(D);
      s.holder.quaternion.setFromUnitVectors(Y_AXIS, dir);
      s.shaft.scale.y = Math.max(len - 0.12, 0.05);
      s.shaft.position.y = 0.06;
      s.shaft.rotation.y = -this.mech.wheelAngle(cv.index); // même ralenti d'affichage que le pont
      s.inner.position.y = -0.02;
      s.outer.position.y = len - 0.07;
      s.bootIn.position.y = 0.03;
      s.bootOut.position.y = len - 0.17;
    }

    // flexible de frein : du point fixe sur la caisse à l'étrier, il suit le débattement et le braquage
    if (!rest && this.bare) {
      const start = this.mech.hoseStart[cv.index];
      const k = c.axle.brake.discRadius / 0.165;
      const endP = cv.hub.localToWorld(tmpA.set(-0.13 * k, 0.09 * k, -0.06));
      this.root.worldToLocal(endP);
      place(cv.hose, start, endP, true);
    }
  }

  // ------------------------------------------------------------------ mise à jour par image
  /** @param dt temps simulé depuis l'image précédente ; `rate` : ralenti (1 = temps réel) ; `lag` : retard de l'image sur le dernier pas physique (s). */
  night = false;
  update(pos: THREE.Vector3, quat: THREE.Quaternion, dt = 0, rate = 1, lag = 0): void {
    const { v } = this;
    this.root.position.copy(pos);
    this.root.quaternion.copy(quat);
    this.root.updateWorldMatrix(true, false);
    const real = dt / Math.max(rate, 1e-3);
    if (this.see.update(real, this.root)) this.applyBody();
    const bare = this.bared();
    if (this.live && this.drivelineGroup.parent !== this.mechGroup) this.mechGroup.add(this.drivelineGroup);
    this.expose(bare);
    // chaque organe à part : si l'un d'eux échoue, les autres et la voiture restent à l'écran, et le message dit lequel
    if (bare || this.live) {
      faults.run('mécanique : moteur et boîte', () => this.mech.update(dt, rate, this.slowParts));
      faults.run('mécanique : tringles et conduits', () => this.links.update());
      faults.run('mécanique : réservoir', () => this.updateFuelTank());
    } else faults.run('mécanique au repos', () => this.mech.idle(dt, rate));
    faults.run('plein', () => this.filling?.update(dt, bare || this.live));
    this.showBay(!bare && this.plain > 0 && this.away < 32 && (this.lifted() || this.holed()));
    faults.run('poste de conduite', () => this.cockpit.update(real, v, this.night, this.mech.shift));
    this.flaps?.update(real);
    faults.run('carrosserie', () => this.updateBody(dt));

    faults.run('roues et suspension', () => {
      this.updateCornersAll(lag);
      this.placeWheels();
    });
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
        lm.phare[i]?.emissive.copy(this.lampTint);
        if (lm.phare[i]) lm.phare[i].emissiveIntensity = (6 * beam.flux) / 1500;
        lm.cligno[i]?.emissive.setRGB(1, 0.42, 0.02);
        if (lm.cligno[i]) lm.cligno[i].emissiveIntensity = 5 * turn;
      }
    if (this.gen?.bar) {
      this.gen.bar.emissive.copy(this.lampTint);
      this.gen.bar.emissiveIntensity = 0.05 + (9 * (hs.beamL.flux + hs.beamR.flux)) / 3000;
    }
    this.m.lampRear.emissiveIntensity = braking ? 3 : 0.55;
    this.m.lampFront.emissiveIntensity = v.electrical.headlights && v.electrical.voltage > 9 ? 2.4 : 0.25;
    if (this.rest?.update(real || 0.016, !this.technical && !this.see.open && this.mode === 0)) this.rested();
  }

  /** Fenêtre « moteur en direct » ouverte : la mécanique travaille même si la caisse la cache. */
  live = false;
  /**
   * Hors de la vue mécanique, ce qui reste dessiné sous la tôle : 0 tout ce qu'un choc ou un capot découvre (ultra, et le garage dans toutes les
   * qualités) ; 1 la vraie mécanique capot ou coffre ouvert, le moteur simplifié derrière une tôle arrachée (haute) ; 2 ce moteur simplifié dans tous les
   * cas : moteur, batterie, boîte et câbles quittent la carte graphique (moyenne, basse, minimale, mobile). Sa taille suit la qualité (voir `bay.ts`).
   */
  plain: 0 | 1 | 2 = 0;
  /** Roues simplifiées même de près (basse, minimale, mobile) ; disques, étriers et plaquettes restent. */
  coarse = false;
  /** Pneus sans sculpture, même au garage (mobile) : la gomme entière pèse trop lourd pour un téléphone. */
  smooth = false;
  /** Finesse avec laquelle cette voiture a été fabriquée. */
  private readonly grade = MESH.level;
  /** Recul de la caméra à la dernière image (m), et trou dans la tôle assez grand pour voir dedans (relevé à chaque nouvelle déformation). */
  private away = 0;
  private torn = { version: -1, open: false };
  /**
   * La mécanique se voit-elle ? En vue technique, capot ou malle ouverts, ou quand un choc a ouvert la voiture. Fermée, une voiture ne montre pas ses
   * organes : ils ne sont alors ni dessinés, ni animés, ni même parcourus.
   */
  private bared(): boolean {
    if (this.technical || this.see.open || this.mode > 0 || (!this.modelRes && !this.gen)) return true;
    if (this.away > 32 || this.plain > 1) return false;
    return this.lifted() || (!this.plain && this.holed());
  }
  /** Capot ou coffre ouvert, ou arraché. */
  private lifted(): boolean {
    return this.v.panels.some((p) => (p.spec.id === 'capot' || p.spec.id === 'coffre') && (p.detached || p.angle > 0.04));
  }
  /** Un choc a ouvert la tôle, ou arraché un bouclier ou une roue. */
  private holed(): boolean {
    const { v, torn } = this;
    if (torn.version !== v.crash.version) {
      torn.version = v.crash.version;
      torn.open = Math.max(v.crash.regionCrush('avant'), v.crash.regionCrush('arrière'), v.crash.regionCrush('capot'), v.crash.regionCrush('coffre')) > 0.24;
    }
    return torn.open || v.bumpers.avant <= 0 || v.bumpers['arrière'] <= 0 || v.corners.some((c) => c.lost);
  }
  /** Un seul petit maillage à la place de la mécanique. Fabriqué dès la première image : un choc le froisse avec le reste, même capot fermé. */
  private showBay(on: boolean): void {
    this.bay.visible = on;
    if (!this.plain || this.bay.userData.built) return;
    this.bay.userData.built = true;
    this.bay.geometry.dispose();
    this.bay.geometry = buildBay(this.v, this.v.thermal ? this.mech.ports.block : null, this.grade > 2 ? 2 : this.grade > 1 ? 1 : 0);
    this.deform.add(this.bay.geometry, 0.55 * FOLD[this.grade]);
  }
  private bare = true;
  /** La carte graphique garde en ce moment les formes de la mécanique. */
  private loaded = false;
  private expose(on: boolean): void {
    this.drivelineGroup.visible = on;
    if (on !== this.bare) {
      this.bare = on;
      // sortie de la voiture, la mécanique ne coûte plus rien : ses centaines de pièces ne sont plus visitées à chaque image
      if (on) this.mechGroup.add(this.drivelineGroup);
      else if (!this.live) this.drivelineGroup.removeFromParent();
    }
    if (on || this.live) this.loaded = true;
    else if (this.loaded && this.plain > 1) {
      // elle ne reviendra qu'en vue mécanique : la carte graphique récupère la place de ses formes, et les relira ce jour-là
      this.loaded = false;
      this.drivelineGroup.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
  }

  /** Tôle, portières, faisceau et lampes ; la mécanique apparaît dès qu'un panneau s'ouvre. */
  private updateBody(dt: number): void {
    const { v } = this;
    this.panels?.update();
    if (!this.panels) this.deform.update();
    faults.run('mécanique : faisceau électrique', () => this.bodyTech.update(dt, this.see.open || this.mode > 0 ? (this.focus.current ?? 'ensemble') : null));
    if (!this.modelRes && !this.gen) return;
    for (const s of this.skins) if (s.mesh.userData.gone !== undefined) s.mesh.visible = !!s.mesh.userData.base && !s.mesh.userData.gone;
    const w = this.panels!.windshield;
    const g = this.see.clip(this.panels!.windshieldMaterial);
    const skin = this.skins.find((s) => s.mesh === w);
    if (w && skin && skin.mat !== g) {
      skin.mat = g;
      if (!this.see.full) w.material = g;
    }
  }

  private updateCornersAll(lag: number): void {
    this.mechGroup.updateWorldMatrix(true, false);
    for (const cv of this.corners) this.updateCorner(cv, false, lag);
  }

  /** Roue arrachée : elle suit son propre corps physique ; remontée, elle retrouve son moyeu. */
  private placeWheels(): void {
    for (const cv of this.corners) {
      const away = cv.wheel.parent === this.looseWheels;
      if (cv.c.lost) {
        const l = this.v.loose.find((q) => q.id === `roue${cv.index}`);
        if (!away) this.looseWheels.add(cv.wheel);
        cv.wheel.visible = !!l;
        if (!l) continue;
        const t = l.body.translation();
        const r = l.body.rotation();
        cv.wheel.position.set(t.x, t.y, t.z);
        cv.wheel.quaternion.set(r.x, r.y, r.z, r.w);
        cv.wheel.scale.set(1, 1, cv.c.side);
      } else if (away) {
        cv.spin.add(cv.wheel);
        cv.wheel.visible = true;
        cv.wheel.position.set(0, 0, 0);
        cv.wheel.quaternion.identity();
        cv.wheel.scale.set(1, 1, 1);
      }
      cv.wheel.updateWorldMatrix(true, true);
      cv.shape.update(cv.c, this.v.tires[cv.index], cv.wheel);
    }
  }

  /** Rattache une pièce ajoutée à la carrosserie : elle suit la coupe « voir à travers » et s'estompe hors de ses systèmes en vue technique. */
  adopt(mesh: THREE.Mesh, systems: System[]): void {
    mesh.material = this.see.clip((mesh.material as THREE.Material).clone());
    this.focus.tag(mesh, systems);
  }

  /** Vitres et essuie-glaces du modèle, pour la pluie. `null` sans modèle 3D. */
  get glazing(): { windshield: THREE.Mesh; windows: THREE.Mesh[]; wipers: THREE.Mesh[] } | null {
    const p = this.panels;
    if (!p?.windshield) return null;
    const named = (m: THREE.Mesh, re: RegExp): boolean => (Array.isArray(m.material) ? m.material : [m.material]).some((q) => re.test(q.name));
    const glass = this.gen?.coats.glass ?? this.m.glass;
    return { windshield: p.windshield, windows: p.meshes.filter((m) => m !== p.windshield && m.material === glass), wipers: p.meshes.filter((m) => named(m, /wiper/i)) };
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
    // l'habitacle du modèle garde ses sièges et ses garnitures ; planche de bord, volant et commandes sont ceux du poste de conduite
    if (res.hasInterior) this.cabinStatic.forEach((o) => (o.visible = false));
    if (res.steering) res.steering.node.visible = false;
    this.bodyGroup.visible = false;
    // la caisse du modèle est découpée en panneaux mobiles et déformables
    this.panels = new BodyPanels(res, this.v, this.deform, this.m.glass, this.root, new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.8, side: THREE.BackSide }), innerTurn(this.eye.clone().sub(new THREE.Vector3(this.v.plan.cab.dx, 0, 0))));
    const outside = new Set(this.panels.exterior);
    for (const mm of outside) {
      const names = (Array.isArray(mm.material) ? mm.material : [mm.material]).map((x) => x.name).join('/');
      this.addSkin(mm, /paint|glass|mirror_case|lens|carbon/i.test(names) || mm.material === this.m.glass, false);
    }
    for (const mm of this.panels.meshes) if (!outside.has(mm)) this.addInterior(mm);
    for (const mat of res.materials) if (/^(LED_Red|Lens_Red)$/i.test(mat.name)) {
      const std = mat as THREE.MeshStandardMaterial;
      std.emissive?.setHex(0xff1a10);
      this.brakeLamps.push(std);
    }
    for (const mat of res.materials) if (mat.name.endsWith('-paint')) this.ownPaint.push({ mat: mat as THREE.MeshPhysicalMaterial, born: (mat as THREE.MeshPhysicalMaterial).clone() });
    this.paintModel(this.config);
    const coats = new Set<THREE.Material>();
    for (const mm of this.panels.meshes) for (const q of Array.isArray(mm.material) ? mm.material : [mm.material]) if ((q as THREE.MeshPhysicalMaterial).clearcoat > 0.5) coats.add(q);
    coats.forEach(wetPaint);
    this.fitFlaps();
    this.buildMirrors();
    this.settle();
    this.applyBody();
  }

  /** Carrosserie et habitacle fabriqués d'après la configuration : mêmes panneaux mobiles, même tôle déformable que le modèle d'origine. */
  private attachMade(config: CarConfig): void {
    const g = (this.gen = new GenBody(config, this.v, this.deform, this.m, this.glow.inside ? this.glow.strip : null));
    this.panels = g;
    this.root.add(g.root);
    for (const q of g.exterior) {
      const n = (q.material as THREE.Material).name;
      this.addSkin(q, /paint|vitre|pare-brise|lens|led|chrome|carbon|nid|maille/i.test(n), false);
    }
    for (const q of g.inside) this.addInterior(q);
    this.brakeLamps.push(...g.brakeLamps);
    [g.coats.paint, g.coats.roof, g.coats.hood, g.coats.shell, g.coats.kit].forEach(wetPaint);
    this.fitFlaps();
    this.buildMirrors();
    this.settle();
  }

  /** Pose les trappes sur la tôle terminée. */
  private fitFlaps(): void {
    const f = (this.flaps = new Flaps(portsOf(this.v), this.deform, this.panels!.exterior, this.gen?.coats.paint ?? this.m.paint));
    this.root.add(f.group);
    for (const q of f.skins) this.addSkin(q, false, true);
  }

  /** Glaces du modèle (une par portière) et glace centrale posée sur sa coque. */
  private buildMirrors(): void {
    const V = THREE.Vector3;
    for (const mesh of this.panels!.meshes) {
      const name = (mesh.material as THREE.Material).name;
      if (/^mirror$/i.test(name)) {
        const c = new THREE.Box3().setFromBufferAttribute(mesh.geometry.getAttribute('position') as THREE.BufferAttribute).getCenter(new V());
        this.see.clip(this.mirrors.add(mesh, c, new V(-1, -0.05, c.z < 0 ? -0.1 : 0.13), 1.3, 0.9));
      }
    }
    if (this.v.plan.open && !this.panels!.windshield) return;
    const glass = innerGlass(this.eye, new THREE.Vector3(...this.v.plan.at(0.0005, 0.7255, 0)));
    const g = new THREE.Mesh(glass.geometry, this.m.chrome.clone());
    g.name = 'rétroviseur';
    this.root.add(g);
    this.addInterior(g);
    this.see.clip(this.mirrors.add(g, glass.center, glass.aim, Infinity, 0.86));
  }

  setBodyMode(mode: BodyMode): void {
    this.mode = mode;
    this.applyBody();
  }

  /** Entre dans la vue technique ou en sort : la même coupe s'ouvre en grand ou revient à son réglage. */
  setTechnical(on: boolean, see: number): void {
    this.technical = on;
    if (on && this.rest?.on) {
      this.rest.split();
      this.rested();
    }
    this.see.target = on ? 1 : see;
    if (on) this.mode = 0;
    else this.focus.apply(null);
    this.applyBody();
  }

  /** Répartit les pièces entre matière réelle, radiographie et invisible, selon la coupe et le mode. */
  private applyBody(): void {
    const { full, open } = this.see;
    const model = this.modelRes ?? this.gen;
    this.calipers.forEach((c) => this.focus.setMaterial(c, this.technical ? this.tech.caliperGlass : this.caliperMat));
    for (const s of this.skins) {
      const shown = s.trim ? this.mode < 2 : this.mode < 1;
      s.mesh.material = full ? this.tech.bodyXray : s.mat;
      s.mesh.visible = s.mesh.userData.base = shown && (!full || s.skin);
      s.mesh.castShadow = !full && !s.trim;
      s.mesh.renderOrder = full ? 6 : 0;
    }
    for (const o of this.interior) o.visible = !full && this.mode < 2 && !(model && this.cabinStatic.includes(o));
    this.cockpit.controls.visible = this.mode < 2;
    if (this.flaps) this.flaps.group.visible = !full && this.mode < 1;
    this.see.showGhosts(open && !full);
    this.expose(this.bared());
    // caisse fondue : ses pièces d'origine ne refont pas d'ombre
    if (this.rest?.on) {
      this.rest.hold();
      this.rested();
    }
  }

  /** Pièces de roue cachées par la jante ; celles qu'on ne voit pas du siège ; celles qui font l'ombre de près ; et le cylindre qui la fait de loin. */
  private readonly behind: THREE.Mesh[] = [];
  /** Plaquettes de frein : visibles à travers la jante dès qu'on s'approche, en qualité basse aussi. */
  private readonly pads: THREE.Mesh[] = [];
  private readonly across: THREE.Mesh[] = [];
  private readonly round: THREE.Mesh[] = [];
  private readonly wheelShades: THREE.Mesh[] = [];
  /** Caisse au repos, fondue en quelques maillages. */
  private rest: Rest | null = null;
  /** Pièces du poste de conduite qui font de l'ombre : caisse fermée, elles sont déjà dans la sienne. */
  private deskCast: THREE.Mesh[] = [];

  /** Pendant le dessin de la carte d'ombre, la caisse fondue et les roues lointaines sont remplacées par des formes simples. */
  shade(on: boolean): void {
    if (this.rest?.on) for (const o of this.rest.shades) o.visible = on;
    if (this.lod !== 1) for (const o of this.wheelShades) o.visible = on;
  }

  /** Fond la caisse, une fois toutes ses pièces posées. */
  private settle(): void {
    const all = new Set([...this.panels!.meshes, ...this.panels!.exterior, ...(this.flaps?.skins ?? [])]);
    this.glow.tubes.traverse((o) => (o as THREE.Mesh).isMesh && all.add(o as THREE.Mesh));
    // les glaces changent de matière en entrant dans l'habitacle : elles restent à part
    this.rest = new Rest(this.root, [...all].filter((q) => !this.mirrors.owns(q)));
    this.cockpit.group.traverse((o) => {
      const q = o as THREE.Mesh;
      if (!q.isMesh || !q.castShadow) return;
      q.userData.cast ??= true;
      this.deskCast.push(q);
    });
  }
  private rested(): void {
    const on = !!this.rest?.on;
    for (const q of this.deskCast) q.castShadow = !on;
  }

  private readonly tireLod: { mesh: THREE.Mesh; fine: LazyShape; lite: THREE.BufferGeometry }[] = [];
  /** Petites pièces des roues qui font de l'ombre, vues de près seulement. */
  private readonly minor: THREE.Mesh[] = [];
  /** Bras, ressorts, amortisseurs, arbres de roue : cachés par la caisse fermée. */
  private readonly guts: THREE.Group[] = [];
  private lod = -1;
  /** Pneus montrés avec toute leur sculpture ; plaquettes montrées. */
  private sharp = false;
  private padded = false;
  private inside = false;
  /** Qualité basse : l'habitacle ne garde que le volant, les compteurs et l'écran. */
  trimmed = false;

  /** Toutes les matières de cette voiture, par famille : c'est là que les packs de textures travaillent. */
  get stuff(): Stuff {
    const [body, cabin, works] = [new Set<THREE.Material>(), new Set<THREE.Material>(), new Set<THREE.Material>()];
    const put = (to: Set<THREE.Material>, m: THREE.Material | THREE.Material[] | undefined, unless?: Set<THREE.Material>): void => {
      for (const q of m ? (Array.isArray(m) ? m : [m]) : []) if (!unless?.has(q)) to.add(q);
    };
    const all = (to: Set<THREE.Material>, o: THREE.Object3D, unless?: Set<THREE.Material>): void => o.traverse((k) => put(to, (k as THREE.Mesh).material, unless));
    for (const o of this.interior) put(cabin, o.material);
    all(cabin, this.cockpit.group);
    all(cabin, this.cabinGroup);
    // ce que l'on voit du dehors : tôles, vitres, feux, pneus, jantes et disques
    for (const s of this.skins) if (!s.trim) put(body, s.mat);
    for (const c of this.corners) all(body, c.wheel);
    for (const o of this.root.children) if (o !== this.cockpit.group && o !== this.cabinGroup && o !== this.mechGroup) all(body, o, cabin);
    all(works, this.mechGroup);
    all(works, this.drivelineGroup);
    for (const o of this.mech.outer) all(works, o);
    for (const q of Object.values(this.tech)) put(works, q as THREE.Material);
    return { roots: [this.root, this.looseWheels], body, cabin, works };
  }

  /**
   * Qualités basses, vu du siège : un pare-brise propre couvre tout l'écran, et la carte graphique le calcule en entier pour une teinte à peine visible.
   * Tant qu'il est intact, les vitres ne sont plus dessinées depuis l'habitacle.
   */
  private airy: THREE.Mesh[] | null = null;
  private openGlass(): void {
    const on = this.inside && this.trimmed && !this.technical && this.v.windshieldOk;
    if (on === !!this.airy) return;
    if (on) {
      const g = this.glazing;
      this.airy = g ? [g.windshield, ...g.windows] : [];
      for (const q of this.airy) q.layers.mask = 0;
    } else {
      for (const q of this.airy!) q.layers.mask = 1;
      this.airy = null;
    }
  }

  /** Vitres qui s'assombrissent à la demande : teinte du moment (0 claire à 1 noire) ; `null` : celles de la fiche de la voiture. */
  set dimmed(s: number | null) {
    if (s === this.dim) return;
    this.dim = s;
    this.tint();
  }
  private dim: number | null = null;

  /** Vitres : fumées vues du dehors, presque claires vues du siège, noircies par un incendie. */
  private tint(): void {
    const g = this.gen?.coats.glass;
    // assombries à la demande, elles se voient aussi du siège
    const seat = this.dim === null ? 0.3 : 0.25 + 0.45 * this.dim;
    if (g) g.opacity = Math.min((this.dim ?? (g.userData.tint as number | undefined) ?? 0.4) * (this.inside ? seat : 1) + Math.max(this.lastChar, 0) * 0.4 * (this.inside ? 0.3 : 1), 0.97);
    else this.m.glass.opacity = (0.38 + Math.max(this.lastChar, 0) * 0.4) * (this.inside ? 0.3 : 1);
  }

  /**
   * Niveau de détail d'après le recul de la caméra. Rien ne change au calcul : on évite seulement de dessiner ce que la caisse fermée cache,
   * et la sculpture des pneus que l'œil ne distingue plus.
   */
  setDetail(distance: number, inside: boolean): void {
    this.away = distance;
    if (inside !== this.inside) {
      this.inside = inside;
      this.tint();
    }
    const bare = this.technical || this.see.open || this.mode > 0;
    const hurt = this.bare && distance < 14;
    const far = this.lod === 0 || this.lod === 2 ? 3.4 : 3.9; // petite hystérésis
    const n = bare ? 1 : inside ? 2 : this.coarse || (distance > far && !hurt) ? 0 : 1;
    // qualité basse : du siège, le poste garde ses compteurs, son écran et son volant ; pédales, leviers et boutons ne sont plus dessinés
    const near = inside || distance < 1.6;
    const seat = near && !bare;
    this.cockpit.fine.visible = (n > 0 || seat) && !(this.trimmed && seat);
    this.cockpit.dash.visible = n > 0 || seat;
    this.cockpit.close = near;
    this.openGlass();
    const sharp = n === 1 && !this.coarse && !this.smooth;
    const padded = n === 1 || (n === 0 && distance < 4);
    if (n === this.lod && sharp === this.sharp && padded === this.padded) return;
    this.lod = n;
    this.sharp = sharp;
    this.padded = padded;
    // de loin, l'ombre d'une roue est celle de son pneu et de sa jante : inutile d'y ajouter disque, étrier et fusée
    for (const m of this.minor) m.castShadow = n === 1;
    for (const m of this.round) m.castShadow = n === 1;
    for (const m of this.behind) m.visible = n === 1;
    for (const m of this.pads) m.visible = padded;
    for (const m of this.across) m.visible = n !== 2;
    for (const t of this.tireLod) t.mesh.geometry = sharp ? t.fine() : t.lite;
    for (const g of this.guts) g.visible = n === 1;
  }

  /** Fabrique d'avance ce qui ne se voit que de près : la sculpture des pneus, sinon faite la première fois que la caméra s'approche. */
  ready(): void {
    if (!this.coarse && !this.smooth) for (const t of this.tireLod) t.fine();
  }

  /** Isole un système (vue technique) ; `null` : toutes les pièces en matière réelle. */
  setFocus(sys: System | null, also: System | null = null): void {
    // en gros plan, les pièces estompées et la carrosserie s'effacent davantage
    const close = sys !== null && sys !== 'ensemble' && sys !== 'chaine';
    this.tech.dim.uniforms.uE.value = close ? 0.075 : 0.13;
    this.tech.dim.uniforms.uB.value = close ? 0.0015 : 0.004;
    this.tech.bodyXray.uniforms.uE.value = sys === 'moteur' || sys === 'transmission' ? 0.12 : close ? 0.26 : 0.42;
    this.focus.apply(sys, also);
  }

  get bodyMode(): BodyMode {
    return this.mode;
  }

  /** Points et triangles de la carrosserie, habitacle compris, et part de la seule tôle peinte : chaque point est recalculé quand elle se froisse. */
  get mesh(): { points: number; triangles: number; paint: number } {
    const n = { points: 0, triangles: 0, paint: 0 };
    for (const q of this.panels?.meshes ?? []) {
      const g = q.geometry;
      const k = g.getAttribute('position').count;
      n.points += k;
      n.triangles += (g.index ? g.index.count : k) / 3;
      if ((Array.isArray(q.material) ? q.material : [q.material]).some((m) => m.name.endsWith('-paint'))) n.paint += k;
    }
    return n;
  }

  /** Libère la mémoire de la carte graphique : la voiture va être remplacée. Les matières communes à toutes les voitures restent. */
  dispose(): void {
    const shared = new Set<unknown>(Object.values(this.m).flat());
    const mats = new Set<THREE.Material>();
    const drop = (o: THREE.Object3D): void => {
      const q = o as THREE.Mesh;
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      if (!q.geometry) return;
      q.geometry.dispose();
      for (const x of Array.isArray(q.material) ? q.material : [q.material]) if (x && !shared.has(x)) mats.add(x);
      if (q.userData.mat && !shared.has(q.userData.mat)) mats.add(q.userData.mat as THREE.Material);
    };
    if (!this.drivelineGroup.parent) this.mechGroup.add(this.drivelineGroup);
    this.rest?.dispose();
    this.root.traverse(drop);
    this.looseWheels.traverse(drop);
    for (const t of this.tireLod) {
      t.fine.drop();
      t.lite.dispose();
    }
    for (const x of Object.values(this.tech)) if (!shared.has(x)) mats.add(x as THREE.Material);
    mats.forEach((x) => x.dispose());
    this.gen?.dispose();
    this.glow.dispose();
    this.root.removeFromParent();
    this.looseWheels.removeFromParent();
  }
}

let letters: THREE.CanvasTexture | null = null;
/** « DRIFTLAB » écrit deux fois en couronne, comme sur les pneus de course. */
function letterTexture(): THREE.CanvasTexture {
  if (letters) return letters;
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.translate(S / 2, S / 2);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'italic 900 62px "Arial Black", "Roboto Condensed", Arial, sans-serif';
  const word = 'DRIFTLAB';
  for (const half of [0, Math.PI])
    [...word].forEach((ch, i) => {
      g.save();
      g.rotate(half + (i - (word.length - 1) / 2) * 0.135);
      g.fillText(ch, 0, -S * 0.42);
      g.restore();
    });
  for (const a of [Math.PI / 2, -Math.PI / 2]) {
    g.beginPath();
    g.lineWidth = 9;
    g.strokeStyle = '#fff';
    g.arc(0, 0, S * 0.42, a - 0.42 - Math.PI / 2 + Math.PI / 2, a + 0.42);
    g.stroke();
  }
  letters = new THREE.CanvasTexture(c);
  letters.colorSpace = THREE.SRGBColorSpace;
  letters.anisotropy = 8;
  return letters;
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

