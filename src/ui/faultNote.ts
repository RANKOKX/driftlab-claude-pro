import './diagnostic.css';
import { faults, type Fault } from '../faults';

/**
 * Petit mot quand un morceau du jeu a échoué : lequel, et un bouton qui copie le message exact, à envoyer tel quel. Le reste du jeu continue pendant ce
 * temps ; le mot s'en va tout seul au bout d'une demi-minute et ne revient que pour une panne nouvelle.
 */
export class FaultNote {
  private readonly el = document.createElement('aside');
  private readonly text = document.createElement('p');
  private readonly copy = document.createElement('button');
  private timer = 0;

  /** @param facts ce qu'il faut joindre au message : voiture, qualité, navigateur. */
  constructor(private readonly facts: () => string) {
    this.el.id = 'faultnote';
    this.el.setAttribute('role', 'status');
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Fermer';
    close.addEventListener('click', () => this.el.classList.remove('on'));
    this.copy.type = 'button';
    this.copy.className = 'go';
    this.copy.addEventListener('click', () => this.send());
    const row = document.createElement('div');
    row.append(this.copy, close);
    this.el.append(this.text, row);
    document.body.append(this.el);
    faults.onNew = (f) => this.tell(f);
    // une étape qui a figé la page la dernière fois : le joueur l'apprend maintenant
    if (faults.list[0]) this.tell(faults.list[0]);
  }

  private tell(f: Fault): void {
    this.text.textContent = f.stack ? `Un morceau du jeu a échoué (${f.where}), le reste continue. Copie le message et envoie-le : il dit exactement quoi réparer.` : `La dernière fois, la page s’est arrêtée pendant « ${f.where} ». Cette étape se fera maintenant plus simplement. Copie le message et envoie-le.`;
    this.copy.textContent = 'Copier le message';
    this.el.classList.add('on');
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.el.classList.remove('on'), 30_000);
  }

  private send(): void {
    const done = (ok: boolean): void => void (this.copy.textContent = ok ? 'Copié' : 'Copie refusée par le navigateur');
    navigator.clipboard?.writeText(`DriftLab : pannes\n${this.facts()}\n\n${faults.report}`).then(() => done(true), () => done(false)) ?? done(false);
  }
}
