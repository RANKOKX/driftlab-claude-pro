import * as THREE from 'three';
import type { Mate } from '../net/party';

interface Tag {
  root: HTMLElement;
  name: HTMLElement;
  far: HTMLElement;
  arrow: HTMLElement;
}

/** Nom de chaque joueur au-dessus de sa voiture ; hors de l'image, au bord de l'écran, avec une flèche qui dit de quel côté il est. */
export class MateTags {
  private readonly root = document.createElement('div');
  private readonly tags = new Map<number, Tag>();
  private readonly at = new THREE.Vector3();

  constructor() {
    this.root.id = 'mates';
    this.root.setAttribute('aria-hidden', 'true');
    document.body.append(this.root);
  }

  /** @param on faux quand un menu couvre la ville. */
  update(mates: readonly Mate[], cam: THREE.Camera, me: THREE.Vector3, on: boolean): void {
    for (const [slot, t] of this.tags) if (!mates.some((m) => m.slot === slot)) t.root.remove(), this.tags.delete(slot);
    for (const m of mates) {
      let t = this.tags.get(m.slot);
      if (!t) {
        const make = (tag: string): HTMLElement => document.createElement(tag);
        t = { root: make('div'), name: make('span'), far: make('small'), arrow: make('i') };
        t.root.className = 'mate';
        t.root.append(t.arrow, t.name, t.far);
        this.root.append(t.root);
        this.tags.set(m.slot, t);
      }
      const d = m.double;
      const show = on && !!d?.here;
      if (t.root.hidden === show) t.root.hidden = !show;
      if (!show || !d) continue;
      if (t.name.textContent !== m.name) t.name.textContent = m.name;
      const far = d.pos.distanceTo(me);
      const text = far < 20 ? '' : far < 950 ? `${Math.round(far / 5) * 5} m` : `${(far / 1000).toFixed(1).replace('.', ',')} km`;
      if (t.far.textContent !== text) t.far.textContent = text;
      const p = this.at.copy(d.pos);
      p.y += 1.35;
      p.applyMatrix4(cam.matrixWorldInverse);
      const behind = p.z > -0.1;
      // derrière soi, la projection se retourne : on ne garde que le côté
      if (behind) p.z = -0.1;
      p.applyMatrix4((cam as THREE.PerspectiveCamera).projectionMatrix);
      let [x, y] = [p.x, -p.y];
      const out = behind || Math.abs(x) > 0.94 || Math.abs(y) > 0.9;
      if (out) {
        if (behind) y = 0.55;
        const k = Math.max(Math.abs(x) / 0.94, Math.abs(y) / 0.9, 1e-3);
        (x /= k), (y /= k);
      }
      if (t.arrow.hidden === out) t.arrow.hidden = !out;
      if (out) t.arrow.style.transform = `rotate(${Math.atan2(y * innerHeight, x * innerWidth).toFixed(2)}rad)`;
      const { offsetWidth: w, offsetHeight: h } = t.root;
      const [px, py] = [(0.5 + x / 2) * innerWidth - w / 2, (0.5 + y / 2) * innerHeight - h];
      t.root.style.transform = `translate(${Math.max(8, Math.min(innerWidth - w - 8, px)).toFixed(1)}px,${Math.max(8, Math.min(innerHeight - h - 8, py)).toFixed(1)}px)`;
    }
  }
}
