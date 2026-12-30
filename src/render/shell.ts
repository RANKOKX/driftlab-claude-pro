import type * as THREE from 'three';
import type { PanelId } from '../sim/body';
import type { LampMaterials } from './bodyPanels';

/** Caisse découpée en panneaux mobiles et déformables : celle du modèle 3D d'origine, ou celle d'une voiture du garage. */
export interface Shell {
  readonly meshes: THREE.Mesh[];
  readonly exterior: THREE.Mesh[];
  readonly windows: Partial<Record<PanelId, THREE.Mesh>>;
  readonly lens: THREE.Mesh[];
  readonly lamps: LampMaterials;
  windshield: THREE.Mesh | null;
  readonly windshieldMaterial: THREE.Material;
  update(): void;
}
