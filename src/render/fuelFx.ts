import * as THREE from 'three';
import type { FuelEvent } from '../sim/fuel';
import { rotateByQuat } from '../sim/fuel';
import { clamp } from '../sim/math';
import { fbm } from './materials';
import type { Vehicle } from '../sim/vehicle';

export interface EmitOpts {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number;
  s0: number; s1: number;
  c0: [number, number, number]; c1: [number, number, number];
  a0: number;
  gravity?: number;
  drag?: number;
}

let puffTex: THREE.CanvasTexture | null = null;
/** Quatre volutes de fumée (bruit fractal × masque rond) : canal R = densité, canal G = relief pour l'éclairage. */
function puffTexture(): THREE.CanvasTexture {
  if (puffTex) return puffTex;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S * 2;
  const g = c.getContext('2d')!;
  const img = g.createImageData(S * 2, S * 2);
  for (let q = 0; q < 4; q++)
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const u = x / S;
        const v = y / S;
        const n = fbm(u, v, 3, 5, 31 + q * 13);
        const d = Math.hypot(u - 0.5, v - 0.5) * 2;
        const edge = clamp((1 - d) * 1.9 + (n - 0.5) * 1.5, 0, 1);
        const i = ((y + (q >> 1) * S) * S * 2 + x + (q & 1) * S) * 4;
        img.data[i] = edge * edge * (3 - 2 * edge) * 255 * clamp((1 - d) * 3.5, 0, 1); // s'éteint avant le bord : pas de cercle visible
        img.data[i + 1] = clamp(n * 1.2 + 0.5 * (0.5 - v) - 0.05, 0, 1) * 255;
        img.data[i + 2] = 0;
        img.data[i + 3] = 255;
      }
  g.putImageData(img, 0, 0);
  puffTex = new THREE.CanvasTexture(c);
  return puffTex;
}

/** Système de particules à tampon circulaire : position, couleur, taille et opacité évoluent avec l'âge de chaque particule. */
export class Particles {
  readonly points: THREE.Points;
  private readonly n: number;
  private head = 0;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly vel: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly s0: Float32Array;
  private readonly s1: Float32Array;
  private readonly c0: Float32Array;
  private readonly c1: Float32Array;
  private readonly a0: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  readonly material: THREE.ShaderMaterial;

  /** `puffy` : volutes texturées, tournantes, éclairées par le haut et posées sur le sol (jamais coupées par lui), au lieu de disques flous. */
  constructor(n: number, additive: boolean, puffy = false) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.vel = new Float32Array(n * 3);
    this.age = new Float32Array(n).fill(1e9);
    this.life = new Float32Array(n).fill(1);
    this.s0 = new Float32Array(n);
    this.s1 = new Float32Array(n);
    this.c0 = new Float32Array(n * 3);
    this.c1 = new Float32Array(n * 3);
    this.a0 = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.drag = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) seed[i] = Math.random();
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: puffy ? { scale: { value: 800 }, ground: { value: 0 }, map: { value: puffTexture() } } : { scale: { value: 800 }, ground: { value: 0 } },
      vertexShader: puffy
        ? `attribute float size; attribute float alpha; attribute float seed; attribute vec3 color; uniform float scale; uniform float ground; varying float vA; varying vec3 vC; varying vec3 vS;
        void main(){ vA = alpha; vC = color; float a = seed * 6.283 + size * (seed - 0.5) * 1.6; vS = vec3(cos(a), sin(a), floor(fract(seed * 7.0) * 4.0)); vec3 q = position; q.y = max(q.y, ground + size * 0.6); vec4 mv = modelViewMatrix * vec4(q,1.0); gl_PointSize = max(size * 1.35 * scale / -mv.z, 0.0); gl_Position = projectionMatrix * mv; }`
        : `attribute float size; attribute float alpha; attribute vec3 color; uniform float scale; varying float vA; varying vec3 vC;
        void main(){ vA = alpha; vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = max(size * scale / -mv.z, 0.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: puffy
        ? `uniform sampler2D map; varying float vA; varying vec3 vC; varying vec3 vS;
        void main(){ vec2 p = gl_PointCoord - 0.5; vec2 r = vec2(p.x * vS.x - p.y * vS.y, p.x * vS.y + p.y * vS.x); if (length(r) > 0.495) discard; vec2 cell = vec2(mod(vS.z, 2.0), floor(vS.z / 2.0)); vec4 t = texture2D(map, (clamp(r + 0.5, 0.004, 0.996) + cell) * 0.5); float a = vA * t.r; if (a < 0.004) discard; float lit = 0.72 + 0.34 * t.g - 0.22 * p.y; gl_FragColor = vec4(vC * lit, a); }`
        : `varying float vA; varying vec3 vC;
        void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = vA * smoothstep(1.0, 0.15, d); if (a < 0.003) discard; gl_FragColor = vec4(vC, a); }`,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  emit(o: EmitOpts): void {
    const i = this.head;
    this.head = (this.head + 1) % this.n;
    this.pos[i * 3] = o.x;
    this.pos[i * 3 + 1] = o.y;
    this.pos[i * 3 + 2] = o.z;
    this.vel[i * 3] = o.vx;
    this.vel[i * 3 + 1] = o.vy;
    this.vel[i * 3 + 2] = o.vz;
    this.age[i] = 0;
    this.life[i] = o.life;
    this.s0[i] = o.s0;
    this.s1[i] = o.s1;
    this.c0.set(o.c0, i * 3);
    this.c1.set(o.c1, i * 3);
    this.a0[i] = o.a0;
    this.grav[i] = o.gravity ?? 0;
    this.drag[i] = o.drag ?? 0.6;
  }

  update(dt: number): void {
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= this.life[i]) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      this.age[i] += dt;
      const t = clamp(this.age[i] / this.life[i], 0, 1);
      const damp = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= damp;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * damp - this.grav[i] * dt;
      this.vel[i * 3 + 2] *= damp;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      for (let k = 0; k < 3; k++) this.col[i * 3 + k] = this.c0[i * 3 + k] + (this.c1[i * 3 + k] - this.c0[i * 3 + k]) * t;
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(t);
      this.alpha[i] = this.a0[i] * (1 - t) * Math.min(1, t * 8);
    }
    const g = this.points.geometry;
    (g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('size') as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute('alpha') as THREE.BufferAttribute).needsUpdate = true;
  }

  clear(): void {
    this.age.fill(1e9);
  }
}

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const MAX_PUDDLES = 160;

/**
 * Effets de la fuite et du feu : flaques sombres et brillantes, nappes en flammes, flammes et fumée (particules), gouttes,
 * boule de feu, onde de choc, éclairage vacillant, secousse de caméra. Pilotés uniquement par l'état de FuelSystem.
 */
export class FuelFx {
  readonly group = new THREE.Group();
  /** Amplitude de secousse à appliquer à la caméra (m), décroissante. */
  shake = 0;
  /** Hauteur du sol sous la voiture. */
  ground = 0;
  private readonly flames = new Particles(900, true);
  private readonly smoke = new Particles(700, false, true);
  private readonly drips = new Particles(500, false);
  private readonly puddles: THREE.InstancedMesh;
  private readonly streaks: THREE.InstancedMesh;
  private readonly burning: THREE.InstancedMesh;
  private readonly fireLight = new THREE.PointLight(0xff8a30, 0, 40, 1.6);
  private readonly ball: THREE.Mesh;
  private readonly core: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private ballT = 99;
  private ballR = 4;
  private ballCenter = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private emitAcc = 0;
  private smokeAcc = 0;
  private dripAcc = 0;
  private time = 0;

  constructor(private readonly viewportHeight: () => number) {
    const disc = new THREE.CircleGeometry(1, 32);
    disc.rotateX(-Math.PI / 2);
    this.puddles = new THREE.InstancedMesh(
      disc,
      new THREE.MeshStandardMaterial({ color: 0x2a1a05, roughness: 0.04, metalness: 0.15, transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
      MAX_PUDDLES,
    );
    this.burning = new THREE.InstancedMesh(disc, new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending }), MAX_PUDDLES);
    this.streaks = new THREE.InstancedMesh(disc, this.puddles.material, MAX_PUDDLES);
    for (const im of [this.puddles, this.burning, this.streaks]) {
      im.count = 0;
      im.frustumCulled = false;
      im.renderOrder = 3;
    }
    this.ball = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2;
    for (const o of [this.ball, this.core, this.ring]) o.visible = false;
    this.group.add(this.puddles, this.streaks, this.burning, this.flames.points, this.smoke.points, this.drips.points, this.fireLight, this.ball, this.core, this.ring);
  }

  onEvent(ev: FuelEvent): void {
    if (ev.type === 'explosion') {
      this.ballT = 0;
      this.ballR = ev.fireballRadius;
      this.ballCenter.set(ev.center.x, Math.max(ev.center.y, this.ground + 0.4), ev.center.z);
      for (const o of [this.ball, this.core, this.ring]) o.visible = true;
      this.shake = Math.max(this.shake, 0.6);
      for (let i = 0; i < 260; i++) {
        const a = rnd(0, Math.PI * 2);
        const e = rnd(-0.15, 1);
        const sp = rnd(4, 16);
        this.smoke.emit({ x: ev.center.x, y: this.ground + 0.5, z: ev.center.z, vx: Math.cos(a) * sp * 0.5, vy: rnd(3, 12) * (0.5 + e), vz: Math.sin(a) * sp * 0.5, life: rnd(3, 6), s0: 1.5, s1: rnd(5, 9), c0: [0.12, 0.1, 0.09], c1: [0.2, 0.2, 0.2], a0: 0.65, drag: 0.4 });
      }
    }
  }

  reset(): void {
    this.flames.clear();
    this.smoke.clear();
    this.drips.clear();
    this.ballT = 99;
    for (const o of [this.ball, this.core, this.ring]) o.visible = false;
    this.fireLight.intensity = 0;
    this.shake = 0;
  }

  update(dt: number, v: Vehicle, camera: THREE.PerspectiveCamera): void {
    this.time += dt;
    const scale = this.viewportHeight() / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (const sys of [this.flames, this.smoke, this.drips]) sys.material.uniforms.scale.value = scale;
    const f = v.fuel;
    const t = f.spec.tank;
    const chassisPos = v.body.translation();
    const q = v.body.rotation();
    const quat = { x: q.x, y: q.y, z: q.z, w: q.w };

    // --- flaques
    let nPud = 0;
    let nBurn = 0;
    for (const p of f.puddles) {
      if (nPud >= MAX_PUDDLES || nBurn >= MAX_PUDDLES) break;
      const r = Math.max(p.radius, 0.14); // taille minimale à l'écran (une fuite fine reste visible)
      this.s.set(r, 1, r);
      if (p.burning) {
        this.p.set(p.x, 0.014, p.z);
        this.m.compose(this.p, this.q.identity(), this.s.setScalar(r * (0.95 + 0.08 * Math.sin(this.time * 17 + p.x * 3))));
        this.burning.setMatrixAt(nBurn++, this.m);
      }
      this.p.set(p.x, 0.008 + nPud * 0.00003, p.z);
      this.s.set(r, 1, r);
      this.m.compose(this.p, this.q.identity(), this.s);
      this.puddles.setMatrixAt(nPud++, this.m);
    }
    // traînée : deux flaques successives proches sont reliées par une trace étirée le long de la route
    let nStreak = 0;
    for (let i = 1; i < f.puddles.length && nStreak < MAX_PUDDLES; i++) {
      const a = f.puddles[i - 1];
      const b = f.puddles[i];
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      if (d < 0.05 || d > 3) continue;
      this.p.set((a.x + b.x) / 2, this.ground + 0.0065, (a.z + b.z) / 2);
      this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-(b.z - a.z), b.x - a.x));
      this.s.set(d / 2 + 0.08, 1, Math.max(0.06, Math.min(a.radius, b.radius)));
      this.m.compose(this.p, this.q, this.s);
      this.streaks.setMatrixAt(nStreak++, this.m);
    }
    this.streaks.count = nStreak;
    this.streaks.instanceMatrix.needsUpdate = true;
    this.puddles.count = nPud;
    this.burning.count = nBurn;
    this.puddles.instanceMatrix.needsUpdate = true;
    this.burning.instanceMatrix.needsUpdate = true;

    // --- flammes et fumée des nappes en feu
    for (const p of f.puddles) {
      if (!p.burning) continue;
      const area = Math.PI * p.radius * p.radius;
      this.emitAcc += Math.min(area * 55, 70) * dt;
      while (this.emitAcc >= 1) {
        this.emitAcc -= 1;
        const a = rnd(0, Math.PI * 2);
        const rr = Math.sqrt(Math.random()) * p.radius;
        const h = rnd(0.7, 1.2) * (0.6 + Math.min(p.radius, 1.5));
        this.flames.emit({ x: p.x + Math.cos(a) * rr, y: 0.05, z: p.z + Math.sin(a) * rr, vx: rnd(-0.3, 0.3), vy: rnd(1.5, 3.5) * h, vz: rnd(-0.3, 0.3), life: rnd(0.45, 0.9), s0: rnd(0.35, 0.6) * h, s1: rnd(0.1, 0.25), c0: [1, 0.85, 0.4], c1: [0.85, 0.15, 0.02], a0: 0.85, drag: 0.8 });
      }
      this.smokeAcc += Math.min(area * 12, 25) * dt;
      while (this.smokeAcc >= 1) {
        this.smokeAcc -= 1;
        this.smoke.emit({ x: p.x + rnd(-1, 1) * p.radius * 0.7, y: 0.6, z: p.z + rnd(-1, 1) * p.radius * 0.7, vx: rnd(-0.4, 0.4) + 0.8, vy: rnd(1.8, 3.2), vz: rnd(-0.4, 0.4), life: rnd(2.5, 4.5), s0: 0.6, s1: rnd(2.5, 4.5), c0: [0.1, 0.09, 0.08], c1: [0.28, 0.28, 0.28], a0: 0.4, drag: 0.35 });
      }
    }

    // --- feu sur la voiture : flammes au niveau du réservoir, traînant derrière
    if (f.carFire > 0.03) {
      const tank = rotateByQuat(quat, { x: t.cx, y: t.cy + 0.1, z: t.cz });
      const w = new THREE.Vector3(chassisPos.x + tank.x, chassisPos.y + tank.y, chassisPos.z + tank.z);
      const vel = v.ch.vel;
      const n = f.carFire * 90 * dt;
      this.emitAcc += n;
      while (this.emitAcc >= 1) {
        this.emitAcc -= 1;
        this.flames.emit({ x: w.x + rnd(-0.45, 0.45), y: w.y + rnd(-0.1, 0.2), z: w.z + rnd(-0.45, 0.45), vx: vel.x * 0.85 + rnd(-0.5, 0.5), vy: rnd(2.5, 5) * (0.5 + f.carFire), vz: vel.z * 0.85 + rnd(-0.5, 0.5), life: rnd(0.5, 1.0), s0: rnd(0.5, 0.9), s1: rnd(0.1, 0.3), c0: [1, 0.9, 0.5], c1: [0.9, 0.2, 0.03], a0: 0.9, drag: 0.7 });
        if (Math.random() < 0.35)
          this.smoke.emit({ x: w.x, y: w.y + 0.3, z: w.z, vx: vel.x * 0.8 + rnd(-0.5, 0.5), vy: rnd(2, 4), vz: vel.z * 0.8 + rnd(-0.5, 0.5), life: rnd(2.5, 4.5), s0: 0.8, s1: rnd(3, 5.5), c0: [0.08, 0.07, 0.06], c1: [0.3, 0.3, 0.3], a0: 0.5, drag: 0.35 });
      }
    }

    // --- gouttes à l'orifice
    if (f.leakLps > 0.001 && !f.exploded) {
      this.dripAcc += Math.min(60 + f.leakLps * 500, 220) * dt; // jet continu : dense dès la moindre fuite
      const h = f.holes[0];
      if (h) {
        const hw = rotateByQuat(quat, { x: t.cx + h.x, y: t.cy - t.ly / 2, z: t.cz + h.z });
        while (this.dripAcc >= 1) {
          this.dripAcc -= 1;
          const vel = v.ch.vel;
          this.drips.emit({ x: chassisPos.x + hw.x + rnd(-0.015, 0.015), y: chassisPos.y + hw.y, z: chassisPos.z + hw.z + rnd(-0.015, 0.015), vx: vel.x * 0.75 + rnd(-0.25, 0.25), vy: rnd(-0.9, -0.2), vz: vel.z * 0.75 + rnd(-0.25, 0.25), life: rnd(0.3, 0.55), s0: 0.085, s1: 0.06, c0: [1.0, 0.72, 0.12], c1: [0.75, 0.48, 0.08], a0: 0.95, gravity: 9.81, drag: 0.8 });
          if (Math.random() < 0.25) // éclaboussures au sol
            this.drips.emit({ x: chassisPos.x + hw.x + rnd(-0.1, 0.1), y: 0.02, z: chassisPos.z + hw.z + rnd(-0.1, 0.1), vx: rnd(-0.8, 0.8), vy: rnd(0.4, 1.2), vz: rnd(-0.8, 0.8), life: 0.3, s0: 0.05, s1: 0.02, c0: [1.0, 0.75, 0.2], c1: [0.7, 0.45, 0.1], a0: 0.8, gravity: 9.81, drag: 0.5 });
        }
      }
    } else this.dripAcc = 0;

    // --- boule de feu, onde de choc, éclairage
    let light = 0;
    if (this.ballT < 1.4) {
      this.ballT += dt;
      const tt = this.ballT;
      const r = this.ballR * (1 - Math.exp(-tt * 7));
      const fade = clamp(1 - tt / 1.1, 0, 1);
      this.ball.position.copy(this.ballCenter).add(new THREE.Vector3(0, r * 0.35, 0));
      this.ball.scale.setScalar(Math.max(r, 0.01));
      (this.ball.material as THREE.MeshBasicMaterial).opacity = 0.85 * fade;
      this.core.position.copy(this.ball.position);
      this.core.scale.setScalar(Math.max(r * 0.62, 0.01));
      (this.core.material as THREE.MeshBasicMaterial).opacity = 0.95 * clamp(1 - tt / 0.55, 0, 1);
      this.ring.position.set(this.ballCenter.x, 0.05, this.ballCenter.z);
      this.ring.scale.setScalar(Math.max(this.ballR * 6 * (1 - Math.exp(-tt * 3)), 0.01));
      (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.5 * clamp(1 - tt / 0.9, 0, 1);
      light = 600 * Math.exp(-tt * 3.2);
      this.fireLight.position.copy(this.ball.position);
      this.fireLight.distance = 70;
      // flammes de l'éclatement
      for (let i = 0; i < 40; i++) {
        const a = rnd(0, Math.PI * 2);
        const rr = rnd(0, r * 0.8);
        this.flames.emit({ x: this.ballCenter.x + Math.cos(a) * rr, y: rnd(0.3, r * 0.9), z: this.ballCenter.z + Math.sin(a) * rr, vx: Math.cos(a) * rnd(0, 3), vy: rnd(1, 6), vz: Math.sin(a) * rnd(0, 3), life: rnd(0.6, 1.4), s0: rnd(1.2, 2.6), s1: 0.3, c0: [1, 0.8, 0.35], c1: [0.8, 0.12, 0.02], a0: 0.7, drag: 0.5 });
      }
    } else if (this.ball.visible) {
      for (const o of [this.ball, this.core, this.ring]) o.visible = false;
    }
    // vacillement du feu sur la voiture et les flaques
    const burningNear = f.puddles.some((p) => p.burning);
    const flicker = 0.75 + 0.25 * Math.sin(this.time * 23) * Math.sin(this.time * 7.3);
    if (light === 0 && (f.carFire > 0.03 || burningNear)) {
      const tank = rotateByQuat(quat, { x: t.cx, y: t.cy + 0.3, z: t.cz });
      this.fireLight.position.set(chassisPos.x + tank.x, chassisPos.y + tank.y + 0.5, chassisPos.z + tank.z);
      this.fireLight.distance = 28;
      light = (20 + 90 * f.carFire) * flicker;
    }
    this.fireLight.intensity = light;

    this.shake = Math.max(0, this.shake - dt * 0.9);
    this.flames.update(dt);
    this.smoke.update(dt);
    this.drips.update(dt);
  }
}
