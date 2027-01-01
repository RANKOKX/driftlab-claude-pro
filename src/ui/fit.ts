/** Zone de la page, en pixels, depuis le coin en haut à gauche. */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Échelle à laquelle une boîte de w × h tient dans une zone ; jamais plus grande que nature. */
export const shrink = (w: number, h: number, a: Area): number => Math.min(1, (a.right - a.left) / Math.max(w, 1), (a.bottom - a.top) / Math.max(h, 1));

/** Plus petit décalage qui ramène le morceau [from, to] dans [lo, hi]. */
export const nudge = (from: number, to: number, lo: number, hi: number): number => (from < lo ? lo - from : to > hi ? Math.max(lo - from, hi - to) : 0);

/** Encoche, coins arrondis, barre du bas : ce que le téléphone se réserve, de chaque côté (haut, droite, bas, gauche). */
let probe: HTMLElement | null = null;
function notch(): number[] {
  if (!probe) {
    probe = document.createElement('i');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.append(probe);
  }
  const s = getComputedStyle(probe);
  return [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((p) => parseFloat(p) || 0);
}

/** Partie de la page où une fenêtre se voit et se touche en entier. @param gap marge (px). */
export function room(gap = 8): Area {
  const [t, r, b, l] = notch();
  const h = Math.min(window.innerHeight, window.visualViewport?.height ?? Infinity);
  return { left: l + gap, top: t + gap, right: window.innerWidth - r - gap, bottom: h - b - gap };
}

/** Place vraiment prise à l'écran par un élément : la sienne, et celle de ce qui en déborde. */
export function extent(el: HTMLElement): Area {
  const box = el.getBoundingClientRect();
  const a: Area = { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
  const walk = (o: Element, deep: number): void => {
    if (getComputedStyle(o).overflow !== 'visible') return; // ce qui déborde d'ici ne se voit pas
    for (const c of o.children) {
      const r = c.getBoundingClientRect();
      const s = getComputedStyle(c);
      if (r.width < 1 || r.height < 1 || s.visibility === 'hidden' || s.position === 'fixed') continue;
      a.left = Math.min(a.left, r.left);
      a.top = Math.min(a.top, r.top);
      a.right = Math.max(a.right, r.right);
      a.bottom = Math.max(a.bottom, r.bottom);
      if (deep < 4) walk(c, deep + 1);
    }
  };
  walk(el, 0);
  return a;
}

/**
 * Réduit un élément s'il dépasse, et le ramène à l'écran. Sa mise en page ne change pas : il est montré plus petit, et se touche au même endroit de son
 * dessin. @param areas zones possibles : celle où il est le plus grand est prise. @param least échelle sous laquelle on ne descend pas.
 * @param size mesure de ce qui doit tenir, si ce n'est pas l'élément entier. @returns l'échelle appliquée.
 */
export function settle(el: HTMLElement, areas: readonly Area[], least = 0.2, size: (el: HTMLElement) => Area = extent): number {
  const s = el.style;
  const fits = (b: Area, a: Area): boolean => b.left >= a.left - 1 && b.right <= a.right + 1 && b.top >= a.top - 1 && b.bottom <= a.bottom + 1;
  // elle tient déjà, et rien n'a été changé : on n'y touche pas
  if (!s.getPropertyValue('scale') && !s.getPropertyValue('translate')) {
    const now = size(el);
    if (areas.some((a) => fits(now, a))) return 1;
  }
  const smooth = s.transition;
  s.transition = 'none'; // mesuré à sa place finale, pas en plein mouvement
  s.removeProperty('scale');
  s.removeProperty('translate');
  const was = size(el);
  const [w, h] = [was.right - was.left, was.bottom - was.top];
  const area = areas.reduce((a, b) => (shrink(w, h, b) > shrink(w, h, a) * 1.02 ? b : a));
  const k = Math.max(least, shrink(w, h, area));
  const inside = areas.some((a) => fits(was, a));
  if (!inside) {
    if (k < 1) s.setProperty('scale', k.toFixed(4));
    s.setProperty('translate', '0px 0px');
    const now = size(el);
    // son milieu reste où il était, sauf si cela le fait sortir
    const [x, y] = [(was.left + was.right - (now.right - now.left)) / 2, (was.top + was.bottom - (now.bottom - now.top)) / 2];
    const dx = x - now.left + nudge(x, x + now.right - now.left, area.left, area.right);
    const dy = y - now.top + nudge(y, y + now.bottom - now.top, area.top, area.bottom);
    s.setProperty('translate', `${dx.toFixed(1)}px ${dy.toFixed(1)}px`);
  }
  void el.offsetWidth;
  s.transition = smooth;
  return inside ? 1 : k;
}

interface Panel {
  readonly open: boolean;
  toggle(on?: boolean): void;
}

/** Ce qu'une action ajoute à la page. */
function added<T>(act: () => T): [T, HTMLElement[]] {
  const eye = new MutationObserver(() => undefined);
  eye.observe(document.body, { childList: true, subtree: true });
  const made = act();
  const list = eye
    .takeRecords()
    .flatMap((r) => [...r.addedNodes])
    .filter((n): n is HTMLElement => n instanceof HTMLElement && n.isConnected && !/^(STYLE|SCRIPT|LINK)$/.test(n.tagName));
  eye.disconnect();
  return [made, list.filter((n) => !list.some((m) => m !== n && m.contains(n)))];
}

const shown = (n: HTMLElement): boolean => {
  const r = n.getBoundingClientRect();
  return n.isConnected && r.width > 1 && r.height > 1 && getComputedStyle(n).visibility !== 'hidden';
};
const drawing = (n: Element): boolean => n.matches('canvas') || !!n.querySelector('canvas');

/**
 * Fenêtre flottante du jeu (l'écran de la voiture en grand), tenue dans l'écran de l'appareil. Trop grande, elle est réduite et recentrée ; un bouton
 * « Fermer » reste toujours sous le pouce, en haut à droite, quoi qu'elle contienne ; au doigt, toucher à côté la ferme aussi.
 */
export class PanelFit<T extends Panel> {
  readonly panel: T;
  private readonly nodes: HTMLElement[];
  private readonly shut = document.createElement('button');
  private was = false;
  private el: HTMLElement | null = null;
  /** Heure de la dernière fermeture d'un appui à côté : si cet appui était sur le bouton qui l'ouvre, elle ne se rouvre pas. */
  private left = -1e9;

  /** @param make fabrique la fenêtre : ce qu'elle ajoute à la page est relevé à ce moment-là. @param touch appareil qui se commande au doigt. */
  constructor(make: () => T, private readonly touch: boolean) {
    const [panel, nodes] = added(make);
    this.panel = panel;
    this.nodes = nodes;
    const own = panel.toggle.bind(panel);
    Object.assign(panel, {
      toggle: (on?: boolean): void => {
        if (!panel.open && performance.now() - this.left < 350) return;
        this.nodes.push(...added(() => own(on))[1]);
        this.sync();
      },
    });
    const { shut } = this;
    shut.type = 'button';
    shut.id = 'shut';
    shut.textContent = '✕';
    shut.setAttribute('aria-label', 'Fermer');
    shut.addEventListener('click', () => this.close());
    document.body.append(shut);
    const again = (): void => this.fit();
    window.addEventListener('resize', again);
    window.visualViewport?.addEventListener('resize', again);
    if (touch) window.addEventListener('pointerdown', (e) => this.beside(e.target as Node), true);
  }

  /** Appui à côté de la fenêtre. */
  private beside(at: Node): void {
    const { el, shut } = this;
    if (!this.panel.open || !el || shut.contains(at) || el.contains(at)) return;
    const veil = this.nodes.find((n) => n.contains(el));
    if (this.nodes.some((n) => n !== veil && n.contains(at))) return;
    this.close();
    this.left = performance.now();
  }

  private close(): void {
    this.panel.toggle(false);
    this.sync();
  }

  /** À appeler à chaque image : la fenêtre peut aussi s'ouvrir et se fermer d'elle-même. */
  sync(): void {
    const { open } = this.panel;
    if (open === this.was) return;
    this.was = open;
    if (!open) return void this.shut.classList.remove('on');
    this.fit();
    // elle peut s'ouvrir en glissant, ou ne prendre sa taille qu'une fois dessinée
    for (const ms of [40, 160, 420]) window.setTimeout(() => this.fit(), ms);
  }

  /** Dessin montré dans la fenêtre ; `null` si elle est fermée. */
  get canvas(): HTMLCanvasElement | null {
    if (!this.panel.open || !this.el) return null;
    return this.el instanceof HTMLCanvasElement ? this.el : this.el.querySelector('canvas');
  }

  /** La fenêtre elle-même : l'élément qui porte le dessin, sans le voile qui couvre éventuellement toute la page autour. */
  private find(): HTMLElement | null {
    const list = this.nodes.filter(shown);
    let el = list.find(drawing) ?? list.sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight)[0];
    while (el) {
      const r = el.getBoundingClientRect();
      const veil = Math.abs(r.left) < 3 && Math.abs(r.top) < 3 && Math.abs(r.width - window.innerWidth) < 6 && Math.abs(r.height - window.innerHeight) < 6;
      const inside = ([...el.children] as HTMLElement[]).filter(shown);
      if (!veil || inside.length !== 1) return el;
      el = inside[0];
    }
    return null;
  }

  private fit(): void {
    if (!this.panel.open) return;
    const el = this.find();
    if (this.el && this.el !== el) for (const k of ['scale', 'translate']) this.el.style.removeProperty(k);
    this.el = el;
    let k = 1;
    if (el) {
      // contenu caché derrière un défilement : tout est montré, en plus petit
      const over = el.scrollHeight - el.clientHeight > 4 && getComputedStyle(el).overflowY !== 'visible';
      if (over) Object.assign(el.style, { maxHeight: 'none', overflow: 'visible' });
      const a = room();
      // le bouton prend sa place à droite, ou au-dessus : ce qui laisse la fenêtre la plus grande
      const beside = [{ ...a, right: a.right - 56 }, { ...a, top: a.top + 52 }];
      k = settle(el, this.touch ? beside : [a]);
      if (k < 1 && !this.touch) k = settle(el, beside);
    }
    this.shut.classList.toggle('on', this.touch || k < 1 || !el);
  }
}
