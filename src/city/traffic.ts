import * as THREE from 'three';
import type { MovingProp, PhysicsWorld } from '../sim/world';
import { CARS, PAINTS } from './carShapes';
import { EW, FREEWAY, NS, seeded } from './site';
import { lift } from './relief';

/** Feux : un cycle de 44 s, décalé d'un carrefour à l'autre. 0 vert, 1 orange, 2 rouge. */
export const CYCLE = 44;
export const lightOffset = (i: number, j: number): number => ((i * 7 + j * 11) % 4) * 11;
/** `axis` : 0 pour ceux qui vont nord-sud, 1 pour ceux qui vont est-ouest. */
export function lightState(i: number, j: number, axis: number, t: number): 0 | 1 | 2 {
  const u = (t + lightOffset(i, j) + axis * 22) % CYCLE;
  return u < 17 ? 0 : u < 20 ? 1 : 2;
}

/** Morceau de trajet : droite entre deux carrefours, ou courbe de Bézier à travers l'un d'eux. */
interface Leg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** Point de contrôle (absent : ligne droite). */
  cx?: number;
  cz?: number;
  y: number;
  L: number;
  vmax: number;
  /** Carrefour au bout du tronçon, et sens de marche. */
  i: number;
  j: number;
  dir: number; // 0 est, 1 nord, 2 ouest, 3 sud
  lane: number;
  cross: boolean;
}

export interface TrafficCar {
  leg: Leg;
  next: Leg | null;
  s: number;
  v: number;
  type: number;
  color: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Vitesse au dernier calcul, pour les feux stop et la rotation des roues. */
  braking: boolean;
  roll: number;
  steer: number;
  body: MovingProp | null;
  /** Percutée : c'est désormais un corps libre, conducteur arrêté. */
  hit: boolean;
  q: THREE.Quaternion;
  mood: number;
  wait: number;
  /** Vitesse demandée au corps physique : s'il en a une autre, c'est qu'on l'a heurté. */
  ux: number;
  uz: number;
  /** Tôle enfoncée : point heurté (repère de la voiture) et profondeur (m). */
  dent: THREE.Vector4;
}

const TILT = new THREE.Quaternion();
const DX = [1, 0, -1, 0];
const DZ = [0, -1, 0, 1];

/** Voies d'une rue pour un sens de marche : distance à l'axe, vers la droite du conducteur. */
function lanes(dir: number, i: number, j: number): number[] {
  if (dir % 2 === 0) {
    const s = EW[j];
    if (j === 0) return [4, 7.55]; // boulevard : chaussée au-delà du terre-plein
    return s.w >= 20 ? [2, 5.7] : [2.1];
  }
  return NS[i].w >= 20 ? [2, 5.7] : [NS[i].w >= 16 ? 2.4 : 2.1];
}

export class Traffic {
  readonly cars: TrafficCar[] = [];
  private readonly rnd = seeded(77);
  private t = 0;
  private readonly m = new THREE.Vector3();

  constructor(private readonly physics: PhysicsWorld) {}

  /** Tronçon droit qui part du carrefour (i, j) dans la direction `dir`, ou rien si la ville s'arrête là. */
  private straight(i: number, j: number, dir: number, lane: number): Leg | null {
    const i2 = i + DX[dir];
    const j2 = j - DZ[dir];
    if (i2 < 0 || i2 >= NS.length || j2 < 0 || j2 >= EW.length) return null;
    const ls = lanes(dir, i, j);
    const o = ls[Math.min(lane, ls.length - 1)];
    // à droite du sens de marche
    const rx = -DZ[dir] * o;
    const rz = DX[dir] * o;
    const e0 = dir % 2 === 0 ? NS[i].w / 2 : EW[j].w / 2;
    const e1 = dir % 2 === 0 ? NS[i2].w / 2 : EW[j2].w / 2;
    const ax = NS[i].at + DX[dir] * e0 + rx;
    const az = EW[j].at + DZ[dir] * e0 + rz;
    const bx = NS[i2].at - DX[dir] * e1 + rx;
    const bz = EW[j2].at - DZ[dir] * e1 + rz;
    const wide = ls.length > 1;
    return { ax, az, bx, bz, y: 0, L: Math.hypot(bx - ax, bz - az), vmax: wide ? 14.5 : 11, i: i2, j: j2, dir, lane: Math.min(lane, ls.length - 1), cross: false };
  }

  /** Traversée du carrefour au bout de `leg`, puis le tronçon suivant. */
  private onward(leg: Leg): [Leg, Leg] | null {
    const turn = this.rnd();
    const order = turn < 0.62 ? [0, 3, 1] : turn < 0.83 ? [3, 0, 1] : [1, 0, 3];
    for (const k of order) {
      const dir = (leg.dir + k) % 4;
      const lane = k === 3 ? 9 : k === 1 ? 0 : leg.lane; // on tourne à droite depuis la voie de droite
      if (k === 3 && leg.lane === 0 && lanes(leg.dir, leg.i, leg.j).length > 1) continue;
      if (k === 1 && leg.lane > 0) continue;
      const out = this.straight(leg.i, leg.j, dir, lane);
      if (!out) continue;
      const straight = k === 0;
      const cx = leg.dir % 2 === 0 ? out.ax : leg.bx;
      const cz = leg.dir % 2 === 0 ? leg.bz : out.az;
      const L = straight ? Math.hypot(out.ax - leg.bx, out.az - leg.bz) : 0.5 * (Math.hypot(cx - leg.bx, cz - leg.bz) + Math.hypot(out.ax - cx, out.az - cz) + Math.hypot(out.ax - leg.bx, out.az - leg.bz));
      return [{ ax: leg.bx, az: leg.bz, bx: out.ax, bz: out.az, cx: straight ? undefined : cx, cz: straight ? undefined : cz, y: 0, L: Math.max(L, 0.5), vmax: straight ? leg.vmax : k === 3 ? 5.2 : 7.2, i: leg.i, j: leg.j, dir, lane: out.lane, cross: true }, out];
    }
    return null;
  }

  private pose(leg: Leg, s: number, c: { x: number; y: number; z: number; yaw: number }): void {
    const t = Math.min(Math.max(s / leg.L, 0), 1);
    let dx = leg.bx - leg.ax;
    let dz = leg.bz - leg.az;
    if (leg.cx === undefined || leg.cz === undefined) {
      c.x = leg.ax + dx * t;
      c.z = leg.az + dz * t;
    } else {
      const u = 1 - t;
      c.x = u * u * leg.ax + 2 * u * t * leg.cx + t * t * leg.bx;
      c.z = u * u * leg.az + 2 * u * t * leg.cz + t * t * leg.bz;
      dx = 2 * u * (leg.cx - leg.ax) + 2 * t * (leg.bx - leg.cx);
      dz = 2 * u * (leg.cz - leg.az) + 2 * t * (leg.bz - leg.cz);
    }
    c.y = leg.y + lift(c.x, c.z);
    c.yaw = Math.atan2(-dz, dx);
  }

  /** Fait apparaître une voiture sur un tronçon assez loin du joueur, et pas devant ses yeux. */
  private spawn(px: number, pz: number, look: THREE.Vector3): void {
    for (let k = 0; k < 24; k++) {
      let leg: Leg | null;
      const high = this.rnd() < (Math.abs(pz - FREEWAY.z) < 60 ? 0.55 : Math.abs(pz - FREEWAY.z) < 200 ? 0.25 : 0);
      if (high) {
        const dir = this.rnd() < 0.5 ? 0 : 2;
        const o = [2.8, 6.4, 10][Math.floor(this.rnd() * 3)];
        const z = FREEWAY.z + (dir === 0 ? o : -o);
        const [a, b] = dir === 0 ? [FREEWAY.x0 + 20, FREEWAY.x1 - 5] : [FREEWAY.x1 - 5, FREEWAY.x0 + 20];
        leg = { ax: a, az: z, bx: b, bz: z, y: FREEWAY.y, L: Math.abs(b - a), vmax: 27 - 0.5 * o, i: -1, j: -1, dir, lane: o, cross: false };
      } else leg = this.straight(Math.floor(this.rnd() * NS.length), Math.floor(this.rnd() * EW.length), Math.floor(this.rnd() * 4), this.rnd() < 0.5 ? 0 : 1);
      if (!leg) continue;
      const c = { x: 0, y: 0, z: 0, yaw: 0 };
      // point du tronçon à bonne distance du joueur
      const s = 8 + this.rnd() * (leg.L - 24);
      this.pose(leg, s, c);
      const d = Math.hypot(c.x - px, c.z - pz);
      const ahead = ((c.x - px) * look.x + (c.z - pz) * look.z) / (d || 1);
      if (d < (ahead > 0.25 ? 150 : 60) || d > 270) continue;
      if (this.cars.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < 14 && Math.abs(o.y - c.y) < 3)) continue;
      const r = this.rnd();
      this.cars.push({ leg, next: null, s, v: leg.vmax * 0.8, type: r < 0.34 ? 0 : r < 0.6 ? 1 : r < 0.74 ? 2 : r < 0.92 ? 3 : 4, color: PAINTS[Math.floor(this.rnd() * PAINTS.length)], ...c, braking: false, roll: 0, steer: 0, body: null, hit: false, q: new THREE.Quaternion(), mood: 0.88 + 0.24 * this.rnd(), wait: 0, ux: 0, uz: 0, dent: new THREE.Vector4() });
      return;
    }
  }

  /** Retire les voitures, toutes ou seulement près d'un point. */
  clear(x = 0, z = 0, r = Infinity): void {
    for (let k = this.cars.length - 1; k >= 0; k--) {
      const c = this.cars[k];
      if (Math.hypot(c.x - x, c.z - z) > r) continue;
      if (c.body) this.physics.removeDynamic(c.body);
      this.cars.splice(k, 1);
    }
  }

  /** `n` voitures voulues ; (px, pz) joueur, `look` direction du regard, `pv` vitesse du joueur. */
  update(dt: number, n: number, px: number, py: number, pz: number, pv: THREE.Vector3, look: THREE.Vector3): void {
    this.t += dt;
    for (let k = this.cars.length - 1; k >= 0; k--) {
      const c = this.cars[k];
      const d = Math.hypot(c.x - px, c.z - pz);
      // trop loin, en trop, épave abandonnée, ou coincée derrière une épave
      if (d > 330 || (this.cars.length > n && d > 120) || (c.hit && d > 160) || (c.wait > 45 && d > 60)) {
        if (c.body) this.physics.removeDynamic(c.body);
        this.cars.splice(k, 1);
      }
    }
    if (this.cars.length < n) this.spawn(px, pz, look);
    if (dt <= 0) return;
    const P = { x: px, y: py, z: pz };
    for (const c of this.cars) {
      if (c.hit) this.wreck(c);
      else this.drive(c, dt, P, pv);
    }
  }

  private drive(c: TrafficCar, dt: number, P: { x: number; y: number; z: number }, pv: THREE.Vector3): void {
    const S = CARS[c.type];
    // percutée ? le corps n'est plus là où son conducteur l'emmenait
    if (c.body) {
      const t = c.body.body.translation();
      const lv = c.body.body.linvel();
      const off = Math.hypot(t.x - c.x, t.z - c.z);
      const dv = Math.hypot(lv.x - c.ux, lv.z - c.uz);
      if (off > 0.3 || dv > 0.9) {
        c.hit = true;
        c.body.body.setGravityScale(1, true);
        this.physics.hover(c.body, false);
        c.v = 0;
        return this.wreck(c);
      }
    }
    // ------------------------------------------------ vitesse visée : limite, feu, voiture devant, joueur
    const leg = c.leg;
    const left = leg.L - c.s;
    let want = leg.vmax * c.mood;
    let gap = 1e9;
    let lead = 0;
    if (!leg.cross && leg.i >= 0) {
      if (!c.next && left < 60) {
        const on = this.onward(leg);
        if (on) {
          c.next = on[0];
          (c.next as Leg & { then?: Leg }).then = on[1];
        }
      }
      const st = lightState(leg.i, leg.j, leg.dir % 2 === 0 ? 1 : 0, this.t);
      const stop = left - 6.4 - S.half[0];
      const need = (c.v * c.v) / (2 * 3.4);
      if (!c.next) gap = Math.min(gap, stop + 4);
      else if ((st === 2 || (st === 1 && stop > need * 0.8)) && stop > -2.5) gap = Math.min(gap, stop + 1.6);
      else if (stop < 9 && stop > -2.5 && this.busy(c)) gap = Math.min(gap, stop + 1.6);
      // on ralentit avant de tourner
      if (c.next && c.next.cx !== undefined && left < 40) want = Math.min(want, Math.sqrt(c.next.vmax ** 2 + 2 * 2.2 * Math.max(left, 0)));
    }
    const fx = Math.cos(c.yaw);
    const fz = -Math.sin(c.yaw);
    for (const o of this.cars) {
      if (o === c) continue;
      const dx = o.x - c.x;
      const dz = o.z - c.z;
      if (dx * dx + dz * dz > 2500 || Math.abs(o.y - c.y) > 3) continue;
      const a = dx * fx + dz * fz;
      if (a < 0.5) continue;
      const b = Math.abs(-dx * fz + dz * fx);
      const same = Math.cos(o.yaw - c.yaw);
      // dans le couloir devant soi (un peu plus large de près, dans les virages)
      if (b > (leg.cross ? 1.7 : 1.35) + (o.hit ? 0.9 : 0)) continue;
      const g = a - S.half[0] - CARS[o.type].half[0];
      if (g < gap) {
        gap = g;
        lead = o.hit ? 0 : o.v * Math.max(same, 0);
      }
    }
    {
      const dx = P.x - c.x;
      const dz = P.z - c.z;
      const a = dx * fx + dz * fz;
      const b = Math.abs(-dx * fz + dz * fx);
      if (a > 0 && a < 60 && b < 2 && Math.abs(P.y - c.y - 0.5) < 3) {
        const g = a - S.half[0] - 2.2;
        if (g < gap) {
          gap = g;
          lead = Math.max(0, pv.x * fx + pv.z * fz);
        }
      }
    }
    // modèle du conducteur intelligent (Treiber) : accélère doucement, garde 1,3 s et 2 m derrière celui qui précède
    const amax = 2.1;
    const comf = 3;
    const s0 = 2 + c.v * 1.3 + (c.v * (c.v - lead)) / (2 * Math.sqrt(amax * comf));
    let acc = amax * (1 - (c.v / Math.max(want, 0.1)) ** 4 - (gap < 1e8 ? (Math.max(s0, 0) / Math.max(gap, 0.4)) ** 2 : 0));
    acc = Math.max(acc, -8);
    c.braking = acc < -0.7 || (c.v < 0.3 && gap < 6);
    c.v = Math.max(0, c.v + acc * dt);
    c.wait = c.v < 0.2 ? c.wait + dt : 0;
    c.s += c.v * dt;
    while (c.s >= c.leg.L) {
      const n = c.next;
      if (!n) {
        c.s = c.leg.L;
        c.v = 0;
        if (c.leg.i < 0) c.x = 1e6; // bout de l'autoroute : retirée au prochain passage
        break;
      }
      c.s -= c.leg.L;
      c.leg = n;
      c.next = (n as Leg & { then?: Leg }).then ?? null;
    }
    if (c.x > 9e5) return;
    const yaw = c.yaw;
    this.pose(c.leg, c.s, c);
    let dyaw = c.yaw - yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    c.roll += (c.v * dt) / S.wheelR;
    c.steer += (Math.atan2(dyaw * S.wheelbase, Math.max(c.v * dt, 0.02)) - c.steer) * Math.min(1, dt * 8);
    // en côte, la voiture se cabre avec la rue : hauteur lue sous chaque essieu
    const [ex, ez] = [Math.cos(c.yaw) * S.wheelbase * 0.5, -Math.sin(c.yaw) * S.wheelbase * 0.5];
    const [ya, yb] = [c.leg.y + lift(c.x + ex, c.z + ez), c.leg.y + lift(c.x - ex, c.z - ez)];
    c.y = (ya + yb) / 2;
    c.q.setFromAxisAngle(this.m.set(0, 1, 0), c.yaw).multiply(TILT.setFromAxisAngle(this.m.set(0, 0, 1), Math.atan2(ya - yb, S.wheelbase)));
    // corps solide seulement près du joueur : on l'emmène à la vitesse voulue, les chocs gardent donc leur vraie quantité de mouvement
    const d = Math.hypot(c.x - P.x, c.z - P.z);
    if (!c.body && d < 45) {
      // posé un pas en arrière : à la fin de cette image, il sera exactement là où on le dessine
      const up = this.m.set(0, S.half[1] + 0.03, 0).applyQuaternion(c.q);
      c.body = this.physics.addDynamicBox([c.x + up.x - Math.cos(c.yaw) * c.v * dt, c.y + up.y, c.z + up.z + Math.sin(c.yaw) * c.v * dt], S.half, S.mass, { x: c.q.x, y: c.q.y, z: c.q.z, w: c.q.w });
      this.physics.hover(c.body, true); // ses roues la portent : la boîte ne doit pas racler la route dans les creux
      c.body.body.setGravityScale(0, true);
      c.ux = Math.cos(c.yaw) * c.v;
      c.uz = -Math.sin(c.yaw) * c.v;
      c.body.body.setLinvel({ x: c.ux, y: 0, z: c.uz }, true);
    } else if (c.body && d > 60) {
      this.physics.removeDynamic(c.body);
      c.body = null;
    } else if (c.body) {
      const b = c.body.body;
      const t = b.translation();
      const up = this.m.set(0, S.half[1] + 0.03, 0).applyQuaternion(c.q);
      c.ux = (c.x + up.x - t.x) / dt;
      c.uz = (c.z + up.z - t.z) / dt;
      b.setLinvel({ x: c.ux, y: (c.y + up.y - t.y) / dt, z: c.uz }, true);
      // rotation qui amène le corps à l'orientation voulue pendant ce pas
      const r = b.rotation();
      TILT.set(-r.x, -r.y, -r.z, r.w).premultiply(c.q);
      const k = (TILT.w < 0 ? -2 : 2) / dt;
      b.setAngvel({ x: TILT.x * k, y: TILT.y * k, z: TILT.z * k }, true);
    }
  }

  /** Voiture accidentée : corps libre, roues freinées. */
  private wreck(c: TrafficCar): void {
    if (!c.body) return;
    const t = c.body.body.translation();
    const r = c.body.body.rotation();
    c.q.set(r.x, r.y, r.z, r.w);
    const h = CARS[c.type].half[1] + 0.03;
    this.m.set(0, -h, 0).applyQuaternion(c.q);
    c.x = t.x + this.m.x;
    c.y = t.y + this.m.y;
    c.z = t.z + this.m.z;
    this.m.set(1, 0, 0).applyQuaternion(c.q);
    c.yaw = Math.atan2(-this.m.z, this.m.x);
    c.braking = true;
  }

  /** Quelqu'un occupe-t-il déjà la trajectoire de `c` dans le carrefour ? */
  private busy(c: TrafficCar): boolean {
    const n = c.next!;
    const q = { x: 0, y: 0, z: 0, yaw: 0 };
    for (const o of this.cars) {
      if (o === c) continue;
      const near = Math.hypot(o.x - NS[n.i].at, o.z - EW[n.j].at) < 30;
      if (!near) continue;
      const inside = o.leg.cross && o.leg.i === n.i && o.leg.j === n.j;
      // tourne-à-gauche : on laisse passer ceux d'en face
      const facing = n.cx !== undefined && (n.dir - c.leg.dir + 4) % 4 === 1 && !o.leg.cross && o.leg.i === n.i && o.leg.j === n.j && (o.leg.dir + 2) % 4 === c.leg.dir && o.v > 2;
      if (facing) return true;
      if (!inside && !o.hit) continue;
      if (o.leg.dir === n.dir && inside && o.leg.ax === n.ax && o.leg.az === n.az) continue;
      for (let k = 1; k <= 4; k++) {
        this.pose(n, (n.L * k) / 4, q);
        const h = o.v * 0.6;
        if (Math.hypot(q.x - o.x - Math.cos(o.yaw) * h, q.z - o.z + Math.sin(o.yaw) * h) < 3.6 || Math.hypot(q.x - o.x, q.z - o.z) < 3.6) return true;
      }
    }
    // la sortie doit être dégagée
    const out = (n as Leg & { then?: Leg }).then;
    return !!out && this.cars.some((o) => o !== c && o.leg === out ? o.s < 9 && o.v < 2 : o.leg.ax === out.ax && o.leg.az === out.az && !o.leg.cross && o.s < 9 && o.v < 2);
  }
}
