import * as THREE from 'three';
import type { CarConfig } from '../garage/config';
import { clamp } from '../sim/math';
import type { DriveMode, Vehicle } from '../sim/vehicle';

/** Couleur des LED pour chaque mode de conduite. */
export const MODE_COLOR: Record<DriveMode, number> = { eco: 0x1fff6a, confort: 0x2a7bff, sport: 0xff1c10 };

/** Lueur sur la route : un halo qui déborde de la caisse, plus vif sous les tubes. */
function poolTexture(): THREE.CanvasTexture {
  const [w, h] = [256, 160];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [u, v] = [Math.abs((x / (w - 1)) * 2 - 1), Math.abs((y / (h - 1)) * 2 - 1)];
      const d = Math.pow(Math.pow(u, 3) + Math.pow(v, 3), 1 / 3);
      const edge = Math.exp(-(((d - 0.6) / 0.2) ** 2));
      const a = clamp((1 - d) * 3.2, 0, 1) * (0.42 + 0.58 * edge);
      const i = 4 * (y * w + x);
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(255 * a * a * (3 - 2 * a));
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let pool: THREE.CanvasTexture | null = null;

/**
 * LED d'ambiance : filets de l'habitacle, tubes sous la caisse et lumière qu'ils jettent sur la route. La couleur est fixe, ou suit le mode
 * de conduite ; un changement de mode se voit d'un éclat.
 */
export class Glow {
  /** Filets de l'habitacle ; tubes extérieurs. */
  readonly strip = new THREE.MeshBasicMaterial({ color: 0, toneMapped: false });
  readonly tube = new THREE.MeshBasicMaterial({ color: 0, toneMapped: false });
  readonly color = new THREE.Color();
  /** Force du moment (0 : éteintes). */
  power = 0;
  readonly floor: THREE.Mesh;
  /** Tubes, dans le repère de la voiture. */
  readonly tubes = new THREE.Group();
  private readonly pool: THREE.MeshBasicMaterial;
  private readonly goal = new THREE.Color();
  private readonly n = new THREE.Vector3();
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private t = 0;
  private flash = 0;
  private mode: DriveMode = 'confort';

  constructor(public config: CarConfig | null, v: Vehicle) {
    this.pool = new THREE.MeshBasicMaterial({ map: (pool ??= poolTexture()), color: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.pool);
    this.floor.renderOrder = 3;
    this.floor.visible = false;
    const { reach } = v.plan;
    // rentrés sous les bas de caisse : on voit leur lumière sur la route, à peine les tubes
    const y = -reach.low + 0.03;
    const w = reach.side - 0.23;
    const [a, b] = [reach.front - 0.42, -reach.rear + 0.42];
    const wb = v.spec.wheelbase;
    const cx = (v.corners[0].x + v.corners[2].x) / 2;
    const add = (lx: number, lz: number, x: number, z: number): void => {
      const q = new THREE.Mesh(new THREE.BoxGeometry(lx, 0.012, lz), this.tube);
      q.position.set(x, y, z);
      this.tubes.add(q);
    };
    for (const e of [-1, 1]) add(wb - 0.95, 0.018, cx, e * w);
    for (const x of [a, b]) add(0.018, 1.0, x, 0);
  }

  get inside(): boolean {
    return this.config?.glow === 'habitacle' || this.config?.glow === 'tout';
  }
  get under(): boolean {
    return this.config?.glow === 'dessous' || this.config?.glow === 'tout';
  }

  update(dt: number, v: Vehicle, night: boolean, pos: THREE.Vector3, quat: THREE.Quaternion, ground: number): void {
    const c = this.config;
    // branchées droit sur la batterie : elles éclairent même contact coupé
    const live = !!c && c.glow !== 'aucune' && v.electrical.voltage > 8;
    this.power += ((live ? 1 : 0) - this.power) * (1 - Math.exp(-5 * dt));
    this.t += dt;
    if (v.driveMode !== this.mode) {
      this.mode = v.driveMode;
      if (c?.glowColor === 'mode') this.flash = 1;
    }
    this.flash *= Math.exp(-3.2 * dt);
    const fx = c?.glowFx ?? 'fixe';
    if (fx === 'arc') this.goal.setHSL((this.t * 0.08) % 1, 1, 0.5);
    else this.goal.set(!c || c.glowColor === 'mode' ? MODE_COLOR[v.driveMode] : c.glowColor);
    this.color.lerp(this.goal, 1 - Math.exp(-6 * dt));
    const rev = clamp(Math.abs(v.thermal ? v.rpm / v.spec.engine.limiterRpm : v.speed / 45), 0, 1);
    const k = this.power * (fx === 'respire' ? 0.55 + 0.45 * Math.sin(this.t * 1.9) : fx === 'vitesse' ? 0.35 + 1.1 * rev * rev : 1) * (1 + 2.2 * this.flash);
    this.strip.color.copy(this.color).multiplyScalar(this.inside ? k * (night ? 1.7 : 2.4) : 0);
    this.tube.color.copy(this.color).multiplyScalar(this.under ? k * 1.9 : 0);
    this.tubes.visible = this.under;
    const h = pos.y - ground - v.spec.cgHeight;
    const near = clamp(1 - (h - 0.1) / 0.8, 0, 1);
    this.floor.visible = this.under && k > 0.01 && near > 0;
    if (!this.floor.visible) return;
    this.pool.color.copy(this.color).multiplyScalar(k * near * (night ? 0.24 : 0.3));
    this.n.set(0, 1e-4, 0);
    for (const q of v.corners) if (q.inContact && q.normal.y > 0.7) this.n.add(q.normal);
    this.n.normalize();
    this.x.set(1, 0, 0).applyQuaternion(quat);
    this.x.addScaledVector(this.n, -this.x.dot(this.n)).normalize();
    this.y.crossVectors(this.n, this.x);
    this.floor.quaternion.setFromRotationMatrix(this.m.makeBasis(this.x, this.y, this.n));
    this.floor.scale.set(v.spec.length * 1.62, v.spec.width * 1.95, 1);
    this.floor.position.set(pos.x, ground, pos.z).addScaledVector(this.n, 0.018);
  }

  dispose(): void {
    this.floor.removeFromParent();
    this.floor.geometry.dispose();
    this.pool.dispose();
    this.strip.dispose();
    this.tube.dispose();
  }
}
