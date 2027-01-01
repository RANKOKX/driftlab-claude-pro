import * as THREE from 'three';
import { clamp } from '../sim/math';

/** Ouverture vue de dessus, dans le repère de la carrosserie (m) : x vers l'avant, z vers la droite. */
export interface Opening {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/**
 * Retire d'une tôle tout ce qui passe dans l'ouverture. Les triangles à cheval sont recoupés au bord : il reste droit, même sur une voiture à peu de
 * points. @param above hauteur sous laquelle rien n'est coupé (montants, garnitures de portière).
 */
export function cutOpening(g: THREE.BufferGeometry, o: Opening, above = -Infinity): THREE.BufferGeometry {
  const names = Object.keys(g.attributes);
  const attrs = names.map((n) => g.getAttribute(n) as THREE.BufferAttribute);
  const at = names.indexOf('position');
  const p = attrs[at];
  if (!p) return g;
  const size = attrs.reduce((s, a) => s + a.itemSize, 0);
  const shift = attrs.slice(0, at).reduce((s, a) => s + a.itemSize, 0);
  const ix = g.index?.array;
  const n = ix ? ix.length : p.count;
  const kept: number[] = [];
  const extra: number[] = [];
  const read = (i: number): number[] => attrs.flatMap((a) => Array.from({ length: a.itemSize }, (_, c) => a.getComponent(i, c)));
  /** Partie d'un polygone du côté `sign` de la ligne `axis` = `c`. */
  const clip = (poly: number[][], axis: 0 | 2, c: number, sign: 1 | -1): number[][] => {
    const out: number[][] = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const [da, db] = [sign * (a[shift + axis] - c), sign * (b[shift + axis] - c)];
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) out.push(a.map((x, k) => x + (b[k] - x) * (da / (da - db))));
    });
    return out;
  };
  for (let t = 0; t + 2 < n; t += 3) {
    const v = [0, 1, 2].map((h) => (ix ? ix[t + h] : t + h));
    const [X, Y, Z] = [v.map((i) => p.getX(i)), v.map((i) => p.getY(i)), v.map((i) => p.getZ(i))];
    if (Math.max(...X) <= o.x0 || Math.min(...X) >= o.x1 || Math.max(...Z) <= o.z0 || Math.min(...Z) >= o.z1 || Math.max(...Y) < above) {
      kept.push(...v);
      continue;
    }
    const tri = v.map(read);
    const mid = clip(clip(tri, 0, o.x0, 1), 0, o.x1, -1);
    for (const poly of [clip(tri, 0, o.x0, -1), clip(tri, 0, o.x1, 1), clip(mid, 2, o.z0, -1), clip(mid, 2, o.z1, 1)]) for (let k = 1; k + 1 < poly.length; k++) extra.push(...poly[0], ...poly[k], ...poly[k + 1]);
  }
  if (!extra.length && kept.length === n) return g;
  const more = extra.length / size;
  const out = new THREE.BufferGeometry();
  let from = 0;
  attrs.forEach((a, q) => {
    const s = a.itemSize;
    const d = new Float32Array((p.count + more) * s);
    for (let i = 0; i < p.count; i++) for (let c = 0; c < s; c++) d[i * s + c] = a.getComponent(i, c);
    for (let i = 0; i < more; i++) for (let c = 0; c < s; c++) d[(p.count + i) * s + c] = extra[i * size + from + c];
    out.setAttribute(names[q], new THREE.BufferAttribute(d, s));
    from += s;
  });
  for (let i = 0; i < more; i++) kept.push(p.count + i);
  out.setIndex(p.count + more > 65535 ? new THREE.BufferAttribute(new Uint32Array(kept), 1) : new THREE.BufferAttribute(new Uint16Array(kept), 1));
  out.userData = g.userData;
  return out;
}

/** Hauteur de ces tôles à la verticale d'un point : la plus haute ; `null` s'il n'y a rien au-dessus. */
export function heights(list: readonly THREE.BufferGeometry[]): (x: number, z: number) => number | null {
  const T: number[] = [];
  for (const g of list) {
    const p = g.getAttribute('position');
    const ix = g.index?.array;
    for (let t = 0, n = ix ? ix.length : p.count; t + 2 < n; t += 3) for (let h = 0; h < 3; h++) T.push(p.getX(ix ? ix[t + h] : t + h), p.getY(ix ? ix[t + h] : t + h), p.getZ(ix ? ix[t + h] : t + h));
  }
  return (x, z) => {
    let best: number | null = null;
    for (let i = 0; i < T.length; i += 9) {
      const [ax, az, bx, bz, cx, cz] = [T[i], T[i + 2], T[i + 3], T[i + 5], T[i + 6], T[i + 8]];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
      const y = u * T[i + 1] + v * T[i + 4] + (1 - u - v) * T[i + 7];
      if (best === null || y > best) best = y;
    }
    return best;
  };
}

/**
 * Place d'un toit ouvrant : au-dessus des sièges avant, sur la partie à peu près plate du toit, avec derrière de quoi le faire coulisser.
 * @param eye abscisse des yeux du conducteur. @returns `null` si ce toit est trop court, trop étroit ou trop bombé.
 */
export function roomFor(skins: readonly THREE.BufferGeometry[], eye: number): Opening | null {
  let [x0, x1, z0, z1, top] = [Infinity, -Infinity, Infinity, -Infinity, -Infinity];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (const g of skins) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const ix = g.index?.array;
    for (let t = 0, n = ix ? ix.length : p.count; t + 2 < n; t += 3) {
      [a, b, c].forEach((q, h) => q.fromBufferAttribute(p, ix ? ix[t + h] : t + h));
      const up = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      if (Math.abs(up.y) < 0.93) continue;
      for (const q of [a, b, c]) (x0 = Math.min(x0, q.x)), (x1 = Math.max(x1, q.x)), (z0 = Math.min(z0, q.z)), (z1 = Math.max(z1, q.z)), (top = Math.max(top, q.y));
    }
  }
  const half = Math.min(-z0, z1);
  if (!(x1 - x0 > 0.85) || half < 0.36) return null;
  const front = Math.min(x1 - 0.13, eye + 0.44);
  const back = Math.max(front - 0.6, x0 + 0.34 + 0.36 * (front - x0 - 0.34));
  const w = clamp(half - 0.1, 0.3, 0.42);
  if (front - back < 0.3) return null;
  const o = { x0: back, x1: front, z0: -w, z1: w };
  // un pavillon creusé ou très bombé ne laisserait pas coulisser un verre plat
  const h = heights(skins);
  const low = [back, (back + front) / 2, front].flatMap((x) => [-w, 0, w].map((z) => h(x, z)));
  return low.some((y) => y === null || top - y > 0.085) ? null : o;
}

interface Made {
  /** Joint noir posé sur la tôle, et paroi de l'ouverture jusqu'à la garniture. */
  seal: THREE.BufferGeometry;
  wall: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  band: THREE.BufferGeometry;
  travel: number;
  /** Hauteur à prendre, le long de la course, pour passer au-dessus de la tôle. */
  lift: number[];
}

/** Verre, joint et paroi, épousés au galbe de ce toit-là. @param liner garniture de toit, sous la tôle. */
export function makeSunroof(skins: readonly THREE.BufferGeometry[], liner: readonly THREE.BufferGeometry[], o: Opening): Made {
  const roof = heights(skins);
  const under = heights(liner);
  const mid = roof((o.x0 + o.x1) / 2, 0) ?? 0;
  const y = (x: number, z: number): number => roof(x, z) ?? mid;
  const grid = (x0: number, x1: number, z0: number, z1: number, nx: number, nz: number, up: number): THREE.BufferGeometry => {
    const g = new THREE.PlaneGeometry(1, 1, nx, nz).rotateX(-Math.PI / 2);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const [x, z] = [x0 + (x1 - x0) * (p.getX(i) + 0.5), z0 + (z1 - z0) * (p.getZ(i) + 0.5)];
      p.setXYZ(i, x, y(x, z) + up, z);
    }
    g.computeVertexNormals();
    return g;
  };
  // tour de l'ouverture : des points tous les six centimètres, avec la direction du dehors
  const ring: [number, number, number, number][] = [];
  const side = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number): void => {
    const n = Math.max(2, Math.round(Math.hypot(bx - ax, bz - az) / 0.06));
    for (let i = 0; i < n; i++) ring.push([ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n, i ? nx : 0, i ? nz : 0]);
  };
  side(o.x0, o.z0, o.x1, o.z0, 0, -1);
  side(o.x1, o.z0, o.x1, o.z1, 1, 0);
  side(o.x1, o.z1, o.x0, o.z1, 0, 1);
  side(o.x0, o.z1, o.x0, o.z0, -1, 0);
  // un coin regarde en diagonale
  const [cx, cz] = [(o.x0 + o.x1) / 2, (o.z0 + o.z1) / 2];
  for (const q of ring) if (!q[2] && !q[3]) (q[2] = Math.sign(q[0] - cx)), (q[3] = Math.sign(q[1] - cz));
  const strip = (rows: ((q: (typeof ring)[number]) => [number, number, number])[]): THREE.BufferGeometry => {
    const pos = ring.flatMap((q) => rows.flatMap((r) => r(q)));
    const k = rows.length;
    const index: number[] = [];
    for (let i = 0; i < ring.length; i++)
      for (let j = 0; j + 1 < k; j++) {
        const [a, b] = [i * k + j, ((i + 1) % ring.length) * k + j];
        index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  const out = (q: (typeof ring)[number], d: number): [number, number] => [q[0] + q[2] * d, q[1] + q[3] * d];
  const seal = strip([
    (q) => [q[0], y(q[0], q[1]) + 0.001, q[1]],
    (q) => [out(q, 0.004)[0], y(...out(q, 0.004)) + 0.005, out(q, 0.004)[1]],
    (q) => [out(q, 0.016)[0], y(...out(q, 0.016)) + 0.005, out(q, 0.016)[1]],
    (q) => [out(q, 0.021)[0], y(...out(q, 0.021)) - 0.002, out(q, 0.021)[1]],
  ]);
  const wall = strip([
    (q) => [q[0], y(q[0], q[1]) + 0.001, q[1]],
    (q) => [q[0], Math.min(y(q[0], q[1]) - 0.012, (under(...out(q, 0.015)) ?? y(q[0], q[1]) - 0.04) - 0.004), q[1]],
    (q) => [out(q, 0.014)[0], Math.min(y(q[0], q[1]) - 0.012, (under(...out(q, 0.015)) ?? y(q[0], q[1]) - 0.04) - 0.005), out(q, 0.014)[1]],
  ]);
  const m = 0.004;
  const [gx0, gx1, gz0, gz1] = [o.x0 + m, o.x1 - m, o.z0 + m, o.z1 - m];
  const glass = grid(gx0, gx1, gz0, gz1, 6, 6, 0.0025);
  // bande noire cuite sur le bord du verre : elle cache le rail
  const e = 0.035;
  const bands = [grid(gx0, gx1, gz0, gz0 + e, 6, 1, 0.0032), grid(gx0, gx1, gz1 - e, gz1, 6, 1, 0.0032), grid(gx0, gx0 + e, gz0 + e, gz1 - e, 1, 4, 0.0032), grid(gx1 - e, gx1, gz0 + e, gz1 - e, 1, 4, 0.0032)];
  const band = join(bands);
  let back = o.x0;
  while (back > o.x0 - 0.9 * (o.x1 - o.x0) && roof(back - 0.03, 0) !== null && roof(back - 0.03, o.z0 + 0.04) !== null) back -= 0.02;
  const travel = Math.max(0, o.x0 - back);
  const lift = Array.from({ length: 9 }, (_, i) => {
    const s = (travel * i) / 8;
    let need = i ? 0.016 : 0;
    for (const x of [gx0, (gx0 + gx1) / 2, gx1]) for (const z of [gz0, 0, gz1]) need = Math.max(need, i ? (roof(x - s, z) ?? -Infinity) - y(x, z) + 0.016 : 0);
    return Math.min(need, 0.09);
  });
  return { seal, wall, glass, band, travel, lift };
}

function join(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const g of list) {
    const base = pos.length / 3;
    pos.push(...(g.getAttribute('position').array as Float32Array));
    nor.push(...(g.getAttribute('normal').array as Float32Array));
    uv.push(...(g.getAttribute('uv').array as Float32Array));
    for (const i of g.index!.array) index.push(base + i);
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(index);
  return out;
}

/** Panneau en place : il se soulève, puis recule au-dessus du toit. */
export class Sunroof {
  /** 0 fermé, 1 grand ouvert ; `target` : où il va. */
  open = 0;
  target = 0;

  /** @param group verre et bande noire, qui bougent ensemble : un repère à eux, dont la caisse surveille les mouvements. */
  constructor(private readonly group: THREE.Object3D, private readonly travel: number, private readonly lift: readonly number[]) {}

  update(dt: number): void {
    if (this.open === this.target) return;
    // trois secondes d'un bout à l'autre, comme un vrai moteur
    this.open = this.target > this.open ? Math.min(this.target, this.open + dt / 3) : Math.max(this.target, this.open - dt / 3);
    const back = clamp((this.open - 0.14) / 0.86, 0, 1);
    const smooth = back * back * (3 - 2 * back);
    const k = smooth * (this.lift.length - 1);
    const i = Math.min(Math.floor(k), this.lift.length - 2);
    const up = Math.max(0.02 * clamp(this.open / 0.14, 0, 1), this.lift[i] + (this.lift[i + 1] - this.lift[i]) * (k - i));
    this.group.position.set(-this.travel * smooth, up, 0);
  }
}
