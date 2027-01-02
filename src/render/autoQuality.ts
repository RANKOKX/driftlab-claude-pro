/** Ce que l'allègement lit de la cadence (voir `Pace`). */
interface Beat {
  /** Un nouveau relevé est prêt ; lu, il redevient faux. */
  fresh: boolean;
  /** Part des images en retard, et travail d'une image en part du temps disponible. */
  readonly late: number;
  readonly load: number;
  readonly every: number;
  readonly goal: number;
  slower(): boolean;
  faster(): boolean;
  rest(ms?: number): void;
}

/**
 * Fluidité. Quand l'image ralentit ou devient irrégulière, le jeu s'allège par petites touches : reflets et rétroviseurs moins souvent refaits, creux
 * assombris, distance des objets, circulation. Aucun de ces pas ne refabrique une matière ou une texture, donc aucun ne provoque d'à-coup. Si deux pas ne
 * suffisent pas sur un écran rapide, une image est montrée tous les deux rafraîchissements, mais toujours à l'heure. La définition de l'image n'est
 * touchée qu'en dernier recours, et seulement là où `max` le permet. Quand la machine retrouve de la marge, tout revient.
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
  /** Allègements tentés avant de ralentir la cadence. */
  first = 2;
  /** Le joueur laisse le jeu s'alléger ; sinon, seule la cadence s'adapte. */
  free = true;

  private bad = 0;
  private good = 0;
  /** Secondes avant de rendre un effet ou d'essayer plus vite ; elles s'allongent chaque fois qu'un essai rate. */
  private hold = 0;
  private wait = 12;
  /** Le dernier changement demandait plus à la machine ; relevés pendant lesquels on juge cet essai. */
  private trial = 0;
  private back: 'effet' | 'cadence' | null = null;
  /** Images par seconde avant tout allègement ; cadence bridée ailleurs que par le dessin. */
  private start = 0;
  private capped = false;

  /** Sans cadence à écouter : un relevé toutes les sept dixièmes de seconde, sur les seules images par seconde. */
  private readonly solo: boolean;
  private since = 0;
  private readonly pace: Beat;
  constructor(pace?: Beat) {
    this.solo = !pace;
    this.pace = pace ?? { fresh: false, late: 0, load: 0, every: 1, goal: 60, slower: () => false, faster: () => false, rest: () => undefined };
  }

  /** @param dt durée réelle de l'image (s). @returns vrai si un allègement vient de changer : les réglages sont à réappliquer. */
  update(dt: number): boolean {
    const { pace } = this;
    if (dt <= 0 || dt > 0.4) return false; // onglet en arrière-plan, chargement
    this.fps += (1 / dt - this.fps) * (1 - Math.exp(-dt / 0.6));
    this.hold = Math.max(0, this.hold - dt);
    if (this.solo && (this.since += dt) > 0.7) {
      this.since = 0;
      pace.fresh = true;
    }
    if (!pace.fresh) return false;
    pace.fresh = false;
    const goal = Math.min(60, pace.goal);
    const slow = this.fps < 0.88 * goal;
    const rough = pace.late > 0.07;
    this.bad = slow || rough ? this.bad + 1 : 0;
    this.good = !slow && pace.late < 0.025 && pace.load < 0.78 ? this.good + 1 : 0;
    const judged = this.trial > 0;
    if (this.trial > 0) this.trial--;
    else this.back = null;

    if (this.bad >= (judged || pace.late > 0.3 || this.fps < 0.7 * goal ? 1 : 2)) {
      if (judged && this.back) {
        // un essai plus ambitieux qui rate : retour en arrière, et le suivant attendra bien plus longtemps
        this.wait = Math.min(this.wait * 2.5, 400);
        const undo = this.back;
        this.back = null;
        this.trial = 0;
        if (undo === 'cadence' && pace.slower()) return this.settle();
        return this.set(Math.min(this.drop + 1, this.max));
      }
      if (this.drop === 0 && !this.start) this.start = this.fps;
      const can = this.free && !this.capped && this.drop < this.max;
      if (can && this.drop < this.first) return this.set(this.drop + 1);
      if (pace.slower()) return this.settle();
      if (can) return this.set(this.drop + 1);
      if (this.free && !this.capped && slow && this.bad > 6 && this.fps < this.start + 3) {
        // tout est allégé et rien n'a changé : ce n'est pas le dessin qui limite (économie d'énergie, écran à 30 images) ; on rend les effets
        this.capped = true;
        return this.set(1);
      }
      return false;
    }
    if (this.good < 3 || this.hold > 0) return false;
    // de la marge : d'abord les effets, puis la cadence, si le travail mesuré tient dans une image plus courte
    if (this.drop > 0 && !this.capped && pace.load < 0.66) {
      this.set(this.drop - 1);
      this.back = 'effet';
      this.trial = 4;
      return true;
    }
    if (pace.every > 1 && (pace.load * pace.every) / (pace.every - 1) < 0.74 && pace.faster()) {
      this.settle();
      this.back = 'cadence';
      this.trial = 4;
    }
    return false;
  }

  private set(drop: number): boolean {
    this.settle();
    if (drop === this.drop) return false;
    this.drop = drop;
    this.pace.rest(400);
    return true;
  }
  /** Un changement vient d'être fait : on laisse passer du temps avant le suivant. @returns faux : aucun réglage d'image n'a bougé. */
  private settle(): boolean {
    this.hold = this.wait;
    this.bad = this.good = 0;
    return false;
  }

  /** Autre qualité, autre voiture, autre lieu : on repart sans allègement. La cadence, elle, est gardée : elle dit ce que vaut la machine. */
  reset(): void {
    this.bad = this.good = this.drop = this.trial = this.start = 0;
    this.hold = 5;
    this.wait = 12;
    this.back = null;
    this.capped = false;
    this.place = '';
    this.known.clear();
    this.pace.rest(1500);
  }

  /** Allègement que chaque genre d'endroit a demandé la dernière fois : la ville n'en demande pas autant que la campagne. */
  private readonly known = new Map<string, number>();
  private place = '';
  private key = '';
  /**
   * La voiture entre en ville, ou en sort. L'allègement trouvé là-bas la dernière fois revient aussitôt : il n'est plus cherché de nouveau, image saccadée
   * après image saccadée, à chaque passage. @returns vrai si un allègement vient de changer.
   */
  enter(place: string): boolean {
    if (place === this.place) return false;
    if (this.place) {
      this.known.set(this.place, this.drop);
      this.store();
    }
    this.place = place;
    const was = this.known.get(place);
    if (!this.free || this.capped || was === undefined) return false;
    this.trial = 0;
    this.back = null;
    return this.set(Math.min(was, this.max));
  }
  /** Ce que la partie précédente avait trouvé, pour ces mêmes réglages. */
  recall(key: string): void {
    this.key = key;
    try {
      const was = JSON.parse(localStorage.getItem(MEMORY) ?? 'null') as { key: string; known: Record<string, number> } | null;
      if (was?.key !== key) return;
      for (const [k, n] of Object.entries(was.known)) if (Number.isInteger(n) && n >= 0 && n <= 7) this.known.set(k, n);
    } catch {
      // navigation privée : il est retrouvé en roulant
    }
  }
  private store(): void {
    try {
      localStorage.setItem(MEMORY, JSON.stringify({ key: this.key, known: Object.fromEntries(this.known) }));
    } catch {
      // tant pis
    }
  }
}
const MEMORY = 'driftlab-allegement';
