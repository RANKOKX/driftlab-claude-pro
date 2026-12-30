import { SEA_Y, smooth } from './site';

/**
 * Houle : somme de vagues de Gerstner. Chaque point de la surface tourne sur un petit cercle ; les crêtes se resserrent et les creux s'élargissent,
 * comme dans la vraie mer. La même table sert au dessin et à la physique : la voiture flotte sur les vagues qu'on voit.
 */
export interface Wave {
  /** Direction (vers la côte, à l'est), nombre d'onde (rad/m), pulsation (rad/s), amplitude (m), cambrure (0 à 1), phase. */
  dx: number;
  dz: number;
  k: number;
  w: number;
  a: number;
  q: number;
  p: number;
}
const G = 9.81;
const make = (length: number, a: number, deg: number, q: number, p: number): Wave => {
  const k = (2 * Math.PI) / length;
  return { dx: Math.cos((deg * Math.PI) / 180), dz: Math.sin((deg * Math.PI) / 180), k, w: Math.sqrt(G * k), a, q, p };
};
export const WAVES: Wave[] = [
  make(41, 0.21, 6, 0.8, 0),
  make(29, 0.16, -14, 0.8, 1.7),
  make(19.5, 0.105, 21, 0.75, 4.1),
  make(13.2, 0.07, -31, 0.7, 0.6),
  make(8.7, 0.044, 38, 0.65, 2.9),
  make(5.6, 0.028, -9, 0.6, 5.3),
];

/** Fond : pente douce sous la plage, sept mètres le long du quai. */
export const bedDepth = (x: number, z: number): number => {
  if (z > -236) return x < -600 ? 7 + SEA_Y : 0;
  const d = -575 - x;
  return Math.max(0, (d < 42 ? 0.9 * smooth(6, 42, d) : 0.9 + 6.5 * smooth(42, 170, d)) + SEA_Y);
};
/** Une vague ne tient pas debout quand elle dépasse les trois quarts de la hauteur d'eau : elle s'écroule et s'aplatit. */
const calm = (depth: number, sea: number): number => Math.min(1, (0.62 * depth) / (0.95 * sea));
/** Va-et-vient de l'eau sur le sable. */
const swash = (z: number, t: number, sea: number): number => (0.055 + 0.05 * sea) * Math.sin(t * 0.62 + z * 0.027 + 0.8 * Math.sin(z * 0.011));

/** Surface de l'eau (altitude) au point donné. @param sea force de la mer (1 : temps calme). */
export function seaHeight(x: number, z: number, t: number, sea: number): number {
  const s = sea * calm(bedDepth(x, z), sea);
  // le point cherché vient d'un peu à côté : deux reprises suffisent
  let [u, v] = [x, z];
  let y = 0;
  for (let i = 0; i < 3; i++) {
    let [ox, oz] = [0, 0];
    y = 0;
    for (const w of WAVES) {
      const f = w.k * (w.dx * u + w.dz * v) - w.w * t + w.p;
      ox += w.dx * w.q * w.a * Math.cos(f);
      oz += w.dz * w.q * w.a * Math.cos(f);
      y += w.a * Math.sin(f);
    }
    u = x - ox * s;
    v = z - oz * s;
  }
  return SEA_Y + y * s + swash(z, t, sea);
}

const list = (f: (w: Wave) => string): string => WAVES.map(f).join(', ');
const n5 = (v: number): string => v.toFixed(5);
/** Les mêmes vagues pour la carte graphique. `lod` : distance entre deux points du maillage, pour taire les vagues qu'il ne peut pas suivre. */
export const WAVES_GLSL = /* glsl */ `
const int NW = ${WAVES.length};
const vec4 WA[NW] = vec4[NW](${list((w) => `vec4(${n5(w.dx)}, ${n5(w.dz)}, ${n5(w.k)}, ${n5(w.w)})`)});
const vec3 WB[NW] = vec3[NW](${list((w) => `vec3(${n5(w.a)}, ${n5(w.q)}, ${n5(w.p)})`)});
float ramp(float a, float b, float x) { return smoothstep(a, b, x); }
float bedDepth(vec2 p) {
  if (p.y > -236.0) return p.x < -600.0 ? ${n5(7 + SEA_Y)} : 0.0;
  float d = -575.0 - p.x; return max(0.0, (d < 42.0 ? 0.9 * ramp(6.0, 42.0, d) : 0.9 + 6.5 * ramp(42.0, 170.0, d)) + ${n5(SEA_Y)});
}
float seaCalm(vec2 p, float sea) { return min(1.0, 0.62 * bedDepth(p) / (0.95 * sea)); }
float swash(float z, float t, float sea) { return (0.055 + 0.05 * sea) * sin(t * 0.62 + z * 0.027 + 0.8 * sin(z * 0.011)); }
/** Déplacement d'un point, et pente locale (nx, tassement, nz). */
vec3 gerstner(vec2 p, float t, float s, float lod, out vec3 slope) {
  vec3 o = vec3(0.0); slope = vec3(0.0);
  for (int i = 0; i < NW; i++) {
    float f = WA[i].z * dot(WA[i].xy, p) - WA[i].w * t + WB[i].z, a = WB[i].x * s * clamp(2.0 - lod * WA[i].z * 0.8, 0.0, 1.0), c = cos(f), n = sin(f), k = a * WA[i].z;
    o += vec3(WA[i].x * WB[i].y * a * c, a * n, WA[i].y * WB[i].y * a * c);
    slope += vec3(WA[i].x * k * c, WB[i].y * k * n, WA[i].y * k * c);
  }
  return o;
}`;
