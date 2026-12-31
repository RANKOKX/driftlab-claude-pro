import { DASHES, dashOf, isDigital, keepDash, type Dash } from '../garage/dash';

/**
 * Choix des compteurs : à aiguilles ou à écran. Il se trouve au garage, onglet Intérieur, pour la voiture que l'on crée, et dans les réglages pour celle que
 * l'on conduit. La voiture change sous les yeux du joueur, sans être reconstruite.
 */
export class DashPicker {
  private readonly rows: HTMLElement[] = [];
  private readonly box = document.createElement('section');
  private readonly hint = document.createElement('p');

  /** @param car voiture montrée en ce moment. @param apply affiche les compteurs choisis. */
  constructor(private readonly car: () => { id: string; electric: boolean }, private readonly apply: (digital: boolean) => void) {
    const h = document.createElement('h3');
    h.append('Compteurs', Object.assign(document.createElement('small'), { textContent: 'aiguilles ou écran' }));
    this.hint.className = 'g-lead';
    this.box.append(h, this.chips('g-chips', 'g-chip'), this.hint);
  }

  /** Une rangée de boutons, à la façon du garage ou des réglages. */
  chips(box: string, button: string): HTMLElement {
    const g = document.createElement('div');
    g.className = box;
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', 'Compteurs');
    for (const [d, text] of DASHES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = button;
      b.textContent = text;
      b.dataset.dash = d;
      b.addEventListener('click', () => this.pick(d));
      g.append(b);
    }
    this.rows.push(g);
    this.sync();
    return g;
  }

  private pick(d: Dash): void {
    const { id, electric } = this.car();
    keepDash(id, d);
    this.apply(isDigital(d, electric));
    this.sync();
  }

  /** La voiture a changé : les boutons montrent son choix. */
  sync(): void {
    const { id, electric } = this.car();
    const now = dashOf(id);
    for (const g of this.rows) for (const b of g.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.dash === now));
    const text = electric
      ? 'L’écran numérique montre la puissance, l’énergie récupérée, la batterie et l’autonomie. En automatique, cette voiture l’a déjà.'
      : 'En automatique, une voiture à essence ou diesel garde ses aiguilles ; les hybrides et les électriques ont l’écran.';
    if (this.hint.textContent !== text) this.hint.textContent = text;
  }

  /** Se place dans l'onglet Intérieur du garage, et y revient chaque fois que le garage le redessine. */
  attach(garage: HTMLElement | null): void {
    if (!garage) return;
    const place = (): void => {
      const body = garage.dataset.cat === 'interieur' ? garage.querySelector('.g-body') : null;
      if (!body || body.contains(this.box)) return;
      const first = body.querySelector('h3');
      // premier choix de l'onglet : c'est ce que l'on regarde le plus en conduisant
      if (first?.parentElement === body) body.insertBefore(this.box, first);
      else body.append(this.box);
      this.sync();
    };
    new MutationObserver(place).observe(garage, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-cat'] });
    place();
  }
}
