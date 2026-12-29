import { clamp } from './math';

/** Viscosité cinématique d'une huile 5W-40 (mm²/s) : loi de Vogel calée sur 85 à 40 °C et 14 à 100 °C. */
export const oilViscosity = (c: number): number => 0.0875 * Math.exp(1005 / (Math.max(c, -20) + 98));
const NU_REF = oilViscosity(90);

export interface CoolingInputs {
  /** Chaleur cédée aux parois par la combustion et par les frottements (W). */
  wallHeat: number;
  frictionHeat: number;
  rpm: number;
  speed: number;
  fanOmega: number;
}

/**
 * Refroidissement et graissage : la chaleur de la combustion chauffe le bloc, l'eau la prend et la rend à l'air dans le radiateur
 * (vent de la route et ventilateur). Si le radiateur est percé, l'eau part, le bloc surchauffe et le moteur s'abîme.
 */
export class Cooling {
  block = 89;
  water = 87;
  oil = 88;
  /** Volume d'eau (L) et débit de fuite (L/s). */
  volume = 6.5;
  leak = 0;
  /** Ouverture du thermostat (0..1) et chaleur évacuée par le radiateur (W). */
  thermostat = 0;
  rejected = 0;
  fan = false;
  oilBar = 0;
  boiling = false;

  /** Multiplicateur des frottements visqueux du moteur (1 à 90 °C, plus de 3 par grand froid). */
  get drag(): number {
    return Math.sqrt(oilViscosity(this.oil) / NU_REF);
  }

  /** Température des parois de cylindre (K). */
  get wallK(): number {
    return 430 + 0.9 * (this.block - 89);
  }

  /** Vitesse à laquelle le moteur s'abîme (fraction par seconde) : surchauffe ou manque de pression d'huile. */
  get wear(): number {
    return 0.004 * Math.max(0, this.block - 135);
  }

  step(dt: number, i: CoolingInputs): void {
    const fill = clamp(this.volume / 6.5, 0, 1);
    const pump = clamp(i.rpm / 3000, 0.02, 1.6);
    const hBlock = 1500 * Math.pow(pump, 0.6) * clamp((fill - 0.15) / 0.5, 0, 1); // W/K, bloc → eau
    const qBlock = hBlock * (this.block - this.water);
    this.thermostat += (clamp((this.water - 86) / 9, 0, 1) - this.thermostat) * (1 - Math.exp(-dt / 2));
    const wind = 0.32 * Math.abs(i.speed) + 0.028 * i.fanOmega; // m/s dans le faisceau
    const UA = 190 * Math.pow(Math.max(wind, 0.15), 0.62) * clamp(pump * 1.6, 0.05, 1) * this.thermostat * fill;
    this.rejected = UA * (this.water - 20);
    const cooler = (28 + 9 * Math.sqrt(Math.abs(i.speed))) * (this.oil - 20) * 0.5;
    const qOil = 160 * (this.block - this.oil);
    this.block += (dt * (i.wallHeat - qBlock - qOil - 6 * (this.block - 20))) / 46000;
    this.oil += (dt * (0.75 * i.frictionHeat + qOil - cooler)) / 8600;
    const cw = 4100 * Math.max(this.volume, 0.3);
    this.water += (dt * (qBlock + 0.25 * i.frictionHeat - this.rejected)) / cw;
    this.boiling = this.water > 122;
    if (this.boiling) {
      this.volume = Math.max(0, this.volume - (dt * 0.5 * (this.water - 122)) / 40); // le bouchon s'ouvre : vapeur
      this.water = Math.min(this.water, 128);
    }
    this.volume = Math.max(0, this.volume - this.leak * dt * Math.sqrt(fill));
    this.fan = this.fan ? this.water > 92 : this.water > 97;
    // pompe à huile à engrenages : pression proportionnelle au débit et à la viscosité, limitée par un clapet à 5 bar
    this.oilBar = Math.min(5, 0.00095 * i.rpm * Math.pow(oilViscosity(this.oil) / NU_REF, 0.7));
  }

  reset(): void {
    this.block = 89;
    this.water = 87;
    this.oil = 88;
    this.volume = 6.5;
    this.leak = this.thermostat = this.rejected = 0;
    this.fan = this.boiling = false;
  }
}
