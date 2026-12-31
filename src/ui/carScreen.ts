import { clamp } from '../sim/math';
import type { HybridMode } from '../sim/powerManager';
import { DRIVE_MODES, type AllDrive, type DriveMode, type Vehicle } from '../sim/vehicle';
import { FONT } from './cluster';

/** Taille du dessin (unités), et finesse réelle de l'image (`k` pixels par unité). */
export const SCREEN = { w: 1024, h: 588, k: 1.25 };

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

/** Modes de conduite. `css` : couleur des LED de la voiture ; `tone` : la même idée en teinte mate, pour l'écran. */
export const MODES: Record<DriveMode, { name: string; text: string; css: string; tone: string; bars: [string, number][] }> = {
  eco: { name: 'Éco', text: 'Pédale douce, consomme moins', css: '#2be88a', tone: '#3f8f63', bars: [['Accélérateur', 0.35], ['Boîte', 0.3], ['Direction', 0.4], ['Glisse permise', 0.2]] },
  confort: { name: 'Confort', text: 'Le réglage de tous les jours', css: '#4a93ff', tone: '#2f6cb3', bars: [['Accélérateur', 0.6], ['Boîte', 0.55], ['Direction', 0.5], ['Glisse permise', 0.4]] },
  sport: { name: 'Sport', text: 'Réponse vive, volant ferme', css: '#ff4432', tone: '#b8412f', bars: [['Accélérateur', 1], ['Boîte', 0.95], ['Direction', 0.9], ['Glisse permise', 0.85]] },
};
const HYBRID: { id: HybridMode; name: string; text: string; tone: string; icon: Glyph }[] = [
  { id: 'recharge', name: 'Recharge', text: 'Le moteur remplit la batterie', tone: '#3f8f63', icon: 'batterie' },
  { id: 'electrique', name: 'Électrique', text: 'Batterie seule', tone: '#2f6cb3', icon: 'energie' },
  { id: 'auto', name: 'Les deux', text: 'Chacun à son meilleur moment', tone: '#6a5aa8', icon: 'moteur' },
];
const ALL: { id: AllDrive; name: string; text: string; tone: string }[] = [
  { id: 'auto', name: 'Auto', text: 'Le couple va où ça accroche', tone: '#c0762c' },
  { id: 'bloque', name: 'Bloqué', text: 'Les deux ponts ensemble', tone: '#a34a3a' },
  { id: 'deux', name: '2 roues', text: 'Un seul essieu pousse', tone: '#52688c' },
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

const INK = '#f4f6fa';
const DIM = '#a3afc2';
const CARD = '#1d2738';
const CARD2 = '#28344a';
const LINE = '#3a4963';
const RED = '#c4472f';
const AMBER = '#c8812f';
const GREEN = '#469a6c';
const NAV = 176;
const TOP = 62;
/** Couleur de chaque page : mate, comme les tuiles d'un tableau de bord moderne, jamais lumineuse. */
const TONE: Record<ScreenPage, string> = { conduite: '#2f6cb3', energie: '#3f8f63', roues: '#c0762c', carte: '#2b8790', voiture: '#6a5aa8', lumiere: '#a64f78' };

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
    const out: [ScreenPage, string][] = [['conduite', 'Conduite'], ['energie', v.power ? 'Énergie' : 'Moteur'], ['roues', v.both ? '4 roues motrices' : 'Roues motrices'], ['carte', 'Carte'], ['voiture', 'Véhicule']];
    if (this.link?.glow().on) out.push(['lumiere', 'Lumière']);
    return out;
  }

  draw(c: CanvasRenderingContext2D, v: Vehicle, power: number, dt: number): void {
    const { w: W, h: H, k: S } = SCREEN;
    this.t += dt;
    this.dirty = false;
    this.zones = [];
    c.setTransform(S, 0, 0, S, 0, 0);
    if (!power) {
      c.fillStyle = '#040506';
      c.fillRect(0, 0, W, H);
      if (this.link && v.electrical.voltage > 7) this.veille(c, v, this.link);
      return;
    }
    this.ground(c);
    const L = this.link;
    if (!L) return;
    const k = 1 - Math.exp(-dt / 0.22);
    [v.driveFL, v.driveFR, v.driveL, v.driveR].forEach((x, i) => (this.drive[i] += (x - this.drive[i]) * k));
    this.kW += ((v.power?.power ?? 0) / 1000 - this.kW) * k;
    this.engineKW += (v.clutchPower / 1000 - this.engineKW) * k;
    const pages = this.pages(v);
    if (!pages.some(([p]) => p === this.page)) this.page = 'conduite';
    const mode = MODES[L.drive()];

    // ---- bande de gauche : une tuile de couleur par page
    c.fillStyle = '#0b111b';
    c.fillRect(0, 0, NAV, H);
    const step = H / pages.length;
    pages.forEach(([p, name], i) => {
      const y = i * step;
      const on = p === this.page;
      if (on) {
        c.fillStyle = CARD2;
        c.fillRect(0, y, NAV, step);
        c.fillStyle = INK;
        c.fillRect(0, y + 10, 5, step - 20);
      }
      const two = name.length > 11;
      const size = Math.min(52, step - (two ? 50 : 40));
      badge(c, p, NAV / 2, y + 9 + size / 2, size, TONE[p], on ? 1 : 0.82);
      const css = on ? INK : DIM;
      if (two) {
        const cut = name.lastIndexOf(' ');
        this.text(c, name.slice(0, cut), NAV / 2, y + size + 22, 18, css, 'center', 600);
        this.text(c, name.slice(cut + 1), NAV / 2, y + size + 40, 18, css, 'center', 600);
      } else this.text(c, name, NAV / 2, y + size + 25, 21, css, 'center', 600);
      this.zone(0, y, NAV, step, () => (this.page = p));
    });

    // ---- bandeau : vitesse, mode, réserve, heure
    const mid = TOP / 2 + 2;
    this.text(c, `${Math.round(Math.abs(v.speed) * 3.6)}`, NAV + 26, mid, 36, INK, 'left', 700);
    const sw = c.measureText(`${Math.round(Math.abs(v.speed) * 3.6)}`).width;
    this.text(c, 'km/h', NAV + 34 + sw, mid + 4, 21, DIM, 'left', 600);
    this.box(c, (NAV + W) / 2 - 78, 13, 156, 40, 20, mode.tone);
    this.text(c, mode.name, (NAV + W) / 2, 34, 23, INK, 'center', 700);
    const stock = [v.thermal ? `${v.fuel.volumeL.toFixed(0)} L` : '', v.power ? `${(100 * v.power.battery.soc).toFixed(0)} %` : ''].filter(Boolean).join('  ·  ');
    const clock = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    this.text(c, clock, W - 24, mid, 25, INK, 'right', 600);
    this.text(c, stock, W - 118, mid, 24, DIM, 'right', 600);

    c.save();
    c.beginPath();
    c.rect(NAV, TOP, W - NAV, H - TOP);
    c.clip();
    if (this.page === 'conduite') this.conduite(c, L);
    else if (this.page === 'energie') this.energie(c, v, L);
    else if (this.page === 'roues') this.roues(c, v, L);
    else if (this.page === 'carte') this.carte(c, v, L);
    else if (this.page === 'voiture') this.voiture(c, v, L);
    else this.lumiere(c, L);
    c.restore();
    if (this.hit.k > 0.05) {
      c.globalAlpha = 0.28 * this.hit.k;
      c.fillStyle = '#fff';
      c.beginPath();
      c.arc(this.hit.x, this.hit.y, 20 + 46 * (1 - this.hit.k), 0, 7);
      c.fill();
      c.globalAlpha = 1;
      this.hit.k *= Math.exp(-dt / 0.13);
    }
  }

  /** Fond : un bleu nuit qui s'éclaircit à peine vers le haut, traversé de deux grandes courbes. */
  private ground(c: CanvasRenderingContext2D): void {
    const { w: W, h: H } = SCREEN;
    const g = c.createLinearGradient(NAV, 0, W, H);
    g.addColorStop(0, '#18233a');
    g.addColorStop(0.55, '#111a2a');
    g.addColorStop(1, '#0c121d');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.fillStyle = '#ffffff06';
    c.beginPath();
    c.ellipse(W * 0.95, H * 1.05, 520, 380, -0.4, 0, 7);
    c.fill();
    c.beginPath();
    c.ellipse(W * 0.78, H * 1.2, 520, 420, -0.4, 0, 7);
    c.fill();
  }

  /** Contact coupé : l'écran attend, avec un grand bouton pour démarrer. */
  private veille(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const { w: W, h: H } = SCREEN;
    const tone = MODES[L.drive()].tone;
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#131c2c');
    g.addColorStop(1, '#0a0f18');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    this.text(c, 'DRIFTLAB', W / 2, 62, 34, INK, 'center', 800);
    const [x, y, r] = [W / 2, H * 0.47, 118];
    const gas = v.service.lps > 0;
    if (gas || v.service.charge > 0) {
      // à la pompe ou branchée : l'écran montre le niveau qui monte
      const k = gas ? v.fuel.volumeL / v.fuel.spec.capacityL : v.power!.battery.soc;
      c.lineCap = 'round';
      c.lineWidth = 22;
      c.strokeStyle = CARD2;
      c.beginPath();
      c.arc(x, y, r + 8, 0, 7);
      c.stroke();
      c.strokeStyle = gas ? '#e8a13a' : '#3fc07f';
      c.beginPath();
      c.arc(x, y, r + 8, -Math.PI / 2, -Math.PI / 2 + Math.max(0.01, 2 * Math.PI * k));
      c.stroke();
      this.text(c, gas ? v.fuel.volumeL.toFixed(0) : (100 * k).toFixed(0), x, y - 8, 92, INK, 'center', 700);
      this.text(c, gas ? 'litres' : '%', x, y + 56, 30, DIM, 'center', 600);
      this.text(c, gas ? 'Plein en cours' : `Hypercharge · ${(v.charging / 1000).toFixed(0)} kW`, W / 2, H - 70, 32, INK, 'center', 600);
      return;
    }
    c.beginPath();
    c.arc(x, y, r + 12, 0, 7);
    c.strokeStyle = tone;
    c.lineWidth = 7;
    c.stroke();
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fillStyle = CARD2;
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
  /** Texte coupé en lignes dans une largeur donnée. */
  private wrap(c: CanvasRenderingContext2D, s: string, x: number, y: number, w: number, size: number, color: string): void {
    c.font = `500 ${size}px ${FONT}`;
    let line = '';
    let row = 0;
    for (const word of s.split(' ')) {
      if (line && c.measureText(`${line} ${word}`).width > w) {
        this.text(c, line, x, y + row++ * size * 1.28, size, color);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    this.text(c, line, x, y + row * size * 1.28, size, color);
  }
  /** Grandes tuiles peintes : dégradé mat et courbes, nom en bas ; la tuile choisie est cerclée de blanc. */
  private tiles(c: CanvasRenderingContext2D, list: { name: string; text: string; tone: string; icon: Glyph; on: boolean; run: () => void }[], y: number, h: number): void {
    const gap = 16;
    const w = (SCREEN.w - NAV - 2 * 22 - gap * (list.length - 1)) / list.length;
    const tall = h > 170;
    list.forEach((q, i) => {
      const x = NAV + 22 + i * (w + gap);
      c.save();
      c.beginPath();
      c.roundRect(x, y, w, h, 20);
      c.clip();
      const g = c.createLinearGradient(x, y, x + w * 0.4, y + h);
      g.addColorStop(0, shade(q.tone, q.on ? 1.08 : 0.72));
      g.addColorStop(1, shade(q.tone, q.on ? 0.66 : 0.42));
      c.fillStyle = g;
      c.fillRect(x, y, w, h);
      // deux larges courbes, un ton au-dessus : la tuile a du relief sans briller
      c.fillStyle = q.on ? '#ffffff17' : '#ffffff0c';
      for (const [a, b, s] of [[1.02, 0.1, 0.95], [0.72, 1.12, 0.62]]) {
        c.beginPath();
        c.ellipse(x + w * a, y + h * b, w * s, h * s * 0.8, -0.5, 0, 7);
        c.fill();
      }
      c.restore();
      const css = q.on ? INK : '#d5dce7';
      if (tall) {
        glyph(c, q.icon, x + 46, y + 48, 26, css);
        this.text(c, q.name, x + 22, y + h - 84, 38, css, 'left', 700, w - 40);
        this.wrap(c, q.text, x + 22, y + h - 48, w - 40, 20, q.on ? '#e6ebf2' : DIM);
      } else {
        glyph(c, q.icon, x + 38, y + 36, 19, css);
        this.text(c, q.name, x + 66, y + 38, 29, css, 'left', 700, w - 80);
        this.wrap(c, q.text, x + 20, y + 78, w - 36, 19, q.on ? '#e6ebf2' : DIM);
      }
      if (q.on) {
        c.beginPath();
        c.roundRect(x + 2.5, y + 2.5, w - 5, h - 5, 18);
        c.strokeStyle = INK;
        c.lineWidth = 5;
        c.stroke();
      }
      this.zone(x, y, w, h, q.run);
    });
  }
  /** Barre en segments pleins. */
  private segments(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, k: number, css: string, n = 12): void {
    const gap = 5;
    const s = (w - gap * (n - 1)) / n;
    for (let i = 0; i < n; i++) this.box(c, x + i * (s + gap), y, s, h, 4, i < Math.round(k * n) ? css : CARD2);
  }
  /** Voiture vue de dessus, l'avant en haut : caisse, capot, pavillon et vitres. */
  private topView(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
    const p = (dx: number, dy: number): [number, number] => [x + dx * w, y + dy * h];
    c.beginPath();
    c.moveTo(...p(-0.3, -0.49));
    c.bezierCurveTo(...p(-0.12, -0.52), ...p(0.12, -0.52), ...p(0.3, -0.49));
    c.bezierCurveTo(...p(0.46, -0.45), ...p(0.48, -0.34), ...p(0.48, -0.2));
    c.lineTo(...p(0.49, 0.28));
    c.bezierCurveTo(...p(0.49, 0.42), ...p(0.44, 0.48), ...p(0.28, 0.5));
    c.lineTo(...p(-0.28, 0.5));
    c.bezierCurveTo(...p(-0.44, 0.48), ...p(-0.49, 0.42), ...p(-0.49, 0.28));
    c.lineTo(...p(-0.48, -0.2));
    c.bezierCurveTo(...p(-0.48, -0.34), ...p(-0.46, -0.45), ...p(-0.3, -0.49));
    c.closePath();
    const g = c.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
    g.addColorStop(0, '#5d6d88');
    g.addColorStop(0.5, '#8291ab');
    g.addColorStop(1, '#5d6d88');
    c.fillStyle = g;
    c.fill();
    const glass = (a: [number, number][]): void => {
      c.beginPath();
      a.forEach((q, i) => (i ? c.lineTo(...p(...q)) : c.moveTo(...p(...q))));
      c.closePath();
      c.fillStyle = '#16202f';
      c.fill();
    };
    glass([[-0.36, -0.17], [0.36, -0.17], [0.3, -0.05], [-0.3, -0.05]]);
    glass([[-0.3, 0.28], [0.3, 0.28], [0.35, 0.37], [-0.35, 0.37]]);
    glass([[-0.4, -0.12], [-0.34, -0.03], [-0.34, 0.25], [-0.41, 0.31]]);
    glass([[0.4, -0.12], [0.34, -0.03], [0.34, 0.25], [0.41, 0.31]]);
  }

  // ================================================================ pages
  private conduite(c: CanvasRenderingContext2D, L: ScreenLink): void {
    const now = L.drive();
    const icons: Record<DriveMode, Glyph> = { eco: 'feuille', confort: 'voiture', sport: 'drapeau' };
    this.tiles(c, DRIVE_MODES.map((id) => ({ ...MODES[id], icon: icons[id], on: id === now, run: () => L.setDrive(id) })), TOP + 12, 250);
    const m = MODES[now];
    m.bars.forEach(([name, k], i) => {
      const x = NAV + 22 + (i % 2) * 410;
      const y = 352 + Math.floor(i / 2) * 92;
      this.text(c, name, x, y, 23, INK, 'left', 600);
      this.segments(c, x, y + 20, 384, 18, k, m.tone);
    });
    this.text(c, L.glow().on && L.glow().color === 'mode' ? 'Les LED de la voiture suivent ce mode.' : 'Le mode agit sur le moteur, la boîte, la direction et les aides.', NAV + 22, SCREEN.h - 34, 20, DIM);
  }

  private energie(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const p = v.power;
    const hybrid = !!p && v.thermal;
    let y0 = TOP + 12;
    if (hybrid) {
      const now = L.hybrid();
      this.tiles(c, HYBRID.map((q) => ({ ...q, on: q.id === now, run: () => L.setHybrid(q.id) })), y0, 128);
      y0 += 142;
    }
    if (!p) {
      // moteur thermique seul : puissance, régime, températures, consommation
      const e = v.engine;
      const kmh = Math.abs(v.speed) * 3.6;
      const l100 = kmh > 8 && e.running ? clamp((e.fuelFlowKgs / v.spec.fuel.density) * 3600 * (100 / kmh), 0, 99) : 0;
      const cards: [string, string, string, Glyph, string][] = [
        ['Puissance', `${Math.max(0, this.engineKW * 1.3596).toFixed(0)}`, 'ch', 'energie', AMBER],
        ['Régime', `${(Math.round(v.rpm / 50) * 50).toLocaleString('fr-FR')}`, 'tr/min', 'moteur', '#6a5aa8'],
        ['Consommation', l100 ? l100.toFixed(1).replace('.', ',') : '—', kmh > 8 ? 'L/100 km' : '', 'feuille', GREEN],
        ['Eau', v.cooling.water.toFixed(0), '°C', 'goutte', v.cooling.water > 112 ? RED : '#2f6cb3'],
        ['Huile', v.cooling.oilBar.toFixed(1).replace('.', ','), 'bar', 'goutte', '#8a6a35'],
        e.boost ? ['Turbo', Math.max(0, e.boost.bar).toFixed(2).replace('.', ','), 'bar', 'roue', '#2b8790'] : ['Carburant', v.fuel.volumeL.toFixed(0), 'L', 'pompe', '#2b8790'],
      ];
      cards.forEach(([n, x, u, ic, tone], i) => {
        const [w, h] = [257, 232];
        const px = NAV + 22 + (i % 3) * (w + 16);
        const py = y0 + Math.floor(i / 3) * (h + 16);
        this.box(c, px, py, w, h, 20, CARD);
        badge(c, ic, px + 42, py + 42, 46, tone);
        this.text(c, n, px + 78, py + 44, 23, DIM, 'left', 600, w - 92);
        this.text(c, x, px + 22, py + 126, 62, INK, 'left', 700, w - 44);
        this.text(c, u, px + 22, py + 190, 23, DIM);
      });
      return;
    }
    // schéma : moteur thermique, roues, batterie ; les flèches avancent dans le sens de l'énergie
    const bottom = SCREEN.h - 74;
    this.box(c, NAV + 22, y0, SCREEN.w - NAV - 44, bottom - y0 - 14, 20, CARD);
    const cy = (y0 + bottom - 14) / 2 - 22;
    const [xa, xb, xc] = [NAV + 122, (NAV + SCREEN.w) / 2, SCREEN.w - 122];
    const em = this.kW;
    const en = hybrid ? Math.max(0, this.engineKW) : 0;
    const flow = (x1: number, x2: number, kw: number, css: string): void => {
      this.box(c, x1, cy - 6, x2 - x1, 12, 6, CARD2);
      if (Math.abs(kw) < 0.6) return;
      const s = (this.t * (0.35 + Math.min(Math.abs(kw) / 120, 1.4))) % 1;
      const dir = kw < 0 ? -1 : 1;
      c.strokeStyle = css;
      c.lineWidth = 7;
      c.lineCap = c.lineJoin = 'round';
      for (let i = 0; i < 5; i++) {
        let u = (i + s) / 5;
        if (kw < 0) u = 1 - u;
        const x = x1 + (x2 - x1) * u;
        if (x < x1 + 12 || x > x2 - 12) continue;
        c.beginPath();
        c.moveTo(x - 7 * dir, cy - 13);
        c.lineTo(x + 7 * dir, cy);
        c.lineTo(x - 7 * dir, cy + 13);
        c.stroke();
      }
    };
    const node = (x: number, ic: Glyph, name: string, val: string, tone: string): void => {
      badge(c, ic, x, cy, 92, tone);
      this.text(c, val, x, cy + 74, 29, INK, 'center', 700);
      this.text(c, name, x, cy + 104, 20, DIM, 'center', 600);
    };
    const back = em < -0.6;
    if (hybrid) {
      flow(xa + 58, xb - 58, en, AMBER);
      flow(xb + 58, xc - 58, em === 0 ? 0 : -em, back ? GREEN : '#4a86c8');
      node(xa, 'moteur', v.engine.running ? 'Moteur' : 'Moteur au repos', `${Math.round(en)} kW`, v.engine.running ? AMBER : '#445269');
      node(xb, 'roue', 'Roues', `${Math.round(v.wheelPower / 1000)} kW`, '#52688c');
      node(xc, 'batterie', back ? 'Batterie en charge' : 'Batterie', `${Math.abs(Math.round(em))} kW`, back ? GREEN : '#2f6cb3');
    } else {
      flow(xa + 58, xc - 58, em, back ? GREEN : '#4a86c8');
      node(xa, 'batterie', back ? 'Récupération' : 'Batterie', `${Math.abs(Math.round(em))} kW`, back ? GREEN : '#2f6cb3');
      node(xc, 'roue', 'Roues', `${Math.round(v.wheelPower / 1000)} kW`, '#52688c');
      this.text(c, back ? 'Freiner recharge la batterie' : `${Math.round(v.whPerKm)} Wh par kilomètre en moyenne`, xb, cy + 46, 23, DIM, 'center', 600);
    }
    // charge restante
    const soc = p.battery.soc;
    const [bx, bw] = [NAV + 22, SCREEN.w - NAV - 44];
    this.box(c, bx, bottom, bw, 48, 14, CARD2);
    this.box(c, bx, bottom, Math.max(28, bw * soc), 48, 14, soc < 0.15 ? RED : GREEN);
    const km = (p.battery.spec.kWh * 1000 * soc) / Math.max(v.whPerKm, 60);
    this.text(c, `${(100 * soc).toFixed(0)} %  ·  ${km < 10 ? km.toFixed(1).replace('.', ',') : km.toFixed(0)} km en électrique`, bx + bw / 2, bottom + 25, 24, INK, 'center', 700);
  }

  private roues(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const both = v.both;
    let y0 = TOP + 12;
    if (both) {
      const now = L.all();
      this.tiles(c, ALL.map((q) => ({ ...q, icon: 'roues' as Glyph, on: q.id === now, run: () => L.setAll(q.id) })), y0, 128);
      y0 += 142;
    }
    const H = SCREEN.h - y0 - 18;
    this.box(c, NAV + 22, y0, SCREEN.w - NAV - 44, H, 20, CARD);
    const [fl, fr, rl, rr] = this.drive;
    const front = Math.abs(fl) + Math.abs(fr);
    const rear = Math.abs(rl) + Math.abs(rr);
    const sum = front + rear;
    const four = both && !(L.all() === 'deux');
    const title = four ? 'Quatre roues motrices' : (v.axleR && !(v.axleF && !both && v.split === 1) && (v.split < 1 || !v.thermal || !!v.power?.unit('arriere'))) && !(v.split === 1) ? 'Propulsion : roues arrière' : 'Traction : roues avant';
    const x = NAV + 222;
    const cy = y0 + H / 2;
    const [hx, hy] = [96, Math.min(H * 0.3, 150)];
    const link = (on: boolean, x1: number, y1: number, x2: number, y2: number): void => {
      c.strokeStyle = on ? AMBER : LINE;
      c.lineWidth = 12;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      c.stroke();
    };
    const [fOn, rOn] = [v.axleF !== null && (four || !both || rear < front), v.axleR !== null && (four || !both || rear >= front)];
    link(fOn, x - hx, cy - hy, x + hx, cy - hy);
    link(rOn, x - hx, cy + hy, x + hx, cy + hy);
    this.topView(c, x, cy, 138, 2 * hy + 118);
    if (four && v.split > 0 && v.split < 1) link(true, x, cy - hy, x, cy + hy);
    const top = Math.max(1200, Math.abs(fl), Math.abs(fr), Math.abs(rl), Math.abs(rr));
    ([[-1, -1, fl], [1, -1, fr], [-1, 1, rl], [1, 1, rr]] as const).forEach(([sx, sy, T], i) => {
      const [wx, wy] = [x + sx * hx, cy + sy * hy];
      const slip = v.corners[i].slipSpeed > 2.5;
      this.box(c, wx - 17, wy - 38, 34, 76, 10, slip ? RED : '#0e1622', '#74839c', 3);
      const k = clamp(Math.abs(T) / top, 0, 1);
      if (k > 0.02) this.box(c, wx - 12, wy + 33 - 66 * k, 24, 66 * k, 6, T < 0 ? GREEN : AMBER);
      this.text(c, `${Math.round(Math.abs(T) / 10) * 10}`, wx + sx * 28, wy, 21, k > 0.02 ? INK : DIM, sx < 0 ? 'right' : 'left', 600);
    });
    // répartition
    const x2 = NAV + 456;
    const wide = SCREEN.w - x2 - 48;
    this.text(c, title, x2, y0 + 42, 29, INK, 'left', 700, wide);
    const pf = sum > 60 ? front / sum : both ? (four ? 0.5 : v.split === 1 ? 1 : 0) : v.axleF && !v.axleR ? 1 : 0;
    for (const [n, k, yy] of [['Avant', pf, y0 + 98], ['Arrière', 1 - pf, y0 + 172]] as const) {
      this.text(c, n, x2, yy, 23, DIM, 'left', 600);
      this.text(c, `${Math.round(100 * k)} %`, x2 + wide, yy, 26, INK, 'right', 700);
      this.segments(c, x2, yy + 18, wide, 18, k, AMBER, 10);
    }
    if (H > 270) this.wrap(c, both ? 'Couple reçu par chaque roue, en N·m. Rouge : elle patine.' : 'Seul un essieu est moteur. Les quatre roues motrices se choisissent au garage, dans « Boîte ».', x2, y0 + 246, wide, 20, DIM);
  }

  private carte(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const [x, y, w, h] = [NAV, TOP, SCREEN.w - NAV, SCREEN.h - TOP];
    c.save();
    c.translate(x, y);
    L.drawMap?.(c, w, h, v, this.zoom);
    c.restore();
    const b = (bx: number, by: number, s: string, run: () => void, bw = 76, tone = CARD2): void => {
      this.box(c, bx, by, bw, 76, 18, tone);
      this.text(c, s, bx + bw / 2, by + 40, s.length > 1 ? 24 : 44, INK, 'center', 700);
      this.zone(bx, by, bw, 76, run);
    };
    b(SCREEN.w - 96, y + 18, '+', () => (this.zoom = Math.max(180, this.zoom / 1.5)));
    b(SCREEN.w - 96, y + 106, '−', () => (this.zoom = Math.min(3200, this.zoom * 1.5)));
    b(SCREEN.w - 226, SCREEN.h - 96, 'Ouvrir la carte', () => L.act('carte'), 206, TONE.carte);
  }

  private voiture(c: CanvasRenderingContext2D, v: Vehicle, L: ScreenLink): void {
    const [y0, H] = [TOP + 12, SCREEN.h - TOP - 30];
    this.box(c, NAV + 22, y0, 356, H, 20, CARD);
    const x = NAV + 200;
    const y = y0 + 12;
    this.topView(c, x, y + 222, 142, 392);
    v.tires.forEach((p, i) => {
      const px = x + (i % 2 ? 80 : -80);
      const py = y + (i < 2 ? 106 : 336);
      const lost = v.corners[i].lost;
      const css = lost || p.pressureBar < 1.2 ? RED : p.pressureBar < 1.8 ? AMBER : GREEN;
      this.box(c, px - 15, py - 42, 30, 84, 9, css);
      const side = i % 2 ? 'left' : 'right';
      const tx = px + (i % 2 ? 24 : -24);
      this.text(c, lost ? '—' : p.pressureBar.toFixed(1).replace('.', ','), tx, py - 12, 32, INK, side, 700);
      this.text(c, lost ? '' : `${p.surfC.toFixed(0)} °C`, tx, py + 20, 19, DIM, side);
    });
    this.text(c, 'Pneus : bar et température', x, y0 + H - 22, 19, DIM, 'center');
    const list = [['phares', 'Phares', 'Allumés', 'Éteints', 'lumiere', '#c0922c'], ['portes', 'Portières', 'Ouvertes', 'Fermées', 'porte', '#6a5aa8'], ['coffre', 'Coffre', 'Ouvert', 'Fermé', 'coffre', '#2b8790'], ['capot', 'Capot', 'Ouvert', 'Fermé', 'capot', '#2f6cb3'], ['vitres', 'Vitres', 'Baissées', 'Fermées', 'vitre', '#3f8f63'], ['warning', 'Détresse', 'En marche', 'Arrêt', 'alerte', '#b8412f']] as const;
    const nos = v.spec.nitro;
    const h = nos ? 140 : 160;
    list.forEach(([id, name, yes, no, ic, tone], i) => {
      const w = 209;
      const bx = NAV + 394 + (i % 2) * (w + 14);
      const by = y0 + Math.floor(i / 2) * (h + 12);
      const on = L.state(id);
      this.box(c, bx, by, w, h, 20, on ? tone : CARD);
      badge(c, ic, bx + 40, by + 40, 46, on ? '#ffffff33' : tone);
      this.text(c, name, bx + 18, by + h - 52, 26, INK, 'left', 700, w - 32);
      this.text(c, on ? yes : no, bx + 18, by + h - 24, 19, on ? INK : DIM);
      this.zone(bx, by, w, h, () => L.act(id));
    });
    if (nos) {
      const [bx, by, w] = [NAV + 394, SCREEN.h - 66, 432];
      this.box(c, bx, by, w, 46, 14, CARD2);
      if (v.nitroKg > 0) this.box(c, bx, by, Math.max(28, (w * v.nitroKg) / nos.kg), 46, 14, v.nitroOn ? AMBER : '#2f6cb3');
      this.text(c, `Nitro : ${v.nitroKg.toFixed(1).replace('.', ',')} kg`, bx + w / 2, by + 24, 22, INK, 'center', 700);
    }
  }

  private lumiere(c: CanvasRenderingContext2D, L: ScreenLink): void {
    const g = L.glow();
    this.box(c, NAV + 22, TOP + 12, SCREEN.w - NAV - 44, 366, 20, CARD);
    this.text(c, 'Couleur des LED', NAV + 46, TOP + 48, 26, INK, 'left', 700);
    GLOW_SWATCHES.forEach(([hex], i) => {
      const [bx, by] = [NAV + 104 + (i % 5) * 160, TOP + 136 + Math.floor(i / 5) * 138];
      const on = g.color === hex;
      if (hex === 'mode') {
        (['eco', 'confort', 'sport'] as DriveMode[]).forEach((q, n) => {
          c.beginPath();
          c.moveTo(bx, by);
          c.arc(bx, by, 44, -Math.PI / 2 + (n * 2 * Math.PI) / 3, -Math.PI / 2 + ((n + 1) * 2 * Math.PI) / 3);
          c.closePath();
          c.fillStyle = MODES[q].tone;
          c.fill();
        });
        this.text(c, 'Selon le mode', bx, by + 66, 18, on ? INK : DIM, 'center', 600);
      } else {
        c.beginPath();
        c.arc(bx, by, 44, 0, 7);
        c.fillStyle = shade(hex, 0.86);
        c.fill();
      }
      if (on) {
        c.beginPath();
        c.arc(bx, by, 53, 0, 7);
        c.strokeStyle = INK;
        c.lineWidth = 5;
        c.stroke();
      }
      this.zone(bx - 66, by - 58, 132, 116, () => L.setGlow({ color: hex }));
    });
    FX.forEach(([id, name], i) => {
      const w = (SCREEN.w - NAV - 44 - 3 * 14) / 4;
      const [bx, by] = [NAV + 22 + i * (w + 14), SCREEN.h - 116];
      const on = g.fx === id;
      this.box(c, bx, by, w, 88, 20, on ? TONE.lumiere : CARD2);
      this.text(c, name, bx + w / 2, by + 45, 23, INK, 'center', 600, w - 20);
      this.zone(bx, by, w, 88, () => L.setGlow({ fx: id }));
    });
  }
}

/** Teinte plus claire ou plus sombre d'une couleur « #rrggbb ». */
function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1, 7), 16);
  const f = (q: number): number => Math.min(255, Math.round(q * k));
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

type Glyph = ScreenPage | 'moteur' | 'batterie' | 'roue' | 'feuille' | 'drapeau' | 'goutte' | 'pompe' | 'porte' | 'coffre' | 'capot' | 'vitre' | 'alerte';

/** Pictogramme blanc et plein dans un carré arrondi de couleur mate. */
function badge(c: CanvasRenderingContext2D, id: Glyph, x: number, y: number, size: number, tone: string, k = 1): void {
  const r = size / 2;
  if (tone.length === 7) {
    const g = c.createLinearGradient(0, y - r, 0, y + r);
    g.addColorStop(0, shade(tone, 1.14 * k));
    g.addColorStop(1, shade(tone, 0.88 * k));
    c.fillStyle = g;
  } else c.fillStyle = tone;
  c.beginPath();
  c.roundRect(x - r, y - r, size, size, size * 0.26);
  c.fill();
  glyph(c, id, x, y, size * 0.33, k < 1 ? '#e3e8f0' : INK);
}

/** Pictogrammes pleins, centrés en (x, y), dans un carré de côté 2r. */
function glyph(c: CanvasRenderingContext2D, id: Glyph, x: number, y: number, r: number, css: string): void {
  c.save();
  c.translate(x, y);
  c.scale(r / 20, r / 20);
  c.strokeStyle = c.fillStyle = css;
  c.lineWidth = 5;
  c.lineCap = c.lineJoin = 'round';
  const shape = (fill: boolean, ...p: number[]): void => {
    c.beginPath();
    for (let i = 0; i < p.length; i += 2) (i ? c.lineTo(p[i], p[i + 1]) : c.moveTo(p[i], p[i + 1]));
    if (fill) c.closePath(), c.fill();
    else c.stroke();
  };
  const disc = (cx: number, cy: number, q: number, hole = 0): void => {
    c.beginPath();
    c.arc(cx, cy, q, 0, 7);
    if (hole) c.arc(cx, cy, hole, 0, 7, true);
    c.fill();
  };
  if (id === 'conduite') {
    disc(0, 0, 19, 13);
    disc(0, 1, 6);
    shape(false, -14, -1, -5, 1);
    shape(false, 14, -1, 5, 1);
    shape(false, 0, 6, 0, 14);
  } else if (id === 'energie') shape(true, 4, -20, -13, 3, -2, 3, -4, 20, 13, -5, 2, -5);
  else if (id === 'roues') {
    c.lineWidth = 6;
    shape(false, -13, -12, 13, -12);
    shape(false, -13, 12, 13, 12);
    shape(false, 0, -12, 0, 12);
    for (const [a, b] of [[-15, -12], [15, -12], [-15, 12], [15, 12]]) {
      c.beginPath();
      c.roundRect(a - 5, b - 8, 10, 16, 3);
      c.fill();
    }
  } else if (id === 'roue') {
    disc(0, 0, 19, 11);
    disc(0, 0, 6);
    for (let i = 0; i < 5; i++) shape(false, 0, 0, 13 * Math.cos(i * 1.2566 - 1.57), 13 * Math.sin(i * 1.2566 - 1.57));
  } else if (id === 'carte') {
    // repère de carte
    c.beginPath();
    c.arc(0, -5, 13, Math.PI * 0.86, Math.PI * 0.14);
    c.lineTo(0, 20);
    c.closePath();
    c.moveTo(5, -5);
    c.arc(0, -5, 5, 0, 7, true);
    c.fill('evenodd');
  } else if (id === 'voiture') {
    // face avant : pavillon, caisse, phares
    c.beginPath();
    c.moveTo(-11, -14);
    c.lineTo(11, -14);
    c.lineTo(16, -2);
    c.lineTo(-16, -2);
    c.closePath();
    c.moveTo(-8.5, -10.5);
    c.lineTo(-11, -4);
    c.lineTo(11, -4);
    c.lineTo(8.5, -10.5);
    c.closePath();
    c.fill('evenodd');
    c.beginPath();
    c.roundRect(-19, -3, 38, 14, 4);
    c.moveTo(-9, 4);
    c.arc(-12, 4, 3, 0, 7, true);
    c.moveTo(15, 4);
    c.arc(12, 4, 3, 0, 7, true);
    c.fill('evenodd');
    c.fillRect(-16, 9, 7, 8);
    c.fillRect(9, 9, 7, 8);
  } else if (id === 'lumiere') {
    c.beginPath();
    c.arc(0, -5, 12, Math.PI * 0.8, Math.PI * 0.2);
    c.lineTo(5, 9);
    c.lineTo(-5, 9);
    c.closePath();
    c.fill();
    shape(false, -4, 14, 4, 14);
    c.lineWidth = 4;
    shape(false, -2, 19, 2, 19);
  } else if (id === 'moteur') {
    shape(true, -16, -4, -10, -4, -10, -9, 10, -9, 10, -4, 14, -4, 14, -1, 19, -1, 19, 9, 14, 9, 14, 13, -4, 13, -10, 8, -16, 8);
    c.fillRect(-6, -17, 12, 4);
    c.fillRect(-2, -14, 4, 6);
  } else if (id === 'batterie') {
    c.beginPath();
    c.roundRect(-18, -10, 33, 22, 4);
    c.moveTo(1, -8);
    c.lineTo(-8, 2);
    c.lineTo(-2, 2);
    c.lineTo(-4, 10);
    c.lineTo(5, 0);
    c.lineTo(-1, 0);
    c.closePath();
    c.fill('evenodd');
    c.fillRect(16, -4, 4, 10);
  } else if (id === 'feuille') {
    c.beginPath();
    c.moveTo(17, -17);
    c.bezierCurveTo(-12, -18, -22, 0, -10, 13);
    c.bezierCurveTo(4, 22, 20, 8, 17, -17);
    c.fill();
    c.lineWidth = 4;
    shape(false, -10, 13, -17, 20);
  } else if (id === 'drapeau') {
    shape(false, -13, -18, -13, 19);
    for (let j = 0; j < 4; j++) for (let i = 0; i < 5; i++) if ((i + j) % 2 === 0) c.fillRect(-9 + i * 5.6, -18 + j * 5.6, 5.6, 5.6);
    c.lineWidth = 2;
    c.strokeRect(-9, -18, 28, 22.4);
  } else if (id === 'goutte') {
    c.beginPath();
    c.moveTo(0, -19);
    c.bezierCurveTo(16, 0, 14, 17, 0, 18);
    c.bezierCurveTo(-14, 17, -16, 0, 0, -19);
    c.fill();
  } else if (id === 'pompe') {
    c.beginPath();
    c.roundRect(-15, -18, 20, 36, 3);
    c.rect(-11, -14, 12, 9);
    c.fill('evenodd');
    c.lineWidth = 4;
    shape(false, 5, 2, 10, 2, 10, 12, 16, 12, 16, -8, 10, -14);
  } else if (id === 'porte') {
    c.beginPath();
    c.moveTo(-14, 18);
    c.lineTo(-14, -3);
    c.lineTo(-1, -18);
    c.lineTo(14, -18);
    c.lineTo(14, 18);
    c.closePath();
    c.moveTo(-9, -3);
    c.lineTo(9, -3);
    c.lineTo(9, -13);
    c.lineTo(1, -13);
    c.closePath();
    c.fill('evenodd');
  } else if (id === 'coffre' || id === 'capot') {
    const m = id === 'capot' ? -1 : 1;
    shape(true, -19 * m, 12, -19 * m, 2, -10 * m, -2, -4 * m, -8, 9 * m, -8, 15 * m, 0, 19 * m, 2, 19 * m, 12);
    c.lineWidth = 4;
    shape(false, 10 * m, -10, 19 * m, -19);
  } else if (id === 'vitre') {
    c.beginPath();
    c.moveTo(-18, 6);
    c.lineTo(-6, -14);
    c.lineTo(17, -14);
    c.lineTo(17, 6);
    c.closePath();
    c.fill();
    c.lineWidth = 4;
    shape(false, -18, 14, 17, 14);
  } else if (id === 'alerte') {
    c.beginPath();
    c.moveTo(0, -18);
    c.lineTo(19, 15);
    c.lineTo(-19, 15);
    c.closePath();
    c.moveTo(-3, -6);
    c.lineTo(-1.6, 6);
    c.lineTo(1.6, 6);
    c.lineTo(3, -6);
    c.closePath();
    c.rect(-2, 8.5, 4, 4);
    c.fill('evenodd');
  }
  c.restore();
}
