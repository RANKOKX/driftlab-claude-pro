import { clamp } from '../sim/math';
import { bow, type Lane, type Link, type Network, type P3 } from './survey';

/** Une étape : on entre sur une voie, on en sort sur la même ou sur une voisine, puis on prend le passage vers la suivante. */
export interface Leg {
  lane: Lane;
  from: number;
  exit: Lane;
  until: number;
  /** `null` : l'étape finit là, à l'arrivée ou pour faire demi-tour. */
  link: Link | null;
}
export interface Spot {
  lane: Lane;
  t: number;
}
/** Endroit d'où partir, ou auquel arriver, et ce qu'il coûte de le choisir (s). */
export interface Choice extends Spot {
  extra: number;
  /** Au départ : la voiture est à contresens, elle doit d'abord faire demi-tour sur place. */
  about?: boolean;
  /** Au départ : distance (m) qu'il lui faut pour rejoindre le milieu de la voie. */
  run?: number;
}

/** Pourquoi s'arrêter, ou céder, avant un carrefour. */
export type Duty = 'feu' | 'stop' | 'cede' | 'droite' | 'libre';
export interface Crossing {
  /** Ligne d'arrêt, entrée et sortie du carrefour, le long du trajet (m). */
  line: number;
  enter: number;
  leave: number;
  duty: Duty;
  light: number;
  /** On coupe la voie d'en face. */
  left: boolean;
  turn: number;
}
export interface Sign {
  from: number;
  to: number;
  right: boolean;
}

/** Trajet point par point, un par mètre : où passer, à quelle vitesse au plus, et ce que les règles demandent en chemin. */
export interface Way {
  n: number;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** Courbure (1/m), positive vers la droite. */
  k: Float64Array;
  /** Vitesse permise à cet endroit, et vitesse à tenir en comptant les virages à venir (m/s). */
  limit: Float64Array;
  v: Float64Array;
  crossings: Crossing[];
  signs: Sign[];
  /** Changements de voie. */
  shifts: Sign[];
  /** Place autour du milieu de la voie (m) : jusqu'au bord gauche sans quitter son côté, au bord droit, et au bord gauche en empruntant la voie d'en face. */
  left: Float32Array;
  right: Float32Array;
  over: Float32Array;
}

const MERGE_ROOM: Readonly<Record<number, number>> = { 4: 75, 10: 60 };
/** Longueur d'un changement de voie. */
const shiftRoom = (l: Lane): number => MERGE_ROOM[l.kind] ?? 26;

const same = (a: Lane, t: number, b: Lane): number => (a === b ? t : (t * b.len) / a.len);

function cost(l: Link): number {
  const v = Math.min(l.from.rule.kmh, l.to.rule.kmh) / 3.6;
  const sharp = Math.abs(l.turn) > 0.5;
  return l.len / (sharp ? 6 : v) + (sharp ? (l.turn < 0 ? 5 : 2.5) : 0) + (l.from.light >= 0 ? 6 : 0) + (l.rough ? 25 : 0);
}
/** Ce que coûte un demi-tour (s) : bien plus que les vingt secondes qu'il prend, car faire le tour du pâté de maisons est plus naturel. */
export const ABOUT = 65;

/**
 * Chemin le plus court en temps. Il peut passer par un demi-tour, là où la rue le permet : sans cela, une voiture tournée du mauvais côté ne trouverait
 * parfois aucune route. @param starts départs possibles. @param goals arrivées possibles. @param closed voies barrées, à éviter autant que possible.
 * @returns `null` si aucune route n'y mène.
 */
export function findRoute(net: Network, starts: readonly Choice[], goals: readonly Choice[], closed: ReadonlySet<Lane> = new Set()): { legs: Leg[]; start: Choice; goal: Spot; seconds: number; turns: number } | null {
  interface Node {
    at: number;
    spot: Spot;
    via: Node | null;
    /** Comment on a quitté l'étape précédente : par quelle voie, où, et par quel passage ; sans passage, c'est un demi-tour. */
    exit: Lane | null;
    until: number;
    link: Link | null;
    start: Choice;
  }
  const best = new Float64Array(net.links.length).fill(Infinity);
  /** Demi-tours déjà trouvés : pour chaque voie où l'on en ressort, le moins cher pour chaque endroit essayé. */
  const faced = new Map<string, number>();
  const heap: Node[] = [];
  const push = (n: Node): void => {
    let i = heap.push(n) - 1;
    while (i && heap[(i - 1) >> 1].at > n.at) (heap[i] = heap[(i - 1) >> 1]), (i = (i - 1) >> 1);
    heap[i] = n;
  };
  const pop = (): Node => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1].at < heap[c].at) c++;
        if (heap[c].at >= last.at) break;
        (heap[i] = heap[c]), (i = c);
      }
      heap[i] = last;
    }
    return top;
  };
  const by = new Map<Lane, Choice[]>();
  /** Endroits d'une voie d'où un demi-tour tombe juste avant une arrivée. */
  const aims = new Map<Lane, number[]>();
  for (const g of goals) {
    by.set(g.lane, [...(by.get(g.lane) ?? []), g]);
    const o = net.facing(g.lane, clamp(g.t - 16, 2, g.lane.len));
    if (o) aims.set(o.lane, [...(aims.get(o.lane) ?? []), o.t]);
  }
  let end: { node: Node; goal: Choice; at: number } | null = null;
  for (const s of starts) push({ at: s.extra, spot: s, via: null, exit: null, until: 0, link: null, start: s });
  while (heap.length) {
    const n = pop();
    if (end && n.at >= end.at) break;
    if (n.link && n.at > best[n.link.id]) continue;
    for (const { lane, steps } of n.spot.lane.beside()) {
      const t = same(n.spot.lane, n.spot.t, lane);
      const room = Math.abs(steps) * shiftRoom(lane) + (steps ? 4 : 0) + (n.via ? 0 : (n.start.run ?? 0));
      const v = lane.rule.kmh / 3.6;
      const jam = closed.has(lane) ? 400 : 0;
      for (const g of by.get(lane) ?? []) {
        if (g.t < t + room) continue;
        const at = n.at + (g.t - t) / v + 3 * Math.abs(steps) + g.extra + jam;
        if (!end || at < end.at) end = { node: n, goal: g, at };
      }
      for (const l of lane.exits) {
        if (l.out < t + room) continue;
        const at = n.at + (l.out - t) / v + 3 * Math.abs(steps) + cost(l) + jam;
        if (at >= best[l.id]) continue;
        best[l.id] = at;
        push({ at, spot: { lane: l.to, t: l.into }, via: n, exit: lane, until: l.out, link: l, start: n.start });
      }
      // demi-tour : tout de suite, au bout de la rue, ou à la hauteur d'une arrivée qui est de l'autre côté
      if (steps || !lane.rule.back) continue;
      const first = t + 12 + room;
      for (const [i, until] of [Math.min(first, lane.len - 4), lane.len - 16, ...(aims.get(lane) ?? [])].entries()) {
        if (until < t + 2 + room || until > lane.len - 3) continue;
        const other = net.facing(lane, until);
        if (!other || other.t > other.lane.len - 9) continue;
        const key = `${other.lane.id} ${i < 2 ? i : Math.round(until)}`;
        const at = n.at + (until - t) / (i ? v : 6) + ABOUT + jam;
        if (at >= (faced.get(key) ?? Infinity)) continue;
        faced.set(key, at);
        push({ at, spot: other, via: n, exit: lane, until, link: null, start: n.start });
      }
    }
  }
  if (!end) return null;
  const legs: Leg[] = [{ lane: end.node.spot.lane, from: end.node.spot.t, exit: end.goal.lane, until: end.goal.t, link: null }];
  let turns = 0;
  for (let n = end.node; n.via; n = n.via) {
    if (!n.link) turns++;
    legs.unshift({ lane: n.via.spot.lane, from: n.via.spot.t, exit: n.exit!, until: n.until, link: n.link });
  }
  return { legs, start: end.node.start, goal: end.goal, seconds: end.at, turns };
}

/** Devoir d'un conducteur au bout de cette voie, s'il prend ce passage. */
function dutyOf(net: Network, l: Link): Duty {
  if (l.from.light >= 0 && !l.merge) return 'feu';
  const sharp = Math.abs(l.turn) > 0.5;
  const own = l.from.rule.rank;
  // on quitte une route sans qu'elle s'interrompe, ou on s'y insère dans le même sens
  if (l.merge && !sharp) return 'libre';
  if (l.merge) return l.out > l.from.len - 8 ? 'cede' : 'libre';
  if (l.from.kind === 13) return 'stop';
  const m = l.curve[l.curve.length >> 1];
  let top = 0;
  const u = l.from.dir(l.from.len);
  for (const { lane, t } of net.around(m[0], m[1], m[2], 24)) {
    const v = lane.dir(t);
    if (Math.abs(u[0] * v[0] + u[1] * v[1]) < 0.75) top = Math.max(top, lane.rule.rank);
  }
  return !top || top < own ? 'libre' : top > own ? 'cede' : 'droite';
}

type Room = readonly [left: number, right: number, over: number];
interface Mark {
  s: number;
  limit: number;
  /** Rayon (m) sur lequel le tracé peut être adouci à cet endroit. */
  soft: number;
  room: Room;
}
/** Dans un carrefour, et en changeant de voie : juste de quoi s'écarter un peu. */
const TIGHT: Room = [2, 2, 2];

/** Trace le trajet, de la voiture telle qu'elle est posée jusqu'à l'arrivée. @param grip accélération de côté acceptée dans les virages (m/s²). */
export function trace(net: Network, pose: { p: P3; u: readonly [number, number]; run?: number }, legs: readonly Leg[], grip: number): Way {
  const raw: P3[] = [];
  const marks: Mark[] = [];
  const crossings: Crossing[] = [];
  const signs: Sign[] = [];
  const shifts: Sign[] = [];
  let s = 0;
  const add = (p: P3, limit: number, soft: number, room: Room = TIGHT): void => {
    const last = raw[raw.length - 1];
    const d = last ? Math.hypot(p[0] - last[0], p[2] - last[2]) : 0;
    if (last && d < 0.05) return;
    s += d;
    raw.push(p);
    marks.push({ s, limit, soft, room });
  };
  const softOf = (v: number): number => clamp(0.28 * v, 1.4, 9);
  const along = (l: Lane, a: number, b: number): void => {
    const v = l.rule.kmh / 3.6;
    const n = Math.max(1, Math.ceil((b - a) / 2));
    for (let i = 0; i <= n; i++) add(l.point(a + ((b - a) * i) / n), v, softOf(v), l.room);
  };

  legs.forEach((leg, n) => {
    let { lane, from: t } = leg;
    const v = lane.rule.kmh / 3.6;
    if (!n) {
      // de la place où elle est, la voiture rejoint sa voie en biais
      const here = lane.point(t);
      const off = Math.hypot(here[0] - pose.p[0], here[2] - pose.p[2]);
      const room = lane === leg.exit ? leg.until - t : 30;
      const to = Math.min(t + (pose.run ?? clamp(7 + 3 * off, 7, 32)), t + room, lane.len);
      for (const p of bow([pose.p[0], here[1], pose.p[2]], pose.u, lane.point(to), lane.dir(to))) add(p, Math.min(v, off > 1 ? 7 : v), 1.4);
      t = to;
    }
    const steps = lane.beside().find((q) => q.lane === leg.exit)?.steps ?? 0;
    for (let i = 0; i < Math.abs(steps); i++) {
      const next = steps > 0 ? lane.right : lane.left;
      if (!next) break;
      const run = Math.min(shiftRoom(lane), Math.max(14, (same(leg.exit, leg.until, lane) - t) / (Math.abs(steps) - i) - 2));
      along(lane, t, t + 2);
      signs.push({ from: s - 25, to: s + run * 0.8, right: steps > 0 });
      shifts.push({ from: s, to: s + run, right: steps > 0 });
      for (let q = 1; q <= 16; q++) {
        const k = q / 16;
        const a = lane.point(t + 2 + run * k);
        const b = next.point(next.near(a[0], a[2]).t);
        const w = k * k * k * (k * (6 * k - 15) + 10);
        add([a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w], v, 2);
      }
      const end = lane.point(t + 2 + run);
      lane = next;
      t = lane.near(end[0], end[2]).t;
    }
    along(lane, Math.min(t, leg.until), leg.until);
    const l = leg.link;
    if (!l) return;
    const enter = s;
    const slow = l.rough ? 5 : Math.min(v, l.to.rule.kmh / 3.6);
    for (const p of l.curve) add(p, slow, Math.abs(l.turn) > 0.35 ? 1.4 : softOf(slow));
    const edge = enter + (lane.len - l.out);
    const duty = dutyOf(net, l);
    crossings.push({ line: lane.rule.stop && !l.merge ? edge - lane.rule.stop : edge - 1.5, enter: edge, leave: s, duty, light: l.merge ? -1 : lane.light, left: l.turn < -0.5, turn: l.turn });
    // clignotant : du côté où l'on tourne ; à gauche pour s'insérer depuis une bretelle, à droite pour prendre une sortie
    const sharp = Math.abs(l.turn) > 0.5;
    if (sharp) signs.push({ from: enter - 40, to: s - 1, right: l.turn > 0 });
    else if (l.merge) signs.push({ from: enter - 60, to: s - 2, right: l.to.rule.rank < l.from.rule.rank });
  });

  // un point par mètre
  const n = Math.max(3, Math.floor(s) + 1);
  const way: Way = { n, x: new Float64Array(n), y: new Float64Array(n), z: new Float64Array(n), k: new Float64Array(n), limit: new Float64Array(n), v: new Float64Array(n), crossings, signs, shifts, left: new Float32Array(n), right: new Float32Array(n), over: new Float32Array(n) };
  const soft = new Float64Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const at = Math.min(i, s);
    while (j + 2 < marks.length && marks[j + 1].s < at) j++;
    const k = clamp((at - marks[j].s) / Math.max(marks[j + 1].s - marks[j].s, 1e-6), 0, 1);
    for (const [q, out] of [way.x, way.y, way.z].entries()) out[i] = raw[j][q] + (raw[j + 1][q] - raw[j][q]) * k;
    way.limit[i] = Math.min(marks[j].limit, marks[j + 1].limit);
    soft[i] = Math.min(marks[j].soft, marks[j + 1].soft);
    for (const [q, out] of [way.left, way.right, way.over].entries()) out[i] = Math.min(marks[j].room[q], marks[j + 1].room[q]);
  }
  smooth(way, soft);
  bendOf(way);
  // vitesse : la limite, ce que tolère chaque virage, et de quoi freiner doucement avant
  for (let i = 0; i < n; i++) way.v[i] = Math.min(way.limit[i], Math.sqrt(grip / Math.max(Math.abs(way.k[i]), 1e-5)));
  way.v[n - 1] = 0;
  for (let i = n - 2; i >= 0; i--) way.v[i] = Math.min(way.v[i], Math.sqrt(way.v[i + 1] ** 2 + 2 * 1.9));
  return way;
}

/** Adoucit le tracé : beaucoup là où l'on va vite, presque pas dans les virages serrés ; les bouts ne bougent pas. */
function smooth(w: Way, soft: Float64Array): void {
  for (let i = 1; i < w.n; i++) soft[i] = Math.min(soft[i], soft[i - 1] + 0.25);
  for (let i = w.n - 2; i >= 0; i--) soft[i] = Math.min(soft[i], soft[i + 1] + 0.25);
  const turns = soft.map((r) => Math.round(2 * r * r));
  const most = turns.reduce((a, b) => Math.max(a, b), 0);
  for (const a of [w.x, w.y, w.z])
    for (let q = 0; q < most; q++) {
      let last = a[0];
      for (let i = 1; i < w.n - 1; i++) {
        const now = a[i];
        if (turns[i] > q) a[i] = 0.25 * last + 0.5 * now + 0.25 * a[i + 1];
        last = now;
      }
    }
}
/** Courbure : changement de cap entre deux mètres avant et deux mètres après. */
function bendOf(w: Way): void {
  for (let i = 0; i < w.n; i++) {
    const [a, b] = [Math.max(0, i - 2), Math.min(w.n - 1, i + 2)];
    const [ux, uz, vx, vz] = [w.x[i] - w.x[a], w.z[i] - w.z[a], w.x[b] - w.x[i], w.z[b] - w.z[i]];
    const d = (Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2;
    w.k[i] = a < i && i < b && d > 0.1 ? Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz) / d : 0;
  }
}
