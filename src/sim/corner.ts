import { Quaternion, Vector3 } from 'three';
import type { AxleSpec, SusHardpoints } from '../vehicles/types';
import { GRAVITY, TAU, clamp, wrap } from './math';
import { SuspensionGeometry, makePose } from './suspensionGeometry';
import { pneumaticTrail } from './steering';
import { HARD, SURFACES, wetGrip, type Surface } from './surfaces';
import { relaxationFactor, tireForces } from './tire';
import type { TireState } from './tireState';

export interface ChassisState {
  pos: Vector3;
  quat: Quaternion;
  vel: Vector3;
  angVel: Vector3;
  up: Vector3;
  fwd: Vector3;
  right: Vector3;
}

export interface RayHit {
  distance: number;
  normal: Vector3;
  surface?: Surface;
  /** Hauteur d'eau (mm). */
  water?: number;
}
export type RayCaster = (origin: Vector3, dir: Vector3, maxLen: number) => RayHit | null;

export interface Accumulator {
  force: Vector3;
  torque: Vector3;
}

export interface CornerConfig {
  id: 'FL' | 'FR' | 'RL' | 'RR';
  x: number; // position longitudinale de l'essieu dans le repère châssis (m)
  side: -1 | 1; // -1 = gauche, +1 = droite (axe Z du châssis vers la droite)
  axle: AxleSpec;
  sus: SusHardpoints;
  staticLoad: number; // charge statique portée par le ressort (N)
  cgHeight: number;
}

/** Force d'amortisseur à deux pentes (le fort débit de piston est plus mou). v = vitesse de compression. */
export function damperForce(v: number, cBump: number, cReb: number, knee = 0.12): number {
  const c = v >= 0 ? cBump : cReb;
  const a = Math.abs(v);
  const f = a < knee ? c * a : c * knee + 0.35 * c * (a - knee);
  return v >= 0 ? f : -f;
}

// vecteurs temporaires partagés (évite les allocations dans la boucle à 240 Hz)
const rel = new Vector3();
const vC = new Vector3();
const vHub = new Vector3();
const head = new Vector3();
const rightW = new Vector3();
const origin = new Vector3();
const down = new Vector3();
const df = new Vector3();
const dl = new Vector3();
const nrm = new Vector3(0, 1, 0);
const ftire = new Vector3();
const fp = new Vector3();
const tq = new Vector3();
const patch = new Vector3();

const tmp = new Vector3();
const planeN = new Vector3();
const planeP = new Vector3();
const kept: RayHit = { distance: 0, normal: new Vector3(), surface: 'asphalte' };
/** Copie d'un impact (le lanceur de rayon réutilise le sien). */
const keep = (h: RayHit): void => {
  kept.distance = h.distance;
  kept.normal.copy(h.normal);
  kept.surface = h.surface;
  kept.water = h.water;
};
/** Rayons supplémentaires de part et d'autre du moyeu, en fraction du rayon. */
const ENVELOPE = [0.4, -0.4, 0.7, -0.7, 0.88, -0.88];

const WREG = 0.5; // rad/s : zone de régularisation du frottement sec (frein, roulement)

export class Corner {
  readonly cfg: CornerConfig;
  readonly axle: AxleSpec;
  readonly geom: SuspensionGeometry;
  readonly side: number;
  readonly x: number;
  readonly springRate: number; // N/m au niveau du ressort
  readonly cBump: number;
  readonly cReb: number;
  /** Fermeté des amortisseurs pilotés (1 : normale). */
  firm = 1;
  readonly preload: number;
  readonly L0: number;

  // état
  z = 0;
  vu = 0; // vitesse absolue de la masse non suspendue le long de l'axe haut du châssis
  omega = 0;
  spin = 0;
  steer = 0;
  /** Biellette tordue par un choc : la roue reste de travers (rad, + = vers la gauche). */
  bent = 0;
  kf = 0;
  sf = 0;
  /** État du pneu (pression, carcasse) : fixe la raideur, le rayon et la souplesse. Absent : pneu neuf idéal. */
  air: TireState | null = null;
  /** Roue arrachée : ce coin ne touche plus la route. */
  lost = false;
  /** Chasse (tan) et déport au sol (m) du pivot de direction. */
  casterTan = 0;
  scrubRadius = 0;
  /** Moment du pneu autour du pivot (N·m, + = vers la gauche), frottement de pivotement sur place, demi-longueur de contact (m), écrasement (m). */
  kingpin = 0;
  scrub = 0;
  patch = 0.07;
  deflection = 0;
  /** Effort porté directement par la jante (N) : au-delà de 30 kN elle pince la carcasse. */
  rimForce = 0;
  surface: Surface = 'asphalte';
  /** Eau sous le pneu (mm), et part de la charge qu'elle porte : proche de 1, la roue flotte (aquaplanage). */
  water = 0;
  float = 0;
  private wasIn = false;
  /** Facteur d'adhérence (pneu brûlé < 1). */
  gripScale = 1;
  /** Température du disque (°C), mise à jour par le système de freinage. */
  temp = 20;
  /** Couple de freinage maximal disponible (N·m), fourni par le système de freinage. */
  brakeCmd = 0;
  readonly pose = makePose();

  // sorties
  inContact = false;
  fn = 0;
  fx = 0;
  fy = 0;
  sigma = 0;
  slipRatio = 0;
  slipAngle = 0;
  reff: number;
  resist0 = 0;
  kImpl = 0;
  brakeSigned = 0;
  /** Vitesse de glissement de la gomme sur le sol (m/s) et puissance de frottement (W) : chauffe le pneu, dépose la gomme. */
  slipSpeed = 0;
  slipPower = 0;
  readonly hub = new Vector3();
  readonly axleDir = new Vector3(0, 0, -1);
  readonly contact = new Vector3();
  readonly groundNormal = new Vector3(0, 1, 0);
  /** Direction de la poussée au contact : la verticale du sol, ou de l'arête d'une bordure vers le moyeu. */
  readonly normal = new Vector3(0, 1, 0);

  constructor(cfg: CornerConfig) {
    this.cfg = cfg;
    this.axle = cfg.axle;
    this.side = cfg.side;
    this.x = cfg.x;
    const t = cfg.axle.tire;
    this.reff = t.radius;
    const wheelCenter: [number, number] = [cfg.axle.trackHalf, -cfg.cgHeight + t.radius];
    this.geom = new SuspensionGeometry(cfg.sus, wheelCenter);
    const p0 = this.geom.poseAt(0, makePose());
    const mr0 = p0.motionRatio;
    this.L0 = p0.springLen;
    this.springRate = cfg.axle.wheelRate / (mr0 * mr0);
    this.cBump = cfg.axle.damperBump / (mr0 * mr0);
    this.cReb = cfg.axle.damperRebound / (mr0 * mr0);
    this.preload = cfg.staticLoad / mr0;
    this.geom.poseAt(0, this.pose);
  }

  /** Force verticale du ressort/amortisseur sur la roue à débattement z (vitesse nulle, barre anti-roulis neutre), sans changer l'état. */
  staticWheelForce(z: number): number {
    const saveZ = this.z;
    const savePose = this.geom.poseAt(z, makePose());
    this.z = z;
    Object.assign(this.pose, { motionRatio: savePose.motionRatio, springLen: savePose.springLen });
    const f = this.suspensionForce(0, z);
    this.z = saveZ;
    this.geom.poseAt(saveZ, this.pose);
    return f;
  }

  private suspensionForce(zdot: number, zOther: number): number {
    const pose = this.pose;
    const ax = this.axle;
    const mr = pose.motionRatio;
    const fs = this.preload + this.springRate * (this.L0 - pose.springLen);
    const fd = damperForce(mr * zdot, this.cBump * this.firm, this.cReb * this.firm);
    let f = (fs + fd) * mr;
    const z = this.z;
    if (z > ax.bumpTravel) {
      const d = z - ax.bumpTravel;
      f += 160000 * d + 2.2e7 * d * d * d + 3500 * Math.max(0, zdot);
    }
    if (z < -ax.droopTravel) {
      const d = -ax.droopTravel - z;
      f -= 160000 * d + 2.2e7 * d * d * d + 3500 * Math.max(0, -zdot);
    }
    f += ax.antiRoll * (z - zOther);
    return f;
  }

  /**
   * Un pas : lancer de rayon, contact pneu, forces de glissement, dynamique verticale de la masse non suspendue,
   * forces transmises au châssis. La vitesse de rotation de la roue est ensuite mise à jour par la chaîne cinématique.
   */
  update(dt: number, ch: ChassisState, cast: RayCaster, zOther: number, acc: Accumulator, surface = 1): void {
    const ax = this.axle;
    const t = ax.tire;
    if (this.lost) return this.hang(ch);
    const air = this.air;
    const R0 = air ? air.radius : t.radius;
    const pose = this.geom.poseAt(this.z, this.pose);
    this.z = pose.z;

    rel.set(this.x, pose.wheel[1], this.side * pose.wheel[0]).applyQuaternion(ch.quat);
    this.hub.copy(ch.pos).add(rel);
    vC.crossVectors(ch.angVel, rel).add(ch.vel);
    const vcu = vC.dot(ch.up);
    vHub.copy(vC).addScaledVector(ch.up, this.vu - vcu);

    const delta = this.steer + this.bent + ax.toeIn * this.side;
    head.copy(ch.fwd).applyAxisAngle(ch.up, delta);
    rightW.copy(ch.right).applyAxisAngle(ch.up, delta);
    this.axleDir.copy(rightW).negate();

    const lead = R0 + 0.12;
    origin.copy(this.hub).addScaledVector(ch.up, lead);
    down.copy(ch.up).negate();
    let hit = cast(origin, down, lead + R0);
    // enveloppement : la bande de roulement touche une bordure avant que le moyeu soit au-dessus. Le rayon le plus enfoncé donne le contact
    let climb = 0;
    let best = hit && hit.normal.dot(ch.up) > 0.3 ? R0 - (hit.distance - lead) : 0;
    if (best > 0.6 * R0 && !this.wasIn) best = 0;
    const base = best;
    const under = !!hit;
    if (hit) {
      keep(hit);
      planeN.copy(hit.normal);
      planeP.copy(origin).addScaledVector(down, hit.distance);
    }
    for (const u of ENVELOPE) {
      const dx = u * R0;
      const h = cast(tmp.copy(origin).addScaledVector(head, dx), down, lead + R0);
      if (!h || h.normal.dot(ch.up) < 0.3) continue;
      // même plan que sous le moyeu (route, pente) : rien de plus à compter
      if (under && tmp.addScaledVector(down, h.distance).sub(planeP).dot(planeN) < 0.008) continue;
      const pen = (Math.sqrt(R0 * R0 - dx * dx) - (h.distance - lead)) * Math.sqrt(1 - u * u);
      if (pen <= best + 0.004 || pen > 0.6 * R0) continue;
      best = pen;
      climb = u;
      keep(h);
    }
    if (hit || climb) hit = best > 0 ? kept : null;
    const over = climb !== 0 && best > base + 0.004;

    let fn = 0;
    let fx = 0;
    let fy = 0;
    let kw = 0;
    let den = 1;
    this.inContact = false;
    ftire.set(0, 0, 0);
    this.kingpin = this.scrub = this.deflection = this.rimForce = 0;
    let roll = 1;
    let trail = 0;

    if (hit && hit.normal.dot(ch.up) > 0.3) {
      const pen = best;
      if (pen > 0) {
        this.inContact = true;
        nrm.copy(hit.normal);
        this.groundNormal.copy(nrm);
        this.contact.copy(origin).addScaledVector(down, hit.distance);
        if (over) {
          // arête de bordure : la poussée va du point touché vers le moyeu
          this.contact.addScaledVector(head, climb * R0);
          nrm.copy(this.hub).sub(this.contact);
          nrm.addScaledVector(rightW, -nrm.dot(rightW)).normalize();
        }
        this.normal.copy(nrm);
        df.copy(head).addScaledVector(nrm, -head.dot(nrm)).normalize();
        dl.crossVectors(df, nrm);
        const s = SURFACES[(this.surface = hit.surface ?? 'asphalte')];
        const radial = air ? air.radialForce(pen) : null;
        this.rimForce = radial?.rim ?? 0;
        this.deflection = pen;
        fn = clamp((radial ? radial.total : t.vertStiffness * pen) + t.vertDamping * -vHub.dot(nrm), 0, 80000);
        roll = s.roll * (air ? air.rolling(pen) : 1);
        const vx = vHub.dot(df);
        const vy = vHub.dot(dl);
        this.reff = air && pen > 0.4 * air.sidewall ? R0 - 0.75 * pen : R0 - pen / 3;
        const rw = this.omega * this.reff;
        den = Math.max(Math.abs(vx), Math.abs(rw), 0.5);
        const kappaSS = (rw - vx) / den;
        const slipSS = -vy / Math.max(Math.abs(vx), 1.0);
        const a = relaxationFactor(Math.max(Math.hypot(vx, vy), Math.abs(rw)), dt, t.relaxLength);
        this.kf += a * (kappaSS - this.kf);
        this.sf += a * (slipSS - this.sf);
        this.water = hit.water ?? 0;
        const wet = wetGrip(this.surface, this.water, Math.abs(vx), air ? air.pressureBar : 2.4, air ? air.grooves : 7);
        this.float = wet.lift;
        const F = tireForces(t, fn, this.kf, this.sf, surface * this.gripScale * s.mu * wet.mu * (air ? air.suits(HARD[this.surface], this.water) : 1), air ? air.softness : 1);
        fx = F.fx;
        fy = F.fy;
        this.sigma = F.sigma;
        this.slipRatio = this.kf;
        this.slipAngle = Math.atan(-this.sf);
        kw = (this.reff * this.reff * a * F.slopeX) / den;
        this.slipSpeed = Math.hypot(rw - vx, vy);
        this.slipPower = Math.abs(fx * (rw - vx)) + Math.abs(fy * vy);
        // aire de contact, chasse au sol et moment qui remonte dans la direction
        this.patch = 0.72 * Math.sqrt(Math.max(2 * R0 * pen - pen * pen, 0));
        trail = pneumaticTrail(this.patch, F.sigma) * clamp(vx / 1.5, -1, 1);
        this.kingpin = fy * (trail + this.casterTan * this.reff) + this.side * this.scrubRadius * fx;
        this.scrub = (s.mu * fn * Math.hypot(this.patch, 0.5 * t.width) * 0.55) / (1 + (Math.max(Math.abs(vx), Math.abs(rw)) / 0.8) ** 2);
        ftire.addScaledVector(nrm, fn).addScaledVector(df, fx).addScaledVector(dl, fy);
        // l'eau chassée devant le pneu le freine : ρ·½v²·largeur·hauteur
        if (this.water > 0) ftire.addScaledVector(df, -0.5 * vx * Math.abs(vx) * t.width * this.water);
      }
    }
    this.wasIn = this.inContact;
    if (!this.inContact) {
      this.kf = 0;
      this.sf = 0;
      this.sigma = 0;
      this.slipRatio = 0;
      this.slipAngle = 0;
      this.slipSpeed = 0;
      this.slipPower = 0;
      this.reff = R0;
    }
    this.fn = fn;
    this.fx = fx;
    this.fy = fy;

    // frottement sec sur la roue : frein + résistance au roulement, régularisés près de l'arrêt
    const rrMax = fn > 0 ? t.rollingResistance * roll * fn * this.reff : 0;
    const fric = this.brakeCmd + rrMax;
    const sat = clamp(this.omega / WREG, -1, 1);
    this.brakeSigned = this.brakeCmd * sat;
    this.resist0 = this.reff * fx + fric * sat;
    this.kImpl = kw + (Math.abs(this.omega) < WREG ? fric / WREG : 0);

    // dynamique verticale de la masse non suspendue (axe haut du châssis)
    const fu = ftire.dot(ch.up);
    const zdot = this.vu - vcu;
    const fDown = this.suspensionForce(zdot, zOther);
    this.vu += (dt * (fu - fDown - t.unsprungMass * GRAVITY * ch.up.y)) / t.unsprungMass;
    this.z += dt * (this.vu - vcu);
    const zHi = this.geom.zMax - 1e-3;
    const zLo = this.geom.zMin + 1e-3;
    if (this.z > zHi) {
      this.z = zHi;
      if (this.vu > vcu) this.vu = vcu;
    } else if (this.z < zLo) {
      this.z = zLo;
      if (this.vu < vcu) this.vu = vcu;
    }

    // forces sur le châssis : composante du pneu perpendiculaire à l'axe + effort de suspension, appliqués au moyeu
    fp.copy(ftire).addScaledVector(ch.up, -fu + fDown);
    acc.force.add(fp);
    tq.crossVectors(rel, fp);
    acc.torque.add(tq);
    if (this.inContact) {
      // couple de report entre le point de contact et le moyeu, hors axe de roue (déjà pris par la dynamique de roue)
      patch.copy(this.contact).sub(this.hub).addScaledVector(df, -trail); // la poussée du pneu s'exerce derrière le centre du contact
      tq.crossVectors(patch, ftire);
      tq.addScaledVector(this.axleDir, -tq.dot(this.axleDir));
      acc.torque.add(tq);
    }
  }

  /** Coin sans roue : la suspension pend, plus aucune force. */
  private hang(ch: ChassisState): void {
    const pose = this.geom.poseAt((this.z += (-this.axle.droopTravel - this.z) * 0.05), this.pose);
    rel.set(this.x, pose.wheel[1], this.side * pose.wheel[0]).applyQuaternion(ch.quat);
    this.hub.copy(ch.pos).add(rel);
    this.axleDir.copy(ch.right).applyAxisAngle(ch.up, this.steer).negate();
    this.inContact = false;
    this.vu = 0;
    this.fn = this.fx = this.fy = this.kf = this.sf = this.sigma = this.slipRatio = this.slipAngle = this.slipSpeed = this.slipPower = 0;
    this.kingpin = this.scrub = this.deflection = this.rimForce = 0;
    this.brakeSigned = this.resist0 = this.kImpl = 0;
  }

  /** Applique la nouvelle vitesse de roue (issue de la chaîne cinématique) et met à jour l'angle de rotation. */
  commitSpin(_dt: number, omegaNew: number): void {
    this.omega = omegaNew;
    this.spin = wrap(this.spin + omegaNew * _dt, TAU);
  }

  reset(): void {
    this.z = 0;
    this.vu = 0;
    this.omega = 0;
    this.steer = 0;
    this.bent = 0;
    this.kf = 0;
    this.sf = 0;
    this.temp = 20;
    this.brakeCmd = 0;
    this.gripScale = 1;
    this.lost = false;
    this.kingpin = this.scrub = this.deflection = this.rimForce = 0;
  }
}
