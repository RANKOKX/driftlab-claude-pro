import * as THREE from 'three';
import { canLite, installLite } from './lite';

/** Familles d'objets. Ce que l'on regarde le plus garde le plus de finesse : la carrosserie passe avant l'habitacle, et l'habitacle avant une poubelle. */
export type Family = 'voiture' | 'cabine' | 'mecanique' | 'decor';
/** 0 minimales, 1 simples, 2 moyennes, 3 celles d'origine. */
export type Pack = 0 | 1 | 2 | 3;

/** Toutes les matières d'une voiture, rangées par famille (voir `CarView.stuff`). */
export interface Stuff {
  /** Ce qui n'est pas du décor dans la scène. */
  roots: THREE.Object3D[];
  body: Set<THREE.Material>;
  cabin: Set<THREE.Material>;
  works: Set<THREE.Material>;
}

/** Combien de fois chaque image est réduite de moitié, et lectures croisées pour les surfaces vues de biais ; pour les packs 0, 1 et 2. */
const CUTS: Record<Exclude<Family, 'voiture'>, readonly [number, number][]> = {
  cabine: [[3, 1], [2, 2], [1, 4]],
  mecanique: [[3, 1], [2, 1], [1, 4]],
  decor: [[3, 1], [2, 2], [1, 4]],
};
/** Carrosserie, pneus, plaque : seules les très grandes images sont réduites, à cette largeur au plus. */
const CAR: readonly [number, number][] = [[512, 2], [1024, 4], [4096, 8]];
/** Une image n'est jamais réduite à moins de tant de pixels de haut : une enseigne doit rester lisible. */
const LEAST = 40;

const SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'aoMap'] as const;
/** Grain, poli et creux : retirés des matières de l'habitacle et de la mécanique, leur poli moyen les remplace. */
const RELIEF = ['normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'aoMap'] as const;
type Slot = (typeof SLOTS)[number];
type Maps = Partial<Record<Slot, THREE.Texture | null>>;

/** Image d'une texture, telle que three.js la partage entre ses copies. */
type Img = THREE.Texture['source'];
/** Même objet sous ses deux noms : three.js l'a rebaptisé en cours de route. */
const Picked = ((THREE as unknown as Record<string, unknown>).TextureSource ?? THREE.Source) as typeof THREE.Source;
type Picture = HTMLCanvasElement | HTMLImageElement | ImageBitmap | OffscreenCanvas;
const picture = (x: unknown): Picture | null => {
  for (const k of ['HTMLCanvasElement', 'HTMLImageElement', 'ImageBitmap', 'OffscreenCanvas'] as const) {
    const C = (globalThis as unknown as Record<string, unknown>)[k];
    if (typeof C === 'function' && x instanceof (C as new () => object)) return (x as Picture).width > 0 && (x as Picture).height > 0 ? (x as Picture) : null;
  }
  return null;
};

/** Une texture suivie : son image d'origine, et ce qui en est affiché. */
interface Shot {
  t: THREE.Texture;
  full: Img;
  aniso: number;
  cut: number;
  now: number;
  version: number;
  /** Image réduite que nous avons posée. */
  made: unknown;
  /** Image redessinée en cours de jeu (compteur, écran, prix d'une pompe) : elle n'est jamais réduite, sinon elle se figerait. */
  live: boolean;
}
/** Une matière suivie : ses images et son poli d'origine. */
interface Coat {
  m: THREE.Material;
  family: Family;
  born: Maps;
  roughness: number;
  metalness: number;
  bare: boolean;
  lite: boolean;
}

/** Image réduite `cut` fois de moitié. `cutoff` : feuillage découpé, dont on garde la même surface de feuilles. */
function smaller(img: Picture, cut: number, cutoff: number): HTMLCanvasElement {
  let src: CanvasImageSource = img;
  let [w, h] = [img.width, img.height];
  let c!: HTMLCanvasElement;
  for (let i = 0; i < cut; i++) {
    c = document.createElement('canvas');
    c.width = w = Math.max(1, w >> 1);
    c.height = h = Math.max(1, h >> 1);
    const g = c.getContext('2d', { willReadFrequently: cutoff > 0 })!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, w, h);
    src = c;
  }
  if (cutoff > 0) keepLeaves(img, c, cutoff);
  return c;
}

/** Une palme fine d'un pixel disparaît quand l'image rapetisse : son opacité est relevée jusqu'à retrouver autant de feuille qu'avant. */
function keepLeaves(from: Picture, to: HTMLCanvasElement, cutoff: number): void {
  const a = document.createElement('canvas');
  a.width = Math.min(512, from.width);
  a.height = Math.max(1, Math.round((a.width * from.height) / from.width));
  const ga = a.getContext('2d', { willReadFrequently: true })!;
  ga.imageSmoothingEnabled = false;
  ga.drawImage(from, 0, 0, a.width, a.height);
  const part = (d: Uint8ClampedArray, k: number): number => {
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] * k > cutoff * 255) n++;
    return (4 * n) / d.length;
  };
  const goal = part(ga.getImageData(0, 0, a.width, a.height).data, 1);
  const g = to.getContext('2d', { willReadFrequently: true })!;
  const im = g.getImageData(0, 0, to.width, to.height);
  let [lo, hi] = [1, 8];
  for (let i = 0; i < 12; i++) {
    const k = (lo + hi) / 2;
    if (part(im.data, k) < goal) lo = k;
    else hi = k;
  }
  for (let i = 3; i < im.data.length; i += 4) im.data[i] = Math.min(255, im.data[i] * hi);
  g.putImageData(im, 0, 0);
}

/**
 * Packs de textures. Quand le joueur choisit des textures plus basses, chaque objet du jeu reçoit la sienne : images réduites, grain et poli remplacés par
 * leur moyenne, éclairage simple. Rien n'est refabriqué : les images d'origine restent en mémoire vive, et reviennent dès que l'on remonte la qualité.
 */
export class TexturePacks {
  private pack: Pack = 3;
  private stuff: Stuff | null = null;
  private stale = true;
  /** Une voiture est en train d'être fabriquée d'après les matières communes : on n'y touche pas. */
  private lent = false;
  private readonly coats = new WeakMap<THREE.Material, Coat>();
  private readonly shots = new WeakMap<THREE.Texture, Shot>();
  private readonly small = new WeakMap<Img, Map<number, Img>>();
  /** Image réduite → image d'origine, pour les textures copiées après coup. */
  private readonly origin = new WeakMap<Img, Img>();
  private readonly means = new WeakMap<Img, [number, number]>();
  private shown: Shot[] = [];
  /** Matières dont le relief est retiré en ce moment. */
  private readonly naked = new Set<Coat>();
  private wait = 0;
  private readonly lite = installLite();

  /** @param half les matières de la voiture sont nées deux fois plus petites : elles sont réduites une fois de moins, sauf au plus bas. */
  constructor(private readonly scene: THREE.Scene, private readonly half = false) {}

  /** La voiture vient de changer, ou d'être repeinte. */
  car(stuff: Stuff): void {
    this.stuff = stuff;
    this.stale = true;
    this.lent = false;
  }

  /** Le décor a changé (atelier ouvert, sol ou murs refaits) : ses nouvelles matières recevront le pack au prochain `use`. */
  renew(): void {
    this.stale = true;
  }

  /**
   * Avant de fabriquer ou de repeindre une voiture : les matières retrouvent leurs valeurs d'origine, pour que copies et nouvelles teintes partent de là.
   * L'image à l'écran ne change pas : rien n'est refabriqué d'ici au prochain `use`.
   */
  lend(): void {
    this.lent = true;
    for (const c of [...this.naked]) this.wear(c, false);
  }

  /** Images changées depuis le dernier `take` : la carte graphique les lira à leur premier emploi, ou plus tôt si on le lui demande. */
  private fresh: THREE.Texture[] = [];
  take(): THREE.Texture[] {
    const list = this.fresh;
    this.fresh = [];
    return list;
  }

  /** Applique un pack. Sans changement, ne fait rien. */
  use(pack: Pack = this.pack): void {
    for (const _ of this.steps(pack)) void _;
  }

  /** Même travail, par petits morceaux : l'appelant peut rendre la main au navigateur entre deux, et montrer l'avancement (0 à 1). */
  *steps(pack: Pack = this.pack): Generator<number, void> {
    if (pack === this.pack && !this.stale) return;
    this.stale = true;
    this.pack = pack;
    if (this.lent) return;
    const list = this.collect();
    this.fresh = [];
    // une image partagée suit la famille la plus exigeante
    const want = new Map<Shot, { cut: number; aniso: number }>();
    for (const c of list) {
      const strip = this.strips(c);
      for (const k of SLOTS) {
        const t = c.born[k];
        if (!t || (strip && (RELIEF as readonly string[]).includes(k))) continue;
        const s = this.follow(t);
        if (!s) continue;
        const [cut, aniso] = this.size(c, s.full.data as Picture);
        const w = want.get(s);
        if (!w) want.set(s, { cut, aniso });
        else (w.cut = Math.min(w.cut, cut)), (w.aniso = Math.max(w.aniso, aniso));
      }
    }
    this.shown = [];
    const all = want.size + list.length;
    let done = 0;
    for (const [s, w] of want) {
      this.show(s, s.live ? 0 : w.cut, Math.min(s.aniso, w.aniso), list);
      if (s.cut > 0) this.shown.push(s);
      yield ++done / all;
    }
    for (const c of list) {
      this.wear(c, this.strips(c), this.lite && this.dims(c) && canLite(c.m));
      yield ++done / all;
    }
    this.stale = false;
  }

  /** À appeler à chaque image : une texture redessinée depuis sa réduction est rendue à sa pleine taille. */
  watch(dt: number): void {
    if (!this.shown.length || (this.wait -= dt) > 0) return;
    this.wait = 0.4;
    this.shown = this.shown.filter((s) => {
      if (s.t.version === s.version) return true;
      s.live = true;
      const q = s.t.source;
      if (q.data !== s.made) {
        // une autre image lui a été donnée : c'est elle, désormais, l'originale ; la réduction partagée retrouve la sienne
        s.full = new Picked(q.data);
        q.data = s.made;
      }
      this.show(s, 0, s.aniso);
      return false;
    });
  }

  // ---------------------------------------------------------------- choix

  private strips(c: Coat): boolean {
    if (this.pack > 1 || c.family === 'decor' || !RELIEF.some((k) => c.born[k])) return false;
    // carrosserie : seulement au plus bas, et jamais une peinture vernie
    return c.family !== 'voiture' || (this.pack === 0 && canLite(c.m));
  }
  /** Éclairage simple : décor dès les textures moyennes, habitacle et mécanique avec les simples ; jamais la carrosserie. */
  private dims(c: Coat): boolean {
    return c.family === 'decor' ? this.pack < 3 : c.family !== 'voiture' && this.pack < 2;
  }
  private size(c: Coat, img: Picture): [number, number] {
    if (this.pack === 3) return [0, 16];
    const [w, h] = [img.width, img.height];
    let cut = 0;
    if (c.family === 'voiture') {
      const [most, aniso] = CAR[this.pack];
      while (Math.max(w, h) >> cut > most) cut++;
      return [cut, aniso];
    }
    const [most, aniso] = CUTS[c.family][this.pack];
    const deep = this.half && this.pack > 0 && c.family !== 'decor' ? most - 1 : most;
    cut = c.m.alphaTest > 0 ? Math.min(deep, 2) : deep;
    while (cut > 0 && Math.min(w, h) >> cut < LEAST) cut--;
    return [cut, aniso];
  }

  // ---------------------------------------------------------------- relevé

  private collect(): Coat[] {
    const out = new Map<THREE.Material, Coat>();
    const add = (m: THREE.Material, family: Family): void => {
      if (!out.has(m)) out.set(m, this.note(m, family));
    };
    const s = this.stuff;
    // la carrosserie d'abord : une matière partagée reste dans la famille la plus soignée
    for (const m of s?.body ?? []) add(m, 'voiture');
    for (const m of s?.cabin ?? []) add(m, 'cabine');
    for (const m of s?.works ?? []) add(m, 'mecanique');
    const skip = new Set(s?.roots ?? []);
    const go = (o: THREE.Object3D): void => {
      if (skip.has(o)) return;
      const m = (o as THREE.Mesh).material;
      if (m) for (const q of Array.isArray(m) ? m : [m]) add(q, 'decor');
      for (const k of o.children) go(k);
    };
    go(this.scene);
    return [...out.values()];
  }

  private note(m: THREE.Material, family: Family): Coat {
    const q = m as THREE.MeshStandardMaterial;
    let c = this.coats.get(m);
    // matière repeinte depuis : ses nouvelles valeurs deviennent celles d'origine
    if (c?.bare && RELIEF.some((k) => q[k])) c.bare = false;
    if (!c) this.coats.set(m, (c = { m, family, born: {}, roughness: 1, metalness: 0, bare: false, lite: false }));
    c.family = family;
    if (c.bare) return c;
    for (const k of SLOTS) c.born[k] = q[k] ?? null;
    c.roughness = q.roughness;
    c.metalness = q.metalness;
    return c;
  }

  private follow(t: THREE.Texture): Shot | null {
    const known = this.shots.get(t);
    if (known) return known;
    const full = this.origin.get(t.source) ?? t.source;
    if (!picture(full.data) || (t as THREE.VideoTexture).isVideoTexture || t.isRenderTargetTexture || t.userData.live) return null;
    const s: Shot = { t, full, aniso: t.anisotropy, cut: 0, now: t.anisotropy, version: t.version, made: null, live: false };
    this.shots.set(t, s);
    return s;
  }

  // ---------------------------------------------------------------- mise en place

  private show(s: Shot, cut: number, aniso: number, list: Coat[] = []): void {
    if (cut === s.cut && aniso === s.now) return;
    const { t } = s;
    t.dispose(); // la carte graphique rend la place de l'ancienne taille
    if (cut === 0) t.source = s.full;
    else {
      let sizes = this.small.get(s.full);
      if (!sizes) this.small.set(s.full, (sizes = new Map()));
      let q = sizes.get(cut);
      if (!q) {
        const leaf = list.find((c) => c.m.alphaTest > 0 && c.born.map === t);
        q = new Picked(smaller(s.full.data as Picture, cut, leaf?.m.alphaTest ?? 0));
        sizes.set(cut, q);
        this.origin.set(q, s.full);
      }
      t.source = q;
      s.made = q.data;
    }
    t.anisotropy = aniso;
    t.needsUpdate = true;
    this.fresh.push(t);
    s.cut = cut;
    s.now = aniso;
    s.version = t.version;
  }

  /** @param lite éclairage simple ; absent : inchangé, et la matière n'est pas refabriquée. */
  private wear(c: Coat, strip: boolean, lite?: boolean): void {
    const q = c.m as THREE.MeshStandardMaterial;
    let again = false;
    if (strip !== c.bare) {
      for (const k of RELIEF) {
        const t = strip ? null : (c.born[k] ?? null);
        if (q[k] === t || (q[k] === undefined && !t)) continue;
        q[k] = t;
        again = true;
      }
      const [rough, metal] = strip ? this.mean(c) : [1, 1];
      if (q.isMeshStandardMaterial) {
        q.roughness = c.roughness * rough;
        q.metalness = c.metalness * metal;
      }
      c.bare = strip;
      if (strip) this.naked.add(c);
      else this.naked.delete(c);
    }
    if (lite === undefined) return;
    if (lite !== c.lite) {
      const d = { ...q.defines } as Record<string, unknown>;
      if (lite) d.LITE = '';
      else delete d.LITE;
      q.defines = d as THREE.MeshStandardMaterial['defines'];
      c.lite = lite;
      again = true;
    }
    if (again) q.needsUpdate = true;
  }

  /** Poli et part de métal moyens des images retirées. */
  private mean(c: Coat): [number, number] {
    const of = (t: THREE.Texture | null | undefined): [number, number] => {
      if (!t) return [1, 1];
      const full = this.origin.get(t.source) ?? t.source;
      const known = this.means.get(full);
      if (known) return known;
      const img = picture(full.data);
      if (!img) return [1, 1];
      const a = document.createElement('canvas');
      a.width = a.height = 8;
      const g = a.getContext('2d', { willReadFrequently: true })!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, 8, 8);
      const d = g.getImageData(0, 0, 8, 8).data;
      const m: [number, number] = [0, 0];
      for (let i = 0; i < d.length; i += 4) (m[0] += d[i + 1] / 255 / 64), (m[1] += d[i + 2] / 255 / 64);
      this.means.set(full, m);
      return m;
    };
    return [of(c.born.roughnessMap)[0], of(c.born.metalnessMap)[1]];
  }
}
