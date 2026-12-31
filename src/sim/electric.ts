import type { Chemistry, HvBatterySpec, MotorSpec } from '../vehicles/types';
import { RAD_TO_RPM, TAU, clamp, interp, type Table } from './math';

const AMBIENT = 20;
/** Puissance laissée quand la batterie est vide (W) : environ 40 km/h sur le plat. */
export const TURTLE = 11e3;
/** Tension à vide d'un élément selon sa charge, tension nominale, résistance relative à froid. */
const CELLS: Record<Chemistry, { ocv: Table; nominal: number; cold: number }> = {
  NMC: { ocv: [[0, 3.0], [0.05, 3.35], [0.1, 3.45], [0.2, 3.55], [0.4, 3.65], [0.6, 3.8], [0.8, 3.98], [0.9, 4.07], [1, 4.18]], nominal: 3.7, cold: 1.5 },
  LFP: { ocv: [[0, 2.6], [0.05, 3.1], [0.1, 3.2], [0.3, 3.28], [0.7, 3.33], [0.9, 3.36], [0.97, 3.4], [1, 3.55]], nominal: 3.28, cold: 1.9 },
  solide: { ocv: [[0, 3.1], [0.05, 3.45], [0.2, 3.62], [0.5, 3.78], [0.8, 4.02], [1, 4.25]], nominal: 3.8, cold: 1.2 },
  NiMH: { ocv: [[0, 1.05], [0.1, 1.2], [0.5, 1.25], [0.8, 1.29], [1, 1.36]], nominal: 1.25, cold: 1.6 },
  supercondensateur: { ocv: [[0, 1.35], [1, 2.7]], nominal: 2.1, cold: 1.1 },
};

/**
 * Batterie haute tension : des centaines d'éléments en série. La tension suit la charge, la résistance interne la fait chuter sous l'appel de
 * courant et l'échauffe ; froide ou presque vide, elle ne peut plus donner toute sa puissance.
 */
export class HvBattery {
  soc = 0.85;
  /** Tension aux bornes (V), courant (A, > 0 en décharge), température (°C). */
  volts: number;
  amps = 0;
  temp = 28;
  /** Relais principaux fermés ; un choc violent les ouvre, le calculateur les referme quand il a tout vérifié. */
  closed = false;
  cut = false;
  readonly cells: number;
  readonly r0: number;
  /** Énergie prise et rendue depuis le départ (J). */
  out = 0;
  back = 0;

  constructor(readonly spec: HvBatterySpec) {
    const c = CELLS[spec.chemistry];
    this.cells = Math.round(spec.volts / c.nominal);
    // à pleine puissance la tension perd 14 % : c'est ce qui dimensionne le nombre d'éléments en parallèle
    this.r0 = (0.14 * spec.volts * 0.86 * spec.volts) / spec.power;
    this.volts = this.ocv;
  }

  get ocv(): number {
    return this.cells * interp(CELLS[this.spec.chemistry].ocv, clamp(this.soc, 0, 1));
  }
  get resistance(): number {
    const cold = CELLS[this.spec.chemistry].cold;
    return this.r0 * (1 + (cold - 1) * clamp((25 - this.temp) / 30, 0, 1.4) + 0.6 * clamp((0.12 - this.soc) / 0.12, 0, 1));
  }
  get live(): boolean {
    return this.closed && !this.cut;
  }
  get energyKWh(): number {
    return this.soc * this.spec.kWh;
  }

  /** Puissance disponible en décharge (W) : limite du calculateur, baissée à chaud, à froid et presque vide. */
  get maxOut(): number {
    if (!this.live) return 0;
    // vide : une réserve de quelques kilowatts permet de se traîner jusqu'à une borne
    if (this.soc <= 0.004) return Math.min(TURTLE, 0.12 * this.spec.power);
    const v = this.ocv;
    const byVolts = (v * v) / (4.2 * this.resistance);
    return Math.min(this.spec.power * clamp(this.soc / 0.08, 0.1, 1) * clamp((66 - this.temp) / 12, 0.15, 1), byVolts);
  }
  /** Puissance acceptée en charge (W) : presque nulle quand elle est pleine. */
  get maxIn(): number {
    if (!this.live) return 0;
    return this.spec.charge * clamp((1 - this.soc) / 0.06, 0, 1) * clamp((this.temp + 5) / 20, 0.2, 1) * clamp((62 - this.temp) / 12, 0.1, 1);
  }

  /** `P` = puissance demandée aux bornes (W, > 0 en décharge). */
  step(dt: number, P: number): void {
    if (!this.live) {
      this.amps = 0;
      this.volts = this.closed ? 0 : this.ocv;
      this.temp += (AMBIENT - this.temp) * (dt / 4000);
      return;
    }
    const E = this.ocv;
    const R = this.resistance;
    // P = I·(E − R·I)
    const I = clamp((E - Math.sqrt(Math.max(E * E - 4 * R * P, 0))) / (2 * R), -1.2 * E / R, E / (2 * R));
    this.amps = I;
    this.volts = E - R * I;
    this.soc = clamp(this.soc - (this.ocv * I * dt) / (this.spec.kWh * 3.6e6), 0, 1);
    if (I > 0) this.out += this.volts * I * dt;
    else this.back -= this.volts * I * dt;
    const cool = this.temp > 30 ? 55 + 2.2 * this.spec.mass : 4; // liquide de refroidissement au-dessus de 30 °C
    this.temp += (dt * (R * I * I - cool * (this.temp - 24))) / (980 * this.spec.mass);
  }

  reset(soc = this.soc): void {
    this.soc = soc;
    this.temp = 28;
    this.amps = 0;
    this.closed = this.cut = false;
    this.volts = this.ocv;
  }
}

/**
 * Machine électrique triphasée, dans le repère qui tourne avec le rotor. Le courant `iq` fait le couple ; à grande vitesse la tension induite par
 * les aimants dépasserait celle de la batterie, alors un courant `id` affaiblit le champ : le couple baisse, la puissance reste.
 * Les pertes sont calculées : effet Joule dans le cuivre, courants de Foucault et hystérésis dans le fer, frottements.
 */
export class EMotor {
  omega = 0; // rad/s, rotor
  angle = 0;
  torque = 0; // N·m sur l'arbre
  iq = 0; // A crête
  id = 0;
  winding = 30; // °C, bobinage
  loss = 0; // W
  /** Puissance électrique prise à la batterie (W, < 0 en récupération). */
  power = 0;
  /** Vitesse du champ tournant par rapport au rotor (rad/s) : nulle avec des aimants, c'est le glissement d'un moteur asynchrone. */
  slip = 0;
  readonly poles: number;
  readonly psi: number; // Wb
  readonly L: number; // H
  readonly R: number; // Ω
  readonly iMax: number; // A crête
  private readonly kFe: number;

  constructor(readonly spec: MotorSpec, volts: number) {
    this.poles = spec.kind === 'axial' ? 5 : spec.kind === 'asynchrone' ? 2 : 4;
    const base = spec.power / spec.torque; // rad/s : au-delà, puissance constante
    const Vs = (volts * 0.93) / Math.sqrt(3);
    this.psi = Vs / (1.25 * this.poles * base);
    this.iMax = spec.torque / (1.5 * this.poles * this.psi);
    this.L = (0.75 * this.psi) / this.iMax;
    const joule = spec.kind === 'asynchrone' ? 0.075 : spec.kind === 'axial' ? 0.034 : 0.045;
    this.R = (joule * spec.power) / (1.5 * this.iMax * this.iMax);
    this.kFe = (0.009 * spec.power) / (Math.pow(this.poles * base, 1.5) * this.psi * this.psi);
  }

  get rpm(): number {
    return this.omega * RAD_TO_RPM;
  }

  /** Couple maximal (N·m) à la vitesse et à la tension du moment, et courants qui le donnent. */
  limit(omega: number, volts: number): { torque: number; iq: number; id: number } {
    const we = Math.max(Math.abs(omega) * this.poles, 1);
    const Vs = (Math.max(volts, 1) * 0.98) / Math.sqrt(3);
    const hot = clamp((175 - this.winding) / 25, 0.25, 1);
    const Im = this.iMax * hot;
    const { psi, L } = this;
    const flux = Vs / we;
    let id = 0;
    if (Math.hypot(psi, L * Im) > flux) id = clamp((flux * flux - psi * psi - L * L * Im * Im) / (2 * psi * L), -Im, 0);
    let iq = Math.sqrt(Math.max(Im * Im - id * id, 0));
    if (Math.abs(omega) * RAD_TO_RPM > this.spec.maxRpm) iq = 0;
    // l'onduleur plafonne la puissance
    const top = (this.spec.power * hot) / Math.max(Math.abs(omega), 1) / (1.5 * this.poles * psi);
    iq = Math.min(iq, top);
    return { torque: 1.5 * this.poles * psi * iq, iq, id };
  }

  /** Applique le couple demandé (borné) à la vitesse `omega` ; rend le couple réellement produit. */
  step(dt: number, want: number, omega: number, volts: number, live: boolean): number {
    this.omega = omega;
    this.angle = (this.angle + omega * dt) % TAU;
    const { psi, L, R } = this;
    const we = Math.abs(omega) * this.poles;
    if (!live) {
      this.iq = this.id = this.slip = 0;
      this.torque = 0;
      this.loss = this.power = 0;
      this.winding += (AMBIENT + 10 - this.winding) * (dt / 600);
      return 0;
    }
    const lim = this.limit(omega, volts);
    const T = clamp(want, -lim.torque, lim.torque);
    // boucle de courant : ≈ 3 ms
    this.torque += (T - this.torque) * (1 - Math.exp(-dt / 0.003));
    const iq = this.torque / (1.5 * this.poles * psi);
    const flux = ((Math.max(volts, 1) * 0.98) / Math.sqrt(3)) / Math.max(we, 1);
    const need = psi * psi + (L * iq) ** 2 - flux * flux;
    this.iq = iq;
    this.id = need > 0 ? -clamp((psi - Math.sqrt(Math.max(flux * flux - (L * iq) ** 2, 0))) / L, 0, this.iMax) : this.spec.kind === 'asynchrone' ? -0.22 * this.iMax * clamp(Math.abs(iq) / this.iMax + 0.15, 0, 1) : 0;
    this.slip = this.spec.kind === 'asynchrone' ? (0.045 * this.spec.power * iq) / (this.iMax * this.spec.torque) : 0;
    const linked = Math.hypot(psi + L * this.id, L * iq) * (this.spec.kind === 'asynchrone' ? clamp(Math.abs(iq) / (0.3 * this.iMax), 0.05, 1) : 1);
    const copper = 1.5 * R * (iq * iq + this.id * this.id) * (1 + 0.0039 * (this.winding - 25));
    const iron = this.kFe * Math.pow(we, 1.5) * linked * linked;
    const inverter = 0.012 * Math.abs(this.torque * omega) + (Math.abs(iq) > 1 ? 25 + 0.6 * Math.abs(iq) : 8);
    const rub = 2e-4 * Math.abs(omega) * this.spec.torque * 0.02 * Math.abs(omega);
    this.loss = copper + iron + inverter + rub;
    this.power = this.torque * omega + this.loss;
    const mass = 0.35 * this.spec.mass;
    this.winding += (dt * (copper + 0.5 * iron - (14 + 1.6 * this.spec.mass) * (this.winding - 55 * clamp(this.loss / 6000, 0, 1) - AMBIENT))) / (430 * mass);
    return this.torque;
  }

  reset(): void {
    this.omega = this.torque = this.iq = this.id = this.loss = this.power = this.slip = 0;
    this.winding = 30;
  }
}
