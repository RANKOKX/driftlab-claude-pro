import { beforeAll, describe, expect, it } from 'vitest';
import { audit, type AuditItem } from '../src/sim/audit';
import { TireState } from '../src/sim/tireState';
import { Vehicle, type DriveInputs } from '../src/sim/vehicle';
import { PHYSICS_DT, PhysicsWorld } from '../src/sim/world';
import { sportCoupe } from '../src/vehicles/sportCoupe';
import { AutoQuality, DROPS } from '../src/render/autoQuality';
import { DEFAULTS, PRESETS } from '../src/ui/settings';
import { Vector3 } from 'three';
import { innerGlass } from '../src/render/mirrors';

const IDLE: DriveInputs = { throttle: 0, brake: 0, handbrake: 0, steer: 0, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false };
let world: PhysicsWorld;
beforeAll(async () => {
  world = await PhysicsWorld.create();
});
const car = (): { v: Vehicle; go: (n: number, i?: Partial<DriveInputs>) => void } => {
  const w = PhysicsWorld.fresh();
  const v = new Vehicle(sportCoupe, w);
  return {
    v,
    go: (n, i = {}) => {
      for (let k = 0; k < n; k++) {
        v.step(PHYSICS_DT, { ...IDLE, ...i });
        w.step();
      }
    },
  };
};

describe('direction', () => {
  it('le volant pousse la crémaillère, qui tourne les roues : l’intérieure braque plus', () => {
    const { v, go } = car();
    go(200);
    // moteur coupé et à l'arrêt, l'assistance est morte : les bras ne suffisent pas à faire pivoter les pneus larges
    go(300, { steer: 1 });
    expect(Math.abs(v.corners[0].steer)).toBeLessThan(0.05);
    v.launch(0, 0, 0, 5);
    go(420, { steer: 1 });
    const [l, r] = v.corners;
    expect(Math.abs(v.steering.rack)).toBeGreaterThan(0.03);
    expect(Math.abs(l.steer)).toBeGreaterThan(0.3);
    expect(Math.abs(l.steer)).toBeGreaterThan(Math.abs(r.steer) + 0.02); // à gauche : roue gauche à l'intérieur
  });
  it('biellette cassée : sa roue ne suit plus le volant, l’autre si', () => {
    const { v, go } = car();
    go(200);
    v.steering.broken[0] = true;
    go(500, { steer: 1 });
    const [l, r] = v.corners;
    expect(Math.abs(r.steer)).toBeGreaterThan(0.25);
    expect(Math.abs(l.steer - r.steer)).toBeGreaterThan(0.1);
  });
});

describe('pneus', () => {
  it('une crevaison laisse sortir l’air peu à peu, plus vite si le trou est gros', () => {
    const after = (mm2: number, s: number): number => {
      const t = new TireState(sportCoupe.front.tire);
      t.puncture(mm2);
      for (let k = 0; k < s * 240; k++) t.update(PHYSICS_DT, { slipPower: 0, fn: 3400, speed: 10, inContact: true });
      return t.pressureBar;
    };
    const full = after(0, 5);
    expect(after(3, 5)).toBeLessThan(full - 0.08);
    expect(after(3, 5)).toBeGreaterThan(full - 0.6);
    expect(after(30, 5)).toBeLessThan(after(3, 5) - 0.5);
  });
  it('à plat, la voiture s’affaisse sur le coin et tire de ce côté', () => {
    const { v, go } = car();
    go(400);
    const y0 = v.corners[0].hub.y;
    v.tires[0].blowout();
    go(400);
    expect(v.tires[0].flat).toBe(true);
    expect(y0 - v.corners[0].hub.y).toBeGreaterThan(0.02);
  });
  it('la herse perce les pneus qui passent dessus', () => {
    const w = PhysicsWorld.fresh();
    w.spikes.push({ x: 6, z: 0, y: 0.05, hx: 0.22, hz: 3, mm2: 7 });
    const v = new Vehicle(sportCoupe, w);
    v.launch(0, 0, 0, 12);
    for (let k = 0; k < 400; k++) {
      v.step(PHYSICS_DT, IDLE);
      w.step();
    }
    expect(v.tires.every((t) => t.hole > 0)).toBe(true);
  });
});

describe('contrôle technique', () => {
  it('toutes les mesures tombent dans les plages relevées sur de vraies voitures', () => {
    const items: AuditItem[] = [];
    for (const step of audit(sportCoupe, () => PhysicsWorld.fresh(), (i) => items.push(i))) void step;
    expect(items.length).toBeGreaterThan(20);
    expect(items.filter((i) => !i.ok).map((i) => `${i.label} : ${i.value} (réel ${i.real})`)).toEqual([]);
  }, 60000);
});

describe('réglages', () => {
  it('quand l’image ralentit, la ville s’allège avant la netteté, et tout revient ensuite', () => {
    const q = new AutoQuality();
    const run = (fps: number, s: number): void => {
      for (let t = 0; t < s; t += 1 / fps) q.update(1 / fps);
    };
    run(60, 5);
    expect([q.scale, q.drop]).toEqual([1, 0]);
    run(38, 3);
    expect(q.drop).toBeGreaterThan(0);
    expect(q.scale).toBe(1);
    run(38, 14);
    expect(q.drop).toBe(DROPS);
    expect(q.scale).toBeLessThan(0.9);
    run(60, 900);
    expect(q.scale).toBeGreaterThan(0.9);
    expect(q.drop).toBeLessThan(DROPS);
  });
  it('chaque préréglage est complet et de plus en plus exigeant', () => {
    const { basse, moyenne, haute, ultra } = PRESETS;
    for (const [a, b] of [[basse, moyenne], [moyenne, haute], [haute, ultra]]) {
      expect(b.sharpness).toBeGreaterThanOrEqual(a.sharpness);
      expect(b.shadows).toBeGreaterThan(a.shadows);
      expect(b.distance).toBeGreaterThan(a.distance);
      for (const k of ['ao', 'edges', 'reflections', 'volumes', 'details'] as const) expect(b[k]).toBeGreaterThanOrEqual(a[k]);
    }
    // les particules de la carte graphique sont réservées aux qualités hautes
    expect([basse, moyenne, haute, ultra].map((p) => p.gpuParticles)).toEqual([false, false, true, true]);
    expect(DEFAULTS.slowParts).toBe(true);
    void world;
  });
});

describe('habitacle et carrosserie', () => {
  it('le rétroviseur central est tourné pour montrer la route derrière à l’œil du conducteur', () => {
    const eye = new Vector3(-0.34, 0.565, -0.36);
    const { geometry, center } = innerGlass(eye);
    const n = new Vector3().fromBufferAttribute(geometry.getAttribute('normal') as never, 0);
    const seen = center.clone().sub(eye).normalize().reflect(n);
    expect(seen.x).toBeLessThan(-0.995);
    expect(Math.abs(seen.z)).toBeLessThan(0.05);
  });

  it('un vrai choc arrache le bouclier, un choc de parking non', () => {
    for (const [kmh, falls] of [[15, false], [56, true]] as const) {
      const w = PhysicsWorld.fresh();
      w.addStaticBox([20, 1, 0], [1, 1, 4]);
      const v = new Vehicle(sportCoupe, w);
      v.launch(14, 0, 0, kmh / 3.6);
      for (let k = 0; k < 720; k++) {
        v.step(PHYSICS_DT, IDLE);
        w.step();
      }
      expect(v.loose.some((l) => l.id === 'bouclierAV')).toBe(falls);
    }
  });
});
