import type { Vehicle } from '../sim/vehicle';
import type { PanelActions } from './techPanel';

/** Commandes utiles en conduite, à la souris : éclairage, portières, essais de choc. */
export class DriveBar {
  private readonly el = document.createElement('nav');
  private readonly list: { el: HTMLButtonElement; on: () => boolean }[] = [];
  private acc = 1;
  private readonly sky: { el: HTMLButtonElement; name: () => string };

  constructor(v: Vehicle, a: PanelActions & { weather: () => void; weatherName: () => string }, canvas: HTMLCanvasElement) {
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
    const h = v.harness;
    mk('Phares', () => (v.electrical.headlights = !v.electrical.headlights), () => v.electrical.headlights);
    mk('◀ Clignotant', () => ([h.leftOn, h.rightOn] = [!h.leftOn, false]), () => h.leftOn && h.relay);
    mk('Clignotant ▶', () => ([h.rightOn, h.leftOn] = [!h.rightOn, false]), () => h.rightOn && h.relay);
    mk('Nuit', a.night, a.isNight);
    mk('Temps', a.weather, () => a.weatherName() !== 'clair');
    this.sky = { el: this.list[this.list.length - 1].el, name: a.weatherName };
    mk('Portières', () => {
      const [l, r] = [v.panel('porteG'), v.panel('porteD')];
      const open = l.isOpen || r.isOpen;
      for (const p of [l, r]) if (p.isOpen === open) p.toggle();
    }, () => v.panel('porteG').isOpen || v.panel('porteD').isOpen);
    mk('Capot', () => v.panel('capot').toggle(), () => v.panel('capot').isOpen);
    mk('Coffre', () => v.panel('coffre').toggle(), () => v.panel('coffre').isOpen);
    mk('Vitres', () => (v.windowTarget = v.windowTarget ? 0 : 1), () => v.windowTarget > 0);
    mk('Crash-test 56 km/h', () => a.crash('wall'));
    mk('Poteau 32 km/h', () => a.crash('pole'));
    mk('Réparer', a.repair);
    mk('Carte', a.map);
    mk('Contrôle technique', a.audit);
    document.body.append(this.el);
  }

  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 0.08) return;
    this.acc = 0;
    for (const b of this.list) b.el.setAttribute('aria-pressed', String(b.on()));
    const t = `Temps : ${this.sky.name()}`;
    if (this.sky.el.textContent !== t) this.sky.el.textContent = t;
  }
}
