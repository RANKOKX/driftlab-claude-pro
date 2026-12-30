import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Controls } from '../input/controls';
import { clamp, smoothstep } from '../sim/math';

export const CAMERA_NAMES = ['Poursuite', 'Intérieur', 'Inspection (orbite)', 'Libre', 'Technique'];

/** Point de vue attaché à la voiture : cible (repère châssis), azimut (0 = devant, 90 = à droite), élévation (°), distance (m). */
export interface TechShot {
  target: [number, number, number];
  az: number;
  el: number;
  dist: number;
}

const angleDiff = (a: number, b: number): number => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

/** Quatre caméras : poursuite, intérieur (tête mobile à la souris), inspection autour de la voiture, libre (clic droit + ZQSD/WASD, E/F monter-descendre). */
export class CameraRig {
  mode = 0;
  /** Amplitude de secousse (m) appliquée après le calcul de la caméra (explosion, impacts). */
  shake = 0;
  private readonly orbit: OrbitControls;
  private yaw = 0;
  private near = 1;
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private headYaw = 0;
  private headPitch = 0;
  private freeYaw = 0;
  private freePitch = 0;
  private rmb = false;
  private readonly shot = { t: new THREE.Vector3(0, -0.1, 0), az: 40, el: 22, dist: 5 };
  private readonly goal = { t: new THREE.Vector3(0, -0.1, 0), az: 40, el: 22, dist: 5 };
  private techYaw = 0;
  /** Taille de la voiture suivie : longueur par rapport à celle d'origine, hauteur au-dessus de son centre de gravité. */
  size = { long: 1, top: 0.8 };
  /** Décalage horizontal de l'image (fraction de largeur) pour laisser la place au panneau. */
  shift = 0;
  private drag = false;
  /** Doigts (ou souris) posés sur l'image. */
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private readonly lastCar = new THREE.Vector3();
  private initialised = false;
  private readonly t1 = new THREE.Vector3();
  private readonly t2 = new THREE.Vector3();
  private readonly fix = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);

  /** Hauteur du sol, et longueur libre dans une direction : la caméra ne passe ni sous terre ni dans un immeuble. */
  floor: (x: number, z: number) => number = () => 0;
  room: (from: THREE.Vector3, dir: THREE.Vector3, max: number) => number = (_f, _d, max) => max;
  /** Pièce fermée où la caméra doit rester (garage). */
  box: THREE.Box3 | null = null;

  constructor(private readonly camera: THREE.PerspectiveCamera, dom: HTMLElement, private readonly controls: Controls) {
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.minDistance = 1.2;
    this.orbit.maxDistance = 30;
    this.orbit.enabled = false;
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('pointerdown', (e) => {
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (e.button === 2) this.rmb = true;
      if (e.button === 0) this.drag = true;
    });
    dom.addEventListener(
      'wheel',
      (e) => {
        if (this.mode !== 4) return;
        e.preventDefault();
        this.goal.dist = clamp(this.goal.dist * Math.exp(e.deltaY * 0.001), 0.45, 14);
      },
      { passive: false },
    );
    const lift = (e: PointerEvent): void => {
      this.fingers.delete(e.pointerId);
      if (e.button === 2) this.rmb = false;
      if (e.button === 0 || e.type === 'pointercancel') this.drag = this.fingers.size > 0;
    };
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    window.addEventListener('pointermove', (e) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      const spread = (): number => {
        const [a, b] = [...this.fingers.values()];
        return Math.hypot(a.x - b.x, a.y - b.y);
      };
      // deux doigts : on s'éloigne ou on s'approche
      const pinch = this.fingers.size === 2 && this.mode === 4 ? spread() : 0;
      const dx = e.clientX - f.x;
      const dy = e.clientY - f.y;
      f.x = e.clientX;
      f.y = e.clientY;
      if (pinch) {
        this.goal.dist = clamp((this.goal.dist * pinch) / Math.max(spread(), 20), 0.45, 14);
        return;
      }
      if (this.mode === 4 && this.drag) {
        this.goal.az += dx * 0.35;
        this.goal.el = clamp(this.goal.el + dy * 0.3, -35, 86);
      } else if (this.mode === 1 && this.drag) {
        this.headYaw = clamp(this.headYaw - dx * 0.004, -2.2, 2.2);
        this.headPitch = clamp(this.headPitch - dy * 0.004, -0.9, 0.9);
      } else if (this.mode === 3 && this.rmb) {
        this.freeYaw -= dx * 0.0035;
        this.freePitch = clamp(this.freePitch - dy * 0.0035, -1.5, 1.5);
      }
    });
  }

  /** Passe en caméra technique (ou change de cible) : le mouvement est progressif, sauf à la première image. */
  technical(s: TechShot, snap = false): void {
    if (this.mode !== 4) {
      this.mode = 4;
      this.orbit.enabled = false;
      this.controls.suppress = false;
      this.initialised = false;
    }
    this.goal.t.set(...s.target);
    // chemin le plus court en azimut
    this.goal.az = s.az + 360 * Math.round((this.shot.az - s.az) / 360);
    this.goal.el = s.el;
    this.goal.dist = s.dist;
    if (snap) {
      this.shot.t.copy(this.goal.t);
      this.shot.az = this.goal.az;
      this.shot.el = this.goal.el;
      this.shot.dist = this.goal.dist;
    }
  }

  /** S'assoit à la place du conducteur. */
  cabin(): void {
    this.mode = 1;
    this.orbit.enabled = false;
    this.headYaw = this.headPitch = 0;
    this.camera.clearViewOffset();
  }

  /** Revient à la caméra de poursuite. */
  chase(): void {
    this.mode = 0;
    this.orbit.enabled = false;
    this.initialised = false;
    this.camera.clearViewOffset();
  }

  get name(): string {
    return CAMERA_NAMES[this.mode];
  }

  next(): void {
    this.mode = (this.mode + 1) % 4;
    this.camera.clearViewOffset();
    this.orbit.enabled = this.mode === 2;
    this.initialised = false;
    this.controls.suppress = false;
    if (this.mode === 1) {
      this.headYaw = 0;
      this.headPitch = 0;
    }
    if (this.mode === 3) {
      const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.freeYaw = e.y;
      this.freePitch = e.x;
    }
  }

  update(dt: number, carPos: THREE.Vector3, carQuat: THREE.Quaternion, carVel: THREE.Vector3, eye: THREE.Vector3): void {
    const cam = this.camera;
    const speed = carVel.length();
    if (this.mode === 0) {
      cam.fov = 62 + 10 * smoothstep(10, 70, speed);
      const fwd = this.t1.set(1, 0, 0).applyQuaternion(carQuat);
      const carYaw = Math.atan2(-fwd.z, fwd.x);
      let target = carYaw;
      if (speed > 4) target = carYaw + angleDiff(Math.atan2(-carVel.z, carVel.x), carYaw) * 0.45 * smoothstep(4, 12, speed);
      if (!this.initialised) this.yaw = target;
      this.yaw += angleDiff(target, this.yaw) * (1 - Math.exp(-3.4 * dt));
      const dist = 5.9 * (0.35 + 0.65 * this.size.long) + speed * 0.025;
      const desired = this.t2.set(carPos.x - Math.cos(this.yaw) * dist, carPos.y + 0.95 + this.size.top, carPos.z + Math.sin(this.yaw) * dist);
      desired.y = Math.max(desired.y, this.floor(desired.x, desired.z) + 0.6);
      if (!this.initialised) {
        this.pos.copy(desired);
        this.initialised = true;
      } else this.pos.lerp(desired, 1 - Math.exp(-9 * dt));
      this.look.set(carPos.x + Math.cos(this.yaw) * 2.5, carPos.y + 0.55, carPos.z - Math.sin(this.yaw) * 2.5);
      cam.position.copy(this.pos);
      // un mur entre la voiture et la caméra : on se rapproche
      const from = this.t1.set(carPos.x, carPos.y + 0.95, carPos.z);
      const dir = this.t2.subVectors(this.pos, from);
      const len = dir.length();
      const free = this.room(from, dir.divideScalar(len || 1), len + 0.3) - 0.3;
      this.near += (Math.min(1, Math.max(free, 1.4) / (len || 1)) - this.near) * (free < len * this.near ? 1 : 1 - Math.exp(-3 * dt));
      cam.position.copy(from).addScaledVector(dir, len * this.near);
      cam.lookAt(this.look);
    } else if (this.mode === 1) {
      cam.fov = 78;
      cam.position.copy(eye);
      const head = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.headPitch, this.headYaw, 0, 'YXZ'));
      cam.quaternion.copy(carQuat).multiply(this.fix).multiply(head);
    } else if (this.mode === 2) {
      cam.fov = 50;
      if (!this.initialised) {
        this.orbit.target.copy(carPos).add(new THREE.Vector3(0, 0.3, 0));
        cam.position.copy(carPos).add(new THREE.Vector3(4.2 * this.size.long, 1.0 + this.size.top, 3.6 * this.size.long));
        this.lastCar.copy(carPos);
        this.initialised = true;
      }
      const delta = this.t1.subVectors(carPos, this.lastCar);
      this.orbit.target.add(delta);
      cam.position.add(delta);
      this.lastCar.copy(carPos);
      this.orbit.update();
    } else if (this.mode === 4) {
      cam.fov = 40;
      const fwd = this.t1.set(1, 0, 0).applyQuaternion(carQuat);
      const yaw = Math.atan2(-fwd.z, fwd.x);
      if (!this.initialised) {
        this.techYaw = yaw;
        this.initialised = true;
      }
      this.techYaw += angleDiff(yaw, this.techYaw) * (1 - Math.exp(-14 * dt));
      const s = this.shot;
      const g = this.goal;
      const k = 1 - Math.exp(-5 * dt);
      s.t.lerp(g.t, k);
      s.az += (g.az - s.az) * k;
      s.el += (g.el - s.el) * k;
      s.dist += (g.dist - s.dist) * k;
      const az = (s.az * Math.PI) / 180;
      const el = (s.el * Math.PI) / 180;
      // repère horizontal lié au cap : on voit la caisse prendre du roulis et du tangage
      const up = this.t2.set(0, 1, 0);
      const target = this.look.copy(s.t).applyAxisAngle(up, this.techYaw).add(carPos);
      this.pos.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).applyAxisAngle(up, this.techYaw).multiplyScalar(s.dist).add(target);
      if (this.box) this.box.clampPoint(this.pos, this.pos);
      else this.pos.y = Math.max(this.pos.y, Math.min(this.floor(this.pos.x, this.pos.z), carPos.y) + 0.06);
      cam.position.copy(this.pos);
      cam.lookAt(target);
      const w = window.innerWidth;
      const h = window.innerHeight;
      cam.setViewOffset(w, h, Math.round(w * this.shift), 0, w, h);
    } else {
      cam.fov = 62;
      this.controls.suppress = this.rmb;
      cam.quaternion.setFromEuler(new THREE.Euler(this.freePitch, this.freeYaw, 0, 'YXZ'));
      if (this.rmb) {
        const k = this.controls;
        const v = (k.isDown('shift') ? 18 : 6) * dt;
        const f = this.t1.set(0, 0, -1).applyQuaternion(cam.quaternion);
        const r = this.t2.set(1, 0, 0).applyQuaternion(cam.quaternion);
        if (k.isDown('w') || k.isDown('z')) cam.position.addScaledVector(f, v);
        if (k.isDown('s')) cam.position.addScaledVector(f, -v);
        if (k.isDown('d')) cam.position.addScaledVector(r, v);
        if (k.isDown('a') || k.isDown('q')) cam.position.addScaledVector(r, -v);
        if (k.isDown('e')) cam.position.y += v;
        if (k.isDown('f')) cam.position.y -= v;
      }
      cam.position.y = Math.max(cam.position.y, this.floor(cam.position.x, cam.position.z) + 0.15);
    }
    if (this.shake > 0.002) {
      cam.position.x += (Math.random() - 0.5) * this.shake;
      cam.position.y += (Math.random() - 0.5) * this.shake;
      cam.position.z += (Math.random() - 0.5) * this.shake;
    }
    cam.updateProjectionMatrix();
  }
}
