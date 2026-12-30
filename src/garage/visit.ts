import * as THREE from 'three';
import type { CameraRig, TechShot } from '../render/cameras';
import type { System } from '../render/focus';
import type { Vehicle } from '../sim/vehicle';
import type { DriveInputs } from '../sim/vehicle';
import type { CarConfig } from './config';
import { ROOM, type GarageRoom } from './room';
import { IN, OUT, RING, type GarageSite } from './site';

export type Phase = 'dehors' | 'entree' | 'arrivee' | 'dedans' | 'depart' | 'sortie';

/** Ce que le reste du jeu prête au garage. */
export interface VisitHost {
  rig: CameraRig;
  site: GarageSite;
  room: GarageRoom;
  car: () => Vehicle;
  /** Repose la voiture (position, cap, hauteur du sol) et nettoie ce qui traînait autour d'elle. */
  place: (x: number, z: number, yaw: number, y: number) => void;
  /** Passe du monde extérieur à l'atelier et retour. */
  indoors: (on: boolean) => void;
  /** Change la voiture sur place. */
  swap: (c: CarConfig) => Promise<void>;
  recolor: (c: CarConfig) => void;
  /** Vue technique d'un système (null : voiture normale). */
  study: (sys: System | null) => void;
  shot: (sys: System) => TechShot;
  /** Effet « du squelette à la carrosserie ». */
  reveal: () => void;
  /** Cache ou rend l'interface de conduite. */
  quiet: (on: boolean) => void;
  opened: () => void;
  closed: () => void;
  sound: (what: 'porte' | 'neon' | 'pose') => void;
}

const PARK: DriveInputs = { throttle: 0, brake: 0, handbrake: 1, steer: 0, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false };
const smooth = (t: number): number => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/**
 * Une visite au garage, du trottoir au trottoir : la porte se lève, la voiture entre au pas, l'atelier s'allume rangée par rangée ; on choisit ses
 * pièces ; puis l'autre porte s'ouvre et la voiture ressort dans la rue. Pendant les mouvements, la voiture est tirée au treuil : ses roues tournent
 * vraiment sur le sol, quel que soit l'état de son moteur.
 */
export class GarageVisit {
  phase: Phase = 'dehors';
  private t = 0;
  /** Vitesse voulue du treuil (m/s) et cap ; null : la voiture est libre. */
  private tow: { v: number; yaw: number; line: number } | null = null;
  private readonly veil = document.createElement('div');
  private dark = 0;
  private darkWant = 0;
  private darkRate = 4;
  private readonly cam = { p: new THREE.Vector3(), look: new THREE.Vector3(), fov: 45, k: 0 };
  private readonly q = new THREE.Quaternion();
  private readonly m = new THREE.Matrix4();
  private pending: { config: CarConfig; fresh: boolean } | null = null;
  /** Les néons ont reçu l'ordre de s'allumer. */
  private bright = false;
  /** Une voiture est en train d'être montée. */
  busy = false;

  constructor(private readonly h: VisitHost) {
    this.veil.id = 'voile';
    document.body.append(this.veil);
    const skip = (): void => this.skip();
    window.addEventListener('pointerdown', (e) => {
      if (this.cinematic && !(e.target as HTMLElement).closest?.('button')) skip();
    });
    h.room.onLamp = () => h.sound('neon');
  }

  get active(): boolean {
    return this.phase !== 'dehors';
  }
  /** La voiture est dans l'atelier (la ville est cachée). */
  get inside(): boolean {
    return this.phase === 'arrivee' || this.phase === 'dedans' || this.phase === 'depart';
  }
  get cinematic(): boolean {
    return this.active && this.phase !== 'dedans';
  }

  /** Devant la porte ou n'importe où : la visite commence. */
  enter(): void {
    if (this.active) return;
    const { h } = this;
    h.quiet(true);
    h.study(null);
    const here = h.site.holds(h.car().ch.pos);
    this.phase = 'entree';
    this.t = here ? 2.9 : -0.28;
    h.site.driven = true;
    h.site.door.target = 1;
    this.blind(here ? 0 : 1, 5);
    if (here) this.tow = null;
  }

  leave(): void {
    if (this.phase !== 'dedans' || this.busy) return;
    const { h } = this;
    this.phase = 'depart';
    this.t = 0;
    h.closed();
    h.study(null);
    h.room.shade = 1;
    h.room.exit.target = 1;
    h.sound('porte');
    this.cam.k = 0;
  }

  /** Saute l'animation en cours. */
  skip(): void {
    if (this.phase === 'entree') {
      this.toRoom();
      this.t = 9;
    } else if (this.phase === 'arrivee') this.t = 9;
    else if (this.phase === 'depart') {
      this.toStreet();
      this.t = 9;
    } else if (this.phase === 'sortie') this.t = 9;
  }

  private blind(want: 0 | 1, rate: number, white = false): void {
    this.darkWant = want;
    this.darkRate = rate;
    this.veil.style.background = white ? '#e9eef6' : '#07090c';
  }

  private toRoom(): void {
    const { h } = this;
    this.phase = 'arrivee';
    this.t = 0;
    h.indoors(true);
    h.room.lights(false);
    h.room.door.open = 1;
    h.room.door.target = 0;
    this.bright = false;
    h.room.shade = 1;
    h.site.driven = false;
    h.site.door.target = 0;
    const v = h.car();
    h.place(ROOM.x - 8.2, ROOM.z, 0, ROOM.y);
    v.parked = true;
    v.electrical.headlights = v.electrical.soc > 0.1;
    this.tow = { v: 3.0, yaw: 0, line: ROOM.z };
    this.blind(0, 2.6);
    h.rig.technical(HOME(v), true);
    this.cam.k = 1;
  }

  private light(): void {
    if (this.bright) return;
    this.bright = true;
    this.h.room.lights(true);
  }

  private toStreet(): void {
    const { h } = this;
    this.phase = 'sortie';
    this.t = 0;
    h.indoors(false);
    h.room.exit.target = h.room.exit.open = 0;
    h.site.driven = true;
    h.site.door.open = 0.4;
    h.site.door.target = 1;
    const v = h.car();
    h.place(RING.x, -271.2, OUT, RING.y);
    v.parked = true;
    this.tow = { v: 0.4, yaw: OUT, line: RING.x };
    this.blind(0, 3);
    this.cam.k = 1;
  }

  private finish(): void {
    const { h } = this;
    const v = h.car();
    this.phase = 'dehors';
    this.tow = null;
    v.parked = false;
    h.site.driven = false;
    this.cam.k = 0;
    this.blind(0, 4);
    h.rig.chase();
    h.quiet(false);
  }

  /**
   * Montre cette voiture sur le plateau. Seule la dernière demande compte : on peut faire défiler les pièces sans attendre.
   * @param fresh autre voiture ou autre carrosserie : la lumière baisse, puis la voiture se dévoile.
   */
  show(config: CarConfig, fresh: boolean): void {
    this.pending = { config, fresh: fresh || (this.pending?.fresh ?? false) };
    if (!this.busy) void this.mount();
  }

  private async mount(): Promise<void> {
    const { h } = this;
    this.busy = true;
    while (this.pending) {
      const { config, fresh } = this.pending;
      if (fresh) {
        h.room.shade = 0.04;
        await wait(190);
        // pendant le noir, le joueur a peut-être déjà choisi autre chose
        if (this.pending && this.pending.config !== config) continue;
      } else await wait(30);
      this.pending = null;
      try {
        await h.swap(config);
        h.car().parked = true;
        if (fresh) h.reveal();
        h.sound('pose');
      } catch (err) {
        console.error('[garage] montage impossible', err);
      }
      if (!this.pending) h.room.shade = 1;
    }
    this.busy = false;
  }

  /** Commandes de la voiture pendant la visite : garée, mais on peut faire tourner et monter le moteur en régime. */
  inputs(d: DriveInputs): DriveInputs {
    if (this.tow) return { ...PARK, handbrake: 0, toggleIgnition: d.toggleIgnition };
    return { ...PARK, throttle: this.phase === 'dedans' ? Math.max(d.throttle, this.rev) : 0, toggleIgnition: d.toggleIgnition, toggleHeadlights: d.toggleHeadlights, horn: d.horn, doors: d.doors };
  }
  /** Coup d'accélérateur demandé par le bouton de l'interface (0 à 1). */
  rev = 0;

  /** Un pas de physique : le treuil impose la vitesse au sol, les roues suivent. */
  pull(): void {
    const w = this.tow;
    if (!w) return;
    const v = this.h.car();
    const b = v.body;
    const s = b.linvel();
    const p = b.translation();
    const [c, n] = [Math.cos(w.yaw), Math.sin(w.yaw)];
    // écart latéral à la ligne, rattrapé doucement
    const off = Math.abs(c) > 0.5 ? w.line - p.z : 0;
    const offX = Math.abs(n) > 0.5 ? w.line - p.x : 0;
    b.setLinvel({ x: c * w.v + offX * 1.5, y: s.y, z: -n * w.v + off * 1.5 }, true);
    const yaw = Math.atan2(-v.ch.fwd.z, v.ch.fwd.x);
    let d = w.yaw - yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const a = b.angvel();
    b.setAngvel({ x: a.x, y: d * 3, z: a.z }, true);
  }

  /** Avance l'histoire. `dt` : temps réel. */
  update(dt: number): void {
    this.dark += Math.sign(this.darkWant - this.dark) * Math.min(Math.abs(this.darkWant - this.dark), this.darkRate * dt);
    const o = smooth(this.dark).toFixed(3);
    if (this.veil.style.opacity !== o) {
      this.veil.style.opacity = o;
      this.veil.style.display = this.dark > 0.002 ? 'block' : 'none';
    }
    if (this.phase === 'dehors') return;
    this.t += dt;
    const { h, t } = this;
    const v = h.car();
    const p = v.ch.pos;
    const half = v.spec.length / 2;
    if (this.phase === 'entree') {
      if (t >= 0 && !this.tow && t < 2.8) {
        // noir : la voiture est mise dans l'axe de la porte
        h.place(RING.x, -276 - half - 3.4, IN, RING.y);
        v.parked = true;
        this.tow = { v: 0, yaw: IN, line: RING.x };
        this.blind(0, 3.4);
        h.sound('porte');
      }
      if (this.tow) {
        this.tow.v = t < 1.0 ? 0 : Math.min(3.6, (t - 1.0) * 2.6);
        if (p.z > -276 + half + 0.3) h.site.door.target = 0;
        if (p.z > -271.4) {
          this.tow.v = 0;
          this.blind(1, 3);
          if (this.dark >= 1) this.toRoom();
        } else if (p.z > -273.6) this.blind(1, 1.9);
      } else if (t >= 2.8) {
        // déjà à l'intérieur
        this.blind(1, 3);
        if (this.dark >= 1) this.toRoom();
      }
      const k = smooth(t / 4.6);
      this.cam.k = 1;
      this.cam.fov = 44;
      this.cam.p.set(RING.x - 5.2 + 1.3 * k, RING.y + 2.3 - 0.8 * k, -287.6 + 3.4 * k);
      this.cam.look.set(RING.x + 0.4, RING.y + 1.25, Math.min(p.z + 1.5, -274.5));
    } else if (this.phase === 'arrivee') {
      if (this.tow) {
        const left = ROOM.x - p.x;
        this.tow.v = left > 0.02 ? Math.min(3.0, Math.sqrt(2 * 1.5 * left)) : 0;
        if (left < 0.03 || t > 6) {
          this.tow = null;
          v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        }
      }
      if (t > 0.95) this.light();
      const k = smooth(t / 3.6);
      this.cam.k = 1 - smooth((t - 3.4) / 1.3);
      this.cam.fov = 44 - 4 * k;
      this.cam.p.set(ROOM.x + 6.9 - 0.9 * k, ROOM.y + 0.55 + 0.5 * k, ROOM.z + 2.7 + 1.5 * k);
      this.cam.look.set(p.x + 0.4, ROOM.y + 0.62, ROOM.z);
      if (t > 4.7) {
        if (this.tow || t >= 9) h.place(ROOM.x, ROOM.z, 0, ROOM.y);
        this.tow = null;
        this.cam.k = 0;
        this.phase = 'dedans';
        this.light();
        v.parked = true;
        v.electrical.headlights = false;
        h.opened();
      }
    } else if (this.phase === 'depart') {
      if (t > 1.0) {
        this.tow ??= { v: 0, yaw: 0, line: ROOM.z };
        this.tow.v = Math.min(4.2, (t - 1.0) * 2.6);
        if (t > 2.3) this.blind(1, 2.2, true);
        if (this.dark >= 1) this.toStreet();
      }
      const k = smooth(t / 1.4);
      this.cam.k = k;
      this.cam.fov = 44;
      this.cam.p.set(ROOM.x - 6.2, ROOM.y + 1.35, ROOM.z + 3.5);
      this.cam.look.set(p.x + 1.4, ROOM.y + 0.8, ROOM.z);
    } else if (this.phase === 'sortie') {
      const stop = -276 - half - 2.6;
      if (this.tow) this.tow.v = p.z > stop ? Math.min(3.4, 0.4 + t * 2.2, Math.sqrt(2 * 2.2 * (p.z - stop)) + 0.1) : 0;
      if (p.z < -276 - half) h.site.door.target = 0;
      this.cam.k = 1;
      this.cam.fov = 46;
      const k = smooth(t / 4);
      this.cam.p.set(RING.x + 4.9 - 0.5 * k, RING.y + 1.1 + 0.5 * k, -286.2 - 1.2 * k);
      this.cam.look.set(p.x, RING.y + 0.85, p.z - 0.6);
      if (p.z <= stop + 0.05 || t >= 8) {
        if (p.z > stop + 0.4) h.place(RING.x, stop, OUT, RING.y);
        v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        this.finish();
      }
    }
  }

  /** Après la caméra du jeu : pose celle de la scène, ou fond de l'une à l'autre. */
  camera(c: THREE.PerspectiveCamera): void {
    const { k, p, look, fov } = this.cam;
    if (!this.active || k <= 0) return;
    this.m.lookAt(p, look, c.up);
    this.q.setFromRotationMatrix(this.m);
    if (k >= 1) {
      c.position.copy(p);
      c.quaternion.copy(this.q);
      c.fov = fov;
      c.clearViewOffset();
    } else {
      c.position.lerp(p, k);
      c.quaternion.slerp(this.q, k);
      c.fov += (fov - c.fov) * k;
    }
    c.updateProjectionMatrix();
  }
}

/** Vue d'accueil de l'atelier, d'après la taille de la voiture. */
export const HOME = (v: Vehicle): TechShot => ({ target: [0.1, -0.12, 0], az: 36, el: 8, dist: 1.5 * v.spec.length + 0.35 });

const wait = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));
