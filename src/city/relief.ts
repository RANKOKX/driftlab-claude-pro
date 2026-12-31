import { CURB, EW, HILLS_Z, NS, RIVER, WALK, clamp01, fbm, lerp, noise2, smooth } from './site';
import { bent } from './warp';

/**
 * Relief sous la ville. L'altitude est fixée à chaque carrefour ; entre deux carrefours la rue monte ou descend en pente régulière, avec des
 * raccords arrondis. Une rue et ses trottoirs restent de niveau en travers, un carrefour est plat : on peut donc décoller en haut d'une côte.
 * Tout est rangé sur des quadrillages dont les lignes sont serrées dans les raccords et rares ailleurs : le dessin et la physique découpent
 * leurs surfaces le long de ces mêmes lignes, si bien qu'ils ont exactement le même sol.
 */

/** Altitude (m) des carrefours : une ligne par rue est-ouest, du boulevard vers les collines ; colonnes d'ouest en est. */
const NODES: number[][] = [
  /* Boulevard   */ [0, 2.5, 5, 5, 1.5, 1.5, 4.5, 4.5, 2, 0, 0, 2, 0],
  /* 2e Rue      */ [0, 4, 7.5, 6, 1.5, 1.5, 4.5, 4.5, 3, 0, 0, 4, 0],
  /* Av. Drift   */ [0, 8, 17, 18, 14, 13, 13, 11, 5, 0, 0, 6.5, 0],
  /* 4e Rue      */ [0, 7, 16, 24.5, 26.5, 25.5, 19, 14, 5.5, 0, 0, 7, 0],
  /* Av. Jetée   */ [0, 6.5, 11, 20, 30, 31, 21, 12, 5, 0, 0, 5.5, 0],
  /* 6e Rue      */ [0, 9, 12, 14, 20, 23, 17, 9, 4.5, 0, 0, 8, 0],
  /* Av. Parc    */ [0, 7.5, 17, 18, 15, 16, 20, 15, 6.5, 0, 0, 10.5, 0],
  /* 8e Rue      */ [0, 10, 21, 24, 19, 17, 25, 20, 9, 0, 0, 9, 0],
  /* Ch. Collines */ [0, 11, 20, 27, 29, 25, 27, 21, 11, 0, 0, 11, 0],
];

/**
 * Banlieues : rues au pas régulier (premier axe, dernier axe, pas). À l'est, elles prolongent les rues de la ville ; toutes suivent ensuite la
 * courbure du plan (`warp.ts`).
 */
export const SUBURB = {
  est: { x0: 1010, x1: 2290, z0: -1180, z1: -300, dx: 128, dz: 110 },
  sud: { x0: -250, x1: 1158, z0: 236, z1: 880, dx: 128, dz: 92 },
};

/**
 * Limites des nappes de relief quadrillées. Entre −236 et 232 (port, autoroute, aire d'essai, friches), la plaine est plate. Au-delà commence la
 * campagne (`country.ts`), dessinée par tuiles : à l'est de `ce`, au sud de `cs`, à l'ouest de `cw`.
 */
export const LAND = { x0: -575, xq: -600, xc: 980, xe: 2420, zn: HILLS_Z, z0: -236, z1: 232, zs: 1000, ce: 2330, cp: 1250, cx: 1200, cs: 960, cw: -300, czw: 345 };
/** Les collines absorbent l'altitude du bord nord de la ville sur cette distance (m). */
export const RISE_END = 480;

/** Un palier de niveau autour d'un axe (rue et ses trottoirs), ou un simple bord (demi-largeur nulle). */
interface Step {
  at: number;
  half: number;
}

/** Longueur (m) des raccords arrondis au pied et en haut d'une côte. */
const EASE = 15;
/** Montée de 0 à 1 : pente constante au milieu, raccords paraboliques sur la part `q` de chaque bout. */
function rise(t: number, q: number): number {
  const top = 1 / (1 - q);
  return t < q ? (top * t * t) / (2 * q) : t > 1 - q ? 1 - (top * (1 - t) ** 2) / (2 * q) : top * (t - q / 2);
}

/** Un axe du quadrillage : ses paliers, et les lignes où l'on coupe. */
class Axis {
  readonly lines: number[] = [];
  constructor(readonly steps: Step[], fine: number, wide: number, extra: number[] = []) {
    for (let k = 0; k < steps.length; k++) {
      const s = steps[k];
      this.lines.push(s.at - s.half, s.at + s.half);
      const n = steps[k + 1];
      if (!n) break;
      const a = s.at + s.half;
      const b = n.at - n.half;
      const e = Math.min(EASE, 0.3 * (b - a));
      const m = Math.max(1, Math.ceil((b - a - 2 * e) / wide));
      for (let i = 1; i <= fine; i++) this.lines.push(a + (e * i) / fine);
      for (let i = 1; i <= m; i++) this.lines.push(a + e + ((b - a - 2 * e) * i) / m);
      for (let i = 1; i < fine; i++) this.lines.push(b - e + (e * i) / fine);
    }
    this.lines.push(...extra);
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    const all = [...new Set(this.lines.map(r))].sort((p, q) => p - q);
    this.lines.length = 0;
    this.lines.push(...all);
  }
  /** Palier précédent, et avancement (0 à 1) vers le suivant. */
  where(v: number): [number, number] {
    const s = this.steps;
    let k = 0;
    while (k < s.length - 2 && v > s[k + 1].at) k++;
    const a = s[k].at + s[k].half;
    const b = s[k + 1].at - s[k + 1].half;
    return [k, rise(clamp01((v - a) / (b - a)), Math.min(EASE, 0.3 * (b - a)) / (b - a))];
  }
}

/** Altitude interpolée entre les quatre carrefours voisins. */
function between(ax: Axis, az: Axis, h: (i: number, j: number) => number, x: number, z: number): number {
  const [i, u] = ax.where(x);
  const [j, v] = az.where(z);
  return lerp(lerp(h(i, j), h(i + 1, j), u), lerp(h(i, j + 1), h(i + 1, j + 1), u), v);
}

const edge = (at: number): Step => ({ at, half: 0 });
const band = (w: number): number => w / 2 + WALK + 1.5;

// ---------------------------------------------------------------------------------------------------- ville
const cityX = new Axis([edge(LAND.x0), ...NS.map((s) => ({ at: s.at, half: band(s.w) })), edge(LAND.xc)], 4, 12, [RIVER.x - RIVER.top, RIVER.x + RIVER.top]);
const cityZ = new Axis([edge(LAND.zn), ...[...EW].reverse().map((s) => ({ at: s.at, half: band(s.w) })), edge(LAND.z0)], 4, 12);
const cityNode = (i: number, j: number): number => {
  if (i === 0 || i === NS.length + 1 || j === EW.length + 1) return 0;
  return NODES[Math.min(EW.length - 1, EW.length - j)][i - 1]; // j = 0 : bord nord, à la hauteur de la dernière rue
};

// ---------------------------------------------------------------------------------------------------- banlieues
const rows = (a: number, b: number, step: number, half: number): Step[] => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => ({ at: a + i * step, half }));
const { est, sud } = SUBURB;
const eastX = new Axis([edge(LAND.xc), ...rows(est.x0, est.x1, est.dx, 6), edge(LAND.xe)], 3, 14, [LAND.ce]);
const eastZ = new Axis([edge(LAND.zn), ...rows(est.z0, est.z1, est.dz, 6), edge(LAND.z0)], 3, 14);
const southX = new Axis([edge(LAND.xq), ...rows(sud.x0, sud.x1, sud.dx, 6), edge(1420), edge(1720), edge(2050), edge(LAND.xe)], 3, 14, [LAND.cw, LAND.cx]);
const southZ = new Axis([edge(LAND.z1 - 6), ...rows(sud.z0, sud.z1, sud.dz, 6), edge(LAND.zs)], 3, 14, [LAND.z1, LAND.czw, LAND.cs]);
const eastNode = (i: number, j: number): number => {
  const x = eastX.steps[i].at;
  const z = eastZ.steps[Math.max(1, j)].at;
  return 36 * noise2(x / 340 + 3.3, z / 340 + 8.1) * smooth(985, 1330, x) * smooth(LAND.xe, 2100, x) * smooth(-262, -470, z);
};
const southNode = (i: number, j: number): number => {
  const x = southX.steps[i].at;
  const z = southZ.steps[j].at;
  return 38 * noise2(x / 360 + 11.7, z / 360 + 2.4) * smooth(240, 560, z) * smooth(LAND.xq, -230, x) * smooth(LAND.xe, 1700, x);
};

/** Montagnes à l'est et au sud, qui ferment l'horizon. */
function mount(x: number, z: number): number {
  const d = Math.max(x - LAND.xe, z - LAND.zs, 0);
  if (d <= 0) return 0;
  const ridge = 1 - Math.abs(2 * fbm(x / 1150 + 5.2, z / 1150 + 1.7) - 1);
  const h = 24 + 330 * ridge * ridge * smooth(200, 2300, d) + 95 * fbm(x / 420, z / 420 + 17);
  return h * smooth(0, 800, d) * (x < 400 ? smooth(LAND.xq, 400, x) : 1);
}

/** Altitude exacte, avant mise sur le quadrillage. */
export function exact(x: number, z: number): number {
  const out = 1 - smooth(0, 520, x - LAND.xe);
  const down = 1 - smooth(0, 520, z - LAND.zs);
  if (z <= LAND.z0) {
    if (x <= LAND.xc) return between(cityX, cityZ, cityNode, x, z);
    return between(eastX, eastZ, eastNode, Math.min(x, LAND.xe), z) * out + mount(x, z);
  }
  if (z < LAND.z1) return mount(x, z);
  return between(southX, southZ, southNode, Math.min(x, LAND.xe), Math.min(z, LAND.zs)) * down * out + mount(x, z);
}

/** Nappe de relief : quadrillage à pas variable, altitude aux nœuds, surface réglée entre eux. */
export class Land {
  readonly h: Float32Array;
  private readonly ix: Uint16Array;
  private readonly iz: Uint16Array;
  constructor(readonly X: readonly number[], readonly Z: readonly number[]) {
    this.h = new Float32Array(X.length * Z.length);
    for (let j = 0; j < Z.length; j++) for (let i = 0; i < X.length; i++) this.h[j * X.length + i] = Math.round(exact(X[i], Z[j]) * 1e4) / 1e4;
    this.ix = Land.index(X);
    this.iz = Land.index(Z);
  }
  /** Pour chaque tranche de 4 m, la dernière ligne qui la précède. */
  private static index(L: readonly number[]): Uint16Array {
    const n = Math.ceil((L[L.length - 1] - L[0]) / 4) + 1;
    const out = new Uint16Array(n);
    for (let q = 0, k = 0; q < n; q++) {
      while (k < L.length - 2 && L[k + 1] <= L[0] + 4 * q) k++;
      out[q] = k;
    }
    return out;
  }
  has(x: number, z: number): boolean {
    return x >= this.X[0] && x <= this.X[this.X.length - 1] && z >= this.Z[0] && z <= this.Z[this.Z.length - 1];
  }
  at(x: number, z: number): number {
    const { X, Z, h } = this;
    let i = this.ix[Math.min(this.ix.length - 1, Math.max(0, Math.floor((x - X[0]) / 4)))];
    while (i < X.length - 2 && X[i + 1] < x) i++;
    let j = this.iz[Math.min(this.iz.length - 1, Math.max(0, Math.floor((z - Z[0]) / 4)))];
    while (j < Z.length - 2 && Z[j + 1] < z) j++;
    const u = clamp01((x - X[i]) / (X[i + 1] - X[i]));
    const v = clamp01((z - Z[j]) / (Z[j + 1] - Z[j]));
    const k = j * X.length + i;
    const n = k + X.length;
    return (h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[n] * (1 - u) + h[n + 1] * u) * v;
  }
}

export const CITY = new Land(cityX.lines, cityZ.lines);
export const EAST = new Land(eastX.lines, eastZ.lines);
export const SOUTH_LAND = new Land(southX.lines.filter((x) => x >= LAND.xq), southZ.lines.filter((z) => z >= LAND.z1));

function landAt(x: number, z: number): Land | null {
  if (z <= LAND.z0) return z < LAND.zn || x < LAND.x0 || x > LAND.xe ? null : x <= LAND.xc ? CITY : EAST;
  return z < LAND.z1 || x < LAND.xq || x > LAND.xe || z > LAND.zs ? null : SOUTH_LAND;
}

/** Altitude du terrain sous la ville et ses banlieues (0 dans la plaine du port ; les collines du nord ont leur propre relief). */
export function lift(x: number, z: number): number {
  const L = landAt(x, z);
  if (L) return L.at(x, z);
  return x > LAND.xe || z > LAND.zs ? exact(x, Math.max(z, LAND.zn)) : 0;
}

/** Ce que le bord nord de la ville ajoute aux premières pentes des collines. */
export function hillLift(x: number, z: number): number {
  const d = HILLS_Z - z;
  return d >= RISE_END || x <= LAND.x0 ? 0 : lift(x, HILLS_Z) * (1 - smooth(0, RISE_END, d));
}

/** Pente (m par m) vers +x et vers +z. */
export function slopeAt(x: number, z: number, e = 1): [number, number] {
  // au bord des collines, on ne regarde que du côté de la ville : au-delà, le relief a sa propre formule
  const n = z >= LAND.zn && x > LAND.x0 ? Math.max(z - e, LAND.zn) : z - e;
  return [(lift(x + e, z) - lift(x - e, z)) / (2 * e), (lift(x, z + e) - lift(x, n)) / (z + e - n)];
}

/** Plus basse et plus haute altitude sous une emprise. */
export function liftRange(x0: number, x1: number, z0: number, z1: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = 0; j <= 4; j++)
    for (let i = 0; i <= 4; i++) {
      const y = lift(lerp(x0, x1, i / 4), lerp(z0, z1, j / 4));
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
  return [lo, hi];
}

const inside = (L: readonly number[], a: number, b: number): number[] => [a, ...L.filter((v) => v > a + 1e-3 && v < b - 1e-3), b];
/** Lignes de la plaine plate, tous les `STEP` mètres : elles ne servent qu'à suivre les courbes des rues. */
const STEP = 12;
export const even = (a: number, b: number, step = STEP): number[] => {
  const out = [a];
  for (let v = (Math.floor(a / step) + 1) * step; v < b - 1e-3; v += step) if (v > a + 1e-3) out.push(v);
  out.push(b);
  return out;
};

/**
 * Découpe un rectangle là où le sol change de pente ou de direction. Chaque morceau est donné par ses lignes en x et en z : entre deux lignes, le
 * sol est réglé. Un rectangle de niveau reste entier là où la ville ne courbe pas.
 */
export function drape(x0: number, x1: number, z0: number, z1: number, out: (xs: number[], zs: number[]) => void): void {
  const zc = inside([LAND.zn, LAND.z0, LAND.z1], z0, z1);
  for (let j = 0; j < zc.length - 1; j++) {
    const zm = (zc[j] + zc[j + 1]) / 2;
    const xc = inside(zm < LAND.z0 ? [LAND.x0, LAND.xc] : [LAND.xe], x0, x1);
    for (let i = 0; i < xc.length - 1; i++) {
      const L = landAt((xc[i] + xc[i + 1]) / 2, zm);
      let xs = [xc[i], xc[i + 1]];
      let zs = [zc[j], zc[j + 1]];
      const xm = (xs[0] + xs[1]) / 2;
      const curved = bent(xs[0], zs[0]) || bent(xs[1], zs[0]) || bent(xs[0], zs[1]) || bent(xs[1], zs[1]) || bent(xm, zm);
      if (!L && curved) [xs, zs] = [even(xs[0], xs[1]), even(zs[0], zs[1])];
      if (L) {
        const X = inside(L.X, xs[0], xs[1]);
        const Z = inside(L.Z, zs[0], zs[1]);
        let lo = Infinity;
        let hi = -Infinity;
        for (const x of X) for (const z of Z) {
          const y = L.at(x, z);
          lo = Math.min(lo, y);
          hi = Math.max(hi, y);
        }
        if (curved || hi - lo > 5e-4) [xs, zs] = [X, Z];
      }
      out(xs, zs);
    }
  }
}

/** Dessus d'un sol posé sur le relief, en maillage : pour le moteur physique. `edge` : hauteur des côtés (bordure de trottoir). */
export class DrapedMesh {
  readonly pos: number[] = [];
  readonly idx: number[] = [];
  rect(x0: number, x1: number, z0: number, z1: number, above: number, edge = 0): void {
    drape(x0, x1, z0, z1, (xs, zs) => {
      const base = this.pos.length / 3;
      for (const z of zs) for (const x of xs) this.pos.push(x, lift(x, z) + above, z);
      const n = xs.length;
      for (let j = 0; j < zs.length - 1; j++)
        for (let i = 0; i < n - 1; i++) {
          const a = base + j * n + i;
          this.idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
        }
    });
    if (!edge) return;
    const side = (ax: number, az: number, bx: number, bz: number): void => {
      const pts: [number, number][] = [];
      if (ax === bx) drape(ax - 0.01, ax + 0.01, Math.min(az, bz), Math.max(az, bz), (_x, zs) => zs.forEach((z) => pts.push([ax, z])));
      else drape(Math.min(ax, bx), Math.max(ax, bx), az - 0.01, az + 0.01, (xs) => xs.forEach((x) => pts.push([x, az])));
      for (let k = 1; k < pts.length; k++) {
        const [p, q] = [pts[k - 1], pts[k]];
        if (p[0] === q[0] && p[1] === q[1]) continue;
        const b = this.pos.length / 3;
        for (const [x, z] of [p, q]) this.pos.push(x, lift(x, z) + above, z, x, lift(x, z) + above - edge, z);
        this.idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
      }
    };
    side(x0, z0, x1, z0);
    side(x0, z1, x1, z1);
    side(x0, z0, x0, z1);
    side(x1, z0, x1, z1);
  }
}

/** Altitude d'un trottoir. */
export const walkAt = (x: number, z: number): number => lift(x, z) + CURB;
