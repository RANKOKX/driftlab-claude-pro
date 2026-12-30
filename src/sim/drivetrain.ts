import type { ClutchSpec, DiffSpec, GearboxKind, GearboxSpec } from '../vehicles/types';
import { clamp, interp, invSmoothstep, smoothstep, type Table } from './math';

/** Frottement relatif de la garniture d'embrayage selon sa température (°C) : stable jusqu'à ~250 °C, puis elle glace et patine. */
export const CLUTCH_MU_TEMP: Table = [
  [20, 1],
  [250, 1],
  [350, 0.8],
  [450, 0.55],
  [600, 0.35],
];
const AMBIENT = 20;

export class Clutch {
  readonly spec: ClutchSpec;
  /** Course de pédale : 0 = relâchée (embrayé), 1 = enfoncée à fond (débrayé). */
  pedal = 0;
  /** Température de la garniture (°C) et du volant + plateau (°C). */
  liningC = AMBIENT;
  massC = AMBIENT;
  /** Épaisseur de garniture restante (1 = neuve, 0 = usée jusqu'aux rivets). */
  lining = 1;
  /** Puissance dissipée par le patinage (W). */
  slipPower = 0;

  constructor(spec: ClutchSpec) {
    this.spec = spec;
  }

  /** Fraction du couple maximal transmissible (1 = collé, 0 = libre). */
  engagement(pedal = this.pedal): number {
    return 1 - smoothstep(this.spec.biteStart, this.spec.biteEnd, pedal);
  }

  /** Couple transmissible : serrage × frottement (température) × usure. */
  capacity(): number {
    return this.engagement() * this.spec.maxTorque * interp(CLUTCH_MU_TEMP, this.liningC) * (0.4 + 0.6 * smoothstep(0, 0.15, this.lining));
  }

  /**
   * Échauffement : le patinage dissipe couple × écart de vitesse (rad/s) dans la garniture (petite masse, réagit vite) qui le cède
   * au volant et au plateau (≈ 8 kg de fonte) ; refroidissement par l'air de la cloche.
   */
  heat(dt: number, torque: number, slip: number): void {
    this.slipPower = Math.abs(torque * slip);
    const cond = 60 * (this.liningC - this.massC);
    this.liningC = clamp(this.liningC + ((this.slipPower - cond) * dt) / 420, AMBIENT, 900);
    this.massC = clamp(this.massC + ((cond - 14 * (this.massC - AMBIENT)) * dt) / 3900, AMBIENT, 700);
    // usure : ~1 % pour 100 kJ, bien plus au-delà de 300 °C
    this.lining = Math.max(0, this.lining - this.slipPower * dt * 1e-7 * (1 + 12 * smoothstep(300, 500, this.liningC)));
  }

  reset(): void {
    this.pedal = 0;
    this.liningC = this.massC = AMBIENT;
    this.lining = 1;
    this.slipPower = 0;
  }

  /** Course de pédale qui donne l'engagement e (utilisé par l'embrayage automatique). */
  pedalForEngagement(e: number): number {
    const { biteStart, biteEnd } = this.spec;
    return biteStart + (biteEnd - biteStart) * invSmoothstep(1 - clamp(e, 0, 1));
  }
}

/**
 * Boîte de vitesses à 2 arbres : chaque rapport est un couple de pignons à nombres de dents entiers, le rapport est sortie/entrée.
 * Le passage d'un rapport passe par le point mort pendant le temps de synchronisation.
 *
 * Double embrayage et boîte automatique : le rapport suivant est déjà prêt sur l'autre arbre (ou l'autre train), et un embrayage prend le relais
 * de l'autre sans que la poussée s'interrompe. Variation continue : le rapport glisse sans marche.
 */
export class Gearbox {
  readonly spec: GearboxSpec;
  readonly forward: number[]; // forward[k-1] = rapport du k-ième
  readonly reverseRatio: number;
  readonly finalRatio: number;
  gear = 0; // -1 = marche arrière, 0 = point mort, 1..n
  private pending: number | null = null;
  private timer = 0;
  private duration = 1;
  grindTimer = 0;
  /** Santé des synchros (1 = neuf, 0 = rapport inutilisable) : indices 0..n-1 = marche avant, n = marche arrière. */
  readonly synchro: number[];
  /** Affichage du refus d'un rapport détruit (s). */
  brokenTimer = 0;
  forcedTimer = 0;
  private forceCount = 0;
  private forceWindow = 0;
  readonly kind: GearboxKind;
  /** Relais en cours d'un embrayage à l'autre : rapport suivant, temps écoulé, durée de préparation et de relais (s). */
  private hand: { to: number; t: number; pre: number; dur: number } | null = null;
  /** Rapport courant d'une boîte à variation continue, et sa consigne. */
  slide = 0;
  slideGoal = 0;
  /** Verrouillage du convertisseur (0 = il glisse, 1 = pontage collé). */
  lockup = 0;

  constructor(spec: GearboxSpec) {
    this.spec = spec;
    this.kind = spec.kind ?? 'manuelle';
    this.slide = this.slideGoal = spec.span?.[0] ?? 0;
    const first = spec.inputStage[1] / spec.inputStage[0];
    this.forward = spec.forwardPairs.map(([i, o]) => first * (o / i));
    this.reverseRatio = -(spec.reverse[2] / spec.reverse[0]);
    this.finalRatio = spec.finalDrive[1] / spec.finalDrive[0];
    this.synchro = new Array(this.forward.length + 1).fill(1);
  }

  get gearCount(): number {
    return this.forward.length;
  }

  get isShifting(): boolean {
    return this.pending !== null || this.hand !== null;
  }

  /** Boîte qui passe ses rapports sans couper la poussée. */
  get powershift(): boolean {
    return this.kind === 'double' || this.kind === 'automatique';
  }
  /** Pédale d'embrayage : seule la boîte manuelle en a une. */
  get hasPedal(): boolean {
    return this.kind === 'manuelle';
  }

  /** Part du couple déjà reprise par l'embrayage du rapport suivant (0..1), et rapport global de celui-ci (0 s'il n'y a pas de relais). */
  get share(): number {
    return this.hand ? clamp((this.hand.t - this.hand.pre) / this.hand.dur, 0, 1) : 0;
  }
  get nextTotal(): number {
    return this.hand && this.hand.t > this.hand.pre ? this.ratioOf(this.hand.to) * this.finalRatio : 0;
  }
  /** Rapport préparé sur l'autre arbre pendant un relais (0 = aucun). */
  get nextGear(): number {
    return this.hand?.to ?? 0;
  }

  /** Avancement du passage en cours (0..1), 1 quand le rapport est verrouillé. */
  get shiftProgress(): number {
    if (this.hand) return clamp(this.hand.t / (this.hand.pre + this.hand.dur), 0, 1);
    return this.pending === null ? 1 : clamp(1 - this.timer / this.duration, 0, 1);
  }

  synchroIndex(gear: number): number {
    return gear > 0 ? gear - 1 : this.forward.length;
  }

  /** Rapport de boîte effectivement engagé (0 au point mort ou pendant la synchronisation). */
  get ratio(): number {
    if (this.pending !== null || this.gear === 0) return 0;
    return this.ratioOf(this.gear);
  }

  /** Rapport global boîte × pont. */
  get total(): number {
    return this.ratio * this.finalRatio;
  }

  ratioOf(gear: number): number {
    if (gear === 0 || this.kind === 'reducteur') return 0;
    if (this.kind === 'cvt') return gear > 0 ? this.slide : -this.spec.span![0];
    return gear > 0 ? this.forward[gear - 1] : this.reverseRatio;
  }

  /**
   * Demande de changement de rapport. La bague de synchro égalise les vitesses par frottement : durée = inertie × écart / couple de synchro.
   * En boîte manuelle, elle ne tolère pas l'embrayage collé : « craquement », rapport refusé et synchro abîmé. Insister trois fois en deux
   * secondes fait entrer le rapport en force (gros dégât). Un synchro à 0 % rend le rapport inutilisable.
   * @param deltaOmega écart de vitesse à absorber sur l'arbre primaire (rad/s).
   * @returns true si le passage est lancé.
   */
  request(target: number, clutchEngagement: number, assisted: boolean, deltaOmega = 0): boolean {
    const t = clamp(Math.round(target), -1, this.gearCount);
    const current = this.targetGear;
    if (t === current) return false;
    if (t === 0) {
      this.gear = 0;
      this.pending = this.hand = null;
      return true;
    }
    if (this.kind === 'reducteur' || this.kind === 'cvt') {
      this.gear = t;
      return true;
    }
    const k = this.synchroIndex(t);
    if (this.synchro[k] <= 0) {
      this.brokenTimer = 1.5;
      return false;
    }
    const dw = Math.abs(deltaOmega);
    if (this.powershift && this.gear > 0 && t > 0) {
      if (this.hand) return false;
      // deux arbres : pairs et impairs. Passer de 5 à 3 oblige l'arbre à lâcher un rapport avant d'en prendre un autre
      const same = this.kind === 'double' && (t - this.gear) % 2 === 0;
      this.hand = { to: t, t: 0, pre: same ? 0.16 : this.kind === 'double' ? 0.03 : 0.07, dur: this.spec.shiftTime };
      return true;
    }
    if (!assisted && clutchEngagement > 0.3) {
      this.grindTimer = 0.35;
      this.synchro[k] = Math.max(0, this.synchro[k] - 0.03 - 0.0002 * dw);
      this.forceCount = this.forceWindow > 0 ? this.forceCount + 1 : 1;
      this.forceWindow = 2;
      if (this.forceCount < 3 || this.synchro[k] <= 0) return false;
      this.synchro[k] = Math.max(0, this.synchro[k] - 0.15);
      this.forceCount = 0;
      this.forcedTimer = 1.5;
      this.start(t, 0.1);
      return true;
    }
    // course mécanique du levier + synchronisation (couple de synchro 55 N·m, moins bon quand il est usé)
    this.start(t, dw > 0 ? 0.5 * this.spec.shiftTime + (this.spec.inputInertia * dw) / (55 * (0.35 + 0.65 * this.synchro[k])) : this.spec.shiftTime);
    return true;
  }

  private start(target: number, duration: number): void {
    this.gear = 0;
    this.pending = target;
    this.duration = this.timer = clamp(duration, 0.08, 0.7);
  }

  reset(): void {
    this.gear = 0;
    this.pending = this.hand = null;
    this.timer = 0;
    this.lockup = 0;
    this.slide = this.slideGoal = this.spec.span?.[0] ?? 0;
    this.synchro.fill(1);
    this.grindTimer = this.brokenTimer = this.forcedTimer = 0;
    this.forceCount = this.forceWindow = 0;
  }

  update(dt: number): void {
    if (this.grindTimer > 0) this.grindTimer = Math.max(0, this.grindTimer - dt);
    this.brokenTimer = Math.max(0, this.brokenTimer - dt);
    this.forcedTimer = Math.max(0, this.forcedTimer - dt);
    this.forceWindow = Math.max(0, this.forceWindow - dt);
    if (this.hand) {
      this.hand.t += dt;
      if (this.hand.t >= this.hand.pre + this.hand.dur) {
        this.gear = this.hand.to;
        this.hand = null;
      }
    }
    if (this.kind === 'cvt') {
      // la courroie ne peut changer de diamètre d'enroulement qu'à une certaine vitesse
      const r = clamp(this.slideGoal, this.spec.span![1], this.spec.span![0]);
      this.slide *= Math.exp(clamp(Math.log(r / this.slide), -0.9 * dt, 1.3 * dt));
    }
    if (this.pending !== null) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.gear = this.pending;
        this.pending = null;
      }
    }
  }

  get targetGear(): number {
    return this.pending ?? this.hand?.to ?? this.gear;
  }
}

export interface DrivelineInput {
  dt: number;
  engineOmega: number;
  engineInertia: number;
  engineTorque: number; // couple net du moteur, hors embrayage
  clutchCapacity: number;
  ratio: number; // rapport global G = boîte × pont (signé, 0 = point mort)
  finalRatio: number;
  efficiency: number;
  inputInertia: number;
  propInertia: number;
  wheelInertia: number; // par roue motrice
  wL: number;
  wR: number;
  /** Couple résistant libre sur chaque roue motrice (route + freins + roulement), > 0 = s'oppose à la rotation positive. */
  resistL: number;
  resistR: number;
  /** Raideur implicite dRésistance/dω de chaque roue (N·m·s/rad), ≥ 0. */
  kL: number;
  kR: number;
  diff: DiffSpec;
}

export interface DrivelineOutput {
  clutchTorque: number; // couple moteur -> boîte (N·m)
  dWL: number; // variation de vitesse de la roue gauche sur le pas
  dWR: number;
  driveL: number; // couple d'entraînement réellement délivré à chaque roue par le pont
  driveR: number;
  carrierTorque: number; // couple porté par la couronne
  inputOmega: number; // vitesse de l'arbre primaire avant le pas
}

/**
 * Résout un pas de la chaîne moteur → embrayage → boîte → pont → différentiel → 2 roues motrices.
 *
 * Embrayage : couple "deadbeat" qui égalise les vitesses de part et d'autre en un pas, borné par la capacité
 * (collé si le couple demandé est inférieur à la capacité, patinage à couple de glissement sinon).
 * Différentiel : décomposition porte-satellites (somme) / différence, résolue en implicite 2×2 avec la raideur
 * de glissement des pneus, ce qui reste stable quelle que soit la raideur.
 * Inertie ramenée au porte-satellites : I_d = I_arbre·f² + I_primaire·G².
 */
export function solveDriveline(p: DrivelineInput): DrivelineOutput {
  const { dt, ratio: G, finalRatio: f } = p;
  const Iw = p.wheelInertia;
  const Id = p.propInertia * f * f + (G !== 0 ? p.inputInertia * G * G : 0);
  const wC = 0.5 * (p.wL + p.wR);
  const inputOmega = G * wC;

  let Tcl = 0;
  if (G !== 0 && p.clutchCapacity > 0) {
    const G2 = G * G;
    const Idl = p.inputInertia + (2 * Iw + p.propInertia * f * f) / G2;
    const IdlEff = Idl + (dt * (p.kL + p.kR)) / G2;
    const Tdl = -(p.resistL + p.resistR) / G;
    const wFree = p.engineOmega + (dt * p.engineTorque) / p.engineInertia - (inputOmega + (dt * Tdl) / Idl);
    const lock = wFree / (dt * (1 / p.engineInertia + 1 / IdlEff));
    Tcl = clamp(lock, -p.clutchCapacity, p.clutchCapacity);
  }

  const eta = Tcl >= 0 ? p.efficiency : 1 / p.efficiency;
  const Tc = eta * G * Tcl;

  // différentiel
  let Tlk0 = 0;
  let kd = 0;
  if (p.diff.type === 'lsd') {
    const ramp = Tc >= 0 ? p.diff.powerRamp : p.diff.coastRamp;
    const lockMax = p.diff.preload + ramp * Math.abs(Tc);
    const dw = p.wL - p.wR;
    const wreg = 1.0;
    if (Math.abs(dw) < wreg) {
      kd = lockMax / (2 * wreg);
      Tlk0 = -kd * dw;
    } else {
      Tlk0 = (-Math.sign(dw) * lockMax) / 2;
    }
  }

  const h = Id / (4 * dt);
  const aL = Iw / dt + p.kL + h + kd;
  const aR = Iw / dt + p.kR + h + kd;
  const off = h - kd;
  const bL = 0.5 * Tc + Tlk0 - p.resistL;
  const bR = 0.5 * Tc - Tlk0 - p.resistR;
  const det = aL * aR - off * off;
  const dWL = (bL * aR - off * bR) / det;
  const dWR = (aL * bR - off * bL) / det;

  const Tlk = Tlk0 - kd * (dWL - dWR);
  const common = 0.5 * Tc - h * (dWL + dWR);
  return {
    clutchTorque: Tcl,
    dWL,
    dWR,
    driveL: common + Tlk,
    driveR: common - Tlk,
    carrierTorque: Tc,
    inputOmega,
  };
}

/** Demi-arbre en acier plein : raideur en torsion k = G·π·d⁴ / (32·L). */
export const shaftStiffness = (d: number, L: number): number => (80e9 * Math.PI * Math.pow(d, 4)) / (32 * L);

/**
 * Transmission avec des arbres qui se tordent, au lieu d'arbres infiniment rigides. État : vitesse de la couronne du pont, écart des deux
 * planétaires, angle de torsion de chaque demi-arbre. Le couple n'arrive à la roue que parce que l'arbre est tordu : τ = k·θ + c·θ̇.
 * Résolu en implicite avec la raideur de glissement des pneus (stable quelle que soit la raideur des arbres).
 */
export class ElasticDriveline {
  carrier = 0;
  half = 0; // demi-écart de vitesse des planétaires
  twistL = 0;
  twistR = 0;
  readonly k: number;
  readonly c: number;
  private lastTc = 0;

  constructor(d = 0.027, L = 0.5) {
    this.k = shaftStiffness(d, L);
    this.c = 14;
  }

  reset(): void {
    this.carrier = this.half = this.twistL = this.twistR = this.lastTc = 0;
  }

  step(p: DrivelineInput): DrivelineOutput {
    const { dt, ratio: G, finalRatio: f } = p;
    const Id = p.propInertia * f * f + (G !== 0 ? p.inputInertia * G * G : 0) + 0.02;
    const J2 = 0.024 / dt; // deux planétaires et leurs joints
    const K = this.k * dt + this.c;
    const mL = p.wheelInertia / dt + p.kL;
    const mR = p.wheelInertia / dt + p.kR;
    const eL = 1 - K / (mL + K);
    const eR = 1 - K / (mR + K);
    const AL = this.k * this.twistL * eL - (K / (mL + K)) * (mL * p.wL - p.resistL);
    const AR = this.k * this.twistR * eR - (K / (mR + K)) * (mR * p.wR - p.resistR);
    const BL = K * eL;
    const BR = K * eR;
    let D = this.carrier;
    let S = this.half;
    let Tcl = 0;
    let Tc = this.lastTc;
    const inputOmega = G * this.carrier;
    for (let it = 0; it < 3; it++) {
      let kd = 0;
      let sat = 0;
      if (p.diff.type === 'lsd') {
        const lock = p.diff.preload + (Tc >= 0 ? p.diff.powerRamp : p.diff.coastRamp) * Math.abs(Tc);
        if (Math.abs(2 * S) < 1) kd = lock / 2;
        else sat = (-Math.sign(S) * lock) / 2;
      }
      const a = Id / dt + BL + BR;
      const b = BL - BR;
      const d = J2 + BL + BR + 4 * kd;
      const r1 = (Id / dt) * this.carrier - AL - AR;
      const r2 = J2 * this.half - AL + AR + 2 * sat;
      const det = a * d - b * b;
      const D0 = (r1 * d - b * r2) / det; // sans couple d'embrayage
      const D1 = d / det; // effet d'un N·m sur la couronne
      if (G !== 0 && p.clutchCapacity > 0) {
        const free = p.engineOmega + (dt * p.engineTorque) / p.engineInertia - G * D0;
        const eta = free >= 0 ? p.efficiency : 1 / p.efficiency;
        Tcl = clamp(free / (dt / p.engineInertia + eta * G * G * D1), -p.clutchCapacity, p.clutchCapacity);
        Tc = eta * G * Tcl;
      } else Tcl = Tc = 0;
      D = D0 + Tc * D1;
      S = (r2 - b * D) / d;
    }
    this.lastTc = Tc;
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
    return { clutchTorque: Tcl, dWL: wL - p.wL, dWR: wR - p.wR, driveL, driveR, carrierTorque: Tc, inputOmega };
  }
}
