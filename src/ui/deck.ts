import type { Vehicle } from '../sim/vehicle';
import { clamp } from '../sim/math';
import { FONT } from './cluster';

type C2 = CanvasRenderingContext2D;

/** Une option de la voiture, telle qu'elle se montre et se commande sur l'écran. */
export interface Tile {
  id: string;
  name: string;
  /** Dessin dans un carré de 24 sur 24. */
  sign: string;
  /** Ce qu'elle fait en ce moment, en deux ou trois mots. */
  state: string;
  on: boolean;
  act: () => void;
}
/** Ce que l'écran des options lit du reste du jeu. */
export interface DeckLink {
  tiles: () => Tile[];
  /** Carte autour de la voiture, pour la partie basse d'un écran vertical ; un appui dessus l'ouvre en grand. */
  map: (c: C2, w: number, h: number, v: Vehicle) => void;
  wide: () => void;
  /** Vue du pilote automatique ; `null` quand il ne conduit pas. */
  guide: () => ((c: C2, w: number, h: number) => void) | null;
}

interface Zone {
  x: number;
  y: number;
  w: number;
  h: number;
  act: () => void;
}
const INK = '#eef2f7';
const DIM = '#93a0b0';
const HOT = '#ffb020';

/** Pictogrammes des options, du même trait que ceux du jeu. */
export const SIGNS: Record<string, string> = {
  pilote: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M3.4 11l6.2.6M14.4 11.6l6.2-.6M12 14.5V21',
  regulateur: 'M4 17a8.5 8.5 0 1 1 16 0M12 14l4.5-5M12 14m-1.4 0a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0',
  limiteur: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 9h2.5v6M14 9h3v2.6h-3zM14 11.6V15h3',
  radar: 'M5 8h14v5H5zM7 16.5c3 1.6 7 1.6 10 0M5.5 19c4 2.3 9 2.3 13 0',
  'une-pedale': 'M9 3h6l1.5 13h-9zM8 20h8',
  'toit-ouvrant': 'M3 14l4-6h10l4 6M9.5 8v3.5h6V8M12.5 5.2L10 3m2.5 2.2L10 7.2',
  vitres: 'M4 17V11l5-6h11v12zM4 12h16M13 5v12',
  'tete-haute': 'M3 18l3-11h12l3 11M9 13h2.5v3.5M14 13h2v3.5h-2z',
  temoins: 'M4 12h2.5M8.5 12H11M13 12h2.5M17.5 12H20M4 8h16M4 16h16',
  insonorisation: 'M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9.5l5 5M20.5 9.5l-5 5',
  retour: 'M14.5 5.5L8 12l6.5 6.5',
};

/**
 * Options de la voiture sur son écran. Sur les pages du jeu, un bouton « Options » apparaît dans la page Voiture, à une place restée libre, et ouvre leur
 * page ; sur un écran vertical, elles sont en plus toujours visibles dans la partie basse, sous la carte. Seules celles choisies au garage y sont.
 */
export class Deck {
  /** La page des options est ouverte par-dessus celle du jeu. */
  open = false;
  /** Au garage, onglet Options : l'écran les montre même contact coupé, pour voir ce que l'on choisit. */
  preview = false;
  private zones: Zone[] = [];
  private low: Zone[] = [];
  private page = '';
  private readonly pages = new Set<string>();
  private spot: { x: number; y: number } | null = null;
  /** Depuis quand cette page est affichée (s) : sa place libre est cherchée une fois qu'elle a fini de s'installer. */
  private since = 0;
  private readonly eye = document.createElement('canvas');
  private readonly paths = new Map<string, Path2D>();

  constructor(private readonly link: DeckLink) {
    this.eye.width = 83;
    this.eye.height = 48;
  }

  /** L'écran montre quelque chose qui bouge. */
  get live(): boolean {
    return !!this.link.guide();
  }

  /** Appui sur l'écran. @param u @param v de 0 à 1, depuis le coin haut gauche. @param lower partie basse. @returns vrai si c'était pour les options. */
  press(u: number, v: number, lower: boolean): boolean {
    for (const z of lower ? this.low : this.zones)
      if (u >= z.x && u <= z.x + z.w && v >= z.y && v <= z.y + z.h) {
        z.act();
        return true;
      }
    return lower || this.open || this.preview;
  }

  /** Autre voiture : on repart de la page du jeu. */
  reset(): void {
    this.open = false;
    this.zones = this.low = [];
    this.spot = null;
  }

  /** Par-dessus la page que le jeu vient de dessiner. */
  paint(c: C2, page: string, power: number): void {
    this.zones = [];
    const tiles = power > 0.3 || this.preview ? this.link.tiles() : [];
    const now = performance.now() / 1000;
    if (page !== this.page) {
      this.page = page;
      this.pages.add(page);
      this.open = false;
      this.spot = null;
      this.since = now;
    }
    if (!tiles.length && !this.preview) return void (this.open = false);
    const { width: W, height: H } = c.canvas;
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.shadowBlur = 0;
    if (this.open || this.preview) this.full(c, W, H, tiles);
    else if (this.belongs(page) && now - this.since > 0.5) this.button(c, W, H, tiles.length);
    c.restore();
  }

  /** La page Voiture ; et toutes, si aucune ne porte ce nom dans cette version. */
  private belongs(page: string): boolean {
    const car = /voi|v[eé]hic/i;
    return car.test(page) || (this.pages.size > 3 && ![...this.pages].some((p) => car.test(p)));
  }

  private button(c: C2, W: number, H: number, n: number): void {
    const [w, h] = [0.235 * W, 0.115 * H];
    const { x, y } = (this.spot ??= this.clear(c, W, H, w, h));
    this.plate(c, x, y, w, h, 0.5 * h, HOT);
    c.fillStyle = '#14181f';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 ${Math.round(0.46 * h)}px ${FONT}`;
    c.fillText(`Options (${n})`, x + w / 2, y + h / 2 + 1);
    this.zones.push({ x: x / W, y: y / H, w: w / W, h: h / H, act: () => (this.open = true) });
  }

  /**
   * Endroit libre de la page : une zone d'une seule couleur, le plus bas et le plus à droite possible. La page est regardée en tout petit, une seule fois :
   * ses boutons ne bougent pas.
   */
  private clear(c: C2, W: number, H: number, w: number, h: number): { x: number; y: number } {
    const { width: nx, height: ny } = this.eye;
    const q = this.eye.getContext('2d', { willReadFrequently: true })!;
    q.drawImage(c.canvas, 0, 0, nx, ny);
    const d = q.getImageData(0, 0, nx, ny).data;
    const [bw, bh] = [Math.ceil((w / W) * nx) + 2, Math.ceil((h / H) * ny) + 2];
    let best = { x: W - w - 0.02 * W, y: H - h - 0.03 * H };
    let least = Infinity;
    for (let y = ny - bh; y >= 0; y--)
      for (let x = nx - bw; x >= 0; x--) {
        const o = 4 * (y * nx + x);
        let sum = 0;
        for (let j = 0; j < bh && sum < least; j++)
          for (let i = 0; i < bw; i++) {
            const p = 4 * ((y + j) * nx + x + i);
            sum += Math.abs(d[p] - d[o]) + Math.abs(d[p + 1] - d[o + 1]) + Math.abs(d[p + 2] - d[o + 2]);
          }
        if (sum < least * 0.97) {
          least = sum;
          best = { x: ((x + 1) / nx) * W, y: ((y + 1) / ny) * H };
        }
      }
    return best;
  }

  private full(c: C2, W: number, H: number, tiles: Tile[]): void {
    c.fillStyle = '#0b1016';
    c.fillRect(0, 0, W, H);
    const m = 0.03 * W;
    const head = 0.16 * H;
    this.sign(c, 'retour', m, 0.5 * head - 0.045 * H, 0.09 * H, INK);
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillStyle = DIM;
    c.font = `600 ${Math.round(0.058 * H)}px ${FONT}`;
    c.fillText('Voiture', m + 0.11 * H, 0.52 * head);
    const x = m + 0.11 * H + c.measureText('Voiture').width + 0.02 * W;
    c.fillStyle = INK;
    c.font = `700 ${Math.round(0.066 * H)}px ${FONT}`;
    c.fillText('Options', x, 0.52 * head);
    this.zones.push({ x: 0, y: 0, w: 0.5, h: head / H, act: () => (this.open = false) });
    const guide = this.link.guide();
    if (guide) {
      // le pilote conduit : ce qu'il voit d'abord, les options à côté
      const wide = 0.6 * W;
      this.window(c, m, head, wide - 1.5 * m, H - head - m, guide);
      return this.grid(c, tiles, { x: wide, y: head, w: W - wide - m, h: H - head - m }, W, H, this.zones, 2);
    }
    if (tiles.length) return this.grid(c, tiles, { x: m, y: head, w: W - 2 * m, h: H - head - m }, W, H, this.zones);
    c.textAlign = 'center';
    c.fillStyle = DIM;
    c.font = `600 ${Math.round(0.06 * H)}px ${FONT}`;
    c.fillText('Aucune option pour le moment', W / 2, 0.54 * H);
  }

  /** Partie basse d'un écran vertical. */
  below(c: C2, v: Vehicle, power: number): void {
    const { width: W, height: H } = c.canvas;
    const on = power > 0.3 || this.preview;
    this.low = [];
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = on ? '#0b1016' : '#050607';
    c.fillRect(0, 0, W, H);
    if (on) {
      const tiles = this.link.tiles();
      const rows = Math.ceil(tiles.length / 4);
      const foot = rows ? Math.min(0.62, 0.21 * rows + 0.03) * H : 0;
      const top = H - foot;
      this.window(c, 0, 0, W, top, this.link.guide() ?? ((q, w, h) => this.link.map(q, w, h, v)));
      this.low.push({ x: 0, y: 0, w: 1, h: top / H, act: this.link.wide });
      if (rows) this.grid(c, tiles, { x: 0.02 * W, y: top + 0.015 * H, w: 0.96 * W, h: foot - 0.03 * H }, W, H, this.low, 4);
    }
    c.restore();
  }

  // ---------------------------------------------------------------- dessin

  /** Dessin d'un autre, tenu dans son cadre. */
  private window(c: C2, x: number, y: number, w: number, h: number, draw: (c: C2, w: number, h: number) => void): void {
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.translate(x, y);
    draw(c, w, h);
    c.restore();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
  }
  private grid(c: C2, tiles: Tile[], r: { x: number; y: number; w: number; h: number }, W: number, H: number, zones: Zone[], most = 0): void {
    const cols = most ? Math.min(most, Math.max(tiles.length, 1)) : tiles.length < 4 ? Math.max(tiles.length, 1) : tiles.length < 7 ? 3 : 4;
    const rows = Math.ceil(tiles.length / cols);
    const gap = 0.014 * W;
    const w = (r.w - gap * (cols - 1)) / cols;
    const h = Math.min((r.h - gap * (rows - 1)) / rows, 0.62 * r.h + (rows > 1 ? r.h : 0));
    tiles.forEach((t, i) => {
      const x = r.x + (i % cols) * (w + gap);
      const y = r.y + Math.floor(i / cols) * (h + gap);
      this.plate(c, x, y, w, h, Math.min(0.1 * w, 0.14 * h), t.on ? HOT : '#18212b');
      const ink = t.on ? '#14181f' : INK;
      const s = clamp(0.36 * h, 14, 0.34 * w);
      // case large : dessin à gauche, texte à droite ; case étroite : l'un sous l'autre
      const wide = w > 2.1 * h;
      if (wide) {
        this.sign(c, t.sign, x + 0.07 * w, y + (h - s) / 2, s, ink);
        this.words(c, t, x + 0.1 * w + s, y, w - 0.14 * w - s, h, 'left', ink);
      } else {
        this.sign(c, t.sign, x + (w - s) / 2, y + 0.1 * h, s, ink);
        this.words(c, t, x + w / 2, y + 0.44 * h, 0.92 * w, 0.54 * h, 'center', ink);
      }
      zones.push({ x: x / W, y: y / H, w: w / W, h: h / H, act: t.act });
    });
  }
  private words(c: C2, t: Tile, x: number, y: number, w: number, h: number, align: 'left' | 'center', ink: string): void {
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = ink;
    let size = Math.round(clamp(0.34 * h, 11, 30));
    const fit = (text: string, weight: number): void => {
      for (c.font = `${weight} ${size}px ${FONT}`; size > 9 && c.measureText(text).width > w; c.font = `${weight} ${size}px ${FONT}`) size--;
    };
    fit(t.name, 700);
    c.fillText(t.name, x, y + 0.34 * h);
    size = Math.max(9, Math.round(size * 0.86));
    fit(t.state, 500);
    c.globalAlpha = 0.78;
    c.fillText(t.state, x, y + 0.7 * h);
    c.globalAlpha = 1;
  }
  private plate(c: C2, x: number, y: number, w: number, h: number, r: number, color: string): void {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }
  private sign(c: C2, id: string, x: number, y: number, size: number, color: string): void {
    const d = SIGNS[id] ?? SIGNS.temoins;
    let p = this.paths.get(d);
    if (!p) this.paths.set(d, (p = new Path2D(d)));
    c.save();
    c.translate(x, y);
    c.scale(size / 24, size / 24);
    c.strokeStyle = color;
    c.lineWidth = 1.8;
    c.lineCap = c.lineJoin = 'round';
    c.stroke(p);
    c.restore();
  }
}
