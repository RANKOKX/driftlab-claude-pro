import { Quaternion, Vector3 } from 'three';
import { penetration, type CrashBody, type PanelId } from './body';
import type { ChassisState } from './corner';
import { clamp } from './math';
import type { PhysicsWorld } from './world';

interface PanelSpec {
  id: PanelId;
  label: string;
  hinge: [number, number, number];
  /** Axe de charnière : + = ouverture. */
  axis: [number, number, number];
  /** De la charnière vers la serrure, panneau fermé. */
  arm: [number, number, number];
  mass: number;
  area: number;
  open: number; // butée (rad)
  /** Demi-dimensions et centre (depuis la charnière) du panneau, s'il est arraché. */
  half: [number, number, number];
  center: [number, number, number];
  /** Vérin à gaz : couple qui aide à ouvrir (N·m). */
  strut: number;
}

export const PANELS: PanelSpec[] = [
  { id: 'porteG', label: 'Portière gauche', hinge: [0.68, 0.08, -0.93], axis: [0, -1, 0], arm: [-1.4, 0, 0], mass: 27, area: 1.0, open: 1.18, half: [0.7, 0.32, 0.05], center: [-0.7, 0, 0], strut: 0 },
  { id: 'porteD', label: 'Portière droite', hinge: [0.68, 0.08, 0.93], axis: [0, 1, 0], arm: [-1.4, 0, 0], mass: 27, area: 1.0, open: 1.18, half: [0.7, 0.32, 0.05], center: [-0.7, 0, 0], strut: 0 },
  { id: 'capot', label: 'Capot', hinge: [0.64, 0.41, 0], axis: [0, 0, 1], arm: [1.3, -0.14, 0], mass: 13, area: 1.3, open: 1.05, half: [0.65, 0.04, 0.6], center: [0.65, -0.05, 0], strut: 70 },
  { id: 'coffre', label: 'Coffre', hinge: [-1.48, 0.62, 0], axis: [0, 0, -1], arm: [-0.84, -0.2, 0], mass: 15, area: 0.8, open: 1.1, half: [0.42, 0.07, 0.48], center: [-0.42, -0.08, 0], strut: 95 },
];

/**
 * La loi (norme FMVSS 206) impose qu'une serrure et une charnière de portière tiennent au moins 11 000 N en long et 8 900 N en travers.
 * Les pièces de série dépassent ce minimum : marge de 1,6.
 */
const MARGIN = 1.6;
const LATCH_LONG = 11000 * MARGIN;
const LATCH_CROSS = 8900 * MARGIN;

const r = new Vector3();
const x = new Vector3();
const n = new Vector3();
const f = new Vector3();
const t = new Vector3();
const q = new Quaternion();

/** Portière, capot ou coffre : un panneau qui a sa masse et tourne sur sa charnière, retenu par une serrure tant qu'elle tient. */
export class HingedPanel {
  angle = 0;
  rate = 0;
  latched = true;
  detached = false;
  /** Tôle déformée autour de la serrure : le panneau reste coincé. */
  jammed = false;
  strap = true;
  /** Main qui pousse (+1) ou tire (−1) ; elle lâche une fois le panneau en place. */
  hand = 0;
  /** Vitre : 0 = fermée, 1 = descendue. */
  glass = 0;
  glassOk = true;
  latchForce = 0;
  /** Vient de se fermer / casser (événements lus par le rendu). */
  readonly axis: Vector3;
  readonly hinge: Vector3;
  readonly arm: Vector3;
  readonly inertia: number;
  private readonly vPrev = new Vector3();
  private readonly acc = new Vector3();
  private readonly wPrev = new Vector3();
  private readonly alpha = new Vector3();
  private fresh = true;

  constructor(readonly spec: PanelSpec) {
    this.axis = new Vector3(...spec.axis);
    this.hinge = new Vector3(...spec.hinge);
    this.arm = new Vector3(...spec.arm);
    this.inertia = (spec.mass * this.arm.lengthSq()) / 3;
  }

  get isOpen(): boolean {
    return this.detached || this.angle > 0.03;
  }

  /** Position d'un point du panneau (donné fermé, depuis la charnière) dans le repère châssis. */
  place(p: Vector3): Vector3 {
    return p.applyQuaternion(q.setFromAxisAngle(this.axis, this.angle)).add(this.hinge);
  }

  toggle(): void {
    if (this.detached) return;
    if (this.latched) {
      if (this.jammed) return;
      this.latched = false;
      this.hand = 1;
    } else this.hand = this.angle > 0.4 ? -1 : this.hand > 0 ? -1 : 1;
  }

  reset(): void {
    this.angle = this.rate = this.hand = this.glass = this.latchForce = 0;
    this.latched = this.strap = this.glassOk = true;
    this.detached = this.jammed = false;
    this.fresh = true;
  }

  /** @returns 'arraché' si la charnière vient de céder. */
  step(dt: number, ch: ChassisState, crash: CrashBody, physics: PhysicsWorld, react: (F: Vector3, at: Vector3) => void): boolean {
    if (this.detached) return false;
    const { spec } = this;
    const w = this.arm.length();
    // accélération de la charnière (repère monde), légèrement lissée
    r.copy(this.hinge).applyQuaternion(ch.quat);
    const vh = t.crossVectors(ch.angVel, r).add(ch.vel);
    if (this.fresh) {
      this.vPrev.copy(vh);
      this.wPrev.copy(ch.angVel);
      this.acc.set(0, 0, 0);
      this.alpha.set(0, 0, 0);
      this.fresh = false;
    }
    const k = 1 - Math.exp(-dt / 0.008);
    this.acc.lerp(x.copy(vh).sub(this.vPrev).multiplyScalar(1 / dt), k);
    this.alpha.lerp(x.copy(ch.angVel).sub(this.wPrev).multiplyScalar(1 / dt), k);
    this.vPrev.copy(vh);
    this.wPrev.copy(ch.angVel);

    q.copy(ch.quat).invert();
    const g = x.set(0, -9.81, 0).sub(this.acc).applyQuaternion(q); // pesanteur apparente, repère châssis
    const gx = g.x;
    const gy = g.y;
    const gz = g.z;
    const al = f.copy(this.alpha).applyQuaternion(q).dot(this.axis);
    const wind = new Vector3().copy(ch.vel).applyQuaternion(q).multiplyScalar(-1);
    // panneau ouvert de `angle`
    q.setFromAxisAngle(this.axis, this.angle);
    const cg = r.copy(this.arm).multiplyScalar(0.5).applyQuaternion(q);
    const normal = n.crossVectors(this.axis, cg).normalize(); // sens d'ouverture
    let T = t.set(gx, gy, gz).multiplyScalar(spec.mass).dot(normal) * w * 0.5 - this.inertia * al;
    // vent relatif : il pousse un panneau ouvert, et la dépression du capot l'aspire vers le haut
    const vn = wind.dot(normal);
    T += 0.6 * 1.2 * spec.area * vn * Math.abs(vn) * w * 0.5;
    if (spec.id === 'capot') T += 0.6 * 0.28 * spec.area * wind.x * wind.x * w * 0.5;
    if (spec.strut) T += spec.strut * clamp((this.angle - 0.25) / 0.2, 0, 1) - 45 * this.rate; // vérin à gaz : il soutient et amortit

    // tôle froissée autour de la serrure et des bords
    const d = x.set(0, 0, 0);
    crash.dispAt(f.copy(this.arm).multiplyScalar(0.92).add(this.hinge), d);
    const bend = d.length();
    if (bend > 0.05) this.jammed = true;
    if (spec.id !== 'capot' && spec.id !== 'coffre') {
      crash.dispAt(f.copy(this.arm).multiplyScalar(0.5).add(this.hinge).setY(0.45), d);
      if (this.glassOk && Math.max(bend, d.length()) > 0.04) this.glassOk = false; // verre trempé : il éclate d'un coup
    }

    const hingeLoad = spec.mass * Math.hypot(gx, gy, gz);
    if (this.latched) {
      this.latchForce = Math.abs(T) / w;
      const limit = Math.abs(gx) > Math.abs(gz) ? LATCH_LONG : LATCH_CROSS;
      if (this.latchForce > limit || bend > 0.24) {
        this.latched = false;
        this.rate = 0.5;
      } else {
        this.angle = this.rate = 0;
        return false;
      }
    } else this.latchForce = 0;

    // main, frottement de charnière, crans d'arrêt, butée
    if (this.hand) {
      // une main accompagne le panneau : elle pousse, puis le retient s'il va trop vite ; pour fermer, elle le claque
      const force = spec.strut ? 165 : 36;
      T += this.jammed ? this.hand * 15 : clamp((spec.strut ? 420 : 70) * ((this.hand > 0 ? 1.3 * clamp((spec.open - this.angle) / 0.3, 0.15, 1) : -1.7) - this.rate), -force, force);
      if (this.hand > 0 && this.angle > spec.open * 0.94) this.hand = 0;
    }
    if (!spec.strut)
      for (const a of [spec.open * 0.55, spec.open * 0.93]) {
        const e = (this.angle - a) / 0.07;
        T -= 24 * e * Math.exp(-e * e);
      }
    const max = this.strap ? spec.open : 2.5;
    if (this.angle > max) {
      const stop = 2.6e4 * (this.angle - max) * (this.rate < 0 ? 0.15 : 1) + 520 * Math.max(this.rate, 0); // butée en caoutchouc : elle rend peu d'énergie
      T -= stop;
      if (this.strap && stop > (spec.strut ? 2600 : 1400)) this.strap = false; // l'arrêt de porte casse : le panneau part jusqu'à l'aile
    }
    // panneau ouvert qui touche un obstacle
    let load = hingeLoad;
    for (const p of spec.strut && bend > 0.08 ? [] : physics.props) {
      const c = p.body.translation();
      if (Math.hypot(c.x - ch.pos.x, c.z - ch.pos.z) > 4 + (p.radius ?? Math.hypot(...p.half))) continue;
      const rot = p.body.rotation();
      for (const u of [1, 0.6])
        for (const h of [-0.18, 0.16]) {
          this.place(f.copy(this.arm).multiplyScalar(u).addScaledVector(spec.strut ? t.set(0, 0, 1) : t.set(0, 1, 0), h * (spec.strut ? 2.5 : 1)));
          const at = f.applyQuaternion(ch.quat).clone();
          const pen = penetration(p, c, rot, f.copy(at).add(ch.pos), x);
          if (pen <= 0) continue;
          const F = Math.min(1.4e5 * pen, 16000);
          load += F;
          const Fw = x.clone().multiplyScalar(F);
          react(Fw, at);
          const lever = this.arm.clone().multiplyScalar(u).applyQuaternion(q.setFromAxisAngle(this.axis, this.angle));
          T += lever.cross(Fw.applyQuaternion(q.copy(ch.quat).invert())).dot(this.axis);
        }
    }
    if (load > LATCH_LONG || this.angle > 2.45) {
      this.detached = true;
      return true;
    }
    const free = this.rate + (dt * T) / this.inertia;
    const fr = (dt * ((this.jammed ? 45 : spec.strut ? 2 : 6) + 1.8 * Math.abs(this.rate))) / this.inertia;
    this.rate = Math.abs(free) <= fr ? 0 : free - Math.sign(free) * fr;
    this.angle += dt * this.rate;
    if (this.angle <= 0) {
      this.angle = 0;
      if (this.rate < -0.45 && !this.jammed) {
        this.latched = true; // claquée assez fort : la serrure s'enclenche
        this.rate = 0;
        this.hand = 0;
      } else this.rate *= -0.2;
    }
    return false;
  }
}
