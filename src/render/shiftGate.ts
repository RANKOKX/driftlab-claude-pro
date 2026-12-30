/** Tringles de boîte (repère châssis, m) : hauteur, écart entre deux tringles, course d'enclenchement d'un baladeur. */
export const SHIFT_Y = -0.1;
export const SHIFT_Z = 0.0095;
export const SHIFT_TRAVEL = 0.0125;

/** Place d'un rapport dans la grille du levier : colonne (−1 = 1-2, 0 = 3-4, 1 = 5-6, −1,6 = marche arrière) et sens (+1 vers l'avant). */
export function shiftGate(g: number): [number, number] {
  if (g === 0) return [0, 0];
  if (g === -1) return [-1.62, 1];
  return [Math.floor((g - 1) / 2) - 1, g % 2 === 1 ? 1 : -1];
}
