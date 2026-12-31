import * as THREE from 'three';
import type { Port, PortKind, Ports } from '../sim/ports';
import type { Deformer } from './deform';
import { cyl, merge } from './geo';
import { keepRest } from './motifs';

const SEG = 44;
const RINGS = 6;
const R = 0.083;
/** Ouverture complète d'une trappe (rad) et temps qu'elle met (s). */
const SWING = 1.95;
const TIME = 0.45;

interface Flap {
  port: Port;
  lid: THREE.Group;
  /** Ce qu'on voit derrière : bouchon et goulot, ou prise. */
  inside: THREE.Group;
  pivot: THREE.Vector3;
  open: number;
  target: number;
  /** Centre relevé sur la tôle, et sa normale (repère châssis). */
  at: THREE.Vector3;
  n: THREE.Vector3;
  ring: THREE.MeshStandardMaterial | null;
  cap: THREE.Object3D | null;
}

/**
 * Trappes de la carrosserie : une ronde pour le carburant, une carrée aux coins ronds pour la prise. Leur dessin est relevé sur la tôle, donc il
 * épouse le galbe de chaque voiture et se froisse avec elle ; elles pivotent sur leur bord avant.
 */
export class Flaps {
  readonly group = new THREE.Group();
  /** Pièces à traiter comme la carrosserie (coupe, vue technique). */
  readonly skins: THREE.Mesh[] = [];
  private readonly list: Flap[] = [];

  constructor(ports: Ports, deform: Deformer, meshes: readonly THREE.Mesh[], paint: THREE.Material) {
    const dark = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 1, side: THREE.DoubleSide, name: 'joint' });
    const back = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.7, side: THREE.DoubleSide, name: 'envers' });
    const pot = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.85, side: THREE.DoubleSide, name: 'plastique' });
    for (const port of [ports.carburant, ports.charge]) if (port) this.list.push(this.make(port, deform, meshes, paint, { dark, back, pot }));
  }

  private make(port: Port, deform: Deformer, meshes: readonly THREE.Mesh[], paint: THREE.Material, mat: { dark: THREE.Material; back: THREE.Material; pot: THREE.Material }): Flap {
    const [x, y] = port.at;
    const sd = port.side;
    const probe = deform.flank(x, y, sd, R * 1.4);
    const mid = probe.at(x, y) ?? { z: port.at[2], n: [0, 0, sd] as [number, number, number] };
    const found = meshes.find((m) => m.geometry === probe.geo)?.material;
    const coat = found && !Array.isArray(found) ? found : paint;
    const pow = port.kind === 'carburant' ? 2 : 4.5; // cercle, ou carré aux coins ronds
    const k = port.kind === 'carburant' ? 1 : 0.94;
    const edge = (a: number): number => (R * k) / (Math.abs(Math.cos(a)) ** pow + Math.abs(Math.sin(a)) ** pow) ** (1 / pow);
    /** Anneau de tôle entre deux rayons (fractions du contour), à `off` mètres au-dessus de la surface. */
    const patch = (r0: number, r1: number, rings: number, off: number, flip = false): THREE.BufferGeometry => {
      const pos: number[] = [];
      const nor: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      let last = mid;
      for (let j = 0; j <= rings; j++)
        for (let i = 0; i <= SEG; i++) {
          const a = (i / SEG) * Math.PI * 2;
          const r = edge(a) * (r0 + ((r1 - r0) * j) / rings);
          const [px, py] = [x + Math.cos(a) * r, y + Math.sin(a) * r];
          const q = (last = probe.at(px, py) ?? last);
          pos.push(px + q.n[0] * off, py + q.n[1] * off, q.z + q.n[2] * off);
          nor.push(...(flip ? q.n.map((v) => -v) : q.n));
          uv.push(px, py);
          if (i < SEG && j < rings) {
            const b = j * (SEG + 1) + i;
            const t = [b, b + SEG + 1, b + 1, b + 1, b + SEG + 1, b + SEG + 2];
            idx.push(...(sd > 0 !== flip ? t : t.reverse()));
          }
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
      g.setIndex(idx);
      keepRest(g);
      deform.add(g, 1, { scratch: true });
      return g;
    };
    const skin = (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D): THREE.Mesh => {
      const q = new THREE.Mesh(g, m);
      q.receiveShadow = true;
      to.add(q);
      this.skins.push(q);
      return q;
    };
    const lid = new THREE.Group();
    lid.matrixAutoUpdate = false;
    // mêmes mailles pour chaque couche : sur une arête vive de la tôle, aucune ne traverse l'autre
    skin(patch(0, 0.965, RINGS, 0.0034), coat, lid);
    skin(patch(0, 0.965, RINGS, 0.0026, true), mat.back, lid);
    skin(patch(0.9, 1.035, 1, 0.0018), mat.dark, this.group);
    const inside = new THREE.Group();
    skin(patch(0, 0.93, RINGS, 0.0021), mat.pot, inside);
    const n = new THREE.Vector3(...mid.n);
    const at = new THREE.Vector3(x, y, mid.z);
    const face = new THREE.Group(); // repère local : +z vers l'extérieur
    face.position.copy(at).addScaledVector(n, 0.002);
    const ax = new THREE.Vector3(0, 1, 0).cross(n).normalize();
    face.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ax, n.clone().cross(ax), n));
    let ring: THREE.MeshStandardMaterial | null = null;
    let cap: THREE.Object3D | null = null;
    if (port.kind === 'carburant') {
      const metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.35, metalness: 0.9, name: 'goulot' });
      const hole = new THREE.Mesh(merge([new THREE.TorusGeometry(0.031, 0.0045, 10, 30).translate(0, 0, 0.004), new THREE.TorusGeometry(0.047, 0.0022, 8, 30).translate(0, 0, 0.002)]), metal);
      const throat = new THREE.Mesh(new THREE.CircleGeometry(0.03, 24).translate(0, 0, 0.0025), new THREE.MeshBasicMaterial({ color: 0x000000 }));
      // bouchon : pendu à sa sangle dès que la trappe est ouverte en grand
      cap = new THREE.Group();
      cap.add(new THREE.Mesh(merge([cyl(0.036, 0.012, 'z', 26).translate(0, 0, 0.012), new THREE.BoxGeometry(0.052, 0.011, 0.012).translate(0, 0, 0.022)]), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.55, name: 'bouchon' })));
      face.add(hole, throat, cap);
    } else {
      const black = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.6, name: 'prise' });
      const pins = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.3, metalness: 1, name: 'broches' });
      ring = new THREE.MeshStandardMaterial({ color: 0x0a120c, emissive: 0x2dff7a, emissiveIntensity: 0, roughness: 0.4, name: 'témoin' });
      const body = merge([cyl(0.032, 0.008, 'z', 30).translate(0, 0.018, 0.005), new THREE.BoxGeometry(0.056, 0.026, 0.008).translate(0, -0.03, 0.005)]);
      const dots: THREE.BufferGeometry[] = [];
      for (const [px, py, r] of [[0, 0.018, 0.0034], [-0.013, 0.018, 0.003], [0.013, 0.018, 0.003], [-0.007, 0.03, 0.0022], [0.007, 0.03, 0.0022], [-0.007, 0.006, 0.003], [0.007, 0.006, 0.003], [-0.014, -0.03, 0.0052], [0.014, -0.03, 0.0052]]) dots.push(cyl(r, 0.006, 'z', 12).translate(px, py, 0.0085));
      face.add(new THREE.Mesh(body, black), new THREE.Mesh(merge(dots), pins), new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.0026, 8, 44).translate(0, 0, 0.0035), ring));
    }
    inside.add(face);
    inside.visible = false;
    this.group.add(lid, inside);
    const hinge = x + edge(0) * 0.965;
    const h = probe.at(hinge - 0.002, y) ?? mid;
    return { port, lid, inside, pivot: new THREE.Vector3(hinge, y, h.z + h.n[2] * 0.002), open: 0, target: 0, at, n, ring, cap };
  }

  has(kind: PortKind): boolean {
    return this.list.some((f) => f.port.kind === kind);
  }
  /** Ouvre (1) ou ferme (0) une trappe. */
  set(kind: PortKind, open: number): void {
    for (const f of this.list) if (f.port.kind === kind) f.target = open;
  }
  /** Part d'ouverture. */
  opening(kind: PortKind): number {
    return this.list.find((f) => f.port.kind === kind)?.open ?? 0;
  }
  /** Centre de l'orifice et direction vers l'extérieur, dans le repère châssis. */
  spot(kind: PortKind, at: THREE.Vector3, n: THREE.Vector3): boolean {
    const f = this.list.find((q) => q.port.kind === kind);
    if (!f) return false;
    at.copy(f.at);
    n.copy(f.n);
    return true;
  }
  /** Témoin autour de la prise : `k` de 0 (éteint) à 1. */
  glow(k: number): void {
    for (const f of this.list) if (f.ring) f.ring.emissiveIntensity = 2.6 * k;
  }

  private readonly axis = new THREE.Vector3(0, 1, 0);
  private readonly turn = new THREE.Matrix4();
  private readonly shift = new THREE.Matrix4();
  update(dt: number): void {
    for (const f of this.list) {
      if (f.open === f.target && f.lid.userData.set) continue;
      const d = dt / TIME;
      f.open = f.target > f.open ? Math.min(f.target, f.open + d) : Math.max(f.target, f.open - d);
      const e = f.open * f.open * (3 - 2 * f.open);
      const p = f.pivot;
      f.lid.matrix
        .makeTranslation(p.x, p.y, p.z)
        .multiply(this.turn.makeRotationAxis(this.axis, f.port.side * SWING * e))
        .multiply(this.shift.makeTranslation(-p.x, -p.y, -p.z));
      f.lid.matrixWorldNeedsUpdate = true;
      f.lid.userData.set = true;
      f.inside.visible = f.open > 0.01;
      if (f.cap) f.cap.position.set(0, -0.075 * smooth((e - 0.75) * 4), 0.012 * smooth((e - 0.75) * 4)), (f.cap.rotation.x = 0.5 * smooth((e - 0.75) * 4));
    }
  }
}
const smooth = (t: number): number => {
  const q = Math.min(1, Math.max(0, t));
  return q * q * (3 - 2 * q);
};
