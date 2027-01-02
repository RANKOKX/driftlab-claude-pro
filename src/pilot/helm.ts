import { clamp } from '../sim/math';
import { Preview, STEP, STEPS } from './preview';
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

/** Avant d'avoir mesuré : portée du volant (rad à la roue, volant à fond), et retard des roues (s) ; puis ce qu'il faut de volant en plus avec la vitesse. */
const FIRST = { reach: 0.55, lag: 0.28 };
const WIDE = 0.0007;
/** De combien la vitesse change la marche en biais, avant de l'avoir mesuré. */
const SLIDE = -0.004;
/** Fermeté des mains : de combien pousser en plus pour chaque degré qui manque aux roues. */
const GRIP = 2;
/** Allure qu'aura la voiture à cet endroit du trajet si elle y arrive à cette vitesse : de combien elle accélère (m/s²). */
export type Gait = (s: number, v: number) => number;
const STEADY: Gait = () => 0;

/**
 * La barre. La direction du jeu est une vraie direction : entre la main et la roue, il y a un volant à lancer, une colonne qui se tord, une crémaillère et
 * une assistance qui change avec la vitesse. Les roues obéissent donc en retard, et plus ou moins. Corriger ce que l'on voit sans compter ce retard, c'est
 * corriger trop, puis trop tard dans l'autre sens : un gauche-droite sans fin. Celle-ci mesure en roulant le retard et la portée du volant, et comment la
 * voiture tourne pour de bon ; puis elle regarde trois secondes de route devant elle pour s'y prendre à temps (voir `preview.ts`).
 */
export class Helm {
  /** Retard des roues (s), et braquage à fond de volant (rad), mesurés en roulant. */
  lag = FIRST.lag;
  reach = FIRST.reach;
  /** Dernière commande, de −1 (à gauche) à 1 (à droite). */
  sent = 0;
  /** Ce que la barre veut obtenir ; la commande y ajoute de quoi vaincre ce qui retient le volant. */
  private aim = 0;
  /** De quoi vaincre ce qui retient les roues (rad) : le frottement de la colonne, le poids de la voiture en virage. */
  private held = 0;
  private readonly model = { a: 0, b: 0 };
  /** Douceur ajoutée quand la voiture se met quand même à osciller : 1 d'habitude. */
  calm = 1;
  private readonly preview = new Preview();
  /** Où la colonne emmène les roues (rad) : entre la main et elles. */
  private column = 0;
  /** Comment elle tourne : braquage qu'il lui faut, à l'arrêt ou presque, pour un virage donné ; et ce qu'il en faut de plus avec la vitesse. */
  private turnsBy = 1;
  private runsWide = WIDE;
  /** Et de combien elle avance de biais en virage (rad par unité de courbure) : au pas, puis ce que la vitesse y change. */
  private cuts = NaN;
  private slides = SLIDE;
  private readonly seen = { aa: 0, ab: 0, bb: 0, ac: 0, bc: 0, ad: 0, bd: 0 };
  /** Courbure qu'elle prend toute seule (pneu dégonflé, route bombée, volant mal centré), et angle dont elle dérive. */
  private pull = 0;
  private lean = 0;
  /** L'angle lu est-il du même signe que la commande ? Vérifié en tournant, au cas où le jeu le compterait dans l'autre sens. */
  private sense = 0.3;
  private was: { phi: number; yaw: number } | null = null;
  private readonly guesses = [0, 0.45, 1.25].flatMap((curb) => [0.03, 0.07, 0.12, 0.19, 0.28, 0.4, 0.56, 0.8, 1.1].map((lag) => ({ curb, lag, a: 0, b: 0, ff: 0, fp: 0, pp: 0, reach: FIRST.reach, miss: 0 })));
  private mean = 0;
  private side = 0;
  private since = 0;
  private wobble = 0;

  /**
   * @param s chemin déjà parcouru sur le trajet (m). @param dt temps depuis la dernière commande (s). @param gait ce que fera son allure plus loin.
   * @returns commande du volant, de −1 (à gauche) à 1 (à droite).
   */
  turn(dt: number, hull: Hull, way: Way, s: number, aside: Aside = NONE, gait: Gait = STEADY): number {
    // une image où la voiture n'est nulle part (choc, remise en place) n'apprend rien
    if (!(dt > 0) || !Number.isFinite(hull.x + hull.z + hull.yaw + hull.speed + hull.course + (hull.phi ?? 0))) return this.sent;
    const phi = this.measure(dt, hull);
    const v = Math.max(hull.speed, 0);
    const { base } = hull;
    // part du virage demandé par les roues que la voiture prend vraiment : elle sous-vire plus ou moins
    const slip = this.slip(v);
    const bendOf = (a: number): number => (slip * Math.tan(a)) / base;
    const q = spot(way, s, hull.x, hull.z);
    const [want, slope] = aside(q.s);
    const from = q.dir + Math.atan(slope);
    // en virage, la voiture avance de biais : au pas, l'arrière coupe ; vite, c'est le nez qui rentre
    const drift = clamp((Number.isNaN(this.cuts) ? 0.5 * base : this.cuts) + this.slides * v * v, -5, 2.5);
    const bend = bendOf(phi);
    const lean = v > 1.2 ? clamp(wrap(hull.course - hull.yaw) - drift * bend, -0.15, 0.15) : 0;
    this.lean += (lean - this.lean) * Math.min(1, dt / 0.12);
    this.road(way, q.s, from, v, aside, gait);
    const most = Math.max(bendOf(this.reach), 0.02);
    const rate = this.preview.solve(
      { off: clamp(q.off - want, -2.5, 2.5), skew: clamp(wrap(hull.yaw - from), -0.9, 0.9), bend, hand: bendOf(this.column), sent: bendOf(this.reach * this.aim) },
      { lag: this.lag, drift, lean: this.lean, pull: this.pull, reach: most, calm: this.calm },
    );
    const goal = clamp(Math.atan(((bendOf(this.reach * this.aim) + rate * dt) * base) / slip) / this.reach, -1, 1);
    // des mains, pas un moteur : vite en manœuvre, lentement à grande vitesse
    const hands = clamp(3.4 - 0.12 * v, 0.7, 3) * dt;
    this.aim += clamp(goal - this.aim, -hands, hands);
    this.sent = clamp(this.aim + this.held / this.reach, -1, 1);
    this.watch(dt, v);
    return this.sent;
  }

  /** La route des trois prochaines secondes : à quelle allure, et de combien elle tourne à chaque pas. */
  private road(way: Way, s: number, from: number, speed: number, aside: Aside, gait: Gait): void {
    const { v, turn } = this.preview;
    let [now, was, at] = [speed, from, aside(s)];
    for (let k = 0; k < STEPS; k++) {
      const next = Math.max(0, now + clamp(gait(s, now), -8, 3) * STEP);
      v[k] = (now + next) / 2;
      now = next;
      // écarté vers l'intérieur d'un virage, on parcourt le même virage en moins de chemin
      const bend = way.k[clamp(Math.floor(s), 0, way.n - 1)];
      s += (v[k] * STEP * Math.cos(at[1])) / clamp(1 - bend * at[0], 0.5, 2);
      at = aside(s);
      const a = directionAt(way, s) + Math.atan(at[1]);
      turn[k] = wrap(a - was);
      was = a;
    }
  }

  /** Reprend le volant là où il est. */
  take(hull: Hull): void {
    this.sent = this.aim = hull.phi === null ? 0 : clamp(hull.phi / this.reach, -1, 1);
    this.column = this.model.a = this.model.b = this.reach * this.sent;
    this.held = 0;
    for (const g of this.guesses) g.a = g.b = this.sent;
    this.was = null;
  }

  private slip(v: number): number {
    return 1 / clamp(this.turnsBy + this.runsWide * v * v, 0.8, 2.2);
  }

  /** @returns braquage du moment (rad), lu ou, à défaut, déduit de la façon dont la voiture tourne. */
  private measure(dt: number, { phi, yaw, course, speed, base }: Hull): number {
    const { was } = this;
    const rate = was && dt > 0 ? wrap(yaw - was.yaw) / dt : 0;
    if (phi !== null && Math.abs(this.sent) > 0.08 && Math.abs(phi) > 0.015) this.sense = clamp(this.sense + Math.sign(this.sent * phi) * 2.5 * dt, -0.3, 0.3);
    const now = phi !== null ? (this.sense < 0 ? -phi : phi) : speed > 2.5 ? Math.atan((base * rate) / speed) : this.reach * this.sent;
    if (was && dt > 0 && dt < 0.2) {
      if (phi !== null && speed > 3) this.feel(dt, Math.tan(now) / base, rate / speed, wrap(course - yaw), speed, base);
      this.learn(dt, now, (now - was.phi) / dt, speed);
      this.follow(dt, now, was.phi, phi !== null);
    } else this.column = now;
    this.was = { phi: now, yaw };
    return now;
  }

  /**
   * Comment elle tourne, selon la vitesse : combien il lui faut de volant, et de combien elle avance de biais.
   * @param wheel courbure que dessinent ses roues. @param path celle qu'elle suit. @param skid angle entre son cap et là où elle va.
   */
  private feel(dt: number, wheel: number, path: number, skid: number, v: number, base: number): void {
    const q = this.seen;
    const vv = v * v;
    if (Math.abs(path) > 0.25 || Math.abs(path) * vv > 6) return;
    // ligne droite : ce qui reste est ce que la voiture fait toute seule
    if (Math.abs(path) < 0.003 && v > 5) this.pull = clamp(this.pull + (path - wheel * this.slip(v) - this.pull) * (dt / 2.5), -0.006, 0.006);
    const real = path - this.pull;
    const fade = Math.exp(-dt * Math.min(1, 40 * (real * v) ** 2) * 0.12);
    q.aa = q.aa * fade + real * real * dt;
    q.ab = q.ab * fade + real * real * vv * dt;
    q.bb = q.bb * fade + real * real * vv * vv * dt;
    q.ac = q.ac * fade + real * wheel * dt;
    q.bc = q.bc * fade + real * wheel * vv * dt;
    q.ad = q.ad * fade + real * skid * dt;
    q.bd = q.bd * fade + real * skid * vv * dt;
    // deux fois deux inconnues, et une première idée qui compte tant que l'on n'a presque rien vu
    const [w1, w2] = [0.012, 12];
    const [aa, bb] = [q.aa + w1, q.bb + w2];
    const det = aa * bb - q.ab * q.ab;
    if (det < 1e-9) return;
    const fit = (a: number, b: number): readonly [number, number] => [(a * bb - b * q.ab) / det, (b * aa - a * q.ab) / det];
    const [t, r] = fit(q.ac + w1, q.bc + w2 * WIDE);
    const [c, d] = fit(q.ad + w1 * 0.5 * base, q.bd + w2 * SLIDE);
    const k = Math.min(1, 2 * dt);
    if (Number.isNaN(this.cuts)) this.cuts = 0.5 * base;
    this.turnsBy += (clamp(t, 0.8, 1.5) - this.turnsBy) * k;
    this.runsWide += (clamp(r, -0.0004, 0.006) - this.runsWide) * k;
    this.cuts += (clamp(c, -0.5, 2.5) - this.cuts) * k;
    this.slides += (clamp(d, -0.02, 0.003) - this.slides) * k;
  }

  /** Où en est la colonne : ce que le modèle en dit, corrigé par la façon dont les roues bougent vraiment (volant lourd, pneus collés au sol, butée). */
  private follow(dt: number, phi: number, before: number, read: boolean): void {
    const r = (2 * dt) / Math.max(this.lag, 0.02);
    const stay = Math.exp(-r);
    const u = this.reach * this.aim;
    const guess = u + (before - u) * stay + (this.column - u) * r * stay;
    this.column = u + (this.column - u) * stay;
    if (!read) return;
    this.column += ((phi - guess) / Math.max(r * stay, 0.05)) * (1 - Math.exp(-dt / 0.09));
    // où les roues devraient être si rien ne les retenait : tant qu'elles n'y sont pas, on pousse plus fort
    const m = this.model;
    const a = m.a - u;
    m.b = u + (m.b - u) * stay + a * r * stay;
    m.a = u + a * stay;
    // en douceur : une direction très vive répond d'un appel au suivant, et pousser d'un coup la ferait vibrer
    this.held += (clamp(GRIP * (m.b - phi), -0.05, 0.05) - this.held) * (1 - Math.exp(-dt / 0.08));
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
      const r = (2 * dt) / g.lag;
      const stay = Math.exp(-r);
      const a = g.a - this.sent;
      g.b = this.sent + (g.b - this.sent) * stay + a * r * stay;
      g.a = this.sent + a * stay;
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
      this.calm = Math.min(2, this.calm * 1.25);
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
/** Direction du trajet (rad) à cet endroit, sans saut d'un mètre au suivant. */
function directionAt(w: Way, s: number): number {
  const a = clamp(Math.floor(s), 0, w.n - 2);
  const from = heading(w, a);
  return from + wrap(heading(w, a + 1) - from) * clamp(s - a, 0, 1);
}
const heading = (w: Way, i: number): number => {
  const [p, q] = [Math.max(i - 1, 0), Math.min(i + 1, w.n - 1)];
  return Math.atan2(w.z[q] - w.z[p], w.x[q] - w.x[p]);
};
