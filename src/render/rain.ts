import * as THREE from 'three';
import type { Air } from './air';
import type { CityShadow } from './cityShadow';
import { EXPOSURE, LATE, LIGHT, MIST, VIEW } from './hdr';
import { WET, WET_READ } from './wet';

/** Demi-largeur (m) de la vue de dessus, et altitudes qu'elle couvre au-dessus et au-dessous de la voiture. */
const HALF = 46;
const UP = 170;
const DOWN = 30;

/**
 * Pluie : des milliers de gouttes tombent à leur vraie vitesse (9 m/s) autour de la caméra, penchées par le vent et par la vitesse de la voiture.
 * Une vue de dessus de la ville dit où elles s'arrêtent : sol, toit, pont. Rien ne tombe donc sous un auvent, et chaque éclaboussure est posée
 * exactement là où une goutte touche.
 */
export class Rain {
  readonly group = new THREE.Group();
  private readonly drops: THREE.InstancedMesh;
  private readonly splash: THREE.InstancedMesh;
  private readonly top: THREE.WebGLRenderTarget;
  private readonly cam = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0, UP + DOWN);
  private readonly center = new THREE.Vector3(1e9, 0, 0);
  private readonly u;
  private readonly fall = new THREE.Vector3();
  private readonly last = new THREE.Vector3();
  private readonly speed = new THREE.Vector3();
  /** Part des gouttes dessinées, d'après la qualité. */
  amount = 1;

  constructor(private readonly shadow: CityShadow, air: Air, private readonly max = 14000) {
    this.top = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: true, generateMipmaps: false });
    WET.uTop.value = this.top.texture;
    WET.uTopRange.value = UP + DOWN;
    this.u = {
      ...LIGHT, ...WET, ...air.beams, uLamp: air.lamp, uMist: MIST, uExposure: EXPOSURE, uDist: VIEW.uDist, uSize: VIEW.uSize,
      uOff: { value: new THREE.Vector3() }, uEye: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3(0, -9, 0) }, uRel: { value: new THREE.Vector3(0, -9, 0) }, uCar: { value: new THREE.Matrix4() }, uShut: { value: 1 / 50 },
    };
    const seeds = (n: number): THREE.InstancedBufferAttribute => {
      const a = new Float32Array(n * 4);
      for (let i = 0; i < a.length; i++) a[i] = Math.random();
      return new THREE.InstancedBufferAttribute(a, 4);
    };
    const LIT = /* glsl */ `
      uniform vec3 uSunLight, uSkyLight, uBeamP[2]; uniform vec4 uBeamD[2], uLamp;
      vec3 lit(vec3 p, vec3 v) {
        vec3 l = uSkyLight * 0.75 + uSunLight * 0.03;
        for (int b = 0; b < 2; b++) if (uBeamD[b].w > 0.2) { vec3 d = p - uBeamP[b]; float r = length(d); d /= max(r, 0.01); l += vec3(1.0, 0.88, 0.7) * uBeamD[b].w * smoothstep(0.868, 0.985, dot(d, uBeamD[b].xyz)) / pow(max(r, 1.0), 1.7) * (0.12 + 0.5 * pow(max(dot(d, -v), 0.0), 4.0)); }
        if (uLamp.w > 0.0) { float r = length(p - uLamp.xyz); l += vec3(1.0, 0.62, 0.3) * uLamp.w * 0.05 / (1.0 + r * r); }
        return l;
      }`;
    const strip = new THREE.PlaneGeometry(1, 1);
    const drops = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform vec3 uOff, uEye, uVel, uRel; uniform vec2 uSize; uniform mat4 uCar; uniform float uShut; ${LIT} ${WET_READ}
        varying vec3 vC; varying vec2 vQ; varying float vA;
        void main() {
          // deux nappes : gouttes proches, et rideau plus lointain fait de traits plus gros et plus pâles
          float far = step(0.45, aSeed.w); vec3 box = mix(vec3(17.0, 11.0, 17.0), vec3(58.0, 26.0, 58.0), far);
          vec3 p = (fract(aSeed.xyz + (uOff - uEye) / box) - 0.5) * box;
          vec3 w = uEye + p, v = normalize(p); float d = length(p);
          float len = uShut * mix(1.0, 1.7, far); vec3 a = w, b = w - uRel * len;
          vec4 A = viewMatrix * vec4(a, 1.0), B = viewMatrix * vec4(b, 1.0); A.z = min(A.z, -0.06); B.z = min(B.z, -0.06);
          vec4 P = projectionMatrix * A, Q = projectionMatrix * B; vec2 s = (Q.xy / Q.w - P.xy / P.w) * uSize; float l = length(s); s = l > 0.01 ? s / l : vec2(0.0, 1.0);
          // jamais plus fine qu'un pixel : on garde sa lumière en baissant son opacité
          float px = mix(0.002, 0.007, far) * projectionMatrix[1][1] * uSize.y / max(P.w, 0.05), wide = clamp(px, 1.1, 3.0);
          vec4 C = position.y > 0.0 ? Q : P; C.xy += vec2(-s.y, s.x) * position.x * wide * 2.0 / uSize * C.w;
          vQ = vec2(position.x * 2.0, position.y + 0.5);
          vA = (0.5 + 0.5 * aSeed.z) * min(1.0, px / wide) * mix(0.42, 0.3, far) * smoothstep(mix(0.35, 4.0, far), mix(0.9, 9.0, far), d) * (1.0 - 0.6 * smoothstep(0.35, 0.5, max(abs(p.x), abs(p.z)) / box.x));
          // arrêtée par un toit, un pont ou l'habitacle
          vec3 c = (uCar * vec4(w, 1.0)).xyz; if (abs(c.z) < 0.82 && c.x > -1.75 && c.x < 1.15 && c.y < 0.72 && c.y > -0.5) vA = 0.0;
          vA *= openSky(w) * step(0.45, min(P.w, Q.w));
          vC = lit(w, v); if (vA < 0.004) C = vec4(2.0, 2.0, 2.0, 1.0); gl_Position = C;
        }`,
      fragmentShader: 'varying vec3 vC; varying vec2 vQ; varying float vA; void main() { float a = vA * (1.0 - vQ.x * vQ.x) * smoothstep(0.0, 0.2, vQ.y) * smoothstep(1.0, 0.5, vQ.y); gl_FragColor = vec4(vC * a * 3.4, a * 0.6); }',
    });
    this.drops = new THREE.InstancedMesh(strip.clone(), drops, max);
    this.drops.geometry.setAttribute('aSeed', seeds(max));
    const nSplash = 1800;
    const ring = new THREE.PlaneGeometry(1, 1);
    const splash = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform vec3 uEye; ${LIT} ${WET_READ}
        varying vec3 vC; varying vec2 vQ; varying float vT, vA;
        void main() {
          // chaque éclaboussure vit un septième de seconde, puis recommence ailleurs
          float t = uWet.z * 6.0 + aSeed.w * 7.0, k = floor(t); vT = fract(t);
          vec2 r = fract(aSeed.xy + k * vec2(0.7548777, 0.5698403)); vec2 box = vec2(26.0); vec2 q = uEye.xz + (fract(r - uEye.xz / box) - 0.5) * box;
          vec2 m = (q - uTopAt.xy) * uTopAt.z; float y = uTopAt.w - (1.0 - texture2D(uTop, vec2(m.x, 1.0 - m.y)).r) * uTopRange;
          vec4 v = viewMatrix * vec4(q.x, y + 0.02, q.y, 1.0); float d = -v.z, s = mix(0.02, 0.055, aSeed.z) * (0.5 + vT);
          vQ = position.xy * 2.0; v.xy += position.xy * vec2(s, s * 0.9) + vec2(0.0, s * 0.35);
          vA = (1.0 - vT) * smoothstep(13.0, 5.0, length(q - uEye.xz)) * step(0.0, uTopAt.z) * smoothstep(0.3, 1.0, d);
          vC = lit(vec3(q.x, y, q.y), normalize(vec3(q.x, y, q.y) - uEye)); gl_Position = projectionMatrix * v; if (vA <= 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      // petite couronne : des gouttelettes qui s'écartent
      fragmentShader: `varying vec3 vC; varying vec2 vQ; varying float vT, vA; void main() { float r = length(vQ * vec2(1.0, 1.25)), g = 0.25 + 0.6 * vT, a = atan(vQ.y, vQ.x);
        float k = smoothstep(0.16, 0.0, abs(r - g)) * (0.35 + 0.65 * step(0.3, fract(a * 2.2 + vT * 0.3))) * step(-0.35, vQ.y); k = max(k, smoothstep(0.3, 0.0, r) * (1.0 - vT)); float o = k * vA * 0.5; if (o < 0.01) discard; gl_FragColor = vec4(vC * o * 1.7, o * 0.5); }`,
    });
    this.splash = new THREE.InstancedMesh(ring, splash, nSplash);
    this.splash.geometry.setAttribute('aSeed', seeds(nSplash));
    for (const m of [this.drops, this.splash]) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.layers.set(LATE);
      m.renderOrder = 8;
    }
    this.group.add(this.drops, this.splash);
    this.group.visible = false;
    this.cam.up.set(0, 0, -1);
  }

  /** @param rain force (0 à 1). @param wet eau au sol. @param wind vent (m/s). @param car repère de la voiture. */
  update(dt: number, r: THREE.WebGLRenderer, rain: number, wet: number, wind: THREE.Vector3, camera: THREE.Camera, pos: THREE.Vector3, car: THREE.Object3D): void {
    const u = this.u;
    WET.uWet.value.x = wet;
    WET.uWet.value.y = rain;
    WET.uWet.value.z = (WET.uWet.value.z + dt) % 512;
    this.group.visible = rain > 0.02;
    if (wet <= 0.001 && rain <= 0.02) {
      WET.uTopAt.value.z = 0;
      this.center.x = 1e9;
      return;
    }
    if (Math.hypot(pos.x - this.center.x, pos.z - this.center.z) > 14 || Math.abs(pos.y - this.center.y) > 12) this.shoot(r, pos);
    const eye = u.uEye.value.setFromMatrixPosition(camera.matrixWorld);
    // vitesse de la caméra : la pluie paraît venir de face quand on roule
    if (dt > 0) {
      this.speed.copy(eye).sub(this.last).divideScalar(Math.max(dt, 1e-3));
      if (this.speed.length() > 120) this.speed.set(0, 0, 0);
    }
    this.last.copy(eye);
    this.fall.set(wind.x * 0.8, -(6.5 + 3 * rain), wind.z * 0.8);
    u.uVel.value.copy(this.fall);
    u.uRel.value.copy(this.fall).addScaledVector(this.speed, -1);
    u.uOff.value.addScaledVector(this.fall, dt);
    for (const k of ['x', 'y', 'z'] as const) u.uOff.value[k] %= 58 * 17 * 26 * 11;
    u.uCar.value.copy(car.matrixWorld).invert();
    this.drops.count = Math.round(this.max * this.amount * Math.min(1, 0.15 + 0.85 * rain));
    this.splash.count = Math.round(1800 * Math.min(1, this.amount * 1.2) * rain);
  }

  private shoot(r: THREE.WebGLRenderer, p: THREE.Vector3): void {
    this.center.copy(p);
    const step = (2 * HALF) / this.top.width;
    const x = Math.round(p.x / step) * step;
    const z = Math.round(p.z / step) * step;
    this.cam.position.set(x, p.y + UP, z);
    this.cam.lookAt(x, p.y, z);
    this.cam.updateMatrixWorld();
    this.shadow.overhead(this.cam, this.top);
    WET.uTopAt.value.set(x - HALF, z - HALF, 1 / (2 * HALF), p.y + UP);
  }
}
