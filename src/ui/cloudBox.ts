import { validId, type GoogleDrive } from '../save/google';

const p = (text: string, cls = ''): HTMLParagraphElement => Object.assign(document.createElement('p'), { textContent: text, className: cls });
const btn = (text: string, cls: string, act: () => void): HTMLButtonElement => {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text, className: cls });
  b.addEventListener('click', act);
  return b;
};

/** Encart « Google Drive » : le même au garage et dans les réglages. */
export class CloudBox {
  readonly el = document.createElement('section');

  constructor(private readonly drive: GoogleDrive) {
    this.el.className = 'cloud';
    drive.listeners.push(() => this.render());
    this.render();
  }

  /** Où sont enregistrées les voitures, en quelques mots. */
  get short(): string {
    const { state } = this.drive;
    return state === 'connecte' ? 'Enregistré sur Google Drive' : state === 'erreur' && this.drive.wanted ? 'Drive : à reconnecter' : 'Enregistré sur cet appareil';
  }

  private render(): void {
    const { drive } = this;
    const e = this.el;
    e.replaceChildren(Object.assign(document.createElement('h3'), { textContent: 'Google Drive' }));
    const row = document.createElement('div');
    row.className = 'row';
    switch (drive.state) {
      case 'connecte':
        e.append(p(`${drive.name ? `Connecté, bonjour ${drive.name}.` : 'Connecté.'} Tes voitures, celle que tu conduis et ton dernier endroit sont enregistrés sur ton Drive.`));
        row.append(btn('Enregistrer maintenant', 'g-btn', () => void drive.sync()), btn('Se déconnecter', 'g-btn', () => drive.disconnect()));
        break;
      case 'connexion':
        e.append(p('Connexion en cours. Si une fenêtre Google s’est ouverte, choisis ton compte dedans.'));
        break;
      case 'deconnecte':
        e.append(p('Retrouve tes voitures, celle que tu conduis et ton dernier endroit sur n’importe quel appareil. Le jeu ne voit que son propre fichier, rien d’autre sur ton Drive.'));
        row.append(btn(drive.wanted ? 'Reprendre la connexion Google' : 'Se connecter avec Google', 'g-btn go', () => void drive.connect()));
        break;
      case 'erreur':
        e.append(p(drive.message, 'down'));
        row.append(btn('Réessayer', 'g-btn go', () => void drive.connect()));
        break;
      default: {
        e.append(p('Tes voitures sont enregistrées sur cet appareil. Pour les retrouver partout, le jeu a besoin de son identifiant Google : gratuit, à créer une seule fois.'));
        const d = document.createElement('details');
        d.append(Object.assign(document.createElement('summary'), { textContent: 'Créer l’identifiant, étape par étape' }));
        const ol = document.createElement('ol');
        for (const t of [
          'Ouvre console.cloud.google.com et crée un projet (ou prends-en un que tu as déjà).',
          'Dans « API et services », active « Google Drive API ».',
          'Écran de consentement : type « Externe », ton adresse, puis « Publier l’application ».',
          'Identifiants → Créer → ID client OAuth → « Application Web ».',
          `Origines JavaScript autorisées : ajoute ${location.origin}`,
          'Copie l’identifiant qui finit par .apps.googleusercontent.com et colle-le ici.',
        ]) ol.append(Object.assign(document.createElement('li'), { textContent: t }));
        const i = Object.assign(document.createElement('input'), { type: 'text', placeholder: '…apps.googleusercontent.com', spellcheck: false });
        i.setAttribute('aria-label', 'Identifiant client Google');
        i.addEventListener('keydown', (ev) => ev.stopPropagation());
        const err = p('', 'down');
        const ok = btn('Utiliser cet identifiant', 'g-btn go', () => {
          if (!drive.setId(i.value)) err.textContent = validId(i.value) ? '' : 'Ce n’est pas un identifiant client : il finit par .apps.googleusercontent.com';
        });
        const save = p('Pour que tous les joueurs en profitent, écris-le aussi dans public/google.json avant de publier.', 'g-tip');
        d.append(ol, i, ok, err, save);
        e.append(d);
      }
    }
    if (row.childElementCount) e.append(row);
  }
}
