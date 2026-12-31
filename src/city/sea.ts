import * as THREE from 'three';
import { AIR_READ, type Air } from '../render/air';
import type { Atmosphere } from '../render/atmosphere';
import { DOME_UV, type Clouds } from '../render/clouds';
import { LATE, MIRROR, VIEW } from '../render/hdr';
import { Pass, blit, target } from '../render/pipeline';
import { WET, WET_READ } from '../render/wet';
import { SEA_Y } from './site';
import { WAVES_GLSL } from './waves';

/** Côté (m) du carreau de vaguelettes, qui se raccorde à lui-même. */
const TILE = 12;

/** Vaguelettes : vagues courtes dont la longueur tombe juste dans le carreau, chacune à sa vitesse physique. */
function ripplet(): string {
  const out: string[] = [];
  let s = 7;
  const rnd = (): number => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 26; i++) {
    // de 6 m à 45 cm ; plutôt dans le sens du vent
    const n = 2 + 24 * Math.pow(i / 25, 1.6);
    const a = (rnd() - 0.5) * 2.6;
    const [x, y] = [Math.round(n * Math.cos(a)), Math.round(n * Math.sin(a))];
    const k = (2 * Math.PI * Math.hypot(x, y)) / TILE;
    const w = Math.sqrt(9.81 * k + 7.4e-5 * k ** 3);
    out.push(`vec4(${x.toFixed(1)}, ${y.toFixed(1)}, ${w.toFixed(4)}, ${(rnd() * 6.283).toFixed(3)})`, `vec4(${(0.034 / (1 + 0.055 * k * k)).toFixed(5)}, 0.0, 0.0, 0.0)`);
  }
  return out.join(', ');
}
const RIPPLETS = /* glsl */ `
uniform float uT, uSea;
const vec4 R[52] = vec4[52](${ripplet()});
/** Hauteur et pente des vaguelettes au point q du carreau (0 à 1). */
vec3 ripplets(vec2 q) { vec3 s = vec3(0.0); for (int i = 0; i < 26; i++) { vec4 a = R[2 * i]; float f = 6.2831853 * dot(a.xy, q) - a.z * uT + a.w, m = R[2 * i + 1].x; s += vec3(a.xy * ${((2 * Math.PI) / TILE).toFixed(6)} * m * cos(f), m * sin(f)); } return s * (0.7 + 0.45 * uSea); }`;

/**
 * La mer. Le maillage suit la caméra, serré près d'elle, large au loin. Chaque pixel mélange ce que l'eau reflète (réflexion plane) et ce qu'on voit
 * au travers : le fond, dévié par la réfraction, teinté par la hauteur d'eau, et éclairé par les caustiques, c'est-à-dire la lumière du soleil
 * que les vaguelettes concentrent en filets.
 */
export class Sea {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly slopes = target(256, 256, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 });
  private readonly light = target(256, 256, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  private readonly ripple: Pass;
  private readonly caustic = new THREE.Scene();
  private readonly flat = new THREE.OrthographicCamera();
  readonly t = { value: 0 };
  /** Force de la mer : 1 par beau temps, plus de 2 dans l'orage. */
  readonly state = { value: 1 };
  /** Caustiques et vaguelettes recalculées (qualité). */
  fine = true;
  private readonly center = { value: new THREE.Vector3() };
  private readonly toWorld: { value: THREE.Matrix4 };

  constructor(private readonly r: THREE.WebGLRenderer, air: Air, sky: Atmosphere, clouds: Clouds, dim: { value: number }) {
    this.toWorld = air.pipeline.toWorld;
    this.slopes.texture.anisotropy = 4;
    this.ripple = new Pass(`${RIPPLETS} void main() { o = vec4(ripplets(vUv), 1.0); }`, { uT: this.t, uSea: this.state });
    // caustiques : une grille de rayons de soleil est déviée par la surface ; là où les mailles se resserrent, la lumière se concentre
    const n = 150;
    const g = new THREE.PlaneGeometry(1.3, 1.3, n, n).translate(0.5, 0.5, 0);
    const rays = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        uniforms: { uT: this.t, uSea: this.state },
        // indice de l'eau 1,33 : un rayon tourne d'un quart de la pente ; fond de référence à 1,7 m
        vertexShader: `${RIPPLETS} varying vec2 vA, vB; void main() { vec2 p = position.xy; vA = p; vB = p - ripplets(p).xy * ${((0.25 * 2.6) / TILE).toFixed(6)}; gl_Position = vec4(vB * 2.0 - 1.0, 0.0, 1.0); }`,
        fragmentShader: `varying vec2 vA, vB; void main() { float a = length(cross(vec3(dFdx(vA), 0.0), vec3(dFdy(vA), 0.0))), b = length(cross(vec3(dFdx(vB), 0.0), vec3(dFdy(vB), 0.0))); gl_FragColor = vec4(vec3(min(a / max(b, 1e-9), 9.0)), 1.0); }`,
      }),
    );
    rays.frustumCulled = false;
    this.caustic.add(rays);

    // ------------------------------------------------ surface : anneaux autour de la caméra
    const [rings, sectors] = [104, 168];
    const pos = new Float32Array((rings + 1) * (sectors + 1) * 3);
    for (let i = 0; i <= rings; i++) {
      const d = i === 0 ? 0 : 0.45 * Math.pow(1.0965, i);
      for (let j = 0; j <= sectors; j++) {
        const a = (j / sectors) * 2 * Math.PI;
        const k = 3 * (i * (sectors + 1) + j);
        pos[k] = Math.cos(a) * d;
        pos[k + 1] = Math.max(d * 0.0965, d * ((2 * Math.PI) / sectors)); // écart entre deux points
        pos[k + 2] = Math.sin(a) * d;
      }
    }
    const idx: number[] = [];
    for (let i = 0; i < rings; i++) for (let j = 0; j < sectors; j++) {
      const a = i * (sectors + 1) + j;
      const b = a + sectors + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      uniforms: {
        ...air.uniforms, ...sky.uniforms, ...clouds.uniforms, ...WET, ...VIEW, uToWorld: this.toWorld, uT: this.t, uSea: this.state, uDim: dim, uCenter: this.center,
        uSlopes: { value: this.slopes.texture }, uCaustic: { value: this.light.texture },
      },
      vertexShader: /* glsl */ `
        uniform vec3 uCenter; uniform float uT, uSea; varying vec3 vP; varying vec2 vB; varying float vFold, vUp; ${WAVES_GLSL}
        void main() {
          vec2 p = uCenter.xz + position.xz; p.x = min(p.x, -574.6); float s = uSea * seaCalm(p, uSea); vec3 k;
          vec3 o = gerstner(p, uT, s, position.y, k); vP = vec3(p.x + o.x, ${SEA_Y.toFixed(3)} + o.y + swash(p.y, uT, uSea) * exp(-max(-606.0 - p.x, 0.0) * 0.03), p.y + o.z); vP.x = min(vP.x, -574.6);
          vB = p; vFold = k.y; vUp = o.y / max(0.5 * uSea, 0.1); gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform highp sampler2D uDist; uniform sampler2D uScene, uSlopes, uCaustic, uDomeA, uDomeB; uniform float uDomeMix; uniform vec2 uSize; uniform vec4 uRay; uniform mat4 uToWorld; uniform float uT, uSea, uDim;
        varying vec3 vP; varying vec2 vB; varying float vFold, vUp;
        ${AIR_READ}
        ${WET_READ}
        ${DOME_UV}
        ${WAVES_GLSL}
        float h2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
        /** Mousse : bulles qui s'ouvrent en dentelle quand elle se dissipe. */
        float lace(vec2 p) { float a = n2(p * 1.3 + uT * 0.05), b = n2(p * 4.1 - uT * 0.11), c = n2(p * 11.0); return a * 0.45 + b * 0.35 + c * 0.2; }
        vec3 heaven(vec3 d) { d = normalize(vec3(d.x, max(d.y, 0.004), d.z)); vec4 k = mix(textureLod(uDomeA, domeUv(d), 0.0), textureLod(uDomeB, domeUv(d), 0.0), uDomeMix); return skyAt(d) * k.a + k.rgb; }
        void main() {
          vec3 V = vP - uCam; float D = length(V); V /= D;
          vec2 uv = gl_FragCoord.xy / uSize; float cosv = max(dot(V, normalize(mat3(uToWorld) * vec3(0.0, 0.0, -1.0))), 0.05), zw = D * cosv;
          float px = D / uSize.y * 1.2;
          // ------------------------------------------------ pente : grandes vagues, puis vaguelettes à deux échelles
          float s = uSea * seaCalm(vB, uSea); vec3 k; gerstner(vB, uT, s, px / max(-V.y, 0.03), k);
          vec2 r1 = texture2D(uSlopes, vB / ${TILE.toFixed(1)}).xy, r2 = texture2D(uSlopes, mat2(0.8, 0.6, -0.6, 0.8) * vB / 41.0 + 0.37).xy, far = vec2(0.0);
          float shoal = smoothstep(0.02, 0.5, bedDepth(vB)); vec2 fine = (r1 * 0.62 + r2 * 0.55) * (0.35 + 0.65 * shoal);
          vec3 N = normalize(vec3(-k.x, 1.0 - k.y, -k.z) + vec3(-fine.x, 0.0, -fine.y)); if (dot(N, V) > -0.02) N = normalize(N - V * (dot(N, V) + 0.02));
          float NV = max(-dot(N, V), 0.0);
          // ------------------------------------------------ au travers : le fond dévié, assombri et verdi par l'eau
          float z0 = texelFetch(uDist, ivec2(gl_FragCoord.xy), 0).r, thick = (z0 - zw) / cosv;
          vec2 q = uv + N.xz * vec2(1.0, -1.0) * 0.055 * clamp(thick * 0.5, 0.0, 1.0) / (1.0 + D * 0.02); q = clamp(q, vec2(0.001), vec2(0.999));
          float z1 = textureLod(uDist, q, 0.0).r; if (z1 < zw) { q = uv; z1 = z0; }
          vec3 ray = mat3(uToWorld) * vec3((q * 2.0 - 1.0) * uRay.xy + uRay.zw, -1.0); vec3 B = uCam + ray * z1; float path = max((z1 - zw) / cosv, 0.0), deep = clamp(${SEA_Y.toFixed(2)} - B.y, 0.0, 30.0);
          vec3 bed = min(textureLod(uScene, q, 0.0).rgb, vec3(20.0));
          vec3 sig = vec3(0.46, 0.105, 0.085) * (1.0 + 0.6 * smoothstep(1.4, 2.4, uSea));
          // caustiques : on remonte le rayon de soleil du fond jusqu'à la surface
          vec2 c = B.xz + uSunDir.xz / max(uSunDir.y, 0.2) * deep * 0.72; float sharp = smoothstep(0.03, 0.7, deep) * exp(-deep * 0.16);
          float net = mix(texture2D(uCaustic, c / ${TILE.toFixed(1)}).r, texture2D(uCaustic, mat2(0.8, -0.6, 0.6, 0.8) * c / 17.3 + 0.21).r, 0.42);
          float sunny = clamp(dot(uSunLight, vec3(0.33)) * 0.3, 0.0, 1.0); bed *= mix(1.0, 0.45 + 0.62 * net, sharp * sunny * step(z1, 4000.0));
          vec3 through = exp(-sig * (path + deep * 0.9));
          vec3 lit = uSunLight * max(uSunDir.y, 0.05) * 0.32 + uSkyLight * 2.6; vec3 body = vec3(0.010, 0.055, 0.062) * lit;
          // sable remué près du bord et sous l'orage
          body = mix(body, vec3(0.10, 0.105, 0.075) * lit, 0.55 * (1.0 - smoothstep(0.3, 2.2, bedDepth(vB))) + 0.25 * smoothstep(1.4, 2.4, uSea));
          vec3 under = bed * through + body * (1.0 - exp(-sig * path * 1.7));
          // lumière qui traverse le haut des vagues, face au soleil
          float back = pow(clamp(dot(V, normalize(uSunDir + vec3(0.0, -0.25, 0.0))), 0.0, 1.0), 3.0) + 0.12; under += uSunLight * vec3(0.012, 0.085, 0.068) * back * clamp(vUp * 0.9 + 0.12, 0.0, 1.4) * (0.4 + 0.6 * NV) * smoothstep(0.4, 2.0, bedDepth(vB) + 0.5);
          // ------------------------------------------------ reflet : la scène retournée, sinon le ciel
          float F = 0.02 + 0.98 * pow(1.0 - NV, 5.0) * (1.0 - 0.35 * smoothstep(60.0, 700.0, D)); vec3 R = reflect(V, N); R.y = abs(R.y);
          vec3 sky = heaven(R); vec4 pl = planarAt(vec3(vP.x, ${SEA_Y.toFixed(2)}, vP.z), N.xz * vec2(0.11, -0.16) * (1.0 - 0.6 * smoothstep(40.0, 400.0, D)), clamp(1.2 + D * 0.004, 0.0, 3.0)); sky = mix(sky, pl.rgb, pl.a);
          // éclats de soleil
          vec3 H = normalize(uSunDir - V); float nh = max(dot(N, H), 0.0), al = 0.0016 + 0.0065 * smoothstep(20.0, 900.0, D) + 0.003 * uSea, dn = nh * nh * (al - 1.0) + 1.0;
          vec3 glint = uSunLight * (0.02 + 0.98 * pow(1.0 - max(dot(H, uSunDir), 0.0), 5.0)) * min(al / (3.1416 * dn * dn), 900.0) * 0.25 / max(0.35, NV + 0.3) * smoothstep(0.0, 0.06, uSunDir.y);
          vec3 col = under * (1.0 - F) + sky * F + min(glint, vec3(40.0));
          // ------------------------------------------------ écume : crêtes qui se referment, bord de plage, pied des piles
          float L = lace(vB), beach = step(vB.y, -236.0), d = -575.0 - vB.x;
          float crest = smoothstep(0.30, 0.62, vFold + 0.10 * uSea - 0.05 + (L - 0.5) * 0.35) * smoothstep(0.9, 1.6, uSea + 0.25);
          float lines = 0.0; for (int i = 0; i < 3; i++) { float u = fract(uT * 0.045 + float(i) * 0.333 + 0.12 * n2(vec2(vB.y * 0.018, float(i) * 7.0))), at = mix(88.0, 42.0, u); float w = d - at - 5.0 * (n2(vec2(vB.y * 0.045 + float(i) * 13.0, uT * 0.05)) - 0.5); lines += smoothstep(0.0, 1.1, w + 1.1) * exp(-max(w, 0.0) * mix(0.9, 0.24, u)) * smoothstep(0.0, 0.35, u) * step(-1.1, w); }
          float edge = exp(-thick * 7.0) * step(z0, 4000.0) * smoothstep(0.0, 0.02, thick);
          float foam = clamp(smoothstep(0.42, 0.75, L + 0.42 * (crest + beach * lines * (0.45 + 0.4 * uSea)) + 0.3 * edge - 0.16) * clamp(1.6 * crest + 1.3 * beach * lines + edge, 0.0, 1.0), 0.0, 0.92);
          col = mix(col, vec3(0.82, 0.86, 0.87) * (uSunLight * max(uSunDir.y, 0.05) * 0.3 + uSkyLight * 1.0), foam);
          col *= 1.0 - 0.6 * uDim;
          vec4 a = airTo(V, D, false); col = col * a.a + a.rgb;
          gl_FragColor = vec4(col, smoothstep(0.0, 0.05, thick));
        }`,
      transparent: true,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, m);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 1; // avant la pluie, la fumée et les halos
    this.mesh.layers.set(LATE);
    // dans les rétroviseurs, une nappe toute simple suffit
    this.plain = new THREE.Mesh(
      new THREE.PlaneGeometry(6000, 12000).rotateX(-Math.PI / 2).translate(-575 - 3000, SEA_Y, 0),
      new THREE.ShaderMaterial({
        uniforms: { ...air.uniforms, ...sky.uniforms },
        vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec3 vP; ${AIR_READ} void main() { vec3 V = normalize(vP - cameraPosition); float F = 0.02 + 0.7 * pow(1.0 - abs(V.y), 5.0); gl_FragColor = vec4(mix((uSunLight * 0.3 + uSkyLight * 2.0) * vec3(0.012, 0.06, 0.066), mix(skyAt(vec3(V.x, abs(V.y) + 0.06, V.z)), uGrey.rgb, uGrey.a), F), 1.0); }`,
      }),
    );
    this.plain.matrixAutoUpdate = false;
    this.plain.layers.set(MIRROR);
  }
  readonly plain: THREE.Mesh;

  /** Distance de la caméra à l'eau visible (m, à peu près) : au-delà de `near`, rien à recalculer. */
  update(dt: number, cam: THREE.Camera, wind: number): void {
    this.t.value = (this.t.value + dt) % 3600;
    const goal = 0.75 + 0.115 * wind;
    this.state.value += (goal - this.state.value) * Math.min(1, dt * 0.25);
    this.center.value.setFromMatrixPosition(cam.matrixWorld);
    // rien à dessiner quand on lui tourne le dos
    this.cone.setFromProjectionMatrix(this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    this.mesh.visible = this.center.value.x < 400 && this.cone.intersectsBox(WATER);
    if (!this.mesh.visible || this.center.value.x > -380 || (this.drawn && (!this.fine || ++this.count % this.every))) return;
    this.drawn = true;
    const { r } = this;
    const old = r.getRenderTarget();
    const [auto, sh] = [r.autoClear, r.shadowMap.autoUpdate];
    blit(r, this.ripple, this.slopes);
    r.autoClear = true;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.light);
    r.render(this.caustic, this.flat);
    r.setRenderTarget(old);
    r.autoClear = auto;
    r.shadowMap.autoUpdate = sh;
  }
  private drawn = false;
  private count = 0;
  /** Vaguelettes et reflets du fond refaits une image sur n. */
  every = 1;
  private readonly cone = new THREE.Frustum();
  private readonly pv = new THREE.Matrix4();
}
/** Toute la mer, crêtes comprises. */
const WATER = new THREE.Box3(new THREE.Vector3(-9000, SEA_Y - 4, -9000), new THREE.Vector3(-574, SEA_Y + 5, 9000));
