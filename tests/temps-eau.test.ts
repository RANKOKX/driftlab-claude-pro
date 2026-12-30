import { beforeAll, describe, expect, it } from 'vitest';
import { SEA_Y } from '../src/city/site';
import { WAVES, bedDepth, seaHeight } from '../src/city/waves';
import { WEATHERS, Weather } from '../src/render/weather';
import { Flotation } from '../src/sim/flotation';
import { Harness, type HarnessInputs } from '../src/sim/harness';
import { puddle, waterDepth, wetGrip } from '../src/sim/surfaces';
import { Vehicle, type DriveInputs } from '../src/sim/vehicle';
import { PHYSICS_DT, PhysicsWorld } from '../src/sim/world';
import { sportCoupe } from '../src/vehicles/sportCoupe';

const REST = { throttle: 0, brake: 0, handbrake: 0, steer: 0, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null } as DriveInputs;

beforeAll(async () => {
  await PhysicsWorld.create();
});

describe('route mouillée', () => {
  const stop = (wet: number): { d: number; surf: number } => {
    const w = PhysicsWorld.fresh();
    w.wet = wet;
    const v = new Vehicle(sportCoupe, w);
    v.launch(0, 0, 0, 80 / 3.6);
    const x0 = v.ch.pos.x;
    let surf = 0;
    for (let i = 0; i < 240 * 8 && (i < 10 || v.speed > 0.5); i++) {
      v.step(PHYSICS_DT, { ...REST, brake: 1 });
      w.step();
      surf = Math.max(surf, ...v.tires.map((t) => t.surfC));
    }
    const r = { d: v.ch.pos.x - x0, surf };
    w.dispose();
    return r;
  };
  it('le freinage s’allonge sous la pluie, et l’eau garde la gomme froide', () => {
    const [dry, wet] = [stop(0), stop(0.7)];
    expect(dry.d).toBeGreaterThan(18);
    expect(wet.d / dry.d).toBeGreaterThan(1.12);
    expect(wet.d / dry.d).toBeLessThan(1.9);
    expect(wet.surf).toBeLessThan(dry.surf);
  });
  it('aquaplanage : dans une flaque, l’adhérence s’effondre avec la vitesse, plus tôt avec un pneu lisse ou mou', () => {
    const mu = (mm: number, kmh: number, bar = 2.4, tread = 7): number => wetGrip('asphalte', mm, kmh / 3.6, bar, tread).mu;
    expect(mu(0, 130)).toBe(1);
    expect(mu(0.5, 50)).toBeGreaterThan(0.75);
    expect(mu(7, 50)).toBeGreaterThan(0.45);
    expect(mu(7, 110)).toBeLessThan(0.15);
    expect(mu(3, 90, 2.4, 1)).toBeLessThan(mu(3, 90));
    expect(mu(5, 90, 1.4)).toBeLessThan(mu(5, 90, 2.8));
  });
  it('les flaques restent sur le plat, et couvrent peu de route', () => {
    let n = 0;
    for (let i = 0; i < 20000; i++) if (puddle((i * 7.31) % 900, (i * 3.77) % 700, 0.74, 1) > 0.3) n++;
    expect(n / 20000).toBeGreaterThan(0.03);
    expect(n / 20000).toBeLessThan(0.25);
    expect(puddle(12, 40, 1, 0.99)).toBe(0);
    expect(waterDepth('herbe', 12, 40, 1, 1)).toBeCloseTo(0.5, 5);
  });
});

describe('mer', () => {
  it('la houle oscille autour du niveau de la mer et s’éteint sur le sable', () => {
    let [sum, hi] = [0, 0];
    for (let i = 0; i < 4000; i++) {
      const h = seaHeight(-900 - (i % 37) * 3.1, -700 + (i % 53) * 2.7, i * 0.11, 1) - SEA_Y;
      sum += h;
      hi = Math.max(hi, Math.abs(h));
    }
    expect(Math.abs(sum / 4000)).toBeLessThan(0.05);
    expect(hi).toBeGreaterThan(0.25);
    expect(hi).toBeLessThan(WAVES.reduce((s, w) => s + w.a, 0) + 0.15);
    expect(bedDepth(-600, -700)).toBe(0);
    for (let t = 0; t < 20; t++) expect(Math.abs(seaHeight(-612, -700, t, 1) - SEA_Y)).toBeLessThan(0.13);
  });
  it('la voiture flotte, se remplit, puis coule', () => {
    const w = PhysicsWorld.fresh();
    w.setTerrain({ height: () => -7, normal: (_x, _z, o) => o.set(0, 1, 0), surface: () => 'eau', relief: () => 0.5 });
    const v = new Vehicle(sportCoupe, w);
    v.sea = () => SEA_Y;
    v.reset(-800, 0, 0, SEA_Y);
    const run = (s: number): void => {
      for (let i = 0; i < 240 * s; i++) {
        v.step(PHYSICS_DT, REST);
        w.step();
      }
    };
    run(12);
    expect(v.ch.pos.y).toBeGreaterThan(SEA_Y - 0.4);
    expect(v.ch.up.y).toBeGreaterThan(0.9);
    const first = v.flotation.inside;
    expect(first).toBeGreaterThan(0.05);
    run(150);
    expect(v.flotation.inside).toBeGreaterThan(first * 4);
    expect(v.ch.pos.y).toBeLessThan(SEA_Y - 2);
    w.dispose();
    expect(new Flotation().inside).toBe(0);
  }, 60000);
});

describe('essuie-glaces', () => {
  const inp = (o: Partial<HarnessInputs>): HarnessInputs => ({ volts: 13.8, ignition: true, running: true, ecuOn: true, lights: false, braking: false, left: false, right: false, pump: true, fan: false, abs: false, windows: 0, ...o });
  it('le moteur électrique les mène à un rythme réel, puis la came les range en bas', () => {
    const h = new Harness();
    const beats = (level: number): number => {
      let turns = 0;
      let last = h.wiperAngle;
      for (let i = 0; i < 240 * 20; i++) {
        h.step(1 / 240, inp({ wipers: level, wetGlass: 1 }));
        if (h.wiperAngle < last) turns++;
        last = h.wiperAngle;
      }
      return turns * 3;
    };
    const slow = beats(1);
    expect(slow).toBeGreaterThan(30);
    expect(slow).toBeLessThan(55);
    expect(h.get('essuie').I).toBeGreaterThan(1.5);
    expect(h.get('essuie').I).toBeLessThan(9);
    expect(beats(2)).toBeGreaterThan(slow);
    for (let i = 0; i < 240 * 3; i++) h.step(1 / 240, inp({ wipers: 0 }));
    expect(h.wiperAngle).toBe(0);
    expect(h.get('essuie').I).toBe(0);
  });
  it('fusible retiré : ils s’arrêtent au milieu du pare-brise', () => {
    const h = new Harness();
    for (let i = 0; i < 100; i++) h.step(1 / 240, inp({ wipers: 1 }));
    h.replaceFuse('essuie');
    for (let i = 0; i < 480; i++) h.step(1 / 240, inp({ wipers: 1 }));
    const a = h.wiperAngle;
    for (let i = 0; i < 480; i++) h.step(1 / 240, inp({ wipers: 1 }));
    expect(h.wiperAngle).toBe(a);
    expect(a).toBeGreaterThan(0);
  });
});

describe('météo', () => {
  it('un temps en remplace un autre en douceur ; la route se mouille puis sèche', () => {
    const w = new Weather();
    w.set('pluie');
    w.update(1);
    expect(w.changing).toBe(true);
    expect(w.now.rain).toBeLessThan(WEATHERS.pluie.rain);
    for (let i = 0; i < 60 * 60; i++) w.update(1 / 60);
    expect(w.now).toEqual(WEATHERS.pluie);
    expect(w.wet).toBeGreaterThan(0.7);
    w.set('clair');
    for (let i = 0; i < 60 * 150; i++) w.update(1 / 60);
    expect(w.wet).toBe(0);
  });
  it('orage : le tonnerre suit l’éclair, plus tard s’il est loin', () => {
    const w = new Weather();
    w.set('orage', true);
    let seen = 0;
    for (let i = 0; i < 60 * 90; i++) {
      const n = w.thunder.length;
      w.update(1 / 60);
      if (w.thunder.length > n) {
        seen++;
        const b = w.thunder[w.thunder.length - 1];
        expect(b.in).toBeGreaterThan(1.5);
        expect(b.in).toBeLessThan(12.5);
      }
    }
    expect(seen).toBeGreaterThan(2);
  });
});
