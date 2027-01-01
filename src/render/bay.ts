import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { box, cyl, merge, roundedBox, v3 } from './geo';

type P3 = [number, number, number];

/**
 * Ce que l'on voit sous le capot en qualité basse et sur mobile : quelques volumes peints, fondus en un seul maillage immobile, à la place des centaines de
 * pièces de la vraie mécanique. @param engine centre du bloc moteur de cette voiture (repère châssis), `null` pour une électrique.
 */
export function buildBay(v: Vehicle, engine: THREE.Vector3 | null): THREE.BufferGeometry {
  /** Point relevé sur la voiture d'origine → même endroit de cette carrosserie. */
  const A = (x: number, y: number, z: number): THREE.Vector3 => v3(...(v.plan.at(x, y, z) as P3));
  const parts: { g: THREE.BufferGeometry; color: number }[] = [];
  const add = (color: number, ...g: THREE.BufferGeometry[]): void => void parts.push(...g.map((q) => ({ g: q, color })));
  const [a, b] = [A(0.98, -0.2, -0.56), A(1.9, -0.2, 0.56)];
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const [L, W] = [b.x - a.x, b.z - a.z];
  const tube = (r: number, ...p: THREE.Vector3[]): THREE.BufferGeometry => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p), 14, r, 7);
  // fond et parois sombres : on ne voit pas la route à travers le compartiment
  add(0x0c0d10, box(L, 0.012, W, mid.x, mid.y, mid.z), box(L, 0.2, 0.012, mid.x, mid.y + 0.1, a.z), box(L, 0.2, 0.012, mid.x, mid.y + 0.1, b.z), box(0.012, 0.3, W, a.x, mid.y + 0.15, 0));

  const front = !!engine && engine.x > a.x - 0.25;
  if (front) {
    const deck = A(1.4, 0.1, 0).y; // dessus du moteur : toujours sous le capot
    const h = deck - mid.y;
    const c = v3(Math.min(Math.max(engine.x, a.x + 0.24), b.x - 0.34), 0, engine.z * 0.6);
    add(0x565b63, box(0.42, h - 0.05, 0.36, c.x, mid.y + (h - 0.05) / 2, c.z));
    add(0x1b1d22, roundedBox(0.46, 0.05, 0.4, 0.018).translate(c.x, deck - 0.025, c.z));
    add(0xc0392b, box(0.3, 0.008, 0.02, c.x, deck + 0.012, c.z - 0.07), box(0.3, 0.008, 0.02, c.x, deck + 0.012, c.z + 0.07));
    // filtre à air et son conduit
    const f = A(1.66, 0.03, -0.4);
    add(0x202329, roundedBox(0.22, 0.13, 0.2, 0.02).translate(f.x, f.y, f.z));
    add(0x2c3036, tube(0.034, v3(f.x - 0.06, f.y + 0.05, f.z + 0.06), v3(c.x + 0.26, deck - 0.03, c.z - 0.24), v3(c.x + 0.1, deck - 0.02, c.z - 0.18)));
    // durite d'eau
    add(0x24272c, tube(0.018, v3(c.x + 0.22, deck - 0.06, c.z + 0.1), v3(b.x - 0.2, deck - 0.02, 0.18), A(1.9, 0.05, 0.24)));
  } else {
    // moteur ailleurs, ou aucun : un coffre garni
    const h = A(1.4, 0.06, 0).y - mid.y;
    add(0x24262b, box(L * 0.72, h, W * 0.62, mid.x - 0.02, mid.y + h / 2, 0));
    add(0x3a3d44, box(L * 0.66, 0.006, W * 0.56, mid.x - 0.02, mid.y + h + 0.003, 0));
    if (v.power) add(0xf07818, tube(0.011, A(1.06, 0.02, 0.4), A(1.3, 0.06, 0.42), A(1.62, 0.02, 0.43)));
  }
  if (engine && !front) {
    // moteur central ou arrière : ce qui se voit sous le capot arrière
    const y = engine.y + 0.1;
    add(0x565b63, box(0.4, 0.3, 0.42, engine.x, y - 0.18, engine.z));
    add(0x1b1d22, roundedBox(0.44, 0.05, 0.46, 0.018).translate(engine.x, y, engine.z));
    add(0xc0392b, box(0.28, 0.008, 0.02, engine.x, y + 0.038, engine.z - 0.08), box(0.28, 0.008, 0.02, engine.x, y + 0.038, engine.z + 0.08));
  }
  // batterie de bord, bocal de frein, lave-glace, façade du radiateur
  const p = A(1.68, -0.02, 0.4);
  add(0x15171b, box(0.2, 0.15, 0.16, p.x, p.y, p.z));
  add(0xd21f1f, cyl(0.013, 0.02, 'y', 10).translate(p.x + 0.05, p.y + 0.085, p.z + 0.045));
  add(0x2456b8, cyl(0.013, 0.02, 'y', 10).translate(p.x + 0.05, p.y + 0.085, p.z - 0.045));
  const q = A(1.04, 0.14, -0.38);
  add(0xd9d6c4, cyl(0.036, 0.07, 'y', 14).translate(q.x, q.y, q.z));
  add(0x15171b, cyl(0.03, 0.022, 'y', 14).translate(q.x, q.y + 0.046, q.z));
  const w = A(1.2, 0.08, 0.46);
  add(0x3f8fe0, cyl(0.026, 0.03, 'y', 12).translate(w.x, w.y, w.z));
  const r = A(1.9, 0.0, 0);
  add(0x2a2e34, box(0.05, 0.16, W * 0.9, r.x, r.y, 0));
  add(0x7d858f, box(0.03, 0.012, W * 0.86, r.x, r.y + 0.086, 0));

  const g = merge(parts.map((k) => k.g));
  const color = new Float32Array(g.getAttribute('position').count * 3);
  const tint = new THREE.Color();
  let i = 0;
  for (const k of parts) {
    tint.setHex(k.color);
    const n = k.g.index ? k.g.index.count : k.g.getAttribute('position').count;
    for (let j = 0; j < n; j++, i += 3) tint.toArray(color, i);
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  for (const k of parts) k.g.dispose();
  return g;
}
