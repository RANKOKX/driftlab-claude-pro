import * as THREE from 'three';
import type { CityShadow } from './cityShadow';
import { SKY_READ, type Atmosphere } from './atmosphere';
import { LIGHT, MIST } from './hdr';
import { Pass, blit, target, type Pipeline } from './pipeline';

/** Au-delà, la brume est calculée d'un bloc, sans ses rayons. */
const REACH = 260;

/**
 * L'air entre l'œil et le décor, relu par toutes les matières dessinées après la composition (eau, pluie, fumée). `airTo` rend la lumière
 * ajoutée par l'air (rgb) et la part du décor qui traverse encore (a).
 */
export const AIR_READ = /* glsl */ `
${SKY_READ}
uniform vec3 uHaze;       // voile bleuté de l'air, par mètre et par couleur
uniform vec4 uMist;       // brume : densité au sol (1/m), 1 / hauteur, altitude du sol, part de la nuit
uniform vec4 uGrey;       // couleur du voile quand le ciel n'est pas visible (nuit, pluie), et sa part
uniform vec3 uSunLight, uSkyLight;
uniform vec4 uStudio;     // atelier : couleur et densité
uniform vec3 uCam;
float hg(float c, float g) { float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (12.566 * k * sqrt(k)); }
/** Épaisseur de brume traversée sur un trajet. */
float mistDepth(float y, float dy, float t) {
  float h = (y - uMist.z) * uMist.y, k = dy * uMist.y;
  return uMist.x * exp(-max(h, -2.0)) * (abs(k * t) < 1e-3 ? t : (1.0 - exp(-clamp(k * t, -6.0, 60.0))) / k);
}
/** Lumière diffusée par la brume vers l'œil, avant ombres. */
vec3 mistLight(float c, float y) {
  float up = uMist.x / max(uMist.y, 1e-4) * exp(-max((y - uMist.z) * uMist.y, 0.0)) / max(uSunDir.y, 0.12);
  return uSunLight * (hg(c, 0.72) * 0.55 + 0.05) * 2.2 * exp(-0.45 * up);
}
vec4 airTo(vec3 d, float t, bool sky) {
  vec3 T = sky ? vec3(1.0) : exp(-uHaze * t);
  vec3 far = mix(skyAt(vec3(d.x, max(d.y, 0.025), d.z)), uGrey.rgb, uGrey.a);
  vec3 add = far * (1.0 - T);
  float m = 1.0;
  if (uMist.x > 1e-7) { // air pur : rien à calculer
    m = exp(-mistDepth(uCam.y, d.y, sky ? 30000.0 : t));
    vec3 fog = mistLight(dot(d, uSunDir), uCam.y) * 0.55 + uSkyLight; // en ville, la moitié de la brume est à l'ombre
    add = add * m + fog * (1.0 - m);
  }
  float a = dot(T, vec3(0.3, 0.5, 0.2)) * m;
  float s = uStudio.w * t; s = exp(-s * s);
  return vec4(mix(uStudio.rgb, add, s), a * s);
}
`;

export class Air {
  readonly uniforms = {
    uHaze: { value: new THREE.Vector3() },
    uMist: MIST,
    uGrey: { value: new THREE.Vector4() },
    ...LIGHT,
    uStudio: { value: new THREE.Vector4() },
    uCam: { value: new THREE.Vector3() },
  };
  /** Phares de la voiture, vus dans la brume : position, direction, intensité. */
  readonly beams = { uBeamP: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uBeamD: { value: [new THREE.Vector4(), new THREE.Vector4()] } };
  /** Lampadaire le plus proche. */
  readonly lamp = { value: new THREE.Vector4() };
  /** Nombre de pas du calcul volumétrique ; 0 : brume d'un bloc, sans rayons de lumière. */
  steps = 20;
  /** Quart de définition. */
  private vol: THREE.WebGLRenderTarget | null = null;
  private tmp: THREE.WebGLRenderTarget | null = null;
  private readonly pass: Pass;
  private readonly blur: Pass;
  private readonly none = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  private readonly time = { value: 0 };
  private readonly wind = { value: new THREE.Vector3(1, 0, 0) };
  private readonly read = { value: this.none as THREE.Texture };
  private readonly volOn = { value: 0 };

  constructor(private readonly pipe: Pipeline, sky: Atmosphere, city: CityShadow) {
    this.none.needsUpdate = true;
    const c = city.uniforms;
    this.pass = new Pass(
      `uniform highp sampler2D uHalf; uniform highp sampler2DShadow uCityFar, uCityNear; uniform sampler2D uShade; uniform highp sampler3D uPuffs; uniform mat4 uBasis, uToWorld; uniform vec4 uCityA, uCityB, uCityDepth, uRay, uShadeAt, uLamp; uniform vec2 uInv; uniform float uTime; uniform vec3 uWind; uniform int uSteps;
      uniform vec3 uBeamP[2]; uniform vec4 uBeamD[2]; uniform float uCityOn;
      ${AIR_READ}
      float seen(vec3 p) {
        vec3 q = (uBasis * vec4(p, 1.0)).xyz; vec2 b = (q.xy - uCityB.xy) * uCityB.zw, a = (q.xy - uCityA.xy) * uCityA.zw; float s = 1.0;
        if (uCityOn > 0.5) {
          if (all(lessThan(abs(b - 0.5), vec2(0.49)))) s = textureLod(uCityNear, vec3(b, (uCityDepth.z - q.z) * uCityDepth.w), 0.0);
          else if (all(lessThan(abs(a - 0.5), vec2(0.499)))) s = textureLod(uCityFar, vec3(a, (uCityDepth.x - q.z) * uCityDepth.y), 0.0);
        }
        return s * textureLod(uShade, (q.xy + uShadeAt.xy) * uShadeAt.z + 0.5, 0.0).r;
      }
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy) * 2 + 1; float z = texelFetch(uHalf, min(p, textureSize(uHalf, 0) - 1), 0).r;
        vec3 d = mat3(uToWorld) * vec3((vUv * 2.0 - 1.0) * uRay.xy + uRay.zw, -1.0); float k = length(d); d /= k; float L = min(z * k, ${REACH.toFixed(1)});
        float c = dot(d, uSunDir), T = 1.0, j = ign(gl_FragCoord.xy); vec3 S = vec3(0.0); float t0 = 0.0;
        for (int i = 0; i < uSteps; i++) {
          float u = (float(i) + 1.0) / float(uSteps), t1 = L * u * mix(u, 1.0, 0.35), dt = t1 - t0; vec3 q = uCam + d * (t0 + dt * j); t0 = t1;
          float h = max((q.y - uMist.z) * uMist.y, -2.0);
          // nappes qui dérivent avec le vent
          float n = textureLod(uPuffs, q * vec3(0.011, 0.02, 0.011) - uWind * uTime * 0.011, 0.0).r * 0.65 + textureLod(uPuffs, q * 0.043 - uWind * uTime * 0.05, 0.0).g * 0.35;
          float m = uMist.x * exp(-h) * clamp(0.25 + 1.9 * smoothstep(0.25, 0.85, n), 0.0, 2.2), a = m + uHaze.g;
          vec3 l = mistLight(c, q.y) * seen(q) + uSkyLight;
          for (int b = 0; b < 2; b++) if (uBeamD[b].w > 0.2) {
            vec3 v = q - uBeamP[b]; float r = length(v); v /= max(r, 0.01); float e = dot(v, uBeamD[b].xyz);
            l += vec3(1.0, 0.85, 0.62) * uBeamD[b].w * smoothstep(0.868, 0.985, e) / pow(max(r, 0.6), 1.7) * hg(dot(d, -v), -0.55) * smoothstep(90.0, 40.0, r);
          }
          if (uLamp.w > 0.0) { float r = length(q - uLamp.xyz); l += vec3(1.0, 0.6, 0.27) * uLamp.w * 0.08 / (0.5 + r * r) * step(q.y, uLamp.y + 0.3); }
          float s = exp(-a * dt); S += l * (1.0 - s) * (m / max(a, 1e-9)) * T; T *= s;
        }
        // on ne garde ici que la brume : le voile lointain a sa propre couleur, ajoutée ensuite
        o = vec4(S, T);
      }`,
      { uHalf: { value: null }, uRay: pipe.shared.uRay, uToWorld: pipe.toWorld, uInv: { value: new THREE.Vector2() }, uTime: this.time, uWind: this.wind, uSteps: { value: 20 }, uCityFar: c.uCityFar, uCityNear: c.uCityNear, uCityA: c.uCityA, uCityB: c.uCityB, uCityDepth: c.uCityDepth, uCityOn: c.uCityOn, uBasis: c.uBasis, uShade: c.uShade, uShadeAt: c.uShadeAt, uPuffs: { value: null }, uLamp: this.lamp, ...this.beams, ...sky.uniforms, ...this.uniforms },
    );
    this.blur = new Pass(
      `uniform sampler2D uMap; uniform highp sampler2D uHalf; uniform ivec2 uDir;
      float at(ivec2 p) { return texelFetch(uHalf, min(p * 2 + 1, textureSize(uHalf, 0) - 1), 0).r; }
      void main() { ivec2 p = ivec2(gl_FragCoord.xy), m = textureSize(uMap, 0) - 1; float z = at(p), w = 0.28; vec4 c = texelFetch(uMap, p, 0) * w;
        for (int i = -3; i <= 3; i++) { if (i == 0) continue; ivec2 q = clamp(p + uDir * i, ivec2(0), m); float k = exp(-float(i * i) * 0.16) * 0.28 * max(0.0, 1.0 - abs(at(q) - z) / (0.25 * z + 0.5)); c += texelFetch(uMap, q, 0) * k; w += k; }
        o = c / w; }`,
      { uMap: { value: null }, uHalf: { value: null }, uDir: { value: new THREE.Vector2(1, 0) } },
    );
    pipe.air = {
      glsl: `${AIR_READ}
      uniform sampler2D uVol; uniform float uVolOn;
      vec3 throughAir(vec3 c, vec3 d, float z) {
        float k = length(d); d /= k; bool sky = z > 8000.0; float t = z * k;
        if (uVolOn < 0.5) { vec4 a = airTo(d, t, sky); return c * a.a + a.rgb; }
        // rayons de lumière et nappes, calculés au quart de la définition : on ne mélange que les voisins à la même distance
        vec2 f = vUv * vec2(textureSize(uVol, 0)) - 0.5; ivec2 q = ivec2(floor(f)), m = textureSize(uVol, 0) - 1; f = fract(f); vec4 v = vec4(0.0); float w = 0.0;
        for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { ivec2 n = clamp(q + ivec2(i, j), ivec2(0), m); float e = (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y) + 0.01;
          e /= 1.0 + 12.0 * abs(texelFetch(uHalf, min(n * 2 + 1, textureSize(uHalf, 0) - 1), 0).r - z) / (z + 0.2); v += texelFetch(uVol, n, 0) * e; w += e; }
        v /= w;
        vec3 T = sky ? vec3(1.0) : exp(-uHaze * t); vec3 far = mix(skyAt(vec3(d.x, max(d.y, 0.025), d.z)), uGrey.rgb, uGrey.a);
        c = c * T + far * (1.0 - T);
        // au-delà de la portée des rayons
        float r = max((sky ? 30000.0 : t) - ${REACH.toFixed(1)}, 0.0), b = exp(-mistDepth(uCam.y + d.y * ${REACH.toFixed(1)}, d.y, r));
        c = c * b + (mistLight(dot(d, uSunDir), uCam.y) * 0.75 + uSkyLight) * (1.0 - b);
        c = c * min(v.a / max(exp(-uHaze.g * min(t, ${REACH.toFixed(1)})), 1e-3), 1.0) + v.rgb;
        float s = uStudio.w * t; return mix(uStudio.rgb, c, exp(-s * s));
      }`,
      uniforms: { ...sky.uniforms, ...this.uniforms, uVol: this.read, uVolOn: this.volOn },
      before: (r, half) => this.march(r, half),
      busy: () => this.marching,
    };
  }

  /** Bruit à trois dimensions (nappes de brume), partagé avec les nuages. */
  set puffs(t: THREE.Texture) {
    this.pass.u.uPuffs.value = t;
  }

  update(dt: number, cam: THREE.Camera, wind: THREE.Vector3): void {
    this.time.value += dt;
    this.wind.value.copy(wind);
    this.uniforms.uCam.value.setFromMatrixPosition(cam.matrixWorld);
  }

  private get marching(): boolean {
    return this.steps > 0 && this.pass.u.uPuffs.value !== null && this.uniforms.uStudio.value.w === 0;
  }

  private march(r: THREE.WebGLRenderer, half: THREE.WebGLRenderTarget): void {
    const on = this.marching;
    this.volOn.value = on ? 1 : 0;
    if (!on) return;
    const [w, h] = [Math.ceil(half.width / 2), Math.ceil(half.height / 2)];
    if (!this.vol || this.vol.width !== w || this.vol.height !== h) {
      this.vol?.dispose();
      this.tmp?.dispose();
      this.vol = target(w, h);
      this.tmp = target(w, h);
    }
    this.pass.u.uHalf.value = half.texture;
    this.pass.u.uSteps.value = this.steps;
    blit(r, this.pass, this.vol);
    const b = this.blur.u;
    b.uHalf.value = half.texture;
    b.uMap.value = this.vol.texture;
    (b.uDir.value as THREE.Vector2).set(1, 0);
    blit(r, this.blur, this.tmp);
    b.uMap.value = this.tmp!.texture;
    (b.uDir.value as THREE.Vector2).set(0, 1);
    blit(r, this.blur, this.vol);
    this.read.value = this.vol.texture;
  }

  /** Voile d'air sur une image annexe (rétroviseur), d'un bloc. */
  get blockReading(): { value: number } {
    return this.volOn;
  }
  get pipeline(): Pipeline {
    return this.pipe;
  }
}
