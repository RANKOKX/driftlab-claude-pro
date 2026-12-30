import type { InjectionSpec } from '../vehicles/types';
import { clamp } from './math';

const P_ATM = 101325;

/**
 * Circuit d'essence sous pression : pompe électrique dans le réservoir → conduite et rampe (souples : la pression monte quand on y pousse
 * plus de liquide qu'il n'en sort) → régulateur → injecteurs. Débit d'un injecteur par Bernoulli : ṁ = Cd·A·√(2·ρ·Δp).
 * Pompe à sec ou sans tension : la rampe se vide, le mélange s'appauvrit et le moteur s'éteint de lui-même.
 */
export class FuelRail {
  p: number; // Pa, absolue
  /** Pression du collecteur (Pa) : sur un moteur suralimenté le régulateur s'y réfère, pour garder le même écart de part et d'autre de l'injecteur. */
  ref = P_ATM;
  /** Tension aux bornes de la pompe (V) et présence de liquide à la crépine : fournies par le circuit électrique et le réservoir. */
  volts = 12.5;
  wet = true;
  pumpFlow = 0; // m³/s
  private readonly kInj: number;

  constructor(readonly spec: InjectionSpec) {
    this.p = P_ATM + spec.pressure;
    this.kInj = spec.staticFlow / Math.sqrt(spec.pressure);
  }

  /** Pression relative (bar). */
  get bar(): number {
    return (this.p - P_ATM) / 1e5;
  }

  /** Débit massique d'un injecteur ouvert (kg/s) vers un conduit à la pression `port`. */
  injectorFlow(port: number): number {
    return this.kInj * Math.sqrt(Math.max(this.p - port, 0)) * clamp((this.p - port) / 2e4, 0, 1);
  }

  /** Avance la pression de `h` secondes ; `outKg` = essence sortie par les injecteurs. */
  step(h: number, outKg: number): void {
    const s = this.spec;
    const u = clamp(this.volts / 12.5, 0, 1.2);
    // pompe volumétrique : le débit croît avec la tension et baisse avec la contre-pression
    this.pumpFlow = this.wet && this.volts > 4 ? s.pumpFlow * Math.max(0, u - (this.p - P_ATM) / s.pumpStall) : 0;
    this.p += (this.pumpFlow * h - outKg / s.density) / s.compliance;
    this.p = clamp(this.p, P_ATM, Math.max(this.ref, P_ATM) + s.pressure); // régulateur : le surplus retourne au réservoir
  }

  reset(): void {
    this.p = P_ATM + this.spec.pressure;
    this.ref = P_ATM;
    this.volts = 12.5;
    this.wet = true;
  }
}
