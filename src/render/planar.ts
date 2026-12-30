import * as THREE from 'three';
import { GLOW } from './hdr';
import { target, type Pipeline } from './pipeline';
import { WET } from './wet';

/**
 * Réflexion plane : la scène est redessinée depuis l'autre côté du miroir (route détrempée ou mer), puis relue par la surface. Ce qui est sous le
 * plan est coupé net par la caméra elle-même. Les versions réduites de l'image donnent le flou d'une surface moins lisse.
 */
export class Planar {
  readonly cam = new THREE.PerspectiveCamera();
  /** Une image sur n. */
  every = 1;
  /** Part de la définition de l'écran. */
  scale = 0.5;
  private raw: THREE.WebGLRenderTarget | null = null;
  private image: THREE.WebGLRenderTarget | null = null;
  private count = 0;
  private readonly n = new THREE.Vector3(0, 1, 0);
  private readonly at = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly plane = new THREE.Plane();
  private readonly clip = new THREE.Vector4();
  private readonly size = new THREE.Vector2();
  private readonly rot = new THREE.Matrix4();

  constructor(private readonly pipe: Pipeline) {}

  off(): void {
    WET.uPlanarOn.value = 0;
    this.count = 0;
  }

  /**
   * @param point point du plan. @param normal vers le haut. @param hide à masquer pendant ce dessin (mécanique cachée, surface de l'eau).
   */
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, main: THREE.PerspectiveCamera, point: THREE.Vector3, normal: THREE.Vector3, hide: THREE.Object3D[]): void {
    const { n, eye, cam } = this;
    n.copy(normal);
    this.at.copy(point);
    eye.setFromMatrixPosition(main.matrixWorld);
    const above = eye.clone().sub(point).dot(n);
    if (above < 0.02) return this.off();
    if (this.count++ % this.every) return;
    // œil et regard retournés par le miroir
    const v = this.look.copy(point).sub(eye).reflect(n).negate().add(point);
    this.rot.extractRotation(main.matrixWorld);
    const to = new THREE.Vector3(0, 0, -1).applyMatrix4(this.rot).add(eye);
    const t = point.clone().sub(to).reflect(n).negate().add(point);
    cam.position.copy(v);
    cam.up.set(0, 1, 0).applyMatrix4(this.rot).reflect(n);
    cam.lookAt(t);
    cam.near = main.near;
    cam.far = 2600;
    cam.updateMatrixWorld();
    cam.projectionMatrix.copy(main.projectionMatrix);
    const m = WET.uPlanarM.value;
    m.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    WET.uPlanarP.value.set(n.x, n.y, n.z, -n.dot(point));
    // plan de coupe avant posé sur le miroir (projection oblique de Lengyel)
    this.plane.setFromNormalAndCoplanarPoint(n, point.clone().addScaledVector(n, -0.03)).applyMatrix4(cam.matrixWorldInverse);
    const c = this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const e = cam.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(c.x) + e[8]) / e[0], (Math.sign(c.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    c.multiplyScalar(2 / c.dot(q));
    e[2] = c.x;
    e[6] = c.y;
    e[10] = c.z + 1;
    e[14] = c.w;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    r.getDrawingBufferSize(this.size);
    const [w, h] = [Math.max(2, Math.floor(this.size.x * this.scale)), Math.max(2, Math.floor(this.size.y * this.scale))];
    if (this.image?.width !== w || this.image.height !== h) {
      this.raw?.dispose();
      this.image?.dispose();
      this.raw = target(w, h, { depthBuffer: true, samples: 0 });
      this.image = target(w, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    }
    const was = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    const sh = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    cam.layers.set(0);
    cam.layers.enable(GLOW);
    WET.uPlanarOn.value = 0; // pas de miroir dans le miroir
    r.setRenderTarget(this.raw);
    r.render(scene, cam);
    r.shadowMap.autoUpdate = sh;
    hide.forEach((o, i) => (o.visible = was[i]));
    this.pipe.veil(this.raw!, this.image!);
    WET.uPlanar.value = this.image!.texture;
    WET.uPlanarOn.value = 1;
    WET.uWet.value.w = Math.log2(h) - 5;
  }
}
