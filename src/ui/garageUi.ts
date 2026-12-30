import './garage.css';
import { BODIES, FAMILIES, bodyOf, type FamilyId } from '../bodies/catalog';
import { buildSpec, figures, peak, rimRange, type Figures } from '../garage/build';
import { TrackTest, topSpeed, type Trial } from '../garage/bench';
import { CVT_MAX, ORIGINAL, familyOf, isMid, isOriginal, legal, mechanics, newId, starter, type CarConfig, type Drive, type Energy } from '../garage/config';
import { MOTIFS, motifOf } from '../garage/motifs';
import { AEROS, AIDS, AUX_BATTERIES, BRAKES, CALIPER_COLORS, DIFFS, FINISHES, GEARBOXES, GRILLES, HV_BATTERIES, LEATHERS, LEDS, MOTORS, PAINTS, REGENS, RIMS, RIM_COLORS, STEERINGS, SUSPENSIONS, TANKS, TIRES, byId } from '../garage/parts';
import type { GoogleDrive } from '../save/google';
import { MAX_CARS, type Store } from '../save/store';
import { ENGINES, engineSpec } from '../vehicles/parts/engines';
import { sportCoupe } from '../vehicles/sportCoupe';
import type { EngineSpec, MotorPlace } from '../vehicles/types';
import { CloudBox } from './cloudBox';
import { Curves } from './curves';
import { icon } from './icons';

export type CatId = 'caisse' | 'peinture' | 'energie' | 'moteur' | 'electrique' | 'batterie' | 'boite' | 'roue' | 'frein' | 'chassis' | 'reservoir' | 'style' | 'interieur' | 'essai';

export interface GarageActions {
  /** Monte cette voiture sur le plateau. `fresh` : autre voiture ou autre carrosserie. */
  show: (c: CarConfig, fresh: boolean) => void;
  recolor: (c: CarConfig) => void;
  look: (cat: CatId | 'accueil') => void;
  leave: () => void;
  ignition: () => void;
  rev: (on: boolean) => void;
  running: () => boolean;
  busy: () => boolean;
  /** Photo de la voiture sur le plateau (image réduite). */
  photo: () => string;
}

const CATS: { id: CatId; name: string; title: string; text: string }[] = [
  { id: 'caisse', name: 'Caisse', title: 'Carrosserie', text: 'Quatre-vingts dessins dans huit familles. En changer garde ta peinture et tes pièces quand elles s’y montent.' },
  { id: 'peinture', name: 'Peinture', title: 'Peinture', text: 'Teinte, motif, finition, toit, numéro, vitres et plaque.' },
  { id: 'energie', name: 'Énergie', title: 'Énergie', text: 'Ce qui fait avancer la voiture. Les pièces proposées ensuite en dépendent.' },
  { id: 'moteur', name: 'Moteur', title: 'Moteur thermique', text: 'Puissance et couple relevés sur le banc virtuel : c’est la combustion simulée qui les donne.' },
  { id: 'electrique', name: 'Électrique', title: 'Moteurs électriques', text: 'Un emplacement par ligne : on peut en remplir un seul, ou tous.' },
  { id: 'batterie', name: 'Batteries', title: 'Batteries', text: 'La grosse nourrit les moteurs électriques, la petite le démarreur et le bord.' },
  { id: 'boite', name: 'Boîte', title: 'Transmission', text: 'Roues motrices, boîte de vitesses et différentiel.' },
  { id: 'roue', name: 'Roues', title: 'Roues et pneus', text: 'Quatre empreintes grandes comme une main : tout passe par là.' },
  { id: 'frein', name: 'Freins', title: 'Freins', text: 'Disques, étriers, et récupération d’énergie s’il y a un moteur électrique.' },
  { id: 'chassis', name: 'Châssis', title: 'Suspension et direction', text: 'Raideur, hauteur, braquage et aides à la conduite.' },
  { id: 'reservoir', name: 'Réservoir', title: 'Réservoir', text: 'Plus il est grand, plus tu vas loin, et plus tu pars lourd.' },
  { id: 'style', name: 'Style', title: 'Style', text: 'Signature lumineuse, calandre et aileron.' },
  { id: 'interieur', name: 'Intérieur', title: 'Intérieur', text: 'Cuir des sièges et couleur des inserts.' },
  { id: 'essai', name: 'Essai', title: 'Banc d’essai', text: 'La voiture est réellement conduite, à pleine charge, sur une piste virtuelle.' },
];

type Child = Node | string | null | undefined | false;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids) if (k) e.append(k);
  return e;
}
const button = (cls: string, act: () => void, ...kids: Child[]): HTMLButtonElement => {
  const b = el('button', cls, ...kids);
  b.type = 'button';
  b.addEventListener('click', act);
  return b;
};
export const nf = (x: number, d = 0): string => x.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const ch = (w: number): number => Math.round(w / 735.5);

const engines = new Map<string, { spec: EngineSpec; power: number; torque: number; rpmP: number; rpmT: number }>();
const engineData = (id: string): { spec: EngineSpec; power: number; torque: number; rpmP: number; rpmT: number } => {
  let e = engines.get(id);
  if (!e) {
    const spec = engineSpec(id, sportCoupe.engine);
    const p = peak(spec);
    e = { spec, power: p.power, torque: p.torque, rpmP: p.powerRpm, rpmT: p.torqueRpm };
    engines.set(id, e);
  }
  return e;
};

const PLACES: { id: MotorPlace; name: string; text: string }[] = [
  { id: 'avant', name: 'Pont avant', text: 'Entraîne les roues avant' },
  { id: 'arriere', name: 'Pont arrière', text: 'Entraîne les roues arrière' },
  { id: 'boite', name: 'Entrée de boîte', text: 'Passe par tous les rapports' },
  { id: 'vilebrequin', name: 'Bout de vilebrequin', text: 'Aide le moteur thermique' },
];
const ENERGIES: { id: Energy; name: string; text: string }[] = [
  { id: 'essence', name: 'Essence', text: `Un moteur thermique qui monte dans les tours. ${ENGINES.filter((e) => e.fuel === 'essence').length} choix, du trois-cylindres au W16.` },
  { id: 'diesel', name: 'Diesel', text: 'Pas de bougies : le gasoil s’enflamme sous la seule pression. Beaucoup de couple, peu de régime.' },
  { id: 'hybride', name: 'Hybride', text: 'Un moteur thermique et un ou plusieurs moteurs électriques, où tu veux.' },
  { id: 'electrique', name: 'Tout électrique', text: 'Une grande batterie sous le plancher, un ou deux ponts électriques, plus une goutte de carburant.' },
];
const DRIVES: { id: Drive; name: string; text: string }[] = [
  { id: 'traction', name: 'Traction', text: 'Les roues avant tirent' },
  { id: 'propulsion', name: 'Propulsion', text: 'Les roues arrière poussent' },
  { id: 'integrale', name: 'Quatre roues motrices', text: 'Un embrayage central partage le couple' },
  { id: 'aucune', name: 'Hybride série', text: 'Le moteur thermique ne fait que du courant' },
];

/** Interface du garage : la liste des voitures, la création, et l'atelier pièce par pièce. */
export class GarageUi {
  readonly root = el('div');
  private readonly rail = el('nav', 'g-rail');
  private readonly pane = el('section', 'g-pane');
  private readonly body = el('div', 'g-body');
  private readonly top = el('header', 'g-top');
  private readonly data = el('aside', 'g-data');
  private readonly stats = el('dl');
  private readonly trial = el('div', 'g-trial');
  private readonly state = el('span', 'g-state');
  private readonly name = el('input', 'g-name');
  private readonly start = button('g-btn', () => this.a.ignition(), 'Démarrer');
  private readonly curves = new Curves();
  private readonly cloud: CloudBox;
  private mode: 'liste' | 'familles' | 'pieces' = 'liste';
  private cat: CatId = 'caisse';
  /** Type choisi pendant la création ; null : on montre d'abord les huit types. */
  private family: FamilyId | null = null;
  config: CarConfig = ORIGINAL;
  /** Voiture telle qu'elle était avant qu'on y touche : sert à comparer, et à tout annuler. */
  private before: CarConfig = ORIGINAL;
  private readonly test = new TrackTest();
  private readonly trials = new Map<string, Trial>();
  private testAt = 0;
  private photoAt = 0;
  private saveAt = 0;
  private place: MotorPlace = 'arriere';
  open = false;

  constructor(private readonly a: GarageActions, private readonly store: Store, drive: GoogleDrive, private readonly canvas: HTMLCanvasElement, private readonly base: string) {
    this.root.id = 'garage';
    this.root.setAttribute('aria-label', 'Garage');
    this.cloud = new CloudBox(drive);
    this.name.maxLength = 28;
    this.name.setAttribute('aria-label', 'Nom de la voiture');
    this.name.spellcheck = false;
    this.name.addEventListener('change', () => {
      const n = this.name.value.trim() || 'Ma voiture';
      this.name.value = n;
      this.edit({ name: n }, 'rien');
    });
    this.name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.name.blur();
      e.stopPropagation();
    });
    const rev = button('g-btn', () => undefined, 'Accélérer');
    rev.addEventListener('pointerdown', () => this.a.rev(true));
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel'] as const) rev.addEventListener(ev, () => this.a.rev(false));
    rev.title = 'Maintenir pour monter en régime';
    this.top.append(el('div', 'g-title', this.name, this.state), this.start, rev, button('g-btn go', () => this.a.leave(), 'Prendre le volant', el('kbd', '', 'Échap')));
    this.data.append(this.stats, this.curves.el, this.trial);
    this.pane.append(this.body);
    this.root.append(this.rail, this.pane, this.top, this.data);
    document.body.append(this.root);
    store.listeners.push(() => {
      if (this.open && this.mode === 'liste') this.render();
    });
    drive.listeners.push(() => this.status());
    this.buildRail();
  }

  /** Place prise par les panneaux à gauche (fraction de la largeur), pour recentrer la voiture. */
  get shift(): number {
    return this.beside ? -(this.edge - (this.data.offsetWidth || 0) - 16) / 2 / window.innerWidth : 0;
  }

  /** Largeur libre entre les panneaux (part de la fenêtre) : la voiture doit y tenir. */
  get room(): number {
    return this.beside ? Math.max(0.24, 1 - (this.edge + (this.data.offsetWidth || 0) + 16) / window.innerWidth) : 0.8;
  }

  /** La liste est-elle à côté de la voiture (écran large) plutôt qu'en dessous ? Et où s'arrête-t-elle ? */
  private get beside(): boolean {
    return this.pane.offsetWidth < window.innerWidth * 0.7;
  }
  private get edge(): number {
    return this.pane.offsetLeft + this.pane.offsetWidth;
  }

  show(config: CarConfig): void {
    this.open = true;
    this.config = this.before = config;
    this.mode = 'liste';
    this.where();
    document.body.classList.add('au-garage');
    this.a.look('accueil');
    this.render();
    this.soon();
  }

  hide(): void {
    this.flush();
    this.open = false;
    document.body.classList.remove('au-garage');
    this.test.stop();
    this.canvas.focus();
  }

  /** Échap : un pas en arrière. @returns faux s'il n'y a plus qu'à sortir. */
  back(): boolean {
    if (this.mode === 'familles' && this.family) {
      this.family = null;
      this.render();
      return true;
    }
    if (this.mode !== 'liste') {
      this.go('liste');
      return true;
    }
    return false;
  }

  // ================================================================ modifications

  /** Une pièce, une teinte ou un nom change. */
  private edit(p: Partial<CarConfig>, how: 'piece' | 'caisse' | 'teinte' | 'rien'): void {
    let base = this.config;
    // la voiture d'origine reste intacte : la première modification en fait une copie
    if (base.id === ORIGINAL.id) base = { ...base, id: newId(), name: how === 'rien' ? base.name : 'Coupé préparé' };
    const next = legal({ ...base, ...p });
    if (JSON.stringify(next) === JSON.stringify(this.config)) return;
    this.config = next;
    if (how === 'teinte') this.a.recolor(next);
    else if (how !== 'rien') this.a.show(next, how === 'caisse');
    this.saveAt = performance.now() + 350;
    if (how !== 'rien') this.photoAt = performance.now() + (how === 'teinte' ? 1200 : 2600);
    if (how === 'piece' || how === 'caisse') this.soon();
    this.render(true);
  }

  private soon(): void {
    this.test.stop();
    this.testAt = performance.now() + 1500;
  }

  private flush(): void {
    if (!this.saveAt) return;
    this.saveAt = 0;
    this.store.put(this.config);
    this.store.use(this.config.id);
    this.status();
  }

  private take(c: CarConfig): void {
    this.flush();
    this.config = this.before = c;
    this.store.use(c.id);
    this.a.show(c, true);
    this.soon();
    this.render(true);
  }

  private create(body: string): void {
    this.flush();
    if (this.store.data.cars.length >= MAX_CARS) return this.note(`Le garage est plein (${MAX_CARS} voitures). Supprimes-en une pour faire de la place.`);
    this.take(starter(body));
    this.saveAt = performance.now();
    this.photoAt = performance.now() + 2600;
    this.go('pieces', 'caisse');
  }

  private note(text: string): void {
    this.state.textContent = text;
  }

  private status(): void {
    this.state.textContent = isOriginal(this.config) ? 'Voiture d’origine' : this.saveAt ? 'Enregistrement…' : this.cloud.short;
  }

  // ================================================================ navigation

  private go(mode: 'liste' | 'familles' | 'pieces', cat = this.cat): void {
    this.mode = mode;
    this.cat = cat;
    this.where();
    this.a.look(mode === 'pieces' ? cat : 'accueil');
    this.render();
  }

  /** Écran affiché, pour la mise en page : les chiffres s'effacent quand on choisit une peinture ou un cuir. */
  private where(): void {
    this.root.dataset.mode = this.mode;
    this.root.dataset.cat = this.mode === 'pieces' ? this.cat : '';
  }

  private usable(id: CatId): boolean {
    const e = this.config.energy;
    if (id === 'moteur' || id === 'reservoir') return e !== 'electrique';
    if (id === 'electrique') return e === 'hybride' || e === 'electrique';
    return true;
  }

  private buildRail(): void {
    this.rail.append(button('g-tab', () => this.go('liste'), icon('retour', 22), el('span', '', 'Garage')));
    for (const c of CATS) {
      const b = button('g-tab', () => this.go('pieces', c.id), icon(c.id, 24), el('span', '', c.name));
      b.dataset.cat = c.id;
      this.rail.append(b);
    }
  }

  render(keep = false): void {
    const y = keep ? this.body.scrollTop : 0;
    for (const b of this.rail.querySelectorAll<HTMLButtonElement>('[data-cat]')) {
      b.hidden = !this.usable(b.dataset.cat as CatId);
      b.setAttribute('aria-pressed', String(this.mode === 'pieces' && b.dataset.cat === this.cat));
    }
    if (this.mode === 'pieces' && !this.usable(this.cat)) this.cat = 'energie';
    this.where();
    if (document.activeElement !== this.name) this.name.value = this.config.name;
    this.name.readOnly = this.config.id === ORIGINAL.id;
    this.body.replaceChildren(...(this.mode === 'liste' ? this.list() : this.mode === 'familles' ? this.families() : this.parts()));
    this.body.scrollTop = y;
    this.status();
    this.figures();
  }

  // ================================================================ mes voitures

  private thumb(body: string, photo = ''): HTMLElement {
    const t = el('span', 'g-thumb');
    if (photo) t.style.backgroundImage = `url(${photo})`;
    else {
      const i = body === 'origine' ? BODIES.length : BODIES.findIndex((b) => b.id === body);
      t.classList.add('sprite');
      t.style.backgroundImage = `url(${this.base}garage/caisses.webp)`;
      t.style.backgroundPosition = `${((i % 9) / 8) * 100}% ${(Math.floor(i / 9) / 8) * 100}%`;
    }
    return t;
  }

  private line(c: CarConfig): string {
    const e = c.energy === 'electrique' ? 'Électrique' : ENGINES.find((q) => q.id === c.engine)!;
    const f = figures(c);
    const d = c.energy === 'electrique' ? (c.motors.avant && c.motors.arriere ? 'quatre roues motrices' : c.motors.avant ? 'traction' : 'propulsion') : DRIVES.find((q) => q.id === c.drive)!.name.toLowerCase();
    return `${typeof e === 'string' ? e : `${/^[VW]/.test(e.family) ? e.family : e.family.replace(' cylindres', '-cyl.').replace(' en ligne', '')} ${e.name}${c.energy === 'hybride' ? ' hybride' : ''}`} · ${ch(f.power)} ch · ${d}`;
  }

  private list(): Node[] {
    const out: Node[] = [el('h2', '', 'Mes voitures')];
    out.push(
      button('g-create', () => {
        this.family = null;
        this.go('familles');
      }, icon('plus', 26), el('span', '', el('b', '', 'Créer mon véhicule'), `${BODIES.length} carrosseries, ${ENGINES.length} moteurs, toutes les pièces au choix`)),
    );
    const cars = [{ config: ORIGINAL, photo: '', at: 0 }, ...this.store.data.cars];
    const ul = el('div', 'g-cars');
    for (const { config: c, photo } of cars) {
      const on = c.id === this.config.id;
      const card = el('div', `g-car${on ? ' on' : ''}`);
      const b = button('g-pick', () => !on && this.take(c), this.thumb(c.body, photo), el('span', 'g-txt', el('b', '', c.name), el('small', '', this.line(c))));
      b.setAttribute('aria-pressed', String(on));
      card.append(b);
      if (on) {
        const row = el('div', 'g-row', button('g-btn go', () => this.go('pieces', 'caisse'), 'Modifier'), button('g-btn', () => this.copy(c), 'Dupliquer'));
        if (c.id !== ORIGINAL.id) {
          const del = button('g-btn', () => {
            if (del.dataset.sure) this.remove(c.id);
            else {
              del.dataset.sure = '1';
              del.textContent = 'Supprimer pour de bon ?';
              window.setTimeout(() => {
                delete del.dataset.sure;
                del.textContent = 'Supprimer';
              }, 3500);
            }
          }, 'Supprimer');
          row.append(del);
        }
        card.append(row);
      }
      ul.append(card);
    }
    out.push(ul, this.cloud.el);
    return out;
  }

  private copy(c: CarConfig): void {
    const n = legal({ ...c, motors: { ...c.motors }, id: newId(), name: `${c.name.slice(0, 22)} bis` });
    this.config = this.before = n;
    this.saveAt = performance.now();
    this.photoAt = performance.now() + 400;
    this.flush();
    this.render(true);
  }

  private remove(id: string): void {
    this.saveAt = this.photoAt = 0;
    this.store.remove(id);
    this.take(ORIGINAL);
  }

  // ================================================================ création : familles puis carrosseries

  private families(): Node[] {
    const g = el('div', 'g-grid');
    const f = FAMILIES.find((q) => q.id === this.family);
    if (!f) {
      const sample: Record<FamilyId, string> = { citadine: 'cit-ricochet', berline: 'ber-corvin', sport: 'spo-fauve', supercar: 'sup-frelon', suv: 'suv-alpage', '4x4': 'x-basalte', pickup: 'pic-labeur', limousine: 'lim-meridienne' };
      for (const q of FAMILIES)
        g.append(
          button('g-body-card', () => {
            this.family = q.id;
            this.render();
          }, this.thumb(sample[q.id]), el('b', '', q.name), el('small', '', q.text)),
        );
      return [el('h2', '', 'Créer mon véhicule'), el('p', 'g-lead', 'Quel type de voiture ? Chaque type a dix carrosseries.'), g];
    }
    for (const b of BODIES.filter((q) => q.family === f.id)) g.append(button('g-body-card', () => this.create(b.id), this.thumb(b.id), el('b', '', b.name), el('small', '', b.text)));
    const tabs = this.chips(FAMILIES.map((q) => [q.id, q.name] as const), f.id, (v) => {
      this.family = v;
      this.render();
    });
    return [el('h2', '', 'Créer mon véhicule'), el('p', 'g-lead', 'Choisis une carrosserie. Elle arrive avec un équipement qui lui va ; tu changes ensuite tout ce que tu veux.'), tabs, el('h3', '', f.name, el('small', '', f.text)), g];
  }

  // ================================================================ atelier

  private parts(): Node[] {
    const c = CATS.find((q) => q.id === this.cat)!;
    const out: Node[] = [el('h2', '', c.title), el('p', 'g-lead', c.text)];
    out.push(...this[this.cat === 'boite' ? 'gearing' : this.cat === 'electrique' ? 'motors' : this.cat === 'batterie' ? 'batteries' : this.cat === 'moteur' ? 'engine' : this.cat === 'roue' ? 'wheels' : this.cat === 'frein' ? 'brakes' : this.cat === 'chassis' ? 'chassis' : this.cat === 'reservoir' ? 'tank' : this.cat === 'style' ? 'style' : this.cat === 'interieur' ? 'cabin' : this.cat === 'essai' ? 'bench' : this.cat === 'peinture' ? 'paint' : this.cat === 'energie' ? 'energy' : 'shell']());
    if (this.config.id !== ORIGINAL.id && this.before.id === this.config.id && JSON.stringify(this.before) !== JSON.stringify(this.config)) {
      out.push(el('div', 'g-row end', button('g-btn', () => {
        const fresh = this.before.body !== this.config.body;
        this.config = this.before;
        this.a.show(this.config, fresh);
        this.saveAt = performance.now();
        this.photoAt = performance.now() + 2600;
        this.soon();
        this.render(true);
      }, 'Annuler les changements')));
    }
    return out;
  }

  private h3(text: string, small = ''): HTMLElement {
    return el('h3', '', text, small ? el('small', '', small) : null);
  }

  /** Liste de pièces : nom, texte, chiffre principal à droite. */
  private options<T extends { id: string; name: string; text?: string }>(list: readonly T[], on: string, pick: (id: string) => void, value: (p: T) => Child[] = () => [], why: (p: T) => string = () => ''): HTMLElement {
    const box = el('div', 'g-opts');
    for (const p of list) {
      const no = why(p);
      const v = value(p).filter(Boolean);
      const b = button('g-opt', () => pick(p.id), el('span', 'g-txt', el('b', '', p.name), el('small', '', no || p.text || '')), v.length ? el('span', 'g-val', ...v) : null);
      b.setAttribute('aria-pressed', String(p.id === on));
      b.disabled = !!no;
      box.append(b);
    }
    return box;
  }

  private chips<T extends string | number>(list: readonly (readonly [T, string])[], on: T, pick: (v: T) => void): HTMLElement {
    const box = el('div', 'g-chips');
    for (const [v, t] of list) {
      const b = button('g-chip', () => pick(v), t);
      b.setAttribute('aria-pressed', String(v === on));
      box.append(b);
    }
    return box;
  }

  /** Pastilles de couleur, et une palette libre. `live` : la voiture change de teinte pendant qu'on glisse dans la palette. */
  private swatches(list: readonly (readonly [string, string])[], key: 'paint' | 'second' | 'roof' | 'rimColor' | 'caliper' | 'leather' | 'accent', live = true): HTMLElement {
    const on = this.config[key];
    const pick = (hex: string): void => this.edit({ [key]: hex }, live ? 'teinte' : 'piece');
    const box = el('div', 'g-sw');
    for (const [hex, name] of list) {
      const b = button('g-dot', () => pick(hex));
      b.style.background = hex === 'chrome' ? 'linear-gradient(135deg,#fdfdfd,#6d747c 45%,#eef1f4 60%,#8a9199)' : hex || 'repeating-linear-gradient(45deg,#2b3037 0 5px,#4a5059 5px 10px)';
      b.title = name;
      b.setAttribute('aria-label', name);
      b.setAttribute('aria-pressed', String(hex === on));
      box.append(b);
    }
    const i = el('input', 'g-free');
    i.type = 'color';
    i.value = /^#[0-9a-f]{6}$/i.test(on) ? on : '#c8102e';
    i.title = 'Autre couleur';
    i.setAttribute('aria-label', 'Autre couleur');
    if (live) i.addEventListener('input', () => this.a.recolor(legal({ ...this.config, [key]: i.value })));
    i.addEventListener('change', () => pick(i.value));
    box.append(i);
    return box;
  }

  private slider(label: string, value: number, min: number, max: number, step: number, text: (v: number) => string, set: (v: number) => void, live?: (v: number) => void): HTMLElement {
    const i = el('input');
    Object.assign(i, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
    const o = el('output', '', text(value));
    i.addEventListener('input', () => {
      o.textContent = text(Number(i.value));
      live?.(Number(i.value));
    });
    i.addEventListener('change', () => set(Number(i.value)));
    return el('label', 'g-slide', el('span', '', label), i, o);
  }

  /** Petites jauges comparatives (0 à 1). */
  private bars(list: [string, number][]): HTMLElement {
    const box = el('span', 'g-bars');
    for (const [n, k] of list) {
      const i = el('i');
      i.style.width = `${Math.round(Math.max(0.04, Math.min(1, k)) * 100)}%`;
      box.append(el('span', '', n), el('span', 'bar', i));
    }
    return box;
  }

  private shell(): Node[] {
    const c = this.config;
    const fam = this.shellFamily ?? familyOf(c.body);
    const tabs = this.chips(FAMILIES.map((f) => [f.id, f.name] as const), fam, (v: FamilyId) => {
      this.shellFamily = v;
      this.render();
    });
    const g = el('div', 'g-grid');
    const card = (id: string, name: string, text: string): void => {
      const b = button('g-body-card', () => this.edit({ body: id, ...(id === 'origine' ? {} : { paint: c.paint || '#c8102e' }), rimSize: 0, name: c.name === (bodyOf(c.body)?.name ?? ORIGINAL.name) || c.name === 'Coupé préparé' ? name : c.name }, 'caisse'), this.thumb(id), el('b', '', name), el('small', '', text));
      b.setAttribute('aria-pressed', String(id === c.body));
      g.append(b);
    };
    if (fam === 'sport') card('origine', ORIGINAL.name, 'La voiture du début, avec son modèle 3D');
    for (const b of BODIES.filter((q) => q.family === fam)) card(b.id, b.name, b.text);
    return [tabs, g];
  }
  private shellFamily: FamilyId | null = null;

  private paint(): Node[] {
    const c = this.config;
    const stock = c.body === 'origine';
    const m = motifOf(c.motif);
    const out: Node[] = [
      this.h3('Teinte', PAINTS.find(([h]) => h === c.paint)?.[1] ?? (c.paint ? 'sur mesure' : 'd’origine')),
      this.swatches(stock ? [['', 'D’origine'], ...PAINTS] : PAINTS, 'paint'),
      this.h3('Motif', m.id ? m.name.toLowerCase() : 'aucun'),
      this.motifs(),
    ];
    if (m.second) out.push(this.h3('Couleur du motif', PAINTS.find(([h]) => h === c.second)?.[1] ?? 'sur mesure'), this.swatches(PAINTS, 'second'));
    if (m.size) out.push(this.slider(m.size, c.motifSize, 0.4, 2, 0.05, (v) => `${nf(v * 100)} %`, (v) => this.edit({ motifSize: v }, 'teinte'), (v) => this.a.recolor(legal({ ...this.config, motifSize: v }))));
    out.push(
      this.h3('Finition'),
      this.options(FINISHES, c.finish, (id) => this.edit({ finish: id as CarConfig['finish'] }, 'teinte')),
      ...(stock ? [] : [this.h3('Toit'), this.swatches([['', 'Comme la caisse'], ['#0c0d0f', 'Noir'], ['#f4f5f6', 'Blanc'], ['#c3c7cc', 'Argent'], ['#c8102e', 'Rouge'], ['#4b5056', 'Gris foncé']], 'roof')]),
      this.h3('Numéro de course', c.number ? '' : 'aucun'),
      this.numero(),
      this.h3('Vitres'),
      this.chips([[0, 'Claires'], [1, 'Teintées'], [2, 'Foncées'], [3, 'Presque noires']], c.tint, (tint) => this.edit({ tint }, 'piece')),
      this.h3('Plaque'),
      this.plate(),
    );
    return out;
  }

  /** Vignettes des motifs. Certains arrivent avec leur teinte de fond : du bois se peint sur du bois. */
  private motifs(): HTMLElement {
    const c = this.config;
    const box = el('div', 'g-motifs');
    MOTIFS.forEach((q, k) => {
      const i = el('i');
      i.style.backgroundImage = `url(${this.base}garage/motifs.webp)`;
      i.style.backgroundPosition = `${((k % 6) / 5) * 100}% ${(Math.floor(k / 6) / 4) * 100}%`;
      const b = button('g-motif', () => {
        const p: Partial<CarConfig> = { motif: q.id };
        if (q.second && (c.second === motifOf(c.motif).second || !c.motif)) p.second = q.second;
        if (q.first && c.paint !== q.first) {
          this.plain ??= c.paint;
          p.paint = q.first;
        } else if (!q.first && this.plain !== null) {
          p.paint = this.plain;
          this.plain = null;
        }
        this.edit(p, 'teinte');
      }, i, el('span', '', q.name));
      b.title = q.text;
      b.setAttribute('aria-pressed', String(q.id === c.motif));
      box.append(b);
    });
    return box;
  }
  /** Teinte d'avant, quand un motif a amené la sienne. */
  private plain: string | null = null;

  private numero(): HTMLElement {
    const i = el('input', 'g-plate g-num');
    i.value = this.config.number;
    i.maxLength = 3;
    i.inputMode = 'numeric';
    i.placeholder = '—';
    i.setAttribute('aria-label', 'Numéro de course');
    i.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') i.blur();
      e.stopPropagation();
    });
    i.addEventListener('change', () => this.edit({ number: i.value.replace(/[^0-9]/g, '') }, 'teinte'));
    return i;
  }

  private plate(): HTMLElement {
    const i = el('input', 'g-plate');
    i.value = this.config.plate;
    i.maxLength = 9;
    i.setAttribute('aria-label', 'Texte de la plaque');
    i.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') i.blur();
      e.stopPropagation();
    });
    i.addEventListener('change', () => this.edit({ plate: i.value }, 'piece'));
    return i;
  }

  private energy(): Node[] {
    const c = this.config;
    return [
      this.options(ENERGIES, c.energy, (id) => this.energize(id as Energy)),
      c.energy === 'hybride' ? el('p', 'g-tip', 'Exemple : un V6 devant et deux moteurs électriques derrière. Choisis le V6 dans « Moteur », la traction dans « Boîte », puis « Deux moteurs » sur le pont arrière dans « Électrique ».') : el('span'),
    ];
  }

  private energize(e: Energy): void {
    const c = this.config;
    const p: Partial<CarConfig> = { energy: e };
    const fuel = ENGINES.find((q) => q.id === c.engine)!.fuel;
    if (e === 'diesel' && fuel !== 'diesel') p.engine = 'd6-30t';
    if (e === 'essence' && fuel !== 'essence') p.engine = 'i6-30t';
    if (e === 'electrique') Object.assign(p, { motors: { avant: 'e-120', arriere: 'e-220' }, battery: 'p-77' });
    if (e === 'hybride' && !Object.keys(c.motors).length) Object.assign(p, { motors: isMid(c.body) ? { avant: 'e-2x130' } : { arriere: 'e-120' }, battery: 'h-14', drive: isMid(c.body) ? 'propulsion' : 'traction' });
    if (c.energy === 'electrique' && e !== 'electrique') p.gearbox = c.gearbox || 'auto8';
    this.edit(p, 'piece');
  }

  private engine(): Node[] {
    const c = this.config;
    const list = ENGINES.filter((e) => (c.energy === 'hybride' ? true : e.fuel === c.energy));
    const out: Node[] = [];
    for (const fam of [...new Set(list.map((e) => e.family))]) {
      out.push(this.h3(fam));
      out.push(
        this.options(list.filter((e) => e.family === fam).map((e) => ({ ...e, name: `${e.name}${e.fuel === 'diesel' && c.energy === 'hybride' ? ' (diesel)' : ''}` })), c.engine, (engine) => this.edit({ engine }, 'piece'), (e) => {
          const d = engineData(e.id);
          return [el('b', '', nf(ch(d.power))), ' ch', el('small', '', `${nf(d.torque)} N·m · ${nf(e.mass)} kg`)];
        }),
      );
    }
    return out;
  }

  private motors(): Node[] {
    const c = this.config;
    const spots = PLACES.filter((p) => c.energy === 'hybride' ? !(p.id === 'boite' && c.drive === 'aucune') && !(p.id === 'vilebrequin' && c.drive === 'aucune') : p.id === 'avant' || p.id === 'arriere');
    if (!spots.some((s) => s.id === this.place)) this.place = spots[0].id;
    const slots = el('div', 'g-slots');
    for (const s of spots) {
      const m = MOTORS.find((q) => q.id === c.motors[s.id]);
      const b = button('g-slot', () => {
        this.place = s.id;
        this.render();
      }, el('small', '', s.name), el('b', '', m ? m.name : 'Vide'));
      b.setAttribute('aria-pressed', String(s.id === this.place));
      slots.append(b);
    }
    const spot = PLACES.find((p) => p.id === this.place)!;
    const only = c.energy === 'electrique' && !c.motors[this.place === 'avant' ? 'arriere' : 'avant'];
    const none = { id: '', name: 'Aucun moteur ici', text: only ? 'Il en faut au moins un pour avancer' : spot.text, places: [], spec: null };
    const list = [none, ...MOTORS.filter((m) => m.places.includes(this.place))];
    const need = Object.values(c.motors).reduce((s, id) => s + (MOTORS.find((m) => m.id === id)?.spec.power ?? 0) * (MOTORS.find((m) => m.id === id)?.spec.count ?? 1), 0);
    const have = HV_BATTERIES.find((b) => b.id === c.battery)?.spec.power ?? 0;
    return [
      slots,
      need > have * 1.02 ? el('p', 'g-tip', `Ces moteurs peuvent demander ${nf(need / 1000)} kW, la batterie n’en donne que ${nf(have / 1000)}. Prends-en une plus puissante dans « Batteries » pour en profiter.`) : el('span'),
      this.h3(spot.name, spot.text),
      this.options(
        list as { id: string; name: string; text: string; spec: (typeof MOTORS)[number]['spec'] | null }[],
        c.motors[this.place] ?? '',
        (id) => {
          const m = { ...c.motors };
          if (id) m[this.place] = id;
          else delete m[this.place];
          this.edit({ motors: m }, 'piece');
        },
        (p) => (p.spec ? [el('b', '', nf((p.spec.power * p.spec.count) / 1000)), ' kW', el('small', '', `${nf(p.spec.torque * p.spec.count)} N·m · ${nf(p.spec.mass * p.spec.count)} kg`)] : []),
        (p) => (!p.id && only ? 'Il en faut au moins un pour avancer' : ''),
      ),
    ];
  }

  private batteries(): Node[] {
    const c = this.config;
    const out: Node[] = [];
    if (c.battery) {
      const ev = c.energy === 'electrique';
      const mild = Object.values(c.motors).every((m) => m === 'v-48');
      const list = HV_BATTERIES.filter((b) => (ev ? b.floor || b.id === 'h-25' : !b.floor));
      out.push(this.h3('Batterie de traction', ev ? 'sous le plancher, entre les roues' : 'derrière les sièges'));
      out.push(
        this.options(list, c.battery, (battery) => this.edit({ battery }, 'piece'), (b) => [el('b', '', nf(b.spec.kWh, b.spec.kWh < 10 ? 1 : 0)), ' kWh', el('small', '', `${nf(b.spec.power / 1000)} kW · ${nf(b.spec.mass)} kg`)], (b) => (!ev && mild !== (b.id === 'h-48') ? (mild ? 'Ton alterno-démarreur fonctionne en 48 V' : 'Réservée à l’alterno-démarreur 48 V seul') : '')),
      );
    }
    const big = c.energy !== 'electrique' && c.engine === 'd8-67t';
    out.push(this.h3('Batterie 12 volts', c.energy === 'electrique' ? 'éclairage, écrans, direction' : 'démarreur, allumage, éclairage'));
    out.push(this.options(AUX_BATTERIES, c.aux, (aux) => this.edit({ aux }, 'piece'), (b) => [el('b', '', nf(b.ah)), ' Ah', el('small', '', `${nf(b.mass, b.mass < 10 ? 1 : 0)} kg`)], (b) => (big && b.id === 'a-12' ? 'Trop petite pour lancer ce gros diesel' : '')));
    return out;
  }

  private gearing(): Node[] {
    const c = this.config;
    const out: Node[] = [];
    if (c.energy === 'electrique') {
      out.push(el('p', 'g-tip', 'Une électrique n’a pas de boîte : chaque pont a son réducteur à un seul rapport. Choisis les roues motrices en posant un moteur devant, derrière, ou les deux.'));
    } else {
      const mid = isMid(c.body);
      out.push(this.h3('Roues motrices'));
      out.push(this.options(DRIVES.filter((d) => d.id !== 'aucune' || c.energy === 'hybride'), c.drive, (d) => this.edit({ drive: d as Drive }, 'piece'), () => [], (d) => (d.id === 'traction' && mid ? 'Impossible avec un moteur central' : d.id === 'aucune' && !c.motors.avant && !c.motors.arriere ? 'Il faut un moteur électrique sur un pont' : '')));
      const nm = engineData(c.engine).torque;
      out.push(this.h3('Boîte de vitesses'));
      out.push(this.options(GEARBOXES, c.gearbox, (gearbox) => this.edit({ gearbox }, 'piece'), (g) => [el('b', '', g.kind === 'cvt' ? '∞' : nf(g.speeds)), ' rapports', el('small', '', `${nf(g.shift * 1000)} ms · ${nf(g.mass)} kg`)], (g) => (g.id === 'cvt' && nm > CVT_MAX ? `La courroie tient ${CVT_MAX} N·m, ce moteur en donne ${nf(nm)}` : c.drive === 'aucune' ? 'Sans boîte : le moteur ne fait que du courant' : '')));
    }
    out.push(this.h3('Différentiel'));
    out.push(this.options(DIFFS, c.diff, (diff) => this.edit({ diff }, 'piece')));
    return out;
  }

  private wheels(): Node[] {
    const c = this.config;
    const r = rimRange(c);
    const size = c.rimSize || r.base;
    const out: Node[] = [this.h3('Pneus')];
    out.push(
      this.options(TIRES, c.tires, (tires) => this.edit({ tires }, 'piece'), (t) => [
        this.bars([['Sec', (t.mu - 0.8) / 0.8], ['Pluie', (t.mu * t.compound.wet * (0.55 + 0.45 * Math.min(t.compound.grooves, 1.3)) - 0.55) / 0.95], ['Terre', (t.compound.loose - 0.7) / 0.8], ['Durée', 1.15 - t.compound.wear * 0.4]]),
      ]),
    );
    out.push(this.h3('Largeur'), this.chips([[-1, 'Étroits'], [0, 'D’origine'], [1, 'Larges'], [2, 'Très larges']], c.tireWidth, (tireWidth) => this.edit({ tireWidth }, 'piece')));
    const g = el('div', 'g-grid three');
    RIMS.forEach((p, i) => {
      const t = el('span', 'g-thumb rim');
      t.style.backgroundImage = `url(${this.base}garage/jantes.webp)`;
      t.style.backgroundPosition = `${((i % 7) / 6) * 100}% ${Math.floor(i / 7) * 100}%`;
      const b = button('g-body-card', () => this.edit({ rims: p.id }, 'piece'), t, el('b', '', p.name), el('small', '', `${nf(p.mass, 1)} kg`));
      b.title = p.text;
      b.setAttribute('aria-pressed', String(p.id === c.rims));
      g.append(b);
    });
    out.push(this.h3('Jantes', byId(RIMS, c.rims).text), g);
    if (r.max > r.min) out.push(this.slider('Diamètre', size, r.min, r.max, 1, (v) => `${v}″`, (v) => this.edit({ rimSize: v === r.base ? 0 : v }, 'piece')));
    out.push(this.h3('Couleur des jantes'), this.swatches([['', 'D’origine'], ...RIM_COLORS], 'rimColor'));
    return out;
  }

  private brakes(): Node[] {
    const c = this.config;
    const out: Node[] = [this.options(BRAKES, c.brakes, (brakes) => this.edit({ brakes }, 'piece'), (b) => [this.bars([['Force', (b.clamp - 0.7) / 0.45], ['Chaleur', (b.heat - 0.5) / 1], ['Légèreté', 1.35 - b.mass / 10.8]])])];
    out.push(this.h3('Étriers'), this.swatches(CALIPER_COLORS, 'caliper'));
    if (c.battery) out.push(this.h3('Récupération au lever de pied'), this.options(REGENS, c.regen, (regen) => this.edit({ regen }, 'piece')));
    return out;
  }

  private chassis(): Node[] {
    const c = this.config;
    return [
      this.h3('Suspension'),
      this.options(SUSPENSIONS, c.suspension, (suspension) => this.edit({ suspension }, 'piece'), (s) => [el('b', '', nf(s.hz, 1)), ' Hz', el('small', '', s.lift ? `${s.lift > 0 ? '+' : '−'}${nf(Math.abs(s.lift) * 1000)} mm` : 'hauteur d’origine')]),
      this.slider('Réglage de hauteur', c.height, -40, 80, 5, (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} mm`, (height) => this.edit({ height }, 'piece')),
      this.h3('Direction'),
      this.options(STEERINGS, c.steering, (steering) => this.edit({ steering }, 'piece'), (s) => [el('b', '', nf((s.lock * 180) / Math.PI)), '°', el('small', '', 'de braquage')]),
      this.h3('Aides à la conduite'),
      this.options(AIDS, c.aids, (aids) => this.edit({ aids }, 'piece')),
    ];
  }

  private tank(): Node[] {
    const c = this.config;
    const rho = ENGINES.find((e) => e.id === c.engine)!.fuel === 'diesel' ? 0.835 : 0.745;
    return [this.options(TANKS, c.tank, (tank) => this.edit({ tank }, 'piece'), (t) => [el('b', '', nf(t.litres)), ' L', el('small', '', `${nf(t.litres * rho)} kg plein`)])];
  }

  private style(): Node[] {
    const c = this.config;
    const aero: Node[] = [this.h3('Aileron'), this.options(AEROS, c.aero, (aero) => this.edit({ aero: aero as CarConfig['aero'] }, 'piece'), (a) => (a.lift ? [el('b', '', nf(0.6 * a.lift * 55.6 ** 2 / 9.81)), ' kg', el('small', '', 'd’appui à 200 km/h')] : []))];
    if (c.body === 'origine') return [el('p', 'g-tip', 'Les feux et la calandre du coupé d’origine font partie de son modèle 3D.'), ...aero];
    return [this.h3('Feux de jour'), this.chips(LEDS, c.led, (led) => this.edit({ led }, 'piece')), this.h3('Calandre'), this.chips(GRILLES, c.grille, (grille) => this.edit({ grille }, 'piece')), ...aero];
  }

  private cabin(): Node[] {
    return [this.h3('Cuir'), this.swatches(LEATHERS, 'leather', false), this.h3('Inserts'), this.swatches([['#8a4f2c', 'Noyer'], ['#c9ccd1', 'Aluminium'], ['#2b3037', 'Carbone mat'], ['#c01822', 'Rouge'], ['#b0813c', 'Laiton'], ['#1f5fbf', 'Bleu'], ['#e6ded0', 'Ivoire']], 'accent', false), el('p', 'g-tip', 'Glisse sur l’image pour regarder autour de toi.')];
  }

  private bench(): Node[] {
    return [el('p', 'g-lead', 'Un pilote démarre la voiture, accélère à fond sur quatre cents mètres, puis freine. C’est le même calcul que lorsque tu conduis : explosions dans les cylindres, boîte, pneus, freins. Le résultat s’affiche à droite.'), button('g-btn go', () => {
      this.trials.delete(this.key());
      this.testAt = performance.now();
      this.figures();
    }, 'Refaire l’essai')];
  }

  // ================================================================ chiffres

  private key(c = this.config): string {
    return mechanics(c);
  }

  private figures(): void {
    const c = this.config;
    const spec = buildSpec(c);
    const f = figures(c, spec);
    const same = this.key() === this.key(this.before);
    const g: Figures | null = same ? null : figures(this.before);
    const row = (name: string, text: string, now: number, was: number | undefined, unit: string, more: 1 | -1 | 0, digits = 0): void => {
      const d = was === undefined ? 0 : now - was;
      const show = Math.abs(d) >= 0.5 * 10 ** -digits;
      const s = el('small', !show || !more ? '' : d * more > 0 ? 'up' : 'down', show ? `${d > 0 ? '+' : '−'}${nf(Math.abs(d), digits)} ${unit}` : '');
      this.stats.append(el('dt', '', name), el('dd', '', s, text));
    };
    this.stats.replaceChildren();
    const P = ch(f.power);
    row('Puissance', `${nf(P)} ch`, P, g ? ch(g.power) : undefined, 'ch', 1);
    if (f.electric && f.thermal) this.stats.append(el('dt', 'sub', 'thermique · électrique'), el('dd', 'sub', `${nf(ch(f.thermal))} · ${nf(ch(f.electric))} ch`));
    if (f.torque) row('Couple du moteur', `${nf(f.torque)} N·m`, f.torque, g?.torque || undefined, 'N·m', 1);
    row('Poids', `${nf(f.mass)} kg`, f.mass, g?.mass, 'kg', -1);
    row('Par cheval', `${nf(f.mass / P, 1)} kg`, f.mass / P, g ? g.mass / ch(g.power) : undefined, 'kg', -1, 1);
    this.stats.append(el('dt', '', 'Avant / arrière'), el('dd', '', `${nf(f.front * 100)} / ${nf(100 - f.front * 100)} %`));
    row('Autonomie', `${nf(Math.round(f.range / 10) * 10)} km`, Math.round(f.range / 10) * 10, g ? Math.round(g.range / 10) * 10 : undefined, 'km', 1);
    row('Vitesse maximale', `${nf(topSpeed(spec, f.thermal, f.electric) * 3.6)} km/h`, topSpeed(spec, f.thermal, f.electric) * 3.6, g ? topSpeed(buildSpec(this.before), g.thermal, g.electric) * 3.6 : undefined, 'km/h', 1);
    this.curves.el.hidden = !f.thermal || !(this.mode === 'pieces' && (this.cat === 'moteur' || this.cat === 'essai'));
    if (!this.curves.el.hidden) this.curves.set(spec.engine);
    this.results();
  }

  private results(): void {
    const t = this.trials.get(this.key());
    const old = this.key() === this.key(this.before) ? undefined : this.trials.get(this.key(this.before));
    this.trial.replaceChildren(el('h3', '', 'Mesuré sur la piste'));
    if (!t) {
      const p = el('i');
      p.style.width = `${Math.round(this.test.progress * 100)}%`;
      this.trial.append(el('span', 'bar', p), el('small', '', 'Essai en cours…'));
      return;
    }
    if (!t.ready) {
      this.trial.append(el('small', 'down', 'Elle n’a pas démarré : la batterie 12 volts est trop petite pour ce moteur.'));
      return;
    }
    const dl = el('dl');
    const row = (n: string, x: number, unit: string, d: number, was?: number): void => {
      const k = was === undefined || !Number.isFinite(was) || !Number.isFinite(x) ? 0 : x - was;
      const on = Math.abs(k) >= 0.5 * 10 ** -d;
      dl.append(el('dt', '', n), el('dd', '', el('small', on ? (k < 0 ? 'up' : 'down') : '', on ? `${k > 0 ? '+' : '−'}${nf(Math.abs(k), d)}` : ''), Number.isFinite(x) ? `${nf(x, d)} ${unit}` : '—'));
    };
    row('0 à 100 km/h', t.t100, 's', 1, old?.t100);
    row('400 mètres', t.t400, 's', 1, old?.t400);
    row('Freinage 100 à 0', t.brake, 'm', 0, old?.brake);
    this.trial.append(dl);
  }

  /** À chaque image : sauvegarde, photo, essai sur piste, état du moteur. */
  update(rpm: number): void {
    if (!this.open) return;
    const now = performance.now();
    const busy = this.a.busy();
    if (this.saveAt && now > this.saveAt && !busy) this.flush();
    if (this.photoAt && now > this.photoAt && !busy && this.config.id !== ORIGINAL.id && this.mode !== 'familles') {
      this.photoAt = 0;
      const p = this.a.photo();
      if (p) this.store.put(this.config, p);
      else this.photoAt = now + 700; // carrosserie encore transparente : on attend qu'elle soit revenue
    }
    const on = this.a.running();
    const text = on ? `Couper · ${nf(Math.round(Math.abs(rpm) / 50) * 50)} tr/min` : this.config.energy === 'electrique' ? 'Mettre le contact' : 'Démarrer';
    if (this.start.textContent !== text) this.start.textContent = text;
    if (this.testAt && now > this.testAt && !busy) {
      this.testAt = 0;
      if (!this.trials.has(this.key())) this.test.start(buildSpec(this.config));
    }
    if (this.test.running && !busy) {
      if (this.test.tick(7)) {
        if (this.trials.size > 120) this.trials.clear();
        this.trials.set(this.key(), this.test.result!);
        this.results();
      } else {
        const bar = this.trial.querySelector<HTMLElement>('.bar i');
        if (bar) bar.style.width = `${Math.round(this.test.progress * 100)}%`;
      }
    }
  }
}
