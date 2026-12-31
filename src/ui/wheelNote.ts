import type { Force } from '../input/force';
import { isGamepad, padName, type Wheel } from '../input/wheel';
import type { WheelSetup } from './wheelSetup';

const LEFT = 'driftlab-volant-manette';
type Cause = 'nouveau' | 'moteur' | 'manette';

/**
 * Bandeau en jeu quand le volant a besoin de quelque chose : il vient d'apparaître et n'est pas réglé, le navigateur redemande l'accord pour son
 * moteur, ou il est en mode manette. Une seule fois par cause : « plus tard » veut dire plus tard.
 */
export class WheelNote {
  private readonly root = document.createElement('div');
  private readonly told = new Set<Cause>();
  private shown: Cause | null = null;
  private wait = 2;

  constructor(private readonly wheel: Wheel, private readonly force: Force, private readonly page: WheelSetup) {
    this.root.id = 'wheel-note';
    this.root.setAttribute('role', 'status');
  }

  private cause(): Cause | null {
    if (this.wheel.newcomer()) return 'nouveau';
    if (this.force.forgotten) return 'moteur';
    const d = this.wheel.profile.on ? this.wheel.device() : null;
    return d && isGamepad(d) && !localStorage.getItem(LEFT) ? 'manette' : null;
  }

  /** @param busy un menu ou le garage est ouvert : le bandeau attend. */
  update(dt: number, busy: boolean): void {
    if ((this.wait -= dt) > 0) return;
    this.wait = 1;
    let c: Cause | null = null;
    try {
      c = busy ? null : this.cause();
    } catch {
      // stockage refusé par le navigateur : pas de bandeau
    }
    if (c && this.told.has(c) && this.shown !== c) c = null;
    if (c === this.shown) return;
    this.shown = c;
    if (!c) return this.root.remove();
    this.told.add(c);
    const name = padName((this.wheel.newcomer() ?? this.wheel.device())?.id ?? '');
    const later = (): void => {
      if (c === 'manette') localStorage.setItem(LEFT, '1');
      this.hide();
    };
    const [text, yes, act, no] = {
      nouveau: [`Volant détecté : ${name}.`, 'Le régler', () => this.page.show(), 'Plus tard'],
      moteur: ['Retour de force coupé : le navigateur redemande ton accord.', 'L’activer', () => void this.force.authorize(), 'Plus tard'],
      manette: ['Ton volant est en mode manette : il se durcit tout seul, sans le jeu.', 'Passer en mode force', () => this.page.show('mode'), 'Laisser comme ça'],
    }[c] as [string, string, () => void, string];
    const button = (label: string, run: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', run);
      return b;
    };
    const say = document.createElement('span');
    say.textContent = text;
    this.root.replaceChildren(say, button(yes, () => (this.hide(), act())), button(no, later));
    document.body.append(this.root);
  }

  private hide(): void {
    this.shown = null;
    this.root.remove();
  }
}
