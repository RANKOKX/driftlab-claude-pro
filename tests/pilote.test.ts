import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Driver, type Color, type Other } from '../src/pilot/driver';
import { Lamps } from '../src/pilot/lamps';
import { Others } from '../src/pilot/others';
import { findRoute, trace, type Way } from '../src/pilot/route';
import { Network, type Lane, type Signal } from '../src/pilot/survey';
import type { Vehicle } from '../src/sim/vehicle';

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
  const r = findRoute(net, { lane: from, t: 10 }, [{ lane: to, t: to.len - 30, extra: 0 }])!;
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

  it('une arrivée hors d’atteinte est refusée', () => {
    const wrong = net.lanes.find((l) => !l.entries)!;
    expect(findRoute(net, { lane: south, t: 5 }, [{ lane: wrong, t: 5, extra: 0 }])).toBe(null);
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
    plan: { reach: { front: 2.1, rear: 2.2 } },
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
const still = (w: Way, s: number): Other => ({ x: w.x[s], y: 0, z: w.z[s], vx: 0, vz: 0, hx: w.x[s + 1] - w.x[s], hz: w.z[s + 1] - w.z[s], waits: false });

describe('conduite', () => {
  it('il s’arrête au rouge, repart au vert, tient la limite et sa voie, et arrive', () => {
    const w = go(west, south);
    const { v, step } = car(w);
    let color: Color = 'rouge';
    const d = new Driver(w, v, () => ({ light: () => color, cars: [], clear: (_a, _b, most) => most }));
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

  it('il s’arrête derrière une voiture immobile, et devant un obstacle', () => {
    const w = go(west, south);
    for (const how of ['voiture', 'mur'] as const) {
      const { v, step } = car(w);
      const at = new THREE.Vector3(w.x[60], 0, w.z[60]);
      const clear = (a: THREE.Vector3, _b: THREE.Vector3, most: number): number => (how === 'mur' ? Math.min(most, Math.max(0, Math.hypot(at.x - a.x, at.z - a.z))) : most);
      const d = new Driver(w, v, () => ({ light: () => 'vert', cars: how === 'voiture' ? [still(w, 62)] : [], clear }));
      for (let t = 0; t < 14; t += 1 / 60) step(d.drive(1 / 60), 1 / 60);
      expect(v.speed, how).toBeLessThan(0.2);
      const gap = Math.hypot(at.x - v.ch.pos.x, at.z - v.ch.pos.z) - 2.1;
      expect(gap, how).toBeGreaterThan(0.4);
      expect(gap, how).toBeLessThan(6);
    }
  });
});

describe('ce que voit le pilote', () => {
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
