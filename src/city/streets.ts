import { CURB, EW, FREEWAY, HILLS_Z, NS, PAD, RIVER, SEA_Y, WALK, groundHeight, hillRoadAt, noise2, smooth, FACADES as F, type CityPlan, type Patch, type Ribbon } from './layout';
import { FAR_HILLS, HILLS, borderX, landSheet, ribbonFrames, riverSheet, steps, terrainSheet, type Sheet } from './ground';
import { CORNER, EAST, LAND, SOUTH_LAND, drape, lift, slopeAt } from './relief';
import { JUNCTIONS, MEDIAN, MEDIANS, PAINT, ROADS, SOUTH, roadRect } from './roads';
import { Soup, SoupGrid } from './soup';
import { SOL } from './textures';

const LAYER: Record<Patch['kind'], number> = { herbe: SOL.herbe, beton: SOL.beton, paves: SOL.paves, parking: SOL.asphalte, terre: SOL.terre, eau: SOL.asphalte, bois: SOL.bois, asphalte: SOL.asphalte, sable: SOL.sable };

/** Rectangle peint : le dernier posé l'emporte. `road` calcule (travers, long, longueur, marquage) en un point. */
interface Paint {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  layer: number;
  /** Largeur de chaussée, ou −1 pour de l'eau. */
  w?: number;
  tint?: number;
  road?: (x: number, z: number) => [number, number, number, number];
  hole?: boolean;
}

/** Fin de la plaine découpée ; au-delà, une seule grande face. */
const FAR_X = 2420;
/** Bande de terrain vague entre la dernière rue et le pied des collines, et teinte de la terre nue (0xeae8e0, en linéaire). */
const EDGE = { x0: NS[0].at - NS[0].w / 2, x1: FAR_X, z1: HILLS_Z + 40 };
const BARE = [0.823, 0.807, 0.745];
const FAR_Z = 1000;

const NONE = (): [number, number, number, number] => [0, 0, 1, 0];

/**
 * Sols sans superposition : deux surfaces au même niveau scintilleraient au loin. On découpe donc tout en cases, chacune gardant le dernier
 * rectangle peint, puis on refait de grands morceaux.
 */
function flatten(list: Paint[], y: number, grid: SoupGrid, split = 260): void {
  const uniq = (v: number[]): number[] => [...new Set(v.map((q) => Math.round(q * 1000) / 1000))].sort((a, b) => a - b);
  const xs: number[] = [];
  const zs: number[] = [];
  for (const p of list) (xs.push(p.x0, p.x1), zs.push(p.z0, p.z1));
  const [xa, xb, za, zb] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  if (split) {
    for (let v = Math.ceil(xa / split) * split; v < xb; v += split) xs.push(v);
    for (let v = Math.ceil(za / split) * split; v < zb; v += split) zs.push(v);
  }
  const X = uniq(xs);
  const Z = uniq(zs);
  const nx = X.length - 1;
  const nz = Z.length - 1;
  const ix = new Map(X.map((v, i) => [v, i]));
  const iz = new Map(Z.map((v, i) => [v, i]));
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  const id = new Int16Array(nx * nz).fill(-1);
  list.forEach((p, k) => {
    const [i0, i1, j0, j1] = [ix.get(r3(p.x0))!, ix.get(r3(p.x1))!, iz.get(r3(p.z0))!, iz.get(r3(p.z1))!];
    for (let j = j0; j < j1; j++) id.fill(k, j * nx + i0, j * nx + i1);
  });
  const cellOf = (v: number): number => (split ? Math.floor(v / split + 1e-6) : 0);
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const k = id[j * nx + i];
      if (k < 0) continue;
      // élargit vers la droite puis vers le bas, sans sortir du quartier
      const cx = cellOf(X[i]);
      const cz = cellOf(Z[j]);
      let i1 = i + 1;
      while (i1 < nx && id[j * nx + i1] === k && cellOf(X[i1]) === cx) i1++;
      let j1 = j + 1;
      grow: while (j1 < nz && cellOf(Z[j1]) === cz) {
        for (let q = i; q < i1; q++) if (id[j1 * nx + q] !== k) break grow;
        j1++;
      }
      for (let b = j; b < j1; b++) id.fill(-1, b * nx + i, b * nx + i1);
      const p = list[k];
      if (p.hole) continue;
      const [x0, x1, z0, z1] = [X[i], X[i1], Z[j], Z[j1]];
      const s = grid.at((x0 + x1) / 2, (z0 + z1) / 2);
      drapedQuad(s, x0, x1, z0, z1, y, p);
    }
}

/** Sol posé sur le relief : découpé là où la pente change, chaque sommet à l'altitude du terrain plus `y`. */
function drapedQuad(s: Soup, x0: number, x1: number, z0: number, z1: number, y: number, p: Pick<Paint, 'layer' | 'w' | 'tint' | 'road'>): void {
  s.color(p.tint ?? 0xffffff);
  const road = p.road ?? NONE;
  drape(x0, x1, z0, z1, (xs, zs) => {
    let first = -1;
    for (const z of zs)
      for (const x of xs) {
        const r = road(x, z);
        for (let q = 0; q < 4; q++) s.data[q] = r[q];
        const [a, b] = slopeAt(x, z, 1.5);
        const l = Math.hypot(a, 1, b);
        const i = s.vertex([x, lift(x, z) + y, z], [-a / l, 1 / l, -b / l], p.layer, p.w ?? 0);
        if (first < 0) first = i;
      }
    const n = xs.length;
    for (let j = 0; j < zs.length - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        const a = first + j * n + i;
        s.face(a, a + n, a + 1);
        s.face(a + 1, a + n, a + n + 1);
      }
  });
}

/** Sol de niveau, à une altitude donnée. */
function flatQuad(s: Soup, x0: number, x1: number, z0: number, z1: number, y: number, p: Pick<Paint, 'layer' | 'w' | 'tint' | 'road'>): void {
  s.color(p.tint ?? 0xffffff);
  const road = p.road ?? NONE;
  const n: [number, number, number] = [0, 1, 0];
  const v = (x: number, z: number): number => {
    const r = road(x, z);
    for (let q = 0; q < 4; q++) s.data[q] = r[q];
    return s.vertex([x, y, z], n, p.layer, p.w ?? 0);
  };
  const a = v(x0, z1);
  v(x1, z1);
  v(x1, z0);
  v(x0, z0);
  s.face(a, a + 1, a + 2);
  s.face(a, a + 2, a + 3);
}

/** Tous les sols de la ville, et les ouvrages en béton (bordures, tabliers, barrières) rangés avec les bâtiments. */
export function buildStreets(plan: CityPlan, solid: SoupGrid): SoupGrid {
  const grid = new SoupGrid(() => new Soup({ extra: 'aRoad', size: 4, uv: 'aSol' }));
  const wall = (x: number, z: number, hex: number, k = 1): Soup => {
    const s = solid.at(x, z);
    s.color(hex, k);
    s.data[0] = F.mur;
    s.data[1] = 3;
    s.data[2] = s.data[3] = 4;
    return s;
  };

  // ------------------------------------------------------------------ niveau de la rue
  const list: Paint[] = [];
  const [xr0, xr1] = [RIVER.x - RIVER.top, RIVER.x + RIVER.top];
  list.push({ x0: -600, x1: FAR_X, z0: -236, z1: FAR_Z, layer: SOL.terre, tint: 0xeae8e0 });
  list.push({ x0: -575, x1: FAR_X, z0: HILLS_Z, z1: -236, layer: SOL.terre, tint: 0xeae8e0 });
  // lisière des collines : dessinée plus bas, avec les mêmes herbes qu'elles
  list.push({ x0: EDGE.x0, x1: EDGE.x1, z0: HILLS_Z, z1: EDGE.z1, layer: 0, hole: true });
  list.push({ x0: xr0, x1: xr1, z0: HILLS_Z, z1: RIVER.z1, layer: 0, hole: true });
  // promenade en béton entre la première rue et le sable
  list.push({ x0: -575, x1: NS[0].at - NS[0].w / 2, z0: HILLS_Z, z1: -236, layer: SOL.paves, tint: 0xf0dcc4 });
  // berges de la rivière
  for (const x of [xr0 - 3, xr1]) list.push({ x0: x, x1: x + 3, z0: HILLS_Z, z1: RIVER.z1, layer: SOL.beton });
  for (const p of plan.patches) if (p.y === 0) list.push({ ...p, layer: LAYER[p.kind], w: p.kind === 'parking' ? 1 : 0, tint: p.kind === 'terre' ? 0xe9dcc4 : undefined });
  // trottoirs des ponts
  for (const s of EW) for (const q of [-1, 1]) list.push({ x0: xr0 - 3, x1: xr1 + 3, z0: s.at + q * (s.w / 4 + (WALK - 0.4) / 2) * 1 - (s.w / 4 + (WALK - 0.4) / 2), z1: s.at + q * (s.w / 4 + (WALK - 0.4) / 2) + (s.w / 4 + (WALK - 0.4) / 2), layer: SOL.trottoir });
  for (const r of ROADS) {
    const R = roadRect(r);
    const L = Math.abs(r.b - r.a);
    const sg = Math.sign(r.b - r.a);
    const road = (x: number, z: number): [number, number, number, number] => (r.axis === 'x' ? [sg * (z - r.at), sg * (x - r.a), L, r.paint] : [-sg * (x - r.at), sg * (z - r.a), L, r.paint]);
    list.push({ ...R, layer: SOL.asphalte, w: r.w, road });
  }
  for (const q of JUNCTIONS) list.push({ x0: q.x - q.hx, x1: q.x + q.hx, z0: q.z - q.hz, z1: q.z + q.hz, layer: SOL.asphalte });
  // l'aire d'essai garde son sol quadrillé, dessiné à part ; les pâtés de maisons sont surélevés
  list.push({ ...PAD, layer: 0, hole: true });
  for (const b of plan.blocks) list.push({ x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, layer: 0, hole: true });
  flatten(list, 0, grid);

  // ------------------------------------------------------------------ pâtés de maisons : bordure, trottoir, sols intérieurs
  const byBlock = plan.blocks.map((b) => ({ b, list: [{ x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, layer: SOL.trottoir }] as Paint[] }));
  for (const p of plan.patches) {
    if (p.y !== CURB) continue;
    const c = byBlock.find(({ b }) => p.x0 >= b.x0 - 0.01 && p.x1 <= b.x1 + 0.01 && p.z0 >= b.z0 - 0.01 && p.z1 <= b.z1 + 0.01);
    const mid = (p.z0 + p.z1) / 2;
    // parking : (x, distance à l'allée centrale) pour tracer les épis
    c?.list.push({ x0: p.x0, x1: p.x1, z0: p.z0, z1: p.z1, layer: LAYER[p.kind], w: p.kind === 'eau' ? -1 : 0, road: p.kind === 'parking' ? (x, z) => [x, z - mid, 1, p.z1 - p.z0 > 10 ? PAINT.parking : 0] : undefined });
  }
  for (const { b, list: l } of byBlock) {
    flatten(l, CURB, grid, 0);
    curb(b.x0, b.x1, b.z0, b.z1);
  }
  function curb(x0: number, x1: number, z0: number, z1: number): void {
    const s = wall((x0 + x1) / 2, (z0 + z1) / 2, 0xcfcbc1);
    const strip = (pts: [number, number][]): void => {
      for (let k = 1; k < pts.length; k++) {
        const [a, b] = [pts[k - 1], pts[k]];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 1e-6) continue;
        const [ha, hb] = [lift(a[0], a[1]), lift(b[0], b[1])];
        s.quad([a[0], ha - 0.02, a[1]], [b[0], hb - 0.02, b[1]], [b[0], hb + CURB, b[1]], [a[0], ha + CURB, a[1]], 0, 0, L / 4, 0.04);
      }
    };
    const alongX = (z: number): [number, number][] => {
      const p: [number, number][] = [];
      drape(x0, x1, z - 0.01, z + 0.01, (xs) => xs.forEach((x) => p.push([x, z])));
      return p;
    };
    const alongZ = (x: number): [number, number][] => {
      const p: [number, number][] = [];
      drape(x - 0.01, x + 0.01, z0, z1, (_x, zs) => zs.forEach((z) => p.push([x, z])));
      return p;
    };
    strip(alongX(z1));
    strip(alongX(z0).reverse());
    strip(alongZ(x1).reverse());
    strip(alongZ(x0));
  }
  for (const [a, b] of MEDIANS) {
    drapedQuad(grid.at((a + b) / 2, EW[0].at), a, b, EW[0].at - MEDIAN, EW[0].at + MEDIAN, CURB, { layer: SOL.herbe });
    curb(a, b, EW[0].at - MEDIAN, EW[0].at + MEDIAN);
  }
  // sols en hauteur : parking de l'observatoire
  for (const p of plan.patches) if (p.y > CURB + 1) flatQuad(grid.at((p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2), p.x0, p.x1, p.z0, p.z1, p.y, { layer: LAYER[p.kind] });
  for (const d of plan.decks) {
    const mid = (d.z0 + d.z1) / 2;
    flatQuad(grid.at((d.x0 + d.x1) / 2, mid), d.x0, d.x1, d.z0, d.z1, d.y, { layer: SOL.beton, road: (x, z) => [x, z - mid, 1, d.z1 - d.z0 > 20 ? PAINT.parking : 0] });
    wall((d.x0 + d.x1) / 2, mid, 0xd6d2c8).box(d.x0, d.x1, d.y - d.t, d.y - 0.002, d.z0, d.z1, 0b111011, 0.25);
  }

  // ------------------------------------------------------------------ rivière
  {
    const r = riverSheet();
    const rows = r.pos.length / 24;
    // le lit est coupé en tronçons pour que le hors-champ ne coûte rien
    for (let j = 0; j < rows - 1; j++) {
      const z0 = r.pos[24 * j + 2];
      const z1 = r.pos[24 * (j + 1) + 2];
      const n = Math.max(1, Math.round((z1 - z0) / 130));
      for (let q = 0; q < n; q++) {
        const f0 = q / n;
        const f1 = (q + 1) / n;
        const s = grid.at(RIVER.x, z0 + (z1 - z0) * (f0 + f1) * 0.5);
        for (let i = 0; i < 7; i++) {
          const P = (row: number, col: number): [number, number, number] => [r.pos[24 * row + 3 * col], r.pos[24 * row + 3 * col + 1], r.pos[24 * row + 3 * col + 2]];
          const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [a[0], a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
          s.color(i === 3 ? 0x7f8a78 : i === 2 || i === 4 ? 0xaeb09c : 0xe9e4d8);
          s.data[0] = s.data[1] = s.data[3] = 0;
          s.data[2] = 1;
          s.quadFlat(mix(P(j, i), P(j + 1, i), f1), mix(P(j, i + 1), P(j + 1, i + 1), f1), mix(P(j, i + 1), P(j + 1, i + 1), f0), mix(P(j, i), P(j + 1, i), f0), SOL.beton, 0);
        }
      }
    }
    // filet d'eau
    for (let z = RIVER.z0 + 62; z < RIVER.z1 - RIVER.ramp - 26; z += 150) flatQuad(grid.at(RIVER.x, z + 60), RIVER.x - 2.1, RIVER.x + 2.1, z, Math.min(z + 150, RIVER.z1 - RIVER.ramp - 26), -RIVER.depth - 0.135, { layer: SOL.asphalte, w: -1 });
    // garde-corps en haut des berges, interrompu aux ponts
    const cuts = EW.map((s) => [s.at - s.w / 2 - WALK, s.at + s.w / 2 + WALK]).sort((a, b) => a[0] - b[0]);
    let z = HILLS_Z + 4;
    for (const [a, b] of [...cuts, [RIVER.z1 - 60, 0]]) {
      for (let q = z; q < a - 0.5; q += 60) for (const x of [xr0 - 0.55, xr1 + 0.35]) wall(x, q, 0xb9b4a9).box(x, x + 0.2, 0, 0.9, q, Math.min(q + 60, a), 0b110111, 0.25);
      z = b;
    }
  }

  // ------------------------------------------------------------------ rubans
  for (const r of plan.ribbons) ribbon(r, grid, wall);
  // séparateur central et butée de l'autoroute
  for (let x = FREEWAY.x0; x < FREEWAY.x1; x += 120) jersey(wall(x + 60, FREEWAY.z, 0xc9c5bb), [x, FREEWAY.y, FREEWAY.z], [Math.min(x + 120, FREEWAY.x1), FREEWAY.y, FREEWAY.z], [0, 0, 1], 1.04);
  wall(FREEWAY.x0, FREEWAY.z, 0xd8a92a).box(FREEWAY.x0, FREEWAY.x0 + 0.8, FREEWAY.y, FREEWAY.y + 1.04, FREEWAY.z - FREEWAY.half, FREEWAY.z + FREEWAY.half, 0b110111, 0.25);

  // ------------------------------------------------------------------ plage, collines, falaise, quai
  const natural = (t: Sheet, e: number, layer: number, tone: (s: Soup, x: number, y: number, z: number, ny: number) => void): void => {
    const mid = 3 * (Math.floor(t.nz / 2) * (t.nx + 1) + Math.floor(t.nx / 2));
    const s = grid.at(t.pos[mid], t.pos[mid + 2]);
    s.data[0] = s.data[1] = s.data[3] = 0;
    s.data[2] = 1;
    s.sheet(
      t.pos,
      t.idx,
      () => [layer, 0],
      (x, y, z, ny) => tone(s, x, y, z, ny),
      (x, z) => {
        const a = groundHeight(Math.max(x + e, -574.9), z) - groundHeight(x > -575 ? Math.max(x - e, -574.9) : x - e, z);
        const b = groundHeight(x, z + e) - groundHeight(x, z - e);
        const l = Math.hypot(a, 2 * e, b);
        return [-a / l, (2 * e) / l, -b / l];
      },
    );
  };
  for (let z = -2400; z < -236; z += 270.5) natural(terrainSheet(steps(-760, -575, 6), steps(z, z + 270.5, 6.147)), 3.7, SOL.sable, (s, _x, y) => s.color(0xffffff, y < SEA_Y + 0.45 ? 0.62 : 0.72 + 0.28 * smooth(SEA_Y + 0.45, SEA_Y + 0.9, y)));
  const slope = (s: Soup, x: number, y: number, z: number, ny: number): void => {
    // herbe sèche sur les croupes, maquis au fond des ravins, terre nue dans les pentes raides
    const n = noise2(x / 24, z / 24) * 0.6 + noise2(x / 7, z / 7) * 0.4;
    const wood = smooth(0.34, 0.68, noise2(x / 70 + 9, z / 70));
    const steep = 1 - smooth(0.74, 0.88, ny);
    const near = hillRoadAt(x, z);
    const dust = near ? 1 - smooth(8, 15, near.d) : 0;
    const green = Math.max(0, Math.min(1, 0.15 + 1.15 * wood + 0.9 * (n - 0.5))) * (1 - 0.75 * steep) * (1 - dust);
    const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
    const r = mix(mix(1.28, 0.62, green), 1.12, Math.max(steep, dust) * 0.75);
    const v = mix(mix(1.24, 0.76, green), 1.02, Math.max(steep, dust) * 0.75);
    const b = mix(mix(1.1, 0.6, green), 0.98, Math.max(steep, dust) * 0.75);
    s.tint[0] = r * 0.95;
    s.tint[1] = v * 0.95;
    s.tint[2] = b * 0.95;
    void y;
  };
  for (const t of HILLS) natural(terrainSheet(t.X, t.Z), 4.8, SOL.terre, slope);
  // la lisière : l'herbe des collines s'éclaircit jusqu'à la terre nue du bord de la rue
  for (const [a, b] of [[EDGE.x0, xr0 - 3], [xr1 + 3, EDGE.x1]])
    for (let x = a; x < b - 1; x += 260)
      natural(terrainSheet(borderX(x, Math.min(x + 260, b)), steps(HILLS_Z, EDGE.z1, 8)), 4.8, SOL.terre, (s, X, y, Z, ny) => {
        slope(s, X, y, Z, ny);
        const k = smooth(HILLS_Z + 8, EDGE.z1 - 1, Z);
        for (let q = 0; q < 3; q++) s.tint[q] += (BARE[q] - s.tint[q]) * k;
      });
  // lointain : mailles larges
  for (const t of FAR_HILLS) natural(terrainSheet(t.X, t.Z), 40, SOL.terre, slope);
  // montagnes à l'est et au sud, par morceaux pour que le hors-champ ne coûte rien
  for (const [L, x0, x1, z0, z1] of [[EAST, LAND.xe, LAND.xf, LAND.zn, LAND.z0], [SOUTH_LAND, LAND.xq, LAND.xe, LAND.zs, LAND.zf], [CORNER, LAND.xe, LAND.xf, LAND.z0, LAND.zf]] as const) {
    const [nx, nz] = [Math.max(1, Math.round((x1 - x0) / 1400)), Math.max(1, Math.round((z1 - z0) / 1400))];
    const X = L.X.filter((x) => x >= x0 - 0.01 && x <= x1 + 0.01);
    const Z = L.Z.filter((z) => z >= z0 - 0.01 && z <= z1 + 0.01);
    const part = (V: number[], n: number, k: number): [number, number] => [V[Math.round(((V.length - 1) * k) / n)], V[Math.round(((V.length - 1) * (k + 1)) / n)]];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) natural(landSheet(L, ...part(X, nx, i), ...part(Z, nz, j)), 60, SOL.terre, slope);
  }
  // falaise au bord de la plage
  for (let z = -2400; z < HILLS_Z; z += 24) {
    const s = grid.at(-574, z);
    s.color(0xc9a97c, 0.8);
    s.data.fill(0);
    s.data[2] = 1;
    const [h0, h1] = [groundHeight(-574.99, z), groundHeight(-574.99, z + 24)];
    s.quadFlat([-575, -0.3, z], [-575, -0.3, z + 24], [-575, Math.max(h1, -0.2), z + 24], [-575, Math.max(h0, -0.2), z], SOL.terre, 0);
  }
  for (let z = -236; z < 1000; z += 309) wall(-600, z, 0x8f8b82).box(-600.01, -600, -7, 0, z, z + 309, 0b10, 0.25);
  wall(-590, -236, 0x8f8b82).quad([-575, -7, -236], [-600, -7, -236], [-600, 0, -236], [-575, 0, -236], 0, 0, 6, 2);
  return grid;
}

type Wall = (x: number, z: number, hex: number, k?: number) => Soup;

/** Glissière en béton : pied large, haut mince. */
function jersey(s: Soup, a: readonly [number, number, number], b: readonly [number, number, number], r: readonly [number, number, number], h: number): void {
  const prof: [number, number][] = [[0.3, 0], [0.27, 0.08], [0.13, 0.32], [0.09, h]];
  const p = (q: readonly [number, number, number], o: number, y: number): [number, number, number] => [q[0] + r[0] * o, q[1] + y, q[2] + r[2] * o];
  const L = Math.hypot(b[0] - a[0], b[2] - a[2]) / 4;
  for (let i = 0; i < 3; i++) {
    const [o0, y0] = prof[i];
    const [o1, y1] = prof[i + 1];
    s.quad(p(a, o0, y0), p(b, o0, y0), p(b, o1, y1), p(a, o1, y1), 0, y0 / 4, L, y1 / 4);
    s.quad(p(b, -o0, y0), p(a, -o0, y0), p(a, -o1, y1), p(b, -o1, y1), 0, y0 / 4, L, y1 / 4);
  }
  s.quad(p(a, 0.09, h), p(b, 0.09, h), p(b, -0.09, h), p(a, -0.09, h), 0, 0, L, 0.05);
}

function ribbon(r: Ribbon, grid: SoupGrid, wall: Wall): void {
  const f = ribbonFrames(r.pts);
  const L = f[f.length - 1].s;
  const layer = r.kind === 'jetee' ? SOL.bois : r.kind === 'colline' || r.kind === 'bretelle' ? SOL.asphalte : SOL.beton;
  const paint = { autoroute: PAINT.autoroute, bretelle: PAINT.bretelle, colline: PAINT.colline, pont: 0, jetee: 0, rampe: PAINT.bretelle }[r.kind];
  const at = (i: number, o: number, dy: number): [number, number, number] => [f[i].p.x + f[i].r.x * o, f[i].p.y + dy, f[i].p.z + f[i].r.z * o];
  const e = r.half;
  const last = r.kind === 'autoroute' || r.kind === 'jetee' || r.kind === 'pont' || r.kind === 'rampe' ? r.half - 0.2 : r.half - 0.2;
  for (let i = 1; i < f.length; i++) {
    const a = i - 1;
    const x = (f[a].p.x + f[i].p.x) / 2;
    const z = (f[a].p.z + f[i].p.z) / 2;
    if (r.kind !== 'pont') {
      const s = grid.at(x, z);
      s.color(0xffffff);
      // section : chaussée, et accotements de terre pour la route des collines
      const row: [number, number, number][] = r.kind === 'colline' ? [[-e - 3.5, -0.9, 1], [-e, 0, 0], [e, 0, 1], [e + 3.5, -0.9, 0]] : [[-e, 0, 0], [e, 0, 0]];
      for (let k = 0; k < row.length - 1; k++) {
        const [o0, y0, dirt] = row[k];
        const [o1, y1] = row[k + 1];
        const lay = dirt ? SOL.terre : layer;
        if (dirt) s.color(0xcdb894);
        else s.color(0xffffff);
        s.data[2] = L;
        s.data[3] = dirt ? 0 : paint;
        const v = (q: number, o: number, dy: number): number => {
          s.data[0] = o;
          s.data[1] = f[q].s;
          const g = Math.hypot(f[i].p.y - f[a].p.y, 1);
          return s.vertex(at(q, o, dy), [0, 1 / g, 0], lay, 2 * r.half);
        };
        const n = v(a, o1, y1);
        v(i, o1, y1);
        v(i, o0, y0);
        v(a, o0, y0);
        s.face(n, n + 1, n + 2);
        s.face(n, n + 2, n + 3);
      }
    }
    if (r.kind === 'colline') continue;
    // tranche et dessous du tablier
    const w = wall(x, z, r.kind === 'jetee' ? 0x8d7a63 : 0xc4c0b6);
    const t = r.thickness;
    const u = (f[i].s - f[a].s) / 4;
    const top = r.kind === 'pont' ? 0 : -0.002;
    w.quad(at(a, e, -t), at(i, e, -t), at(i, e, top), at(a, e, top), 0, 0, u, 0.25);
    w.quad(at(i, -e, -t), at(a, -e, -t), at(a, -e, top), at(i, -e, top), 0, 0, u, 0.25);
    if (f[i].p.y > 0.5 || r.kind === 'pont') w.quad(at(a, -e, -t), at(i, -e, -t), at(i, e, -t), at(a, e, -t), 0, 0, u, e / 2);
    // barrières, exactement où la physique les met
    const mid = (f[i].s + f[a].s) / 2;
    for (const [side, spans] of [[-1, r.left], [1, r.right]] as const) {
      if (!spans.some(([p, q]) => mid > p && mid < q)) continue;
      const o = side * last;
      if (r.kind === 'jetee' || r.kind === 'pont') {
        // garde-corps : main courante, lisse et poteaux
        const c = wall(x, z, r.kind === 'jetee' ? 0xe8e2d4 : 0xb7b9b4);
        const rail = (y0: number, y1: number, h: number): void => {
          c.quad(at(a, o + h, y0), at(i, o + h, y0), at(i, o + h, y1), at(a, o + h, y1), 0, 0, u, 0.05);
          c.quad(at(i, o - h, y0), at(a, o - h, y0), at(a, o - h, y1), at(i, o - h, y1), 0, 0, u, 0.05);
          c.quad(at(a, o + h, y1), at(i, o + h, y1), at(i, o - h, y1), at(a, o - h, y1), 0, 0, u, 0.05);
        };
        rail(0.96, 1.04, 0.07);
        if (r.kind === 'pont') rail(0, 0.6, 0.12);
        else {
          rail(0.5, 0.56, 0.035);
          rail(0.16, 0.22, 0.035);
        }
        const len = f[i].s - f[a].s;
        const n = Math.max(1, Math.round(len / 2.6));
        for (let q = 0; q < n; q++) {
          const g = (q + 0.5) / n;
          const px = f[a].p.x + (f[i].p.x - f[a].p.x) * g + f[i].r.x * o;
          const pz = f[a].p.z + (f[i].p.z - f[a].p.z) * g + f[i].r.z * o;
          const py = f[a].p.y + (f[i].p.y - f[a].p.y) * g;
          c.box(px - 0.06, px + 0.06, py, py + 0.98, pz - 0.06, pz + 0.06, 0b110011);
        }
      } else if (r.kind === 'rampe') {
        const c = wall(x, z, 0xe6e1d6);
        const p = (q: number, oo: number, y: number): [number, number, number] => at(q, oo, y);
        c.quad(p(a, o + 0.1, 0), p(i, o + 0.1, 0), p(i, o + 0.1, 0.95), p(a, o + 0.1, 0.95), 0, 0, u, 0.25);
        c.quad(p(i, o - 0.1, 0), p(a, o - 0.1, 0), p(a, o - 0.1, 0.95), p(i, o - 0.1, 0.95), 0, 0, u, 0.25);
        c.quad(p(a, o + 0.1, 0.95), p(i, o + 0.1, 0.95), p(i, o - 0.1, 0.95), p(a, o - 0.1, 0.95), 0, 0, u, 0.05);
      } else {
        const R: [number, number, number] = [f[i].r.x, 0, f[i].r.z];
        jersey(wall(x, z, 0xc9c5bb), at(a, o, 0), at(i, o, 0), R, 1.04);
      }
    }
  }
}

export const SOUTH_Z = SOUTH.at;
