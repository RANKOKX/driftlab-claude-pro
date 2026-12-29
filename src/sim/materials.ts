/** Matières de la voiture : valeurs usuelles des tables de matériaux (kg/m³, Pa). Ce sont elles qui fixent la résistance de chaque pièce. */
export interface Matter {
  name: string;
  density: number;
  /** Module d'élasticité : raideur avant de plier pour de bon. */
  young: number;
  /** Limite d'élasticité : au-delà, la pièce reste pliée (ou casse, pour le verre). */
  yield: number;
  /** Allongement à la rupture (0 = cassant). */
  rupture: number;
}

export const MATTER = {
  tole: { name: 'tôle d’acier emboutie', density: 7850, young: 210e9, yield: 220e6, rupture: 0.32 },
  hle: { name: 'acier haute limite élastique', density: 7850, young: 210e9, yield: 450e6, rupture: 0.2 },
  bore: { name: 'acier au bore trempé', density: 7850, young: 210e9, yield: 1100e6, rupture: 0.06 },
  polypropylene: { name: 'polypropylène', density: 910, young: 1.4e9, yield: 28e6, rupture: 1.5 },
  polycarbonate: { name: 'polycarbonate', density: 1200, young: 2.3e9, yield: 62e6, rupture: 1.0 },
  trempe: { name: 'verre trempé', density: 2500, young: 70e9, yield: 120e6, rupture: 0 },
  feuillete: { name: 'verre feuilleté', density: 2500, young: 70e9, yield: 45e6, rupture: 0 },
  cuivre: { name: 'cuivre', density: 8960, young: 120e9, yield: 70e6, rupture: 0.4 },
  aluminium: { name: 'aluminium', density: 2700, young: 70e9, yield: 160e6, rupture: 0.2 },
} satisfies Record<string, Matter>;

/** Contrainte moyenne pendant le pliage (N/m²) : entre la limite élastique et la rupture, l'acier s'écrouit. */
const flow = (m: Matter): number => m.yield * 1.0;

/**
 * Effort moyen d'écrasement en accordéon d'un tube carré à paroi mince (Wierzbicki et Abramowicz, 1983) :
 * P = 13,06 · σ₀ · t^(5/3) · b^(1/3). b : côté, t : épaisseur (m).
 */
export const crushForce = (m: Matter, b: number, t: number): number => 13.06 * flow(m) * Math.pow(t, 5 / 3) * Math.cbrt(b);

/** Demi-longueur d'un pli de l'accordéon (même théorie) : H = 0,983 · (b² · t)^(1/3). */
export const foldHalfLength = (b: number, t: number): number => 0.983 * Math.cbrt(b * b * t);

/** Effort au milieu d'une poutre creuse b × h encastrée aux deux bouts quand elle plie : F = 8·Mp/L, Mp ≈ σ₀·t·(b·h + h²/2). */
export const beamForce = (m: Matter, b: number, h: number, t: number, L: number): number => (8 * flow(m) * t * (b * h + (h * h) / 2)) / L;
