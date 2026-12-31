import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { MODES } from './carScreen';
import { FONT, ICONS } from './cluster';

/** Voyant allumé : son pictogramme et sa couleur. */
export interface Light {
  icon: string;
  color: string;
}

/** Dessin en 1024 × 352, quelle que soit la finesse réelle de l'image. */
const W = 1024;
const H = 352;
const START = 0.75 * Math.PI;
const SWEEP = 1.5 * Math.PI;
const L = { x: 178, y: 172 };
const R = { x: W - 178, y: 172 };
const RAY = 126;
const INK = '#f3f6fa';
const DIM = '#93a0b0';
const TRACK = '#1b222c';
const GREEN = '#36d58f';
const AMBER = '#ffb020';
const RED = '#ff3d2e';
/** Teinte de chaque caractère de conduite. */
const HUES: Record<string, string> = { eco: '#36d58f', confort: '#4da6ff', sport: '#ff6a2b' };

/** Autonomie : dépense par kilomètre, mesurée sur les derniers kilomètres et non inventée. */
class Range {
  private last = NaN;
  private spent: number;
  private run = 2000;
  /** @param usual dépense habituelle par km, le temps d'en avoir mesuré une. @param least la plus faible crédible. */
  constructor(private readonly usual: number, private readonly least: number) {
    this.spent = 2 * usual;
  }
  /** @param left énergie restante (kWh ou L). @param dx chemin parcouru (m). */
  update(left: number, dx: number): void {
    const used = this.last - left;
    this.last = left;
    if (!(dx > 0.01) || !Number.isFinite(used) || Math.abs(used) > this.usual) return; // à l'arrêt, ou plein en cours
    const k = Math.exp(-dx / 3000);
    this.spent = this.spent * k + used;
    this.run = this.run * k + dx;
  }
  km(left: number): number {
    const km = left / Math.max((1000 * this.spent) / this.run, this.least);
    return km > 60 ? Math.round(km / 5) * 5 : Math.round(km);
  }
}

/**
 * Compteurs numériques : un seul écran à la place des cadrans. À gauche l'effort (régime, ou puissance avec sa zone de récupération), au milieu la
 * vitesse, à droite l'énergie qui reste. Une hybride montre ses deux moteurs et ses deux réserves en même temps. Tout est lu dans la voiture simulée.
 */
export class DigitalCluster {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly canvas = document.createElement('canvas');
  private readonly c: CanvasRenderingContext2D;
  private readonly t: THREE.CanvasTexture;
  private back: HTMLCanvasElement | null = null;
  private k = 0;
  private acc = 1;
  private age = 0;
  private clock = 0;
  private figure = 0;
  private hold = 0;
  private readonly now = { rpm: 0, kW: 0, soc: 0, fuel: 0, speed: 0 };
  private soc = NaN;
  /** 1 la batterie se vide, −1 elle se remplit. */
  private way = 1;
  private readonly electric: boolean;
  private readonly hybrid: boolean;
  private readonly kW: number;
  private readonly range: Range;
  /** Énergie utile qui reste : litres pour une thermique, kWh pour une électrique, les deux ramenés en kWh à la roue pour une hybride. */
  private left(v: Vehicle): number {
    const kWh = v.power ? v.power.battery.soc * v.power.battery.spec.kWh : 0;
    return this.electric ? kWh : this.hybrid ? kWh + 3.1 * v.fuel.volumeL : v.fuel.volumeL;
  }

  /** @param top fond de cadran et zone rouge (tr/min). */
  constructor(v: Vehicle, private readonly top: { rpm: number; red: number }) {
    this.electric = !v.thermal;
    this.hybrid = v.thermal && !!v.power;
    this.range = this.electric ? new Range(0.18, 0.07) : this.hybrid ? new Range(0.2, 0.08) : new Range(0.08, 0.03);
    const watts = v.power?.units.reduce((s, u) => s + u.motors.length * u.motors[0].spec.power, 0) ?? 0;
    this.kW = Math.max(20, Math.ceil(watts / 1e4) * 10);
    this.c = this.canvas.getContext('2d')!;
    this.t = new THREE.CanvasTexture(this.canvas);
    this.t.colorSpace = THREE.SRGBColorSpace;
    this.t.anisotropy = 4;
    this.t.userData.live = true;
    this.fine = 1;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.372, (0.372 * H) / W), new THREE.MeshBasicMaterial({ map: this.t, toneMapped: false }));
    this.mesh.name = 'compteurs';
  }

  /** Finesse de l'image : 1 entière, 0,5 pour les petites cartes graphiques et les téléphones. */
  set fine(k: number) {
    if (k === this.k) return;
    this.k = k;
    this.canvas.width = Math.round(W * k);
    this.canvas.height = Math.round(H * k);
    this.back = null;
    this.t.dispose();
    this.acc = 1;
  }

  dispose(): void {
    this.t.dispose();
  }

  /**
   * @param power part de tension au tableau de bord : 0, tout est noir. @param test secondes depuis le contact. @param lights voyants allumés.
   * @param seen faux si personne ne peut le voir : seules les mesures continuent. @param rate images par seconde.
   */
  update(dt: number, v: Vehicle, power: number, test: number, lights: readonly Light[], gear: string, odometer: number, seen: boolean, rate: number): void {
    const p = v.power;
    const n = this.now;
    const dx = Math.abs(v.speed) * dt;
    if (p) {
      const soc = p.battery.soc;
      if (Math.abs(soc - this.soc) > 1e-9) this.way = soc > this.soc ? -1 : 1;
      this.soc = soc;
    }
    this.range.update(this.left(v), dx);
    const go = (from: number, to: number, r: number): number => from + (to - from) * (1 - Math.exp(-dt * r));
    n.rpm = go(n.rpm, v.thermal && v.engine.ignition ? v.rpm : 0, 20);
    n.kW = go(n.kW, p ? (this.way * Math.abs(p.power)) / 1000 : 0, 9);
    n.soc = go(n.soc, p ? p.battery.soc : 0, 2);
    n.fuel = go(n.fuel, v.thermal ? clamp(v.fuel.volumeL / v.fuel.spec.capacityL, 0, 1) : 0, 1);
    n.speed = go(n.speed, Math.abs(v.speed) * 3.6, 14);
    this.clock += dt;
    this.age = test;
    // le chiffre change dix fois par seconde au plus : au-delà, il deviendrait illisible
    if ((this.hold -= dt) <= 0) {
      this.hold = 0.1;
      this.figure = Math.round(n.speed);
    }
    this.acc += dt;
    if (!seen || this.acc < 1 / rate) return;
    this.acc = 0;
    this.draw(v, power, lights, gear, odometer);
    this.t.needsUpdate = true;
  }

  // ---------------------------------------------------------------- dessin

  private readonly font = (size: number, weight = 700): string => `${weight} ${size}px ${FONT}`;

  private arc(c: CanvasRenderingContext2D, at: { x: number; y: number }, r: number, from: number, to: number, width: number, color: string): void {
    if (Math.abs(to - from) < 0.002) return;
    c.beginPath();
    c.arc(at.x, at.y, r, START + SWEEP * Math.min(from, to), START + SWEEP * Math.max(from, to));
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  }
  /** Arc allumé : un halo large et pâle, puis le trait. */
  private glow(at: { x: number; y: number }, r: number, from: number, to: number, width: number, color: string): void {
    const { c } = this;
    c.globalAlpha = 0.22;
    this.arc(c, at, r, from, to, width * 2.1, color);
    c.globalAlpha = 1;
    this.arc(c, at, r, from, to, width, color);
  }
  private say(text: string, x: number, y: number, size: number, color = INK, weight = 700, align: CanvasTextAlign = 'center'): void {
    const { c } = this;
    c.font = this.font(size, weight);
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(text, x, y);
  }

  /** Fond : pistes des arcs, graduations, zone rouge. Dessiné une fois, recopié ensuite. */
  private ground(): HTMLCanvasElement {
    const b = document.createElement('canvas');
    b.width = this.canvas.width;
    b.height = this.canvas.height;
    const c = b.getContext('2d')!;
    c.scale(this.k, this.k);
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0a0e14');
    g.addColorStop(1, '#05070a');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    this.arc(c, L, RAY, 0, 1, 20, TRACK);
    this.arc(c, R, RAY, 0, 1, 20, TRACK);
    const tick = (at: { x: number; y: number }, u: number, long: number, color: string): void => {
      const a = START + SWEEP * u;
      c.beginPath();
      c.moveTo(at.x + Math.cos(a) * (RAY - 16), at.y + Math.sin(a) * (RAY - 16));
      c.lineTo(at.x + Math.cos(a) * (RAY - 16 - long), at.y + Math.sin(a) * (RAY - 16 - long));
      c.lineWidth = 3;
      c.strokeStyle = color;
      c.stroke();
    };
    if (this.electric) {
      // un quart du cadran pour l'énergie récupérée, le reste pour la puissance
      this.arc(c, L, RAY, 0, ZERO, 20, '#123226');
      for (let i = 1; i < 4; i++) tick(L, ZERO + ((1 - ZERO) * i) / 4, 9, '#465160');
      tick(L, ZERO, 15, INK);
    } else {
      const red = clamp(this.top.red / this.top.rpm, 0, 1);
      this.arc(c, L, RAY, red, 1, 20, '#4a1512');
      const n = Math.round(this.top.rpm / 1000);
      for (let i = 0; i <= n; i++) tick(L, i / n, i % 2 ? 7 : 11, i / n >= red ? RED : '#5b6777');
      if (this.hybrid) this.arc(c, L, RAY - 30, 0, 1, 7, TRACK);
    }
    if (this.hybrid) this.arc(c, R, RAY - 30, 0, 1, 12, TRACK);
    for (let i = 0; i <= 4; i++) if (!this.hybrid) tick(R, i / 4, 9, '#5b6777');
    return b;
  }

  private draw(v: Vehicle, power: number, lights: readonly Light[], gear: string, odometer: number): void {
    const { c, now: n } = this;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (!(power > 0)) {
      c.fillStyle = '#030405';
      c.fillRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    c.drawImage((this.back ??= this.ground()), 0, 0);
    c.scale(this.k, this.k);
    c.lineCap = 'butt';
    const hue = HUES[v.driveMode] ?? HUES.confort;
    // au contact, les arcs montent puis redescendent, comme les aiguilles d'une vraie voiture
    const wake = this.age < 1.2 ? Math.sin((Math.PI * this.age) / 1.2) : -1;
    const run = v.engine.ignition;
    const show = (x: number): number => (wake >= 0 ? wake : clamp(x, 0, 1));

    // ------------------------------------------------ à gauche : l'effort
    if (this.electric) {
      const back = n.kW < 0;
      const u = back ? ZERO * (1 - clamp(-n.kW / (this.kW * 0.35), 0, 1)) : ZERO + (1 - ZERO) * clamp(n.kW / this.kW, 0, 1);
      this.glow(L, RAY, ZERO, wake >= 0 ? ZERO + (1 - ZERO) * wake : u, 20, back && wake < 0 ? GREEN : hue);
      this.say(`${Math.round(Math.abs(n.kW))}`, L.x, L.y - 8, 82);
      this.say('kW', L.x, L.y + 48, 30, DIM, 600);
      this.say(back && Math.abs(n.kW) > 0.6 ? 'RÉCUPÉRATION' : 'PUISSANCE', L.x, 298, 25, back && Math.abs(n.kW) > 0.6 ? GREEN : DIM, 600);
    } else {
      const u = show(n.rpm / this.top.rpm);
      const hot = n.rpm > this.top.red;
      this.glow(L, RAY, 0, u, 20, hot && (v.engine.fuelCut ? this.clock % 0.16 < 0.08 : true) ? RED : hue);
      if (this.hybrid && Math.abs(n.kW) > 0.6) this.arc(c, L, RAY - 30, 0, clamp(Math.abs(n.kW) / this.kW, 0, 1), 7, n.kW < 0 ? GREEN : '#4da6ff');
      this.say(gear, L.x, L.y - 10, gear.length > 1 ? 88 : 100);
      this.say(`${(Math.round(n.rpm / 50) * 50).toLocaleString('fr-FR')}`, L.x, L.y + 52, 34, hot ? RED : INK, 600);
      this.say('tr/min', L.x, 262, 24, DIM, 600);
      const w = v.cooling.water;
      this.say(`Eau ${Math.round(w)} °C`, L.x, 298, 27, w > 112 ? RED : w < 55 ? '#7fc0ff' : DIM, 600);
    }

    // ------------------------------------------------ à droite : l'énergie
    const tint = (x: number): string => (x < 0.1 ? RED : x < 0.22 ? AMBER : GREEN);
    if (v.power && !v.thermal) {
      this.glow(R, RAY, 0, show(n.soc), 20, tint(n.soc));
      this.say(`${Math.round(n.soc * 100)}`, R.x - 16, R.y - 8, 82);
      this.say('%', R.x + (n.soc > 0.995 ? 84 : 58), R.y + 6, 36, DIM, 600);
      this.say('batterie', R.x, R.y + 48, 26, DIM, 600);
      this.say(`${this.range.km(this.left(v))} km`, R.x, 298, 36);
    } else if (this.hybrid && v.power) {
      this.glow(R, RAY, 0, show(n.soc), 20, tint(n.soc));
      this.arc(c, R, RAY - 30, 0, show(n.fuel), 12, n.fuel < 0.12 ? RED : AMBER);
      this.say(`${Math.round(n.soc * 100)} %`, R.x, R.y - 28, 46, tint(n.soc));
      this.say(`${Math.round(v.fuel.volumeL)} L`, R.x, R.y + 24, 46, n.fuel < 0.12 ? RED : AMBER);
      this.say(`${this.range.km(this.left(v))} km`, R.x, 298, 36);
    } else {
      this.glow(R, RAY, 0, show(n.fuel), 20, n.fuel < 0.12 ? RED : n.fuel < 0.22 ? AMBER : '#dfe6ee');
      this.say(`${Math.round(v.fuel.volumeL)}`, R.x - 10, R.y - 8, 82);
      this.say('L', R.x + (v.fuel.volumeL >= 99.5 ? 84 : 52), R.y + 6, 36, DIM, 600);
      this.say(v.spec.engine.diesel ? 'gazole' : 'essence', R.x, R.y + 48, 26, DIM, 600);
      this.say(`${this.range.km(this.left(v))} km`, R.x, 298, 36);
    }

    // ------------------------------------------------ au milieu : la vitesse
    this.say(MODES[v.driveMode]?.name?.toUpperCase() ?? '', W / 2, 30, 26, hue);
    if (wake >= 0) {
      c.globalAlpha = Math.min(1, wake * 1.6);
      c.font = `italic 900 70px ${FONT}`;
      c.fillText('DRIFTLAB', W / 2, 134);
      c.globalAlpha = 1;
    } else this.say(`${this.figure}`, W / 2, 130, 168, INK, 800);
    this.say(this.electric ? `km/h   ${gear}` : 'km/h', W / 2, 218, 30, this.electric ? INK : DIM, 600);
    const both = this.hybrid && run ? this.flow(v) : null;
    this.say(both ? both[0] : `${Math.floor(odometer / 1000).toLocaleString('fr-FR')} km`, W / 2, 255, 25, both ? both[1] : DIM, 600);

    // ------------------------------------------------ voyants : seuls ceux qui sont allumés se montrent
    const sign = (l: Light, x: number, y: number, size: number): void => {
      const draw = (ICONS as Record<string, (c: CanvasRenderingContext2D) => void>)[l.icon];
      if (!draw) return;
      c.save();
      c.translate(x - size / 2, y - size / 2);
      c.scale(size / 64, size / 64);
      c.strokeStyle = c.fillStyle = l.color;
      c.lineWidth = 5;
      c.lineJoin = 'round';
      draw(c);
      c.restore();
    };
    const row = lights.filter((l) => l.icon !== 'gauche' && l.icon !== 'droite');
    for (const l of lights) if (l.icon === 'gauche' || l.icon === 'droite') sign(l, l.icon === 'gauche' ? 372 : W - 372, 32, 46);
    const step = Math.min(48, 380 / Math.max(row.length, 1));
    row.forEach((l, i) => sign(l, W / 2 + (i - (row.length - 1) / 2) * step, 300, Math.min(42, step)));
  }

  /** Hybride : d'où vient la force en ce moment. */
  private flow(v: Vehicle): [string, string] {
    const pull = this.now.kW;
    if (!v.engine.running) return pull < -0.6 ? ['RÉCUPÉRATION', GREEN] : ['ÉLECTRIQUE', '#4da6ff'];
    return pull < -0.6 ? ['RECHARGE', GREEN] : pull > 1 ? ['LES DEUX MOTEURS', '#4da6ff'] : ['THERMIQUE', AMBER];
  }
}
/** Part du cadran de puissance réservée à la récupération. */
const ZERO = 0.25;
