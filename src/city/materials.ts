import * as THREE from 'three';
import { facadeTextures, groundTextures, signTexture } from './textures';

/** Réglages communs à toutes les matières de la ville : nuit, atmosphère d'atelier (vue technique), temps. */
export interface CityUniforms {
  uNight: { value: number };
  uDim: { value: number };
  uTime: { value: number };
  /** 1 : pièces en perspective derrière les vitres ; 0 : simple teinte. */
  uRooms: { value: number };
}

const NOISE = /* glsl */ `
  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  vec2 h22(vec2 p){ float n = h21(p); return vec2(n, h21(p + n + 17.3)); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
`;

/**
 * Plein soleil : en ville, le ciel est en partie caché et le soleil compte bien plus que lui. `sky` : part de lumière du ciel gardée.
 * À placer après le calcul des lumières.
 */
export const daylight = (sh: { fragmentShader: string }, sky: string): void => {
  sh.fragmentShader = sh.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>\n reflectedLight.indirectDiffuse *= ${sky}; reflectedLight.directDiffuse *= 1.42;`);
};

/** Façades : murs peints par la texture, et derrière chaque vitre une vraie pièce (murs, sol, plafond, mobilier) calculée en perspective. */
export function facadeMaterial(u: CityUniforms, aniso: number): THREE.MeshStandardMaterial {
  const tex = { value: facadeTextures(aniso) };
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  m.customProgramCacheKey = () => 'facade';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, { uFacade: tex });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aFac; attribute vec2 aCell; flat varying vec4 vFac; varying vec2 vCell; varying vec3 vWp; varying vec3 vWn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFac = aFac; vCell = aCell; vWp = (modelMatrix * vec4(position, 1.0)).xyz; vWn = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform highp sampler2DArray uFacade; uniform float uNight; uniform float uDim; uniform float uRooms;
        flat varying vec4 vFac; varying vec2 vCell; varying vec3 vWp; varying vec3 vWn;
        ${NOISE}
        float gWall; float gGloss; vec3 gRoom;
        /** Pièce vue à travers la vitre : on cherche le premier mur que rencontre le regard. */
        vec3 roomColor(vec2 cell, vec2 f, vec3 N, float layer, float far){
          vec2 r = h22(cell + vFac.y * 0.137);
          float r2 = h21(cell * 1.7 + vFac.y * 0.31);
          bool shop = layer > 9.5 && layer < 11.5;
          vec3 tint = mix(vec3(0.82, 0.74, 0.62), vec3(0.62, 0.70, 0.78), r.x);
          float lit = shop ? step(r2, 0.86) : step(r2, mix(0.12, 0.44, uNight));
          vec3 warm = mix(vec3(1.0, 0.78, 0.5), vec3(0.86, 0.94, 1.0), step(0.62, r.y));
          vec3 mean = tint * (0.06 * (1.0 - uNight) + lit * warm * 0.42 * uNight);
          // de loin, la teinte moyenne suffit : on s'épargne la perspective
          if (far > 0.99 || uRooms < 0.5) return mean;
          vec3 V = normalize(vWp - cameraPosition);
          vec3 T = vec3(N.z, 0.0, -N.x);
          vec3 d = vec3(dot(V, T), V.y, -dot(V, N));
          vec3 size = vec3(vFac.z, vFac.w, layer > 9.5 && layer < 11.5 ? 7.0 : 4.5);
          vec3 p = vec3(f * size.xy, 0.0);
          d += vec3(1e-4) * sign(d + 1e-6);
          vec3 t3 = (step(vec3(0.0), d) * size - p) / d;
          float t = min(min(t3.x, t3.y), t3.z);
          vec3 h = p + d * t;
          vec3 c;
          if (t == t3.y) c = d.y > 0.0 ? vec3(0.85) : tint * 0.42;             // plafond, sol
          else if (t == t3.z) {
            c = tint * 0.8;                                                     // mur du fond, tableau et meuble
            vec2 q = h.xy / size.xy;
            c = mix(c, vec3(r2, r.y * 0.7, 0.45), step(abs(q.x - 0.3 - 0.4 * r.x), 0.13) * step(abs(q.y - 0.6), 0.12) * 0.8);
            c = mix(c, tint * 0.3, step(q.y, 0.16 + 0.22 * r.y) * step(fract(q.x * 2.0 + r2), 0.72));
            if (shop) {
              // rayonnages garnis au fond de la boutique
              vec2 g = q * vec2(11.0, 5.0); vec2 id = floor(g); vec2 e = fract(g);
              float k = h21(id + cell * 3.1 + vFac.y);
              vec3 goods = 0.42 + 0.34 * cos(6.283 * (k + vec3(0.0, 0.18, 0.36)));
              c = mix(vec3(0.5, 0.44, 0.36), clamp(goods, 0.05, 1.0), step(0.1, e.x) * step(e.x, 0.86) * step(0.12, e.y) * step(e.y, 0.35 + 0.5 * fract(k * 7.0)) * step(q.y, 0.8));
            }
          } else c = tint * 0.62;
          float depth = h.z / size.z;
          // au plafond, une rampe de néons ou une suspension
          float lampe = (t == t3.y && d.y > 0.0) ? step(abs(fract(h.z * 0.5) - 0.5), 0.09) * step(abs(h.x / size.x - 0.5), 0.32) : 0.0;
          float jour = (1.0 - uNight) * (0.2 * exp(-2.6 * depth) + 0.018 + (shop ? 0.09 : 0.0));
          vec3 o = c * (vec3(jour) + lit * warm * mix(0.12, 0.95, uNight) * (1.05 - 0.45 * depth)) + lampe * lit * warm * mix(0.35, 2.4, uNight);
          // stores et rideaux
          float b = step(0.55, r.x) * (0.15 + 0.6 * r.y) * (shop ? 0.0 : 1.0);
          if (f.y > 1.0 - b) o = mix(vec3(0.62, 0.58, 0.5), vec3(0.75), r2) * (0.75 + 0.25 * step(0.5, fract(f.y * 26.0))) * (jour * 1.2 + 0.05 + lit * 0.42 * uNight);
          return mix(o, mean, far);
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `vec4 fac = texture(uFacade, vec3(vCell * 0.5, vFac.x));
        gWall = fac.a; gGloss = 0.0; gRoom = vec3(0.0);
        vec3 N0 = normalize(vWn);
        float up = step(0.35, abs(N0.y));
        vec3 mur = fac.rgb / max(fac.a, 0.05);
        // taches larges : deux murs voisins ne sont jamais exactement pareils
        mur *= 0.86 + 0.28 * vn(vWp.xz * 0.21 + vWp.y * 0.17);
        mur *= 0.8 + 0.2 * smoothstep(0.0, 1.6, vWp.y);
        if (gWall < 0.97 && up < 0.5) {
          vec2 cell = floor(vCell);
          float px = max(fwidth(vCell.x), fwidth(vCell.y));
          gRoom = roomColor(cell, vCell - cell, N0, vFac.x, smoothstep(0.25, 0.8, px)) * (1.0 - 0.75 * uDim);
          bool mirror = vFac.x < 1.5 || abs(vFac.x - 15.0) < 0.5;
          gGloss = mirror ? 0.62 : 0.12;
          if (mirror) gRoom *= 0.62;
        }
        vec3 vitre = vFac.x < 0.5 ? vec3(0.32, 0.44, 0.52) : vFac.x < 1.5 ? vec3(0.16, 0.18, 0.2) : vFac.x > 14.5 ? vec3(0.26, 0.38, 0.34) : vec3(0.08, 0.1, 0.11);
        diffuseColor.rgb *= mix(vitre, mur, gWall);`,
      )
      .replace('#include <color_fragment>', 'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vColor.rgb, gWall) * (1.0 - 0.62 * uDim);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.07, 0.9, gWall);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gGloss * (1.0 - gWall);')
      .replace(
        '#include <emissivemap_fragment>',
        `totalEmissiveRadiance += gRoom * (1.0 - gWall);
        // lueur des lampadaires sur le bas des façades
        totalEmissiveRadiance += uNight * (1.0 - uDim) * mur * vColor.rgb * vec3(1.0, 0.62, 0.3) * 0.16 * exp(-max(vWp.y, 0.0) / 5.5) * (1.0 - up) * gWall;`,
      );
    // au fond des rues, on voit moins de ciel qu'en haut des tours
    daylight(sh, 'mix(0.42, 0.62, smoothstep(0.0, 45.0, vWp.y))');
  };
  return m;
}

/**
 * Sols : une seule matière pour les rues, trottoirs, pelouses, plages et ponts. Le marquage est calculé, pas dessiné dans une image : il reste net
 * sous les roues comme à cent mètres.
 */
export function groundMaterial(u: CityUniforms, aniso: number, size: number): THREE.MeshStandardMaterial {
  const tex = { value: groundTextures(aniso, size) };
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  m.customProgramCacheKey = () => 'sol';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, { uSol: tex });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aRoad; attribute vec2 aSol; varying vec4 vRoad; flat varying vec2 vSol; varying vec3 vWp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = aRoad; vSol = aSol; vWp = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform highp sampler2DArray uSol; uniform float uNight; uniform float uDim; uniform float uTime;
        varying vec4 vRoad; flat varying vec2 vSol; varying vec3 vWp;
        ${NOISE}
        float gRough; float gHeight; float gPaint;
        /** Bande de largeur w centrée en c, lissée à un pixel près. */
        float ln(float x, float c, float w){ float a = max(fwidth(x), 1e-4); return clamp(0.5 - (abs(x - c) - w * 0.5) / a, 0.0, 1.0) * min(1.0, w / a); }
        float dash(float s, float period, float on){ return ln(mod(s + on * 0.5, period), on * 0.5, on); }
        float box(vec2 p, vec2 c, vec2 h){ return ln(p.x, c.x, 2.0 * h.x) * ln(p.y, c.y, 2.0 * h.y); }
        float arrow(vec2 p){ // flèche « tout droit », longue de 4 m
          float s = box(p, vec2(0.0, 1.3), vec2(0.08, 1.3));
          float w = clamp((4.0 - p.y) * 0.33, 0.0, 0.5) * step(2.6, p.y);
          return max(s, ln(p.x, 0.0, 2.0 * w) * step(2.6, p.y) * step(p.y, 4.0)); }
        /** Marquage : x = blanc, y = jaune. p.x en travers (m, + à droite), p.y le long. */
        vec2 paint(vec4 r){
          float x = r.x, s = r.y, L = r.z, k = r.w;
          float a = abs(x);
          float e = min(s, L - s);               // distance au carrefour
          float side = s < L * 0.5 ? -1.0 : 1.0; // sens d'arrivée : on roule à droite
          float open = step(6.4, e);
          vec2 o = vec2(0.0);
          if (k < 0.5) return o;
          if (k < 2.5) {
            bool av = k > 1.5;
            float w = vSol.y;
            // passage piéton en bandes, ligne d'arrêt du côté qui arrive
            o.x += step(1.0, e) * step(e, 4.4) * ln(mod(x + 0.45, 0.9), 0.45, 0.45) * step(a, w * 0.5 - 0.5) * ln(e, 2.7, 3.0);
            o.x += ln(e, 5.6, 0.45) * step(0.0, x * side) * step(a, w * 0.5 - 0.3);
            o.y += open * (ln(a, 0.16, 0.11));
            if (av) {
              o.x += open * ln(a, 3.9, 0.12) * dash(s, 12.0, 3.0);
              o.x += open * ln(a, 7.5, 0.1);
              vec2 q = vec2(a - 2.0, e - 9.0);
              o.x += step(0.0, x * side) * max(arrow(q), arrow(vec2(a - 5.7, e - 9.0)));
            }
            // places de stationnement
            float edge = w * 0.5 - 2.45;
            o.x += step(9.0, e) * step(edge, a) * ln(mod(s, 6.4), 3.2, 0.1) * step(a, w * 0.5 - 0.15) * 0.8;
          } else if (k < 3.5) {
            // chaussée du boulevard, à sens unique, 12 m
            o.x += step(1.0, e) * ln(mod(x + 0.45, 0.9), 0.45, 0.45) * ln(e, 2.7, 3.0) * step(a, 5.8);
            o.x += step(L * 0.5, s) * ln(e, 5.6, 0.45) * step(a, 5.8);
            o.y += open * ln(x, -5.75, 0.11);
            o.x += open * (ln(x, -2.2, 0.12) + ln(x, 1.3, 0.12)) * dash(s, 12.0, 3.0);
            o.x += open * ln(x, 3.5, 0.1);
            o.x += step(9.0, e) * step(3.5, x) * ln(mod(s, 6.4), 3.2, 0.1) * 0.8;
            o.x += step(L * 0.5, s) * (arrow(vec2(x + 4.0, e - 9.0)) + arrow(vec2(x + 0.45, e - 9.0)));
          } else if (k < 4.5) {
            // autoroute : deux chaussées de trois voies
            float q = a - 0.55;
            o.y += ln(q, 0.45, 0.14);
            o.x += ln(q, 11.3, 0.14);
            o.x += (ln(q, 4.05, 0.13) + ln(q, 7.65, 0.13)) * dash(s, 12.0, 4.0);
          } else if (k < 5.5) o.x += ln(a, 3.25, 0.13);
          else if (k < 6.5) { o.y += ln(a, 0.14, 0.1); o.x += ln(a, 4.75, 0.12); }
          else if (k < 7.5) {
            // parking : épis perpendiculaires de part et d'autre d'une allée
            o.x += ln(mod(x, 2.75), 1.375, 0.1) * step(3.2, abs(s)) * step(abs(s), 8.2);
          } else if (k < 8.5) o.x += 0.55 * max(ln(mod(x + 5.0, 10.0), 5.0, 0.07), ln(mod(s + 5.0, 10.0), 5.0, 0.07));
          return min(o, vec2(1.0));
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `float ly = vSol.x;
        float tile = ly < 0.5 ? 0.21 : ly < 1.5 ? 0.1667 : ly < 4.5 ? 0.16 : ly < 5.5 ? 0.42 : ly < 6.5 ? 0.125 : 0.42;
        vec2 uvw = (vRoad.w > 3.5 && vRoad.w < 6.5 ? vRoad.xy : ly > 6.5 ? vWp.zx : vWp.xz) * tile; // planches en travers de la jetée
        vec4 t1 = texture(uSol, vec3(uvw, ly));
        float macro = vn(vWp.xz * 0.043) * 0.6 + vn(vWp.xz * 0.31) * 0.4;
        if (ly < 4.5 && ly != 1.0) {
          vec4 t2 = texture(uSol, vec3(uvw.yx * 0.37 + 0.31, ly));
          t1 = mix(t1, t2, 0.42);
        }
        vec3 sol = t1.rgb * (0.82 + 0.36 * macro);
        if (vWp.z < -1236.0 && ly > 3.5 && ly < 4.5) {
          // maquis vu de loin : touffes sombres, d'autant plus serrées que la terre est verte (couleur du sommet)
          float vert = clamp((vColor.g - vColor.r) * 5.0 + 0.32, 0.0, 1.0);
          float t = vn(vWp.xz * 0.33) * 0.3 + vn(vWp.xz * 0.95 + 7.0) * 0.3 + vn(vWp.xz * 2.7) * 0.22 + vn(vWp.xz * 0.08) * 0.28;
          float touffe = smoothstep(0.7 - 0.36 * vert, 0.88 - 0.3 * vert, t);
          sol = mix(sol, vec3(0.075, 0.092, 0.04) * (0.6 + 0.9 * vn(vWp.xz * 5.3)), touffe * 0.78);
        }
        gHeight = t1.a; gRough = ly < 0.5 ? 0.86 : 0.95; gPaint = 0.0;
        if (ly < 0.5) {
          // reprises d'enrobé, plus sombres, et usure claire
          vec2 c = floor(vWp.xz / vec2(9.0, 5.0));
          float patchy = step(0.86, h21(c)) * step(0.12, fract(vWp.x / 9.0)) * step(0.12, fract(vWp.z / 5.0));
          sol *= 1.0 - 0.32 * patchy;
          if (vRoad.w > 0.5 && vRoad.w < 6.5) {
            float a = abs(vRoad.x);
            float lane = vRoad.w < 1.5 ? abs(a - 2.1) : vRoad.w < 2.5 ? min(abs(a - 2.0), abs(a - 5.7)) : vRoad.w < 3.5 ? min(abs(vRoad.x + 4.0), abs(vRoad.x + 0.45)) : vRoad.w < 4.5 ? min(min(abs(a - 2.8), abs(a - 6.4)), abs(a - 10.0)) : a;
            sol *= 1.0 - 0.13 * exp(-pow((lane - 0.78) / 0.24, 2.0)) - 0.17 * exp(-pow(lane / 0.3, 2.0)) * (0.5 + 0.5 * macro);
            // plaques d'égout
            vec2 g = vec2(vRoad.x - (vRoad.w < 1.5 ? 1.2 : -3.0), mod(vRoad.y, 41.0) - 20.0);
            float r = length(g);
            sol = mix(sol, vec3(0.16) * (0.8 + 0.5 * step(0.5, fract(atan(g.y, g.x) * 2.55))), step(r, 0.34) * step(0.3, r) + 0.75 * step(r, 0.3));
          }
        }
        vec2 pt = paint(vRoad);
        float worn = 0.55 + 0.45 * smoothstep(0.25, 0.6, vn(vWp.xz * 3.1) * 0.6 + t1.a * 0.5);
        gPaint = max(pt.x, pt.y) * worn;
        sol = mix(sol, pt.y > pt.x ? vec3(0.78, 0.52, 0.07) : vec3(0.72), gPaint * 0.92);
        // eau peu profonde et sable mouillé
        if (vSol.y < -0.5) { sol = mix(vec3(0.03, 0.08, 0.085), vec3(0.06, 0.13, 0.13), macro); gRough = 0.3; gHeight = vn(vWp.xz * 1.7 + uTime * 0.6); }
        diffuseColor.rgb *= sol * (1.0 - 0.7 * uDim);`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(gRough, 0.62, gPaint);')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // relief du revêtement, seulement là où on peut le voir
          float near = 1.0 - smoothstep(14.0, 34.0, length(vViewPosition));
          if (near > 0.0) {
            vec3 dx = dFdx(vViewPosition), dy = dFdy(vViewPosition);
            float hx = dFdx(gHeight), hy = dFdy(gHeight);
            vec3 r1 = cross(dy, normal), r2 = cross(normal, dx);
            float det = dot(dx, r1);
            vec3 g = sign(det) * (hx * r1 + hy * r2);
            normal = normalize(abs(det) * normal + g * 0.011 * near);
          }
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `{
          // nappes de lumière des lampadaires, exactement sous chacun d'eux (voir la pose du mobilier)
          float k = vRoad.w;
          float pool = 0.0;
          if (k > 0.5 && k < 3.5) {
            float P = vRoad.z / max(floor(vRoad.z / 31.0), 1.0);
            float hw = vSol.y * 0.5 - 1.4;
            float m = mod(vRoad.y, P);
            float a = min(abs(m - 0.25 * P), P - abs(m - 0.25 * P));
            float b = min(abs(m - 0.7 * P), P - abs(m - 0.7 * P));
            pool = exp(-(a * a + (vRoad.x - hw) * (vRoad.x - hw)) / 34.0);
            if (k < 2.5) pool += exp(-(b * b + (vRoad.x + hw) * (vRoad.x + hw)) / 34.0);
          } else if (k > 3.5 && k < 5.5) pool = 0.22;
          float town = step(vWp.z, -170.0) * step(-1240.0, vWp.z) * step(-575.0, vWp.x) * step(vWp.x, 1130.0) * step(-0.5, vWp.y);
          totalEmissiveRadiance += uNight * (1.0 - uDim) * town * diffuseColor.rgb * vec3(1.0, 0.67, 0.36) * (0.13 + 1.9 * pool);
        }`,
      );
    daylight(sh, '0.52');
  };
  return m;
}

export function signMaterial(aniso: number): THREE.MeshStandardMaterial {
  const t = signTexture(aniso);
  return new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.12, roughness: 0.55, side: THREE.DoubleSide });
}

/** Mer : houle en mouvement, transparente au bord. */
export function seaMaterial(u: CityUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0x0d3a4a, roughness: 0.12, metalness: 0.05, transparent: true, opacity: 0.94 });
  m.customProgramCacheKey = () => 'mer';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime; uniform float uDim; uniform float uNight; varying vec3 vWp;
        ${NOISE}
        float swell(vec2 p){
          float t = uTime;
          return 0.5 * sin(p.x * 0.11 + t * 0.9 + 1.7 * vn(p * 0.02)) + 0.3 * vn(p * 0.35 + vec2(t * 0.45, t * 0.2)) + 0.18 * vn(p * 1.1 - vec2(t * 0.7, -t * 0.5)) + 0.07 * vn(p * 3.2 + t); }`,
      )
      .replace(
        '#include <map_fragment>',
        `float shore = vWp.x + 575.0;                      // m depuis le haut de la plage (négatif au large)
        float lap = -63.5 + 2.6 * sin(uTime * 0.55 + vWp.z * 0.03) + 3.0 * vn(vec2(vWp.z * 0.06, uTime * 0.12));
        float sandy = step(vWp.z, -236.0);
        float foam = sandy * (smoothstep(5.0, 0.0, abs(shore - lap)) * (0.5 + 0.5 * vn(vWp.xz * 1.3 + uTime * 0.3))
          + smoothstep(2.2, 0.0, abs(shore - lap + 15.0 + 4.0 * vn(vWp.zz * 0.04))) * vn(vWp.xz * 0.9 + uTime * 0.2));
        diffuseColor.rgb = mix(mix(vec3(0.02, 0.10, 0.15), vec3(0.09, 0.33, 0.36), smoothstep(-190.0, -60.0, shore) * sandy), vec3(0.9), clamp(foam, 0.0, 1.0));
        diffuseColor.rgb *= 1.0 - 0.6 * uDim;
        // l'eau s'amincit jusqu'au sable
        diffuseColor.a = mix(0.97, clamp(foam, 0.0, 0.9), sandy * smoothstep(-100.0, -60.5, shore));`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float e = 0.25; float fade = 1.0 - smoothstep(120.0, 900.0, length(vViewPosition));
          float h0 = swell(vWp.xz), hx = swell(vWp.xz + vec2(e, 0.0)), hz = swell(vWp.xz + vec2(0.0, e));
          vec3 nw = normalize(vec3(-(hx - h0) / e * (0.12 + 0.5 * fade), 1.0, -(hz - h0) / e * (0.12 + 0.5 * fade)));
          normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
        }`,
      );
  };
  return m;
}
