import '../ui/touch.css';
import { icon } from '../ui/icons';

export type TouchSteer = 'fleches' | 'volant' | 'incliner';
/** Ce que disent les doigts. `direct` : le volant à l'écran donne une position, pas un ordre « tourne ». */
export interface TouchState {
  steer: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  horn: boolean;
  nitro?: boolean;
  direct: boolean;
}

/** Bouton de la barre du haut : nom, dessin, et si besoin un état allumé. */
export interface TouchButton {
  id: string;
  name: string;
  act: () => void;
  on?: () => boolean;
  /** Absent : toujours là. */
  show?: () => boolean;
  /** Montré seulement sur tablette, ou derrière « Plus » sur téléphone. */
  extra?: boolean;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, id = '', cls = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (id) e.id = id;
  if (cls) e.className = cls;
  return e;
};

/**
 * Commandes à l'écran. À gauche la direction (flèches, volant ou inclinaison de l'appareil), à droite les pédales ; en haut quelques
 * boutons. Plusieurs doigts à la fois : chaque commande suit le sien, même s'il glisse hors du dessin.
 */
export class TouchPad {
  readonly state: TouchState = { steer: 0, throttle: 0, brake: 0, handbrake: false, horn: false, direct: false };
  private readonly root = el('div', 'touch');
  private readonly left = el('div', '', 't-left');
  private readonly bar = el('nav', '', 't-bar');
  private readonly more = el('div', '', 't-more');
  private readonly rim = el('div', '', 't-wheel');
  private readonly gears = el('div', '', 't-gears');
  private readonly buttons: { b: HTMLButtonElement; q: TouchButton }[] = [];
  private mode: TouchSteer = 'fleches';
  private angle = 0;
  private held = false;
  private flat: number | null = null;
  private acc = 1;

  /** @param shift passe un rapport : 1 au-dessus, −1 en dessous. */
  constructor(private readonly tablet: boolean, list: TouchButton[], shift: (d: 1 | -1) => void) {
    const right = el('div', '', 't-right');
    const pedal = (cls: string, name: string, key: 'throttle' | 'brake'): HTMLElement => {
      const p = el('div', '', `t-pedal ${cls}`);
      p.append(el('i'), Object.assign(el('span'), { textContent: name }));
      const at = (e: PointerEvent): void => {
        // le haut de la pédale : à fond ; le bas : un filet de gaz
        const r = p.getBoundingClientRect();
        this.state[key] = Math.min(1, Math.max(0.28, 1.08 - (e.clientY - r.top) / r.height));
      };
      this.follow(p, at, at, () => (this.state[key] = 0));
      return p;
    };
    const hb = el('div', '', 't-round t-hand');
    hb.append(icon('freinmain', 30), Object.assign(el('span'), { textContent: 'Frein à main' }));
    this.follow(hb, () => (this.state.handbrake = true), null, () => (this.state.handbrake = false));
    for (const [d, n] of [[1, 'haut'], [-1, 'bas']] as const) {
      const b = el('button', '', 't-round');
      b.type = 'button';
      b.setAttribute('aria-label', d > 0 ? 'Rapport supérieur' : 'Rapport inférieur');
      b.append(icon(n, 26));
      b.addEventListener('pointerdown', () => shift(d));
      this.gears.append(b);
    }
    right.append(this.gears, hb, pedal('t-brake', 'Frein', 'brake'), pedal('t-gas', 'Gaz', 'throttle'));

    this.bar.setAttribute('aria-label', 'Commandes');
    const plus = el('button', '', 't-top');
    plus.type = 'button';
    plus.setAttribute('aria-label', 'Plus de commandes');
    plus.append(icon('plus', 24));
    plus.addEventListener('click', () => this.more.classList.toggle('on'));
    for (const q of list) {
      const b = el('button', '', 't-top');
      b.type = 'button';
      b.append(icon(q.id, 24), Object.assign(el('span'), { textContent: q.name }));
      if (q.id === 'klaxon') this.follow(b, () => (this.state.horn = true), null, () => (this.state.horn = false));
      else if (q.id === 'nitro') this.follow(b, () => (this.state.nitro = true), null, () => (this.state.nitro = false));
      else
        b.addEventListener('click', () => {
          q.act();
          this.more.classList.remove('on');
          this.acc = 1;
        });
      this.buttons.push({ b, q });
      (q.extra && !tablet ? this.more : this.bar).append(b);
    }
    if (!tablet && list.some((q) => q.extra)) this.bar.append(plus);
    this.root.append(this.bar, this.more, this.left, right);
    document.body.append(this.root);
    this.steering(tablet ? 'volant' : 'fleches');
    window.addEventListener('deviceorientation', (e) => this.tilt(e));
    // un appel, une notification, un changement d'application : les pédales ne restent pas enfoncées
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => document.hidden && this.release());
  }

  private release(): void {
    Object.assign(this.state, { throttle: 0, brake: 0, handbrake: false, horn: false, nitro: false, steer: 0 });
    this.held = false;
  }

  /** Suit un doigt posé sur `e` jusqu'à ce qu'il se lève. */
  private follow(e: HTMLElement, down: (p: PointerEvent) => void, move: ((p: PointerEvent) => void) | null, up: () => void): void {
    let id = -1;
    e.addEventListener('pointerdown', (p) => {
      if (id >= 0) return;
      p.preventDefault();
      id = p.pointerId;
      e.setPointerCapture?.(id);
      e.classList.add('on');
      down(p);
    });
    e.addEventListener('pointermove', (p) => {
      if (p.pointerId === id) move?.(p);
    });
    const end = (p: PointerEvent): void => {
      if (p.pointerId !== id) return;
      id = -1;
      e.classList.remove('on');
      up();
    };
    for (const k of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) e.addEventListener(k, end);
    e.addEventListener('contextmenu', (q) => q.preventDefault());
  }

  /** Change la façon de tourner. L'inclinaison demande l'accord du système sur iPhone et iPad : à appeler dans un geste. */
  steering(mode: TouchSteer): void {
    this.mode = mode;
    this.state.direct = mode !== 'fleches';
    this.state.steer = this.angle = 0;
    this.flat = null;
    this.left.replaceChildren();
    if (mode === 'fleches') {
      const on = [false, false];
      const set = (): void => void (this.state.steer = (on[0] ? 1 : 0) - (on[1] ? 1 : 0));
      (['gauche', 'droite'] as const).forEach((n, k) => {
        const b = el('div', '', 't-arrow');
        b.setAttribute('role', 'button');
        b.setAttribute('aria-label', `Tourner à ${n}`);
        b.append(icon(n, 44));
        this.follow(b, () => ((on[k] = true), set()), null, () => ((on[k] = false), set()));
        this.left.append(b);
      });
    } else if (mode === 'volant') {
      this.rim.replaceChildren();
      this.rim.innerHTML = '<svg viewBox="-60 -60 120 120" aria-hidden="true"><circle r="49" fill="rgba(12,15,20,.42)" stroke="#20262d" stroke-width="15"/><circle r="56.500" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.200"/><path d="M-46 -6H-17L-11 11H11L17 -6H46" fill="none" stroke="#2d353e" stroke-width="14"/><path d="M0 12V46" stroke="#2d353e" stroke-width="12"/><circle r="15" fill="#20262d" stroke="rgba(255,255,255,.35)" stroke-width="1.200"/><path d="M0 -57V-42" stroke="#ffb020" stroke-width="6"/></svg>';
      let a0 = 0;
      let from = 0;
      const turn = (p: PointerEvent): number => {
        const r = this.rim.getBoundingClientRect();
        return (Math.atan2(p.clientY - r.top - r.height / 2, p.clientX - r.left - r.width / 2) * 180) / Math.PI;
      };
      this.follow(
        this.rim,
        (p) => {
          a0 = turn(p);
          from = this.angle;
          this.held = true;
        },
        (p) => {
          let d = turn(p) - a0;
          d -= 360 * Math.round(d / 360);
          // au-delà d'un demi-tour, on repart de la dernière position pour ne jamais sauter de l'autre côté
          this.angle = Math.max(-150, Math.min(150, from + d));
          from = this.angle;
          a0 = turn(p);
        },
        () => (this.held = false),
      );
      this.left.append(this.rim);
    } else {
      const ask = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent?.requestPermission;
      if (ask) void ask.call(DeviceOrientationEvent).catch(() => undefined);
      const p = el('p', '', 't-tilt');
      p.textContent = 'Incline l’appareil pour tourner';
      this.left.append(p);
      window.setTimeout(() => p.classList.add('gone'), 4000);
    }
  }

  private tilt(e: DeviceOrientationEvent): void {
    if (this.mode !== 'incliner' || e.beta === null || e.gamma === null) return;
    const o = screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0;
    // écran à l'horizontale : pencher l'appareil comme un volant change l'angle « bêta »
    const roll = o === 90 ? e.beta : o === 270 || o === -90 ? -e.beta : o === 180 ? -e.gamma : e.gamma;
    this.flat ??= Math.abs(roll) < 25 ? roll : 0;
    const d = roll - this.flat;
    const a = Math.max(0, Math.abs(d) - 1.5) / 26;
    this.state.steer = -Math.sign(d) * Math.min(1, a ** 1.15);
  }

  /** @param drive montre les commandes de conduite ; @param manual montre les flèches de rapport. */
  update(dt: number, drive: boolean, manual: boolean): void {
    this.root.classList.toggle('drive', drive);
    this.gears.classList.toggle('on', manual);
    if (!drive && (this.state.throttle || this.state.brake || this.state.steer)) this.release();
    if (this.mode === 'volant') {
      if (!this.held) this.angle *= Math.exp(-dt * 11); // lâché, il revient droit
      this.rim.style.transform = `rotate(${this.angle.toFixed(1)}deg)`;
      this.state.steer = -Math.sign(this.angle) * Math.min(1, (Math.abs(this.angle) / 118) ** 1.2);
    }
    if ((this.acc += dt) < 0.12) return;
    this.acc = 0;
    for (const { b, q } of this.buttons) {
      if (q.on) b.setAttribute('aria-pressed', String(q.on()));
      if (q.show) b.hidden = !q.show();
    }
  }
}
