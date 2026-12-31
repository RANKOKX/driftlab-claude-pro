import * as THREE from 'three';
import type { FuelEvent } from '../sim/fuel';
import { rotateByQuat } from '../sim/fuel';
import { clamp } from '../sim/math';
import { EXPOSURE, LATE, LIGHT, TO_SCENE, VIEW } from './hdr';
import { FLAME, GpuParticles, NEARER, type EmitOpts, type Kind, type Shade } from './gpuParticles';
import { fbm } from './materials';
import type { Vehicle } from '../sim/vehicle';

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
        // volutes en chou-fleur : bruit replié sur lui-même et tordu, plutôt qu'un disque flou
        const wx = fbm(u, v, 3, 3, 71 + q * 13) - 0.5;
        const wy = fbm(u, v, 3, 3, 97 + q * 13) - 0.5;
        const n = 0.45 * fbm(u + 0.16 * wx, v + 0.16 * wy, 3, 4, 31 + q * 13) + 0.55 * (1 - Math.abs(2 * fbm(u + 0.2 * wy, v + 0.2 * wx, 5, 4, 53 + q * 13) - 1));
        const d = Math.hypot(u - 0.5 + 0.3 * wx, v - 0.5 + 0.3 * wy) * 2;
        const far = Math.hypot(u - 0.5, v - 0.5) * 2;
        const edge = clamp((1 - d) * 1.55 + (n - 0.62) * 1.7, 0, 1);
        const i = ((y + (q >> 1) * S) * S * 2 + x + (q & 1) * S) * 4;
        img.data[i] = edge * edge * (3 - 2 * edge) * 255 * clamp((1 - far) * 3, 0, 1); // s'éteint avant le bord : pas de cercle visible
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
  constructor(n: number, fire: boolean, puffy = false) {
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
      premultipliedAlpha: fire,
      uniforms: { scale: { value: 800 }, ground: { value: 0 }, uExposure: EXPOSURE, uDist: VIEW.uDist, ...LIGHT, ...(puffy || fire ? { map: { value: puffTexture() } } : {}) },
      vertexShader: puffy
        ? `attribute float size; attribute float alpha; attribute float seed; attribute vec3 color; uniform float scale; uniform float ground; varying float vA; varying vec3 vC; varying vec3 vS; varying vec2 vZ;${NEARER}
        void main(){ vA = alpha; vC = color; float a = seed * 6.283 + size * (seed - 0.5) * 1.6; vS = vec3(cos(a), sin(a), floor(fract(seed * 7.0) * 4.0)); vec3 q = position; q.y = max(q.y, ground + size * 0.6); vec4 mv = modelViewMatrix * vec4(q,1.0); vZ = vec2(-mv.z, size); gl_PointSize = max(size * 1.35 * scale / -mv.z, 0.0); gl_Position = nearer(mv, 0.25 * size); }`
        : `attribute float size; attribute float alpha; attribute float seed; attribute vec3 color; uniform float scale; varying float vA; varying vec3 vC; varying vec3 vS; varying vec2 vZ;${NEARER}
        void main(){ vA = alpha; vC = color; float a = seed * 6.283; vS = vec3(cos(a), sin(a), floor(fract(seed * 7.0) * 4.0)); vec4 mv = modelViewMatrix * vec4(position,1.0); vZ = vec2(-mv.z, size); gl_PointSize = max(size * scale / -mv.z, 0.0); gl_Position = nearer(mv, ${fire ? 'size > 0.09 ? 0.3 * size : 0.0' : '0.0'}); }`,
      fragmentShader: puffy
        ? `uniform sampler2D map; uniform highp sampler2D uDist; uniform vec3 uSunLight, uSkyLight; varying float vA; varying vec3 vC; varying vec3 vS; varying vec2 vZ; ${TO_SCENE}
        void main(){ vec2 p = gl_PointCoord - 0.5; vec2 r = vec2(p.x * vS.x - p.y * vS.y, p.x * vS.y + p.y * vS.x); if (length(r) > 0.495) discard; vec2 cell = vec2(mod(vS.z, 2.0), floor(vS.z / 2.0)); vec4 t = texture2D(map, (clamp(r + 0.5, 0.004, 0.996) + cell) * 0.5); float a = vA * t.r;
          // la volute s'efface en arrivant sur ce qu'elle touche, au lieu d'être coupée net
          a *= clamp((texelFetch(uDist, ivec2(gl_FragCoord.xy), 0).r - vZ.x + 0.25 * vZ.y) / (0.45 * vZ.y + 0.02), 0.0, 1.0); if (a < 0.004) discard;
          a *= smoothstep(0.1, 0.35 + 0.75 * vZ.y, vZ.x); float lit = 0.72 + 0.34 * t.g - 0.22 * p.y; vec3 c = pow(vC, vec3(1.9)) + 0.012; gl_FragColor = vec4(c * (uSunLight * 0.27 * lit * lit + uSkyLight * 1.15 * lit), a); }`
        : `varying float vA; varying vec3 vC; varying vec3 vS; varying vec2 vZ; uniform sampler2D map; uniform highp sampler2D uDist; ${TO_SCENE} ${FLAME}
        void main(){ ${fire ? `if (vZ.y > 0.09) { vec2 p = gl_PointCoord - 0.5, r = vec2(p.x * vS.x - p.y * vS.y, p.x * vS.y + p.y * vS.x); if (length(r) > 0.495) discard;
            vec4 f = flame(texture2D(map, (clamp(r + 0.5, 0.004, 0.996) + vec2(mod(vS.z, 2.0), floor(vS.z / 2.0))) * 0.5), clamp(1.0 - vC.g * 1.15, 0.0, 1.0)); f *= min(vA * 1.3, 1.0) * smoothstep(0.15, 0.4 + vZ.y, vZ.x) * clamp((texelFetch(uDist, ivec2(gl_FragCoord.xy), 0).r - vZ.x + 0.3 * vZ.y) / (0.45 * vZ.y + 0.02), 0.0, 1.0); if (f.a < 0.003) discard; gl_FragColor = f; return; }` : ''}
          float d = length(gl_PointCoord - 0.5) * 2.0; float a = vA * smoothstep(1.0, 0.15, d); if (a < 0.003) discard; gl_FragColor = ${fire ? 'vec4(toScene(vC) * 1.6 * a, 0.0)' : 'vec4(pow(vC, vec3(2.2)) * 0.9, a)'}; }`,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.layers.set(LATE);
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

/** Ce dont les effets ont besoin autour d'eux : carte graphique, ombre de la ville, vent, hauteur du sol. */
export interface FxHost {
  renderer: THREE.WebGLRenderer;
  shade: Shade;
  wind: THREE.Vector3;
  heightAt(x: number, z: number): number;
}

/**
 * Un champ de particules. En qualité haute, il vit entièrement sur la carte graphique, bien plus fourni (chaque naissance en donne plusieurs, plus
 * fines) ; sinon il est calculé par le processeur, en moindre nombre. Ceux qui émettent n'ont pas à savoir lequel tourne.
 */
export class Field {
  static gpu = false;
  readonly group = new THREE.Group();
  private readonly cpu: Particles;
  private gpu: GpuParticles | null = null;
  private was = false;

  constructor(private readonly host: FxHost, private readonly kind: Kind, n: number, private readonly rows: number, private readonly boost: number) {
    this.cpu = new Particles(n, kind === 'feu', kind === 'fumee');
    this.group.add(this.cpu.points);
  }

  emit(o: EmitOpts): void {
    if (!this.was) return this.cpu.emit(o);
    const g = this.gpu!;
    if (this.boost <= 1) return g.emit(o);
    // plusieurs volutes plus petites et plus légères au lieu d'une grosse
    const k = 1 / Math.cbrt(this.boost);
    const n = Math.floor(this.boost) + (Math.random() < this.boost % 1 ? 1 : 0);
    const v = 0.18 * Math.hypot(o.vx, o.vy, o.vz) + 0.25;
    for (let i = 0; i < n; i++) {
      const j = (): number => Math.random() - 0.5;
      g.emit({ ...o, x: o.x + j() * o.s0, y: o.y + j() * o.s0 * 0.5, z: o.z + j() * o.s0, vx: o.vx + j() * v, vy: o.vy + j() * v, vz: o.vz + j() * v, s0: o.s0 * k, s1: o.s1 * (0.7 + 0.5 * Math.random()), a0: o.a0 * (0.42 + 0.58 / n), life: o.life * (0.8 + 0.5 * Math.random()) });
    }
  }

  update(dt: number, scale: number, ground: number, camera: THREE.Camera): void {
    const on = Field.gpu && GpuParticles.supported(this.host.renderer);
    if (on && !this.gpu) {
      this.gpu = new GpuParticles(this.host.renderer, this.rows, this.kind, puffTexture(), this.host.shade);
      this.group.add(this.gpu.mesh);
    }
    if (on !== this.was) {
      this.was = on;
      this.cpu.clear();
      this.gpu?.clear();
      this.cpu.points.visible = !on;
      if (!on && this.gpu) this.gpu.mesh.visible = false;
    }
    if (on) {
      this.gpu!.wind.value.copy(this.host.wind);
      this.gpu!.update(dt, ground, sunAt(camera, this.host.shade));
      return;
    }
    this.cpu.material.uniforms.scale.value = scale;
    this.cpu.material.uniforms.ground.value = ground;
    this.cpu.update(dt);
  }

  clear(): void {
    this.cpu.clear();
    this.gpu?.clear();
  }
}
const toSun = new THREE.Vector3();
/** Direction du soleil dans le repère de la caméra (dernière colonne du repère du soleil). */
const sunAt = (camera: THREE.Camera, s: Shade): THREE.Vector3 => {
  const e = (s.uBasis.value as THREE.Matrix4).elements;
  return toSun.set(e[2], e[6], e[10]).transformDirection(camera.matrixWorldInverse);
};

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

/** Boule de feu : sphère bosselée dont la densité faiblit vers le bord, creusée par un bruit qui monte ; elle vire à la suie en refroidissant. */
const NOISE = /* glsl */ `
float h1(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float vn(vec3 p) { vec3 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(mix(h1(i), h1(i + vec3(1,0,0)), f.x), mix(h1(i + vec3(0,1,0)), h1(i + vec3(1,1,0)), f.x), f.y), mix(mix(h1(i + vec3(0,0,1)), h1(i + vec3(1,0,1)), f.x), mix(h1(i + vec3(0,1,1)), h1(i + 1.0), f.x), f.y), f.z); }
float fb(vec3 p) { return 0.5 * vn(p) + 0.27 * vn(p * 2.1 + 7.0) + 0.15 * vn(p * 4.3 + 3.0) + 0.08 * vn(p * 8.7); }`;
const ballMaterial = (): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    premultipliedAlpha: true,
    uniforms: { uT: { value: 0 }, uAge: { value: 0 }, uDist: VIEW.uDist },
    vertexShader: `uniform float uT; varying vec3 vP, vN, vW; varying float vZ; ${NOISE}
      void main() { vP = position; vec4 w = modelMatrix * vec4(position * (0.72 + 0.62 * fb(position * 1.6 + vec3(0.0, -uT * 0.8, 3.0))), 1.0); vW = w.xyz; vN = mat3(modelMatrix) * position; vec4 v = viewMatrix * w; vZ = -v.z; gl_Position = projectionMatrix * v; }`,
    fragmentShader: `uniform float uT, uAge; uniform highp sampler2D uDist; varying vec3 vP, vN, vW; varying float vZ; ${NOISE} ${FLAME}
      void main() {
        float f = max(dot(normalize(vN), normalize(cameraPosition - vW)), 0.0), n = fb(vP * 2.7 + vec3(0.0, -uT * 1.5, 0.0)), body = clamp(1.25 * f * f + (n - 0.5) * 1.7 * smoothstep(0.0, 0.35, f), 0.0, 1.0);
        vec4 c = flame(vec4(body, n * 1.15, 0.0, 0.0), uAge); c *= clamp((texelFetch(uDist, ivec2(gl_FragCoord.xy), 0).r - vZ + 0.6) / 1.4, 0.0, 1.0) * smoothstep(1.0, 0.7, uAge); if (c.a < 0.003) discard;
        gl_FragColor = vec4(c.rgb, min(1.4 * c.a, 1.0));
      }`,
  });
const MAX_PUDDLES = 160;
const UP = new THREE.Vector3(0, 1, 0);
const SLOPE = new THREE.Vector3();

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
  private readonly flames: Field;
  private readonly smoke: Field;
  private readonly drips: Field;
  private readonly puddles: THREE.InstancedMesh;
  private readonly streaks: THREE.InstancedMesh;
  private readonly burning: THREE.InstancedMesh;
  private readonly fireLight = new THREE.PointLight(0xff8a30, 0, 40, 1.6);
  private readonly ball: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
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
  private burstAcc = 0;
  private sootAcc = 0;
  private time = 0;

  constructor(private readonly viewportHeight: () => number, private readonly host: FxHost) {
    this.flames = new Field(host, 'feu', 900, 48, 2.5);
    this.smoke = new Field(host, 'fumee', 700, 64, 2.5);
    this.drips = new Field(host, 'debris', 500, 16, 1);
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
    this.ball = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 12), ballMaterial());
    this.ball.frustumCulled = false;
    this.ball.renderOrder = 4;
    this.ball.layers.set(LATE);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2;
    for (const o of [this.ball, this.ring]) o.visible = false;
    this.group.add(this.puddles, this.streaks, this.burning, this.flames.group, this.smoke.group, this.drips.group, this.fireLight, this.ball, this.ring);
  }

  onEvent(ev: FuelEvent): void {
    if (ev.type === 'explosion') {
      this.ballT = 0;
      this.ballR = ev.fireballRadius;
      this.ballCenter.set(ev.center.x, Math.max(ev.center.y, this.ground + 0.4), ev.center.z);
      for (const o of [this.ball, this.ring]) o.visible = true;
      this.shake = Math.max(this.shake, 0.6);
    }
  }

  reset(): void {
    this.flames.clear();
    this.smoke.clear();
    this.drips.clear();
    this.ballT = 99;
    for (const o of [this.ball, this.ring]) o.visible = false;
    this.fireLight.intensity = 0;
    this.shake = 0;
  }

  /** Altitude du sol : celle relevée sous la voiture tout près d'elle (pont, rampe), sinon celle du terrain. */
  private level(x: number, z: number): number {
    return Math.hypot(x - this.near.x, z - this.near.z) < 5 ? this.ground + (this.host.heightAt(x, z) - this.host.heightAt(this.near.x, this.near.z)) : this.host.heightAt(x, z);
  }
  /** Une flaque épouse la pente de la rue. */
  private lay(x: number, z: number): THREE.Quaternion {
    const h = this.host.heightAt;
    return this.q.setFromUnitVectors(UP, SLOPE.set(h(x - 0.8, z) - h(x + 0.8, z), 1.6, h(x, z - 0.8) - h(x, z + 0.8)).normalize());
  }
  private readonly near = { x: 0, z: 0 };

  update(dt: number, v: Vehicle, camera: THREE.PerspectiveCamera): void {
    this.time += dt;
    const scale = this.viewportHeight() / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const f = v.fuel;
    const t = f.spec.tank;
    const chassisPos = v.body.translation();
    this.near.x = chassisPos.x;
    this.near.z = chassisPos.z;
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
        this.p.set(p.x, this.level(p.x, p.z) + 0.014, p.z);
        this.m.compose(this.p, this.lay(p.x, p.z), this.s.setScalar(r * (0.95 + 0.08 * Math.sin(this.time * 17 + p.x * 3))));
        this.burning.setMatrixAt(nBurn++, this.m);
      }
      this.p.set(p.x, this.level(p.x, p.z) + 0.008 + nPud * 0.00003, p.z);
      this.s.set(r, 1, r);
      this.m.compose(this.p, this.lay(p.x, p.z), this.s);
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
    for (const [im, n] of [[this.streaks, nStreak], [this.puddles, nPud], [this.burning, nBurn]] as const) {
      im.count = n;
      im.visible = n > 0; // route sèche : ni envoi à la carte graphique, ni dessin
      if (n) im.instanceMatrix.needsUpdate = true;
    }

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
        this.flames.emit({ x: p.x + Math.cos(a) * rr, y: this.level(p.x, p.z) + 0.05, z: p.z + Math.sin(a) * rr, vx: rnd(-0.3, 0.3), vy: rnd(1.5, 3.5) * h, vz: rnd(-0.3, 0.3), life: rnd(0.45, 0.9), s0: rnd(0.4, 0.65) * h, s1: rnd(0.35, 0.6) * h, c0: [1, 0.85, 0.4], c1: [0.85, 0.15, 0.02], a0: 0.9, drag: 2.2, gravity: -8 });
      }
      this.smokeAcc += Math.min(area * 12, 25) * dt;
      while (this.smokeAcc >= 1) {
        this.smokeAcc -= 1;
        this.smoke.emit({ x: p.x + rnd(-1, 1) * p.radius * 0.7, y: this.level(p.x, p.z) + 0.6, z: p.z + rnd(-1, 1) * p.radius * 0.7, vx: rnd(-0.4, 0.4) + 0.8, vy: rnd(1.8, 3.2), vz: rnd(-0.4, 0.4), life: rnd(2.5, 4.5), s0: 0.6, s1: rnd(2.5, 4.5), c0: [0.1, 0.09, 0.08], c1: [0.28, 0.28, 0.28], a0: 0.4, drag: 0.35 });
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
        this.flames.emit({ x: w.x + rnd(-0.45, 0.45), y: w.y + rnd(-0.1, 0.2), z: w.z + rnd(-0.45, 0.45), vx: vel.x * 0.85 + rnd(-0.5, 0.5), vy: rnd(1.5, 3.5) * (0.5 + f.carFire), vz: vel.z * 0.85 + rnd(-0.5, 0.5), life: rnd(0.45, 0.95), s0: rnd(0.6, 1.1), s1: rnd(0.6, 1.1), c0: [1, 0.9, 0.5], c1: [0.9, 0.2, 0.03], a0: 0.95, drag: 2.2, gravity: -10 });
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
            this.drips.emit({ x: chassisPos.x + hw.x + rnd(-0.1, 0.1), y: this.ground + 0.02, z: chassisPos.z + hw.z + rnd(-0.1, 0.1), vx: rnd(-0.8, 0.8), vy: rnd(0.4, 1.2), vz: rnd(-0.8, 0.8), life: 0.3, s0: 0.05, s1: 0.02, c0: [1.0, 0.75, 0.2], c1: [0.7, 0.45, 0.1], a0: 0.8, gravity: 9.81, drag: 0.5 });
        }
      }
    } else this.dripAcc = 0;

    // --- boule de feu, onde de choc, éclairage
    let light = 0;
    if (this.ballT < 1.4) {
      this.ballT += dt;
      const tt = this.ballT;
      const r = this.ballR * (1 - Math.exp(-tt * 7));
      this.ball.position.copy(this.ballCenter);
      this.ball.position.y += r * (0.3 + 0.35 * tt); // plus légère que l'air, elle monte
      this.ball.scale.setScalar(Math.max(r, 0.01));
      this.ball.material.uniforms.uT.value = tt + this.ballR * 7;
      this.ball.material.uniforms.uAge.value = clamp((tt - 0.12) / 1.05, 0, 1);
      this.ring.position.set(this.ballCenter.x, this.ground + 0.05, this.ballCenter.z);
      this.ring.scale.setScalar(Math.max(this.ballR * 6 * (1 - Math.exp(-tt * 3)), 0.01));
      (this.ring.material as THREE.MeshBasicMaterial).opacity = 0.5 * clamp(1 - tt / 0.9, 0, 1);
      light = 600 * Math.exp(-tt * 3.2);
      this.fireLight.position.copy(this.ball.position);
      this.fireLight.distance = 70;
      // flammes de l'éclatement
      this.burstAcc += 1300 * dt * clamp(1.3 - tt, 0, 1);
      while (this.burstAcc >= 1) {
        this.burstAcc -= 1;
        const a = rnd(0, Math.PI * 2);
        const rr = r * Math.sqrt(Math.random());
        this.flames.emit({ x: this.ballCenter.x + Math.cos(a) * rr, y: this.ground + rnd(0.2, r * 0.9), z: this.ballCenter.z + Math.sin(a) * rr, vx: Math.cos(a) * rnd(0, 4), vy: rnd(1.5, 7), vz: Math.sin(a) * rnd(0, 4), life: rnd(0.5, 1.3), s0: rnd(1.0, 2.2), s1: rnd(1.4, 2.8), c0: [1, 0.85, 0.35], c1: [0.8, 0.12, 0.02], a0: 0.7, drag: 0.9 });
      }
      // la suie naît dans la boule qui refroidit, puis monte en colonne avec l'air chaud
      if (tt > 0.22) this.sootAcc += 120 * dt;
      while (this.sootAcc >= 1) {
        this.sootAcc -= 1;
        const a = rnd(0, Math.PI * 2);
        const rr = 0.75 * r * Math.sqrt(Math.random());
        this.smoke.emit({ x: this.ballCenter.x + Math.cos(a) * rr, y: this.ground + rnd(0.5, r * 1.25), z: this.ballCenter.z + Math.sin(a) * rr, vx: Math.cos(a) * rnd(0, 1.8), vy: rnd(2.5, 7.5), vz: Math.sin(a) * rnd(0, 1.8), life: rnd(3, 6.5), s0: rnd(1.3, 2.2), s1: rnd(4, 7), c0: [0.15, 0.125, 0.11], c1: [0.36, 0.35, 0.35], a0: 0.42, drag: 0.6, gravity: -0.5 });
      }
    } else if (this.ball.visible) {
      for (const o of [this.ball, this.ring]) o.visible = false;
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
    for (const s of [this.flames, this.smoke, this.drips]) s.update(dt, scale, this.ground, camera);
  }
}
