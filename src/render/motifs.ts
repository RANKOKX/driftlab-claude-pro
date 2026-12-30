import * as THREE from 'three';
import { MOTIFS } from '../garage/motifs';

/** Repères de la voiture utiles aux dessins (repère de la caisse, m). */
export interface MotifFrame {
  front: number;
  rear: number;
  half: number;
  /** Bas de caisse, ligne d'épaule. */
  ground: number;
  belt: number;
  /** Milieu de la portière et du capot. */
  door: number;
  hood: number;
}

interface Uniforms {
  uMo2: { value: THREE.Color };
  uMoA: { value: THREE.Vector4 };
  uMoB: { value: THREE.Vector4 };
  uMoS: { value: number };
  uMoNum: { value: THREE.Texture };
}
const EMPTY = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
EMPTY.needsUpdate = true;
const table = new WeakMap<THREE.Material, Uniforms>();

const HEAD = /* glsl */ `
#if MOTIF > 0 || MONUM > 0
${MOTIFS.map((m, i) => (m.id ? `#define M_${m.id} ${i}` : '')).join('\n')}
uniform vec3 uMo2; uniform vec4 uMoA, uMoB; uniform float uMoS; uniform sampler2D uMoNum; varying vec3 vMoP; varying vec3 vMoN;
/** Vernis retiré à cet endroit (rouille, roche), relief du dessin (m), part de la deuxième couleur. */
float moBare = 0.0, moH = 0.0, moK = 0.0;
float moAa(float d) { float w = max(fwidth(d) * 0.7, 1e-5); return smoothstep(-w, w, d); }
float moHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 moHash3(vec2 q) { vec3 p = fract(vec3(q.xyx) * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float moNoise(vec3 p) {
  vec3 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); const vec2 e = vec2(1.0, 0.0);
  return mix(mix(mix(moHash(i), moHash(i + e.xyy), f.x), mix(moHash(i + e.yxy), moHash(i + e.xxy), f.x), f.y), mix(mix(moHash(i + e.yyx), moHash(i + e.xyx), f.x), mix(moHash(i + e.yxx), moHash(i + 1.0), f.x), f.y), f.z);
}
float moFbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * moNoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
/** Tôle mise à plat selon son orientation : dessus (0), flancs (-1 et 1), faces avant et arrière (2). */
vec3 moFlat() { vec3 a = abs(vMoN); return a.y > max(a.x, a.z) * 0.95 ? vec3(vMoP.xz, 0.0) : a.z > a.x ? vec3(vMoP.xy, vMoN.z < 0.0 ? -1.0 : 1.0) : vec3(vMoP.zy, 2.0); }
/** 0 au nez de la voiture, 1 à l'arrière ; 0 au bas de caisse, 1 à l'épaule. */
float moFx() { return (uMoA.x - vMoP.x) / (uMoA.x - uMoA.y); }
float moFy() { return (vMoP.y - uMoB.x) / (uMoA.w - uMoB.x); }
/** Cellules : x distance au centre le plus proche, y écart avec le deuxième, zw hasard de la cellule. */
vec4 moCells(vec2 q, float seed, float stretch) {
  vec2 i = floor(q); float a = 9.0, b = 9.0; vec2 r = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(x, y); vec3 h = moHash3(c + seed); vec2 e = q - c - 0.5 - (h.xy - 0.5) * 0.85;
    if (stretch > 1.0) { float t = h.z * 6.2832, s = sin(t), k = cos(t); e = vec2(e.x * k - e.y * s, (e.x * s + e.y * k) * stretch) * 0.75; }
    float l = length(e); if (l < a) { b = a; a = l; r = h.zx; } else b = min(b, l);
  }
  return vec4(a, b - a, r);
}
vec3 moBump(vec3 N, float h) { vec3 x = dFdx(-vViewPosition), y = dFdy(-vViewPosition), a = cross(y, N), b = cross(N, x); float d = dot(x, a); return normalize(abs(d) * N - sign(d) * (dFdx(h) * a + dFdy(h) * b)); }
#if MOTIF == M_griffures
float moClaw(vec2 q) {
  q = vec2(q.x * 0.82 + q.y * 0.57, q.y * 0.82 - q.x * 0.57); float k = 0.0;
  for (int j = -1; j <= 1; j++) {
    float i = float(j), l = 0.36 - 0.05 * i * i, x = q.x - i * 0.1 - 0.016 * sin(q.y * 11.0 + i * 2.0), w = 0.03 * max(1.0 - q.y * q.y / (l * l), 0.0) * (0.7 + 0.6 * moNoise(vec3(q.y * 20.0, i, 2.0)));
    k = max(k, moAa(w - abs(x)) * step(abs(q.y), l));
  }
  return k;
}
#endif
void moPaint(vec3 one, inout vec3 c, inout float rough, inout float metal, inout vec3 glow) {
  float S = uMoS, k = 0.0;
#if MOTIF == M_bandes
  k = moAa(0.1 * S - abs(abs(vMoP.z) - 0.055 - 0.1 * S));
#elif MOTIF == M_centrale
  float z = abs(vMoP.z); k = max(moAa(0.2 * S - z), moAa(0.0075 - abs(z - 0.2 * S - 0.04)));
#elif MOTIF == M_filets
  float y = vMoP.y - mix(uMoB.x, uMoA.w, 0.46);
  k = smoothstep(0.42, 0.58, abs(vMoN.z)) * max(moAa(0.03 * S - abs(y)), max(moAa(0.007 * S - abs(y - 0.052 * S)), moAa(0.007 * S - abs(y + 0.052 * S))));
#elif MOTIF == M_deuxtons
  float y = vMoP.y - mix(uMoB.x, uMoA.w, 0.22 + 0.42 * S) - 0.05 * sin(moFx() * 3.1416); k = max(moAa(-y), moAa(0.004 - abs(y - 0.016)));
#elif MOTIF == M_moitie
  k = moAa(vMoP.z);
#elif MOTIF == M_degrade
  float w = min(0.4 * S, 0.5); k = smoothstep(0.5 - w, 0.5 + w, moFx() + 0.014 * (moHash(floor(vMoP * 900.0)) - 0.5));
#elif MOTIF == M_flammes
  float u = uMoA.x - vMoP.x, v = (vMoP.y - uMoB.x + uMoA.z - abs(vMoP.z)) / (0.15 * S), e = -1.0, hot = 1.0;
  for (int j = -1; j <= 1; j++) {
    float i = floor(v) + float(j); vec3 h = moHash3(vec2(i + 40.0, 3.0)); float q = u / ((0.7 + 1.25 * h.x) * S);
    float t = v - i - 0.5 - 0.42 * sin(u * 5.0 / S + h.y * 6.28) * min(q * 1.5, 1.0), d = 0.6 * pow(max(1.0 - q, 0.0), 0.62) - 0.035 - abs(t); if (d > e) { e = d; hot = q; }
  }
  k = moAa(e); vec3 fire = mix(mix(uMo2, vec3(1.0, 0.82, 0.2), 0.8), uMo2, smoothstep(0.0, 0.8, hot)); fire = mix(mix(fire, vec3(1.0, 0.95, 0.75), 0.55), fire, moAa(e - 0.055)); c = mix(c, fire, k); k = 0.0;
#elif MOTIF == M_tigre
  vec3 p = vMoP / S; float q = p.x * 3.3 + 1.9 * (moFbm(p * 1.6) - 0.47) + 0.5 * abs(p.z), w = 0.66 * (0.45 + 0.6 * moNoise(p * 3.1 + 5.0)) * smoothstep(-0.25, 1.05, moFy()); k = moAa(w - abs(fract(q) - 0.5) * 2.0);
#elif MOTIF == M_leopard
  vec3 f = moFlat(); vec2 q = f.xy / (0.082 * S), i = floor(q), v = vec2(0.0); float d = 9.0, r = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = i + vec2(x, y); vec3 h = moHash3(o + f.z * 57.0); vec2 e = q - o - 0.5 - (h.xy - 0.5) * 0.6; float l = length(e * vec2(1.0, 0.8 + 0.45 * h.z)); if (l < d) { d = l; r = h.z; v = e; } }
  float ring = 0.29 + 0.15 * r - d + 0.13 * (moNoise(vec3(q * 2.6, f.z)) - 0.5), inner = moAa(ring - 0.13 - 0.05 * r), gap = smoothstep(0.3, 0.38, moNoise(vec3(normalize(v + 1e-4) * 1.5 + 7.0, r * 37.0)));
  c = mix(c, c * vec3(0.62, 0.5, 0.4), inner); k = moAa(ring) * (1.0 - inner) * gap;
#elif MOTIF == M_camo || MOTIF == M_pixels
  vec3 p = vMoP / S; float n = 0.0, far = 0.0;
  #if MOTIF == M_pixels
    vec3 f = moFlat(); float s = 0.04 * S; vec2 i = floor(f.xy / s); far = smoothstep(0.4, 1.3, max(fwidth(f.x), fwidth(f.y)) / s); n = 0.085 * (moHash(vec3(i, f.z + 3.0)) - 0.5); p = vec3((i + 0.5) * 0.04, f.z * 2.7);
  #endif
  float a = moFbm(p * 1.9) + n, b = moFbm(p * 2.3 + 19.0) + n, d = moFbm(p * 2.9 + 41.0) + n; vec3 mid = mix(one, uMo2, 0.5), dark = mid * 0.24, light = mix(mid, vec3(0.62, 0.56, 0.42), 0.6);
  c = mix(c, uMo2, moAa(b - 0.485)); c = mix(c, dark, moAa(a - 0.53)); c = mix(c, light, moAa(d - 0.585)); c = mix(c, mid * 0.8, far);
#elif MOTIF == M_damier
  vec3 f = moFlat(); vec2 q = f.xy / (0.095 * S), w = max(fwidth(q), 1e-4), t = 2.0 * (abs(fract((q - 0.5 * w) * 0.5) - 0.5) - abs(fract((q + 0.5 * w) * 0.5) - 0.5)) / w;
  k = (0.5 - 0.5 * t.x * t.y) * step(moHash(vec3(floor(q), f.z + 9.0)), smoothstep(0.3, 0.76, moFx()));
#elif MOTIF == M_hexagones
  vec3 f = moFlat(); vec2 q = f.xy / (0.1 * S); const vec2 s = vec2(1.0, 1.7320508); vec4 o = floor(vec4(q, q - vec2(0.5, 1.0)) / s.xyxy) + 0.5, h = vec4(q - o.xy * s, q - (o.zw + 0.5) * s);
  h = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, o.xy) : vec4(h.zw, o.zw + 0.5); vec2 e = abs(h.xy);
  float r = 0.465 * clamp(smoothstep(0.08, 0.92, moFx()) * 1.55 + 0.6 * (moHash(vec3(h.zw * 2.0, f.z + 4.0)) - 0.6), 0.0, 1.0); k = moAa(r - max(dot(e, vec2(0.5, 0.8660254)), e.x)) * step(0.03, r);
#elif MOTIF == M_facettes
  vec3 f = moFlat(); vec2 q = f.xy / (0.2 * S); q = vec2(q.x - q.y * 0.57735, q.y * 1.1547); vec2 i = floor(q), g = q - i; float r = moHash(vec3(i, step(1.0, g.x + g.y) + f.z * 3.0 + 5.0)), e = min(min(g.x, g.y), abs(1.0 - g.x - g.y));
  c = mix(one, uMo2, floor(clamp(r * 0.8 + (moFx() - 0.45) * 0.8, 0.0, 0.999) * 5.0) / 4.0) * (0.8 + 0.4 * fract(r * 7.3)) * (0.55 + 0.45 * smoothstep(0.0, 0.03 + fwidth(e), e)); rough *= 0.75 + 0.6 * fract(r * 13.7);
#elif MOTIF == M_ecailles
  vec3 f = moFlat(); vec2 q = vec2(f.y, f.x * 1.7) / (0.052 * S); float r = floor(q.y); vec2 g = vec2(fract(q.x + 0.5 * mod(r, 2.0)) - 0.5, q.y - r); float d = length(vec2(g.x, g.y * 0.5)), up = 1.0;
  float id = floor(q.x + 0.5 * mod(r, 2.0)); if (d > 0.5) { r += 1.0; up = 0.0; id = floor(q.x + 0.5 * mod(r, 2.0)); d = length(vec2(fract(q.x + 0.5 * mod(r, 2.0)) - 0.5, (1.0 - g.y) * 0.5)); }
  float near = 1.0 - smoothstep(0.25, 0.9, max(fwidth(q.x), fwidth(q.y))); c = mix(one, uMo2, mix(0.35, smoothstep(0.18, 0.5, d), near)) * (0.8 + 0.4 * moHash(vec3(id, r, f.z + 6.0))); moH = near * S * (0.0016 * up + 0.0034 * (1.0 - 2.0 * d * d));
#elif MOTIF == M_griffures
  vec3 f = moFlat(); float m = mix(uMoB.x, uMoA.w, 0.58);
  k = abs(f.z) == 1.0 ? max(moClaw(vec2(vMoP.x - uMoB.z, vMoP.y - m) / S), moClaw(vec2(vMoP.x - uMoB.z + 1.55, vMoP.y - m - 0.05) / (0.72 * S))) : f.z == 0.0 ? moClaw(vec2(vMoP.z - 0.22, vMoP.x - uMoB.w) / S) : 0.0;
#elif MOTIF == M_eclairs
  vec3 f = moFlat(); float h = f.z == 0.0 ? abs(vMoP.z) - 0.5 * uMoA.z : f.z == 2.0 ? 9.0 : vMoP.y - mix(uMoB.x, uMoA.w, 0.56), t = fract(vMoP.x * 1.45 / S), w = 0.055 * S * (1.0 - 0.75 * moFx()), d = abs(h - ((t < 0.7 ? t / 0.7 : (1.0 - t) / 0.3) - 0.5) * 0.24 * S);
  c = mix(c, one * 0.12, moAa(w + 0.016 * S - d)); k = moAa(w - d);
#elif MOTIF == M_coulures
  float s = abs(vMoN.x) > abs(vMoN.z) ? vMoP.z + 31.0 : vMoP.x + (vMoP.z < 0.0 ? 17.0 : 0.0), D = 0.075 * S, y = vMoP.y - mix(uMoB.x, uMoA.w, 0.92) + 0.4 * smoothstep(0.72, 0.95, vMoN.y), d = y;
  for (int j = -1; j <= 1; j++) { float i = floor(s / D) + float(j); vec3 h = moHash3(vec2(i, 7.0)); float e = D * (0.26 + 0.18 * h.y) - length(vec2(s - (i + 0.5 + (h.z - 0.5) * 0.3) * D, min(y + (0.03 + 0.44 * h.x * h.x) * S, 0.0))), q = clamp(0.5 + 0.5 * (d - e) / (0.03 * S), 0.0, 1.0); d = mix(e, d, q) + 0.03 * S * q * (1.0 - q); }
  k = moAa(d); moH = 0.0012 * smoothstep(0.0, 0.012, d);
#elif MOTIF == M_taches
  vec3 f = moFlat(); float d = -1.0;
  for (int o = 0; o < 2; o++) { float s = (o == 0 ? 0.4 : 0.12) * S; vec2 q = f.xy / s, i = floor(q); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 l = i + vec2(x, y); vec3 h = moHash3(l + 31.0 * float(o) + 57.0 * f.z); if (h.z < 0.42) continue; vec2 e = q - l - 0.5 - (h.xy - 0.5) * 0.7; float a = atan(e.y, e.x), r = (0.1 + 0.36 * (h.z - 0.42)) * (1.0 + 0.14 * sin(a * 5.0 + h.x * 20.0) + 0.42 * pow(abs(sin(a * 3.5 + h.y * 20.0)), 7.0)); d = max(d, (r - length(e)) * s); } }
  k = moAa(d); moH = 0.0009 * smoothstep(0.0, 0.01, d);
#elif MOTIF == M_marbre
  vec3 p = vMoP / S; vec3 w = 1.7 * vec3(moNoise(p * 1.4), moNoise(p * 1.4 + 7.0), moNoise(p * 1.4 + 13.0)); float a = moFbm(p * 1.7 + w), b = moFbm(p * 3.9 + w * 1.6 + 5.0);
  k = clamp(0.9 * (1.0 - smoothstep(0.0, 0.028, abs(a - 0.47))) + 0.5 * (1.0 - smoothstep(0.0, 0.018, abs(b - 0.5))) * smoothstep(0.35, 0.6, a) + 0.26 * smoothstep(0.42, 0.68, moFbm(p * 1.1 + 4.0)), 0.0, 1.0); metal *= 0.3;
#elif MOTIF == M_niveaux
  float n = moFbm(vMoP * 1.15 / S) * 18.0, w = fwidth(n), e = 0.5 - abs(fract(n) - 0.5), t = mod(floor(n + 0.5), 5.0) < 0.5 ? 0.12 : 0.045; k = (1.0 - smoothstep(t, t + w * 1.4, e)) * (1.0 - smoothstep(0.4, 1.0, w));
#elif MOTIF == M_bois
  vec3 f = moFlat(); float v = f.z == 0.0 ? vMoP.z : vMoP.y, b = v / (0.125 * S), r = moHash(vec3(floor(b), f.z + 2.0, 5.0)), n = moFbm(vec3(vMoP.x * 0.6 / S + r * 31.0, v * 4.5 / S, r * 17.0)), ring = 0.5 + 0.5 * sin((n * 8.0 + v * 9.0 / S) * 6.2832), g = moNoise(vec3(vMoP.x * 11.0 / S, v * 300.0 / S, r * 9.0)), e = 0.5 - abs(fract(b) - 0.5);
  c = mix(one, uMo2, clamp(0.08 + 0.55 * ring * ring + 0.32 * g, 0.0, 1.0)) * (0.82 + 0.36 * r) * (0.3 + 0.7 * smoothstep(0.0, 0.03 + fwidth(b), e)); metal = 0.0; rough = 0.5; moH = 0.0012 * smoothstep(0.0, 0.05, e);
#elif MOTIF == M_brosse
  float v = abs(vMoN.y) > 0.6 ? vMoP.z : vMoP.y, s = 700.0 / S, near = 1.0 - smoothstep(0.25, 0.9, fwidth(v) * s), g = 0.5 + near * (0.62 * moNoise(vec3(vMoP.x * 4.0, v * s, 1.0)) + 0.38 * moNoise(vec3(vMoP.x * 13.0, v * s * 2.7, 4.0)) - 0.5) + 0.35 * (moNoise(vec3(vMoP.x * 1.3, v * 42.0, 9.0)) - 0.5);
  c *= 0.68 + 0.64 * g; rough = mix(0.16, 0.5, g); metal = max(metal, 0.95); moH = near * g * 0.00006;
#elif MOTIF == M_forge
  vec3 f = moFlat(); vec2 q = f.xy / (0.034 * S); q += 0.9 * vec2(moNoise(vec3(q * 0.7, 2.0)), moNoise(vec3(q * 0.7, 6.0))); vec4 g = moCells(q, f.z * 23.0 + 3.0, 2.1); float near = 1.0 - smoothstep(0.4, 1.3, max(fwidth(q.x), fwidth(q.y)) * 0.6), r = mix(0.45, g.z, near);
  c = mix(uMo2, one, 0.06 + 0.94 * r * r) * (0.85 + 0.3 * near * moNoise(vec3(q * 5.0, 1.0))); rough = mix(0.45, 0.2 + 0.5 * g.w, near); metal = 0.25 + 0.55 * r;
#elif MOTIF == M_rouille
  float n = moFbm(vMoP * 2.7) + 0.09 * (0.55 - moFy()), t = 0.665 - 0.155 * S, m = smoothstep(t, t + 0.022, n), h = smoothstep(t - 0.07, t, n) * (1.0 - m), d = moFbm(vMoP * 23.0);
  c = mix(c, c * vec3(0.7, 0.5, 0.36), 0.75 * h); c = mix(c, mix(vec3(0.075, 0.018, 0.006), vec3(0.36, 0.115, 0.028), smoothstep(0.25, 0.7, d)), m); rough = mix(rough, 0.94, m); metal = mix(metal, 0.04, m); moBare = m; moH = m * ((d - 0.5) * 0.004 - 0.0012);
#elif MOTIF == M_galaxie
  vec3 p = vMoP * 1.35 / S; float a = moFbm(p + 1.6 * vec3(moNoise(p * 1.7), moNoise(p * 1.7 + 9.0), 0.0)), b = moFbm(p * 1.9 + 23.0); c = mix(one * 0.16, uMo2 * 1.15, smoothstep(0.4, 0.78, a)) + uMo2.brg * 0.7 * smoothstep(0.47, 0.72, b) * smoothstep(0.35, 0.6, a);
  vec3 f = moFlat(); for (int o = 0; o < 2; o++) { float s = o == 0 ? 0.016 : 0.045; vec2 q = f.xy / s, i = floor(q); vec3 h = moHash3(i + 71.0 * float(o) + f.z * 37.0); float w = max(fwidth(q.x), fwidth(q.y)), t = step(o == 0 ? 0.88 : 0.86, h.z) * smoothstep(0.08 + w * 0.6, 0.0, length(q - i - 0.2 - 0.6 * h.xy)) * min(1.0, 0.5 / max(w, 0.2)); c += t * vec3(0.9, 0.95, 1.0); glow += t * vec3(0.5, 0.55, 0.7) * (0.3 + h.x); }
#elif MOTIF == M_lave
  vec3 f = moFlat(); vec2 q = f.xy / (0.17 * S); q += 0.5 * vec2(moNoise(vec3(q * 1.7, 1.0)), moNoise(vec3(q * 1.7, 8.0))); vec4 g = moCells(q, f.z * 23.0 + 11.0, 0.0); float r = moFbm(vMoP * 15.0), k2 = 1.0 - smoothstep(0.012, 0.11, g.y);
  c = mix(one * (0.3 + 0.8 * r), uMo2, k2 * 0.85); rough = mix(0.86, 0.4, k2); metal *= 0.25; glow += (uMo2 * 1.5 + vec3(0.5, 0.22, 0.02) * k2) * k2 * k2 * (0.55 + 0.9 * moNoise(vMoP * 4.0)); moBare = 0.85 * (1.0 - k2); moH = 0.011 * S * min(g.y, 0.22) + 0.0025 * r;
#elif MOTIF == M_neon
  vec3 f = moFlat(); float m = mix(uMoB.x, uMoA.w, 0.5), P = 0.86 * S, d = min(abs(vMoP.y - uMoA.w + 0.055), abs(vMoP.y - uMoB.x - 0.09)); vec2 y = vec2(uMoB.x + 0.09, uMoA.w - 0.055);
  if (f.z == 0.0) { float z = 0.52 * uMoA.z; d = abs(abs(vMoP.z) - z); if (abs(vMoP.z) < z) d = min(d, abs(fract((vMoP.x + 0.7 * abs(vMoP.z)) / P) - 0.5) * P * 0.82); }
  else if (abs(f.z) == 1.0 && vMoP.y > y.x && vMoP.y < y.y) d = min(d, abs(fract((vMoP.x + 0.55 * abs(vMoP.y - m)) / P) - 0.5) * P * 0.88);
  float t = moAa(0.0045 - d); c = mix(c, uMo2, t); glow += uMo2 * (1.35 * t + 0.16 * exp(-d * 48.0));
#endif
  c = mix(c, uMo2, k); moK = k;
#if MONUM > 0
  { vec3 f = moFlat(); vec2 q = f.z == 0.0 ? vec2(-vMoP.z, uMoB.w - vMoP.x) : abs(f.z) == 1.0 ? vec2((vMoP.x - uMoB.z) * f.z, vMoP.y - mix(uMoB.x, uMoA.w, 0.56)) : vec2(9.0); vec4 t = texture2D(uMoNum, q / 0.5 + 0.5); c = mix(c, t.rgb, t.a); metal = mix(metal, 0.0, t.a); rough = mix(rough, 0.4, t.a); moK = mix(moK, 1.0, t.a); moBare *= 1.0 - t.a; moH *= 1.0 - t.a; }
#endif
}
#endif`;

/**
 * Prépare une peinture à recevoir des motifs. À appeler une seule fois, avant les autres retouches de la matière (gouttes, ombres).
 * Sans motif, rien n'est ajouté au calcul des pixels.
 */
export function installMotif(m: THREE.MeshPhysicalMaterial): void {
  if (table.has(m)) return;
  const u: Uniforms = { uMo2: { value: new THREE.Color() }, uMoA: { value: new THREE.Vector4(2.2, -2.2, 0.9, 0.35) }, uMoB: { value: new THREE.Vector4(-0.35, 0, 0, 1.2) }, uMoS: { value: 1 }, uMoNum: { value: EMPTY } };
  table.set(m, u);
  m.defines = { ...(m.defines ?? {}), MOTIF: 0, MONUM: 0 };
  const before = m.onBeforeCompile.bind(m);
  const key = m.customProgramCacheKey.bind(m)();
  m.onBeforeCompile = (sh, r) => {
    before(sh, r);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n#if MOTIF > 0 || MONUM > 0\nattribute vec3 aRest; varying vec3 vMoP; varying vec3 vMoN;\n#endif')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#if MOTIF > 0 || MONUM > 0\nvMoP = aRest; vMoN = normal;\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <clearcoat_pars_fragment>', `#include <clearcoat_pars_fragment>\n${HEAD}`)
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        #if MOTIF > 0 || MONUM > 0
        { vec3 wear = vec3(1.0);
          #ifdef USE_COLOR
            wear = vColor.rgb;
          #endif
          vec3 c = diffuseColor.rgb / max(wear, vec3(0.02)); moPaint(diffuse, c, roughnessFactor, metalnessFactor, totalEmissiveRadiance); diffuseColor.rgb = c * wear; }
        #endif`,
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n#if MOTIF > 0\nif (moH != 0.0 || fwidth(moH) > 0.0) normal = moBump(normal, moH);\n#endif')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#if MOTIF > 0 && defined(USE_CLEARCOAT)\nmaterial.clearcoat *= 1.0 - moBare;\n#endif\n#if (MOTIF > 0 || MONUM > 0) && defined(USE_IRIDESCENCE)\nmaterial.iridescence *= 1.0 - 0.9 * moK;\n#endif');
  };
  m.customProgramCacheKey = () => `${key}|motif`;
}

const numbers = new Map<string, THREE.CanvasTexture>();
/** Rond de course : disque blanc cerclé, chiffres noirs. */
function roundel(n: string): THREE.CanvasTexture {
  let t = numbers.get(n);
  if (t) return t;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#f6f6f3';
  g.beginPath();
  g.arc(256, 256, 236, 0, 7);
  g.fill();
  g.lineWidth = 12;
  g.strokeStyle = '#101114';
  g.beginPath();
  g.arc(256, 256, 224, 0, 7);
  g.stroke();
  g.fillStyle = '#101114';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = 330;
  do g.font = `800 ${size}px "Arial Narrow", "Roboto Condensed", "Liberation Sans Narrow", Arial, sans-serif`;
  while (g.measureText(n).width > 350 && (size -= 10) > 80);
  g.fillText(n, 256, 256 + size * 0.05);
  t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  numbers.set(n, t);
  return t;
}

/** Choisit le dessin, sa deuxième couleur, sa taille et le numéro de course. */
export function setMotif(m: THREE.MeshPhysicalMaterial, o: { motif: string; second: string; size: number; number: string }, f: MotifFrame): void {
  installMotif(m);
  const u = table.get(m)!;
  const n = Math.max(0, MOTIFS.findIndex((q) => q.id === o.motif));
  u.uMo2.value.set(o.second || '#f4f5f6');
  u.uMoA.value.set(f.front, f.rear, f.half, f.belt);
  u.uMoB.value.set(f.ground, 0, f.door, f.hood);
  u.uMoS.value = o.size;
  u.uMoNum.value = o.number ? roundel(o.number) : EMPTY;
  const d = m.defines!;
  if (d.MOTIF !== n || d.MONUM !== (o.number ? 1 : 0)) {
    d.MOTIF = n;
    d.MONUM = o.number ? 1 : 0;
    m.needsUpdate = true;
  }
}

/** Garde la position d'origine de chaque point : le dessin reste collé à la tôle, même froissée. */
export function keepRest(g: THREE.BufferGeometry): void {
  g.setAttribute('aRest', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').array as Float32Array), 3));
}
