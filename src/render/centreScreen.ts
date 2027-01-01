import * as THREE from 'three';
import { SIZES, type Display } from '../garage/extras';
import { roundedBox } from './geo';

/** Dalle d'origine : largeur et hauteur de l'image (m), et la même largeur pour un écran vertical de même diagonale. */
const WIDE = { w: 0.332, h: 0.1906 };
const TALL = { w: 0.205, ratio: 1.5 };
const GAP = 0.004;
/** Image de la partie basse d'un écran vertical (carte et options). */
export const LOWER = { w: 496, h: 450 };

/**
 * Écran central de la voiture : horizontal ou vertical, et sa taille, choisis au garage. Un écran vertical garde en haut les pages du jeu, à leurs
 * proportions, et gagne dessous une partie à lui. Tout se change sans refabriquer l'habitacle.
 */
export class CentreScreen {
  readonly group = new THREE.Group();
  /** Pages du jeu, et partie basse : ce que l'on touche du doigt. */
  readonly panel: THREE.Mesh;
  readonly lower: THREE.Mesh;
  private readonly frame: THREE.Mesh<THREE.BufferGeometry>;
  private readonly at = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private shape = '';

  /** @param pages image des pages du jeu. @param below image de la partie basse. @param shell matière du cadre, à lui seul. */
  constructor(pages: THREE.Material, below: THREE.Material, shell: THREE.Material) {
    this.panel = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), pages);
    this.panel.name = 'écran';
    this.lower = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), below);
    this.lower.name = 'écran-bas';
    this.lower.visible = false;
    this.frame = new THREE.Mesh(new THREE.BufferGeometry(), shell);
    for (const m of [this.panel, this.lower, this.frame]) m.receiveShadow = true;
    this.group.add(this.panel);
  }

  /** Une fois l'habitacle fondu en quelques pièces : le cadre et la partie basse, qui changent, restent à part. */
  settle(): void {
    this.group.updateMatrix();
    this.at.copy(this.group.position);
    this.right.setFromMatrixColumn(this.group.matrix, 0);
    this.up.setFromMatrixColumn(this.group.matrix, 1);
    this.group.add(this.lower, this.frame);
  }

  get tall(): boolean {
    return this.lower.visible;
  }

  set(d: Display): void {
    const key = `${d.form} ${d.size}`;
    if (key === this.shape) return;
    this.shape = key;
    const { k } = SIZES.find((s) => s.id === d.size) ?? SIZES[1];
    const tall = d.form === 'vertical';
    const w = (tall ? TALL.w : WIDE.w) * k;
    const top = (w * WIDE.h) / WIDE.w;
    const h = tall ? w * TALL.ratio : top;
    this.panel.scale.set(w, top, 1);
    this.panel.position.set(0, (h - top) / 2, 0.0006);
    this.lower.visible = tall;
    const low = h - top - GAP;
    this.lower.scale.set(w, Math.max(low, 0.01), 1);
    this.lower.position.set(0, -(h - low) / 2, 0.0006);
    this.frame.geometry.dispose();
    this.frame.geometry = roundedBox(w + 0.014, h + 0.0134, 0.014, 0.01).translate(0, 0, -0.008);
    // le bord haut reste à sa place, à peine plus haut pour les plus grands : la route se voit toujours au-dessus ; en largeur, il s'écarte du volant
    const rise = tall ? 0.008 + (WIDE.h - h) / 2 : ((1 - k) * WIDE.h) / 2 + Math.max(0, k - 1) * 0.05;
    const aside = tall ? -0.012 : Math.max(0, k - 1) * 0.16;
    this.group.position.copy(this.at).addScaledVector(this.up, rise).addScaledVector(this.right, aside);
  }
}
