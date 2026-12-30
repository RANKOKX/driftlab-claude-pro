import { Vehicle, type DriveInputs } from '../sim/vehicle';
import { PHYSICS_DT as DT, PhysicsWorld } from '../sim/world';
import type { CarSpec } from '../vehicles/types';

/** Ce que la voiture a vraiment fait sur la piste d'essai virtuelle. */
export interface Trial {
  /** 0 à 100 km/h (s) ; NaN si elle n'y arrive pas. */
  t100: number;
  t400: number;
  v400: number;
  /** Freinage de 100 à 0 km/h (m). */
  brake: number;
  /** A-t-elle démarré ? */
  ready: boolean;
}

const still = (): DriveInputs => ({ throttle: 0, brake: 0, handbrake: 0, steer: 0, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false });

/**
 * Banc d'essai : la même physique que dans le jeu, sur une ligne droite à elle. Un pilote démarre, accélère à fond jusqu'au bout des quatre cents
 * mètres, puis freine. Rien n'est estimé : si une pièce change, le chronomètre change. Le calcul avance par petites tranches entre deux images.
 */
export class TrackTest {
  result: Trial | null = null;
  /** Avancement, de 0 à 1. */
  progress = 0;
  private world: PhysicsWorld | null = null;
  private car: Vehicle | null = null;
  private stage = 0;
  private t = 0;
  private x0 = 0;
  private out: Trial = { t100: NaN, t400: NaN, v400: 0, brake: 0, ready: false };

  start(spec: CarSpec): void {
    this.stop();
    this.world = PhysicsWorld.fresh();
    this.car = new Vehicle(spec, this.world);
    this.car.reset(0, 0, 0);
    this.stage = this.t = this.progress = 0;
    this.result = null;
    this.out = { t100: NaN, t400: NaN, v400: 0, brake: 0, ready: false };
  }

  get running(): boolean {
    return this.car !== null;
  }

  stop(): void {
    this.car?.dispose();
    this.world?.dispose();
    this.car = null;
    this.world = null;
  }

  /** @param budget millisecondes à y passer maintenant. @returns vrai quand le résultat vient de tomber. */
  tick(budget: number): boolean {
    const v = this.car;
    if (!v || !this.world) return false;
    const end = performance.now() + budget;
    const o = this.out;
    while (performance.now() < end)
      for (let k = 0; k < 12; k++) {
        const i = still();
        const kmh = v.speed * 3.6;
        const yaw = Math.atan2(-v.ch.fwd.z, v.ch.fwd.x);
        if (this.stage === 0) {
          // contact, démarreur, ralenti
          i.toggleIgnition = this.t < DT / 2;
          i.handbrake = 1;
          if (this.t > 3.6 || (this.t > 1.2 && v.ready && v.spec.thermal === false)) {
            o.ready = v.ready;
            if (!o.ready) return this.done();
            this.next();
            this.x0 = v.ch.pos.x;
          }
        } else if (this.stage === 1) {
          i.throttle = 1;
          i.steer = Math.max(-1, Math.min(1, -yaw * 2 + v.ch.pos.z * 0.02 - v.ch.angVel.y * 0.3));
          const d = v.ch.pos.x - this.x0;
          if (!(kmh > -100)) return this.done();
          if (kmh > 100 && !(o.t100 > 0)) o.t100 = this.t;
          if (d > 400 && !(o.t400 > 0)) {
            o.t400 = this.t;
            o.v400 = kmh;
          }
          this.progress = 0.1 + 0.7 * Math.min(1, d / 400);
          if (this.t > 60 || (o.t400 > 0 && (o.t100 > 0 || this.t > 40))) this.next();
        } else {
          i.brake = 1;
          i.steer = Math.max(-1, Math.min(1, -yaw * 2 - v.ch.angVel.y * 0.3));
          if (kmh < 100) o.brake += Math.abs(v.speed) * DT;
          this.progress = 0.8 + 0.2 * Math.max(0, 1 - kmh / Math.max(o.v400, 1));
          if (kmh < 1 || this.t > 20) return this.done();
        }
        v.step(DT, i);
        this.world.step();
        this.t += DT;
      }
    return false;
  }

  private next(): void {
    this.stage++;
    this.t = 0;
  }

  private done(): boolean {
    this.result = this.out;
    this.progress = 1;
    this.stop();
    return true;
  }
}

/** Vitesse maximale : là où la traînée et le roulement prennent toute la puissance disponible aux roues, sans dépasser le dernier rapport. */
export function topSpeed(spec: CarSpec, thermal: number, electric: number): number {
  const g = spec.gearbox;
  const last = g.forwardPairs[g.forwardPairs.length - 1];
  const r = spec.rear.tire.radius;
  const over = g.span ? g.span[1] : last[1] / last[0];
  const geared = spec.thermal !== false && !spec.electric?.series;
  const byGear = geared ? (spec.engine.limiterRpm * Math.PI) / 30 / ((over * g.finalDrive[1]) / g.finalDrive[0]) / r : Infinity;
  const byMotor = Math.min(...(spec.electric?.motors ?? []).filter((m) => m.place === 'avant' || m.place === 'arriere').map((m) => (m.maxRpm * Math.PI) / 30 / m.ratio / r), Infinity);
  const P = thermal * g.efficiency * 0.97 + electric * 0.92;
  let v = 20;
  for (let i = 0; i < 40; i++) {
    const F = 0.6 * spec.aero.cdA * v * v + spec.mass * 9.81 * spec.rear.tire.rollingResistance * (1 + v / 90);
    v += (P / F - v) * 0.4;
  }
  return Math.min(v, geared ? byGear : byMotor);
}
