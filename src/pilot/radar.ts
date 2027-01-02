import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import type { Other } from './driver';
import { spot } from './helm';
import type { Way } from './route';
import { Tracks, kindOf, speedOf, type Glimpse, type Thing } from './tracks';

export type { Kind, Thing } from './tracks';
/** Ce qui gêne sur le trajet : de quand à quand, et de quel côté à quel côté (m depuis le milieu de la voie, positif vers la droite). */
export interface Bar {
  from: number;
  to: number;
  lo: number;
  hi: number;
  /** Secondes à patienter derrière avant de le contourner : une voiture arrêtée dans la voie est d'habitude un conducteur qui attend, pas un obstacle. */
  patience: number;
  /** C'est un véhicule : à l'approche d'un carrefour, il fait sans doute la queue. */
  car: boolean;
  /** Combien de fois il a été vu. */
  n: number;
}

interface Hit {
  d: number;
  /** Ce qu'il touche est suivi comme un objet : inutile d'en garder des points. */
  known: boolean;
}
/** Ce que le radar demande au moteur physique. Tout est facultatif : selon sa version, il ne répond pas à tout. */
interface Collider {
  handle: number;
  shapeType?: () => number;
  isSensor?: () => boolean;
  halfExtents?: () => Partial<THREE.Vector3> | null;
  radius?: () => number;
  halfHeight?: () => number;
  vertices?: () => Float32Array;
  translation: () => THREE.Vector3;
  rotation: () => THREE.Quaternion;
  parent?: () => { handle: number; isFixed?: () => boolean } | null;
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

/** Jusqu'où il demande au moteur physique tout ce qui est posé là, et jusqu'où il lit le dessin (m). */
const [CLOSE, DRAWN] = [60, 95];
/** Formes dont les sommets disent la taille. */
const HULLS = new Set([9, 16]);

/**
 * Radar 3D. Il regarde de trois façons, pour que rien ne lui échappe :
 * - il demande au moteur physique tout ce qui est posé autour de la voiture, de tous les côtés, même là où la caméra ne regarde pas ;
 * - il lit les véhicules et les passants que la ville dessine, plus loin ;
 * - il envoie des rayons, pour les murs et les glissières, dont il garde les points touchés.
 * Chaque objet est ensuite suivi : où il est, sa taille, sa vitesse, s'il tourne ou s'il freine (voir `tracks.ts`). Le pilote automatique, la caméra de recul
 * et les bips regardent tous par lui.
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
  /** Objets qui ont une forme : ceux qu'il suit, et le mobilier fixé au sol. */
  things: Thing[] = [];
  readonly tracks = new Tracks();
  /** La liste du jeu place-t-elle ses voitures là où le radar les voit ? Sinon, il ne croit que ce qu'il voit. */
  listed = 0;
  /** Distance libre depuis la tôle dans chaque secteur (m) ; `RANGE` s'il n'y a rien. */
  readonly near = new Float32Array(SECTORS).fill(Infinity);
  /** D'où viennent ses mesures, pour le diagnostic. */
  source = '';
  rays = 0;
  private ray: Ray | null = null;
  private beam = 0;
  private scannedAt = -1;
  private nearAt = -1;
  private readonly boxes = new Map<THREE.BufferGeometry, THREE.Box3 | null>();
  private readonly from = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly right = new THREE.Vector3();

  /** Objets fixés au sol, lus une fois ; `null` : mur, sol, trottoir, ou zone invisible. Et corps qui bougent : leur boîte, vue depuis eux. */
  private readonly fixed = new Map<number, Thing | null>();
  private readonly frames = new Map<number, { n: number; c: THREE.Vector3; e: THREE.Vector3 }>();
  private readonly solid = new Set<number>();
  private asks = true;

  constructor(private readonly o: Beams) {}

  /** Autre voiture, ou autre endroit : plus rien de ce qu'il a vu ne compte. */
  clear(): void {
    this.seen.fill(-1e6);
    this.tracks.clear();
    this.things = [];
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
    // un seul gros travail par image : le regard complet, ou les distances de manœuvre, jamais les deux à la fois
    this.looked = this.clock - this.scannedAt > 0.085;
    if (this.looked) {
      this.scannedAt = this.clock;
      this.scan(v, cars);
    }
    if (this.clock - this.nearAt > (this.looked ? 0.12 : 0.06)) {
      this.round(v);
      this.nearAt = this.clock;
    }
  }
  /** Il vient de regarder tout autour, pendant cette image : ce qui peut attendre la suivante attend. */
  looked = false;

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
          // une voiture qui roule, même trop loin pour être déjà suivie, ne laisse pas de points : elle sera partie quand on arrivera là
          const c = h.collider as Collider | undefined;
          return { d, known: this.solid.has(c?.handle ?? NaN) || c?.parent?.()?.isFixed?.() === false };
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
      return up > d + 0.6 && d > 1.2 ? null : { d, known: false };
    };
  }

  // ---------------------------------------------------------------- tout ce qui est posé autour

  /** Un regard complet : ce que dit le moteur physique, ce que montre le dessin, et la liste du jeu si elle est juste. */
  private scan(v: Vehicle, cars: readonly Other[]): void {
    const near: Thing[] = [];
    const bodies = this.asks ? this.bodies(v, near) : [];
    const drawn = this.drawn(v);
    const list = this.trust(cars, v) ? cars.filter((c) => c.hx || c.hz).map((c): Glimpse => ({ x: c.x, y: c.y, z: c.z, hx: c.hx, hz: c.hz, l: 2.25, w: 0.92, h: 1.45, kind: 'voiture' })) : [];
    this.tracks.scan(this.clock, [bodies, drawn, list]);
    this.things = [...this.tracks.all.values(), ...near];
  }
  /** La liste du jeu dit-elle vrai ? Chaque voiture que le radar voit rouler doit s'y trouver, à sa place. */
  private trust(cars: readonly Other[], v: Vehicle): boolean {
    if (!cars.length) return false;
    for (const t of this.tracks.all.values()) {
      if (t.n < 6 || speedOf(t) < 1.5 || this.clock - t.eyes > 0.1 || Math.hypot(t.x - v.ch.pos.x, t.z - v.ch.pos.z) > 50) continue;
      const ok = cars.some((c) => Math.abs(c.x - t.x) < 1.6 && Math.abs(c.z - t.z) < 1.6);
      this.listed = clamp(this.listed + (ok ? 0.04 : -0.05), -1, 1);
    }
    return this.listed > -0.5;
  }

  /** Demande au moteur physique tous les objets proches. @param near reçoit ceux qui sont fixés au sol. */
  private bodies(v: Vehicle, near: Thing[]): Glimpse[] {
    const world = Reflect.get(this.o.physics, 'world') as { collidersWithAabbIntersectingAabb?: (c: object, h: object, f: (q: Collider) => boolean) => void } | undefined;
    const out: Glimpse[] = [];
    this.solid.clear();
    if (typeof world?.collidersWithAabbIntersectingAabb !== 'function') {
      this.asks = false;
      return out;
    }
    try {
      const { pos } = v.ch;
      const ground = pos.y - v.spec.cgHeight;
      const own = (Reflect.get(v, 'body') ?? Reflect.get(this.o.physics, 'excluded')) as { handle?: number } | undefined;
      const found: Collider[] = [];
      world.collidersWithAabbIntersectingAabb({ x: pos.x, y: ground + 1.5, z: pos.z }, { x: CLOSE, y: 8, z: CLOSE }, (q) => (found.push(q), true));
      const moving = new Map<number, Collider[]>();
      for (const q of found) {
        const known = this.fixed.get(q.handle);
        if (known === null) continue;
        if (known) {
          known.at = this.clock;
          near.push(known);
          this.solid.add(q.handle);
          continue;
        }
        const body = q.parent?.() ?? null;
        if (body && body.handle === own?.handle) continue;
        if (!body || body.isFixed?.() !== false) {
          const e = q.isSensor?.() ? null : this.extent(q);
          const g = e && lay(ZERO, e, q.translation(), q.rotation());
          // un immeuble, un long muret : ses points suffisent. Une bordure : on passe dessus. Une dalle, même penchée : c'est une rampe ou un pont, on y roule
          const slab = e && Math.min(e.x, e.y, e.z) < 0.35 && g && g.l > 1.2 && g.w > 1.1;
          const keep = g && !slab && g.l < 8 && g.w < 2.6 && g.h > 0.3;
          this.fixed.set(q.handle, keep ? { ...g, id: -1 - this.fixed.size, vx: 0, vz: 0, turn: 0, gain: 0, at: this.clock, since: this.clock, n: 9, moved: false, still: 0, eyes: this.clock } : null);
          if (this.fixed.size > 20000) this.fixed.clear();
          continue;
        }
        if (q.isSensor?.()) continue;
        const mates = moving.get(body.handle);
        if (mates) mates.push(q);
        else moving.set(body.handle, [q]);
      }
      for (const [handle, list] of moving) {
        const body = list[0].parent!() as unknown as { translation: () => THREE.Vector3; rotation: () => THREE.Quaternion };
        const [p, r] = [body.translation(), body.rotation()];
        let f = this.frames.get(handle);
        if (f?.n !== list.length) this.frames.set(handle, (f = { n: list.length, ...this.union(list, p, r) }));
        const g = lay(f.c, f.e, p, r);
        // là où je suis, c'est moi
        if (g.l > 9 || g.w > 2.6 || g.h < 0.25 || g.l < 0.12 || Math.hypot(g.x - pos.x, g.z - pos.z) < 1.3) continue;
        for (const q of list) this.solid.add(q.handle);
        out.push(g);
      }
    } catch {
      // moteur d'une autre version : les rayons et le dessin restent
      this.asks = false;
    }
    return out;
  }
  /** Demi-dimensions d'une forme simple, dans son propre repère. */
  private extent(q: Collider): THREE.Vector3 | null {
    const e = q.halfExtents?.();
    if (e && (e.x ?? 0) > 0) return new THREE.Vector3(e.x, e.y, e.z);
    if (HULLS.has(q.shapeType?.() ?? -1)) {
      const p = q.vertices?.();
      const m = new THREE.Vector3();
      for (let i = 0; p && i + 2 < p.length; i += 3) m.set(Math.max(m.x, Math.abs(p[i])), Math.max(m.y, Math.abs(p[i + 1])), Math.max(m.z, Math.abs(p[i + 2])));
      return m.x ? m : null;
    }
    const r = q.radius?.() ?? 0;
    return r > 0 ? new THREE.Vector3(r, (q.halfHeight?.() ?? 0) + r, r) : null;
  }
  /** Boîte qui contient toutes les pièces d'un même corps, vue depuis ce corps. */
  private union(list: readonly Collider[], p: THREE.Vector3, r: THREE.Quaternion): { c: THREE.Vector3; e: THREE.Vector3 } {
    const back = new THREE.Quaternion(r.x, r.y, r.z, r.w).invert();
    const box = new THREE.Box3();
    const q = new THREE.Vector3();
    for (const c of list) {
      const e = this.extent(c);
      if (!e) continue;
      const [t, a] = [c.translation(), c.rotation()];
      const turn = new THREE.Quaternion(a.x, a.y, a.z, a.w);
      for (let i = 0; i < 8; i++) box.expandByPoint(q.set(i & 1 ? e.x : -e.x, i & 2 ? e.y : -e.y, i & 4 ? e.z : -e.z).applyQuaternion(turn).add(t as THREE.Vector3).sub(p as THREE.Vector3).applyQuaternion(back));
    }
    return box.isEmpty() ? { c: new THREE.Vector3(), e: new THREE.Vector3() } : { c: box.getCenter(new THREE.Vector3()), e: box.getSize(new THREE.Vector3()).multiplyScalar(0.5) };
  }

  // ---------------------------------------------------------------- rayons tout autour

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
    // ce qui a une forme est suivi comme un objet : ses points traîneraient derrière lui
    if (!hit.known) this.keep(from.x + dir.x * hit.d, from.y + dir.y * hit.d, from.z + dir.z * hit.d);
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
  private drawn(v: Vehicle): Glimpse[] {
    const { pos } = v.ch;
    const ground = pos.y - v.spec.cgHeight;
    const out: Glimpse[] = [];
    this.o.group().traverse((o) => {
      const m = o as THREE.InstancedMesh;
      if (!m.isInstancedMesh || !m.visible || !m.count || m.count > 6000) return;
      let box = this.boxes.get(m.geometry);
      if (box === undefined) this.boxes.set(m.geometry, (box = bodyOf(m)));
      if (!box) return;
      this.series(m, box, pos.x, ground, pos.z, out);
    });
    return out;
  }
  /** Ceux d'une série qui sont près d'ici. Il y en a des milliers en ville : rien n'est fabriqué tant qu'un objet n'est pas assez près pour compter. */
  private series(m: THREE.InstancedMesh, box: THREE.Box3, px: number, ground: number, pz: number, out: Glimpse[]): void {
    const a = m.instanceMatrix.array;
    const w = m.matrixWorld.elements;
    const plain = w[12] === 0 && w[13] === 0 && w[14] === 0 && w[0] === 1 && w[5] === 1;
    for (let k = 0, end = 16 * m.count; k < end; k += 16) {
      let q: ArrayLike<number> = a;
      let n = k;
      if (!plain) {
        q = MAT.fromArray(a as unknown as number[], k).premultiply(m.matrixWorld).elements;
        n = 0;
      }
      const x = q[n + 12];
      if (x - px > DRAWN || px - x > DRAWN) continue;
      const z = q[n + 14];
      if (z - pz > DRAWN || pz - z > DRAWN) continue;
      const y = q[n + 13];
      if (y - ground > 12 || ground - y > 12) continue;
      const [xx, xz, zx, zz, tall] = [q[n], q[n + 2], q[n + 8], q[n + 10], q[n + 5]];
      const [sx, sz] = [Math.hypot(xx, xz), Math.hypot(zx, zz)];
      if (sx < 0.2 || sz < 0.2 || tall < 0.2) continue;
      const [mx, mz] = [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2];
      const [ex, ez] = [((box.max.x - box.min.x) / 2) * sx, ((box.max.z - box.min.z) / 2) * sz];
      const long = ex >= ez;
      const [l, half, h] = [Math.max(ex, ez), Math.min(ex, ez), (box.max.y - box.min.y) * tall];
      const kind = kindOf(l, half, h);
      if (kind === 'objet') continue;
      const [cx, cz] = [x + xx * mx + zx * mz, z + xz * mx + zz * mz];
      if (Math.hypot(cx - px, cz - pz) < 1.2) continue;
      out.push({ x: cx, y: y + box.min.y * tall, z: cz, hx: long ? xx / sx : zx / sz, hz: long ? xz / sx : zz / sz, l, w: half, h, kind });
    }
  }

  // ---------------------------------------------------------------- ce qu'on en tire

  /** Contour de chaque objet proche ; pour ceux qui bougent, aussi là où ils seront dans la seconde. */
  private edges(v: Vehicle, put: (x: number, y: number, z: number) => void, soon = false): void {
    const level = v.ch.pos.y - v.spec.cgHeight + 0.6;
    const { pos } = v.ch;
    for (const t of this.things) {
      const far = 17 + t.l + (soon ? speedOf(t) : 0);
      if (Math.abs(t.x - pos.x) > far || Math.abs(t.z - pos.z) > far) continue;
      // à hauteur de pare-chocs, si elle y monte : un trottoir est souvent une boîte aux trois quarts enterrée
      const y = clamp(level, t.y, t.y + t.h);
      outline(t, (x, z) => put(x, y, z));
      if (soon && speedOf(t) > 0.5) for (const k of [0.5, 1]) outline(t, (x, z) => put(x + t.vx * k, y, z + t.vz * k));
    }
  }
  /** Points récents, à portée de manœuvre. */
  private points(v: Vehicle, put: (x: number, y: number, z: number) => void): void {
    const { x, y, z, seen } = this;
    const { x: px, z: pz } = v.ch.pos;
    const old = this.clock - KEEP;
    for (let i = 0; i < MOST; i++) if (seen[i] > old && Math.abs(x[i] - px) < 16 && Math.abs(z[i] - pz) < 16) put(x[i], y[i], z[i]);
  }
  /** Distances de manœuvre, secteur par secteur, comptées depuis la tôle. */
  private round(v: Vehicle): void {
    const { near } = this;
    near.fill(Infinity);
    const put = (x: number, y: number, z: number): void => {
      const d = this.gap(v, x, y, z);
      if (d) near[d.sector] = Math.min(near[d.sector], d.far);
    };
    this.points(v, put);
    this.edges(v, put);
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
    this.points(v, put);
    this.edges(v, put, true);
    return best;
  }

  /**
   * Obstacles immobiles sur le trajet, du plus proche au plus lointain. Ce qui bouge est prévu autrement (voir `outlook.ts`).
   * @param wide jusqu'où regarder de part et d'autre du trajet (m).
   */
  bars(w: Way, from: number, to: number, wide: number): Bar[] {
    const out: Bar[] = [];
    const a = clamp(Math.floor(from), 0, w.n - 1);
    const b = clamp(Math.ceil(to), 0, w.n - 1);
    if (b - a < 1) return out;
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = a; i <= b; i++) (x0 = Math.min(x0, w.x[i])), (x1 = Math.max(x1, w.x[i])), (z0 = Math.min(z0, w.z[i])), (z1 = Math.max(z1, w.z[i]));
    (x0 -= wide), (x1 += wide), (z0 -= wide), (z1 += wide);
    const place = (x: number, z: number): { s: number; off: number } | null => {
      if (x < x0 || x > x1 || z < z0 || z > z1) return null;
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
      const near = out.find((o) => q.s > o.from - 1 && q.s < o.to + 1 && q.off > o.lo - 0.6 && q.off < o.hi + 0.6);
      if (near) (near.from = Math.min(near.from, q.s)), (near.to = Math.max(near.to, q.s)), (near.lo = Math.min(near.lo, q.off)), (near.hi = Math.max(near.hi, q.off)), near.n++;
      else out.push({ from: q.s, to: q.s, lo: q.off, hi: q.off, patience: 0, car: false, n: 1 });
    }
    // un obstacle se voit plus d'une fois : un point tout seul n'en est pas un, et l'on ne s'écarte pas pour lui
    for (let i = out.length - 1; i >= 0; i--) if (out[i].n < 3) out.splice(i, 1);
    for (const t of this.things) {
      if (speedOf(t) > 0.5 || (t.moved && this.clock - t.still < 1.2)) continue;
      if (t.x + t.l < x0 || t.x - t.l > x1 || t.z + t.l < z0 || t.z - t.l > z1) continue;
      const o: Bar = { from: Infinity, to: -Infinity, lo: Infinity, hi: -Infinity, patience: 0, car: t.kind === 'voiture' || t.kind === 'camion', n: t.n };
      outline(t, (x, z) => {
        const q = place(x, z);
        if (!q) return;
        // une bordure passe dessous, un portique passe au-dessus
        const foot = t.y - w.y[Math.round(q.s)];
        if (foot + t.h < 0.25 || foot > HIGH) return;
        (o.from = Math.min(o.from, q.s)), (o.to = Math.max(o.to, q.s)), (o.lo = Math.min(o.lo, q.off)), (o.hi = Math.max(o.hi, q.off));
      });
      if (o.to < o.from) continue;
      // elle roulait tout à l'heure : elle repartira sans doute. Posée au milieu de la voie sans qu'on l'ait vue rouler : peut-être
      o.patience = t.moved ? 14 : o.car && Math.abs(o.lo + o.hi) < 1.6 && o.hi - o.lo < 3.4 ? 8 : t.kind === 'passant' ? 6 : 0;
      out.push(o);
    }
    return out.sort((p, q) => p.from - q.from);
  }
}
const MAT = new THREE.Matrix4();
const ZERO = new THREE.Vector3();
const TMP = new THREE.Vector3();
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)] as const;

/** Une boîte posée n'importe comment, vue de dessus. @param c son milieu et @param e ses demi-dimensions, dans le repère du corps. */
function lay(c: THREE.Vector3, e: THREE.Vector3, p: { x: number; y: number; z: number }, r: { x: number; y: number; z: number; w: number }): Glimpse {
  const turn = new THREE.Quaternion(r.x, r.y, r.z, r.w);
  // vers où elle est tournée : celui de ses côtés qui s'étend le plus à plat
  let [hx, hz, most] = [1, 0, -1];
  const size = [e.x, e.y, e.z];
  AXES.forEach((a, i) => {
    TMP.copy(a).applyQuaternion(turn);
    const flat = Math.hypot(TMP.x, TMP.z);
    if (flat * size[i] > most && flat > 0.3) (most = flat * size[i]), (hx = TMP.x / flat), (hz = TMP.z / flat);
  });
  let [l, w, low, top] = [0, 0, Infinity, -Infinity];
  const mid = TMP.copy(c).applyQuaternion(turn);
  const [mx, my, mz] = [mid.x + p.x, mid.y + p.y, mid.z + p.z];
  for (let i = 0; i < 8; i++) {
    TMP.set(i & 1 ? e.x : -e.x, i & 2 ? e.y : -e.y, i & 4 ? e.z : -e.z).applyQuaternion(turn);
    l = Math.max(l, Math.abs(TMP.x * hx + TMP.z * hz));
    w = Math.max(w, Math.abs(TMP.z * hx - TMP.x * hz));
    (low = Math.min(low, TMP.y)), (top = Math.max(top, TMP.y));
  }
  return { x: mx, y: my + low, z: mz, hx, hz, l, w, h: top - low, kind: kindOf(l, w, top - low) };
}
/** Boîte d'un objet dessiné en série, s'il a la taille d'un véhicule ou d'un passant à l'échelle où il est posé. */
function bodyOf(m: THREE.InstancedMesh): THREE.Box3 | null {
  // un halo, un faisceau de phares, une ombre : rien de dur
  const mats = (Array.isArray(m.material) ? m.material : [m.material]) as THREE.Material[];
  if (mats.every((q) => q?.transparent && (!q.depthWrite || q.blending === THREE.AdditiveBlending))) return null;
  m.geometry.boundingBox ?? m.geometry.computeBoundingBox();
  const box = m.geometry.boundingBox?.clone() ?? null;
  const e = box && !box.isEmpty() ? box.getSize(new THREE.Vector3()) : null;
  // à sa taille d'origine ou presque : ni une plaque au sol, ni un bouquet d'arbres
  return !e || e.y < 0.3 || e.y > 5 || Math.max(e.x, e.z) > 19 || Math.max(e.x, e.z) < 0.25 ? null : box;
}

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
