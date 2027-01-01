import type * as THREE from 'three';
import { clamp } from '../sim/math';

/*
 * Relevé des rues. Le pilote automatique n'a pas de plan à lui : il lit les voies là où elles sont dessinées. Chaque morceau de chaussée porte, pour son
 * marquage (voir `groundMaterial`), sa position en travers et le long de la rue, la longueur du tronçon et le genre de voie. La ligne que suit une voiture
 * s'en déduit au centimètre, courbes et pentes comprises ; une rue ajoutée un jour à la ville sera donc connue d'office.
 */

interface Rule {
  name: string;
  kmh: number;
  /** Milieu des voies d'un même sens, de la plus à gauche à la plus à droite (m depuis l'axe). */
  lanes: (w: number) => readonly number[];
  /** Une seule chaussée à sens unique : ses voies sont données telles quelles, de part et d'autre de l'axe. */
  oneWay?: boolean;
  /** Ligne d'arrêt peinte avant le carrefour (m) ; 0 s'il n'y en a pas. */
  stop: number;
  /** Qui passe d'abord quand il n'y a pas de feu : le plus grand. */
  rank: number;
  /** Du milieu d'une voie au bord de la chaussée (m) : à gauche sans quitter son côté, à droite, et à gauche en empruntant la voie d'en face. */
  room: (at: number, w: number) => readonly [left: number, right: number, over: number];
  /** On peut y faire demi-tour. */
  back?: boolean;
}
/** Moitié de la largeur dessinée, si elle est plausible. */
const half = (w: number, usual: number): number => (w > 1.5 * usual && w < 3 * usual ? w / 2 : usual);
const twoWay = (usual: number) => (at: number, w: number): readonly [number, number, number] => [at, half(w, usual) - at, at + Math.min(half(w, usual), 4.2)];
/** Genres de voie, et positions des traces de pneus dans le même dessin. */
export const RULES: Readonly<Record<number, Rule>> = {
  1: { name: 'rue', kmh: 50, lanes: () => [2.1], stop: 5.6, rank: 2, room: twoWay(4.3), back: true },
  2: { name: 'avenue', kmh: 50, lanes: () => [2, 5.7], stop: 5.6, rank: 3, room: twoWay(7.6), back: true },
  3: { name: 'boulevard', kmh: 50, lanes: () => [-4, -0.45], oneWay: true, stop: 5.6, rank: 4, room: (at) => [at + 5.8, 1.35 - at, at + 5.8] },
  4: { name: 'autoroute', kmh: 110, lanes: () => [2.8, 6.4, 10], stop: 0, rank: 6, room: (at) => [at - 1, 12.4 - at, at - 1] },
  5: { name: 'bretelle', kmh: 60, lanes: () => [0], oneWay: true, stop: 0, rank: 1, room: () => [2, 2, 2] },
  6: { name: 'pont', kmh: 50, lanes: () => [2.4], stop: 0, rank: 2, room: twoWay(4.6), back: true },
  9: { name: 'route', kmh: 80, lanes: (w) => [0.24 * w], stop: 0, rank: 2, room: twoWay(4), back: true },
  10: { name: 'voie rapide', kmh: 90, lanes: () => [2.2, 6], stop: 0, rank: 5, room: (at) => [at - 0.3, 8.6 - at, at - 0.3] },
  13: { name: 'rue', kmh: 50, lanes: () => [1.75], stop: 1.6, rank: 1, room: twoWay(3.6), back: true },
};

export type P3 = readonly [x: number, y: number, z: number];
export interface Signal {
  /** Pied du mât, et cap de l'objet dans le monde. */
  x: number;
  y: number;
  z: number;
  rot: number;
}

/** Une voie, dans son sens de circulation. */
export class Lane {
  readonly at: Float64Array;
  readonly len: number;
  left: Lane | null = null;
  right: Lane | null = null;
  readonly exits: Link[] = [];
  entries = 0;
  /** Feu qui commande le bout de cette voie (rang dans la liste reçue) ; −1 : aucun. */
  light = -1;

  constructor(readonly id: number, readonly kind: number, readonly rank: number, readonly p: readonly P3[], readonly wide: number) {
    this.at = new Float64Array(p.length);
    for (let i = 1; i < p.length; i++) this.at[i] = this.at[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1], p[i][2] - p[i - 1][2]);
    this.len = this.at[p.length - 1];
  }
  get rule(): Rule {
    return RULES[this.kind];
  }
  /** Largeur praticable autour de cette voie (voir `Rule.room`). */
  get room(): readonly [left: number, right: number, over: number] {
    const { rule } = this;
    return rule.room(rule.lanes(this.wide)[this.rank] ?? 0, this.wide);
  }
  /** Cette voie et ses voisines de même sens ; `steps` : combien de voies plus à droite. */
  beside(): { lane: Lane; steps: number }[] {
    const out: { lane: Lane; steps: number }[] = [{ lane: this, steps: 0 }];
    for (let q = this.left, i = -1; q; q = q.left, i--) out.push({ lane: q, steps: i });
    for (let q = this.right, i = 1; q; q = q.right, i++) out.push({ lane: q, steps: i });
    return out;
  }
  private seg(t: number): number {
    let [lo, hi] = [0, this.at.length - 2];
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (this.at[m] <= t) lo = m;
      else hi = m - 1;
    }
    return lo;
  }
  /** Point à `t` mètres du début. */
  point(t: number): [number, number, number] {
    const i = this.seg(t);
    const [a, b] = [this.p[i], this.p[i + 1]];
    const k = clamp((t - this.at[i]) / Math.max(this.at[i + 1] - this.at[i], 1e-9), 0, 1);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  }
  /** Direction horizontale à `t` mètres, prise sur deux mètres de part et d'autre : les pliures du dessin ne comptent pas. */
  dir(t: number): [number, number] {
    const a = this.point(Math.max(0, t - 2));
    const b = this.point(Math.min(this.len, t + 2));
    const d = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    return [(b[0] - a[0]) / d, (b[2] - a[2]) / d];
  }
  /** Point de la voie le plus proche, vu de dessus. */
  near(x: number, z: number): { t: number; d: number } {
    let [t, d] = [0, Infinity];
    for (let i = 0; i + 1 < this.p.length; i++) {
      const q = project(this.p[i], this.p[i + 1], x, z);
      if (q.d < d) (d = q.d), (t = this.at[i] + q.k * (this.at[i + 1] - this.at[i]));
    }
    return { t, d };
  }
}
function project(a: P3, b: P3, x: number, z: number): { k: number; d: number } {
  const [ux, uz] = [b[0] - a[0], b[2] - a[2]];
  const k = clamp(((x - a[0]) * ux + (z - a[2]) * uz) / (ux * ux + uz * uz || 1), 0, 1);
  return { k, d: Math.hypot(a[0] + ux * k - x, a[2] + uz * k - z) };
}

/** Passage d'une voie à une autre : à travers un carrefour, en sortant d'une route, ou en s'y insérant. */
export interface Link {
  id: number;
  from: Lane;
  /** Où l'on quitte la première voie, où l'on entre dans la seconde (m depuis leur début). */
  out: number;
  to: Lane;
  into: number;
  /** Changement de cap (rad), positif vers la droite. */
  turn: number;
  curve: readonly P3[];
  len: number;
  /** Traverse-t-on un carrefour, ou s'insère-t-on dans une route ? */
  merge: boolean;
  /** Deux morceaux de rue que le dessin ne raccorde pas, reliés faute de mieux : on y va au pas. */
  rough?: boolean;
}

/** Sol roulable : tous les triangles de chaussée, rangés par cases. */
class Soil {
  private readonly cells = new Map<number, number[]>();
  constructor(private readonly t: Float32Array, n: number) {
    for (let i = 0; i < n; i++) {
      const o = 9 * i;
      const [x0, x1] = [Math.min(t[o], t[o + 3], t[o + 6]), Math.max(t[o], t[o + 3], t[o + 6])];
      const [z0, z1] = [Math.min(t[o + 2], t[o + 5], t[o + 8]), Math.max(t[o + 2], t[o + 5], t[o + 8])];
      for (let a = Math.floor(x0 / 10); a <= Math.floor(x1 / 10); a++)
        for (let b = Math.floor(z0 / 10); b <= Math.floor(z1 / 10); b++) {
          const k = a * 4096 + b;
          const c = this.cells.get(k);
          if (c) c.push(o);
          else this.cells.set(k, [o]);
        }
    }
  }
  /** Hauteur de la chaussée à cet endroit, la plus proche de `y` ; `null` hors de la chaussée. */
  height(x: number, z: number, y: number): number | null {
    const { t } = this;
    let best: number | null = null;
    for (const o of this.cells.get(Math.floor(x / 10) * 4096 + Math.floor(z / 10)) ?? []) {
      const d = (t[o + 5] - t[o + 8]) * (t[o] - t[o + 6]) + (t[o + 6] - t[o + 3]) * (t[o + 2] - t[o + 8]);
      const u = ((t[o + 5] - t[o + 8]) * (x - t[o + 6]) + (t[o + 6] - t[o + 3]) * (z - t[o + 8])) / d;
      const v = ((t[o + 8] - t[o + 2]) * (x - t[o + 6]) + (t[o] - t[o + 6]) * (z - t[o + 8])) / d;
      if (!(u >= -0.01 && v >= -0.01 && u + v <= 1.01)) continue;
      const h = u * t[o + 1] + v * t[o + 4] + (1 - u - v) * t[o + 7];
      if (best === null || Math.abs(h - y) < Math.abs(best - y)) best = h;
    }
    return best;
  }
}

/** Même tableau, quel que soit le format où le dessin l'a rangé. */
function floats(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const raw = (a as THREE.BufferAttribute).array as unknown;
  if (raw instanceof Float32Array && !(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return raw;
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
  return out;
}

/** Liste de nombres qui s'allonge sans jamais être recopiée en entier à chaque ajout. */
class Pile {
  data = new Float32Array(9 * 32768);
  n = 0;
  push(...q: number[]): void {
    if (this.n + q.length > this.data.length) {
      const more = new Float32Array(2 * this.data.length);
      more.set(this.data);
      this.data = more;
    }
    this.data.set(q, this.n);
    this.n += q.length;
  }
}

/** Morceaux de ligne relevés triangle par triangle : départ et arrivée, dans le sens de circulation. */
interface Bits {
  kind: number;
  rank: number;
  wide: number;
  a: number[];
  b: number[];
}

const CELL = 12;
const cellOf = (x: number, z: number): number => Math.floor(x / CELL) * 4096 + Math.floor(z / CELL);
const cross = (ax: number, az: number, bx: number, bz: number): number => ax * bz - az * bx;

/** Toutes les voies de la ville, et les passages de l'une à l'autre. */
export class Network {
  readonly lanes: Lane[] = [];
  readonly links: Link[] = [];
  /** Hauteur de la rue au pied de chaque feu ; `NaN` s'il ne commande aucune voie. */
  readonly footing: number[];
  /** Quart de tour à ajouter au cap des feux pour qu'ils regardent les voitures ; 0 si leur plan dit déjà vrai. */
  twist = 0;
  /** Ne sert qu'au relevé : la mémoire est rendue ensuite. */
  private soil: Soil | null;
  /** Un passage doit rester sur la chaussée ; abandonné si le sol des carrefours ne se reconnaît pas. */
  private strict = true;
  private readonly index = new Map<number, [Lane, number][]>();

  /** @param list tôles des rues, dans le repère du monde. @param signals feux tricolores. */
  constructor(list: Iterable<THREE.BufferGeometry>, readonly signals: readonly Signal[]) {
    const bits = new Map<number, Bits>();
    const soil = new Pile();
    for (const g of list) this.read(g, bits, soil);
    this.soil = new Soil(soil.data, soil.n / 9);
    this.footing = signals.map(() => NaN);
    for (const b of bits.values()) this.chain(b);
    for (const l of this.lanes) this.file(l);
    this.orient();
    this.pair();
    this.meet();
    const town = this.lanes.filter((l) => l.rule.stop > 0);
    if (town.filter((l) => l.exits.length).length < 0.4 * town.length) {
      this.strict = false;
      this.links.length = 0;
      for (const l of this.lanes) (l.exits.length = 0), (l.entries = 0);
      this.meet();
    }
    this.join();
    this.cross();
    this.mend();
    this.light();
    this.soil = null;
  }

  // ---------------------------------------------------------------- lecture du dessin

  private read(g: THREE.BufferGeometry, bits: Map<number, Bits>, soil: Pile): void {
    const at = (name: string): THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined => g.getAttribute(name) as never;
    const [pa, ra, sa] = [at('position'), at('aRoad'), at('aSol')];
    if (!pa || !ra || !sa) return;
    const [p, r, s] = [floats(pa), floats(ra), floats(sa)];
    // dessin déjà rendu à la mémoire : il n'y a plus rien à lire
    if (p.length < 3 * pa.count || r.length < 4 * ra.count || s.length < 2 * sa.count) return;
    const ix = g.index?.array;
    for (let t = 0, n = ix ? ix.length : pa.count; t + 2 < n; t += 3) {
      const [a, b, c] = ix ? [ix[t], ix[t + 1], ix[t + 2]] : [t, t + 1, t + 2];
      const k = r[4 * a + 3];
      if (k < -0.5) continue; // champs, talus
      const kind = Math.round(k);
      const rule = RULES[kind] as Rule | undefined;
      if (!rule && s[2 * a] > 0.5) continue; // trottoirs, pelouses, plages
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p[3 * a], p[3 * a + 1], p[3 * a + 2], p[3 * b], p[3 * b + 1], p[3 * b + 2], p[3 * c], p[3 * c + 1], p[3 * c + 2]];
      // une bordure ou un parapet n'est pas une route
      const flat = Math.abs(cross(bx - ax, bz - az, cx - ax, cz - az));
      if (flat < 1e-4 || flat < 0.5 * Math.hypot((by - ay) * (cz - az) - (bz - az) * (cy - ay), flat, (bx - ax) * (cy - ay) - (by - ay) * (cx - ax))) continue;
      soil.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      if (!rule || Math.round(r[4 * b + 3]) !== kind || Math.round(r[4 * c + 3]) !== kind) continue;
      const w = s[2 * a + 1];
      const offs = rule.lanes(w);
      // le travers se compte d'habitude vers la droite ; un tronçon dessiné en miroir se reconnaît au sens où tournent ses triangles
      const [s1, x1, s2, x2] = [r[4 * b + 1] - r[4 * a + 1], r[4 * b] - r[4 * a], r[4 * c + 1] - r[4 * a + 1], r[4 * c] - r[4 * a]];
      const hand = (s1 * x2 - x1 * s2) * cross(bx - ax, bz - az, cx - ax, cz - az) < 0 ? -1 : 1;
      offs.forEach((off, n) => {
        const rank = rule.oneWay && hand < 0 ? offs.length - 1 - n : n;
        for (const way of rule.oneWay ? [1] : [1, -1]) {
          const q = slice([a, b, c], p, r, off * way + 1e-4);
          // le tronçon se lit dans un sens, la voie se parcourt dans le sien
          if (!q || q[3] === q[7]) continue;
          const on = q[7] > q[3] === (rule.oneWay ? 1 : way * hand) > 0;
          const key = kind * 8 + rank;
          let list = bits.get(key);
          if (!list) bits.set(key, (list = { kind, rank, wide: w, a: [], b: [] }));
          list.a.push(...(on ? [q[0], q[1], q[2]] : [q[4], q[5], q[6]]));
          list.b.push(...(on ? [q[4], q[5], q[6]] : [q[0], q[1], q[2]]));
        }
      });
    }
  }

  /** Bout à bout : chaque morceau commence là où le précédent finit. */
  private chain({ kind, rank, wide, a, b }: Bits): void {
    const n = a.length / 3;
    const next = new Int32Array(n).fill(-1);
    const prev = new Int32Array(n).fill(-1);
    const key = (x: number, z: number): number => Math.floor(x) * 16384 + Math.floor(z);
    const starts = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const k = key(a[3 * i], a[3 * i + 2]);
      const c = starts.get(k);
      if (c) c.push(i);
      else starts.set(k, [i]);
    }
    for (const reach of [0.03, 0.4])
      for (let i = 0; i < n; i++) {
        if (next[i] >= 0) continue;
        const [x, y, z] = [b[3 * i], b[3 * i + 1], b[3 * i + 2]];
        const [ux, uz] = [x - a[3 * i], z - a[3 * i + 2]];
        let [best, far] = [-1, reach];
        for (let p = -1; p <= 1; p++)
          for (let q = -1; q <= 1; q++)
            for (const j of starts.get(key(x + p, z + q)) ?? []) {
              if (j === i || prev[j] >= 0) continue;
              const d = Math.hypot(a[3 * j] - x, a[3 * j + 1] - y, a[3 * j + 2] - z);
              const [vx, vz] = [b[3 * j] - a[3 * j], b[3 * j + 2] - a[3 * j + 2]];
              if (d < far && ux * vx + uz * vz > 0.7 * Math.hypot(ux, uz) * Math.hypot(vx, vz)) (far = d), (best = j);
            }
        if (best >= 0) (next[i] = best), (prev[best] = i);
      }
    const done = new Uint8Array(n);
    const walk = (first: number): void => {
      const pts: P3[] = [[a[3 * first], a[3 * first + 1], a[3 * first + 2]]];
      for (let i = first; i >= 0 && !done[i]; i = next[i]) {
        done[i] = 1;
        pts.push([b[3 * i], b[3 * i + 1], b[3 * i + 2]]);
      }
      const lane = new Lane(this.lanes.length, kind, rank, tidy(pts), wide);
      // deux finesses du même dessin se superposent parfois : une seule compte
      if (lane.len > 1.5 && !this.lanes.some((o) => o.kind === kind && o.rank === rank && gap(o.p[0], lane.p[0]) < 0.5 && gap(o.p[o.p.length - 1], lane.p[lane.p.length - 1]) < 0.5 && Math.abs(o.len - lane.len) < 1)) this.lanes.push(lane);
    };
    for (let i = 0; i < n; i++) if (prev[i] < 0) walk(i);
    for (let i = 0; i < n; i++) if (!done[i]) walk(i); // boucles fermées
  }

  // ---------------------------------------------------------------- recherche

  private file(l: Lane): void {
    for (let i = 0; i + 1 < l.p.length; i++) {
      const [a, b] = [l.p[i], l.p[i + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / (0.5 * CELL)));
      let last = NaN;
      for (let k = 0; k <= n; k++) {
        const c = cellOf(a[0] + ((b[0] - a[0]) * k) / n, a[2] + ((b[2] - a[2]) * k) / n);
        if (c === last) continue;
        last = c;
        const list = this.index.get(c);
        if (list) list.push([l, i]);
        else this.index.set(c, [[l, i]]);
      }
    }
  }
  /** Voies qui passent à moins de `r` mètres, à peu près à cette hauteur : pour chacune, son point le plus proche. */
  around(x: number, y: number, z: number, r: number, dy = 2.5): { lane: Lane; t: number; d: number }[] {
    const best = new Map<Lane, { lane: Lane; t: number; d: number }>();
    for (let a = Math.floor((x - r) / CELL); a <= Math.floor((x + r) / CELL); a++)
      for (let b = Math.floor((z - r) / CELL); b <= Math.floor((z + r) / CELL); b++)
        for (const [lane, i] of this.index.get(a * 4096 + b) ?? []) {
          const [p, q] = [lane.p[i], lane.p[i + 1]];
          const { k, d } = project(p, q, x, z);
          if (d > r || Math.abs(p[1] + (q[1] - p[1]) * k - y) > dy || d >= (best.get(lane)?.d ?? Infinity)) continue;
          best.set(lane, { lane, d, t: lane.at[i] + k * (lane.at[i + 1] - lane.at[i]) });
        }
    return [...best.values()];
  }

  // ---------------------------------------------------------------- voies voisines et carrefours

  /** Rien dans le dessin d'une bretelle ne dit dans quel sens la prendre : c'est celui de la route rapide qu'elle longe à l'un de ses bouts. */
  private orient(): void {
    let turned = false;
    for (const [n, l] of this.lanes.entries()) {
      if (l.kind !== 5) continue;
      let vote = 0;
      for (const t of [1, l.len - 1]) {
        const [p, u] = [l.point(t), l.dir(t)];
        const near = this.around(p[0], p[1], p[2], 13, 1.6).filter((q) => q.lane.kind === 4 || q.lane.kind === 10).sort((a, b) => a.d - b.d)[0] as { lane: Lane; t: number } | undefined;
        if (!near) continue;
        const v = near.lane.dir(near.t);
        vote += u[0] * v[0] + u[1] * v[1];
      }
      if (vote < -0.5) (this.lanes[n] = new Lane(l.id, l.kind, l.rank, [...l.p].reverse(), l.wide)), (turned = true);
    }
    if (!turned) return;
    this.index.clear();
    for (const l of this.lanes) this.file(l);
  }

  /** Voies de même sens, côte à côte. */
  private pair(): void {
    for (const l of this.lanes) {
      const offs = l.rule.lanes(l.wide);
      if (l.rank + 1 >= offs.length) continue;
      const side = offs[l.rank + 1] - offs[l.rank];
      const m = l.point(l.len / 2);
      const u = l.dir(l.len / 2);
      let [best, miss] = [null as Lane | null, 0.9];
      for (const q of this.around(m[0], m[1], m[2], side + 1)) {
        if (q.lane.kind !== l.kind || q.lane.rank !== l.rank + 1 || Math.abs(q.d - side) > miss) continue;
        const [v, e] = [q.lane.dir(q.t), q.lane.point(q.t)];
        if (u[0] * v[0] + u[1] * v[1] < 0.9 || cross(u[0], u[1], e[0] - m[0], e[2] - m[2]) < 0) continue;
        (best = q.lane), (miss = Math.abs(q.d - side));
      }
      if (best && !best.left) (l.right = best), (best.left = l);
    }
  }

  /** Chaque bout de voie, et les débuts de voie que l'on peut atteindre de là en traversant le carrefour. */
  private meet(): void {
    const starts = new Map<number, Lane[]>();
    const key = (x: number, z: number): number => Math.floor(x / 48) * 4096 + Math.floor(z / 48);
    for (const l of this.lanes) {
      const k = key(l.p[0][0], l.p[0][2]);
      const c = starts.get(k);
      if (c) c.push(l);
      else starts.set(k, [l]);
    }
    for (const l of this.lanes) {
      const b = l.p[l.p.length - 1];
      const u = l.dir(l.len);
      const found: { to: Lane; turn: number; far: number; side: number }[] = [];
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          for (const to of starts.get(key(b[0] + 48 * i, b[2] + 48 * j)) ?? []) {
            if (to === l) continue;
            const a = to.p[0];
            const [dx, dz] = [a[0] - b[0], a[2] - b[2]];
            const far = Math.hypot(dx, dz);
            if (far > 46 || Math.abs(a[1] - b[1]) > 0.8 + 0.08 * far) continue;
            const v = to.dir(0);
            const turn = Math.atan2(cross(u[0], u[1], v[0], v[1]), u[0] * v[0] + u[1] * v[1]);
            const ahead = dx * u[0] + dz * u[1];
            if (ahead < -1.5 || dx * v[0] + dz * v[1] < -1.5) continue;
            const side = cross(u[0], u[1], dx, dz);
            if (Math.abs(turn) < 0.5) {
              if (Math.abs(side - 0.5 * far * Math.sin(turn)) < 2.8 + 0.12 * far) found.push({ to, turn, far, side: Math.abs(side) });
            } else if (Math.abs(turn) < 2.4) {
              // on ne tourne à droite que depuis la voie de droite, vers la voie de droite ; à gauche de même
              if (turn > 0 ? l.right || to.right : l.left || to.left) continue;
              const [p, q] = reach(b, u, a, v);
              if (p > -1.5 && q > -1.5 && p < 36 && q < 36) found.push({ to, turn, far, side: 0 });
            }
          }
      // tout droit : la suite la plus proche, et la mieux alignée ; pour les autres, la première rue rencontrée dans chaque direction
      const ahead = found.filter((f) => Math.abs(f.turn) < 0.5).sort((p, q) => p.far + 4 * p.side + 20 * Math.abs(p.turn) - (q.far + 4 * q.side + 20 * Math.abs(q.turn)));
      const turns = found.filter((f) => Math.abs(f.turn) >= 0.5).sort((p, q) => p.far - q.far);
      const kept: typeof found = [];
      for (const f of [...ahead.slice(0, 3), ...turns]) {
        if (kept.some((k) => Math.abs(k.turn - f.turn) < (Math.abs(f.turn) < 0.5 ? 0.35 : 0.3) && k.turn * f.turn >= (Math.abs(f.turn) < 0.5 ? -1 : 0))) continue;
        if (this.link(l, l.len, f.to, 0, false)) kept.push(f);
      }
    }
  }

  /** Bouts de voie restés seuls : la route finit sur le côté d'une autre, comme une bretelle ou un chemin de campagne. */
  private join(): void {
    for (const l of this.lanes) {
      if (!l.exits.length && !this.slip(l, true)) this.side(l, true);
      if (!l.entries && !this.slip(l, false)) this.side(l, false);
    }
  }
  /**
   * Insertion dans une route qui va du même côté, ou sortie de cette route : par sa voie la plus proche, sur une longueur d'autant plus grande qu'elle est
   * loin. Le passage se fait au bout de la bretelle ou un peu avant, là où les deux chaussées se touchent.
   */
  private slip(l: Lane, leaving: boolean): boolean {
    const own = new Set(l.beside().map((q) => q.lane)); // passer sur la voie d'à côté n'est pas une sortie
    for (let e = 0; e <= 60 && e < 0.6 * l.len; e += 10) {
      const at = leaving ? l.len - e : e;
      const [p, u] = [l.point(at), l.dir(at)];
      for (const { lane, t, d } of this.around(p[0], p[1], p[2], 12, 1.6).sort((a, b) => a.d - b.d)) {
        const v = lane.dir(t);
        if (own.has(lane) || u[0] * v[0] + u[1] * v[1] < 0.77) continue;
        const run = clamp(12 + 2.6 * d, 12, 40);
        if (leaving ? t + run < lane.len && this.link(l, at, lane, t + run, true) : t - run > 0 && this.link(lane, t - run, l, at, true)) return true;
        break;
      }
    }
    return false;
  }
  private side(l: Lane, leaving: boolean): void {
    const tip = leaving ? l.p[l.p.length - 1] : l.p[0];
    const u = l.dir(leaving ? l.len : 0);
    // le même calcul sert dans les deux sens : on part du bout de la voie et on s'en éloigne
    const [ox, oz] = leaving ? u : [-u[0], -u[1]];
    const seen = new Set<Lane>();
    // le chemin s'arrête parfois au bord de la route, parfois au milieu
    for (let g = -8; g <= 18; g += 2)
      for (const { lane, t, d } of this.around(tip[0] + ox * g, tip[1], tip[2] + oz * g, 13, 1.6).sort((a, b) => a.d - b.d)) {
        if (lane === l || seen.has(lane)) continue;
        const v = lane.dir(t);
        const turn = leaving ? Math.atan2(cross(u[0], u[1], v[0], v[1]), u[0] * v[0] + u[1] * v[1]) : Math.atan2(cross(v[0], v[1], u[0], u[1]), u[0] * v[0] + u[1] * v[1]);
        if (Math.abs(turn) < 0.7 || Math.abs(turn) > 2.4 || d > 2.2) continue;
        seen.add(lane);
        // côté d'une route : à droite par sa voie de droite, à gauche en traversant les autres
        if (turn > 0 ? lane.right : lane.left) continue;
        const r = 8 * Math.tan(Math.abs(turn) / 2);
        if (leaving && t + 4 < lane.len) this.link(l, l.len, lane, Math.min(t + Math.min(r, 9), lane.len), true);
        else if (!leaving && t > 4) this.link(lane, Math.max(t - Math.min(r, 9), 0), l, 0, true);
      }
  }

  /** Routes qui se coupent à niveau sans que leur dessin s'interrompe. */
  private cross(): void {
    for (const a of this.lanes) {
      if (a.kind === 4 || a.kind === 5 || a.kind === 10) continue;
      for (let i = 0; i + 1 < a.p.length; i++) {
        const [p, q] = [a.p[i], a.p[i + 1]];
        const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
        for (const { lane: b } of this.around(m[0], m[1], m[2], a.at[i + 1] - a.at[i], 1)) {
          if (b === a || b.kind === 4 || b.kind === 5 || b.kind === 10) continue;
          for (let j = 0; j + 1 < b.p.length; j++) {
            const hit = meetAt(p, q, b.p[j], b.p[j + 1]);
            if (!hit) continue;
            const [ta, tb] = [a.at[i] + hit[0] * (a.at[i + 1] - a.at[i]), b.at[j] + hit[1] * (b.at[j + 1] - b.at[j])];
            if (ta < 9 || tb < 9 || a.len - ta < 9 || b.len - tb < 9 || Math.abs(a.point(ta)[1] - b.point(tb)[1]) > 0.6) continue;
            const [u, v] = [a.dir(ta), b.dir(tb)];
            const turn = Math.atan2(cross(u[0], u[1], v[0], v[1]), u[0] * v[0] + u[1] * v[1]);
            if (Math.abs(turn) < 0.6 || Math.abs(turn) > 2.3 || (turn > 0 ? a.right || b.right : a.left || b.left)) continue;
            const r = Math.min(8 * Math.tan(Math.abs(turn) / 2), 9);
            this.link(a, ta - r, b, tb + r, false);
          }
        }
      }
    }
  }

  /** Trace un passage et le garde s'il reste sur la chaussée. */
  private link(from: Lane, out: number, to: Lane, into: number, merge: boolean, rough = false): Link | null {
    let [u, v] = [from.dir(out), to.dir(into)];
    const turn = Math.atan2(cross(u[0], u[1], v[0], v[1]), u[0] * v[0] + u[1] * v[1]);
    let [b, a] = [from.point(out), to.point(into)];
    if (Math.abs(turn) >= 0.5 && !rough) {
      // un virage trop serré commence un peu avant le carrefour, et finit un peu après
      const [p, q] = reach(b, u, a, v);
      const want = 7.5 * Math.tan(Math.abs(turn) / 2);
      const ease = (have: number, room: number): number => clamp(want - have, 0, Math.min(6.5 + Math.max(0, -have), room));
      const [e, f] = [out > from.len - 0.01 ? ease(p, 0.4 * from.len) : 0, into < 0.01 ? ease(q, 0.4 * to.len) : 0];
      (out -= e), (into += f);
      [b, a, u, v] = [from.point(out), to.point(into), from.dir(out), to.dir(into)];
    }
    const curve = bow(b, u, a, v);
    let off = 0;
    curve.forEach((p, i) => {
      const h = this.soil!.height(p[0], p[2], p[1]);
      if (h === null || Math.abs(h - p[1]) > 1.2) off++;
      else curve[i] = [p[0], h, p[2]];
    });
    if (!rough && off > 0.1 * curve.length + (merge ? 3 : 1) && (this.strict || merge)) return null;
    let len = 0;
    for (let i = 1; i < curve.length; i++) len += gap(curve[i], curve[i - 1]);
    const l: Link = { id: this.links.length, from, out, to, into, turn, curve, len, merge, ...(rough ? { rough } : {}) };
    this.links.push(l);
    from.exits.push(l);
    to.entries++;
    return l;
  }

  /** Voie d'en face, à la même hauteur de la rue ; `null` si elle est à sens unique. */
  facing(l: Lane, t: number): { lane: Lane; t: number } | null {
    if (!l.rule.back) return null;
    const [p, u] = [l.point(t), l.dir(t)];
    let best: { lane: Lane; t: number; d: number } | null = null;
    for (const q of this.around(p[0], p[1], p[2], 16, 1.5)) {
      if (q.lane.kind !== l.kind || (best && q.d >= best.d)) continue;
      const [v, e] = [q.lane.dir(q.t), q.lane.point(q.t)];
      if (u[0] * v[0] + u[1] * v[1] < -0.85 && cross(u[0], u[1], e[0] - p[0], e[2] - p[2]) < 0) best = q;
    }
    return best;
  }

  /**
   * Le plan ne doit laisser personne en plan. Une rue qui ne mène nulle part, ou que rien n'amène, est reliée à ce qui s'ouvre devant elle, même si le
   * dessin du carrefour ne se lit pas ; puis chaque quartier resté à part est raccordé au reste par ses deux bouts les plus proches.
   */
  private mend(): void {
    for (const l of this.lanes) {
      if (!l.exits.length && !this.bridge(l, true, 45, null)) this.bridge(l, true, 130, null);
      if (!l.entries && !this.bridge(l, false, 45, null)) this.bridge(l, false, 130, null);
    }
    for (let turn = 0; turn < 3; turn++) {
      const home = this.districts();
      const size = new Map<number, number>();
      for (const l of this.lanes) size.set(home[l.id], (size.get(home[l.id]) ?? 0) + l.len);
      const [main] = [...size].sort((a, b) => b[1] - a[1])[0] ?? [0];
      let made = 0;
      for (const d of size.keys()) {
        if (d === main) continue;
        const inside = (q: Lane): boolean => home[q.id] === d;
        const list = this.lanes.filter(inside);
        for (const leaving of [true, false]) if (list.some((l) => this.bridge(l, leaving, 110, (q) => !inside(q)))) made++;
      }
      if (!made) break;
    }
  }
  /** Quartier de chaque voie : deux voies y sont ensemble si l'on passe de l'une à l'autre, demi-tours compris. */
  private districts(): number[] {
    const up = this.lanes.map((_, i) => i);
    const at = new Map(this.lanes.map((l, i) => [l, i]));
    const root = (i: number): number => {
      while (up[i] !== i) i = up[i] = up[up[i]];
      return i;
    };
    const tie = (a: Lane, b: Lane): void => void (up[root(at.get(a)!)] = root(at.get(b)!));
    for (const l of this.links) tie(l.from, l.to);
    for (const l of this.lanes) {
      if (l.right) tie(l, l.right);
      const o = this.facing(l, l.len / 2);
      if (o) tie(l, o.lane);
    }
    const out: number[] = [];
    this.lanes.forEach((l, i) => (out[l.id] = root(i)));
    return out;
  }
  /** Relie un bout de voie au meilleur départ (ou à la meilleure arrivée) qu'il a devant lui. @param ok voies permises. */
  private bridge(l: Lane, leaving: boolean, far: number, ok: ((q: Lane) => boolean) | null): boolean {
    const tip = leaving ? l.p[l.p.length - 1] : l.p[0];
    const u = l.dir(leaving ? l.len : 0);
    let best: { q: Lane; t: number; cost: number } | null = null;
    const weigh = (q: Lane, t: number): void => {
      if (q === l || (ok && !ok(q)) || l.beside().some((b) => b.lane === q)) return;
      const [e, v] = [q.point(t), q.dir(t)];
      const d = Math.hypot(e[0] - tip[0], e[2] - tip[2]);
      if (d < 1 || d > far || Math.abs(e[1] - tip[1]) > 1.2 + 0.12 * d) return;
      const turn = Math.abs(Math.atan2(cross(u[0], u[1], v[0], v[1]), u[0] * v[0] + u[1] * v[1]));
      const tight = sharp(leaving ? bow(tip, u, e, v) : bow(e, v, tip, u));
      if (turn > 2.5 || tight > 0.24) return;
      const cost = d + 14 * turn + 60 * Math.max(0, tight - 0.12);
      if (!best || cost < best.cost) best = { q, t, cost };
    };
    const n = Math.ceil(far / CELL);
    const [a0, b0] = [Math.floor(tip[0] / CELL), Math.floor(tip[2] / CELL)];
    const seen = new Set<Lane>();
    for (let a = a0 - n; a <= a0 + n; a++)
      for (let b = b0 - n; b <= b0 + n; b++)
        for (const [q] of this.index.get(a * 4096 + b) ?? []) {
          if (seen.has(q)) continue;
          seen.add(q);
          weigh(q, leaving ? 0 : q.len);
          // le côté d'une rue fait aussi l'affaire
          const g = q.near(tip[0] + (leaving ? 9 : -9) * u[0], tip[2] + (leaving ? 9 : -9) * u[1]);
          for (const t of leaving ? [g.t, g.t + 9] : [g.t, g.t - 9]) if (t > 6 && t < q.len - 6) weigh(q, t);
        }
    const b = best as { q: Lane; t: number } | null;
    if (!b) return false;
    return !!(leaving ? this.link(l, l.len, b.q, b.t, b.t > 0, true) : this.link(b.q, b.t, l, 0, b.t < b.q.len, true));
  }

  /** À chaque bout de rue son feu : celui qui regarde les voitures qui en viennent, mât à leur droite. */
  private light(): void {
    // leur cap est pris tel quel, sauf s'il en laisse plusieurs sans rue à commander et qu'un quart de tour les place tous
    const counts = [0, Math.PI / 2, Math.PI, -Math.PI / 2].map((twist) => ({ twist, n: this.aim(twist, false) }));
    const best = counts.reduce((a, b) => (b.n > a.n + 0.08 * this.signals.length ? b : a));
    this.aim((this.twist = best.twist), true);
  }
  /** @returns nombre de feux qui commandent une rue avec ce cap. */
  private aim(twist: number, keep: boolean): number {
    const ends = this.lanes.filter((l) => l.rule.stop > 0 && l.exits.length);
    const score = new Map<Lane, number>();
    let used = 0;
    this.signals.forEach((s, n) => {
      const u = [-Math.sin(s.rot + twist), -Math.cos(s.rot + twist)];
      let best: { l: Lane; ahead: number }[] = [];
      for (const l of ends) {
        const b = l.p[l.p.length - 1];
        const [dx, dz] = [s.x - b[0], s.z - b[2]];
        if (Math.abs(dx) > 50 || Math.abs(dz) > 50) continue;
        const d = l.dir(l.len);
        const ahead = dx * d[0] + dz * d[1];
        const side = cross(d[0], d[1], dx, dz);
        if (d[0] * u[0] + d[1] * u[1] < 0.9 || ahead < -9 || ahead > 46 || side < 0.3 || side > 17) continue;
        best.push({ l, ahead });
      }
      // le bout de rue le plus proche, et toutes ses voies
      const near = Math.min(...best.map((q) => q.ahead));
      best = best.filter((q) => q.ahead < near + 6);
      if (best.length) used++;
      if (!keep) return;
      for (const { l, ahead } of best) {
        if (Math.abs(ahead) >= (score.get(l) ?? Infinity)) continue;
        score.set(l, Math.abs(ahead));
        l.light = n;
        this.footing[n] = l.p[l.p.length - 1][1];
      }
    });
    return used;
  }
}

/** Coupe d'un triangle par la ligne « en travers = c » : deux points, chacun avec sa position le long de la rue. */
function slice(v: readonly number[], p: Float32Array, r: Float32Array, c: number): number[] | null {
  const out: number[] = [];
  for (let e = 0; e < 3 && out.length < 8; e++) {
    let [i, j] = [v[e], v[(e + 1) % 3]];
    let [d, f] = [r[4 * i] - c, r[4 * j] - c];
    if (d < 0 === f < 0) continue;
    // toujours du côté négatif au positif : deux triangles voisins trouvent exactement le même point
    if (d > f) [i, j, d, f] = [j, i, f, d];
    const k = -d / (f - d);
    for (let q = 0; q < 3; q++) out.push(p[3 * i + q] + (p[3 * j + q] - p[3 * i + q]) * k);
    out.push(r[4 * i + 1] + (r[4 * j + 1] - r[4 * i + 1]) * k);
  }
  return out.length === 8 ? out : null;
}
const gap = (a: P3, b: P3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Moins de points, même tracé à deux centimètres près. */
function tidy(p: P3[]): P3[] {
  const q = p.filter((a, i) => !i || i === p.length - 1 || gap(a, p[i - 1]) > 0.05);
  const keep = new Uint8Array(q.length);
  keep[0] = keep[q.length - 1] = 1;
  const todo: [number, number][] = [[0, q.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop()!;
    let [far, at] = [0.02, -1];
    const d = [q[b][0] - q[a][0], q[b][1] - q[a][1], q[b][2] - q[a][2]];
    const L = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
    for (let i = a + 1; i < b; i++) {
      const k = clamp(((q[i][0] - q[a][0]) * d[0] + (q[i][1] - q[a][1]) * d[1] + (q[i][2] - q[a][2]) * d[2]) / L, 0, 1);
      const e = gap(q[i], [q[a][0] + d[0] * k, q[a][1] + d[1] * k, q[a][2] + d[2] * k]);
      if (e > far) (far = e), (at = i);
    }
    if (at < 0) continue;
    keep[at] = 1;
    todo.push([a, at], [at, b]);
  }
  return q.filter((_, i) => keep[i]);
}

/** Distances de chacun des deux bouts au croisement de leurs directions. */
function reach(b: P3, u: readonly number[], a: P3, v: readonly number[]): [number, number] {
  const s = cross(u[0], u[1], v[0], v[1]);
  const [dx, dz] = [a[0] - b[0], a[2] - b[2]];
  return [cross(dx, dz, v[0], v[1]) / s, cross(u[0], u[1], dx, dz) / s];
}
function meetAt(a: P3, b: P3, c: P3, d: P3): [number, number] | null {
  const [ux, uz, vx, vz] = [b[0] - a[0], b[2] - a[2], d[0] - c[0], d[2] - c[2]];
  const s = cross(ux, uz, vx, vz);
  if (Math.abs(s) < 1e-9) return null;
  const k = cross(c[0] - a[0], c[2] - a[2], vx, vz) / s;
  const q = cross(c[0] - a[0], c[2] - a[2], ux, uz) / s;
  return k >= 0 && k < 1 && q >= 0 && q < 1 ? [k, q] : null;
}

/** Courbure la plus forte d'un tracé (1/m), mesurée sur trois mètres environ. */
export function sharp(p: readonly P3[]): number {
  let most = 0;
  for (let i = 0, a = 0, b = 0; i < p.length; i++) {
    while (a < i && Math.hypot(p[i][0] - p[a + 1][0], p[i][2] - p[a + 1][2]) > 1.5) a++;
    b = Math.max(b, i);
    while (b < p.length - 1 && Math.hypot(p[b][0] - p[i][0], p[b][2] - p[i][2]) < 1.5) b++;
    const [ux, uz, vx, vz] = [p[i][0] - p[a][0], p[i][2] - p[a][2], p[b][0] - p[i][0], p[b][2] - p[i][2]];
    const d = (Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2;
    if (a < i && b > i && d > 0.5) most = Math.max(most, Math.abs(Math.atan2(cross(ux, uz, vx, vz), ux * vx + uz * vz)) / d);
  }
  return most;
}

/** Trajectoire d'un bout de voie à l'autre : ligne droite puis arc de cercle pour tourner, raccord doux sinon. Un point par mètre. */
export function bow(b: P3, u: readonly number[], a: P3, v: readonly number[]): P3[] {
  const turn = Math.atan2(cross(u[0], u[1], v[0], v[1]), u[0] * v[0] + u[1] * v[1]);
  const far = Math.hypot(a[0] - b[0], a[2] - b[2]);
  const out: P3[] = [];
  const lift = (k: number): number => b[1] + (a[1] - b[1]) * k;
  if (Math.abs(turn) > 0.35) {
    const [p, q] = reach(b, u, a, v);
    if (p > 1.5 && q > 1.5) {
      const t = Math.min(p, q);
      const r = t / Math.tan(Math.abs(turn) / 2);
      const way = Math.sign(turn);
      // centre du virage, à droite ou à gauche de la direction d'arrivée
      const [sx, sz] = [b[0] + u[0] * (p - t), b[2] + u[1] * (p - t)];
      const [cx, cz] = [sx - u[1] * way * r, sz + u[0] * way * r];
      const arc = r * Math.abs(turn);
      const all = p - t + arc + (q - t);
      const n = Math.max(2, Math.ceil(all));
      for (let i = 0; i <= n; i++) {
        const s = (all * i) / n;
        if (s <= p - t) out.push([b[0] + u[0] * s, lift(s / all), b[2] + u[1] * s]);
        else if (s >= p - t + arc) {
          const e = all - s;
          out.push([a[0] - v[0] * e, lift(s / all), a[2] - v[1] * e]);
        } else {
          const g = ((s - p + t) / r) * way;
          const [ex, ez] = [sx - cx, sz - cz];
          out.push([cx + ex * Math.cos(g) - ez * Math.sin(g), lift(s / all), cz + ex * Math.sin(g) + ez * Math.cos(g)]);
        }
      }
      return out;
    }
  }
  const n = Math.max(2, Math.ceil(far));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const [h0, h1, h2, h3] = [2 * t ** 3 - 3 * t * t + 1, t ** 3 - 2 * t * t + t, -2 * t ** 3 + 3 * t * t, t ** 3 - t * t];
    out.push([h0 * b[0] + h1 * u[0] * far + h2 * a[0] + h3 * v[0] * far, lift(t), h0 * b[2] + h1 * u[1] * far + h2 * a[2] + h3 * v[1] * far]);
  }
  return out;
}
