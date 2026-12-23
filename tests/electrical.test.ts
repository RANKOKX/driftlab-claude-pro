import { describe, expect, it } from 'vitest';
import { Gearbox, solveDriveline } from '../src/sim/drivetrain';
import { ElectricalSystem } from '../src/sim/electrical';
import { Engine } from '../src/sim/engine';
import { Vehicle } from '../src/sim/vehicle';
import { PhysicsWorld } from '../src/sim/world';
import { AlertTracker, evaluate, high, low } from '../src/ui/alerts';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';

const dt = 1 / 240;

/** Moteur seul + circuit électrique : clé en position démarrage, sans voiture. */
function crank(soc: number, seconds = 2.5): { started: boolean; t: number; vmin: number; imax: number; clicks: number; rpm: number; crankRpm: number } {
  const e = new Engine(car.engine);
  const el = new ElectricalSystem(car.electrical);
  el.soc = soc;
  e.ignition = true;
  e.starter = true;
  let vmin = 99;
  let imax = 0;
  let t = -1;
  let rpmSum = 0;
  let n = 0;
  for (let i = 0; i < seconds / dt; i++) {
    el.step(dt, { ignition: true, starterCmd: e.starter, engineOmega: e.omega, running: e.running, braking: false, health: 1 });
    e.ecuPowered = el.ecuPowered;
    e.starterTorque = el.starterTorque;
    e.alternatorTorque = el.alternatorTorque;
    e.computeNetTorque(dt);
    e.integrate(dt, 0);
    if (el.starterCurrent > 0) {
      vmin = Math.min(vmin, el.voltage);
      imax = Math.max(imax, el.starterCurrent);
    }
    if (!e.running && i > 24) {
      rpmSum += e.rpm;
      n++;
    }
    if (e.running && t < 0) {
      t = i * dt;
      break;
    }
  }
  return { started: t >= 0, t, vmin, imax, clicks: el.clicks, rpm: e.rpm, crankRpm: rpmSum / Math.max(n, 1) };
}

describe('batterie et démarreur', () => {
  it('batterie pleine : démarre en moins de 1,2 s, fort appel de courant et chute de tension', () => {
    const r = crank(0.95);
    expect(r.started).toBe(true);
    expect(r.t).toBeLessThan(1.2);
    expect(r.imax).toBeGreaterThan(200);
    expect(r.imax).toBeLessThan(500);
    expect(r.vmin).toBeGreaterThan(7.5);
    expect(r.vmin).toBeLessThan(11);
  });
  it('batterie faible : lancement nettement plus lent', () => {
    expect(crank(0.35).crankRpm).toBeLessThan(0.85 * crank(0.95).crankRpm);
  });
  it('batterie presque morte : le contacteur claque (« clic-clic ») et le moteur ne démarre pas', () => {
    for (const soc of [0.1, 0]) {
      const r = crank(soc);
      expect(r.started).toBe(false);
      expect(r.clicks).toBeGreaterThanOrEqual(3);
      expect(r.rpm).toBeLessThan(120);
    }
  });
  it('batterie détruite (dégâts) : tension effondrée, calculateur hors tension', () => {
    const el = new ElectricalSystem(car.electrical);
    el.step(dt, { ignition: true, starterCmd: false, engineOmega: 0, running: false, braking: false, health: 0 });
    expect(el.voltage).toBeLessThan(car.electrical.ecuMinV);
    expect(el.ecuPowered).toBe(false);
  });
});

describe('alternateur et consommateurs', () => {
  const run = (el: ElectricalSystem, rpm: number, seconds: number, running = true, step = 1 / 30): void => {
    for (let i = 0; i < seconds / step; i++) el.step(step, { ignition: true, starterCmd: false, engineOmega: (rpm * Math.PI) / 30, running, braking: false, health: 1 });
  };
  it('moteur tournant : recharge la batterie (ΔSOC = ∫I dt / capacité) à tension régulée', () => {
    const el = new ElectricalSystem(car.electrical);
    el.soc = 0.5;
    run(el, 2500, 0.1);
    const i = -el.batteryCurrent;
    const before = el.soc;
    run(el, 2500, 60);
    expect(i).toBeGreaterThan(10);
    expect((el.soc - before) * car.electrical.battery.capacityAh * 3600).toBeGreaterThan(0.6 * i * 60);
    expect(el.voltage).toBeLessThanOrEqual(car.electrical.alternator.regulatedV + 1e-6);
    expect(el.voltage).toBeGreaterThan(13);
    expect(el.chargeWarning).toBe(false);
    expect(el.alternatorTorque).toBeGreaterThan(0.5);
    expect(el.alternatorTorque).toBeLessThan(20);
  });
  it('contact mis moteur arrêté : la batterie se décharge dans les consommateurs, témoin allumé', () => {
    const el = new ElectricalSystem(car.electrical);
    el.soc = 0.8;
    run(el, 0, 600, false, 1 / 2);
    const l = car.electrical.loads;
    expect(0.8 - el.soc).toBeCloseTo(((l.ignitionA + l.pumpA) * 600) / (car.electrical.battery.capacityAh * 3600), 3);
    expect(el.chargeWarning).toBe(true);
  });
});

/** Démarrage à l'élan, sans voiture 3D : roues (inertie = masse de la voiture) → boîte → embrayage collé → moteur. */
function rollStart(v0: number, ignition: boolean, soc = 0): { running: boolean; rpm: number; vMin: number } {
  const e = new Engine(car.engine);
  const el = new ElectricalSystem(car.electrical);
  el.soc = soc;
  const gb = new Gearbox(car.gearbox);
  const G = gb.ratioOf(2) * gb.finalRatio;
  const R = car.rear.tire.radius;
  const Iw = car.rear.tire.wheelInertia + 0.5 * car.mass * R * R;
  e.ignition = ignition;
  let w = v0 / R;
  let vMin = v0;
  for (let i = 0; i < 2.5 / dt; i++) {
    el.step(dt, { ignition, starterCmd: false, engineOmega: e.omega, running: e.running, braking: false, health: 1 });
    e.ecuPowered = el.ecuPowered;
    e.alternatorTorque = el.alternatorTorque;
    const Te = e.computeNetTorque(dt);
    const resist = (0.011 * car.mass * 9.81 * R * Math.min(w, 1)) / 2;
    const o = solveDriveline({ dt, engineOmega: e.omega, engineInertia: car.engine.inertia, engineTorque: Te, clutchCapacity: car.clutch.maxTorque, ratio: G, finalRatio: gb.finalRatio, efficiency: 0.93, inputInertia: car.gearbox.inputInertia, propInertia: car.gearbox.propInertia, wheelInertia: Iw, wL: w, wR: w, resistL: resist, resistR: resist, kL: 0, kR: 0, diff: car.diff });
    w = Math.max(0, w + o.dWL);
    e.integrate(dt, o.clutchTorque);
    vMin = Math.min(vMin, w * R);
  }
  return { running: e.running, rpm: e.rpm, vMin };
}

describe('démarrage à l\'élan (physique roues → transmission → moteur, démarreur hors service)', () => {
  it('batterie vide, 2e engagée, 18 km/h : les roues entraînent le vilebrequin et le moteur démarre', () => {
    const r = rollStart(5, true);
    expect(r.running).toBe(true);
    expect(r.rpm).toBeGreaterThan(700);
    expect(r.vMin).toBeLessThan(5); // la compression freine la voiture avant que la combustion ne reprenne
  });
  it('trop lent (1 km/h) : pas de démarrage, la voiture s\'arrête', () => {
    const r = rollStart(0.3, true);
    expect(r.running).toBe(false);
    expect(r.vMin).toBeLessThan(0.1);
  });
  it('contact coupé : entraîné ou non, le moteur ne démarre pas (frein moteur seulement)', () => {
    const r = rollStart(8, false);
    expect(r.running).toBe(false);
    expect(r.vMin).toBeLessThan(7.5);
  });
});

describe('seuils d\'alerte de la télémétrie', () => {
  it('helpers : haut et bas, orange puis rouge, retour à la normale', () => {
    expect([high(400, 450, 650), high(500, 450, 650), high(700, 450, 650)]).toEqual(['ok', 'warn', 'bad']);
    expect([low(20, 7, 3), low(5, 7, 3), low(2, 7, 3)]).toEqual(['ok', 'warn', 'bad']);
  });
  it('sur un véhicule : essence basse, disques brûlants, tension basse passent en rouge puis redeviennent normaux', async () => {
    const v = new Vehicle(car, await PhysicsWorld.create());
    const tr = new AlertTracker();
    v.engine.ignition = true;
    v.electrical.voltage = 12.4;
    let lv = evaluate(v, tr);
    expect(lv.fuel).toBe('ok');
    expect(lv.disc).toBe('ok');
    expect(lv.volt).toBe('ok');
    v.fuel.volumeL = 2;
    v.brakes.discT[0] = 700;
    v.electrical.voltage = 11;
    lv = evaluate(v, tr);
    expect(lv.fuel).toBe('bad');
    expect(lv.disc).toBe('bad');
    expect(lv.volt).toBe('bad');
    v.fuel.volumeL = 40;
    v.brakes.discT[0] = 100;
    v.electrical.voltage = 12.6;
    lv = evaluate(v, tr);
    expect(lv.fuel).toBe('ok');
    expect(lv.disc).toBe('ok');
    expect(lv.volt).toBe('ok');
  });
  it('variation brutale : une vidange rapide du réservoir passe en rouge même à niveau élevé', async () => {
    const v = new Vehicle(car, await PhysicsWorld.create());
    const tr = new AlertTracker();
    tr.update(0.1, { fuel: 40 });
    tr.update(0.1, { fuel: 39.5 });
    v.fuel.volumeL = 39.5;
    expect(evaluate(v, tr).fuel).toBe('bad');
  });
});
