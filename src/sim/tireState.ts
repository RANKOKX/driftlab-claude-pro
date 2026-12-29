import type { TireSpec } from '../vehicles/types';
import { clamp, interp, smoothstep, type Table } from './math';

const AMBIENT = 20;
const RUBBER_CP = 1800; // J/(kg·K)
const RUBBER_RHO = 1100; // kg/m³
const COLD_GAUGE_BAR = 2.1; // pression relative à 20 °C
/** Usure (mm) par MJ dissipé et par m² de bande de roulement : ~8 min de dérive continue pour user un pneu arrière. */
const WEAR_MM_PER_MJ_M2 = 0.4;
export const TREAD_NEW_MM = 7;
/** Température au montage : pneus légèrement préchauffés. */
export const TIRE_START_C = 50;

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
  speed: number; // m/s (air et roulement)
  inContact: boolean;
}

/**
 * État thermique et usure d'un pneu : surface de gomme (réagit en quelques secondes), carcasse + air enfermé (lente).
 * La moitié de la puissance de glissement chauffe le pneu, l'autre la route ; l'hystérésis de roulement chauffe la carcasse.
 * Pression par la loi des gaz parfaits à volume constant. Gomme usée : éclatement.
 */
export class TireState {
  surfC = TIRE_START_C;
  coreC = TIRE_START_C;
  treadMm = TREAD_NEW_MM;
  burst = false;
  slipPower = 0; // W, filtrée (affichage)
  private readonly area: number; // m², bande de roulement
  private readonly cSurf: number; // J/K, premier millimètre de gomme
  private readonly cCore: number;
  private readonly rr: number;

  constructor(spec: TireSpec) {
    this.area = 2 * Math.PI * spec.radius * spec.width;
    this.cSurf = this.area * 0.001 * RUBBER_RHO * RUBBER_CP;
    this.cCore = this.area * 0.009 * RUBBER_RHO * RUBBER_CP;
    this.rr = spec.rollingResistance;
  }

  /** Pression relative (bar) : P·V = n·R·T à volume constant. */
  get pressureBar(): number {
    if (this.burst) return 0;
    return (COLD_GAUGE_BAR + 1.013) * ((this.coreC + 273.15) / 293.15) - 1.013;
  }

  /** Température de contact instantanée (°C) : la surface plus l'échauffement éclair des aspérités qui glissent. */
  get flashC(): number {
    return this.surfC + 0.0032 * this.slipPower;
  }

  /** Facteur d'adhérence : température × pression × usure. */
  grip(): number {
    if (this.burst) return 0.45;
    const p = (this.pressureBar - 2.4) / 1.0;
    return interp(TIRE_MU_TEMP, this.surfC) * (1 - 0.05 * clamp(p * p, 0, 1)) * (0.8 + 0.2 * smoothstep(0, 1.2, this.treadMm));
  }

  update(dt: number, i: TireHeatInput): void {
    this.slipPower += (i.slipPower - this.slipPower) * (1 - Math.exp(-dt / 0.05));
    const q = 0.5 * i.slipPower;
    const roll = this.rr * i.fn * Math.abs(i.speed); // W, hystérésis
    const air = this.area * (10 + 3 * Math.abs(i.speed)) * (this.surfC - AMBIENT); // convection forcée : ≈ 55 W/(m²·K) à 15 m/s
    const road = i.inContact ? 35 * (this.surfC - AMBIENT) * clamp(Math.abs(i.speed) / 10, 0.1, 1) : 0; // W, conduction vers la route
    const cond = 90 * (this.surfC - this.coreC); // W, surface → carcasse
    this.surfC = clamp(this.surfC + ((q - air - road - cond) * dt) / this.cSurf, AMBIENT, 420);
    this.coreC = clamp(this.coreC + ((cond + roll - 4 * (this.coreC - AMBIENT)) * dt) / this.cCore, AMBIENT, 300);
    if (this.burst) return;
    const hot = 1 + 1.5 * smoothstep(120, 220, this.surfC);
    this.treadMm = Math.max(0, this.treadMm - (i.slipPower * dt * 1e-6 * WEAR_MM_PER_MJ_M2 * hot) / this.area);
    if (this.treadMm <= 0) this.burst = true;
  }

  reset(): void {
    this.surfC = this.coreC = TIRE_START_C;
    this.treadMm = TREAD_NEW_MM;
    this.burst = false;
    this.slipPower = 0;
  }
}
