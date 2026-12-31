import { CHARGE_TIME, fillTime, portsOf } from '../sim/ports';
import { strokeAt, type MechView, type Stroke } from '../render/mechShared';
import { BOX_NAME, gearText } from '../render/modular/labels';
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
  height: number | ((v: Vehicle) => number);
  /** Interrupteurs d'essai affichés sous le schéma. */
  switches?: SwitchId[];
  /** Clic dans le schéma (coordonnées en px). */
  click?: (y: number, v: Vehicle) => void;
  draw: (c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle, m: MechView) => void;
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

type SwitchId = 'audit' | 'tyre' | 'steerFuse' | 'horn' | 'plugs' | 'pump' | 'lights' | 'left' | 'right' | 'hazard' | 'windows' | 'night' | 'doorL' | 'doorR' | 'hood' | 'trunk' | 'wall' | 'pole' | 'parking' | 'repair';

/** Actions qui dépassent la voiture (lumière du décor, essais de choc) : fournies par la boucle du jeu. */
export interface PanelActions {
  night: () => void;
  isNight: () => boolean;
  crash: (kind: 'wall' | 'pole' | 'parking') => void;
  repair: () => void;
  /** Essaie la voiture sur le banc et compare aux vraies. */
  audit: () => void;
  /** Ouvre la carte de la ville. */
  map: () => void;
  /** Conduit la voiture au garage. */
  garage: () => void;
}

const history: number[] = [];

/** Les quatre cylindres (piston, temps en cours) puis la pression mesurée dans le cylindre 1 sur un cycle complet. */
function drawEngine(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle, m: MechView): void {
  const e = v.engine;
  const n = v.spec.engine.cylinders;
  const rows = n > 6 ? 2 : 1; // au-delà de six cylindres : deux rangées
  const cols = Math.ceil(n / rows);
  const cw = (w - (cols - 1) * 8) / cols;
  for (let i = 0; i < n; i++) {
    const phi = wrap(m.clock.psi - e.fireOffset(i), 2 * TAU);
    const st = strokeAt(phi / DEG);
    const burns = e.traces[i].x[20] > 0.5 && e.traces[i].T[15] > 750; // y a-t-il vraiment combustion (injection non coupée, contact mis) ?
    const name = st === 'combustion' && !burns ? 'détente' : cw < 64 ? SHORT[st] : st;
    const x = (i % cols) * (cw + 8);
    const top = 16 + Math.floor(i / cols) * 51;
    const ht = rows > 1 ? 34 : 62;
    const drop = e.kin.drop(wrap(phi, TAU)) / v.spec.engine.stroke;
    const ph0 = rows > 1 ? 9 : 16;
    const py = top + 5 + drop * (ht - ph0 - 8);
    c.fillStyle = 'rgba(255,255,255,.05)';
    c.fillRect(x + 8, top, cw - 16, ht);
    c.fillStyle = burns || st === 'admission' || st === 'compression' ? STROKE_COLOR[st] : BLUE;
    c.globalAlpha = 0.85;
    c.fillRect(x + 8, top, cw - 16, py - top);
    c.globalAlpha = 1;
    c.fillStyle = '#d5dae2';
    c.fillRect(x + 9, py, cw - 18, ph0);
    c.strokeStyle = '#7d8794';
    c.lineWidth = 1.5;
    c.strokeRect(x + 7.5, top - 0.5, cw - 15, ht);
    label(c, e.plugs[i] ? `${i + 1}` : rows > 1 ? `${i + 1} ⚠` : `${i + 1} · débranchée`, x + cw / 2, top - 9, e.plugs[i] ? DIM : '#ffb020', e.plugs[i] ? 11 : 9.5, 'center', 600);
    if (rows === 1) label(c, name, x + cw / 2, top + ht + 11, INK, cw < 46 ? 8.5 : 10, 'center', 600);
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
/** Trajet de l'énergie d'une voiture électrique ou hybride : essence et batterie d'un côté, roues de l'autre, pertes entre les deux. */
function drawPower(c: CanvasRenderingContext2D, w: number, _h: number, v: Vehicle): void {
  const p = v.power!;
  const e = v.engine.power;
  const motors = p.units.flatMap((u) => u.motors);
  const shaft = motors.reduce((s, m) => s + m.torque * m.omega, 0);
  const loss = motors.reduce((s, m) => s + m.loss, 0);
  const b = p.battery;
  const heat = b.amps * b.amps * b.resistance;
  const chem = Math.max(e.chemical, 0);
  const list: [string, number, string][] = [];
  if (v.thermal) list.push([v.spec.engine.diesel ? 'Gazole brûlé' : 'Essence brûlée', chem, ORANGE], ['Donné par le moteur thermique', v.clutchPower || Math.max(e.gasWork - e.friction, 0), ORANGE]);
  list.push([p.power >= 0 ? 'Donné par la batterie' : 'Rendu à la batterie', p.power, p.power >= 0 ? AMBER : GREEN], [shaft >= 0 ? 'Moteurs électriques : poussée' : 'Moteurs électriques : freinage récupéré', shaft, shaft >= 0 ? BLUE : GREEN], ['Chaleur : bobinages, fer, onduleurs', loss, GREY], ['Chaleur : batterie', heat, GREY], [v.wheelPower >= 0 ? 'Arrive aux roues' : 'Repris aux roues', v.wheelPower, GREEN]);
  const max = Math.max(...list.map((q) => Math.abs(q[1])), 5000);
  label(c, 'Où va l’énergie en ce moment', 0, 7, INK, 12, 'left', 600);
  list.forEach(([name, P, col], i) => {
    const y = 22 + i * 27;
    label(c, name, 0, y + 6, DIM, 11);
    label(c, `${fr(Math.abs(P) / 1000, 1)} kW`, w, y + 6, INK, 11, 'right', 600);
    bar(c, 0, y + 14, w, 6, Math.abs(P) / max, col);
  });
}

/** Courants des trois phases du premier moteur, puis couple disponible selon le régime, avec le point où il travaille. */
function drawTraction(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle, m: MechView): void {
  const p = v.power;
  if (!p) return;
  const b = p.battery;
  label(c, 'Batterie', 0, 7, INK, 12, 'left', 600);
  label(c, `${fr(b.soc * 100)} % · ${fr(b.energyKWh, 1)} kWh sur ${fr(b.spec.kWh, 1)}`, w, 7, INK, 11, 'right', 600);
  bar(c, 0, 17, w, 9, b.soc, b.soc < 0.12 ? RED : b.soc < 0.3 ? AMBER : GREEN);
  const mid = w / 2;
  const P = p.power;
  c.fillStyle = 'rgba(255,255,255,.08)';
  c.fillRect(0, 48, w, 8);
  const L = Math.min(Math.abs(P) / (P > 0 ? b.spec.power : b.spec.charge), 1) * mid;
  c.fillStyle = P > 0 ? AMBER : GREEN;
  c.fillRect(P > 0 ? mid : mid - L, 48, L, 8);
  c.fillStyle = INK;
  c.fillRect(mid - 1, 45, 2, 14);
  label(c, 'se recharge', 0, 40, DIM, 10.5);
  label(c, P > 60 ? `donne ${fr(P / 1000, 1)} kW` : P < -60 ? `reçoit ${fr(-P / 1000, 1)} kW` : 'au repos', mid, 40, INK, 11, 'center', 600);
  label(c, 'se vide', w, 40, DIM, 10.5, 'right');
  // trois phases
  const list = p.units.flatMap((u, k) => u.motors.map((q, j) => ({ u, q, k, j })));
  const first = list.reduce((a, x) => (Math.abs(x.q.iq) > Math.abs(a.q.iq) ? x : a), list[0]);
  const idx = list.indexOf(first);
  const y0 = 92;
  const ph = 62;
  label(c, 'Courant dans les trois bobinages : il fait tourner le champ', 0, y0 - 12, INK, 11.5, 'left', 600);
  c.strokeStyle = GRID;
  c.beginPath();
  c.moveTo(0, y0 + ph / 2);
  c.lineTo(w, y0 + ph / 2);
  c.stroke();
  const amp = Math.min(Math.hypot(first.q.iq, first.q.id) / first.q.iMax, 1);
  const th = m.clock.fields[idx] ?? 0;
  [ORANGE, GREEN, BLUE].forEach((col, k) => {
    c.strokeStyle = col;
    c.lineWidth = 2;
    c.beginPath();
    for (let i = 0; i <= 90; i++) {
      const y = y0 + ph / 2 - (ph / 2 - 3) * amp * Math.cos(th + (i / 90) * 2 * TAU - (k * TAU) / 3);
      c[i ? 'lineTo' : 'moveTo']((w * i) / 90, y);
    }
    c.stroke();
    label(c, 'ABC'[k], w - 34 + k * 14, y0 + ph + 9, col, 11, 'left', 700);
  });
  label(c, `${fr(Math.hypot(first.q.iq, first.q.id))} A crête sur ${fr(first.q.iMax)}`, 0, y0 + ph + 9, DIM, 10.5);
  // couple disponible
  const y1 = y0 + ph + 42;
  const h1 = h - y1 - 18;
  const x0 = 32;
  const pw = w - x0 - 4;
  label(c, 'Couple (N·m) selon le régime du rotor', 0, y1 - 12, INK, 11.5, 'left', 600);
  const s = first.q.spec;
  const Y = (t: number): number => y1 + h1 * (1 - clamp(t / (s.torque * 1.08), 0, 1));
  for (const g of [0, 0.5, 1]) {
    c.strokeStyle = GRID;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x0, Y(s.torque * g) + 0.5);
    c.lineTo(x0 + pw, Y(s.torque * g) + 0.5);
    c.stroke();
    label(c, fr(s.torque * g), x0 - 5, Y(s.torque * g), DIM, 10, 'right');
  }
  const volts = Math.max(b.volts, b.spec.volts * 0.7);
  c.beginPath();
  for (let i = 0; i <= 60; i++) c[i ? 'lineTo' : 'moveTo'](x0 + (pw * i) / 60, Y(first.q.limit((s.maxRpm * i) / 60 / RAD_TO_RPM, volts).torque));
  c.strokeStyle = BLUE;
  c.lineWidth = 2;
  c.stroke();
  c.lineTo(x0 + pw, y1 + h1);
  c.lineTo(x0, y1 + h1);
  c.closePath();
  c.fillStyle = 'rgba(57,135,229,.14)';
  c.fill();
  for (const x of list) {
    if (x.q.spec !== s && x.k !== first.k) continue;
    c.fillStyle = x.q.torque * x.q.omega < 0 ? '#46d08c' : '#ffb020';
    c.strokeStyle = '#14181f';
    c.beginPath();
    c.arc(x0 + pw * clamp(Math.abs(x.q.rpm) / s.maxRpm, 0, 1), Y(Math.abs(x.q.torque)), 5, 0, TAU);
    c.fill();
    c.stroke();
  }
  label(c, '0', x0, y1 + h1 + 10, DIM, 10);
  label(c, `${fr(s.maxRpm)} tr/min`, x0 + pw, y1 + h1 + 10, DIM, 10, 'right');
  label(c, 'point jaune : pousse · vert : récupère', x0 + pw / 2, y1 + h1 + 10, DIM, 10, 'center');
}

function drawChain(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle, m: MechView): void {
  if (v.power) return drawPower(c, w, h, v);
  const e = v.engine;
  const p = e.power;
  const wheels = v.wheelPower;
  const clutch = v.clutchPower;
  const chem = Math.max(p.chemical, 0);
  const list: [string, number, string][] = [
    [v.spec.engine.diesel ? 'Gazole brûlé' : 'Essence brûlée', chem, ORANGE],
    ['Perdu dans l’échappement', Math.max(p.exhaust, 0), GREY],
    ['Perdu dans les parois', Math.max(p.wall, 0), GREY],
    ['Frottements du moteur', p.friction + Math.max(p.accessories, 0), GREY],
    ['Embrayage, boîte et pont', Math.max(clutch - wheels, 0), GREY],
    ['Arrive aux roues', Math.max(wheels, 0), GREEN],
  ];
  // élan du vilebrequin et du volant : il prend de l'énergie quand le régime monte, la rend quand il descend
  const spin = p.gasWork - p.friction - p.accessories - clutch;
  list.splice(4, 0, [spin >= 0 ? 'Mis en réserve dans le volant moteur' : 'Rendu par le volant moteur', spin, GREY]);
  label(c, v.spec.engine.diesel ? 'Où va l’énergie du gazole' : 'Où va l’énergie de l’essence', 0, 7, INK, 12, 'left', 600);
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
  node(0, 0, cw, 'Démarreur', v.power ? 'moteur électrique' : `${fr(e.starterCurrent)} A`, e.contactClosed);
  node(cw + 40, 0, cw, v.power ? 'Convertisseur' : 'Alternateur', `${fr(e.alternatorCurrent)} A`, e.alternatorActive);
  node(0, 62, cw, 'Batterie', `${fr(e.soc * 100)} %`, Math.abs(e.batteryCurrent) > 0.5);
  node(cw + 40, 62, cw, 'Consommateurs', `${fr(e.loadCurrent)} A`, e.loadCurrent > 0.5);
  // un circuit par ligne : fusible, tension à l'appareil, courant (barre : part du calibre du fusible)
  label(c, 'Fusible', 0, 116, DIM, 10.5);
  label(c, 'V · A', w, 116, DIM, 10.5, 'right');
  v.harness.circuits.forEach((q, i) => {
    const y = FUSE_Y + i * FUSE_H;
    const dead = q.blown || q.cut;
    c.fillStyle = q.blown ? RED : q.I > 0.03 ? AMBER : 'rgba(255,255,255,.22)';
    c.beginPath();
    c.roundRect(0, y - 6, 26, 12, 3);
    c.fill();
    label(c, `${fr(q.fuse, q.fuse % 1 ? 1 : 0)}`, 13, y + 0.5, q.I > 0.03 && !q.blown ? '#14181f' : INK, 9.5, 'center', 700);
    label(c, q.label, 34, y, dead ? '#ff9a90' : q.I > 0.03 ? INK : DIM, 11.5);
    label(c, q.blown ? 'fondu' : q.cut ? 'câble coupé' : q.I > 0.03 ? `${fr(q.V, 1)} · ${fr(q.I, 1)}` : '—', w, y, dead ? '#ff9a90' : INK, 11, 'right', 600);
    if (q.I > 0.03) bar(c, 34, y + 7, w - 34, 2, q.I / q.fuse, q.I > q.fuse ? RED : AMBER);
  });
  // tension des 12 dernières secondes
  const y0 = FUSE_Y + v.harness.circuits.length * FUSE_H + 18;
  const ph = h - y0 - 6;
  const x0 = 24;
  const pw = w - x0 - 40;
  label(c, 'Tension de la batterie, 12 dernières secondes (V)', 0, y0 - 13, DIM, 11);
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
const FUSE_Y = 132;
const FUSE_H = 19;

/** Caisse vue de dessus (contour d'origine en pointillé, tôle actuelle en plein), puis l'effort relevé pendant le choc. */
function drawBody(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle): void {
  const k = v.crash;
  const { front, rear } = v.plan.reach;
  const sc = Math.min((w - 8) / (front + rear - 0.09), 84);
  const cx = w / 2 + ((rear - front) / 2 + 0.08) * sc;
  const cy = 72;
  // contour : à chaque endroit du tour, le point le plus en dehors
  const far = new Map<string, { n: (typeof k.nodes)[number]; i: number; d: number }>();
  k.nodes.forEach((n, i) => {
    const side = n.region === 'gauche' || n.region === 'droite';
    if (!side && n.region !== 'avant' && n.region !== 'arrière') return;
    const key = `${n.region}${(side ? n.p.x : n.p.z).toFixed(2)}`;
    const d = side ? Math.abs(n.p.z) : Math.abs(n.p.x);
    const old = far.get(key);
    if (!old || d > old.d) far.set(key, { n, i, d });
  });
  const ring = [...far.values()]
    .sort((a, b) => Math.atan2(a.n.p.z, a.n.p.x * 0.45) - Math.atan2(b.n.p.z, b.n.p.x * 0.45));
  const X = (x: number): number => cx + x * sc;
  const Y = (z: number): number => cy + z * sc;
  const path = (moved: boolean): void => {
    c.beginPath();
    ring.forEach(({ n, i }, q) => c[q ? 'lineTo' : 'moveTo'](X(n.p.x + (moved ? k.u[3 * i] : 0)), Y(n.p.z + (moved ? k.u[3 * i + 2] : 0))));
    c.closePath();
  };
  path(true);
  c.fillStyle = 'rgba(57,135,229,.16)';
  c.fill();
  c.strokeStyle = INK;
  c.lineWidth = 1.8;
  c.stroke();
  c.setLineDash([4, 4]);
  path(false);
  c.strokeStyle = 'rgba(255,255,255,.35)';
  c.lineWidth = 1;
  c.stroke();
  c.setLineDash([]);
  k.nodes.forEach((n, i) => {
    const d = k.crush[i];
    if (d < 0.01) return;
    c.fillStyle = d > 0.25 ? RED : d > 0.08 ? ORANGE : AMBER;
    c.globalAlpha = 0.75;
    c.beginPath();
    c.arc(X(n.p.x + k.u[3 * i]), Y(n.p.z + k.u[3 * i + 2]), 2 + Math.min(d * 9, 4), 0, TAU);
    c.fill();
    c.globalAlpha = 1;
  });
  // portières ouvertes
  c.strokeStyle = '#ffb020';
  c.lineWidth = 3;
  for (const p of v.panels) {
    if (p.detached || p.angle < 0.03 || p.spec.strut) continue;
    const s = Math.sign(p.hinge.z);
    c.beginPath();
    c.moveTo(X(p.hinge.x), Y(p.hinge.z));
    c.lineTo(X(p.hinge.x - 1.4 * Math.cos(p.angle)), Y(p.hinge.z + s * 1.4 * Math.sin(p.angle)));
    c.stroke();
  }
  label(c, 'avant', X(front - 0.7), Y(0), DIM, 10.5, 'center');
  label(c, 'arrière', X(0.67 - rear), Y(0), DIM, 10.5, 'center');
  // effort / enfoncement
  const y0 = 176;
  const ph = h - y0 - 20;
  const x0 = 30;
  const pw = w - x0 - 6;
  label(c, 'Effort pendant le dernier choc (kN)', 0, y0 - 14, INK, 12, 'left', 600);
  const fmax = Math.max(100, Math.ceil(k.peak / 1e5) * 100);
  const xmax = Math.max(0.2, k.record.length ? k.record[k.record.length - 1].x : 0);
  c.lineWidth = 1;
  for (const g of [0, 0.5, 1]) {
    c.strokeStyle = GRID;
    c.beginPath();
    c.moveTo(x0, y0 + ph * (1 - g) + 0.5);
    c.lineTo(x0 + pw, y0 + ph * (1 - g) + 0.5);
    c.stroke();
    label(c, fr(fmax * g), x0 - 5, y0 + ph * (1 - g), DIM, 10, 'right');
  }
  if (!k.record.length) {
    label(c, 'Lance un crash-test pour voir la courbe', x0 + pw / 2, y0 + ph / 2, DIM, 11.5, 'center');
    return;
  }
  c.beginPath();
  c.moveTo(x0, y0 + ph);
  for (const q of k.record) c.lineTo(x0 + (pw * q.x) / xmax, y0 + ph * (1 - q.f / 1000 / fmax));
  c.strokeStyle = ORANGE;
  c.lineWidth = 2;
  c.stroke();
  c.lineTo(x0 + pw, y0 + ph);
  c.closePath();
  c.fillStyle = 'rgba(217,89,38,.2)';
  c.fill();
  label(c, '0', x0, y0 + ph + 11, DIM, 10);
  label(c, `${fr(xmax * 100)} cm parcourus`, x0 + pw, y0 + ph + 11, DIM, 10, 'right');
}

/** Températures du bloc, de l'eau et de l'huile, avec la zone normale. */
function drawCooling(c: CanvasRenderingContext2D, w: number, _h: number, v: Vehicle): void {
  const k = v.cooling;
  const list: [string, number, number, number][] = [
    ['Bloc moteur', k.block, 80, 115],
    ['Eau', k.water, 78, 108],
    ['Huile', k.oil, 75, 125],
  ];
  list.forEach(([name, t, lo, hi], i) => {
    const y = 8 + i * 38;
    const X = (q: number): number => (w * clamp(q, 0, 160)) / 160;
    label(c, name, 0, y, DIM, 11.5);
    label(c, `${fr(t)} °C`, w, y, t > hi ? '#ff9a90' : INK, 12, 'right', 600);
    bar(c, 0, y + 11, w, 8, t / 160, t > hi ? RED : t < lo ? BLUE : GREEN);
    c.strokeStyle = 'rgba(255,255,255,.55)';
    c.lineWidth = 1.5;
    for (const q of [lo, hi]) {
      c.beginPath();
      c.moveTo(X(q), y + 8);
      c.lineTo(X(q), y + 22);
      c.stroke();
    }
  });
  label(c, 'Entre les deux traits : température normale', 0, 122, DIM, 10.5);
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

/** Vitesses de chaque arbre, du moteur aux roues motrices. */
function shafts(v: Vehicle): [string, number, string][] {
  const g = v.gearbox;
  const list: [string, number, string][] = [];
  if (v.thermal) list.push(['Moteur', v.engine.omega, BLUE]);
  if (g.kind !== 'reducteur') list.push([v.spec.gearbox.converter ? 'Entrée de boîte (après convertisseur)' : 'Arbre primaire (après embrayage)', v.inputOmega, BLUE], ['Arbre de transmission (après boîte)', g.finalRatio * v.shafts.carrier, GREEN]);
  for (const u of v.power?.units ?? []) if (u.place === 'avant' || u.place === 'arriere') list.push([`Rotor électrique ${u.place === 'avant' ? 'avant' : 'arrière'}`, u.motors[0].omega, AMBER]);
  const W = ['avant gauche', 'avant droite', 'arrière gauche', 'arrière droite'];
  v.corners.forEach((k, i) => k.axle.driven && list.push([`Roue ${W[i]} (après pont)`, k.omega, ORANGE]));
  return list;
}

function drawDrive(c: CanvasRenderingContext2D, w: number, _h: number, v: Vehicle): void {
  const list = shafts(v);
  const top = Math.max(7600, v.spec.engine.limiterRpm * 1.05, ...(v.power?.units.map((u) => u.motors[0].spec.maxRpm) ?? []));
  list.forEach(([name, om, col], i) => {
    const y = i * 32;
    label(c, name, 0, y + 7, DIM, 11);
    label(c, `${fr(om * RAD_TO_RPM)} tr/min`, w, y + 7, INK, 11, 'right', 600);
    bar(c, 0, y + 15, w, 7, Math.abs(om * RAD_TO_RPM) / top, col);
  });
}

/** Train avant vu de dessus, dessiné aux vraies positions des rotules, puis les efforts qui se disputent la crémaillère. */
function drawSteering(c: CanvasRenderingContext2D, w: number, _h: number, v: Vehicle): void {
  const s = v.steering;
  const k = (w - 6) / 2.06; // px par mètre
  const cx = w / 2;
  const cy = 108;
  const X = (z: number): number => cx + z * k;
  const Y = (x: number): number => cy - x * k;
  const line = (a: [number, number], b: [number, number], width: number, color: string): void => {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(X(a[0]), Y(a[1]));
    c.lineTo(X(b[0]), Y(b[1]));
    c.stroke();
  };
  c.lineCap = 'round';
  for (const i of [0, 1] as const) {
    const k2 = v.corners[i];
    const link = i ? s.right : s.left;
    const side = i ? 1 : -1;
    const z = side * k2.pose.wheel[0];
    c.save();
    c.translate(X(z), Y(0));
    c.rotate(-k2.steer);
    c.fillStyle = k2.lost ? 'rgba(255,75,62,.25)' : 'rgba(255,255,255,.1)';
    c.strokeStyle = k2.sigma > 1 && k2.slipSpeed > 1 ? '#ffb020' : INK;
    c.lineWidth = 1.6;
    c.beginPath();
    c.roundRect(-0.15 * k, -0.35 * k, 0.3 * k, 0.7 * k, 7);
    c.fill();
    c.stroke();
    c.restore();
    label(c, `${fr(Math.abs((k2.steer * 180) / Math.PI), 1)}°`, i ? w : 0, 14, INK, 12.5, i ? 'right' : 'left', 600);
    const o = link.outer(k2.pose.lowerBall[0], k2.pose.lowerBall[1], k2.pose.uprightAngle, link.phi);
    const F = i ? s.rodR : -s.rodL;
    const col = s.broken[i] ? RED : Math.abs(F) < 60 ? DIM : F > 0 ? BLUE : ORANGE;
    const inner: [number, number] = [side * link.inner[2] - s.rack, link.inner[0]];
    line([z, 0], [side * o[2], o[0]], 5, '#7d8794'); // bras de fusée
    if (!s.broken[i]) line(inner, [side * o[2], o[0]], 3 + Math.min(Math.abs(F) / 700, 4), col);
    c.fillStyle = INK;
    for (const p of [inner, [side * o[2], o[0]] as [number, number]]) {
      c.beginPath();
      c.arc(X(p[0]), Y(p[1]), 3.2, 0, TAU);
      c.fill();
    }
  }
  const rx = s.left.inner[0];
  const half = s.spec.innerHalf;
  line([-half - s.rack, rx], [half - s.rack, rx], 5, '#c3cad3');
  c.fillStyle = 'rgba(207,230,255,.2)';
  c.fillRect(X(-0.29), Y(rx) - 7, 0.58 * k, 14);
  c.fillStyle = '#46d08c';
  c.beginPath();
  c.arc(X(-0.2), Y(rx), 5, 0, TAU);
  c.fill();
  label(c, 'Vu de dessus, avant en haut', cx, 14, DIM, 11, 'center');
  // équilibre de la crémaillère
  const hand = s.columnTorque / s.spec.pinionRadius;
  const tyres = s.rodL + s.rodR;
  const list: [string, number, string][] = [
    ['Tes mains, par la colonne', hand, AMBER],
    ['Moteur d’assistance', s.assistForce, BLUE],
    ['Les pneus qui résistent ou recentrent', tyres, GREEN],
  ];
  list.forEach(([name, F, col], i) => {
    const y = 176 + i * 29;
    label(c, name, 0, y, DIM, 11);
    label(c, `${fr(Math.abs(F))} N${Math.abs(F) > 15 ? (F > 0 ? ' ◀' : ' ▶') : ''}`, w, y, INK, 11, 'right', 600);
    const m = w / 2;
    const L = (Math.min(Math.abs(F) / 7000, 1) * w) / 2;
    c.fillStyle = 'rgba(255,255,255,.08)';
    c.fillRect(0, y + 8, w, 6);
    c.fillStyle = col;
    c.fillRect(F > 0 ? m - L : m, y + 8, L, 6);
  });
}

/** Le pneu le plus mal en point, en clair. */
function worstTyre(v: Vehicle): string {
  let k = -1;
  let worst = 0;
  v.tires.forEach((t, i) => {
    const s = v.corners[i].lost ? 9 : ['bon', 'fuite', 'sous-gonflé', 'à plat', 'déchiré', 'jante nue'].indexOf(t.condition);
    if (s > worst) {
      worst = s;
      k = i;
    }
  });
  return k < 0 ? 'quatre pneus sains' : `${WHEELS[k].toLowerCase()} : ${v.corners[k].lost ? 'roue arrachée' : v.tires[k].condition}`;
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
    switches: ['audit'],
    draw: () => undefined,
    rows: (v) => [
      ...(v.thermal ? ([['Moteur', v.engine.running ? `${fr(v.rpm)} tr/min` : v.power ? 'en veille' : 'arrêté'], [v.spec.engine.diesel ? 'Gazole' : 'Essence', `${fr(v.fuel.volumeL, 1)} L`, v.fuel.leakLps > 0.001 ? 'bad' : low(v.fuel.volumeL, 7, 3)]] as Row[]) : []),
      ...(v.power ? ([['Batterie haute tension', `${fr(v.power.battery.soc * 100)} % · ${fr(v.power.battery.volts)} V`, low(v.power.battery.soc * 100, 15, 6)]] as Row[]) : []),
      ['Batterie 12 V', `${fr(v.electrical.voltage, 1)} V`],
      ['Freins', `${fr(Math.max(...v.brakes.discT))} °C`, high(Math.max(...v.brakes.discT), 450, 650)],
      ...(v.gearbox.kind !== 'reducteur' && !v.spec.gearbox.converter ? ([['Embrayage', `${fr(v.clutch.liningC)} °C`, high(v.clutch.liningC, 250, 380)]] as Row[]) : []),
      ['Pneus', `${fr(Math.max(...v.tires.map((t) => t.surfC)))} °C`, high(Math.max(...v.tires.map((t) => t.surfC)), 120, 170)],
    ],
  },
  chaine: {
    title: 'De l’essence aux roues',
    text: 'Rien ne pousse la voiture à part cette chaîne. Débranche une bougie ou la pompe : le maillon s’arrête, et la voiture avec.',
    height: (v) => (v.power ? 22 + (v.thermal ? 7 : 5) * 27 : 377),
    switches: ['plugs', 'pump'],
    draw: drawChain,
    rows: (v) => [
      ['Vitesse', `${fr(Math.abs(v.speed) * 3.6)} km/h`],
      ...(v.thermal ? ([['Durée de combustion', v.engine.power.chemical > 300 ? `${fr(v.engine.burnDeg)}° de vilebrequin` : '—']] as Row[]) : []),
      ...(v.power ? ([['Mode', MODE_TEXT[v.power.mode]]] as Row[]) : []),
    ],
  },
  traction: {
    title: 'Moteurs électriques',
    text: 'L’onduleur découpe le courant de la batterie en trois courants décalés. Ils allument les bobines l’une après l’autre : le champ tourne et entraîne le rotor. Lève le pied : le même moteur devient générateur et recharge la batterie.',
    height: 312,
    draw: drawTraction,
    rows: (v) => {
      const p = v.power;
      if (!p) return [];
      const b = p.battery;
      const all = p.units.flatMap((u) => u.motors);
      const hot = Math.max(...all.map((q) => q.winding));
      return [
        ['Tension et courant', `${fr(b.volts)} V · ${fr(b.amps)} A`],
        ...(portsOf(v).charge ? ([['Prise de charge', v.charging > 0 ? `branchée, ${fr(v.charging / 1000)} kW` : portsOf(v).charge!.where], ['Hyperchargeur', `${CHARGE_TIME} s pour ${fr(b.spec.kWh)} kWh`]] as Row[]) : []),
        ['Température de la batterie', `${fr(b.temp)} °C`, high(b.temp, 48, 58)],
        ['Puissance mécanique', `${fr(all.reduce((s, q) => s + q.torque * q.omega, 0) / 1000, 1)} kW`],
        ['Bobinage le plus chaud', `${fr(hot)} °C`, high(hot, 140, 165)],
        ['Freinage récupéré', `${fr(100 * Math.max(p.regenF, p.regenR))} %`],
        ['Énergie rendue depuis le départ', `${fr(b.back / 3.6e6, 2)} kWh`],
        ['Relais haute tension', b.cut ? 'coupés par le choc' : b.closed ? 'fermés' : 'ouverts', b.cut ? 'bad' : 'ok'],
      ];
    },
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
        ['Régime réel', `${fr(v.rpm)} tr/min`, e.fuelCut ? 'bad' : v.rpm > v.spec.engine.limiterRpm - 400 ? 'warn' : 'ok'],
        ['Couple au volant moteur', `${fr(e.netTorque)} N·m`],
        ['Gaz brûlés', `${fr(Math.max(...e.traces[0].Tb) - 273)} °C max`],
        ['Durée de combustion', e.power.chemical > 300 ? `${fr(e.burnDeg)}°` : '—'],
        [v.spec.engine.diesel ? 'Avance à l’injection' : 'Avance à l’allumage', `${fr(e.sparkAdv)}°`],
        ...(v.spec.engine.diesel ? [] : ([['Cliquetis', e.knockRetard > 3 ? `retard ${fr(e.knockRetard)}°` : 'non', high(e.knockRetard, 3, 9)]] as Row[])),
        ...(e.boost ? ([[e.boost.spec.kind === 'turbo' ? 'Turbo' : 'Compresseur', `${fr(e.boost.bar, 2)} bar · ${fr(e.boost.rpm)} tr/min`]] as Row[]) : []),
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
        ['Trappe et goulot', f.refueling ? `${fr(v.service.lps || f.spec.refuelRateLps, 1)} L/s entrent` : (portsOf(v).carburant?.where ?? '—')],
        ['Plein complet en station', `${fr(fillTime(f.spec.capacityL))} s pour ${fr(f.spec.capacityL)} L`],
        [v.spec.engine.diesel ? 'Gazole au-dessus de la pompe' : 'Essence au-dessus de la pompe', `${fr(f.pickupDepth * 1000)} mm`, f.dry ? 'bad' : 'ok'],
        ['Pression dans la rampe', `${fr(v.engine.rail.bar, 1)} bar`, v.engine.ignition && !v.spec.engine.diesel && !v.spec.engine.thermo.injection.direct ? low(v.engine.rail.bar, 2.6, 2) : 'ok'],
        ['Fuite', f.leakLps > 0.001 ? `${fr(f.leakLps, 2)} L/s` : 'aucune', f.leakLps > 0.001 ? 'bad' : 'ok'],
        ['Richesse λ (1 = idéal)', v.engine.running && v.engine.fuelFlowKgs > 0 ? fr(v.engine.lambda, 2) : '—'],
      ];
    },
  },
  electricite: {
    title: 'Électricité 12 V',
    text: 'Chaque appareil a son câble et son fusible. Clique sur une ligne du tableau pour retirer ou remettre un fusible : sans celui de la pompe ou du calculateur, le moteur s’arrête.',
    height: 480,
    switches: ['lights', 'left', 'right', 'hazard', 'windows', 'night'],
    draw: drawElectric,
    click: (y, v) => {
      const q = v.harness.circuits[Math.round((y - FUSE_Y) / FUSE_H)];
      if (q) v.harness.replaceFuse(q.id);
    },
    rows: (v) => {
      const e = v.electrical;
      return [
        ['Batterie', e.batteryCurrent > 0.5 ? `se vide, ${fr(e.batteryCurrent)} A` : e.batteryCurrent < -0.5 ? `se recharge, ${fr(-e.batteryCurrent)} A` : 'au repos'],
        ['Charge', `${fr(e.soc * 100)} %`, low(e.soc * 100, 50, 25)],
        ['Témoin de charge', e.chargeWarning ? 'allumé' : 'éteint', e.chargeWarning ? 'warn' : 'ok'],
        ...(v.power ? [] : ([['Couple pris par l’alternateur', `${fr(e.alternatorTorque, 1)} N·m`]] as Row[])),
        ['Phares', e.headlights ? `${fr(v.harness.beamL.flux + v.harness.beamR.flux)} lumens` : 'éteints'],
        ['Filament de phare', `${fr(v.harness.beamL.T - 273)} °C`],
      ];
    },
  },
  refroidissement: {
    title: 'Eau et huile',
    text: 'La combustion chauffe le bloc ; l’eau emporte cette chaleur jusqu’au radiateur, refroidi par le vent et le ventilateur. Radiateur percé dans un choc : le moteur surchauffe et finit par casser.',
    height: 130,
    draw: drawCooling,
    rows: (v) => {
      const k = v.cooling;
      if (!v.thermal) return [['Eau du circuit', `${fr(k.water)} °C`], ['Batterie', `${fr(v.power!.battery.temp)} °C`, high(v.power!.battery.temp, 48, 58)], ['Bobinages', `${fr(Math.max(...v.power!.units.flatMap((u) => u.motors.map((q) => q.winding))))} °C`], ['Ventilateur', v.harness.fanOmega > 5 ? `${fr(v.harness.fanOmega * RAD_TO_RPM)} tr/min` : 'arrêté'], ['Eau dans le circuit', `${fr(k.volume, 1)} L`, low(k.volume, 5, 2.5)]];
      return [
        ['Chaleur reçue par les parois', `${fr(Math.max(v.engine.power.wall, 0) / 1000, 1)} kW`],
        ['Chaleur rendue à l’air', `${fr(k.rejected / 1000, 1)} kW`],
        ['Thermostat', `ouvert à ${fr(k.thermostat * 100)} %`],
        ['Ventilateur', v.harness.fanOmega > 5 ? `${fr(v.harness.fanOmega * RAD_TO_RPM)} tr/min` : 'arrêté'],
        ['Eau dans le circuit', `${fr(k.volume, 1)} L`, low(k.volume, 5, 2.5)],
        ['Pression d’huile', `${fr(k.oilBar, 1)} bar`, v.engine.running ? low(k.oilBar, 0.6, 0.3) : 'ok'],
        ['Frottements dus à l’huile', `×${fr(k.drag, 2)}`],
        ['État du moteur', `${fr(v.damage.engine * 100)} %`, low(v.damage.engine * 100, 60, 20)],
      ];
    },
  },
  carrosserie: {
    title: 'Carrosserie et chocs',
    text: 'Rouge : acier très dur, jaune : dur, bleu : acier doux qui s’écrase. Pendant un choc, c’est la résistance de ces pièces qui arrête la voiture ; la tôle garde ses plis.',
    height: 296,
    switches: ['wall', 'pole', 'parking', 'doorL', 'doorR', 'hood', 'trunk', 'repair'],
    draw: drawBody,
    rows: (v) => {
      const k = v.crash;
      const door = (id: 'porteG' | 'porteD'): Row => {
        const p = v.panel(id);
        return [p.spec.label, p.detached ? 'arrachée' : p.jammed && p.latched ? 'coincée' : p.latched ? 'fermée' : `ouverte de ${fr((p.angle * 180) / Math.PI)}°`, p.detached ? 'bad' : p.jammed ? 'warn' : 'ok'];
      };
      const bent = Math.max(...v.corners.map((_, i) => Math.abs(v.wheelBent(i))));
      return [
        ['Vitesse au moment du choc', k.record.length ? `${fr(k.impactSpeed * 3.6)} km/h` : '—'],
        ['Énergie absorbée par la tôle', `${fr(k.absorbed / 1000, 1)} kJ`],
        ['Écrasement à l’avant', `${fr(k.regionCrush('avant') * 100)} cm`],
        ['Écrasement à l’arrière', `${fr(k.regionCrush('arrière') * 100)} cm`],
        ['Écrasement sur les côtés', `${fr(Math.max(k.regionCrush('gauche'), k.regionCrush('droite')) * 100)} cm`],
        door('porteG'),
        door('porteD'),
        ['Pare-brise', v.windshieldOk ? 'intact' : 'fendu', v.windshieldOk ? 'ok' : 'bad'],
        ['Roue faussée', bent > 0.004 ? `${fr((bent * 180) / Math.PI, 1)}°` : 'non', bent > 0.004 ? 'warn' : 'ok'],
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
    height: (v) => shafts(v).length * 32,
    draw: drawDrive,
    rows: (v) => {
      const g = v.gearbox;
      if (v.spec.layout) return driveRows(v);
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
        ['Torsion des demi-arbres', `${fr((v.shafts.twistL * 180) / Math.PI, 1)}° / ${fr((v.shafts.twistR * 180) / Math.PI, 1)}°`],
        ['Huile du pont', `${fr(v.diffTempC)} °C`, high(v.diffTempC, 120, 150)],
      ];
    },
  },
  direction: {
    title: 'Direction et commandes',
    text: 'Tourne avec Q et D : la colonne se vrille, le pignon pousse la crémaillère, les biellettes font pivoter les roues. Aucun angle n’est imposé aux roues, tout passe par ces pièces. Retire le fusible « direction » : le volant devient très lourd.',
    height: 262,
    switches: ['steerFuse', 'horn'],
    draw: drawSteering,
    rows: (v) => {
      const s = v.steering;
      const mean = 0.5 * (v.corners[0].steer + v.corners[1].steer);
      const R = Math.abs(mean) > 0.012 ? v.spec.wheelbase / Math.tan(Math.abs(mean)) : 0;
      return [
        ['Volant', `${fr(Math.abs((s.wheel * 180) / Math.PI))}° sur ${fr((s.lock * 180) / Math.PI)}°`],
        ['Effort des mains', `${fr(Math.abs(s.handTorque), 1)} N·m`],
        ['Démultiplication', Math.abs(mean) > 0.012 ? `${fr(Math.abs(s.wheel / mean), 1)} tours pour 1` : '—'],
        ['Rayon du virage', R > 0 && R < 400 ? `${fr(R, 1)} m` : 'tout droit'],
        ['Assistance', s.amps > 0.3 ? `${fr(s.amps, 1)} A` : 'au repos', v.engine.ignition && v.harness.supply('direction', v.electrical.voltage) < 9 ? 'bad' : 'ok'],
        ['Pédale de frein', `${fr(v.brakes.pedalTravel * 1000)} mm · ${fr(v.brakes.pedalForce)} N`],
        ['Accélérateur', v.thermal && !v.spec.engine.diesel ? `${fr(v.throttleEff * 100)} % → papillon ${fr(v.engine.throttleAngle)}°` : `${fr(v.throttleEff * 100)} %`],
        ['Biellettes', s.broken.some(Boolean) ? 'arrachée' : Math.max(...s.short) > 0.004 ? 'pliée' : 'droites', s.broken.some(Boolean) ? 'bad' : Math.max(...s.short) > 0.004 ? 'warn' : 'ok'],
      ];
    },
  },
  chassis: {
    title: 'Pneus et châssis',
    text: 'Flèche verte : poids sur la roue. Flèche orange : adhérence. Couleur du pneu : bleu froid, vert idéal, rouge trop chaud. Clique sur une roue pour la crever, reclique pour la remonter neuve.',
    height: 196,
    switches: ['tyre'],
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
        ['État', worstTyre(v), v.tires.some((t, i) => t.flat || v.corners[i].lost) ? 'bad' : v.tires.some((t) => t.hole > 0 || t.pressureBar < 1.7) ? 'warn' : 'ok'],
        ['Gomme la plus usée', `${fr(tread, 1)} mm sur ${TREAD_NEW_MM}`, low(tread, 3, 1.2)],
        ['Adhérence arrière', `${fr(Math.min(T[2].grip(), T[3].grip()) * 100)} %`, low(Math.min(T[2].grip(), T[3].grip()) * 100, 90, 75)],
        ['Énergie de glissement', `${fr(T.reduce((a, t) => a + t.slipPower, 0) / 1000)} kW`],
      ];
    },
  },
};

const MODE_TEXT = { auto: 'automatique', electrique: 'électrique', sport: 'sport', recharge: 'recharge' } as const;

/** Transmission d'une voiture du garage : boîte de n'importe quel type, deux ou quatre roues motrices. */
function driveRows(v: Vehicle): Row[] {
  const g = v.gearbox;
  const mech = g.kind !== 'reducteur';
  const conv = !!v.spec.gearbox.converter;
  const drive = [v.driveFL, v.driveFR, v.driveL, v.driveR];
  const on = v.corners.map((c) => c.axle.driven);
  const rows: Row[] = [];
  if (mech) {
    rows.push(['Type', BOX_NAME[g.kind]], [g.kind === 'cvt' ? 'Démultiplication' : 'Rapport', gearText(v)]);
    rows.push([conv ? 'Couple dans le convertisseur' : 'Couple dans l’embrayage', `${fr(v.clutchTorque)} N·m`], [conv ? 'Glissement' : 'Patinage', `${fr(Math.abs(v.clutchSlipRpm))} tr/min`, conv ? 'ok' : high(Math.abs(v.clutchSlipRpm), 150, 800)]);
    if (conv) rows.push(['Huile de boîte', `${fr(v.fluidC)} °C`, high(v.fluidC, 120, 150)], ['Pontage du convertisseur', `${fr(g.lockup * 100)} %`]);
    else rows.push(['Température embrayage', `${fr(v.clutch.liningC)} °C`, high(v.clutch.liningC, 250, 380)], ['Garniture d’embrayage', `${fr(v.clutch.lining * 100)} %`, low(v.clutch.lining * 100, 40, 15)]);
    if (g.kind === 'double') rows.push(['Relais entre embrayages', g.nextGear ? `${fr(g.share * 100)} % sur le ${g.nextGear}` : 'aucun']);
    if (g.kind === 'manuelle') rows.push(['Synchro le plus usé', `${fr(Math.min(...g.synchro) * 100)} %`, low(Math.min(...g.synchro) * 100, 60, 25)]);
    if (v.spec.drive && v.spec.drive.front > 0 && v.spec.drive.front < 1) rows.push(['Couple passé à l’avant par l’accouplement', `${fr(v.centerTorque)} N·m`]);
  }
  if (on[0]) rows.push(['Roues avant G / D', `${fr(drive[0])} / ${fr(drive[1])} N·m`]);
  if (on[2]) rows.push(['Roues arrière G / D', `${fr(drive[2])} / ${fr(drive[3])} N·m`]);
  rows.push(['Huile du pont', `${fr(v.diffTempC)} °C`, high(v.diffTempC, 120, 150)]);
  return rows;
}

/** Systèmes que possède cette voiture. */
export function systemsOf(v: Vehicle): System[] {
  const all = Object.keys(PAGES) as System[];
  return all.filter((s) => (s === 'traction' ? !!v.power : s === 'moteur' || s === 'carburant' ? v.thermal : true));
}

/** Titre et explication d'une page selon ce qui est sous le capot. */
function pageOf(sys: System, v: Vehicle | null): Page {
  const p = PAGES[sys];
  if (!v?.spec.layout) return p;
  const e = v.spec.engine;
  const over = (o: Partial<Page>): Page => ({ ...p, ...o });
  if (sys === 'moteur') {
    const n = e.cylinders;
    const shape = { ligne: 'en ligne', v: 'en V', plat: 'à plat', w: 'en W' }[e.layout?.kind ?? 'ligne'];
    const title = `${e.diesel ? 'Diesel' : 'Moteur'} ${n} cylindres ${shape}`;
    const extra = e.boost ? (e.boost.kind === 'turbo' ? ' Le turbo, poussé par les gaz chauds, comprime l’air avant qu’il entre.' : ' Le compresseur, entraîné par la courroie, force l’air à entrer dès les bas régimes.') : '';
    return over({ title, text: e.diesel ? `Ici, pas de bougie : l’air est si comprimé qu’il dépasse 500 °C, et le gazole injecté s’enflamme tout seul.${extra}` : p.text + extra });
  }
  if (sys === 'chaine' && v.power) return over({ title: v.thermal ? 'De l’énergie aux roues' : 'De la batterie aux roues', switches: v.thermal ? p.switches : [], text: v.thermal ? 'Le calculateur choisit à chaque instant qui pousse : l’essence, la batterie, ou les deux. Au freinage, les moteurs électriques reprennent l’énergie de la voiture.' : 'La batterie donne un courant, les bobines en font un champ tournant, le rotor pousse les roues. Au freinage, tout marche à l’envers et la batterie se remplit.' });
  if (sys === 'transmission') {
    const k = v.gearbox.kind;
    const text = k === 'double' ? 'Deux embrayages, deux arbres emboîtés : les rapports pairs sur l’un, les impairs sur l’autre. Pendant que l’un pousse (vert), l’autre a déjà enclenché le suivant (bleu) : le relais se fait sans coupure.' : k === 'automatique' ? 'Des trains de pignons tournent en permanence ; serrer certains embrayages (en vert) bloque une roue ou une autre et change la démultiplication. L’huile du convertisseur remplace la pédale.' : k === 'cvt' ? 'Une courroie d’acier entre deux poulies dont les flasques s’écartent ou se resserrent : la démultiplication glisse sans aucun à-coup, le moteur reste au bon régime.' : k === 'reducteur' ? 'Pas de boîte : un moteur électrique pousse dès l’arrêt et monte très haut en régime. Un simple réducteur suffit entre lui et les roues.' : k === 'sequentielle' ? 'Le chemin du couple est en vert. Un tambour tourne d’un cran à chaque impulsion : les rapports passent l’un après l’autre, en trois centièmes de seconde.' : p.text;
    return over({ title: k === 'reducteur' ? 'Transmission directe' : BOX_NAME[k], text });
  }
  if (sys === 'refroidissement' && !v.thermal) return over({ title: 'Refroidissement', height: 0, text: 'Les moteurs électriques, l’onduleur et la batterie chauffent peu, mais ils craignent la chaleur : un circuit d’eau les relie au radiateur.' });
  if (sys === 'carburant' && e.diesel) return over({ title: 'Gazole', text: 'Une pompe à très haute pression remplit la rampe ; chaque injecteur s’ouvre moins d’un millième de seconde. Le liquide du réservoir est calculé vague par vague.' });
  return p;
}

export const SYSTEM_TITLES: Record<System, string> = { ensemble: 'Ensemble', chaine: 'Essence → roues', moteur: 'Moteur', traction: 'Moteurs électriques', carburant: 'Carburant', electricite: 'Électricité', freins: 'Freins', transmission: 'Transmission', direction: 'Direction', chassis: 'Pneus et châssis', refroidissement: 'Eau et huile', carrosserie: 'Carrosserie' };

/** Panneau de droite : explication courte, schéma vivant, valeurs réelles. */
export class TechPanel {
  readonly el = document.createElement('aside');
  private readonly title = document.createElement('h2');
  private readonly text = document.createElement('p');
  private readonly canvas = document.createElement('canvas');
  private readonly table = document.createElement('dl');
  private readonly box = document.createElement('div');
  private switches: { el: HTMLButtonElement; kind: SwitchId; idx: number; text: string; on: (() => boolean) | null }[] = [];
  actions: PanelActions | null = null;
  private car: Vehicle | null = null;
  private readonly cells: { dt: HTMLElement; dd: HTMLElement }[] = [];
  private page: Page = PAGES.ensemble;
  private acc = 0;
  private hist = 0;

  constructor() {
    this.el.id = 'techpanel';
    this.el.className = 'panel';
    this.canvas.setAttribute('role', 'img');
    this.box.className = 'switches';
    this.canvas.addEventListener('click', (e) => {
      if (this.car) this.page.click?.(e.offsetY, this.car);
      document.getElementById('c')?.focus();
    });
    this.el.append(this.title, this.text, this.box, this.canvas, this.table);
  }

  /** Nouvelle voiture : ses interrupteurs ne sont plus les mêmes. */
  setCar(v: Vehicle): void {
    this.car = v;
    this.switches = [];
    this.box.replaceChildren();
    history.length = 0;
  }

  show(sys: System): void {
    this.page = pageOf(sys, this.car);
    this.title.textContent = this.page.title;
    this.text.textContent = this.page.text;
    const tall = this.tall;
    this.canvas.style.display = tall ? 'block' : 'none';
    this.canvas.style.height = `${tall}px`;
    this.canvas.style.cursor = this.page.click ? 'pointer' : '';
    this.canvas.setAttribute('aria-label', `Schéma animé : ${this.page.title}. Les valeurs sont reprises dans le tableau dessous.`);
    this.box.style.display = this.page.switches ? '' : 'none';
    this.acc = 1;
  }

  private get tall(): number {
    const h = this.page.height;
    return typeof h === 'number' ? h : this.car ? h(this.car) : 0;
  }

  /** Interrupteurs et essais. Le clavier reste à la conduite après un clic. */
  private buildSwitches(v: Vehicle): void {
    const mk = (kind: SwitchId, text: string, act: () => void, on: (() => boolean) | null = null, idx = 0): void => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = text;
      if (kind !== 'plugs' && kind !== 'pump' && kind !== 'tyre') el.className = on ? 'toggle' : 'go';
      el.addEventListener('click', () => {
        act();
        document.getElementById('c')?.focus();
      });
      this.box.append(el);
      this.switches.push({ el, kind, idx, text, on });
    };
    const h = v.harness;
    const a = this.actions;
    if (v.thermal) v.engine.plugs.forEach((_, i) => mk('plugs', `${v.spec.engine.diesel ? 'Injecteur' : 'Bougie'} ${i + 1}`, () => (v.engine.plugs[i] = !v.engine.plugs[i]), () => v.engine.plugs[i], i));
    mk('pump', 'Pompe', () => (v.pumpPlugged = !v.pumpPlugged), () => v.pumpPlugged);
    v.tires.forEach((t, i) => mk('tyre', WHEELS[i], () => (t.hole > 0 || t.carcass < 1 || v.corners[i].lost ? v.fixWheel(i) : t.puncture(45)), () => t.hole === 0 && t.carcass === 1 && !v.corners[i].lost, i));
    mk('steerFuse', 'Fusible de direction', () => h.replaceFuse('direction'), () => !h.get('direction').blown);
    mk('horn', 'Klaxon', () => (v.hornTime = 0.6), () => h.get('klaxon').I > 0.1);
    mk('lights', 'Phares', () => (v.electrical.headlights = !v.electrical.headlights), () => v.electrical.headlights);
    mk('left', 'Clignotant gauche', () => ([h.leftOn, h.rightOn] = [!h.leftOn, false]), () => h.leftOn);
    mk('right', 'Clignotant droit', () => ([h.rightOn, h.leftOn] = [!h.rightOn, false]), () => h.rightOn);
    mk('hazard', 'Détresse', () => (h.hazard = !h.hazard), () => h.hazard);
    mk('windows', 'Vitres baissées', () => (v.windowTarget = v.windowTarget ? 0 : 1), () => v.windowTarget > 0);
    if (a) {
      mk('night', 'Nuit', a.night, a.isNight);
      mk('wall', 'Crash-test : mur à 56 km/h', () => a.crash('wall'));
      mk('pole', 'Poteau de côté à 32 km/h', () => a.crash('pole'));
      mk('parking', 'Choc de parking à 8 km/h', () => a.crash('parking'));
    }
    for (const [k, id] of [['doorL', 'porteG'], ['doorR', 'porteD'], ['hood', 'capot'], ['trunk', 'coffre']] as const) if (v.panels.some((p) => p.spec.id === id)) mk(k, v.panel(id).spec.label, () => v.panel(id).toggle(), () => v.panel(id).isOpen);
    if (a) mk('repair', 'Réparer', a.repair);
    if (a) mk('audit', 'Contrôle technique : la voiture est-elle réaliste ?', a.audit);
  }

  private updateSwitches(v: Vehicle): void {
    if (!this.switches.length) this.buildSwitches(v);
    for (const s of this.switches) {
      s.el.style.display = this.page.switches?.includes(s.kind) ? '' : 'none';
      if (!s.on) continue;
      const on = s.on();
      s.el.setAttribute('aria-pressed', String(on));
      if (s.kind === 'plugs' || s.kind === 'pump') s.el.title = on ? 'Branchée : cliquer pour débrancher' : 'Débranchée : cliquer pour rebrancher';
      if (s.kind === 'tyre') s.el.title = on ? 'Cliquer pour percer ce pneu' : 'Cliquer pour remonter une roue neuve';
    }
  }

  update(dt: number, v: Vehicle, m: MechView): void {
    this.hist += dt;
    if (this.hist > 0.05) {
      this.hist = 0;
      history.push(v.electrical.voltage);
      if (history.length > 240) history.shift();
    }
    this.car = v;
    const p = this.page;
    if (this.el.offsetParent === null && getComputedStyle(this.el).display === 'none') return;
    const tall = this.tall;
    if (tall) {
      const w = this.canvas.clientWidth;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(tall * dpr)) {
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(tall * dpr);
      }
      const c = this.canvas.getContext('2d')!;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, tall);
      p.draw(c, w, tall, v, m);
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
