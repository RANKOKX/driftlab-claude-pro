import type { EngineSpec } from '../types';
import { buildEngine, doubleVee, inline, vee, veeAlt } from './engineKit';
import type { EngineRecipe } from './engineKit';
import { tuneEngine } from './tune';

export type Fuel = 'essence' | 'diesel';

export interface EnginePart {
  id: string;
  name: string;
  /** Famille affichée dans le garage : nombre et disposition des cylindres. */
  family: string;
  fuel: Fuel;
  text: string;
  mass: number; // kg, avec turbos et accessoires
  recipe: EngineRecipe | null; // null : moteur d'origine, décrit dans `sportCoupe.ts`
}

const E = (id: string, name: string, family: string, fuel: Fuel, mass: number, text: string, recipe: EngineRecipe | null): EnginePart => ({ id, name, family, fuel, mass, text, recipe });

/** Tous les moteurs thermiques. Leur couple et leur puissance sont relevés sur le banc d'essai virtuel, jamais écrits à la main. */
export const ENGINES: EnginePart[] = [
  E('i3-10t', '1.0 turbo', '3 cylindres en ligne', 'essence', 92, 'Petit, léger et sobre ; son turbo réagit vite.', {
    bore: 74, stroke: 77.5, ratio: 10, order: [1, 2, 3], layout: inline(3), idle: 900, max: 6500, tuned: 5200, close: 596, octane: 105, direct: true, boost: { kind: 'turbo', maxRatio: 2.15 },
  }),
  E('i4-16a', '1.6 atmosphérique', '4 cylindres en ligne', 'essence', 104, 'Simple et robuste, sans turbo.', {
    bore: 79, stroke: 81.4, ratio: 10.8, order: [1, 3, 4, 2], layout: inline(4), idle: 800, max: 6500, tuned: 5000, close: 600,
  }),
  E('i4-18h', '1.8 cycle Atkinson', '4 cylindres en ligne', 'essence', 108, 'Admission fermée très tard : moins de couple, mais un rendement élevé. Fait pour les hybrides.', {
    bore: 80.5, stroke: 88.3, ratio: 13, order: [1, 3, 4, 2], layout: inline(4), idle: 900, max: 5600, tuned: 4600, close: 648, lambda: 1, rub: 0.8,
  }),
  E('i4-20a', '2.0 atmosphérique sport', '4 cylindres en ligne', 'essence', 122, 'Le moteur d’origine de Driftlab : il monte à 7 600 tr/min.', null),
  E('i4-20t', '2.0 turbo', '4 cylindres en ligne', 'essence', 138, 'Un gros turbo sur un petit bloc : beaucoup de couple dès 2 500 tr/min.', {
    bore: 82.5, stroke: 92.8, ratio: 9.6, order: [1, 3, 4, 2], layout: inline(4), idle: 850, max: 7000, tuned: 5600, close: 604, octane: 105, direct: true, boost: { kind: 'turbo', maxRatio: 2.4 },
  }),
  E('i5-25t', '2.5 turbo', '5 cylindres en ligne', 'essence', 160, 'Cinq cylindres : un son rauque et reconnaissable.', {
    bore: 82.5, stroke: 92.8, ratio: 10, order: [1, 2, 4, 5, 3], layout: inline(5), idle: 800, max: 7000, tuned: 5600, close: 604, octane: 105, direct: true, boost: { kind: 'turbo', maxRatio: 2.35 },
  }),
  E('i6-30a', '3.0 atmosphérique', '6 cylindres en ligne', 'essence', 161, 'Parfaitement équilibré, il tourne comme une turbine.', {
    bore: 85, stroke: 88, ratio: 11.5, order: [1, 5, 3, 6, 2, 4], layout: inline(6), idle: 750, max: 7200, tuned: 5900, close: 612,
  }),
  E('i6-30t', '3.0 biturbo', '6 cylindres en ligne', 'essence', 189, 'Deux turbos, un par groupe de trois cylindres.', {
    bore: 84, stroke: 90, ratio: 9.5, order: [1, 5, 3, 6, 2, 4], layout: inline(6), idle: 750, max: 7200, tuned: 5800, close: 606, octane: 105, direct: true, boost: { kind: 'turbo', count: 2, maxRatio: 2.35 },
  }),
  E('f4-24t', '2.4 turbo à plat', '4 cylindres à plat', 'essence', 142, 'Pistons couchés face à face : le centre de gravité est très bas.', {
    bore: 94, stroke: 86, ratio: 10.2, order: [1, 3, 2, 4], layout: veeAlt(4, 90, -1), idle: 800, max: 6500, tuned: 5200, close: 600, octane: 105, direct: true, boost: { kind: 'turbo', maxRatio: 1.95 },
  }),
  E('f6-40a', '4.0 atmosphérique à plat', '6 cylindres à plat', 'essence', 195, 'Très sportif : il hurle jusqu’à 9 000 tr/min.', {
    bore: 102, stroke: 81.5, ratio: 13, order: [1, 6, 2, 4, 3, 5], layout: vee(6, 90), idle: 950, max: 9000, tuned: 7600, close: 616, race: true, octane: 101, flywheel: 0.75, turbulence: 0.55,
  }),
  E('v6-30t', '3.0 biturbo', 'V6', 'essence', 178, 'Compact : il entre partout, même en position centrale.', {
    bore: 84.5, stroke: 89, ratio: 9.8, order: [1, 4, 3, 6, 2, 5], layout: vee(6, 45, -1), idle: 750, max: 7000, tuned: 5700, close: 606, octane: 105, direct: true, boost: { kind: 'turbo', count: 2, maxRatio: 2.3 },
  }),
  E('v8-50a', '5.0 atmosphérique', 'V8', 'essence', 202, 'Grand V8 à vilebrequin croisé : couple immédiat et son grave.', {
    bore: 92.2, stroke: 92.7, ratio: 11.5, order: [1, 5, 4, 2, 6, 3, 7, 8], layout: vee(8, 45), idle: 700, max: 7200, tuned: 5700, close: 610,
  }),
  E('v8-40t', '4.0 biturbo', 'V8', 'essence', 220, 'Turbos logés au creux du V : réponse rapide et couple énorme.', {
    bore: 86, stroke: 86, ratio: 9.6, order: [1, 5, 4, 8, 6, 3, 7, 2], layout: vee(8, 45), idle: 700, max: 7200, tuned: 5800, close: 606, octane: 105, direct: true, boost: { kind: 'turbo', count: 2, maxRatio: 2.45 },
  }),
  E('v8-62c', '6.2 compresseur', 'V8', 'essence', 262, 'Compresseur entraîné par le vilebrequin : la poussée est là dès le ralenti.', {
    bore: 103.25, stroke: 92, ratio: 10, order: [1, 8, 7, 2, 6, 5, 4, 3], layout: veeAlt(8, 45), idle: 680, max: 6600, tuned: 5200, close: 606, pushrod: true, octane: 100, boost: { kind: 'compresseur', maxRatio: 1.68 },
  }),
  E('v10-52a', '5.2 atmosphérique', 'V10', 'essence', 221, 'Dix cylindres sans turbo : il grimpe jusqu’à 8 700 tr/min.', {
    bore: 84.5, stroke: 92.8, ratio: 12.7, order: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9], layout: vee(10, 45, -1), idle: 950, max: 8700, tuned: 8300, close: 616, race: true, octane: 101, flywheel: 0.75, turbulence: 0.55,
  }),
  E('v12-65a', '6.5 atmosphérique', 'V12', 'essence', 248, 'Douze cylindres : la référence des voitures de prestige et de course.', {
    bore: 94, stroke: 78, ratio: 12.6, order: [1, 7, 5, 11, 3, 9, 6, 12, 2, 8, 4, 10], layout: vee(12, 30, -1), idle: 950, max: 9200, tuned: 7700, close: 616, race: true, octane: 101, flywheel: 0.7, turbulence: 0.55,
  }),
  E('v12-60t', '6.0 biturbo', 'V12', 'essence', 285, 'Silence, douceur et couple immense : le moteur des limousines.', {
    bore: 85, stroke: 88.5, ratio: 9.4, order: [1, 7, 5, 11, 3, 9, 6, 12, 2, 8, 4, 10], layout: vee(12, 30, -1), idle: 600, max: 6300, tuned: 4900, close: 600, octane: 105, direct: true, boost: { kind: 'turbo', count: 2, maxRatio: 1.95 },
  }),
  E('w16-80t', '8.0 quadriturbo', 'W16', 'essence', 398, 'Seize cylindres et quatre turbos : le plus puissant du garage.', {
    bore: 86, stroke: 86, ratio: 9, order: [1, 14, 9, 4, 7, 12, 15, 6, 13, 8, 3, 16, 11, 2, 5, 10], layout: doubleVee(), idle: 700, max: 7000, tuned: 5800, close: 606, octane: 105, direct: true, boost: { kind: 'turbo', count: 4, maxRatio: 2.55 },
  }),
  E('d4-20t', '2.0 turbo diesel', '4 cylindres en ligne', 'diesel', 152, 'Pas de bougies : le gazole s’enflamme seul dans l’air comprimé. Sobre et coupleux.', {
    bore: 81, stroke: 95.5, ratio: 15.8, order: [1, 3, 4, 2], layout: inline(4), idle: 780, max: 4900, tuned: 3800, close: 578, exOpen: 128, boost: { kind: 'turbo', maxRatio: 2.75, vanes: true, turbineArea: 2.0e-4, gate: 4.2 },
    diesel: { fuelMap: [[0, 3e-5], [1000, 3.6e-5], [1700, 7.5e-5], [3000, 7.4e-5], [4000, 6.5e-5], [4900, 5e-5]], timing: [[0, 4], [1000, 3], [2000, 4], [3000, 9], [4000, 14], [5000, 18]], smokeLambda: 1.25, mixing: 4.6e-4, pilot: 0.06 },
  }),
  E('d6-30t', '3.0 biturbo diesel', '6 cylindres en ligne', 'diesel', 218, 'Force de camion et douceur de berline.', {
    bore: 84, stroke: 90, ratio: 16, order: [1, 5, 3, 6, 2, 4], layout: inline(6), idle: 700, max: 5200, tuned: 4000, close: 580, exOpen: 128, boost: { kind: 'turbo', count: 2, maxRatio: 3, vanes: true, turbineArea: 3.1e-4, gate: 4.4 },
    diesel: { fuelMap: [[0, 3e-5], [1000, 3.8e-5], [1700, 8.6e-5], [3000, 8.5e-5], [4300, 7.2e-5], [5200, 5.2e-5]], timing: [[0, 4], [1000, 3], [2000, 4], [3000, 9], [4000, 14], [5000, 18]], smokeLambda: 1.25, mixing: 4.4e-4, pilot: 0.06 },
  }),
  E('d8-67t', '6.7 turbo diesel', 'V8', 'diesel', 420, 'Le moteur des gros pick-up : un couple de tracteur.', {
    bore: 99, stroke: 108, ratio: 15.8, order: [1, 3, 7, 2, 6, 5, 4, 8], layout: vee(8, 45), idle: 650, max: 3900, tuned: 2800, close: 574, exOpen: 130, boost: { kind: 'turbo', maxRatio: 2.8, vanes: true, turbineArea: 5.0e-4, gate: 4.2 },
    diesel: { fuelMap: [[0, 6e-5], [900, 7.5e-5], [1600, 1.38e-4], [2400, 1.36e-4], [3200, 1.1e-4], [3900, 8e-5]], timing: [[0, 3], [1000, 1], [2000, 5], [3000, 10], [4000, 15]], smokeLambda: 1.25, mixing: 5e-4, pilot: 0.05 },
  }),
];

const cache = new Map<string, EngineSpec>();
/** Fiche physique complète d'un moteur du catalogue, préparé ou non (`tune` : 0 de série … 3 compétition). */
export function engineSpec(id: string, original: EngineSpec, tune = 0): EngineSpec {
  if (tune) {
    const key = `${id}+${tune}`;
    let t = cache.get(key);
    if (!t) cache.set(key, (t = tuneEngine(engineSpec(id, original), id, tune)));
    return t;
  }
  const part = ENGINES.find((e) => e.id === id);
  if (!part?.recipe) return original;
  let s = cache.get(id);
  if (!s) cache.set(id, (s = buildEngine(part.recipe, id)));
  return s;
}
