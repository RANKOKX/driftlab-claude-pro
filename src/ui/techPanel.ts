import type { Mechanics } from '../render/mechanics';
import { strokeAt, type Stroke } from '../render/mechanics';
import type { System } from '../render/focus';
import { DEG, RAD_TO_RPM, TAU, clamp, wrap } from '../sim/math';
import { TREAD_NEW_MM } from '../sim/tireState';
import type { Vehicle } from '../sim/vehicle';
import type { Level } from './alerts';
import { high, low } from './alerts';

/** Encres et teintes du panneau (validées sur fond sombre, daltonisme compris) ; chaque couleur est toujours doublée d'un texte. */
const INK = '#eef2f7';
const DIM = '#9aa4b2';
const GRID = 'rgba(255,255,255,.12)';
const BLUE = '#3987e5';
const GREEN = '#199e70';
const ORANGE = '#d95926';
const AMBER = '#c98500';
const GREY = '#8d8178';
const RED = '#ff4b3e';
const STROKE_COLOR: Record<Stroke, string> = { admission: BLUE, compression: GREEN, combustion: ORANGE, échappement: GREY };
const SHORT: Record<Stroke, string> = { admission: 'admission', compression: 'compr.', combustion: 'combust.', échappement: 'échapp.' };
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const fr = (v: number, d = 0): string => v.toFixed(d).replace('.', ',').replace('-', '−');
type Row = [label: string, value: string, level?: Level];

interface Page {
  title: string;
  text: string;
  height: number;
  /** Interrupteurs d'essai affichés sous le schéma. */
  switches?: ('plugs' | 'pump')[];
  draw: (c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle, m: Mechanics) => void;
  rows: (v: Vehicle) => Row[];
}

function label(c: CanvasRenderingContext2D, s: string, x: number, y: number, color = DIM, size = 11, align: CanvasTextAlign = 'left', weight = 400): void {
  c.font = `${weight} ${size}px ${FONT}`;
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillText(s, x, y);
}

function bar(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, f: number, color: string): void {
  c.fillStyle = 'rgba(255,255,255,.08)';
  c.beginPath();
  c.roundRect(x, y, w, h, 3);
  c.fill();
  if (f <= 0.004) return;
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, Math.max(w * clamp(f, 0, 1), 3), h, 3);
  c.fill();
}

const history: number[] = [];

/** Les quatre cylindres (piston, temps en cours) puis la pression mesurée dans le cylindre 1 sur un cycle complet. */
function drawEngine(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle, m: Mechanics): void {
  const e = v.engine;
  const n = v.spec.engine.cylinders;
  const cw = (w - 3 * 8) / n;
  for (let i = 0; i < n; i++) {
    const phi = wrap(m.clock.psi - e.fireOffset(i), 2 * TAU);
    const st = strokeAt(phi / DEG);
    const burns = e.traces[i].x[20] > 0.5 && e.traces[i].T[15] > 750; // y a-t-il vraiment combustion (injection non coupée, contact mis) ?
    const name = st === 'combustion' && !burns ? 'détente' : cw < 64 ? SHORT[st] : st;
    const x = i * (cw + 8);
    const top = 16;
    const ht = 62;
    const drop = e.kin.drop(wrap(phi, TAU)) / v.spec.engine.stroke;
    const py = top + 5 + drop * (ht - 24);
    c.fillStyle = 'rgba(255,255,255,.05)';
    c.fillRect(x + 8, top, cw - 16, ht);
    c.fillStyle = burns || st === 'admission' || st === 'compression' ? STROKE_COLOR[st] : BLUE;
    c.globalAlpha = 0.85;
    c.fillRect(x + 8, top, cw - 16, py - top);
    c.globalAlpha = 1;
    c.fillStyle = '#d5dae2';
    c.fillRect(x + 9, py, cw - 18, 16);
    c.strokeStyle = '#7d8794';
    c.lineWidth = 1.5;
    c.strokeRect(x + 7.5, top - 0.5, cw - 15, ht);
    label(c, e.plugs[i] ? `${i + 1}` : `${i + 1} · débranchée`, x + cw / 2, 7, e.plugs[i] ? DIM : '#ffb020', e.plugs[i] ? 11 : 9.5, 'center', 600);
    label(c, name, x + cw / 2, top + ht + 11, INK, 10, 'center', 600);
  }
  // pression du cylindre 1 (relevé réel du calcul thermodynamique)
  const y0 = 122;
  const ph = h - y0 - 20;
  const x0 = 26;
  const pw = w - x0 - 4;
  let pmax = 20;
  for (const p of e.traceP) pmax = Math.max(pmax, p / 1e5);
  pmax = Math.ceil(pmax / 20) * 20;
  label(c, 'Pression dans le cylindre 1 (bar)', 0, y0 - 13, DIM, 11);
  const names: Stroke[] = ['admission', 'compression', 'combustion', 'échappement'];
  names.forEach((s, i) => {
    c.fillStyle = STROKE_COLOR[s];
    c.globalAlpha = 0.16;
    c.fillRect(x0 + (pw * i) / 4 + 1, y0, pw / 4 - 2, ph);
    c.globalAlpha = 1;
    label(c, SHORT[s], x0 + (pw * (i + 0.5)) / 4, y0 + ph + 11, DIM, 10, 'center');
  });
  c.strokeStyle = GRID;
  c.lineWidth = 1;
  for (const g of [0, 0.5, 1]) {
    c.beginPath();
    c.moveTo(x0, y0 + ph * (1 - g) + 0.5);
    c.lineTo(x0 + pw, y0 + ph * (1 - g) + 0.5);
    c.stroke();
    label(c, fr(pmax * g), x0 - 5, y0 + ph * (1 - g), DIM, 10, 'right');
  }
  // l'axe commence à l'admission (360°) : ordre naturel des quatre temps
  c.strokeStyle = INK;
  c.lineWidth = 2;
  c.beginPath();
  for (let i = 0; i <= 180; i++) {
    const p = e.traceP[(i + 90) % 180] / 1e5;
    const X = x0 + (pw * i) / 180;
    const Y = y0 + ph * (1 - clamp(p / pmax, 0, 1));
    if (i === 0) c.moveTo(X, Y);
    else c.lineTo(X, Y);
  }
  c.stroke();
  const deg = wrap(m.clock.psi - e.fireOffset(0), 2 * TAU) / DEG;
  const u = wrap(deg - 360, 720) / 720;
  const p = e.traceP[Math.min(179, Math.floor(deg / 4))] / 1e5;
  c.fillStyle = '#ffb020';
  c.strokeStyle = '#14181f';
  c.lineWidth = 2;
  c.beginPath();
  c.arc(x0 + pw * u, y0 + ph * (1 - clamp(p / pmax, 0, 1)), 5.5, 0, TAU);
  c.fill();
  c.stroke();
}

/** Où va l'énergie de l'essence, puis le cycle pression-volume du cylindre 1 : son aire est le travail fourni au vilebrequin. */
function drawChain(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle, m: Mechanics): void {
  const e = v.engine;
  const p = e.power;
  const wheels = v.wheelPower;
  const clutch = v.clutchPower;
  const chem = Math.max(p.chemical, 0);
  const list: [string, number, string][] = [
    ['Essence brûlée', chem, ORANGE],
    ['Perdu dans l’échappement', Math.max(p.exhaust, 0), GREY],
    ['Perdu dans les parois', Math.max(p.wall, 0), GREY],
    ['Frottements du moteur', p.friction + Math.max(p.accessories, 0), GREY],
    ['Embrayage, boîte et pont', Math.max(clutch - wheels, 0), GREY],
    ['Arrive aux roues', Math.max(wheels, 0), GREEN],
  ];
  // élan du vilebrequin et du volant : il prend de l'énergie quand le régime monte, la rend quand il descend
  const spin = p.gasWork - p.friction - p.accessories - clutch;
  list.splice(4, 0, [spin >= 0 ? 'Mis en réserve dans le volant moteur' : 'Rendu par le volant moteur', spin, GREY]);
  label(c, 'Où va l’énergie de l’essence', 0, 7, INK, 12, 'left', 600);
  const max = Math.max(chem, wheels, 4000);
  list.forEach(([name, P, col], i) => {
    const y = 22 + i * 27;
    label(c, name, 0, y + 6, DIM, 11);
    const pc = chem > 500 && i > 0 ? ` · ${fr((100 * P) / chem)} %` : '';
    label(c, `${fr(P / 1000, 1)} kW${pc}`, w, y + 6, INK, 11, 'right', 600);
    bar(c, 0, y + 14, w, 6, Math.abs(P) / max, col);
  });
  // cycle p-V
  const y0 = 239;
  const ph = h - y0 - 18;
  const x0 = 26;
  const pw = w - x0 - 4;
  const t = e.traces[0];
  let pmax = 20;
  for (const q of t.p) pmax = Math.max(pmax, q / 1e5);
  pmax = Math.ceil(pmax / 20) * 20;
  label(c, 'Pression (bar) selon le volume du cylindre 1', 0, y0 - 13, INK, 12, 'left', 600);
  c.strokeStyle = GRID;
  c.lineWidth = 1;
  for (const g of [0, 0.5, 1]) {
    c.beginPath();
    c.moveTo(x0, y0 + ph * (1 - g) + 0.5);
    c.lineTo(x0 + pw, y0 + ph * (1 - g) + 0.5);
    c.stroke();
    label(c, fr(pmax * g), x0 - 5, y0 + ph * (1 - g), DIM, 10, 'right');
  }
  const vMax = e.kin.vClear + e.kin.vSwept;
  const X = (d: number): number => x0 + (pw * e.kin.volume(d * DEG)) / vMax;
  const Y = (q: number): number => y0 + ph * (1 - clamp(q / 1e5 / pmax, 0, 1));
  // aire du cycle moteur (compression + détente) : le travail
  c.beginPath();
  for (let i = 0; i <= 90; i++) c[i ? 'lineTo' : 'moveTo'](X(((i + 135) % 180) * 4 + 2), Y(t.p[(i + 135) % 180]));
  c.closePath();
  c.fillStyle = 'rgba(217,89,38,.22)';
  c.fill();
  c.lineWidth = 2;
  for (const [a, b, s] of [
    [90, 135, 'admission'],
    [135, 180, 'compression'],
    [180, 225, 'combustion'],
    [225, 270, 'échappement'],
  ] as const) {
    c.strokeStyle = STROKE_COLOR[s];
    c.beginPath();
    for (let i = a; i <= b; i++) c[i > a ? 'lineTo' : 'moveTo'](X((i % 180) * 4 + 2), Y(t.p[i % 180]));
    c.stroke();
  }
  const d = wrap(m.clock.psi - e.fireOffset(0), 2 * TAU) / DEG;
  c.fillStyle = '#ffb020';
  c.strokeStyle = '#14181f';
  c.beginPath();
  c.arc(X(d), Y(t.p[Math.min(179, Math.floor(d / 4))]), 5, 0, TAU);
  c.fill();
  c.stroke();
  label(c, 'petit volume', x0, y0 + ph + 11, DIM, 10);
  label(c, 'grand volume', x0 + pw, y0 + ph + 11, DIM, 10, 'right');
}

function drawFuel(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle): void {
  const f = v.fuel;
  const t = f.spec.tank;
  const view = (y: number, title: string, L: number, depth: (u: number) => number): void => {
    const pad = 4;
    const W = w - 2 * pad;
    const H = 46;
    label(c, title, pad, y - 9, DIM, 11);
    c.fillStyle = 'rgba(255,255,255,.05)';
    c.beginPath();
    c.roundRect(pad, y, W, H, 6);
    c.fill();
    c.save();
    c.beginPath();
    c.roundRect(pad, y, W, H, 6);
    c.clip();
    c.fillStyle = AMBER;
    c.beginPath();
    c.moveTo(pad, y + H);
    for (let i = 0; i <= 30; i++) c.lineTo(pad + (W * i) / 30, y + H * (1 - clamp(depth((i / 30 - 0.5) * L) / t.ly, 0, 1)));
    c.lineTo(pad + W, y + H);
    c.fill();
    c.restore();
    c.strokeStyle = '#7d8794';
    c.lineWidth = 1.5;
    c.beginPath();
    c.roundRect(pad, y, W, H, 6);
    c.stroke();
  };
  view(20, 'Vue de côté (arrière ↔ avant)', t.lx, (x) => f.depthAt(x, 0));
  view(94, 'Vue de l’arrière (gauche ↔ droite)', t.lz, (z) => f.depthAt(0, z));
  // crépine : où la pompe aspire
  const px = 4 + (w - 8) * (0.5 + f.spec.pickup.x / t.lx);
  c.fillStyle = INK;
  c.fillRect(px - 2, 24, 4, 40);
  label(c, 'pompe', px + 7, 31, INK, 10.5);
  label(c, `Débit ${fr(f.flowLph, 1)} L/h`, 4, h - 22, INK, 12, 'left', 600);
  bar(c, 4, h - 12, w - 8, 7, f.flowLph / 50, AMBER);
}

function drawElectric(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle): void {
  const e = v.electrical;
  const node = (x: number, y: number, ww: number, title: string, val: string, on: boolean): void => {
    c.fillStyle = on ? 'rgba(57,135,229,.2)' : 'rgba(255,255,255,.05)';
    c.strokeStyle = on ? BLUE : 'rgba(255,255,255,.2)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.roundRect(x, y, ww, 38, 7);
    c.fill();
    c.stroke();
    label(c, title, x + ww / 2, y + 12, DIM, 11, 'center');
    label(c, val, x + ww / 2, y + 27, INK, 12.5, 'center', 600);
  };
  const arrow = (x0: number, y0: number, x1: number, y1: number, I: number): void => {
    const on = Math.abs(I) > 0.5;
    c.strokeStyle = on ? '#ffe14d' : 'rgba(255,255,255,.18)';
    c.lineWidth = on ? clamp(1.5 + Math.log10(1 + Math.abs(I)) * 1.7, 1.5, 6.5) : 1.2;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();
    if (!on) return;
    const s = Math.sign(I);
    const a = Math.atan2((y1 - y0) * s, (x1 - x0) * s);
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    c.fillStyle = '#ffe14d';
    c.beginPath();
    c.moveTo(mx + 9 * Math.cos(a), my + 9 * Math.sin(a));
    c.lineTo(mx + 7 * Math.cos(a + 2.4), my + 7 * Math.sin(a + 2.4));
    c.lineTo(mx + 7 * Math.cos(a - 2.4), my + 7 * Math.sin(a - 2.4));
    c.fill();
  };
  const cw = (w - 40) / 2;
  arrow(cw / 2, 38, cw / 2, 62, -e.starterCurrent);
  arrow(cw, 19, cw + 40, 19, -e.alternatorCurrent);
  arrow(cw, 80, cw + 40, 80, e.loadCurrent);
  c.strokeStyle = 'rgba(255,255,255,.18)';
  node(0, 0, cw, 'Démarreur', `${fr(e.starterCurrent)} A`, e.contactClosed);
  node(cw + 40, 0, cw, 'Alternateur', `${fr(e.alternatorCurrent)} A`, e.alternatorActive);
  node(0, 62, cw, 'Batterie', `${fr(e.soc * 100)} %`, Math.abs(e.batteryCurrent) > 0.5);
  node(cw + 40, 62, cw, 'Consommateurs', `${fr(e.loadCurrent)} A`, e.loadCurrent > 0.5);
  // tension des 12 dernières secondes
  const y0 = 128;
  const ph = h - y0 - 6;
  const x0 = 24;
  const pw = w - x0 - 40;
  label(c, 'Tension aux bornes, 12 dernières secondes (V)', 0, y0 - 13, DIM, 11);
  const Y = (u: number): number => y0 + ph * (1 - clamp((u - 6) / 10, 0, 1));
  c.lineWidth = 1;
  for (const g of [6, 11, 16]) {
    c.strokeStyle = GRID;
    c.beginPath();
    c.moveTo(x0, Y(g) + 0.5);
    c.lineTo(x0 + pw, Y(g) + 0.5);
    c.stroke();
    label(c, `${g}`, x0 - 5, Y(g), DIM, 10, 'right');
  }
  c.strokeStyle = BLUE;
  c.lineWidth = 2;
  c.beginPath();
  history.forEach((u, i) => {
    const X = x0 + pw * (1 - (history.length - 1 - i) / 239);
    if (i === 0) c.moveTo(X, Y(u));
    else c.lineTo(X, Y(u));
  });
  c.stroke();
  label(c, fr(e.voltage, 1), x0 + pw + 6, Y(e.voltage), INK, 12, 'left', 600);
}

const WHEELS = ['Avant gauche', 'Avant droit', 'Arrière gauche', 'Arrière droit'];

function drawBrakes(c: CanvasRenderingContext2D, w: number, _h: number, v: Vehicle): void {
  const b = v.brakes;
  const cw = (w - 12) / 2;
  for (let i = 0; i < 4; i++) {
    const x = (i % 2) * (cw + 12);
    const y = Math.floor(i / 2) * 84;
    label(c, WHEELS[i], x, y + 7, INK, 11.5, 'left', 600);
    if (b.absActive[i]) label(c, 'ABS', x + cw, y + 7, '#ffb020', 11, 'right', 700);
    label(c, 'Pression', x, y + 24, DIM, 10.5);
    label(c, `${fr(b.wheelP[i] / 1e5)} bar`, x + cw, y + 24, INK, 10.5, 'right');
    bar(c, x, y + 32, cw, 7, b.wheelP[i] / 9e6, GREEN);
    label(c, 'Disque', x, y + 51, DIM, 10.5);
    label(c, `${fr(b.discT[i])} °C`, x + cw, y + 51, INK, 10.5, 'right');
    bar(c, x, y + 59, cw, 7, b.discT[i] / 800, b.discT[i] > 650 ? RED : ORANGE);
  }
}

function drawDrive(c: CanvasRenderingContext2D, w: number, _h: number, v: Vehicle): void {
  const wC = 0.5 * (v.corners[2].omega + v.corners[3].omega);
  const list: [string, number, string][] = [
    ['Moteur', v.engine.omega, BLUE],
    ['Arbre primaire (après embrayage)', v.inputOmega, BLUE],
    ['Arbre de transmission (après boîte)', v.gearbox.finalRatio * wC, GREEN],
    ['Roue arrière gauche (après pont)', v.corners[2].omega, ORANGE],
    ['Roue arrière droite (après pont)', v.corners[3].omega, ORANGE],
  ];
  list.forEach(([name, om, col], i) => {
    const y = i * 32;
    label(c, name, 0, y + 7, DIM, 11);
    label(c, `${fr(om * RAD_TO_RPM)} tr/min`, w, y + 7, INK, 11, 'right', 600);
    bar(c, 0, y + 15, w, 7, Math.abs(om * RAD_TO_RPM) / 7600, col);
  });
}

function drawChassis(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle): void {
  // voiture vue de dessus, avant en haut : disque = charge, trait = force d'adhérence
  const cx = w / 2;
  const cy = h / 2 + 2;
  const sx = 62;
  const sy = 62;
  c.strokeStyle = 'rgba(255,255,255,.25)';
  c.lineWidth = 1.5;
  c.beginPath();
  c.roundRect(cx - 40, cy - 88, 80, 176, 26);
  c.stroke();
  label(c, 'AVANT', cx, cy - 74, DIM, 10, 'center');
  v.corners.forEach((k, i) => {
    const x = cx + (i % 2 ? sx : -sx);
    const y = cy + (i < 2 ? -sy : sy);
    const r = Math.sqrt(Math.max(k.fn, 0) / 3300) * 19;
    const sigma = k.sigma;
    c.fillStyle = 'rgba(25,158,112,.35)';
    c.strokeStyle = GREEN;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
    c.stroke();
    // vecteur d'adhérence (repère voiture : haut = avant)
    const cs = Math.cos(k.steer);
    const sn = Math.sin(k.steer);
    const f = k.fx * cs + k.fy * sn;
    const s = k.fy * cs - k.fx * sn;
    c.strokeStyle = sigma > 1 ? '#ffb020' : ORANGE;
    c.lineWidth = 3.5;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + (s / 3300) * 19, y - (f / 3300) * 19);
    c.stroke();
    label(c, `${fr(k.fn / 9.81)} kg`, i % 2 ? w : 0, y - 14, INK, 12, i % 2 ? 'right' : 'left', 600);
    label(c, `${fr(v.tires[i].surfC)} °C`, i % 2 ? w : 0, y + 2, DIM, 11, i % 2 ? 'right' : 'left');
    if (k.inContact && sigma > 1 && k.slipSpeed > 1) label(c, 'glisse', i % 2 ? w : 0, y + 17, '#ffb020', 11, i % 2 ? 'right' : 'left', 600);
  });
}

const PAGES: Record<System, Page> = {
  ensemble: {
    title: 'Vue d’ensemble',
    text: 'Clique sur une étiquette ou un onglet pour isoler un système. Tout ce qui bouge suit le calcul physique, même en roulant.',
    height: 0,
    draw: () => undefined,
    rows: (v) => [
      ['Moteur', v.engine.running ? `${fr(v.rpm)} tr/min` : 'arrêté'],
      ['Essence', `${fr(v.fuel.volumeL, 1)} L`, v.fuel.leakLps > 0.001 ? 'bad' : low(v.fuel.volumeL, 7, 3)],
      ['Batterie', `${fr(v.electrical.voltage, 1)} V`],
      ['Freins', `${fr(Math.max(...v.brakes.discT))} °C`, high(Math.max(...v.brakes.discT), 450, 650)],
      ['Embrayage', `${fr(v.clutch.liningC)} °C`, high(v.clutch.liningC, 250, 380)],
      ['Pneus', `${fr(Math.max(...v.tires.map((t) => t.surfC)))} °C`, high(Math.max(...v.tires.map((t) => t.surfC)), 120, 170)],
    ],
  },
  chaine: {
    title: 'De l’essence aux roues',
    text: 'Rien ne pousse la voiture à part cette chaîne. Débranche une bougie ou la pompe : le maillon s’arrête, et la voiture avec.',
    height: 377,
    switches: ['plugs', 'pump'],
    draw: drawChain,
    rows: (v) => [
      ['Vitesse', `${fr(Math.abs(v.speed) * 3.6)} km/h`],
      ['Durée de combustion', v.engine.power.chemical > 300 ? `${fr(v.engine.burnDeg)}° de vilebrequin` : '—'],
    ],
  },
  moteur: {
    title: 'Moteur 4 temps',
    text: 'La flamme part de la bougie et avance dans le mélange ; la pression pousse le piston (flèche rouge). Bleu : air frais, vert : mélange comprimé, gris : gaz brûlés.',
    height: 236,
    switches: ['plugs'],
    draw: drawEngine,
    rows: (v) => {
      const e = v.engine;
      return [
        ['Régime réel', `${fr(v.rpm)} tr/min`, e.fuelCut ? 'bad' : v.rpm > 7000 ? 'warn' : 'ok'],
        ['Couple au volant moteur', `${fr(e.netTorque)} N·m`],
        ['Gaz brûlés', `${fr(Math.max(...e.traces[0].Tb) - 273)} °C max`],
        ['Durée de combustion', e.power.chemical > 300 ? `${fr(e.burnDeg)}°` : '—'],
        ['Avance à l’allumage', `${fr(e.sparkAdv)}°`],
        ['Cliquetis', e.knockRetard > 3 ? `retard ${fr(e.knockRetard)}°` : 'non', high(e.knockRetard, 3, 9)],
        ['Gaz d’échappement', `${fr(e.exhaustTempC)} °C`, high(e.exhaustTempC, 1000, 1150)],
        ['État du moteur', `${fr(v.damage.engine * 100)} %`, low(v.damage.engine * 100, 60, 20)],
      ];
    },
  },
  carburant: {
    title: 'Carburant',
    text: 'Un vrai liquide : ses vagues sont calculées dans tout le réservoir. La pompe l’aspire et met la rampe sous pression ; les injecteurs la vaporisent.',
    height: 188,
    switches: ['pump'],
    draw: drawFuel,
    rows: (v) => {
      const f = v.fuel;
      return [
        ['Volume', `${fr(f.volumeL, 1)} L`, f.leakLps > 0.001 ? 'bad' : low(f.volumeL, 7, 3)],
        ['Consommé', `${fr(f.burnedL, 2)} L`],
        ['Essence au-dessus de la pompe', `${fr(f.pickupDepth * 1000)} mm`, f.dry ? 'bad' : 'ok'],
        ['Pression dans la rampe', `${fr(v.engine.rail.bar, 1)} bar`, v.engine.ignition ? low(v.engine.rail.bar, 2.6, 2) : 'ok'],
        ['Fuite', f.leakLps > 0.001 ? `${fr(f.leakLps, 2)} L/s` : 'aucune', f.leakLps > 0.001 ? 'bad' : 'ok'],
        ['Richesse λ (1 = idéal)', v.engine.running && v.engine.fuelFlowKgs > 0 ? fr(v.engine.lambda, 2) : '—'],
      ];
    },
  },
  electricite: {
    title: 'Électricité 12 V',
    text: 'Les billes jaunes montrent le sens du courant et son intensité. Au démarrage, le pignon du démarreur avance et entraîne le volant moteur.',
    height: 214,
    draw: drawElectric,
    rows: (v) => {
      const e = v.electrical;
      return [
        ['Batterie', e.batteryCurrent > 0.5 ? `se vide, ${fr(e.batteryCurrent)} A` : e.batteryCurrent < -0.5 ? `se recharge, ${fr(-e.batteryCurrent)} A` : 'au repos'],
        ['Charge', `${fr(e.soc * 100)} %`, low(e.soc * 100, 50, 25)],
        ['Témoin de charge', e.chargeWarning ? 'allumé' : 'éteint', e.chargeWarning ? 'warn' : 'ok'],
        ['Couple pris par l’alternateur', `${fr(e.alternatorTorque, 1)} N·m`],
        ['Phares', e.headlights ? 'allumés' : 'éteints'],
      ];
    },
  },
  freins: {
    title: 'Freins hydrauliques',
    text: 'Clique sur un disque pour t’en approcher. La pédale pousse le liquide, les pistons serrent les garnitures sur le disque, qui chauffe et rougit. Jeu des garnitures agrandi environ 20 fois.',
    height: 162,
    draw: drawBrakes,
    rows: (v) => {
      const b = v.brakes;
      return [
        ['Effort sur la pédale', `${fr(b.pedalForce)} N`],
        ['Maître-cylindre', `${fr(b.mcPressure / 1e5)} bar`],
        ['Vide du servofrein', `${fr(b.vacuum * 100)} %`, low(b.vacuum * 100, 40, 15)],
        ['Répartition avant / arrière', `${fr(b.biasFront * 100)} / ${fr(100 - b.biasFront * 100)}`],
        ['Garniture la plus usée', `${fr(Math.min(...b.padThickness) * 1000, 1)} mm`, low(Math.min(...b.padThickness) * 1000, 4, 1.5)],
      ];
    },
  },
  transmission: {
    title: 'Transmission',
    text: 'Le chemin du couple est en vert. Enfonce l’embrayage : le disque se décolle du volant moteur. En virage, les satellites laissent tourner les roues à des vitesses différentes.',
    height: 160,
    draw: drawDrive,
    rows: (v) => {
      const g = v.gearbox;
      const i = g.gear !== 0 ? g.synchroIndex(g.gear) : -1;
      const worst = Math.min(...g.synchro);
      return [
        ['Rapport', g.isShifting ? 'synchronisation…' : g.gear === 0 ? 'point mort' : `${g.gear === -1 ? 'marche arrière' : g.gear} (×${fr(Math.abs(g.ratio), 2)})`],
        ['Couple dans l’embrayage', `${fr(v.clutchTorque)} N·m`],
        ['Patinage', `${fr(Math.abs(v.clutchSlipRpm))} tr/min`, high(Math.abs(v.clutchSlipRpm), 150, 800)],
        ['Température embrayage', `${fr(v.clutch.liningC)} °C`, high(v.clutch.liningC, 250, 380)],
        ['Garniture d’embrayage', `${fr(v.clutch.lining * 100)} %`, low(v.clutch.lining * 100, 40, 15)],
        [i >= 0 ? 'Synchro du rapport' : 'Synchro le plus usé', `${fr((i >= 0 ? g.synchro[i] : worst) * 100)} %`, low((i >= 0 ? g.synchro[i] : worst) * 100, 60, 25)],
        ['Couple gauche / droite', `${fr(v.driveL)} / ${fr(v.driveR)} N·m`],
        ['Huile du pont', `${fr(v.diffTempC)} °C`, high(v.diffTempC, 120, 150)],
      ];
    },
  },
  chassis: {
    title: 'Pneus et châssis',
    text: 'Flèche verte : poids sur la roue. Flèche orange : force d’adhérence. Couleur du pneu : bleu froid, vert idéal, rouge trop chaud.',
    height: 196,
    draw: drawChassis,
    rows: (v) => {
      const T = v.tires;
      const press = T.map((t) => fr(t.pressureBar, 1));
      const tread = Math.min(...T.map((t) => t.treadMm));
      const front = v.corners[0].fn + v.corners[1].fn;
      const total = Math.max(front + v.corners[2].fn + v.corners[3].fn, 1);
      return [
        ['Poids sur l’avant', `${fr((front / total) * 100)} %`],
        ['Pression avant G / D', `${press[0]} / ${press[1]} bar`],
        ['Pression arrière G / D', `${press[2]} / ${press[3]} bar`],
        ['Gomme la plus usée', `${fr(tread, 1)} mm sur ${TREAD_NEW_MM}`, low(tread, 3, 1.2)],
        ['Adhérence arrière', `${fr(Math.min(T[2].grip(), T[3].grip()) * 100)} %`, low(Math.min(T[2].grip(), T[3].grip()) * 100, 90, 75)],
        ['Énergie de glissement', `${fr(T.reduce((a, t) => a + t.slipPower, 0) / 1000)} kW`],
      ];
    },
  },
};

export const SYSTEM_TITLES: Record<System, string> = { ensemble: 'Ensemble', chaine: 'Essence → roues', moteur: 'Moteur', carburant: 'Carburant', electricite: 'Électricité', freins: 'Freins', transmission: 'Transmission', chassis: 'Pneus et châssis' };

/** Panneau de droite : explication courte, schéma vivant, valeurs réelles. */
export class TechPanel {
  readonly el = document.createElement('aside');
  private readonly title = document.createElement('h2');
  private readonly text = document.createElement('p');
  private readonly canvas = document.createElement('canvas');
  private readonly table = document.createElement('dl');
  private readonly box = document.createElement('div');
  private switches: { el: HTMLButtonElement; kind: 'plugs' | 'pump'; idx: number }[] = [];
  private readonly cells: { dt: HTMLElement; dd: HTMLElement }[] = [];
  private page: Page = PAGES.ensemble;
  private acc = 0;
  private hist = 0;

  constructor() {
    this.el.id = 'techpanel';
    this.el.className = 'panel';
    this.canvas.setAttribute('role', 'img');
    this.box.className = 'switches';
    this.el.append(this.title, this.text, this.box, this.canvas, this.table);
  }

  show(sys: System): void {
    this.page = PAGES[sys];
    this.title.textContent = this.page.title;
    this.text.textContent = this.page.text;
    this.canvas.style.display = this.page.height ? 'block' : 'none';
    this.canvas.style.height = `${this.page.height}px`;
    this.canvas.setAttribute('aria-label', `Schéma animé : ${this.page.title}. Les valeurs sont reprises dans le tableau dessous.`);
    this.box.style.display = this.page.switches ? '' : 'none';
    this.acc = 1;
  }

  /** Interrupteurs d'essai : bougies et pompe. Le clavier reste à la conduite après un clic. */
  private buildSwitches(v: Vehicle): void {
    const mk = (kind: 'plugs' | 'pump', idx: number, on: () => void): void => {
      const el = document.createElement('button');
      el.type = 'button';
      el.addEventListener('click', () => {
        on();
        document.getElementById('c')?.focus();
      });
      this.box.append(el);
      this.switches.push({ el, kind, idx });
    };
    v.engine.plugs.forEach((_, i) => mk('plugs', i, () => (v.engine.plugs[i] = !v.engine.plugs[i])));
    mk('pump', 0, () => (v.pumpPlugged = !v.pumpPlugged));
  }

  private updateSwitches(v: Vehicle): void {
    if (!this.switches.length) this.buildSwitches(v);
    for (const s of this.switches) {
      s.el.style.display = this.page.switches?.includes(s.kind) ? '' : 'none';
      const on = s.kind === 'plugs' ? v.engine.plugs[s.idx] : v.pumpPlugged;
      s.el.setAttribute('aria-pressed', String(on));
      const text = s.kind === 'plugs' ? `Bougie ${s.idx + 1}` : 'Pompe';
      if (s.el.textContent !== text) s.el.textContent = text;
      s.el.title = on ? 'Branchée : cliquer pour débrancher' : 'Débranchée : cliquer pour rebrancher';
    }
  }

  update(dt: number, v: Vehicle, m: Mechanics): void {
    this.hist += dt;
    if (this.hist > 0.05) {
      this.hist = 0;
      history.push(v.electrical.voltage);
      if (history.length > 240) history.shift();
    }
    const p = this.page;
    if (this.el.offsetParent === null && getComputedStyle(this.el).display === 'none') return;
    if (p.height) {
      const w = this.canvas.clientWidth;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(p.height * dpr)) {
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(p.height * dpr);
      }
      const c = this.canvas.getContext('2d')!;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, p.height);
      p.draw(c, w, p.height, v, m);
    }
    this.acc += dt;
    if (this.acc < 0.12) return;
    this.acc = 0;
    this.updateSwitches(v);
    const rows = p.rows(v);
    while (this.cells.length < rows.length) {
      const dtE = document.createElement('dt');
      const dd = document.createElement('dd');
      this.table.append(dtE, dd);
      this.cells.push({ dt: dtE, dd });
    }
    this.cells.forEach((c, i) => {
      const r = rows[i];
      c.dt.style.display = c.dd.style.display = r ? '' : 'none';
      if (!r) return;
      c.dt.textContent = r[0];
      c.dd.textContent = (r[2] === 'bad' ? '⚠ ' : '') + r[1];
      c.dd.className = r[2] && r[2] !== 'ok' ? r[2] : '';
    });
  }
}
