import type { Vehicle } from '../sim/vehicle';
import { PLAY } from './edition';
import type { PanelActions } from './techPanel';

/** Commandes utiles en conduite, à la souris : éclairage, portières, essais de choc. */
export class DriveBar {
  private readonly el = document.createElement('nav');
  private readonly list: { el: HTMLButtonElement; on: () => boolean }[] = [];
  private acc = 1;
  private readonly sky: { el: HTMLButtonElement; name: () => string };
  private readonly mode: { el: HTMLButtonElement; name: () => string };
  private readonly hybrid: { el: HTMLButtonElement; name: () => string | null };

  /** @param car la voiture du moment. */
  constructor(car: () => Vehicle, a: PanelActions & { weather: () => void; weatherName: () => string; camera: () => void; mode: () => void; modeName: () => string | null; drive: () => void; driveName: () => string; screen: () => void; screenOn: () => boolean }, canvas: HTMLCanvasElement) {
    this.el.id = 'drivebar';
    this.el.setAttribute('aria-label', 'Commandes de la voiture');
    const mk = (text: string, act: () => void, on: (() => boolean) | null = null): void => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      if (!on) b.className = 'go';
      b.addEventListener('click', () => {
        act();
        canvas.focus();
      });
      this.el.append(b);
      if (on) this.list.push({ el: b, on });
    };
    const { lab } = PLAY;
    mk('Garage', a.garage);
    if (!lab) {
      mk('Carte', a.map);
      mk('Caméra', a.camera);
    }
    mk('Écran', a.screen, a.screenOn);
    mk('Mode', a.drive, () => a.driveName() !== 'Confort');
    this.mode = { el: this.list[this.list.length - 1].el, name: a.driveName };
    mk('Phares', () => (car().electrical.headlights = !car().electrical.headlights), () => car().electrical.headlights);
    const turn = (left: boolean) => (): void => {
      const h = car().harness;
      [h.leftOn, h.rightOn] = left ? [!h.leftOn, false] : [false, !h.rightOn];
    };
    if (lab) {
      mk('◀ Clignotant', turn(true), () => car().harness.leftOn && car().harness.relay);
      mk('Clignotant ▶', turn(false), () => car().harness.rightOn && car().harness.relay);
    }
    mk('Nuit', a.night, a.isNight);
    mk('Temps', a.weather, () => a.weatherName() !== 'clair');
    this.sky = { el: this.list[this.list.length - 1].el, name: a.weatherName };
    mk('Hybride', a.mode, () => a.modeName() !== 'auto');
    this.hybrid = { el: this.list[this.list.length - 1].el, name: a.modeName };
    const doors = (): Vehicle['panels'] => car().panels.filter((p) => p.spec.id.startsWith('porte'));
    mk('Portières', () => {
      const open = doors().some((p) => p.isOpen);
      for (const p of doors()) if (p.isOpen === open) p.toggle();
    }, () => doors().some((p) => p.isOpen));
    const panel = (id: 'capot' | 'coffre'): Vehicle['panels'][number] | undefined => car().panels.find((p) => p.spec.id === id);
    for (const [text, id] of [['Capot', 'capot'], ['Coffre', 'coffre']] as const) if (lab || id === 'capot') mk(text, () => panel(id)?.toggle(), () => !!panel(id)?.isOpen);
    if (lab) mk('Vitres', () => (car().windowTarget = car().windowTarget ? 0 : 1), () => car().windowTarget > 0);
    if (lab) {
      mk('Crash-test 56 km/h', () => a.crash('wall'));
      mk('Poteau 32 km/h', () => a.crash('pole'));
    }
    mk('Réparer', a.repair);
    if (lab) {
      mk('Carte', a.map);
      mk('Contrôle technique', a.audit);
    }
    document.body.append(this.el);
  }

  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.08) return;
    this.acc = 0;
    for (const b of this.list) b.el.setAttribute('aria-pressed', String(b.on()));
    const t = `Temps : ${this.sky.name()}`;
    if (this.sky.el.textContent !== t) this.sky.el.textContent = t;
    const d = `Mode : ${this.mode.name()}`;
    if (this.mode.el.textContent !== d) this.mode.el.textContent = d;
    const m = this.hybrid.name();
    this.hybrid.el.style.display = m ? '' : 'none';
    if (m && this.hybrid.el.textContent !== `Hybride : ${m}`) this.hybrid.el.textContent = `Hybride : ${m}`;
  }
}
