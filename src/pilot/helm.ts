import { clamp } from '../sim/math';
import type { Way } from './route';

/** Ce que la barre lit de la voiture. Angles et écarts sont positifs vers la droite. */
export interface Hull {
  x: number;
  z: number;
  /** Cap (rad, compté de x vers z), et vitesse le long de ce cap (m/s). */
  yaw: number;
  speed: number;
  /** Direction dans laquelle elle avance vraiment ; la même que son cap quand on ne la connaît pas. */
  course: number;
  /** Braquage des roues avant (rad) ; `null` si le jeu ne le dit pas. */
  phi: number | null;
  /** Empattement (m). */
  base: number;
}
/** Écart voulu par rapport au trajet à cet endroit, sa pente et sa courbure : pour passer à côté d'un obstacle. */
export type Aside = (s: number) => readonly [off: number, slope: number, bend: number];
const NONE: Aside = () => [0, 0, 0];
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Avant d'avoir mesuré : portée du volant (rad à la roue, volant à fond), et retard des roues (s). */
const FIRST = { reach: 0.55, lag: 0.28 };

/**
 * La barre. La direction du jeu est une vraie direction : entre la main et la roue, il y a un volant à lancer, une colonne qui se tord, une crémaillère et
 * une assistance qui change avec la vitesse. Les roues obéissent donc en retard, et plus ou moins. Corriger ce que l'on voit sans compter ce retard, c'est
 * corriger trop, puis trop tard dans l'autre sens : un gauche-droite sans fin. Celle-ci mesure en roulant le retard et la portée du volant, prévoit où sera
 * la voiture quand ses roues auront obéi, et corrige d'autant plus doucement que le retard est long.
 */
export class Helm {
  /** Retard des roues (s), et braquage à fond de volant (rad), mesurés en roulant. */
  lag = FIRST.lag;
  reach = FIRST.reach;
  /** Dernière commande, de −1 (à gauche) à 1 (à droite). */
  sent = 0;
  /** Douceur ajoutée quand la voiture se met quand même à osciller : 1 d'habitude. */
  calm = 1;
  /** Part du virage demandé que la voiture prend vraiment : elle sous-vire plus ou moins. */
  private slip = 1;
  private trim = 0;
  /** L'angle lu est-il du même signe que la commande ? Vérifié en tournant, au cas où le jeu le compterait dans l'autre sens. */
  private sense = 0.3;
  private was: { phi: number; yaw: number } | null = null;
  private readonly guesses = [0, 0.45, 1.25].flatMap((curb) => [0.03, 0.07, 0.12, 0.19, 0.28, 0.4, 0.56, 0.8].map((lag) => ({ curb, lag, a: 0, b: 0, ff: 0, fp: 0, pp: 0, reach: FIRST.reach, miss: 0 })));
  private mean = 0;
  private side = 0;
  private since = 0;
  private wobble = 0;

  /**
   * @param s chemin déjà parcouru sur le trajet (m). @param dt temps depuis la dernière commande (s).
   * @returns commande du volant, de −1 (à gauche) à 1 (à droite).
   */
  turn(dt: number, hull: Hull, way: Way, s: number, aside: Aside = NONE): number {
    const phi = this.measure(dt, hull);
    const v = Math.max(hull.speed, 0);
    // où sera la voiture quand les roues auront obéi, si l'on ne change rien
    const ahead = clamp(0.85 * this.lag + dt + 0.04, 0.08, 0.8);
    const at = this.foresee(hull, phi, v, ahead);
    const q = spot(way, s + v * ahead, at.x, at.z);
    const [want, slope, more] = aside(q.s);
    const off = clamp(q.off - want, -3, 3);
    const skew = wrap(at.course - q.dir - Math.atan(slope));
    // rapidité de la correction (rad/s) : celle d'un conducteur tranquille, moins encore si la direction est lente
    const quick = clamp(0.42 / (this.lag + dt + 0.06), 0.55, 1.7) / this.calm;
    const pace = Math.max(v, 2.8);
    const bend = clamp(q.k + more - (quick / pace) ** 2 * off - ((1.9 * quick) / pace) * Math.sin(clamp(skew, -1.2, 1.2)), -0.2, 0.2);
    // écart qui reste toujours du même côté : pneu dégonflé, route bombée, volant mal centré
    if (v > 3 && Math.abs(q.k) < 0.02 && Math.abs(off) < 1) this.trim = clamp(this.trim - 0.008 * off * dt, -0.03, 0.03);
    const goal = clamp((Math.atan((hull.base * bend) / this.slip) + this.trim) / this.reach, -1, 1);
    // des mains, pas un moteur : vite en manœuvre, lentement à grande vitesse
    const hands = clamp(2.4 - 0.11 * v, 0.5, 2) * dt;
    this.sent += clamp(goal - this.sent, -hands, hands);
    this.watch(dt, v);
    return this.sent;
  }

  /** Reprend le volant là où il est. */
  take(hull: Hull): void {
    this.sent = hull.phi === null ? 0 : clamp(hull.phi / this.reach, -1, 1);
    for (const g of this.guesses) g.a = g.b = this.sent;
    this.was = null;
  }

  /** @returns braquage du moment (rad), lu ou, à défaut, déduit de la façon dont la voiture tourne. */
  private measure(dt: number, { phi, yaw, speed, base }: Hull): number {
    const { was } = this;
    const rate = was && dt > 0 ? wrap(yaw - was.yaw) / dt : 0;
    if (phi !== null && Math.abs(this.sent) > 0.08 && Math.abs(phi) > 0.015) this.sense = clamp(this.sense + Math.sign(this.sent * phi) * 2.5 * dt, -0.3, 0.3);
    const now = phi !== null ? (this.sense < 0 ? -phi : phi) : speed > 2.5 ? Math.atan((base * rate) / speed) : this.reach * this.sent;
    if (phi !== null && speed > 4 && Math.abs(now) > 0.03) this.slip = clamp(this.slip + (clamp(rate / speed / (Math.tan(now) / base), 0.5, 1.2) - this.slip) * dt * 0.5, 0.55, 1.15);
    if (was && dt > 0 && dt < 0.2) this.learn(dt, now, (now - was.phi) / dt, speed);
    this.was = { phi: now, yaw };
    return now;
  }

  /**
   * Retard et portée du volant. Des directions imaginaires, de la plus vive à la plus lente, avec ou sans assistance qui bride le volant quand on va vite,
   * reçoivent les mêmes commandes que la vraie ; celle dont les roues ressemblent le plus aux vraies dit le retard, et de combien il faut l'agrandir, la
   * portée.
   */
  private learn(dt: number, phi: number, rate: number, speed: number): void {
    // rien ne s'oublie en ligne droite, où il n'y a rien à apprendre
    const fade = Math.exp(-dt * Math.min(1, 14 * phi * phi + 2 * rate * rate) * 0.3);
    const fast = (speed / 10) ** 2;
    let [best, least] = [0, Infinity];
    this.guesses.forEach((g, n) => {
      const k = 1 - Math.exp((-2 * dt) / g.lag);
      g.a += (this.sent - g.a) * k;
      g.b += (g.a - g.b) * k;
      const f = g.b / (1 + g.curb * fast);
      g.ff = g.ff * fade + f * f * dt;
      g.fp = g.fp * fade + f * phi * dt;
      g.pp = g.pp * fade + phi * phi * dt;
      // tant que l'on n'a presque rien vu, la première idée compte
      const [trust, first] = [0.003, FIRST.reach];
      g.reach = clamp((g.fp + trust * first) / (g.ff + trust), 0.12, 1);
      g.miss = g.pp - 2 * g.reach * g.fp + g.reach ** 2 * g.ff + trust * (g.reach - first) ** 2 + 2e-5 * (Math.log(g.lag / FIRST.lag) ** 2 + g.curb);
      if (g.miss < least) (least = g.miss), (best = n);
    });
    const g = this.guesses[best];
    // entre deux directions imaginaires : au creux de la courbe qui passe par leurs écarts
    const [l, r] = [this.guesses[best - 1], this.guesses[best + 1]].map((q) => (q?.curb === g.curb ? q : undefined));
    const t = l && r ? clamp((l.miss - r.miss) / (2 * (l.miss + r.miss - 2 * g.miss) || 1), -0.5, 0.5) : 0;
    const lag = g.lag * (t > 0 ? (r!.lag / g.lag) ** t : t < 0 ? (l!.lag / g.lag) ** -t : 1);
    this.lag += (lag - this.lag) * Math.min(1, 2.5 * dt);
    this.reach += (g.reach / (1 + g.curb * fast) - this.reach) * Math.min(1, 4 * dt);
  }

  private foresee(h: Hull, phi: number, v: number, time: number): { x: number; z: number; course: number } {
    let { x, z, yaw } = h;
    let p = phi;
    // en virage, la voiture avance de biais : les roues arrière coupent, l'avant s'écarte
    const drift = (q: number): number => 0.5 * Math.tan(q) * clamp(1.25 - 0.08 * v, 0.2, 1);
    const lean = v > 1.2 ? wrap(h.course - yaw) - drift(phi) : 0;
    const n = Math.ceil(time / 0.05);
    const step = time / n;
    for (let i = 0; i < n; i++) {
      p += (this.reach * this.sent - p) * Math.min(1, step / this.lag);
      yaw += ((v * Math.tan(p) * this.slip) / h.base) * step;
      const c = yaw + lean + drift(p);
      x += Math.cos(c) * v * step;
      z += Math.sin(c) * v * step;
    }
    return { x, z, course: yaw + lean + drift(p) };
  }

  /** Le volant va-t-il et vient-il ? Alors la barre s'adoucit, et le reste un moment. */
  private watch(dt: number, v: number): void {
    this.since += dt;
    this.mean += (this.sent - this.mean) * Math.min(1, dt / 1.5);
    const d = this.sent - this.mean;
    if (Math.abs(d) > clamp(0.06 - 0.002 * v, 0.02, 0.05) && Math.sign(d) !== this.side) {
      if (this.side && this.since < 2.4) this.wobble++;
      this.side = Math.sign(d);
      this.since = 0;
    }
    this.wobble = Math.max(0, this.wobble - 0.3 * dt);
    if (this.wobble > 3.2) {
      this.wobble = 1;
      this.calm = Math.min(2.8, this.calm * 1.35);
    }
    this.calm += ((1 - this.calm) * dt) / 45;
  }
}

/** Point du trajet le plus proche d'un endroit, cherché autour de `s` ; écart positif vers la droite, direction et courbure à cet endroit. */
export function spot(w: Way, s: number, x: number, z: number, near = 5): { s: number; off: number; dir: number; k: number } {
  const last = w.n - 2;
  let [i, best] = [clamp(Math.round(s), 0, last), Infinity];
  for (let j = Math.max(0, Math.floor(s - near)), end = Math.min(w.n - 1, Math.ceil(s + near)); j <= end; j++) {
    const d = (w.x[j] - x) ** 2 + (w.z[j] - z) ** 2;
    if (d < best) (best = d), (i = j);
  }
  // le morceau de trajet où l'on est : avant ou après ce point
  const [p, q] = [Math.max(i - 1, 0), Math.min(i + 1, w.n - 1)];
  const after = (x - w.x[i]) * (w.x[q] - w.x[p]) + (z - w.z[i]) * (w.z[q] - w.z[p]) >= 0;
  const a = clamp(after ? i : i - 1, 0, last);
  const [dx, dz] = [w.x[a + 1] - w.x[a], w.z[a + 1] - w.z[a]];
  const d = Math.hypot(dx, dz) || 1;
  const f = clamp(((x - w.x[a]) * dx + (z - w.z[a]) * dz) / (d * d), 0, 1);
  // direction et courbure passent sans saut d'un point au suivant
  const from = heading(w, a);
  return { s: a + f, off: (dx * (z - w.z[a]) - dz * (x - w.x[a])) / d, dir: from + wrap(heading(w, a + 1) - from) * f, k: w.k[a] + (w.k[a + 1] - w.k[a]) * f };
}
const heading = (w: Way, i: number): number => {
  const [p, q] = [Math.max(i - 1, 0), Math.min(i + 1, w.n - 1)];
  return Math.atan2(w.z[q] - w.z[p], w.x[q] - w.x[p]);
};
