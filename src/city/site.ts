/**
 * Assise de la ville : la grille des rues, les grands ouvrages et le bruit reproductible. Ne dépend de rien, pour que le relief et le plan
 * puissent tous deux s'y appuyer.
 * Repère : +x vers l'est, −z vers le nord.
 */

export type Rng = () => number;

/** Hasard reproductible : la ville est la même à chaque partie. */
export function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Street {
  at: number;
  w: number;
  name: string;
}
/** Rues nord-sud (x constant) et est-ouest (z constant), du sud vers le nord. */
export const NS: Street[] = [
  { at: -548, w: 16, name: 'Promenade de l’Océan' },
  { at: -420, w: 13, name: 'Rue des Surfeurs' },
  { at: -290, w: 20, name: 'Avenue du Port' },
  { at: -160, w: 13, name: 'Rue des Pistons' },
  { at: -30, w: 20, name: 'Avenue du Volant' },
  { at: 100, w: 13, name: 'Rue de la Bielle' },
  { at: 230, w: 20, name: 'Avenue Centrale' },
  { at: 360, w: 13, name: 'Rue du Carbone' },
  { at: 490, w: 13, name: 'Rue des Ateliers' },
  { at: 590, w: 13, name: 'Quai Ouest' },
  { at: 690, w: 13, name: 'Quai Est' },
  { at: 820, w: 20, name: 'Avenue des Usines' },
  { at: 950, w: 13, name: 'Rue des Entrepôts' },
];
export const EW: Street[] = [
  { at: -300, w: 28, name: 'Boulevard des Palmiers' },
  { at: -410, w: 13, name: '2e Rue' },
  { at: -520, w: 20, name: 'Avenue du Drift' },
  { at: -630, w: 13, name: '4e Rue' },
  { at: -740, w: 20, name: 'Avenue de la Jetée' },
  { at: -850, w: 13, name: '6e Rue' },
  { at: -960, w: 20, name: 'Avenue du Parc' },
  { at: -1070, w: 13, name: '8e Rue' },
  { at: -1180, w: 13, name: 'Chemin des Collines' },
];

export const CURB = 0.14;
export const WALK = 3.6;
/** Rivière bétonnée : axe, demi-largeur du fond et du haut, profondeur, étendue nord-sud. */
export const RIVER = { x: 640, bottom: 15, top: 24.5, depth: 5.2, z0: -1232, z1: 150, ramp: 80 };
export const FREEWAY = { z: -210, y: 7, half: 13.4, x0: -600, x1: 1120 };
export const SEA_Y = -1.25;
/** Aire d'essai (béton) autour du point de départ d'origine. */
export const PAD = { x0: -112, x1: 172, z0: -116, z1: 116 };
export const HILLS_Z = -1232;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function hash(i: number, j: number): number {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Bruit lisse (valeurs 0 à 1). */
export function noise2(x: number, z: number): number {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const u = x - i;
  const v = z - j;
  const a = u * u * (3 - 2 * u);
  const b = v * v * (3 - 2 * v);
  return lerp(lerp(hash(i, j), hash(i + 1, j), a), lerp(hash(i, j + 1), hash(i + 1, j + 1), a), b);
}
export function fbm(x: number, z: number): number {
  let s = 0;
  let a = 0.5;
  for (let k = 0; k < 4; k++) {
    s += a * noise2(x, z);
    x = x * 2.03 + 17.1;
    z = z * 2.03 - 9.7;
    a *= 0.5;
  }
  return s;
}
