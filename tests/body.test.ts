import { describe, expect, it } from 'vitest';
import { Cooling, oilViscosity } from '../src/sim/cooling';
import { ElasticDriveline } from '../src/sim/drivetrain';
import { Harness, type HarnessInputs } from '../src/sim/harness';
import { crushForce, foldHalfLength, MATTER } from '../src/sim/materials';
import { Vehicle, type DriveInputs } from '../src/sim/vehicle';
import { PHYSICS_DT as dt, PhysicsWorld } from '../src/sim/world';
import { sportCoupe } from '../src/vehicles/sportCoupe';

const I = (o: Partial<DriveInputs> = {}): DriveInputs => ({ throttle: 0, brake: 0, handbrake: 0, steer: 0, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false, ...o });
const make = async (): Promise<{ w: PhysicsWorld; v: Vehicle; run: (n: number, o?: Partial<DriveInputs>) => void }> => {
  const w = await PhysicsWorld.create();
  const v = new Vehicle(sportCoupe, w);
  const run = (n: number, o: Partial<DriveInputs> = {}): void => {
    for (let i = 0; i < n; i++) {
      v.step(dt, I({ ...o, toggleIgnition: !!o.toggleIgnition && i === 0 }));
      w.step();
    }
  };
  return { w, v, run };
};
const wall = async (kmh: number) => {
  const m = await make();
  m.w.addStaticBox([20, 1, 0], [1, 1, 2]);
  m.v.launch(15.5, 0, 0, kmh / 3.6);
  let g = 0;
  let last = m.v.ch.vel.x;
  for (let i = 0; i < 240; i++) {
    m.run(1);
    g = Math.max(g, (last - m.v.ch.vel.x) / dt / 9.81);
    last = m.v.ch.vel.x;
  }
  return { ...m, g };
};

describe('tôle froissée', () => {
  it('un longeron résiste comme un tube réel qui se plie en accordéon', () => {
    const F = crushForce(MATTER.hle, 0.08, 0.002);
    expect(F).toBeGreaterThan(60e3);
    expect(F).toBeLessThan(110e3);
    expect(foldHalfLength(0.08, 0.002)).toBeCloseTo(0.023, 2);
  });

  it('mur à 56 km/h : même écrasement que les vrais crash-tests (42 à 64 cm), la tôle absorbe l’énergie', async () => {
    const { v, g } = await wall(56);
    const c = v.crash.regionCrush('avant');
    expect(c).toBeGreaterThan(0.42);
    expect(c).toBeLessThan(0.64);
    expect(g).toBeGreaterThan(20);
    expect(g).toBeLessThan(60);
    const Ec = 0.5 * (v.sprungMass + v.unsprung) * (56 / 3.6) ** 2;
    expect(v.crash.absorbed).toBeGreaterThan(0.75 * Ec);
    expect(v.crash.absorbed).toBeLessThan(1.05 * Ec);
    // comme l'exigent les essais réels : portières fermées et réservoir étanche
    expect(v.panel('porteG').latched && v.panel('porteD').latched).toBe(true);
    expect(v.panel('porteG').jammed).toBe(false);
    expect(v.fuel.leakLps).toBe(0);
    // mais phares, radiateur et pare-brise sont touchés
    expect(v.harness.beamL.ok).toBe(false);
    expect(v.cooling.leak).toBeGreaterThan(0);
    expect(v.windshieldOk).toBe(false);
  });

  it('un choc de parking à 4 km/h ne laisse pas de marque, à 30 km/h si', async () => {
    expect((await wall(4)).v.crash.regionCrush('avant')).toBeLessThan(0.02);
    const c = (await wall(30)).v.crash.regionCrush('avant');
    expect(c).toBeGreaterThan(0.2);
    expect(c).toBeLessThan(0.42);
  });

  it('un poteau enfonce la portière sans passer au travers', async () => {
    const { w, v, run } = await make();
    w.addStaticPole(-0.1, 1.4, 0.127, 3);
    v.launch(0, 0, 0, 0, 32 / 3.6);
    run(300);
    const c = v.crash.regionCrush('droite');
    expect(c).toBeGreaterThan(0.2);
    expect(c).toBeLessThan(0.5);
    expect(v.crash.regionCrush('gauche')).toBeLessThan(0.02);
    expect(v.panel('porteD').jammed).toBe(true);
    expect(v.panel('porteD').glassOk).toBe(false);
    expect(v.panel('porteG').glassOk).toBe(true);
    expect(v.ch.pos.z).toBeLessThan(1.4);
  });

  it('réparer rend une caisse droite, sans contact avec le mur', async () => {
    const { v, run } = await wall(56);
    v.repair();
    run(120);
    expect(v.crash.regionCrush('avant')).toBe(0);
    expect(v.harness.beamL.ok).toBe(true);
  });
});

describe('portières', () => {
  it('s’ouvre, tient ouverte, puis se referme et s’enclenche', async () => {
    const { v, run } = await make();
    run(120);
    const p = v.panel('porteG');
    p.toggle();
    run(700);
    expect(p.angle).toBeGreaterThan(0.9);
    p.toggle();
    run(700);
    expect(p.latched).toBe(true);
    expect(p.angle).toBe(0);
  });

  it('ouverte et heurtée par un poteau, elle est arrachée et la voiture perd sa masse', async () => {
    const { w, v, run } = await make();
    w.addStaticPole(8, 1.75, 0.127, 3);
    run(120);
    v.panel('porteD').toggle();
    run(600);
    const m = v.body.mass();
    v.body.setLinvel({ x: 14, y: 0, z: 0 }, true);
    for (const c of v.corners) c.omega = 14 / c.reff;
    run(240);
    expect(v.panel('porteD').detached).toBe(true);
    expect(v.loose).toHaveLength(1);
    expect(v.body.mass()).toBeLessThan(m - 20);
    v.reset();
    expect(w.debris).toHaveLength(0);
  });
});

const base: HarnessInputs = { volts: 13.2, ignition: true, running: true, ecuOn: true, lights: false, braking: false, left: false, right: false, pump: true, fan: false, abs: false, windows: 0 };

describe('faisceau électrique', () => {
  it('une ampoule de phare appelle un fort courant à froid, puis 4 A et 1 500 lumens', () => {
    const h = new Harness();
    let peak = 0;
    for (let i = 0; i < 480; i++) {
      h.step(dt, { ...base, lights: true });
      peak = Math.max(peak, h.get('phareG').I);
    }
    expect(peak).toBeGreaterThan(20);
    expect(h.get('phareG').I).toBeGreaterThan(3.7);
    expect(h.get('phareG').I).toBeLessThan(4.5);
    expect(h.beamL.flux).toBeGreaterThan(1250);
    expect(h.beamL.flux).toBeLessThan(1650);
    expect(h.get('phareG').V).toBeLessThan(13.2); // chute de tension dans le câble
    expect(h.get('phareG').blown).toBe(false);
  });

  it('batterie faible : la lumière baisse bien plus vite que la tension', () => {
    const h = new Harness();
    for (let i = 0; i < 480; i++) h.step(dt, { ...base, volts: 10, lights: true });
    expect(h.beamL.flux).toBeLessThan(700);
    expect(h.beamL.flux).toBeGreaterThan(300);
  });

  it('un court-circuit fait fondre son fusible, et lui seul', () => {
    const h = new Harness();
    h.get('phareG').short = true;
    let t = 0;
    while (!h.get('phareG').blown && t < 1) {
      h.step(dt, { ...base, lights: true });
      t += dt;
    }
    expect(t).toBeLessThan(0.05);
    for (let i = 0; i < 240; i++) h.step(dt, { ...base, lights: true });
    expect(h.beamL.flux).toBeLessThan(20);
    expect(h.beamR.flux).toBeGreaterThan(1200);
  });

  it('sans le fusible de la pompe, le moteur finit par caler', async () => {
    const { v, run } = await make();
    run(700, { toggleIgnition: true });
    expect(v.engine.running).toBe(true);
    v.harness.replaceFuse('pompe');
    run(2400);
    expect(v.engine.running).toBe(false);
  });
});

describe('arbres et refroidissement', () => {
  it('le demi-arbre se tord de τ/k et transmet tout le couple', () => {
    const s = new ElasticDriveline();
    const G = 3.6 * 3.9;
    let out = null as ReturnType<ElasticDriveline['step']> | null;
    // roues bloquées par un gros effort résistant : régime établi
    let wL = 0;
    let wR = 0;
    let we = 300;
    for (let i = 0; i < 2000; i++) {
      out = s.step({ dt, engineOmega: we, engineInertia: 0.15, engineTorque: 100, clutchCapacity: 100, ratio: G, finalRatio: 3.9, efficiency: 0.94, inputInertia: 0.03, propInertia: 0.05, wheelInertia: 1.3, wL, wR, resistL: wL * 2000, resistR: wR * 2000, kL: 2000, kR: 2000, diff: sportCoupe.diff });
      wL += out.dWL;
      wR += out.dWR;
      we = 300;
    }
    expect(out!.driveL + out!.driveR).toBeCloseTo(100 * G * 0.94, 0);
    expect(s.twistL).toBeCloseTo(out!.driveL / s.k, 3);
  });

  it('radiateur percé en charge : le moteur surchauffe ; intact, il reste tiède', () => {
    const run = (leak: number): Cooling => {
      const c = new Cooling();
      c.leak = leak;
      for (let i = 0; i < 240 * 240; i++) c.step(dt, { wallHeat: 34000, frictionHeat: 9000, rpm: 4000, speed: 28, fanOmega: c.fan ? 200 : 0 });
      return c;
    };
    const ok = run(0);
    expect(ok.water).toBeGreaterThan(80);
    expect(ok.water).toBeLessThan(108);
    expect(ok.wear).toBe(0);
    expect(run(0.1).wear).toBeGreaterThan(0);
    expect(oilViscosity(40)).toBeGreaterThan(4 * oilViscosity(100));
  });
});
