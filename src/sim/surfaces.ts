/** Revêtements : adhérence relative à l'asphalte sec, résistance au roulement, et ce que les roues soulèvent. */
export type Surface = 'asphalte' | 'beton' | 'paves' | 'metal' | 'herbe' | 'terre' | 'sable' | 'gravier' | 'eau';

export interface SurfaceSpec {
  mu: number;
  roll: number;
  /** Poussière soulevée (0..1) et sa couleur (rouge, vert, bleu). */
  dust: number;
  color: [number, number, number];
  /** Le pneu y laisse une trace de gomme. */
  marks: boolean;
}

export const SURFACES: Record<Surface, SurfaceSpec> = {
  asphalte: { mu: 1, roll: 1, dust: 0, color: [0.8, 0.8, 0.8], marks: true },
  beton: { mu: 0.97, roll: 1, dust: 0, color: [0.8, 0.8, 0.78], marks: true },
  paves: { mu: 0.9, roll: 1.3, dust: 0, color: [0.7, 0.68, 0.65], marks: true },
  metal: { mu: 0.62, roll: 1, dust: 0, color: [0.7, 0.7, 0.7], marks: true },
  herbe: { mu: 0.56, roll: 4.5, dust: 0.25, color: [0.42, 0.4, 0.26], marks: false },
  terre: { mu: 0.62, roll: 3.5, dust: 0.9, color: [0.62, 0.52, 0.4], marks: false },
  sable: { mu: 0.5, roll: 11, dust: 0.7, color: [0.85, 0.77, 0.6], marks: false },
  gravier: { mu: 0.58, roll: 5, dust: 0.6, color: [0.66, 0.64, 0.6], marks: false },
  eau: { mu: 0.25, roll: 30, dust: 0, color: [0.8, 0.88, 0.92], marks: false },
};
