import * as THREE from 'three';
import './diagnostic.css';
import { recipes } from '../render/cityShadow';
import type { Gpu } from '../render/gpu';
import { Pass, blit, target } from '../render/pipeline';

/** Étapes d'une image, dans l'ordre où le processeur les fait. */
const STEPS = {
  commandes: 'Commandes',
  physique: 'Calcul de la voiture (physique)',
  voiture: 'Voiture : pièces, tôle, compteurs',
  ville: 'Ville et circulation',
  ecran: 'Affichages, carte et son',
  ciel: 'Ciel, pluie et mer',
  reflets: 'Rétroviseurs et reflets',
  dessin: 'Ordres de dessin',
} as const;
export type Step = keyof typeof STEPS;
/** Ligne du relevé : ce que c'est, et sa valeur. */
export type Fact = readonly [string, string];

const fr = (x: number, d = 1): string => x.toFixed(d).replace('.', ',');
const whole = (x: number): string => Math.round(x).toLocaleString('fr-FR');
const TIME_ELAPSED = 0x88bf;
const DISJOINT = 0x8fbb;

/**
 * Vitesse d'un seul cœur, sur le calcul que le jeu répète le plus (produits de matrices : la place de chaque pièce). Le meilleur de dix courts essais : les
 * autres programmes ne faussent pas la mesure. 100 : un cœur de serveur à 2,1 GHz.
 */
export function coreSpeed(): number {
  const [a, b, c] = [0, 1, 2].map((k) => Float64Array.from({ length: 16 }, (_, i) => (i % 5 ? 0.01 * (i + k) : 0.9)));
  const product = (): void => {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) c[4 * j + i] = a[i] * b[4 * j] + a[i + 4] * b[4 * j + 1] + a[i + 8] * b[4 * j + 2] + a[i + 12] * b[4 * j + 3];
  };
  let best = 0;
  for (let k = 0; k < 10; k++) {
    let n = 0;
    const t0 = performance.now();
    let t = t0;
    while (t - t0 < 16) {
      for (let i = 0; i < 400; i++) {
        product();
        b[i & 15] = c[(i + 5) & 15] * 0.5 + 0.1; // le résultat sert : le navigateur ne peut pas sauter le calcul
      }
      n += 400;
      t = performance.now();
    }
    best = Math.max(best, n / (t - t0));
  }
  return (100 * best) / CORE;
}
/** Produits par milliseconde sur ce cœur de référence. */
const CORE = 21500;

/** Vitesse de la carte graphique : le même dessin chargé, répété jusqu'à durer assez pour être mesuré. Millions de pixels par milliseconde, fois cent. */
function cardSpeed(r: THREE.WebGLRenderer): number {
  const t = target(1024, 1024, { type: THREE.UnsignedByteType });
  const p = new Pass('uniform float uT; void main() { vec3 p = vec3(vUv, uT); for (int i = 0; i < 48; i++) p = fract(sin(p.yzx * 12.9898 + p * 3.1 + uT) * 43.58); o = vec4(p, 1.0); }', { uT: { value: 0 } });
  const out = new Uint8Array(4);
  const draw = (n: number): number => {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      p.u.uT.value = Math.random();
      blit(r, p, t);
    }
    r.readRenderTargetPixels(t, 0, 0, 1, 1, out); // attend que la carte ait vraiment fini
    return performance.now() - t0;
  };
  draw(1);
  let n = 2;
  let ms = draw(n);
  while (ms < 20 && n < 2048) ms = draw((n *= 2));
  r.setRenderTarget(null);
  t.dispose();
  p.material.dispose();
  return (n * 1.048576 * 100) / Math.max(ms, 0.1);
}

interface Query {
  gl: WebGL2RenderingContext;
  free: WebGLQuery[];
  sent: WebGLQuery[];
}

/**
 * « Pourquoi ça rame ? » : chronomètre chaque étape de huit secondes de jeu, le travail de la carte graphique à part, et dit en clair ce qui bloque. Les
 * mêmes mesures sur deux ordinateurs se comparent ligne à ligne. En dehors d'une mesure, rien n'est chronométré.
 */
export class Diagnostic {
  private on = false;
  private running = false;
  private at = 0;
  /** Étapes de l'image en cours, et toutes les images du relevé : ce sont les plus longues qui expliquent les saccades. */
  private now: Partial<Record<Step, number>> = {};
  private all: { ms: number; steps: Partial<Record<Step, number>> }[] = [];
  private cooked = 0;
  private last = 0;
  private frames = 0;
  private gaps: number[] = [];
  private readonly sums = new Map<Step, number>();
  private card = { ms: 0, n: 0 };
  private calls = 0;
  private tris = 0;
  private query: Query | null = null;
  private asked: WebGLQuery | null = null;
  private readonly el = document.createElement('aside');

  /** @param facts ce que le jeu sait de lui-même : qualité, définition, voiture. */
  constructor(private readonly r: THREE.WebGLRenderer, private readonly gpu: Gpu, private readonly facts: () => Fact[], private readonly canvas: HTMLCanvasElement) {
    this.el.id = 'diag';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Pourquoi ça rame ?');
    document.body.append(this.el);
  }

  get open(): boolean {
    return this.el.classList.contains('full');
  }
  /** Un relevé est en cours : il a besoin du chronomètre de la carte graphique pour lui seul. */
  get busy(): boolean {
    return this.running;
  }

  // ---------------------------------------------------------------- relevé, appelé par la boucle de jeu

  begin(): void {
    if (!this.on) return;
    const t = performance.now();
    if (this.last) this.gaps.push(t - this.last);
    this.last = this.at = t;
    this.now = {};
    this.r.info.reset();
    const q = this.query;
    if (!q || q.sent.length > 6) return;
    const id = q.free.pop() ?? q.gl.createQuery();
    if (!id) return;
    q.gl.beginQuery(TIME_ELAPSED, id);
    this.asked = id;
  }

  /** Le temps écoulé depuis la marque d'avant appartient à cette étape. */
  mark(step: Step): void {
    if (!this.on) return;
    const t = performance.now();
    this.sums.set(step, (this.sums.get(step) ?? 0) + t - this.at);
    this.now[step] = (this.now[step] ?? 0) + t - this.at;
    this.at = t;
  }

  end(): void {
    if (!this.on) return;
    this.frames++;
    this.all.push({ ms: Object.values(this.now).reduce((a, b) => a + b, 0), steps: this.now });
    this.calls += this.r.info.render.calls;
    this.tris += this.r.info.render.triangles;
    const q = this.query;
    if (!q) return;
    if (this.asked) {
      q.gl.endQuery(TIME_ELAPSED);
      q.sent.push(this.asked);
      this.asked = null;
    }
    while (q.sent.length && q.gl.getQueryParameter(q.sent[0], q.gl.QUERY_RESULT_AVAILABLE)) {
      const id = q.sent.shift()!;
      if (!q.gl.getParameter(DISJOINT)) {
        this.card.ms += (q.gl.getQueryParameter(id, q.gl.QUERY_RESULT) as number) / 1e6;
        this.card.n++;
      }
      q.free.push(id);
    }
  }

  // ---------------------------------------------------------------- mesure

  async run(seconds = 8): Promise<void> {
    if (this.running) return;
    this.running = true;
    const wait = (ms: number): Promise<void> => new Promise((f) => setTimeout(f, ms));
    this.el.className = 'run';
    const text = document.createElement('p');
    text.textContent = 'Petit essai du processeur et de la carte graphique…';
    this.el.replaceChildren(text);
    await wait(120);
    const core = coreSpeed();
    const card = cardSpeed(this.r);
    const gl = this.r.getContext() as WebGL2RenderingContext;
    this.query = gl.getExtension('EXT_disjoint_timer_query_webgl2') ? { gl, free: [], sent: [] } : null;
    this.sums.clear();
    this.all = [];
    this.gaps = [];
    this.card = { ms: 0, n: 0 };
    this.frames = this.calls = this.tris = this.last = 0;
    text.textContent = 'Mesure : roule normalement…';
    await wait(900); // l'image reprend son rythme avant que l'on compte
    const auto = this.r.info.autoReset;
    this.r.info.autoReset = false;
    this.cooked = recipes.n;
    this.on = true;
    for (let s = seconds; s > 0; s--) {
      text.textContent = `Mesure : roule normalement… ${s}`;
      await wait(1000);
    }
    this.on = false;
    this.cooked = (recipes.n - this.cooked) / Math.max(this.frames, 1);
    this.r.info.autoReset = auto;
    for (const id of [...(this.query?.free ?? []), ...(this.query?.sent ?? [])]) gl.deleteQuery(id);
    this.query = null;
    this.show(core, card);
    this.running = false;
  }

  /** Saccades : images nettement plus longues que les autres, et l'étape qui les allonge. */
  private hitches(): { part: number; step: Step | null; more: number; worst: number } {
    const { all } = this;
    if (all.length < 30) return { part: 0, step: null, more: 0, worst: 0 };
    const mid = [...all].sort((a, b) => a.ms - b.ms)[all.length >> 1].ms;
    const long = all.filter((f) => f.ms > mid * 1.35 + 1.2);
    const rest = all.filter((f) => !long.includes(f));
    const mean = (of: typeof all, k: Step): number => of.reduce((a, f) => a + (f.steps[k] ?? 0), 0) / Math.max(of.length, 1);
    let step: Step | null = null;
    let more = 0;
    for (const k of Object.keys(STEPS) as Step[]) {
      const d = mean(long, k) - mean(rest, k);
      if (long.length && d > more) [step, more] = [k, d];
    }
    return { part: long.length / all.length, step, more, worst: Math.max(...all.map((f) => f.ms)) };
  }

  private show(core: number, card: number): void {
    const n = Math.max(this.frames, 1);
    const gaps = [...this.gaps].sort((a, b) => a - b);
    const T = gaps.reduce((a, b) => a + b, 0) / Math.max(gaps.length, 1) || 1;
    const slow = gaps[Math.floor(gaps.length * 0.99)] ?? T;
    const steps = (Object.keys(STEPS) as Step[]).map((k) => [k, (this.sums.get(k) ?? 0) / n] as const);
    const cpu = steps.reduce((a, [, ms]) => a + ms, 0);
    const gpu = this.card.n > 10 ? this.card.ms / this.card.n : null;
    const calls = this.calls / n;
    const mid = gaps[gaps.length >> 1] ?? T;
    const uneven = gaps.filter((g) => Math.abs(g - mid) > 0.35 * mid).length / Math.max(gaps.length, 1);
    const jolt = this.hitches();
    const verdict = this.explain(T, cpu, gpu, calls, steps, uneven, jolt);

    const facts: Fact[] = [
      ['Images par seconde', `${fr(1000 / T, 0)} en moyenne, ${fr(1000 / slow, 0)} dans les pires moments`],
      ['Durée d’une image', `${fr(T)} ms (16,7 pour 60 images par seconde)`],
      ['Régularité', `${fr(100 * uneven)} % d’images en avance ou en retard sur les autres`],
      ['Saccades', jolt.step ? `${fr(100 * jolt.part)} % d’images plus longues, surtout pendant « ${STEPS[jolt.step]} » (${fr(jolt.more)} ms de plus), la pire ${fr(jolt.worst)} ms` : 'aucune image nettement plus longue que les autres'],
      ['Matières recalculées', `${fr(this.cooked)} par image (zéro ou presque attendu)`],
      ['Processeur', `${fr(cpu)} ms par image, indice ${whole(core)}`],
      ['Carte graphique', `${gpu === null ? 'durée inconnue avec ce navigateur' : `${fr(gpu)} ms par image`}, indice ${whole(card)}`],
      ['Carte utilisée', this.gpu.name],
      ['Ordres de dessin', `${whole(calls)} par image, ${whole(this.tris / n)} triangles`],
      ...this.facts(),
      ['Navigateur', browser()],
    ];

    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), { textContent: text, className: cls });
    const head = make('header');
    const close = make('button', 'Fermer');
    close.type = 'button';
    close.addEventListener('click', () => this.hide());
    const copy = make('button', 'Copier le résultat', 'go');
    copy.type = 'button';
    head.append(make('h2', 'Pourquoi ça rame ?'), copy, close);
    const bars = make('div', '', 'bars');
    const line = (name: string, ms: number, cls = ''): void => {
      const r = make('div', '', `bar ${cls}`);
      const track = make('i');
      track.style.setProperty('--k', String(Math.min(1, ms / Math.max(T, 1))));
      r.append(make('span', name), track, make('b', `${fr(ms)} ms`));
      bars.append(r);
    };
    if (gpu !== null) line('Carte graphique, en même temps', gpu, 'card');
    for (const [k, ms] of [...steps].sort((a, b) => b[1] - a[1])) line(STEPS[k], ms);
    const list = make('dl');
    for (const [k, v] of facts) list.append(make('dt', k), make('dd', v));
    const all = ['DriftLab : pourquoi ça rame ?', ...verdict, '', ...facts.map(([k, v]) => `${k} : ${v}`), '', ...steps.map(([k, ms]) => `${STEPS[k]} : ${fr(ms, 2)} ms`)].join('\n');
    copy.addEventListener('click', () => {
      const done = (ok: boolean): void => void (copy.textContent = ok ? 'Copié' : 'Copie refusée par le navigateur');
      navigator.clipboard?.writeText(all).then(() => done(true), () => done(false)) ?? done(false);
    });
    this.el.replaceChildren(
      head,
      ...verdict.map((t, i) => make('p', t, i ? '' : 'main')),
      bars,
      list,
      make('p', 'Deux ordinateurs à comparer : fais la même mesure au même endroit, dans la même qualité. Les indices du processeur et de la carte disent lequel est le plus rapide, et de combien.', 'hint'),
    );
    this.el.className = 'full';
    close.focus();
  }

  hide(): void {
    this.el.className = '';
    this.canvas.focus();
  }

  /** Ce qui limite, en clair, et quoi faire. Première phrase : la cause. */
  private explain(T: number, cpu: number, gpu: number | null, calls: number, steps: readonly (readonly [Step, number])[], uneven: number, jolt: { part: number; step: Step | null; more: number }): string[] {
    const fps = 1000 / T;
    if (this.gpu.soft) return ['Le navigateur dessine avec le processeur : ta carte graphique ne travaille pas du tout.', 'Dans les paramètres du navigateur, cherche « accélération », active l’accélération graphique (ou matérielle), puis ferme-le et relance-le.'];
    const out: string[] = [];
    if (this.gpu.inner) out.push(`Le jeu est dessiné par « ${this.gpu.name} », la puce graphique du processeur.`, 'Si cet ordinateur a une vraie carte graphique, elle ne travaille pas. Branche l’écran sur la prise de la carte, pas sur celle de la carte mère. Puis, dans Windows : Paramètres, Système, Écran (ou Affichage), Graphiques, ajoute ton navigateur et choisis « Hautes performances ». Relance-le ensuite. La version Windows de DriftLab, elle, demande toujours la carte la plus forte.');
    if (uneven > 0.05) out.push(`Le jeu montre ${fr(fps, 0)} images par seconde, mais ${fr(100 * uneven, 0)} % n’arrivent pas à l’heure : c’est ce qui se voit comme une saccade.`, ...(jolt.step && jolt.part > 0.01 ? [`Les images longues le sont surtout pendant « ${STEPS[jolt.step]} ».`] : []));
    if (fps > 57 && uneven > 0.05) return out;
    if (fps > 57) return [...out, `Ici, le jeu tient ${fr(fps, 0)} images par seconde : rien ne bloque. Refais la mesure à l’endroit où ça rame.`];
    const [worst, ms] = [...steps].sort((a, b) => b[1] - a[1])[0];
    if (gpu !== null && gpu > 0.72 * T && gpu >= cpu) out.push(`C’est la carte graphique qui limite : ${fr(gpu)} ms par image, alors que le processeur n’en prend que ${fr(cpu)}.`, 'Baisse la netteté, ou prends la qualité en dessous : ce sont les pixels qui coûtent, pas la physique.');
    else if (cpu > 0.68 * T) {
      const what: Partial<Record<Step, string>> = {
        ville: 'Mets la circulation sur Calme ou Aucune, et réduis la distance d’affichage.',
        dessin: `Le navigateur reçoit ${whole(calls)} ordres de dessin par image : réduis la distance d’affichage et les détails de la ville.`,
        physique: 'Le calcul de la voiture ne se réduit pas : ferme les autres programmes et les autres onglets.',
        ecran: 'Coupe la mini-carte dans Réglages, Ville.',
        reflets: 'Coupe les rétroviseurs et mets les reflets sur « Ciel seul ».',
      };
      out.push(`C’est le processeur qui limite : ${fr(cpu)} ms par image. Un jeu de navigateur n’utilise presque qu’un seul cœur, donc sa vitesse compte plus que leur nombre.`, `Le plus long : ${STEPS[worst].toLowerCase()} (${fr(ms)} ms). ${what[worst] ?? 'Ferme les autres programmes et les autres onglets.'}`);
    } else if (gpu === null && cpu < 0.5 * T) out.push(`Le processeur attend plus de la moitié du temps (${fr(cpu)} ms sur ${fr(T)}) : c’est très probablement la carte graphique qui limite.`, 'Baisse la netteté, ou prends la qualité en dessous.');
    else out.push(`Ni le processeur (${fr(cpu)} ms) ni la carte graphique (${gpu === null ? 'durée inconnue' : `${fr(gpu)} ms`}) ne remplissent une image de ${fr(T)} ms : c’est le navigateur ou Windows qui attend.`, 'À vérifier : mode économie d’énergie, écran réglé sur 30 Hz, enregistrement ou superposition d’écran en marche, beaucoup d’onglets ouverts.');
    return out;
  }
}

/** Nom et version du navigateur, et système. */
function browser(): string {
  const u = navigator.userAgent;
  const m = /Edg\/(\d+)/.exec(u) ?? /OPR\/(\d+)/.exec(u) ?? /Firefox\/(\d+)/.exec(u) ?? /Chrome\/(\d+)/.exec(u) ?? /Version\/(\d+).*Safari/.exec(u);
  const name = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'inconnu';
  const os = /Windows/.test(u) ? 'Windows' : /Mac OS/.test(u) ? 'macOS' : /Android/.test(u) ? 'Android' : /Linux/.test(u) ? 'Linux' : '';
  return `${name} ${m?.[1] ?? ''}, ${os}, ${navigator.hardwareConcurrency || '?'} cœurs`;
}
