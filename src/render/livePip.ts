import * as THREE from 'three';
import type { CarView } from './carView';

const LAYER = 1;

/** Fenêtre « moteur en direct » : pendant la conduite, l'écorché du moteur est rendu dans un coin, attaché à la voiture. */
export class LivePip {
  visible = false;
  private readonly cam = new THREE.PerspectiveCamera(32, 1.6, 0.05, 20);
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly size = new THREE.Vector2();

  constructor(private readonly r: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly view: CarView) {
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
    const fog = this.scene.fog;
    const bg = this.scene.background;
    this.scene.background = null;
    g.visible = true;
    this.scene.fog = null;
    r.shadowMap.autoUpdate = false;
    r.setScissorTest(true);
    r.setScissor(b.left, y, b.width, b.height);
    r.setViewport(b.left, y, b.width, b.height);
    r.setClearColor(0x2a313b, 1);
    r.render(this.scene, cam);
    r.setScissorTest(false);
    r.setViewport(0, 0, this.size.x, this.size.y);
    r.setClearColor(0x000000, 1);
    r.shadowMap.autoUpdate = true;
    this.scene.fog = fog;
    this.scene.background = bg;
    g.visible = was;
  }
}
