import { PAD, smooth } from './site';

/**
 * Le plan de la ville est dessiné droit, sur une grille ; le monde, lui, ondule. `bend` fait passer du plan au monde : chaque rue prend de grandes
 * courbes, les pâtés de maisons et les immeubles suivent. Tout passe par là (dessin, chocs, sols, circulation, carte), donc ce qu'on voit reste ce
 * qu'on touche. Au bord de la mer, sur l'aire d'essai et loin de la ville, les deux repères se confondent.
 */

/** Ondulations : amplitude (m), longueur (m par radian), phase. La première liste fait serpenter les rues nord-sud, la seconde les rues est-ouest. */
const SIDE: [number, number, number][] = [
  [25, 101, 0.9],
  [4.4, 46, 2.1],
];
const LONG: [number, number, number][] = [
  [25, 131, 2.5],
  [4, 58, 0.4],
];

/** Part de la déformation à cet endroit : nulle à la mer, sur l'aire d'essai, dans les hautes collines et au-delà des banlieues. */
function share(x: number, z: number): number {
  if (x <= -556 || x >= 2900 || z <= -1760 || z >= 1300) return 0;
  const dx = Math.max(PAD.x0 - x, x - PAD.x1, 0);
  const dz = Math.max(PAD.z0 - z, z - PAD.z1, 0);
  const pad = dx > 230 || dz > 230 ? 1 : smooth(8, 230, Math.hypot(dx, dz));
  if (pad === 0) return 0;
  return pad * smooth(-556, -330, x) * (1 - smooth(2250, 2900, x)) * smooth(-1760, -1250, z) * (1 - smooth(860, 1300, z)) * (1 + 0.3 * smooth(980, 1500, x) + 0.3 * smooth(236, 600, z));
}

let du = 0;
let dv = 0;
function shift(x: number, z: number): void {
  const w = share(x, z);
  if (w === 0) {
    du = dv = 0;
    return;
  }
  const a = 0.55 * Math.sin(x / 290 + 1.3);
  const b = 0.55 * Math.sin(z / 250 + 0.4);
  du = dv = 0;
  for (const [A, L, p] of SIDE) du += A * Math.sin(z / L + p + a);
  for (const [A, L, p] of LONG) dv += A * Math.sin(x / L + p + b);
  du *= w;
  dv *= w;
}

/** Plan → monde. */
export function bend(x: number, z: number): [number, number] {
  shift(x, z);
  return [x + du, z + dv];
}
/** Le point est-il dans la partie qui ondule ? */
export const bent = (x: number, z: number): boolean => share(x, z) > 0;

let [lx, lz, lu, lv] = [NaN, NaN, 0, 0];
/** Monde → plan. */
export function unbend(X: number, Z: number): [number, number] {
  if (X === lx && Z === lz) return [lu, lv];
  let x = X;
  let z = Z;
  for (let k = 0; k < 24; k++) {
    shift(x, z);
    const [nx, nz] = [X - du, Z - dv];
    const e = Math.abs(nx - x) + Math.abs(nz - z);
    x = nx;
    z = nz;
    if (e < 1e-5) break;
  }
  [lx, lz, lu, lv] = [X, Z, x, z];
  return [x, z];
}

/** Direction (dx, dz) du plan, vue dans le monde (non normée). */
export function bendDir(x: number, z: number, dx: number, dz: number): [number, number] {
  const l = Math.hypot(dx, dz) || 1;
  const [ex, ez] = [dx / l, dz / l];
  shift(x + ex * 0.5, z + ez * 0.5);
  const [au, av] = [du, dv];
  shift(x - ex * 0.5, z - ez * 0.5);
  return [(ex + au - du) * l, (ez + av - dv) * l];
}
/** Cap (rad, 0 = vers +x, positif vers la gauche) du plan, vu dans le monde. */
export function bendYaw(x: number, z: number, yaw: number): number {
  const [a, b] = bendDir(x, z, Math.cos(yaw), -Math.sin(yaw));
  return Math.atan2(-b, a);
}
/** Normale (horizontale ou non) d'une surface du plan, vue dans le monde : elle reste perpendiculaire à la surface déformée. */
export function bendNormal(x: number, z: number, n: readonly [number, number, number]): [number, number, number] {
  const h = Math.hypot(n[0], n[2]);
  if (h < 1e-6 || !bent(x, z)) return [n[0], n[1], n[2]];
  const [tx, tz] = bendDir(x, z, -n[2], n[0]);
  const l = Math.hypot(tx, tz) || 1;
  return [(tz / l) * h, n[1], (-tx / l) * h];
}
/** Pente (m par m, vers +x et +z du plan), vue dans le monde. */
export function bendTilt(x: number, z: number, t: readonly [number, number]): [number, number] {
  const h = Math.hypot(t[0], t[1]);
  if (h < 1e-6) return [t[0], t[1]];
  const [a, b] = bendDir(x, z, t[0], t[1]);
  const l = Math.hypot(a, b) || 1;
  return [(a / l) * h, (b / l) * h];
}
/** Objet du plan (position, cap, inclinaison), posé dans le monde. */
export function placed<T extends { x: number; z: number; rot: number; tilt?: [number, number]; w?: boolean }>(p: T): T {
  if (p.w || !bent(p.x, p.z)) return p;
  const [x, z] = bend(p.x, p.z);
  return { ...p, x, z, rot: bendYaw(p.x, p.z, p.rot), ...(p.tilt ? { tilt: bendTilt(p.x, p.z, p.tilt) } : {}) };
}

/**
 * Repère d'un objet rigide (maison, conteneur, garage…) : il garde ses angles droits, posé à sa place dans le monde et tourné comme le sol l'est
 * à cet endroit. Les coordonnées `x`, `z` du plan restent celles qu'on lui donne ; `c`, `s` : rotation dans le plan (x, z).
 */
export interface Frame {
  x: number;
  z: number;
  X: number;
  Z: number;
  c: number;
  s: number;
}
/** @param rot cap supplémentaire de l'objet dans le plan (positif vers la gauche). */
export function rigid(x: number, z: number, rot = 0): Frame {
  let a = -rot;
  let [X, Z] = [x, z];
  if (bent(x, z)) {
    const [ax, az] = bendDir(x, z, 1, 0);
    const [bx, bz] = bendDir(x, z, 0, 1);
    a += (Math.atan2(az, ax) + Math.atan2(-bx, bz)) / 2;
    [X, Z] = bend(x, z);
  }
  return { x, z, X, Z, c: Math.cos(a), s: Math.sin(a) };
}
/** Point du plan attaché au repère, dans le monde. */
export function through(f: Frame, x: number, z: number): [number, number] {
  const [a, b] = [x - f.x, z - f.z];
  return [f.X + a * f.c - b * f.s, f.Z + a * f.s + b * f.c];
}
/** Cap (rad) d'un objet du repère, dans le monde. */
export const throughYaw = (f: Frame, yaw: number): number => yaw - Math.atan2(f.s, f.c);
