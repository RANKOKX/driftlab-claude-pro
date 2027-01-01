import type { Vehicle } from '../sim/vehicle';
import { clamp } from '../sim/math';
import { FONT } from './cluster';
import { findStrip, inside, type Box, type Shot, type Strip } from './pageMap';

type C2 = CanvasRenderingContext2D;
type Draw = (c: C2, w: number, h: number) => void;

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
/** Ce que l'écran lit du reste du jeu. */
export interface DeckLink {
  tiles: () => Tile[];
  /** Carte autour de la voiture, pour la partie basse d'un écran vertical ; un appui dessus l'ouvre en grand. */
  map: (c: C2, w: number, h: number, v: Vehicle) => void;
  wide: () => void;
  /** Ce que voit le radar 3D, tout autour de la voiture ; `null` si elle n'en a pas et que personne ne pilote. */
  scene: () => Draw | null;
  /** Le pilote automatique conduit ; `halt` l'arrête. */
  piloting: () => boolean;
  halt: () => void;
  /** Marche arrière : l'image de la caméra de recul, et les distances autour de la voiture ; `null` le reste du temps. */
  back: () => { camera: Draw; near: Draw } | null;
}
/** Les pages du jeu, telles que cet écran s'en sert. */
export interface Pages {
  page: unknown;
  dirty: boolean;
  draw(c: C2, v: Vehicle, power: number, dt: number): void;
}

interface Zone extends Box {
  act: () => void;
}
/** Morceau de la page du jeu, et où il est montré (parts de la page et de l'écran). */
interface Piece {
  from: Box;
  to: Box;
  tab: boolean;
}
const INK = '#eef2f7';
const HOT = '#ffb020';
const NIGHT = '#0b1016';
const WHOLE: Box = { x: 0, y: 0, w: 1, h: 1 };
const within = (b: Box, u: number, v: number): boolean => u >= b.x && u <= b.x + b.w && v >= b.y && v <= b.y + b.h;
/** Noms que le jeu peut donner à ses pages. Ceux qu'il ne connaît pas ne donnent rien, et sont oubliés. */
const NAMES = ['conduite', 'energie', 'roues', 'carte', 'voiture', 'lumiere', 'lumieres', 'eclairage', 'ambiance'];
const CAR = /voi|v[eé]hic/i;

/** Pictogrammes des options, du même trait que ceux du jeu. */
export const SIGNS: Record<string, string> = {
  pilote: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M3.4 11l6.2.6M14.4 11.6l6.2-.6M12 14.5V21',
  regulateur: 'M4 17a8.5 8.5 0 1 1 16 0M12 14l4.5-5M12 14m-1.4 0a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0',
  limiteur: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 9h2.5v6M14 9h3v2.6h-3zM14 11.6V15h3',
  radar: 'M12 13m-1.5 0a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M7.8 17.2a6 6 0 1 1 8.4 0M5 20a10 10 0 1 1 14 0M12 13l5-7',
  'une-pedale': 'M9 3h6l1.5 13h-9zM8 20h8',
  'toit-ouvrant': 'M3 14l4-6h10l4 6M9.5 8v3.5h6V8M12.5 5.2L10 3m2.5 2.2L10 7.2',
  vitres: 'M4 17V11l5-6h11v12zM4 12h16M13 5v12',
  'tete-haute': 'M3 18l3-11h12l3 11M9 13h2.5v3.5M14 13h2v3.5h-2z',
  temoins: 'M4 12h2.5M8.5 12H11M13 12h2.5M17.5 12H20M4 8h16M4 16h16',
  insonorisation: 'M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9.5l5 5M20.5 9.5l-5 5',
  retour: 'M14.5 5.5L8 12l6.5 6.5',
};

/**
 * Écran de la voiture. Les pages du jeu y restent, avec leurs onglets toujours visibles ; les options choisies au garage s'ajoutent dans l'onglet Voiture, à
 * côté de ses commandes. En hauteur, les onglets passent en haut, la page dessous, et la partie basse montre les options, la carte ou le radar 3D. En marche
 * arrière, la caméra de recul prend la place de la page. Un morceau de page déplacé garde ses boutons : l'appui est rendu au jeu là où il l'attend.
 */
export class Deck {
  /** Dans l'onglet Voiture : le radar 3D en grand, à la place des commandes. */
  wide = false;
  /** Au garage, onglet Options : l'écran les montre même contact coupé, pour voir ce que l'on choisit. */
  preview = false;
  private zones: Zone[] = [];
  private low: Zone[] = [];
  /** Morceaux de la page du jeu, du dessous au-dessus ; vide : elle est montrée telle quelle. */
  private pieces: Piece[] = [];
  private page = '';
  /** La caméra de recul a été refermée d'un appui : elle ne revient qu'à la marche arrière suivante. */
  private shut = false;
  private strip: Strip | null = null;
  /** Pages vues en tout petit, et noms qui restent à essayer. */
  private shots: Shot[] = [];
  private trials: string[] | null = null;
  private readonly sheet = document.createElement('canvas');
  private readonly eye = document.createElement('canvas');
  private readonly paths = new Map<string, Path2D>();

  constructor(private readonly link: DeckLink) {
    this.eye.width = 166;
    this.eye.height = 95;
  }

  /** L'écran montre quelque chose qui bouge. */
  get live(): boolean {
    return this.link.piloting() || !!this.link.back() || (this.wide && !!this.link.scene());
  }
  /** Ce qui a été compris des pages du jeu, pour le diagnostic. */
  get report(): string {
    return this.strip ? `onglets ${{ haut: 'en haut', bas: 'en bas', gauche: 'à gauche', droite: 'à droite' }[this.strip.side]} (${this.strip.cells.map((c) => c.id || '?').join(', ')})` : this.trials ? (this.trials.length ? 'onglets pas encore repérés' : 'onglets non repérés : pages montrées telles quelles') : 'pages du jeu telles quelles';
  }

  /**
   * Appui sur l'écran. @param u @param v de 0 à 1, depuis le coin haut gauche. @param lower partie basse.
   * @returns `true` : c'était pour les options ; un point : le jeu l'attend là, sur sa page ; `null` : rien n'a bougé, le jeu s'en occupe.
   */
  press(u: number, v: number, lower: boolean): true | { u: number; v: number } | null {
    for (const z of lower ? this.low : this.zones)
      if (within(z, u, v)) {
        z.act();
        return true;
      }
    if (lower) return true;
    if (!this.pieces.length) return null;
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const { from, to, tab } = this.pieces[i];
      if (!within(to, u, v)) continue;
      // un onglet touché : la caméra et le radar lui laissent la place
      if (tab) (this.shut = true), (this.wide = false);
      const p = { u: from.x + ((u - to.x) / to.w) * from.w, v: from.y + ((v - to.y) / to.h) * from.h };
      return Math.abs(p.u - u) < 1e-4 && Math.abs(p.v - v) < 1e-4 ? null : p;
    }
    return true;
  }

  /** Le pointeur est-il sur quelque chose qui se touche, et que le jeu ne verrait pas de lui-même ? */
  over(u: number, v: number, lower: boolean): boolean {
    return (lower ? this.low : this.zones).some((z) => within(z, u, v)) || (!lower && this.pieces.some((p) => p.tab && within(p.to, u, v)));
  }

  /** Autre voiture : on repart de la page du jeu. */
  reset(): void {
    this.wide = false;
    this.zones = this.low = [];
    this.pieces = [];
    this.trials = null;
  }

  // ---------------------------------------------------------------- pages du jeu

  /** Dessine l'écran. @param tall écran vertical. @param power alimentation, de 0 à 1. */
  draw(c: C2, pages: Pages, v: Vehicle, power: number, dt: number, tall: boolean): void {
    const { width: W, height: H } = c.canvas;
    const on = power > 0.3 || this.preview;
    const tiles = on ? this.link.tiles() : [];
    const back = on && !this.preview ? this.link.back() : null;
    if (!back) this.shut = false;
    // au garage, on montre où les options viendront se ranger
    if (this.preview && !CAR.test(String(pages.page))) {
      const id = this.shots.find((s) => CAR.test(s.id))?.id;
      if (id) pages.page = id;
    }
    const page = String(pages.page);
    if (page !== this.page) {
      this.page = page;
      this.wide = false;
    }
    const car = this.isCar(page);
    const scene = this.link.scene();
    if (!scene) this.wide = false;
    const rear = back && !this.shut ? back : null;
    const mine = on && (tall || rear || (car && (tiles.length > 0 || this.wide)));
    this.zones = [];
    this.pieces = [];
    if ((mine || this.preview) && !this.strip) this.study(pages, v, W, H);
    // rien à ajouter : la page du jeu, telle qu'elle est
    if (!mine || (tall && !this.strip && !rear)) return pages.draw(c, v, this.preview ? 1 : power, dt);

    const sheet = this.paper(W, H);
    pages.draw(sheet, v, this.preview ? 1 : power, dt);
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.shadowBlur = 0;
    c.fillStyle = this.tone(sheet);
    c.fillRect(0, 0, W, H);
    const { strip } = this;
    const body = inside(strip);
    let room = body;
    if (strip && tall) room = this.nav(c, strip, W, H);
    else if (strip) {
      const s = strip.size;
      const bar: Box = strip.side === 'haut' ? { x: 0, y: 0, w: 1, h: s } : strip.side === 'bas' ? { x: 0, y: 1 - s, w: 1, h: s } : strip.side === 'gauche' ? { x: 0, y: 0, w: s, h: 1 } : { x: 1 - s, y: 0, w: s, h: 1 };
      this.show(c, bar, bar, W, H, true);
    }
    const px = { x: room.x * W, y: room.y * H, w: room.w * W, h: room.h * H };
    const gap = 0.012 * W;
    if (rear) {
      if (tall) this.window(c, px.x, px.y, px.w, px.h, rear.camera);
      else {
        // l'image d'abord, les distances à côté
        const wide = Math.min(0.66 * px.w, px.h * 1.55);
        this.window(c, px.x + gap / 2, px.y + gap / 2, wide - gap, px.h - gap, rear.camera);
        this.window(c, px.x + wide, px.y + gap / 2, px.w - wide - gap / 2, px.h - gap, rear.near);
      }
      // sans onglets repérés, un bouton rend la page
      if (!strip) this.chip(c, 'Fermer', px.x + 1.5 * gap, px.y + 1.5 * gap, W, H, () => (this.shut = true));
    } else if (this.wide && scene && !tall) {
      this.window(c, px.x, px.y, px.w, px.h, scene);
      const x = this.chip(c, '‹ Commandes', px.x + gap, px.y + px.h - 0.13 * H - gap, W, H, () => (this.wide = false));
      if (this.link.piloting()) this.chip(c, 'Arrêter le pilote', x + gap, px.y + px.h - 0.13 * H - gap, W, H, this.link.halt, HOT);
    } else if (car && tiles.length && !tall) this.beside(c, tiles, body, px, W, H);
    else this.fitIn(c, body, px, W, H);
    c.restore();
  }

  /** La page Voiture ; et toutes, si aucune ne porte ce nom dans cette version. */
  private isCar(page: string): boolean {
    return CAR.test(page) || (this.shots.length > 3 && !this.shots.some((s) => CAR.test(s.id)));
  }

  private paper(W: number, H: number): C2 {
    const { sheet } = this;
    if (sheet.width !== W || sheet.height !== H) [sheet.width, sheet.height] = [W, H];
    return sheet.getContext('2d')!;
  }

  /** Couleur de fond de la page du jeu, lue dans un coin : les bords ajoutés s'y fondent. */
  private tone(s: C2): string {
    const b = inside(this.strip);
    const q = this.eye.getContext('2d', { willReadFrequently: true })!;
    const { width: W, height: H } = s.canvas;
    q.drawImage(s.canvas, (b.x + 0.5 * b.w) * W - 2, (b.y + b.h) * H - 5, 4, 4, 0, 0, 1, 1);
    const [r, g, l] = q.getImageData(0, 0, 1, 1).data;
    return r + g + l > 260 ? NIGHT : `rgb(${r},${g},${l})`;
  }

  /**
   * Repère la rangée d'onglets du jeu : chaque page est dessinée à l'écart, en tout petit, puis elles sont comparées (voir `findStrip`). Une page par appel,
   * pour ne pas retenir le jeu.
   */
  private study(pages: Pages, v: Vehicle, W: number, H: number): void {
    this.trials ??= [...new Set([String(pages.page), ...NAMES])];
    const id = this.trials.shift();
    if (id === undefined) return;
    const was = pages.page;
    try {
      const sheet = this.paper(W, H);
      pages.page = id;
      // plusieurs fois de suite : le temps que ce qui glisse ou s'allume doucement ait fini
      for (let i = 0; i < 5; i++) {
        pages.dirty = true;
        pages.draw(sheet, v, 1, 0.3);
      }
      const { width: nx, height: ny } = this.eye;
      const q = this.eye.getContext('2d', { willReadFrequently: true })!;
      q.imageSmoothingQuality = 'high';
      q.drawImage(sheet.canvas, 0, 0, nx, ny);
      const { data } = q.getImageData(0, 0, nx, ny);
      // une page que le jeu ne connaît pas laisse l'image de la précédente, ou rien
      const twin = this.shots.some((s) => data.every((x, i) => Math.abs(x - s.data[i]) < 12));
      if (!twin) this.shots = [...this.shots.filter((s) => s.id !== id), { id, data }];
    } catch {
      // page inconnue : rien à en tirer
    }
    pages.page = was;
    pages.dirty = true;
    if (!this.trials.length) this.strip = findStrip(this.shots, this.eye.width, this.eye.height);
  }

  /** Montre un morceau de la page du jeu, et retient où il est parti. */
  private show(c: C2, from: Box, to: Box, W: number, H: number, tab = false): void {
    c.drawImage(this.sheet, from.x * W, from.y * H, from.w * W, from.h * H, to.x * W, to.y * H, to.w * W, to.h * H);
    this.pieces.push({ from, to, tab });
  }
  /** Montre un morceau de page en entier dans un cadre, sans le déformer. */
  private fitIn(c: C2, from: Box, r: { x: number; y: number; w: number; h: number }, W: number, H: number, tab = false, most = 1): { x: number; y: number; w: number; h: number } {
    const k = Math.min(r.w / (from.w * W), r.h / (from.h * H), most);
    const [w, h] = [from.w * W * k, from.h * H * k];
    const [x, y] = [r.x + (r.w - w) / 2, r.y + (r.h - h) / 2];
    this.show(c, from, { x: x / W, y: y / H, w: w / W, h: h / H }, W, H, tab);
    return { x, y, w, h };
  }

  /** Écran vertical : les onglets en haut, sur toute la largeur. @returns la place qui reste à la page. */
  private nav(c: C2, s: Strip, W: number, H: number): Box {
    const flat = s.side === 'haut' || s.side === 'bas';
    if (flat) {
      this.show(c, s.side === 'haut' ? { x: 0, y: 0, w: 1, h: s.size } : { x: 0, y: 1 - s.size, w: 1, h: s.size }, { x: 0, y: 0, w: 1, h: s.size }, W, H, true);
      return { x: 0, y: s.size, w: 1, h: 1 - s.size };
    }
    // onglets en colonne dans le jeu : couchés en ligne, chacun avec son propre dessin
    const high = 0.175 * H;
    const wide = W / s.cells.length;
    s.cells.forEach(({ box }, i) => {
      const r = { x: i * wide, y: 0, w: wide, h: high };
      this.fitIn(c, box, r, W, H, true, 1.15);
      // toute la case répond, pas seulement le dessin
      const p = this.pieces[this.pieces.length - 1];
      const side = { x: r.x / W, y: 0, w: r.w / W, h: r.h / H };
      if (p.to.w < 0.98 * side.w || p.to.h < 0.98 * side.h) this.pieces.splice(this.pieces.length - 1, 0, { from: { x: box.x + 0.45 * box.w, y: box.y + 0.45 * box.h, w: 0.1 * box.w, h: 0.1 * box.h }, to: side, tab: true });
    });
    return { x: 0, y: high / H, w: 1, h: 1 - high / H };
  }

  /** Onglet Voiture d'un écran horizontal : la page du jeu un peu plus petite, les options sur sa droite, puis dessous. */
  private beside(c: C2, tiles: Tile[], body: Box, r: { x: number; y: number; w: number; h: number }, W: number, H: number): void {
    const gap = 0.011 * W;
    const n = tiles.length;
    const k = n < 4 ? 0.74 : 0.7;
    const wide = (1 - k) * r.w - 1.5 * gap;
    // peu d'options : de grandes cases ; au-delà, elles descendent sous la page
    const rows = n < 4 ? Math.max(n, 2) : n < 6 ? 3 : 6;
    const high = (r.h - gap * (rows + 1)) / rows;
    const right = Math.min(n, rows);
    const under = n - right;
    const bar = under ? r.h * (1 - k) - gap / 2 : 0;
    this.fitIn(c, body, { x: r.x, y: r.y, w: k * r.w, h: r.h - bar }, W, H);
    const side = this.type(c, tiles.slice(0, right), wide, high);
    tiles.slice(0, right).forEach((t, i) => this.tile(c, t, r.x + r.w - wide - 0.5 * gap, r.y + gap + i * (high + gap), wide, high, W, H, this.zones, side));
    if (!under) return;
    const lines = under > 2 ? 2 : 1;
    const cols = Math.ceil(under / lines);
    const [w, h] = [(k * r.w - gap * (cols + 0.5)) / cols, (bar - gap * lines - gap / 2) / lines];
    const foot = Math.min(side, this.type(c, tiles.slice(right), w, h));
    tiles.slice(right).forEach((t, i) => this.tile(c, t, r.x + gap + (i % cols) * (w + gap), r.y + r.h - bar + Math.floor(i / cols) * (h + gap), w, h, W, H, this.zones, foot));
  }

  /** Partie basse d'un écran vertical : les options dans l'onglet Voiture, sinon la carte ; le radar 3D dès que le pilote conduit ou que l'on recule. */
  below(c: C2, v: Vehicle, power: number): void {
    const { width: W, height: H } = c.canvas;
    const on = power > 0.3 || this.preview;
    this.low = [];
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = on ? NIGHT : '#050607';
    c.fillRect(0, 0, W, H);
    if (on) {
      const back = this.preview || this.shut ? null : this.link.back();
      const piloting = this.link.piloting();
      const scene = this.link.scene();
      // sans onglets repérés, les options restent toujours à portée
      const tiles = this.isCar(this.page) || !this.strip || this.preview ? this.link.tiles() : [];
      const view: Draw = back ? back.near : scene && (piloting || this.wide) ? scene : (q, w, h) => this.link.map(q, w, h, v);
      const cols = tiles.length < 5 ? 2 : 3;
      const rows = back ? 0 : Math.ceil(tiles.length / cols);
      const grid = rows ? Math.min(piloting || this.wide ? 0.6 : 0.97, 0.185 * rows + 0.03) * H : 0;
      const top = H - grid;
      // trop peu de place pour une carte lisible : les options prennent tout
      const small = top < 0.3 * H;
      if (!small) {
        this.window(c, 0, 0, W, top, view);
        if (back) this.low.push({ ...WHOLE, act: () => (this.shut = true) });
        else if (piloting) this.chip(c, 'Arrêter', 0.02 * W, top - 0.11 * H, W, H, this.link.halt, HOT, this.low, 0.09);
        else this.low.push({ x: 0, y: 0, w: 1, h: top / H, act: this.link.wide });
      }
      if (rows) {
        const [y, h] = small ? [0, H] : [top, grid];
        const gap = 0.014 * W;
        const [w, t] = [(W - gap * (cols + 1)) / cols, Math.min((h - gap * (rows + 1)) / rows, 0.24 * H)];
        const size = this.type(c, tiles, w, t);
        tiles.forEach((q, i) => this.tile(c, q, gap + (i % cols) * (w + gap), y + gap + Math.floor(i / cols) * (t + gap), w, t, W, H, this.low, size));
      }
    }
    c.restore();
  }

  // ---------------------------------------------------------------- dessin

  /** Dessin d'un autre, tenu dans son cadre. */
  private window(c: C2, x: number, y: number, w: number, h: number, draw: Draw): void {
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
  /** Petit bouton posé sur l'image. @returns son bord droit. */
  private chip(c: C2, text: string, x: number, y: number, W: number, H: number, act: () => void, color = 'rgba(20,27,36,.92)', zones = this.zones, high = 0.13): number {
    const h = high * H;
    c.font = `650 ${Math.round(0.42 * h)}px ${FONT}`;
    const w = c.measureText(text).width + 0.9 * h;
    this.plate(c, x, y, w, h, 0.5 * h, color);
    c.fillStyle = color === HOT ? '#14181f' : INK;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, x + w / 2, y + h / 2 + 1);
    zones.push({ x: x / W, y: y / H, w: w / W, h: h / H, act });
    return x + w;
  }
  /** Place du texte dans une case, et du dessin : côte à côte si elle est large, l'un sous l'autre si elle est haute. */
  private static shape(w: number, h: number): { side: boolean; sign: number; text: number; high: number } {
    const side = w > 1.75 * h;
    const sign = side ? clamp(0.5 * h, 14, 0.24 * w) : clamp(0.36 * h, 14, 0.34 * w);
    return { side, sign, text: side ? 0.89 * w - sign : 0.92 * w, high: side ? h : 0.5 * h };
  }
  /** Taille du texte commune à des cases pareilles : la plus grande où tous les noms tiennent. */
  private type(c: C2, tiles: readonly Tile[], w: number, h: number): number {
    const { text, high } = Deck.shape(w, h);
    let size = Math.round(clamp(0.35 * high, 12, 27));
    const fits = (): boolean =>
      tiles.every((t) => {
        c.font = `700 ${size}px ${FONT}`;
        if (c.measureText(t.name).width > text) return false;
        c.font = `500 ${Math.round(0.88 * size)}px ${FONT}`;
        return c.measureText(t.state).width <= 1.25 * text;
      });
    while (size > 10 && !fits()) size--;
    return size;
  }
  private tile(c: C2, t: Tile, x: number, y: number, w: number, h: number, W: number, H: number, zones: Zone[], size: number): void {
    this.plate(c, x, y, w, h, Math.min(0.1 * w, 0.18 * h, 12), t.on ? HOT : '#1a232e');
    const ink = t.on ? '#14181f' : INK;
    const { side, sign, text, high } = Deck.shape(w, h);
    const [tx, ty] = side ? [x + 0.085 * w + sign, y] : [x + w / 2, y + 0.46 * h];
    if (side) this.sign(c, t.sign, x + 0.05 * w, y + (h - sign) / 2, sign, ink);
    else this.sign(c, t.sign, x + (w - sign) / 2, y + 0.1 * h, sign, ink);
    c.textAlign = side ? 'left' : 'center';
    c.textBaseline = 'middle';
    c.fillStyle = ink;
    c.font = `700 ${size}px ${FONT}`;
    c.fillText(t.name, tx, ty + high / 2 - 0.56 * size);
    // un état un peu long se resserre, ou se coupe : le nom reste entier
    let state = t.state;
    for (c.font = `500 ${Math.round(0.88 * size)}px ${FONT}`; state.length > 4 && c.measureText(state).width > text; ) state = `${state.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
    c.globalAlpha = 0.78;
    c.fillText(state, tx, ty + high / 2 + 0.64 * size);
    c.globalAlpha = 1;
    zones.push({ x: x / W, y: y / H, w: w / W, h: h / H, act: t.act });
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
