import { clamp } from '../sim/math';
import type { DriveInputs, Vehicle } from '../sim/vehicle';
import { Detour } from './detour';
import { Helm, spot, type Gait, type Hull } from './helm';
import { Outlook, type Me } from './outlook';
import type { Bar, Radar } from './radar';
import type { Crossing, Way } from './route';
import type { Network } from './survey';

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
  radar: Radar;
}

type Moves = Pick<DriveInputs, 'throttle' | 'brake' | 'handbrake' | 'steer'>;
type Commands = Moves & { left: boolean; right: boolean };
/** Rayons du radar envoyés le long du trajet à chaque image : moins sur un téléphone. */
export const LINES = { n: 6 };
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
  /** Passage à côté des obstacles, et prévision de ce que feront les autres. */
  readonly detour = new Detour();
  readonly outlook: Outlook;
  private bars: readonly Bar[] = [];
  private look = 0;
  private blink = 0;
  /** Plus forte accélération sans toucher personne (m/s²), et depuis quand elle a été calculée. */
  private safe = Infinity;
  private fresh = 1;
  private swerved = 9;
  /** Ce que le conducteur ferait de toute façon plus loin sur le trajet : limites, virages, ligne d'arrêt, obstacle posé là. */
  private cruise = (s: number, v: number): number => {
    const { way: w } = this;
    const i = clamp(Math.round(s + 0.9 * v + 1), 0, w.n - 1);
    return clamp((Math.min(w.v[i], w.limit[clamp(Math.round(s), 0, w.n - 1)], this.detour.limit) * this.care - v) / 0.8, -4, 2.2);
  };
  private ahead = (s: number, v: number): number => {
    let a = this.cruise(s, v);
    const nose = this.v.plan.reach.front;
    if (this.halt !== null) a = Math.min(a, brakeFor(this.halt - s - nose - 0.4, v));
    if (this.wall < Infinity) a = Math.min(a, brakeFor(this.wall - s - nose - 1.5, v));
    return a;
  };
  private wall = Infinity;

  /** @param helm la barre, gardée d'un trajet à l'autre : ce qu'elle sait de cette direction reste vrai. */
  constructor(readonly way: Way, private readonly v: Vehicle, private readonly sight: () => Sight, readonly helm = new Helm(), net: Network | null = null) {
    this.outlook = new Outlook(way, net, (n) => this.sight().light(n));
    this.seen = way.crossings.map(() => ({ stopped: 0, waited: 0, go: false }));
    this.helm.take(this.hull());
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

  /** Accélération voulue en ce moment (m/s²). */
  private want = 0;
  private gait: Gait = (s, v) => this.ahead(s, v);

  /**
   * Regarde et décide, une fois par image. @param dt temps simulé (s). @param act agit aussi, pour une image entière ; faux quand la boucle physique appelle
   * elle-même `act`. @returns commandes de cette image.
   */
  drive(dt: number, act = true): Commands {
    const speed = this.v.speed;
    this.locate();
    const world = this.sight();
    this.feel(dt, speed, world);
    this.want = this.pace(dt, speed, world);
    Object.assign(this.hands, act ? this.act(dt) : {}, this.signal(dt));
    return this.hands;
  }
  /** Dernières commandes. */
  readonly hands: Commands = { steer: 0, throttle: 0, brake: 0.3, handbrake: 0, left: false, right: false };
  /**
   * Agit : le volant et les pédales, d'après l'endroit où la voiture est à cet instant. À rappeler une soixantaine de fois par seconde de temps simulé, même
   * quand les images sont plus rares : en ville, sur un petit ordinateur, tenir le même volant pendant un dixième de seconde faisait zigzaguer.
   */
  act(dt: number): Moves {
    this.locate();
    // dans le jeu, le volant est positif vers la gauche
    const steer = -this.helm.turn(dt, this.hull(), this.way, this.s, this.detour.aside, this.gait);
    return Object.assign(this.hands, { steer, ...this.pedals(dt, this.v.speed, this.want) });
  }

  // ---------------------------------------------------------------- où l'on est

  private locate(): void {
    const { way, v } = this;
    const { x, z } = v.ch.pos;
    ({ s: this.s, off: this.off } = spot(way, this.s + 4, x, z, 9));
  }
  /** Écart de côté par rapport à l'endroit où il voulait passer (m). */
  get miss(): number {
    return this.off - this.detour.at(this.s);
  }
  private dir(i: number): [number, number] {
    const { way: w } = this;
    const a = clamp(i, 0, w.n - 2);
    const [dx, dz] = [w.x[a + 1] - w.x[a], w.z[a + 1] - w.z[a]];
    const d = Math.hypot(dx, dz) || 1;
    return [dx / d, dz / d];
  }

  /** La voiture telle que la barre la lit. */
  private hull(): Hull {
    const { ch, speed, steering, spec } = this.v;
    const { pos, fwd, vel } = ch;
    const yaw = Math.atan2(fwd.z, fwd.x);
    const phi = -((steering.left?.phi ?? NaN) + (steering.right?.phi ?? NaN)) / 2;
    return { x: pos.x, z: pos.z, yaw, speed, course: speed > 1.2 ? Math.atan2(vel.z, vel.x) : yaw, phi: Number.isFinite(phi) ? phi : null, base: spec.wheelbase || 2.6 };
  }

  /** Le radar regarde la route à chaque image ; ce qu'il y voit est jugé dix fois par seconde. */
  private feel(dt: number, speed: number, { radar, cars }: Sight): void {
    const { way, v, detour } = this;
    const { front, rear, side } = v.plan.reach;
    const reach = clamp(1.1 * speed + (speed * speed) / 5.5 + 9, 18, 90);
    radar.along(way, this.s, front, reach, side + 0.45, (s) => detour.at(s), LINES.n);
    this.look += dt;
    // le radar vient de faire son grand tour : juger ce qu'il a vu attend l'image suivante, pour qu'aucune ne porte tout le travail
    if (this.look < (radar.looked ? 0.15 : 0.085)) return;
    const next = way.crossings.find((c) => c.leave > this.s);
    this.bars = radar.bars(way, this.s - rear - 1, this.s + front + reach, 6);
    // une file d'attente s'allonge de huit mètres par voiture
    const file = 8 * this.bars.filter((b) => b.car && b.patience > 0 && next && b.from > this.s && b.to < next.line + 2 && Math.abs(b.lo + b.hi) < 3).length;
    detour.plan({
      way,
      s: this.s,
      speed,
      nose: front,
      tail: rear,
      half: side,
      bars: this.bars,
      cars,
      queue: !!next && next.line - this.s < 40 + file && next.duty !== 'libre',
      dt: this.look,
    });
    this.wall = detour.free < 90 ? this.s + front + detour.free : Infinity;
    this.outlook.foresee(this.me(), radar.things);
    this.look = 0;
    this.fresh = 1;
  }
  /** Ma voiture, pour la prévision. */
  private me(bold = this.patience): Me {
    const { front, rear, side } = this.v.plan.reach;
    return { s: this.s, speed: Math.max(0, this.v.speed), nose: front, tail: rear, half: side, aside: this.detour.aside, miss: this.miss, bold };
  }

  // ---------------------------------------------------------------- allure

  private get care(): number {
    const { lag, calm } = this.helm;
    return clamp(1 - 0.7 * (lag - 0.45), 0.5, 1) * (calm > 1.5 ? 0.8 : 1);
  }
  /** Accélération voulue (m/s²). */
  private pace(dt: number, speed: number, world: Sight): number {
    const { way: w, v } = this;
    const at = (d: number): number => clamp(Math.round(this.s + d), 0, w.n - 1);
    const nose = v.plan.reach.front;
    this.why = '';
    this.halt = null;
    const calm = speed < 6 ? 2.2 : speed < 16 ? 1.9 : 1.3;
    // une direction très lente à répondre, ou qui oscille : on va moins vite, pour lui en laisser le temps
    const most = Math.min(w.v[at(0.9 * speed + 1)], w.limit[at(0)], this.detour.limit) * this.care;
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
    const { lead } = this.outlook;
    if (lead) {
      const close = Math.max(lead.at + lead.speed * this.look - this.s - nose, 0.1);
      const safe = 3 - 1.8 * this.patience + Math.max(0, 1.4 * speed + (speed * (speed - lead.speed)) / 4);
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

    // un passant tout près du trajet : il peut s'avancer d'un pas
    for (const t of world.radar.things) {
      // un parcmètre a la taille d'un passant ; lui n'a jamais bougé
      if (t.kind !== 'passant' || (!t.moved && world.radar.clock - t.since > 1.5)) continue;
      const q = spot(w, this.s + nose + 6, t.x, t.z, 14);
      if (q.s > this.s && q.s < this.s + nose + 4 + 1.6 * speed && Math.abs(q.off - this.detour.at(q.s)) < 3.2) a = Math.min(a, clamp((5 - speed) / 0.7, -3, 2));
    }

    // tout ce que le radar voit sur la route et que l'on ne peut pas contourner : poteau tombé, mur, voiture couchée
    if (this.wall < Infinity) {
      a = Math.min(a, brakeFor(this.wall - this.s - nose - 1.5, speed));
      if (speed < 0.5 && this.detour.free < 16) this.why ||= this.detour.why;
    }

    // où sera chacun dans les secondes qui viennent ? On ne fait que ce qui ne touche personne
    this.fresh += dt;
    this.swerved += dt;
    if (this.fresh > (LINES.n < 6 ? 0.08 : 0.045)) {
      this.fresh = 0;
      this.safe = this.outlook.ease(this.me(), this.ahead);
      if (this.safe < -7 && speed > 3.5 && this.swerved > 1) this.swerve(speed);
    }
    if (this.safe < a) {
      a = this.safe;
      if (this.outlook.fear) this.why ||= speed < 1 ? 'Je laisse passer' : 'Le radar voit un danger : je ralentis';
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
        const clear = this.exitFree(c, world.cars) && (!c.left || this.open(c, world.cars, speed, 1)) && (speed > 3 || this.outlook.clear(this.me(0), this.cruise));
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
    if (!shy && this.open(c, world.cars, speed, fear) && this.exitFree(c, world.cars)) return (q.go = room < 4 || full), false;
    if (q.waited > 45) return (q.go = true), false;
    this.why = 'Je cède le passage';
    return true;
  }

  /** La voie est-elle libre pour traverser ce carrefour, d'après l'allure de chacun et d'après ce que la prévision en dit ? */
  private open(c: Crossing, cars: readonly Other[], speed: number, fear: number): boolean {
    return !this.crossed(c, cars, speed, fear) && this.outlook.clear(this.me(fear < 1 ? 0.7 : 0), this.cruise);
  }
  /** Le freinage ne suffira pas : y a-t-il, d'un côté ou de l'autre, la place de l'éviter ? */
  private swerve(speed: number): void {
    const { way: w, v, detour, s } = this;
    const { front, rear, side } = v.plan.reach;
    const now = detour.at(s);
    let [lft, rgt] = [Infinity, Infinity];
    for (let i = Math.max(0, Math.floor(s)); i <= Math.min(w.n - 1, Math.ceil(s + 6 + 1.5 * speed)); i++) (lft = Math.min(lft, w.left[i])), (rgt = Math.min(rgt, w.right[i]));
    let best: { a: number; go: () => void } | null = null;
    for (const d of [0.8, -0.8, 1.4, -1.4, 2, -2]) {
      const e = now + d;
      if (e > rgt - side - 0.1 || -e > lft - side + 0.3) continue;
      if (this.bars.some((b) => b.to > s - rear && b.from < s + front + 2 * speed && b.hi > e - side - 0.2 && b.lo < e + side + 0.2)) continue;
      const q = detour.sketch(s + 0.08 * speed, Math.max(5, 0.85 * speed * Math.sqrt(Math.abs(d))), e);
      const a = this.outlook.dodge(this.me(), this.ahead, q.aside);
      if (a !== null && a > (best?.a ?? -6.5) + 0.8) best = { a, go: q.go };
    }
    if (best) {
      best.go();
      this.safe = best.a;
      this.swerved = 0;
    }
    this.outlook.again(this.me());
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

  // ---------------------------------------------------------------- pédales

  private pedals(dt: number, speed: number, want: number): { throttle: number; brake: number; handbrake: number } {
    if (dt > 0) {
      const now = (speed - this.was) / dt;
      this.was = speed;
      this.felt += (clamp(now, -12, 12) - this.felt) * Math.min(1, 5 * dt);
      // on presse doucement, on lâche doucement ; un freinage d'urgence, lui, n'attend pas, et se relâche dès que le danger est passé
      this.goal += clamp(want - this.goal, (want < -3 ? -40 : -7) * dt, (this.goal < -2 ? 16 : 4) * dt);
      if (speed < 0.35) this.goal = Math.max(this.goal, Math.min(want, 0));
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
