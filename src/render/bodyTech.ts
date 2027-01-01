import * as THREE from 'three';
import type { Member } from '../sim/body';
import type { CircuitId, Filament } from '../sim/harness';
import { clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import type { WheelRooms } from './clearance';
import type { Deformer } from './deform';
import { FlowLine, curveOf, tubeOf, type Focus, type System, type Tag } from './focus';
import { box, cyl, merge, setUV, v3 } from './geo';
import { EXPOSURE } from './hdr';
import type { MechView } from './mechShared';
import { Mechanics } from './mechanics';
import type { TechMaterials } from './techMaterials';

type P3 = [number, number, number];

/** Couleurs par nuance d'acier, comme sur les schémas de structure des constructeurs. */
const GRADE: Record<string, number> = { 'tôle d’acier emboutie': 0x8fa9c6, 'acier haute limite élastique': 0xd9a441, 'acier au bore trempé': 0xd0453a };
const f = (x: number, d = 0): string => x.toFixed(d).replace('.', ',').replace('-', '−');

interface Beam {
  m: Member;
  geo: THREE.BufferGeometry;
  mat: THREE.MeshStandardMaterial;
  axis: THREE.Vector3;
  s: Float32Array; // abscisse de chaque sommet (m)
  c: Float32Array; // décalage dans la section [e1, e2]
  e1: THREE.Vector3;
  e2: THREE.Vector3;
}

const FUSEBOX: P3 = [1.5, 0.0, 0.54];

/**
 * Pièces ajoutées à la vue technique : structure de la caisse (elle plie sous le choc), faisceau électrique complet avec sa boîte à fusibles,
 * ampoules, radiateur, ventilateur et durites.
 */
export class BodyTech {
  private readonly beams: Beam[] = [];
  private version = -1;
  private readonly wires: { flow: FlowLine; id: CircuitId; mat: THREE.MeshStandardMaterial; color: THREE.Color }[] = [];
  private readonly feed: FlowLine;
  private readonly fuses: { id: CircuitId; mat: THREE.MeshStandardMaterial }[] = [];
  private readonly bulbs: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; halo: THREE.Sprite; p: THREE.Vector3; h: THREE.Vector3; ok: () => boolean; level: () => number; color: THREE.Color; size: number }[] = [];
  private readonly carried: { g: THREE.Object3D; p: THREE.Vector3 }[];
  private readonly fan = new THREE.Group();
  private readonly hoses: { flow: FlowLine; mat: THREE.MeshStandardMaterial; hot: boolean }[] = [];
  private readonly coreMat: THREE.MeshStandardMaterial;

  constructor(private readonly v: Vehicle, tech: TechMaterials, focus: Focus, parent: THREE.Object3D, lampParent: THREE.Object3D, deform: Deformer, mech: MechView, rooms: WheelRooms) {
    const labels = mech.labels;
    const plan = v.plan;
    const own = mech instanceof Mechanics;
    /** Point relevé sur la voiture d'origine → même endroit de cette carrosserie. */
    const A = (p: P3): P3 => plan.at(...p);
    const fanAt = A([1.885, -0.06, 0]);
    for (const g of mech.onBody) deform.add(g, 0);
    this.carried = [...mech.carried, { g: this.fan, p: new THREE.Vector3(...fanAt) }];
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, tags: Tag[], hide = false, to = parent): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      to.add(focus.tag(m, tags, hide));
      return m;
    };
    const plain = (color: number, roughness = 0.5, metalness = 0.2): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness, metalness });

    // ------------------------------------------------------------ structure
    const CA: Tag[] = ['carrosserie', 'only'];
    for (const m of v.crash.members) {
      if (m.id === 'moteur') continue;
      const b = this.beam(m);
      add(b.geo, b.mat, CA, true).castShadow = true;
    }

    // ------------------------------------------------------------ faisceau
    const EL: System[] = ['electricite'];
    const [fx, fy, fz] = A(FUSEBOX);
    const boxG = merge([box(0.15, 0.045, 0.1, fx, fy - 0.03, fz), box(0.156, 0.008, 0.106, fx, fy - 0.008, fz)]);
    add(setUV(boxG, 6), tech.plastic, EL);
    deform.add(boxG, 0);
    const Y = 0xf0c93a;
    const B = 0x4a90e2;
    const G = 0x35b37e;
    const pump = v.spec.fuel;
    const px = pump.tank.cx + pump.pickup.x;
    const py = pump.tank.cy + pump.tank.ly / 2 + 0.045;
    const own3 = new Set<P3>();
    // départs de la boîte à fusibles et point de la pompe : déjà dans le repère de cette voiture
    const o = (dx: number, dz: number): P3 => {
      const p: P3 = [fx + dx, fy - 0.005, fz + dz];
      own3.add(p);
      return p;
    };
    const here = (x: number, y: number, z: number): P3 => {
      const p: P3 = [x, y, z];
      own3.add(p);
      return p;
    };
    const pumpAt = here(px, py, pump.tank.cz + pump.pickup.z);
    // chaque câble finit sur sa vraie lampe ou son vrai appareil, où que cette carrosserie les place
    const lamps = plan.lamps;
    const plug = (p: P3, s: number, dy = 0, back = 0.035): P3 => here(p[0] - Math.sign(p[0]) * back, p[1] + dy, s * Math.abs(p[2]));
    const cluster = own ? ([0.42, 0.3, -0.34] as P3) : here(0.4 + plan.cab.dx, 0.27 + plan.cab.dy, -0.36 * plan.cab.k);
    const routes: [CircuitId, number, P3[]][] = [
      ['phareG', Y, [o(0.05, -0.03), [1.7, 0.09, 0.45], [1.79, 0.11, 0], [1.74, 0.13, -0.5], plug(lamps.head, -1)]],
      ['phareD', Y, [o(0.05, 0.03), [1.66, 0.1, 0.62], plug(lamps.head, 1)]],
      ['jour', 0xe8edf5, [o(0.06, 0.01), [1.75, 0.02, 0.6], [1.95, -0.06, 0.58], [2.06, -0.06, 0.6]]],
      ['arriere', 0xe0564a, [o(-0.05, 0.03), [0.75, 0.02, 0.78], [0.55, -0.25, 0.81], [-0.9, -0.25, 0.81], [-1.35, 0.2, 0.74], [-1.9, 0.26, 0.68], plug(lamps.tail, 1)]],
      ['stop', 0xff7a6b, [o(-0.05, 0.015), [0.75, 0.0, 0.76], [0.53, -0.265, 0.79], [-0.9, -0.265, 0.79], [-1.33, 0.18, 0.71], [-1.88, 0.24, 0.64], plug(lamps.tail, 1, 0.022)]],
      ['clignG', 0xff9a2e, [o(-0.05, -0.03), [0.85, 0.24, 0.5], [0.72, 0.22, 0], [0.7, 0.1, -0.72], [0.55, -0.25, -0.81], [-0.9, -0.25, -0.81], [-1.35, 0.2, -0.74], [-1.9, 0.26, -0.72], plug(lamps.turnR, -1)]],
      ['clignD', 0xff9a2e, [o(-0.05, 0.04), [0.75, 0.04, 0.8], [0.57, -0.235, 0.83], [-0.9, -0.235, 0.83], [-1.37, 0.22, 0.77], [-1.9, 0.28, 0.74], plug(lamps.turnR, 1)]],
      ['calculateur', G, [o(0.03, -0.04), [1.6, 0.03, 0.1], [1.66, 0.0, -0.2], [1.72, -0.13, -0.28]]],
      ['pompe', B, [o(-0.03, -0.04), [0.95, -0.3, 0.5], [0.4, -0.35, 0.27], ...(own ? ([[-0.9, -0.35, 0.27], [-1.45, -0.18, 0.12]] as P3[]) : px < -0.2 ? [here(px + 0.28, A([0, -0.33, 0])[1], pumpAt[2] + 0.14)] : []), pumpAt]],
      ['ventilateur', B, [o(0.05, -0.01), [1.72, 0.05, 0.36], [1.85, -0.03, 0.12], [1.86, -0.05, 0.02]]],
      ['vitres', B, [o(-0.04, 0.0), [0.78, 0.16, 0.7], [0.68, 0.12, 0.84], [0.2, 0.02, 0.87], [-0.05, 0.0, 0.87]]],
      ['abs', B, [o(-0.02, -0.03), [1.35, 0.13, 0.3], [1.32, 0.12, -0.3], [1.36, 0.02, -0.52]]],
      ['essuie', B, [o(-0.045, 0.01), [0.9, 0.26, 0.42], [0.86, 0.33, 0.2], [0.84, 0.36, 0.09]]],
      ['bord', G, [o(-0.045, -0.02), [0.85, 0.22, 0.4], [0.66, 0.26, 0.1], cluster]],
    ];
    const wire = (id: CircuitId, color: number, pts: P3[], flowOn = true): void => {
      const r = 0.0026 + 0.0016 * Math.sqrt(v.harness.get(id).mm2);
      const c = rooms.route(pts.map((p) => v3(...(own3.has(p) ? p : A(p)))), r);
      const mat = plain(color, 0.55, 0);
      const geo = tubeOf(c, r, Math.ceil(c.getLength() / 0.035));
      add(geo, mat, EL);
      deform.add(geo, 0);
      if (!flowOn) return;
      const fl = new FlowLine(c, 0.07, r * 1.7, tech.current);
      parent.add(focus.tag(fl.mesh, EL, true));
      this.wires.push({ flow: fl, id, mat, color: new THREE.Color(color) });
    };
    for (const [id, color, pts] of routes) if (id !== 'pompe' || v.thermal) wire(id, color, pts);
    wire('vitres', B, [[0.72, 0.18, 0.7], [0.7, 0.24, 0], [0.68, 0.12, -0.84], [0.2, 0.02, -0.87], [-0.05, 0.0, -0.87]]);
    wire('clignG', 0xff9a2e, [o(0.05, -0.02), [1.72, 0.1, 0.42], [1.8, 0.1, 0], [1.74, 0.12, -0.5], plug(lamps.turnF, -1)]);
    wire('clignD', 0xff9a2e, [o(0.05, 0.02), [1.7, 0.08, 0.66], plug(lamps.turnF, 1)]);
    // d'un feu arrière à l'autre, derrière le pare-chocs
    const across = (dy: number): P3[] => {
      const [r, l] = [plug(lamps.tail, 1, dy), plug(lamps.tail, -1, dy)];
      return [r, here(r[0] + 0.05, r[1] - 0.03, 0.4 * r[2]), here(l[0] + 0.05, l[1] - 0.03, 0.4 * l[2]), l];
    };
    wire('arriere', 0xe0564a, across(0));
    wire('stop', 0xff7a6b, across(0.022));
    const plus: P3 = own ? [1.815, -0.045, 0.385] : [v.spec.layout!.aux[0] + 0.095, v.spec.layout!.aux[1] + 0.115, v.spec.layout!.aux[2] + 0.055];
    // batterie à l'arrière : le gros câble passe sous le tapis, au ras du plancher, au lieu de traverser l'habitacle
    const under = 0.05 - plan.reach.low;
    const lane = Math.sign(plus[2] || 1) * 0.3;
    const feed = own
      ? curveOf(plus, [1.76, 0.03, 0.44], [1.62, 0.03, 0.5], o(0.06, -0.02))
      : rooms.route((fx - plus[0] > 1.2
          ? [plus, [plus[0] + 0.12, plus[1] + 0.03, plus[2]], [plus[0] + 0.3, under, lane], [(plus[0] + fx) / 2, under, lane], [fx - 0.75, under, 0.34], [fx - 0.35, (under + fy) / 2, fz - 0.12], o(0.02, -0.03)]
          : [plus, [(plus[0] + fx) / 2, Math.max(plus[1], fy) + 0.05, (plus[2] + fz) / 2], o(0.02, -0.03)]).map((p) => v3(...(p as P3))), 0.007);
    const fg = tubeOf(feed, 0.007, 30);
    add(fg, tech.cablePlus, EL);
    deform.add(fg, 0);
    this.feed = new FlowLine(feed, 0.055, 0.011, tech.current);
    parent.add(focus.tag(this.feed.mesh, EL, true));
    // tresse de masse : de la borne − à la caisse
    if (!own) {
      const [mx, my, mz] = [plus[0], plus[1], plus[2] - 0.11];
      const mg = tubeOf(curveOf([mx, my, mz], [mx + 0.05, my + 0.02, mz - 0.03], [mx + 0.09, my - 0.08, mz - 0.07], [mx + 0.09, my - 0.17, mz - 0.08]), 0.007, 18);
      add(mg, plain(0x16181c, 0.6, 0), EL);
      deform.add(mg, 0);
    }
    // moteur d'essuie-glaces : carcasse, réducteur, et la manivelle qui mène les deux balais
    const [wx, wy] = own ? [0.84, 0.34] : A([0.84, 0.345, 0.1]);
    const wiper = merge([cyl(0.03, 0.1, 'z', 20).translate(wx, wy, 0.13), box(0.055, 0.04, 0.06, wx, wy + 0.005, 0.055)]);
    add(setUV(wiper, 6), tech.castAlu, EL);
    deform.add(wiper, 0);
    this.crank = add(merge([box(0.012, 0.008, 0.05, 0, 0, 0.02), cyl(0.006, 0.02, 'y', 10).translate(0, 0.008, 0.04)]), tech.cut, EL);
    this.crank.position.set(wx, wy + 0.03, 0.055);
    // fusibles : une lame de couleur par circuit, noire quand elle a fondu
    v.harness.circuits.forEach((c, i) => {
      const mat = plain(c.fuse <= 5 ? 0xd9a066 : c.fuse <= 7.5 ? 0x9a5b34 : c.fuse <= 10 ? 0xe0443a : c.fuse <= 15 ? 0x3f8fe0 : c.fuse <= 25 ? 0xe8e8e8 : c.fuse <= 30 ? 0x3fbf6a : 0xf08a24, 0.4, 0);
      const g = box(0.014, 0.016, 0.022, fx - 0.066 + (i % 8) * 0.0185, fy + 0.003, fz + (i < 8 ? -0.022 : 0.022));
      add(g, mat, EL);
      deform.add(g, 0);
      this.fuses.push({ id: c.id, mat });
    });

    // ------------------------------------------------------------ ampoules (visibles aussi en conduite)
    const bulb = (p: P3, color: number, size: number, level: () => number, ok: () => boolean = () => true): void => {
      const mat = new THREE.MeshBasicMaterial({ color: 0x222222, toneMapped: false });
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.013, 14, 10), mat);
      m.position.set(...p);
      const halo = new THREE.Sprite(haloMaterial(color, Math.sign(p[0])));
      halo.position.set(p[0] + Math.sign(p[0]) * (p[0] > 0 ? 0.13 : 0.05), p[1], p[2]);
      lampParent.add(m, halo);
      this.bulbs.push({ mesh: m, p: m.position.clone(), h: halo.position.clone(), ok, mat, halo, level, color: new THREE.Color(color), size });
    };
    const h = v.harness;
    const lum = (b: Filament): number => b.flux / b.lumens;
    const lp = plan.lamps;
    const on = (p: P3, s: number): P3 => [p[0], p[1], s * Math.abs(p[2])];
    for (const [s, beam, turn] of [[-1, h.beamL, h.turnL], [1, h.beamR, h.turnR]] as const) {
      bulb(on(lp.head, s), 0xffedc8, 0.75, () => lum(beam), () => beam.ok);
      bulb(on(lp.turnF, s), 0xff8a14, 0.42, () => lum(turn[0]), () => turn[0].ok);
      bulb(on(lp.turnR, s), 0xff8a14, 0.42, () => lum(turn[1]), () => turn[1].ok);
      bulb(on(lp.tail, s), 0xff1c10, 0.42, () => clamp(h.get('stop').V / 13, 0, 1.2) + 0.22 * clamp(h.get('arriere').V / 13, 0, 1.2));
    }

    // ------------------------------------------------------------ radiateur, ventilateur, durites
    const RE: System[] = ['refroidissement'];
    this.coreMat = plain(0x9aa7b5, 0.6, 0.4);
    const [rx, ry] = A([1.94, -0.07, 0]);
    const fins = merge([box(0.028, 0.32, 0.6, rx, ry, 0), ...Array.from({ length: 15 }, (_, i) => box(0.034, 0.006, 0.6, rx, ry - 0.15 + i * 0.0214, 0))]);
    const tanks = merge([box(0.045, 0.34, 0.05, rx, ry, -0.325), box(0.045, 0.34, 0.05, rx, ry, 0.325)]);
    add(setUV(fins, 4), this.coreMat, RE);
    add(setUV(tanks, 4), tech.plastic, RE);
    deform.add(fins, 0.3);
    deform.add(tanks, 0);
    const blades = merge([cyl(0.035, 0.03, 'x', 20), ...Array.from({ length: 7 }, (_, i) => box(0.006, 0.12, 0.045, 0, 0.09, 0).rotateY(0.5).rotateX((i * Math.PI * 2) / 7))]);
    add(setUV(blades, 4), tech.darkAlu, [...RE, 'electricite'], false, this.fan);
    this.fan.position.set(...fanAt);
    parent.add(this.fan);
    const hose = (hot: boolean, pts: P3[]): void => {
      const c = own ? curveOf(...pts) : rooms.route(pts.map((p) => v3(...p)), 0.019);
      const mat = plain(hot ? 0xb5463a : 0x3c6ea8, 0.7, 0);
      const g = tubeOf(c, 0.019, 40);
      add(g, mat, RE);
      deform.add(g, 0);
      const fl = new FlowLine(c, 0.08, 0.024, new THREE.MeshBasicMaterial({ color: hot ? 0xffb09a : 0xa8d0ff }));
      parent.add(focus.tag(fl.mesh, RE, true));
      this.hoses.push({ flow: fl, mat, hot });
    };
    const hv = v.spec.layout?.hv;
    let hotAt: P3 = [1.6, 0.09, -0.24];
    let coldAt: P3 = [1.6, -0.25, 0.16];
    if (own) {
      hose(true, [[1.27, 0.02, -0.06], [1.45, 0.08, -0.16], [1.7, 0.08, -0.3], [1.9, 0.05, -0.325]]);
      hose(false, [[1.9, -0.2, 0.325], [1.7, -0.22, 0.24], [1.5, -0.1, 0.1], [1.33, -0.09, 0.0], [1.285, -0.13, -0.03]]);
    } else {
      // circuit d'eau : bloc, ou batterie et moteurs électriques d'une voiture sans thermique ; long s'il vient de l'arrière
      const [a, b]: [P3, P3] = mech.ports.coolant ? [mech.ports.coolant[0].toArray() as P3, mech.ports.coolant[1].toArray() as P3] : hv ? [[hv.at[0] + hv.size[0] / 2, hv.at[1], hv.at[2] - hv.size[2] * 0.35], [hv.at[0] + hv.size[0] / 2, hv.at[1] - 0.02, hv.at[2] + hv.size[2] * 0.35]] : [[rx - 0.6, ry, -0.2], [rx - 0.6, ry, 0.2]];
      const fl = 0.09 - plan.reach.low;
      const path = (p: P3, z: number, dy: number): P3[] => {
        const far = rx - p[0] > 1.3;
        const end: P3 = [rx - 0.03, ry + dy, Math.sign(z) * 0.325];
        return far ? [p, [p[0] + 0.12, (p[1] + fl) / 2, p[2] * 0.5 + z * 0.5], [p[0] + 0.3, fl, z], [(p[0] + rx) / 2, fl, z], [rx - 0.35, fl + 0.04, z], [rx - 0.12, ry + dy * 0.6, end[2]], end] : [p, [p[0] + (rx - p[0]) * 0.35, (p[1] + end[1]) / 2 + 0.04, p[2] * 0.6 + end[2] * 0.4], [p[0] + (rx - p[0]) * 0.75, end[1], end[2] * 0.95], end];
      };
      const hot = path(a, -0.42, 0.12);
      const cold = path(b, 0.42, -0.13);
      hose(true, hot);
      hose(false, cold.reverse());
      hotAt = hot[Math.floor(hot.length / 2)];
      coldAt = cold[Math.floor(cold.length / 2)];
    }

    // ------------------------------------------------------------ étiquettes
    const mem = (id: string): Member | undefined => v.crash.members.find((m) => m.id === id);
    const crushText = (m: Member): string => {
      const c = v.crash.memberCrush(m);
      return c > 0.01 ? `${m.kind === 'axial' ? 'écrasé' : 'plié'} de ${f(c * 100)} cm` : `${m.matter.name}, ${f(m.t * 1000, 1)}\u00a0mm`;
    };
    const near = (p: P3) => (): THREE.Vector3 => this.tmp.set(...p).add(v.crash.dispAt(this.tmp2.set(...p), this.tmp3));
    const at = (p: P3) => near(A(p));
    const T: System[] = ['carrosserie'];
    for (const [id, p] of [
      ['traverse', [2.1, -0.05, 0]],
      ['crashboxD', [2.02, -0.05, 0.46]],
      ['longeronD', [1.5, -0.08, 0.45]],
      ['berceauG', [1.4, -0.26, -0.38]],
      ['barreD', [-0.05, 0.05, 0.87]],
      ['basD', [-0.3, -0.26, 0.86]],
      ['piedD', [-0.76, 0.25, 0.7]],
      ['montantG', [0.3, 0.6, -0.64]],
      ['longeronARG', [-1.7, -0.08, -0.5]],
    ] as [string, P3][]) {
      const m = mem(id);
      if (m) labels.push({ title: m.label, tabs: T, at: at(p), value: () => crushText(m) });
    }
    labels.push(
      { title: 'Radiateur', tabs: RE, at: at([1.94, 0.05, -0.15]), value: () => (v.cooling.leak > 0.001 ? `⚠ percé, reste ${f(v.cooling.volume, 1)} L` : `${f(v.cooling.rejected / 1000, 1)} kW évacués`) },
      { title: 'Ventilateur', tabs: RE, at: at([1.88, -0.06, 0.12]), value: () => (v.harness.fanOmega > 5 ? `${f(v.harness.fanOmega * 9.55)} tr/min` : 'arrêté') },
      { title: 'Durite chaude', tabs: RE, at: near(hotAt), value: () => `${f(v.cooling.water)} °C` },
      { title: 'Durite froide', tabs: RE, at: near(coldAt), value: () => `${f(v.cooling.water - (v.cooling.rejected > 100 ? Math.min(12, v.cooling.rejected / 2500) : 0))} °C` },
      ...(v.thermal ? [{ title: 'Bloc moteur', tabs: RE, at: mech.ports.block, value: () => `${f(v.cooling.block)} °C` },
      { title: 'Huile', tabs: RE, at: mech.ports.sump, value: () => `${f(v.cooling.oil)} °C · ${f(v.cooling.oilBar, 1)} bar` }] : []),
      { title: 'Boîte à fusibles', tabs: EL, at: at(FUSEBOX), value: () => `${f(h.total)} A` },
    );
    const lamp = (id: CircuitId, title: string, p: P3): void => {
      labels.push({ title, tabs: EL, at: at(p), value: () => this.circuitText(id) });
    };
    const spot = (id: CircuitId, title: string, p: P3): void => void labels.push({ title, tabs: EL, at: near(p), value: () => this.circuitText(id) });
    spot('phareG', 'Phare gauche', on(lp.head, -1));
    spot('phareD', 'Phare droit', on(lp.head, 1));
    spot('stop', 'Feux stop', on(lp.tail, -1));
    spot('clignG', 'Clignotant gauche', on(lp.turnR, -1));
    lamp('vitres', 'Lève-vitre', [-0.05, 0.0, 0.87]);
    lamp('essuie', 'Moteur d’essuie-glaces', [0.84, 0.36, 0.09]);
  }

  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly tmp3 = new THREE.Vector3();

  /** Manivelle des essuie-glaces, tournée par leur moteur. */
  private readonly crank: THREE.Mesh;

  circuitText(id: CircuitId): string {
    const c = this.v.harness.get(id);
    if (c.blown) return '⚠ fusible fondu';
    if (c.cut) return '⚠ câble coupé';
    const b = id === 'phareG' ? this.v.harness.beamL : id === 'phareD' ? this.v.harness.beamR : null;
    if (b && !b.ok) return '⚠ ampoule cassée';
    if (c.I < 0.02) return id === 'essuie' ? 'au repos' : 'éteint';
    return b ? `${f(c.V, 1)} V · ${f(c.I, 1)} A · ${f(b.flux)} lm` : `${f(c.V, 1)} V · ${f(c.I, 1)} A`;
  }

  private beam(m: Member): Beam {
    const a = new THREE.Vector3(...m.a);
    const z = new THREE.Vector3(...m.z);
    const L = a.distanceTo(z);
    const axis = z.clone().sub(a).divideScalar(L);
    const e2 = new THREE.Vector3(0, 1, 0).addScaledVector(axis, -axis.y);
    if (e2.lengthSq() < 0.05) e2.set(1, 0, 0).addScaledVector(axis, -axis.x);
    e2.normalize();
    const e1 = new THREE.Vector3().crossVectors(axis, e2).normalize();
    const n = Math.ceil(L / (m.kind === 'axial' ? 0.008 : 0.03));
    const s: number[] = [];
    const c: number[] = [];
    const ix: number[] = [];
    const q = m.b / 2;
    const corner = [[-q, -q], [q, -q], [q, q], [-q, q]];
    for (let k = 0; k < 4; k++) {
      const base = s.length;
      for (let i = 0; i <= n; i++)
        for (const w of [corner[k], corner[(k + 1) % 4]]) {
          s.push((L * i) / n);
          c.push(w[0], w[1]);
        }
      for (let i = 0; i < n; i++) {
        const p = base + 2 * i;
        ix.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(s.length * 3), 3));
    geo.setIndex(ix);
    const mat = new THREE.MeshStandardMaterial({ color: GRADE[m.matter.name] ?? 0x9aa7b5, roughness: 0.5, metalness: 0.35, side: THREE.DoubleSide });
    const b: Beam = { m, geo, mat, axis, s: Float32Array.from(s), c: Float32Array.from(c), e1, e2 };
    this.beams.push(b);
    return b;
  }

  /** Tube poussé en bout : plis réguliers en accordéon depuis l'avant. Poutre : elle suit la tôle qui l'enfonce. */
  private shape(b: Beam): void {
    const { m } = b;
    const P = b.geo.getAttribute('position') as THREE.BufferAttribute;
    const crushed = this.v.crash.memberCrush(m);
    const c = m.kind === 'axial' ? crushed : 0;
    const Lf = c / 0.73;
    const per = b.s.length / 4;
    const p = this.tmp;
    for (let i = 0; i < b.s.length; i++) {
      let s = b.s[i];
      let k = 1;
      if (m.kind === 'axial') {
        if (s < Lf) {
          const face = Math.floor(i / per) % 2 ? 1 : -1;
          k = 1 + 0.42 * face * Math.sin((2 * Math.PI * s) / m.fold) * Math.min(1, (Lf - s) / 0.02);
          s = c + 0.27 * s;
        }
        p.set(...m.a).addScaledVector(b.axis, s);
      } else {
        p.set(...m.a).addScaledVector(b.axis, s);
        p.add(this.v.crash.dispAt(this.tmp2.copy(p), this.tmp3));
      }
      const ci = b.c[2 * i];
      const cj = b.c[2 * i + 1];
      const odd = Math.floor(i / per) % 2;
      p.addScaledVector(b.e1, ci * (odd ? k : 1)).addScaledVector(b.e2, cj * (odd ? 1 : k));
      P.setXYZ(i, p.x, p.y, p.z);
    }
    P.needsUpdate = true;
    b.geo.computeVertexNormals();
    b.geo.computeBoundingSphere();
    const hot = clamp(crushed / 0.12, 0, 1);
    b.mat.emissive.setRGB(0.5 * hot, 0.12 * hot, 0.02 * hot);
  }

  update(dt: number, sys: System | null): void {
    const { v } = this;
    this.crank.rotation.y = v.harness.wiperAngle;
    if (v.crash.version !== this.version) {
      this.version = v.crash.version;
      for (const b of this.beams) this.shape(b);
      for (const c of this.carried) c.g.position.copy(c.p).add(v.crash.dispAt(c.p, this.tmp));
      for (const b of this.bulbs) {
        const u = v.crash.dispAt(b.p, this.tmp);
        b.mesh.position.copy(b.p).add(u);
        b.halo.position.copy(b.h).add(u);
      }
    }
    const h = v.harness;
    for (const b of this.bulbs) {
      const l = clamp(b.level(), 0, 1.3);
      b.mat.color.copy(b.color).multiplyScalar(0.12 + 1.6 * l);
      const shown = sys === null || sys === 'electricite' || sys === 'ensemble';
      b.mesh.visible = b.ok() && shown && (sys !== null || l > 0.02); // éteinte, une ampoule de treize millimètres ne se voit pas en conduite
      b.halo.visible = l > 0.02 && shown;
      b.halo.scale.setScalar(b.size * (0.35 + 0.65 * Math.sqrt(l)));
      (b.halo.material as THREE.SpriteMaterial).opacity = Math.min(1, l) * 0.85;
    }
    if (sys === null) return;
    if (sys === 'electricite' || sys === 'ensemble') {
      const speed = (A: number): number => (A > 0.03 ? 0.05 + 0.16 * Math.log10(1 + A * 3) : 0);
      for (const w of this.wires) {
        const c = h.get(w.id);
        w.flow.update(speed(c.I) * dt, c.I > 0.03);
        const dead = c.blown || c.cut;
        w.mat.color.copy(w.color).multiplyScalar(dead ? 0.18 : 1);
        w.mat.emissive.copy(w.color).multiplyScalar(c.I > 0.03 ? 0.3 : 0);
      }
      this.feed.update(speed(h.total) * dt, h.total > 0.1);
      for (const x of this.fuses) x.mat.emissive.setRGB(h.get(x.id).blown ? 0.7 : 0, 0, 0);
      for (const x of this.fuses) if (h.get(x.id).blown) x.mat.color.setHex(0x1a1a1a);
    }
    this.fan.rotation.x += Math.min(h.fanOmega, 9) * dt;
    if (sys === 'refroidissement' || sys === 'ensemble') {
      const flow = v.cooling.volume > 0.5 ? (v.thermal ? clamp(v.rpm / 3000, 0, 2) : v.engine.ignition ? 0.35 + clamp(Math.abs(v.power?.power ?? 0) / 1.5e5, 0, 1.2) : 0) : 0;
      for (const s of this.hoses) s.flow.update(flow * v.cooling.thermostat * 0.5 * dt + flow * 0.03 * dt, flow > 0.02);
      const t = clamp((v.cooling.water - 60) / 65, 0, 1);
      this.coreMat.emissive.setRGB(0.45 * t * t, 0.04, 0.1 * (1 - t));
    }
  }
}

/**
 * Éblouissement autour d'une ampoule : une lumière de scène (elle suit l'exposition), très vive au centre et qui s'éteint en douceur avant le bord.
 * `dir` : sens où la lampe éclaire (+1 vers l'avant, −1 vers l'arrière) ; de côté, elle éblouit bien moins que de face.
 */
function haloMaterial(color: number, dir: number): THREE.SpriteMaterial {
  const m = new THREE.SpriteMaterial({ map: dot(), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uExposure = EXPOSURE;
    sh.uniforms.uDir = { value: dir };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uDir;\nvarying float vFace;')
      .replace('vec4 mvPosition = modelViewMatrix[ 3 ];', 'vec4 mvPosition = modelViewMatrix[ 3 ];\n\tvFace = uDir * dot( normalize( - mvPosition.xyz ), normalize( modelViewMatrix[ 0 ].xyz ) );');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uExposure;\nvarying float vFace;')
      .replace(
        '#include <map_fragment>',
        `float hr = length( vMapUv * 2.0 - 1.0 ), ha = max( 0.0, 1.0 - hr );
	diffuseColor.rgb *= mix( vec3( 1.0 ), diffuseColor.rgb, smoothstep( 0.04, 0.4, hr ) ) * ( 0.11 * ha * ha * ha + 2.2 * pow( ha, 11.0 ) ) * ( 0.22 + 0.78 * smoothstep( 0.05, 0.95, vFace ) ) / uExposure;`,
      );
  };
  m.customProgramCacheKey = () => 'halo';
  return m;
}
let white: THREE.DataTexture | null = null;
/** Un point blanc : il ne sert qu'à donner des coordonnées à la matière. */
function dot(): THREE.DataTexture {
  if (!white) {
    white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.needsUpdate = true;
  }
  return white;
}
