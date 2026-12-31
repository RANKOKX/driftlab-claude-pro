import * as THREE from 'three';
import type { City } from '../city/city';
import { Kit, kitMaterial } from '../city/kit';
import { CURB, GARAGE_FRAME, type Place } from '../city/layout';
import { lift } from '../city/relief';
import { through, throughYaw } from '../city/warp';
import type { PhysicsWorld } from '../sim/world';

/**
 * Le garage vu de la rue : un vrai bâtiment de 76 × 44 m au milieu de son pâté, au bord du boulevard des Palmiers, à une cinquantaine de mètres du
 * point de départ. Quatre entrées : deux sur le boulevard, de part et d'autre de la vitrine, une à l'ouest et une à l'est. Il est construit
 * d'équerre dans son propre repère (x vers l'est, z vers le sud), tourné comme la ville l'est à cet endroit.
 */
const F = GARAGE_FRAME;
const FLOOR = lift(F.x, F.z) + CURB + 0.02;
const HX = 38;
const [Z0, Z1] = [-38, 6];
const TOP = 9.4; // hauteur des murs au-dessus du sol fini
const GATE = { w: 6.6, h: 4.3, panels: 6 };
const T = 0.35;

/** Une entrée : milieu de la porte, et cap (dans le repère du bâtiment) d'une voiture qui entre. */
export interface Gate {
  name: string;
  x: number;
  z: number;
  yaw: number;
}
export const GATES: Gate[] = [
  { name: 'boulevard, à gauche', x: -22, z: Z1, yaw: Math.PI / 2 },
  { name: 'boulevard, à droite', x: 22, z: Z1, yaw: Math.PI / 2 },
  { name: 'ouest', x: -HX, z: -15, yaw: 0 },
  { name: 'est', x: HX, z: -15, yaw: Math.PI },
];
/** Point du monde à `d` mètres de la porte (positif vers l'intérieur) et à `o` mètres vers la droite de qui entre. */
export function gateAt(g: Gate, d: number, o = 0): { x: number; z: number } {
  const [c, s] = [Math.cos(g.yaw), -Math.sin(g.yaw)];
  const [x, z] = through(F, F.x + g.x + c * d - s * o, F.z + g.z + s * d + c * o);
  return { x, z };
}
/** Distance d'un point du monde au seuil, vers l'intérieur. */
export function gateDepth(g: Gate, p: { x: number; z: number }): number {
  const a = gateAt(g, 0);
  const y = gateYaw(g);
  return (p.x - a.x) * Math.cos(y) - (p.z - a.z) * Math.sin(y);
}
/** Cap, dans le monde, d'une voiture qui entre. */
export const gateYaw = (g: Gate): number => throughYaw(F, g.yaw);
export const RING = { y: FLOOR, r: 2.75, out: -6.2 };

/** Lieu affiché sur la carte : devant l'entrée de droite, nez vers le garage. */
export const GARAGE_PLACE: Place = { id: 'garage', name: 'Garage', ...gateAt(GATES[1], -15), y: FLOOR, yaw: gateYaw(GATES[1]) };

const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Porte sectionnelle : ses panneaux montent le long du mur puis se couchent sous le plafond, comme dans un vrai garage. */
export class SectionalDoor {
  readonly group = new THREE.Group();
  /** 0 fermée, 1 ouverte. */
  open = 0;
  target = 0;
  private readonly leaves: THREE.Object3D[] = [];
  private readonly step: number;

  /** Repère : pied de la porte à l'origine, largeur selon x, l'intérieur du bâtiment vers +z. */
  constructor(private readonly w: number, private readonly h: number, n: number, mat: THREE.Material, color = 0x23272d, glass = 0x9fb4c4) {
    this.step = h / n;
    for (let i = 0; i < n; i++) {
      const k = new Kit();
      const s = this.step;
      k.mt(color, 0.42).box(w, s - 0.012, 0.045);
      // nervures horizontales et baguettes
      for (const y of [-0.3, 0, 0.3]) k.mt(color, 0.38).box(w, s * 0.09, 0.062, 0, y * s);
      k.mt(0x4a5059, 0.3).box(w, 0.02, 0.05, 0, -s / 2 + 0.01);
      if (i === n - 2) for (let q = 0; q < 5; q++) k.mt(0x0d1013, 0.5).box(w / 5 - 0.24, s * 0.56, 0.066, (q - 2) * (w / 5)).mt(glass, 0.12, 0, 0.5).box(w / 5 - 0.32, s * 0.44, 0.07, (q - 2) * (w / 5));
      if (i === 0) k.mt(0xe9b21d, 0.6).box(w, 0.05, 0.055, 0, -s / 2 + 0.03);
      const m = new THREE.Mesh(k.build(), mat);
      m.castShadow = m.receiveShadow = true;
      const leaf = new THREE.Group();
      leaf.add(m);
      this.group.add(leaf);
      this.leaves.push(leaf);
    }
    this.pose();
  }

  private pose(): void {
    const r = 0.36;
    const arc = (Math.PI / 2) * r;
    const lift = smooth(this.open) * (this.h + 0.1);
    this.leaves.forEach((l, i) => {
      const s = (i + 0.5) * this.step + lift - this.h;
      if (s <= 0) l.position.set(0, this.h + s, 0), l.rotation.set(0, 0, 0);
      else if (s < arc) {
        const t = s / r;
        l.position.set(0, this.h + r * Math.sin(t), r * (1 - Math.cos(t)));
        l.rotation.set(t, 0, 0);
      } else l.position.set(0, this.h + r, r + s - arc), l.rotation.set(Math.PI / 2, 0, 0);
    });
  }

  /** @returns vrai pendant le mouvement. */
  update(dt: number, seconds = 1.7): boolean {
    if (this.open === this.target) return false;
    const d = dt / seconds;
    this.open = this.target > this.open ? Math.min(this.target, this.open + d) : Math.max(this.target, this.open - d);
    this.pose();
    return true;
  }
}

/** Enseigne lumineuse dessinée une fois. */
export function signTexture(title: string, sub: string, w = 1024, h = 176): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0b0d10';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#ffb020';
  g.fillRect(0, h - 12, w, 12);
  g.textBaseline = 'middle';
  g.fillStyle = '#ffffff';
  g.font = `800 ${h * 0.62}px system-ui, "Segoe UI", sans-serif`;
  const a = g.measureText(title).width;
  g.font = `600 ${h * 0.26}px system-ui, "Segoe UI", sans-serif`;
  const b = sub ? g.measureText(sub).width + 40 : 0;
  const x = (w - a - b) / 2;
  g.font = `800 ${h * 0.62}px system-ui, "Segoe UI", sans-serif`;
  g.fillText(title, x, h * 0.47);
  g.fillStyle = '#ffb020';
  g.font = `600 ${h * 0.26}px system-ui, "Segoe UI", sans-serif`;
  if (sub) g.fillText(sub, x + a + 40, h * 0.58);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export class GarageSite {
  readonly group = new THREE.Group();
  readonly doors: SectionalDoor[] = [];
  /** Entrée utilisée : celle devant laquelle se trouve la voiture, ou celle de l'animation en cours. */
  gate = 1;
  private readonly glow: { m: THREE.MeshBasicMaterial; k: number }[] = [];
  private readonly rings: THREE.Group[] = [];
  private t = 0;
  /** Les portails obéissent à l'animation (entrée, sortie) plutôt qu'à la présence de la voiture. */
  driven = false;

  constructor(city: City, physics: PhysicsWorld) {
    const { group } = this;
    group.position.set(F.X, FLOOR, F.Z);
    group.rotation.y = throughYaw(F, 0);
    group.updateMatrixWorld(true);
    const mat = kitMaterial(city.uniforms);
    const k = new Kit();
    const steel = 0x3b434c;
    const pale = 0xb9bec3;
    const amber = 0xe9a21d;
    const zm = (Z0 + Z1) / 2;
    const depth = Z1 - Z0;

    // ------------------------------------------------------------ dalle et soubassement
    k.mt(0x74777a, 0.42).box(2 * HX, 0.3, depth, 0, -0.15, zm);
    k.mt(0x55585b, 0.95).box(2 * HX + 0.16, 1.2, depth + 0.16, 0, -0.62, zm);

    // ------------------------------------------------------------ murs : une peau d'acier nervurée, un bandeau vitré, des ouvertures aux quatre entrées
    interface Hole {
      at: number;
      w: number;
      h: number;
    }
    const solid: { c: [number, number, number]; h: [number, number, number] }[] = [];
    /** Façade le long de l'axe `u` ; `out` : sens de la normale ; `put` place une boîte (le long, hauteur, épaisseur). */
    const wall = (len: number, holes: Hole[], put: (a: number, y: number, o: number, w: number, h: number, d: number) => void, physical: (a: number, y: number, w: number, h: number) => void): void => {
      const cuts = [...holes].sort((p, q) => p.at - q.at);
      let u = -len / 2;
      const panel = (a: number, b: number, y0: number, y1: number): void => {
        if (b - a < 0.05) return;
        k.mt(steel, 0.5);
        put((a + b) / 2, (y0 + y1) / 2, -T / 2, b - a, y1 - y0, T);
        physical((a + b) / 2, (y0 + y1) / 2, b - a, y1 - y0);
        const n = Math.max(1, Math.round((b - a) / 0.62));
        k.mt(0x434c56, 0.46);
        for (let i = 0; i < n; i++) put(a + ((i + 0.5) * (b - a)) / n, (y0 + y1) / 2, 0.03, 0.16, y1 - y0 - 0.05, 0.07);
      };
      for (const c of cuts) {
        panel(u, c.at - c.w / 2, 0, TOP);
        panel(c.at - c.w / 2, c.at + c.w / 2, c.h, TOP);
        // encadrement ambré, bornes de protection, appliques
        for (const s of [-1, 1]) {
          k.mt(amber, 0.5);
          put(c.at + s * (c.w / 2 + 0.09), c.h / 2, 0.06, 0.18, c.h, 0.2);
          k.mt(0x15181b, 0.4);
          put(c.at + s * (c.w / 2 + 0.8), 3.4, 0.16, 0.22, 0.5, 0.22);
          k.mt(0xffe2b0, 0.3, 0, 1.4);
          put(c.at + s * (c.w / 2 + 0.8), 3.12, 0.16, 0.17, 0.06, 0.17);
        }
        k.mt(amber, 0.5);
        put(c.at, c.h + 0.09, 0.06, c.w + 0.36, 0.18, 0.2);
        u = c.at + c.w / 2;
      }
      panel(u, len / 2, 0, TOP);
      // bandeau lumineux ambré et acrotère
      k.mt(amber, 0.4, 0, 0.55);
      put(0, TOP - 0.62, 0.075, len, 0.14, 0.05);
      k.mt(0x1f2327, 0.5);
      put(0, TOP + 0.18, 0, len + 0.3, 0.5, 0.36);
    };
    const gates = (yaw: (g: Gate) => boolean, u: (g: Gate) => number): Hole[] => GATES.filter(yaw).map((g) => ({ at: u(g), w: GATE.w, h: GATE.h }));
    const show = { w: 25, h: 6.4 };
    wall(2 * HX, [...gates((g) => g.z === Z1, (g) => g.x), { at: 0, w: show.w, h: show.h }], (a, y, o, w, h, d) => k.box(w, h, d, a, y, Z1 + o), (a, y, w, h) => solid.push({ c: [a, y, Z1 - T / 2], h: [w / 2, h / 2, T / 2] }));
    wall(2 * HX, [], (a, y, o, w, h, d) => k.box(w, h, d, a, y, Z0 - o), (a, y, w, h) => solid.push({ c: [a, y, Z0 + T / 2], h: [w / 2, h / 2, T / 2] }));
    for (const s of [-1, 1]) wall(depth, gates((g) => g.x === s * HX, (g) => g.z - zm), (a, y, o, w, h, d) => k.box(d, h, w, s * (HX + o), y, zm + a), (a, y, w, h) => solid.push({ c: [s * (HX - T / 2), y, zm + a], h: [T / 2, h / 2, w / 2] }));

    // ------------------------------------------------------------ vitrine : montants, soubassement, portes vitrées
    k.mt(0x23282d, 0.35);
    for (let i = 0; i <= 8; i++) k.box(0.12, show.h, 0.2, -show.w / 2 + (i * show.w) / 8, show.h / 2, Z1 - 0.1);
    for (const y of [0.18, 3.1, show.h - 0.08]) k.box(show.w, y < 1 ? 0.36 : 0.12, 0.2, 0, y, Z1 - 0.1);
    k.mt(0xe7e4db, 0.35).box(show.w + 4, 0.16, 11, 0, 0.09, Z1 - 5.9); // podium d'exposition
    k.mt(amber, 0.4, 0, 1.1).box(show.w + 4, 0.05, 0.05, 0, 0.13, Z1 - 11.42);
    k.mt(0xd5d9dc, 0.7).box(show.w + 4, 5.2, 0.2, 0, 2.6, Z1 - 12.5); // cloison derrière les voitures exposées
    solid.push({ c: [0, 1, Z1 - 0.1], h: [show.w / 2, 1, 0.12] }, { c: [0, 2.6, Z1 - 12.5], h: [show.w / 2 + 2, 2.6, 0.1] });

    // ------------------------------------------------------------ toit : poutres, sheds vitrés, climatisation
    k.mt(0x34393f, 0.85).box(2 * HX - 0.4, 0.3, depth - 0.4, 0, TOP - 0.15, zm);
    for (let i = 0; i < 4; i++) {
      const z = Z0 + 6 + i * 10.6;
      k.move(0, TOP + 1.05, z, -0.52).mt(0x444b53, 0.6).box(2 * HX - 6, 0.16, 5.2).move();
      k.mt(0xc9dbe6, 0.1, 0, 0.5).box(2 * HX - 6.2, 2.1, 0.12, 0, TOP + 1.1, z + 2.2);
      for (let q = 0; q < 19; q++) k.mt(0x23282d, 0.5).box(0.1, 2.2, 0.2, -34 + q * 3.78, TOP + 1.1, z + 2.24);
      for (const s of [-1, 1]) k.mt(0x3b434c, 0.6).box(0.14, 1.5, 3.6, s * (HX - 3), TOP + 0.75, z + 0.6);
    }
    for (const [x, z] of [[-30, -1], [30, -1], [12, -1]]) k.mt(0xb9bdc0, 0.7).box(3.2, 1.6, 2.2, x, TOP + 0.95, z).mt(0x30353a, 0.6).cyl(0.75, 0.75, 0.08, 22, x, TOP + 1.76, z);

    // ------------------------------------------------------------ intérieur vu par les portes et la vitrine : sol, poteaux, ponts, rayonnages
    k.mt(0x2f343a, 0.22).box(2 * HX - 2 * T, 0.012, depth - 2 * T, 0, 0.006, zm);
    for (const x of [-22, 22]) for (const e of [-1, 1]) k.mt(amber, 0.5).box(0.12, 0.014, 20, x + e * 2.6, 0.008, Z1 - 12);
    for (const x of [-34, -12.6, 12.6, 34]) for (const z of [Z0 + 6, Z0 + 17]) (k.mt(0xd6d9dc, 0.6).box(0.4, TOP - 0.3, 0.4, x, (TOP - 0.3) / 2, z).mt(amber, 0.5).box(0.44, 1.1, 0.44, x, 0.56, z), solid.push({ c: [x, 2, z], h: [0.22, 2, 0.22] }));
    k.mt(0xcfd3d6, 0.8).box(2 * HX - 2 * T, TOP - 0.4, 0.06, 0, TOP / 2 - 0.2, Z0 + T + 0.03);
    for (let i = 0; i < 12; i++) {
      const x = -33 + i * 6;
      k.mt(i % 3 === 1 ? 0xb3202a : 0x24507f, 0.4);
      for (const y of [0.1, 1.2, 2.3, 3.4]) k.box(4.6, 0.09, 0.9, x, y, Z0 + 1.1);
      for (const e of [-1, 1]) k.box(0.09, 3.5, 0.9, x + e * 2.3, 1.75, Z0 + 1.1);
      for (let q = 0; q < 5; q++) k.mt([0x8b6a44, 0x2c2f33, 0xc9b28a][(i + q) % 3], 0.85).box(0.7, 0.55 + 0.14 * ((i * q) % 3), 0.7, x - 1.8 + q * 0.9, 1.55 + 1.1 * (q % 2), Z0 + 1.1);
    }
    for (const x of [-30, -24, 24, 30]) for (const e of [-1, 1]) k.mt(0xb3202a, 0.4).box(0.32, 3.4, 0.3, x + e * 1.35, 1.7, Z0 + 11);
    const body = new THREE.Mesh(k.build(), mat);
    body.receiveShadow = true;
    group.add(body);

    // vitres de la vitrine
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(show.w, show.h).translate(0, show.h / 2, Z1 - 0.06), new THREE.MeshStandardMaterial({ color: 0x9fc0cf, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.24, depthWrite: false }));
    glass.renderOrder = 2;
    group.add(glass);

    // ------------------------------------------------------------ lumières : néons, enseignes, totem
    const lamp = (hex: number, power: number): THREE.MeshBasicMaterial => {
      const m = new THREE.MeshBasicMaterial({ color: hex });
      this.glow.push({ m, k: power });
      m.color.multiplyScalar(power);
      return m;
    };
    const tubes = new Kit();
    for (let i = 0; i < 9; i++) for (let j = 0; j < 4; j++) tubes.box(0.16, 0.06, 5, -32 + i * 8, TOP - 0.42, Z0 + 6 + j * 10.5);
    group.add(new THREE.Mesh(tubes.build(), lamp(0xfff4e0, 5)));
    const sign = (title: string, sub: string, w: number, h: number, place: (g: THREE.PlaneGeometry) => THREE.BufferGeometry): void => {
      const m = new THREE.MeshBasicMaterial({ map: signTexture(title, sub, 1024, Math.round((1024 * h) / w)), toneMapped: false });
      this.glow.push({ m, k: 1.15 });
      group.add(new THREE.Mesh(place(new THREE.PlaneGeometry(w, h)), m));
    };
    sign('GARAGE', 'DRIFTLAB', 15, 2.1, (g) => g.translate(0, 7.62, Z1 + 0.14));
    for (const g of GATES.slice(0, 2)) sign(g.x < 0 ? 'ENTRÉE 1' : 'ENTRÉE 2', '', 5.4, 0.95, (q) => q.translate(g.x, 5.35, Z1 + 0.14));
    sign('ENTRÉE 3', '', 5.4, 0.95, (g) => g.rotateY(-Math.PI / 2).translate(-HX - 0.14, 5.35, GATES[2].z));
    sign('ENTRÉE 4', '', 5.4, 0.95, (g) => g.rotateY(Math.PI / 2).translate(HX + 0.14, 5.35, GATES[3].z));
    // totem au bord du boulevard
    const totem = new Kit();
    totem.mt(0x23282d, 0.45).box(3.4, 11, 0.7, 0, 5.5, 34.5).mt(amber, 0.4, 0, 1).box(3.5, 0.16, 0.76, 0, 10.9, 34.5).box(3.5, 0.16, 0.76, 0, 7.2, 34.5);
    group.add(new THREE.Mesh(totem.build(), mat));
    for (const e of [-1, 1]) sign('GARAGE', '', 3.2, 0.9, (g) => g.rotateY(e < 0 ? Math.PI : 0).translate(0, 9.9, 34.5 + e * 0.37));
    for (const e of [-1, 1]) sign('4 ENTRÉES', '', 3.2, 0.7, (g) => g.rotateY(e < 0 ? Math.PI : 0).translate(0, 8.6, 34.5 + e * 0.37));
    solid.push({ c: [0, 5.5, 34.5], h: [1.7, 5.5, 0.35] });

    // ------------------------------------------------------------ portails et repères au sol
    const lit = new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    const fade = document.createElement('canvas');
    fade.width = 4;
    fade.height = 64;
    const g2 = fade.getContext('2d')!;
    const lg = g2.createLinearGradient(0, 0, 0, 64);
    lg.addColorStop(0, '#000');
    lg.addColorStop(0.5, '#2a2a2a');
    lg.addColorStop(1, '#fff');
    g2.fillStyle = lg;
    g2.fillRect(0, 0, 4, 64);
    const veilMat = new THREE.MeshBasicMaterial({ color: 0xffb020, alphaMap: new THREE.CanvasTexture(fade), transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false });
    for (const g of GATES) {
      const door = new SectionalDoor(GATE.w, GATE.h, GATE.panels, mat);
      const [ix, iz] = [Math.cos(g.yaw), -Math.sin(g.yaw)];
      door.group.position.set(g.x + ix * (T + 0.05), 0, g.z + iz * (T + 0.05));
      door.group.rotation.y = g.yaw + Math.PI / 2; // l'intérieur du bâtiment est vers le +z de la porte
      group.add(door.group);
      this.doors.push(door);
      const ring = new THREE.Group();
      ring.add(
        new THREE.Mesh(new THREE.RingGeometry(RING.r - 0.14, RING.r, 72).rotateX(-Math.PI / 2), lit),
        new THREE.Mesh(new THREE.RingGeometry(RING.r - 0.38, RING.r - 0.3, 72, 1, 0, 5.4).rotateX(-Math.PI / 2), lit),
        new THREE.Mesh(new THREE.CylinderGeometry(RING.r - 0.05, RING.r - 0.05, 0.8, 56, 1, true).translate(0, 0.4, 0), veilMat),
      );
      ring.position.set(g.x + ix * RING.out, 0.012, g.z + iz * RING.out);
      group.add(ring);
      this.rings.push(ring);
    }
    this.pulse = [lit, veilMat];
    city.group.add(group);

    // ------------------------------------------------------------ ombre portée dans les cartes de la ville
    const shell = new Kit();
    for (const { c, h } of solid) shell.box(2 * h[0], 2 * h[1], 2 * h[2], c[0], c[1], c[2]);
    shell.box(2 * HX, 0.3, depth, 0, TOP - 0.15, zm);
    for (let i = 0; i < 4; i++) shell.move(0, TOP + 1.05, Z0 + 6 + i * 10.6, -0.52).box(2 * HX - 6, 0.16, 5.2).move();
    const cast = shell.build().applyMatrix4(group.matrixWorld);
    city.shadow.addStatic(cast);
    city.shadow.addNear(cast);

    // ------------------------------------------------------------ le même bâtiment pour la physique
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), group.rotation.y);
    const q = { x: turn.x, y: turn.y, z: turn.z, w: turn.w };
    const at = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).applyMatrix4(group.matrixWorld);
    physics.addSlab(at(0, -0.5, zm), new THREE.Vector3(HX, 0.5, depth / 2), 'beton', q);
    for (const { c, h } of solid) {
      const p = at(...c);
      physics.addStaticBox([p.x, p.y, p.z], h, q);
    }
  }
  private readonly pulse: THREE.MeshBasicMaterial[];

  /** Entrée la plus proche d'un point. */
  nearest(p: THREE.Vector3): number {
    let best = 0;
    let d = 1e9;
    GATES.forEach((g, i) => {
      const c = gateAt(g, RING.out);
      const q = Math.hypot(p.x - c.x, p.z - c.z);
      if (q < d) (d = q), (best = i);
    });
    return best;
  }
  private away(i: number, p: THREE.Vector3): number {
    const c = gateAt(GATES[i], RING.out);
    return Math.hypot(p.x - c.x, p.z - c.z);
  }
  /** La voiture est-elle devant une porte, assez lentement pour entrer ? */
  offers(p: THREE.Vector3, speed: number): boolean {
    if (Math.abs(p.y - FLOOR) > 2 || Math.abs(speed) > 9) return false;
    const i = this.nearest(p);
    if (this.away(i, p) > 7) return false;
    if (!this.driven) this.gate = i;
    return true;
  }
  /** A-t-elle franchi une porte d'elle-même ? */
  holds(p: THREE.Vector3): boolean {
    if (Math.abs(p.y - FLOOR) > 2) return false;
    const [dx, dz] = [p.x - F.X, p.z - F.Z];
    const [x, z] = [dx * F.c + dz * F.s, -dx * F.s + dz * F.c];
    if (Math.abs(x) > HX - 2.4 || z > Z1 - 2.4 || z < Z0) return false;
    if (!this.driven) this.gate = this.nearest(p);
    return true;
  }

  /** @param dim vue technique : tout s'assombrit autour de la voiture. */
  update(dt: number, p: THREE.Vector3, dim: number): void {
    this.t += dt;
    const far = Math.hypot(p.x - F.X, p.z - F.Z);
    this.group.visible = far < 1500;
    if (!this.group.visible) return;
    const b = 0.72 + 0.28 * Math.sin(this.t * 2.6);
    this.doors.forEach((door, i) => {
      if (!this.driven) {
        const d = gateDepth(GATES[i], p);
        door.target = this.away(i, p) < 13 || (Math.abs(d) < 12 && Math.hypot(...Object.values(gateAt(GATES[i], d)).map((v, q) => v - (q ? p.z : p.x))) < 4) ? 1 : 0;
      }
      door.update(dt, 1.9);
      this.rings[i].visible = !this.driven && far < 260;
      this.rings[i].children[1].rotation.y = this.t * 0.7;
    });
    this.pulse[0].opacity = 0.85 * b * (1 - 0.8 * dim);
    this.pulse[1].opacity = 0.38 * b * (1 - 0.9 * dim);
    for (const { m, k } of this.glow) {
      const s = k * (1 - 0.75 * dim);
      if (m.map) m.color.setScalar(s);
      else m.color.setHex(0xfff4e0).multiplyScalar(s);
    }
  }
}
