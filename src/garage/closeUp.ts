import type { TechShot } from '../render/cameras';
import type { Vehicle } from '../sim/vehicle';
import type { CarConfig } from './config';

/** Endroits de la voiture que l'on vient voir de près quand une pièce est changée. */
type Spot = 'roue' | 'suspension' | 'capot' | 'aileron' | 'toit' | 'retro' | 'calandre' | 'sortie' | 'plaque' | 'feux' | 'phares' | 'bas';

/** Ligne de la fiche → endroit. Les noms sont lus largement : une pièce ajoutée plus tard trouve sa place, ou la vue de son onglet, rapprochée. */
const WHERE: readonly (readonly [RegExp, Spot])[] = [
  [/rim|jante|tire|pneu|letter/i, 'roue'],
  [/susp|damper|spring|ressort|height|hauteur|camber|track|stance/i, 'suspension'],
  [/aero|wing|aileron|spoiler|becquet/i, 'aileron'],
  [/hood|capot|scoop/i, 'capot'],
  [/^top$|topgear|galerie|rack/i, 'toit'],
  [/mirror|retro/i, 'retro'],
  [/tips|exhaust|echap|muffler/i, 'sortie'],
  [/plate|plaque/i, 'plaque'],
  [/smoked|tail|diffus|feux/i, 'feux'],
  [/grill|calandre|face|nose|front/i, 'calandre'],
  [/beam|head|led|phare|lamp/i, 'phares'],
  [/kit|skirt|jupe|fender/i, 'bas'],
];
/** Onglets du garage où tout se passe au même endroit. */
const TAB: Record<string, Spot | undefined> = { roue: 'roue', chassis: 'suspension', echappement: 'sortie' };

/** Lignes qui diffèrent entre deux fiches. */
const changed = (a: CarConfig, b: CarConfig): string[] => {
  const [p, q] = [a, b] as unknown as Record<string, unknown>[];
  return Object.keys({ ...p, ...q }).filter((k) => JSON.stringify(p[k]) !== JSON.stringify(q[k]));
};

/**
 * Gros plan sur la pièce qui change. @param tab onglet ouvert au garage. @returns `null` quand rien ne désigne un endroit : on se rapproche alors seulement.
 */
export function closeUp(v: Vehicle, was: CarConfig, now: CarConfig, tab: string): TechShot | null {
  const keys = changed(was, now);
  const spot = TAB[tab] ?? WHERE.find(([re]) => keys.some((k) => re.test(k)))?.[1];
  if (!spot) return null;
  const { front, rear, side, top } = v.plan.reach;
  const x = v.corners[0].x;
  const y = -v.spec.cgHeight + v.spec.front.tire.radius;
  const r = v.spec.front.tire.radius / 0.34;
  const { head, tail } = v.plan.lamps;
  const shots: Record<Spot, TechShot> = {
    roue: { target: [x, y, side * 0.76], az: 72, el: 3, dist: 1.75 * r },
    suspension: { target: [x, y + 0.1, side * 0.5], az: 38, el: 15, dist: 1.95 * r },
    capot: { target: [front * 0.58, y + 0.36, 0], az: 27, el: 25, dist: 2.45 },
    aileron: { target: [-rear + 0.35, top * 0.55, 0], az: 146, el: 15, dist: 2.7 },
    toit: { target: [-0.1, top - 0.05, 0], az: 50, el: 22, dist: 2.9 },
    retro: { target: [x * 0.45, top * 0.5, side], az: 42, el: 7, dist: 1.4 },
    sortie: { target: [-rear + 0.12, y - 0.02, side * 0.35], az: 160, el: 5, dist: 1.6 },
    plaque: { target: [-rear, y + 0.22, 0], az: 168, el: 7, dist: 1.7 },
    feux: { target: [tail[0], tail[1], Math.abs(tail[2]) * 0.8], az: 150, el: 6, dist: 1.7 },
    calandre: { target: [front - 0.2, y + 0.14, side * 0.2], az: 22, el: 5, dist: 2.1 },
    phares: { target: [head[0], head[1], Math.abs(head[2]) * 0.9], az: 30, el: 5, dist: 1.55 },
    bas: { target: [x * 0.35, y, side * 0.7], az: 62, el: 5, dist: 2.7 },
  };
  return shots[spot];
}
