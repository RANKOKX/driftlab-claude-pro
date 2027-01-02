import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { DriveInputs, Vehicle } from '../sim/vehicle';
import { overlap, plotOf } from '../net/double';
import type { Radar } from './radar';
import { speedOf, type Thing } from './tracks';

/** Commandes d'une manœuvre, comme celles d'un joueur. */
export type Moves = Pick<DriveInputs, 'throttle' | 'brake' | 'handbrake' | 'steer'>;
const intent = (v: Vehicle): string => (v.auto as { intent?: string } | undefined)?.intent ?? 'D';

/** Avance ou recule au pas, avec les pédales : en boîte automatique, le frein tenu à l'arrêt passe la marche arrière, et l'accélérateur en ressort. */
export class Shuttle {
  private gas = 0;
  constructor(private readonly v: Vehicle) {}

  /** Arrêtée, tenue au frein à main. Le pied reste léger : appuyer à fond ferait changer de sens. */
  hold(steer = 0): Moves {
    this.gas = 0;
    return intent(this.v) === 'R' ? { throttle: 0.3, brake: 0, handbrake: 1, steer } : { throttle: 0, brake: 0.3, handbrake: 1, steer };
  }
  /** @param way 1 : en avant ; −1 : en arrière. @param pace allure voulue (m/s). */
  move(dt: number, way: 1 | -1, pace: number, steer: number): Moves {
    const { v } = this;
    const reverse = intent(v) === 'R';
    const speed = v.speed * way;
    if (reverse !== way < 0) {
      this.gas = 0.12;
      // elle roule encore dans l'autre sens : d'abord l'arrêter
      if (Math.abs(v.speed) > 0.5) return reverse ? { throttle: 0.4, brake: 0, handbrake: 0.3, steer } : { throttle: 0, brake: 0.4, handbrake: 0.3, steer };
      return reverse ? { throttle: 1, brake: 0, handbrake: 0, steer } : { throttle: 0, brake: 1, handbrake: 0, steer };
    }
    const gap = pace - speed;
    this.gas = clamp(this.gas + clamp(gap, -1.5, 1) * 0.22 * dt, 0, 0.7);
    const push = gap > -0.35 ? clamp(this.gas + 0.16 * gap, 0, 0.8) : 0;
    const slow = gap < -0.35 ? clamp(-0.25 * gap, 0.05, 0.45) : 0;
    return way < 0 ? { throttle: slow, brake: push, handbrake: 0, steer } : { throttle: push, brake: slow, handbrake: 0, steer };
  }
}

/**
 * Dans combien de temps quelqu'un passerait-il là où la manœuvre mène la voiture ? @param spin de combien elle tourne par mètre (rad, positif vers la
 * droite). @param metres ce qu'elle va parcourir ; 0 : elle reste là. @returns secondes ; infini si personne.
 */
function risk(v: Vehicle, things: readonly Thing[], way: 1 | -1, spin: number, metres: number, pace: number): number {
  const near = things.filter((t) => speedOf(t) > 0.6 && Math.hypot(t.x - v.ch.pos.x, t.z - v.ch.pos.z) < 14 + 6 * speedOf(t));
  if (!near.length) return Infinity;
  const me = plotOf(v, v.ch.pos, new THREE.Quaternion().setFromUnitVectors(FRONT, v.ch.fwd), 0.35);
  // milieu de la voiture, que l'on fait avancer le long de sa courbe
  let [x, z, a, done] = [me.x, me.z, Math.atan2(me.fz, me.fx), 0];
  const step = 0.25;
  for (let t = step; t <= 6; t += step) {
    const d = Math.min(pace * step, metres - done);
    if (d > 0) {
      done += d;
      a += spin * d;
      x += Math.cos(a) * way * d;
      z += Math.sin(a) * way * d;
    }
    const mine = { ...me, x, z, fx: Math.cos(a), fz: Math.sin(a) };
    for (const o of near) {
      const turn = o.turn * Math.min(t, 1.5);
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      const mid = [Math.cos(turn / 2), Math.sin(turn / 2)];
      if (overlap(mine, { x: o.x + (o.vx * mid[0] - o.vz * mid[1]) * t, z: o.z + (o.vx * mid[1] + o.vz * mid[0]) * t, fx: o.hx * c - o.hz * s, fz: o.hx * s + o.hz * c, long: o.l + 0.3, wide: o.w + 0.15 })) return t;
    }
  }
  return Infinity;
}
const FRONT = new THREE.Vector3(1, 0, 0);

/** La rue où l'on manœuvre : un point de son axe de marche, sa direction, et ce qu'il y a de chaque côté de ce point (m). */
export interface Street {
  x: number;
  z: number;
  ux: number;
  uz: number;
  left: number;
  right: number;
}

/**
 * Demi-tour en plusieurs fois, comme dans une rue étroite : on braque à fond et on avance jusqu'au trottoir d'en face, on recule en braquant de l'autre
 * côté, et ainsi de suite. Le radar arrête chaque manœuvre avant de toucher quoi que ce soit.
 */
export class Turnabout {
  done = false;
  /** Il n'y arrive pas : trop étroit, ou quelque chose bloque. */
  failed = false;
  why = 'Je fais demi-tour';
  private way: 1 | -1 = 1;
  private readonly side: number;
  private readonly shuttle: Shuttle;
  private still = 0;
  private phase = 0;
  private time = 0;
  private wait = 0;
  private gone = 0;
  private best = Infinity;

  /** @param to direction dans laquelle la voiture doit finir. @param street la rue, dans le sens où va la voie de départ. */
  constructor(private readonly v: Vehicle, private readonly radar: Radar, private readonly to: readonly [number, number], private readonly street: Street) {
    this.shuttle = new Shuttle(v);
    // on tourne du côté où il reste le plus de place
    const { fwd, pos } = v.ch;
    const off = street.ux * (pos.z - street.z) - street.uz * (pos.x - street.x);
    const [toLeft, toRight] = [off + street.left, street.right - off];
    const same = fwd.x * street.ux + fwd.z * street.uz > 0;
    const left = same ? toLeft : toRight;
    const right = same ? toRight : toLeft;
    const need = this.angle();
    // presque dans le bon sens : on finit de tourner du côté le plus court
    this.side = Math.abs(need) < 2.2 ? Math.sign(need) || 1 : left >= right ? -1 : 1;
  }
  /** Ce qu'il reste à tourner (rad), positif vers la droite. */
  private angle(): number {
    const { fwd } = this.v.ch;
    const [x, z] = this.to;
    return Math.atan2(fwd.x * z - fwd.z * x, fwd.x * x + fwd.z * z);
  }

  drive(dt: number): Moves {
    const { v, radar, shuttle, street } = this;
    const { pos, fwd } = v.ch;
    this.time += dt;
    const left = Math.abs(this.angle());
    if (left < 0.5) {
      // face à la bonne direction : on s'arrête, et le trajet reprend d'ici
      if (Math.abs(v.speed) < 0.3) this.done = true;
      return Math.abs(v.speed) < 0.3 ? shuttle.hold() : this.stop();
    }
    if (this.phase > 9 || this.time > 90) this.failed = true;
    // quelqu'un arrive là où je vais : je le laisse passer, sauf si rester sur place est pire
    const spin = this.side / 6;
    const [go, stay] = [risk(v, radar.things, this.way, spin, this.phase ? 5 : 7, 1.3), risk(v, radar.things, this.way, 0, 0, 0)];
    if (go < (this.gone > 0.5 ? 2 : this.phase ? 4 : 6) && stay > go + 0.6 && (this.wait += dt) < 40) {
      this.why = this.phase ? 'Demi-tour : je laisse passer' : 'Je laisse passer avant de faire demi-tour';
      return Math.abs(v.speed) > 0.25 ? this.stop() : shuttle.hold(-this.side * this.way);
    }
    this.why = 'Je fais demi-tour';
    const steer = -this.side * this.way; // dans le jeu, le volant est positif vers la gauche
    // les roues tournent d'abord, la voiture bouge ensuite
    if (this.still < 0.55) {
      this.still += dt;
      return Math.abs(v.speed) > 0.3 ? { ...this.stop(), steer } : shuttle.hold(steer);
    }
    const { front, rear, side } = v.plan.reach;
    const flat = Math.hypot(fwd.x, fwd.z) || 1;
    const [fx, fz] = [fwd.x / flat, fwd.z / flat];
    // du bout de la voiture au bord de la rue, là où il ira le premier
    let edge = Infinity;
    for (const s of [-1, 1]) {
      const long = this.way > 0 ? front : -rear;
      const [x, z] = [pos.x + fx * long - fz * s * side, pos.z + fz * long + fx * s * side];
      const off = street.ux * (z - street.z) - street.uz * (x - street.x);
      const goes = (street.ux * fz - street.uz * fx) * this.way;
      if (Math.abs(goes) > 0.12) edge = Math.min(edge, (goes > 0 ? street.right - off : off + street.left) / Math.abs(goes));
    }
    const bend = (this.side * this.way) / 6;
    const room = Math.min(edge - 0.15, radar.free(v, this.way < 0, this.way < 0 ? -bend : bend, 0.25) - 0.55);
    this.gone += Math.abs(v.speed) * dt;
    const spent = this.gone > 0.5 && (room < 0.12 + 0.2 * v.speed * v.speed || this.gone > 8);
    if (spent || (room < 0.1 && this.still > 2)) {
      if (Math.abs(v.speed) > 0.25) return { ...this.stop(), steer };
      this.phase++;
      this.way = this.way > 0 ? -1 : 1;
      this.still = this.gone = 0;
      this.best = Infinity;
      return shuttle.hold(steer);
    }
    this.still += dt;
    // rien ne bouge malgré les gaz : une bordure, peut-être ; on repart dans l'autre sens
    if (Math.abs(v.speed) < 0.08) this.best = Math.min(this.best, this.time);
    else this.best = Infinity;
    if (this.time - this.best > 6) this.gone = 99;
    return shuttle.move(dt, this.way, clamp(0.5 + 0.9 * room, 0.5, 1.7), steer);
  }
  private stop(): Moves {
    const back = intent(this.v) === 'R';
    return back ? { throttle: 0.45, brake: 0, handbrake: 0.35, steer: 0 } : { throttle: 0, brake: 0.45, handbrake: 0.35, steer: 0 };
  }
}

/** Petit recul en ligne droite, pour se donner la place de contourner ce qui est juste devant. */
export class Backup {
  done = false;
  readonly why = 'Je recule un peu pour passer à côté';
  private gone = 0;
  private time = 0;
  private readonly shuttle: Shuttle;
  private readonly from: THREE.Vector3;
  constructor(private readonly v: Vehicle, private readonly radar: Radar, private readonly metres: number) {
    this.shuttle = new Shuttle(v);
    this.from = v.ch.pos.clone();
  }
  drive(dt: number): Moves {
    const { v } = this;
    const { pos, fwd } = v.ch;
    this.time += dt;
    this.gone = Math.hypot(pos.x - this.from.x, pos.z - this.from.z);
    const { things } = this.radar;
    const behind = things.some((c) => {
      const [dx, dz] = [c.x - pos.x, c.z - pos.z];
      const f = dx * fwd.x + dz * fwd.z;
      return c.moved && f < 0 && f > -14 && Math.abs(fwd.x * dz - fwd.z * dx) < 2;
    });
    const room = behind || risk(v, things, -1, 0, this.metres - this.gone, 1) < 3 ? 0 : this.radar.free(v, true, 0, 0.2) - 0.7;
    const end = this.gone > this.metres || room < 0.2 || this.time > 16;
    if (end) {
      if (Math.abs(v.speed) < 0.25) this.done = true;
      return intent(v) === 'R' ? { throttle: 0.45, brake: 0, handbrake: 0.5, steer: 0 } : this.shuttle.hold();
    }
    return this.shuttle.move(dt, -1, clamp(0.4 + 0.7 * Math.min(room, this.metres - this.gone), 0.4, 1.5), 0);
  }
}
