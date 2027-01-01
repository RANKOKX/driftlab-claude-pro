import * as THREE from 'three';
import type { Color } from './driver';
import type { Signal } from './survey';

/** Boîtiers d'un feu, dans son repère : deux sur la potence, un sur le mât (voir la forme « feu » du mobilier). Rouge en haut, orange, puis vert. */
const HEADS = [[-5, 5.55, 0.1], [-2.6, 5.5, 0.1], [0, 3.1, 0.36]] as const;
const COLORS: readonly Color[] = ['rouge', 'orange', 'vert'];

/** Une lampe ou un point coloré : où il est, sa couleur, et s'il est montré. */
type Sample = (x: number, y: number, z: number, r: number, g: number, b: number) => void;

/**
 * Couleur des feux, lue sur les lampes elles-mêmes, comme le fait un conducteur : ce qui brille devant le boîtier. Rien n'est deviné : si aucune lampe
 * n'est visible, ou si elles brillent toutes autant, la réponse est `null`, et le pilote traite le carrefour comme un stop.
 */
export class Lamps {
  private readonly told = new Map<number, { color: Color | null; at: number }>();
  /** Tout ce qui pourrait porter des lampes, et ce qui en porte vraiment : seul le second est regardé à chaque fois. */
  private sources: THREE.Object3D[] = [];
  private readonly good = new Set<THREE.Object3D>();
  private looked = -1e9;
  /** Dernière recherche complète restée sans réponse, feu par feu. */
  private readonly missed = new Map<number, number>();
  private readonly m = new THREE.Matrix4();
  /** Feux lus au moins une fois. */
  readonly known = new Set<number>();

  constructor(private readonly root: THREE.Object3D, private readonly signals: readonly Signal[]) {}

  /** @param now temps écoulé (s). */
  color(n: number, now: number): Color | null {
    const was = this.told.get(n);
    if (was && now - was.at < 0.12 && now >= was.at) return was.color;
    const color = this.read(n, now);
    this.told.set(n, { color, at: now });
    if (color) this.known.add(n);
    return color;
  }

  private read(n: number, now: number): Color | null {
    const s = this.signals[n] as Signal | undefined;
    if (!s) return null;
    // les lampes peuvent être rangées dans une liste refaite quand la voiture avance : elle est reparcourue de temps en temps
    if (now - this.looked > 4 || now < this.looked) {
      this.looked = now;
      this.sources = [];
      this.root.traverse((o) => {
        if (o instanceof THREE.InstancedMesh ? o.instanceMatrix.count < 20000 : (o instanceof THREE.Points || o instanceof THREE.Mesh) && !!o.geometry.getAttribute('color') && o.geometry.getAttribute('position').count < 40000) this.sources.push(o);
      });
    }
    const [c, k] = [Math.cos(s.rot), Math.sin(s.rot)];
    const at = HEADS.map(([x, y, z]) => [s.x + x * c + z * k, s.y + y, s.z - x * k + z * c]);
    // ce qui brille à la place de chaque lampe, en comptant d'abord la teinte, puis la hauteur
    const glow = [0, 0, 0];
    const see: Sample = (x, y, z, r, g, b) => {
      for (const h of at) {
        const up = y - h[1];
        if (Math.abs(up) > 0.62 || (x - h[0]) ** 2 + (z - h[2]) ** 2 > 0.5) continue;
        const light = Math.max(r, g, b);
        const hue = r > 1.7 * g && r > 1.5 * b ? 0 : g > 1.25 * r ? 2 : r > 0.1 && b < 0.55 * r && g > 0.4 * r ? 1 : up > 0.17 ? 0 : up < -0.17 ? 2 : 1;
        glow[hue] = Math.max(glow[hue], light);
        return;
      }
    };
    const answer = (): Color | null => {
      const order = [0, 1, 2].sort((a, b) => glow[b] - glow[a]);
      return glow[order[0]] > 0.12 && glow[order[0]] > 1.35 * glow[order[1]] ? COLORS[order[0]] : null;
    };
    for (const o of this.good) this.scan(o, s, see);
    const quick = answer();
    if (quick || now - (this.missed.get(n) ?? -1e9) < 0.8) return quick;
    // rien là où l'on regarde d'habitude : tout est parcouru, mais pas à chaque fois
    for (const o of this.sources) {
      if (this.good.has(o)) continue;
      const was = glow[0] + glow[1] + glow[2];
      this.scan(o, s, see);
      if (glow[0] + glow[1] + glow[2] > was) this.good.add(o);
    }
    const color = answer();
    if (color) this.missed.delete(n);
    else this.missed.set(n, now);
    return color;
  }

  /** Couleur ou éclat de chaque lampe d'une série : la couleur habituelle, ou une colonne à part lue par une matière sur mesure. */
  private tint(o: THREE.InstancedMesh): THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null {
    if (o.instanceColor) return o.instanceColor;
    const list = Object.entries(o.geometry.attributes).filter(([, a]) => (a as Partial<THREE.InstancedBufferAttribute>).isInstancedBufferAttribute && a.itemSize !== 2 && a.itemSize < 5);
    return (list.find(([name]) => /col|tint|teinte|emis|lit|glow|etat|state|on$/i.test(name)) ?? list[0])?.[1] ?? null;
  }

  private scan(o: THREE.Object3D, s: Signal, see: Sample): void {
    if (!o.visible) return;
    const e = o.matrixWorld.elements;
    const still = e[0] === 1 && e[5] === 1 && e[10] === 1 && e[12] === 0 && e[13] === 0 && e[14] === 0;
    const near = (x: number, z: number): boolean => Math.abs(x - s.x) < 7 && Math.abs(z - s.z) < 7;
    if (o instanceof THREE.InstancedMesh) {
      const a = o.instanceMatrix.array;
      const tint = this.tint(o);
      const own = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.MeshStandardMaterial;
      for (let i = 0; i < o.count; i++) {
        let [x, y, z] = [a[16 * i + 12], a[16 * i + 13], a[16 * i + 14]];
        if (still && !near(x, z)) continue;
        if (!still) {
          this.m.fromArray(a, 16 * i).premultiply(o.matrixWorld);
          [x, y, z] = [this.m.elements[12], this.m.elements[13], this.m.elements[14]];
          if (!near(x, z)) continue;
        }
        // une lampe éteinte est parfois réduite à rien
        if (Math.hypot(a[16 * i], a[16 * i + 1], a[16 * i + 2]) < 0.01) continue;
        const [r, g, b] = !tint ? [1, 1, 1] : tint.itemSize < 3 ? [tint.getX(i), tint.getX(i), tint.getX(i)] : [tint.getX(i), tint.getY(i), tint.getZ(i)];
        const q = own.emissive && own.emissive.getHex() ? own.emissive : own.color;
        see(x, y, z, r * (q?.r ?? 1), g * (q?.g ?? 1), b * (q?.b ?? 1));
      }
      return;
    }
    const g = (o as THREE.Mesh).geometry;
    const [p, c] = [g.getAttribute('position'), g.getAttribute('color')];
    for (let i = 0, n = Math.min(p.count, g.drawRange.count); i < n; i++) {
      let [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      if (!still) [x, y, z] = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
      if (near(x, z)) see(x, y, z, c.getX(i), c.getY(i), c.getZ(i));
    }
  }
}
