/**
 * Combustion d'un moteur à essence par propagation de flamme. Rien n'est minuté : la durée de combustion RÉSULTE de la vitesse de flamme
 * (chimie), de la turbulence (vitesse du piston) et de la surface du front dans la chambre réelle.
 */

/**
 * Vitesse laminaire (m/s) d'une flamme d'essence : corrélation de Metghalchi, Keck et Rhodes. `phi` = richesse (1/λ), `tu`, `p` = température (K)
 * et pression (Pa) des gaz frais, `residual` = fraction de gaz déjà brûlés. Zéro hors des limites d'inflammabilité.
 */
export function laminarSpeed(tu: number, p: number, phi: number, residual: number): number {
  if (phi < 0.55 || phi > 1.9) return 0;
  const d = phi - 1.21;
  const s0 = 0.305 - 0.549 * d * d;
  if (s0 <= 0) return 0;
  const dil = 1 - 2.06 * Math.pow(Math.max(residual, 0), 0.77);
  if (dil <= 0) return 0;
  const alpha = 2.4 - 0.271 * Math.pow(phi, 3.51);
  const beta = -0.357 + 0.14 * Math.pow(phi, 2.77);
  return s0 * dil * Math.exp(alpha * Math.log(tu / 298) + beta * Math.log(p / 101325));
}

/** Volume (m³) d'une flamme sphérique de rayon r, centrée sur la bougie au milieu du toit d'une chambre cylindrique (rayon R, hauteur h). */
export function flameVolume(r: number, h: number, R: number): number {
  const top = Math.min(h, r);
  const z1 = r > R ? Math.min(Math.sqrt(r * r - R * R), top) : 0;
  return Math.PI * (R * R * z1 + r * r * (top - z1) - (top * top * top - z1 * z1 * z1) / 3);
}

/** Surface (m²) du front de flamme qui n'est pas contre une paroi. */
export function flameArea(r: number, h: number, R: number): number {
  const top = Math.min(h, r);
  const z1 = r > R ? Math.min(Math.sqrt(r * r - R * R), top) : 0;
  return 2 * Math.PI * r * (top - z1);
}

/** Rayon de la flamme qui occupe le volume V (Newton : dV/dr = surface du front). */
export function flameRadius(V: number, h: number, R: number, guess: number): number {
  const rMax = Math.sqrt(R * R + h * h);
  if (V >= Math.PI * R * R * h * 0.9995) return rMax;
  let r = Math.min(Math.max(guess, 1e-3), rMax * 0.999);
  for (let k = 0; k < 6; k++) {
    const A = flameArea(r, h, R);
    const e = V - flameVolume(r, h, R);
    if (A < 1e-7) {
      r *= e > 0 ? 1.02 : 0.98;
      continue;
    }
    const d = e / A;
    r = Math.min(Math.max(r + Math.min(Math.max(d, -0.4 * r), 0.4 * r), 5e-4), rMax);
    if (Math.abs(d) < 1e-6) break;
  }
  return r;
}

/** Délai d'auto-inflammation (s) des gaz frais (Douaud et Eyzat) : l'intégrale de dt/τ qui atteint 1 avant la flamme, c'est le cliquetis. */
export const autoIgnitionDelay = (tu: number, p: number, octane: number): number => 0.01768 * Math.pow(octane / 100, 3.402) * Math.exp(3800 / tu - 1.7 * Math.log(p / 101325));
