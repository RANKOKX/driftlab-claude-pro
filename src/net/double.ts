import * as THREE from 'three';
import type { CarView } from '../render/carView';
import { clamp } from '../sim/math';
import type { DriveInputs, Vehicle } from '../sim/vehicle';
import { Distant } from './distant';
import { Motion, type Pose } from './motion';
import type { Snap } from './wire';

/** Une voiture fabriquée par le jeu. */
export interface Ridden {
  vehicle: Vehicle;
  view: CarView;
  dispose(): void;
}
/** Corps physique réduit à ce qu'il en faut ici. */
export interface Solid {
  translation(): { x: number; y: number; z: number };
  rotation(): { x: number; y: number; z: number; w: number };
  linvel(): { x: number; y: number; z: number };
  angvel(): { x: number; y: number; z: number };
  setTranslation(p: { x: number; y: number; z: number }, wake: boolean): void;
  setRotation(q: { x: number; y: number; z: number; w: number }, wake: boolean): void;
  setLinvel(v: { x: number; y: number; z: number }, wake: boolean): void;
  setAngvel(v: { x: number; y: number; z: number }, wake: boolean): void;
  setGravityScale(k: number, wake: boolean): void;
}

/** Comment je vois un endroit : dans l'image ; hors de l'image (mais peut-être dans un rétroviseur) ; ou caché par des immeubles. */
export type Sight = 'vue' | 'à côté' | 'cachée';
const CLEAR = (): Sight => 'vue';
/** De loin ou cachée, ses circuits et ses feux ne sont revus que dix fois par seconde (s). */
const SLOW = 0.1;

const IDLE: DriveInputs = { throttle: 0, brake: 0, handbrake: 1, steer: 0, clutch: 1, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false };
const STEP = 1 / 240;
/** Là où attend un corps dont personne ne se sert. */
const AWAY = { x: 0, y: -900, z: 0 };

/** Voiture vue de dessus : centre, avant (vecteur unitaire), demi-longueur, demi-largeur. */
export interface Plot {
  x: number;
  z: number;
  fx: number;
  fz: number;
  long: number;
  wide: number;
}
/** Deux voitures se chevauchent-elles ? On cherche un côté de l'une ou de l'autre qui les sépare. */
export function overlap(a: Plot, b: Plot): boolean {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const reach = (p: Plot, x: number, z: number): number => p.long * Math.abs(p.fx * x + p.fz * z) + p.wide * Math.abs(-p.fz * x + p.fx * z);
  for (const [x, z] of [[a.fx, a.fz], [-a.fz, a.fx], [b.fx, b.fz], [-b.fz, b.fx]]) if (Math.abs(dx * x + dz * z) > reach(a, x, z) + reach(b, x, z)) return false;
  return true;
}
/** Emprise au sol d'une voiture, à cette place. */
export function plotOf(v: Vehicle, at: THREE.Vector3, q: THREE.Quaternion, margin = 0.1): Plot {
  const { front, rear, side } = v.plan.reach;
  const f = new THREE.Vector3(1, 0, 0).applyQuaternion(q).setY(0).normalize();
  const ahead = (front - rear) / 2;
  return { x: at.x + f.x * ahead, z: at.z + f.z * ahead, fx: f.x, fz: f.z, long: (front + rear) / 2 + margin, wide: side + margin };
}

/**
 * La voiture d'un autre joueur. C'est une vraie voiture du jeu, avec ses pièces, sa peinture et ses feux, mais qui ne se conduit pas ici : elle est tenue à
 * part, posée au repos dans un petit monde à elle, et seule son image vient dans la ville, à la place que donnent les messages. Un corps invisible la suit
 * dans le monde du joueur, pour que l'on puisse se toucher.
 */
export class Double {
  readonly motion = new Motion();
  pose: Pose | null = null;
  /** Elle est dans la ville, et pas au garage. */
  here = false;
  readonly pos = new THREE.Vector3(0, -900, 0);
  readonly quat = new THREE.Quaternion();
  /** Sol sous elle. */
  floor = 0;
  /** On la traverse : elle vient d'apparaître sur ma voiture, ou la mienne sur elle. Elle redevient solide dès que les deux sont séparées. */
  soft = true;
  private jump = -1;
  private readonly angle: [number, number, number, number] = [0, 0, 0, 0];
  private readonly mid = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private kick = 0;
  private blink = 0;
  private run = 0;
  /** La vraie voiture est à l'écran ; sinon c'est sa version de loin, ou rien. */
  near = true;
  /** On peut la voir, d'une façon ou d'une autre. */
  seen = false;
  /** Une seule pièce qui la remplace de loin ; `null` si elle n'a pas pu être tirée de la vraie : on garde alors la vraie partout. */
  readonly distant: Distant | null = null;
  private idle = 0;
  private pause = 1;
  private home: THREE.Object3D | null = null;

  /** @param rest petit monde où la voiture est au repos. @param solid corps qui la suit dans le monde du joueur. */
  constructor(readonly ride: Ridden, private readonly rest: { step(): void }, private readonly solid: Solid | null) {
    const { vehicle: v, view } = ride;
    // elle se pose sur ses roues : sa garde au sol et ses suspensions sont alors les bonnes
    v.reset(0, 0, 0, 0);
    for (let i = 0; i < 240; i++) {
      v.step(STEP, IDLE);
      rest.step();
    }
    const { front, rear, top } = v.plan.reach;
    const tall = top + v.spec.cgHeight - 0.24;
    this.mid.set((front - rear) / 2, 0.24 - v.spec.cgHeight + tall / 2, 0);
    solid?.setGravityScale(0, true);
    Object.assign(view, { smooth: true, trimmed: true });
    // personne n'est à bord : ses écrans ne sont pas redessinés
    view.cockpit.turn = false;
    view.cockpit.screenRate = 0;
    try {
      // telle qu'on la voit d'un peu loin, fermée et posée : c'est cette image-là que garde la version de loin
      view.coarse = true;
      view.setDetail(60, false);
      view.update(this.pos.set(0, 0, 0), this.quat, 1 / 60, 1, 0);
      this.distant = new Distant(view);
    } catch (err) {
      console.warn('[multijoueur] pas de version de loin pour cette voiture', err);
    }
    this.pos.set(0, -900, 0);
    view.root.visible = false;
  }
  /**
   * Met la vraie voiture dans la ville, ou la range. Rangée, elle reste dans la scène, où la qualité et les textures la trouvent toujours, mais ses centaines
   * de pièces ne sont plus ni dessinées, ni même parcourues à chaque image.
   */
  private stage(on: boolean): void {
    const { root, looseWheels } = this.ride.view;
    const { attic } = this;
    if (root.parent && root.parent !== attic) this.home = root.parent;
    if (!this.home) return;
    if (!attic.parent) this.home.add(attic);
    const to = on ? this.home : attic;
    if (root.parent !== to) to.add(root, looseWheels);
    root.visible = looseWheels.visible = on;
  }
  private readonly attic = Object.assign(new THREE.Group(), { visible: false, updateMatrixWorld: () => undefined });
  /** Demi-dimensions du corps qui la suit (m). */
  static size(v: Vehicle): [number, number, number] {
    const { front, rear, side, top } = v.plan.reach;
    return [(front + rear) / 2, (top + v.spec.cgHeight - 0.24) / 2, side];
  }

  /**
   * @param now heure (ms). @param dt temps écoulé (s). @param eye place de la caméra. @param see comment cet endroit se voit.
   * @param reach jusqu'où la vraie voiture est dessinée (m) ; au-delà, sa version de loin la remplace.
   */
  update(now: number, dt: number, eye: THREE.Vector3, night: boolean, see: (p: THREE.Vector3, far: number) => Sight = CLEAR, reach = 60): void {
    const { view, vehicle: v } = this.ride;
    const p = (this.pose = this.motion.at(now));
    this.here = !!p && !p.last.away && p.silent < 4;
    if (!this.here || this.jump !== p!.last.jump) this.soft = true;
    const { distant } = this;
    if (!p || !this.here) {
      this.seen = false;
      this.stage(false);
      if (distant) distant.mesh.visible = false;
      return;
    }
    const s = p.last;
    this.jump = s.jump;
    this.pos.set(...p.p);
    this.quat.set(...p.q);
    this.run = 0;
    this.floor = s.low > 0 ? p.p[1] - s.low : p.p[1] - v.spec.cgHeight;
    const far = eye.distanceTo(this.pos);
    const how = far > 900 ? 'cachée' : see(this.pos, far);
    this.seen = how !== 'cachée';
    // hors de l'image, elle n'est plus que dans un rétroviseur ou un reflet : la vraie n'y sert que de tout près
    const most = how === 'à côté' ? Math.min(reach, 16) : reach;
    this.near = this.seen && (!distant || far < (this.near ? 1.12 : 1) * most);
    this.stage(this.near);
    this.idle += dt;
    this.pause += dt;
    const full = this.near || this.idle > SLOW;
    // ses circuits demandent un pas entier de voiture : vingt fois par seconde suffisent à ses feux, même de près
    const wake = this.pause > (this.near ? 0.045 : SLOW);
    if (wake) this.pause = 0;
    this.dress(s, dt, wake);
    if (full && this.seen) {
      view.night = night;
      view.coarse = far > 22;
      view.setDetail(far, false);
      view.update(this.pos, this.quat, this.idle, 1, 0);
      distant?.light();
    }
    if (full) this.idle = 0;
    if (!distant) return;
    distant.mesh.visible = this.seen && !this.near;
    if (distant.mesh.visible) distant.place(this.pos, this.quat);
  }

  /** Ce qui bouge sur elle : roues, direction, feux, régime du moteur. @param full refait aussi ses circuits électriques, qui éclairent ses feux. */
  private dress(s: Snap, dt: number, full: boolean): void {
    const { vehicle: v } = this.ride;
    const set = (o: object, all: Record<string, unknown>): void => {
      for (const [k, x] of Object.entries(all)) Reflect.set(o, k, x);
    };
    this.kick -= dt;
    if (full) {
      // au repos dans son petit monde : si ses roues y tournaient, elle y partirait pour de bon
      for (const c of v.corners) set(c, { omega: 0 });
      if (Math.abs(v.ch.pos.x) + Math.abs(v.ch.pos.z) > 2) v.reset(0, 0, 0, 0);
      v.electrical.headlights = s.lamps;
      // un pas suffit à ses circuits : ils éclairent ses feux comme sur la mienne
      const key = v.engine.ignition !== s.live && this.kick < 0;
      if (key) {
        this.kick = 1;
        v.electrical.setCharge(0.9);
      }
      v.step(STEP, { ...IDLE, toggleIgnition: key });
      this.rest.step();
    }
    // ce que dit son conducteur l'emporte sur ce que donnerait la voiture arrêtée
    const turning = s.left || s.right;
    this.blink = turning ? (this.blink + dt) % 0.72 : 0;
    set(v.harness, { leftOn: s.left, rightOn: s.right, relay: turning && this.blink < 0.38 });
    set(v, { brakeEff: s.brake, throttleEff: s.gas, handbrakeEff: s.hand ? 1 : 0, nitroOn: s.nitro });
    v.corners.forEach((c, i) => {
      this.angle[i] += s.spin[i] * dt;
      set(c, { spin: this.angle[i], omega: s.spin[i] });
    });
    for (const link of [v.steering.left, v.steering.right]) set(link, { phi: s.steer });
    set(v.steering, { wheel: s.steer * 14 });
    // le régime, pour le son
    set(v.engine, { omega: (s.rpm * Math.PI) / 30 });
  }

  /**
   * Un pas du monde du joueur : le corps qui la suit est poussé vers sa place, avec une force limitée. On peut donc la bousculer, et elle peut nous pousser,
   * mais deux messages en désaccord ne font pas exploser les deux voitures.
   * @param mine emprise de ma voiture.
   */
  push(dt: number, mine: Plot): void {
    const { solid: b, pose: p } = this;
    if (!b) return;
    if (p && this.here && this.soft) this.soft = overlap(mine, plotOf(this.ride.vehicle, this.pos, this.quat));
    // trop loin pour se toucher : inutile que le moteur physique la promène
    const apart = (this.pos.x - mine.x) ** 2 + (this.pos.z - mine.z) ** 2 > 3600;
    if (!p || !this.here || this.soft || apart) {
      if (b.translation().y > -800) b.setTranslation(AWAY, false);
      return;
    }
    // entre deux images, elle continue d'avancer
    this.run += dt;
    const aim = this.aim.copy(this.mid).applyQuaternion(this.quat).add(this.pos);
    for (const [i, k] of (['x', 'y', 'z'] as const).entries()) aim[k] += p.v[i] * this.run;
    const at = b.translation();
    const [ex, ey, ez] = [aim.x - at.x, aim.y - at.y, aim.z - at.z];
    if (ex * ex + ey * ey + ez * ez > 16) {
      b.setTranslation(aim, true);
      b.setRotation(this.quat, true);
      b.setLinvel({ x: p.v[0], y: p.v[1], z: p.v[2] }, true);
      b.setAngvel({ x: p.w[0], y: p.w[1], z: p.w[2] }, true);
      return;
    }
    const v = b.linvel();
    const most = 70 * dt;
    const to = (want: number, now: number): number => now + clamp(want - now, -most, most);
    b.setLinvel({ x: to(p.v[0] + 9 * ex, v.x), y: to(p.v[1] + 9 * ey, v.y), z: to(p.v[2] + 9 * ez, v.z) }, true);
    const r = b.rotation();
    const d = this.turn.set(r.x, r.y, r.z, r.w).invert().premultiply(this.quat);
    const k = d.w < 0 ? -2 : 2;
    const w = b.angvel();
    const spin = (want: number, now: number): number => now + clamp(want - now, -220 * dt, 220 * dt);
    b.setAngvel({ x: spin(p.w[0] + 9 * k * d.x, w.x), y: spin(p.w[1] + 9 * k * d.y, w.y), z: spin(p.w[2] + 9 * k * d.z, w.z) }, true);
  }

  dispose(): void {
    this.solid?.setTranslation(AWAY, false);
    const { view } = this.ride;
    this.distant?.dispose();
    this.attic.removeFromParent();
    view.root.removeFromParent();
    view.looseWheels.removeFromParent();
    this.ride.dispose();
  }
}
