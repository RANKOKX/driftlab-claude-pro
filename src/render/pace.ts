/** Cadence : régulière (le jeu trouve celle que l'ordinateur tient sans accroc), ou toutes les images que l'écran accepte. */
export type Rhythm = 'auto' | 'max';

const KEY = 'driftlab-cadence';
/** Fenêtre de mesure (ms). */
const WINDOW = 1400;

/**
 * Régularité de l'image. Un écran se rafraîchit à intervalles fixes, 60, 100 ou 144 fois par seconde, et trois choses font saccader un jeu qui affiche
 * pourtant beaucoup d'images :
 * - une image prête un peu trop tard reste un rafraîchissement de plus à l'écran. Une image sur cinq en retard donne encore 83 images par seconde à 100 Hz,
 *   mais par à-coups de 10 et 20 ms. Mieux vaut alors une image tous les deux rafraîchissements, toujours ;
 * - l'heure donnée à chaque image tremble, sous Windows surtout : la voiture avance de 8 puis de 12 ms entre deux images montrées à 10 ms d'écart. Le temps
 *   est donc compté en rafraîchissements entiers ;
 * - une image finie tantôt avant, tantôt après le rafraîchissement suivant est montrée irrégulièrement, alors que le compteur affiche bien 100 images
 *   par seconde. Le jeu prend donc une image d'avance (`ahead`) : elle est montrée au rafraîchissement d'après, toujours au même moment, et la suivante
 *   se calcule pendant ce temps. Un travail un peu plus long de temps en temps ne se voit plus.
 */
export class Pace {
  /** Durée d'un rafraîchissement de l'écran (ms). */
  period = 1000 / 60;
  /** L'écran a été mesuré. */
  known = false;
  /** Une image calculée tous les n rafraîchissements. */
  every = 1;
  /**
   * Une image d'avance : celle qui vient d'être calculée n'est montrée qu'au tour suivant, et la prochaine se calcule pendant que le navigateur l'affiche.
   */
  ahead = false;
  private way: Rhythm = 'auto';
  get mode(): Rhythm {
    return this.way;
  }
  set mode(m: Rhythm) {
    if (m === this.way) return;
    this.way = m;
    if (m === 'max') [this.every, this.ahead] = [1, false];
    this.rest();
  }
  /** Plus petite cadence permise (images par seconde). */
  least = 47;
  /** L'écran bat la mesure ; sinon il suit le jeu (cadence variable), et le temps est seulement adouci. */
  steady = true;

  // dernier relevé, refait toutes les `WINDOW` ms
  /** Part des images arrivées en retard. */
  late = 0;
  /** Travail d'une image (le plus long du processeur ou de la carte graphique, neuf fois sur dix), en part du temps disponible. */
  load = 0;
  /** Plus longue image (ms). */
  worst = 0;
  /** Un nouveau relevé est prêt : lu une fois, il redevient faux. */
  fresh = false;

  private beat = 0;
  private drawn = 0;
  private readonly gaps: number[] = [];
  private seen = 0;
  private doubt = 0;
  private debt = 0;
  private readonly last: number[] = [];
  private all = 0;
  private slow = 0;
  private span = 0;
  private top = 0;
  private readonly works: number[] = [];
  private readonly sums: number[] = [];
  private tardy = 0;
  private asked = 0;
  private calm = 0;
  /** Temps (ms) où les retards ne comptent pas : chargement, changement de vue ou de qualité. */
  private grace = 2500;

  constructor() {
    try {
      const was = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { period: number; every: number } | null;
      if (was && was.period > 2 && was.period < 40 && was.every >= 1 && was.every <= 8) {
        this.period = was.period;
        this.every = was.every;
      }
    } catch {
      // navigation privée : la cadence est retrouvée en quelques secondes
    }
  }

  /** Fréquence de l'écran (Hz), et images par seconde visées. */
  get hertz(): number {
    return 1000 / this.period;
  }
  get goal(): number {
    return 1000 / (this.period * this.every);
  }

  /** Écoute l'écran pendant que la page n'a rien à faire (menu de départ) : c'est là que ses intervalles sont les plus nets. */
  listen(count = 90): void {
    let was = 0;
    const own: number[] = [];
    const hear = (now: number): void => {
      if (was && now - was > 2 && now - was < 70) own.push(now - was);
      was = now;
      if (own.length < count && !this.drawn) return void requestAnimationFrame(hear);
      if (own.length < 20 || this.known) return;
      const p = screenPeriod(own);
      if (p) this.settle(p);
    };
    requestAnimationFrame(hear);
  }

  private settle(p: number): void {
    const old = this.period;
    const first = !this.known;
    this.period = p;
    this.known = true;
    // écran rapide : si peu de temps par image que l'on commence avec de l'avance ; elle est rendue si la machine n'en a pas besoin
    this.ahead = this.way !== 'max' && p < 14;
    this.debt = this.doubt = 0;
    this.gaps.length = 0;
    if (Math.abs(p / old - 1) < 0.06) return;
    // autre écran que la dernière fois : on recommence à toute vitesse ; changé en cours de jeu : à peu près autant d'images par seconde qu'avant
    this.every = first ? 1 : Math.min(Math.max(1, Math.round((old * this.every) / p)), this.most);
    this.keep();
  }

  /** À chaque rafraîchissement. @param now heure donnée par le navigateur (ms). @returns vrai s'il faut calculer une image. */
  tick(now: number): boolean {
    const gap = now - this.beat;
    this.beat = now;
    if (gap > 2 && gap < 70) {
      this.gaps.push(gap);
      if (this.gaps.length > 150) this.gaps.shift();
      if (++this.seen % 30 === 0) this.hear();
    }
    return this.every === 1 || now - this.drawn > (this.every - 0.5) * this.period;
  }

  /** En jouant, la durée connue est vérifiée et affinée ; une fenêtre passée sur un autre écran se reconnaît à ses intervalles. */
  private hear(): void {
    const { gaps } = this;
    if (gaps.length < 60) return;
    if (!this.known) {
      const p = screenPeriod(gaps);
      if (p) this.settle(p);
      return;
    }
    const miss = offbeat(gaps, this.period);
    if (miss < 0.75) {
      this.steady = true;
      this.doubt = 0;
      let [t, n] = [0, 0];
      for (const g of gaps) {
        const k = Math.max(1, Math.round(g / this.period));
        if (Math.abs(g / k / this.period - 1) > 0.2) continue;
        t += g;
        n += k;
      }
      if (n > 40) this.period += (t / n - this.period) * 0.3;
      return;
    }
    if (++this.doubt < 4) return;
    const p = screenPeriod(gaps);
    if (p && Math.abs(p / this.period - 1) > 0.03) this.settle(p);
    else this.steady = false;
    this.doubt = 0;
  }

  /** Une image commence. @returns temps à simuler (s), compté en rafraîchissements entiers. */
  step(now: number): number {
    const raw = now - this.drawn;
    this.drawn = now;
    if (!(raw > 0) || raw > 250) {
      this.debt = 0;
      this.last.length = 0;
      return Math.min(Math.max(raw || 0, 0), 50) / 1000;
    }
    this.note(raw);
    if (this.steady && this.known) {
      const n = Math.max(1, Math.round(raw / this.period));
      this.debt += raw - n * this.period;
      // l'horloge et l'écran ne battent jamais tout à fait ensemble : l'écart est rattrapé à doses invisibles
      const fix = Math.min(0.03 * this.period, Math.max(-0.03 * this.period, this.debt * 0.04));
      this.debt -= fix;
      if (Math.abs(this.debt) > 2.5 * this.period) this.debt = 0;
      return (n * this.period + fix) / 1000;
    }
    this.last.push(raw);
    if (this.last.length > 6) this.last.shift();
    const mean = this.last.reduce((a, b) => a + b, 0) / this.last.length;
    this.debt += raw - mean;
    const fix = this.debt * 0.08;
    this.debt -= fix;
    return (mean + fix) / 1000;
  }

  /** Travail de l'image qui vient d'être faite (ms) : processeur, et carte graphique si son temps est connu. */
  worked(cpu: number, card: number): void {
    if (this.grace > 0) return;
    this.works.push(Math.max(cpu, card));
    this.sums.push(0.4 * cpu + (card || 0.6 * cpu));
  }
  /** Au rafraîchissement suivant, la carte graphique avait-elle fini l'image ? */
  finished(yes: boolean): void {
    if (this.grace > 0) return;
    this.asked++;
    if (!yes) this.tardy++;
  }
  /** Une image calculée n'a pas pu être montrée à son heure. */
  slip(): void {
    if (this.grace <= 0) this.slow++;
  }

  private note(raw: number): void {
    if (this.grace > 0) {
      this.grace -= raw;
      return;
    }
    this.all++;
    this.span += raw;
    this.top = Math.max(this.top, raw);
    if (raw > (this.every + 0.5) * this.period) this.slow++;
    if (this.span < WINDOW || this.all < 20) return;
    this.works.sort((a, b) => a - b);
    this.late = Math.min(1, this.slow / this.all);
    this.load = (this.works[Math.floor(this.works.length * 0.9)] ?? 0) / (this.every * this.period);
    this.worst = this.top;
    this.fresh = true;
    this.lead();
    this.clear();
  }
  private clear(): void {
    this.all = this.slow = this.span = this.top = this.tardy = this.asked = 0;
    this.works.length = this.sums.length = 0;
  }

  /**
   * Faut-il une image d'avance ? Oui dès que des images finissent trop près du rafraîchissement où elles doivent être montrées ; non quand la machine finit
   * toujours bien avant. Un écran à 60 images laisse plus de marge : elle n'y sert qu'en cas de vrai besoin.
   */
  private lead(): void {
    if (!this.known || this.mode === 'max') return;
    this.sums.sort((a, b) => a - b);
    const end = (this.sums[Math.floor(this.sums.length * 0.95)] ?? 0) / (this.every * this.period);
    const tardy = this.asked ? this.tardy / this.asked : 0;
    // toujours finie à l'heure, ou toujours une fois trop tard : l'image est régulière ; c'est l'hésitation entre les deux qui se voit
    const torn = Math.min(tardy, 1 - tardy) > 0.08;
    if (!this.ahead && (this.period < 14 ? end > 0.72 || tardy > 0.05 : end > 0.9 || (end > 0.6 && (torn || this.late > 0.04)))) {
      this.ahead = true;
      this.calm = 0;
      this.rest(300);
    } else if (this.ahead) {
      // on ne la rend qu'après un long moment très calme : chaque changement se voit une fois
      this.calm = end > 0 && end < 0.45 && this.late < 0.02 ? this.calm + 1 : 0;
      if (this.calm < 14) return;
      this.ahead = false;
      this.calm = 0;
      this.rest(300);
    }
  }

  /** L'image calculée attend-elle un autre moment pour passer à l'écran ? */
  get held(): boolean {
    return this.ahead || this.every > 1;
  }
  /** Est-ce ce moment ? À cadence réduite sans image d'avance, elle passe juste avant que la suivante ne se calcule. */
  due(now: number): boolean {
    return this.ahead ? this.every === 1 || now - this.drawn > (this.every - 0.5) * this.period : now - this.drawn > (this.every - 1.5) * this.period;
  }

  /** Écran de chargement : le temps passe sans que rien ne soit à rattraper. */
  idle(now: number): void {
    this.drawn = this.beat = now;
    this.debt = 0;
  }

  /** Après un chargement, un changement de vue, de lieu ou de qualité : les premières images ne disent rien de la machine. */
  rest(ms = 1200): void {
    this.grace = Math.max(this.grace, ms);
    this.fresh = false;
    this.clear();
  }

  /** Plus grand écart permis entre deux images, en rafraîchissements. */
  private get most(): number {
    return Math.max(1, Math.floor(1000 / (this.least * this.period) + 0.02));
  }
  /** Une image de moins par tour d'écran. @returns faux si l'image deviendrait trop rare. */
  slower(): boolean {
    if (this.mode === 'max' || !this.known || this.every >= this.most) return false;
    this.every++;
    this.keep();
    return true;
  }
  faster(): boolean {
    if (this.every === 1) return false;
    this.every--;
    this.keep();
    return true;
  }
  private keep(): void {
    this.rest(500);
    try {
      localStorage.setItem(KEY, JSON.stringify({ period: this.period, every: this.every }));
    } catch {
      // tant pis
    }
  }
}

/** À quel point des intervalles tombent à côté des multiples de `p` : 0 juste dessus, 1 au hasard. */
function offbeat(gaps: readonly number[], p: number): number {
  let s = 0;
  for (const g of gaps) s += Math.min(0.5, Math.abs(g / p - Math.max(1, Math.round(g / p))));
  return s / gaps.length / 0.25;
}

/** Durée d'un rafraîchissement d'après des intervalles qui en sont des multiples, à un tremblement près. 0 : rien de net. */
export function screenPeriod(gaps: readonly number[]): number {
  let best = 0;
  let least = 0.62;
  // de 24 à 540 Hz, par pas de 1,5 %
  for (let p = 1000 / 24; p > 1000 / 540; p *= 0.985) {
    const miss = offbeat(gaps, p);
    if (miss < least) [least, best] = [miss, p];
  }
  for (let k = 0; best && k < 3; k++) {
    let [t, n] = [0, 0];
    for (const g of gaps) {
      const m = Math.max(1, Math.round(g / best));
      if (Math.abs(g / best - m) > 0.35) continue;
      t += g;
      n += m;
    }
    if (n) best = t / n;
  }
  return best;
}
