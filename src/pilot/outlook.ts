import { clamp } from '../sim/math';
import type { Color } from './driver';
import type { Aside } from './helm';
import type { Crossing, Way } from './route';
import type { Lane, Link, Network } from './survey';
import { speedOf, type Thing } from './tracks';

/** Pas de la prévision (s), et combien de pas : six secondes. */
const STEP = 0.25;
const AHEAD = 24;
/** Accélérations essayées, de la plus franche à l'arrêt d'urgence (m/s²). */
const TRIES: readonly number[] = [2.2, 1.4, 0.7, 0, -0.6, -1.2, -1.9, -2.7, -3.6, -4.8, -6.2, -7.8, -9.5];

/** Ma voiture, telle que la prévision la compte. */
export interface Me {
  s: number;
  speed: number;
  nose: number;
  tail: number;
  half: number;
  /** Écart voulu le long du trajet, et de combien la voiture en est loin maintenant (m, positif vers la droite). */
  aside: Aside;
  miss: number;
  /** À force d'attendre, il se contente de moins de place : 0 d'habitude, 1 au plus. */
  bold: number;
}
/** Où quelqu'un sera, à un instant donné. */
interface Spot {
  k: number;
  x: number;
  z: number;
  hx: number;
  hz: number;
}
interface Guess {
  t: Thing;
  spots: Spot[];
  /** Il en a le droit, ou il est déjà lancé. Sinon, c'est qu'il ne respecterait pas ma priorité : je ne freine que si cela devient sérieux. */
  sure: boolean;
}
/** Morceau de mon trajet occupé par quelqu'un à un instant donné. */
interface Claim {
  a: number;
  b: number;
  /** Va-t-il dans mon sens (1), en travers (0), ou vers moi (−1) ? */
  same: number;
  sure: boolean;
  t: Thing;
}

/**
 * Prévision. Le radar dit où est chacun et comment il bouge ; ici, on prolonge : où sera-t-il dans une, deux, six secondes ? D'abord sur sa lancée, en
 * comptant qu'il tourne ou qu'il freine ; ensuite le long de sa voie, feux compris, et par toutes les sorties du carrefour où il arrive. On en tire
 * l'allure la plus vive qui ne fait toucher personne.
 */
export class Outlook {
  /** Celui pour qui l'on ralentit en ce moment, et celui qui roule devant sur le trajet. */
  fear: Thing | null = null;
  lead: { t: Thing; at: number; speed: number } | null = null;
  private guesses: Guess[] = [];
  private claims: Claim[][] = Array.from({ length: AHEAD + 1 }, () => []);
  private readonly lanes = new WeakMap<Thing, Lane>();
  private readonly behind = new Set<Thing>();
  /** Milieu du passage de ma voiture, mètre par mètre à partir de `from`. */
  private from = 0;
  private cx: number[] = [];
  private cz: number[] = [];
  private ux: number[] = [];
  private uz: number[] = [];

  constructor(private readonly way: Way, private readonly net: Network | null, private readonly color: (n: number) => Color | null) {}

  /** Regarde qui est là et où chacun va. À rappeler une dizaine de fois par seconde. */
  foresee(me: Me, things: readonly Thing[]): void {
    const { way: w } = this;
    const i = clamp(Math.round(me.s), 0, w.n - 1);
    const [x, y, z] = [w.x[i], w.y[i], w.z[i]];
    const run = me.speed * STEP * AHEAD + 12;
    this.guesses = [];
    for (const t of things) {
      const u = speedOf(t);
      // ce qui est posé là n'est pas à prévoir, mais à contourner (voir `detour.ts`)
      if (u < 0.3 && !t.moved) continue;
      const [dx, dz] = [t.x - x, t.z - z];
      if (Math.hypot(dx, dz) > Math.min(run, 110) + u * 5 + 8 || Math.abs(t.y - y) > 7) continue;
      // derrière moi, dans ma voie et dans mon sens : c'est à lui de garder ses distances
      const [ux, uz] = [w.x[Math.min(i + 1, w.n - 1)] - w.x[Math.max(i - 1, 0)], w.z[Math.min(i + 1, w.n - 1)] - w.z[Math.max(i - 1, 0)]];
      const d = Math.hypot(ux, uz) || 1;
      if ((dx * ux + dz * uz) / d < -0.4 * me.tail && Math.abs(ux * dz - uz * dx) / d < 2.3 && t.hx * ux + t.hz * uz > 0.5 * d) continue;
      this.guess(t, u);
    }
    this.project(me, me.aside);
  }

  // ---------------------------------------------------------------- où ira chacun

  private guess(t: Thing, u: number): void {
    if (u < 0.3) {
      this.guesses.push({ t, sure: true, spots: Array.from({ length: AHEAD + 1 }, (_, k) => ({ k, x: t.x, z: t.z, hx: t.hx, hz: t.hz })) });
      return;
    }
    const wheels = t.kind !== 'passant';
    const on = wheels ? this.lane(t) : null;
    // sur sa lancée : ce qu'il fait en ce moment, prolongé. Quand sa voie dit la suite, on ne le croit qu'un instant
    const short = on ? 5 : wheels ? 14 : 16;
    const spots: Spot[] = [];
    let [x, z, a, v] = [t.x, t.z, Math.atan2(t.vz, t.vx), u];
    const lean = Math.atan2(t.hz, t.hx) - a;
    for (let k = 0; k <= short; k++) {
      spots.push({ k, x, z, hx: wheels ? Math.cos(a + lean) : t.hx, hz: wheels ? Math.sin(a + lean) : t.hz });
      const s = k * STEP;
      v = Math.max(0, v + clamp(t.gain, -6, 1.5) * Math.exp(-s) * STEP);
      a += wheels ? t.turn * Math.exp(-s / 2.5) * STEP : 0;
      x += Math.cos(a) * v * STEP;
      z += Math.sin(a) * v * STEP;
    }
    this.guesses.push({ t, sure: true, spots });
    if (on) this.follow(t, u, on.lane, on.at, on.link);
  }

  /** Voie, ou passage de carrefour, sur lequel il roule. */
  private lane(t: Thing): { lane: Lane; at: number; link: Link | null } | null {
    const { net } = this;
    if (!net) return null;
    let [best, cost] = [null as { lane: Lane; at: number; link: Link | null } | null, 1.9];
    for (const q of net.around(t.x, t.y, t.z, 1.7, 3)) {
      const [ux, uz] = q.lane.dir(q.t);
      const same = ux * t.hx + uz * t.hz;
      if (same < 0.9 || q.d + 6 * (1 - same) > cost) continue;
      (cost = q.d + 6 * (1 - same)), (best = { lane: q.lane, at: q.t, link: null });
    }
    if (best) {
      this.lanes.set(t, best.lane);
      return best;
    }
    // sorti de sa voie : il traverse le carrefour par l'un des passages qui en partent
    const was = this.lanes.get(t);
    for (const link of was?.exits ?? []) {
      let run = 0;
      for (let i = 0; i + 1 < link.curve.length; i++) {
        const [p, q] = [link.curve[i], link.curve[i + 1]];
        const [dx, dz] = [q[0] - p[0], q[2] - p[2]];
        const len = Math.hypot(dx, dz) || 1e-6;
        const k = clamp(((t.x - p[0]) * dx + (t.z - p[2]) * dz) / (len * len), 0, 1);
        const d = Math.hypot(p[0] + dx * k - t.x, p[2] + dz * k - t.z) + 6 * (1 - (dx * t.hx + dz * t.hz) / len);
        if (d < cost) (cost = d), (best = { lane: was!, at: run + k * len, link });
        run += len;
      }
    }
    return best;
  }

  /** Le long de sa voie, puis par chaque sortie possible. */
  private follow(t: Thing, u: number, lane: Lane, at: number, link: Link | null): void {
    const most = u * STEP * AHEAD + 6;
    const go = (path: readonly (readonly [number, number, number])[], start: number, slow: number, stop: number, sure: boolean): void => {
      // place du départ par rapport à la ligne : il y revient en une quinzaine de mètres
      const spots: Spot[] = [];
      let [seg, done, s, v, off] = [0, 0, start, u, NaN];
      for (let k = 0; k <= AHEAD; k++) {
        let len = 0;
        for (;;) {
          const [p, q] = [path[seg], path[seg + 1]];
          len = Math.hypot(q[0] - p[0], q[2] - p[2]);
          if (s <= done + len || seg + 2 >= path.length) break;
          done += len;
          seg++;
        }
        if (s > done + len + 2) break;
        const [p, q] = [path[seg], path[seg + 1]];
        const f = (s - done) / Math.max(len, 1e-6);
        const [dx, dz] = [(q[0] - p[0]) / Math.max(len, 1e-6), (q[2] - p[2]) / Math.max(len, 1e-6)];
        const [px, pz] = [p[0] + (q[0] - p[0]) * f, p[2] + (q[2] - p[2]) * f];
        if (Number.isNaN(off)) off = dx * (t.z - pz) - dz * (t.x - px);
        const e = off * Math.exp(-(s - start) / 15);
        // les cinq premiers pas sont ceux de sa lancée, déjà comptés
        if (k > 4) spots.push({ k, x: px - dz * e, z: pz + dx * e, hx: dx, hz: dz });
        const need = stop < Infinity ? (v * v) / (2 * Math.max(stop - t.l - s, 0.3)) : 0;
        const pull = Math.max(clamp(t.gain, -5, 1.2) * Math.exp(-k * STEP), v > slow ? -2 : -9);
        v = Math.max(0, v + (need > 1.2 ? -need : v > slow ? Math.min(pull, -1.2) : pull) * STEP);
        s += v * STEP;
      }
      if (spots.length) this.guesses.push({ t, sure, spots });
    };
    if (link) {
      go([...link.curve, ...tail(link.to, link.into, most)], at, 9, Infinity, true);
      return;
    }
    const exits = lane.exits.filter((l) => l.out > at - 1 && l.out - at < most);
    const own = tail(lane, at, most);
    if (lane.len - at > most || !lane.exits.some((l) => l.out > lane.len - 9)) go(own, 0, Infinity, Infinity, true);
    // feu rouge : il s'arrêtera, s'il le peut encore
    const line = lane.len - lane.rule.stop - at;
    const c = lane.light >= 0 ? this.color(lane.light) : null;
    const held = (c === 'rouge' || (c === 'orange' && (u * u) / (2 * Math.max(line, 0.3)) < 3.5)) && line > -1 && (u * u) / (2 * Math.max(line, 0.3)) < 7.5;
    for (const l of exits.slice(0, 5)) {
      const before: P[] = own.slice(0, 1);
      let run = 0;
      for (let i = 1; i < own.length; i++) {
        const len = Math.hypot(own[i][0] - own[i - 1][0], own[i][2] - own[i - 1][2]);
        if (run + len > l.out - at) break;
        run += len;
        before.push(own[i]);
      }
      const sharp = Math.abs(l.turn) > 0.5;
      // bien trop vite pour tourner là : il ira tout droit
      if (sharp && (u * u - 75) / (2 * Math.max(l.out - at, 0.5)) > 4) continue;
      go([...before, ...l.curve, ...tail(l.to, l.into, most)], 0, sharp ? 8 : Infinity, held && !l.merge ? line : Infinity, false);
    }
  }

  // ---------------------------------------------------------------- ce que cela prend de mon trajet

  /** Morceaux de mon passage que chacun occupera. @param aside passage essayé. */
  private project(me: Me, aside: Aside): void {
    const { way: w } = this;
    this.claims.forEach((c) => (c.length = 0));
    this.lead = null;
    const first = Math.max(0, Math.floor(me.s - me.tail - 4));
    const last = Math.min(w.n - 1, Math.ceil(me.s + clamp(me.speed * STEP * AHEAD, 14, 100) + me.nose + 8));
    this.from = first;
    const [cx, cz, ux, uz] = [this.cx, this.cz, this.ux, this.uz];
    cx.length = cz.length = ux.length = uz.length = last - first + 1;
    const fade = Math.max(4, 1.3 * me.speed);
    for (let i = first; i <= last; i++) {
      const [p, q] = [Math.max(i - 1, 0), Math.min(i + 1, w.n - 1)];
      const [dx, dz] = [w.x[q] - w.x[p], w.z[q] - w.z[p]];
      const d = Math.hypot(dx, dz) || 1;
      // là où la voiture sera vraiment : son écart du moment se résorbe en roulant
      const e = aside(i)[0] + clamp(me.miss, -3, 3) * Math.exp(-Math.max(0, i - me.s) / fade);
      const n = i - first;
      (ux[n] = dx / d), (uz[n] = dz / d), (cx[n] = w.x[i] - uz[n] * e), (cz[n] = w.z[i] + ux[n] * e);
    }
    const inside = (n: number, c: Spot, l: number, wide: number, reach: number): boolean => {
      // ma voiture, vue comme un trait en travers du trajet, touche-t-elle sa boîte ?
      const [dx, dz] = [cx[n] - c.x, cz[n] - c.z];
      const [al, ac] = [dx * c.hx + dz * c.hz, dz * c.hx - dx * c.hz];
      const [nl, nc] = [-uz[n] * c.hx + ux[n] * c.hz, ux[n] * c.hx + uz[n] * c.hz];
      let [lo, hi] = [-reach, reach];
      for (const [p, v, m] of [[al, nl, l], [ac, nc, wide]] as const) {
        if (Math.abs(v) < 1e-4) {
          if (Math.abs(p) > m) return false;
          continue;
        }
        const [a, b] = [(-m - p) / v, (m - p) / v];
        (lo = Math.max(lo, Math.min(a, b))), (hi = Math.min(hi, Math.max(a, b)));
      }
      return lo <= hi;
    };
    for (const g of this.guesses) {
      const { t } = g;
      const person = t.kind === 'passant';
      const still = g.spots.length > 1 && g.spots[0].x === g.spots[1].x && g.spots[0].z === g.spots[1].z;
      let kept: Claim | null = null;
      let near = -1;
      for (const c of g.spots) {
        if (still && c.k) {
          if (kept) this.claims[c.k].push(kept);
          continue;
        }
        const room = (person ? 0.7 : 0.22 + 0.06 * Math.min(c.k, 6)) * (1 - 0.5 * me.bold);
        const reach = me.half + room;
        const far = (t.l + reach + 1.5) ** 2;
        // endroit du trajet le plus proche de lui
        let best = far + 1;
        const [lo, hi] = near < 0 ? [0, last - first] : [Math.max(0, near - 14), Math.min(last - first, near + 14)];
        for (let n = lo; n <= hi; n += 2) {
          const d = (cx[n] - c.x) ** 2 + (cz[n] - c.z) ** 2;
          if (d < best) (best = d), (near = n);
        }
        if (best > far) {
          if (best > far + 9) near = -1;
          continue;
        }
        // sur le pont, ou dessous : ce n'est pas ma route
        if (Math.abs(t.y - w.y[first + near]) > 2.6) continue;
        let [a, b] = [Infinity, -Infinity];
        const span = Math.ceil(t.l + 2.5);
        for (let n = Math.max(0, near - span), end = Math.min(last - first, near + span); n <= end; n++) if (inside(n, c, t.l, t.w, reach)) (a = Math.min(a, n)), (b = Math.max(b, n));
        if (b < a) continue;
        const same = ux[near] * c.hx + uz[near] * c.hz;
        const claim: Claim = { a: first + a - 0.5, b: first + b + 0.5, same: person ? 0 : same, sure: g.sure, t };
        if (!c.k) {
          // derrière moi, dans mon sens : c'est à lui de garder ses distances
          const mid = first + near;
          if (mid < me.s && (same > 0.5 || claim.b < me.s - me.tail + 0.5)) break;
          const gap = claim.a - me.s - me.nose;
          if (gap > -1.5 && claim.b > me.s + me.nose && (!this.lead || claim.a < this.lead.at) && (same > 0.5 || speedOf(t) < 0.3)) this.lead = { t, at: claim.a, speed: Math.max(0, t.vx * ux[near] + t.vz * uz[near]) };
        }
        if (!g.sure) claim.sure = !this.mine(claim);
        kept = claim;
        this.claims[c.k].push(claim);
        // passer juste devant quelqu'un demande du temps ; juste derrière, moins
        if (!still && Math.abs(same) < 0.8) {
          const early = Math.round((person ? 4 : 3) * (1 - 0.6 * me.bold));
          for (let k = Math.max(1, c.k - early); k < c.k; k++) this.claims[k].push(claim);
          if (c.k < AHEAD) this.claims[c.k + 1].push(claim);
        }
      }
    }
  }
  /** Est-ce à un carrefour où c'est à moi de passer ? */
  private mine(c: Claim): boolean {
    const q = this.way.crossings.find((o: Crossing) => c.b > o.enter - 3 && c.a < o.leave + 3);
    if (!q || q.left) return false;
    return q.duty === 'libre' || (q.duty === 'feu' && this.color(q.light) !== 'rouge');
  }

  // ---------------------------------------------------------------- l'allure

  /**
   * Plus vive accélération avec laquelle personne n'est touché (m/s²). @param plan ce que le conducteur ferait de toute façon à cet endroit et à cette
   * vitesse : virages, feux, limites.
   */
  ease(me: Me, plan: (s: number, v: number) => number): number {
    this.fear = null;
    const calm = this.search(me, plan, 0);
    // ceux qui devraient me laisser passer : je m'en méfie dès qu'il faudrait freiner pour de bon ; au pas, quand ils sont presque là
    const wary = this.search(me, plan, me.speed < 4 ? 5 : AHEAD);
    const a = wary.a < -1.7 || me.speed < 4 ? wary : calm;
    if (a.a < 1.5) this.fear = a.t;
    return a.a;
  }
  /** Peut-on s'engager maintenant, sans couper la route à ceux qui ont le droit de passer ? */
  clear(me: Me, plan: (s: number, v: number) => number): boolean {
    return !this.run(me, plan, TRIES[0], 5, true);
  }
  /** @param doubt jusqu'à quel pas compter ceux qui devraient me laisser passer. */
  private search(me: Me, plan: (s: number, v: number) => number, doubt: number): { a: number; t: Thing | null } {
    let late = { k: -1, a: 0, t: null as Thing | null };
    let who: Thing | null = null;
    let last = -1;
    for (const [n, a] of TRIES.entries()) {
      const hit = this.run(me, plan, a, doubt);
      if (!hit) {
        if (!n) return { a: Infinity, t: null };
        // entre ce qui touche et ce qui passe, on affine
        let [lo, hi] = [a, TRIES[n - 1]];
        for (let i = 0; i < 3; i++) {
          const m = (lo + hi) / 2;
          const q = this.run(me, plan, m, doubt);
          if (q) (hi = m), (who = q.t);
          else lo = m;
        }
        return { a: lo, t: who };
      }
      who = hit.t;
      last = hit.k;
      if (hit.k > late.k) late = { k: hit.k, a, t: hit.t };
    }
    // rien ne convient : on freine à fond, sauf si avancer éloigne nettement le choc (quelqu'un arrive sur le côté)
    return late.k > last + 2 ? { a: late.a, t: late.t } : { a: TRIES[TRIES.length - 1], t: who };
  }
  /** @returns premier moment où l'on toucherait quelqu'un avec cette accélération au plus ; `null` si tout va bien. */
  private run(me: Me, plan: (s: number, v: number) => number, most: number, doubt: number, across = false): { k: number; t: Thing } | null {
    let [s, v] = [me.s, me.speed];
    const slack = 1 - 0.55 * me.bold;
    const behind = this.behind;
    behind.clear();
    for (let k = 0; k <= AHEAD; k++) {
      const [front, rear] = [s + me.nose, s - me.tail];
      const lead = (0.75 + 0.13 * v) * slack;
      for (const c of this.claims[k]) {
        if ((!c.sure && k > doubt) || (across && (c.same > 0.7 || speedOf(c.t) < 0.3))) continue;
        if (c.same > 0.7) {
          // il me suit : s'il me rattrape dans ce calcul, c'est qu'il aura freiné
          if (c.b < rear + 1) behind.add(c.t);
          // déjà à ma hauteur, dans le même sens : freiner n'y changerait rien
          if (c.a < front - 2 || c.a > front + lead || behind.has(c.t)) continue;
        } else if (c.a > front + lead || c.b < rear - 0.3) continue;
        return { k, t: c.t };
      }
      const a = Math.min(most, plan(s, v));
      const next = Math.max(0, v + a * STEP);
      s += 0.5 * (v + next) * STEP;
      v = next;
    }
    return null;
  }

  /** Un autre passage, un peu plus à gauche ou à droite, éviterait-il le choc en freinant ? @returns le freinage qu'il y faudrait ; `null` s'il ne sauve rien. */
  dodge(me: Me, plan: (s: number, v: number) => number, aside: Aside): number | null {
    this.project(me, aside);
    const q = this.search(me, plan, AHEAD);
    return q.a > -6.5 ? q.a : null;
  }
  /** Revient au passage prévu, après en avoir essayé d'autres. */
  again(me: Me): void {
    this.project(me, me.aside);
  }
}

type P = readonly [number, number, number];
/** Suite d'une voie à partir d'un endroit, sur tant de mètres. */
function tail(lane: Lane, at: number, run: number): P[] {
  const out: P[] = [lane.point(at)];
  for (let i = 0; i < lane.p.length; i++) {
    if (lane.at[i] <= at + 0.2) continue;
    out.push(lane.p[i]);
    if (lane.at[i] > at + run) break;
  }
  if (out.length < 2) {
    const [p, u] = [out[0], lane.dir(at)];
    out.push([p[0] + 4 * u[0], p[1], p[2] + 4 * u[1]]);
  }
  return out;
}
