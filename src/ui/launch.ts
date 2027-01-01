import './launch.css';
import type { Cloud } from '../save/cloud';
import type { Store } from '../save/store';
import { CloudBox } from './cloudBox';
import { EDITIONS, askedEdition, keepEdition, lastEdition, type Edition } from './edition';
import { room, settle, type Area } from './fit';
import { icon } from './icons';
import { DEVICES, LEVELS, advised, askedDevice, askedLean, deviceOf, keepDevice, lastDevice, leanEdition, likelyDevice, startLean, wasLean, type Device, type Level } from './lean';
import { padName } from '../input/wheel';

type Step = 'accueil' | 'pc' | 'mobile' | 'optimisee' | 'appareil';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
};
const button = (cls: string, act: () => void, ...kids: (Node | string)[]): HTMLButtonElement => {
  const b = el('button', cls, ...kids);
  b.type = 'button';
  b.addEventListener('click', act);
  return b;
};

/** Pictogramme dessiné ici, du même trait que les autres. */
const glyph = (lines: string): Element => {
  let e: Element = icon('volant').cloneNode(false) as Element;
  if (!(e instanceof SVGSVGElement)) {
    e = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({ class: 'ico', width: '28', height: '28', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) e.setAttribute(k, v);
  }
  e.setAttribute('viewBox', '0 0 24 24');
  e.innerHTML = lines;
  return e;
};
const BOLT = '<path d="M13 3 5 13.5h6L10 21l8.5-10.5h-6.2z"/>';
/** Une, deux ou trois barres pleines. */
const bars = (n: number): string => [0, 1, 2].map((i) => `<path d="M${6 + 6 * i} 19v-${5 + 4.5 * i}"${i < n ? ' stroke-width="3.2"' : ' opacity=".3"'}/>`).join('');

/**
 * Menu de lancement : compte Google, puis PC (General ou Experimental for developer), Mobile (téléphone ou tablette), ou la version optimisée, pour tous les
 * appareils : sa qualité d'abord, puis l'appareil. Rien de lourd n'est encore chargé : les boutons répondent tout de suite, et le jeu se fabrique ensuite pour la
 * version choisie.
 */
export class Launch {
  private readonly root = el('main');
  private readonly stage = el('div', 'l-stage');
  private readonly account = el('div', 'l-account');
  private readonly cloud: CloudBox;
  private step: Step = 'accueil';
  /** Version optimisée : qualité choisie à l'écran précédent ; `null`, celle de la dernière fois. */
  private level: Level | null = null;
  private readonly wheelLink = button('l-link', () => this.wheel(), 'J’ai un volant : le régler maintenant');
  private spy = 0;
  private details = false;
  private done: (e: Edition) => void = () => undefined;

  /** @param wheel ouvre le réglage du volant par-dessus le menu. @param seen nom d'un volant branché et pas encore réglé. */
  constructor(private readonly drive: Cloud, private readonly store: Store, private readonly wheel: () => void, private readonly seen: () => string = () => '') {
    this.root.id = 'launch';
    this.cloud = new CloudBox(drive);
    const title = el('header', 'l-title', el('h1', '', 'DriftLab'), el('p', '', 'Simulateur automobile'));
    this.root.append(el('div', 'l-back'), el('div', 'l-col', title, this.stage, this.account));
    drive.listeners.push(() => this.renderAccount());
    window.addEventListener('keydown', this.key);
  }

  private readonly key = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.step !== 'accueil' && !document.getElementById('wheel')) this.go(this.step === 'appareil' ? 'optimisee' : 'accueil');
  };

  /** Demande la version ; se résout quand le joueur a choisi. */
  ask(): Promise<Edition> {
    const lean = askedLean();
    const device = askedDevice();
    if (lean !== undefined && device === 'choisir') {
      // « Changer d'appareil », dans les réglages : on revient droit à ce choix, et la page suivante repart du menu
      this.level = lean;
      this.step = 'appareil';
      history.replaceState(null, '', location.pathname);
    } else {
      const direct = lean === undefined ? askedEdition() : leanEdition(device && device !== 'choisir' ? device : undefined);
      if (direct) {
        startLean(lean);
        return Promise.resolve(direct);
      }
    }
    document.body.append(this.root);
    window.addEventListener('resize', this.fit);
    this.render();
    this.renderAccount();
    // un volant n'apparaît qu'après un appui sur un de ses boutons : on guette
    this.spy = window.setInterval(() => {
      const name = this.seen();
      if (name) this.wheelLink.textContent = `Volant détecté (${padName(name)}) : le régler maintenant`;
    }, 700);
    return new Promise((ok) => {
      this.done = (e) => {
        window.clearInterval(this.spy);
        keepEdition(e);
        window.removeEventListener('keydown', this.key);
        window.removeEventListener('resize', this.fit);
        this.root.classList.add('gone');
        window.setTimeout(() => this.root.remove(), 450);
        ok(e);
      };
    });
  }

  private go(s: Step): void {
    this.step = s;
    this.render();
    this.stage.querySelector<HTMLButtonElement>(s === 'appareil' ? '.l-card' : 'button')?.focus({ preventScroll: true });
  }

  /** Petit écran : les versions se mettent côte à côte, puis perdent leur explication ; en dernier, l'ensemble est montré un peu plus petit. */
  private readonly fit = (): void => {
    const { root, stage } = this;
    if (!root.isConnected) return;
    const col = root.querySelector<HTMLElement>('.l-col')!;
    for (const k of ['scale', 'translate', 'transform-origin', 'width', 'max-width']) col.style.removeProperty(k);
    root.classList.remove('l-tight', 'l-bare');
    stage.style.setProperty('--n', String(stage.querySelectorAll('.l-card:not(.l-wide)').length));
    // ce qui se lit et se touche : la colonne elle-même peut être plus haute que l'écran sans que rien n'en sorte
    const content = (): Area => {
      const list = [...col.querySelectorAll('.l-title, .l-stage > *, .l-account > *')].map((q) => q.getBoundingClientRect()).filter((r) => r.height > 0);
      return { left: Math.min(...list.map((r) => r.left)), top: Math.min(...list.map((r) => r.top)), right: Math.max(...list.map((r) => r.right)), bottom: Math.max(...list.map((r) => r.bottom)) };
    };
    const over = (): boolean => {
      root.scrollTop = 0;
      const [r, a] = [content(), room(0)];
      return r.top < -1 || r.bottom > a.bottom + 1 || r.right > a.right + 1;
    };
    if (!over()) return;
    // côte à côte, elles ont besoin de toute la largeur
    Object.assign(col.style, { width: `${Math.min(880, room(16).right - col.getBoundingClientRect().left)}px`, maxWidth: 'none' });
    root.classList.add('l-tight');
    if (!over()) return;
    root.classList.add('l-bare');
    // le mode d'emploi de la connexion Google est long : on le fait défiler, plutôt que de tout rendre illisible
    if (this.details || !over()) return;
    col.style.transformOrigin = '0 50%';
    settle(col, [room(6)], 0.7, content);
  };

  /**
   * Téléphone et tablette passent en plein écran : le geste du joueur est nécessaire pour l'obtenir.
   * @param lean version optimisée : sa qualité, ou `null` pour reprendre la dernière.
   */
  private pick(e: Edition, lean?: Level | null): void {
    startLean(lean);
    if (e === 'telephone' || e === 'tablette') {
      const d = document.documentElement;
      void d
        .requestFullscreen?.({ navigationUI: 'hide' })
        .then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
        .catch(() => undefined);
    }
    this.done(e);
  }

  private card(sign: string | Element, title: string, text: string, act: () => void, tag = ''): HTMLButtonElement {
    return button('l-card', act, typeof sign === 'string' ? icon(sign) : sign, el('span', 'l-txt', el('b', '', title), el('small', '', text)), ...(tag ? [el('em', '', tag)] : []));
  }

  private render(): void {
    const s = this.stage;
    s.dataset.step = this.step;
    const back = button('l-link', () => this.go('accueil'), '← Retour');
    if (this.step === 'accueil') {
      const last = lastEdition();
      const light = wasLean();
      const coarse = window.matchMedia('(pointer: coarse)').matches;
      const car = this.store.current.name;
      const pc = this.card('ecran', 'PC', 'Clavier, manette ou volant', () => this.go('pc'));
      const mob = this.card('tactile', 'Version mobile', 'Boutons à l’écran, pour téléphone ou tablette', () => this.go('mobile'));
      const opt = this.card(glyph(BOLT), 'Version optimisée', 'Pour tous les appareils : le jeu entier et son garage, en bien plus léger', () => this.go('optimisee'));
      opt.classList.add('l-wide');
      s.replaceChildren(
        ...(last ? [button('l-resume', () => this.pick(last, light ? null : undefined), el('span', '', 'Reprendre'), el('small', '', `${light ? `Version optimisée, ${DEVICES.find((d) => d.id === deviceOf(last))!.name.toLowerCase()}` : EDITIONS[last].short} · ${car}`))] : []),
        el('h2', '', 'Sur quoi joues-tu ?'),
        ...(coarse ? [mob, pc] : [pc, mob]),
        opt,
      );
    } else if (this.step === 'pc') {
      s.replaceChildren(
        back,
        el('h2', '', 'Quelle version ?'),
        this.card('volant', 'GENERAL', 'Conduire, explorer la ville, créer ses voitures. La mécanique se regarde d’une seule touche.', () => this.pick('general'), 'Pour jouer'),
        this.card('labo', 'EXPERIMENTAL FOR DEVELOPER', 'Tout est ouvert : télémétrie (G), curseur de transparence, fuites, pannes, crash-tests, contrôle technique.', () => this.pick('labo'), 'Pour tester'),
        this.wheelLink,
      );
    } else if (this.step === 'optimisee') {
      const best = advised();
      s.replaceChildren(
        back,
        el('h2', '', 'Version optimisée : quelle qualité ?'),
        ...LEVELS.map(({ id, name, says }, i) =>
          this.card(
            glyph(bars(i + 1)),
            name,
            says,
            () => {
              this.level = id;
              this.go('appareil');
            },
            id === best ? 'Conseillé ici' : '',
          ),
        ),
      );
    } else if (this.step === 'appareil') {
      const last = lastDevice();
      const here = likelyDevice();
      const quality = LEVELS.find((l) => l.id === this.level)?.name;
      // le dernier choix, ou ce que l'appareil a l'air d'être, vient en premier : un seul geste suffit
      const list = [...DEVICES].sort((a, b) => Number(b.id === (last ?? here)) - Number(a.id === (last ?? here)));
      const signs: Record<Device, string> = { ordinateur: 'ecran', tactile: 'tactile' };
      s.replaceChildren(
        button('l-link', () => this.go('optimisee'), '← Changer la qualité'),
        el('h2', '', `Version optimisée${quality ? `, qualité ${quality}` : ''} : sur quel appareil ?`),
        ...list.map(({ id, name, says }) =>
          this.card(
            signs[id],
            name,
            id === 'ordinateur' && here === 'tactile' ? 'Il faut un clavier, une manette ou un volant : aucun bouton à l’écran' : says,
            () => {
              keepDevice(id);
              this.pick(leanEdition(id), this.level);
            },
            id === last ? 'Dernier choix' : !last && id === here ? 'Conseillé ici' : '',
          ),
        ),
      );
    } else {
      s.replaceChildren(
        back,
        el('h2', '', 'Quel appareil ?'),
        this.card('telephone', 'Téléphone', 'Peu de boutons, bien gros. À tenir à l’horizontale.', () => this.pick('telephone')),
        this.card('tablette', 'Tablette', 'Un grand volant et plus de commandes sous la main.', () => this.pick('tablette')),
      );
    }
    this.fit();
  }

  private renderAccount(): void {
    const { drive } = this;
    const a = this.account;
    const line = (text: string): HTMLElement => el('span', 'l-say', text);
    const more = button('l-link', () => {
      this.details = !this.details;
      this.renderAccount();
    }, this.details ? 'Fermer' : 'Comment l’activer');
    switch (drive.state) {
      case 'connecte':
        a.replaceChildren(line(drive.name ? `Connecté avec Google : ${drive.name}` : 'Connecté avec Google'), button('l-link', () => drive.disconnect(), 'Se déconnecter'));
        break;
      case 'connexion':
        a.replaceChildren(line('Connexion à Google en cours…'));
        break;
      case 'sans-id':
        a.replaceChildren(button('l-google', () => undefined, 'Se connecter avec Google'), line('Pas encore activé sur ce site : tes voitures restent sur cet appareil.'), more, ...(this.details ? [this.cloud.el] : []));
        (a.firstElementChild as HTMLButtonElement).disabled = true;
        this.cloud.el.querySelector('details')?.setAttribute('open', '');
        break;
      default:
        a.replaceChildren(button('l-google', () => void drive.connect(), drive.wanted ? 'Reprendre la connexion Google' : 'Se connecter avec Google'), line(drive.state === 'erreur' ? drive.message : 'Pour retrouver tes voitures et ton dernier endroit partout.'));
    }
    this.fit();
  }
}
