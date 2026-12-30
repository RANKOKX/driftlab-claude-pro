/** Curseur « voir à travers » : la même coupe pour la conduite et la vue technique, de la voiture fermée à la mécanique nue. */
export class SeeBar {
  private readonly el = document.createElement('div');
  private readonly input = document.createElement('input');
  private readonly out = document.createElement('output');

  constructor(onChange: (v: number) => void, canvas: HTMLCanvasElement) {
    this.el.id = 'seebar';
    const label = document.createElement('label');
    label.htmlFor = 'see';
    label.textContent = 'Voir à travers';
    Object.assign(this.input, { id: 'see', type: 'range', min: '0', max: '100', step: '1', value: '0' });
    this.input.addEventListener('input', () => onChange(Number(this.input.value) / 100));
    // le clavier reste à la conduite une fois le curseur lâché
    this.input.addEventListener('change', () => canvas.focus());
    this.input.addEventListener('pointerup', () => canvas.focus());
    this.el.append(label, this.input, this.out);
    document.body.append(this.el);
  }

  /** Suit la coupe affichée (elle glisse quand on change de vue), sauf pendant qu'on tient le curseur. */
  update(value: number): void {
    const v = Math.round(value * 100);
    if (document.activeElement !== this.input && this.input.value !== String(v)) this.input.value = String(v);
    const text = v === 0 ? 'fermée' : v === 100 ? 'tout' : `${v} %`;
    if (this.out.textContent !== text) this.out.textContent = text;
  }
}
