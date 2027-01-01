import type { Vehicle } from '../sim/vehicle';
import { FONT } from '../ui/cluster';
import type { Color } from './driver';
import type { Pilot } from './pilot';

const LIGHTS: Record<Color, string> = { vert: '#35d07f', orange: '#ffb020', rouge: '#ff4a3d' };

/**
 * Ce que voit le pilote, sur l'écran de la voiture : les rues relevées, le trajet, les feux avec leur couleur du moment, et les autres voitures. La voiture
 * est au milieu, l'avant vers le haut.
 */
export function drawGuide(c: CanvasRenderingContext2D, w: number, h: number, v: Vehicle, pilot: Pilot): void {
  const { net, driver: d, others, lamps } = pilot;
  if (!net || !d) return;
  const { pos, fwd } = v.ch;
  const flat = Math.hypot(fwd.x, fwd.z) || 1;
  const [fx, fz] = [fwd.x / flat, fwd.z / flat];
  const zoom = (h / 250) * (v.speed > 17 ? 1.7 : 2.9);
  const [ox, oy] = [w / 2, 0.68 * h];
  const at = (x: number, z: number): [number, number] => {
    const [dx, dz] = [x - pos.x, z - pos.z];
    return [ox + (fx * dz - fz * dx) * zoom, oy - (fx * dx + fz * dz) * zoom];
  };
  const far = (0.75 * Math.hypot(w, h)) / zoom;
  c.save();
  c.fillStyle = '#0d1319';
  c.fillRect(0, 0, w, h);
  c.lineCap = c.lineJoin = 'round';
  const ground = pos.y - v.spec.cgHeight;
  const seen = net.around(pos.x, ground, pos.z, far, 7);
  const path = (p: readonly (readonly [number, number, number])[]): void => p.forEach((q, i) => (i ? c.lineTo(...at(q[0], q[2])) : c.moveTo(...at(q[0], q[2]))));
  c.strokeStyle = '#2b3743';
  c.lineWidth = 4.1 * zoom;
  c.beginPath();
  for (const { lane } of seen) {
    path(lane.p);
    for (const l of lane.exits) path(l.curve);
  }
  c.stroke();
  // trajet : devant soi seulement
  const g = d.way;
  c.strokeStyle = '#3b9dff';
  c.lineWidth = 1.9 * zoom;
  c.beginPath();
  c.moveTo(ox, oy);
  for (let i = Math.ceil(d.s) + 1; i < Math.min(g.n, d.s + far * 1.3); i += 2) c.lineTo(...at(g.x[i], g.z[i]));
  c.stroke();
  if (d.halt !== null) {
    const i = clampIndex(d.halt, g.n);
    const [ux, uz] = [g.x[i + 1] - g.x[i], g.z[i + 1] - g.z[i]];
    c.strokeStyle = LIGHTS.rouge;
    c.lineWidth = Math.max(3, 0.7 * zoom);
    c.beginPath();
    c.moveTo(...at(g.x[i] - uz * 2, g.z[i] + ux * 2));
    c.lineTo(...at(g.x[i] + uz * 2, g.z[i] - ux * 2));
    c.stroke();
  }
  const end = at(g.x[g.n - 1], g.z[g.n - 1]);
  disc(c, end[0], end[1], 2.6 * zoom, '#3b9dff');
  disc(c, end[0], end[1], 1.1 * zoom, '#ffffff');
  const done = new Set<number>();
  for (const { lane } of seen) {
    if (lane.light < 0 || done.has(lane.light)) continue;
    done.add(lane.light);
    const color = lamps?.color(lane.light, pilot.clock) ?? null;
    const p = lane.p[lane.p.length - 1];
    disc(c, ...at(p[0], p[2]), 1.5 * zoom, color ? LIGHTS[color] : '#66727f');
  }
  for (const o of others?.list ?? []) {
    const u = Math.hypot(o.vx, o.vz);
    car(c, at(o.x, o.z), u > 0.6 ? Math.atan2(fx * o.vz - fz * o.vx, fx * o.vx + fz * o.vz) : 0, zoom, '#c6d0da');
  }
  car(c, [ox, oy], 0, zoom, '#ffb020');
  c.restore();

  // bandeau : la suite, et la vitesse permise
  const size = Math.round(0.082 * h);
  c.fillStyle = 'rgba(9,13,18,.82)';
  c.fillRect(0, 0, w, 1.75 * size);
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  c.fillStyle = '#eef2f7';
  let px = size;
  for (c.font = `650 ${px}px ${FONT}`; px > 9 && c.measureText(pilot.line).width > w - 3.1 * size; c.font = `650 ${px}px ${FONT}`) px--;
  c.fillText(pilot.line, 0.6 * size, 0.9 * size);
  const limit = Math.round(g.limit[clampIndex(d.s, g.n)] * 3.6);
  const [sx, sy, r] = [w - 1.35 * size, 0.88 * size + 0.55 * size, 1.05 * size];
  disc(c, sx, sy, r, '#e0352b');
  disc(c, sx, sy, 0.78 * r, '#ffffff');
  c.fillStyle = '#14181f';
  c.textAlign = 'center';
  c.font = `750 ${Math.round(0.86 * r)}px ${FONT}`;
  c.fillText(String(limit), sx, sy + 1);
}

const clampIndex = (s: number, n: number): number => Math.max(0, Math.min(n - 2, Math.floor(s)));
function disc(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fill();
}
function car(c: CanvasRenderingContext2D, [x, y]: readonly [number, number], turn: number, zoom: number, color: string): void {
  c.save();
  c.translate(x, y);
  c.rotate(turn);
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(-0.95 * zoom, -2.25 * zoom, 1.9 * zoom, 4.5 * zoom, 0.55 * zoom);
  c.fill();
  c.fillStyle = 'rgba(12,16,22,.7)';
  c.fillRect(-0.72 * zoom, -1.05 * zoom, 1.44 * zoom, 0.8 * zoom);
  c.restore();
}
