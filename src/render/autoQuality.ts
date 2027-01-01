/**
 * Fluidité. Quand l'image ralentit, le jeu s'allège par petites touches : reflets et rétroviseurs moins souvent refaits, creux assombris, distance des
 * objets, circulation. Aucun de ces pas ne refabrique une matière ou une texture, donc aucun ne provoque d'à-coup. La définition de l'image n'est touchée
 * qu'en dernier recours, et seulement là où `max` le permet. Quand la carte graphique retrouve de la marge, tout revient.
 */
export const DROPS = 5;
export class AutoQuality {
  /**
   * Allègements en cours (0 à `DROPS`) : 1 reflets et rétroviseurs plus rares ; 2 creux, brume en volume et route miroir coupés ; 3 objets et voitures
   * simplifiés plus près ; 4 moins de circulation, distance réduite ; 5 plus de rue reflétée ni de rétroviseurs calculés.
   */
  drop = 0;
  fps = 60;
  /** Nombre de pas permis : 5, ou 7 sur téléphone, petite carte et qualités minimale et basse (6 et 7 : image calculée un peu plus petite, puis agrandie). */
  max = DROPS;
  /**
   * Téléphone qui ne tient pas 60 images par seconde même allégé : trente images bien régulières valent mieux que quarante qui hésitent, et il chauffe
   * moins. `mobile` l'autorise, `half` dit que c'est en cours.
   */
  mobile = false;
  half = false;
  private bad = 0;
  private good = 0;
  /** Secondes avant de rendre un effet ; elles s'allongent chaque fois qu'un effet rendu fait de nouveau ramer. */
  private hold = 0;
  private wait = 12;
  /** Premières secondes : la carte graphique prépare ses programmes, les saccades n'y disent rien de sa puissance. */
  private warm = 3;

  /** @param dt durée réelle de l'image (s). @returns vrai si un réglage vient de changer. */
  update(dt: number): boolean {
    if (dt <= 0 || dt > 0.4) return false; // onglet en arrière-plan, chargement
    if (this.warm > 0) {
      this.warm -= dt;
      return false;
    }
    this.fps += (1 / dt - this.fps) * (1 - Math.exp(-dt / 0.6));
    if (this.half) return false;
    this.hold = Math.max(0, this.hold - dt);
    this.bad = this.fps < 52 ? this.bad + dt : 0;
    this.good = this.fps > 57.5 ? this.good + dt : 0;
    if (this.bad > 0.8 && this.drop < this.max && !this.capped) {
      if (this.back) this.wait = Math.min(this.wait * 2.5, 240);
      if (this.drop === 0) this.start = this.fps;
      this.back = false;
      return this.set(this.drop + 1);
    }
    if (this.mobile && this.bad > 5 && this.drop === this.max && this.fps < 48) {
      this.half = true;
      return this.set(this.drop);
    }
    if (this.bad > 4 && !this.mobile && this.drop === this.max && !this.capped && this.fps < this.start + 3) {
      // tout est allégé et rien n'a changé : ce n'est pas le dessin qui limite (économie d'énergie, écran à 30 images) ; on rend les effets
      this.capped = true;
      return this.set(1);
    }
    if (this.good > 5 && this.drop > 0 && this.hold === 0 && !this.capped) {
      this.back = true;
      return this.set(this.drop - 1);
    }
    return false;
  }
  /** Le dernier changement rendait un effet ; images par seconde avant tout allègement ; cadence bridée ailleurs que par le dessin. */
  private back = false;
  private start = 0;
  private capped = false;

  private set(drop: number): boolean {
    this.drop = drop;
    this.hold = this.wait;
    this.bad = this.good = 0;
    return true;
  }

  reset(): void {
    this.bad = this.good = this.hold = this.drop = 0;
    this.wait = 12;
    this.back = this.capped = this.half = false;
    this.warm = Math.max(this.warm, 1.5);
  }
}
