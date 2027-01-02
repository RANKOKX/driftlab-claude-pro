import * as THREE from 'three';
import { WET, WET_READ } from '../render/wet';
import { INK, paintRelief, plainFragment, plainVertex } from '../town/plain';
import { TBN, reliefMaps, type Layer } from './reliefMaps';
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
  uniform sampler2D uNoise;
  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  vec2 h22(vec2 p){ float n = h21(p); return vec2(n, h21(p + n + 17.3)); }
  /** Bruit doux : le hasard est lu tout prêt dans une petite image, au lieu d'être recalculé quatre fois pour chaque pixel. */
  float vn(vec2 p){ vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return textureLod(uNoise, (i + f + 0.5) * 0.00390625, 0.0).r; }
`;
/** Hasard de 256 × 256 cases, commun à toutes les matières. */
const uNoise = { value: ((): THREE.Texture => {
  const d = new Uint8Array(256 * 256);
  for (let i = 0, k = 20011; i < d.length; i++) d[i] = (k = (k * 48271) % 2147483647) >>> 9;
  const t = new THREE.DataTexture(d, 256, 256, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
})() };

/**
 * Plein soleil : en ville, le ciel est en partie caché et le soleil compte bien plus que lui. `sky` : part de lumière du ciel gardée.
 * À placer après le calcul des lumières.
 */
export const daylight = (sh: { fragmentShader: string }, sky: string): void => {
  sh.fragmentShader = sh.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>\n reflectedLight.indirectDiffuse *= ${sky}; reflectedLight.directDiffuse *= 1.42;`);
};

/** Façades : murs peints par la texture, et derrière chaque vitre une vraie pièce (murs, sol, plafond, mobilier) calculée en perspective. */
const L = (depth: number, top: number, low: number): Layer => ({ depth, top, low });
/** Relief et poli des façades, dans l'ordre des dessins. */
const WALLS: Layer[] = [L(9, 0.32, 0.5), L(9, 0.35, 0.5), L(10, 0.8, 0.95), L(12, 0.72, 0.9), L(11, 0.78, 0.97), L(6, 0.88, 0.95), L(9, 0.75, 0.92), L(12, 0.8, 0.92), L(14, 0.42, 0.62), L(8, 0.82, 0.95), L(9, 0.7, 0.88), L(7, 0.3, 0.6), L(9, 0.5, 0.7), L(8, 0.8, 0.95), L(11, 0.62, 0.85), L(9, 0.32, 0.5), L(15, 0.7, 0.92), L(7, 0.9, 0.98), L(16, 0.4, 0.6)];
/** Sols : asphalte, trottoir, herbe, sable, terre, pavés, béton, bois. */
const SOILS: Layer[] = [L(2.1, 0.8, 0.96), L(2.6, 0.82, 0.95), L(7, 0.86, 1), L(4, 0.93, 1), L(6, 0.92, 1), L(9, 0.74, 0.96), L(3.4, 0.8, 0.94), L(7, 0.66, 0.92)];

/**
 * Qualité des textures. 0 simples : images réduites. 1 moyennes : images entières, donc nettes. Ces deux-là sont des images collées : relief, creux et
 * fenêtres y sont déjà peints (voir `town/plain.ts`), et une seule lecture suffit. 2 fines : vraie matière, deux lectures croisées, embrasures des
 * fenêtres. 3 très fines : relief gardé plus loin, grain du revêtement sous les roues.
 */
export type Fineness = 0 | 1 | 2 | 3;

/** Une famille de textures (dessins et reliefs) dont la définition change en cours de jeu, sans rien redessiner. */
export class Skin {
  readonly tex: { value: THREE.Texture };
  readonly nor: { value: THREE.Texture };
  private relief: THREE.WebGLArrayRenderTarget | null = null;
  private small: THREE.DataArrayTexture | null = null;
  private level: Fineness | -1 = -1;
  private size: number;
  private slim = false;
  /** Images où le relief est déjà peint. */
  private painted: THREE.WebGLArrayRenderTarget | null = null;
  material: THREE.MeshStandardMaterial | null = null;
  /** Comment peindre ces images : hauteur d'un point, puis sa couleur (GLSL, voir `paintRelief`). */
  brush: readonly [string, string] = ['return c.a;', 'o = vec4(sqrt(c.rgb * k), c.a);'];

  /** @param cut de combien de fois la définition est divisée par deux, pour chaque qualité. Rien n'est prêt avant le premier `set`. */
  constructor(private readonly r: THREE.WebGLRenderer, private readonly full: THREE.DataArrayTexture, private readonly layers: Layer[], private readonly tone: boolean, private readonly aniso: number, private readonly cut: readonly [number, number, number, number], private readonly thin = 0) {
    this.size = full.image.width;
    this.tex = { value: full };
    this.nor = { value: full };
  }

  /** @param slim images encore deux fois plus petites et moins de lectures (qualité minimale, mobile). */
  set(q: Fineness, slim = false): void {
    if (q === this.level && slim === this.slim) return;
    this.level = q;
    this.slim = slim;
    // rue vue de biais : ces lectures supplémentaires sont ce qui la garde nette au loin
    const [a, b] = [Math.min(this.aniso, slim ? 2 : [4, 6, 16, 16][q]), Math.min(this.aniso, [1, 4, 8, 16][q])];
    const size = this.full.image.width >> (this.cut[q] + (slim ? this.thin : 0));
    const resized = size !== this.size;
    if (resized) {
      this.size = size;
      this.small?.dispose();
      this.small = size < this.full.image.width ? shrink(this.full, size) : null;
      if (this.small) this.full.dispose(); // la carte graphique rend la place ; l'original reste en mémoire vive
      else this.full.needsUpdate = true;
    }
    const src = this.small ?? this.full;
    const plain = q < 2;
    if (plain) {
      if (resized || this.painted?.texture.anisotropy !== a) {
        this.painted?.dispose();
        this.painted = paintRelief(this.r, src, this.layers, ...this.brush, a);
        src.dispose(); // elle n'a servi que de modèle
      }
      this.relief?.dispose();
      this.relief = null;
      this.tex.value = this.nor.value = this.painted!.texture;
      return this.dress(0, true, q > 0);
    }
    const back = this.painted !== null;
    this.painted?.dispose();
    this.painted = null;
    if (src.anisotropy !== a || back) {
      src.anisotropy = a;
      src.needsUpdate = true;
    }
    this.tex.value = src;
    if (resized || this.relief?.texture.anisotropy !== b) {
      this.relief?.dispose();
      this.relief = reliefMaps(this.r, src, this.layers, this.tone, b);
      this.nor.value = this.relief.texture;
    }
    this.dress(q, false);
  }
  /** @param rich images collées, mais avec toutes les nuances de la campagne. */
  private dress(skin: number, plain: boolean, rich = false): void {
    const m = this.material;
    if (!m) return;
    const d: Record<string, unknown> = { ...m.defines, SKIN: skin };
    for (const [k, on] of [['PLAIN', plain], ['RICH', rich]] as const)
      if (on) d[k] = '';
      else delete d[k];
    m.defines = d as THREE.MeshStandardMaterial['defines'];
    m.needsUpdate = true;
  }
}

/** Même pile d'images, en plus petit (moyenne des pixels). */
function shrink(t: THREE.DataArrayTexture, size: number): THREE.DataArrayTexture {
  const { data, width: S, depth } = t.image as { data: Uint8Array; width: number; depth: number };
  const k = S / size;
  const out = new Uint8Array(size * size * 4 * depth);
  for (let l = 0, o = 0; l < depth; l++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        for (let c = 0; c < 4; c++, o++) {
          let sum = 0;
          for (let j = 0; j < k; j++) for (let i = 0, p = ((l * S + y * k + j) * S + x * k) * 4 + c; i < k; i++, p += 4) sum += data[p];
          out[o] = sum / (k * k);
        }
  const q = new THREE.DataArrayTexture(out, size, size, depth);
  for (const f of ['format', 'type', 'colorSpace', 'wrapS', 'wrapT', 'minFilter', 'magFilter', 'generateMipmaps', 'anisotropy'] as const) (q[f] as unknown) = t[f];
  q.needsUpdate = true;
  return q;
}

/**
 * Façades en images : le mur est éclairé par son relief, et derrière chaque vitre une pièce est peinte une fois pour toutes, avec ses stores, ses rideaux ou
 * ses rayonnages. Le linteau et le montant font leur ombre sur la vitre, qui paraît ainsi en retrait.
 */
const WALL_BRUSH = [
  'return c.a < 0.5 ? 0.12 : 0.3 + 0.7 * sqrt( clamp( dot( c.rgb, vec3( 0.333 ) ), 0.0, 1.0 ) );',
  /* glsl */ `
  vec2 uv = ( vec2( q ) + 0.5 ) / float( uN ) * 2.0, cell = floor( uv ), f = uv - cell;
  float L = uLayer, r = h21( cell + L * 3.7 ), s = h21( cell * 1.7 + L * 1.3 );
  bool mirror = L < 1.5 || abs( L - 15.0 ) < 0.5, shop = L > 9.5 && L < 11.5;
  vec3 v = L < 0.5 ? vec3( 0.14, 0.19, 0.225 ) : L < 1.5 ? vec3( 0.07, 0.08, 0.088 ) : mirror ? vec3( 0.115, 0.165, 0.15 ) : vec3( 0.075, 0.088, 0.096 ) * ( 1.25 - 0.55 * f.y );
  if ( shop ) {
    // vitrine : rayonnages garnis, plus clairs vers le bas
    vec2 g = f * vec2( 9.0, 5.0 ), id = floor( g ), e = fract( g ); float h = h21( id + cell * 3.1 + L );
    vec3 goods = 0.3 + 0.24 * cos( 6.283 * ( h + vec3( 0.0, 0.18, 0.36 ) ) );
    v = mix( vec3( 0.2, 0.17, 0.13 ), goods, step( 0.1, e.x ) * step( e.x, 0.86 ) * step( 0.12, e.y ) * step( e.y, 0.4 + 0.45 * fract( h * 7.0 ) ) * step( f.y, 0.78 ) ) * ( 1.1 - 0.5 * f.y );
  } else if ( ! mirror ) {
    if ( r > 0.5 ) { if ( f.y > 0.82 - 0.5 * s ) v = mix( vec3( 0.34, 0.32, 0.28 ), vec3( 0.44 ), s ) * ( 0.8 + 0.2 * step( 0.5, fract( f.y * 24.0 ) ) ); }
    else if ( r < 0.24 && abs( f.x - 0.5 ) > 0.17 ) v = mix( vec3( 0.36, 0.3, 0.25 ), vec3( 0.3, 0.33, 0.36 ), s ) * ( 0.78 + 0.22 * sin( f.x * 95.0 ) );
  }
  float up = dot4( q + ivec2( 0, uN / 36 ) ).a, side = dot4( q - ivec2( uN / 52, 0 ) ).a;
  v *= ( 1.0 - 0.5 * up ) * ( 1.0 - 0.32 * side );
  o = vec4( sqrt( mix( v, c.rgb / max( c.a, 0.05 ) * k, c.a ) ), c.a );`,
] as const;
const WALL_VERTEX = [
  'attribute vec4 aFac; attribute vec2 aCell; attribute float aLow; flat varying vec4 vFac; varying vec2 vCell; varying float vUp; varying float vSky; varying vec3 vGlass;',
  /* glsl */ `
  vFac = aFac; vCell = aCell; vUp = position.y - aLow;
  vSky = mix( 0.56, 0.8, smoothstep( 0.0, 45.0, vUp ) ); vGlass = vec3( 0.0 );
  #ifdef USE_ENVMAP
  {
    // ce que renvoient les vitres, calculé aux coins du mur : peu en face, davantage en vue rasante
    vec3 n = normalize( normal ), d = normalize( ( modelMatrix * vec4( position, 1.0 ) ).xyz - cameraPosition ); float g = 1.0 - clamp( - dot( d, n ), 0.0, 1.0 ); g *= g;
    vGlass = textureLod( envMap, envMapRotation * reflect( d, n ), 2.0 ).rgb * envMapIntensity * ( ( aFac.x < 1.5 || abs( aFac.x - 15.0 ) < 0.5 ? 0.3 : 0.055 ) + 0.55 * g * g );
  }
  #endif`,
] as const;
const WALL_PLAIN = [
  /* glsl */ `
  uniform highp sampler2DArray uFacade; uniform float uNight; uniform float uDim;
  flat varying vec4 vFac; varying vec2 vCell; varying float vUp; varying float vSky; varying vec3 vGlass;
  ${INK}
  float h21( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }`,
  /* glsl */ `
  vec4 fac = inkOf( texture( uFacade, vec3( vCell * 0.5, vFac.x ) ) );
  // deux immeubles voisins n'ont jamais tout à fait la même teinte, et le bas des murs est plus sale
  vec3 mur = vColor.rgb * ( 0.92 + 0.14 * fract( vFac.y * 0.618 ) ) * ( 0.8 + 0.2 * smoothstep( 0.0, 1.6, vUp ) );
  ink = diffuse * fac.rgb * mix( vec3( 1.0 ), mur, fac.a ); open = vSky;
  if ( fac.a < 0.97 ) {
    vec2 cell = floor( vCell ); float r = h21( cell + vFac.y * 0.137 ), on = h21( cell * 1.7 + vFac.y * 0.31 ); bool shop = vFac.x > 9.5 && vFac.x < 11.5;
    vec3 tint = mix( vec3( 0.82, 0.74, 0.62 ), vec3( 0.62, 0.7, 0.78 ), r ), warm = fract( r * 7.0 ) > 0.62 ? vec3( 0.86, 0.94, 1.0 ) : vec3( 1.0, 0.78, 0.5 );
    shine = tint * ( 0.045 * ( 1.0 - uNight ) + step( on, shop ? 0.86 : 0.44 ) * uNight * 0.42 * warm * ( 0.6 + 2.2 * fac.g ) ) * ( 1.0 - 0.75 * uDim ) + vGlass;
    shine *= 1.0 - fac.a;
  }
  if ( uNight > 0.0 ) shine += uNight * fac.rgb * mur * vec3( 1.0, 0.62, 0.3 ) * ( 0.16 * exp( - max( vUp, 0.0 ) / 5.5 ) * fac.a );
  float dim = 1.0 - 0.62 * uDim; ink *= dim; shine *= dim;`,
] as const;

export function facadeMaterial(u: CityUniforms, aniso: number, r: THREE.WebGLRenderer): { material: THREE.MeshStandardMaterial; skin: Skin } {
  const skin = new Skin(r, facadeTextures(aniso), WALLS, true, aniso, [1, 0, 0, 0]);
  skin.brush = WALL_BRUSH;
  const { tex, nor } = skin;
  const m = (skin.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }));
  m.defines = { ...m.defines, SKIN: 2 };
  m.customProgramCacheKey = () => 'facade';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, { uFacade: tex, uFacadeN: nor, uNoise });
    if (m.defines?.PLAIN !== undefined) {
      sh.vertexShader = plainVertex(WALL_VERTEX[0], WALL_VERTEX[1]);
      sh.fragmentShader = plainFragment(WALL_PLAIN[0], WALL_PLAIN[1]);
      return;
    }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aFac; attribute vec2 aCell; attribute float aLow; flat varying vec4 vFac; varying vec2 vCell; varying vec3 vWp; varying vec3 vWn; varying float vUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFac = aFac; vCell = aCell; vWp = (modelMatrix * vec4(position, 1.0)).xyz; vWn = normal; vUp = position.y - aLow;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform highp sampler2DArray uFacade; uniform highp sampler2DArray uFacadeN; uniform float uNight; uniform float uDim; uniform float uRooms;
        flat varying vec4 vFac; varying vec2 vCell; varying vec3 vWp; varying vec3 vWn;
        varying float vUp; // hauteur au-dessus du trottoir
        ${NOISE}
        float gWall; float gGloss; vec3 gRoom; vec4 gNor; vec2 gCell; float gSill;
        ${TBN}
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
        `vec3 N0 = normalize(vWn);
        float up = step(0.35, abs(N0.y));
        // la vitre est vingt centimètres derrière le mur : le regard entre de biais dans l'embrasure et peut buter sur son côté
        gCell = vCell; gSill = 0.0; vec4 fac = texture(uFacade, vec3(vCell * 0.5, vFac.x));
        // pentes à l'écran, relevées ici une fois pour toutes : aucun « si » plus bas n'en a besoin, il reste donc un vrai « si »
        vec2 fx = dFdx(vCell) * 0.5, fy = dFdy(vCell) * 0.5; vec2 fw = 2.0 * (abs(fx) + abs(fy)); float fpx = max(length(fx), length(fy)) * 512.0;
        #if SKIN > 1
        if (fac.a < 0.5 && up < 0.5 && fpx < 5.0) {
          vec3 Vw = normalize(vWp - cameraPosition), Tw = vec3(N0.z, 0.0, -N0.x); float vn_ = max(-dot(Vw, N0), 0.12);
          vec2 st = vec2(dot(Vw, Tw), Vw.y) / vn_ * (vFac.x < 1.5 || abs(vFac.x - 15.0) < 0.5 ? 0.05 : 0.2) / vec2(vFac.z, vFac.w); st = clamp(st, vec2(-0.22), vec2(0.22)) * (1.0 - smoothstep(2.0, 5.0, fpx));
          for (int i = 1; i <= 4; i++) { vec4 c = textureGrad(uFacade, vec3((vCell + st * float(i) * 0.25) * 0.5, vFac.x), fx, fy); if (c.a > 0.5) { fac = c; gSill = 1.0 - 0.13 * float(i); break; } }
          if (gSill == 0.0) { gCell = vCell + st; fac = textureGrad(uFacade, vec3(gCell * 0.5, vFac.x), fx, fy); }
        }
        #endif
        #if SKIN > 1
        gNor = textureGrad(uFacadeN, vec3(gCell * 0.5, vFac.x), fx, fy);
        #elif SKIN > 0
        gNor = texture(uFacadeN, vec3(vCell * 0.5, vFac.x));
        #else
        gNor = vec4(0.5, 0.5, 0.86, 1.0);
        #endif
        gWall = fac.a; gGloss = 0.0; gRoom = vec3(0.0);
        vec3 mur = fac.rgb / max(fac.a, 0.05);
        // taches larges : deux murs voisins ne sont jamais exactement pareils
        mur *= 0.86 + 0.28 * vn(vWp.xz * 0.21 + vWp.y * 0.17);
        mur *= 0.8 + 0.2 * smoothstep(0.0, 1.6, vUp);
        if (gSill > 0.0) mur *= 0.42 + 0.3 * gSill; // côté de l'embrasure, moins éclairé
        if (gWall < 0.97 && up < 0.5) {
          vec2 cell = floor(gCell);
          gRoom = roomColor(cell, gCell - cell, N0, vFac.x, smoothstep(SKIN > 1 ? 0.25 : 0.1, SKIN > 1 ? 0.8 : 0.3, max(fw.x, fw.y))) * (1.0 - 0.75 * uDim);
          bool mirror = vFac.x < 1.5 || abs(vFac.x - 15.0) < 0.5;
          gGloss = mirror ? 0.62 : 0.12;
          if (mirror) gRoom *= 0.62;
        }
        vec3 vitre = vFac.x < 0.5 ? vec3(0.32, 0.44, 0.52) : vFac.x < 1.5 ? vec3(0.16, 0.18, 0.2) : vFac.x > 14.5 ? vec3(0.26, 0.38, 0.34) : vec3(0.08, 0.1, 0.11);
        diffuseColor.rgb *= mix(vitre, mur, gWall);`,
      )
      .replace('#include <color_fragment>', 'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vColor.rgb, gWall) * (1.0 - 0.62 * uDim);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.05, gNor.b, gWall);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #if SKIN > 0
        { float near = (1.0 - smoothstep(SKIN > 1 ? 60.0 : 40.0, SKIN > 2 ? 320.0 : SKIN > 1 ? 190.0 : 110.0, length(vViewPosition))) * step(0.5, gWall); vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          if (near > 0.0) normal = bumpedIn(normal, px, py, fx, fy, (gNor.xy * 2.0 - 1.0) * near * (1.0 - 0.8 * step(0.01, gSill))); }
        #endif`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gGloss * (1.0 - gWall);')
      .replace(
        '#include <emissivemap_fragment>',
        `totalEmissiveRadiance += gRoom * (1.0 - gWall);
        // lueur des lampadaires sur le bas des façades
        if (uNight > 0.0) totalEmissiveRadiance += uNight * (1.0 - uDim) * mur * vColor.rgb * vec3(1.0, 0.62, 0.3) * 0.16 * exp(-max(vUp, 0.0) / 5.5) * (1.0 - up) * gWall;`,
      );
    // au fond des rues, on voit moins de ciel qu'en haut des tours
    daylight(sh, 'mix(0.56, 0.8, smoothstep(0.0, 45.0, vUp))');
  };
  return { material: m, skin };
}

/** Sols : déclarations et marquage. Partagé par les deux façons de les dessiner (voir `plain.ts`). */
const SOIL = /* glsl */ `
  uniform highp sampler2DArray uSol; uniform highp sampler2DArray uSolN; uniform float uNight; uniform float uDim; uniform float uTime;
  varying vec4 vRoad; flat varying vec2 vSol; varying vec3 vWp; varying float vNy;
  ${NOISE}
  ${WET_READ}
  float gRough; float gHeight; float gPaint; vec4 gNor; vec2 gUv, gUx, gUy; float gBump;
  #ifdef PLAIN
    ${INK}
    #define INKED(x) inkOf(x)
  #else
    #define INKED(x) x
  #endif
  ${TBN}
  /** Bande de largeur w centrée en c, lissée à un pixel près. a : taille d'un pixel dans cette direction (m). */
  float ln(float x, float c, float w, float a){ return clamp(0.5 - (abs(x - c) - w * 0.5) / a, 0.0, 1.0) * min(1.0, w / a); }
  /** Même bande répétée à chaque période ; de loin elle se fond en sa teinte moyenne. */
  float rep(float x, float period, float c, float w, float a){ float d = abs(mod(x - c + period * 0.5, period) - period * 0.5); return mix(clamp(0.5 - (d - w * 0.5) / a, 0.0, 1.0) * min(1.0, w / a), w / period, smoothstep(0.4 * period, period, a)); }
  float arrow(vec2 p, vec2 d){ // flèche « tout droit », longue de 4 m
    float s = ln(p.x, 0.0, 0.16, d.x) * ln(p.y, 1.3, 2.6, d.y);
    float w = clamp((4.0 - p.y) * 0.33, 0.0, 0.5) * step(2.6, p.y);
    return max(s, ln(p.x, 0.0, 2.0 * w, d.x) * step(2.6, p.y) * step(p.y, 4.0)); }
  /** Marquage : x = blanc, y = jaune. r.x en travers (m, + à droite), r.y le long ; d : taille d'un pixel dans ces deux directions. */
  vec2 paint(vec4 r, vec2 d){
    float x = r.x, s = r.y, L = r.z, k = r.w, X = d.x, S = d.y;
    vec2 o = vec2(0.0);
    if (k < 0.5) return o;
    float a = abs(x);
    float e = min(s, L - s);               // distance au carrefour
    float side = s < L * 0.5 ? -1.0 : 1.0; // sens d'arrivée : on roule à droite
    float open = step(6.4, e);
    if (k < 2.5) {
      float w = vSol.y;
      // passage piéton en bandes, ligne d'arrêt du côté qui arrive
      o.x += step(1.0, e) * step(e, 4.4) * rep(x + 0.45, 0.9, 0.45, 0.45, X) * step(a, w * 0.5 - 0.5) * ln(e, 2.7, 3.0, S);
      o.x += ln(e, 5.6, 0.45, S) * step(0.0, x * side) * step(a, w * 0.5 - 0.3);
      o.y += open * (ln(a, 0.16, 0.11, X));
      if (k > 1.5) {
        o.x += open * ln(a, 3.9, 0.12, X) * rep(s, 12.0, 0.0, 3.0, S);
        o.x += open * ln(a, 7.5, 0.1, X);
        o.x += step(0.0, x * side) * max(arrow(vec2(a - 2.0, e - 9.0), d), arrow(vec2(a - 5.7, e - 9.0), d));
      }
      // places de stationnement
      float edge = w * 0.5 - 2.45;
      o.x += step(9.0, e) * step(edge, a) * rep(s, 6.4, 3.2, 0.1, S) * step(a, w * 0.5 - 0.15) * 0.8;
    } else if (k < 3.5) {
      // chaussée du boulevard, à sens unique, 12 m
      o.x += step(1.0, e) * rep(x + 0.45, 0.9, 0.45, 0.45, X) * ln(e, 2.7, 3.0, S) * step(a, 5.8);
      o.x += step(L * 0.5, s) * ln(e, 5.6, 0.45, S) * step(a, 5.8);
      o.y += open * ln(x, -5.75, 0.11, X);
      o.x += open * (ln(x, -2.2, 0.12, X) + ln(x, 1.3, 0.12, X)) * rep(s, 12.0, 0.0, 3.0, S);
      o.x += open * ln(x, 3.5, 0.1, X);
      o.x += step(9.0, e) * step(3.5, x) * rep(s, 6.4, 3.2, 0.1, S) * 0.8;
      o.x += step(L * 0.5, s) * (arrow(vec2(x + 4.0, e - 9.0), d) + arrow(vec2(x + 0.45, e - 9.0), d));
    } else if (k < 4.5) {
      // autoroute : deux chaussées de trois voies
      float q = a - 0.55;
      o.y += ln(q, 0.45, 0.14, X);
      o.x += ln(q, 11.3, 0.14, X);
      o.x += (ln(q, 4.05, 0.13, X) + ln(q, 7.65, 0.13, X)) * rep(s, 12.0, 0.0, 4.0, S);
    } else if (k < 5.5) o.x += ln(a, 3.25, 0.13, X);
    else if (k < 6.5) { o.y += ln(a, 0.14, 0.1, X); o.x += ln(a, 4.75, 0.12, X); }
    else if (k < 7.5) {
      // parking : épis perpendiculaires de part et d'autre d'une allée
      o.x += rep(x, 2.75, 1.375, 0.1, X) * step(3.2, abs(s)) * step(abs(s), 8.2);
    } else if (k < 8.5) o.x += 0.55 * max(rep(x + 5.0, 10.0, 5.0, 0.07, X), rep(s + 5.0, 10.0, 5.0, 0.07, S));
    else if (k < 9.5) {
      // route de campagne : rives blanches ; axe jaune, double et continu dans les virages (L = 1)
      float w = vSol.y * 0.5;
      o.x += ln(a, w - 0.32, 0.12, X);
      if (w > 4.0) o.y += L > 0.5 ? ln(a, 0.13, 0.1, X) : ln(x, 0.0, 0.12, X) * rep(s, 12.0, 0.0, 4.0, S);
    } else if (k < 10.5) {
      // voie rapide : deux fois deux voies
      o.y += ln(a, 0.3, 0.12, X);
      o.x += ln(a, 4.15, 0.13, X) * rep(s, 12.0, 0.0, 3.5, S) + ln(a, 7.85, 0.15, X);
    } else if (k < 11.5) o.x += ln(a, vSol.y * 0.5 - 0.14, 0.18, X);
    else if (k < 12.5) {
      // piste d'envol : axe, bords, peignes des seuils, plots de toucher
      o.x += ln(x, 0.0, 0.9, X) * rep(s, 50.0, 0.0, 30.0, S) * step(70.0, e) + ln(a, 17.6, 0.5, X);
      o.x += rep(a, 3.4, 1.7, 1.8, X) * step(a, 15.5) * step(0.6, a) * ln(e, 24.0, 30.0, S) + ln(a, 6.5, 3.2, X) * ln(e, 190.0, 40.0, S);
    } else if (k < 13.5) {
      // rue de banlieue
      o.y += open * ln(x, 0.0, 0.1, X) * rep(s, 9.0, 0.0, 3.0, S);
      o.x += ln(e, 1.6, 0.35, S) * step(0.0, x * side) * step(a, vSol.y * 0.5 - 0.4);
    }
    return min(o, vec2(1.0));
  }`;
/** Sols : couleur d'un point (`sol`), rugosité, marquage, eau. */
const SOIL_COLOR = /* glsl */ `
  float ly = vSol.x;
  float tile = ly < 0.5 ? 0.21 : ly < 1.5 ? 0.1667 : ly < 4.5 ? 0.16 : ly < 5.5 ? 0.42 : ly < 6.5 ? 0.125 : 0.42;
  vec2 uvw = (vRoad.w > 3.5 && vRoad.w < 6.5 ? vRoad.xy : ly > 6.5 ? vWp.zx : vWp.xz) * tile; // planches en travers de la jetée
  vec4 t1 = INKED(texture(uSol, vec3(uvw, ly))); gUv = uvw;
  // pentes à l'écran, relevées une fois : les « si » qui suivent n'en relèvent plus, la carte graphique saute donc vraiment ce qui ne sert pas
  gUx = dFdx(uvw); gUy = dFdy(uvw); vec2 dRoad = max(fwidth(vRoad.xy), vec2(1e-4)); float dField = max(fwidth(dot(vWp.xz, vec2(0.9578, 0.2873))), 1e-4);
  #if SKIN > 0
  gNor = texture(uSolN, vec3(uvw, ly)); gBump = 1.0;
  #else
  gNor = vec4(0.5, 0.5, 0.9, 1.0); gBump = 0.0;
  #endif
  #if SKIN > 0 || defined(RICH)
  float macro = vn(vWp.xz * 0.043) * 0.6 + vn(vWp.xz * 0.31) * 0.4;
  #else
  float macro = vn(vWp.xz * 0.12);
  #endif
  #if SKIN > 1
  if (ly < 4.5 && ly != 1.0) {
    vec4 t2 = textureGrad(uSol, vec3(uvw.yx * 0.37 + 0.31, ly), gUx.yx * 0.37, gUy.yx * 0.37);
    t1 = mix(t1, t2, 0.42);
    vec4 n2 = textureGrad(uSolN, vec3(uvw.yx * 0.37 + 0.31, ly), gUx.yx * 0.37, gUy.yx * 0.37); gNor = vec4(0.5 + (gNor.xy - 0.5) * 0.8 + (n2.yx - 0.5) * 0.5, mix(gNor.ba, n2.ba, 0.42));
  }
  #endif
  #if SKIN > 2
  {
    // tout près, le grain du revêtement : la même image, quatre fois plus serrée, creuse le détail que la grande n'a plus
    float close = 1.0 - smoothstep(5.0, 16.0, length(vViewPosition));
    if (close > 0.0 && ly < 6.5) { vec4 g = textureGrad(uSol, vec3(uvw * 4.3 + 0.17, ly), gUx * 4.3, gUy * 4.3); vec4 gn = textureGrad(uSolN, vec3(uvw * 4.3 + 0.17, ly), gUx * 4.3, gUy * 4.3);
      float m0 = dot(textureLod(uSol, vec3(uvw, ly), 7.0).rgb, vec3(0.3333)); t1.rgb *= mix(1.0, clamp(dot(g.rgb, vec3(0.3333)) / max(m0, 0.01), 0.55, 1.6), 0.5 * close); gNor.xy = clamp(gNor.xy + (gn.xy - 0.5) * 0.7 * close, 0.0, 1.0); }
  }
  #endif
  vec3 sol = t1.rgb * (0.82 + 0.36 * macro);
  if (vRoad.w < -0.5) {
    // campagne : terre nue et herbe se mêlent d'après le sommet (x : herbe, y : maquis, z : sillons)
    #if SKIN > 0 || defined(RICH)
    float n1 = vn(vWp.xz * 0.33), n2 = vn(vWp.xz * 0.95 + 7.0), n3 = vn(vWp.xz * 2.7);
    #else
    float n1 = vn(vWp.xz * 0.33), n2 = macro, n3 = 0.5;
    #endif
    float herbe = smoothstep(0.34, 0.66, vRoad.x + (n1 - 0.5) * 0.55 + (n2 - 0.5) * 0.4 + (n3 - 0.5) * 0.22);
    if (herbe > 0.0 && ly > 3.5) {
      vec4 h1 = INKED(textureGrad(uSol, vec3(uvw, 2.0), gUx, gUy));
      #if SKIN > 1
      vec4 hn = textureGrad(uSolN, vec3(uvw, 2.0), gUx, gUy);
      sol = mix(sol, mix(h1.rgb, textureGrad(uSol, vec3(uvw.yx * 0.37 + 0.31, 2.0), gUx.yx * 0.37, gUy.yx * 0.37).rgb, 0.42) * (0.82 + 0.36 * macro), herbe);
      gNor = mix(gNor, hn, herbe);
      #else
      sol = mix(sol, h1.rgb * (0.82 + 0.36 * macro), herbe);
      #endif
    }
    // maquis vu de loin : touffes sombres, d'autant plus serrées que la pente est verte
    float t = n1 * 0.3 + n2 * 0.3 + n3 * 0.22 + vn(vWp.xz * 0.08) * 0.28;
    float touffe = smoothstep(0.7 - 0.36 * vRoad.y, 0.88 - 0.3 * vRoad.y, t) * smoothstep(0.02, 0.2, vRoad.y);
    #if SKIN > 0 || defined(RICH)
    sol = mix(sol, vec3(0.075, 0.092, 0.04) * (0.6 + 0.9 * vn(vWp.xz * 5.3)), touffe * 0.78);
    #else
    sol = mix(sol, vec3(0.079, 0.097, 0.042), touffe * 0.78);
    #endif
    // sillons des champs
    if (vRoad.z > 0.02) sol *= 1.0 + vRoad.z * (0.16 - 0.52 * rep(dot(vWp.xz, vec2(0.9578, 0.2873)) + 0.3 * n1, 1.7, 0.0, 0.62, dField));
  }
  gHeight = t1.a; gRough = gNor.b; gPaint = 0.0; sol *= mix(1.0, gNor.a, ly < 0.5 ? 0.25 : 0.55);
  if (ly < 0.5) {
    // reprises d'enrobé, plus sombres, et usure claire
    #if SKIN > 0 || defined(RICH)
    vec2 c = floor(vWp.xz / vec2(9.0, 5.0));
    float patchy = step(0.86, h21(c)) * step(0.12, fract(vWp.x / 9.0)) * step(0.12, fract(vWp.z / 5.0));
    sol *= 1.0 - 0.32 * patchy;
    #endif
    if ((vRoad.w > 0.5 && vRoad.w < 6.5) || (vRoad.w > 8.5 && vRoad.w < 10.5) || vRoad.w > 12.5) {
      float a = abs(vRoad.x);
      float lane = vRoad.w < 1.5 ? abs(a - 2.1) : vRoad.w < 2.5 ? min(abs(a - 2.0), abs(a - 5.7)) : vRoad.w < 3.5 ? min(abs(vRoad.x + 4.0), abs(vRoad.x + 0.45)) : vRoad.w < 4.5 ? min(min(abs(a - 2.8), abs(a - 6.4)), abs(a - 10.0)) : vRoad.w < 6.5 ? a : vRoad.w < 9.5 ? abs(a - vSol.y * 0.24) : vRoad.w < 10.5 ? min(abs(a - 2.2), abs(a - 6.0)) : abs(a - 1.75);
      vec2 track = vec2(lane - 0.78, lane) / vec2(0.24, 0.3); track = exp(-track * track);
      sol *= 1.0 - 0.13 * track.x - 0.17 * track.y * (0.5 + 0.5 * macro);
      // plaques d'égout (en ville)
      if (vRoad.w < 3.5 || vRoad.w > 12.5) {
      vec2 g = vec2(vRoad.x - (vRoad.w < 1.5 ? 1.2 : -3.0), mod(vRoad.y, 41.0) - 20.0);
      float r = length(g);
      sol = mix(sol, vec3(0.16) * (0.8 + 0.5 * step(0.5, fract(atan(g.y, g.x) * 2.55))), step(r, 0.34) * step(0.3, r) + 0.75 * step(r, 0.3));
      }
    }
  }
  vec2 pt = paint(vRoad, dRoad); gPaint = max(pt.x, pt.y);
  if (gPaint > 0.0) {
    gPaint *= 0.55 + 0.45 * smoothstep(0.25, 0.6, vn(vWp.xz * 3.1) * 0.6 + t1.a * 0.5); // usure
    sol = mix(sol, pt.y > pt.x ? vec3(0.78, 0.52, 0.07) : vec3(0.72), gPaint * 0.92);
  }
  // eau peu profonde et sable mouillé
  if (vSol.y < -0.5) { sol = mix(vec3(0.03, 0.08, 0.085), vec3(0.06, 0.13, 0.13), macro); gRough = 0.12; gBump = 0.0; }
  gRough = mix(gRough, 0.62, gPaint);
  if (vSol.y > -0.5) wetLook(vWp, vNy, ly < 1.5 || ly > 4.5 ? 1.0 : 0.0, sol, gRough);
  diffuseColor.rgb *= sol * (1.0 - 0.7 * uDim);`;
/** Sols, la nuit : nappes de lumière sous les lampadaires. */
const SOIL_NIGHT = /* glsl */ `
  if (uNight > 0.0 && vRoad.w > -0.5) {
    // nappes de lumière des lampadaires, exactement sous chacun d'eux (voir la pose du mobilier)
    float k = vRoad.w;
    float pool = 0.0;
    if ((k > 0.5 && k < 3.5) || k > 12.5) {
      float P = vRoad.z / max(floor(vRoad.z / 31.0), 1.0);
      float hw = vSol.y * 0.5 - 1.4;
      float m = mod(vRoad.y, P);
      float a = min(abs(m - 0.25 * P), P - abs(m - 0.25 * P));
      float b = min(abs(m - 0.7 * P), P - abs(m - 0.7 * P));
      pool = exp(-(a * a + (vRoad.x - hw) * (vRoad.x - hw)) / 34.0);
      if (k < 2.5 || k > 12.5) pool += exp(-(b * b + (vRoad.x + hw) * (vRoad.x + hw)) / 34.0);
    } else if (k > 3.5 && k < 5.5) pool = 0.22;
    float town = step(-575.0, vWp.x) * step(-0.5, vWp.y) * max(step(vWp.z, -170.0) * step(-1240.0, vWp.z) * step(vWp.x, 2340.0), step(200.0, vWp.z) * step(vWp.z, 930.0) * step(-290.0, vWp.x) * step(vWp.x, 1200.0));
    totalEmissiveRadiance += uNight * (1.0 - uDim) * town * diffuseColor.rgb * vec3(1.0, 0.67, 0.36) * (0.13 + 1.9 * pool);
  }`;

const SOIL_VERTEX = [
  'attribute vec4 aRoad; attribute vec2 aSol; varying vec4 vRoad; flat varying vec2 vSol; varying vec3 vWp; varying float vNy;',
  'vRoad = aRoad; vSol = aSol; vNy = normal.y; vWp = ( modelMatrix * vec4( position, 1.0 ) ).xyz;',
] as const;
/** Sols en images : même couleur, même marquage, même eau ; seul l'éclairage est simple. */
const SOIL_PLAIN = [
  /* glsl */ `
  ${SOIL}
  #ifdef USE_ENVMAP
    uniform samplerCube envMap; uniform mat3 envMapRotation; uniform float envMapIntensity;
  #endif`,
  /* glsl */ `
  vec4 diffuseColor = vec4( diffuse, 1.0 ); vec3 totalEmissiveRadiance = vec3( 0.0 );
  ${SOIL_COLOR}
  diffuseColor.rgb *= vColor.rgb; ink = diffuseColor.rgb; open = 0.78;
  ${SOIL_NIGHT}
  shine = totalEmissiveRadiance;
  #ifdef USE_ENVMAP
  if ( gWet > 0.0 && gHard > 0.5 ) {
    // route mouillée : le ciel s'y reflète, net dans les flaques
    vec3 n = normalize( inverseTransformDirection( normalize( vN ), viewMatrix ) ), d = normalize( vWp - cameraPosition ); float f = 1.0 + min( dot( n, d ), 0.0 ), s = 1.0 - gRough; f *= f;
    shine += textureLod( envMap, envMapRotation * reflect( d, n ), 5.0 * gRough * ( 2.0 - gRough ) ).rgb * envMapIntensity * ( 0.04 + s * s * f * f ) * ( 1.0 - 0.5 * gWet );
  }
  #endif`,
] as const;

/**
 * Sols : une seule matière pour les rues, trottoirs, pelouses, plages et ponts. Le marquage est calculé, pas dessiné dans une image : il reste net
 * sous les roues comme à cent mètres.
 */
export function groundMaterial(u: CityUniforms, aniso: number, size: number, r: THREE.WebGLRenderer): { material: THREE.MeshStandardMaterial; skin: Skin } {
  const skin = new Skin(r, groundTextures(aniso, size), SOILS, false, aniso, [1, 0, 0, 0], 1);
  const { tex, nor } = skin;
  const m = (skin.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  m.defines = { ...m.defines, SKIN: 2 };
  m.customProgramCacheKey = () => 'sol';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, WET, { uSol: tex, uSolN: nor, uNoise });
    if (m.defines?.PLAIN !== undefined) {
      sh.vertexShader = plainVertex(SOIL_VERTEX[0], SOIL_VERTEX[1]);
      sh.fragmentShader = plainFragment(SOIL_PLAIN[0], SOIL_PLAIN[1]);
      return;
    }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aRoad; attribute vec2 aSol; varying vec4 vRoad; flat varying vec2 vSol; varying vec3 vWp; varying float vNy;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = aRoad; vSol = aSol; vNy = normal.y; vWp = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${SOIL}`,
      )
      .replace(
        '#include <map_fragment>',
        SOIL_COLOR,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.indirectSpecular = wetMirror(reflectedLight.indirectSpecular, vWp, inverseTransformDirection(normal, viewMatrix), saturate(dot(normal, geometryViewDir)));')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // relief du revêtement ; dans une flaque, l'eau le recouvre
          float far = length(vViewPosition), near = gBump * (1.0 - smoothstep(35.0, SKIN > 2 ? 190.0 : SKIN > 1 ? 130.0 : 75.0, far)); vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          if (near > 0.0) normal = bumpedIn(normal, px, py, gUx, gUy, (gNor.xy * 2.0 - 1.0) * near * (1.0 - 0.6 * gPaint) * (1.0 - gPud) * (1.0 - 0.45 * gWet));
          if (gWet > 0.0 && far < 38.0) { vec2 r = wetSlope(vWp, far); normal = normalize(normal + (viewMatrix * vec4(-r.x, 0.0, -r.y, 0.0)).xyz); }
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        SOIL_NIGHT,
      );
    daylight(sh, '0.78');
  };
  return { material: m, skin };
}

export function signMaterial(aniso: number): THREE.MeshStandardMaterial {
  const t = signTexture(aniso);
  return new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.12, roughness: 0.55, side: THREE.DoubleSide });
}
