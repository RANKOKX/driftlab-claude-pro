import type * as THREE from 'three';

/**
 * Pneu dessiné avec peu de facettes : sa sculpture, relevée trop rarement, laisserait des bosses au hasard. Chaque anneau de points reprend donc son plus
 * grand rayon, et le pneu redevient rond. Les points sont rangés tranche par tranche ; s'ils l'étaient autrement, rien n'est changé.
 * @param cols tranches autour de la roue, la dernière sur la première. @param rows points d'une tranche.
 */
export function evenTire(g: THREE.BufferGeometry, cols: number, rows: number): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  if (cols > 150 || p.count !== cols * rows) return g;
  for (let k = 0; k < p.count; k++) if (Math.abs(p.getZ(k) - p.getZ(k % rows)) > 1e-3) return g;
  const top = new Float32Array(rows);
  for (let k = 0; k < p.count; k++) top[k % rows] = Math.max(top[k % rows], Math.hypot(p.getX(k), p.getY(k)));
  for (let k = 0; k < p.count; k++) {
    const q = top[k % rows] / Math.max(Math.hypot(p.getX(k), p.getY(k)), 1e-6);
    p.setXY(k, p.getX(k) * q, p.getY(k) * q);
  }
  g.computeVertexNormals();
  // la première et la dernière tranche sont au même endroit : même éclairage, sinon leur couture se voit
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let j = 0, k = (cols - 1) * rows; j < rows; j++, k++) {
    const [x, y, z] = [n.getX(j) + n.getX(k), n.getY(j) + n.getY(k), n.getZ(j) + n.getZ(k)];
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(j, x / l, y / l, z / l);
    n.setXYZ(k, x / l, y / l, z / l);
  }
  p.needsUpdate = n.needsUpdate = true;
  return g;
}
