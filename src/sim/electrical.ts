import type { ElectricalSpec } from '../vehicles/types';
import { RAD_TO_RPM, clamp } from './math';

export interface ElectricalInputs {
  ignition: boolean;
  starterCmd: boolean; // clé en position démarrage
  engineOmega: number; // rad/s
  running: boolean;
  braking: boolean;
  /** Santé de la batterie (0..1) : le feu, l'explosion ou un choc la dégradent. */
  health: number;
  /** Courant total du faisceau (A) s'il est calculé circuit par circuit ; sinon les valeurs forfaitaires de la fiche. */
  harness?: number;
  /** Convertisseur branché sur la batterie haute tension (A disponibles) : il remplace l'alternateur. */
  converter?: number;
}

/**
 * Circuit électrique 12 V : batterie plomb (tension à vide selon la charge, résistance interne qui croît quand elle se décharge),
 * démarreur à moteur à courant continu (courant = (U − force contre-électromotrice) / résistance : fort appel au calage, qui
 * diminue quand le moteur accélère), contacteur à hystérésis (le « clic-clic » d'une batterie faible), alternateur régulé 14,2 V
 * qui recharge et prélève un couple sur le moteur, consommateurs. La tension en charge résulte de la loi d'Ohm sur la résistance interne.
 */
export class ElectricalSystem {
  readonly spec: ElectricalSpec;
  soc = 0.9; // état de charge 0..1
  headlights = false;

  voltage = 12.6; // V aux bornes
  batteryCurrent = 0; // A, > 0 en décharge
  starterCurrent = 0;
  alternatorCurrent = 0;
  loadCurrent = 0;
  contactClosed = false;
  private releaseTimer = 0;
  clicks = 0; // nombre de retombées du contacteur (diagnostic)
  clickFlash = 0; // s restantes du voyant « clic »
  ecuPowered = true;
  starterTorque = 0;
  alternatorTorque = 0;
  alternatorActive = false;
  chargeWarning = false;

  constructor(spec: ElectricalSpec) {
    this.spec = spec;
  }

  ocv(health = 1): number {
    const b = this.spec.battery;
    return (b.ocvEmpty + b.ocvSpan * Math.pow(clamp(this.soc, 0, 1), 0.45)) * (0.35 + 0.65 * clamp(health, 0, 1));
  }

  rInt(health = 1): number {
    const b = this.spec.battery;
    return (b.rIntFull + b.rIntEmptyExtra * Math.pow(1 - clamp(this.soc, 0, 1), 2.5)) / Math.max(health, 0.05);
  }

  /** Courant maximal de l'alternateur (A) au régime moteur donné : il monte vite après l'amorçage, puis plafonne (environ la moitié au ralenti). */
  alternatorMax(engineRpm: number): number {
    const a = this.spec.alternator;
    if (engineRpm <= a.cutInRpm) return 0;
    return a.maxA * Math.min(1, (1 - a.cutInRpm / engineRpm) / (1 - a.cutInRpm / a.fullRpm));
  }

  /** Décharge la batterie à un niveau donné (essai). */
  setCharge(soc: number): void {
    this.soc = clamp(soc, 0, 1);
  }

  step(dt: number, inp: ElectricalInputs): void {
    const sp = this.spec;
    const ocv = this.ocv(inp.health);
    const R = this.rInt(inp.health);
    const rpm = inp.engineOmega * RAD_TO_RPM;

    // consommateurs
    let il = 0;
    if (inp.ignition) il += sp.loads.ignitionA + sp.loads.pumpA + (inp.running ? sp.loads.runningA : 0);
    if (this.headlights) il += sp.loads.headlightsA;
    if (inp.braking) il += sp.loads.brakeLightsA;
    if (inp.harness !== undefined) il = inp.harness;
    if (inp.starterCmd) il += 3; // relais du démarreur
    this.loadCurrent = il;

    // alternateur : alimente les consommateurs, le reste recharge la batterie jusqu'à la tension régulée
    const altMax = inp.converter ? inp.converter : inp.running ? this.alternatorMax(rpm) : 0;
    this.alternatorActive = altMax > 0;

    // démarreur : courant de l'induit, contacteur à hystérésis
    this.releaseTimer = Math.max(0, this.releaseTimer - dt);
    this.clickFlash = Math.max(0, this.clickFlash - dt);
    const overrun = rpm > 650; // le lanceur se désaccouple : plus de démarreur
    const emf = sp.starter.kt * sp.starter.ratio * inp.engineOmega;
    let is = 0;
    if (inp.starterCmd && !overrun) {
      if (!this.contactClosed && this.releaseTimer <= 0 && ocv - il * R > sp.starter.solenoidPullV) this.contactClosed = true;
      if (this.contactClosed) {
        is = Math.max(0, (ocv - il * R - emf) / (sp.starter.motorR + R));
        const vLoaded = ocv - (is + il) * R;
        if (vLoaded < sp.starter.solenoidDropV) {
          // la tension s'effondre sous charge : le contacteur retombe (un « clic »), le courant cesse, la tension remonte
          this.contactClosed = false;
          this.releaseTimer = sp.starter.releaseTime;
          this.clicks++;
          this.clickFlash = 0.15;
          is = 0;
        }
      }
    } else this.contactClosed = false;
    this.starterCurrent = is;
    this.starterTorque = this.contactClosed ? sp.starter.kt * sp.starter.ratio * is : 0;

    // courant de l'alternateur et de la batterie
    // en charge, la polarisation des plaques ajoute une résistance apparente : la tension monte vers la consigne de 14,2 V
    const Rc = R + 0.04;
    let ialt = 0;
    if (altMax > 0) {
      const demandCharge = Math.max(0, (sp.alternator.regulatedV - ocv) / Rc);
      ialt = Math.min(altMax, il + demandCharge);
    }
    this.alternatorCurrent = ialt;
    const ib = ialt - il - is; // > 0 : la batterie se charge
    this.batteryCurrent = -ib;
    this.voltage = Math.max(0, ib >= 0 ? Math.min(sp.alternator.regulatedV, ocv + ib * Rc) : ocv + ib * R);

    // état de charge : A·s / capacité utile ; rendement de charge 95 %
    const cap = sp.battery.capacityAh * 3600 * Math.max(inp.health, 0.05);
    this.soc = clamp(this.soc + ((ib > 0 ? ib * 0.95 : ib) * dt) / cap, 0, 1);

    // couple prélevé par l'alternateur : P = U·I / rendement, au vilebrequin
    this.alternatorTorque = altMax > 0 && !inp.converter ? (this.voltage * ialt) / (sp.alternator.efficiency * Math.max(inp.engineOmega, 30)) : 0;

    // calculateur : décroche sous la tension minimale (reprend 0,5 V plus haut)
    if (inp.ignition) {
      if (this.ecuPowered && this.voltage < sp.ecuMinV) this.ecuPowered = false;
      else if (!this.ecuPowered && this.voltage > sp.ecuMinV + 0.5) this.ecuPowered = true;
    } else this.ecuPowered = true;

    // témoin de charge : contact mis et l'alternateur ne charge pas (ou tension basse)
    this.chargeWarning = inp.ignition && (!this.alternatorActive || this.voltage < 12.2);
  }

  reset(soc = 0.9): void {
    this.soc = soc;
    this.contactClosed = false;
    this.releaseTimer = 0;
    this.clicks = 0;
    this.clickFlash = 0;
    this.ecuPowered = true;
    this.starterTorque = this.alternatorTorque = 0;
    this.starterCurrent = this.alternatorCurrent = this.loadCurrent = this.batteryCurrent = 0;
    this.voltage = this.ocv();
    this.headlights = false;
  }
}
