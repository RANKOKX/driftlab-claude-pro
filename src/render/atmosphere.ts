import * as THREE from 'three';
import { Pass, blit, target } from './pipeline';

/*
 * Ciel calculé : la lumière du soleil traverse une vraie atmosphère (molécules d'air, poussières, ozone) sur une planète ronde. Méthode de
 * Hillaire (2020) : trois petites tables calculées par la carte graphique quand le soleil ou l'air changent, puis simplement relues.
 * Unités : kilomètres.
 */
const AIR = /* glsl */ `
const float RG = 6360.0, RT = 6460.0, PI = 3.14159265;
uniform float uMie;
void medium(float h, out vec3 sr, out float sm, out vec3 ext) {
  float r = exp(-h / 8.0), m = exp(-h / 1.2) * uMie, z = max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  sr = vec3(5.802, 13.558, 33.1) * 1e-3 * r; sm = 3.996e-3 * m; ext = sr + 4.44e-3 * m + vec3(0.650, 1.881, 0.085) * 1e-3 * z;
}
/** Distance jusqu'à une sphère de rayon R depuis (r, mu), négative si on ne la touche pas. */
float hit(float r, float mu, float R, bool near) { float b = r * mu, d = b * b - r * r + R * R; if (d < 0.0) return -1.0; d = sqrt(d); return near ? -b - d : -b + d; }
`;
const T_READ = /* glsl */ `
uniform sampler2D uT;
vec3 toSun(float r, float mu) {
  float H = sqrt(RT * RT - RG * RG), rho = sqrt(max(r * r - RG * RG, 0.0)), d = max(hit(r, mu, RT, false), 0.0), a = RT - r, b = rho + H;
  return textureLod(uT, vec2((d - a) / (b - a), rho / H), 0.0).rgb * smoothstep(-0.012, 0.004, mu + sqrt(max(1.0 - RG * RG / (r * r), 0.0)));
}`;

/** Lecture du ciel : à inclure dans toute matière qui a besoin de sa couleur dans une direction. */
export const SKY_READ = /* glsl */ `
uniform sampler2D uSkyMap; uniform vec3 uSunDir;
vec3 skyAt(vec3 d) {
  float e = asin(clamp(d.y, -1.0, 1.0));
  return textureLod(uSkyMap, vec2((atan(d.z, d.x) - atan(uSunDir.z, uSunDir.x)) / 6.2831853, 0.5 + 0.5 * sign(e) * sqrt(abs(e) / 1.5707963)), 0.0).rgb;
}`;

export class Atmosphere {
  readonly uniforms = { uSkyMap: { value: null as THREE.Texture | null }, uSunDir: { value: new THREE.Vector3(0, 1, 0) } };
  private readonly t = target(256, 64);
  private readonly ms = target(32, 32);
  private readonly sky = target(256, 160, { wrapS: THREE.RepeatWrapping });
  private readonly mie = { value: 2 };
  private readonly solar = { value: 4.2 };
  private readonly mu = { value: 0.6 };
  private readonly ground = { value: new THREE.Vector3(0.2, 0.2, 0.19) };
  private readonly pT: Pass;
  private readonly pMs: Pass;
  private readonly pSky: Pass;

  constructor(private readonly r: THREE.WebGLRenderer) {
    this.uniforms.uSkyMap.value = this.sky.texture;
    const mie = this.mie;
    this.pT = new Pass(
      `${AIR}
      void main() {
        float H = sqrt(RT * RT - RG * RG), rho = H * vUv.y, r = sqrt(rho * rho + RG * RG), a = RT - r, b = rho + H, d = a + vUv.x * (b - a);
        float mu = d < 1e-4 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
        vec3 tau = vec3(0.0); const int N = 40; float L = max(hit(r, mu, RT, false), 0.0);
        for (int i = 0; i < N; i++) { float s = L * (float(i) + 0.5) / float(N); vec3 sr, e; float sm; medium(sqrt(r * r + s * s + 2.0 * r * mu * s) - RG, sr, sm, e); tau += e * L / float(N); }
        o = vec4(exp(-tau), 1.0);
      }`,
      { uMie: mie },
    );
    // lumière qui a rebondi plusieurs fois dans l'air : c'est elle qui éclaircit l'horizon et bleuit les ombres
    this.pMs = new Pass(
      `${AIR}${T_READ} uniform vec3 uGround;
      void main() {
        float ms = vUv.x * 2.0 - 1.0, r = RG + 0.01 + vUv.y * (RT - RG - 0.02); vec3 sun = vec3(sqrt(1.0 - ms * ms), ms, 0.0), L2 = vec3(0.0), F = vec3(0.0);
        const int D = 8;
        for (int i = 0; i < D; i++) for (int j = 0; j < D; j++) {
          float a = 2.0 * PI * (float(i) + 0.5) / float(D), c = 1.0 - 2.0 * (float(j) + 0.5) / float(D); vec3 d = vec3(cos(a) * sqrt(1.0 - c * c), c, sin(a) * sqrt(1.0 - c * c));
          float g = hit(r, c, RG, true), L = g > 0.0 ? g : hit(r, c, RT, false); vec3 T = vec3(1.0); const int N = 20; float ds = L / float(N);
          for (int k = 0; k < N; k++) {
            vec3 p = vec3(0.0, r, 0.0) + d * ds * (float(k) + 0.5); float q = length(p); vec3 sr, e; float sm; medium(q - RG, sr, sm, e);
            vec3 st = exp(-e * ds), sc = sr + sm, k1 = (1.0 - st) / max(e, vec3(1e-7));
            float m = dot(p, sun) / q; float shade = hit(q, m, RG, true) > 0.0 ? 0.0 : 1.0;
            L2 += T * k1 * sc * toSun(q, m) * shade / (4.0 * PI); F += T * k1 * sc; T *= st;
          }
          if (g > 0.0) { vec3 p = vec3(0.0, r, 0.0) + d * L; float m = dot(normalize(p), sun); L2 += T * toSun(RG, m) * max(m, 0.0) * uGround / PI; }
        }
        L2 /= float(D * D); F /= float(D * D); o = vec4(L2 / (1.0 - F), 1.0);
      }`,
      { uMie: mie, uT: { value: this.t.texture }, uGround: this.ground },
    );
    this.pSky = new Pass(
      `${AIR}${T_READ} uniform sampler2D uMs; uniform float uSolar, uMu; uniform vec3 uGround;
      void main() {
        float az = vUv.x * 2.0 * PI, k = vUv.y * 2.0 - 1.0, e = sign(k) * k * k * PI * 0.5, r = RG + 0.06;
        vec3 d = vec3(cos(az) * cos(e), sin(e), sin(az) * cos(e)), sun = vec3(sqrt(1.0 - uMu * uMu), uMu, 0.0); float c = dot(d, sun);
        float pr = 3.0 / (16.0 * PI) * (1.0 + c * c), g = 0.76, pm = 3.0 / (8.0 * PI) * (1.0 - g * g) * (1.0 + c * c) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * c, 1.5));
        float gr = hit(r, d.y, RG, true), L = gr > 0.0 ? gr : hit(r, d.y, RT, false); vec3 T = vec3(1.0), S = vec3(0.0); const int N = 48; float s0 = 0.0;
        for (int i = 0; i < N; i++) {
          float u = (float(i) + 1.0) / float(N), s1 = L * u * u, ds = s1 - s0; vec3 p = vec3(0.0, r, 0.0) + d * (s0 + 0.4 * ds); s0 = s1;
          float q = length(p), m = dot(p, sun) / q; vec3 sr, x; float sm; medium(q - RG, sr, sm, x);
          vec3 st = exp(-x * ds); float shade = hit(q, m, RG, true) > 0.0 ? 0.0 : 1.0;
          vec3 many = textureLod(uMs, vec2(m * 0.5 + 0.5, clamp((q - RG) / (RT - RG), 0.0, 1.0)), 0.0).rgb;
          S += T * (toSun(q, m) * shade * (sr * pr + sm * pm) + many * (sr + sm)) * (1.0 - st) / max(x, vec3(1e-7)); T *= st;
        }
        if (gr > 0.0) S += T * uGround / PI * (toSun(RG, uMu) * uMu + 0.12);
        o = vec4(S * uSolar, 1.0);
      }`,
      { uMie: mie, uT: { value: this.t.texture }, uMs: { value: this.ms.texture }, uSolar: this.solar, uMu: this.mu, uGround: this.ground },
    );
  }

  /** @param sun direction du soleil. @param haze part de poussières (1 : montagne, 2 à 4 : grande ville). */
  bake(sun: THREE.Vector3, haze: number, solar: number): void {
    this.uniforms.uSunDir.value.copy(sun);
    this.mie.value = haze;
    this.solar.value = solar;
    this.mu.value = sun.y;
    const old = this.r.getRenderTarget();
    blit(this.r, this.pT, this.t);
    blit(this.r, this.pMs, this.ms);
    blit(this.r, this.pSky, this.sky);
    this.r.setRenderTarget(old);
  }

  /** Part de chaque couleur du soleil qui arrive jusqu'au sol. */
  static reach(mu: number, haze: number): THREE.Vector3 {
    const [RG, RT, r] = [6360, 6460, 6360.05];
    const L = -r * mu + Math.sqrt(r * r * mu * mu - r * r + RT * RT);
    const tau = [0, 0, 0];
    const n = 60;
    for (let i = 0; i < n; i++) {
      const s = L * ((i + 0.5) / n) ** 2;
      const ds = (L * (2 * i + 1)) / (n * n);
      const h = Math.sqrt(r * r + s * s + 2 * r * mu * s) - RG;
      const [a, m, z] = [Math.exp(-h / 8), Math.exp(-h / 1.2) * haze, Math.max(0, 1 - Math.abs(h - 25) / 15)];
      [5.802, 13.558, 33.1].forEach((b, k) => (tau[k] += (b * a + 4.44 * m + [0.65, 1.881, 0.085][k] * z) * 1e-3 * ds));
    }
    return new THREE.Vector3(Math.exp(-tau[0]), Math.exp(-tau[1]), Math.exp(-tau[2]));
  }
}
