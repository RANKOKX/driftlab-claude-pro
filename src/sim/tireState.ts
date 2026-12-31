import type { TireSpec } from '../vehicles/types';
import { clamp, interp, smoothstep, type Table } from './math';

const AMBIENT = 20;
const RUBBER_CP = 1800; // J/(kg·K)
const RUBBER_RHO = 1100; // kg/m³
const COLD_GAUGE_BAR = 2.1; // pression relative à 20 °C
const ATM = 1.013; // bar
const R_AIR = 287;
/** Usure (mm) par MJ dissipé et par m² de bande de roulement : ~8 min de dérive continue pour user un pneu arrière. */
const WEAR_MM_PER_MJ_M2 = 0.4;
export const TREAD_NEW_MM = 7;
/** Température au montage : pneus légèrement préchauffés. */
export const TIRE_START_C = 50;
/** Pression de référence (pneu neuf, au montage) : les raideurs de la fiche sont données pour elle. */
const REF_BAR = (COLD_GAUGE_BAR + ATM) * ((TIRE_START_C + 273.15) / 293.15) - ATM;
/** Part de la charge portée par le caoutchouc et les nappes eux-mêmes, sans air. */
const CARCASS = 0.15;

/** Adhérence relative selon la température de surface (°C) : gomme froide un peu dure, plage idéale 70–105 °C, gomme qui « graisse » au-delà. */
export const TIRE_MU_TEMP: Table = [
  [0, 0.9],
  [20, 0.94],
  [50, 0.99],
  [70, 1],
  [105, 1],
  [130, 0.95],
  [160, 0.86],
  [200, 0.75],
  [260, 0.62],
];

export interface TireHeatInput {
  /** Puissance de frottement au contact (W) : force × vitesse de glissement. */
  slipPower: number;
  fn: number; // N
  speed: number; // m/s, vitesse de roulement
  air?: number; // m/s, vent (par défaut : la vitesse de roulement)
  inContact: boolean;
  /** Écrasement radial (m). */
  deflection?: number;
  /** Eau sous le pneu (mm). */
  water?: number;
}

export type TireCondition = 'bon' | 'fuite' | 'sous-gonflé' | 'à plat' | 'déchiré' | 'jante nue';

/**
 * État d'un pneu : air enfermé (masse, température, donc pression), gomme (température, épaisseur) et carcasse. Un trou laisse sortir
 * l'air selon les lois de l'écoulement par un orifice ; moins d'air = pneu plus mou, qui s'écrase, chauffe, frotte et finit par se déchirer
 * jusqu'à la jante. La moitié de la puissance de glissement chauffe le pneu, l'autre la route.
 */
export class TireState {
  surfC = TIRE_START_C;
  coreC = TIRE_START_C;
  /** Flancs (°C) : ils se plient à chaque tour ; un pneu mou les fait chauffer en premier. */
  flankC = TIRE_START_C;
  treadMm = TREAD_NEW_MM;
  slipPower = 0; // W, filtrée (affichage)
  /** Air enfermé (kg) et section totale des trous (m²). */
  gas: number;
  hole = 0;
  /** Tenue de la carcasse : 1 = intacte, 0 = le pneu a quitté la jante. */
  carcass = 1;
  /** Jante voilée par un choc (0..1) : la roue bat. */
  rimBent = 0;
  /** Vient d'éclater ou de perdre un morceau : lu et remis à zéro par le rendu et le son. */
  bang = 0;
  /** Film d'eau entre la gomme et la route (0 à 1) : il la refroidit et empêche la fumée. */
  film = 0;
  /** Volume d'air (m³), hauteur de flanc jusqu'au crochet de jante (m), rayon de la jante nue (m). */
  readonly volume: number;
  readonly sidewall: number;
  readonly rimRadius: number;
  private readonly gas0: number;
  private readonly area: number; // m², bande de roulement
  private readonly cSurf: number; // J/K, premier millimètre de gomme
  private readonly cCore: number;
  private readonly rr: number;
  private readonly temps: Table;
  private readonly wear: number;

  /** @param extra pression ajoutée ou retirée à froid (bar). */
  constructor(private readonly spec: TireSpec, extra = 0) {
    this.area = 2 * Math.PI * spec.radius * spec.width;
    this.cSurf = this.area * 0.001 * RUBBER_RHO * RUBBER_CP;
    this.cCore = this.area * 0.009 * RUBBER_RHO * RUBBER_CP;
    this.rr = spec.rollingResistance;
    this.temps = spec.compound?.temps ?? TIRE_MU_TEMP;
    this.wear = spec.compound?.wear ?? 1;
    this.rimRadius = (spec.rimDiameter * 0.0254) / 2 + 0.008;
    this.sidewall = spec.radius - this.rimRadius;
    this.volume = Math.PI * (spec.radius ** 2 - this.rimRadius ** 2) * spec.width * 0.85;
    this.gas0 = ((COLD_GAUGE_BAR + extra + ATM) * 1e5 * this.volume) / (R_AIR * 293.15);
    this.gas = this.gas0;
  }

  /** Pression relative (bar) : P = m·R·T / V. */
  get pressureBar(): number {
    return Math.max(0, (this.gas * R_AIR * (this.coreC + 273.15)) / this.volume / 1e5 - ATM);
  }

  /** Raideur relative du pneu : l'air porte l'essentiel, la carcasse le reste. */
  get stiffness(): number {
    return (CARCASS + (1 - CARCASS) * (this.pressureBar / REF_BAR)) * (0.35 + 0.65 * this.carcass);
  }

  get flat(): boolean {
    return this.pressureBar < 0.35;
  }

  /** Éclaté ou vidé d'un coup. L'écrire à `true` fait éclater le pneu. */
  get burst(): boolean {
    return this.hole > 1e-3 || this.carcass <= 0;
  }
  set burst(on: boolean) {
    if (on) this.blowout();
  }

  /** Rayon à vide : pneu entier, en lambeaux, ou jante nue. */
  get radius(): number {
    return this.carcass > 0 ? this.spec.radius - (this.carcass < 0.4 ? 0.35 * this.sidewall * (1 - this.carcass / 0.4) : 0) : this.rimRadius;
  }

  get condition(): TireCondition {
    if (this.carcass <= 0) return 'jante nue';
    if (this.carcass < 0.5) return 'déchiré';
    if (this.flat) return 'à plat';
    if (this.pressureBar < 1.6) return 'sous-gonflé';
    return this.hole > 0 ? 'fuite' : 'bon';
  }

  /** Température de contact instantanée (°C) : la surface plus l'échauffement éclair des aspérités qui glissent. */
  get flashC(): number {
    return this.surfC + 0.0032 * this.slipPower * (1 - 0.72 * this.film);
  }

  /** Perce la bande de roulement : `mm2` = section de passage de l'air (clou resté en place ≈ 1 mm², pointe creuse de herse ≈ 20 mm²). */
  puncture(mm2: number): void {
    if (this.carcass <= 0) return;
    this.hole += mm2 * 1e-6;
  }

  /** Éclatement : une déchirure de quelques dizaines de cm², l'air sort en moins d'un dixième de seconde. */
  blowout(): void {
    if (this.burst) return;
    this.hole += 4e-3;
    this.carcass = Math.min(this.carcass, 0.8);
    this.bang = 1;
  }

  /** Roue neuve. */
  replace(): void {
    this.reset();
  }

  /** Effort radial (N) pour un écrasement donné : gonflé il est souple, à plat il s'écrase jusqu'à ce que la jante appuie sur la gomme. */
  radialForce(pen: number): { total: number; rim: number } {
    if (this.carcass <= 0) return { total: 1.4e6 * pen, rim: 1.4e6 * pen };
    const room = this.sidewall * 0.86;
    const rim = pen > room ? 1.6e6 * (pen - room) : 0;
    return { total: this.spec.vertStiffness * this.stiffness * pen + rim, rim };
  }

  /** Résistance au roulement multipliée quand le flanc se plie beaucoup. */
  rolling(deflection: number): number {
    if (this.carcass <= 0) return 3;
    const x = clamp(deflection / this.sidewall, 0, 1.1);
    return 1 + 12 * Math.pow(Math.max(0, x - 0.2), 1.5);
  }

  /** Souplesse latérale et longitudinale : un pneu mou doit glisser davantage avant de tirer. */
  get softness(): number {
    return 1 + 1.6 * clamp(1 - this.pressureBar / REF_BAR, 0, 1);
  }

  /** Facteur d'adhérence : température × pression × usure ; à plat ou sur la jante, il s'effondre. */
  grip(): number {
    if (this.carcass <= 0) return 0.34;
    const bar = this.pressureBar;
    const p = (bar - 2.4) / 1.0;
    const air = 1 - 0.05 * clamp(p * p, 0, 1);
    const limp = 0.45 + 0.55 * smoothstep(0.1, 1.5, bar);
    return interp(this.temps, this.surfC) * air * limp * (0.8 + 0.2 * smoothstep(0, 1.2, this.treadMm)) * (0.7 + 0.3 * this.carcass);
  }

  update(dt: number, i: TireHeatInput): void {
    this.slipPower += (i.slipPower - this.slipPower) * (1 - Math.exp(-dt / 0.05));
    const defl = i.deflection ?? 0;
    const v = Math.abs(i.speed);
    const q = 0.5 * i.slipPower;
    const roll = this.rr * this.rolling(defl) * i.fn * v; // W, hystérésis : elle explose quand le flanc se plie
    const wind = Math.max(v, Math.abs(i.air ?? 0));
    const air = this.area * (10 + 3 * wind) * (this.surfC - AMBIENT); // convection forcée : ≈ 55 W/(m²·K) à 15 m/s
    const road = i.inContact ? 35 * (this.surfC - AMBIENT) * clamp(v / 10, 0.1, 1) : 0; // W, conduction vers la route
    const cond = 90 * (this.surfC - this.coreC); // W, surface → carcasse
    this.film = i.inContact ? clamp((i.water ?? 0) / 0.4, 0, 1) : this.film * Math.exp(-dt / 0.3);
    const water = this.area * this.film * (60 + 22 * v) * (this.surfC - AMBIENT); // W, eau projetée sur la bande de roulement
    this.surfC = clamp(this.surfC + ((q - air - road - cond - water) * dt) / this.cSurf, AMBIENT, 420);
    this.coreC = clamp(this.coreC + ((cond + roll - (4 + 0.25 * v) * (this.coreC - AMBIENT) * (this.flat ? 1.5 : 1)) * dt) / this.cCore, AMBIENT, 300);
    this.flankC = clamp(this.flankC + ((0.7 * roll - (3 + 1.1 * wind) * (this.flankC - AMBIENT) - 6 * (this.flankC - this.coreC)) * dt) / 3400, AMBIENT, 400);
    if (this.hole > 0) this.leak(dt);
    if (this.carcass <= 0) return;
    // gomme : usée jusqu'à la toile, ou cuite, elle éclate
    const hot = 1 + 1.5 * smoothstep(120, 220, this.surfC);
    this.treadMm = Math.max(0, this.treadMm - (i.slipPower * dt * 1e-6 * WEAR_MM_PER_MJ_M2 * hot * this.wear) / this.area);
    if (!this.burst && (this.treadMm <= 0 || this.flankC > 165)) this.blowout();
    // rouler à plat cisaille les flancs entre la jante et la route : environ 600 m à vitesse modérée, moins si le pneu brûle
    const x = defl / this.sidewall;
    if (x > 0.55 && i.inContact) {
      const before = this.carcass;
      const rate = (v * (x - 0.45) * 1.8 * (1 + smoothstep(110, 200, this.flankC) * 2) + i.slipPower * 1.2e-4) / 620;
      this.carcass = Math.max(0, this.carcass - rate * dt);
      // des lambeaux se détachent par paliers
      if (Math.ceil(this.carcass * 8) !== Math.ceil(before * 8)) this.bang = Math.max(this.bang, 0.35);
      if (this.carcass <= 0) this.bang = 1;
    }
  }

  /** Sculptures qui restent pour évacuer l'eau (mm), et adhérence propre à cette gomme sur le sol rencontré. */
  get grooves(): number {
    return this.treadMm * (this.spec.compound?.grooves ?? 1);
  }
  suits(hard: boolean, waterMm: number): number {
    const c = this.spec.compound;
    if (!c) return 1;
    return hard ? 1 + (c.wet - 1) * Math.min(1, waterMm / 0.35) : c.loose;
  }

  /** Débit massique par l'orifice : sonique tant que la pression dépasse environ 1,9 fois l'atmosphère, puis de plus en plus lent. */
  private leak(dt: number): void {
    const T = this.coreC + 273.15;
    const n = this.hole > 1e-4 ? 12 : 1;
    for (let k = 0; k < n; k++) {
      const p0 = (this.gas * R_AIR * T) / this.volume;
      const pr = (ATM * 1e5) / p0;
      if (pr >= 0.9999) break;
      const g = 1.4;
      const psi = pr < 0.528 ? 0.6847 : Math.sqrt(((2 * g) / (g - 1)) * (Math.pow(pr, 2 / g) - Math.pow(pr, (g + 1) / g)));
      const m = (0.8 * this.hole * p0 * psi) / Math.sqrt(R_AIR * T);
      const floor = (ATM * 1e5 * this.volume) / (R_AIR * T);
      this.gas = Math.max(floor, this.gas - (m * dt) / n);
    }
  }

  reset(): void {
    this.surfC = this.coreC = this.flankC = TIRE_START_C;
    this.treadMm = TREAD_NEW_MM;
    this.gas = this.gas0;
    this.hole = 0;
    this.carcass = 1;
    this.rimBent = 0;
    this.bang = 0;
    this.slipPower = 0;
  }
}
