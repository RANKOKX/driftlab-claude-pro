import type { V3 } from './bodyPlan';
import type { Vehicle } from './vehicle';

/**
 * Trappe à carburant et prise de charge. Elles ne sont jamais du même côté de la voiture : le pompiste, comme le conducteur, ne peut pas se
 * tromper. Le côté du carburant suit la place du réservoir ; la prise est sur l'autre flanc.
 */
export type PortKind = 'carburant' | 'charge';
export interface Port {
  kind: PortKind;
  /** Centre de la trappe, dans le repère châssis. L'écart à l'axe est approché : la vue le relève ensuite sur la vraie tôle. */
  at: V3;
  side: 1 | -1;
  /** En toutes lettres : « arrière droite ». */
  where: string;
}
export interface Ports {
  carburant: Port | null;
  charge: Port | null;
}

/** En dessous de cette capacité (kWh), la batterie d'une hybride se remplit en roulant : elle n'a pas de prise. */
export const PLUG_KWH = 5;

const cache = new WeakMap<Vehicle, Ports>();
export function portsOf(v: Vehicle): Ports {
  let p = cache.get(v);
  if (!p) cache.set(v, (p = find(v)));
  return p;
}

function find(v: Vehicle): Ports {
  const t = v.spec.fuel.tank;
  const right = t.cz > -0.1;
  const port = (kind: PortKind, side: 1 | -1, front: boolean): Port => {
    const [x, y, z] = front ? v.plan.at(0.95, 0.29, 0.95) : v.plan.at(-1.56, 0.4, 0.93);
    return { kind, at: [x, y, side * (v.plan.flank?.(x, y) ?? z)], side, where: `${front ? 'avant' : 'arrière'} ${side > 0 ? 'droite' : 'gauche'}` };
  };
  const fuel = v.thermal ? port('carburant', right ? 1 : -1, v.plan.mid && t.cx > 0) : null;
  const plug = v.power && v.power.battery.spec.kWh >= PLUG_KWH ? port('charge', fuel && !right ? 1 : -1, false) : null;
  return { carburant: fuel, charge: plug };
}

/** Un plein complet prend de 15 à 20 s selon la taille du réservoir ; une recharge complète, une minute. */
export const fillTime = (litres: number): number => Math.min(20, Math.max(15, 15 + (litres - 45) / 9));
export const CHARGE_TIME = 60;
