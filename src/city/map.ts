import { CURB, EW, FREEWAY, HILLS_Z, HILL_ROAD, LOT, NS, PAD, RIVER, groundHeight, type CityPlan } from './layout';
import { lift } from './relief';
import { ROADS, JUNCTIONS, SOUTH, roadRect } from './roads';

/** Étendue dessinée (m) et finesse du plan (pixels par mètre). */
const X0 = -900;
const X1 = 1260;
const Z0 = -2060;
const Z1 = 400;
const K = 0.72;

/** Plan de la ville dessiné une fois : sert à la mini-carte, à l'écran de bord et au choix d'un lieu. */
export class CityMap {
  readonly base = document.createElement('canvas');

  constructor(readonly plan: CityPlan) {
    const c = this.base;
    c.width = Math.round((X1 - X0) * K);
    c.height = Math.round((Z1 - Z0) * K);
    const g = c.getContext('2d')!;
    g.setTransform(K, 0, 0, K, -X0 * K, -Z0 * K);
    const rect = (x0: number, x1: number, z0: number, z1: number, color: string): void => {
      g.fillStyle = color;
      g.fillRect(x0, z0, x1 - x0, z1 - z0);
    };
    rect(X0, X1, Z0, Z1, '#262c33');
    // collines ombrées par la pente
    const s = 11;
    for (let z = Z0; z < HILLS_Z; z += s)
      for (let x = -575; x < X1; x += s) {
        const h = groundHeight(x, z);
        const d = Math.max(-1, Math.min(1, (groundHeight(x + s, z) - h - (groundHeight(x, z + s) - h)) / s));
        const v = 44 + 26 * d + h * 0.13;
        rect(x, x + s + 0.6, z, z + s + 0.6, `rgb(${v * 0.98},${v * 1.02},${v * 0.8})`);
      }
    rect(X0, -575, Z0, -236, '#153a4c');
    rect(X0, -600, -236, Z1, '#153a4c');
    rect(-634, -575, Z0, -236, '#8d8160');
    rect(PAD.x0, PAD.x1, PAD.z0, PAD.z1, '#4d565f');
    for (const p of plan.patches) if (p.kind === 'herbe' && p.x1 - p.x0 > 30) rect(p.x0, p.x1, p.z0, p.z1, '#2b4032');
    rect(RIVER.x - RIVER.top, RIVER.x + RIVER.top, HILLS_Z, RIVER.z1, '#3a464e');
    rect(RIVER.x - 2.4, RIVER.x + 2.4, HILLS_Z, RIVER.z1 - RIVER.ramp, '#2a6a80');
    for (const v of plan.volumes) if (v.solid && v.h > 2.2 && v.w * v.d > 30) rect(v.x - v.w / 2, v.x + v.w / 2, v.z - v.d / 2, v.z + v.d / 2, v.h > 60 ? '#56616d' : '#3b444e');
    for (const r of ROADS) {
      const q = roadRect(r);
      rect(q.x0, q.x1, q.z0, q.z1, r.w > 16 || r.paint === 3 ? '#aab4bf' : '#7f8a96');
    }
    for (const j of JUNCTIONS) rect(j.x - j.hx, j.x + j.hx, j.z - j.hz, j.z + j.hz, '#98a2ad');
    rect(LOT.x0, LOT.x1, LOT.z0, LOT.z1, '#7f8a96');
    this.shade(g);
    g.lineCap = g.lineJoin = 'round';
    const line = (pts: readonly (readonly [number, number, number])[], w: number, color: string): void => {
      g.strokeStyle = color;
      g.lineWidth = w;
      g.beginPath();
      pts.forEach(([x, , z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
      g.stroke();
    };
    line(HILL_ROAD, 11, '#8a95a1');
    for (const r of plan.ribbons) {
      if (r.kind === 'jetee') line(r.pts, 2 * r.half, '#a38c6b');
      if (r.kind === 'bretelle') line(r.pts, 8, '#c08a34');
    }
    line([[FREEWAY.x0, 0, FREEWAY.z], [FREEWAY.x1 + 160, 0, FREEWAY.z]], 2 * FREEWAY.half, '#e0a23a');
    // noms des grandes rues et des quartiers
    g.fillStyle = '#eef2f7';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const label = (t: string, x: number, z: number, px: number, color = '#dfe6ef', turn = 0): void => {
      g.save();
      g.translate(x, z);
      g.rotate(turn);
      g.font = `600 ${px}px system-ui, sans-serif`;
      g.lineWidth = px * 0.28;
      g.strokeStyle = 'rgba(16,20,26,.85)';
      g.strokeText(t, 0, 0);
      g.fillStyle = color;
      g.fillText(t, 0, 0);
      g.restore();
    };
    label(EW[0].name, 420, EW[0].at, 34);
    label(NS[6].name, NS[6].at, -900, 30, '#dfe6ef', -Math.PI / 2);
    label(NS[0].name, NS[0].at, -480, 28, '#dfe6ef', -Math.PI / 2);
    label(EW[6].name, -100, EW[6].at, 30);
    label(SOUTH.name, 300, SOUTH.at, 30);
    label('Océan', -740, -560, 62, '#7fb4c9');
    label('Collines', -250, -1760, 66, '#b9bd98');
    label('Port', -455, 90, 56, '#c3cbd6');
    void CURB;
  }

  /** Relief de la ville, ombré comme sur une carte d'état-major : lumière du nord-ouest, pentes trois fois accentuées. */
  private shade(g: CanvasRenderingContext2D): void {
    const s = 9;
    const [x0, z0] = [-575, HILLS_Z];
    const [nx, nz] = [Math.floor((X1 - x0) / s), Math.floor((Z1 - z0) / s)];
    const c = document.createElement('canvas');
    c.width = nx;
    c.height = nz;
    const q = c.getContext('2d')!;
    const im = q.createImageData(nx, nz);
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const [x, z] = [x0 + (i + 0.5) * s, z0 + (j + 0.5) * s];
        const d = ((lift(x + s, z) - lift(x - s, z) + lift(x, z + s) - lift(x, z - s)) / (2 * s)) * 3;
        const k = 4 * (j * nx + i);
        im.data[k] = im.data[k + 1] = im.data[k + 2] = d > 0 ? 255 : 0;
        im.data[k + 3] = Math.min(105, Math.abs(d) * 190);
      }
    q.putImageData(im, 0, 0);
    g.imageSmoothingEnabled = true;
    g.drawImage(c, x0, z0, nx * s, nz * s);
  }

  /** Passage mètres → pixels du plan. */
  static at(x: number, z: number): [number, number] {
    return [(x - X0) * K, (z - Z0) * K];
  }
  static from(px: number, py: number): [number, number] {
    return [px / K + X0, py / K + Z0];
  }

  /** Carte tournée dans le sens de la marche, centrée un peu en avant de la voiture. `span` : largeur visible (m). */
  draw(g: CanvasRenderingContext2D, w: number, h: number, x: number, z: number, yaw: number, span: number): void {
    const k = w / span / K;
    const [cx, cy] = CityMap.at(x, z);
    g.save();
    g.beginPath();
    g.rect(0, 0, w, h);
    g.clip();
    g.fillStyle = '#262c33';
    g.fillRect(0, 0, w, h);
    g.translate(w / 2, h * 0.66);
    g.rotate(yaw - Math.PI / 2);
    g.scale(k, k);
    g.translate(-cx, -cy);
    g.drawImage(this.base, 0, 0);
    g.restore();
    // la voiture : pointe de flèche
    g.save();
    g.translate(w / 2, h * 0.66);
    const s = Math.max(9, w * 0.045);
    g.beginPath();
    g.moveTo(0, -s * 1.15);
    g.lineTo(s * 0.8, s);
    g.lineTo(0, s * 0.5);
    g.lineTo(-s * 0.8, s);
    g.closePath();
    g.fillStyle = '#ffb020';
    g.strokeStyle = '#14181f';
    g.lineWidth = Math.max(2, s * 0.18);
    g.stroke();
    g.fill();
    g.restore();
  }
}
