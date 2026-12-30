import { clamp, smoothstep } from '../sim/math';

/**
 * Forme d'une carrosserie, en quelques dizaines de cotes. Repère de dessin : x vers l'avant avec x = 0 à l'essieu avant, y vers le haut avec
 * y = 0 au sol, z vers la droite. Toute la voiture est faite de boucles vues de dessus, empilées : la caisse basse du bas de caisse à
 * l'épaule, puis le capot et la malle qui rejoignent l'habitacle, puis les vitres jusqu'au toit.
 */
export interface Shape {
  wb: number; // empattement
  fo: number; // porte-à-faux avant
  ro: number; // porte-à-faux arrière
  W: number; // largeur hors tout
  H: number; // hauteur
  gc: number; // hauteur du bas de caisse
  /** Hauteurs de l'épaule : pointe avant, au-dessus de la roue avant, pied de pare-brise, montant arrière, bout de la malle. */
  sh: [number, number, number, number, number];
  hood: number; // bombé du capot au milieu (m)
  deck: number; // bombé de la malle
  /** Pare-brise : pied et haut ; toit : fin ; lunette : pied. */
  cowl: number;
  header: number;
  roofEnd: number;
  back: number;
  /** Ligne de toit : hauteur au-dessus du pare-brise, position du point haut, hauteur à la fin du toit (parts de H). */
  roof: [number, number, number];
  /** Rondeur en vue de dessus : exposant et longueur des coins avant, arrière. */
  nf: number;
  cf: number;
  nr: number;
  cr: number;
  /** Section : retrait du bas, retrait de l'épaule, rayon de l'arrondi d'épaule, hauteur relative de la largeur maximale. */
  tuck: number;
  lean: number;
  fillet: number;
  crest: number;
  /** Creux des flancs entre les deux passages de roue, ailes avant et arrière (m). */
  waist: number;
  hipF: number;
  hipR: number;
  /** Profil des faces : recul du bas et du haut, à l'avant puis à l'arrière (m). */
  face: [number, number];
  rump: [number, number];
  /** Habitacle : retrait du pied des vitres, inclinaison vers l'intérieur, bombé du toit, rétrécissement vers l'arrière. */
  ledge: number;
  tumble: number;
  crown: number;
  pinch: number;
  /** Rayon de l'ouverture de roue avant et arrière et sa forme (2 = ronde, 4 = carrée). */
  archF: number;
  archR: number;
  archN: number;
  /** Rayon des pneus prévus à l'avant et à l'arrière. */
  rF: number;
  rR: number;
  /** Arête sur le flanc : hauteur relative et profondeur (m) ; seconde arête en bas de porte. */
  line: [number, number];
  low?: [number, number];
  /** Bossage du capot : demi-largeur au pare-brise et relief (m). */
  dome?: [number, number];
}

export interface Vtx {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  /** Longueur développée depuis l'axe de la voiture à l'avant (a) ou à l'arrière (r), et niveau dans la surface (0..1). */
  a: number;
  r: number;
  v: number;
}

/** Courbe lisse et sans oscillation qui passe par les points (interpolation monotone de Fritsch et Carlson). */
export function curve(pts: readonly (readonly [number, number])[]): (x: number) => number {
  const p = [...pts].sort((a, b) => a[0] - b[0]).filter((q, i, l) => i === 0 || q[0] - l[i - 1][0] > 1e-6);
  const n = p.length;
  const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]));
  const m = p.map((_, i) => {
    if (i === 0) return d[0];
    if (i === n - 1) return d[n - 2];
    if (d[i - 1] * d[i] <= 0) return 0;
    const h0 = p[i][0] - p[i - 1][0];
    const h1 = p[i + 1][0] - p[i][0];
    return (3 * (h0 + h1)) / ((2 * h1 + h0) / d[i - 1] + (h1 + 2 * h0) / d[i]);
  });
  return (x) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (i < n - 2 && x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0];
    const t = (x - p[i][0]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const gauss = (x: number, s: number): number => Math.exp(-((x / s) ** 2));

export interface Outline {
  /** Points extrêmes, début des coins arrondis, demi-largeur le long de la voiture, exposants. */
  xf: number;
  xr: number;
  cf: number;
  cr: number;
  nf: number;
  nr: number;
  w: (x: number) => number;
}

/** Contour d'un demi-niveau, de l'axe avant à l'axe arrière, échantillonné à abscisse curviligne régulière. `push` : gonflement vers l'extérieur. */
export function outline(o: Outline, nF: number, nS: number, nR: number, push?: (x: number) => number): { x: number[]; z: number[]; a: number[] } {
  const dense = 90;
  const cap = (xe: number, xc: number, n: number, front: boolean): [number, number][] => {
    const wc = o.w(xc);
    const pts: [number, number][] = [];
    for (let i = 0; i <= dense; i++) {
      // paramètre resserré aux deux bouts : le superellipse y tourne vite
      const u = i / dense;
      const th = (Math.PI / 2) * (0.5 - 0.5 * Math.cos(Math.PI * u)) * 0.999999;
      const c = Math.pow(Math.max(Math.cos(th), 0), 2 / n);
      const s = Math.pow(Math.sin(th), 2 / n);
      const x = xc + (xe - xc) * c;
      pts.push([x, s * lerp(wc, o.w(x), smoothstep(0.55, 1, s))]);
    }
    return front ? pts : pts.reverse();
  };
  const spread = (pts: [number, number][], n: number, last: boolean): [number, number][] => {
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = len[len.length - 1];
    const out: [number, number][] = [];
    let k = 0;
    for (let i = 0; i < n + (last ? 1 : 0); i++) {
      const s = (L * i) / n;
      while (k < len.length - 2 && len[k + 1] < s) k++;
      const t = clamp((s - len[k]) / Math.max(len[k + 1] - len[k], 1e-9), 0, 1);
      out.push([lerp(pts[k][0], pts[k + 1][0], t), lerp(pts[k][1], pts[k + 1][1], t)]);
    }
    return out;
  };
  const xcf = o.xf - o.cf;
  const xcr = o.xr + o.cr;
  const side: [number, number][] = [];
  for (let i = 0; i <= 120; i++) {
    const x = lerp(xcf, xcr, i / 120);
    side.push([x, o.w(x)]);
  }
  const all = [...spread(cap(o.xf, xcf, o.nf, true), nF, false), ...spread(side, nS, false), ...spread(cap(o.xr, xcr, o.nr, false), nR, true)];
  const x = all.map((p) => p[0]);
  const z = all.map((p) => p[1]);
  z[0] = 0;
  z[z.length - 1] = 0;
  if (push) {
    const X = [...x];
    const Z = [...z];
    for (let i = 1; i < x.length - 1; i++) {
      const dx = X[i + 1] - X[i - 1];
      const dz = Z[i + 1] - Z[i - 1];
      const l = Math.hypot(dx, dz) || 1;
      const d = push(X[i]);
      x[i] += (dz / l) * d;
      z[i] += (-dx / l) * d;
    }
    x[0] += push(X[0]);
    x[x.length - 1] -= push(X[x.length - 1]);
  }
  const a = [0];
  for (let i = 1; i < x.length; i++) a.push(a[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]));
  return { x, z, a };
}

/** Grille de points : `rows` niveaux de `cols` points. */
export interface Grid {
  rows: number;
  cols: number;
  p: Vtx[];
}

const NF = 36;
const NS = 54;
const NR = 34;

/** Toutes les surfaces d'une carrosserie et les fonctions qui donnent sa hauteur ou sa largeur en un point. */
export class BodySurface {
  readonly lower: Grid;
  readonly top: Grid;
  readonly glass: Grid;
  readonly roof: Grid;
  /** Hauteur de l'épaule, du milieu du capot ou de la malle, de l'arête du toit et du milieu du toit. */
  readonly shoulder: (x: number) => number;
  readonly spine: (x: number) => number;
  readonly roofY: (x: number) => number;
  readonly half: number;
  private readonly inset: (h: number) => number;
  private readonly nose: (h: number) => number;
  private readonly tail: (h: number) => number;
  readonly xf: number;
  readonly xr: number;

  readonly s: Shape;
  constructor(given: Shape) {
    // l'aile passe toujours au-dessus de l'ouverture de roue : sur une voiture très basse elle forme une bosse, comme en vrai
    const s = (this.s = { ...given, sh: [...given.sh] as Shape['sh'] });
    s.sh[1] = Math.max(s.sh[1], s.rF - 0.02 + s.archF + 0.05);
    const { wb, fo, ro } = s;
    this.xf = fo;
    this.xr = -wb - ro;
    this.half = s.W / 2;
    const [y0, y1, y2, y3, y4] = s.sh;
    this.shoulder = curve([
      [this.xr, y4],
      [Math.min(s.back + 0.02, -wb - 0.1 * ro), Math.max(lerp(y4, y3, 0.55), s.rR - 0.02 + s.archR + 0.05)],
      [Math.min(s.roofEnd, s.back + 0.25), y3],
      [s.cowl - 0.1, y2],
      [lerp(0, s.cowl, 0.35), lerp(y1, y2, 0.45)],
      [0.05, y1],
      [fo * 0.62, lerp(y0, y1, 0.62)],
      [fo, y0],
    ]);
    const crownAt = (x: number): number =>
      x > s.cowl - 0.2 ? s.hood * smoothstep(0, 0.42, this.xf - x) : x < s.back + 0.3 ? s.deck * smoothstep(0, 0.3, x - this.xr) : 0.02;
    this.spine = (x) => this.shoulder(x) + crownAt(x);
    const [rf, rp, re] = s.roof;
    this.roofY = curve([
      [Math.min(s.roofEnd, s.header - 0.3) - 0.001, re * s.H],
      [rp, s.H],
      [s.header, rf * s.H],
    ]);
    // section : (hauteur relative → retrait depuis la largeur maximale)
    const base = curve([
      [0, s.tuck],
      [0.1, s.tuck * 0.55],
      [0.24, s.tuck * 0.16],
      [s.crest, 0],
      [lerp(s.crest, 1, 0.5), s.lean * 0.28],
      [1, s.lean],
    ]);
    // arêtes : la tôle rentre doucement sous la ligne, puis ressort d'un coup
    const fold = (h: number, at: number, depth: number): number => (h < at ? depth * smoothstep(at - 0.17, at - 0.008, h) : depth * (1 - smoothstep(at - 0.008, at + 0.02, h)));
    const [lh, ld] = s.line;
    const [mh, md] = s.low ?? [0.25, 0];
    this.inset = (h) => base(h) + fold(h, lh, ld) + (md ? md * smoothstep(mh - 0.02, mh + 0.012, h) * (1 - smoothstep(mh + 0.012, mh + 0.26, h)) : 0);
    this.nose = curve([[0, s.face[0]], [0.16, s.face[0] * 0.3], [0.34, 0], [0.56, s.face[1] * 0.06], [0.8, s.face[1] * 0.4], [1, s.face[1]]]);
    this.tail = curve([[0, s.rump[0]], [0.16, s.rump[0] * 0.3], [0.36, 0], [0.6, s.rump[1] * 0.08], [0.82, s.rump[1] * 0.45], [1, s.rump[1]]]);

    this.lower = this.buildLower();
    this.top = this.buildTop();
    this.glass = this.buildGlass();
    this.roof = this.buildRoof();
    for (const g of [this.lower, this.top, this.glass, this.roof]) normals(g);
    this.weld();
  }

  /** Demi-largeur de la caisse basse (sans les ailes) à la hauteur relative h. */
  private width(h: number, x: number): number {
    const s = this.s;
    const mid = (x + s.wb / 2) / (s.wb / 2);
    return this.half - Math.max(s.hipF, s.hipR) - this.inset(h) - s.waist * clamp(1 - mid * mid, 0, 1);
  }

  /** Gonflement des ailes, à la hauteur relative h. */
  private flare(h: number, x: number): number {
    const s = this.s;
    const k = smoothstep(0, 0.35, h) * (1 - 0.35 * smoothstep(0.72, 1, h));
    return k * (s.hipF * gauss(x, 0.52) + s.hipR * gauss(x + s.wb, 0.58));
  }

  /** Hauteur du bas de caisse : il remonte sous les boucliers. */
  bottom(x: number): number {
    const s = this.s;
    return s.gc + 0.05 * smoothstep(0.45, s.fo, x) + 0.09 * smoothstep(0.35, s.ro, -s.wb - x);
  }

  /** Niveaux de la caisse basse : hauteur relative et retrait supplémentaire de l'arrondi d'épaule. */
  private levels(): { h: number; round: number }[] {
    const out: { h: number; round: number }[] = [];
    const f = this.s.fillet;
    const tall = this.s.sh[2] - this.s.gc;
    const top = 1 - f / tall;
    // niveaux resserrés autour de l'arête du flanc : elle reste vive
    const n = 26;
    const hs = new Set<number>();
    for (let i = 0; i <= n; i++) hs.add((top * i) / n);
    const [lh, ld] = this.s.line;
    if (Math.abs(ld) > 1e-4) for (const e of [-0.05, -0.022, -0.008, 0.006, 0.02, 0.034]) if (lh + e < top) hs.add(lh + e);
    if (this.s.low) for (const e of [-0.03, -0.02, -0.004, 0.012, 0.03]) hs.add(this.s.low[0] + e);
    for (const h of [...hs].sort((a, b) => a - b).filter((h, i, l) => i === 0 || h - l[i - 1] > 0.006)) out.push({ h, round: 0 });
    for (let k = 1; k <= 6; k++) {
      const t = (k / 6) * (Math.PI / 2);
      out.push({ h: top + (1 - top) * Math.sin(t), round: 1 - Math.cos(t) });
    }
    return out;
  }

  private buildLower(): Grid {
    const s = this.s;
    const p: Vtx[] = [];
    const lv = this.levels();
    let cols = 0;
    for (const { h, round } of lv) {
      const back = round * s.fillet * 1.25;
      const o = outline(
        { xf: this.xf - this.nose(h) - back * 0.9, xr: this.xr + this.tail(h) + back * 0.9, cf: s.cf, cr: s.cr, nf: s.nf, nr: s.nr, w: (x) => this.width(h, x) - back },
        NF, NS, NR,
        (x) => this.flare(h, x),
      );
      cols = o.x.length;
      const total = o.a[cols - 1];
      for (let i = 0; i < cols; i++) {
        const x = o.x[i];
        const yb = this.bottom(x);
        p.push({ x, y: yb + (this.shoulder(x) - yb) * h, z: o.z[i], nx: 0, ny: 0, nz: 0, a: o.a[i], r: total - o.a[i], v: h });
      }
    }
    return { rows: lv.length, cols, p };
  }

  /** Hauteur du dessus (capot, malle, bord des portes) en un point. */
  topY(x: number, z: number, edge: number): number {
    const u = clamp(Math.abs(z) / Math.max(edge, 0.05), 0, 1);
    let y = this.shoulder(x) + (this.spine(x) - this.shoulder(x)) * (1 - Math.pow(u, 2.4));
    const { dome, cowl } = this.s;
    if (dome && x > cowl - 0.05) {
      // le bossage se resserre vers la calandre et s'efface à la pointe du capot
      const w = dome[0] * (1 - 0.35 * smoothstep(cowl, this.xf, x));
      y += dome[1] * (1 - smoothstep(w - 0.035, w + 0.03, Math.abs(z))) * smoothstep(0.04, 0.4, this.xf - x);
    }
    return y;
  }

  /** Demi-largeur du dessus à l'abscisse x (bord intérieur de l'arrondi d'épaule). */
  readonly rim: { x: number; z: number }[] = [];
  edgeAt(x: number): number {
    const l = this.rim;
    if (!l.length) return this.half;
    if (x >= l[0].x) return 0;
    if (x <= l[l.length - 1].x) return 0;
    let lo = 0;
    let hi = l.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (l[m].x > x) lo = m;
      else hi = m;
    }
    return lerp(l[lo].z, l[hi].z, (l[lo].x - x) / Math.max(l[lo].x - l[hi].x, 1e-6));
  }

  /** Contour du pied des vitres (t = 0) au bord du toit (t = 1). */
  private ring(t: number): { x: number[]; z: number[]; a: number[] } {
    const s = this.s;
    // montants très légèrement courbes
    const c = t + 0.1 * t * (1 - t);
    const xf = lerp(s.cowl, s.header, c);
    const xr = lerp(s.back, s.roofEnd, c);
    const mid = 0.5 * (s.header + s.roofEnd);
    const L = 0.5 * (s.cowl - s.back);
    const base = this.half - Math.max(s.hipF, s.hipR) - s.lean - s.fillet * 1.25 - s.ledge;
    const lean = s.tumble * (0.75 * t + 0.25 * t * t);
    const w = (x: number): number => base - lean - s.pinch * smoothstep(-0.1, 1, (mid - x) / L) ** 1.4 - 0.02 * smoothstep(0, 1, (x - mid) / L);
    const len = xf - xr;
    return outline({ xf, xr, cf: Math.min(0.34, len * 0.3), cr: Math.min(0.3, len * 0.25), nf: 2.9, nr: 3.1, w }, NF, NS, NR);
  }

  private buildTop(): Grid {
    const p: Vtx[] = [];
    const { lower } = this;
    const last = lower.p.slice((lower.rows - 1) * lower.cols);
    for (const q of last) this.rim.push({ x: q.x, z: q.z });
    const inner = this.ring(0);
    const rows = 17;
    for (let j = 0; j < rows; j++) {
      const t = j / (rows - 1);
      for (let i = 0; i < lower.cols; i++) {
        const x = lerp(last[i].x, inner.x[i], t);
        const z = lerp(last[i].z, inner.z[i], t);
        const y = j === 0 ? last[i].y : this.topY(x, z, this.edgeAt(x));
        p.push({ x, y, z, nx: 0, ny: 0, nz: 0, a: last[i].a, r: last[i].r, v: t });
      }
    }
    return { rows, cols: lower.cols, p };
  }

  private buildGlass(): Grid {
    const p: Vtx[] = [];
    const rows = 20;
    const cols = NF + NS + NR + 1;
    const s = this.s;
    const base = this.ring(0);
    const yb = base.x.map((x, i) => this.topY(x, base.z[i], this.edgeAt(x)));
    for (let j = 0; j < rows; j++) {
      const t = (j / (rows - 1)) * 0.94;
      const o = this.ring(t);
      const total = o.a[cols - 1];
      for (let i = 0; i < cols; i++) {
        const xt = o.x[i];
        const yt = this.roofY(clamp(xt, s.roofEnd, s.header)) - s.crown * Math.min(1, (o.z[i] / this.half) ** 2 * 1.6);
        p.push({ x: xt, y: lerp(yb[i], yt, t), z: o.z[i], nx: 0, ny: 0, nz: 0, a: o.a[i], r: total - o.a[i], v: t });
      }
    }
    return { rows, cols, p };
  }

  /** Arrondi du bord puis pavillon, jusqu'à l'axe de la voiture. */
  private buildRoof(): Grid {
    const s = this.s;
    const p: Vtx[] = [];
    const g = this.glass;
    const cols = g.cols;
    const start = g.p.slice((g.rows - 1) * cols);
    const prev = g.p.slice((g.rows - 2) * cols, (g.rows - 1) * cols);
    const ROUND = 6;
    const rows = ROUND + 10;
    const inX = (x: number): number => clamp(x, s.roofEnd + 0.12, s.header - 0.12);
    const height = (x: number, z: number): number => this.roofY(clamp(x, s.roofEnd, s.header)) - s.crown * Math.min(1, (z / this.half) ** 2 * 1.6);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const b = start[i];
        // point visé sur le toit au bout de l'arrondi, à 7 cm du bord
        const ix = inX(b.x);
        const dz = -b.z;
        const dx = ix - b.x;
        const l = Math.hypot(dx, dz) || 1;
        const reach = Math.min(0.075, l * 0.5);
        const ex = b.x + (dx / l) * reach;
        const ez = b.z + (dz / l) * reach;
        const ey = height(ex, ez);
        let x: number;
        let y: number;
        let z: number;
        if (j <= ROUND) {
          // Bézier : tangent à la vitre au départ, tangent au toit à l'arrivée
          const t = j / ROUND;
          const q = prev[i];
          const k = Math.max(ey - b.y, 0.012) / Math.max(b.y - q.y, 1e-4);
          const cx = b.x + (b.x - q.x) * k * 0.86;
          const cz = b.z + (b.z - q.z) * k * 0.86;
          const cy = ey - 0.002;
          const u = 1 - t;
          x = u * u * b.x + 2 * u * t * cx + t * t * ex;
          y = u * u * b.y + 2 * u * t * cy + t * t * ey;
          z = u * u * b.z + 2 * u * t * cz + t * t * ez;
        } else {
          const t = (j - ROUND) / (rows - 1 - ROUND);
          x = lerp(ex, ix, t);
          z = lerp(ez, 0, t);
          y = height(x, z);
        }
        p.push({ x, y, z, nx: 0, ny: 0, nz: 0, a: b.a, r: b.r, v: j / (rows - 1) });
      }
    return { rows, cols, p };
  }

  /** Les bords communs de deux surfaces partagent la même normale : aucun pli visible au raccord. */
  private weld(): void {
    const join = (A: Grid, ra: number, B: Grid, rb: number): void => {
      for (let i = 0; i < A.cols; i++) {
        const a = A.p[ra * A.cols + i];
        const b = B.p[rb * B.cols + i];
        const x = a.nx + b.nx;
        const y = a.ny + b.ny;
        const z = a.nz + b.nz;
        const l = Math.hypot(x, y, z) || 1;
        a.nx = b.nx = x / l;
        a.ny = b.ny = y / l;
        a.nz = b.nz = z / l;
      }
    };
    join(this.lower, this.lower.rows - 1, this.top, 0);
    join(this.glass, this.glass.rows - 1, this.roof, 0);
  }

  /**
   * Point de la caisse basse à la longueur développée `a` (depuis l'axe, à l'avant ou à l'arrière) et à la hauteur `y`.
   */
  onLower(a: number, y: number, rear = false): Vtx {
    const g = this.lower;
    const at = (j: number): Vtx => {
      const row = g.p;
      const o = j * g.cols;
      const key = rear ? 'r' : 'a';
      let i = 0;
      if (rear) {
        i = g.cols - 1;
        while (i > 1 && row[o + i - 1][key] < a) i--;
        const p = row[o + i];
        const q = row[o + i - 1];
        return mix(p, q, clamp((a - p.r) / Math.max(q.r - p.r, 1e-6), 0, 1));
      }
      while (i < g.cols - 2 && row[o + i + 1][key] < a) i++;
      const p = row[o + i];
      const q = row[o + i + 1];
      return mix(p, q, clamp((a - p.a) / Math.max(q.a - p.a, 1e-6), 0, 1));
    };
    let lo = 0;
    let hi = g.rows - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (at(m).y < y) lo = m;
      else hi = m;
    }
    const p = at(lo);
    const q = at(hi);
    return mix(p, q, clamp((y - p.y) / Math.max(q.y - p.y, 1e-6), 0, 1));
  }

  /** Point du flanc à l'abscisse x et à la hauteur y (caisse basse ou vitrage). */
  onSide(x: number, y: number): Vtx {
    const inLower = y < this.shoulder(x) - 0.004;
    const g = inLower ? this.lower : this.glass;
    let best: Vtx | null = null;
    let bd = Infinity;
    for (let j = 0; j < g.rows - 1; j++)
      for (let i = 8; i < g.cols - 9; i++) {
        const p = g.p[j * g.cols + i];
        const d = Math.abs(p.x - x) + Math.abs(p.y - y);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
    return best!;
  }
}

export function mix(p: Vtx, q: Vtx, t: number): Vtx {
  const nx = lerp(p.nx, q.nx, t);
  const ny = lerp(p.ny, q.ny, t);
  const nz = lerp(p.nz, q.nz, t);
  const l = Math.hypot(nx, ny, nz) || 1;
  return { x: lerp(p.x, q.x, t), y: lerp(p.y, q.y, t), z: lerp(p.z, q.z, t), nx: nx / l, ny: ny / l, nz: nz / l, a: lerp(p.a, q.a, t), r: lerp(p.r, q.r, t), v: lerp(p.v, q.v, t) };
}

/** Normales par différences centrées sur la grille ; sur l'axe de la voiture la composante z est nulle (les deux moitiés se rejoignent). */
function normals(g: Grid): void {
  const { rows, cols, p } = g;
  const at = (j: number, i: number): Vtx => p[clamp(j, 0, rows - 1) * cols + clamp(i, 0, cols - 1)];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const q = p[j * cols + i];
      const mirrorL = i === 0;
      const mirrorR = i === cols - 1;
      const l = mirrorL ? at(j, 1) : at(j, i - 1);
      const r = mirrorR ? at(j, cols - 2) : at(j, i + 1);
      // sur l'axe, le voisin manquant est le symétrique
      const ux = mirrorL || mirrorR ? 0 : r.x - l.x;
      const uy = mirrorL || mirrorR ? 0 : r.y - l.y;
      const uz = mirrorL ? 2 * r.z : mirrorR ? -2 * l.z : r.z - l.z;
      const d = at(j - 1, i);
      const u = at(j + 1, i);
      const vx = u.x - d.x;
      const vy = u.y - d.y;
      const vz = u.z - d.z;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-12) {
        nx = 0;
        ny = 1;
        nz = 0;
      } else {
        nx /= -len;
        ny /= -len;
        nz /= -len;
      }
      if (mirrorL || mirrorR) {
        nz = 0;
        const k = Math.hypot(nx, ny) || 1;
        nx /= k;
        ny /= k;
      }
      q.nx = nx;
      q.ny = ny;
      q.nz = nz;
    }
}
