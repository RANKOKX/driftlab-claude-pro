import './wheel.css';
import { FORCES, type Force, type ForceState } from '../input/force';
import {
  GEARS, Learner, Nod, Sweep, WHEEL_ACTIONS, blankProfile, isGamepad, match, padName, pads, rangeOf, read, readSteer, saveProfile, sourceName, steerOf,
  type End, type Gear, type PadState, type Source, type Wheel, type WheelAction, type WheelProfile,
} from '../input/wheel';

type Pedal = 'throttle' | 'brake' | 'clutch';
type StepId = 'mode' | 'gauche' | 'droite' | 'centre' | 'quart' | Pedal | 'boite' | 'essai' | `gear:${Gear}` | 'up' | 'down' | `btn:${WheelAction}`;
const isPedal = (s: string | null): s is Pedal => s === 'throttle' || s === 'brake' || s === 'clutch';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: (Node | string | null)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids) if (k !== null) e.append(k);
  return e;
};
const button = (cls: string, text: string, act: () => void): HTMLButtonElement => {
  const b = Object.assign(el('button', cls, text), { type: 'button' as const });
  b.addEventListener('click', act);
  return b;
};
const NS = 'http://www.w3.org/2000/svg';
const RANGES = [180, 270, 360, 540, 720, 900, 1080];

/** Dessin en direct : le volant tourne, les pédales s'enfoncent, le levier passe ses rapports, les boutons s'allument. */
class Live {
  readonly root = el('div', 'w-live');
  private readonly rim: SVGGElement;
  private readonly angle = el('output', '', '0°');
  private readonly bars = new Map<Pedal, { i: HTMLElement; o: HTMLElement }>();
  private readonly gate = el('div', 'w-gate');
  private readonly dots = el('div', 'w-dots');

  constructor() {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '-60 -60 120 120');
    s.setAttribute('aria-hidden', 'true');
    this.rim = document.createElementNS(NS, 'g');
    this.rim.innerHTML = '<circle r="49" fill="none" stroke="#2b323b" stroke-width="13"/><circle r="49" fill="none" stroke="#59636f" stroke-width="1.5"/><path d="M-47 -6H-17L-11 10H11L17 -6H47" fill="none" stroke="#3a434d" stroke-width="13"/><path d="M-9 12-14 47M9 12 14 47" stroke="#3a434d" stroke-width="9"/><circle r="15" fill="#232a32" stroke="#59636f" stroke-width="1.5"/><path d="M0 -56V-42" stroke="#ffb020" stroke-width="6"/>';
    s.append(this.rim);
    const ped = el('div', 'w-ped');
    for (const [k, t] of [['clutch', 'Embrayage'], ['brake', 'Frein'], ['throttle', 'Accélérateur']] as const) {
      const i = el('i', `w-${k}`);
      const o = el('output', '', '0 %');
      ped.append(el('div', '', el('div', 'w-tube', i), o, el('span', '', t)));
      this.bars.set(k, { i, o });
    }
    this.root.append(el('div', 'w-rim', s as unknown as HTMLElement, this.angle), ped, this.gate, this.dots);
  }

  /** @param raw position du volant (+ = gauche) quand ses butées ne sont pas encore connues : on montre qu'il bouge, sans annoncer d'angle. */
  update(p: WheelProfile, now: readonly PadState[], raw: number | null = null): void {
    const at = match(p.devices, now);
    const t = raw ?? readSteer(p.steer, at);
    this.rim.setAttribute('transform', `rotate(${(-t * (raw === null ? p.range * 0.5 : 180)).toFixed(1)})`);
    this.angle.textContent = raw !== null || !p.steer ? '' : `${Math.round(Math.abs(t) * p.range * 0.5)}°${Math.abs(t) < 0.01 ? '' : t > 0 ? ' à gauche' : ' à droite'}`;
    for (const [k, { i, o }] of this.bars) {
      const x = read(p[k], at);
      i.style.height = `${x * 100}%`;
      o.textContent = p[k] ? `${Math.round(x * 100)} %` : '–';
    }
    const list = p.shifter === 'h' ? GEARS.filter((g) => p.gears[g]) : [];
    if (this.gate.childElementCount !== list.length) this.gate.replaceChildren(...list.map((g) => el('b', '', g)));
    list.forEach((g, k) => this.gate.children[k].classList.toggle('on', read(p.gears[g], at) > 0.5));
    // tous les boutons des appareils, qu'ils soient réglés ou non : on voit tout de suite ce que le volant envoie
    const n = now.reduce((s, q) => s + q.buttons.length, 0);
    if (this.dots.childElementCount !== n) this.dots.replaceChildren(...now.flatMap((q) => q.buttons.map((_, k) => el('i', '', String(k + 1)))));
    let k = 0;
    for (const q of now) for (const b of q.buttons) this.dots.children[k++]?.classList.toggle('on', b.pressed || b.value > 0.5);
  }
}

/** Course du volant : où il est, et tout ce qu'il a parcouru. */
class Travel {
  private readonly band = el('i');
  private readonly mark = el('b');
  private readonly say = el('span', '', 'Tourne le volant.');
  readonly root = el('div', 'w-travel', el('div', 'w-rail', this.band, this.mark), this.say);
  set(low: number, high: number, at: number, flip: boolean, text: string): void {
    const x = (v: number): number => 50 + 50 * Math.max(-1, Math.min(1, flip ? -v : v));
    const [a, b] = [x(low), x(high)];
    this.band.style.left = `${Math.min(a, b)}%`;
    this.band.style.width = `${Math.abs(a - b)}%`;
    this.mark.style.left = `${x(at)}%`;
    if (this.say.textContent !== text) this.say.textContent = text;
  }
}

/**
 * Réglage du volant : le joueur montre chaque commande, à son rythme, et c'est lui qui valide. Une fois fini, la même page sert à tout ajuster et
 * à essayer le retour de force.
 */
export class WheelSetup {
  private readonly root = el('section', '');
  private readonly live = new Live();
  private readonly side = el('div', 'w-side');
  private draft: WheelProfile = blankProfile();
  private before: WheelProfile = blankProfile();
  private queue: StepId[] = [];
  private step: StepId | null = null;
  /** Réglage complet (et non une seule commande à refaire). */
  private full = false;
  private learner: Learner | null = null;
  private sweep: Sweep | null = null;
  private nod = new Nod();
  private travel = new Travel();
  /** Bouts de course de tous les axes au moment où le joueur a dit « à fond à gauche ». */
  private left: End[][] | null = null;
  /** Commandes déjà prises : on ne les propose plus pour une autre. */
  private taken: { dev: number; n: number }[] = [];
  private pause = 0;
  private sure = false;
  private last = 0;
  private raf = 0;
  private drawn = '';
  open = false;

  /** @param closed appelé quand la page se ferme (le profil est alors enregistré). */
  constructor(private readonly wheel: Wheel, private readonly force: Force, private readonly closed: () => void = () => undefined) {
    this.root.id = 'wheel';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Réglage du volant');
    this.root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.close();
      else if (e.key === 'Enter' && !(e.target as HTMLElement).closest('button, input')) this.confirm();
    });
    this.root.append(el('header', '', el('h2', '', 'Volant, pédales et boîte'), button('w-btn', 'Fermer', () => this.close())), el('div', 'w-body', this.live.root, this.side));
  }

  /** @param at « mode » : va droit au passage en mode force. */
  show(at?: 'mode'): void {
    if (this.open) return;
    this.open = true;
    this.wheel.adopt();
    this.draft = structuredClone(this.wheel.profile);
    document.body.append(this.root);
    this.root.tabIndex = -1;
    this.root.focus({ preventScroll: true });
    // volant jamais réglé, ou autre volant (ou autre mode) que celui du réglage : on commence par lui
    if (this.draft.steer && !this.wheel.newcomer() && at !== 'mode') this.panel();
    else this.begin();
    this.last = performance.now();
    const loop = (t: number): void => {
      if (!this.open) return;
      this.tick(Math.min(0.05, (t - this.last) / 1000));
      this.last = t;
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    cancelAnimationFrame(this.raf);
    this.root.remove();
    // réglage abandonné en route : l'ancien reste
    if (this.step && this.step !== 'essai') this.draft = this.before;
    if (this.draft.steer) this.keep();
    this.step = null;
    void this.force.stop();
    this.closed();
  }

  /** Reprend tout depuis le début. */
  private begin(): void {
    const old = (this.before = structuredClone(this.draft));
    this.draft = { ...blankProfile(), range: old.range, force: old.force, recenter: old.recenter, center: old.center, motor: old.motor };
    this.taken = [];
    this.full = true;
    this.queue = ['mode', 'gauche', 'droite', 'centre', 'quart', 'throttle', 'brake', 'clutch', 'boite', 'essai'];
    this.next();
  }

  private next(): void {
    this.step = this.queue.shift() ?? null;
    if (this.step === 'essai') {
      this.finish();
      if (!this.force.motor) this.step = this.queue.shift() ?? null;
    }
    this.learner = null;
    this.sweep = null;
    this.nod = new Nod();
    this.pause = 0.5;
    this.sure = false;
    if (!this.step) {
      if (!this.draft.on) this.finish();
      this.panel();
    } else this.ask();
  }

  /** Le réglage est complet : le jeu s'en sert dès maintenant. */
  private finish(): void {
    this.draft.on = true;
    this.draft.motor = this.force.motor?.name ?? this.draft.motor;
    this.prune();
    this.keep();
  }

  /** Oublie les appareils dont aucune commande ne sert (une manette branchée à côté, par exemple). */
  private prune(): void {
    const p = this.draft;
    const all = [p.steer, p.throttle, p.brake, p.clutch, p.up, p.down, ...Object.values(p.gears), ...Object.values(p.buttons)].filter((q): q is NonNullable<typeof q> => !!q);
    const used = [...new Set(all.map((q) => q.dev))].sort((a, b) => a - b);
    for (const q of all) q.dev = used.indexOf(q.dev);
    p.devices = used.map((d) => p.devices[d]);
  }

  /** Redemande une seule commande. */
  private redo(...steps: StepId[]): void {
    this.before = structuredClone(this.draft);
    this.draft = structuredClone(this.draft);
    this.full = false;
    this.queue = steps;
    this.taken = [];
    this.next();
  }

  private cancel(): void {
    this.draft = this.wheel.profile = this.before;
    this.step = null;
    this.queue = [];
    if (this.wheel.device()) this.panel();
    else this.close();
  }

  // ---------------------------------------------------------------- étapes

  private ask(): void {
    const s = this.step!;
    const T: Partial<Record<string, [title: string, text: string, ok: string, skip?: string]>> = {
      gauche: ['Tourne à fond à gauche', 'Prends tout ton temps, en plusieurs fois si tu veux. Rien ne se valide tout seul : le jeu retient le point le plus loin.', 'C’est fait'],
      droite: ['Maintenant à fond à droite', 'Pareil, sans te presser, jusqu’à la butée.', 'C’est fait'],
      centre: ['Remets-le bien droit', 'Comme pour rouler en ligne droite.', 'Il est droit'],
      quart: ['Un quart de tour à droite', 'Le haut du volant doit arriver à droite. Le jeu en déduit de combien il tourne en tout.', 'C’est fait', 'Passer'],
      throttle: ['Accélérateur', 'Enfonce la pédale à fond, puis relâche-la. Recommence autant que tu veux.', 'C’est bon', 'Je n’en ai pas'],
      brake: ['Frein', 'À fond, puis relâche.', 'C’est bon', 'Je n’en ai pas'],
      clutch: ['Embrayage', 'La pédale de gauche : à fond, puis relâche.', 'C’est bon', 'Pas d’embrayage'],
      up: ['Rapport supérieur', 'Pousse le levier (ou tire la palette) qui monte un rapport.', '', 'Passer'],
      down: ['Rapport inférieur', 'Même chose pour descendre un rapport.', '', 'Passer'],
    };
    let [title, text, ok, skip] = T[s] ?? ['', '', '', 'Passer'];
    if (s.startsWith('gear:')) {
      const g = s.slice(5);
      title = g === 'R' ? 'Marche arrière' : `Passe la ${g}${g === '1' ? 're' : 'e'}`;
      text = g === '7' || g === '8' ? 'Si ton levier n’a pas ce rapport, passe.' : 'Laisse le levier dedans.';
      skip = 'Mon levier ne l’a pas';
    } else if (s.startsWith('btn:')) {
      title = WHEEL_ACTIONS[s.slice(4) as WheelAction];
      text = 'Appuie sur le bouton qui fera ça.';
      skip = 'Aucun bouton';
    }
    const kids: (Node | null)[] = [];
    if (this.full && !s.startsWith('gear:') && s !== 'up' && s !== 'down') {
      const total = 9;
      const done = total + 1 - this.queue.length - 1;
      const bar = el('div', 'w-steps');
      for (let k = 0; k < total; k++) bar.append(el('i', k < done ? 'on' : k === done ? 'now' : ''));
      kids.push(bar);
    } else kids.push(el('div', 'w-steps'));
    let first: HTMLElement | null = null;
    if (s === 'mode') kids.push(...this.modeKids());
    else if (s === 'essai') kids.push(...this.trialKids());
    else if (s === 'boite') {
      const pick = (kind: WheelProfile['shifter'], steps: StepId[]) => () => {
        this.draft.shifter = kind;
        this.queue = [...steps, ...this.queue];
        this.next();
      };
      kids.push(
        el('h3', '', 'Et la boîte de vitesses ?'),
        el('p', '', 'Regarde le dessin sur le pommeau du levier.'),
        button('w-big', 'Levier en H (1, 2, 3… chacun sa place)', pick('h', GEARS.map((g) => `gear:${g}` as StepId))),
        button('w-big', 'Séquentielle ou palettes (+ et −)', pick('sequentiel', ['up', 'down'])),
        button('w-big', 'Pas de boîte : automatique', pick('aucun', [])),
      );
    } else {
      kids.push(el('h3', '', title), el('p', '', text));
      if (s === 'gauche' || s === 'droite') kids.push((this.travel = new Travel()).root);
      kids.push(el('p', 'w-hint', ''));
      if (ok) {
        kids.push((first = button('w-ok', ok, () => this.confirm())), el('p', 'w-tip', 'Ou garde un bouton du volant appuyé une seconde, ou touche Entrée.'));
        if (isPedal(s)) (first as HTMLButtonElement).disabled = true;
      }
      if (skip) kids.push(button('w-btn', skip, () => this.skip()));
    }
    if (s !== 'essai' && (this.before.steer || !this.full)) kids.push(button('w-btn', 'Annuler', () => this.cancel()));
    this.side.classList.add('ask');
    this.drawn = this.key();
    this.side.replaceChildren(...kids.filter((k): k is Node => !!k));
    (first ?? this.root).focus({ preventScroll: true });
  }

  /** Ce dont dépend une page qui attend le volant : elle est redessinée quand cela change. */
  private key(): string {
    const f = this.force;
    return `${this.step} ${f.state} ${f.message} ${f.result} ${f.canRumble} ${pads().map((p) => p.id).join()}`;
  }

  /** Mode manette ou mode force : ce que l'on voit, et ce qu'il faut faire. */
  private modeKids(): Node[] {
    const state = this.force.state;
    const now = pads();
    const mine = now.find((p) => !isGamepad(p)) ?? now[0];
    const go = (text: string, cls = 'w-btn'): HTMLElement => button(cls, text, () => this.confirm());
    const say = el('p', 'w-hint', this.force.message);
    const name = mine ? padName(mine.id) : '';
    switch (state) {
      case 'absent':
        return [
          el('h3', '', 'Branche ton volant'),
          el('p', '', 'Puis appuie sur un de ses boutons : le navigateur ne le voit qu’à ce moment-là.'),
          say,
          this.force.possible ? button('w-btn', 'Il est branché, mais rien ne se passe', () => void this.force.authorize(true)) : el('p', 'w-tip', 'Toujours rien ? Essaie avec Chrome ou Edge.'),
        ];
      case 'manette':
        return [
          el('h3', '', 'Ton volant est en mode manette'),
          el('p', '', 'Dans ce mode, il se durcit tout seul et le jeu ne peut rien y faire. Passe-le en mode force :'),
          el(
            'ol',
            'w-list',
            el('li', '', 'Lâche le volant, et garde son bouton HOME (le logo) appuyé 5 secondes.'),
            el('li', '', 'Sa lumière change de couleur. Sur un Mars Gaming : violet pour manette, rouge pour force.'),
            el('li', '', 'Il se recale tout seul d’une butée à l’autre. Quand il s’arrête, appuie sur un de ses boutons.'),
          ),
          el('p', 'w-tip', 'Cette page le verra. Pas de bouton HOME ? Cherche MODE, ou un interrupteur PC / D-Input.'),
          go('Rester en mode manette, sans retour de force'),
        ];
      case 'moteur':
        return [el('h3', '', 'Le jeu commande le moteur'), el('p', '', `${this.force.deviceName || name} : son ressort est coupé, il doit maintenant tourner librement.`), go('Continuer', 'w-ok')];
      case 'impossible':
        return [el('h3', '', 'Volant reconnu en mode force'), el('p', '', 'Mais ce navigateur n’a pas accès à son moteur. Ouvre le jeu dans Chrome ou Edge pour avoir le retour de force.'), go('Continuer sans retour de force')];
      default:
        return [
          el('h3', '', state === 'sans moteur' ? 'Moteur introuvable' : 'Volant reconnu en mode force'),
          el('p', '', state === 'sans moteur' ? 'Choisis bien ton volant dans la liste. S’il y est déjà, copie le diagnostic et envoie-le-moi.' : `${name}. Donne son moteur au jeu : le navigateur ouvre une petite fenêtre, choisis ton volant puis « Connexion ».`),
          say,
          button('w-ok', 'Activer le retour de force', () => void this.force.authorize()),
          el('div', 'w-line', button('w-btn', 'Je ne le vois pas dans la liste', () => void this.force.authorize(true)), state === 'sans moteur' ? this.copy() : null, go('Continuer sans retour de force')),
        ];
    }
  }

  private trialKids(): Node[] {
    return [
      el('h3', '', 'Dernière étape : la force'),
      el('p', '', 'Lâche le volant et lance l’essai. Il bouge tout doucement, et le jeu vérifie qu’il pousse du bon côté.'),
      el('p', 'w-hint', this.force.result),
      button('w-ok', this.force.result ? 'Refaire l’essai' : 'Lancer l’essai', () => this.force.test()),
      el('p', 'w-say', 'Force pendant la conduite :'),
      this.strength(),
      ...this.homing(),
      button('w-ok alt', 'Terminer', () => this.next()),
    ];
  }

  private readonly copy = (): HTMLElement => {
    const b = button('w-btn', 'Copier le diagnostic', () => {
      void this.force.report().then(async (t) => {
        try {
          await navigator.clipboard.writeText(t);
          b.textContent = 'Copié';
        } catch {
          // presse-papiers refusé : le texte s'affiche, prêt à être sélectionné
          const area = Object.assign(el('textarea', 'w-diag'), { value: t, readOnly: true });
          b.replaceWith(area);
          area.select();
        }
      });
    });
    return b;
  };

  private skip(): void {
    const s = this.step!;
    if (isPedal(s)) this.draft[s] = null;
    else if (s === 'up' || s === 'down') this.draft[s] = null;
    else if (s.startsWith('gear:')) {
      const g = s.slice(5) as Gear;
      delete this.draft.gears[g];
      // plus de septième, donc plus de huitième : on passe à la marche arrière
      if (g !== 'R') this.queue = this.queue.filter((q) => q === 'gear:R' || !q.startsWith('gear:'));
    } else if (s.startsWith('btn:')) delete this.draft.buttons[s.slice(4) as WheelAction];
    this.next();
  }

  /** Le joueur dit « c'est fait » : bouton à l'écran, bouton du volant ou touche Entrée. */
  private confirm(): void {
    const s = this.step;
    const now = this.now;
    if (s === 'mode') {
      // seuls les appareils présents maintenant comptent : l'ancien mode du volant a disparu
      this.draft.devices = pads().map((p) => p.id);
      return this.draft.devices.length ? this.next() : undefined;
    }
    if (s === 'gauche') {
      const m = this.sweep?.moved(now);
      if (!m || m.gap < 0.15) return this.hint('Je n’ai pas vu le volant tourner. Bouge-le jusqu’à la butée, puis valide.');
      this.left = this.sweep!.ends(now);
      return this.next();
    }
    if (s === 'droite') {
      const q = this.left && this.sweep ? steerOf(this.left, this.sweep.ends(now)) : null;
      if (!q) return this.hint('Je lis encore le même côté : tourne-le bien de l’autre côté, puis valide.');
      this.draft.steer = q;
      this.taken.push({ dev: q.dev, n: q.n });
      return this.next();
    }
    const st = this.draft.steer;
    const x = st ? (now[st.dev]?.axes[st.n] ?? 0) : 0;
    if (s === 'centre' && st) {
      if (Math.abs(x - (st.left + st.right) / 2) > 0.2 * Math.abs(st.left - st.right) && !this.sure) {
        this.sure = true;
        return this.hint('Il me paraît encore bien tourné. S’il est vraiment droit, valide une deuxième fois.');
      }
      st.center = x;
      return this.next();
    }
    if (s === 'quart' && st) {
      const r = rangeOf(Math.abs(x - st.center) / Math.abs(st.left - st.right));
      if (!r) return this.hint('Tourne d’abord le volant d’un quart de tour, garde-le là, puis valide.');
      this.draft.range = r;
      return this.next();
    }
    if (isPedal(s)) {
      const q = this.draft[s];
      if (!q || !this.sure) return;
      // un seul axe peut servir à deux pédales (l'une vers le haut, l'autre vers le bas) : on ne le retire que s'il est parcouru en entier
      if (q.kind === 'axe' && Math.abs(q.to - q.from) > 1.2) this.taken.push({ dev: q.dev, n: q.n });
      if (q.kind === 'bouton') this.taken.push({ dev: q.dev, n: 1000 + q.n });
      this.next();
    }
  }

  private hint(text: string): void {
    const h = this.side.querySelector('.w-hint');
    if (h && h.textContent !== text) h.textContent = text;
  }

  /** Appareils du réglage, dans l'ordre où il les connaît. */
  private now: PadState[] = [];

  private tick(dt: number): void {
    this.force.update(dt, null);
    const all = pads();
    const s = this.step;
    // un appareil branché en cours de route rejoint la liste ; les numéros déjà enregistrés ne changent pas
    if (s && s !== 'mode' && s !== 'essai') {
      const known = match(this.draft.devices, all);
      for (const p of all) if (!known.includes(p)) this.draft.devices.push(p.id);
    }
    const now = (this.now = match(this.draft.devices, all).map((p) => p ?? { id: '', axes: [], buttons: [] }));
    if (s === 'mode' || s === 'essai' || !s) {
      this.live.update(this.draft, all);
      if (!s) return this.status(all);
      if (this.key() !== this.drawn) this.ask();
      return;
    }
    if (s === 'gauche' || s === 'droite') {
      this.sweep ??= new Sweep(now);
      this.sweep.track(now);
      const m = this.sweep.moved(now);
      let raw = 0;
      if (m && m.gap > 0.06) {
        const l = s === 'droite' ? this.left?.[m.dev]?.[m.n]?.at : undefined;
        // le côté gauche du dessin est toujours le côté gauche du volant, quel que soit le sens de l'axe
        const flip = l !== undefined ? l > 0 : m.up;
        raw = l !== undefined ? 1 - Math.abs(m.x - l) : Math.min(1, Math.abs(m.x - m.from));
        this.travel.set(m.low, m.high, m.x, flip, s === 'gauche' ? 'Continue jusqu’à la butée, puis valide.' : 'Jusqu’à la butée de droite, puis valide.');
      } else if (s === 'droite') raw = 1;
      this.live.update(this.draft, all, raw);
      if (this.held(now, dt)) this.confirm();
      return;
    }
    this.live.update(this.draft, all);
    if (s === 'centre' || s === 'quart') {
      const st = this.draft.steer;
      if (s === 'quart' && st) {
        const r = rangeOf(Math.abs((now[st.dev]?.axes[st.n] ?? 0) - st.center) / Math.abs(st.left - st.right));
        if (r) this.hint(`Si c’est un quart de tour, ton volant tourne de ${r}° d’une butée à l’autre.`);
      }
      if (this.held(now, dt)) this.confirm();
      return;
    }
    if (s === 'boite') return;
    if (isPedal(s)) {
      this.learner ??= new Learner(now, this.taken);
      const q = this.learner.pedal(now, dt);
      const b = this.side.querySelector<HTMLButtonElement>('.w-ok');
      if (q) {
        this.draft[s] = q;
        if (!this.sure) {
          this.sure = true;
          if (b) b.disabled = false;
          b?.focus({ preventScroll: true });
        }
        this.hint(`Reconnue : ${sourceName(q, this.draft.devices)}. Valide, ou appuie encore pour vérifier.`);
      } else if (!this.sure && this.learner.level > 0.05) this.hint(`Enfoncée à ${Math.round(this.learner.level * 100)} %…`);
      if (this.held(now, dt, this.draft[s]) && this.sure) this.confirm();
      return;
    }
    if ((this.pause -= dt) > 0) return;
    if (this.sure) return this.next(); // le rapport trouvé est resté affiché un instant
    this.learner ??= new Learner(now, this.taken);
    const q = this.learner.press(now);
    if (!q) return;
    if (s === 'up' || s === 'down') this.draft[s] = q;
    else if (s.startsWith('gear:')) this.draft.gears[s.slice(5) as Gear] = q;
    else this.assign(s.slice(4) as WheelAction, q);
    this.hint(`Reconnu : ${sourceName(q, this.draft.devices)}.`);
    this.sure = true;
    this.pause = 0.6;
  }

  /** Bouton du volant gardé appuyé : le bouton à l'écran se remplit, puis l'étape est validée. */
  private held(now: readonly PadState[], dt: number, skip?: Source | null): boolean {
    const yes = this.nod.update(now, dt, skip);
    this.side.querySelector<HTMLElement>('.w-ok')?.style.setProperty('--fill', `${Math.round(this.nod.level * 100)}%`);
    return yes;
  }

  /** Un bouton ne sert qu'à une chose : il quitte son ancienne fonction. */
  private assign(a: WheelAction, q: Source): void {
    for (const k of Object.keys(this.draft.buttons) as WheelAction[]) {
      const o = this.draft.buttons[k]!;
      if (o.dev === q.dev && o.kind === q.kind && o.n === q.n && (o.kind !== 'cran' || q.kind !== 'cran' || Math.abs(o.at - q.at) < 0.05)) delete this.draft.buttons[k];
    }
    this.draft.buttons[a] = q;
  }

  // ---------------------------------------------------------------- page de réglage

  private readonly state = el('p', 'w-state');
  private readonly box = el('div', 'w-box');
  private status(now: readonly PadState[]): void {
    const at = match(this.draft.devices, now);
    const here = this.draft.steer && at[this.draft.steer.dev];
    const text = !here ? 'Volant débranché, ou passé dans un autre mode : appuie sur un de ses boutons.' : this.draft.on ? `${padName(here.id)} branché, prêt à conduire.` : 'Volant branché, mais désactivé.';
    if (this.state.textContent !== text) this.state.textContent = text;
    this.state.classList.toggle('down', !here);
    // le volant a changé de mode : son autre réglage s'il existe, sinon on le règle
    if (!here && now.length) {
      this.wheel.profile = this.draft;
      if (this.wheel.adopt(now)) {
        this.draft = this.wheel.profile;
        return this.panel();
      }
      if (this.wheel.newcomer(now)) return this.begin();
    }
    const key = this.key();
    if (key !== this.drawn) {
      this.drawn = key;
      this.box.replaceChildren(...this.forceKids(this.force.state));
    }
  }

  private forceKids(state: ForceState): Node[] {
    const say = (t: string): HTMLElement => el('p', 'w-say', t);
    const activate = button('w-btn go', 'Activer le retour de force', () => void this.force.authorize());
    const note = this.force.message ? say(this.force.message) : null;
    const kids: (Node | null)[] = [];
    if (state === 'moteur')
      kids.push(say(`Le jeu commande le moteur (${this.force.deviceName || 'volant'}). Libre à l’arrêt et dans les menus.`), this.strength(), this.range('Réglage fin', 'force', 0, 1, 0.02, (v) => (v === 0 ? 'coupée' : `${Math.round(v * 100)} %`)), ...this.homing(), this.force.result ? el('p', 'w-hint', this.force.result) : null, el('div', 'w-line', button('w-btn', 'Essayer', () => this.force.test())));
    else if (state === 'manette')
      kids.push(say('Mode manette : ton volant se durcit tout seul, le jeu ne peut pas l’adoucir. Pour que le jeu commande sa force, passe-le en mode force.'), el('div', 'w-line', button('w-btn go', 'Passer en mode force', () => this.begin())));
    else if (state === 'impossible') kids.push(say('Ce navigateur n’a pas accès au moteur du volant. Ouvre le jeu dans Chrome ou Edge.'));
    else if (state !== 'absent')
      kids.push(say(state === 'sans moteur' ? 'Moteur introuvable. Choisis bien ton volant dans la liste.' : 'Le moteur attend ton accord. Le navigateur peut le redemander chaque fois que tu rebranches le volant.'), note, el('div', 'w-line', activate, button('w-btn', 'Je ne le vois pas dans la liste', () => void this.force.authorize(true))));
    if (this.force.canRumble) kids.push(this.check('Vibrations : de courtes secousses sur les chocs', 'rumble'));
    if (state === 'moteur') kids.push(this.check('Inverser le sens (l’essai s’en occupe tout seul)', 'invert'));
    kids.push(el('div', 'w-line', this.copy()));
    return kids.filter((k): k is Node => !!k);
  }

  /** Retour au centre : la case, puis sa force. */
  private homing(): HTMLElement[] {
    return [this.check('Retour au centre : le volant revient tout seul après un virage', 'recenter'), this.range('Force du retour au centre', 'center', 0.1, 1, 0.05, (v) => `${Math.round(v * 100)} %`)];
  }

  private strength(): HTMLElement {
    const box = el('div', 'w-chips');
    const paint = (): void => FORCES.forEach(([v], k) => box.children[k].setAttribute('aria-pressed', String(Math.abs(v - this.draft.force) < 0.005)));
    for (const [v, t] of FORCES)
      box.append(
        button('w-chip', t, () => {
          this.draft.force = v;
          this.keep();
          paint();
          if (!this.step) this.drawn = ''; // le curseur du réglage fin suit
        }),
      );
    paint();
    return box;
  }

  private range(label: string, key: 'curve' | 'dead' | 'force' | 'center', min: number, max: number, step: number, text: (v: number) => string): HTMLElement {
    const i = Object.assign(el('input'), { type: 'range', min: String(min), max: String(max), step: String(step) });
    i.value = String(this.draft[key]);
    const o = el('output', '', text(this.draft[key]));
    i.addEventListener('input', () => {
      this.draft[key] = Number(i.value);
      o.textContent = text(this.draft[key]);
      this.keep();
    });
    return el('label', 'w-row', el('span', '', label), i, o);
  }

  private check(label: string, key: 'on' | 'rumble' | 'invert' | 'recenter'): HTMLElement {
    const i = Object.assign(el('input'), { type: 'checkbox', checked: this.draft[key] });
    i.addEventListener('change', () => {
      this.draft[key] = i.checked;
      this.keep();
    });
    return el('label', 'w-row', el('span', '', label), i);
  }

  private keep(): void {
    this.wheel.profile = this.draft;
    saveProfile(this.draft);
  }

  private panel(): void {
    this.keep();
    const p = this.draft;
    const line = (name: string, s: Parameters<typeof sourceName>[0], ...steps: StepId[]): HTMLElement => el('div', 'w-row', el('span', '', name), el('em', s ? '' : 'none', sourceName(s, p.devices)), button('w-btn small', s ? 'Refaire' : 'Régler', () => this.redo(...steps)));
    const chips = <T extends number | string>(list: readonly (readonly [T, string])[], on: T, pick: (v: T) => void): HTMLElement => {
      const box = el('div', 'w-chips');
      for (const [v, t] of list) {
        const b = button('w-chip', t, () => {
          pick(v);
          this.panel();
        });
        b.setAttribute('aria-pressed', String(v === on));
        box.append(b);
      }
      return box;
    };
    const top = this.side.scrollTop;
    this.side.classList.remove('ask');
    this.drawn = '';
    this.side.replaceChildren(
      this.state,
      this.check('Conduire avec ce volant', 'on'),
      el('h3', '', 'Retour de force'),
      this.box,
      el('h3', '', 'Volant'),
      line('Butées et centre', p.steer, 'gauche', 'droite', 'centre', 'quart'),
      el('p', 'w-say', 'Rotation totale, d’une butée à l’autre. Le dessin doit tourner exactement comme ton volant :'),
      chips([...new Set([...RANGES, p.range])].sort((a, b) => a - b).map((r) => [r, `${r}°`] as const), p.range, (r) => (p.range = r)),
      el('p', 'w-say', 'Direction du jeu :'),
      chips([[0, 'Adaptée à ton volant'], [1, 'Réelle, un pour un'], [1.6, 'Vive'], [2.4, 'Très vive']], p.ratio, (r) => (p.ratio = r)),
      this.range('Douceur autour du centre', 'curve', 1, 2.2, 0.05, (v) => (v <= 1 ? 'directe' : `+${Math.round((v - 1) * 100)} %`)),
      this.range('Jeu au centre', 'dead', 0, 0.12, 0.005, (v) => `${(v * 100).toFixed(1).replace('.', ',')} %`),
      el('h3', '', 'Pédales'),
      line('Accélérateur', p.throttle, 'throttle'),
      line('Frein', p.brake, 'brake'),
      line('Embrayage', p.clutch, 'clutch'),
      el('h3', '', 'Boîte de vitesses'),
      el('div', 'w-row', el('span', '', p.shifter === 'h' ? `Levier en H, ${Object.keys(p.gears).length} positions` : p.shifter === 'sequentiel' ? 'Séquentielle ou palettes' : 'Automatique'), button('w-btn small', 'Changer', () => this.redo('boite'))),
      el('h3', '', 'Boutons'),
      ...(Object.keys(WHEEL_ACTIONS) as WheelAction[]).map((a) => line(WHEEL_ACTIONS[a], p.buttons[a], `btn:${a}`)),
      el('div', 'w-line', button('w-btn', 'Tout recommencer', () => this.begin()), button('w-btn go', 'Terminé', () => this.close())),
    );
    this.side.scrollTop = top;
    this.step = null;
  }
}
