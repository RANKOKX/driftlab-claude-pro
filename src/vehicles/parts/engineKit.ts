import type { BoostSpec, DieselSpec, EngineLayout, EngineSpec } from '../types';
import { CALIBRATION } from './calibration';

/**
 * Fabrique de moteurs. On ne donne que ce qui les distingue (cylindres, alésage, course, régime, suralimentation, énergie) ; le reste
 * suit les règles de dimensionnement habituelles : soupapes selon l'alésage, conduits et papillon selon le débit, masses selon la taille.
 * Aucune courbe de couple : la puissance de chaque moteur résulte du calcul des gaz dans ses cylindres.
 */
export interface EngineRecipe {
  bore: number; // mm
  stroke: number; // mm
  ratio: number; // rapport volumétrique
  order: number[]; // ordre d'allumage
  layout: EngineLayout;
  idle: number;
  max: number; // tr/min, limiteur
  /** Régime où les conduits d'admission sont accordés, et fermeture de l'admission (° de cycle). */
  tuned: number;
  close?: number;
  open?: number;
  exOpen?: number;
  /** Moteur « de course » : conduits d'admission et levée de soupapes plus grands. */
  race?: boolean;
  /** Deux soupapes par cylindre au lieu de quatre. */
  pushrod?: boolean;
  octane?: number;
  lambda?: number;
  turbulence?: number;
  /** Facteurs sur l'inertie du vilebrequin et sur les frottements. */
  flywheel?: number;
  rub?: number;
  /** Injection directe (sinon dans le conduit d'admission). */
  direct?: boolean;
  boost?: Partial<BoostSpec> & { kind: BoostSpec['kind']; maxRatio: number };
  diesel?: DieselSpec;
}

const RHO = 1.2;

export const litres = (e: { cylinders: number; bore: number; stroke: number }): number => (e.cylinders * Math.PI * e.bore * e.bore * e.stroke * 1000) / 4;

/** @param id identifiant du moteur dans les relevés du banc (avance à l'allumage et couple mesuré). */
export function buildEngine(o: EngineRecipe, id = ''): EngineSpec {
  const cal = CALIBRATION[id];
  const n = o.order.length;
  const bore = o.bore / 1000;
  const stroke = o.stroke / 1000;
  const v1 = (Math.PI * bore * bore * stroke) / 4;
  const Vd = v1 * n;
  const L = Vd * 1000;
  const k = bore / 0.086;
  const d = o.diesel;
  const pr = o.boost?.maxRatio ?? 1;
  // débit d'air au régime maximal (kg/s) : il dimensionne papillon, échappement, turbo et injecteurs
  const air = (Vd / 2) * (o.max / 60) * RHO * 0.95;
  const boost: BoostSpec | undefined = o.boost && {
    count: 1,
    taper: 0.12,
    taperFrom: o.max - 1500,
    wheel: 0.0135 * Math.sqrt((air * pr * 1000) / 60 / (o.boost.count ?? 1)) + 0.0065,
    flow: o.boost.kind === 'turbo' ? (air * pr * 1.22) / (o.boost.count ?? 1) : (Vd / 2) * 0.95,
    inertia: 0,
    maxU: 540,
    turbineArea: 4.3e-4 * ((air * pr) / 0.3),
    gate: 2.4,
    etaT: 0.7,
    cooler: 0.72,
    volume: 0.004 + 0.0018 * L,
    ratio: 2.3,
    ...o.boost,
  };
  if (boost && !boost.inertia) boost.inertia = 2.6e-5 * Math.pow(boost.wheel / 0.027, 2.6);
  const close = o.close ?? 612;
  const open = o.open ?? (o.race ? 338 : 350);
  const lift = o.race ? 1.12 : 1;
  const flow = Math.max(air * (d ? pr : Math.pow(pr, 0.75)), 1e-3);
  const fuel1 = (air * pr) / n / 14.7 / 0.88; // kg/s de carburant par cylindre à pleine puissance
  return {
    cylinders: n,
    layout: o.layout,
    boost,
    diesel: d,
    bore,
    stroke,
    rodLength: stroke * 1.62 + 0.004,
    reciprocatingMass: 0.52 * Math.pow(k, 2.6) * (d ? 1.35 : 1) * (o.max > 8000 ? 0.82 : 1),
    compressionRatio: o.ratio,
    inertia: (0.05 + 0.03 * n + 0.03 * L) * (d ? 1.25 : 1) * (o.flywheel ?? 1),
    torqueCurve: cal?.torque ?? [[0, 0]], // relevé du banc d'essai, pour l'affichage et les tests
    idleRpm: o.idle,
    limiterRpm: o.max,
    limiterHysteresis: 120,
    stallRpm: d ? 240 : 280,
    starterCutoffRpm: 650,
    startedRpm: d ? 380 : 420,
    friction: [0.75 * L * (o.rub ?? 1), 0.0002 * L * (o.rub ?? 1), 0.45e-7 * L * (o.rub ?? 1)],
    firingOrder: o.order,
    thermo: {
      intakeValve: { count: o.pushrod ? 1 : 2, diameter: (o.pushrod ? 0.53 : 0.401) * bore, maxLift: (o.pushrod ? 0.148 : 0.1515) * bore * lift, open, close, cd: 0.8 },
      exhaustValve: { count: o.pushrod ? 1 : 2, diameter: (o.pushrod ? 0.42 : 0.337) * bore, maxLift: (o.pushrod ? 0.14 : 0.137) * bore * lift, open: o.exOpen ?? 120, close: 720 - open, cd: 0.72 },
      camShift: o.race ? 18 : undefined,
      runner: { length: (0.292 * 6000) / o.tuned, area: 1.103e-3 * (o.race ? 1.3 : 1) * k * k * Math.sqrt((o.max * stroke) / (7600 * 0.086)), portVolume: 2.0e-4 * (v1 / 4.995e-4), lossCoeff: 1 },
      plenumVolume: 1.85 * Vd,
      throttle: { bore: d ? 0.075 * Math.sqrt(flow / 0.144) : 0.065 * Math.sqrt(flow / 0.144), cd: 0.8, minAngleDeg: 1, pedalExponent: d ? 1.15 : 1.5, leakArea: 1.5e-6 * (L / 2), iacMaxArea: 1.0e-4 * (L / 2) * (850 / o.idle) },
      exhaust: { plenumVolume: 2.0 * Vd, mufflerArea: 3.0e-3 * (air / 0.144) * (o.race ? 1.25 : 1) * (boost ? Math.pow(pr, 0.8) : 1) },
      combustion: { efficiency: d ? 0.985 : 0.97, wallTemp: 430, lambdaWot: d ? 1 : (o.lambda ?? 0.9), heatTransfer: d ? 0.9 : 1, turbulence: o.turbulence ?? 0.5, octane: o.octane ?? 98 },
      pistonFriction: { ring: 25 * k * (d ? 1.4 : 1), side: 0.015, viscous: 4 * k },
      injection: d
        ? { pressure: 1.6e8, staticFlow: 0.03 * (v1 / 5e-4), pumpFlow: (air * pr * 0.09) / 832 + 2e-5, pumpStall: 4e8, compliance: 2.2e-14 * n, density: 832 }
        : o.direct
          ? { pressure: 2e7, staticFlow: 4.6 * Math.max(fuel1, 1.4e-3), pumpFlow: 5e-5 * Math.max(1, (air * pr) / 0.13), pumpStall: 4.4e7, compliance: 4e-14 * n, density: 745, direct: true }
          : { pressure: 3e5, staticFlow: Math.max(1.18 * fuel1, 1.2e-3), pumpFlow: 5e-5 * Math.max(1, (air * pr) / 0.13), pumpStall: 6.5e5, compliance: 4e-12, density: 745 },
      spark: {
        map: cal?.spark?.map(([r, a]): [number, number] => [r, r <= 1000 ? Math.max(a, 8) : a]) ?? [
          [0, 14],
          [1000, 8],
          [3000, 17],
          [6000, 26],
          [9000, 32],
        ],
        lightLoadGain: boost && !d ? 27 : 13,
      },
    },
  };
}

// ---------------------------------------------------------------- dispositions
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
export const inline = (n: number): EngineLayout => ({ kind: 'ligne', axis: range(n).map(() => 0), row: range(n) });
/** Moteur en V numéroté banc par banc (1..n/2 à gauche, puis à droite) ; `half` = demi-angle entre les bancs. */
export const vee = (n: number, half: number, flip = 1): EngineLayout => ({ kind: half > 80 ? 'plat' : 'v', axis: range(n).map((i) => (i < n / 2 ? half : -half) * flip), row: range(n).map((i) => (i % (n / 2)) + (i < n / 2 ? 0 : 0.42)) });
/** Moteur en V numéroté en alternant les bancs (impairs à gauche, pairs à droite). */
export const veeAlt = (n: number, half: number, flip = 1): EngineLayout => ({ kind: half > 80 ? 'plat' : 'v', axis: range(n).map((i) => (i % 2 ? -half : half) * flip), row: range(n).map((i) => (i >> 1) + (i % 2 ? 0.42 : 0)) });
/** Seize cylindres en W : deux bancs de huit, chacun en V très fermé. */
export const doubleVee = (): EngineLayout => ({ kind: 'w', axis: range(16).map((i) => (i < 8 ? 45 : -45) + (i % 2 ? 7.5 : -7.5)), row: range(16).map((i) => (i % 8) * 0.5 + (i < 8 ? 0 : 0.25)) });
