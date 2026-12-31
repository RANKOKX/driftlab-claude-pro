import { ROUTES, along, nearestOn } from '../city/country';
import { CityMap, stationPin } from '../city/map';
import { STATIONS } from '../city/stationSites';
import type { Place } from '../city/layout';
import { LANE, PAINT, ROADS, roadRect } from '../city/roads';
import { lift } from '../city/relief';
import { bend, bendYaw, unbend } from '../city/warp';
import type { Vehicle } from '../sim/vehicle';

/** Une ligne pour donner envie d'y aller. */
const WHY: Record<string, string> = {
  boulevard: 'palmiers, enseignes, deux chaussées de trois voies',
  centre: 'tours, feux tricolores, circulation',
  plage: 'promenade, sable et grande roue au bout de la jetée',
  riviere: 'six cents mètres de béton pour glisser',
  autoroute: 'trois voies par sens, sept mètres au-dessus du sol',
  collines: 'lacets jusqu’à 124 m d’altitude',
  observatoire: 'toute la ville d’un coup d’œil',
  parking: 'grande rampe en hélice, quatre niveaux, vue du toit',
  port: 'conteneurs, grues et longs quais',
  essais: 'crash-tests, rampes, poteaux et cônes',
  col: 'épingles et falaises, 2 km de montagne',
  lac: 'tour du lac entre chalets et sapins',
  corniche: 'virages au-dessus de l’océan, jusqu’au phare',
  village: 'église, ruelles et trottoirs, puis la descente',
  rapide: 'deux fois deux voies, grandes courbes rapides',
  circuit: '3,2 km, vibreurs, tribunes et murs de pneus',
  vol: '870 m de ligne droite pour la vitesse maximale',
  piste: 'chemin de terre en montagne, façon rallye',
  moulins: 'champs, fermes et éoliennes',
  garage: 'choisir, créer et régler ses voitures',
};

/** Plan de la ville : on clique un lieu, ou n'importe quelle rue, et la voiture y est. Affiche aussi la mini-carte de conduite. */
export class MapPanel {
  open = false;
  private readonly el = document.createElement('div');
  private readonly view = document.createElement('canvas');
  readonly mini = document.createElement('canvas');
  private acc = 1;

  constructor(readonly map: CityMap, private readonly go: (p: Place) => void, private readonly canvas: HTMLCanvasElement) {
    this.el.id = 'map';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Carte de la ville');
    const side = document.createElement('div');
    side.className = 'side';
    const head = document.createElement('header');
    head.append(Object.assign(document.createElement('h2'), { textContent: 'Où veux-tu rouler ?' }));
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Fermer';
    close.append(Object.assign(document.createElement('kbd'), { textContent: 'Échap' }));
    close.addEventListener('click', () => this.toggle(false));
    head.append(close);
    side.append(head);
    // le plein d'abord : trois raccourcis, avec la même pastille que sur la carte
    const fill = document.createElement('div');
    fill.className = 'pleins';
    for (const s of STATIONS) {
      const p = map.plan.places.find((q) => q.id === s.id)!;
      const pin = document.createElement('canvas');
      pin.width = pin.height = 60;
      stationPin(pin.getContext('2d')!, 30, 30, 29, s.kind === 'essence');
      const b = document.createElement('button');
      b.type = 'button';
      b.title = p.name;
      b.append(pin, Object.assign(document.createElement('b'), { textContent: s.kind === 'essence' ? 'Essence' : 'Électrique' }), Object.assign(document.createElement('span'), { textContent: s.short }));
      b.addEventListener('click', () => this.pick(p));
      fill.append(b);
    }
    side.append(fill);
    const list = document.createElement('div');
    list.className = 'places';
    for (const p of map.plan.places) {
      if (STATIONS.some((s) => s.id === p.id)) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.append(Object.assign(document.createElement('b'), { textContent: p.name }), Object.assign(document.createElement('span'), { textContent: WHY[p.id] ?? '' }));
      b.addEventListener('click', () => this.pick(p));
      list.append(b);
    }
    side.append(list, Object.assign(document.createElement('p'), { textContent: 'Ou clique n’importe quelle route de la carte. Molette pour zoomer, glisser pour se déplacer. R ramène ensuite la voiture au dernier endroit choisi.' }));
    this.el.append(side, this.view);
    this.gestures();
    this.mini.id = 'minimap';
    this.mini.width = this.mini.height = 360;
    this.mini.title = 'Ouvrir la carte';
    this.mini.addEventListener('click', () => this.toggle(true));
    document.body.append(this.mini, this.el);
  }

  /** Centre de la vue (pixels du plan) et grossissement (1 : tout le pays tient dans le cadre). */
  private cx = 0;
  private cy = 0;
  private zoom = 1;
  /** Pixels du plan → pixels de la vue. */
  private get k(): number {
    const b = this.map.base;
    return Math.min(this.view.width / b.width, this.view.height / b.height) * this.zoom;
  }
  private keepIn(): void {
    const b = this.map.base;
    const [w, h] = [this.view.width / this.k / 2, this.view.height / this.k / 2];
    this.cx = w * 2 >= b.width ? b.width / 2 : Math.min(b.width - w, Math.max(w, this.cx));
    this.cy = h * 2 >= b.height ? b.height / 2 : Math.min(b.height - h, Math.max(h, this.cy));
  }
  /** Clic : aller là ; glisser : se déplacer ; molette ou pincement : zoomer autour du doigt. */
  private gestures(): void {
    const v = this.view;
    const on = new Map<number, { x: number; y: number }>();
    let moved = 0;
    const at = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
      const r = v.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * v.width, y: ((e.clientY - r.top) / r.height) * v.height };
    };
    const grow = (p: { x: number; y: number }, f: number): void => {
      const [bx, by] = [this.cx + (p.x - v.width / 2) / this.k, this.cy + (p.y - v.height / 2) / this.k];
      this.zoom = Math.min(9, Math.max(1, this.zoom * f));
      this.cx = bx - (p.x - v.width / 2) / this.k;
      this.cy = by - (p.y - v.height / 2) / this.k;
      this.keepIn();
      this.acc = 1;
    };
    v.style.touchAction = 'none';
    v.addEventListener('wheel', (e) => (e.preventDefault(), grow(at(e), Math.exp(-e.deltaY * 0.0014))), { passive: false });
    v.addEventListener('pointerdown', (e) => {
      if (!on.size) moved = 0;
      on.set(e.pointerId, at(e));
      v.setPointerCapture(e.pointerId);
    });
    v.addEventListener('pointermove', (e) => {
      const was = on.get(e.pointerId);
      if (!was) return;
      const p = at(e);
      if (on.size > 1) {
        const o = [...on.entries()].find(([id]) => id !== e.pointerId)![1];
        grow({ x: (p.x + o.x) / 2, y: (p.y + o.y) / 2 }, Math.hypot(p.x - o.x, p.y - o.y) / Math.max(1, Math.hypot(was.x - o.x, was.y - o.y)));
        moved = 99;
      } else {
        moved += Math.hypot(p.x - was.x, p.y - was.y);
        this.cx -= (p.x - was.x) / this.k;
        this.cy -= (p.y - was.y) / this.k;
        this.keepIn();
        this.acc = 1;
      }
      on.set(e.pointerId, p);
    });
    const up = (e: PointerEvent): void => {
      if (!on.delete(e.pointerId) || on.size || moved > 9 || e.type !== 'pointerup') return;
      const p = at(e);
      const [x, z] = CityMap.from(this.cx + (p.x - v.width / 2) / this.k, this.cy + (p.y - v.height / 2) / this.k);
      const q = nearestRoad(x, z);
      if (q) this.pick(q);
    };
    v.addEventListener('pointerup', up);
    v.addEventListener('pointercancel', up);
  }

  private pick(p: Place): void {
    this.toggle(false);
    this.go(p);
  }

  toggle(on = !this.open): void {
    this.open = on;
    this.el.classList.toggle('on', on);
    this.acc = 1;
    this.zoom = 1;
    if (!on) this.canvas.focus();
  }

  update(dt: number, v: Vehicle, mini: boolean): void {
    this.mini.classList.toggle('on', mini);
    this.acc += dt;
    if (this.acc < (this.open ? 0.2 : 0.066) || (!this.open && !mini)) return;
    this.acc = 0;
    const p = v.ch.pos;
    const yaw = Math.atan2(-v.ch.fwd.z, v.ch.fwd.x);
    if (mini && !this.open) {
      const g = this.mini.getContext('2d')!;
      this.map.draw(g, 360, 360, p.x, p.z, yaw, 330 + Math.min(v.speed, 50) * 6);
    }
    if (!this.open) return;
    const b = this.map.base;
    const px = Math.min(window.devicePixelRatio || 1, 2);
    const [w, h] = [Math.round(Math.max(200, this.view.clientWidth) * px), Math.round(Math.max(200, this.view.clientHeight) * px)];
    if (this.view.width !== w || this.view.height !== h) (this.view.width = w), (this.view.height = h);
    this.keepIn();
    const k = this.k;
    const g = this.view.getContext('2d')!;
    g.fillStyle = '#0e1217';
    g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    const to = (q: { x: number; z: number }): [number, number] => {
      const [bx, by] = CityMap.at(q.x, q.z);
      return [(bx - this.cx) * k + w / 2, (by - this.cy) * k + h / 2];
    };
    g.drawImage(b, w / 2 - this.cx * k, h / 2 - this.cy * k, b.width * k, b.height * k);
    const dot = 5 * px;
    for (const q of this.map.plan.places) {
      if (STATIONS.some((s) => s.id === q.id)) continue;
      const [x, y] = to(q);
      g.beginPath();
      g.arc(x, y, dot, 0, 7);
      g.fillStyle = q.id === 'garage' ? '#ffb020' : '#ffffff';
      g.strokeStyle = '#14181f';
      g.lineWidth = 2 * px;
      g.fill();
      g.stroke();
    }
    for (const s of STATIONS) stationPin(g, ...to({ x: s.frame.X, z: s.frame.Z }), 12 * px, s.kind === 'essence');
    const [x, y] = to(p);
    g.save();
    g.translate(x, y);
    g.rotate(-yaw);
    const s = 11 * px;
    g.beginPath();
    g.moveTo(s * 1.4, 0);
    g.lineTo(-s, s);
    g.lineTo(-s * 0.5, 0);
    g.lineTo(-s, -s);
    g.closePath();
    g.fillStyle = '#ffb020';
    g.lineWidth = 3;
    g.strokeStyle = '#14181f';
    g.stroke();
    g.fill();
    g.restore();
  }
}

/** Route la plus proche d'un point de la carte (à moins de 110 m), dans la bonne voie. `X`, `Z` : dans le monde. */
function nearestRoad(X: number, Z: number): Place | null {
  const [x, z] = unbend(X, Z);
  let best = 110;
  let out: Place | null = null;
  for (const r of ROADS) {
    const q = roadRect(r);
    const px = Math.min(Math.max(x, q.x0 + 6), q.x1 - 6);
    const pz = Math.min(Math.max(z, q.z0 + 6), q.z1 - 6);
    const d = Math.hypot(px - x, pz - z);
    if (d >= best) continue;
    best = d;
    const lane = r.paint === PAINT.sens ? 0.45 : r.w === LANE ? 1.75 : 2.2; // sens unique : voie du milieu ; sinon voie de droite
    const dir = r.axis === 'x' ? Math.sign(r.b - r.a) : 1;
    out = r.axis === 'x' ? { id: 'rue', name: r.name, x: px, z: r.at + dir * lane, y: 0, yaw: dir > 0 ? 0 : Math.PI } : { id: 'rue', name: r.name, x: r.at + lane, z: pz, y: 0, yaw: Math.PI / 2 };
  }
  for (const r of ROUTES) {
    const p = along(r, Math.min(r.length - 14, Math.max(14, nearestOn(r, x, z))));
    const d = Math.hypot(p.x - x, p.z - z);
    if (d >= best) continue;
    best = d;
    const lane = r.kind === 'rapide' ? 5.8 : r.kind === 'route' ? r.half / 2 : 0;
    out = { id: 'route', name: r.name, x: p.x + p.rx * lane, z: p.z + p.rz * lane, y: p.y + lane * p.bank, yaw: Math.atan2(p.rx, p.rz) };
  }
  if (!out) return null;
  if (out.id === 'rue') out.y = lift(out.x, out.z);
  const yaw = bendYaw(out.x, out.z, out.yaw);
  [out.x, out.z] = bend(out.x, out.z);
  return { ...out, yaw };
}
