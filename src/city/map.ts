import { LAKE, LIGHT, ROUTES, VILLAGE, groundHeight, lakeAt } from './country';
import { EW, FREEWAY, GARAGE_FRAME, HILLS_Z, LOT, NS, PAD, RIVER, type CityPlan } from './layout';
import { LAND } from './relief';
import { ROADS, JUNCTIONS, SOUTH, roadRect } from './roads';
import { STATIONS } from './stationSites';
import { bend, bendYaw, through, type Frame } from './warp';

/** Étendue dessinée (m) et finesse du plan (pixels par mètre). */
const X0 = -950;
const X1 = 2960;
const Z0 = -3420;
const Z1 = 1560;
const K = 0.62;

type P2 = readonly [number, number];
const ROUTE_COLOR = { route: '#97a2ae', rapide: '#e0a23a', piste: '#d8604f', terre: '#b08a5c', vol: '#8fa4b8' } as const;

/** Pastille d'une station : goutte rouge pour l'essence, éclair vert pour les bornes. */
export function stationPin(g: CanvasRenderingContext2D, x: number, y: number, r: number, gas: boolean): void {
  g.save();
  g.translate(x, y);
  g.scale(r / 33, r / 33);
  g.fillStyle = '#14181f';
  g.beginPath();
  g.arc(0, 0, 33, 0, 7);
  g.fill();
  g.fillStyle = gas ? '#d9482f' : '#1f9d70';
  g.beginPath();
  g.arc(0, 0, 28, 0, 7);
  g.fill();
  g.fillStyle = '#fff';
  g.beginPath();
  if (gas) {
    g.moveTo(0, -19);
    g.bezierCurveTo(6, -8, 13, -2, 13, 6);
    g.arc(0, 6, 13, 0, Math.PI);
    g.bezierCurveTo(-13, -2, -6, -8, 0, -19);
  } else for (const [i, [px, py]] of ([[4, -20], [-12, 3], [-1, 3], [-4, 20], [12, -4], [1, -4]] as const).entries()) (i ? g.lineTo(px, py) : g.moveTo(px, py));
  g.closePath();
  g.fill();
  g.restore();
}

/** Plan du pays dessiné une fois : sert à la mini-carte, à l'écran de bord et au choix d'un lieu. Tout y suit les courbes de la ville. */
export class CityMap {
  readonly base = document.createElement('canvas');

  constructor(readonly plan: CityPlan) {
    const c = this.base;
    c.width = Math.round((X1 - X0) * K);
    c.height = Math.round((Z1 - Z0) * K);
    const g = c.getContext('2d')!;
    this.ground(g);
    g.setTransform(K, 0, 0, K, -X0 * K, -Z0 * K);
    /** Rectangle du plan, courbé avec la ville (ou d'équerre dans son repère). */
    const rect = (x0: number, x1: number, z0: number, z1: number, color: string, f?: Frame): void => {
      const at = (x: number, z: number): [number, number] => (f ? through(f, x, z) : bend(x, z));
      const n = f ? 1 : Math.max(1, Math.ceil((x1 - x0) / 45));
      const m = f ? 1 : Math.max(1, Math.ceil((z1 - z0) / 45));
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(...at(x0, z0));
      for (let i = 1; i <= n; i++) g.lineTo(...at(x0 + ((x1 - x0) * i) / n, z0));
      for (let i = 1; i <= m; i++) g.lineTo(...at(x1, z0 + ((z1 - z0) * i) / m));
      for (let i = n - 1; i >= 0; i--) g.lineTo(...at(x0 + ((x1 - x0) * i) / n, z1));
      for (let i = m - 1; i > 0; i--) g.lineTo(...at(x0, z0 + ((z1 - z0) * i) / m));
      g.closePath();
      g.fill();
    };
    rect(PAD.x0, PAD.x1, PAD.z0, PAD.z1, '#4d565f');
    for (const p of plan.patches) if ((p.kind === 'herbe' && p.x1 - p.x0 > 30) || p.kind === 'eau') rect(p.x0, p.x1, p.z0, p.z1, p.kind === 'eau' ? '#2a6a80' : '#2b4032');
    rect(RIVER.x - RIVER.top, RIVER.x + RIVER.top, HILLS_Z, RIVER.z1, '#3a464e');
    rect(RIVER.x - 2.4, RIVER.x + 2.4, HILLS_Z, RIVER.z1 - RIVER.ramp, '#2a6a80');
    for (const v of plan.volumes) if (v.solid && v.h > 2.2 && v.w * v.d > 30) rect(v.x - v.w / 2, v.x + v.w / 2, v.z - v.d / 2, v.z + v.d / 2, v.h > 60 ? '#56616d' : '#414b56', v.frame);
    rect(GARAGE_FRAME.x - 38, GARAGE_FRAME.x + 38, GARAGE_FRAME.z - 38, GARAGE_FRAME.z + 6, '#c98a24', GARAGE_FRAME);
    for (const r of ROADS) {
      const q = roadRect(r);
      rect(q.x0, q.x1, q.z0, q.z1, r.w > 16 || r.paint === 3 ? '#aab4bf' : '#7f8a96');
    }
    for (const j of JUNCTIONS) rect(j.x - j.hx, j.x + j.hx, j.z - j.hz, j.z + j.hz, '#98a2ad');
    rect(LOT.x0, LOT.x1, LOT.z0, LOT.z1, '#7f8a96');
    g.lineCap = g.lineJoin = 'round';
    const line = (pts: readonly P2[], w: number, color: string): void => {
      g.strokeStyle = color;
      g.lineWidth = w;
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(...bend(...p)) : g.moveTo(...bend(...p))));
      g.stroke();
    };
    for (const wide of [true, false])
      for (const r of ROUTES) {
        const pts = r.pts.filter((_, i) => i % 2 === 0 || i === r.pts.length - 1).map((p): P2 => [p.x, p.z]);
        line(pts, Math.max(11, 2 * r.half + (r.kind === 'rapide' ? 4 : 2)) + (wide ? 7 : 0), wide ? 'rgba(20,24,30,.7)' : ROUTE_COLOR[r.kind]);
      }
    for (const r of plan.ribbons) {
      if (r.frame) continue;
      if (r.kind === 'jetee') line(r.pts.map(([x, , z]): P2 => [x, z]), 2 * r.half, '#a38c6b');
      if (r.kind === 'bretelle') line(r.pts.map(([x, , z]): P2 => [x, z]), 8, '#c08a34');
    }
    line(Array.from({ length: 60 }, (_, i): P2 => [FREEWAY.x0 + ((FREEWAY.x1 + 160 - FREEWAY.x0) * i) / 59, FREEWAY.z]), 2 * FREEWAY.half, '#e0a23a');
    // noms des grandes rues, des routes et des quartiers
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const label = (t: string, x: number, z: number, px: number, color = '#dfe6ef', turn = 0): void => {
      g.save();
      g.translate(...bend(x, z));
      g.rotate(turn);
      g.font = `600 ${px}px system-ui, sans-serif`;
      g.lineJoin = 'round';
      g.lineWidth = px * 0.28;
      g.strokeStyle = 'rgba(16,20,26,.85)';
      g.strokeText(t, 0, 0);
      g.fillStyle = color;
      g.fillText(t, 0, 0);
      g.restore();
    };
    label(EW[0].name, 420, EW[0].at, 34, undefined, -bendYaw(420, EW[0].at, 0));
    label(NS[6].name, NS[6].at, -900, 30, undefined, -bendYaw(NS[6].at, -900, Math.PI / 2));
    label(EW[6].name, -100, EW[6].at, 30, undefined, -bendYaw(-100, EW[6].at, 0));
    label(SOUTH.name, 300, SOUTH.at, 30);
    for (const r of ROUTES) {
      if (r.length < 700 || r.kind === 'vol') continue;
      const p = r.pts[Math.floor(r.pts.length * (r.id === 'colline' ? 0.3 : 0.55))];
      label(r.name, p.x + 40, p.z - 34, 38, r.kind === 'piste' ? '#ffb1a5' : '#f0d9a6');
    }
    label('Océan', -830, -700, 58, '#7fb4c9', -Math.PI / 2);
    label('Lac des Cèdres', LAKE.x, LAKE.z, 44, '#a9d3e2');
    label('Saint-Piston', VILLAGE.x - 200, VILLAGE.z - 60, 46, '#f1ead8');
    label('Phare', LIGHT.x - 60, LIGHT.z - 40, 34, '#f1ead8');
    label('Collines', -300, -1760, 58, '#c9cda8');
    label('Banlieue Est', 1650, -740, 66, '#c3cbd6');
    label('Banlieue Sud', 450, 560, 66, '#c3cbd6');
    label('Port', -455, 90, 50, '#c3cbd6');
    label('Aérodrome', 1860, 120, 44, '#c3cbd6');
    label('Garage', GARAGE_FRAME.x, GARAGE_FRAME.z - 16, 26, '#ffd27a');
    // stations : une pastille de couleur, une goutte pour l'essence, un éclair pour les bornes
    for (const s of STATIONS) stationPin(g, s.frame.X, s.frame.Z, 33, s.kind === 'essence');
  }

  /** Fond : relief ombré comme sur une carte d'état-major (lumière du nord-ouest), mer, lac, forêts et cultures. */
  private ground(g: CanvasRenderingContext2D): void {
    const s = 12;
    const [nx, nz] = [Math.ceil((X1 - X0) / s), Math.ceil((Z1 - Z0) / s)];
    const h = new Float32Array((nx + 1) * (nz + 1));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) h[j * (nx + 1) + i] = groundHeight(X0 + i * s, Z0 + j * s);
    const c = document.createElement('canvas');
    c.width = nx;
    c.height = nz;
    const q = c.getContext('2d')!;
    const im = q.createImageData(nx, nz);
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const [x, z] = [X0 + (i + 0.5) * s, Z0 + (j + 0.5) * s];
        const a = j * (nx + 1) + i;
        const y = h[a];
        const d = Math.max(-1, Math.min(1, ((h[a + 1] - y + h[a + nx + 1] - y) / s) * (z > HILLS_Z && x < LAND.ce ? 3 : 1.15)));
        const wild = z < HILLS_Z || x > LAND.ce || z > LAND.cs || (x > LAND.cp && z > LAND.z0);
        let [r, v, b] = wild ? [54, 62, 46] : [40, 46, 53];
        if (wild) (r += y * 0.16), (v += y * 0.13), (b += y * 0.12);
        const k = 1 + 0.5 * d;
        (r *= k), (v *= k), (b *= k);
        if ((y < -0.9 && x < -560) || (lakeAt(x, z) < 1.25 && y < LAKE.y)) [r, v, b] = [22, 62, 82];
        else if (x < -560 && z < -236 && y < 1.6) [r, v, b] = [141, 129, 96];
        im.data.set([r, v, b, 255], 4 * (j * nx + i));
      }
    q.putImageData(im, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, nx * s * K, nz * s * K);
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
    // seule la partie visible du plan est copiée
    const r = (Math.hypot(w, h) / k) * 0.85;
    const [sx, sy] = [Math.max(0, cx - r), Math.max(0, cy - r)];
    const [ex, ey] = [Math.min(this.base.width, cx + r), Math.min(this.base.height, cy + r)];
    if (ex > sx && ey > sy) g.drawImage(this.base, sx, sy, ex - sx, ey - sy, sx, sy, ex - sx, ey - sy);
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
