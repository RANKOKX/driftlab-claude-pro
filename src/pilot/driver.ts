import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { DriveInputs, Vehicle } from '../sim/vehicle';
import type { Crossing, Way } from './route';

export type Color = 'vert' | 'orange' | 'rouge';
/** Une autre voiture : où elle est, et où elle va (m/s). */
export interface Other {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** Vers où elle est tournée, même à l'arrêt ; 0, 0 si on ne le sait pas. */
  hx: number;
  hz: number;
  /** Elle attend à un feu rouge, ou va devoir s'y arrêter : elle ne coupera pas la route. */
  waits: boolean;
}
/** Ce que le conducteur voit autour de lui. */
export interface Sight {
  light: (n: number) => Color | null;
  cars: readonly Other[];
  /** Distance libre dans une direction (m). */
  clear: (from: THREE.Vector3, dir: THREE.Vector3, max: number) => number;
}

const SOFT = 1.9;
const HALF = 2.3;

/** Mémoire de ce qui a été fait à chaque carrefour du trajet. */
interface Seen {
  stopped: number;
  waited: number;
  go: boolean;
}

/**
 * Le conducteur. Il suit le trajet tracé, tient la vitesse permise, garde ses distances, s'arrête aux feux et aux lignes d'arrêt, et laisse passer ceux qui
 * ont la priorité. Il n'agit que par le volant, les pédales et les clignotants, comme un joueur : la voiture garde toute sa physique.
 */
export class Driver {
  /** Chemin parcouru sur le trajet, et écart de côté (m, positif vers la droite). */
  s = 0;
  off = 0;
  arrived = false;
  /** Pourquoi il ralentit ou attend, en clair. */
  why = '';
  /** Secondes passées sans avancer alors que rien ne le demande ; et depuis le dernier vrai déplacement, quelle qu'en soit la raison. */
  stuck = 0;
  idle = 0;
  private mark = 0;
  private readonly seen: Seen[];
  /** Accélérateur de fond, appris en roulant ; freinage obtenu à fond de pédale (m/s²). */
  private gas = 0.12;
  private bite = 9;
  private goal = 0;
  private push = 0;
  /** Frein à main en renfort, quand la pédale ne ralentit pas la voiture comme il faudrait (assistance vide, garnitures brûlantes, antiblocage trop prudent). */
  private help = 0;
  private was = 0;
  private felt = 0;
  /** Braquage des roues à fond de volant (rad), appris en tournant ; commande des derniers instants ; correction lente qui annule l'écart restant. */
  private gain = 0.55;
  private asked = 0;
  private trim = 0;
  /** L'angle lu est-il du même signe que la commande ? Vérifié en tournant, au cas où le jeu le compterait dans l'autre sens. */
  private sense = 0.3;
  private slip = 1;
  private turned = NaN;
  private ray = 0;
  private free = Infinity;
  /** Depuis quand un obstacle sans nom le retient, et pendant combien de temps il avance quand même, au pas, pour voir s'il existe vraiment. */
  private held = 0;
  private dare = 0;
  private blink = 0;
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();

  constructor(readonly way: Way, private readonly v: Vehicle, private readonly sight: () => Sight) {
    this.seen = way.crossings.map(() => ({ stopped: 0, waited: 0, go: false }));
  }

  get left(): number {
    return Math.max(0, this.way.n - 1 - this.s);
  }
  /** Prochain changement de direction. */
  get next(): { in: number; turn: number } | null {
    const c = this.way.crossings.find((q) => q.enter > this.s - 2 && Math.abs(q.turn) > 0.5);
    return c ? { in: Math.max(0, c.enter - this.s), turn: c.turn } : null;
  }
  /** Prochaine ligne où il faut s'arrêter maintenant ; `null` si la voie est libre. */
  halt: number | null = null;

  /** @param dt temps simulé (s). @returns commandes de cette image. */
  drive(dt: number): Pick<DriveInputs, 'throttle' | 'brake' | 'handbrake' | 'steer'> & { left: boolean; right: boolean } {
    const { v } = this;
    const speed = v.speed;
    this.locate();
    const world = this.sight();
    const want = this.pace(dt, speed, world);
    const steer = this.steer(dt, speed);
    const { throttle, brake, handbrake } = this.pedals(dt, speed, want);
    return { steer, throttle, brake, handbrake, ...this.signal(dt) };
  }

  // ---------------------------------------------------------------- où l'on est

  private locate(): void {
    const { way: w, v } = this;
    const { x, z } = v.ch.pos;
    let [i, best] = [Math.floor(this.s), Infinity];
    for (let j = Math.max(0, i - 3), end = Math.min(w.n - 1, i + 14); j <= end; j++) {
      const d = (w.x[j] - x) ** 2 + (w.z[j] - z) ** 2;
      if (d < best) (best = d), (i = j);
    }
    const a = Math.min(Math.max(i, 0), w.n - 2);
    const [ux, uz] = this.dir(a);
    const along = (x - w.x[a]) * ux + (z - w.z[a]) * uz;
    this.s = clamp(a + along, 0, w.n - 1);
    this.off = ux * (z - w.z[a]) - uz * (x - w.x[a]);
  }
  private dir(i: number): [number, number] {
    const { way: w } = this;
    const a = clamp(i, 0, w.n - 2);
    const [dx, dz] = [w.x[a + 1] - w.x[a], w.z[a + 1] - w.z[a]];
    const d = Math.hypot(dx, dz) || 1;
    return [dx / d, dz / d];
  }

  // ---------------------------------------------------------------- volant

  private steer(dt: number, speed: number): number {
    const { v, way: w } = this;
    const fast = Math.max(Math.abs(speed), 1);
    const { fwd } = v.ch;
    const flat = Math.hypot(fwd.x, fwd.z) || 1;
    const [hx, hz] = [fwd.x / flat, fwd.z / flat];
    const i = Math.min(Math.floor(this.s), w.n - 2);
    const [ux, uz] = this.dir(i);
    // vers où la voiture va, et non vers où elle regarde : dans un virage serré, l'avant est tourné d'un bon angle de plus que la route
    const { vel } = v.ch;
    const moving = clamp((speed - 1) / 1.5, 0, 1);
    const lean = 1.3 * w.k[i] * (1 - moving);
    const [cx, cz] = [hx + (vel.x / fast - hx) * moving, hz + (vel.z / fast - hz) * moving];
    const skew = Math.atan2(ux * cz - uz * cx, ux * cx + uz * cz) + lean;
    // le virage est pris avec un peu d'avance : le temps que les roues tournent
    const ahead = clamp(Math.round(this.s + 0.8 + 0.28 * fast), 0, w.n - 1);
    const reach = Math.max(3.1, 0.6 * fast);
    const bend = clamp(w.k[ahead] - clamp(this.off, -3, 3) / reach ** 2 - (1.8 * clamp(skew, -0.9, 0.9)) / reach, -0.19, 0.19);

    // ce que la voiture fait vraiment du braquage demandé : elle sous-vire plus ou moins selon la vitesse et les pneus
    const yaw = Math.atan2(hz, hx);
    const turnRate = Number.isNaN(this.turned) || !(dt > 0) ? 0 : Math.atan2(Math.sin(yaw - this.turned), Math.cos(yaw - this.turned)) / dt;
    this.turned = yaw;
    const base = v.spec.wheelbase || 2.6;
    const seen = this.angle();
    if (seen !== null && Math.abs(this.asked) > 0.08 && Math.abs(seen) > 0.015) this.sense = clamp(this.sense + Math.sign(this.asked * seen) * 2.5 * dt, -0.3, 0.3);
    // sans angle lisible, il se déduit de ce que la voiture tourne vraiment
    const angle = seen !== null ? (this.sense < 0 ? -seen : seen) : speed > 2.5 ? Math.atan((base * turnRate) / speed) : null;
    if (seen !== null && angle !== null && speed > 5 && Math.abs(angle) > 0.02) this.slip += clamp((clamp(turnRate / speed / (Math.tan(angle) / base), 0.45, 1.25) - this.slip) * dt * 0.8, -0.05, 0.05);
    const aim = Math.atan(base * bend) / this.slip;
    if (angle !== null && dt > 0) {
      // l'assistance de direction du jeu change avec la vitesse et le mode de conduite : le rapport est réappris sans cesse
      if (Math.abs(this.asked) > 0.06 && this.asked * angle > 0) this.gain += (clamp(angle / this.asked, 0.1, 1.1) - this.gain) * Math.min(1, 1.6 * dt);
      this.trim = clamp(this.trim + (aim - angle) * 2.2 * dt, -0.2, 0.2);
    }
    const turn = clamp((aim + this.trim) / this.gain, -1, 1);
    this.asked += (turn - this.asked) * Math.min(1, 7 * dt);
    // dans le jeu, le volant est positif vers la gauche
    return -turn;
  }
  /** Angle moyen des roues avant (rad, positif vers la droite). */
  private angle(): number | null {
    const { left, right } = this.v.steering;
    const a = -((left?.phi ?? NaN) + (right?.phi ?? NaN)) / 2;
    return Number.isFinite(a) ? a : null;
  }

  // ---------------------------------------------------------------- allure

  /** Accélération voulue (m/s²). */
  private pace(dt: number, speed: number, world: Sight): number {
    const { way: w, v } = this;
    const at = (d: number): number => clamp(Math.round(this.s + d), 0, w.n - 1);
    const nose = v.plan.reach.front;
    this.why = '';
    this.halt = null;
    const calm = speed < 6 ? 2.2 : speed < 16 ? 1.9 : 1.3;
    const most = Math.min(w.v[at(0.9 * speed + 1)], w.limit[at(0)]);
    let a = clamp((most - speed) / 0.8, -4, calm);

    // carrefours
    for (const [n, c] of w.crossings.entries()) {
      if (c.leave < this.s) continue;
      const room = c.line - this.s - nose;
      if (room > 120) break;
      const q = this.seen[n];
      // la ligne est passée : on finit de traverser
      if (room < -1.2) continue;
      const stop = this.mustStop(c, q, room, speed, world, dt);
      // sans feu, on arrive en levant le pied, de quoi voir et s'arrêter
      const gentle = q.go ? Infinity : c.duty === 'cede' ? 5.5 : c.duty === 'droite' ? 8 : c.left && c.duty === 'libre' ? 7 : Infinity;
      if (gentle < Infinity) a = Math.min(a, (Math.sqrt(gentle ** 2 + 2 * SOFT * Math.max(0, room - 0.42 * speed)) - speed) / 0.55);
      if (!stop) continue;
      this.halt = c.line;
      a = Math.min(a, brakeFor(room - 0.4, speed));
      break;
    }

    // voiture devant, sur le trajet
    const lead = this.leader(world.cars, nose);
    if (lead) {
      const close = Math.max(lead.gap, 0.1);
      const safe = 3.2 - 2 * this.patience + Math.max(0, 1.4 * speed + (speed * (speed - lead.speed)) / 4);
      const b = calm * (1 - (speed / Math.max(most, 1)) ** 4 - (safe / close) ** 2);
      if (b < a) this.why ||= lead.speed < 0.6 && speed < 1 ? 'Une voiture attend devant' : '';
      a = Math.min(a, Math.max(b, -8));
    }

    // la voie d'à côté est prise : on ralentit, le temps qu'elle se libère, avant de s'y rabattre
    const shift = w.shifts.find((q) => this.s > q.from - 30 && this.s < q.from + 4);
    if (shift && this.taken(shift.right, speed, world.cars)) {
      a = Math.min(a, Math.max(brakeFor(shift.from + 5 - this.s, speed), -2.6));
      if (speed < 1) this.why ||= 'J’attends une place pour changer de voie';
    }

    // quelqu'un va couper la route dans deux secondes, même s'il n'en a pas le droit
    const cut = this.crossing(world.cars, speed, this.s, this.s + 30, 2.3, 0.35, false);
    if (cut !== null) {
      const room = cut - this.s - nose - 2.6;
      if (room > speed ** 2 / 15) {
        a = Math.min(a, brakeFor(room, speed));
        if (speed < 1) this.why ||= 'Je laisse passer';
      }
    }

    // tout le reste : poteau tombé, mur, voiture couchée
    this.feel(dt, speed, nose);
    const block = this.free < 40 && !(lead && lead.gap < this.free + 2);
    this.held = block && speed < 0.4 && this.free < 5 ? this.held + dt : 0;
    if (this.held > 8) this.dare = 4;
    this.dare -= dt;
    if (this.dare > 0) a = Math.min(a, (1.3 - speed) / 0.6);
    else if (block) {
      a = Math.min(a, brakeFor(this.free - 1.6, speed));
      if (speed < 0.5 && this.free < 5) this.why ||= 'Un obstacle barre la route';
    }

    if (this.left < 1.4 || (this.left < 4 && speed < 0.25)) this.arrived = true;
    this.stuck = speed < 0.3 && !this.arrived && this.halt === null ? this.stuck + dt : 0;
    this.idle = Math.abs(this.s - this.mark) > 4 ? 0 : this.idle + dt;
    if (!this.idle) this.mark = this.s;
    return this.arrived ? -3 : a;
  }

  private mustStop(c: Crossing, q: Seen, room: number, speed: number, world: Sight, dt: number): boolean {
    const near = room < 2.2 && speed < 0.4;
    if (near) q.waited += dt;
    const need = speed ** 2 / (2 * Math.max(room, 0.3));
    if (c.duty === 'feu') {
      const color = world.light(c.light);
      if (color === 'rouge' && q.waited < 90) {
        q.go = false;
        // passé au rouge alors qu'il est trop tard pour s'arrêter
        if (need > 6.5) return false;
        this.why = 'Feu rouge';
        return true;
      }
      if (color === 'orange' && need < 3.3) {
        this.why = 'Feu orange';
        return true;
      }
      if (color === 'vert' || color === 'orange') {
        if (q.go || need > 5) return false;
        const clear = this.exitFree(c, world.cars) && (!c.left || !this.crossed(c, world.cars, speed, 1));
        if (clear || q.waited > 40) return (q.go = room < 12), false;
        this.why = c.left ? 'Je laisse passer en face' : 'Le carrefour n’est pas dégagé';
        return true;
      }
    }
    if (q.go) return false;
    // feu éteint, ou qui ne se lit pas : même prudence qu'à un stop
    const full = c.duty === 'stop' || c.duty === 'feu';
    if (full) {
      if (near) q.stopped += dt;
      if (q.stopped < 0.9) {
        this.why = c.duty === 'stop' ? 'Stop' : 'Feu éteint : je m’arrête';
        return true;
      }
    } else if (c.duty === 'libre' && !c.left) return false;
    // trop loin pour juger : il arrive en levant le pied
    if (!full && room > 32) return false;
    if (need > 5) return false;
    const fear = q.waited > 15 ? 0.5 : 1;
    // un autre attend déjà à ce carrefour : on lui laisse le temps de se décider
    const shy = q.waited < 2.4 && this.standing(c, world.cars);
    if (!shy && !this.crossed(c, world.cars, speed, fear) && this.exitFree(c, world.cars)) return (q.go = room < 4 || full), false;
    if (q.waited > 45) return (q.go = true), false;
    this.why = 'Je cède le passage';
    return true;
  }

  /** Quelqu'un coupera-t-il le trajet pendant qu'on traverse ce carrefour ? */
  private crossed(c: Crossing, cars: readonly Other[], speed: number, fear: number): boolean {
    return this.crossing(cars, speed, c.enter - 2, c.leave + HALF + 4, 9, 0.9 * fear, true) !== null;
  }
  /** Quelqu'un roule-t-il à ma hauteur, ou arrive-t-il, dans la voie où je veux aller ? */
  private taken(right: boolean, speed: number, cars: readonly Other[]): boolean {
    const [hx, hz] = this.dir(Math.floor(this.s));
    const { x, y, z } = this.v.ch.pos;
    return cars.some((o) => {
      const [dx, dz] = [o.x - x, o.z - z];
      const side = (hx * dz - hz * dx) * (right ? 1 : -1);
      const ahead = hx * dx + hz * dz;
      const u = o.vx * hx + o.vz * hz;
      return side > 1.5 && side < 5.6 && Math.abs(o.y - y) < 3 && u > -1 && ahead < 6.5 && ahead > -6.5 - 2.5 * Math.max(0, u - speed);
    });
  }
  /**
   * Endroit du trajet où une voiture et la mienne se trouveraient ensemble, chacun gardant son allure ; `null` si personne.
   * @param margin temps (s) à laisser devant le capot de l'autre. @param merge compte aussi ceux dont je rejoins la voie, devant eux.
   */
  private crossing(cars: readonly Other[], speed: number, from: number, to: number, most: number, margin: number, merge: boolean): number | null {
    const { way: w } = this;
    const end = Math.min(to, w.n - 1);
    const here = Math.floor(this.s);
    const [hx, hz] = this.dir(here);
    let risky: Other[] | null = null;
    let [s, v] = [this.s, speed];
    for (let t = 0; t < most && s < end; t += 0.25) {
      const i = Math.min(Math.round(s), w.n - 1);
      if (s >= from) {
        risky ??= cars.filter((o) => {
          const u = Math.hypot(o.vx, o.vz);
          const [dx, dz] = [o.x - w.x[here], o.z - w.z[here]];
          if (o.waits || u < 0.5 || dx * dx + dz * dz > 8100 || Math.abs(o.y - w.y[here]) > 4) return false;
          // celui qui me suit, ou qui roule devant moi dans le même sens, ne coupe pas ma route
          return !(o.vx * hx + o.vz * hz > 0.8 * u && Math.abs(hx * dz - hz * dx) < 2.2);
        });
        if (!risky.length) return null;
        const [px, pz] = this.dir(i);
        for (const o of risky) {
          const u = Math.hypot(o.vx, o.vz);
          const [ex, ez] = [o.vx / u, o.vz / u];
          const [dx, dz] = [w.x[i] - o.x - o.vx * t, w.z[i] - o.z - o.vz * t];
          const [l, a] = [dx * ex + dz * ez, ex * dz - ez * dx];
          if (px * ex + pz * ez > 0.85) {
            // dans mon sens à cet endroit-là : il roule devant, et c'est la distance qui compte ; ou il arrive derrière, et je lui couperais la route
            if (merge && Math.abs(a) < 2.2 && l > -5 && l < 5.5 + 1.6 * Math.max(0, u - v)) return s;
            continue;
          }
          // longue de quatre mètres et demi, large de deux ; derrière elle, elle est passée
          if (Math.abs(a) < 2.5 && l > -4 && l < 4 + margin * u) return s;
        }
      }
      v = Math.min(v + 1.9 * 0.25, Math.max(w.v[i], 2.5));
      s += v * 0.25;
    }
    return null;
  }
  /** Une voiture arrêtée à une autre entrée du carrefour, sans feu pour l'y retenir. */
  private standing(c: Crossing, cars: readonly Other[]): boolean {
    const { way: w } = this;
    const i = clamp(Math.round((c.enter + c.leave) / 2), 0, w.n - 1);
    return cars.some((o) => !o.waits && Math.hypot(o.vx, o.vz) < 1.2 && Math.hypot(o.x - w.x[i], o.z - w.z[i]) < 15 && Math.abs(o.y - w.y[i]) < 3 && Math.hypot(o.x - this.v.ch.pos.x, o.z - this.v.ch.pos.z) > 6);
  }

  /** Reste-t-il de la place de l'autre côté ? On ne s'arrête pas au milieu d'un carrefour. */
  private exitFree(c: Crossing, cars: readonly Other[]): boolean {
    const { way: w } = this;
    const need = c.leave + HALF + this.v.plan.reach.front + this.v.plan.reach.rear + 1;
    for (let i = Math.ceil(c.enter); i < Math.min(need, w.n); i += 1)
      for (const o of cars) if (Math.hypot(o.vx, o.vz) < 1.5 && (o.x - w.x[i]) ** 2 + (o.z - w.z[i]) ** 2 < 2.2 && Math.abs(o.y - w.y[i]) < 3) return false;
    return true;
  }

  /** À force d'attendre derrière quelqu'un qui n'avance pas, il s'approche et se glisse un peu plus près : de 0 à 1 en vingt secondes. */
  private get patience(): number {
    return clamp((this.idle - 9) / 20, 0, 1);
  }

  /** Première voiture qui occupe le trajet : elle compte pour toute sa longueur, même de travers. */
  private leader(cars: readonly Other[], nose: number): { gap: number; speed: number } | null {
    const { way: w } = this;
    const first = Math.floor(this.s);
    const wide = (1.93 - 0.2 * this.patience) ** 2;
    let best: { gap: number; speed: number } | null = null;
    for (const o of cars) {
      if ((o.x - w.x[first]) ** 2 + (o.z - w.z[first]) ** 2 > 8100 || Math.abs(o.y - w.y[first]) > 9) continue;
      // à ma hauteur ou derrière, elle n'est plus devant
      const [ux, uz] = this.dir(first);
      if ((o.x - w.x[first]) * ux + (o.z - w.z[first]) * uz < 1.5) continue;
      find: for (let i = first + 1, end = Math.min(w.n - 1, first + 85); i < end; i++) {
        if (best && i + 1.1 - this.s - nose > best.gap) break;
        if (Math.abs(o.y - w.y[i]) > 3) continue;
        for (const k of [-1.5, 0, 1.5]) {
          const [dx, dz] = [o.x + o.hx * k - w.x[i], o.z + o.hz * k - w.z[i]];
          if (dx * dx + dz * dz > wide) continue;
          const [px, pz] = this.dir(i);
          best = { gap: i + 1.1 - this.s - nose, speed: Math.max(o.vx * px + o.vz * pz, 0) };
          break find;
        }
      }
    }
    return best;
  }

  /** Dix fois par seconde, trois regards le long du trajet, à hauteur de pare-chocs. */
  private feel(dt: number, speed: number, nose: number): void {
    if ((this.ray -= dt) > 0) return;
    this.ray = 0.1;
    this.free = Infinity;
    const { way: w, v } = this;
    const world = this.sight();
    const { pos, fwd } = v.ch;
    const high = pos.y - v.spec.cgHeight + 0.75;
    const reach = clamp(1.1 * speed + speed ** 2 / 9, 7, 46);
    this.from.set(pos.x + fwd.x * (nose + 0.05), high + fwd.y * nose, pos.z + fwd.z * (nose + 0.05));
    let done = 0;
    for (let d = 0, step = 9; d < reach; d += step) {
      // des regards d'autant plus courts que ça tourne : tout droit, ils couperaient le coin et verraient le mât du feu
      const bend = Math.abs(w.k[Math.min(Math.round(this.s + nose + d + 3), w.n - 1)]);
      step = clamp(1.6 / Math.sqrt(Math.max(bend, 1e-4)), 3, 9);
      const i = Math.min(Math.round(this.s + nose + d + step), w.n - 1);
      if (i >= w.n - 1) return;
      this.to.set(w.x[i], w.y[i] + 0.75, w.z[i]).sub(this.from);
      const far = this.to.length();
      if (far < 0.5) return;
      this.to.divideScalar(far);
      const free = world.clear(this.from, this.to, far);
      if (free < far - 0.05) {
        this.free = done + Math.max(0, free);
        return;
      }
      done += far;
      this.from.addScaledVector(this.to, far);
    }
  }

  // ---------------------------------------------------------------- pédales

  private pedals(dt: number, speed: number, want: number): { throttle: number; brake: number; handbrake: number } {
    if (dt > 0) {
      const now = (speed - this.was) / dt;
      this.was = speed;
      this.felt += (clamp(now, -12, 12) - this.felt) * Math.min(1, 5 * dt);
      // on presse doucement, on lâche doucement ; un freinage d'urgence, lui, n'attend pas
      this.goal += clamp(want - this.goal, (want < -3 ? -40 : -7) * dt, 4 * dt);
    }
    const a = this.goal;
    if (speed < 0.35 && want <= 0.05) {
      // arrêtée : le frein à main la tient, même en côte, sans que la boîte automatique ne comprenne « marche arrière »
      this.gas = 0.1;
      this.push = this.help = 0;
      return { throttle: 0, brake: 0.3, handbrake: 1 };
    }
    if (a < -0.35) {
      // la voiture freine-t-elle plus ou moins fort que prévu ?
      if (this.push > 0.06 && speed > 2) this.bite = clamp(this.bite + clamp(-this.felt / this.push - this.bite, -4, 4) * dt * 0.8, 3, 16);
      // un pied calme : la pédale ne bouge que si cela vaut la peine, car chaque appui vide un peu l'assistance de freinage
      const need = clamp(-a / this.bite, 0, 1);
      if (need > 1.12 * this.push + 0.012 || need < 0.8 * this.push - 0.012) this.push = need;
      this.gas = Math.max(0.02, this.gas - 0.5 * dt);
      const weak = this.push > 0.15 && this.felt > 0.5 * a;
      const most = Math.abs(this.way.k[Math.floor(this.s)]) > 0.03 ? 0.3 : speed > 14 ? 0.4 : 0.85;
      this.help = clamp(this.help + (weak ? 1.8 : -1) * dt, 0, most);
      return { throttle: 0, brake: speed < 1.2 ? Math.min(this.push, 0.45) : this.push, handbrake: this.help };
    }
    this.push = this.help = 0;
    this.gas = clamp(this.gas + clamp(a - this.felt, -2, 2) * (speed < 3 ? 0.3 : 0.16) * dt, 0, 1);
    return { throttle: clamp(this.gas + 0.07 * (a - this.felt), 0, 1), brake: 0, handbrake: 0 };
  }

  // ---------------------------------------------------------------- clignotants

  private signal(dt: number): { left: boolean; right: boolean } {
    const { harness } = this.v;
    const s = this.way.signs.find((q) => this.s > q.from && this.s < q.to);
    const [l, r] = [!!s && !s.right, !!s && s.right];
    // le levier bascule à chaque appui : on ne le touche que s'il n'est pas déjà où il faut
    if ((this.blink -= dt) > 0) return { left: false, right: false };
    const [pl, pr] = [l !== harness.leftOn && !(r && !harness.rightOn), r !== harness.rightOn && !(l && !harness.leftOn)];
    if (!pl && !pr) return { left: false, right: false };
    this.blink = 0.7;
    return { left: pl, right: pr && !pl };
  }
}

/** Freinage régulier pour s'arrêter dans cette distance. */
function brakeFor(room: number, speed: number): number {
  // tout au bout, mieux vaut mordre d'un pied sur la ligne que piler
  if (room <= 0.1) return -1.5 - 1.5 * speed;
  const need = speed ** 2 / (2 * Math.max(room, 0.4));
  const soft = (Math.sqrt(2 * SOFT * Math.max(0, room - 0.42 * speed)) - speed) / 0.55;
  return Math.max(need > 2.3 ? Math.min(soft, -1.12 * need) : soft, -9);
}
