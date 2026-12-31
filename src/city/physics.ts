import { Quaternion, Vector3 } from 'three';
import type { PhysicsWorld, Prop } from '../sim/world';
import { ROUTES, along, finePoints } from './country';
import { cityTerrain, landSheet, ribbonFrames, riverSheet, steps } from './ground';
import { CURB, EW, FREEWAY, HILLS_Z, RIVER, groundHeight, type CityPlan, type PropKind, type Volume } from './layout';
import { leaning } from './pools';
import { CITY, DrapedMesh, EAST, LAND, SOUTH_LAND, even } from './relief';
import { MEDIAN, MEDIANS } from './roads';
import { RAILS, TILES, railPoints, tileSheet } from './tiles';
import { bend, placed, through, type Frame } from './warp';
import { WALKS } from './wilds';

/** Mobilier fixé au sol : rayon, hauteur, effort qui le descelle (N) ; sans effort, il ne cède pas. */
const POLES: Partial<Record<PropKind, { r: number; h: number; breaks?: number }>> = {
  palmier: { r: 0.22, h: 5 },
  arbre: { r: 0.17, h: 3 },
  lampadaire: { r: 0.09, h: 8, breaks: 48000 },
  feu: { r: 0.11, h: 5.5, breaks: 70000 },
  borne: { r: 0.13, h: 0.78, breaks: 26000 },
  parcmetre: { r: 0.045, h: 1.35, breaks: 9000 },
  poteau: { r: 0.12, h: 7 },
  poste: { r: 0.18, h: 5.2 },
  citerne: { r: 9, h: 11 },
  cheminee: { r: 1.9, h: 36 },
  derrick: { r: 1.5, h: 4 },
  pylone: { r: 1.1, h: 20 },
  sapin: { r: 0.2, h: 6 },
  rocher: { r: 0.62, h: 0.8 },
  eolienne: { r: 2, h: 40 },
  phare: { r: 3.7, h: 24 },
  silo: { r: 3.1, h: 13 },
};
/** Obstacles en forme de boîte, solidaires du sol. */
const BOXES: Partial<Record<PropKind, [number, number, number]>> = {
  conteneur: [6.05, 1.3, 1.22],
  pompe: [0.5, 0.85, 0.3],
  haie: [5, 0.55, 0.35],
  cabine: [1.5, 1.6, 1.5],
  abribus: [1.9, 1.2, 0.12],
  chateau: [2.4, 5, 2.4],
};

const Q = new Quaternion();
const V = new Vector3();

/** Hauteur (demie) d'une barrière en béton. */
const BARRIER_H = 0.52;
/** Longueur des tronçons de mur qui suivent la courbure de la ville, et épaisseur de leurs boîtes. */
const WALL = 10;
const THICK = 1.5;

/** Point du plan dans le monde. */
const world = (f: Frame | undefined, x: number, z: number): [number, number] => (f ? through(f, x, z) : bend(x, z));
const yawQ = (yaw: number): { x: number; y: number; z: number; w: number } => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
/** Fait passer un maillage du plan au monde. */
function warped(pos: ArrayLike<number>, f?: Frame): Float32Array {
  const out = new Float32Array(pos.length);
  for (let k = 0; k < pos.length; k += 3) {
    const [x, z] = world(f, pos[k], pos[k + 2]);
    out[k] = x;
    out[k + 1] = pos[k + 1];
    out[k + 2] = z;
  }
  return out;
}

/** Dépose toute la ville et sa campagne dans le moteur physique : sols, trottoirs, ponts, bâtiments, mobilier. */
export function buildCityPhysics(w: PhysicsWorld, plan: CityPlan): void {
  w.setTerrain(cityTerrain(plan));
  type Surface = Parameters<PhysicsWorld['addSlab']>[2];
  const mesh = (pos: ArrayLike<number>, idx: ArrayLike<number>, surface?: Surface, f?: Frame): void => {
    if (idx.length) w.addMesh(warped(pos, f), new Uint32Array(idx), surface);
  };
  const slab = (x0: number, x1: number, z0: number, z1: number, top: number, surface?: Surface, t = 1): void => w.addSlab({ x: (x0 + x1) / 2, y: top - t / 2, z: (z0 + z1) / 2 }, { x: (x1 - x0) / 2, y: t / 2, z: (z1 - z0) / 2 }, surface);
  /** Dalle de niveau, dans un repère. */
  const flat = (x0: number, x1: number, z0: number, z1: number, y: number, surface?: Surface, f?: Frame): void => {
    const [X, Z] = f ? [[x0, x1], [z0, z1]] : [even(x0, x1), even(z0, z1)];
    const pos: number[] = [];
    const idx: number[] = [];
    for (const z of Z) for (const x of X) pos.push(x, y, z);
    for (let j = 0; j < Z.length - 1; j++)
      for (let i = 0; i < X.length - 1; i++) {
        const a = j * X.length + i;
        idx.push(a, a + X.length, a + 1, a + 1, a + X.length, a + X.length + 1);
      }
    mesh(pos, idx, surface, f);
  };
  // ------------------------------------------------------------------ sol nu
  const xr0 = RIVER.x - RIVER.top;
  const xr1 = RIVER.x + RIVER.top;
  // ville et banlieues : les nappes de relief ; plaine du port et de l'aire d'essai : une nappe de niveau
  for (const t of [
    landSheet(CITY, undefined, undefined, undefined, undefined, [xr0, xr1]),
    landSheet(EAST, undefined, LAND.ce),
    landSheet(SOUTH_LAND, LAND.cw, LAND.cx, undefined, LAND.cs),
    landSheet(SOUTH_LAND, undefined, LAND.cw, undefined, LAND.czw),
  ]) mesh(t.pos, t.idx);
  flat(-600, xr0, LAND.z0, LAND.z1, 0);
  flat(xr1, LAND.cp, LAND.z0, LAND.z1, 0);
  flat(xr0, xr1, RIVER.z1, LAND.z1, 0);
  slab(-4000, -600, -236, 5200, -7, 'eau', 2);
  slab(-4000, -800, -5200, -236, -7.4, 'eau', 2);
  {
    // plage
    const [X, Z] = [steps(-800, -575, 7), steps(HILLS_Z, -236, 7)];
    const pos: number[] = [];
    const idx: number[] = [];
    for (const z of Z) for (const x of X) pos.push(x, groundHeight(x - (x === -575 ? 1e-4 : 0), z === HILLS_Z ? z + 1e-4 : z), z);
    for (let j = 0; j < Z.length - 1; j++)
      for (let i = 0; i < X.length - 1; i++) {
        const a = j * X.length + i;
        idx.push(a, a + X.length, a + 1, a + 1, a + X.length, a + X.length + 1);
      }
    mesh(pos, idx);
  }
  // campagne : chaque tuile n'existe dans le moteur que lorsque la voiture en approche
  for (const t of TILES) {
    const m = 45; // la ville déplace ses voisines de quelques dizaines de mètres
    w.addTile({ x0: t.x0 - m, x1: t.x1 + m, z0: t.z0 - m, z1: t.z1 + m }, () => {
      const q = tileSheet(t);
      return { pos: warped(q.pos), idx: q.idx };
    });
  }
  const river = riverSheet();
  mesh(river.pos, river.idx);

  // ------------------------------------------------------------------ trottoirs, terre-plein, sols particuliers
  // la nature du sol (béton, pelouse, asphalte…) est lue dans le plan, pas dans la dalle
  for (const part of [plan.blocks.filter((b) => b.zone !== 'banlieue'), plan.blocks.filter((b) => b.zone === 'banlieue' && b.z0 < 0), plan.blocks.filter((b) => b.zone === 'banlieue' && b.z0 > 0)]) {
    const raised = new DrapedMesh();
    for (const b of part) raised.rect(b.x0, b.x1, b.z0, b.z1, CURB, CURB + 0.05);
    mesh(raised.pos, raised.idx);
  }
  const green = new DrapedMesh();
  for (const [a, b] of MEDIANS) green.rect(a, b, EW[0].at - MEDIAN, EW[0].at + MEDIAN, CURB, CURB + 0.05);
  mesh(green.pos, green.idx, 'herbe');
  // `y` d'un sol : hauteur au-dessus du terrain, sauf pour les esplanades en altitude
  for (const p of plan.patches) if (p.y > CURB + 1) slab(p.x0, p.x1, p.z0, p.z1, p.y, p.kind === 'parking' ? 'asphalte' : p.kind === 'bois' ? 'paves' : p.kind, 0.1);
  for (const d of plan.decks) flat(d.x0, d.x1, d.z0, d.z1, d.y, 'beton', d.frame);

  // ------------------------------------------------------------------ rubans : tabliers et barrières
  /** Boîte entre deux points du monde : barrière, glissière. */
  const between = (a: readonly number[], b: readonly number[], h: number, t: number, friction: number, tag?: Prop['tag']): void => {
    const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]);
    const pitch = Math.atan2(b[1] - a[1], L);
    const [sy, cy, sp, cp] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)];
    // rotation : cap autour de Y, puis pente autour de l'axe transversal
    const p = w.addStaticBox([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + h, (a[2] + b[2]) / 2], [L / 2 + 0.03, h, t], { x: sy * sp, y: sy * cp, z: cy * sp, w: cy * cp }, 'beton', friction);
    if (tag) p.tag = tag;
  };
  const at3 = (f: Frame | undefined, p: readonly number[]): [number, number, number] => {
    const [x, z] = world(f, p[0], p[2]);
    return [x, p[1], z];
  };
  for (const r of plan.ribbons) {
    const f = ribbonFrames(r.pts);
    const pos: number[] = [];
    const idx: number[] = [];
    f.forEach((q, i) => {
      for (const o of [-r.half, r.half]) pos.push(q.p.x + q.r.x * o, q.p.y, q.p.z + q.r.z * o);
      if (i > 0) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    });
    mesh(pos, idx, r.kind === 'jetee' ? 'paves' : r.kind === 'autoroute' || r.kind === 'pont' || r.kind === 'rampe' ? 'beton' : 'asphalte', r.frame);
    for (const [side, spans] of [[-1, r.left], [1, r.right]] as const)
      for (let i = 1; i < f.length; i++) {
        const mid = (f[i].s + f[i - 1].s) / 2;
        if (!spans.some(([a, b]) => mid > a && mid < b)) continue;
        const o = side * (r.half - 0.2);
        const e = [f[i - 1], f[i]].map((q) => at3(r.frame, [q.p.x + q.r.x * o, q.p.y, q.p.z + q.r.z * o]));
        between(e[0], e[1], BARRIER_H, 0.16, 0.45);
      }
  }
  // tablier de l'autoroute : séparateur central et butée
  const jersey = even(FREEWAY.x0, FREEWAY.x1, 16);
  for (let k = 1; k < jersey.length; k++) between(at3(undefined, [jersey[k - 1], FREEWAY.y, FREEWAY.z]), at3(undefined, [jersey[k], FREEWAY.y, FREEWAY.z]), BARRIER_H, 0.3, 0.45);
  between([FREEWAY.x0 + 0.4, FREEWAY.y, FREEWAY.z - FREEWAY.half], [FREEWAY.x0 + 0.4, FREEWAY.y, FREEWAY.z + FREEWAY.half], BARRIER_H, 0.4, 0.45);

  // ------------------------------------------------------------------ routes de campagne : chaussée, accotements, glissières, trottoirs de village
  for (const r of ROUTES) {
    const pos: number[] = [];
    const idx: number[] = [];
    finePoints(r).forEach((q, i) => {
      for (const [o, dy] of [[-q.half - 3.5, -0.9], [-q.half, 0], [q.half, 0], [q.half + 3.5, -0.9]]) pos.push(q.x + q.rx * o, q.y + Math.max(-q.half, Math.min(q.half, o)) * q.bank + dy, q.z + q.rz * o);
      if (i > 0) for (let k = 0; k < 3; k++) {
        const [a, b] = [(i - 1) * 4 + k, i * 4 + k];
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    });
    mesh(pos, idx);
  }
  for (const q of RAILS) {
    const p = railPoints(q).map((v) => at3(undefined, v));
    for (let i = 1; i < p.length; i++) between(p[i - 1], p[i], 0.42, 0.1, 0.4);
  }
  for (const { r, side, a, b, w: wide } of WALKS) {
    const n = Math.ceil((b - a) / 5);
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const p = along(r, a + ((b - a) * i) / n);
      for (const [o, dy] of [[p.half, -0.1], [p.half, 0.12], [p.half + wide, 0.12], [p.half + wide, -0.5]]) pos.push(p.x + p.rx * side * o, p.y + side * p.half * p.bank + dy, p.z + p.rz * side * o);
      if (i > 0 && !r.joints.some((j) => j.side === side && Math.abs(j.s - p.s) < j.half + 7)) for (let k = 0; k < 3; k++) {
        const [u, v] = [(i - 1) * 4 + k, i * 4 + k];
        idx.push(u, u + 1, v, u + 1, v + 1, v);
      }
    }
    mesh(pos, idx, 'beton');
  }

  // ------------------------------------------------------------------ bâtiments
  const roofs = { pos: [] as number[], idx: [] as number[] };
  for (const v of plan.volumes) {
    if (!v.solid || v.y > 160) continue;
    building(w, v, roofs);
  }
  if (roofs.idx.length) w.addMesh(new Float32Array(roofs.pos), new Uint32Array(roofs.idx), 'beton');

  // ------------------------------------------------------------------ mobilier
  plan.props.forEach((o, index) => {
    const p = placed(o);
    const pole = POLES[p.kind];
    let q: Prop | null = null;
    if (pole) q = w.addStaticPole(p.x, p.z, pole.r * (p.kind === 'rocher' ? p.s : Math.sqrt(p.s)), pole.h * (p.kind === 'rocher' ? p.s : 1), pole.breaks, p.y);
    const box = BOXES[p.kind];
    if (box) {
      const k = p.kind === 'haie' ? p.s : 1;
      const r = leaning(p.rot, p.tilt, Q);
      const c = V.set(0, box[1], 0).applyQuaternion(r);
      q = w.addStaticBox([p.x + c.x, p.y + c.y, p.z + c.z], [box[0] * k, box[1], box[2]], { x: r.x, y: r.y, z: r.z, w: r.w }, 'beton', 0.5);
      if (p.kind === 'abribus') q.breaks = 60000;
    }
    if (q) q.tag = { kind: p.kind, index };
  });
}

/**
 * Un bâtiment. Rigide ou petit : une seule boîte, tournée. Grand et courbé avec la ville : une boîte par tronçon de mur, exactement derrière la façade
 * dessinée, et son toit dans un maillage commun.
 */
function building(w: PhysicsWorld, v: Volume, roofs: { pos: number[]; idx: number[] }): void {
  const y0 = v.foot === undefined ? v.y : v.foot - 0.5; // le soubassement descend sous le point le plus bas du terrain
  const top = v.y + v.h;
  const [cy, hy] = [(y0 + top) / 2, (top - y0) / 2];
  const [hx, hz] = [v.w / 2, v.d / 2];
  const P = (x: number, z: number): [number, number] => world(v.frame, v.x + x, v.z + z);
  const [a, b, c] = [P(-hx, 0), P(hx, 0), P(0, 0)];
  if (v.frame || Math.max(v.w, v.d) < 9) {
    w.addStaticBox([c[0], cy, c[1]], [hx, hy, hz], yawQ(Math.atan2(-(b[1] - a[1]), b[0] - a[0])), 'beton', 0.7);
    return;
  }
  const ring: [number, number][] = [[-hx, hz], [hx, hz], [hx, -hz], [-hx, -hz]];
  const t = Math.min(THICK, 0.45 * Math.min(hx, hz));
  for (let k = 0; k < 4; k++) {
    const [p, q] = [ring[k], ring[(k + 1) % 4]];
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.max(1, Math.ceil(L / WALL));
    let last = P(p[0], p[1]);
    for (let i = 1; i <= n; i++) {
      const next = P(p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n);
      const [dx, dz] = [next[0] - last[0], next[1] - last[1]];
      const l = Math.hypot(dx, dz) || 1;
      // l'intérieur est à gauche du parcours (sens direct vu de dessus, z vers le sud)
      const [nx, nz] = [dz / l, -dx / l];
      w.addStaticBox([(last[0] + next[0]) / 2 + nx * t * 0.5, cy, (last[1] + next[1]) / 2 + nz * t * 0.5], [l / 2 + 0.02, hy, t / 2], yawQ(Math.atan2(-dz, dx)), 'beton', 0.7);
      last = next;
    }
  }
  if (v.h > 26) return;
  const [nx, nz] = [Math.ceil(v.w / WALL), Math.ceil(v.d / WALL)];
  const base = roofs.pos.length / 3;
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const [x, z] = P(-hx + (v.w * i) / nx, -hz + (v.d * j) / nz);
      roofs.pos.push(x, top, z);
      if (i && j) {
        const e = base + j * (nx + 1) + i;
        roofs.idx.push(e - nx - 2, e - 1, e - nx - 1, e - nx - 1, e - 1, e);
      }
    }
}
