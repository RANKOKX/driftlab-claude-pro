import './wheel.css';
import type { Force } from '../input/force';
import { GEARS, Learner, WHEEL_ACTIONS, blankProfile, match, pads, read, readSteer, saveProfile, sourceName, type Gear, type PadState, type Source, type Wheel, type WheelAction, type WheelProfile } from '../input/wheel';

type StepId = 'brancher' | 'gauche' | 'droite' | 'centre' | 'throttle' | 'brake' | 'clutch' | 'boite' | `gear:${Gear}` | 'up' | 'down' | `btn:${WheelAction}`;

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
const RANGES = [180, 270, 360, 540, 900, 1080];

/** Dessin en direct : le volant tourne, les pédales s'enfoncent, le levier passe ses rapports, les boutons s'allument. */
class Live {
  readonly root = el('div', 'w-live');
  private readonly rim: SVGGElement;
  private readonly angle = el('output', '', '0°');
  private readonly bars = new Map<'clutch' | 'brake' | 'throttle', { i: HTMLElement; o: HTMLElement }>();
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

  update(p: WheelProfile, now: readonly PadState[]): void {
    const at = match(p.devices, now);
    const t = readSteer(p.steer, at);
    this.rim.setAttribute('transform', `rotate(${(-t * p.range * 0.5).toFixed(1)})`);
    this.angle.textContent = `${Math.round(Math.abs(t) * p.range * 0.5)}°${Math.abs(t) < 0.01 ? '' : t > 0 ? ' à gauche' : ' à droite'}`;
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

/**
 * Réglage du volant : le joueur montre chaque commande une fois, le jeu l'enregistre. Une fois fini, la même page sert à tout ajuster et à
 * essayer le retour de force.
 */
export class WheelSetup {
  private readonly root = el('section', '');
  private readonly live = new Live();
  private readonly side = el('div', 'w-side');
  private draft: WheelProfile = blankProfile();
  private queue: StepId[] = [];
  private step: StepId | null = null;
  private learner: Learner | null = null;
  /** Commandes déjà prises : on ne les propose plus pour une autre. */
  private taken: { dev: number; n: number }[] = [];
  private found: { dev: number; n: number } | null = null;
  private pause = 0;
  private last = 0;
  private raf = 0;
  private settle = 0;
  open = false;

  /** @param closed appelé quand la page se ferme (le profil est alors enregistré). */
  constructor(private readonly wheel: Wheel, private readonly force: Force, private readonly closed: () => void = () => undefined) {
    this.root.id = 'wheel';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Réglage du volant');
    this.root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.close();
    });
    this.root.append(el('header', '', el('h2', '', 'Volant, pédales et boîte'), button('w-btn', 'Fermer', () => this.close())), el('div', 'w-body', this.live.root, this.side));
  }

  show(): void {
    if (this.open) return;
    this.open = true;
    this.draft = structuredClone(this.wheel.profile);
    document.body.append(this.root);
    if (this.draft.steer) this.panel();
    else this.begin();
    this.root.tabIndex = -1;
    this.root.focus({ preventScroll: true });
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
    if (this.draft.steer) {
      this.wheel.profile = this.draft;
      saveProfile(this.draft);
    }
    this.step = null;
    this.closed();
  }

  /** Reprend tout depuis le début. */
  private begin(): void {
    const old = this.draft;
    this.draft = { ...blankProfile(), range: old.range, force: old.force, rumble: old.rumble };
    this.taken = [];
    this.queue = ['brancher', 'gauche', 'droite', 'centre', 'throttle', 'brake', 'clutch', 'boite'];
    this.next();
  }

  private next(): void {
    this.step = this.queue.shift() ?? null;
    this.learner = null;
    this.pause = 0.35;
    this.settle = 0;
    this.rest = 9;
    if (!this.step) {
      this.draft.on = true;
      this.prune();
      this.panel();
    } else this.ask();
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
    this.queue = steps;
    this.taken = [];
    this.next();
  }

  private ask(): void {
    const s = this.step!;
    const total = 8;
    const T: Partial<Record<string, [string, string, string?]>> = {
      brancher: ['Branche ton volant', 'Attends deux secondes, puis appuie sur un bouton du volant : c’est ce qui le rend visible au navigateur.'],
      gauche: ['Tourne à fond à gauche', 'Garde le volant en butée une seconde.'],
      droite: ['Maintenant à fond à droite', 'Garde-le aussi en butée une seconde.'],
      centre: ['Remets-le bien droit', 'Lâche-le ou tiens-le droit, sans bouger.'],
      throttle: ['Accélérateur', 'Enfonce la pédale à fond, puis relâche-la.', 'Je n’en ai pas'],
      brake: ['Frein', 'À fond, puis relâche.', 'Je n’en ai pas'],
      clutch: ['Embrayage', 'La pédale de gauche : à fond, puis relâche.', 'Pas d’embrayage'],
      up: ['Rapport supérieur', 'Pousse le levier (ou tire la palette) qui monte un rapport.', 'Passer'],
      down: ['Rapport inférieur', 'Même chose pour descendre un rapport.', 'Passer'],
    };
    let [title, text, skip] = T[s] ?? ['', '', 'Passer'];
    if (s.startsWith('gear:')) {
      const g = s.slice(5);
      title = g === 'R' ? 'Marche arrière' : `Passe la ${g}${g === '1' ? 're' : 'e'}`;
      text = g === '7' || g === '8' ? 'Si ton levier n’a pas ce rapport, passe.' : 'Laisse le levier dedans une seconde.';
      skip = 'Mon levier ne l’a pas';
    } else if (s.startsWith('btn:')) {
      title = WHEEL_ACTIONS[s.slice(4) as WheelAction];
      text = 'Appuie sur le bouton qui fera ça.';
      skip = 'Aucun bouton';
    }
    const kids: (Node | null)[] = [];
    const bar = el('div', 'w-steps');
    const done = total - this.queue.length - 1;
    if (this.queue.includes('boite') || (s === 'boite' && !this.wheel.profile.on)) for (let k = 0; k < total; k++) bar.append(el('i', k < done ? 'on' : k === done ? 'now' : ''));
    kids.push(bar);
    if (s === 'boite') {
      kids.push(
        el('h3', '', 'Et la boîte de vitesses ?'),
        el('p', '', 'Regarde le dessin sur le pommeau du levier.'),
        button('w-big', 'Levier en H (1, 2, 3… chacun sa place)', () => {
          this.draft.shifter = 'h';
          this.queue = GEARS.map((g) => `gear:${g}` as StepId);
          this.next();
        }),
        button('w-big', 'Séquentielle ou palettes (+ et −)', () => {
          this.draft.shifter = 'sequentiel';
          this.queue = ['up', 'down'];
          this.next();
        }),
        button('w-big', 'Pas de boîte : automatique', () => {
          this.draft.shifter = 'aucun';
          this.next();
        }),
      );
    } else {
      kids.push(el('h3', '', title), el('p', '', text), el('p', 'w-hint', ''), skip ? button('w-btn', skip, () => this.skip()) : null);
    }
    if (this.wheel.profile.steer || this.draft.steer) kids.push(button('w-btn', 'Annuler', () => {
      if (!this.draft.steer) this.draft = structuredClone(this.wheel.profile);
      this.step = null;
      this.queue = [];
      if (this.draft.steer) this.panel();
      else this.close();
    }));
    this.side.classList.add('ask');
    this.side.replaceChildren(...kids.filter((k): k is Node => !!k));
  }

  private skip(): void {
    const s = this.step!;
    if (s === 'throttle' || s === 'brake' || s === 'clutch') this.draft[s] = null;
    else if (s === 'up' || s === 'down') this.draft[s] = null;
    else if (s.startsWith('gear:')) {
      const g = s.slice(5) as Gear;
      delete this.draft.gears[g];
      // plus de septième, donc plus de huitième : on passe à la marche arrière
      if (g !== 'R') this.queue = this.queue.filter((q) => q === 'gear:R' || !q.startsWith('gear:'));
    } else if (s.startsWith('btn:')) delete this.draft.buttons[s.slice(4) as WheelAction];
    this.next();
  }

  private hint(text: string): void {
    const h = this.side.querySelector('.w-hint');
    if (h && h.textContent !== text) h.textContent = text;
  }

  private tick(dt: number): void {
    this.force.update(dt, null);
    const all = pads();
    // un appareil branché en cours de route rejoint la liste ; les numéros déjà enregistrés ne changent pas
    if (this.step) {
      const known = match(this.draft.devices, all);
      for (const p of all) if (!known.includes(p)) this.draft.devices.push(p.id);
    }
    const now = match(this.draft.devices, all).map((p) => p ?? { id: '', axes: [], buttons: [] });
    this.live.update(this.draft, all);
    const s = this.step;
    if (!s) {
      this.status(all);
      return;
    }
    if (s === 'boite') return;
    if (s === 'brancher') {
      if (all.length) {
        this.hint(`Reconnu : ${all.map((p) => p.id.replace(/\s*\(.*$/, '')).join(', ')}`);
        if ((this.settle += dt) > 1.1) this.next();
      } else this.settle = 0;
      return;
    }
    if ((this.pause -= dt) > 0) return;
    this.learner ??= new Learner(now, this.taken);
    if (s === 'gauche' || s === 'droite') {
      const f = this.learner.steer(now, dt, s === 'droite' && this.found ? this.found : undefined);
      if (!f) return;
      if (s === 'gauche') {
        this.found = { dev: f.dev, n: f.n };
        this.draft.steer = { dev: f.dev, n: f.n, left: f.at, right: -f.at, center: 0 };
      } else {
        const st = this.draft.steer!;
        if (Math.abs(f.at - st.left) < 0.4) return this.hint('Je lis encore le même côté : tourne bien à fond de l’autre.');
        st.right = f.at;
        st.center = (st.left + st.right) / 2;
        this.taken.push({ dev: f.dev, n: f.n });
      }
      return this.next();
    }
    if (s === 'centre') {
      const st = this.draft.steer!;
      const x = now[st.dev]?.axes[st.n] ?? 0;
      const near = Math.abs(x - (st.left + st.right) / 2) < 0.12 * Math.abs(st.left - st.right);
      this.settle = near && Math.abs(x - this.rest) < 0.01 ? this.settle + dt : 0;
      this.rest = x;
      if (this.settle > 0.9) {
        st.center = x;
        this.next();
      }
      return;
    }
    if (s === 'throttle' || s === 'brake' || s === 'clutch') {
      const q = this.learner.pedal(now, dt);
      if (!q) return;
      this.draft[s] = q;
      // un seul axe peut servir à deux pédales (l'une vers le haut, l'autre vers le bas) : on ne le retire que s'il est parcouru en entier
      if (q.kind === 'axe' && Math.abs(q.to - q.from) > 1.2) this.taken.push({ dev: q.dev, n: q.n });
      if (q.kind === 'bouton') this.taken.push({ dev: q.dev, n: 1000 + q.n });
      return this.next();
    }
    const q = this.learner.press(now);
    if (!q) return;
    if (s === 'up' || s === 'down') this.draft[s] = q;
    else if (s.startsWith('gear:')) this.draft.gears[s.slice(5) as Gear] = q;
    else this.assign(s.slice(4) as WheelAction, q);
    this.next();
  }
  private rest = 9;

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
  private status(now: readonly PadState[]): void {
    const at = match(this.draft.devices, now);
    const here = this.draft.steer && at[this.draft.steer.dev];
    const text = !here ? 'Volant débranché : branche-le et appuie sur un de ses boutons.' : this.draft.on ? 'Volant branché, prêt à conduire.' : 'Volant branché, mais désactivé.';
    if (this.state.textContent !== text) this.state.textContent = text;
    this.state.classList.toggle('down', !here);
    const f = this.side.querySelector('.w-force');
    const m = this.force.message || (this.force.motor ? '' : this.force.canRumble ? 'Vibrations disponibles sur ce volant.' : here ? 'Ce volant n’annonce pas de vibrations au navigateur. S’il a un mode XInput (voir sa notice), essaie-le.' : '');
    if (f && f.textContent !== m) f.textContent = m;
  }

  private range(label: string, key: 'curve' | 'dead' | 'force', min: number, max: number, step: number, text: (v: number) => string): HTMLElement {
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

  private check(label: string, key: 'on' | 'rumble' | 'invert'): HTMLElement {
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
    this.side.replaceChildren(
      this.state,
      this.check('Conduire avec ce volant', 'on'),
      el('h3', '', 'Volant'),
      line('Axe de rotation', p.steer, 'gauche', 'droite', 'centre'),
      el('p', 'w-say', 'Rotation totale, d’une butée à l’autre (écrite sur la boîte ou dans la notice) :'),
      chips(RANGES.map((r) => [r, `${r}°`] as const), p.range, (r) => (p.range = r)),
      chips([[0, 'Direction adaptée à ce volant'], [1, 'Angle réel, un pour un']], p.ratio === 1 ? 1 : 0, (r) => (p.ratio = r)),
      this.range('Douceur autour du centre', 'curve', 1, 2.2, 0.05, (v) => (v <= 1 ? 'directe' : `+${Math.round((v - 1) * 100)} %`)),
      this.range('Jeu au centre', 'dead', 0, 0.12, 0.005, (v) => `${(v * 100).toFixed(1).replace('.', ',')} %`),
      el('h3', '', 'Pédales'),
      line('Accélérateur', p.throttle, 'throttle'),
      line('Frein', p.brake, 'brake'),
      line('Embrayage', p.clutch, 'clutch'),
      el('h3', '', 'Boîte de vitesses'),
      el('div', 'w-row', el('span', '', p.shifter === 'h' ? `Levier en H, ${Object.keys(p.gears).length} positions` : p.shifter === 'sequentiel' ? 'Séquentielle ou palettes' : 'Automatique'), button('w-btn small', 'Changer', () => this.redo('boite'))),
      el('h3', '', 'Retour de force'),
      el('p', 'w-say w-force'),
      this.range('Force', 'force', 0, 1.5, 0.05, (v) => (v === 0 ? 'coupée' : `${Math.round(v * 100)} %`)),
      this.check('Vibrations', 'rumble'),
      this.check('Inverser le sens (si le volant s’emballe au lieu de se recentrer)', 'invert'),
      el('div', 'w-line', button('w-btn', 'Autoriser le moteur du volant', () => void this.force.authorize()), button('w-btn', 'Essayer', () => this.force.test())),
      el('h3', '', 'Boutons'),
      ...(Object.keys(WHEEL_ACTIONS) as WheelAction[]).map((a) => line(WHEEL_ACTIONS[a], p.buttons[a], `btn:${a}`)),
      el('div', 'w-line', button('w-btn', 'Tout recommencer', () => this.begin()), button('w-btn go', 'Terminé', () => this.close())),
    );
    this.side.scrollTop = top;
    this.step = null;
  }
}
