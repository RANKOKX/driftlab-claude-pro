import * as THREE from 'three';
import type { Corner } from '../sim/corner';
import type { TireState } from '../sim/tireState';
import type { TireSpec } from '../vehicles/types';

/**
 * Pneu qui s'écrase : la bande de roulement s'aplatit contre le vrai plan de contact et le flanc gonfle d'autant. À plat, la carcasse se plie sous
 * la jante ; déchirée, la gomme s'en va par plaques jusqu'à la jante nue. Le calcul se fait dans le nuanceur, avec le plan du sol relu à chaque image.
 */
export class TireShape {
  mesh: THREE.Mesh | null = null;
  private readonly uGround = { value: new THREE.Vector4(0, 1, 0, 10) };
  private readonly uShape: { value: THREE.Vector4 };
  private readonly plane = new THREE.Plane();
  private readonly inv = new THREE.Matrix4();
  private readonly n = new THREE.Vector3();

  constructor(spec: TireSpec, mat: THREE.MeshStandardMaterial) {
    const rr = (spec.rimDiameter * 0.0254) / 2 + 0.003;
    this.uShape = { value: new THREE.Vector4(rr, spec.radius, spec.width / 2, 1) }; // jante, rayon, demi-largeur, carcasse
    mat.side = THREE.DoubleSide; // on voit l'envers de la gomme dès qu'elle est déchirée
    mat.customProgramCacheKey = () => 'pneu';
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uGround = this.uGround;
      sh.uniforms.uShape = this.uShape;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec4 uGround; uniform vec4 uShape; varying vec2 vTu;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vTu = uv;
          {
            float r = length(transformed.xy);
            vec2 dir = transformed.xy / max(r, 1e-4);
            float H = uShape.y - uShape.x;
            float nd = dot(uGround.xy, dir);
            if (nd < -0.05 && r > uShape.x) {
              float t = (uGround.w + uGround.z * transformed.z) / -nd; // distance de l'axe au sol le long de ce rayon
              float d = uShape.y - max(t, uShape.x + 0.012);
              if (d > 0.0) {
                float u = (r - uShape.x) / H;
                transformed.xy = dir * (uShape.x + (r - uShape.x) * (1.0 - d / H));
                transformed.z += sign(transformed.z) * min(0.62 * d, 0.062) * pow(max(sin(3.14159 * min(u, 1.0)), 0.0), 0.8);
              }
            }
            // lambeaux : ce qui tient encore flotte sous la force centrifuge
            float torn = 1.0 - uShape.w;
            if (torn > 0.02) {
              float a = uv.x * 6.2832;
              transformed.xy += dir * torn * 0.03 * sin(a * 7.0 + 1.3) * smoothstep(uShape.x, uShape.y, r);
              transformed.z += torn * 0.03 * sin(a * 11.0) * smoothstep(uShape.x, uShape.y, r);
            }
          }`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec4 uShape; varying vec2 vTu;
          float hsh(vec2 p){ return fract(sin(dot(p, vec2(41.7, 289.3))) * 45758.5453); }
          float vnoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
            return mix(mix(hsh(i), hsh(i+vec2(1,0)), f.x), mix(hsh(i+vec2(0,1)), hsh(i+vec2(1,1)), f.x), f.y); }`,
        )
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          if (uShape.w < 0.995) {
            // la bande de roulement part d'abord, les talons restent accrochés à la jante
            float bead = smoothstep(0.24, 0.02, min(vTu.y, 1.0 - vTu.y));
            float k = 0.62 * vnoise(vec2(vTu.x * 26.0, vTu.y * 6.0)) + 0.38 * vnoise(vec2(vTu.x * 90.0, vTu.y * 22.0));
            if (k * 0.9 + 0.08 > uShape.w + 0.75 * bead * smoothstep(0.0, 0.05, uShape.w + 0.03)) discard;
          }`,
        );
    };
  }

  /** @param wheel groupe de la roue, matrices à jour. */
  update(c: Corner, t: TireState, wheel: THREE.Object3D): void {
    if (this.mesh) this.mesh.visible = t.carcass > 0.004;
    this.uShape.value.w = t.carcass;
    if (!c.inContact || c.lost) {
      this.uGround.value.w = 10;
      return;
    }
    this.plane.setFromNormalAndCoplanarPoint(this.n.copy(c.normal), c.contact);
    this.plane.applyMatrix4(this.inv.copy(wheel.matrixWorld).invert());
    this.uGround.value.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
  }
}
