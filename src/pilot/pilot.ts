import * as THREE from 'three';
import type { Place } from '../city/layout';
import { clamp } from '../sim/math';
import type { DriveInputs, Vehicle } from '../sim/vehicle';
import { Driver, type Other, type Sight } from './driver';
import { Helm } from './helm';
import { Lamps } from './lamps';
import { Others } from './others';
import { Radar } from './radar';
import { ABOUT, findRoute, trace, type Choice, type Leg } from './route';
import { Backup, Turnabout, type Moves } from './shuttle';
import { bow, Network, sharp, type Lane, type Signal } from './survey';
import { speedOf } from './tracks';

/** Ce que la ville montre au pilote. */
export interface Town {
  /** Dessin des rues, feux tricolores, et tout ce qui bouge en ville. */
  roads: readonly THREE.BufferGeometry[];
  signals: readonly Signal[];
  group: THREE.Object3D;
  cars: () => readonly object[];
}
export interface Cabin {
  town: () => Town;
  /** Moteur physique du jeu, et distance libre telle que la caméra la mesure : ce que le radar interroge. */
  physics: object;
  clear: (from: THREE.Vector3, dir: THREE.Vector3, max: number) => number;
  say: (text: string, ms: number) => void;
  /** Route mouillée, de 0 à 1. */
  wet: () => number;
  /** Le pilote prend la voiture, ou la rend. */
  changed: (on: boolean) => void;
}
/** Rayons du radar par image : tout autour quand il conduit ou que l'on recule. Un téléphone en envoie moins. */
export const SWEEP = { n: 18 };
/** Entre deux corrections du volant (s). */
const TICK = 1 / 60;
/** Combien de temps une rue barrée est évitée (s). */
const CLOSED = 240;

const km = (m: number): string => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);

/** Pilote automatique : on lui donne un lieu de la carte, il y conduit la voiture en suivant le code de la route, et la rend à l'arrivée. */
export class Pilot {
  active = false;
  /** Lieu choisi, et conducteur du moment. */
  goal: Place | null = null;
  driver: Driver | null = null;
  net: Network | null = null;
  lamps: Lamps | null = null;
  others: Others | null = null;
  readonly radar: Radar;
  private vehicle: Vehicle | null = null;
  private helm = new Helm();
  /** Manœuvre en cours : demi-tour, ou petit recul avant de contourner quelque chose. */
  move: Turnabout | Backup | null = null;
  /** Le trajet du moment s'arrête là où il faut faire demi-tour. */
  private turning: { lane: Lane; t: number } | null = null;
  /** Rues où l'on n'a pas pu passer, et depuis quand. */
  private readonly closed = new Map<Lane, number>();
  /** Ce qui roule ou marche autour, circulation et passants ensemble. */
  private around: Other[] = [];
  private since = 0;
  /** Temps simulé depuis le début (s). */
  clock = 0;
  /** Commandes du joueur au moment où il a laissé la main : un vrai volant n'est jamais tout à fait droit. */
  private hands = NaN;
  private lost = 0;
  private tries = 0;
  private trouble = '';
  private tookMs = 0;

  constructor(private readonly o: Cabin) {
    this.radar = new Radar({ physics: o.physics, clear: o.clear, group: () => o.town().group });
  }

  /** Relevé des rues, une fois pour toutes. @returns faux si le dessin de la ville ne se lit pas. */
  ready(): boolean {
    if (!this.net && !this.trouble) {
      const from = performance.now();
      const town = this.o.town();
      try {
        const net = new Network(town.roads, town.signals);
        if (net.lanes.length < 8 || net.links.length < 8) this.trouble = `${net.lanes.length} voies et ${net.links.length} passages relevés : trop peu`;
        else {
          this.net = net;
          // le pied du mât est au niveau de la rue, où que le plan de la ville le place en hauteur
          this.lamps = new Lamps(town.group, town.signals.map((s, n) => ({ ...s, rot: s.rot + net.twist, y: Math.abs(net.footing[n] - s.y) > 0.5 ? net.footing[n] : s.y })));
          this.others = new Others(town.cars, net, (n) => this.lamps!.color(n, this.clock));
        }
      } catch (err) {
        this.trouble = String(err);
      }
      this.tookMs = performance.now() - from;
    }
    return !!this.net;
  }

  /** @returns vrai si la voiture part. */
  go(v: Vehicle, place: Place): boolean {
    this.stop();
    if (!this.ready()) {
      this.o.say('Pilote automatique : les rues de cette ville ne se lisent pas. Le diagnostic (Échap) dit pourquoi.', 6000);
      return false;
    }
    if (this.vehicle !== v) {
      this.helm = new Helm();
      this.radar.clear();
    }
    this.vehicle = v;
    this.goal = place;
    this.tries = this.since = 0;
    this.closed.clear();
    if (!this.plan()) {
      this.goal = null;
      return false;
    }
    this.active = true;
    this.hands = NaN;
    this.lost = 0;
    const far = this.driver && !this.turning ? km(this.driver.left) : km(Math.hypot(place.x - v.ch.pos.x, place.z - v.ch.pos.z));
    this.o.say(`Pilote automatique : ${place.name || 'destination'}, ${far}. Freine ou tourne le volant pour reprendre la main.`, 5000);
    this.o.changed(true);
    return true;
  }

  /** @param why dit au joueur ; vide : en silence. */
  stop(why = ''): void {
    if (!this.active) return;
    this.active = false;
    this.driver = null;
    this.move = null;
    this.turning = null;
    this.goal = null;
    if (why) this.o.say(why, 3600);
    this.o.changed(false);
  }

  /** Endroits d'où partir, tout près : la voie où l'on est, celles que l'on peut rejoindre en avançant, et celles qu'il faut prendre dans l'autre sens. */
  private starts(net: Network, v: Vehicle, r: number): Choice[] {
    const { pos, fwd } = v.ch;
    const ground = pos.y - v.spec.cgHeight;
    const flat = Math.hypot(fwd.x, fwd.z) || 1;
    const u: [number, number] = [fwd.x / flat, fwd.z / flat];
    const p = [pos.x, ground, pos.z] as const;
    const out: Choice[] = [];
    for (const { lane, t, d } of net.around(pos.x, ground, pos.z, r, r > 20 ? 5 : 2.5)) {
      const w = lane.dir(t);
      const same = u[0] * w[0] + u[1] * w[1];
      const e = lane.point(t);
      // déjà dessus et dans le bon sens : le prochain carrefour peut se prendre tout de suite
      const on = d < 0.9 && same > 0.94;
      const side = Math.abs(u[0] * (e[2] - pos.z) - u[1] * (e[0] - pos.x));
      const run = on ? 1 : clamp(6 + 3.2 * side, 7, 34);
      const to = lane.point(Math.min(t + run, lane.len));
      const join = bow(p, u, to, lane.dir(Math.min(t + run, lane.len)));
      const bend = on ? 0 : sharp(join);
      const ahead = u[0] * (to[0] - pos.x) + u[1] * (to[2] - pos.z);
      if (same > -0.3 && ahead > 0.5 && bend < 0.21) out.push({ lane, t, run, extra: 0.9 * d + 8 * (1 - same) + 60 * Math.max(0, bend - 0.12) + (on ? 0 : 3) });
      // à contresens, ou de travers : demi-tour d'abord, s'il y a une rue pour le faire
      if (same < 0.4 && d < 12 && lane.rule.back) out.push({ lane, t, about: true, extra: (same < -0.5 || d < 3 ? ABOUT : ABOUT + 20) - (same < -0.3 && d < 3 ? 25 : 0) + 2 * d });
    }
    return out;
  }

  private plan(): boolean {
    const { net, vehicle: v, goal } = this;
    if (!net || !v || !goal) return false;
    const { pos, fwd } = v.ch;
    const ground = pos.y - v.spec.cgHeight;
    for (const [l, at] of this.closed) if (this.clock - at > CLOSED) this.closed.delete(l);
    // de plus en plus loin, jusqu'à ce qu'une route relie les deux : tout près d'abord, c'est presque toujours la bonne
    let route: ReturnType<typeof findRoute> = null;
    let known = 0;
    const to: [number, number] = [Math.cos(goal.yaw), -Math.sin(goal.yaw)];
    for (const [near, far] of [[14, 60], [45, 150], [45, 700], [160, 700], [400, 9000]] as const) {
      const from = this.starts(net, v, near);
      known = Math.max(known, from.length);
      if (!from.length) continue;
      const goals: Choice[] = net.around(goal.x, goal.y, goal.z, far, 60).map(({ lane, t, d }) => {
        const w = lane.dir(t);
        const wrong = d < 10 && w[0] * to[0] + w[1] * to[1] < 0.2 ? 15 : 0;
        return { lane, t: clamp(t, Math.min(6, lane.len / 2), Math.max(lane.len - lane.rule.stop - 7, lane.len / 2)), extra: wrong + 2 * d + 0.4 * Math.max(0, Math.abs(lane.point(t)[1] - goal.y) - 3) };
      });
      route = goals.length ? findRoute(net, from, goals, new Set(this.closed.keys())) : null;
      if (route) break;
    }
    if (!route) {
      this.o.say(known ? `Pilote automatique : aucune route ne mène à ${goal.name || 'cet endroit'} depuis ici.` : 'Pilote automatique : trop loin d’une route. Rejoins-en une, puis choisis de nouveau.', 5000);
      return false;
    }
    this.driver = null;
    this.move = null;
    if (route.start.about) {
      this.turnTo(v, route.start.lane, route.start.t);
      return true;
    }
    // un demi-tour en chemin coupe le trajet : on va jusque-là, on tourne, et on cherche la suite depuis la nouvelle place
    const cut = route.legs.findIndex((l) => !l.link);
    const legs: Leg[] = route.legs.slice(0, cut + 1);
    this.turning = cut < route.legs.length - 1 ? { lane: route.legs[cut + 1].lane, t: route.legs[cut + 1].from } : null;
    const flat = Math.hypot(fwd.x, fwd.z) || 1;
    const way = trace(net, { p: [pos.x, ground, pos.z], u: [fwd.x / flat, fwd.z / flat], run: route.start.run }, legs, 2.4 * (1 - 0.3 * clamp(this.o.wet(), 0, 1)));
    const sight: Sight = { light: (n) => this.lamps!.color(n, this.clock), cars: [], radar: this.radar };
    this.driver = new Driver(way, v, () => Object.assign(sight, { cars: this.around }), this.helm, net);
    return true;
  }
  /** Demi-tour sur place, pour finir dans le sens de cette voie. */
  private turnTo(v: Vehicle, lane: Lane, t: number): void {
    const [p, u] = [lane.point(t), lane.dir(t)];
    // la voie visée est à droite de son axe : de son bord droit au bord d'en face
    const [, right, over] = lane.room;
    this.turning = { lane, t };
    this.driver = null;
    this.move = new Turnabout(v, this.radar, u, { x: p[0], z: p[2], ux: u[0], uz: u[1], left: over, right });
  }

  /** Qui roule ou marche autour : c'est le radar qui le dit. La liste du jeu n'ajoute que ceux qui sont trop loin pour lui, et seulement si elle est juste. */
  private watch(dt: number, v: Vehicle): void {
    const { radar } = this;
    const others = this.others!;
    others.update(dt, v.ch.pos, radar.things.filter((t) => t.moved && t.n > 5));
    radar.update(dt, v, SWEEP.n, !!this.move, others.list);
    if (radar.listed < -0.5) others.forget(), (radar.listed = 0);
    this.around = [];
    for (const t of radar.things) {
      if (!t.moved && speedOf(t) < 0.5 && t.kind !== 'voiture' && t.kind !== 'camion') continue;
      this.around.push({ x: t.x, y: t.y, z: t.z, vx: t.vx, vz: t.vz, hx: t.hx, hz: t.hz, waits: others.waits(t) });
    }
  }

  /** Commandes de cette image. @param i celles du joueur : qu'il freine ou qu'il tourne, et la voiture est à lui. */
  drive(i: DriveInputs, dt: number): DriveInputs {
    const { vehicle: v } = this;
    if (!this.active || !v || !(dt > 0) || (!this.driver && !this.move)) return i;
    this.clock += dt;
    if (Number.isNaN(this.hands)) this.hands = i.steer;
    if (i.brake > 0.15 || i.handbrake > 0.6 && v.speed > 2 || Math.abs(i.steer - this.hands) > 0.28) {
      this.stop('Pilote automatique coupé : la voiture est à toi.');
      return i;
    }
    const base: DriveInputs = { ...i, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null };
    this.watch(dt, v);
    const m = this.move;
    if (m) {
      const c: Moves = m.drive(dt);
      if (m instanceof Turnabout && m.failed) this.stop('Pilote automatique coupé : pas la place de faire demi-tour ici.');
      else if (m.done && !this.plan()) this.stop();
      return { ...base, ...c };
    }
    const d = this.driver!;
    // restée en marche arrière : un appui franc sur l'accélérateur, et la boîte repasse en avant
    if ((v.auto as { intent?: string } | undefined)?.intent === 'R') return { ...base, steer: 0, throttle: 1, brake: 0, handbrake: 0 };
    const c = d.drive(dt, !this.fine);
    if (d.arrived) {
      if (v.speed < 0.3) {
        const { goal, turning } = this;
        if (turning) this.turnTo(v, turning.lane, turning.t);
        else {
          const far = goal ? Math.hypot(goal.x - v.ch.pos.x, goal.z - v.ch.pos.z) : 0;
          this.stop(far > 25 ? `Arrivé au plus près : ${goal!.name || 'ta destination'} est à ${km(far)}.` : `Arrivé : ${goal?.name || 'ta destination'}.`);
        }
      }
      return { ...base, ...this.keys(base, c) };
    }
    // un bon moment sans ennui : les anciens ne comptent plus
    this.since += dt;
    if (this.since > 40) this.tries = 0;
    if (d.detour.back > 0) {
      this.move = new Backup(v, this.radar, d.detour.back);
      return { ...base, ...this.keys(base, c) };
    }
    // rue barrée : on en essaie une autre, demi-tour compris
    if (d.detour.barred > 12) {
      const here = this.net!.around(v.ch.pos.x, v.ch.pos.y - v.spec.cgHeight, v.ch.pos.z, 4).sort((a, b) => a.d - b.d)[0] as { lane: Lane } | undefined;
      if (here && !this.closed.has(here.lane)) {
        this.closed.set(here.lane, this.clock);
        this.o.say('Pilote automatique : la rue est barrée, je cherche un autre chemin.', 4000);
        if (!this.plan()) this.stop();
        return { ...base, steer: c.steer, throttle: 0, brake: 0.3, handbrake: 1 };
      }
    }
    // sorti du trajet (choc, glissade) : on en cherche un autre depuis ici
    const away = Math.abs(d.miss) > 4;
    this.lost = away ? this.lost + dt : 0;
    const jam = d.stuck > (d.detour.held > 4 ? 60 : 30) || d.idle > 150;
    if (this.lost > 0.6 || jam) {
      this.lost = 0;
      this.since = 0;
      if (jam) this.stop(`Pilote automatique coupé : ${d.stuck > 26 && d.why ? d.why.toLowerCase() : 'la voiture n’avance plus'}.`);
      else if (++this.tries > 4) this.stop('Pilote automatique coupé : il a perdu la route.');
      else if (!this.plan()) this.stop();
      return { ...base, steer: 0, throttle: 0, brake: 0.3 };
    }
    return { ...base, ...this.keys(base, c) };
  }
  /** La boucle physique appelle `hold` : le volant et les pédales ne dépendent plus de la cadence des images. */
  private fine = false;
  private gap = 0;
  /**
   * À chaque pas de la physique : le pilote corrige son volant et ses pédales soixante fois par seconde, que l'image soit en retard ou non.
   * @param i commandes de l'image, rendues par `drive`.
   */
  hold(h: number, i: DriveInputs): DriveInputs {
    const { driver: d } = this;
    this.fine = true;
    if (!this.active || !d || this.move || (this.vehicle!.auto as { intent?: string } | undefined)?.intent === 'R') {
      this.gap = 0;
      return i;
    }
    this.gap += h;
    if (this.gap > TICK - 1e-6) {
      d.act(this.gap);
      this.gap = 0;
    }
    const { steer, throttle, brake, handbrake } = d.hands;
    return { ...i, steer, throttle, brake, handbrake };
  }
  private keys(base: DriveInputs, c: ReturnType<Driver['drive']>): Partial<DriveInputs> {
    const turn = base as DriveInputs & { turnLeft?: boolean; turnRight?: boolean };
    return { throttle: c.throttle, brake: c.brake, handbrake: c.handbrake, steer: c.steer, turnLeft: c.left || !!turn.turnLeft, turnRight: c.right || !!turn.turnRight } as Partial<DriveInputs>;
  }

  /** Ce qu'il fait, en une ligne. */
  get line(): string {
    const { driver: d, goal, move } = this;
    if (!goal || !this.active) return '';
    if (move) return `${move.why} · ${goal.name || 'Destination'}`;
    if (!d) return '';
    const n = d.next;
    const turn = n && n.in < 300 ? `${n.turn > 0 ? 'à droite' : 'à gauche'}${n.in < 12 ? '' : ` dans ${km(n.in)}`}` : '';
    const aside = Math.abs(d.detour.goal) > 0.3 ? 'Je passe à côté d’un obstacle' : '';
    return [d.why && this.vehicle!.speed < 4 ? d.why : aside || turn, this.turning ? `Demi-tour dans ${km(d.left)}` : `${goal.name || 'Destination'} : ${km(d.left)}`].filter(Boolean).join(' · ');
  }
  /** Pour le diagnostic. */
  get report(): string {
    if (this.trouble) return `rues illisibles (${this.trouble})`;
    const { net, lamps, others } = this;
    if (!net) return 'pas encore servi';
    const lit = net.lanes.filter((l) => l.light >= 0).length;
    return `${net.lanes.length} voies, ${net.links.length} passages en ${Math.round(this.tookMs)} ms ; ${net.signals.length} feux, dont ${lamps!.known.size} déjà lus, pour ${lit} voies ; circulation : ${others!.found ? `lue (${others!.found})` : 'pas encore lue'} ; radar : ${this.radar.source || 'pas encore servi'}, ${this.radar.things.length} objets dont ${this.radar.things.filter((t) => t.moved).length} en circulation${this.radar.listed > 0.3 ? ', d’accord avec la liste du jeu' : ''} ; volant : retard ${Math.round(1000 * this.helm.lag)} ms, portée ${Math.round((180 / Math.PI) * this.helm.reach)}°${this.helm.calm > 1.1 ? `, adouci ${this.helm.calm.toFixed(1)} fois` : ''}`;
  }
}
