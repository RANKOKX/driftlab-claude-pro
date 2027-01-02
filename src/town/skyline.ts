import * as THREE from 'three';

/*
 * Ce que les immeubles cachent. Dans une rue, les façades du premier rang masquent presque toute la ville ; la carte graphique dessinait pourtant les
 * quartiers de derrière en entier, à chaque image, pour les recouvrir ensuite. C'est ce qui rendait la ville plus lourde que la campagne.
 *
 * On relève une fois les grands murs de la ville. À chaque déplacement de l'œil, on note pour chaque direction la hauteur sous laquelle un mur bouche la vue :
 * une ligne de toits. Un morceau de ville tout entier sous cette ligne, et plus loin que les murs qui la font, n'est pas dessiné. Tout est compté large : on ne
 * cache que ce qui est caché à coup sûr, et l'image est exactement la même.
 */

/** Directions autour de l'œil. */
const N = 720;
const TURN = N / (2 * Math.PI);
/** Un mur plus proche que `RING[k]` compte pour tout ce qui est au-delà (m). */
const RING = [22, 45, 80, 130, 210, 320, 480, 760];
/** Jusqu'où l'on cherche les murs, et au-delà de quelle distance seuls les grands comptent (m). */
const REACH = 760;
const NEAR = 400;
const CELL = 64;
/** Le calcul reste juste tant que l'œil ne s'est pas déplacé de plus que cela (m), à plat et en hauteur. */
const SLIP = 1.6;
const RISE = 0.5;

/** Murs relevés : plan (normale, distance à l'origine), deux bouts, bas et haut, et s'ils partent du sol. */
interface Wall {
  nx: number;
  nz: number;
  p: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  y0: number;
  y1: number;
  foot: boolean;
  /** Mur qui continue celui-ci au-delà de chaque bout, ou -1. */
  a: number;
  b: number;
}
interface Rect {
  s0: number;
  s1: number;
  y0: number;
  y1: number;
}

/** Relève les grands murs verticaux. @param floor hauteur du sol. */
export function surveyWalls(shapes: Iterable<THREE.BufferGeometry>, floor: (x: number, z: number) => number): Wall[] {
  const planes = new Map<string, { nx: number; nz: number; p: number; list: Rect[] }>();
  const P = new Float64Array(12);
  for (const g of shapes) {
    const at = g.getAttribute('position');
    const ix = g.index?.array;
    const n = ix ? ix.length : at.count;
    const v = (k: number): number => (ix ? ix[k] : k);
    for (let t = 0; t + 5 < n; t += 3) {
      // un mur est posé en deux triangles qui se suivent et partagent une diagonale
      const [a, b, c, d, e, f] = [v(t), v(t + 1), v(t + 2), v(t + 3), v(t + 4), v(t + 5)];
      const fresh = d !== a && d !== b && d !== c ? d : e !== a && e !== b && e !== c ? e : f;
      const shared = Number(d === a || d === b || d === c) + Number(e === a || e === b || e === c) + Number(f === a || f === b || f === c);
      if (shared !== 2) continue;
      for (const [i, q] of [a, b, c, fresh].entries()) {
        P[3 * i] = at.getX(q);
        P[3 * i + 1] = at.getY(q);
        P[3 * i + 2] = at.getZ(q);
      }
      t += 3;
      const [ux, uy, uz, wx, wy, wz] = [P[3] - P[0], P[4] - P[1], P[5] - P[2], P[6] - P[0], P[7] - P[1], P[8] - P[2]];
      let [nx, ny, nz] = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
      const l = Math.hypot(nx, ny, nz);
      if (l < 0.5 || Math.abs(ny) > 0.04 * l) continue;
      (nx /= l), (nz /= l), (ny = 0);
      const h = Math.hypot(nx, nz);
      (nx /= h), (nz /= h);
      // le long du mur : s. Les deux bouts de gauche, puis les deux de droite
      const S = [0, 3, 6, 9].map((i) => ({ s: P[i] * nz - P[i + 2] * nx, y: P[i + 1], p: P[i] * nx + P[i + 2] * nz })).sort((i, j) => i.s - j.s);
      const p = (S[0].p + S[1].p + S[2].p + S[3].p) / 4;
      if (S.some((q) => Math.abs(q.p - p) > 0.12)) continue;
      // rectangle entièrement contenu dans la face
      const r: Rect = { s0: S[1].s, s1: S[2].s, y0: Math.max(Math.min(S[0].y, S[1].y), Math.min(S[2].y, S[3].y)), y1: Math.min(Math.max(S[0].y, S[1].y), Math.max(S[2].y, S[3].y)) };
      // la version lointaine des quartiers laisse tomber les petites faces : elles ne comptent donc pas comme murs
      if (r.s1 - r.s0 < 1.7 || r.y1 - r.y0 < 1.7) continue;
      const key = `${Math.round(Math.atan2(nz, nx) * 150)} ${Math.round(p * 4)}`;
      const q = planes.get(key);
      if (q) q.list.push(r);
      else planes.set(key, { nx, nz, p, list: [r] });
    }
  }
  const walls: Wall[] = [];
  for (const { nx, nz, p, list } of planes.values())
    for (const r of merge(list)) {
      if (r.s1 - r.s0 < 4 || r.y1 - r.y0 < 3) continue;
      const end = (s: number): [number, number] => [nx * p + nz * s, nz * p - nx * s];
      const [[ax, az], [bx, bz]] = [end(r.s0), end(r.s1)];
      const low = Math.min(floor(ax, az), floor(bx, bz), floor((ax + bx) / 2, (az + bz) / 2));
      if (r.y1 - low < 4) continue;
      walls.push({ nx, nz, p, ax, az, bx, bz, y0: r.y0, y1: r.y1, foot: r.y0 < low + 0.6, a: -1, b: -1 });
    }
  join(walls);
  return walls;
}

/** Fond les rectangles d'un même plan qui se touchent : étages posés l'un sur l'autre, travées côte à côte. */
function merge(list: Rect[]): Rect[] {
  let all = list;
  const pass = (along: boolean): void => {
    const [lo, hi, a, b] = along ? (['s0', 's1', 'y0', 'y1'] as const) : (['y0', 'y1', 's0', 's1'] as const);
    all.sort((p, q) => Math.round(p[a] * 2) - Math.round(q[a] * 2) || Math.round(p[b] * 2) - Math.round(q[b] * 2) || p[lo] - q[lo]);
    const out: Rect[] = [];
    for (const r of all) {
      const q = out[out.length - 1];
      if (q && Math.abs(q[a] - r[a]) < 0.35 && Math.abs(q[b] - r[b]) < 0.35 && r[lo] <= q[hi] + 0.12) {
        q[hi] = Math.max(q[hi], r[hi]);
        q[a] = Math.max(q[a], r[a]);
        q[b] = Math.min(q[b], r[b]);
      } else out.push({ ...r });
    }
    all = out;
  };
  for (const along of [false, true, false, true, false]) if (all.length > 1) pass(along);
  return all;
}

/** Relie les murs bout à bout : un coin d'immeuble, ou deux maisons mitoyennes, ne laissent pas passer le regard. */
function join(walls: Wall[]): void {
  const ends = new Map<string, number[]>();
  const key = (x: number, z: number): string => `${Math.round(x)} ${Math.round(z)}`;
  walls.forEach((w, i) => {
    for (const [x, z] of [[w.ax, w.az], [w.bx, w.bz]]) {
      const k = key(x, z);
      const l = ends.get(k);
      if (l) l.push(i);
      else ends.set(k, [i]);
    }
  });
  const next = (w: Wall, i: number, x: number, z: number): number => {
    let best = -1;
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const j of ends.get(key(x + dx, z + dz)) ?? []) {
          const q = walls[j];
          if (j === i || !(q.foot === w.foot) || Math.min(Math.hypot(q.ax - x, q.az - z), Math.hypot(q.bx - x, q.bz - z)) > 0.45) continue;
          if (best < 0 || q.y1 > walls[best].y1) best = j;
        }
    return best;
  };
  walls.forEach((w, i) => {
    w.a = next(w, i, w.ax, w.az);
    w.b = next(w, i, w.bx, w.bz);
  });
}

/** Ligne de toits autour de l'œil. */
export class Roofline {
  private readonly cells = new Map<number, number[]>();
  private readonly tall: number[] = [];
  /** Pente (hauteur sur distance) sous laquelle la vue est bouchée, par anneau et par direction. */
  private readonly line = RING.map(() => new Float32Array(N));
  private readonly cos = new Float64Array(N + 1);
  private readonly sin = new Float64Array(N + 1);
  private readonly eye = new THREE.Vector3(1e9, 0, 0);
  /** Murs à portée de la case où se trouve l'œil : ceux qui partent du sol, puis les étages en retrait. */
  private feet: number[] = [];
  private upper: number[] = [];
  private tile = NaN;
  /** Nombre de murs comptés à la dernière mise à jour. */
  used = 0;

  constructor(readonly walls: readonly Wall[]) {
    for (let i = 0; i <= N; i++) {
      this.cos[i] = Math.cos(i / TURN);
      this.sin[i] = Math.sin(i / TURN);
    }
    walls.forEach((w, i) => {
      const k = this.key(Math.floor((w.ax + w.bx) / 2 / CELL), Math.floor((w.az + w.bz) / 2 / CELL));
      const l = this.cells.get(k);
      if (l) l.push(i);
      else this.cells.set(k, [i]);
      if (w.y1 - w.y0 > 16 && Math.hypot(w.bx - w.ax, w.bz - w.az) > 9) this.tall.push(i);
    });
  }
  private key(i: number, j: number): number {
    return (i + 4096) * 8192 + (j + 4096);
  }

  /** @returns vrai si la ligne vient d'être refaite. */
  update(eye: THREE.Vector3): boolean {
    if (!this.walls.length || (Math.hypot(eye.x - this.eye.x, eye.z - this.eye.z) < SLIP * 0.55 && Math.abs(eye.y - this.eye.y) < RISE * 0.55)) return false;
    this.eye.copy(eye);
    for (const l of this.line) l.fill(-1e3);
    this.gather();
    this.used = 0;
    for (const i of this.feet) this.raise(this.walls[i]);
    this.settle();
    // étages en retrait : ils ne prolongent la ligne que là où elle monte déjà jusqu'à leur pied
    for (const i of this.upper) this.raise(this.walls[i]);
    this.settle();
    return true;
  }
  /** Murs utiles autour de l'œil. La liste vaut pour toute une case : elle n'est refaite qu'en passant dans la suivante. */
  private gather(): void {
    const { eye, walls } = this;
    const [ci, cj] = [Math.floor(eye.x / CELL), Math.floor(eye.z / CELL)];
    const tile = this.key(ci, cj);
    if (tile === this.tile) return;
    this.tile = tile;
    this.feet = [];
    this.upper = [];
    const [x, z] = [(ci + 0.5) * CELL, (cj + 0.5) * CELL];
    const see = (i: number, far: boolean): void => {
      const w = walls[i];
      const [dx, dz] = [(w.ax + w.bx) / 2 - x, (w.az + w.bz) / 2 - z];
      const d = Math.sqrt(dx * dx + dz * dz);
      // de dos où que l'œil soit dans la case, une face n'est jamais dessinée : elle ne cache rien
      if (d > REACH + CELL || far !== d > NEAR || x * w.nx + z * w.nz - w.p < -0.75 * CELL) return;
      (w.foot ? this.feet : this.upper).push(i);
    };
    const n = Math.ceil(NEAR / CELL) + 1;
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const q of this.cells.get(this.key(ci + i, cj + j)) ?? []) see(q, false);
    for (const q of this.tall) see(q, true);
  }
  private settle(): void {
    for (let k = 1; k < RING.length; k++) {
      const [a, b] = [this.line[k - 1], this.line[k]];
      for (let i = 0; i < N; i++) if (a[i] > b[i]) b[i] = a[i];
    }
  }

  private raise(w: Wall): void {
    const { eye, walls, line, cos, sin } = this;
    // de dos ou presque, ou trop bas pour cacher quoi que ce soit
    const front = eye.x * w.nx + eye.z * w.nz - w.p;
    if (front < SLIP + 0.3 || w.y1 < eye.y + 1) return;
    this.used++;
    const ax = w.ax - eye.x;
    const az = w.az - eye.z;
    const bx = w.bx - eye.x;
    const bz = w.bz - eye.z;
    const da = Math.sqrt(ax * ax + az * az);
    const db = Math.sqrt(bx * bx + bz * bz);
    let t0 = Math.atan2(az, ax);
    let t1 = Math.atan2(bz, bx);
    let [first, last] = [da, db];
    let [na, nb] = [w.a, w.b];
    let turn = t1 - t0;
    if (turn > Math.PI) turn -= 2 * Math.PI;
    if (turn < -Math.PI) turn += 2 * Math.PI;
    if (turn < 0) {
      t0 = t1;
      turn = -turn;
      [first, last] = [last, first];
      [na, nb] = [nb, na];
    }
    // un bout libre est rogné de ce que l'œil peut encore bouger ; un bout que continue un mur au moins aussi haut déborde d'autant
    const slack = (d: number, j: number): number => {
      const k = Math.asin(Math.min(0.9, SLIP / Math.max(d, 0.1)));
      const q = j >= 0 ? walls[j] : null;
      return q && q.y1 > w.y1 - 0.3 && eye.x * q.nx + eye.z * q.nz - q.p > SLIP + 0.3 ? -k : k;
    };
    const from = Math.ceil((t0 + slack(first, na)) * TURN);
    t1 = t0 + turn;
    const to = Math.floor((t1 - slack(last, nb)) * TURN);
    if (to <= from) return;
    // distance au plan du mur, comptée au plus loin que l'œil puisse aller
    const p = -front;
    const [rise, base] = [w.y1 - eye.y - RISE, w.y0 - eye.y + RISE];
    if (rise <= 0) return;
    const [lo, hi] = [Math.floor(t0 * TURN), Math.ceil(t1 * TURN)];
    for (let b = from; b < to; b++) {
      const i = ((b % N) + N) % N;
      // au-delà d'un bout, le mur voisin peut s'éloigner : on garde la pente du bout, un peu réduite
      const k = Math.min(Math.max(b, lo), hi - 1);
      const q = k === b ? i : ((k % N) + N) % N;
      const c = Math.min((cos[q] * w.nx + sin[q] * w.nz) / p, (cos[q + 1] * w.nx + sin[q + 1] * w.nz) / p);
      if (c <= 1e-5) continue;
      const far = 1 / c + SLIP;
      let ring = 0;
      while (ring < RING.length && RING[ring] < far) ring++;
      if (ring === RING.length) continue;
      const s = (rise / far) * (k === b ? 1 : 0.8);
      const l = line[ring];
      if (s <= l[i] || (!w.foot && l[i] < base / Math.max(far - 2 * SLIP, 1))) continue;
      l[i] = s;
    }
  }

  /** Cette boîte est-elle entièrement cachée, d'où que l'œil regarde à un pas près ? */
  hides(x0: number, x1: number, z0: number, z1: number, top: number): boolean {
    const { eye, line } = this;
    const dx0 = x0 - eye.x;
    const dx1 = x1 - eye.x;
    const dz0 = z0 - eye.z;
    const dz1 = z1 - eye.z;
    const ox = dx0 > 0 ? dx0 : dx1 < 0 ? dx1 : 0;
    const oz = dz0 > 0 ? dz0 : dz1 < 0 ? dz1 : 0;
    const near = Math.sqrt(ox * ox + oz * oz) - SLIP;
    if (near < RING[0]) return false;
    let ring = RING.length - 1;
    while (RING[ring] > near) ring--;
    const rise = top - eye.y + RISE;
    let s = rise / near;
    if (rise < 0) {
      const fx = Math.max(-dx0, dx1);
      const fz = Math.max(-dz0, dz1);
      s = rise / Math.sqrt(fx * fx + fz * fz);
    }
    // les deux coins qui bordent la boîte, vus de l'œil : elle est dehors, donc vue sous moins d'un demi-tour
    const mid = Math.atan2(dz0 + dz1, dx0 + dx1);
    const cm = Math.cos(mid);
    const sm = Math.sin(mid);
    let lo = 0;
    let hi = 0;
    for (let c = 0; c < 4; c++) {
      const x = c & 2 ? dx1 : dx0;
      const z = c & 1 ? dz1 : dz0;
      // tangente de l'angle avec le milieu : elle range les coins sans calculer chaque angle
      const t = (z * cm - x * sm) / Math.max(x * cm + z * sm, 1e-3);
      if (t < lo) lo = t;
      if (t > hi) hi = t;
    }
    lo = Math.atan(lo);
    hi = Math.atan(hi);
    const k = Math.asin(Math.min(1, SLIP / near));
    const from = Math.floor((mid + lo - k) * TURN);
    const to = Math.ceil((mid + hi + k) * TURN);
    const l = line[ring];
    for (let b = from; b < to; b++) if (l[((b % N) + N) % N] < s) return false;
    return true;
  }
}

/** Morceau de ville : sa boîte, et de quoi le dessiner seul. */
interface Lump {
  mesh: THREE.Mesh;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  top: number;
  on: boolean;
  size: number;
  /** Vu un jour alors qu'on le croyait caché (voir `check`) : il est toujours dessiné. */
  always?: boolean;
}
/** Un quartier : ses morceaux, et le même dessiné d'un bloc, pour quand presque rien n'en est caché. */
interface Quarter {
  mesh: THREE.Mesh;
  lumps: Lump[];
  whole: Lump | null;
  size: number;
  seen: boolean;
}
/** Préparer un dessin de plus prend au processeur à peu près le temps que met la carte graphique à faire tant de triangles. */
const ORDER = 400;

/** Côté visé d'un morceau proche et d'un morceau lointain (m), et nombre de triangles au-dessous duquel le couper coûterait plus qu'il ne rapporte. */
const LUMP = [62, 105] as const;
const GRAIN = 420;

/**
 * Coupe un quartier en morceaux d'une soixantaine de mètres, qui se cachent chacun pour soi. Les sommets ne sont pas recopiés : seule la liste des triangles
 * est rangée autrement. Les morceaux sont accrochés au quartier : c'est toujours lui qui dit s'il est dessiné, et dans quelle finesse.
 */
function carve(mesh: THREE.Mesh, side: number): Quarter {
  const g = mesh.geometry;
  const at = g.getAttribute('position');
  const ix = g.index?.array;
  const n = (ix ? ix.length : at.count) / 3;
  const m = mesh.matrixWorld;
  const moved = !m.equals(new THREE.Matrix4());
  const V = new THREE.Vector3();
  const pos = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) {
    V.set(at.getX(i), at.getY(i), at.getZ(i));
    if (moved) V.applyMatrix4(m);
    V.toArray(pos, 3 * i);
  }
  const all = new THREE.Box3().setFromArray(pos);
  const [w, d] = [all.max.x - all.min.x, all.max.z - all.min.z];
  const box = (b: THREE.Box3, q: THREE.Mesh, size: number): Lump => ({ mesh: q, x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z, top: b.max.y, on: true, size });
  const most = Math.max(1, Math.floor(Math.sqrt(n / GRAIN)));
  const [nx, nz] = [Math.min(most, Math.max(1, Math.round(w / side))), Math.min(most, Math.max(1, Math.round(d / side)))];
  if (nx * nz < 2 || Array.isArray(mesh.material) || g.groups.length || g.drawRange.count !== Infinity) return { mesh, lumps: [box(all, mesh, n)], whole: null, size: n, seen: false };
  // case de chaque triangle, puis rangement par case
  const cell = new Uint16Array(n);
  const count = new Uint32Array(nx * nz + 1);
  const v = (k: number): number => 3 * (ix ? ix[k] : k);
  for (let t = 0; t < n; t++) {
    const [a, b, c] = [v(3 * t), v(3 * t + 1), v(3 * t + 2)];
    const i = Math.min(nx - 1, Math.max(0, Math.floor((((pos[a] + pos[b] + pos[c]) / 3 - all.min.x) / w) * nx)));
    const j = Math.min(nz - 1, Math.max(0, Math.floor((((pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3 - all.min.z) / d) * nz)));
    count[(cell[t] = j * nx + i) + 1]++;
  }
  for (let i = 1; i <= nx * nz; i++) count[i] += count[i - 1];
  const fill = count.slice();
  const sorted = at.count > 65535 ? new Uint32Array(3 * n) : new Uint16Array(3 * n);
  const boxes = Array.from({ length: nx * nz }, () => new THREE.Box3());
  for (let t = 0; t < n; t++) {
    const o = 3 * fill[cell[t]]++;
    for (let k = 0; k < 3; k++) {
      const q = (sorted[o + k] = ix ? ix[3 * t + k] : 3 * t + k) * 3;
      boxes[cell[t]].expandByPoint(V.set(pos[q], pos[q + 1], pos[q + 2]));
    }
  }
  const index = new THREE.BufferAttribute(sorted, 1);
  const back = moved ? m.clone().invert() : null;
  const out: Lump[] = [];
  /** Une suite de triangles de la liste rangée, avec les sommets du quartier. */
  const part = (b: THREE.Box3, start: number, size: number): Lump => {
    const q = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(g.attributes)) q.setAttribute(k, a);
    q.setIndex(index);
    q.setDrawRange(3 * start, 3 * size);
    q.boundingBox = back ? b.clone().applyMatrix4(back) : b.clone();
    q.boundingSphere = q.boundingBox.getBoundingSphere(new THREE.Sphere());
    const o = new THREE.Mesh(q, mesh.material);
    o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false;
    o.matrixWorld.copy(m);
    o.castShadow = mesh.castShadow;
    o.receiveShadow = mesh.receiveShadow;
    o.renderOrder = mesh.renderOrder;
    o.layers.mask = mesh.layers.mask;
    mesh.add(o);
    return box(b, o, size);
  };
  boxes.forEach((b, i) => {
    if (count[i + 1] > count[i]) out.push(part(b, count[i], count[i + 1] - count[i]));
  });
  const whole = part(all, 0, n);
  for (const l of out) show(l, false);
  // le quartier lui-même ne dessine plus rien : ses morceaux le font
  mesh.layers.mask = 0;
  mesh.userData.hollow = true;
  return { mesh, lumps: out, whole, size: n, seen: false };
}

/** Cache les morceaux de ville que l'on ne peut pas voir. */
export class Skyline {
  readonly roofs: Roofline;
  private readonly quarters: Quarter[];
  private readonly hidden: boolean[] = [];
  private on = true;
  private fresh = true;

  /**
   * @param meshes morceaux immobiles de la ville. @param fine ceux qui portent ces formes sont les versions détaillées, vues de près.
   * @param facades formes complètes des bâtiments. @param floor hauteur du sol.
   */
  constructor(meshes: readonly THREE.Mesh[], fine: ReadonlySet<THREE.BufferGeometry>, facades: Iterable<THREE.BufferGeometry>, floor: (x: number, z: number) => number) {
    this.roofs = new Roofline(surveyWalls(facades, floor));
    this.quarters = meshes.map((mesh) => carve(mesh, LUMP[fine.has(mesh.geometry) ? 0 : 1]));
  }

  get enabled(): boolean {
    return this.on;
  }
  set enabled(on: boolean) {
    if (on === this.on) return;
    this.on = this.fresh = on;
    if (!on) for (const q of this.quarters) this.reveal(q);
  }

  /** À appeler quand l'œil est à sa place pour l'image. */
  update(eye: THREE.Vector3): void {
    if (!this.on) return;
    const moved = this.roofs.update(eye) || this.fresh;
    this.fresh = false;
    for (const q of this.quarters) {
      const seen = q.mesh.visible;
      // un quartier qui vient de changer de finesse est revu tout de suite
      if (seen && (moved || !q.seen)) this.sort(q);
      q.seen = seen;
    }
  }
  private sort(q: Quarter): void {
    const { hidden, roofs } = this;
    let size = 0;
    let n = 0;
    q.lumps.forEach((l, i) => {
      if ((hidden[i] = !l.always && roofs.hides(l.x0, l.x1, l.z0, l.z1, l.top))) return;
      size += l.size;
      n++;
    });
    // trop peu de caché pour que le découpage en vaille la peine : le quartier est dessiné d'un bloc
    const block = q.whole !== null && n > 0 && q.size - size < ORDER * (n - 1);
    if (q.whole) show(q.whole, block);
    q.lumps.forEach((l, i) => show(l, !block && !hidden[i]));
  }
  private reveal(q: Quarter): void {
    if (q.whole) show(q.whole, true);
    for (const l of q.lumps) show(l, !q.whole);
  }

  /** Résultat de la vérification faite au chargement : points de vue essayés, morceaux crus cachés à tort. */
  checked: { eyes: number; wrong: number } | null = null;
  /**
   * Vérification, derrière l'écran de chargement : depuis une vingtaine de rues, chaque morceau est peint de sa propre couleur, et l'on regarde si un de ceux
   * que l'on croit cachés se voit quand même. Celui-là sera toujours dessiné ; s'il y en a trop, rien n'est plus caché du tout.
   * @param still les quartiers. @param settle met les quartiers dans leur finesse pour cet endroit.
   */
  *check(r: THREE.WebGLRenderer, still: THREE.Object3D, settle: (x: number, z: number) => void, eyes = 24): Generator<number, void> {
    const { walls } = this.roofs;
    if (!this.on || walls.length < 8) return;
    const side = 128;
    const t = new THREE.WebGLRenderTarget(side, side, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    const px = new Uint8Array(side * side * 4);
    const paint = new THREE.ShaderMaterial({ uniforms: { uId: { value: new THREE.Vector3() } }, vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'uniform vec3 uId; void main() { gl_FragColor = vec4(uId / 255.0, 1.0); }' });
    const scene = new THREE.Scene();
    scene.overrideMaterial = paint;
    scene.matrixWorldAutoUpdate = false;
    scene.children.push(still);
    const cam = new THREE.PerspectiveCamera(90, 1, 0.3, 6000);
    const was = { target: r.getRenderTarget(), clear: r.autoClear, alpha: r.getClearAlpha(), colour: r.getClearColor(new THREE.Color()), shadow: r.shadowMap.autoUpdate };
    const lumps = this.quarters.flatMap((q) => [...q.lumps, ...(q.whole ? [q.whole] : [])]);
    lumps.forEach((l, i) => {
      l.mesh.onBeforeRender = () => {
        (paint.uniforms.uId.value as THREE.Vector3).set((i + 1) & 255, ((i + 1) >> 8) & 255, (i + 1) >> 16);
        paint.uniformsNeedUpdate = true;
      };
    });
    const eye = new THREE.Vector3();
    let [done, wrong] = [0, 0];
    try {
      r.shadowMap.autoUpdate = false;
      r.autoClear = true;
      r.setClearColor(0x000000, 1);
      for (; done < eyes; done++) {
        const w = walls[Math.floor(((done + 0.5) / eyes) * walls.length)];
        const out = 7 + 5 * (done % 3);
        eye.set((w.ax + w.bx) / 2 + w.nx * out, w.y0 + (done % 2 ? 1.4 : 3), (w.az + w.bz) / 2 + w.nz * out);
        settle(eye.x, eye.z);
        this.fresh = true;
        this.update(eye);
        const hidden = new Set<Lump>();
        for (const q of this.quarters) if (q.mesh.visible && !q.whole?.on) for (const l of q.lumps) if (!l.on) hidden.add(l);
        for (const l of hidden) show(l, true);
        for (let k = 0; k < 4; k++) {
          cam.position.copy(eye);
          cam.rotation.set(0, (k * Math.PI) / 2, 0);
          cam.updateMatrixWorld();
          r.setRenderTarget(t);
          r.render(scene, cam);
          r.readRenderTargetPixels(t, 0, 0, side, side, px);
          for (let i = 0; i < px.length; i += 4) {
            const l = lumps[px[i] + 256 * px[i + 1] + 65536 * px[i + 2] - 1];
            if (!l || !hidden.has(l) || l.always) continue;
            l.always = true;
            wrong++;
          }
        }
        for (const l of hidden) show(l, false);
        yield (done + 1) / eyes;
      }
    } finally {
      for (const l of lumps) l.mesh.onBeforeRender = THREE.Object3D.prototype.onBeforeRender;
      scene.children.length = 0;
      r.setRenderTarget(was.target);
      r.setClearColor(was.colour, was.alpha);
      r.autoClear = was.clear;
      r.shadowMap.autoUpdate = was.shadow;
      paint.dispose();
      t.dispose();
      this.fresh = true;
    }
    this.checked = { eyes: done, wrong };
    if (wrong > 5) this.enabled = false;
  }

  /** Morceaux dessinables, et morceaux cachés en ce moment, pour le relevé. */
  get count(): { lumps: number; hidden: number; walls: number } {
    let [lumps, hidden] = [0, 0];
    for (const q of this.quarters)
      if (q.mesh.visible) {
        lumps += q.lumps.length;
        if (!q.whole?.on) hidden += q.lumps.filter((l) => !l.on).length;
      }
    return { lumps, hidden, walls: this.roofs.walls.length };
  }
}
/** Par les calques, et non par `visible` : la finesse des quartiers se sert déjà de celui-ci. */
function show(l: Lump, on: boolean): void {
  if (on === l.on) return;
  l.on = on;
  if (!on) l.mesh.userData.mask = l.mesh.layers.mask;
  l.mesh.layers.mask = on ? (l.mesh.userData.mask as number) : 0;
}
