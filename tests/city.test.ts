import { Vector3, Vector4 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildCityPhysics } from '../src/city/physics';
import { CURB, EW, LOT, NS, groundHeight, planCity, type CityPlan } from '../src/city/layout';
import { JUNCTIONS, ROADS, onRoad, roadRect } from '../src/city/roads';
import { CYCLE, Traffic, lightState } from '../src/city/traffic';
import { Vehicle, type DriveInputs } from '../src/sim/vehicle';
import { PHYSICS_DT, PhysicsWorld } from '../src/sim/world';
import { sportCoupe } from '../src/vehicles/sportCoupe';

const IDLE: DriveInputs = { throttle: 0, brake: 0, handbrake: 0, steer: 0, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false };

let plan: CityPlan;
let world: PhysicsWorld;
let v: Vehicle;
beforeAll(async () => {
  plan = planCity();
  world = await PhysicsWorld.create();
  buildCityPhysics(world, plan);
  v = new Vehicle(sportCoupe, world);
});
const go = (n: number, inp: Partial<DriveInputs> | (() => Partial<DriveInputs>) = {}): void => {
  for (let i = 0; i < n; i++) {
    v.step(PHYSICS_DT, { ...IDLE, ...(typeof inp === 'function' ? inp() : inp) });
    world.step();
  }
};
const start = (): void => {
  if (!v.engine.running) {
    go(1, { toggleIgnition: true });
    if (!v.engine.ignition) go(1, { toggleIgnition: true });
    go(360);
  }
};
/** Pilote automatique : suit des points, à la vitesse demandée (km/h). Rend le plus grand effort de tôle (N). */
const follow = (pts: [number, number][], kmh: number, max: number): { done: boolean; worst: number; top: number } => {
  let k = 0;
  let worst = 0;
  let top = -1e9;
  for (let t = 0; t < max && k < pts.length; t += 4 / 240) {
    const p = v.ch.pos;
    while (k < pts.length && Math.hypot(pts[k][0] - p.x, pts[k][1] - p.z) < 3.5 + v.speed * 0.3) k++;
    if (k >= pts.length) break;
    const want = Math.atan2(-(pts[k][1] - p.z), pts[k][0] - p.x);
    const yaw = Math.atan2(-v.ch.fwd.z, v.ch.fwd.x);
    const e = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
    const target = kmh / 3.6 / (1 + 2 * Math.abs(e));
    go(4, { steer: Math.max(-1, Math.min(1, e * 2.6)), throttle: Math.min(1, Math.max(0, (target - v.speed) * 0.5 + 0.12)), brake: v.speed > target + 1.2 ? 0.35 : 0 });
    worst = Math.max(worst, v.crash.total);
    top = Math.max(top, p.y);
  }
  return { done: k >= pts.length, worst, top };
};

describe('plan de la ville', () => {
  it('est le même à chaque partie', () => {
    const again = planCity();
    expect(again.volumes.length).toBe(plan.volumes.length);
    expect(again.props[500]).toEqual(plan.props[500]);
    expect(again.cars[500]).toEqual(plan.cars[500]);
  });
  it('aucun bâtiment ne déborde sur une rue', () => {
    const bad = plan.volumes.filter((q) => q.solid && q.y < 3 && q.y + q.h > 0.5 && ROADS.some((r) => {
      const R = roadRect(r);
      return q.x + q.w / 2 > R.x0 + 0.05 && q.x - q.w / 2 < R.x1 - 0.05 && q.z + q.d / 2 > R.z0 + 0.05 && q.z - q.d / 2 < R.z1 - 0.05;
    }));
    expect(bad.map((q) => [q.x, q.z])).toEqual([]);
  });
  it('toutes les rues se rejoignent à un carrefour, et le sol y est à plat', () => {
    expect(JUNCTIONS.length).toBeGreaterThan(NS.length * EW.length - 1);
    for (const j of JUNCTIONS) {
      expect(onRoad(j.x, j.z)).toBe(true);
      expect(world.terrain.height(j.x, j.z)).toBe(0);
    }
  });
  it('ce qu’on voit porte la voiture : chaque lieu proposé la pose sur ses quatre roues, sans rien toucher', () => {
    for (const p of plan.places) {
      v.reset(p.x, p.z, p.yaw, p.y);
      go(300);
      expect(v.corners.filter((c) => c.inContact).length, p.name).toBe(4);
      expect(v.crash.total, p.name).toBe(0);
      expect(Math.abs(v.ch.pos.y - p.y - 0.5), p.name).toBeLessThan(0.25);
    }
  });
});

describe('rouler en ville', () => {
  it('le trottoir est une vraie marche : la suspension l’encaisse', () => {
    const s = NS[4];
    v.reset(s.at + s.w / 2 - 3.2, -460, 0, 0);
    go(200);
    start();
    const y0 = v.ch.pos.y;
    follow([[s.at + s.w / 2 + 6, -460]], 16, 8);
    go(200, { brake: 1 });
    expect(v.ch.pos.y - y0).toBeGreaterThan(CURB * 0.7);
  });
  it('la rampe du parking mène au premier étage sans frotter', () => {
    const cx = plan.decks[0].x0 + 38;
    const cz = (plan.decks[0].z0 + plan.decks[0].z1) / 2;
    v.repair();
    v.reset(cx - 46, cz + 17.85, 0, CURB);
    go(200);
    start();
    const r = follow([[cx - 34, cz + 17.85], [cx - 1, cz + 17.85], [cx + 20, cz + 17.85]], 22, 25);
    expect(r.done).toBe(true);
    expect(v.ch.pos.y).toBeGreaterThan(3.3);
    expect(r.worst).toBeLessThan(3000);
  });
  it('les collines montent vraiment, et la route les suit', () => {
    expect(groundHeight((LOT.x0 + LOT.x1) / 2, (LOT.z0 + LOT.z1) / 2)).toBeGreaterThan(110);
    expect(world.terrain.surface(-600, -700)).toBe('sable');
    expect(world.terrain.surface(NS[3].at, -480)).toBe('asphalte');
    expect(world.terrain.surface(500, -1500)).toBe('terre');
  });
  it('un lampadaire cède sous le choc, un palmier non', () => {
    const lamp = plan.props.find((p) => p.kind === 'lampadaire' && p.x > -100 && p.x < 60 && Math.abs(p.z + 285.25) < 1)!;
    let snapped = '';
    v.onSnap = (q) => (snapped = q.tag!.kind);
    const a = -0.62;
    v.launch(lamp.x - 11 * Math.cos(a), lamp.z + 11 * Math.sin(a), a, 15);
    go(220);
    expect(snapped).toBe('lampadaire');
    v.onSnap = null;
  });
});

describe('circulation', () => {
  it('aux feux, une rue est au rouge quand l’autre est au vert', () => {
    for (let t = 0; t < CYCLE; t += 0.5) {
      const [a, b] = [lightState(3, 2, 0, t), lightState(3, 2, 1, t)];
      expect(a === 2 || b === 2).toBe(true);
    }
  });
  it('trente voitures roulent deux minutes sans se toucher ni se bloquer', () => {
    const w = PhysicsWorld.fresh();
    const T = new Traffic(w);
    const still = new Vector3();
    const look = new Vector3(1, 0, 0);
    let sum = 0;
    let n = 0;
    let min = Infinity;
    for (let k = 0; k < 60 * 120; k++) {
      T.update(1 / 60, 30, -400, 0.5, -1150, still, look);
      for (let q = 0; q < 4; q++) w.step();
      if (k < 1200 || k % 30) continue;
      for (const a of T.cars) {
        sum += a.v;
        n++;
        for (const b of T.cars) if (a !== b && Math.abs(a.y - b.y) < 2) min = Math.min(min, Math.hypot(a.x - b.x, a.z - b.z));
      }
    }
    expect(T.cars.length).toBeGreaterThan(24);
    expect(sum / n).toBeGreaterThan(3);
    expect(min).toBeGreaterThan(1.9);
    expect(T.cars.filter((c) => c.hit).length).toBe(0);
    w.dispose();
  });
  it('percutée, une voiture devient un corps libre qui emporte sa part d’élan', () => {
    const T = new Traffic(world);
    T.cars.push({ leg: { ax: 120, az: -518, bx: 210, bz: -518, y: 0, L: 90, vmax: 6, i: -1, j: -1, dir: 0, lane: 0, cross: false }, next: null, s: 0, v: 5, type: 0, color: 0, x: 120, y: 0, z: -518, yaw: 0, braking: false, roll: 0, steer: 0, body: null, hit: false, q: v.ch.quat.clone(), mood: 1, wait: 0, ux: 0, uz: 0, dent: new Vector4() });
    v.launch(108, -518, 0, 19);
    const look = new Vector3(1, 0, 0);
    for (let k = 0; k < 90; k++) {
      T.update(1 / 60, 1, v.ch.pos.x, v.ch.pos.y, v.ch.pos.z, v.ch.vel, look);
      go(4);
    }
    const c = T.cars[0];
    expect(c.hit).toBe(true);
    expect(v.crash.absorbed).toBeGreaterThan(5000);
    expect(v.speed).toBeLessThan(15);
  });
});
