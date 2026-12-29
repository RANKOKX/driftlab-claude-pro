import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { clamp, smoothstep } from '../sim/math';
import { Particles } from './fuelFx';

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

/** Fumée de gomme, débris de pneu, gaz d'échappement, fumée et étincelles de freins, fumée d'embrayage. Lecture seule de la simulation. */
export class DriveFx {
  readonly group = new THREE.Group();
  private readonly smoke = new Particles(1500, false, true);
  private readonly bits = new Particles(260, false);
  private readonly sparks = new Particles(200, true);
  private readonly acc = [0, 0, 0, 0];
  private readonly hot = [0, 0, 0, 0];
  private bitAcc = 0;
  private exhAcc = 0;
  private clutchAcc = 0;
  private steamAcc = 0;
  private grindAcc = 0;
  private readonly t = new THREE.Vector3();

  constructor(private readonly viewportHeight: () => number) {
    this.group.add(this.smoke.points, this.bits.points, this.sparks.points);
  }

  update(dt: number, v: Vehicle, camera: THREE.PerspectiveCamera): void {
    const scale = this.viewportHeight() / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (const s of [this.smoke, this.bits, this.sparks]) s.material.uniforms.scale.value = scale;
    const speed = Math.abs(v.speed);
    // radiateur percé ou eau qui bout : vapeur blanche à l'avant, gouttes au sol
    const cool = v.cooling;
    if ((cool.leak > 0.004 || cool.boiling) && cool.volume > 0.05 && cool.water > 60) {
      this.steamAcc = Math.min(this.steamAcc + dt * (8 + 60 * Math.min(cool.leak, 0.3)), 5);
      while (this.steamAcc >= 1) {
        this.steamAcc -= 1;
        this.t.set(1.7 + rnd(-0.12, 0.12), 0.2, rnd(-0.32, 0.32)).applyQuaternion(v.ch.quat).add(v.ch.pos);
        this.smoke.emit({ x: this.t.x, y: this.t.y, z: this.t.z, vx: v.ch.vel.x * 0.5 + rnd(-0.3, 0.3), vy: rnd(0.8, 1.7), vz: v.ch.vel.z * 0.5 + rnd(-0.3, 0.3), life: rnd(1.2, 2.6), s0: rnd(0.1, 0.18), s1: rnd(0.9, 1.7), c0: [0.95, 0.96, 0.98], c1: [0.9, 0.92, 0.95], a0: 0.34, drag: 1, gravity: -0.6 });
      }
    }
    // tôle qui racle : étincelles au point le plus appuyé
    if (v.crash.total > 3000 && v.ch.vel.length() > 3) {
      this.grindAcc = Math.min(this.grindAcc + dt * Math.min(v.crash.total / 250, 500), 24);
      const F = v.crash.force;
      let m = 0;
      for (let i = 1; i < F.length; i++) if (F[i] > F[m]) m = i;
      const p = v.crash.nodes[m].p;
      while (this.grindAcc >= 1) {
        this.grindAcc -= 1;
        this.t.set(p.x + v.crash.u[3 * m] + rnd(-0.1, 0.1), p.y + v.crash.u[3 * m + 1] + rnd(-0.12, 0.12), p.z + v.crash.u[3 * m + 2] + rnd(-0.12, 0.12)).applyQuaternion(v.ch.quat).add(v.ch.pos);
        this.sparks.emit({ x: this.t.x, y: Math.max(this.t.y, 0.03), z: this.t.z, vx: v.ch.vel.x * 0.7 + rnd(-2.5, 2.5), vy: rnd(0.2, 3), vz: v.ch.vel.z * 0.7 + rnd(-2.5, 2.5), life: rnd(0.2, 0.6), s0: 0.03, s1: 0.008, c0: [1, 0.88, 0.5], c1: [1, 0.35, 0.05], a0: 1, gravity: 9.81, drag: 0.4 });
      }
    }
    const vel = v.ch.vel;
    v.corners.forEach((c, i) => {
      const tire = v.tires[i];
      if (c.inContact) {
        // la gomme fume quand la température de contact dépasse ~130 °C ; le débit suit la puissance de frottement
        const vapor = smoothstep(115, 235, tire.flashC) * smoothstep(4000, 32000, tire.slipPower);
        const rate = vapor * (28 + 42 * clamp(tire.slipPower / 60000, 0, 1));
        this.acc[i] = Math.min(this.acc[i] + rate * dt, 6);
        // la fumée part dans le sens où la bande de roulement balaie le sol
        const rw = c.omega * c.reff;
        const fx = -c.axleDir.z;
        const fz = c.axleDir.x;
        const along = vel.x * fx + vel.z * fz;
        const throwV = clamp((along - rw) * 0.22, -5, 5);
        while (this.acc[i] >= 1) {
          this.acc[i] -= 1;
          const side = rnd(-0.5, 0.5) * c.axle.tire.width;
          const dense = 0.16 + 0.3 * vapor;
          this.smoke.emit({
            x: c.contact.x + c.axleDir.x * side + rnd(-0.08, 0.08),
            y: c.contact.y + rnd(0.05, 0.16),
            z: c.contact.z + c.axleDir.z * side + rnd(-0.08, 0.08),
            vx: vel.x * 0.32 + fx * throwV + rnd(-0.5, 0.5),
            vy: rnd(0.25, 0.9),
            vz: vel.z * 0.32 + fz * throwV + rnd(-0.5, 0.5),
            life: rnd(1.6, 3.6),
            s0: rnd(0.28, 0.42),
            s1: rnd(2.0, 3.8),
            c0: [0.86, 0.87, 0.9],
            c1: [0.74, 0.76, 0.8],
            a0: dense,
            drag: 1.15,
            gravity: -0.12,
          });
        }
        // miettes de gomme arrachées
        this.bitAcc += smoothstep(12000, 60000, tire.slipPower) * 26 * dt;
        while (this.bitAcc >= 1) {
          this.bitAcc -= 1;
          this.bits.emit({ x: c.contact.x, y: c.contact.y + 0.03, z: c.contact.z, vx: vel.x * 0.4 + fx * throwV * 1.6 + rnd(-1.2, 1.2), vy: rnd(0.6, 2.6), vz: vel.z * 0.4 + fz * throwV * 1.6 + rnd(-1.2, 1.2), life: rnd(0.35, 0.8), s0: 0.028, s1: 0.02, c0: [0.03, 0.03, 0.03], c1: [0.05, 0.05, 0.05], a0: 1, gravity: 9.81, drag: 0.5 });
        }
      }
      // freins très chauds : fumée de garniture et étincelles en freinant
      const t = c.temp;
      if (t > 500 && c.inContact) {
        this.hot[i] += clamp((t - 500) / 300, 0, 1) * 18 * dt;
        while (this.hot[i] >= 1) {
          this.hot[i] -= 1;
          this.smoke.emit({ x: c.hub.x, y: c.hub.y + 0.15, z: c.hub.z, vx: vel.x * 0.5 + rnd(-0.2, 0.2), vy: rnd(0.4, 1.0), vz: vel.z * 0.5 + rnd(-0.2, 0.2), life: rnd(0.8, 1.6), s0: 0.12, s1: 0.8, c0: [0.35, 0.33, 0.3], c1: [0.55, 0.55, 0.55], a0: 0.4, drag: 1 });
          if (t > 600 && v.brakeEff > 0.3 && speed > 8 && Math.random() < 0.5)
            this.sparks.emit({ x: c.hub.x, y: c.hub.y - 0.15, z: c.hub.z, vx: vel.x * 0.6 + rnd(-1, 1), vy: rnd(-0.5, 1.2), vz: vel.z * 0.6 + rnd(-1, 1), life: rnd(0.15, 0.4), s0: 0.035, s1: 0.01, c0: [1, 0.85, 0.4], c1: [1, 0.35, 0.05], a0: 1, gravity: 9.81, drag: 0.6 });
        }
      }
    });
    // échappement : légère vapeur moteur tournant, proportionnelle au débit d'air réel
    const e = v.engine;
    if (e.running) {
      this.exhAcc += (4 + e.airFlowKgs * 160) * dt;
      while (this.exhAcc >= 1) {
        this.exhAcc -= 1;
        const p = this.t.set(-2.2, -0.24, rnd(-0.18, 0.18)).applyQuaternion(v.ch.quat).add(v.ch.pos);
        const out = 1.2 + e.airFlowKgs * 60;
        this.smoke.emit({ x: p.x, y: p.y, z: p.z, vx: vel.x - v.ch.fwd.x * out + rnd(-0.1, 0.1), vy: rnd(0.05, 0.35), vz: vel.z - v.ch.fwd.z * out + rnd(-0.1, 0.1), life: rnd(0.5, 1.1), s0: 0.07, s1: rnd(0.4, 0.75), c0: [0.72, 0.74, 0.78], c1: [0.8, 0.82, 0.85], a0: 0.1, drag: 2.2 });
      }
    }
    // embrayage qui brûle : fumée sous la cloche
    const burn = smoothstep(300, 480, v.clutch.liningC);
    if (burn > 0) {
      this.clutchAcc += burn * 22 * dt;
      while (this.clutchAcc >= 1) {
        this.clutchAcc -= 1;
        const p = this.t.set(0.78, -0.36, rnd(-0.15, 0.15)).applyQuaternion(v.ch.quat).add(v.ch.pos);
        this.smoke.emit({ x: p.x, y: p.y, z: p.z, vx: vel.x * 0.6 + rnd(-0.6, 0.6), vy: rnd(0.2, 0.8), vz: vel.z * 0.6 + rnd(-0.9, 0.9), life: rnd(1, 2.2), s0: 0.16, s1: 1.2, c0: [0.5, 0.48, 0.44], c1: [0.62, 0.62, 0.62], a0: 0.4, drag: 1.2 });
      }
    }
    this.smoke.update(dt);
    this.bits.update(dt);
    this.sparks.update(dt);
  }

  reset(): void {
    this.smoke.clear();
    this.bits.clear();
    this.sparks.clear();
  }
}
