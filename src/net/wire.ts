/** Une voiture à un instant, telle que son conducteur l'envoie. */
export interface Snap {
  /** Heure de l'envoyeur (ms, `performance.now`) où la voiture est à cette place. */
  t: number;
  /** Temps passé entre cet instant et l'envoi : le calcul de l'image (ms). */
  age: number;
  x: number;
  y: number;
  z: number;
  /** Orientation (quaternion). */
  q: [x: number, y: number, z: number, w: number];
  /** Vitesse (m/s) et rotation (rad/s), dans le repère du monde. */
  v: [x: number, y: number, z: number];
  w: [x: number, y: number, z: number];
  /** Braquage des roues avant (rad, positif vers la gauche) et vitesse de chaque roue (rad/s). */
  steer: number;
  spin: [number, number, number, number];
  rpm: number;
  gas: number;
  brake: number;
  gear: number;
  /** Hauteur du sol sous la voiture, comptée depuis son centre (m). */
  low: number;
  lamps: boolean;
  left: boolean;
  right: boolean;
  /** Contact mis, nitro ouverte, frein à main serré. */
  live: boolean;
  nitro: boolean;
  hand: boolean;
  /** Pas sur la route : au garage, ou la voiture vient d'être déplacée. */
  away: boolean;
  /** Déplacée d'un coup : on ne glisse pas d'un endroit à l'autre. Change à chaque déplacement. */
  jump: number;
}
export const CAR = 1;
export const PING = 2;
export const PONG = 3;
const SIZE = 66;

const i16 = (v: number, k: number): number => Math.max(-32767, Math.min(32767, Math.round(v * k)));
const u8 = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));

/** @param slot place du joueur dans le salon : 0 pour l'hôte. */
export function write(s: Snap, slot: number): ArrayBuffer {
  const b = new ArrayBuffer(SIZE);
  const d = new DataView(b);
  d.setUint8(0, CAR);
  d.setUint8(1, slot);
  d.setUint8(2, (s.lamps ? 1 : 0) | (s.left ? 2 : 0) | (s.right ? 4 : 0) | (s.live ? 8 : 0) | (s.nitro ? 16 : 0) | (s.hand ? 32 : 0) | (s.away ? 64 : 0));
  d.setUint8(3, s.jump & 255);
  d.setFloat64(4, s.t);
  [s.x, s.y, s.z].forEach((v, i) => d.setFloat32(12 + 4 * i, v));
  s.q.forEach((v, i) => d.setInt16(24 + 2 * i, i16(v, 32767)));
  s.v.forEach((v, i) => d.setInt16(32 + 2 * i, i16(v, 150)));
  s.w.forEach((v, i) => d.setInt16(38 + 2 * i, i16(v, 1000)));
  d.setInt16(44, i16(s.steer, 20000));
  s.spin.forEach((v, i) => d.setInt16(46 + 2 * i, i16(v, 50)));
  d.setUint16(54, Math.max(0, Math.min(65535, Math.round(s.rpm))));
  d.setUint8(56, u8(s.gas));
  d.setUint8(57, u8(s.brake));
  d.setInt8(58, s.gear);
  d.setUint8(59, Math.max(0, Math.min(255, Math.round(s.age))));
  d.setInt16(60, i16(s.low, 1000));
  return b;
}
/** @returns `null` si ce n'est pas une voiture, ou si un nombre ne tient pas debout. */
export function read(b: ArrayBuffer): { slot: number; s: Snap } | null {
  if (b.byteLength !== SIZE) return null;
  const d = new DataView(b);
  if (d.getUint8(0) !== CAR) return null;
  const f = d.getUint8(2);
  const [x, y, z, t] = [d.getFloat32(12), d.getFloat32(16), d.getFloat32(20), d.getFloat64(4)];
  if (![x, y, z, t].every(Number.isFinite) || Math.abs(x) > 2e4 || Math.abs(y) > 2e4 || Math.abs(z) > 2e4) return null;
  const get = (at: number, k: number): number => d.getInt16(at) / k;
  const q: Snap['q'] = [get(24, 32767), get(26, 32767), get(28, 32767), get(30, 32767)];
  const n = Math.hypot(...q);
  if (n < 0.5) return null;
  return {
    slot: d.getUint8(1),
    s: {
      t,
      x,
      y,
      z,
      q: [q[0] / n, q[1] / n, q[2] / n, q[3] / n],
      v: [get(32, 150), get(34, 150), get(36, 150)],
      w: [get(38, 1000), get(40, 1000), get(42, 1000)],
      steer: get(44, 20000),
      spin: [get(46, 50), get(48, 50), get(50, 50), get(52, 50)],
      rpm: d.getUint16(54),
      gas: d.getUint8(56) / 255,
      brake: d.getUint8(57) / 255,
      gear: d.getInt8(58),
      age: d.getUint8(59),
      low: get(60, 1000),
      lamps: !!(f & 1),
      left: !!(f & 2),
      right: !!(f & 4),
      live: !!(f & 8),
      nitro: !!(f & 16),
      hand: !!(f & 32),
      away: !!(f & 64),
      jump: d.getUint8(3),
    },
  };
}
/** Le même message, attribué à un autre : l'hôte signe lui-même ce qu'il fait suivre. */
export function signed(b: ArrayBuffer, slot: number): ArrayBuffer {
  new DataView(b).setUint8(1, slot);
  return b;
}

/** Aller-retour, pour mesurer le temps que met un message. */
export function echo(kind: typeof PING | typeof PONG, t: number): ArrayBuffer {
  const b = new ArrayBuffer(12);
  const d = new DataView(b);
  d.setUint8(0, kind);
  d.setFloat64(4, t);
  return b;
}
export const kindOf = (b: ArrayBuffer): number => (b.byteLength ? new DataView(b).getUint8(0) : 0);
export const timeOf = (b: ArrayBuffer): number => (b.byteLength >= 12 ? new DataView(b).getFloat64(4) : NaN);
