import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import type { ChassisState } from './corner';
import { MATTER, beamForce, crushForce, foldHalfLength, type Matter } from './materials';
import { clamp } from './math';
import { FLAT, type Prop, type Terrain } from './world';

export type Region = 'avant' | 'arrière' | 'gauche' | 'droite' | 'toit' | 'capot' | 'coffre' | 'plancher';
export type PanelId = 'porteG' | 'porteD' | 'capot' | 'coffre';

/** Pièce de structure : elle s'écrase en accordéon (tube poussé en bout) ou plie (poutre poussée au milieu). */
export interface Member {
  id: string;
  label: string;
  matter: Matter;
  b: number; // côté du profilé (m)
  t: number; // épaisseur (m)
  kind: 'axial' | 'poutre';
  a: [number, number, number]; // extrémité côté choc
  z: [number, number, number]; // extrémité côté habitacle
  region: Region;
  start: number; // écrasement de la peau avant que la pièce travaille (m)
  end: number; // écrasement où la pièce est entièrement tassée
  force: number; // effort moyen (N)
  fold: number; // longueur d'un pli complet (m)
}

interface Node {
  p: Vector3;
  /** Normale sortante de la peau (boucliers et flancs). */
  out: Vector3 | null;
  region: Region;
  skin0: number; // effort qui commence à marquer la peau (N)
  skin1: number; // effort supplémentaire quand la peau est bien enfoncée (N)
  skinD: number; // enfoncement où skin1 est atteint (m)
  give: number; // enfoncement élastique (il disparaît tout seul) avant la première marque (m)
  max: number; // course avant le noyau rigide (moteur, habitacle)
  panel: PanelId | null;
  mem: { m: Member; share: number }[];
}

/** Roue vue par le calcul de choc. */
export interface WheelContact {
  hub: Vector3;
  axle: Vector3;
  fwd: Vector3;
  radius: number;
  width: number;
}

const mirror = (z: number): Region => (z < 0 ? 'gauche' : 'droite');

/** Silhouette de la caisse en vue de dessus : avant et arrière arrondis (relevés sur le modèle 3D). */
const frontX = (z: number): number => 2.22 - 0.5 * Math.pow(Math.min(Math.abs(z), 1), 3.5);
const rearX = (z: number): number => -2.38 + 0.35 * Math.pow(Math.min(Math.abs(z), 1), 3.5);

function buildMembers(): Member[] {
  const out: Member[] = [];
  const axial = (id: string, label: string, matter: Matter, b: number, t: number, a: Member['a'], z: Member['z'], region: Region, start: number, end = 9): void => {
    out.push({ id, label, matter, b, t, kind: 'axial', a, z, region, start, end, force: crushForce(matter, b, t), fold: 2 * foldHalfLength(b, t) });
  };
  const beam = (id: string, label: string, matter: Matter, b: number, h: number, t: number, a: Member['a'], z: Member['z'], region: Region, start = 0.03): void => {
    const L = Math.hypot(a[0] - z[0], a[1] - z[1], a[2] - z[2]);
    out.push({ id, label, matter, b, t, kind: 'poutre', a, z, region, start, end: 9, force: beamForce(matter, b, h, t, L), fold: 0.2 });
  };
  const { hle, bore, tole } = MATTER;
  for (const s of [-1, 1]) {
    const c = s < 0 ? 'G' : 'D';
    axial(`crashbox${c}`, 'Absorbeur de choc', tole, 0.07, 0.0022, [2.1, -0.05, 0.46 * s], [1.93, -0.05, 0.46 * s], 'avant', 0.03, 0.17);
    axial(`longeron${c}`, 'Longeron avant', hle, 0.08, 0.002, [1.93, -0.05, 0.46 * s], [0.72, -0.12, 0.44 * s], 'avant', 0.17);
    axial(`berceau${c}`, 'Berceau', hle, 0.06, 0.0017, [1.9, -0.25, 0.4 * s], [0.75, -0.27, 0.36 * s], 'avant', 0.22);
    axial(`doublure${c}`, 'Doublure d’aile', tole, 0.05, 0.0013, [1.8, 0.2, 0.7 * s], [0.62, 0.32, 0.72 * s], 'avant', 0.24);
    axial(`longeronAR${c}`, 'Longeron arrière', hle, 0.08, 0.0022, [-2.24, -0.05, 0.5 * s], [-1.05, -0.12, 0.5 * s], 'arrière', 0.08);
    for (const [i, x] of [[1, 0.12], [2, -0.42]] as const) axial(`plancher${i}${c}`, 'Traverse de plancher', hle, 0.06, 0.0017, [x, -0.2, 0.86 * s], [x, -0.24, 0.16 * s], mirror(s), 0.07);
    beam(`bas${c}`, 'Bas de caisse', bore, 0.09, 0.07, 0.0012, [0.82, -0.26, 0.86 * s], [-0.95, -0.26, 0.86 * s], mirror(s), 0.04);
    beam(`barre${c}`, 'Barre de portière', bore, 0.034, 0.034, 0.0022, [0.6, 0.1, 0.86 * s], [-0.7, 0.0, 0.88 * s], mirror(s), 0.03);
    beam(`pied${c}`, 'Pied milieu', bore, 0.07, 0.045, 0.0014, [-0.8, -0.24, 0.84 * s], [-0.72, 0.74, 0.58 * s], mirror(s), 0.03);
    beam(`montant${c}`, 'Montant de pare-brise', bore, 0.045, 0.04, 0.0014, [0.68, 0.42, 0.72 * s], [-0.06, 0.78, 0.56 * s], 'toit', 0.02);
    beam(`brancard${c}`, 'Arceau de toit', hle, 0.05, 0.04, 0.0014, [-0.06, 0.78, 0.56 * s], [-1.35, 0.66, 0.5 * s], 'toit', 0.02);
  }
  axial('moteur', 'Moteur contre le tablier', hle, 0.11, 0.0036, [1.66, -0.05, 0], [1.42, -0.05, 0], 'avant', 0.52);
  beam('traverse', 'Traverse de pare-chocs', bore, 0.09, 0.055, 0.0014, [2.1, -0.05, -0.62], [2.1, -0.05, 0.62], 'avant', 0.03);
  beam('traverseAR', 'Traverse arrière', hle, 0.08, 0.05, 0.0014, [-2.25, -0.05, -0.62], [-2.25, -0.05, 0.62], 'arrière', 0.03);
  beam('pavillon', 'Traverse de toit', hle, 0.06, 0.03, 0.001, [-0.4, 0.8, -0.54], [-0.4, 0.8, 0.54], 'toit', 0.02);
  return out;
}

const span = (a: number, b: number, n: number): number[] => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));

function buildNodes(members: Member[]): Node[] {
  const out: Node[] = [];
  const add = (x: number, y: number, z: number, region: Region, skin0: number, skin1: number, skinD: number, give: number, max: number, panel: PanelId | null = null): void => {
    const n = region === 'avant' || region === 'arrière' ? new Vector3(region === 'avant' ? 1 : -1, 0, 1.6 * Math.sign(z) * Math.pow(Math.abs(z), 2.5)).normalize() : region === 'gauche' || region === 'droite' ? new Vector3(0, 0, Math.sign(z)) : null;
    out.push({ p: new Vector3(x, y, z), out: n, region, skin0, skin1, skinD, give, max, panel, mem: [] });
  };
  // bouclier avant et arrière : peau en polypropylène sur mousse, elle encaisse un choc de parking sans marque
  for (const z of span(-0.96, 0.96, 11)) {
    for (const [y, dx] of [[-0.24, -0.06], [-0.04, 0], [0.14, -0.07], [0.29, -0.24]] as const) add(frontX(z) + dx, y, z, 'avant', dx === 0 ? 3600 : 1000, dx === 0 ? 0 : 1500, 0.3, dx === 0 ? 0.045 : 0.02, 0.72 + dx);
    for (const [y, dx] of [[-0.22, 0.08], [0, 0], [0.19, 0.02], [0.37, 0.05]] as const) add(rearX(z) + dx, y, z, 'arrière', dx === 0 ? 3600 : 1000, dx === 0 ? 0 : 1400, 0.3, dx === 0 ? 0.045 : 0.02, 0.62 - dx);
  }
  // flancs : tôle de 0,7 mm
  for (const s of [-1, 1])
    for (const x of span(1.6, -1.95, 16)) {
      const flare = 0.05 * Math.exp(-(((x + 1.36) / 0.42) ** 2)) + 0.02 * Math.exp(-(((x - 1.26) / 0.4) ** 2));
      const door = x < 0.72 && x > -0.76;
      const panel: PanelId | null = door ? (s < 0 ? 'porteG' : 'porteD') : null;
      for (const [y, w] of [[-0.27, 0.93], [-0.05, 0.98], [0.17, 0.965], [0.35, 0.89]] as const) add(x, y, s * (w + flare), mirror(s), 800, 2600, 0.18, 0.008, 0.38, y > -0.2 ? panel : null);
      if (x < 0.4 && x > -1.15) add(x, 0.6, s * 0.7, mirror(s), 700, 1500, 0.15, 0.006, 0.2, door ? panel : null);
    }
  for (const x of [-0.05, -0.42, -0.78, -1.15]) for (const z of [-0.5, 0, 0.5]) add(x, x < -1 ? 0.75 : 0.82, z, 'toit', 1500, 4000, 0.12, 0.012, 0.24);
  for (const z of [-0.6, 0, 0.6]) add(0.35, 0.63, z, 'toit', 1200, 1500, 0.1, 0.006, 0.2);
  for (const x of [0.85, 1.15, 1.45, 1.72]) for (const z of [-0.6, -0.2, 0.2, 0.6]) add(x, 0.43 - 0.1 * (x - 0.85), z, 'capot', 700, 1800, 0.12, 0.01, 0.2, Math.abs(z) < 0.5 ? 'capot' : null);
  for (const x of [-1.6, -1.9, -2.15]) for (const z of [-0.45, 0, 0.45]) add(x, 0.6 - 0.16 * (-1.6 - x), z, 'coffre', 700, 1800, 0.12, 0.01, 0.2, 'coffre');
  for (const z of [-0.8, 0, 0.8]) add(-2.1, 0.74, z, 'coffre', 500, 300, 0.1, 0.02, 0.15);
  for (const x of [1.85, 1.0, 0, -1.0, -1.95]) for (const z of [-0.6, 0, 0.6]) add(x, -0.31, z, 'plancher', 14000, 26000, 0.08, 0.006, 0.09);

  // chaque pièce de structure s'appuie sur les points de peau proches de son axe
  for (const m of members) {
    const near: { n: Node; w: number }[] = [];
    for (const n of out) {
      if (n.region !== m.region) continue;
      let d: number;
      if (m.kind === 'axial') {
        const lat = m.region === 'gauche' || m.region === 'droite' ? n.p.x - m.a[0] : n.p.z - m.a[2];
        d = Math.hypot(n.p.y - m.a[1], lat) / (m.id === 'moteur' ? 0.42 : m.id.startsWith('plancher') ? 0.32 : 0.26);
      }
      else {
        const ax = m.z[0] - m.a[0];
        const ay = m.z[1] - m.a[1];
        const az = m.z[2] - m.a[2];
        const u = clamp(((n.p.x - m.a[0]) * ax + (n.p.y - m.a[1]) * ay + (n.p.z - m.a[2]) * az) / (ax * ax + ay * ay + az * az), 0, 1);
        d = Math.hypot(n.p.x - m.a[0] - ax * u, n.p.y - m.a[1] - ay * u, n.p.z - m.a[2] - az * u) / 0.2;
      }
      if (d < 1) near.push({ n, w: 1 - d });
    }
    const sum = near.reduce((s, q) => s + q.w, 0) || 1;
    // tube : l'effort total se répartit ; poutre : trois points voisins suffisent à la plier
    const k = m.kind === 'axial' ? 1 / sum : 1 / (3 * Math.max(...near.map((q) => q.w), 1e-6));
    for (const q of near) q.n.mem.push({ m, share: q.w * k });
  }
  return out;
}

const tmp = new Vector3();
const inv = new Quaternion();

/**
 * Distance de pénétration d'un point dans un obstacle (> 0 = dedans) et normale sortante. Boîte orientée ou cylindre vertical.
 */
export function penetration(prop: Prop, pos: { x: number; y: number; z: number }, rot: { x: number; y: number; z: number; w: number }, p: Vector3, n: Vector3): number {
  inv.set(-rot.x, -rot.y, -rot.z, rot.w);
  tmp.set(p.x - pos.x, p.y - pos.y, p.z - pos.z).applyQuaternion(inv);
  const [hx, hy, hz] = prop.half;
  if (prop.radius !== undefined) {
    const r = Math.hypot(tmp.x, tmp.z);
    if (r >= prop.radius || Math.abs(tmp.y) >= hy) return 0;
    if (r < 1e-6) n.set(1, 0, 0);
    else n.set(tmp.x / r, 0, tmp.z / r);
    n.applyQuaternion(inv.conjugate());
    return prop.radius - r;
  }
  const dx = hx - Math.abs(tmp.x);
  const dy = hy - Math.abs(tmp.y);
  const dz = hz - Math.abs(tmp.z);
  if (dx <= 0 || dy <= 0 || dz <= 0) return 0;
  if (dx <= dy && dx <= dz) n.set(Math.sign(tmp.x) || 1, 0, 0);
  else if (dy <= dz) n.set(0, Math.sign(tmp.y) || 1, 0);
  else n.set(0, 0, Math.sign(tmp.z) || 1);
  n.applyQuaternion(inv.conjugate());
  return Math.min(dx, dy, dz);
}

/**
 * Poteau contre la peau : un poteau est plus étroit que l'écart entre deux points, il s'appuie donc sur la largeur de tôle que chaque point
 * représente, et la repousse droit vers l'intérieur.
 * @param N normale sortante de la peau au point `p` (repère monde).
 */
function poleDepth(prop: Prop, c: { x: number; y: number; z: number }, p: Vector3, N: Vector3, n: Vector3): number {
  if (Math.abs(p.y - c.y) > prop.half[1]) return 0;
  const h = Math.hypot(N.x, N.z);
  if (h < 0.5) return 0;
  const nx = N.x / h;
  const nz = N.z / h;
  const dx = p.x - c.x;
  const dz = p.z - c.z;
  const side = Math.abs(dx * nz - dz * nx);
  const r = prop.radius!;
  if (side > r + 0.09) return 0;
  const d = dx * nx + dz * nz + Math.sqrt(r * r - Math.min(side, r) ** 2);
  if (d <= 0 || d > 0.35) return 0;
  n.set(-nx, 0, -nz);
  return d;
}

const ZERO = { x: 0, y: 0, z: 0 };
const SUB = 8; // sous-pas du choc : 1 920 calculs par seconde

/**
 * Carrosserie déformable. La peau est découpée en ~280 points reliés aux pièces de structure. Contre un obstacle, chaque point
 * s'enfonce : tant que l'effort reste sous la résistance de la tôle et des longerons, il revient ; au-delà il reste enfoncé
 * et entraîne ses voisins. C'est cette résistance, et elle seule, qui freine la voiture pendant le choc.
 */
export class CrashBody {
  readonly members = buildMembers();
  readonly nodes = buildNodes(this.members);
  /** Déplacement définitif de chaque point (repère châssis, m). */
  readonly u: Float64Array;
  readonly crush: Float64Array;
  /** Peinture frottée (0..1). */
  readonly scratch: Float64Array;
  /** Effort de contact du dernier pas (N). */
  readonly force: Float64Array;
  /** Change à chaque nouvelle déformation (le rendu ne recalcule la tôle que dans ce cas). */
  version = 0;
  /** Énergie absorbée par la tôle depuis la dernière réparation (J). */
  absorbed = 0;
  /** Effort total moyen du dernier pas (N) et son maximum. */
  total = 0;
  /** Relevé du dernier choc : enfoncement (m) → effort (N), comme sur un mur d'essai instrumenté. */
  readonly record: { x: number; f: number }[] = [];
  peak = 0;
  impactSpeed = 0;
  private quiet = 1;
  /** Obstacles descellés pendant ce pas (poteaux, bornes) : à coucher par le monde. */
  readonly snapped: { prop: Prop; push: Vector3 }[] = [];
  /** Effort de chaque roue contre un obstacle (N, repère monde) et moment autour du pivot (N·m). */
  readonly wheelMoment = [0, 0, 0, 0];
  readonly wheelForce = [0, 0, 0, 0];
  private readonly links: { j: number; d: number }[][];
  private readonly railF: number[];
  private readonly railR: number[];
  private readonly deep = new Float64Array(3);

  constructor() {
    const n = this.nodes.length;
    this.u = new Float64Array(3 * n);
    this.crush = new Float64Array(n);
    this.scratch = new Float64Array(n);
    this.force = new Float64Array(n);
    const rails = (r: Region): number[] => this.nodes.map((q, i) => (q.region === r && Math.abs(q.p.y + 0.02) < 0.03 && Math.abs(Math.abs(q.p.z) - 0.48) < 0.12 ? i : -1)).filter((i) => i >= 0);
    this.railF = rails('avant');
    this.railR = rails('arrière');
    this.links = this.nodes.map((a, i) => {
      const l: { j: number; d: number }[] = [];
      this.nodes.forEach((b, j) => {
        const d = a.p.distanceTo(b.p);
        if (j !== i && d < 0.95) l.push({ j, d });
      });
      return l;
    });
  }

  reset(): void {
    this.u.fill(0);
    this.crush.fill(0);
    this.scratch.fill(0);
    this.force.fill(0);
    this.absorbed = this.total = this.peak = this.impactSpeed = 0;
    this.record.length = 0;
    this.quiet = 1;
    this.version++;
  }

  /** Recul moyen du bout des deux longerons (m). */
  private railCrush(r: Region): number {
    const l = r === 'avant' ? this.railF : this.railR;
    return l.reduce((s, i) => s + this.crush[i], 0) / l.length;
  }

  /** Résistance d'un point enfoncé de `c` : [peau, structure] (N). */
  strength(i: number, c: number, out: Float64Array): void {
    const n = this.nodes[i];
    let s = n.skin0 + n.skin1 * Math.min(c / n.skinD, 1);
    let m = 0;
    for (const q of n.mem) {
      const x = c - q.m.start;
      if (x <= 0 || c > q.m.end) continue;
      // chaque pli qui se forme fait onduler l'effort, comme sur un tube réel
      if (q.m.kind === 'axial') m += q.share * q.m.force * Math.min(x / 0.02, 1) * (1 + 0.22 * Math.sin((2 * Math.PI * x) / q.m.fold));
      else {
        // une poutre résiste en pliant puis en se tendant comme une corde ; portée par les longerons, elle ne plie que si elle va plus loin qu'eux
        const bend = q.m.id === 'traverse' || q.m.id === 'traverseAR' ? c - this.railCrush(q.m.region) : x;
        if (bend > 0) m += q.share * q.m.force * Math.min(bend / 0.03, 1) * (1 + Math.min(bend / 0.15, 1.6));
      }
    }
    if (c > n.max) s += 2.5e6 * (c - n.max); // plus de place : tout est tassé contre le noyau
    out[0] = s;
    out[1] = m;
  }

  /** Déplacement de la tôle en un point quelconque de la voiture (repère châssis). */
  dispAt(p: Vector3, out: Vector3): Vector3 {
    out.set(0, 0, 0);
    if (this.version === 0) return out;
    let sum = 0;
    this.nodes.forEach((n, i) => {
      const d = n.p.distanceTo(p);
      if (d > 0.48) return;
      const w = (1 - d / 0.48) ** 2;
      sum += w;
      out.x += w * this.u[3 * i];
      out.y += w * this.u[3 * i + 1];
      out.z += w * this.u[3 * i + 2];
    });
    return sum > 0 ? out.multiplyScalar(1 / Math.max(sum, 0.02)) : out;
  }

  /** Écrasement maximal d'une zone (m). */
  regionCrush(r: Region): number {
    let c = 0;
    for (let i = 0; i < this.nodes.length; i++) if (this.nodes[i].region === r) c = Math.max(c, this.crush[i]);
    return c;
  }

  /** Écrasement d'une pièce de structure (m), pour sa couleur et son étiquette. */
  memberCrush(m: Member): number {
    let c = 0;
    this.nodes.forEach((n, i) => {
      if (n.mem.some((q) => q.m === m)) c = Math.max(c, this.crush[i]);
    });
    // une traverse portée par les longerons recule avec eux : seul compte ce qui dépasse, donc sa vraie flexion
    if (m.id === 'traverse' || m.id === 'traverseAR') return Math.max(0, c - this.railCrush(m.region) - m.start);
    return Math.max(0, Math.min(c, m.end) - m.start);
  }

  private push(i: number, dx: number, dy: number, dz: number): void {
    const u = this.u;
    const len = Math.hypot(dx, dy, dz);
    u[3 * i] += dx;
    u[3 * i + 1] += dy;
    u[3 * i + 2] += dz;
    this.crush[i] = Math.hypot(u[3 * i], u[3 * i + 1], u[3 * i + 2]);
    const ex = dx / len;
    const ey = dy / len;
    const ez = dz / len;
    // la tôle est continue : elle entraîne ses voisines, plus loin en long (longerons) qu'en travers
    const L = 0.5 + 0.45 * ex * ex;
    const along = u[3 * i] * ex + u[3 * i + 1] * ey + u[3 * i + 2] * ez;
    for (const { j, d } of this.links[i]) {
      if (d >= L) continue;
      const need = along * (1 - d / L) - (u[3 * j] * ex + u[3 * j + 1] * ey + u[3 * j + 2] * ez);
      if (need <= 0) continue;
      u[3 * j] += ex * need;
      u[3 * j + 1] += ey * need;
      u[3 * j + 2] += ez * need;
      this.crush[j] = Math.hypot(u[3 * j], u[3 * j + 1], u[3 * j + 2]);
    }
  }

  /**
   * Un pas de choc. Retourne l'impulsion (N·s) et le moment d'impulsion (N·m·s) à appliquer à la voiture, ou `null` sans contact.
   * @param absent panneaux ouverts ou arrachés : leurs points ne touchent plus rien.
   */
  private readonly grid = new Float64Array(49);
  private gx = 0;
  private gz = 0;

  /** Relève le relief autour d'un point : 7 × 7 hauteurs espacées de 1,1 m. */
  private sample(t: Terrain, x: number, z: number): true {
    this.gx = x - 3.3;
    this.gz = z - 3.3;
    for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) this.grid[7 * j + i] = t.height(this.gx + 1.1 * i, this.gz + 1.1 * j);
    return true;
  }

  private landHeight(x: number, z: number): number {
    const u = Math.min(Math.max((x - this.gx) / 1.1, 0), 5.999);
    const v = Math.min(Math.max((z - this.gz) / 1.1, 0), 5.999);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    const g = this.grid;
    const k = 7 * j + i;
    return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + 7] * (1 - a) + g[k + 8] * a) * b;
  }

  step(dt: number, ch: ChassisState, mass: number, inertia: { roll: number; yaw: number; pitch: number }, props: readonly Prop[], wheels: readonly WheelContact[], absent: (id: PanelId) => boolean, terrain: Terrain = FLAT): { J: Vector3; L: Vector3 } | null {
    this.force.fill(0);
    this.wheelMoment.fill(0);
    this.wheelForce.fill(0);
    this.total = 0;
    this.quiet += dt;
    const speed = ch.vel.length();
    this.snapped.length = 0;
    // boîtes englobantes (axes du monde) de la caisse et de chaque roue : presque tout le décor voisin est écarté ici
    const m = 0.06 + speed * dt;
    const ex = 2.42 * Math.abs(ch.fwd.x) + 0.92 * Math.abs(ch.up.x) + 1.1 * Math.abs(ch.right.x) + m;
    const ey = 2.42 * Math.abs(ch.fwd.y) + 0.92 * Math.abs(ch.up.y) + 1.1 * Math.abs(ch.right.y) + m;
    const ez = 2.42 * Math.abs(ch.fwd.z) + 0.92 * Math.abs(ch.up.z) + 1.1 * Math.abs(ch.right.z) + m;
    const low = 2.4 * Math.abs(ch.fwd.y) + 1.05 * Math.abs(ch.right.y) + (ch.up.y > 0 ? 0.33 : 0.92) * Math.abs(ch.up.y);
    const near: { p: Prop; body: boolean; wheels: number }[] = [];
    for (const p of props) {
      const t = p.body ? p.body.translation() : p.pos;
      const q = p.body ? p.body.rotation() : p.rot;
      let hx = p.half[0];
      let hy = p.half[1];
      let hz = p.half[2];
      if (q.x || q.y || q.z) {
        const [a, b, c] = p.half;
        hx = Math.abs(1 - 2 * (q.y * q.y + q.z * q.z)) * a + Math.abs(2 * (q.x * q.y - q.z * q.w)) * b + Math.abs(2 * (q.x * q.z + q.y * q.w)) * c;
        hy = Math.abs(2 * (q.x * q.y + q.z * q.w)) * a + Math.abs(1 - 2 * (q.x * q.x + q.z * q.z)) * b + Math.abs(2 * (q.y * q.z - q.x * q.w)) * c;
        hz = Math.abs(2 * (q.x * q.z - q.y * q.w)) * a + Math.abs(2 * (q.y * q.z + q.x * q.w)) * b + Math.abs(1 - 2 * (q.x * q.x + q.y * q.y)) * c;
      }
      const dx = Math.abs(t.x - ch.pos.x);
      const dy = t.y - ch.pos.y;
      const dz = Math.abs(t.z - ch.pos.z);
      if (dx > ex + hx || dz > ez + hz) continue;
      const body = dy + hy > -low - m && dy - hy < ey;
      let mask = 0;
      wheels.forEach((w, k) => {
        const r = w.radius + m;
        if (r > m && Math.abs(t.x - w.hub.x) < hx + r && Math.abs(t.z - w.hub.z) < hz + r && Math.abs(t.y - w.hub.y) < hy + r) mask |= 1 << k;
      });
      if (body || mask) near.push({ p, body, wheels: mask });
    }
    const floor = terrain.height(ch.pos.x, ch.pos.z);
    const relief = terrain.relief(ch.pos.x, ch.pos.z);
    const ground = ch.pos.y - low - floor < 0.02 + relief;
    // relief naturel : relevé une fois sur une petite grille, puis lu entre les mailles (des milliers de lectures par pas)
    const land = ground && relief > 0.3 ? this.sample(terrain, ch.pos.x, ch.pos.z) : null;
    if (!near.length && !ground) return null;

    const h = dt / SUB;
    const v = ch.vel.clone();
    const w = ch.angVel.clone();
    const pos = ch.pos.clone();
    const R = new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromQuaternion(ch.quat));
    const Rt = R.clone().transpose();
    const J = new Vector3();
    const L = new Vector3();
    const st = near.map(({ p, body, wheels: mask }) => {
      const lv = p.body ? p.body.linvel() : ZERO;
      const av = p.body ? p.body.angvel() : ZERO;
      const t = p.body ? p.body.translation() : p.pos;
      const m = p.body && p.dynamic ? p.body.mass() : Infinity;
      return { p, body, mask, load: new Vector3(), t: new Vector3(t.x, t.y, t.z), rot: p.body ? p.body.rotation() : p.rot, v: new Vector3(lv.x, lv.y, lv.z), w: new Vector3(av.x, av.y, av.z), m, i: (m * (p.half[0] ** 2 + p.half[1] ** 2 + p.half[2] ** 2) * 2) / 9, J: new Vector3(), L: new Vector3() };
    });
    const x = new Vector3();
    const r = new Vector3();
    const n = new Vector3();
    const nb = new Vector3();
    const vr = new Vector3();
    const f = new Vector3();
    const tq = new Vector3();
    const inertiaV = new Vector3(inertia.roll, inertia.yaw, inertia.pitch);
    let changed = false;
    let hit = false;

    const apply = (F: Vector3, at: Vector3, o: (typeof st)[number] | null): void => {
      // voiture
      v.addScaledVector(F, h / mass);
      J.addScaledVector(F, h);
      tq.crossVectors(at, F);
      L.addScaledVector(tq, h);
      tq.applyMatrix3(Rt).divide(inertiaV).applyMatrix3(R);
      w.addScaledVector(tq, h);
      if (o) o.load.addScaledVector(F, -1 / SUB);
      if (o && o.m < Infinity) {
        o.v.addScaledVector(F, -h / o.m);
        o.J.addScaledVector(F, -h);
        tq.copy(at).add(pos).sub(o.t).cross(F).multiplyScalar(-1);
        o.L.addScaledVector(tq, h);
        o.w.addScaledVector(tq, h / o.i);
      }
    };

    const skin = ground || st.some((o) => o.body);
    for (let s = 0; s < SUB; s++) {
      let sum = 0;
      for (let i = skin ? 0 : this.nodes.length; i < this.nodes.length; i++) {
        const nd = this.nodes[i];
        if (nd.panel && absent(nd.panel)) continue;
        x.set(nd.p.x + this.u[3 * i], nd.p.y + this.u[3 * i + 1], nd.p.z + this.u[3 * i + 2]);
        r.copy(x).applyMatrix3(R);
        x.copy(r).add(pos);
        for (let k = ground ? -1 : 0; k < st.length; k++) {
          const o = k < 0 ? null : st[k];
          let d: number;
          if (!o) {
            d = (land ? this.landHeight(x.x, x.z) : terrain.height(x.x, x.z)) - x.y;
            if (d <= 0) continue;
            terrain.normal(x.x, x.z, n);
            d *= n.y;
          } else {
            if (!o.body) continue;
            d = nd.out && o.p.radius !== undefined ? poleDepth(o.p, o.t, x, tq.copy(nd.out).applyMatrix3(R), n) : penetration(o.p, o.t, o.rot, x, n);
            if (d <= 0) continue;
          }
          hit = true;
          this.strength(i, this.crush[i], this.deep);
          const ks = this.deep[0] / nd.give + this.deep[1] / 0.004;
          const Fy = this.deep[0] + this.deep[1];
          vr.crossVectors(w, r).add(v);
          if (o && o.m < Infinity) vr.sub(tq.copy(x).sub(o.t).cross(o.w).multiplyScalar(-1).add(o.v));
          const vn = vr.dot(n);
          let F = ks * d;
          // caisse en bois : elle cède avant une tôle renforcée
          if (o && o.m < 60 && Fy > 3000) F = Math.min(F, 3000);
          if (F > Fy) {
            const dp = d - Fy / ks;
            nb.copy(n).applyMatrix3(Rt).multiplyScalar(dp);
            this.push(i, nb.x, nb.y, nb.z);
            this.absorbed += Fy * dp;
            changed = true;
            F = Fy;
          } else F = clamp(F - 0.25 * Math.sqrt(ks * 40) * vn, 0, Fy);
          vr.addScaledVector(n, -vn);
          const vt = vr.length();
          const mu = o ? 0.45 : 0.55;
          f.copy(n).multiplyScalar(F).addScaledVector(vr, (-mu * F) / Math.max(vt, 0.4));
          if (F * vt * h > 0.05) {
            const before = this.scratch[i];
            this.scratch[i] = Math.min(1, before + (F * vt * h) / 900);
            if (Math.floor(this.scratch[i] * 12) !== Math.floor(before * 12)) changed = true;
          }
          this.force[i] += F / SUB;
          sum += F;
          apply(f, r, o);
        }
      }
      // roues contre les murs, poteaux et bordures (le sol et le dessus des obstacles sont l'affaire de la suspension)
      if (st.length)
        for (let k = 0; k < wheels.length; k++) {
          const wh = wheels[k];
          if (wh.radius <= 0 || !st.some((o) => o.mask & (1 << k))) continue;
          for (let a = 0; a < 16; a++) {
            const ang = (a & 7) * (Math.PI / 4);
            r.copy(wh.hub).sub(ch.pos).addScaledVector(wh.fwd, Math.cos(ang) * wh.radius).addScaledVector(ch.up, Math.sin(ang) * wh.radius).addScaledVector(wh.axle, (a < 8 ? 0.5 : -0.5) * wh.width);
            x.copy(r).add(pos);
            for (const o of st) {
              if (!(o.mask & (1 << k))) continue;
              const d = penetration(o.p, o.t, o.rot, x, n);
              if (d <= 0 || n.y > 0.6) continue;
              // bordure plus basse que le moyeu : le pneu l'escalade (c'est la suspension qui le voit), seul le choc de côté compte ici
              if (o.t.y + o.p.half[1] < wh.hub.y - 0.12 && Math.abs(n.dot(wh.fwd)) > Math.abs(n.dot(wh.axle))) continue;
              hit = true;
              vr.crossVectors(w, r).add(v);
              const F = clamp(1.6e5 * d + (d > 0.05 ? 5e5 * (d - 0.05) : 0) - 900 * vr.dot(n), 0, 60000);
              f.copy(n).multiplyScalar(F);
              tq.copy(r).sub(tmp.copy(wh.hub).sub(ch.pos)).cross(f);
              this.wheelMoment[k] += tq.dot(ch.up) / SUB;
              this.wheelForce[k] += F / SUB;
              sum += F;
              apply(f, r, o);
            }
          }
        }
      pos.addScaledVector(v, h);
      this.total += sum / SUB;
    }
    if (changed) this.version++;
    if (!hit) return null;
    for (const o of st)
      if (o.p.body && o.J.lengthSq() > 0) {
        o.p.body.applyImpulse({ x: o.J.x, y: o.J.y, z: o.J.z }, true);
        o.p.body.applyTorqueImpulse({ x: o.L.x, y: o.L.y, z: o.L.z }, true);
        o.p.struck = (o.p.struck ?? 0) + o.J.length();
      } else if (o.p.breaks !== undefined && o.load.length() > o.p.breaks) this.snapped.push({ prop: o.p, push: o.load });
    this.log(dt, speed);
    return { J, L };
  }

  /** Relevé effort / enfoncement du choc en cours (les frottements légers n'en ouvrent pas un nouveau). */
  private log(dt: number, speed: number): void {
    if (this.total < 8000) return;
    if (this.quiet > 0.6) {
      this.record.length = 0;
      this.peak = 0;
      this.impactSpeed = speed;
    }
    this.quiet = 0;
    const last = this.record[this.record.length - 1];
    this.record.push({ x: (last?.x ?? 0) + speed * dt, f: this.total });
    if (this.record.length > 400) this.record.shift();
    this.peak = Math.max(this.peak, this.total);
  }
}
