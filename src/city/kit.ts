import * as THREE from 'three';
import { daylight } from './materials';

type V3 = [number, number, number];

/**
 * Petits volumes assemblés en un seul maillage, avec pour chaque sommet sa couleur et sa matière : `paint` (reçoit la couleur propre à
 * l'exemplaire), `rough` (rugosité) et `glow` (1 lampe allumée la nuit, 2 feu stop, 3 feu de position arrière).
 */
export class Kit {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly mat: number[] = [];
  private readonly uvs: number[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private paint = 0;
  private rough = 0.8;
  private glow = 0;

  /** Matière des volumes suivants. */
  mt(hex: number, rough = 0.8, paint = 0, glow = 0): this {
    this.c.setHex(hex);
    this.rough = rough;
    this.paint = paint;
    this.glow = glow;
    return this;
  }

  /** Repère local des volumes suivants (position, rotation en radians). */
  move(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    this.m.makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z);
    return this;
  }

  add(g: THREE.BufferGeometry): this {
    const q = g.index ? g.toNonIndexed() : g;
    q.applyMatrix4(this.m);
    const P = q.getAttribute('position');
    const N = q.getAttribute('normal');
    const U = q.getAttribute('uv');
    for (let i = 0; i < P.count; i++) {
      this.pos.push(P.getX(i), P.getY(i), P.getZ(i));
      this.nor.push(N.getX(i), N.getY(i), N.getZ(i));
      this.uvs.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.mat.push(this.paint, this.rough, this.glow);
    }
    return this;
  }
  box(w: number, h: number, d: number, x = 0, y = 0, z = 0): this {
    return this.add(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
  }
  cyl(r0: number, r1: number, h: number, seg: number, x = 0, y = 0, z = 0, open = false): this {
    return this.add(new THREE.CylinderGeometry(r1, r0, h, seg, 1, open).translate(x, y + h / 2, z));
  }
  /** Quadrilatère à-plat, sens direct vu de face. */
  quad(a: V3, b: V3, c: V3, d: V3, uv: [number, number, number, number] = [0, 0, 1, 1]): this {
    const u = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const w = new THREE.Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    if (u.lengthSq() < 1e-10) u.set(c[0] - b[0], c[1] - b[1], c[2] - b[2]);
    if (w.lengthSq() < 1e-10) w.set(c[0] - d[0], c[1] - d[1], c[2] - d[2]);
    const n = u.cross(w).normalize();
    this.smooth(a, b, c, d, [n.x, n.y, n.z], [n.x, n.y, n.z], [n.x, n.y, n.z], [n.x, n.y, n.z], uv);
    return this;
  }
  /** Quadrilatère à normales données (surfaces galbées). */
  smooth(a: V3, b: V3, c: V3, d: V3, na: V3, nb: V3, nc: V3, nd: V3, uv: [number, number, number, number] = [0, 0, 1, 1]): void {
    const P = [a, b, c, a, c, d];
    const N = [na, nb, nc, na, nc, nd];
    const U = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
    const nm = new THREE.Matrix3().getNormalMatrix(this.m);
    for (let i = 0; i < 6; i++) {
      this.p.set(...P[i]).applyMatrix4(this.m);
      this.pos.push(this.p.x, this.p.y, this.p.z);
      this.p.set(...N[i]).applyMatrix3(nm).normalize();
      this.nor.push(this.p.x, this.p.y, this.p.z);
      this.uvs.push(U[i][0], U[i][1]);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.mat.push(this.paint, this.rough, this.glow);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uvs), 2));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('aMat', new THREE.BufferAttribute(new Float32Array(this.mat), 3));
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Matière commune aux objets instanciés : couleur, rugosité et lampes lues sur les sommets. `flow` : voitures en circulation, avec l'état de
 * leurs feux ; `parked` : voitures garées, feux éteints.
 */
export function kitMaterial(u: { uNight: { value: number }; uDim: { value: number } }, mode: 'prop' | 'flow' | 'parked' = 'prop'): THREE.MeshStandardMaterial {
  const lit = mode === 'flow';
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  m.customProgramCacheKey = () => `kit-${mode}`;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 aMat; varying vec3 vMat;${lit ? ' attribute float aLit; varying float vLit;' : ''}`)
      .replace(
        '#include <color_vertex>',
        `vColor = vec4(color, 1.0);
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb = mix(vColor.rgb, vColor.rgb * instanceColor.rgb, aMat.x);
        #endif
        vMat = aMat;${lit ? ' vLit = aLit;' : ''}`,
      );
    if (mode !== 'prop')
      // tôle enfoncée : un creux autour du point heurté (aDent.xyz, repère de la voiture), profond de aDent.w mètres, et des plis autour
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n#ifdef DENTS\nattribute vec4 aDent;\nvec3 dent(vec3 p, out float k){ vec3 q = (p - aDent.xyz) * vec3(1.0, 0.8, 1.0); k = aDent.w * exp(-dot(q, q) * 1.15) * mix(0.35, 1.0, smoothstep(0.3, 0.62, p.y)); vec3 d = normalize(vec3(-aDent.x, 0.0, -aDent.z) + vec3(1e-4, 0.0, 0.0)); return d * k + k * 0.2 * smoothstep(0.4, 0.62, p.y) * vec3(sin(p.y * 31.0 + p.z * 17.0), 0.6 * sin(p.x * 27.0 + p.z * 23.0), sin(p.x * 21.0 - p.y * 29.0)); }\n#endif`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n#ifdef DENTS\n{ float k; dent(position, k); objectNormal = normalize(objectNormal + 1.9 * k * vec3(cos(position.y * 31.0 + position.z * 17.0), cos(position.x * 27.0 + position.z * 23.0), cos(position.x * 21.0 - position.y * 29.0))); }\n#endif')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef DENTS\n{ float k; transformed += dent(position, k); }\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uNight; uniform float uDim; varying vec3 vMat;${lit ? ' varying float vLit;' : ''}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vMat.y;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y < 0.2 ? 0.25 : 0.0;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vColor.rgb * (1.0 - 0.6 * uDim);')
      .replace(
        '#include <emissivemap_fragment>',
        lit
          ? `{ // phares et feux arrière : allumés la nuit en circulation (vLit ≥ 1), feux stop vLit = 2
            float on = step(0.5, vLit), stop = step(1.5, vLit);
            float g = vMat.z < 0.5 ? 0.0 : vMat.z < 1.5 ? on * mix(0.5, 6.0, uNight) : vMat.z < 2.5 ? stop * mix(1.6, 4.0, uNight) : on * uNight * 1.3 + stop * mix(1.2, 3.0, uNight);
            totalEmissiveRadiance += vColor.rgb * g * (1.0 - uDim); }`
          : mode === 'parked'
            ? ''
            : `totalEmissiveRadiance += vColor.rgb * vMat.z * uNight * 6.0 * (1.0 - uDim);`,
      );
    daylight(sh, '0.62');
  };
  return m;
}
