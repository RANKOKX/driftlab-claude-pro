import { LEAN } from './lean';

const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

/** Images de l'écran de chargement : `public/chargement/1.webp` à `10.webp`, et leur version `-petit`. Pour en changer une, il suffit de la remplacer. */
export const PICTURES = 10;
/** Secondes avant de passer à la suivante, si le chargement dure. */
const STAY = 9;
const KEY = 'driftlab-images';

/** Tire la prochaine image : toutes passent avant qu'une seule ne revienne. @param left celles qui restent. @returns l'image, et le reste du paquet. */
export function draw(left: readonly number[], last = 0, random = Math.random): [number, number[]] {
  const all = Array.from({ length: PICTURES }, (_, i) => i + 1);
  const ok = left.filter((n) => all.includes(n));
  // paquet refait : pas deux fois de suite la même
  const deck = ok.length ? ok : all.filter((n) => n !== last);
  const n = deck[Math.floor(random() * deck.length)];
  return [n, deck.filter((k) => k !== n)];
}

/** Écran de chargement : au démarrage, et quand une qualité demande de refabriquer une partie du jeu. Une image, une barre qui avance, et son pourcentage. */
export class Loading {
  private readonly el = document.getElementById('loading')!;
  private readonly msg = document.getElementById('loadmsg')!;
  private readonly bar = document.querySelector<HTMLElement>('#loadbar i');
  private readonly pct = document.getElementById('loadpct') ?? document.createElement('output');
  private part = 0;
  /** Deux couches, qui se fondent l'une dans l'autre. */
  private readonly layers = [document.createElement('span'), document.createElement('span')];
  private top = 0;
  private turn = 0;
  private asked = 0;

  constructor() {
    this.pct.id = 'loadpct';
    if (!this.pct.isConnected) this.msg.parentElement!.append(this.pct);
    // la barre glisse par un agrandissement : elle avance encore pendant que le jeu est occupé à fabriquer
    if (this.bar) Object.assign(this.bar.style, { width: '100%', transformOrigin: '0 50%', transform: 'scaleX(0)' });
    for (const q of this.layers) q.className = 'pic';
    this.el.prepend(...this.layers);
  }

  /** Montre une image, puis une autre si le chargement dure. @param n laquelle ; absent : la prochaine du paquet. */
  picture(n?: number): void {
    window.clearInterval(this.turn);
    void this.paint(n ?? this.next());
    this.turn = window.setInterval(() => void this.paint(this.next()), STAY * 1000);
  }

  private next(): number {
    let [left, last]: [number[], number] = [[], 0];
    try {
      const q = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { left?: number[]; last?: number };
      [left, last] = [Array.isArray(q.left) ? q.left : [], Number(q.last) || 0];
    } catch {
      // rien d'enregistré : un paquet neuf
    }
    const [n, rest] = draw(left, last);
    try {
      localStorage.setItem(KEY, JSON.stringify({ left: rest, last: n }));
    } catch {
      // navigation privée : les images se répéteront peut-être
    }
    return n;
  }

  private async paint(n: number): Promise<void> {
    const mine = ++this.asked;
    // la version optimisée prend la petite image jusqu'aux écrans de 1800 pixels de large : moins à recevoir, moins à garder en mémoire
    const px = Math.max(window.innerWidth, window.innerHeight) * (window.devicePixelRatio || 1);
    const url = `${import.meta.env.BASE_URL}chargement/${n}${px < (LEAN.on ? 1800 : 1100) ? '-petit' : ''}.webp`;
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      return; // image absente ou réseau coupé : celle d'avant reste
    }
    if (mine !== this.asked) return;
    const [old, now] = [this.layers[this.top], this.layers[(this.top = 1 - this.top)]];
    now.style.backgroundImage = `url("${url}")`;
    now.classList.add('on');
    old.classList.remove('on');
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

  /** @param picture image à montrer ; absent : la prochaine. */
  async open(text: string, picture?: number): Promise<void> {
    if (this.bar) this.bar.style.transition = 'none';
    this.set(text, 0, 0, 0);
    this.picture(picture);
    this.el.classList.remove('done');
    await frame();
    await frame();
  }

  close(): void {
    window.clearInterval(this.turn);
    this.asked++;
    this.el.classList.add('done');
  }

  fail(text: string): void {
    window.clearInterval(this.turn);
    this.msg.textContent = text;
    this.pct.textContent = '';
  }
}
