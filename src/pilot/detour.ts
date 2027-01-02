import { clamp } from '../sim/math';
import type { Other } from './driver';
import type { Aside } from './helm';
import type { Bar } from './radar';
import type { Way } from './route';

export interface Scene {
  way: Way;
  s: number;
  speed: number;
  /** Du milieu de la voiture à son nez, à sa queue et à son flanc (m). */
  nose: number;
  tail: number;
  half: number;
  bars: readonly Bar[];
  cars: readonly Other[];
  /** Un feu rouge ou une ligne d'arrêt retient peut-être ceux de devant. */
  queue: boolean;
  dt: number;
}

/** Passage d'un écart à un autre, entre deux endroits du trajet. */
interface Shift {
  a: number;
  b: number;
  from: number;
  to: number;
}
/** Écart, pente et courbure à cet endroit d'un passage. */
function pass({ a, b, from, to }: Shift, s: number): readonly [number, number, number] {
  if (from === to) return [to, 0, 0];
  const [p, d, c] = ease(clamp((s - a) / (b - a), 0, 1));
  return [from + (to - from) * p, ((to - from) * d) / (b - a), ((to - from) * c) / (b - a) ** 2];
}
const ease = (t: number): readonly [number, number, number] => [t * t * t * (t * (6 * t - 15) + 10), 30 * t * t * (t - 1) * (t - 1), 60 * t * (2 * t * t - 3 * t + 1)];

/**
 * Passer à côté. À partir des obstacles que le radar voit sur le trajet, choisit de combien s'écarter du milieu de la voie, et jusqu'où ; si rien ne passe,
 * dit à quelle distance s'arrêter. La voie d'en face ne sert que si personne n'y vient.
 */
export class Detour {
  /** Distance libre devant le nez (m) ; infinie s'il n'y a rien, ou si l'on passe à côté. */
  free = Infinity;
  /** Allure à ne pas dépasser le temps de passer (m/s). */
  limit = Infinity;
  why = '';
  /** Depuis combien de temps la voiture est retenue par quelque chose, et par quelque chose que rien ne permet de contourner (s). */
  held = 0;
  barred = 0;
  /** Il y aurait la place de passer, mais la voiture est trop près : combien reculer (m). */
  back = 0;
  /** Écart visé (m, positif vers la droite). */
  goal = 0;
  private shift: Shift = { a: 0, b: 1, from: 0, to: 0 };
  private calm = 0;

  readonly aside: Aside = (s) => pass(this.shift, s);
  at(s: number): number {
    return this.aside(s)[0];
  }

  private move(s: number, run: number, to: number): void {
    this.shift = { a: s, b: s + Math.max(run, 3), from: this.at(s), to };
    this.goal = to;
  }

  /** Écart d'urgence : ce qu'il donnerait, et s'y lancer. */
  sketch(s: number, run: number, to: number): { aside: Aside; go: () => void } {
    const shift: Shift = { a: s, b: s + Math.max(run, 3), from: this.at(s), to };
    return { aside: (q) => pass(shift, q), go: () => ((this.shift = shift), (this.goal = to), (this.calm = -1)) };
  }

  /** À rappeler une dizaine de fois par seconde. */
  plan(o: Scene): void {
    const { way: w, s, speed, nose, tail, half, bars, dt } = o;
    this.free = this.limit = Infinity;
    this.why = '';
    this.back = 0;
    // à force d'attendre, il accepte de passer un peu plus près
    const margin = clamp(0.38 - 0.012 * this.held, 0.22, 0.38);
    const wide = half + margin;
    const hits = (b: Bar, e: number): boolean => b.hi > e - wide && b.lo < e + wide;
    const ahead = bars.filter((b) => b.to > s - tail - 0.4);
    // ce que touche le passage prévu, tel qu'il est dessiné maintenant
    const first = ahead.find((b) => b.from > s + 0.4 * nose && [b.from, (b.from + b.to) / 2, b.to].some((q) => hits(b, this.at(q))));
    if (!first) {
      this.held = Math.max(0, this.held - 2 * dt);
      this.barred = 0;
      if (this.goal) {
        // l'obstacle est passé, et le milieu de la voie est libre un bon moment : on y revient
        const home = Math.max(8, 2.2 * speed) * Math.sqrt(Math.abs(this.goal));
        const clear = !ahead.some((b) => b.from < s + nose + home + 8 && hits(b, 0));
        this.calm = clear ? this.calm + dt : 0;
        if (this.calm > 0.3) this.move(s + 0.2 * speed, home, 0);
      }
      this.slow(o, ahead);
      return;
    }
    this.calm = 0;
    const gap = first.from - s - nose;
    const stopped = speed < 0.4 && gap < 14;
    // ça avance : on ne compte plus les attentes d'avant
    this.held = stopped ? this.held + dt : speed > 1 ? Math.max(0, this.held - 3 * dt) : this.held;
    this.barred = stopped ? this.barred : 0;
    // une voiture au milieu de la voie : d'habitude un conducteur qui attend, et l'on attend derrière lui
    if (first.patience && this.held < (o.queue && first.car ? 45 : first.patience)) {
      this.free = gap - 1.6;
      this.why = 'Une voiture est arrêtée devant';
      return;
    }
    // tous ceux qui sont à peu près à la même hauteur se passent d'un seul écart
    const group: Bar[] = [];
    let end = first.to;
    for (const b of ahead) if (b.to >= first.from - 2 && b.from < end + tail + nose + 3) group.push(b), (end = Math.max(end, b.to));
    let [lft, rgt, over] = [Infinity, Infinity, Infinity];
    for (let i = Math.max(0, Math.floor(s)); i <= Math.min(w.n - 1, Math.ceil(end + tail)); i++) (lft = Math.min(lft, w.left[i])), (rgt = Math.min(rgt, w.right[i])), (over = Math.min(over, w.over[i]));
    const most = Math.max(0, rgt - half - 0.1);
    const own = Math.max(0, lft - half - 0.1);
    const far = Math.max(own, over - half - 0.25);
    const now = this.at(s);
    let best: { e: number; cost: number } | null = null;
    for (const e of [0, ...group.flatMap((b) => [b.lo - wide - 0.04, b.hi + wide + 0.04])]) {
      if (e > most || -e > far || group.some((b) => hits(b, e))) continue;
      const cost = Math.abs(e) + 0.4 * Math.abs(e - now) + (-e > own ? 2.5 : 0);
      if (!best || cost < best.cost) best = { e, cost };
    }
    if (!best) {
      if (stopped) this.barred += dt;
      this.free = gap;
      this.why = 'Un obstacle barre la route';
      return;
    }
    const { e } = best;
    const jump = Math.abs(e - now);
    // longueur qu'il faut pour s'écarter d'autant : sans secouer, et sans demander aux roues plus qu'elles ne tournent
    const least = 6.2 * Math.sqrt(jump);
    const easy = Math.max(least, 1.9 * speed * Math.sqrt(jump));
    const start = s + 0.22 * speed + 0.3;
    const room = first.from - nose - 0.3 - start;
    if (-e > own && this.oncoming(o, e, end + tail - s)) {
      // on attend assez loin pour pouvoir ressortir ensuite
      this.free = gap - Math.max(0, least - 1);
      this.why = 'Un obstacle : je laisse passer en face';
      if (this.goal && Math.abs(this.goal - e) < 0.5 && this.at(s) < -0.8) this.free = gap;
      return;
    }
    if (room < 0.82 * least) {
      // trop près pour tourner devant : il faudra reculer un peu
      this.free = gap;
      this.why = 'Un obstacle barre la route';
      if (stopped && this.held > 1.2) this.back = clamp(least - room + 0.8, 2, 8);
      return;
    }
    // encore loin : on s'y prend le moment venu, sans rester à gauche pour rien
    if (room > easy + Math.max(5, 1.3 * speed)) return;
    this.limit = Math.min(8, Math.max(1.6, room / (1.9 * Math.sqrt(jump))));
    this.move(start, Math.min(room, easy * 1.15), e);
    this.slow(o, ahead);
  }

  /** On passe d'autant plus lentement que l'on passe près. */
  private slow({ s, speed, nose, tail, half }: Scene, ahead: readonly Bar[]): void {
    for (const b of ahead) {
      if (b.from > s + nose + 1.2 * speed + 3 || b.to < s - tail) continue;
      const e = this.at((b.from + b.to) / 2);
      const side = Math.max(b.lo - (e + half), e - half - b.hi);
      if (side < 1 && (this.goal || side < 0.45)) this.limit = Math.min(this.limit, clamp(3 + 7 * Math.max(0, side - 0.15), 3, 9));
    }
  }

  /** Quelqu'un arrive-t-il en face, là où je devrais passer ? */
  private oncoming({ way: w, s, speed, cars }: Scene, e: number, run: number): boolean {
    const i = clamp(Math.round(s), 0, w.n - 2);
    const [ux, uz] = [w.x[i + 1] - w.x[i], w.z[i + 1] - w.z[i]];
    const time = (run + 8) / Math.max(speed, 3.5) + 1.5;
    return cars.some((c) => {
      const [dx, dz] = [c.x - w.x[i], c.z - w.z[i]];
      const [f, r] = [dx * ux + dz * uz, ux * dz - uz * dx];
      const toward = -(c.vx * ux + c.vz * uz);
      return f > 2 && f < run + 10 + Math.max(toward, 0) * time && Math.abs(r - e) < 2.4 && (toward > 0.5 || f < run + 6) && Math.abs(c.y - w.y[i]) < 4;
    });
  }
}
