import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, type Quaternion } from 'three';
import type { RayHit } from './corner';
import { waterDepth, type Surface } from './surfaces';

export const PHYSICS_DT = 1 / 240;

type V3 = { x: number; y: number; z: number };
type Q4 = { x: number; y: number; z: number; w: number };

export interface Prop {
  /** Corps mobile ; `null` pour un obstacle fixe (seulement un collider, bien plus léger). */
  body: RAPIER.RigidBody | null;
  half: [number, number, number];
  dynamic: boolean;
  /** Poteau : cylindre vertical de ce rayon (sinon boîte). */
  radius?: number;
  /** Position et orientation d'un obstacle fixe. */
  pos: V3;
  rot: Q4;
  /** Poteau ou mobilier qui cède : effort (N) à partir duquel il se descelle. */
  breaks?: number;
  /** Rang dans une série instanciée du décor (mobilier, voitures garées). */
  tag?: { kind: string; index: number };
  collider?: RAPIER.Collider;
  /** Impulsion (N·s) reçue de la tôle de la voiture depuis la dernière lecture : sert à froisser la carrosserie d'en face. */
  struck?: number;
  /** Fabrique le collider d'un obstacle fixe, au moment où la voiture approche. */
  make?: () => RAPIER.Collider;
}

export type MovingProp = Prop & { body: RAPIER.RigidBody };

/** Relief naturel : le reste (trottoirs, ponts, bâtiments) est fait de boîtes. */
export interface Terrain {
  height(x: number, z: number): number;
  normal(x: number, z: number, out: Vector3): Vector3;
  surface(x: number, z: number): Surface;
  /** Dénivelé autour d'un point (m, à 2,5 m près) : 0 sur le plat, où la caisse ne peut pas toucher le sol. */
  relief(x: number, z: number): number;
  /** Hauteurs coûteuses à calculer ici (routes de campagne) : la caisse lit alors un relevé fait une fois. */
  slow?(x: number, z: number): boolean;
}

export const FLAT: Terrain = {
  height: () => 0,
  normal: (_x, _z, out) => out.set(0, 1, 0),
  surface: () => 'asphalte',
  relief: () => 0,
};

const CELL = 24; // m, case de la grille des obstacles fixes
/** Obstacles fixes présents dans Rapier : à moins de `LIVE` mètres du point suivi, retirés au-delà de `DEAD`. */
const LIVE = 70;
const DEAD = 105;
/** Tuiles de campagne : créées à cette distance de leur bord, retirées au-delà de la seconde. */
const TILE_IN = 130;
const TILE_OUT = 420;
const IDENT: Q4 = { x: 0, y: 0, z: 0, w: 1 };
/** Groupes de collision de Rapier (appartenance << 16 | filtre) : le sol forme un groupe à part, qu'un corps porté par ses roues peut ignorer. */
const SOIL = ((0x0002 << 16) | 0xffff) >>> 0;
const ALL = 0xffffffff;
const NO_SOIL = 0xfffffffd;
/**
 * Pièces arrachées (boucliers, portes, roues) et petits objets légers : ils touchent le sol, les murs et les autres voitures, mais ni le noyau
 * rigide ni les rayons des roues du joueur. Un bouclier de 9 kg coincé sous le nez de la voiture l'arrêtait net, comme un mur invisible.
 */
const PARTS = ((0x0004 << 16) | 0xffff) >>> 0;
const LIGHT = ((0x0008 << 16) | 0xffff) >>> 0;
const OVER_PARTS = ((0xffff << 16) | (0xffff & ~0x000c)) >>> 0;
/** En dessous de cette masse (kg), un objet n'arrête pas une voiture : seule sa tôle le pousse. */
const LIGHT_MASS = 150;

/** Enveloppe de Rapier : gravité, sol, obstacles, requêtes de rayon pour les suspensions. */
export class PhysicsWorld {
  readonly world: RAPIER.World;
  /** Tous les obstacles (la ville en compte des milliers : passer par `near` pour les chocs). */
  readonly props: Prop[] = [];
  readonly debris: RAPIER.RigidBody[] = [];
  terrain: Terrain = FLAT;
  /** Eau sur la chaussée (0 sèche, 1 détrempée), donnée par le temps qu'il fait. */
  wet = 0;
  /** Clous et herses : zones (centre, demi-tailles, hauteur) et section percée par passage (mm²). */
  readonly spikes: { x: number; z: number; y: number; hx: number; hz: number; mm2: number }[] = [];
  private readonly moving: Prop[] = [];
  private readonly grid = new Map<number, Prop[]>();
  private readonly surfaces = new Map<number, Surface>();
  /** Colliders du sol : y toucher n'est pas un choc contre un obstacle. */
  private readonly soil = new Set<number>();
  private ground: RAPIER.Collider | null;
  private readonly ray: RAPIER.Ray;
  private readonly hit: RayHit = { distance: 0, normal: new Vector3(0, 1, 0), surface: 'asphalte' };
  private excluded: RAPIER.RigidBody | undefined;
  private readonly queue = new RAPIER.EventQueue(true);
  private readonly chassisColliders = new Set<number>();
  private stamp = 0;
  private readonly live = new Set<Prop>();
  private focus = { x: 0, z: 0 };
  private readonly seen = new Map<Prop, number>();
  /** Somme des forces de contact (N) subies par le châssis pendant le dernier pas (hors contacts faibles). */
  impactForce = 0;

  static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    return new PhysicsWorld();
  }

  /** Monde neuf, sans attendre : à appeler après un premier `create`. */
  static fresh(): PhysicsWorld {
    return new PhysicsWorld();
  }

  /** Libère la mémoire du moteur physique (bancs d'essai jetables). */
  dispose(): void {
    this.queue.free();
    this.world.free();
  }

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = PHYSICS_DT;
    this.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    // sol : grand parallélépipède dont la face haute est à y = 0
    this.ground = this.world.createCollider(RAPIER.ColliderDesc.cuboid(6000, 1, 6000).setTranslation(0, -1, 0).setFriction(1.0).setCollisionGroups(SOIL));
    this.soil.add(this.ground.handle);
  }

  /** Remplace la dalle plate par un relief ; les surfaces portantes (`addSlab`, `addMesh`) sont à déposer ensuite. */
  setTerrain(t: Terrain): void {
    this.terrain = t;
    if (this.ground) this.world.removeCollider(this.ground, false);
    this.ground = null;
  }

  /** Dalle portante (sol, tablier de pont) : une boîte sans déformation de tôle associée. `surface` vide : celle du relief à cet endroit. */
  addSlab(center: V3, half: V3, surface?: Surface, rot: Q4 = IDENT): void {
    const c = this.world.createCollider(RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setTranslation(center.x, center.y, center.z).setRotation(rot).setFriction(1).setCollisionGroups(SOIL));
    this.soil.add(c.handle);
    if (surface) this.surfaces.set(c.handle, surface);
  }

  /** Maillage portant (collines, routes en pente). `surface` vide : celle du relief à cet endroit. */
  addMesh(vertices: Float32Array, indices: Uint32Array, surface?: Surface): void {
    const c = this.world.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(1).setCollisionGroups(SOIL));
    this.soil.add(c.handle);
    if (surface) this.surfaces.set(c.handle, surface);
  }

  /** Morceau de terrain lointain : son maillage n'entre dans le moteur que lorsque la voiture approche de cette emprise. */
  addTile(box: { x0: number; x1: number; z0: number; z1: number }, make: () => { pos: Float32Array; idx: Uint32Array }): void {
    const t = { ...box, make, c: null as RAPIER.Collider | null };
    this.tiles.push(t);
    this.tend(t);
  }
  private readonly tiles: { x0: number; x1: number; z0: number; z1: number; make: () => { pos: Float32Array; idx: Uint32Array }; c: RAPIER.Collider | null }[] = [];
  private tend(t: (typeof this.tiles)[number]): void {
    const { x, z } = this.focus;
    const d = Math.max(t.x0 - x, x - t.x1, t.z0 - z, z - t.z1);
    if (!t.c && d < TILE_IN) {
      const { pos, idx } = t.make();
      t.c = this.world.createCollider(RAPIER.ColliderDesc.trimesh(pos, idx).setFriction(1).setCollisionGroups(SOIL));
      this.soil.add(t.c.handle);
    } else if (t.c && d > TILE_OUT) {
      this.soil.delete(t.c.handle);
      this.world.removeCollider(t.c, false);
      t.c = null;
    }
  }

  /** Déclare un collider du châssis : ses contacts forts sont remontés dans `impactForce`. */
  registerChassisCollider(c: RAPIER.Collider): void {
    c.setCollisionGroups(OVER_PARTS);
    c.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
    c.setContactForceEventThreshold(20000);
    this.chassisColliders.add(c.handle);
  }

  /**
   * Souffle d'une explosion : chaque corps dynamique reçoit une variation de vitesse qui décroît en (r0/r)^1,6, dirigée
   * à l'opposé du centre avec une composante vers le haut.
   */
  addBlast(center: V3, deltaV0: number, r0 = 3): number {
    let hit = 0;
    for (const p of this.moving) {
      const t = p.body!.translation();
      const dx = t.x - center.x;
      const dy = t.y - center.y + 1.2;
      const dz = t.z - center.z;
      const r = Math.hypot(dx, dy, dz);
      const dv = deltaV0 * Math.pow(r0 / Math.max(r, r0), 1.6);
      if (dv < 0.3) continue;
      const m = p.body!.mass();
      const k = (m * dv) / Math.max(r, 1e-6);
      p.body!.applyImpulse({ x: dx * k, y: dy * k, z: dz * k }, true);
      p.body!.applyTorqueImpulse({ x: (Math.random() - 0.5) * m * dv * 0.3, y: (Math.random() - 0.5) * m * dv * 0.3, z: (Math.random() - 0.5) * m * dv * 0.3 }, true);
      hit++;
    }
    return hit;
  }

  /** Corps exclu des lancers de rayon (le châssis de la voiture). */
  setExcluded(body: RAPIER.RigidBody): void {
    this.excluded = body;
  }

  private insert(p: Prop): Prop {
    this.props.push(p);
    if (p.dynamic) {
      this.moving.push(p);
      return p;
    }
    if (Math.hypot(p.pos.x - this.focus.x, p.pos.z - this.focus.z) < LIVE + Math.hypot(p.half[0], p.half[2])) this.wake(p);
    const r = p.radius ?? Math.hypot(p.half[0], p.half[2]);
    for (let i = Math.floor((p.pos.x - r) / CELL); i <= Math.floor((p.pos.x + r) / CELL); i++)
      for (let j = Math.floor((p.pos.z - r) / CELL); j <= Math.floor((p.pos.z + r) / CELL); j++) {
        const k = i * 100003 + j;
        const cell = this.grid.get(k);
        if (cell) cell.push(p);
        else this.grid.set(k, [p]);
      }
    return p;
  }

  private wake(p: Prop): void {
    if (p.collider || !p.make) return;
    p.collider = p.make();
    this.live.add(p);
  }

  /**
   * Suit la voiture : une ville entière de colliders coûterait dix fois plus cher que la voiture elle-même, donc seuls les obstacles proches
   * existent dans Rapier. Les chocs de la tôle, eux, passent par `near`, qui connaît toujours tout.
   */
  follow(x: number, z: number, force = false): void {
    if (!force && Math.hypot(x - this.focus.x, z - this.focus.z) < 14) return;
    this.focus = { x, z };
    for (const t of this.tiles) this.tend(t);
    for (const p of this.near(x, z, LIVE)) if (!p.dynamic) this.wake(p);
    for (const p of this.live) {
      if (Math.hypot(p.pos.x - x, p.pos.z - z) < DEAD + Math.hypot(p.half[0], p.half[2])) continue;
      this.world.removeCollider(p.collider!, false);
      p.collider = undefined;
      this.live.delete(p);
    }
  }

  /** Obstacles à moins de `r` mètres (à peu près) d'un point : cases voisines pour les fixes, liste courte pour les mobiles. */
  near(x: number, z: number, r: number, out: Prop[] = []): Prop[] {
    out.length = 0;
    const s = ++this.stamp;
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const cell = this.grid.get(i * 100003 + j);
        if (!cell) continue;
        for (const p of cell) {
          if (this.seen.get(p) === s) continue;
          this.seen.set(p, s);
          const q = p.radius ?? Math.hypot(p.half[0], p.half[2]);
          if (Math.hypot(p.pos.x - x, p.pos.z - z) < r + q) out.push(p);
        }
      }
    for (const p of this.moving) {
      const t = p.body!.translation();
      if (Math.hypot(t.x - x, t.z - z) < r + Math.hypot(...p.half)) out.push(p);
    }
    return out;
  }

  addStaticBox(center: [number, number, number], half: [number, number, number], rotation: Q4 = IDENT, surface: Surface = 'asphalte', friction = 0.9): Prop {
    const make = (): RAPIER.Collider => {
      const c = this.world.createCollider(RAPIER.ColliderDesc.cuboid(...half).setTranslation(...center).setRotation(rotation).setFriction(friction));
      this.surfaces.set(c.handle, surface);
      return c;
    };
    return this.insert({ body: null, half, dynamic: false, pos: { x: center[0], y: center[1], z: center[2] }, rot: rotation, make });
  }

  addDynamicBox(center: [number, number, number], half: [number, number, number], mass: number, rotation: Q4 = IDENT, asleep = false): MovingProp {
    const desc = RAPIER.RigidBodyDesc.dynamic().setTranslation(...center).setRotation(rotation);
    if (asleep) desc.setSleeping(true);
    const body = this.world.createRigidBody(desc);
    const vol = 8 * half[0] * half[1] * half[2];
    const c = this.world.createCollider(RAPIER.ColliderDesc.cuboid(...half).setDensity(mass / vol).setFriction(0.7).setRestitution(0.1).setCollisionGroups(mass < LIGHT_MASS ? LIGHT : ALL), body);
    return this.insert({ body, half, dynamic: true, pos: { x: center[0], y: center[1], z: center[2] }, rot: rotation, collider: c }) as MovingProp;
  }

  /** Corps porté par des roues qu'on ne simule pas : il ne touche plus le sol (mais toujours les autres). */
  hover(p: MovingProp, on: boolean): void {
    p.collider?.setCollisionGroups(on ? NO_SOIL : ALL);
  }

  /** Poteau fixe (cylindre vertical). `breaks` : effort (N) qui le descelle ; `y` : hauteur du pied. */
  addStaticPole(x: number, z: number, radius: number, height: number, breaks?: number, y = 0): Prop {
    const make = (): RAPIER.Collider => {
      const c = this.world.createCollider(RAPIER.ColliderDesc.cylinder(height / 2, radius).setTranslation(x, y + height / 2, z).setFriction(0.6));
      this.surfaces.set(c.handle, 'metal');
      return c;
    };
    return this.insert({ body: null, half: [radius, height / 2, radius], dynamic: false, radius, pos: { x, y: y + height / 2, z }, rot: IDENT, breaks, make });
  }

  /** Retire un obstacle fixe (poteau couché par un choc). */
  removeStatic(p: Prop): void {
    if (p.collider) this.world.removeCollider(p.collider, false);
    p.collider = p.make = undefined;
    this.live.delete(p);
    for (const cell of this.grid.values()) {
      const i = cell.indexOf(p);
      if (i >= 0) cell.splice(i, 1);
    }
    const i = this.props.indexOf(p);
    if (i >= 0) this.props.splice(i, 1);
  }

  /** Retire un objet mobile (rendormi loin de la voiture). */
  removeDynamic(p: MovingProp): void {
    const i = this.moving.indexOf(p);
    if (i >= 0) this.moving.splice(i, 1);
    const k = this.props.indexOf(p);
    if (k >= 0) this.props.splice(k, 1);
    this.world.removeRigidBody(p.body);
  }

  /** Pièce arrachée à la voiture : elle devient un corps libre, avec sa masse et la vitesse qu'elle avait. `round` : roue (cylindre d'axe Z). */
  addDebris(pos: Vector3, quat: Quaternion, half: [number, number, number], offset: Vector3, mass: number, vel: Vector3, spin: Vector3, round = false): RAPIER.RigidBody {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z).setRotation(quat).setLinvel(vel.x, vel.y, vel.z).setAngvel(spin).setCcdEnabled(true),
    );
    const desc = round ? RAPIER.ColliderDesc.cylinder(half[2], half[0]).setRotation({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }) : RAPIER.ColliderDesc.cuboid(...half);
    const vol = round ? 2 * half[2] * Math.PI * half[0] ** 2 : 8 * half[0] * half[1] * half[2];
    this.world.createCollider(desc.setTranslation(offset.x, offset.y, offset.z).setDensity(mass / vol).setFriction(round ? 0.9 : 0.5).setRestitution(round ? 0.35 : 0.12).setCollisionGroups(PARTS), body);
    this.debris.push(body);
    return body;
  }

  removeDebris(b: RAPIER.RigidBody): void {
    const i = this.debris.indexOf(b);
    if (i < 0) return;
    this.debris.splice(i, 1);
    this.world.removeRigidBody(b);
  }

  clearDebris(): void {
    for (const b of this.debris.splice(0)) this.world.removeRigidBody(b);
  }

  castRay(origin: Vector3, dir: Vector3, maxLen: number): RayHit | null {
    const r = this.ray;
    r.origin.x = origin.x;
    r.origin.y = origin.y;
    r.origin.z = origin.z;
    r.dir.x = dir.x;
    r.dir.y = dir.y;
    r.dir.z = dir.z;
    const h = this.world.castRayAndGetNormal(r, maxLen, true, undefined, OVER_PARTS, undefined, this.excluded);
    if (!h) return null;
    this.hit.distance = h.timeOfImpact;
    this.hit.normal.set(h.normal.x, h.normal.y, h.normal.z);
    this.hit.surface = this.surfaces.get(h.collider.handle) ?? this.terrain.surface(origin.x, origin.z);
    this.hit.water = this.wet > 0 ? waterDepth(this.hit.surface, origin.x, origin.z, this.wet, h.normal.y) : 0;
    return this.hit;
  }

  /** Hauteur de ce qui porte à la verticale d'un point (rue, pont, étage de parking). */
  floorAt(x: number, y: number, z: number): number {
    const from = new Vector3(x, y + 0.6, z);
    const h = this.castRay(from, new Vector3(0, -1, 0), 40);
    return h ? from.y - h.distance : this.terrain.height(x, z);
  }

  /** Longueur libre depuis un point, décor fixe seulement (pour la caméra). */
  clearance(origin: Vector3, dir: Vector3, maxLen: number): number {
    const r = this.ray;
    Object.assign(r.origin, { x: origin.x, y: origin.y, z: origin.z });
    Object.assign(r.dir, { x: dir.x, y: dir.y, z: dir.z });
    const h = this.world.castRay(r, maxLen, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, this.excluded);
    return h ? h.timeOfImpact : maxLen;
  }

  step(): void {
    this.world.step(this.queue);
    this.impactForce = 0;
    this.queue.drainContactForceEvents((ev) => {
      const [a, b] = [ev.collider1(), ev.collider2()];
      if (this.soil.has(a) || this.soil.has(b)) return;
      if (this.chassisColliders.has(a) || this.chassisColliders.has(b)) this.impactForce += ev.totalForceMagnitude();
    });
  }
}
