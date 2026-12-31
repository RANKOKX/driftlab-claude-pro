import { Vector3, Vector4 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildCityPhysics } from '../src/city/physics';
import { ROUTES, finePoints } from '../src/city/country';
import { CURB, EW, LOT, NS, groundHeight, planCity, type CityPlan } from '../src/city/layout';
import { LANES } from '../src/city/network';
import { LAND, lift } from '../src/city/relief';
import { JUNCTIONS, ROADS, onRoad, roadRect } from '../src/city/roads';
import { bend, bendYaw, through, unbend } from '../src/city/warp';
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
  it('les rues ondulent, et l’on revient toujours du monde au plan', () => {
    let far = 0;
    for (let k = 0; k < 500; k++) {
      const [x, z] = [-560 + ((k * 137) % 2800), -1220 + ((k * 211) % 2400)];
      const [X, Z] = bend(x, z);
      const [a, b] = unbend(X, Z);
      expect(Math.hypot(a - x, b - z)).toBeLessThan(0.02);
      far = Math.max(far, Math.hypot(X - x, Z - z));
    }
    expect(far).toBeGreaterThan(20);
    // une avenue droite sur le plan tourne vraiment
    const yaws = Array.from({ length: 40 }, (_, k) => bendYaw(NS[3].at, -1150 + k * 25, Math.PI / 2));
    expect(Math.max(...yaws) - Math.min(...yaws)).toBeGreaterThan(0.2);
  });
  it('aucun bâtiment de la grille ne déborde sur une rue', () => {
    const bad = plan.volumes.filter((q) => q.solid && !q.frame && q.y < 3 && q.y + q.h > 0.5 && ROADS.some((r) => {
      const R = roadRect(r);
      return q.x + q.w / 2 > R.x0 + 0.05 && q.x - q.w / 2 < R.x1 - 0.05 && q.z + q.d / 2 > R.z0 + 0.05 && q.z - q.d / 2 < R.z1 - 0.05;
    }));
    expect(bad.map((q) => [q.x, q.z])).toEqual([]);
  });
  it('toutes les rues se rejoignent à un carrefour', () => {
    expect(JUNCTIONS.length).toBeGreaterThan(NS.length * EW.length - 1);
    for (const j of JUNCTIONS) expect(onRoad(j.x, j.z)).toBe(true);
  });
  it('la ville a un vrai relief : des côtes marquées, jamais de mur', () => {
    let [top, steep] = [0, 0];
    for (const s of NS) for (let z = -1190; z < LAND.z0; z += 2) (top = Math.max(top, lift(s.at, z))), (steep = Math.max(steep, Math.abs(lift(s.at, z + 1) - lift(s.at, z - 1)) / 2));
    expect(top).toBeGreaterThan(18);
    expect(steep).toBeGreaterThan(0.1);
    expect(steep).toBeLessThan(0.21);
  });
  it('vingt-cinq kilomètres de routes de campagne, sinueuses, sans marche ni pente infranchissable', () => {
    expect(ROUTES.reduce((n, r) => n + r.length, 0)).toBeGreaterThan(25000);
    for (const r of ROUTES) {
      const p = finePoints(r);
      for (let i = 1; i < p.length; i++) {
        const d = Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z);
        if (d > 0.5) expect(Math.abs(p[i].y - p[i - 1].y) / d, `${r.id} ${i}`).toBeLessThan(0.16);
      }
    }
  });
  it('le sol dessiné et le sol physique sont le même : le rayon d’une roue tombe à l’altitude du terrain', () => {
    const p = new Vector3();
    const down = new Vector3(0, -1, 0);
    world.step(); // le moteur physique n'indexe ses sols qu'au premier pas
    for (let k = 0; k < 300; k++) {
      const [X, Z] = bend(-540 + ((k * 137) % 1100), -1200 + ((k * 211) % 900));
      const y = world.terrain.height(X, Z);
      if (Math.abs(world.terrain.height(X + 0.15, Z + 0.15) - world.terrain.height(X - 0.15, Z - 0.15)) > 0.09) continue; // juste sur une bordure
      const h = world.castRay(p.set(X, y + 0.5, Z), down, 3);
      expect(Math.abs((h?.distance ?? 9) - 0.5), `${X} ${Z}`).toBeLessThan(0.09);
    }
  });
  it('chaque lieu proposé pose la voiture sur ses quatre roues, sans rien toucher', () => {
    expect(plan.places.length).toBeGreaterThan(15);
    for (const p of plan.places) {
      v.reset(p.x, p.z, p.yaw, p.y);
      go(260);
      expect(v.corners.filter((c) => c.inContact).length, p.name).toBe(4);
      expect(v.crash.total, p.name).toBe(0);
      expect(Math.abs(v.ch.pos.y - p.y - 0.5), p.name).toBeLessThan(0.3);
    }
  }, 40000);
});

describe('rouler', () => {
  it('la rampe du parking mène aux étages sans frotter : une entrée droite, puis une large hélice', () => {
    const helix = plan.ribbons.find((r) => r.id === 'helice')!;
    const pts = helix.pts.map(([x, , z]): [number, number] => through(helix.frame!, x, z));
    const yaw = Math.atan2(-(pts[1][1] - pts[0][1]), pts[1][0] - pts[0][0]);
    v.repair();
    v.reset(pts[0][0], pts[0][1], yaw, helix.pts[0][1]);
    go(200);
    start();
    // couloir d'entrée, un tour et demi d'hélice : le deuxième étage est à sept mètres
    const r = follow(pts.slice(2, 10 + 90), 15, 70);
    expect(r.done).toBe(true);
    expect(v.ch.pos.y - helix.pts[0][1]).toBeGreaterThan(4.5);
    expect(r.worst).toBeLessThan(3000);
  }, 60000);
  it('une route de montagne se parcourt : la voiture suit trois cents mètres de lacets sans quitter la chaussée', () => {
    const r = ROUTES.find((q) => q.id === 'colline')!;
    // les routes sont tracées sur le plan ; près de la ville, le monde ondule encore
    const p = finePoints(r).filter((_, i) => i % 3 === 0).slice(4, 60).map((q) => {
      const [x, z] = bend(q.x, q.z);
      return { x, z, y: q.y };
    });
    v.repair();
    v.reset(p[0].x, p[0].z, Math.atan2(-(p[1].z - p[0].z), p[1].x - p[0].x), p[0].y);
    go(200);
    start();
    const out = follow(p.slice(2, 40).map((q) => [q.x, q.z]), 38, 60);
    expect(out.done).toBe(true);
    expect(out.worst).toBeLessThan(3000);
  }, 60000);
  it('les collines montent vraiment, et les sols sont bien nommés', () => {
    expect(groundHeight((LOT.x0 + LOT.x1) / 2, (LOT.z0 + LOT.z1) / 2)).toBeGreaterThan(110);
    expect(world.terrain.surface(-600, -700)).toBe('sable');
    expect(world.terrain.surface(...bend(NS[3].at, -480))).toBe('asphalte');
    expect(world.terrain.surface(500, -1500)).toBe('terre');
  });
  it('un lampadaire cède sous le choc', () => {
    const lamp = plan.props.find((p) => p.kind === 'lampadaire' && p.x > -100 && p.x < 60 && Math.abs(p.z + 285.25) < 1)!;
    const [X, Z] = bend(lamp.x, lamp.z);
    let snapped = '';
    v.onSnap = (q) => (snapped = q.tag!.kind);
    const a = bendYaw(lamp.x, lamp.z, -0.62);
    v.launch(X - 11 * Math.cos(a), Z + 11 * Math.sin(a), a, 15);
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
  it('trente voitures roulent deux minutes sans se percuter ni rester bloquées', () => {
    const w = PhysicsWorld.fresh();
    const T = new Traffic(w);
    const still = new Vector3();
    const look = new Vector3(1, 0, 0);
    const [px, pz] = bend(36, -514);
    let [sum, n, stuck] = [0, 0, 0];
    for (let k = 0; k < 60 * 120; k++) {
      T.update(1 / 60, 30, px, 13, pz, still, look);
      if (k < 1200 || k % 30) continue;
      for (const a of T.cars) {
        sum += a.v;
        n++;
        if (a.wait > 45) stuck++;
      }
    }
    expect(T.cars.length).toBeGreaterThan(18);
    expect(sum / n).toBeGreaterThan(3);
    expect(stuck / n).toBeLessThan(0.02);
    expect(T.cars.filter((c) => c.hit).length).toBe(0);
    w.dispose();
  });
  it('percutée, une voiture devient un corps libre qui emporte sa part d’élan', () => {
    const T = new Traffic(world);
    const lane = LANES.find((q) => {
      const [x, z] = unbend(q.x[1], q.z[1]);
      return q.n > 8 && x > 40 && x < 200 && z < -480 && z > -560;
    })!;
    const i = 4;
    const [x, y, z] = [lane.x[i], lane.y[i], lane.z[i]];
    const yaw = Math.atan2(-(lane.z[i + 1] - z), lane.x[i + 1] - x);
    T.cars.push({ lane, s: lane.s[i], path: [], held: [], i, v: 0, type: 0, color: 0, x, y, z, yaw, braking: false, roll: 0, steer: 0, body: null, hit: false, knock: 0, calm: 0, q: v.ch.quat.clone(), mood: 1, wait: 0, off: 0, dodge: 0, dent: new Vector4() });
    v.launch(x - 12 * Math.cos(yaw), z + 12 * Math.sin(yaw), yaw, 19);
    const look = new Vector3(1, 0, 0);
    for (let k = 0; k < 90; k++) {
      // le décor transmet à la circulation l'élan reçu par chaque voiture
      for (const c of T.cars) if (c.body) c.knock = Math.max(c.knock, c.body.struck ?? 0);
      T.update(1 / 60, 1, v.ch.pos.x, v.ch.pos.y, v.ch.pos.z, v.ch.vel, look);
      go(4);
    }
    expect(T.cars.some((c) => c.hit)).toBe(true);
    expect(v.crash.absorbed).toBeGreaterThan(5000);
    expect(v.speed).toBeLessThan(15);
  });
});
