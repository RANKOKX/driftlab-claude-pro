import type { DiffSpec } from '../vehicles/types';
import { clamp } from './math';
import { shaftStiffness } from './drivetrain';

/** Ce qui agit sur un pont pendant un pas. */
export interface AxleInput {
  wheelInertia: number; // par roue
  wL: number;
  wR: number;
  /** Couple résistant libre sur chaque roue (route + freins + roulement), > 0 = s'oppose à la rotation positive. */
  resistL: number;
  resistR: number;
  /** Raideur implicite dRésistance/dω de chaque roue (N·m·s/rad), ≥ 0. */
  kL: number;
  kR: number;
}

export interface AxleOutput {
  dWL: number;
  dWR: number;
  driveL: number;
  driveR: number;
}

/**
 * Un pont : couronne → différentiel → deux demi-arbres qui se tordent → deux roues. L'état est la vitesse de la couronne, l'écart des deux
 * planétaires et l'angle de torsion de chaque arbre. Résolu en implicite avec la raideur de glissement des pneus.
 * La vitesse de couronne est donnée sous forme linéaire D = D0 + T·D1 : la boîte, l'embrayage central et les moteurs électriques s'y accrochent.
 */
export class AxleDrive {
  carrier = 0;
  half = 0;
  twistL = 0;
  twistR = 0;
  /** Couple porté par la couronne au dernier pas (N·m). */
  torque = 0;
  readonly k: number;
  readonly c = 14;
  D0 = 0;
  D1 = 0;
  private inp!: AxleInput;
  private dt = 0;
  private K = 0;
  private mL = 0;
  private mR = 0;
  private AL = 0;
  private AR = 0;
  private B = 0;
  private a = 0;
  private b = 0;
  private r1 = 0;
  private r2 = 0;
  private d = 0;
  /** Écart des planétaires estimé pendant la résolution. */
  private S = 0;

  constructor(readonly diff: DiffSpec, d = 0.027, L = 0.5) {
    this.k = shaftStiffness(d, L);
  }

  reset(): void {
    this.carrier = this.half = this.twistL = this.twistR = this.torque = 0;
  }

  /** @param inertia inertie de tout ce qui tourne avec la couronne, ramenée à elle (kg·m²). */
  begin(dt: number, inertia: number, p: AxleInput): void {
    this.inp = p;
    this.dt = dt;
    const K = (this.K = this.k * dt + this.c);
    const mL = (this.mL = p.wheelInertia / dt + p.kL);
    const mR = (this.mR = p.wheelInertia / dt + p.kR);
    const eL = 1 - K / (mL + K);
    const eR = 1 - K / (mR + K);
    this.AL = this.k * this.twistL * eL - (K / (mL + K)) * (mL * p.wL - p.resistL);
    this.AR = this.k * this.twistR * eR - (K / (mR + K)) * (mR * p.wR - p.resistR);
    this.B = K * (eL + eR);
    this.b = K * (eL - eR);
    this.a = inertia / dt + this.B;
    this.r1 = (inertia / dt) * this.carrier - this.AL - this.AR;
    this.S = this.half;
  }

  /**
   * Prépare D0 et D1. `Tc` = couple de couronne estimé (il serre l'autobloquant), `apart` = écart de couple imposé par deux moteurs
   * indépendants (gauche moins droite), `twin` = inertie de chacun de ces moteurs ramenée à sa roue : il n'y a alors pas de différentiel.
   */
  linear(Tc: number, apart = 0, twin = -1): void {
    const { dt, diff } = this;
    let kd = 0;
    let sat = 0.5 * apart;
    if (twin < 0 && diff.type === 'lsd') {
      const lock = diff.preload + (Tc >= 0 ? diff.powerRamp : diff.coastRamp) * Math.abs(Tc);
      if (Math.abs(2 * this.S) < 1) kd = lock / 2;
      else sat = (-Math.sign(this.S) * lock) / 2;
    }
    const J2 = (twin < 0 ? 0.024 : 2 * twin + 0.024) / dt;
    this.d = J2 + this.B + 4 * kd;
    this.r2 = J2 * this.half - this.AL + this.AR + 2 * sat;
    const det = this.a * this.d - this.b * this.b;
    this.D0 = (this.r1 * this.d - this.b * this.r2) / det;
    this.D1 = this.d / det;
  }

  /** Affine l'écart des planétaires avec le couple trouvé (il décide si l'autobloquant colle ou glisse). */
  estimate(T: number): void {
    this.S = (this.r2 - this.b * (this.D0 + T * this.D1)) / this.d;
  }

  /** Applique le couple de couronne `T` et avance l'état. */
  finish(T: number): AxleOutput {
    const { inp: p, dt, K, mL, mR } = this;
    const D = this.D0 + T * this.D1;
    const S = (this.r2 - this.b * D) / this.d;
    const sL = D + S;
    const sR = D - S;
    const wL = (mL * p.wL - p.resistL + this.k * this.twistL + K * sL) / (mL + K);
    const wR = (mR * p.wR - p.resistR + this.k * this.twistR + K * sR) / (mR + K);
    const driveL = this.k * this.twistL + K * (sL - wL);
    const driveR = this.k * this.twistR + K * (sR - wR);
    this.twistL += dt * (sL - wL);
    this.twistR += dt * (sR - wR);
    this.carrier = D;
    this.half = S;
    this.torque = T;
    return { dWL: wL - p.wL, dWR: wR - p.wR, driveL, driveR };
  }
}

export interface MechInput {
  dt: number;
  engineOmega: number;
  engineInertia: number;
  engineTorque: number;
  /** Couple que l'embrayage (ou le convertisseur) peut faire passer, et multiplication par le convertisseur. */
  capacity: number;
  multiply: number;
  /** Rapport global boîte × pont du rapport engagé, et du suivant pour une double embrayage (0 = aucun). */
  ratio: number;
  next: number;
  nextCapacity: number;
  efficiency: number;
  /** Couple ajouté à l'entrée de la boîte par un moteur électrique (N·m). */
  inputTorque: number;
  /** Part du couple mécanique envoyée à l'avant et accouplement central. */
  front: number;
  lock: number;
  gain: number;
  /** Rayon des roues avant / arrière : les deux ponts doivent tourner à la même vitesse au sol. */
  match: number;
  /** Couple des moteurs électriques sur chaque couronne (N·m). */
  addF: number;
  addR: number;
  apartF: number;
  apartR: number;
  twinF: number;
  twinR: number;
}

export interface MechOutput {
  /** Couple pris au moteur par l'embrayage principal et par le second (N·m). */
  clutch: number;
  second: number;
  /** Couple sur l'arbre de sortie, ramené à la couronne (N·m), et ce que l'accouplement central transfère vers l'avant. */
  shaft: number;
  center: number;
  F: AxleOutput | null;
  R: AxleOutput | null;
}

/**
 * Chaîne complète : moteur → embrayage(s) ou convertisseur → boîte → répartition avant/arrière → un ou deux ponts, moteurs électriques compris.
 * Tout est résolu ensemble à chaque pas : la vitesse vue par l'embrayage est D = I0 + x·I1, x étant le couple envoyé dans l'arbre de sortie.
 */
export function solveMech(p: MechInput, F: AxleDrive | null, R: AxleDrive | null): MechOutput {
  const s = p.front;
  const { dt } = p;
  let clutch = 0;
  let second = 0;
  let x = 0;
  let center = 0;
  let tF = F ? F.torque : 0;
  let tR = R ? R.torque : 0;
  const G = p.ratio;
  const G2 = p.next;
  for (let it = 0; it < 3; it++) {
    F?.linear(tF, p.apartF, p.twinF);
    R?.linear(tR, p.apartR, p.twinR);
    const m = p.match;
    const f0 = F ? m * (F.D0 + p.addF * F.D1) : 0;
    const f1 = F ? m * m * F.D1 : 0;
    const r0 = R ? R.D0 + p.addR * R.D1 : 0;
    const r1 = R ? R.D1 : 0;
    // accouplement central : il s'oppose à l'écart de vitesse des deux ponts
    let k = 0;
    let sat = 0;
    const gap = r0 - f0;
    const e = (1 - s) * r1 - s * f1;
    if (F && R && s > 0 && s < 1 && p.lock > 0) {
      k = p.gain / (1 + p.gain * (r1 + f1));
      const guess = k * (gap + x * e);
      if (Math.abs(guess) > p.lock) {
        k = 0;
        sat = Math.sign(guess) * p.lock;
      }
    }
    const I0 = s * f0 + (1 - s) * r0 - k * gap * e - sat * e;
    const I1 = s * s * f1 + (1 - s) * (1 - s) * r1 - k * e * e;
    const we = p.engineOmega + (dt * p.engineTorque) / p.engineInertia;
    const base = G !== 0 ? p.efficiency * G * p.inputTorque : 0;
    // embrayage : couple qui égaliserait les vitesses en un pas, borné par ce qu'il peut transmettre
    if (G !== 0 && p.capacity > 0) {
      const eta2 = second * G2 >= 0 ? p.efficiency : 1 / p.efficiency;
      const free = we - (dt * second) / p.engineInertia - G * (I0 + (base + eta2 * G2 * second) * I1);
      const eta = free >= 0 ? p.efficiency : 1 / p.efficiency;
      clutch = clamp(free / (dt / p.engineInertia + eta * p.multiply * G * G * I1), -p.capacity, p.capacity);
    } else clutch = 0;
    const eta = clutch >= 0 ? p.efficiency : 1 / p.efficiency;
    if (G2 !== 0 && p.nextCapacity > 0) {
      const free = we - (dt * clutch) / p.engineInertia - G2 * (I0 + (base + eta * G * clutch) * I1);
      const e2 = free >= 0 ? p.efficiency : 1 / p.efficiency;
      second = clamp(free / (dt / p.engineInertia + e2 * G2 * G2 * I1), -p.nextCapacity, p.nextCapacity);
    } else second = 0;
    const eta2 = second >= 0 ? p.efficiency : 1 / p.efficiency;
    x = base + eta * p.multiply * G * clutch + eta2 * G2 * second;
    center = k * (gap + x * e) + sat;
    tF = p.addF + m * (s * x + center);
    tR = p.addR + (1 - s) * x - center;
    F?.estimate(tF);
    R?.estimate(tR);
  }
  return { clutch, second, shaft: x, center, F: F ? F.finish(tF) : null, R: R ? R.finish(tR) : null };
}
