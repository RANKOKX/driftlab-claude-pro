import { clamp } from '../sim/math';
import { Vehicle, type DriveInputs } from '../sim/vehicle';
import { PHYSICS_DT, PhysicsWorld } from '../sim/world';
import { tankOf, type CarFacts, type Effects } from './extras';
import { Fitting } from './fitting';

/** Ce que l'essai a relevé. `null` : pas encore mesuré, ou hors de portée de cette voiture. */
export interface Figures {
  /** De 0 à 100 km/h, puis de 80 à 120 km/h dans le même rapport (s). */
  sprint: number | null;
  pull: number | null;
  /** Vitesse de pointe (km/h). */
  top: number | null;
  /** À 110 km/h, dans le rapport le plus long : litres et kWh aux 100 km, et distance avec un plein et une batterie pleine (km). */
  fuel: number | null;
  power: number | null;
  range: number | null;
  /** Rapport de la reprise : le même avec et sans les pièces, sinon les deux temps ne se compareraient pas. */
  gear: number;
  done: boolean;
  /** L'essai n'a pas pu se faire. */
  failed: boolean;
}
const blank = (): Figures => ({ sprint: null, pull: null, top: null, fuel: null, power: null, range: null, gear: 0, done: false, failed: false });

const IDLE: DriveInputs = { throttle: 0, brake: 0, handbrake: 0, steer: 0, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false };
/** Énergie d'un litre d'essence rendue aux roues (kWh) : pour dire jusqu'où va une hybride avec ses deux réserves. */
const PER_LITRE = 3.1;
const CRUISE = 110 / 3.6;
/** La montée vers la vitesse de pointe est jouée en accéléré : les mêmes forces s'équilibrent à la même vitesse, cinq fois plus tôt. */
const HASTE = 5;

interface Job {
  key: string;
  run: Generator<void>;
  out: Figures;
}

/**
 * Essai d'une voiture avec ses pièces ajoutées, sur la vraie simulation, à l'écart du jeu : une seconde voiture, sur une route plate, conduite par petits
 * morceaux entre les images. Les chiffres montrés au garage viennent d'ici : ils disent ce que les pièces font vraiment.
 */
export class Bench {
  private readonly known = new Map<string, Figures>();
  private jobs: Job[] = [];
  private world: PhysicsWorld | null = null;

  /** Chiffres de cette voiture avec ces effets ; ils se remplissent au fil de l'essai. @param like essai de la même voiture sans les pièces. */
  ask(sheet: string, spec: Vehicle['spec'], e: Effects, facts: CarFacts, like?: Figures): Figures {
    const key = `${sheet} ${JSON.stringify(e)}`;
    const old = this.known.get(key);
    if (old) return old;
    const out = blank();
    if (this.known.size > 40) this.known.clear();
    this.known.set(key, out);
    this.jobs.push({ key, out, run: this.trial(spec, e, facts, out, like) });
    return out;
  }

  /** La voiture ou ses pièces ont changé : les essais devenus inutiles s'arrêtent. */
  only(wanted: readonly Figures[]): void {
    for (const j of this.jobs) if (!wanted.includes(j.out)) this.known.delete(j.key), j.run.return(undefined);
    this.jobs = this.jobs.filter((j) => wanted.includes(j.out));
  }

  get busy(): boolean {
    return this.jobs.length > 0;
  }

  /** Avance l'essai en cours pendant `ms` millisecondes au plus. */
  update(ms: number): void {
    const end = performance.now() + ms;
    while (this.jobs.length && performance.now() < end) {
      const j = this.jobs[0];
      try {
        if (!j.run.next().done) continue;
      } catch (err) {
        console.warn('[garage] essai impossible', err);
        j.out.failed = true;
        this.world = null;
      }
      j.out.done = true;
      this.jobs.shift();
    }
  }

  private *trial(spec: Vehicle['spec'], e: Effects, facts: CarFacts, out: Figures, like?: Figures): Generator<void> {
    const w = (this.world ??= PhysicsWorld.fresh());
    const v = new Vehicle(spec, w);
    try {
      yield* this.drive(v, w, e, facts, out, like);
    } finally {
      // la piste resservira : seule la voiture s'en va. Si elle ne peut pas être retirée, la prochaine aura une piste neuve
      const inner = Reflect.get(w, 'world') as { removeRigidBody?: (b: unknown) => void } | undefined;
      if (inner?.removeRigidBody) inner.removeRigidBody(v.body);
      else this.world = null;
    }
  }

  private *drive(v: Vehicle, w: PhysicsWorld, e: Effects, facts: CarFacts, out: Figures, like?: Figures): Generator<void> {
    new Fitting(v, facts).fit(e);
    v.driveMode = 'sport';
    v.autoClutch = true;
    if (v.power) v.power.mode = 'sport';
    let t = 0;
    let haste = 1;
    const step = (i: Partial<DriveInputs>): void => {
      const a = haste > 1 ? v.body.linvel() : null;
      v.step(PHYSICS_DT, { ...IDLE, ...i });
      if (a) {
        const b = v.body.linvel();
        const { fwd } = v.ch;
        const gain = ((b.x - a.x) * fwd.x + (b.z - a.z) * fwd.z) * (haste - 1);
        v.body.setLinvel({ x: b.x + fwd.x * gain, y: b.y, z: b.z + fwd.z * gain }, true);
      }
      w.step();
      t += PHYSICS_DT;
    };
    /** Conduit tant que `on` le demande, `most` secondes au plus. @returns vrai si c'est `on` qui a dit d'arrêter. */
    function* go(most: number, input: () => Partial<DriveInputs>, on: () => boolean): Generator<void, boolean> {
      const until = t + most;
      for (let n = 0; t < until; n++) {
        if (!on()) return true;
        step(input());
        if (n % 6 === 5) yield;
      }
      return !on();
    }
    const alive = (): boolean => v.ch.pos.y > -2; // la piste a un bout
    const kmh = (): number => v.speed * 3.6;
    const geared = facts.gears > 1 && facts.box !== 'cvt';
    /** Passe ce rapport à la main, et le garde. */
    function* put(g: number, input: () => Partial<DriveInputs>): Generator<void> {
      v.assisted = false;
      yield* go(1, () => ({ ...input(), clutch: 1, gearTarget: g }), () => v.gearbox.gear !== g && alive());
      yield* go(0.4, () => ({ ...input(), clutch: 0.3 }), alive);
    }

    yield* go(0.6, () => ({ brake: 1 }), () => true);
    step({ brake: 1, toggleIgnition: true });
    yield* go(4, () => ({ brake: 1 }), () => !(v.thermal && !v.power ? v.engine.running : v.power?.ready || v.engine.running));
    yield* go(0.5, () => ({ brake: 1 }), () => true);

    // départ arrêté
    const t0 = t;
    if (yield* go(40, () => ({ throttle: 1 }), () => kmh() < 100 && alive())) out.sprint = alive() ? t - t0 : null;

    // voie rapide, vitesse stable
    const goal = Math.min(CRUISE, 0.92 * Math.max(v.speed, 15));
    let hold = 0.2;
    const cruise = (): Partial<DriveInputs> => {
      const gap = goal - v.speed;
      hold = clamp(hold + gap * 0.1 * PHYSICS_DT, 0, 1);
      return { throttle: clamp(hold + 0.3 * gap, 0, 1) };
    };
    v.driveMode = 'confort';
    yield* go(3, cruise, () => v.speed < goal - 0.5 || v.speed > goal + 0.5);
    if (geared) {
      // le rapport le plus long que le moteur supporte à cette vitesse
      for (let g = v.gearbox.gearCount; g > 1; g--) {
        yield* put(g, cruise);
        yield* go(2, cruise, alive);
        if (v.rpm > (v.spec.engine.diesel ? 1150 : 1400) && v.speed > goal - 1.2) break;
      }
    }
    yield* go(4, cruise, alive);
    const from = { x: v.ch.pos.x, z: v.ch.pos.z, fuel: v.fuel.volumeL, soc: v.power?.battery.soc ?? 0 };
    yield* go(5, cruise, alive);
    const km = Math.hypot(v.ch.pos.x - from.x, v.ch.pos.z - from.z) / 1000;
    if (alive() && km > 0.05) {
      const kWh = v.power ? v.power.battery.spec.kWh : 0;
      if (v.thermal) out.fuel = Math.max(0, ((from.fuel - v.fuel.volumeL) / km) * 100);
      if (v.power) out.power = (((from.soc - v.power.battery.soc) * kWh) / km) * 100;
      const use = (out.fuel ?? 0) * PER_LITRE + (out.power ?? 0);
      const store = (v.thermal ? tankOf(e, facts.litres) * PER_LITRE : 0) + kWh;
      if (use > 0.5) out.range = (store / use) * 100;
    }

    // reprise, dans un seul rapport
    yield* go(12, () => ({ brake: 0.12 }), () => kmh() > 77 && alive());
    if (geared) {
      const g = v.gearbox.gear;
      // les tours qu'aurait chaque rapport, d'après ceux du moment : on prend le plus long qui laisse le moteur respirer
      const turns = (v.spec.engine.limiterRpm * (v.spec.engine.diesel ? 0.36 : 0.3)) / Math.max(v.rpm, 1);
      out.gear = like?.gear || clamp(Math.round(g - Math.max(0, Math.log(turns) / 0.24)), 2, facts.gears);
      if (out.gear !== g) yield* put(out.gear, () => ({ throttle: 0.15 }));
    }
    let at = 0;
    const ok = yield* go(40, () => ({ throttle: 1 }), () => {
      if (!at && kmh() >= 80) at = t;
      return kmh() < 120 && alive();
    });
    if (ok && at && alive()) out.pull = t - at;

    // pleine vitesse, jusqu'à ce qu'elle n'augmente plus
    v.assisted = true;
    v.driveMode = 'sport';
    haste = HASTE;
    let best = 0;
    let since = t;
    yield* go(36, () => ({ throttle: 1 }), () => {
      if (kmh() > best + 0.2) (best = kmh()), (since = t);
      return t - since < 3 && alive();
    });
    if (alive()) out.top = best;
  }
}
