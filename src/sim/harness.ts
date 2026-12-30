import { clamp } from './math';

export type CircuitId = 'phareG' | 'phareD' | 'jour' | 'arriere' | 'stop' | 'clignG' | 'clignD' | 'calculateur' | 'pompe' | 'ventilateur' | 'vitres' | 'abs' | 'bord' | 'direction' | 'klaxon' | 'essuie';

export interface Circuit {
  id: CircuitId;
  label: string;
  /** Calibre du fusible (A), section (mm²) et longueur (m) du câble. */
  fuse: number;
  mm2: number;
  length: number;
  /** État du fusible : 0 = froid, 1 = fondu. */
  heat: number;
  blown: boolean;
  /** Fil coupé / fil dénudé qui touche la tôle. */
  cut: boolean;
  short: boolean;
  I: number;
  /** Tension qui arrive vraiment à l'appareil, après la chute dans le câble. */
  V: number;
  wireR: number;
}

export interface HarnessInputs {
  volts: number;
  ignition: boolean;
  running: boolean;
  ecuOn: boolean;
  lights: boolean;
  braking: boolean;
  left: boolean;
  right: boolean;
  /** Pompe à essence branchée. */
  pump: boolean;
  fan: boolean;
  abs: boolean;
  /** Moteurs de vitre : nombre qui tournent, et nombre bloqués en butée. */
  windows: number;
  /** Courant demandé par le moteur de direction assistée (A) et bouton d'avertisseur. */
  steering?: number;
  horn?: boolean;
  /** Essuie-glaces : 0 arrêtés, 1 lents, 2 rapides ; et part de verre mouillé (à sec, la gomme broute). */
  wipers?: number;
  wetGlass?: number;
}

const COPPER = 1.72e-2; // Ω·mm²/m à 20 °C

const T_HOT = 3000; // K, filament halogène à 13,2 V

/**
 * Filament de tungstène : sa résistance grimpe avec la température (≈ ×15 entre froid et blanc), d'où l'appel de courant à l'allumage ;
 * il rayonne en T⁴. À 13,2 V il se stabilise vers 3 000 K. Le flux lumineux suit la température, donc très fortement la tension.
 */
export class Filament {
  T = 293;
  ok = true;
  constructor(readonly watts: number, readonly lumens: number) {}
  private get rHot(): number {
    return (13.2 * 13.2) / this.watts;
  }
  get R(): number {
    return this.rHot * Math.pow(Math.max(this.T, 293) / T_HOT, 1.2);
  }
  heat(dt: number, volts: number): void {
    const C = this.watts * 3.3e-5; // J/K : un filament de 55 W blanchit en un dixième de seconde
    const n = 6;
    for (let i = 0; i < n; i++) {
      const P = this.ok ? (volts * volts) / this.R : 0;
      const rad = this.watts * (Math.pow(this.T / T_HOT, 4) - Math.pow(293 / T_HOT, 4));
      this.T = clamp(this.T + ((P - rad) * dt) / (n * C), 293, 3600);
    }
  }
  /** Flux lumineux (lm). */
  get flux(): number {
    return this.ok ? this.lumens * Math.pow(this.T / T_HOT, 8.8) : 0;
  }
}

/**
 * Faisceau électrique : chaque appareil a son fusible et son câble. Le courant résulte de la loi d'Ohm sur la résistance du cuivre et
 * celle de l'appareil. Un fil coupé éteint l'appareil ; un fil dénudé contre la tôle fait un court-circuit, et le fusible fond.
 */
export class Harness {
  readonly circuits: Circuit[];
  private readonly map = new Map<CircuitId, Circuit>();
  readonly beamL = new Filament(55, 1500);
  readonly beamR = new Filament(55, 1500);
  readonly turnL = [new Filament(21, 280), new Filament(21, 280)]; // avant, arrière
  readonly turnR = [new Filament(21, 280), new Filament(21, 280)];
  /** Vitesse du ventilateur (rad/s). */
  fanOmega = 0;
  leftOn = false;
  rightOn = false;
  hazard = false;
  relay = false;
  private phase = 0;
  total = 0;
  /** Manivelle des essuie-glaces (rad, 0 = repos) et sa vitesse. */
  wiperAngle = 0;
  wiperOmega = 0;

  constructor() {
    const c = (id: CircuitId, label: string, fuse: number, mm2: number, length: number): Circuit => ({ id, label, fuse, mm2, length, heat: 0, blown: false, cut: false, short: false, I: 0, V: 0, wireR: (COPPER * length) / mm2 + 0.005 + 0.08 / fuse });
    this.circuits = [
      c('phareG', 'Phare gauche', 10, 1.5, 2.1),
      c('phareD', 'Phare droit', 10, 1.5, 1.5),
      c('jour', 'Feux de jour', 5, 0.75, 1.9),
      c('arriere', 'Feux arrière', 5, 0.75, 5.2),
      c('stop', 'Feux stop', 7.5, 0.75, 5.2),
      c('clignG', 'Clignotants gauches', 7.5, 0.75, 5.4),
      c('clignD', 'Clignotants droits', 7.5, 0.75, 5.0),
      c('calculateur', 'Calculateur et allumage', 25, 2.5, 1.2),
      c('pompe', 'Pompe à essence', 15, 1.5, 4.3),
      c('ventilateur', 'Ventilateur', 40, 4, 1.1),
      c('vitres', 'Vitres électriques', 30, 2.5, 2.6),
      c('abs', 'Pompe ABS', 40, 4, 1.3),
      c('bord', 'Tableau de bord', 7.5, 0.75, 1.8),
      c('direction', 'Direction assistée', 60, 10, 1.1),
      c('klaxon', 'Avertisseur', 10, 1, 2.2),
      c('essuie', 'Essuie-glaces', 15, 1.5, 1.4),
    ];
    for (const x of this.circuits) this.map.set(x.id, x);
  }

  get(id: CircuitId): Circuit {
    return this.map.get(id)!;
  }

  step(dt: number, inp: HarnessInputs): number {
    const V = inp.volts;
    // centrale clignotante : 90 éclats par minute, deux fois plus vite si une ampoule manque
    const l = (this.leftOn || this.hazard) && (inp.ignition || this.hazard);
    const r = (this.rightOn || this.hazard) && (inp.ignition || this.hazard);
    if (l || r) {
      const lost = (l && this.turnL.some((b) => !b.ok)) || (r && this.turnR.some((b) => !b.ok));
      this.phase = (this.phase + dt * (lost ? 3 : 1.5)) % 1;
      this.relay = this.phase < 0.5;
    } else {
      this.phase = 0;
      this.relay = false;
    }
    const par = (...R: number[]): number => 1 / R.reduce((s, x) => s + (Number.isFinite(x) ? 1 / x : 0), 1e-9);
    const lamp = (b: Filament): number => (b.ok ? b.R : Infinity);
    // appareil à puissance constante (électronique, moteur en charge) : résistance équivalente à la tension du moment
    const load = (P: number, vMin: number, id: CircuitId): number => {
      const u = Math.max(this.get(id).V || V, 1);
      return u < vMin && this.get(id).I > 0 ? Infinity : (u * u) / P;
    };
    const wiping = inp.ignition && ((inp.wipers ?? 0) > 0 || this.wiperAngle > 0.02);
    const kw = (inp.wipers ?? 1) > 1 ? 1.55 : 2.3; // V·s/rad, troisième balai pour la petite vitesse
    const R: Record<CircuitId, number> = {
      phareG: inp.lights ? lamp(this.beamL) : Infinity,
      phareD: inp.lights ? lamp(this.beamR) : Infinity,
      jour: inp.ignition ? load(14, 7, 'jour') : Infinity,
      arriere: inp.lights ? load(9, 7, 'arriere') : Infinity,
      stop: inp.braking ? load(22, 7, 'stop') : Infinity,
      clignG: l && this.relay ? par(lamp(this.turnL[0]), lamp(this.turnL[1])) : Infinity,
      clignD: r && this.relay ? par(lamp(this.turnR[0]), lamp(this.turnR[1])) : Infinity,
      calculateur: inp.ignition ? load(inp.running ? 150 : 75, 0, 'calculateur') : Infinity,
      pompe: inp.ignition && inp.ecuOn && inp.pump ? 2.05 : Infinity,
      // moteur à courant continu : fort appel à l'arrêt, puis la force contre-électromotrice le limite
      ventilateur: inp.fan ? Math.max(V, 1) / clamp((V - 0.045 * this.fanOmega) / 0.12, 0.5, 90) : Infinity,
      vitres: inp.windows > 0 ? 1.45 / inp.windows : Infinity,
      abs: inp.abs ? 0.62 : Infinity,
      bord: inp.ignition ? load(32, 0, 'bord') : Infinity,
      direction: inp.steering && inp.steering > 0.05 ? Math.max(V, 1) / inp.steering : Infinity,
      klaxon: inp.horn ? 2.4 : Infinity,
      // moteur à réducteur : lancé, sa force contre-électromotrice limite le courant ; la came de repos l'alimente jusqu'en bas du pare-brise
      essuie: wiping ? Math.max(V, 1) / clamp((V - kw * this.wiperOmega) / 1.4, 0.3, 40) : Infinity,
    };
    let total = 0.02; // horloge et alarme, contact coupé
    for (const c of this.circuits) {
      let Rl = R[c.id];
      if (c.short && !c.blown && (Number.isFinite(Rl) || c.id === 'phareG' || c.id === 'phareD')) Rl = 0.012;
      else if (c.cut) Rl = Infinity;
      const on = !c.blown && Number.isFinite(Rl) && V > 0.5;
      c.I = on ? V / (Rl + c.wireR) : 0;
      c.V = on && !c.short ? c.I * Rl : 0;
      // lame du fusible : elle chauffe avec le carré du courant et fond au-delà d'environ 1,35 fois son calibre
      c.heat += ((c.I / (1.35 * c.fuse)) ** 2 - c.heat) * (1 - Math.exp(-dt / 0.6));
      if (c.heat >= 1) c.blown = true;
      total += c.I;
    }
    this.beamL.heat(dt, this.get('phareG').V);
    this.beamR.heat(dt, this.get('phareD').V);
    for (const b of this.turnL) b.heat(dt, this.get('clignG').V);
    for (const b of this.turnR) b.heat(dt, this.get('clignD').V);
    const fan = this.get('ventilateur');
    this.fanOmega = Math.max(0, this.fanOmega + (dt * (0.045 * fan.I - 3.4e-5 * this.fanOmega * this.fanOmega - 0.02)) / 0.0032);
    // essuie-glaces : couple du moteur contre le frottement des lames (3 N·m sur verre mouillé, plus du double à sec)
    const drag = 7 - 4 * clamp(inp.wetGlass ?? 1, 0, 1);
    const push = kw * this.get('essuie').I * 0.5;
    this.wiperOmega = Math.max(0, this.wiperOmega + ((push - (this.wiperOmega > 0 || push > drag ? drag : push)) * dt) / 0.22);
    this.wiperAngle += this.wiperOmega * dt;
    if (this.wiperAngle >= 2 * Math.PI) {
      this.wiperAngle -= 2 * Math.PI;
      // en bas du pare-brise, la came de repos coupe et freine le moteur
      if (!(inp.wipers && inp.ignition)) this.wiperAngle = this.wiperOmega = 0;
    }
    this.total = total;
    return total;
  }

  /** Tension disponible au bout d'un circuit (V) : 0 si son fusible a fondu ou si son câble est coupé. */
  supply(id: CircuitId, volts: number): number {
    const c = this.get(id);
    return c.blown || c.cut || c.short ? 0 : Math.max(0, volts - c.I * c.wireR);
  }

  /** Change un fusible fondu (il refond aussitôt si le court-circuit est toujours là). */
  replaceFuse(id: CircuitId): void {
    const c = this.get(id);
    c.blown = !c.blown;
    c.heat = 0;
  }

  reset(): void {
    for (const c of this.circuits) {
      c.heat = c.I = c.V = 0;
      c.blown = c.cut = c.short = false;
    }
    for (const b of [this.beamL, this.beamR, ...this.turnL, ...this.turnR]) {
      b.ok = true;
      b.T = 293;
    }
    this.fanOmega = this.wiperAngle = this.wiperOmega = 0;
    this.leftOn = this.rightOn = this.hazard = false;
  }
}
