import { describe, expect, it } from 'vitest';
import { Engine, SliderCrank, valveLift } from '../src/sim/engine';
import { Clutch, Gearbox, solveDriveline } from '../src/sim/drivetrain';
import { SuspensionGeometry, makePose } from '../src/sim/suspensionGeometry';
import { TIRE_B, TIRE_C, adhesionCurve, tireForces } from '../src/sim/tire';
import { SteerLinkage } from '../src/sim/steering';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';
import { RPM_TO_RAD, RAD_TO_RPM } from '../src/sim/math';

describe('cinématique bielle-manivelle', () => {
  const kin = new SliderCrank(car.engine);
  it('course = cylindrée / alésage', () => {
    expect(kin.drop(0)).toBeCloseTo(0, 12);
    expect(kin.drop(Math.PI)).toBeCloseTo(car.engine.stroke, 10);
  });
  it('dDrop est la dérivée de drop', () => {
    for (const th of [0.3, 1.1, 2.4, 4.0, 5.5]) {
      const h = 1e-6;
      const num = (kin.drop(th + h) - kin.drop(th - h)) / (2 * h);
      expect(kin.dDrop(th)).toBeCloseTo(num, 6);
    }
  });
  it('cylindrée ≈ 2,0 L', () => {
    expect(kin.vSwept * car.engine.cylinders).toBeGreaterThan(1.95e-3);
    expect(kin.vSwept * car.engine.cylinders).toBeLessThan(2.05e-3);
  });
});

/** Banc d'essai : moteur à régime imposé, `pedal` constant ; moyenne sur la seconde moitié (le circuit d'air s'établit). */
function dyno(rpm: number, pedal = 1, seconds = 0.9): { torque: number; pmax: number; map: number; fuelLph: number; dfco: boolean } {
  const e = new Engine(car.engine);
  e.ignition = true;
  e.running = true;
  e.omega = rpm * RPM_TO_RAD;
  e.pedal = pedal;
  const dt = 1 / 240;
  let sum = 0;
  let fuel = 0;
  let n = 0;
  let pmax = 0;
  for (let i = 0; i < seconds / dt; i++) {
    const t = e.computeNetTorque(dt);
    e.psi = (e.psi + e.omega * dt) % (4 * Math.PI);
    if (i > (seconds * 0.5) / dt) {
      sum += t;
      fuel += e.fuelFlowKgs;
      n++;
      pmax = Math.max(pmax, e.pmaxBar);
    }
  }
  return { torque: sum / n, pmax, map: e.pm / 1e5, fuelLph: (fuel / n / 0.745) * 3600, dfco: e.dfco };
}

describe('moteur thermodynamique (banc)', () => {
  it('couple pleine charge issu de la pression des cylindres, à ±12 % de la courbe visée ; 110–160 kW', () => {
    const e = new Engine(car.engine);
    let maxP = 0;
    for (const rpm of [1500, 3000, 4500, 5500, 6500]) {
      const r = dyno(rpm);
      expect(Math.abs(r.torque / e.targetTorque(rpm) - 1)).toBeLessThan(0.12);
      maxP = Math.max(maxP, (r.torque * rpm * RPM_TO_RAD) / 1000);
    }
    expect(maxP).toBeGreaterThan(110);
    expect(maxP).toBeLessThan(160);
  });
  it('pleine charge : pression maximale 45–90 bar, collecteur à la pression atmosphérique', () => {
    const r = dyno(4000);
    expect(r.pmax).toBeGreaterThan(45);
    expect(r.pmax).toBeLessThan(90);
    expect(r.map).toBeGreaterThan(0.9);
  });
  it('frein moteur pied levé à 6 000 tr/min (injection coupée) : −25 à −70 N·m, collecteur en dépression', () => {
    const r = dyno(6000, 0);
    expect(r.dfco).toBe(true);
    expect(r.fuelLph).toBe(0);
    expect(r.torque).toBeLessThan(-25);
    expect(r.torque).toBeGreaterThan(-70);
    expect(r.map).toBeLessThan(0.35);
  });
  it('le couple augmente avec la pédale (papillon → air → pression → couple)', () => {
    const t = [0.2, 0.45, 1].map((p) => dyno(3000, p).torque);
    expect(t[1]).toBeGreaterThan(t[0]);
    expect(t[2]).toBeGreaterThan(t[1]);
  });
  it('ordre d\'allumage 1-3-4-2 : décalages de 180° et phases de bielle correctes', () => {
    const e = new Engine(car.engine);
    const off = [0, 1, 2, 3].map((c) => e.fireOffset(c) / Math.PI);
    expect(off).toEqual([0, 3, 1, 2]); // cylindre 1 : 0°, 2 : 540°, 3 : 180°, 4 : 360°
  });
  it('soupapes : admission et échappement s\'ouvrent au bon moment du cycle, croisement au PMH', () => {
    const iv = car.engine.thermo.intakeValve;
    const ev = car.engine.thermo.exhaustValve;
    expect(valveLift(470, iv.open, iv.close, iv.maxLift)).toBeGreaterThan(0.9 * iv.maxLift);
    expect(valveLift(250, ev.open, ev.close, ev.maxLift)).toBeGreaterThan(0.9 * ev.maxLift);
    expect(valveLift(90, iv.open, iv.close, iv.maxLift)).toBe(0); // détente : soupapes fermées
    expect(valveLift(90, ev.open, ev.close, ev.maxLift)).toBe(0);
    expect(valveLift(360, iv.open, iv.close, iv.maxLift)).toBeGreaterThan(0);
    expect(valveLift(360, ev.open, ev.close, ev.maxLift)).toBeGreaterThan(0);
  });
});

describe('boîte et pont', () => {
  const gb = new Gearbox(car.gearbox);
  it('rapports issus des dents', () => {
    expect(gb.forward[0]).toBeCloseTo(43 / 12, 6);
    expect(gb.forward[5]).toBeCloseTo(24 / 31, 6);
    expect(gb.finalRatio).toBeCloseTo(51 / 11, 6);
    expect(gb.reverseRatio).toBeLessThan(0);
  });
  it('vitesse atteignable au limiteur en 6e (rapport seul, sans aérodynamique) : 270-330 km/h', () => {
    const w = (car.engine.limiterRpm * RPM_TO_RAD) / (gb.forward[5] * gb.finalRatio);
    const v = w * car.front.tire.radius * 3.6;
    expect(v).toBeGreaterThan(270);
    expect(v).toBeLessThan(330);
  });
  it('vitesse maximale réelle (puissance à la roue = traînée + roulement) : 215-265 km/h', () => {
    const e = new Engine(car.engine);
    const R = car.front.tire.radius;
    const G = gb.forward[5] * gb.finalRatio;
    let vmax = 0;
    for (let v = 40; v < 100; v += 0.1) {
      const rpm = (v / R) * G * RAD_TO_RPM;
      if (rpm > car.engine.limiterRpm) break;
      const t = e.targetTorque(rpm) * car.gearbox.efficiency;
      const thrust = (t * G) / R;
      const drag = 0.5 * car.aero.rho * car.aero.cdA * v * v + car.front.tire.rollingResistance * car.mass * 9.81;
      if (thrust > drag) vmax = v;
    }
    expect(vmax * 3.6).toBeGreaterThan(215);
    expect(vmax * 3.6).toBeLessThan(265);
  });
  it('synchros : passage refusé embrayage collé en manuel, accepté en assisté', () => {
    const g = new Gearbox(car.gearbox);
    expect(g.request(1, 1, false)).toBe(false);
    expect(g.grindTimer).toBeGreaterThan(0);
    expect(g.request(1, 0, false)).toBe(true);
    expect(g.ratio).toBe(0); // point mort pendant la synchro
    g.update(1);
    expect(g.gear).toBe(1);
    expect(g.ratio).toBeCloseTo(43 / 12, 6);
  });
  it("embrayage : engagement monotone de 1 à 0 et inversion cohérente", () => {
    const c = new Clutch(car.clutch);
    let prev = 2;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const e = c.engagement(p);
      expect(e).toBeLessThanOrEqual(prev + 1e-12);
      prev = e;
    }
    for (const e of [0.1, 0.5, 0.9]) expect(c.engagement(c.pedalForEngagement(e))).toBeCloseTo(e, 4);
  });
});

describe('solveur de chaîne cinématique', () => {
  const G = 3.583 * (43 / 11);
  const base = {
    dt: 1 / 240,
    engineInertia: car.engine.inertia,
    ratio: G,
    finalRatio: 43 / 11,
    efficiency: 1,
    inputInertia: car.gearbox.inputInertia,
    propInertia: car.gearbox.propInertia,
    wheelInertia: 1.25,
    kL: 0,
    kR: 0,
    diff: { type: 'open' as const, preload: 0, powerRamp: 0, coastRamp: 0 },
  };
  it('embrayage collé : le moteur et la transmission convergent vers la même vitesse', () => {
    let wE = 100;
    let wL = 5;
    let wR = 5;
    for (let i = 0; i < 600; i++) {
      const o = solveDriveline({ ...base, engineOmega: wE, engineTorque: 0, clutchCapacity: 1e6, wL, wR, resistL: 0, resistR: 0 });
      wE += (base.dt * (0 - o.clutchTorque)) / base.engineInertia;
      wL += o.dWL;
      wR += o.dWR;
    }
    expect(Math.abs(wE - G * 0.5 * (wL + wR)) / wE).toBeLessThan(0.02);
    // la quantité de mouvement angulaire (côté moteur + côté roues ramenée) est conservée
    const Ieq = base.engineInertia + (2 * 1.25 + base.propInertia * (43 / 11) ** 2 + base.inputInertia * G * G) / (G * G);
    expect(wE).toBeCloseTo((base.engineInertia * 100 + (2 * 1.25 + base.propInertia * (43 / 11) ** 2 + base.inputInertia * G * G) / (G * G) * (G * 5)) / Ieq, 0);
  });
  it('capacité limitée : le couple transmis est borné et le patinage persiste', () => {
    const o = solveDriveline({ ...base, engineOmega: 400, engineTorque: 200, clutchCapacity: 150, wL: 5, wR: 5, resistL: 0, resistR: 0 });
    expect(o.clutchTorque).toBeCloseTo(150, 6);
  });
  it('différentiel ouvert : couples égaux et vitesses indépendantes sous charge asymétrique', () => {
    const o = solveDriveline({ ...base, engineOmega: 300, engineTorque: 150, clutchCapacity: 400, wL: 10, wR: 10, resistL: 5, resistR: 400 });
    expect(Math.abs(o.driveL - o.driveR)).toBeLessThan(1e-6 + 0.05 * Math.abs(o.driveL + o.driveR));
    expect(o.dWL).toBeGreaterThan(o.dWR);
  });
  it('autobloquant : transfère du couple vers la roue qui adhère, limité par le verrouillage', () => {
    const lsd = { type: 'lsd' as const, preload: 200, powerRamp: 0.4, coastRamp: 0.2 };
    const o = solveDriveline({ ...base, diff: lsd, engineOmega: 300, engineTorque: 150, clutchCapacity: 400, wL: 30, wR: 10, resistL: 1, resistR: 300 });
    expect(o.driveR).toBeGreaterThan(o.driveL);
    expect(o.driveR - o.driveL).toBeLessThan(2 * (200 + 0.4 * Math.abs(o.carrierTorque)) + 1e-6);
  });
  it('point mort : aucun couple d\'embrayage', () => {
    const o = solveDriveline({ ...base, ratio: 0, engineOmega: 300, engineTorque: 100, clutchCapacity: 400, wL: 10, wR: 10, resistL: 0, resistR: 0 });
    expect(o.clutchTorque).toBe(0);
  });
});

describe('pneu', () => {
  const t = car.front.tire;
  it('pic de la courbe normalisée en σ = 1 et chute vers le glissement total', () => {
    expect(TIRE_B).toBeCloseTo(Math.tan(Math.PI / (2 * TIRE_C)), 12);
    let best = 0;
    let at = 0;
    for (let s = 0; s < 4; s += 0.01) {
      const f = adhesionCurve(s);
      if (f > best) (best = f), (at = s);
    }
    expect(at).toBeCloseTo(1, 1);
    expect(best).toBeCloseTo(1, 3);
    expect(adhesionCurve(20)).toBeCloseTo(Math.sin(TIRE_C * Math.PI / 2), 1);
  });
  it('la force résultante ne dépasse jamais μ·Fz (ellipse de friction)', () => {
    for (const k of [-0.3, -0.1, 0, 0.05, 0.14, 0.4])
      for (const s of [-1, -0.3, 0, 0.17, 0.6]) {
        const f = tireForces(t, 3500, k, s);
        expect(Math.hypot(f.fx, f.fy)).toBeLessThanOrEqual(t.mu0 * 3500 * 1.45);
        if (k !== 0 || s !== 0) expect(Math.hypot(f.fx, f.fy)).toBeGreaterThan(0);
      }
  });
  it('signes : glissement positif -> force positive, symétrie', () => {
    const a = tireForces(t, 3500, 0.1, 0);
    const b = tireForces(t, 3500, -0.1, 0);
    expect(a.fx).toBeGreaterThan(0);
    expect(b.fx).toBeCloseTo(-a.fx, 8);
    expect(tireForces(t, 3500, 0, 0.1).fy).toBeGreaterThan(0);
  });
  it("sensibilité à la charge : μ diminue quand Fz augmente, la force totale augmente", () => {
    const lo = tireForces(t, 2000, 0, 5);
    const hi = tireForces(t, 6000, 0, 5);
    expect(hi.fy / 6000).toBeLessThan(lo.fy / 2000);
    expect(hi.fy).toBeGreaterThan(lo.fy);
  });
  it('rigidité de dérive plausible (12–25 · Fz par radian)', () => {
    const fz = 3500;
    const h = 1e-3;
    const slope = tireForces(t, fz, 0, h).fy / h;
    expect(slope / fz).toBeGreaterThan(12);
    expect(slope / fz).toBeLessThan(25);
  });
});

describe('suspension à double triangle', () => {
  const g = new SuspensionGeometry(car.sus, [car.front.trackHalf, -car.cgHeight + car.front.tire.radius]);
  it('table monotone et course suffisante', () => {
    expect(g.zMax).toBeGreaterThan(0.12);
    expect(g.zMin).toBeLessThan(-0.12);
    let prev = -1;
    for (let z = g.zMin; z <= g.zMax; z += 0.005) {
      const y = g.poseAt(z, makePose()).wheel[1];
      expect(y).toBeGreaterThan(prev);
      prev = y;
    }
  });
  it('le débattement de la pose correspond à la demande', () => {
    for (const z of [-0.08, 0, 0.06]) expect(g.poseAt(z, makePose()).z).toBeCloseTo(z, 6);
  });
  it('rapport de motion plausible (0,55–0,95) et longueurs de triangles conservées', () => {
    for (const z of [-0.08, 0, 0.08]) {
      const p = g.poseAt(z, makePose());
      expect(p.motionRatio).toBeGreaterThan(0.55);
      expect(p.motionRatio).toBeLessThan(0.95);
      const lb = p.lowerBall;
      expect(Math.hypot(lb[0] - g.lowerInner[0], lb[1] - g.lowerInner[1])).toBeCloseTo(g.lowerLen, 5);
      const ub = p.upperBall;
      expect(Math.hypot(ub[0] - g.upperInner[0], ub[1] - g.upperInner[1])).toBeCloseTo(g.upperLen, 4);
      expect(Math.hypot(ub[0] - lb[0], ub[1] - lb[1])).toBeCloseTo(g.uprightLen, 4);
    }
  });
  it('gain de carrossage négatif en compression (triangle supérieur plus court)', () => {
    const bump = g.poseAt(0.07, makePose()).camber;
    const rebound = g.poseAt(-0.07, makePose()).camber;
    expect(bump).toBeLessThan(rebound);
  });
});

describe('direction', () => {
  it('la roue intérieure braque plus que l\'extérieure : cela sort de la géométrie des biellettes', () => {
    const c = car;
    const g = new SuspensionGeometry(c.sus, [c.front.trackHalf, -c.cgHeight + c.front.tire.radius]);
    const pose = g.poseAt(0, makePose());
    const at = (rack: number): [number, number] => {
      const l = new SteerLinkage(g, c.steering);
      const r = new SteerLinkage(g, c.steering);
      let a = 0;
      let b = 0;
      for (let i = 0; i < 8; i++) {
        a = -l.solve(pose, rack, 0);
        b = r.solve(pose, -rack, 0);
      }
      return [a, b];
    };
    const [l, r] = at(0.05);
    expect(l).toBeGreaterThan(r);
    expect(r).toBeGreaterThan(0.35);
    const [l2, r2] = at(-0.05);
    expect(r2).toBeCloseTo(-l, 6);
    expect(l2).toBeCloseTo(-r, 6);
  });
});
