import type { Filling } from '../city/stations';
import { icon } from './icons';

const fr = (x: number, n = 0): string => x.toFixed(n).replace('.', ',');

/** Bandeau affiché pendant le plein ou la recharge : quantité, temps restant, et comment repartir. */
export class FillCard {
  private readonly el = document.createElement('div');
  private readonly title = document.createElement('b');
  private readonly text = document.createElement('span');
  private readonly bar = document.createElement('u');
  private readonly mark = document.createElement('i');
  private kind = '';

  constructor() {
    this.el.id = 'plein';
    this.el.setAttribute('role', 'status');
    const rail = document.createElement('div');
    rail.className = 'rail';
    rail.append(this.bar);
    const tip = Object.assign(document.createElement('small'), { textContent: 'Accélère pour repartir tout de suite' });
    const body = document.createElement('div');
    body.append(this.title, this.text, rail, tip);
    this.el.append(this.mark, body);
    document.body.append(this.el);
  }

  update(f: Filling | null, shown: boolean): void {
    this.el.classList.toggle('on', !!f && shown);
    if (!f) return;
    const gas = f.kind === 'carburant';
    if (this.kind !== f.kind) {
      this.kind = f.kind;
      this.el.classList.toggle('elec', !gas);
      this.mark.replaceChildren(icon(gas ? 'reservoir' : 'electrique', 30));
    }
    const set = (e: HTMLElement, s: string): void => void (e.textContent !== s && (e.textContent = s));
    if (f.phase === 'arrivee') {
      set(this.title, gas ? 'Le pompiste arrive' : 'On vient te brancher');
      set(this.text, 'Reste à l’arrêt, il s’occupe de tout.');
    } else if (f.phase === 'fini') {
      set(this.title, gas ? 'Plein fait' : 'Batterie pleine');
      set(this.text, `${gas ? `${fr(f.added, 1)} L` : `${fr(f.added, 1)} kWh`} · 0,00 € · bonne route`);
    } else {
      set(this.title, gas ? `${fr(f.level * f.size, 1)} L sur ${fr(f.size)} L` : `${fr(100 * f.level)} %`);
      set(this.text, gas ? `Plein en cours · encore ${fr(Math.ceil(f.left))} s` : `Hypercharge à ${fr(f.rate)} kW · encore ${fr(Math.ceil(f.left))} s`);
    }
    this.bar.style.width = `${(100 * (f.phase === 'arrivee' ? 0 : f.level)).toFixed(1)}%`;
  }
}
