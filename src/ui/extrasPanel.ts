import './extras.css';
import { Bench, type Figures } from '../garage/extrasTrial';
import { NEUTRAL, SLOTS, TABS, bare, figures, keepPart, partOf, sheetOf, slotOf, tankOf, total, weightOf, whyNot, whyNotPart, type Effects, type Slot, type Tab } from '../garage/extras';
import type { Fitting } from '../garage/fitting';

/** Espaces insécables : un guillemet, un deux-points ou une unité ne se retrouve jamais seul au début d'une ligne. */
export const tie = (s: string): string => s.replace(/« /g, '«\u00a0').replace(/ ([»:;?!%]|kg|km|kWh|L\b|s\b)/g, '\u00a0$1');
export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids.map((k) => (typeof k === 'string' ? tie(k) : k)));
  return e;
};
const fr = (x: number, digits = 0): string => x.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** Ce que règlent les pièces d'un onglet. */
const ABOUT: Record<Tab, string> = {
  boite: 'Elles règlent la boîte choisie plus haut, sans la remplacer.',
  moteur: 'Elles règlent le moteur choisi plus haut et s’ajoutent à sa préparation.',
  electrique: 'Elles règlent les moteurs électriques choisis plus haut.',
  batterie: 'Elles règlent la batterie de traction choisie plus haut.',
  reservoir: 'Elles s’ajoutent au réservoir choisi plus haut.',
};

/** La voiture montrée, et ses pièces. */
export interface ShownCar {
  id: string;
  fitting: Fitting;
}

/**
 * Pièces complémentaires, dans les onglets du garage auxquels elles appartiennent. Un clic pose la pièce sur la voiture déjà montrée, sans la refabriquer ;
 * ce qui ne va pas avec elle est expliqué plutôt que proposé. Leur effet est mesuré par un essai sur la vraie simulation.
 */
export class ExtrasPanel {
  private readonly box = el('section', 'x-parts');
  private readonly jump = el('button', 'x-jump');
  private readonly bench = new Bench();
  private garage: HTMLElement | null = null;
  private drawn = '';
  /** Fiche de la voiture sous forme de texte : deux voitures identiques partagent leurs essais. */
  private readonly prints = new WeakMap<object, string>();
  private shown: { bare: Figures; now: Figures } | null = null;
  private sum: HTMLElement | null = null;
  private state: HTMLElement | null = null;
  /** Tout est mesuré et écrit : plus rien à faire à chaque image. */
  private settled = true;
  private told = '';

  /** @param near la caméra vient voir la pièce de près. @param fit pose sur la voiture ce qui vient d'être choisi. */
  constructor(private readonly car: () => ShownCar, private readonly near: () => Promise<void>, private readonly fit: () => void) {
    this.jump.type = 'button';
    this.jump.addEventListener('click', (e) => (e.stopPropagation(), this.box.scrollIntoView({ block: 'start', behavior: 'smooth' })));
  }

  private get tab(): Tab | null {
    const t = this.garage?.dataset.cat ?? '';
    return (TABS as readonly string[]).includes(t) ? (t as Tab) : null;
  }

  /** Se place au bas de l'onglet ouvert, et y revient chaque fois que le garage le redessine. */
  attach(garage: HTMLElement | null): void {
    if (!garage) return;
    this.garage = garage;
    const place = (): void => {
      const body = this.tab && garage.querySelector('.g-body');
      if (!body || body.contains(this.box)) return;
      this.drawn = '';
      this.sync();
      const first = [...body.children].find((q) => q.matches('h3, .g-opts, section'));
      if (first) body.insertBefore(this.jump, first);
      body.append(this.box);
    };
    new MutationObserver(place).observe(garage, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-cat'] });
    place();
  }

  /** La voiture, ses pièces ou l'onglet ont changé. */
  sync(): void {
    const { tab } = this;
    if (!tab) return this.bench.only([]);
    const { id, fitting } = this.car();
    const sheet = sheetOf(id);
    const key = JSON.stringify([tab, id, sheet, fitting.facts, fitting.missed]);
    if (key === this.drawn) return;
    this.drawn = key;
    const focus = this.box.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.pick : undefined;
    this.sum = null;
    this.shown = null;
    this.box.replaceChildren(...this.parts(tab, fitting));
    if (focus) this.box.querySelector<HTMLElement>(`[data-pick="${focus}"]`)?.focus({ preventScroll: true });
  }

  /** À chaque image, au garage : l'essai avance un peu. @param ms temps qu'il peut prendre. */
  update(ms: number): void {
    if (this.settled || !this.sum?.isConnected) return;
    this.bench.update(ms);
    this.tell();
    this.settled = !this.bench.busy;
  }

  private option(pick: string, on: boolean, name: string, says: string, lines: string[], why: string, act: () => void): HTMLElement {
    const b = el('button', 'g-opt', el('span', 'g-txt', el('b', '', name), el('small', '', why || says)), el('span', 'g-val x-val', ...(why ? ['Impossible ici'] : lines).map((t) => el('span', '', t))));
    b.type = 'button';
    b.dataset.pick = pick;
    b.disabled = !!why;
    b.setAttribute('aria-pressed', String(on));
    // ces boutons répondent ici : le garage, qui surveille les siens, n'a pas à les prendre pour des pièces de son catalogue
    b.addEventListener('click', (e) => (e.stopPropagation(), act()));
    return b;
  }

  private parts(tab: Tab, fitting: Fitting): Node[] {
    const { id } = this.car();
    const { facts } = fitting;
    const sheet = sheetOf(id);
    const mine = SLOTS.filter((s) => s.tab === tab);
    const open = mine.filter((s) => !whyNot(s.id, facts));
    const out: Node[] = [el('h2', '', 'Pièces complémentaires')];
    this.jump.textContent = open.length ? `Pièces complémentaires plus bas : ${open.map((s) => s.name.toLowerCase()).join(', ')} ↓` : 'Pièces complémentaires : rien à poser ici sur cette voiture, voir pourquoi ↓';
    if (open.length) out.push(el('p', 'g-lead', `${ABOUT[tab]} Gratuites, comme tout le garage : un clic pour poser, « Origine » pour retirer.`));
    for (const s of open) {
      const { part, aside } = partOf(sheet, s.id, facts);
      const list = el('div', 'g-opts');
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', s.name);
      for (const p of s.parts) list.append(this.option(`${s.id}-${p.id}`, p === part, p.name, p.says, figures(p, facts), whyNotPart(p, facts), () => void this.pick(s.id, p.id)));
      out.push(el('h3', '', s.name, el('small', '', s.note)), list);
      if (fitting.missed.includes(s.id)) out.push(el('p', 'g-tip', 'Cette pièce n’a pas pu se poser : la simulation de cette version range ses valeurs autrement. Réglages → « Mesurer ce qui bloque » copie ce qu’il faut pour la brancher.'));
      if (aside) out.push(el('p', 'g-tip', `« ${aside.name} » est mise de côté : ${whyNotPart(aside, facts)}`));
    }
    // une même raison n'est dite qu'une fois
    for (const why of new Set(mine.map((s) => whyNot(s.id, facts)).filter(Boolean))) {
      const kept = mine.filter((s) => whyNot(s.id, facts) === why).map((s) => slotOf(s.id).parts.find((p) => p.id === sheet.parts[s.id])?.name).filter(Boolean);
      out.push(el('p', 'g-tip', why, ...(kept.length ? [` Gardé de côté : ${kept.join(', ')}.`] : [])));
    }
    const fitted = open.some((s) => partOf(sheet, s.id, facts).part !== s.parts[0]);
    if (open.length) out.push(...this.results(fitting));
    if (fitted) {
      const b = el('button', 'g-btn', 'Tout remettre d’origine ici');
      b.type = 'button';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        bare(id, mine.map((s) => s.id));
        this.fit();
        this.sync();
      });
      out.push(b);
    }
    return out;
  }

  private async pick(slot: Slot, part: string): Promise<void> {
    keepPart(this.car().id, slot, part);
    this.sync();
    await this.near();
    this.fit();
    // ce qui n'a pas pu se poser ne se sait qu'après
    this.sync();
  }

  // ---------------------------------------------------------------- essai

  private results(fitting: Fitting): Node[] {
    const { id } = this.car();
    const { facts, origin } = fitting;
    const e = total(sheetOf(id), facts);
    this.sum = el('dl', 'x-sum');
    this.told = '';
    this.state = el('small', '', 'sans → avec toutes ses pièces');
    const head = el('h3', '', 'Effet mesuré', this.state);
    if ((Object.keys(NEUTRAL) as (keyof Effects)[]).every((k) => e[k] === NEUTRAL[k])) {
      this.sum = null;
      this.bench.only([]);
      return [head, el('p', 'g-lead', 'Pose une pièce : la voiture sera essayée en arrière-plan, sur la vraie simulation, et son effet s’affichera ici.')];
    }
    let print = this.prints.get(origin);
    if (!print) this.prints.set(origin, (print = JSON.stringify(origin)));
    const first = this.bench.ask(print, origin, { ...NEUTRAL }, facts);
    this.shown = { bare: first, now: this.bench.ask(print, origin, e, facts, first) };
    this.bench.only([this.shown.bare, this.shown.now]);
    this.settled = false;
    this.tell();
    return [head, this.sum, el('p', 'g-lead x-foot', 'La fiche du garage, elle, décrit la voiture sans ces pièces.')];
  }

  private tell(): void {
    const { shown: s, sum } = this;
    if (!s || !sum) return;
    const { fitting } = this.car();
    const { facts } = fitting;
    const e = total(sheetOf(this.car().id), facts);
    const rows: [string, string, string, number][] = [];
    /** @param better 1 : plus c'est grand, mieux c'est ; −1 : l'inverse. */
    const row = (name: string, a: number | null, b: number | null, unit: string, digits: number, better: 1 | -1): void => {
      if (b === null && (s.now.done || (s.bare.done && a === null))) return;
      const moved = a !== null && b !== null && fr(a, digits) !== fr(b, digits);
      rows.push([name, moved ? fr(a!, digits) : '', b === null ? '…' : `${fr(b, digits)} ${unit}`, moved ? Math.sign((b! - a!) * better) : 0]);
    };
    const tank = tankOf(e, facts.litres);
    const kg = weightOf(e, facts);
    rows.push(['Poids, sans l’essence', '', Math.abs(kg) < 0.5 ? 'inchangé' : `${kg > 0 ? '+' : '−'}${fr(Math.abs(kg))} kg`, Math.abs(kg) < 0.5 ? 0 : -Math.sign(kg)]);
    if (facts.thermal && tank !== Math.round(facts.litres)) row('Réservoir', facts.litres, tank, 'L', 0, 1);
    if (e.cells !== 1) row('Batterie de traction', facts.kWh, facts.kWh * e.cells, 'kWh', facts.kWh < 10 ? 1 : 0, 1);
    if (facts.plug && e.cells !== e.charge) row('Recharge complète, environ', 60, (60 * e.cells) / e.charge, 's', 0, -1);
    row('0 à 100 km/h', s.bare.sprint, s.now.sprint, 's', 1, -1);
    row(s.bare.gear ? `80 à 120 km/h en ${s.bare.gear}e` : '80 à 120 km/h', s.bare.pull, s.now.pull, 's', 1, -1);
    row('Vitesse de pointe', s.bare.top, s.now.top, 'km/h', 0, 1);
    if (facts.thermal) row('Essence à 110 km/h', s.bare.fuel, s.now.fuel, 'L/100', 1, -1);
    if (facts.electric) row('Courant à 110 km/h', s.bare.power, s.now.power, 'kWh/100', 1, -1);
    row('Autonomie à 110 km/h', s.bare.range, s.now.range, 'km', 0, 1);
    if (this.state) {
      const say = s.now.done ? 'sans → avec toutes ses pièces' : 'essai en cours, en arrière-plan…';
      if (this.state.textContent !== say) this.state.textContent = say;
    }
    const text = JSON.stringify([rows, s.now.failed]);
    if (text === this.told) return;
    this.told = text;
    sum.replaceChildren(
      ...rows.flatMap(([name, was, now, way]) => {
        const dd = el('dd', way > 0 ? 'up' : way < 0 ? 'down' : '');
        if (was) dd.append(el('small', '', `${was} →`));
        dd.append(now);
        return [el('dt', '', name), dd];
      }),
      ...(s.now.failed || s.bare.failed ? [el('dt', '', 'Essai'), el('dd', '', 'impossible sur cette voiture')] : []),
    );
  }
}
