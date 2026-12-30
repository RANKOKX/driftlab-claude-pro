import * as THREE from 'three';
import type { EngineSpec, GearboxSpec } from '../../vehicles/types';
import { box, cyl, flutedShaft, gearGeometry, merge, roundedBox, setUV, tubeBetween, v3 } from '../geo';
import { CYL_PITCH, cylX } from './powertrainParts';

/**
 * Pièces « écorchées » : le bloc, la boîte, la cloche et le pont sont coupés dans leur plan médian (moitié droite retirée, +Z ouvert)
 * et les tranches sont peintes en rouge, comme un moteur pédagogique. Repère moteur : X = axe du vilebrequin, Y = cylindres.
 */
const TAU = Math.PI * 2;
/**
 * Plan de culasse. Piston au point mort haut : couronne à 0,2007 m ; la chambre de combustion dessinée (8,2 mm) est donc le vrai volume mort
 * du calcul (taux de compression 11,5) : on y voit la flamme avancer.
 */
export const DECK = 0.2089;
const BORE_R = 0.0455;
const WALL_Z = -0.11;

/** Rectangle mince dans le plan de coupe (normale +Z). */
const slab = (x0: number, x1: number, y0: number, y1: number, z = 0): THREE.BufferGeometry => box(x1 - x0, y1 - y0, 0.0016, (x0 + x1) / 2, (y0 + y1) / 2, z);

function gearX(teeth: number, module: number, width: number, bore: number, hub = 0): THREE.BufferGeometry {
  const g = gearGeometry(teeth, module, width, bore, hub);
  g.rotateY(Math.PI / 2);
  return g;
}

export interface CutEngine {
  metal: THREE.BufferGeometry;
  cut: THREE.BufferGeometry;
  liner: THREE.BufferGeometry;
  headGlass: THREE.BufferGeometry;
  headMetal: THREE.BufferGeometry;
  pan: THREE.BufferGeometry;
  plenum: THREE.BufferGeometry;
  runners: THREE.BufferGeometry;
  plugs: THREE.BufferGeometry;
  throttleBody: THREE.BufferGeometry;
  throttlePlate: THREE.BufferGeometry;
}

export function buildCutEngine(spec: EngineSpec): CutEngine {
  const n = spec.cylinders;
  const L = n * CYL_PITCH + 0.06;
  const y0 = 0.05;
  // demi-bloc : rectangle (x, z) entaillé d'un demi-alésage par cylindre, extrudé le long de Y
  const s = new THREE.Shape();
  s.moveTo(-L / 2, WALL_Z);
  s.lineTo(L / 2, WALL_Z);
  s.lineTo(L / 2, 0);
  for (let i = 0; i < n; i++) {
    const cx = cylX(i, n);
    s.lineTo(cx + BORE_R, 0);
    s.absarc(cx, 0, BORE_R, 0, -Math.PI, true);
  }
  s.lineTo(-L / 2, 0);
  s.closePath();
  const upper = new THREE.ExtrudeGeometry(s, { depth: DECK - y0, bevelEnabled: false, curveSegments: 22 });
  upper.rotateX(Math.PI / 2);
  upper.translate(0, DECK, 0);

  const metal: THREE.BufferGeometry[] = [upper, box(L, y0 + 0.06, 0.012, 0, (y0 - 0.06) / 2, WALL_Z + 0.006)];
  const cut: THREE.BufferGeometry[] = [];
  // tranches entre alésages
  let xr = L / 2;
  for (let i = 0; i < n; i++) {
    const cx = cylX(i, n);
    cut.push(slab(cx + BORE_R, xr, y0, DECK));
    xr = cx - BORE_R;
  }
  cut.push(slab(-L / 2, xr, y0, DECK));
  // cloisons de paliers du vilebrequin (demi-lunes) et parois d'extrémité
  for (let k = 0; k <= n; k++) {
    const x = (n / 2 - k) * CYL_PITCH;
    const w = new THREE.Shape();
    w.moveTo(WALL_Z + 0.01, -0.06);
    w.lineTo(0, -0.06);
    w.lineTo(0, -0.033);
    w.absarc(0, 0, 0.033, -Math.PI / 2, Math.PI / 2, true);
    w.lineTo(0, y0);
    w.lineTo(WALL_Z + 0.01, y0);
    const g = new THREE.ExtrudeGeometry(w, { depth: 0.012, bevelEnabled: false, curveSegments: 14 });
    g.translate(0, 0, -0.006);
    g.rotateY(-Math.PI / 2); // (z, y, épaisseur) -> (−épaisseur, y, z)
    g.translate(x, 0, 0);
    metal.push(g);
    cut.push(slab(x - 0.006, x + 0.006, -0.06, -0.033), slab(x - 0.006, x + 0.006, 0.033, y0));
  }

  const liner = merge(
    Array.from({ length: n }, (_, i) => new THREE.CylinderGeometry(BORE_R - 0.0008, BORE_R - 0.0008, DECK - y0, 32, 1, true, Math.PI / 2, Math.PI).translate(cylX(i, n), (DECK + y0) / 2, 0)),
  );
  // culasse : dos en aluminium plein (côté admission), reste en verre pour voir soupapes, ressorts et cames
  const headMetal = merge([box(L, 0.1, 0.058, 0, DECK + 0.05, -0.076), box(L, 0.006, 0.105, 0, DECK + 0.003, -0.0525)]);
  const headGlass = merge([roundedBox(L, 0.1, 0.21, 0.01).translate(0, DECK + 0.05, 0), roundedBox(L - 0.03, 0.055, 0.15, 0.014).translate(0, DECK + 0.13, 0)]);
  cut.push(slab(-L / 2, L / 2, DECK, DECK + 0.006));

  // carter d'huile (demi-coque)
  const panShape = new THREE.Shape([
    new THREE.Vector2(-0.12, -0.062),
    new THREE.Vector2(-0.112, -0.062),
    new THREE.Vector2(-0.106, -0.158),
    new THREE.Vector2(0, -0.17),
    new THREE.Vector2(0, -0.178),
    new THREE.Vector2(-0.113, -0.166),
  ]);
  const pan = new THREE.ExtrudeGeometry(panShape, { depth: L - 0.02, bevelEnabled: false });
  pan.translate(0, 0, -(L - 0.02) / 2);
  pan.rotateY(-Math.PI / 2);

  // admission : répartiteur, papillon motorisé en bout, conduits transparents vers chaque cylindre
  const plenumZ = -0.185;
  const py = DECK + 0.09;
  const plenum = merge([cyl(0.045, L * 0.92, 'x', 28).translate(0, py, plenumZ), new THREE.SphereGeometry(0.045, 20, 12).translate(-L * 0.46, py, plenumZ)]);
  const runners = merge(Array.from({ length: n }, (_, i) => new THREE.TubeGeometry(runnerCurve(cylX(i, n)), 14, 0.02, 14, false)));
  const tb = v3(L * 0.46, py, plenumZ);
  const throttleBody = merge([new THREE.CylinderGeometry(0.036, 0.036, 0.11, 28, 1, true).rotateZ(Math.PI / 2).translate(tb.x + 0.055, tb.y, tb.z), cyl(0.05, 0.008, 'x', 28).translate(tb.x + 0.002, tb.y, tb.z), new THREE.TorusGeometry(0.036, 0.004, 8, 28).rotateY(Math.PI / 2).translate(tb.x + 0.11, tb.y, tb.z)]);
  // papillon : disque dont la normale est l'axe X quand il est fermé ; il pivote autour de Y
  const throttlePlate = merge([cyl(0.0345, 0.003, 'x', 28), cyl(0.004, 0.086, 'y', 10)]);

  const plugs = merge(
    Array.from({ length: n }, (_, i) => {
      const x = cylX(i, n);
      return merge([cyl(0.0055, 0.03, 'y', 12).translate(x, DECK + 0.017, 0), cyl(0.008, 0.012, 'y', 6).translate(x, DECK + 0.036, 0), cyl(0.0048, 0.07, 'y', 12).translate(x, DECK + 0.075, 0)]);
    }),
  );
  return {
    metal: setUV(merge(metal), 5),
    cut: setUV(merge(cut), 5),
    liner: setUV(liner, 6),
    headGlass: setUV(headGlass, 5),
    headMetal: setUV(headMetal, 5),
    pan: setUV(merge([pan]), 5),
    plenum: setUV(plenum, 5),
    runners: setUV(runners, 5),
    plugs: setUV(plugs, 8),
    throttleBody: setUV(throttleBody, 6),
    throttlePlate: setUV(throttlePlate, 8),
  };
}

/** Centre du papillon (repère moteur). */
export const throttlePos = (n: number): THREE.Vector3 => v3((n * CYL_PITCH + 0.06) * 0.46 + 0.06, DECK + 0.09, -0.185);

/** Conduit d'admission d'un cylindre : répartiteur → culasse → soupapes. */
export const runnerCurve = (x: number): THREE.CatmullRomCurve3 => new THREE.CatmullRomCurve3([v3(x, DECK + 0.075, -0.185), v3(x, DECK + 0.055, -0.15), v3(x, DECK + 0.042, -0.115), v3(x, DECK + 0.026, -0.06), v3(x, DECK + 0.006, -0.026)]);

/** Conduit d'échappement d'un cylindre jusqu'au collecteur. */
export function exhaustCurve(i: number, n: number): THREE.CatmullRomCurve3 {
  const x = cylX(i, n);
  const c = v3(cylX(n - 1, n) - 0.04, DECK - 0.02, 0.27);
  return new THREE.CatmullRomCurve3([v3(x, DECK + 0.006, 0.026), v3(x, DECK + 0.028, 0.07), v3(x, DECK + 0.03, 0.105), v3(x, DECK + 0.02, 0.15), v3(x * 0.4 + c.x * 0.6, DECK - 0.01, 0.23), c]);
}

export function buildManifold(spec: EngineSpec): THREE.BufferGeometry {
  const n = spec.cylinders;
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const full = exhaustCurve(i, n);
    const c = new THREE.CatmullRomCurve3(full.points.slice(2));
    parts.push(new THREE.TubeGeometry(c, 16, 0.0155, 12, false), box(0.05, 0.046, 0.008, cylX(i, n), DECK + 0.03, 0.109));
  }
  const col = exhaustCurve(0, n).points[5];
  parts.push(new THREE.SphereGeometry(0.028, 16, 10).translate(col.x, col.y, col.z));
  return setUV(merge(parts), 5);
}

// ------------------------------------------------------------------ embrayage
export interface ClutchParts {
  flywheel: THREE.BufferGeometry;
  marks: THREE.BufferGeometry;
  disc: THREE.BufferGeometry;
  discHub: THREE.BufferGeometry;
  plate: THREE.BufferGeometry;
  plateMark: THREE.BufferGeometry;
  spring: THREE.BufferGeometry;
  bearing: THREE.BufferGeometry;
  bell: THREE.BufferGeometry;
}

/** Origine = centre du volant ; X = axe moteur, l'embrayage s'étend vers −X. Des repères de peinture rendent le patinage visible. */
export function buildClutch(): ClutchParts {
  const flywheel = merge([cyl(0.128, 0.022, 'x', 56), gearX(120, 0.00236, 0.014, 0.1245).translate(0.002, 0, 0), cyl(0.05, 0.034, 'x', 24)]);
  const mark = (r0: number, r1: number, x: number): THREE.BufferGeometry => box(0.0016, r1 - r0, 0.016, x, (r0 + r1) / 2, 0);
  const ringShape = (r0: number, r1: number, t: number): THREE.BufferGeometry => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r1, 0, TAU, false);
    const h = new THREE.Path();
    h.absarc(0, 0, r0, 0, TAU, true);
    s.holes.push(h);
    return new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 40 }).translate(0, 0, -t / 2).rotateY(Math.PI / 2);
  };
  const disc = ringShape(0.075, 0.11, 0.008);
  const hub: THREE.BufferGeometry[] = [ringShape(0.02, 0.076, 0.0035), cyl(0.024, 0.026, 'x', 20)];
  for (let k = 0; k < 6; k++) {
    const a = (k * TAU) / 6;
    hub.push(cyl(0.0085, 0.024, 'z', 10).translate(0, 0, 0).rotateX(a + Math.PI / 2).translate(0, Math.cos(a) * 0.048, Math.sin(a) * 0.048));
  }
  const spring: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 16; k++) {
    const a = (k * TAU) / 16;
    spring.push(tubeBetween(v3(0, Math.cos(a) * 0.095, Math.sin(a) * 0.095), v3(-0.018, Math.cos(a) * 0.03, Math.sin(a) * 0.03), 0.0042, 6));
  }
  const bell = merge([new THREE.CylinderGeometry(0.15, 0.17, 0.11, 40, 1, true, Math.PI, Math.PI)]);
  // CylinderGeometry : x = r·sinθ, z = r·cosθ ; après rotation vers X, la moitié conservée est z < 0
  bell.rotateZ(Math.PI / 2);
  return {
    flywheel: setUV(flywheel, 6),
    marks: merge([mark(0.06, 0.124, -0.0118), mark(0.06, 0.124, 0.0118)]),
    disc: setUV(disc, 6),
    discHub: setUV(merge(hub), 6),
    plate: setUV(merge([ringShape(0.07, 0.116, 0.012)]), 6),
    plateMark: mark(0.072, 0.115, -0.0068),
    spring: setUV(merge(spring), 6),
    bearing: setUV(merge([ringShape(0.018, 0.034, 0.014)]), 6),
    bell: setUV(bell, 5),
  };
}

// ------------------------------------------------------------------ boîte
export interface GearboxCut {
  casing: THREE.BufferGeometry;
  cut: THREE.BufferGeometry;
  sleeve: THREE.BufferGeometry;
  sleeveX: number[];
  revCounter: THREE.BufferGeometry;
  revIdler: THREE.BufferGeometry;
  revMain: THREE.BufferGeometry;
  revX: number;
  idlerPos: THREE.Vector3;
  fork: THREE.BufferGeometry;
}

/** Demi-carter de boîte (ouvert à droite), manchons de synchro coulissants et train de marche arrière (3 pignons, comme le vrai). */
export function buildGearboxCut(spec: GearboxSpec, gx: number[], Cd: number): GearboxCut {
  const x0 = -0.02;
  const x1 = -0.56;
  const yT = 0.105;
  const yB = -0.2;
  const t = 0.009;
  const zB = -0.115;
  const len = x0 - x1;
  const xm = (x0 + x1) / 2;
  const casing = merge([
    box(len, yT - yB, t, xm, (yT + yB) / 2, zB),
    box(len, t, -zB, xm, yT, zB / 2),
    box(len, t, -zB, xm, yB, zB / 2),
    ...[x0, x1].flatMap((x) => [box(t, yT - 0.035, -zB, x, (yT + 0.035) / 2, zB / 2), box(t, -0.03 + Cd - 0.03, -zB, x, -Cd / 2, zB / 2), box(t, -Cd - 0.03 - yB, -zB, x, (yB - Cd - 0.03) / 2, zB / 2)]),
    new THREE.CylinderGeometry(0.052, 0.06, 0.16, 28, 1, true, Math.PI, Math.PI).rotateZ(Math.PI / 2).translate(x1 - 0.08, 0, 0),
    ...Array.from({ length: 6 }, (_, k) => box(0.005, yT - yB, 0.012, x0 - 0.05 - k * 0.09, (yT + yB) / 2, zB - 0.008)),
  ]);
  const cut = merge([slab(x1, x0, yT - t / 2, yT + t / 2), slab(x1, x0, yB - t / 2, yB + t / 2), ...[x0, x1].flatMap((x) => [slab(x - t / 2, x + t / 2, 0.035, yT), slab(x - t / 2, x + t / 2, -Cd + 0.03, -0.03), slab(x - t / 2, x + t / 2, yB, -Cd - 0.03)]), slab(x1 - 0.16, x1, 0.052, 0.06), slab(x1 - 0.16, x1, -0.06, -0.052)]);
  const dx = gx[0] - gx[1];
  const sleeveX = gx.filter((_, k) => k % 2 === 0).map((x) => x - dx / 2);
  const sleeve = merge([gearX(36, 0.00245, 0.02, 0.0395), cyl(0.0485, 0.006, 'x', 36)]);
  const fork = merge([box(0.006, 0.055, 0.012, 0, 0.074, 0), cyl(0.006, 0.05, 'x', 10).translate(0, 0.1, 0)]);
  const m = 0.003;
  const [nc, ni, no] = spec.reverse;
  const a = ((nc + ni) * m) / 2;
  const b = ((no + ni) * m) / 2;
  const dy = (a * a - b * b + Cd * Cd) / (2 * Cd);
  const revX = gx[gx.length - 1] - 0.045;
  return {
    casing: setUV(casing, 5),
    cut: setUV(cut, 5),
    sleeve: setUV(sleeve, 8),
    sleeveX,
    revCounter: setUV(gearX(nc, m, 0.018, 0.014), 8),
    revIdler: setUV(merge([gearX(ni, m, 0.018, 0.009), cyl(0.009, 0.05, 'x', 12)]), 8),
    revMain: setUV(gearX(no, m, 0.018, 0.0215), 8),
    revX,
    idlerPos: v3(revX, -Cd + dy, Math.sqrt(Math.max(a * a - dy * dy, 0))),
    fork: setUV(fork, 8),
  };
}

/** Pont : demi-carter inférieur + trompettes (le dessus est retiré pour voir couronne, satellites et planétaires). */
export function buildDiffCut(): { shell: THREE.BufferGeometry; cut: THREE.BufferGeometry } {
  const shell = merge([
    new THREE.SphereGeometry(0.128, 32, 14, 0, TAU, Math.PI / 2, Math.PI / 2).scale(1.05, 1, 1.1),
    new THREE.CylinderGeometry(0.034, 0.034, 0.17, 24, 1, true, 0, TAU).rotateX(Math.PI / 2).translate(0, 0, 0.215),
    new THREE.CylinderGeometry(0.034, 0.034, 0.17, 24, 1, true, 0, TAU).rotateX(Math.PI / 2).translate(0, 0, -0.215),
  ]);
  const rim = new THREE.RingGeometry(0.121, 0.13, 48).rotateX(-Math.PI / 2).scale(1.05, 1, 1.1).translate(0, 0.0008, 0);
  return { shell: setUV(shell, 5), cut: rim };
}

/** Pignon conique à 45° (axe Z, sommet du cône à l'origine) : satellites et planétaires d'un différentiel engrènent à angle droit. */
function bevelGear(teeth: number, h0: number, h1: number, bore: number): THREE.BufferGeometry {
  const ref = h1;
  const w = h1 - h0;
  const g = gearGeometry(teeth, (2 * ref) / teeth, w, bore * 1.25);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const h = (h0 + h1) / 2 + p.getZ(i);
    p.setXYZ(i, (p.getX(i) * h) / ref, (p.getY(i) * h) / ref, h);
  }
  g.computeVertexNormals();
  return merge([g, cyl(bore * 1.9, 0.01, 'z', 18).translate(0, 0, h1 + 0.004)]);
}

/** Intérieur du différentiel : couronne à rayons, cage ouverte, axe des satellites, satellites (axe Y) et planétaires (axe Z) coniques. */
export function buildDiffGears(finalDrive: [number, number], m = 0.0044): { ring: THREE.BufferGeometry; cage: THREE.BufferGeometry; spider: THREE.BufferGeometry; side: THREE.BufferGeometry } {
  const rr = (finalDrive[1] * m) / 2;
  const ring = [gearGeometry(finalDrive[1], m, 0.022, rr - 0.018)];
  for (let k = 0; k < 6; k++) ring.push(box(0.045, 0.011, 0.007, 0.076, 0, -0.012).rotateZ(((k + 0.5) * TAU) / 6));
  const cage: THREE.BufferGeometry[] = [];
  for (const z of [-0.05, 0.05]) {
    const s = new THREE.Shape();
    s.absarc(0, 0, 0.058, 0, TAU, false);
    const h = new THREE.Path();
    h.absarc(0, 0, 0.02, 0, TAU, true);
    s.holes.push(h);
    cage.push(new THREE.ExtrudeGeometry(s, { depth: 0.005, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, z - 0.0025));
  }
  for (const sg of [-1, 1]) cage.push(box(0.008, 0.02, 0.1, sg * 0.053, 0, 0), box(0.014, 0.006, 0.1, 0, sg * 0.055, 0));
  cage.push(cyl(0.0065, 0.112, 'y', 14));
  return {
    ring: setUV(merge(ring), 8),
    cage: setUV(merge(cage), 8),
    spider: setUV(bevelGear(12, 0.02, 0.036, 0.0065).rotateX(-Math.PI / 2), 10),
    side: setUV(bevelGear(12, 0.02, 0.036, 0.013), 10),
  };
}

// ------------------------------------------------------------------ courroies et chaînes
export interface Pulley {
  z: number;
  y: number;
  r: number;
}

/** Trajet fermé d'une courroie tendue autour de poulies (plan z-y, poulies données dans le sens trigonométrique) : points à pas constant. */
export function beltPath(p: Pulley[], step = 0.004): { z: number; y: number; a: number }[] {
  const n = p.length;
  const normal: number[] = [];
  for (let i = 0; i < n; i++) {
    const A = p[i];
    const B = p[(i + 1) % n];
    const phi = Math.atan2(B.y - A.y, B.z - A.z);
    normal.push(phi - Math.acos((A.r - B.r) / Math.hypot(B.z - A.z, B.y - A.y)));
  }
  const raw: { z: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const A = p[i];
    const aIn = normal[(i + n - 1) % n];
    let aOut = normal[i];
    while (aOut < aIn) aOut += TAU;
    const k = Math.max(3, Math.ceil(((aOut - aIn) * A.r) / 0.002));
    for (let j = 0; j <= k; j++) {
      const a = aIn + ((aOut - aIn) * j) / k;
      raw.push({ z: A.z + A.r * Math.cos(a), y: A.y + A.r * Math.sin(a) });
    }
  }
  const len: number[] = [0];
  for (let i = 1; i <= raw.length; i++) len.push(len[i - 1] + Math.hypot(raw[i % raw.length].z - raw[i - 1].z, raw[i % raw.length].y - raw[i - 1].y));
  const total = len[raw.length];
  const count = Math.round(total / step);
  const out: { z: number; y: number; a: number }[] = [];
  let k = 0;
  for (let i = 0; i < count; i++) {
    const s = (i / count) * total;
    while (len[k + 1] < s) k++;
    const u = (s - len[k]) / Math.max(len[k + 1] - len[k], 1e-9);
    const A = raw[k];
    const B = raw[(k + 1) % raw.length];
    out.push({ z: A.z + (B.z - A.z) * u, y: A.y + (B.y - A.y) * u, a: Math.atan2(B.y - A.y, B.z - A.z) });
  }
  return out;
}

export function beltRibbon(path: { z: number; y: number }[], x: number, width: number): THREE.BufferGeometry {
  const n = path.length;
  const pos = new Float32Array((n + 1) * 6);
  for (let i = 0; i <= n; i++) {
    const p = path[i % n];
    pos.set([x - width / 2, p.y, p.z, x + width / 2, p.y, p.z], i * 6);
  }
  const idx: number[] = [];
  for (let i = 0; i < n; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export const sprocket = (teeth: number, r: number, width: number): THREE.BufferGeometry => setUV(gearX(teeth, (2 * r) / teeth, width, 0.006, r * 0.4), 8);

// ------------------------------------------------------------------ électricité
export interface AlternatorParts {
  housing: THREE.BufferGeometry;
  stator: THREE.BufferGeometry;
  windings: THREE.BufferGeometry;
  rotor: THREE.BufferGeometry;
  rotorCoil: THREE.BufferGeometry;
}

/** Alternateur (axe X, origine au centre) : stator bobiné fixe, rotor à griffes et poulie qui tournent. */
export function buildAlternator(pulleyR: number, pulleyX: number): AlternatorParts {
  const housing = merge([new THREE.CylinderGeometry(0.066, 0.066, 0.085, 36, 1, true).rotateZ(Math.PI / 2), cyl(0.066, 0.004, 'x', 36).translate(-0.043, 0, 0), new THREE.TorusGeometry(0.066, 0.0035, 8, 36).rotateY(Math.PI / 2).translate(0.043, 0, 0)]);
  const st: THREE.BufferGeometry[] = [];
  const wi: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 24; k++) {
    const a = (k * TAU) / 24;
    st.push(box(0.03, 0.012, 0.009, 0, 0.055, 0).rotateX(a));
    wi.push(box(0.052, 0.008, 0.0052, 0, 0.05, 0).rotateX(a + TAU / 48));
  }
  for (const x of [-0.026, 0.026]) wi.push(new THREE.TorusGeometry(0.051, 0.005, 8, 40).rotateY(Math.PI / 2).translate(x, 0, 0));
  const ro: THREE.BufferGeometry[] = [cyl(0.0075, 0.09 + Math.abs(pulleyX), 'x', 14).translate(pulleyX / 2, 0, 0), cyl(0.03, 0.006, 'x', 24).translate(-0.017, 0, 0), cyl(0.03, 0.006, 'x', 24).translate(0.017, 0, 0)];
  for (let k = 0; k < 12; k++) {
    const a = (k * TAU) / 12;
    ro.push(box(0.03, 0.007, 0.013, k % 2 ? 0.003 : -0.003, 0.039, 0).rotateX(a));
  }
  ro.push(cyl(pulleyR, 0.018, 'x', 28).translate(pulleyX, 0, 0), cyl(pulleyR * 1.12, 0.002, 'x', 28).translate(pulleyX + 0.01, 0, 0), cyl(pulleyR * 1.12, 0.002, 'x', 28).translate(pulleyX - 0.01, 0, 0), box(0.003, pulleyR, 0.005, pulleyX + 0.012, pulleyR / 2, 0));
  return { housing: setUV(housing, 6), stator: setUV(merge(st), 8), windings: setUV(merge(wi), 8), rotor: setUV(merge(ro), 8), rotorCoil: setUV(cyl(0.032, 0.026, 'x', 28), 10) };
}

export interface StarterParts {
  housing: THREE.BufferGeometry;
  field: THREE.BufferGeometry;
  armature: THREE.BufferGeometry;
  pinion: THREE.BufferGeometry;
  solenoid: THREE.BufferGeometry;
  plunger: THREE.BufferGeometry;
}

/** Démarreur (axe X, origine = position du pignon au repos, corps vers +X) : induit, solénoïde et pignon lanceur coulissant. */
export function buildStarter(): StarterParts {
  const housing = merge([new THREE.CylinderGeometry(0.036, 0.036, 0.125, 30, 1, true).rotateZ(Math.PI / 2).translate(0.085, 0, 0), cyl(0.036, 0.004, 'x', 30).translate(0.148, 0, 0)]);
  const field = merge([0, 1, 2, 3].map((k) => box(0.075, 0.007, 0.026, 0.088, 0.03, 0).rotateX((k * TAU) / 4)));
  const arm: THREE.BufferGeometry[] = [cyl(0.006, 0.17, 'x', 12).translate(0.065, 0, 0), cyl(0.013, 0.022, 'x', 18).translate(0.136, 0, 0)];
  for (let k = 0; k < 12; k++) arm.push(box(0.07, 0.007, 0.006, 0.088, 0.0195, 0).rotateX((k * TAU) / 12));
  arm.push(cyl(0.0165, 0.066, 'x', 18).translate(0.088, 0, 0));
  return {
    housing: setUV(housing, 6),
    field: setUV(field, 8),
    armature: setUV(merge(arm), 8),
    pinion: setUV(merge([gearX(10, 0.00236, 0.014, 0.006), cyl(0.01, 0.012, 'x', 14).translate(0.012, 0, 0)]), 8),
    solenoid: setUV(merge([cyl(0.021, 0.066, 'x', 24).translate(0.09, 0.058, 0), cyl(0.0035, 0.018, 'x', 8).translate(0.13, 0.066, 0.008), cyl(0.0035, 0.018, 'x', 8).translate(0.13, 0.05, -0.008)]), 8),
    plunger: setUV(merge([cyl(0.0075, 0.045, 'x', 12).translate(0.04, 0.058, 0), box(0.006, 0.06, 0.006, 0.018, 0.03, 0)]), 8),
  };
}

export interface BatteryParts {
  shell: THREE.BufferGeometry;
  plates: THREE.BufferGeometry;
  posts: THREE.BufferGeometry;
  capPlus: THREE.BufferGeometry;
  capMinus: THREE.BufferGeometry;
  cell: THREE.BufferGeometry; // hauteur 1 depuis y = 0 : niveau de charge d'un élément
  cellX: number[];
}

/** Batterie 12 V : 6 éléments de 2,1 V en série, bac transparent, niveau de charge lisible. Origine = centre du bac. */
export function buildBattery(): BatteryParts {
  const w = 0.25;
  const h = 0.18;
  const d = 0.17;
  const cellX = Array.from({ length: 6 }, (_, k) => (k - 2.5) * (w / 6));
  const plates: THREE.BufferGeometry[] = [];
  for (const x of cellX) for (let j = -2; j <= 2; j++) plates.push(box(0.0022, h * 0.72, d * 0.86, x + j * 0.0066, -0.012, 0));
  for (let k = 0; k < 5; k++) plates.push(box(w / 6, 0.008, 0.018, (k - 2) * (w / 6), h * 0.4, k % 2 ? 0.05 : -0.05));
  const top = h / 2;
  return {
    shell: roundedBox(w, h, d, 0.008),
    plates: merge(plates),
    posts: merge([cyl(0.009, 0.028, 'y', 16).translate(0.095, top + 0.012, 0.055), cyl(0.009, 0.028, 'y', 16).translate(-0.095, top + 0.012, 0.055)]),
    capPlus: box(0.036, 0.014, 0.034, 0.095, top + 0.02, 0.055),
    capMinus: box(0.036, 0.014, 0.034, -0.095, top + 0.02, 0.055),
    cell: new THREE.BoxGeometry(w / 6 - 0.006, 1, 0.006).translate(0, 0.5, 0),
    cellX,
  };
}
