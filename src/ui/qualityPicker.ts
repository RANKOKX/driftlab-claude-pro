import type { Settings } from './settings';

type Quality = Settings['quality'];
export const QUALITIES: readonly [Quality, string][] = [['auto', 'Auto'], ['mini', 'Minimale'], ['basse', 'Basse'], ['moyenne', 'Moyenne'], ['haute', 'Haute'], ['ultra', 'Ultra']];

/** Qualité d'image au garage : le même réglage que dans le menu, dans la barre du haut, pour l'atelier et la voiture que l'on construit. */
export class QualityPicker {
  private readonly el = document.createElement('label');
  private readonly list = document.createElement('select');

  constructor(private readonly now: () => Quality, pick: (q: Quality) => void) {
    this.el.className = 'g-btn g-quality';
    for (const [value, text] of [...QUALITIES, ['perso', 'Personnalisée'] as const]) this.list.append(new Option(text, value));
    this.list.options[QUALITIES.length].disabled = true; // elle se règle ligne par ligne, dans le menu
    this.list.addEventListener('change', () => {
      pick(this.list.value as Quality);
      this.list.blur(); // les touches du garage retrouvent leur rôle
    });
    this.el.append('Qualité', this.list);
  }

  sync(): void {
    this.list.value = this.now();
  }

  /** Se place dans la barre du haut du garage, et y revient si le garage la redessine. */
  attach(garage: HTMLElement | null): void {
    if (!garage) return;
    const place = (): void => {
      const top = garage.querySelector('.g-top');
      if (!top || top.contains(this.el)) return;
      top.prepend(this.el);
      this.sync();
    };
    new MutationObserver(place).observe(garage, { childList: true, subtree: true });
    place();
  }
}
