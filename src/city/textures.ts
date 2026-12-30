import * as THREE from 'three';
import { seeded } from './layout';

type C2 = CanvasRenderingContext2D;

function canvas(w: number, h: number): { c: HTMLCanvasElement; g: C2 } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d', { willReadFrequently: true })! };
}

/** Empile des dessins de même taille en une texture à étages : toute la ville peut alors partager une seule matière. */
function stack(layers: HTMLCanvasElement[], size: number, aniso: number): THREE.DataArrayTexture {
  const data = new Uint8Array(size * size * 4 * layers.length);
  layers.forEach((c, i) => {
    const px = c.getContext('2d')!.getImageData(0, 0, size, size).data;
    // la première ligne d'une texture est en bas
    for (let y = 0; y < size; y++) data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), (i * size + y) * size * 4);
  });
  const t = new THREE.DataArrayTexture(data, size, size, layers.length);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

const grey = (v: number, a = 1): string => `rgba(${v},${v},${v},${a})`;

/** Salissures : coulures sous les appuis et grain général, pour que les murs ne soient pas en plastique. */
function weather(g: C2, S: number, rnd: () => number, k: number): void {
  for (let i = 0; i < 2600 * k; i++) {
    g.fillStyle = grey(rnd() < 0.5 ? 0 : 255, 0.02 + 0.03 * rnd());
    g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  for (let i = 0; i < 16 * k; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const l = 30 + rnd() * 110;
    const q = g.createLinearGradient(0, y, 0, y + l);
    q.addColorStop(0, grey(20, 0.1));
    q.addColorStop(1, grey(20, 0));
    g.fillStyle = q;
    g.fillRect(x, y, 2 + rnd() * 9, l);
  }
}

/** Le vitrage est découpé dans l'alpha : là où il vaut 0, le nuanceur peint une vraie pièce derrière la vitre. */
function glass(g: C2, x: number, y: number, w: number, h: number): void {
  g.clearRect(x, y, w, h);
}
function frame(g: C2, x: number, y: number, w: number, h: number, t: number, color: string, bars: [number, number] = [1, 0]): void {
  // ombre de l'embrasure, vitre, puis menuiserie
  g.fillStyle = grey(12, 0.45);
  g.fillRect(x - 5, y - 5, w + 10, 5);
  g.fillRect(x - 5, y, 5, h);
  g.fillStyle = grey(255, 0.22);
  g.fillRect(x - 6, y + h, w + 12, 7);
  g.fillStyle = grey(0, 0.28);
  g.fillRect(x - 6, y + h + 7, w + 12, 4);
  glass(g, x, y, w, h);
  g.fillStyle = color;
  g.fillRect(x, y, w, t);
  g.fillRect(x, y + h - t, w, t);
  g.fillRect(x, y, t, h);
  g.fillRect(x + w - t, y, t, h);
  for (let i = 1; i <= bars[0]; i++) g.fillRect(x + (w * i) / (bars[0] + 1) - t / 2, y, t, h);
  for (let i = 1; i <= bars[1]; i++) g.fillRect(x, y + (h * i) / (bars[1] + 1) - t / 2, w, t);
}

export const CELL = 2; // travées par image, en largeur comme en hauteur

/**
 * Façades : chaque image montre 2 travées sur 2 étages, en teinte neutre (la couleur du bâtiment la multiplie). L'alpha dit où est le verre.
 */
export function facadeTextures(aniso: number, S = 512): THREE.DataArrayTexture {
  const rnd = seeded(4242);
  const H = S / 2;
  const each = (g: C2, f: (x: number, y: number, k: number) => void): void => {
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) f(i * H, j * H, 2 * j + i);
  };
  const make = (draw: (g: C2) => void, dirt = 1): HTMLCanvasElement => {
    const { c, g } = canvas(S, S);
    draw(g);
    // les salissures ne doivent pas reboucher les vitres
    const mask = g.getImageData(0, 0, S, S);
    if (dirt) weather(g, S, rnd, dirt);
    const px = g.getImageData(0, 0, S, S);
    for (let i = 3; i < px.data.length; i += 4) {
      px.data[i] = mask.data[i];
      if (mask.data[i] === 0) px.data[i - 1] = px.data[i - 2] = px.data[i - 3] = 128;
    }
    g.putImageData(px, 0, 0);
    return c;
  };
  const wall = (g: C2, v: number): void => {
    g.fillStyle = grey(v);
    g.fillRect(0, 0, S, S);
  };
  const curtain = (spandrel: string, mullion: string, sill: number, vertical: number): ((g: C2) => void) => (g) => {
    wall(g, 90);
    each(g, (x, y) => {
      glass(g, x, y, H, H - sill);
      g.fillStyle = spandrel;
      g.fillRect(x, y + H - sill, H, sill);
      g.fillStyle = mullion;
      for (let k = 0; k < vertical; k++) g.fillRect(x + (H * k) / vertical, y, 6, H);
      g.fillRect(x, y, H, 5);
      g.fillRect(x, y + H - sill - 3, H, 5);
      g.fillStyle = grey(255, 0.12);
      for (let k = 0; k < vertical; k++) g.fillRect(x + (H * k) / vertical + 6, y, 2, H);
    });
  };
  const brickwork = (g: C2, tone: number): void => {
    wall(g, tone);
    const bh = 10;
    const bw = 26;
    for (let y = 0, r = 0; y < S; y += bh, r++)
      for (let x = -bw; x < S; x += bw) {
        g.fillStyle = grey(tone - 34 + rnd() * 62);
        g.fillRect(x + (r % 2 ? bw / 2 : 0) + 1, y + 1, bw - 2, bh - 2);
      }
  };
  const panels = (g: C2, tone: number, w: number, h: number): void => {
    wall(g, tone);
    g.fillStyle = grey(0, 0.2);
    for (let x = 0; x < S; x += w) g.fillRect(x, 0, 2, S);
    for (let y = 0; y < S; y += h) g.fillRect(0, y, S, 2);
    g.fillStyle = grey(255, 0.14);
    for (let x = 0; x < S; x += w) g.fillRect(x + 2, 0, 1, S);
  };
  const shop = (g: C2): void => {
    wall(g, 205);
    each(g, (x, y, k) => {
      g.fillStyle = grey(70);
      g.fillRect(x, y + H - 26, H, 26); // soubassement
      if (k % 2 === 0) {
        frame(g, x + 14, y + 52, H - 26, H - 82, 6, grey(52), [1, 0]);
      } else {
        frame(g, x + 12, y + 52, H * 0.46, H - 82, 6, grey(52), [0, 0]);
        frame(g, x + H * 0.56, y + 40, H * 0.36, H - 42, 7, grey(40), [1, 0]);
        g.fillStyle = grey(200);
        g.fillRect(x + H * 0.56 + 38, y + H * 0.55, 4, 34);
      }
      // store en toile rayée
      for (let q = 0; q < 8; q++) {
        g.fillStyle = q % 2 ? grey(245) : grey(120);
        g.fillRect(x + (H / 8) * q, y + 16, H / 8, 34);
      }
      g.fillStyle = grey(0, 0.35);
      g.fillRect(x, y + 50, H, 7);
    });
  };
  const L: HTMLCanvasElement[] = [
    make(curtain('#5d7f92', '#8fa3ad', 46, 3), 0.2), // verre bleu
    make(curtain('#23272c', '#3a3f45', 38, 4), 0.2), // verre noir
    make((g) => {
      panels(g, 214, H / 2, H / 4);
      each(g, (x, y) => {
        frame(g, x + 34, y + 38, H - 68, H - 92, 6, grey(66), [1, 0]);
      });
    }),
    make((g) => {
      // art déco : piliers continus, allèges ornées
      wall(g, 222);
      each(g, (x, y) => {
        g.fillStyle = grey(168);
        g.fillRect(x + 44, y, H - 88, H);
        frame(g, x + 58, y + 26, H - 116, H - 96, 5, grey(70), [1, 1]);
        g.fillStyle = grey(140);
        g.fillRect(x + 56, y + H - 58, H - 112, 48);
        g.fillStyle = grey(212);
        for (let k = 0; k < 5; k++) g.fillRect(x + 64 + k * 26, y + H - 52, 12, 36);
        g.fillStyle = grey(255, 0.3);
        g.fillRect(x + 40, y, 4, H);
        g.fillStyle = grey(0, 0.25);
        g.fillRect(x + H - 44, y, 5, H);
      });
    }),
    make((g) => {
      brickwork(g, 190);
      each(g, (x, y) => {
        g.fillStyle = grey(226);
        g.fillRect(x + 42, y + 26, H - 84, 18); // linteau
        frame(g, x + 48, y + 44, H - 96, H - 98, 6, grey(48), [2, 2]);
      });
    }),
    make((g) => {
      wall(g, 232);
      each(g, (x, y, k) => {
        frame(g, x + 40, y + 60, H - (k % 2 ? 120 : 84), H - 128, 7, grey(238), [1, 0]);
        if (k % 2) {
          g.fillStyle = grey(196);
          g.fillRect(x + H - 60, y + H - 96, 40, 28);
          g.fillStyle = grey(110);
          for (let q = 0; q < 5; q++) g.fillRect(x + H - 57, y + H - 92 + q * 5, 34, 2);
        }
      });
    }, 1.4),
    make((g) => {
      panels(g, 186, H, H / 2);
      each(g, (x, y) => {
        frame(g, x + 10, y + 66, H - 20, H - 136, 6, grey(58), [3, 0]);
      });
    }, 1.6),
    make((g) => {
      // hôtel : loggias à garde-corps
      wall(g, 236);
      each(g, (x, y) => {
        g.fillStyle = grey(150);
        g.fillRect(x + 20, y + 28, H - 40, H - 48);
        frame(g, x + 28, y + 36, H - 56, H - 62, 6, grey(228), [2, 0]);
        g.fillStyle = grey(250);
        g.fillRect(x + 12, y + H - 88, H - 24, 8);
        g.fillRect(x + 12, y + H - 26, H - 24, 16);
        for (let q = 0; q < 17; q++) g.fillRect(x + 16 + q * 13.6, y + H - 82, 3, 58);
        g.fillStyle = grey(0, 0.3);
        g.fillRect(x + 12, y + H - 10, H - 24, 6);
      });
    }),
    make((g) => {
      // tôle ondulée
      wall(g, 205);
      for (let x = 0; x < S; x += 16) {
        const q = g.createLinearGradient(x, 0, x + 16, 0);
        q.addColorStop(0, grey(166));
        q.addColorStop(0.5, grey(236));
        q.addColorStop(1, grey(166));
        g.fillStyle = q;
        g.fillRect(x, 0, 16, S);
      }
      g.fillStyle = grey(60, 0.5);
      for (const y of [0, H]) g.fillRect(0, y, S, 3);
      each(g, (x, y, k) => {
        if (k === 1) frame(g, x + 26, y + 40, H - 52, 62, 5, grey(80), [3, 0]);
      });
    }, 2.4),
    make((g) => {
      // maison : enduit clair, fenêtre à volets
      wall(g, 236);
      each(g, (x, y, k) => {
        if (k % 2 === 0) {
          frame(g, x + 66, y + 74, H - 132, H - 146, 8, grey(250), [1, 1]);
          for (const q of [x + 34, x + H - 62]) {
            g.fillStyle = grey(118);
            g.fillRect(q, y + 70, 28, H - 138);
            g.fillStyle = grey(88);
            for (let r = 0; r < 13; r++) g.fillRect(q + 3, y + 76 + r * 9, 22, 3);
          }
        } else {
          g.fillStyle = grey(250);
          g.fillRect(x + 78, y + 60, H - 156, H - 60);
          g.fillStyle = grey(104);
          g.fillRect(x + 86, y + 68, H - 172, H - 68);
          g.fillStyle = grey(76);
          g.fillRect(x + 96, y + 80, H - 192, 62);
          g.fillRect(x + 96, y + 154, H - 192, 74);
        }
      });
    }, 0.8),
    make(shop, 0.7),
    make((g) => {
      // hall d'immeuble : grandes baies, pierre polie
      panels(g, 196, H, H);
      each(g, (x, y) => {
        g.fillStyle = grey(110);
        g.fillRect(x, y, 26, H);
        frame(g, x + 32, y + 26, H - 38, H - 30, 6, grey(38), [2, 1]);
        g.fillStyle = grey(72);
        g.fillRect(x, y + 4, H, 14);
      });
    }, 0.5),
    make((g) => {
      // portes sectionnelles
      wall(g, 220);
      each(g, (x, y) => {
        g.fillStyle = grey(90);
        g.fillRect(x + 14, y + 34, H - 28, H - 34);
        for (let q = 0; q < 6; q++) {
          g.fillStyle = grey(206 + (q % 2) * 14);
          g.fillRect(x + 20, y + 40 + q * 36, H - 40, 33);
        }
        for (let q = 0; q < 4; q++) glass(g, x + 34 + q * 49, y + 82, 36, 20);
      });
    }, 1),
    make((g) => panels(g, 200, H, H), 2), // mur nu
    make((g) => {
      // clins de bois horizontaux
      wall(g, 238);
      for (let y = 0; y < S; y += 14) {
        g.fillStyle = grey(0, 0.22);
        g.fillRect(0, y, S, 2);
        g.fillStyle = grey(255, 0.25);
        g.fillRect(0, y + 2, S, 2);
      }
      each(g, (x, y, k) => {
        if (k % 2 === 0) frame(g, x + 60, y + 66, H - 120, H - 136, 9, grey(252), [1, 2]);
        else {
          g.fillStyle = grey(252);
          g.fillRect(x + 76, y + 52, H - 152, H - 52);
          g.fillStyle = grey(66);
          g.fillRect(x + 86, y + 62, H - 172, H - 62);
          glass(g, x + 100, y + 76, H - 200, 56);
        }
      });
    }, 0.8),
    make(curtain('#4c6b5f', '#7d9489', 30, 2), 0.2), // verre vert
    make((g) => {
      // tuiles canal : rangs qui se recouvrent
      wall(g, 180);
      const tw = 32;
      const th = 32;
      for (let y = 0, r = 0; y < S; y += th, r++)
        for (let x = 0; x < S; x += tw) {
          const v = 168 + rnd() * 64;
          const q = g.createLinearGradient(x, 0, x + tw, 0);
          q.addColorStop(0, grey(v * 0.55));
          q.addColorStop(0.45, grey(v));
          q.addColorStop(1, grey(v * 0.5));
          g.fillStyle = q;
          g.fillRect(x, y, tw, th);
          g.fillStyle = grey(0, 0.35);
          g.fillRect(x, y + th - 5, tw, 5);
        }
    }, 0.6),
    make((g) => {
      // toit plat : gravier, lés de bitume, flaques séchées
      wall(g, 150);
      for (let i = 0; i < 15000; i++) {
        g.fillStyle = grey(90 + rnd() * 130, 0.35);
        g.fillRect(rnd() * S, rnd() * S, 2, 2);
      }
      g.fillStyle = grey(60, 0.5);
      for (let y = 0; y < S; y += 128) g.fillRect(0, y, S, 5);
      for (let k = 0; k < 7; k++) {
        const x = rnd() * S;
        const y = rnd() * S;
        const q = g.createRadialGradient(x, y, 0, x, y, 60);
        q.addColorStop(0, grey(70, 0.4));
        q.addColorStop(1, grey(70, 0));
        g.fillStyle = q;
        g.fillRect(0, 0, S, S);
      }
    }, 1.5),
    make((g) => {
      // tôle ondulée nue : conteneurs, toits d'ateliers
      wall(g, 210);
      for (let x = 0; x < S; x += 32) {
        const q = g.createLinearGradient(x, 0, x + 32, 0);
        q.addColorStop(0, grey(150));
        q.addColorStop(0.3, grey(238));
        q.addColorStop(0.6, grey(232));
        q.addColorStop(1, grey(146));
        g.fillStyle = q;
        g.fillRect(x, 0, 32, S);
      }
      g.fillStyle = grey(60, 0.35);
      for (const y of [0, H]) g.fillRect(0, y, S, 4);
    }, 1.6),
  ];
  return stack(L, S, aniso);
}

/** Sols : asphalte, trottoir, herbe, sable, terre, pavés, béton coulé, bois. L'alpha porte le relief fin. */
export const SOL = { asphalte: 0, trottoir: 1, herbe: 2, sable: 3, terre: 4, paves: 5, beton: 6, bois: 7 } as const;

export function groundTextures(aniso: number, S = 1024): THREE.DataArrayTexture {
  const rnd = seeded(99);
  /** Bruit de valeur périodique, plusieurs octaves. */
  const noise = (cells: number, oct: number, seed: number): Float32Array => {
    const out = new Float32Array(S * S);
    let amp = 0.5;
    let n = cells;
    const r = seeded(seed);
    for (let o = 0; o < oct; o++) {
      const g = new Float32Array(n * n).map(() => r());
      for (let y = 0; y < S; y++) {
        const v = (y / S) * n;
        const j = Math.floor(v);
        const fv = v - j;
        const b = fv * fv * (3 - 2 * fv);
        for (let x = 0; x < S; x++) {
          const u = (x / S) * n;
          const i = Math.floor(u);
          const fu = u - i;
          const a = fu * fu * (3 - 2 * fu);
          const i1 = (i + 1) % n;
          const j1 = (j + 1) % n;
          out[y * S + x] += amp * ((g[j * n + i] * (1 - a) + g[j * n + i1] * a) * (1 - b) + (g[j1 * n + i] * (1 - a) + g[j1 * n + i1] * a) * b);
        }
      }
      amp *= 0.5;
      n *= 2;
    }
    return out;
  };
  const fine = noise(256, 2, 5);
  const mid = noise(24, 4, 6);
  const wide = noise(5, 4, 7);
  const paint = (f: (i: number, x: number, y: number) => [number, number, number, number], over?: (g: C2) => void): HTMLCanvasElement => {
    const { c, g } = canvas(S, S);
    const im = g.createImageData(S, S);
    for (let i = 0; i < S * S; i++) {
      const [r, v, b, h] = f(i, i % S, Math.floor(i / S));
      im.data[4 * i] = r;
      im.data[4 * i + 1] = v;
      im.data[4 * i + 2] = b;
      im.data[4 * i + 3] = Math.max(6, Math.min(255, h));
    }
    g.putImageData(im, 0, 0);
    if (!over) return c;
    // les tracés ajoutés foncent la couleur sans toucher au relief
    const keep = g.getImageData(0, 0, S, S);
    const t = canvas(S, S);
    t.g.fillStyle = '#fff';
    t.g.fillRect(0, 0, S, S);
    over(t.g);
    const m = t.g.getImageData(0, 0, S, S).data;
    for (let i = 0; i < S * S; i++) {
      const k = m[4 * i] / 255;
      for (let q = 0; q < 3; q++) keep.data[4 * i + q] *= k;
      keep.data[4 * i + 3] *= 0.4 + 0.6 * k;
    }
    g.putImageData(keep, 0, 0);
    return c;
  };
  const cracks = (g: C2, n: number, w: number, tone = 120): void => {
    for (let k = 0; k < n; k++) {
      let x = rnd() * S;
      let y = rnd() * S;
      let a = rnd() * 6.28;
      g.strokeStyle = grey(tone + rnd() * 60);
      g.lineWidth = w * (0.6 + rnd());
      g.beginPath();
      g.moveTo(x, y);
      for (let q = 0; q < 16; q++) {
        a += (rnd() - 0.5) * 1.1;
        x += Math.cos(a) * 16;
        y += Math.sin(a) * 16;
        g.lineTo(x, y);
      }
      g.stroke();
    }
  };
  const L: HTMLCanvasElement[] = [
    paint((i) => {
      // enrobé : gravillons clairs et sombres pris dans le bitume
      const s = fine[i];
      const v = 84 + 24 * (mid[i] - 0.5) + (s > 0.56 ? 34 * (s - 0.5) * 4 : s < 0.32 ? -22 : 0) + rnd() * 12;
      return [v * 1.03, v, v * 0.95, 70 + 260 * (s - 0.3)];
    }, (g) => cracks(g, 4, 0.8, 150)),
    paint(
      (i) => {
        const v = 172 + 34 * (mid[i] - 0.5) + 22 * (fine[i] - 0.5) + 16 * (wide[i] - 0.5);
        return [v, v * 0.985, v * 0.95, 150 + 120 * (fine[i] - 0.5)];
      },
      (g) => {
        // dalles de 1,5 m : quatre par image de 6 m
        g.fillStyle = grey(120);
        for (let k = 0; k < 4; k++) {
          g.fillRect((k * S) / 4, 0, 5, S);
          g.fillRect(0, (k * S) / 4, S, 5);
        }
        cracks(g, 5, 0.9, 140);
        for (let k = 0; k < 40; k++) {
          g.fillStyle = grey(150 + rnd() * 60, 0.5);
          g.beginPath();
          g.arc(rnd() * S, rnd() * S, 2 + rnd() * 5, 0, 7);
          g.fill();
        }
      },
    ),
    paint((i) => {
      const b = fine[i];
      const m = mid[i];
      const w = wide[i];
      return [76 + 58 * b + 46 * w, 86 + 62 * b + 14 * m, 44 + 34 * b + 8 * w, 60 + 190 * b];
    }),
    paint((i, x, y) => {
      const r = 6 * Math.sin((y / S) * Math.PI * 2 * 9 + 5 * mid[i] + (x / S) * Math.PI * 4);
      const v = fine[i] * 26 + r + 24 * (wide[i] - 0.5);
      return [214 + v * 0.8, 190 + v * 0.8, 146 + v * 0.7, 110 + 5 * r + 130 * (fine[i] - 0.4)];
    }),
    paint((i) => {
      const v = 60 * (mid[i] - 0.5) + 40 * (fine[i] - 0.5);
      const dry = Math.max(0, wide[i] - 0.45) * 2.2;
      return [150 + v + 26 * dry, 128 + v + 22 * dry, 88 + v * 0.8 + 4 * dry, 100 + 160 * (fine[i] - 0.3)];
    }),
    paint((i, x, y) => {
      // pavés en quinconce
      const bw = S / 16;
      const bh = S / 32;
      const row = Math.floor(y / bh);
      const u = (x + (row % 2 ? bw / 2 : 0)) % bw;
      const e = Math.min(u, bw - u, y % bh, bh - (y % bh));
      const id = Math.floor((x + (row % 2 ? bw / 2 : 0)) / bw) % 16;
      const tone = ((id * 73 + row * 151) % 47) - 23;
      const j = e < 2.2 ? 0.55 : 1;
      const v = (168 + tone + 24 * (fine[i] - 0.5)) * j;
      return [v * 1.03, v * 0.94, v * 0.84, e < 2.2 ? 40 : 150 + Math.min(e, 6) * 10];
    }),
    paint(
      (i) => {
        const v = 168 + 46 * (wide[i] - 0.5) + 26 * (mid[i] - 0.5) + 16 * (fine[i] - 0.5);
        return [v, v * 0.985, v * 0.95, 140 + 90 * (fine[i] - 0.5)];
      },
      (g) => {
        g.fillStyle = grey(140);
        g.fillRect(0, 0, 3, S);
        g.fillRect(0, 0, S, 3);
        cracks(g, 5, 0.9, 150);
        for (let k = 0; k < 9; k++) {
          const x = rnd() * S;
          const y = rnd() * S;
          const q = g.createRadialGradient(x, y, 0, x, y, 40 + rnd() * 90);
          q.addColorStop(0, grey(150, 0.3));
          q.addColorStop(1, grey(150, 0));
          g.fillStyle = q;
          g.fillRect(0, 0, S, S);
        }
      },
    ),
    paint((i, x, y) => {
      const pw = S / 12;
      const k = Math.floor(y / pw);
      const e = Math.min(y % pw, pw - (y % pw));
      const grain = 22 * Math.sin((x / S) * Math.PI * 2 * 3 + k * 2.1 + 9 * mid[((y * 4) % S) * S + x]);
      const v = (((k * 57) % 31) - 15 + grain * 0.6 + 26 * (fine[i] - 0.5)) * 0.9;
      const j = e < 3 ? 0.35 : 1;
      return [(158 + v) * j, (132 + v) * j, (100 + v) * j, e < 3 ? 30 : 160];
    }),
  ];
  return stack(L, S, aniso);
}

/** Enseignes inventées : 24 cases, 4 colonnes sur 6 rangées. */
export const SIGN_COLS = 4;
export const SIGN_ROWS = 6;
export function signTexture(aniso: number): THREE.CanvasTexture {
  const W = 2048;
  const H = 1536;
  const { c, g } = canvas(W, H);
  const cw = W / SIGN_COLS;
  const ch = H / SIGN_ROWS;
  const list: [string, string, string, string][] = [
    ['MOTEL SOLEIL', 'chambres libres', '#12161c', '#ff5d8f'],
    ['PNEUS DU PORT', 'montage en 20 min', '#f2c230', '#17191d'],
    ['TACOS LUPITA', 'ouvert tard', '#d9372b', '#fff4dc'],
    ['VOLT & FUEL', '24 h / 24', '#0f6b4f', '#f4fff9'],
    ['CAFÉ BRUME', 'torréfié ici', '#3b2a20', '#f5dfc0'],
    ['CINÉMA NOVA', 'ce soir : La Dérive', '#141018', '#ffd34d'],
    ['SURF CLUB', 'location, cours', '#1277a8', '#ffffff'],
    ['BOWLING 300', '16 pistes', '#5b1fa0', '#ffe66b'],
    ['ALBUM', 'disques et platines', '#111111', '#ff8a2a'],
    ['LAVERIE BULLE', 'libre-service', '#e9f4f7', '#1a6c86'],
    ['BANQUE DU LITTORAL', '', '#17304f', '#e8eef5'],
    ['BURGER ORBITE', 'à emporter', '#fff2d8', '#c8321f'],
    ['ARCADE NÉON', 'jeux, billard', '#0c0b1e', '#38f0d8'],
    ['GRANDE ROUE', 'tous les soirs', '#1c1033', '#ff6ad5'],
    ['JETÉE DU LARGE', '', '#0b2438', '#ffd873'],
    ['CENTRE-VILLE', 'sorties 4 et 5', '#0b6b3a', '#ffffff'],
    ['PLAGE · JETÉE', 'sortie 2', '#0b6b3a', '#ffffff'],
    ['PORT', 'sortie 1', '#0b6b3a', '#ffffff'],
    ['OBSERVATOIRE', 'par le chemin des Collines', '#0b6b3a', '#ffffff'],
    ['USINES · QUAI EST', 'sortie 6', '#0b6b3a', '#ffffff'],
    ['FLEURS D’ANGLE', 'bouquets du jour', '#f7d9e3', '#8c2650'],
    ['STUDIO 8', 'tatouage', '#101010', '#e23b3b'],
    ['PRESSING ÉCLAIR', 'prêt en 1 h', '#ffffff', '#1f5fd0'],
    ['DRIFTLAB', 'atelier et banc d’essai', '#14181f', '#ffb020'],
  ];
  list.forEach(([t, sub, bg, fg], k) => {
    const x = (k % SIGN_COLS) * cw;
    const y = Math.floor(k / SIGN_COLS) * ch;
    g.save();
    g.translate(x, y);
    g.fillStyle = bg;
    g.fillRect(0, 0, cw, ch);
    g.strokeStyle = fg;
    g.lineWidth = 7;
    g.globalAlpha = 0.9;
    g.beginPath();
    g.roundRect(14, 14, cw - 28, ch - 28, 16);
    g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let px = 86;
    do {
      g.font = `800 ${px}px "Arial Narrow", Arial, Helvetica, sans-serif`;
      px -= 3;
    } while (g.measureText(t).width > cw - 74 && px > 30);
    g.fillText(t, cw / 2, sub ? ch * 0.43 : ch * 0.52);
    if (sub) {
      g.font = '600 32px Arial, Helvetica, sans-serif';
      g.fillText(sub, cw / 2, ch * 0.75);
    }
    g.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}
