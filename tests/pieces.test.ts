import { describe, expect, it } from 'vitest';
import { NEUTRAL, OPTIONS, SLOTS, TABS, bare, clean, displayOf, figures, hasOption, keepDisplay, keepOption, keepPart, partOf, sheetOf, tankOf, total, weightOf, whyNot, whyNotOption, whyNotPart, type CarFacts, type Slot } from '../src/garage/extras';
import { Fitting } from '../src/garage/fitting';
import type { Vehicle } from '../src/sim/vehicle';

const petrol: CarFacts = { thermal: true, electric: false, plug: false, box: 'manuelle', gears: 6, kWh: 0, litres: 50, made: true, roof: 'ferme' };
const electric: CarFacts = { thermal: false, electric: true, plug: true, box: 'reducteur', gears: 1, kWh: 60, litres: 0, made: true, roof: 'ouvert' };
const hybrid: CarFacts = { thermal: true, electric: true, plug: false, box: 'automatique', gears: 8, kWh: 1.5, litres: 45, made: true, roof: 'charge' };
const open = (c: CarFacts): Slot[] => SLOTS.filter((s) => !whyNot(s.id, c)).map((s) => s.id);

describe('pièces complémentaires', () => {
  it('chaque emplacement commence par la pièce d’origine, et aucune autre n’est meilleure en tout', () => {
    expect(new Set(SLOTS.map((s) => s.id)).size).toBe(SLOTS.length);
    for (const s of SLOTS) {
      expect(TABS).toContain(s.tab);
      expect(s.parts[0].id).toBe('origine');
      expect(s.parts[0].does).toBe(undefined);
      expect(new Set(s.parts.map((p) => p.id)).size).toBe(s.parts.length);
      for (const p of s.parts.slice(1)) {
        expect(Object.keys(p.does ?? {}).length, `${s.id} ${p.id}`).toBeGreaterThan(0);
        // ce qu'elle retire : du poids en plus, de la force ou de l'énergie en moins, ou de la dépense ; les rapports échangent vitesse et force
        const e = { ...NEUTRAL, ...p.does };
        const cost = e.kg > 0 || e.kgPerKWh > 0 || e.burn > 1 || e.draw > 1 || e.ratio !== 1 || Math.min(e.low, e.mid, e.high, e.drive, e.cells, e.watts, e.tank, e.first) < 1;
        expect(cost, `${s.id} ${p.id}`).toBe(true);
      }
    }
  });

  it('une voiture ne se voit proposer que ce qu’elle peut porter, et le reste est expliqué', () => {
    expect(open(petrol)).toEqual(['rapports', 'nombre', 'passage', 'moteur', 'reservoir']);
    expect(open(electric)).toEqual(['reducteur', 'traction', 'capacite', 'cellules', 'recharge']);
    expect(open(hybrid)).toEqual(['rapports', 'nombre', 'passage', 'moteur', 'traction', 'capacite', 'cellules', 'reservoir']);
    expect(open({ ...petrol, box: 'cvt', gears: 1 })).toEqual(['moteur', 'reservoir']);
    for (const c of [petrol, electric, hybrid]) for (const s of SLOTS) if (whyNot(s.id, c)) expect(whyNot(s.id, c).length).toBeGreaterThan(20);
    expect(whyNot('reservoir', electric)).toContain('100 % électrique');
    expect(whyNot('capacite', petrol)).toContain('pas de batterie de traction');
    expect(whyNotOption('une-pedale', petrol)).not.toBe('');
    expect(whyNotOption('temoins', electric)).not.toBe('');
    // un toit ouvrant demande un toit : fixe, libre, et découpable
    expect(whyNotOption('toit-ouvrant', petrol)).toBe('');
    for (const c of [electric, hybrid, facts]) expect(whyNotOption('toit-ouvrant', c).length).toBeGreaterThan(20);
    expect(whyNotOption('vitres', petrol)).toBe('');
    expect(whyNotOption('vitres', facts)).toContain('garage');
    const two = SLOTS.find((s) => s.id === 'nombre')!.parts[2];
    expect(whyNotPart(two, petrol)).toBe('');
    expect(whyNotPart(two, { ...petrol, gears: 9 })).toContain('9 rapports');
  });

  it('une pièce qui ne va plus avec la voiture est gardée de côté, sans effet', () => {
    const s = clean({ parts: { reservoir: 'endurance', capacite: 'voyage' }, options: ['une-pedale', 'regulateur'] });
    const e = total(s, petrol);
    expect([e.litres, e.cells]).toEqual([45, 1]);
    expect(partOf(s, 'capacite', petrol)).toMatchObject({ part: { id: 'origine' }, aside: { id: 'voyage' } });
    expect(hasOption(s, 'une-pedale', petrol)).toBe(false);
    expect(hasOption(s, 'une-pedale', electric)).toBe(true);
    expect(total(s, electric)).toMatchObject({ litres: 0, cells: 1.45 });
  });

  it('les effets se combinent, et les chiffres affichés en sont tirés', () => {
    const e = total(clean({ parts: { capacite: 'grande', cellules: 'puissance', traction: 'sport', recharge: 'rapide' } }), electric);
    expect(e.cells).toBeCloseTo(1.2 * 0.93);
    expect(e.watts).toBeCloseTo(1.05 * 1.2);
    expect(weightOf(e, electric)).toBeCloseTo(8 + 7 + 0.2 * 6 * 60);
    expect(tankOf(total(clean({ parts: { reservoir: 'appoint' } }), petrol), 50)).toBe(70);
    const big = SLOTS.find((s) => s.id === 'capacite')!.parts[3];
    expect(figures(big, electric).join(' ')).toMatch(/87 kWh.*\+162 kg/);
  });

  it('les choix sont gardés voiture par voiture, et une ancienne sauvegarde ou une pièce inconnue ne casse rien', () => {
    expect(sheetOf('jamais vue')).toEqual({ parts: {}, options: [] });
    for (const bad of [null, 3, 'x', [], { parts: 7 }, { parts: { moteur: 'fusée', boite: 'x' }, options: ['siège éjectable', 4] }]) expect(clean(bad)).toEqual({ parts: {}, options: [] });
    keepPart('a', 'moteur', 'sport');
    keepPart('a', 'reservoir', 'course');
    keepOption('a', 'radar', true);
    expect(sheetOf('a')).toEqual({ parts: { moteur: 'sport', reservoir: 'course' }, options: ['radar'] });
    expect(sheetOf('b').parts).toEqual({});
    keepPart('a', 'moteur', 'origine');
    bare('a', ['reservoir']);
    keepOption('a', 'radar', false);
    expect(sheetOf('a')).toEqual({ parts: {}, options: [] });
    expect(new Set(OPTIONS.map((o) => o.id)).size).toBe(OPTIONS.length);
  });

  it('une voiture n’a aucune option au départ, et son écran se choisit avec elles', () => {
    for (const o of OPTIONS) expect(hasOption(sheetOf('neuve'), o.id, petrol)).toBe(false);
    expect(displayOf('neuve')).toEqual({ form: 'horizontal', size: 'normal' });
    keepDisplay('neuve', { form: 'vertical' });
    keepDisplay('neuve', { size: 'grand' });
    expect(displayOf('neuve')).toEqual({ form: 'vertical', size: 'grand' });
    keepOption('neuve', 'toit-ouvrant', true);
    expect(hasOption(sheetOf('neuve'), 'toit-ouvrant', petrol)).toBe(true);
    // l'option reste dans la fiche d'un cabriolet, sans rien y faire : elle revient avec le toit
    expect(hasOption(sheetOf('neuve'), 'toit-ouvrant', electric)).toBe(false);
    expect(displayOf('neuve')).toEqual({ form: 'vertical', size: 'grand' });
    expect(clean({ display: { form: 'rond', size: 12 } })).toEqual({ parts: {}, options: [] });
  });
});

/** Le strict nécessaire d'une voiture, avec un moteur qui tourne. */
const car = (): { v: Vehicle; shared: Record<string, object> } => {
  const engine = { torqueCurve: [[1000, 100], [6000, 200]], limiterRpm: 7000, inertia: 0.2 };
  const gearbox = { shiftTime: 0.2, name: 'boîte' };
  const fuel = { capacityL: 50, initialL: 40 };
  const pack = { kWh: 10, power: 50e3 };
  const shared = { engine, gearbox, fuel, pack };
  let mass = 1000;
  const q = {
    thermal: true,
    spec: { engine, gearbox, fuel, front: { tire: { radius: 0.3 } } },
    gearbox: { spec: gearbox, kind: 'manuelle', gear: 2, isShifting: false, forward: [3.6, 2.1, 1.4, 1, 0.8], get gearCount() { return (this as { forward: number[] }).forward.length; } },
    engine: { running: true, fuelCut: false, omega: 400, spec: engine },
    get rpm() { return (this.engine.omega * 30) / Math.PI; },
    fuel: { volumeL: 25, holes: [], spec: fuel },
    power: { power: 0, battery: { soc: 0.5, spec: pack }, units: [{ motors: [{ spec: { power: 40e3 } }] }] },
    corners: [0, 1].map(() => ({ omega: 30, slipSpeed: 0, inContact: true, axle: { driven: true, tire: { radius: 0.3, wheelInertia: 1 } } })),
    throttleEff: 1,
    speed: 9,
    sprungMass: 1000,
    ch: { fwd: { x: 1, y: 0, z: 0 } },
    body: { mass: () => mass, linvel: () => ({ x: 9, y: 0, z: 0 }), setLinvel: () => undefined, applyImpulse: () => undefined },
    seen: 0,
    step() {
      mass = this.sprungMass;
      this.fuel.volumeL -= 0.001;
      this.seen = this.power.battery.spec.kWh;
      this.power.battery.soc -= 0.001;
    },
  };
  return { v: q as unknown as Vehicle, shared };
};
const facts: CarFacts = { thermal: true, electric: true, plug: true, box: 'manuelle', gears: 5, kWh: 10, litres: 50, made: false, roof: 'impossible' };

describe('pose sur la voiture', () => {
  it('change la voiture, jamais ce qu’elle partage avec les autres, et se retire sans trace', () => {
    const { v, shared } = car();
    const before = JSON.stringify(shared);
    const own = v.gearbox as unknown as { forward: number[]; spec: { shiftTime: number } };
    const list = own.forward;
    const f = new Fitting(v, facts);
    f.fit(total(clean({ parts: { rapports: 'courts', nombre: 'un', passage: 'rapide', moteur: 'sport', reservoir: 'endurance', capacite: 'grande' } }), facts));
    expect(f.missed).toEqual([]);
    expect(own.forward.length).toBe(6);
    expect(own.forward[0]).toBeCloseTo(3.96);
    expect(own.spec.shiftTime).toBeCloseTo(0.14);
    expect([v.fuel.spec.capacityL, v.fuel.volumeL]).toEqual([95, 47.5]); // même jauge, réservoir plus grand
    const crank = (v.engine as unknown as { omega: number }).omega;
    for (let i = 0; i < 40; i++) v.step(1 / 240, {} as never);
    expect((v.engine as unknown as { omega: number }).omega).toBeGreaterThan(crank);
    expect(v.body.mass()).toBeCloseTo(1000 + weightOf(f.effects, facts));
    // la simulation calcule avec la batterie d'origine ; les écrans montrent la grande, qui se vide moins vite
    expect((v as unknown as { seen: number }).seen).toBe(10);
    expect(v.power!.battery.spec.kWh).toBeCloseTo(12);
    expect(0.5 - v.power!.battery.soc).toBeCloseTo(0.04 / 1.2, 3);
    expect(JSON.stringify(shared)).toBe(before);
    f.clear();
    expect(own.forward).toBe(list);
    expect(v.fuel.spec.capacityL).toBe(50);
    expect(v.power!.battery.spec).toBe(shared.pack);
    expect(Object.prototype.hasOwnProperty.call(v, 'sprungMass') && (v as unknown as { sprungMass: number }).sprungMass).toBe(1000);
  });

  it('une boîte rangée autrement garde ses rapports, et la pièce est signalée au lieu de planter', () => {
    const { v } = car();
    Object.defineProperty(v, 'gearbox', { value: { kind: 'manuelle', gear: 1, gearCount: 5, isShifting: false } });
    const f = new Fitting(v, facts);
    f.fit(total(clean({ parts: { rapports: 'longs', passage: 'course' } }), facts));
    expect(f.missed).toContain('rapports');
    expect(f.missed).toContain('passage');
    expect(() => v.step(1 / 240, {} as never)).not.toThrow();
  });

  it('à la borne, une grande batterie demande plus de temps et un bon chargeur moins', () => {
    const { v } = car();
    const f = new Fitting(v, facts);
    f.fit(total(clean({ parts: { capacite: 'grande', recharge: 'rapide' } }), facts));
    Reflect.set(v.power!.battery, 'soc', 0.6);
    f.charged(0.5);
    expect(v.power!.battery.soc).toBeCloseTo(0.5 + (0.1 * 1.5) / 1.2);
  });
});
