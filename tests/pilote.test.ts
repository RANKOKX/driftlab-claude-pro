import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Driver, type Color, type Other } from '../src/pilot/driver';
import { Helm, spot } from '../src/pilot/helm';
import { Lamps } from '../src/pilot/lamps';
import { Others } from '../src/pilot/others';
import { Radar } from '../src/pilot/radar';
import { findRoute, trace, type Way } from '../src/pilot/route';
import { Network, type Lane, type Signal } from '../src/pilot/survey';
import { Tracks, type Glimpse } from '../src/pilot/tracks';
import { overlap } from '../src/net/double';
import type { Vehicle } from '../src/sim/vehicle';
import { findStrip, inside, type Shot } from '../src/ui/pageMap';

/*
 * Petite ville d'essai, dessinée comme celle du jeu (voir `groundMaterial`) : deux rues et une avenue, courbées comme les vraies, qui se coupent en deux
 * carrefours à feux. Une rue va d'ouest en est, les deux autres du nord au sud.
 */
const WIDE = 13.4;
const bend = (x: number, z: number): [number, number] => [x + 5 * Math.sin(0.012 * z), z + 6 * Math.sin(0.01 * x)];

function town(mirror = false): { roads: THREE.BufferGeometry; signals: Signal[] } {
  const [pos, road, soil, index]: number[][] = [[], [], [], []];
  const vertex = (x: number, z: number, r: number[], w: number): number => {
    const [X, Z] = bend(x, z);
    pos.push(X, 0, Z);
    road.push(...r);
    soil.push(0, w);
    return pos.length / 3 - 1;
  };
  const cell = (a: number, b: number, c: number, d: number): number => index.push(a, b, c, a, c, d);
  const street = (ax: number, az: number, bx: number, bz: number, w: number, kind: number): void => {
    const long = Math.hypot(bx - ax, bz - az);
    const [ux, uz] = [(bx - ax) / long, (bz - az) / long];
    const n = Math.ceil(long / 8);
    const rows = Array.from({ length: n + 1 }, (_, i) => [-0.5, 0, 0.5].map((k) => vertex(ax + (ux * long * i) / n - uz * k * w, az + (uz * long * i) / n + ux * k * w, [(mirror ? -k : k) * w, (long * i) / n, long, kind], w)));
    for (let i = 0; i < n; i++) for (const j of [0, 1]) cell(rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]);
  };
  const half = WIDE / 2;
  const columns = [[0, half, 1], [150, 10, 2]] as const;
  const signals: Signal[] = [];
  for (const [x, h, kind] of columns) {
    cell(...([[x - h, -half], [x + h, -half], [x + h, half], [x - h, half]].map(([a, b]) => vertex(a, b, [0, 0, 0, 0], 0)) as [number, number, number, number]));
    street(x, -140, x, -half, 2 * h, kind);
    street(x, half, x, 140, 2 * h, kind);
    for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [along, side] = ux ? [h, half] : [half, h];
      const [X, Z] = bend(x - ux * (along + 1) - uz * (side + 1), -uz * (along + 1) + ux * (side + 1));
      signals.push({ x: X, y: 0, z: Z, rot: Math.atan2(-ux, -uz) });
    }
  }
  street(-120, 0, -half, 0, WIDE, 1);
  street(half, 0, 140, 0, WIDE, 1);
  street(160, 0, 300, 0, WIDE, 1);
  const roads = new THREE.BufferGeometry();
  for (const [name, list, size] of [['position', pos, 3], ['aRoad', road, 4], ['aSol', soil, 2]] as const) roads.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  roads.setIndex(index);
  return { roads, signals };
}
const { roads, signals } = town();
const net = new Network([roads], signals);
/** Voie dont le milieu est le plus près d'ici, et qui va de ce côté. */
const lane = (x: number, z: number, ux: number, uz: number): Lane => {
  const [X, Z] = bend(x, z);
  const list = net.around(X, 0, Z, 12).filter(({ lane: l, t }) => l.dir(t)[0] * ux + l.dir(t)[1] * uz > 0.7);
  return list.sort((a, b) => a.d - b.d)[0].lane;
};
const west = lane(-60, 0, 1, 0);
const south = lane(150, 80, 0, 1);

describe('relevé des rues', () => {
  it('chaque rue donne ses voies, chacune à droite de celle d’en face', () => {
    // cinq tronçons à une voie par sens, deux à deux voies par sens
    expect(net.lanes.length).toBe(5 * 2 + 2 * 4);
    for (const same of [net, new Network([town(true).roads], signals)]) {
      for (const l of same.lanes) {
        const [m, u] = [l.point(l.len / 2), l.dir(l.len / 2)];
        for (const q of same.around(m[0], m[1], m[2], 12)) {
          const [v, e] = [q.lane.dir(q.t), q.lane.point(q.t)];
          if (u[0] * v[0] + u[1] * v[1] < -0.9) expect(u[0] * (e[2] - m[2]) - u[1] * (e[0] - m[0])).toBeLessThan(0);
        }
      }
    }
    expect(net.lanes.filter((l) => l.left).length).toBe(4);
  });

  it('un carrefour se traverse tout droit, à droite et à gauche, sous le bon feu', () => {
    expect(west.exits.map((l) => Math.sign(Math.round(l.turn))).sort()).toEqual([-1, 0, 1]);
    for (const l of net.lanes.filter((q) => q.exits.length)) expect(l.light, `voie ${l.id}`).toBeGreaterThanOrEqual(0);
    const s = signals[west.light];
    // il regarde les voitures qui arrivent
    expect(Math.sin(s.rot) * west.dir(west.len)[0]).toBeLessThan(-0.9);
  });

  it('un dessin vide ou abîmé ne casse rien', () => {
    expect(new Network([], signals).lanes).toEqual([]);
    expect(new Network([new THREE.BoxGeometry()], []).links).toEqual([]);
  });
});

const go = (from: Lane, to: Lane): Way => {
  const r = findRoute(net, [{ lane: from, t: 10, extra: 0 }], [{ lane: to, t: to.len - 30, extra: 0 }])!;
  return trace(net, { p: from.point(10), u: from.dir(10) }, r.legs, 2.4);
};

describe('trajet', () => {
  it('le tracé reste dans les voies, se courbe sans angle, et finit à l’arrêt au bon endroit', () => {
    const w = go(west, south);
    const end = south.point(south.len - 30);
    expect(Math.hypot(w.x[w.n - 1] - end[0], w.z[w.n - 1] - end[2])).toBeLessThan(1.5);
    expect(w.v[w.n - 1]).toBe(0);
    expect(Math.max(...w.k.map(Math.abs))).toBeLessThan(1 / 5.5);
    expect(Math.max(...w.v)).toBeCloseTo(50 / 3.6, 5);
    expect(w.crossings.map((c) => c.duty)).toEqual(['feu', 'feu']);
    expect(w.crossings[1].turn).toBeGreaterThan(0.5);
    for (const c of w.crossings) expect(c.enter - c.line).toBeCloseTo(5.6, 1);
  });

  it('tourné du mauvais côté, ou déjà au bord du carrefour, il trouve quand même une route', () => {
    // une voie où rien n'amène : le seul moyen d'y être est d'y faire demi-tour
    const edge = net.lanes.find((l) => !l.entries)!;
    const r = findRoute(net, [{ lane: south, t: 5, extra: 0 }], [{ lane: edge, t: edge.len - 20, extra: 0 }])!;
    expect(r.turns).toBeGreaterThan(0);
    expect(r.legs.filter((l) => !l.link).length).toBe(r.turns + 1);
    // à deux mètres du bout de la rue, et qu'il faille tourner à droite ou à gauche
    for (const l of west.exits) expect(findRoute(net, [{ lane: west, t: west.len - 2, extra: 0 }, { lane: l.to, t: l.into, extra: 8 }], [{ lane: l.to, t: l.to.len - 20, extra: 0 }])).not.toBe(null);
    // rue barrée devant : demi-tour tout de suite, et l'on passe par l'autre carrefour
    const mid = lane(75, 0, 1, 0);
    const back = lane(0, 80, 0, 1);
    const other = findRoute(net, [{ lane: mid, t: 30, extra: 0 }, { ...net.facing(mid, 30)!, extra: 60, about: true }], [{ lane: back, t: back.len - 30, extra: 0 }], new Set([mid]))!;
    expect(other.start.about).toBe(true);
    expect(findRoute(net, [], [{ lane: south, t: 5, extra: 0 }])).toBe(null);
  });
});

/** Voiture réduite à l'essentiel : deux essieux, une masse, des pédales. */
function car(w: Way): { v: Vehicle; step(c: ReturnType<Driver['drive']>, dt: number): void } {
  let yaw = Math.atan2(w.z[3] - w.z[0], w.x[3] - w.x[0]);
  let wheel = 0;
  const q = {
    speed: 0,
    ch: { pos: new THREE.Vector3(w.x[0], 0.5, w.z[0]), fwd: new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)), vel: new THREE.Vector3() },
    spec: { wheelbase: 2.6, cgHeight: 0.5 },
    plan: { reach: { front: 2.1, rear: 2.2, side: 0.95 } },
    steering: { lock: 8, left: { phi: 0 }, right: { phi: 0 } },
    harness: { leftOn: false, rightOn: false },
  };
  return {
    v: q as unknown as Vehicle,
    step(c, dt) {
      wheel += (-0.58 * c.steer - wheel) * Math.min(1, 9 * dt);
      q.steering.left.phi = q.steering.right.phi = -wheel;
      q.speed = Math.max(0, q.speed + (6 * c.throttle - 9 * c.brake - 7 * c.handbrake - 0.1) * dt);
      yaw += ((q.speed * Math.tan(wheel)) / 2.6) * dt;
      q.ch.fwd.set(Math.cos(yaw), 0, Math.sin(yaw));
      q.ch.vel.copy(q.ch.fwd).multiplyScalar(q.speed);
      q.ch.pos.addScaledVector(q.ch.vel, dt);
    },
  };
}
/** Une boîte posée sur la route, et le moteur physique réduit à ce que le radar lui demande : où un rayon la touche. */
interface Box {
  x: number;
  z: number;
  yaw: number;
  l: number;
  w: number;
  /** Elle roule à cette vitesse (m/s). */
  v?: number;
}
const radarOf = (list: readonly Box[]): Radar => {
  const collider = (b: Box, handle: number): object => ({
    handle,
    halfExtents: () => ({ x: b.l, y: 0.7, z: b.w }),
    translation: () => ({ x: b.x, y: 0.7, z: b.z }),
    rotation: () => ({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) }),
    parent: () => ({ handle, isFixed: () => b.v === undefined, translation: () => ({ x: b.x, y: 0.7, z: b.z }), rotation: () => ({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) }) }),
  });
  const collidersWithAabbIntersectingAabb = (_c: object, _h: object, f: (q: object) => boolean): void => void list.forEach((b, i) => f(collider(b, i)));
  const castRayAndGetNormal = (r: { origin: THREE.Vector3; dir: THREE.Vector3 }, most: number): object | null => {
    let best: { timeOfImpact: number; normal: object; collider: object } | null = null;
    for (const [handle, b] of list.entries()) {
      const [c, s] = [Math.cos(b.yaw), Math.sin(b.yaw)];
      const at = (x: number, z: number): [number, number] => [x * c - z * s, x * s + z * c];
      const [o, d] = [at(r.origin.x - b.x, r.origin.z - b.z), at(r.dir.x, r.dir.z)];
      let [near, far] = [0, most];
      for (const [p, q, e] of [[o[0], d[0], b.l], [o[1], d[1], b.w]]) {
        if (Math.abs(q) < 1e-9) far = Math.abs(p) > e ? -1 : far;
        else (near = Math.max(near, Math.min((-e - p) / q, (e - p) / q))), (far = Math.min(far, Math.max((-e - p) / q, (e - p) / q)));
      }
      if (far < near || near <= 0 || (best && best.timeOfImpact <= near)) continue;
      best = { timeOfImpact: near, normal: { x: 1, y: 0, z: 0 }, collider: collider(b, handle) };
    }
    return best;
  };
  return new Radar({ physics: { world: { castRayAndGetNormal, collidersWithAabbIntersectingAabb } }, clear: (_a, _b, most) => most, group: () => new THREE.Group() });
};
/** Boîte à cet endroit du trajet, décalée de tant vers la droite, dans le sens de la rue. */
const boxAt = (w: Way, s: number, off: number, l: number, half: number): Box => {
  const [ux, uz] = [w.x[s + 1] - w.x[s], w.z[s + 1] - w.z[s]];
  return { x: w.x[s] - uz * off, z: w.z[s] + ux * off, yaw: Math.atan2(-uz, ux), l, w: half };
};

describe('conduite', () => {
  it('il s’arrête au rouge, repart au vert, tient la limite et sa voie, et arrive', () => {
    const w = go(west, south);
    const { v, step } = car(w);
    let color: Color = 'rouge';
    const d = new Driver(w, v, () => ({ light: () => color, cars: [], radar: radarOf([]) }));
    let [t, off] = [0, 0];
    for (; t < 40; t += 1 / 60) step(d.drive(1 / 60), 1 / 60);
    expect(v.speed).toBeLessThan(0.1);
    expect(d.why).toBe('Feu rouge');
    const room = w.crossings[0].line - d.s - 2.1;
    expect(room).toBeGreaterThan(-0.3);
    expect(room).toBeLessThan(2);
    color = 'vert';
    for (; t < 120 && !d.arrived; t += 1 / 60) {
      step(d.drive(1 / 60), 1 / 60);
      off = Math.max(off, Math.abs(d.off));
      expect(v.speed).toBeLessThan((50 / 3.6) * 1.05);
    }
    expect(d.arrived).toBe(true);
    expect(off).toBeLessThan(0.9);
  });

  it('il s’arrête derrière une voiture qui attend, et devant ce qui barre toute la rue', () => {
    const w = go(west, south);
    for (const how of ['voiture', 'mur'] as const) {
      const { v, step } = car(w);
      const radar = radarOf([how === 'mur' ? boxAt(w, 60, 0, 0.3, 7) : boxAt(w, 62, 0, 2.2, 0.9)]);
      const d = new Driver(w, v, () => ({ light: () => 'vert', cars: [], radar }));
      for (let t = 0; t < 16; t += 1 / 60) {
        radar.update(1 / 60, v, 12, false, []);
        step(d.drive(1 / 60), 1 / 60);
      }
      expect(v.speed, how).toBeLessThan(0.2);
      const gap = Math.hypot(w.x[60] - v.ch.pos.x, w.z[60] - v.ch.pos.z) - 2.1;
      expect(gap, how).toBeGreaterThan(0.4);
      expect(gap, how).toBeLessThan(9);
    }
  });

  it('il passe à côté de ce qui dépasse sur sa voie, sans y toucher, puis y revient', () => {
    const w = go(west, south);
    for (const off of [1.9, -1.3, 0.2]) {
      const { v, step } = car(w);
      const box = boxAt(w, 62, off, 1.6, 0.5);
      const radar = radarOf([box]);
      const d = new Driver(w, v, () => ({ light: () => 'vert', cars: [], radar }));
      let least = Infinity;
      for (let t = 0; t < 40 && d.s < 95; t += 1 / 60) {
        radar.update(1 / 60, v, 12, false, []);
        step(d.drive(1 / 60), 1 / 60);
        // du flanc de la voiture au flanc de l'obstacle, quand ils sont côte à côte
        if (Math.abs(d.s - 62) < 2.5) least = Math.min(least, Math.abs(d.off - off) - 0.95 - 0.5);
      }
      expect(d.s, `décalé de ${off}`).toBeGreaterThan(94);
      expect(least, `décalé de ${off}`).toBeGreaterThan(0.1);
      expect(Math.abs(d.off), `décalé de ${off}`).toBeLessThan(0.4);
    }
  });

  it('il ne touche ni celui qui coupe sa route, ni celui qui pile devant lui, et ne freine pas pour celui qui vient en face', () => {
    const w = go(west, south);
    const dt = 1 / 60;
    let alone = 0;
    for (const how of ['personne', 'en travers', 'pile', 'en face'] as const) {
      const { v, step } = car(w);
      const at = boxAt(w, how === 'pile' ? 20 : 70, how === 'en travers' ? 68 : how === 'en face' ? -3.6 : 0, 2.2, 0.9);
      // en travers : elle arrive de la droite, et sera sur le trajet au même moment que lui
      if (how === 'en travers') at.yaw += Math.PI / 2;
      if (how === 'en face') (at.yaw += Math.PI), (at.x = boxAt(w, 105, -3.6, 1, 1).x), (at.z = boxAt(w, 105, -3.6, 1, 1).z);
      const box: Box = { ...at, v: how === 'pile' ? 9 : 8 };
      const radar = radarOf(how === 'personne' ? [] : [box]);
      const d = new Driver(w, v, () => ({ light: () => 'vert', cars: [], radar }), undefined, net);
      let [touched, run] = [false, 0];
      for (let t = 0; t < 12; t += dt) {
        if (how === 'pile' && t > 5) box.v = Math.max(0, box.v! - 8 * dt);
        box.x += Math.cos(box.yaw) * box.v! * dt;
        box.z -= Math.sin(box.yaw) * box.v! * dt;
        radar.update(dt, v, 12, false, []);
        step(d.drive(dt), dt);
        const { pos, fwd } = v.ch;
        touched ||= overlap({ x: pos.x, z: pos.z, fx: fwd.x, fz: fwd.z, long: 2.15, wide: 0.95 }, { x: box.x, z: box.z, fx: Math.cos(box.yaw), fz: -Math.sin(box.yaw), long: box.l, wide: box.w });
        if (t < 8) run = d.s;
      }
      if (how === 'personne') {
        alone = run;
        continue;
      }
      expect(touched, how).toBe(false);
      if (how === 'en face') expect(run, how).toBeGreaterThan(alone - 2);
      if (how === 'en travers') expect(run, how).toBeLessThan(alone - 2);
      if (how === 'pile') expect(v.speed, how).toBeLessThan(1.2);
    }
  });

  it('une direction lente à répondre ne le fait pas zigzaguer, même à vingt images par seconde', () => {
    const w = go(west, south);
    for (const fps of [60, 20]) {
      const helm = new Helm();
      let [x, z, yaw, hand, rate, phi, back, side, off] = [w.x[0], w.z[0] + 0.8, Math.atan2(w.z[3] - w.z[0], w.x[3] - w.x[0]) + 0.12, 0, 0, 0, 0, 0, 0];
      for (let t = 0, s = 0, sent = 0; t < 12; t += 1 / 240) {
        if (Math.round(t * 240) % (240 / fps) === 0) sent = helm.turn(1 / fps, { x, z, yaw, speed: 9, course: yaw, phi, base: 2.6 }, w, s);
        // un volant qu'il faut lancer, une colonne qui se tord : près d'une demi-seconde de retard
        rate = Math.min(1.1, Math.max(-1.1, rate + (30 * (sent - hand) - 8.5 * rate) / 240));
        hand += rate / 240;
        phi += ((0.6 * hand - phi) * 14) / 240;
        yaw += ((9 * Math.tan(phi)) / 2.6) / 240;
        x += (Math.cos(yaw) * 9) / 240;
        z += (Math.sin(yaw) * 9) / 240;
        s = (x - w.x[0]) / 1;
        if (t > 5) off = Math.max(off, Math.abs(helm.sent));
        const turn = Math.abs(rate) > 0.05 ? Math.sign(rate) : 0;
        if (turn && turn !== side) back++, (side = turn);
      }
      expect(back, `${fps} images par seconde`).toBeLessThan(7);
      expect(off).toBeLessThan(0.12);
    }
  });

  it('un volant qui répond d’un coup, ou lourd, lent et qui colle : il ne sort pas de sa voie dans un tournant', () => {
    const w = go(west, south);
    for (const slow of [0, 1, 2.5]) {
      const helm = new Helm();
      let [x, z, yaw, hand, rate, s, v, worst] = [w.x[0], w.z[0], Math.atan2(w.z[3] - w.z[0], w.x[3] - w.x[0]), 0, 0, 0, 4, 0];
      for (let n = 0, sent = 0; n < 240 * 90 && s < w.n - 12; n++) {
        const phi = 0.58 * hand;
        // au pas, les roues arrière coupent le virage : le milieu de la voiture avance un peu de biais
        const course = yaw + Math.atan(0.5 * Math.tan(phi));
        if (n % 4 === 0) {
          sent = helm.turn(1 / 60, { x, z, yaw, speed: v, course, phi, base: 2.6 }, w, s);
          const q = spot(w, s, x, z);
          s = q.s;
          if (s > 12) worst = Math.max(worst, Math.abs(q.off));
        }
        // un frottement tient le volant tant que l'on ne pousse pas assez ; lancé, il ne dépasse pas un tour et demi par seconde
        if (!slow) hand = sent;
        const push = (90 * (sent - hand)) / (slow || 1) - (15 * rate) / (slow || 1);
        const grip = 1.2 / (slow || 1);
        rate = Math.abs(rate) < 0.004 && Math.abs(push) < grip ? 0 : Math.min(1.3, Math.max(-1.3, rate + (push - grip * Math.sign(rate || push)) / 240));
        hand = Math.min(1, Math.max(-1, hand + rate / 240));
        yaw += ((v * Math.sin(course - yaw)) / 1.3) / 240;
        x += (Math.cos(course) * v) / 240;
        z += (Math.sin(course) * v) / 240;
        v += Math.min(2, Math.max(-4, w.v[Math.min(Math.round(s + v), w.n - 1)] - v)) / 240;
      }
      expect(s, 'il arrive au bout').toBeGreaterThan(w.n - 13);
      expect(worst, `direction ${slow} fois plus lente`).toBeLessThan(0.45);
    }
  });
});

describe('onglets de l’écran de la voiture', () => {
  const [nx, ny] = [80, 46];
  /** Une page en tout petit : un fond, un contenu qui n'est qu'à elle, et six onglets dont le sien est allumé. */
  const page = (k: number, side: 'bas' | 'gauche'): Shot => {
    const data = new Uint8ClampedArray(4 * nx * ny).fill(14);
    const fill = (x0: number, y0: number, w: number, h: number, c: readonly number[]): void => {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) c.forEach((q, i) => (data[4 * (y * nx + x) + i] = q));
    };
    for (let i = 0; i < 3 + k; i++) fill(16 + ((i * 11 + 7 * k) % 52), 2 + ((i * 7 + 5 * k) % 30), 9, 5, [60 + 30 * k, 90, 200 - 25 * k]);
    for (let i = 0; i < 6; i++) {
      const c = i === k ? [77, 166, 255] : [110, 125, 140];
      if (side === 'bas') fill(4 + i * 13, 40, 7, 4, c);
      else fill(3, 2 + i * 7, 7, 4, c);
    }
    return { id: `page${k}`, data };
  };
  it('ils se trouvent en comparant les pages, en bas comme sur un côté ; des pages sans onglets n’en donnent pas', () => {
    for (const side of ['bas', 'gauche'] as const) {
      const s = findStrip([0, 1, 2, 3, 4, 5].map((k) => page(k, side)), nx, ny)!;
      expect(s.side).toBe(side);
      expect(s.cells.map((c) => c.id)).toEqual([0, 1, 2, 3, 4, 5].map((k) => `page${k}`));
      const rest = inside(s);
      expect(side === 'bas' ? rest.h : rest.w).toBeGreaterThan(0.75);
    }
    const plain = [0, 1, 2, 3, 4, 5].map((k) => page(k, 'bas'));
    for (const p of plain) (p.data as Uint8ClampedArray).fill(14, 4 * nx * 38);
    expect(findStrip(plain, nx, ny)).toBe(null);
  });
});

describe('ce que voit le pilote', () => {
  it('le radar suit chaque voiture, même quand la ville change l’ordre de ses listes et prête ses corps à l’une puis à l’autre', () => {
    const tracks = new Tracks();
    const cars = Array.from({ length: 8 }, (_, i) => ({ x: i * 7, z: i % 2 ? 3.5 : 0, v: (i % 2 ? -1 : 1) * (8 + i / 2) }));
    const glimpse = (c: { x: number; z: number }, dx = 0): Glimpse => ({ x: c.x + dx, y: 0, z: c.z, hx: 1, hz: 0, l: 2.2, w: 0.9, h: 1.4, kind: 'voiture' });
    let seed = 3;
    const shuffle = <T>(list: T[]): T[] => list.map((q) => [(seed = (seed * 16807) % 2147483647), q] as const).sort((a, b) => a[0] - b[0]).map((q) => q[1]);
    let ids = new Map<number, number>();
    for (let t = 0; t < 3; t += 0.09) {
      for (const c of cars) c.x += c.v * 0.09;
      // les corps physiques, trois seulement, vont aux premières ; le dessin montre tout le monde, à quelques centimètres près
      tracks.scan(t, [shuffle(cars.slice(Math.floor(t) % 4, (Math.floor(t) % 4) + 3)).map((c) => glimpse(c)), shuffle(cars).map((c) => glimpse(c, 0.25))]);
      if (Math.abs(t - 1.5) < 0.04) ids = new Map([...tracks.all.values()].map((q) => [q.id, Math.hypot(q.vx, q.vz)]));
    }
    expect(tracks.all.size).toBe(8);
    for (const c of cars) {
      const q = [...tracks.all.values()].sort((a, b) => Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z))[0];
      expect(Math.hypot(q.x - c.x, q.z - c.z)).toBeLessThan(0.4);
      expect(q.vx).toBeCloseTo(c.v, 0);
      expect(ids.has(q.id)).toBe(true);
      expect(q.moved).toBe(true);
    }
  });

  it('si la liste du jeu place ses voitures ailleurs que là où il les voit, le radar ne croit que lui', () => {
    const box: Box = { x: 20, z: 3, yaw: 0, l: 2.2, w: 0.9, v: 8 };
    const { v } = car(go(west, south));
    for (const shift of [0, 6]) {
      const radar = radarOf([box]);
      box.x = v.ch.pos.x - 20;
      box.z = v.ch.pos.z + 3;
      for (let t = 0; t < 4; t += 1 / 30) {
        box.x += 8 / 30;
        radar.update(1 / 30, v, 4, false, [{ x: box.x + shift, y: 0, z: box.z, vx: 8, vz: 0, hx: 1, hz: 0, waits: false }]);
      }
      expect(radar.things.filter((q) => q.moved).length, `décalée de ${shift} m`).toBe(1);
      expect(Math.sign(radar.listed)).toBe(shift ? -1 : 1);
    }
  });

  it('la couleur d’un feu se lit sur ses lampes ; éteintes, ou toutes pareilles, elles ne disent rien', () => {
    const tint = { rouge: [1, 0.05, 0.03], orange: [1, 0.6, 0.05], vert: [0.1, 1, 0.4] } as const;
    const shown = (lit: readonly Color[]): Color | null => {
      const m = new THREE.InstancedMesh(new THREE.CircleGeometry(0.1, 6), new THREE.MeshBasicMaterial(), 3);
      const s = signals[2];
      (['rouge', 'orange', 'vert'] as const).forEach((c, i) => {
        m.setMatrixAt(i, new THREE.Matrix4().setPosition(s.x - 2.6 * Math.cos(s.rot), 5.5 + 0.33 * (1 - i), s.z + 2.6 * Math.sin(s.rot)));
        m.setColorAt(i, new THREE.Color(...tint[c]).multiplyScalar(lit.includes(c) ? 1 : 0.05));
      });
      const g = new THREE.Group().add(m);
      g.updateMatrixWorld(true);
      return new Lamps(g, signals).color(2, 1);
    };
    for (const c of ['rouge', 'orange', 'vert'] as const) expect(shown([c])).toBe(c);
    expect(shown([])).toBe(null);
    expect(shown(['rouge', 'vert'])).toBe(null);
  });

  it('les autres voitures se reconnaissent à l’usage, où que le jeu range leur place', () => {
    const run = net.lanes.filter((l) => l.len > 90).slice(0, 8);
    const cars = run.map((l) => ({ color: 3, target: { x: 0, y: 0, z: 0 }, state: { at: { x: l.p[0][0], y: 0, z: l.p[0][2] } } }));
    const o = new Others(() => cars, net, () => null);
    for (let t = 0; t < 4; t += 1 / 60) {
      run.forEach((l, i) => {
        const p = l.point(Math.min(12 * t, l.len));
        Object.assign(cars[i].state.at, { x: p[0], z: p[2] });
      });
      o.update(1 / 60, { x: 75, y: 0, z: 20 });
    }
    expect(o.found).toBe('state.at');
    expect(o.list.length).toBeGreaterThan(3);
    for (const c of o.list) expect(Math.hypot(c.vx, c.vz)).toBeCloseTo(12, 0);
  });
});
