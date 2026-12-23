import * as THREE from 'three';
import { cyl, merge, setUV } from '../geo';

/** Soupape : tête (face de siège chanfreinée) à l'origine, tige vers +Y, poussoir en haut. */
export function buildValve(diameter: number): THREE.BufferGeometry {
  const r = diameter / 2;
  const head = new THREE.LatheGeometry(
    [new THREE.Vector2(0, -0.002), new THREE.Vector2(r, -0.002), new THREE.Vector2(r, 0.0006), new THREE.Vector2(r * 0.7, 0.004), new THREE.Vector2(0.0042, 0.013), new THREE.Vector2(0.0028, 0.016), new THREE.Vector2(0, 0.016)],
    24,
  );
  const stem = cyl(0.0028, 0.092, 'y', 10).translate(0, 0.06, 0);
  const bucket = cyl(0.0125, 0.018, 'y', 20).translate(0, 0.108, 0);
  return setUV(merge([head, stem, bucket]), 8);
}

/** Ressort de soupape (longueur au repos 0,05 m le long de +Y depuis son siège). */
export function buildValveSpring(): THREE.BufferGeometry {
  class Helix extends THREE.Curve<THREE.Vector3> {
    constructor() {
      super();
    }
    getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
      const a = t * 6 * Math.PI * 2;
      return target.set(Math.cos(a) * 0.0105, t * 0.052, Math.sin(a) * 0.0105);
    }
  }
  return setUV(new THREE.TubeGeometry(new Helix(), 120, 0.0017, 6, false), 8);
}

/**
 * Arbre à cames le long de X : une came par soupape, profil en goutte (cercle de base + nez), orientée à l'angle donné
 * (0 = nez vers +Y, rotation autour de X).
 */
export function buildCamshaft(lobes: { x: number; angle: number }[], length: number): THREE.BufferGeometry {
  const base = 0.014;
  const lift = 0.012;
  const shape = new THREE.Shape();
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    // nez vers +Y (a = π/2) : rayon = cercle de base + levée en cosinus sur ±70°
    let d = a - Math.PI / 2;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const r = base + (Math.abs(d) < 1.22 ? (lift * (1 + Math.cos((d / 1.22) * Math.PI))) / 2 : 0);
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  const parts: THREE.BufferGeometry[] = [cyl(0.009, length, 'x', 16)];
  for (const l of lobes) {
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: false });
    g.translate(0, 0, -0.006);
    g.rotateY(Math.PI / 2); // forme (a,b) -> (Z,Y), épaisseur le long de X
    g.rotateX(l.angle);
    g.translate(l.x, 0, 0);
    parts.push(g);
  }
  return setUV(merge(parts), 6);
}
