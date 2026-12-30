import type { Vehicle } from '../sim/vehicle';

export type Level = 'ok' | 'warn' | 'bad';

/** Dérivée lissée de grandeurs de la télémétrie : détecte les variations brutales (échauffement, vidange, chute de tension). */
export class AlertTracker {
  private readonly prev = new Map<string, number>();
  private readonly rates = new Map<string, number>();

  /** À appeler à cadence régulière ; `dt` en s. */
  update(dt: number, values: Record<string, number>): void {
    for (const [id, v] of Object.entries(values)) {
      const p = this.prev.get(id);
      if (p !== undefined && dt > 0) {
        const r = (v - p) / dt;
        this.rates.set(id, (this.rates.get(id) ?? 0) * 0.7 + r * 0.3);
      }
      this.prev.set(id, v);
    }
  }

  rate(id: string): number {
    return this.rates.get(id) ?? 0;
  }

  reset(): void {
    this.prev.clear();
    this.rates.clear();
  }
}

/** Valeur trop haute : orange à `warn`, rouge à `bad`. */
export const high = (v: number, warn: number, bad: number): Level => (v >= bad ? 'bad' : v >= warn ? 'warn' : 'ok');
/** Valeur trop basse : orange sous `warn`, rouge sous `bad`. */
export const low = (v: number, warn: number, bad: number): Level => (v <= bad ? 'bad' : v <= warn ? 'warn' : 'ok');

export interface Rule {
  id: string;
  label: string;
  doc: string; // texte du seuil, repris dans l'aide
  eval: (v: Vehicle, tr: AlertTracker) => Level;
}

const maxOf = (a: number[]): number => Math.max(...a);

/**
 * Règles d'alerte de la télémétrie. Orange = proche de la limite ; rouge = anormal, critique ou en variation brutale.
 * Les valeurs reviennent à la normale dès qu'elles rentrent dans la plage (aucune mémoire, sauf la dérivée lissée).
 */
export const RULES: Rule[] = [
  { id: 'fuel', label: 'Carburant', doc: 'orange < 7 L, rouge < 3 L, rouge si fuite > 0,001 L/s ou vidange > 0,3 L/s', eval: (v, t) => (!v.thermal ? 'ok' : v.fuel.leakLps > 0.001 || t.rate('fuel') < -0.3 ? 'bad' : low(v.fuel.volumeL, v.fuel.spec.lowFuelL, 3)) },
  { id: 'pump', label: 'Pompe', doc: 'rouge si la crépine est à sec (famine, apesanteur)', eval: (v) => (v.thermal && (v.fuel.starved || v.fuel.weightless) ? 'bad' : 'ok') },
  { id: 'fire', label: 'Feu', doc: 'rouge dès que le carburant brûle, orange si une nappe est en feu', eval: (v) => (v.fuel.carFire > 0.03 || v.fuel.exploded ? 'bad' : v.fuel.puddles.some((p) => p.burning) ? 'warn' : 'ok') },
  { id: 'wall', label: 'Paroi réservoir', doc: 'orange > 80 °C, rouge > 150 °C ou > 30 °C/s', eval: (v, t) => (t.rate('wall') > 30 ? 'bad' : high(v.fuel.wallTemp, 80, 150)) },
  { id: 'rpm', label: 'Régime', doc: 'orange à 92 % du rupteur (7 000 tr/min sur le moteur d’origine), rouge au rupteur ; rouge sous 60 % du ralenti moteur tournant (risque de calage)', eval: (v) => {
      const { limiterRpm: max, idleRpm: idle } = v.spec.engine;
      return v.engine.fuelCut || v.rpm > 0.98 * max ? 'bad' : v.engine.running && v.rpm < 0.6 * idle ? 'bad' : v.rpm > 0.92 * max ? 'warn' : 'ok';
    } },
  { id: 'pmax', label: 'Pression cylindre', doc: 'atmosphérique : orange > 95 bar, rouge > 110 bar ; suralimenté 145 et 170 ; diesel 215 et 240', eval: (v) => (v.spec.engine.diesel ? high(v.engine.pmaxBar, 215, 240) : v.spec.engine.boost ? high(v.engine.pmaxBar, 145, 170) : high(v.engine.pmaxBar, 95, 110)) },
  { id: 'lambda', label: 'Richesse λ', doc: 'orange hors 0,8–1,15, rouge hors 0,7–1,4 (moteur tournant ; un diesel respire toujours trop d’air, c’est normal)', eval: (v) => (!v.engine.running || v.spec.engine.diesel ? 'ok' : v.engine.lambda > 1.4 || v.engine.lambda < 0.7 ? 'bad' : v.engine.lambda > 1.15 || v.engine.lambda < 0.8 ? 'warn' : 'ok') },
  { id: 'exh', label: 'Échappement', doc: 'orange > 1 200 °C, rouge > 1 300 °C (gaz à la sortie des soupapes)', eval: (v) => high(v.engine.exhaustTempC, 1200, 1300) },
  { id: 'volt', label: 'Tension batterie', doc: 'moteur tournant : normal 13,2–14,8 V, rouge hors 12,4–15,2 V ; contact seul : orange < 12,0 V, rouge < 11,5 V ; au démarreur : orange < 9 V, rouge < 7 V ; rouge si chute > 3 V/s', eval: (v, t) => {
      const e = v.electrical;
      if (v.engine.starter && e.starterCurrent > 0) return low(e.voltage, 9, 7);
      if (v.engine.running) return e.voltage < 12.4 || e.voltage > 15.2 ? 'bad' : e.voltage < 13.2 || e.voltage > 14.8 ? 'warn' : 'ok';
      if (t.rate('volt') < -3 && v.engine.ignition) return 'bad';
      return v.engine.ignition ? low(e.voltage, 12.0, 11.5) : 'ok';
    } },
  { id: 'soc', label: 'Charge batterie', doc: 'orange < 50 %, rouge < 25 %', eval: (v) => low(v.electrical.soc * 100, 50, 25) },
  { id: 'chg', label: 'Témoin de charge', doc: 'rouge : contact mis et l\'alternateur ne charge pas', eval: (v) => (v.electrical.chargeWarning ? 'bad' : 'ok') },
  { id: 'disc', label: 'Disques', doc: 'orange > 450 °C, rouge > 650 °C (fading) ou > 60 °C/s', eval: (v, t) => (t.rate('disc') > 60 ? 'bad' : high(maxOf(v.brakes.discT), 450, 650)) },
  { id: 'pad', label: 'Garnitures', doc: 'orange > 400 °C, rouge > 550 °C ; usure : orange < 4 mm, rouge < 1,5 mm', eval: (v) => {
      const th = high(maxOf(v.brakes.padT), 400, 550);
      const wear = low(Math.min(...v.brakes.padThickness) * 1000, 4, 1.5);
      return th === 'bad' || wear === 'bad' ? 'bad' : th === 'warn' || wear === 'warn' ? 'warn' : 'ok';
    } },
  { id: 'vac', label: 'Vide servo', doc: 'orange < 40 %, rouge < 15 % (pédale dure)', eval: (v) => low(v.brakes.vacuum * 100, 40, 15) },
  { id: 'line', label: 'Circuits de frein', doc: 'rouge si un circuit a perdu sa pression (durite brûlée) ; pression > 100 bar : orange', eval: (v) => (v.brakes.failFront || v.brakes.failRear ? 'bad' : high(Math.max(v.brakes.lineF, v.brakes.lineR) / 1e5, 100, 130)) },
  { id: 'slip', label: 'Glissement long.', doc: 'orange > 0,12 (pic du pneu), rouge > 0,25 (blocage / patinage)', eval: (v) => high(maxOf(v.corners.map((c) => Math.abs(c.slipRatio))), 0.12, 0.25) },
  { id: 'alpha', label: 'Dérive', doc: 'orange > 8°, rouge > 14°', eval: (v) => high(maxOf(v.corners.map((c) => Math.abs(c.slipAngle))) * (180 / Math.PI), 8, 14) },
  { id: 'clutch', label: 'Patinage embrayage', doc: 'pédale relâchée : orange > 150 tr/min d\'écart, rouge > 800 tr/min (débrayé, l\'écart est normal)', eval: (v) => (v.clutch.engagement() > 0.95 && v.gearbox.hasPedal && !v.gearbox.isShifting ? high(Math.abs(v.clutchSlipRpm), 150, 800) : 'ok') },
  { id: 'knock', label: 'Cliquetis', doc: 'orange : le calculateur retarde l\'allumage de plus de 3°, rouge : plus de 9°', eval: (v) => high(v.engine.knockRetard, 3, 9) },
  { id: 'rail', label: 'Pression d\'essence', doc: 'orange < 2,6 bar, rouge < 2 bar (contact mis)', eval: (v) => (v.engine.ignition && v.thermal ? low(v.engine.rail.bar, 2.6, 2) : 'ok') },
  { id: 'clutchT', label: 'Embrayage chaud', doc: 'orange > 250 °C, rouge > 380 °C (la garniture glace et patine)', eval: (v) => high(v.clutch.liningC, 250, 380) },
  { id: 'synchro', label: 'Synchros', doc: 'orange < 60 %, rouge < 25 %', eval: (v) => low(Math.min(...v.gearbox.synchro) * 100, 60, 25) },
  { id: 'tireT', label: 'Pneus chauds', doc: 'orange > 120 °C, rouge > 170 °C (la gomme graisse)', eval: (v) => high(maxOf(v.tires.map((t) => t.surfC)), 120, 170) },
  { id: 'tread', label: 'Gomme', doc: 'orange < 3 mm, rouge < 1,2 mm', eval: (v) => low(Math.min(...v.tires.map((t) => t.treadMm)), 3, 1.2) },
  { id: 'impact', label: 'Choc', doc: 'orange > 3 m/s, rouge > 6 m/s (percement du réservoir)', eval: (v) => high(v.impactDeltaV, 3, 6) },
  { id: 'dmgEngine', label: 'Santé moteur', doc: 'orange < 60 %, rouge < 20 %', eval: (v) => low(v.damage.engine * 100, 60, 20) },
  { id: 'dmgTires', label: 'Santé pneus', doc: 'orange < 70 %, rouge < 40 %', eval: (v) => low(Math.min(...v.damage.tires) * 100, 70, 40) },
  { id: 'dmgBrakes', label: 'Santé freins', doc: 'orange < 60 %, rouge < 30 %', eval: (v) => low(Math.min(v.damage.brakeFront, v.damage.brakeRear) * 100, 60, 30) },
  { id: 'dmgBattery', label: 'Santé batterie', doc: 'orange < 70 %, rouge < 30 %', eval: (v) => low(v.damage.battery * 100, 70, 30) },
  { id: 'char', label: 'Carbonisation', doc: 'orange > 10 %, rouge > 30 %', eval: (v) => high(v.damage.body * 100, 10, 30) },
];

export function evaluate(v: Vehicle, tr: AlertTracker): Record<string, Level> {
  const out: Record<string, Level> = {};
  for (const r of RULES) out[r.id] = r.eval(v, tr);
  return out;
}

/** Grandeurs dont on suit la dérivée (à fournir à `AlertTracker.update`). */
export function trackedValues(v: Vehicle): Record<string, number> {
  return { fuel: v.fuel.volumeL, wall: v.fuel.wallTemp, volt: v.electrical.voltage, disc: Math.max(...v.brakes.discT) };
}
