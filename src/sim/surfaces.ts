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

/** Adhérence qui reste quand le revêtement est mouillé (film mince, avant tout aquaplanage) : la terre devient boue, le sable se tasse. */
const WET_MU: Record<Surface, number> = { asphalte: 0.78, beton: 0.74, paves: 0.66, metal: 0.5, herbe: 0.62, terre: 0.68, sable: 1.12, gravier: 0.92, eau: 1 };

/** Bruit de valeurs sur une grille entière : la même formule est écrite dans la matière du sol, pour que les flaques vues soient les flaques senties. */
function cell(x: number, z: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 8) / 16777215;
}
function noise(x: number, z: number): number {
  const [i, j] = [Math.floor(x), Math.floor(z)];
  let [f, g] = [x - i, z - j];
  f *= f * (3 - 2 * f);
  g *= g * (3 - 2 * g);
  const a = cell(i, j) + (cell(i + 1, j) - cell(i, j)) * f;
  const b = cell(i, j + 1) + (cell(i + 1, j + 1) - cell(i, j + 1)) * f;
  return a + (b - a) * g;
}
const ramp = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Flaque (0 à 1) à cet endroit : l'eau s'arrête dans les creux du revêtement, jamais dans une pente. @param ny composante verticale de la normale. */
export function puddle(x: number, z: number, wet: number, ny: number): number {
  const n = noise(x * 0.13, z * 0.13) * 0.5 + noise(x * 0.41 + 19, z * 0.41 + 19) * 0.32 + noise(x * 1.7 + 7, z * 1.7 + 7) * 0.18;
  return ramp(0.71 - 0.12 * wet, 0.76 - 0.1 * wet, n) * ramp(0.999, 0.9998, ny) * Math.min(1, wet * 1.6);
}
/** Même calcul pour la carte graphique. */
export const PUDDLE_GLSL = /* glsl */ `
float wetCell(ivec2 p) { uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u; h = (h ^ (h >> 13u)) * 1274126177u; return float((h ^ (h >> 16u)) >> 8u) / 16777215.0; }
float wetNoise(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); ivec2 k = ivec2(i); return mix(mix(wetCell(k), wetCell(k + ivec2(1, 0)), f.x), mix(wetCell(k + ivec2(0, 1)), wetCell(k + 1), f.x), f.y); }
float puddle(vec2 p, float wet, float ny) { float n = wetNoise(p * 0.13) * 0.5 + wetNoise(p * 0.41 + 19.0) * 0.32 + wetNoise(p * 1.7 + 7.0) * 0.18;
  return smoothstep(0.71 - 0.12 * wet, 0.76 - 0.1 * wet, n) * smoothstep(0.999, 0.9998, ny) * min(1.0, wet * 1.6); }`;

/** Sols durs, où l'eau reste en surface ; ailleurs elle s'infiltre. */
export const HARD: Record<Surface, boolean> = { asphalte: true, beton: true, paves: true, metal: true, herbe: false, terre: false, sable: false, gravier: false, eau: false };
/** Hauteur d'eau (mm) : film partout, 7 mm au fond des flaques. */
export const waterDepth = (s: Surface, x: number, z: number, wet: number, ny: number): number => 0.5 * wet + (HARD[s] ? 7 * puddle(x, z, wet, ny) : 0);

/**
 * Adhérence sur sol mouillé. Le film réduit le frottement ; puis, avec la vitesse, l'eau n'a plus le temps de s'échapper par les sculptures et
 * soulève le pneu : la vitesse critique (loi de Horne, 6,35·√p avec p en kPa) monte avec la pression de gonflage.
 * @param mm hauteur d'eau. @param v vitesse (m/s). @param bar pression du pneu. @param tread sculptures restantes (mm).
 */
export function wetGrip(s: Surface, mm: number, v: number, bar: number, tread: number): { mu: number; lift: number } {
  if (mm <= 0) return { mu: 1, lift: 0 };
  const film = Math.min(1, mm / 0.35);
  const vc = (6.35 * Math.sqrt(Math.max(bar, 0.4) * 100)) / 3.6;
  // les sculptures avalent l'eau : quatre millimètres neufs en évacuent bien deux à cent à l'heure
  const drain = 0.55 * Math.min(tread, 7) * Math.min(1, 28 / Math.max(v, 1));
  const lift = Math.min(0.94, (v / vc) ** 2 * ramp(0, 3.2, mm - drain * 0.8));
  return { mu: (1 + (WET_MU[s] - 1) * film) * (1 - lift), lift };
}
