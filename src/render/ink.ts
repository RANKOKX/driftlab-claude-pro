import * as THREE from 'three';
import { Pass, blit, target } from './pipeline';

/**
 * Écrans de la voiture, carte, cadrans : le navigateur les dessine sur une toile, puis la confie à la carte graphique. Selon l'ordinateur, il garde cette
 * toile dans la carte (l'envoi est alors gratuit) ou doit d'abord la relire, et le jeu attend que la carte ait fini toute l'image en cours : jusqu'à dix
 * millisecondes perdues, trente fois par seconde au volant. La différence est mesurée une fois, carte occupée ; si l'envoi fait attendre, ces toiles sont
 * dessinées par le processeur, et plus rien n'est à relire.
 * @returns temps d'un écran (ms) : toile dans la carte, puis toile au processeur.
 */
export function chooseInk(r: THREE.WebGLRenderer): { card: number; core: number; soft: boolean } {
  const [W, H] = [1024, 352];
  const load = target(1024, 1024, { type: THREE.UnsignedByteType });
  const p = new Pass('uniform float uT; void main() { vec3 p = vec3(vUv, uT); for (int i = 0; i < 40; i++) p = fract(sin(p.yzx * 12.9898 + p * 3.1 + uT) * 43.58); o = vec4(p, 1.0); }', { uT: { value: 0 } });
  const show = new Pass('uniform sampler2D uMap; void main() { o = texture(uMap, vUv); }', { uMap: { value: null } });
  const small = target(8, 8, { type: THREE.UnsignedByteType });
  const px = new Uint8Array(4);
  const time = (soft: boolean): number => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const k = c.getContext('2d', soft ? { willReadFrequently: true } : undefined)!;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    show.u.uMap.value = t;
    const ms: number[] = [];
    for (let i = 0; i < 7; i++) {
      p.u.uT.value = i * 0.13;
      for (let n = 0; n < 6; n++) blit(r, p, load); // la carte a de quoi faire, comme en jeu
      const t0 = performance.now();
      paint(k, W, H, i);
      t.needsUpdate = true;
      blit(r, show, small);
      ms.push(performance.now() - t0);
      r.readRenderTargetPixels(small, 0, 0, 1, 1, px); // chaque essai repart d'une carte au repos
    }
    t.dispose();
    return ms.sort((a, b) => a - b)[3];
  };
  let out = { card: 0, core: 0, soft: false };
  try {
    const card = time(false);
    const core = time(true);
    out = { card, core, soft: card > core + 1 };
  } catch (err) {
    console.warn('[écrans] mesure impossible :', err);
  }
  r.setRenderTarget(null);
  for (const t of [load, small]) t.dispose();
  for (const q of [p, show]) q.material.dispose();
  if (out.soft) {
    // toutes les toiles de la page, pour qu'aucune n'ait à relire une autre
    const born = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, o?: object) => unknown;
    Reflect.set(HTMLCanvasElement.prototype, 'getContext', function (this: HTMLCanvasElement, kind: string, o?: object) {
      return born.call(this, kind, kind === '2d' ? { willReadFrequently: true, ...o } : o);
    });
  }
  return out;
}

/** Un écran de bord d'essai : fond, arcs, traits et chiffres, comme le vrai. */
function paint(k: CanvasRenderingContext2D, w: number, h: number, i: number): void {
  const g = k.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#10161c');
  g.addColorStop(1, '#050709');
  k.fillStyle = g;
  k.fillRect(0, 0, w, h);
  k.strokeStyle = '#8df5c4';
  for (let n = 0; n < 40; n++) {
    k.lineWidth = 1 + (n % 4);
    k.beginPath();
    k.arc(w * (n % 2 ? 0.25 : 0.75), h / 2, 30 + 3 * n, 0.1 * (n + i), 0.1 * (n + i) + 2);
    k.stroke();
  }
  k.fillStyle = '#fff';
  for (let n = 0; n < 14; n++) {
    k.font = `700 ${18 + 4 * n}px sans-serif`;
    k.fillText(String(i * 37 + n * 11), 20 + 70 * n, 60 + 20 * n);
  }
}
