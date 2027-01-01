import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { ACES, EXPOSURE } from './hdr';
import { blit, Pass, target, type Pipeline } from './pipeline';
import { without } from './without';

/**
 * Caméra de recul. Posée au-dessus de la plaque, elle regarde le sol derrière la voiture avec un grand angle. L'image est petite et calculée une quinzaine
 * de fois par seconde, seulement en marche arrière ; elle revient de la carte graphique sans la faire attendre, et se dessine sur l'écran de la voiture
 * comme le reste, où qu'il soit montré. Comme sur une vraie, la gauche est à gauche : l'image est retournée, à la manière d'un rétroviseur.
 */
export class RearCamera {
  /** Dernière image reçue. */
  readonly canvas = document.createElement('canvas');
  /** Une image au moins est arrivée depuis que la caméra s'est allumée. */
  ready = false;
  readonly cam = new THREE.PerspectiveCamera(74, 16 / 9, 0.08, 160);
  private raw: THREE.WebGLRenderTarget | null = null;
  private clean: THREE.WebGLRenderTarget | null = null;
  private small: THREE.WebGLRenderTarget | null = null;
  private pixels: Uint8ClampedArray<ArrayBuffer> = new Uint8ClampedArray(0);
  private busy = false;
  private epoch = 0;
  private readonly pass = new Pass(`uniform sampler2D uMap; uniform float uExposure; ${ACES} void main() { o = vec4(srgb(aces(max(texture(uMap, vec2(1.0 - vUv.x, 1.0 - vUv.y)).rgb, 0.0))), 1.0); }`, { uMap: { value: null }, uExposure: EXPOSURE });
  private readonly view = new THREE.Matrix4();
  private readonly tip = new THREE.Vector3();

  /** Largeur de l'image (px) ; la moitié sur un petit appareil. */
  constructor(private readonly width: number) {
    this.canvas.width = width;
    this.canvas.height = Math.round((width * 9) / 16);
  }

  /** La marche arrière vient d'être quittée : l'image suivante ne montrera pas l'ancienne. */
  rest(): void {
    this.ready = false;
    this.epoch++;
  }

  /** À appeler avant l'image principale, quand c'est son tour. @param root la voiture, qui ne doit pas se voir elle-même. */
  render(pipe: Pipeline, r: THREE.WebGLRenderer, scene: THREE.Scene, root: THREE.Object3D, v: Vehicle): void {
    if (this.busy) return;
    const { cam, canvas } = this;
    const [w, h] = [canvas.width, canvas.height];
    if (!this.raw) {
      const z = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      z.minFilter = z.magFilter = THREE.NearestFilter;
      this.raw = target(w, h, { depthBuffer: true, depthTexture: z, samples: 2 });
      this.clean = target(w, h);
      this.small = target(w, h, { type: THREE.UnsignedByteType });
      this.pixels = new Uint8ClampedArray(4 * w * h);
    }
    // à un mètre du sol, juste derrière la malle ; elle penche vers le pare-chocs
    const ground = -v.spec.cgHeight;
    cam.position.copy(root.localToWorld(this.tip.set(-(v.plan.reach.rear + 0.02), ground + 1, 0)));
    cam.up.set(0, 1, 0).applyQuaternion(root.quaternion);
    cam.lookAt(root.localToWorld(this.tip.set(-(v.plan.reach.rear + 3.1), ground - 0.15, 0)));
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    this.view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.raw);
    without(root, () => r.render(scene, cam));
    pipe.through(this.raw, this.clean!, cam);
    this.pass.u.uMap.value = this.clean!.texture;
    blit(r, this.pass, this.small);
    r.shadowMap.autoUpdate = true;
    const { epoch } = this;
    this.busy = true;
    r.readRenderTargetPixelsAsync(this.small!, 0, 0, w, h, this.pixels)
      .then(() => {
        if (epoch !== this.epoch) return;
        canvas.getContext('2d')!.putImageData(new ImageData(this.pixels, w, h), 0, 0);
        this.ready = true;
      })
      .catch(() => undefined)
      .finally(() => (this.busy = false));
    r.setRenderTarget(null);
  }

  /** Place d'un point du monde sur l'image (de 0 à 1) ; `null` s'il est derrière la caméra. */
  at(x: number, y: number, z: number): [number, number] | null {
    const e = this.view.elements;
    const w = e[3] * x + e[7] * y + e[11] * z + e[15];
    if (w < 0.06) return null;
    const u = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w;
    const v = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w;
    return [clamp(0.5 - 0.5 * u, -4, 5), clamp(0.5 - 0.5 * v, -4, 5)];
  }

  dispose(): void {
    this.raw?.depthTexture?.dispose();
    for (const t of [this.raw, this.clean, this.small]) t?.dispose();
    this.pass.material.dispose();
  }
}
