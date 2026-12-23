import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { clamp } from '../sim/math';
import { Particles } from './fuelFx';

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

/** Fumée de pneu (glissement réel), fumée et étincelles de freins très chauds. Lecture seule de la simulation. */
export class DriveFx {
  readonly group = new THREE.Group();
  private readonly smoke = new Particles(600, false);
  private readonly sparks = new Particles(200, true);
  private readonly acc = [0, 0, 0, 0];
  private readonly hot = [0, 0, 0, 0];

  constructor(private readonly viewportHeight: () => number) {
    this.group.add(this.smoke.points, this.sparks.points);
  }

  update(dt: number, v: Vehicle, camera: THREE.PerspectiveCamera): void {
    const scale = this.viewportHeight() / (2 * Math.tan((camera.fov * Math.PI) / 360));
    this.smoke.material.uniforms.scale.value = scale;
    this.sparks.material.uniforms.scale.value = scale;
    const speed = Math.abs(v.speed);
    v.corners.forEach((c, i) => {
      // puissance de glissement : force × vitesse de glissement au contact
      if (c.inContact) {
        const slipSpeed = Math.abs(c.slipRatio) * Math.max(speed, Math.abs(c.omega * c.reff)) + Math.abs(Math.sin(c.slipAngle)) * speed;
        const power = (Math.hypot(c.fx, c.fy) * slipSpeed) / 1000; // kW
        const excess = clamp((power - 12) / 60, 0, 1) * (slipSpeed > 2.5 ? 1 : 0);
        this.acc[i] += excess * 55 * dt;
        while (this.acc[i] >= 1) {
          this.acc[i] -= 1;
          this.smoke.emit({ x: c.contact.x + rnd(-0.15, 0.15), y: c.contact.y + 0.08, z: c.contact.z + rnd(-0.15, 0.15), vx: v.ch.vel.x * 0.15 + rnd(-0.5, 0.5), vy: rnd(0.4, 1.4), vz: v.ch.vel.z * 0.15 + rnd(-0.5, 0.5), life: rnd(0.9, 2.2), s0: 0.25, s1: rnd(1.2, 2.4), c0: [0.85, 0.85, 0.86], c1: [0.7, 0.7, 0.72], a0: 0.35, drag: 1.2 });
        }
      }
      // freins très chauds : fumée de garniture et étincelles en freinant
      const t = c.temp;
      if (t > 500 && c.inContact) {
        this.hot[i] += clamp((t - 500) / 300, 0, 1) * 18 * dt;
        while (this.hot[i] >= 1) {
          this.hot[i] -= 1;
          this.smoke.emit({ x: c.hub.x, y: c.hub.y + 0.15, z: c.hub.z, vx: v.ch.vel.x * 0.5 + rnd(-0.2, 0.2), vy: rnd(0.4, 1.0), vz: v.ch.vel.z * 0.5 + rnd(-0.2, 0.2), life: rnd(0.8, 1.6), s0: 0.12, s1: 0.7, c0: [0.35, 0.33, 0.3], c1: [0.55, 0.55, 0.55], a0: 0.4, drag: 1 });
          if (t > 600 && v.brakeEff > 0.3 && speed > 8 && Math.random() < 0.5)
            this.sparks.emit({ x: c.hub.x, y: c.hub.y - 0.15, z: c.hub.z, vx: v.ch.vel.x * 0.6 + rnd(-1, 1), vy: rnd(-0.5, 1.2), vz: v.ch.vel.z * 0.6 + rnd(-1, 1), life: rnd(0.15, 0.4), s0: 0.035, s1: 0.01, c0: [1, 0.85, 0.4], c1: [1, 0.35, 0.05], a0: 1, gravity: 9.81, drag: 0.6 });
        }
      }
    });
    this.smoke.update(dt);
    this.sparks.update(dt);
  }

  reset(): void {
    this.smoke.clear();
    this.sparks.clear();
  }
}
