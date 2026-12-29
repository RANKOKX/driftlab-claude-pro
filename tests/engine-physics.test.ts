import { describe, expect, it } from 'vitest';
import { Engine } from '../src/sim/engine';
import { autoIgnitionDelay, flameArea, flameRadius, flameVolume, laminarSpeed } from '../src/sim/flame';
import { FuelRail } from '../src/sim/fuelRail';
import { AFR_STOICH, LHV, R_AIR, R_PROD, dissociation, energy } from '../src/sim/gas';
import { LiquidTank } from '../src/sim/liquid';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';

const dt = 1 / 240;
const spin = (rpm: number, pedal: number, seconds: number, prep: (e: Engine) => void = () => {}): Engine => {
  const e = new Engine(car.engine);
  e.ignition = e.running = true;
  e.omega = (rpm * Math.PI) / 30;
  e.pedal = pedal;
  prep(e);
  for (let i = 0; i < seconds / dt; i++) {
    e.computeNetTorque(dt);
    e.psi = (e.psi + e.omega * dt) % (4 * Math.PI);
  }
  return e;
};

describe('chimie et flamme, comparées aux valeurs publiées', () => {
  it('température de flamme adiabatique essence-air (1 atm, 298 K, pression constante) : 2 200–2 330 K (littérature ≈ 2 270 K)', () => {
    let lo = 1500;
    let hi = 3200;
    const m = 1 + AFR_STOICH;
    const h0 = LHV + energy(AFR_STOICH, 0, 1, 298.15, 101325) + AFR_STOICH * R_AIR * 298.15;
    for (let i = 0; i < 40; i++) {
      const T = 0.5 * (lo + hi);
      if (energy(0, m, 0, T, 101325) + m * R_PROD * T < h0) lo = T;
      else hi = T;
    }
    expect(lo).toBeGreaterThan(2200);
    expect(lo).toBeLessThan(2330);
  });
  it('dissociation : négligeable à 1 500 K, sensible à 2 800 K, réduite par la pression', () => {
    expect(dissociation(1500, 1)[0]).toBeLessThan(0.002);
    expect(dissociation(2800, 1)[0]).toBeGreaterThan(0.15);
    expect(dissociation(2800, 50)[0]).toBeLessThan(0.6 * dissociation(2800, 1)[0]);
  });
  it('vitesse laminaire : 0,25–0,40 m/s à richesse 1 ; nulle hors des limites d’inflammabilité ou avec trop de gaz brûlés', () => {
    const s = laminarSpeed(298, 101325, 1, 0);
    expect(s).toBeGreaterThan(0.25);
    expect(s).toBeLessThan(0.4);
    expect(laminarSpeed(700, 2e6, 1, 0)).toBeGreaterThan(2 * s);
    expect(laminarSpeed(298, 101325, 0.4, 0)).toBe(0);
    expect(laminarSpeed(298, 101325, 1, 0.5)).toBe(0);
  });
  it('front sphérique coupé par la chambre : dV/dr = surface, et inversion exacte', () => {
    for (const r of [0.004, 0.012, 0.03, 0.044]) {
      const num = (flameVolume(r + 1e-6, 0.012, 0.043) - flameVolume(r - 1e-6, 0.012, 0.043)) / 2e-6;
      expect(Math.abs(num / flameArea(r, 0.012, 0.043) - 1)).toBeLessThan(1e-3);
      expect(flameRadius(flameVolume(r, 0.012, 0.043), 0.012, 0.043, 0.02)).toBeCloseTo(r, 4);
    }
  });
  it('auto-inflammation : plus rapide quand les gaz sont chauds et comprimés, retardée par l’indice d’octane', () => {
    expect(autoIgnitionDelay(900, 5e6, 95)).toBeLessThan(autoIgnitionDelay(750, 3e6, 95));
    expect(autoIgnitionDelay(850, 4e6, 98)).toBeGreaterThan(autoIgnitionDelay(850, 4e6, 91));
  });
});

describe('chaîne essence → pression → piston → vilebrequin', () => {
  it('1er principe : énergie de l’essence = parois + échappement + travail des gaz (à 1 % près)', () => {
    for (const [rpm, pedal] of [[1500, 1], [3000, 0.4], [6000, 1]] as const) {
      const w = spin(rpm, pedal, 1.2).work;
      expect(w.chemical).toBeGreaterThan(0);
      expect(Math.abs(w.chemical - w.wall - w.exhaust - w.gasWork) / w.chemical).toBeLessThan(0.01);
      const eff = w.gasWork / w.chemical;
      expect(eff).toBeGreaterThan(0.25); // rendement indiqué plausible, jamais au-delà du cycle idéal (≈ 0,6)
      expect(eff).toBeLessThan(0.46);
    }
  });
  it('durée de combustion non imposée : elle varie avec le régime et la richesse ; gaz brûlés à 2 400–3 000 K', () => {
    const e = spin(4000, 1, 0.8);
    expect(e.burnDeg).toBeGreaterThan(12);
    expect(e.burnDeg).toBeLessThan(40);
    const Tb = Math.max(...e.traces[0].Tb);
    expect(Tb).toBeGreaterThan(2400);
    expect(Tb).toBeLessThan(3000);
  });
  it('bougie débranchée : ce cylindre ne brûle rien, le couple chute d’un quart au moins ; les autres continuent', () => {
    const ok = spin(3000, 1, 0.8);
    const cut = spin(3000, 1, 0.8, (e) => (e.plugs[1] = false));
    expect(Math.max(...cut.traces[1].x)).toBeLessThan(0.01);
    expect(Math.max(...cut.traces[0].x)).toBeGreaterThan(0.95);
    expect(cut.power.gasWork).toBeLessThan(0.78 * ok.power.gasWork);
    expect(cut.power.gasWork).toBeGreaterThan(0.6 * ok.power.gasWork);
  });
  it('sans aucune étincelle, le moteur lancé ralentit et s’arrête ; sans pompe, la rampe se vide et il s’éteint', () => {
    const free = (prep: (e: Engine) => void): Engine => {
      const e = new Engine(car.engine);
      e.ignition = e.running = true;
      e.omega = 200;
      for (let i = 0; i < 10 / dt; i++) {
        prep(e);
        e.computeNetTorque(dt);
        e.integrate(dt, 0);
      }
      return e;
    };
    expect(free(() => {}).rpm).toBeGreaterThan(600);
    expect(free((e) => e.plugs.fill(false)).rpm).toBeLessThan(5);
    const dry = free((e) => (e.rail.wet = false));
    expect(dry.rail.bar).toBeLessThan(0.3); // au ralenti, la pression restante fait tourner le moteur ≈ 7 s, puis plus rien
    expect(dry.rpm).toBeLessThan(5);
  });
  it('ralenti : stable entre 750 et 950 tr/min, moins de 1,2 L/h', () => {
    const e = new Engine(car.engine);
    e.ignition = e.running = true;
    e.omega = 90;
    let lo = 1e9;
    let hi = 0;
    let fuel = 0;
    for (let i = 0; i < 10 / dt; i++) {
      e.alternatorTorque = 2.5;
      e.computeNetTorque(dt);
      e.integrate(dt, 0);
      if (i * dt > 6) {
        lo = Math.min(lo, e.rpm);
        hi = Math.max(hi, e.rpm);
        fuel += e.fuelFlowKgs * dt;
      }
    }
    expect(lo).toBeGreaterThan(750);
    expect(hi).toBeLessThan(950);
    expect((fuel / 4 / 0.745) * 3600).toBeLessThan(1.2);
  });
});

describe('essence liquide', () => {
  it('Saint-Venant : volume exact et épaisseur jamais négative, même violemment secoué ; surface plane au repos', () => {
    const t = car.fuel.tank;
    const l = new LiquidTank(14, 10, t.lx, t.ly, t.lz);
    l.setVolume(0.02);
    for (let i = 0; i < 1200; i++) l.step(dt, 20 * Math.sin(i * 0.07), 15 * Math.cos(i * 0.05), 9.81);
    expect(l.volume).toBeCloseTo(0.02, 12);
    expect(Math.min(...l.h)).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < 240 * 40; i++) l.step(dt, 0, 0, 9.81);
    expect(Math.max(...l.h) - Math.min(...l.h)).toBeLessThan(1e-3);
  });
  it('rampe : le régulateur tient 3 bar, une pompe sous 8 V débite moins, une pompe à sec laisse tomber la pression', () => {
    const r = new FuelRail(car.engine.thermo.injection);
    for (let i = 0; i < 240; i++) r.step(dt, 3e-3 * dt);
    expect(r.bar).toBeCloseTo(3, 2);
    const full = r.pumpFlow;
    r.volts = 8;
    r.step(dt, 0);
    expect(r.pumpFlow).toBeLessThan(0.6 * full);
    r.wet = false;
    for (let i = 0; i < 240; i++) r.step(dt, r.injectorFlow(9e4) * dt);
    expect(r.bar).toBeLessThan(0.3);
  });
});
