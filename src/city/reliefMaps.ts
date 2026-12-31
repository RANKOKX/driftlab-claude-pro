import * as THREE from 'three';
import { Pass, blit } from '../render/pipeline';

/** Une couche : profondeur du relief, rugosité des saillies et des creux, et d'où vient la hauteur (0 : l'alpha de l'image, 1 : ses teintes). */
export interface Layer {
  depth: number;
  top: number;
  low: number;
}

/**
 * Cartes de relief, calculées par la carte graphique à partir des dessins : pour chaque couche, la normale (rouge, vert), la rugosité (bleu) et
 * l'occlusion des creux (alpha). Les joints de brique sont rentrants et mats, le haut des gravillons est poli par les pneus.
 */
export function reliefMaps(r: THREE.WebGLRenderer, src: THREE.DataArrayTexture, layers: Layer[], fromTone: boolean, aniso: number): THREE.WebGLArrayRenderTarget {
  const S = src.image.width;
  const t = new THREE.WebGLArrayRenderTarget(S, S, layers.length, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  t.texture.wrapS = t.texture.wrapT = THREE.RepeatWrapping;
  t.texture.anisotropy = aniso;
  const p = new Pass(
    `precision highp sampler2DArray; uniform sampler2DArray uSrc; uniform float uLayer; uniform vec3 uK; uniform int uN;
    float at(ivec2 q) { q = (q % uN + uN) % uN; vec4 c = texelFetch(uSrc, ivec3(q, int(uLayer)), 0); ${
      fromTone
        ? // façades : ce qui est peint clair avance, les joints foncés reculent ; les vitres sont au fond de l'embrasure
          'float g = sqrt(clamp(dot(c.rgb, vec3(0.333)), 0.0, 1.0)); return c.a < 0.5 ? 0.12 : 0.3 + 0.7 * g;'
        : 'return c.a;'
    } }
    float soft(ivec2 q, int s) { float a = 0.0; for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) a += at(q + ivec2(i, j) * s); return a / 25.0; }
    void main() {
      ivec2 q = ivec2(gl_FragCoord.xy); float h = at(q);
      // filtre de Sobel : pente dans les deux sens
      float a = at(q + ivec2(-1, -1)), b = at(q + ivec2(0, -1)), c = at(q + ivec2(1, -1)), d = at(q + ivec2(-1, 0)), e = at(q + ivec2(1, 0)), f = at(q + ivec2(-1, 1)), g = at(q + ivec2(0, 1)), i = at(q + ivec2(1, 1));
      vec2 s = vec2((c + 2.0 * e + i) - (a + 2.0 * d + f), (f + 2.0 * g + i) - (a + 2.0 * b + c)) * 0.125 * uK.x;
      vec3 n = normalize(vec3(-s, 1.0));
      float hollow = max(soft(q, 3) - h, 0.0) * 1.6 + max(soft(q, 8) - h, 0.0) * 1.1;
      o = vec4(n.xy * 0.5 + 0.5, mix(uK.z, uK.y, smoothstep(0.25, 0.75, h)), clamp(1.0 - hollow, 0.25, 1.0));
    }`,
    { uSrc: { value: src }, uLayer: { value: 0 }, uK: { value: new THREE.Vector3() }, uN: { value: S } },
  );
  const old = r.getRenderTarget();
  layers.forEach((l, i) => {
    p.u.uLayer.value = i;
    (p.u.uK.value as THREE.Vector3).set(l.depth, l.top, l.low);
    blit(r, p, t, i);
  });
  r.setRenderTarget(old);
  p.material.dispose();
  return t;
}

/**
 * Repère de l'image sur la surface, déduit de l'écran : marche pour un mur, un toit ou une route en pente sans rien stocker dans la géométrie.
 * `bumpedIn` reçoit les pentes déjà relevées : sous Windows, une pente relevée à l'intérieur d'un « si » oblige la carte graphique à calculer les deux
 * cas pour tous les pixels.
 */
export const TBN = /* glsl */ `
vec3 bumpedIn(vec3 n, vec3 dx, vec3 dy, vec2 ux, vec2 uy, vec2 s) {
  vec3 a = cross(dy, n), b = cross(n, dx);
  vec3 T = a * ux.x + b * uy.x, B = a * ux.y + b * uy.y; float k = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  return normalize(n + (T * s.x + B * s.y) * k);
}
vec3 bumped(vec3 n, vec3 p, vec2 uv, vec2 s) { return bumpedIn(n, dFdx(p), dFdy(p), dFdx(uv), dFdy(uv), s); }`;
