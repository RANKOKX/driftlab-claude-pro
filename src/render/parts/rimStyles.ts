import * as THREE from 'three';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import type { RimStyle } from '../../garage/parts';
import { along, cyl, mendNormals, merge, setUV, tubeBetween, v3 } from '../geo';
import { buildRim, type RimParts } from './wheelParts';

const TAU = Math.PI * 2;
type G = THREE.BufferGeometry;
type P = [number, number];

const polar = (r: number, a: number): P => [r * Math.cos(a), r * Math.sin(a)];

/**
 * Voile d'une jante : une silhouette à plat, épaissie, puis galbée comme une vraie jante (la face de montage est en retrait de la lèvre).
 * Chaque style n'est décrit que par le contour d'une branche.
 */
export function buildRimStyle(style: RimStyle, inches: number, width: number): RimParts {
  const base = buildRim(inches, width);
  if (style === 'dix') return base;
  const rr = (inches * 0.0254) / 2;
  const R = rr - 0.0035;
  const hw = width / 2;
  const depth = (r: number): number => {
    const t = Math.min(Math.max((r - 0.04) / (R * 0.88 - 0.04), 0), 1);
    return 0.033 + (hw - 0.015 - 0.033) * t * t;
  };
  const dish = (g: G, k = 1): G => {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + depth(Math.hypot(p.getX(i), p.getY(i))) * k + (1 - k) * 0.033);
    g.computeVertexNormals();
    return g;
  };
  /** Grand disque plein, galbé selon `z(rayon)` : assez de sommets pour suivre la courbe, et les normales exactes de cette courbe. */
  const fine = (g: G, z: (r: number) => number): G => {
    const q = new TessellateModifier(0.026, 8).modify(g.index ? g.toNonIndexed() : g);
    q.deleteAttribute('uv');
    q.computeVertexNormals();
    const p = q.getAttribute('position') as THREE.BufferAttribute;
    const n = q.getAttribute('normal') as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      const [x, y] = [p.getX(i), p.getY(i)];
      const r = Math.hypot(x, y);
      p.setZ(i, p.getZ(i) + z(r));
      const side = Math.sign(n.getZ(i));
      if (Math.abs(n.getZ(i)) < 0.8 || r < 1e-4) continue;
      const slope = (z(r + 5e-4) - z(r - 5e-4)) / 1e-3;
      v.set((-slope * x) / r, (-slope * y) / r, 1).normalize().multiplyScalar(side);
      n.setXYZ(i, v.x, v.y, v.z);
    }
    return q;
  };
  const plate = (shape: THREE.Shape, t = 0.014, bevel = 0.0026, curve = 5): G => new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: curve });
  const poly = (pts: P[]): THREE.Shape => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const fan = (one: G, n: number, a0 = 0): G => merge(Array.from({ length: n }, (_, k) => one.clone().rotateZ(a0 + (k * TAU) / n)));
  /** Branche droite ou inclinée entre deux rayons, subdivisée pour suivre le galbe. */
  const bar = (r0: number, a0: number, w0: number, r1: number, a1: number, w1: number, t = 0.013, n = 8): G => {
    const left: P[] = [];
    const right: P[] = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const [x0, y0] = polar(r0, a0);
      const [x1, y1] = polar(r1, a1);
      const x = x0 + (x1 - x0) * u;
      const y = y0 + (y1 - y0) * u;
      const L = Math.hypot(x1 - x0, y1 - y0);
      const nx = -(y1 - y0) / L;
      const ny = (x1 - x0) / L;
      const w = (w0 + (w1 - w0) * u) / 2;
      left.push([x + nx * w, y + ny * w]);
      right.push([x - nx * w, y - ny * w]);
    }
    return plate(poly([...right, ...left.reverse()]), t, 0.0022);
  };
  const hub = (r: number, t = 0.014): G => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r, 0, TAU, false);
    return plate(s, t, 0.002, 30);
  };
  let spokes: G;
  let hardware = base.hardware;
  switch (style) {
    case 'cinq': {
      const pts: P[] = [[0.045, -0.028], [0.1, -0.031], [0.15, -0.033]];
      for (let i = 0; i <= 4; i++) pts.push(polar(R, -0.235 + (0.47 * i) / 4));
      pts.push([0.15, 0.033], [0.1, 0.031], [0.045, 0.028]);
      const s = poly(pts);
      const h = new THREE.Path([[0.13, -0.007], [R * 0.93, -0.017], [R * 0.93, 0.017], [0.13, 0.007]].map(([x, y]) => new THREE.Vector2(x, y)));
      s.holes.push(h);
      spokes = merge([fan(dish(plate(s, 0.016)), 5), dish(hub(0.07))]);
      break;
    }
    case 'cinqdouble':
      spokes = merge([fan(dish(merge([bar(0.052, 0.3, 0.017, R, 0.19, 0.022), bar(0.052, -0.3, 0.017, R, -0.19, 0.022)])), 5), dish(hub(0.066))]);
      break;
    case 'multi':
      spokes = merge([fan(dish(merge([bar(0.055, 0.1, 0.0095, R, 0.02, 0.0105), bar(0.055, -0.1, 0.0095, R, 0.27, 0.0105, 0.01)])), 11), dish(hub(0.066))]);
      break;
    case 'turbine': {
      const a: P[] = [];
      const b: P[] = [];
      for (let i = 0; i <= 10; i++) {
        const u = i / 10;
        const r = 0.055 + (R - 0.055) * u;
        a.push(polar(r, 0.5 * u * u));
        b.push(polar(r, 0.5 * u * u + 0.2 + 0.26 * u));
      }
      const one = plate(poly([...a, ...b.reverse()]), 0.008, 0.0022);
      const p = one.getAttribute('position') as THREE.BufferAttribute;
      // chaque pale est inclinée : son bord d'attaque avance de 2 cm
      for (let i = 0; i < p.count; i++) {
        const r = Math.hypot(p.getX(i), p.getY(i));
        const u = Math.max((r - 0.055) / (R - 0.055), 0);
        const th = Math.atan2(p.getY(i), p.getX(i)) - 0.5 * u * u;
        p.setZ(i, p.getZ(i) - 0.02 * u * Math.min(Math.max(th / 0.46, 0), 1));
      }
      spokes = merge([fan(dish(one), 10), dish(hub(0.07))]);
      break;
    }
    case 'croise':
      spokes = merge([fan(dish(merge([bar(0.058, 0, 0.0095, R, 0.4, 0.011), bar(0.058, 0, 0.0095, R, -0.4, 0.011, 0.0118)])), 12), dish(hub(0.068))]);
      break;
    case 'etoile':
      spokes = merge([fan(dish(merge([bar(0.05, 0, 0.026, R * 0.62, 0, 0.022, 0.015), bar(R * 0.58, 0.02, 0.018, R, 0.27, 0.021, 0.0145), bar(R * 0.58, -0.02, 0.018, R, -0.27, 0.021, 0.014)])), 6), dish(hub(0.066))]);
      break;
    case 'blade': {
      const pts: P[] = [polar(0.05, -0.42), polar(0.11, -0.2)];
      for (let i = 0; i <= 4; i++) pts.push(polar(R, 0.08 + (0.42 * i) / 4));
      pts.push(polar(R * 0.72, 0.16), polar(0.1, 0.22), polar(0.05, 0.42));
      spokes = merge([fan(dish(plate(poly(pts), 0.013, 0.0032)), 7), dish(hub(0.066))]);
      break;
    }
    case 'course':
      spokes = merge([fan(dish(merge([bar(0.05, 0, 0.018, R * 0.7, 0, 0.0125, 0.02), bar(R * 0.66, 0, 0.0125, R, 0.12, 0.014, 0.017), bar(R * 0.66, 0, 0.0125, R, -0.12, 0.014, 0.0165)])), 10), dish(hub(0.058, 0.02))]);
      hardware = setUV(merge([along(new THREE.CylinderGeometry(0.033, 0.033, 0.036, 6), 'z').translate(0, 0, 0.066), along(new THREE.CylinderGeometry(0.021, 0.024, 0.02, 28), 'z').translate(0, 0, 0.09), along(new THREE.CylinderGeometry(0.0035, 0.0035, 0.03, 8), 'z').translate(0, rr - 0.012, hw * 0.75)]), 6);
      break;
    case 'monobloc': {
      const pts: P[] = [[0.045, -0.024], [0.12, -0.022]];
      for (let i = 0; i <= 3; i++) pts.push(polar(R, -0.34 + (0.14 * i) / 3));
      pts.push([R * 0.62, 0]);
      for (let i = 0; i <= 3; i++) pts.push(polar(R, 0.2 + (0.14 * i) / 3));
      pts.push([0.12, 0.022], [0.045, 0.024]);
      spokes = merge([fan(dish(plate(poly(pts), 0.02, 0.005)), 6), dish(hub(0.066))]);
      break;
    }
    case 'aero': {
      const s = new THREE.Shape();
      s.absarc(0, 0, R, 0, TAU, false);
      for (let k = 0; k < 6; k++) {
        const a = (k * TAU) / 6;
        const pts: P[] = [polar(R * 0.93, a), polar(R * 0.93, a + 0.16), polar(R * 0.62, a + 0.42), polar(R * 0.55, a + 0.36), polar(R * 0.8, a + 0.08)];
        s.holes.push(new THREE.Path(pts.map(([x, y]) => new THREE.Vector2(x, y)).reverse()));
      }
      spokes = merge([fine(plate(s, 0.007, 0.0015, 64), (r) => {
        const t = Math.min(Math.max((r - 0.04) / (R * 0.94 - 0.04), 0), 1);
        return 0.033 + (hw - 0.05) * t * t * (3 - 2 * t);
      }), hub(0.05, 0.01).translate(0, 0, 0.04)]);
      break;
    }
    case 'toile':
      spokes = merge([fan(dish(bar(0.08, 0, 0.0075, R, 0, 0.0085, 0.016)), 32), dish(hub(0.088)), dish(ringPlate(R * 0.93, R, 0.01))]);
      break;
    case 'classique': {
      const list: G[] = [];
      const n = 24;
      for (let k = 0; k < n; k++) {
        const a = (k * TAU) / n;
        for (const [s, z0, z1, off] of [[1, 0.062, hw * 0.1, 0.32], [-1, 0.062, hw * 0.1, 0.32], [1, 0.0, hw * 0.55, 0.22]] as const) list.push(tubeBetween(v3(...polar(0.036, a), z0), v3(...polar(rr - 0.024, a + s * off), z1), 0.0021, 6));
      }
      list.push(cyl(0.038, 0.08, 'z', 28).translate(0, 0, 0.025));
      spokes = merge(list);
      const spin = merge([0, 1, 2].map((k) => tubeBetween(v3(0, 0, 0.078), v3(...polar(0.055, (k * TAU) / 3), 0.084), 0.008, 10, 0.006)));
      hardware = setUV(merge([along(new THREE.CylinderGeometry(0.02, 0.03, 0.03, 28), 'z').translate(0, 0, 0.075), spin, along(new THREE.CylinderGeometry(0.0035, 0.0035, 0.03, 8), 'z').translate(0, rr - 0.012, hw * 0.75)]), 6);
      break;
    }
    case 'acier': {
      const s = new THREE.Shape();
      s.absarc(0, 0, R, 0, TAU, false);
      for (let k = 0; k < 10; k++) {
        const h = new THREE.Path();
        const [x, y] = polar(R * 0.72, (k * TAU) / 10);
        h.absarc(x, y, R * 0.085, 0, TAU, true);
        s.holes.push(h);
      }
      const g = fine(plate(s, 0.006, 0.0015, 40), (d) => {
        const r = d / R;
        return 0.036 + 0.026 * Math.exp(-(((r - 0.52) / 0.16) ** 2)) - 0.012 * Math.max(0, r - 0.7) + (hw - 0.05) * 0.25 * r * r;
      });
      spokes = merge([g]);
      break;
    }
    default:
      spokes = base.spokes;
  }
  return { barrel: base.barrel, spokes: setUV(mendNormals(spokes), 2), hardware };
}

function ringPlate(r0: number, r1: number, t: number): G {
  const s = new THREE.Shape();
  s.absarc(0, 0, r1, 0, TAU, false);
  const h = new THREE.Path();
  h.absarc(0, 0, r0, 0, TAU, true);
  s.holes.push(h);
  return new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 48 });
}
