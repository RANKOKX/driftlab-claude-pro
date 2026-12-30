import type { DriveInputs } from '../sim/vehicle';
import { clamp } from '../sim/math';

export interface UiEvents {
  reset: boolean;
  camera: boolean;
  bodyMode: boolean;
  toggleAssist: boolean;
  toggleSteerAssist: boolean;
  toggleDebug: boolean;
  toggleHelp: boolean;
  toggleHood: boolean;
  toggleAbs: boolean;
  /** Vue technique : bascule, système précédent/suivant, ralenti. */
  toggleTech: boolean;
  /** Menu de réglages (Échap). */
  menu: boolean;
  toggleNight: boolean;
  /** Carte de la ville. */
  map: boolean;
  techStep: number;
  cycleRate: boolean;
  /** Variation de la répartition de freinage avant (palonnier) : + vers l'avant, - vers l'arrière. */
  biasDelta: number;
}

/** Ce que dit la manette : axes continus et boutons qui viennent d'être enfoncés (disposition standard des navigateurs). */
interface Pad {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  clutch: boolean;
  horn: boolean;
  hit: (button: number) => boolean;
}

/** Clavier AZERTY et QWERTY (ZQSD / WASD + flèches) et manette. Les valeurs sont lissées comme une pédale réelle, pas binaires. */
export class Controls {
  private readonly down = new Set<string>();
  private pressed = new Set<string>();
  throttle = 0;
  brake = 0;
  steer = 0;
  clutch = 0;
  handbrake = 0;
  /** Suspend la conduite (ex. caméra libre en cours de déplacement). */
  suppress = false;
  /** Rapidité du volant au clavier (réglage). */
  steerSpeed = 1;
  private padWas: boolean[] = [];

  constructor(target: Window = window) {
    const block = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'tab', 'pageup', 'pagedown', 'backspace']);
    target.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      const at = e.target as HTMLElement | null;
      if (k !== 'escape' && (at?.closest?.('#settings') || at?.tagName === 'INPUT')) return; // le clavier appartient au menu ou au curseur
      if (block.has(k)) e.preventDefault();
      if (!e.repeat) this.pressed.add(k).add(e.code);
      this.down.add(k).add(e.code);
    });
    target.addEventListener('keyup', (e) => {
      this.down.delete(e.key.toLowerCase());
      this.down.delete(e.code);
      if (e.key === 'Shift') this.down.delete('shift');
    });
    target.addEventListener('blur', () => this.down.clear());
  }

  private any(...keys: string[]): boolean {
    return keys.some((k) => this.down.has(k));
  }

  private edge(...keys: string[]): boolean {
    return keys.some((k) => this.pressed.has(k));
  }

  private readPad(): Pad | null {
    const p = navigator.getGamepads?.().find((g) => g?.connected && g.mapping === 'standard');
    if (!p) return null;
    const now = p.buttons.map((b) => b.pressed);
    const was = this.padWas;
    this.padWas = now;
    const x = p.axes[0] ?? 0;
    const a = Math.max(0, Math.abs(x) - 0.08) / 0.92; // petite zone morte, puis réponse progressive
    return {
      throttle: p.buttons[7]?.value ?? 0,
      brake: p.buttons[6]?.value ?? 0,
      steer: -Math.sign(x) * Math.pow(a, 1.5),
      handbrake: !!now[0],
      clutch: !!now[1],
      horn: !!now[10],
      hit: (i) => !!now[i] && !was[i],
    };
  }

  /** @param speed vitesse (m/s) pour adoucir le braquage au clavier. */
  update(dt: number, speed: number): { drive: DriveInputs; ui: UiEvents } {
    const drive = !this.suppress;
    const fw = drive && this.any('w', 'z', 'arrowup');
    const bk = drive && this.any('s', 'arrowdown');
    const lf = drive && this.any('a', 'q', 'arrowleft');
    const rt = drive && this.any('d', 'arrowright');
    const slew = (cur: number, target: number, up: number, downRate: number): number => {
      const r = target > cur ? up : downRate;
      return clamp(cur + clamp(target - cur, -r * dt, r * dt), 0, 1);
    };
    const pad = this.readPad();
    this.throttle = slew(this.throttle, fw ? 1 : drive && pad ? pad.throttle : 0, pad && !fw ? 12 : 3.2, pad ? 14 : 7);
    this.brake = slew(this.brake, bk ? 1 : drive && pad ? pad.brake : 0, pad && !bk ? 12 : 5, pad ? 14 : 9);
    this.handbrake = slew(this.handbrake, drive && (this.any(' ') || pad?.handbrake) ? 1 : 0, 14, 10);
    this.clutch = slew(this.clutch, drive && (this.any('shift') || pad?.clutch) ? 1 : 0, 7, 2.4);
    const stick = drive && pad && !lf && !rt ? pad.steer : 0;
    const sTarget = (lf ? 1 : 0) - (rt ? 1 : 0) || stick;
    const rate = stick !== 0 ? 9 : sTarget === 0 || Math.sign(sTarget) !== Math.sign(this.steer) ? 5.5 : (2.7 * this.steerSpeed) / (1 + speed / 22);
    this.steer = clamp(this.steer + clamp(sTarget - this.steer, -rate * dt, rate * dt), -1, 1);

    let gearTarget: number | null = null;
    const digits: [string, number][] = [
      ['Digit1', 1],
      ['Digit2', 2],
      ['Digit3', 3],
      ['Digit4', 4],
      ['Digit5', 5],
      ['Digit6', 6],
      ['Numpad1', 1],
      ['Numpad2', 2],
      ['Numpad3', 3],
      ['Numpad4', 4],
      ['Numpad5', 5],
      ['Numpad6', 6],
    ];
    for (const [code, g] of digits) if (this.edge(code)) gearTarget = g;
    if (this.edge('n')) gearTarget = 0;
    if (this.edge('v')) gearTarget = -1;

    const out = {
      drive: {
        throttle: this.throttle,
        brake: this.brake,
        handbrake: this.handbrake,
        steer: this.steer,
        clutch: this.clutch,
        shiftUp: this.edge('e', 'pageup') || !!pad?.hit(5),
        shiftDown: this.edge('f', 'pagedown') || !!pad?.hit(4),
        gearTarget,
        toggleIgnition: this.edge('i') || !!pad?.hit(12),
        ignitionOnly: this.any('shift'),
        push: drive && this.edge('tab'),
        batteryDrain: drive && this.edge('u'),
        batteryCharge: drive && this.edge('y'),
        toggleHeadlights: drive && this.edge('j'),
        turnLeft: this.edge(',') || !!pad?.hit(14),
        turnRight: this.edge(';') || !!pad?.hit(15),
        hazard: this.edge(':', '.'),
        doors: this.edge('Minus'),
        horn: this.any('Slash') || !!pad?.horn,
        refuel: drive && this.any('p'),
        puncture: drive && this.edge('l'),
        ignite: drive && this.edge('o'),
        explode: drive && this.edge('backspace'),
      } as DriveInputs,
      ui: {
        reset: this.edge('r'),
        camera: this.edge('c') || !!pad?.hit(3),
        bodyMode: this.edge('x'),
        toggleAssist: this.edge('t'),
        toggleSteerAssist: this.edge('h'),
        toggleDebug: this.edge('g'),
        toggleHelp: this.edge('k'),
        toggleHood: this.edge('m'),
        toggleAbs: this.edge('b'),
        toggleTech: this.edge('enter') || !!pad?.hit(2),
        menu: this.edge('escape') || !!pad?.hit(9),
        toggleNight: this.edge('Digit0', 'Numpad0'),
        map: this.edge('Equal') || !!pad?.hit(8),
        techStep: (this.edge('Digit8', 'Numpad8') ? 1 : 0) - (this.edge('Digit7', 'Numpad7') ? 1 : 0),
        cycleRate: this.edge('Digit9', 'Numpad9'),
        biasDelta: (this.edge('BracketRight', 'NumpadAdd') ? 0.01 : 0) - (this.edge('BracketLeft', 'NumpadSubtract') ? 0.01 : 0),
      } as UiEvents,
    };
    this.pressed = new Set();
    return out;
  }

  /** Simule l'appui d'une touche (boutons de l'interface). */
  tap(key: string): void {
    this.pressed.add(key);
  }

  isDown(key: string): boolean {
    return this.down.has(key);
  }
}
