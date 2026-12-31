import * as THREE from 'three';
import { portsOf } from '../../sim/ports';
import { DEG, TAU, clamp, smoothstep } from '../../sim/math';
import type { Vehicle } from '../../sim/vehicle';
import type { TipStyle } from '../../garage/parts';
import type { MotorPlace } from '../../vehicles/types';
import type { Station } from '../cockpit';
import { FlowLine, tubeOf, type Focus, type System, type Tag } from '../focus';
import { box, cyl, flutedShaft, gearGeometry, merge, roundedBox, setUV, v3 } from '../geo';
import type { Materials } from '../materials';
import { Arrow, TorqueArc, VisualClock, type Label, type MechView } from '../mechShared';
import { buildBattery } from '../parts/cutawayParts';
import { meshPhase } from '../parts/powertrainParts';
import { shiftGate } from '../shiftGate';
import type { TechMaterials } from '../techMaterials';
import { EAxle, HvCables, HvPack, Inverter, MotorUnit, hvMaterials, motorSize } from './electricUnit';
import { EngineUnit, put } from './engineUnit';
import { Coupler, DiffUnit, Planetary, Prop, ThreeShaft, Transfer, TwoShaft, Variator, type Ctx, type GearView } from './gearUnit';
import { buildLabels } from './labels';

type G = THREE.BufferGeometry;
type P3 = [number, number, number];
const TR: System[] = ['transmission'];
const EL: System[] = ['electricite'];
const smooth = (p: THREE.Vector3[], tension = 0.25): THREE.CatmullRomCurve3 => new THREE.CatmullRomCurve3(p, false, 'catmullrom', tension);

/** Repères des organes, pour les étiquettes et les cadrages (repère châssis). */
export interface Places {
  bat: THREE.Vector3;
  ecu: THREE.Vector3;
  alt: THREE.Vector3 | null;
  starter: THREE.Vector3 | null;
  pump: THREE.Vector3 | null;
  rail: THREE.Vector3 | null;
  abs: THREE.Vector3;
  booster: THREE.Vector3;
  coupler: THREE.Vector3 | null;
  gearbox: ((g: number) => THREE.Vector3) | null;
  diffR: THREE.Vector3 | null;
  diffF: THREE.Vector3 | null;
  transfer: THREE.Vector3 | null;
  prop: THREE.Vector3 | null;
  hv: THREE.Vector3 | null;
  motors: { place: MotorPlace; at: THREE.Vector3; index: number; radius: number }[];
  inverters: THREE.Vector3[];
  exhaust: THREE.Vector3 | null;
}

/**
 * Mécanique d'une voiture du garage, assemblée d'après sa fiche : moteur, embrayage, boîte, ponts, moteurs électriques, batteries, échappement
 * et circuits. Trois implantations : moteur en long à l'avant, en travers à l'avant, ou central. Lecture seule, comme `Mechanics`.
 */
export class ModularMechanics implements MechView {
  readonly clock = new VisualClock();
  readonly engine = new THREE.Group();
  readonly labels: Label[] = [];
  readonly onBody: THREE.BufferGeometry[] = [];
  readonly carried: { g: THREE.Object3D; p: THREE.Vector3 }[] = [];
  readonly outer: THREE.Object3D[] = [];
  readonly tips: P3[] = [];
  readonly shift = { col: 0, row: 0 };
  readonly hoseStart: THREE.Vector3[] = [];
  readonly ports: MechView['ports'];
  readonly unit: EngineUnit | null = null;
  readonly gears: GearView | null = null;
  readonly at: Places;
  private readonly coupler: Coupler | null = null;
  private readonly diffF: DiffUnit | null = null;
  private readonly diffR: DiffUnit | null = null;
  private readonly transfer: Transfer | null = null;
  private readonly props: { p: Prop; sign: number; front: boolean }[] = [];
  private readonly spins: { g: THREE.Group; w: (k: VisualClock) => number }[] = [];
  private readonly rings: { m: MotorUnit; gear?: THREE.Group; ratio: number }[] = [];
  private readonly eaxles: { e: EAxle; front: boolean; twin: boolean }[] = [];
  private readonly inverters: Inverter[] = [];
  private readonly pack: HvPack | null = null;
  private readonly cables: HvCables | null = null;
  private readonly arcs: { arc: TorqueArc; torque: (v: Vehicle) => number; ref: number }[] = [];
  private readonly thrust: { a: Arrow; i: number }[] = [];
  private readonly wires: { flow: FlowLine; amps: (v: Vehicle) => number }[] = [];
  private readonly fuelFlow: FlowLine[] = [];
  private readonly cells: THREE.Mesh[] = [];
  private readonly lineMats: THREE.MeshStandardMaterial[] = [];
  private readonly mc: THREE.Mesh[] = [];
  private readonly pushrod: THREE.Mesh;
  private readonly diaphragm: THREE.Mesh;
  private readonly absLed: THREE.MeshBasicMaterial;
  private readonly catMat: THREE.MeshStandardMaterial | null = null;
  private readonly joints: THREE.Vector3[] = [];
  private time = 0;
  /** Sol de la caisse (y châssis). */
  private readonly floor: number;

  constructor(private readonly v: Vehicle, private readonly m: Materials, private readonly t: TechMaterials, private readonly focus: Focus, private readonly parent: THREE.Object3D, private readonly desk: Station, private readonly tipStyle: TipStyle = 'origine') {
    const spec = v.spec;
    const lay = spec.layout!;
    const c: Ctx = { v, m, t, focus };
    const P = v.plan;
    const floor = (this.floor = 0.03 - P.reach.low);
    const xF = v.corners[0].x;
    const xR = v.corners[2].x;
    const [cx, cy, cz] = lay.crank;
    const eg = this.engine;
    parent.add(eg);
    const mech = v.gearbox.kind !== 'reducteur';
    const front = spec.drive?.front ?? 0;
    const across = lay.kind === 'transversal';
    const mid = lay.kind === 'central';
    const at: Places = (this.at = { bat: v3(...lay.aux), ecu: v3(0, 0, 0), alt: null, starter: null, pump: null, rail: null, abs: v3(0, 0, 0), booster: v3(0, 0, 0), coupler: null, gearbox: null, diffR: null, diffF: null, transfer: null, prop: null, hv: null, motors: [], inverters: [], exhaust: null });
    // du repère moteur au repère châssis
    eg.rotation.order = 'YXZ';
    if (across) eg.rotation.y = -Math.PI / 2;
    const ch = (p: THREE.Vector3): THREE.Vector3 => (across ? v3(cx - p.z, cy + p.y, eg.position.z + p.x) : p.clone().add(eg.position));

    // ================================================================ moteur thermique
    let fly = 0;
    let gap = 0;
    const hv = hvMaterials();
    const flat = (place: MotorPlace): number => {
      let i = 0;
      for (const u of v.power?.units ?? []) {
        if (u.place === place) return i;
        i += u.motors.length;
      }
      return -1;
    };
    const unitOf = (place: MotorPlace) => v.power?.unit(place);
    const specOf = (place: MotorPlace) => spec.electric!.motors.find((q) => q.place === place)!;
    if (v.thermal) {
      const pan = clamp(cy - floor - 0.03, 0.074, 0.17);
      const unit = (this.unit = new EngineUnit(v, m, t, focus, lay.pitch, pan));
      const k = unit.marks;
      if (across) eg.position.set(cx, cy, lay.flywheel - k.fly);
      else eg.position.set(lay.flywheel - k.fly, cy, 0);
      eg.add(unit.group);
      fly = k.fly;
      const crankU = unitOf('vilebrequin');
      if (crankU && crankU.ratio === 1) {
        // galette entre le bloc et le volant
        const s = specOf('vilebrequin');
        const mu = new MotorUnit(c, hv, eg, s, crankU.motors[0], flat('vilebrequin'), true, Math.PI / 2, 0.028);
        mu.group.position.x = fly - mu.L / 2 + 0.016;
        gap = mu.L + 0.006;
        this.rings.push({ m: mu, ratio: 1 });
        at.motors.push({ place: 'vilebrequin', at: ch(v3(mu.group.position.x, mu.R * 0.7, 0)), index: flat('vilebrequin'), radius: mu.R });
      } else if (crankU) this.beltMotor(c, hv, crankU.ratio, at, ch);
      fly -= gap;
      at.alt = ch(k.alternator);
      at.starter = ch(k.starter.clone().add(v3(0.08, 0, 0.03)));
      const railEnd = k.rail[1] ?? v3(0, 0, 0);
      at.rail = ch(railEnd);
    } else eg.position.set(cx, cy, cz);

    // ================================================================ embrayage, boîte
    const zoneR = v3(xR, lay.diffR, 0);
    const zoneF = v3(xF, lay.diffF, 0);
    let mirrorR = false;
    let mirrorF = false;
    if (mech) {
      this.coupler = new Coupler(c, eg, this.unit!.crank, fly);
      at.coupler = ch(v3(fly - 0.03, 0.11, 0));
      let start = 0;
      const boxU = unitOf('boite');
      if (boxU) {
        const mu = new MotorUnit(c, hv, eg, specOf('boite'), boxU.motors[0], flat('boite'), true, Math.PI / 2, 0.022);
        mu.group.position.x = fly - 0.122 - mu.L / 2;
        start = mu.L + 0.05;
        this.rings.push({ m: mu, ratio: 1 });
        at.motors.push({ place: 'boite', at: ch(v3(mu.group.position.x, mu.R * 0.7, 0)), index: flat('boite'), radius: mu.R });
      }
      const kind = v.gearbox.kind;
      const n = v.gearbox.gearCount;
      const [np0, nr0] = spec.gearbox.finalDrive;
      const teeth: [number, number] = nr0 > 58 ? [Math.max(9, Math.round((np0 * 58) / nr0)), 58] : [np0, nr0];
      if (across) {
        // boîte à gauche du moteur ; le pont est derrière, sur l'axe des roues
        const D: [number, number] = [lay.diffF - cy, cx - xF];
        const L = Math.hypot(...D);
        const u: [number, number] = [D[0] / L, D[1] / L];
        const turn = (r: number, a: number): [number, number] => [(u[0] * Math.cos(a) + u[1] * Math.sin(a)) * r, (u[1] * Math.cos(a) - u[0] * Math.sin(a)) * r];
        const auto = kind === 'automatique';
        const cvt = kind === 'cvt';
        const off = turn(cvt ? 0.17 : auto ? 0.142 : 0.086, cvt ? 0.72 : auto ? 0.82 : 0.62);
        const Cf = Math.hypot(D[0] - off[0], D[1] - off[1]);
        const mod = (2 * Cf) / (teeth[0] + teeth[1]);
        const pinion = (x: number): G => setUV(gearGeometry(teeth[0], mod, 0.034, 0.018).rotateZ(meshPhase(teeth[1], teeth[0])).rotateY(Math.PI / 2).translate(x, 0, 0), 8);
        const px = 0.03;
        let gv: GearView;
        let gx = fly - 0.101 - start - 0.045;
        if (cvt) {
          const vr = new Variator(c, eg, fly, off, null, start);
          gx = fly - 0.13 - start;
          // renvoi : la courroie garde le sens du moteur, un pignon intermédiaire remet les roues dans le bon sens
          this.idler(off, D, gx + 0.05, teeth, mod);
          gv = vr;
        } else if (auto) {
          const pl = new Planetary(c, eg, fly, start);
          this.counter(off, pl.end - 0.03, gx, pinion(0));
          gv = pl;
        } else {
          gv = new TwoShaft(c, eg, fly, off, pinion(px), start + 0.045);
          gx = fly - 0.101 - start - 0.045 + px;
        }
        this.gears = gv;
        zoneF.z = eg.position.z + (cvt ? gx + 0.05 : gx) - 0.05;
        this.diffF = new DiffUnit(c, parent, xF, lay.diffF, zoneF.z, spec.gearbox, 0, true, { mod, teeth, dz: 0.05 });
        this.diffCase(xF, lay.diffF, zoneF.z);
      } else if (mid) {
        const want = lay.diffR - 0.03 - cy;
        const dy = want < 0 ? clamp(want, -0.12, -0.076) : clamp(want, 0.076, 0.15); // moteur à plat : le pont passe sous l'arbre d'entrée
        start += Math.max(eg.position.x + fly - 0.101 - start - (xR - 0.135), 0);
        if (kind === 'automatique') {
          const dz = -Math.sqrt(Math.max(0.148 ** 2 - dy * dy, 0));
          const pl = new Planetary(c, eg, fly, start);
          this.counter([dy, dz], pl.end - 0.03, xR - 0.12 - eg.position.x, null);
          this.gears = pl;
          zoneR.z = dz;
          mirrorR = true;
        } else if (kind === 'cvt') {
          const dz = -Math.sqrt(0.17 ** 2 - dy * dy);
          this.gears = new Variator(c, eg, fly, [dy, dz], null, start);
          zoneR.z = dz;
        } else {
          this.gears = new TwoShaft(c, eg, fly, [dy, 0], null, start);
          mirrorR = mirrorF = true;
        }
        zoneR.y = cy + dy + 0.03;
        this.diffR = new DiffUnit(c, parent, xR, zoneR.y, zoneR.z, spec.gearbox, -1, true, undefined, mirrorR);
      } else {
        if (kind === 'automatique') this.gears = new Planetary(c, eg, fly, start);
        else if (kind === 'cvt') this.gears = new Variator(c, eg, fly, [-0.06, -0.16], null, start);
        else if (kind === 'double' || n > 7) this.gears = new TwoShaft(c, eg, fly, [-0.09, 0], null, start, true);
        else this.gears = new ThreeShaft(c, eg, fly, start);
        this.diffR = new DiffUnit(c, parent, xR, lay.diffR, 0, spec.gearbox, 1);
      }
      at.gearbox = (g) => ch(this.gears!.at(g));

      // ---------------------------------------------------------------- arbres, boîte de transfert
      const o = this.gears.out;
      const sg = mirrorF ? 1 : -1; // sens de rotation de l'arbre de sortie autour de X
      if (!across) {
        let x = o.x;
        if (front > 0) {
          const side = -0.2;
          const down: [number, number] = mid ? [clamp(floor + 0.09 - cy, -0.12, 0.02), side] : [clamp(lay.diffF - 0.03 - cy, -0.1, 0.02), side];
          x = mid ? this.gears.end - 0.045 : o.x - 0.02;
          this.transfer = new Transfer(c, eg, x, mid ? o.y : o.y, down, mid ? 0 : o.z, sg);
          at.transfer = ch(this.transfer.at);
          zoneF.z = side;
          this.diffF = new DiffUnit(c, parent, xF, lay.diffF, zoneF.z, spec.gearbox, -1, true, undefined, sg > 0);
          const a = ch(v3(x + 0.07, down[0], down[1]));
          const fp = new Prop(c, parent, this.diffF.gearAt.clone().add(v3(-0.0, 0, 0)), a, 0.72);
          this.props.push({ p: fp, sign: -sg, front: true }); // l'arbre est dessiné du pont vers la boîte : axe local opposé
          x -= 0.05;
        }
        if (!mid) {
          const a = ch(v3(x, o.y, o.z));
          const b = this.diffR!.gearAt.clone().add(v3(-0.03, 0, 0));
          const pr = new Prop(c, parent, b, a);
          this.props.push({ p: pr, sign: 1, front: false });
          at.prop = pr.mid;
        } else if (front > 0) at.prop = this.props[0].p.mid;
      }
    }

    // ================================================================ ponts et moteurs électriques
    const joint = (z: number, y: number, x: number, half: number): [THREE.Vector3, THREE.Vector3] => [v3(x, y, z - half), v3(x, y, z + half)];
    let jF: [THREE.Vector3, THREE.Vector3] | null = this.diffF ? joint(zoneF.z, lay.diffF, xF, 0.115) : null;
    let jR: [THREE.Vector3, THREE.Vector3] | null = this.diffR ? joint(zoneR.z, zoneR.y, xR, this.diffR && !mid && lay.kind === 'long' ? 0.29 : 0.115) : null;
    if (this.diffF) at.diffF = v3(xF, lay.diffF + 0.08, zoneF.z);
    if (this.diffR) at.diffR = v3(xR, zoneR.y + 0.08, zoneR.z);
    for (const place of ['avant', 'arriere'] as const) {
      const u = unitOf(place);
      if (!u) continue;
      const s = specOf(place);
      const isF = place === 'avant';
      const x = isF ? xF : xR;
      const y = isF ? lay.diffF : zoneR.y;
      const own = isF ? this.diffF : this.diffR; // pont mécanique déjà présent
      const z0 = isF ? zoneF.z : zoneR.z;
      const twin = u.count === 2;
      const size = motorSize(s, false);
      const crowded = isF && v.thermal && (lay.kind === 'long' || across);
      let gear: number[];
      let body: (1 | -1)[];
      if (twin) {
        const g0 = own ? 0.1 : crowded ? 0.17 : 0.05;
        gear = [z0 * (own ? 1 : 0) - g0, z0 * (own ? 1 : 0) + g0];
        body = [-1, 1];
      } else if (own) {
        gear = [z0 + (z0 < -0.05 ? -0.105 : 0.105)];
        body = [z0 < -0.05 ? -1 : 1];
      } else if (crowded) {
        gear = [-0.14];
        body = [-1];
      } else {
        gear = [0.09];
        body = [-1];
      }
      const e = new EAxle(c, hv, parent, s, u.motors, flat(place), { x, y, gear, body, ahead: isF ? 1 : own && mid ? 1 : 1, up: isF && crowded ? -0.02 : 0.02 });
      this.eaxles.push({ e, front: isF, twin });
      e.motors.forEach((mu, i) => {
        const w = v3(x + (isF ? 1 : 1) * 0, 0, 0);
        void w;
        const wp = v3(x - mu.group.position.z, y + mu.group.position.y, mu.group.position.x);
        at.motors.push({ place, at: wp.clone().add(v3(0, mu.R * 0.8, 0)), index: flat(place) + i, radius: mu.R });
      });
      if (!twin && !own) {
        // différentiel nu, serré contre la grande roue
        const zd = gear[0] + (crowded ? -0.075 : -0.078);
        const d = new DiffUnit(c, parent, x, y, zd, spec.gearbox, 0, false);
        if (isF) this.diffF = d;
        else this.diffR = d;
        const j = joint(zd, y, x, 0.105);
        if (isF) jF = j;
        else jR = j;
        if (isF) at.diffF = v3(x, y + 0.06, zd);
        else at.diffR = v3(x, y + 0.06, zd);
      } else if (twin && !own) {
        const j: [THREE.Vector3, THREE.Vector3] = [v3(x, y, gear[0] - 0.05), v3(x, y, gear[1] + 0.05)];
        if (isF) jF = j;
        else jR = j;
      }
      void size;
      e.inverterAt.forEach((p, i) => {
        if (this.inverters.length > flat(place) + 4) return;
        const inv = new Inverter(c, hv, parent, p, u.motors[i], flat(place) + i, 0.86);
        this.inverters.push(inv);
        at.inverters.push(p.clone().add(v3(0, 0.04, 0)));
      });
    }
    this.joints.push(...(jF ?? joint(0, lay.diffF, xF, 0.12)), ...(jR ?? joint(0, lay.diffR, xR, 0.12)));

    // ================================================================ haute tension
    if (v.power && lay.hv) {
      const pack = (this.pack = new HvPack(c, hv, parent, lay.hv.at, lay.hv.size, lay.hv.floor));
      at.hv = v3(lay.hv.at[0], lay.hv.at[1] + lay.hv.size[1] / 2, lay.hv.at[2]);
      const cables = (this.cables = new HvCables(c, hv, parent));
      // moteurs annulaires : leur onduleur est accroché au tablier, ou au-dessus de la boîte d'un moteur central
      for (const place of ['vilebrequin', 'boite'] as const) {
        const u = unitOf(place);
        if (!u) continue;
        const p = mid ? v3(eg.position.x + 0.1, Math.min(cy + 0.36, P.at(-1.5, 0.45, 0)[1] - 0.05), -0.36 * (place === 'boite' ? 1 : -1)) : v3(lay.aux[0] - (place === 'boite' ? 0.02 : 0.26), lay.aux[1] + 0.02, -Math.abs(lay.aux[2]) - 0.03);
        const inv = new Inverter(c, hv, parent, p, u.motors[0], flat(place), 0.92);
        this.inverters.push(inv);
        at.inverters.push(p.clone().add(v3(0, 0.05, 0)));
        const tgt = at.motors.find((q) => q.place === place)!.at;
        for (const a of inv.ac) cables.tube(smooth([a, a.clone().lerp(tgt, 0.4).add(v3(0, 0.03, 0)), tgt.clone().add(v3(0, 0.02, (a.z - p.z) * 0.6))]), 0.0062, 30);
      }
      const all = [...this.eaxles.flatMap((q) => q.e.motors.map((x) => x.motor)), ...(['vilebrequin', 'boite'] as const).flatMap((q) => unitOf(q)?.motors ?? [])];
      this.inverters.forEach((inv, i) => {
        const [a, b] = pack.terminals;
        for (const [k, from] of [a, b].entries()) {
          const to = inv.dc.clone().add(v3(0, 0, (k - 0.5) * 0.045));
          const curve = smooth(this.route(from, to, (k - 0.5) * 0.034 + 0.06 * (i % 2 ? 1 : -1)));
          if (k) cables.tube(curve, 0.0078, 80);
          else cables.link(curve, [all[i]], 0.0078);
        }
      });
      // prise de charge derrière sa trappe, sauf pour les petites batteries qui se remplissent en roulant
      const socket = portsOf(v).charge;
      if (socket) {
        const s = v3(socket.at[0], socket.at[1], socket.at[2] - socket.side * 0.025);
        const curve = smooth([s, s.clone().add(v3(0.03, -0.06, -socket.side * 0.12)), v3(s.x + 0.12, floor + 0.16, socket.side * 0.5), pack.terminals[0].clone().add(v3(-0.12, 0.03, socket.side * 0.1)), pack.terminals[0]]);
        cables.tube(curve, 0.0088, 70);
        put(setUV(merge([cyl(0.045, 0.03, 'z', 26).translate(s.x, s.y, s.z), cyl(0.012, 0.036, 'z', 14).translate(s.x, s.y + 0.018, s.z), cyl(0.008, 0.036, 'z', 12).translate(s.x + 0.016, s.y - 0.012, s.z), cyl(0.008, 0.036, 'z', 12).translate(s.x - 0.016, s.y - 0.012, s.z)]), 6), t.plastic, parent, focus, ['traction']);
      }
    }

    // ================================================================ circuit 12 V
    this.lowVoltage(at, ch);
    // ================================================================ carburant
    if (v.thermal) {
      const tk = spec.fuel.tank;
      const pump = (at.pump = v3(tk.cx + spec.fuel.pickup.x, tk.cy + tk.ly / 2, tk.cz + spec.fuel.pickup.z));
      const FU: System[] = ['carburant'];
      const rails = this.unit!.marks.rail.map(ch);
      const first = rails[0];
      const line = smooth([pump.clone().add(v3(0, 0.03, 0)), ...this.route(pump.clone().add(v3(0.04, 0.05, 0)), first, -0.24)]);
      put(tubeOf(line, 0.0068, 160), t.fuelLine, parent, focus, FU);
      const add = (cv: THREE.Curve<THREE.Vector3>, sp: number): void => {
        const f = new FlowLine(cv, sp, 0.0062, t.fuelBead);
        parent.add(focus.tag(f.mesh, ['carburant', 'moteur'], true));
        this.fuelFlow.push(f);
      };
      add(line, 0.075);
      for (let i = 0; i < rails.length; i += 2) {
        add(new THREE.LineCurve3(rails[i], rails[i + 1]), 0.05);
        if (i) {
          const x = smooth([rails[0], rails[0].clone().lerp(rails[i], 0.5).add(across ? v3(0, 0.02, -0.05) : v3(-0.05, 0.02, 0)), rails[i]]);
          put(tubeOf(x, 0.0068, 30), t.fuelLine, parent, focus, FU);
          add(x, 0.06);
        }
      }
      put(setUV(merge([cyl(0.024, tk.ly * 0.8, 'y', 18).translate(pump.x, tk.cy, pump.z), cyl(0.034, 0.008, 'y', 18).translate(pump.x, tk.cy - tk.ly / 2 + 0.008, pump.z)]), 6), t.darkAlu, parent, focus, ['carburant', 'electricite']);
      this.catMat = this.exhaust(at, ch);
    }

    // ================================================================ freins
    const FR: System[] = ['freins'];
    const { pedal } = desk;
    const bz = pedal.brakeZ;
    const by = pedal.rod;
    const bx = pedal.x;
    const boosterG = merge([new THREE.CylinderGeometry(0.105, 0.105, 0.075, 40, 1, true).rotateZ(Math.PI / 2), new THREE.SphereGeometry(0.105, 32, 8, 0, TAU, 0, Math.PI / 2).scale(1, 0.28, 1).rotateZ(-Math.PI / 2).translate(0.037, 0, 0), new THREE.SphereGeometry(0.105, 32, 8, 0, TAU, 0, Math.PI / 2).scale(1, 0.28, 1).rotateZ(Math.PI / 2).translate(-0.037, 0, 0)]).translate(bx + 0.06, by, bz);
    put(boosterG, t.caseGlass, parent, focus, FR, true, 4);
    this.diaphragm = put(cyl(0.098, 0.005, 'x', 36), t.belt, parent, focus, FR);
    this.diaphragm.position.set(bx + 0.06, by, bz);
    this.pushrod = put(cyl(0.007, 0.16, 'x', 12), m.chrome, parent, focus, FR);
    this.pushrod.position.set(bx + 0.02, by, bz);
    put(new THREE.CylinderGeometry(0.021, 0.021, 0.16, 24, 1, true).rotateZ(Math.PI / 2).translate(bx + 0.18, by, bz), t.caseGlass, parent, focus, FR, true, 4);
    for (let i = 0; i < 2; i++) this.mc.push(put(merge([cyl(0.0185, 0.012, 'x', 24), cyl(0.0185, 0.004, 'x', 24).translate(0.014, 0, 0), cyl(0.006, 0.03, 'x', 10).translate(0.01, 0, 0)]), t.brakePiston, parent, focus, FR));
    this.mc.forEach((p) => p.position.set(0, by, bz));
    put(roundedBox(0.13, 0.05, 0.06, 0.01).translate(bx + 0.18, by + 0.058, bz), t.reservoir, parent, focus, FR);
    at.booster.set(bx + 0.06, by + 0.1, bz);
    const abs = at.abs.set(...P.at(0.98, -0.1, -0.52));
    put(roundedBox(0.09, 0.07, 0.07, 0.006).translate(abs.x, abs.y, abs.z), t.darkAlu, parent, focus, FR);
    put(cyl(0.024, 0.05, 'x', 18).translate(abs.x - 0.068, abs.y, abs.z), t.plastic, parent, focus, FR);
    this.absLed = new THREE.MeshBasicMaterial({ color: 0x20242b, toneMapped: false });
    put(new THREE.SphereGeometry(0.009, 12, 8).translate(abs.x, abs.y + 0.04, abs.z), this.absLed, parent, focus, FR);
    const inF = v.corners[0].geom.springTop[0] - 0.04;
    const inR = v.corners[2].geom.springTop[0] - 0.04;
    const wy = v.corners[0].geom.wheel0[1];
    this.hoseStart.push(v3(xF - 0.12, wy + 0.13, -inF), v3(xF - 0.12, wy + 0.13, inF), v3(xR + 0.16, wy + 0.07, -inR), v3(xR + 0.16, wy + 0.07, inR));
    const H = this.hoseStart;
    const fy = floor + 0.045;
    const zl = -Math.min(P.reach.side - 0.45, 0.62);
    const lines = [
      smooth([abs, abs.clone().add(v3(0.03, 0.07, -0.03)), H[0]]),
      smooth([abs, v3(abs.x - 0.05, abs.y + 0.05, abs.z + 0.05), v3(...P.at(0.8, 0.28, -0.3)), v3(...P.at(0.8, 0.28, 0.3)), v3(H[1].x - 0.06, H[1].y + 0.05, H[1].z - 0.04), H[1]]),
      smooth([abs, v3(abs.x - 0.16, fy + 0.02, zl), v3((abs.x + H[2].x) / 2, fy, zl), v3(H[2].x + 0.25, fy + 0.02, zl), H[2]]),
      smooth([abs, v3(abs.x - 0.19, fy, zl + 0.03), v3((abs.x + H[3].x) / 2, fy - 0.015, zl + 0.03), v3(H[3].x + 0.3, fy, zl * 0.6), v3(H[3].x + 0.24, fy + 0.02, H[3].z * 0.5), H[3]]),
    ];
    const lineMat = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color: 0x3c8f63, roughness: 0.35, metalness: 0.2, emissive: 0x25ff8f, emissiveIntensity: 0 });
    for (const l of lines) {
      const mat = lineMat();
      this.lineMats.push(mat);
      put(tubeOf(l, 0.0052, 110), mat, parent, focus, FR);
    }
    const feed = lineMat();
    this.lineMats.push(feed);
    for (const x of [bx + 0.15, bx + 0.23]) put(tubeOf(smooth([v3(x, by - 0.02, bz), v3(x + 0.06, by - 0.09, bz - 0.04), v3(abs.x - 0.09, abs.y + 0.05, abs.z + 0.02), abs]), 0.0052, 40), feed, parent, focus, FR);

    // ================================================================ efforts
    const only: Tag[] = ['chaine', 'only'];
    const arcAt = (host: THREE.Object3D, p: THREE.Vector3, R: number, ref: number, torque: (v: Vehicle) => number, wheel = false): void => {
      const a = new TorqueArc(t.torque, R, wheel);
      a.group.position.copy(p);
      host.add(focus.tag(a.group, only, true));
      this.arcs.push({ arc: a, torque, ref });
    };
    if (this.unit) {
      const big = Math.max(260, Math.max(...spec.engine.torqueCurve.map((q) => q[1])) * 0.6);
      arcAt(eg, v3(this.unit.marks.front + 0.04, 0, 0), 0.1, big, (x) => x.engine.gasMean);
      if (mech) arcAt(eg, v3(fly - 0.075, 0, 0), 0.185, big, (x) => x.clutchTorque);
      if (at.prop && !across && !mid) arcAt(parent, at.prop, 0.075, big * 3.5, (x) => x.clutchTorque * Math.abs(x.gearbox.ratio));
    }
    v.corners.forEach((q, i) => {
      if (!q.axle.driven) return;
      const drive = (x: Vehicle): number => (i === 0 ? x.driveFL : i === 1 ? x.driveFR : i === 2 ? x.driveL : x.driveR);
      arcAt(parent, v3(q.x, q.geom.wheel0[1], q.side * (q.geom.wheel0[0] + q.axle.tire.width / 2 + 0.1)), 0.24, Math.max(2200, spec.mass * 1.4), drive, true);
      const a = new Arrow(t.grip, 0.02);
      parent.add(focus.tag(a.group, only, true));
      this.thrust.push({ a, i });
    });

    this.ports = {
      throttle: this.unit?.marks.throttle ? ch(this.unit.marks.throttle) : null,
      clutch: this.coupler && this.coupler.kind !== 'hydraulique' ? ch(v3(fly, 0, 0)) : null,
      coolant: this.unit ? [ch(v3(this.unit.marks.front - 0.07, this.unit.marks.deck * 0.72, -0.1)), ch(v3(this.unit.marks.front - 0.05, 0.08, -0.09))] : null,
      block: this.unit ? ch(v3(0, 0.14, 0.1)) : v3(...lay.crank),
      sump: this.unit ? ch(v3(0, -0.12, 0.08)) : v3(...lay.crank),
    };
    this.labels = buildLabels(this, v);
  }

  // ------------------------------------------------------------------ morceaux d'assemblage
  /** Arbre de renvoi parallèle à la boîte : il ramène le couple de la sortie arrière vers le pont. */
  private counter(off: [number, number], from: number, to: number, pinion: G | null): void {
    const { t, focus } = this;
    const C = Math.hypot(...off);
    const g = new THREE.Group();
    g.position.set(0, off[0], off[1]);
    this.engine.add(g);
    const n = Math.round(C / 0.0032);
    const gear = (): G => setUV(gearGeometry(n, C / n, 0.024, 0.016).rotateY(Math.PI / 2), 8);
    put(gear().translate(from, 0, 0), t.gearFree, g, focus, TR);
    const own = new THREE.Group();
    this.engine.add(own);
    put(gear().translate(from, 0, 0), t.gearIn, own, focus, TR);
    put(setUV(flutedShaft(0.018, Math.abs(to - from) + 0.05, 10, 'x').translate((to + from) / 2, 0, 0), 6), t.prop, g, focus, TR);
    if (pinion) put(pinion.translate(to, 0, 0), t.gearLit, g, focus, TR);
    this.spins.push({ g, w: (k) => k.prop }, { g: own, w: (k) => -k.prop });
  }

  /** Pignon intermédiaire entre la poulie menée d'un variateur et la grande roue du pont. */
  private idler(from: [number, number], to: [number, number], x: number, teeth: [number, number], mod: number): void {
    const { t, focus } = this;
    void mod;
    const d = [to[0] - from[0], to[1] - from[1]];
    const L = Math.hypot(d[0], d[1]);
    // trois roues en ligne brisée : pignon, renvoi, couronne
    const g = new THREE.Group();
    const p = new THREE.Group();
    const k = 0.42;
    const side = 0.03;
    const at = [from[0] + d[0] * k - (d[1] / L) * side, from[1] + d[1] * k + (d[0] / L) * side];
    g.position.set(0, at[0], at[1]);
    p.position.set(0, from[0], from[1]);
    this.engine.add(g, p);
    const r1 = Math.hypot(at[0] - from[0], at[1] - from[1]);
    const mm = r1 / (teeth[0] + 6);
    put(setUV(gearGeometry(teeth[0], mm, 0.03, 0.016).rotateY(Math.PI / 2).translate(x, 0, 0), 8), t.gearLit, p, focus, TR);
    put(setUV(merge([gearGeometry(12, mm, 0.03, 0.01).rotateY(Math.PI / 2).translate(x, 0, 0), cyl(0.011, 0.08, 'x', 16).translate(x, 0, 0)]), 8), t.gearFree, g, focus, TR);
    this.spins.push({ g: p, w: (c) => -c.prop }, { g, w: (c) => (c.prop * teeth[0]) / 12 });
  }

  /** Carter en verre autour de la couronne droite d'une traction. */
  private diffCase(x: number, y: number, z: number): void {
    put(new THREE.CylinderGeometry(0.112, 0.112, 0.15, 44, 1, true).rotateX(Math.PI / 2).translate(x, y, z), this.t.caseGlass, this.parent, this.focus, TR, true, 4);
  }

  /** Alterno-démarreur 48 V : un petit moteur entraîné par sa propre courroie, de l'autre côté du bloc. */
  private beltMotor(c: Ctx, hv: ReturnType<typeof hvMaterials>, ratio: number, at: Places, ch: (p: THREE.Vector3) => THREE.Vector3): void {
    const u = this.v.power!.unit('vilebrequin')!;
    const s = this.v.spec.electric!.motors.find((q) => q.place === 'vilebrequin')!;
    let i = 0;
    for (const q of this.v.power!.units) {
      if (q === u) break;
      i += q.motors.length;
    }
    const k = this.unit!.marks;
    const p = v3(k.front + 0.045, 0.1, 0.205);
    const mu = new MotorUnit(c, hv, this.engine, s, u.motors[0], i, false, Math.PI / 2, 0.008);
    mu.group.position.set(p.x - 0.03 - mu.L / 2, p.y, p.z);
    const r = 0.066 / ratio;
    put(setUV(cyl(r, 0.02, 'x', 26).translate(0.03 + mu.L / 2, 0, 0), 8), this.t.darkAlu, mu.rotor, this.focus, ['traction', 'moteur']);
    this.unit!.accessory(p, r, 0.066);
    this.rings.push({ m: mu, ratio });
    at.motors.push({ place: 'vilebrequin', at: ch(mu.group.position.clone().add(v3(0, mu.R, 0))), index: i, radius: mu.R });
  }

  /** Chemin sous le plancher entre deux points de la voiture. */
  private route(a: THREE.Vector3, b: THREE.Vector3, z: number): THREE.Vector3[] {
    const y = this.floor + 0.055;
    const s = Math.sign(b.x - a.x) || 1;
    const d = Math.abs(b.x - a.x);
    if (d < 0.5) return [a, a.clone().lerp(b, 0.5).add(v3(0, 0.05, 0)), b];
    const lane = z + (Math.abs(a.z) > 0.3 ? 0 : 0);
    return [a, v3(a.x + s * 0.1, (a.y + y) / 2, a.z * 0.6 + lane * 0.4), v3(a.x + s * 0.2, y, lane), v3((a.x + b.x) / 2, y, lane), v3(b.x - s * 0.22, y, lane), v3(b.x - s * 0.1, (b.y + y) / 2, b.z * 0.6 + lane * 0.4), b];
  }

  private lowVoltage(at: Places, ch: (p: THREE.Vector3) => THREE.Vector3): void {
    const { v, t, m, focus, parent } = this;
    const lay = v.spec.layout!;
    const bat = at.bat;
    const nose = !v.plan.mid;
    const bg = new THREE.Group();
    bg.position.copy(bat);
    parent.add(bg);
    this.carried.push({ g: bg, p: bat.clone() });
    const bp = buildBattery();
    put(bp.shell, t.battery, bg, focus, EL, true, 4);
    put(bp.plates, t.lead, bg, focus, EL);
    put(bp.posts, m.steel, bg, focus, EL);
    put(bp.capPlus, t.cablePlus, bg, focus, EL);
    put(bp.capMinus, t.cableMinus, bg, focus, EL);
    for (const x of bp.cellX) {
      const q = put(bp.cell, t.charge, bg, focus, EL);
      q.position.set(x, -0.082, 0.079);
      this.cells.push(q);
    }
    const ecu = at.ecu.set(lay.aux[0] + (nose ? 0.02 : 0.1), lay.aux[1] + 0.06, -Math.abs(lay.aux[2]) + (v.power?.unit('boite') || v.power?.unit('vilebrequin') ? 0.18 : 0.02));
    const ecuG = merge([roundedBox(0.17, 0.035, 0.12, 0.006), ...Array.from({ length: 7 }, (_, i) => box(0.004, 0.01, 0.11, (i - 3) * 0.022, 0.022, 0)), box(0.1, 0.02, 0.025, 0, 0, 0.07)]).translate(ecu.x, ecu.y, ecu.z);
    put(setUV(ecuG, 6), t.plastic, parent, focus, EL);
    this.onBody.push(ecuG);
    const plus = bat.clone().add(v3(0.095, 0.115, 0.055));
    const minus = bat.clone().add(v3(-0.095, 0.115, 0.055));
    const wire = (c: THREE.CatmullRomCurve3, r: number, mat: THREE.Material, amps: (v: Vehicle) => number): void => {
      const tube = tubeOf(c, r, 80);
      this.onBody.push(tube);
      put(tube, mat, parent, focus, EL);
      const f = new FlowLine(c, 0.055, r * 1.75, t.current);
      parent.add(focus.tag(f.mesh, EL, true));
      this.wires.push({ flow: f, amps });
    };
    const via = (a: THREE.Vector3, b: THREE.Vector3, lane: number): THREE.CatmullRomCurve3 => smooth([a, a.clone().add(v3(0, 0.05, 0.01)), ...this.route(a.clone().add(v3(-0.03, 0.02, 0.02)), b, lane)]);
    if (this.unit) {
      const k = this.unit.marks;
      const s = ch(k.starter.clone().add(v3(0.135, 0.066, 0.008)));
      const a = ch(k.alternator.clone().add(v3(-0.115, 0.03, 0)));
      if (!v.power) wire(via(plus, s, 0.2), 0.0065, t.cablePlus, (x) => x.electrical.starterCurrent);
      const back = via(plus, a, 0.17);
      wire(smooth([...back.points].reverse()), 0.0055, t.cablePlus, (x) => x.electrical.alternatorCurrent);
      wire(via(minus, ch(v3(0.04, -0.02, 0.09)), 0.23), 0.0065, t.cableMinus, (x) => x.electrical.batteryCurrent);
      const inj = ch(v3(-0.03, k.deck + 0.05, -0.08));
      wire(smooth([v3(ecu.x, ecu.y + 0.02, ecu.z + 0.08), v3((ecu.x + inj.x) / 2, Math.max(ecu.y, inj.y) + 0.05, (ecu.z + inj.z) / 2), inj]), 0.0035, t.cableSig, (x) => (x.engine.ignition && x.engine.ecuPowered ? 8 : 0));
    } else {
      // voiture électrique : un convertisseur abaisse la haute tension à 13,8 V
      const dc = v3(bat.x - 0.24, bat.y + 0.02, bat.z - 0.02);
      const g = merge([roundedBox(0.13, 0.09, 0.14, 0.008), ...Array.from({ length: 6 }, (_, i) => box(0.12, 0.012, 0.005, 0, 0.05, -0.05 + i * 0.02))]).translate(dc.x, dc.y, dc.z);
      put(setUV(g, 6), t.darkAlu, parent, focus, ['electricite', 'traction']);
      at.alt = dc.clone().add(v3(0, 0.05, 0));
      wire(smooth([dc.clone().add(v3(0.06, 0.03, 0.04)), dc.clone().add(v3(0.1, 0.12, 0.06)), plus.clone().add(v3(-0.04, 0.05, 0)), plus]), 0.0055, t.cablePlus, (x) => x.electrical.alternatorCurrent);
      wire(smooth([v3(minus.x - 0.02, floorOf(this.floor), minus.z + 0.06), minus.clone().add(v3(-0.03, -0.02, 0.05)), minus]), 0.0065, t.cableMinus, (x) => x.electrical.batteryCurrent);
    }
  }

  /** Ligne d'échappement : descentes, catalyseurs, tubes sous le plancher, silencieux, sorties. */
  private exhaust(at: Places, ch: (p: THREE.Vector3) => THREE.Vector3): THREE.MeshStandardMaterial {
    const { v, t, m, focus, parent, floor } = this;
    const lay = v.spec.layout!;
    const outs = this.unit!.marks.outlets.map(ch);
    const y = floor + 0.045;
    const tail = -v.plan.reach.rear + (v.plan.id === 'origine' ? 0.04 : 0.06);
    const xR = v.corners[2].x;
    const pipe: G[] = [];
    const cat: G[] = [];
    const tube = (p: THREE.Vector3[], r: number, seg = 90): void => void pipe.push(new THREE.TubeGeometry(smooth(p, 0.3), seg, r, 14, false));
    const n = v.spec.engine.cylinders;
    const r = clamp(0.022 + 0.0016 * n, 0.026, 0.044);
    const half = Math.max(0.24, Math.min(v.plan.reach.side - 0.5, 0.56));
    const two = outs.length > 1 && n >= 6;
    // sorties : une par ligne, à la hauteur du bas du bouclier
    const tipY = Math.max(floor + 0.07, v.plan.at(-2.3, -0.17, 0.4)[1]);
    const wellY = floor + 0.13;
    const ends: P3[] = [];
    const silencer = (x: number, z: number, L: number, R: number): void => {
      pipe.push(cyl(R, L, 'z', 32).translate(x, wellY, z), cyl(R + 0.004, 0.012, 'z', 32).translate(x, wellY, z + L / 2), cyl(R + 0.004, 0.012, 'z', 32).translate(x, wellY, z - L / 2));
    };
    const catAt = (p: THREE.Vector3, axis: 'x' | 'y', L = 0.14): void => void cat.push(cyl(0.056, L, axis, 28).translate(p.x, p.y, p.z), cyl(0.056, 0.03, axis, 28, 0.034).translate(p.x + (axis === 'x' ? L / 2 + 0.014 : 0), p.y + (axis === 'y' ? L / 2 + 0.014 : 0), p.z));
    if (lay.kind === 'central') {
      const sx = Math.max(tail + 0.24, xR - 0.72);
      outs.forEach((o, i) => {
        const s = outs.length > 1 ? Math.sign(o.z) || (i ? 1 : -1) : 1;
        const cz = s * Math.max(0.3, Math.abs(o.z) + 0.05);
        const c = v3(o.x - 0.2, Math.max(o.y - 0.04, wellY), cz);
        tube([o, v3(o.x - 0.06, o.y - 0.02, (o.z + cz) / 2), c, v3((c.x + sx) / 2, (c.y + wellY) / 2 + 0.03, cz), v3(sx + 0.05, wellY, s * 0.26)], r, 60);
        catAt(c, 'x');
      });
      silencer(sx, 0, half * 1.7, 0.082);
      for (const s of [-1, 1]) for (const d of [-0.05, 0.05]) ends.push([sx - 0.05, wellY, s * half * 0.52 + d]);
    } else {
      const sx = Math.min(xR - 0.42, tail + 0.24);
      const lanes = two ? [-1, 1] : [1];
      const zl = lay.hv?.floor ? half + 0.06 : 0.24;
      for (const s of lanes) {
        const mine = two ? outs.filter((o, i) => (across(lay.kind) ? (i % 2 ? 1 : -1) : Math.sign(o.z) || (i % 2 ? 1 : -1)) === s) : outs;
        const join = v3(Math.min(...outs.map((o) => o.x)) - (across(lay.kind) ? 0.62 : 0.34), y + 0.02, s * (two ? 0.2 : zl * 0.8));
        for (const o of mine) {
          const dn = across(lay.kind) ? v3(o.x + 0.02, y + 0.01, o.z) : v3(o.x - 0.05, (o.y + y) / 2, o.z + 0.02 * s);
          tube([o, dn, v3((dn.x + join.x) / 2, across(lay.kind) ? y - 0.005 : (dn.y + y) / 2, (dn.z + join.z) / 2), join], r, 50);
        }
        catAt(v3(join.x - 0.08, y + 0.02, join.z), 'x', 0.16);
        const zz = s * (two ? 0.2 : zl);
        tube([join, v3(join.x - 0.25, y + 0.012, zz), v3((join.x + xR) / 2, y + 0.005, zz), v3(xR + 0.25, y + 0.01, s * 0.3), v3(xR - 0.05, Math.max(y + 0.02, lay.diffR - 0.13), s * 0.34), v3(sx + 0.12, wellY - 0.01, s * 0.3), v3(sx, wellY, s * 0.24)], r);
        if (two) {
          silencer(sx, s * half * 0.62, half * 0.62, 0.074);
          for (const d of [-0.045, 0.045]) ends.push([sx - 0.05, wellY, s * half * 0.72 + d]);
        }
      }
      if (!two) {
        silencer(sx, 0.16, half * 0.95, 0.078);
        ends.push([sx - 0.05, wellY, half * 0.62]);
        if (n >= 4 && r > 0.028) ends.push([sx - 0.05, wellY, half * 0.62 - 0.085]);
      }
    }
    put(setUV(merge(pipe), 4), m.exhaust, parent, focus, []);
    const mat = t.manifold.clone();
    put(setUV(merge(cat), 5), mat, parent, focus, []);
    // embouts polis, visibles caisse fermée
    const R = clamp(r * 1.25, 0.032, 0.048);
    const tips: G[] = [];
    const holes: G[] = [];
    const kind = this.tipStyle;
    // sorties doublées : deux embouts côte à côte au bout de chaque tube
    const outs2 = kind === 'doubles' ? ends.flatMap(([x, yy, z]) => [-1, 1].map((e): P3 => [x, yy, z + e * R * 0.98])) : ends;
    const K = kind === 'gros' ? R * 1.42 : kind === 'doubles' ? R * 0.86 : R;
    for (const [x, yy, z] of outs2) {
      this.tips.push([kind === 'caches' ? tail + 0.12 : tail, tipY, z]);
      if (kind === 'caches') continue;
      if (kind === 'carres') {
        const s = new THREE.Shape();
        const rect = (q: THREE.Shape | THREE.Path, w: number, h: number, c: number): void => {
          q.moveTo(-w + c, -h);
          q.lineTo(w - c, -h);
          q.quadraticCurveTo(w, -h, w, -h + c);
          q.lineTo(w, h - c);
          q.quadraticCurveTo(w, h, w - c, h);
          q.lineTo(-w + c, h);
          q.quadraticCurveTo(-w, h, -w, h - c);
          q.lineTo(-w, -h + c);
          q.quadraticCurveTo(-w, -h, -w + c, -h);
        };
        rect(s, R * 1.75, R * 0.92, R * 0.35);
        const h = new THREE.Path();
        rect(h, R * 1.6, R * 0.78, R * 0.28);
        s.holes.push(h);
        tips.push(new THREE.ExtrudeGeometry(s, { depth: 0.13, bevelEnabled: true, bevelSize: 0.0015, bevelThickness: 0.0015, bevelSegments: 2 }).rotateY(-Math.PI / 2).translate(tail + 0.118, tipY, z));
        holes.push(new THREE.BoxGeometry(0.004, R * 1.5, R * 3.1).translate(tail + 0.05, tipY, z));
        continue;
      }
      if (kind !== 'origine') {
        tips.push(new THREE.TubeGeometry(smooth([v3(x, yy, z), v3((x + tail) / 2, (yy + tipY) / 2, z), v3(tail + 0.07, tipY, z), v3(tail - 0.022, tipY, z)]), 24, K * 0.94, 26, false));
        tips.push(new THREE.TorusGeometry(K * 0.96, 0.0052, 12, 34).rotateY(Math.PI / 2).translate(tail - 0.022, tipY, z));
        holes.push(cyl(K * 0.9, 0.004, 'x', 26).translate(tail + 0.05, tipY, z));
        continue;
      }
      tips.push(new THREE.TubeGeometry(smooth([v3(x, yy, z), v3((x + tail) / 2, (yy + tipY) / 2, z), v3(tail + 0.07, tipY, z), v3(tail - 0.012, tipY, z)]), 24, R * 0.9, 18, false));
      tips.push(new THREE.TorusGeometry(R * 0.93, 0.0042, 10, 28).rotateY(Math.PI / 2).translate(tail - 0.012, tipY, z));
      holes.push(cyl(R * 0.86, 0.004, 'x', 22).translate(tail + 0.05, tipY, z));
    }
    const g = new THREE.Group();
    if (tips.length) {
      const tm = new THREE.Mesh(setUV(merge(tips), 5), kind === 'noirs' ? new THREE.MeshStandardMaterial({ color: 0x131417, roughness: 0.3, metalness: 0.7 }) : m.chrome);
      tm.castShadow = true;
      g.add(tm, new THREE.Mesh(merge(holes), new THREE.MeshBasicMaterial({ color: 0x050505 })));
    }
    this.outer.push(g);
    at.exhaust = v3(...(ends[0] ?? [tail, y, 0]));
    return mat;
  }

  get hoseMaterials(): THREE.Material[] {
    return this.lineMats.slice(0, 4);
  }
  joint(i: number): THREE.Vector3 {
    return this.joints[i];
  }
  wheelAngle(i: number): number {
    const k = this.clock;
    return i === 0 ? k.frontLeft : i === 1 ? k.frontRight : i === 2 ? k.left : k.right;
  }

  // ------------------------------------------------------------------ image par image
  /** Mécanique cachée par la caisse : seul le levier, visible du siège, continue de bouger. */
  idle(dt: number, rate: number): void {
    const real = dt / Math.max(rate, 1e-3);
    this.time += real;
    this.moveShift(real);
  }

  update(dt: number, rate: number, slow: boolean): void {
    const { v, clock: k, t } = this;
    const real = dt / Math.max(rate, 1e-3);
    this.time += real;
    k.update(v, dt, rate, slow);
    this.moveShift(real);
    this.engine.rotation.x = v.mountAngle;
    this.unit?.update(k, dt, real);
    this.coupler?.update(k, this.unit!.crank.rotation.x);
    this.gears?.update(k, this.shift, real);
    for (const s of this.spins) s.g.rotation.x = s.w(k);
    this.transfer?.update(k);
    for (const p of this.props) p.p.update(p.sign * k.prop);
    // les ponts : satellites immobiles dans la cage tant que les deux roues tournent pareil
    this.diffR?.update(k.carrier, k.left, k.right, k.spider, k.prop);
    this.diffF?.update(k.carrierF, k.frontLeft, k.frontRight, (k.frontLeft - k.frontRight) * 0.5, k.prop);
    for (const q of this.rings) q.m.update(k);
    for (const q of this.eaxles) q.e.update(k, q.front ? (q.twin ? [k.frontLeft, k.frontRight] : [k.carrierF]) : q.twin ? [k.left, k.right] : [k.carrier]);
    for (const q of this.inverters) q.update(k);
    this.pack?.update(real);
    this.cables?.update(dt);
    for (const a of this.arcs) a.arc.set(a.torque(v) / a.ref);
    for (const { a, i } of this.thrust) {
      const c = v.corners[i];
      a.set(c.x, c.pose.wheel[1] - c.reff + 0.03, c.side * (c.pose.wheel[0] + c.axle.tire.width / 2 + 0.16), Math.sign(c.fx) || 1, 0, 0, Math.min(Math.abs(c.fx) / 4500, 1.2));
    }
    const el = v.electrical;
    for (const w of this.wires) {
      const I = w.amps(v);
      w.flow.update(Math.sign(I) * Math.min(0.06 + 0.004 * Math.abs(I), 1.4) * dt, Math.abs(I) > 0.5);
    }
    for (const c of this.cells) c.scale.y = Math.max(0.0015, 0.135 * el.soc);
    t.charge.color.setHex(el.soc < 0.25 ? 0xff4b3e : el.soc < 0.5 ? 0xffb020 : 0x3fe08a);
    const flow = v.fuel.flowLph;
    for (const f of this.fuelFlow) f.update((0.05 + 0.012 * Math.min(flow, 90)) * dt, flow > 0.05 && !v.fuel.starved);
    if (this.catMat) {
      const glow = smoothstep(560, 1050, v.engine.exhaustTempC);
      this.catMat.emissive.setRGB(1, 0.09 + 0.14 * glow, 0);
      this.catMat.emissiveIntensity = glow * 0.55;
    }
    const bk = v.brakes;
    const travel = bk.pedalTravel / bk.spec.pedalRatio;
    const px = this.desk.pedal.x;
    this.pushrod.position.x = px + 0.08 + travel;
    this.diaphragm.position.x = px + 0.05 + travel * 0.7;
    this.mc[0].position.x = px + 0.13 + travel;
    this.mc[1].position.x = px + 0.2 + travel * 0.75;
    for (let i = 0; i < 4; i++) this.lineMats[i].emissiveIntensity = Math.sqrt(clamp(bk.wheelP[i] / 8e6, 0, 1)) * 1.1;
    this.lineMats[4].emissiveIntensity = Math.sqrt(clamp(bk.mcPressure / 8e6, 0, 1)) * 1.1;
    this.absLed.color.setHex(bk.absActive.some(Boolean) ? (Math.sin(this.time * 60) > 0 ? 0xffc020 : 0x553a00) : 0x20242b);
  }

  /** Levier : grille en H, va-et-vient d'une boîte séquentielle, ou sélecteur P-R-N-D. */
  private moveShift(dt: number): void {
    const gb = this.v.gearbox;
    const s = this.shift;
    const k = 1 - Math.exp(-dt / 0.035);
    if (gb.kind !== 'manuelle') {
      s.col += (0 - s.col) * k;
      const seq = gb.kind === 'sequentielle';
      const to = seq ? (gb.isShifting ? (gb.targetGear > gb.gear ? -1 : 1) : 0) : gb.targetGear > 0 ? -1 : gb.targetGear < 0 ? 1 : 0;
      s.row += (to - s.row) * k;
      return;
    }
    const [col, dir] = shiftGate(gb.targetGear);
    if (dir === 0 || Math.abs(s.col - col) > 0.05) {
      s.row += (0 - s.row) * k;
      if (dir !== 0 && Math.abs(s.row) < 0.2) s.col += clamp(col - s.col, -14 * dt, 14 * dt);
      else if (dir === 0) s.col += (0 - s.col) * k * 0.4;
    } else {
      s.col = col;
      s.row += (dir * smoothstep(0.1, 1, gb.shiftProgress) - s.row) * k;
    }
    if (gb.grindTimer > 0) s.row = 0.18 * Math.sin(this.time * 140);
  }
}

const across = (k: string): boolean => k === 'transversal';
const floorOf = (y: number): number => y + 0.03;
void DEG;
