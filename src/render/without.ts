import * as THREE from 'three';

/**
 * Cacher la voiture le temps d'un dessin, sans cacher ses lampes. Les phares sont accrochés à elle : avec elle, ils disparaissaient des rétroviseurs et des
 * reflets, le nombre de lumières changeait, et three.js recalculait alors la recette de chaque matière de la scène, deux fois, à chaque photo de la rue.
 * C'était la plus grosse des saccades : plusieurs millisecondes de processeur une image sur trois, invisibles sur un processeur très rapide.
 */
const chains = new WeakMap<THREE.Object3D, { lights: THREE.Object3D[]; path: Set<THREE.Object3D> }>();

/** À rappeler quand une lampe est posée sur l'objet ou en est retirée. */
export function forgetLights(root: THREE.Object3D): void {
  chains.delete(root);
}

function chainOf(root: THREE.Object3D): { lights: THREE.Object3D[]; path: Set<THREE.Object3D> } {
  let c = chains.get(root);
  if (c && c.lights.every((l) => c!.path.has(l.parent!))) return c;
  c = { lights: [], path: new Set() };
  root.traverse((o) => {
    if (!(o as THREE.Light).isLight) return;
    c!.lights.push(o);
    for (let p = o.parent; p; p = p.parent) {
      c!.path.add(p);
      if (p === root) break;
    }
  });
  chains.set(root, c);
  return c;
}

/** Exécute un dessin sans cet objet ; ses lampes éclairent toujours. */
export function without(root: THREE.Object3D, draw: () => void): void {
  const { lights, path } = chainOf(root);
  if (!lights.length || !root.visible) {
    const was = root.visible;
    root.visible = false;
    try {
      draw();
    } finally {
      root.visible = was;
    }
    return;
  }
  const hidden: THREE.Object3D[] = [];
  const masks: { o: THREE.Object3D; mask: number }[] = [];
  for (const p of path) {
    if ((p as THREE.Mesh).isMesh) {
      masks.push({ o: p, mask: p.layers.mask });
      p.layers.mask = 0;
    }
    for (const c of p.children)
      if (c.visible && !path.has(c) && !(c as THREE.Light).isLight) {
        c.visible = false;
        hidden.push(c);
      }
  }
  try {
    draw();
  } finally {
    for (const o of hidden) o.visible = true;
    for (const { o, mask } of masks) o.layers.mask = mask;
  }
}

/**
 * Une lampe qui éclaire la scène l'éclaire dans toutes ses vues, celle de l'eau et des particules comprise. Sinon le nombre de lumières change d'un dessin à
 * l'autre, avec le même effet : toutes les recettes refaites à chaque image.
 */
export function lightAllViews(scene: THREE.Object3D): void {
  scene.traverse((o) => {
    if ((o as THREE.Light).isLight && o.layers.mask & 1) o.layers.enableAll();
  });
}
