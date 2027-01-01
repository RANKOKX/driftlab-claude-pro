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
  /** Le même écran, agrandi devant le joueur, et sa partie basse ; `null` s'ils ne sont pas montrés. */
  big: () => readonly [HTMLCanvasElement | null, HTMLCanvasElement | null];
  /** Un appui vient d'être pris : l'écran est à redessiner. */
  pressed: () => void;
}
interface Spot {
  u: number;
  v: number;
  lower: boolean;
  /** L'écran agrandi, et non celui du tableau de bord. */
  big: boolean;
}
const FOLLOW = ['pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mousemove', 'mouseup', 'click'] as const;

/**
 * Appuis sur l'écran de la voiture. Les options se servent d'abord. Un appui sur une page du jeu lui revient : tel quel si elle est à sa place, sinon déplacé
 * là où elle aurait été, pour que ses boutons répondent où qu'on les montre. À installer avant l'écran du jeu, pour voir passer chaque appui le premier.
 */
export function touchDeck(o: Reach): void {
  const ray = new THREE.Raycaster();
  const at = new THREE.Vector2();
  const hits: THREE.Intersection[] = [];
  const spot = new THREE.Vector3();
  const aim = (e: PointerEvent): Spot | null => {
    for (const [i, big] of o.big().entries())
      if (big && e.target === big) {
        const r = big.getBoundingClientRect();
        return { u: (e.clientX - r.left) / r.width, v: (e.clientY - r.top) / r.height, lower: i === 1, big: true };
      }
    if (e.target !== o.canvas || !o.near()) return null;
    const r = o.canvas.getBoundingClientRect();
    ray.setFromCamera(at.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), o.camera);
    for (const [i, pane] of o.panes().entries()) {
      if (!pane.visible) continue;
      hits.length = 0;
      pane.raycast(ray, hits);
      const uv = hits[0]?.uv;
      if (uv) return { u: uv.x, v: 1 - uv.y, lower: i === 1, big: false };
    }
    return null;
  };
  /** Où est ce point de l'écran de la voiture, sur la page du navigateur ? */
  const place = (u: number, v: number, big: boolean): [number, number] => {
    const pane = o.big()[0];
    if (big && pane) {
      const r = pane.getBoundingClientRect();
      return [r.left + u * r.width, r.top + v * r.height];
    }
    const r = o.canvas.getBoundingClientRect();
    o.panes()[0].localToWorld(spot.set(u - 0.5, 0.5 - v, 0)).project(o.camera);
    return [r.left + ((spot.x + 1) / 2) * r.width, r.top + ((1 - spot.y) / 2) * r.height];
  };

  /** Appui en cours qui n'est pas pour le jeu, ou qui lui est rendu ailleurs. Les autres doigts restent à lui. */
  let mine: { id: number; on: EventTarget | null; since: number; shift: [number, number] | null } | null = null;
  const sent = new WeakSet<Event>();
  const keep = (e: Event): void => {
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  };
  /** Le même geste, un peu plus loin. */
  const again = (e: MouseEvent, [dx, dy]: readonly [number, number]): void => {
    const q = e as PointerEvent;
    const same = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      detail: e.detail,
      screenX: e.screenX + dx,
      screenY: e.screenY + dy,
      clientX: e.clientX + dx,
      clientY: e.clientY + dy,
      button: e.button,
      buttons: e.buttons,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
    };
    const pointer = e.type.startsWith('pointer');
    const copy = pointer ? new PointerEvent(e.type, { ...same, pointerId: q.pointerId, pointerType: q.pointerType, isPrimary: q.isPrimary, pressure: q.pressure, width: q.width, height: q.height }) : new MouseEvent(e.type, same);
    sent.add(copy);
    (e.target ?? o.canvas).dispatchEvent(copy);
    // ce que le jeu a demandé pour le sien vaut pour le vrai
    if (copy.defaultPrevented && e.cancelable) e.preventDefault();
  };

  window.addEventListener(
    'pointerdown',
    (e) => {
      if (sent.has(e)) return;
      if (mine?.id === e.pointerId) mine = null;
      if (e.button > 0) return;
      const p = aim(e);
      const to = p && o.deck.press(p.u, p.v, p.lower);
      if (!p || !to) return;
      if (to === true) {
        mine = { id: e.pointerId, on: e.target, since: performance.now(), shift: null };
        keep(e);
      } else {
        const [x, y] = place(to.u, to.v, p.big);
        const shift: [number, number] = [x - e.clientX, y - e.clientY];
        mine = { id: e.pointerId, on: e.target, since: performance.now(), shift };
        e.stopImmediatePropagation();
        again(e, shift);
      }
      o.pressed();
    },
    true,
  );
  for (const type of FOLLOW)
    window.addEventListener(
      type,
      (e) => {
        if (!mine || sent.has(e)) return;
        const pointer = type.startsWith('pointer');
        if (pointer ? (e as PointerEvent).pointerId !== mine.id : e.target !== mine.on || performance.now() - mine.since > 1500) return;
        const { shift } = mine;
        if (!shift) keep(e);
        else {
          e.stopImmediatePropagation();
          again(e, shift);
        }
        if (type === 'click' || type === 'pointercancel') mine = null;
        else if (type === 'pointerup') {
          // le clic suit de peu ; passé ce délai, la souris est de nouveau au jeu
          const was = mine;
          window.setTimeout(() => mine === was && (mine = null), 350);
        }
      },
      true,
    );

  // nos boutons se cliquent : le pointeur le montre, comme il le fait déjà sur les pages du jeu
  let hand = false;
  window.addEventListener('pointermove', (e) => {
    if (sent.has(e) || e.pointerType !== 'mouse' || e.buttons) return;
    const p = aim(e);
    const over = !!p && !p.big && o.deck.over(p.u, p.v, p.lower);
    if (over || hand) o.canvas.style.cursor = over ? 'pointer' : '';
    hand = over;
  });
}
