import { clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { FONT } from '../ui/cluster';
import type { Color } from './driver';
import type { Pilot } from './pilot';
import { SECTORS, type Radar, type Thing } from './radar';

type C2 = CanvasRenderingContext2D;
/** Point dans le repère de la voiture, au sol : en avant, à droite, en hauteur (m). */
type Local = readonly [f: number, r: number, u: number];
const LIGHTS: Record<Color, string> = { vert: '#35d07f', orange: '#ffb020', rouge: '#ff4a3d' };
const [RED, AMBER, GREEN] = ['#ff4a3d', '#ffb020', '#35d07f'];
/** Couleur d'une distance à la tôle. */
const alarm = (d: number): string => (d < 0.6 ? RED : d < 1.6 ? AMBER : GREEN);
const metres = (d: number): string => (d < 0.3 ? 'STOP' : `${d.toFixed(1).replace('.', ',')} m`);

/** Repère de la voiture posée au sol. */
function frame(v: Vehicle): { to: (x: number, y: number, z: number) => [number, number, number]; out: (f: number, r: number, u: number) => [number, number, number]; ground: number } {
  const { pos, fwd } = v.ch;
  const flat = Math.hypot(fwd.x, fwd.z) || 1;
  const [fx, fz, pitch] = [fwd.x / flat, fwd.z / flat, fwd.y / flat];
  const ground = pos.y - v.spec.cgHeight;
  return {
    ground,
    to: (x, y, z) => {
      const [dx, dz] = [x - pos.x, z - pos.z];
      const f = dx * fx + dz * fz;
      return [f, fx * dz - fz * dx, y - ground - f * pitch];
    },
    out: (f, r, u) => [pos.x + fx * f - fz * r, ground + f * pitch + u, pos.z + fz * f + fx * r],
  };
}
/** Les huit coins d'une boîte, dans le repère de la voiture : quatre en bas, quatre en haut. */
function corners(t: Thing, to: ReturnType<typeof frame>['to']): Local[] {
  const out: Local[] = [];
  for (const y of [Math.max(t.y, t.y + t.h - 5), t.y + t.h])
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) out.push(to(t.x + t.hx * t.l * a - t.hz * t.w * b, y, t.z + t.hz * t.l * a + t.hx * t.w * b));
  return out;
}
/** Objets proches, du plus loin au plus près, sans compter deux fois celui que deux mesures ont vu. Le petit mobilier ne compte que de près. */
function near(radar: Radar, v: Vehicle, reach: number): Thing[] {
  const { pos } = v.ch;
  const ground = pos.y - v.spec.cgHeight;
  const list: Thing[] = [];
  const all: [far: number, t: Thing][] = [];
  for (const t of radar.things) {
    const far = Math.hypot(t.x - pos.x, t.z - pos.z);
    // une bordure de trottoir n'est pas un objet
    if (far < (t.kind === 'objet' ? Math.min(reach, 34) : reach) && t.y + t.h > ground + 0.25 - 0.1 * far) all.push([far, t]);
  }
  all.sort((a, b) => a[0] - b[0]);
  for (const [, t] of all) {
    if (list.length > 90) break;
    if (!list.some((o) => (o.x - t.x) ** 2 + (o.z - t.z) ** 2 < 1.6)) list.push(t);
  }
  return list.reverse();
}

/**
 * Radar 3D sur l'écran de la voiture : ce qui l'entoure, vu de derrière et d'un peu haut. Les points durs que les rayons touchent, les véhicules et les
 * passants en volume, et, quand le pilote conduit, les voies, le trajet, les feux et la ligne où il va s'arrêter.
 */
export function drawScene(c: C2, w: number, h: number, v: Vehicle, radar: Radar, pilot: Pilot): void {
  const d = pilot.active ? pilot.driver : null;
  const fast = clamp((v.speed - 9) / 12, 0, 1);
  const [back, high, ahead] = [8.6 + 3 * fast, 6.2 + 3 * fast, 7 + 15 * fast];
  const long = Math.hypot(ahead + back, high);
  const [df, du] = [(ahead + back) / long, -high / long];
  const zoom = 0.72 * Math.max(w, 1.25 * h);
  /** À l'écran : abscisse, ordonnée, profondeur. */
  const see = ([f, r, u]: Local): [number, number, number] => {
    const [qf, qu] = [f + back, u - high];
    const deep = qf * df + qu * du;
    const k = zoom / Math.max(deep, 0.4);
    return [w / 2 + r * k, 0.47 * h - (qu * df - qf * du) * k, deep];
  };
  const { to, ground } = frame(v);
  const reach = 62 + 50 * fast;
  c.save();
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#070b10');
  sky.addColorStop(0.4, '#0f171f');
  sky.addColorStop(1, '#121b24');
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  c.lineCap = c.lineJoin = 'round';

  const quad = (p: readonly Local[]): void => {
    const q = p.map(see);
    if (q.some((a) => a[2] < 0.5)) return;
    // tous les morceaux tournent dans le même sens : sinon, là où deux se recouvrent, ils se trouent l'un l'autre
    if (q.reduce((sum, a, i) => sum + a[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * a[1], 0) < 0) q.reverse();
    q.forEach((a, i) => (i ? c.lineTo(a[0], a[1]) : c.moveTo(a[0], a[1])));
    c.closePath();
  };
  /** Ruban posé au sol le long d'un tracé. */
  const ribbon = (p: readonly (readonly [number, number, number])[], half: number, lift: number): void => {
    for (let i = 0; i + 1 < p.length; i++) {
      const [a, b] = [to(...p[i]), to(...p[i + 1])];
      if ((a[0] < -back && b[0] < -back) || Math.min(Math.abs(a[0]), Math.abs(b[0])) > reach || Math.min(Math.abs(a[1]), Math.abs(b[1])) > reach) continue;
      const n = Math.max(1, Math.min(12, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 7)));
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [sf, sr] = [(-(b[1] - a[1]) / l) * half, ((b[0] - a[0]) / l) * half];
      for (let k = 0; k < n; k++) {
        const at = (q: number): Local => [a[0] + ((b[0] - a[0]) * q) / n, a[1] + ((b[1] - a[1]) * q) / n, a[2] + ((b[2] - a[2]) * q) / n + lift];
        const [p0, p1] = [at(k), at(k + 1)];
        quad([[p0[0] - sf, p0[1] - sr, p0[2]], [p1[0] - sf, p1[1] - sr, p1[2]], [p1[0] + sf, p1[1] + sr, p1[2]], [p0[0] + sf, p0[1] + sr, p0[2]]]);
      }
    }
  };

  const { net, lamps } = pilot;
  const { pos } = v.ch;
  const seen = net?.around(pos.x, ground, pos.z, reach, 7) ?? [];
  if (seen.length) {
    c.fillStyle = '#26323e';
    c.beginPath();
    for (const { lane } of seen) {
      ribbon(lane.p, 1.95, 0);
      for (const l of lane.exits) ribbon(l.curve, 1.95, 0);
    }
    c.fill();
  }
  // cercles de distance : cinq, dix et vingt mètres
  c.strokeStyle = 'rgba(125,160,190,.26)';
  c.lineWidth = 1.2;
  for (const r of [5, 10, 20]) {
    c.beginPath();
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * 2 * Math.PI;
      const q = see([r * Math.cos(a), r * Math.sin(a), 0]);
      if (q[2] < 0.6) c.moveTo(q[0], q[1]);
      else if (i) c.lineTo(q[0], q[1]);
      else c.moveTo(q[0], q[1]);
    }
    c.stroke();
  }

  if (d) {
    const g = d.way;
    const pts: [number, number, number][] = [];
    for (let i = Math.max(0, Math.floor(d.s)); i < Math.min(g.n, d.s + reach); i += 2) {
      const j = Math.min(i, g.n - 2);
      const e = d.detour.at(i);
      pts.push([g.x[i] - (g.z[j + 1] - g.z[j]) * e, g.y[i], g.z[i] + (g.x[j + 1] - g.x[j]) * e]);
    }
    c.fillStyle = 'rgba(59,157,255,.82)';
    c.beginPath();
    ribbon(pts, 0.8, 0.03);
    c.fill();
    if (d.halt !== null) {
      const i = clamp(Math.floor(d.halt), 0, g.n - 2);
      const [ux, uz] = [g.x[i + 1] - g.x[i], g.z[i + 1] - g.z[i]];
      c.fillStyle = RED;
      c.beginPath();
      ribbon([[g.x[i] - uz * 1.8, g.y[i], g.z[i] + ux * 1.8], [g.x[i] + uz * 1.8, g.y[i], g.z[i] - ux * 1.8]], 0.28, 0.05);
      c.fill();
    }
    const done = new Set<number>();
    for (const { lane } of seen) {
      if (lane.light < 0 || done.has(lane.light)) continue;
      done.add(lane.light);
      const s = net!.signals[lane.light];
      const color = lamps?.color(lane.light, pilot.clock) ?? null;
      const foot = lane.p[lane.p.length - 1][1];
      const [a, b] = [see(to(s.x, foot, s.z)), see(to(s.x, foot + 3.4, s.z))];
      if (a[2] < 1 || b[2] < 1) continue;
      c.strokeStyle = '#4a5866';
      c.lineWidth = clamp((0.14 * zoom) / a[2], 1, 6);
      c.beginPath();
      c.moveTo(a[0], a[1]);
      c.lineTo(b[0], b[1]);
      c.stroke();
      disc(c, b[0], b[1], clamp((0.42 * zoom) / b[2], 2.5, 16), color ? LIGHTS[color] : '#66727f');
    }
  }

  // points durs : un trait du sol jusqu'au point touché, d'autant plus vif qu'il est près
  const dots: Record<string, Path2D> = { [RED]: new Path2D(), [AMBER]: new Path2D(), '#4fd0d9': new Path2D() };
  const stale = radar.clock - 2.6;
  for (let i = 0; i < radar.n; i++) {
    if (radar.seen[i] < stale) continue;
    const p = to(radar.x[i], radar.y[i], radar.z[i]);
    if (p[2] < -0.5 || p[2] > 2.6) continue;
    const a = see(p);
    if (a[2] < 1) continue;
    const b = see([p[0], p[1], Math.min(0, p[2])]);
    const far = Math.hypot(Math.max(Math.abs(p[0]) - 2.15, 0), Math.max(Math.abs(p[1]) - 0.95, 0));
    const s = clamp((0.09 * zoom) / a[2], 1, 4);
    dots[far < 1.2 ? RED : far < 3 ? AMBER : '#4fd0d9'].rect(a[0] - s / 2, a[1], s, Math.max(s, b[1] - a[1]));
  }
  for (const [color, path] of Object.entries(dots)) {
    c.fillStyle = color;
    c.globalAlpha = color === '#4fd0d9' ? 0.5 : 0.85;
    c.fill(path);
  }
  c.globalAlpha = 1;

  // du plus loin au plus près, et la voiture à sa place parmi eux
  let own = false;
  const body = (): void => {
    own = true;
    car(c, see);
  };
  for (const t of near(radar, v, reach)) {
    const q = corners(t, to);
    if (!own && see([to(t.x, t.y, t.z)[0], 0, 0])[2] < see([0, 0, 0])[2]) body();
    // celui pour qui le pilote ralentit ou s'arrête, en rouge ; et, pour chacun de ceux qui roulent, où il sera dans une seconde et demie
    const danger = t === d?.outlook.fear || (t === d?.outlook.lead?.t && d.outlook.lead.at - d.s < 9 + 0.9 * v.speed);
    if (Math.hypot(t.vx, t.vz) > 1) {
      const [a, b] = [see(to(t.x + t.hx * t.l, t.y + 0.05, t.z + t.hz * t.l)), see(to(t.x + t.hx * t.l + 1.5 * t.vx, t.y + 0.05, t.z + t.hz * t.l + 1.5 * t.vz))];
      if (a[2] > 1 && b[2] > 1) {
        c.strokeStyle = danger ? RED : 'rgba(219,228,236,.5)';
        c.lineWidth = clamp((0.16 * zoom) / a[2], 1, 6);
        c.beginPath();
        c.moveTo(a[0], a[1]);
        c.lineTo(b[0], b[1]);
        c.stroke();
      }
    }
    solid(c, q.map(see), danger ? RED : t.kind === 'passant' ? '#8fb7ff' : t.kind === 'objet' ? '#d7a04a' : Math.hypot(t.vx, t.vz) > 0.6 ? '#dbe4ec' : '#93a1af');
  }
  if (!own) body();
  c.restore();
  banner(c, w, h, v, pilot, radar);
}

/** Boîte vue en perspective : les faces tournées vers nous, la plus claire au-dessus. */
function solid(c: C2, q: readonly (readonly [number, number, number])[], color: string): void {
  if (q.some((p) => p[2] < 0.8)) return;
  const face = (ids: readonly number[], shade: number): void => {
    let area = 0;
    ids.forEach((i, k) => {
      const [a, b] = [q[i], q[ids[(k + 1) % ids.length]]];
      area += a[0] * b[1] - b[0] * a[1];
    });
    if (area <= 0) return;
    c.beginPath();
    ids.forEach((i, k) => (k ? c.lineTo(q[i][0], q[i][1]) : c.moveTo(q[i][0], q[i][1])));
    c.closePath();
    c.fillStyle = color;
    c.fill();
    c.fillStyle = `rgba(8,12,17,${shade})`;
    c.fill();
  };
  face([0, 1, 5, 4], 0.42);
  face([1, 2, 6, 5], 0.3);
  face([2, 3, 7, 6], 0.42);
  face([3, 0, 4, 7], 0.3);
  face([4, 5, 6, 7], 0.04);
}
/** Ma voiture : une caisse, un pavillon. */
function car(c: C2, see: (p: Local) => [number, number, number]): void {
  const box = (f0: number, f1: number, half: number, u0: number, u1: number, lean: number, color: string): void => {
    const q: Local[] = [[f0, -half, u0], [f1, -half, u0], [f1, half, u0], [f0, half, u0], [f0 + lean, -half + 0.08, u1], [f1 - 1.4 * lean, -half + 0.08, u1], [f1 - 1.4 * lean, half - 0.08, u1], [f0 + lean, half - 0.08, u1]];
    solid(c, q.map(see), color);
  };
  box(-2.2, 2.15, 0.93, 0.16, 0.78, 0.06, '#ffb020');
  box(-1.75, 1.05, 0.82, 0.78, 1.32, 0.55, '#3a2f1c');
  box(-1.18, 0.26, 0.74, 1.3, 1.34, 0.02, '#ffb020');
}

/** Ce que fait le pilote, et la vitesse permise. */
function banner(c: C2, w: number, h: number, v: Vehicle, pilot: Pilot, radar: Radar): void {
  const size = Math.round(0.07 * h);
  const line = pilot.active ? pilot.line : 'Radar 3D';
  c.save();
  c.fillStyle = 'rgba(9,13,18,.72)';
  c.fillRect(0, 0, w, 1.75 * size);
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  c.fillStyle = '#eef2f7';
  let px = size;
  for (c.font = `650 ${px}px ${FONT}`; px > 9 && c.measureText(line).width > w - 3.4 * size; c.font = `650 ${px}px ${FONT}`) px--;
  c.fillText(line, 0.6 * size, 0.9 * size);
  const d = pilot.active ? pilot.driver : null;
  if (d) {
    const limit = Math.round(d.way.limit[clamp(Math.floor(d.s), 0, d.way.n - 1)] * 3.6);
    const [x, y, r] = [w - 1.35 * size, 1.45 * size, 1.05 * size];
    disc(c, x, y, r, '#e0352b');
    disc(c, x, y, 0.78 * r, '#ffffff');
    c.fillStyle = '#14181f';
    c.textAlign = 'center';
    c.font = `750 ${Math.round(0.86 * r)}px ${FONT}`;
    c.fillText(String(limit), x, y + 1);
  } else {
    const least = Math.min(...radar.near);
    if (least < 3 && Math.abs(v.speed) < 6) {
      c.textAlign = 'right';
      c.fillStyle = alarm(least);
      c.font = `750 ${size}px ${FONT}`;
      c.fillText(metres(least), w - 0.6 * size, 0.9 * size);
    }
  }
  c.restore();
}

/** Distances de manœuvre, vues de dessus : la voiture au milieu, et un arc de couleur dans chaque direction où il y a quelque chose. */
export function drawNear(c: C2, w: number, h: number, v: Vehicle, radar: Radar): void {
  const { to } = frame(v);
  const { front, rear, side } = v.plan.reach;
  // on recule : davantage de place derrière
  const zoom = Math.min(w / 6.6, h / 9.4);
  const [ox, oy] = [w / 2, 0.4 * h];
  const at = (f: number, r: number): [number, number] => [ox + r * zoom, oy - f * zoom];
  c.save();
  c.fillStyle = '#0d1319';
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#4fd0d9';
  c.globalAlpha = 0.55;
  const stale = radar.clock - 2.6;
  for (let i = 0; i < radar.n; i++) {
    if (radar.seen[i] < stale) continue;
    const [f, r, u] = to(radar.x[i], radar.y[i], radar.z[i]);
    if (Math.abs(f) > 9 || Math.abs(r) > 7 || u < 0.15 || u > 2) continue;
    const [x, y] = at(f, r);
    c.fillRect(x - 1, y - 1, 2.4, 2.4);
  }
  c.globalAlpha = 1;
  for (const t of near(radar, v, 11)) {
    const q = corners(t, to).slice(0, 4);
    c.fillStyle = t.kind === 'passant' ? '#8fb7ff' : '#7d8b99';
    c.beginPath();
    q.forEach(([f, r], i) => (i ? c.lineTo(...at(f, r)) : c.moveTo(...at(f, r))));
    c.closePath();
    c.fill();
  }
  // arcs : chaque secteur à sa distance, parallèle à la tôle
  const edge = (a: number, out: number): [number, number] => {
    const [s, q] = [Math.sin(a), Math.cos(a)];
    const [hl, hw] = [(front + rear) / 2, side];
    const k = Math.min(hl / Math.max(Math.abs(q), 1e-3), hw / Math.max(Math.abs(s), 1e-3));
    return at((front - rear) / 2 + q * k + q * out, s * k + s * out);
  };
  c.lineCap = 'round';
  radar.near.forEach((d, i) => {
    if (d > 3) return;
    const a = (i / SECTORS) * 2 * Math.PI;
    const half = Math.PI / SECTORS - 0.02;
    c.strokeStyle = alarm(d);
    c.lineWidth = clamp(0.3 * zoom * (1.5 - 0.35 * d), 3, 12);
    c.beginPath();
    for (let k = -3; k <= 3; k++) {
      const [x, y] = edge(a + (half * k) / 3, Math.max(d, 0.18));
      if (k > -3) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.stroke();
  });
  const [x0, y0] = at(front, -side);
  const [x1, y1] = at(-rear, side);
  c.fillStyle = '#ffb020';
  c.beginPath();
  c.roundRect(x0, y0, x1 - x0, y1 - y0, 0.42 * zoom);
  c.fill();
  c.fillStyle = 'rgba(12,16,22,.72)';
  c.beginPath();
  c.roundRect(x0 + 0.2 * zoom, y0 + 1.35 * zoom, x1 - x0 - 0.4 * zoom, 0.75 * zoom, 0.18 * zoom);
  c.roundRect(x0 + 0.24 * zoom, y1 - 0.95 * zoom, x1 - x0 - 0.48 * zoom, 0.5 * zoom, 0.14 * zoom);
  c.fill();
  // derrière, la distance en clair
  const least = behind(radar);
  const size = clamp(0.085 * h, 15, 38);
  label(c, least < 6 ? metres(least) : 'Libre', ox, h - 1.05 * size, size, least < 6 ? alarm(least) : '#93a0b0');
  c.restore();
}

/** Plus courte distance derrière la voiture (m), d'un coin du bouclier à l'autre. */
export function behind(radar: Radar): number {
  let least = Infinity;
  const mid = SECTORS / 2;
  for (let i = mid - 4; i <= mid + 4; i++) least = Math.min(least, radar.near[i]);
  return least;
}

/** Ce qu'il faut d'une caméra pour dessiner par-dessus son image. */
export interface Lens {
  readonly canvas: HTMLCanvasElement;
  readonly ready: boolean;
  at(x: number, y: number, z: number): [number, number] | null;
}
/** Caméra de recul : l'image, le chemin que prendra la voiture avec le volant où il est, et les objets que voit le radar 3D, chacun avec sa distance. */
export function drawRear(c: C2, w: number, h: number, v: Vehicle, radar: Radar, lens: Lens): void {
  const { to, out } = frame(v);
  const { rear, side } = v.plan.reach;
  c.save();
  c.fillStyle = '#05080b';
  c.fillRect(0, 0, w, h);
  // l'image remplit le cadre ; ce qui dépasse est coupé, plutôt en haut
  const { canvas } = lens;
  const k = Math.max(w / canvas.width, h / canvas.height);
  const [iw, ih] = [canvas.width * k, canvas.height * k];
  const [ix, iy] = [(w - iw) / 2, 0.75 * (h - ih)];
  if (!lens.ready) {
    c.fillStyle = '#93a0b0';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `600 ${Math.round(0.07 * h)}px ${FONT}`;
    c.fillText('Caméra de recul', w / 2, h / 2);
    c.restore();
    return;
  }
  c.imageSmoothingQuality = 'high';
  c.drawImage(canvas, ix, iy, iw, ih);
  const at = (p: readonly [number, number, number]): [number, number] | null => {
    const q = lens.at(...p);
    return q && [ix + q[0] * iw, iy + q[1] * ih];
  };
  const line = (pts: readonly ([number, number] | null)[], color: string, wide: number, alpha = 1): void => {
    c.globalAlpha = alpha;
    for (const [s, q] of [['rgba(0,0,0,.55)', wide + 2], [color, wide]] as const) {
      c.strokeStyle = s;
      c.lineWidth = q;
      c.beginPath();
      let pen = false;
      for (const p of pts) {
        if (!p) pen = false;
        else if (pen) c.lineTo(...p);
        else c.moveTo(...p), (pen = true);
      }
      c.stroke();
    }
    c.globalAlpha = 1;
  };
  c.lineCap = c.lineJoin = 'round';

  // où passeront les deux flancs si l'on garde le volant où il est
  const phi = -((v.steering.left?.phi ?? 0) + (v.steering.right?.phi ?? 0)) / 2;
  const base = v.spec.wheelbase || 2.6;
  const bend = Math.tan(clamp(Number.isFinite(phi) ? phi : 0, -0.7, 0.7)) / base;
  const axle = -0.52 * base;
  const over = Math.max(rear + axle, 0.4);
  const flank = (d: number, s: number): [number, number] | null => {
    const q = -bend * d;
    const [f, r] = Math.abs(bend) < 1e-3 ? [-d, 0] : [Math.sin(q) / bend, (1 - Math.cos(q)) / bend];
    return at(out(axle + f - over * Math.cos(q) - s * side * Math.sin(q), r - over * Math.sin(q) + s * side * Math.cos(q), 0.02));
  };
  const wide = clamp(0.011 * h, 2, 5);
  for (const [a, b, color] of [[1.8, 4.6, GREEN], [0.7, 1.8, AMBER], [0.15, 0.7, RED]] as const) {
    for (const s of [-1, 1]) line(Array.from({ length: 9 }, (_, i) => flank(a + ((b - a) * i) / 8, s)), color, wide);
    line(Array.from({ length: 7 }, (_, i) => flank(b, -1 + i / 3)), color, 0.8 * wide, 0.9);
  }

  // points durs, colorés selon leur distance
  const stale = radar.clock - 1.2;
  for (let i = 0; i < radar.n; i += 1) {
    if (radar.seen[i] < stale) continue;
    const g = radar.gap(v, radar.x[i], radar.y[i], radar.z[i]);
    if (!g || g.f > -rear || g.far > 5) continue;
    const p = at([radar.x[i], radar.y[i], radar.z[i]]);
    if (!p) continue;
    c.fillStyle = alarm(g.far);
    c.fillRect(p[0] - 1.5, p[1] - 1.5, 3, 3);
  }
  // objets en volume, avec leur distance
  for (const t of near(radar, v, 14)) {
    const q = corners(t, to);
    if (q.every((p) => p[0] > -rear - 0.1)) continue;
    let far = Infinity;
    for (const p of q.slice(0, 4)) far = Math.min(far, Math.hypot(Math.max(-p[0] - rear, 0), Math.max(Math.abs(p[1]) - side, 0)));
    if (t.kind === 'objet' && far > 6) continue;
    const s = q.map(([f, r, u]) => at(out(f, r, u)));
    const color = alarm(far);
    for (const ring of [[0, 1, 2, 3, 0], [4, 5, 6, 7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) line(ring.map((i) => s[i]), color, 1.6);
    const top = s.slice(4).filter((p): p is [number, number] => !!p).sort((a, b) => a[1] - b[1])[0];
    if (top) label(c, metres(far), clamp(top[0], 30, w - 30), clamp(top[1] - 10, 14, h - 14), clamp(0.055 * h, 11, 20), color);
  }
  const least = behind(radar);
  if (least < 4) label(c, metres(least), w / 2, h - 0.08 * h, clamp(0.085 * h, 15, 32), alarm(least));
  c.restore();
}
function label(c: C2, text: string, x: number, y: number, size: number, color: string): void {
  c.font = `750 ${Math.round(size)}px ${FONT}`;
  const w = c.measureText(text).width + 0.9 * size;
  c.fillStyle = 'rgba(8,12,17,.82)';
  c.beginPath();
  c.roundRect(x - w / 2, y - 0.75 * size, w, 1.5 * size, 0.4 * size);
  c.fill();
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x, y + 1);
}
function disc(c: C2, x: number, y: number, r: number, color: string): void {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fill();
}
