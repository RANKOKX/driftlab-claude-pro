/**
 * Dessin de la campagne : tuiles de terrain avec leurs jupes, chaussées et accotements, glissières, trottoirs de village, vibreurs du circuit et eau
 * du lac. Les mêmes tuiles, routes et glissières que la physique.
 */
import { SEA_Y, noise2, smooth } from './site';
import { LAKE, ROUTES, along, cape, finePoints, groundHeight, lakeAt, nearestOn, roadAt, route, type Route } from './country';
import { FACADES as F } from './layout';
import { PAINT } from './roads';
import type { Soup, SoupGrid } from './soup';
import { SOL } from './textures';
import { RAILS, TILES, inJoint, railPoints, tileSheet } from './tiles';
import { WALKS } from './wilds';

type V3 = [number, number, number];
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Cultures : teinte de la terre, part d'herbe, sillons. */
const CROPS: [number, number, number, number, number][] = [
  [1.5, 1.2, 0.58, 0, 1], // blé mûr
  [0.94, 1.02, 0.72, 0.95, 0], // prairie
  [0.8, 0.98, 0.52, 0.8, 1], // maïs
  [0.86, 0.68, 0.52, 0, 1], // labour
  [1.12, 0.92, 1.42, 0.1, 1], // lavande
  [1.02, 1.06, 0.74, 0.9, 0], // pâture
  [1.55, 1.32, 0.42, 0.1, 1], // colza
  [0.96, 1, 0.7, 0.92, 0],
];
const pickCrop = (i: number, j: number): (typeof CROPS)[number] => {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return CROPS[((h ^ (h >>> 16)) >>> 0) % CROPS.length];
};

/**
 * Couleur et nature du terrain sauvage, rangées sur le sommet : teinte ; part d'herbe, touffes de maquis, sillons. Le nuanceur mélange terre et herbe
 * d'après elles.
 */
export function wildTone(s: Soup, x: number, y: number, z: number, ny: number): number {
  const n = noise2(x / 24, z / 24) * 0.6 + noise2(x / 7, z / 7) * 0.4;
  const steep = 1 - smooth(0.72, 0.87, ny);
  const near = roadAt(x, z);
  const dust = near ? (z < -1190 || near.r.id === 'piste' ? 1 - smooth(3, 8, near.d - near.half) : 0.7 * (1 - smooth(0.6, 2.2, near.d - near.half))) : 0;
  s.data[3] = -1;
  let [r, g, b, herb, scrub, rows] = [1, 1, 1, 0, 0, 0];
  if (z < -1190) {
    // collines sèches près de la ville, forêts et alpages plus haut, roche nue sur les sommets
    const wood = smooth(0.34, 0.68, noise2(x / 190 + 9, z / 190 + 2) * 0.62 + noise2(x / 60, z / 60 + 5) * 0.38);
    const high = smooth(-1850, -2350, z);
    const green = Math.max(0, Math.min(1, 0.15 + 1.15 * wood + 0.9 * (n - 0.5)));
    const bald = smooth(250, 360, y + 60 * (n - 0.5));
    [r, g, b] = [mix(1.24, 0.74, green), mix(1.2, 0.82, green), mix(1.05, 0.64, green)];
    herb = mix(0.12 + 0.35 * green, 0.62 + 0.45 * (n - 0.3), high) * (1 - bald);
    scrub = green * (1 - 0.7 * high) * (1 - bald);
    if (high > 0) (r = mix(r, mix(0.92, 0.6, wood), high * 0.8)), (g = mix(g, mix(0.98, 0.68, wood), high * 0.8)), (b = mix(b, mix(0.76, 0.52, wood), high * 0.8));
    if (bald > 0) (r = mix(r, 1.3, bald)), (g = mix(g, 1.27, bald)), (b = mix(b, 1.25, bald));
  } else {
    // parcelles cultivées de la plaine
    const c = pickCrop(Math.floor((x + 0.3 * z) / 150), Math.floor((z - 0.3 * x) / 112));
    const wide = smooth(3000, 2650, x) * smooth(1700, 1450, z);
    [r, g, b, herb, rows] = [mix(0.98, c[0], wide), mix(1.0, c[1], wide), mix(0.78, c[2], wide), mix(0.8, c[3], wide), c[4] * wide];
    const k = 0.92 + 0.16 * n;
    (r *= k), (g *= k), (b *= k);
    scrub = 0.25 * (1 - wide);
    // accotements enherbés ; autour du circuit et de l'aérodrome, une pelouse tondue
    if (near) {
      const track = near.r.id === 'circuit' || near.r.id === 'stands' || near.r.id === 'vol' || near.r.id === 'aero';
      const lawn = 1 - smooth(track ? 34 : 5, track ? 52 : 11, near.d - near.half);
      (r = mix(r, 0.62, lawn)), (g = mix(g, 0.86, lawn)), (b = mix(b, 0.46, lawn)), (herb = mix(herb, 1, lawn)), (rows *= 1 - lawn);
    }
  }
  // rive du lac, bord de mer
  const q = lakeAt(x, z);
  if (q < 1.25) {
    const w = 1 - smooth(1.05, 1.22, q);
    (r = mix(r, 1.16, w)), (g = mix(g, 1.08, w)), (b = mix(b, 0.92, w)), (herb *= 1 - w), (scrub *= 1 - w);
  }
  const e = -575 - cape(z) - x;
  let layer: number = SOL.terre;
  if (z < -1232 && e > -14) {
    const cliff = smooth(-14, 2, e);
    (r = mix(r, 1.18, cliff)), (g = mix(g, 1.02, cliff)), (b = mix(b, 0.82, cliff)), (herb *= 1 - cliff), (scrub *= 1 - 0.6 * cliff);
    if (y < 1.4) {
      layer = SOL.sable;
      const wet = y < SEA_Y + 0.45 ? 0.62 : 0.85;
      r = g = b = wet;
      herb = scrub = 0;
    }
  }
  const bare = Math.max(steep, dust * 0.8);
  s.tint[0] = mix(r, 1.08, bare * 0.75) * 0.95;
  s.tint[1] = mix(g, 0.98, bare * 0.75) * 0.95;
  s.tint[2] = mix(b, 0.86, bare * 0.75) * 0.95;
  s.data[0] = Math.min(1, herb) * (1 - 0.9 * bare);
  s.data[1] = scrub * (1 - 0.7 * bare);
  s.data[2] = rows * (1 - bare);
  return layer;
}

export function buildLandscape(grid: SoupGrid, solid: SoupGrid): void {
  // ------------------------------------------------------------------ tuiles et jupes
  for (const t of TILES) {
    const q = tileSheet(t);
    const s = grid.at((t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2);
    const w = q.nx + 1;
    const first: number[] = [];
    const put = (i: number, low = 0): number => {
      const k = 3 * i;
      const [x, y, z, ny] = [q.pos[k], q.pos[k + 1], q.pos[k + 2], q.nor[k + 1]];
      const layer = wildTone(s, x, y, z, ny);
      return s.vertex([x, y - low, z], [q.nor[k], ny, q.nor[k + 2]], layer, 0);
    };
    for (let i = 0; i < w * (q.nz + 1); i++) first.push(put(i));
    for (let i = 0; i < q.idx.length; i += 3) s.face(first[q.idx[i]], first[q.idx[i + 1]], first[q.idx[i + 2]]);
    // jupe : le bord descend, pour qu'aucun jour n'apparaisse entre deux finesses
    const drop = 1 + 0.4 * t.step;
    const edge = (at: (k: number) => number, n: number, flip: boolean): void => {
      let [a, b] = [-1, -1];
      for (let k = 0; k <= n; k++) {
        const [c, d] = [first[at(k)], put(at(k), drop)];
        if (k) flip ? (s.face(a, c, b), s.face(c, d, b)) : (s.face(a, b, c), s.face(c, b, d));
        [a, b] = [c, d];
      }
    };
    edge((k) => k, q.nx, true);
    edge((k) => q.nz * w + k, q.nx, false);
    edge((k) => k * w, q.nz, false);
    edge((k) => k * w + q.nx, q.nz, true);
  }

  // ------------------------------------------------------------------ chaussées
  for (const r of ROUTES) road(r, grid);
  kerbs(route('circuit'), grid);

  // ------------------------------------------------------------------ glissières : lisse d'acier pliée et poteaux
  const wall = (x: number, z: number, hex: number): Soup => {
    const s = solid.at(x, z);
    s.color(hex);
    s.data[0] = F.mur;
    s.data[1] = 3;
    s.data[2] = s.data[3] = 4;
    return s;
  };
  for (const q of RAILS) {
    const p = railPoints(q);
    for (let i = 1; i < p.length; i++) {
      const [a, b] = [p[i - 1], p[i]];
      const s = wall(a[0], a[2], 0xb9bfc3);
      const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
      const [nx, nz] = [(-(b[2] - a[2]) / l) * -q.side, ((b[0] - a[0]) / l) * -q.side]; // vers la chaussée
      const P = (e: V3, y: number, o: number): V3 => [e[0] + nx * o, e[1] + y, e[2] + nz * o];
      // profil en W : haut, creux, bas
      const prof: [number, number][] = [[0.42, 0], [0.48, 0.09], [0.55, 0.09], [0.6, 0.02], [0.65, 0.09], [0.72, 0.09], [0.78, 0]];
      for (let k = 1; k < prof.length; k++) {
        const [[y0, o0], [y1, o1]] = [prof[k - 1], prof[k]];
        if (q.side < 0) s.quad(P(b, y0, o0), P(a, y0, o0), P(a, y1, o1), P(b, y1, o1), 0, 0, 1, 0.02);
        else s.quad(P(a, y0, o0), P(b, y0, o0), P(b, y1, o1), P(a, y1, o1), 0, 0, 1, 0.02);
      }
      if (q.side < 0) s.quad(P(a, 0.42, -0.01), P(b, 0.42, -0.01), P(b, 0.78, -0.01), P(a, 0.78, -0.01), 0, 0, 1, 0.1);
      else s.quad(P(b, 0.42, -0.01), P(a, 0.42, -0.01), P(a, 0.78, -0.01), P(b, 0.78, -0.01), 0, 0, 1, 0.1);
      const post = wall(a[0], a[2], 0x8f9599);
      const c = P(a, 0, -0.08);
      post.box(c[0] - 0.05, c[0] + 0.05, c[1] - 0.8, c[1] + 0.7, c[2] - 0.05, c[2] + 0.05, 0b110111);
    }
  }

  // ------------------------------------------------------------------ trottoirs du village
  for (const { r, side, a, b, w } of WALKS) {
    const n = Math.ceil((b - a) / 5);
    for (let i = 1; i <= n; i++) {
      const [p, q] = [along(r, a + ((b - a) * (i - 1)) / n), along(r, a + ((b - a) * i) / n)];
      if (r.joints.some((j) => j.side === side && Math.abs(j.s - q.s) < j.half + 7)) continue;
      const at = (e: typeof p, o: number, dy: number): V3 => [e.x + e.rx * side * (e.half + o), e.y + side * e.half * e.bank + dy, e.z + e.rz * side * (e.half + o)];
      const s = grid.at(p.x, p.z);
      s.color(0xf2e6d2);
      s.data.fill(0);
      s.data[2] = 1;
      const strip = (o0: number, y0: number, o1: number, y1: number, layer: number): void => {
        const A = at(p, o0, y0), B = at(q, o0, y0), C = at(q, o1, y1), D = at(p, o1, y1);
        if (side > 0) s.quadFlat(D, C, B, A, layer, 0);
        else s.quadFlat(A, B, C, D, layer, 0);
      };
      strip(0, -0.02, 0, 0.12, SOL.beton);
      strip(0, 0.12, w, 0.12, SOL.paves);
      strip(w, 0.12, w, -0.6, SOL.beton);
    }
  }

  // ------------------------------------------------------------------ eau du lac
  for (let x = LAKE.x - 480; x < LAKE.x + 480; x += 40)
    for (let z = LAKE.z - 320; z < LAKE.z + 320; z += 40) {
      let wet = false;
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) wet ||= lakeAt(x + i * 10, z + j * 10) < 1.25 && groundHeight(x + i * 10, z + j * 10) < LAKE.y + 0.3;
      if (!wet) continue;
      const s = grid.at(x + 20, z + 20);
      s.color(0xffffff);
      s.data.fill(0);
      s.data[2] = 1;
      s.quadFlat([x, LAKE.y, z + 40], [x + 40, LAKE.y, z + 40], [x + 40, LAKE.y, z], [x, LAKE.y, z], SOL.asphalte, -1);
    }
}

/** Une route : chaussée (avec son dévers), accotements qui rentrent dans le terrain, marquage interrompu aux embranchements. */
function road(r: Route, grid: SoupGrid): void {
  const layer = r.kind === 'terre' ? SOL.terre : SOL.asphalte;
  const code = { route: PAINT.route, rapide: PAINT.rapide, piste: PAINT.circuit, terre: 0, vol: PAINT.piste }[r.kind];
  const lead = (end: { on: string } | null): number => (end ? route(end.on).half + 9 : 0);
  const [la, lb] = [lead(r.a), lead(r.b)];
  const pts = finePoints(r);
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const s = grid.at((a.x + b.x) / 2, (a.z + b.z) / 2);
    const mid = (a.s + b.s) / 2;
    const bare = mid < la || r.length - mid < lb || inJoint(r, mid, 5);
    const tight = Math.abs(a.k) > 1 / 130 || Math.abs(b.y - a.y) / (b.s - a.s) > 0.07;
    const paint = bare ? 0 : code;
    const v = (p: typeof a, o: number, dy: number, lay: number, dirt = false): number => {
      // accotement : terre nue au bord de la chaussée, quelques herbes en s'éloignant
      s.data[0] = dirt ? (dy < 0 ? 0.3 : 0) : o;
      s.data[1] = dirt ? 0 : p.s;
      const e = Math.max(-p.half, Math.min(p.half, o));
      const slope = (b.y - a.y) / Math.max(0.1, b.s - a.s);
      const [tx, tz] = [p.rz, -p.rx];
      const l = Math.hypot(1, p.bank, slope);
      return s.vertex([p.x + p.rx * o, p.y + e * p.bank + dy, p.z + p.rz * o], [(-p.rx * p.bank - tx * slope) / l, 1 / l, (-p.rz * p.bank - tz * slope) / l], lay, 2 * r.half);
    };
    const row: [number, number, number][] = [[-1, -0.9, 1], [-1, 0, 0], [1, 0, 1], [1, -0.9, 0]];
    for (let k = 0; k < 3; k++) {
      const dirt = row[k][2] === 1;
      const o = (p: typeof a, j: number): number => row[j][0] * (p.half + (row[j][1] < 0 ? 3.5 : 0));
      if (dirt) (s.tint[0] = 1.0), (s.tint[1] = 0.93), (s.tint[2] = 0.82);
      else s.color(r.kind === 'terre' ? 0xe9cda6 : 0xffffff, r.kind === 'route' ? 1.12 : 1);
      s.data[2] = dirt ? 0 : r.kind === 'vol' ? r.length : tight ? 1 : 0;
      s.data[3] = dirt ? -1 : paint;
      const lay = dirt ? SOL.terre : layer;
      const n = v(a, o(a, k + 1), row[k + 1][1], lay, dirt);
      v(b, o(b, k + 1), row[k + 1][1], lay, dirt);
      v(b, o(b, k), row[k][1], lay, dirt);
      v(a, o(a, k), row[k][1], lay, dirt);
      s.face(n, n + 1, n + 2);
      s.face(n, n + 2, n + 3);
    }
  }
}

/** Vibreurs rouges et blancs dans les virages du circuit, et damier de la ligne de départ. */
function kerbs(r: Route, grid: SoupGrid): void {
  const quad = (p: ReturnType<typeof along>, q: ReturnType<typeof along>, o0: number, o1: number, y: number, hex: number): void => {
    const at = (e: typeof p, o: number): V3 => [e.x + e.rx * o, e.y + Math.max(-e.half, Math.min(e.half, o)) * e.bank + y, e.z + e.rz * o];
    const s = grid.at(p.x, p.z);
    s.color(hex);
    s.data.fill(0);
    s.data[2] = 1;
    s.quadFlat(at(p, o1), at(q, o1), at(q, o0), at(p, o0), SOL.beton, 0);
  };
  const n = Math.round(r.length / 2.5);
  const at = Array.from({ length: n + 1 }, (_, i) => along(r, (r.length * i) / n));
  for (let i = 0; i < n; i++) {
    let k = 0;
    for (let q = -6; q <= 6; q++) k = Math.max(k, Math.abs(at[(i + q + n) % n].k));
    if (k < 1 / 170 || inJoint(r, at[i].s, 8)) continue;
    for (const e of [-1, 1]) quad(at[i], at[i + 1], e > 0 ? r.half : -r.half - 1.3, e > 0 ? r.half + 1.3 : -r.half, 0.035, i % 2 ? 0xc22b20 : 0xf6f4ee);
  }
  const s0 = nearestOn(r, 1760, 906) + 24;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 14; j++) {
    const w = (2 * r.half) / 14;
    quad(along(r, s0 + i * 0.9), along(r, s0 + (i + 1) * 0.9), -r.half + j * w, -r.half + (j + 1) * w, 0.016, (i + j) % 2 ? 0x1a1b1d : 0xf6f4ee);
  }
}
