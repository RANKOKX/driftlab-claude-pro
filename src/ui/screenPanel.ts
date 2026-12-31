import './screen.css';
import * as THREE from 'three';
import { SCREEN, type CarScreen } from './carScreen';

/** Où l'on touche l'écran de la voiture : directement dans l'habitacle, ou sur sa copie agrandie. */
export class ScreenPanel {
  private readonly root = document.createElement('div');
  private readonly view = document.createElement('canvas');
  private readonly ray = new THREE.Raycaster();
  private readonly at = new THREE.Vector2();
  private readonly far = new THREE.Vector3();
  private down: { x: number; y: number; t: number } | null = null;
  private hover = false;
  open = false;

  /** @param look écran du moment, sa dalle, et vrai si on peut la toucher de là où est la caméra. */
  constructor(private readonly canvas: HTMLCanvasElement, private readonly camera: THREE.PerspectiveCamera, private readonly look: () => { screen: CarScreen; panel: THREE.Mesh; source: HTMLCanvasElement; near: boolean }) {
    this.root.id = 'screen';
    this.root.setAttribute('aria-label', 'Écran de la voiture');
    this.view.width = SCREEN.w * SCREEN.k;
    this.view.height = SCREEN.h * SCREEN.k;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Fermer l’écran');
    close.addEventListener('click', () => {
      this.toggle(false);
      canvas.focus();
    });
    this.root.append(this.view, close);
    document.body.append(this.root);
    this.view.addEventListener('pointerdown', (e) => {
      const r = this.view.getBoundingClientRect();
      this.look().screen.tap((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      e.preventDefault();
    });
    this.view.addEventListener('pointermove', (e) => {
      const r = this.view.getBoundingClientRect();
      this.view.style.cursor = this.look().screen.over((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height) ? 'pointer' : 'default';
    });
    canvas.addEventListener('pointerdown', (e) => (this.down = { x: e.clientX, y: e.clientY, t: performance.now() }));
    canvas.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      // un appui bref et sans glisser : le reste sert à regarder autour de soi
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 7 || performance.now() - d.t > 700) return;
      const uv = this.aim(e.clientX, e.clientY);
      if (uv) this.look().screen.tap(uv.x, 1 - uv.y);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || e.buttons) return;
      const uv = this.aim(e.clientX, e.clientY);
      const on = !!uv && this.look().screen.over(uv.x, 1 - uv.y);
      if (on !== this.hover) canvas.style.cursor = (this.hover = on) ? 'pointer' : '';
    });
  }

  /** Point de la dalle sous le pointeur, s'il y en a un. */
  private aim(x: number, y: number): THREE.Vector2 | null {
    const { panel, near } = this.look();
    if (!near) return null;
    const r = this.canvas.getBoundingClientRect();
    this.at.set(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2);
    this.ray.setFromCamera(this.at, this.camera);
    if (panel.getWorldPosition(this.far).distanceTo(this.camera.position) > 2.2) return null;
    return this.ray.intersectObject(panel, false)[0]?.uv ?? null;
  }

  toggle(on = !this.open): void {
    this.open = on;
    this.root.classList.toggle('on', on);
    if (on) {
      this.look().screen.dirty = true;
      this.copy();
    }
  }

  /** Recopie le dessin de l'écran de bord. */
  copy(): void {
    if (this.open) this.view.getContext('2d')!.drawImage(this.look().source, 0, 0);
  }
}
