import type { BoostSpec } from '../vehicles/types';
import { R_AIR } from './gas';
import { TAU, clamp } from './math';

const P0 = 101325;
const T0 = 293;
const CP = 1005;
const RHO0 = P0 / (R_AIR * T0);
const K = 0.2857; // (γ−1)/γ de l'air
const KE = 0.248; // (γ−1)/γ des gaz d'échappement
const PSI0 = 0.72; // travail fourni par la roue à débit nul, en part de U²
const MU = 0.62; // chute de ce travail au débit maximal

/** Ce que le compresseur échange avec le moteur pendant un pas. */
export interface BoostIn {
  /** Air avalé par le papillon (kg/s) et gaz qui traversent la turbine (kg/s, soupape de décharge comprise). */
  air: number;
  exhaust: number;
  Te: number; // K
  pe: number; // Pa, avant turbine
  omega: number; // vilebrequin (rad/s)
  pedal: number;
  running: boolean;
}

/**
 * Suralimentation. Turbo : les gaz d'échappement se détendent dans la turbine, qui lance la roue de compresseur (équation d'Euler : la pression
 * croît comme le carré de la vitesse en bout de pale). Rien n'est minuté : le temps de réponse est celui qu'il faut pour lancer l'arbre.
 * Compresseur mécanique : une pompe volumétrique entraînée par le vilebrequin, qui lui prend sa puissance.
 */
export class Booster {
  /** Pression et température de l'air avant le papillon, après l'échangeur. */
  p = P0;
  T = T0;
  /** Arbre de turbo (rad/s) ; pour un compresseur mécanique, vitesse des rotors. */
  omega = 0;
  /** Ouverture de la soupape de décharge (0..1) et contre-pression après la turbine (Pa). */
  gate = 0;
  back = P0;
  /** Section offerte aux gaz d'échappement (m²) : turbine plus soupape de décharge. */
  area: number;
  /** Couple pris au vilebrequin (N·m), puissance de la turbine et du compresseur (W), rendement. */
  drag = 0;
  turbine = 0;
  compressor = 0;
  /** Air soufflé dehors par la soupape de décompression (0..1) : c'est le « pschitt » au lâcher de pédale. */
  vent = 0;
  target = P0;
  /** Pression la plus haute permise à ce régime (Pa) : référence de la pleine charge pour le calculateur. */
  ceiling = P0;

  constructor(readonly spec: BoostSpec, private readonly mufflerArea: number) {
    this.area = spec.turbineArea;
  }

  /** Suralimentation relative (bar). */
  get bar(): number {
    return (this.p - P0) / 1e5;
  }
  get rpm(): number {
    return (this.omega * 60) / TAU;
  }

  /** Pression visée par le calculateur : pied levé, le turbo n'est pas sollicité. */
  private wanted(i: BoostIn): number {
    const s = this.spec;
    const rpm = (i.omega * 60) / TAU;
    const x = clamp((i.pedal - 0.3) / 0.5, 0, 1);
    const fall = 1 - s.taper * clamp((rpm - s.taperFrom) / 2000, 0, 1);
    this.ceiling = P0 * (1 + (s.maxRatio - 1) * fall);
    return P0 + (this.ceiling - P0) * x * x * (3 - 2 * x);
  }

  step(dt: number, i: BoostIn): void {
    const s = this.spec;
    this.target = this.wanted(i);
    const h = dt / 4;
    this.turbine = this.compressor = 0;
    for (let k = 0; k < 4; k++) {
      const flow = s.kind === 'turbo' ? this.turbo(h, i) : this.blower(i);
      // conduite et échangeur : un volume que le compresseur remplit et que le papillon vide
      const open = this.p > this.target + 2.2e4 && i.pedal < 0.25 ? 1 : 0;
      this.vent += (open - this.vent) * 0.25;
      const out = i.air + this.vent * 2.2e-6 * (this.p - P0);
      this.p = clamp(this.p + ((h * R_AIR * this.T) / s.volume) * (flow - out), P0 * 0.93, P0 * 4.6);
    }
    this.turbine /= 4;
    this.compressor /= 4;
    this.drag = s.kind === 'turbo' ? 0 : this.compressor / 0.94 / Math.max(i.omega, 60);
  }

  /** Roue de compresseur : débit que laisse passer la contre-pression actuelle, à la vitesse actuelle. */
  private turbo(h: number, i: BoostIn): number {
    const s = this.spec;
    const n = s.count;
    const U = Math.max(this.omega * s.wheel, 1);
    const pr = Math.max(this.p / P0, 1);
    const choke = s.flow * (U / 420); // kg/s par turbo : la roue avale d'autant plus qu'elle tourne vite
    const x0 = clamp(i.air / n / Math.max(choke, 1e-4), 0, 1);
    const eta = clamp(0.77 - 0.55 * (x0 - 0.62) ** 2, 0.5, 0.78);
    const need = ((Math.pow(pr, K) - 1) * CP * T0) / (eta * U * U);
    const x = Math.cbrt(clamp((1 - need / PSI0) / MU, 0, 1));
    const flow = x * choke;
    // travail reçu par l'air, qui s'échauffe ; l'échangeur en rend une partie à l'air extérieur
    const rise = (PSI0 * (1 - MU * x * x * x) * U * U) / CP;
    const Pc = flow * CP * rise + 2.5e-6 * (this.omega * (s.wheel / 0.026)) ** 2; // paliers compris
    this.heat(T0 + (Math.pow(pr, K) - 1) * (T0 / eta), h, flow * n);
    // turbine : détente des gaz entre le collecteur et le silencieux
    this.back = P0 + (0.5 * (i.exhaust / this.mufflerArea) ** 2 * 287 * i.Te * 0.55) / P0;
    const share = s.vanes ? 1 : s.turbineArea / this.area;
    const er = clamp(this.back / Math.max(i.pe, P0 * 0.9), 0.15, 1);
    const Pt = ((i.exhaust * share) / n) * 1150 * i.Te * s.etaT * (1 - Math.pow(er, KE));
    this.turbine += Pt * n;
    this.compressor += Pc * n;
    const w = Math.max(this.omega, 900);
    this.omega = clamp(this.omega + (h * (Pt * 0.97 - Pc)) / (s.inertia * w), 0, s.maxU / s.wheel);
    // soupape de décharge, pilotée par la pression mesurée
    const err = (this.p - this.target) / P0;
    const over = clamp((this.omega * s.wheel) / s.maxU - 0.96, 0, 1) * 6; // l'arbre ne doit pas s'emballer
    this.gate = clamp(this.gate + h * (14 * err + over), 0, 1);
    this.area = s.turbineArea * (1 + s.gate * clamp(this.gate + 2.2 * err, 0, 1));
    return flow * n;
  }

  private blower(i: BoostIn): number {
    const s = this.spec;
    this.omega = i.omega * s.ratio;
    const pr = Math.max(this.p / P0, 1);
    // dérivation : au lâcher de pédale et à faible charge, l'air tourne en rond et le compresseur ne prend presque rien
    const bypass = clamp(1.05 - (this.target / P0 - 1) / Math.max(s.maxRatio - 1, 0.05), 0, 1);
    const over = clamp((this.p - this.target) / 2e4, 0, 1);
    const swept = RHO0 * s.flow * (this.omega / TAU) * clamp(0.97 - 0.06 * (pr - 1) * (400 / Math.max(this.omega / 6.28, 60)), 0.4, 0.97);
    const flow = swept * (1 - Math.max(bypass, over) * 0.96);
    const eta = 0.68;
    const rise = (Math.pow(pr, K) - 1) * (T0 / eta);
    this.compressor += flow * CP * rise + 0.6 * this.omega;
    this.heat(T0 + rise, 0.001, flow);
    this.back = P0;
    return Math.max(flow, i.air * bypass); // dérivation ouverte : le moteur aspire à travers
  }

  private heat(out: number, h: number, flow: number): void {
    const aim = T0 + (out - T0) * (1 - this.spec.cooler);
    this.T += (aim - this.T) * clamp((h * (flow + 0.01)) / 0.05, 0, 1);
  }

  reset(): void {
    this.p = this.back = this.target = P0;
    this.T = T0;
    this.omega = this.gate = this.vent = this.drag = this.turbine = this.compressor = 0;
    this.area = this.spec.turbineArea;
  }
}
