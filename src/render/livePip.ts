import * as THREE from 'three';
import type { CarView } from './carView';
import { sceneColor } from './hdr';
import { target, type Pipeline } from './pipeline';

const LAYER = 1;

/** Fenêtre « moteur en direct » : pendant la conduite, l'écorché du moteur est rendu dans un coin, attaché à la voiture. */
export class LivePip {
  visible = false;
  private readonly cam = new THREE.PerspectiveCamera(32, 1.6, 0.05, 20);
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly size = new THREE.Vector2();
  private readonly back = new THREE.Color();
  private image: THREE.WebGLRenderTarget | null = null;

  constructor(private readonly pipe: Pipeline, private readonly r: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly view: CarView) {
    this.cam.layers.set(LAYER);
    view.mech.engine.traverse((o) => o.layers.enable(LAYER));
    scene.traverse((o) => {
      if ((o as THREE.Light).isLight) o.layers.enable(LAYER);
    });
  }

  render(frame: HTMLElement): void {
    frame.classList.toggle('on', this.visible);
    if (!this.visible) return;
    const b = frame.getBoundingClientRect();
    if (b.width < 10) return;
    const { r, cam } = this;
    this.eye.set(1.75, 0.42, 1.12);
    this.look.set(1.03, -0.1, 0);
    const root = this.view.root;
    cam.up.set(0, 1, 0).applyQuaternion(root.quaternion);
    cam.position.copy(root.localToWorld(this.eye));
    cam.lookAt(root.localToWorld(this.look));
    cam.aspect = b.width / b.height;
    cam.updateProjectionMatrix();
    r.getSize(this.size);
    const y = this.size.y - b.bottom;
    const g = this.view.mech.engine.parent!;
    const was = g.visible;
    const bg = this.scene.background;
    this.scene.background = null;
    g.visible = true;
    r.shadowMap.autoUpdate = false;
    const k = r.getPixelRatio();
    const [w, h] = [Math.round(b.width * k), Math.round(b.height * k)];
    if (this.image?.width !== w || this.image.height !== h) {
      this.image?.dispose();
      this.image = target(w, h, { depthBuffer: true, samples: 4 });
    }
    r.setRenderTarget(this.image);
    r.setClearColor(sceneColor(0x2a313b, this.back), 1);
    r.render(this.scene, cam);
    r.setClearColor(0x000000, 1);
    r.shadowMap.autoUpdate = true;
    this.scene.background = bg;
    this.pipe.present(this.image, b.left, y, b.width, b.height);
    g.visible = was;
  }
}
