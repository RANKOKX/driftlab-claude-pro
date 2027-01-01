import * as THREE from 'three';
import type { Face } from '../garage/dash';
import { clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { MODES } from './carScreen';
import { FONT, ICONS } from './cluster';

/** Voyant allumé : son pictogramme et sa couleur. */
export interface Light {
  icon: string;
  color: string;
}
type C2 = CanvasRenderingContext2D;
interface At {
  x: number;
  y: number;
}

/** Dessin en 1024 × 352, quelle que soit la finesse réelle de l'image. */
const W = 1024;
const H = 352;
const START = 0.75 * Math.PI;
const SWEEP = 1.5 * Math.PI;
const L: At = { x: 178, y: 172 };
const R: At = { x: W - 178, y: 172 };
const RAY = 126;
/** Part du cadran de puissance réservée à la récupération. */
const ZERO = 0.25;
const INK = '#f3f6fa';
const DIM = '#93a0b0';
const TRACK = '#1b222c';
const GREEN = '#36d58f';
const BLUE = '#4da6ff';
const AMBER = '#ffb020';
const RED = '#ff3d2e';
/** Teinte de chaque caractère de conduite. */
const HUES: Record<string, string> = { eco: GREEN, confort: BLUE, sport: '#ff6a2b' };
/** Écran « Course » : barre de régime, et cercle des forces. */
const REV = { x0: 58, x1: 966, y: 58, h: 50, n: 38 };
const GEE: At & { r: number } = { x: 786, y: 214, r: 74 };
/** Demi-largeur d'une case de l'écran « Énergie ». */
const NODE = 57;
/** Écran « Carte ». */
const MAP = { x: 226, w: 572 };
const f1 = (x: number): string => x.toFixed(1).replace('.', ',');

/** Dépense d'énergie, mesurée sur la route : autonomie, consommation du moment, et relevé des derniers kilomètres. */
class Range {
  private last = NaN;
  private spent: number;
  private run = 2000;
  private near: number;
  /** Consommation aux 100 km de chaque tronçon de 200 m, du plus ancien au plus récent. */
  readonly log: number[] = [];
  private part = { used: 0, dx: 0 };
  /** @param usual dépense habituelle par km, le temps d'en avoir mesuré une. @param least la plus faible crédible. */
  constructor(private readonly usual: number, private readonly least: number) {
    this.spent = 2 * usual;
    this.near = usual;
  }
  /** @param left énergie restante (kWh ou L). @param dx chemin parcouru (m). */
  update(left: number, dx: number): void {
    const used = this.last - left;
    this.last = left;
    if (!(dx > 0.01) || !Number.isFinite(used) || Math.abs(used) > this.usual) return; // à l'arrêt, ou plein en cours
    const k = Math.exp(-dx / 3000);
    this.spent = this.spent * k + used;
    this.run = this.run * k + dx;
    this.near += ((1000 * used) / dx - this.near) * (1 - Math.exp(-dx / 40));
    this.part.used += used;
    if ((this.part.dx += dx) < 200) return;
    this.log.push((1e5 * this.part.used) / this.part.dx);
    if (this.log.length > 25) this.log.shift();
    this.part = { used: 0, dx: 0 };
  }
  km(left: number): number {
    const km = left / Math.max((1000 * this.spent) / this.run, this.least);
    return km > 60 ? Math.round(km / 5) * 5 : Math.round(km);
  }
  /** Aux 100 km : en ce moment, et en moyenne. */
  get rate(): number {
    return 100 * this.near;
  }
  get mean(): number {
    return (1e5 * this.spent) / this.run;
  }
}

/**
 * Compteurs numériques : un seul écran à la place des cadrans, avec plusieurs affichages au choix. Tout est lu dans la voiture simulée : une hybride montre
 * ses deux moteurs et ses deux réserves, la consommation et l'autonomie sont mesurées, la force G vient du mouvement réel de la caisse.
 */
export class DigitalCluster {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** Dessine la carte autour de la voiture dans une image de cette taille. */
  map: ((c: C2, w: number, h: number, v: Vehicle) => void) | null = null;
  /** Voiture arrêtée au garage : des valeurs de route, pour juger l'affichage que l'on choisit. */
  demo = false;
  private readonly canvas = document.createElement('canvas');
  private readonly c: C2;
  private readonly t: THREE.CanvasTexture;
  private back: HTMLCanvasElement | null = null;
  private chart: { c: HTMLCanvasElement; at: number } | null = null;
  private shape: Face = 'classique';
  private k = 0;
  private acc = 1;
  private age = 0;
  private clock = 0;
  private figure = 0;
  private hold = 0;
  private readonly now = { rpm: 0, kW: 0, soc: 0, fuel: 0, speed: 0, along: 0, across: 0 };
  private readonly was = new THREE.Vector3();
  private readonly pull = new THREE.Vector3();
  /** Chrono de 0 à 100 km/h : `t` négatif, il attend le départ. */
  private readonly dash = { t: -1, best: 0 };
  private soc = NaN;
  /** 1 la batterie se vide, −1 elle se remplit. */
  private way = 1;
  private readonly electric: boolean;
  private readonly hybrid: boolean;
  private readonly kW: number;
  private readonly range: Range;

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

  /** Finesse de l'image : 1 entière, 0,6 pour les petites cartes graphiques et les téléphones. */
  set fine(k: number) {
    if (k === this.k) return;
    this.k = k;
    this.canvas.width = Math.round(W * k);
    this.canvas.height = Math.round(H * k);
    this.back = this.chart = null;
    this.t.dispose();
    this.acc = 1;
  }

  /** Affichage choisi par le conducteur. */
  set face(f: Face) {
    if (f === this.shape) return;
    this.shape = f;
    this.back = this.chart = null;
    this.acc = 1;
  }
  get face(): Face {
    return this.shape;
  }

  dispose(): void {
    this.t.dispose();
  }

  /** Énergie utile qui reste : litres pour une thermique, kWh pour une électrique, les deux ramenés en kWh à la roue pour une hybride. */
  private left(v: Vehicle): number {
    const kWh = v.power ? v.power.battery.soc * v.power.battery.spec.kWh : 0;
    return this.electric ? kWh : this.hybrid ? kWh + 3.1 * v.fuel.volumeL : v.fuel.volumeL;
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
    this.feel(dt, v);
    if (this.demo) {
      const u = 0.5 + 0.5 * Math.sin(this.clock * 0.6);
      n.rpm = v.thermal ? this.top.rpm * (0.25 + 0.4 * u) : 0;
      n.kW = p ? this.kW * (0.7 * u - 0.1) : 0;
      n.speed = 70 + 60 * u;
      n.along = 0.4 * Math.cos(this.clock * 0.6);
      n.across = 0.5 * Math.sin(this.clock * 0.35);
    }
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

  /** Force G et chrono de 0 à 100, d'après le mouvement de la caisse. */
  private feel(dt: number, v: Vehicle): void {
    if (!(dt > 0)) return;
    const { vel, fwd } = v.ch;
    const n = this.now;
    this.pull.subVectors(vel, this.was).multiplyScalar(1 / (9.81 * dt));
    this.was.copy(vel);
    if (this.pull.lengthSq() < 36) {
      const k = 1 - Math.exp(-dt * 7);
      n.along += (this.pull.x * fwd.x + this.pull.z * fwd.z - n.along) * k;
      n.across += (this.pull.z * fwd.x - this.pull.x * fwd.z - n.across) * k;
    }
    const s = Math.abs(v.speed) * 3.6;
    const d = this.dash;
    if (s < 1) d.t = 0;
    else if (d.t >= 0) {
      d.t += dt;
      if (s >= 100) {
        d.best = d.t;
        d.t = -1;
      } else if (d.t > 60) d.t = -1;
    }
  }

  // ---------------------------------------------------------------- outils de dessin

  private arc(c: C2, at: At, r: number, from: number, to: number, width: number, color: string): void {
    if (Math.abs(to - from) < 0.002) return;
    c.beginPath();
    c.arc(at.x, at.y, r, START + SWEEP * Math.min(from, to), START + SWEEP * Math.max(from, to));
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  }
  /** Arc allumé : un halo large et pâle, puis le trait. */
  private glow(at: At, r: number, from: number, to: number, width: number, color: string): void {
    const { c } = this;
    c.globalAlpha = 0.22;
    this.arc(c, at, r, from, to, width * 2.1, color);
    c.globalAlpha = 1;
    this.arc(c, at, r, from, to, width, color);
  }
  private say(text: string, x: number, y: number, size: number, color = INK, weight = 700, align: CanvasTextAlign = 'center', c = this.c): void {
    c.font = `${weight} ${size}px ${FONT}`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(text, x, y);
  }
  /** Un nombre et son unité, centrés ensemble. */
  private count(value: string, unit: string, x: number, y: number, size: number, color = INK): void {
    const { c } = this;
    c.font = `700 ${size}px ${FONT}`;
    const a = c.measureText(value).width;
    c.font = `600 ${size * 0.45}px ${FONT}`;
    const b = c.measureText(unit).width;
    const gap = size * 0.1;
    this.say(value, x - (b + gap) / 2, y, size, color);
    this.say(unit, x + (a + gap) / 2, y + size * 0.17, size * 0.45, DIM, 600);
  }
  private box(c: C2, x: number, y: number, w: number, h: number, r: number): void {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
  }
  private bar(x: number, y: number, w: number, h: number, u: number, color: string): void {
    const { c } = this;
    c.fillStyle = TRACK;
    this.box(c, x, y, w, h, h / 2);
    c.fill();
    if (u <= 0.004) return;
    c.fillStyle = color;
    this.box(c, x, y, Math.max(h, w * clamp(u, 0, 1)), h, h / 2);
    c.fill();
  }
  private sign(l: Light, x: number, y: number, size: number): void {
    const { c } = this;
    const draw = (ICONS as Record<string, (c: C2) => void>)[l.icon];
    if (!draw) return;
    c.save();
    c.translate(x - size / 2, y - size / 2);
    c.scale(size / 64, size / 64);
    c.strokeStyle = c.fillStyle = l.color;
    c.lineWidth = 5;
    c.lineJoin = 'round';
    draw(c);
    c.restore();
  }

  // ---------------------------------------------------------------- lectures communes

  private readonly charge = (x: number): string => (x < 0.1 ? RED : x < 0.22 ? AMBER : GREEN);
  private readonly tank = (x: number): string => (x < 0.12 ? RED : AMBER);
  /** Effort du moment (0 à 1) : régime, ou puissance pour une électrique. */
  private get effort(): number {
    return this.electric ? Math.max(0, this.now.kW) / this.kW : this.now.rpm / this.top.rpm;
  }
  private get hot(): boolean {
    return !this.electric && this.now.rpm > this.top.red;
  }
  /** Récupération visible à l'écran. */
  private get back2(): boolean {
    return this.now.kW < -0.6;
  }
  private heat(v: Vehicle): [string, string] {
    if (this.electric) {
      const w = v.power!.units[0].motors[0].winding;
      return [`Moteur ${Math.round(w)} °C`, w > 140 ? RED : DIM];
    }
    const w = v.cooling.water;
    return [`Eau ${Math.round(w)} °C`, w > 112 ? RED : w < 55 ? '#7fc0ff' : DIM];
  }

  // ---------------------------------------------------------------- fond, dessiné une fois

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
    if (this.shape === 'classique') this.groundClassic(c);
    else if (this.shape === 'course') this.groundRace(c);
    return b;
  }

  private groundClassic(c: C2): void {
    this.arc(c, L, RAY, 0, 1, 20, TRACK);
    this.arc(c, R, RAY, 0, 1, 20, TRACK);
    const tick = (at: At, u: number, long: number, color: string): void => {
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
  }

  /** Segment `i` de la barre de régime : penché, comme sur un volant de course. */
  private rev(c: C2, i: number): void {
    const step = (REV.x1 - REV.x0) / REV.n;
    const x = REV.x0 + i * step;
    c.beginPath();
    c.moveTo(x + 9, REV.y);
    c.lineTo(x + step - 5 + 9, REV.y);
    c.lineTo(x + step - 5 - 5, REV.y + REV.h);
    c.lineTo(x - 5, REV.y + REV.h);
    c.fill();
  }
  private groundRace(c: C2): void {
    const red = this.electric ? 2 : this.top.red / this.top.rpm;
    for (let i = 0; i < REV.n; i++) {
      c.fillStyle = (i + 0.5) / REV.n >= red ? '#3a1210' : TRACK;
      this.rev(c, i);
    }
    const n = this.electric ? 4 : Math.round(this.top.rpm / 1000);
    for (let i = 1; i <= n; i++) {
      const x = REV.x0 + ((REV.x1 - REV.x0) * i) / n - (i === n ? 12 : 0);
      this.say(this.electric ? `${Math.round((this.kW * i) / n)}` : `${i}`, x, REV.y + REV.h + 20, 24, i / n >= red ? RED : DIM, 600, 'center', c);
    }
    c.strokeStyle = '#2b3542';
    for (const r of [GEE.r, GEE.r / 2]) {
      c.beginPath();
      c.arc(GEE.x, GEE.y, r, 0, 7);
      c.lineWidth = 3;
      c.stroke();
    }
    c.beginPath();
    c.moveTo(GEE.x - GEE.r, GEE.y);
    c.lineTo(GEE.x + GEE.r, GEE.y);
    c.moveTo(GEE.x, GEE.y - GEE.r);
    c.lineTo(GEE.x, GEE.y + GEE.r);
    c.lineWidth = 2;
    c.stroke();
  }

  // ---------------------------------------------------------------- image

  private draw(v: Vehicle, power: number, lights: readonly Light[], gear: string, odometer: number): void {
    const { c } = this;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (!(power > 0)) {
      c.fillStyle = '#030405';
      c.fillRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    c.drawImage((this.back ??= this.ground()), 0, 0);
    c.scale(this.k, this.k);
    c.lineCap = 'butt';
    const hue = HUES[v.driveMode] ?? BLUE;
    // au contact, tout monte puis redescend, comme les aiguilles d'une vraie voiture
    const wake = this.age < 1.2 ? Math.sin((Math.PI * this.age) / 1.2) : -1;
    if (this.shape === 'course') this.race(v, gear, wake, hue);
    else if (this.shape === 'carte') this.chartFace(v, gear, wake, hue);
    else if (this.shape === 'energie') this.energy(v, gear, wake, hue);
    else if (this.shape === 'epure') this.bare(v, gear, wake, hue);
    else this.classic(v, gear, odometer, wake, hue);
    this.say(MODES[v.driveMode]?.name?.toUpperCase() ?? '', W / 2, 30, 26, hue);
    // voyants : seuls ceux qui sont allumés se montrent
    const row = lights.filter((l) => l.icon !== 'gauche' && l.icon !== 'droite');
    for (const l of lights) if (l.icon === 'gauche' || l.icon === 'droite') this.sign(l, l.icon === 'gauche' ? 372 : W - 372, 32, 46);
    const step = Math.min(48, 380 / Math.max(row.length, 1));
    const y = this.shape === 'classique' ? 300 : 322;
    if (this.shape === 'carte' && row.length) {
      c.fillStyle = 'rgba(5,7,10,.78)';
      this.box(c, W / 2 - (row.length * step) / 2 - 12, y - 26, row.length * step + 24, 52, 14);
      c.fill();
    }
    row.forEach((l, i) => this.sign(l, W / 2 + (i - (row.length - 1) / 2) * step, y, Math.min(42, step)));
  }

  /** Vitesse, ou le nom du jeu au réveil. */
  private speed(x: number, y: number, size: number, wake: number, hue: string): void {
    if (wake < 0) return this.say(`${this.figure}`, x, y, size, INK, 800);
    const { c } = this;
    c.globalAlpha = Math.min(1, wake * 1.6);
    c.font = `italic 900 ${Math.min(70, size * 0.44)}px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = hue;
    c.fillText('DRIFTLAB', x, y);
    c.globalAlpha = 1;
  }

  // ------------------------------------------------ classique

  private classic(v: Vehicle, gear: string, odometer: number, wake: number, hue: string): void {
    const { c, now: n } = this;
    const show = (x: number): number => (wake >= 0 ? wake : clamp(x, 0, 1));
    if (this.electric) {
      const u = n.kW < 0 ? ZERO * (1 - clamp(-n.kW / (this.kW * 0.35), 0, 1)) : ZERO + (1 - ZERO) * clamp(n.kW / this.kW, 0, 1);
      this.glow(L, RAY, ZERO, wake >= 0 ? ZERO + (1 - ZERO) * wake : u, 20, n.kW < 0 && wake < 0 ? GREEN : hue);
      this.say(`${Math.round(Math.abs(n.kW))}`, L.x, L.y - 8, 82);
      this.say('kW', L.x, L.y + 48, 30, DIM, 600);
      this.say(this.back2 ? 'RÉCUPÉRATION' : 'PUISSANCE', L.x, 298, 25, this.back2 ? GREEN : DIM, 600);
    } else {
      this.glow(L, RAY, 0, show(n.rpm / this.top.rpm), 20, this.hot && (!v.engine.fuelCut || this.clock % 0.16 < 0.08) ? RED : hue);
      if (this.hybrid && Math.abs(n.kW) > 0.6) this.arc(c, L, RAY - 30, 0, clamp(Math.abs(n.kW) / this.kW, 0, 1), 7, n.kW < 0 ? GREEN : BLUE);
      this.say(gear, L.x, L.y - 10, gear.length > 1 ? 88 : 100);
      this.say((Math.round(n.rpm / 50) * 50).toLocaleString('fr-FR'), L.x, L.y + 52, 34, this.hot ? RED : INK, 600);
      this.say('tr/min', L.x, 262, 24, DIM, 600);
      const [text, color] = this.heat(v);
      this.say(text, L.x, 298, 27, color, 600);
    }
    if (this.electric) {
      this.glow(R, RAY, 0, show(n.soc), 20, this.charge(n.soc));
      this.count(`${Math.round(n.soc * 100)}`, '%', R.x, R.y - 8, 82);
      this.say('batterie', R.x, R.y + 48, 26, DIM, 600);
    } else if (this.hybrid) {
      this.glow(R, RAY, 0, show(n.soc), 20, this.charge(n.soc));
      this.arc(c, R, RAY - 30, 0, show(n.fuel), 12, this.tank(n.fuel));
      this.say(`${Math.round(n.soc * 100)} %`, R.x, R.y - 28, 46, this.charge(n.soc));
      this.say(`${Math.round(v.fuel.volumeL)} L`, R.x, R.y + 24, 46, this.tank(n.fuel));
    } else {
      this.glow(R, RAY, 0, show(n.fuel), 20, n.fuel < 0.22 ? this.tank(n.fuel) : '#dfe6ee');
      this.count(`${Math.round(v.fuel.volumeL)}`, 'L', R.x, R.y - 8, 82);
      this.say(v.spec.engine.diesel ? 'gazole' : 'essence', R.x, R.y + 48, 26, DIM, 600);
    }
    this.say(`${this.range.km(this.left(v))} km`, R.x, 298, 36);
    this.speed(W / 2, 130, 168, wake, hue);
    this.say(this.electric ? `km/h   ${gear}` : 'km/h', W / 2, 218, 30, this.electric ? INK : DIM, 600);
    const both = this.hybrid && v.engine.ignition ? this.flow(v) : null;
    this.say(both ? both[0] : `${Math.floor(odometer / 1000).toLocaleString('fr-FR')} km`, W / 2, 255, 25, both ? both[1] : DIM, 600);
  }

  // ------------------------------------------------ course

  private race(v: Vehicle, gear: string, wake: number, hue: string): void {
    const { c, now: n } = this;
    const u = wake >= 0 ? wake : clamp(this.effort, 0, 1);
    const red = this.electric ? 2 : this.top.red / this.top.rpm;
    // zone rouge atteinte : toute la barre clignote, c'est le moment de passer le rapport
    const flash = this.hot && this.clock % 0.14 < 0.07;
    for (let i = 0; i < REV.n; i++) {
      const at = (i + 0.5) / REV.n;
      if (at > u) break;
      c.fillStyle = flash ? INK : this.hot || at >= red ? RED : at >= red - 0.14 ? AMBER : hue;
      this.rev(c, i);
    }
    this.say(gear, W / 2, 224, gear.length > 1 ? 150 : 190, this.hot ? RED : INK, 800);
    this.speed(212, 196, 118, wake, hue);
    this.say('km/h', 212, 262, 27, DIM, 600);
    const d = this.dash;
    this.say(d.t > 0 ? `0 à 100 : ${f1(d.t)} s` : d.best ? `0 à 100 en ${f1(d.best)} s` : d.t === 0 ? '0 à 100 : prêt' : '0 à 100 : à l’arrêt', 212, 312, 26, d.t > 0 ? hue : d.best ? INK : DIM, 600);
    // le point part du côté où le corps est poussé : en freinant vers l'avant, dans un virage vers l'extérieur
    const g = Math.hypot(n.along, n.across);
    const s = Math.min(1, 1.4 / Math.max(g, 1.4)) * (GEE.r / 1.4);
    c.beginPath();
    c.arc(GEE.x - n.across * s, GEE.y - n.along * -s, 12, 0, 7);
    c.fillStyle = g > 1 ? RED : hue;
    c.fill();
    this.count(g.toFixed(2).replace('.', ','), 'g', 924, 200, 46);
    const [text, color] = this.heat(v);
    this.say(text, 924, 262, 25, color, 600);
    this.say(`${this.range.km(this.left(v))} km`, 850, 318, 28, DIM, 600);
  }

  // ------------------------------------------------ carte

  private chartFace(v: Vehicle, gear: string, wake: number, hue: string): void {
    const { c, now: n } = this;
    const [w, h] = [Math.round(MAP.w * this.k), this.canvas.height];
    if (this.map) {
      // la carte est refaite cinq fois par seconde, dans son image à elle : elle peut dessiner comme elle veut
      if (!this.chart) this.chart = { c: Object.assign(document.createElement('canvas'), { width: w, height: h }), at: -1 };
      if (this.clock - this.chart.at > 0.2 || this.chart.at < 0) {
        this.chart.at = this.clock;
        const m = this.chart.c.getContext('2d')!;
        m.setTransform(1, 0, 0, 1, 0, 0);
        m.clearRect(0, 0, w, h);
        m.save();
        this.map(m, w, h, v);
        m.restore();
      }
      c.drawImage(this.chart.c, MAP.x, 0, MAP.w, H);
      for (const side of [0, 1]) {
        const x = side ? MAP.x + MAP.w : MAP.x;
        const g = c.createLinearGradient(x, 0, x + (side ? -90 : 90), 0);
        g.addColorStop(0, '#080b10');
        g.addColorStop(1, 'rgba(8,11,16,0)');
        c.fillStyle = g;
        c.fillRect(side ? x - 90 : x, 0, 90, H);
      }
    } else this.say('Carte indisponible', W / 2, 170, 30, DIM, 600);
    c.fillStyle = 'rgba(5,7,10,.72)';
    this.box(c, W / 2 - 190, 6, 380, 48, 14);
    c.fill();
    this.speed(120, 128, 118, wake, hue);
    this.say('km/h', 120, 196, 27, DIM, 600);
    this.say(gear, 120, 262, 62, this.hot ? RED : hue);
    this.bar(24, 316, 192, 12, wake >= 0 ? wake : this.effort, this.hot ? RED : hue);
    const x = W - 118;
    if (v.power) this.count(`${Math.round(n.soc * 100)}`, '%', x, this.hybrid ? 84 : 116, this.hybrid ? 58 : 76, this.charge(n.soc));
    if (v.thermal) this.count(`${Math.round(v.fuel.volumeL)}`, 'L', x, this.hybrid ? 158 : 116, this.hybrid ? 58 : 76, this.hybrid || n.fuel < 0.22 ? this.tank(n.fuel) : INK);
    this.say(`${this.range.km(this.left(v))} km`, x, 232, 40);
    this.say('autonomie', x, 268, 24, DIM, 600);
    this.bar(x - 90, 316, 180, 12, v.power ? n.soc : n.fuel, v.power ? this.charge(n.soc) : n.fuel < 0.22 ? this.tank(n.fuel) : '#dfe6ee');
  }

  // ------------------------------------------------ énergie

  private energy(v: Vehicle, gear: string, wake: number, hue: string): void {
    const { c, now: n } = this;
    this.speed(150, 116, 124, wake, hue);
    this.say(`km/h   ${gear}`, 150, 188, 28, INK, 600);
    this.say(`${this.range.km(this.left(v))} km`, 150, 250, 40);
    this.say('autonomie', 150, 286, 24, DIM, 600);
    // ---- d'où vient la force
    const node = (x: number, y: number, name: string, value: string, color: string): void => {
      c.fillStyle = '#121821';
      this.box(c, x - NODE, y - 38, 2 * NODE, 76, 14);
      c.fill();
      c.lineWidth = 2.5;
      c.strokeStyle = color;
      c.stroke();
      this.say(name, x, y - 17, 21, DIM, 600);
      this.say(value, x, y + 13, 31, color === TRACK ? INK : color);
    };
    /** Courant d'énergie : il avance d'autant plus vite que la puissance est grande. */
    const stream = (x0: number, y0: number, x1: number, y1: number, power: number, color: string): void => {
      const on = Math.abs(power) > 0.004;
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x1, y1);
      c.lineWidth = 7;
      c.strokeStyle = TRACK;
      c.stroke();
      if (!on) return;
      c.setLineDash([14, 12]);
      c.lineDashOffset = -Math.sign(power) * ((this.clock * (30 + 190 * Math.min(1, Math.abs(power)))) % 26);
      c.strokeStyle = color;
      c.stroke();
      c.setLineDash([]);
    };
    const run = v.engine.running;
    const push = v.thermal && run ? 0.08 + 0.92 * clamp(v.throttleEff, 0, 1) : 0;
    const e = n.kW / this.kW;
    const [a, b, d] = [338, 506, 644];
    const wheels = push + Math.max(0, e) > 0.1 ? 1 : 0;
    if (this.hybrid) {
      stream(a + NODE, 118, b - NODE, 118, push, AMBER);
      stream(a + NODE, 240, b - NODE, 240, e, e < 0 ? GREEN : BLUE);
      stream(b + NODE, 134, d - 30, 164, push, AMBER);
      stream(b + NODE, 224, d - 30, 192, e, e < 0 ? GREEN : BLUE);
      node(a, 118, 'Réservoir', `${Math.round(v.fuel.volumeL)} L`, this.tank(n.fuel));
      node(a, 240, 'Batterie', `${Math.round(n.soc * 100)} %`, this.charge(n.soc));
      node(b, 118, 'Thermique', run ? `${Math.round(n.rpm / 100) * 100}` : 'arrêt', run ? AMBER : TRACK);
      node(b, 240, 'Électrique', `${Math.round(Math.abs(n.kW))} kW`, Math.abs(n.kW) > 0.6 ? (n.kW < 0 ? GREEN : BLUE) : TRACK);
    } else {
      stream(a + NODE, 178, b - NODE, 178, this.electric ? e : push, this.electric ? (e < 0 ? GREEN : BLUE) : AMBER);
      stream(b + NODE, 178, d - 36, 178, this.electric ? e : push, this.electric ? (e < 0 ? GREEN : BLUE) : AMBER);
      if (this.electric) node(a, 178, 'Batterie', `${Math.round(n.soc * 100)} %`, this.charge(n.soc));
      else node(a, 178, 'Réservoir', `${Math.round(v.fuel.volumeL)} L`, this.tank(n.fuel));
      if (this.electric) node(b, 178, 'Moteur', `${Math.round(Math.abs(n.kW))} kW`, Math.abs(n.kW) > 0.6 ? (n.kW < 0 ? GREEN : BLUE) : TRACK);
      else node(b, 178, 'Moteur', run ? `${Math.round(n.rpm / 100) * 100}` : 'arrêt', run ? AMBER : TRACK);
    }
    // la roue : jante et pneu
    c.beginPath();
    c.arc(d, 178, 30, 0, 7);
    c.lineWidth = 12;
    c.strokeStyle = wheels || this.back2 ? INK : '#3a4452';
    c.stroke();
    c.lineWidth = 4;
    c.beginPath();
    for (let i = 0; i < 3; i++) {
      const q = this.clock * Math.min(9, n.speed / 6) + (i * 2 * Math.PI) / 3;
      c.moveTo(d, 178);
      c.lineTo(d + Math.cos(q) * 24, 178 + Math.sin(q) * 24);
    }
    c.stroke();
    // ---- consommation des cinq derniers kilomètres
    const unit = v.power ? 'kWh/100' : 'L/100';
    const x0 = 724;
    this.count(n.speed > 4 ? f1(Math.max(0, this.range.rate)) : '--', unit, 862, 78, 56, this.range.rate < 0 && n.speed > 4 ? GREEN : INK);
    const [top, base] = [118, 262];
    const most = Math.max(1.6 * this.range.mean, ...this.range.log, 1);
    c.fillStyle = TRACK;
    c.fillRect(x0, base, 276, 3);
    for (let i = 0; i < 25; i++) {
      const q = this.range.log[this.range.log.length - 25 + i];
      if (q === undefined) continue;
      const h = clamp(q / most, 0, 1) * (base - top);
      c.fillStyle = q < 0 ? GREEN : i === 24 ? hue : '#53657a';
      c.fillRect(x0 + i * 11.04, base - Math.max(h, 3), 8, Math.max(h, 3));
    }
    const y = base - clamp(this.range.mean / most, 0, 1) * (base - top);
    c.setLineDash([6, 6]);
    c.beginPath();
    c.moveTo(x0, y);
    c.lineTo(x0 + 276, y);
    c.lineWidth = 2;
    c.strokeStyle = INK;
    c.stroke();
    c.setLineDash([]);
    this.say(`moyenne ${f1(this.range.mean)}`, 862, 290, 25, DIM, 600);
  }

  // ------------------------------------------------ épuré

  private bare(v: Vehicle, gear: string, wake: number, hue: string): void {
    const { now: n } = this;
    this.speed(W / 2, 160, 236, wake, hue);
    this.say('km/h', W / 2, 278, 28, DIM, 600);
    this.say(gear, 170, 160, 92, this.hot ? RED : hue);
    this.bar(80, 236, 180, 8, wake >= 0 ? wake : this.effort, this.hot ? RED : hue);
    const x = W - 170;
    if (v.power) this.count(`${Math.round(n.soc * 100)}`, '%', x, 160, 74, n.soc < 0.22 ? this.charge(n.soc) : INK);
    else this.count(`${this.range.km(this.left(v))}`, 'km', x, 160, 74, n.fuel < 0.12 ? RED : INK);
    this.bar(x - 90, 236, 180, 8, v.power ? n.soc : n.fuel, v.power ? this.charge(n.soc) : n.fuel < 0.22 ? this.tank(n.fuel) : '#dfe6ee');
  }

  /** Hybride : d'où vient la force en ce moment. */
  private flow(v: Vehicle): [string, string] {
    if (!v.engine.running) return this.back2 ? ['RÉCUPÉRATION', GREEN] : ['ÉLECTRIQUE', BLUE];
    return this.back2 ? ['RECHARGE', GREEN] : this.now.kW > 1 ? ['LES DEUX MOTEURS', BLUE] : ['THERMIQUE', AMBER];
  }
}
