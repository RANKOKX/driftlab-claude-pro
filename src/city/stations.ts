import * as THREE from 'three';
import { CHARGE_TIME, fillTime, portsOf, type PortKind } from '../sim/ports';
import type { Vehicle } from '../sim/vehicle';
import type { PhysicsWorld } from '../sim/world';
import { Attendant, attendantGeometry, type Outfit } from './attendant';
import type { City } from './city';
import { Hose, fromBox, inBox, type CarBox } from './hose';
import { Kit, kitMaterial } from './kit';
import { LANE_OFF, STATIONS, dispensers, localOf, worldOf, yawOf, type StationSite } from './stationSites';

const V = THREE.Vector3;
const UP = new V(0, 1, 0);
const CURB = 0.15;
const WIDE = 1.1; // largeur d'un îlot
const WALK = 1.75;

/** Ce que montre l'interface pendant le plein. */
export interface Filling {
  kind: PortKind;
  phase: 'arrivee' | 'plein' | 'fini';
  level: number;
  /** Ajouté depuis le début : litres, ou kWh. */
  added: number;
  size: number;
  left: number;
  /** Débit : L/s, ou kW. */
  rate: number;
}

interface Post {
  s: Site;
  u: number;
  v: number;
  /** Dessus de l'îlot. */
  y: number;
  home: THREE.Vector3;
  rest: number;
  man: Attendant;
}
interface Site {
  s: StationSite;
  group: THREE.Group;
  /** Pistolets accrochés, un jeu par sens. */
  hung: THREE.InstancedMesh[];
  near: THREE.Group;
  posts: Post[];
  yaw: number;
  level: (u: number, v: number) => number;
  floor: (x: number, z: number) => number;
}
/** Position et orientation d'un pistolet. */
interface Pose {
  p: THREE.Vector3;
  q: THREE.Quaternion;
}
interface Job {
  post: Post;
  /** Face de la pompe (−1 ou 1), et pistolet pris sur cette face. */
  b: number;
  a: number;
  kind: PortKind;
  v: Vehicle;
  stop: boolean;
  /** La voiture ne doit pas bouger : le pistolet est dehors ou branché. */
  hold: boolean;
  run: Generator<void, void, number>;
  /** Où était la trappe quand le service a commencé. */
  spot: THREE.Vector3;
}

const LOOK: Record<StationSite['kind'], { brand: number; band: number; css: string; dark: string }> = {
  essence: { brand: 0xc8321f, band: 0xffe0b8, css: '#c8321f', dark: '#1a1d22' },
  electrique: { brand: 0x12805c, band: 0xc9ffe2, css: '#12805c', dark: '#10201a' },
};
const CREW: Record<StationSite['kind'], Outfit[]> = {
  essence: [
    { jacket: 0xc4361f, trousers: 0x232a38, cap: 0xc4361f, skin: 0xd9a27e, hair: 0x2b1a10 },
    { jacket: 0xc4361f, trousers: 0x2b2f36, cap: 0x232a38, skin: 0x7c4f36, hair: 0x0d0a08 },
    { jacket: 0xd8642a, trousers: 0x232a38, cap: 0xc4361f, skin: 0xe9bd9b, hair: 0x9a6a34 },
  ],
  electrique: [
    { jacket: 0x167a59, trousers: 0x24292c, cap: 0x167a59, skin: 0xc58d68, hair: 0x1a120c },
    { jacket: 0xe6ebe8, trousers: 0x1f5c48, cap: 0x167a59, skin: 0x5d3a28, hair: 0x0b0806 },
    { jacket: 0x167a59, trousers: 0x30363a, cap: 0xe6ebe8, skin: 0xe6b691, hair: 0x5a3a1e },
  ],
};

const canvas = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};
const FONT = 'system-ui, "Segoe UI", sans-serif';
const fr = (x: number, n = 1): string => x.toFixed(n).replace('.', ',');

/** Orientation dont l'axe x suit `dir` et dont le haut est au plus près de la verticale. */
function aim(dir: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const x = dir.clone().normalize();
  const z = x.clone().cross(Math.abs(x.y) > 0.98 ? new V(1, 0, 0) : UP).normalize();
  const y = z.clone().cross(x);
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/** Pistolet, poignée à l'origine, bec vers +x. */
function nozzle(k: Kit, kind: PortKind, color: number): void {
  const tube = (r: number, ...p: [number, number][]): THREE.BufferGeometry => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p.map(([x, y]) => new V(x, y, 0))), 12, r, 10);
  if (kind === 'carburant') {
    k.mt(0x1a1c1f, 0.5).add(new THREE.CapsuleGeometry(0.02, 0.12, 4, 10).rotateZ(Math.PI / 2).translate(-0.035, 0, 0));
    k.mt(color, 0.42).box(0.13, 0.052, 0.046, 0.055, 0.02, 0).add(new THREE.CapsuleGeometry(0.027, 0.03, 4, 12).rotateZ(Math.PI / 2).translate(0.115, 0.02, 0));
    k.mt(0xc3c8cd, 0.19).add(tube(0.0115, [0.13, 0.02], [0.2, 0.018], [0.25, -0.004], [0.29, -0.036]));
    k.mt(0x1a1c1f, 0.5).add(tube(0.006, [0.07, -0.004], [0.05, -0.05], [-0.01, -0.062], [-0.075, -0.05], [-0.1, -0.012]));
    k.mt(0xb7bcc1, 0.3).add(tube(0.0065, [0.045, -0.008], [0.01, -0.034], [-0.05, -0.03]));
    k.mt(0x1a1c1f, 0.6).add(tube(0.019, [-0.1, -0.004], [-0.13, -0.02], [-0.155, -0.05]));
  } else {
    k.mt(0x17191c, 0.5).add(new THREE.CapsuleGeometry(0.022, 0.11, 4, 12).rotateZ(Math.PI / 2 + 0.12).translate(-0.045, 0.002, 0));
    k.box(0.07, 0.1, 0.07, 0.045, -0.004, 0);
    k.mt(0x23272b, 0.45).add(new THREE.CylinderGeometry(0.033, 0.036, 0.075, 20).rotateZ(Math.PI / 2).translate(0.112, 0.022, 0)).box(0.07, 0.03, 0.062, 0.11, -0.03, 0);
    k.mt(color, 0.35, 0, 0.5).add(new THREE.TorusGeometry(0.037, 0.004, 8, 24).rotateY(Math.PI / 2).translate(0.082, 0.022, 0));
    k.mt(0x17191c, 0.6).add(tube(0.024, [-0.09, 0], [-0.125, -0.012], [-0.16, -0.045]));
  }
}
/** D'où part le tuyau, dans le repère du pistolet, et vers où. */
const TAIL = new V(-0.155, -0.05, 0);
const TAIL_DIR = new V(-0.62, -0.78, 0).normalize();

/** Géométrie d'une pompe ou d'une borne : où s'accroche le pistolet, d'où sort le tuyau (face +v, côté `a`). */
const HANG = {
  carburant: { at: (a: number): THREE.Vector3 => new V(a * 0.3, 1.0, 0.315), dir: new V(0, 0.56, -0.83), out: (a: number): THREE.Vector3 => new V(a * 0.42, 2.12, 0.36), r: 0.0165 },
  charge: { at: (a: number): THREE.Vector3 => new V(a * 0.17, 1.06, 0.36), dir: new V(0, 0.12, -1), out: (a: number): THREE.Vector3 => new V(a * 0.36, 2.2, 0.3), r: 0.0205 },
};
const GREEN = 0x2f9e4f;
const YELLOW = 0xe0b21c;

export class Stations {
  readonly group = new THREE.Group();
  /** Plein en cours, pour l'affichage. */
  now: Filling | null = null;
  /** Contact demandé par le pompiste : coupé pendant le plein, remis ensuite ; `null` : il ne demande rien. */
  ignition: boolean | null = null;
  /** Ce que le jeu fait des messages et des bruits. */
  say: (text: string, ms: number) => void = () => {};
  sound: (what: 'decroche' | 'clic' | 'accroche' | 'trappe') => void = () => {};
  private readonly sites: Site[] = [];
  private job: Job | null = null;
  /** Pompistes qui rentrent à leur place après un service. */
  private readonly back = new Map<Attendant, THREE.Vector3[]>();
  private readonly live: { mesh: Record<string, THREE.Mesh>; hose: Record<PortKind, Hose>; screen: THREE.Mesh; page: CanvasRenderingContext2D; map: THREE.CanvasTexture };
  private readonly glow: { m: THREE.MeshBasicMaterial; k: number }[] = [];
  private readonly pools: THREE.MeshBasicMaterial;
  private readonly tool = { p: new V(), q: new THREE.Quaternion(), from: { p: new V(), q: new THREE.Quaternion() }, to: null as (() => Pose) | null, k: 1, T: 1, on: false };
  /** Points que le tuyau contourne, dans l'ordre. */
  private trail: THREE.Vector3[] = [];
  private box: CarBox = { p: new V(), fx: 1, fz: 0, front: 2, rear: 2, half: 0.9, top: 1 };
  private still = 0;
  private gas = 0;
  private told = '';
  private asked = 0;
  private wasOn = false;
  private paint = 1;
  private t = 0;
  private lastPos = new V();

  constructor(private readonly city: City, physics: PhysicsWorld) {
    const mat = kitMaterial(city.uniforms);
    const rubber = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.62 });
    const cable = new THREE.MeshStandardMaterial({ color: 0x1b1d1f, roughness: 0.5 });
    const pool = canvas(256, 256, (g) => {
      const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      r.addColorStop(0, '#fff');
      r.addColorStop(0.45, '#8f8f8f');
      r.addColorStop(1, '#000');
      g.fillStyle = r;
      g.fillRect(0, 0, 256, 256);
    });
    this.pools = new THREE.MeshBasicMaterial({ map: pool, color: 0xffe9c8, blending: THREE.AdditiveBlending, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    const crews = { essence: CREW.essence.map(attendantGeometry), electrique: CREW.electrique.map(attendantGeometry) };
    STATIONS.forEach((s, i) => this.sites.push(this.build(s, i, mat, crews[s.kind], physics)));

    // un seul pistolet vivant à la fois : celui qui a quitté sa pompe
    const mesh = (kind: PortKind, color: number): THREE.Mesh => {
      const k = new Kit();
      nozzle(k, kind, color);
      const m = new THREE.Mesh(k.build(), mat);
      m.castShadow = true;
      m.visible = false;
      this.group.add(m);
      return m;
    };
    const page = document.createElement('canvas');
    page.width = 384;
    page.height = 216;
    const map = new THREE.CanvasTexture(page);
    map.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.28), new THREE.MeshBasicMaterial({ map, toneMapped: false }));
    screen.visible = false;
    this.group.add(screen);
    this.live = { mesh: { essence: mesh('carburant', GREEN), gazole: mesh('carburant', YELLOW), charge: mesh('charge', 0x35d884) }, hose: { carburant: new Hose(HANG.carburant.r, rubber), charge: new Hose(HANG.charge.r, cable) }, screen, page: page.getContext('2d')!, map };
    this.group.add(this.live.hose.carburant.mesh, this.live.hose.charge.mesh);
    city.group.add(this.group);
  }

  // ------------------------------------------------------------------ construction
  private build(s: StationSite, seed: number, mat: THREE.Material, crew: THREE.BufferGeometry[], physics: PhysicsWorld): Site {
    const look = LOOK[s.kind];
    const F = s.frame;
    const kind: PortKind = s.kind === 'essence' ? 'carburant' : 'charge';
    const group = new THREE.Group();
    group.position.set(F.X, 0, F.Z);
    group.rotation.y = yawOf(s);
    group.updateMatrixWorld(true);
    const near = new THREE.Group();
    group.add(near);
    const span = Math.max(...s.posts) + (s.kind === 'essence' ? 4.8 : 4.4); // demi-longueur d'un îlot
    const ground = (u: number, v: number): number => {
      const q = s.slab;
      if (q && u > q.u0 && u < q.u1 && v > q.v0 && v < q.v1) return q.y;
      return this.city.floor(...worldOf(s, u, v));
    };
    const tops = s.islands.map((v) => Math.max(ground(-span, v), ground(0, v), ground(span, v)) + CURB);
    const level = (u: number, v: number): number => {
      const i = Math.abs(u) < span ? s.islands.findIndex((q) => Math.abs(v - q) < WIDE / 2) : -1;
      return i < 0 ? ground(u, v) : tops[i];
    };
    const k = new Kit();
    const cast = new Kit();
    const turn = new THREE.Quaternion().setFromAxisAngle(UP, group.rotation.y);
    const q = { x: turn.x, y: turn.y, z: turn.z, w: turn.w };
    const solid = (u: number, y: number, v: number, hu: number, hy: number, hv: number): void => {
      const [x, z] = worldOf(s, u, v);
      physics.addStaticBox([x, y, z], [hu, hy, hv], q, 'beton', 0.6);
    };
    /** Peinture au sol, qui suit la pente. */
    const mark = (u0: number, u1: number, v0: number, v1: number, hex: number, up = 0.018): void => {
      const p = (u: number, v: number): [number, number, number] => [u, ground(u, v) + up, v];
      k.mt(hex, 0.85).quad(p(u0, v1), p(u1, v1), p(u1, v0), p(u0, v0));
    };

    // ------------------------------------------------------------ îlots, arceaux, poteaux
    const roofY = Math.max(ground(-s.roof.u, -s.roof.v), ground(s.roof.u, -s.roof.v), ground(-s.roof.u, s.roof.v), ground(s.roof.u, s.roof.v)) + s.roof.h;
    s.islands.forEach((v, i) => {
      const y = tops[i];
      k.mt(0xbdbab2, 0.9).box(2 * span, CURB + 0.5, WIDE, 0, y - (CURB + 0.5) / 2, v);
      k.mt(look.brand, 0.7).box(2 * span + 0.02, 0.09, WIDE + 0.02, 0, y - 0.1, v);
      solid(0, y - 0.25, v, span, 0.25, WIDE / 2);
      for (const e of [-1, 1]) {
        const u = e * (span - 0.32);
        k.mt(0xf0b51c, 0.45);
        for (const z of [-0.34, 0.34]) k.cyl(0.045, 0.045, 0.86, 12, u, y, v + z);
        k.add(new THREE.CapsuleGeometry(0.045, 0.68, 4, 12).rotateX(Math.PI / 2).translate(u, y + 0.86, v));
        solid(u, y + 0.45, v, 0.06, 0.45, 0.4);
        // poteau de l'auvent, habillé aux couleurs de la station
        const c = e * (span - 0.95);
        k.mt(0xe9ebea, 0.5).box(0.3, roofY - y, 0.3, c, (y + roofY) / 2, v);
        k.mt(look.brand, 0.45).box(0.4, 1.25, 0.4, c, y + 0.62, v);
        cast.box(0.3, roofY - y, 0.3, c, (y + roofY) / 2, v);
        solid(c, y + 2, v, 0.2, 2, 0.2);
      }
    });

    // ------------------------------------------------------------ auvent
    const { u: ru, v: rv } = s.roof;
    k.mt(0xf3f4f2, 0.6).box(2 * ru, 0.62, 2 * rv, 0, roofY + 0.31, 0);
    k.mt(0x53585d, 0.85).box(2 * ru - 0.5, 0.05, 2 * rv - 0.5, 0, roofY + 0.63, 0);
    k.mt(look.brand, 0.42);
    for (const e of [-1, 1]) k.box(2 * ru + 0.1, 0.56, 0.06, 0, roofY + 0.33, e * (rv + 0.02)).box(0.06, 0.56, 2 * rv + 0.1, e * (ru + 0.02), roofY + 0.33, 0);
    k.mt(look.band, 0.4, 0, 0.8);
    for (const e of [-1, 1]) k.box(2 * ru + 0.14, 0.06, 0.05, 0, roofY + 0.03, e * (rv + 0.04)).box(0.05, 0.06, 2 * rv + 0.14, e * (ru + 0.04), roofY + 0.03, 0);
    const lamps: number[] = [];
    for (const v of s.islands) for (const u of s.posts) for (const e of [-1, 1]) {
      k.mt(0xfff3dc, 0.35, 0, 0.9).box(1.3, 0.03, 0.46, u, roofY - 0.012, v + e * LANE_OFF);
      const [x, z] = worldOf(s, u, v + e * LANE_OFF);
      lamps.push(x, roofY + 0.25, z); // dans l'épaisseur de l'auvent : elle éclaire le sol, pas le plafond
    }
    this.city.life.addLamps(lamps);
    cast.box(2 * ru, 0.62, 2 * rv, 0, roofY + 0.31, 0);
    if (s.kind === 'electrique')
      // l'auvent produit son électricité : rangées de panneaux solaires
      for (let i = 0; i < 9; i++) {
        const v = -rv + 2.1 + i * ((2 * rv - 4.2) / 8);
        k.move(0, roofY + 1.0, v, 0.2).mt(0x15233f, 0.16).box(2 * ru - 2.4, 0.05, 1.9);
        k.mt(0xaab1b8, 0.4);
        for (let j = 0; j <= 16; j++) k.box(0.035, 0.058, 1.9, -ru + 1.2 + (j * (2 * ru - 2.4)) / 16);
        k.move();
      }

    // ------------------------------------------------------------ pompes ou bornes
    const posts: Post[] = [];
    dispensers(s).forEach(({ u, v }, i) => {
      const y = tops[s.islands.indexOf(v)];
      k.move(u, y, v);
      cast.move(u, y, v);
      if (kind === 'carburant') {
        k.mt(0x2f3338, 0.6).box(1.0, 0.12, 0.62, 0, 0.06, 0);
        k.mt(0xf5f4f0, 0.34).box(0.9, 1.52, 0.5, 0, 0.88, 0);
        k.mt(look.brand, 0.36).box(0.98, 0.42, 0.58, 0, 1.85, 0);
        k.mt(0xffffff, 0.4, 0, 0.7).box(0.74, 0.14, 0.594, 0, 1.86, 0);
        for (const b of [-1, 1]) {
          k.mt(0x0d1013, 0.18).box(0.56, 0.33, 0.02, 0, 1.43, b * 0.252);
          k.mt(0x9da2a7, 0.5).box(0.2, 0.15, 0.02, 0, 1.08, b * 0.254);
          for (const a of [-1, 1]) {
            k.mt(0x202429, 0.6).box(0.17, 0.5, 0.05, a * 0.32, 1.02, b * 0.26);
            k.mt(a === b ? GREEN : YELLOW, 0.5).box(0.17, 0.09, 0.054, a * 0.32, 1.33, b * 0.26);
            k.mt(0x2b2f33, 0.45).cyl(0.02, 0.02, 0.1, 10, a * 0.42, 2.05, b * 0.2).box(0.045, 0.045, 0.2, a * 0.42, 2.13, b * 0.28);
          }
        }
        cast.box(0.98, 2.06, 0.58, 0, 1.03, 0);
        solid(u, y + 1.03, v, 0.49, 1.03, 0.29);
      } else {
        k.mt(0x2b2f33, 0.6).box(0.84, 0.1, 0.6, 0, 0.05, 0);
        k.mt(0xf3f5f4, 0.28).box(0.66, 2.1, 0.42, 0, 1.15, 0);
        k.mt(0x0c0f11, 0.12).box(0.52, 1.72, 0.44, 0, 1.24, 0);
        k.mt(0x35d884, 0.35, 0, 0.75);
        for (const a of [-1, 1]) k.box(0.03, 1.72, 0.446, a * 0.285, 1.24, 0);
        k.mt(look.brand, 0.4).box(0.72, 0.16, 0.48, 0, 2.24, 0);
        for (const b of [-1, 1]) {
          k.mt(0x2a2e32, 0.5).box(0.13, 0.2, 0.08, b * 0.17, 1.06, b * 0.24);
          k.mt(0x2b2f33, 0.45).box(0.05, 0.05, 0.3, b * 0.36, 2.24, b * 0.2);
        }
        cast.box(0.66, 2.3, 0.42, 0, 1.15, 0);
        solid(u, y + 1.1, v, 0.36, 1.1, 0.23);
        // places peintes, une de chaque côté
        k.move();
        for (const e of [-1, 1]) {
          const c = v + e * LANE_OFF;
          mark(u - 2.75, u + 2.75, c - 1.22, c + 1.22, 0x2b7d5c);
          for (const w of [-1, 1]) mark(u + w * 2.81 - 0.06, u + w * 2.81 + 0.06, c - 1.32, c + 1.32, 0xf2f4f2, 0.024), mark(u - 2.75, u + 2.75, c + w * 1.27 - 0.05, c + w * 1.27 + 0.05, 0xf2f4f2, 0.024);
        }
      }
      k.move();
      cast.move();
      const man = new Attendant(crew[(i + seed) % crew.length], mat, i + seed * 5);
      const [hx, hz] = worldOf(s, u + 1.18, v);
      const home = new V(hx, y, hz);
      const rest = group.rotation.y + (i % 2 ? 1 : -1) * (Math.PI / 2 - 0.35);
      man.place(home, rest);
      this.group.add(man.mesh);
      posts.push({ s: null as unknown as Site, u, v, y, home, rest, man });
    });
    if (kind === 'carburant')
      // flèches dans le sens des voies, et ligne d'arrêt devant chaque pompe
      for (const v of s.islands) for (const e of [-1, 1]) {
        const c = v + e * LANE_OFF;
        for (const u of [-span - 3.2, span + 1.4]) {
          mark(u, u + 1.3, c - 0.08, c + 0.08, 0xf0f0ea);
          const p = (a: number, w: number): [number, number, number] => [a, ground(a, w) + 0.018, w];
          k.quad(p(u + 1.3, c + 0.32), p(u + 2.1, c), p(u + 2.1, c), p(u + 1.3, c - 0.32));
        }
        mark(-span, span, c + e * 1.55 - 0.05, c + e * 1.55 + 0.05, 0xf0c02c);
      }

    // ------------------------------------------------------------ mobilier : seau et raclette, poubelle, extincteur
    s.islands.forEach((v, i) => {
      const y = tops[i];
      const u = -span + 2.0;
      k.mt(0x2c5f9e, 0.5).cyl(0.13, 0.16, 0.3, 14, u, y, v).mt(0x20242a, 0.6).cyl(0.012, 0.012, 0.75, 8, u + 0.05, y + 0.1, v).box(0.03, 0.03, 0.26, u + 0.05, y + 0.86, v);
      k.mt(0x3a4046, 0.6).cyl(0.2, 0.2, 0.86, 18, u + 0.62, y, v).mt(look.brand, 0.5).cyl(0.205, 0.205, 0.09, 18, u + 0.62, y + 0.68, v);
      k.mt(0xc2201a, 0.35).cyl(0.075, 0.075, 0.46, 14, span - 1.5, y + 0.12, v).mt(0x15181b, 0.5).cyl(0.03, 0.03, 0.1, 10, span - 1.5, y + 0.58, v);
    });
    if (s.slab) this.kiosk(k, cast, solid, group, look, s.slab.y);

    const body = new THREE.Mesh(k.build(), mat);
    body.receiveShadow = true;
    group.add(body);
    const shade = cast.build().applyMatrix4(group.matrixWorld);
    this.city.shadow.addStatic(shade);
    this.city.shadow.addNear(shade);

    // ------------------------------------------------------------ enseignes et totem des prix
    const sign = (map: THREE.Texture, w: number, h: number, at: [number, number, number], yaw: number): void => {
      const m = new THREE.MeshBasicMaterial({ map, toneMapped: false });
      this.glow.push({ m, k: 1.05 });
      const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
      o.position.set(...at);
      o.rotation.y = yaw;
      group.add(o);
    };
    const title = kind === 'carburant' ? 'DRIFTLAB ÉNERGIE' : 'HYPERCHARGE DRIFTLAB';
    const name = canvas(1024, 72, (g) => {
      g.fillStyle = look.css;
      g.fillRect(0, 0, 1024, 72);
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `800 52px ${FONT}`;
      g.fillText(title, 512, 39);
    });
    for (const e of [-1, 1]) sign(name, 7.2, 0.5, [0, roofY + 0.33, e * (rv + 0.06)], e > 0 ? 0 : Math.PI), sign(name, 7.2, 0.5, [e * (ru + 0.06), roofY + 0.33, 0], e * (Math.PI / 2));
    const prices = canvas(256, 512, (g) => {
      g.fillStyle = look.dark;
      g.fillRect(0, 0, 256, 512);
      g.fillStyle = look.css;
      g.fillRect(0, 0, 256, 122);
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `800 40px ${FONT}`;
      g.fillText('DRIFTLAB', 128, 44);
      g.font = `600 27px ${FONT}`;
      g.fillText(kind === 'carburant' ? 'Énergie' : 'Hypercharge', 128, 88);
      const rows = kind === 'carburant' ? [['SANS PLOMB', '#5fd083'], ['GAZOLE', '#f1c93b']] : [['350 kW', '#5ff0a0'], ['1 minute', '#5ff0a0']];
      rows.forEach(([t, c], i) => {
        const y = 170 + i * 128;
        g.fillStyle = c;
        g.font = `700 29px ${FONT}`;
        g.fillText(t, 128, y);
        g.fillStyle = '#fff';
        g.font = `800 50px ${FONT}`;
        g.fillText('0,00 €', 128, y + 48);
      });
      g.fillStyle = '#b9c0c8';
      g.font = `600 27px ${FONT}`;
      g.fillText(kind === 'carburant' ? 'Service à la pompe' : 'On branche pour toi', 128, 458);
    });
    const stands: [number, number, number][] = s.id === 'essence1' ? [[-13, 14.4, Math.PI / 2]] : s.id === 'essence2' ? [[0, -21.4, Math.PI / 2]] : [[-38, 21, 0], [38, -21, 0]];
    const post = new Kit();
    for (const [u, v, yaw] of stands) {
      const y = ground(u, v);
      post.move(u, y, v, 0, yaw).mt(0x2a2e33, 0.5).box(2.5, 6.4, 0.34, 0, 3.5, 0).mt(look.brand, 0.45).box(2.56, 0.3, 0.4, 0, 0.45, 0).move();
      for (const e of [-1, 1]) sign(prices, 2.3, 4.6, [u + Math.sin(yaw) * e * 0.18, y + 4.3, v + Math.cos(yaw) * e * 0.18], yaw + (e > 0 ? 0 : Math.PI));
      solid(u, y + 3.2, v, yaw ? 0.2 : 1.25, 3.2, yaw ? 1.25 : 0.2);
    }
    group.add(new THREE.Mesh(post.build(), mat));

    // ------------------------------------------------------------ pistolets accrochés et leurs tuyaux
    const hung: THREE.InstancedMesh[] = [];
    const M = new THREE.Matrix4();
    for (const a of kind === 'carburant' ? [1, -1] : [1]) {
      const h = HANG[kind];
      const g = new Kit();
      const at = h.at(a);
      const turnTo = aim(h.dir, new THREE.Quaternion());
      const e = new THREE.Euler().setFromQuaternion(turnTo);
      g.move(at.x, at.y, at.z, e.x, e.y, e.z);
      nozzle(g, kind, kind === 'charge' ? 0x35d884 : a > 0 ? GREEN : YELLOW);
      g.move();
      const tail = TAIL.clone().applyQuaternion(turnTo).add(at);
      const o = h.out(a);
      const w = at.z + 0.17;
      const c = kind === 'carburant' ? 0x141517 : 0x1b1d1f;
      const low = kind === 'carburant' ? 0.36 : 0.3;
      g.mt(c, 0.6).add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([o, new V(o.x + a * 0.06, 1.65, w - 0.03), new V(o.x + a * 0.05, 0.8, w + 0.02), new V(o.x, low + 0.05, w + 0.02), new V((o.x + tail.x) / 2, low, w), new V(tail.x + a * 0.01, low + 0.2, w - 0.01), tail]), 44, h.r, 8));
      const m = new THREE.InstancedMesh(g.build(), mat, posts.length * 2);
      posts.forEach((p, i) => {
        m.setMatrixAt(2 * i, M.makeTranslation(p.u, p.y, p.v));
        m.setMatrixAt(2 * i + 1, M.makeRotationY(Math.PI).setPosition(p.u, p.y, p.v));
      });
      m.computeBoundingSphere();
      hung.push(m);
      near.add(m);
    }

    // ------------------------------------------------------------ nuit : nappe de lumière sous l'auvent
    const lit = new THREE.PlaneGeometry(2 * ru + 9, 2 * rv + 9, 10, 8).rotateX(-Math.PI / 2);
    const P = lit.getAttribute('position');
    for (let i = 0; i < P.count; i++) P.setY(i, ground(P.getX(i), P.getZ(i)) + 0.03);
    const mist = new THREE.Mesh(lit, this.pools);
    mist.renderOrder = 2;
    near.add(mist);

    this.group.add(group);
    const site: Site = { s, group, hung, near, posts, yaw: group.rotation.y, level, floor: (x, z) => level(...localOf(s, x, z)) };
    for (const p of posts) p.s = site;
    return site;
  }

  /** Boutique de la station de campagne. */
  private kiosk(k: Kit, cast: Kit, solid: (u: number, y: number, v: number, hu: number, hy: number, hv: number) => void, group: THREE.Group, look: (typeof LOOK)['essence'], y: number): void {
    const [w, h, d, v] = [15, 3.9, 6, 13.4];
    k.move(0, y, v);
    k.mt(0xeeece6, 0.8).box(w, h, 0.25, 0, h / 2, d / 2).box(0.25, h, d, -w / 2, h / 2, 0).box(0.25, h, d, w / 2, h / 2, 0).box(w, 0.9, 0.2, 0, h - 0.45, -d / 2);
    k.mt(0x4b5157, 0.85).box(w + 0.7, 0.24, d + 1.5, 0, h + 0.12, -0.4);
    k.mt(look.brand, 0.42).box(w + 0.74, 0.5, 0.08, 0, h + 0.02, -d / 2 - 1.12);
    k.mt(look.band, 0.4, 0, 0.8).box(w + 0.74, 0.05, 0.1, 0, h - 0.24, -d / 2 - 1.12);
    k.mt(0x8d9094, 0.6).box(w - 0.3, 0.04, d - 0.3, 0, 0.02, 0);
    k.mt(0x2a2e33, 0.4);
    for (let i = 0; i <= 8; i++) k.box(0.07, h - 0.9, 0.12, -w / 2 + (i * w) / 8, (h - 0.9) / 2, -d / 2);
    k.box(w, 0.1, 0.12, 0, 0.05, -d / 2);
    // rayons vus par la vitrine, comptoir, lumière
    for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) {
      k.mt(0xd7d9da, 0.6).box(1.7, 0.05, 0.5, -5.6 + i * 2.1, 0.35 + j * 0.5, 0.4);
      for (let q = 0; q < 6; q++) k.mt([0xd23b2a, 0xe7b02a, 0x2b6cb0, 0x3f9a58, 0xf0ede4, 0x8a3f8f][(i * 5 + j * 3 + q) % 6], 0.6).box(0.2, 0.3, 0.34, -6.25 + i * 2.1 + q * 0.26, 0.53 + j * 0.5, 0.4);
    }
    k.mt(0x6d4a30, 0.6).box(2.6, 1.05, 0.7, 5.4, 0.53, -0.4);
    k.mt(0xfff1d8, 0.4, 0, 1).box(w - 2, 0.04, 0.3, 0, h - 0.6, -1).box(w - 2, 0.04, 0.3, 0, h - 0.6, 1.4);
    k.move();
    cast.box(w + 0.7, 0.3, d + 1.5, 0, y + h + 0.1, v - 0.4).box(w, h, 0.25, 0, y + h / 2, v + d / 2);
    solid(0, y + h / 2, v, w / 2, h / 2, d / 2);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h - 0.9).rotateY(Math.PI).translate(0, y + (h - 0.9) / 2, v - d / 2 - 0.02), new THREE.MeshStandardMaterial({ color: 0x9fc0cf, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false }));
    glass.renderOrder = 2;
    group.add(glass);
  }

  // ------------------------------------------------------------------ pistolet vivant
  private get color(): string {
    const j = this.job!;
    return j.kind === 'charge' ? 'charge' : j.v.spec.engine.diesel ? 'gazole' : 'essence';
  }
  /** Le pistolet passe à une autre tenue en `T` secondes. */
  private shift(to: () => Pose, T: number): void {
    const { tool } = this;
    tool.from.p.copy(tool.p);
    tool.from.q.copy(tool.q);
    tool.to = to;
    tool.k = 0;
    tool.T = T;
  }
  private readonly pose: Pose = { p: new V(), q: new THREE.Quaternion() };
  /** Accroché à sa pompe. */
  private hangPose(post: Post, a: number, b: number): () => Pose {
    const h = HANG[this.job!.kind];
    const at = h.at(1);
    const local = new V(a * at.x, at.y, b * at.z);
    const dir = new V(0, h.dir.y, b * h.dir.z);
    return () => {
      this.pose.p.copy(this.worldAt(post, local.x, local.y, local.z));
      aim(this.turned(post, dir), this.pose.q);
      return this.pose;
    };
  }
  private readonly tmp = new V();
  /** Point donné depuis le pied d'une pompe (le long, haut, en travers), dans le monde. */
  private worldAt(post: Post, u: number, y: number, v: number): THREE.Vector3 {
    const [x, z] = worldOf(post.s.s, post.u + u, post.v + v);
    return this.tmp.set(x, post.y + y, z);
  }
  private turned(post: Post, d: THREE.Vector3): THREE.Vector3 {
    return new V(d.x, d.y, d.z).applyAxisAngle(UP, post.s.yaw);
  }
  /** Tenu à la main, bec vers l'avant et vers le haut. */
  private handPose(m: Attendant): () => Pose {
    return () => {
      m.local(0.33, 1.03 + 0.008 * Math.sin(this.t * 7), 0.2, this.pose.p);
      aim(new V(Math.cos(m.yaw) * 0.82, 0.57, -Math.sin(m.yaw) * 0.82), this.pose.q);
      return this.pose;
    };
  }
  /** Présenté devant la trappe (`d` = 1 : enfoncé). */
  private portPose(kind: PortKind, d: () => number): () => Pose {
    const n = new V();
    return () => {
      this.port(kind, this.pose.p, n);
      const out = kind === 'carburant' ? 0.165 : 0.142;
      this.pose.p.addScaledVector(n, out + 0.17 * (1 - d()));
      const dir = n.negate();
      if (kind === 'carburant') dir.y -= 0.2, (this.pose.p.y += 0.03);
      else this.pose.p.y -= 0.004;
      aim(dir, this.pose.q);
      return this.pose;
    };
  }

  /** Trappe de la voiture, dans le monde : centre et direction vers l'extérieur. Donnée par la vue, qui l'a relevée sur la tôle. */
  port: (kind: PortKind, at: THREE.Vector3, n: THREE.Vector3) => boolean = () => false;
  /** Ouvre ou ferme la trappe dessinée. */
  flap: (kind: PortKind, open: number) => void = () => {};
  /** Témoin de charge autour de la prise. */
  lamp: (k: number) => void = () => {};

  /** La voiture ne doit pas bouger. */
  get hold(): boolean {
    return !!this.job?.hold;
  }
  get busy(): boolean {
    return this.job !== null;
  }

  // ------------------------------------------------------------------ le service, geste après geste
  private *wait(T: number, stop = true): Generator<void, void, number> {
    for (let t = 0; t < T && !(stop && this.job?.stop); ) t += yield;
  }
  private *walk(m: Attendant, path: THREE.Vector3[], v = WALK, stop = true): Generator<void, void, number> {
    for (const p of path) {
      let stuck = 0;
      for (let t = 0; t < 12 && !(stop && this.job?.stop); ) {
        const dt = yield;
        t += dt;
        if (m.go(p, v, dt)) break;
        // passage trop étroit entre la voiture et la pompe : il s'arrête au plus près
        stuck = t > 0.4 && m.speed < 0.2 ? stuck + dt : 0;
        if (stuck > 0.5) break;
      }
    }
  }
  private *turn(m: Attendant, yaw: number): Generator<void, void, number> {
    for (let t = 0; t < 0.8; ) {
      const dt = yield;
      t += dt;
      if (m.face(yaw, dt, 10)) break;
    }
  }
  /** Chemin d'un point à un autre en faisant le tour de la voiture. */
  private around(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const b = this.box;
    const [fa, ra] = inBox(b, from.x, from.z);
    const [fb, rb] = inBox(b, to.x, to.z);
    if (ra * rb > 0 || Math.abs(fa) > 9) return [to];
    const w = b.half + 0.5;
    const via = (f: number): { l: number; p: [number, number][] } => {
      const p: [number, number][] = [[f, Math.sign(ra) * w], [f, Math.sign(rb) * w]];
      return { p, l: Math.hypot(f - fa, w - Math.abs(ra)) + 2 * w + Math.hypot(f - fb, w - Math.abs(rb)) };
    };
    const [x, y] = [via(b.front + 0.55), via(-b.rear - 0.55)];
    return [...(x.l < y.l ? x : y).p.map(([f, r]) => new V(...split(fromBox(b, f, r), from.y))), to];
  }

  private *serve(j: Job): Generator<void, void, number> {
    const { post, a, b, kind, v } = j;
    const m = post.man;
    const { tool } = this;
    const site = post.s;
    const flat = (u: number, w: number): THREE.Vector3 => {
      const [x, z] = worldOf(site.s, post.u + u, post.v + w);
      return new V(x, 0, z);
    };
    const front = HANG[kind].at(1).z;
    const side = a * HANG[kind].at(1).x;
    const spot = flat(side, b * (front + 0.48));
    const facing = site.yaw + (b > 0 ? 1 : -1) * (Math.PI / 2); // face à la pompe
    const P = new V();
    const N = new V();
    this.port(kind, P, N);
    const eye = P.clone();
    this.back.delete(m);
    m.wave = 0;
    m.look = eye;
    this.now = { kind, phase: 'arrivee', level: 0, added: 0, size: 1, left: 0, rate: 0 };
    // 1. jusqu'à la pompe
    yield* this.walk(m, a > 0 ? [flat(0.86, b * 0.6), spot] : [flat(0.9, b * 0.72), spot], WALK * 1.1);
    yield* this.turn(m, facing);
    let taken = false;
    if (!j.stop) {
      // 2. il décroche : contact coupé, comme à toutes les pompes
      j.hold = true;
      this.wasOn = v.engine.ignition;
      this.ignition = false;
      this.asked = 0;
      const rest = this.hangPose(post, a, b)();
      tool.p.copy(rest.p);
      tool.q.copy(rest.q);
      tool.to = this.hangPose(post, a, b);
      tool.k = 1;
      m.right = tool.p;
      m.look = tool.p;
      yield* this.wait(0.42);
      if (!j.stop) {
        this.take(post, a, b, true);
        taken = true;
        this.sound('decroche');
        this.trail = [spot.clone().setY(post.y + 1)];
        this.shift(this.handPose(m), 0.45);
        yield* this.wait(0.4);
        m.look = eye;
      }
    }
    if (taken && !j.stop) {
      // 3. il va à la trappe, en faisant le tour de la voiture s'il le faut
      this.port(kind, P, N);
      const right = new V(-N.z, 0, N.x).multiplyScalar(-1); // sa droite, quand il regarde la voiture
      const stand = new V(P.x + N.x * 0.62 - right.x * 0.2, 0, P.z + N.z * 0.62 - right.z * 0.2);
      const way = this.around(m.pos, stand);
      for (const p of way) {
        yield* this.walk(m, [p]);
        if (p !== stand && !j.stop) this.trail.push(p.clone().setY(post.y + 0.6));
      }
      yield* this.turn(m, Math.atan2(N.z, -N.x));
    }
    if (taken && !j.stop) {
      // 4. la trappe, de la main gauche
      const lid = new V();
      const reach = (): void => void (this.port(kind, lid, N), lid.addScaledVector(N, 0.03), (lid.y -= 0.02));
      reach();
      m.left = lid;
      yield* this.wait(0.38);
      this.flap(kind, 1);
      this.sound('trappe');
      yield* this.wait(0.42);
      m.left = null;
      // 5. le pistolet
      let depth = 0;
      this.shift(this.portPose(kind, () => depth), 0.38);
      yield* this.wait(0.4);
      for (let t = 0; t < 0.3 && !j.stop; ) {
        t += yield;
        depth = Math.min(1, t / 0.3);
      }
      depth = 1;
      this.sound('clic');
      // 6. le plein
      if (!j.stop) yield* this.fill(j, m);
      v.service.lps = v.service.charge = 0;
      this.lamp(0);
      m.right = tool.p;
      if (kind === 'charge') yield* this.wait(0.3, false);
      // 7. on retire et on referme
      for (let t = 0; t < 0.22; ) {
        t += yield;
        depth = 1 - t / 0.22;
      }
      this.sound('clic');
      this.shift(this.handPose(m), 0.35);
      this.port(kind, lid, N);
      lid.addScaledVector(N, 0.05);
      m.left = lid;
      yield* this.wait(0.2, false);
      this.flap(kind, 0);
      yield* this.wait(0.25, false);
      m.left = null;
    }
    // la voiture est libre
    this.flap(kind, 0);
    v.service.lps = v.service.charge = 0;
    j.hold = false;
    if (this.wasOn && this.ignition === false) (this.ignition = true), (this.asked = 0);
    else this.ignition = null;
    if (this.now) {
      if (this.now.phase === 'plein' && this.now.level > 0.985) this.now.phase = 'fini';
      else this.now = null;
    }
    m.look = null;
    if (taken) {
      // 8. il raccroche
      const gone = this.box.p.distanceTo(m.pos) > 5;
      if (gone) this.trail = [spot.clone().setY(post.y + 1)];
      const way = gone ? [spot] : this.around(m.pos, spot);
      for (const p of way) {
        yield* this.walk(m, [p], WALK, false);
        this.trail.pop();
        if (!this.trail.length) this.trail = [spot.clone().setY(post.y + 1)];
      }
      yield* this.turn(m, facing);
      this.shift(this.hangPose(post, a, b), 0.4);
      yield* this.wait(0.45, false);
      this.take(post, a, b, false);
      this.sound('accroche');
      m.right = null;
      yield* this.wait(0.15, false);
    }
    if (this.now?.phase === 'fini') this.now = null;
    this.back.set(m, a > 0 ? [flat(0.86, b * 0.6), post.home] : [flat(0.9, b * 0.72), post.home]);
  }

  private *fill(j: Job, m: Attendant): Generator<void, void, number> {
    const { v, kind } = j;
    const n = this.now!;
    n.phase = 'plein';
    const { fuel, power } = v;
    const cap = kind === 'carburant' ? fuel.spec.capacityL : power!.battery.spec.kWh;
    const T = kind === 'carburant' ? fillTime(cap) : CHARGE_TIME;
    const amount = (): number => (kind === 'carburant' ? fuel.volumeL : power!.battery.soc * cap);
    const from = amount();
    n.size = cap;
    if (kind === 'carburant') v.service.lps = cap / T;
    else {
      v.service.charge = T;
      // branchée, la prise tient toute seule : il lâche et surveille
      m.right = null;
    }
    const hip = new V();
    let idle = 0;
    for (let t = 0; !j.stop; ) {
      const dt = yield;
      t += dt;
      const x = amount();
      n.level = x / cap;
      n.added = x - from;
      n.left = kind === 'carburant' ? ((cap - x) / cap) * T : chargeLeft(n.level) * T;
      n.rate = kind === 'carburant' ? (fuel.refueling ? v.service.lps : 0) : v.charging / 1000;
      if (kind === 'charge') this.lamp(0.55 + 0.45 * Math.sin(this.t * 3.2));
      else m.left = m.local(0.06, 1.0, -0.21, hip); // main sur la hanche
      idle = n.rate > 0 ? 0 : idle + dt;
      if (n.level > 0.9985) break;
      if (idle > 3.5) break; // réservoir percé, feu, moteur qui tourne encore : rien n'entre
    }
    n.level = Math.min(1, amount() / cap);
    m.left = null;
  }

  /** Cache (ou remet) le pistolet accroché, et montre celui que tient le pompiste. */
  private take(post: Post, a: number, b: number, out: boolean): void {
    const { hung } = post.s;
    const kind = this.job!.kind;
    const mesh = hung[kind === 'charge' ? 0 : a === b ? 0 : 1];
    const i = 2 * post.s.posts.indexOf(post) + (b > 0 ? 0 : 1);
    const M = new THREE.Matrix4();
    if (out) M.makeScale(0, 0, 0).setPosition(post.u, post.y, post.v);
    else M.makeRotationY(b > 0 ? 0 : Math.PI).setPosition(post.u, post.y, post.v);
    mesh.setMatrixAt(i, M);
    mesh.instanceMatrix.needsUpdate = true;
    this.tool.on = out;
    const { hose } = this.live;
    for (const m of Object.values(this.live.mesh)) m.visible = false;
    this.live.mesh[this.color].visible = out;
    hose.carburant.mesh.visible = hose.charge.mesh.visible = false;
    if (out) {
      hose[kind].mesh.visible = true;
      const o = this.outlet(post, a, b).clone();
      const tail = TAIL.clone().applyQuaternion(this.tool.q).add(this.tool.p);
      const low = post.y + 0.38;
      hose[kind].lay([o, new V(o.x, (o.y + low) / 2, o.z), new V((o.x + tail.x) / 2, low, (o.z + tail.z) / 2), tail]);
    }
    const { screen } = this.live;
    screen.visible = out;
    if (out) {
      const p = this.worldAt(post, 0, kind === 'charge' ? 1.62 : 1.43, b * (kind === 'charge' ? 0.226 : 0.266));
      screen.position.copy(p);
      screen.rotation.y = post.s.yaw + (b > 0 ? 0 : Math.PI);
      screen.scale.setScalar(kind === 'charge' ? 0.86 : 1);
      this.paint = 1;
    }
  }
  private outlet(post: Post, a: number, b: number): THREE.Vector3 {
    const o = HANG[this.job!.kind].out(1);
    return this.worldAt(post, a * o.x, o.y, b * o.z);
  }

  /** Fin immédiate : la voiture n'est plus là (garage, téléportation, voiture changée). */
  private abandon(): void {
    const j = this.job;
    if (!j) return;
    if (this.tool.on) this.take(j.post, j.a, j.b, false);
    j.v.service.lps = j.v.service.charge = 0;
    this.flap(j.kind, 0);
    this.lamp(0);
    const m = j.post.man;
    m.right = m.left = m.look = null;
    this.back.set(m, [j.post.home]);
    this.ignition = null;
    this.now = null;
    this.job = null;
    this.still = 0;
  }

  // ------------------------------------------------------------------ chaque image
  /**
   * @param throttle accélérateur du conducteur : l'enfoncer pendant le plein, c'est vouloir repartir.
   * @param free la voiture est conduite normalement (ni garage, ni menu qui la déplace).
   */
  update(dt: number, v: Vehicle, pos: THREE.Vector3, camera: THREE.Vector3, throttle: number, free: boolean, dim: number, night: boolean): void {
    this.t += dt;
    const { box } = this;
    const f = v.ch.fwd;
    const l = Math.hypot(f.x, f.z) || 1;
    box.p.copy(pos);
    box.fx = f.x / l;
    box.fz = f.z / l;
    box.front = v.plan.reach.front - 0.2;
    box.rear = v.plan.reach.rear - 0.06;
    box.half = v.plan.reach.side - 0.1;
    box.top = pos.y + v.plan.reach.top - 0.12;

    for (const s of this.sites) {
      const d = Math.hypot(camera.x - s.group.position.x, camera.z - s.group.position.z);
      s.group.visible = d < 1500;
      s.near.visible = d < 170;
      for (const p of s.posts) {
        const m = p.man;
        m.mesh.visible = d < 150;
        if (!m.mesh.visible) continue;
        m.mesh.castShadow = d < 45;
        this.tend(p, dt, v, pos);
      }
    }
    this.pools.opacity = (night ? 0.34 : 0) * (1 - 0.9 * dim);
    this.pools.visible = night;
    for (const { m, k } of this.glow) m.color.setScalar(k * (night ? 1.25 : 0.92) * (1 - 0.7 * dim));

    this.start(dt, v, pos, free);
    const j = this.job;
    if (j) {
      const at = this.eye;
      this.port(j.kind, at, this.nrm);
      const moved = at.distanceTo(j.spot);
      if (j.v !== v || !free || moved > 12 || pos.distanceTo(this.lastPos) > 12) this.abandon();
      else {
        this.gas = throttle > 0.3 ? this.gas + dt : 0;
        if ((this.gas > 0.12 || moved > 0.45 || v.fuel.ignited || v.fuel.exploded) && !j.stop) j.stop = true;
        if (j.run.next(dt).done) this.job = null;
        else this.carry(dt, j);
      }
    }
    this.lastPos.copy(pos);
    // contact : la demande s'éteint quand elle est satisfaite, ou au bout de quelques secondes
    if (this.ignition !== null && (this.asked += dt) > (this.ignition ? 4 : 1e9)) this.ignition = null;
    if (this.ignition === true && v.engine.ignition) this.ignition = null;
  }
  private readonly eye = new V();
  private readonly nrm = new V();

  /** Pompiste au repos : il regarde la voiture qui arrive, lui fait signe, et reste hors de son passage. */
  private tend(p: Post, dt: number, v: Vehicle, pos: THREE.Vector3): void {
    const m = p.man;
    const mine = this.job?.post === p;
    const y = p.s.floor(m.pos.x, m.pos.z);
    m.pos.y += (y - m.pos.y) * Math.min(1, dt * 14);
    if (!mine) {
      const way = this.back.get(m);
      if (way) {
        if (!way.length) this.back.delete(m);
        else if (m.go(way[0], WALK, dt)) way.shift();
      } else m.face(p.rest, dt, 4);
      const d = Math.hypot(pos.x - m.pos.x, pos.z - m.pos.z);
      m.look = d < 22 ? this.watch.copy(pos) : null;
      const [u, w] = localOf(p.s.s, pos.x, pos.z);
      const close = !this.job && this.fits(v, p.s.s) && Math.abs(v.speed) > 0.6 && Math.abs(v.speed) < 14 && d < 15 && Math.abs(w - p.v) < 5 && Math.abs(u) < 40;
      m.wave = close && this.nearest(p, pos) ? 1 : 0;
    }
    // la voiture le pousse sur le côté plutôt que de le traverser
    const b = this.box;
    const [f, r] = inBox(b, m.pos.x, m.pos.z);
    const g = 0.3;
    if (f < b.front + g && f > -b.rear - g && Math.abs(r) < b.half + g) {
      const [e0, e1, e2] = [b.front + g - f, f + b.rear + g, b.half + g - Math.abs(r)];
      const e = Math.min(e0, e1, e2);
      const [nf, nr] = e === e2 ? [f, Math.sign(r || 1) * (b.half + g)] : e === e0 ? [b.front + g, r] : [-b.rear - g, r];
      const [x, z] = fromBox(b, nf, nr);
      m.pos.x += (x - m.pos.x) * Math.min(1, dt * 20);
      m.pos.z += (z - m.pos.z) * Math.min(1, dt * 20);
      if (!mine && !this.back.has(m)) this.back.set(m, [p.home]);
    }
    m.update(dt);
  }
  private readonly watch = new V();
  private nearest(p: Post, pos: THREE.Vector3): boolean {
    const d = (q: Post): number => Math.hypot(q.home.x - pos.x, q.home.z - pos.z);
    return p.s.posts.every((q) => d(q) >= d(p) - 1e-6);
  }
  /** Distance à vol d'oiseau de la station la plus proche qui sert cette énergie (m). */
  closest(kind: PortKind, pos: THREE.Vector3): number {
    return Math.min(...this.sites.filter((q) => (q.s.kind === 'essence') === (kind === 'carburant')).map((q) => Math.hypot(pos.x - q.group.position.x, pos.z - q.group.position.z)));
  }
  /** Cette station sert-elle à cette voiture, et en a-t-elle besoin ? */
  private fits(v: Vehicle, s: StationSite): boolean {
    const p = portsOf(v);
    return s.kind === 'essence' ? !!p.carburant && v.fuel.volumeL < 0.985 * v.fuel.spec.capacityL : !!p.charge && v.power!.battery.soc < 0.985;
  }

  /** La voiture s'est arrêtée : une pompe est-elle à portée de sa trappe ? */
  private start(dt: number, v: Vehicle, pos: THREE.Vector3, free: boolean): void {
    if (this.job || !free) return void (this.still = 0);
    const site = this.sites.find((q) => Math.hypot(pos.x - q.group.position.x, pos.z - q.group.position.z) < 48);
    if (!site) return void ((this.still = 0), (this.told = ''));
    const s = site.s;
    const [cu, cv] = localOf(s, pos.x, pos.z);
    const under = Math.abs(cu) < s.roof.u + 6 && Math.abs(cv) < s.roof.v + 4;
    const ports = portsOf(v);
    const ok = this.fits(v, s);
    if (this.told !== s.id && (under || Math.hypot(cu, cv) < 34)) {
      this.told = s.id;
      if (s.kind === 'essence' && !ports.carburant) this.say('Ici, c’est de l’essence. Pour te recharger, ouvre la carte : la grande station électrique est dans les docks.', 5200);
      else if (s.kind === 'electrique' && !ports.charge) this.say(v.power ? 'Cette hybride se recharge en roulant : elle n’a pas de prise.' : 'Ici, on recharge les voitures électriques. Pour l’essence, ouvre la carte.', 5200);
      else if (ok) this.say(s.kind === 'essence' ? `Arrête-toi à côté d’une pompe : le pompiste fait le plein. Trappe ${ports.carburant!.where}.` : `Gare-toi à côté d’une borne : on te branche. Prise ${ports.charge!.where}.`, 5200);
    }
    this.still = Math.abs(v.speed) < 0.35 && under && ok ? this.still + dt : 0;
    if (this.still < 0.5 || v.fuel.ignited || v.fuel.exploded || v.ch.up.y < 0.8) return;
    const kind: PortKind = s.kind === 'essence' ? 'carburant' : 'charge';
    const P = new V();
    if (!this.port(kind, P, new V())) return;
    const [pu, pv] = localOf(s, P.x, P.z);
    let best: { post: Post; b: number; d: number } | null = null;
    for (const post of site.posts) {
      const across = cv - post.v;
      if (Math.abs(across) < 1.3 || Math.abs(across) > 4.1) continue;
      const b = Math.sign(across);
      const d = Math.abs(pu - post.u) + 0.35 * Math.abs(across) + ((pv - cv) * b > 0 ? 0.6 : 0);
      if (Math.abs(pu - post.u) < 7.5 && (!best || d < best.d)) best = { post, b, d };
    }
    if (!best) {
      if (this.still > 1.4 && this.still - dt <= 1.4) {
        // de quel côté est la pompe la plus proche, pour qui est au volant ?
        const near = site.posts.reduce((a, q) => (Math.hypot(q.u - cu, q.v - cv) < Math.hypot(a.u - cu, a.v - cv) ? q : a));
        const [nx, nz] = worldOf(s, near.u, near.v);
        const ahead = (nx - pos.x) * this.box.fx + (nz - pos.z) * this.box.fz;
        const what = s.kind === 'essence' ? 'pompe' : 'borne';
        this.say(Math.abs(cu - near.u) < 7 ? `Rapproche-toi, le long d’une ${what}.` : `${ahead > 0 ? 'Avance' : 'Recule'} un peu, le long d’une ${what}.`, 2800);
      }
      return;
    }
    this.still = 0;
    const diesel = !!v.spec.engine.diesel;
    const { post, b } = best;
    const j: Job = { post, b, a: kind === 'charge' || !diesel ? b : -b, kind, v, stop: false, hold: false, spot: P, run: null as unknown as Job['run'] };
    j.run = this.serve(j);
    this.gas = 0;
    this.job = j;
  }

  /** Pistolet, tuyau et écran de la pompe. */
  private carry(dt: number, j: Job): void {
    const { tool, live } = this;
    if (tool.to) {
      const to = tool.to();
      tool.k = Math.min(1, tool.k + dt / tool.T);
      const e = tool.k * tool.k * (3 - 2 * tool.k);
      tool.p.lerpVectors(tool.from.p, to.p, e);
      if (tool.k < 1) tool.p.y += 0.05 * Math.sin(Math.PI * e);
      tool.q.slerpQuaternions(tool.from.q, to.q, e);
    }
    if (!tool.on) return;
    const mesh = live.mesh[this.color];
    mesh.position.copy(tool.p);
    mesh.quaternion.copy(tool.q);
    const hose = live.hose[j.kind];
    const tail = TAIL.clone().applyQuaternion(tool.q).add(tool.p);
    const dir = TAIL_DIR.clone().applyQuaternion(tool.q);
    const o = this.outlet(j.post, j.a, j.b).clone();
    let want = 0;
    let p = o;
    for (const q of [...this.trail, tail]) (want += p.distanceTo(q)), (p = q);
    hose.update(dt, o, tail, dir, Math.max(2.3, want * 1.03 + 0.75), j.v.speed > 1.5 ? null : this.box, j.post.s.floor);
    if ((this.paint += dt) > 0.12) {
      this.paint = 0;
      this.display();
    }
  }

  private display(): void {
    const { page: g, map } = this.live;
    const n = this.now;
    if (!n) return;
    const fuel = n.kind === 'carburant';
    g.fillStyle = '#0a120e';
    g.fillRect(0, 0, 384, 216);
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillStyle = '#93a69b';
    g.font = `600 26px ${FONT}`;
    g.fillText(fuel ? (this.color === 'gazole' ? 'GAZOLE' : 'SANS PLOMB 98') : 'HYPERCHARGE', 20, 30);
    g.textAlign = 'right';
    g.fillText('0,00 €', 364, 30);
    g.fillStyle = '#e9fff2';
    g.font = `800 92px ${FONT}`;
    g.fillText(fuel ? fr(n.added) : `${Math.round(n.level * 100)}`, 296, 104);
    g.font = `700 40px ${FONT}`;
    g.textAlign = 'left';
    g.fillText(fuel ? 'L' : '%', 308, 116);
    g.fillStyle = '#24332b';
    g.fillRect(20, 170, 344, 20);
    g.fillStyle = fuel ? '#e8a13a' : '#35d884';
    g.fillRect(20, 170, 344 * Math.min(1, n.level), 20);
    map.needsUpdate = true;
  }
}

/** Part du temps d'une recharge complète qu'il reste à cette charge : plein régime jusqu'à 70 %, puis de moins en moins vite. */
function chargeLeft(soc: number): number {
  const slow = (s: number): number => (0.375 * Math.log((1.25 - ((s - 0.7) * 8) / 3) / 0.45)) / 0.943;
  return soc >= 1 ? 0 : soc > 0.7 ? slow(soc) : (0.7 - soc) / 1.25 / 0.943 + slow(0.7);
}
const split = ([x, z]: [number, number], y: number): [number, number, number] => [x, y, z];
