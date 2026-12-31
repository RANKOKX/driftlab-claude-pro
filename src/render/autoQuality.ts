import { clamp } from '../sim/math';

/**
 * Qualité automatique. La voiture passe avant la ville : tant que l'image n'est pas fluide, ce sont d'abord les effets les plus lourds puis le décor
 * qui s'allègent (`drop`), et seulement ensuite la netteté qui baisse. Quand la carte graphique a de la marge, tout remonte dans l'ordre inverse. Un niveau qui a déjà fait
 * ramer n'est pas réessayé tout de suite, pour ne pas osciller.
 */
export const DROPS = 4;
export class AutoQuality {
  /** Part de la netteté demandée (0,5 à 1). */
  scale = 1;
  /**
   * Allègements en cours (0 à `DROPS`) : 1 lissage rapide et reflets une image sur deux, 2 brume d'un bloc, route sans reflet et particules du
   * processeur, 3 ombres simples et moins d'objets, 4 ni creux assombris ni rue reflétée.
   */
  drop = 0;
  fps = 60;
  private bad = 0;
  private good = 0;
  private ceiling = 1;
  /** Secondes avant de réessayer un niveau trop lourd, pour la netteté et pour le décor. */
  private hold = 0;
  private holdCity = 0;
  /** Premières secondes : la carte graphique prépare ses programmes, les saccades n'y disent rien de sa puissance. */
  private warm = 4;

  /** @param dt durée réelle de l'image (s). @param whole faux : les effets sont choisis par le joueur, seule la définition bouge. @returns vrai si un réglage vient de changer. */
  update(dt: number, whole = true): boolean {
    if (dt <= 0 || dt > 0.4) return false; // onglet en arrière-plan, chargement
    if (this.warm > 0) {
      this.warm -= dt;
      return false;
    }
    this.fps += (1 / dt - this.fps) * (1 - Math.exp(-dt / 0.6));
    this.hold = Math.max(0, this.hold - dt);
    this.holdCity = Math.max(0, this.holdCity - dt);
    if (this.hold === 0) this.ceiling = Math.min(1, this.ceiling + dt * 0.002);
    this.bad = this.fps < 47 ? this.bad + dt : 0;
    this.good = this.fps > 57 ? this.good + dt : 0;
    if (this.bad > 0.9) {
      if (whole && this.drop < DROPS) {
        this.holdCity = 60;
        return this.set(this.scale, this.drop + 1);
      }
      if (this.scale > 0.5) {
        this.ceiling = this.scale * 0.95;
        this.hold = 40;
        return this.set(this.scale * clamp(Math.sqrt(this.fps / 56), 0.72, 0.92), this.drop);
      }
    }
    if (this.good > 3) {
      if (this.scale < this.ceiling - 0.03) return this.set(Math.min(this.scale * 1.08, this.ceiling), this.drop);
      if (this.scale > 0.97 && this.drop > 0 && this.holdCity === 0) {
        this.holdCity = 20;
        return this.set(this.scale, this.drop - 1);
      }
    }
    return false;
  }

  private set(s: number, drop: number): boolean {
    this.scale = clamp(s, 0.5, 1);
    this.drop = drop;
    this.bad = this.good = 0;
    return true;
  }

  reset(): void {
    this.scale = this.ceiling = 1;
    this.bad = this.good = this.hold = this.holdCity = this.drop = 0;
  }
}
