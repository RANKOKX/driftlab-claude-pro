import type { DieselSpec, EngineSpec, ValveSpec } from '../vehicles/types';
import { Booster } from './boost';
import { autoIgnitionDelay, flameArea, flameRadius, flameVolume, laminarSpeed } from './flame';
import { FuelRail } from './fuelRail';
import { AFR_STOICH, LATENT, LHV, R_AIR, R_FUEL, R_PROD, energy, hAir, solveT } from './gas';
import { DEG, RAD_TO_RPM, TAU, clamp, interp, wrap } from './math';

export { AFR_STOICH, LHV };
export const R_GAS = R_AIR; // J/(kg·K), air
export const P_ATM = 101325;
export const T_AMB = 293;
const MIN_DT = 2.5e-4; // s : pas de sous-intégration maximal (résonance des conduits d'admission)
// ralenti : ouverture de départ du by-pass, gains intégral et proportionnel (par tr/min), correction d'avance (° par tr/min)
const IDLE_0 = 0.05;
const IDLE_I = 5e-5;
const IDLE_P = 6e-5;
const IDLE_S = 0.06;

/**
 * Cinématique bielle-manivelle d'un cylindre.
 * θ = angle de manivelle depuis le PMH ; "drop" = distance du piston sous le PMH.
 */
export class SliderCrank {
  readonly r: number;
  readonly l: number;
  readonly area: number;
  readonly vClear: number;
  readonly vSwept: number;

  constructor(spec: EngineSpec) {
    this.r = spec.stroke / 2;
    this.l = spec.rodLength;
    this.area = (Math.PI * spec.bore * spec.bore) / 4;
    this.vSwept = this.area * spec.stroke;
    this.vClear = this.vSwept / (spec.compressionRatio - 1);
  }

  /** Distance du piston sous le PMH (m), formule exacte. */
  drop(theta: number): number {
    const s = Math.sin(theta);
    return this.r * (1 - Math.cos(theta)) + this.l - Math.sqrt(this.l * this.l - this.r * this.r * s * s);
  }

  /** d(drop)/dθ (m/rad), formule exacte. Le couple d'une force F sur le piston vaut F · dDrop. */
  dDrop(theta: number): number {
    const s = Math.sin(theta);
    return this.r * s + (this.r * this.r * s * Math.cos(theta)) / Math.sqrt(this.l * this.l - this.r * this.r * s * s);
  }

  /** d²(drop)/dθ² (développement au 2e ordre, erreur < 1 % pour r/l ≈ 0,3). */
  d2Drop(theta: number): number {
    return this.r * Math.cos(theta) + ((this.r * this.r) / this.l) * Math.cos(2 * theta);
  }

  volume(theta: number): number {
    return this.vClear + this.area * this.drop(theta);
  }

  /** Angle de la bielle par rapport à l'axe du cylindre. */
  rodAngle(theta: number): number {
    return Math.asin((this.r * Math.sin(theta)) / this.l);
  }
}


/** Levée de soupape (m) à l'angle de cycle φ (°, depuis le PMH d'allumage) : came à profil en cosinus surélevé, sans angle vif. */
export function valveLift(phiDeg: number, open: number, close: number, maxLift: number): number {
  const x = (phiDeg - open) / (close - open);
  if (x <= 0 || x >= 1) return 0;
  return maxLift * 0.5 * (1 - Math.cos(TAU * x));
}

/** Section de passage effective d'un jeu de soupapes : min(rideau π·d·l, 85 % de la section du conduit) × Cd × nombre. */
export function valveArea(v: ValveSpec, lift: number): number {
  if (lift <= 0) return 0;
  return v.cd * v.count * Math.min(Math.PI * v.diameter * lift, 0.85 * Math.PI * (v.diameter * v.diameter) / 4);
}

/** Débit d'un orifice compressible (kg/s) de l'amont (pu, Tu) vers l'aval (pd) ; lissé près d'une différence de pression nulle. */
function orifice(A: number, pu: number, Tu: number, pd: number): number {
  if (A <= 0 || pu <= pd) return 0;
  const r = pd / pu;
  const c = (A * pu) / Math.sqrt(R_GAS * Tu);
  if (r <= 0.5283) return c * 0.6847; // écoulement amorcé
  const f = 7 * (Math.pow(r, 1.4286) - Math.pow(r, 1.7143));
  return (c * f) / Math.sqrt(f + 1e-4);
}

/** Débit massique signé (kg/s) du côté 1 vers le côté 2 : positif si p1 > p2, l'écoulement part du côté de plus forte pression. */
export function massFlow(A: number, p1: number, T1: number, p2: number, T2: number): number {
  return p1 >= p2 ? orifice(A, p1, T1, p2) : -orifice(A, p2, T2, p1);
}

/** État d'un cylindre : masses de chaque espèce (kg), énergie interne, températures des deux zones, flamme, efforts. */
export interface Cyl {
  uA: number; // zone fraîche : air
  uF: number; // vapeur d'essence
  uR: number; // gaz déjà brûlés restés du cycle précédent
  L: number; // gouttelettes d'essence pas encore évaporées
  bA: number; // zone brûlée : air en excès
  bP: number; // produits de combustion
  bF: number; // essence non oxydée (mélange riche : CO, H2, hydrocarbures)
  U: number; // J, énergie interne des gaz
  T: number; // K, moyenne
  Tu: number; // K, gaz frais
  Tb: number; // K, gaz brûlés
  p: number; // Pa
  pAvg: number; // Pa, moyenne sur le sous-pas : c'est elle qui travaille
  portP: number; // Pa, conduit d'admission devant la soupape
  runnerQ: number; // kg/s
  pF: number; // conduit : vapeur d'essence
  pB: number; // conduit : gaz brûlés refoulés
  pL: number; // conduit : essence liquide sur la soupape chaude
  air: number; // air enfermé au dernier cycle (mesuré à la fermeture de l'admission) et pression collecteur à cet instant
  airPm: number;
  injLeft: number; // s d'ouverture d'injecteur restantes
  injArmed: boolean;
  burning: boolean;
  entrained: number; // masse engloutie par la flamme (kg)
  radius: number; // m, rayon du front
  rho0: number; // masse volumique au début de compression
  pr: number; // pression (Pa), volume (m³) et température (K) à la fermeture de l'admission : référence des pertes thermiques
  vr: number;
  tr: number;
  knock: number; // intégrale d'auto-inflammation (1 = cliquetis ; diesel : 1 = le jet s'enflamme)
  sprayed: number; // diesel : gazole injecté et gazole brûlé pendant ce cycle (kg)
  burnt: number;
  side: number; // N, poussée latérale sur la chemise
  gasForce: number; // N, poussée des gaz sur le piston
  rodForce: number; // N, effort dans la bielle (> 0 : compression)
  torque: number; // N·m, couple que la bielle exerce sur le vilebrequin
}

/** Relevé d'un cycle (un point tous les 4° sur 720°) : instrumentation en lecture seule. */
export interface CycleTrace {
  p: Float32Array; // Pa
  T: Float32Array; // K, température moyenne
  Tb: Float32Array; // K, gaz brûlés
  x: Float32Array; // fraction de masse brûlée
  r: Float32Array; // m, rayon de flamme
  gas: Float32Array; // N
  rod: Float32Array; // N
  torque: Float32Array; // N·m
}

/** Puissances moyennes (W) : où va l'énergie de l'essence. */
export interface PowerBalance {
  chemical: number;
  wall: number;
  exhaust: number;
  gasWork: number;
  friction: number;
  accessories: number;
}

export interface EngineSnapshot {
  rpm: number;
  load: number;
  torque: number;
  running: boolean;
  limiter: boolean;
}

const BINS = 180;
const newTrace = (): CycleTrace => ({ p: new Float32Array(BINS).fill(P_ATM), T: new Float32Array(BINS).fill(T_AMB), Tb: new Float32Array(BINS).fill(T_AMB), x: new Float32Array(BINS), r: new Float32Array(BINS), gas: new Float32Array(BINS), rod: new Float32Array(BINS), torque: new Float32Array(BINS) });
/** Gazole : rapport stœchiométrique et pouvoir calorifique (J/kg). */
const AFR_D = 14.5;
const LHV_D = 42.8e6;

/**
 * Moteur 4 temps calculé de bout en bout, sans courbe de couple ni durée de combustion imposée (sous-pas ≤ 2° de vilebrequin) :
 *
 *   rampe d'essence sous pression → injecteur (Bernoulli) → évaporation sur la soupape chaude et dans le cylindre
 *   papillon → collecteur → conduits (inertie du gaz) → soupapes → air + vapeur + gaz résiduels
 *   étincelle → front de flamme (chimie × turbulence × surface) → chaleur dégagée, limitée par l'oxygène
 *   1re loi de la thermodynamique (cp réels, dissociation, pertes aux parois) → pression
 *   pression × surface → 2e loi de Newton sur chaque piston → effort de bielle → couple sur le vilebrequin → accélération angulaire
 *
 * Diesel : pas de papillon ni d'étincelle ; le gazole injecté à très haute pression s'enflamme seul dans l'air comprimé, après un délai qui dépend
 * de sa température et de sa pression, puis brûle à la vitesse où le jet se mélange à l'air. Suralimentation : voir `boost.ts`.
 *
 * Le vilebrequin n'est entraîné QUE par les bielles (et par le démarreur ou les roues, à travers l'embrayage). Débrancher une bougie,
 * couper la pompe ou l'étincelle change donc réellement le mouvement.
 */
export class Engine {
  readonly spec: EngineSpec;
  readonly kin: SliderCrank;
  private readonly firingIndex: number[];
  readonly cyl: Cyl[] = [];
  readonly rail: FuelRail;
  readonly boost: Booster | null;
  /** Pas de sous-intégration maximal en angle de vilebrequin : avec beaucoup de cylindres les poussées se recouvrent, un pas plus large suffit. */
  private readonly maxTheta: number;
  private readonly diesel: DieselSpec | null;
  /** Air dans le collecteur : température (K) et enthalpie (J/kg). */
  Tin = T_AMB;
  private hIn = hAir(T_AMB);
  /** Diesel : quantité demandée par cylindre et par cycle (kg), et régulateur de ralenti. */
  dose = 0;
  private governor = 0;
  /** Débits du dernier sous-pas de `gasStep` : admission, échappement (kg). */
  private dmIn = 0;
  private dmOut = 0;
  private exSum = 0;

  omega = 0; // rad/s
  /** Angle de cycle 0..4π (vilebrequin : 2 tours par cycle). */
  psi = 0;
  private psiNext = 0;
  ignition = false;
  /** Démarreur commandé (clé tournée). Le couple réel vient du circuit électrique : `starterTorque`. */
  starter = false;
  starterTorque = 0;
  alternatorTorque = 0;
  /** Couple d'un moteur électrique monté en bout de vilebrequin (hybride). */
  crankAid = 0;
  /** Part du couple que l'antipatinage veut effacer tout de suite (0..1) : étincelle retardée, puis injection coupée. */
  calm = 0;
  /** Protoxyde d'azote : part d'air équivalente ajoutée à chaque cylindrée (0 : fermé), et masse consommée (kg). */
  nitro = 0;
  nitroUsed = 0;
  /** Arrêt demandé par le calculateur d'une hybride : contact mis, mais ni carburant ni étincelle. */
  parked = false;
  /** Calculateur alimenté (tension batterie suffisante). */
  ecuPowered = true;
  /** Voyant « moteur tournant » du calculateur : ne pousse rien, sert au ralenti, à l'enrichissement et à l'affichage. */
  running = false;
  fuelCut = false;
  dfco = false; // coupure d'injection en décélération
  /** Bougies branchées (essai : en débrancher une). */
  readonly plugs: boolean[];
  pedal = 0;
  /** Pression collecteur / pression atmosphérique (0 = vide, 1 = pleine charge). */
  load = 0;
  idleOpen = 0;
  private idleI = IDLE_0;
  private idleSpark = 0;
  private slope = 0; // tr/min par seconde, lissé
  private rpmBefore = 0;
  netTorque = 0;
  gasMean = 0; // couple moyen des gaz (pompage inclus) sur le pas
  indicatedMean = 0;
  dead = false;
  /** Santé mécanique (1 = neuf) : un moteur abîmé perd sa compression par les segments. */
  health = 1;

  /** Calage variable de l'arbre à cames d'admission (° de retard en ce moment). */
  camShift = 0;
  pm = P_ATM; // Pa, collecteur d'admission
  pe = P_ATM; // Pa, collecteur d'échappement
  Te = T_AMB; // K
  throttleAngle = 0; // °
  private aThrottle = 0;
  lambdaTarget = 1;
  sparkAdv = 0; // ° avant PMH
  /** Retard d'allumage ajouté par le calculateur quand il entend du cliquetis (°). */
  knockRetard = 0;
  knockCount = 0;
  /** Impose l'avance (° avant PMH) au lieu de la cartographie : banc d'essai uniquement. */
  sparkOverride: number | null = null;
  lambda = 1;
  volEff = 0.3;
  fuelFlowKgs = 0; // essence sortie des injecteurs
  airFlowKgs = 0;
  /** Pression maximale de cylindre sur les derniers instants (bar), avec décroissance lente. */
  pmaxBar = 0;
  /** Durée réelle de la dernière combustion (° de vilebrequin entre 10 % et 90 % de masse brûlée). */
  burnDeg = 0;
  readonly traces: CycleTrace[];
  /** Température des parois de cylindre (K) et frottement visqueux relatif de l'huile (1 à 90 °C) : fournis par le refroidissement. */
  wallK = 0;
  oilDrag = 1;
  readonly power: PowerBalance = { chemical: 0, wall: 0, exhaust: 0, gasWork: 0, friction: 0, accessories: 0 };
  /** Mêmes grandeurs intégrées depuis le démarrage (J) : bilans exacts pour les tests. */
  readonly work: PowerBalance = { chemical: 0, wall: 0, exhaust: 0, gasWork: 0, friction: 0, accessories: 0 };
  private readonly acc: PowerBalance = { chemical: 0, wall: 0, exhaust: 0, gasWork: 0, friction: 0, accessories: 0 };
  /** Angle pendant lequel un injecteur reste ouvert (° de vilebrequin) : affichage. */
  injDeg = 0;
  private readonly x10: number[];
  private load0 = 0; // N·m, couple d'embrayage du pas précédent
  private pStepMax = 0;
  private fuelSum = 0;
  private airSum = 0;
  private gasSum = 0;

  constructor(spec: EngineSpec) {
    this.spec = spec;
    this.kin = new SliderCrank(spec);
    this.rail = new FuelRail(spec.thermo.injection);
    this.boost = spec.boost ? new Booster(spec.boost, spec.thermo.exhaust.mufflerArea) : null;
    this.diesel = spec.diesel ?? null;
    this.maxTheta = (spec.cylinders > 6 ? 3 : 2) * DEG;
    this.firingIndex = [];
    spec.firingOrder.forEach((cyl, k) => (this.firingIndex[cyl - 1] = k));
    this.plugs = new Array(spec.cylinders).fill(true);
    this.x10 = new Array(spec.cylinders).fill(0);
    this.traces = Array.from({ length: spec.cylinders }, newTrace);
    this.initCylinders();
  }

  /** Compatibilité d'affichage : relevé du cylindre 1. */
  get traceP(): Float32Array {
    return this.traces[0].p;
  }
  get traceT(): Float32Array {
    return this.traces[0].T;
  }

  private initCylinders(): void {
    this.cyl.length = 0;
    for (let c = 0; c < this.spec.cylinders; c++) {
      const V = this.kin.volume(wrap(this.psi - this.fireOffset(c), TAU));
      const m = (P_ATM * V) / (R_AIR * T_AMB);
      this.cyl.push({ uA: m, uF: 0, uR: 0, L: 0, bA: 0, bP: 0, bF: 0, U: energy(m, 0, 0, T_AMB, P_ATM), T: T_AMB, Tu: T_AMB, Tb: T_AMB, p: P_ATM, pAvg: P_ATM, portP: P_ATM, runnerQ: 0, pF: 0, pB: 0, pL: 0, air: 0, airPm: P_ATM, injLeft: 0, injArmed: true, burning: false, entrained: 0, radius: 0, rho0: 1.2, pr: P_ATM, vr: V, tr: T_AMB, knock: 0, sprayed: 0, burnt: 0, side: 0, gasForce: 0, rodForce: 0, torque: 0 });
    }
  }

  get rpm(): number {
    return this.omega * RAD_TO_RPM;
  }

  /** Cible de calage (N·m, couple net pleine charge) lue dans la fiche : sert aux tests, jamais au calcul. */
  targetTorque(rpm: number): number {
    return interp(this.spec.torqueCurve, rpm);
  }

  /** Frottement des paliers, de la distribution et des pompes (N·m) ; celui des pistons est calculé à part, piston par piston. */
  frictionTorque(rpm: number): number {
    const [c0, c1, c2] = this.spec.friction;
    return c0 + c1 * rpm + c2 * rpm * rpm;
  }

  /** Décalage d'allumage (rad de cycle) du cylindre c (0-indexé). */
  fireOffset(c: number): number {
    return (this.firingIndex[c] * TAU * 2) / this.spec.cylinders;
  }

  /** Angle de manivelle du cylindre c (rad, 0 = PMH). */
  cylinderAngle(c: number): number {
    return wrap(this.psi - this.fireOffset(c), TAU);
  }

  /** Angle de cycle du cylindre c en degrés (0 = PMH d'allumage, 0..720). */
  cylinderPhaseDeg(c: number): number {
    return wrap(this.psi - this.fireOffset(c), 2 * TAU) / DEG;
  }

  intakeLift(c: number): number {
    const v = this.spec.thermo.intakeValve;
    return valveLift(this.cylinderPhaseDeg(c), v.open + this.camShift, v.close + this.camShift, v.maxLift);
  }

  exhaustLift(c: number): number {
    const v = this.spec.thermo.exhaustValve;
    return valveLift(this.cylinderPhaseDeg(c), v.open, v.close, v.maxLift);
  }

  /** Avance à l'allumage (° avant PMH) : cartographie pleine charge en fonction du régime, majorée à charge partielle, retardée si cliquetis. */
  sparkAdvanceFor(rpm: number, load: number): number {
    const sp = this.spec.thermo.spark;
    if (!this.running) return 6; // avance faible au lancement
    const light = clamp((rpm - 1000) / 800, 0, 1) * sp.lightLoadGain * (1 - clamp(load, 0, 1));
    return clamp(interp(sp.map, rpm) + light + this.idleSpark - this.knockRetard - 16 * this.nitro, this.boost ? -12 : 0, 48);
  }

  get exhaustTempC(): number {
    return this.Te - 273.15;
  }

  /** Pression moyenne effective des gaz (bar) ≈ couple de gaz moyen × 4π / cylindrée. */
  get imepBar(): number {
    const vd = this.kin.vSwept * this.spec.cylinders;
    return (this.gasMean * 4 * Math.PI) / vd / 1e5;
  }

  /** Masse de gaz dans le cylindre (kg). */
  static mass(c: Cyl): number {
    return c.uA + c.uF + c.uR + c.bA + c.bP + c.bF;
  }

  /** Gaz d'un cylindre pendant h secondes, le volume passant de V0 à V1. */
  private gasStep(i: number, h: number, phi0: number, dpsi: number, V0: number, V1: number, hc: number, fire: boolean, rpm: number): void {
    const th = this.spec.thermo;
    const cb = th.combustion;
    const cy = this.cyl[i];
    const phi = phi0 / DEG;
    const dphi = dpsi / DEG;
    const phiM = wrap(phi + 0.5 * dphi, 720);
    const iv = th.intakeValve;
    const ev = th.exhaustValve;
    let m = Engine.mass(cy);

    // ---- soupapes : débits signés, plafonnés à 40 % de ce qui égalise les pressions (stabilité)
    const cam = this.camShift;
    const ivc = iv.close + cam;
    const Ai = valveArea(iv, valveLift(phiM, iv.open + cam, ivc, iv.maxLift));
    const Ae = valveArea(ev, valveLift(phiM, ev.open, ev.close, ev.maxLift));
    let dmIn = 0;
    let dmOut = 0;
    if (Ai > 0) {
      const cap = (0.4 * Math.abs(cy.portP - cy.p) * Math.min(V0, th.runner.portVolume)) / (R_GAS * Math.max(cy.T, 250));
      dmIn = clamp(massFlow(Ai, cy.portP, this.Tin, cy.p, cy.T) * h, -cap, cap);
    }
    if (Ae > 0) {
      const cap = (0.4 * Math.abs(cy.p - this.pe) * Math.min(V0, th.exhaust.plenumVolume)) / (R_GAS * Math.max(cy.T, 250));
      dmOut = clamp(massFlow(Ae, cy.p, cy.T, this.pe, this.Te) * h, -cap, cap);
    }
    if (cy.burning && (Ae > 0 || Ai > 0)) cy.burning = false; // la flamme s'arrête quand la chambre s'ouvre
    if (!cy.burning && cy.bA + cy.bP + cy.bF > 0 && (Ae > 0 || Ai > 0 || phiM > 200)) {
      // brassage : les gaz brûlés deviennent les résiduels du cycle suivant
      cy.uA += cy.bA;
      cy.uR += cy.bP + cy.bF;
      cy.bA = cy.bP = cy.bF = 0;
    }

    let dU = -cy.p * (V1 - V0);
    // ---- fuite aux segments (≈ 0,4 mm² à neuf, beaucoup plus sur un moteur abîmé)
    const leak = massFlow(4e-7 + 3e-5 * (1 - this.health) ** 2, cy.p, cy.T, P_ATM, cy.T) * h;
    const out = Math.max(dmOut, 0) + Math.max(-dmIn, 0) + Math.max(leak, 0);
    let exH = 0; // J, enthalpie qui quitte le cylindre
    if (out > 0) {
      const k = Math.min(out / m, 0.8);
      exH = k * (cy.U + cy.p * V0);
      dU -= exH;
      if (dmIn < 0) {
        const q = -dmIn / m;
        cy.pF += cy.uF * q;
        cy.pB += (cy.uR + cy.bP + cy.bF) * q;
      }
      cy.uA *= 1 - k;
      cy.uF *= 1 - k;
      cy.uR *= 1 - k;
      cy.bA *= 1 - k;
      cy.bP *= 1 - k;
      cy.bF *= 1 - k;
      cy.L *= 1 - k;
    }
    if (dmOut < 0) {
      // retour de gaz d'échappement
      const e = energy(0, 1, 0, this.Te, this.pe) + R_PROD * this.Te;
      cy.uR -= dmOut;
      dU -= dmOut * e;
      exH += dmOut * e;
    }
    if (leak < 0) {
      cy.uA -= leak;
      dU -= leak * this.hIn;
    }

    // ---- essence dans le conduit : évaporation sur la soupape chaude, entraînement par l'air
    if (cy.pL > 1e-12) {
      const ev1 = cy.pL * (1 - Math.exp(-h / 0.009));
      cy.pL -= ev1;
      cy.pF += ev1;
    }
    if (dmIn > 0) {
      const mp = (cy.portP * th.runner.portVolume) / (R_AIR * this.Tin);
      const f = Math.min(dmIn / mp, 0.9);
      const vap = Math.min(cy.pF * f, 0.5 * dmIn);
      const res = Math.min(cy.pB * f, 0.45 * dmIn);
      const liq = cy.pL * (1 - Math.exp(-dmIn / 1.1e-4));
      cy.pF -= vap;
      cy.pB -= res;
      cy.pL -= liq;
      cy.uF += vap;
      cy.uR += res;
      cy.uA += dmIn - vap - res;
      cy.L += liq;
      dU += dmIn * this.hIn;
    }
    // ---- gouttelettes dans le cylindre : elles s'évaporent d'autant plus vite que le gaz est chaud, et le refroidissent
    if (cy.L > 1e-12 && !this.diesel) {
      const dE = cy.L * (1 - Math.exp(-h / (0.0025 * Math.exp(900 / cy.T - 2.25))));
      cy.L -= dE;
      cy.uF += dE;
      dU -= dE * LATENT;
      exH += dE * LATENT;
    }

    // ---- fermeture de l'admission : remplissage réel, mesuré par le calculateur
    if (phi < ivc && phi + dphi >= ivc) {
      cy.air = cy.uA;
      cy.airPm = this.pm;
      if (this.nitro > 0 && this.running && !this.fuelCut) {
        // protoxyde et supplément d'essence, injectés glacés dans le conduit : plus d'oxygène, donc plus de carburant brûlé
        const add = cy.uA * this.nitro;
        const more = this.diesel ? 0 : add / (AFR_STOICH * 0.92);
        cy.uA += add;
        cy.uF += more;
        cy.U += energy(add, 0, more, 258, cy.p);
        if (this.diesel) cy.air += add;
        this.nitroUsed += 0.65 * add;
      }
      cy.knock = cy.sprayed = cy.burnt = 0;
      m = Engine.mass(cy);
      cy.rho0 = m / V0;
      cy.pr = cy.p;
      cy.vr = V0;
      cy.tr = cy.T;
      this.volEff += (cy.uA / ((P_ATM * this.kin.vSwept) / (R_AIR * T_AMB)) - this.volEff) * 0.25;
    }

    // ---- étincelle
    let Q = 0;
    if (this.diesel) Q = this.jet(cy, i, h, phi, dphi, Ae > 0 || Ai > 0);
    const phiS = 720 - this.sparkAdv;
    const phiT = phi < 180 ? phi + 720 : phi; // l'étincelle peut tomber après le PMH (fort taux de suralimentation)
    if (!this.diesel && fire && this.plugs[i] && !cy.burning && phiT < phiS && phiT + dphi >= phiS && cy.uF > 0) {
      const mu = cy.uA + cy.uF + cy.uR;
      const rich = (cy.uF * AFR_STOICH) / Math.max(cy.uA, 1e-9);
      if (rich > 0.4) this.lambda += (1 / rich - this.lambda) * 0.2;
      if (laminarSpeed(cy.T, cy.p, rich, cy.uR / mu) > 0.03) {
        cy.burning = true;
        cy.Tu = cy.T;
        cy.Tb = Math.min(cy.T + 1900, 2800);
        cy.radius = 0.004; // noyau allumé par l'arc
        cy.entrained = (mu / V0) * flameVolume(cy.radius, V0 / this.kin.area, this.spec.bore / 2);
        this.x10[i] = 0;
      }
    }

    // ---- propagation de la flamme
    const R = this.spec.bore / 2;
    if (cy.burning && !this.diesel) {
      const mu = cy.uA + cy.uF + cy.uR;
      let mb = cy.bA + cy.bP + cy.bF;
      const tot = mu + mb;
      if (mu < 0.003 * tot || phi < 720 - 60 && phi > 150) cy.burning = false;
      else {
        const Ru = (cy.uA * R_AIR + cy.uR * R_PROD + cy.uF * R_FUEL) / mu;
        const rhoU = cy.p / (Ru * cy.Tu);
        const rich = (cy.uF * AFR_STOICH) / Math.max(cy.uA, 1e-9);
        const SL = laminarSpeed(cy.Tu, cy.p, rich, cy.uR / mu);
        const Sp = (2 * this.spec.stroke * rpm) / 60;
        const up = cb.turbulence * Sp * Math.cbrt(rhoU / Math.max(cy.rho0, 0.05));
        const vB = (mb * R_PROD * cy.Tb) / cy.p;
        const vF = vB + Math.max(cy.entrained - mb, 0) / rhoU;
        cy.radius = flameRadius(vF, hc, R, cy.radius);
        // la flamme engloutit le mélange (turbulence + chimie), puis le brûle à l'échelle des petits tourbillons
        cy.entrained = Math.min(cy.entrained + rhoU * flameArea(cy.radius, hc, R) * (up + SL) * h, tot);
        const nu = (4.1e-7 * Math.pow(cy.Tu, 0.68)) / rhoU;
        const taylor = Math.sqrt((15 * nu * Math.max(hc, 0.004)) / Math.max(up, 0.3));
        const tau = taylor / Math.max(SL, 0.05);
        let dm = SL > 0 ? Math.max(cy.entrained - mb, 0) * (1 - Math.exp(-h / tau)) + rhoU * flameArea(cy.radius, hc, R) * SL * h * 0.5 : 0;
        // cliquetis : les gaz frais, comprimés par la flamme, s'enflamment tout seuls si on leur en laisse le temps
        cy.knock += h / autoIgnitionDelay(cy.Tu, cy.p, cb.octane);
        if (cy.knock > 1) {
          dm = Math.max(dm, mu * (1 - Math.exp(-h / 6e-5)));
          if (cy.knock < 100 && mu > 0.06 * tot) {
            this.knockCount++;
            this.knockRetard = Math.min(this.knockRetard + 1.5, 14);
          }
          cy.knock = 100;
        }
        dm = Math.min(dm, mu);
        const f = dm / mu;
        const dA = cy.uA * f;
        const dF = cy.uF * f;
        const dR = cy.uR * f;
        const burnt = Math.min(dF, dA / AFR_STOICH) * cb.efficiency; // l'oxygène disponible limite la réaction
        Q = burnt * LHV;
        cy.uA -= dA;
        cy.uF -= dF;
        cy.uR -= dR;
        cy.bP += dR + burnt * (1 + AFR_STOICH);
        cy.bA += dA - burnt * AFR_STOICH;
        cy.bF += dF - burnt;
        mb += dm;
        cy.entrained = Math.max(cy.entrained, mb);
        const x = mb / tot;
        if (this.x10[i] === 0 && x > 0.1) this.x10[i] = phi < 400 ? phi + 720 : phi;
        if (this.x10[i] > 0 && x > 0.9) {
          this.burnDeg += ((phi < 400 ? phi + 720 : phi) - this.x10[i] - this.burnDeg) * 0.3;
          this.x10[i] = -1;
        }
      }
    }

    // ---- pertes aux parois (Woschni)
    const A = 2 * this.kin.area + Math.PI * this.spec.bore * hc;
    // vitesse des gaz : brassage par le piston, plus l'expansion de la combustion (écart à la pression sans combustion)
    let w = Math.max((4.56 * this.spec.stroke * rpm) / 60, 0.3);
    if ((cy.bP > 0 || cy.burnt > 0) && Ae === 0) w += Math.max(0, 0.00324 * ((this.kin.vSwept * cy.tr) / (cy.pr * cy.vr)) * (cy.p - cy.pr * Math.pow(cy.vr / V1, 1.32)));
    const hCoef = 3.26 * this.boreTerm * Math.exp(0.8 * Math.log((Math.max(cy.p, 1e4) / 1000) * w) - 0.55 * Math.log(cy.T)) * cb.heatTransfer;
    const Qw = hCoef * A * (cy.T - (this.wallK || cb.wallTemp)) * h;

    // ---- 1re loi : l'énergie interne change de la chaleur dégagée, des pertes, du travail et des gaz échangés
    const p0 = cy.p;
    cy.U += dU + Q - Qw;
    this.solveState(cy, V1);
    // le travail cédé au piston est celui de la pression moyenne du sous-pas : gaz et mécanique échangent exactement la même énergie
    cy.pAvg = 0.5 * (p0 + cy.p);
    cy.U -= 0.5 * (cy.p - p0) * (V1 - V0);
    if (cy.p > this.pStepMax) this.pStepMax = cy.p;
    this.acc.chemical += Q;
    this.acc.wall += Qw;
    this.acc.exhaust += exH - (dmIn > 0 ? dmIn * this.hIn : 0);
    this.dmIn = dmIn;
    this.dmOut = dmOut;
  }

  /**
   * Diesel : le jet entre dans l'air comprimé, se mélange, s'enflamme seul après un délai (loi de Wolfer), puis brûle au rythme du mélange.
   * @returns chaleur dégagée pendant ce sous-pas (J).
   */
  private jet(cy: Cyl, i: number, h: number, phi: number, dphi: number, open: boolean): number {
    const d = this.diesel!;
    const rpm = this.rpm;
    const at = (deg: number): boolean => phi < deg && phi + dphi >= deg;
    const soi = 720 - interp(d.timing, rpm);
    const hc = this.spec.thermo.combustion;
    // calculateur : une petite injection pilote, puis la principale ; la durée d'ouverture suppose la pression du moment
    const q = Math.min(this.dose * (1 + this.nitro), cy.air / (AFR_D * d.smokeLambda));
    const rate = (): number => Math.max(this.rail.injectorFlow(cy.p), 1e-6);
    if (at(soi - 9) && q > 0 && this.plugs[i]) cy.injLeft = (q * d.pilot) / rate();
    if (at(soi) && q > 0 && this.plugs[i]) {
      cy.injLeft += (q * (1 - d.pilot)) / rate();
      this.injDeg = cy.injLeft * rpm * 6;
    }
    if (cy.injLeft > 0) {
      const dt = Math.min(cy.injLeft, h);
      cy.injLeft -= dt;
      const dm = this.rail.injectorFlow(cy.p) * dt;
      cy.L += dm;
      cy.sprayed += dm;
      this.jetSum += dm;
    }
    if (open) {
      cy.burning = false;
      cy.L *= 0.98;
      return 0;
    }
    if (cy.sprayed <= 0) return 0;
    // mélange : plus la rampe est haute, plus les gouttes sont fines et le jet rapide
    const tau = d.mixing * Math.sqrt(1e8 / Math.max(this.rail.p, 1e7)) * Math.pow(Math.max(cy.rho0, 0.6) / 2.4, 0.15);
    const mix = cy.L * (1 - Math.exp(-h / tau));
    cy.L -= mix;
    cy.uF += mix;
    cy.U -= mix * LATENT * 0.75;
    if (!cy.burning) {
      const bar = cy.p / 1e5;
      cy.knock += h / (4.4e-4 * Math.pow(bar, -1.19) * Math.exp(4650 / cy.T));
      if (cy.knock < 1) return 0;
      cy.burning = true;
      this.x10[i] = 0;
    }
    // tout ce qui s'est mélangé pendant le délai brûle d'un coup : c'est le claquement du diesel
    const lean = clamp((cy.uA / Math.max(cy.uF, 1e-9) / AFR_D - 0.75) / 0.6, 0.12, 1);
    const f = cy.uF * (1 - Math.exp((-h * lean) / 2.2e-4));
    const b = Math.min(f, cy.uA / AFR_D) * hc.efficiency;
    cy.uF -= b;
    cy.uA -= b * AFR_D;
    cy.uR += b * (1 + AFR_D);
    cy.burnt += b;
    const x = cy.burnt / Math.max(cy.sprayed, 1e-9);
    const p = phi < 400 ? phi + 720 : phi;
    if (this.x10[i] === 0 && x > 0.1) this.x10[i] = p;
    if (this.x10[i] > 0 && x > 0.9 && cy.injLeft <= 0) {
      this.burnDeg += (p - this.x10[i] - this.burnDeg) * 0.3;
      this.x10[i] = -1;
    }
    cy.radius = Math.sqrt(clamp(x, 0, 1)) * 0.46 * this.spec.bore;
    if (cy.injLeft <= 0) this.lambda += (cy.air / Math.max(cy.sprayed * AFR_D, 1e-9) - this.lambda) * 0.02;
    return b * LHV_D;
  }
  private jetSum = 0;

  private get boreTerm(): number {
    return this._bt || (this._bt = Math.pow(this.spec.bore, -0.2));
  }
  private _bt = 0;

  /** Températures et pression à partir de l'énergie interne, des masses et du volume (une ou deux zones). */
  private solveState(cy: Cyl, V: number): void {
    const p0 = cy.p;
    const mu = cy.uA + cy.uF + cy.uR;
    const mb = cy.bA + cy.bP + cy.bF;
    const rU = cy.uA * R_AIR + cy.uR * R_PROD + cy.uF * R_FUEL;
    const rB = cy.bA * R_AIR + (cy.bP + cy.bF) * R_PROD;
    const x = mb / (mu + mb);
    if (cy.burning && x > 0.04 && x < 0.99) {
      // deux zones à la même pression : gaz frais comprimés sans échange de chaleur, gaz brûlés qui prennent le reste de l'énergie
      const uu = energy(cy.uA, cy.uR, cy.uF, cy.Tu, p0);
      cy.Tb = clamp(solveT(cy.U - uu, cy.bA, cy.bP + cy.bF, 0, cy.Tb, p0), 700, 3600);
      cy.p = (rU * cy.Tu + rB * cy.Tb) / V;
      cy.T = (cy.p * V) / (rU + rB);
    } else {
      cy.T = solveT(cy.U, cy.uA + cy.bA, cy.uR + cy.bP + cy.bF, cy.uF, cy.T, p0);
      cy.p = ((rU + rB) * cy.T) / V;
      if (this.diesel) cy.Tb = cy.burning && cy.uF + cy.L > 0.02 * cy.sprayed ? Math.min(cy.T + 950, 2780) : cy.T; // flamme autour du jet
      else if (x >= 0.99) cy.Tb = cy.T;
      else if (!cy.burning) cy.Tu = cy.Tb = cy.T;
    }
    if (cy.burning) cy.Tu = clamp(cy.Tu * Math.pow(cy.p / p0, 0.27), 250, 1400);
  }

  /** Calculateur : ouvre l'injecteur assez tôt pour finir avant l'ouverture de l'admission. Le temps d'ouverture suppose la pression nominale. */
  private injectStep(cy: Cyl, phi: number, h: number, on: boolean, rpm: number): number {
    const inj = this.spec.thermo.injection;
    const close = this.spec.thermo.intakeValve.close + this.camShift;
    const xi = wrap(phi - close, 720); // ° depuis la fermeture de l'admission
    if (xi < 20) cy.injArmed = true;
    if (cy.injArmed && on) {
      const air = cy.air > 0 ? cy.air * (this.pm / cy.airPm) : (0.8 * this.pm * this.kin.vSwept) / (R_AIR * T_AMB);
      const t = air / (AFR_STOICH * this.lambdaTarget) / inj.staticFlow;
      // injection directe : pendant l'admission ; indirecte : le plus tard possible avant l'ouverture de l'admission
      const soi = inj.direct ? 410 - close + 720 : Math.max(20, 440 - t * Math.max(rpm, 60) * 6);
      if (xi >= soi && xi < 700) {
        cy.injArmed = false;
        cy.injLeft = t;
        this.injDeg = t * rpm * 6;
      }
    }
    if (cy.injLeft <= 0) return 0;
    const dt = Math.min(cy.injLeft, h);
    cy.injLeft -= dt;
    if (inj.direct) {
      const dm = this.rail.injectorFlow(cy.p) * dt;
      cy.L += dm;
      return dm;
    }
    const dm = this.rail.injectorFlow(cy.portP) * dt;
    cy.pL += dm;
    return dm;
  }

  /** Commandes du calculateur : ralenti, papillon, coupures, richesse, avance. */
  private control(dt: number): { fire: boolean; inject: boolean } {
    const s = this.spec;
    const th = s.thermo;
    const rpm = this.rpm;
    const powered = this.ignition && this.ecuPowered && !this.dead && !this.parked;
    if (th.camShift) this.camShift += (th.camShift * (1 - clamp((this.load - 0.45) / 0.35, 0, 1)) - this.camShift) * (1 - Math.exp(-dt / 0.08));
    if (powered && !this.running && rpm > s.startedRpm) this.running = true;
    if (this.running && (!powered || rpm < s.stallRpm)) this.running = false;

    if (rpm > s.limiterRpm) this.fuelCut = true;
    else if (rpm < s.limiterRpm - s.limiterHysteresis) this.fuelCut = false;
    // un moteur léger tombe vite de régime : le calculateur anticipe (rallumage plus tôt, bouffée d'air)
    this.slope += ((rpm - this.rpmBefore) / dt - this.slope) * (1 - Math.exp(-dt / 0.06));
    this.rpmBefore = rpm;
    // coupure d'injection en décélération : pied levé 650 tr/min au-dessus du ralenti, reprise à + 300
    if (!this.dfco && this.running && this.pedal < 0.02 && rpm > s.idleRpm + 650) this.dfco = true;
    else if (this.dfco && (this.pedal > 0.05 || rpm + 0.3 * this.slope < s.idleRpm + 50 || rpm < s.idleRpm + 300 || !this.running)) this.dfco = false;

    // régulation de ralenti : l'air (by-pass) agit lentement, l'avance à l'allumage corrige aussitôt, comme sur un vrai calculateur
    this.idleSpark = 0;
    if (this.diesel) return this.dieselControl(dt, powered);
    if (this.running) {
      const err = s.idleRpm - rpm;
      if (this.pedal < 0.02 && rpm < s.idleRpm + 450) {
        this.idleI = clamp(this.idleI + IDLE_I * err * dt, 0.01, 0.16);
        this.idleSpark = clamp(IDLE_S * err, -14, 14);
      }
      const falling = rpm < s.idleRpm + 1800 && this.pedal < 0.02 ? clamp((-this.slope - 1300) / 3000, 0, 1) * 0.09 : 0;
      this.idleOpen = clamp(this.idleI + IDLE_P * err + falling, 0, 0.2);
    } else {
      this.idleI = IDLE_0;
      this.idleOpen = 0;
    }
    // papillon motorisé : angle fonction de la pédale (cartographie progressive)
    const pedalMap = Math.pow(clamp(this.pedal, 0, 1), th.throttle.pedalExponent);
    const theta = th.throttle.minAngleDeg + (88 - th.throttle.minAngleDeg) * pedalMap;
    this.throttleAngle = theta;
    const aBore = (Math.PI * th.throttle.bore * th.throttle.bore) / 4;
    this.aThrottle = th.throttle.cd * (aBore * (1 - Math.cos(theta * DEG)) + th.throttle.leakArea + (this.idleOpen / 0.2) * th.throttle.iacMaxArea);

    const full = this.boost ? this.fullLoad : this.load;
    this.lambdaTarget = 1;
    if (full > 0.9) this.lambdaTarget = 1 + (th.combustion.lambdaWot - 1) * clamp((full - 0.9) / 0.08, 0, 1);
    if (!this.running) this.lambdaTarget = 0.8; // enrichissement au lancement
    this.knockRetard = Math.max(0, this.knockRetard - 1.2 * dt);
    this.sparkAdv = this.sparkOverride ?? this.sparkAdvanceFor(rpm, full) - 24 * Math.min(this.calm, 1);
    return { fire: powered && rpm >= 90, inject: powered && rpm >= 90 && !this.fuelCut && !this.dfco && this.calm < 0.95 };
  }

  /** Remplissage par rapport à la pleine charge du moment (1 = collecteur à la pression maximale prévue). */
  get fullLoad(): number {
    return clamp((this.pm + 1500) / Math.max(this.boost?.ceiling ?? P_ATM, P_ATM), 0, 1);
  }

  /** Calculateur diesel : pas de papillon, c'est la quantité de gazole qui fixe le couple ; au ralenti un régulateur la dose. */
  private dieselControl(dt: number, powered: boolean): { fire: boolean; inject: boolean } {
    const s = this.spec;
    const d = this.diesel!;
    const rpm = this.rpm;
    const max = interp(d.fuelMap, rpm);
    const bore = s.thermo.throttle.bore;
    this.throttleAngle = 88;
    this.aThrottle = (s.thermo.throttle.cd * Math.PI * bore * bore) / 4;
    this.sparkAdv = interp(d.timing, rpm);
    this.lambdaTarget = d.smokeLambda;
    if (!this.running) this.dose = 0.55 * max; // lancement : dose de surcharge
    else {
      const err = s.idleRpm - rpm;
      if (this.pedal < 0.05 && rpm < s.idleRpm + 500) this.governor = clamp(this.governor + 2.2e-8 * (max / 4e-5) * err * dt, 0, 0.5 * max);
      const hold = clamp(this.governor + 4.5e-8 * (max / 4e-5) * err, 0, 0.6 * max);
      const drive = Math.pow(clamp(this.pedal, 0, 1), s.thermo.throttle.pedalExponent) * max;
      this.dose = Math.min(max, hold + drive);
    }
    const on = powered && rpm >= 90 && !this.fuelCut && !this.dfco;
    this.dose *= 1 - 0.8 * Math.min(this.calm, 1);
    if (!on) this.dose = 0;
    return { fire: powered && rpm >= 90, inject: false };
  }

  /**
   * Calcule un pas : gaz et mécanique avancent ensemble par sous-pas, le vilebrequin accélérant sous l'effet des bielles et de la charge
   * d'embrayage du pas précédent. Retourne le couple net équivalent (N·m) avant embrayage ; `integrate` applique ensuite le couple réel.
   */
  computeNetTorque(dt: number): number {
    const s = this.spec;
    const th = s.thermo;
    const kin = this.kin;
    const n = this.cyl.length;
    const { fire, inject } = this.control(dt);
    const mRec = s.reciprocatingMass;
    const pf = th.pistonFriction;
    const r = kin.r;
    const l = kin.l;
    const hClear = kin.vClear / kin.area;
    const acc = this.acc;
    acc.chemical = acc.wall = acc.exhaust = acc.gasWork = acc.friction = acc.accessories = 0;
    this.fuelSum = this.airSum = this.gasSum = this.exSum = this.jetSum = 0;
    this.pStepMax = 0;
    const bo = this.boost;
    this.Tin += ((bo ? bo.T : T_AMB) - this.Tin) * (1 - Math.exp(-dt / 0.15));
    this.hIn = hAir(this.Tin);
    const Tin = this.Tin;
    const pUp = (bo ? bo.p : P_ATM) - 1500; // avant le papillon, filtre à air passé
    const pTop = Math.max(pUp + 1500, P_ATM);
    const exArea = bo && bo.spec.kind === 'turbo' ? 0.88 * bo.area : th.exhaust.mufflerArea;
    const exBack = bo ? bo.back : P_ATM;
    if (bo) this.rail.ref = this.pm;
    let w = this.omega;
    let psi = this.psi;
    let left = dt;
    while (left > 1e-9) {
      const h = Math.min(left, MIN_DT, this.maxTheta / Math.max(Math.abs(w), 1));
      left -= h;
      const dpsi = w * h;
      const rpm = Math.abs(w) * RAD_TO_RPM;
      let sumRunner = 0;
      let exIn = 0;
      let exInT = 0;
      let T = this.starterTorque + this.crankAid - this.alternatorTorque - this.load0 - (bo ? bo.drag : 0);
      let J = s.inertia;
      let fr = this.frictionTorque(rpm) * (0.45 + 0.55 * this.oilDrag);
      let gas = 0;
      let inj = 0;
      for (let c = 0; c < n; c++) {
        const cy = this.cyl[c];
        const phi0 = wrap(psi - this.fireOffset(c), 2 * TAU);
        const drop0 = kin.drop(phi0);
        const drop1 = kin.drop(phi0 + dpsi);
        if (w > 0 && !this.diesel) inj += this.injectStep(cy, phi0 / DEG, h, inject, rpm);
        this.gasStep(c, h, phi0, dpsi, kin.vClear + kin.area * drop0, kin.vClear + kin.area * drop1, hClear + drop0, fire && w > 0, rpm);
        const { dmIn, dmOut } = this;

        // ---- piston et bielle : cinématique exacte, puis Newton
        const a = phi0 + 0.5 * dpsi;
        const sn = Math.sin(a);
        const cs = Math.cos(a);
        const q = Math.sqrt(l * l - r * r * sn * sn);
        const x1 = r * sn + (r * r * sn * cs) / q; // dx/dθ
        const x2 = r * cs + (r * r * (cs * cs - sn * sn)) / q + (r * r * r * r * sn * sn * cs * cs) / (q * q * q); // d²x/dθ²
        const Fg = (cy.pAvg - 1e5) * kin.area; // carter à 1 bar
        cy.gasForce = Fg;
        const v = x1 * w;
        const Fr = pf.ring + pf.side * Math.abs(cy.side) + pf.viscous * this.oilDrag * Math.abs(v);
        T += Fg * x1 - mRec * x1 * x2 * w * w;
        J += mRec * x1 * x1;
        fr += Fr * Math.abs(x1);
        gas += Fg * x1;
        // effort de bielle : ce qui reste de la poussée des gaz après avoir accéléré le piston
        const ap = x1 * this.alpha + x2 * w * w;
        const cosB = q / l;
        cy.rodForce = (Fg - Math.sign(v) * Fr - mRec * ap) / cosB;
        cy.side = (cy.rodForce * r * sn) / l;
        cy.torque = cy.rodForce * r * (sn * cosB + (cs * r * sn) / l);

        // ---- conduit d'admission : le gaz a une inertie (L/A) ; le port est un volume
        const rhoM = Math.max(this.pm, 1e3) / (R_GAS * Tin);
        const ar = th.runner.area;
        const u = cy.runnerQ / (rhoM * ar);
        cy.runnerQ += h * (ar / th.runner.length) * (this.pm - cy.portP - 0.5 * rhoM * th.runner.lossCoeff * u * Math.abs(u));
        cy.portP = clamp(cy.portP + h * ((R_GAS * Tin) / th.runner.portVolume) * (cy.runnerQ - dmIn / h), 8e3, 7e5);
        sumRunner += cy.runnerQ;
        if (dmOut > 0) exInT += dmOut * cy.T;
        exIn += dmOut;

        const deg = wrap(a, 2 * TAU) / DEG;
        const bin = Math.min(BINS - 1, Math.floor(deg / 4));
        const t = this.traces[c];
        const mb = cy.bA + cy.bP + cy.bF;
        t.p[bin] = cy.p;
        t.T[bin] = cy.T;
        t.Tb[bin] = cy.Tb;
        t.x[bin] = this.diesel ? (cy.sprayed > 0 ? cy.burnt / cy.sprayed : 0) : mb / (mb + cy.uA + cy.uF + cy.uR);
        t.r[bin] = cy.burning ? cy.radius : t.x[bin] > 0.5 ? s.bore : 0;
        t.gas[bin] = Fg;
        t.rod[bin] = cy.rodForce;
        t.torque[bin] = cy.torque;
      }
      if (this.diesel) (inj = this.jetSum), (this.jetSum = 0);
      this.rail.step(h, inj);
      this.fuelSum += inj;

      // ---- vilebrequin : J·α = Σ couples des bielles ± frottement sec (qui peut le retenir à l'arrêt)
      const free = w + (h * T) / J;
      const df = (h * fr) / J;
      const w1 = Math.abs(free) <= df ? 0 : free - Math.sign(free) * df;
      this.alpha = (w1 - w) / h;
      acc.friction += fr * Math.abs(0.5 * (w + w1)) * h;
      acc.gasWork += gas * w * h;
      acc.accessories += (this.alternatorTorque - this.starterTorque - this.crankAid) * w * h;
      this.gasSum += gas * h;
      psi += dpsi;
      w = w1;

      // ---- collecteur d'admission : alimenté par le papillon, vidé par les conduits
      const mdThr = massFlow(this.aThrottle, pUp, Tin, this.pm, Tin);
      this.airSum += mdThr * h;
      this.pm = clamp(this.pm + h * ((R_GAS * Tin) / th.plenumVolume) * (mdThr - sumRunner), 8e3, pTop);
      // ---- échappement : volume + silencieux (orifice) ; température = mélange pondéré par les masses
      const mdMuf = massFlow(exArea, this.pe, this.Te, exBack, bo ? this.Te : T_AMB);
      this.exSum += mdMuf * h;
      const mEx = (this.pe * th.exhaust.plenumVolume) / (R_GAS * this.Te);
      if (exIn > 0 && exInT > 0) this.Te += (exInT / exIn - this.Te) * clamp(exIn / (mEx + exIn), 0, 1);
      this.Te = clamp(this.Te + (T_AMB - this.Te) * (h / 1.5), 250, 1500);
      this.pe = clamp(this.pe + h * ((R_GAS * this.Te) / th.exhaust.plenumVolume) * (exIn / h - mdMuf), P_ATM * 0.9, 7e5);
    }
    this.psiNext = psi;
    this.gasMean = this.gasSum / dt;
    this.indicatedMean = this.gasMean;
    this.fuelFlowKgs = this.fuelSum / dt;
    this.airFlowKgs = this.airSum / dt;
    this.load = clamp(this.pm / P_ATM, 0, 1);
    bo?.step(dt, { air: Math.max(this.airFlowKgs, 0), exhaust: Math.max(this.exSum / dt, 0), Te: this.Te, pe: this.pe, omega: Math.abs(w), pedal: this.pedal, running: this.running });
    this.pmaxBar = Math.max(this.pmaxBar * Math.exp(-dt / 0.4), this.pStepMax / 1e5);
    const k = 1 - Math.exp(-dt / 0.35);
    for (const key of Object.keys(acc) as (keyof PowerBalance)[]) {
      this.work[key] += acc[key];
      this.power[key] += (acc[key] / dt - this.power[key]) * k;
    }
    this.netTorque = (s.inertia * (w - this.omega)) / dt + this.load0;
    return this.netTorque;
  }
  private alpha = 0; // rad/s², accélération du vilebrequin au sous-pas précédent

  /** Applique le couple réellement prélevé par l'embrayage ce pas-ci ; l'angle est celui où les gaz ont été calculés. */
  integrate(dt: number, clutchTorque: number): void {
    this.omega += (dt * (this.netTorque - clutchTorque)) / this.spec.inertia;
    this.load0 = clutchTorque;
    this.psi = wrap(this.psiNext, 4 * Math.PI);
    if (this.starter && this.running && this.rpm > this.spec.starterCutoffRpm) this.starter = false;
  }

  reset(): void {
    this.omega = this.psi = this.psiNext = this.alpha = this.load0 = 0;
    this.running = this.starter = this.ignition = false;
    this.starterTorque = this.alternatorTorque = this.crankAid = this.calm = 0;
    this.parked = false;
    this.ecuPowered = true;
    this.idleI = IDLE_0;
    this.idleOpen = this.idleSpark = this.slope = this.rpmBefore = 0;
    this.fuelCut = this.dfco = this.dead = false;
    this.health = 1;
    this.plugs.fill(true);
    this.knockRetard = this.knockCount = 0;
    this.indicatedMean = 0;
    this.pm = this.pe = P_ATM;
    this.Te = T_AMB;
    this.load = 1;
    this.fuelFlowKgs = this.airFlowKgs = 0;
    this.rail.reset();
    this.boost?.reset();
    this.Tin = T_AMB;
    this.dose = this.governor = 0;
    for (let c = 0; c < this.traces.length; c++) Object.assign(this.traces[c], newTrace());
    for (const k of Object.keys(this.power) as (keyof PowerBalance)[]) this.power[k] = 0;
    this.initCylinders();
  }

  snapshot(): EngineSnapshot {
    return { rpm: this.rpm, load: this.load, torque: this.netTorque, running: this.running, limiter: this.fuelCut };
  }
}
