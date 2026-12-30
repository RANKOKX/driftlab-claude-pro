import type * as THREE from 'three';
import { buildSpec } from './garage/build';
import { isOriginal, type CarConfig } from './garage/config';
import { loadCarModel, type FitTarget, type ModelResult } from './render/carModel';
import { CarView } from './render/carView';
import type { Materials } from './render/materials';
import type { Skies } from './render/skies';
import { Windshield } from './render/windshield';
import { Vehicle } from './sim/vehicle';
import type { PhysicsWorld } from './sim/world';
import { sportCoupe } from './vehicles/sportCoupe';

/** Ce qu'il faut pour fabriquer une voiture : monde physique, matières communes, ciel (gouttes sur les vitres). */
export interface Workshop {
  physics: PhysicsWorld;
  mats: Materials;
  skies: Skies;
  /** Dossier du modèle 3D d'origine. */
  model: string;
}

/** Repères du modèle 3D d'origine : il se cale sur ses propres essieux, avancés avec le centre de gravité si des pièces ont changé. */
function originalFit(dx: number): FitTarget {
  const s = sportCoupe;
  return {
    wheelbase: s.wheelbase,
    frontX: s.wheelbase * (1 - s.frontWeight) + dx,
    rearX: -s.wheelbase * s.frontWeight + dx,
    wheelCenterY: -s.cgHeight + (s.front.tire.radius + s.rear.tire.radius) / 2,
    trackHalf: (s.front.trackHalf + s.rear.trackHalf) / 2,
    wheelRadius: (s.front.tire.radius + s.rear.tire.radius) / 2,
    length: s.length,
  };
}

/** Une voiture complète : sa physique, son image et ses vitres. */
export class Ride {
  private constructor(readonly config: CarConfig, readonly vehicle: Vehicle, readonly view: CarView, readonly windshield: Windshield | null, readonly model: ModelResult | null) {}

  static async build(w: Workshop, config: CarConfig): Promise<Ride> {
    const vehicle = new Vehicle(buildSpec(config), w.physics);
    const view = new CarView(vehicle, w.mats, isOriginal(config) ? null : config);
    let model: ModelResult | null = null;
    if (config.body === 'origine') {
      try {
        // modèle 3D : s'il manque, la carrosserie procédurale reste en place
        model = await loadCarModel(w.model, originalFit(vehicle.plan.cab.dx), w.mats);
        if (model) view.attachModel(model);
      } catch (err) {
        console.warn('[modèle 3D] échec du chargement, carrosserie procédurale conservée :', err);
      }
    }
    const panes = view.glazing;
    const shift = config.body === 'origine' ? vehicle.plan.cab.dx : null;
    const windshield = panes ? new Windshield(panes.windshield, panes.windows, panes.wipers, view.root, view.see, w.skies.air, w.mats.rubber, (m: THREE.Mesh) => view.adopt(m, ['electricite', 'carrosserie']), shift) : null;
    return new Ride(config, vehicle, view, windshield, model);
  }

  dispose(): void {
    this.windshield?.dispose();
    this.view.mirrors.dispose();
    this.view.dispose();
    this.vehicle.dispose();
  }
}
