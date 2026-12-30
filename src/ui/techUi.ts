import * as THREE from 'three';
import type { MechView } from '../render/mechShared';
import { ModularMechanics } from '../render/modular/mechanics';
import { SYSTEMS, type System } from '../render/focus';
import type { TechShot } from '../render/cameras';
import type { Vehicle } from '../sim/vehicle';
import { PLAY } from './edition';
import { SYSTEM_TITLES, TechPanel, systemsOf, type PanelActions } from './techPanel';

/** Cadrages : la moitié droite des carters est retirée, on regarde donc la mécanique depuis la droite. */
export const SHOTS: Record<System, TechShot> = {
  ensemble: { target: [0.05, -0.12, 0], az: 48, el: 26, dist: 6.6 },
  chaine: { target: [-0.12, -0.2, 0], az: 82, el: 20, dist: 6 },
  moteur: { target: [1.03, -0.12, 0], az: 72, el: 7, dist: 1.4 },
  traction: { target: [0, -0.15, 0], az: 52, el: 34, dist: 5 },
  carburant: { target: [-0.35, -0.2, 0], az: 128, el: 34, dist: 4.9 },
  electricite: { target: [-0.05, -0.05, 0], az: 50, el: 36, dist: 5.9 },
  refroidissement: { target: [1.52, -0.1, 0], az: 62, el: 24, dist: 2.7 },
  carrosserie: { target: [0, 0.02, 0], az: 52, el: 27, dist: 6.4 },
  freins: { target: [0.75, -0.12, 0.1], az: 38, el: 34, dist: 3.9 },
  transmission: { target: [0.42, -0.24, 0], az: 98, el: 24, dist: 1.9 },
  direction: { target: [0.72, -0.05, -0.2], az: -48, el: 36, dist: 3.3 },
  chassis: { target: [0, -0.2, 0], az: 40, el: 32, dist: 6.4 },
};

/** Cadrages d'une voiture du garage : ils suivent la place réelle du moteur, de la boîte et des batteries. */
export function shotsOf(v: Vehicle, mech: MechView): Record<System, TechShot> {
  if (!(mech instanceof ModularMechanics)) return SHOTS;
  const k = v.spec.length / 4.6;
  const { reach } = v.plan;
  const mid = (reach.front - reach.rear) / 2;
  const at = mech.at;
  const xF = v.corners[0].x;
  const p = (q: THREE.Vector3, dy = 0): [number, number, number] => [q.x, q.y + dy, q.z * 0.5];
  const across = Math.abs(mech.engine.rotation.y) > 0.1;
  const out = { ...SHOTS };
  const wide = (s: TechShot, x = mid): TechShot => ({ ...s, target: [x, s.target[1], s.target[2]], dist: s.dist * k });
  for (const s of ['ensemble', 'chaine', 'carburant', 'electricite', 'chassis', 'carrosserie', 'traction'] as const) out[s] = wide(SHOTS[s]);
  if (mech.unit) {
    const b = mech.ports.block;
    const big = Math.max(1, (v.spec.layout?.length ?? 0.45) / 0.45);
    out.moteur = { target: [mech.engine.position.x, b.y + 0.02, across ? mech.engine.position.z : 0], az: across ? 158 : 74, el: across ? 24 : 10, dist: 1.35 * Math.pow(big, 0.8) };
  }
  const g = at.gearbox?.(2) ?? at.diffR ?? at.diffF ?? at.motors[0]?.at;
  if (g) out.transmission = { target: p(g, -0.06), az: across ? 150 : 98, el: 26, dist: at.gearbox ? 2 : 2.4 };
  out.freins = { ...SHOTS.freins, target: [xF - 0.5, SHOTS.freins.target[1], 0.1], dist: SHOTS.freins.dist * k };
  out.direction = { ...SHOTS.direction, target: [xF - 0.54, SHOTS.direction.target[1], -0.2] };
  out.refroidissement = mech.unit && mech.engine.position.x > 0 ? { ...SHOTS.refroidissement, target: [xF + 0.26, -0.1, 0] } : { ...SHOTS.refroidissement, target: [mid, -0.1, 0], dist: 5.4 * k };
  return out;
}

/** Version General : quelques vues, pour regarder tourner la mécanique sans tableau de bord. */
const PLAY_TABS: System[] = ['ensemble', 'moteur', 'traction', 'transmission', 'freins', 'direction', 'chassis'];
/** Vues que cette voiture propose dans la version en cours. */
export const viewsOf = (v: Vehicle): System[] => systemsOf(v).filter((s) => PLAY.lab || PLAY_TABS.includes(s));

export const RATES = [1, 0.25, 0.05];
const LOOK = (): string => (PLAY.lab ? 'Vue technique' : 'Vue mécanique');
const RATE_TEXT = ['Temps réel', 'Ralenti ×1/4', 'Ralenti ×1/20'];

export interface TechActions extends PanelActions {
  setTech: (sys: System | null) => void;
  cycleRate: () => void;
  ignition: () => void;
  /** Rapproche la caméra d'une pièce (null : cadrage du système). */
  zoom: (s: TechShot) => void;
  /** Ouvre le menu de réglages. */
  menu: () => void;
}

interface Tag {
  el: HTMLButtonElement;
  val: HTMLElement;
  line: SVGLineElement;
  dot: SVGCircleElement;
  idx: number;
  x: number;
  y: number;
  h: number;
  /** Hauteur d'ancrage lissée : une étiquette de piston ne change pas de place à chaque tour. */
  sy: number;
}

/** Barre de vues, étiquettes reliées aux pièces, panneau explicatif et cadre de la fenêtre « moteur en direct ». */
export class TechUi {
  sys: System | null = null;
  readonly panel = new TechPanel();
  readonly pip = document.createElement('button');
  private readonly bar = document.createElement('nav');
  private readonly toggle = document.createElement('button');
  private readonly rate = document.createElement('button');
  private readonly start = document.createElement('button');
  private readonly tabs = new Map<System, HTMLButtonElement>();
  private readonly note = document.createElement('div');
  private readonly layer = document.createElement('div');
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly tags: Tag[] = [];
  private readonly pipText = document.createElement('span');
  private readonly p = new THREE.Vector3();
  private acc = 1;
  private zoomed = -1;
  private mech!: MechView;
  private car!: Vehicle;
  /** Cadrages de la voiture en cours. */
  shots: Record<System, TechShot> = SHOTS;

  constructor(private readonly act: TechActions, private readonly canvas: HTMLCanvasElement) {
    const btn = (b: HTMLButtonElement, text: string, on: () => void): HTMLButtonElement => {
      b.type = 'button';
      b.textContent = text;
      // le clavier sert à conduire : le bouton ne garde jamais le focus après un clic
      b.addEventListener('click', () => {
        on();
        canvas.focus();
      });
      return b;
    };
    this.bar.id = 'techbar';
    this.bar.setAttribute('aria-label', 'Vues techniques');
    for (const s of SYSTEMS) {
      const b = btn(document.createElement('button'), SYSTEM_TITLES[s], () => act.setTech(s));
      b.className = 'tab';
      this.tabs.set(s, b);
      this.bar.append(b);
    }
    this.toggle.id = 'techtoggle';
    btn(this.toggle, LOOK(), () => act.setTech(this.sys ? null : 'ensemble'));
    this.rate.id = 'ratebtn';
    btn(this.rate, RATE_TEXT[0], () => act.cycleRate());
    this.start.id = 'startbtn';
    btn(this.start, 'Démarrer le moteur', () => act.ignition());
    this.panel.actions = act;
    const right = document.createElement('div');
    right.id = 'techright';
    const gear = document.createElement('button');
    gear.id = 'menubtn';
    btn(gear, 'Réglages', () => act.menu());
    right.append(this.start, this.rate, gear, this.toggle);
    this.note.id = 'technote';
    this.layer.id = 'taglayer';
    this.layer.append(this.svg as unknown as Node);
    this.pip.id = 'pip';
    btn(this.pip, '', () => act.setTech('moteur'));
    this.pip.title = 'Ouvrir la vue technique du moteur';
    this.pip.append(this.pipText);
    document.body.append(this.layer, this.bar, right, this.panel.el, this.note, this.pip);
  }

  /** Nouvelle voiture : onglets, étiquettes et cadrages repartent de ses pièces. */
  attach(v: Vehicle, mech: MechView): void {
    const { act, canvas } = this;
    this.mech = mech;
    this.car = v;
    this.shots = shotsOf(v, mech);
    this.panel.setCar(v);
    for (const t of this.tags) for (const o of [t.el, t.line, t.dot]) o.remove();
    this.tags.length = 0;
    const has = viewsOf(v);
    for (const [s, b] of this.tabs) b.style.display = has.includes(s) ? '' : 'none';
    this.tabs.get('chaine')!.textContent = !v.thermal ? 'Batterie → roues' : v.power ? 'Énergie → roues' : v.spec.engine.diesel ? 'Gazole → roues' : 'Essence → roues';
    this.tabs.get('refroidissement')!.textContent = v.thermal ? 'Eau et huile' : 'Refroidissement';
    this.pip.style.display = v.thermal ? '' : 'none';
    mech.labels.forEach((l, idx) => {
      const el = document.createElement('button');
      el.className = 'tag';
      const b = document.createElement('b');
      b.textContent = l.title;
      const val = document.createElement('span');
      el.append(b, val);
      btnGoto(
        el,
        () => {
          if (l.goto) return act.setTech(l.goto);
          const base = this.shots[this.sys ?? 'ensemble'];
          if (this.zoomed === idx) {
            this.zoomed = -1;
            return act.zoom(base);
          }
          this.zoomed = idx;
          const at = typeof l.at === 'function' ? l.at() : l.at;
          const [az, el2, dist] = l.zoom ?? [base.az, base.el, base.dist * 0.45];
          act.zoom({ target: [at.x, at.y, at.z], az, el: el2, dist });
        },
        canvas,
      );
      el.style.display = 'none';
      this.layer.append(el);
      const ns = 'http://www.w3.org/2000/svg';
      const line = document.createElementNS(ns, 'line');
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('r', '3.5');
      line.style.display = dot.style.display = 'none';
      this.svg.append(line, dot);
      this.tags.push({ el, val, line, dot, idx, x: 0, y: 0, h: 40, sy: 0 });
    });
  }

  /** Affiche un système (ou `null` : conduite). */
  show(sys: System | null): void {
    this.sys = sys;
    this.zoomed = -1;
    this.tags.forEach((t) => (t.x = 0));
    document.body.classList.toggle('tech', sys !== null);
    this.toggle.textContent = sys ? 'Conduire' : LOOK();
    this.toggle.append(Object.assign(document.createElement('kbd'), { textContent: 'Entrée' }));
    for (const [k, b] of this.tabs) b.setAttribute('aria-pressed', String(k === sys));
    if (sys) this.panel.show(sys);
    for (const t of this.tags) {
      const on = sys !== null && this.mech.labels[t.idx].tabs.includes(sys);
      t.el.style.display = on ? '' : 'none';
      t.line.style.display = t.dot.style.display = on ? '' : 'none';
    }
    this.acc = 1;
  }

  setRate(i: number): void {
    this.rate.textContent = RATE_TEXT[i];
    this.rate.classList.toggle('on', i > 0);
  }

  update(dt: number, v: Vehicle, camera: THREE.PerspectiveCamera, root: THREE.Object3D): void {
    this.panel.update(dt, v, this.mech);
    this.acc += dt;
    const text = this.acc > 0.1;
    if (text) {
      this.acc = 0;
      this.start.textContent = v.engine.ignition ? 'Couper le contact' : v.thermal ? 'Démarrer le moteur' : 'Mettre le contact';
      this.start.append(Object.assign(document.createElement('kbd'), { textContent: 'I' }));
      const n = Math.round(1 / this.mech.clock.k);
      const slow = n > 1 && (v.engine.omega > 1 || Math.abs(v.speed) > 0.3);
      this.note.textContent = slow ? `Pièces tournantes affichées ${n} fois plus lentement que le régime réel, pour qu’on les voie` : '';
      this.note.style.display = this.sys && slow ? '' : 'none';
      this.pipText.textContent = v.engine.omega > 1 ? `Moteur en direct · ${Math.round(v.rpm)} tr/min · ralenti ×1/${Math.max(n, 1)}` : 'Moteur en direct · arrêté';
    }
    if (this.sys) this.layout(v, camera, root, text, 1 - Math.exp(-dt * 11));
  }

  /** Étiquettes rangées en deux colonnes de part et d'autre de la mécanique, reliées à leur pièce, sans chevauchement. */
  private layout(v: Vehicle, camera: THREE.PerspectiveCamera, root: THREE.Object3D, text: boolean, k: number): void {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const rightEdge = W - (this.panel.el.offsetWidth || 0) - 36;
    const items: { t: Tag; ax: number; ay: number; w: number }[] = [];
    for (const t of this.tags) {
      const l = this.mech.labels[t.idx];
      if (!l.tabs.includes(this.sys!)) continue;
      if (text) {
        const s = l.value(v);
        if (t.val.textContent !== s) t.val.textContent = s;
        t.val.style.display = s ? '' : 'none';
        t.h = t.el.offsetHeight;
      }
      const at = typeof l.at === 'function' ? l.at() : l.at;
      this.p.copy(at);
      root.localToWorld(this.p).project(camera);
      const off = this.p.z > 1;
      t.el.style.visibility = off ? 'hidden' : '';
      t.line.style.visibility = t.dot.style.visibility = off ? 'hidden' : '';
      if (off) continue;
      const ay = ((1 - this.p.y) / 2) * H;
      t.sy = t.x === 0 || Math.abs(ay - t.sy) > 90 ? ay : t.sy + (ay - t.sy) * k * 0.08;
      items.push({ t, ax: ((this.p.x + 1) / 2) * W, ay, w: t.el.offsetWidth });
    }
    if (!items.length) return;
    // moitié gauche / moitié droite, en équilibrant
    items.sort((a, b) => a.ax - b.ax);
    const half = Math.ceil(items.length / 2);
    const cols = [items.slice(0, half), items.slice(half)];
    const minX = Math.min(...items.map((i) => i.ax));
    const maxX = Math.max(...items.map((i) => i.ax));
    cols.forEach((col, side) => {
      col.sort((a, b) => a.t.sy - b.t.sy);
      const top = PLAY.touch ? 66 : 124;
      const bottom = H - (PLAY.touch ? 72 : PLAY.lab ? 190 : 100);
      let y = top;
      const ys = col.map((i) => {
        const yy = Math.max(y, i.t.sy - i.t.h / 2);
        y = yy + i.t.h + 10;
        return yy;
      });
      const over = Math.max(0, y - 10 - bottom);
      if (over > 0) {
        // remonte la pile sans dépasser le haut
        let lim = bottom;
        for (let k = ys.length - 1; k >= 0; k--) {
          ys[k] = Math.max(top, Math.min(ys[k], lim - col[k].t.h));
          lim = ys[k] - 10;
        }
      }
      col.forEach((i, n) => {
        const x = side === 0 ? Math.max(16, Math.min(minX - 70, W * 0.3) - i.w) : Math.min(rightEdge - i.w, Math.max(maxX + 70, W * 0.52));
        const t = i.t;
        // déplacement amorti : l'étiquette ne tremble pas avec la caisse
        if (t.x === 0) {
          t.x = x;
          t.y = ys[n];
        }
        t.x += (x - t.x) * k;
        t.y += (ys[n] - t.y) * k;
        t.el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px)`;
        const lx = side === 0 ? t.x + i.w : t.x;
        t.line.setAttribute('x1', lx.toFixed(1));
        t.line.setAttribute('y1', (t.y + t.h / 2).toFixed(1));
        t.line.setAttribute('x2', i.ax.toFixed(1));
        t.line.setAttribute('y2', i.ay.toFixed(1));
        t.dot.setAttribute('cx', i.ax.toFixed(1));
        t.dot.setAttribute('cy', i.ay.toFixed(1));
      });
    });
  }
}

function btnGoto(el: HTMLButtonElement, on: () => void, canvas: HTMLCanvasElement): void {
  el.type = 'button';
  el.addEventListener('click', () => {
    on();
    canvas.focus();
  });
}
