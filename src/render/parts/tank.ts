import * as THREE from 'three';
import { clamp } from '../../sim/math';
import type { Vehicle } from '../../sim/vehicle';
import type { WheelRooms } from '../clearance';
import { cyl, merge, roundedBox, setUV, v3 } from '../geo';

export interface TankParts {
  shell: THREE.BufferGeometry;
  fittings: THREE.BufferGeometry;
  /** Goulot de remplissage, de la trappe au réservoir, et son parcours. */
  neck: THREE.BufferGeometry;
  path: THREE.CatmullRomCurve3;
  /** Volume de carburant : base à y = 0, sommet à y = 1 (le dessus est déplacé à chaque image selon la surface libre). */
  liquid: THREE.BufferGeometry;
  gridX: number;
  gridZ: number;
}

/** Rayon du goulot (m). */
export const NECK = 0.024;

/**
 * Réservoir, pompe et goulot, dans le repère du châssis. Le goulot part de la trappe, passe au-dessus du pneu, redescend du côté intérieur de la roue et
 * débouche sur le dessus du réservoir, à l'écart de la pompe. @param port trappe à carburant de cette carrosserie.
 */
export function buildTank(v: Vehicle, port: { at: readonly number[]; side: number } | undefined, rooms: WheelRooms): TankParts {
  const spec = v.spec.fuel;
  const t = spec.tank;
  const top = t.cy + t.ly / 2;
  const ribs = [-2, -1, 0, 1, 2].map((i) => roundedBox(0.012, 0.012, t.lz * 0.9, 0.004).translate(t.cx + (i * t.lx) / 6, top + 0.003, t.cz));
  const [px, pz] = [t.cx + spec.pickup.x, t.cz + spec.pickup.z];
  const pump = [cyl(0.055, 0.03, 'y', 20).translate(px, top + 0.012, pz), new THREE.SphereGeometry(0.02, 10, 8).translate(px, top + 0.035, pz)];

  const s = port?.side ?? 1;
  const p = port ? v3(port.at[0], port.at[1], port.at[2]) : v3(t.cx - 0.12, t.cy + 0.34, 0.89);
  const inner = rooms.inner(p.x, s, NECK);
  // bouche dans le réservoir : le plus près possible de la trappe, sans toucher la pompe
  let x = clamp(p.x, t.cx - t.lx / 2 + 0.07, t.cx + t.lx / 2 - 0.07);
  const z = t.cz + s * Math.max(0, Math.min(t.lz / 2 - 0.07, inner - s * t.cz));
  if (Math.hypot(x - px, z - pz) < 0.14) x = px + (px > t.cx ? -0.15 : 0.15);
  const high = p.y - top > 0.1;
  const mid = s * Math.min(Math.abs(p.z) - 0.16, inner);
  const way = [p.clone().add(v3(0, 0, -s * 0.012)), v3(p.x, p.y - 0.012, p.z - s * 0.075), v3(p.x + (x - p.x) * 0.25, p.y - 0.045, mid)];
  if (high) way.push(v3(p.x + (x - p.x) * 0.75, top + 0.45 * (p.y - top), (mid + z) / 2), v3(x, top + 0.06, z), v3(x, top - 0.022, z));
  // trappe à peine plus haute que le réservoir : on entre par le côté, juste sous le dessus
  else way.push(v3(x, top - 0.035, t.cz + s * (t.lz / 2 + 0.06)), v3(x, top - 0.045, t.cz + s * (t.lz / 2 - 0.03)));
  const path = rooms.route(way, NECK);

  const end = path.getPoint(1);
  const collar = high ? cyl(NECK + 0.012, 0.016, 'y', 20).translate(end.x, top + 0.006, end.z) : cyl(NECK + 0.012, 0.016, 'z', 20).translate(end.x, end.y, t.cz + s * (t.lz / 2 + 0.006));
  const mouth = cyl(NECK + 0.011, 0.022, 'z', 24).translate(p.x, p.y, p.z - s * 0.024);
  const gridX = 14;
  const gridZ = 10;
  return {
    shell: setUV(roundedBox(t.lx, t.ly, t.lz, 0.02, 3), 4),
    fittings: setUV(merge([...pump, ...ribs, collar, mouth]), 5),
    neck: new THREE.TubeGeometry(path, Math.ceil(path.getLength() / 0.02), NECK, 16, false),
    path,
    liquid: new THREE.BoxGeometry(t.lx * 0.985, 1, t.lz * 0.985, gridX, 1, gridZ).translate(0, 0.5, 0),
    gridX,
    gridZ,
  };
}
