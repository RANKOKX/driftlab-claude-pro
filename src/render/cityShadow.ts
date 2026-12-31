import * as THREE from 'three';

/** Demi-largeur (m) de la carte proche : palmiers, voitures, mobilier. */
const NEAR = 95;

/**
 * Ombres de la ville. Le soleil ne bouge pas : on photographie donc l'ombre des bâtiments et du relief une seule fois, en grand, et celle des
 * arbres et du mobilier autour de la voiture quand elle s'est assez déplacée. Toutes les matières éclairées lisent ces deux cartes ; l'ombre
 * fine de la voiture elle-même reste calculée à chaque image par la lumière du soleil.
 */
export class CityShadow {
  private readonly far: THREE.WebGLRenderTarget;
  private near: THREE.WebGLRenderTarget;
  private readonly basis = new THREE.Matrix4();
  private readonly camFar = new THREE.OrthographicCamera();
  private readonly camNear = new THREE.OrthographicCamera();
  private readonly staticScene = new THREE.Scene();
  private readonly nearScene = new THREE.Scene();
  private readonly center = new THREE.Vector3(1e9, 0, 0);
  private readonly fills: { m: THREE.InstancedMesh; fill: (m: THREE.InstancedMesh, x: number, z: number, r: number) => void }[] = [];
  private done = new WeakSet<THREE.Material>();
  private farReady = false;
  readonly uniforms = {
    uCityFar: { value: null as THREE.Texture | null },
    uCityNear: { value: null as THREE.Texture | null },
    uCityView: { value: new THREE.Matrix4() },
    /** Passage repère lumière → carte : décalage et échelle. */
    uCityA: { value: new THREE.Vector4() },
    uCityB: { value: new THREE.Vector4() },
    uCityOn: { value: 0 },
    uCityDir: { value: new THREE.Vector3() },
    /** Profondeurs (loin, près) et tailles de texel (part de carte, mètres). */
    uCityDepth: { value: new THREE.Vector4() },
    uCityTexel: { value: new THREE.Vector4() },
    uCityNearZ: { value: null as THREE.Texture | null },
    /** Lectures pour chercher ce qui fait de l'ombre, puis pour en adoucir le bord. */
    uCityTaps: { value: new THREE.Vector2(6, 9) },
    /** Largeur apparente du soleil (tangente) : le bord d'une ombre s'élargit d'autant à chaque mètre. */
    uSunSize: { value: 0.012 },
    /** Repère du monde → repère du soleil. */
    uBasis: { value: this.basis },
    /** Ombre des nuages, dans le repère du soleil : image, puis décalage (m) et échelle (1/m). */
    uShade: { value: white() as THREE.Texture },
    uShadeAt: { value: new THREE.Vector4(0, 0, 1e-4, 0) },
    /** Liseré de Fresnel : couleur du ciel renvoyé en vue rasante, et part de soleil à contre-jour. */
    uRim: { value: new THREE.Vector4(0.2, 0.26, 0.36, 0.5) },
  };
  private readonly solid = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  private readonly leafy: THREE.MeshDepthMaterial;

  private readonly sun = new THREE.Vector3();

  /** Emprise de la carte lointaine : la ville tant qu'on y roule ; à la campagne, une fenêtre qui suit la voiture. */
  private box: { x0: number; x1: number; z0: number; z1: number; top: number };
  private readonly town: { x0: number; x1: number; z0: number; z1: number; top: number };
  private low = -8;
  private follow(p: THREE.Vector3): void {
    const { town: t, box: b } = this;
    const m = 260;
    if (p.x > t.x0 + m && p.x < t.x1 - m && p.z > t.z0 + m && p.z < t.z1 - m) {
      if (b !== t) (this.box = t), (this.low = -8), (this.farReady = false);
      return;
    }
    const R = 1050;
    // hystérésis : la fenêtre n'est refaite qu'après un demi-kilomètre
    if (b !== t && Math.hypot(p.x - (b.x0 + b.x1) / 2, p.z - (b.z0 + b.z1) / 2) < 520) return;
    if (b === t && p.x > t.x0 + 60 && p.x < t.x1 - 60 && p.z > t.z0 + 60 && p.z < t.z1 - 60) return;
    this.box = { x0: p.x - R, x1: p.x + R, z0: p.z - R, z1: p.z + R, top: p.y + 190 };
    this.low = p.y - 110;
    this.farReady = false;
  }

  constructor(private readonly renderer: THREE.WebGLRenderer, sun: THREE.Vector3, box: { x0: number; x1: number; z0: number; z1: number; top: number }, leaf: THREE.Texture, size = 4096) {
    this.town = this.box = box;
    const cap = renderer.capabilities.maxTextureSize;
    this.far = this.target(Math.min(size, cap), false);
    this.near = this.target(2048, true);
    this.leafy = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, map: leaf, alphaTest: 0.42 });
    this.setSun(sun);
    installChunk();
  }

  /** Nouvelle heure : repère de la lumière (droite, haut, vers le soleil) ; les deux cartes seront refaites. */
  setSun(sun: THREE.Vector3): void {
    this.sun.copy(sun);
    const d = sun.clone().normalize();
    const r = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), d).normalize();
    const u = new THREE.Vector3().crossVectors(d, r).normalize();
    this.basis.set(r.x, r.y, r.z, 0, u.x, u.y, u.z, 0, d.x, d.y, d.z, 0, 0, 0, 0, 1);
    this.farReady = false;
    this.center.x = 1e9;
  }

  /** @param open la carte garde aussi ses distances en clair, pour mesurer à quelle hauteur se trouve ce qui fait de l'ombre. */
  private target(n: number, open: boolean): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(n, n, { depthBuffer: true, stencilBuffer: false, format: THREE.RedFormat, type: open ? THREE.HalfFloatType : THREE.UnsignedByteType, generateMipmaps: false });
    const z = new THREE.DepthTexture(n, n, THREE.UnsignedIntType);
    z.compareFunction = THREE.LessEqualCompare;
    z.minFilter = z.magFilter = THREE.LinearFilter;
    t.depthTexture = z;
    return t;
  }

  /** 0 sans ombre, 1 simples, 2 nettes, 3 très nettes. */
  quality(level: 0 | 1 | 2 | 3): void {
    const n = [1024, 2048, 2048, 3072][level];
    if (this.near.width !== n) {
      this.near.dispose();
      this.near.depthTexture?.dispose();
      this.near = this.target(n, true);
      this.center.x = 1e9;
    }
    this.level = level;
    this.uniforms.uCityTaps.value.set(level > 2 ? 9 : level > 1 ? 6 : 0, level > 2 ? 16 : 9);
  }
  private level = 3;
  /** Vue technique : les ombres de la ville n'assombrissent pas la voiture qu'on étudie. */
  muted = false;

  addStatic(g: THREE.BufferGeometry): void {
    const m = new THREE.Mesh(g, this.solid);
    m.matrixAutoUpdate = false;
    this.staticScene.add(m);
  }
  /** Bâtiments dans la carte proche aussi, pour que leur ombre y soit nette. */
  addNear(g: THREE.BufferGeometry): void {
    const m = new THREE.Mesh(g, this.solid);
    m.matrixAutoUpdate = false;
    this.nearScene.add(m);
  }
  addSeries(g: THREE.BufferGeometry, leaf: boolean, cap: number, fill: (m: THREE.InstancedMesh, x: number, z: number, r: number) => void): void {
    const m = new THREE.InstancedMesh(g, leaf ? this.leafy : this.solid, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.count = 0;
    this.nearScene.add(m);
    this.fills.push({ m, fill });
  }

  /** Équipe toutes les matières éclairées d'un objet : elles liront les cartes de la ville. */
  patch(root: THREE.Object3D, rim = 0): void {
    root.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      for (const q of Array.isArray(m) ? m : [m]) this.equip(q, rim);
    });
  }
  private equip(m: THREE.Material, rim: number): void {
    if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial || this.done.has(m)) return;
    this.done.add(m);
    const before = m.onBeforeCompile.bind(m);
    const key = m.customProgramCacheKey.bind(m);
    m.defines = { ...(m.defines ?? {}), CITY_SHADOW: '', ...(rim > 0 && m.alphaTest === 0 ? { RIM: rim.toFixed(2) } : {}) };
    m.onBeforeCompile = (sh, r) => {
      before(sh, r);
      Object.assign(sh.uniforms, this.uniforms);
    };
    const k = key();
    m.customProgramCacheKey = () => `${k}|ville`;
    m.needsUpdate = true;
  }

  /** Cadre la carte (repère lumière) sur les coins donnés. */
  private frame(cam: THREE.OrthographicCamera, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, out: THREE.Vector4): void {
    cam.matrixAutoUpdate = false;
    cam.matrix.copy(this.basis).invert();
    cam.matrixWorld.copy(cam.matrix);
    cam.matrixWorldInverse.copy(this.basis);
    // la caméra regarde vers −z du repère lumière, donc depuis le soleil
    cam.left = x0;
    cam.right = x1;
    cam.bottom = y0;
    cam.top = y1;
    cam.near = -z1;
    cam.far = -z0;
    cam.updateProjectionMatrix();
    cam.matrixWorldAutoUpdate = false;
    out.set(x0, y0, 1 / (x1 - x0), 1 / (y1 - y0));
  }
  private depthFar = [0, 1];
  private depthNear = [0, 1];

  private shoot(scene: THREE.Scene, cam: THREE.OrthographicCamera, t: THREE.WebGLRenderTarget): void {
    const r = this.renderer;
    const old = r.getRenderTarget();
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(t);
    r.clear();
    r.render(scene, cam);
    r.setRenderTarget(old);
    r.shadowMap.autoUpdate = auto;
  }

  update(p: THREE.Vector3): void {
    const u = this.uniforms;
    u.uCityOn.value = this.level > 0 && !this.muted ? 1 : 0;
    if (!u.uCityOn.value) return;
    const v = new THREE.Vector3();
    this.follow(p);
    if (!this.farReady) {
      this.farReady = true;
      const b = this.box;
      const lo = new THREE.Vector3(1e9, 1e9, 1e9);
      const hi = new THREE.Vector3(-1e9, -1e9, -1e9);
      for (const x of [b.x0, b.x1]) for (const y of [this.low, b.top]) for (const z of [b.z0, b.z1]) {
        v.set(x, y, z).applyMatrix4(this.basis);
        lo.min(v);
        hi.max(v);
      }
      // en hauteur, seul le sol compte pour le cadrage du bas
      this.frame(this.camFar, lo.x, hi.x, lo.y, hi.y, lo.z - 5, hi.z + 5 + (b === this.town ? 0 : 500), u.uCityA.value);
      this.depthFar = [lo.z - 5, hi.z + 5 + (b === this.town ? 0 : 500)];
      this.shoot(this.staticScene, this.camFar, this.far);
      u.uCityFar.value = this.far.depthTexture;
    }
    if (Math.hypot(p.x - this.center.x, p.z - this.center.z) > 26) {
      this.center.copy(p);
      for (const f of this.fills) f.fill(f.m, p.x, p.z, NEAR * 1.25);
      v.copy(p).applyMatrix4(this.basis);
      const step = (2 * NEAR) / this.near.width;
      const cx = Math.round(v.x / step) * step;
      const cy = Math.round(v.y / step) * step;
      this.depthNear = [v.z - 260, v.z + 420];
      this.frame(this.camNear, cx - NEAR, cx + NEAR, cy - NEAR, cy + NEAR, this.depthNear[0], this.depthNear[1], u.uCityB.value);
      this.shoot(this.nearScene, this.camNear, this.near);
      u.uCityNear.value = this.near.depthTexture;
      u.uCityNearZ.value = this.near.texture;
    }
  }

  /** Vue de dessus des bâtiments, ponts et auvents : dit où la pluie s'arrête. */
  overhead(cam: THREE.OrthographicCamera, t: THREE.WebGLRenderTarget): void {
    this.shoot(this.staticScene, cam, t);
  }

  /** À chaque rendu : passage du repère de la caméra à celui de la lumière. */
  bind(camera: THREE.Camera): void {
    const u = this.uniforms;
    u.uCityView.value.multiplyMatrices(this.basis, camera.matrixWorld);
    u.uCityDir.value.copy(this.sun).transformDirection(camera.matrixWorldInverse);
    // profondeur : z lumière → [0, 1]
    u.uCityDepth.value.set(this.depthFar[1], 1 / (this.depthFar[1] - this.depthFar[0]), this.depthNear[1], 1 / (this.depthNear[1] - this.depthNear[0]));
    u.uCityTexel.value.set(1 / this.far.width, (this.camFar.right - this.camFar.left) / this.far.width, 1 / this.near.width, (2 * NEAR) / this.near.width);
  }
}

const white = (): THREE.DataTexture => {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
};

let installed = false;
const LIT = 'if ( dot( directLight.color, vec3( 1.0 ) ) > 0.0 ) ';
const CALL = `${LIT}RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );`;

/**
 * Éclairage allégé, à image identique. Une lampe éteinte ou hors de portée (phares le jour, lampadaire loin, lampe d'atelier en conduite) était
 * calculée en entier pour chaque pixel, pour rien : elle est maintenant sautée, comme le soleil là où il fait ombre. L'ombre de la voiture n'est lue
 * qu'à l'intérieur de sa carte, et ses cinq lectures partagent un seul calcul d'angle.
 */
function lighten(S: Record<string, string>): void {
  S.lights_fragment_begin = S.lights_fragment_begin.replaceAll(CALL.slice(LIT.length), CALL);
  const disc = [[0.31623, 0], [-0.40387, 0.36998], [0.06182, -0.7044], [0.50906, 0.66397], [-0.93418, -0.16524]];
  S.shadowmap_pars_fragment = S.shadowmap_pars_fragment.replace(
    /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( 0, 5, phi \)[\s\S]*?\) \* 0\.2;/,
    `float sa = sin( phi ), ca = cos( phi ); mat2 turn = mat2( ca, sa, - sa, ca );
				shadow = 0.2 * ( ${disc.map(([x, y]) => `textureLod( shadowMap, vec3( shadowCoord.xy + turn * vec2( ${x.toFixed(5)}, ${y.toFixed(5)} ) * radius, shadowCoord.z ), 0.0 )`).join(' + ')} );`,
  );
}

/** Ajoute la lecture des cartes au calcul du soleil, dans toutes les matières qui définissent CITY_SHADOW. */
function installChunk(): void {
  if (installed) return;
  installed = true;
  const S = THREE.ShaderChunk as unknown as Record<string, string>;
  S.lights_pars_begin += /* glsl */ `
#ifdef CITY_SHADOW
  float gCityLit = 1.0; uniform vec4 uRim;
  uniform highp sampler2DShadow uCityFar; uniform highp sampler2DShadow uCityNear; uniform sampler2D uCityNearZ; uniform sampler2D uShade;
  uniform mat4 uCityView; uniform vec4 uCityA; uniform vec4 uCityB; uniform vec3 uCityDir; uniform float uCityOn; uniform vec4 uCityDepth; uniform vec4 uCityTexel; uniform vec2 uCityTaps; uniform float uSunSize; uniform vec4 uShadeAt;
  float cityTap( highp sampler2DShadow m, vec3 c, float r ) {
    // quatre lectures tournées d'un pixel à l'autre : bord doux sans motif (toutes sans gradient : Direct3D n'en veut pas dans une boucle)
    float a = 6.2832 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    vec2 d = vec2( cos( a ), sin( a ) ) * r;
    return 0.25 * ( textureLod( m, vec3( c.xy + d, c.z ), 0.0 ) + textureLod( m, vec3( c.xy - d, c.z ), 0.0 ) + textureLod( m, vec3( c.xy + 0.55 * vec2( d.y, -d.x ), c.z ), 0.0 ) + textureLod( m, vec3( c.xy + 0.55 * vec2( -d.y, d.x ), c.z ), 0.0 ) );
  }
  /** Ombres simples : quatre lectures fixes, sans calcul d'angle ; chacune moyenne déjà quatre points de la carte. */
  float cityPlain( highp sampler2DShadow m, vec3 c, float r ) {
    return 0.25 * ( textureLod( m, vec3( c.xy + vec2( 0.4, 1.0 ) * r, c.z ), 0.0 ) + textureLod( m, vec3( c.xy + vec2( -1.0, 0.4 ) * r, c.z ), 0.0 ) + textureLod( m, vec3( c.xy + vec2( -0.4, -1.0 ) * r, c.z ), 0.0 ) + textureLod( m, vec3( c.xy + vec2( 1.0, -0.4 ) * r, c.z ), 0.0 ) );
  }
  /** Ombre proche : nette au pied de l'objet, de plus en plus floue en s'en éloignant, comme sous le vrai soleil (qui n'est pas un point). */
  float citySoft( vec3 c ) {
    float a = 6.2832 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    float R = max( uSunSize * 45.0, uCityTexel.w * 2.5 ) * uCityB.z, z = 0.0, n = 0.0;
    for ( float i = 0.0; i < uCityTaps.x; i += 1.0 ) {
      float t = a + i * 2.39996; float b = 1.0 - textureLod( uCityNearZ, c.xy + vec2( cos( t ), sin( t ) ) * R * sqrt( ( i + 0.5 ) / uCityTaps.x ), 0.0 ).r;
      if ( b < c.z - 0.0006 ) { z += b; n += 1.0; }
    }
    // hauteur moyenne de ce qui cache le soleil : elle donne la largeur du flou
    float d = n > 0.0 ? ( c.z - z / n ) / uCityDepth.w : 0.0;
    float r = clamp( d * uSunSize * 0.5, uCityTexel.w * 1.3, uSunSize * 45.0 ) * uCityB.z, s = 0.0;
    for ( float i = 0.0; i < uCityTaps.y; i += 1.0 ) { float t = a + i * 2.39996; s += textureLod( uCityNear, vec3( c.xy + vec2( cos( t ), sin( t ) ) * r * sqrt( ( i + 0.5 ) / uCityTaps.y ), c.z ), 0.0 ); }
    return s / uCityTaps.y;
  }
  float cityShadow( vec3 viewPos, vec3 n ) {
    vec3 q0 = ( uCityView * vec4( viewPos, 1.0 ) ).xyz;
    // ombre des nuages, qui passe avec le vent
    float s = mix( 1.0, textureLod( uShade, ( q0.xy + uShadeAt.xy ) * uShadeAt.z + 0.5, 0.0 ).r, uShadeAt.w );
    if ( uCityOn < 0.5 || s < 0.02 ) return s;
    float nl = clamp( dot( n, uCityDir ), 0.0, 1.0 );
    if ( nl <= 0.0 ) return s;
    // on s'écarte un peu de la surface, d'autant plus que la lumière est rasante
    float lift = sqrt( 1.0 - nl * nl );
    vec3 nw = mat3( uCityView ) * n;
    vec3 q = q0 + nw * ( uCityTexel.w * ( 0.7 + 1.4 * lift ) );
    vec2 b = ( q.xy - uCityB.xy ) * uCityB.zw;
    vec2 e = abs( b - 0.5 );
    float w = smoothstep( 0.46, 0.49, max( e.x, e.y ) );
    float v = 0.0;
    bool plain = uCityTaps.x < 0.5;
    if ( w < 1.0 ) {
      vec3 c = vec3( b, ( uCityDepth.z - q.z - 0.06 ) * uCityDepth.w ); float k;
      if ( plain ) k = cityPlain( uCityNear, c, uCityTexel.z * 0.75 ); else k = citySoft( c );
      v += ( 1.0 - w ) * k;
    }
    if ( w > 0.0 ) {
      q = q0 + nw * ( uCityTexel.y * ( 0.7 + 1.4 * lift ) );
      vec2 a = ( q.xy - uCityA.xy ) * uCityA.zw;
      bool inside = all( greaterThan( a, vec2( 0.001 ) ) ) && all( lessThan( a, vec2( 0.999 ) ) );
      float k = 1.0;
      if ( inside ) { vec3 c = vec3( a, ( uCityDepth.x - q.z - 0.3 ) * uCityDepth.y ); if ( plain ) k = cityPlain( uCityFar, c, uCityTexel.x * 0.75 ); else k = cityTap( uCityFar, c, uCityTexel.x * 1.2 ); }
      v += w * k;
    }
    return s * v;
  }
#endif
`;
  lighten(S);
  // les cartes n'agissent que sur la première lumière directionnelle : le soleil
  const loop = '\t\tdirectionalLight = directionalLights[ i ];';
  const at = S.lights_fragment_begin.indexOf(loop);
  const k = S.lights_fragment_begin.indexOf(CALL, at);
  if (at < 0 || k < 0) return;
  S.lights_fragment_begin = `${S.lights_fragment_begin.slice(0, k)}#if defined( CITY_SHADOW ) && ( UNROLLED_LOOP_INDEX == 0 )\n\t\tgCityLit = cityShadow( - vViewPosition, geometryNormal ); if ( directLight.visible ) directLight.color *= gCityLit;\n\t\t#endif\n\t\t${S.lights_fragment_begin.slice(k)}`;
  S.lights_fragment_end += /* glsl */ `
#if defined( CITY_SHADOW ) && defined( RIM )
  {
    // vue rasante : toute surface devient un peu miroir et renvoie le ciel derrière elle ; à contre-jour, le soleil l'ourle de lumière
    float rimF = pow( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), 4.0 ) * float( RIM );
    float rimUp = 0.5 + 0.5 * inverseTransformDirection( geometryNormal, viewMatrix ).y;
    float rimBack = pow( saturate( dot( - geometryViewDir, uCityDir ) ), 3.0 ) * gCityLit * uRim.w;
    reflectedLight.indirectSpecular += rimF * ( uRim.rgb * rimUp + directionalLights[ 0 ].color * rimBack );
  }
#endif
`;
}
