import type { Color, Other } from './driver';
import type { Network } from './survey';

type Point = readonly [x: number, y: number, z: number];
type Reader = (car: object) => Point | null;
interface Track {
  p: Point;
  at: number;
  vx: number;
  vz: number;
  hx: number;
  hz: number;
}

const num = (q: unknown): q is number => typeof q === 'number' && Number.isFinite(q);
/** Un point rangé d'une façon ou d'une autre : objet, liste, ou corps du moteur physique. */
function pointOf(q: unknown): Point | null {
  if (typeof q !== 'object' || q === null) return null;
  const { x, y, z } = q as { x?: unknown; y?: unknown; z?: unknown };
  if (num(x) && num(z)) return [x, num(y) ? y : NaN, z];
  if ((Array.isArray(q) || ArrayBuffer.isView(q)) && (q as ArrayLike<unknown>).length === 3) {
    const a = q as ArrayLike<unknown>;
    return num(a[0]) && num(a[1]) && num(a[2]) ? [a[0], a[1], a[2]] : null;
  }
  const { translation } = q as { translation?: unknown };
  return typeof translation === 'function' ? pointOf((translation as () => unknown).call(q)) : null;
}

/**
 * Les autres voitures. Leur liste vient de la circulation du jeu ; où chacune range sa place se reconnaît à l'usage : c'est un point qui se trouve sur une
 * voie et qui avance sans sauter. Leur vitesse se mesure d'une image à l'autre, comme à l'œil.
 */
export class Others {
  list: Other[] = [];
  /** Nom de l'endroit où la place a été trouvée, pour le diagnostic ; vide tant qu'elle est cherchée. */
  found = '';
  private reader: Reader | null = null;
  private readonly trials = new Map<string, { read: Reader; was: Map<object, Point>; near: number; seen: number; moved: number; jumped: number; on: number; off: number }>();
  private readonly tracks = new Map<object, Track>();
  private clock = 0;
  private last = -1;
  private since = -99;

  constructor(private readonly cars: () => readonly object[], private readonly net: Network, private readonly light: (n: number) => Color | null) {}

  /** La place trouvée était fausse : on cherche de nouveau, en s'aidant de ce que le radar voit. */
  forget(): void {
    if (!this.reader || this.clock - this.since < 6) return;
    this.reader = null;
    this.found = '';
    this.list = [];
    this.trials.clear();
    this.since = this.clock;
  }

  /** @param me place de ma voiture. @param seen voitures que le radar voit : la bonne place est celle qui tombe dessus. */
  update(dt: number, me: { x: number; y: number; z: number }, seen: readonly { x: number; z: number }[] = []): void {
    this.clock += dt;
    if (!(dt > 0) || this.clock - this.last < 0.07) return;
    const gap = this.clock - this.last;
    this.last = this.clock;
    const cars = this.cars();
    if (!this.reader) this.learn(cars, gap, seen);
    const { reader } = this;
    this.list = [];
    if (!reader) return;
    for (const car of cars) {
      const p = reader(car);
      if (!p || Math.abs(p[0] - me.x) > 130 || Math.abs(p[2] - me.z) > 130 || Math.abs(p[1] - me.y) > 40) {
        this.tracks.delete(car);
        continue;
      }
      const t = this.tracks.get(car);
      const [x, z] = [p[0], p[2]];
      if (!t || this.clock - t.at > 0.5 || Math.hypot(x - t.p[0], z - t.p[2]) > 70 * (this.clock - t.at)) {
        this.tracks.set(car, { p, at: this.clock, vx: 0, vz: 0, hx: 0, hz: 0 });
        continue;
      }
      const k = 1 / (this.clock - t.at);
      t.vx += ((x - t.p[0]) * k - t.vx) * 0.55;
      t.vz += ((z - t.p[2]) * k - t.vz) * 0.55;
      t.p = p;
      t.at = this.clock;
      // un objet au même endroit que moi, c'est moi
      if (Math.hypot(x - me.x, z - me.z) < 0.6) continue;
      const y = Number.isNaN(p[1]) ? me.y : p[1];
      const u = Math.hypot(t.vx, t.vz);
      if (u > 0.8) (t.hx = t.vx / u), (t.hz = t.vz / u);
      else if (!t.hx && !t.hz) {
        // arrêtée depuis qu'on la voit : elle est tournée comme sa voie
        const on = this.net.around(x, y, z, 2).sort((a, b) => a.d - b.d)[0] as { lane: { dir(t: number): [number, number] }; t: number } | undefined;
        if (on) [t.hx, t.hz] = on.lane.dir(on.t);
      }
      this.list.push({ x, y, z, vx: t.vx, vz: t.vz, hx: t.hx, hz: t.hz, waits: false });
    }
  }

  /** Va-t-elle s'arrêter, ou l'est-elle déjà, à un feu rouge ? */
  waits({ x, y, z, vx, vz }: { x: number; y: number; z: number; vx: number; vz: number }): boolean {
    const u = Math.hypot(vx, vz);
    for (const { lane, t: at, d } of this.net.around(x, y, z, 1.8)) {
      if (d > 1.8 || lane.light < 0) continue;
      const v = lane.dir(at);
      if (u > 1 && v[0] * vx + v[1] * vz < 0.8 * u) continue;
      const room = lane.len - lane.rule.stop - at - 2;
      if (room > -1 && this.light(lane.light) === 'rouge' && u * u < 2 * 6 * Math.max(room, 0.5)) return true;
    }
    return false;
  }

  /** Quelques instants d'observation : quel point de chaque voiture la suit vraiment ? */
  private learn(cars: readonly object[], gap: number, refs: readonly { x: number; z: number }[]): void {
    if (!cars.length) return;
    if (!this.trials.size) {
      const add = (name: string, read: Reader): void => void this.trials.set(name, { read, was: new Map(), near: 0, seen: 0, moved: 0, jumped: 0, on: 0, off: 0 });
      const first = cars[0] as Record<string, unknown>;
      if (pointOf(first)) add('voiture', pointOf);
      for (const k of Object.keys(first)) {
        const q = first[k];
        if (pointOf(q)) add(k, (c) => pointOf((c as Record<string, unknown>)[k]));
        else if (typeof q === 'object' && q !== null && !Array.isArray(q) && !ArrayBuffer.isView(q)) for (const s of Object.keys(q).slice(0, 40)) if (pointOf((q as Record<string, unknown>)[s])) add(`${k}.${s}`, (c) => pointOf(((c as Record<string, Record<string, unknown> | undefined>)[k] ?? {})[s]));
      }
      return;
    }
    let least = Infinity;
    for (const t of this.trials.values()) {
      for (const c of cars.slice(0, 50)) {
        const p = t.read(c);
        const old = t.was.get(c);
        if (!p) continue;
        t.was.set(c, p);
        if (!old) continue;
        const d = Math.hypot(p[0] - old[0], p[2] - old[2]);
        t.seen++;
        if (d > 65 * gap) t.jumped++;
        else if (d > 0.3 * gap) t.moved++;
        if (refs.length) {
          // le radar voit une voiture exactement là, ou à quelques mètres seulement : ce point n'est alors que celui qu'elle vise
          const near = Math.min(...refs.map((r) => Math.hypot(r.x - p[0], r.z - p[2])));
          if (near < 1.3) t.on++;
          else if (near < 12) t.off++;
        }
        if (this.net.around(p[0], Number.isNaN(p[1]) ? 0 : p[1], p[2], 2.6, Number.isNaN(p[1]) ? 1e9 : 3).length) t.near++;
      }
      least = Math.min(least, t.seen);
    }
    if (least < 60 || this.clock < 0.8) return;
    const score = (t: { near: number; seen: number; moved: number; jumped: number; on: number; off: number }): number => t.near / t.seen + 0.6 * Math.min(1, (2 * t.moved) / t.seen) - (4 * t.jumped) / t.seen + (2 * (t.on - t.off)) / (t.on + t.off + 3);
    const [name, best] = [...this.trials].sort((a, b) => score(b[1]) - score(a[1]))[0];
    this.trials.forEach((t) => t.was.clear());
    if (best.near < 0.5 * best.seen) {
      // personne ne roule encore, ou la liste vient d'être refaite : on regarde de nouveau
      this.trials.clear();
      return;
    }
    this.reader = best.read;
    this.found = name;
    this.trials.clear();
  }
}
