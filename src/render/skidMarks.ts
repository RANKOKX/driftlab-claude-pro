import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { clamp, smoothstep } from '../sim/math';
import { SURFACES } from '../sim/surfaces';

const MAX = 9000; // segments partagés entre les 4 roues : les plus anciens s'effacent
const PATCH_LEN = 0.17; // longueur de l'aire de contact (m)

function rubberTexture(): THREE.CanvasTexture {
  // u = largeur du pneu, v = sens de la marche : bandes laissées par les pains de gomme, rainures claires, grain du béton
  const W = 128;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  const col = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = Math.abs(x / (W - 1) - 0.5) * 2;
    let a = 0.72 + 0.2 * Math.sin(x * 1.7) * Math.sin(x * 0.53 + 1);
    for (const r of [0.31, 0.63]) if (Math.abs(u - r) < 0.035) a *= 0.25; // rainures longitudinales
    a *= 1 - smoothstep(0.88, 1, u);
    a *= 0.85 + 0.35 * smoothstep(0.55, 0.85, u); // épaules plus chargées
    col[x] = a;
  }
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) & 0xffff) / 0xffff;
  const grain = Array.from({ length: 32 * 64 }, rnd);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const n = grain[((y >> 3) % 64) * 32 + (x >> 2)] * 0.25 + rnd() * 0.35 + 0.55;
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = clamp(col[x] * n, 0, 1) * 255;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

interface Trail {
  active: boolean;
  x: number;
  y: number;
  z: number;
  ex: number; // demi-largeur de la dernière section (vecteur)
  ez: number;
  a: number;
  v: number;
  still: number;
}

/**
 * Traces de gomme : chaque roue dépose un ruban dont la noirceur suit l'ÉNERGIE DE FROTTEMENT par m² réellement dissipée au sol
 * (puissance de glissement / surface balayée). Freinage bloqué, patinage, dérive et ABS (trace hachée) sortent donc tout seuls de la physique.
 * La largeur est celle de l'aire de contact vue dans le sens du déplacement : une roue en travers laisse une trace plus étroite et décalée.
 */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly pos = new Float32Array(MAX * 12);
  private readonly uv = new Float32Array(MAX * 8);
  private readonly alpha = new Float32Array(MAX * 4);
  private head = 0;
  private used = 0;
  private readonly trails: Trail[] = Array.from({ length: 4 }, () => ({ active: false, x: 0, y: 0, z: 0, ex: 0, ez: 0, a: 0, v: 0, still: 0 }));
  private readonly geo = new THREE.BufferGeometry();

  constructor() {
    const idx = new Uint32Array(MAX * 6);
    for (let i = 0; i < MAX; i++) idx.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3], i * 6);
    const dyn = (a: Float32Array, n: number): THREE.BufferAttribute => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', dyn(this.pos, 3));
    this.geo.setAttribute('uv', dyn(this.uv, 2));
    this.geo.setAttribute('alpha', dyn(this.alpha, 1));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -30,
      uniforms: { map: { value: rubberTexture() } },
      vertexShader: 'attribute float alpha; varying float vA; varying vec2 vUv; void main(){ vA = alpha; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform sampler2D map; varying float vA; varying vec2 vUv; void main(){ float t = texture2D(map, vUv).a; gl_FragColor = vec4(vec3(0.0045,0.0045,0.005), clamp(vA * (0.35 + 0.9 * t) * smoothstep(0.0, 0.25, t), 0.0, 0.93)); }',
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  private push(t: Trail, x: number, y: number, z: number, ex: number, ez: number, a: number, dv: number): void {
    const i = this.head;
    this.head = (this.head + 1) % MAX;
    this.used = Math.min(this.used + 1, MAX);
    this.pos.set([t.x - t.ex, t.y, t.z - t.ez, t.x + t.ex, t.y, t.z + t.ez, x - ex, y, z - ez, x + ex, y, z + ez], i * 12);
    this.uv.set([0, t.v, 1, t.v, 0, t.v + dv, 1, t.v + dv], i * 8);
    this.alpha.set([t.a, t.a, a, a], i * 4);
    for (const [name, n] of [
      ['position', 12],
      ['uv', 8],
      ['alpha', 4],
    ] as const) {
      const at = this.geo.getAttribute(name) as THREE.BufferAttribute;
      at.addUpdateRange(i * n, n);
      at.needsUpdate = true;
    }
    this.geo.setDrawRange(0, this.used * 6);
  }

  update(dt: number, v: Vehicle): void {
    if (dt <= 0) return;
    v.corners.forEach((c, i) => {
      const t = this.trails[i];
      if (!c.inContact || !SURFACES[c.surface].marks || v.tires[i].carcass < 0.2) {
        t.active = false;
        return;
      }
      const w = c.axle.tire.width * 0.9;
      const x = c.contact.x;
      const y = c.contact.y + 0.007;
      const z = c.contact.z;
      const power = v.tires[i].slipPower;
      const dx = x - t.x;
      const dz = z - t.z;
      const d = Math.hypot(dx, dz);
      const ax = c.axleDir.x;
      const az = c.axleDir.z;
      if (!t.active || d > 3) {
        Object.assign(t, { active: true, x, y, z, ex: (ax * w) / 2, ez: (az * w) / 2, a: 0, still: 0 });
        return;
      }
      if (d < 0.09) {
        // presque sur place (burn) : la gomme s'accumule au même endroit
        t.still += dt;
        if (power > 2500 && t.still > 0.2 && d < 0.05) {
          const fx = -az;
          const fz = ax;
          const a = clamp(power / 90000, 0.03, 0.2);
          const h = PATCH_LEN * 0.6;
          this.push({ ...t, x: x - fx * h, z: z - fz * h, ex: (ax * w) / 2, ez: (az * w) / 2, a }, x + fx * h, y, z + fz * h, (ax * w) / 2, (az * w) / 2, a, 0.3);
          t.still = 0;
        }
        return;
      }
      t.still += dt;
      // section perpendiculaire au déplacement, large comme l'aire de contact projetée
      const ux = dx / d;
      const uz = dz / d;
      const across = Math.abs(-uz * ax + ux * az); // 1 = roue dans l'axe, 0 = complètement en travers
      const half = 0.5 * (w * across + PATCH_LEN * Math.sqrt(Math.max(0, 1 - across * across)));
      let ex = -uz * half;
      let ez = ux * half;
      if (ex * t.ex + ez * t.ez < 0) {
        ex = -ex;
        ez = -ez;
      }
      const speed = d / Math.max(t.still, 1e-3);
      const energy = power / Math.max(speed * 2 * half, 0.05) / 1000; // kJ/m²
      const a = smoothstep(1.4, 13, energy) * 0.95;
      if (a > 0.015 || t.a > 0.015) this.push(t, x, y, z, ex, ez, a, d / 1.2);
      Object.assign(t, { x, y, z, ex, ez, a, v: (t.v + d / 1.2) % 64, still: 0 });
    });
  }

  reset(): void {
    this.trails.forEach((t) => (t.active = false));
  }

  clear(): void {
    this.reset();
    this.head = this.used = 0;
    this.geo.setDrawRange(0, 0);
  }
}
