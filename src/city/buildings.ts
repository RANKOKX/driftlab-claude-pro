import { CURB, FACADES as F, WALK, blockIndex, seeded, type CityPlan, type Sign, type Volume } from './layout';
import { Soup, SoupGrid } from './soup';
import { SIGN_COLS, SIGN_ROWS } from './textures';
import { rigid } from './warp';

/** Largeur d'une travée et hauteur d'un étage selon la façade (m). */
const BAY: Partial<Record<number, [number, number]>> = {
  [F.verreBleu]: [3.4, 3.7],
  [F.verreNoir]: [3.4, 3.7],
  [F.verreVert]: [3.4, 3.7],
  [F.bureauxPierre]: [3.2, 3.6],
  [F.artDeco]: [3, 3.6],
  [F.brique]: [3.1, 3.4],
  [F.stuc]: [3.4, 3.1],
  [F.beton]: [4.4, 3.4],
  [F.hotel]: [3.7, 3.1],
  [F.tole]: [6, 5],
  [F.boutique]: [4.4, 4.4],
  [F.hall]: [4.8, 5],
  [F.garage]: [5, 5],
  [F.mur]: [4, 4],
};
const TILE = [0xb4573a, 0x9c4a34, 0x7a5a4c, 0x5d5f63, 0xa8624a, 0x6b4b40];

/** Dessine tous les bâtiments : murs en travées entières, corniches, balcons, stores, acrotères et toits. */
export function buildBuildings(plan: CityPlan): SoupGrid {
  const grid = new SoupGrid(() => new Soup({ extra: 'aFac', size: 4, uv: 'aCell', low: true }));
  for (const v of plan.volumes) {
    const s = grid.at(v.x, v.z);
    s.frame = v.frame ?? null;
    volume(s, v);
    s.frame = null;
  }
  // conteneurs : des boîtes de tôle peinte, empilées avec les bâtiments
  const C = [0xb23a2a, 0x2a5f8f, 0xd58a2a, 0x3b7a57, 0x8a8f94, 0x7a2f3f];
  for (const p of plan.props) {
    if (p.kind !== 'conteneur') continue;
    const s = grid.at(p.x, p.z);
    const along = Math.abs(Math.cos(p.rot)) > 0.5;
    const [hx, hz] = along ? [6.05, 1.22] : [1.22, 6.05];
    s.color(C[p.v % 6], 0.9);
    set(s, F.mur, p.x * 13 + p.z, 6, 2.6);
    s.data[0] = F.ondulee;
    s.frame = rigid(p.x, p.z);
    s.box(p.x - hx, p.x + hx, p.y, p.y + 2.59, p.z - hz, p.z + hz, 0b110111, 0.62, p.tilt);
    s.frame = null;
  }
  return grid;
}

function set(s: Soup, layer: number, seed: number, cw = 4, ch = 4): void {
  s.data[0] = layer;
  s.data[1] = Math.abs(seed) % 997;
  s.data[2] = cw;
  s.data[3] = ch;
}

/** La façade tournée vers (dx, dz) donne-t-elle sur une rue ? */
function onStreet(v: Volume, dx: number, dz: number): boolean {
  if (v.foot === undefined && v.y > CURB + 3) return false;
  return blockIndex(v.x + dx * (v.w / 2 + WALK + 2), v.z + dz * (v.d / 2 + WALK + 2)) === null;
}

/** Les quatre murs, dans l'ordre +z, +x, −z, −x : origine en bas à gauche vu de dehors, direction, normale, longueur. */
function walls(v: Volume, grow = 0): { o: [number, number]; t: [number, number]; n: [number, number]; L: number }[] {
  const hx = v.w / 2 + grow;
  const hz = v.d / 2 + grow;
  return [
    { o: [v.x - hx, v.z + hz], t: [1, 0], n: [0, 1], L: 2 * hx },
    { o: [v.x + hx, v.z + hz], t: [0, -1], n: [1, 0], L: 2 * hz },
    { o: [v.x + hx, v.z - hz], t: [-1, 0], n: [0, -1], L: 2 * hx },
    { o: [v.x - hx, v.z - hz], t: [0, 1], n: [-1, 0], L: 2 * hz },
  ];
}

function volume(s: Soup, v: Volume): void {
  const rnd = seeded(v.seed + 17);
  const house = v.style === F.maison || v.style === F.colonial;
  if (v.foot !== undefined && v.y - v.foot > CURB + 0.04) plinth(s, v, house);
  if (v.plain) return plain(s, v, house, rnd);
  let y = v.y;
  const top = v.y + v.h;
  s.color(v.tint);
  // ------------------------------------------------------------ rez-de-chaussée
  if (v.ground >= 0) {
    const [bw] = BAY[v.ground] ?? [4, 4];
    walls(v).forEach((w, k) => {
      const street = onStreet(v, w.n[0], w.n[1]) || (v.foot === undefined && v.y > 1);
      const shop = v.ground === F.boutique;
      // une boutique n'a de vitrine que côté rue
      const layer = shop && !street ? F.mur : v.ground;
      const n = Math.max(1, Math.round(w.L / bw));
      if (shop || v.ground === F.hall) s.color(shop ? 0xffffff : v.tint, shop ? 0.92 : 1);
      set(s, layer, v.seed + k * 31, w.L / n, v.gh);
      face(s, w, y, y + v.gh, 0, 0, n, 1);
      s.color(v.tint);
      if (shop && street) awnings(s, w, y, n, w.L / n, rnd);
    });
    y += v.gh;
    // bandeau au-dessus du rez-de-chaussée
    s.color(v.tint, 0.86);
    ring(s, v, y - 0.18, y + 0.2, 0.22);
    s.color(v.tint);
  }
  // ------------------------------------------------------------ étages
  const h = top - y;
  if (h > 0.05) {
    const [bw, bh] = BAY[v.style] ?? [3.4, 3.2];
    const floors = Math.max(1, Math.round(h / bh));
    walls(v).forEach((w, k) => {
      if (house || v.style === F.garage) return bays(s, v, w, k, y, h, rnd);
      const n = Math.max(1, Math.round(w.L / bw));
      set(s, v.style, v.seed + k * 31, w.L / n, h / floors);
      // rangées et colonnes décalées d'un bâtiment à l'autre
      const c = 2 * (v.seed % 40) + 200 * k;
      face(s, w, y, top, c, 0, c + n, floors);
      if (v.style === F.hotel && v.h > 5) balconies(s, w, y, h / floors, floors, n);
    });
    if ((v.style === F.bureauxPierre || v.style === F.brique || v.style === F.artDeco) && v.top === 'plat') {
      s.color(v.tint, 1.04);
      ring(s, v, top - 0.7, top - 0.15, 0.34);
      s.color(v.tint);
    }
  }
  roof(s, v, top, house, rnd);
}

/** Soubassement d'un bâtiment posé sur une pente : du plancher jusque sous le point le plus bas du terrain. */
function plinth(s: Soup, v: Volume, house: boolean): void {
  const y0 = v.foot! - 0.3;
  const glass = v.style === F.verreBleu || v.style === F.verreNoir || v.style === F.verreVert;
  s.color(glass || v.ground === F.boutique ? 0xa9a59c : v.tint, house ? 0.86 : 0.74);
  set(s, F.mur, v.seed);
  for (const w of walls(v, house ? 0 : 0.06)) face(s, w, y0, v.y, 0, 0, w.L / 4, (v.y - y0) / 4);
}

/** Maison ou hangar de banlieue : quatre murs et un toit. */
function plain(s: Soup, v: Volume, house: boolean, rnd: () => number): void {
  const [bw, bh] = house ? [3.3, 3.2] : (BAY[v.style] ?? [3.4, 3.2]);
  const floors = Math.max(1, Math.round(v.h / bh));
  s.color(v.tint);
  walls(v).forEach((w, k) => {
    const n = Math.max(1, Math.round(w.L / bw));
    set(s, house ? F.stuc : v.style, v.seed + k * 31, w.L / n, v.h / floors);
    face(s, w, v.y, v.y + v.h, 200 * k, 0, 200 * k + n, floors);
  });
  roof(s, v, v.y + v.h, house, rnd);
}

/** Un mur entier : une seule grande face, texturée en travées. */
function face(s: Soup, w: ReturnType<typeof walls>[number], y0: number, y1: number, u0: number, v0: number, u1: number, v1: number, out = 0): void {
  const ax = w.o[0] + w.n[0] * out;
  const az = w.o[1] + w.n[1] * out;
  const bx = ax + w.t[0] * w.L;
  const bz = az + w.t[1] * w.L;
  s.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], u0, v0, u1, v1);
}

/** Maisons et garages : chaque travée choisit fenêtre, porte ou mur plein. */
function bays(s: Soup, v: Volume, w: ReturnType<typeof walls>[number], k: number, y: number, h: number, rnd: () => number): void {
  const front = onStreet({ ...v, w: v.w + 14, d: v.d + 14 }, w.n[0], w.n[1]) && w.n[0] === 0;
  if (v.style === F.garage) {
    const doors = Math.max(1, Math.round(w.L / 6.4)); // une porte par box
    set(s, front ? F.garage : F.mur, v.seed, w.L / doors, h);
    face(s, w, y, y + h, 0, 0, front ? doors : w.L / 4, 1);
    return;
  }
  const floors = Math.max(1, Math.round(h / 3));
  const n = Math.max(2, Math.round(w.L / 3.3));
  const door = front ? 1 + Math.floor(rnd() * (n - 1)) : -1;
  for (let f = 0; f < floors; f++)
    for (let i = 0; i < n; i++) {
      const open = f === 0 && i === door ? 1 : 0;
      const blind = !open && rnd() < (front ? 0.1 : 0.27);
      set(s, v.style, v.seed + i, w.L / n, h / floors);
      const a = (w.L * i) / n;
      const b = (w.L * (i + 1)) / n;
      const c = 2 * (i + 10 * k + 50 * f) + open;
      const p = (q: number, yy: number): [number, number, number] => [w.o[0] + w.t[0] * q, yy, w.o[1] + w.t[1] * q];
      const y0 = y + (h * f) / floors;
      const y1 = y + (h * (f + 1)) / floors;
      // travée aveugle : le bord nu de la même façade, étiré, pour garder sa matière
      const [u0, u1] = blind ? [c + 0.02, c + 0.1] : [c, c + 1];
      s.quad(p(a, y0), p(b, y0), p(b, y1), p(a, y1), u0, 0, u1, 1);
      if (open) {
        // perron et petit auvent
        const m = (a + b) / 2;
        s.color(0xd8d4cb);
        set(s, F.mur, v.seed);
        slabOut(s, w, m - 1.1, m + 1.1, y - 0.02, y + 0.16, 1.5);
        s.color(0xffffff, 0.9);
        slabOut(s, w, m - 1.2, m + 1.2, y + 2.55, y + 2.68, 1.2);
        s.color(v.tint);
      }
    }
}

/** Dalle qui dépasse d'un mur (balcon, auvent, corniche), entre les abscisses a et b. */
function slabOut(s: Soup, w: ReturnType<typeof walls>[number], a: number, b: number, y0: number, y1: number, out: number): void {
  const p = (q: number, y: number, o: number): [number, number, number] => [w.o[0] + w.t[0] * q + w.n[0] * o, y, w.o[1] + w.t[1] * q + w.n[1] * o];
  s.quad(p(a, y0, out), p(b, y0, out), p(b, y1, out), p(a, y1, out), 0, 0, (b - a) / 4, 0.1);
  s.quad(p(a, y1, out), p(b, y1, out), p(b, y1, 0), p(a, y1, 0), 0, 0, (b - a) / 4, 0.3);
  s.quad(p(a, y0, 0), p(b, y0, 0), p(b, y0, out), p(a, y0, out), 0, 0, (b - a) / 4, 0.3);
  s.quad(p(a, y0, 0), p(a, y0, out), p(a, y1, out), p(a, y1, 0), 0, 0, 0.3, 0.1);
  s.quad(p(b, y0, out), p(b, y0, 0), p(b, y1, 0), p(b, y1, out), 0, 0, 0.3, 0.1);
}

/** Bandeau tout autour du bâtiment. */
function ring(s: Soup, v: Volume, y0: number, y1: number, out: number): void {
  set(s, F.mur, v.seed);
  for (const w of walls(v)) slabOut(s, w, -out, w.L + out, y0, y1, out);
}

function balconies(s: Soup, w: ReturnType<typeof walls>[number], y: number, fh: number, floors: number, n: number): void {
  const bw = w.L / n;
  const keep = [...s.data] as [number, number, number, number];
  for (let f = 1; f < floors; f++)
    for (let i = 0; i < n; i++) {
      const a = i * bw + 0.18;
      const b = (i + 1) * bw - 0.18;
      const y0 = y + f * fh;
      s.color(0xffffff, 0.82);
      set(s, F.mur, i + f);
      slabOut(s, w, a, b, y0 - 0.1, y0 + 0.06, 1.15);
      // garde-corps : tôle claire ajourée par une fente
      s.color(0xffffff, 0.9);
      slabOut(s, w, a, b, y0 + 0.92, y0 + 1, 1.15);
      const p = (q: number, yy: number, o: number): [number, number, number] => [w.o[0] + w.t[0] * q + w.n[0] * o, yy, w.o[1] + w.t[1] * q + w.n[1] * o];
      s.quad(p(a, y0 + 0.16, 1.13), p(b, y0 + 0.16, 1.13), p(b, y0 + 0.86, 1.13), p(a, y0 + 0.86, 1.13), 0, 0, 0.8, 0.2);
    }
  set(s, keep[0], keep[1], keep[2], keep[3]);
}

const CLOTH = [0xb7352c, 0x2d6e58, 0x2a4f86, 0xc98f2b, 0xe9e2d2, 0x5a2f55, 0x1f1f22];
/** Stores en toile au-dessus des vitrines. */
function awnings(s: Soup, w: ReturnType<typeof walls>[number], y: number, n: number, bw: number, rnd: () => number): void {
  if (rnd() < 0.22) return;
  const c = CLOTH[Math.floor(rnd() * CLOTH.length)];
  const p = (q: number, yy: number, o: number): [number, number, number] => [w.o[0] + w.t[0] * q + w.n[0] * o, yy, w.o[1] + w.t[1] * q + w.n[1] * o];
  const keep = [...s.data] as [number, number, number, number];
  set(s, F.mur, 3);
  for (let i = 0; i < n; i++) {
    if (rnd() < 0.18) continue;
    const a = i * bw + 0.15;
    const b = (i + 1) * bw - 0.15;
    const [y0, y1] = [y + 2.75, y + 3.5];
    // bandes alternées
    const m = 8;
    for (let q = 0; q < m; q++) {
      s.color(q % 2 ? 0xf4efe4 : c, 0.95);
      const [u, v] = [a + ((b - a) * q) / m, a + ((b - a) * (q + 1)) / m];
      s.quad(p(u, y0, 1.25), p(v, y0, 1.25), p(v, y1, 0.03), p(u, y1, 0.03), 0, 0, 0.1, 0.2);
      s.quad(p(u, y0 - 0.22, 1.25), p(v, y0 - 0.22, 1.25), p(v, y0, 1.25), p(u, y0, 1.25), 0, 0, 0.1, 0.05);
    }
    s.color(c, 0.35);
    s.quad(p(a, y1, 0.03), p(b, y1, 0.03), p(b, y0, 1.25), p(a, y0, 1.25), 0, 0, 0.5, 0.2);
  }
  set(s, keep[0], keep[1], keep[2], keep[3]);
}

function roof(s: Soup, v: Volume, y: number, house: boolean, rnd: () => number): void {
  const hx = v.w / 2;
  const hz = v.d / 2;
  const { x, z } = v;
  if (v.top === 'aucun') return;
  if (v.top === 'plat' || v.top === 'arrondi') {
    set(s, F.toit, v.seed);
    const thin = v.plain || Math.min(v.w, v.d) < 1.5;
    s.color(thin && !v.plain ? v.tint : [0xb9b4aa, 0x8f8d88, 0xd8d4ca, 0x9b9288][v.seed % 4]);
    s.quad([x - hx, y, z + hz], [x + hx, y, z + hz], [x + hx, y, z - hz], [x - hx, y, z - hz], 0, 0, v.w / 7, v.d / 7);
    if (thin || v.h < 1.2) return;
    // acrotère : petit mur au bord du toit
    const e = 0.28;
    const t = y + (v.h > 30 ? 1.3 : 0.75);
    const glassy = v.style === F.verreBleu || v.style === F.verreNoir || v.style === F.verreVert;
    s.color(glassy ? 0x6f7a82 : v.tint, 0.95);
    set(s, F.mur, v.seed);
    for (const w of walls(v)) {
      const p = (q: number, yy: number, o: number): [number, number, number] => [w.o[0] + w.t[0] * q - w.n[0] * o, yy, w.o[1] + w.t[1] * q - w.n[1] * o];
      s.quad(p(0, y, 0), p(w.L, y, 0), p(w.L, t, 0), p(0, t, 0), 0, 0, w.L / 4, 0.25);
      s.quad(p(0, t, 0), p(w.L, t, 0), p(w.L - e, t, e), p(e, t, e), 0, 0, w.L / 4, 0.1);
      s.quad(p(w.L - e, y, e), p(e, y, e), p(e, t, e), p(w.L - e, t, e), 0, 0, w.L / 4, 0.25);
    }
    return;
  }
  // toits en pente : tuiles pour les maisons, tôle pour les ateliers
  const o = house || v.style === F.garage ? 0.55 : 0.25;
  const tile = house || v.style === F.garage;
  const alongX = v.top !== 'pignonZ';
  const half = (alongX ? hz : hx) + o;
  const rise = half * (tile ? 0.46 : 0.2);
  const len = (alongX ? hx : hz) + o;
  const yE = y - (o * rise) / half;
  const yR = y + rise - (o * rise) / half;
  const hip = v.top === 'croupe' ? Math.min(half * 0.9, len * 0.95) : 0;
  const P = (a: number, b: number, yy: number): [number, number, number] => (alongX ? [x + a, yy, z + b] : [x + b, yy, z - a]);
  const c = tile ? TILE[v.seed % TILE.length] : 0xb8bfc4;
  s.color(c, tile ? 1.15 : 1);
  set(s, tile ? F.tuiles : F.ondulee, v.seed);
  const k = tile ? 0.42 : 0.2;
  const sl = Math.hypot(half, rise);
  s.quad(P(-len, half, yE), P(len, half, yE), P(len - hip, 0, yR), P(-len + hip, 0, yR), 0, 0, 2 * len * k, sl * k);
  s.quad(P(len, -half, yE), P(-len, -half, yE), P(-len + hip, 0, yR), P(len - hip, 0, yR), 0, 0, 2 * len * k, sl * k);
  if (hip) {
    s.tri(P(len, half, yE), P(len, -half, yE), P(len - hip, 0, yR), [0, 0], [2 * half * k, 0], [half * k, sl * k]);
    s.tri(P(-len, -half, yE), P(-len, half, yE), P(-len + hip, 0, yR), [0, 0], [2 * half * k, 0], [half * k, sl * k]);
  } else {
    // pignons : la matière du mur (le bord nu de la façade pour une maison)
    const skin = house && (v.style === F.maison || v.style === F.colonial);
    s.color(v.tint, 0.97);
    if (skin) set(s, v.style, v.seed, 3.3, 3);
    else set(s, F.mur, v.seed);
    const g = alongX ? hx : hz;
    const b = alongX ? hz : hx;
    const yT = y + (b * rise) / half;
    const [ua, ub, uc] = skin ? ([[0.02, 0], [0.1, 0], [0.06, (b * rise) / half / 3]] as [number, number][]) : [];
    s.tri(P(g, b, y), P(g, -b, y), P(g, 0, yT + 0.02), ua, ub, uc);
    s.tri(P(-g, -b, y), P(-g, b, y), P(-g, 0, yT + 0.02), ua, ub, uc);
  }
  // dessous des débords et rive
  s.color(0xffffff, 0.75);
  set(s, F.mur, v.seed);
  s.quad(P(-len, half, yE - 0.12), P(len, half, yE - 0.12), P(len, half, yE), P(-len, half, yE), 0, 0, 2, 0.05);
  s.quad(P(len, -half, yE - 0.12), P(-len, -half, yE - 0.12), P(-len, -half, yE), P(len, -half, yE), 0, 0, 2, 0.05);
  if (house && !v.plain && rnd() < 0.5) {
    // souche de cheminée
    const cx = x + (rnd() - 0.5) * v.w * 0.5;
    const cz = z + (rnd() - 0.5) * v.d * 0.25;
    s.color(0x9a5b45);
    set(s, F.brique, v.seed);
    s.data[0] = F.mur;
    s.box(cx - 0.4, cx + 0.4, y, yR + 0.9, cz - 0.4, cz + 0.4, 0b110111, 0.3);
  }
}

/** Enseignes : plaque dessinée devant, dos sombre, et poteaux pour les panneaux isolés. */
export function buildSigns(plan: CityPlan): { board: Soup; frame: Soup } {
  const board = new Soup({ extra: 'aNone', size: 1, uv: 'uv' });
  const frame = new Soup({ extra: 'aFac', size: 4, uv: 'aCell', low: true });
  set(frame, F.mur, 1);
  for (const q of plan.signs) one(board, frame, q);
  return { board, frame };
}
function one(board: Soup, frame: Soup, q: Sign): void {
  board.frame = frame.frame = q.frame ?? null;
  const a = (q.face * Math.PI) / 2;
  const n = [Math.round(Math.sin(a)), Math.round(Math.cos(a))];
  const t = [n[1], -n[0]];
  const p = (u: number, y: number, o: number): [number, number, number] => [q.x + t[0] * u + n[0] * o, y, q.z + t[1] * u + n[1] * o];
  const [hw, hh] = [q.w / 2, q.h / 2];
  const c = q.id % SIGN_COLS;
  const r = Math.floor(q.id / SIGN_COLS);
  // la case est deux fois plus large que haute : on rogne en haut et en bas pour les bandeaux allongés
  const ratio = Math.min(1, 2 / (q.w / q.h));
  const u0 = c / SIGN_COLS + 0.004;
  const u1 = (c + 1) / SIGN_COLS - 0.004;
  const vm = 1 - (r + 0.47) / SIGN_ROWS;
  const dv = (0.485 * Math.max(ratio, 0.42)) / SIGN_ROWS;
  board.quad(p(-hw, q.y - hh, 0.09), p(hw, q.y - hh, 0.09), p(hw, q.y + hh, 0.09), p(-hw, q.y + hh, 0.09), u0, vm - dv, u1, vm + dv);
  const both = q.post !== undefined;
  if (both) board.quad(p(hw, q.y - hh, -0.09), p(-hw, q.y - hh, -0.09), p(-hw, q.y + hh, -0.09), p(hw, q.y + hh, -0.09), u0, vm - dv, u1, vm + dv);
  frame.color(0x2b2f35);
  const x0 = Math.min(p(-hw, 0, -0.08)[0], p(hw, 0, 0.08)[0]) - 0.05;
  const x1 = Math.max(p(-hw, 0, -0.08)[0], p(hw, 0, 0.08)[0]) + 0.05;
  const z0 = Math.min(p(-hw, 0, -0.08)[2], p(hw, 0, 0.08)[2]) - 0.05;
  const z1 = Math.max(p(-hw, 0, -0.08)[2], p(hw, 0, 0.08)[2]) + 0.05;
  const e = 0.06;
  frame.box(x0 + (n[0] ? e : 0), x1 - (n[0] ? e : 0), q.y - hh - 0.06, q.y + hh + 0.06, z0 + (n[1] ? e : 0), z1 - (n[1] ? e : 0));
  if (both) for (const u of q.w > 7 ? [-hw * 0.62, hw * 0.62] : [0]) {
    const [bx, , bz] = p(u, 0, 0);
    frame.box(bx - 0.2, bx + 0.2, (q.foot ?? 0) - 0.5, q.y - hh, bz - 0.2, bz + 0.2, 0b110011);
  }
}
