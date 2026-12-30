import { CityMap } from '../city/map';
import type { Place } from '../city/layout';
import { ROADS, roadRect } from '../city/roads';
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
  parking: 'rampes serrées sur trois niveaux',
  port: 'conteneurs, grues et longs quais',
  essais: 'crash-tests, rampes, poteaux et cônes',
  garage: 'choisir, créer et régler ses voitures',
};

/** Plan de la ville : on clique un lieu, ou n'importe quelle rue, et la voiture y est. Affiche aussi la mini-carte de conduite. */
export class MapPanel {
  open = false;
  private readonly el = document.createElement('div');
  private readonly view = document.createElement('canvas');
  readonly mini = document.createElement('canvas');
  private acc = 1;
  private scale = 1;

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
    const list = document.createElement('div');
    list.className = 'places';
    for (const p of map.plan.places) {
      const b = document.createElement('button');
      b.type = 'button';
      b.append(Object.assign(document.createElement('b'), { textContent: p.name }), Object.assign(document.createElement('span'), { textContent: WHY[p.id] ?? '' }));
      b.addEventListener('click', () => this.pick(p));
      list.append(b);
    }
    side.append(list, Object.assign(document.createElement('p'), { textContent: 'Ou clique sur une rue de la carte. R ramène ensuite la voiture au dernier endroit choisi.' }));
    this.el.append(side, this.view);
    this.view.addEventListener('click', (e) => {
      const r = this.view.getBoundingClientRect();
      const [x, z] = CityMap.from(((e.clientX - r.left) / r.width) * map.base.width, ((e.clientY - r.top) / r.height) * map.base.height);
      const p = nearestRoad(x, z);
      if (p) this.pick(p);
    });
    this.mini.id = 'minimap';
    this.mini.width = this.mini.height = 360;
    this.mini.title = 'Ouvrir la carte';
    this.mini.addEventListener('click', () => this.toggle(true));
    document.body.append(this.mini, this.el);
  }

  private pick(p: Place): void {
    this.toggle(false);
    this.go(p);
  }

  toggle(on = !this.open): void {
    this.open = on;
    this.el.classList.toggle('on', on);
    this.acc = 1;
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
    const w = Math.round(Math.max(300, this.view.clientWidth) * Math.min(window.devicePixelRatio || 1, 2));
    const h = Math.round((w * b.height) / b.width);
    if (this.view.width !== w) {
      this.view.width = w;
      this.view.height = h;
    }
    this.scale = w / b.width;
    const g = this.view.getContext('2d')!;
    g.drawImage(b, 0, 0, w, h);
    for (const q of this.map.plan.places) {
      const [x, y] = CityMap.at(q.x, q.z);
      g.beginPath();
      g.arc(x * this.scale, y * this.scale, 5.5 * (w / 900), 0, 7);
      g.fillStyle = '#ffffff';
      g.strokeStyle = '#14181f';
      g.lineWidth = 2;
      g.fill();
      g.stroke();
    }
    const [x, y] = CityMap.at(p.x, p.z);
    g.save();
    g.translate(x * this.scale, y * this.scale);
    g.rotate(-yaw);
    const s = 11 * (w / 900);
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

/** Rue la plus proche d'un point de la carte (à moins de 90 m), dans la bonne voie. */
function nearestRoad(x: number, z: number): Place | null {
  let best = 90;
  let out: Place | null = null;
  for (const r of ROADS) {
    const q = roadRect(r);
    const px = Math.min(Math.max(x, q.x0 + 6), q.x1 - 6);
    const pz = Math.min(Math.max(z, q.z0 + 6), q.z1 - 6);
    const d = Math.hypot(px - x, pz - z);
    if (d >= best) continue;
    best = d;
    const lane = r.paint === 3 ? 0.45 : 2.2; // sens unique : voie du milieu ; sinon voie de droite
    const dir = Math.sign(r.b - r.a);
    out = r.axis === 'x' ? { id: 'rue', name: r.name, x: px, z: r.at + dir * lane, y: 0, yaw: dir > 0 ? 0 : Math.PI } : { id: 'rue', name: r.name, x: r.at + lane, z: pz, y: 0, yaw: Math.PI / 2 };
  }
  return out;
}
