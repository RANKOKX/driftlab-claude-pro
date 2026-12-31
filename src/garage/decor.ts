import * as THREE from 'three';

/** Décor du garage : tout se choisit, et suit le joueur dans sa sauvegarde. */
export interface Decor {
  floor: string;
  wall: string;
  accent: string;
  light: string;
  /** Nom écrit au néon sur le mur du fond. */
  name: string;
}
export const DECOR: Decor = { floor: 'beton', wall: 'gris', accent: 'ambre', light: 'neutre', name: 'DRIFTLAB' };

export const FLOORS = [
  { id: 'beton', name: 'Béton ciré', swatch: '#5b6066' },
  { id: 'damier', name: 'Damier', swatch: 'repeating-conic-gradient(#e8e8e4 0 25%,#1a1c1f 0 50%) 0 0/16px 16px' },
  { id: 'epoxy', name: 'Époxy clair', swatch: '#b9bfc4' },
  { id: 'rouge', name: 'Époxy rouge', swatch: '#8f1b1b' },
  { id: 'bleu', name: 'Époxy bleu nuit', swatch: '#1c2f55' },
  { id: 'hexa', name: 'Hexagones', swatch: 'linear-gradient(135deg,#2a2f35 50%,#3d444c 50%)' },
  { id: 'bois', name: 'Parquet', swatch: 'repeating-linear-gradient(90deg,#8a5a34 0 7px,#75492a 7px 14px)' },
  { id: 'pierre', name: 'Dalles noires', swatch: '#1d2023' },
] as const;
export const WALLS = [
  { id: 'gris', name: 'Gris atelier', hex: 0x8d949c },
  { id: 'blanc', name: 'Blanc', hex: 0xe8ebee },
  { id: 'noir', name: 'Noir mat', hex: 0x23262a },
  { id: 'bleu', name: 'Bleu nuit', hex: 0x2b4675 },
  { id: 'rouge', name: 'Rouge course', hex: 0x9c2622 },
  { id: 'vert', name: 'Vert anglais', hex: 0x2a5a42 },
  { id: 'sable', name: 'Sable', hex: 0xcbb48f },
  { id: 'violet', name: 'Violet', hex: 0x5a3f8a },
] as const;
export const ACCENTS = [
  { id: 'ambre', name: 'Ambre', hex: 0xffb020 },
  { id: 'blanc', name: 'Blanc', hex: 0xf4f6ff },
  { id: 'rouge', name: 'Rouge', hex: 0xff2a1c },
  { id: 'bleu', name: 'Bleu', hex: 0x2a7bff },
  { id: 'cyan', name: 'Cyan', hex: 0x1ff0ff },
  { id: 'vert', name: 'Vert', hex: 0x2cff7a },
  { id: 'violet', name: 'Violet', hex: 0xa03cff },
  { id: 'rose', name: 'Rose', hex: 0xff3f9f },
  { id: 'arcenciel', name: 'Arc-en-ciel', hex: 0xffffff },
] as const;
export const LIGHTS = [
  { id: 'neutre', name: 'Neutre', hex: 0xfffaf4 },
  { id: 'chaud', name: 'Chaude', hex: 0xffdfb8 },
  { id: 'froid', name: 'Froide', hex: 0xdcebff },
  { id: 'bleue', name: 'Bleutée', hex: 0xa9c8ff },
  { id: 'rosee', name: 'Rosée', hex: 0xffc9dd },
] as const;

const C = new THREE.Color();
/** Couleur d'ambiance ; l'arc-en-ciel tourne lentement. */
export function accentColor(id: string, t: number): THREE.Color {
  if (id === 'arcenciel') return C.setHSL((t * 0.05) % 1, 1, 0.55);
  return C.setHex((ACCENTS.find((a) => a.id === id) ?? ACCENTS[0]).hex);
}

/** Dessin d'un sol, sur 4 m de côté. */
export function floorCanvas(id: string): HTMLCanvasElement {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const fill = (color: string, x = 0, y = 0, w = S, h = S): void => {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  };
  if (id === 'damier') {
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) fill((i + j) % 2 ? '#1a1c1f' : '#c9c9c4', (i * S) / 8, (j * S) / 8, S / 8, S / 8);
  } else if (id === 'bois') {
    let n = 7;
    for (let j = 0; j < 16; j++)
      for (let i = -1; i < 3; i++) {
        n = (n * 16807) % 2147483647;
        const l = 26 + (n % 10);
        const [x, y] = [i * 512 + ((j * 197) % 512), (j * S) / 16];
        fill(`hsl(27,${38 + (n % 8)}%,${l}%)`, x, y, 510, S / 16 - 2);
        for (let q = 0; q < 7; q++) fill(`rgba(20,10,4,${0.05 + 0.02 * (q % 3)})`, x, y + 5 + q * 8 + (n % 5), 510, 1.5);
      }
  } else if (id === 'hexa') {
    fill('#23272c');
    const a = S / 12;
    const w = a * Math.sqrt(3);
    for (let j = -1; j < 10; j++)
      for (let i = -1; i < 9; i++) {
        const [x, y] = [(i + (j % 2 ? 0.5 : 0)) * (S / Math.round(S / w)), j * (S / 8)];
        g.beginPath();
        for (let q = 0; q < 6; q++) g.lineTo(x + Math.cos(Math.PI / 6 + (q * Math.PI) / 3) * a * 0.95, y + Math.sin(Math.PI / 6 + (q * Math.PI) / 3) * a * 0.95);
        g.closePath();
        g.fillStyle = (i * 7 + j * 5) % 4 === 0 ? '#4a525b' : '#343a41';
        g.fill();
      }
  } else if (id === 'pierre') {
    fill('#101214');
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) fill(['#1b1e21', '#1f2225', '#181b1e'][(i * 3 + j * 5) % 3], (i * S) / 4 + 3, (j * S) / 4 + 3, S / 4 - 6, S / 4 - 6);
  } else {
    fill({ epoxy: '#a9b0b5', rouge: '#7d1716', bleu: '#1a2c50' }[id] ?? '#5b6066');
  }
  // grain léger, pour que la lumière accroche
  let n = 11;
  for (let k = 0; k < 9000; k++) {
    n = (n * 16807) % 2147483647;
    const x = n % S;
    n = (n * 16807) % 2147483647;
    fill(n % 2 ? 'rgba(255,255,255,.025)' : 'rgba(0,0,0,.05)', x, n % S, 2 + (n % 3), 2);
  }
  return c;
}
