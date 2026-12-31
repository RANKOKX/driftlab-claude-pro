import * as THREE from 'three';
import { TBN } from '../city/reliefMaps';
import { PUDDLE_GLSL } from '../sim/surfaces';

const blank = (v: number[]): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Uint8Array(v), 1, 1);
  t.needsUpdate = true;
  return t;
};

/** Eau sur les choses : lu par le sol, la carrosserie, la pluie et la mer. */
export const WET = {
  /** Mouillé (0 à 1), force de la pluie (0 à 1), temps (s), et rugosité gardée par la réflexion plane. */
  uWet: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** Vue de dessus autour de la voiture : hauteur du premier toit sous le ciel (dedans, on reste au sec). */
  uTop: { value: blank([255, 0, 0, 255]) as THREE.Texture },
  /** Cadrage de cette vue : x et z du coin, 1 / côté, altitude haute ; puis profondeur couverte. */
  uTopAt: { value: new THREE.Vector4(0, 0, 0, 0) },
  uTopRange: { value: 1 },
  /** Image réfléchie par le plan (route détrempée ou mer), son repère, le plan lui-même, et si elle est calculée. */
  uPlanar: { value: blank([0, 0, 0, 255]) as THREE.Texture },
  uPlanarM: { value: new THREE.Matrix4() },
  uPlanarP: { value: new THREE.Vector4(0, 1, 0, 0) },
  uPlanarOn: { value: 0 },
};

/** Déclarations et outils : pluie qui tombe ou non à cet endroit, ronds dans l'eau, lecture de la réflexion. */
export const WET_READ = /* glsl */ `
uniform vec4 uWet; uniform sampler2D uTop; uniform vec4 uTopAt; uniform float uTopRange; uniform sampler2D uPlanar; uniform mat4 uPlanarM; uniform vec4 uPlanarP; uniform float uPlanarOn;
/** 1 à ciel ouvert, 0 sous un pont ou un auvent. */
float openSky(vec3 p) {
  vec2 q = (p.xz - uTopAt.xy) * uTopAt.z; if (uTopAt.z <= 0.0 || any(greaterThan(abs(q - 0.5), vec2(0.495)))) return 1.0;
  float top = uTopAt.w - (1.0 - textureLod(uTop, vec2(q.x, 1.0 - q.y), 0.0).r) * uTopRange;
  return 1.0 - smoothstep(0.35, 1.1, top - p.y);
}
/** Ronds que font les gouttes : pente de la surface. */
vec2 ripples(vec2 p) {
  vec2 s = vec2(0.0);
  for (int k = 0; k < 3; k++) {
    vec2 q = p * (3.1 + float(k) * 1.3) + float(k) * 17.3, i = floor(q), f = fract(q) - 0.5;
    vec3 h = fract(sin(vec3(dot(i, vec2(127.1, 311.7)), dot(i, vec2(269.5, 183.3)), dot(i, vec2(419.2, 371.9)))) * 43758.5453);
    float t = fract(uWet.z * (0.9 + 0.5 * h.z) + h.x); vec2 d = f - (h.xy - 0.5) * 0.5; float r = length(d), w = r - t * 0.5;
    s += d / max(r, 0.02) * sin(w * 62.0) * exp(-w * w * 900.0) * (1.0 - t) * step(h.z, 0.25 + 0.75 * uWet.y);
  }
  return s * uWet.y;
}
/** Image réfléchie au point p (repère du monde), avec un flou (niveaux) et un décalage dû aux vagues. a : confiance. */
vec4 planarAt(vec3 p, vec2 shift, float blur) {
  vec4 q = uPlanarM * vec4(p, 1.0); if (uPlanarOn < 0.5 || q.w <= 0.0) return vec4(0.0);
  vec2 uv = q.xy / q.w; float a = 1.0 - smoothstep(0.35, 1.6, abs(dot(uPlanarP.xyz, p) + uPlanarP.w));
  uv = clamp(uv + shift, 0.002, 0.998);
  return vec4(textureLod(uPlanar, uv, blur).rgb, a);
}
${PUDDLE_GLSL}
float gWet = 0.0, gPud = 0.0, gHard = 0.0;
/** Sol mouillé : plus sombre et plus lisse, avec des flaques là où la physique les place. hard : 1 sol dur, 0 sol qui boit. */
void wetLook(vec3 p, float ny, float hard, inout vec3 albedo, inout float rough) {
  if (uWet.x <= 0.0) return;
  gHard = hard; gWet = uWet.x * openSky(p); gPud = hard > 0.5 ? puddle(p.xz, gWet, ny) : 0.0;
  albedo *= mix(1.0, mix(0.52, 0.6, hard), gWet) * (1.0 - 0.3 * gPud);
  rough = mix(mix(rough, mix(0.82, 0.34, hard), gWet), 0.03, gPud);
}
/** Pente ajoutée par les gouttes dans l'eau (repère du monde). */
vec2 wetSlope(vec3 p, float dist) { return ripples(p.xz) * (0.045 * gPud + 0.012 * gWet) * (1.0 - smoothstep(18.0, 38.0, dist)); }
/** Reflet de la scène dans la route : net dans une flaque, étiré et flou sur l'enrobé humide. */
vec3 wetMirror(vec3 spec, vec3 p, vec3 n, float NoV) {
  if (gWet <= 0.0 || gHard < 0.5) return spec;
  // sans réflexion plane, le ciel seul serait trop clair : en ville, des façades en cachent la moitié
  if (uPlanarOn < 0.5) return spec * (1.0 - 0.5 * gWet);
  float F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0), lod = max(uWet.w - 1.2, 1.0); vec2 s = n.xz * vec2(0.22, -0.22);
  vec4 a = planarAt(p, s, 0.4), b = vec4(0.0);
  for (int i = -2; i <= 2; i++) b += planarAt(p, s * 0.6 + vec2(0.0, float(i) * 0.022), lod) * (i == 0 ? 0.3 : abs(i) == 1 ? 0.225 : 0.125);
  return mix(spec, mix(b.rgb * F * 0.85, a.rgb * F, gPud), a.a * max(gPud, 0.72 * gWet));
}`;

/** Gouttes posées dans une grille : pente de l'eau (xy) et présence (z). */
export const BEADS = /* glsl */ `
vec4 beadHash(vec2 p) { vec4 q = fract(vec4(p.xyx, p.y) * vec4(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33); return fract((q.xxyz + q.yzzw) * q.zywx); }
vec3 beads(vec2 p, float cell, float fill, float seed) {
  vec3 o = vec3(0.0); vec2 q = p / cell, i = floor(q);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(x, y); vec4 h = beadHash(c + seed); float on = smoothstep(h.w, h.w + 0.12, fill); if (on <= 0.0) continue;
    vec2 d = q - c - 0.5 - (h.xy - 0.5) * 0.7; d *= vec2(1.0, 0.9 + 0.3 * h.x); float r = (0.13 + 0.3 * h.z * h.z) * sqrt(on), l = length(d) / r; if (l < 1.0) { float k = smoothstep(1.0, 0.82, l); if (k > o.z) o = vec3(d / r, k); }
  }
  return o;
}`;

/** Carrosserie sous la pluie : des perles d'eau, chacune avec son petit reflet, plus serrées sur les surfaces tournées vers le ciel. */
export function wetPaint(m: THREE.Material): void {
  const [before, key] = [m.onBeforeCompile.bind(m), m.customProgramCacheKey.bind(m)()];
  m.onBeforeCompile = (sh, r) => {
    before(sh, r);
    sh.uniforms.uWet = WET.uWet;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCarP; varying vec3 vCarN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarP = position; vCarN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec4 uWet; varying vec3 vCarP; varying vec3 vCarN;\n${BEADS}\n${TBN}`).replace(
      '#include <lights_physical_fragment>',
      `{ float far = length(vViewPosition);
        // pentes relevées hors du « si » : par temps sec, les gouttes ne coûtent alors plus rien
        vec3 a = abs(vCarN); vec2 q = a.y > 0.55 ? vCarP.xz : a.z > a.x ? vCarP.xy : vCarP.zy, ux = dFdx(q), uy = dFdy(q); vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
        if (uWet.x > 0.02 && far < 13.0) {
          float up = 0.35 + 0.65 * smoothstep(0.2, 0.8, vCarN.y), k = min(uWet.x * 1.4, 1.0) * up * (1.0 - smoothstep(6.0, 13.0, far));
          vec3 b = beads(q, 0.0125, 0.62 * k, 5.0), c = beads(q + 0.37, 0.027, 0.42 * k, 17.0); if (c.z > 0.0) b = c;
          if (b.z > 0.0) { vec3 w = bumpedIn(normal, px, py, ux, uy, b.xy * 0.85 * b.z); normal = w;
            #ifdef USE_CLEARCOAT
              clearcoatNormal = w;
            #endif
            roughnessFactor = min(roughnessFactor, 0.12); }
        } }
      #include <lights_physical_fragment>`,
    );
  };
  m.customProgramCacheKey = () => `${key}|perles`;
}
