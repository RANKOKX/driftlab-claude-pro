import { clamp } from './math';

/**
 * État de dégâts causés par le feu et l'explosion. Chaque composant a une santé 1 → 0 :
 * - moteur : mort à 0 (ne démarre plus) ;
 * - pneus : le caoutchouc qui brûle perd son adhérence ;
 * - freins : une durite brûlée (santé < 0,3) fait chuter la pression du circuit ;
 * - carrosserie : degré de carbonisation (rendu).
 */
export class DamageState {
  engine = 1;
  /** Usure, chaleur ou choc laissent un filet de puissance au moteur : la voiture rentre en mode dégradé. Seuls un long incendie ou une explosion le tuent. */
  destroyed = false;
  static readonly LIMP = 0.14;
  readonly tires = [1, 1, 1, 1]; // AVG, AVD, ARG, ARD
  brakeFront = 1;
  brakeRear = 1;
  body = 0;
  /** Batterie : le feu l'échauffe, l'explosion ou un choc violent la détruit (tension et capacité s'effondrent). */
  battery = 1;

  /** @param fire intensité du feu sur la voiture (0..1), dt en s. Le réservoir est à l'arrière : l'arrière brûle plus vite. */
  update(dt: number, fire: number): void {
    if (fire <= 0) return;
    this.tires[0] = Math.max(0, this.tires[0] - 0.025 * fire * dt);
    this.tires[1] = Math.max(0, this.tires[1] - 0.025 * fire * dt);
    this.tires[2] = Math.max(0, this.tires[2] - 0.045 * fire * dt);
    this.tires[3] = Math.max(0, this.tires[3] - 0.045 * fire * dt);
    this.brakeFront = Math.max(0, this.brakeFront - 0.03 * fire * dt);
    this.brakeRear = Math.max(0, this.brakeRear - 0.06 * fire * dt);
    this.engine = Math.max(0, this.engine - 0.015 * fire * dt); // une minute dans les flammes : il n'en reste rien
    this.body = Math.min(1, this.body + 0.04 * fire * dt);
    this.battery = Math.max(0, this.battery - 0.05 * fire * dt);
  }

  /** Abîme le moteur de `x`, sans descendre sous le mode dégradé. */
  hurt(x: number): void {
    this.engine = Math.max(this.destroyed ? 0 : Math.min(this.engine, DamageState.LIMP), this.engine - x);
  }

  onExplosion(): void {
    this.destroyed = true;
    this.engine = Math.max(0, this.engine - 0.6);
    for (let i = 0; i < 4; i++) this.tires[i] = Math.max(0, this.tires[i] - 0.5);
    this.brakeFront = Math.max(0, this.brakeFront - 0.4);
    this.brakeRear = Math.max(0, this.brakeRear - 0.4);
    this.body = Math.min(1, this.body + 0.5);
    this.battery = Math.max(0, this.battery - 0.7);
  }

  /** Surrégime mécanique (rétrogradage trop court : les roues emballent le moteur au-delà du rupteur) : soupapes et bielles souffrent. */
  onOverrev(dt: number, rpm: number, limit = 8300): void {
    const x = Math.max(0, rpm - limit) / (0.18 * limit);
    this.hurt(0.6 * x * x * dt);
  }

  /** Choc violent : bornes arrachées, plaques endommagées. La batterie faiblit, mais garde de quoi redémarrer. */
  onHardImpact(): void {
    this.battery = Math.max(Math.min(this.battery, 0.55), this.battery - 0.15);
  }

  gripScale(i: number): number {
    return 0.25 + 0.75 * clamp(this.tires[i] / 0.5, 0, 1);
  }

  get engineDead(): boolean {
    return this.engine <= 0.02;
  }
  get frontLineFailed(): boolean {
    return this.brakeFront < 0.3;
  }
  get rearLineFailed(): boolean {
    return this.brakeRear < 0.3;
  }

  reset(): void {
    this.destroyed = false;
    this.engine = 1;
    this.tires.fill(1);
    this.brakeFront = this.brakeRear = 1;
    this.body = 0;
    this.battery = 1;
  }
}
