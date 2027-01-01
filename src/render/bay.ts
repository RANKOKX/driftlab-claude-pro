import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vehicle } from '../sim/vehicle';
import { box, cyl, merge, roundedBox, v3 } from './geo';

type P3 = [number, number, number];
/** Moteur montré hors de la vue mécanique : 0 petit (mobile, minimale), 1 moyen (basse), 2 grand (moyenne, et derrière une tôle arrachée en haute). */
export type BaySize = 0 | 1 | 2;

const DARK = 0x1b1d22;
const BLACK = 0x15171b;
const METAL = 0x6b7079;
const ALU = 0x9aa0a8;
const RUBBER = 0x24272c;
const ORANGE = 0xf07818;
const RED = 0xc0392b;

/**
 * Ce que l'on voit sous le capot quand la vraie mécanique n'est pas chargée : un moteur et son compartiment, fondus en un seul maillage immobile qui se
 * froisse avec la tôle. Trois tailles : plus la qualité monte, plus il a de pièces.
 * @param engine centre du bloc moteur de cette voiture (repère châssis), `null` pour une électrique.
 */
export function buildBay(v: Vehicle, engine: THREE.Vector3 | null, size: BaySize = 1): THREE.BufferGeometry {
  /** Point relevé sur la voiture d'origine → même endroit de cette carrosserie. */
  const A = (x: number, y: number, z: number): THREE.Vector3 => v3(...(v.plan.at(x, y, z) as P3));
  const parts: { g: THREE.BufferGeometry; color: number }[] = [];
  const add = (color: number, ...g: THREE.BufferGeometry[]): void => void parts.push(...g.map((q) => ({ g: q, color })));
  const [a, b] = [A(0.98, -0.2, -0.56), A(1.9, -0.2, 0.56)];
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const [L, W] = [b.x - a.x, b.z - a.z];
  const round = size > 1 ? 12 : 9;
  const tube = (r: number, ...p: THREE.Vector3[]): THREE.BufferGeometry => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p), size > 1 ? 12 : 9, r, 6);
  const drum = (r: number, h: number, axis: 'x' | 'y' | 'z', p: THREE.Vector3): THREE.BufferGeometry => cyl(r, h, axis, round).translate(p.x, p.y, p.z);
  const block = (w: number, h: number, d: number, p: THREE.Vector3, r = 0.014): THREE.BufferGeometry => (size > 1 ? roundedBox(w, h, d, Math.min(r, h * 0.45), 1).translate(p.x, p.y, p.z) : box(w, h, d, p.x, p.y, p.z));
  // fond et parois sombres : on ne voit pas la route à travers le compartiment
  add(0x0c0d10, box(L, 0.012, W, mid.x, mid.y, mid.z), box(L, 0.2, 0.012, mid.x, mid.y + 0.1, a.z), box(L, 0.2, 0.012, mid.x, mid.y + 0.1, b.z), box(0.012, 0.3, W, a.x, mid.y + 0.15, 0));

  /** Moteur thermique : `c` sous son milieu, `deck` la hauteur de son capot, `along` vilebrequin dans l'axe de la voiture. */
  const motor = (c: THREE.Vector3, deck: number, along: boolean): void => {
    const h = Math.max(deck - c.y, 0.12);
    const n = Math.min(12, Math.max(3, Number(Reflect.get(v.spec.engine, 'cylinders')) || 4));
    const row = n > 5 ? Math.ceil(n / 2) : n;
    const [l, w] = along ? [0.46, 0.34] : [0.34, 0.46];
    /** Repère du moteur : `u` le long du vilebrequin, `s` en travers. */
    const at = (u: number, y: number, s: number): THREE.Vector3 => v3(c.x + (along ? u : s), y, c.z + (along ? s : u));
    const axis = along ? 'x' : 'z';
    add(0x565b63, box(l * 0.92, h - 0.05, w * 0.92, c.x, c.y + (h - 0.05) / 2, c.z));
    if (size < 2) {
      add(DARK, roundedBox(l, 0.05, w, 0.018, 1).translate(c.x, deck - 0.025, c.z));
      if (size) add(RED, ...[-0.07, 0.07].map((s) => (along ? box(0.3, 0.008, 0.02, c.x, deck + 0.012, c.z + s) : box(0.02, 0.008, 0.3, c.x + s, deck + 0.012, c.z))));
      return;
    }
    // culasse, puis une ou deux rangées de bobines sous leurs couvercles rouges
    add(ALU, box(l * 0.96, 0.05, w * 0.86, c.x, deck - 0.075, c.z));
    for (const s of n > 5 ? [-0.095, 0.095] : [-0.02]) {
      const k = at(0, deck - 0.03, s);
      add(RED, block(along ? 0.42 : 0.1, 0.045, along ? 0.1 : 0.42, k, 0.016));
      for (let i = 0; i < row; i++) add(BLACK, drum(0.016, 0.02, 'y', at(-0.17 + (0.34 * (i + 0.5)) / row, deck - 0.002, s)));
    }
    add(BLACK, drum(0.02, 0.016, 'y', at(0.17, deck - 0.0, n > 5 ? 0.095 : 0.03)));
    // admission : un conduit par cylindre vers le collecteur
    const side = n > 5 ? 0 : 0.17;
    add(METAL, drum(0.036, 0.38, axis, at(0, deck - 0.015, side)));
    if (n <= 5) for (let i = 0; i < row; i++) add(METAL, tube(0.015, at(-0.15 + (0.3 * (i + 0.5)) / row, deck - 0.02, side), at(-0.15 + (0.3 * (i + 0.5)) / row, deck + 0.0, 0.1), at(-0.15 + (0.3 * (i + 0.5)) / row, deck - 0.045, 0.045)));
    // côté courroie : poulies, alternateur, compresseur de climatisation
    const face = 0.235;
    add(0x3a3d44, drum(0.05, 0.02, axis, at(face, deck - 0.26, 0)), drum(0.032, 0.02, axis, at(face, deck - 0.12, 0.1)), drum(0.028, 0.02, axis, at(face, deck - 0.14, -0.11)));
    add(BLACK, box(...((along ? [0.012, 0.16, 0.006] : [0.006, 0.16, 0.012]) as P3), ...(at(face, deck - 0.19, 0.068).toArray() as P3)), box(...((along ? [0.012, 0.14, 0.006] : [0.006, 0.14, 0.012]) as P3), ...(at(face, deck - 0.2, -0.085).toArray() as P3)));
    add(ALU, drum(0.05, 0.1, axis, at(0.16, deck - 0.12, 0.17)), drum(0.045, 0.1, axis, at(0.16, deck - 0.2, -0.17)));
    // échappement : tôle pare-chaleur
    add(0x7a6f63, block(along ? 0.34 : 0.03, 0.09, along ? 0.03 : 0.34, at(-0.02, deck - 0.12, -0.19), 0.01));
  };

  const front = !!engine && engine.x > a.x - 0.25;
  const long = v.spec.layout?.kind === 'long' || !v.spec.layout;
  if (front) {
    const deck = A(1.4, 0.1, 0).y; // dessus du moteur : toujours sous le capot
    const c = v3(Math.min(Math.max(engine.x, a.x + 0.24), b.x - 0.34), mid.y, engine.z * 0.6);
    motor(c, deck, long);
    if (size) {
      // filtre à air et son conduit
      const f = A(1.66, 0.03, -0.4);
      add(0x202329, block(0.22, 0.13, 0.2, f, 0.02));
      add(0x2c3036, tube(0.034, v3(f.x - 0.06, f.y + 0.05, f.z + 0.06), v3(c.x + 0.26, deck - 0.03, c.z - 0.24), v3(c.x + 0.1, deck - 0.02, c.z - 0.18)));
      // durite d'eau
      add(RUBBER, tube(0.018, v3(c.x + 0.22, deck - 0.06, c.z + 0.1), v3(b.x - 0.2, deck - 0.02, 0.18), A(1.9, 0.05, 0.24)));
    }
    if (size > 1) add(RUBBER, tube(0.02, v3(c.x + 0.2, deck - 0.2, c.z - 0.06), v3(b.x - 0.16, deck - 0.2, -0.16), A(1.9, -0.05, -0.24)));
  } else {
    // moteur ailleurs, ou aucun : un coffre garni
    const h = A(1.4, 0.06, 0).y - mid.y;
    add(0x24262b, box(L * 0.72, h, W * 0.62, mid.x - 0.02, mid.y + h / 2, 0));
    add(0x3a3d44, box(L * 0.66, 0.006, W * 0.56, mid.x - 0.02, mid.y + h + 0.003, 0));
    if (size > 1) {
      // rebord du coffre, joint et poignée
      add(BLACK, tube(0.008, v3(mid.x - 0.02 - L * 0.34, mid.y + h + 0.006, -W * 0.29), v3(mid.x - 0.02 + L * 0.34, mid.y + h + 0.006, -W * 0.29)), tube(0.008, v3(mid.x - 0.02 - L * 0.34, mid.y + h + 0.006, W * 0.29), v3(mid.x - 0.02 + L * 0.34, mid.y + h + 0.006, W * 0.29)));
      add(ALU, tube(0.006, v3(mid.x - 0.06, mid.y + h + 0.004, -0.05), v3(mid.x - 0.05, mid.y + h + 0.03, 0), v3(mid.x - 0.06, mid.y + h + 0.004, 0.05)));
    }
  }
  if (v.power && size) {
    // haute tension : câbles orange, et le boîtier qui les répartit
    add(ORANGE, tube(0.011, A(1.06, 0.02, 0.4), A(1.3, 0.06, 0.42), A(1.62, 0.02, 0.43)));
    if (size > 1) {
      const q = A(1.4, 0.05, 0.42);
      add(ALU, block(0.2, 0.09, 0.14, q, 0.012));
      for (const z of [-0.035, 0, 0.035]) add(ORANGE, tube(0.008, v3(q.x - 0.09, q.y + 0.02, q.z + z), v3(q.x - 0.2, q.y + 0.03, q.z + z * 0.6), v3(a.x + 0.02, q.y - 0.06, q.z + z * 0.4)));
      add(ORANGE, block(0.05, 0.03, 0.06, v3(q.x + 0.1, q.y + 0.02, q.z), 0.006));
    }
  }
  // moteur central ou arrière : ce qui se voit sous le capot arrière
  if (engine && !front) {
    const deck = engine.y + 0.125;
    motor(v3(engine.x, deck - 0.34, engine.z), deck, long);
  }

  // batterie de bord, bocal de frein, lave-glace, façade du radiateur
  const p = A(1.68, -0.02, 0.4);
  add(BLACK, block(0.2, 0.15, 0.16, p, 0.008));
  if (size) {
    add(0xd21f1f, drum(0.013, 0.02, 'y', v3(p.x + 0.05, p.y + 0.085, p.z + 0.045)));
    add(0x2456b8, drum(0.013, 0.02, 'y', v3(p.x + 0.05, p.y + 0.085, p.z - 0.045)));
    const q = A(1.04, 0.14, -0.38);
    add(0xd9d6c4, drum(0.036, 0.07, 'y', q));
    add(BLACK, drum(0.03, 0.022, 'y', v3(q.x, q.y + 0.046, q.z)));
    const w = A(1.2, 0.08, 0.46);
    add(0x3f8fe0, drum(0.026, 0.03, 'y', w));
  }
  const r = A(1.9, 0.0, 0);
  add(0x2a2e34, box(0.05, 0.16, W * 0.9, r.x, r.y, 0));
  if (size) add(0x7d858f, box(0.03, 0.012, W * 0.86, r.x, r.y + 0.086, 0));
  if (size > 1) {
    // câbles de la batterie, boîte à fusibles, servofrein, coupelles d'amortisseur, ventilateurs, barre de renfort
    add(0xd21f1f, tube(0.006, v3(p.x + 0.05, p.y + 0.092, p.z + 0.045), v3(p.x - 0.12, p.y + 0.12, p.z + 0.03), v3(a.x + 0.16, p.y + 0.08, p.z + 0.02)));
    add(BLACK, tube(0.006, v3(p.x + 0.05, p.y + 0.092, p.z - 0.045), v3(p.x + 0.13, p.y + 0.05, p.z - 0.06), v3(p.x + 0.15, p.y - 0.06, p.z - 0.02)));
    add(0x202329, block(0.16, 0.06, 0.11, A(1.48, 0.06, 0.46), 0.01));
    const s = A(1.0, 0.06, -0.36);
    add(DARK, drum(0.085, 0.06, 'x', s), drum(0.05, 0.05, 'x', v3(s.x + 0.05, s.y, s.z)));
    add(ALU, drum(0.014, 0.1, 'x', v3(s.x + 0.11, s.y, s.z)));
    const [tl, tr] = [A(1.33, 0.11, -0.5), A(1.33, 0.11, 0.5)];
    for (const t of [tl, tr]) {
      add(METAL, drum(0.062, 0.018, 'y', t));
      add(BLACK, drum(0.026, 0.026, 'y', v3(t.x, t.y + 0.012, t.z)));
      for (let i = 0; i < 3; i++) add(ALU, drum(0.006, 0.012, 'y', v3(t.x + 0.044 * Math.cos(i * 2.094), t.y + 0.014, t.z + 0.044 * Math.sin(i * 2.094))));
    }
    if (front) add(ALU, tube(0.011, v3(tl.x, tl.y + 0.022, tl.z), v3(tl.x - 0.03, tl.y + 0.05, tl.z * 0.5), v3(tr.x - 0.03, tr.y + 0.05, tr.z * 0.5), v3(tr.x, tr.y + 0.022, tr.z)));
    for (const z of [-W * 0.22, W * 0.22]) {
      const f = v3(r.x - 0.045, r.y - 0.01, z);
      add(BLACK, new THREE.TorusGeometry(0.088, 0.007, 5, 16).rotateY(Math.PI / 2).translate(f.x, f.y, f.z), drum(0.022, 0.016, 'x', f));
      for (let i = 0; i < 6; i++) add(DARK, box(0.006, 0.066, 0.026, 0, 0.052, 0).rotateY(0.5).rotateX((i * Math.PI) / 3).translate(f.x, f.y, f.z));
    }
    const q = A(1.78, 0.07, -0.18);
    add(0xe4e0cf, block(0.1, 0.06, 0.09, q, 0.012));
    add(BLACK, drum(0.018, 0.014, 'y', v3(q.x, q.y + 0.036, q.z)));
  }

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
  // un point par coin : trois à six fois moins à déplacer quand la tôle se froisse
  g.deleteAttribute('uv');
  return mergeVertices(g, 1e-4);
}
