import { describe, expect, it } from 'vitest';
import { geometryStats } from '../src/render/geo';
import { beltPath, buildAlternator, buildBattery, buildClutch, buildCutEngine, buildDiffGears, buildGearboxCut, buildManifold, buildStarter } from '../src/render/parts/cutawayParts';
import { buildGearbox } from '../src/render/parts/powertrainParts';
import { Clutch, Gearbox } from '../src/sim/drivetrain';
import { TREAD_NEW_MM, TireState } from '../src/sim/tireState';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';

const run = (t: TireState, s: number, slipPower: number, speed = 15): void => {
  for (let i = 0; i < s * 240; i++) t.update(1 / 240, { slipPower, fn: 3400, speed, inContact: true });
};

describe('embrayage et synchros', () => {
  it('le patinage chauffe la garniture, réduit le couple transmissible, puis l’embrayage refroidit', () => {
    const c = new Clutch(car.clutch);
    const fresh = c.capacity();
    for (let i = 0; i < 240 * 6; i++) c.heat(1 / 240, 200, 250); // 50 kW pendant 6 s
    expect(c.liningC).toBeGreaterThan(350);
    expect(c.capacity()).toBeLessThan(0.85 * fresh);
    expect(c.lining).toBeLessThan(1);
    const hot = c.liningC;
    for (let i = 0; i < 240 * 30; i++) c.heat(1 / 240, 0, 0);
    expect(c.liningC).toBeLessThan(hot - 100);
  });
  it('la synchronisation dure plus longtemps quand l’écart de vitesse est grand', () => {
    const time = (dw: number): number => {
      const g = new Gearbox(car.gearbox);
      g.request(2, 0, true, dw);
      let t = 0;
      while (g.isShifting && t < 2) {
        g.update(1 / 240);
        t += 1 / 240;
      }
      return t;
    };
    expect(time(300)).toBeGreaterThan(time(50) + 0.05);
    expect(time(300)).toBeLessThan(0.5);
  });
  it('sans embrayer : craquement, puis passage en force au 3e essai, et le synchro finit détruit', () => {
    const g = new Gearbox(car.gearbox);
    expect(g.request(2, 1, false, 100)).toBe(false);
    expect(g.request(2, 1, false, 100)).toBe(false);
    expect(g.request(2, 1, false, 100)).toBe(true);
    expect(g.synchro[1]).toBeLessThan(0.8);
    for (let i = 0; i < 60; i++) {
      g.request(0, 0, false); // point mort, puis nouvel essai sans embrayer
      g.request(3, 1, false, 100);
    }
    expect(g.synchro[2]).toBe(0);
    g.update(3);
    expect(g.request(3, 0, false, 0)).toBe(false);
    g.reset();
    expect(g.synchro.every((s) => s === 1)).toBe(true);
  });
});

describe('pneus', () => {
  it('le glissement chauffe la gomme, monte la pression, puis fait perdre de l’adhérence', () => {
    const t = new TireState(car.rear.tire);
    const p0 = t.pressureBar;
    run(t, 3, 20000);
    expect(t.surfC).toBeGreaterThan(60);
    run(t, 40, 60000, 5);
    expect(t.surfC).toBeGreaterThan(150);
    expect(t.pressureBar).toBeGreaterThan(p0 + 0.1);
    expect(t.grip()).toBeLessThan(0.92);
    expect(t.treadMm).toBeLessThan(TREAD_NEW_MM);
  });
  it('en roulant sans glisser, le pneu reste proche de sa pleine adhérence', () => {
    const t = new TireState(car.front.tire);
    run(t, 120, 300, 30);
    expect(t.grip()).toBeGreaterThan(0.94);
    expect(t.treadMm).toBeGreaterThan(TREAD_NEW_MM - 0.1);
  });
  it('gomme entièrement usée : éclatement', () => {
    const t = new TireState(car.rear.tire);
    t.treadMm = 0.001;
    run(t, 2, 60000);
    expect(t.burst).toBe(true);
    expect(t.pressureBar).toBeLessThan(0.01);
    expect(t.grip()).toBeLessThan(0.5);
  });
});

describe('pièces écorchées', () => {
  it('géométries finies ; le trajet de courroie est fermé et à pas constant', () => {
    const gb = buildGearbox(car.gearbox);
    const gc = buildGearboxCut(car.gearbox, gb.gearX, gb.centerDistance);
    const all = [...Object.values(buildCutEngine(car.engine)), buildManifold(car.engine), ...Object.values(buildClutch()), gc.casing, gc.cut, gc.sleeve, gc.revIdler, gc.revMain, ...Object.values(buildDiffGears(car.gearbox.finalDrive)), ...Object.values(buildAlternator(0.024, 0.066)), ...Object.values(buildStarter()), buildBattery().shell];
    for (const g of all) expect(geometryStats(g).finite).toBe(true);
    const p = beltPath([
      { z: 0, y: 0, r: 0.062 },
      { z: -0.2, y: 0.075, r: 0.024 },
    ]);
    for (let i = 0; i < p.length; i++) {
      const q = p[(i + 1) % p.length];
      expect(Math.hypot(q.z - p[i].z, q.y - p[i].y)).toBeLessThan(0.0045);
    }
  });
});
