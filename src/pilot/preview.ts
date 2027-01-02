/*
 * Regarder loin pour tourner juste. Un bon conducteur ne corrige pas l'écart qu'il voit : il tourne le volant avant le virage, du temps qu'il faut à ses roues
 * pour obéir, et le redresse avant la sortie. Ce calcul fait pareil. Il déroule les trois secondes de route qui viennent, avec l'allure qu'aura la voiture,
 * et cherche la façon de bouger le volant qui la garde au plus près du milieu de sa voie sans la secouer. Il connaît le retard de la direction : plus elle
 * est lente, plus il s'y prend tôt.
 *
 * C'est une commande « linéaire quadratique à horizon glissant » : tout se ramène à une trentaine de petites multiplications, refaites soixante fois par
 * seconde, pour quelques microsecondes chacune.
 */

/** Durée d'un pas du calcul (s), et combien de pas : un peu plus de trois secondes de route. */
export const STEP = 0.1;
export const STEPS = 32;

/** La voiture par rapport à son trajet. Écarts, angles et courbures sont positifs vers la droite. */
export interface Stance {
  /** Écart de côté (m), et angle entre le capot et la route (rad). */
  off: number;
  skew: number;
  /** Courbure (1/m) que donnent les roues maintenant ; celle où la colonne les emmène ; celle que demande le volant. */
  bend: number;
  hand: number;
  sent: number;
}
/** Ce que l'on sait de la voiture. */
export interface Trait {
  /** Temps que mettent les roues à suivre le volant (s). */
  lag: number;
  /** La voiture avance de biais : de `drift` rad par unité de courbure, et de `lean` rad quoi qu'il arrive. */
  drift: number;
  lean: number;
  /** Courbure qu'elle prend toute seule, volant droit (1/m). */
  pull: number;
  /** Courbure à fond de volant (1/m). */
  reach: number;
  /** Douceur demandée : 1 d'habitude, plus si la voiture oscille. */
  calm: number;
}

const N = 5;
/** Ce qui compte : un écart d'un mètre vaut 1. Aller de travers d'un mètre par seconde vaut cela. */
const DRIFTING = 0.18;
/** Rapidité visée (rad/s) là où l'on va vite ; et ce que coûte un volant qui tourne de toute sa course en une seconde (m). */
const QUICK = 2;
const HANDS = 0.16;

export class Preview {
  /** Allure pendant chaque pas (m/s), et de combien la route y tourne (rad) : à remplir avant `solve`. */
  readonly v = new Float64Array(STEPS);
  readonly turn = new Float64Array(STEPS);
  private readonly p = new Float64Array(N * N);
  private readonly q = new Float64Array(N);
  private readonly m = new Float64Array(N * N);
  private readonly a = new Float64Array(N * N);
  private readonly t = new Float64Array(N * N);
  private readonly g = new Float64Array(N);

  /** @returns à quelle vitesse changer la courbure demandée par le volant (1/m par seconde). */
  solve(x: Stance, o: Trait): number {
    const { p, q, m, a, t, g } = this;
    const h = STEP;
    // les roues suivent la colonne, qui suit le volant : deux retards égaux, l'un derrière l'autre. Position au bout d'un pas, et moyenne pendant ce pas
    const tau = Math.max(o.lag, 0.02) / 2;
    const r = h / tau;
    const stay = Math.exp(-r);
    const pass = r * stay;
    const m1 = (1 - stay) / r;
    const m2 = m1 - stay;
    const m3 = 1 - m1 - m2;
    const hands = (HANDS / Math.max(o.reach, 0.02)) ** 2;
    const jerk = o.calm ** 4 / QUICK ** 6;
    // au bout de la route vue : y être au milieu, et droit
    const end = this.v[STEPS - 1];
    p.fill(0);
    q.fill(0);
    this.worth(p, q, 3, end, o);
    let rate = 0;
    for (let k = STEPS - 1; k >= 0; k--) {
      const v = this.v[k];
      const d = v * h;
      // ce que vaut la place atteinte au bout de ce pas
      this.worth(p, q, 1, v, o);
      // comment ce pas change l'écart, l'angle, les roues, la colonne et le volant
      const side = d * (d / 2 + o.drift);
      a[0] = 1;
      a[1] = d;
      a[2] = side * m1;
      a[3] = side * m2;
      a[4] = side * m3;
      a[6] = 1;
      a[7] = d * m1;
      a[8] = d * m2;
      a[9] = d * m3;
      a[12] = stay;
      a[13] = pass;
      a[14] = 1 - stay - pass;
      a[18] = stay;
      a[19] = 1 - stay;
      a[24] = 1;
      // la route tourne sous la voiture
      const road = o.pull * d - this.turn[k];
      const e = (d / 2) * road + d * o.lean;
      for (let i = 0; i < N; i++) {
        g[i] = q[i] + p[i * N] * e + p[i * N + 1] * road;
        for (let j = 0; j < N; j++) {
          let s = 0;
          for (let n = 0; n <= j; n++) s += p[i * N + n] * a[n * N + j];
          t[i * N + j] = s;
        }
      }
      for (let i = 0; i < N; i++) {
        let s = 0;
        for (let n = 0; n <= i; n++) s += a[n * N + i] * g[n];
        q[i] = s;
        for (let j = i; j < N; j++) {
          let c = 0;
          for (let n = 0; n <= i; n++) c += a[n * N + i] * t[n * N + j];
          m[i * N + j] = m[j * N + i] = c;
        }
      }
      // tourner le volant déplace la dernière ligne : le meilleur geste, et ce qu'il fait gagner
      const cost = jerk * v ** 4 + hands + h * h * m[24];
      const push = q[4];
      if (!k) rate = (-h / cost) * (m[20] * x.off + m[21] * x.skew + m[22] * x.bend + m[23] * x.hand + m[24] * x.sent + push);
      const gain = (h * h) / cost;
      for (let i = 0; i < N; i++) {
        q[i] -= gain * push * m[20 + i];
        for (let j = 0; j < N; j++) p[i * N + j] = m[i * N + j] - gain * m[20 + i] * m[20 + j];
      }
    }
    return rate;
  }

  /** Ajoute ce que coûtent un écart de côté et une marche de travers. */
  private worth(p: Float64Array, q: Float64Array, k: number, v: number, { drift, lean }: Trait): void {
    const w = k * DRIFTING * v * v;
    p[0] += k;
    p[6] += w;
    p[7] += w * drift;
    p[11] += w * drift;
    p[12] += w * drift * drift;
    q[1] += w * lean;
    q[2] += w * lean * drift;
  }
}
