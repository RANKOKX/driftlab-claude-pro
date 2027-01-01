const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

/** Écran de chargement : au démarrage, et quand une qualité demande de refabriquer une partie du jeu. Une barre qui avance, et son pourcentage. */
export class Loading {
  private readonly el = document.getElementById('loading')!;
  private readonly msg = document.getElementById('loadmsg')!;
  private readonly bar = document.querySelector<HTMLElement>('#loadbar i');
  private readonly pct = document.getElementById('loadpct') ?? document.createElement('output');
  private part = 0;

  constructor() {
    this.pct.id = 'loadpct';
    if (!this.pct.isConnected) this.msg.parentElement!.append(this.pct);
    // la barre glisse par un agrandissement : elle avance encore pendant que le jeu est occupé à fabriquer
    if (this.bar) Object.assign(this.bar.style, { width: '100%', transformOrigin: '0 50%', transform: 'scaleX(0)' });
  }

  /** @param part avancement, de 0 à 1. @param during durée attendue de l'étape qui commence (s) : la barre y glisse doucement jusqu'à `toward`. */
  set(text: string | null, part: number, toward = part, during = 0.3): void {
    this.part = Math.min(1, Math.max(0, part));
    if (text !== null) this.msg.textContent = text;
    this.pct.textContent = `${Math.round(this.part * 100)} %`;
    if (!this.bar) return;
    this.bar.style.transition = `transform ${during}s ${during > 0.3 ? 'cubic-bezier(.2,.7,.4,1)' : 'ease-out'}`;
    this.bar.style.transform = `scaleX(${Math.max(this.part, toward).toFixed(4)})`;
  }

  /** Annonce une étape, et laisse au navigateur le temps de l'afficher avant qu'elle ne commence. */
  async step(text: string, part: number, toward = part, during = 0.3): Promise<void> {
    this.set(text, part, toward, during);
    await frame();
    await frame();
  }

  /** Fait un travail découpé en morceaux, en rendant la main une trentaine de fois par seconde : la barre suit. */
  async run(work: Iterable<number>, from: number, to: number): Promise<void> {
    let t = performance.now();
    for (const k of work) {
      if (performance.now() - t < 30) continue;
      this.set(null, from + (to - from) * k, undefined, 0.12);
      await frame();
      t = performance.now();
    }
    this.set(null, to);
  }

  async open(text: string): Promise<void> {
    if (this.bar) this.bar.style.transition = 'none';
    this.set(text, 0, 0, 0);
    this.el.classList.remove('done');
    await frame();
    await frame();
  }

  close(): void {
    this.el.classList.add('done');
  }

  fail(text: string): void {
    this.msg.textContent = text;
    this.pct.textContent = '';
  }
}
