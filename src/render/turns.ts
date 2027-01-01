/**
 * Travaux qui ne sont pas refaits à chaque image : rétroviseurs, rue reflétée dans la peinture, compteurs, affichages. Chacun a son propre rythme, en
 * secondes : un écran à 144 images n'en demande pas plus qu'un écran à 60. Et ils passent à tour de rôle : deux gros travaux qui tombaient parfois dans la
 * même image, parfois dans aucune, la rendaient tantôt longue, tantôt courte, et c'est cela que l'œil voit comme une saccade.
 */
export class Turns<K extends string> {
  private readonly since = new Map<K, number>();
  private readonly now = new Set<K>();
  private readonly line: { k: K; late: number }[] = [];

  /**
   * Une image commence. @param want période voulue (s) de chaque travail utile en ce moment ; les autres sont oubliés.
   * @param busy un autre gros travail est déjà prévu dans cette image : il compte pour un tour.
   */
  next(dt: number, want: Partial<Record<K, number>>, busy = false): void {
    const { since, now, line } = this;
    now.clear();
    line.length = 0;
    let load = 0;
    for (const k of since.keys()) if (want[k] === undefined) since.delete(k);
    for (const k of Object.keys(want) as K[]) {
      const age = (since.get(k) ?? 9) + dt; // jamais fait : tout de suite
      since.set(k, age);
      const late = age / Math.max(want[k]!, 1e-3);
      load += Math.min(1, dt / Math.max(want[k]!, 1e-3));
      if (late > 0.96) line.push({ k, late });
    }
    // autant de travaux dans chaque image : juste assez pour que tous tiennent leur rythme
    let room = Math.max(1, Math.ceil(load - 0.1)) - (busy ? 1 : 0);
    line.sort((a, b) => b.late - a.late);
    for (const { k, late } of line) {
      if (room-- <= 0 && late < 100) break;
      now.add(k);
      since.set(k, Math.min(Math.max(since.get(k)! - want[k]!, 0), 0.5 * want[k]!));
    }
  }

  /** Est-ce le tour de ce travail ? */
  has(k: K): boolean {
    return this.now.has(k);
  }
  /** À refaire dès que possible. */
  ask(k: K): void {
    this.since.set(k, 9);
  }
}
