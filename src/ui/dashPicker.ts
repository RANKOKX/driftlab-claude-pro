import { DASHES, FACES, dialsOf, isDigital, keepDials, type Dials } from '../garage/dash';

/**
 * Choix des compteurs : à aiguilles ou à écran, et ce que montre cet écran. Il se trouve au garage, onglet Intérieur, pour la voiture que l'on crée, et dans
 * les réglages pour celle que l'on conduit. La voiture change sous les yeux du joueur, sans être reconstruite.
 */
export class DashPicker {
  private readonly rows: { key: keyof Dials; el: HTMLElement }[] = [];
  private readonly box = document.createElement('section');
  private readonly hint = document.createElement('p');

  /** @param car voiture montrée en ce moment. @param apply affiche les compteurs choisis. */
  constructor(private readonly car: () => { id: string; electric: boolean }, private readonly apply: (d: Dials) => void) {
    const h = document.createElement('h3');
    h.append('Compteurs', Object.assign(document.createElement('small'), { textContent: 'aiguilles ou écran' }));
    this.hint.className = 'g-lead';
    this.box.append(h, this.chips('kind', 'g-chips', 'g-chip'), this.chips('face', 'g-chips', 'g-chip'), this.hint);
  }

  /** Une rangée de boutons, à la façon du garage ou des réglages. @param key `kind` : aiguilles ou écran ; `face` : affichage de l'écran. */
  chips(key: keyof Dials, box: string, button: string): HTMLElement {
    const g = document.createElement('div');
    g.className = box;
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', key === 'kind' ? 'Compteurs' : 'Affichage de l’écran');
    const list: readonly (readonly [string, string, string?])[] = key === 'kind' ? DASHES : FACES.map((f) => [f.id, f.name, f.says] as const);
    for (const [value, text, says] of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = button;
      b.textContent = text;
      b.dataset.value = value;
      if (says) b.title = says;
      b.addEventListener('click', () => this.pick({ [key]: value }));
      g.append(b);
    }
    this.rows.push({ key, el: g });
    this.sync();
    return g;
  }

  private pick(change: Partial<Dials>): void {
    this.apply(keepDials(this.car().id, change));
    this.sync();
  }

  /** La voiture a changé : les boutons montrent son choix. */
  sync(): void {
    const { id, electric } = this.car();
    const now = dialsOf(id);
    const digital = isDigital(now.kind, electric);
    for (const { key, el } of this.rows) {
      for (const b of el.querySelectorAll('button')) {
        b.setAttribute('aria-pressed', String(b.dataset.value === now[key]));
        if (key === 'face') b.disabled = !digital; // des aiguilles n'ont qu'une façon de se montrer
      }
      if (key === 'face') el.style.opacity = digital ? '' : '0.4';
    }
    const text = digital
      ? `${FACES.find((f) => f.id === now.face)!.says}.`
      : 'En automatique, une voiture à essence ou diesel garde ses aiguilles ; les hybrides et les électriques ont l’écran, avec plusieurs affichages.';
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
