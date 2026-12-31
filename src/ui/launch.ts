import './launch.css';
import type { Cloud } from '../save/cloud';
import type { Store } from '../save/store';
import { CloudBox } from './cloudBox';
import { EDITIONS, askedEdition, keepEdition, lastEdition, type Edition } from './edition';
import { icon } from './icons';
import { padName } from '../input/wheel';

type Step = 'accueil' | 'pc' | 'mobile';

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

/**
 * Menu de lancement : compte Google, puis PC (General ou Experimental for developer) ou Mobile (téléphone ou tablette). Rien de lourd n'est
 * encore chargé : les boutons répondent tout de suite, et le jeu se fabrique ensuite pour la version choisie.
 */
export class Launch {
  private readonly root = el('main');
  private readonly stage = el('div', 'l-stage');
  private readonly account = el('div', 'l-account');
  private readonly cloud: CloudBox;
  private step: Step = 'accueil';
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
    if (e.key === 'Escape' && this.step !== 'accueil' && !document.getElementById('wheel')) this.go('accueil');
  };

  /** Demande la version ; se résout quand le joueur a choisi. */
  ask(): Promise<Edition> {
    const direct = askedEdition();
    if (direct) return Promise.resolve(direct);
    document.body.append(this.root);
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
        this.root.classList.add('gone');
        window.setTimeout(() => this.root.remove(), 450);
        ok(e);
      };
    });
  }

  private go(s: Step): void {
    this.step = s;
    this.render();
    this.stage.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }

  /** Téléphone et tablette passent en plein écran : le geste du joueur est nécessaire pour l'obtenir. */
  private pick(e: Edition): void {
    if (e === 'telephone' || e === 'tablette') {
      const d = document.documentElement;
      void d
        .requestFullscreen?.({ navigationUI: 'hide' })
        .then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
        .catch(() => undefined);
    }
    this.done(e);
  }

  private card(name: string, title: string, text: string, act: () => void, tag = ''): HTMLButtonElement {
    return button('l-card', act, icon(name), el('span', 'l-txt', el('b', '', title), el('small', '', text)), ...(tag ? [el('em', '', tag)] : []));
  }

  private render(): void {
    const s = this.stage;
    s.dataset.step = this.step;
    const back = button('l-link', () => this.go('accueil'), '← Retour');
    if (this.step === 'accueil') {
      const last = lastEdition();
      const coarse = window.matchMedia('(pointer: coarse)').matches;
      const car = this.store.current.name;
      const pc = this.card('ecran', 'PC', 'Clavier, manette ou volant', () => this.go('pc'));
      const mob = this.card('tactile', 'Version mobile', 'Boutons à l’écran, pour téléphone ou tablette', () => this.go('mobile'));
      s.replaceChildren(
        ...(last ? [button('l-resume', () => this.pick(last), el('span', '', 'Reprendre'), el('small', '', `${EDITIONS[last].short} · ${car}`))] : []),
        el('h2', '', 'Sur quoi joues-tu ?'),
        ...(coarse ? [mob, pc] : [pc, mob]),
      );
    } else if (this.step === 'pc') {
      s.replaceChildren(
        back,
        el('h2', '', 'Quelle version ?'),
        this.card('volant', 'GENERAL', 'Conduire, explorer la ville, créer ses voitures. La mécanique se regarde d’une seule touche.', () => this.pick('general'), 'Pour jouer'),
        this.card('labo', 'EXPERIMENTAL FOR DEVELOPER', 'Tout est ouvert : télémétrie (G), curseur de transparence, fuites, pannes, crash-tests, contrôle technique.', () => this.pick('labo'), 'Pour tester'),
        this.wheelLink,
      );
    } else {
      s.replaceChildren(
        back,
        el('h2', '', 'Quel appareil ?'),
        this.card('telephone', 'Téléphone', 'Peu de boutons, bien gros. À tenir à l’horizontale.', () => this.pick('telephone')),
        this.card('tablette', 'Tablette', 'Un grand volant et plus de commandes sous la main.', () => this.pick('tablette')),
      );
    }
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
  }
}
