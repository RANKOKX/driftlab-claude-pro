import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import type { Other } from './driver';
import { spot } from './helm';
import type { Way } from './route';

export type Kind = 'voiture' | 'camion' | 'passant' | 'deux-roues' | 'objet';
/** Un objet dont le radar connaît la forme. */
export interface Thing {
  /** Milieu, au ras du sol. */
  x: number;
  y: number;
  z: number;
  /** Vers où il est tourné. */
  hx: number;
  hz: number;
  /** Demi-longueur, demi-largeur, hauteur (m). */
  l: number;
  w: number;
  h: number;
  vx: number;
  vz: number;
  kind: Kind;
  /** Dernière fois qu'il a été vu (s). */
  at: number;
}
/** Ce qui gêne sur le trajet : de quand à quand, et de quel côté à quel côté (m depuis le milieu de la voie, positif vers la droite). */
export interface Bar {
  from: number;
  to: number;
  lo: number;
  hi: number;
  /** Une voiture ou un camion posé au milieu de la voie : peut-être un conducteur qui attend, et non un obstacle. */
  queue: boolean;
}

interface Hit {
  d: number;
  /** Objet touché, quand il a une forme simple. */
  thing: Thing | null;
  /** Il bouge. */
  moves: boolean;
}
type Ray = (from: THREE.Vector3, dir: THREE.Vector3, max: number) => Hit | null;

export interface Beams {
  /** Moteur physique du jeu. */
  physics: object;
  /** Distance libre telle que la caméra la mesure : sert si le moteur physique ne se laisse pas interroger directement. */
  clear: (from: THREE.Vector3, dir: THREE.Vector3, max: number) => number;
  /** Ce que la ville dessine et qui bouge, ou peut bouger. */
  group: () => THREE.Object3D;
}

const KEEP = 2.6;
const MOST = 2600;
/** Hauteurs (m au-dessus de la route) où un objet touche la voiture. */
const [LOW, HIGH] = [0.2, 1.75];
/** Secteurs autour de la voiture pour les distances de manœuvre : 0 droit devant, puis dans le sens des aiguilles d'une montre. */
export const SECTORS = 24;

/** Taille d'un objet, et donc ce qu'il est sans doute. */
function kindOf(l: number, w: number, h: number): Kind {
  if (l > 1.5 && l < 2.9 && w > 0.66 && w < 1.3 && h > 0.9 && h < 2.6) return 'voiture';
  if (l >= 2.9 && l < 8 && w > 0.8 && w < 1.6 && h > 1.6 && h < 4.5) return 'camion';
  if (l < 0.5 && w < 0.5 && h > 1.3 && h < 2.2) return 'passant';
  if (l > 0.7 && l < 1.4 && w < 0.5 && h > 0.8 && h < 2) return 'deux-roues';
  return 'objet';
}

/**
 * Radar 3D. Il envoie des rayons tout autour de la voiture, à plusieurs hauteurs, et garde en mémoire les points durs qu'ils touchent : murs, poteaux,
 * barrières, voitures garées, tout ce contre quoi on peut se cogner. Il lit aussi les véhicules et les passants que la ville dessine, pour ceux que le
 * moteur physique ne connaît pas. Le pilote automatique, la caméra de recul et les bips regardent tous par lui.
 */
export class Radar {
  clock = 0;
  /** Points durs des dernières secondes, rangés en rond : le plus ancien cède sa place. */
  readonly n = MOST;
  readonly x = new Float32Array(MOST);
  readonly y = new Float32Array(MOST);
  readonly z = new Float32Array(MOST);
  readonly seen = new Float32Array(MOST).fill(-1e6);
  private head = 0;
  /** Objets qui ont une forme : vus par les rayons, ou lus dans le dessin. */
  readonly things = new Map<object | number, Thing>();
  /** Distance libre depuis la tôle dans chaque secteur (m) ; `RANGE` s'il n'y a rien. */
  readonly near = new Float32Array(SECTORS).fill(Infinity);
  /** D'où viennent ses mesures, pour le diagnostic. */
  source = '';
  rays = 0;
  private ray: Ray | null = null;
  private beam = 0;
  private drawnAt = -1;
  private nearAt = -1;
  private readonly boxes = new Map<THREE.BufferGeometry, THREE.Box3 | null>();
  private readonly from = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly right = new THREE.Vector3();

  constructor(private readonly o: Beams) {}

  /** Autre voiture, ou autre endroit : plus rien de ce qu'il a vu ne compte. */
  clear(): void {
    this.seen.fill(-1e6);
    this.things.clear();
    this.near.fill(Infinity);
    this.ray = null;
  }

  /**
   * Un tour de radar. @param dt temps simulé (s). @param rays rayons permis pendant cette image. @param back la voiture recule : il regarde surtout derrière.
   * @param cars circulation déjà reconnue : ces voitures-là ne sont pas comptées deux fois.
   */
  update(dt: number, v: Vehicle, rays: number, back: boolean, cars: readonly Other[]): void {
    this.clock += dt;
    this.ray ??= this.tune(v);
    this.rays = 0;
    this.sweep(v, rays, back);
    if (this.clock - this.drawnAt > 0.14) {
      this.read(v, cars);
      this.drawnAt = this.clock;
    }
    for (const [k, t] of this.things) if (this.clock - t.at > (Math.hypot(t.vx, t.vz) > 0.4 ? 0.5 : KEEP)) this.things.delete(k);
    if (this.clock - this.nearAt > 0.06) {
      this.round(v);
      this.nearAt = this.clock;
    }
  }

  // ---------------------------------------------------------------- rayons

  /** Le moteur physique dit ce que le rayon touche et comment la surface est tournée ; sinon, la mesure de la caméra suffit à savoir s'il y a un mur. */
  private tune(v: Vehicle): Ray {
    const { physics, clear } = this.o;
    const world = Reflect.get(physics, 'world') as { castRayAndGetNormal?: (...a: unknown[]) => unknown } | undefined;
    const own = (Reflect.get(v, 'body') ?? Reflect.get(physics, 'excluded')) as object | undefined;
    const has = (q: unknown, k: string): q is Record<string, () => never> => typeof q === 'object' && q !== null && typeof (q as Record<string, unknown>)[k] === 'function';
    if (typeof world?.castRayAndGetNormal === 'function') {
      try {
        const cast = (from: THREE.Vector3, dir: THREE.Vector3, max: number): unknown => {
          // 8 : les zones invisibles, qui ne servent qu'à savoir où l'on est, ne comptent pas
          return world.castRayAndGetNormal!({ origin: { x: from.x, y: from.y, z: from.z }, dir: { x: dir.x, y: dir.y, z: dir.z } }, max, true, 8, undefined, undefined, has(own, 'translation') ? own : undefined);
        };
        cast(this.from.copy(v.ch.pos).setY(v.ch.pos.y + 30), this.dir.set(0, 1, 0), 1);
        this.source = 'moteur physique';
        return (from, dir, max) => {
          const h = cast(from, dir, max) as { timeOfImpact?: number; toi?: number; normal?: { x: number; y: number; z: number }; collider?: unknown } | null;
          const d = h?.timeOfImpact ?? h?.toi;
          if (!h || d === undefined) return null;
          // le sol, une rampe : on roule dessus
          if (Math.abs(h.normal?.y ?? 0) > 0.55) return null;
          return { d, ...this.shape(h.collider, d, from, dir) };
        };
      } catch {
        // moteur d'une autre version : on s'en passe
      }
    }
    this.source = 'rayons de la caméra';
    return (from, dir, max) => {
      const d = clear(from, dir, max);
      if (d >= max - 0.01) return null;
      // un peu plus haut, le rayon va-t-il bien plus loin ? Alors ce n'est que la pente de la route
      from.y += 0.3;
      const up = clear(from, dir, max);
      from.y -= 0.3;
      return up > d + 0.6 && d > 1.2 ? null : { d, thing: null, moves: false };
    };
  }

  /** Forme de l'objet touché, si c'est une boîte ou un cylindre d'une taille raisonnable ; un immeuble ou une glissière restent des points. */
  private shape(c: unknown, d: number, from: THREE.Vector3, dir: THREE.Vector3): { thing: Thing | null; moves: boolean } {
    try {
      const q = c as { handle?: number; halfExtents?: () => Partial<THREE.Vector3> | null; radius?: () => number; halfHeight?: () => number; translation?: () => THREE.Vector3; rotation?: () => THREE.Quaternion; parent?: () => { linvel?: () => THREE.Vector3; isFixed?: () => boolean } | null };
      const body = q.parent?.() ?? null;
      const u = body && !body.isFixed?.() ? body.linvel?.() : null;
      const moves = !!u && Math.hypot(u.x, u.z) > 0.3;
      const e = q.halfExtents?.();
      const r = e ? 0 : (q.radius?.() ?? 0);
      const [hx, hy, hz] = e ? [e.x ?? 0, e.y ?? 0, e.z ?? 0] : [r, (q.halfHeight?.() ?? 0) + r, r];
      const p = q.translation?.();
      const t = q.rotation?.();
      if (!p || !t || q.handle === undefined || !(hx > 0) || !(hz > 0) || Math.max(hx, hz) > 7 || hy > 4) return { thing: null, moves };
      // vers où il est tourné : son grand côté, à plat
      const long = hx >= hz;
      const ax = long ? 1 - 2 * (t.y * t.y + t.z * t.z) : 2 * (t.x * t.z + t.w * t.y);
      const az = long ? 2 * (t.x * t.z - t.w * t.y) : 1 - 2 * (t.x * t.x + t.y * t.y);
      const n = Math.hypot(ax, az);
      if (n < 0.5) return { thing: null, moves }; // couché ou debout sur un bout : les points suffisent
      let [fx, fz] = [ax / n, az / n];
      const fast = u ? Math.hypot(u.x, u.z) : 0;
      if (u && fast > 0.5 && fx * u.x + fz * u.z < 0) [fx, fz] = [-fx, -fz];
      const [l, w, h] = [long ? hx : hz, long ? hz : hx, 2 * hy];
      const old = this.things.get(q.handle);
      const thing: Thing = Object.assign(old ?? ({} as Thing), { x: p.x, y: p.y - hy, z: p.z, hx: fx, hz: fz, l, w, h, vx: u?.x ?? 0, vz: u?.z ?? 0, kind: kindOf(l, w, h), at: this.clock });
      // un rayon qui s'arrête loin de cette boîte a touché une autre pièce du même objet
      const [gx, gz] = [from.x + dir.x * d - p.x, from.z + dir.z * d - p.z];
      if (Math.abs(gx * fx + gz * fz) > l + 0.3 || Math.abs(fx * gz - fz * gx) > w + 0.3) return { thing: null, moves };
      this.things.set(q.handle, thing);
      return { thing, moves };
    } catch {
      return { thing: null, moves: false };
    }
  }

  private keep(x: number, y: number, z: number): void {
    const i = this.head;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.seen[i] = this.clock;
    this.head = (i + 1) % MOST;
  }
  /** Lance un rayon et retient ce qu'il touche. @returns distance parcourue. */
  private shoot(max: number): number {
    const { from, dir } = this;
    this.rays++;
    const hit = this.ray!(from, dir, max);
    if (!hit || hit.d < 0.02) return max;
    // ce qui bouge est suivi comme un objet : ses points traîneraient derrière lui
    if (!hit.moves && !hit.thing) this.keep(from.x + dir.x * hit.d, from.y + dir.y * hit.d, from.z + dir.z * hit.d);
    return hit.d;
  }

  /** Rayons tout autour, jamais deux fois au même endroit : en une seconde, l'image est dense. */
  private sweep(v: Vehicle, rays: number, back: boolean): void {
    const { pos, fwd } = v.ch;
    const { front, rear, side } = v.plan.reach;
    const ground = pos.y - v.spec.cgHeight;
    this.right.set(-fwd.z, 0, fwd.x).normalize();
    for (let i = 0; i < rays; i++) {
      const b = ++this.beam;
      // trois rayons sur cinq regardent du côté où l'on va
      const turn = ((b * 0.61803398875) % 1) * 2 - 1;
      const focus = b % 5 < 3;
      const a = focus ? (back ? Math.PI : 0) + turn * (back ? 1.1 : 0.65) : turn * Math.PI;
      const [ca, sa] = [Math.cos(a), Math.sin(a)];
      const [half, mid] = [(front + rear) / 2, (front - rear) / 2];
      const edge = Math.min(half / Math.max(Math.abs(ca), 1e-3), side / Math.max(Math.abs(sa), 1e-3)) + 0.05;
      const up = 0.3 + 0.95 * ((b * 0.7548776662) % 1) ** 1.4;
      this.dir.copy(fwd).multiplyScalar(ca).addScaledVector(this.right, sa).normalize();
      this.from.set(pos.x, ground + up, pos.z).addScaledVector(fwd, mid).addScaledVector(this.dir, edge);
      this.shoot(focus ? (back ? 12 : 30) : 14);
    }
  }

  /**
   * Regarde le long du trajet, sur toute la largeur de la voiture. @param aside où passera son milieu, à chaque distance. @param half demi-largeur à voir.
   */
  along(w: Way, s: number, nose: number, reach: number, half: number, aside: (s: number) => number, lines: number): void {
    if (!this.ray) return;
    for (let i = 0; i < lines; i++) {
      const b = ++this.beam;
      const side = (((b * 0.61803398875) % 1) * 2 - 1) * half;
      const up = 0.3 + 0.9 * ((b * 0.7548776662) % 1);
      const at = (d: number, out: THREE.Vector3): boolean => {
        const k = s + nose + d;
        const j = Math.min(Math.floor(k), w.n - 2);
        const [ux, uz] = [w.x[j + 1] - w.x[j], w.z[j + 1] - w.z[j]];
        const f = clamp(k - j, 0, 1);
        const e = side + aside(k);
        out.set(w.x[j] + ux * f - uz * e, w.y[j] + (w.y[j + 1] - w.y[j]) * f + up, w.z[j] + uz * f + ux * e);
        return k < w.n - 1;
      };
      at(0.1, this.from);
      for (let d = 0.1, step = 9; d < reach; d += step) {
        // des regards d'autant plus courts que ça tourne : tout droit, ils couperaient le coin
        const bend = Math.abs(w.k[Math.min(Math.round(s + nose + d + 3), w.n - 1)]);
        step = clamp(1.6 / Math.sqrt(Math.max(bend, 1e-4)), 3, reach > 45 ? 16 : 9);
        if (!at(d + step, this.dir)) break;
        this.dir.sub(this.from);
        const far = this.dir.length();
        if (far < 0.4) break;
        this.dir.divideScalar(far);
        if (this.shoot(far) < far - 0.02) break;
        this.from.addScaledVector(this.dir, far);
      }
    }
  }

  // ---------------------------------------------------------------- lecture du dessin

  /** Véhicules et passants que la ville dessine près d'ici, d'après la taille de ce qui est dessiné. */
  private read(v: Vehicle, cars: readonly Other[]): void {
    const { pos } = v.ch;
    const ground = pos.y - v.spec.cgHeight;
    const gap = this.clock - this.drawnAt;
    this.o.group().traverse((o) => {
      const m = o as THREE.InstancedMesh;
      if (!m.isInstancedMesh || !m.visible || !m.count || m.count > 6000) return;
      let box = this.boxes.get(m.geometry);
      if (box === undefined) {
        m.geometry.boundingBox ?? m.geometry.computeBoundingBox();
        box = m.geometry.boundingBox?.clone() ?? null;
        const e = box && !box.isEmpty() ? box.getSize(new THREE.Vector3()) : null;
        // à sa taille d'origine ou presque : ni un halo, ni une ombre, ni un bouquet d'arbres
        if (!e || e.y < 0.5 || e.y > 5 || Math.max(e.x, e.z) > 16 || Math.max(e.x, e.z) < 0.25) box = null;
        this.boxes.set(m.geometry, box);
      }
      if (!box) return;
      const a = m.instanceMatrix.array;
      const w = m.matrixWorld.elements;
      const plain = w[12] === 0 && w[13] === 0 && w[14] === 0 && w[0] === 1 && w[5] === 1;
      for (let i = 0; i < m.count; i++) {
        const k = 16 * i;
        let [x, y, z] = [a[k + 12], a[k + 13], a[k + 14]];
        let [xx, xz, zx, zz, tall] = [a[k], a[k + 2], a[k + 8], a[k + 10], a[k + 5]];
        if (!plain) {
          const g = MAT.fromArray(a as unknown as number[], k).premultiply(m.matrixWorld).elements;
          [x, y, z, xx, xz, zx, zz, tall] = [g[12], g[13], g[14], g[0], g[2], g[8], g[10], g[5]];
        }
        if (Math.abs(x - pos.x) > 55 || Math.abs(z - pos.z) > 55 || Math.abs(y - ground) > 9) continue;
        const [sx, sz] = [Math.hypot(xx, xz), Math.hypot(zx, zz)];
        if (sx < 0.2 || sz < 0.2 || tall < 0.2) continue;
        const [mx, mz] = [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2];
        const [ex, ez] = [((box.max.x - box.min.x) / 2) * sx, ((box.max.z - box.min.z) / 2) * sz];
        const long = ex >= ez;
        const [l, half, h] = [Math.max(ex, ez), Math.min(ex, ez), (box.max.y - box.min.y) * tall];
        const kind = kindOf(l, half, h);
        if (kind === 'objet') continue;
        const [cx, cz] = [x + xx * mx + zx * mz, z + xz * mx + zz * mz];
        if (Math.hypot(cx - pos.x, cz - pos.z) < 1.2) continue;
        const [hx, hz] = long ? [xx / sx, xz / sx] : [zx / sz, zz / sz];
        const id = this.ident(m, i);
        const old = this.things.get(id);
        const t: Thing = old ?? { x: cx, y: 0, z: cz, hx, hz, l, w: half, h, vx: 0, vz: 0, kind, at: 0 };
        if (old && gap > 0.02 && gap < 1) {
          const [ux, uz] = [(cx - old.x) / gap, (cz - old.z) / gap];
          // une place reprise par une autre voiture saute d'un bout à l'autre de la rue
          const jump = Math.hypot(ux, uz) > 45;
          (t.vx = jump ? 0 : t.vx + (ux - t.vx) * 0.6), (t.vz = jump ? 0 : t.vz + (uz - t.vz) * 0.6);
        }
        const back = hx * t.vx + hz * t.vz < -0.4;
        Object.assign(t, { x: cx, y: y + box.min.y * tall, z: cz, hx: back ? -hx : hx, hz: back ? -hz : hz, l, w: half, h, kind, at: this.clock });
        this.things.set(id, t);
      }
    });
    // la circulation reconnue dans la liste du jeu sert aussi à l'image, si rien d'autre ne la montre
    for (const c of cars) {
      let known = false;
      for (const t of this.things.values()) if ((t.x - c.x) ** 2 + (t.z - c.z) ** 2 < 4) known = true;
      if (known || (!c.hx && !c.hz)) continue;
      this.things.set(c, { x: c.x, y: c.y, z: c.z, hx: c.hx, hz: c.hz, l: 2.25, w: 0.92, h: 1.45, vx: c.vx, vz: c.vz, kind: 'voiture', at: this.clock - KEEP + 0.25 });
    }
  }
  private readonly ids = new WeakMap<object, object[]>();
  private ident(m: object, i: number): object {
    let list = this.ids.get(m);
    if (!list) this.ids.set(m, (list = []));
    return (list[i] ??= {});
  }

  // ---------------------------------------------------------------- ce qu'on en tire

  /** Distances de manœuvre, secteur par secteur, comptées depuis la tôle. */
  private round(v: Vehicle): void {
    const { near } = this;
    near.fill(Infinity);
    const put = (x: number, y: number, z: number): void => {
      const d = this.gap(v, x, y, z);
      if (d) near[d.sector] = Math.min(near[d.sector], d.far);
    };
    for (let i = 0; i < MOST; i++) if (this.clock - this.seen[i] < KEEP) put(this.x[i], this.y[i], this.z[i]);
    for (const t of this.things.values()) outline(t, (x, z) => put(x, t.y + Math.min(0.7, 0.6 * t.h), z));
  }
  /** Un point, vu de la voiture : dans quel secteur, et à combien de la tôle. */
  gap(v: Vehicle, x: number, y: number, z: number): { sector: number; far: number; f: number; r: number } | null {
    const { pos, fwd } = v.ch;
    const [dx, dz] = [x - pos.x, z - pos.z];
    if (Math.abs(dx) > 16 || Math.abs(dz) > 16) return null;
    const flat = Math.hypot(fwd.x, fwd.z) || 1;
    const [fx, fz] = [fwd.x / flat, fwd.z / flat];
    const { front, rear, side } = v.plan.reach;
    const [f, r] = [dx * fx + dz * fz, fx * dz - fz * dx];
    const up = y - (pos.y - v.spec.cgHeight) - f * (fwd.y / flat);
    if (up < LOW || up > HIGH) return null;
    const [out, over] = [Math.max(f - front, -rear - f, 0), Math.max(Math.abs(r) - side, 0)];
    const a = Math.atan2(r, f - (front - rear) / 2);
    return { sector: ((Math.round((a / (2 * Math.PI)) * SECTORS) % SECTORS) + SECTORS) % SECTORS, far: Math.hypot(out, over), f, r };
  }
  /** Place libre devant ou derrière, sur la largeur de la voiture (m). @param bend courbure de la route qu'elle suit, positive vers la droite. */
  free(v: Vehicle, back: boolean, bend = 0, margin = 0.15): number {
    const { front, rear, side } = v.plan.reach;
    let best = Infinity;
    const put = (x: number, y: number, z: number): void => {
      const d = this.gap(v, x, y, z);
      if (!d) return;
      const f = back ? -d.f - rear : d.f - front;
      const run = back ? -d.f : d.f;
      // en tournant, la voiture balaie un arc
      if (f > -0.4 && Math.abs(d.r - 0.5 * bend * run * run) < side + margin) best = Math.min(best, Math.max(f, 0));
    };
    for (let i = 0; i < MOST; i++) if (this.clock - this.seen[i] < KEEP) put(this.x[i], this.y[i], this.z[i]);
    for (const t of this.things.values()) outline(t, (x, z) => put(x, t.y + Math.min(0.7, 0.6 * t.h), z));
    return best;
  }

  /**
   * Obstacles immobiles sur le trajet, du plus proche au plus lointain. @param cars circulation : elle est suivie autrement, et n'est pas un obstacle.
   * @param wide jusqu'où regarder de part et d'autre du trajet (m).
   */
  bars(w: Way, from: number, to: number, wide: number, cars: readonly Other[]): Bar[] {
    const out: Bar[] = [];
    const a = clamp(Math.floor(from), 0, w.n - 1);
    const b = clamp(Math.ceil(to), 0, w.n - 1);
    if (b - a < 1) return out;
    const mid = (a + b) >> 1;
    const size = (b - a) / 2 + wide + 4;
    const place = (x: number, z: number): { s: number; off: number } | null => {
      if (Math.abs(x - w.x[mid]) > size || Math.abs(z - w.z[mid]) > size) return null;
      let [best, far] = [-1, (wide + 1.5) ** 2];
      for (let i = a; i <= b; i += 2) {
        const d = (w.x[i] - x) ** 2 + (w.z[i] - z) ** 2;
        if (d < far) (far = d), (best = i);
      }
      if (best < 0) return null;
      const q = spot(w, best, x, z, 2);
      return q.s <= a + 0.01 || q.s >= b - 0.01 || Math.abs(q.off) > wide ? null : q;
    };
    for (let i = 0; i < MOST; i++) {
      if (this.clock - this.seen[i] > KEEP) continue;
      const q = place(this.x[i], this.z[i]);
      if (!q) continue;
      const up = this.y[i] - w.y[Math.round(q.s)];
      if (up < LOW || up > HIGH) continue;
      // des points voisins forment un même obstacle
      const near = out.find((o) => !o.queue && q.s > o.from - 1 && q.s < o.to + 1 && q.off > o.lo - 0.6 && q.off < o.hi + 0.6);
      if (near) (near.from = Math.min(near.from, q.s)), (near.to = Math.max(near.to, q.s)), (near.lo = Math.min(near.lo, q.off)), (near.hi = Math.max(near.hi, q.off));
      else out.push({ from: q.s, to: q.s, lo: q.off, hi: q.off, queue: false });
    }
    for (const t of this.things.values()) {
      if (Math.hypot(t.vx, t.vz) > 0.6 || cars.some((c) => (c.x - t.x) ** 2 + (c.z - t.z) ** 2 < 6)) continue;
      const o: Bar = { from: Infinity, to: -Infinity, lo: Infinity, hi: -Infinity, queue: false };
      outline(t, (x, z) => {
        const q = place(x, z);
        if (!q || Math.abs(t.y - w.y[Math.round(q.s)]) > 1.4 + 0.5 * t.h) return;
        (o.from = Math.min(o.from, q.s)), (o.to = Math.max(o.to, q.s)), (o.lo = Math.min(o.lo, q.off)), (o.hi = Math.max(o.hi, q.off));
      });
      if (o.to < o.from) continue;
      o.queue = (t.kind === 'voiture' || t.kind === 'camion') && Math.abs(o.lo + o.hi) < 1.6 && o.hi - o.lo < 3.4;
      out.push(o);
    }
    return out.sort((p, q) => p.from - q.from);
  }
}
const MAT = new THREE.Matrix4();

/** Contour d'un objet vu de dessus : ses coins, et des points tous les mètres environ entre eux. */
export function outline(t: Thing, put: (x: number, z: number) => void): void {
  const n = Math.max(1, Math.ceil(t.l));
  const m = Math.max(1, Math.ceil(t.w));
  for (let i = -n; i <= n; i++)
    for (let j = -m; j <= m; j++) {
      if (Math.abs(i) !== n && Math.abs(j) !== m) continue;
      const [a, b] = [(i / n) * t.l, (j / m) * t.w];
      put(t.x + t.hx * a - t.hz * b, t.z + t.hz * a + t.hx * b);
    }
}
