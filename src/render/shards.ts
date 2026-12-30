import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';

const MAX = 420;

/** Verre trempé et optiques qui éclatent : petits éclats qui tombent, rebondissent et restent au sol. */
export class Shards {
  readonly mesh: THREE.InstancedMesh;
  private readonly p: { x: number; y: number; z: number; vx: number; vy: number; vz: number; rx: number; ry: number; w: number; s: number; g: number }[] = [];
  private head = 0;
  private readonly seen = new Map<string, boolean>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly t = new THREE.Vector3();
  private moving = false;
  /** Hauteur du sol sous la voiture. */
  ground = 0;

  constructor() {
    this.mesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.011, 0), new THREE.MeshStandardMaterial({ color: 0xcfe6e6, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.85 }), MAX);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  reset(): void {
    this.p.length = 0;
    this.head = 0;
    this.mesh.count = 0;
    this.seen.clear();
  }

  private burst(v: Vehicle, c: [number, number, number], size: [number, number, number], n: number): void {
    for (let i = 0; i < n; i++) {
      this.t.set(c[0] + (Math.random() - 0.5) * size[0], c[1] + (Math.random() - 0.5) * size[1], c[2] + (Math.random() - 0.5) * size[2]).applyQuaternion(v.ch.quat).add(v.ch.pos);
      const s = { x: this.t.x, y: this.t.y, z: this.t.z, vx: v.ch.vel.x * 0.6 + (Math.random() - 0.5) * 3.4, vy: Math.random() * 1.8, vz: v.ch.vel.z * 0.6 + (Math.random() - 0.5) * 3.4, rx: Math.random() * 6, ry: Math.random() * 6, w: (Math.random() - 0.5) * 30, s: 0.5 + Math.random() * 1.1, g: this.ground + 0.006 };
      this.p[this.head] = s;
      this.head = (this.head + 1) % MAX;
    }
    this.moving = true;
  }

  private watch(v: Vehicle, key: string, ok: boolean, c: [number, number, number], size: [number, number, number], n: number): void {
    if (this.seen.get(key) === true && !ok) this.burst(v, c, size, n);
    this.seen.set(key, ok);
  }

  update(dt: number, v: Vehicle): void {
    const { head, tail } = v.plan.lamps;
    this.watch(v, 'L', v.harness.beamL.ok, [head[0] + 0.1, head[1], -head[2]], [0.2, 0.15, 0.2], 45);
    this.watch(v, 'R', v.harness.beamR.ok, [head[0] + 0.1, head[1], head[2]], [0.2, 0.15, 0.2], 45);
    for (const p of v.panels) {
      if (!p.spec.id.startsWith('porte')) continue;
      const { hinge: h, arm } = p.spec;
      this.watch(v, p.spec.id, p.glassOk, [h[0] + arm[0] * 0.55, v.plan.at(0, 0.6, 0)[1], h[2] * 0.8], [Math.abs(arm[0]) * 0.65, 0.25, 0.1], 130);
    }
    this.watch(v, 'A', v.harness.turnL[1].ok && v.harness.turnR[1].ok, [tail[0] - 0.03, tail[1], 0], [0.1, 0.1, 2 * tail[2] + 0.5], 50);
    if (!this.moving) return;
    this.moving = false;
    this.p.forEach((s, i) => {
      if (s.y > s.g || Math.abs(s.vy) > 0.2) {
        s.vy -= 9.81 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        s.rx += s.w * dt;
        if (s.y < s.g) {
          s.y = s.g;
          s.vy = s.vy < -0.6 ? -0.28 * s.vy : 0;
          s.vx *= 0.55;
          s.vz *= 0.55;
          s.w *= 0.5;
        }
        this.moving = true;
      }
      this.m.compose(this.t.set(s.x, s.y, s.z), this.q.setFromEuler(this.e.set(s.rx, s.ry, 0)), new THREE.Vector3(s.s, s.s * 0.6, s.s));
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.count = this.p.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
