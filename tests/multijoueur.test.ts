import { describe, expect, it } from 'vitest';
import { overlap, type Plot } from '../src/net/double';
import { Motion } from '../src/net/motion';
import { PING, echo, kindOf, read, signed, timeOf, write, type Snap } from '../src/net/wire';

const snap = (over: Partial<Snap> = {}): Snap => ({ t: 1000, age: 4, x: 12.5, y: 0.62, z: -840.25, q: [0, 0, 0, 1], v: [20, 0, -3], w: [0, 0.4, 0], steer: 0.12, spin: [60, 60, 61, 61], rpm: 3400, gas: 0.6, brake: 0, gear: 3, low: 0.55, lamps: true, left: false, right: true, live: true, nitro: false, hand: false, away: false, jump: 7, ...over });
/** Hasard toujours le même : un essai raté doit pouvoir être refait. */
const dice = (seed: number): (() => number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

describe('messages entre joueurs', () => {
  it('une voiture envoyée est relue à l’identique, aux arrondis près', () => {
    const s = snap();
    const b = write(s, 2);
    expect(b.byteLength).toBeLessThan(80);
    const got = read(b)!;
    expect(got.slot).toBe(2);
    for (const k of ['t', 'x', 'y', 'z', 'steer', 'rpm', 'gear', 'low', 'age'] as const) expect(got.s[k]).toBeCloseTo(s[k], 2);
    got.s.v.forEach((v, i) => expect(v).toBeCloseTo(s.v[i], 1));
    for (const k of ['lamps', 'left', 'right', 'live', 'nitro', 'hand', 'away', 'jump'] as const) expect(got.s[k]).toBe(s[k]);
  });
  it('un message abîmé ou hors du monde est refusé', () => {
    expect(read(new ArrayBuffer(3))).toBeNull();
    expect(read(echo(PING, 5))).toBeNull();
    expect(read(write(snap({ x: 1e9 }), 1))).toBeNull();
    expect(read(write(snap({ y: NaN }), 1))).toBeNull();
    expect(read(write(snap({ q: [0, 0, 0, 0] }), 1))).toBeNull();
  });
  it('l’hôte signe ce qu’il fait suivre, et un aller-retour garde son heure', () => {
    expect(read(signed(write(snap(), 0), 3))!.slot).toBe(3);
    const b = echo(PING, 1234.5);
    expect(kindOf(b)).toBe(PING);
    expect(timeOf(b)).toBe(1234.5);
  });
});

describe('mouvement de la voiture d’un ami', () => {
  /** Route de l'essai : en ligne, virage, freinage. Place, cap et vitesse à l'instant t (s). */
  const drive = (): ((t: number) => { x: number; z: number; yaw: number; v: number; w: number }) => {
    const list: { x: number; z: number; yaw: number; v: number; w: number }[] = [];
    let [x, z, yaw, v] = [0, 0, 0, 25];
    for (let i = 0; i <= 12_000; i++) {
      const t = i / 1000;
      const w = t > 3 && t < 7 ? 0.35 * Math.sin(((t - 3) / 4) * Math.PI) : 0;
      if (t > 8 && t < 10) v = Math.max(8, v - 0.0085);
      list.push({ x, z, yaw, v, w });
      yaw += w / 1000;
      x += (v * Math.cos(yaw)) / 1000;
      z -= (v * Math.sin(yaw)) / 1000;
    }
    return (t) => list[Math.max(0, Math.min(list.length - 1, Math.round(t * 1000)))];
  };
  /** Deux ordinateurs dont les horloges n'ont rien à voir, et un réseau irrégulier qui perd des messages. @returns place montrée, image par image. */
  const play = (trip: number, shake: number, lost: number): { t: number; x: number; z: number; real: { x: number; z: number } }[] => {
    const at = drive();
    const rnd = dice(7);
    const m = new Motion();
    m.delay = trip;
    const way: { at: number; s: Snap }[] = [];
    for (let t = 0; t < 11.5; t += 1 / 60) {
      if (rnd() < lost) continue;
      const q = at(t);
      const s = snap({ t: 500_000 + 1000 * t, age: 0, x: q.x, y: 0.6, z: q.z, q: [0, Math.sin(q.yaw / 2), 0, Math.cos(q.yaw / 2)], v: [q.v * Math.cos(q.yaw), 0, -q.v * Math.sin(q.yaw)], w: [0, q.w, 0] });
      way.push({ at: 1000 * t + trip + shake * rnd() ** 2, s });
    }
    way.sort((a, b) => a.at - b.at);
    const out: { t: number; x: number; z: number; real: { x: number; z: number } }[] = [];
    for (let now = 300; now < 11_000; now += 1000 / 60) {
      while (way.length && way[0].at <= now) {
        const { at: when, s } = way.shift()!;
        m.push(read(write(s, 0))!.s, when);
      }
      const p = m.at(now)!;
      out.push({ t: now / 1000, x: p.p[0], z: p.p[2], real: at(now / 1000) });
    }
    return out;
  };

  it.each([
    ['même maison', 2, 3, 0],
    ['Internet par câble', 20, 12, 0.01],
    ['Wi-Fi moyen', 40, 40, 0.04],
  ])('%s : la voiture est montrée là où elle est, sans à-coups', (_name, trip, shake, lost) => {
    const list = play(trip, shake, lost).slice(60);
    const miss = list.map((q) => Math.hypot(q.x - q.real.x, q.z - q.real.z));
    expect(miss.reduce((a, b) => a + b, 0) / miss.length).toBeLessThan(0.12);
    expect(Math.max(...miss)).toBeLessThan(0.6);
    // d'une image à l'autre, elle avance toujours, et presque autant que la vraie
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [list[i - 1], list[i]];
      const shown = Math.hypot(b.x - a.x, b.z - a.z);
      const real = Math.hypot(b.real.x - a.real.x, b.real.z - a.real.z);
      expect(Math.abs(shown - real)).toBeLessThan(0.16);
    }
  });
  it('déplacée d’un coup, elle ne glisse pas à travers la ville', () => {
    const m = new Motion();
    for (let i = 0; i < 20; i++) m.push(snap({ t: 1000 + 16 * i, x: 0, z: 0, v: [0, 0, 0], w: [0, 0, 0], jump: 1 }), 2000 + 16 * i);
    m.push(snap({ t: 1330, x: 6, z: 0, v: [0, 0, 0], w: [0, 0, 0], jump: 2 }), 2330);
    expect(m.at(2331)!.p[0]).toBeCloseTo(6, 2);
  });
  it('plus rien n’arrive : elle s’arrête au lieu de filer tout droit', () => {
    const m = new Motion();
    for (let i = 0; i < 20; i++) m.push(snap({ t: 1000 + 16 * i, age: 0, x: 0.4 * i, z: 0, v: [25, 0, 0], w: [0, 0, 0] }), 2000 + 16 * i);
    const far = m.at(2304 + 5000)!;
    expect(far.silent).toBeGreaterThan(4);
    expect(far.p[0] - 7.6).toBeLessThan(18);
    expect(Math.hypot(...far.v)).toBeLessThan(0.1);
  });
});

describe('deux voitures au même endroit', () => {
  const car = (x: number, z: number, yaw = 0): Plot => ({ x, z, fx: Math.cos(yaw), fz: -Math.sin(yaw), long: 2.3, wide: 0.95 });
  it('se traversent tant qu’elles se chevauchent, et seulement là', () => {
    expect(overlap(car(0, 0), car(0, 0))).toBe(true);
    expect(overlap(car(0, 0), car(3, 0.5, 0.4))).toBe(true);
    expect(overlap(car(0, 0), car(0, 2.1))).toBe(false); // côte à côte
    expect(overlap(car(0, 0), car(4.8, 0))).toBe(false); // l'une derrière l'autre
    expect(overlap(car(0, 0), car(2.9, 2.4, Math.PI / 4))).toBe(false); // de biais, au coin
  });
});
