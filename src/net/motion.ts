import type { Snap } from './wire';

type V3 = [x: number, y: number, z: number];
type Q4 = [x: number, y: number, z: number, w: number];
/** Voiture d'un autre, telle qu'on la montre en ce moment. */
export interface Pose {
  p: V3;
  q: Q4;
  /** Vitesse et rotation montrées : pour les chocs, et pour les roues. */
  v: V3;
  w: V3;
  last: Snap;
  /** Depuis quand plus rien n'arrive (s). */
  silent: number;
}

const mul = (a: Q4, b: Q4): Q4 => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const unit = (q: Q4): Q4 => {
  const n = Math.hypot(...q) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
};
/** Rotation de cet angle autour de cet axe (vecteur tournant, en radians). */
const spun = ([x, y, z]: V3): Q4 => {
  const a = Math.hypot(x, y, z);
  if (a < 1e-7) return [x / 2, y / 2, z / 2, 1];
  const s = Math.sin(a / 2) / a;
  return [x * s, y * s, z * s, Math.cos(a / 2)];
};
/** Vecteur tournant d'une rotation, par le plus court chemin. */
const turnOf = (q: Q4): V3 => {
  const s = q[3] < 0 ? -1 : 1;
  const n = Math.hypot(q[0], q[1], q[2]);
  if (n < 1e-7) return [2 * s * q[0], 2 * s * q[1], 2 * s * q[2]];
  const k = (2 * Math.atan2(n, s * q[3]) * s) / n;
  return [q[0] * k, q[1] * k, q[2] * k];
};
const back = (q: Q4): Q4 => [-q[0], -q[1], -q[2], q[3]];

/** Temps (s) que met un écart à fondre, et durée au-delà de laquelle on ne devine plus la suite. */
const MELT = 0.1;
const GUESS = 0.35;
/** Écart (m) au-delà duquel la voiture est posée à sa place d'un coup. */
const FAR = 9;

/**
 * Mouvement d'une voiture conduite ailleurs. Ses messages arrivent irrégulièrement, et toujours un peu tard. Plutôt que de la montrer là où elle était,
 * on calcule où elle est maintenant : sa dernière place connue, prolongée par sa vitesse, son accélération et sa rotation, le temps qu'a mis le message. Le
 * message suivant corrige, et l'écart (quelques centimètres) fond en un dixième de seconde : ni retard, ni saccade.
 */
export class Motion {
  /** Temps que met un message pour venir (ms), mesuré par allers-retours. */
  delay = 25;
  private readonly list: Snap[] = [];
  /** Différence la plus faible vue entre l'heure d'arrivée et l'heure d'envoi (ms). */
  private base = Infinity;
  private heard = -Infinity;
  private gain: V3 = [0, 0, 0];
  private missP: V3 = [0, 0, 0];
  private missR: V3 = [0, 0, 0];
  private missAt = 0;

  /** Un message arrive. @param now heure d'ici (ms). */
  push(s: Snap, now: number): void {
    const last = this.list[this.list.length - 1] as Snap | undefined;
    const late = now - s.t - s.age;
    // l'heure de l'autre ordinateur : le message le plus rapide la donne au mieux ; elle dérive très lentement
    if (!Number.isFinite(this.base) || Math.abs(late - this.base) > 4000) (this.base = late), (this.list.length = 0);
    else this.base = Math.min(late, this.base + 0.02);
    this.heard = now;
    if (last && s.t <= last.t) return; // arrivé après un plus récent : trop tard
    const before = this.list.length && last!.jump === s.jump ? this.at(now) : null;
    if (last && last.jump !== s.jump) this.list.length = 0;
    const dt = last ? (s.t - last.t) / 1000 : 0;
    if (before && dt > 0.002 && dt < 0.25) {
      // accélération, lissée : ce qui distingue un freinage d'une vitesse tenue
      const k = Math.min(1, dt / 0.06);
      this.gain = this.gain.map((g, i) => {
        const a = (s.v[i] - last!.v[i]) / dt;
        return g + (Math.max(-14, Math.min(14, a)) - g) * k;
      }) as V3;
    } else this.gain = [0, 0, 0];
    this.list.push(s);
    if (this.list.length > 12) this.list.shift();
    const after = this.raw(now);
    this.missP = [0, 0, 0];
    this.missR = [0, 0, 0];
    this.missAt = now;
    if (!before) return;
    const gap = before.p.map((p, i) => p - after.p[i]) as V3;
    if (Math.hypot(...gap) > FAR) return;
    this.missP = gap;
    this.missR = turnOf(unit(mul(before.q, back(after.q))));
  }

  /** Où est la voiture en ce moment. @returns `null` tant que rien n'est arrivé. */
  at(now: number): Pose | null {
    if (!this.list.length) return null;
    const r = this.raw(now);
    const k = Math.exp(-(now - this.missAt) / 1000 / MELT);
    const p = r.p.map((q, i) => q + this.missP[i] * k) as V3;
    const q = unit(mul(spun(this.missR.map((a) => a * k) as V3), r.q));
    return { ...r, p, q, silent: (now - this.heard) / 1000 };
  }

  /** Même chose, sans fondre les écarts. */
  private raw(now: number): Pose {
    const last = this.list[this.list.length - 1];
    // l'heure qu'il est chez l'autre
    const t = now - this.base + Math.min(this.delay, 150);
    let d = (t - last.t) / 1000;
    if (d < 0 && this.list.length > 1) {
      // un message en avance sur son heure : on est entre deux places connues
      let i = this.list.length - 1;
      while (i > 1 && this.list[i - 1].t > t) i--;
      const [a, b] = [this.list[i - 1], this.list[i]];
      const k = Math.max(0, Math.min(1, (t - a.t) / Math.max(b.t - a.t, 1e-3)));
      const turn = turnOf(unit(mul(b.q, back(a.q))));
      const mix = (u: V3, w: V3): V3 => u.map((x, n) => x + (w[n] - x) * k) as V3;
      return { p: mix([a.x, a.y, a.z], [b.x, b.y, b.z]), q: unit(mul(spun(turn.map((x) => x * k) as V3), a.q)), v: mix(a.v, b.v), w: mix(a.w, b.w), last, silent: 0 };
    }
    // au-delà, elle ralentit d'elle-même plutôt que de filer tout droit
    d = Math.max(0, d);
    const s = d < GUESS ? d : GUESS + 0.25 * (1 - Math.exp(-(d - GUESS) / 0.25));
    const fade = d < GUESS ? 1 : Math.exp(-(d - GUESS) / 0.25);
    const g = Math.min(s, 0.2);
    const turn = last.w.map((w) => w * s) as V3;
    // en virage, la vitesse tourne avec la voiture
    const half = spun([0, turn[1] / 2, 0]);
    const v: V3 = [last.v[0] + this.gain[0] * g, last.v[1], last.v[2] + this.gain[2] * g];
    const mean: V3 = [last.v[0] + (this.gain[0] * g) / 2, last.v[1], last.v[2] + (this.gain[2] * g) / 2];
    const swing = (u: V3, r: Q4): V3 => {
      const o = mul(mul(r, [u[0], u[1], u[2], 0]), back(r));
      return [o[0], o[1], o[2]];
    };
    // l'accélération mesurée contient déjà le virage : on n'en garde que ce qui va dans le sens de la marche
    const speed = Math.hypot(last.v[0], last.v[2]);
    const curve = speed > 2 && Math.abs(last.w[1]) > 0.02;
    const along = curve ? (this.gain[0] * last.v[0] + this.gain[2] * last.v[2]) / speed : 0;
    const path = curve ? swing([last.v[0] * (1 + (along * g) / 2 / speed), last.v[1], last.v[2] * (1 + (along * g) / 2 / speed)], half) : mean;
    return { p: [last.x + path[0] * s, last.y + path[1] * s, last.z + path[2] * s], q: unit(mul(spun(turn), last.q)), v: v.map((x) => x * fade) as V3, w: last.w.map((x) => x * fade) as V3, last, silent: 0 };
  }
}
