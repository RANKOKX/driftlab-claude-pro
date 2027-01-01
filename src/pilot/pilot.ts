import * as THREE from 'three';
import type { Place } from '../city/layout';
import { clamp } from '../sim/math';
import type { DriveInputs, Vehicle } from '../sim/vehicle';
import { Driver, type Sight } from './driver';
import { Lamps } from './lamps';
import { Others } from './others';
import { findRoute, trace, type Spot } from './route';
import { Network, type Signal } from './survey';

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
  clear: (from: THREE.Vector3, dir: THREE.Vector3, max: number) => number;
  say: (text: string, ms: number) => void;
  /** Route mouillée, de 0 à 1. */
  wet: () => number;
  /** Le pilote prend la voiture, ou la rend. */
  changed: (on: boolean) => void;
}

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
  private vehicle: Vehicle | null = null;
  /** Temps simulé depuis le début (s). */
  clock = 0;
  /** Commandes du joueur au moment où il a laissé la main : un vrai volant n'est jamais tout à fait droit. */
  private hands = NaN;
  private lost = 0;
  private tries = 0;
  private trouble = '';
  private tookMs = 0;

  constructor(private readonly o: Cabin) {}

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
    this.vehicle = v;
    this.goal = place;
    this.tries = 0;
    if (!this.plan()) {
      this.goal = null;
      return false;
    }
    this.active = true;
    this.hands = NaN;
    this.lost = 0;
    const d = this.driver!;
    this.o.say(`Pilote automatique : ${place.name || 'destination'}, ${km(d.left)}. Freine ou tourne le volant pour reprendre la main.`, 5000);
    this.o.changed(true);
    return true;
  }

  /** @param why dit au joueur ; vide : en silence. */
  stop(why = ''): void {
    if (!this.active) return;
    this.active = false;
    this.driver = null;
    this.goal = null;
    if (why) this.o.say(why, 3600);
    this.o.changed(false);
  }

  private plan(): boolean {
    const { net, vehicle: v, goal } = this;
    if (!net || !v || !goal) return false;
    const { pos, fwd } = v.ch;
    const ground = pos.y - v.spec.cgHeight;
    const flat = Math.hypot(fwd.x, fwd.z) || 1;
    const u: [number, number] = [fwd.x / flat, fwd.z / flat];
    // la voie où l'on est, ou la plus proche qui va à peu près du même côté
    let start: { spot: Spot; cost: number } | null = null;
    for (const r of [8, 24, 60]) {
      for (const { lane, t, d } of net.around(pos.x, ground, pos.z, r, r > 20 ? 4 : 2.5)) {
        const w = lane.dir(t);
        const same = u[0] * w[0] + u[1] * w[1];
        const room = lane.len - t;
        if (!lane.exits.length && room < 25) continue;
        const cost = d + 9 * (1 - same) + (room < 8 ? 8 : 0);
        if (same > 0.3 && (!start || cost < start.cost)) start = { spot: { lane, t: Math.min(t + 2, lane.len) }, cost };
      }
      if (start) break;
    }
    if (!start) {
      this.o.say(net.around(pos.x, ground, pos.z, 60, 5).length ? 'Pilote automatique : la voiture est à contresens. Fais demi-tour, puis choisis de nouveau.' : 'Pilote automatique : trop loin d’une route. Rejoins-en une, puis choisis de nouveau.', 5000);
      return false;
    }
    // voies où l'on peut s'arrêter près de ce lieu ; la plus proche, sauf si elle oblige à un long détour
    const goals: (Spot & { extra: number })[] = [];
    const to: [number, number] = [Math.cos(goal.yaw), -Math.sin(goal.yaw)];
    for (const r of [7, 40, 150, 600]) {
      for (const { lane, t, d } of net.around(goal.x, goal.y, goal.z, r, r > 10 ? 60 : 4)) {
        const w = lane.dir(t);
        const wrong = r < 10 && w[0] * to[0] + w[1] * to[1] < 0.2 ? 25 : 0;
        goals.push({ lane, t: clamp(t, Math.min(6, lane.len / 2), Math.max(lane.len - lane.rule.stop - 7, lane.len / 2)), extra: wrong + 1.2 * d });
      }
      if (goals.length) break;
    }
    const route = goals.length ? findRoute(net, start.spot, goals) : null;
    if (!route) {
      this.o.say(`Pilote automatique : aucune route ne mène à ${goal.name || 'cet endroit'} depuis ici.`, 5000);
      return false;
    }
    const way = trace(net, { p: [pos.x, ground, pos.z], u }, route.legs, 2.4 * (1 - 0.3 * clamp(this.o.wet(), 0, 1)));
    const sight: Sight = { light: (n) => this.lamps!.color(n, this.clock), cars: [], clear: this.o.clear };
    this.driver = new Driver(way, v, () => Object.assign(sight, { cars: this.others!.list }));
    return true;
  }

  /** Commandes de cette image. @param i celles du joueur : qu'il freine ou qu'il tourne, et la voiture est à lui. */
  drive(i: DriveInputs, dt: number): DriveInputs {
    const { driver: d, vehicle: v } = this;
    if (!this.active || !d || !v || !(dt > 0)) return i;
    this.clock += dt;
    if (Number.isNaN(this.hands)) this.hands = i.steer;
    if (i.brake > 0.15 || i.handbrake > 0.6 && v.speed > 2 || Math.abs(i.steer - this.hands) > 0.28) {
      this.stop('Pilote automatique coupé : la voiture est à toi.');
      return i;
    }
    const base: DriveInputs = { ...i, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null };
    // restée en marche arrière : un appui franc sur l'accélérateur, et la boîte repasse en avant
    if ((v.auto as { intent?: string } | undefined)?.intent === 'R') return { ...base, steer: 0, throttle: 0.8, brake: 0, handbrake: 0 };
    this.others!.update(dt, v.ch.pos);
    const c = d.drive(dt);
    if (d.arrived) {
      if (v.speed < 0.3) {
        const { goal } = this;
        const far = goal ? Math.hypot(goal.x - v.ch.pos.x, goal.z - v.ch.pos.z) : 0;
        this.stop(far > 25 ? `Arrivé au plus près : ${goal!.name || 'ta destination'} est à ${km(far)}.` : `Arrivé : ${goal?.name || 'ta destination'}.`);
      }
      return { ...base, ...this.keys(base, c) };
    }
    // sorti du trajet (choc, glissade) : on en cherche un autre depuis ici
    const away = Math.abs(d.off) > 4.5;
    this.lost = away ? this.lost + dt : 0;
    const jam = d.stuck > 20 || d.idle > 150;
    if (this.lost > 0.6 || jam) {
      this.lost = 0;
      if (jam) this.stop(`Pilote automatique coupé : ${d.stuck > 20 && d.why ? d.why.toLowerCase() : 'la voiture n’avance plus'}.`);
      else if (++this.tries > 4) this.stop('Pilote automatique coupé : il a perdu la route.');
      else if (!this.plan()) this.stop();
      return { ...base, steer: 0, throttle: 0, brake: 0.3 };
    }
    return { ...base, ...this.keys(base, c) };
  }
  private keys(base: DriveInputs, c: ReturnType<Driver['drive']>): Partial<DriveInputs> {
    const turn = base as DriveInputs & { turnLeft?: boolean; turnRight?: boolean };
    return { throttle: c.throttle, brake: c.brake, handbrake: c.handbrake, steer: c.steer, turnLeft: c.left || !!turn.turnLeft, turnRight: c.right || !!turn.turnRight } as Partial<DriveInputs>;
  }

  /** Ce qu'il fait, en une ligne. */
  get line(): string {
    const { driver: d, goal } = this;
    if (!d || !goal) return '';
    const n = d.next;
    const turn = n && n.in < 300 ? `${n.turn > 0 ? 'à droite' : 'à gauche'}${n.in < 12 ? '' : ` dans ${km(n.in)}`}` : '';
    return [d.why && this.vehicle!.speed < 4 ? d.why : turn, `${goal.name || 'Destination'} : ${km(d.left)}`].filter(Boolean).join(' · ');
  }
  /** Pour le diagnostic. */
  get report(): string {
    if (this.trouble) return `rues illisibles (${this.trouble})`;
    const { net, lamps, others } = this;
    if (!net) return 'pas encore servi';
    const lit = net.lanes.filter((l) => l.light >= 0).length;
    return `${net.lanes.length} voies, ${net.links.length} passages en ${Math.round(this.tookMs)} ms ; ${net.signals.length} feux, dont ${lamps!.known.size} déjà lus, pour ${lit} voies ; circulation : ${others!.found ? `lue (${others!.found})` : 'pas encore lue'}`;
  }
}
