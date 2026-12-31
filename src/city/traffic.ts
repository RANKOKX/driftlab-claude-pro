import * as THREE from 'three';
import type { MovingProp, PhysicsWorld } from '../sim/world';
import { CARS, PAINTS } from './carShapes';
import { around, onLane, paceAt, type Cross, type Lane } from './network';
import { seeded } from './site';

/** Feux : un cycle de 44 s, décalé d'un carrefour à l'autre. 0 vert, 1 orange, 2 rouge. */
export const CYCLE = 44;
export const lightOffset = (i: number, j: number): number => ((i * 7 + j * 11) % 4) * 11;
/** `axis` : 0 pour ceux qui vont nord-sud, 1 pour ceux qui vont est-ouest. */
export function lightState(i: number, j: number, axis: number, t: number): 0 | 1 | 2 {
  const u = (t + lightOffset(i, j) + axis * 22) % CYCLE;
  return u < 17 ? 0 : u < 20 ? 1 : 2;
}

export interface TrafficCar {
  /** Voie suivie, abscisse, et la suite du trajet : traversée puis voie suivante. */
  lane: Lane;
  s: number;
  path: Lane[];
  /** Traversées réservées (celle qu'on franchit, et parfois déjà la suivante) ; `inside` : la voiture s'y est engagée. */
  held: { via: Lane; inside: boolean }[];
  /** Rang du point courant sur la voie. */
  i: number;
  v: number;
  type: number;
  color: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  braking: boolean;
  roll: number;
  steer: number;
  body: MovingProp | null;
  /** Percutée : c'est désormais un corps libre, conducteur arrêté. */
  hit: boolean;
  /** Impulsion reçue au dernier choc (N·s), et temps passé immobile depuis. */
  knock: number;
  calm: number;
  q: THREE.Quaternion;
  mood: number;
  wait: number;
  /** Écart au milieu de la voie (m, vers la droite), et écart voulu pour contourner un obstacle arrêté. */
  off: number;
  dodge: number;
  /** Tôle enfoncée : point heurté (repère de la voiture) et profondeur (m). */
  dent: THREE.Vector4;
}

/** Ce qui se trouve devant sur le trajet : distance libre, vitesse, écart à la ligne, et si c'est à l'arrêt pour de bon. */
interface Ahead {
  gap: number;
  v: number;
  side: number;
  still: boolean;
}

const TILT = new THREE.Quaternion();
const ROLL = new THREE.Quaternion();
/** Distance d'arrêt avant le bout de la voie : devant un passage piéton à feux, à un simple croisement. */
const STOP = [2.3, 0.4];
/** Un choc plus fort que cela arrête le conducteur (N·s) ; en dessous, il continue. */
const KNOCK = 220;
/** À partir de cette vitesse permise (m/s), la voie est une voie rapide. */
const FAST = 18;
const P = { x: 0, y: 0, z: 0, yaw: 0, bank: 0 };

/**
 * Circulation. Chaque conducteur suit une ligne du réseau et règle sa vitesse sur ce qu'il voit devant lui : virage, voiture, feu, joueur. À un
 * carrefour, il réserve son passage ; les trajectoires qui le croiseraient attendent. Près du joueur, chaque voiture a un vrai corps dans le moteur
 * physique, emmené à sa place à chaque image ; seul un choc réel en fait une épave.
 */
export class Traffic {
  readonly cars: TrafficCar[] = [];
  private readonly rnd = seeded(77);
  private t = 0;
  private readonly m = new THREE.Vector3();
  /** Passages réservés, par carrefour. */
  private readonly booked = new Map<Cross, { c: TrafficCar; via: Lane }[]>();
  /** Conducteur qui attend depuis trop longtemps à un carrefour : plus personne ne lui passe devant. */
  private readonly claims = new Map<Cross, TrafficCar>();
  /** Voitures que supporte l'endroit où se trouve le joueur. */
  private room = 34;
  private look = 0;
  /** Demi-longueur de la voiture du joueur, dans le sens où elle pointe : garée de travers, elle gêne par le nez ou par l'arrière. */
  readonly nose = new THREE.Vector3();
  /** Le joueur est sur une voie rapide : c'est là que la circulation compte. */
  private fast = false;
  /** Depuis combien de temps le joueur est arrêté (s). */
  private idle = 0;

  constructor(private readonly physics: PhysicsWorld) {}

  /** Choisit la suite du trajet après la voie `q`. */
  private choose(q: Lane): Lane | null {
    if (!q.next.length) return null;
    if (q.via) return q.next[0];
    const w = q.next.map((n) => (n.turn === 0 ? 3.2 : 1));
    let r = this.rnd() * w.reduce((a, b) => a + b, 0);
    for (let k = 0; k < w.length; k++) if ((r -= w[k]) <= 0) return q.next[k];
    return q.next[0];
  }
  private extend(c: TrafficCar): void {
    while (c.path.length < 3) {
      const n = this.choose(c.path[c.path.length - 1] ?? c.lane);
      if (!n) return;
      c.path.push(n);
    }
  }

  /** Fait apparaître une voiture assez loin du joueur, et pas devant ses yeux. */
  private spawn(px: number, py: number, pz: number, look: THREE.Vector3): void {
    for (let k = 0; k < 14; k++) {
      const a = this.rnd() * Math.PI * 2;
      const r = 70 + 190 * Math.sqrt(this.rnd());
      let pick: { q: Lane; i: number } | null = null;
      let seen = 0;
      around(px + Math.cos(a) * r, pz + Math.sin(a) * r, 1, (q, i) => {
        // une voie dense a plus de chances d'être tirée, une voie rapide aussi (on n'y reste pas), et surtout celles qui sont au niveau du joueur
        const v = paceAt(q, i);
        const w = q.rate * (0.35 + v / 9) * (this.fast ? (v > FAST ? 3 : 0.2) : Math.abs(q.y[i] - py) < 4.5 ? 1 : 0.4);
        seen += w;
        if (this.rnd() * seen < w) pick = { q, i };
      });
      if (!pick) continue;
      const { q, i } = pick as { q: Lane; i: number };
      const s = q.s[i];
      if (q.L - s < 12 + (0.8 * paceAt(q, i)) ** 2 / 4) continue; // la place de s'arrêter au prochain carrefour
      onLane(q, s, i, P);
      const d = Math.hypot(P.x - px, P.z - pz);
      const ahead = ((P.x - px) * look.x + (P.z - pz) * look.z) / (d || 1);
      if (d < (ahead > 0.25 ? 150 : 62) || d > 280) continue;
      if (this.cars.some((o) => Math.hypot(o.x - P.x, o.z - P.z) < 15 && Math.abs(o.y - P.y) < 3)) continue;
      const t = this.rnd();
      this.cars.push({
        lane: q, s, path: [], held: [], i, v: 0.8 * paceAt(q, i), type: t < 0.34 ? 0 : t < 0.6 ? 1 : t < 0.74 ? 2 : t < 0.92 ? 3 : 4, color: PAINTS[Math.floor(this.rnd() * PAINTS.length)],
        x: P.x, y: P.y, z: P.z, yaw: P.yaw, braking: false, roll: 0, steer: 0, body: null, hit: false, knock: 0, calm: 0, q: new THREE.Quaternion().setFromAxisAngle(this.m.set(0, 1, 0), P.yaw), mood: 0.88 + 0.2 * this.rnd(), wait: 0, off: 0, dodge: 0, dent: new THREE.Vector4(),
      });
      return;
    }
  }

  private drop(k: number): void {
    const c = this.cars[k];
    if (c.body) this.physics.removeDynamic(c.body);
    this.release(c);
    this.cars.splice(k, 1);
  }
  /** Rend les passages réservés : tous, ou seulement ceux que la voiture a fini de franchir. */
  private release(c: TrafficCar, all = true): void {
    c.held = c.held.filter((h) => {
      h.inside ||= c.lane === h.via;
      if (!all && (!h.inside || c.lane === h.via || (!c.lane.via && c.s < CARS[c.type].half[0] + 1))) return true;
      const l = this.booked.get(h.via.via!);
      const k = l?.findIndex((b) => b.c === c && b.via === h.via) ?? -1;
      if (k >= 0) l!.splice(k, 1);
      return false;
    });
    if (all) for (const [x, q] of this.claims) if (q === c) this.claims.delete(x);
  }

  /** Retire les voitures, toutes ou seulement près d'un point. */
  clear(x = 0, z = 0, r = Infinity): void {
    for (let k = this.cars.length - 1; k >= 0; k--) if (Math.hypot(this.cars[k].x - x, this.cars[k].z - z) <= r) this.drop(k);
  }

  /** `n` voitures voulues en ville ; (px, py, pz) joueur, `look` direction du regard, `pv` vitesse du joueur. */
  update(dt: number, n: number, px: number, py: number, pz: number, pv: THREE.Vector3, look: THREE.Vector3): void {
    this.t += dt;
    if ((this.look -= dt) <= 0) {
      this.look = 1;
      // moins de voitures à la campagne qu'en ville
      let sum = 0;
      let near = 14;
      this.fast = false;
      around(px, pz, 260, (q, i) => {
        sum += q.rate * (q.s[i] - q.s[i - 1]);
        const d = Math.hypot(q.x[i] - px, q.z[i] - pz);
        if (d < near && Math.abs(q.y[i] - py) < 4.2) (near = d), (this.fast = paceAt(q, i) > FAST);
      });
      this.room = sum;
    }
    const want = Math.min(n, Math.ceil((this.room * n) / 34));
    let slow = 0;
    if (this.fast) for (const c of this.cars) if (paceAt(c.lane, c.i) <= FAST) slow++;
    for (let k = this.cars.length - 1; k >= 0; k--) {
      const c = this.cars[k];
      const d = Math.hypot(c.x - px, c.z - pz);
      // sur l'autoroute, les rues voisines laissent la place : on retire les voitures qui sont derrière le joueur, ou loin en contrebas
      const below = slow > want * 0.4 && d > 120 && paceAt(c.lane, c.i) <= FAST && ((c.x - px) * look.x + (c.z - pz) * look.z < 0.1 * d || (d > 160 && py - c.y > 4));
      if (below) slow--;
      // trop loin, en trop, ou épave abandonnée
      if (below || d > 340 || (this.cars.length > want && d > 130) || (c.hit && d > 170) || (c.wait > 60 && d > 90)) this.drop(k);
    }
    if (this.cars.length < want) this.spawn(px, py, pz, look);
    if (dt <= 0) return;
    const you = { x: px, y: py, z: pz, vx: pv.x, vz: pv.z };
    this.idle = pv.x * pv.x + pv.z * pv.z < 0.2 ? this.idle + dt : 0;
    for (const c of this.cars) {
      if (!c.hit && c.knock > KNOCK) {
        c.hit = true;
        c.calm = 0;
        c.v = 0;
        this.release(c);
        if (c.body) (c.body.body.setGravityScale(1, true), this.physics.hover(c.body, false));
      }
      c.knock = 0;
      if (c.hit) this.wreck(c, dt);
      else this.drive(c, dt, you);
    }
    for (let k = this.cars.length - 1; k >= 0; k--) if (this.cars[k].x > 9e5) this.drop(k); // sortie par le bout de l'autoroute
  }

  /** Cherche ce qui gêne sur le trajet, jusqu'à `reach` mètres. */
  private scan(c: TrafficCar, reach: number, you: { x: number; y: number; z: number; vx: number; vz: number }): Ahead {
    const half = CARS[c.type].half[0];
    const out: Ahead = { gap: 1e9, v: 0, side: 0, still: false };
    const see = (gap: number, v: number, side: number, still: boolean): void => {
      if (gap < out.gap) (out.gap = gap), (out.v = v), (out.side = side), (out.still = still);
    };
    // celles qui suivent le même trajet : leur abscisse suffit, virages compris
    let base = -c.s;
    for (const q of [c.lane, ...c.path]) {
      if (base > reach) break;
      for (const o of this.cars) {
        if (o === c || o.hit || base + o.s <= 0.3) continue;
        // au carrefour, celle qui vient de la même voie et tourne ailleurs compte aussi, tant qu'elle n'a pas dégagé
        const fork = q.via && o.lane.via === q.via && o.lane !== q && o.s < 11 && o.lane.x[0] === q.x[0] && o.lane.z[0] === q.z[0];
        if ((o.lane === q && Math.abs(o.off - c.off) < 1.7) || fork) see(base + o.s - half - CARS[o.type].half[0], o.v, 0, false);
      }
      base += q.L;
    }
    // le reste (joueur, épaves, voitures d'une autre voie qui débordent) : distance à la ligne du trajet
    const past = c.dodge ? -3.6 : 0.4; // en doublant, l'obstacle compte tant que l'arrière ne l'a pas dépassé
    const probe = (x: number, y: number, z: number, vx: number, vz: number, r: number, l: number, still: boolean): void => {
      if ((x - c.x) ** 2 + (z - c.z) ** 2 > reach * reach || Math.abs(y - c.y) > 3) return;
      let from = -c.s;
      let i0 = Math.max(0, c.i - (c.dodge ? 4 : 1));
      for (const q of [c.lane, ...c.path]) {
        for (let i = i0; i < q.n - 1; i++) {
          const s = from + q.s[i];
          if (s > reach) return;
          if (from + q.s[i + 1] < Math.min(past, 0)) continue;
          const [ex, ez] = [q.x[i + 1] - q.x[i], q.z[i + 1] - q.z[i]];
          const L2 = ex * ex + ez * ez || 1e-6;
          const t = ((x - q.x[i]) * ex + (z - q.z[i]) * ez) / L2;
          if (t < 0 || t > 1) continue;
          const len = Math.sqrt(L2);
          const side = ((x - q.x[i]) * -ez + (z - q.z[i]) * ex) / len; // vers la droite
          const at = s + t * len;
          if (at < past || Math.abs(side - c.off) > r) continue;
          see(at - half - l, Math.max(0, (vx * ex + vz * ez) / len), side, still);
          return;
        }
        from += q.L;
        i0 = 0;
      }
    };
    const wide = c.dodge ? 2.4 : 2;
    for (const e of [-1, 0, 1]) probe(you.x + e * this.nose.x, you.y - 0.5, you.z + e * this.nose.z, you.vx, you.vz, wide, 1, this.idle > 2.5);
    for (const o of this.cars) {
      if (o === c) continue;
      const h = CARS[o.type].half[0];
      if (o.hit) for (const e of [-1, 0, 1]) probe(o.x + e * Math.cos(o.yaw) * (h - 0.9), o.y, o.z - e * Math.sin(o.yaw) * (h - 0.9), 0, 0, wide, 1, true);
      // en face, quelqu'un double un obstacle : on lui laisse la place de se rabattre
      else if (Math.abs(o.off) > 0.8 && o.lane !== c.lane && Math.cos(o.yaw - c.yaw) < 0) probe(o.x, o.y, o.z, 0, 0, 2, h + 17, false);
    }
    return out;
  }

  /** Le passage `via` peut-il être réservé ? Personne sur une trajectoire qui le croise, et de la place à la sortie. */
  private free(c: TrafficCar, via: Lane, exit: Lane): boolean {
    const x = via.via!;
    const claim = this.claims.get(x);
    if (claim && claim !== c && claim.path[0] && via.clash.has(claim.path[0])) return false;
    for (const b of this.booked.get(x) ?? []) if (b.c !== c && via.clash.has(b.via)) return false;
    const long = CARS[c.type].half[0] * 2 + 3;
    for (const o of this.cars) if (o !== c && o.lane === exit && o.s < long + CARS[o.type].half[0] && o.v < 1.5) return false;
    return true;
  }

  private drive(c: TrafficCar, dt: number, you: { x: number; y: number; z: number; vx: number; vz: number }): void {
    const S = CARS[c.type];
    this.extend(c);
    // ------------------------------------------------ vitesse visée : limite et courbes à venir
    let want = paceAt(c.lane, c.i) * c.mood;
    const left = c.lane.L - c.s;
    const need = (c.v * c.v) / (2 * 2.6) + 4;
    if (c.path[0] && left < need + 25) want = Math.min(want, Math.sqrt((c.path[0].v[0] * c.mood) ** 2 + 2 * 2 * Math.max(0, left)));
    const see = this.scan(c, Math.max(24, need + 26), you);
    let { gap } = see;
    let lead = see.v;

    // ------------------------------------------------ carrefour : feu, puis réservation du passage
    // pendant la traversée d'un carrefour, on regarde déjà le suivant : entre deux chaussées d'un boulevard, il n'y a que quelques mètres pour s'arrêter
    const ahead = c.lane.via ? 1 : 0;
    const via = c.path[ahead];
    const from = ahead ? c.path[0] : c.lane;
    const room = ahead ? left + (from?.L ?? 0) : left;
    /** File d'attente à un feu : on ne double pas quelqu'un qui attend le vert. */
    const queue = !!via?.via?.lights && room - see.gap < 42;
    if (via?.via && !from.via && !c.held.some((h) => h.via === via && !h.inside)) {
      const x = via.via;
      const stop = room - STOP[x.lights ? 0 : 1] - S.half[0];
      const st = x.lights ? lightState(x.lights.i, x.lights.j, from.axis, this.t) : 0;
      const engaged = stop < -2.2;
      let go = st === 0 || (st === 1 && stop < need * 0.75) || engaged;
      if (go && (stop < need + 8 || engaged)) {
        const first = !this.cars.some((o) => o !== c && !o.hit && o.lane === from && (ahead || o.s > c.s));
        go = first && (this.free(c, via, via.next[0]) || engaged);
        if (go) {
          const l = this.booked.get(x);
          if (l) l.push({ c, via });
          else this.booked.set(x, [{ c, via }]);
          c.held.push({ via, inside: false });
          if (this.claims.get(x) === c) this.claims.delete(x);
        } else if (first && c.wait > 9 && !this.claims.has(x)) this.claims.set(x, c);
      }
      if (!go && stop + 1.6 < gap) (gap = Math.max(0.2, stop + 1.6)), (lead = 0);
    }

    // ------------------------------------------------ obstacle à l'arrêt pour de bon : on le contourne par la gauche si la voie d'en face est libre
    // en l'ayant vu de loin, on se déporte en roulant ; sinon, on s'arrête et on repart dès que la voie est libre
    if (see.still && !c.dodge && !c.lane.via && !(queue && c.wait < 25)) {
      const early = see.gap > 9 && see.gap < 30 && c.v < 10 && left > see.gap + 26;
      if (early ? this.clearLeft(c, 105) : see.gap < 14 && c.v < 1.2 && c.wait > 1.6 && this.clearLeft(c, 62)) c.dodge = Math.max(-3.8, see.side - 2.8);
    }
    if (c.dodge && !see.still) {
      // l'obstacle est-il derrière ? on se rabat
      const back = this.scan({ ...c, off: 0 }, 13, you);
      if (back.gap > 9) c.dodge = 0;
    }
    const slide = c.dodge - c.off;
    c.off += Math.sign(slide) * Math.min(Math.abs(slide), Math.min(1.5, 0.35 + 0.45 * c.v) * dt);
    if (c.dodge || Math.abs(c.off) > 0.3) want = Math.min(want, 5);

    // ------------------------------------------------ conducteur intelligent (Treiber) : accélère doucement, garde 1,3 s et 2 m derrière celui qui précède
    const amax = 2.1;
    const comf = 3;
    const s0 = 2 + c.v * 1.3 + (c.v * (c.v - lead)) / (2 * Math.sqrt(amax * comf));
    let acc = amax * (1 - (c.v / Math.max(want, 0.1)) ** 4 - (gap < 1e8 ? (Math.max(s0, 0) / Math.max(gap, 0.4)) ** 2 : 0));
    acc = Math.max(acc, -8);
    c.braking = acc < -0.7 || (c.v < 0.3 && gap < 6);
    c.v = Math.max(0, c.v + acc * dt);
    c.wait = c.v < 0.25 ? c.wait + dt : 0;
    c.s += c.v * dt;
    while (c.s >= c.lane.L) {
      const n = c.path.shift();
      if (!n) {
        c.x = 1e6;
        return;
      }
      c.s -= c.lane.L;
      c.lane = n;
      c.i = 0;
    }
    // l'arrière a quitté le carrefour : la place est rendue
    if (c.held.length) this.release(c, false);

    // ------------------------------------------------ pose : axe de la voie, écart, pente et dévers
    const yaw = c.yaw;
    c.i = onLane(c.lane, c.s, c.i, P);
    const [fx, fz] = [Math.cos(P.yaw), -Math.sin(P.yaw)];
    c.x = P.x - fz * c.off;
    c.z = P.z + fx * c.off;
    c.y = P.y + P.bank * c.off;
    c.yaw = P.yaw + (c.v > 0.3 ? -Math.atan2(Math.abs(slide) > 0.02 ? Math.sign(slide) * Math.min(1.5, 0.35 + 0.45 * c.v) : 0, Math.max(c.v, 2)) * 0.8 : c.yaw - P.yaw);
    let dyaw = c.yaw - yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    if (Math.abs(dyaw) > 0.09 && c.v < 6) c.yaw = yaw + Math.sign(dyaw) * Math.max(0.09, 1.6 * dt); // jamais de volte-face sur place
    c.roll += (c.v * dt) / S.wheelR;
    c.steer += (Math.max(-0.6, Math.min(0.6, Math.atan2(dyaw * S.wheelbase, Math.max(c.v * dt, 0.02)))) - c.steer) * Math.min(1, dt * 8);
    const pitch = this.grade(c, S.wheelbase / 2);
    c.q.setFromAxisAngle(this.m.set(0, 1, 0), c.yaw).multiply(TILT.setFromAxisAngle(this.m.set(0, 0, 1), pitch)).multiply(ROLL.setFromAxisAngle(this.m.set(1, 0, 0), -Math.atan(P.bank)));
    this.carry(c, dt, you);
  }

  /** Pente de la route sous les deux essieux. */
  private grade(c: TrafficCar, h: number): number {
    const q = c.lane;
    const y = (s: number): number => {
      let i = c.i;
      while (i > 0 && q.s[i] > s) i--;
      while (i < q.n - 2 && q.s[i + 1] < s) i++;
      const t = (s - q.s[i]) / Math.max(1e-6, q.s[i + 1] - q.s[i]);
      return q.y[i] + (q.y[i + 1] - q.y[i]) * Math.max(-0.5, Math.min(1.5, t));
    };
    return Math.atan2(y(c.s + h) - y(c.s - h), 2 * h);
  }

  /** Où se trouve ce point le long du trajet de `c`, virages compris ? Distance devant (m) et écart vers la droite. */
  private along(c: TrafficCar, x: number, z: number, back: number, reach: number): { at: number; side: number } | null {
    let from = -c.s;
    let i0 = Math.max(0, c.i - 5);
    for (const q of [c.lane, ...c.path]) {
      for (let i = i0; i < q.n - 1; i++) {
        const s = from + q.s[i];
        if (s > reach) return null;
        const [ex, ez] = [q.x[i + 1] - q.x[i], q.z[i + 1] - q.z[i]];
        const L2 = ex * ex + ez * ez || 1e-6;
        const t = ((x - q.x[i]) * ex + (z - q.z[i]) * ez) / L2;
        if (t < 0 || t > 1) continue;
        const len = Math.sqrt(L2);
        const side = ((x - q.x[i]) * -ez + (z - q.z[i]) * ex) / len;
        const at = s + t * len;
        if (Math.abs(side) < 8 && at > back) return { at, side };
      }
      from += q.L;
      i0 = 0;
    }
    return null;
  }

  /** La voie d'en face est-elle libre sur `d` mètres, pour doubler un obstacle ? */
  private clearLeft(c: TrafficCar, d: number): boolean {
    return !this.cars.some((o) => {
      if (o === c || Math.abs(o.x - c.x) + Math.abs(o.z - c.z) > 1.5 * d || Math.abs(o.y - c.y) > 9) return false;
      const facing = Math.cos(o.yaw - c.yaw) < 0;
      const p = this.along(c, o.x, o.z, facing ? -4 : -9, facing || o.dodge ? d : 14);
      return !!p && p.side < -1.4 && p.side > -7 && Math.abs(o.y - c.y) < 2.5 + 0.12 * Math.abs(p.at);
    });
  }

  /**
   * Corps solide seulement près du joueur : on l'emmène à la vitesse voulue, les chocs gardent donc leur vraie quantité de mouvement. Un à-coup de
   * l'affichage peut le laisser un peu en arrière : il rattrape sa place à l'image suivante, sans que le conducteur s'en aperçoive.
   */
  private carry(c: TrafficCar, dt: number, you: { x: number; z: number }): void {
    const S = CARS[c.type];
    const d = Math.hypot(c.x - you.x, c.z - you.z);
    const up = this.m.set(0, S.half[1] + 0.03, 0).applyQuaternion(c.q);
    const [vx, vz] = [Math.cos(c.yaw) * c.v, -Math.sin(c.yaw) * c.v];
    if (!c.body) {
      if (d > 45) return;
      // posé un pas en arrière : à la fin de cette image, il sera exactement là où on le dessine
      c.body = this.physics.addDynamicBox([c.x + up.x - vx * dt, c.y + up.y, c.z + up.z - vz * dt], S.half, S.mass, { x: c.q.x, y: c.q.y, z: c.q.z, w: c.q.w });
      this.physics.hover(c.body, true); // ses roues la portent : la boîte ne doit pas racler la route dans les creux
      c.body.body.setGravityScale(0, true);
      c.body.body.setLinvel({ x: vx, y: 0, z: vz }, true);
      return;
    }
    if (d > 60) {
      this.physics.removeDynamic(c.body);
      c.body = null;
      return;
    }
    const b = c.body.body;
    const t = b.translation();
    const [ex, ey, ez] = [c.x + up.x - t.x, c.y + up.y - t.y, c.z + up.z - t.z];
    if (ex * ex + ey * ey + ez * ez > 4) {
      b.setTranslation({ x: c.x + up.x, y: c.y + up.y, z: c.z + up.z }, true);
      b.setRotation({ x: c.q.x, y: c.q.y, z: c.q.z, w: c.q.w }, true);
      b.setLinvel({ x: vx, y: 0, z: vz }, true);
      return;
    }
    // sa vitesse, plus de quoi rattraper son écart en un dixième de seconde
    const k = 1 / Math.max(dt, 0.1);
    b.setLinvel({ x: vx + (ex - vx * dt) * k, y: ey * k, z: vz + (ez - vz * dt) * k }, true);
    const r = b.rotation();
    TILT.set(-r.x, -r.y, -r.z, r.w).premultiply(c.q);
    const w = (TILT.w < 0 ? -2 : 2) * k;
    b.setAngvel({ x: TILT.x * w, y: TILT.y * w, z: TILT.z * w }, true);
  }

  /** Voiture accidentée : corps libre, roues freinées. Peu abîmée et d'aplomb, elle repart au bout de quelques secondes. */
  private wreck(c: TrafficCar, dt: number): void {
    if (!c.body) return;
    const t = c.body.body.translation();
    const r = c.body.body.rotation();
    const lv = c.body.body.linvel();
    c.q.set(r.x, r.y, r.z, r.w);
    const h = CARS[c.type].half[1] + 0.03;
    this.m.set(0, -h, 0).applyQuaternion(c.q);
    c.x = t.x + this.m.x;
    c.y = t.y + this.m.y;
    c.z = t.z + this.m.z;
    this.m.set(1, 0, 0).applyQuaternion(c.q);
    c.yaw = Math.atan2(-this.m.z, this.m.x);
    c.braking = true;
    c.calm = Math.hypot(lv.x, lv.z) < 0.15 ? c.calm + dt : 0;
    if (c.calm < 5 || c.dent.w > 0.09) return;
    // toujours sur sa voie, dans le bon sens ? le conducteur reprend la route d'où il est
    const q = c.lane;
    let [best, s, side, i0] = [16, 0, 0, 0];
    for (let i = 0; i < q.n - 1; i++) {
      const [ex, ez] = [q.x[i + 1] - q.x[i], q.z[i + 1] - q.z[i]];
      const L2 = ex * ex + ez * ez || 1e-6;
      const u = Math.max(0, Math.min(1, ((c.x - q.x[i]) * ex + (c.z - q.z[i]) * ez) / L2));
      const [dx, dz] = [c.x - q.x[i] - ex * u, c.z - q.z[i] - ez * u];
      const d2 = dx * dx + dz * dz;
      if (d2 < best) (best = d2), (s = q.s[i] + Math.sqrt(L2) * u), (side = (dx * -ez + dz * ex) / Math.sqrt(L2)), (i0 = i);
    }
    onLane(q, s, i0, P);
    if (best > 12 || Math.cos(c.yaw - P.yaw) < 0.75 || this.m.set(0, 1, 0).applyQuaternion(c.q).y < 0.93) return;
    c.hit = false;
    c.calm = c.wait = c.v = 0;
    c.s = s;
    c.i = i0;
    c.off = side;
    c.dodge = 0;
    c.body.body.setGravityScale(0, true);
    this.physics.hover(c.body, true);
  }
}
