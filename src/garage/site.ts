import * as THREE from 'three';
import type { City } from '../city/city';
import { Kit, kitMaterial } from '../city/kit';
import type { Place } from '../city/layout';
import type { PhysicsWorld } from '../sim/world';

/**
 * Le garage vu de la rue : un petit bâtiment posé sur la pelouse libre au bord du boulevard des Palmiers, à une soixantaine de mètres du point de
 * départ. Rien de la ville n'est déplacé : une dalle, quatre murs, une porte sectionnelle, et un cercle lumineux devant.
 */
const X = 57;
const FLOOR = 1.66;
const FRONT = -276;
const BACK = -265.4;
const HALF = 4.6;
const TOP = 4.7; // hauteur des murs au-dessus du sol fini
const GATE = { w: 4.7, h: 3.08, panels: 5 };
/** Allée : du bord de la chaussée à la porte. */
const DRIVE = { z0: -286, half: 3.0, ramp: 1.35, low: 1.5 };

export const RING = { x: X, y: FLOOR, z: -281.3, r: 2.45 };
/** Cap d'une voiture qui entre (vers le sud) et de celle qui sort. */
export const IN = -Math.PI / 2;
export const OUT = Math.PI / 2;

/** Lieu affiché sur la carte : devant la porte, nez vers le garage. */
export const GARAGE_PLACE: Place = { id: 'garage', name: 'Garage', x: X, z: -283.4, y: FLOOR, yaw: IN };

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
  readonly door: SectionalDoor;
  private readonly glow: { m: THREE.MeshBasicMaterial; k: number }[] = [];
  private readonly ring = new THREE.Group();
  private t = 0;
  /** Le portail obéit à l'animation (entrée, sortie) plutôt qu'à la présence de la voiture. */
  driven = false;

  constructor(city: City, physics: PhysicsWorld) {
    const mat = kitMaterial(city.uniforms);
    const k = new Kit();
    const wall = 0x59626d;
    const dark = 0x1b1e22;
    const t = 0.24;
    const [z0, z1] = [FRONT, BACK];
    const depth = z1 - z0;
    const mid = (z0 + z1) / 2;
    const y = FLOOR;
    // dalle, soubassement et allée
    k.mt(0x8b8c8a, 0.82).box(2 * HALF, 0.3, depth, X, y - 0.15, mid);
    k.mt(0x5d5f60, 0.95).box(2 * HALF + 0.12, 1.3, depth + 0.12, X, y - 0.31 - 0.65, mid);
    const drive = z0 - DRIVE.z0;
    k.mt(0xa3a29c, 0.9).box(2 * DRIVE.half, 0.5, drive - 0.02, X, y - 0.25, DRIVE.z0 + drive / 2);
    for (let i = 1; i < 4; i++) k.mt(0x77766f, 1).box(2 * DRIVE.half, 0.004, 0.02, X, y + 0.001, DRIVE.z0 + (drive * i) / 4); // joints de la dalle
    // rampe : de la chaussée au trottoir
    const rise = y - DRIVE.low;
    const slope = Math.atan2(rise, DRIVE.ramp);
    const len = Math.hypot(rise, DRIVE.ramp);
    const ramp = (w: number, h: number, d: number, yy: number, color: number, rough: number, zz = 0): void => {
      k.move(X, (y + DRIVE.low) / 2, DRIVE.z0 - DRIVE.ramp / 2, -slope).mt(color, rough).box(w, h, d, 0, yy, zz).move();
    };
    ramp(2 * DRIVE.half, 0.2, len, -0.1, 0x8f8e88, 0.92);
    for (let i = 0; i < 12; i++) k.move(X + (i - 5.5) * 0.5, (y + DRIVE.low) / 2, DRIVE.z0 - DRIVE.ramp / 2, -slope).mt(i % 2 ? 0xe9b21d : 0x222529, 0.8).box(0.42, 0.012, 0.13, 0, 0.002, -len / 2 + 0.14).move();
    // murs : panneaux d'acier nervurés
    const side = (sx: number): void => {
      k.mt(wall, 0.55).box(t, TOP, depth, X + sx * (HALF - t / 2), y + TOP / 2, mid);
      for (let i = 0; i < 26; i++) k.mt(wall, 0.5).box(0.05, TOP - 0.1, 0.13, X + sx * (HALF + 0.02), y + TOP / 2, z0 + 0.2 + (i * (depth - 0.4)) / 25);
      // bandeau vitré en hauteur
      k.mt(dark, 0.5).box(0.12, 0.72, depth - 2.4, X + sx * (HALF + 0.03), y + 3.7, mid).mt(0xbfd4e2, 0.08, 0, 0.35).box(0.14, 0.56, depth - 2.6, X + sx * (HALF + 0.03), y + 3.7, mid);
    };
    side(-1);
    side(1);
    k.mt(wall, 0.55).box(2 * HALF, TOP, t, X, y + TOP / 2, z1 - t / 2);
    const leg = HALF - GATE.w / 2;
    for (const s of [-1, 1]) {
      k.mt(0x4a525c, 0.5).box(leg, TOP, t, X + s * (GATE.w / 2 + leg / 2), y + TOP / 2, z0 + t / 2);
      for (let i = 0; i < 9; i++) k.mt(0x525b66, 0.45).box(0.1, TOP - 1.6, 0.05, X + s * (GATE.w / 2 + 0.26 + i * 0.235), y + (TOP - 1.6) / 2, z0 - 0.02);
      // jambage jaune, bornes de protection et appliques
      k.mt(0xe9b21d, 0.55).box(0.1, GATE.h, 0.1, X + s * (GATE.w / 2 + 0.05), y + GATE.h / 2, z0 - 0.02);
      k.mt(0xe9b21d, 0.6).cyl(0.075, 0.075, 0.85, 14, X + s * (GATE.w / 2 + 0.42), y, z0 - 0.42).mt(0x22262b, 0.6).cyl(0.078, 0.078, 0.14, 14, X + s * (GATE.w / 2 + 0.42), y + 0.5, z0 - 0.42);
      k.mt(dark, 0.4).box(0.16, 0.34, 0.16, X + s * (GATE.w / 2 + 0.95), y + 2.5, z0 - 0.08).mt(0xffe2b0, 0.3, 0, 1).box(0.12, 0.05, 0.12, X + s * (GATE.w / 2 + 0.95), y + 2.31, z0 - 0.08);
    }
    k.mt(0x4a525c, 0.5).box(GATE.w, TOP - GATE.h, t, X, y + (TOP + GATE.h) / 2, z0 + t / 2);
    // toit, acrotère, climatiseur
    k.mt(0x4a4f55, 0.9).box(2 * HALF, 0.16, depth, X, y + TOP - 0.2, mid);
    for (const [w, d, dx, dz] of [[2 * HALF + 0.2, 0.3, 0, z0 - mid + 0.08], [2 * HALF + 0.2, 0.3, 0, z1 - mid - 0.08], [0.3, depth, -HALF + 0.08, 0], [0.3, depth, HALF - 0.08, 0]] as const) k.mt(0x23272c, 0.5).box(w, 0.26, d, X + dx, y + TOP + 0.05, mid + dz);
    k.mt(0xb9bdc0, 0.7).box(1.5, 0.9, 1.2, X + 2.4, y + TOP + 0.36, mid + 1.6).mt(0x30353a, 0.6).cyl(0.42, 0.42, 0.06, 20, X + 2.4, y + TOP + 0.81, mid + 1.6);
    // intérieur visible porte ouverte : murs clairs, établi, armoires rouges, pneus
    k.mt(0xcfd3d6, 0.8).box(2 * HALF - 2 * t, TOP - 0.4, 0.04, X, y + TOP / 2 - 0.2, z1 - t - 0.02);
    for (const s of [-1, 1]) k.mt(0xc3c8cc, 0.8).box(0.04, TOP - 0.4, depth - 2 * t, X + s * (HALF - t - 0.02), y + TOP / 2 - 0.2, mid);
    k.mt(0x2f343a, 0.35).box(2 * HALF - 2 * t, 0.012, depth - t, X, y + 0.006, mid + 0.1);
    for (const s of [-1, 1]) k.mt(0xe9b21d, 0.5).box(0.1, 0.014, depth - 1.4, X + s * 1.75, y + 0.008, mid + 0.1);
    for (let i = 0; i < 3; i++) k.mt(0xb3202a, 0.35).box(1.1, 1.7, 0.5, X - 2.6 + i * 1.16, y + 0.85, z1 - 0.52).mt(0x15171a, 0.4).box(0.9, 0.03, 0.52, X - 2.6 + i * 1.16, y + 1.2, z1 - 0.53);
    for (let i = 0; i < 4; i++) k.move(X + 3.4, y + 0.12 + i * 0.235, z1 - 0.8).mt(0x131416, 0.95).add(new THREE.TorusGeometry(0.25, 0.115, 10, 22).rotateX(Math.PI / 2)).move();
    k.mt(0x6b4a2f, 0.7).box(0.62, 0.06, 2.6, X - 3.9, y + 0.92, mid + 0.8).mt(0x2a2e33, 0.5).box(0.56, 0.86, 2.4, X - 3.9, y + 0.44, mid + 0.8);
    const body = new THREE.Mesh(k.build(), mat);
    body.receiveShadow = true;
    body.matrixAutoUpdate = false;
    this.group.add(body);

    // néons du plafond, enseigne, cercle
    const lamp = (hex: number, power: number): THREE.MeshBasicMaterial => {
      const m = new THREE.MeshBasicMaterial({ color: hex });
      this.glow.push({ m, k: power });
      m.color.multiplyScalar(power);
      return m;
    };
    const tubes = new Kit();
    for (const s of [-1, 1]) for (const q of [0.28, 0.72]) tubes.box(0.12, 0.05, 2.4, X + s * 1.6, y + TOP - 0.36, z0 + depth * q);
    this.group.add(new THREE.Mesh(tubes.build(), lamp(0xfff4e0, 5)));
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.1).rotateY(Math.PI), new THREE.MeshBasicMaterial({ map: signTexture('GARAGE', 'DRIFTLAB'), toneMapped: false }));
    sign.position.set(X, y + 3.93, z0 - 0.09);
    this.glow.push({ m: sign.material, k: 1 });
    this.group.add(sign);

    this.door = new SectionalDoor(GATE.w, GATE.h, GATE.panels, mat);
    this.door.group.position.set(X, y, z0 + t + 0.05);
    this.group.add(this.door.group);

    // repère au sol : anneau et voile de lumière qui respire
    const amber = new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    const flat = new THREE.Mesh(new THREE.RingGeometry(RING.r - 0.13, RING.r, 72).rotateX(-Math.PI / 2), amber);
    const thin = new THREE.Mesh(new THREE.RingGeometry(RING.r - 0.34, RING.r - 0.28, 72, 1, 0, 5.4).rotateX(-Math.PI / 2), amber);
    const fade = document.createElement('canvas');
    fade.width = 4;
    fade.height = 64;
    const g = fade.getContext('2d')!;
    const lg = g.createLinearGradient(0, 0, 0, 64);
    lg.addColorStop(0, '#000');
    lg.addColorStop(0.5, '#2a2a2a');
    lg.addColorStop(1, '#fff');
    g.fillStyle = lg;
    g.fillRect(0, 0, 4, 64);
    const veil = new THREE.Mesh(
      new THREE.CylinderGeometry(RING.r - 0.05, RING.r - 0.05, 0.75, 56, 1, true).translate(0, 0.375, 0),
      new THREE.MeshBasicMaterial({ color: 0xffb020, alphaMap: new THREE.CanvasTexture(fade), transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    this.ring.add(flat, thin, veil);
    this.ring.position.set(RING.x, y + 0.012, RING.z);
    this.group.add(this.ring);
    this.pulse = [amber, veil.material];
    this.spin = thin;
    city.group.add(this.group);

    // ombre portée du bâtiment dans les cartes de la ville
    const shell = new Kit();
    shell.box(t, TOP, depth, X - HALF + t / 2, y + TOP / 2, mid).box(t, TOP, depth, X + HALF - t / 2, y + TOP / 2, mid).box(2 * HALF, TOP, t, X, y + TOP / 2, z1 - t / 2).box(2 * HALF, 0.2, depth, X, y + TOP - 0.1, mid).box(GATE.w, TOP - GATE.h, t, X, y + (TOP + GATE.h) / 2, z0 + t / 2);
    for (const s of [-1, 1]) shell.box(leg, TOP, t, X + s * (GATE.w / 2 + leg / 2), y + TOP / 2, z0 + t / 2);
    const cast = shell.build();
    city.shadow.addStatic(cast);
    city.shadow.addNear(cast);

    // le même bâtiment pour la physique
    physics.addSlab(new THREE.Vector3(X, y - 0.5, mid), new THREE.Vector3(HALF, 0.5, depth / 2), 'beton');
    physics.addSlab(new THREE.Vector3(X, y - 0.5, DRIVE.z0 + drive / 2), new THREE.Vector3(DRIVE.half, 0.5, drive / 2), 'beton');
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -slope);
    const c = new THREE.Vector3(0, -0.2, 0).applyQuaternion(q).add(new THREE.Vector3(X, (y + DRIVE.low) / 2, DRIVE.z0 - DRIVE.ramp / 2));
    physics.addSlab(c, new THREE.Vector3(DRIVE.half, 0.2, len / 2 + 0.02), 'beton', { x: q.x, y: q.y, z: q.z, w: q.w });
    for (const s of [-1, 1]) {
      physics.addStaticBox([X + s * (HALF - t / 2), y + TOP / 2, mid], [t / 2, TOP / 2, depth / 2]);
      physics.addStaticBox([X + s * (GATE.w / 2 + leg / 2), y + TOP / 2, z0 + t / 2], [leg / 2, TOP / 2, t / 2]);
      physics.addStaticPole(X + s * (GATE.w / 2 + 0.42), z0 - 0.42, 0.075, 0.85, undefined, y);
    }
    physics.addStaticBox([X, y + TOP / 2, z1 - t / 2], [HALF, TOP / 2, t / 2]);
    physics.addStaticBox([X, y + (TOP + GATE.h) / 2, z0 + t / 2], [GATE.w / 2, (TOP - GATE.h) / 2, t / 2]);
  }
  private readonly pulse: THREE.MeshBasicMaterial[];
  private readonly spin: THREE.Object3D;

  /** La voiture est-elle devant la porte, assez lentement pour entrer ? */
  offers(p: THREE.Vector3, speed: number): boolean {
    return Math.hypot(p.x - RING.x, p.z - RING.z) < 6.2 && Math.abs(p.y - FLOOR) < 2 && Math.abs(speed) < 9;
  }
  /** A-t-elle franchi la porte d'elle-même ? */
  holds(p: THREE.Vector3): boolean {
    return Math.abs(p.x - X) < HALF && p.z > FRONT + 2.2 && p.z < BACK && Math.abs(p.y - FLOOR) < 2;
  }

  /** @param dim vue technique : tout s'assombrit autour de la voiture. */
  update(dt: number, p: THREE.Vector3, dim: number): void {
    this.t += dt;
    const far = Math.hypot(p.x - RING.x, p.z - RING.z);
    this.group.visible = far < 900;
    if (!this.group.visible) return;
    if (!this.driven) this.door.target = far < 9 || (Math.abs(p.x - X) < HALF && p.z > FRONT - 6 && p.z < BACK) ? 1 : 0;
    this.door.update(dt);
    const b = 0.72 + 0.28 * Math.sin(this.t * 2.6);
    this.pulse[0].opacity = 0.85 * b * (1 - 0.8 * dim);
    this.pulse[1].opacity = 0.38 * b * (1 - 0.9 * dim);
    this.spin.rotation.y = this.t * 0.7;
    this.ring.visible = !this.driven;
    for (const { m, k } of this.glow) {
      const s = k * (1 - 0.75 * dim);
      if (m.map) m.color.setScalar(s);
      else m.color.setHex(0xfff4e0).multiplyScalar(s);
    }
  }
}
