/**
 * Plan de la ville : une cité côtière imaginaire dans l'esprit de Los Angeles (grille de rues, tours, boulevards de palmiers, plage et jetée,
 * autoroute surélevée, rivière bétonnée, port, collines). Tout est décrit ici en mètres, sans rien dessiner : le rendu, la physique, la
 * circulation et la carte lisent le même plan, donc ce qu'on voit est ce qu'on touche.
 * Repère : +x vers l'est, −z vers le nord.
 */

import { CURB, EW, FREEWAY, HILLS_Z, NS, PAD, RIVER, SEA_Y, WALK, lerp, noise2, seeded, smooth } from './site';
import { SUBURB, lift, liftRange, slopeAt } from './relief';
import { HILL_TOP, LOT, along as onWay, groundHeight, roadAt, route } from './country';
import { STATIONS, onStation, planOf, site, worldOf, yawOf } from './stationSites';
import { LANE, PLOTS } from './roads';
import { bend, bendYaw, rigid, through, throughYaw, unbend, type Frame } from './warp';
import { countryside } from './wilds';

export * from './site';
export { LOT, groundHeight } from './country';
/** Repère du grand garage Driftlab, au milieu de son pâté : le bâtiment y est construit d'équerre (`garage/site.ts`). */
export const GARAGE_FRAME = rigid(36.75, -358.75);

export type Zone = 'banlieue' | 'centre' | 'immeubles' | 'commerces' | 'maisons' | 'plage' | 'usines' | 'parc' | 'parking' | 'station' | 'place' | 'riviere' | 'garage' | 'terrain';

export interface Block {
  x0: number;
  x1: number;
  z0: number; // nord
  z1: number; // sud
  zone: Zone;
  i: number;
  j: number;
}

/** Volume de bâtiment : boîte posée à la hauteur y. Les façades sont découpées en travées entières. */
export interface Volume {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  /** Façade des étages et du rez-de-chaussée (voir `FACADES`), teinte et graine. */
  style: number;
  ground: number;
  gh: number;
  tint: number;
  seed: number;
  top: 'plat' | 'pignonX' | 'pignonZ' | 'croupe' | 'aucun' | 'arrondi';
  /** Sert d'obstacle. */
  solid: boolean;
  /** Banlieue vue de loin : murs et toit, sans moulures. */
  plain?: boolean;
  /** Posé sur une pente : altitude du point le plus bas de l'emprise ; un soubassement descend jusque-là. */
  foot?: number;
  /** Bâtiment rigide (angles droits, orientation libre) ; absent : ses murs suivent la courbure de la ville. */
  frame?: Frame;
}

export interface Sign {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  /** Direction vers laquelle l'enseigne regarde : 0 = +z, 1 = +x, 2 = −z, 3 = −x. */
  face: number;
  /** Numéro d'enseigne dans la planche dessinée. */
  id: number;
  post?: number;
  /** Altitude du pied des poteaux. */
  foot?: number;
  frame?: Frame;
}

export type PropKind =
  | 'palmier'
  | 'arbre'
  | 'lampadaire'
  | 'feu'
  | 'borne'
  | 'banc'
  | 'poubelle'
  | 'parcmetre'
  | 'abribus'
  | 'haie'
  | 'parasol'
  | 'conteneur'
  | 'pompe'
  | 'cone'
  | 'barriere'
  | 'boite'
  | 'clim'
  | 'chateau'
  | 'antenne'
  | 'poteau'
  | 'poste'
  | 'cabine'
  | 'citerne'
  | 'cheminee'
  | 'derrick'
  | 'pylone'
  | 'roue'
  | 'grue'
  | 'coupole'
  | 'buisson'
  | 'sapin'
  | 'rocher'
  | 'botte'
  | 'pneus'
  | 'virage'
  | 'eolienne'
  | 'phare'
  | 'silo'
  | 'lettres';

export interface PropAt {
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  rot: number;
  s: number;
  /** Variante (couleur, forme). */
  v: number;
  /** Objet couché dans la pente (m par m, vers +x et +z) ; absent : vertical. */
  tilt?: [number, number];
  /** Coordonnées déjà données dans le monde (sinon dans le plan droit de la ville). */
  w?: boolean;
}

export interface CarAt {
  x: number;
  y: number;
  z: number;
  rot: number;
  tilt?: [number, number];
  type: number;
  color: number;
  w?: boolean;
}

/** Surface de sol particulière (posée à la hauteur y) : pelouse, parking, allée. */
export interface Patch {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y: number;
  kind: 'herbe' | 'beton' | 'paves' | 'parking' | 'terre' | 'eau' | 'bois' | 'asphalte' | 'sable';
}

/** Route ou pont décrit par son axe : ruban de largeur constante, avec ses barrières. */
export interface Ribbon {
  id: string;
  pts: [number, number, number][];
  half: number;
  kind: 'autoroute' | 'bretelle' | 'pont' | 'jetee' | 'rampe';
  /** Barrières à gauche et à droite : tronçons [début, fin] en mètres le long de l'axe, où elles existent. */
  left: [number, number][];
  right: [number, number][];
  thickness: number;
  frame?: Frame;
}

/** Dalle de béton d'un parking à étages : dessus à la hauteur `y`. */
export interface Deck {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y: number;
  t: number;
  frame?: Frame;
  /** Allées entre les places de stationnement (z), s'il y en a. */
  aisles?: number[];
}

export interface Place {
  id: string;
  name: string;
  x: number;
  z: number;
  /** Hauteur du sol, et cap (rad, 0 = vers +x, positif vers la gauche) ; coordonnées du monde. */
  y: number;
  yaw: number;
}

export interface CityPlan {
  blocks: Block[];
  volumes: Volume[];
  signs: Sign[];
  props: PropAt[];
  cars: CarAt[];
  patches: Patch[];
  ribbons: Ribbon[];
  decks: Deck[];
  places: Place[];
}

/** Numéros des façades dans la planche de textures. */
export const FACADES = {
  verreBleu: 0,
  verreNoir: 1,
  bureauxPierre: 2,
  artDeco: 3,
  brique: 4,
  stuc: 5,
  beton: 6,
  hotel: 7,
  tole: 8,
  maison: 9,
  boutique: 10,
  hall: 11,
  garage: 12,
  mur: 13,
  colonial: 14,
  verreVert: 15,
  tuiles: 16,
  toit: 17,
  ondulee: 18,
} as const;
const F = FACADES;

/** Bloc (trottoir compris) contenant un point, s'il y en a un. */
export function blockIndex(x: number, z: number): [number, number] | null {
  let i = -1;
  for (let k = 0; k < NS.length - 1; k++) if (x > NS[k].at + NS[k].w / 2 && x < NS[k + 1].at - NS[k + 1].w / 2) i = k;
  let j = -1;
  for (let k = 0; k < EW.length - 1; k++) if (z < EW[k].at - EW[k].w / 2 && z > EW[k + 1].at + EW[k + 1].w / 2) j = k;
  return i < 0 || j < 0 || i === 9 ? (plotAt(x, z) ? [-1, -1] : null) : [i, j];
}
/** Le point est-il dans un pâté de maisons de banlieue ? */
export function plotAt(x: number, z: number): boolean {
  const g = z < 0 ? SUBURB.est : SUBURB.sud;
  if (x < g.x0 || x > g.x1 || z < g.z0 || z > g.z1) return false;
  const [u, v] = [(x - g.x0) % g.dx, (z - g.z0) % g.dz];
  return u > LANE / 2 && u < g.dx - LANE / 2 && v > LANE / 2 && v < g.dz - LANE / 2;
}

function zoneOf(i: number, j: number): Zone {
  if (i === 9) return 'riviere';
  const special: Record<string, Zone> = { '4,0': 'garage', '2,0': 'station', '6,0': 'parking', '4,3': 'place', '3,5': 'parc', '4,5': 'parc', '1,4': 'terrain' };
  const s = special[`${i},${j}`];
  if (s) return s;
  if (i === 0) return 'plage';
  if (i >= 10) return j >= 5 ? 'maisons' : 'usines';
  if (j === 0) return 'commerces';
  if (i >= 3 && i <= 6 && j <= 4) return 'centre';
  if (j >= 5 && i <= 7) return 'maisons';
  if (i === 1) return j <= 2 ? 'commerces' : 'maisons';
  return 'immeubles';
}

const PASTEL = [0xf3e3cf, 0xf6d4bd, 0xcfe4de, 0xf7efe0, 0xe9c9b2, 0xd7e3ee, 0xf0dfa9, 0xe7d3dd, 0xbfd7c6];
const STONE = [0xd9cfbd, 0xc9c0b1, 0xe4dccb, 0xb9b3a8, 0xcbbca6];
const BRICK = [0xb06a4d, 0x9c5a44, 0xc08460, 0x8f5140, 0xa87a62];
const GLASS = [0xffffff, 0xe8f2f7, 0xf3efe6, 0xdfeaf0];
const HOUSE = [0xf4ead7, 0xe6d3b4, 0xd8e2df, 0xf6f1e8, 0xcdb79a, 0xe8c9ae, 0xb9c9b6, 0xdcd6ea];
const METAL = [0xc9ced2, 0xaebcc4, 0xd8cdb8, 0x9fb3ad, 0xc4a78e];

/** Place d'une voiture sur une route de campagne, à droite, `s` mètres après son début. */
function onRoute(id: string, s: number): { x: number; z: number; y: number; yaw: number } {
  const r = route(id);
  const p = onWay(r, s);
  const o = r.half / 2;
  return { x: p.x + p.rx * o, z: p.z + p.rz * o, y: p.y + o * p.bank, yaw: Math.atan2(p.rx, p.rz) };
}

/** Construit le plan complet. */
export function planCity(): CityPlan {
  const rnd = seeded(20261229);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
  const range = (a: number, b: number): number => a + (b - a) * rnd();
  const P: CityPlan = { blocks: [], volumes: [], signs: [], props: [], cars: [], patches: [], ribbons: [], decks: [], places: [] };
  /** Sans hauteur donnée, le bâtiment se pose sur le terrain : plancher près du point le plus haut, soubassement jusqu'au plus bas. */
  const vol = ({ base = CURB, ...o }: Partial<Volume> & Pick<Volume, 'x' | 'z' | 'w' | 'd' | 'h'> & { base?: number }): Volume => {
    const v: Volume = { y: base, style: F.stuc, ground: -1, gh: 0, tint: 0xffffff, seed: Math.floor(rnd() * 1e6), top: 'plat', solid: true, ...o };
    if (o.y === undefined) {
      const [lo, hi] = liftRange(v.x - v.w / 2, v.x + v.w / 2, v.z - v.d / 2, v.z + v.d / 2);
      v.y = base + Math.max(lo, hi - (v.h > 3 ? 0.55 : 0.1));
      v.foot = lo;
    }
    P.volumes.push(v);
    return v;
  };
  /** Ce qui épouse la pente ; le reste (arbres, poteaux) se tient droit. */
  const LYING = new Set<PropKind>(['banc', 'abribus', 'haie', 'conteneur', 'cone', 'barriere', 'poubelle', 'boite', 'pompe']);
  /** Objet posé à `above` mètres du sol à cet endroit. */
  const prop = (kind: PropKind, x: number, z: number, rot = 0, s = 1, v = 0, above = CURB): void => {
    const q: PropAt = { kind, x, y: above + lift(x, z), z, rot, s, v };
    if (LYING.has(kind)) {
      const t = slopeAt(x, z);
      if (Math.hypot(t[0], t[1]) > 0.002) q.tilt = t;
    }
    P.props.push(q);
  };
  /** Objet posé à une altitude donnée (toits). */
  const propAt = (kind: PropKind, x: number, z: number, rot: number, s: number, v: number, y: number): void => void P.props.push({ kind, x, y, z, rot, s, v });
  /** Haie : une seule pièce sur le plat, des tronçons qui suivent la pente ailleurs. */
  const hedge = (x: number, z: number, rot: number, len: number): void => {
    const [ux, uz] = [Math.cos(rot), -Math.sin(rot)];
    const [lo, hi] = liftRange(x - Math.abs(ux) * len / 2, x + Math.abs(ux) * len / 2, z - Math.abs(uz) * len / 2, z + Math.abs(uz) * len / 2);
    const n = hi - lo < 0.12 ? 1 : Math.ceil(len / 7);
    for (let k = 0; k < n; k++) {
      const q = ((k + 0.5) / n - 0.5) * len;
      prop('haie', x + ux * q, z + uz * q, rot, len / n / 10 + (n > 1 ? 0.01 : 0), 0);
    }
  };
  const car = (x: number, z: number, rot: number, above = 0): void => {
    const t = slopeAt(x, z, 1.35);
    P.cars.push({ x, y: above + (lift(x + 1.35, z) + lift(x - 1.35, z) + lift(x, z + 1.35) + lift(x, z - 1.35)) / 4, z, rot, type: Math.floor(rnd() * 4), color: Math.floor(rnd() * 12), ...(Math.hypot(t[0], t[1]) > 0.002 ? { tilt: t } : {}) });
  };
  let signId = 0;
  const SHOPS = [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20, 21, 22]; // les autres enseignes ont leur place attitrée
  const sign = (x: number, y: number, z: number, w: number, h: number, face: number, post?: number, id = SHOPS[signId++ % SHOPS.length]): void => {
    // panneau isolé : ses poteaux partent du sol, et sa hauteur est comptée depuis là
    const g = post === undefined ? 0 : lift(x, z);
    P.signs.push({ x, y: y + g, z, w, h, face, id, post, foot: g });
  };
  const patch = (x0: number, x1: number, z0: number, z1: number, kind: Patch['kind'], y = CURB): void => void P.patches.push({ x0, x1, z0, z1, y, kind });

  /** Climatiseurs, locaux techniques et antennes sur un toit plat. */
  const roof = (v: Volume, rich = 1): void => {
    const n = Math.min(7, Math.floor((v.w * v.d) / 170) + 1) * rich;
    for (let k = 0; k < n; k++) propAt('clim', v.x + range(-0.36, 0.36) * v.w, v.z + range(-0.36, 0.36) * v.d, Math.floor(rnd() * 4) * (Math.PI / 2), range(0.8, 1.5), Math.floor(rnd() * 3), v.y + v.h);
  };

  // ------------------------------------------------------------------ gabarits
  const tower = (x: number, z: number, w: number, d: number, h: number): void => {
    const kind = rnd();
    const style = kind < 0.32 ? F.verreBleu : kind < 0.5 ? F.verreNoir : kind < 0.62 ? F.verreVert : kind < 0.82 ? F.bureauxPierre : F.artDeco;
    const glass = style === F.verreBleu || style === F.verreNoir || style === F.verreVert;
    const tint = glass ? pick(GLASS) : style === F.artDeco ? pick([0x9fd0c6, 0xe6dcc6, 0xd9c3a0]) : pick(STONE);
    const base = { x, z, style, tint, ground: F.hall, gh: 6.2 };
    if (style === F.artDeco) {
      // gratte-ciel à redents
      const a = vol({ ...base, w, d, h: h * 0.62 });
      const b = vol({ ...base, ground: -1, gh: 0, y: a.y + a.h, w: w * 0.72, d: d * 0.72, h: h * 0.24, solid: false });
      const c = vol({ ...base, ground: -1, gh: 0, y: b.y + b.h, w: w * 0.44, d: d * 0.44, h: h * 0.14, solid: false });
      propAt('antenne', x, z, 0, h > 110 ? 1.4 : 1, 0, c.y + c.h);
    } else if (rnd() < 0.45) {
      const a = vol({ ...base, w, d, h: h * range(0.55, 0.72) });
      const k = range(0.6, 0.82);
      const ox = (rnd() < 0.5 ? -1 : 1) * ((1 - k) / 2) * w;
      const b = vol({ ...base, ground: -1, gh: 0, x: x + ox, y: a.y + a.h, w: w * k, d, h: h - a.h, solid: false });
      roof(a);
      roof(b);
      propAt('antenne', b.x, z, 0, 1, 0, b.y + b.h);
    } else {
      const a = vol({ ...base, w, d, h });
      const cap = vol({ ...base, ground: -1, gh: 0, style: F.mur, tint: 0x8b9096, y: a.y + a.h, w: w * 0.55, d: d * 0.55, h: range(4, 8), solid: false });
      roof(a);
      if (h > 95) propAt('antenne', x, z, 0, 1.2, 0, cap.y + cap.h);
    }
  };

  const slabBlock = (x: number, z: number, w: number, d: number, h: number, shop: boolean, style?: number, tint?: number): Volume => {
    const s = style ?? pick([F.brique, F.stuc, F.beton, F.bureauxPierre, F.hotel, F.brique, F.stuc]);
    const col = tint ?? (s === F.brique ? pick(BRICK) : s === F.stuc || s === F.hotel ? pick(PASTEL) : pick(STONE));
    const v = vol({ x, z, w, d, h, style: s, tint: col, ground: shop ? F.boutique : F.hall, gh: shop ? 4.4 : 4 });
    roof(v);
    return v;
  };

  /** Maison sur sa parcelle, un peu de travers et plus ou moins en retrait : dans une vraie rue, aucune n'est posée au cordeau. */
  const house = (x: number, z: number, face: number, loose = 0): void => {
    // face : 0 = la rue est au sud (+z), 2 = au nord
    const dir = face === 0 ? 1 : -1;
    const w = range(10.5, 13);
    const d = range(9, 12.5);
    const tint = pick(HOUSE);
    const two = rnd() < 0.35;
    const h = two ? 5.9 : 3.3;
    const g = rnd() < 0.5 ? 'pignonX' : rnd() < 0.6 ? 'croupe' : 'pignonZ';
    const cx = x + range(-0.8, 0.8);
    z -= dir * loose * rnd();
    const frame = rigid(cx, z, range(-0.06, 0.06));
    const style = rnd() < 0.3 ? F.colonial : F.maison;
    vol({ x: cx, z, w, d, h, style, tint, top: g, frame });
    // aile ou véranda à l'arrière : le plan n'est pas toujours un rectangle
    const back = rnd();
    if (back < 0.24) vol({ x: cx + range(-2, 2), z: z - dir * (d / 2 + 2.3), w: range(5, 7), d: 4.8, h: 3.1, style, tint, top: 'pignonZ', frame });
    else if (back < 0.42) vol({ x: cx + range(-2, 2), z: z - dir * (d / 2 + 1.5), w: range(4.5, 7), d: 3.1, h: 2.6, style: F.verreVert, tint: 0xffffff, top: 'plat', frame });
    const side = rnd() < 0.5 ? -1 : 1;
    if (rnd() < 0.7) vol({ x: cx + side * (w / 2 + 2.6), z: z + dir * 1.2, w: 5.2, d: 6.4, h: 2.9, style: F.garage, tint, top: 'pignonZ', frame });
    const drive = cx + side * (w / 2 + 2.6);
    const zr = z + dir * (d / 2 + 6.4 + loose);
    patch(drive - 1.9, drive + 1.9, Math.min(z + dir * 4.4, zr), Math.max(z + dir * 4.4, zr), rnd() < 0.75 ? 'beton' : 'paves');
    if (rnd() < 0.55) car(drive, z + dir * (d / 2 + 2.6), rnd() < 0.5 ? Math.PI / 2 : -Math.PI / 2, CURB);
    if (rnd() < 0.75) prop('arbre', cx - side * range(2, 5.5), z + dir * (d / 2 + 3.4), rnd() * 6, range(0.55, 0.9), Math.floor(rnd() * 3));
    if (rnd() < 0.4) prop('palmier', cx - side * range(0, 3), z - dir * (d / 2 + 6), rnd() * 6, range(0.5, 0.75), 0);
    // fond de jardin : arbres et massifs, jamais alignés
    for (let k = Math.floor(rnd() * 3); k > 0; k--) prop('arbre', cx + side * range(1, 8), z - dir * (d / 2 + range(5, 14)), rnd() * 6, range(0.65, 1.15), Math.floor(rnd() * 3));
    for (let k = Math.floor(rnd() * 3); k > 0; k--) prop('buisson', cx - side * range(3, 7), z + dir * (d / 2 + range(1.2, 4.6)), rnd() * 6, range(0.7, 1.2), Math.floor(rnd() * 3));
    // piscine et terrasse derrière la maison
    if (rnd() < 0.3) {
      const [px, pz] = [cx - side * range(0, 2), z - dir * (d / 2 + 11)];
      patch(px - 5, px + 5, pz - 3.4, pz + 3.4, 'paves');
      patch(px - 3.6, px + 3.6, pz - 2, pz + 2, 'eau');
      prop('parasol', px + side * 4.3, pz + 2.6, rnd() * 6, 0.9, Math.floor(rnd() * 5));
    }
    prop('boite', drive - side * 2.6, z + dir * (d / 2 + 6), face === 0 ? 0 : Math.PI);
  };

  const parkedRow = (x0: number, x1: number, z: number, rot: number, fill: number): void => {
    for (let x = x0 + 1.6; x < x1 - 1.4; x += 2.75) if (rnd() < fill) car(x, z, rot + (rnd() < 0.15 ? Math.PI : 0), CURB);
  };

  /** Bateau : la bordure s'abaisse en pente douce devant une entrée, côté boulevard. `x`, `z` : milieu du passage, dans le repère du bâtiment. */
  function kerbRamp(f: Frame, x: number, z: number, half: number): void {
    const [px] = unbend(...through(f, x, z));
    const edge = EW[0].at - EW[0].w / 2;
    const y = lift(px, edge);
    P.ribbons.push({ id: 'bateau', kind: 'rampe', half, thickness: 0.2, left: [], right: [], pts: [[px, y + 0.012, edge + 1.7], [px, y + CURB / 2 + 0.012, edge + 0.85], [px, y + CURB + 0.012, edge], [px, y + CURB + 0.012, edge - 0.5]] });
  }

  /**
   * Parking à étages : quatre plateaux de 66 × 44 m et une seule grande rampe en hélice, large de deux voitures et peu pentue. On y entre tout
   * droit depuis le boulevard ; à chaque tour, elle devient plate et s'ouvre de plain-pied sur l'étage.
   */
  function carPark(cx: number, cz: number): void {
    const f = rigid(cx, cz);
    const L0 = lift(cx, cz) + CURB; // ce pâté est de niveau
    const [H, floors] = [3.5, 4];
    const [hx0, hx1, hz] = [-50, 18, 22];
    const R = { x: 34.5, r: 12.6, half: 4.5 };
    const y = (k: number): number => L0 + k * H;
    const aisles = [cz - 11, cz + 11];
    for (let k = 1; k <= floors; k++) {
      P.decks.push({ x0: cx + hx0, x1: cx + hx1, z0: cz - hz, z1: cz + hz, y: y(k), t: 0.32, frame: f, aisles });
      // jonction entre l'étage et le palier de l'hélice
      P.decks.push({ x0: cx + hx1, x1: cx + hx1 + 6, z0: cz - 8.6, z1: cz + 8.6, y: y(k) - 0.012, t: 0.3, frame: f });
    }
    // hélice : à plat sur 80° devant les étages, en pente sur le reste du tour
    const pts: [number, number, number][] = [];
    const flat = 40;
    const step = 6;
    const climb = (deg: number): number => {
      const turn = Math.floor(deg / 360);
      const t = Math.min(1, Math.max(0, (deg - 360 * turn - flat) / (360 - 2 * flat)));
      return H * (turn + (t < 0.14 ? (t * t) / 0.28 / 0.86 : t > 0.86 ? 1 - ((1 - t) ** 2) / 0.28 / 0.86 : (t - 0.07) / 0.86));
    };
    const at = (deg: number): [number, number] => [cx + R.x - R.r * Math.cos((deg * Math.PI) / 180), cz - R.r * Math.sin((deg * Math.PI) / 180)];
    // couloir d'entrée, droit, depuis le bord sud du pâté
    for (let q = 41; q > 1; q -= 4) pts.push([cx + R.x - R.r, L0 + 0.02, cz + q]);
    const before = pts.length;
    for (let deg = 0; deg <= 360 * floors + 42; deg += step) pts.push([at(deg)[0], y(0) + climb(Math.min(deg, 360 * floors)) + 0.015, at(deg)[1]]);
    const s: number[] = [0];
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const sAt = (deg: number): number => s[Math.min(s.length - 1, before + Math.round(deg / step))];
    const left: [number, number][] = [];
    for (let k = 0; k < floors; k++) left.push([sAt(360 * k + 30), sAt(360 * k + 330)]);
    P.ribbons.push({ id: 'helice', kind: 'rampe', half: R.half, thickness: 0.3, frame: f, left, right: [[sAt(20), s[s.length - 1]]], pts });
    // butée au sommet, noyau vitré et enseignes
    const box = (o: Partial<Volume> & Pick<Volume, 'x' | 'z' | 'w' | 'd' | 'h'> & { y: number }): Volume => vol({ style: F.mur, tint: 0xe6e1d6, top: 'plat', seed: 7, frame: f, ...o });
    const [ex, ez] = at(42);
    box({ x: ex - 0.4, z: ez - 0.6, w: 8.6, d: 0.35, h: 1, y: y(floors), tint: 0xe9b21d });
    const core = box({ x: cx + R.x, z: cz, w: 9.5, d: 9.5, h: floors * H + 5.5, y: L0, style: F.verreBleu, tint: 0xffffff });
    for (const face of [0, 1, 2, 3]) P.signs.push({ x: core.x + [0, 4.87, 0, -4.87][face], y: core.y + core.h - 1.8, z: core.z + [4.87, 0, -4.87, 0][face], w: 6, h: 2.6, face, id: 10, frame: f });
    for (let q = 0; q < 14; q++) {
      const a = 48 + (q * 264) / 13;
      const [px, pz] = [cx + R.x - (R.r + R.half - 0.3) * Math.cos((a * Math.PI) / 180), cz - (R.r + R.half - 0.3) * Math.sin((a * Math.PI) / 180)];
      box({ x: px, z: pz, w: 0.5, d: 0.5, h: (floors - 1) * H + climb(a) - 0.3, y: L0, top: 'aucun', tint: 0xcfcbc2 });
    }
    // poteaux entre les places, parapets au bord des plateaux
    for (let q = 0; q <= 6; q++) for (const dz of [-hz + 0.5, 0, hz - 0.5]) box({ x: cx + hx0 + 1 + q * 11, z: cz + dz, w: 0.5, d: 0.5, h: floors * H - 0.32, y: L0, top: 'aucun', tint: 0xcfcbc2 });
    for (let k = 1; k <= floors; k++) {
      const wall = (x: number, z: number, w: number, d: number): Volume => box({ x: cx + x, z: cz + z, w, d, h: 0.95, y: y(k) });
      wall(hx0 + 0.12, 0, 0.24, 2 * hz);
      for (const e of [-1, 1]) {
        wall((hx0 + hx1) / 2, e * (hz - 0.12), hx1 - hx0, 0.24);
        wall(hx1 - 0.12, e * 15.3, 0.24, 13.4); // de part et d'autre de l'ouverture sur la rampe
        wall(hx1 + 0.95, e * 8.72, 2.1, 0.24);
      }
    }
    P.signs.push({ x: cx + 12, y: L0 + 6.6, z: cz + 37.5, w: 8, h: 3, face: 0, id: 10, post: 5, foot: L0, frame: f });
    kerbRamp(f, cx + R.x - R.r, cz + 41, R.half + 0.6);
    kerbRamp(f, cx - 28, cz + 41, 5);
    for (let k = 0; k <= floors; k++)
      for (const a of [-11, 11])
        for (const row of [-5.7, 5.7])
          for (let q = 0; q < 19; q++)
            if (rnd() < [0.62, 0.55, 0.4, 0.28, 0.14][k]) {
              const [wx, wz] = through(f, cx + hx0 + 2.4 + q * 2.75, cz + a + row);
              P.cars.push({ x: wx, z: wz, y: y(k), rot: throughYaw(f, rnd() < 0.5 ? Math.PI / 2 : -Math.PI / 2), type: Math.floor(rnd() * 4), color: Math.floor(rnd() * 12), w: true });
            }
  }

  // ------------------------------------------------------------------ pâtés de maisons
  for (let i = 0; i < NS.length - 1; i++)
    for (let j = 0; j < EW.length - 1; j++) {
      const b: Block = { x0: NS[i].at + NS[i].w / 2, x1: NS[i + 1].at - NS[i + 1].w / 2, z0: EW[j + 1].at + EW[j + 1].w / 2, z1: EW[j].at - EW[j].w / 2, zone: zoneOf(i, j), i, j };
      if (b.zone === 'riviere') continue;
      P.blocks.push(b);
      const X0 = b.x0 + WALK;
      const X1 = b.x1 - WALK;
      const Z0 = b.z0 + WALK;
      const Z1 = b.z1 - WALK;
      const W = X1 - X0;
      const D = Z1 - Z0;
      const cx = (X0 + X1) / 2;
      const cz = (Z0 + Z1) / 2;
      switch (b.zone) {
        case 'centre': {
          const heart = 1 - Math.min(1, Math.hypot(cx - 95, cz + 560) / 330);
          const H = (): number => lerp(40, 205, heart * heart) * range(0.72, 1.28);
          const t = rnd();
          if (t < 0.4) {
            // deux tours et une esplanade plantée
            const w1 = range(36, 44);
            const w2 = range(28, 36);
            patch(X0, X1, Z0, Z1, 'paves');
            tower(X0 + w1 / 2 + 2, cz + range(-6, 6), w1, Math.min(D - 18, range(34, 48)), H());
            tower(X1 - w2 / 2 - 2, cz + range(-10, 10), w2, Math.min(D - 24, range(30, 40)), H() * 0.8);
            for (let k = 0; k < 6; k++) prop('arbre', X0 + w1 + 6 + rnd() * Math.max(W - w1 - w2 - 12, 1), Z0 + 5 + rnd() * (D - 10), rnd() * 6, range(0.6, 0.9), 1);
          } else if (t < 0.75) {
            // socle commerçant et tour en retrait
            const p = vol({ x: cx, z: cz, w: W - 2, d: D - 2, h: 13.2, style: pick([F.bureauxPierre, F.beton]), ground: F.boutique, gh: 5, tint: pick(STONE) });
            const w = range(34, 46);
            const d = range(32, 42);
            const style = pick([F.verreBleu, F.verreNoir, F.bureauxPierre, F.verreVert, F.hotel]);
            const q = vol({ x: cx + range(-14, 14), z: cz + range(-8, 8), y: p.y + p.h, w, d, h: H(), style, tint: style <= 1 || style === F.verreVert ? pick(GLASS) : pick(STONE), solid: false });
            roof(p, 0.6);
            roof(q);
            propAt('antenne', q.x, q.z, 0, 1, 0, q.y + q.h);
          } else {
            // quatre immeubles autour d'une ruelle
            const w = (W - 7) / 2;
            const d = (D - 7) / 2;
            for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
              const h = H() * range(0.3, 0.75);
              if (h > 62) tower(cx + sx * (w / 2 + 3.5), cz + sz * (d / 2 + 3.5), w, d, h);
              else slabBlock(cx + sx * (w / 2 + 3.5), cz + sz * (d / 2 + 3.5), w, d, Math.max(h, 17), true);
            }
          }
          break;
        }
        case 'immeubles': {
          const n = rnd() < 0.5 ? 3 : 4;
          let x = X0;
          for (let k = 0; k < n; k++) {
            const w = (W * [0.36, 0.3, 0.34, 0.25][k]) / (n === 4 ? 1.25 : 1);
            const deep = Math.min(D * 0.42, 34);
            for (const s of [-1, 1]) slabBlock(x + w / 2, cz + s * (D / 2 - deep / 2), w - 0.6, deep, range(14, i === 7 || i === 2 ? 42 : 30), rnd() < 0.7);
            x += w;
          }
          patch(X0, X1, cz - D * 0.07, cz + D * 0.07, 'parking');
          break;
        }
        case 'commerces': {
          // deux rangées de boutiques, parking derrière
          for (const s of [-1, 1]) {
            let x = X0;
            while (x < X1 - 8) {
              const w = Math.min(range(11, 21), X1 - x);
              const d = range(17, 23);
              const h = rnd() < 0.24 ? range(9, 14) : range(5.4, 7.2);
              const v = vol({ x: x + w / 2, z: cz + s * (D / 2 - d / 2), w: w - 0.25, d, h, style: pick([F.stuc, F.brique, F.stuc, F.beton]), ground: F.boutique, gh: 4.2, tint: rnd() < 0.3 ? pick(BRICK) : pick(PASTEL) });
              roof(v, 0.6);
              sign(v.x, v.y + 4.95, v.z + s * (d / 2 + 0.12), Math.min(w * 0.72, 9), 1.15, s > 0 ? 0 : 2);
              if (rnd() < 0.3) sign(v.x + range(-3, 3), v.y + h + 1.76, v.z + s * (d / 2 - 1.4), range(5, 8), 2.4, s > 0 ? 0 : 2);
              x += w;
            }
          }
          patch(X0, X1, cz - D / 2 + 24, cz + D / 2 - 24, 'parking');
          parkedRow(X0 + 6, X1 - 6, cz + 5.5, Math.PI / 2, 0.6);
          parkedRow(X0 + 6, X1 - 6, cz - 5.5, -Math.PI / 2, 0.5);
          break;
        }
        case 'plage': {
          // hôtels et immeubles pastel, terrasses face à la mer
          let z = Z0;
          while (z < Z1 - 12) {
            const d = Math.min(range(20, 32), Z1 - z);
            const h = range(11, 25);
            const v = slabBlock(X0 + 15, z + d / 2, 30, d - 1, h, true, pick([F.hotel, F.stuc, F.hotel]), pick(PASTEL));
            if (rnd() < 0.7) sign(v.x - 15.12, v.y + h - 2.6, v.z, Math.min(d * 0.6, 12), 2, 3);
            z += d;
          }
          let x = X0 + 36;
          while (x < X1 - 10) {
            const w = Math.min(range(16, 24), X1 - x);
            for (const s of [-1, 1]) slabBlock(x + w / 2, cz + s * (D / 2 - 12), w - 0.8, 24, range(8, 17), rnd() < 0.5, F.stuc, pick(PASTEL));
            x += w;
          }
          patch(X0 + 31, X1, cz - 12, cz + 12, 'parking');
          parkedRow(X0 + 36, X1 - 4, cz + 7, Math.PI / 2, 0.6);
          break;
        }
        case 'maisons': {
          patch(X0, X1, Z0, Z1, 'herbe');
          const n = Math.floor(W / 20);
          for (let k = 0; k < n; k++) {
            const x = X0 + ((k + 0.5) * W) / n;
            house(x, Z1 - 6.6 - 6, 0);
            house(x, Z0 + 6.6 + 6, 2);
          }
          for (let k = 1; k < n; k++) hedge(X0 + (k * W) / n, cz, Math.PI / 2, D - 18);
          hedge(cx, cz, 0, W - 4);
          break;
        }
        case 'usines': {
          patch(X0, X1, Z0, Z1, 'beton');
          const two = rnd() < 0.6;
          const h = range(8, 13);
          if (two) {
            const w = W * 0.44;
            vol({ x: X0 + w / 2, z: cz, w, d: D - 6, h, style: F.tole, tint: pick(METAL), top: 'pignonZ' });
            vol({ x: X1 - w / 2, z: cz - 10, w, d: D * 0.6, h: h * 0.85, style: rnd() < 0.5 ? F.brique : F.tole, tint: rnd() < 0.5 ? pick(BRICK) : pick(METAL) });
          } else vol({ x: cx, z: cz - 8, w: W - 14, d: D - 30, h, style: F.tole, tint: pick(METAL) });
          for (let k = 0; k < 7; k++) prop('conteneur', X1 - 9 - (k % 3) * 13, Z1 - 5 - (k % 2) * 3.2, 0, 1, Math.floor(rnd() * 6), CURB + (k > 4 ? 2.6 : 0));
          if (rnd() < 0.4) prop('chateau', X0 + 9, Z1 - 9, 0, 1, 0);
          break;
        }
        case 'parc': {
          patch(X0, X1, Z0, Z1, 'herbe');
          patch(cx - 2, cx + 2, Z0, Z1, 'paves');
          patch(X0, X1, cz - 2, cz + 2, 'paves');
          for (let k = 0; k < 34; k++) {
            const x = X0 + 4 + rnd() * (W - 8);
            const z = Z0 + 4 + rnd() * (D - 8);
            if (Math.abs(x - cx) < 4 || Math.abs(z - cz) < 4) continue;
            prop(rnd() < 0.25 ? 'palmier' : 'arbre', x, z, rnd() * 6, range(0.8, 1.3), Math.floor(rnd() * 3));
          }
          for (let k = 0; k < 8; k++) prop('banc', cx + (k % 2 ? 3 : -3), Z0 + 8 + k * 10, k % 2 ? -Math.PI / 2 : Math.PI / 2);
          break;
        }
        case 'place': {
          // hôtel de ville : tour blanche au bout d'une place à bassins
          patch(X0, X1, Z0, Z1, 'paves');
          vol({ x: cx, z: Z0 + 20, w: 78, d: 30, h: 21, style: F.bureauxPierre, ground: F.hall, gh: 6, tint: 0xf1ece0 });
          const hall = P.volumes[P.volumes.length - 1];
          const a = vol({ x: cx, z: Z0 + 20, y: hall.y + 21, w: 26, d: 24, h: 62, style: F.artDeco, tint: 0xf4f0e6, solid: false });
          vol({ x: cx, z: Z0 + 20, y: a.y + a.h, w: 18, d: 17, h: 12, style: F.artDeco, tint: 0xf4f0e6, top: 'croupe', solid: false });
          patch(cx - 26, cx + 26, Z1 - 30, Z1 - 20, 'eau');
          for (const s of [-1, 1]) for (let k = 0; k < 7; k++) prop('palmier', cx + s * 32, Z0 + 42 + k * 7, rnd() * 6, 1, 0);
          break;
        }
        case 'station': {
          patch(X0, X1, Z0, Z1, 'beton');
          const v = vol({ x: X0 + 14, z: cz + 6, w: 22, d: 14, h: 4.8, style: F.stuc, ground: F.boutique, gh: 4.2, tint: 0xf3f1ec });
          roof(v);
          sign(v.x + 11.12, v.y + 4.16, v.z, 9, 1.2, 1, undefined, 3);
          // l'auvent, les pompes et les pompistes sont dans `stations.ts` ; ici, les deux passages abaissés dans le trottoir du boulevard
          const st = site('essence1').frame;
          for (const u of [-35, 31]) kerbRamp(st, st.x + u, st.z + 17, 5.2);
          sign(X1 - 5, 8.6, Z1 - 5, 5.4, 4, 0, 6.6, 3);
          // diner et motel au fond
          const m = vol({ x: cx + 8, z: Z0 + 9, w: W - 22, d: 13, h: 6.6, style: F.hotel, ground: F.hall, gh: 3.3, tint: 0xf5cfae });
          sign(m.x, m.y + m.h + 2.06, m.z + 5, 16, 3, 0, undefined, 0);
          parkedRow(cx - 18, cx + 34, Z0 + 20, Math.PI / 2, 0.55);
          break;
        }
        case 'garage': {
          // le grand garage Driftlab occupe tout le pâté (`garage/site.ts`) : ici, son parvis, les voitures exposées et ses abords
          patch(X0, X1, Z0, Z1, 'beton');
          for (const [kx, kz] of [[X0 + 3, Z1 - 4], [X1 - 3, Z1 - 4], [X0 + 3, Z0 + 4], [X1 - 3, Z0 + 4]]) prop('palmier', kx, kz, rnd() * 6, range(0.95, 1.15), 0);
          const g = GARAGE_FRAME;
          const floor = lift(g.x, g.z) + CURB;
          const show = (x: number, z: number, yaw: number, up: number): void => {
            const [wx, wz] = through(g, g.x + x, g.z + z);
            P.cars.push({ x: wx, z: wz, y: floor + up, rot: throughYaw(g, yaw), type: Math.floor(rnd() * 4), color: Math.floor(rnd() * 12), w: true });
          };
          for (const x of [-9, 0, 9]) show(x, 0.6, -Math.PI / 2 + 0.35, 0.19);
          for (const x of [-30, -24, 24, 30]) show(x, -27, Math.PI / 2, 1.75);
          for (const side of [-1, 1]) for (let k = 0; k < 6; k++) if (rnd() < 0.7) show(side * 46, 13 + k * 2.9, side > 0 ? Math.PI : 0, 0.02);
          for (const x of [-22, 22]) kerbRamp(g, g.x + x, g.z + 41, 5.5);
          break;
        }
        case 'terrain': {
          // terrain de basket, skatepark et petit parking
          patch(X0, X1, Z0, Z1, 'herbe');
          patch(X0 + 5, X0 + 37, Z0 + 8, Z0 + 27, 'asphalte');
          patch(X0 + 5, X0 + 37, Z0 + 34, Z0 + 53, 'asphalte');
          patch(X1 - 60, X1 - 6, Z0 + 10, Z1 - 10, 'beton');
          for (let k = 0; k < 10; k++) prop('arbre', X0 + 4 + rnd() * (W - 8), rnd() < 0.5 ? Z0 + 3 : Z1 - 3, rnd() * 6, range(0.8, 1.1), 0);
          break;
        }
        case 'parking': {
          patch(X0, X1, Z0, Z1, 'parking');
          carPark(cx, cz);
          break;
        }
        default:
          break;
      }
    }

  // ------------------------------------------------------------------ mobilier de rue
  const inPlan = (x: number, z: number): boolean => blockIndex(x, z) !== null;
  for (const [si, s] of NS.entries()) {
    const big = s.w >= 16;
    for (let j = 0; j < EW.length - 1; j++) {
      const z1 = EW[j].at - EW[j].w / 2;
      const z0 = EW[j + 1].at + EW[j + 1].w / 2;
      for (const side of [-1, 1]) {
        const x = s.at + side * (s.w / 2 + 0.75);
        const free = side < 0 ? inPlan(x - 2, (z0 + z1) / 2) : inPlan(x + 2, (z0 + z1) / 2);
        if (!free && !(si === 0 && side < 0)) continue;
        furnish(x, z0, z1, side, s.at, big, si);
      }
    }
  }
  function furnish(x: number, z0: number, z1: number, side: number, at: number, big: boolean, si: number): void {
    const L = z1 - z0;
    const lamps = Math.floor(L / 31);
    const face = side < 0 ? 0 : Math.PI; // le bras du lampadaire va vers la chaussée
    for (let k = 0; k < lamps; k++) prop('lampadaire', x, z0 + ((k + (side < 0 ? 0.3 : 0.75)) * L) / lamps, face, 1, 0);
    if (si === 0 && side < 0 && z0 > -745 && z0 < -725) z0 += 16; // entrée de la jetée
    if (si === 0 && side < 0 && z1 < -735 && z1 > -755) z1 -= 10;
    const b = blockIndex(x + side * 2, (z0 + z1) / 2);
    const zone = b ? zoneOf(b[0], b[1]) : 'plage';
    const palms = si === 0 || (big && zone !== 'usines');
    const step = palms ? 13 : 11;
    for (let z = z0 + 6; z < z1 - 5; z += step) {
      if (zone === 'usines' || (zone === 'commerces' && !palms && rnd() < 0.5)) continue;
      prop(palms ? 'palmier' : 'arbre', x + side * 0.5, z + range(-0.6, 0.6), rnd() * 6, palms ? range(0.9, 1.2) : range(0.6, 0.85), Math.floor(rnd() * 3));
    }
    if (zone !== 'maisons' && zone !== 'usines') {
      prop('poubelle', x + side * 0.4, z0 + 9.5, 0);
      prop('banc', x + side * 1.3, lerp(z0, z1, 0.5), side < 0 ? Math.PI / 2 : -Math.PI / 2);
      if (big && rnd() < 0.6) prop('abribus', x + side * 1.6, lerp(z0, z1, 0.32), side < 0 ? Math.PI / 2 : -Math.PI / 2);
      for (let z = z0 + 12; z < z1 - 10; z += 13) if (!big) prop('parcmetre', x - side * 0.25, z, 0);
    }
    prop('borne', x - side * 0.1, z1 - 7.5, 0);
    // voitures garées le long du trottoir
    if (at === NS[0].at && side < 0) return;
    const fill = zone === 'maisons' ? 0.26 : zone === 'usines' ? 0.2 : 0.48;
    for (let z = z0 + 9; z < z1 - 9; z += 6.4) if (rnd() < fill) car(at + side * (s0(at) - 1.25), z + range(-0.3, 0.3), side < 0 ? -Math.PI / 2 : Math.PI / 2);
  }
  function s0(at: number): number {
    return (NS.find((q) => q.at === at)?.w ?? 13) / 2;
  }
  for (const [sj, s] of EW.entries()) {
    const big = s.w >= 20;
    for (let i = 0; i < NS.length - 1; i++) {
      if (i === 9) continue;
      const x0 = NS[i].at + NS[i].w / 2;
      const x1 = NS[i + 1].at - NS[i + 1].w / 2;
      const L = x1 - x0;
      for (const side of [-1, 1]) {
        const z = s.at + side * (s.w / 2 + 0.75);
        const open = sj === 0 && side > 0; // côté sud du boulevard : talus de l'autoroute
        if (sj === EW.length - 1 && side < 0) continue;
        const lamps = Math.floor(L / 31);
        for (let k = 0; k < lamps; k++) prop('lampadaire', x0 + ((k + (side > 0 ? 0.25 : sj === 0 ? 0.75 : 0.7)) * L) / lamps, z, side < 0 ? -Math.PI / 2 : Math.PI / 2, 1, 0);
        const b = blockIndex((x0 + x1) / 2, z + side * 2);
        const zone = b ? zoneOf(b[0], b[1]) : 'commerces';
        const palms = big && zone !== 'usines';
        for (let x = x0 + 6; x < x1 - 5; x += palms ? 13 : 11) {
          if (zone === 'usines' || (zone === 'commerces' && !palms && rnd() < 0.4)) continue;
          prop(palms ? 'palmier' : 'arbre', x + range(-0.6, 0.6), z + side * 0.5, rnd() * 6, palms ? range(0.9, 1.25) : range(0.6, 0.85), Math.floor(rnd() * 3));
        }
        if (!open && zone !== 'maisons' && zone !== 'usines') {
          prop('poubelle', x0 + 9.5, z + side * 0.4, 0);
          prop('banc', lerp(x0, x1, 0.44), z + side * 1.3, side < 0 ? Math.PI : 0);
          if (!big) for (let x = x0 + 12; x < x1 - 10; x += 13) prop('parcmetre', x, z - side * 0.25, 0);
          if (big && rnd() < 0.7) prop('abribus', lerp(x0, x1, 0.7), z + side * 1.6, side < 0 ? Math.PI : 0);
        }
        prop('borne', x0 + 7.5, z - side * 0.1, 0);
        if (open) continue;
        const fill = zone === 'maisons' ? 0.26 : zone === 'usines' ? 0.2 : 0.46;
        for (let x = x0 + 9; x < x1 - 9; x += 6.4) if (rnd() < fill) car(x + range(-0.3, 0.3), s.at + side * (s.w / 2 - 1.25), side < 0 ? Math.PI : 0);
      }
      // terre-plein du boulevard : double rangée de palmiers
      if (sj === 0) for (let x = x0 + 8; x < x1 - 7; x += 11) prop('palmier', x, s.at + (Math.round(x / 11) % 2 ? 0.7 : -0.7), rnd() * 6, range(1.05, 1.3), 0, CURB);
    }
  }
  // feux aux grands carrefours
  for (let i = 0; i < NS.length; i++)
    for (let j = 0; j < EW.length - 1; j++) {
      if (NS[i].w < 16 && EW[j].w < 20) continue;
      if (i === 0 && EW[j].w < 20) continue;
      const hx = NS[i].w / 2 + 1;
      if (i === 9) continue; // le pont commence aussitôt
      const hz = EW[j].w / 2 + 1;
      // chacun est au-delà du carrefour, face à ceux qui arrivent
      prop('feu', NS[i].at + hx, EW[j].at - hz, 0, 1, 0);
      const pier = i === 0 ? 5 : 0; // la jetée est plus large que l'avenue
      prop('feu', NS[i].at - hx, EW[j].at + hz + pier, Math.PI, 1, 0);
      prop('feu', NS[i].at + hx, EW[j].at + hz, -Math.PI / 2, 1, 1);
      prop('feu', NS[i].at - hx, EW[j].at - hz - pier, Math.PI / 2, 1, 1);
    }

  // ------------------------------------------------------------------ plage et jetée
  for (let z = -1160; z < -260; z += 24) {
    if (Math.abs(z + 740) < 26) continue;
    prop('palmier', -567, z, rnd() * 6, range(0.95, 1.3), 0, 0);
    if (rnd() < 0.7) prop('parasol', range(-606, -588), z + range(-8, 8), rnd() * 6, 1, Math.floor(rnd() * 5), groundHeight(-597, z));
  }
  for (const z of [-1010, -620, -430]) prop('cabine', -590, z, Math.PI / 2, 1, 0, groundHeight(-590, z));
  P.ribbons.push({ id: 'jetee', kind: 'jetee', half: 13, thickness: 0.7, left: [[34, 330]], right: [[34, 330]], pts: line([-556, 0, -740], [-582, 1.6, -740], 3).concat(line([-592, 2, -740], [-886, 2, -740], 30)) });
  vol({ x: -690, y: 2, z: -733, w: 34, d: 9, h: 5, style: F.stuc, ground: F.boutique, gh: 4, tint: 0xbfe0dd });
  vol({ x: -640, y: 2, z: -747.5, w: 26, d: 8, h: 4.6, style: F.stuc, ground: F.boutique, gh: 4, tint: 0xf5c9a8 });
  vol({ x: -760, y: 2, z: -747.5, w: 40, d: 8, h: 6.5, style: F.stuc, ground: F.boutique, gh: 4.2, tint: 0xf2dfa0 });
  sign(-690, 8.4, -737.4, 18, 2.2, 2, undefined, 12);
  sign(-760, 9.8, -743.4, 20, 2.4, 0, undefined, 13);
  sign(-572, 7.5, -740, 22, 3, 1, 5.6, 14);

  // ------------------------------------------------------------------ autoroute surélevée et ses quatre bretelles
  const fy = FREEWAY.y;
  const fz = FREEWAY.z;
  const fh = FREEWAY.half;
  const gate: [number, number][] = [
    [FREEWAY.x0, 28],
    [128, 332],
    [432, FREEWAY.x1],
  ];
  const along = gate.map(([a, b]) => [a - FREEWAY.x0, b - FREEWAY.x0] as [number, number]);
  P.ribbons.push({ id: 'autoroute', kind: 'autoroute', half: fh, thickness: 1.1, left: along, right: along, pts: line([FREEWAY.x0, fy, fz], [FREEWAY.x1, fy, fz], 86) });
  // descente aux deux extrémités : l'autoroute rejoint le sol
  P.ribbons.push({ id: 'fin-est', kind: 'autoroute', half: fh, thickness: 1.1, left: [[0, 150]], right: [[0, 150]], pts: slope([FREEWAY.x1, fy, fz], [FREEWAY.x1 + 160, 0.02, fz], 16) });
  // la rampe longe l'autoroute puis s'y raccorde en biseau
  for (const s of [-1, 1]) {
    const zr = fz + s * (fh + 4.4);
    const up = slope([240, 0.02, zr], [360, fy, zr], 14).concat([[384, fy, fz + s * (fh + 2.4)], [408, fy, fz + s * (fh - 0.6)], [434, fy, fz + s * (fh - 3.6)]]);
    const dn = slope([220, 0.02, zr], [100, fy, zr], 14).concat([[76, fy, fz + s * (fh + 2.4)], [52, fy, fz + s * (fh - 0.6)], [26, fy, fz + s * (fh - 3.6)]]);
    P.ribbons.push({ id: `bretelle-est-${s}`, kind: 'bretelle', half: 3.7, thickness: 0.8, left: s > 0 ? [[4, 116]] : [[4, 190]], right: s > 0 ? [[4, 190]] : [[4, 116]], pts: up });
    P.ribbons.push({ id: `bretelle-ouest-${s}`, kind: 'bretelle', half: 3.7, thickness: 0.8, left: s > 0 ? [[4, 190]] : [[4, 116]], right: s > 0 ? [[4, 116]] : [[4, 190]], pts: dn });
  }
  for (let x = FREEWAY.x0 + 20; x < FREEWAY.x1; x += 40) {
    if (NS.some((s) => Math.abs(s.at - x) < s.w / 2 + 3) || Math.abs(x - RIVER.x) < RIVER.top + 1) continue;
    for (const s of [-1, 1]) vol({ x, y: 0, z: fz + s * 7.5, w: 1.8, d: 2.6, h: fy - 1.1, style: F.mur, tint: 0xb6b2aa, top: 'aucun' });
  }
  for (const x of [-440, -100, 170, 480, 900]) {
    // un panneau pour chaque sens, face à ceux qui arrivent
    sign(x, fy + 7.2, fz + 6.6, 11, 3.2, 3, undefined, x < -100 ? 16 : x < 300 ? 15 : 19);
    sign(x, fy + 7.2, fz - 6.6, 11, 3.2, 1, undefined, x < 300 ? 16 : x < 600 ? 18 : 15);
    for (const o of [-fh + 0.4, 0, fh - 0.4]) prop('poteau', x, fz + o, 0, 1, 1, fy);
  }

  // ------------------------------------------------------------------ ponts de la rivière
  for (const s of EW) P.ribbons.push({ id: `pont${s.at}`, kind: 'pont', half: s.w / 2 + WALK - 0.4, thickness: 0.9, left: [[1, 2 * RIVER.top + 5]], right: [[1, 2 * RIVER.top + 5]], pts: line([RIVER.x - RIVER.top - 3, 0, s.at], [RIVER.x + RIVER.top + 3, 0, s.at], 4) });
  for (const s of EW) for (const x of [RIVER.x - 8, RIVER.x + 8]) vol({ x, y: -RIVER.depth, z: s.at, w: 1.6, d: s.w - 2, h: RIVER.depth - 0.9, style: F.mur, tint: 0xb9b4aa, top: 'aucun' });

  // ------------------------------------------------------------------ route des collines, observatoire
  const ty = HILL_TOP.y;
  const ox = 492;
  const oz = -1772;
  patch(LOT.x0, LOT.x1, LOT.z0, LOT.z1, 'asphalte', ty + 0.02);
  patch(ox - 28, ox + 28, LOT.z1, oz + 16, 'paves', ty + 0.03);
  vol({ x: ox, y: ty, z: oz, w: 46, d: 15, h: 8, style: F.bureauxPierre, ground: F.hall, gh: 4.6, tint: 0xf5f1e7 });
  vol({ x: ox, y: ty, z: oz - 1, w: 16, d: 19, h: 11.5, style: F.artDeco, tint: 0xf5f1e7 });
  prop('coupole', ox, oz - 1, 0, 1.25, 0, ty + 11.5);
  for (const s of [-1, 1]) {
    vol({ x: ox + s * 26, y: ty, z: oz, w: 9, d: 9, h: 9.4, style: F.artDeco, tint: 0xf5f1e7 });
    prop('coupole', ox + s * 26, oz, 0, 0.78, 0, ty + 9.4);
  }
  for (let k = 0; k < 14; k++) car(LOT.x0 + 26 + k * 2.75 * 1.4, LOT.z0 + 4.4, Math.PI / 2, ty + 0.02);
  for (let k = 0; k < 6; k++) prop('lampadaire', LOT.x0 + 10 + k * 14, LOT.z0 - 1.2, -Math.PI / 2, 1, 0, ty);
  for (let k = 0; k < 9; k++) prop('arbre', ox + range(-34, 34), oz + 22 + rnd() * 14, rnd() * 6, range(0.7, 1.1), 2, ty - 0.1);
  prop('lettres', 30, -1775, 0, 1, 0, 0); // versant visible de presque toute la ville

  // ------------------------------------------------------------------ port à conteneurs
  patch(-596, -300, -180, 330, 'beton', 0);
  for (let r = 0; r < 7; r++)
    for (let c = 0; c < 9; c++) {
      if (rnd() < 0.2) continue;
      const n = 1 + Math.floor(rnd() * 3.4);
      const x = -545 + c * 25;
      const z = -120 + r * 34;
      for (const dz of [0, 2.7, 5.4]) for (let k = 0; k < n; k++) if (rnd() < 0.86) prop('conteneur', x, z + dz, 0, 1, Math.floor(rnd() * 6), 2.6 * k);
    }
  for (const z of [-70, 60, 190]) vol({ x: -588, y: 0, z, w: 14, d: 20, h: 0.4, style: F.mur, tint: 0xe2b13c, top: 'aucun', solid: false });
  vol({ x: -330, y: 0, z: 290, w: 44, d: 60, h: 11, style: F.tole, tint: METAL[1], top: 'pignonZ' });
  vol({ x: -330, y: 0, z: 215, w: 40, d: 26, h: 7.5, style: F.beton, ground: F.hall, gh: 4, tint: STONE[1] });

  for (const z of [-60, 80, 220]) prop('grue', -583, z, 0, 1, 0, 0);
  for (const z of [-60, 80, 220]) for (const [dx, dz] of [[-11, -9], [-11, 9], [11, -9], [11, 9]]) vol({ x: -583 + dx, y: 0, z: z + dz, w: 1.3, d: 1.3, h: 12, style: F.mur, tint: 0xd8482b, top: 'aucun' });

  // ------------------------------------------------------------------ sud : sous l'autoroute, friches, cuves et entrepôts
  for (let i = 1; i < NS.length - 1; i++) {
    if (i === 9) continue;
    const x0 = NS[i].at + NS[i].w / 2 + 0.6;
    const x1 = NS[i + 1].at - NS[i + 1].w / 2 - 0.6;
    patch(x0, x1, -283.5, -237.5, 'herbe', 0);
    for (let k = 0; k < 9; k++) prop(rnd() < 0.7 ? 'palmier' : 'arbre', x0 + 5 + rnd() * (x1 - x0 - 10), range(-279, -246), rnd() * 6, range(0.8, 1.35), Math.floor(rnd() * 3), 0);
    if (rnd() < 0.8) {
      const x = lerp(x0, x1, range(0.3, 0.7));
      sign(x, 11.5, -252, 14, 5, 2, 9);
    }
    // parking sous le tablier
    patch(x0, x1, -196, -178, 'asphalte', 0);
  }
  const yard = (i: number, z0: number, z1: number, f: (x0: number, x1: number, cx: number, cz: number) => void): void => {
    const x0 = NS[i].at + NS[i].w / 2 + 2;
    const x1 = NS[i + 1].at - NS[i + 1].w / 2 - 2;
    f(x0, x1, (x0 + x1) / 2, (z0 + z1) / 2);
  };
  // cinéma en plein air
  yard(2, -165, 150, (x0, x1, cx) => {
    patch(x0, x1, -165, -10, 'terre', 0);
    vol({ x: cx, y: 0, z: -158, w: 44, d: 2.4, h: 17, style: F.mur, tint: 0xf4f2ec });
    sign(cx, 9.6, -156.7, 40, 13, 0, undefined, 5);
    for (let r = 0; r < 6; r++) for (let x = x0 + 8; x < x1 - 8; x += 3.4) if (rnd() < 0.42) car(x, -122 + r * 17, Math.PI / 2 + range(-0.06, 0.06), 0);
    vol({ x: cx, y: 0, z: -60, w: 12, d: 7, h: 3.4, style: F.stuc, ground: F.boutique, gh: 3.2, tint: 0xf5c9a8 });
    patch(x0, x1, 0, 150, 'terre', 0);
    for (let k = 0; k < 5; k++) prop('derrick', x0 + 16 + (k % 3) * 34, 40 + Math.floor(k / 3) * 56, k * 1.3, 1, k, 0);
  });
  yard(6, -170, 150, (x0, x1, cx) => {
    patch(x0, x1, -172, 150, 'beton', 0);
    vol({ x: cx - 4, y: 0, z: -124, w: 82, d: 48, h: 11, style: F.tole, ground: F.garage, gh: 5, tint: METAL[1], top: 'pignonX' });
    vol({ x: cx + 6, y: 0, z: 2, w: 74, d: 60, h: 13, style: F.tole, ground: F.garage, gh: 5, tint: METAL[3] });
    vol({ x: cx - 10, y: 0, z: 108, w: 60, d: 40, h: 9, style: F.brique, tint: BRICK[1], top: 'pignonZ' });
    for (let k = 0; k < 14; k++) prop('conteneur', x0 + 12 + (k % 7) * 13.4, -68 + Math.floor(k / 7) * 3.1, 0, 1, Math.floor(rnd() * 6), 0);
  });
  yard(7, -170, 150, (x0, x1, cx) => {
    patch(x0, x1, -172, 150, 'terre', 0);
    for (let k = 0; k < 6; k++) prop('citerne', cx - 34 + (k % 3) * 31, -132 + Math.floor(k / 3) * 32, 0, 1, k, 0);
    for (let k = 0; k < 7; k++) prop('derrick', x0 + 14 + (k % 3) * 38, -44 + Math.floor(k / 3) * 46, k * 0.9, 1, k, 0);
    prop('cheminee', x1 - 12, 118, 0, 1, 0, 0);
    vol({ x: x1 - 30, y: 0, z: 112, w: 24, d: 34, h: 12, style: F.brique, tint: BRICK[3] });
  });
  // friche : terre battue pour jouer, tas et conteneurs autour
  yard(8, -170, 150, (x0, x1) => {
    // au nord, la grande station électrique (`stations.ts`) sur une esplanade en béton, avec son salon d'attente
    patch(x0, x1, -172, -56, 'beton', 0);
    patch(x0, x1, -56, 150, 'terre', 0);
    P.volumes.push({ x: (x0 + x1) / 2, y: 0, z: -158, w: 34, h: 4.6, d: 11, style: F.verreVert, ground: F.hall, gh: 3.9, tint: 0xe6ece6, seed: 41, top: 'plat', solid: true });
    for (let k = 0; k < 9; k++) {
      const v = Math.floor(rnd() * 6);
      if (k > 3) prop('conteneur', x0 + 7 + (k % 2) * 66, -160 + k * 34, k % 3 ? 0 : Math.PI / 2, 1, v, 0);
    }
  });
  yard(10, -170, 150, (x0, x1, cx) => {
    patch(x0, x1, -172, 150, 'beton', 0);
    vol({ x: cx, y: 0, z: -96, w: 84, d: 84, h: 15, style: F.brique, tint: BRICK[0] });
    vol({ x: cx - 18, y: 15, z: -96, w: 30, d: 60, h: 8, style: F.beton, tint: STONE[3], solid: false });
    for (const dz of [-34, -14, 6]) prop('cheminee', cx + 28, -96 + dz, 0, 1.2, 0, 15);
    vol({ x: cx, y: 0, z: 60, w: 90, d: 70, h: 10, style: F.tole, tint: METAL[4], top: 'pignonX' });
  });
  yard(11, -170, 150, (x0, x1, cx) => {
    patch(x0, x1, -172, 150, 'beton', 0);
    for (let k = 0; k < 4; k++) vol({ x: cx + (k % 2 ? 26 : -26), y: 0, z: -120 + Math.floor(k / 2) * 110, w: 44, d: 76, h: 10 + k, style: F.tole, ground: F.garage, gh: 5, tint: METAL[k], top: k % 2 ? 'plat' : 'pignonZ' });
  });
  // ------------------------------------------------------------------ banlieues : de vraies rues, avec trottoirs, jardins et petits commerces
  for (const { x0, x1, z0, z1, est } of PLOTS) {
    P.blocks.push({ x0, x1, z0, z1, zone: 'banlieue', i: -1, j: -1 });
    const [X0, X1, Z0, Z1] = [x0 + WALK - 1, x1 - WALK + 1, z0 + WALK - 1, z1 - WALK + 1];
    const [W, D, cx, cz] = [X1 - X0, Z1 - Z0, (X0 + X1) / 2, (Z0 + Z1) / 2];
    const t = rnd();
    if (t < 0.74) {
      patch(X0, X1, Z0, Z1, 'herbe');
      const n = rnd() < 0.7 ? 5 : 4;
      for (let k = 0; k < n; k++) {
        const x = X0 + ((k + 0.5) * W) / n;
        if (rnd() < 0.96) house(x, Z1 - 12.4, 0, est ? 7 : 4);
        if (rnd() < 0.96) house(x, Z0 + 12.4, 2, est ? 7 : 4);
      }
      for (let k = 1; k < n; k++) if (rnd() < 0.7) hedge(X0 + (k * W) / n, cz, Math.PI / 2, D - 22);
      if (rnd() < 0.8) hedge(cx, cz, 0, W - 4);
      for (let k = 0; k < 5; k++) prop('arbre', X0 + rnd() * W, cz + range(-9, 9), rnd() * 6, range(0.7, 1.15), Math.floor(rnd() * 3));
    } else if (t < 0.83) {
      // square : allées, arbres, étang
      patch(X0, X1, Z0, Z1, 'herbe');
      patch(X0, X1, cz - 1.6, cz + 1.6, 'paves');
      patch(cx - 24, cx - 6, cz + 9, cz + 21, 'eau');
      for (let k = 0; k < 26; k++) {
        const [x, z] = [X0 + 4 + rnd() * (W - 8), Z0 + 4 + rnd() * (D - 8)];
        if (Math.abs(z - cz) < 3.5 || (x > cx - 27 && x < cx - 3 && z > cz + 6 && z < cz + 24)) continue;
        prop(rnd() < 0.15 ? 'palmier' : 'arbre', x, z, rnd() * 6, range(0.8, 1.35), Math.floor(rnd() * 3));
      }
      for (let k = 0; k < 6; k++) prop('banc', X0 + 12 + k * 17, cz + (k % 2 ? 2.6 : -2.6), k % 2 ? 0 : Math.PI);
    } else if (t < 0.92) {
      // commerces de quartier et leur parking
      patch(X0, X1, Z0, Z1, 'parking');
      let x = X0 + 4;
      while (x < X1 - 14) {
        const w = Math.min(range(13, 22), X1 - 4 - x);
        const v = vol({ x: x + w / 2, z: Z0 + 13, w: w - 0.3, d: 20, h: range(5.4, 7.6), style: pick([F.stuc, F.brique, F.beton]), ground: F.boutique, gh: 4.2, tint: pick(PASTEL) });
        roof(v, 0.5);
        sign(v.x, v.y + 4.95, v.z + 10.12, Math.min(w * 0.7, 9), 1.15, 0);
        x += w;
      }
      parkedRow(X0 + 6, X1 - 6, cz + 5.5, Math.PI / 2, 0.55);
      parkedRow(X0 + 6, X1 - 6, cz + 16.5, -Math.PI / 2, 0.35);
    } else {
      patch(X0, X1, Z0, Z1, 'beton');
      const v = vol({ x: cx + range(-8, 8), z: cz, w: range(50, 84), d: range(34, 52), h: range(7, 12), style: pick([F.tole, F.beton, F.brique]), ground: F.garage, gh: 4.8, tint: rnd() < 0.5 ? pick(METAL) : pick(STONE), top: rnd() < 0.5 ? 'pignonX' : 'plat' });
      if (v.top === 'plat') roof(v, 0.5);
      for (let k = 0; k < 4; k++) prop('conteneur', X0 + 9, Z1 - 6 - k * 3.4, 0, 1, Math.floor(rnd() * 6));
    }
    // trottoirs : lampadaires (à leur place exacte sous les nappes de lumière), arbres, voitures garées
    for (const side of [-1, 1]) {
      const z = side > 0 ? z0 + 0.75 : z1 - 0.75; // `side` : de quel côté de la rue se trouve ce trottoir
      const L = x1 - x0;
      const n = Math.floor(L / 31);
      for (let k = 0; k < n; k++) prop('lampadaire', x0 + ((k + (side > 0 ? 0.25 : 0.7)) * L) / n, z, side < 0 ? -Math.PI / 2 : Math.PI / 2, 1, 0);
      for (let x = x0 + 9; x < x1 - 6; x += 15) if (rnd() < 0.6) prop('arbre', x + range(-2, 2), z + side * 0.6, rnd() * 6, range(0.6, 0.95), Math.floor(rnd() * 3));
      for (let x = x0 + 9; x < x1 - 9; x += 6.4) if (rnd() < 0.16) car(x, z - side * 1.95, side < 0 ? Math.PI : 0);
      const x = side > 0 ? x0 + 0.75 : x1 - 0.75;
      const M = z1 - z0;
      const m = Math.floor(M / 31);
      for (let k = 0; k < m; k++) prop('lampadaire', x, z0 + ((k + (side > 0 ? 0.75 : 0.3)) * M) / m, side < 0 ? 0 : Math.PI, 1, 0);
      for (let q = z0 + 9; q < z1 - 9; q += 6.4) if (rnd() < 0.12) car(x - side * 1.95, q, side < 0 ? -Math.PI / 2 : Math.PI / 2);
    }
  }
  // ligne à haute tension le long de la route des docks
  for (let x = -230; x < 1000; x += 92) if (Math.abs(x - RIVER.x) > 30) prop('pylone', x, 186, 0, 1, 0, 0);

  // ------------------------------------------------------------------ aire d'essai
  for (let k = 0; k < 9; k++) prop('cone', 26 + k * 9, 44, 0, 1, 0, 0);
  for (let k = 0; k < 14; k++) prop('barriere', PAD.x0 + 8 + k * 20, PAD.z1 - 3, 0, 1, 0, 0);

  P.places.push(
    { id: 'boulevard', name: 'Boulevard des Palmiers', x: -6, z: -293, y: lift(-6, -293), yaw: 0 },
    { id: 'centre', name: 'Centre-ville', x: 36, z: -514, y: lift(36, -514), yaw: 0 },
    { id: 'plage', name: 'Plage et jetée', x: -551, z: -640, y: 0, yaw: Math.PI / 2 },
    { id: 'riviere', name: 'Rivière bétonnée', x: RIVER.x + 6, z: 112, y: groundHeight(RIVER.x + 6, 112), yaw: Math.PI / 2 },
    { id: 'autoroute', name: 'Autoroute', x: -520, z: fz + 6.4, y: fy, yaw: 0 },
    { id: 'collines', name: 'Route des collines', ...onRoute('colline', 34) },
    { id: 'observatoire', name: 'Observatoire', x: 447.5, z: -1806, y: ty + 0.02, yaw: -Math.PI / 2 - 0.1 },
    { id: 'parking', name: 'Parking à étages', x: 279, z: -358.75, y: lift(296.75, -358.75) + CURB + 14, yaw: Math.PI },
    { id: 'port', name: 'Port', x: -322, z: -150, y: 0, yaw: Math.PI },
    { id: 'essais', name: 'Aire d’essai', x: 0, z: 0, y: 0, yaw: 0 },
  );
  countryside(P, { rnd, range, pick, vol, prop, propAt, car, F });
  {
    // station de campagne : une dalle à ras du champ, et deux accès depuis la route
    const { frame: f, slab } = site('essence2');
    const q = slab!;
    const m = f.z + (q.v0 + q.v1) / 2;
    const base = { id: 'bateau', kind: 'rampe', thickness: 0.25, left: [], right: [], frame: f } as const;
    P.ribbons.push({ ...base, left: [], right: [], half: (q.v1 - q.v0) / 2, pts: [[f.x + q.u0 - 2, -0.03, m], [f.x + q.u0, q.y, m], [f.x + q.u1, q.y, m], [f.x + q.u1 + 2, -0.03, m]] });
    for (const [u, v] of [[-22, -27.6], [22, -30.8]]) P.ribbons.push({ ...base, left: [], right: [], half: 5.5, pts: [[f.x + u, q.y + 0.002, f.z + q.v0 + 0.6], [f.x + u, q.y, f.z + q.v0 - 0.2], [f.x + u, 0.012, f.z + v]] });
  }
  // place nette dans les stations-service et devant leurs entrées
  for (const list of [P.props, P.cars] as { x: number; z: number; w?: boolean }[][]) for (let i = list.length - 1; i >= 0; i--) if (!list[i].w && onStation(list[i].x, list[i].z)) list.splice(i, 1);
  // les lieux sont donnés dans le monde, là où la ville a pris ses courbes
  for (const p of P.places) {
    const yaw = bendYaw(p.x, p.z, p.yaw);
    [p.x, p.z] = bend(p.x, p.z);
    p.yaw = yaw;
  }
  for (const s of STATIONS) {
    const [x, z] = worldOf(s, s.spawn.u, s.spawn.v);
    P.places.push({ id: s.id, name: s.name, x, z, y: s.slab?.y ?? (s.id === 'essence1' ? lift(...planOf(s, s.spawn.u, s.spawn.v)) + CURB : 0), yaw: yawOf(s) });
  }
  return P;
}

function line(a: [number, number, number], b: [number, number, number], n: number): [number, number, number][] {
  return Array.from({ length: n + 1 }, (_, i) => [lerp(a[0], b[0], i / n), lerp(a[1], b[1], i / n), lerp(a[2], b[2], i / n)]);
}
/** Rampe à raccords progressifs (ni arête au pied, ni bosse en haut). */
function slope(a: [number, number, number], b: [number, number, number], n: number): [number, number, number][] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t * t * (3 - 2 * t)), lerp(a[2], b[2], t)];
  });
}
