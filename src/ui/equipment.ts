import './equipment.css';
import * as THREE from 'three';
import type { Option } from '../garage/extras';
import { clamp } from '../sim/math';
import type { DriveInputs, Vehicle } from '../sim/vehicle';

type Hold = 'regulateur' | 'limiteur';
/** Sous cette vitesse (m/s), un régulateur ne se met pas en marche. */
const SLOWEST = 30 / 3.6;
const LIGHTS = 8;
/** Distance (m) que le radar surveille derrière la voiture. */
const REACH = 3;

/** Ce que les équipements lisent du reste du jeu. */
export interface Around {
  has: (o: Option) => boolean;
  /** Distance libre (m) depuis un point, dans une direction, `max` au plus. */
  clear: (from: THREE.Vector3, dir: THREE.Vector3, max: number) => number;
  say: (text: string, ms: number) => void;
  /** Volume des bips, de 0 à 1. */
  volume: () => number;
  /** Ce que fait le pilote automatique, en une ligne ; vide quand il ne conduit pas. */
  piloting: () => string;
  /** Lui reprendre la voiture. */
  takeOver: () => void;
}

const button = (text: string, label: string, act: () => void): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', () => {
    act();
    b.blur(); // les touches de conduite gardent leur rôle
  });
  return b;
};

/**
 * Options qui aident à conduire : régulateur et limiteur de vitesse, radar de recul, conduite à une pédale, témoins de passage. Elles agissent sur les
 * commandes, comme le ferait le conducteur, et s'affichent sur l'image sans rien ajouter à dessiner pour la carte graphique.
 */
export class Equipment {
  /** Vitesse tenue (m/s), et par quoi ; `null` : rien. */
  held: { by: Hold; speed: number } | null = null;
  private readonly root = document.createElement('div');
  private readonly cruise = document.createElement('div');
  private readonly main: HTMLButtonElement;
  private readonly cap: HTMLButtonElement;
  private readonly less: HTMLButtonElement;
  private readonly plus: HTMLButtonElement;
  /** Bandeau du pilote automatique. */
  private readonly pilot = document.createElement('div');
  private readonly says = document.createElement('span');
  private readonly radar = document.createElement('div');
  private readonly gap = document.createElement('span');
  private readonly bar = document.createElement('i');
  private readonly shift = document.createElement('div');
  private readonly lights: HTMLElement[] = [];
  /** Accélérateur de fond, appris en tenant la vitesse. */
  private base = 0;
  private v: Vehicle | null = null;
  private wait = 0;
  private beep = 0;
  private free = REACH;
  private audio: AudioContext | null = null;
  private placed = '';
  /** Secondes depuis l'apparition : les boutons du jeu se posent parfois un peu après. */
  private since = 0;
  private readonly from = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly side = new THREE.Vector3();

  constructor(private readonly o: Around) {
    this.root.id = 'equip';
    this.cruise.className = 'eq-cruise';
    this.main = button('Régulateur', 'Régulateur de vitesse (touche <, une fois)', () => this.toggle('regulateur'));
    this.cap = button('Limiteur', 'Limiteur de vitesse (touche <, une fois de plus)', () => this.toggle('limiteur'));
    this.less = button('−', '10 km/h de moins', () => this.nudge(-10));
    this.plus = button('+', '10 km/h de plus', () => this.nudge(10));
    this.cruise.append(this.less, this.main, this.cap, this.plus);
    this.radar.className = 'eq-radar';
    this.radar.append(this.gap, this.bar);
    this.shift.className = 'eq-shift';
    for (let i = 0; i < LIGHTS; i++) this.shift.append((this.lights[i] = document.createElement('i')));
    this.pilot.className = 'eq-cruise eq-pilot';
    this.pilot.append(this.says, button('Arrêter', 'Arrêter le pilote automatique', () => this.o.takeOver()));
    this.root.append(this.shift, this.pilot, this.cruise, this.radar);
    document.body.append(this.root);
    window.addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.key !== '<' && e.key !== '>') || !this.root.classList.contains('on') || !this.o.has('regulateur')) return;
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return;
      e.preventDefault();
      // une seule touche, loin des autres : régulateur, puis limiteur, puis rien
      this.toggle(!this.held && (this.v?.speed ?? 0) >= SLOWEST ? 'regulateur' : 'limiteur');
    });
    window.addEventListener('resize', () => (this.placed = ''));
  }

  /** Autre voiture, ou autre équipement. */
  mount(v: Vehicle): void {
    this.v = v;
    this.held = null;
    this.placed = '';
  }

  toggle(by: Hold): void {
    const { v } = this;
    if (!v) return;
    if (this.held?.by === by) return this.stop(by === 'regulateur' ? 'Régulateur coupé' : 'Limiteur coupé');
    if (by === 'regulateur' && v.speed < SLOWEST) return this.o.say('Régulateur : à partir de 30 km/h.', 2200);
    this.held = { by, speed: Math.max(SLOWEST, Math.round(v.speed * 3.6) / 3.6) };
    this.base = clamp(v.throttleEff, 0.05, 0.6);
    this.o.say(`${by === 'regulateur' ? 'Régulateur' : 'Limiteur'} : ${this.goal} km/h`, 1600);
  }
  private stop(text: string): void {
    this.held = null;
    this.o.say(text, 1400);
  }
  private nudge(kmh: number): void {
    if (!this.held) return;
    // de dizaine en dizaine
    const next = kmh > 0 ? Math.floor(this.goal / 10 + 1) * 10 : Math.ceil(this.goal / 10 - 1) * 10;
    this.held.speed = clamp(next, 30, 400) / 3.6;
  }
  private get goal(): number {
    return Math.round((this.held?.speed ?? 0) * 3.6);
  }

  /** Commandes du conducteur, revues par ce que la voiture sait faire seule. Il garde toujours la main : freiner coupe le régulateur, accélérer le dépasse. */
  drive(i: DriveInputs, dt: number): DriveInputs {
    const { v, held } = this;
    if (!v || !(dt > 0)) return i;
    if (held) {
      const gap = held.speed - v.speed;
      if (held.by === 'regulateur') {
        if (i.brake > 0.1 || i.handbrake > 0.1 || v.speed < 0.55 * held.speed || v.gearbox.targetGear < 1) {
          this.stop('Régulateur coupé');
          return i;
        }
        this.base = clamp(this.base + 0.06 * gap * dt, 0, 1);
        const gas = clamp(this.base + 0.25 * gap, 0, 1);
        // en descente, il retient la voiture sans freiner fort
        return { ...i, throttle: Math.max(i.throttle, gas), brake: gap < -2 && i.throttle < 0.05 ? clamp(-0.06 * (gap + 2), 0, 0.25) : i.brake };
      }
      const most = clamp(this.base + 0.35 * gap, 0, 1);
      if (i.throttle > most) this.base = clamp(this.base + 0.08 * gap * dt, 0, 1);
      return { ...i, throttle: Math.min(i.throttle, most) };
    }
    if (this.o.has('une-pedale') && i.throttle < 0.04 && i.brake < 0.22 && v.speed > 0.6) return { ...i, brake: 0.22 * clamp(v.speed / 3, 0.35, 1) };
    return i;
  }

  /** @param on on conduit : ni menu, ni garage, ni vue mécanique. @param fresh c'est le tour des affichages. */
  update(dt: number, on: boolean, fresh: boolean): void {
    const { v } = this;
    const line = this.o.piloting();
    const any = !!line || this.o.has('regulateur') || this.o.has('radar') || this.o.has('temoins');
    if (this.root.classList.contains('on') !== (on && any)) {
      this.root.classList.toggle('on', on && any);
      this.placed = '';
      this.since = 0;
    }
    if (!v || !on || !any) return;
    const was = this.since;
    this.since += dt;
    for (const t of [0.5, 2.5]) if (was < t && this.since >= t) this.placed = '';
    const back = this.o.has('radar') && v.gearbox.targetGear < 0 && v.speed > -5;
    if (back) this.look(dt, v);
    if (!fresh) return;
    this.cruise.hidden = !this.o.has('regulateur') || !!line;
    this.pilot.hidden = !line;
    if (line && this.says.textContent !== line) this.says.textContent = line;
    this.shift.hidden = !this.o.has('temoins');
    this.radar.hidden = !back || this.free >= REACH;
    // le bandeau ne se replace pas à chaque mètre parcouru : seulement quand sa largeur change vraiment
    const key = `${this.cruise.hidden}${this.shift.hidden}${!!this.held}${line && Math.ceil(line.length / 12)}`;
    if (!this.cruise.hidden) {
      const by = this.held?.by;
      const say = (b: HTMLButtonElement, text: string, lit: boolean): void => {
        if (b.textContent !== text) b.textContent = text;
        b.setAttribute('aria-pressed', String(lit));
      };
      say(this.main, by === 'regulateur' ? `${this.goal} km/h` : 'Régulateur', by === 'regulateur');
      say(this.cap, by === 'limiteur' ? `max ${this.goal}` : 'Limiteur', by === 'limiteur');
      this.less.hidden = this.plus.hidden = !by;
    }
    if (!this.shift.hidden) {
      const at = v.engine.running ? v.rpm / v.spec.engine.limiterRpm : 0;
      const lit = clamp(Math.floor(((at - 0.55) / 0.38) * LIGHTS), 0, LIGHTS);
      this.lights.forEach((l, k) => l.classList.toggle('on', k < lit));
      this.shift.classList.toggle('now', at > 0.94 && v.gearbox.targetGear < v.gearbox.gearCount);
    }
    if (!this.radar.hidden) {
      const text = this.free < 0.3 ? 'STOP' : `${this.free.toFixed(1).replace('.', ',')} m`;
      if (this.gap.textContent !== text) this.gap.textContent = text;
      this.bar.style.width = `${Math.round(100 * clamp(1 - this.free / REACH, 0.06, 1))}%`;
      this.radar.classList.toggle('stop', this.free < 0.6);
      this.radar.classList.toggle('near', this.free >= 0.6 && this.free < 1.4);
    }
    if (key !== this.placed) this.place(key);
  }

  // ---------------------------------------------------------------- radar

  /** Trois mesures au ras du bouclier arrière, dix fois par seconde, et un bip d'autant plus pressé que l'obstacle est près. */
  private look(dt: number, v: Vehicle): void {
    if ((this.wait -= dt) <= 0) {
      this.wait = 0.1;
      const { fwd, pos, up } = v.ch;
      const { rear, side } = v.plan.reach;
      this.dir.copy(fwd).negate();
      this.side.crossVectors(fwd, up).normalize();
      let free = REACH;
      for (const s of [-0.8, 0, 0.8]) {
        this.from.copy(pos).addScaledVector(fwd, -(rear - 0.1)).addScaledVector(this.side, s * side).addScaledVector(up, 0.5 - v.spec.cgHeight);
        free = Math.min(free, this.o.clear(this.from, this.dir, REACH + 0.1) - 0.1);
      }
      this.free = Math.max(0, free);
    }
    this.beep -= dt;
    if (this.free >= REACH || this.beep > 0) return;
    this.beep = clamp(0.1 + 0.24 * (this.free - 0.3), 0.09, 0.75);
    this.sing();
  }
  private sing(): void {
    const loud = this.o.volume();
    if (loud < 0.01) return;
    try {
      const a = (this.audio ??= new AudioContext());
      if (a.state === 'suspended') void a.resume();
      const t = a.currentTime;
      const osc = a.createOscillator();
      const env = a.createGain();
      osc.frequency.value = 1050;
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.09 * loud, t + 0.006);
      env.gain.linearRampToValueAtTime(0, t + 0.07);
      osc.connect(env).connect(a.destination);
      osc.start(t);
      osc.stop(t + 0.08);
    } catch {
      // pas de son ici : la distance reste écrite
    }
  }

  // ---------------------------------------------------------------- place à l'écran

  /**
   * Chaque version du jeu a ses boutons à elle. Les affichages prennent le premier endroit libre, en haut ou en bas au milieu, sans rien couvrir de ce qui
   * se lit ou se touche.
   */
  private place(key: string): void {
    this.placed = key;
    const taken = [...document.body.querySelectorAll<HTMLElement>('button, .panel, #minimap, #gsign, #credit, [role="status"], svg')]
      .filter((q) => !this.root.contains(q) && !q.closest('#garage, #settings, #launch, #loading, #map'))
      .map((q) => q.getBoundingClientRect())
      .filter((r) => r.width > 6 && r.height > 6 && r.width < 0.7 * innerWidth);
    const put = (q: HTMLElement, tries: readonly (readonly [x: number, top: number | null, bottom: number | null])[]): void => {
      if (q.hidden) return;
      const { offsetWidth: w, offsetHeight: h } = q;
      const box = (t: (typeof tries)[number]): DOMRect => new DOMRect(clamp(t[0] * innerWidth - w / 2, 8, Math.max(8, innerWidth - w - 8)), t[1] ?? innerHeight - t[2]! - h, w, h);
      const hit = (r: DOMRect): number => taken.reduce((s, b) => s + Math.max(0, Math.min(r.right, b.right) + 6 - Math.max(r.left, b.left)) * Math.max(0, Math.min(r.bottom, b.bottom) + 6 - Math.max(r.top, b.top)), 0);
      const list = tries.map(box);
      const r = list.reduce((best, t) => (hit(t) < hit(best) ? t : best), list[0]);
      Object.assign(q.style, { left: `${r.left}px`, top: `${r.top}px` });
      taken.push(r);
    };
    const spots = [[0.5, 10, null], [0.5, null, 16], [0.5, 62, null], [0.5, null, 74], [0.34, 10, null], [0.66, 10, null], [0.36, null, 16], [0.64, null, 16], [0.5, 118, null], [0.5, null, 130]] as const;
    put(this.shift, spots);
    put(this.pilot, spots);
    put(this.cruise, [spots[1], spots[0], ...spots.slice(2)]);
    Object.assign(this.radar.style, { left: '50%', top: '30%', transform: 'translateX(-50%)' });
  }
}
