import * as THREE from 'three';
import { clamp, smoothstep } from '../sim/math';
import type { Design, PartId } from './build';
import type { BodySurface, Vtx } from './surface';

/** Matières de l'habitacle. */
export type InMat = 'filet' | 'couture' | 'sangle' | 'coque' | 'cuir' | 'accent' | 'moquette' | 'plafond' | 'plastique' | 'bac';
export interface InPiece {
  mat: InMat;
  part: PartId;
  side: -1 | 0 | 1;
  geo: THREE.BufferGeometry;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Coussin garni : bords ronds, flancs relevés qui tiennent le corps, creux au milieu. Largeur le long de Z, hauteur le long de Y, épaisseur X. */
function pad(w: number, h: number, t: number, bolster: number, taper = 1, seg = 14): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 3, seg + 4, seg + 4);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const s = p.getX(i); // −0,5 dos … 0,5 face
    const v = p.getY(i) * 2;
    const u = p.getZ(i) * 2;
    // coins ronds : le carré devient une superellipse
    const n = 5;
    const r = Math.max(Math.abs(u), Math.abs(v));
    const k = r > 1e-6 ? r / Math.pow(Math.abs(u) ** n + Math.abs(v) ** n, 1 / n) : 1;
    const U = u * k;
    const V = v * k;
    const edge = Math.pow(Math.max(Math.abs(U), Math.abs(V)), 7);
    const face = t * (1 - 0.55 * edge) + bolster * smoothstep(0.5, 0.86, Math.abs(U)) * (1 - 0.7 * smoothstep(0.86, 1, Math.abs(U))) * (1 - 0.5 * smoothstep(0.5, 1, V));
    const x = s > 0 ? face * (s * 2) : t * 0.35 * (s * 2) * (1 - 0.6 * edge);
    p.setXYZ(i, x, (V * h) / 2, ((U * w) / 2) * lerp(1, taper, (V + 1) / 2));
  }
  g.computeVertexNormals();
  return g;
}

/** Grille de points en surface, avec normales calculées. */
function sheet(rows: THREE.Vector3[][], flip = false): THREE.BufferGeometry {
  const m = rows[0].length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  rows.forEach((r, j) => r.forEach((q, i) => (pos.push(q.x, q.y, q.z), uv.push(q.x * 2 + q.z * 2, q.y * 2 + q.z), j < rows.length - 1 && i < m - 1 && (flip ? idx.push(j * m + i, (j + 1) * m + i, j * m + i + 1, j * m + i + 1, (j + 1) * m + i, (j + 1) * m + i + 1) : idx.push(j * m + i, j * m + i + 1, (j + 1) * m + i, j * m + i + 1, (j + 1) * m + i + 1, (j + 1) * m + i)))));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const mirror = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const o = g.clone();
  const p = o.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setZ(i, -p.getZ(i));
  const ix = o.index ? Array.from(o.index.array) : Array.from({ length: p.count }, (_, i) => i);
  for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]];
  o.setIndex(ix);
  o.computeVertexNormals();
  return o;
};

export interface InteriorInput {
  design: Design;
  surface: BodySurface;
  /** Œil du conducteur et avant de la planche de bord, repère de dessin. */
  eye: [number, number, number];
  dash: { x: number; top: number; half: number };
  floor: number;
  /** Tunnel central : arbre de transmission ou batterie. */
  tunnel: boolean;
  /** Baquets et harnais ; banquette arrière ; habitacle de course : tôle nue, un seul siège. */
  bucket?: boolean;
  /** Filets de LED le long des portières. */
  led?: boolean;
  rear?: boolean;
  bare?: boolean;
}

/** Sièges, contre-portes, plancher, ciel de toit et bacs de coffre, taillés à la forme intérieure de cette carrosserie. */
export function buildInterior(o: InteriorInput): InPiece[] {
  const { design: d, surface: S, eye, dash, floor } = o;
  const s = S.s;
  const out: InPiece[] = [];
  const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
  const add = (mat: InMat, geo: THREE.BufferGeometry, part: PartId = 'caisse', side: -1 | 0 | 1 = 0): void => void out.push({ mat, geo, part, side });
  const both = (mat: InMat, geo: THREE.BufferGeometry, part: PartId = 'caisse'): void => {
    add(mat, geo, part, 1);
    add(mat, mirror(geo), part, -1);
  };
  const open = d.rear === 'cabriolet';
  const bed = d.rear === 'benne';
  const mid = d.engine === 'central';
  const zs = Math.abs(eye[2]);

  // ---------------------------------------------------------------- sièges
  const seat = (x: number, y: number, z: number, w: number, k: number, lean: number, head: boolean): void => {
    const back = 0.6 * k;
    const place = (g: THREE.BufferGeometry, m: InMat): void => add(m, g.translate(x, y, z));
    // assise : face vers le haut
    place(pad(w, 0.5 * k, 0.085, 0.045).rotateZ(Math.PI / 2).rotateZ(0.13).translate(0.02, 0.07, 0), 'cuir');
    place(pad(w * 0.52, 0.44 * k, 0.018, 0).rotateZ(Math.PI / 2).rotateZ(0.13).translate(0.02, 0.142, 0), 'accent');
    // dossier
    const tilt = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.rotateZ(lean).translate(-0.27 * k, 0.1, 0);
    place(tilt(pad(w * 1.02, back, 0.075, 0.055, 0.86).translate(0, back / 2, 0)), 'cuir');
    place(tilt(pad(w * 0.5, back * 0.84, 0.018, 0, 0.9).translate(0.066, back / 2, 0)), 'accent');
    if (head) {
      place(tilt(pad(w * 0.5, 0.17, 0.07, 0, 0.9, 8).translate(0.0, back + 0.12, 0)), 'cuir');
      for (const q of [-0.05, 0.05]) place(tilt(new THREE.CylinderGeometry(0.006, 0.006, 0.1, 8).toNonIndexed().translate(0, back + 0.02, q)), 'plastique');
    }
    // embase
    place(new THREE.BoxGeometry(0.42 * k, Math.max(y - floor + 0.02, 0.03), w * 0.86).translate(0.02, -Math.max(y - floor + 0.02, 0.03) / 2 + 0.02, 0), 'plastique');
  };
  const hip = eye[1] - 0.74;
  const seatY = Math.max(hip, floor + 0.04);
  const width = clamp(0.5 * (zs / 0.36), 0.44, 0.56);
  /** Siège baquet : une coque d'un seul tenant, joues hautes, passages de sangles, harnais à quatre points. */
  const bucket = (x: number, y: number, z: number): void => {
    const place = (g: THREE.BufferGeometry, m: InMat): void => add(m, g.translate(x, y, z));
    const lean = 0.3;
    const tilt = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.rotateZ(lean).translate(-0.25, 0.07, 0);
    place(pad(width * 0.98, 0.5, 0.06, 0.1).rotateZ(Math.PI / 2).rotateZ(0.2).translate(0.02, 0.05, 0), 'cuir');
    place(pad(width * 0.5, 0.42, 0.02, 0).rotateZ(Math.PI / 2).rotateZ(0.2).translate(0.02, 0.108, 0), 'accent');
    place(tilt(pad(width, 0.66, 0.05, 0.11, 0.94).translate(0, 0.33, 0)), 'cuir');
    place(tilt(pad(width * 0.48, 0.5, 0.02, 0, 0.9).translate(0.05, 0.3, 0)), 'accent');
    place(tilt(pad(width * 0.62, 0.3, 0.05, 0.05, 0.8).translate(0.0, 0.75, 0)), 'cuir');
    place(tilt(pad(width * 1.05, 0.96, 0.03, 0.01, 0.72).translate(-0.045, 0.43, 0)), 'coque');
    for (const e of [-1, 1]) {
      place(tilt(new THREE.BoxGeometry(0.012, 0.1, 0.05).toNonIndexed().translate(0.045, 0.62, e * 0.085)), 'coque');
      // bretelles, puis sangles ventrales
      place(tilt(new THREE.BoxGeometry(0.006, 0.56, 0.046).toNonIndexed().rotateX(e * 0.06).translate(0.085, 0.36, e * 0.075)), 'sangle');
      place(new THREE.BoxGeometry(0.05, 0.006, 0.24).toNonIndexed().rotateX(-e * 0.35).translate(-0.08, 0.17, e * 0.13), 'sangle');
    }
    place(new THREE.CylinderGeometry(0.032, 0.032, 0.014, 18).toNonIndexed().rotateZ(0.2).translate(-0.08, 0.19, 0), 'plastique');
    for (const e of [-1, 1]) place(tilt(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(0.03, 0.02, e * width * 0.27), V(0.056, 0.3, e * width * 0.25), V(0.05, 0.56, e * width * 0.22)]), 18, 0.0022, 5).toNonIndexed()), 'couture');
    place(new THREE.BoxGeometry(0.42, Math.max(y - floor + 0.02, 0.03), width * 0.8).toNonIndexed().translate(0.02, -Math.max(y - floor + 0.02, 0.03) / 2 + 0.01, 0), 'plastique');
  };
  for (const z of o.bare ? [-zs] : [-zs, zs]) {
    if (o.bucket || o.bare) bucket(eye[0] - 0.08, seatY, z);
    else {
      seat(eye[0] - 0.06, seatY, z, width, 1, 0.24, true);
      // surpiqûres : deux coutures le long du dossier et de l'assise
      for (const e of [-1, 1]) {
        const w = width * 0.27;
        add('couture', new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(0.075, 0.05, e * w), V(0.09, 0.3, e * w), V(0.075, 0.56, e * w * 0.95)]), 18, 0.0021, 5).toNonIndexed().rotateZ(0.24).translate(-0.27, 0.1, 0).translate(eye[0] - 0.06, seatY, z));
        add('couture', new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(-0.2, 0.128, e * w), V(0.02, 0.158, e * w), V(0.23, 0.182, e * w)]), 14, 0.0021, 5).toNonIndexed().translate(eye[0] - 0.06, seatY, z));
      }
    }
  }
  // places arrière : autant que la carrosserie en laisse
  const seatBack = eye[0] - 0.42;
  const rearLimit = mid ? 0 : bed ? s.back + 0.24 : Math.max(-s.wb + 0.42, (open ? s.back : s.roofEnd) + (d.rear === 'hayon' ? 0.62 : 0.36));
  const legs = seatBack - rearLimit;
  let lastRow = seatBack;
  if (!mid && legs > 0.42 && o.rear !== false) {
    const rows = legs > 1.75 ? 2 : 1;
    for (let r = 0; r < rows; r++) {
      const x = rows === 2 && r === 0 ? seatBack - 0.95 : Math.max(rearLimit + 0.24, seatBack - (rows === 2 ? 9 : 0.98)) + 0.06;
      const room = (open ? s.H : S.roofY(clamp(x - 0.25, s.roofEnd, s.header))) - 0.16;
      const y = Math.min(seatY + 0.02, room - 0.86);
      const k = clamp((room - y) / 0.95, 0.72, 1);
      const back = x + (x > -s.wb + 0.55 ? 0 : 0.04);
      if (d.doors === 4) {
        for (const z of [-zs * 1.02, zs * 1.02]) seat(back, y, z, width * 1.12, k, 0.3, true);
        seat(back, y, 0, width * 0.62, k * 0.94, 0.3, false);
      } else for (const z of [-zs * 0.92, zs * 0.92]) seat(back, y, z, width * 0.88, k * 0.86, 0.36, false);
      lastRow = Math.min(lastRow, back - 0.42);
    }
  }

  // ---------------------------------------------------------------- flancs : contre-portes et garnitures arrière
  const lower = S.lower;
  const inner = (x: number, y: number, off: number): THREE.Vector3 => {
    let best: Vtx = lower.p[lower.cols * (lower.rows >> 1) + (lower.cols >> 1)];
    let bd = Infinity;
    for (let j = 0; j < lower.rows; j++) {
      const q = lower.p[j * lower.cols + (lower.cols >> 1)];
      const e = Math.abs(q.y - y);
      if (e < bd) {
        bd = e;
        best = q;
        bestRow = j;
      }
    }
    let z = best.z;
    let dx = Infinity;
    for (let i = 6; i < lower.cols - 6; i++) {
      const q = lower.p[bestRow * lower.cols + i];
      const e = Math.abs(q.x - x);
      if (e < dx && Math.abs(q.nz) > 0.4) [dx, z] = [e, q.z];
    }
    return V(x, y, z - off);
  };
  let bestRow = 0;
  const card = (x0: number, x1: number, part: PartId, door: boolean): void => {
    const yb = s.gc + 0.13;
    // les passages de roue mordent dans l'habitacle : la garniture les contourne, d'un pli net
    const wells = ([[0, s.archF, s.rF], [-s.wb, s.archR, s.rR]] as const).map(([x, Ra, R]) => ({ x, half: Ra + 0.043, top: R + Math.min(1, (S.topY(x, S.half - 0.4, S.edgeAt(x)) - 0.035 - R) / (Ra + 0.03)) * (Ra + 0.03) + 0.075 }));
    const xs = Array.from({ length: 13 }, (_, i) => lerp(x0, x1, i / 12));
    for (const w of wells) for (const e of [-1, 1]) for (const q of [-0.003, 0.003]) {
      const x = w.x + e * (w.half + q);
      if (x < x0 - 0.004 && x > x1 + 0.004) xs.push(x);
    }
    xs.sort((p, q) => q - p);
    const row = (t: number, off: (t: number) => number): THREE.Vector3[] => xs.map((x) => {
      const yt = S.shoulder(x) - 0.028;
      const p = inner(x, lerp(yb, yt, t), off(t));
      if (wells.some((w) => Math.abs(x - w.x) < w.half && p.y < w.top)) p.z = Math.min(p.z, S.half - 0.6);
      return p;
    });
    const off = (t: number): number => 0.105 - 0.045 * Math.exp(-(((t - 0.52) / 0.16) ** 2)) - 0.03 * smoothstep(0.8, 1, t);
    const grid = (a: number, b: number, k: number): THREE.Vector3[][] => Array.from({ length: k + 1 }, (_, j) => row(lerp(a, b, j / k), off));
    both('plastique', sheet(grid(0, 0.36, 3)), part);
    both(o.bare ? 'coque' : 'accent', sheet(grid(0.36, 0.72, 4)), part);
    both('cuir', sheet(grid(0.72, 1, 4)), part);
    if (o.led && part !== 'caisse') both('filet', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(row(0.725, (t) => off(t) + 0.004).filter((_, i) => i % 2 === 0)), 30, 0.0035, 6).toNonIndexed(), part);
    if (!door) return;
    // accoudoir et poignée
    const c = inner((x0 + x1) / 2, lerp(yb, S.shoulder(x0) - 0.03, 0.56), 0.13);
    const L = Math.min(0.62, (x0 - x1) * 0.55);
    both('cuir', pad(0.075, L, 0.05, 0).rotateZ(Math.PI / 2).translate(c.x, c.y, c.z), part);
    both('plastique', new THREE.CapsuleGeometry(0.011, 0.13, 5, 10).rotateZ(Math.PI / 2 - 0.15).translate(x0 - 0.3, c.y + 0.13, c.z + 0.02), part);
    // haut-parleur
    const h = inner(x0 - 0.2, yb + 0.1, 0.108);
    both('plastique', new THREE.TorusGeometry(0.075, 0.007, 8, 30).translate(h.x, h.y + 0.02, h.z - 0.002), part);
  };
  const hinge = Math.min(s.cowl + 0.03, -(s.archF + 0.075));
  card(hinge - 0.04, d.pillarB + 0.045, 'porte', true);
  // joues : du tablier à la charnière, elles ferment l'habitacle au bout de la planche de bord
  card(Math.max(s.cowl + 0.09, hinge + 0.06), hinge - 0.045, 'caisse', false);
  const cabinEnd = mid ? d.pillarB - 0.12 : bed ? s.back + 0.1 : d.rear === 'hayon' ? S.xr + 0.24 : Math.min(lastRow, rearLimit);
  if (d.doors === 4) {
    const xb = d.rearDoor ?? d.pillarB;
    const xc = Math.max(d.pillarC ?? xb - 0.8, -s.wb + s.archR * 0.35);
    if (xb < d.pillarB - 0.2) card(d.pillarB - 0.045, xb + 0.045, 'caisse', false);
    card(xb - 0.045, xc + 0.06, 'porteAR', true);
    if (xc + 0.02 > cabinEnd + 0.1) card(xc + 0.02, cabinEnd, 'caisse', false);
  } else if (d.pillarB - 0.045 > cabinEnd + 0.1) card(d.pillarB - 0.045, cabinEnd, 'caisse', false);

  // ---------------------------------------------------------------- plancher, tunnel, tablier
  const wall = S.half - Math.max(s.hipF, s.hipR) - s.tuck - 0.09;
  const x0 = s.cowl + 0.02;
  const x1 = mid ? seatBack - 0.06 : cabinEnd;
  const step = Math.max(floor + 0.2, Math.min(s.gc + 0.36, 2 * s.rR));
  // sur l'essieu arrière et dans le coffre, le plancher remonte
  const rise = Math.max(-s.wb + s.archR + 0.12, x1);
  const flat = (a: number, b: number, ya: number, yb: number, z0: number, z1: number): THREE.BufferGeometry => sheet([[V(a, ya, z0), V(a, ya, z1)], [V(b, yb, z0), V(b, yb, z1)]]);
  add('moquette', flat(x0, rise, floor, floor, -wall, wall));
  if (rise > x1 + 0.02) {
    add('moquette', flat(rise, rise, floor, step, -wall, wall));
    add('moquette', flat(rise, x1, step, step, -wall * 0.97, wall * 0.97));
  }
  if (o.tunnel && !mid) {
    const h = 0.17;
    const sec: [number, number][] = [[-0.17, 0], [-0.13, h * 0.86], [-0.08, h], [0.08, h], [0.13, h * 0.86], [0.17, 0]];
    add('moquette', sheet([x0, rise].map((x) => sec.map(([z, y]) => V(x, floor + y, z)))));
  }
  // tablier : du plancher au bas de la planche de bord
  add('moquette', sheet([[V(x0, floor - 0.01, -wall), V(x0, floor - 0.01, wall)], [V(x0 + 0.05, floor + 0.3, -wall), V(x0 + 0.05, floor + 0.3, wall)], [V(x0 + 0.02, dash.top - 0.16, -wall), V(x0 + 0.02, dash.top - 0.16, wall)]], true));
  // planche de bord prolongée jusqu'au pare-brise quand la voiture a l'habitacle avancé
  if (s.cowl + 0.05 > dash.x - 0.05) {
    const e = S.glass;
    const n = 10;
    const zc = (t: number): number => (t * 2 - 1) * dash.half;
    const glassX = (z: number): number => {
      let x = s.cowl;
      for (let i = 0; i < e.cols / 3; i++) if (e.p[i].z <= Math.abs(z)) x = e.p[i].x;
      return x - 0.012;
    };
    const a = Array.from({ length: n + 1 }, (_, i) => V(Math.max(glassX(zc(i / n)), dash.x - 0.06), Math.min(dash.top - 0.012, S.shoulder(s.cowl) + 0.02), zc(i / n)));
    const b = Array.from({ length: n + 1 }, (_, i) => V(dash.x - 0.14, dash.top + 0.004, zc(i / n)));
    add('cuir', sheet([a, b]));
  }
  if (mid || bed) {
    // cloison derrière les sièges (et vitre derrière la tête, déjà dans la carrosserie)
    const x = mid ? seatBack - 0.03 : cabinEnd + 0.02;
    add('moquette', sheet([[V(x + 0.04, floor, -wall), V(x + 0.04, floor, wall)], [V(x - 0.1, s.sh[2] - 0.03, -wall), V(x - 0.1, s.sh[2] - 0.03, wall)]]));
  }
  if (d.rear === 'coffre' && !mid && !open) {
    // tablette sous la lunette et dossier de coffre
    const y = S.shoulder(s.back + 0.1) - 0.03;
    const xa = Math.max(lastRow + 0.02, s.back + 0.12);
    add('cuir', flat(xa, s.back - 0.02, y, y, -wall * 0.86, wall * 0.86));
    add('moquette', sheet([[V(xa + 0.1, step, -wall * 0.9), V(xa + 0.1, step, wall * 0.9)], [V(xa, y, -wall * 0.9), V(xa, y, wall * 0.9)]]));
  }

  // ---------------------------------------------------------------- ciel de toit et montants
  if (!open) {
    const g = S.roof;
    const half: THREE.Vector3[][] = [];
    for (let j = 0; j < g.rows; j += 2) half.push(Array.from({ length: g.cols }, (_, i) => {
      const q = g.p[j * g.cols + i];
      return V(q.x * 1 + (q.x > (s.header + s.roofEnd) / 2 ? -0.02 : 0.02) * (j === 0 ? 1 : 1), q.y - 0.034, Math.max(q.z - 0.02, 0));
    }));
    const ceil = sheet(half); // tourné vers le bas : c'est de l'intérieur qu'on le regarde
    add('plafond', ceil);
    add('plafond', mirror(ceil));
  }

  // ---------------------------------------------------------------- bacs sous les capots
  const tray = (a: number, b: number, w: number, yb: number, top: number, part: PartId): void => {
    if (a - b < 0.25) return;
    const g = new THREE.BoxGeometry(a - b, top - yb, 2 * w, 6, 3, 8);
    const pos = g.getAttribute('position');
    const ix = Array.from(g.index!.array);
    const keep: number[] = [];
    for (let i = 0; i < ix.length; i += 3) if (!(pos.getY(ix[i]) > (top - yb) / 2 - 1e-4 && pos.getY(ix[i + 1]) > (top - yb) / 2 - 1e-4 && pos.getY(ix[i + 2]) > (top - yb) / 2 - 1e-4)) keep.push(ix[i + 1], ix[i], ix[i + 2]);
    g.setIndex(keep);
    g.computeVertexNormals();
    add('bac', g.translate((a + b) / 2, (top + yb) / 2, 0), part);
  };
  const zt = Math.min(d.tail.a[0] + 0.03, 0.6 * S.half) * 0.96;
  if (!mid && (d.rear === 'coffre' || open)) tray(Math.min(s.back - 0.1, cabinEnd - 0.02), S.xr + 0.09, Math.max(zt, 0.42), step, Math.min(S.shoulder(S.xr + 0.2), s.sh[4]) - 0.05, 'caisse');
  if (mid) tray(S.xf - 0.28, Math.max(s.cowl + 0.16, 0.06), 0.4, Math.max(s.gc + 0.1, S.spine(0.3) - 0.42), S.shoulder(S.xf - 0.35) - 0.03, 'caisse');
  return out;
}
