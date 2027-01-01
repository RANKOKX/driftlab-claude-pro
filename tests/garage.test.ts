import { beforeAll, describe, expect, it } from 'vitest';
import { BODIES, FAMILIES } from '../src/bodies/catalog';
import { buildSpec, figures } from '../src/garage/build';
import { ORIGINAL, isMid, isOriginal, legal, mechanics, starter, type CarConfig } from '../src/garage/config';
import { MOTIFS } from '../src/garage/motifs';
import * as P from '../src/garage/parts';
import { readMemory, mergeMemory, type Memory } from '../src/save/store';
import { Vehicle, type DriveInputs } from '../src/sim/vehicle';
import { PHYSICS_DT as dt, PhysicsWorld } from '../src/sim/world';
import { ENGINES } from '../src/vehicles/parts/engines';
import { sportCoupe } from '../src/vehicles/sportCoupe';

const idle = (): DriveInputs => ({ throttle: 0, brake: 0, handbrake: 0, steer: 0, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false });
/** Tirage reproductible. */
function dice(seed: number): <T>(l: readonly T[]) => T {
  let s = seed * 7919 + 13;
  const next = (): number => (s = (s * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 5; i++) next();
  return (l) => l[Math.floor(next() * l.length)];
}
function random(one: ReturnType<typeof dice>): CarConfig {
  const motors: Record<string, string> = {};
  for (const p of ['vilebrequin', 'boite', 'avant', 'arriere'] as const) if (one([true, false])) motors[p] = one(P.MOTORS.filter((m) => m.places.includes(p))).id;
  return legal({
    ...starter(one(BODIES).id, 'x'), motors,
    energy: one(['essence', 'diesel', 'hybride', 'electrique'] as const), engine: one(ENGINES).id, gearbox: one(P.GEARBOXES).id, drive: one(['traction', 'propulsion', 'integrale', 'aucune'] as const),
    battery: one(P.HV_BATTERIES).id, aux: one(P.AUX_BATTERIES).id, diff: one(P.DIFFS).id, tires: one(P.TIRES).id, tireWidth: one([-1, 0, 1, 2]), rims: one(P.RIMS).id, rimSize: one([0, 16, 18, 20, 22]),
    brakes: one(P.BRAKES).id, suspension: one(P.SUSPENSIONS).id, steering: one(P.STEERINGS).id, tank: one(P.TANKS).id, aids: one(P.AIDS).id, regen: one(P.REGENS).id, aero: one(P.AEROS).id,
  });
}
const finite = (o: unknown, path = ''): string[] => {
  if (typeof o === 'number') return Number.isFinite(o) ? [] : [path];
  if (!o || typeof o !== 'object') return [];
  return Object.entries(o).flatMap(([k, v]) => finite(v, `${path}.${k}`));
};

describe('garage : catalogue et fabrique', () => {
  it('80 carrosseries, dix par famille, toutes différentes', () => {
    expect(BODIES).toHaveLength(80);
    expect(FAMILIES).toHaveLength(8);
    for (const f of FAMILIES) expect(BODIES.filter((b) => b.family === f.id)).toHaveLength(10);
    expect(new Set(BODIES.map((b) => b.id)).size).toBe(80);
    expect(new Set(BODIES.map((b) => JSON.stringify(b.design))).size).toBe(80);
  });

  it('chaque carrosserie arrive avec une voiture complète et crédible', () => {
    for (const b of BODIES) {
      const c = starter(b.id, 'x');
      expect(legal(c)).toEqual(c); // déjà cohérente : rien à corriger
      const s = buildSpec(c);
      expect(finite(s), b.id).toEqual([]);
      expect(s.mass, b.id).toBeGreaterThan(600);
      expect(s.mass, b.id).toBeLessThan(4600);
      expect(s.frontWeight, b.id).toBeGreaterThan(0.33);
      expect(s.frontWeight, b.id).toBeLessThan(0.67);
      expect(figures(c).mass, b.id).toBeGreaterThan(600);
    }
  }, 30000);

  it('300 voitures tirées au hasard restent possibles', () => {
    const one = dice(3);
    for (let k = 0; k < 300; k++) {
      const c = random(one);
      expect(legal(c)).toEqual(c);
      const kinds = Object.keys(c.motors);
      if (c.energy === 'essence' || c.energy === 'diesel') {
        expect(kinds).toEqual([]);
        expect(ENGINES.find((e) => e.id === c.engine)!.fuel).toBe(c.energy);
      }
      if (c.energy === 'electrique') expect(c.motors.avant ?? c.motors.arriere).toBeTruthy();
      if (c.energy === 'hybride') expect(kinds.length).toBeGreaterThan(0);
      if (isMid(c.body)) expect(c.drive).not.toBe('traction');
      if (k % 6 === 0) expect(finite(buildSpec(c))).toEqual([]);
    }
  });

  it('la voiture d’origine garde sa fiche exacte, même repeinte', () => {
    expect(buildSpec(ORIGINAL)).toBe(sportCoupe);
    const red = legal({ ...ORIGINAL, paint: '#c8102e', motif: 'flammes', number: '27' });
    expect(isOriginal(red)).toBe(false);
    expect(mechanics(red)).toBe(mechanics(ORIGINAL));
    expect(buildSpec(red)).toBe(sportCoupe);
  });

  it('un motif inconnu, une couleur ou un numéro abîmés sont remis d’aplomb', () => {
    expect(new Set(MOTIFS.map((m) => m.id)).size).toBe(MOTIFS.length);
    const c = legal({ ...ORIGINAL, motif: 'x', second: 'rouge', motifSize: 99, number: '12a45', paint: 'bleu' } as Partial<CarConfig>);
    expect([c.motif, c.second, c.motifSize, c.number]).toEqual(['', '#f4f5f6', 2, '124']);
    expect(c.paint).toBe('#c8102e');
  });
});

describe('garage : les voitures roulent vraiment', () => {
  beforeAll(async () => void (await PhysicsWorld.create())
, 30000);  const drive = (c: CarConfig): { kmh: number; ready: boolean; stop: number } => {
    const w = PhysicsWorld.fresh();
    const v = new Vehicle(buildSpec(c), w);
    v.reset(0, 0, 0);
    const run = (sec: number, f: (i: DriveInputs, t: number) => void): void => {
      for (let t = 0; t < sec; t += dt) {
        const i = idle();
        f(i, t);
        v.step(dt, i);
        w.step();
      }
    };
    run(3.4, (i, t) => (i.toggleIgnition = t > 0.3 && t < 0.3 + dt));
    const ready = v.ready;
    run(5, (i) => {
      i.throttle = 1;
      i.steer = Math.max(-1, Math.min(1, -2 * Math.atan2(-v.ch.fwd.z, v.ch.fwd.x)));
    });
    const kmh = v.speed * 3.6;
    // frein gardé enfoncé à l'arrêt : la boîte automatique passe ensuite la marche arrière, on regarde donc le passage par zéro
    let stop = 99;
    run(6, (i) => {
      i.brake = 1;
      stop = Math.min(stop, Math.abs(v.speed));
    });
    return { kmh, ready, stop };
  };
  // l'exemple demandé : moteur thermique devant, moteurs électriques derrière ; puis une voiture de chaque énergie
  const cases: [string, Partial<CarConfig> & { body: string }][] = [
    ['hybride : V6 devant, deux moteurs électriques derrière', { body: 'spo-fauve', energy: 'hybride', engine: 'v6-30t', gearbox: 'dct7', drive: 'traction', motors: { arriere: 'e-2x130' }, battery: 'h-8' }],
    ['électrique à quatre roues motrices', { body: 'sup-quasar' }],
    ['diesel à quatre roues motrices', { body: 'x-basalte' }],
    ['double embrayage et V8', { body: 'sup-frelon' }],
    ['variation continue', { body: 'cit-cube' }],
  ];
  it.each(cases)('%s', (_, q) => {
    const r = drive(legal({ ...starter(q.body, 'x'), ...q }));
    expect(r.ready).toBe(true);
    expect(r.kmh).toBeGreaterThan(25);
    expect(r.stop).toBeLessThan(1);
  }, 60000);
});

describe('mémoire du jeu', () => {
  const car = (id: string, at: number, name = id): Memory['cars'][number] => ({ config: { ...starter('spo-fauve', id), name }, photo: '', at });
  const mem = (p: Partial<Memory>): Memory => ({ ...readMemory(null), ...p });

  it('relit ce qu’elle a écrit', () => {
    const m = mem({ cars: [car('a', 5), car('b', 9)], current: 'a', currentAt: 3, spot: { id: 'ici', name: 'Dernier endroit', x: 12, y: 1, z: -290, yaw: 0.5 }, spotAt: 7 });
    expect(readMemory(JSON.parse(JSON.stringify(m)))).toEqual(m);
  });

  it('un texte abîmé ne casse rien', () => {
    for (const raw of [null, 3, 'x', [], {}, { cars: 5 }, { cars: [null, {}, { config: { body: 'zz', paint: 4 } }], spot: { x: 'a' } }]) expect(() => readMemory(raw)).not.toThrow();
    expect(readMemory({ cars: [{ config: { id: 'a', body: 'zz' } }] }).cars[0].config.body).toBe('origine');
  });

  it('entre l’appareil et le Drive, la version la plus récente gagne et une suppression reste supprimée', () => {
    const a = mem({ cars: [car('a', 10, 'ancienne'), car('b', 4)], current: 'a', currentAt: 20 });
    const b = mem({ cars: [car('a', 12, 'nouvelle'), car('c', 6)], gone: { b: 8 }, current: 'c', currentAt: 15 });
    const m = mergeMemory(a, b);
    expect(m.cars.map((c) => c.config.id).sort()).toEqual(['a', 'c']);
    expect(m.cars.find((c) => c.config.id === 'a')!.config.name).toBe('nouvelle');
    expect(m.current).toBe('a');
    expect(mergeMemory(b, a)).toEqual(m);
  });
});
