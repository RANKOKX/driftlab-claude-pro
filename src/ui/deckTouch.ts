import * as THREE from 'three';
import type { Deck } from './deck';

export interface Reach {
  deck: Deck;
  canvas: HTMLCanvasElement;
  camera: THREE.Camera;
  /** L'écran de la voiture est à portée de main : vue du siège, aucun menu par-dessus. */
  near: () => boolean;
  /** Dalle des pages du jeu, et partie basse d'un écran vertical. */
  panes: () => readonly [THREE.Mesh, THREE.Mesh];
  /** Le même écran, agrandi devant le joueur ; `null` s'il est fermé. */
  big: () => HTMLCanvasElement | null;
  /** Un appui vient d'être pris : l'écran est à redessiner. */
  pressed: () => void;
}

/**
 * Appuis sur l'écran de la voiture : les options se servent d'abord, le reste va aux pages du jeu comme avant. À installer avant l'écran du jeu, pour voir
 * passer chaque appui le premier.
 */
export function touchDeck(o: Reach): void {
  const ray = new THREE.Raycaster();
  const at = new THREE.Vector2();
  const hits: THREE.Intersection[] = [];
  const aim = (e: PointerEvent): { u: number; v: number; lower: boolean } | null => {
    const big = o.big();
    if (big && e.target === big) {
      const r = big.getBoundingClientRect();
      return { u: (e.clientX - r.left) / r.width, v: (e.clientY - r.top) / r.height, lower: false };
    }
    if (e.target !== o.canvas || !o.near()) return null;
    const r = o.canvas.getBoundingClientRect();
    ray.setFromCamera(at.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), o.camera);
    for (const [i, pane] of o.panes().entries()) {
      if (!pane.visible) continue;
      hits.length = 0;
      pane.raycast(ray, hits);
      const uv = hits[0]?.uv;
      if (uv) return { u: uv.x, v: 1 - uv.y, lower: i === 1 };
    }
    return null;
  };

  /** Appui pris par les options : le jeu ne doit voir ni son début, ni sa fin. Les autres doigts restent à lui. */
  let mine: { id: number; on: EventTarget | null; since: number } | null = null;
  const keep = (e: Event): void => {
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  };
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (mine?.id === e.pointerId) mine = null;
      if (e.button > 0) return;
      const p = aim(e);
      if (!p || !o.deck.press(p.u, p.v, p.lower)) return;
      mine = { id: e.pointerId, on: e.target, since: performance.now() };
      keep(e);
      o.pressed();
    },
    true,
  );
  for (const type of ['pointerup', 'mousedown', 'mouseup', 'click'] as const)
    window.addEventListener(
      type,
      (e) => {
        if (!mine || (type === 'pointerup' ? (e as PointerEvent).pointerId !== mine.id : e.target !== mine.on || performance.now() - mine.since > 900)) return;
        keep(e);
        if (type === 'click') mine = null;
      },
      true,
    );

  // la partie basse se clique aussi : le pointeur le montre, comme il le fait déjà sur les pages du jeu
  let hand = false;
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons) return;
    const over = !!aim(e)?.lower;
    if (over || hand) o.canvas.style.cursor = over ? 'pointer' : '';
    hand = over;
  });
}
