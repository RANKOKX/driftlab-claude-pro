import * as THREE from 'three';
import { EXPOSURE, LATE, LIGHT, TO_SCENE, VIEW } from './hdr';
import { blit, Pass } from './pipeline';

/** Une particule à faire naître. */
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
export type Kind = 'fumee' | 'feu' | 'debris';

/**
 * Langue de feu taillée dans une volute (`x` : densité et relief) : elle se creuse en vieillissant, et sa couleur va du rouge sombre des bords au
 * jaune pâle du cœur, comme une suie de moins en moins chaude. Rend la lumière émise déjà pesée, et la part de fond qu'elle cache : superposées, les
 * flammes tendent vers leur couleur au lieu de virer au blanc.
 */
export const FLAME = /* glsl */ `
vec4 flame(vec4 x, float t) {
  float body = x.r * (0.45 + 0.85 * x.g), a = smoothstep(0.04 + 0.5 * t, 0.75 + 0.5 * t, body), heat = clamp(body * 1.25 - 0.85 * t, 0.0, 1.0);
  vec3 c = mix(vec3(0.3, 0.022, 0.002), vec3(1.0, 0.2, 0.016), smoothstep(0.0, 0.5, heat)); c = mix(c, vec3(2.1, 0.85, 0.13), smoothstep(0.45, 1.0, heat));
  return vec4(c * 0.85 * a, 0.85 * a);
}`;

/** Avance la profondeur d'une image plate de `d` mètres vers l'œil : le fondu sur ce qu'elle touche remplace la coupure nette du test de profondeur. */
export const NEARER = /* glsl */ `
vec4 nearer(vec4 v, float d) { vec4 p = projectionMatrix * v, q = projectionMatrix * vec4(v.xy, min(v.z + d, -0.06), 1.0); p.z = q.z / q.w * p.w; return p; }`;

/** Naissances traitées par image et par champ. */
const BIRTHS = 512;
const pack = (c: [number, number, number]): number => Math.round(Math.min(1, c[0]) * 255) * 65536 + Math.round(Math.min(1, c[1]) * 255) * 256 + Math.round(Math.min(1, c[2]) * 255);

/** Partie « flamme » du nuanceur : les étincelles (vF.y = 0) gardent leur trait. */
const FIRE = /* glsl */ `
  if (vF.y > 0.5) {
    vec2 r = vec2(vQ.x * vS.x - vQ.y * vS.y, vQ.x * vS.y + vQ.y * vS.x); if (dot(r, r) > 0.98) discard;
    vec4 f = flame(texture2D(uPuff, (clamp(r * 0.5 + 0.5, 0.004, 0.996) + vS.zw) * 0.5), vF.x);
    f *= vC.a * clamp((texelFetch(uDist, ivec2(gl_FragCoord.xy), 0).r - vF.z + 0.3 * vF.w) / (0.45 * vF.w + 0.02), 0.0, 1.0) * smoothstep(0.15, 0.4 + vF.w, vF.z); if (f.a < 0.003) discard; gl_FragColor = f; return;
  }`;

/** Vue de l'image précédente : sert à savoir ce que touche une particule. */
export const LAST = { uVP: { value: new THREE.Matrix4() }, uV: { value: new THREE.Matrix4() }, uInvV: { value: new THREE.Matrix4() } };

/** Ombre des bâtiments sur la fumée : repère du soleil et carte proche (fournis par la ville). */
export interface Shade {
  uCityNear: THREE.IUniform;
  uCityB: THREE.IUniform;
  uCityDepth: THREE.IUniform;
  uCityOn: THREE.IUniform;
  uBasis: THREE.IUniform;
}

/**
 * Particules calculées entièrement par la carte graphique : position, vitesse, âge et couleur vivent dans des images, avancées par un nuanceur.
 * Elles suivent les tourbillons de l'air, et rebondissent sur ce que la caméra voit : route, bordures, carrosserie.
 */
export class GpuParticles {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private readonly born: Float32Array;
  private readonly bornTex: THREE.DataTexture;
  private readonly pass: Pass;
  private readonly w = 128;
  private readonly n: number;
  private head = 0;
  private count = 0;
  private idle = 99;
  private wipe = true;
  readonly uniforms;
  readonly wind = { value: new THREE.Vector3() };

  static supported(r: THREE.WebGLRenderer): boolean {
    return r.extensions.has('EXT_color_buffer_float') === true;
  }

  constructor(private readonly r: THREE.WebGLRenderer, rows: number, kind: Kind, puff: THREE.Texture, shade: Shade) {
    this.n = this.w * rows;
    const make = (): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(this.w, rows, { count: 4, type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
    this.a = make();
    this.b = make();
    this.born = new Float32Array(BIRTHS * 4 * 4);
    this.bornTex = new THREE.DataTexture(this.born, BIRTHS, 4, THREE.RGBAFormat, THREE.FloatType);
    this.bornTex.minFilter = this.bornTex.magFilter = THREE.NearestFilter;
    const time = { value: 0 };
    this.pass = new Pass(
      `layout(location = 1) out vec4 o1; layout(location = 2) out vec4 o2; layout(location = 3) out vec4 o3;
      uniform highp sampler2D uA, uB, uC, uD, uBorn, uDist; uniform ivec4 uRing; uniform float uDt, uT, uGround; uniform vec3 uWind; uniform mat4 uVP, uV, uInvV; uniform vec4 uRay;
      vec3 h3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
      vec3 smoothRnd(vec3 p) { vec3 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y), mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + 1.0), f.x), f.y), f.z); }
      /** Tourbillons sans source ni puits (rotationnel d'un bruit). */
      vec3 swirl(vec3 p) { const float e = 0.35; vec3 x = smoothRnd(p + vec3(e,0,0)) - smoothRnd(p - vec3(e,0,0)), y = smoothRnd(p + vec3(0,e,0)) - smoothRnd(p - vec3(0,e,0)), z = smoothRnd(p + vec3(0,0,e)) - smoothRnd(p - vec3(0,0,e)); return vec3(y.z - z.y, z.x - x.z, x.y - y.x) / (2.0 * e); }
      void main() {
        ivec2 q = ivec2(gl_FragCoord.xy); int i = q.y * uRing.w + q.x, k = i - uRing.x; if (k < 0) k += uRing.z;
        if (uRing.y > 0 && k < uRing.y) { o = texelFetch(uBorn, ivec2(k, 0), 0); o1 = texelFetch(uBorn, ivec2(k, 1), 0); o2 = texelFetch(uBorn, ivec2(k, 2), 0); o3 = texelFetch(uBorn, ivec2(k, 3), 0); return; }
        vec4 P = texelFetch(uA, q, 0), V = texelFetch(uB, q, 0), S = texelFetch(uC, q, 0), C = texelFetch(uD, q, 0);
        if (P.w < V.w && uRing.y >= 0) {
          vec3 v = V.xyz * exp(-S.w * uDt); v.y -= C.z * uDt;
          ${
            kind === 'fumee'
              ? `// la fumée est portée par l'air : vent, et tourbillons de plus en plus larges
          float age = P.w / max(V.w, 0.01); v += (uWind - v) * (1.0 - exp(-uDt * 0.5 * S.w)); v += swirl(P.xyz * 0.55 + vec3(0.0, -uT * 0.25, uT * 0.1)) * uDt * (3.2 + 5.0 * age) + swirl(P.xyz * 1.9 + uT * 0.3) * uDt * 3.0;`
              : kind === 'feu'
                ? 'v += swirl(P.xyz * 2.1 + vec3(0.0, -uT * 1.3, 0.0)) * uDt * 6.0 * step(C.z, 1.0);'
                : ''
          }
          vec3 p = P.xyz + v * uDt;
          ${
            kind === 'fumee'
              ? 'float low = uGround + 0.3 * mix(S.x, S.y, sqrt(age)); if (p.y < low) { p.y = mix(p.y, low, 0.2); v.y = max(v.y, 0.0); }'
              : `// touche-t-elle ce qu'on voit à l'écran ? Elle rebondit sur la surface, avec ses frottements
          vec4 s = uVP * vec4(p, 1.0); bool hit = false; vec3 n = vec3(0.0, 1.0, 0.0);
          if (s.w > 0.1 && all(lessThan(abs(s.xy), vec2(s.w * 0.98)))) {
            ivec2 z = textureSize(uDist, 0), t = ivec2((s.xy / s.w * 0.5 + 0.5) * vec2(z)); float d = texelFetch(uDist, t, 0).r, over = s.w - d;
            if (over > 0.0 && over < 0.25 + length(v) * uDt * 1.5) {
              #define AT(o_) (vec3(((vec2(t + o_) + 0.5) / vec2(z) * 2.0 - 1.0) * uRay.xy + uRay.zw, -1.0) * texelFetch(uDist, t + o_, 0).r)
              vec3 c = AT(ivec2(0)), a = AT(ivec2(1, 0)) - c, b = AT(ivec2(0, 1)) - c; n = normalize(mat3(uInvV) * cross(a, b)); hit = dot(v, n) < 0.0;
            }
          }
          if (p.y < uGround - 0.02 && !hit) { p.y = uGround; n = vec3(0.0, 1.0, 0.0); hit = v.y < 0.0; }
          if (hit) { v = reflect(v, n) * vec3(0.62) ; v -= n * dot(v, n) * 0.45; p = P.xyz + v * uDt * 0.5; }`
          }
          P.xyz = p; V.xyz = v;
        }
        P.w += uDt; o = P; o1 = V; o2 = S; o3 = C;
      }`,
      { uA: { value: null }, uB: { value: null }, uC: { value: null }, uD: { value: null }, uBorn: { value: this.bornTex }, uDist: VIEW.uDist, uRay: VIEW.uRay, uRing: { value: new THREE.Vector4(0, 0, this.n, this.w) }, uDt: { value: 0 }, uT: time, uGround: { value: 0 }, uWind: this.wind, ...LAST },
    );
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = this.n;
    this.uniforms = { uA: { value: null as THREE.Texture | null }, uB: { value: null as THREE.Texture | null }, uC: { value: null as THREE.Texture | null }, uD: { value: null as THREE.Texture | null }, uPuff: { value: puff }, uDist: VIEW.uDist, uExposure: EXPOSURE, ...LIGHT, ...shade, uSunView: { value: new THREE.Vector3() } };
    const read = /* glsl */ `
      uniform highp sampler2D uA, uB, uC, uD;
      vec3 unpack(float v) { return vec3(floor(v / 65536.0), floor(mod(v, 65536.0) / 256.0), mod(v, 256.0)) / 255.0; }
      ivec2 cell() { return ivec2(gl_InstanceID % ${this.w}, gl_InstanceID / ${this.w}); }${NEARER}`;
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: kind === 'feu',
      uniforms: this.uniforms,
      vertexShader:
        kind === 'fumee'
          ? /* glsl */ `${read} uniform highp sampler2DShadow uCityNear; uniform vec4 uCityB, uCityDepth; uniform float uCityOn; uniform mat4 uBasis;
        varying vec2 vQ; varying vec4 vS; varying vec4 vC; varying vec2 vZ; varying vec2 vLit;
        void main() {
          vec4 P = texelFetch(uA, cell(), 0), V = texelFetch(uB, cell(), 0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); if (P.w >= V.w || P.w < 0.0) return;
          vec4 S = texelFetch(uC, cell(), 0), C = texelFetch(uD, cell(), 0); float t = P.w / V.w, seed = fract(float(gl_InstanceID) * 0.61803), size = mix(S.x, S.y, sqrt(t));
          vC = vec4(mix(unpack(C.x), unpack(C.y), t), S.z * (1.0 - t) * min(1.0, t * 8.0)); float a = seed * 6.283 + (seed - 0.5) * 2.2 * t; vS = vec4(cos(a), sin(a), mod(floor(seed * 40.0), 2.0), floor(mod(seed * 80.0, 2.0)));
          vec4 mv = viewMatrix * vec4(P.xyz, 1.0); mv.xy += position.xy * size * 0.68; vQ = position.xy; vZ = vec2(-mv.z, size);
          vec3 q = (uBasis * vec4(P.xyz, 1.0)).xyz; vec2 b = (q.xy - uCityB.xy) * uCityB.zw; vLit.y = t; vLit.x = uCityOn > 0.5 && all(lessThan(abs(b - 0.5), vec2(0.49))) ? texture(uCityNear, vec3(b, (uCityDepth.z - q.z) * uCityDepth.w - 0.001)) : 1.0;
          gl_Position = nearer(mv, 0.25 * size);
        }`
          : /* glsl */ `${read} varying vec2 vQ; varying vec4 vC; varying vec4 vS; varying vec4 vF;
        void main() {
          vec4 P = texelFetch(uA, cell(), 0), V = texelFetch(uB, cell(), 0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); if (P.w >= V.w || P.w < 0.0) return;
          vec4 S = texelFetch(uC, cell(), 0), C = texelFetch(uD, cell(), 0); float t = P.w / V.w, size = mix(S.x, S.y, t); vC = vec4(mix(unpack(C.x), unpack(C.y), t), S.z * (1.0 - t * t) * min(1.0, t * 30.0 + 0.3)); vQ = position.xy; vS = vec4(0.0); vF = vec4(t, 0.0, 0.0, size);
          vec4 a = viewMatrix * vec4(P.xyz, 1.0);
          ${
            kind === 'feu'
              ? `// étincelle : un trait lumineux le long de sa course pendant la pose
          if (C.z > 3.0) { vec4 b = viewMatrix * vec4(P.xyz - V.xyz * 0.014, 1.0); vec2 s = a.xy / -a.z - b.xy / -b.z; float l = length(s); s = l > 1e-5 ? s / l : vec2(0.0, 1.0); vec4 c = position.y > 0.0 ? a : b; float w = max(size * 0.5, 0.0011 * -c.z); c.xy += vec2(s.y, -s.x) * position.x * w + s * position.y * w; gl_Position = projectionMatrix * c; return; }
          // flamme : couchée et étirée dans le sens où l'air chaud l'emporte
          float seed = fract(float(gl_InstanceID) * 0.61803), k = seed * 6.283; vS = vec4(cos(k), sin(k), mod(floor(seed * 40.0), 2.0), floor(mod(seed * 80.0, 2.0))); vF = vec4(t, 1.0, -a.z, size);
          vec2 g = (mat3(viewMatrix) * V.xyz).xy; float l = length(g); g = l > 0.4 ? g / l : vec2(0.0, 1.0); a.xy += (vec2(g.y, -g.x) * position.x * 0.5 + g * position.y * (0.6 + min(0.09 * l, 0.5))) * size; gl_Position = nearer(a, 0.3 * size); return;`
              : ''
          }
          a.xy += position.xy * size * 0.5; gl_Position = projectionMatrix * a;
        }`,
      fragmentShader:
        kind === 'fumee'
          ? /* glsl */ `uniform sampler2D uPuff; uniform highp sampler2D uDist; uniform vec3 uSunLight, uSkyLight, uSunView; varying vec2 vQ; varying vec4 vS; varying vec4 vC; varying vec2 vZ; varying vec2 vLit;
        void main() {
          vec2 r = vec2(vQ.x * vS.x - vQ.y * vS.y, vQ.x * vS.y + vQ.y * vS.x); float d2 = dot(r, r); if (d2 > 0.98) discard; vec4 t = texture2D(uPuff, (clamp(r * 0.5 + 0.5, 0.004, 0.996) + vS.zw) * 0.5);
          // la volute se creuse et s'effiloche en vieillissant
          float a = vC.a * smoothstep(0.5 * vLit.y, 0.92, t.r) * (1.0 + 0.5 * vLit.y); a *= clamp((texelFetch(uDist, ivec2(gl_FragCoord.xy), 0).r - vZ.x + 0.25 * vZ.y) / (0.45 * vZ.y + 0.02), 0.0, 1.0) * smoothstep(0.12, 0.35 + 0.75 * vZ.y, vZ.x); if (a < 0.003) discard; // une volute où l'on entre s'efface au lieu de boucher la vue
          // volute éclairée comme une boule de coton : face au soleil claire, dos dans l'ombre, bord lumineux à contre-jour
          vec3 n = normalize(vec3(vQ * 0.9 + (t.g - 0.5) * vec2(0.7, 0.5), sqrt(max(1.0 - d2, 0.05)))); float w = clamp(dot(n, uSunView) * 0.5 + 0.5, 0.0, 1.0), back = pow(max(-uSunView.z, 0.0), 4.0) * (1.0 - t.r) * 1.6;
          vec3 c = pow(vC.rgb, vec3(1.9)) + 0.012; gl_FragColor = vec4(c * (uSunLight * vLit.x * (0.03 + 0.23 * w * w * (0.55 + 0.75 * t.g) + 0.22 * back) + uSkyLight * (0.62 + 0.42 * n.y + 0.35 * t.g)), a);
        }`
          : `${TO_SCENE} ${FLAME} uniform sampler2D uPuff; uniform highp sampler2D uDist; uniform vec3 uSunLight, uSkyLight; varying vec2 vQ; varying vec4 vC, vS, vF; void main() {${kind === 'feu' ? FIRE : ''} float d = length(vQ), a = vC.a * smoothstep(1.0, ${kind === 'feu' ? '0.1' : '0.7'}, d); if (a < 0.003) discard; gl_FragColor = ${kind === 'feu' ? 'vec4(toScene(vC.rgb) * 2.4 * a, 0.0)' : 'vec4(pow(vC.rgb, vec3(2.2)) * (uSunLight * 0.25 + uSkyLight), a)'}; }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 6;
    this.mesh.layers.set(LATE);
    this.mesh.visible = false;
  }

  emit(o: EmitOpts): void {
    if (this.count >= BIRTHS) return;
    const k = 4 * this.count++;
    const R = BIRTHS * 4;
    const b = this.born;
    b.set([o.x, o.y, o.z, 0], k);
    b.set([o.vx, o.vy, o.vz, o.life], R + k);
    b.set([o.s0, o.s1, o.a0, o.drag ?? 0.6], 2 * R + k);
    b.set([pack(o.c0), pack(o.c1), o.gravity ?? 0, 0], 3 * R + k);
    this.idle = 0;
    this.longest = Math.max(this.longest, o.life);
  }
  private longest = 1;

  update(dt: number, ground: number, sunView: THREE.Vector3): void {
    this.idle += dt;
    // plus rien de vivant : la carte graphique se repose
    this.mesh.visible = this.idle < this.longest + 0.2;
    if (!this.mesh.visible && !this.wipe) return;
    const u = this.pass.u;
    const ring = u.uRing.value as THREE.Vector4;
    if (this.count) this.bornTex.needsUpdate = true;
    ring.set(this.head, this.wipe ? -1 : this.count, this.n, this.w);
    u.uDt.value = this.wipe ? 1e6 : dt;
    u.uT.value = (u.uT.value + dt) % 600;
    u.uGround.value = ground;
    const [A, B] = [this.a, this.b];
    ['uA', 'uB', 'uC', 'uD'].forEach((k, i) => (u[k].value = A.textures[i]));
    const old = this.r.getRenderTarget();
    blit(this.r, this.pass, B);
    this.r.setRenderTarget(old);
    this.a = B;
    this.b = A;
    this.uniforms.uA.value = B.textures[0];
    this.uniforms.uB.value = B.textures[1];
    this.uniforms.uC.value = B.textures[2];
    this.uniforms.uD.value = B.textures[3];
    this.uniforms.uSunView.value.copy(sunView);
    this.head = (this.head + this.count) % this.n;
    this.count = 0;
    this.wipe = false;
  }

  clear(): void {
    this.wipe = true;
    this.count = 0;
    this.idle = 99;
    this.longest = 1;
  }
}
