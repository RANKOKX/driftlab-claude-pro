import * as THREE from 'three';
import { SKY_READ, type Atmosphere } from './atmosphere';
import { Pass, blit, target } from './pipeline';

/** Côté de la carte d'ombre des nuages au sol (km). */
const SHADE_KM = 7.2;

const NOISE_VOLUME = /* glsl */ `
uniform float uZ;
uvec3 pcg(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
vec3 rnd(ivec3 p, int n) { p = (p % n + n) % n; return vec3(pcg(uvec3(p) + uvec3(uint(n) * 7u)) >> 8u) / 16777215.0; }
/** Bruit de cellules qui se raccorde d'un bord à l'autre : bourgeons ronds. */
float cells(vec3 q, int n) { q *= float(n); ivec3 i = ivec3(floor(q)); vec3 f = fract(q); float d = 1.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { ivec3 c = ivec3(x, y, z); vec3 r = vec3(c) + rnd(i + c, n) - f; d = min(d, dot(r, r)); }
  return 1.0 - clamp(sqrt(d), 0.0, 1.0); }
float grad(ivec3 c, vec3 f, int n) { return dot(rnd(c, n) * 2.0 - 1.0, f); }
float waves(vec3 q, int n) { q *= float(n); ivec3 i = ivec3(floor(q)); vec3 f = fract(q), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(mix(grad(i, f, n), grad(i + ivec3(1,0,0), f - vec3(1,0,0), n), u.x), mix(grad(i + ivec3(0,1,0), f - vec3(0,1,0), n), grad(i + ivec3(1,1,0), f - vec3(1,1,0), n), u.x), u.y),
    mix(mix(grad(i + ivec3(0,0,1), f - vec3(0,0,1), n), grad(i + ivec3(1,0,1), f - vec3(1,0,1), n), u.x), mix(grad(i + ivec3(0,1,1), f - vec3(0,1,1), n), grad(i + 1, f - 1.0, n), u.x), u.y), u.z); }
float remap(float x, float a, float b, float c, float d) { return c + (d - c) * clamp((x - a) / (b - a), 0.0, 1.0); }
void main() {
  vec3 q = vec3(vUv, uZ);
  float p = 0.5 + 0.5 * (waves(q, 4) + 0.5 * waves(q, 8) + 0.25 * waves(q, 16)) * 1.35;
  float w1 = cells(q, 4) * 0.625 + cells(q, 8) * 0.25 + cells(q, 16) * 0.125, w2 = cells(q, 8) * 0.625 + cells(q, 16) * 0.25 + cells(q, 24) * 0.125;
  float big = 0.5 + 0.5 * (waves(q + 0.37, 2) + 0.5 * waves(q + 0.37, 4) + 0.25 * waves(q, 8)) * 1.5;
  o = vec4(remap(p, w1 - 1.0, 1.0, 0.0, 1.0) * 0.35 + 0.65 * remap(p, 1.0 - w1, 1.0, 0.0, 1.0), w1, w2, big);
}`;

/** Champ de densité des nuages. Unités : km. */
const FIELD = /* glsl */ `
precision highp sampler3D;
uniform sampler3D uNoise; uniform float uCover, uDark; uniform vec2 uDrift;
const float RG = 6360.0; const float H0 = 1.25; const float H1 = 3.3;
float remap(float x, float a, float b, float c, float d) { return c + (d - c) * clamp((x - a) / (b - a), 0.0, 1.0); }
float field(vec3 p, bool fine) {
  float h = (length(p + vec3(0.0, RG, 0.0)) - RG - H0) / (H1 - H0);
  if (h < 0.0 || h > 1.0) return 0.0;
  vec3 q = vec3(p.x + uDrift.x + h * 0.35, p.y, p.z + uDrift.y);
  // grandes étendues couvertes ou dégagées, à deux échelles qui ne se répètent pas ensemble
  float big = textureLod(uNoise, vec3(q.xz * 0.061, 0.13), 0.0).a * 0.62 + textureLod(uNoise, vec3(q.zx * 0.0217, 0.71), 0.0).a * 0.38;
  float c = clamp(uCover + (big - 0.5) * mix(1.15, 0.35, smoothstep(0.75, 1.0, uCover)), 0.0, 1.0);
  if (c < 0.02) return 0.0;
  // base plate, sommet en dôme d'autant plus haut que le ciel est chargé
  float top = mix(0.32, 1.0, clamp(c * 1.1 + uDark * 0.4, 0.0, 1.0));
  float prof = smoothstep(0.0, 0.09, h) * smoothstep(top, top * 0.45, h);
  float n = textureLod(uNoise, q * vec3(0.18, 0.22, 0.18), 0.0).r;
  float d = remap(n * prof, 1.0 - c * 0.92, 1.0, 0.0, 1.0) * c;
  // ciel de pluie : une couche continue relie les nuages, sans trou de ciel bleu
  d = max(d, smoothstep(0.82, 0.97, uCover) * prof * (0.1 + 0.42 * n));
  if (d <= 0.0 || !fine) return d * 1.35;
  vec3 e = q * 0.83 + vec3(0.0, uDrift.x * 0.2, 0.0); vec4 f = textureLod(uNoise, e, 0.0);
  float er = mix(1.0 - f.g, f.b, clamp(h * 3.0, 0.0, 1.0)) * 0.6 + textureLod(uNoise, e * 3.1, 0.0).b * 0.4;
  return remap(d, er * 0.42 * (1.0 - 0.55 * smoothstep(0.8, 1.0, uCover)), 1.0, 0.0, 1.0) * 1.7;
}`;

export const DOME_UV = /* glsl */ `
vec2 domeUv(vec3 d) { vec2 n = d.xz / (abs(d.x) + abs(d.z) + max(d.y, 0.0)); return vec2(n.x + n.y, n.x - n.y) * 0.5 + 0.5; }`;

/**
 * Nuages en volume. La voûte entière est calculée petit à petit (une tuile par image) dans une grande image : lumière du soleil qui s'enfonce
 * dans chaque nuage, liseré clair face au soleil, base sombre. Deux voûtes successives se fondent l'une dans l'autre pendant que la suivante se
 * calcule ; leur ombre au sol suit le même champ de densité.
 */
export class Clouds {
  readonly noise = new THREE.WebGL3DRenderTarget(64, 64, 64, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  readonly uniforms = { uDomeA: { value: null as THREE.Texture | null }, uDomeB: { value: null as THREE.Texture | null }, uDomeMix: { value: 0 } };
  readonly shade = target(256, 256, { type: THREE.UnsignedByteType });
  /** Voûtes : départ et arrivée du fondu, celle qui se calcule, et une de rechange au démarrage. */
  private dome: THREE.WebGLRenderTarget[] = [];
  private readonly sky: Pass;
  private readonly ground: Pass;
  private readonly u;
  private tile = 0;
  private tiles = 64;
  private size = 0;
  private readonly drift = new THREE.Vector2();
  private readonly drawn = new THREE.Vector2();

  constructor(private readonly r: THREE.WebGLRenderer, air: Atmosphere, basis: { value: THREE.Matrix4 }, grey: { value: THREE.Vector4 }) {
    const t = this.noise.texture;
    t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
    const maker = new Pass(NOISE_VOLUME, { uZ: { value: 0 } });
    const old = r.getRenderTarget();
    for (let i = 0; i < 64; i++) {
      maker.u.uZ.value = (i + 0.5) / 64;
      blit(r, maker, this.noise, i);
    }
    r.setRenderTarget(old);
    maker.material.dispose();
    this.u = { uNoise: { value: t }, uCover: { value: 0.35 }, uDark: { value: 0 }, uDrift: { value: new THREE.Vector2() }, uSun: { value: new THREE.Vector3(4, 4, 4) }, uSky: { value: new THREE.Vector3(0.3, 0.4, 0.6) }, uSteps: { value: 64 }, uCirrus: { value: 0.5 } };
    this.sky = new Pass(
      `${FIELD}${SKY_READ} uniform vec3 uSun, uSky; uniform vec4 uGrey; uniform int uSteps; uniform float uCirrus;
      float hg(float c, float g) { float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (12.566 * k * sqrt(k)); }
      void main() {
        vec2 q = vUv * 2.0 - 1.0; vec2 n = vec2(q.x + q.y, q.x - q.y) * 0.5; vec3 d = normalize(vec3(n.x, 1.0 - abs(n.x) - abs(n.y), n.y));
        float b = RG * d.y, t0 = -b + sqrt(b * b + 2.0 * RG * H0 + H0 * H0), t1 = min(-b + sqrt(b * b + 2.0 * RG * H1 + H1 * H1), t0 + 14.0);
        float c = dot(d, uSunDir), T = 1.0; vec3 S = vec3(0.0); float dt = (t1 - t0) / float(uSteps), far = 0.0, wt = 0.0;
        // départ décalé selon un carré de deux pixels, que la lecture de la voûte moyenne exactement : pas de trame visible
        vec2 g = mod(floor(gl_FragCoord.xy), 2.0); float t = t0 + dt * (mod(2.0 * g.x + 3.0 * g.y, 4.0) + 0.5) * 0.25;
        for (int i = 0; i < uSteps && T > 0.01; i++, t += dt) {
          vec3 p = d * t; float k = field(p, true); if (k <= 0.002) continue;
          float s = k * 26.0, tau = 0.0, l = 0.045;
          for (int j = 0; j < 6; j++) { tau += field(p + uSunDir * l * 1.4, j < 2) * 26.0 * l; l *= 1.9; }
          // plusieurs rebonds dans le nuage : chacun pénètre plus loin et s'étale davantage
          float L = exp(-tau) * (hg(c, 0.78) * 0.7 + hg(c, -0.25) * 0.3) + 0.52 * exp(-tau * 0.32) * hg(c, 0.34) + 0.3 * exp(-tau * 0.1) * 0.0796;
          float h = clamp((length(p + vec3(0.0, RG, 0.0)) - RG - H0) / (H1 - H0), 0.0, 1.0);
          vec3 e = uSun * L * 3.1 * (1.0 - 0.72 * exp(-s * 0.09)) + uSky * mix(0.34, 1.0, smoothstep(0.0, 0.7, h)) * (1.0 - 0.55 * uDark);
          float a = exp(-s * dt); S += e * (1.0 - a) * T; far += t * (1.0 - a) * T; wt += (1.0 - a) * T; T *= a;
        }
        // voile de cirrus, très haut : filaments étirés par le vent
        float tc = -b + sqrt(b * b + 2.0 * RG * 8.5 + 72.0); vec2 w = (d * tc).xz + uDrift * 1.6;
        float f = textureLod(uNoise, vec3(w * vec2(0.016, 0.052), 0.4), 0.0).a * textureLod(uNoise, vec3(w.yx * vec2(0.09, 0.021) + 0.3, 0.83), 0.0).r;
        float ci = smoothstep(0.2, 0.75, f * 1.5) * uCirrus * 0.55 * (1.0 - smoothstep(30.0, 110.0, tc));
        S += uSun * (hg(c, 0.6) * 0.8 + 0.09) * ci * T; far += tc * ci * T; wt += ci * T; T *= 1.0 - ci;
        // au loin, l'air les fond dans l'horizon
        far = wt > 1e-3 ? far / wt : 10.0; float m = exp(-far * 0.021) ; vec3 hz = mix(skyAt(vec3(d.x, max(d.y, 0.02), d.z)), uGrey.rgb, uGrey.a);
        float A = 1.0 - T; o = vec4(S * m + hz * A * (1.0 - m), T);
      }`,
      { ...this.u, ...air.uniforms, uGrey: grey },
    );
    this.ground = new Pass(
      `${FIELD} uniform mat4 uBasis; uniform vec3 uSunDir;
      void main() {
        vec3 p = (transpose(mat3(uBasis)) * vec3((vUv - 0.5) * ${SHADE_KM.toFixed(1)}, 0.0)); float y = max(uSunDir.y, 0.05), a = (H0 - p.y) / y, b = (H1 - p.y) / y, tau = 0.0;
        for (int i = 0; i < 10; i++) tau += field(p + uSunDir * mix(a, b, (float(i) + 0.5) / 10.0), false);
        o = vec4(mix(0.05, 1.0, exp(-tau * (b - a) * 0.8)));
      }`,
      { ...this.u, uBasis: basis, uSunDir: air.uniforms.uSunDir },
    );
  }

  /** @param size côté de la voûte (pixels). @param steps pas de calcul par rayon. @param tiles images pour refaire une voûte. */
  quality(size: number, steps: number, tiles: number): void {
    this.u.uSteps.value = steps;
    this.tiles = tiles;
    if (size === this.size) return;
    this.size = size;
    for (const t of this.dome) t.dispose();
    this.dome = [0, 1, 2].map(() => target(size, size));
    if (this.live) this.whole();
  }

  /** Recalcule toute la voûte d'un coup (chargement, changement de temps). */
  whole(): void {
    if (!this.dome.length) return;
    this.live = true;
    this.start();
    const old = this.r.getRenderTarget();
    this.dome[0].scissorTest = false;
    blit(this.r, this.sky, this.dome[0]);
    this.r.setRenderTarget(old);
    this.same = true;
    this.tile = 0;
    this.show();
  }
  /** Départ et arrivée confondus : une seule voûte est prête. */
  private same = true;
  private live = false;
  private show(): void {
    this.uniforms.uDomeA.value = this.dome[0].texture;
    this.uniforms.uDomeB.value = this.dome[this.same ? 0 : 1].texture;
    this.uniforms.uDomeMix.value = 0;
  }

  /** Fige l'état du ciel pour la voûte qui commence, et refait l'ombre au sol. */
  private start(): void {
    this.u.uDrift.value.copy(this.drift);
    this.drawn.copy(this.drift);
    const old = this.r.getRenderTarget();
    blit(this.r, this.ground, this.shade);
    this.r.setRenderTarget(old);
  }

  /** Couverture, noirceur, lumière du soleil et du ciel au-dessus des nuages. */
  set(cover: number, dark: number, cirrus: number, sun: THREE.Vector3, sky: THREE.Vector3): void {
    this.u.uCover.value = cover;
    this.u.uDark.value = dark;
    this.u.uCirrus.value = cirrus;
    this.u.uSun.value.copy(sun);
    this.u.uSky.value.copy(sky);
  }

  /** Une tuile de plus. @param wind vent en altitude (km/s). @param at décalage et échelle de la carte d'ombre, dans le repère du soleil. */
  update(dt: number, wind: THREE.Vector2, at: THREE.Vector4, basis: THREE.Matrix4): void {
    this.drift.addScaledVector(wind, -dt);
    // l'ombre glisse avec le vent entre deux calculs
    const e = basis.elements;
    const [x, z] = [(this.drift.x - this.drawn.x) * 1000, (this.drift.y - this.drawn.y) * 1000];
    at.set(e[0] * x + e[8] * z, e[1] * x + e[9] * z, 1 / (SHADE_KM * 1000), at.w);
    if (!this.live) return;
    const old = this.r.getRenderTarget();
    const n = Math.round(Math.sqrt(this.tiles));
    const work = this.dome[this.same ? 1 : 2];
    const s = Math.ceil(this.size / n);
    if (this.tile === 0) this.start();
    // les tuiles sont prises en damier dispersé, pour que le coût reste égal d'une image à l'autre
    const k = (this.tile * 37) % (n * n);
    work.scissor.set((k % n) * s, Math.floor(k / n) * s, s, s);
    work.scissorTest = true;
    blit(this.r, this.sky, work);
    this.r.setRenderTarget(old);
    this.tile++;
    this.uniforms.uDomeMix.value = this.tile / (n * n);
    if (this.tile < n * n) return;
    this.tile = 0;
    const [a, b, c] = this.dome;
    if (this.same) this.same = false; // la deuxième voûte est prête : le fondu commence
    else this.dome = [b, c, a];
    this.show();
  }
}
