import type { PanelId, Region } from '../sim/body';
import { FRONT_ROWS, REAR_ROWS, span, type BodyPlan, type Cab, type PanelSpec, type SkinPoint, type V3 } from '../sim/bodyPlan';
import { clamp, interp, type Table } from '../sim/math';
import type { Design } from './build';
import { BodySurface, type Grid, type Vtx } from './surface';

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Repères de la voiture d'origine (repère châssis) : pointe, essieu avant, charnière de porte, montant milieu, essieu arrière, bout. */
const REF_X = [2.22, 1.2576, 0.7, -0.74, -1.3624, -2.38];
/** Hauteur de son épaule le long de la voiture. */
const REF_BELT: Table = [[-2.38, 0.4], [-2.15, 0.51], [-1.6, 0.6], [-1.2, 0.46], [0.6, 0.42], [0.85, 0.43], [1.72, 0.345], [2.22, 0.29]];
const REF_SILL = -0.3;
const REF_ROOF = 0.8;
const REF_GROUND = -0.5;
const REF_HALF = 0.98;

const cache = new Map<string, BodySurface>();
/** Surfaces d'une carrosserie, calculées une seule fois. */
export function surfaceOf(id: string, d: Design): BodySurface {
  let s = cache.get(id);
  if (!s) cache.set(id, (s = new BodySurface(d.shape)));
  return s;
}

/** Point d'une face (avant ou arrière) à la hauteur y et à l'écart z de l'axe. */
export function faceAt(g: Grid, y: number, z: number, rear: boolean): Vtx {
  let lo = 0;
  let hi = g.rows - 1;
  const o = rear ? g.cols - 1 : 0;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (g.p[m * g.cols + o].y < y) lo = m;
    else hi = m;
  }
  const row = (j: number): Vtx => {
    let i = 0;
    const at = (k: number): Vtx => g.p[j * g.cols + (rear ? g.cols - 1 - k : k)];
    while (i < g.cols / 3 && at(i + 1).z < z) i++;
    return at(i);
  };
  const p = row(lo);
  const q = row(hi);
  return Math.abs(p.y - y) < Math.abs(q.y - y) ? p : q;
}

/** Point du flanc : à l'abscisse x, à une fraction de la hauteur entre bas de caisse et épaule (0..1), ou dans les vitres (1..2). */
function sideAt(S: BodySurface, x: number, u: number): Vtx {
  const glass = u > 1;
  const g = glass ? S.glass : S.lower;
  const j = Math.round((glass ? u - 1 : u) * (g.rows - 1));
  let best = g.p[j * g.cols + (g.cols >> 1)];
  let d = Infinity;
  for (let i = 0; i < g.cols; i++) {
    const p = g.p[j * g.cols + i];
    const e = Math.abs(p.x - x) + (Math.abs(p.nz) < 0.3 ? 0.4 : 0);
    if (e < d) [best, d] = [p, e];
  }
  return best;
}

export interface PlanInput {
  design: Design;
  surface: BodySurface;
  /** Centre de gravité : distance derrière l'essieu avant, et hauteur au-dessus du sol avec la suspension de série. */
  cgBack: number;
  cgHeight: number;
  mass: number;
  engineFront: boolean;
}

/**
 * Plan d'une carrosserie dessinée : la peau du calcul de choc est posée exactement sur ses surfaces, les portières tournent sur ses vraies
 * charnières, et chaque pièce attachée à la caisse d'origine retrouve ici la place équivalente.
 */
export class ShapePlan implements BodyPlan {
  readonly id: string;
  readonly panels: PanelSpec[];
  readonly bumper: { avant: V3; 'arrière': V3 };
  readonly strength: number;
  readonly reach: { front: number; rear: number; side: number; top: number; low: number };
  readonly cab: Cab;
  readonly lamps: BodyPlan['lamps'];
  readonly mid: boolean;
  readonly open: boolean;
  readonly engineFront: boolean;
  private readonly sx: number[];

  constructor(id: string, private readonly i: PlanInput) {
    this.id = id;
    const { design: d, surface: S } = i;
    const s = S.s;
    this.mid = d.engine === 'central';
    this.open = d.rear === 'cabriolet';
    this.engineFront = i.engineFront;
    this.strength = clamp(i.mass / 1340, 0.72, 2.6);
    const hinge = Math.min(s.cowl + 0.03, -(s.archF + 0.075));
    this.sx = [S.xf, 0, hinge, d.pillarB, -s.wb, S.xr];
    const c = (x: number, y: number, z: number): V3 => this.chassis(x, y, z);

    // ------------------------------------------------------------ portières
    const P = (this.panels = [] as PanelSpec[]);
    const doorLow = s.gc + 0.1;
    const door = (gid: PanelId, did: PanelId, name: string, x0: number, x1: number): void => {
      const len = x0 - x1;
      const y = 0.5 * (doorLow + s.sh[2]);
      const h = (s.sh[2] - doorLow) / 2;
      const z = sideAt(S, x0 - 0.05, 0.45).z - 0.045;
      const m = 27 * (len / 1.4) * (h / 0.36) * (d.frameless ? 0.9 : 1.08);
      for (const sd of [-1, 1]) P.push({ id: sd < 0 ? gid : did, label: `${name} ${sd < 0 ? 'gauche' : 'droite'}`, hinge: c(x0, y, sd * z), axis: [0, sd, 0], arm: [-len, 0, 0], mass: m, area: len * h * 2.2, open: 1.18, half: [len / 2, h, 0.05], center: [-len / 2, 0, 0], strut: 0 });
    };
    door('porteG', 'porteD', d.doors === 4 ? 'Portière avant' : 'Portière', hinge, d.pillarB);
    if (d.doors === 4) {
      const xb = d.rearDoor ?? d.pillarB;
      door('porteARG', 'porteARD', 'Portière arrière', xb - 0.02, Math.min(d.pillarC ?? xb - 0.8, xb - 0.5));
    }
    const lid = (pid: PanelId, label: string, h: [number, number], e: [number, number], up: 1 | -1, mass: number, half: number, open: number, strut: number): void => {
      const arm: V3 = [e[0] - h[0], e[1] - h[1], 0];
      const L = Math.hypot(arm[0], arm[1]);
      P.push({ id: pid, label, hinge: c(h[0], h[1], 0), axis: [0, 0, up], arm, mass, area: L * 1.7 * half, open, half: Math.abs(arm[0]) > Math.abs(arm[1]) ? [Math.abs(arm[0]) / 2, 0.05, half] : [0.05, Math.abs(arm[1]) / 2, half], center: [arm[0] / 2, arm[1] / 2, 0], strut });
    };
    const hoodLen = S.xf - 0.2 - (s.cowl + 0.06);
    const hoodMass = 13 * (hoodLen / 1.3) * (s.W / 1.8);
    lid('capot', this.mid ? 'Coffre avant' : 'Capot', [s.cowl + 0.06, S.spine(s.cowl + 0.06)], [S.xf - 0.2, S.spine(S.xf - 0.2)], 1, hoodMass, 0.33 * s.W, 1.05, 70 * (hoodMass / 13) * (hoodLen / 1.3));
    const bh = s.gc + (s.sh[4] - s.gc) * (d.bumper ?? 0.5) + 0.02;
    if (d.rear === 'hayon') lid('coffre', 'Hayon', [s.roofEnd - 0.02, S.roofY(s.roofEnd) - 0.01], [S.xr + 0.04, bh], -1, 26 * (s.W / 1.8), 0.39 * s.W, 1.25, 26 * (s.W / 1.8) * 4.6);
    else if (d.rear === 'benne') lid('coffre', 'Ridelle arrière', [S.xr + 0.05, bh], [S.xr + 0.05, s.sh[4]], 1, 20, 0.4 * s.W, 1.5, -42);
    else {
      const len = s.back - 0.04 - S.xr;
      const m = 15 * clamp(len / 0.84, 0.6, 2);
      lid('coffre', this.mid ? 'Capot moteur' : 'Coffre', [s.back - 0.04, S.spine(s.back - 0.04)], [S.xr + 0.03, s.sh[4]], -1, m, 0.28 * s.W, 1.1, 6.4 * m * clamp(len / 0.84, 0.6, 2));
    }

    this.bumper = { avant: c(S.xf - 0.36, lerp(s.gc, s.sh[0], 0.4), 0), 'arrière': c(S.xr + 0.3, lerp(s.gc, s.sh[4], 0.35), 0) };
    const nose = c(S.xf, 0, 0)[0];
    const tail = c(S.xr, 0, 0)[0];
    this.reach = { front: nose + 0.2, rear: -tail + 0.06, side: S.half + 0.12, top: s.H - i.cgHeight + 0.12, low: i.cgHeight - s.gc + 0.03 };

    // ------------------------------------------------------------ poste de conduite : planche au ras du pare-brise, œil sous le toit
    const cowlTop = S.spine(s.cowl - 0.05);
    const ex = clamp(Math.min(s.cowl - 1.0, s.header - 0.2), d.pillarB + 0.14, s.header - 0.16);
    const roof = this.open ? S.roofY(s.header) : S.roofY(ex) - 0.04;
    const ey = Math.min(roof - (this.open ? 0.02 : 0.17), cowlTop + 0.29);
    const inner = sideAt(S, (ex + s.cowl) / 2, 0.8).z - 0.12;
    const k = clamp(inner / 0.8, 0.8, 1.14);
    const eye = c(ex, ey, -0.36 * k);
    this.cab = { dx: eye[0] + 0.34, dy: cowlTop - i.cgHeight - 0.43 + 0.012, k, eye };

    // ------------------------------------------------------------ feux
    const lampAt = (a: number, dy: number, rear: boolean, back: number): V3 => {
      const e = rear ? S.xr : S.xf;
      let p = S.onLower(a, S.shoulder(e) + dy, rear);
      for (let n = 0; n < 3; n++) p = S.onLower(a, S.shoulder(p.x) + dy, rear);
      return c(p.x - p.nx * back, p.y - p.ny * back, p.z - p.nz * back);
    };
    const f = d.lamp;
    const t = d.tail;
    const mid = (l: typeof f, u: number): [number, number] => [lerp(l.a[0], l.a[1], u), lerp(l.d[0], l.d[1], 0.5) + (l.slant ?? 0) * u];
    this.lamps = { head: lampAt(...mid(f, 0.45), false, 0.05), turnF: lampAt(...mid(f, 0.9), false, 0.045), tail: lampAt(...mid(t, 0.35), true, 0.045), turnR: lampAt(...mid(t, 0.9), true, 0.045) };
  }

  /** Repère de dessin → repère châssis. */
  chassis(x: number, y: number, z: number): V3 {
    return [x + this.i.cgBack, y - this.i.cgHeight, z];
  }

  private stationX(x: number): number {
    const { sx } = this;
    let k = 0;
    while (k < REF_X.length - 2 && x < REF_X[k + 1]) k++;
    const t = (x - REF_X[k]) / (REF_X[k + 1] - REF_X[k]);
    return lerp(sx[k], sx[k + 1], clamp(t, -0.2, 1.2));
  }

  at(x: number, y: number, z: number): V3 {
    const { surface: S } = this.i;
    const s = S.s;
    const X = this.stationX(x);
    const belt = interp(REF_BELT, x);
    const nb = S.shoulder(X);
    const Y = y < REF_SILL ? lerp(0, s.gc, (y - REF_GROUND) / (REF_SILL - REF_GROUND)) : y < belt ? lerp(s.gc, nb, (y - REF_SILL) / (belt - REF_SILL)) : lerp(nb, Math.max(s.H, nb + 0.1), (y - belt) / (REF_ROOF - belt));
    return this.chassis(X, Y, z * (S.half / REF_HALF));
  }

  flank(x: number, y: number): number {
    const { surface: S } = this.i;
    const [X, Y] = [x - this.i.cgBack, y + this.i.cgHeight];
    const g = S.lower;
    // moyenne des mailles voisines, pondérée par la proximité
    let [sum, w] = [0, 0];
    for (const p of g.p) {
      if (Math.abs(p.nz) < 0.3) continue;
      const d = Math.hypot(p.x - X, p.y - Y);
      if (d > 0.16) continue;
      const k = 1 / (d * d + 1e-4);
      sum += k * Math.abs(p.z);
      w += k;
    }
    return w > 0 ? sum / w : S.half * 0.93;
  }

  skin(): SkinPoint[] {
    const { design: d, surface: S } = this.i;
    const s = S.s;
    const out: SkinPoint[] = [];
    const add = (x: number, y: number, z: number, region: Region, skin0: number, skin1: number, skinD: number, give: number, max: number, panel: PanelId | null = null): void => {
      out.push({ p: this.chassis(x, y, z), region, skin0, skin1, skinD, give, max, panel });
    };
    const side = (z: number): Region => (z < 0 ? 'gauche' : 'droite');
    const W = S.half;
    // ---- boucliers : mêmes rangées que la voiture d'origine, posées sur la vraie tôle
    const roomF = clamp((S.xf - 0.1) / 0.86, 0.6, 1.3);
    const roomR = clamp((-s.wb - S.xr - 0.1) / 0.92, 0.45, 1.35);
    const level = (y: number, y0: number, y1: number, r0: number, r1: number): number => lerp(y0, y1, clamp((y - r0) / (r1 - r0), 0, 1));
    for (const z of span(-0.97 * W, 0.97 * W, 11)) {
      const a = Math.abs(z);
      for (const [y, dx] of FRONT_ROWS) {
        const p = faceAt(S.lower, level(y, s.gc + 0.07, s.sh[0] - 0.02, -0.24, 0.29), a, false);
        add(p.x, p.y, Math.sign(z) * Math.min(p.z, a), 'avant', dx === 0 ? 3600 : 1000, dx === 0 ? 0 : 1500, 0.3, dx === 0 ? 0.045 : 0.02, (0.72 + dx) * roomF);
      }
      for (const [y, dx] of REAR_ROWS) {
        const p = faceAt(S.lower, level(y, s.gc + 0.12, s.sh[4] - 0.02, -0.22, 0.37), a, true);
        add(p.x, p.y, Math.sign(z) * Math.min(p.z, a), 'arrière', dx === 0 ? 3600 : 1000, dx === 0 ? 0 : 1400, 0.3, dx === 0 ? 0.045 : 0.02, (0.62 - dx) * roomR);
      }
    }
    // ---- flancs
    const x0 = Math.min(0.36, S.xf - 0.35);
    const x1 = Math.max(-s.wb - 0.6, S.xr + 0.3);
    const n = Math.max(12, Math.round((x0 - x1) / 0.235) + 1);
    const hinge = this.sx[2];
    const rearD: [number, number] | null = d.doors === 4 ? [d.rearDoor ?? d.pillarB, Math.min(d.pillarC ?? 0, d.pillarB - 0.4)] : null;
    for (const sg of [-1, 1])
      for (const x of span(x0, x1, n)) {
        const front = x < hinge + 0.02 && x > d.pillarB - 0.02;
        const rear = !!rearD && x < rearD[0] - 0.02 && x > rearD[1] - 0.02;
        const panel: PanelId | null = front ? (sg < 0 ? 'porteG' : 'porteD') : rear ? (sg < 0 ? 'porteARG' : 'porteARD') : null;
        for (const u of [0.05, 0.35, 0.65, 0.9]) {
          const p = sideAt(S, x, u);
          add(x, p.y, sg * p.z, side(sg), 800, 2600, 0.18, 0.008, 0.38, u > 0.15 ? panel : null);
        }
        if (!this.open && x < s.header + 0.35 && x > d.glassEnd[0] + 0.1) {
          const p = sideAt(S, x, 1.5);
          add(x, p.y, sg * p.z, side(sg), 700, 1500, 0.15, 0.006, 0.2, panel);
        }
      }
    // ---- toit, pare-brise
    const gl = S.glass;
    const shield = (u: number, z: number): Vtx => {
      const j = Math.round(u * (gl.rows - 1));
      let i = 0;
      while (i < gl.cols / 3 && gl.p[j * gl.cols + i + 1].z < z) i++;
      return gl.p[j * gl.cols + i];
    };
    for (const z of [-0.6, 0, 0.6]) {
      const p = shield(0.5, Math.abs(z) * 0.82);
      add(p.x, p.y, Math.sign(z) * p.z, 'toit', 1200, 1500, 0.1, 0.006, 0.2);
    }
    if (this.open) {
      for (const z of [-0.5, 0, 0.5]) {
        const p = shield(1, Math.abs(z));
        add(p.x, p.y, Math.sign(z) * p.z, 'toit', 1500, 5200, 0.12, 0.012, 0.2);
      }
      // arceaux derrière les sièges
      const xr = Math.max(s.back + 0.12, d.pillarB + 0.02);
      for (const z of [-0.36, 0.36]) add(xr, S.shoulder(xr) + 0.14, z, 'toit', 2500, 9000, 0.1, 0.01, 0.12);
    } else {
      const m = Math.max(3, Math.round((s.header - s.roofEnd) / 0.4) + 1);
      for (const x of span(s.header - 0.02, s.roofEnd + 0.02, m)) for (const z of [-0.5, 0, 0.5]) add(x, S.roofY(x) - (z ? s.crown * 0.6 : 0), z * (W / REF_HALF), 'toit', 1500, 4000, 0.12, 0.012, 0.24);
    }
    // ---- capot
    let xh = S.xf - 0.28;
    while (S.edgeAt(xh) < 0.4 && xh > s.cowl + 0.5) xh -= 0.04; // nez pointu : le dessus s'arrête avant
    for (const x of span(s.cowl + 0.1, xh, 4)) {
      const e = S.edgeAt(x);
      for (const z of [-0.88, -0.3, 0.3, 0.88]) add(x, S.topY(x, z * e, e), z * e, 'capot', 700, 1800, 0.12, 0.01, 0.2, Math.abs(z) < 0.5 ? 'capot' : null);
    }
    // ---- arrière : malle, hayon ou bords de benne
    if (d.rear === 'hayon') {
      for (const u of [0.15, 0.5, 0.85])
        for (const z of [-0.45, 0, 0.45]) {
          const j = Math.round(u * (gl.rows - 1));
          let i = gl.cols - 1;
          while (i > (gl.cols * 2) / 3 && gl.p[j * gl.cols + i - 1].z < Math.abs(z)) i--;
          const p = gl.p[j * gl.cols + i];
          add(p.x, p.y, Math.sign(z) * p.z, 'coffre', 700, 1800, 0.12, 0.01, 0.2, 'coffre');
        }
    } else {
      const bed = d.rear === 'benne';
      const q = this.open ? Math.min(s.back - 0.05, -s.wb + 0.1) : s.back - 0.08;
      for (const x of span(q, S.xr + 0.12, Math.max(3, Math.round((q - S.xr) / 0.4)))) {
        const e = Math.max(S.edgeAt(x), 0.3);
        for (const z of bed ? [-0.96, 0.96] : [-0.55, 0, 0.55]) add(x, S.topY(x, z * e, e), z * e, 'coffre', 700, bed ? 5000 : 1800, 0.12, 0.01, 0.2, bed ? null : 'coffre');
      }
    }
    // ---- dessous
    const f = Math.max(5, Math.round((S.xf - S.xr) / 0.95));
    for (const x of span(S.xf - 0.36, S.xr + 0.42, f)) for (const z of [-0.6, 0, 0.6]) add(x, S.bottom(x) + 0.012, z * (W / REF_HALF), 'plancher', 14000, 26000, 0.08, 0.006, 0.09);
    // deux points d'une même zone au même endroit compteraient double
    return out.filter((q, i) => !out.some((o, j) => j < i && o.region === q.region && Math.hypot(o.p[0] - q.p[0], o.p[1] - q.p[1], o.p[2] - q.p[2]) < 0.02));
  }
}
