import './extras.css';
import { FORMS, OPTIONS, SIZES, displayOf, hasOption, keepDisplay, keepOption, sheetOf, whyNotOption, type CarFacts, type Display, type Option } from '../garage/extras';
import { el, tie } from './extrasPanel';

/** Ce que l'onglet demande au reste du garage. */
export interface OptionsLink {
  car: () => { id: string; facts: CarFacts };
  /** Une option vient d'être posée ou retirée, ou l'écran a changé. */
  changed: (what: Option | 'ecran') => void;
  /** L'onglet s'ouvre (vrai), ou se ferme : la vue de l'atelier suit. */
  shown: (on: boolean) => void;
}

/**
 * Onglet « Options » du garage : l'écran de la voiture, son sens et sa taille, puis les options. Une voiture n'en a aucune au départ ; celles que l'on coche
 * apparaissent sur son écran. L'onglet prend la place de la page ouverte sans la fermer : elle est retrouvée telle quelle ensuite.
 */
export class OptionsTab {
  open = false;
  private garage: HTMLElement | null = null;
  private readonly tab = el('button', 'g-tab');
  private readonly page = el('div', 'g-body x-options');
  private was: HTMLElement | null = null;
  private drawn = '';

  constructor(private readonly o: OptionsLink) {
    this.tab.type = 'button';
    this.tab.setAttribute('aria-pressed', 'false');
    this.tab.innerHTML = '<svg class="ico" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4.6v4.8M9 14.6v4.8"/></svg>Options';
    this.tab.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.open) this.show();
    });
  }

  attach(garage: HTMLElement | null): void {
    if (!garage) return;
    this.garage = garage;
    const place = (): void => {
      const rail = garage.querySelector('.g-rail');
      if (!rail) return;
      if (!rail.contains(this.tab)) rail.append(this.tab);
      // comme les autres onglets d'une voiture : il n'est là que lorsqu'une voiture se modifie
      const others = [...rail.querySelectorAll<HTMLElement>('.g-tab')].filter((t) => t !== this.tab && !t.hidden);
      const hidden = others.length < 5;
      if (this.tab.hidden !== hidden) this.tab.hidden = hidden;
      if (this.open && (hidden || !garage.contains(this.page))) this.close();
    };
    new MutationObserver(place).observe(garage, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    // un autre onglet du garage : sa page revient avant qu'il ne réponde lui-même
    garage.addEventListener('click', (e) => e.target instanceof Element && e.target.closest('.g-tab') && this.close(), true);
    place();
  }

  private show(): void {
    const pane = this.garage?.querySelector('.g-pane');
    const body = pane?.querySelector<HTMLElement>('.g-body');
    if (!pane || !body) return;
    this.open = true;
    this.was = this.garage!.querySelector<HTMLElement>('.g-tab[aria-pressed="true"]');
    this.was?.setAttribute('aria-pressed', 'false');
    this.tab.setAttribute('aria-pressed', 'true');
    body.style.display = 'none';
    this.garage!.dataset.options = '';
    pane.append(this.page);
    this.page.scrollTop = 0;
    this.drawn = '';
    this.sync();
    this.o.shown(true);
  }

  /** @returns vrai si l'onglet était ouvert. */
  close(): boolean {
    if (!this.open) return false;
    this.open = false;
    this.page.remove();
    for (const b of this.garage!.querySelectorAll<HTMLElement>('.g-pane > .g-body')) b.style.removeProperty('display');
    delete this.garage!.dataset.options;
    this.tab.setAttribute('aria-pressed', 'false');
    this.was?.setAttribute('aria-pressed', 'true');
    this.was = null;
    this.o.shown(false);
    return true;
  }

  /** La voiture ou ses options ont changé. */
  sync(): void {
    if (!this.open) return;
    const { id, facts } = this.o.car();
    const sheet = sheetOf(id);
    const key = JSON.stringify([id, sheet, facts]);
    if (key === this.drawn) return;
    this.drawn = key;
    const focus = this.page.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.pick : undefined;
    const d = displayOf(id);
    const out: Node[] = [el('h2', '', 'Options'), el('p', 'g-lead', 'Cette voiture n’a que les options choisies ici. Elles se rangent sur son écran, dans l’onglet Voiture, à côté de ses commandes.')];

    out.push(el('h3', '', 'Écran de la voiture', el('small', '', 'sens et taille')));
    out.push(this.chips('Sens de l’écran', FORMS.map((f) => [f.id, f.name]), d.form, (form) => this.screen({ form })));
    out.push(this.chips('Taille de l’écran', SIZES.map((s) => [s.id, `${s.name} ${s.inches[d.form]}″`]), d.size, (size) => this.screen({ size })));
    out.push(el('p', 'g-lead x-foot', `${FORMS.find((f) => f.id === d.form)!.says}.`));

    for (const group of [...new Set(OPTIONS.map((o) => o.group))]) {
      const list = el('div', 'g-opts');
      for (const o of OPTIONS.filter((q) => q.group === group)) {
        const on = hasOption(sheet, o.id, facts);
        const why = whyNotOption(o.id, facts);
        const b = el('button', 'g-opt', el('span', 'g-txt', el('b', '', o.name), el('small', '', why || o.says)), el('span', 'g-val x-val', ...(why ? ['Impossible ici'] : [on ? 'Posée' : 'Ajouter', ...(o.kg ? [`+${o.kg} kg`] : [])]).map((t) => el('span', '', t))));
        b.type = 'button';
        b.dataset.pick = o.id;
        b.disabled = !!why;
        b.setAttribute('aria-pressed', String(on));
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          keepOption(id, o.id, !on);
          this.o.changed(o.id);
          this.sync();
        });
        list.append(b);
      }
      out.push(el('h3', '', group), list);
    }
    this.page.replaceChildren(...out);
    if (focus) this.page.querySelector<HTMLElement>(`[data-pick="${focus}"]`)?.focus({ preventScroll: true });
  }

  private screen(d: Partial<Display>): void {
    keepDisplay(this.o.car().id, d);
    this.o.changed('ecran');
    this.sync();
  }

  private chips<T extends string>(label: string, list: readonly (readonly [T, string])[], now: T, pick: (v: T) => void): HTMLElement {
    const g = el('div', 'g-chips');
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', label);
    for (const [value, text] of list) {
      const b = el('button', 'g-chip');
      b.type = 'button';
      b.textContent = tie(text);
      b.dataset.pick = value;
      b.setAttribute('aria-pressed', String(value === now));
      b.addEventListener('click', (e) => (e.stopPropagation(), pick(value)));
      g.append(b);
    }
    return g;
  }
}
