import type { PhysicsWorld, Prop } from '../sim/world';
import { FAR_HILLS, cityTerrain, ribbonFrames, riverSheet, terrainSheet } from './ground';
import { CURB, EW, FREEWAY, HILLS_Z, RIVER, type CityPlan, type PropKind } from './layout';
import { MEDIAN, MEDIANS } from './roads';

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

/** Murs invisibles d'une barrière : boîtes bout à bout le long d'un ruban. */
const BARRIER_H = 0.52;

/** Dépose toute la ville dans le moteur physique : sols, trottoirs, ponts, bâtiments, mobilier. */
export function buildCityPhysics(w: PhysicsWorld, plan: CityPlan): void {
  w.setTerrain(cityTerrain(plan));
  const slab = (x0: number, x1: number, z0: number, z1: number, top: number, surface: Parameters<PhysicsWorld['addSlab']>[2] | null, t = 1): void => {
    const c = { x: (x0 + x1) / 2, y: top - t / 2, z: (z0 + z1) / 2 };
    const h = { x: (x1 - x0) / 2, y: t / 2, z: (z1 - z0) / 2 };
    if (surface) w.addSlab(c, h, surface);
    else w.addSlab(c, h);
  };
  // ------------------------------------------------------------------ sol nu
  const xr0 = RIVER.x - RIVER.top;
  const xr1 = RIVER.x + RIVER.top;
  slab(-575, xr0, HILLS_Z, -236, 0, null, 6);
  slab(-600, xr0, -236, 3000, 0, null, 6);
  slab(xr1, 4000, HILLS_Z, 3000, 0, null, 6);
  slab(xr0, xr1, RIVER.z1, 3000, 0, null, 6);
  slab(-4000, -600, -236, 3000, -7, 'eau', 2);
  slab(-4000, -760, -2400, -236, -7.4, 'eau', 2);
  const beach = terrainSheet(-760, -575, -2400, -236, 6);
  w.addMesh(beach.pos, beach.idx);
  const hills = terrainSheet(-575, 1425, -2400, HILLS_Z, 8);
  w.addMesh(hills.pos, hills.idx);
  for (const [x0, x1, z0, z1, step] of FAR_HILLS) {
    const t = terrainSheet(x0, x1, z0, z1, step);
    w.addMesh(t.pos, t.idx);
  }
  const river = riverSheet();
  w.addMesh(river.pos, river.idx);

  // ------------------------------------------------------------------ trottoirs, terre-plein, sols particuliers
  // la nature du sol (béton, pelouse, asphalte…) est lue dans le plan, pas dans la dalle
  for (const b of plan.blocks) slab(b.x0, b.x1, b.z0, b.z1, CURB, null, 0.6);
  for (const [a, b] of MEDIANS) slab(a, b, EW[0].at - MEDIAN, EW[0].at + MEDIAN, CURB, 'herbe', 0.6);
  for (const p of plan.patches) if (p.y > CURB + 1) slab(p.x0, p.x1, p.z0, p.z1, p.y, p.kind === 'parking' ? 'asphalte' : p.kind === 'bois' ? 'paves' : p.kind, 0.1);

  for (const d of plan.decks) slab(d.x0, d.x1, d.z0, d.z1, d.y, 'beton', d.t);

  // ------------------------------------------------------------------ rubans : tabliers et barrières
  for (const r of plan.ribbons) {
    const f = ribbonFrames(r.pts);
    const pos: number[] = [];
    const idx: number[] = [];
    f.forEach((q, i) => {
      const e = r.half + (r.kind === 'colline' ? 3.5 : 0);
      const drop = r.kind === 'colline' ? 0.9 : 0;
      const row = r.kind === 'colline' ? [[-e, -drop], [-r.half, 0], [r.half, 0], [e, -drop]] : [[-r.half, 0], [r.half, 0]];
      for (const [o, dy] of row) pos.push(q.p.x + q.r.x * o, q.p.y + dy, q.p.z + q.r.z * o);
      const n = row.length;
      if (i > 0) for (let k = 0; k < n - 1; k++) {
        const a = (i - 1) * n + k;
        const b = i * n + k;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    });
    w.addMesh(new Float32Array(pos), new Uint32Array(idx), r.kind === 'jetee' ? 'paves' : r.kind === 'autoroute' || r.kind === 'pont' ? 'beton' : 'asphalte');
    for (const [side, spans] of [[-1, r.left], [1, r.right]] as const)
      for (let i = 1; i < f.length; i++) {
        const mid = (f[i].s + f[i - 1].s) / 2;
        if (!spans.some(([a, b]) => mid > a && mid < b)) continue;
        const a = f[i - 1];
        const b = f[i];
        const ax = a.p.x + a.r.x * side * (r.half - 0.2);
        const az = a.p.z + a.r.z * side * (r.half - 0.2);
        const bx = b.p.x + b.r.x * side * (r.half - 0.2);
        const bz = b.p.z + b.r.z * side * (r.half - 0.2);
        const L = Math.hypot(bx - ax, bz - az);
        const yaw = Math.atan2(-(bz - az), bx - ax);
        const pitch = Math.atan2(b.p.y - a.p.y, L);
        const [sy, cy] = [Math.sin(yaw / 2), Math.cos(yaw / 2)];
        const [sp, cp] = [Math.sin(pitch / 2), Math.cos(pitch / 2)];
        // rotation : cap autour de Y, puis pente autour de l'axe transversal
        w.addStaticBox([(ax + bx) / 2, (a.p.y + b.p.y) / 2 + BARRIER_H, (az + bz) / 2], [L / 2 + 0.03, BARRIER_H, 0.16], { x: sy * sp, y: sy * cp, z: cy * sp, w: cy * cp }, 'beton', 0.45);
      }
  }
  // tablier de l'autoroute : séparateur central
  w.addStaticBox([(FREEWAY.x0 + FREEWAY.x1) / 2, FREEWAY.y + BARRIER_H, FREEWAY.z], [(FREEWAY.x1 - FREEWAY.x0) / 2, BARRIER_H, 0.3], undefined, 'beton', 0.45);
  for (const s of [-1, 1]) w.addStaticBox([FREEWAY.x0 + 0.4, FREEWAY.y + BARRIER_H, FREEWAY.z + s * FREEWAY.half * 0.5], [0.4, BARRIER_H, FREEWAY.half / 2], undefined, 'beton', 0.45);

  // ------------------------------------------------------------------ bâtiments
  for (const v of plan.volumes) if (v.solid && v.y < 160) w.addStaticBox([v.x, v.y + v.h / 2, v.z], [v.w / 2, v.h / 2, v.d / 2], undefined, 'beton', 0.7);

  // ------------------------------------------------------------------ mobilier
  plan.props.forEach((p, index) => {
    const pole = POLES[p.kind];
    let q: Prop | null = null;
    if (pole) q = w.addStaticPole(p.x, p.z, pole.r * Math.sqrt(p.s), pole.h, pole.breaks, p.y);
    const box = BOXES[p.kind];
    if (box) {
      const k = p.kind === 'haie' ? p.s : 1;
      q = w.addStaticBox([p.x, p.y + box[1], p.z], [box[0] * k, box[1], box[2]], { x: 0, y: Math.sin(p.rot / 2), z: 0, w: Math.cos(p.rot / 2) }, 'beton', 0.5);
      if (p.kind === 'abribus') q.breaks = 60000;
    }
    if (q) q.tag = { kind: p.kind, index };
  });
}
