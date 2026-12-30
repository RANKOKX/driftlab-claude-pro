import type { Design } from './build';
import type { Shape } from './surface';

export type FamilyId = 'citadine' | 'berline' | 'sport' | 'supercar' | 'suv' | '4x4' | 'pickup' | 'limousine';

export interface Body {
  id: string;
  name: string;
  family: FamilyId;
  text: string;
  design: Design;
}

type Patch = Partial<Omit<Design, 'shape'>> & { shape?: Partial<Shape> };
const B = (id: string, name: string, family: FamilyId, text: string, base: Design, p: Patch): Body => ({ id, name, family, text, design: { ...base, ...p, shape: { ...base.shape, ...p.shape } } });

// ================================================================ citadines
const city: Design = {
  shape: {
    wb: 2.45, fo: 0.74, ro: 0.6, W: 1.72, H: 1.48, gc: 0.18,
    sh: [0.74, 0.92, 1.0, 1.05, 1.02], hood: 0.03, deck: 0.01,
    cowl: -0.36, header: -1.0, roofEnd: -2.62, back: -2.9, roof: [0.965, -1.45, 0.95],
    nf: 3.1, cf: 0.72, nr: 3.4, cr: 0.6, tuck: 0.08, lean: 0.045, fillet: 0.045, crest: 0.46,
    waist: 0.012, hipF: 0.025, hipR: 0.03, face: [0.05, 0.13], rump: [0.05, 0.06],
    ledge: 0.022, tumble: 0.16, crown: 0.045, pinch: 0.05, archF: 0.355, archR: 0.355, archN: 2.05, rF: 0.31, rR: 0.31, line: [0.74, 0.006], low: [0.2, 0.008],
  },
  doors: 4, rear: 'hayon', engine: 'avant', pillarB: -1.42, pillarC: -2.2, glassEnd: [-2.55, -2.42],
  lamp: { shape: 'amande', a: [0.46, 0.86], d: [-0.19, -0.05], slant: 0.05, led: 'virgule', modules: 2 },
  tail: { shape: 'coin', a: [0.5, 0.84], d: [-0.24, -0.04], led: 'contour', modules: 0 },
  grille: { shape: 'sourire', w: 0.44, y: [0.52, 0.72], fill: 'nid', frame: 'noir' },
  intake: { shape: 'trapeze', w: 0.5, y: [0.08, 0.34], fill: 'nid' }, clad: 1, bumper: 0.5, plateF: 0.44, spoiler: 'becquet',
};
// ================================================================ berlines et breaks
const sedan: Design = {
  shape: {
    wb: 2.85, fo: 0.82, ro: 1.0, W: 1.86, H: 1.44, gc: 0.17,
    sh: [0.72, 0.87, 0.97, 1.04, 1.03], hood: 0.03, deck: 0.015,
    cowl: -0.5, header: -1.28, roofEnd: -2.6, back: -3.28, roof: [0.965, -1.75, 0.945],
    nf: 3.4, cf: 0.8, nr: 3.7, cr: 0.8, tuck: 0.075, lean: 0.05, fillet: 0.042, crest: 0.48,
    waist: 0.018, hipF: 0.02, hipR: 0.03, face: [0.05, 0.1], rump: [0.06, 0.04],
    ledge: 0.025, tumble: 0.18, crown: 0.045, pinch: 0.08, archF: 0.385, archR: 0.385, archN: 2.05, rF: 0.345, rR: 0.345, line: [0.79, 0.008], low: [0.2, 0.01],
  },
  doors: 4, rear: 'coffre', engine: 'avant', pillarB: -1.66, pillarC: -2.54, glassEnd: [-2.98, -2.62],
  lamp: { shape: 'lame', a: [0.5, 0.98], d: [-0.17, -0.055], slant: 0.02, led: 'double', modules: 3 },
  tail: { shape: 'fine', a: [0.34, 0.98], d: [-0.2, -0.085], led: 'barre', modules: 0 },
  grille: { shape: 'hexa', w: 0.42, y: [0.3, 0.84], fill: 'barres', frame: 'chrome' },
  intake: { shape: 'rect', w: 0.68, y: [0.04, 0.17], fill: 'nid' }, clad: 0, bumper: 0.48, plateF: 0.24,
};
// ================================================================ sportives
const sport: Design = {
  shape: {
    wb: 2.62, fo: 0.88, ro: 0.86, W: 1.88, H: 1.28, gc: 0.13,
    sh: [0.6, 0.79, 0.87, 0.95, 0.93], hood: 0.03, deck: 0.015,
    cowl: -0.62, header: -1.36, roofEnd: -1.95, back: -2.95, roof: [0.965, -1.62, 0.955],
    nf: 2.9, cf: 0.86, nr: 3.2, cr: 0.76, tuck: 0.07, lean: 0.06, fillet: 0.05, crest: 0.48,
    waist: 0.035, hipF: 0.04, hipR: 0.07, face: [0.02, 0.16], rump: [0.06, 0.05],
    ledge: 0.03, tumble: 0.2, crown: 0.04, pinch: 0.14, archF: 0.38, archR: 0.39, archN: 2.05, rF: 0.34, rR: 0.35, line: [0.78, 0.01], low: [0.2, 0.014],
  },
  doors: 2, rear: 'coffre', engine: 'avant', pillarB: -1.9, glassEnd: [-2.45, -2.02], frameless: true,
  lamp: { shape: 'lame', a: [0.52, 0.98], d: [-0.17, -0.05], slant: 0.04, led: 'virgule', modules: 2 },
  tail: { shape: 'lame', a: [0.4, 0.94], d: [-0.19, -0.075], led: 'double', modules: 0 },
  grille: { shape: 'trapeze', w: 0.5, y: [0.16, 0.56], fill: 'nid', frame: 'noir' }, vents: { a: [0.66, 0.92], y: [0.12, 0.48], shape: 'lame' },
  clad: 0, bumper: 0.46, plateF: 0.12, spoiler: 'lèvre',
};
// ================================================================ supercars
const supercar: Design = {
  shape: {
    wb: 2.68, fo: 1.0, ro: 0.82, W: 1.98, H: 1.15, gc: 0.1,
    sh: [0.46, 0.72, 0.78, 0.9, 0.93], hood: -0.02, deck: 0.03,
    cowl: -0.3, header: -1.2, roofEnd: -1.7, back: -2.85, roof: [0.97, -1.42, 0.965],
    nf: 2.7, cf: 0.96, nr: 3.4, cr: 0.72, tuck: 0.06, lean: 0.08, fillet: 0.05, crest: 0.42,
    waist: 0.06, hipF: 0.06, hipR: 0.1, face: [-0.02, 0.24], rump: [0.1, 0.03],
    ledge: 0.05, tumble: 0.22, crown: 0.035, pinch: 0.2, archF: 0.385, archR: 0.4, archN: 2.05, rF: 0.34, rR: 0.36, line: [0.72, 0.014], low: [0.22, 0.03],
  },
  doors: 2, rear: 'coffre', engine: 'central', pillarB: -1.55, glassEnd: [-1.95, -1.65], frameless: true,
  lamp: { shape: 'lame', a: [0.56, 0.96], d: [-0.15, -0.05], slant: 0.06, led: 'virgule', modules: 2 },
  tail: { shape: 'fine', a: [0.36, 0.94], d: [-0.17, -0.1], led: 'barre', modules: 0 },
  grille: { shape: 'aucune', w: 0.3, y: [0.1, 0.4], fill: 'nid' }, vents: { a: [0.34, 0.9], y: [0.1, 0.62], shape: 'losange' },
  clad: 0, bumper: 0.5, plateF: 0.12, sideVent: true, spoiler: 'aileron',
};
// ================================================================ SUV
const suv: Design = {
  shape: {
    wb: 2.8, fo: 0.86, ro: 0.9, W: 1.93, H: 1.66, gc: 0.25,
    sh: [0.9, 1.05, 1.13, 1.19, 1.14], hood: 0.035, deck: 0.01,
    cowl: -0.46, header: -1.16, roofEnd: -3.02, back: -3.45, roof: [0.965, -1.75, 0.955],
    nf: 3.6, cf: 0.8, nr: 3.8, cr: 0.72, tuck: 0.075, lean: 0.045, fillet: 0.05, crest: 0.46,
    waist: 0.015, hipF: 0.03, hipR: 0.035, face: [0.07, 0.1], rump: [0.07, 0.05],
    ledge: 0.022, tumble: 0.18, crown: 0.05, pinch: 0.07, archF: 0.42, archR: 0.42, archN: 2.3, rF: 0.37, rR: 0.37, line: [0.77, 0.009], low: [0.24, 0.014],
  },
  doors: 4, rear: 'hayon', engine: 'avant', pillarB: -1.6, pillarC: -2.5, glassEnd: [-3.02, -2.86],
  lamp: { shape: 'lame', a: [0.54, 1.0], d: [-0.19, -0.07], slant: 0.0, led: 'double', modules: 3 },
  tail: { shape: 'fine', a: [0.3, 0.98], d: [-0.22, -0.1], led: 'barre', modules: 0 },
  grille: { shape: 'hexa', w: 0.44, y: [0.38, 0.86], fill: 'nid', frame: 'chrome' },
  intake: { shape: 'trapeze', w: 0.62, y: [0.08, 0.26], fill: 'nid' }, clad: 2, bumper: 0.46, plateF: 0.33, bars: 'rails', spoiler: 'becquet',
};
// ================================================================ 4×4
const offroad: Design = {
  shape: {
    wb: 2.75, fo: 0.68, ro: 0.72, W: 1.92, H: 1.86, gc: 0.33,
    sh: [1.08, 1.13, 1.17, 1.19, 1.18], hood: 0.02, deck: 0.0,
    cowl: -0.42, header: -0.72, roofEnd: -3.24, back: -3.33, roof: [0.985, -1.6, 0.985],
    nf: 7, cf: 0.4, nr: 8, cr: 0.3, tuck: 0.03, lean: 0.02, fillet: 0.028, crest: 0.5,
    waist: 0.0, hipF: 0.03, hipR: 0.03, face: [0.05, 0.02], rump: [0.03, 0.0],
    ledge: 0.02, tumble: 0.08, crown: 0.025, pinch: 0.02, archF: 0.47, archR: 0.47, archN: 3.4, rF: 0.405, rR: 0.405, line: [0.86, 0.006],
  },
  doors: 4, rear: 'hayon', engine: 'avant', pillarB: -1.52, pillarC: -2.42, lean: 0.02, glassEnd: [-3.08, -3.05],
  lamp: { shape: 'rond', a: [0.56, 0.78], d: [-0.31, -0.09], led: 'anneau', modules: 1 },
  tail: { shape: 'rect', a: [0.78, 0.9], d: [-0.34, -0.08], led: 'contour', modules: 0 },
  grille: { shape: 'rect', w: 0.5, y: [0.55, 0.9], fill: 'lames', frame: 'noir' },
  clad: 3, bumper: 0.36, plateF: 0.2, bars: 'galerie', spare: true,
};
// ================================================================ pick-up
const truck: Design = {
  shape: {
    wb: 3.45, fo: 0.92, ro: 1.18, W: 1.98, H: 1.84, gc: 0.33,
    sh: [1.08, 1.16, 1.2, 1.22, 1.22], hood: 0.035, deck: 0.0,
    cowl: -0.55, header: -1.12, roofEnd: -2.62, back: -2.72, roof: [0.975, -1.7, 0.965],
    nf: 5, cf: 0.6, nr: 9, cr: 0.3, tuck: 0.04, lean: 0.03, fillet: 0.035, crest: 0.48,
    waist: 0.0, hipF: 0.03, hipR: 0.03, face: [0.06, 0.05], rump: [0.02, 0.0],
    ledge: 0.02, tumble: 0.14, crown: 0.04, pinch: 0.02, archF: 0.47, archR: 0.47, archN: 2.7, rF: 0.405, rR: 0.405, line: [0.84, 0.008], low: [0.22, 0.008],
  },
  doors: 4, rear: 'benne', engine: 'avant', pillarB: -1.6, pillarC: -2.5, lean: 0.03, glassEnd: [-2.52, -2.48],
  lamp: { shape: 'coin', a: [0.52, 0.98], d: [-0.27, -0.07], led: 'contour', modules: 2 },
  tail: { shape: 'rect', a: [0.84, 1.04], d: [-0.38, -0.05], led: 'contour', modules: 0 },
  grille: { shape: 'rect', w: 0.5, y: [0.42, 0.92], fill: 'barres', frame: 'chrome' },
  intake: { shape: 'trapeze', w: 0.5, y: [0.1, 0.27], fill: 'nid' }, clad: 2, bumper: 0.36, plateF: 0.33,
};
// ================================================================ limousines
const limo: Design = {
  shape: {
    wb: 3.4, fo: 0.88, ro: 1.14, W: 1.94, H: 1.5, gc: 0.17,
    sh: [0.82, 0.95, 1.02, 1.06, 1.04], hood: 0.045, deck: 0.02,
    cowl: -0.62, header: -1.3, roofEnd: -3.15, back: -3.78, roof: [0.965, -2.0, 0.95],
    nf: 3.9, cf: 0.72, nr: 4.0, cr: 0.8, tuck: 0.06, lean: 0.05, fillet: 0.045, crest: 0.5,
    waist: 0.01, hipF: 0.015, hipR: 0.025, face: [0.05, 0.06], rump: [0.06, 0.05],
    ledge: 0.028, tumble: 0.18, crown: 0.045, pinch: 0.07, archF: 0.4, archR: 0.4, archN: 2.05, rF: 0.36, rR: 0.36, line: [0.8, 0.007], low: [0.18, 0.008],
  },
  doors: 4, rear: 'coffre', engine: 'avant', pillarB: -1.78, pillarC: -2.95, glassEnd: [-3.45, -3.12],
  lamp: { shape: 'rect', a: [0.58, 0.98], d: [-0.2, -0.08], led: 'contour', modules: 3 },
  tail: { shape: 'rect', a: [0.62, 0.98], d: [-0.24, -0.09], led: 'contour', modules: 0 },
  grille: { shape: 'rect', w: 0.38, y: [0.34, 0.95], fill: 'lames', frame: 'chrome' },
  intake: { shape: 'rect', w: 0.66, y: [0.05, 0.17], fill: 'barres' }, clad: 0, bumper: 0.45, plateF: 0.24,
};


/** Les 80 carrosseries. Toutes sont des dessins originaux : ni marque, ni modèle existant. */
export const BODIES: Body[] = [
  // ---------------------------------------------------------------- citadines
  B('cit-grenadine', 'Grenadine', 'citadine', 'La petite voiture à tout faire : cinq portes, facile à garer.', city, {}),
  B('cit-puce', 'Puce', 'citadine', 'Minuscule et haute sur pattes, elle se gare partout.', city, {
    doors: 2, pillarB: -1.5, glassEnd: [-2.02, -1.92], rear: 'hayon', spoiler: undefined, clad: 1,
    shape: { wb: 2.0, fo: 0.58, ro: 0.5, W: 1.58, H: 1.54, sh: [0.8, 0.95, 1.02, 1.05, 1.0], cowl: -0.16, header: -0.68, roofEnd: -2.05, back: -2.36, roof: [0.965, -1.1, 0.94], nf: 2.7, cf: 0.56, nr: 2.9, cr: 0.48, rF: 0.29, rR: 0.29, archF: 0.335, archR: 0.335, face: [0.03, 0.12] },
    lamp: { shape: 'rond', a: [0.42, 0.63], d: [-0.27, -0.06], led: 'anneau', modules: 1 }, tail: { shape: 'rond', a: [0.5, 0.66], d: [-0.26, -0.1], led: 'anneau', modules: 0 },
    grille: { shape: 'aucune', w: 0.3, y: [0.5, 0.6], fill: 'plein' }, intake: { shape: 'ovale', w: 0.42, y: [0.1, 0.36], fill: 'nid', frame: 'noir' }, plateF: 0.5,
  }),
  B('cit-ricochet', 'Ricochet', 'citadine', 'Trois portes, ailes larges et gros becquet : la petite bombe.', city, {
    doors: 2, pillarB: -1.72, glassEnd: [-2.42, -2.26], clad: 0, spoiler: 'becquet', scoop: 'capot',
    shape: { W: 1.8, H: 1.4, gc: 0.14, sh: [0.7, 0.88, 0.95, 1.02, 1.0], hipF: 0.06, hipR: 0.075, waist: 0.03, tuck: 0.06, rF: 0.325, rR: 0.325, archF: 0.36, archR: 0.36, low: [0.2, 0.018], line: [0.76, 0.012] },
    lamp: { shape: 'lame', a: [0.5, 0.92], d: [-0.17, -0.045], slant: 0.05, led: 'croix', modules: 2 }, tail: { shape: 'losange', a: [0.46, 0.86], d: [-0.22, -0.06], led: 'double', modules: 0 },
    grille: { shape: 'trapeze', w: 0.56, y: [0.14, 0.62], fill: 'nid', frame: 'noir' }, vents: { a: [0.68, 0.9], y: [0.12, 0.42], shape: 'rect' }, intake: undefined, plateF: 0.2,
  }),
  B('cit-noisette', 'Noisette', 'citadine', 'Rondeurs d’autrefois, technique d’aujourd’hui.', city, {
    doors: 2, pillarB: -1.62, glassEnd: [-2.2, -1.95], frameless: true, clad: 0, spoiler: undefined,
    shape: { wb: 2.35, W: 1.66, H: 1.46, sh: [0.72, 0.94, 0.99, 1.02, 0.92], roofEnd: -2.25, back: -2.85, roof: [0.95, -1.35, 0.93], nf: 2.3, cf: 0.74, nr: 2.4, cr: 0.6, hipF: 0.05, hipR: 0.05, lean: 0.08, fillet: 0.08, crown: 0.07, face: [0.05, 0.22], rump: [0.05, 0.2], hood: 0.05, line: [0.7, 0], low: [0.2, 0] },
    lamp: { shape: 'rond', a: [0.5, 0.72], d: [-0.27, -0.05], led: 'anneau', modules: 1 }, tail: { shape: 'rond', a: [0.5, 0.65], d: [-0.24, -0.09], led: 'anneau', modules: 0 },
    grille: { shape: 'ovale', w: 0.26, y: [0.3, 0.56], fill: 'barres', frame: 'chrome' }, intake: undefined, plateF: 0.16,
  }),
  B('cit-cube', 'Cubik', 'citadine', 'Un cube sur roues : dehors petite, dedans immense.', city, {
    clad: 1, spoiler: undefined, lean: 0.01, glassEnd: [-2.66, -2.62], pillarC: -2.24,
    shape: { wb: 2.5, fo: 0.62, ro: 0.52, W: 1.7, H: 1.68, sh: [0.94, 1.0, 1.04, 1.05, 1.04], cowl: -0.3, header: -0.62, roofEnd: -2.88, back: -2.94, roof: [0.985, -1.5, 0.985], nf: 6, cf: 0.4, nr: 7, cr: 0.3, tumble: 0.07, lean: 0.02, fillet: 0.035, crown: 0.02, pinch: 0.02, face: [0.03, 0.03], rump: [0.02, 0.0], hood: 0.012, line: [0.82, 0.005], low: [0.2, 0], archN: 2.4 },
    lamp: { shape: 'rect', a: [0.5, 0.78], d: [-0.24, -0.09], led: 'points', modules: 2 }, tail: { shape: 'rect', a: [0.68, 0.8], d: [-0.4, -0.06], led: 'contour', modules: 0 },
    grille: { shape: 'rect', w: 0.46, y: [0.66, 0.84], fill: 'plein', frame: 'noir' }, intake: { shape: 'rect', w: 0.6, y: [0.1, 0.24], fill: 'barres' }, plateF: 0.4, bumper: 0.4,
  }),
  B('cit-farandole', 'Farandole', 'citadine', 'Petit monospace : capot court, pare-brise immense, quatre vraies places.', city, {
    clad: 0, spoiler: 'becquet', pillarB: -1.4, pillarC: -2.28, glassEnd: [-2.72, -2.62],
    shape: { wb: 2.6, fo: 0.76, ro: 0.6, W: 1.76, H: 1.62, sh: [0.78, 0.98, 1.05, 1.1, 1.06], cowl: -0.02, header: -1.02, roofEnd: -2.86, back: -3.06, roof: [0.95, -1.7, 0.95], nf: 2.8, face: [0.05, 0.18], rump: [0.05, 0.05], tumble: 0.17, hood: 0.045 },
    lamp: { shape: 'goutte', a: [0.42, 0.86], d: [-0.24, -0.04], slant: 0.08, led: 'contour', modules: 2 }, tail: { shape: 'coin', a: [0.56, 0.86], d: [-0.3, -0.04], led: 'virgule', modules: 0 },
    grille: { shape: 'sourire', w: 0.36, y: [0.44, 0.6], fill: 'barres', frame: 'chrome' },
  }),
  B('cit-zephyrine', 'Zéphyrine', 'citadine', 'Lisse comme un galet : pensée pour fendre l’air sans bruit.', city, {
    clad: 0, spoiler: 'becquet', frameless: true, pillarB: -1.45, pillarC: -2.24, glassEnd: [-2.7, -2.4],
    shape: { wb: 2.62, fo: 0.76, ro: 0.62, W: 1.78, H: 1.44, gc: 0.14, sh: [0.66, 0.88, 0.96, 1.04, 1.02], cowl: -0.14, header: -1.15, roofEnd: -2.5, back: -3.08, roof: [0.96, -1.65, 0.93], nf: 2.7, cf: 0.76, nr: 3, line: [0.72, 0.004], low: [0.2, 0.012], face: [0.04, 0.2] },
    lamp: { shape: 'fine', a: [0.4, 0.92], d: [-0.13, -0.07], slant: 0.05, led: 'barre', modules: 0 }, tail: { shape: 'fine', a: [0.2, 0.86], d: [-0.17, -0.1], led: 'barre', modules: 0, bar: true },
    grille: { shape: 'aucune', w: 0.3, y: [0.5, 0.6], fill: 'plein' }, intake: { shape: 'trapeze', w: 0.62, y: [0.05, 0.22], fill: 'nid' }, plateF: 0.36,
  }),
  B('cit-baladin', 'Baladin', 'citadine', 'La citadine qui se prend pour un baroudeur.', city, {
    clad: 3, bars: 'rails', spoiler: undefined,
    shape: { H: 1.56, gc: 0.23, W: 1.78, sh: [0.84, 0.99, 1.06, 1.1, 1.06], rF: 0.34, rR: 0.34, archF: 0.39, archR: 0.39, archN: 2.5, nf: 3.6, hipF: 0.035, hipR: 0.035 },
    lamp: { shape: 'fine', a: [0.44, 0.9], d: [-0.13, -0.06], slant: 0.02, led: 'barre', modules: 0 }, vents: { a: [0.56, 0.78], y: [0.36, 0.58], shape: 'rect' }, tail: { shape: 'losange', a: [0.46, 0.84], d: [-0.2, -0.06], led: 'croix', modules: 0 },
    grille: { shape: 'hexa', w: 0.42, y: [0.4, 0.74], fill: 'nid', frame: 'noir' }, intake: { shape: 'rect', w: 0.42, y: [0.08, 0.2], fill: 'nid' }, plateF: 0.3,
  }),
  B('cit-domino', 'Domino', 'citadine', 'Toit flottant et montants noirs : le chic des petites.', city, {
    frameless: true, clad: 1, spoiler: 'becquet', pillarB: -1.38, pillarC: -2.12, glassEnd: [-2.72, -2.3],
    shape: { wb: 2.5, H: 1.46, sh: [0.76, 0.93, 1.0, 1.08, 1.04], roofEnd: -2.4, back: -2.95, nf: 3.8, cf: 0.62, nr: 4.2, line: [0.8, 0.012] },
    lamp: { shape: 'coin', a: [0.48, 0.88], d: [-0.24, -0.05], led: 'virgule', modules: 2 }, tail: { shape: 'aile', a: [0.42, 0.84], d: [-0.2, -0.06], led: 'double', modules: 0 },
    grille: { shape: 'bouclier', w: 0.36, y: [0.24, 0.74], fill: 'nid', frame: 'chrome' }, intake: undefined, plateF: 0.4,
  }),
  B('cit-trefle', 'Trèfle', 'citadine', 'Deux places, un moteur, rien de trop.', city, {
    doors: 2, pillarB: -1.42, glassEnd: [-1.62, -1.5], clad: 2, spoiler: undefined,
    shape: { wb: 1.82, fo: 0.52, ro: 0.44, W: 1.62, H: 1.5, sh: [0.86, 0.98, 1.04, 1.08, 1.04], cowl: -0.1, header: -0.62, roofEnd: -1.82, back: -2.12, roof: [0.965, -1.0, 0.95], nf: 3.4, cf: 0.5, nr: 3.6, cr: 0.42, rF: 0.29, rR: 0.29, archF: 0.34, archR: 0.34, line: [0.7, 0.01] },
    lamp: { shape: 'oeil', a: [0.44, 0.72], d: [-0.28, -0.05], led: 'points', modules: 2 }, tail: { shape: 'oeil', a: [0.5, 0.72], d: [-0.28, -0.06], led: 'contour', modules: 0 },
    grille: { shape: 'trapeze', w: 0.32, y: [0.12, 0.4], fill: 'nid', frame: 'noir' }, intake: undefined, plateF: 0.5,
  }),
  // ---------------------------------------------------------------- berlines et breaks
  B('ber-sillage', 'Sillage', 'berline', 'La berline équilibrée : confort, coffre et belle ligne.', sedan, {}),
  B('ber-corvin', 'Corvin', 'berline', 'Quatre portes et un profil de coupé.', sedan, {
    frameless: true, pillarC: -2.5, glassEnd: [-2.96, -2.4], spoiler: 'lèvre',
    shape: { W: 1.92, H: 1.37, gc: 0.14, wb: 2.92, fo: 0.86, sh: [0.66, 0.84, 0.93, 1.01, 0.98], cowl: -0.58, header: -1.42, roofEnd: -2.35, back: -3.42, roof: [0.97, -1.8, 0.955], hipR: 0.055, waist: 0.035, rF: 0.35, rR: 0.355, tumble: 0.21, nf: 3.0, line: [0.76, 0.014], low: [0.2, 0.018] },
    lamp: { shape: 'lame', a: [0.54, 1.02], d: [-0.14, -0.045], slant: 0.04, led: 'virgule', modules: 3 }, tail: { shape: 'fine', a: [0.02, 1.0], d: [-0.16, -0.085], led: 'barre', modules: 0 },
    grille: { shape: 'trapeze', w: 0.54, y: [0.2, 0.62], fill: 'nid', frame: 'noir' }, vents: { a: [0.7, 0.98], y: [0.1, 0.42], shape: 'lame' }, intake: undefined, plateF: 0.16,
  }),
  B('ber-equipee', 'Équipée', 'berline', 'Le break qui avale les bagages de toute la famille.', sedan, {
    rear: 'hayon', bars: 'rails', spoiler: 'becquet', pillarC: -2.52, glassEnd: [-3.5, -3.28],
    shape: { H: 1.47, roofEnd: -3.35, back: -3.72, sh: [0.72, 0.87, 0.97, 1.03, 1.02], roof: [0.965, -1.8, 0.945], pinch: 0.06, rump: [0.06, 0.05] },
    tail: { shape: 'coin', a: [0.56, 0.98], d: [-0.24, -0.05], led: 'virgule', modules: 0 },
  }),
  B('ber-septentrion', 'Septentrion', 'berline', 'Grande routière : calandre verticale et ceinture haute.', sedan, {
    shape: { wb: 3.05, fo: 0.86, ro: 1.1, W: 1.93, H: 1.5, sh: [0.82, 0.95, 1.02, 1.08, 1.07], cowl: -0.56, header: -1.32, roofEnd: -2.85, back: -3.52, nf: 4.2, cf: 0.72, nr: 4.2, face: [0.05, 0.06], rF: 0.36, rR: 0.36, archF: 0.4, archR: 0.4, dome: [0.42, 0.018] }, pillarB: -1.74, pillarC: -2.74, glassEnd: [-3.2, -2.86],
    lamp: { shape: 'rect', a: [0.62, 1.04], d: [-0.17, -0.075], slant: 0.01, led: 'contour', modules: 4 }, tail: { shape: 'coin', a: [0.48, 1.0], d: [-0.24, -0.06], led: 'double', modules: 0 },
    grille: { shape: 'bouclier', w: 0.42, y: [0.16, 0.92], fill: 'lames', frame: 'chrome' }, vents: { a: [0.66, 0.98], y: [0.1, 0.3], shape: 'rect' }, intake: undefined, plateF: 0.12,
  }),
  B('ber-equipee-piste', 'Équipée Piste', 'berline', 'Le break surélevé, protégé pour les chemins.', sedan, {
    rear: 'hayon', bars: 'rails', clad: 3, pillarC: -2.52, glassEnd: [-3.48, -3.26],
    shape: { H: 1.56, gc: 0.24, wb: 2.86, roofEnd: -3.32, back: -3.7, sh: [0.82, 0.97, 1.06, 1.12, 1.1], rF: 0.365, rR: 0.365, archF: 0.415, archR: 0.415, archN: 2.4, roof: [0.965, -1.8, 0.945], pinch: 0.06, hipF: 0.035, hipR: 0.04 },
    lamp: { shape: 'coin', a: [0.52, 0.98], d: [-0.2, -0.06], led: 'double', modules: 2 }, tail: { shape: 'losange', a: [0.5, 0.96], d: [-0.22, -0.07], led: 'croix', modules: 0 },
    grille: { shape: 'rect', w: 0.44, y: [0.46, 0.84], fill: 'nid', frame: 'noir' }, intake: { shape: 'trapeze', w: 0.56, y: [0.08, 0.26], fill: 'nid' }, plateF: 0.32,
  }),
  B('ber-equerre', 'Équerre', 'berline', 'Tracée à la règle, comme dans les années quatre-vingt.', sedan, {
    lean: 0.02, glassEnd: [-3.0, -2.86], pillarC: -2.6,
    shape: { wb: 2.68, fo: 0.78, ro: 1.02, W: 1.74, H: 1.42, gc: 0.19, sh: [0.76, 0.86, 0.9, 0.93, 0.95], cowl: -0.55, header: -1.14, roofEnd: -2.72, back: -3.1, roof: [0.985, -1.8, 0.98], nf: 9, cf: 0.3, nr: 9, cr: 0.3, tumble: 0.13, lean: 0.02, fillet: 0.022, crown: 0.022, pinch: 0.02, hipF: 0.012, hipR: 0.012, waist: 0, face: [0.03, 0.03], rump: [0.02, 0.0], hood: 0.012, deck: 0.005, tuck: 0.03, line: [0.78, 0.005], low: [0.2, 0], rF: 0.315, rR: 0.315, archF: 0.355, archR: 0.355, archN: 2.8 },
    lamp: { shape: 'rect', a: [0.44, 0.84], d: [-0.2, -0.055], led: 'points', modules: 2 }, tail: { shape: 'rect', a: [0.42, 0.88], d: [-0.24, -0.07], led: 'double', modules: 0 },
    grille: { shape: 'rect', w: 0.4, y: [0.66, 0.92], fill: 'barres', frame: 'chrome' }, intake: { shape: 'rect', w: 0.6, y: [0.08, 0.2], fill: 'barres' }, plateF: 0.4, bumper: 0.44, spoiler: 'lèvre',
  }),
  B('ber-meandre', 'Méandre', 'berline', 'Une goutte d’eau : nez fermé, toit de verre fumé, rubans de lumière.', sedan, {
    rear: 'hayon', frameless: true, pillarB: -1.6, pillarC: -2.6, glassEnd: [-3.12, -2.55], spoiler: undefined,
    shape: { wb: 2.98, fo: 0.8, ro: 0.92, W: 1.92, H: 1.43, gc: 0.14, sh: [0.64, 0.88, 0.96, 1.04, 1.05], cowl: -0.18, header: -1.3, roofEnd: -2.5, back: -3.66, roof: [0.965, -1.95, 0.955], nf: 2.6, cf: 0.8, nr: 3.4, hood: 0.045, face: [0.03, 0.2], rump: [0.07, 0.02], line: [0.74, 0.005], low: [0.2, 0.014], rF: 0.35, rR: 0.35, tumble: 0.2 },
    lamp: { shape: 'fine', a: [0.42, 1.0], d: [-0.11, -0.06], slant: 0.04, led: 'barre', modules: 0 }, tail: { shape: 'fine', a: [0.02, 0.98], d: [-0.14, -0.085], led: 'barre', modules: 0 },
    grille: { shape: 'aucune', w: 0.3, y: [0.5, 0.6], fill: 'plein' }, intake: { shape: 'sourire', w: 0.7, y: [0.05, 0.2], fill: 'nid' }, plateF: 0.38,
  }),
  B('ber-palladio', 'Palladio', 'berline', 'Chromes, doubles phares ronds et longue malle : l’élégance des années soixante.', sedan, {
    lean: 0.02, pillarB: -1.62, pillarC: -2.56, glassEnd: [-2.9, -2.72],
    shape: { wb: 2.78, fo: 0.84, ro: 1.2, W: 1.8, H: 1.44, gc: 0.2, sh: [0.78, 0.89, 0.92, 0.93, 0.9], cowl: -0.6, header: -1.12, roofEnd: -2.62, back: -3.05, roof: [0.96, -1.8, 0.955], nf: 5, cf: 0.46, nr: 4, cr: 0.6, tumble: 0.17, lean: 0.05, fillet: 0.05, crown: 0.06, hood: 0.03, face: [0.06, 0.02], rump: [0.05, 0.12], line: [0.66, 0.008], low: [0.2, 0], rF: 0.325, rR: 0.325, archF: 0.36, archR: 0.35, hipF: 0.012, hipR: 0.012, waist: 0 },
    lamp: { shape: 'rond', a: [0.56, 0.73], d: [-0.22, -0.05], led: 'anneau', modules: 1 }, tail: { shape: 'losange', a: [0.5, 0.82], d: [-0.22, -0.08], led: 'contour', modules: 0 },
    grille: { shape: 'rect', w: 0.48, y: [0.52, 0.88], fill: 'barres', frame: 'chrome' }, intake: undefined, plateF: 0.26, bumper: 0.44,
  }),
  B('ber-velin', 'Vélin', 'berline', 'Compacte à hayon, sobre et bien dessinée.', sedan, {
    rear: 'hayon', spoiler: 'becquet', pillarB: -1.55, pillarC: -2.38, glassEnd: [-2.95, -2.68],
    shape: { wb: 2.66, fo: 0.82, ro: 0.72, W: 1.81, H: 1.46, sh: [0.72, 0.89, 0.98, 1.05, 1.03], cowl: -0.42, header: -1.14, roofEnd: -2.78, back: -3.12, roof: [0.965, -1.6, 0.945], rF: 0.335, rR: 0.335, archF: 0.375, archR: 0.375, rump: [0.05, 0.07], line: [0.8, 0.012] },
    lamp: { shape: 'aile', a: [0.48, 0.96], d: [-0.18, -0.045], slant: 0.02, led: 'virgule', modules: 2 }, tail: { shape: 'aile', a: [0.46, 0.94], d: [-0.2, -0.05], led: 'virgule', modules: 0 },
    grille: { shape: 'sourire', w: 0.46, y: [0.56, 0.78], fill: 'barres', frame: 'chrome' }, intake: { shape: 'trapeze', w: 0.6, y: [0.08, 0.34], fill: 'nid' }, plateF: 0.44,
  }),
  B('ber-venerie', 'Vénerie', 'berline', 'Break de chasse : long capot, ligne basse, coffre inattendu.', sedan, {
    rear: 'hayon', frameless: true, pillarB: -1.95, pillarC: -2.72, glassEnd: [-3.42, -3.05], spoiler: 'becquet',
    shape: { wb: 2.95, fo: 0.86, ro: 0.96, W: 1.93, H: 1.38, gc: 0.14, sh: [0.68, 0.86, 0.94, 1.02, 0.99], cowl: -0.82, header: -1.62, roofEnd: -3.1, back: -3.72, roof: [0.97, -2.0, 0.93], hipR: 0.06, hipF: 0.03, waist: 0.035, nf: 3.0, rF: 0.355, rR: 0.36, archF: 0.39, archR: 0.395, tumble: 0.2, pinch: 0.1, line: [0.76, 0.012], low: [0.2, 0.018], dome: [0.4, 0.016] },
    lamp: { shape: 'amande', a: [0.52, 0.96], d: [-0.19, -0.05], slant: 0.05, led: 'double', modules: 2 }, tail: { shape: 'fine', a: [0.3, 0.98], d: [-0.17, -0.09], led: 'barre', modules: 0 },
    grille: { shape: 'ovale', w: 0.44, y: [0.2, 0.62], fill: 'barres', frame: 'chrome' }, intake: undefined, sideVent: true, plateF: 0.1,
  }),
  // ---------------------------------------------------------------- sportives
  B('spo-fauve', 'Fauve', 'sport', 'Coupé deux portes, ailes arrière musclées.', sport, {}),
  B('spo-fauve-ouverte', 'Fauve Plein Ciel', 'sport', 'La même, sans toit : cheveux au vent.', sport, {
    rear: 'cabriolet', spoiler: undefined, glassEnd: [-2.1, -1.9], pillarB: -1.88,
    shape: { sh: [0.6, 0.79, 0.87, 0.92, 0.92], back: -2.5, roofEnd: -2.0, H: 1.24, header: -1.2 },
  }),
  B('spo-harfang', 'Harfang', 'sport', 'Grand tourisme : capot interminable, habitacle reculé.', sport, {
    pillarB: -2.18, glassEnd: [-2.62, -2.34], sideVent: true, spoiler: undefined,
    shape: { wb: 2.75, fo: 0.9, ro: 0.88, W: 1.95, H: 1.29, sh: [0.62, 0.82, 0.88, 0.96, 0.92], cowl: -0.95, header: -1.7, roofEnd: -2.2, back: -3.1, roof: [0.965, -1.92, 0.955], nf: 2.8, hipF: 0.05, hipR: 0.085, dome: [0.36, 0.024], rF: 0.35, rR: 0.36, archF: 0.385, archR: 0.4 },
    lamp: { shape: 'goutte', a: [0.52, 0.96], d: [-0.2, -0.05], slant: 0.07, led: 'contour', modules: 2 }, tail: { shape: 'fine', a: [0.4, 0.96], d: [-0.17, -0.09], led: 'barre', modules: 0 },
    grille: { shape: 'ovale', w: 0.5, y: [0.14, 0.56], fill: 'barres', frame: 'chrome' }, vents: undefined, plateF: 0.06,
  }),
  B('spo-harmattan', 'Harmattan', 'sport', 'Large, haut du capot, sonore : un muscle sur roues.', sport, {
    pillarB: -1.95, glassEnd: [-2.5, -2.28], scoop: 'capot', spoiler: 'lèvre', lean: 0.03,
    shape: { wb: 2.75, fo: 0.92, ro: 0.98, W: 1.94, H: 1.36, gc: 0.15, sh: [0.78, 0.92, 0.96, 1.02, 1.03], cowl: -0.75, header: -1.4, roofEnd: -2.3, back: -3.05, roof: [0.97, -1.8, 0.955], nf: 6, cf: 0.46, nr: 6, cr: 0.46, hipF: 0.035, hipR: 0.07, face: [0.1, -0.03], rump: [0.08, -0.02], dome: [0.4, 0.026], tumble: 0.2, line: [0.76, 0.012], rF: 0.35, rR: 0.36, archF: 0.39, archR: 0.4, fillet: 0.035 },
    lamp: { shape: 'rond', a: [0.58, 0.75], d: [-0.24, -0.07], led: 'anneau', modules: 1 }, tail: { shape: 'rect', a: [0.4, 0.92], d: [-0.24, -0.1], led: 'points', modules: 0 },
    grille: { shape: 'rect', w: 0.86, y: [0.6, 0.93], fill: 'nid', frame: 'noir' }, vents: undefined, intake: { shape: 'rect', w: 0.62, y: [0.1, 0.32], fill: 'nid' }, plateF: 0.44, bumper: 0.5,
  }),
  B('spo-ketch', 'Ketch', 'sport', 'Petit roadster léger, moteur devant, plaisir derrière.', sport, {
    rear: 'cabriolet', spoiler: undefined, pillarB: -1.72, glassEnd: [-1.9, -1.72],
    shape: { wb: 2.31, fo: 0.76, ro: 0.72, W: 1.7, H: 1.22, sh: [0.6, 0.78, 0.84, 0.88, 0.86], cowl: -0.62, header: -1.08, roofEnd: -1.75, back: -2.22, roof: [0.96, -1.4, 0.95], nf: 2.4, cf: 0.76, nr: 2.5, cr: 0.68, hipF: 0.045, hipR: 0.05, lean: 0.08, fillet: 0.07, rF: 0.31, rR: 0.31, archF: 0.345, archR: 0.345, line: [0.78, 0], low: [0.2, 0.01], face: [0.03, 0.18], rump: [0.04, 0.14] },
    lamp: { shape: 'oeil', a: [0.48, 0.76], d: [-0.22, -0.045], led: 'contour', modules: 2 }, tail: { shape: 'rond', a: [0.5, 0.64], d: [-0.22, -0.08], led: 'anneau', modules: 0 },
    grille: { shape: 'ovale', w: 0.34, y: [0.18, 0.5], fill: 'nid' }, vents: undefined, plateF: 0.04,
  }),
  B('spo-silex', 'Silex', 'sport', 'Coupé affûté des années quatre-vingt-dix, grand aileron.', sport, {
    spoiler: 'aileron', scoop: 'capot', pillarB: -1.86, glassEnd: [-2.5, -2.1],
    shape: { wb: 2.58, W: 1.84, H: 1.27, sh: [0.6, 0.78, 0.86, 0.94, 0.96], roofEnd: -2.05, back: -2.92, nf: 3.4, cf: 0.74, nr: 3.8, hipF: 0.055, hipR: 0.08, face: [0.0, 0.12], low: [0.2, 0.022] },
    lamp: { shape: 'losange', a: [0.5, 0.94], d: [-0.16, -0.05], slant: 0.03, led: 'double', modules: 3 }, tail: { shape: 'rond', a: [0.5, 0.65], d: [-0.24, -0.09], led: 'anneau', modules: 0, bar: false },
    grille: { shape: 'rect', w: 0.58, y: [0.1, 0.5], fill: 'nid', frame: 'noir' }, vents: { a: [0.68, 0.88], y: [0.12, 0.44], shape: 'rect' }, plateF: 0.6,
  }),
  B('spo-nebuleuse', 'Nébuleuse', 'sport', 'Berlinette fastback au dessin intemporel.', sport, {
    pillarB: -1.82, glassEnd: [-2.32, -1.98], spoiler: undefined,
    shape: { wb: 2.42, fo: 0.8, ro: 0.86, W: 1.74, H: 1.22, sh: [0.6, 0.8, 0.84, 0.88, 0.78], cowl: -0.68, header: -1.2, roofEnd: -1.7, back: -3.0, roof: [0.965, -1.45, 0.96], nf: 2.3, cf: 0.8, nr: 2.5, cr: 0.76, hipF: 0.05, hipR: 0.06, lean: 0.09, fillet: 0.08, crown: 0.055, face: [0.05, 0.16], rump: [0.05, 0.18], line: [0.7, 0], low: [0.2, 0], rF: 0.32, rR: 0.325, archF: 0.35, archR: 0.355 },
    lamp: { shape: 'rond', a: [0.5, 0.7], d: [-0.24, -0.04], led: 'anneau', modules: 1 }, tail: { shape: 'rond', a: [0.46, 0.59], d: [-0.2, -0.07], led: 'anneau', modules: 0 },
    grille: { shape: 'ovale', w: 0.4, y: [0.24, 0.56], fill: 'nid', frame: 'chrome' }, vents: undefined, plateF: 0.1,
  }),
  B('spo-dague', 'Dague', 'sport', 'Un coin planté dans le vent : arêtes vives et nez au sol.', sport, {
    rear: 'hayon', pillarB: -1.8, glassEnd: [-2.6, -2.2], spoiler: 'lèvre', lean: 0.02,
    shape: { wb: 2.5, fo: 0.92, ro: 0.76, W: 1.8, H: 1.2, sh: [0.52, 0.72, 0.82, 0.92, 0.96], cowl: -0.55, header: -1.32, roofEnd: -1.85, back: -3.02, roof: [0.98, -1.6, 0.975], nf: 6.5, cf: 0.42, nr: 7, cr: 0.34, tumble: 0.17, lean: 0.03, fillet: 0.022, crown: 0.018, pinch: 0.06, hipF: 0.03, hipR: 0.05, face: [0.0, 0.1], rump: [0.04, -0.04], hood: 0.008, line: [0.72, 0.012], low: [0.24, 0.02], archN: 2.7 },
    lamp: { shape: 'fine', a: [0.4, 0.82], d: [-0.12, -0.045], led: 'points', modules: 2 }, tail: { shape: 'fine', a: [0.02, 0.86], d: [-0.2, -0.12], led: 'barre', modules: 0 },
    grille: { shape: 'rect', w: 0.6, y: [0.08, 0.36], fill: 'barres', frame: 'noir' }, vents: undefined, plateF: 0.6,
  }),
  B('spo-brise', 'Belle Brise', 'sport', 'Cabriolet quatre places pour les longues côtes.', sport, {
    rear: 'cabriolet', spoiler: undefined, pillarB: -1.95, glassEnd: [-2.55, -2.35],
    shape: { wb: 2.8, fo: 0.84, ro: 1.0, W: 1.86, H: 1.36, gc: 0.15, sh: [0.7, 0.86, 0.94, 0.98, 0.96], cowl: -0.56, header: -1.2, roofEnd: -2.4, back: -2.95, roof: [0.955, -1.8, 0.95], nf: 3.4, hipF: 0.025, hipR: 0.04, waist: 0.02 },
    lamp: { shape: 'amande', a: [0.5, 0.96], d: [-0.19, -0.05], slant: 0.03, led: 'double', modules: 2 }, tail: { shape: 'aile', a: [0.42, 0.96], d: [-0.2, -0.06], led: 'contour', modules: 0 },
    grille: { shape: 'hexa', w: 0.42, y: [0.3, 0.74], fill: 'lames', frame: 'chrome' }, vents: undefined, intake: { shape: 'rect', w: 0.62, y: [0.06, 0.2], fill: 'nid' }, plateF: 0.24,
  }),
  B('spo-ravin', 'Ravin 4', 'sport', 'Née pour les spéciales : ailes carrées, prise d’air et quatre roues motrices en tête.', sport, {
    rear: 'hayon', pillarB: -1.72, glassEnd: [-2.38, -2.24], spoiler: 'aileron', scoop: 'toit', lean: 0.02, clad: 1, frameless: false,
    shape: { wb: 2.45, fo: 0.76, ro: 0.62, W: 1.88, H: 1.38, gc: 0.17, sh: [0.72, 0.88, 0.94, 0.99, 0.98], cowl: -0.42, header: -0.96, roofEnd: -2.45, back: -2.82, roof: [0.98, -1.4, 0.97], nf: 5.5, cf: 0.46, nr: 6, cr: 0.36, hipF: 0.095, hipR: 0.105, waist: 0.01, tumble: 0.13, fillet: 0.03, lean: 0.03, crown: 0.025, face: [0.04, 0.06], rump: [0.03, 0.02], archN: 3, dome: [0.38, 0.02], line: [0.78, 0.008] },
    lamp: { shape: 'rect', a: [0.46, 0.84], d: [-0.2, -0.06], led: 'points', modules: 2 }, tail: { shape: 'rect', a: [0.52, 0.82], d: [-0.26, -0.08], led: 'double', modules: 0 },
    grille: { shape: 'rect', w: 0.42, y: [0.62, 0.86], fill: 'nid', frame: 'noir' }, intake: { shape: 'rect', w: 0.7, y: [0.06, 0.38], fill: 'nid' }, vents: undefined, plateF: 0.5,
  }),
  // ---------------------------------------------------------------- supercars
  B('sup-frelon', 'Frelon', 'supercar', 'Moteur central, large et basse : la supercar au sommet de son art.', supercar, { louvers: true }),
  B('sup-obsidienne', 'Obsidienne', 'supercar', 'Taillée à coups de facettes, comme une pierre noire.', supercar, {
    louvers: true, spoiler: 'lèvre', pillarB: -1.6,
    shape: { sh: [0.44, 0.68, 0.77, 0.9, 0.96], nf: 5, cf: 0.62, nr: 6, cr: 0.44, fillet: 0.024, lean: 0.06, crown: 0.015, hipF: 0.05, hipR: 0.08, face: [-0.06, 0.2], rump: [0.14, -0.05], line: [0.7, 0.024], low: [0.26, 0.036], hood: -0.012, archN: 2.6, tumble: 0.24 },
    lamp: { shape: 'losange', a: [0.52, 0.92], d: [-0.13, -0.045], slant: 0.05, led: 'croix', modules: 0 }, tail: { shape: 'losange', a: [0.4, 0.9], d: [-0.18, -0.08], led: 'croix', modules: 0 },
    vents: { a: [0.3, 0.9], y: [0.06, 0.58], shape: 'lame' },
  }),
  B('sup-orage', 'Orage', 'supercar', 'Courbes tendues et doubles feux ronds.', supercar, {
    spoiler: undefined, louvers: true, pillarB: -1.5, glassEnd: [-1.9, -1.62],
    shape: { nf: 2.5, nr: 2.9, cr: 0.8, sh: [0.48, 0.74, 0.79, 0.9, 0.9], hipF: 0.07, hipR: 0.11, waist: 0.07, fillet: 0.07, line: [0.7, 0.008], low: [0.22, 0.035], face: [0.0, 0.26], rump: [0.09, 0.09] },
    lamp: { shape: 'goutte', a: [0.52, 0.86], d: [-0.24, -0.05], slant: 0.1, led: 'virgule', modules: 2 }, tail: { shape: 'rond', a: [0.5, 0.65], d: [-0.24, -0.09], led: 'anneau', modules: 0 },
    grille: { shape: 'sourire', w: 0.6, y: [0.08, 0.44], fill: 'nid' }, vents: undefined,
  }),
  B('sup-quasar', 'Quasar', 'supercar', 'Hypercar électrique dans l’âme : surfaces lisses et bandeaux de lumière.', supercar, {
    spoiler: undefined, pillarB: -1.62, frameless: true, sideVent: false,
    shape: { wb: 2.78, fo: 0.96, ro: 0.8, H: 1.14, sh: [0.48, 0.74, 0.8, 0.9, 0.92], cowl: -0.12, header: -1.15, roofEnd: -1.9, back: -3.1, roof: [0.975, -1.5, 0.965], hood: 0.0, nf: 2.5, nr: 3.0, line: [0.7, 0.003], low: [0.22, 0.045], waist: 0.08, hipR: 0.12, face: [-0.02, 0.24], rump: [0.12, 0.0] },
    lamp: { shape: 'fine', a: [0.4, 0.98], d: [-0.11, -0.065], slant: 0.06, led: 'barre', modules: 0 }, tail: { shape: 'fine', a: [0.02, 0.96], d: [-0.14, -0.095], led: 'barre', modules: 0 },
    grille: { shape: 'aucune', w: 0.3, y: [0.1, 0.4], fill: 'plein' }, vents: { a: [0.5, 0.94], y: [0.04, 0.36], shape: 'fine' },
  }),
  B('sup-flibustier', 'Flibustier', 'supercar', 'Longue queue, dérive et prise d’air : une échappée des vingt-quatre heures.', supercar, {
    spoiler: 'aileron', scoop: 'toit', louvers: true, pillarB: -1.5,
    shape: { wb: 2.75, fo: 1.05, ro: 1.18, W: 2.02, H: 1.12, sh: [0.42, 0.7, 0.76, 0.88, 0.84], roofEnd: -1.6, back: -3.1, roof: [0.97, -1.36, 0.965], nf: 2.8, hipF: 0.09, hipR: 0.12, waist: 0.05, face: [-0.05, 0.3], rump: [0.16, 0.0], gc: 0.085 },
    lamp: { shape: 'aile', a: [0.6, 0.98], d: [-0.17, -0.05], slant: 0.05, led: 'double', modules: 3 }, tail: { shape: 'fine', a: [0.5, 0.96], d: [-0.18, -0.11], led: 'points', modules: 0 },
    grille: { shape: 'rect', w: 0.52, y: [0.02, 0.4], fill: 'nid' }, vents: { a: [0.6, 0.94], y: [0.04, 0.42], shape: 'rect' },
  }),
  B('sup-lance', 'Lance', 'supercar', 'Le coin des années soixante-dix : une ligne unique, du nez au toit.', supercar, {
    spoiler: undefined, louvers: true, pillarB: -1.42, glassEnd: [-1.76, -1.6], lean: 0.02,
    shape: { wb: 2.45, fo: 1.02, ro: 0.72, W: 1.86, H: 1.08, sh: [0.42, 0.66, 0.76, 0.86, 0.88], cowl: -0.05, header: -1.12, roofEnd: -1.62, back: -2.62, roof: [0.985, -1.4, 0.985], nf: 8, cf: 0.36, nr: 9, cr: 0.26, fillet: 0.02, lean: 0.03, crown: 0.012, tumble: 0.2, pinch: 0.05, hipF: 0.02, hipR: 0.04, waist: 0.01, face: [0.02, 0.1], rump: [0.05, -0.04], hood: 0.004, line: [0.7, 0.014], low: [0.24, 0.01], archN: 2.8, rF: 0.32, rR: 0.34, archF: 0.36, archR: 0.38 },
    lamp: { shape: 'fine', a: [0.42, 0.8], d: [-0.09, -0.035], led: 'points', modules: 0 }, tail: { shape: 'rect', a: [0.42, 0.84], d: [-0.24, -0.13], led: 'double', modules: 0 },
    grille: { shape: 'rect', w: 0.5, y: [0.1, 0.32], fill: 'barres' }, vents: undefined,
  }),
  B('sup-frelon-ouvert', 'Frelon Azur', 'supercar', 'Supercar découverte : le moteur chante juste derrière les oreilles.', supercar, {
    rear: 'cabriolet', spoiler: 'lèvre', pillarB: -1.52, glassEnd: [-1.7, -1.55],
    shape: { sh: [0.46, 0.72, 0.78, 0.88, 0.93], header: -1.0, roofEnd: -1.55, back: -2.05, H: 1.12, roof: [0.965, -1.28, 0.96] },
    lamp: { shape: 'coin', a: [0.54, 0.94], d: [-0.17, -0.05], slant: 0.05, led: 'virgule', modules: 2 }, tail: { shape: 'aile', a: [0.42, 0.94], d: [-0.17, -0.07], led: 'virgule', modules: 0 },
  }),
  B('sup-aiguillon', 'Aiguillon', 'supercar', 'Compacte et nerveuse, un karting de route.', supercar, {
    spoiler: 'lèvre', louvers: true, pillarB: -1.5, glassEnd: [-1.86, -1.66],
    shape: { wb: 2.44, fo: 0.88, ro: 0.74, W: 1.84, H: 1.16, sh: [0.5, 0.74, 0.79, 0.88, 0.9], cowl: -0.34, header: -1.1, roofEnd: -1.6, back: -2.6, roof: [0.97, -1.3, 0.96], hipF: 0.055, hipR: 0.085, rF: 0.325, rR: 0.34, archF: 0.365, archR: 0.38, nf: 3, face: [0.0, 0.2] },
    lamp: { shape: 'amande', a: [0.48, 0.82], d: [-0.2, -0.05], slant: 0.07, led: 'contour', modules: 2 }, tail: { shape: 'losange', a: [0.44, 0.8], d: [-0.2, -0.07], led: 'contour', modules: 0 },
    grille: { shape: 'trapeze', w: 0.4, y: [0.06, 0.38], fill: 'nid' }, vents: { a: [0.52, 0.8], y: [0.08, 0.5], shape: 'losange' },
  }),
  B('sup-rapace', 'Rapace', 'supercar', 'Tout pour l’appui : aileron géant, lames et prises d’air.', supercar, {
    spoiler: 'aileron', scoop: 'toit', louvers: true, clad: 1, pillarB: -1.52,
    shape: { W: 2.04, H: 1.13, gc: 0.08, sh: [0.44, 0.74, 0.78, 0.92, 0.9], hipF: 0.1, hipR: 0.14, waist: 0.05, nf: 3.8, cf: 0.72, nr: 5, cr: 0.5, face: [-0.1, 0.24], rump: [0.18, -0.02], fillet: 0.035, line: [0.72, 0.02], low: [0.26, 0.05], rF: 0.35, rR: 0.365, archF: 0.395, archR: 0.41 },
    lamp: { shape: 'lame', a: [0.6, 1.0], d: [-0.13, -0.045], slant: 0.05, led: 'double', modules: 2 }, tail: { shape: 'fine', a: [0.02, 0.94], d: [-0.18, -0.12], led: 'points', modules: 0 },
    grille: { shape: 'trapeze', w: 0.46, y: [0.02, 0.4], fill: 'nid' }, vents: { a: [0.56, 0.98], y: [0.02, 0.56], shape: 'lame' },
  }),
  B('sup-adagio', 'Adagio', 'supercar', 'Grand tourisme à moteur central, faite pour traverser un continent.', supercar, {
    spoiler: undefined, pillarB: -1.62, glassEnd: [-2.35, -1.98],
    shape: { wb: 2.8, fo: 0.94, ro: 0.9, W: 1.96, H: 1.2, gc: 0.11, sh: [0.52, 0.76, 0.82, 0.91, 0.89], cowl: -0.32, header: -1.24, roofEnd: -2.0, back: -3.12, roof: [0.965, -1.55, 0.955], nf: 2.6, nr: 2.9, cr: 0.8, hipF: 0.05, hipR: 0.085, waist: 0.045, line: [0.74, 0.01], low: [0.2, 0.02], face: [0.02, 0.2], rump: [0.08, 0.08], fillet: 0.06 },
    lamp: { shape: 'oeil', a: [0.52, 0.88], d: [-0.21, -0.05], slant: 0.05, led: 'contour', modules: 3 }, tail: { shape: 'aile', a: [0.42, 0.94], d: [-0.18, -0.07], led: 'double', modules: 0 },
    grille: { shape: 'bouclier', w: 0.42, y: [0.08, 0.56], fill: 'barres', frame: 'chrome' }, vents: undefined,
  }),
  // ---------------------------------------------------------------- SUV
  B('suv-alpage', 'Alpage', 'suv', 'Le SUV familial, à l’aise partout.', suv, {}),
  B('suv-galet', 'Galet', 'suv', 'SUV compact aux flancs lisses et aux coins ronds.', suv, {
    pillarB: -1.52, pillarC: -2.32, glassEnd: [-2.8, -2.62], bars: undefined,
    shape: { wb: 2.62, fo: 0.82, ro: 0.76, W: 1.84, H: 1.6, sh: [0.86, 1.03, 1.1, 1.17, 1.12], cowl: -0.4, header: -1.05, roofEnd: -2.75, back: -3.14, roof: [0.96, -1.6, 0.94], nf: 2.8, nr: 3, fillet: 0.07, lean: 0.06, line: [0.72, 0.004], low: [0.24, 0.012], rF: 0.355, rR: 0.355, archF: 0.405, archR: 0.405 },
    lamp: { shape: 'fine', a: [0.44, 0.94], d: [-0.12, -0.055], slant: 0.03, led: 'barre', modules: 0 }, vents: { a: [0.56, 0.8], y: [0.42, 0.62], shape: 'oeil' }, tail: { shape: 'oeil', a: [0.52, 0.86], d: [-0.26, -0.06], led: 'contour', modules: 0 },
    grille: { shape: 'sourire', w: 0.4, y: [0.36, 0.6], fill: 'nid', frame: 'noir' }, plateF: 0.3,
  }),
  B('suv-cimier', 'Cimier', 'suv', 'SUV coupé : toit fuyant, ceinture haute.', suv, {
    frameless: true, pillarC: -2.42, glassEnd: [-2.98, -2.42], bars: undefined, spoiler: 'lèvre',
    shape: { W: 1.97, H: 1.6, gc: 0.22, roofEnd: -2.4, back: -3.52, sh: [0.86, 1.02, 1.11, 1.2, 1.2], roof: [0.97, -1.75, 0.95], hipF: 0.045, hipR: 0.065, rF: 0.385, rR: 0.385, archF: 0.435, archR: 0.435, low: [0.24, 0.022], line: [0.78, 0.014], waist: 0.03, rump: [0.08, 0.0] },
    lamp: { shape: 'lame', a: [0.56, 1.02], d: [-0.16, -0.055], slant: 0.03, led: 'virgule', modules: 3 }, tail: { shape: 'fine', a: [0.02, 1.0], d: [-0.2, -0.12], led: 'barre', modules: 0 },
    grille: { shape: 'trapeze', w: 0.5, y: [0.28, 0.76], fill: 'nid', frame: 'noir' }, vents: { a: [0.68, 1.0], y: [0.1, 0.42], shape: 'lame' }, intake: undefined, plateF: 0.24,
  }),
  B('suv-monument', 'Monument', 'suv', 'Trois rangées de sièges et une présence de palace.', suv, {
    pillarB: -1.72, pillarC: -2.72, glassEnd: [-3.62, -3.5], lean: 0.02, steps: true,
    shape: { wb: 3.1, fo: 0.9, ro: 1.08, W: 2.02, H: 1.86, gc: 0.26, sh: [1.06, 1.18, 1.23, 1.26, 1.24], cowl: -0.5, header: -1.08, roofEnd: -3.75, back: -4.02, roof: [0.975, -2.0, 0.97], nf: 5.5, cf: 0.56, nr: 6, cr: 0.44, tumble: 0.14, fillet: 0.035, face: [0.06, 0.03], rump: [0.05, 0.02], rF: 0.4, rR: 0.4, archF: 0.455, archR: 0.455, dome: [0.44, 0.02], line: [0.82, 0.007] },
    lamp: { shape: 'rect', a: [0.6, 1.02], d: [-0.26, -0.12], led: 'contour', modules: 4 }, tail: { shape: 'rect', a: [0.88, 1.02], d: [-0.52, -0.06], led: 'double', modules: 0 },
    grille: { shape: 'rect', w: 0.52, y: [0.4, 0.95], fill: 'barres', frame: 'chrome' }, clad: 1, plateF: 0.3, bumper: 0.38,
  }),
  B('suv-saccade', 'Saccade', 'suv', 'SUV survitaminé : bas, large, écope et grandes roues.', suv, {
    clad: 1, bars: undefined, scoop: 'capot', pillarC: -2.46, glassEnd: [-2.96, -2.74],
    shape: { W: 2.0, H: 1.6, gc: 0.19, sh: [0.86, 1.01, 1.09, 1.16, 1.12], hipF: 0.065, hipR: 0.08, waist: 0.03, rF: 0.385, rR: 0.385, archF: 0.43, archR: 0.43, low: [0.22, 0.026], line: [0.78, 0.014], dome: [0.42, 0.022], face: [0.03, 0.1] },
    lamp: { shape: 'losange', a: [0.56, 1.02], d: [-0.18, -0.065], slant: 0.02, led: 'croix', modules: 2 }, tail: { shape: 'losange', a: [0.44, 0.98], d: [-0.22, -0.09], led: 'croix', modules: 0 },
    grille: { shape: 'bouclier', w: 0.5, y: [0.16, 0.82], fill: 'nid', frame: 'noir' }, vents: { a: [0.62, 1.0], y: [0.06, 0.44], shape: 'rect' }, intake: undefined, plateF: 0.12,
  }),
  B('suv-rivage', 'Rivage', 'suv', 'Silencieux et aérodynamique, nez fermé et feux en ruban.', suv, {
    frameless: true, bars: undefined, clad: 1, pillarB: -1.55, pillarC: -2.55, glassEnd: [-3.15, -2.75], spoiler: 'becquet',
    shape: { wb: 2.92, fo: 0.82, ro: 0.86, W: 1.95, H: 1.6, gc: 0.19, sh: [0.82, 1.03, 1.1, 1.16, 1.13], cowl: -0.2, header: -1.18, roofEnd: -2.95, back: -3.6, roof: [0.96, -1.85, 0.94], nf: 2.8, nr: 3.2, hood: 0.05, face: [0.04, 0.18], line: [0.7, 0.004], low: [0.2, 0.016], rF: 0.375, rR: 0.375 },
    lamp: { shape: 'fine', a: [0.4, 1.02], d: [-0.11, -0.055], slant: 0.03, led: 'barre', modules: 0 }, tail: { shape: 'fine', a: [0.02, 1.0], d: [-0.16, -0.1], led: 'barre', modules: 0 },
    grille: { shape: 'aucune', w: 0.3, y: [0.4, 0.6], fill: 'plein' }, intake: { shape: 'sourire', w: 0.74, y: [0.06, 0.24], fill: 'nid' }, plateF: 0.4,
  }),
  B('suv-carrare', 'Carrare', 'suv', 'Volumes nets et porte-à-faux courts : un bloc de marbre.', suv, {
    lean: 0.02, pillarC: -2.56, glassEnd: [-3.26, -3.2], bars: 'rails', spoiler: undefined,
    shape: { wb: 2.9, fo: 0.78, ro: 0.74, W: 1.97, H: 1.72, gc: 0.24, sh: [1.0, 1.1, 1.15, 1.18, 1.17], cowl: -0.42, header: -1.0, roofEnd: -3.42, back: -3.56, roof: [0.98, -1.85, 0.975], nf: 7, cf: 0.4, nr: 8, cr: 0.32, tumble: 0.12, lean: 0.025, fillet: 0.025, crown: 0.022, pinch: 0.03, face: [0.03, 0.02], rump: [0.03, -0.01], hood: 0.012, line: [0.8, 0.007], low: [0.24, 0.006], rF: 0.39, rR: 0.39, archF: 0.44, archR: 0.44, archN: 2.8 },
    lamp: { shape: 'rect', a: [0.56, 0.96], d: [-0.2, -0.09], led: 'double', modules: 0 }, tail: { shape: 'rect', a: [0.5, 0.94], d: [-0.24, -0.13], led: 'contour', modules: 0 },
    grille: { shape: 'rect', w: 0.5, y: [0.56, 0.84], fill: 'barres', frame: 'noir' }, intake: { shape: 'rect', w: 0.7, y: [0.08, 0.22], fill: 'barres' }, clad: 1, plateF: 0.36,
  }),
  B('suv-pollen', 'Pollen', 'suv', 'Petit SUV joyeux, haut sur roues, deux tons possibles.', suv, {
    pillarB: -1.42, pillarC: -2.18, glassEnd: [-2.6, -2.5], clad: 3, bars: 'rails', spoiler: undefined,
    shape: { wb: 2.5, fo: 0.74, ro: 0.66, W: 1.78, H: 1.62, gc: 0.24, sh: [0.94, 1.06, 1.12, 1.16, 1.12], cowl: -0.32, header: -0.86, roofEnd: -2.7, back: -2.96, roof: [0.97, -1.45, 0.96], nf: 4.4, cf: 0.52, nr: 4.6, cr: 0.44, tumble: 0.13, rF: 0.35, rR: 0.35, archF: 0.405, archR: 0.405, archN: 2.6 },
    lamp: { shape: 'rond', a: [0.5, 0.7], d: [-0.3, -0.1], led: 'anneau', modules: 1 }, tail: { shape: 'rect', a: [0.62, 0.8], d: [-0.34, -0.08], led: 'croix', modules: 0 },
    grille: { shape: 'ovale', w: 0.4, y: [0.56, 0.82], fill: 'barres', frame: 'noir' }, intake: { shape: 'trapeze', w: 0.5, y: [0.08, 0.28], fill: 'nid' }, plateF: 0.36, bumper: 0.42,
  }),
  B('suv-col', 'Grand Col', 'suv', 'Grand break des routes de montagne, sept places et toit long.', suv, {
    pillarB: -1.66, pillarC: -2.62, glassEnd: [-3.55, -3.4], bars: 'rails',
    shape: { wb: 3.0, fo: 0.88, ro: 1.0, W: 1.96, H: 1.7, sh: [0.92, 1.07, 1.14, 1.19, 1.15], roofEnd: -3.6, back: -3.92, roof: [0.965, -2.0, 0.95], pinch: 0.05, nf: 3.8 },
    lamp: { shape: 'coin', a: [0.54, 1.0], d: [-0.24, -0.07], led: 'contour', modules: 3 }, tail: { shape: 'aile', a: [0.5, 0.98], d: [-0.26, -0.07], led: 'virgule', modules: 0 },
    grille: { shape: 'hexa', w: 0.48, y: [0.32, 0.86], fill: 'lames', frame: 'chrome' }, plateF: 0.24,
  }),
  B('suv-dune', 'Dune', 'suv', 'SUV aux ailes très marquées, garde au sol généreuse.', suv, {
    clad: 3, bars: 'galerie', pillarC: -2.44, glassEnd: [-2.92, -2.78], spoiler: undefined, scoop: 'capot',
    shape: { wb: 2.74, fo: 0.78, ro: 0.78, W: 1.96, H: 1.72, gc: 0.29, sh: [0.98, 1.12, 1.18, 1.23, 1.19], roofEnd: -3.0, back: -3.3, hipF: 0.07, hipR: 0.075, rF: 0.4, rR: 0.4, archF: 0.46, archR: 0.46, archN: 2.9, nf: 4.4, cf: 0.6, nr: 4.6, cr: 0.5, face: [0.1, 0.05], rump: [0.1, 0.02], line: [0.8, 0.012] },
    lamp: { shape: 'losange', a: [0.52, 0.96], d: [-0.22, -0.09], led: 'points', modules: 2 }, tail: { shape: 'coin', a: [0.58, 0.94], d: [-0.28, -0.08], led: 'contour', modules: 0 },
    grille: { shape: 'trapeze', w: 0.46, y: [0.46, 0.84], fill: 'nid', frame: 'noir' }, plateF: 0.32,
  }),
  // ---------------------------------------------------------------- 4×4
  B('x-basalte', 'Basalte', '4x4', 'Franchisseur à l’ancienne : angles droits, galerie et roue de secours.', offroad, {
    grille: { shape: 'rect', w: 0.46, y: [0.6, 0.88], fill: 'barres', frame: 'noir' }, steps: true,
  }),
  B('x-basalte-court', 'Basalte Court', '4x4', 'Trois portes, empattement court : il passe là où les autres s’arrêtent.', offroad, {
    doors: 2, pillarB: -1.6, glassEnd: [-2.38, -2.35], bars: undefined, steps: true,
    shape: { wb: 2.35, ro: 0.66, roofEnd: -2.75, back: -2.84, roof: [0.985, -1.4, 0.985] },
    lamp: { shape: 'rect', a: [0.54, 0.82], d: [-0.28, -0.12], led: 'contour', modules: 2 }, grille: { shape: 'rect', w: 0.46, y: [0.58, 0.9], fill: 'nid', frame: 'noir' },
  }),
  B('x-sentinelle', 'Sentinelle', '4x4', 'Volumes militaires, pare-brise droit, tôles planes.', offroad, {
    clad: 3, bars: undefined, spare: true, lean: 0,
    shape: { W: 1.98, H: 1.9, sh: [1.14, 1.16, 1.18, 1.18, 1.18], header: -0.56, nf: 12, cf: 0.24, nr: 12, cr: 0.2, fillet: 0.018, tumble: 0.04, crown: 0.01, lean: 0.01, archN: 5, hood: 0.004, line: [0.88, 0.004], face: [0.02, 0.0], archF: 0.48, archR: 0.48 },
    lamp: { shape: 'rond', a: [0.62, 0.82], d: [-0.3, -0.1], led: 'croix', modules: 1 }, tail: { shape: 'rond', a: [0.8, 0.9], d: [-0.24, -0.14], led: 'anneau', modules: 0 },
    grille: { shape: 'rect', w: 0.5, y: [0.5, 0.88], fill: 'nid', frame: 'noir' }, plateF: 0.2,
  }),
  B('x-piton', 'Piton', '4x4', 'Le grand voyageur : empattement long, réservoirs et galerie.', offroad, {
    pillarB: -1.6, pillarC: -2.6, glassEnd: [-3.7, -3.66], bars: 'galerie', steps: true,
    shape: { wb: 3.05, ro: 0.95, W: 1.98, H: 1.96, roofEnd: -3.82, back: -3.94, sh: [1.12, 1.2, 1.24, 1.26, 1.24], roof: [0.98, -2.0, 0.98], nf: 5, cf: 0.5, nr: 6, cr: 0.36, rF: 0.42, rR: 0.42, archF: 0.485, archR: 0.485, dome: [0.42, 0.02], fillet: 0.035, tumble: 0.1 },
    lamp: { shape: 'coin', a: [0.54, 0.98], d: [-0.3, -0.11], led: 'double', modules: 2 }, tail: { shape: 'rect', a: [0.82, 0.96], d: [-0.44, -0.08], led: 'double', modules: 0 },
    grille: { shape: 'trapeze', w: 0.48, y: [0.5, 0.9], fill: 'barres', frame: 'chrome' }, plateF: 0.26,
  }),
  B('x-galopin', 'Galopin', '4x4', 'Petit tout-terrain carré, léger comme une chèvre.', offroad, {
    doors: 2, pillarB: -1.38, glassEnd: [-1.98, -1.94], bars: undefined, clad: 2,
    shape: { wb: 2.2, fo: 0.6, ro: 0.5, W: 1.66, H: 1.72, gc: 0.29, sh: [0.98, 1.04, 1.07, 1.09, 1.08], cowl: -0.34, header: -0.62, roofEnd: -2.42, back: -2.54, roof: [0.98, -1.2, 0.98], nf: 6, cf: 0.36, nr: 7, cr: 0.26, rF: 0.355, rR: 0.355, archF: 0.415, archR: 0.415 },
    lamp: { shape: 'rond', a: [0.48, 0.66], d: [-0.28, -0.1], led: 'anneau', modules: 1 }, tail: { shape: 'rect', a: [0.6, 0.76], d: [-0.4, -0.29], led: 'barre', modules: 0 },
    grille: { shape: 'rect', w: 0.4, y: [0.6, 0.84], fill: 'nid', frame: 'noir' }, plateF: 0.22,
  }),
  B('x-galopin-ouvert', 'Galopin Plage', '4x4', 'Sans toit ni vitres arrière : direction le sable.', offroad, {
    doors: 2, rear: 'cabriolet', pillarB: -1.4, glassEnd: [-1.5, -1.45], bars: undefined, clad: 2,
    shape: { wb: 2.2, fo: 0.6, ro: 0.5, W: 1.68, H: 1.66, gc: 0.3, sh: [0.98, 1.04, 1.07, 1.05, 1.04], cowl: -0.34, header: -0.62, roofEnd: -2.0, back: -2.44, roof: [0.98, -1.2, 0.98], nf: 6, cf: 0.36, nr: 7, cr: 0.26, rF: 0.36, rR: 0.36, archF: 0.42, archR: 0.42 },
    lamp: { shape: 'rond', a: [0.48, 0.66], d: [-0.28, -0.1], led: 'croix', modules: 1 }, tail: { shape: 'rond', a: [0.62, 0.72], d: [-0.3, -0.2], led: 'anneau', modules: 0 },
    grille: { shape: 'rect', w: 0.42, y: [0.62, 0.8], fill: 'barres', frame: 'noir' }, plateF: 0.22,
  }),
  B('x-contrefort', 'Contrefort', '4x4', 'Tout-terrain moderne : coins ronds, électronique et confort.', offroad, {
    pillarC: -2.48, glassEnd: [-3.12, -3.04], bars: 'rails', spare: true, clad: 3,
    shape: { wb: 2.95, fo: 0.72, ro: 0.82, W: 2.0, H: 1.9, gc: 0.31, sh: [1.08, 1.17, 1.21, 1.23, 1.21], cowl: -0.42, header: -0.86, roofEnd: -3.42, back: -3.6, roof: [0.975, -1.85, 0.97], nf: 4.2, cf: 0.56, nr: 4.6, cr: 0.46, fillet: 0.055, lean: 0.035, tumble: 0.11, crown: 0.035, hipF: 0.045, hipR: 0.05 },
    lamp: { shape: 'oeil', a: [0.56, 0.86], d: [-0.3, -0.1], led: 'contour', modules: 2 }, tail: { shape: 'rect', a: [0.78, 0.94], d: [-0.36, -0.12], led: 'croix', modules: 0 },
    grille: { shape: 'aucune', w: 0.4, y: [0.5, 0.8], fill: 'plein' }, intake: { shape: 'trapeze', w: 0.56, y: [0.16, 0.42], fill: 'nid', frame: 'noir' }, plateF: 0.5,
  }),
  B('x-bivouac', 'Bivouac', '4x4', 'Taillé pour dormir dehors : toit haut, galerie, marchepieds.', offroad, {
    bars: 'galerie', steps: true, spare: false, pillarC: -2.44, glassEnd: [-3.0, -2.98],
    shape: { H: 2.02, sh: [1.06, 1.12, 1.16, 1.18, 1.18], header: -0.78, roof: [0.985, -1.7, 0.985], rF: 0.415, rR: 0.415, archF: 0.48, archR: 0.48, nf: 5.5, cf: 0.46, W: 1.94 },
    lamp: { shape: 'rect', a: [0.52, 0.9], d: [-0.24, -0.14], led: 'barre', modules: 0 }, vents: { a: [0.54, 0.78], y: [0.4, 0.6], shape: 'rond' }, tail: { shape: 'coin', a: [0.68, 0.94], d: [-0.36, -0.1], led: 'contour', modules: 0 },
    grille: { shape: 'hexa', w: 0.44, y: [0.54, 0.84], fill: 'nid', frame: 'noir' },
  }),
  B('x-bouquetin', 'Bouquetin', '4x4', 'Allégé et rehaussé pour les trials : porte-à-faux minuscules.', offroad, {
    doors: 2, pillarB: -1.5, glassEnd: [-2.2, -2.16], bars: undefined, spare: false, clad: 3, scoop: 'capot',
    shape: { wb: 2.45, fo: 0.52, ro: 0.44, W: 1.9, H: 1.86, gc: 0.42, sh: [1.12, 1.18, 1.21, 1.23, 1.22], roofEnd: -2.62, back: -2.76, roof: [0.98, -1.35, 0.98], rF: 0.46, rR: 0.46, archF: 0.53, archR: 0.53, archN: 3, hipF: 0.07, hipR: 0.07, cf: 0.34, cr: 0.26 },
    lamp: { shape: 'losange', a: [0.5, 0.84], d: [-0.26, -0.11], led: 'croix', modules: 2 }, tail: { shape: 'rect', a: [0.7, 0.84], d: [-0.3, -0.08], led: 'contour', modules: 0 },
    grille: { shape: 'trapeze', w: 0.42, y: [0.5, 0.86], fill: 'nid', frame: 'noir' }, plateF: 0.14, bumper: 0.34,
  }),
  B('x-seigneurie', 'Seigneurie', '4x4', 'Le tout-terrain de cérémonie : cuir, chrome et boue.', offroad, {
    spare: false, bars: 'rails', clad: 1, steps: true, pillarC: -2.62, glassEnd: [-3.5, -3.46],
    shape: { wb: 3.0, fo: 0.76, ro: 0.96, W: 2.0, H: 1.92, sh: [1.12, 1.2, 1.24, 1.26, 1.25], roofEnd: -3.74, back: -3.9, roof: [0.98, -1.95, 0.975], nf: 5, cf: 0.5, nr: 5.5, cr: 0.4, fillet: 0.04, tumble: 0.11, archN: 2.6, rF: 0.41, rR: 0.41 },
    lamp: { shape: 'rect', a: [0.56, 1.0], d: [-0.28, -0.13], led: 'double', modules: 4 }, tail: { shape: 'rect', a: [0.66, 0.98], d: [-0.22, -0.11], led: 'barre', modules: 0 },
    grille: { shape: 'rect', w: 0.5, y: [0.52, 0.92], fill: 'nid', frame: 'chrome' }, plateF: 0.26,
  }),
  // ---------------------------------------------------------------- pick-up
  B('pic-labeur', 'Labeur', 'pickup', 'Double cabine et vraie benne : l’outil de travail.', truck, {
    lamp: { shape: 'rect', a: [0.56, 0.98], d: [-0.28, -0.1], led: 'contour', modules: 2 },
  }),
  B('pic-labeur-long', 'Labeur Long', 'pickup', 'Cabine simple et benne de deux mètres cinquante.', truck, {
    doors: 2, pillarB: -1.62, pillarC: undefined, glassEnd: [-1.78, -1.74], steps: true,
    shape: { wb: 3.55, ro: 1.24, header: -1.06, roofEnd: -1.84, back: -1.96, roof: [0.975, -1.45, 0.965] },
    lamp: { shape: 'rect', a: [0.56, 0.96], d: [-0.3, -0.12], led: 'points', modules: 2 }, grille: { shape: 'rect', w: 0.5, y: [0.5, 0.88], fill: 'nid', frame: 'noir' }, intake: undefined,
  }),
  B('pic-bourrasque', 'Bourrasque', 'pickup', 'Pick-up de désert : voies larges, ailes gonflées, suspension haute.', truck, {
    clad: 3, scoop: 'capot', steps: false,
    shape: { W: 2.12, H: 1.96, gc: 0.4, sh: [1.14, 1.24, 1.28, 1.3, 1.3], hipF: 0.1, hipR: 0.1, rF: 0.455, rR: 0.455, archF: 0.525, archR: 0.525, dome: [0.44, 0.03], face: [0.14, 0.04], archN: 2.8 },
    lamp: { shape: 'coin', a: [0.58, 1.04], d: [-0.28, -0.08], led: 'virgule', modules: 2 }, grille: { shape: 'trapeze', w: 0.62, y: [0.42, 0.9], fill: 'nid', frame: 'noir' }, plateF: 0.24,
  }),
  B('pic-lagon', 'Lagon', 'pickup', 'Compact et urbain, une benne pour les planches de surf.', truck, {
    pillarB: -1.48, pillarC: -2.2, glassEnd: [-2.24, -2.18],
    shape: { wb: 2.85, fo: 0.84, ro: 0.96, W: 1.84, H: 1.64, gc: 0.23, sh: [0.88, 1.02, 1.08, 1.12, 1.12], cowl: -0.44, header: -1.02, roofEnd: -2.3, back: -2.44, roof: [0.965, -1.5, 0.95], nf: 3.4, cf: 0.74, nr: 6, cr: 0.36, rF: 0.355, rR: 0.355, archF: 0.41, archR: 0.41, fillet: 0.045, lean: 0.045 },
    lamp: { shape: 'lame', a: [0.5, 0.96], d: [-0.19, -0.06], slant: 0.02, led: 'double', modules: 2 }, tail: { shape: 'rect', a: [0.7, 0.92], d: [-0.3, -0.06], led: 'contour', modules: 0 },
    grille: { shape: 'hexa', w: 0.44, y: [0.4, 0.82], fill: 'nid', frame: 'noir' }, plateF: 0.28,
  }),
  B('pic-colosse', 'Colosse', 'pickup', 'Le plus gros : un attelage de camion et une calandre de train.', truck, {
    steps: true, clad: 1, pillarB: -1.74, pillarC: -2.74, glassEnd: [-2.78, -2.74],
    shape: { wb: 3.75, fo: 0.98, ro: 1.28, W: 2.08, H: 2.02, gc: 0.38, sh: [1.26, 1.34, 1.37, 1.38, 1.38], cowl: -0.62, header: -1.12, roofEnd: -2.86, back: -2.98, nf: 7, cf: 0.44, rF: 0.44, rR: 0.44, archF: 0.51, archR: 0.51, dome: [0.5, 0.035], hood: 0.045, face: [0.04, 0.02] },
    lamp: { shape: 'rect', a: [0.7, 1.02], d: [-0.4, -0.14], led: 'contour', modules: 2 }, tail: { shape: 'rect', a: [0.9, 1.08], d: [-0.46, -0.05], led: 'double', modules: 0 },
    grille: { shape: 'rect', w: 0.62, y: [0.4, 0.94], fill: 'barres', frame: 'chrome' }, plateF: 0.22,
  }),
  B('pic-arete', 'Arête', 'pickup', 'Arêtes nettes et bandeau lumineux : le pick-up de demain.', truck, {
    lean: 0.02, clad: 1, pillarC: -2.52, glassEnd: [-2.6, -2.44],
    shape: { H: 1.8, sh: [1.0, 1.12, 1.18, 1.22, 1.24], header: -1.3, nf: 8, cf: 0.36, nr: 10, cr: 0.24, fillet: 0.02, lean: 0.015, tumble: 0.16, crown: 0.012, hood: 0.006, face: [0.08, 0.08], line: [0.8, 0.014], low: [0.24, 0.016], archN: 3.4, gc: 0.3 },
    lamp: { shape: 'fine', a: [0.02, 1.0], d: [-0.12, -0.07], led: 'barre', modules: 0 }, tail: { shape: 'rect', a: [0.02, 1.06], d: [-0.12, -0.06], led: 'barre', modules: 0 },
    grille: { shape: 'aucune', w: 0.4, y: [0.5, 0.8], fill: 'plein' }, intake: { shape: 'rect', w: 0.66, y: [0.1, 0.24], fill: 'nid' }, plateF: 0.42,
  }),
  B('pic-moisson', 'Moisson', 'pickup', 'Les rondeurs des camionnettes de ferme d’après-guerre.', truck, {
    doors: 2, pillarB: -1.62, pillarC: undefined, glassEnd: [-1.78, -1.72], clad: 0, steps: true, lean: 0.01,
    shape: { wb: 3.0, fo: 0.78, ro: 1.02, W: 1.86, H: 1.76, gc: 0.3, sh: [1.0, 1.1, 1.12, 1.12, 1.08], cowl: -0.58, header: -0.96, roofEnd: -1.82, back: -1.94, roof: [0.96, -1.4, 0.95], nf: 2.6, cf: 0.74, nr: 7, cr: 0.3, hipF: 0.09, hipR: 0.09, lean: 0.06, fillet: 0.07, crown: 0.08, tumble: 0.16, hood: 0.09, face: [0.05, 0.14], line: [0.7, 0], low: [0.2, 0], archN: 2.05, rF: 0.36, rR: 0.36, archF: 0.41, archR: 0.41 },
    lamp: { shape: 'rond', a: [0.54, 0.76], d: [-0.28, -0.06], led: 'anneau', modules: 1 }, tail: { shape: 'rond', a: [0.82, 0.94], d: [-0.24, -0.12], led: 'anneau', modules: 0 },
    grille: { shape: 'ovale', w: 0.44, y: [0.38, 0.82], fill: 'barres', frame: 'chrome' }, intake: undefined, plateF: 0.16, bumper: 0.3,
  }),
  B('pic-fulgure', 'Fulgure', 'pickup', 'Pick-up sport : châssis bas, grosses jantes, peu de benne.', truck, {
    clad: 0, scoop: 'capot', pillarB: -1.72, pillarC: undefined, doors: 2, glassEnd: [-1.95, -1.88],
    shape: { wb: 3.0, fo: 0.9, ro: 1.02, W: 1.96, H: 1.54, gc: 0.18, sh: [0.84, 0.98, 1.04, 1.07, 1.07], cowl: -0.62, header: -1.24, roofEnd: -2.0, back: -2.14, roof: [0.965, -1.6, 0.95], nf: 4, cf: 0.66, rF: 0.365, rR: 0.375, archF: 0.41, archR: 0.42, archN: 2.2, hipF: 0.05, hipR: 0.06, low: [0.2, 0.016], dome: [0.42, 0.024], tumble: 0.18, lean: 0.045 },
    lamp: { shape: 'aile', a: [0.54, 1.0], d: [-0.21, -0.06], led: 'virgule', modules: 2 }, tail: { shape: 'rect', a: [0.72, 0.98], d: [-0.28, -0.12], led: 'double', modules: 0 },
    grille: { shape: 'trapeze', w: 0.56, y: [0.2, 0.7], fill: 'nid', frame: 'noir' }, intake: undefined, plateF: 0.1,
  }),
  B('pic-domaine', 'Domaine', 'pickup', 'Cuir, chrome et cinq places dans un vrai pick-up.', truck, {
    clad: 1, steps: true, pillarB: -1.66, pillarC: -2.62, glassEnd: [-2.66, -2.6],
    shape: { wb: 3.55, W: 2.02, H: 1.9, sh: [1.12, 1.21, 1.25, 1.27, 1.27], header: -1.18, roofEnd: -2.74, back: -2.86, nf: 4.6, cf: 0.62, dome: [0.44, 0.026], rF: 0.42, rR: 0.42, archF: 0.485, archR: 0.485 },
    lamp: { shape: 'coin', a: [0.6, 1.04], d: [-0.34, -0.09], led: 'double', modules: 3 }, tail: { shape: 'rect', a: [0.86, 1.08], d: [-0.42, -0.06], led: 'croix', modules: 0 },
    grille: { shape: 'hexa', w: 0.58, y: [0.36, 0.94], fill: 'nid', frame: 'chrome' }, plateF: 0.24,
  }),
  B('pic-eclaireur', 'Éclaireur', 'pickup', 'Cabine et demie, protections partout, prêt pour la piste.', truck, {
    clad: 3, steps: true, pillarB: -1.56, pillarC: -2.18, glassEnd: [-2.2, -2.16], bars: 'rails',
    shape: { wb: 3.25, fo: 0.82, ro: 1.08, W: 1.94, H: 1.86, gc: 0.36, sh: [1.08, 1.17, 1.21, 1.23, 1.23], roofEnd: -2.3, back: -2.42, roof: [0.975, -1.55, 0.965], nf: 5.5, cf: 0.5, hipF: 0.055, hipR: 0.055, rF: 0.42, rR: 0.42, archF: 0.49, archR: 0.49, archN: 3 },
    lamp: { shape: 'losange', a: [0.54, 0.98], d: [-0.28, -0.1], led: 'points', modules: 2 }, tail: { shape: 'coin', a: [0.76, 1.02], d: [-0.36, -0.06], led: 'contour', modules: 0 },
    grille: { shape: 'rect', w: 0.48, y: [0.52, 0.88], fill: 'nid', frame: 'noir' }, plateF: 0.24,
  }),
  // ---------------------------------------------------------------- limousines
  B('lim-meridienne', 'Méridienne', 'limousine', 'Grande berline de représentation, places arrière royales.', limo, {}),
  B('lim-chancellerie', 'Chancellerie', 'limousine', 'Six mètres, vitres noires et séparation chauffeur.', limo, {
    pillarB: -1.72, rearDoor: -2.98, pillarC: -3.92, glassEnd: [-4.36, -4.05],
    shape: { wb: 4.3, roofEnd: -4.08, back: -4.68, roof: [0.965, -2.4, 0.95] },
    lamp: { shape: 'lame', a: [0.56, 1.0], d: [-0.17, -0.06], slant: 0.02, led: 'double', modules: 3 }, tail: { shape: 'fine', a: [0.02, 1.0], d: [-0.2, -0.13], led: 'barre', modules: 0 },
    grille: { shape: 'hexa', w: 0.42, y: [0.28, 0.9], fill: 'lames', frame: 'chrome' },
  }),
  B('lim-interminable', 'Interminable', 'limousine', 'Huit mètres et demi. On ne voit pas le bout.', limo, {
    pillarB: -1.7, rearDoor: -4.9, pillarC: -5.88, glassEnd: [-6.3, -6.0],
    shape: { wb: 6.25, fo: 0.9, ro: 1.22, roofEnd: -6.02, back: -6.66, roof: [0.965, -3.4, 0.95], waist: 0 },
    lamp: { shape: 'rect', a: [0.56, 0.98], d: [-0.2, -0.08], led: 'points', modules: 3 }, tail: { shape: 'rect', a: [0.44, 0.98], d: [-0.26, -0.1], led: 'double', modules: 0 },
    grille: { shape: 'trapeze', w: 0.42, y: [0.36, 0.92], fill: 'barres', frame: 'chrome' },
  }),
  B('lim-cathedrale', 'Cathédrale', 'limousine', 'Capot sculpté, grandes roues et silence : le salon roulant.', limo, {
    pillarB: -1.95, pillarC: -3.12, glassEnd: [-3.56, -3.32], lean: 0.02,
    shape: { wb: 3.6, fo: 0.9, ro: 1.1, W: 2.0, H: 1.62, gc: 0.18, sh: [0.98, 1.06, 1.1, 1.12, 1.06], cowl: -0.82, header: -1.44, roofEnd: -3.36, back: -3.92, roof: [0.97, -2.3, 0.955], nf: 6, cf: 0.46, nr: 4.4, face: [0.02, 0.0], hood: 0.07, dome: [0.3, 0.03], rF: 0.39, rR: 0.39, archF: 0.43, archR: 0.43, line: [0.84, 0.006], low: [0.16, 0.006] },
    lamp: { shape: 'rect', a: [0.6, 0.94], d: [-0.24, -0.12], led: 'barre', modules: 2 }, tail: { shape: 'rect', a: [0.78, 0.96], d: [-0.4, -0.16], led: 'contour', modules: 0 },
    grille: { shape: 'trapeze', w: 0.46, y: [0.34, 0.9], fill: 'barres', frame: 'chrome' }, plateF: 0.16,
  }),
  B('lim-nocturne', 'Nocturne', 'limousine', 'Limousine électrique silencieuse, lisse et lumineuse.', limo, {
    frameless: true, pillarB: -1.72, pillarC: -2.98, glassEnd: [-3.6, -3.05], rear: 'hayon',
    shape: { wb: 3.45, fo: 0.8, ro: 0.98, W: 1.98, H: 1.5, gc: 0.15, sh: [0.72, 0.94, 1.01, 1.07, 1.06], cowl: -0.24, header: -1.3, roofEnd: -3.05, back: -4.12, roof: [0.965, -2.1, 0.955], nf: 2.9, cf: 0.8, nr: 3.4, hood: 0.05, face: [0.03, 0.18], line: [0.74, 0.004], low: [0.18, 0.012], rF: 0.375, rR: 0.375, archF: 0.41, archR: 0.41 },
    lamp: { shape: 'fine', a: [0.42, 1.04], d: [-0.12, -0.07], slant: 0.03, led: 'barre', modules: 0 }, tail: { shape: 'fine', a: [0.02, 1.02], d: [-0.15, -0.1], led: 'barre', modules: 0 },
    grille: { shape: 'aucune', w: 0.4, y: [0.4, 0.8], fill: 'plein' }, intake: { shape: 'sourire', w: 0.72, y: [0.05, 0.2], fill: 'nid' }, plateF: 0.36,
  }),
  B('lim-gala', 'Gala', 'limousine', 'La limousine des soirs de cinéma, ailerons et chromes compris.', limo, {
    lean: 0.02, pillarB: -1.72, rearDoor: -2.7, pillarC: -3.62, glassEnd: [-3.96, -3.8],
    shape: { wb: 3.95, fo: 0.92, ro: 1.36, W: 1.96, H: 1.5, gc: 0.19, sh: [0.86, 0.96, 0.98, 0.98, 1.02], cowl: -0.68, header: -1.2, roofEnd: -3.72, back: -4.14, roof: [0.965, -2.3, 0.96], nf: 5, cf: 0.46, nr: 5, cr: 0.5, face: [0.05, 0.0], rump: [0.06, -0.06], line: [0.62, 0.012], low: [0.2, 0], tumble: 0.15, crown: 0.05 },
    lamp: { shape: 'rond', a: [0.62, 0.8], d: [-0.25, -0.07], led: 'anneau', modules: 1 }, tail: { shape: 'lame', a: [0.6, 0.98], d: [-0.22, -0.1], led: 'contour', modules: 0 },
    grille: { shape: 'rect', w: 0.54, y: [0.44, 0.86], fill: 'barres', frame: 'chrome' }, plateF: 0.24,
  }),
  B('lim-citadelle', 'Citadelle', 'limousine', 'SUV allongé : cortège officiel et trottoirs hauts.', limo, {
    rear: 'hayon', pillarB: -1.72, rearDoor: -3.0, pillarC: -3.94, glassEnd: [-4.86, -4.78], lean: 0.02, bars: 'rails', clad: 1, steps: true, bumper: 0.38,
    shape: { wb: 4.35, fo: 0.9, ro: 1.05, W: 2.04, H: 1.88, gc: 0.27, sh: [1.08, 1.19, 1.24, 1.27, 1.25], cowl: -0.5, header: -1.08, roofEnd: -4.96, back: -5.24, roof: [0.975, -2.6, 0.97], nf: 5.5, cf: 0.54, nr: 6, cr: 0.44, tumble: 0.13, fillet: 0.035, rF: 0.41, rR: 0.41, archF: 0.465, archR: 0.465, archN: 2.4, dome: [0.46, 0.022], face: [0.05, 0.03], rump: [0.05, 0.02] },
    lamp: { shape: 'rect', a: [0.62, 1.04], d: [-0.24, -0.12], led: 'contour', modules: 4 }, tail: { shape: 'rect', a: [0.9, 1.04], d: [-0.5, -0.08], led: 'double', modules: 0 },
    grille: { shape: 'rect', w: 0.54, y: [0.44, 0.94], fill: 'barres', frame: 'chrome' }, intake: undefined, plateF: 0.28,
  }),
  B('lim-couturier', 'Couturier', 'limousine', 'Élancée et basse : la limousine de ceux qui conduisent eux-mêmes.', limo, {
    frameless: true, pillarB: -1.88, pillarC: -2.96, glassEnd: [-3.46, -3.0], spoiler: 'lèvre',
    shape: { wb: 3.3, fo: 0.9, ro: 1.02, W: 1.98, H: 1.42, gc: 0.14, sh: [0.72, 0.89, 0.97, 1.04, 1.0], cowl: -0.72, header: -1.56, roofEnd: -2.85, back: -3.92, roof: [0.97, -2.1, 0.95], nf: 3.0, cf: 0.84, nr: 3.4, hipR: 0.055, hipF: 0.03, waist: 0.035, rF: 0.375, rR: 0.38, archF: 0.41, archR: 0.415, line: [0.76, 0.012], low: [0.18, 0.016], dome: [0.4, 0.018], tumble: 0.21 },
    lamp: { shape: 'amande', a: [0.56, 1.02], d: [-0.18, -0.05], slant: 0.04, led: 'contour', modules: 3 }, tail: { shape: 'aile', a: [0.44, 1.0], d: [-0.2, -0.07], led: 'virgule', modules: 0 },
    grille: { shape: 'bouclier', w: 0.46, y: [0.16, 0.74], fill: 'lames', frame: 'chrome' }, intake: undefined, plateF: 0.08,
  }),
  B('lim-salut', 'Grand Salut', 'limousine', 'Limousine découverte pour saluer la foule.', limo, {
    rear: 'cabriolet', pillarB: -1.78, pillarC: -2.95, glassEnd: [-3.1, -2.9],
    shape: { wb: 3.45, H: 1.48, header: -1.16, roofEnd: -3.0, back: -3.62, sh: [0.82, 0.95, 1.01, 1.02, 1.02], roof: [0.96, -2.0, 0.95] },
    lamp: { shape: 'rond', a: [0.6, 0.79], d: [-0.25, -0.06], led: 'anneau', modules: 1 }, tail: { shape: 'rect', a: [0.54, 0.96], d: [-0.2, -0.1], led: 'points', modules: 0 },
    grille: { shape: 'bouclier', w: 0.36, y: [0.24, 0.92], fill: 'lames', frame: 'chrome' }, plateF: 0.12,
  }),
  B('lim-navette', 'Navette', 'limousine', 'Longue, haute, quatre portes et un toit de break : la navette des palaces.', limo, {
    rear: 'hayon', pillarB: -1.66, rearDoor: -2.76, pillarC: -3.68, glassEnd: [-4.62, -4.5], bars: 'rails',
    shape: { wb: 4.05, fo: 0.86, ro: 1.02, W: 1.96, H: 1.66, gc: 0.19, sh: [0.86, 1.01, 1.08, 1.12, 1.1], cowl: -0.4, header: -1.12, roofEnd: -4.62, back: -4.92, roof: [0.96, -2.4, 0.955], nf: 3.4, nr: 4.4, cr: 0.6, rump: [0.05, 0.04] },
    lamp: { shape: 'goutte', a: [0.5, 0.98], d: [-0.24, -0.05], slant: 0.05, led: 'virgule', modules: 3 }, tail: { shape: 'coin', a: [0.62, 1.0], d: [-0.34, -0.06], led: 'contour', modules: 0 },
    grille: { shape: 'sourire', w: 0.46, y: [0.5, 0.78], fill: 'barres', frame: 'chrome' }, plateF: 0.34,
  }),
];

export const FAMILIES: { id: FamilyId; name: string; text: string }[] = [
  { id: 'citadine', name: 'Citadines', text: 'Courtes, légères, maniables' },
  { id: 'berline', name: 'Berlines et breaks', text: 'Le confort pour toute la famille' },
  { id: 'sport', name: 'Sportives', text: 'Coupés et cabriolets' },
  { id: 'supercar', name: 'Supercars', text: 'Moteur central, voiture au ras du sol' },
  { id: 'suv', name: 'SUV', text: 'Hautes, spacieuses, polyvalentes' },
  { id: '4x4', name: '4×4', text: 'Pour quitter la route' },
  { id: 'pickup', name: 'Pick-up', text: 'Une cabine et une benne' },
  { id: 'limousine', name: 'Limousines', text: 'Longues et feutrées' },
];

export const bodyOf = (id: string): Body | undefined => BODIES.find((b) => b.id === id);
