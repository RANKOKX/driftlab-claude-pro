import * as THREE from 'three';
import { LATE } from './hdr';
import type { Pipeline } from './pipeline';

/** Calque réservé à la répétition : rien d'autre ne s'en sert. */
const STAGE = 30;
/** Ce qui est dessiné en une fois : nombre d'objets, et nombre de triangles. */
const CROWD = 48;
const WEIGHT = 400_000;

type Actor = THREE.Object3D & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[]; count?: number; isInstancedMesh?: boolean; isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean };

/** Ce qui a déjà été répété, avec la forme et les matières du moment. */
const played = new WeakMap<THREE.Object3D, string>();
const role = (o: Actor): string => `${o.geometry?.id ?? 0}:${(Array.isArray(o.material) ? o.material : [o.material]).map((m) => (m ? `${m.id}v${m.version}` : '')).join()}`;
const pause = (ms: number): Promise<void> => new Promise((f) => setTimeout(f, ms));
const nothing = (): void => undefined;

/**
 * Répétition générale, derrière l'écran de chargement : tout ce que la ville peut montrer est dessiné une fois, en tout petit. La carte graphique reçoit
 * alors les formes et les images, et prépare ses programmes, une fois pour toutes. Sans cela, elle le faisait la première fois qu'un quartier, un arbre ou
 * une voiture entrait dans l'image, en pleine course : autant d'à-coups, longs surtout sous Windows, où chaque forme est en plus convertie.
 * @param o.root seulement cette partie de la scène. @param o.skip ce qui ne se voit pas d'ici (la ville vue du garage, le garage vu de la rue).
 * @param o.most secondes, au plus. @param tell part faite (0 à 1).
 */
export async function rehearse(r: THREE.WebGLRenderer, pipe: Pipeline, scene: THREE.Scene, from: THREE.PerspectiveCamera, o: { root?: THREE.Object3D; skip?: readonly THREE.Object3D[]; most?: number }, tell: (k: number) => void): Promise<number> {
  const { root = scene, skip = [], most = 14 } = o;
  const cast: Actor[] = [];
  const walk = (q: THREE.Object3D): void => {
    if (skip.includes(q)) return;
    const a = q as Actor;
    // un quartier découpé ne se dessine plus lui-même : ses morceaux répètent pour lui
    if ((a.isMesh || a.isPoints || a.isLine || a.isSprite) && a.material && !a.userData.hollow && (a.geometry?.getAttribute('position')?.count ?? 0) > 0 && played.get(q) !== role(a)) cast.push(a);
    for (const c of q.children) walk(c);
  };
  walk(root);
  if (!cast.length) return 0;

  // mêmes lumières qu'en jeu : leur nombre fait partie de la recette de chaque matière. Une lampe éteinte avec son décor ne doit pas s'allumer ici
  const lamps: THREE.Object3D[] = [];
  const off: { o: THREE.Object3D; mask: number }[] = [];
  scene.traverseVisible((q) => (q as THREE.Light).isLight && lamps.push(q));
  scene.traverse((q) => {
    if (!(q as THREE.Light).isLight || lamps.includes(q)) return;
    off.push({ o: q, mask: q.layers.mask });
    q.layers.mask = 0;
  });
  const gl = r.getContext() as WebGL2RenderingContext;
  const stage = pipe.sample(48);
  const cam = from.clone();
  cam.layers.set(STAGE);
  cam.updateMatrixWorld();
  const t0 = performance.now();
  const size = (a: Actor): number => ((a.geometry!.index?.count ?? a.geometry!.getAttribute('position').count) / 3) * (a.isInstancedMesh ? Math.max(1, Math.min(a.count ?? 1, 4)) : 1);
  let done = 0;
  try {
    // l'eau et les particules se dessinent à part : elles répètent à part
    for (const late of [false, true]) {
      const list = cast.filter((a) => late === ((a.layers.mask & 1) === 0 && (a.layers.mask & (1 << LATE)) !== 0));
      const lit = lamps.filter((l) => l.layers.mask & (late ? 1 << LATE : 1));
      for (let i = 0; i < list.length; ) {
        const group: Actor[] = [];
        for (let n = 0; i < list.length && group.length < CROWD && (n === 0 || n < WEIGHT); i++) {
          group.push(list[i]);
          n += size(list[i]);
        }
        play(r, scene, cam, stage, group, lit, lamps.filter((l) => !lit.includes(l)));
        for (const a of group) played.set(a, role(a));
        done += group.length;
        await settled(gl);
        tell(done / cast.length);
        if (performance.now() - t0 > most * 1000) return done;
      }
    }
  } finally {
    for (const { o: q, mask } of off) q.layers.mask = mask;
    r.setRenderTarget(null);
    stage.dispose();
  }
  return done;
}

/** Dessine ces objets, et eux seuls, où qu'ils soient et même s'ils sont cachés. Tout est remis en place ensuite. */
function play(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, stage: THREE.WebGLRenderTarget, group: readonly Actor[], lit: readonly THREE.Object3D[], dim: readonly THREE.Object3D[]): void {
  const undo: (() => void)[] = [];
  const set = <T extends object, K extends keyof T>(o: T, k: K, v: T[K]): void => {
    const had = Object.prototype.hasOwnProperty.call(o, k);
    const was = o[k];
    undo.push(() => (had ? (o[k] = was) : delete o[k]));
    o[k] = v;
  };
  const mask = (o: THREE.Object3D, m: number): void => {
    const was = o.layers.mask;
    undo.push(() => (o.layers.mask = was));
    o.layers.mask = m;
  };
  try {
    for (const l of lit) mask(l, l.layers.mask | (1 << STAGE));
    for (const l of dim) mask(l, l.layers.mask & ~(1 << STAGE));
    for (const a of group) {
      mask(a, 1 << STAGE);
      if (a.frustumCulled) set(a, 'frustumCulled', false);
      if (a.isInstancedMesh && !a.count) set(a, 'count', 1);
      if (Object.prototype.hasOwnProperty.call(a, 'onBeforeRender')) set(a, 'onBeforeRender', nothing);
      if (Object.prototype.hasOwnProperty.call(a, 'onAfterRender')) set(a, 'onAfterRender', nothing);
      for (let o: THREE.Object3D | null = a; o && o !== scene; o = o.parent) if (!o.visible) set(o, 'visible', true);
    }
    set(scene, 'background', null);
    r.setRenderTarget(stage);
    r.render(scene, cam);
  } finally {
    while (undo.length) undo.pop()!();
  }
}

/** La carte graphique a fini ce qu'on lui a donné. La page reste vivante pendant ce temps. */
async function settled(gl: WebGL2RenderingContext): Promise<void> {
  const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  if (!s) return pause(0);
  for (const t0 = performance.now(); performance.now() - t0 < 5000; ) {
    await pause(0);
    const k = gl.clientWaitSync(s, 0, 0);
    if (k !== gl.TIMEOUT_EXPIRED) break;
  }
  gl.deleteSync(s);
}
