import RULES from '../../firestore.rules?raw';
import type { Cloud } from '../save/cloud';

const p = (text: string, cls = ''): HTMLParagraphElement => Object.assign(document.createElement('p'), { textContent: text, className: cls });
const btn = (text: string, cls: string, act: (b: HTMLButtonElement) => void): HTMLButtonElement => {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text, className: cls });
  b.addEventListener('click', () => act(b));
  return b;
};

/** Encart « Compte Google » : le même au menu de lancement, au garage et dans les réglages. */
export class CloudBox {
  readonly el = document.createElement('section');

  constructor(private readonly cloud: Cloud) {
    this.el.className = 'cloud';
    cloud.listeners.push(() => this.render());
    this.render();
  }

  /** Où sont enregistrées les voitures, en quelques mots. */
  get short(): string {
    const { state, kind, wanted } = this.cloud;
    return state === 'connecte' ? (kind === 'drive' ? 'Enregistré sur Google Drive' : 'Enregistré sur ton compte Google') : state === 'erreur' && wanted ? 'Google : à reconnecter' : 'Enregistré sur cet appareil';
  }

  private render(): void {
    const { cloud } = this;
    const e = this.el;
    const drive = cloud.kind === 'drive';
    e.replaceChildren(Object.assign(document.createElement('h3'), { textContent: drive ? 'Google Drive' : 'Compte Google' }));
    const row = document.createElement('div');
    row.className = 'row';
    switch (cloud.state) {
      case 'connecte':
        e.append(p(`${cloud.name ? `Connecté, bonjour ${cloud.name}.` : 'Connecté.'} Tes voitures, celle que tu conduis et ton dernier endroit ${drive ? 'sont enregistrés sur ton Drive.' : 'te suivent sur tous tes appareils.'}`));
        if (cloud.copyMessage) e.append(p(cloud.copyMessage, cloud.copying ? '' : 'down'));
        row.append(btn('Enregistrer maintenant', 'g-btn', () => void cloud.sync()));
        if (!drive && !cloud.copying) row.append(btn('Copier aussi sur mon Google Drive', 'g-btn', () => void cloud.copyToDrive()));
        row.append(btn('Se déconnecter', 'g-btn', () => cloud.disconnect()));
        break;
      case 'connexion':
        e.append(p('Connexion en cours. Si une fenêtre Google s’est ouverte, choisis ton compte dedans.'));
        break;
      case 'deconnecte':
        e.append(p(`Retrouve tes voitures, celle que tu conduis et ton dernier endroit sur n’importe quel appareil.${drive ? ' Le jeu ne voit que son propre fichier, rien d’autre sur ton Drive.' : ' Le jeu ne reçoit que ton nom et ton adresse, jamais ton mot de passe.'}`));
        row.append(btn(cloud.wanted ? 'Reprendre la connexion Google' : 'Se connecter avec Google', 'g-btn go', () => void cloud.connect()));
        break;
      case 'erreur':
        e.append(p(cloud.message, 'down'));
        row.append(btn('Réessayer', 'g-btn go', () => void cloud.connect()));
        if (cloud.wanted) row.append(btn('Se déconnecter', 'g-btn', () => cloud.disconnect()));
        break;
      default:
        e.append(p('Tes voitures sont enregistrées sur cet appareil. Pour les retrouver partout, relie le jeu à Firebase : gratuit, à faire une seule fois.'), this.guide());
    }
    if (row.childElementCount) e.append(row);
  }

  /** Marche à suivre pour relier le jeu à un projet Firebase, et case où coller sa configuration. */
  private guide(): HTMLElement {
    const d = document.createElement('details');
    d.append(Object.assign(document.createElement('summary'), { textContent: 'Relier le jeu à Firebase, étape par étape' }));
    const ol = document.createElement('ol');
    for (const t of [
      'Ouvre console.firebase.google.com et crée un projet pour le jeu.',
      'Authentication → Mode de connexion : active Google.',
      `Authentication → Paramètres → Domaines autorisés : ajoute ${location.hostname}`,
      'Firestore : crée la base (édition Standard, mode production), puis colle les règles du jeu dans l’onglet Règles et publie-les.',
      'Vue d’ensemble du projet → icône Web </> : enregistre l’application, puis copie le bloc firebaseConfig.',
      'Colle le bloc ici, en entier.',
    ]) ol.append(Object.assign(document.createElement('li'), { textContent: t }));
    const rules = btn('Copier les règles du jeu', 'g-btn', (b) => {
      const said = (t: string): void => void (b.textContent = t);
      navigator.clipboard?.writeText(RULES).then(() => said('Règles copiées'), () => said('Copie refusée : elles sont dans firestore.rules')) ?? said('Elles sont dans firestore.rules');
    });
    const area = Object.assign(document.createElement('textarea'), { rows: 5, spellcheck: false, placeholder: 'const firebaseConfig = {\n  apiKey: "…",\n  …\n};' });
    area.setAttribute('aria-label', 'Bloc firebaseConfig');
    area.addEventListener('keydown', (ev) => ev.stopPropagation());
    const err = p('', 'down');
    const ok = btn('Utiliser cette configuration', 'g-btn go', () => {
      if (!this.cloud.configure(area.value)) err.textContent = 'Il manque des lignes : copie tout le bloc, de apiKey à appId.';
    });
    d.append(ol, rules, area, err, ok, p('Ici, elle ne vaut que pour cet appareil. Pour tous les joueurs, colle le même bloc dans public/firebase-config.js et publie.', 'g-tip'));
    return d;
  }
}
