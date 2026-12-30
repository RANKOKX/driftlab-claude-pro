import * as THREE from 'three';
import { valveLift } from '../../sim/engine';
import { DEG, TAU, clamp, smoothstep, wrap } from '../../sim/math';
import type { Vehicle } from '../../sim/vehicle';
import type { EngineLayout, EngineSpec } from '../../vehicles/types';
import { Focus, FlowLine, tubeOf, type System } from '../focus';
import { box, cyl, merge, roundedBox, setUV, tubeBetween, v3 } from '../geo';
import type { Materials } from '../materials';
import { Arrow, type VisualClock, flameColor, strokeAt } from '../mechShared';
import { beltPath, beltRibbon, buildAlternator, buildStarter, sprocket } from '../parts/cutawayParts';
import { buildConrod, buildPiston } from '../parts/powertrainParts';
import { buildCamshaft, buildValve, buildValveSpring } from '../parts/valveParts';
import type { TechMaterials } from '../techMaterials';

type G = THREE.BufferGeometry;
const E: System[] = ['moteur'];
const COLD = new THREE.Color(0x3d8df0);
const MID = new THREE.Color(0x22b98a);
const SPENT = new THREE.Color(0x8d8178);
const ROD = new THREE.Color(0xb4bcc8);
const PUSHED = new THREE.Color(0xff4a2a);
const PULLED = new THREE.Color(0x3f7dff);

export function put(geo: G, mat: THREE.Material, parent: THREE.Object3D, focus: Focus, sys: System[], hide = false, order = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  m.castShadow = !hide;
  m.renderOrder = order;
  parent.add(m);
  focus.tag(m, sys, hide);
  return m;
}

/** Miroir gauche-droite d'une géométrie (les faces restent tournées vers l'extérieur). */
export function flipZ(g: G): G {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of ['position', 'normal'] as const) {
    const a = n.getAttribute(k) as THREE.BufferAttribute;
    if (a) for (let i = 0; i < a.count; i++) a.setZ(i, -a.getZ(i));
  }
  for (const k of Object.keys(n.attributes)) {
    const a = n.getAttribute(k) as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i += 3) for (let c = 0; c < a.itemSize; c++) {
      const t = a.getComponent(i, c);
      a.setComponent(i, c, a.getComponent(i + 1, c));
      a.setComponent(i + 1, c, t);
    }
  }
  return n;
}

interface Bank {
  group: THREE.Group;
  /** Angle du banc depuis la verticale (rad, + vers la gauche), côté ouvert et côté échappement (±1 en Z local). */
  a: number;
  open: 1 | -1;
  ex: 1 | -1;
  cyl: number[];
  x: number[];
  len: number;
  mid: number;
  pistons: THREE.InstancedMesh;
  rods: THREE.InstancedMesh;
  valves: { mesh: THREE.InstancedMesh; springs: THREE.InstancedMesh; intake: boolean; x: number[]; z: number; cyl: number[] }[];
  cams: { g: THREE.Group }[];
}

export interface EngineMarks {
  front: number; // bout de poulie (x local)
  fly: number; // plan du volant moteur
  top: number;
  deck: number;
  throttle: THREE.Vector3 | null;
  /** Sorties d'échappement après les turbos (repère moteur). */
  outlets: THREE.Vector3[];
  alternator: THREE.Vector3;
  starter: THREE.Vector3;
  rail: THREE.Vector3[];
  turbos: THREE.Vector3[];
  cylinder: (c: number) => THREE.Vector3;
}

/** Vilebrequin quelconque : les manetons ont l'angle voulu par l'ordre d'allumage et l'inclinaison des bancs. */
function buildCrank(e: EngineSpec, x: number[], pin: number[], x0: number, x1: number, k: number): G {
  const r = e.stroke / 2;
  const list = x.map((q, c) => ({ x: q, a: wrap(pin[c], TAU) })).sort((p, q) => q.x - p.x);
  // deux bielles voisines au même angle partagent un maneton (moteurs en V)
  const pins: { a: number; x0: number; x1: number }[] = [];
  const w = 0.0125 * Math.max(k, 0.85);
  for (const p of list) {
    const last = pins[pins.length - 1];
    const same = last && Math.abs(Math.sin((last.a - p.a) / 2)) < 0.02;
    if (last && same && last.x0 - (p.x + w) < 0.03) last.x0 = p.x - w;
    else pins.push({ a: p.a, x1: p.x + w, x0: p.x - w });
  }
  const parts: G[] = [];
  const web = (cx: number, th: number, a: number): void => {
    const ux = Math.sin(a);
    const uy = Math.cos(a);
    const mk = (s: THREE.Shape): G => new THREE.ExtrudeGeometry(s, { depth: th, bevelEnabled: false, curveSegments: 9 }).translate(0, 0, -th / 2).rotateY(Math.PI / 2).translate(cx, 0, 0);
    const d = 0.034 * k;
    const disc = new THREE.Shape();
    disc.absarc(0, 0, d, 0, TAU, false);
    const pinS = new THREE.Shape();
    pinS.absarc(ux * r, uy * r, d * 0.86, 0, TAU, false);
    const v = d * 0.82;
    const bar = new THREE.Shape([[uy * v, -ux * v], [ux * r + uy * v, uy * r - ux * v], [ux * r - uy * v, uy * r + ux * v], [-uy * v, ux * v]].map(([p, q]) => new THREE.Vector2(p, q)));
    const R = r + 0.022 * k;
    const cw = [new THREE.Vector2(0, 0)];
    for (let i = -8; i <= 8; i++) {
      const t = (i / 8) * 1.15;
      cw.push(new THREE.Vector2(-ux * Math.cos(t) * R + uy * Math.sin(t) * R, -uy * Math.cos(t) * R - ux * Math.sin(t) * R));
    }
    parts.push(mk(disc), mk(pinS), mk(bar), mk(new THREE.Shape(cw)));
  };
  let edge = x1;
  pins.forEach((p, i) => {
    const next = pins[i + 1];
    const th = Math.min(0.013 * k, 0.014);
    parts.push(cyl(0.0235 * k, p.x1 - p.x0 + th, 'x', 20).translate((p.x0 + p.x1) / 2, r * Math.cos(p.a), -r * Math.sin(p.a)));
    web(p.x1 + th / 2, th, p.a);
    web(p.x0 - th / 2, th, p.a);
    // tourillon entre deux bras
    const a = p.x1 + th;
    if (edge > a) parts.push(cyl(0.0265 * k, edge - a, 'x', 22).translate((edge + a) / 2, 0, 0));
    edge = p.x0 - th;
    if (!next) parts.push(cyl(0.0265 * k, edge - x0, 'x', 22).translate((edge + x0) / 2, 0, 0));
  });
  return setUV(merge(parts), 6);
}

/** Roue à aubes d'un turbo (axe X). */
function wheelOf(r: number, blades: number, w: number, twist: number): G {
  const parts: G[] = [cyl(r * 0.3, w * 1.15, 'x', 16)];
  for (let i = 0; i < blades; i++) parts.push(new THREE.BoxGeometry(w, r * 0.72, 0.0014).translate(0, r * 0.62, 0).rotateY(twist).rotateX((i * TAU) / blades));
  return setUV(merge(parts), 8);
}
/** Escargot : tore dont la section grandit jusqu'à la sortie. */
function volute(r: number, tube: number, hand: number): G {
  class Spiral extends THREE.Curve<THREE.Vector3> {
    constructor() {
      super();
    }
    getPoint(t: number, o = new THREE.Vector3()): THREE.Vector3 {
      const a = t * 5.9;
      return o.set(0, Math.cos(a) * (r + tube * 0.6 * t), hand * Math.sin(a) * (r + tube * 0.6 * t));
    }
  }
  return new THREE.TubeGeometry(new Spiral(), 48, tube, 12, false);
}

/**
 * Moteur thermique dessiné d'après sa fiche : nombre et inclinaison des cylindres, alésage, course, ordre d'allumage, soupapes, turbos ou
 * compresseur. Écorché : chaque banc est ouvert sur le côté, on voit pistons, bielles, flammes et soupapes bouger comme le calcul le dit.
 * Repère : X = axe du vilebrequin (avant du moteur vers +X), Y vers le haut.
 */
export class EngineUnit {
  readonly group = new THREE.Group();
  readonly crank = new THREE.Group();
  readonly throttle = new THREE.Group();
  readonly marks: EngineMarks;
  readonly air: FlowLine[] = [];
  readonly burnt: FlowLine[] = [];
  private readonly banks: Bank[] = [];
  private readonly gas: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; flame: THREE.Mesh; fmat: THREE.MeshBasicMaterial; push: Arrow; spark: THREE.Mesh | null; spray: THREE.Mesh; bank: Bank; x: number }[] = [];
  private readonly belts: { path: { z: number; y: number; a: number }[]; ribs: THREE.InstancedMesh; x: number; r: number; s: number; every: number }[] = [];
  private readonly rotor = new THREE.Group();
  private readonly armature = new THREE.Group();
  private readonly pinion: THREE.Mesh;
  private readonly plunger: THREE.Mesh;
  private readonly spinners: THREE.Group[] = [];
  private readonly lobes: THREE.Group[] = [];
  private readonly vanes: THREE.Group[] = [];
  private readonly boostFlow: FlowLine[] = [];
  private readonly manifoldMat: THREE.MeshStandardMaterial;
  private readonly turbineMat: THREE.MeshStandardMaterial;
  private readonly deck: number;
  private readonly layout: EngineLayout;
  private readonly rodMat: THREE.MeshStandardMaterial;
  private time = 0;

  constructor(private readonly v: Vehicle, m: Materials, private readonly t: TechMaterials, private readonly focus: Focus, pitch: number, private readonly panDepth: number) {
    const e = v.spec.engine;
    const n = e.cylinders;
    const lay = (this.layout = e.layout ?? { kind: 'ligne', axis: new Array(n).fill(0), row: Array.from({ length: n }, (_, i) => i) });
    const g = this.group;
    const k = e.bore / 0.086;
    const r = e.stroke / 2;
    const l = e.rodLength;
    const deck = (this.deck = r + l + 0.0147 + e.stroke / (e.compressionRatio - 1));
    const maxRow = Math.max(...lay.row);
    const xOf = (c: number): number => (maxRow / 2 - lay.row[c]) * pitch;
    const half = (maxRow * pitch) / 2;
    const Lc = 2 * half + e.bore + 0.05;
    const front = Lc / 2;
    const fly = -Lc / 2 - 0.036;
    const add = (geo: G, mat: THREE.Material, parent: THREE.Object3D = g, sys: System[] = E, hide = false, order = 0): THREE.Mesh => put(geo, mat, parent, focus, sys, hide, order);
    const flat = lay.kind === 'plat';
    const wide = lay.kind === 'w';
    const inline = lay.kind === 'ligne';

    // ------------------------------------------------------------ vilebrequin
    const pins = Array.from({ length: n }, (_, c) => lay.axis[c] * DEG - v.engine.fireOffset(c));
    add(buildCrank(e, Array.from({ length: n }, (_, c) => xOf(c)), pins, -Lc / 2 - 0.02, Lc / 2 + 0.05, k), t.crank, this.crank);
    const rCrank = 0.062;
    add(setUV(merge([cyl(rCrank, 0.022, 'x', 40).translate(front + 0.055, 0, 0), cyl(rCrank * 1.12, 0.005, 'x', 40).translate(front + 0.069, 0, 0), cyl(rCrank * 1.12, 0.005, 'x', 40).translate(front + 0.041, 0, 0)]), 6), t.darkAlu, this.crank, ['moteur', 'electricite']);
    g.add(this.crank);

    // ------------------------------------------------------------ bancs
    const angles = [...new Set(lay.axis)].sort((a, b) => b - a);
    const pg = buildPiston(e);
    const rg = buildConrod(e);
    this.rodMat = t.rod.clone();
    this.rodMat.color.set(0xffffff);
    const R = e.bore / 2 + 0.0025;
    const wall = R * 2.42;
    const y0 = inline ? 0.05 : r + 0.045 * k;
    const slab = (a: number, b: number, c: number, d: number): G => box(Math.max(b - a, 1e-4), Math.max(d - c, 1e-4), 0.0016, (a + b) / 2, (c + d) / 2, 0);
    const th = e.thermo;
    const two = th.intakeValve.count === 1;
    const vz = 0.024 * k;
    const vx = two ? 0 : 0.0195 * k;
    const camY = deck + 0.132;
    const geoI = buildValve(th.intakeValve.diameter);
    const geoE = buildValve(th.exhaustValve.diameter);
    const springG = buildValveSpring();
    const sideOf = (a: number): Bank['open'] => (inline ? 1 : flat ? (a > 0 ? 1 : -1) : a > 0 ? -1 : 1);
    for (const deg of angles) {
      const cylList = Array.from({ length: n }, (_, c) => c).filter((c) => lay.axis[c] === deg);
      const xs = cylList.map(xOf);
      const bg = new THREE.Group();
      bg.rotation.x = -deg * DEG;
      g.add(bg);
      const open = sideOf(deg);
      const ex: Bank['ex'] = flat ? ((-open) as Bank['ex']) : open;
      const xa = Math.max(...xs) + R + 0.022;
      const xb = Math.min(...xs) - R - 0.022;
      const len = xa - xb;
      const mid = (xa + xb) / 2;
      const side = (q: G): G => (open > 0 ? q : flipZ(q));
      if (!wide) {
        // demi-bloc : le côté ouvert montre les alésages coupés en deux
        const s = new THREE.Shape();
        s.moveTo(xb, -wall);
        s.lineTo(xa, -wall);
        s.lineTo(xa, 0);
        for (const x of [...xs].sort((p, q) => q - p)) {
          s.lineTo(x + R, 0);
          s.absarc(x, 0, R, 0, -Math.PI, true);
        }
        s.lineTo(xb, 0);
        s.closePath();
        const up = new THREE.ExtrudeGeometry(s, { depth: deck - y0, bevelEnabled: false, curveSegments: 18 }).rotateX(Math.PI / 2).translate(0, deck, 0);
        add(setUV(side(up), 5), t.castAlu, bg);
        const cut: G[] = [slab(xb, xa, deck, deck + 0.006)];
        let q = xa;
        for (const x of [...xs].sort((a, b) => b - a)) {
          cut.push(slab(x + R, q, y0, deck));
          q = x - R;
        }
        cut.push(slab(xb, q, y0, deck));
        add(setUV(side(merge(cut)), 5), t.cut, bg);
        add(setUV(side(merge(xs.map((x) => new THREE.CylinderGeometry(R - 0.0008, R - 0.0008, deck - y0, 30, 1, true, Math.PI / 2, Math.PI).translate(x, (deck + y0) / 2, 0)))), 6), t.liner, bg);
      } else add(merge(xs.map((x) => new THREE.CylinderGeometry(R - 0.0006, R - 0.0006, deck - y0, 30, 1, true).translate(x, (deck + y0) / 2, 0))), t.caseGlass, bg, E, true, 4);
      // culasse : dos plein côté admission, le reste en verre
      const hw = (wide ? 0.07 : 0.105) * Math.max(k, 0.9);
      if (!wide) add(setUV(merge([box(len, 0.1, 0.055 * k, mid, deck + 0.05, -ex * (hw - 0.028 * k)), box(len, 0.006, hw, mid, deck + 0.003, (-ex * hw) / 2)]), 5), t.castAlu, bg);
      add(merge([roundedBox(len, 0.1, 2 * hw, 0.01).translate(mid, deck + 0.05, 0), roundedBox(len - 0.02, 0.055, 1.45 * hw, 0.014).translate(mid, deck + 0.13, 0)]), t.caseGlass, bg, E, true, 4);
      // pistons et bielles
      const pistons = new THREE.InstancedMesh(pg, t.piston, xs.length);
      const rods = new THREE.InstancedMesh(rg, this.rodMat, xs.length);
      for (const q of [pistons, rods]) {
        q.frustumCulled = false;
        q.castShadow = true;
        bg.add(focus.tag(q, E));
      }
      xs.forEach((_, i) => rods.setColorAt(i, ROD));
      // soupapes
      const valves: Bank['valves'] = [];
      for (const intake of [true, false]) {
        const z = (intake ? -ex : ex) * vz * (two ? 0 : 1);
        const vxs: number[] = [];
        const vc: number[] = [];
        cylList.forEach((c, i) => {
          for (const d of two ? [intake ? 0.021 * k : -0.021 * k] : [-vx, vx]) {
            vxs.push(xs[i] + d);
            vc.push(c);
          }
        });
        const mesh = new THREE.InstancedMesh(intake ? geoI : geoE, intake ? t.valveIn : t.valveEx, vxs.length);
        const springs = new THREE.InstancedMesh(springG, m.spring, vxs.length);
        for (const q of [mesh, springs]) {
          q.frustumCulled = false;
          bg.add(focus.tag(q, E));
        }
        valves.push({ mesh, springs, intake, x: vxs, z, cyl: vc });
      }
      // arbres à cames : un par rangée de soupapes ; à culbuteurs, un seul au-dessus
      const cams: Bank['cams'] = [];
      for (const w of two ? [valves] : [[valves[0]], [valves[1]]]) {
        const lobes: { x: number; angle: number }[] = [];
        for (const q of w) {
          const vs = q.intake ? th.intakeValve : th.exhaustValve;
          const peak = ((vs.open + vs.close) / 2) * DEG;
          q.x.forEach((x, i) => lobes.push({ x, angle: (peak + v.engine.fireOffset(q.cyl[i])) / 2 + Math.PI }));
        }
        const cg = new THREE.Group();
        cg.position.set(0, camY, w[0].z);
        add(buildCamshaft(lobes, len - 0.01).translate(0, 0, 0), t.cam, cg);
        add(sprocket(28, 0.0222, 0.007).translate(front + 0.02, 0, 0), t.chain, cg);
        add(cyl(0.006, Math.max(front + 0.024 - (xa - 0.02), 0.01), 'x', 12).translate((front + 0.024 + xa - 0.02) / 2, 0, 0), t.chain, cg);
        bg.add(cg);
        cams.push({ g: cg });
      }
      const bank: Bank = { group: bg, a: deg * DEG, open, ex, cyl: cylList, x: xs, len, mid, pistons, rods, valves, cams };
      this.banks.push(bank);
      // chaîne : vilebrequin → arbres à cames de ce banc
      const R2 = (z: number, y: number): { z: number; y: number } => ({ y: y * Math.cos(-bank.a) - z * Math.sin(-bank.a), z: y * Math.sin(-bank.a) + z * Math.cos(-bank.a) });
      const cz = [...new Set(cams.map((q) => q.g.position.z))].sort((p, q) => q - p);
      add(sprocket(14, 0.0112, 0.007).translate(front + 0.02 + 0.0085 * (this.banks.length - 1), 0, 0), t.chain, this.crank);
      this.addBelt([{ z: 0, y: 0, r: 0.0122 }, ...cz.map((z) => ({ ...R2(z, camY), r: 0.0232 }))], front + 0.02 + 0.0085 * (this.banks.length - 1) * 0.12, 0.006, 0.0122, t.chain, 3, E);

      // gaz, flamme, étincelle, jet, poussée
      const gasG = new THREE.CylinderGeometry(e.bore / 2 - 0.0008, e.bore / 2 - 0.0008, 1, 28, 1, false).translate(0, 0.5, 0);
      const flameG = new THREE.CylinderGeometry(1, 1, 1, 32, 1, false).translate(0, 0.5, 0);
      const sprayG = e.diesel ? merge([0, 1, 2, 3, 4, 5].map((i) => new THREE.ConeGeometry(0.004, 0.03, 8, 1, true).translate(0, -0.015, 0).rotateZ(1.25).rotateY((i * TAU) / 6))) : new THREE.ConeGeometry(0.02, 0.07, 14, 1, true).translate(0, -0.035, 0);
      const plugs: G[] = [];
      const jets: G[] = [];
      cylList.forEach((c, i) => {
        const x = xs[i];
        const mat = new THREE.MeshBasicMaterial({ color: 0x3d8df0, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false });
        const mesh = add(gasG, mat, bg, E, true, 2);
        const fmat = new THREE.MeshBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false });
        const flame = add(flameG, fmat, bg, E, true, 3);
        mesh.receiveShadow = flame.receiveShadow = false;
        const push = new Arrow(t.force, 0.011);
        bg.add(focus.tag(push.group, ['chaine', 'moteur', 'only'], true));
        let spark: THREE.Mesh | null = null;
        if (!e.diesel) {
          spark = add(new THREE.SphereGeometry(0.011, 12, 8), t.spark, bg, ['moteur', 'electricite'], true, 5);
          spark.position.set(x, deck - 0.004, 0);
          plugs.push(cyl(0.0055, 0.03, 'y', 12).translate(x, deck + 0.017, 0), cyl(0.008, 0.012, 'y', 6).translate(x, deck + 0.036, 0), cyl(0.0048, 0.07, 'y', 12).translate(x, deck + 0.075, 0));
        }
        const spray = add(sprayG, t.spray, bg, ['moteur', 'carburant'], true, 5);
        if (e.diesel) {
          spray.position.set(x, deck - 0.001, 0);
          jets.push(cyl(0.0085, 0.13, 'y', 14).translate(x, deck + 0.068, 0), cyl(0.012, 0.02, 'y', 6).translate(x, deck + 0.13, 0), cyl(0.004, 0.012, 'y', 10).translate(x, deck + 0.002, 0));
        } else if (th.injection.direct) {
          spray.position.set(x, deck - 0.002, -ex * (R - 0.008));
          spray.rotation.x = ex * -0.95;
          spray.scale.setScalar(0.62);
          jets.push(cyl(0.0065, 0.07, 'y', 12).translate(0, 0.04, 0).rotateX(-ex * 0.95).translate(x, deck + 0.004, -ex * (R - 0.004)));
        } else {
          spray.position.set(x, deck + 0.068, -ex * 0.108);
          spray.rotation.x = -0.95 * ex;
          jets.push(cyl(0.0065, 0.042, 'y', 12).translate(x, deck + 0.088, -ex * 0.111), cyl(0.0095, 0.014, 'y', 6).translate(x, deck + 0.096, -ex * 0.111));
        }
        this.gas[c] = { mesh, mat, flame, fmat, push, spark, spray, bank, x };
      });
      if (plugs.length) add(setUV(merge(plugs), 8), m.chrome, bg, ['moteur', 'electricite']);
      add(setUV(merge(jets), 8), t.cam, bg, ['carburant', 'moteur']);
    }

    // ------------------------------------------------------------ carter, paliers, huile
    const mains = Math.max(2, Math.round((2 * half) / pitch) + 2);
    const metal: G[] = [];
    const cutF: G[] = [];
    for (let i = 0; i < mains; i++) {
      const x = Lc / 2 - 0.018 - ((Lc - 0.036) * i) / (mains - 1);
      const w = new THREE.Shape();
      const top = inline ? y0 : 0.052 * k;
      w.moveTo(-0.1, -0.06);
      w.lineTo(0, -0.06);
      w.lineTo(0, -0.03 * k);
      w.absarc(0, 0, 0.03 * k, -Math.PI / 2, Math.PI / 2, true);
      w.lineTo(0, top);
      w.lineTo(-0.1, top);
      metal.push(new THREE.ExtrudeGeometry(w, { depth: 0.01, bevelEnabled: false, curveSegments: 12 }).translate(0, 0, -0.005).rotateY(-Math.PI / 2).translate(x, 0, 0));
      cutF.push(slab(x - 0.005, x + 0.005, -0.06, -0.03 * k), slab(x - 0.005, x + 0.005, 0.03 * k, top));
    }
    metal.push(box(Lc, (inline ? y0 : 0.052 * k) + 0.06, 0.011, 0, ((inline ? y0 : 0.052 * k) - 0.06) / 2, -0.104));
    add(setUV(merge(metal), 5), t.castAlu);
    add(setUV(merge(cutF), 5), t.cut);
    const pd = this.panDepth;
    const pan = new THREE.Shape([[-0.12, -0.062], [-0.112, -0.062], [-0.106, -pd + 0.012], [0, -pd], [0, -pd - 0.008], [-0.113, -pd + 0.004]].map(([a, b]) => new THREE.Vector2(a, b)));
    if (pd > 0.075) add(setUV(new THREE.ExtrudeGeometry(pan, { depth: Lc - 0.02, bevelEnabled: false }).translate(0, 0, -(Lc - 0.02) / 2).rotateY(-Math.PI / 2), 5), t.darkAlu);

    // ------------------------------------------------------------ admission
    const toEngine = (b: Bank, x: number, y: number, z: number): THREE.Vector3 => {
      const f = -b.a;
      return v3(x, y * Math.cos(f) - z * Math.sin(f), y * Math.sin(f) + z * Math.cos(f));
    };
    const port = (b: Bank, x: number, intake: boolean): THREE.Vector3 => toEngine(b, x, deck + (intake ? 0.042 : 0.03), (intake ? -b.ex : b.ex) * 0.11 * Math.max(k, 0.9));
    const blower = e.boost?.kind === 'compresseur';
    const main = this.banks[0];
    const plenum = inline ? v3(0, deck + 0.09, -0.185) : flat ? v3(0, 0.25, 0) : v3(0, port(main, 0, true).y + (blower ? 0.115 : 0.1), 0);
    const pr = inline ? 0.045 : 0.052;
    const pl = Lc * (inline ? 0.96 : 0.84);
    if (blower) this.buildBlower(plenum, pl, front, add);
    else add(setUV(merge([cyl(pr, pl, 'x', 28).translate(0, plenum.y, plenum.z), new THREE.SphereGeometry(pr, 20, 12).translate(-pl / 2, plenum.y, plenum.z)]), 5), t.plenum);
    const runners: G[] = [];
    for (const b of this.banks)
      b.cyl.forEach((c, i) => {
        const x = b.x[i];
        const p = port(b, x, true);
        const q = toEngine(b, x, deck + 0.026, -b.ex * 0.06);
        const w = toEngine(b, x, deck + 0.006, -b.ex * 0.026);
        const s0 = plenum.clone().setX(clamp(x, -pl / 2, pl / 2));
        const out = p.clone().sub(q).normalize().multiplyScalar(0.045).add(p);
        const mid = inline ? v3(x, deck + 0.055, -0.15) : out;
        const curve = new THREE.CatmullRomCurve3([s0, mid, p, q, w]);
        runners.push(new THREE.TubeGeometry(curve, 16, 0.0195 * Math.max(k, 0.9), 12, false));
        const f = new FlowLine(curve, 0.034, 0.0052, t.airBead);
        g.add(focus.tag(f.mesh, E, true));
        this.air[c] = f;
      });
    add(setUV(merge(runners), 5), t.caseGlass, g, E, true, 4);
    let throttle: THREE.Vector3 | null = null;
    const tbx = blower ? -pl / 2 - 0.02 : pl / 2;
    if (!e.diesel) {
      const dir = blower ? -1 : 1;
      throttle = v3(tbx + 0.06 * dir, plenum.y, plenum.z);
      const tr = clamp(th.throttle.bore / 2, 0.03, 0.056);
      add(setUV(merge([new THREE.CylinderGeometry(tr + 0.003, tr + 0.003, 0.11, 28, 1, true).rotateZ(Math.PI / 2).translate(throttle.x, throttle.y, throttle.z), cyl(tr + 0.015, 0.008, 'x', 28).translate(tbx + 0.002 * dir, throttle.y, throttle.z)]), 6), t.caseGlass, g, E, true, 4);
      this.throttle.position.copy(throttle);
      add(setUV(merge([cyl(tr, 0.003, 'x', 28), cyl(0.004, 2 * tr + 0.016, 'y', 10)]), 8), t.cam, this.throttle);
      g.add(this.throttle);
    }

    // ------------------------------------------------------------ échappement : un collecteur par turbo, ou un par banc
    this.manifoldMat = t.manifold.clone();
    this.turbineMat = t.manifold.clone();
    const turbos = e.boost?.kind === 'turbo' ? e.boost.count : 0;
    interface Pot {
      c: number[];
      b: Bank;
      at: THREE.Vector3;
    }
    const pots: Pot[] = [];
    const mainBanks = wide ? [this.banks.filter((b) => b.a > 0), this.banks.filter((b) => b.a < 0)] : this.banks.map((b) => [b]);
    const per = Math.max(1, Math.ceil(Math.max(turbos, 1) / mainBanks.length));
    mainBanks.forEach((bs) => {
      const all = bs.flatMap((b) => b.cyl.map((c, i) => ({ c, b, x: b.x[i] }))).sort((p, q) => q.x - p.x);
      for (let q = 0; q < per; q++) {
        const part = all.slice(Math.floor((q * all.length) / per), Math.floor(((q + 1) * all.length) / per));
        const xr = Math.min(...part.map((p) => p.x));
        const b = part[0].b;
        const p = port(b, xr, false);
        const nrm = toEngine(b, 0, 0, b.ex);
        const lead = per > 1 ? (Math.max(...part.map((s) => s.x)) + xr) / 2 : xr - 0.045;
        const at = p.clone().addScaledVector(nrm, inline ? 0.155 : flat ? 0.05 : 0.075).add(v3(0, inline ? -0.05 : flat ? -0.02 : -0.045, 0)).setX(lead);
        pots.push({ c: part.map((s) => s.c), b, at });
      }
    });
    const man: G[] = [];
    for (const pot of pots) {
      const nrm = toEngine(pot.b, 0, 0, pot.b.ex);
      for (const c of pot.c) {
        const b = this.banks.find((q) => q.cyl.includes(c))!;
        const x = b.x[b.cyl.indexOf(c)];
        const p = port(b, x, false);
        const o = p.clone().addScaledVector(toEngine(b, 0, 0, b.ex), 0.045);
        const full = new THREE.CatmullRomCurve3([toEngine(b, x, deck + 0.006, b.ex * 0.026), toEngine(b, x, deck + 0.028, b.ex * 0.07), p, o, o.clone().lerp(pot.at, 0.62).addScaledVector(nrm, 0.012), pot.at.clone()]);
        man.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(full.points.slice(2)), 18, 0.0155 * Math.max(k, 0.9), 11, false));
        const pad = box(0.05, 0.044, 0.008, 0, 0, 0);
        pad.rotateX(b.ex > 0 ? 0 : Math.PI).translate(x, deck + 0.03, b.ex * 0.107 * Math.max(k, 0.9)).applyMatrix4(new THREE.Matrix4().makeRotationX(-b.a));
        man.push(pad);
        const f = new FlowLine(full, 0.04, 0.0055, t.gasBead);
        g.add(focus.tag(f.mesh, E, true));
        this.burnt[c] = f;
      }
      man.push(new THREE.SphereGeometry(0.027, 16, 10).translate(pot.at.x, pot.at.y, pot.at.z));
    }
    add(setUV(merge(man), 5), this.manifoldMat);
    const outlets: THREE.Vector3[] = [];
    const turboAt: THREE.Vector3[] = [];
    const hot = throttle ?? v3(pl / 2 + 0.02, plenum.y, plenum.z);
    if (turbos) {
      const list = turbos < pots.length ? [{ ...pots[pots.length - 1], at: v3(-Lc / 2 - 0.02, plenum.y - 0.02, 0) }] : pots;
      if (turbos < pots.length) for (const p of pots) {
        // un seul turbo pour deux bancs : les collecteurs se rejoignent derrière le moteur
        const c = new THREE.CatmullRomCurve3([p.at, v3(-Lc / 2 - 0.05, p.at.y + 0.05, p.at.z * 0.9), v3(-Lc / 2 - 0.045, list[0].at.y - 0.05, p.at.z * 0.35), list[0].at]);
        add(setUV(new THREE.TubeGeometry(c, 30, 0.024, 12, false), 5), this.manifoldMat);
      }
      // échangeur air-air posé devant le moteur, tuyaux du compresseur jusqu'à lui puis au papillon
      const cool = v3(front + 0.17, clamp(hot.y - 0.02, 0.1, 0.42), inline ? -0.05 : 0);
      const cw = inline ? 0.34 : 0.42;
      add(setUV(merge([box(0.05, 0.11, cw, cool.x, cool.y, cool.z), ...Array.from({ length: 9 }, (_, i) => box(0.056, 0.003, cw, cool.x, cool.y - 0.048 + i * 0.012, cool.z))]), 5), t.darkAlu, g, ['moteur', 'refroidissement']);
      const wheel = clamp(e.boost!.wheel, 0.02, 0.05);
      for (const p of list) {
        const s = Math.sign(p.at.z) || 1;
        const c = p.at.clone().add(turbos < pots.length ? v3(0, 0, 0) : v3(-0.012, -0.035, 0.045 * s));
        turboAt.push(c);
        const tg = new THREE.Group();
        tg.position.copy(c);
        g.add(tg);
        // turbine à gauche de l'arbre (côté gaz), compresseur devant
        const spin = new THREE.Group();
        tg.add(spin);
        this.spinners.push(spin);
        add(wheelOf(wheel * 0.92, 11, 0.017, 0.5).translate(-0.042, 0, 0), this.turbineMat, spin);
        add(wheelOf(wheel, 12, 0.017, -0.55).translate(0.042, 0, 0), t.cam, spin);
        add(cyl(0.004, 0.11, 'x', 10), t.chain, spin);
        add(setUV(volute(wheel + 0.014, 0.0125, s).translate(-0.042, 0, 0), 6), this.manifoldMat, tg);
        add(volute(wheel + 0.014, 0.0135, -s).translate(0.042, 0, 0), t.caseGlass, tg, E, true, 4);
        add(setUV(cyl(0.022, 0.04, 'x', 20), 6), t.castAlu, tg);
        add(new THREE.CylinderGeometry(wheel * 0.95, wheel * 1.15, 0.05, 24, 1, true).rotateZ(Math.PI / 2).translate(0.082, 0, 0), t.caseGlass, tg, E, true, 4);
        if (e.boost!.vanes) {
          const vg = new THREE.Group();
          vg.position.x = -0.042;
          for (let i = 0; i < 11; i++) {
            const h = new THREE.Group();
            h.rotation.x = (i * TAU) / 11;
            const q = add(new THREE.BoxGeometry(0.012, 0.012, 0.0022).translate(0, 0, 0), t.gearLit, h);
            q.position.y = wheel + 0.004;
            vg.add(h);
          }
          tg.add(vg);
          this.vanes.push(vg);
        }
        const o0 = c.clone().add(v3(0.042, wheel + 0.022, 0));
        const inl = new THREE.CatmullRomCurve3([o0, o0.clone().add(v3(0.05, 0.05, 0.02 * s)), v3(front + 0.1, cool.y - 0.03, cool.z + (cw / 2) * s * 0.98), v3(cool.x, cool.y, cool.z + (cw / 2) * s)]);
        add(new THREE.TubeGeometry(inl, 40, 0.021, 12, false), t.caseGlass, g, E, true, 4);
        const f = new FlowLine(inl, 0.05, 0.0075, t.airBead);
        g.add(focus.tag(f.mesh, E, true));
        this.boostFlow.push(f);
        outlets.push(c.clone().add(v3(-0.075, -0.01, 0)));
      }
      const last = new THREE.CatmullRomCurve3([v3(cool.x, cool.y, cool.z - cw * 0.34), v3(cool.x + 0.055, cool.y + 0.02, cool.z - cw * 0.3), v3(hot.x + 0.1, hot.y + 0.01, hot.z), v3(hot.x + 0.03, hot.y, hot.z)]);
      add(new THREE.TubeGeometry(last, 30, 0.028, 14, false), t.caseGlass, g, E, true, 4);
      const f = new FlowLine(last, 0.05, 0.0085, t.airBead);
      g.add(focus.tag(f.mesh, E, true));
      this.boostFlow.push(f);
    } else for (const p of pots) outlets.push(p.at.clone());

    // ------------------------------------------------------------ alternateur, démarreur
    const EL: System[] = ['electricite'];
    const rAlt = rCrank / v.spec.electrical.alternator.ratio;
    const beltX = front + 0.055;
    const alt = v3(beltX, inline ? 0.075 : flat ? 0.16 : -0.02, inline ? -0.2 : flat ? -0.12 : -0.19);
    this.addBelt([{ z: 0, y: 0, r: rCrank + 0.002 }, { z: alt.z, y: alt.y, r: rAlt + 0.002 }], beltX, 0.016, rCrank, t.belt, 6, ['moteur', 'electricite']);
    const ag = new THREE.Group();
    ag.position.set(beltX - 0.066, alt.y, alt.z);
    g.add(ag);
    const ap = buildAlternator(rAlt, 0.066);
    add(ap.housing, t.caseGlass, ag, EL, true, 4);
    add(ap.stator, t.lead, ag, EL);
    add(ap.windings, t.copper, ag, EL);
    add(ap.rotor, t.chain, this.rotor, EL);
    add(ap.rotorCoil, t.copper, this.rotor, EL);
    ag.add(this.rotor);
    const reach = 0.1416 * (v.spec.layout?.bell ?? 1) + 0.0118;
    const sp = v3(fly + 0.03, -0.2086 * reach, 0.978 * reach);
    const sg = new THREE.Group();
    sg.position.copy(sp);
    g.add(sg);
    const st = buildStarter();
    add(st.housing, t.caseGlass, sg, EL, true, 4);
    add(st.field, t.lead, sg, EL);
    add(st.armature, t.copper, this.armature, EL);
    this.pinion = add(st.pinion, t.cam, this.armature, EL);
    add(st.solenoid, t.darkAlu, sg, EL);
    this.plunger = add(st.plunger, m.chrome, sg, EL);
    sg.add(this.armature);

    // ------------------------------------------------------------ rampes de carburant
    const rail: THREE.Vector3[] = [];
    for (const bs of mainBanks) {
      const b = bs[0];
      const [y, z] = e.diesel ? [deck + 0.15, 0] : th.injection.direct ? [deck + 0.062, -b.ex * (R + 0.032)] : [deck + 0.118, -b.ex * 0.112];
      const a = toEngine(b, b.mid + b.len / 2 - 0.02, y, z);
      const q = toEngine(b, b.mid - b.len / 2 + 0.02, y, z);
      add(tubeOf(new THREE.LineCurve3(q, a), 0.0105, 2), t.fuelLine, g, ['carburant', 'moteur']);
      rail.push(q, a);
    }

    this.marks = {
      front: front + 0.075, fly, deck, throttle, outlets, starter: sp, alternator: alt, rail, turbos: turboAt,
      top: Math.max(...this.banks.map((b) => toEngine(b, 0, deck + 0.16, 0).y), plenum.y + pr),
      cylinder: (c) => {
        const q = this.gas[c];
        return toEngine(q.bank, q.x, deck - 0.02, q.bank.open * 0.03);
      },
    };
  }

  /** Compresseur mécanique : deux vis entraînées par la courroie, posées au creux du V. */
  private buildBlower(at: THREE.Vector3, len: number, front: number, add: (geo: G, mat: THREE.Material, parent?: THREE.Object3D, sys?: System[], hide?: boolean, order?: number) => THREE.Mesh): void {
    const { t } = this;
    add(setUV(roundedBox(len, 0.09, 0.2, 0.02).translate(0, at.y + 0.03, 0), 5), t.caseGlass, this.group, E, true, 4);
    add(setUV(box(len * 0.96, 0.016, 0.21, 0, at.y - 0.022, 0), 5), t.darkAlu);
    const lobe = (twist: number): G => {
      const s = new THREE.Shape();
      for (let i = 0; i <= 80; i++) {
        const a = (i / 80) * TAU;
        const r = 0.031 + 0.013 * Math.cos(4 * a);
        if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      const L = len * 0.88;
      const g = new THREE.ExtrudeGeometry(s, { depth: L, steps: 26, bevelEnabled: false });
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const a = (p.getZ(i) / L) * twist;
        const [x, y] = [p.getX(i), p.getY(i)];
        p.setXY(i, x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a));
      }
      g.computeVertexNormals();
      return setUV(g.translate(0, 0, -L / 2).rotateY(Math.PI / 2), 8);
    };
    for (const s of [-1, 1]) {
      const q = new THREE.Group();
      q.position.set(0, at.y + 0.03, s * 0.0375);
      add(lobe(s * 2.6), s > 0 ? t.gearIn : t.gearFree, q);
      this.group.add(q);
      this.lobes.push(q);
    }
    const rp = 0.027;
    this.addBelt([{ z: 0, y: 0, r: 0.064 }, { z: 0, y: at.y + 0.03, r: rp + 0.002 }], front + 0.085, 0.022, 0.062, t.belt, 6, E);
    add(setUV(cyl(rp, 0.026, 'x', 28).translate(front + 0.085, at.y + 0.03, 0), 6), t.darkAlu);
    add(setUV(cyl(0.012, 0.12, 'x', 16).translate(front + 0.03, at.y + 0.03, 0), 6), t.chain);
  }

  /** Courroie supplémentaire vers un accessoire posé au point `p` (poulie de rayon `r`). */
  accessory(p: THREE.Vector3, r: number, crankR: number): void {
    put(setUV(cyl(crankR, 0.02, 'x', 36), 6).translate(p.x, 0, 0), this.t.darkAlu, this.crank, this.focus, ['moteur', 'traction']);
    this.addBelt([{ z: 0, y: 0, r: crankR + 0.002 }, { z: p.z, y: p.y, r: r + 0.002 }], p.x, 0.016, crankR, this.t.belt, 6, ['moteur', 'traction']);
  }

  private addBelt(p: { z: number; y: number; r: number }[], x: number, width: number, r: number, mat: THREE.Material, every: number, sys: System[]): void {
    const path = beltPath(p);
    const band = mat.clone() as THREE.MeshStandardMaterial;
    band.side = THREE.DoubleSide;
    put(beltRibbon(path, x, width), band, this.group, this.focus, sys);
    const ribs = new THREE.InstancedMesh(new THREE.BoxGeometry(width * 1.05, 0.003, 0.0028), this.t.chain, Math.floor(path.length / every));
    ribs.frustumCulled = false;
    this.group.add(this.focus.tag(ribs, sys));
    this.belts.push({ path, ribs, x, r, s: 0, every });
  }

  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p3 = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly ax = new THREE.Vector3(1, 0, 0);
  private readonly col = new THREE.Color();

  /** Position du sommet de piston du cylindre c (repère moteur), pour les étiquettes. */
  crown(c: number, out: THREE.Vector3): THREE.Vector3 {
    const g = this.gas[c];
    out.copy(g.mesh.position).add(this.p3.set(0, 0, g.bank.open * 0.045));
    return out.applyAxisAngle(this.ax, -g.bank.a);
  }

  /** @param real durée réelle écoulée (s) ; `dt` : temps simulé. */
  update(k: VisualClock, dt: number, real: number): void {
    const { v, deck } = this;
    const e = v.engine;
    const spec = v.spec.engine;
    const th = spec.thermo;
    this.time += real;
    this.crank.rotation.x = -wrap(k.psi, TAU);
    const r = e.kin.r;
    const spraying = e.fuelFlowKgs > 0;
    for (const b of this.banks) {
      b.cyl.forEach((c, i) => {
        const phi = wrap(k.psi - e.fireOffset(c), 2 * TAU);
        const deg = phi / DEG;
        const a = wrap(phi, TAU);
        const x = b.x[i];
        const wrist = r + e.kin.l - e.kin.drop(a);
        b.pistons.setMatrixAt(i, this.m4.makeTranslation(x, wrist, 0));
        this.m4.compose(this.p3.set(x, r * Math.cos(a), -r * Math.sin(a)), this.q.setFromAxisAngle(this.ax, e.kin.rodAngle(a)), this.one);
        b.rods.setMatrixAt(i, this.m4);
        // gaz : couleur et densité d'après la pression et la température réellement calculées dans CE cylindre à cet angle
        const bin = Math.min(179, Math.floor(deg / 4));
        const tr = e.traces[c];
        const T = tr.T[bin];
        const xb = tr.x[bin];
        const g = this.gas[c];
        const crown = wrist + 0.0147;
        const top = Math.max(deck - crown, 0.0012);
        g.mesh.position.set(x, crown, 0);
        g.mesh.scale.y = top;
        const s = strokeAt(deg);
        const flaming = xb > 0.004 && xb < 0.97 && (deg > 600 || deg < 180);
        g.flame.visible = flaming && !g.flame.userData.off;
        if (flaming) {
          const rf = spec.diesel ? (spec.bore / 2 - 0.0012) * (0.35 + 0.65 * Math.sqrt(xb)) : clamp(tr.r[bin], 0.003, spec.bore / 2 - 0.0012);
          g.flame.position.set(x, crown + 0.0004, 0);
          g.flame.scale.set(rf, Math.max(top - 0.0006, 0.0006), rf);
          flameColor(tr.Tb[bin], g.fmat.color);
        }
        if (!flaming && s === 'combustion' && T > 750) {
          flameColor(T, g.mat.color);
          g.mat.opacity = 0.62 + 0.36 * smoothstep(1100, 2500, T);
        } else if (s === 'échappement' && T > 600) {
          g.mat.color.copy(SPENT);
          g.mat.opacity = 0.6;
        } else {
          const q = clamp((tr.p[bin] / 1e5 - 1) / 14, 0, 1);
          g.mat.color.copy(COLD).lerp(MID, q);
          g.mat.opacity = 0.48 + 0.4 * q;
        }
        const F = tr.gas[bin];
        g.push.set(x, crown, b.open * 0.056, 0, -1, 0, F > 250 ? Math.min(0.012 + F / 250000, 0.2) : 0);
        const Fr = tr.rod[bin];
        b.rods.setColorAt(i, this.col.copy(ROD).lerp(Fr > 0 ? PUSHED : PULLED, Math.min(Math.abs(Fr) / 26000, 1) * 0.85));
        if (g.spark) {
          const on = e.ignition && e.plugs[c] && e.running && e.omega > 9 && Math.abs(wrap(deg - (720 - e.sparkAdv) + 360, 720) - 360) < 9;
          g.spark.visible = on && !g.spark.userData.off;
          g.spark.scale.setScalar(0.8 + 0.6 * Math.abs(Math.sin(this.time * 90)));
        }
        // diesel et injection directe : le jet entre dans le cylindre au moment calculé ; sinon dans le conduit, avant la soupape
        const inj = spec.diesel ? wrap(deg - (720 - e.sparkAdv), 720) < 26 : th.injection.direct ? deg > 440 && deg < 440 + Math.max(e.injDeg, 14) : wrap(wrap(th.intakeValve.close + 440, 720) - deg, 720) < Math.max(e.injDeg, 8);
        g.spray.visible = spraying && inj && !g.spray.userData.off;
      });
      b.pistons.instanceMatrix.needsUpdate = b.rods.instanceMatrix.needsUpdate = true;
      if (b.rods.instanceColor) b.rods.instanceColor.needsUpdate = true;
      for (const w of b.valves) {
        const vs = w.intake ? th.intakeValve : th.exhaustValve;
        w.x.forEach((x, i) => {
          const d = wrap(k.psi - e.fireOffset(w.cyl[i]), 2 * TAU) / DEG;
          const lift = valveLift(d, vs.open, vs.close, vs.maxLift);
          w.mesh.setMatrixAt(i, this.m4.makeTranslation(x, deck - 0.001 - lift, w.z));
          w.springs.setMatrixAt(i, this.m4.makeScale(1, 1 - lift / 0.06, 1).setPosition(x, deck + 0.045, w.z));
          const c = w.cyl[i];
          const line = w.intake ? this.air[c] : this.burnt[c];
          line?.update(k.dPsi * (w.intake ? 0.03 : 0.045) * (w.x.length > this.gasCount(b) ? 0.5 : 1), lift > 0.0008 && e.omega > 1 && (w.intake || e.traces[c].T[60] > 600));
        });
        w.mesh.instanceMatrix.needsUpdate = w.springs.instanceMatrix.needsUpdate = true;
      }
      for (const c of b.cams) c.g.rotation.x = -k.psi / 2;
    }
    this.updateBelts(k.dPsi);
    this.throttle.rotation.y = e.throttleAngle * DEG;
    const glow = smoothstep(560, 1050, e.exhaustTempC);
    this.manifoldMat.emissive.setRGB(1, 0.07 + 0.14 * glow, 0);
    this.manifoldMat.emissiveIntensity = glow * 0.75;
    this.turbineMat.emissive.setRGB(1, 0.12 + 0.2 * glow, 0.01);
    this.turbineMat.emissiveIntensity = glow * 1.2;
    const bo = e.boost;
    if (bo) {
      // un turbo tourne à 150 000 tr/min : seule sa variation de vitesse est lisible
      const w = Math.sqrt(Math.max(bo.rpm, 0)) * 0.05;
      for (const s of this.spinners) s.rotation.x -= Math.min(w, 24) * real;
      for (const [i, q] of this.lobes.entries()) q.rotation.x = (i ? 1 : -1) * k.psi * bo.spec.ratio;
      const open = clamp((bo.area / Math.max(bo.spec.turbineArea * bo.spec.gate, 1e-9)) * 1.2, 0.1, 1);
      for (const g of this.vanes) for (const h of g.children) h.children[0].rotation.x = 1.35 * (1 - open);
      for (const f of this.boostFlow) f.update((0.05 + 0.9 * e.airFlowKgs) * dt, e.running);
    }
    const el = v.electrical;
    this.rotor.rotation.x = -k.alternator;
    this.armature.rotation.x = el.contactClosed ? k.pinion : this.armature.rotation.x;
    const to = el.contactClosed ? -0.028 : 0;
    this.pinion.position.x += (to - this.pinion.position.x) * (1 - Math.exp(-real / 0.03));
    this.plunger.position.x = -this.pinion.position.x;
  }
  private gasCount(b: Bank): number {
    return b.cyl.length;
  }

  private updateBelts(dPsi: number): void {
    for (const b of this.belts) {
      const step = 0.004;
      b.s = wrap(b.s + dPsi * b.r, step * b.every);
      const off = b.s / step;
      const N = b.path.length;
      for (let i = 0; i < b.ribs.count; i++) {
        const u = i * b.every + off;
        const j = Math.floor(u);
        const f = u - j;
        const A = b.path[j % N];
        const B = b.path[(j + 1) % N];
        this.m4.compose(this.p3.set(b.x, A.y + (B.y - A.y) * f, A.z + (B.z - A.z) * f), this.q.setFromAxisAngle(this.ax, -A.a), this.one);
        b.ribs.setMatrixAt(i, this.m4);
      }
      b.ribs.instanceMatrix.needsUpdate = true;
    }
  }
}

export const lineTo = (a: THREE.Vector3, b: THREE.Vector3, r: number): G => tubeBetween(a, b, r, 14);
