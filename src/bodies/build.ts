import * as THREE from 'three';
import { clamp, smoothstep } from '../sim/math';
import { Builder, Skin, polygon, side, smax, type Tri } from './skin';
import { BodySurface, type Shape, type Vtx } from './surface';

export type LampShape = 'lame' | 'amande' | 'rect' | 'rond' | 'oeil' | 'fine' | 'aile' | 'coin' | 'losange' | 'goutte';
export type GrilleShape = 'trapeze' | 'bouclier' | 'rect' | 'ovale' | 'sourire' | 'hexa' | 'double' | 'aucune';
export type GrilleFill = 'nid' | 'barres' | 'lames' | 'maille' | 'plein';
export type Led = 'contour' | 'barre' | 'double' | 'anneau' | 'points' | 'virgule' | 'croix';

export interface Lamp {
  shape: LampShape;
  /** De l'axe de la voiture : longueur développée du bord intérieur au bord extérieur (m). */
  a: [number, number];
  /** Sous la ligne d'épaule : bas et haut (m, négatifs). */
  d: [number, number];
  /** Relèvement du bord extérieur (m). */
  slant?: number;
  led: Led;
  modules?: number;
}

export interface Grille {
  shape: GrilleShape;
  /** Demi-largeur (m), bas et haut en part de la hauteur de face (0 = bas de caisse, 1 = pointe du capot). */
  w: number;
  y: [number, number];
  fill: GrilleFill;
  frame?: 'chrome' | 'noir' | 'peint';
}

export interface Design {
  shape: Shape;
  doors: 2 | 4;
  /** Arrière : malle séparée, hayon, benne de pick-up, ou voiture découverte. */
  rear: 'coffre' | 'hayon' | 'benne' | 'cabriolet';
  engine: 'avant' | 'central';
  /** Montants : bord arrière de la porte avant et de la porte arrière (x au niveau de la ceinture) et inclinaison. */
  pillarB: number;
  pillarC?: number;
  /** Bord avant de la porte arrière quand elle ne touche pas la porte avant (limousine). */
  rearDoor?: number;
  lean?: number;
  /** Fin de la vitre latérale (x à la ceinture, x au toit) et marges sous le toit et au-dessus de la ceinture. */
  glassEnd: [number, number];
  frameless?: boolean;
  lamp: Lamp;
  tail: Lamp & { bar?: boolean };
  grille: Grille;
  /** Prise d'air basse et ouïes latérales. */
  intake?: Grille;
  vents?: { a: [number, number]; y: [number, number]; shape: LampShape };
  /** Protections noires : 0 aucune, 1 bas de caisse, 2 passages de roue, 3 larges. */
  clad?: 0 | 1 | 2 | 3;
  /** Hauteur des boucliers (part de la hauteur de face). */
  bumper?: number;
  spoiler?: 'becquet' | 'aileron' | 'lèvre';
  bars?: 'rails' | 'galerie';
  spare?: boolean;
  steps?: boolean;
  scoop?: 'capot' | 'toit';
  /** Capot moteur ajouré, derrière l'habitacle. */
  louvers?: boolean;
  sideVent?: boolean;
  strakes?: boolean;
  mirror?: number;
  /** Hauteur des plaques arrière et avant (parts de la hauteur de face). */
  plate?: number;
  plateF?: number;
}

export type PartId = 'caisse' | 'capot' | 'coffre' | 'porte' | 'porteAR' | 'bouclierAV' | 'bouclierAR';
export type MatId = 'paint' | 'roof' | 'black' | 'trim' | 'glass' | 'lens' | 'lensR' | 'housing' | 'led' | 'ledR' | 'amber' | 'projector' | 'mesh' | 'nid' | 'chrome' | 'well' | 'under' | 'gap' | 'mirror' | 'shell' | 'carbon' | 'none';

export interface Piece {
  part: PartId;
  mat: MatId;
  /** 1 = droite, −1 = gauche, 0 = les deux côtés d'un seul tenant. */
  side: -1 | 0 | 1;
  geo: THREE.BufferGeometry;
}

const GAP = 0.0024;

/** Gabarits d'optiques dans un carré unité : u de l'intérieur vers l'extérieur, w de bas en haut. */
const SHAPES: Record<LampShape, [number, number][]> = {
  lame: [[0, 0.42], [0.1, 0.12], [0.62, 0], [1, 0.38], [0.97, 1], [0.4, 0.86]],
  amande: [[0, 0.32], [0.22, 0.02], [0.7, 0], [1, 0.5], [0.9, 1], [0.35, 0.92], [0.08, 0.7]],
  rect: [[0, 0.02], [1, 0.02], [1, 0.98], [0, 0.98]],
  rond: Array.from({ length: 24 }, (_, i) => [0.5 + 0.5 * Math.cos((i / 24) * 2 * Math.PI), 0.5 + 0.5 * Math.sin((i / 24) * 2 * Math.PI)] as [number, number]),
  oeil: [[0.1, 0.1], [0.5, 0], [0.92, 0.22], [1, 0.62], [0.8, 1], [0.42, 0.94], [0.08, 0.56]],
  fine: [[0, 0.1], [0.9, 0], [1, 0.5], [0.94, 1], [0, 0.9]],
  aile: [[0, 0.55], [0.3, 0.3], [0.75, 0], [1, 0.12], [0.98, 0.78], [0.72, 1], [0.2, 0.92]],
  coin: [[0, 0.5], [0.45, 0.42], [0.55, 0], [1, 0.05], [1, 1], [0, 0.95]],
  losange: [[0, 0.5], [0.3, 0.02], [1, 0.1], [0.82, 0.98], [0.18, 1]],
  goutte: [[0, 0.3], [0.16, 0.04], [0.5, 0], [0.86, 0.3], [1, 0.95], [0.62, 0.86], [0.16, 0.72]],
};

/** Contours de calandre dans [−1, 1] × [0, 1]. */
const GRILLES: Record<Exclude<GrilleShape, 'aucune' | 'double'>, [number, number][]> = {
  trapeze: [[-0.78, 0], [0.78, 0], [1, 0.62], [0.93, 1], [-0.93, 1], [-1, 0.62]],
  bouclier: [[-0.42, 0], [0.42, 0], [0.86, 0.36], [1, 1], [-1, 1], [-0.86, 0.36]],
  rect: [[-1, 0], [1, 0], [1, 1], [-1, 1]],
  ovale: Array.from({ length: 28 }, (_, i) => {
    const t = (i / 28) * 2 * Math.PI;
    const p = (q: number): number => Math.sign(q) * Math.pow(Math.abs(q), 0.7);
    return [p(Math.cos(t)), 0.5 + 0.5 * p(Math.sin(t))] as [number, number];
  }),
  sourire: [[-0.86, 0], [0.86, 0], [1, 1], [0.55, 0.72], [-0.55, 0.72], [-1, 1]],
  hexa: [[-0.7, 0], [0.7, 0], [1, 0.5], [0.8, 1], [-0.8, 1], [-1, 0.5]],
};

const V = (p: Vtx): THREE.Vector3 => new THREE.Vector3(p.x, p.y, p.z);
const N = (p: Vtx): THREE.Vector3 => new THREE.Vector3(p.nx, p.ny, p.nz);

/** Repères utiles au reste de la voiture (portières, choc, mécanique, habitacle). */
export interface Landmarks {
  hinge: number;
  pillarB: number;
  belt: number;
  roof: number;
  floor: number;
  hoodY: number;
  trunkHinge: [number, number];
  trunkEnd: [number, number];
  hoodHinge: [number, number];
  hoodEnd: [number, number];
}

export class BodyMesh {
  readonly surface: BodySurface;
  readonly pieces: Piece[] = [];
  readonly marks: Landmarks;
  private readonly bins = new Map<string, Builder>();

  constructor(readonly d: Design) {
    this.surface = new BodySurface(d.shape);
    const S = this.surface;
    const s = S.s;
    const skin = new Skin();
    skin.add(S.lower, 0);
    skin.add(S.top, 1);
    if (d.rear !== 'cabriolet') {
      skin.add(S.glass, 2);
      skin.add(S.roof, 3, 'caisse', 'roof');
    } else skin.add(S.glass, 2);

    const yF = s.gc;
    const HF = s.sh[0] - s.gc;
    const xB = (y: number): number => d.pillarB + (d.lean ?? 0.06) * (y - s.sh[2]);
    const lower = (t: Tri): boolean => t.s === 0;
    const cx = (t: Tri): number => (skin.v[t.a].x + skin.v[t.b].x + skin.v[t.c].x) / 3;
    const cy = (t: Tri): number => (skin.v[t.a].y + skin.v[t.b].y + skin.v[t.c].y) / 3;
    const cz = (t: Tri): number => (skin.v[t.a].z + skin.v[t.b].z + skin.v[t.c].z) / 3;

    // ---------------------------------------------------------------- passages de roue
    const arch = (x0: number, Ra: number, R: number) => (v: { x: number; y: number }): number => {
      const dx = Math.abs(v.x - x0);
      const dy = v.y - (R - 0.02);
      if (dy < 0) return dx - Ra;
      const n = s.archN;
      return Math.pow(Math.pow(dx, n) + Math.pow(dy, n), 1 / n) - Ra;
    };
    const aF = arch(0, s.archF, s.rF);
    const aR = arch(-s.wb, s.archR, s.rR);
    for (const [f, x0, Ra] of [[aF, 0, s.archF], [aR, -s.wb, s.archR]] as const) {
      const near = (t: Tri): boolean => t.s === 0 && Math.abs(cx(t) - x0) < Ra + 0.12;
      skin.refine(f, 0.028, near, 2);
      skin.cut(f, near, (t) => (t.mat = 'none'));
    }

    // ---------------------------------------------------------------- vitrages
    const g = S.glass;
    /** Longueur développée où passe le milieu du montant, à chaque niveau : là où la caisse tourne de 45°. */
    const turn = (rear: boolean): ((v: number) => number) => {
      const pts: [number, number][] = [];
      for (let j = 0; j < g.rows; j++) {
        const e = (i: number): number => {
          const p = g.p[j * g.cols + i];
          return Math.abs(p.nx) - Math.abs(p.nz);
        };
        // on part du flanc et on va vers la face jusqu'à ce que la caisse regarde autant devant que de côté
        const step = rear ? 1 : -1;
        let i = g.cols >> 1;
        while (i > 2 && i < g.cols - 3 && e(i + step) < 0) i += step;
        const [p, q] = [g.p[j * g.cols + i], g.p[j * g.cols + i + step]];
        const t = clamp(e(i) / (e(i) - e(i + step)), 0, 1);
        pts.push([p.v, rear ? p.r + (q.r - p.r) * t : p.a + (q.a - p.a) * t]);
      }
      // le bord du montant est une droite très légèrement courbe : une parabole suffit et gomme les pas du maillage
      const m = pts.length;
      const S1 = [0, 0, 0, 0, 0];
      const R1 = [0, 0, 0];
      for (const [x, y] of pts) {
        for (let k = 0; k < 5; k++) S1[k] += x ** k;
        for (let k = 0; k < 3; k++) R1[k] += y * x ** k;
      }
      void m;
      const A = new THREE.Matrix3().set(S1[0], S1[1], S1[2], S1[1], S1[2], S1[3], S1[2], S1[3], S1[4]).invert();
      const c = new THREE.Vector3(...(R1 as [number, number, number])).applyMatrix3(A);
      return (x) => c.x + c.y * x + c.z * x * x;
    };
    const pA = turn(false);
    const pC = turn(true);
    const tall = (v: Vtx): number => S.roofY(clamp(v.x, s.roofEnd, s.header)) - S.shoulder(clamp(v.x, s.back, s.cowl));
    const open = d.rear === 'cabriolet';
    const WA = 0.034;
    const shield = (v: Vtx): number => smax(0.05, v.a - (pA(v.v) - WA), (0.035 - v.v) * tall(v), (v.v - 0.925) * tall(v));
    const rearW = 0.05 + (d.rear === 'hayon' ? 0.03 : 0);
    const back = (v: Vtx): number => smax(0.06, v.r - (pC(v.v) - rearW), (0.07 - v.v) * tall(v), (v.v - 0.9) * tall(v));
    const [e0, e1] = d.glassEnd;
    const endLine = side(e0, s.sh[3], e1, s.H - 0.06);
    const dlo = (v: Vtx): number => smax(0.055, pA(v.v) + WA + 0.012 - v.a, pC(v.v) + 0.045 - v.r, endLine(v.x, v.y), (0.055 - v.v) * tall(v), (v.v - 0.915) * tall(v));
    const on2 = (t: Tri): boolean => t.s === 2;
    const frontZone = (t: Tri): boolean => t.s === 2 && skin.v[t.a].a < pA(skin.v[t.a].v) + 0.06;
    const rearZone = (t: Tri): boolean => t.s === 2 && skin.v[t.a].r < pC(skin.v[t.a].v) + 0.1;
    const sideZone = (t: Tri): boolean => t.s === 2 && !(skin.v[t.a].a < pA(skin.v[t.a].v) - 0.08) && !(skin.v[t.a].r < pC(skin.v[t.a].v) - 0.12);
    const seal = (f: (v: Vtx) => number, zone: (t: Tri) => boolean, edge: number, inner: string): void => {
      skin.refine(f, 0.026, zone, 2);
      skin.cut((v) => f(v) - 0.004, zone, (t) => (t.mat = 'black'));
      skin.cut((v) => f(v) + edge, (t) => zone(t) && t.mat === 'black', (t) => (t.mat = inner));
    };
    seal(shield, frontZone, 0.03, 'shield');
    if (!open) seal(back, rearZone, 0.026, 'rearglass');
    if (!open || d.frameless) seal(dlo, sideZone, 0.013, 'sideglass');
    if (open) for (const t of skin.t) if (t.s === 2 && t.mat !== 'shield' && !(t.mat === 'black' && frontZone(t)) && !(skin.v[t.a].a < pA(skin.v[t.a].v) + 0.03)) t.mat = 'none';
    // montants noirs entre les vitres latérales
    const xD = (y: number): number => (d.rearDoor === undefined ? xB(y) : d.rearDoor + (d.lean ?? 0.06) * (y - s.sh[2]));
    const posts = d.doors === 4 && d.pillarC !== undefined ? [xB, (y: number): number => d.pillarC! + (d.lean ?? 0.06) * 2.2 * (y - s.sh[3])] : [xB];
    if (d.rearDoor !== undefined) {
      posts.push(xD);
      // longue caisse : un montant tous les 1,3 m environ
      const n = Math.round((d.pillarB - d.rearDoor) / 1.3) - 1;
      for (let i = 1; i <= n; i++) posts.push((y) => xB(y) + ((xD(y) - xB(y)) * i) / (n + 1));
    }
    for (const p of posts)
      if (!open) {
        const band = (v: Vtx): number => Math.abs(v.x - p(v.y)) - (p === xB ? 0.03 : 0.022);
        skin.refine(band, 0.03, (t) => t.mat === 'sideglass');
        skin.cut(band, (t) => t.mat === 'sideglass', (t) => (t.mat = 'black'));
      }

    // ---------------------------------------------------------------- face avant et arrière
    const lampField = (l: Lamp, rear: boolean, edge = 0) => {
      const a0 = l.a[0] < 0.05 ? -0.06 : l.a[0]; // bandeau continu : il traverse l'axe de la voiture
      const q = polygon(SHAPES[l.shape].map(([u, w]) => [a0 + (l.a[1] - a0) * u, l.d[0] + (l.d[1] - l.d[0]) * w + (l.slant ?? 0) * u] as [number, number]), Math.min(0.02, 0.24 * (l.d[1] - l.d[0])));
      return (v: Vtx): number => q(rear ? v.r : v.a, v.y - S.shoulder(v.x)) + edge;
    };
    const fLamp = lampField(d.lamp, false);
    const fTail = lampField(d.tail, true);
    const front0 = (t: Tri): boolean => t.s === 0 && cx(t) > 0.05;
    const rear0 = (t: Tri): boolean => t.s === 0 && cx(t) < -s.wb - 0.05;
    const optic = (f: (v: Vtx) => number, zone: (t: Tri) => boolean, mat: string): void => {
      skin.refine(f, 0.018, zone, 2);
      skin.cut(f, (t) => zone(t) && t.mat === 'paint', (t) => (t.mat = mat));
    };
    optic(fLamp, front0, 'lens');
    optic(fTail, rear0, 'lensR');
    if (d.tail.bar) {
      const mid = 0.5 * (d.tail.d[0] + d.tail.d[1]);
      const bar = (v: Vtx): number => Math.max(Math.abs(v.y - S.shoulder(v.x) - mid) - 0.014, v.r - d.tail.a[0] - 0.02);
      optic(bar, rear0, 'lensR');
    }
    const grilleField = (q: Grille): ((v: Vtx) => number) | null => {
      if (q.shape === 'aucune') return null;
      const y0 = yF + HF * q.y[0];
      const y1 = yF + HF * q.y[1];
      if (q.shape === 'double') {
        const f = polygon([[0.12 * q.w, 0], [0.86 * q.w, 0], [q.w, 0.55], [0.9 * q.w, 1], [0.1 * q.w, 1], [0.035, 0.5]].map(([a, w]) => [a, y0 + (y1 - y0) * w] as [number, number]), 0.02);
        return (v) => f(v.a, v.y);
      }
      const f = polygon(GRILLES[q.shape].map(([a, w]) => [a * q.w, y0 + (y1 - y0) * w] as [number, number]), 0.018);
      return (v) => f(v.a, v.y);
    };
    const opening = (q: Grille | undefined): void => {
      const f = q && grilleField(q);
      if (!q || !f) return;
      const mat = q.fill === 'nid' ? 'nid' : q.fill === 'plein' ? 'black' : 'mesh';
      skin.refine(f, 0.022, front0, 2);
      if (q.frame) skin.cut((v) => f(v) - 0.016, (t) => front0(t) && t.mat === 'paint', (t) => (t.mat = q.frame === 'chrome' ? 'chrome' : q.frame === 'noir' ? 'black' : 'paint'));
      skin.cut(f, (t) => front0(t) && (t.mat === 'paint' || t.mat === 'chrome' || t.mat === 'black'), (t) => (t.mat = `${mat}*`));
    };
    opening(d.intake);
    opening(d.grille);
    if (d.vents) {
      const q = d.vents;
      const f = polygon(SHAPES[q.shape].map(([u, w]) => [q.a[0] + (q.a[1] - q.a[0]) * u, yF + HF * (q.y[0] + (q.y[1] - q.y[0]) * w)] as [number, number]), 0.014);
      const h = (v: Vtx): number => f(v.a, v.y);
      skin.refine(h, 0.016, front0);
      skin.cut(h, (t) => front0(t) && t.mat === 'paint', (t) => (t.mat = 'nid*'));
    }
    if (d.sideVent) {
      // ouïe derrière la porte (moteur central) ou dans l'aile avant
      const mid = d.engine === 'central';
      const x0 = mid ? d.pillarB - 0.06 : -s.archF - 0.06;
      const y0 = s.sh[2] - (mid ? 0.34 : 0.26);
      const f = polygon(mid ? [[x0, y0 - 0.02], [x0 - 0.05, y0 + 0.22], [x0 - 0.24, y0 + 0.2], [x0 - 0.12, y0 - 0.06]] : [[x0, y0], [x0 + 0.02, y0 + 0.1], [x0 - 0.16, y0 + 0.08], [x0 - 0.1, y0 - 0.01]], 0.016);
      const h = (v: Vtx): number => f(v.x, v.y);
      const zone = (t: Tri): boolean => t.s === 0 && Math.abs(cx(t) - x0) < 0.4 && Math.abs(cy(t) - y0) < 0.4 && cz(t) > 0.4;
      skin.refine(h, 0.016, zone);
      skin.cut(h, (t) => zone(t) && t.mat === 'paint', (t) => (t.mat = 'nid*'));
    }

    // ---------------------------------------------------------------- protections noires
    const clad = d.clad ?? 0;
    const sill = s.gc + (clad >= 3 ? 0.17 : clad >= 1 ? 0.1 : 0.045);
    const band = (v: Vtx): number => {
      const yb = S.bottom(v.x);
      let f = v.y - (sill + (yb - s.gc));
      if (clad >= 2) f = Math.min(f, aF(v) - (clad === 3 ? 0.085 : 0.055), aR(v) - (clad === 3 ? 0.085 : 0.055));
      return f;
    };
    skin.refine(band, 0.045, lower, 1);
    skin.cut(band, (t) => lower(t) && t.mat === 'paint', (t) => (t.mat = 'trim'));

    // ---------------------------------------------------------------- panneaux mobiles et leurs joints
    const hinge = Math.min(s.cowl + 0.03, -(s.archF + 0.075));
    const doorLow = s.gc + (clad >= 3 ? 0.13 : 0.1);
    const panel = (part: PartId, f: (v: Vtx, sf: number) => number, where: (t: Tri) => boolean, size = 0.034): void => {
      for (const sf of [0, 1, 2, 3] as const) {
        const F = (v: Vtx): number => f(v, sf);
        const w = (t: Tri): boolean => t.s === sf && t.part === 'caisse' && where(t);
        if (!skin.t.some(w)) continue;
        skin.refine(F, size, w, 1);
        skin.cut((v) => F(v) - GAP, w, (t) => (t.part = `${part}?`));
        skin.cut((v) => F(v) + GAP, (t) => t.part === `${part}?`, (t) => (t.part = part), (t) => {
          t.part = 'caisse';
          if (t.mat === 'paint' || t.mat === 'roof' || t.mat === 'trim') t.mat = 'gap';
        });
      }
    };
    const FAR = 9;
    const rows = d.doors === 4 ? 2 : 1;
    const xEnd = d.pillarC ?? 0;
    for (let k = 0; k < rows; k++) {
      const fr = k === 0;
      const lead = fr ? (): number => hinge : xD;
      const rearEdge = fr ? xB : (y: number): number => xEnd + (d.lean ?? 0.06) * 2.2 * (y - s.sh[3]);
      const f = (v: Vtx, sf: number): number => {
        const shut = smax(0.05, v.x - lead(v.y), rearEdge(v.y) - v.x);
        if (sf === 0) return smax(0.07, shut, doorLow - v.y, fr ? -FAR : 0.035 - aR(v));
        if (sf === 1) return shut;
        // au-dessus de la ceinture : cadre de vitre, ou vitre seule
        const m = d.frameless ? -0.006 : 0.026;
        return Math.max(dlo(v) - m, fr ? rearEdge(v.y) - v.x : shut);
      };
      panel(fr ? 'porte' : 'porteAR', f, (t) => (t.s === 0 || t.s === 1 || (t.s === 2 && !frontOnly(t))) && cz(t) > 0.3 && cx(t) < (fr ? hinge : (d.rearDoor ?? d.pillarB)) + 0.3 && cx(t) > (fr ? d.pillarB - 0.35 : xEnd - 0.4));
    }
    function frontOnly(t: Tri): boolean {
      return skin.v[t.a].a < pA(skin.v[t.a].v) + 0.004;
    }

    // capot (coffre avant si le moteur est au centre) : à distance constante du bord du dessus, vraie distance en plan
    const rimLine = S.rim.filter((_, i) => i % 2 === 0 || i === S.rim.length - 1);
    const rim = polygon([...rimLine.map((q): [number, number] => [q.x, q.z]), ...rimLine.slice(1, -1).reverse().map((q): [number, number] => [q.x, -q.z])]);
    const hoodIn = 0.075;
    panel('capot', (v, sf) => (sf === 1 ? smax(0.08, rim(v.x, v.z) + hoodIn, (v.v - 0.955) * Math.max(0.2, s.fo - s.cowl)) : FAR), (t) => t.s === 1 && cx(t) > s.cowl - 0.12);

    const rearTop = s.sh[4];
    const low = s.gc + (rearTop - s.gc) * (d.bumper ?? 0.5) + 0.02;
    // malle : entre les feux ; un bandeau lumineux d'une aile à l'autre s'ouvre avec elle
    const zt = d.tail.a[0] < 0.22 ? 0.62 * S.half : Math.min(d.tail.a[0] + 0.03, 0.66 * S.half) * 0.98;
    if (d.rear === 'hayon') {
      const zh = 0.78 * S.half;
      panel('coffre', (v, sf) => {
        if (sf === 2) return Math.max(back(v) - 0.034, -FAR);
        if (sf === 1) return smax(0.05, Math.abs(v.z) - zh, -FAR);
        if (sf === 0) return smax(0.06, Math.abs(v.z) - (v.y > S.shoulder(v.x) - 0.24 ? zh : zh), low - v.y);
        return FAR;
      }, (t) => (t.s === 2 ? rearZone(t) : cx(t) < s.back + 0.02 && cx(t) < -s.wb));
    } else if (d.rear === 'coffre') {
      panel('coffre', (v, sf) => {
        const zw = Math.min(zt, Math.max(S.edgeAt(v.x + 0.2) - 0.07, 0.2));
        if (sf === 1) return smax(0.07, v.x < S.xr + 0.24 ? Math.abs(v.z) - zt : Math.max(rim(v.x, v.z) + 0.07, Math.abs(v.z) - Math.max(zt, 0.72 * S.half)), (v.v - 0.93) * Math.max(0.15, s.back - S.xr), -zw - FAR);
        if (sf === 0) return smax(0.05, Math.abs(v.z) - zt, low - v.y);
        return FAR;
      }, (t) => (t.s === 0 || t.s === 1) && cx(t) < s.back + 0.02 && cx(t) < -s.wb + 0.15);
    } else if (d.rear === 'benne') {
      const zg = 0.8 * S.half;
      panel('coffre', (v, sf) => (sf === 0 ? smax(0.03, Math.abs(v.z) - zg, low - v.y) : FAR), (t) => t.s === 0 && cx(t) < -s.wb - 0.3);
    } else {
      panel('coffre', (v, sf) => (sf === 1 ? smax(0.07, Math.abs(v.z) - Math.min(zt, 0.62 * S.half), (v.v - 0.9) * 0.3) : sf === 0 ? smax(0.05, Math.abs(v.z) - zt, low - v.y) : FAR), (t) => (t.s === 0 || t.s === 1) && cx(t) < -s.wb - 0.05);
    }

    // boucliers
    const bh = d.bumper ?? 0.5;
    const yBF = (x: number): number => yF + HF * bh + 0.05 * smoothstep(s.fo, 0.2, x);
    const yBR = (x: number): number => s.gc + (rearTop - s.gc) * bh + 0.03 * smoothstep(s.ro, 0.2, -s.wb - x);
    panel('bouclierAV', (v, sf) => (sf === 0 ? smax(0.03, v.y - yBF(v.x), 0.02 - v.x) : FAR), (t) => t.s === 0 && cx(t) > 0);
    panel('bouclierAR', (v, sf) => (sf === 0 ? smax(0.03, v.y - yBR(v.x), v.x + s.wb + 0.02) : FAR), (t) => t.s === 0 && cx(t) < -s.wb);

    if (d.rear === 'benne') this.bed(skin);
    this.emit(skin);
    this.finish(skin, { aF, aR, low });
    this.marks = {
      hinge,
      pillarB: d.pillarB,
      belt: s.sh[2],
      roof: s.H,
      floor: s.gc,
      hoodY: s.sh[1] + s.hood,
      hoodHinge: [s.cowl + 0.06, S.spine(s.cowl + 0.06)],
      hoodEnd: [S.xf - 0.2, S.spine(S.xf - 0.2)],
      trunkHinge: d.rear === 'hayon' ? [s.roofEnd - 0.02, S.roofY(s.roofEnd) - 0.01] : d.rear === 'benne' ? [S.xr + 0.05, low] : [s.back - 0.04, S.spine(s.back - 0.04)],
      trunkEnd: d.rear === 'hayon' ? [S.xr + 0.04, low] : d.rear === 'benne' ? [S.xr + 0.05, rearTop] : [S.xr + 0.03, rearTop],
    };
    for (const [k, b] of this.bins) {
      if (b.empty) continue;
      const [part, mat, sd] = k.split('|') as [PartId, MatId, string];
      this.pieces.push({ part, mat, side: Number(sd) as -1 | 0 | 1, geo: b.geometry() });
    }
  }

  bin(part: PartId, mat: MatId, sd: -1 | 0 | 1): Builder {
    const k = `${part}|${mat}|${sd}`;
    let b = this.bins.get(k);
    if (!b) this.bins.set(k, (b = new Builder()));
    return b;
  }

  /** Ajoute une géométrie des deux côtés de la voiture. */
  both(part: PartId, mat: MatId, g: THREE.BufferGeometry): void {
    const b = new Builder();
    b.add(g);
    this.join(this.bin(part, mat, 1), b);
    this.join(this.bin(part, mat, -1), b.mirror());
  }

  private join(to: Builder, b: Builder): void {
    const o = to.pos.length / 3;
    for (const q of b.pos) to.pos.push(q);
    for (const q of b.nor) to.nor.push(q);
    for (const q of b.uv) to.uv.push(q);
    for (const i of b.idx) to.idx.push(o + i);
  }

  /** Triangles de la peau, triés par pièce et par matière. */
  private emit(skin: Skin): void {
    const name: Record<string, MatId> = { shield: 'glass', rearglass: 'glass', sideglass: 'glass', 'nid*': 'nid', 'mesh*': 'mesh', 'black*': 'black' };
    const sets = new Map<string, Tri[]>();
    for (const t of skin.t) {
      if (t.mat === 'none') continue;
      const k = `${t.part.replace('?', '')}|${t.mat}`;
      let l = sets.get(k);
      if (!l) sets.set(k, (l = []));
      l.push(t);
    }
    for (const [k, list] of sets) {
      const [part, raw] = k.split('|') as [PartId, string];
      const sunk = raw.endsWith('*');
      const optic = raw === 'lens' || raw === 'lensR';
      const depth = sunk ? 0.03 : 0;
      const b = new Builder();
      const map = new Map<number, number>();
      const put = (i: number): number => {
        let q = map.get(i);
        if (q === undefined) {
          const v = skin.v[i];
          q = b.vert(v.x - v.nx * depth, v.y - v.ny * depth, v.z - v.nz * depth, v.nx, v.ny, v.nz, raw === 'shield' ? v.z : v.a, raw === 'shield' ? v.v : v.y);
          map.set(i, q);
        }
        return q;
      };
      for (const t of list) b.tri(put(t.a), put(t.b), put(t.c));
      const sided = part !== 'capot' && part !== 'coffre' && raw !== 'shield' && raw !== 'rearglass';
      const mat = name[raw] ?? (raw as MatId);
      const tag = raw === 'shield' ? 'glass' : mat;
      if (raw === 'shield') this.shield.push(b, b.mirror());
      else if (sided) {
        this.join(this.bin(part, tag, 1), b);
        this.join(this.bin(part, tag, -1), b.mirror());
      } else {
        this.join(this.bin(part, tag, 0), b);
        this.join(this.bin(part, tag, 0), b.mirror());
      }
      // parois des ouvertures en creux et boîtier des optiques
      if (sunk || optic) this.recess(skin, (t) => t.mat === raw && t.part === part, part, optic ? 0.055 : depth, optic, raw === 'lensR');
    }
  }
  /** Pare-brise, d'un seul tenant (il se fissure et la pluie y ruisselle). */
  private readonly shield: Builder[] = [];
  get windshield(): THREE.BufferGeometry {
    const b = new Builder();
    for (const q of this.shield) this.join(b, q);
    return b.geometry();
  }

  /** Parois d'une ouverture, enfoncées vers l'intérieur ; pour une optique : boîtier, signature lumineuse et modules. */
  private recess(skin: Skin, where: (t: Tri) => boolean, part: PartId, depth: number, optic: boolean, rear: boolean): void {
    const wall = new Builder();
    for (const [i, j] of skin.border(where)) {
      const p = skin.v[i];
      const q = skin.v[j];
      if (Math.abs(p.z) < 1e-6 && Math.abs(q.z) < 1e-6) continue;
      const e = V(q).sub(V(p));
      const n = N(p).cross(e).normalize();
      const pi = V(p).addScaledVector(N(p), -depth);
      const qi = V(q).addScaledVector(N(q), -depth);
      wall.quad([V(p), pi, qi, V(q)], n);
      wall.quad([V(q), qi, pi, V(p)], n.clone().negate());
    }
    const mat: MatId = optic ? 'housing' : 'trim';
    this.join(this.bin(part, mat, 1), wall);
    this.join(this.bin(part, mat, -1), wall.mirror());
    if (!optic) return;
    // fond du boîtier
    const floor = new Builder();
    const map = new Map<number, number>();
    const put = (i: number): number => {
      let q = map.get(i);
      if (q === undefined) {
        const v = skin.v[i];
        q = floor.vert(v.x - v.nx * depth, v.y - v.ny * depth, v.z - v.nz * depth, v.nx, v.ny, v.nz, v.a, v.y);
        map.set(i, q);
      }
      return q;
    };
    for (const t of skin.t) if (where(t)) floor.tri(put(t.a), put(t.b), put(t.c));
    this.join(this.bin(part, 'housing', 1), floor);
    this.join(this.bin(part, 'housing', -1), floor.mirror());
    void rear;
  }

  /** Signature lumineuse : tubes et modules dessinés dans la forme de l'optique. */
  private lights(l: Lamp, rear: boolean): void {
    const S = this.surface;
    const part: PartId = 'caisse';
    const at = (u: number, w: number, depth: number): THREE.Vector3 => {
      const a = l.a[0] + (l.a[1] - l.a[0]) * u;
      // la hauteur est mesurée depuis l'épaule : on la cherche en deux passes
      let y = S.shoulder(rear ? S.xr : S.xf) + l.d[0];
      let p = S.onLower(a, y, rear);
      for (let k = 0; k < 3; k++) {
        y = S.shoulder(p.x) + l.d[0] + (l.d[1] - l.d[0]) * w + (l.slant ?? 0) * u;
        p = S.onLower(a, y, rear);
      }
      return V(p).addScaledVector(N(p), -depth);
    };
    const tube = (pts: [number, number][], r: number, mat: MatId, depth = 0.022, closed = false): void => {
      const c = new THREE.CatmullRomCurve3(pts.map(([u, w]) => at(u, w, depth)), closed, 'centripetal', 0.4);
      this.both(part, mat, new THREE.TubeGeometry(c, Math.max(10, pts.length * 7), r, 8, closed));
    };
    const poly = SHAPES[l.shape];
    const cu = poly.reduce((q, p) => q + p[0], 0) / poly.length;
    const cw = poly.reduce((q, p) => q + p[1], 0) / poly.length;
    const inside = (k: number): [number, number][] => poly.map(([u, w]) => [cu + (u - cu) * k, cw + (w - cw) * k]);
    const led: MatId = rear ? 'ledR' : 'led';
    const H = l.d[1] - l.d[0];
    const r = Math.min(0.0065, H * 0.07);
    const W = l.a[1] - l.a[0];
    const lowEdge = inside(0.8).filter((p) => p[1] <= cw + 0.12).sort((a, b) => a[0] - b[0]);
    const topEdge = inside(0.8).filter((p) => p[1] >= cw - 0.05).sort((a, b) => a[0] - b[0]);
    if (l.led === 'contour') tube(inside(0.82), r, led, 0.02, true);
    else if (l.led === 'barre') tube([[l.a[0] < 0.05 ? -0.02 : 0.08, 0.5], [0.5, 0.48], [0.92, 0.55]], r * 1.3, led);
    else if (l.led === 'double') {
      tube(lowEdge.length > 1 ? lowEdge : [[0.1, 0.25], [0.9, 0.25]], r, led);
      tube(topEdge.length > 1 ? topEdge : [[0.1, 0.8], [0.9, 0.8]], r, led);
    } else if (l.led === 'anneau') {
      const k = H / W;
      const R = 0.36;
      const n = 16;
      const c: [number, number] = [cu, cw];
      tube(Array.from({ length: n }, (_, i) => [c[0] + R * Math.min(k, 1) * Math.cos((i / n) * 6.2832) * (k < 1 ? 1 : 1), c[1] + R * Math.sin((i / n) * 6.2832) * Math.min(1 / k, 1)] as [number, number]), r * 1.1, led, 0.02, true);
    } else if (l.led === 'virgule') tube([...(topEdge.length > 1 ? topEdge : [[0.1, 0.8], [0.9, 0.8]] as [number, number][]), [0.86, 0.35]], r, led);
    else if (l.led === 'croix') {
      for (const [u, w] of [[0.3, 0.5], [0.62, 0.52]] as const) for (const s of [-1, 1]) tube([[u - 0.09, w + 0.26 * s], [u, w], [u + 0.09, w - 0.26 * s]], r * 0.8, led);
    }
    if (l.led === 'points' || rear) {
      const n = l.led === 'points' ? 6 : 0;
      for (let i = 0; i < n; i++) {
        const u = 0.14 + (0.72 * i) / (n - 1);
        this.both(part, led, new THREE.SphereGeometry(Math.min(0.012, H * 0.12), 12, 8).translate(...(at(u, cw, 0.024).toArray() as [number, number, number])));
      }
    }
    // feux : lentilles, réflecteurs et clignotant
    const n = l.modules ?? 2;
    const R = Math.min(0.036, H * 0.32, (W * 0.36) / Math.max(n, 1));
    for (let i = 0; i < n; i++) {
      const u = n === 1 ? cu : 0.26 + (0.46 * i) / (n - 1);
      const p = at(u, cw - 0.02, 0.034);
      const q = at(u, cw - 0.02, 0.06);
      const dir = new THREE.Vector3(rear ? -1 : 1, 0, 0.12).normalize();
      if (rear) continue;
      const ring = new THREE.TorusGeometry(R, R * 0.13, 10, 28);
      ring.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir)).translate(p.x, p.y, p.z);
      this.both(part, 'chrome', ring);
      const ball = new THREE.SphereGeometry(R * 0.9, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2);
      ball.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)).translate(q.x + dir.x * 0.012, q.y, q.z);
      this.both(part, 'projector', ball);
    }
    tube([[0.94, 0.28], [0.95, 0.5], [0.94, 0.72]].map(([u, w]) => [cu + (u - cu) * 0.9, cw + (w - cw) * 0.8] as [number, number]), r * 1.1, 'amber', 0.026);
  }

  /** Benne : le dessus est ouvert entre la cabine et le hayon, on y pose un bac. */
  private bed(skin: Skin): void {
    const S = this.surface;
    const s = S.s;
    const zi = S.half - Math.max(s.hipF, s.hipR) - s.lean - s.fillet * 1.25 - 0.035;
    const x0 = s.back - 0.03;
    const x1 = S.xr + 0.09;
    const f = (v: Vtx): number => smax(0.02, Math.abs(v.z) - zi, v.x - x0, x1 - v.x);
    const zone = (t: Tri): boolean => t.s === 1 && skin.v[t.a].x < s.back + 0.1;
    skin.refine(f, 0.03, zone, 2);
    skin.cut(f, zone, (t) => (t.mat = 'none'));
    const floor = Math.max(s.gc + 0.32, 2 * s.rR + 0.04);
    const top = (x: number): number => S.shoulder(x) + 0.004;
    const b = this.bin('caisse', 'trim', 0);
    const P = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
    b.quad([P(x1, floor, zi), P(x0, floor, zi), P(x0, floor, -zi), P(x1, floor, -zi)], P(0, 1, 0));
    for (const z of [zi, -zi]) b.quad([P(x0, floor, z), P(x1, floor, z), P(x1, top(x1), z), P(x0, top(x0), z)], P(0, 0, -Math.sign(z)));
    b.quad([P(x0, floor, -zi), P(x0, floor, zi), P(x0, top(x0), zi), P(x0, top(x0), -zi)], P(-1, 0, 0));
    b.quad([P(x1, floor, zi), P(x1, floor, -zi), P(x1, top(x1) - 0.01, -zi), P(x1, top(x1) - 0.01, zi)], P(1, 0, 0));
    for (let i = 0; i < 9; i++) {
      // nervures du plancher
      const z = -zi * 0.86 + (zi * 1.72 * i) / 8;
      const g = new THREE.BoxGeometry(x0 - x1 - 0.06, 0.014, 0.05).translate((x0 + x1) / 2, floor + 0.007, z);
      b.add(g);
    }
    // passages de roue
    for (const z of [zi, -zi]) b.add(new THREE.BoxGeometry(2 * s.archR + 0.06, Math.max(0.05, 2 * s.rR + 0.1 - floor), 0.2).translate(-s.wb, floor + 0.5 * Math.max(0.05, 2 * s.rR + 0.1 - floor), z * (1 - 0.1 / zi)));
  }

  private finish(skin: Skin, o: { aF: (v: Vtx) => number; aR: (v: Vtx) => number; low: number }): void {
    const { d, surface: S } = this;
    const s = S.s;
    void o;
    this.lights(d.lamp, false);
    this.lights(d.tail, true);

    // ---- passages de roue : lèvre rentrante et coquille
    for (const [x0, Ra, R] of [[0, s.archF, s.rF], [-s.wb, s.archR, s.rR]] as const) {
      const rim = skin.border((t) => t.s === 0 && t.mat === 'none').filter(([i, j]) => Math.abs(skin.v[i].x - x0) < Ra + 0.1 && Math.abs(skin.v[j].x - x0) < Ra + 0.1);
      const lip = new Builder();
      const clad = (d.clad ?? 0) >= 2;
      for (const [i, j] of rim) {
        const p = skin.v[i];
        const q = skin.v[j];
        if (p.y < S.bottom(p.x) + 0.004 && q.y < S.bottom(q.x) + 0.004) continue;
        const c = new THREE.Vector3(x0, R, p.z);
        const n = c.clone().sub(V(p)).setZ(0).normalize();
        const a = V(p);
        const b = V(q);
        const ai = a.clone().setZ(p.z - 0.13);
        const bi = b.clone().setZ(q.z - 0.13);
        lip.quad([a, b, bi, ai], n);
      }
      this.join(this.bin('caisse', clad ? 'trim' : 'well', 1), lip);
      this.join(this.bin('caisse', clad ? 'trim' : 'well', -1), lip.mirror());
      // coquille : un demi-cylindre ouvert vers le bas, et son fond ; sous une aile basse elle s'aplatit
      const zw = S.half - 0.36;
      const top = Math.min(1, (S.topY(x0, S.half - 0.4, S.edgeAt(x0)) - 0.035 - R) / (Ra + 0.03));
      const shell = new THREE.CylinderGeometry(Ra + 0.03, Ra + 0.03, 0.42, 32, 1, true, Math.PI / 2 - 0.1, Math.PI + 0.2).rotateX(Math.PI / 2).scale(1, top, 1).translate(x0, R, zw);
      this.both('caisse', 'well', shell);
      this.both('caisse', 'well', new THREE.CircleGeometry(Ra + 0.03, 32, -0.1, Math.PI + 0.2).scale(1, top, 1).translate(x0, R, zw - 0.21));
    }

    // ---- dessous
    const row = S.lower.p.slice(0, S.lower.cols);
    const under = new Builder();
    for (let i = 0; i < row.length - 1; i++) {
      const p = row[i];
      const q = row[i + 1];
      const yp = p.y + 0.01;
      const yq = q.y + 0.01;
      under.quad([new THREE.Vector3(p.x, yp, p.z), new THREE.Vector3(q.x, yq, q.z), new THREE.Vector3(q.x, yq, 0), new THREE.Vector3(p.x, yp, 0)], new THREE.Vector3(0, -1, 0));
    }
    this.join(this.bin('caisse', 'under', 1), under);
    this.join(this.bin('caisse', 'under', -1), under.mirror());

    // ---- rétroviseurs, poignées
    const my = s.sh[2] + 0.085;
    const mx = s.cowl - 0.2;
    const base = S.onSide(mx, s.sh[2] - 0.02);
    const k = d.mirror ?? 1;
    const pod = new THREE.SphereGeometry(1, 28, 18);
    pod.scale(0.062 * k, 0.062 * k, 0.108 * k).translate(mx + 0.02, my, base.z + 0.115 * k);
    const pp = pod.getAttribute('position');
    for (let i = 0; i < pp.count; i++) if (pp.getX(i) < mx + 0.005) pp.setX(i, mx + 0.005);
    pod.computeVertexNormals();
    this.both('porte', 'shell', pod);
    this.both('porte', 'mirror', new THREE.CircleGeometry(1, 28).scale(0.093 * k, 0.05 * k, 1).rotateY(-Math.PI / 2).translate(mx + 0.002, my, base.z + 0.115 * k));
    // pied : du haut de la portière jusqu'à la coque
    const foot = [new THREE.Vector3(mx + 0.04, s.sh[2] - 0.05, S.onSide(mx + 0.04, s.sh[2] - 0.05).z - 0.012), new THREE.Vector3(mx + 0.034, s.sh[2] + 0.015, base.z + 0.012), new THREE.Vector3(mx + 0.022, my - 0.02, base.z + 0.075)];
    this.both('porte', 'black', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(foot), 14, 0.0145 * Math.sqrt(k), 10));
    const handle = (x: number, part: PartId): void => {
      const y = S.shoulder(x) - 0.105;
      const p = S.onSide(x, y);
      const g = new THREE.CapsuleGeometry(0.011, 0.15, 6, 14).rotateZ(Math.PI / 2).scale(1, 1, 0.8).translate(x, y, p.z + 0.018);
      this.both(part, 'paint', g);
      for (const q of [-0.07, 0.07]) this.both(part, 'black', new THREE.CylinderGeometry(0.008, 0.01, 0.03, 10).rotateX(Math.PI / 2).translate(x + q, y, p.z + 0.004));
    };
    handle(d.pillarB + 0.17, 'porte');
    if (d.doors === 4) handle((d.pillarC ?? 0) + 0.2, 'porteAR');

    // ---- barres de calandre
    for (const q of [d.grille, d.intake]) if (q && (q.fill === 'barres' || q.fill === 'lames')) this.slats(q);

    // ---- plaques
    for (const rear of [false, true]) {
      const HR = s.sh[4] - s.gc;
      const y = rear ? s.gc + HR * (d.plate ?? ((d.bumper ?? 0.5) + (d.rear === 'coffre' || d.rear === 'cabriolet' ? 0.2 : 0.13))) : Math.max(s.gc + (s.sh[0] - s.gc) * (d.plateF ?? 0.26), S.bottom(S.xf) + 0.085);
      // posée à plat sur la tôle : inclinée comme elle, juste devant le point le plus saillant derrière elle
      const sg = rear ? -1 : 1;
      const at = (dy: number, a: number): number => S.onLower(a, y + dy, rear).x * sg;
      const tilt = clamp((at(0.055, 0.001) - at(-0.055, 0.001)) / 0.11, -0.5, 0.5);
      let x = -Infinity;
      for (const dy of [-0.055, -0.02, 0.02, 0.055]) for (const a of [0.001, 0.13, 0.26]) x = Math.max(x, at(dy, a) - tilt * dy);
      x = (x + 0.007) * sg;
      const angle = -Math.atan(tilt) * sg;
      const g = new THREE.BoxGeometry(0.01, 0.112, 0.526).rotateZ(angle).translate(x, y, 0);
      this.bin(rear ? 'bouclierAR' : 'bouclierAV', 'black', 0).add(g);
      this.plates.push({ rear, x: x + 0.0056 * sg, y, angle });
    }

    if (d.spoiler) this.spoiler(d.spoiler);
    if (d.rear === 'cabriolet') this.header();
    this.extras();
    if (d.bars) this.bars(d.bars);
  }

  /** Barres horizontales ou lames verticales d'une calandre, posées dans son creux. */
  private slats(q: Grille): void {
    const S = this.surface;
    const s = S.s;
    const HF = s.sh[0] - s.gc;
    const y0 = s.gc + HF * q.y[0];
    const y1 = s.gc + HF * q.y[1];
    const mat: MatId = q.frame === 'chrome' ? 'chrome' : 'black';
    const shape = q.shape === 'aucune' || q.shape === 'double' ? null : GRILLES[q.shape];
    if (!shape) return;
    const f = polygon(shape.map(([a, w]) => [a * q.w, y0 + (y1 - y0) * w] as [number, number]), 0.018);
    const strip = (pts: [number, number][], r: number): void => {
      const p = pts.filter(([a, y]) => f(a, y) < -0.004).map(([a, y]) => {
        const v = S.onLower(a, y);
        return V(v).addScaledVector(N(v), -0.016);
      });
      if (p.length < 3) return;
      const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p), Math.min(p.length * 2, 26), r, 5);
      this.both('caisse', mat, g);
    };
    if (q.fill === 'barres') {
      const n = Math.max(2, Math.round((y1 - y0) / 0.042));
      for (let i = 0; i < n; i++) {
        const y = y0 + ((y1 - y0) * (i + 0.5)) / n;
        strip(Array.from({ length: 15 }, (_, k) => [(q.w * k) / 14, y] as [number, number]), 0.0065);
      }
    } else {
      const n = Math.max(3, Math.round(q.w / 0.058));
      for (let i = 0; i < n; i++) {
        const a = (q.w * (i + 0.5)) / n;
        strip(Array.from({ length: 9 }, (_, k) => [a, y0 + ((y1 - y0) * k) / 8] as [number, number]), 0.0085);
      }
    }
  }

  /** Emplacements des plaques d'immatriculation (l'image est posée par le rendu). */
  readonly plates: { rear: boolean; x: number; y: number; angle: number }[] = [];

  private spoiler(kind: NonNullable<Design['spoiler']>): void {
    const { d, surface: S } = this;
    const s = S.s;
    const hatch = d.rear === 'hayon';
    /** Volume tendu entre un dessus et un dessous : `f(u, w)` donne x, dessus, dessous ; u de l'avant vers l'arrière, w de −1 à 1. */
    const loft = (f: (u: number, w: number) => [number, number, number], half: number, mat: MatId): void => {
      const nu = 9;
      const nw = 26;
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      for (let j = 0; j <= nw; j++) {
        const w = -1 + (2 * j) / nw;
        const ring: [number, number][] = [];
        for (let i = 0; i <= nu; i++) {
          const [x, top] = f(i / nu, w);
          ring.push([x, top]);
        }
        for (let i = nu; i >= 0; i--) {
          const [x, , low] = f(i / nu, w);
          ring.push([x, low]);
        }
        for (const [x, y] of ring) {
          pos.push(x, y, w * half);
          uv.push(w * half * 5, x * 5);
        }
      }
      const m = 2 * (nu + 1);
      for (let j = 0; j < nw; j++)
        for (let i = 0; i < m; i++) {
          const q = (i + 1) % m;
          const [a0, a1, b0, b1] = [j * m + i, j * m + q, (j + 1) * m + i, (j + 1) * m + q];
          idx.push(a0, a1, b0, a1, b1, b0);
        }
      for (const j of [0, nw]) for (let i = 1; i < m - 1; i++) idx.push(j * m, j ? j * m + i + 1 : j * m + i, j ? j * m + i : j * m + i + 1);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      // arêtes vives : chaque face garde sa normale au-delà de 40°
      const flat = g.toNonIndexed();
      flat.computeVertexNormals();
      this.bin('coffre', mat, 0).add(flat);
    };
    const roofHalf = S.half - Math.max(s.hipF, s.hipR) - s.lean - s.ledge - s.tumble - 0.05;
    const roof = (x: number, z: number): number => S.roofY(clamp(x, s.roofEnd, s.header)) - s.crown * Math.min(1, (z / S.half) ** 2 * 1.6);
    const deck = (x: number, z: number): number => S.topY(x, z, S.edgeAt(x));
    const plane = (x: number, y: number, half: number, chord: number, tilt: number): void =>
      loft((u, w) => {
        const thick = 0.045 * Math.sqrt(Math.max(u, 0)) * (1 - u) * 1.7 + 0.004;
        const sag = 0.02 * w * w;
        return [x - chord * u, y + tilt * u - sag + 0.006, y + tilt * u - sag + 0.006 - thick];
      }, half, 'carbon');
    const plate = (x0: number, x1: number, y0: number, y1: number, z: number, lean = 0): void => {
      const q = new THREE.Shape([new THREE.Vector2(x0, y1), new THREE.Vector2(x1, y1), new THREE.Vector2(x1 + lean, y0), new THREE.Vector2(x0 + lean, y0)]);
      this.bin('coffre', 'carbon', 0).add(new THREE.ExtrudeGeometry(q, { depth: 0.012, bevelEnabled: false }).translate(0, 0, z - 0.006));
    };
    if (kind === 'aileron') {
      const half = (hatch ? 0.92 * roofHalf : 0.8 * S.half);
      const chord = hatch ? 0.24 : 0.3;
      const x = hatch ? s.roofEnd + 0.07 : S.xr + 0.33;
      const y = hatch ? roof(s.roofEnd, 0) + 0.1 : S.spine(S.xr + 0.3) + 0.21;
      plane(x, y, half, chord, 0.035);
      for (const z of [-0.5, 0.5]) {
        const zz = z * (hatch ? half : 0.86);
        const foot = hatch ? roof(x, zz) : deck(S.xr + 0.34, zz);
        plate(x - chord * 0.3, x - chord * 0.72, foot - 0.02, y - 0.012, zz, hatch ? 0.02 : 0.12);
      }
      for (const z of [-half, half]) plate(x + 0.012, x - chord - 0.018, y - (hatch ? 0.05 : 0.085), y + 0.055, z);
      return;
    }
    const lip = kind === 'lèvre';
    const mat: MatId = lip ? 'carbon' : hatch ? 'roof' : 'paint';
    if (hatch) {
      // prolongement du pavillon au-dessus de la lunette
      const L = lip ? 0.1 : 0.19;
      loft((u, w) => {
        const x = s.roofEnd + 0.07 - (L + 0.07) * u + 0.05 * w * w * u;
        const y = roof(x, w * roofHalf) + 0.004 + (lip ? 0.008 : 0.016) * u;
        return [x, y, y - 0.006 - 0.034 * Math.sin(Math.PI * Math.min(u * 1.25, 1)) * (lip ? 0.6 : 1) - 0.004];
      }, roofHalf, mat);
      return;
    }
    // malle : l'arête arrière se relève, comme une queue de canard
    const L = lip ? 0.16 : 0.27;
    const H = lip ? 0.03 : 0.062;
    const half = Math.max(0.35, 0.93 * Math.min(S.edgeAt(S.xr + 0.22), S.edgeAt(S.xr + 0.3)));
    loft((u, w) => {
      const back = S.xr + 0.055 + 0.13 * w * w;
      const x = back + L * (1 - u);
      const base = deck(x, w * half);
      return [x, base + 0.003 + H * Math.pow(u, 1.7) * (1 - 0.45 * w ** 4), base - 0.012];
    }, half, mat);
  }

  /** Voiture découverte : le cadre de pare-brise, seul debout, et deux arceaux derrière les sièges. */
  private header(): void {
    const { d, surface: S } = this;
    const g = S.glass;
    const s = S.s;
    const row = (j: number, i: number): THREE.Vector3 => V(g.p[j * g.cols + i]);
    const pillar = (j: number): THREE.Vector3 => {
      for (let i = 2; i < g.cols; i++) if (Math.abs(g.p[j * g.cols + i].nx) <= Math.abs(g.p[j * g.cols + i].nz)) return row(j, i);
      return row(j, 2);
    };
    const up: THREE.Vector3[] = [];
    const jt = g.rows - 1;
    for (let j = 0; j <= jt; j += 3) up.push(pillar(j));
    up.push(pillar(jt));
    const n = up.length;
    let k = 2;
    while (k < g.cols && row(jt, k).z < up[n - 1].z - 0.07) k++;
    const across: THREE.Vector3[] = [];
    for (let i = k; i >= 0; i -= 3) across.push(row(jt, i));
    across.push(row(jt, 0));
    this.both('caisse', 'black', new THREE.TubeGeometry(new THREE.CatmullRomCurve3([...up, ...across]), 70, 0.019, 10));
    if (d.doors === 2) {
      const x = Math.max(s.back + 0.12, d.pillarB + 0.02);
      const y = S.shoulder(x);
      const c = new THREE.CatmullRomCurve3([[-0.17, -0.12], [-0.165, 0.06], [-0.1, 0.13], [0.1, 0.13], [0.165, 0.06], [0.17, -0.12]].map(([z, h]) => new THREE.Vector3(x, y + h, 0.36 + z)));
      this.both('caisse', 'black', new THREE.TubeGeometry(c, 34, 0.02, 10));
    }
  }

  /** Prises d'air, roue de secours, marchepieds, ouïes du capot moteur. */
  private extras(): void {
    const { d, surface: S } = this;
    const s = S.s;
    if (d.scoop) {
      const roof = d.scoop === 'toit';
      const x = roof ? s.header - 0.32 : lerpTo(s.cowl, s.fo, 0.42);
      const y = roof ? S.roofY(x) : S.topY(x, 0, S.edgeAt(x));
      const [L, H, W] = roof ? [0.62, 0.1, 0.15] : [0.5, 0.06, 0.24];
      const g = new THREE.BoxGeometry(L, H, 2 * W, 14, 3, 10);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i) / L + 0.5; // 0 arrière, 1 avant (bouche)
        const w = p.getZ(i) / W;
        const k = Math.sin(clamp(u * 1.25, 0, 1) * Math.PI * 0.5) ** 1.3 * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(w), 4)) * 0.92 + 0.08);
        const xx = x + (u - 0.5) * L;
        const base = roof ? S.roofY(Math.max(xx, s.roofEnd)) - 0.01 : S.topY(xx, p.getZ(i), S.edgeAt(xx)) - 0.012;
        p.setXYZ(i, xx, base + (p.getY(i) / H + 0.5) * (H * k + 0.012), p.getZ(i) * (0.55 + 0.45 * u));
      }
      g.computeVertexNormals();
      const part: PartId = roof ? 'caisse' : 'capot';
      this.bin(part, 'paint', 0).add(g);
      this.bin(part, 'nid', 0).add(new THREE.PlaneGeometry(2 * W * 0.84, H * 0.72).rotateY(Math.PI / 2).translate(x + L / 2 + 0.002, y + H * 0.42, 0));
    }
    if (d.louvers) {
      const x0 = s.back - 0.12;
      const x1 = S.xr + 0.16;
      const n = Math.max(3, Math.round((x0 - x1) / 0.085));
      for (let i = 0; i < n; i++) {
        const x = x0 + ((x1 - x0) * (i + 0.5)) / n;
        const w = 0.42 * (1 - 0.25 * (i / n));
        const g = new THREE.BoxGeometry(0.055, 0.008, 2 * w, 1, 1, 12);
        const p = g.getAttribute('position');
        for (let k = 0; k < p.count; k++) p.setXYZ(k, x + p.getX(k), S.topY(x + p.getX(k), p.getZ(k), S.edgeAt(x)) + 0.008 + p.getY(k) - p.getX(k) * 0.22, p.getZ(k));
        g.computeVertexNormals();
        this.bin('coffre', 'black', 0).add(g);
      }
    }
    if (d.steps) {
      const L = s.wb - s.archF - s.archR - 0.24;
      const x = -(s.archF + 0.12 + L / 2);
      this.both('caisse', 'trim', new THREE.CapsuleGeometry(0.042, L, 6, 14).rotateZ(Math.PI / 2).scale(1, 0.7, 1.5).translate(x, s.gc - 0.03, S.half - 0.05));
      for (const e of [-0.36, 0, 0.36]) this.both('caisse', 'trim', new THREE.BoxGeometry(0.05, 0.03, 0.2).translate(x + e * L, s.gc - 0.01, S.half - 0.15));
    }
    if (d.spare) {
      const R = s.rR * 0.96;
      const y = lerpTo(s.gc, s.sh[4], 0.62) + 0.06;
      const x = S.xr - 0.13;
      const b = this.bin('coffre', 'trim', 0);
      b.add(new THREE.TorusGeometry(R - 0.075, 0.082, 14, 44).scale(1, 1, 1.35).rotateY(Math.PI / 2).translate(x, y, 0));
      b.add(new THREE.CylinderGeometry(0.07, 0.09, 0.14, 20).rotateZ(Math.PI / 2).translate(x + 0.08, y, 0));
      this.bin('coffre', 'paint', 0).add(new THREE.CylinderGeometry(R - 0.09, R - 0.07, 0.05, 40).rotateZ(Math.PI / 2).translate(x - 0.07, y, 0));
    }
  }

  private bars(kind: NonNullable<Design['bars']>): void {
    const S = this.surface;
    const s = S.s;
    const z = S.half - Math.max(s.hipF, s.hipR) - s.lean - s.ledge - s.tumble - 0.12;
    const x0 = s.header - 0.18;
    const x1 = s.roofEnd + 0.1;
    const pts = [0, 0.12, 0.5, 0.88, 1].map((t) => {
      const x = x0 + (x1 - x0) * t;
      return new THREE.Vector3(x, S.roofY(x) - s.crown * 0.6 + (t === 0 || t === 1 ? 0.0 : 0.045), z);
    });
    this.both('caisse', 'black', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.013, 8));
    if (kind === 'galerie') {
      const b = this.bin('caisse', 'trim', 0);
      const y = S.roofY((x0 + x1) / 2) + 0.1;
      const L = x0 - x1 - 0.1;
      const c = (x0 + x1) / 2;
      for (const q of [-1, 1]) b.add(new THREE.BoxGeometry(L, 0.045, 0.03).translate(c, y, q * z));
      for (let i = 0; i <= 6; i++) b.add(new THREE.BoxGeometry(0.03, 0.02, 2 * z).translate(c - L / 2 + (L * i) / 6, y - 0.014, 0));
      for (const q of [-1, 1]) for (const e of [-0.4, 0, 0.4]) b.add(new THREE.BoxGeometry(0.03, 0.09, 0.02).translate(c + e * L, y - 0.05, q * z));
    }
  }
}

const lerpTo = (a: number, b: number, t: number): number => a + (b - a) * t;
