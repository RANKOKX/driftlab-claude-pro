import { clamp } from '../sim/math';
import type { HybridMode } from '../sim/powerManager';
import { DRIVE_MODES, type AllDrive, type DriveMode, type Vehicle } from '../sim/vehicle';
import { FONT } from './cluster';

/** Taille du dessin (pixels) : assez fin pour rester net quand on se penche sur l'écran. */
export const SCREEN = { w: 1024, h: 588 };

export type ScreenPage = 'conduite' | 'energie' | 'roues' | 'carte' | 'voiture' | 'lumiere';

/** Ce que l'écran peut demander au reste du jeu. */
export interface ScreenLink {
  drawMap: ((c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle, zoom: number) => void) | null;
  drive: () => DriveMode;
  setDrive: (m: DriveMode) => void;
  hybrid: () => HybridMode;
  setHybrid: (m: HybridMode) => void;
  all: () => AllDrive;
  setAll: (m: AllDrive) => void;
  /** LED : présentes ? couleur choisie, effet. */
  glow: () => { on: boolean; color: string; fx: string };
  setGlow: (p: { color?: string; fx?: string }) => void;
  act: (id: 'demarrer' | 'phares' | 'portes' | 'coffre' | 'capot' | 'vitres' | 'warning' | 'carte') => void;
  state: (id: 'phares' | 'portes' | 'coffre' | 'capot' | 'vitres' | 'warning') => boolean;
}

export const MODES: Record<DriveMode, { name: string; text: string; css: string; bars: [string, number][] }> = {
  eco: { name: 'Éco', text: 'Pédale douce, rapports longs, récupération forte', css: '#2be88a', bars: [['Accélérateur', 0.35], ['Boîte', 0.3], ['Direction', 0.4], ['Glisse permise', 0.2]] },
  confort: { name: 'Confort', text: 'Le réglage de tous les jours', css: '#4a93ff', bars: [['Accélérateur', 0.6], ['Boîte', 0.55], ['Direction', 0.5], ['Glisse permise', 0.4]] },
  sport: { name: 'Sport', text: 'Réponse vive, moteur haut dans les tours, volant ferme', css: '#ff4432', bars: [['Accélérateur', 1], ['Boîte', 0.95], ['Direction', 0.9], ['Glisse permise', 0.85]] },
};
const HYBRID: { id: HybridMode; name: string; text: string }[] = [
  { id: 'recharge', name: 'Recharge', text: 'Le moteur remplit la batterie' },
  { id: 'electrique', name: 'Électrique', text: 'Batterie seule, sans carburant' },
  { id: 'auto', name: 'Les deux', text: 'Chacun quand il est le meilleur' },
];
const ALL: { id: AllDrive; name: string; text: string }[] = [
  { id: 'auto', name: 'Auto', text: 'Le couple va où ça accroche' },
  { id: 'bloque', name: 'Bloqué', text: 'Les deux ponts tournent ensemble' },
  { id: 'deux', name: '2 roues', text: 'Un seul essieu pousse' },
];
export const GLOW_SWATCHES: [string, string][] = [['mode', 'Mode'], ['#ff2a1c', ''], ['#ffb020', ''], ['#2cff7a', ''], ['#1ff0ff', ''], ['#2a7bff', ''], ['#a03cff', ''], ['#ff3f9f', ''], ['#ffffff', '']];
const FX: [string, string][] = [['fixe', 'Fixe'], ['respire', 'Respiration'], ['arc', 'Arc-en-ciel'], ['vitesse', 'Suit le moteur']];

interface Zone {
  x: number;
  y: number;
  w: number;
  h: number;
  run: () => void;
}

const INK = '#eef3f8';
const DIM = '#8e9aab';
const CARD = '#18202b';
const LINE = '#2a3543';
const NAV = 142;
const TOP = 56;

/**
 * Écran central de la voiture. Tout y est vrai : les modes agissent sur la pédale, la boîte, la direction, les aides et les moteurs électriques ;
 * les barres de couple et les flux d'énergie lisent la physique.
 */
export class CarScreen {
  page: ScreenPage = 'conduite';
  link: ScreenLink | null = null;
  private zones: Zone[] = [];
  private zoom = 420;
  private t = 0;
  /** Éclat du dernier endroit touché. */
  private hit = { x: 0, y: 0, k: 0 };
  /** Couples et puissances lissés, pour des barres lisibles. */
  private readonly drive = [0, 0, 0, 0];
  private kW = 0;
  private engineKW = 0;
  /** À redessiner tout de suite (on vient de le toucher). */
  dirty = true;

  /** Touche l'écran à cet endroit (0 à 1, origine en haut à gauche). @returns vrai si quelque chose a réagi. */
  tap(u: number, v: number): boolean {
    const [x, y] = [u * SCREEN.w, v * SCREEN.h];
    this.hit = { x, y, k: 1 };
    this.dirty = true;
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) {
        z.run();
        return true;
      }
    }
    return false;
  }
  /** Y a-t-il un bouton à cet endroit ? */
  over(u: number, v: number): boolean {
    const [x, y] = [u * SCREEN.w, v * SCREEN.h];
    return this.zones.some((z) => x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h);
  }

  pages(v: Vehicle): [ScreenPage, string][] {
    const out: [ScreenPage, string][] = [['conduite', 'Conduite'], ['energie', v.power ? 'Énergie' : 'Moteur'], ['roues', v.both ? '4 roues' : 'Roues'], ['carte', 'Carte'], ['voiture', 'Voiture']];
    if (this.link?.glow().on) out.push(['lumiere', 'Lumière']);
    return out;
  }

  draw(c: CanvasRenderingContext2D, v: Vehicle, power: number, dt: number): void {
    const { w: W, h: H } = SCREEN;
    this.t += dt;
    this.dirty = false;
    this.zones = [];
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = power ? '#0b1017' : '#040506';
    c.fillRect(0, 0, W, H);
    const L = this.link;
    if (!L) return;
    if (!power) {
      if (v.electrical.voltage > 7) this.veille(c, v, L);
      return;
    }
    const k = 1 - Math.exp(-dt / 0.22);
    [v.driveFL, v.driveFR, v.driveL, v.driveR].forEach((x, i) => (this.drive[i] += (x - this.drive[i]) * k));
    this.kW += ((v.power?.power ?? 0) / 1000 - this.kW) * k;
    this.engineKW += (v.clutchPower / 1000 - this.engineKW) * k;
    const pages = this.pages(v);
    if (!pages.some(([p]) => p === this.page)) this.page = 'conduite';
    const mode = MODES[L.drive()];

    // ---- menu de gauche
    c.fillStyle = '#080c12';
    c.fillRect(0, 0, NAV, H);
    const step = H / pages.length;
    pages.forEach(([p, name], i) => {
      const y = i * step;
      const on = p === this.page;
      if (on) {
        c.fillStyle = CARD;
        c.fillRect(0, y, NAV, step);
        c.fillStyle = mode.css;
        c.fillRect(0, y, 6, step);
      }
      icon(c, p, NAV / 2, y + step / 2 - 14, 19, on ? mode.css : DIM);
      this.text(c, name, NAV / 2, y + step / 2 + 26, 21, on ? INK : DIM, 'center', 600);
      this.zone(0, y, NAV, step, () => (this.page = p));
    });

    // ---- bandeau : vitesse, mode, réserve
    this.text(c, `${Math.round(Math.abs(v.speed) * 3.6)} km/h`, NAV + 26, TOP / 2 + 2, 28, INK, 'left', 700);
    this.text(c, mode.name, (NAV + W) / 2, TOP / 2 + 2, 25, mode.css, 'center', 700);
    const stock = [v.thermal ? `${v.fuel.volumeL.toFixed(0)} L` : '', v.power ? `${(100 * v.power.battery.soc).toFixed(0)} %` : ''].filter(Boolean).join('  ·  ');
    this.text(c, stock, W - 26, TOP / 2 + 2, 26, DIM, 'right', 600);
    c.fillStyle = LINE;
    c.fillRect(NAV, TOP, W - NAV, 2);

    c.save();
    c.beginPath();
    c.rect(NAV, TOP + 2, W - NAV, H - TOP - 2);
    c.clip();
    if (this.page === 'conduite') this.conduite(c, L);
    else if (this.page === 'energie') this.energie(c, v, L);
    else if (this.page === 'roues') this.roues(c, v, L);
    else if (this.page === 'carte') this.carte(c, v, L);
    else if (this.page === 'voiture') this.voiture(c, v, L);
    else this.lumiere(c, L);
    c.restore();
    if (this.hit.k > 0.05) {
      c.globalAlpha = 0.35 * this.hit.k;
      c.fillStyle = '#fff';
      c.beginPath();
      c.arc(this.hit.x, this.hit.y, 20 + 46 * (1 - this.hit.k), 0, 7);
      c.fill();
      c.globalAlpha = 1;
      this.hit.k *= Math.exp(-dt / 0.13);
    }
  }

  /** Contact coupé : l'écran attend, avec un grand bouton pour démarrer. */
  private veille(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const { w: W, h: H } = SCREEN;
    const css = MODES[L.drive()].css;
    const g = c.createRadialGradient(W / 2, H * 0.46, 20, W / 2, H * 0.46, 460);
    g.addColorStop(0, `${css}30`);
    g.addColorStop(1, '#070a0f00');
    c.fillStyle = '#070a0f';
    c.fillRect(0, 0, W, H);
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    this.text(c, 'DRIFTLAB', W / 2, 62, 34, INK, 'center', 800);
    const [x, y, r] = [W / 2, H * 0.47, 118];
    const breath = 0.5 + 0.5 * Math.sin(this.t * 2.4);
    c.beginPath();
    c.arc(x, y, r + 12, 0, 7);
    c.strokeStyle = css;
    c.globalAlpha = 0.35 + 0.65 * breath;
    c.lineWidth = 7;
    c.stroke();
    c.globalAlpha = 1;
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fillStyle = CARD;
    c.fill();
    c.beginPath();
    c.arc(x, y - 26, 30, -Math.PI / 2 + 0.6, 1.5 * Math.PI - 0.6);
    c.moveTo(x, y - 66);
    c.lineTo(x, y - 30);
    c.strokeStyle = INK;
    c.lineWidth = 8;
    c.lineCap = 'round';
    c.stroke();
    this.text(c, 'Démarrer', x, y + 48, 34, INK, 'center', 700);
    this.zone(x - r - 14, y - r - 14, 2 * r + 28, 2 * r + 28, () => L.act('demarrer'));
    const stock = [v.thermal ? `${v.fuel.volumeL.toFixed(0)} L de ${v.spec.engine.diesel ? 'gazole' : 'carburant'}` : '', v.power ? `batterie ${(100 * v.power.battery.soc).toFixed(0)} %` : ''].filter(Boolean).join('   ·   ');
    this.text(c, stock, W / 2, H - 70, 27, DIM, 'center', 600);
  }

  // ================================================================ outils de dessin
  private zone(x: number, y: number, w: number, h: number, run: () => void): void {
    this.zones.push({ x, y, w, h, run });
  }
  private text(c: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', weight = 500, max?: number): void {
    c.font = `${weight} ${size}px ${FONT}`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    if (max) c.fillText(s, x, y, max);
    else c.fillText(s, x, y);
  }
  private box(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke = '', line = 3): void {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fillStyle = fill;
    c.fill();
    if (!stroke) return;
    c.strokeStyle = stroke;
    c.lineWidth = line;
    c.stroke();
  }
  /** Lignes d'un texte dans une largeur donnée. */
  private wrap(c: CanvasRenderingContext2D, s: string, x: number, y: number, w: number, size: number, color: string): void {
    c.font = `500 ${size}px ${FONT}`;
    let line = '';
    let row = 0;
    for (const word of s.split(' ')) {
      if (line && c.measureText(`${line} ${word}`).width > w) {
        this.text(c, line, x, y + row++ * size * 1.25, size, color, 'center');
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    this.text(c, line, x, y + row * size * 1.25, size, color, 'center');
  }
  /** Rangée de grands boutons. */
  private choices(c: CanvasRenderingContext2D, list: { name: string; text: string; css: string; on: boolean; run: () => void }[], y: number, h: number): void {
    const gap = 18;
    const w = (SCREEN.w - NAV - 2 * 24 - gap * (list.length - 1)) / list.length;
    list.forEach((q, i) => {
      const x = NAV + 24 + i * (w + gap);
      this.box(c, x, y, w, h, 20, q.on ? `${q.css}2e` : CARD, q.on ? q.css : LINE, q.on ? 5 : 2);
      this.text(c, q.name, x + w / 2, y + h * 0.36, Math.min(40, h * 0.27), q.on ? '#fff' : INK, 'center', 700, w - 24);
      this.wrap(c, q.text, x + w / 2, y + h * 0.63, w - 34, 20, q.on ? '#d5dde7' : DIM);
      this.zone(x, y, w, h, q.run);
    });
  }

  // ================================================================ pages
  private conduite(c: CanvasRenderingContext2D, L: ScreenLink): void {
    const now = L.drive();
    this.choices(c, DRIVE_MODES.map((id) => ({ ...MODES[id], on: id === now, run: () => L.setDrive(id) })), TOP + 24, 224);
    const m = MODES[now];
    m.bars.forEach(([name, k], i) => {
      const x = NAV + 24 + (i % 2) * 424;
      const y = 336 + Math.floor(i / 2) * 96;
      this.text(c, name, x, y, 24, INK, 'left', 600);
      this.box(c, x, y + 24, 392, 16, 8, CARD);
      this.box(c, x, y + 24, 392 * k, 16, 8, m.css);
    });
    this.text(c, L.glow().on && L.glow().color === 'mode' ? 'Les LED de la voiture suivent ce mode.' : 'Le mode agit sur le moteur, la boîte, la direction et les aides.', NAV + 24, SCREEN.h - 36, 21, DIM);
  }

  private energie(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const p = v.power;
    const hybrid = !!p && v.thermal;
    let y0 = TOP + 24;
    if (hybrid) {
      const now = L.hybrid();
      this.choices(c, HYBRID.map((q) => ({ ...q, css: '#25d7e8', on: q.id === now, run: () => L.setHybrid(q.id) })), y0, 158);
      y0 += 176;
    }
    const H = SCREEN.h - y0 - 20;
    const cy = y0 + H * 0.46;
    if (!p) {
      // moteur thermique seul : puissance, régime, températures, consommation
      const e = v.engine;
      const kmh = Math.abs(v.speed) * 3.6;
      const l100 = kmh > 8 && e.running ? clamp((e.fuelFlowKgs / v.spec.fuel.density) * 3600 * (100 / kmh), 0, 99) : 0;
      const cards: [string, string, string][] = [
        ['Puissance', `${Math.max(0, this.engineKW * 1.3596).toFixed(0)}`, 'ch'],
        ['Régime', `${(Math.round(v.rpm / 50) * 50).toLocaleString('fr-FR')}`, 'tr/min'],
        ['Consommation', l100 ? l100.toFixed(1).replace('.', ',') : '—', kmh > 8 ? 'L/100 km' : ''],
        ['Eau', v.cooling.water.toFixed(0), '°C'],
        ['Huile', v.cooling.oilBar.toFixed(1).replace('.', ','), 'bar'],
        e.boost ? ['Turbo', Math.max(0, e.boost.bar).toFixed(2).replace('.', ','), 'bar'] : ['Carburant', v.fuel.volumeL.toFixed(0), 'L'],
      ];
      cards.forEach(([n, x, u], i) => {
        const [w, h] = [264, 216];
        const px = NAV + 24 + (i % 3) * (w + 21);
        const py = y0 + Math.floor(i / 3) * (h + 20);
        this.box(c, px, py, w, h, 20, CARD, LINE, 2);
        this.text(c, n, px + 24, py + 40, 25, DIM, 'left', 600);
        this.text(c, x, px + 24, py + 116, 66, INK, 'left', 700, w - 48);
        this.text(c, u, px + 24, py + 178, 24, DIM);
      });
      return;
    }
    // schéma : moteur thermique, batterie, roues ; les points courent dans le sens de l'énergie
    const [xa, xb, xc] = [NAV + 150, (NAV + SCREEN.w) / 2, SCREEN.w - 150];
    const em = this.kW;
    const en = hybrid ? Math.max(0, this.engineKW) : 0;
    const flow = (x1: number, x2: number, y: number, kw: number, css: string): void => {
      c.strokeStyle = LINE;
      c.lineWidth = 8;
      c.beginPath();
      c.moveTo(x1, y);
      c.lineTo(x2, y);
      c.stroke();
      if (Math.abs(kw) < 0.6) return;
      const n = 6;
      const s = (this.t * (0.35 + Math.min(Math.abs(kw) / 120, 1.4))) % 1;
      c.fillStyle = css;
      for (let i = 0; i < n; i++) {
        let u = (i + s) / n;
        if (kw < 0) u = 1 - u;
        c.beginPath();
        c.arc(x1 + (x2 - x1) * u, y, 7 + Math.min(Math.abs(kw) / 40, 5), 0, 7);
        c.fill();
      }
    };
    const node = (x: number, y: number, ic: string, name: string, val: string, css: string): void => {
      this.box(c, x - 92, y - 62, 184, 124, 22, CARD, css, 3);
      icon(c, ic, x, y - 26, 20, css);
      this.text(c, name, x, y + 12, 21, DIM, 'center', 600);
      this.text(c, val, x, y + 41, 26, INK, 'center', 700);
    };
    const green = '#2be88a';
    const amber = '#ffb63d';
    if (hybrid) {
      const recharging = em < -0.6;
      flow(xa + 92, xb - 92, cy, en, amber);
      flow(xb + 92, xc - 92, cy, em, recharging ? green : '#25d7e8');
      node(xa, cy, 'moteur', v.engine.running ? 'Moteur' : 'Moteur coupé', `${Math.round(en)} kW`, v.engine.running ? amber : LINE);
      node(xb, cy, 'roue', 'Roues', `${Math.round(v.wheelPower / 1000)} kW`, INK);
      node(xc, cy, 'batterie', recharging ? 'Batterie en charge' : 'Batterie', `${Math.abs(Math.round(em))} kW`, recharging ? green : '#25d7e8');
    } else {
      const back = em < -0.6;
      flow(xa + 92, xc - 92, cy, em, back ? green : '#25d7e8');
      node(xa, cy, 'batterie', back ? 'Récupération' : 'Batterie', `${Math.abs(Math.round(em))} kW`, back ? green : '#25d7e8');
      node(xc, cy, 'roue', 'Roues', `${Math.round(v.wheelPower / 1000)} kW`, INK);
      this.text(c, back ? 'Freiner recharge la batterie' : `${Math.round(v.whPerKm)} Wh par kilomètre en moyenne`, xb, y0 + 34, 24, DIM, 'center', 600);
    }
    // charge restante
    const soc = p.battery.soc;
    const y = SCREEN.h - 58;
    this.box(c, NAV + 24, y, SCREEN.w - NAV - 48, 34, 12, CARD);
    this.box(c, NAV + 24, y, Math.max(24, (SCREEN.w - NAV - 48) * soc), 34, 12, soc < 0.15 ? '#ff4432' : green);
    const km = (p.battery.spec.kWh * 1000 * soc) / Math.max(v.whPerKm, 60);
    this.text(c, `${(100 * soc).toFixed(0)} %  ·  ${km < 10 ? km.toFixed(1).replace('.', ',') : km.toFixed(0)} km en électrique`, (NAV + SCREEN.w) / 2, y + 18, 22, '#06130c', 'center', 700);
  }

  private roues(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const both = v.both;
    let y0 = TOP + 20;
    if (both) {
      const now = L.all();
      this.choices(c, ALL.map((q) => ({ ...q, css: '#ffb63d', on: q.id === now, run: () => L.setAll(q.id) })), y0, 140);
      y0 += 156;
    }
    const [fl, fr, rl, rr] = this.drive;
    const front = Math.abs(fl) + Math.abs(fr);
    const rear = Math.abs(rl) + Math.abs(rr);
    const sum = front + rear;
    const four = both && !(L.all() === 'deux');
    const title = four ? 'Quatre roues motrices' : (v.axleR && !(v.axleF && !both && v.split === 1) && (v.split < 1 || !v.thermal || !!v.power?.unit('arriere'))) && !(v.split === 1) ? 'Propulsion : roues arrière' : 'Traction : roues avant';
    const x = NAV + 236;
    const H = SCREEN.h - y0 - 24;
    const cy = y0 + H / 2;
    const [hx, hy] = [96, Math.min(H * 0.36, 150)];
    // voiture vue de dessus, l'avant en haut
    this.box(c, x - 58, cy - hy - 34, 116, 2 * hy + 68, 44, '#111924', '#55627a', 3);
    this.box(c, x - 40, cy - hy * 0.36, 80, hy * 0.95, 20, '#0b1017', '#3a475b', 2);
    const drives: [boolean, number, number, number][] = [[v.axleF !== null, -1, -1, fl], [v.axleF !== null, 1, -1, fr], [v.axleR !== null, -1, 1, rl], [v.axleR !== null, 1, 1, rr]];
    c.lineWidth = 9;
    c.lineCap = 'round';
    const link = (on: boolean, x1: number, y1: number, x2: number, y2: number): void => {
      c.strokeStyle = on ? '#ffb63d' : LINE;
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      c.stroke();
    };
    const [fOn, rOn] = [v.axleF !== null && (four || !both || rear < front), v.axleR !== null && (four || !both || rear >= front)];
    link(fOn, x - hx + 10, cy - hy, x + hx - 10, cy - hy);
    link(rOn, x - hx + 10, cy + hy, x + hx - 10, cy + hy);
    if (four && v.split > 0 && v.split < 1) link(true, x, cy - hy, x, cy + hy);
    const top = Math.max(1200, Math.abs(fl), Math.abs(fr), Math.abs(rl), Math.abs(rr));
    drives.forEach(([, sx, sy, T], i) => {
      const [wx, wy] = [x + sx * hx, cy + sy * hy];
      const slip = v.corners[i].slipSpeed > 2.5;
      this.box(c, wx - 17, wy - 38, 34, 76, 10, '#0d131b', slip ? '#ff4432' : '#66748c', 3);
      const k = clamp(Math.abs(T) / top, 0, 1);
      if (k > 0.02) this.box(c, wx - 12, wy + 33 - 66 * k, 24, 66 * k, 6, T < 0 ? '#2be88a' : '#ffb63d');
      this.text(c, `${Math.round(Math.abs(T) / 10) * 10}`, wx + sx * 32, wy, 21, k > 0.02 ? INK : DIM, sx < 0 ? 'right' : 'left', 600);
    });
    // répartition
    const x2 = NAV + 480;
    this.text(c, title, x2, y0 + 42, 31, INK, 'left', 700, SCREEN.w - x2 - 24);
    const pf = sum > 60 ? front / sum : both ? (four ? 0.5 : v.split === 1 ? 1 : 0) : v.axleF && !v.axleR ? 1 : 0;
    for (const [n, k, yy] of [['Avant', pf, y0 + 104], ['Arrière', 1 - pf, y0 + 178]] as const) {
      this.text(c, n, x2, yy, 24, DIM, 'left', 600);
      this.text(c, `${Math.round(100 * k)} %`, SCREEN.w - 28, yy, 27, INK, 'right', 700);
      this.box(c, x2, yy + 20, SCREEN.w - x2 - 28, 16, 8, CARD);
      if (k > 0.01) this.box(c, x2, yy + 20, Math.max(16, (SCREEN.w - x2 - 28) * k), 16, 8, '#ffb63d');
    }
    if (H > 290) this.wrap2(c, both ? 'Couple reçu par chaque roue, en N·m. Rouge : elle patine.' : 'Seul un essieu est moteur. Les quatre roues motrices se choisissent au garage, dans « Boîte ».', x2, y0 + 252, SCREEN.w - x2 - 28);
  }
  private wrap2(c: CanvasRenderingContext2D, s: string, x: number, y: number, w: number): void {
    c.font = `500 21px ${FONT}`;
    let line = '';
    let row = 0;
    for (const word of s.split(' ')) {
      if (line && c.measureText(`${line} ${word}`).width > w) {
        this.text(c, line, x, y + row++ * 27, 21, DIM);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    this.text(c, line, x, y + row * 27, 21, DIM);
  }

  private carte(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const [x, y, w, h] = [NAV, TOP + 2, SCREEN.w - NAV, SCREEN.h - TOP - 2];
    c.save();
    c.translate(x, y);
    L.drawMap?.(c, w, h, v, this.zoom);
    c.restore();
    const b = (bx: number, by: number, s: string, run: () => void, bw = 76): void => {
      this.box(c, bx, by, bw, 76, 18, '#0b1017e6', '#46536a', 2);
      this.text(c, s, bx + bw / 2, by + 40, s.length > 1 ? 24 : 44, INK, 'center', 700);
      this.zone(bx, by, bw, 76, run);
    };
    b(SCREEN.w - 96, y + 18, '+', () => (this.zoom = Math.max(180, this.zoom / 1.5)));
    b(SCREEN.w - 96, y + 106, '−', () => (this.zoom = Math.min(3200, this.zoom * 1.5)));
    b(SCREEN.w - 226, SCREEN.h - 96, 'Ouvrir la carte', () => L.act('carte'), 206);
  }

  private voiture(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const x = NAV + 200;
    const y = TOP + 40;
    this.box(c, x - 60, y + 20, 120, 400, 46, '#111924', '#55627a', 3);
    v.tires.forEach((p, i) => {
      const px = x + (i % 2 ? 84 : -84);
      const py = y + (i < 2 ? 104 : 340);
      const lost = v.corners[i].lost;
      const bad = lost || p.pressureBar < 1.2;
      const css = bad ? '#ff4432' : p.pressureBar < 1.8 ? '#ffb63d' : '#2be88a';
      this.box(c, px - 16, py - 44, 32, 88, 9, css);
      const side = i % 2 ? 'left' : 'right';
      const tx = px + (i % 2 ? 28 : -28);
      this.text(c, lost ? '—' : p.pressureBar.toFixed(1).replace('.', ','), tx, py - 12, 34, INK, side, 700);
      this.text(c, lost ? '' : `${p.surfC.toFixed(0)} °C`, tx, py + 22, 20, DIM, side);
    });
    this.text(c, 'Pneus : bar et température', x, SCREEN.h - 36, 20, DIM, 'center');
    const list = [['phares', 'Phares', 'Allumés', 'Éteints'], ['portes', 'Portières', 'Ouvertes', 'Fermées'], ['coffre', 'Coffre', 'Ouvert', 'Fermé'], ['capot', 'Capot', 'Ouvert', 'Fermé'], ['vitres', 'Vitres', 'Baissées', 'Fermées'], ['warning', 'Détresse', 'En marche', 'Arrêt']] as const;
    list.forEach(([id, name, yes, no], i) => {
      const [w, h] = [222, 116];
      const bx = NAV + 412 + (i % 2) * (w + 18);
      const by = TOP + 28 + Math.floor(i / 2) * (h + 16);
      const on = L.state(id);
      this.box(c, bx, by, w, h, 18, on ? '#4a93ff33' : CARD, on ? '#4a93ff' : LINE, on ? 4 : 2);
      this.text(c, name, bx + w / 2, by + 44, 28, INK, 'center', 700);
      this.text(c, on ? yes : no, bx + w / 2, by + 80, 20, DIM, 'center');
      this.zone(bx, by, w, h, () => L.act(id));
    });
    const nos = v.spec.nitro;
    if (nos) {
      const [bx, by, w] = [NAV + 412, SCREEN.h - 68, 462];
      this.box(c, bx, by, w, 40, 12, CARD);
      if (v.nitroKg > 0) this.box(c, bx, by, Math.max(24, (w * v.nitroKg) / nos.kg), 40, 12, v.nitroOn ? '#ff8a1f' : '#3f8cff');
      this.text(c, `Nitro : ${v.nitroKg.toFixed(1).replace('.', ',')} kg  ·  Maj droite`, bx + w / 2, by + 21, 21, '#fff', 'center', 700);
    }
  }

  private lumiere(c: CanvasRenderingContext2D, L: ScreenLink): void {
    const g = L.glow();
    this.text(c, 'Couleur des LED', NAV + 26, TOP + 46, 27, INK, 'left', 700);
    GLOW_SWATCHES.forEach(([hex], i) => {
      const [bx, by] = [NAV + 76 + (i % 5) * 164, TOP + 142 + Math.floor(i / 5) * 148];
      const on = g.color === hex;
      if (hex === 'mode') {
        ['#2be88a', '#4a93ff', '#ff4432'].forEach((q, n) => {
          c.beginPath();
          c.moveTo(bx, by);
          c.arc(bx, by, 48, -Math.PI / 2 + (n * 2 * Math.PI) / 3, -Math.PI / 2 + ((n + 1) * 2 * Math.PI) / 3);
          c.closePath();
          c.fillStyle = q;
          c.fill();
        });
        this.text(c, 'Selon le mode', bx, by + 70, 19, on ? INK : DIM, 'center', 600);
      } else {
        c.beginPath();
        c.arc(bx, by, 48, 0, 7);
        c.fillStyle = hex;
        c.fill();
      }
      if (on) {
        c.beginPath();
        c.arc(bx, by, 57, 0, 7);
        c.strokeStyle = '#fff';
        c.lineWidth = 5;
        c.stroke();
      }
      this.zone(bx - 66, by - 62, 132, 124, () => L.setGlow({ color: hex }));
    });
    FX.forEach(([id, name], i) => {
      const w = 200;
      const [bx, by] = [NAV + 24 + i * (w + 14), SCREEN.h - 118];
      const on = g.fx === id;
      this.box(c, bx, by, w, 82, 18, on ? '#4a93ff33' : CARD, on ? '#4a93ff' : LINE, on ? 4 : 2);
      this.text(c, name, bx + w / 2, by + 43, 24, INK, 'center', 600, w - 20);
      this.zone(bx, by, w, 82, () => L.setGlow({ fx: id }));
    });
  }
}

/** Petits pictogrammes dessinés au trait, centrés en (x, y), rayon r. */
function icon(c: CanvasRenderingContext2D, id: string, x: number, y: number, r: number, css: string): void {
  c.save();
  c.translate(x, y);
  c.scale(r / 20, r / 20);
  c.strokeStyle = c.fillStyle = css;
  c.lineWidth = 3.6;
  c.lineCap = c.lineJoin = 'round';
  const path = (...p: number[]): void => {
    c.beginPath();
    for (let i = 0; i < p.length; i += 2) (i ? c.lineTo(p[i], p[i + 1]) : c.moveTo(p[i], p[i + 1]));
    c.stroke();
  };
  const circle = (cx: number, cy: number, q: number): void => {
    c.beginPath();
    c.arc(cx, cy, q, 0, 7);
    c.stroke();
  };
  if (id === 'conduite') {
    circle(0, 0, 17);
    circle(0, 0, 5);
    path(-16, -2, -5, 0);
    path(16, -2, 5, 0);
    path(0, 5, 0, 17);
  } else if (id === 'energie') {
    c.beginPath();
    c.moveTo(3, -19);
    c.lineTo(-11, 3);
    c.lineTo(-1, 3);
    c.lineTo(-3, 19);
    c.lineTo(11, -4);
    c.lineTo(1, -4);
    c.closePath();
    c.fill();
  } else if (id === 'roues' || id === 'roue') {
    if (id === 'roue') {
      circle(0, 0, 17);
      circle(0, 0, 8);
    } else {
      path(-13, -12, 13, -12);
      path(-13, 12, 13, 12);
      path(0, -12, 0, 12);
      for (const [a, b] of [[-14, -12], [14, -12], [-14, 12], [14, 12]]) c.fillRect(a - 3.5, b - 7, 7, 14);
    }
  } else if (id === 'carte') {
    path(-17, -11, -6, -15, 6, -11, 17, -15, 17, 11, 6, 15, -6, 11, -17, 15, -17, -11);
    path(-6, -15, -6, 11);
    path(6, -11, 6, 15);
  } else if (id === 'voiture') {
    path(-19, 6, -19, -1, -12, -3, -7, -11, 8, -11, 13, -3, 19, -1, 19, 6, -19, 6);
    circle(-10, 7, 4);
    circle(10, 7, 4);
  } else if (id === 'lumiere') {
    circle(0, -4, 10);
    path(-4, 9, 4, 9);
    path(-3, 14, 3, 14);
  } else if (id === 'moteur') {
    path(-15, -5, -15, 9, -8, 9, -4, 13, 9, 13, 9, 7, 15, 7, 15, -3, 9, -3, 9, -8, -9, -8, -9, -5, -15, -5);
    path(-4, -14, 4, -14);
    path(0, -14, 0, -8);
  } else if (id === 'batterie') {
    path(-16, -9, 16, -9, 16, 11, -16, 11, -16, -9);
    path(-9, -13, -5, -13);
    path(5, -13, 9, -13);
    path(-9, 1, -3, 1);
    path(4, 1, 10, 1);
    path(7, -2, 7, 4);
  }
  c.restore();
}
