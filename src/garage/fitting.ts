import { faults } from '../faults';
import { clamp } from '../sim/math';
import type { DriveInputs, Vehicle } from '../sim/vehicle';
import { NEUTRAL, slotOf, tankOf, weightOf, type CarFacts, type Effects, type Slot } from './extras';

/** Champ numérique d'un objet, ou `null` : la simulation peut ranger ses valeurs autrement d'une version à l'autre. */
const num = (o: unknown, k: string): number | null => {
  const x: unknown = typeof o === 'object' && o !== null ? Reflect.get(o, k) : null;
  return typeof x === 'number' && Number.isFinite(x) ? x : null;
};
const bag = (o: unknown, k: string): Record<string, unknown> | null => {
  const x: unknown = typeof o === 'object' && o !== null ? Reflect.get(o, k) : null;
  return typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
};
/** Table des rapports d'une boîte, reconnue à sa forme : autant de nombres que de rapports, du plus court au plus long. */
const table = (v: Vehicle): { key: string; list: number[] } | null => {
  const n = v.gearbox.gearCount;
  for (const [key, a] of Object.entries(v.gearbox) as [string, unknown][]) {
    if (!Array.isArray(a) || a.length !== n || (n === 1 && !/forward|ratio|rapport|gear/i.test(key))) continue;
    if (a.every((x, i) => typeof x === 'number' && x > 0.15 && x < 25 && (i === 0 || x < a[i - 1]))) return { key, list: a as number[] };
  }
  return null;
};
const watts = (v: Vehicle): number => v.power?.units.reduce((s, u) => s + u.motors.length * u.motors[0].spec.power, 0) ?? 0;

/** Ce que les pièces ont besoin de savoir de la voiture, avant qu'aucune ne soit posée. */
export const factsOf = (v: Vehicle, plug: boolean, shell: Pick<CarFacts, 'made' | 'roof'>): CarFacts => ({ ...shell, thermal: v.thermal, electric: !!v.power, plug, box: String(v.gearbox.kind), gears: v.gearbox.gearCount, kWh: v.power?.battery.spec.kWh ?? 0, litres: v.thermal ? v.fuel.spec.capacityL : 0 });

/** Transmission du vilebrequin aux pneus : ce qui n'est pas perdu en route. */
const YIELD = 0.92;

/**
 * Pose les pièces ajoutées sur une voiture déjà fabriquée, et les retire sans laisser de trace. Rien de ce que la voiture partage avec les autres (fiche,
 * catalogue) n'est touché : ce qui change est une copie, à elle. Sans pièce ajoutée, la voiture est exactement celle du jeu.
 *
 * Le couple en plus ou en moins du moteur thermique est donné au vilebrequin, à chaque pas de la simulation : embrayage, boîte, pneus, aides et limiteur
 * le voient comme le reste. Celui des moteurs électriques se retrouve en poussée sur la voiture tant que les pneus accrochent, en patinage ensuite.
 */
export class Fitting {
  /** Pièces que cette voiture n'a pas laissé poser. */
  readonly missed: Slot[] = [];
  /** Fiche de la voiture telle que le garage l'a fabriquée. */
  readonly origin: Vehicle['spec'];
  private e: Effects = { ...NEUTRAL };
  private undo: (() => void)[] = [];
  private readonly driven: Vehicle['corners'];
  /** Batterie de traction : celle que la simulation calcule, et celle qui se lit sur les écrans. */
  private pack: { own: object; shown: object; kWh: number; most: number; now: number } | null = null;
  /**
   * Poids à donner à la voiture, d'abord en le lui faisant savoir : ses freins et ses pneus en tiennent alors compte d'eux-mêmes. `from` : sa masse juste
   * avant ; `in` : pas restants avant de regarder si elle l'a bien pris. Sinon il est porté d'ici (`load`).
   */
  private owed: { kg: number; own: number; from: number; in: number } | null = null;
  private load = 0;
  /** Réducteur que la voiture ne laisse pas changer : son effet au démarrage est donné d'ici. */
  private short = 1;

  constructor(readonly v: Vehicle, readonly facts: CarFacts) {
    this.origin = v.spec;
    this.driven = v.corners.filter((c) => c.axle.driven);
  }

  /** Effets en place. */
  get effects(): Readonly<Effects> {
    return this.e;
  }

  /** Pose ces effets à la place des précédents. */
  fit(e: Effects): void {
    const { v } = this;
    const full = v.thermal ? v.fuel.volumeL / Math.max(v.fuel.spec.capacityL, 1) : 0;
    this.clear();
    this.e = e;
    if ((Object.keys(NEUTRAL) as (keyof Effects)[]).every((k) => e[k] === NEUTRAL[k])) {
      if (v.thermal) v.fuel.volumeL = full * v.fuel.spec.capacityL;
      return;
    }
    const need = (on: boolean, ok: () => boolean, ...slots: Slot[]): void => void (on && !ok() && this.missed.push(...slots));
    const spaced = e.ratio !== 1 || e.first !== 1;
    if (this.facts.gears > 1 && (spaced || e.gears)) {
      const done = this.gears();
      if (spaced && !done) this.missed.push('rapports');
      if (e.gears && v.gearbox.gearCount !== this.facts.gears + e.gears) this.missed.push('nombre');
    } else if (spaced && !this.gears() && !this.reducer()) {
      if (v.power) this.short = e.ratio;
      else this.missed.push('reducteur');
    }
    need(e.shift !== 1, () => this.shift(), 'passage');
    if (v.thermal) {
      if (e.tank !== 1 || e.litres) need(true, () => this.tank(), 'reservoir');
      // même jauge qu'avant : au garage, le plein est gratuit
      v.fuel.volumeL = full * v.fuel.spec.capacityL;
    }
    if (v.power) this.battery();
    this.weigh(weightOf(e, this.facts));
    const real = v.step;
    this.set(v, 'step', (dt: number, inputs: DriveInputs) => this.step(real, dt, inputs));
  }

  /** La voiture redevient celle du jeu. */
  clear(): void {
    for (const f of this.undo.reverse()) f();
    this.undo = [];
    this.missed.length = 0;
    this.pack = this.owed = null;
    this.load = 0;
    this.short = 1;
    this.e = { ...NEUTRAL };
    const g = this.v.gearbox;
    if (g.gear > g.gearCount) Reflect.set(g, 'gear', g.gearCount);
  }

  /** À la borne : la même recharge va plus ou moins vite selon le chargeur, et dure d'autant plus que la batterie est grande. @param was charge juste avant. */
  charged(was: number): void {
    const b = this.v.power?.battery;
    if (!b || b.soc <= was || (this.e.charge === 1 && this.e.cells === 1)) return;
    Reflect.set(b, 'soc', Math.min(1, was + ((b.soc - was) * this.e.charge) / this.e.cells));
  }

  /** Pour le message de diagnostic. */
  get report(): string {
    const on = (Object.keys(NEUTRAL) as (keyof Effects)[]).filter((k) => this.e[k] !== NEUTRAL[k]).map((k) => `${k} ${+this.e[k].toFixed(2)}`);
    return on.length ? `${on.join(', ')}${this.missed.length ? ` ; non posées : ${this.missed.map((s) => slotOf(s).name).join(', ')}` : ''}${this.load ? ' ; poids porté à part' : ''}` : 'aucune';
  }

  // ---------------------------------------------------------------- pose

  private set(o: object, k: string, x: unknown): boolean {
    const had = Object.prototype.hasOwnProperty.call(o, k);
    const was: unknown = Reflect.get(o, k);
    if (!Reflect.set(o, k, x) || Reflect.get(o, k) !== x) return false;
    this.undo.push(() => void (had ? Reflect.set(o, k, was) : Reflect.deleteProperty(o, k)));
    return true;
  }
  /** Donne à la voiture sa propre fiche, avec ces lignes-là changées. */
  private sheet(name: string, lines: Record<string, unknown>): void {
    const own = bag(this.v.spec, name);
    if (own) this.set(this.v, 'spec', { ...this.v.spec, [name]: { ...own, ...lines } });
  }

  private gears(): boolean {
    const { v, e } = this;
    const t = table(v);
    if (!t || (t.list.length === 1 && t.list[0] === 1 && v.power?.units.some((u) => this.ratioKey(u)))) return false;
    const n = t.list.length;
    const list = t.list.map((r, k) => r * e.ratio * (n > 1 ? e.first + (1 - e.first) * Math.min(1, k / 3) : 1));
    for (let i = 0; i < e.gears; i++) list.push(list[list.length - 1] * (i ? 0.87 : 0.83));
    if (!this.set(v.gearbox, t.key, list)) return false;
    // la boîte compte ses rapports elle-même ; sinon, elle garde le nombre d'origine
    if (v.gearbox.gearCount !== list.length) list.length = n;
    return true;
  }
  private ratioKey(o: unknown): string | undefined {
    return typeof o === 'object' && o !== null ? Object.keys(o).find((k) => /ratio|reduc/i.test(k) && (num(o, k) ?? 0) > 1.5) : undefined;
  }
  /** Réducteur rangé avec chaque moteur électrique plutôt que dans la boîte. */
  private reducer(): boolean {
    let done = false;
    for (const u of this.v.power?.units ?? []) {
      const key = this.ratioKey(u);
      const spec = bag(u, 'spec');
      const inner = this.ratioKey(spec);
      if (key) done = this.set(u, key, num(u, key)! * this.e.ratio) || done;
      else if (spec && inner) done = this.set(u, 'spec', { ...spec, [inner]: num(spec, inner)! * this.e.ratio }) || done;
    }
    return done;
  }
  private shift(): boolean {
    const spec = bag(this.v.gearbox, 'spec');
    const lines = Object.fromEntries(Object.entries(spec ?? {}).filter(([k, x]) => /shift.*time|time.*shift/i.test(k) && typeof x === 'number' && x > 0 && x < 3).map(([k, x]) => [k, (x as number) * this.e.shift]));
    if (!spec || !Object.keys(lines).length || !this.set(this.v.gearbox, 'spec', { ...spec, ...lines })) return false;
    this.sheet('gearbox', lines);
    return true;
  }
  private tank(): boolean {
    const { v, e } = this;
    const was = v.fuel.spec;
    const capacityL = tankOf(e, was.capacityL);
    const start = num(was, 'initialL');
    const lines = { capacityL, ...(start ? { initialL: (start * capacityL) / was.capacityL } : {}) };
    // un réservoir d'appoint se vide le premier : le principal, celui que l'on voit, garde sa taille
    if (!this.set(v.fuel, 'spec', { ...was, ...lines })) return false;
    this.sheet('fuel', lines);
    return true;
  }
  private battery(): void {
    const { v, e } = this;
    const b = v.power!.battery;
    const own = b.spec;
    // ce que les moteurs demandent à la batterie : leur puissance, plus ce qu'ils perdent
    const motors = watts(v) / YIELD;
    const shown = { ...own, kWh: own.kWh * e.cells, power: own.power * e.watts };
    if (e.cells !== 1 || e.watts !== 1) this.set(b, 'spec', shown);
    this.pack = { own, shown: b.spec, kWh: own.kWh, now: Math.max(1, Math.min(own.power, motors)), most: Math.max(1, Math.min(own.power * e.watts, motors * e.drive)) };
  }
  private weigh(kg: number): void {
    if (Math.abs(kg) < 0.5) return;
    const own = num(this.v, 'sprungMass');
    const now = this.v.body.mass();
    if (own !== null && own > 0.6 * now && own < 1.4 * now) this.owed = { kg, own, from: 0, in: 12 };
    else this.load = kg;
  }
  /** Une douzaine de pas pour que la voiture finisse de se peser elle-même, puis autant pour voir si elle a pris ce que l'on ajoute. */
  private settle(): void {
    const q = this.owed!;
    if (--q.in > 0) return;
    const now = this.v.body.mass();
    if (!q.from) {
      q.from = now;
      q.in = 12;
      if (!this.set(this.v, 'sprungMass', q.own + q.kg)) this.load = q.kg;
      else return;
    } else if (Math.abs(now - q.from - q.kg) > 0.3 * Math.abs(q.kg) + 1) {
      Reflect.set(this.v, 'sprungMass', q.own);
      this.load = q.kg;
    }
    this.owed = null;
  }

  // ---------------------------------------------------------------- à chaque pas

  private step(real: Vehicle['step'], dt: number, inputs: DriveInputs): void {
    const { v, pack } = this;
    const fuel = v.fuel.volumeL;
    const soc = v.power?.battery.soc ?? 0;
    const a = this.load ? v.body.linvel() : null;
    if (pack && pack.own !== pack.shown) Reflect.set(v.power!.battery, 'spec', pack.own);
    real.call(v, dt, inputs);
    if (pack && pack.own !== pack.shown) Reflect.set(v.power!.battery, 'spec', pack.shown);
    try {
      this.after(dt, a, fuel, soc);
    } catch (err) {
      // la voiture roule toujours : elle redevient celle du jeu, et la panne se copie
      faults.note('pièces complémentaires', err);
      this.clear();
    }
  }
  /** @param a vitesse d'avant le pas, si c'est d'ici que le poids est porté. @param fuel litres, et `soc` charge, d'avant le pas. */
  private after(dt: number, a: { x: number; y: number; z: number } | null, fuel: number, soc: number): void {
    const { v, e, pack } = this;
    const { body } = v;
    if (a) {
      // mêmes forces sur une voiture plus lourde ou plus légère : elle répond d'autant moins, ou d'autant plus
      const b = body.linvel();
      const m = body.mass();
      const k = m / Math.max(m + this.load, 0.5 * m);
      body.setLinvel({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k }, true);
    } else if (this.owed) this.settle();

    const gas = v.throttleEff;
    const burnt = v.fuel.holes.length ? 0 : fuel - v.fuel.volumeL;
    const spent = soc - (v.power?.battery.soc ?? 0);
    const wired = !!pack && v.gearbox.kind === 'reducteur';
    /** Force du moment, par rapport à celle d'origine : l'énergie suit. */
    let more = 1;
    if (v.thermal && v.engine.running) {
      const { limiterRpm, torqueCurve } = v.spec.engine;
      const at = v.rpm / limiterRpm;
      more = at < 0.5 ? e.low + (e.mid - e.low) * clamp((at - 0.2) / 0.3, 0, 1) : e.mid + (e.high - e.mid) * clamp((at - 0.5) / 0.35, 0, 1);
      if (!wired && more !== 1 && gas > 0.02 && !v.engine.fuelCut) this.crank((more - 1) * read(torqueCurve, v.rpm) * gas, dt);
    }
    // hybride série : le moteur thermique ne pousse pas, il recharge
    const filled = wired && v.thermal && spent < 0 ? more : 1;
    if (burnt > 0) v.fuel.volumeL = Math.max(0, fuel - burnt * e.burn * (gas > 0.02 || filled !== 1 ? more : 1));
    if (pack) {
      let pull = 1;
      const P = Math.abs(v.power!.power);
      if (spent > 0 && gas > 0.02 && P > 300) {
        // la batterie ne limite qu'à forte puissance ; le moteur, lui, pousse plus ou moins à toutes les vitesses
        const edge = clamp((P / pack.now - 0.6) / 0.3, 0, 1);
        const low = e.drive * (1 + (this.short - 1) * (1 - edge));
        pull = Math.min(pack.most > pack.now ? Math.max(low, 1 + (pack.most / pack.now - 1) * edge) : low, pack.most / P);
        this.push(((pull - 1) * P * YIELD) / Math.max(Math.abs(v.speed), 0.8), dt);
      }
      const k = spent > 0 ? pull * e.draw : filled;
      if (spent !== 0 && (k !== 1 || e.cells !== 1)) Reflect.set(v.power!.battery, 'soc', clamp(soc - (spent * k) / e.cells, 0, 1));
    }
  }

  /** Couple de plus (N·m) au vilebrequin. Il tourne avec le compte-tours : si ce n'est pas le cas dans cette version, la force va droit à la voiture. */
  private crank(torque: number, dt: number): void {
    const { v } = this;
    const e = v.engine;
    const omega = num(e, 'omega');
    const inertia = num(v.spec.engine, 'inertia');
    if (omega !== null && inertia && Math.abs((omega * 30) / Math.PI - v.rpm) < 5) Reflect.set(e, 'omega', Math.max(0, omega + (torque * dt) / inertia));
    else if (v.gearbox.gear !== 0 && !v.gearbox.isShifting) this.push((torque * v.rpm * (Math.PI / 30) * YIELD) / Math.max(Math.abs(v.speed), 2.5), dt);
  }
  /** Poussée de plus (N) des roues motrices, dans le sens de la marche. */
  private push(force: number, dt: number): void {
    const { v } = this;
    const back = v.gearbox.gear < 0 || v.speed < -0.5 ? -1 : 1;
    const each = (clamp(force, -12000, 12000) * back) / this.driven.length;
    const { fwd } = v.ch;
    for (const c of this.driven) {
      const slip = c.inContact ? clamp((Math.abs(c.slipSpeed) - 1) / 2, 0, 1) : 1;
      const j = each * (1 - slip) * dt;
      if (j) v.body.applyImpulse({ x: fwd.x * j, y: fwd.y * j, z: fwd.z * j }, true);
      if (slip) Reflect.set(c, 'omega', c.omega + (each * slip * c.axle.tire.radius * dt) / (2 * (num(c.axle.tire, 'wheelInertia') ?? 1.6)));
    }
  }
}

/** Valeur d'une courbe donnée par points, bornée à ses extrémités. */
function read(curve: readonly (readonly [number, number])[], x: number): number {
  let i = 1;
  while (i < curve.length - 1 && curve[i][0] < x) i++;
  const [x0, y0] = curve[i - 1];
  const [x1, y1] = curve[i];
  return y0 + (y1 - y0) * clamp((x - x0) / Math.max(x1 - x0, 1e-6), 0, 1);
}
