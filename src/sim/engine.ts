import type { EngineSpec, ValveSpec } from '../vehicles/types';
import { DEG, RAD_TO_RPM, TAU, clamp, interp, wrap } from './math';

export const R_GAS = 287; // J/(kg·K), air
export const P_ATM = 101325;
export const T_AMB = 293;
export const LHV = 43e6; // J/kg, essence
export const AFR_STOICH = 14.7;
const MIN_DT = 2.5e-4; // s : pas de sous-intégration maximal (résonance des conduits d'admission)
const MAX_DTHETA = 2 * DEG; // pas de sous-intégration maximal en angle de vilebrequin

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

interface Cyl {
  m: number; // kg, masse de gaz dans le cylindre
  T: number; // K
  p: number; // Pa
  mFuel: number; // kg, carburant non brûlé
  portP: number; // Pa, pression dans le conduit d'admission devant la soupape
  runnerQ: number; // kg/s, débit dans le conduit (de l'admission commune vers le port)
  burnActive: boolean;
  burnQ: number; // J, énergie totale à libérer
  burnFuel: number; // kg de carburant brûlé par cet allumage
  burnPhi0: number; // °, début de combustion
  burnDur: number; // °, durée 0-100 %
  xbPrev: number;
  gasTorque: number; // N·m, dernier couple de gaz (rendu / télémétrie)
}

export interface EngineSnapshot {
  rpm: number;
  load: number;
  torque: number;
  running: boolean;
  limiter: boolean;
}

/**
 * Moteur thermodynamique à 4 cylindres résolu à l'angle de vilebrequin (sous-pas ≤ 2°).
 * Chaîne : pédale → angle de papillon → débit d'air (orifice compressible) → collecteur d'admission (volume) → conduits (inertie du gaz)
 * → soupapes (levées de came) → cylindre (1re loi, gaz parfait) → injection proportionnelle à l'air réellement admis (λ) → allumage
 * (avance) → dégagement de chaleur de Wiebe → pertes aux parois (Woschni) → pression → force sur le piston → couple sur le vilebrequin
 * par la bielle-manivelle exacte (+ inertie des masses alternatives) → collecteur et ligne d'échappement (contre-pression).
 * Le pompage, le frein moteur, le ralenti irrégulier et la forme de la courbe de couple RÉSULTENT de ce calcul ; aucune courbe de couple
 * n'est utilisée (la courbe de la fiche ne sert que de cible de calage dans les tests).
 */
export class Engine {
  readonly spec: EngineSpec;
  readonly kin: SliderCrank;
  private readonly firingIndex: number[];
  readonly cyl: Cyl[] = [];

  omega = 0; // rad/s
  /** Angle de cycle 0..4π (vilebrequin : 2 tours par cycle). */
  psi = 0;
  ignition = false;
  /** Démarreur commandé (clé tournée). Le couple réel vient du circuit électrique : `starterTorque`. */
  starter = false;
  /** Couple du démarreur (N·m) fourni par le circuit électrique ce pas. */
  starterTorque = 0;
  /** Couple résistant de l'alternateur (N·m) ce pas. */
  alternatorTorque = 0;
  /** Calculateur alimenté (tension batterie suffisante). */
  ecuPowered = true;
  running = false;
  fuelCut = false;
  dfco = false; // coupure d'injection en décélération
  pedal = 0; // commande d'accélérateur 0..1
  /** Pression collecteur / pression atmosphérique (0 = vide, 1 = pleine charge). */
  load = 0;
  idleOpen = 0;
  private idleI = 0;
  netTorque = 0;
  gasMean = 0; // couple de gaz moyen (pompage inclus) sur le pas
  indicatedMean = 0;
  fuelStarved = false;
  dead = false;

  // état du circuit d'air et d'échappement
  pm = P_ATM; // Pa, collecteur d'admission
  pe = P_ATM; // Pa, collecteur d'échappement
  Te = T_AMB; // K
  throttleAngle = 0; // °
  private aThrottle = 0;
  fuelRatio = 0; // kg de carburant par kg d'air
  sparkAdv = 0; // ° avant PMH
  /** Impose l'avance (° avant PMH) au lieu de la cartographie : banc d'essai uniquement. */
  sparkOverride: number | null = null;
  lambda = 1;
  volEff = 0.3;
  fuelFlowKgs = 0;
  airFlowKgs = 0;
  /** Pression maximale de cylindre sur les derniers instants (bar), avec décroissance lente : télémétrie et alerte de cliquetis. */
  pmaxBar = 0;
  private pStepMax = 0;
  private fuelSum = 0;
  private airSum = 0;
  private gasSum = 0;
  private inertSum = 0;

  constructor(spec: EngineSpec) {
    this.spec = spec;
    this.kin = new SliderCrank(spec);
    this.firingIndex = [];
    spec.firingOrder.forEach((cyl, k) => (this.firingIndex[cyl - 1] = k));
    this.initCylinders();
  }

  private initCylinders(): void {
    this.cyl.length = 0;
    for (let c = 0; c < this.spec.cylinders; c++) {
      const V = this.kin.volume(wrap(this.psi - this.fireOffset(c), TAU));
      this.cyl.push({ m: (P_ATM * V) / (R_GAS * T_AMB), T: T_AMB, p: P_ATM, mFuel: 0, portP: P_ATM, runnerQ: 0, burnActive: false, burnQ: 0, burnFuel: 0, burnPhi0: 0, burnDur: 60, xbPrev: 0, gasTorque: 0 });
    }
  }

  get rpm(): number {
    return this.omega * RAD_TO_RPM;
  }

  /** Cible de calage (N·m, couple net pleine charge) lue dans la fiche : sert aux tests, jamais au calcul. */
  targetTorque(rpm: number): number {
    return interp(this.spec.torqueCurve, rpm);
  }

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

  /** Angle de cycle du cylindre c en degrés (0 = PMH d'allumage, 0..720) : sert aux soupapes et à la came. */
  cylinderPhaseDeg(c: number): number {
    return wrap(this.psi - this.fireOffset(c), 2 * TAU) / DEG;
  }

  intakeLift(c: number): number {
    const v = this.spec.thermo.intakeValve;
    return valveLift(this.cylinderPhaseDeg(c), v.open, v.close, v.maxLift);
  }

  exhaustLift(c: number): number {
    const v = this.spec.thermo.exhaustValve;
    return valveLift(this.cylinderPhaseDeg(c), v.open, v.close, v.maxLift);
  }

  /** Avance à l'allumage (° avant PMH) : cartographie pleine charge en fonction du régime, majorée à charge partielle. */
  sparkAdvanceFor(rpm: number, load: number): number {
    const sp = this.spec.thermo.spark;
    if (!this.running) return 6; // avance faible au lancement
    const light = clamp((rpm - 1000) / 800, 0, 1) * sp.lightLoadGain * (1 - clamp(load, 0, 1));
    return clamp(interp(sp.map, rpm) + light, 4, 45);
  }

  get exhaustTempC(): number {
    return this.Te - 273.15;
  }

  /** Pression indiquée moyenne effective d'un cylindre (bar) ≈ couple de gaz moyen × 4π / cylindrée (pour la télémétrie). */
  get imepBar(): number {
    const vd = this.kin.vSwept * this.spec.cylinders;
    return (this.gasMean * 4 * Math.PI) / vd / 1e5;
  }

  private substep(h: number, psi: number, dpsi: number, fire: boolean, omega: number): void {
    const th = this.spec.thermo;
    const kin = this.kin;
    const iv = th.intakeValve;
    const ev = th.exhaustValve;
    const rpmK = (omega * RAD_TO_RPM) / 1000;
    const rhoM = Math.max(this.pm, 1e3) / (R_GAS * T_AMB);
    const bore = this.spec.bore;
    const Sp = 2 * this.spec.stroke * ((omega * RAD_TO_RPM) / 60);
    const dpsiDeg = dpsi / DEG;
    let sumRunner = 0;
    let exIn = 0;
    let exInT = 0;
    let gas = 0;
    let inert = 0;
    const mRec = this.spec.reciprocatingMass;
    const w2 = omega * omega;
    const hc = kin.vClear / kin.area;

    for (let c = 0; c < this.cyl.length; c++) {
      const cy = this.cyl[c];
      const phi0 = wrap(psi - this.fireOffset(c), 2 * TAU);
      const phiDeg0 = phi0 / DEG;
      const phiDegM = wrap(phi0 + 0.5 * dpsi, 2 * TAU) / DEG;
      const th0 = wrap(phi0, TAU);
      const thM = wrap(phi0 + 0.5 * dpsi, TAU);
      const th1 = wrap(phi0 + dpsi, TAU);
      const V0 = kin.volume(th0);
      const V1 = kin.volume(th1);

      // soupapes et débits (positif = vers l'intérieur pour l'admission, vers l'extérieur pour l'échappement)
      const Ai = valveArea(iv, valveLift(phiDegM, iv.open, iv.close, iv.maxLift));
      const Ae = valveArea(ev, valveLift(phiDegM, ev.open, ev.close, ev.maxLift));
      let dmIn = Ai > 0 ? massFlow(Ai, cy.portP, T_AMB, cy.p, cy.T) * h : 0;
      let dmOut = Ae > 0 ? massFlow(Ae, cy.p, cy.T, this.pe, this.Te) * h : 0;
      // jamais plus que 40 % de ce qui égalise les pressions (stabilité de l'intégration explicite)
      const capIn = (0.4 * Math.abs(cy.portP - cy.p) * Math.min(V0, th.runner.portVolume)) / (R_GAS * Math.max(cy.T, 250));
      const capOut = (0.4 * Math.abs(cy.p - this.pe) * Math.min(V0, th.exhaust.plenumVolume)) / (R_GAS * Math.max(cy.T, 250));
      dmIn = clamp(dmIn, -capIn, capIn);
      dmOut = clamp(dmOut, -capOut, capOut);
      // le refoulement et l'échappement emportent du carburant non brûlé proportionnellement
      if (dmIn < 0) cy.mFuel = Math.max(0, cy.mFuel * (1 + dmIn / Math.max(cy.m, 1e-9)));
      if (dmOut > 0) cy.mFuel = Math.max(0, cy.mFuel * (1 - dmOut / Math.max(cy.m, 1e-9)));
      // injection : carburant ajouté à l'air réellement admis (rapport imposé par le calculateur)
      const dmf = dmIn > 0 ? dmIn * this.fuelRatio : 0;
      cy.mFuel += dmf;
      if (dmIn > 0) this.airSum += 0; // l'air consommé est mesuré au papillon (débit d'air entrant)
      this.fuelSum += dmf;

      // allumage : à φ = 720 − avance, si le mélange est dans la plage inflammable
      if (fire) {
        const phiS = 720 - this.sparkAdv;
        if (phiDeg0 < phiS && phiDeg0 + dpsiDeg >= phiS) {
          const mAir = 0.935 * (cy.m - cy.mFuel);
          const burnable = Math.min(cy.mFuel, mAir / AFR_STOICH);
          const lam = cy.mFuel > 1e-12 ? mAir / (cy.mFuel * AFR_STOICH) : 99;
          if (burnable > 1e-9 && lam < 1.7) {
            cy.burnActive = true;
            cy.burnFuel = burnable;
            cy.burnQ = burnable * LHV * th.combustion.efficiency;
            cy.burnPhi0 = phiS + th.combustion.ignitionDelay;
            cy.burnDur = th.combustion.burnBase + th.combustion.burnPerKrpm * rpmK; // ° pour 0 → 100 % (Wiebe a = 5, m = 2 : x50 ≈ 0,52 × durée)
            cy.xbPrev = 0;
            this.lambda += (lam - this.lambda) * 0.2;
          }
        }
      }
      // fermeture de la soupape d'admission : rendement volumétrique de ce cylindre
      if (phiDeg0 < iv.close && phiDeg0 + dpsiDeg >= iv.close) {
        const ve = (cy.m - cy.mFuel) / ((P_ATM * kin.vSwept) / (R_GAS * T_AMB));
        this.volEff += (ve - this.volEff) * 0.25;
      }

      // dégagement de chaleur (Wiebe)
      let dQc = 0;
      if (cy.burnActive) {
        const u = (phiDegM < 360 ? phiDegM + 720 : phiDegM) - cy.burnPhi0;
        const x = u <= 0 ? 0 : 1 - Math.exp(-5 * Math.pow(Math.min(u / cy.burnDur, 1.5), 3));
        const dx = Math.max(x - cy.xbPrev, 0);
        dQc = cy.burnQ * dx;
        cy.mFuel = Math.max(0, cy.mFuel - cy.burnFuel * dx);
        cy.xbPrev = x;
        if (x > 0.9995 || u > 3 * cy.burnDur) cy.burnActive = false;
      }

      // pertes thermiques aux parois (Woschni simplifié)
      const A = 2 * kin.area + Math.PI * bore * (hc + kin.drop(th0));
      const w = 2.28 * Sp;
      const hCoef = 3.26 * Math.pow(bore, -0.2) * Math.pow(Math.max(cy.p, 1e4) / 1000, 0.8) * Math.pow(cy.T, -0.55) * Math.pow(Math.max(w, 0.1), 0.8) * th.combustion.heatTransfer;
      const dQht = Math.max(hCoef * A * (cy.T - th.combustion.wallTemp) * h, -50);

      // première loi : d(m·cv·T) = dQ - p·dV + h_in·dm_in - h_out·dm_out
      const gam = clamp(1.4 - 8e-5 * (cy.T - 300), 1.22, 1.4);
      const cv = R_GAS / (gam - 1);
      const cp = gam * cv;
      const mNew = Math.max(cy.m + dmIn - dmOut + dmf, 1e-9);
      const hIn = dmIn >= 0 ? cp * T_AMB : cp * cy.T;
      const hOut = dmOut >= 0 ? cp * cy.T : cp * this.Te;
      const dU = dQc - dQht - cy.p * (V1 - V0) + hIn * dmIn - hOut * dmOut + cv * T_AMB * dmf;
      cy.T = clamp((cy.m * cv * cy.T + dU) / (mNew * cv), 200, 3800);
      cy.m = mNew;
      cy.p = (cy.m * R_GAS * cy.T) / V1;
      if (cy.p > this.pStepMax) this.pStepMax = cy.p;

      // couple : force des gaz sur le piston (pression côté carter 1 bar) × bras de levier exact + inertie des masses alternatives
      const Tg = (cy.p - 1e5) * kin.area * kin.dDrop(thM);
      cy.gasTorque = Tg;
      gas += Tg;
      inert -= mRec * w2 * kin.d2Drop(thM) * kin.dDrop(thM);

      // conduit d'admission : le gaz a une inertie (L/A) ; le port est un volume
      const ar = th.runner.area;
      const u = cy.runnerQ / (rhoM * ar);
      const dpLoss = 0.5 * rhoM * th.runner.lossCoeff * u * Math.abs(u);
      cy.runnerQ += h * (ar / th.runner.length) * (this.pm - cy.portP - dpLoss);
      cy.portP = clamp(cy.portP + h * ((R_GAS * T_AMB) / th.runner.portVolume) * (cy.runnerQ - dmIn / h), 8e3, 3e5);
      sumRunner += cy.runnerQ;

      if (dmOut !== 0) {
        exIn += dmOut;
        if (dmOut > 0) exInT += dmOut * cy.T;
      }
    }

    // collecteur d'admission : volume alimenté par le papillon, vidé par les conduits
    const mdThr = massFlow(this.aThrottle, P_ATM - 1500, T_AMB, this.pm, T_AMB);
    this.airSum += mdThr * h;
    this.pm = clamp(this.pm + h * ((R_GAS * T_AMB) / th.plenumVolume) * (mdThr - sumRunner), 8e3, P_ATM);

    // échappement : volume + silencieux (orifice) ; température = mélange pondéré par les masses
    const mdMuf = massFlow(th.exhaust.mufflerArea, this.pe, this.Te, P_ATM, T_AMB);
    const mEx = (this.pe * th.exhaust.plenumVolume) / (R_GAS * this.Te);
    if (exIn > 0) this.Te += (exInT / exIn - this.Te) * clamp(exIn / (mEx + exIn), 0, 1);
    this.Te = clamp(this.Te + (T_AMB - this.Te) * (h / 1.5), 250, 1500);
    this.pe = clamp(this.pe + h * ((R_GAS * this.Te) / th.exhaust.plenumVolume) * (exIn / h - mdMuf), P_ATM * 0.9, 5e5);

    this.gasSum += gas;
    this.inertSum += inert;
  }

  /**
   * Couple net au volant moteur pendant ce pas (N·m), avant embrayage : résolution de tous les cylindres, du circuit d'air et de
   * l'échappement par sous-pas en angle, puis frottements et démarreur. Met aussi à jour ralenti, limiteur et états de démarrage.
   */
  computeNetTorque(dt: number): number {
    const s = this.spec;
    const th = s.thermo;
    const rpm = this.rpm;

    // Le moteur démarre dès que son régime (lancé par le démarreur OU entraîné par les roues) dépasse le régime de démarrage, avec
    // carburant et allumage : aucune différence entre démarreur et démarrage à l'élan.
    const canFire = this.ignition && this.ecuPowered && !this.dead && !this.fuelStarved;
    if (canFire && !this.running && rpm > s.startedRpm) this.running = true;
    if (this.running && (!canFire || rpm < s.stallRpm)) this.running = false;

    if (rpm > s.limiterRpm) this.fuelCut = true;
    else if (rpm < s.limiterRpm - s.limiterHysteresis) this.fuelCut = false;
    // coupure d'injection en décélération : pied levé au-dessus de 1 500 tr/min, reprise sous 1 150
    if (!this.dfco && this.running && this.pedal < 0.02 && rpm > 1500) this.dfco = true;
    else if (this.dfco && (this.pedal > 0.05 || rpm < 1150 || !this.running)) this.dfco = false;

    // régulation de ralenti (PI sur le régime) : agit sur la section du by-pass d'air
    if (this.running) {
      const err = s.idleRpm - rpm;
      this.idleI = clamp(this.idleI + 0.0006 * err * dt, 0, 0.12);
      this.idleOpen = clamp(this.idleI + 0.0004 * err, 0, 0.2);
    } else {
      this.idleI = 0;
      this.idleOpen = 0;
    }

    // papillon motorisé : angle fonction de la pédale (cartographie progressive)
    const pedalMap = Math.pow(clamp(this.pedal, 0, 1), th.throttle.pedalExponent);
    const theta = th.throttle.minAngleDeg + (88 - th.throttle.minAngleDeg) * pedalMap;
    this.throttleAngle = theta;
    const aBore = (Math.PI * th.throttle.bore * th.throttle.bore) / 4;
    const aPlate = aBore * (1 - Math.cos(theta * DEG));
    this.aThrottle = th.throttle.cd * (aPlate + th.throttle.leakArea + (this.idleOpen / 0.2) * th.throttle.iacMaxArea);

    // calculateur : injection (λ), avance
    const fire = canFire && rpm >= 90 && !this.fuelCut && !this.dfco; // injection et allumage dès 90 tr/min : lancé ou entraîné
    let lambdaTarget = 1;
    if (this.load > 0.9) lambdaTarget = 1 + (th.combustion.lambdaWot - 1) * clamp((this.load - 0.9) / 0.08, 0, 1);
    if (!this.running) lambdaTarget = 0.8; // enrichissement au lancement
    this.fuelRatio = fire ? 1 / (AFR_STOICH * lambdaTarget) : 0;
    this.sparkAdv = this.sparkOverride ?? this.sparkAdvanceFor(rpm, this.load);

    // sous-pas en angle
    const omega = this.omega;
    const n = Math.max(1, Math.ceil(Math.max((omega * dt) / MAX_DTHETA, dt / MIN_DT)));
    const h = dt / n;
    const dpsi = omega * h;
    this.gasSum = 0;
    this.inertSum = 0;
    this.fuelSum = 0;
    this.airSum = 0;
    this.pStepMax = 0;
    let psi = this.psi;
    for (let k = 0; k < n; k++) {
      this.substep(h, psi, dpsi, fire, omega);
      psi = wrap(psi + dpsi, 2 * TAU);
    }
    this.gasMean = this.gasSum / n;
    this.indicatedMean = this.gasMean;
    this.fuelFlowKgs = this.fuelSum / dt;
    this.airFlowKgs = this.airSum / dt;
    this.load = clamp(this.pm / P_ATM, 0, 1);
    this.pmaxBar = Math.max(this.pmaxBar * Math.exp(-dt / 0.4), this.pStepMax / 1e5);

    let t = this.gasMean + this.inertSum / n - this.frictionTorque(rpm);
    t += this.starterTorque - this.alternatorTorque;
    this.netTorque = t;
    return t;
  }

  /** Intègre le régime et l'angle moteur ; `clutchTorque` est le couple prélevé par l'embrayage. */
  integrate(dt: number, clutchTorque: number): void {
    const prev = this.omega;
    this.omega += (dt * (this.netTorque - clutchTorque)) / this.spec.inertia;
    if (this.omega < 0) this.omega = 0; // pas de rotation inverse
    this.psi = wrap(this.psi + 0.5 * (prev + this.omega) * dt, 4 * Math.PI);
    if (this.starter && this.running && this.rpm > this.spec.starterCutoffRpm) this.starter = false;
  }

  reset(): void {
    this.omega = 0;
    this.psi = 0;
    this.running = false;
    this.starter = false;
    this.ignition = false;
    this.starterTorque = this.alternatorTorque = 0;
    this.ecuPowered = true;
    this.idleI = 0;
    this.idleOpen = 0;
    this.fuelCut = false;
    this.dfco = false;
    this.fuelStarved = false;
    this.dead = false;
    this.indicatedMean = 0;
    this.pm = P_ATM;
    this.pe = P_ATM;
    this.Te = T_AMB;
    this.load = 1;
    this.fuelFlowKgs = this.airFlowKgs = 0;
    this.initCylinders();
  }

  snapshot(): EngineSnapshot {
    return { rpm: this.rpm, load: this.load, torque: this.netTorque, running: this.running, limiter: this.fuelCut };
  }
}
