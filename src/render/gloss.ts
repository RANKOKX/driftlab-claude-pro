import * as THREE from 'three';
import { Pass, blit } from './pipeline';

/** Côté des reflets filtrés et nombre de degrés de poli : les mêmes que ceux de three.js, pour que changer de source ne refabrique aucune matière. */
const SIZE = 256;
const LODS = 6;
/** Lectures par point, et version réduite de la photo où elles sont prises, pour chaque degré de poli (photo de 128 points). */
const TAPS = [1, 8, 16, 24, 32, 48];
const FROM = [0, 0, 1, 2, 3, 4];

/** Passage d'un point d'une face (−1 à 1) à une direction, dans l'ordre et l'orientation des faces d'une image cubique. */
const FACES = [
  [0, 0, 1, 0, -1, 0, -1, 0, 0],
  [0, 0, -1, 0, -1, 0, 1, 0, 0],
  [1, 0, 0, 0, 0, 1, 0, 1, 0],
  [1, 0, 0, 0, 0, -1, 0, -1, 0],
  [1, 0, 0, 0, -1, 0, 0, 0, 1],
  [-1, 0, 0, 0, -1, 0, 0, 0, -1],
].map((m) => new THREE.Matrix3().set(...(m as [number, number, number, number, number, number, number, number, number])));

/**
 * Lumière d'ambiance et reflets : une photo tout autour d'un point, filtrée pour tous les degrés de poli. Elle se refait une face à la fois, pour un coût
 * minuscule et toujours le même : pas de gros calcul qui revient toutes les secondes et fait hoqueter le jeu.
 */
export class Gloss {
  private readonly cube: THREE.WebGLCubeRenderTarget;
  private readonly out: THREE.WebGLCubeRenderTarget;
  private readonly cams: THREE.PerspectiveCamera[] = [];
  private readonly rig: THREE.CubeCamera;
  private readonly filter: Pass;
  private readonly shift: number;

  /** @param side finesse de la photo. @param layers calques photographiés en plus du premier. */
  constructor(private readonly r: THREE.WebGLRenderer, side: 128 | 256, far: number, layers: readonly number[] = []) {
    this.shift = side / 128 - 1;
    this.cube = new THREE.WebGLCubeRenderTarget(side, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: true });
    this.out = new THREE.WebGLCubeRenderTarget(SIZE, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearMipmapLinearFilter, colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: false });
    const t = this.out.texture as THREE.CubeTexture & { isPMREMTexture?: boolean };
    for (let i = 0; i < LODS; i++) (t.mipmaps as unknown as { width: number; height: number }[]).push({ width: SIZE >> i, height: SIZE >> i });
    t.isPMREMTexture = true;
    this.filter = new Pass(
      `uniform samplerCube uCube; uniform mat3 uFace; uniform float uAlpha2, uLod; uniform int uTaps;
      void main() {
        vec3 d = normalize(uFace * vec3(vUv * 2.0 - 1.0, 1.0)), s = vec3(0.0); float w = 0.0;
        if (uTaps < 2) { o = vec4(min(textureLod(uCube, d, uLod).rgb, vec3(60.0)), 1.0); return; }
        vec3 t = normalize(abs(d.y) < 0.9 ? cross(d, vec3(0.0, 1.0, 0.0)) : cross(d, vec3(1.0, 0.0, 0.0))), b = cross(d, t);
        // micro-facettes orientées au hasard selon le poli : chacune renvoie une direction un peu différente
        for (int i = 0; i < uTaps; i++) {
          float u = (float(i) + 0.5) / float(uTaps), a = float(i) * 2.39996, c2 = (1.0 - u) / (1.0 + (uAlpha2 - 1.0) * u), n = 2.0 * c2 - 1.0;
          if (n > 0.0) { s += min(textureLod(uCube, (t * cos(a) + b * sin(a)) * 2.0 * sqrt(c2 * (1.0 - c2)) + d * n, uLod).rgb, vec3(60.0)) * n; w += n; }
        }
        o = vec4(s / max(w, 1e-4), 1.0);
      }`,
      { uCube: { value: this.cube.texture }, uFace: { value: FACES[0] }, uAlpha2: { value: 0 }, uLod: { value: 0 }, uTaps: { value: 1 } },
    );
    // six caméras à angle droit, orientées comme les faces d'un cube de réflexion
    const rig = new THREE.CubeCamera(0.12, far, this.cube);
    rig.coordinateSystem = r.coordinateSystem;
    rig.updateCoordinateSystem();
    for (const c of rig.children) {
      const cam = c as THREE.PerspectiveCamera;
      cam.layers.set(0);
      for (const l of layers) cam.layers.enable(l);
      this.cams.push(cam);
    }
    this.rig = rig;
  }

  get texture(): THREE.Texture {
    return this.out.texture;
  }

  /** Portée de la photo (m). */
  set far(m: number) {
    if (this.cams[0].far === m) return;
    for (const c of this.cams) {
      c.far = m;
      c.updateProjectionMatrix();
    }
  }

  /** Photographie `n` faces à partir de `first`, puis les filtre. */
  shoot(scene: THREE.Scene, from: THREE.Vector3, first: number, n: number): void {
    const { r } = this;
    const sh = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    this.rig.position.copy(from);
    this.rig.updateMatrixWorld(true);
    for (let i = 0; i < n; i++) {
      r.setRenderTarget(this.cube, first + i);
      this.cube.texture.generateMipmaps = i === n - 1;
      r.render(scene, this.cams[first + i]);
    }
    const u = this.filter.u;
    for (let i = 0; i < n; i++) {
      u.uFace.value = FACES[first + i];
      for (let lod = 0; lod < LODS; lod++) {
        // même échelle de poli que celle lue par les matières
        const rough = 1 - Math.sqrt(1 - lod / (LODS - 1));
        u.uAlpha2.value = rough ** 4;
        u.uTaps.value = TAPS[lod];
        u.uLod.value = lod ? FROM[lod] + this.shift : 0;
        const side = SIZE >> lod;
        this.out.viewport.set(0, 0, side, side);
        blit(r, this.filter, this.out, first + i, lod);
      }
    }
    this.out.viewport.set(0, 0, SIZE, SIZE);
    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = sh;
  }
}
