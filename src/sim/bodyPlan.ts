import type { PanelId, Region } from './body';

export type V3 = [number, number, number];

/** Panneau sur charnière : portière, capot, coffre, hayon ou ridelle. */
export interface PanelSpec {
  id: PanelId;
  label: string;
  hinge: V3;
  /** Axe de charnière : + = ouverture. */
  axis: V3;
  /** De la charnière vers la serrure, panneau fermé. */
  arm: V3;
  mass: number;
  area: number;
  open: number; // butée (rad)
  /** Demi-dimensions et centre (depuis la charnière) du panneau, s'il est arraché. */
  half: V3;
  center: V3;
  /** Vérin à gaz : couple qui aide à ouvrir (N·m). */
  strut: number;
}

/** Point de tôle suivi par le calcul de choc. */
export interface SkinPoint {
  p: V3;
  region: Region;
  /** Effort qui commence à marquer la peau, effort ajouté quand elle est bien enfoncée (N), enfoncement correspondant (m). */
  skin0: number;
  skin1: number;
  skinD: number;
  give: number;
  max: number;
  panel: PanelId | null;
}

/** Poste de conduite : décalage de la planche de bord par rapport à la voiture d'origine, largeur relative de l'habitacle, œil du conducteur. */
export interface Cab {
  dx: number;
  dy: number;
  k: number;
  eye: V3;
}

/**
 * Géométrie d'une carrosserie vue par la simulation : où sont la peau, les portières et les pièces attachées à la caisse. Tout ce qui est
 * dessiné ou calculé pour la voiture d'origine se transpose avec `at`, qui déplace un point vers le même endroit de cette voiture-ci.
 */
export interface BodyPlan {
  id: string;
  at(x: number, y: number, z: number): V3;
  /** Écart à l'axe de la tôle du flanc au point (x, y) du repère châssis. */
  flank?(x: number, y: number): number;
  skin(): SkinPoint[];
  panels: PanelSpec[];
  bumper: { avant: V3; 'arrière': V3 };
  /** Résistance de la structure par rapport à la voiture d'origine : les longerons d'une voiture lourde sont plus forts. */
  strength: number;
  /** Encombrement autour du centre de gravité (m). */
  reach: { front: number; rear: number; side: number; top: number; low: number };
  cab: Cab;
  /** Centres des feux, côté droit (repère châssis) : phare, clignotant avant, feu arrière, clignotant arrière. */
  lamps: { head: V3; turnF: V3; tail: V3; turnR: V3 };
  /** Moteur derrière les sièges ; voiture découverte. */
  mid: boolean;
  open: boolean;
  /** Le moteur thermique est-il devant (il arrête un choc frontal) ? */
  engineFront: boolean;
}

/** Silhouette de la caisse d'origine en vue de dessus : avant et arrière arrondis (relevés sur le modèle 3D). */
const frontX = (z: number): number => 2.22 - 0.5 * Math.pow(Math.min(Math.abs(z), 1), 3.5);
const rearX = (z: number): number => -2.38 + 0.35 * Math.pow(Math.min(Math.abs(z), 1), 3.5);
export const span = (a: number, b: number, n: number): number[] => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));

/** Rangées de points du bouclier avant et arrière : hauteur, recul, et si la traverse est derrière. */
export const FRONT_ROWS = [[-0.24, -0.06], [-0.04, 0], [0.14, -0.07], [0.29, -0.24]] as const;
export const REAR_ROWS = [[-0.22, 0.08], [0, 0], [0.19, 0.02], [0.37, 0.05]] as const;

function originalSkin(): SkinPoint[] {
  const out: SkinPoint[] = [];
  const add = (x: number, y: number, z: number, region: Region, skin0: number, skin1: number, skinD: number, give: number, max: number, panel: PanelId | null = null): void => {
    out.push({ p: [x, y, z], region, skin0, skin1, skinD, give, max, panel });
  };
  const side = (z: number): Region => (z < 0 ? 'gauche' : 'droite');
  // bouclier avant et arrière : peau en polypropylène sur mousse, elle encaisse un choc de parking sans marque
  for (const z of span(-0.96, 0.96, 11)) {
    for (const [y, dx] of FRONT_ROWS) add(frontX(z) + dx, y, z, 'avant', dx === 0 ? 3600 : 1000, dx === 0 ? 0 : 1500, 0.3, dx === 0 ? 0.045 : 0.02, 0.72 + dx);
    for (const [y, dx] of REAR_ROWS) add(rearX(z) + dx, y, z, 'arrière', dx === 0 ? 3600 : 1000, dx === 0 ? 0 : 1400, 0.3, dx === 0 ? 0.045 : 0.02, 0.62 - dx);
  }
  // flancs : tôle de 0,7 mm
  for (const s of [-1, 1])
    for (const x of span(1.6, -1.95, 16)) {
      const flare = 0.05 * Math.exp(-(((x + 1.36) / 0.42) ** 2)) + 0.02 * Math.exp(-(((x - 1.26) / 0.4) ** 2));
      const door = x < 0.72 && x > -0.76;
      const panel: PanelId | null = door ? (s < 0 ? 'porteG' : 'porteD') : null;
      for (const [y, w] of [[-0.27, 0.93], [-0.05, 0.98], [0.17, 0.965], [0.35, 0.89]] as const) add(x, y, s * (w + flare), side(s), 800, 2600, 0.18, 0.008, 0.38, y > -0.2 ? panel : null);
      if (x < 0.4 && x > -1.15) add(x, 0.6, s * 0.7, side(s), 700, 1500, 0.15, 0.006, 0.2, door ? panel : null);
    }
  for (const x of [-0.05, -0.42, -0.78, -1.15]) for (const z of [-0.5, 0, 0.5]) add(x, x < -1 ? 0.75 : 0.82, z, 'toit', 1500, 4000, 0.12, 0.012, 0.24);
  for (const z of [-0.6, 0, 0.6]) add(0.35, 0.63, z, 'toit', 1200, 1500, 0.1, 0.006, 0.2);
  for (const x of [0.85, 1.15, 1.45, 1.72]) for (const z of [-0.6, -0.2, 0.2, 0.6]) add(x, 0.43 - 0.1 * (x - 0.85), z, 'capot', 700, 1800, 0.12, 0.01, 0.2, Math.abs(z) < 0.5 ? 'capot' : null);
  for (const x of [-1.6, -1.9, -2.15]) for (const z of [-0.45, 0, 0.45]) add(x, 0.6 - 0.16 * (-1.6 - x), z, 'coffre', 700, 1800, 0.12, 0.01, 0.2, 'coffre');
  for (const z of [-0.8, 0, 0.8]) add(-2.1, 0.74, z, 'coffre', 500, 300, 0.1, 0.02, 0.15);
  for (const x of [1.85, 1.0, 0, -1.0, -1.95]) for (const z of [-0.6, 0, 0.6]) add(x, -0.31, z, 'plancher', 14000, 26000, 0.08, 0.006, 0.09);
  return out;
}

/** La voiture d'origine de Driftlab : rien n'est déplacé. */
export const ORIGINAL_PLAN: BodyPlan = {
  id: 'origine',
  at: (x, y, z) => [x, y, z],
  skin: originalSkin,
  panels: [
    { id: 'porteG', label: 'Portière gauche', hinge: [0.68, 0.08, -0.93], axis: [0, -1, 0], arm: [-1.4, 0, 0], mass: 27, area: 1.0, open: 1.18, half: [0.7, 0.32, 0.05], center: [-0.7, 0, 0], strut: 0 },
    { id: 'porteD', label: 'Portière droite', hinge: [0.68, 0.08, 0.93], axis: [0, 1, 0], arm: [-1.4, 0, 0], mass: 27, area: 1.0, open: 1.18, half: [0.7, 0.32, 0.05], center: [-0.7, 0, 0], strut: 0 },
    { id: 'capot', label: 'Capot', hinge: [0.64, 0.41, 0], axis: [0, 0, 1], arm: [1.3, -0.14, 0], mass: 13, area: 1.3, open: 1.05, half: [0.65, 0.04, 0.6], center: [0.65, -0.05, 0], strut: 70 },
    { id: 'coffre', label: 'Coffre', hinge: [-1.48, 0.62, 0], axis: [0, 0, -1], arm: [-0.84, -0.2, 0], mass: 15, area: 0.8, open: 1.1, half: [0.42, 0.07, 0.48], center: [-0.42, -0.08, 0], strut: 95 },
  ],
  bumper: { avant: [1.86, 0.02, 0], 'arrière': [-2.08, 0.04, 0] },
  strength: 1,
  reach: { front: 2.42, rear: 2.42, side: 1.1, top: 0.92, low: 0.33 },
  cab: { dx: 0, dy: 0, k: 1, eye: [-0.34, 0.565, -0.36] },
  lamps: { head: [1.8, 0.2, 0.7], turnF: [1.86, 0.17, 0.742], tail: [-2.27, 0.295, 0.525], turnR: [-2.13, 0.295, 0.868] },
  mid: false,
  open: false,
  engineFront: true,
};

/** Même carrosserie, décalée le long de la voiture : quand des pièces plus lourdes déplacent le centre de gravité, tout se relève par rapport à lui. */
export function shiftedPlan(p: BodyPlan, dx: number, o: Partial<BodyPlan> = {}): BodyPlan {
  const m = ([x, y, z]: V3): V3 => [x + dx, y, z];
  return {
    ...p,
    at: (x, y, z) => m(p.at(x, y, z)),
    skin: () => p.skin().map((s) => ({ ...s, p: m(s.p) })),
    panels: p.panels.map((q) => ({ ...q, hinge: m(q.hinge) })),
    bumper: { avant: m(p.bumper.avant), 'arrière': m(p.bumper['arrière']) },
    reach: { ...p.reach, front: p.reach.front + dx, rear: p.reach.rear - dx },
    cab: { ...p.cab, dx: p.cab.dx + dx, eye: m(p.cab.eye) },
    lamps: { head: m(p.lamps.head), turnF: m(p.lamps.turnF), tail: m(p.lamps.tail), turnR: m(p.lamps.turnR) },
    ...o,
  };
}
