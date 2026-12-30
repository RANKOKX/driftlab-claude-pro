import type { EngineSpec } from '../vehicles/types';

const W = 270;
const H = 96;
const PAD = { l: 34, r: 8, t: 8, b: 18 };
const nice = (x: number): number => {
  const p = 10 ** Math.floor(Math.log10(x));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * p).find((k) => k >= x * 1.04)!;
};
const at = (pts: [number, number][], x: number): number => {
  for (let i = 1; i < pts.length; i++)
    if (x <= pts[i][0]) {
      const [a, b] = [pts[i - 1], pts[i]];
      return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0] || 1);
    }
  return pts[pts.length - 1][1];
};

/** Relevé du banc moteur : le couple puis la puissance selon le régime, deux graphiques sur le même axe. Survol : la valeur exacte. */
export class Curves {
  readonly el = document.createElement('div');
  private readonly plots: { c: HTMLCanvasElement; cap: HTMLElement; title: string; unit: string; color: string; pts: [number, number][] }[] = [];
  private from = 0;
  private to = 1;
  private limit = 0;

  constructor() {
    this.el.className = 'g-curves';
    for (const [title, unit, color] of [['Couple', 'N·m', '#ffb020'], ['Puissance', 'ch', '#7db4ff']]) {
      const f = document.createElement('figure');
      const cap = document.createElement('figcaption');
      const c = document.createElement('canvas');
      const k = Math.min(window.devicePixelRatio || 1, 2);
      c.width = W * k;
      c.height = H * k;
      c.getContext('2d')!.scale(k, k);
      f.append(cap, c);
      this.el.append(f);
      this.plots.push({ c, cap, title, unit, color, pts: [] });
      c.addEventListener('pointermove', (e) => {
        const r = c.getBoundingClientRect();
        const u = (((e.clientX - r.left) / r.width) * W - PAD.l) / (W - PAD.l - PAD.r);
        this.draw(u >= 0 && u <= 1 ? this.from + u * (this.to - this.from) : null);
      });
      c.addEventListener('pointerleave', () => this.draw(null));
    }
  }

  set(e: EngineSpec): void {
    const torque = e.torqueCurve.filter(([r]) => r <= e.limiterRpm + 1).map(([r, t]): [number, number] => [r, Math.max(t, 0)]);
    this.from = torque[0][0];
    this.to = e.limiterRpm;
    this.limit = e.limiterRpm;
    this.plots[0].pts = torque;
    this.plots[1].pts = Array.from({ length: 41 }, (_, i) => {
      const r = this.from + ((this.to - this.from) * i) / 40;
      return [r, (at(torque, r) * r * Math.PI) / 30 / 735.5];
    });
    this.draw(null);
  }

  private draw(rpm: number | null): void {
    for (const p of this.plots) {
      const g = p.c.getContext('2d')!;
      g.clearRect(0, 0, W, H);
      const top = nice(Math.max(...p.pts.map((q) => q[1])));
      const X = (r: number): number => PAD.l + ((r - this.from) / (this.to - this.from)) * (W - PAD.l - PAD.r);
      const Y = (v: number): number => H - PAD.b - (v / top) * (H - PAD.t - PAD.b);
      g.font = '10.5px system-ui, sans-serif';
      g.fillStyle = '#9aa4b2';
      g.strokeStyle = 'rgba(255,255,255,.1)';
      g.lineWidth = 1;
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      for (const v of [0, top / 2, top]) {
        g.beginPath();
        g.moveTo(PAD.l, Y(v));
        g.lineTo(W - PAD.r, Y(v));
        g.stroke();
        g.fillText(Math.round(v).toLocaleString('fr-FR'), PAD.l - 5, Y(v));
      }
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      for (let r = Math.ceil(this.from / 2000) * 2000; r <= this.limit; r += 2000) g.fillText(r.toLocaleString('fr-FR'), X(r), H - 4);
      g.beginPath();
      p.pts.forEach(([r, v], i) => (i ? g.lineTo(X(r), Y(v)) : g.moveTo(X(r), Y(v))));
      g.strokeStyle = p.color;
      g.lineWidth = 2;
      g.lineJoin = 'round';
      g.stroke();
      const best = p.pts.reduce((a, b) => (b[1] > a[1] ? b : a));
      const [r, v] = rpm === null ? best : [rpm, at(p.pts, rpm)];
      if (rpm !== null) {
        g.strokeStyle = 'rgba(255,255,255,.35)';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(X(r), PAD.t);
        g.lineTo(X(r), H - PAD.b);
        g.stroke();
      }
      g.beginPath();
      g.arc(X(r), Y(v), 4.5, 0, 7);
      g.fillStyle = p.color;
      g.strokeStyle = '#0e1217';
      g.lineWidth = 2;
      g.fill();
      g.stroke();
      p.cap.replaceChildren(Object.assign(document.createElement('b'), { textContent: p.title }), ` ${Math.round(v).toLocaleString('fr-FR')} ${p.unit} à ${(Math.round(r / 50) * 50).toLocaleString('fr-FR')} tr/min`);
    }
  }
}
