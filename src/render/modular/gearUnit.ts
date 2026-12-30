import * as THREE from 'three';
import { TAU, clamp, smoothstep } from '../../sim/math';
import type { Vehicle } from '../../sim/vehicle';
import type { GearboxSpec } from '../../vehicles/types';
import type { Focus, System } from '../focus';
import { box, cyl, flutedShaft, gearGeometry, merge, setUV, v3 } from '../geo';
import type { Materials } from '../materials';
import type { VisualClock } from '../mechShared';
import { beltPath, buildClutch, buildDiffCut, buildDiffGears, buildGearboxCut } from '../parts/cutawayParts';
import { buildDifferential, buildGearbox, buildPropshaft, meshPhase } from '../parts/powertrainParts';
import { SHIFT_TRAVEL } from '../shiftGate';
import type { TechMaterials } from '../techMaterials';
import { put } from './engineUnit';

type G = THREE.BufferGeometry;
const TR: System[] = ['transmission'];
const alongX = (teeth: number, module: number, width: number, bore: number, phase = 0, hub = 0): G => {
  const g = gearGeometry(teeth, module, width, bore, hub);
  g.rotateZ(phase);
  return g.rotateY(Math.PI / 2);
};
const ring = (r0: number, r1: number, t: number): G => {
  const s = new THREE.Shape();
  s.absarc(0, 0, r1, 0, TAU, false);
  const h = new THREE.Path();
  h.absarc(0, 0, r0, 0, TAU, true);
  s.holes.push(h);
  return new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 40 }).translate(0, 0, -t / 2).rotateY(Math.PI / 2);
};

export interface Ctx {
  v: Vehicle;
  m: Materials;
  t: TechMaterials;
  focus: Focus;
}

/** Position des tringles, partagée avec le levier : colonne et rangée de la grille. */
export interface Shift {
  col: number;
  row: number;
}

// ================================================================ embrayage ou convertisseur
/** Embrayage à sec (un disque, ou deux pour un double embrayage) ou convertisseur hydraulique, contre le volant moteur. */
export class Coupler {
  private readonly disc = new THREE.Group();
  private readonly plate = new THREE.Group();
  private readonly disc2 = new THREE.Group();
  private readonly bearing: THREE.Mesh | null = null;
  private readonly friction: THREE.MeshStandardMaterial;
  private readonly friction2: THREE.MeshStandardMaterial;
  private readonly oil: THREE.MeshStandardMaterial;
  private readonly turbine = new THREE.Group();
  private readonly stator = new THREE.Group();
  private readonly lock: THREE.Mesh | null = null;
  readonly kind: 'sec' | 'double' | 'hydraulique';

  constructor(private readonly c: Ctx, host: THREE.Group, crank: THREE.Group, fly: number) {
    const { v, m, t, focus } = c;
    const kind = v.gearbox.kind;
    this.kind = v.spec.gearbox.converter ? 'hydraulique' : kind === 'double' ? 'double' : 'sec';
    const cl = buildClutch();
    const s = v.spec.layout?.bell ?? 1;
    const cg = new THREE.Group();
    cg.position.set(fly, 0, 0);
    cg.scale.set(1, s, s);
    host.add(cg);
    const fg = new THREE.Group();
    fg.position.set(fly, 0, 0);
    fg.scale.set(1, s, s);
    crank.add(fg);
    put(cl.flywheel, t.flywheel, fg, focus, ['transmission', 'moteur', 'electricite']);
    put(cl.marks, t.current, fg, focus, TR, true);
    this.friction = t.friction.clone();
    this.friction2 = t.friction.clone();
    this.oil = new THREE.MeshStandardMaterial({ color: 0xc8452a, transparent: true, opacity: 0.55, roughness: 0.25, depthWrite: false, emissive: 0x601408, emissiveIntensity: 0.4 });
    put(cl.bell.scale(1, s, s).translate(fly - 0.03, 0, 0), t.castAlu, host, focus, TR);
    if (this.kind === 'hydraulique') {
      // tore : l'impulseur tourne avec le moteur, la turbine avec la boîte, le réacteur au milieu renvoie l'huile
      const shell = (a: number, b: number): G => new THREE.TorusGeometry(0.076, 0.046, 18, 56).scale(1, 1, 1).rotateY(Math.PI / 2).translate((a + b) / 2, 0, 0);
      put(shell(-0.075, -0.055), t.caseGlass, fg, focus, TR, true, 4);
      const vane = (x: number, tilt: number, n: number, r0: number, r1: number, w: number): G => merge(Array.from({ length: n }, (_, i) => box(w, r1 - r0, 0.0016, x, (r0 + r1) / 2, 0).rotateY(tilt).rotateX((i * TAU) / n)));
      put(setUV(vane(-0.086, 0.35, 26, 0.04, 0.112, 0.026), 6), t.gearIn, fg, focus, TR);
      put(setUV(merge([vane(-0.044, -0.35, 26, 0.04, 0.112, 0.026), cyl(0.026, 0.03, 'x', 20).translate(-0.05, 0, 0), ring(0.024, 0.044, 0.004).translate(-0.034, 0, 0)]), 6), t.sleeve, this.turbine, focus, TR);
      put(setUV(vane(-0.065, 0.9, 15, 0.032, 0.056, 0.016), 6), t.gearFree, this.stator, focus, TR);
      this.lock = put(setUV(ring(0.082, 0.112, 0.005), 6), this.friction, this.turbine, focus, TR);
      this.lock.position.x = -0.026;
      put(new THREE.TorusGeometry(0.076, 0.04, 14, 48).rotateY(Math.PI / 2).translate(-0.065, 0, 0), this.oil, cg, focus, TR, true, 3);
      cg.add(this.turbine, this.stator);
      return;
    }
    put(cl.disc, this.friction, this.disc, focus, TR);
    put(cl.discHub, t.cam, this.disc, focus, TR);
    put(cl.plate, t.pressure, this.plate, focus, TR);
    put(cl.plateMark, t.current, this.plate, focus, TR, true);
    if (this.kind === 'double') {
      put(cl.disc.clone(), this.friction2, this.disc2, focus, TR);
      put(cl.discHub.clone(), t.spider, this.disc2, focus, TR);
      put(setUV(ring(0.07, 0.116, 0.009), 6).translate(-0.024, 0, 0), t.pressure, this.plate, focus, TR);
    }
    const sp = put(cl.spring, t.chain, this.plate, focus, TR);
    sp.position.x = this.kind === 'double' ? -0.034 : -0.008;
    this.bearing = put(cl.bearing, m.chrome, cg, focus, TR);
    cg.add(this.disc, this.plate, this.disc2);
  }

  update(k: VisualClock, crankAngle: number): void {
    const { v } = this.c;
    const hot = smoothstep(160, 560, v.clutch.liningC);
    this.friction.emissive.setRGB(1, 0.18 + 0.3 * hot, 0.02);
    this.friction.emissiveIntensity = hot * 1.8;
    if (this.kind === 'hydraulique') {
      this.turbine.rotation.x = -k.input;
      this.stator.rotation.x = -k.input * 0.35;
      const l = v.gearbox.lockup;
      this.lock!.position.x = -0.026 + 0.008 * l;
      const w = smoothstep(70, 170, v.fluidC);
      this.oil.color.setRGB(0.78, 0.27 - 0.12 * w, 0.17 - 0.1 * w);
      this.oil.emissiveIntensity = 0.25 + 1.4 * w;
      return;
    }
    const eng = v.clutch.engagement();
    const gap = 0.007 * (1 - eng);
    this.disc.position.x = -0.0155 - gap;
    this.disc.rotation.x = -k.input;
    this.plate.position.x = -0.0262 - 2 * gap;
    this.plate.rotation.x = crankAngle;
    this.bearing!.position.x = this.plate.position.x - (this.kind === 'double' ? 0.06 : 0.034) + 0.01 * v.clutch.pedal;
    if (this.kind === 'double') {
      const s = v.gearbox.share ?? 1;
      const other = clamp(1 - s, 0, 1);
      this.disc2.position.x = -0.0398 - 0.005 * (1 - other);
      this.disc2.rotation.x = -k.next;
      this.friction2.emissive.setRGB(1, 0.3, 0.02);
      this.friction2.emissiveIntensity = 1.5 * hot * other;
    }
  }
}

// ================================================================ boîtes
export interface GearView {
  /** Sortie : x du bout de boîte, décalage de l'arbre de sortie (repère moteur), longueur du carter. */
  readonly out: { x: number; y: number; z: number };
  readonly end: number;
  /** Repère du dessus du carter, pour les étiquettes, et abscisse du rapport i. */
  readonly at: (gear: number) => THREE.Vector3;
  readonly sleeveX: number[];
  update(k: VisualClock, s: Shift, real: number): void;
}

/** Carter coupé en deux (moitié droite retirée) autour d'un volume donné. */
function casing(c: Ctx, host: THREE.Group, x0: number, x1: number, yT: number, yB: number, zB: number, holes: [number, number, number][]): void {
  const t = 0.009;
  const len = x0 - x1;
  const xm = (x0 + x1) / 2;
  const parts = [box(len, yT - yB, t, xm, (yT + yB) / 2, zB), box(len, t, -zB, xm, yT, zB / 2), box(len, t, -zB, xm, yB, zB / 2), ...Array.from({ length: Math.max(2, Math.round(len / 0.09)) }, (_, k) => box(0.005, yT - yB, 0.012, x0 - 0.04 - k * 0.09, (yT + yB) / 2, zB - 0.008))];
  for (const x of [x0, x1]) {
    // flasque percé d'un trou par arbre : une plaque derrière l'axe suffit à la lecture
    const s = new THREE.Shape([new THREE.Vector2(zB, yB), new THREE.Vector2(0, yB), new THREE.Vector2(0, yT), new THREE.Vector2(zB, yT)]);
    for (const [y, z, r] of holes) if (z < -r * 0.2) {
      const h = new THREE.Path();
      h.absarc(z, y, r, 0, TAU, true);
      s.holes.push(h);
    }
    parts.push(new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false }).translate(0, 0, -t / 2).rotateY(-Math.PI / 2).scale(1, 1, 1).translate(x, 0, 0));
  }
  put(setUV(merge(parts), 5), c.t.castAlu, host, c.focus, TR);
  put(merge([box(len, t, 0.0016, xm, yT, 0), box(len, t, 0.0016, xm, yB, 0)]), c.t.cut, host, c.focus, TR);
}

/** Boîte à trois arbres (primaire et secondaire alignés, contre-arbre dessous) : manuelle ou séquentielle, moteur en long. */
export class ThreeShaft implements GearView {
  readonly out: { x: number; y: number; z: number };
  readonly end: number;
  readonly sleeveX: number[];
  private readonly input = new THREE.Group();
  private readonly counter = new THREE.Group();
  private readonly main = new THREE.Group();
  private readonly free: THREE.Mesh[] = [];
  private readonly fixed: THREE.Mesh[] = [];
  private readonly stage: THREE.Mesh[] = [];
  private readonly sleeves: THREE.Group[] = [];
  private readonly idler: THREE.Mesh;
  private readonly revMain: THREE.Mesh;
  private readonly revX: number;
  private readonly local: number[];
  private readonly x: number;
  private readonly gx: number[];

  constructor(private readonly c: Ctx, host: THREE.Group, fly: number, start = 0) {
    const { v, m, t, focus } = c;
    const spec = v.spec.gearbox;
    const n = spec.forwardPairs.length;
    const dx = n > 6 ? 0.348 / n : 0.058;
    const gb = buildGearbox(spec, dx);
    const x = (this.x = fly - 0.101 - start);
    this.gx = gb.gearX;
    const g = new THREE.Group();
    g.position.x = x;
    host.add(g);
    const cut = buildGearboxCut(spec, gb.gearX, gb.centerDistance);
    const add = (geo: G, mat: THREE.Material, to: THREE.Object3D = g): THREE.Mesh => put(geo, mat, to, focus, TR);
    add(cut.casing, t.castAlu);
    add(cut.cut, t.cut);
    add(gb.inputShaft, t.prop, this.input);
    if (start) add(setUV(cyl(0.0155, start + 0.02, 'x', 18).translate(start / 2 + 0.05, 0, 0), 6), t.prop, this.input);
    this.stage.push(add(gb.inputGear, t.gearFree, this.input), add(gb.counterInputGear, t.gearIn, this.counter));
    add(gb.counterShaft, t.prop, this.counter);
    for (const q of gb.fixedGears) this.fixed.push(add(q, t.gearIn, this.counter));
    add(gb.mainShaft, t.prop, this.main);
    for (const q of gb.freeGears) this.free.push(add(q, t.gearFree));
    this.local = cut.sleeveX;
    this.sleeveX = cut.sleeveX.map((q) => q + x);
    for (const q of cut.sleeveX) {
      const sg = new THREE.Group();
      sg.position.x = q;
      add(cut.sleeve, t.sleeve, sg);
      add(cut.fork, m.chrome, sg);
      g.add(sg);
      this.sleeves.push(sg);
    }
    const revC = add(cut.revCounter.translate(cut.revX, 0, 0), t.gearIn, this.counter);
    this.revX = cut.revX;
    this.idler = add(cut.revIdler, t.spider);
    this.idler.position.copy(cut.idlerPos);
    this.revMain = add(cut.revMain, t.gearFree);
    this.revMain.position.set(cut.revX, 0, 0);
    this.counter.children.forEach((o) => (o.position.y = o === revC ? 0 : o.position.y + gb.centerDistance));
    this.counter.position.y = -gb.centerDistance;
    g.add(this.input, this.counter, this.main);
    this.out = { x: x - 0.64, y: 0, z: 0 };
    this.end = x - 0.56;
  }

  at = (gear: number): THREE.Vector3 => v3(this.x + (this.gx[clamp(gear, 1, this.gx.length) - 1] ?? -0.1), 0.07, 0);

  update(k: VisualClock, s: Shift): void {
    const { v, t, focus } = this.c;
    const gb = v.gearbox;
    this.input.rotation.x = -k.input;
    this.counter.rotation.x = k.counter;
    this.main.rotation.x = -k.prop;
    this.free.forEach((g, i) => {
      g.rotation.x = -(k.gears[i] ?? 0);
      const lit = gb.gear === i + 1;
      focus.setMaterial(g, lit ? t.gearLit : gb.synchro[i] <= 0 ? t.cut : t.gearFree);
      focus.setMaterial(this.fixed[i], lit ? t.gearLit : t.gearIn);
    });
    focus.setMaterial(this.stage[0], gb.gear !== 0 ? t.gearLit : t.gearFree);
    focus.setMaterial(this.stage[1], gb.gear !== 0 ? t.gearLit : t.gearIn);
    this.sleeves.forEach((q, i) => {
      q.position.x = this.local[i] + (Math.abs(s.col - (i - 1)) < 0.5 ? SHIFT_TRAVEL * s.row : 0);
      q.children[0].rotation.x = -k.prop;
    });
    const [nc, ni, no] = gb.spec.reverse;
    const rev = s.col < -1.4 ? s.row : 0;
    this.idler.position.x = this.revX - 0.021 * (1 - rev);
    this.idler.rotation.x = (-k.counter * nc) / ni;
    this.revMain.rotation.x = gb.gear === -1 ? -k.prop : (k.counter * nc) / no;
    focus.setMaterial(this.idler, gb.gear === -1 ? t.gearLit : t.spider);
  }
}

/**
 * Boîte à deux arbres : pignons fixes sur l'entrée, pignons libres et crabots sur la sortie. C'est celle des tractions, des moteurs centraux
 * et des doubles embrayages ; dans ce dernier cas l'entrée est faite de deux arbres emboîtés, un pour les rapports pairs, un pour les impairs.
 */
export class TwoShaft implements GearView {
  readonly out: { x: number; y: number; z: number };
  readonly end: number;
  readonly sleeveX: number[] = [];
  private readonly a = new THREE.Group();
  private readonly b = new THREE.Group();
  private readonly o = new THREE.Group();
  private readonly free: THREE.Mesh[] = [];
  private readonly fixed: THREE.Mesh[] = [];
  private readonly sleeves: { g: THREE.Group; x: number; pair: [number, number] }[] = [];
  private readonly gearX: number[];
  private readonly angle: number[];
  private readonly dual: boolean;
  private readonly x: number;

  private readonly back: THREE.Group | null = null;

  /**
   * @param off décalage de l'arbre de sortie (y, z) ; `pinion` : pignon d'attaque porté par cet arbre ; `coaxial` : une dernière paire
   * d'engrenages ramène la sortie dans l'axe du moteur, dans le même sens que lui.
   */
  constructor(private readonly c: Ctx, host: THREE.Group, fly: number, private readonly off: [number, number], pinion: G | null, start = 0, coaxial = false) {
    const { v, m, t, focus } = c;
    const spec = v.spec.gearbox;
    const n = spec.forwardPairs.length;
    this.dual = v.gearbox.kind === 'double';
    const Cd = Math.hypot(...off);
    const dx = clamp(0.4 / n, 0.042, 0.062);
    const w = Math.min(0.022, dx * 0.42);
    const x = (this.x = fly - 0.101 - start);
    const g = new THREE.Group();
    g.position.x = x;
    host.add(g);
    // ordre des pignons le long des arbres : pairs puis impairs pour un double embrayage
    const order = this.dual ? [...Array.from({ length: n }, (_, i) => i).filter((i) => i % 2 === 1), ...Array.from({ length: n }, (_, i) => i).filter((i) => i % 2 === 0)] : Array.from({ length: n }, (_, i) => i);
    this.gearX = new Array<number>(n);
    order.forEach((i, k) => (this.gearX[i] = -0.055 - k * dx));
    this.angle = new Array<number>(n).fill(0);
    const add = (geo: G, mat: THREE.Material, to: THREE.Object3D = g): THREE.Mesh => put(geo, mat, to, focus, TR);
    const L = 0.055 + (n - 1) * dx + 0.06;
    const evens = this.dual ? Math.floor(n / 2) : 0;
    const xm = -0.055 - (evens - 0.5) * dx;
    add(setUV(flutedShaft(0.0155, L + 0.09 + start, 10, 'x').translate((0.09 + start) / 2 - L / 2, 0, 0), 6), t.prop, this.a);
    if (this.dual) add(setUV(cyl(0.0235, -xm + 0.03 + start, 'x', 24).translate((xm + 0.03 + start) / 2, 0, 0), 6), t.spider, this.b);
    const og = this.o;
    og.position.set(0, off[0], off[1]);
    add(setUV(flutedShaft(0.019, L + 0.05, 10, 'x').translate(0.025 - L / 2 + 0.0, 0, 0), 6), t.prop, og);
    // phase de dent : la ligne des centres n'est pas verticale
    const dir = Math.atan2(off[1], -off[0]);
    spec.forwardPairs.forEach(([na, nb], i) => {
      const mod = (2 * Cd) / (na + nb);
      const onB = this.dual && i % 2 === 1;
      const f = add(setUV(alongX(na, mod, w, onB ? 0.0235 : 0.0155, meshPhase(nb, na)).translate(this.gearX[i], 0, 0), 8), t.gearIn, onB ? this.b : this.a);
      this.fixed.push(f);
      const q = add(setUV(alongX(nb, mod, w, 0.0195, 0, 0.027), 8), t.gearFree);
      q.position.set(this.gearX[i], off[0], off[1]);
      this.free.push(q);
    });
    void dir;
    // crabots : entre deux pignons voisins de la même rangée
    const pairs: [number, number][] = [];
    for (let k = 0; k < order.length; k += 2) {
      const [p, q] = [order[k], order[k + 1]];
      if (q === undefined || (this.dual && p % 2 !== q % 2)) {
        pairs.push([p, -1]);
        if (q !== undefined) k--;
      } else pairs.push([p, q]);
    }
    const sleeve = setUV(merge([ring(0.0225, 0.037, 0.013), ring(0.036, 0.04, 0.005)]), 8);
    const fork = merge([box(0.005, 0.045, 0.01, 0, 0.055, 0), cyl(0.005, 0.03, 'x', 10).translate(0, 0.078, 0)]);
    for (const p of pairs) {
      const sx = this.gearX[p[0]] - dx / 2;
      const sg = new THREE.Group();
      sg.position.set(sx, off[0], off[1]);
      add(sleeve, t.sleeve, sg);
      const f = add(fork, m.chrome, sg);
      f.rotation.x = Math.PI + (off[0] > 0 ? Math.PI : 0);
      g.add(sg);
      this.sleeves.push({ g: sg, x: sx, pair: p });
      this.sleeveX.push(x + sx);
    }
    if (pinion) add(pinion, t.gearLit, og);
    g.add(this.a, this.b, og);
    const up = Math.max(0, off[0]);
    const dn = Math.min(0, off[0]);
    const back = Math.min(-0.1, off[1] - 0.1);
    casing(c, g, 0.012, -L - 0.012, up + 0.105, dn - 0.105, back, [[0, 0, 0.03], [off[0], off[1], 0.03]]);
    this.end = x - L - 0.012;
    this.out = { x: x - L - 0.03, y: off[0], z: off[1] };
    if (coaxial) {
      const mod = Cd / 34;
      const gx = -L - 0.042;
      add(setUV(merge([alongX(34, mod, 0.026, 0.018).translate(gx, 0, 0), cyl(0.019, 0.07, 'x', 18).translate(gx + 0.03, 0, 0)]), 8), t.gearIn, og);
      const bk = (this.back = new THREE.Group());
      add(setUV(merge([alongX(34, mod, 0.026, 0.016, meshPhase(34, 34)).translate(gx, 0, 0), cyl(0.018, 0.09, 'x', 18).translate(gx - 0.045, 0, 0)]), 8), t.gearFree, bk);
      g.add(bk);
      this.end = x + gx - 0.03;
      this.out = { x: x + gx - 0.09, y: 0, z: 0 };
    }
  }

  at = (gear: number): THREE.Vector3 => v3(this.x + (this.gearX[clamp(gear, 1, this.gearX.length) - 1] ?? -0.1), this.off[0] * 0.5 + 0.03, this.off[1] * 0.5 + 0.03);

  update(k: VisualClock, s: Shift, real: number): void {
    const { v, t, focus } = this.c;
    const gb = v.gearbox;
    const cur = gb.gear;
    const nxt = this.dual ? (gb.nextGear ?? 0) : 0;
    // chaque arbre d'entrée suit le rapport engagé sur lui ; l'autre tourne déjà à la vitesse du rapport préparé
    const evenNow = this.dual && cur > 0 && cur % 2 === 0;
    this.a.rotation.x = -(evenNow ? k.next : k.input);
    this.b.rotation.x = -(evenNow ? k.input : k.next);
    this.o.rotation.x = k.prop;
    if (this.back) this.back.rotation.x = -k.prop;
    const wo = v.shafts.carrier * gb.finalRatio;
    const wi = v.inputOmega;
    const wn = gb.nextTotal ? v.shafts.carrier * gb.nextTotal : 0;
    this.free.forEach((g, i) => {
      const even = i % 2 === 1;
      const w = (this.dual && even !== evenNow ? wn : wi) / gb.forward[i];
      const on = cur === i + 1 || nxt === i + 1;
      this.angle[i] = on ? this.o.rotation.x : this.angle[i] + w * k.h;
      g.rotation.x = this.angle[i];
      const lit = cur === i + 1;
      focus.setMaterial(g, lit ? t.gearLit : nxt === i + 1 ? t.valveIn : gb.synchro[i] <= 0 ? t.cut : t.gearFree);
      focus.setMaterial(this.fixed[i], lit ? t.gearLit : t.gearIn);
    });
    void wo;
    void s;
    const e = 1 - Math.exp(-real / 0.05);
    const busy = gb.isShifting ? gb.shiftProgress : 1;
    for (const q of this.sleeves) {
      const [p, r] = q.pair;
      const want = (i: number): boolean => i >= 0 && (gb.targetGear === i + 1 ? busy > 0.3 : cur === i + 1 && busy < 0.4) || (i >= 0 && nxt === i + 1);
      const to = want(p) ? 1 : want(r) ? -1 : 0;
      q.g.position.x += (q.x + to * 0.0085 - q.g.position.x) * e;
      q.g.children[0].rotation.x = this.o.rotation.x;
    }
  }
}

/** Boîte automatique : trains épicycloïdaux en ligne et paquets d'embrayages ; ceux qui sont serrés s'allument. */
export class Planetary implements GearView {
  readonly out: { x: number; y: number; z: number };
  readonly end: number;
  readonly sleeveX: number[] = [];
  private readonly sets: { sun: THREE.Group; ring: THREE.Group; carrier: THREE.Group; planets: THREE.Group[]; w: number }[] = [];
  private readonly packs: THREE.MeshStandardMaterial[] = [];
  private readonly shaft = new THREE.Group();
  private readonly tail = new THREE.Group();
  private readonly x: number;
  private readonly L: number;
  private static readonly RHO = 2.42;

  constructor(private readonly c: Ctx, host: THREE.Group, fly: number, start = 0) {
    const { v, t, focus } = c;
    const n = v.gearbox.gearCount;
    const count = n > 8 ? 4 : n > 6 ? 4 : 3;
    const packN = n > 8 ? 6 : 5;
    const pitch = 0.088;
    const L = (this.L = 0.06 + count * pitch + 0.05);
    const x = (this.x = fly - 0.115 - start);
    const g = new THREE.Group();
    g.position.x = x;
    host.add(g);
    const add = (geo: G, mat: THREE.Material, to: THREE.Object3D = g): THREE.Mesh => put(geo, mat, to, focus, TR);
    add(setUV(flutedShaft(0.012, L + 0.06 + start, 10, 'x').translate((0.06 + start) / 2 - L / 2, 0, 0), 6), t.prop, this.shaft);
    g.add(this.shaft);
    const M = 0.0023;
    const [zs, zp, zr] = [24, 17, 58];
    const rc = ((zs + zp) * M) / 2;
    for (let i = 0; i < count; i++) {
      const px = -0.07 - i * pitch;
      const sun = new THREE.Group();
      const rg = new THREE.Group();
      const carrier = new THREE.Group();
      for (const q of [sun, rg, carrier]) {
        q.position.x = px;
        g.add(q);
      }
      add(setUV(alongX(zs, M, 0.024, 0.0125), 8), t.gearIn, sun);
      // couronne : anneau denté vers l'intérieur
      const R = (zr * M) / 2;
      const s = new THREE.Shape();
      s.absarc(0, 0, R + 0.011, 0, TAU, false);
      const h = new THREE.Path();
      for (let k = 0; k <= zr * 4; k++) {
        const a = (k / (zr * 4)) * TAU;
        const r = R + (k % 4 < 2 ? 0.0024 : -0.0012);
        if (k) h.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else h.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      s.holes.push(h);
      add(setUV(merge([new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: false }).translate(0, 0, -0.011).rotateY(Math.PI / 2), box(0.004, 0.012, 0.01, 0.012, R + 0.012, 0)]), 8), t.gearFree, rg);
      add(setUV(merge([ring(0.02, rc + 0.014, 0.004).translate(-0.017, 0, 0), ...[0, 1, 2, 3].map((k) => cyl(0.005, 0.036, 'x', 12).translate(0, Math.cos((k * TAU) / 4) * rc, Math.sin((k * TAU) / 4) * rc))]), 8), t.spider, carrier);
      const planets: THREE.Group[] = [];
      for (let k = 0; k < 4; k++) {
        const q = new THREE.Group();
        q.position.set(0, Math.cos((k * TAU) / 4) * rc, Math.sin((k * TAU) / 4) * rc);
        add(setUV(alongX(zp, M, 0.02, 0.005), 8), t.sleeve, q);
        carrier.add(q);
        planets.push(q);
      }
      this.sets.push({ sun, ring: rg, carrier, planets, w: count > 1 ? i / (count - 1) : 1 });
    }
    // paquets de disques entre les trains
    for (let i = 0; i < packN; i++) {
      const mat = t.friction.clone();
      this.packs.push(mat);
      const px = -0.028 - (i * (L - 0.05)) / (packN - 1);
      add(setUV(merge(Array.from({ length: 5 }, (_, k) => ring(0.08, 0.1, 0.0022).translate(px + (k - 2) * 0.0042, 0, 0))), 6), mat);
    }
    this.tail.position.x = -L;
    add(setUV(merge([cyl(0.022, 0.1, 'x', 24).translate(-0.02, 0, 0), cyl(0.05, 0.012, 'x', 24).translate(-0.075, 0, 0)]), 6), t.prop, this.tail);
    g.add(this.tail);
    casing(c, g, 0.014, -L - 0.01, 0.118, -0.15, -0.118, []);
    put(setUV(box(L * 0.86, 0.03, 0.09, -L / 2, -0.13, -0.05), 6), t.darkAlu, g, focus, TR); // bloc hydraulique
    this.end = x - L - 0.01;
    this.out = { x: x - L - 0.08, y: 0, z: 0 };
  }

  at = (gear: number): THREE.Vector3 => v3(this.x - 0.07 - 0.088 * ((Math.max(gear, 1) - 1) % this.sets.length), 0.09, 0);

  /** Éléments serrés à chaque rapport (matrice d'une boîte à quatre trains : trois sur cinq). */
  private static readonly TABLE: Record<number, number[]> = { [-1]: [0, 1, 3], 0: [0], 1: [0, 1, 2], 2: [0, 1, 4], 3: [1, 2, 4], 4: [1, 3, 4], 5: [1, 2, 3], 6: [2, 3, 4], 7: [0, 2, 3], 8: [0, 3, 4], 9: [0, 3, 5], 10: [2, 3, 5] };

  update(k: VisualClock): void {
    const { v } = this.c;
    const rho = Planetary.RHO;
    this.shaft.rotation.x = -k.input;
    this.tail.rotation.x = -k.prop;
    const wi = v.inputOmega * k.h;
    const wo = v.shafts.carrier * v.gearbox.finalRatio * k.h;
    for (const s of this.sets) {
      // relation de Willis : (soleil − porte-satellites) = −ρ·(couronne − porte-satellites)
      const c = wo * s.w + (wi / (1 + rho)) * (1 - s.w);
      const r = (c * (1 + rho) - wi) / rho;
      s.sun.rotation.x -= wi;
      s.carrier.rotation.x -= c;
      s.ring.rotation.x -= r;
      for (const p of s.planets) p.rotation.x += (wi - c) * (24 / 17);
    }
    const on = Planetary.TABLE[v.gearbox.isShifting ? v.gearbox.targetGear : v.gearbox.gear] ?? [];
    this.packs.forEach((m, i) => {
      const lit = on.includes(i);
      m.emissive.setHex(lit ? 0x17c777 : 0);
      m.emissiveIntensity = lit ? 0.75 : 0;
    });
  }
  get length(): number {
    return this.L;
  }
}

/** Variation continue : deux poulies à flasques mobiles et une courroie d'acier. Les rayons viennent du rapport calculé. */
export class Variator implements GearView {
  readonly out: { x: number; y: number; z: number };
  readonly end: number;
  readonly sleeveX: number[] = [];
  private readonly p1 = new THREE.Group();
  private readonly p2 = new THREE.Group();
  private readonly mob1: THREE.Mesh;
  private readonly mob2: THREE.Mesh;
  private readonly links: THREE.InstancedMesh;
  private readonly band: THREE.InstancedMesh;
  private s = 0;
  private readonly bx: number;
  private readonly C: [number, number];
  private readonly x: number;

  constructor(private readonly c: Ctx, host: THREE.Group, fly: number, off: [number, number], pinion: G | null, start = 0) {
    const { t, focus } = c;
    const k = 0.17 / Math.hypot(...off);
    this.C = [off[0] * k, off[1] * k];
    const x = (this.x = fly - 0.13 - start);
    const g = new THREE.Group();
    g.position.x = x;
    host.add(g);
    this.bx = -0.09;
    const add = (geo: G, mat: THREE.Material, to: THREE.Object3D = g): THREE.Mesh => put(geo, mat, to, focus, TR);
    const cone = (sg: number): G => new THREE.CylinderGeometry(sg > 0 ? 0.03 : 0.094, sg > 0 ? 0.094 : 0.03, 0.017, 56, 1).rotateZ(-Math.PI / 2);
    const marks = merge([0, 1, 2].map((i) => box(0.003, 0.05, 0.006, 0, 0.06, 0).rotateX((i * TAU) / 3)));
    const side = (sg: number): G => setUV(merge([cone(sg), marks.clone().translate(sg * 0.0095, 0, 0)]), 8);
    add(setUV(flutedShaft(0.021, 0.3 + start, 10, 'x').translate(start / 2 - 0.05, 0, 0), 6), t.prop, this.p1);
    add(setUV(flutedShaft(0.021, 0.24, 10, 'x').translate(-0.09, 0, 0), 6), t.prop, this.p2);
    add(side(1).translate(this.bx + 0.0085 + 0.011, 0, 0), t.gearIn, this.p1);
    this.mob1 = add(side(-1), t.sleeve, this.p1);
    add(side(-1).translate(this.bx - 0.0085 - 0.011, 0, 0), t.gearIn, this.p2);
    this.mob2 = add(side(1), t.sleeve, this.p2);
    this.p2.position.set(0, this.C[0], this.C[1]);
    if (pinion) add(pinion, t.gearLit, this.p2);
    g.add(this.p1, this.p2);
    this.links = new THREE.InstancedMesh(new THREE.BoxGeometry(0.024, 0.0105, 0.0024), t.chain, 260);
    this.band = new THREE.InstancedMesh(new THREE.BoxGeometry(0.009, 0.0022, 0.0046), t.current, 260);
    for (const q of [this.links, this.band]) {
      q.frustumCulled = false;
      g.add(focus.tag(q, TR));
    }
    casing(c, g, 0.03, -0.21, Math.max(0, this.C[0]) + 0.115, Math.min(0, this.C[0]) - 0.115, Math.min(0, this.C[1]) - 0.11, []);
    this.end = x - 0.21;
    this.out = { x: x - 0.22, y: this.C[0], z: this.C[1] };
  }

  at = (): THREE.Vector3 => v3(this.x + this.bx, this.C[0] / 2, this.C[1] / 2 + 0.04);

  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly ax = new THREE.Vector3(1, 0, 0);
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly pos = new THREE.Vector3();
  /** Rayons d'enroulement en ce moment (m). */
  r1 = 0.05;
  r2 = 0.07;

  update(k: VisualClock): void {
    const gb = this.c.v.gearbox;
    const ratio = clamp(Math.abs(gb.ratio) || gb.forward[0] || 2, 0.3, 3.4) / 1.04;
    const S = 0.126;
    this.r1 = S / (1 + ratio);
    this.r2 = S - this.r1;
    this.p1.rotation.x = -k.input;
    this.p2.rotation.x = -k.input * (this.r1 / this.r2);
    const gap = (r: number): number => 0.011 - (r - 0.03) * 0.2;
    this.mob1.position.x = this.bx - 0.0085 - gap(this.r1) - 0.012;
    this.mob2.position.x = this.bx + 0.0085 + gap(this.r2) + 0.012;
    const [cy, cz] = this.C;
    const path = beltPath([{ z: 0, y: 0, r: this.r1 }, { z: cz, y: cy, r: this.r2 }], 0.003);
    this.s = (this.s + this.c.v.inputOmega * k.h * this.r1) % 0.003;
    const n = Math.min(path.length, 260);
    for (let i = 0; i < 260; i++) {
      const p = path[Math.min(i, n - 1)];
      this.q.setFromAxisAngle(this.ax, -p.a);
      this.m4.compose(this.pos.set(this.bx, p.y, p.z), this.q, i < n ? this.one : this.pos.clone().setScalar(0));
      this.links.setMatrixAt(i, this.m4);
      this.band.setMatrixAt(i, i % 8 === 0 ? this.m4 : this.m4.makeScale(0, 0, 0));
    }
    this.links.instanceMatrix.needsUpdate = this.band.instanceMatrix.needsUpdate = true;
  }
}

// ================================================================ pont, arbres
/** Différentiel écorché. `axis` : pignon d'attaque conique vers l'avant (+1) ou l'arrière (−1), ou engrenage droit (0, moteur en travers). */
export class DiffUnit {
  readonly group = new THREE.Group();
  private readonly mirror: boolean;
  private readonly ringG = new THREE.Group();
  private readonly spiders: THREE.Mesh[] = [];
  private readonly sideL: THREE.Mesh;
  private readonly sideR: THREE.Mesh;
  private readonly pinion: THREE.Mesh | null = null;
  readonly gearAt: THREE.Vector3;

  /**
   * @param spur couronne à denture droite (moteur en travers) : module, dents, décalage sur l'axe ; `mirror` : couronne de l'autre côté du
   * pignon, quand l'arbre d'attaque tourne à l'envers du moteur.
   */
  constructor(private readonly c: Ctx, parent: THREE.Object3D, x: number, y: number, z: number, spec: GearboxSpec, private readonly axis: 1 | -1 | 0, shell = true, spur?: { mod: number; teeth: [number, number]; dz: number }, mirror = false) {
    const { t, focus } = c;
    const dg = this.group;
    dg.position.set(x, y, z);
    parent.add(dg);
    const turn = new THREE.Group();
    this.mirror = mirror;
    if (axis < 0) turn.rotation.y = Math.PI;
    if (mirror) turn.scale.z = -1;
    dg.add(turn);
    const add = (geo: G, mat: THREE.Material, to: THREE.Object3D = turn): THREE.Mesh => put(geo, mat, to, focus, TR);
    // la denture vient du vrai rapport ; la taille reste celle d'un pont de voiture
    const [np, nr] = spec.finalDrive;
    const fd: [number, number] = nr > 62 ? [Math.max(5, Math.round((np * 58) / nr)), 58] : [np, nr];
    const mod = Math.min(0.0044, 0.208 / fd[1]);
    if (shell && !spur) {
      const dc = buildDiffCut();
      add(dc.shell, t.castAlu);
      add(dc.cut, t.cut);
    }
    const di = buildDiffGears(fd, mod);
    if (spur) {
      const r = (spur.teeth[1] * spur.mod) / 2;
      const web = merge([gearGeometry(spur.teeth[1], spur.mod, 0.03, r - 0.02), ...Array.from({ length: 6 }, (_, k) => box(r - 0.058, 0.016, 0.008, (r - 0.018 + 0.05) / 2, 0, 0).rotateZ((k * TAU) / 6)), cyl(0.06, 0.012, 'z', 30)]);
      add(setUV(web.translate(0, 0, spur.dz), 8), t.ring, this.ringG);
    } else if (shell || axis) add(di.ring, t.ring, this.ringG);
    add(di.cage, t.chain, this.ringG);
    for (const up of [true, false]) {
      const h = new THREE.Group();
      if (!up) h.rotation.z = Math.PI;
      this.ringG.add(h);
      this.spiders.push(add(di.spider, t.spider, h));
    }
    this.sideR = add(di.side, t.sleeve);
    const flip = new THREE.Group();
    flip.rotation.y = Math.PI;
    turn.add(flip);
    this.sideL = add(di.side.clone(), t.sleeve, flip);
    if (axis !== 0) {
      this.pinion = add(buildDifferential(fd, mod).pinion, t.gearLit);
      this.pinion.position.set(0.115, -0.03, 0);
    }
    turn.add(this.ringG);
    this.gearAt = v3(x + 0.215 * (axis || 1), y - 0.03, z);
  }

  /** Angles d'affichage : couronne, planétaires, satellites, arbre d'attaque. */
  update(carrier: number, left: number, right: number, spider: number, prop: number): void {
    const s = this.axis < 0 ? -1 : 1;
    this.ringG.rotation.z = -carrier * s;
    const near = s > 0 !== this.mirror ? right : left; // planétaire du côté +Z du repère de la pièce
    const far = near === right ? left : right;
    this.sideR.rotation.z = -near * s;
    this.sideL.rotation.z = far * s;
    for (const p of this.spiders) p.rotation.y = spider * s;
    if (this.pinion) this.pinion.rotation.x = -prop * s;
  }
}

/** Arbre de transmission à cardans entre deux points. */
export class Prop {
  private readonly spin = new THREE.Group();
  readonly mid: THREE.Vector3;

  constructor(c: Ctx, parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, thick = 1) {
    const { t, focus } = c;
    const len = a.distanceTo(b);
    const holder = new THREE.Group();
    holder.position.copy(a);
    parent.add(holder);
    holder.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), b.clone().sub(a).normalize());
    const pr = buildPropshaft();
    const tube = put(pr.tube, t.prop, this.spin, focus, TR);
    tube.scale.set(len, thick, thick);
    put(box(len * 0.86, 0.0016, 0.009, len / 2, 0.0296 * thick, 0), t.current, this.spin, focus, TR, true);
    for (const x of [0.02, len - 0.02]) {
      const j = put(pr.joint, t.sleeve, this.spin, focus, TR);
      j.position.x = x;
      j.scale.setScalar(thick);
    }
    holder.add(this.spin);
    this.mid = a.clone().lerp(b, 0.5);
  }
  update(angle: number): void {
    this.spin.rotation.x = angle;
  }
}

/** Boîte de transfert : une chaîne descend le couple vers l'arbre avant, un embrayage multidisque serre plus ou moins selon le besoin. */
export class Transfer {
  private readonly top = new THREE.Group();
  private readonly low = new THREE.Group();
  private readonly pack: THREE.MeshStandardMaterial;
  private readonly links: THREE.InstancedMesh;
  private readonly path: { z: number; y: number; a: number }[];
  private s = 0;
  readonly at: THREE.Vector3;

  constructor(private readonly c: Ctx, parent: THREE.Object3D, x: number, y: number, to: [number, number], z0 = 0, private readonly sign = -1) {
    const { t, focus } = c;
    this.at = v3(x, (y + to[0]) / 2 + 0.05, to[1] / 2);
    const g = new THREE.Group();
    g.position.set(x, 0, 0);
    parent.add(g);
    const add = (geo: G, mat: THREE.Material, o: THREE.Object3D): THREE.Mesh => put(geo, mat, o, focus, TR);
    this.top.position.set(0, y, z0);
    this.low.position.set(0, to[0], to[1]);
    const sp = (): G => setUV(alongX(30, 0.0029, 0.02, 0.02), 8);
    add(sp(), t.gearIn, this.top);
    add(sp(), t.gearIn, this.low);
    add(setUV(cyl(0.02, 0.08, 'x', 20).translate(0.03, 0, 0), 6), t.prop, this.low);
    this.pack = t.friction.clone();
    add(setUV(merge(Array.from({ length: 6 }, (_, i) => ring(0.024, 0.052, 0.0024).translate(-0.02 - i * 0.0046, 0, 0))), 6), this.pack, this.top);
    this.path = beltPath([{ z: z0, y, r: 0.0445 }, { z: to[1], y: to[0], r: 0.0445 }], 0.004);
    this.links = new THREE.InstancedMesh(new THREE.BoxGeometry(0.018, 0.006, 0.0066), t.chain, Math.floor(this.path.length / 2));
    this.links.frustumCulled = false;
    g.add(this.top, this.low, focus.tag(this.links, TR));
    const zb = Math.min(0, to[1]) - 0.07;
    put(new THREE.BoxGeometry(0.075, Math.abs(y - to[0]) + 0.15, Math.abs(to[1]) + 0.15).translate(-0.008, (y + to[0]) / 2, to[1] / 2), t.caseGlass, g, focus, TR, true, 4);
    void zb;
  }
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly ax = new THREE.Vector3(1, 0, 0);
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);

  update(k: VisualClock): void {
    const { v } = this.c;
    this.top.rotation.x = this.sign * k.prop;
    this.low.rotation.x = this.sign * k.prop;
    const d = -this.sign * v.shafts.carrier * v.gearbox.finalRatio * k.h * 0.0445;
    this.s = (((this.s + d) % 0.008) + 0.008) % 0.008;
    const N = this.path.length;
    for (let i = 0; i < this.links.count; i++) {
      const u = i * 2 + this.s / 0.004;
      const j = Math.floor(u);
      const f = u - j;
      const A = this.path[j % N];
      const B = this.path[(j + 1) % N];
      this.m4.compose(this.p.set(0, A.y + (B.y - A.y) * f, A.z + (B.z - A.z) * f), this.q.setFromAxisAngle(this.ax, -A.a), this.one);
      this.links.setMatrixAt(i, this.m4);
    }
    this.links.instanceMatrix.needsUpdate = true;
    const w = clamp(Math.abs(v.centerTorque) / Math.max(v.spec.drive?.lock ?? 1, 1), 0, 1);
    this.pack.emissive.setRGB(0.1 + 0.9 * w, 0.55 * (1 - w) + 0.2, 0.05);
    this.pack.emissiveIntensity = w * 1.1;
  }
}
