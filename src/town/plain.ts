import * as THREE from 'three';
import type { Layer } from '../city/reliefMaps';
import { Pass, blit } from '../render/pipeline';

/*
 * La ville « en images ». Jusqu'à la qualité moyenne, un mur ou une rue n'est plus une matière calculée : c'est une image collée, où le relief, les creux et
 * l'intérieur des fenêtres sont déjà peints. La lumière du ciel est calculée aux coins de chaque face, et non pour chaque pixel : un mur plat la reçoit
 * partout pareille. Il reste par pixel une seule lecture d'image, l'ombre, et la nuit les phares. Trois à quatre fois moins de travail que la matière
 * complète, que les qualités haute et ultra gardent.
 */

/** Sommets : position, normale et lumière d'ambiance. `pars` et `body` sont propres aux façades ou aux sols. */
export const plainVertex = (pars: string, body: string): string => /* glsl */ `
#define STANDARD
varying vec3 vViewPosition; varying vec3 vN; varying vec3 vAmb;
#include <common>
#include <color_pars_vertex>
#include <shadowmap_pars_vertex>
#ifdef USE_ENVMAP
  uniform samplerCube envMap; uniform mat3 envMapRotation; uniform float envMapIntensity;
#endif
#if NUM_HEMI_LIGHTS > 0
  struct HemisphereLight { vec3 direction; vec3 skyColor; vec3 groundColor; };
  uniform HemisphereLight hemisphereLights[ NUM_HEMI_LIGHTS ];
#endif
${pars}
void main() {
  #include <color_vertex>
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  vViewPosition = - mvPosition.xyz; vN = transformedNormal; vAmb = vec3( 0.0 );
  #if NUM_HEMI_LIGHTS > 0
    vAmb += RECIPROCAL_PI * mix( hemisphereLights[ 0 ].groundColor, hemisphereLights[ 0 ].skyColor, 0.5 * dot( transformedNormal, hemisphereLights[ 0 ].direction ) + 0.5 );
  #endif
  #ifdef USE_ENVMAP
    // dernier étage de l'image du ciel : la lumière moyenne que reçoit une surface tournée de ce côté
    vAmb += textureLod( envMap, envMapRotation * normalize( ( modelMatrix * vec4( normal, 0.0 ) ).xyz ), 99.0 ).rgb * envMapIntensity;
  #endif
  ${body}
}`;

/** Pixels : `body` calcule la couleur `ink`, la part de ciel `open` et ce qui brille par soi-même `shine` ; il peut aussi revoir `n`, `p` et `soft` (voir `lampsOn`). */
export const plainFragment = (pars: string, body: string): string => /* glsl */ `
#define STANDARD
uniform vec3 diffuse;
varying vec3 vViewPosition; varying vec3 vN; varying vec3 vAmb;
#include <common>
#include <color_pars_fragment>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
/**
 * Lumière directe reçue par un point : soleil et son ombre, puis la nuit les phares et le lampadaire le plus proche.
 * p : où l'ombre est lue. soft : part du soleil que reçoit encore une face qui lui tourne le dos (un feuillage laisse passer la lumière).
 */
vec3 lampsOn( vec3 n, vec3 p, float soft ) {
  vec3 s = vec3( 0.0 );
  #if NUM_DIR_LIGHTS > 0
    float nl = mix( dot( n, directionalLights[ 0 ].direction ), 1.0, soft );
    if ( nl > 0.0 || soft > 0.0 ) {
      float k = 1.0;
      #ifdef CITY_SHADOW
        k = cityShadow( p, soft > 0.0 ? directionalLights[ 0 ].direction : n );
      #endif
      #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
        if ( receiveShadow && k > 0.01 ) { DirectionalLightShadow d = directionalLightShadows[ 0 ]; k *= getShadow( directionalShadowMap[ 0 ], d.shadowMapSize, d.shadowIntensity, d.shadowBias, d.shadowRadius, vDirectionalShadowCoord[ 0 ] ); }
      #endif
      s = directionalLights[ 0 ].color * ( max( nl, 0.0 ) * k );
      // une feuille est mince : le soleil la traverse et en ressort vert-jaune, surtout à contre-jour
      if ( soft > 0.0 ) s += directionalLights[ 0 ].color * vec3( 0.62, 0.86, 0.2 ) * ( k * ( 0.12 + 0.62 * max( - dot( n, directionalLights[ 0 ].direction ), 0.0 ) + 1.1 * pow4( max( dot( normalize( p ), directionalLights[ 0 ].direction ), 0.0 ) ) ) );
    }
    #if NUM_DIR_LIGHTS > 1
      if ( directionalLights[ 1 ].color.g > 0.0 ) s += directionalLights[ 1 ].color * max( dot( n, directionalLights[ 1 ].direction ), 0.0 );
    #endif
  #endif
  #if NUM_SPOT_LIGHTS > 0
    for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) if ( spotLights[ i ].color.g > 0.0 ) { IncidentLight l; getSpotLightInfo( spotLights[ i ], - vViewPosition, l ); s += l.color * max( dot( n, l.direction ), 0.0 ); }
  #endif
  #if NUM_POINT_LIGHTS > 0
    for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) if ( pointLights[ i ].color.g > 0.0 ) { IncidentLight l; getPointLightInfo( pointLights[ i ], - vViewPosition, l ); s += l.color * max( dot( n, l.direction ), 0.0 ); }
  #endif
  return s;
}
${pars}
void main() {
  vec3 ink, shine = vec3( 0.0 ), n = normalize( vN ), p = - vViewPosition; float open = 1.0, soft = 0.0;
  ${body}
  // même un mur mat renvoie un peu de ciel, sans le teinter
  gl_FragColor = vec4( ink * ( vAmb * open + lampsOn( n, p, soft ) * ( 1.42 * RECIPROCAL_PI ) ) + vAmb * 0.04 + shine, 1.0 );
}`;

/** Le relief et les creux d'une couche, peints dans son image : éclairés d'en haut à gauche, comme sur une photo prise en milieu de journée. */
const PAINT_RELIEF = (height: string): string => /* glsl */ `
precision highp sampler2DArray; uniform sampler2DArray uSrc; uniform float uLayer; uniform float uDepth; uniform int uN;
vec4 dot4( ivec2 q ) { return texelFetch( uSrc, ivec3( ( q % uN + uN ) % uN, int( uLayer ) ), 0 ); }
float at( ivec2 q ) { vec4 c = dot4( q ); ${height} }
float soft( ivec2 q, int s ) { float a = 0.0; for ( int j = -1; j <= 1; j ++ ) for ( int i = -1; i <= 1; i ++ ) a += at( q + ivec2( i, j ) * s ); return a / 9.0; }
float relief( ivec2 q ) {
  float h = at( q ), dx = at( q + ivec2( 1, 0 ) ) - at( q - ivec2( 1, 0 ) ), dy = at( q + ivec2( 0, 1 ) ) - at( q - ivec2( 0, 1 ) );
  vec3 n = normalize( vec3( - vec2( dx, dy ) * 0.28 * uDepth, 1.0 ) );
  float hollow = clamp( 1.0 - max( soft( q, 3 ) - h, 0.0 ) * 1.1 - max( soft( q, 7 ) - h, 0.0 ) * 0.7, 0.4, 1.0 );
  // l'ensemble garde la clarté de l'image d'origine : les bosses regagnent ce que les creux perdent
  return clamp( dot( n, vec3( -0.3, 0.42, 0.857 ) ) / 0.857, 0.55, 1.4 ) * hollow * 1.05;
}`;

/**
 * Peint une pile d'images avec relief et creux. Les couleurs sont rangées en racine carrée : mêmes nuances sombres que dans une photo, sans rien demander de
 * spécial à la carte graphique (voir `INK`).
 * @param height hauteur d'un point `c` de l'image (GLSL). @param colour sa couleur finale ; `k` est la lumière du relief, `q` sa place.
 */
export function paintRelief(r: THREE.WebGLRenderer, src: THREE.DataArrayTexture, layers: readonly Layer[], height: string, colour: string, aniso: number): THREE.WebGLArrayRenderTarget {
  const S = src.image.width;
  const t = new THREE.WebGLArrayRenderTarget(S, S, layers.length, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.NoColorSpace });
  t.texture.wrapS = t.texture.wrapT = THREE.RepeatWrapping;
  t.texture.anisotropy = aniso;
  const p = new Pass(
    `${PAINT_RELIEF(height)}
    float h21( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
    void main() { ivec2 q = ivec2( gl_FragCoord.xy ); vec4 c = dot4( q ); float k = relief( q ); ${colour} }`,
    { uSrc: { value: src }, uLayer: { value: 0 }, uDepth: { value: 1 }, uN: { value: S } },
  );
  const old = r.getRenderTarget();
  layers.forEach((l, i) => {
    p.u.uLayer.value = i;
    p.u.uDepth.value = l.depth;
    blit(r, p, t, i);
  });
  r.setRenderTarget(old);
  p.material.dispose();
  return t;
}
/** Relecture d'une couleur rangée en racine carrée. */
export const INK = 'vec4 inkOf( vec4 c ) { return vec4( c.rgb * c.rgb, c.a ); }';
