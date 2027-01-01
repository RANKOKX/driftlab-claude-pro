import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';

/** Volume balayé par une roue, débattement et braquage compris : un cylindre couché, étiré vers le haut. */
interface Room {
  x: number;
  y: number;
  /** Débattement vers le haut (m). */
  up: number;
  r: number;
  /** Du flanc intérieur au flanc extérieur, mesurés depuis l'axe de la voiture. */
  z0: number;
  z1: number;
  /** Roue directrice : braquée, son bord avance vers le moteur d'autant plus qu'il est loin du pivot. */
  swing: number;
  side: number;
}
/** Enfoncement dans une roue : `out` vers l'extérieur du cercle, dans la direction (dx, dy) ; `in` vers le milieu de la voiture. */
interface Hit {
  out: number;
  dx: number;
  dy: number;
  in: number;
}
type Way = 'autour' | 'dedans';

/** Jeu gardé autour d'un pneu (m), et pas de calcul le long d'un tuyau. */
const GAP = 0.025;
const STEP = 0.03;

/**
 * Place prise par les roues de cette voiture. Câbles et tuyaux y demandent leur chemin : aucun ne traverse un pneu, quelle que soit la carrosserie,
 * la voie ou la taille des roues.
 */
export class WheelRooms {
  private readonly rooms: Room[];

  constructor(v: Vehicle) {
    this.rooms = v.corners.map((c) => {
      const { radius: r, width } = c.axle.tire;
      const [z, y] = c.geom.wheel0;
      return { x: c.x, y, up: 0.06, r, z0: z - width / 2, z1: z + width / 2 + 0.03, swing: c.axle.steered ? 0.55 : 0, side: c.side };
    });
  }

  private face(q: Room, x: number): number {
    return q.z0 - q.swing * Math.min(Math.abs(x - q.x), q.r);
  }

  /** Distance à l'axe de la voiture où un tuyau de rayon `r` descend sans toucher la roue la plus proche, de ce côté. */
  inner(x: number, side: number, r: number): number {
    const near = this.rooms.filter((q) => q.side === side).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    return near ? this.face(near, x) - GAP - r : 0.6;
  }

  private hit(q: Room, p: THREE.Vector3, over: number): Hit | null {
    const z = p.z * q.side;
    const z0 = this.face(q, p.x);
    if (z < z0 - over || z > q.z1 + over) return null;
    const dx = p.x - q.x;
    const dy = p.y - Math.min(Math.max(p.y, q.y), q.y + q.up);
    const d = Math.hypot(dx, dy);
    if (d > q.r + over) return null;
    return { out: q.r + over - d, dx: d > 1e-4 ? dx / d : 0, dy: d > 1e-4 ? dy / d : 1, in: z - (z0 - over) };
  }

  /** Plus grand enfoncement dans une roue (m) d'un tuyau de rayon `r`, 0 s'il est libre. Les bouts, fixes, ne comptent pas. */
  depth(path: THREE.Curve<THREE.Vector3>, r: number): number {
    const n = Math.max(12, Math.ceil(path.getLength() / 0.01));
    const p = path.getSpacedPoints(n).slice(8, -8);
    return Math.max(0, ...p.flatMap((k) => this.rooms.map((q) => this.hit(q, k, r)).map((h) => (h ? Math.min(h.out, h.in) : 0))));
  }

  /**
   * Chemin lisse passant près des points demandés, et autour des roues : au-dessus du pneu s'il le longe, du côté du moteur s'il le croise.
   * Les deux bouts ne bougent pas. @param r rayon du tuyau (m).
   */
  route(points: readonly THREE.Vector3[], r: number): THREE.CatmullRomCurve3 {
    const line = new THREE.CatmullRomCurve3(points.map((p) => p.clone()), false, 'centripetal');
    const n = Math.max(6, Math.ceil(line.getLength() / STEP));
    const p = line.getSpacedPoints(n);
    const over = r + GAP;
    /** Pour chaque roue, de quel côté passe chaque morceau du tuyau : celui de la traversée la plus proche. */
    const ways = this.rooms.map((q) => {
      const runs: { a: number; b: number; way: Way }[] = [];
      for (let i = 1; i < n; i++) {
        if (!this.hit(q, p[i], over)) continue;
        let b = i;
        while (b < n - 1 && this.hit(q, p[b + 1], over)) b++;
        const hits = p.slice(i, b + 1).map((k) => this.hit(q, k, over)!);
        // un seul côté pour toute la traversée : le moins loin ; de préférence par-dessus, jamais par-dessous
        const around = Math.max(...hits.map((h) => h.out + (h.dy < -0.3 ? 1 : 0)));
        const inside = Math.max(...hits.map((h) => h.in)) + 0.1;
        runs.push({ a: i, b, way: around <= inside ? 'autour' : 'dedans' });
        i = b + 1;
      }
      const far = (k: { a: number; b: number }, i: number): number => Math.max(k.a - i, i - k.b, 0);
      return runs.length ? p.map((_, i) => runs.reduce((m, k) => (far(k, i) < far(m, i) ? k : m)).way) : null;
    });
    if (ways.every((w) => !w)) return line;
    // tuyau tendu comme un élastique, repoussé à chaque tour hors des roues
    for (let turn = 0; turn < 16; turn++)
      for (let i = 1; i < n; i++) {
        const k = p[i];
        k.multiplyScalar(0.5).addScaledVector(p[i - 1], 0.25).addScaledVector(p[i + 1], 0.25);
        this.rooms.forEach((q, w) => {
          const h = this.hit(q, k, over);
          if (!h) return;
          if ((ways[w]?.[i] ?? 'autour') === 'dedans') k.z -= h.in * q.side;
          else (k.x += h.dx * h.out), (k.y += h.dy * h.out);
        });
      }
    return new THREE.CatmullRomCurve3(p, false, 'centripetal');
  }
}
