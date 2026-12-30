import * as THREE from 'three';
import type { Harness } from '../sim/harness';
import { AIR_READ, type Air } from './air';
import { LATE, VIEW } from './hdr';
import type { SeeThrough } from './seeThrough';
import { BEADS, WET, WET_READ } from './wet';

/** Débattement des balais (rad), de la position de repos, presque couchés, à la verticale. */
const [A0, A1] = [-0.36, 1.56];

/**
 * Repère posé sur un pare-brise : origine en bas au milieu, u vers le haut de la pente, z vers la droite, h perpendiculaire au verre ;
 * pivots des deux balais opposés, qui se rejoignent au milieu quand ils sont au repos, et rayons balayés.
 */
interface Pane {
  O: THREE.Vector3;
  U: THREE.Vector3;
  N: THREE.Vector3;
  u: number;
  z: number;
  R0: number;
  R1: number;
}
/** Relevé sur le verre lui-même : pente au milieu, largeur en bas, place pour les balais. */
function paneOf(pts: THREE.Vector3[]): Pane {
  const wide = Math.max(...pts.map((p) => Math.abs(p.z)));
  const mid = pts.filter((p) => Math.abs(p.z) < 0.16 * wide);
  const low = mid.reduce((a, p) => (p.y < a.y ? p : a));
  const high = mid.reduce((a, p) => (p.y > a.y ? p : a));
  const O = new THREE.Vector3(low.x, low.y, 0);
  const H = Math.hypot(high.x - low.x, high.y - low.y);
  const U = new THREE.Vector3((high.x - low.x) / H, (high.y - low.y) / H, 0);
  const N = new THREE.Vector3(U.y, -U.x, 0);
  // demi-largeur à 8 cm du bas ; le bord du verre y remonte vers les montants
  const at = (p: THREE.Vector3): number => p.clone().sub(O).dot(U);
  const base = Math.max(...pts.filter((p) => at(p) < 0.2 * H + 0.05).map((p) => Math.abs(p.z)), 0.4);
  const z = Math.min(0.77 * base, 0.62);
  const edge = Math.min(...pts.filter((p) => Math.abs(Math.abs(p.z) - z) < 0.1 * wide).map(at), 0.3);
  const u = Math.max(edge, 0) + 0.035;
  return { O, U, N, u, z, R0: 0.075, R1: Math.max(0.3, Math.min(z * 1.02, H - u - 0.03)) };
}

/** Surface du verre : h(u, z), polynôme ajusté sur les sommets du modèle. */
class Curve {
  private c = [0, 0, 0, 0, 0, 0];
  private static basis(u: number, z: number): number[] {
    const q = z * z;
    return [1, u, u * u, q, q * u, q * q];
  }
  fit(pts: THREE.Vector3[]): void {
    const n = 6;
    const A = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
    for (const p of pts) {
      const b = Curve.basis(p.x, p.z);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) A[i][j] += b[i] * b[j];
        A[i][n] += b[i] * p.y;
      }
    }
    for (let i = 0; i < n; i++) A[i][i] += 1e-6;
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]];
      for (let r = 0; r < n; r++) {
        if (r === i) continue;
        const f = A[r][i] / A[i][i];
        for (let k = i; k <= n; k++) A[r][k] -= f * A[i][k];
      }
    }
    this.c = A.map((r, i) => r[n] / r[i]);
  }
  at(u: number, z: number): number {
    return Curve.basis(u, z).reduce((s, b, i) => s + b * this.c[i], 0);
  }
}

/** Un essuie-glace : bras et balai, dessinés à plat puis plaqués sur le verre à chaque image. */
interface Arm {
  side: 1 | -1;
  flat: Float32Array;
  geo: THREE.BufferGeometry;
}

/**
 * Pluie sur les vitres : gouttes qui grossissent, coulent (vers le haut quand on roule vite) et déforment ce qu'on voit au travers. Les balais,
 * menés par le moteur électrique de la voiture, effacent exactement la surface qu'ils parcourent.
 */
export class Windshield {
  private readonly arms: Arm[] = [];
  private readonly pane: Pane;
  private readonly curve = new Curve();
  private readonly films: THREE.Mesh[] = [];
  private readonly u;
  private readonly group = new THREE.Group();
  private slide = 0;
  private parked = 60;
  private age = 0;
  private drawn = -1;

  /** @param shift voiture d'origine : avancée de sa caisse (m), ses cotes sont connues ; `null` : cotes relevées sur le verre. */
  constructor(glass: THREE.Mesh, windows: THREE.Mesh[], old: THREE.Object3D[], root: THREE.Object3D, see: SeeThrough, air: Air, rubber: THREE.Material, adopt: (m: THREE.Mesh) => void, shift: number | null = 0) {
    for (const o of old) o.visible = false;
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    const local = inv.clone().multiply(glass.matrixWorld);
    const p = glass.geometry.getAttribute('position');
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < p.count; i++) {
      pts.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(local));
    }
    const { O, U, N, u: pu, z: pz, R0, R1 } = (this.pane = shift === null ? paneOf(pts) : { O: new THREE.Vector3(0.733 + shift, 0.435, 0), U: new THREE.Vector3(-0.9087, 0.4174, 0), N: new THREE.Vector3(0.4174, 0.9087, 0), u: 0.235, z: 0.555, R0: 0.075, R1: 0.565 });
    this.curve.fit(pts.map((q) => q.clone().sub(O)).map((v) => new THREE.Vector3(v.dot(U), v.dot(N), v.z)));
    this.u = {
      ...air.uniforms, ...WET, ...VIEW, uToWorld: air.pipeline.toWorld, uSkyMap: { value: null as THREE.Texture | null }, uSunDir: { value: new THREE.Vector3() },
      /** Angle de la manivelle, vitesse (rad/s), secondes depuis l'arrêt, secondes depuis le début de la pluie. */
      uWipe: { value: new THREE.Vector4(0, 4, 60, 0) }, uSlide: { value: 0 }, uFlow: { value: 0 }, uCarUp: { value: new THREE.Vector3(0, 1, 0) },
      uPane: { value: new THREE.Vector4(O.x, O.y, U.x, U.y) }, uPivot: { value: new THREE.Vector4(pu, pz, R0, R1) },
    };
    const film = (mesh: THREE.Mesh, wiped: boolean, M: THREE.Matrix4): void => {
      const m = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        clipping: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8,
        uniforms: { ...this.u, uLocal: { value: M } },
        defines: wiped ? { WIPED: '' } : {},
        vertexShader: `#include <clipping_planes_pars_vertex>
          uniform mat4 uLocal; varying vec3 vL; varying vec3 vP; varying vec3 vNl;
          void main() { vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); vL = (uLocal * vec4(position, 1.0)).xyz; vNl = mat3(uLocal) * normal; vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * mvPosition; ${'\n'}#include <clipping_planes_vertex>${'\n'} }`,
        fragmentShader: /* glsl */ `#include <clipping_planes_pars_fragment>
          uniform sampler2D uScene; uniform highp sampler2D uDist; uniform vec2 uSize; uniform vec4 uRay, uWipe, uPane, uPivot; uniform mat4 uToWorld; uniform float uSlide, uFlow; varying vec3 vL; varying vec3 vP; varying vec3 vNl;
          ${AIR_READ}
          ${WET_READ}
          ${BEADS}
          /** Secondes depuis que le balai est passé à cet endroit. */
          float since(vec2 p, float side) {
            vec2 d = vec2(uPivot.y - p.y * side, p.x - uPivot.x); float r = length(d), s = (atan(d.y, d.x) - (${A0.toFixed(3)})) / ${(A1 - A0).toFixed(3)};
            if (r < uPivot.z || r > uPivot.w || s < 0.0 || s > 1.0) return 1e4;
            float a = acos(1.0 - 2.0 * s), t = uWipe.x, last = t >= 6.28318 - a ? t - 6.28318 + a : t >= a ? t - a : t + a; return last / uWipe.y + uWipe.z;
          }
          /** Gouttes qui coulent dans des couloirs, avec leur traînée. */
          vec3 runs(vec2 p, float fill) {
            float w = 0.023, id = floor(p.y / w); vec4 h = beadHash(vec2(id, 7.0)); float L = 0.34 + 0.3 * h.x, t = (p.x + uSlide * (0.55 + 0.9 * h.y)) / L + h.z, k = floor(t); vec4 g = beadHash(vec2(id, k)); if (g.w > fill * 0.85) return vec3(0.0);
            float f = fract(t) - 0.5; float wob = 0.22 * sin(p.x * 34.0 + g.x * 6.0) + 0.12 * sin(p.x * 91.0 + g.y * 9.0); vec2 d = vec2(f * L, p.y - (id + 0.5 + wob + (g.x - 0.5) * 0.3) * w); float r = 0.0032 + 0.0026 * g.y, l = length(d * vec2(0.72, 1.0)) / r;
            if (l < 1.0) return vec3(d * vec2(0.72, 1.0) / r, smoothstep(1.0, 0.8, l));
            // derrière elle : un filet qui se rompt en perles
            float back = d.x * sign(uFlow + 1e-3); if (back < 0.0 || back > 0.15) return vec3(0.0); float th = r * 0.55 * (1.0 - back / 0.15), e = abs(d.y) / max(th, 1e-4); if (e > 1.0) return vec3(0.0); return vec3(0.0, d.y / max(th, 1e-4) * 0.7, 0.55 * smoothstep(1.0, 0.6, e));
          }
          void main() {
            #include <clipping_planes_fragment>
            #ifdef WIPED
              vec3 q = vL - vec3(uPane.xy, 0.0); vec2 p = vec2(dot(q, vec3(uPane.zw, 0.0)), vL.z); float age = min(uWipe.w, min(since(p, 1.0), since(p, -1.0)));
            #else
              vec3 a = abs(vNl); vec2 p = a.z > a.x ? vec2(vL.y, vL.x) : vec2(vL.y, vL.z); float age = uWipe.w;
            #endif
            float rain = uWet.y; if (uWipe.w <= 0.0) discard;
            float small = 1.0 - exp(-age * (0.12 + 1.5 * rain)), big = 1.0 - exp(-max(age - 0.35, 0.0) * (0.03 + 0.55 * rain));
            vec3 d = beads(p, 0.0105, small * 0.75, 3.0), e = beads(p + 0.31, 0.021, big * 0.6, 11.0), g = beads(p + 0.77, 0.037, big * 0.36, 23.0), s = runs(p, smoothstep(0.5, 6.0, age) * (0.25 + 0.75 * rain) * step(0.02, rain));
            if (e.z > 0.0) d = e; if (g.z > 0.0) d = g; if (s.z > 0.0) d = s; if (d.z <= 0.01) discard;
            // la goutte est une lentille : elle montre le paysage retourné
            vec2 uv = gl_FragCoord.xy / uSize; float D = length(vP - uCam); vec2 right = normalize(vec2(dFdx(p.y), dFdy(p.y)) + 1e-9), upv = normalize(vec2(dFdx(p.x), dFdy(p.x)) + 1e-9);
            vec2 off = -(right * d.y + upv * d.x) * 0.085 * (0.6 + 0.4 * d.z); vec2 v = clamp(uv + off * vec2(uSize.y / uSize.x, 1.0) * 1.6, 0.003, 0.997); float z = textureLod(uDist, v, 0.0).r; if (z < D * 0.95) { v = clamp(uv + off * 0.3, 0.003, 0.997); z = textureLod(uDist, v, 0.0).r; }
            vec3 c = min(textureLod(uScene, v, 0.0).rgb, vec3(12.0)); vec3 ray = mat3(uToWorld) * vec3((v * 2.0 - 1.0) * uRay.xy + uRay.zw, -1.0); float k = length(ray); vec4 a4 = vec4(0.0, 0.0, 0.0, 1.0); float m = exp(-uMist.x * z * k); c = c * m + (uSkyLight * 0.9) * (1.0 - m);
            float r2 = min(dot(d.xy, d.xy), 1.0); c *= mix(1.06, 0.5, r2 * r2); c += uSkyLight * 0.5 * smoothstep(0.5, 0.9, d.x) * r2;
            gl_FragColor = vec4(c, d.z * 0.94);
          }`,
      });
      m.clippingPlanes = see.clip(new THREE.Material()).clippingPlanes;
      const o = new THREE.Mesh(mesh.geometry, m);
      o.layers.set(LATE);
      o.renderOrder = 9;
      o.visible = false;
      mesh.add(o);
      this.films.push(o);
    };
    film(glass, true, local);
    for (const w of windows) film(w, false, inv.clone().multiply(w.matrixWorld));
    // ------------------------------------------------ balais
    for (const side of [1, -1] as const) {
      const v: number[] = [];
      const idx: number[] = [];
      // section posée le long du rayon : (rayon, travers, hauteur au-dessus du verre)
      const bar = (r0: number, r1: number, w0: number, w1: number, h0: number, h1: number, seg: number, off = 0, off1 = off): void => {
        const base = v.length / 3;
        for (let i = 0; i <= seg; i++) {
          const t = i / seg;
          const r = r0 + (r1 - r0) * t;
          const w = (w0 + (w1 - w0) * t) / 2;
          const c = off + (off1 - off) * t;
          v.push(r, c - w, h0, r, c + w, h0, r, c + w, h1, r, c - w, h1);
        }
        for (let i = 0; i < seg; i++) for (let k = 0; k < 4; k++) {
          const a = base + i * 4 + k;
          const b = base + i * 4 + ((k + 1) % 4);
          idx.push(a, b, a + 4, b, b + 4, a + 4);
        }
        for (const e of [base, base + seg * 4]) idx.push(e, e + 1, e + 2, e, e + 2, e + 3);
      };
      bar(R0, R1, 0.004, 0.004, 0.001, 0.012, 22); // lame de gomme
      bar(R0 + 0.01, R1 - 0.01, 0.011, 0.009, 0.012, 0.019, 22); // monture
      bar(-0.02, 0.55 * R1, 0.022, 0.012, 0.03, 0.04, 10, -0.016, 0); // bras
      bar(0.51 * R1, 0.61 * R1, 0.018, 0.016, 0.014, 0.036, 2); // attache
      bar(-0.03, 0.028, 0.034, 0.034, 0.004, 0.046, 2, -0.016); // pied
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v.length), 3).setUsage(THREE.DynamicDrawUsage));
      geo.setIndex(idx);
      const m = new THREE.Mesh(geo, rubber);
      m.castShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
      adopt(m);
      this.arms.push({ side, flat: new Float32Array(v), geo });
    }
    root.add(this.group);
    this.pose(0);
  }

  /** Bouge les deux balais : chaque point garde sa hauteur au-dessus du verre, qui est bombé. */
  private pose(crank: number): void {
    if (Math.abs(crank - this.drawn) < 1e-4) return;
    this.drawn = crank;
    const a = A0 + (A1 - A0) * (0.5 - 0.5 * Math.cos(crank));
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const { O, U, N, u: pu, z: pz } = this.pane;
    for (const { side, flat, geo } of this.arms) {
      const p = geo.getAttribute('position') as THREE.BufferAttribute;
      const out = p.array as Float32Array;
      for (let i = 0; i < flat.length; i += 3) {
        const [r, w, h] = [flat[i], flat[i + 1], flat[i + 2]];
        const u = pu + r * s + w * c;
        const z = side * (pz - r * c + w * s);
        const y = this.curve.at(Math.max(u, 0), z) + h + 0.002;
        out[i] = O.x + U.x * u + N.x * y;
        out[i + 1] = O.y + U.y * u + N.y * y;
        out[i + 2] = z;
      }
      p.needsUpdate = true;
      geo.computeVertexNormals();
    }
  }

  dispose(): void {
    for (const f of this.films) (f.material as THREE.Material).dispose();
    for (const a of this.arms) a.geo.dispose();
    this.group.removeFromParent();
  }

  /** @param on vitres visibles (ni vue technique, ni carrosserie coupée). @param cover 0 sous un abri. @param body carrosserie montée. */
  update(dt: number, h: Harness, rain: number, cover: number, speed: number, on: boolean, body: boolean): void {
    this.group.visible = body;
    this.pose(h.wiperAngle);
    const w = this.u.uWipe.value;
    this.parked = h.wiperOmega > 0.05 ? 0 : this.parked + dt;
    const falling = rain * cover > 0.02;
    // l'eau s'accumule sous la pluie, puis s'évapore en une minute
    this.age = falling ? Math.min(this.age + dt, 90) : Math.max(0, Math.min(this.age, 30) - dt * (0.5 + 0.05 * Math.abs(speed)));
    w.set(h.wiperAngle, Math.max(h.wiperOmega, 3.4), this.parked, this.age);
    // la gravité tire les gouttes vers le bas ; au-delà de 60 km/h, l'air les pousse vers le haut
    const v = -0.05 + 0.5 * Math.min(1, Math.max(0, (Math.abs(speed) - 9) / 22));
    this.slide += v * dt;
    this.u.uSlide.value = -this.slide;
    this.u.uFlow.value = v < 0 ? 1 : -1;
    for (const f of this.films) f.visible = on && this.age > 0.05;
  }
}
