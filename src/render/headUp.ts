import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { gearLetter } from './cockpit';

const W = 256;
const H = 112;

/**
 * Affichage tête haute : vitesse, rapport et vitesse tenue, qui flottent devant la route, juste au-dessus du capot, dans l'axe du regard du conducteur.
 * Une petite image sur un rectangle, dessinée seulement depuis le siège et quand elle change : elle ne coûte rien, même en qualité basse.
 */
export class HeadUp {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly c: CanvasRenderingContext2D | null;
  private readonly t: THREE.CanvasTexture;
  private shown = '';
  private age = 1;

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    this.c = canvas.getContext('2d');
    this.t = new THREE.CanvasTexture(canvas);
    this.t.colorSpace = THREE.SRGBColorSpace;
    this.t.userData.live = true; // redessinée en cours de jeu : jamais réduite par les textures simples
    // lumière ajoutée à la route, jamais un écran opaque ; toujours devant le tableau de bord, comme une image projetée au loin
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.34, (0.34 * H) / W), new THREE.MeshBasicMaterial({ map: this.t, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
    this.mesh.name = 'tete-haute';
    this.mesh.renderOrder = 60;
    this.mesh.visible = false;
    this.mesh.rotation.y = -Math.PI / 2; // tournée vers le conducteur
  }

  /** @param eye œil du conducteur, dans le repère de la voiture. */
  mount(root: THREE.Object3D, eye: THREE.Vector3): void {
    root.add(this.mesh);
    this.mesh.position.set(eye.x + 1.25, eye.y - 0.122, eye.z);
    this.shown = '';
  }

  /** @param on depuis le siège, équipement posé. @param held vitesse tenue par le régulateur ou le limiteur. */
  update(dt: number, on: boolean, v: Vehicle, held: { by: string; speed: number } | null): void {
    this.mesh.visible = on && !!this.c;
    if (!this.mesh.visible || (this.age += dt) < 0.09) return;
    this.age = 0;
    const speed = Math.round(Math.abs(v.speed) * 3.6);
    const key = `${speed} ${gearLetter(v)} ${held ? `${held.by} ${Math.round(held.speed * 3.6)}` : ''}`;
    if (key === this.shown) return;
    this.shown = key;
    const c = this.c!;
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#c9f5ff';
    c.textBaseline = 'alphabetic';
    c.textAlign = 'right';
    c.font = '700 84px system-ui, sans-serif';
    c.fillText(String(speed), 164, 78);
    c.textAlign = 'left';
    c.font = '600 22px system-ui, sans-serif';
    c.fillText('km/h', 172, 78);
    c.font = '700 34px system-ui, sans-serif';
    c.fillText(gearLetter(v), 172, 48);
    if (held) {
      c.fillStyle = held.by === 'limiteur' ? '#ffc46b' : '#8dffb0';
      c.font = '600 21px system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText(`${held.by === 'limiteur' ? 'LIMITE' : 'RÉGUL'} ${Math.round(held.speed * 3.6)}`, W / 2, 104);
    }
    this.t.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.t.dispose();
  }
}
