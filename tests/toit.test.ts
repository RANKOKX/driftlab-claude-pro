import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Sunroof, cutOpening, heights, makeSunroof, roomFor } from '../src/render/sunroof';

/** Toit bombé d'essai, à plus ou moins de points, comme d'une qualité à l'autre. */
function dome(nx: number, nz: number, long = 1.5, wide = 1.16, top = 0.9, bulge: readonly [number, number] = [0.089, 0.134]): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(long, wide, nx, nz).rotateX(-Math.PI / 2);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, top - bulge[0] * p.getX(i) ** 2 - bulge[1] * p.getZ(i) ** 2);
  g.computeVertexNormals();
  return g;
}
/** Chaque triangle : sa surface vue de dessus, et son milieu. */
function seen(g: THREE.BufferGeometry): { area: number; x: number; z: number }[] {
  const p = g.getAttribute('position');
  const ix = g.index!.array;
  return Array.from({ length: ix.length / 3 }, (_, t) => {
    const [ax, bx, cx] = [0, 1, 2].map((h) => p.getX(ix[3 * t + h]));
    const [az, bz, cz] = [0, 1, 2].map((h) => p.getZ(ix[3 * t + h]));
    return { area: Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2, x: (ax + bx + cx) / 3, z: (az + bz + cz) / 3 };
  });
}
const sum = (list: { area: number }[]): number => list.reduce((s, t) => s + t.area, 0);

describe('toit ouvrant', () => {
  it('l’ouverture est nette quel que soit le nombre de points, et le verre ne traverse jamais le toit', () => {
    for (const [nx, nz] of [[4, 3], [12, 8], [40, 30]]) {
      const roof = dome(nx, nz);
      const o = roomFor([roof], 0.05)!;
      expect(o).not.toBe(null);
      const left = seen(cutOpening(roof, o));
      expect(sum(seen(roof)) - sum(left)).toBeCloseTo((o.x1 - o.x0) * (o.z1 - o.z0), 5);
      expect(left.some((t) => t.area > 1e-9 && t.x > o.x0 && t.x < o.x1 && t.z > o.z0 && t.z < o.z1)).toBe(false);

      const made = makeSunroof([roof], [dome(nx, nz, 1.4, 1.1, 0.86)], o);
      for (const q of [made.seal, made.wall, made.glass, made.band]) for (const a of Object.values(q.attributes)) expect([...(a as THREE.BufferAttribute).array].every(Number.isFinite)).toBe(true);
      expect(made.travel).toBeGreaterThan(0.25);
      const above = heights([roof]);
      const panel = new THREE.Object3D();
      const sun = new Sunroof(panel, made.travel, made.lift);
      const q = made.glass.getAttribute('position');
      sun.target = 1;
      for (let k = 0; k < 200; k++) {
        sun.update(1 / 60);
        for (let i = 0; i < q.count; i++) {
          const x = q.getX(i) + panel.position.x;
          const y = x < o.x0 - 0.001 ? above(x, q.getZ(i)) : null;
          if (y !== null) expect(q.getY(i) + panel.position.y - y).toBeGreaterThan(0);
        }
      }
      expect(sun.open).toBe(1);
      sun.target = 0;
      for (let k = 0; k < 200; k++) sun.update(1 / 60);
      expect(panel.position.length()).toBe(0);
    }
  });

  it('un toit trop court ou trop bombé est refusé', () => {
    expect(roomFor([dome(10, 8, 0.7)], 0)).toBe(null);
    expect(roomFor([dome(20, 16, 1.5, 1.16, 1, [0.5, 0.9])], 0)).toBe(null);
  });
});
