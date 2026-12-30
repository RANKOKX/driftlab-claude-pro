import { Vector3 } from 'three';
import type { Accumulator, ChassisState } from './corner';
import { GRAVITY, clamp } from './math';

const RHO = 1025; // kg/m³, eau de mer
/** Dessous et dessus de la coque (repère châssis, m), et découpe en colonnes. */
const FLOOR = -0.3;
const ROOF = 0.72;
const NX = 5;
const NZ = 2;
const LEN = 4.1;
const WIDTH = 1.7;
const AREA = (LEN * WIDTH) / (NX * NZ);
/** Part du volume extérieur qui chasse vraiment de l'eau (passages de roue et moteur sont ouverts dessous). */
const FILL = 0.74;
const CABIN = 5.3; // m³ que l’eau peut occuper : habitacle, coffre et compartiment moteur

/**
 * La voiture dans l'eau. Poussée d'Archimède colonne par colonne sous la surface des vagues, freinage de l'eau, et eau qui entre par les joints et
 * les vitres : elle flotte une à deux minutes, s'enfonce du côté du moteur, puis coule.
 */
export class Flotation {
  /** Eau entrée dans l'habitacle et le coffre (m³). */
  inside = 0;
  /** Part de la coque sous l'eau (0 à 1), et prise d'air noyée. */
  sunk = 0;
  drowned = false;
  private readonly r = new Vector3();
  private readonly f = new Vector3();
  private readonly t = new Vector3();
  private readonly v = new Vector3();

  /** @param surface altitude de l'eau en un point. @param open portière ou vitre ouverte : l'eau entre bien plus vite. */
  step(dt: number, ch: ChassisState, acc: Accumulator, surface: (x: number, z: number) => number, open: boolean): void {
    const { r, f, t, v } = this;
    let wet = 0;
    for (let i = 0; i < NX; i++)
      for (let j = 0; j < NZ; j++) {
        const x = ((i + 0.5) / NX - 0.5) * LEN;
        const z = ((j + 0.5) / NZ - 0.5) * WIDTH;
        // l'avant et l'arrière sont plus bas que le toit
        const H = (Math.abs(x) > 1.2 ? 0.34 : ROOF) - FLOOR;
        r.set(x, FLOOR + H / 2, z).applyQuaternion(ch.quat);
        // étendue verticale de la colonne, quelle que soit l'inclinaison (la voiture peut se retourner)
        const e = 0.5 * (H * Math.abs(ch.up.y) + (LEN / NX) * Math.abs(ch.fwd.y) + (WIDTH / NZ) * Math.abs(ch.right.y));
        const s = clamp((surface(ch.pos.x + r.x, ch.pos.z + r.z) - (ch.pos.y + r.y - e)) / (2 * e), 0, 1);
        if (s <= 0) continue;
        const d = s * H;
        wet += s;
        r.y -= e * (1 - s); // centre de poussée
        v.crossVectors(ch.angVel, r).add(ch.vel);
        f.set(0, RHO * GRAVITY * AREA * d * FILL, 0);
        // l'eau résiste : surtout de travers et verticalement, un peu en long
        const along = v.dot(ch.fwd);
        const side = v.dot(ch.right);
        const k = 0.5 * RHO * d * AREA;
        f.addScaledVector(ch.fwd, -k * (0.5 * along * Math.abs(along) + 0.55 * along)).addScaledVector(ch.right, -k * (1.3 * side * Math.abs(side) + 0.9 * side));
        f.y -= RHO * AREA * Math.min(d, 0.5) * (0.7 * v.y * Math.abs(v.y) + 1.1 * v.y);
        acc.force.add(f);
        acc.torque.add(t.crossVectors(r, f));
      }
    this.sunk = wet / (NX * NZ);
    if (this.sunk <= 0) {
      this.inside = Math.max(0, this.inside - dt * 0.02);
      this.drowned = false;
      return;
    }
    // entrée d'eau : débit d'un orifice, v = √(2·g·h)
    const h = this.sunk * (ROOF - FLOOR);
    this.inside = Math.min(CABIN, this.inside + dt * (open ? 0.11 : 0.021) * Math.sqrt(2 * GRAVITY * h));
    // l'eau embarquée pèse au fond, et va vers l'avant, plus lourd
    r.set(0.25, -0.22, 0).applyQuaternion(ch.quat);
    f.set(0, -RHO * GRAVITY * this.inside * FILL, 0);
    acc.force.add(f);
    acc.torque.add(t.crossVectors(r, f));
    r.set(1.6, 0.16, 0).applyQuaternion(ch.quat);
    this.drowned = surface(ch.pos.x + r.x, ch.pos.z + r.z) > ch.pos.y + r.y;
  }

  reset(): void {
    this.inside = this.sunk = 0;
    this.drowned = false;
  }
}
