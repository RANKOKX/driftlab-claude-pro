import { clamp } from './math';

/**
 * Propriétés thermodynamiques réelles des gaz du moteur.
 *
 * Carburant de référence C8H16 (rapport stœchiométrique 14,7, comme l'essence) :
 *   C8H16 + 12 (O2 + 3,76 N2) → 8 CO2 + 8 H2O + 45,1 N2
 * Énergies internes par les polynômes NASA (cp variable avec la température) et dissociation à l'équilibre de CO2 et H2O au-dessus
 * de ~1 700 K : c'est elle qui empêche la flamme de dépasser ~2 800 K. Références : 298 K, u = 0 pour chaque gaz.
 */
export const AFR_STOICH = 14.7;
export const LHV = 43e6; // J/kg
export const LATENT = 350e3; // J/kg, chaleur de vaporisation de l'essence
export const R_AIR = 287;
export const R_PROD = 288.8;
export const R_FUEL = 74.1;

type Poly = readonly [number, number, number, number, number];
const NASA: Record<'N2' | 'O2' | 'CO2' | 'H2O', { lo: Poly; hi: Poly; M: number }> = {
  N2: { lo: [3.298677, 1.4082404e-3, -3.963222e-6, 5.641515e-9, -2.444854e-12], hi: [2.92664, 1.4879768e-3, -5.68476e-7, 1.0097038e-10, -6.753351e-15], M: 0.0280134 },
  O2: { lo: [3.78245636, -2.99673416e-3, 9.84730201e-6, -9.68129509e-9, 3.24372837e-12], hi: [3.28253784, 1.48308754e-3, -7.57966669e-7, 2.09470555e-10, -2.16717794e-14], M: 0.0319988 },
  CO2: { lo: [2.35677352, 8.98459677e-3, -7.12356269e-6, 2.45919022e-9, -1.43699548e-13], hi: [3.85746029, 4.41437026e-3, -2.21481404e-6, 5.23490188e-10, -4.72084164e-14], M: 0.0440095 },
  H2O: { lo: [4.19864056, -2.0364341e-3, 6.52040211e-6, -5.48797062e-9, 1.77197817e-12], hi: [3.03399249, 2.17691804e-3, -1.64072518e-7, -9.7041987e-11, 1.68200992e-14], M: 0.0180153 },
};
const RU = 8.314462;

/** cp molaire (J/(mol·K)). */
export function cpMolar(g: keyof typeof NASA, T: number): number {
  const a = T < 1000 ? NASA[g].lo : NASA[g].hi;
  return RU * (a[0] + T * (a[1] + T * (a[2] + T * (a[3] + T * a[4]))));
}
/** cp molaire de la vapeur d'isooctane (corrélation de Heywood). */
function cpFuel(T: number): number {
  const t = Math.min(T, 1500) / 1000;
  return 4.184 * (-0.55313 + 181.62 * t - 97.787 * t * t + 20.402 * t * t * t - 0.03095 / (t * t));
}

const T0 = 200;
const DT = 20;
const N = 196; // 200 → 4 100 K
const uA = new Float64Array(N);
const uP = new Float64Array(N);
const uF = new Float64Array(N);
{
  // intégration de cv(T) à partir de 298 K ; mélanges en fractions massiques
  const air: [keyof typeof NASA, number][] = [
    ['O2', 0.233],
    ['N2', 0.767],
  ];
  const prod: [keyof typeof NASA, number][] = [
    ['CO2', 0.2],
    ['H2O', 0.0819],
    ['N2', 0.7181],
  ];
  const cv = (mix: [keyof typeof NASA, number][], T: number): number => mix.reduce((s, [g, y]) => s + (y * (cpMolar(g, T) - RU)) / NASA[g].M, 0);
  const fill = (out: Float64Array, f: (T: number) => number): void => {
    out[0] = 0;
    for (let i = 1; i < N; i++) {
      const T = T0 + i * DT;
      out[i] = out[i - 1] + (DT / 6) * (f(T - DT) + 4 * f(T - DT / 2) + f(T));
    }
    const k = (298.15 - T0) / DT;
    const j = Math.floor(k);
    const ref = out[j] + (out[j + 1] - out[j]) * (k - j);
    for (let i = 0; i < N; i++) out[i] -= ref;
  };
  fill(uA, (T) => cv(air, T));
  fill(uP, (T) => cv(prod, T));
  fill(uF, (T) => (cpFuel(T) - RU) / 0.1122);
}

// ---------------------------------------------------------------- dissociation à l'équilibre des gaz brûlés
const TD0 = 1500;
const DTD = 50;
const ND = 53; // → 4 100 K
const LP0 = -0.4;
const DLP = 0.2;
const NP = 14; // log10(p/atm) → 2,2
const uD = new Float64Array(ND * NP);
/** Fractions dissociées [CO2 → CO + ½O2, H2O → H2 + ½O2] à (T, p en atm), par les constantes d'équilibre Kp(T). */
export function dissociation(T: number, pAtm: number): [number, number] {
  const kc = 10 ** (4.313 - 14394 / T);
  const kh = 10 ** (3.051 - 13182 / T);
  let lo = 0;
  let hi = pAtm;
  for (let i = 0; i < 48; i++) {
    const po2 = 0.5 * (lo + hi);
    const s = Math.sqrt(po2);
    const ext = 4 * (kc / (kc + s)) + 4 * (kh / (kh + s));
    if ((pAtm * ext) / (61.12 + ext) > po2) lo = po2;
    else hi = po2;
  }
  const s = Math.sqrt(0.5 * (lo + hi));
  return [kc / (kc + s), kh / (kh + s)];
}
for (let i = 0; i < ND; i++)
  for (let j = 0; j < NP; j++) {
    const T = TD0 + i * DTD;
    const [a, b] = dissociation(T, 10 ** (LP0 + j * DLP));
    uD[i * NP + j] = (8 * a * (283e3 - 0.5 * RU * T) + 8 * b * (241.8e3 - 0.5 * RU * T)) / 1.7598; // J par kg de gaz brûlés
  }

/** Énergie chimique « rangée » dans les molécules dissociées (J/kg de gaz brûlés). */
function uDiss(T: number, p: number): number {
  if (T <= TD0) return 0;
  const x = Math.min((T - TD0) / DTD, ND - 1.001);
  const y = clamp((Math.log10(p / 101325) - LP0) / DLP, 0, NP - 1.001);
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = x - i;
  const v = y - j;
  const k = i * NP + j;
  return (uD[k] * (1 - v) + uD[k + 1] * v) * (1 - u) + (uD[k + NP] * (1 - v) + uD[k + NP + 1] * v) * u;
}

/** Énergie interne (J) d'un mélange : air mA, gaz brûlés mP, vapeur d'essence mF (kg), à T et p. */
export function energy(mA: number, mP: number, mF: number, T: number, p: number): number {
  const k = clamp((T - T0) / DT, 0, N - 1.001);
  const i = Math.floor(k);
  const f = k - i;
  const s = mA * (uA[i] + (uA[i + 1] - uA[i]) * f) + mP * (uP[i] + (uP[i + 1] - uP[i]) * f) + mF * (uF[i] + (uF[i + 1] - uF[i]) * f);
  return T > TD0 ? s + mP * uDiss(T, p) : s;
}

/** Capacité calorifique à volume constant du mélange (J/K), dissociation comprise. */
export function heatCapacity(mA: number, mP: number, mF: number, T: number, p: number): number {
  const i = Math.floor(clamp((T - T0) / DT, 0, N - 1.001));
  let c = (mA * (uA[i + 1] - uA[i]) + mP * (uP[i + 1] - uP[i]) + mF * (uF[i + 1] - uF[i])) / DT;
  if (T > TD0 - 20) c += (mP * (uDiss(T + 25, p) - uDiss(T - 25, p))) / 50;
  return c;
}

/** Température (K) du mélange qui contient l'énergie U (Newton à partir de T). */
export function solveT(U: number, mA: number, mP: number, mF: number, T: number, p: number): number {
  let t = T;
  for (let k = 0; k < 4; k++) {
    const d = (U - energy(mA, mP, mF, t, p)) / heatCapacity(mA, mP, mF, t, p);
    t = clamp(t + clamp(d, -600, 600), 210, 4000);
    if (Math.abs(d) < 0.05) break;
  }
  return t;
}

/** Enthalpie massique (J/kg) de l'air frais à T : ce qu'apporte un kg d'air qui entre dans le cylindre. */
export const hAir = (T: number): number => energy(1, 0, 0, T, 101325) + R_AIR * T;
