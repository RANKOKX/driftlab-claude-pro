import * as THREE from 'three';

/** Voiture vue par le tuyau et par le pompiste : une boîte posée au sol. */
export interface CarBox {
  p: THREE.Vector3;
  /** Direction de la voiture et de sa droite, à plat. */
  fx: number;
  fz: number;
  front: number;
  rear: number;
  half: number;
  top: number;
}
/** Point du monde dans la boîte : en avant, à droite. */
export const inBox = (b: CarBox, x: number, z: number): [number, number] => {
  const [dx, dz] = [x - b.p.x, z - b.p.z];
  return [dx * b.fx + dz * b.fz, -dx * b.fz + dz * b.fx];
};
export const fromBox = (b: CarBox, a: number, r: number): [number, number] => [b.p.x + a * b.fx - r * b.fz, b.p.z + a * b.fz + r * b.fx];

const N = 30;
const SUB = 2;
const SIDES = 8;

/** Tuyau de pompe ou câble de charge : une corde pesante, qui pend, traîne au sol et contourne la voiture. */
export class Hose {
  readonly mesh: THREE.Mesh;
  private readonly p = Array.from({ length: N }, () => new THREE.Vector3());
  private readonly q = Array.from({ length: N }, () => new THREE.Vector3());
  private readonly pos: THREE.BufferAttribute;
  private readonly nor: THREE.BufferAttribute;
  private length = 2.4;
  private readonly curve = new THREE.CatmullRomCurve3(this.p, false, 'centripetal');

  constructor(readonly radius: number, material: THREE.Material) {
    const rings = (N - 1) * SUB + 1;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(rings * (SIDES + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.nor = new THREE.BufferAttribute(new Float32Array(rings * (SIDES + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('normal', this.nor);
    const idx: number[] = [];
    for (let j = 0; j < rings - 1; j++)
      for (let i = 0; i < SIDES; i++) {
        const a = j * (SIDES + 1) + i;
        idx.push(a, a + 1, a + SIDES + 1, a + 1, a + SIDES + 2, a + SIDES + 1);
      }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    this.mesh.matrixAutoUpdate = false;
  }

  /** Départ : le tuyau suit ces points, sans vitesse. */
  lay(points: THREE.Vector3[]): void {
    const c = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    this.length = c.getLength();
    c.getSpacedPoints(N - 1).forEach((v, i) => (this.p[i].copy(v), this.q[i].copy(v)));
  }

  /** @param a sortie de la pompe. @param b queue du pistolet, et `d` la direction dans laquelle le tuyau en sort. @param want longueur utile. */
  update(dt: number, a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3, want: number, car: CarBox | null, floor: (x: number, z: number) => number): void {
    const { p, q } = this;
    const L = (this.length += THREE.MathUtils.clamp(want - this.length, -2.2 * dt, 3.2 * dt));
    const seg = L / (N - 1);
    const steps = Math.min(4, Math.max(1, Math.ceil(dt / 0.009)));
    const h = dt / steps;
    const r = this.radius;
    for (let s = 0; s < steps; s++) {
      for (let i = 1; i < N - 1; i++) {
        const v = p[i];
        const o = q[i];
        const [x, y, z] = [v.x, v.y, v.z];
        const f = 1 - 2.6 * h;
        v.set(x + (x - o.x) * f, y + (y - o.y) * f - 9.81 * h * h, z + (z - o.z) * f);
        o.set(x, y, z);
      }
      for (let k = 0; k < 16; k++) {
        p[0].copy(a);
        p[N - 1].copy(b);
        p[N - 2].copy(b).addScaledVector(d, seg);
        p[1].copy(a);
        p[1].y -= seg * 0.6;
        for (let i = 0; i < N - 1; i++) {
          const [u, v] = [p[i], p[i + 1]];
          const [dx, dy, dz] = [v.x - u.x, v.y - u.y, v.z - u.z];
          const l = Math.hypot(dx, dy, dz) || 1e-6;
          const e = (0.5 * (l - seg)) / l;
          u.set(u.x + dx * e, u.y + dy * e, u.z + dz * e);
          v.set(v.x - dx * e, v.y - dy * e, v.z - dz * e);
        }
        if (k % 4 === 3)
          for (let i = 1; i < N - 2; i++) {
            const v = p[i];
            if (car) {
              const m = r + 0.045;
              const [f, w] = inBox(car, v.x, v.z);
              const [e0, e1, e2, e3] = [car.front + m - f, f + car.rear + m, car.half + m - w, w + car.half + m];
              if (e0 > 0 && e1 > 0 && e2 > 0 && e3 > 0 && v.y < car.top) {
                const e = Math.min(e0, e1, e2, e3);
                const [nf, nw] = e === e0 ? [car.front + m, w] : e === e1 ? [-car.rear - m, w] : e === e2 ? [f, car.half + m] : [f, -car.half - m];
                [v.x, v.z] = fromBox(car, nf, nw);
              }
            }
            const y = floor(v.x, v.z) + r;
            if (v.y < y) {
              v.y = y;
              // au sol, il frotte
              q[i].x += (v.x - q[i].x) * 0.35;
              q[i].z += (v.z - q[i].z) * 0.35;
              q[i].y = y;
            }
          }
      }
    }
    p[0].copy(a);
    p[N - 1].copy(b);
    this.draw();
  }

  private readonly t = new THREE.Vector3();
  private readonly u = new THREE.Vector3();
  private readonly w = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private draw(): void {
    const { t, u, w, c, pos, nor, radius: r } = this;
    const rings = (N - 1) * SUB + 1;
    u.set(0, 0, 1);
    for (let j = 0; j < rings; j++) {
      const k = j / (rings - 1);
      this.curve.getPoint(k, c);
      this.curve.getTangent(k, t);
      u.addScaledVector(t, -u.dot(t));
      if (u.lengthSq() < 1e-6) u.set(t.z, 0, -t.x);
      u.normalize();
      w.crossVectors(t, u);
      for (let i = 0; i <= SIDES; i++) {
        const a = (i / SIDES) * Math.PI * 2;
        const [ca, sa] = [Math.cos(a), Math.sin(a)];
        const n = j * (SIDES + 1) + i;
        const [nx, ny, nz] = [u.x * ca + w.x * sa, u.y * ca + w.y * sa, u.z * ca + w.z * sa];
        nor.setXYZ(n, nx, ny, nz);
        pos.setXYZ(n, c.x + nx * r, c.y + ny * r, c.z + nz * r);
      }
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }
}
