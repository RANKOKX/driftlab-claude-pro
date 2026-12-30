import * as THREE from 'three';
import { Kit } from './kit';

type V3 = [number, number, number];

/** Voitures de la ville : 0 berline, 1 SUV, 2 pick-up, 3 citadine, 4 fourgon. Avant vers +x, roues au sol à y = 0. */
export interface CarShape {
  /** Demi-dimensions de la boîte de collision et masse. */
  half: V3;
  mass: number;
  wheelbase: number;
  wheelR: number;
  track: number;
}
export const CARS: CarShape[] = [
  { half: [2.32, 0.68, 0.9], mass: 1420, wheelbase: 2.74, wheelR: 0.325, track: 0.79 },
  { half: [2.3, 0.84, 0.95], mass: 1780, wheelbase: 2.72, wheelR: 0.365, track: 0.83 },
  { half: [2.72, 0.86, 0.98], mass: 2050, wheelbase: 3.4, wheelR: 0.385, track: 0.86 },
  { half: [1.98, 0.72, 0.87], mass: 1130, wheelbase: 2.5, wheelR: 0.305, track: 0.76 },
  { half: [2.65, 1.18, 0.98], mass: 2200, wheelbase: 3.3, wheelR: 0.345, track: 0.85 },
];

/** Peintures de la ville : beaucoup de blanc, gris et noir, comme dans la vraie rue. */
export const PAINTS = [0xf2f2ef, 0xe4e6e8, 0x9ea4a9, 0x5c6268, 0x17191c, 0x101215, 0xb7bcc0, 0x7c1f1d, 0x1f3f6e, 0x2f4a3c, 0xc7b79a, 0xc4622a];

interface Profile {
  /** Ligne de caisse, de l'arrière vers l'avant : x, bas, dessus, demi-largeur du dessus. */
  low: [number, number, number, number][];
  /** Pavillon : x bas arrière, x haut arrière, x haut avant, x bas avant ; ceinture, toit ; demi-largeurs. */
  roof: [number, number, number, number, number, number, number, number];
  pillars: number[];
  w: number;
}
const PROFILE: Profile[] = [
  { w: 0.9, low: [[-2.32, 0.4, 0.86, 0.7], [-2.24, 0.24, 0.98, 0.76], [-1.7, 0.2, 1.0, 0.8], [-1.0, 0.18, 0.95, 0.83], [0.85, 0.18, 0.93, 0.83], [1.5, 0.19, 0.86, 0.79], [2.1, 0.22, 0.74, 0.72], [2.32, 0.36, 0.6, 0.62]], roof: [-1.75, -1.0, 0.28, 1.08, 0.94, 1.42, 0.8, 0.6], pillars: [-0.32] },
  { w: 0.94, low: [[-2.28, 0.46, 1.05, 0.76], [-2.2, 0.3, 1.1, 0.8], [-1.6, 0.26, 1.1, 0.86], [0.8, 0.26, 1.08, 0.87], [1.5, 0.28, 1.04, 0.84], [2.08, 0.32, 0.93, 0.77], [2.28, 0.48, 0.74, 0.68]], roof: [-2.12, -1.72, 0.18, 0.98, 1.08, 1.7, 0.85, 0.68], pillars: [-1.15, -0.28] },
  { w: 0.97, low: [[-2.7, 0.5, 1.08, 0.88], [-2.6, 0.34, 1.1, 0.9], [-0.95, 0.32, 1.1, 0.9], [-0.9, 0.32, 1.1, 0.9], [1.2, 0.32, 1.1, 0.89], [1.8, 0.34, 1.07, 0.86], [2.5, 0.38, 0.99, 0.8], [2.7, 0.52, 0.8, 0.72]], roof: [-0.92, -0.72, 0.62, 1.3, 1.1, 1.76, 0.88, 0.71], pillars: [0.02] },
  { w: 0.86, low: [[-1.96, 0.42, 0.92, 0.7], [-1.9, 0.26, 0.98, 0.75], [-1.4, 0.2, 0.99, 0.8], [0.7, 0.19, 0.95, 0.81], [1.35, 0.2, 0.88, 0.77], [1.8, 0.24, 0.77, 0.7], [1.97, 0.38, 0.62, 0.6]], roof: [-1.86, -1.42, 0.18, 0.98, 0.95, 1.48, 0.78, 0.6], pillars: [-0.92, -0.12] },
  { w: 0.98, low: [[-2.62, 0.46, 1.15, 0.94], [-2.58, 0.3, 1.2, 0.95], [1.2, 0.28, 1.2, 0.95], [1.75, 0.28, 1.14, 0.92], [2.4, 0.32, 0.98, 0.84], [2.62, 0.48, 0.78, 0.74]], roof: [-2.6, -2.56, 0.95, 1.72, 1.18, 2.34, 0.94, 0.86], pillars: [] },
];

/** Version lointaine : une centaine de triangles, mêmes proportions. */
export function farCar(type: number): THREE.BufferGeometry {
  const { low, roof, w } = PROFILE[type];
  const S = CARS[type];
  const k = new Kit();
  const n = low.length;
  const st = [low[0], low[2], low[n - 3], low[n - 1]].map(([x, y0, y1, wt], i) => ({ x, y0, y1, wt, w: i === 0 || i === 3 ? w * 0.86 : w }));
  const flip = (v: V3): V3 => [v[0], v[1], -v[2]];
  const side = (a: V3, b: V3, c: V3, d: V3): void => {
    k.quad(a, b, c, d);
    k.quad(flip(b), flip(a), flip(d), flip(c));
  };
  k.mt(0xffffff, 0.3, 1);
  for (let i = 0; i < 3; i++) {
    const [a, b] = [st[i], st[i + 1]];
    const h = (s: (typeof st)[0]): number => s.y1 - 0.1;
    side([a.x, a.y0, a.w], [b.x, b.y0, b.w], [b.x, h(b), b.w], [a.x, h(a), a.w]);
    side([a.x, h(a), a.w], [b.x, h(b), b.w], [b.x, b.y1 + 0.02, b.wt * 0.8], [a.x, a.y1 + 0.02, a.wt * 0.8]);
    k.quad([a.x, a.y1 + 0.02, a.wt * 0.8], [b.x, b.y1 + 0.02, b.wt * 0.8], [b.x, b.y1 + 0.02, -b.wt * 0.8], [a.x, a.y1 + 0.02, -a.wt * 0.8]);
  }
  const [r, f] = [st[0], st[3]];
  k.quad([f.x, f.y0, f.w], [f.x, f.y0, -f.w], [f.x, f.y1, -f.wt * 0.8], [f.x, f.y1, f.wt * 0.8]);
  k.quad([r.x, r.y0, -r.w], [r.x, r.y0, r.w], [r.x, r.y1, r.wt * 0.8], [r.x, r.y1, -r.wt * 0.8]);
  const [xb0, xt0, xt1, xb1, yb, yt, zb, zt] = roof;
  k.quad([xt0, yt, zt], [xt1, yt, zt], [xt1, yt, -zt], [xt0, yt, -zt]);
  if (type !== 4) k.mt(0x0c1114, 0.1);
  side([xb0, yb, zb], [xb1, yb, zb], [xt1, yt, zt], [xt0, yt, zt]);
  k.quad([xb0, yb, -zb], [xb0, yb, zb], [xt0, yt, zt], [xt0, yt, -zt]);
  k.mt(0x0c1114, 0.1).quad([xb1, yb, zb], [xb1, yb, -zb], [xt1, yt, -zt], [xt1, yt, zt]);
  k.mt(0x101112, 0.9);
  for (const x of [-S.wheelbase / 2, S.wheelbase / 2]) for (const s of [-1, 1]) k.move(x, S.wheelR, s * (w + 0.004), 0, s > 0 ? 0 : Math.PI).add(new THREE.CircleGeometry(S.wheelR, 7));
  k.move();
  for (const s of [-1, 1]) {
    k.mt(0x8d1512, 0.4).quad([r.x - 0.01, r.y1 - 0.24, s * 0.62 - 0.14], [r.x - 0.01, r.y1 - 0.24, s * 0.62 + 0.14], [r.x - 0.01, r.y1 - 0.08, s * 0.62 + 0.14], [r.x - 0.01, r.y1 - 0.08, s * 0.62 - 0.14]);
    k.mt(0xeef2f6, 0.3).quad([f.x + 0.01, f.y1 - 0.18, s * 0.6 + 0.15], [f.x + 0.01, f.y1 - 0.18, s * 0.6 - 0.15], [f.x + 0.01, f.y1 - 0.05, s * 0.6 - 0.15], [f.x + 0.01, f.y1 - 0.05, s * 0.6 + 0.15]);
  }
  return k.build();
}

/** Construit une voiture. `wheels` : roues comprises (voitures garées) ; en circulation, elles tournent à part. */
export function carGeometry(type: number, wheels: boolean): THREE.BufferGeometry {

  const { low, roof, pillars, w } = PROFILE[type];
  const S = CARS[type];
  const k = new Kit();
  const PAINT = (): Kit => k.mt(0xffffff, 0.28, 1);
  // ------------------------------------------------------------------ caisse : sections successives, galbées
  // points d'une section, du bas de caisse au milieu du capot : [z, y] et normale
  const section = (i: number): { p: V3; n: V3 }[] => {
    const [x, y0, y1, wt] = low[i];
    const nose = i === 0 || i === low.length - 1;
    const ww = nose ? w * 0.86 : i === 1 || i === low.length - 2 ? w * 0.96 : w;
    const ym = y0 + (y1 - y0) * 0.52;
    const sl = i < 2 ? -0.35 : i > low.length - 3 ? 0.35 : 0;
    return [
      { p: [x, y0, ww * 0.93], n: [sl, -0.35, 0.94] },
      { p: [x, y0 + 0.13, ww], n: [sl, 0, 1] },
      { p: [x, ym, ww], n: [sl, 0.12, 0.99] },
      { p: [x, y1 - 0.1, ww * 0.975], n: [sl, 0.3, 0.95] },
      { p: [x, y1, wt], n: [sl, 0.86, 0.5] },
      { p: [x, y1 + 0.025, wt * 0.55], n: [sl, 1, 0.1] },
      { p: [x, y1 + 0.032, 0], n: [sl, 1, 0] },
    ];
  };
  const flip = (v: V3): V3 => [v[0], v[1], -v[2]];
  PAINT();
  const secs = low.map((_, i) => section(i));
  for (let i = 0; i < secs.length - 1; i++)
    for (let q = 0; q < 6; q++) {
      const [a, b, c, d] = [secs[i][q], secs[i + 1][q], secs[i + 1][q + 1], secs[i][q + 1]];
      if (q === 0) k.mt(0x1c1e20, 0.75);
      else PAINT();
      k.smooth(a.p, b.p, c.p, d.p, a.n, b.n, c.n, d.n);
      k.smooth(flip(b.p), flip(a.p), flip(d.p), flip(c.p), flip(b.n), flip(a.n), flip(d.n), flip(c.n));
    }
  // faces avant et arrière
  const cap = (s: { p: V3 }[], dir: number): void => {
    for (let q = 0; q < 4; q++) {
      const a = s[q].p;
      const b = s[q + 1].p;
      PAINT();
      if (dir > 0) k.quad(a, flip(a), flip(b), b);
      else k.quad(flip(a), a, b, flip(b));
    }
    const a = s[4].p;
    PAINT();
    if (dir > 0) k.quad(a, flip(a), [a[0], s[6].p[1], 0], [a[0], s[6].p[1], 0]);
    else k.quad(flip(a), a, [a[0], s[6].p[1], 0], [a[0], s[6].p[1], 0]);
  };
  const front = secs[secs.length - 1];
  const rear = secs[0];
  cap(front, 1);
  cap(rear, -1);
  k.mt(0x141516, 0.9).box(2 * Math.abs(low[1][0]) - 0.3, 0.06, 2 * w * 0.88, 0, low[2][1] - 0.01, 0);

  // ------------------------------------------------------------------ pavillon vitré
  const [xb0, xt0, xt1, xb1, yb, yt, zb, zt] = roof;
  const van = type === 4;
  const G = (): Kit => k.mt(0x0c1114, 0.06);
  const solidUntil = van ? 0.35 : -9; // fourgon : tôle pleine derrière les sièges
  const P = (x: number, t: number): V3 => {
    // point de la vitre latérale : t = 0 ceinture, 1 toit
    const y = yb + (yt - yb) * t;
    return [x, y, zb + (zt - zb) * t];
  };
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  // côtés : bandes entre montants
  const cuts = [0, 1];
  const xa = (t: number): number => lerp(xb0, xt0, t);
  const xz = (t: number): number => lerp(xb1, xt1, t);
  const side = (mat: () => Kit, x00: number, x10: number, x11: number, x01: number, out: number, t0 = 0, t1 = 1): void => {
    mat();
    const a = P(x00, t0);
    const b = P(x10, t0);
    const c = P(x11, t1);
    const d = P(x01, t1);
    for (const v of [a, b, c, d]) v[2] += out;
    k.quad(a, b, c, d);
    k.quad(flip(b), flip(a), flip(d), flip(c));
  };
  void cuts;
  if (van) {
    side(PAINT, xa(0), solidUntil, solidUntil, xa(1), 0);
    side(G, solidUntil, xz(0), xz(1), solidUntil, 0);
    side(PAINT, solidUntil - 0.04, solidUntil + 0.05, solidUntil + 0.05, solidUntil - 0.04, 0.004);
  } else side(G, xa(0), xz(0), xz(1), xa(1), 0);
  // montants avant et arrière, montants centraux, bandeau de toit
  const e = 0.075;
  side(PAINT, xz(0) - e * 1.5, xz(0), xz(1), xz(1) - e * 1.4, 0.004);
  side(PAINT, xa(0), xa(0) + (type === 0 ? 0.32 : 0.16), xa(1) + 0.12, xa(1), 0.004);
  for (const x of pillars) side(() => k.mt(0x15181a, 0.4), x - 0.04, x + 0.05, x + 0.02, x - 0.05, 0.005);
  side(PAINT, lerp(xa(0), xa(1), 0.9), lerp(xz(0), xz(1), 0.9), xz(1), xa(1), 0.006, 0.9, 1);
  // pare-brise et lunette
  const wsB: V3 = [xb1, yb, zb];
  const wsT: V3 = [xt1, yt, zt];
  const rwB: V3 = [xb0, yb, zb];
  const rwT: V3 = [xt0, yt, zt];
  G().quad(wsB, flip(wsB), flip(wsT), wsT);
  (van ? PAINT() : G()).quad(flip(rwB), rwB, rwT, flip(rwT));
  // toit légèrement bombé
  PAINT();
  const ym = yt + 0.035;
  const xm = (xt0 + xt1) / 2;
  const R = (x: number, z: number, y: number, nx: number, nz: number): { p: V3; n: V3 } => ({ p: [x, y, z], n: [nx, 1, nz] });
  const g = [R(xt0, zt, yt, -0.25, 0.35), R(xt1, zt, yt, 0.25, 0.35), R(xt1, 0, ym - 0.012, 0.2, 0), R(xt0, 0, ym - 0.012, -0.2, 0), R(xm, 0, ym, 0, 0), R(xm, zt, yt + 0.008, 0, 0.35)];
  for (const s of [1, -1]) {
    const f = (q: { p: V3; n: V3 }): [V3, V3] => (s > 0 ? [q.p, q.n] : [flip(q.p), flip(q.n)]);
    const patch = (a: number, b: number, c: number, d: number): void => {
      const [A, B, C, D] = [f(g[a]), f(g[b]), f(g[c]), f(g[d])];
      if (s > 0) k.smooth(A[0], B[0], C[0], D[0], A[1], B[1], C[1], D[1]);
      else k.smooth(B[0], A[0], D[0], C[0], B[1], A[1], D[1], C[1]);
    };
    patch(0, 5, 4, 3);
    patch(5, 1, 2, 4);
  }
  // ------------------------------------------------------------------ benne du pick-up
  if (type === 2) {
    k.mt(0x1b1d1f, 0.85);
    const [x0, x1] = [-2.52, -1.02];
    k.quad([x0, 1.135, 0.72], [x1, 1.135, 0.72], [x1, 1.135, -0.72], [x0, 1.135, -0.72]);
    k.mt(0xffffff, 0.3, 1);
    for (const s of [-1, 1]) k.box(1.7, 0.09, 0.12, -1.78, 1.13, s * 0.82);
    k.box(0.1, 0.09, 1.6, -2.62, 1.13, 0);
  }
  // ------------------------------------------------------------------ roues et passages de roue
  for (const x of [-S.wheelbase / 2, S.wheelbase / 2])
    for (const s of [-1, 1]) {
      k.move(x, S.wheelR, 0, s > 0 ? Math.PI / 2 : -Math.PI / 2);
      k.mt(0x0b0c0d, 0.95).cyl(S.wheelR + 0.075, S.wheelR + 0.075, 0.006, 18, 0, w - 0.001, 0);
      if (wheels) wheelAt(k, S, w - 0.012);
      k.move();
    }
  // ------------------------------------------------------------------ détails
  const yh = low[low.length - 2][2];
  const xf = low[low.length - 1][0];
  const xr = low[0][0];
  const wf = w * 0.86;
  for (const s of [-1, 1]) {
    // projecteurs et feux arrière, posés sur l'angle
    k.mt(0xf4f7ff, 0.12, 0, 1).box(0.2, 0.13, 0.36, xf - 0.07, yh - 0.12, s * (wf - 0.23));
    k.mt(0x7d0d0b, 0.2, 0, 3).box(0.14, type === 1 || type === 4 ? 0.34 : 0.15, 0.32, xr + 0.05, low[1][2] - (type === 1 || type === 4 ? 0.27 : 0.16), s * (wf - 0.18));
    k.mt(0xd6402a, 0.2, 0, 2).box(0.02, 0.06, 0.2, xr - 0.022, low[1][2] - 0.16, s * (wf - 0.24));
    // rétroviseurs, poignées, joints de portes
    k.mt(0xffffff, 0.3, 1).box(0.16, 0.12, 0.2, xb1 - 0.28, yb + 0.1, s * (zb + 0.13));
    k.mt(0x131517, 0.6);
    const doors = van ? [0.42, 1.35] : type === 2 ? [-0.82, 0.05, 0.98] : [-1.12 * (S.half[0] / 2.32), -0.28, 0.72];
    for (const x of doors) k.box(0.012, yb - low[3][1] - 0.24, 0.006, x, (yb + low[3][1]) / 2 + 0.04, s * (w + 0.001));
    for (const x of doors.slice(0, -1)) k.box(0.15, 0.025, 0.02, x + 0.14, yb - 0.17, s * (w * 0.988));
  }
  k.mt(0x131517, 0.5).box(0.05, 0.17, 1.02, xf - 0.012, yh - 0.27, 0).box(0.06, 0.13, 1.5, xf - 0.02, low[low.length - 1][1] + 0.05, 0).box(0.06, 0.15, 1.5, xr + 0.02, low[0][1] + 0.05, 0);
  k.mt(0xf0efe6, 0.5).box(0.015, 0.1, 0.5, xr - 0.004, low[0][1] + 0.24, 0).box(0.015, 0.1, 0.5, xf + 0.012, low[low.length - 1][1] + 0.08, 0);
  // essuie-glaces, antenne
  k.mt(0x111, 0.7);
  if (van) for (const s of [-1, 1]) k.mt(0x131517, 0.6).box(3.1, 0.03, 0.02, -1.1, 1.62, s * 0.925);
  return k.build();
}

/** Flanc du pneu, rebord, creux, rayons et moyeu d'une roue vue de l'extérieur (axe Y, face à la hauteur y, creux de profondeur d). */
function wheelFace(k: Kit, r: number, y: number, d: number): void {
  const flat = (g: THREE.BufferGeometry, at: number): Kit => k.add(g.rotateX(-Math.PI / 2).translate(0, at, 0));
  k.mt(0x1b1c1e, 0.92);
  flat(new THREE.RingGeometry(0.69 * r, r, 20), y);
  k.mt(0x0c0d0e, 0.9);
  flat(new THREE.CircleGeometry(0.7 * r, 20), y - d);
  k.mt(0xb4b9be, 0.32);
  flat(new THREE.RingGeometry(0.62 * r, 0.7 * r, 20), y + 0.12 * d);
  for (let q = 0; q < 5; q++) k.add(new THREE.BoxGeometry(0.56 * r, 0.7 * d, 0.15 * r).translate(0.36 * r, y - 0.35 * d, 0).rotateY((q / 5) * Math.PI * 2));
  k.cyl(0.17 * r, 0.14 * r, 0.8 * d, 9, 0, y - 0.7 * d, 0);
}

function wheelAt(k: Kit, S: CarShape, y: number): void {
  k.mt(0x121314, 0.95).cyl(S.wheelR, S.wheelR, 0.042, 20, 0, y, 0, true);
  wheelFace(k, S.wheelR, y + 0.042, 0.027);
}

/** Épaisseur d'une roue de circulation (m) : la face extérieure est à la moitié. */
export const TYRE_W = 0.21;

/** Roue seule (axe Z, rayon 1, largeur 1, face extérieure vers +Z), pour les voitures qui roulent. */
export function trafficWheel(): THREE.BufferGeometry {
  const k = new Kit();
  k.move(0, 0, 0, Math.PI / 2);
  k.mt(0x121314, 0.95).cyl(1, 1, 1, 20, 0, -0.5, 0, true).add(new THREE.CircleGeometry(1, 20).rotateX(Math.PI / 2).translate(0, -0.5, 0));
  wheelFace(k, 1, 0.5, 0.13);
  return k.build();
}
