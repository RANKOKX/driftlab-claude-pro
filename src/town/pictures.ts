import * as THREE from 'three';
import { plainFragment } from './plain';

/** Une vue de l'arbre par colonne, et par rangée la hauteur d'où on le regarde : d'en dessous, de plus en plus à plat, puis d'un peu au-dessus. */
const SIDE = 4;
const LOW = -65;
const STEP = 30;

/** Ce qu'il faut savoir d'une espèce pour coller son image : centre du feuillage, demi-largeur et demi-hauteur (m), image. */
interface Kind {
  centre: THREE.Vector3;
  half: THREE.Vector2;
  best: THREE.BufferGeometry;
  picture: THREE.WebGLRenderTarget | null;
  material: THREE.MeshStandardMaterial | null;
}
interface Plant {
  mesh: THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  kind: Kind;
  flat: THREE.BufferGeometry;
}

const SNAP_VERT = /* glsl */ `
attribute vec3 color; attribute vec3 aMat; varying vec2 vAt; varying vec3 vTint;
void main() { vAt = uv; vTint = color * ( 1.0 - 0.5 * clamp( aMat.z, 0.0, 1.0 ) ) * ( 0.86 + 0.14 * normal.y ); gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`;
const SNAP_FRAG = /* glsl */ `
uniform sampler2D uLeaf; varying vec2 vAt; varying vec3 vTint;
void main() { vec4 c = texture2D( uLeaf, vAt ); if ( c.a < 0.42 ) discard; gl_FragColor = vec4( sqrt( c.rgb * vTint ), 1.0 ); }`;

const VERT = /* glsl */ `
#define STANDARD
uniform vec3 uCentre; uniform vec2 uHalf; uniform float uTime;
varying vec3 vViewPosition; varying vec3 vN; varying vec3 vAmb; varying vec3 vDark;
varying vec2 vSeen; varying vec2 vNext; varying float vMix; varying vec2 vAcross; varying vec3 vTint; flat varying mat3 vFrame; varying float vHide;
#include <common>
#include <shadowmap_pars_vertex>
#ifdef USE_ENVMAP
  uniform samplerCube envMap; uniform mat3 envMapRotation; uniform float envMapIntensity;
#endif
#if NUM_HEMI_LIGHTS > 0
  struct HemisphereLight { vec3 direction; vec3 skyColor; vec3 groundColor; };
  uniform HemisphereLight hemisphereLights[ NUM_HEMI_LIGHTS ];
#endif
void main() {
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix * instanceMatrix;
  #endif
  float size = length( m[ 1 ].xyz );
  vec3 c = ( m * vec4( uCentre, 1.0 ) ).xyz, d = cameraPosition - c; float far = max( length( d ), 0.01 ); d /= far;
  // le panneau fait face à l'œil ; sa hauteur est celle du feuillage vu sous cet angle
  vec3 r = vec3( d.z, 0.0, - d.x ); r = dot( r, r ) > 1e-6 ? normalize( r ) : vec3( 1.0, 0.0, 0.0 ); vec3 u = cross( d, r );
  float tall = uHalf.y * sqrt( max( 1.0 - d.y * d.y, 0.0 ) ) + uHalf.x * abs( d.y );
  // il avance vers l'œil d'un demi-rayon, pour que le haut du tronc reste caché dans les feuilles ; sa taille à l'écran ne change pas
  float push = min( 0.5 * uHalf.x * size, 0.4 * far ), k = size * ( far - push ) / far;
  vec3 p = c + d * push + ( r * position.x * uHalf.x + u * position.y * tall ) * k;
  float a = uTime * 1.1 + c.x * 0.13 + c.z * 0.09;
  p.xz += ( 0.6 + 0.4 * position.y ) * 0.05 * size * vec2( sin( a ) + 0.5 * sin( a * 2.7 ), cos( a * 0.8 ) + 0.4 * sin( a * 3.1 ) );
  vec4 mvPosition = viewMatrix * vec4( p, 1.0 ); gl_Position = projectionMatrix * mvPosition;
  vec4 worldPosition = vec4( p, 1.0 ); vec3 transformedNormal = ( viewMatrix * vec4( d, 0.0 ) ).xyz;
  #include <shadowmap_vertex>
  vViewPosition = - mvPosition.xyz; vN = transformedNormal; vAcross = position.xy; vFrame = mat3( viewMatrix ) * mat3( r, u, d ); vHide = 1.5 * uHalf.x * size;
  float row = clamp( ( degrees( asin( clamp( d.y, -1.0, 1.0 ) ) ) - ( ${LOW}.0 ) ) / ${STEP}.0, 0.0, ${SIDE - 1}.0 ), low = min( floor( row ), ${SIDE - 2}.0 );
  float column = floor( fract( sin( dot( floor( c.xz * 4.0 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) * ${SIDE}.0 );
  vec2 q = position.xy * 0.49 + 0.5;
  vMix = row - low; vSeen = ( q + vec2( column, low ) ) / ${SIDE}.0; vNext = ( q + vec2( column, low + 1.0 ) ) / ${SIDE}.0;
  vTint = vec3( 1.0 );
  #ifdef USE_INSTANCING_COLOR
    vTint = instanceColor.rgb;
  #endif
  // lumière du ciel : au-dessus et en dessous du feuillage
  vAmb = vDark = vec3( 0.0 );
  #if NUM_HEMI_LIGHTS > 0
    vAmb += RECIPROCAL_PI * hemisphereLights[ 0 ].skyColor; vDark += RECIPROCAL_PI * hemisphereLights[ 0 ].groundColor;
  #endif
  #ifdef USE_ENVMAP
    vAmb += textureLod( envMap, envMapRotation * vec3( 0.0, 1.0, 0.0 ), 99.0 ).rgb * envMapIntensity; vDark += textureLod( envMap, envMapRotation * vec3( 0.0, -1.0, 0.0 ), 99.0 ).rgb * envMapIntensity;
  #endif
}`;

const PARS = /* glsl */ `
uniform sampler2D uPicture; uniform float uTile; uniform float uDim;
varying vec3 vDark; varying vec2 vSeen; varying vec2 vNext; varying float vMix; varying vec2 vAcross; varying vec3 vTint; flat varying mat3 vFrame; varying float vHide;`;
const BODY = /* glsl */ `
  vec4 c = mix( texture( uPicture, vSeen ), texture( uPicture, vNext ), vMix );
  // une palme fine s'efface dans une image réduite : plus elle est loin, plus son opacité est relevée
  vec2 gx = dFdx( vSeen ), gy = dFdy( vSeen ); float lod = 0.5 * log2( max( dot( gx, gx ), dot( gy, gy ) ) * uTile * uTile );
  if ( c.a * ( 1.0 + 0.16 * max( lod, 0.0 ) ) < 0.46 ) discard;
  ink = c.rgb / max( c.a, 0.02 ); ink *= ink * vTint * diffuse * ( 1.0 - 0.6 * uDim );
  // le panneau est plat, le feuillage est une boule : sa lumière tourne comme sur une boule
  vec3 b = vec3( vAcross, sqrt( max( 1.0 - 0.72 * dot( vAcross, vAcross ), 0.06 ) ) ); n = normalize( vFrame * b );
  float up = 0.5 + 0.5 * dot( n, normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) );
  ink *= 0.55 + 0.45 * up; open = 0.8; soft = 0.2;
  #if NUM_DIR_LIGHTS > 0
    p += directionalLights[ 0 ].direction * vHide; // son propre feuillage ne lui fait pas d'ombre
  #endif
  ink *= 1.35;`;

const weight = (g: THREE.BufferGeometry): number => g.index?.count ?? g.getAttribute('position').count;
const boxOf = (g: THREE.BufferGeometry): THREE.Box3 => (g.boundingBox ?? (g.computeBoundingBox(), g.boundingBox))!;
/** Deux formes ont-elles la même taille, au même endroit ? */
function alike(a: THREE.BufferGeometry, b: THREE.BufferGeometry, slack = 0.28): boolean {
  const [p, q] = [boxOf(a), boxOf(b)];
  const s = q.getSize(new THREE.Vector3());
  return p.getSize(new THREE.Vector3()).sub(s).length() < slack * s.length() && p.getCenter(new THREE.Vector3()).sub(q.getCenter(new THREE.Vector3())).length() < 0.2 * s.length();
}
/** Version lointaine d'un objet répété : même matière, même taille, bien moins de triangles. `null` : il n'en a pas. */
export function lighterOf(near: THREE.InstancedMesh, root: THREE.Object3D): THREE.BufferGeometry | null {
  let best: THREE.BufferGeometry | null = null;
  root.traverse((o) => {
    const m = o as THREE.InstancedMesh;
    if (!m.isInstancedMesh || m === near || m.material !== near.material || weight(m.geometry) > 0.5 * weight(near.geometry) || !alike(m.geometry, near.geometry)) return;
    if (!best || weight(m.geometry) > weight(best)) best = m.geometry;
  });
  return best;
}

/**
 * Arbres et buissons en images. Un palmier, c'est quarante palmes transparentes les unes devant les autres, et chacune recalcule les mêmes pixels : deux
 * rangées de palmiers coûtaient plusieurs images complètes. Jusqu'à la qualité moyenne, chaque espèce est photographiée une fois sous seize angles, et un seul
 * panneau tourné vers l'œil montre la bonne photo. Les qualités haute et ultra gardent les vrais feuillages.
 */
export class Pictures {
  private readonly plants: Plant[] = [];
  private tile = 0;
  private readonly leaf: THREE.Texture;

  /** @param root les objets répétés de la ville. @param leaf la planche de feuillages : ce qui la porte est une plante. @param dress équipe une matière neuve (ombres). */
  constructor(private readonly r: THREE.WebGLRenderer, root: THREE.Object3D, leaf: THREE.Texture, private readonly u: { uTime: { value: number }; uDim: { value: number } }, private readonly dress: (o: THREE.Object3D) => void) {
    this.leaf = leaf;
    const kinds: Kind[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.InstancedMesh;
      const m = mesh.material as THREE.MeshStandardMaterial;
      if (!mesh.isInstancedMesh || Array.isArray(mesh.material) || m.map !== leaf || !(m.alphaTest > 0)) return;
      const g = mesh.geometry;
      if (!['position', 'normal', 'uv', 'color', 'aMat'].every((k) => g.hasAttribute(k))) return;
      if (!g.boundingSphere) g.computeBoundingSphere();
      const box = boxOf(g);
      const [s, c] = [box.getSize(new THREE.Vector3()), box.getCenter(new THREE.Vector3())];
      // une haie est un mur de feuilles : collée sur un panneau qui tourne, elle se verrait
      if (!(Math.min(s.x, s.z) > 0.5 * Math.max(s.x, s.z)) || Math.hypot(c.x, c.z) > 0.3 * Math.max(s.x, s.z)) return;
      // la version lointaine d'un arbre porte la même image que la proche : on ne voit plus passer de l'une à l'autre
      let kind = kinds.find((k) => alike(k.best, g));
      if (!kind) kinds.push((kind = { centre: c, half: new THREE.Vector2(0.52 * Math.max(s.x, s.z), 0.52 * s.y), best: g, picture: null, material: null }));
      else if (weight(g) > weight(kind.best)) Object.assign(kind, { centre: c, half: new THREE.Vector2(0.52 * Math.max(s.x, s.z), 0.52 * s.y), best: g });
      const flat = new THREE.PlaneGeometry(2, 2);
      // l'emprise reste celle de l'arbre : c'est elle que lisent le tri des objets hors champ et le radar du pilote
      flat.boundingBox = box.clone();
      flat.boundingSphere = g.boundingSphere!.clone();
      this.plants.push({ mesh, geometry: g, material: m, kind, flat });
    });
  }

  /** Les arbres sont des images en ce moment. */
  get on(): boolean {
    return this.tile > 0;
  }
  /** Nombre d'espèces et de séries d'arbres reconnues, pour le relevé. */
  get count(): [number, number] {
    return [new Set(this.plants.map((p) => p.kind)).size, this.plants.length];
  }

  /** @param tile côté d'une photo (pixels) ; 0 : les vrais feuillages. */
  set(tile: number): void {
    if (tile === this.tile) return;
    this.tile = tile;
    for (const k of new Set(this.plants.map((p) => p.kind))) {
      k.picture?.dispose();
      k.picture = tile ? this.shoot(k, tile) : null;
      if (k.picture && !k.material) k.material = this.coat(k);
      if (k.material && k.picture) {
        const q = k.material.userData.kind as { uPicture: { value: THREE.Texture }; uTile: { value: number } };
        q.uPicture.value = k.picture.texture;
        q.uTile.value = SIDE * tile;
      }
    }
    for (const p of this.plants) {
      p.mesh.geometry = tile ? p.flat : p.geometry;
      p.mesh.material = tile ? p.kind.material! : p.material;
      if (tile) this.dress(p.mesh);
    }
  }

  private coat(k: Kind): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide });
    const own = { uCentre: { value: k.centre }, uHalf: { value: k.half }, uPicture: { value: null as THREE.Texture | null }, uTile: { value: 1 } };
    m.userData.kind = own;
    m.userData.rank = 4; // après les murs et les sols : un feuillage troué ne cache rien d'avance
    m.customProgramCacheKey = () => 'image-arbre';
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.u, own);
      sh.vertexShader = VERT;
      sh.fragmentShader = plainFragment(PARS, BODY).replace('vAmb * open', 'mix( vDark, vAmb, up ) * open').replace('vAmb * 0.04', 'vAmb * 0.008');
    };
    return m;
  }

  /** Seize photos de l'arbre seul, sans autre lumière que ses propres creux. Les pixels du bord gardent leur part de feuille, pour une découpe nette. */
  private shoot(k: Kind, tile: number): THREE.WebGLRenderTarget {
    const { r } = this;
    const t = new THREE.WebGLRenderTarget(SIDE * tile, SIDE * tile, { samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.NoColorSpace, stencilBuffer: false });
    t.texture.anisotropy = 2;
    const mat = new THREE.ShaderMaterial({ vertexShader: SNAP_VERT, fragmentShader: SNAP_FRAG, uniforms: { uLeaf: { value: this.leaf } }, side: THREE.DoubleSide });
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(k.best, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const cam = new THREE.OrthographicCamera();
    const was = { target: r.getRenderTarget(), clear: r.autoClear, alpha: r.getClearAlpha(), colour: r.getClearColor(new THREE.Color()), shadow: r.shadowMap.autoUpdate };
    r.shadowMap.autoUpdate = false;
    r.autoClear = false;
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(t);
    r.clear();
    const reach = 4 * (k.half.x + k.half.y);
    for (let row = 0; row < SIDE; row++)
      for (let column = 0; column < SIDE; column++) {
        const e = THREE.MathUtils.degToRad(LOW + STEP * row);
        const a = (column / SIDE) * Math.PI * 2 + 0.35;
        const tall = k.half.y * Math.cos(e) + k.half.x * Math.abs(Math.sin(e));
        // même cadre que le panneau, avec un liseré vide autour
        const [w, h] = [k.half.x / 0.98, tall / 0.98];
        Object.assign(cam, { left: -w, right: w, top: h, bottom: -h, near: 0, far: 2 * reach });
        cam.updateProjectionMatrix();
        cam.position.set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)).multiplyScalar(reach).add(k.centre);
        cam.lookAt(k.centre);
        cam.updateMatrixWorld();
        t.viewport.set(column * tile, row * tile, tile, tile);
        t.scissor.set(column * tile, row * tile, tile, tile);
        t.scissorTest = true;
        r.setRenderTarget(t);
        r.render(scene, cam);
      }
    t.scissorTest = false;
    t.viewport.set(0, 0, SIDE * tile, SIDE * tile);
    r.setRenderTarget(was.target);
    r.setClearColor(was.colour, was.alpha);
    r.autoClear = was.clear;
    r.shadowMap.autoUpdate = was.shadow;
    mat.dispose();
    return t;
  }
}
