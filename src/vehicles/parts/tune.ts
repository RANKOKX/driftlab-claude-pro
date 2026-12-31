import type { EngineSpec } from '../types';
import { TUNED } from './calibrationTune';

/** Préparation d'un moteur : 0 de série, 1 reprogrammé, 2 sport, 3 compétition. */
export const STAGES = 4;

const pick = (k: number, ...v: number[]): number => v[k];

/**
 * Moteur préparé. Aucun « bonus » de puissance : on change ce qu'un préparateur change (pression de turbo, taille des roues, levée des soupapes,
 * conduits, papillon, ligne d'échappement, taux de compression, essence, bielles légères, régime maximal) et c'est la combustion simulée qui
 * donne le résultat. L'avance à l'allumage et la courbe de couple affichée ont été relevées au banc pour chaque préparation.
 */
export function tuneEngine(s: EngineSpec, id: string, stage: number): EngineSpec {
  const k = Math.max(0, Math.min(STAGES - 1, Math.round(stage)));
  if (!k) return s;
  const t = s.thermo;
  const cal = TUNED[`${id}+${k}`];
  // suralimentation : davantage de pression demande une roue plus grande, donc plus lourde et plus longue à lancer
  const b = s.boost;
  const more = b ? pick(k, 1, 1.2, 1.4, 1.75) : 1;
  const ratio = b ? 1 + (b.maxRatio - 1) * more : 1;
  const air = b ? ratio / b.maxRatio : pick(k, 1, 1.03, 1.07, 1.13);
  const wheel = Math.sqrt(air) * (b?.kind === 'turbo' ? pick(k, 1, 1, 1.02, 1.08) : 1);
  const breathe = b ? pick(k, 1, 1, 1.02, 1.05) : pick(k, 1, 1.02, 1.06, 1.11);
  const max = s.limiterRpm + (s.diesel ? pick(k, 0, 100, 200, 400) : b ? pick(k, 0, 0, 250, 500) : pick(k, 0, 200, 450, 850));
  const spark = cal?.spark?.map(([r, a]): [number, number] => [r, r <= 1000 ? Math.max(a, 8) : a]) ?? t.spark.map;
  return {
    ...s,
    boost: b && {
      ...b,
      maxRatio: ratio,
      wheel: b.wheel * wheel,
      flow: b.flow * (b.kind === 'turbo' ? air * pick(k, 1, 1, 1.05, 1.12) : 1),
      inertia: b.inertia * Math.pow(wheel, 2.6),
      turbineArea: b.turbineArea * (b.kind === 'turbo' ? air * pick(k, 1, 1, 1.03, 1.1) : 1),
      cooler: Math.min(0.9, b.cooler + pick(k, 0, 0.03, 0.08, 0.13)),
      ratio: b.ratio * (b.kind === 'turbo' ? 1 : pick(k, 1, 1.09, 1.2, 1.38)),
      taperFrom: b.taperFrom + (max - s.limiterRpm),
    },
    diesel: s.diesel && {
      ...s.diesel,
      fuelMap: [...s.diesel.fuelMap.map(([r, q]): [number, number] => [r, r < 900 ? q : q * pick(k, 1, 1.16, 1.32, 1.58)]), [max, s.diesel.fuelMap[s.diesel.fuelMap.length - 1][1] * pick(k, 1, 1.05, 1.15, 1.3)]],
      mixing: s.diesel.mixing * pick(k, 1, 0.97, 0.92, 0.85),
    },
    compressionRatio: s.compressionRatio + (s.diesel ? pick(k, 0, 0, -0.3, -0.8) : b ? 0 : pick(k, 0, 0.3, 0.8, 1.4)),
    reciprocatingMass: s.reciprocatingMass * pick(k, 1, 1, 0.94, 0.86),
    inertia: s.inertia * pick(k, 1, 1, 0.9, 0.78),
    torqueCurve: cal?.torque ?? s.torqueCurve.map(([r, q]): [number, number] => [r, q * pick(k, 1, 1.1, 1.22, 1.4)]),
    limiterRpm: max,
    thermo: {
      ...t,
      intakeValve: { ...t.intakeValve, maxLift: t.intakeValve.maxLift * breathe, close: t.intakeValve.close + (b || s.diesel ? 0 : pick(k, 0, 1, 3, 6)) },
      exhaustValve: { ...t.exhaustValve, maxLift: t.exhaustValve.maxLift * breathe },
      runner: { ...t.runner, area: t.runner.area * pick(k, 1, 1.03, 1.1, 1.2), length: t.runner.length * (s.limiterRpm / max) },
      throttle: { ...t.throttle, bore: t.throttle.bore * pick(k, 1, 1.02, 1.07, 1.14) },
      exhaust: { ...t.exhaust, mufflerArea: t.exhaust.mufflerArea * air * pick(k, 1, 1.12, 1.35, 1.7) },
      combustion: { ...t.combustion, octane: t.combustion.octane + (s.diesel ? 0 : pick(k, 0, b ? 3 : 1, b ? 7 : 4, b ? 15 : 9)), turbulence: t.combustion.turbulence * pick(k, 1, 1, 1.03, 1.08) },
      injection: { ...t.injection, staticFlow: t.injection.staticFlow * air * pick(k, 1, 1.1, 1.25, 1.5) * (s.diesel ? 1.1 : 1), pumpFlow: t.injection.pumpFlow * air * pick(k, 1, 1.15, 1.35, 1.7) },
      spark: { ...t.spark, map: spark },
    },
  };
}
