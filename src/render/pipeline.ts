import * as THREE from 'three';
import { ACES, EXPOSURE, LATE, VIEW } from './hdr';

export interface ImageOptions {
  /** Occlusion ambiante : 0 sans, 1 légère, 2 fine. */
  ao: 0 | 1 | 2;
  bloom: boolean;
  /** Échantillons par pixel pour les bords (0, 2, 4). */
  samples: number;
  /** Lissage final des bords et des reflets. */
  fxaa: boolean;
  /** Éclat calculé à partir du quart de l'image au lieu de la moitié : même halo, quatre fois moins de points. */
  light?: boolean;
  /** Images intermédiaires deux fois plus légères (32 bits par pixel au lieu de 64), pour les petites cartes graphiques. */
  thin?: boolean;
}

const VERT = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const HEAD = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
layout(location = 0) out vec4 o;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

type U = Record<string, THREE.IUniform>;

/** Passe plein écran. */
export class Pass {
  readonly material: THREE.RawShaderMaterial;
  constructor(fragment: string, readonly u: U, extra: Partial<THREE.ShaderMaterialParameters> = {}) {
    this.material = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: HEAD + fragment, uniforms: u, depthTest: false, depthWrite: false, ...extra });
  }
}
const tri = new THREE.BufferGeometry();
tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const quad = new THREE.Mesh(tri);
quad.frustumCulled = false;
const flat = new THREE.Scene();
flat.add(quad);
flat.matrixWorldAutoUpdate = false;
const eye = new THREE.OrthographicCamera();
/** Dessine une passe dans une cible (l'écran si `null`). */
export function blit(r: THREE.WebGLRenderer, p: Pass, to: THREE.WebGLRenderTarget | null, layer = 0, mip = 0): void {
  quad.material = p.material;
  r.setRenderTarget(to, layer, mip);
  const auto = r.autoClear;
  const sh = r.shadowMap.autoUpdate;
  r.autoClear = r.shadowMap.autoUpdate = false;
  r.render(flat, eye);
  r.autoClear = auto;
  r.shadowMap.autoUpdate = sh;
}

export const target = (w: number, h: number, o: THREE.RenderTargetOptions = {}): THREE.WebGLRenderTarget =>
  new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)), { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false, ...o });

/**
 * Ordre de dessin des objets opaques : la voiture d'abord, puis les objets, les façades, les sols et les feuillages. Une matière chère n'est ainsi calculée
 * que là où on la voit vraiment : du siège, la moitié de la rue est cachée par l'habitacle. (Three.js range sinon par numéro de matière, donc la ville
 * passait en premier.) Dans une même famille : par matière, puis du plus proche au plus loin.
 */
interface Item {
  id: number;
  z: number;
  groupOrder: number;
  renderOrder: number;
  material: THREE.Material;
}
export const front = (a: Item, b: Item): number =>
  a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || ((a.material.userData.rank as number | undefined) ?? 1) - ((b.material.userData.rank as number | undefined) ?? 1) || a.material.id - b.material.id || a.z - b.z || a.id - b.id;

const LEVELS = 6;

/**
 * Chaîne d'image en haute dynamique : la scène est calculée en lumière réelle (sans plafond), puis reçoit occlusion ambiante, brume, éclat des
 * sources vives, et seulement à la fin la courbe filmique ACES et le passage aux couleurs de l'écran.
 */
export class Pipeline {
  readonly shared = VIEW;
  private readonly exposure = EXPOSURE;
  private hdr: THREE.WebGLRenderTarget | null = null;
  /** Même profondeur que `hdr`, une seule valeur par pixel : reçoit la composition puis l'eau et les particules. */
  private mid: THREE.WebGLRenderTarget | null = null;
  private dist: THREE.WebGLRenderTarget | null = null;
  private half: THREE.WebGLRenderTarget | null = null;
  private aoA: THREE.WebGLRenderTarget | null = null;
  private aoB: THREE.WebGLRenderTarget | null = null;
  private ldr: THREE.WebGLRenderTarget | null = null;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private readonly white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  private readonly black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  private key = '';
  options: ImageOptions = { ao: 2, bloom: true, samples: 4, fxaa: true };
  /** Ce qui s'intercale : brume volumétrique calculée avant la composition, et ses variables. */
  air: { glsl: string; uniforms: U; before?: (r: THREE.WebGLRenderer, half: THREE.WebGLRenderTarget) => void; busy?: () => boolean } | null = null;
  /** Décor où rien ne se dessine après la composition et où rien ne porte l'ombre de la voiture : ces deux passages ne le parcourent pas. */
  still: THREE.Object3D | null = null;
  /** Affiche, le temps de dessiner l'ombre, les formes simples qui la font (voir `CarView.shade`). */
  shade: ((on: boolean) => void) | null = null;
  /** Part de la définition à laquelle la scène est calculée ; la dernière passe l'agrandit à la taille de l'écran et ravive les détails. */
  scale = 1;
  /** L'image est finie à part et attend son moment pour passer à l'écran : `show` la montre (voir `Pace`). */
  hold = false;
  private last: Pass | null = null;
  /** Force de l'éclat (nuit, pluie : plus fort). */
  glow = 1;
  aoPower = 1;

  private readonly zPass: Pass;
  private readonly halfPass: Pass;
  private readonly aoPass: Pass;
  private readonly blurPass: Pass;
  private readonly bright: Pass;
  private readonly downPass: Pass;
  private readonly upPass: Pass;
  private readonly final: Pass;
  private readonly fxaa: Pass;
  private readonly copy: Pass;
  private compose: Pass | null = null;

  constructor(private readonly r: THREE.WebGLRenderer) {
    this.white.needsUpdate = this.black.needsUpdate = true;
    r.setOpaqueSort(front);
    const shadows = r.shadowMap as unknown as { render: (lights: THREE.Light[], scene: THREE.Scene, cam: THREE.Camera) => void };
    const cast = shadows.render;
    shadows.render = (lights, scene, cam) => {
      if (!lights.length || (!r.shadowMap.autoUpdate && !r.shadowMap.needsUpdate)) return cast.call(shadows, lights, scene, cam);
      this.shade?.(true);
      this.without(() => cast.call(shadows, lights, scene, cam));
      this.shade?.(false);
    };
    const s = this.shared;
    this.zPass = new Pass(
      `uniform highp sampler2D uDepth; uniform vec2 uZ;
      void main() { float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r; o = vec4(uZ.x / (d * 2.0 - 1.0 + uZ.y)); }`,
      { uDepth: { value: null }, uZ: { value: new THREE.Vector2() } },
    );
    this.halfPass = new Pass(`uniform highp sampler2D uDist; void main() { o = vec4(texelFetch(uDist, min(ivec2(gl_FragCoord.xy) * 2, textureSize(uDist, 0) - 1), 0).r); }`, { uDist: s.uDist });
    this.aoPass = new Pass(
      `uniform highp sampler2D uHalf; uniform vec4 uRay; uniform vec2 uInv; uniform float uProj; uniform int uTaps;
      vec3 at(ivec2 p) { ivec2 m = textureSize(uHalf, 0) - 1; p = clamp(p, ivec2(0), m); float z = texelFetch(uHalf, p, 0).r; return vec3(((vec2(p) + 0.5) * uInv * 2.0 - 1.0) * uRay.xy + uRay.zw, -1.0) * z; }
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy); vec3 P = at(p); float z = -P.z;
        if (z > 600.0) { o = vec4(1.0); return; }
        // normale reconstruite : de chaque côté, on garde la différence la plus courte pour ne pas traverser une arête
        vec3 r = at(p + ivec2(1, 0)) - P, l = P - at(p - ivec2(1, 0)), u = at(p + ivec2(0, 1)) - P, d = P - at(p - ivec2(0, 1));
        vec3 dx = abs(r.z) < abs(l.z) ? r : l, dy = abs(u.z) < abs(d.z) ? u : d;
        vec3 n = normalize(cross(dx, dy));
        // rayon d'action : quelques centimètres sur une pièce vue de près, plus d'un mètre au coin d'une rue
        float R = clamp(z * 0.075, 0.07, 1.7); float R2 = R * R;
        float px = min(R * uProj / z, 90.0);
        if (px < 1.5) { o = vec4(1.0); return; }
        float phi = ign(gl_FragCoord.xy) * 6.2832, sum = 0.0;
        for (int i = 0; i < uTaps; i++) {
          float a = (float(i) + 0.5) / float(uTaps), t = phi + float(i) * 2.39996;
          vec3 v = at(p + ivec2(vec2(cos(t), sin(t)) * a * px)) - P;
          float vv = dot(v, v), vn = dot(v, n) - 0.0022 * z - 0.0012;
          float f = max(R2 - vv, 0.0) / R2;
          sum += f * f * f * max(vn / (sqrt(vv) + 0.02 * R), 0.0);
        }
        float ao = clamp(1.0 - 3.1 * sum / float(uTaps), 0.0, 1.0);
        o = vec4(mix(ao, 1.0, smoothstep(220.0, 600.0, z)));
      }`,
      { uHalf: { value: null }, uRay: s.uRay, uInv: { value: new THREE.Vector2() }, uProj: { value: 1 }, uTaps: { value: 12 } },
    );
    this.blurPass = new Pass(
      `uniform sampler2D uAo; uniform highp sampler2D uHalf; uniform ivec2 uDir; uniform int uWide;
      void main() { ivec2 p = ivec2(gl_FragCoord.xy), m = textureSize(uHalf, 0) - 1; float z = texelFetch(uHalf, p, 0).r, a = texelFetch(uAo, p, 0).r * 0.2, w = 0.2;
        for (int i = -uWide; i <= uWide; i++) { if (i == 0) continue; ivec2 q = clamp(p + uDir * i, ivec2(0), m); float d = abs(texelFetch(uHalf, q, 0).r - z) / (0.02 * z + 0.004);
          float k = exp(-float(i * i) * 0.12) * 0.2 * max(0.0, 1.0 - d); a += texelFetch(uAo, q, 0).r * k; w += k; }
        o = vec4(a / w); }`,
      { uAo: { value: null }, uHalf: { value: null }, uDir: { value: new THREE.Vector2(1, 0) }, uWide: { value: 4 } },
    );
    (this.blurPass.u.uDir.value as THREE.Vector2).set(1, 0);
    // éclat : seules les lumières plus fortes que le blanc débordent, comme dans un objectif
    this.bright = new Pass(
      `uniform sampler2D uMap; uniform vec2 uInv; uniform float uCut;
      vec3 s(vec2 d) { vec3 c = min(texture(uMap, vUv + d * uInv).rgb, vec3(60.0)); float l = max(c.r, max(c.g, c.b)); float k = max(l - uCut, 0.0); k = k * k / (k + uCut * 0.6); return c * (k / max(l, 1e-4)) / (1.0 + 0.08 * k); }
      void main() { o = vec4((s(vec2(-0.5)) + s(vec2(0.5, -0.5)) + s(vec2(-0.5, 0.5)) + s(vec2(0.5))) * 0.25, 1.0); }`,
      { uMap: { value: null }, uInv: { value: new THREE.Vector2() }, uCut: { value: 1 } },
    );
    this.downPass = new Pass(
      `uniform sampler2D uMap; uniform vec2 uInv;
      vec3 s(float x, float y) { return texture(uMap, vUv + vec2(x, y) * uInv).rgb; }
      void main() { vec3 c = s(0.0, 0.0) * 0.125 + (s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) * 0.125 + (s(-2.0, 0.0) + s(2.0, 0.0) + s(0.0, -2.0) + s(0.0, 2.0)) * 0.0625 + (s(-2.0, -2.0) + s(2.0, -2.0) + s(-2.0, 2.0) + s(2.0, 2.0)) * 0.03125; o = vec4(c, 1.0); }`,
      { uMap: { value: null }, uInv: { value: new THREE.Vector2() } },
    );
    this.upPass = new Pass(
      `uniform sampler2D uMap, uSmall; uniform vec2 uInv; uniform float uK;
      vec3 s(float x, float y) { return texture(uSmall, vUv + vec2(x, y) * uInv).rgb; }
      void main() { vec3 c = s(0.0, 0.0) * 0.25 + (s(-1.0, 0.0) + s(1.0, 0.0) + s(0.0, -1.0) + s(0.0, 1.0)) * 0.125 + (s(-1.0, -1.0) + s(1.0, -1.0) + s(-1.0, 1.0) + s(1.0, 1.0)) * 0.0625; o = vec4(texture(uMap, vUv).rgb + c * uK, 1.0); }`,
      { uMap: { value: null }, uSmall: { value: null }, uInv: { value: new THREE.Vector2() }, uK: { value: 1 } },
    );
    this.final = new Pass(
      `uniform sampler2D uMap, uBloom; uniform float uExposure, uGlow, uLuma; ${ACES}
      void main() { vec3 c = texture(uMap, vUv).rgb + texture(uBloom, vUv).rgb * uGlow;
        vec2 q = vUv - 0.5; c *= 1.0 - 0.32 * dot(q, q);
        c = srgb(aces(max(c, 0.0)));
        // un grain d'un demi-niveau casse les paliers dans le ciel
        c += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
        o = vec4(c, mix(1.0, dot(c, vec3(0.299, 0.587, 0.114)), uLuma)); }`,
      { uMap: { value: null }, uBloom: { value: this.black }, uExposure: this.exposure, uGlow: { value: 0 }, uLuma: { value: 0 } },
    );
    this.fxaa = new Pass(
      `uniform sampler2D uMap; uniform vec2 uInv; uniform float uSharp;
      void main() {
        vec4 m = textureLod(uMap, vUv, 0.0);
        float n = textureLod(uMap, vUv + vec2(0.0, uInv.y), 0.0).a, s = textureLod(uMap, vUv - vec2(0.0, uInv.y), 0.0).a, e = textureLod(uMap, vUv + vec2(uInv.x, 0.0), 0.0).a, w = textureLod(uMap, vUv - vec2(uInv.x, 0.0), 0.0).a;
        float hi = max(m.a, max(max(n, s), max(e, w))), lo = min(m.a, min(min(n, s), min(e, w))), c = hi - lo;
        // pas de bord ici : on garde le pixel, et on ravive le détail fin (grain de la route, crépi) que l'écran adoucit
        if (c < max(0.05, hi * 0.13)) { o = vec4(clamp(m.rgb * (1.0 + uSharp * (m.a - 0.25 * (n + s + e + w)) / max(m.a, 0.06)), 0.0, 1.0), 1.0); return; }
        float nw = textureLod(uMap, vUv + vec2(-uInv.x, uInv.y), 0.0).a, ne = textureLod(uMap, vUv + uInv, 0.0).a, sw = textureLod(uMap, vUv - uInv, 0.0).a, se = textureLod(uMap, vUv + vec2(uInv.x, -uInv.y), 0.0).a;
        float soft = clamp(abs((2.0 * (n + s + e + w) + nw + ne + sw + se) / 12.0 - m.a) / c, 0.0, 1.0); soft = soft * soft * (3.0 - 2.0 * soft); soft *= soft * 0.4; // peu de flou : le lissage suit les bords, il n'étale pas les textures
        float hz = abs(n + s - 2.0 * m.a) * 2.0 + abs(ne + se - 2.0 * e) + abs(nw + sw - 2.0 * w), vt = abs(e + w - 2.0 * m.a) * 2.0 + abs(ne + nw - 2.0 * n) + abs(se + sw - 2.0 * s);
        bool flat_ = hz >= vt; float a = flat_ ? n : e, b = flat_ ? s : w; float ga = abs(a - m.a), gb = abs(b - m.a);
        float step_ = flat_ ? uInv.y : uInv.x; float opp = a; float g = ga; if (gb > ga) { step_ = -step_; opp = b; g = gb; }
        vec2 uv = vUv; if (flat_) uv.y += step_ * 0.5; else uv.x += step_ * 0.5;
        vec2 d = flat_ ? vec2(uInv.x, 0.0) : vec2(0.0, uInv.y); float edge = (m.a + opp) * 0.5; float th = g * 0.25;
        float K[7]; K[0] = 1.0; K[1] = 1.5; K[2] = 2.0; K[3] = 2.0; K[4] = 2.0; K[5] = 4.0; K[6] = 8.0;
        vec2 pu = uv + d, nu = uv - d; float pd = textureLod(uMap, pu, 0.0).a - edge, nd = textureLod(uMap, nu, 0.0).a - edge;
        for (int i = 1; i < 7 && abs(pd) < th; i++) { pu += d * K[i]; pd = textureLod(uMap, pu, 0.0).a - edge; }
        for (int i = 1; i < 7 && abs(nd) < th; i++) { nu -= d * K[i]; nd = textureLod(uMap, nu, 0.0).a - edge; }
        float dp = flat_ ? pu.x - vUv.x : pu.y - vUv.y, dn = flat_ ? vUv.x - nu.x : vUv.y - nu.y; float near_ = min(dp, dn); bool sg = (dp <= dn ? pd : nd) >= 0.0;
        float eb = sg == (m.a - edge >= 0.0) ? 0.0 : 0.5 - near_ / (dp + dn);
        float k = max(soft, eb); vec2 q = vUv; if (flat_) q.y += step_ * k; else q.x += step_ * k;
        o = vec4(textureLod(uMap, q, 0.0).rgb, 1.0);
      }`,
      { uMap: { value: null }, uInv: { value: new THREE.Vector2() }, uSharp: { value: 0.6 } },
    );
    this.copy = new Pass(`uniform sampler2D uMap; uniform float uExposure; ${ACES} void main() { o = vec4(srgb(aces(max(texture(uMap, vUv).rgb, 0.0))), 1.0); }`, { uMap: { value: null }, uExposure: this.exposure });
  }

  /** Exécute un dessin sans parcourir le décor immobile. */
  private without(f: () => void): void {
    const o = this.still;
    if (!o?.visible) return f();
    o.visible = false;
    f();
    o.visible = true;
  }

  /** Cible de la scène avant toute retouche (réservé aux essais). */
  get targets(): { hdr: THREE.WebGLRenderTarget | null; mid: THREE.WebGLRenderTarget | null; ao: THREE.WebGLRenderTarget | null } {
    return { hdr: this.hdr, mid: this.mid, ao: this.aoA };
  }

  private size(w: number, h: number): void {
    const o = this.options;
    const k = `${w}x${h}:${o.samples}:${o.ao > 0}:${o.bloom}:${o.fxaa}:${o.light}:${o.thin}`;
    if (k === this.key) return;
    this.key = k;
    for (const t of [this.hdr, this.mid, this.dist, this.half, this.aoA, this.aoB, this.ldr, ...this.down, ...this.up]) {
      t?.depthTexture?.dispose();
      t?.dispose();
    }
    const real = this.r.extensions.has('EXT_color_buffer_float');
    // rouge, vert et bleu sur 11, 11 et 10 bits : même plage de lumière, sans la transparence, dont ces images ne se servent pas
    const slim: THREE.RenderTargetOptions = o.thin && real ? { type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat } : {};
    const z = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    z.minFilter = z.magFilter = THREE.NearestFilter;
    this.hdr = target(w, h, { ...slim, depthBuffer: true, depthTexture: z, samples: o.samples });
    this.mid = target(w, h, { ...slim, depthBuffer: true, depthTexture: z });
    // sans tampons flottants complets (vieux téléphones), des demi-flottants font l'affaire
    const one = { type: real && !o.thin ? THREE.FloatType : THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter } as const;
    this.dist = target(w, h, one);
    const [hw, hh] = [Math.ceil(w / 2), Math.ceil(h / 2)];
    this.half = target(hw, hh, one);
    const eight = { type: THREE.UnsignedByteType, format: THREE.RedFormat } as const;
    this.aoA = o.ao ? target(hw, hh, eight) : null;
    this.aoB = o.ao ? target(hw, hh, eight) : null;
    this.ldr = o.fxaa ? target(w, h, { type: THREE.UnsignedByteType }) : null;
    this.down = [];
    this.up = [];
    const levels = o.light ? LEVELS - 1 : LEVELS;
    if (o.bloom) for (let i = 0, [a, b] = o.light ? [Math.ceil(w / 4), Math.ceil(h / 4)] : [hw, hh]; i < levels && a > 4 && b > 4; i++, a = Math.ceil(a / 2), b = Math.ceil(b / 2)) {
      this.down.push(target(a, b, slim));
      if (i < levels - 1) this.up.push(target(a, b, slim));
    }
    this.up.length = Math.max(0, this.down.length - 1);
  }

  /** Prépare les matières de la scène, ou d'un seul de ses objets, telles qu'elles serviront à l'image. */
  prepare(scene: THREE.Scene, cam: THREE.PerspectiveCamera, only?: THREE.Object3D): void {
    const { r } = this;
    // vitre, pluie, pièce estompée, vues des deux côtés : un seul passage. En deux, three.js refait la recette de la matière deux fois par objet et par image
    (only ?? scene).traverse((o) => {
      const m = (o as THREE.Mesh).material;
      for (const q of m ? (Array.isArray(m) ? m : [m]) : []) if (q.transparent && q.side === THREE.DoubleSide) q.forceSinglePass = true;
    });
    this.size(...this.inner(r.getDrawingBufferSize(new THREE.Vector2())));
    const mask = cam.layers.mask;
    cam.layers.disable(LATE);
    r.setRenderTarget(this.hdr);
    if (only) {
      // hors de la scène le temps du calcul : ses propres lampes seraient sinon comptées deux fois
      const home = only.parent;
      only.removeFromParent();
      r.compile(only, cam, scene);
      home?.add(only);
    } else r.compile(scene, cam);
    r.setRenderTarget(null);
    cam.layers.mask = mask;
  }

  /**
   * Avant la première image : toutes les matières sont confiées d'un coup à la carte graphique, qui les compile en parallèle. La page reste vivante et
   * annonce l'avancement, au lieu de se figer le temps de la première image.
   */
  async warm(scene: THREE.Scene, cam: THREE.PerspectiveCamera, tell: (done: number, of: number) => void): Promise<void> {
    const { r } = this;
    this.prepare(scene, cam);
    const list = [...(r.info.programs ?? [])] as unknown as { isReady(): boolean }[];
    for (const t0 = performance.now(); performance.now() - t0 < 90000; ) {
      const n = list.reduce((k, p) => k + (p.isReady() ? 1 : 0), 0);
      tell(n, list.length);
      if (n === list.length) return;
      await new Promise((f) => setTimeout(f, 80));
    }
  }

  private inner(v: THREE.Vector2): [number, number] {
    return [Math.max(1, Math.round(v.x * this.scale)), Math.max(1, Math.round(v.y * this.scale))];
  }
  private readonly whole = new THREE.Vector2();
  /** Une image complète, de la scène à l'écran. */
  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera): void {
    const { r, shared: s } = this;
    const v = r.getDrawingBufferSize(this.whole);
    const [w, h] = this.inner(v);
    this.size(w, h);
    const hdr = this.hdr!;
    const mid = this.mid!;
    const e = cam.projectionMatrix.elements;
    s.uRay.value.set(1 / e[0], 1 / e[5], e[8] / e[0], e[9] / e[5]);
    s.uSize.value.set(w, h);
    // ------------------------------------------------ la scène, sans plafond de lumière
    cam.layers.disable(LATE);
    r.setRenderTarget(hdr);
    r.render(scene, cam);
    // ------------------------------------------------ distance de chaque pixel
    this.zPass.u.uDepth.value = hdr.depthTexture;
    (this.zPass.u.uZ.value as THREE.Vector2).set(e[14], e[10]);
    blit(r, this.zPass, this.dist);
    s.uDist.value = this.dist!.texture;
    const o = this.options;
    if (o.ao || this.air?.busy?.()) blit(r, this.halfPass, this.half);
    if (o.ao) {
      const u = this.aoPass.u;
      u.uHalf.value = this.half!.texture;
      (u.uInv.value as THREE.Vector2).set(1 / this.half!.width, 1 / this.half!.height);
      u.uProj.value = 0.5 * this.half!.height * e[5];
      u.uTaps.value = o.ao > 1 ? 16 : 8;
      blit(r, this.aoPass, this.aoA);
      const b = this.blurPass.u;
      b.uWide.value = o.ao > 1 ? 4 : 2;
      b.uHalf.value = this.half!.texture;
      b.uAo.value = this.aoA!.texture;
      (b.uDir.value as THREE.Vector2).set(1, 0);
      blit(r, this.blurPass, this.aoB);
      b.uAo.value = this.aoB!.texture;
      (b.uDir.value as THREE.Vector2).set(0, 1);
      blit(r, this.blurPass, this.aoA);
    }
    this.air?.before?.(r, this.half!);
    // ------------------------------------------------ composition : creux assombris, puis air entre l'œil et le décor
    this.composer.u.uMap.value = hdr.texture;
    this.composer.u.uAo.value = o.ao ? this.aoA!.texture : this.white;
    this.composer.u.uHalf.value = this.half!.texture;
    this.composer.u.uPower.value = o.ao ? this.aoPower : 0;
    blit(r, this.composer, mid);
    // ------------------------------------------------ eau, pluie, particules : devant et derrière le décor déjà fait
    s.uScene.value = hdr.texture;
    const bg = scene.background;
    const auto = r.autoClear;
    const sh = r.shadowMap.autoUpdate;
    r.autoClear = r.shadowMap.autoUpdate = false;
    scene.background = null;
    const mask = cam.layers.mask;
    cam.layers.set(LATE);
    r.setRenderTarget(mid);
    this.without(() => r.render(scene, cam));
    cam.layers.mask = mask;
    scene.background = bg;
    r.autoClear = auto;
    r.shadowMap.autoUpdate = sh;
    // ------------------------------------------------ éclat
    const f = this.final.u;
    f.uMap.value = mid.texture;
    f.uGlow.value = 0;
    f.uBloom.value = this.black;
    if (o.bloom && this.down.length > 1) {
      const n = this.down.length;
      this.bright.u.uMap.value = mid.texture;
      const wide = o.light ? 2 : 1;
      (this.bright.u.uInv.value as THREE.Vector2).set(wide / w, wide / h);
      this.bright.u.uCut.value = 0.95 / this.exposure.value;
      blit(r, this.bright, this.down[0]);
      for (let i = 1; i < n; i++) {
        const a = this.down[i - 1];
        this.downPass.u.uMap.value = a.texture;
        (this.downPass.u.uInv.value as THREE.Vector2).set(1 / a.width, 1 / a.height);
        blit(r, this.downPass, this.down[i]);
      }
      let small = this.down[n - 1];
      for (let i = n - 2; i >= 0; i--) {
        const u = this.upPass.u;
        u.uMap.value = this.down[i].texture;
        u.uSmall.value = small.texture;
        (u.uInv.value as THREE.Vector2).set(1 / small.width, 1 / small.height);
        u.uK.value = 0.86;
        blit(r, this.upPass, this.up[i]);
        small = this.up[i];
      }
      f.uBloom.value = small.texture;
      f.uGlow.value = 0.11 * this.glow;
    }
    // ------------------------------------------------ courbe filmique, couleurs de l'écran
    f.uLuma.value = o.fxaa ? 1 : 0;
    if (o.fxaa) {
      blit(r, this.final, this.ldr);
      this.fxaa.u.uMap.value = this.ldr!.texture;
      (this.fxaa.u.uInv.value as THREE.Vector2).set(1 / w, 1 / h);
    }
    this.last = o.fxaa ? this.fxaa : this.final;
    if (!this.hold) this.show();
    r.setRenderTarget(null);
  }

  /** Une image finie attend de passer à l'écran. */
  get held(): boolean {
    return this.last !== null;
  }
  /** Montre l'image en attente : une seule passe, toujours aussi courte. */
  show(): void {
    if (!this.last) return;
    blit(this.r, this.last, null);
    this.last = null;
    this.r.setRenderTarget(null);
  }

  /** Petite cible de même sorte que celle de la scène, pour les répétitions (voir `rehearsal.ts`). */
  sample(side: number): THREE.WebGLRenderTarget {
    this.size(...this.inner(this.r.getDrawingBufferSize(new THREE.Vector2())));
    const { type, format } = this.hdr!.texture;
    return target(side, side, { type, format: format as THREE.PixelFormat, depthBuffer: true });
  }

  /** Ajoute l'air (voile, brume) à une image annexe dessinée avec sa propre caméra : rétroviseurs. */
  through(from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, cam: THREE.PerspectiveCamera): void {
    if (!this.air) return this.veil(from, to);
    this.side ??= new Pass(
      `uniform sampler2D uMap; uniform highp sampler2D uDepth, uHalf; uniform vec4 uRay; uniform vec2 uZ; uniform mat4 uToWorld;
      ${this.air.glsl}
      void main() { ivec2 p = ivec2(gl_FragCoord.xy); float z = uZ.x / (texelFetch(uDepth, p, 0).r * 2.0 - 1.0 + uZ.y); vec3 d = vec3((vUv * 2.0 - 1.0) * uRay.xy + uRay.zw, -1.0);
        o = vec4(min(throughAir(texelFetch(uMap, p, 0).rgb, mat3(uToWorld) * d, z > 0.98 * uZ.x / (1.0 + uZ.y) ? 9000.0 : z), vec3(24.0)), 1.0); }`,
      { ...this.air.uniforms, uVolOn: { value: 0 }, uMap: { value: null }, uDepth: { value: null }, uHalf: { value: this.black }, uRay: { value: new THREE.Vector4() }, uZ: { value: new THREE.Vector2() }, uToWorld: { value: new THREE.Matrix4() } },
    );
    const u = this.side.u;
    const e = cam.projectionMatrix.elements;
    u.uMap.value = from.texture;
    u.uDepth.value = from.depthTexture;
    (u.uRay.value as THREE.Vector4).set(1 / e[0], 1 / e[5], 0, 0);
    (u.uZ.value as THREE.Vector2).set(e[14], e[10]);
    (u.uToWorld.value as THREE.Matrix4).copy(cam.matrixWorld);
    blit(this.r, this.side, to);
    this.r.setRenderTarget(null);
  }
  private side: Pass | null = null;

  /** Recopie une image annexe (réflexion) en épargnant les valeurs folles, avant ses versions réduites. */
  veil(from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget): void {
    this.plain.u.uMap.value = from.texture;
    blit(this.r, this.plain, to);
    this.r.setRenderTarget(null);
  }
  private readonly plain = new Pass('uniform sampler2D uMap; void main() { vec3 c = texture(uMap, vUv).rgb; if (!(c.r + c.g + c.b < 1e6)) c = vec3(0.0); o = vec4(min(c, vec3(24.0)), 1.0); }', { uMap: { value: null } });

  /** Affiche une petite image de scène (fenêtre moteur) à sa place sur l'écran. Rectangle en pixels de page, depuis le bas à gauche. */
  present(t: THREE.WebGLRenderTarget, x: number, y: number, w: number, h: number): void {
    const { r } = this;
    const s = new THREE.Vector2();
    r.getSize(s);
    this.copy.u.uMap.value = t.texture;
    r.setRenderTarget(null);
    r.setViewport(x, y, w, h);
    r.setScissor(x, y, w, h);
    r.setScissorTest(true);
    blit(r, this.copy, null);
    r.setScissorTest(false);
    r.setViewport(0, 0, s.x, s.y);
  }

  /** La passe de composition est fabriquée quand on connaît l'air (brume, diffusion) à y mettre. */
  private get composer(): Pass {
    if (this.compose) return this.compose;
    const air = this.air ?? { glsl: 'vec3 throughAir(vec3 c, vec3 d, float z) { return c; }', uniforms: {} };
    this.compose = new Pass(
      `uniform sampler2D uMap, uAo; uniform highp sampler2D uDist, uHalf; uniform vec4 uRay; uniform float uPower; uniform mat4 uToWorld;
      ${air.glsl}
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy); vec3 c = texelFetch(uMap, p, 0).rgb; float z = texelFetch(uDist, p, 0).r;
        // un seul pixel sans valeur se répandrait en tache dans le halo des lumières vives
        if (!(c.r + c.g + c.b < 1e6)) c = vec3(0.0);
        // l'occlusion est à demi-définition : on ne mélange que les voisins à la même distance
        if (uPower > 0.0 && z < 600.0) {
          ivec2 q = (p - 1) / 2, m = textureSize(uHalf, 0) - 1; vec2 f = fract((vec2(p) - 0.5) * 0.5); float a = 0.0, w = 0.0;
          for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { ivec2 k = clamp(q + ivec2(i, j), ivec2(0), m); float e = (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y) + 0.02;
            e /= 1.0 + 60.0 * abs(texelFetch(uHalf, k, 0).r - z) / (z + 0.05); a += texelFetch(uAo, k, 0).r * e; w += e; }
          a = mix(1.0, a / w, uPower);
          // le soleil direct n'est pas caché par les creux : on épargne les zones vives
          float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); a = mix(a, 1.0, 0.55 * smoothstep(0.25, 1.1, l));
          c *= mix(vec3(a), vec3(1.0), 0.16 * clamp(c / (l + 1e-3), 0.0, 1.0));
        }
        vec3 d = vec3((vUv * 2.0 - 1.0) * uRay.xy + uRay.zw, -1.0);
        o = vec4(throughAir(c, mat3(uToWorld) * d, z), 1.0);
      }`,
      { uMap: { value: null }, uAo: { value: this.white }, uDist: this.shared.uDist, uHalf: { value: null }, uRay: this.shared.uRay, uPower: { value: 1 }, uToWorld: this.toWorld, ...air.uniforms },
    );
    return this.compose;
  }
  /** Repère de la caméra → monde (à tenir à jour avant `render`). */
  readonly toWorld = { value: new THREE.Matrix4() };
}
