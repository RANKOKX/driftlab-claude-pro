import './play.css';
import { gearLetter } from '../render/cockpit';
import { RAD_TO_RPM, clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';

const A0 = Math.PI * 0.78;
const SPAN = Math.PI * 1.44;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Compteur des versions General et mobile : régime (ou puissance), vitesse, rapport, énergie restante, témoins utiles. */
class Gauge {
  readonly el = document.createElement('canvas');
  private readonly c: CanvasRenderingContext2D;
  private size = 0;
  private shown = 0;

  constructor() {
    this.el.id = 'gauge';
    this.c = this.el.getContext('2d')!;
  }

  draw(dt: number, v: Vehicle): void {
    const css = this.el.clientWidth;
    if (!css) return;
    const px = Math.round(css * Math.min(window.devicePixelRatio || 1, 2));
    if (px !== this.size) this.el.width = this.el.height = this.size = px;
    const c = this.c;
    const k = px / 236;
    c.setTransform(k, 0, 0, k, 0, 0);
    c.clearRect(0, 0, 236, 236);
    c.translate(118, 118);
    c.fillStyle = 'rgba(9,12,16,.66)';
    c.beginPath();
    c.arc(0, 0, 115, 0, 7);
    c.fill();
    const arc = (a: number, b: number, r: number, w: number, color: string): void => {
      c.strokeStyle = color;
      c.lineWidth = w;
      c.beginPath();
      c.arc(0, 0, r, A0 + SPAN * a, A0 + SPAN * b);
      c.stroke();
    };
    const text = (s: string, x: number, y: number, size: number, color: string, weight = 600): void => {
      c.font = `${weight} ${size}px ${FONT}`;
      c.fillStyle = color;
      c.fillText(s, x, y);
    };
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineCap = 'butt';
    const pw = v.power;
    if (v.thermal) {
      // compte-tours gradué en milliers
      const lim = v.spec.engine.limiterRpm;
      const top = Math.ceil((lim * 1.04) / 1000);
      const f = clamp((v.engine.omega * RAD_TO_RPM) / (top * 1000), 0, 1);
      this.shown += (f - this.shown) * (1 - Math.exp(-dt * 26));
      const red = (lim * 0.92) / (top * 1000);
      arc(0, 1, 98, 13, 'rgba(255,255,255,.13)');
      arc(red, 1, 98, 13, 'rgba(255,75,62,.4)');
      if (this.shown > 0.002) arc(0, Math.min(this.shown, red), 98, 13, '#ffb020');
      if (this.shown > red) arc(red, this.shown, 98, 13, '#ff4b3e');
      const step = top > 11 ? 2 : 1;
      for (let n = 0; n <= top; n += step) {
        const a = A0 + (SPAN * n) / top;
        text(String(n), Math.cos(a) * 80, Math.sin(a) * 80, 12.5, n / top >= red ? '#ff8a80' : '#b4bdc9');
      }
    } else if (pw) {
      // électrique : puissance à droite, récupération à gauche
      const zero = 0.22;
      const x = pw.power / pw.battery.spec.power;
      this.shown += (clamp(x, -1, 1) - this.shown) * (1 - Math.exp(-dt * 14));
      arc(0, 1, 98, 13, 'rgba(255,255,255,.13)');
      if (this.shown > 0.004) arc(zero, zero + (1 - zero) * this.shown, 98, 13, '#ffb020');
      if (this.shown < -0.004) arc(zero * (1 + this.shown), zero, 98, 13, '#43d17a');
      arc(zero - 0.004, zero + 0.004, 98, 19, '#eef2f7');
      text(`${Math.round(Math.abs(pw.power) / 1000)} kW`, 0, 47, 13.5, this.shown < -0.004 ? '#7be0a4' : '#b4bdc9');
    }
    text(String(Math.round(Math.abs(v.speed) * 3.6)), 0, -6, 62, '#fff', 750);
    text('km/h', 0, 29, 13, '#9aa4b2', 500);
    const g = gearLetter(v);
    text(g, 0, 72, g.length > 2 ? 26 : 32, v.gearbox.grindTimer > 0 ? '#ff6a5e' : '#ffb020', 800);
    // carburant ou batterie : petit arc en bas, vide à gauche
    const left = v.thermal ? v.fuel.volumeL / v.spec.fuel.capacityL : (pw?.battery.soc ?? 0);
    const e = clamp(left, 0, 1);
    const [b0, b1] = [Math.PI * 0.72, Math.PI * 0.28];
    const low = left < 0.12;
    c.lineWidth = 6;
    c.strokeStyle = 'rgba(255,255,255,.16)';
    c.beginPath();
    c.arc(0, 0, 101, b1, b0);
    c.stroke();
    c.strokeStyle = low ? '#ff4b3e' : v.thermal ? '#c3cbd6' : '#43d17a';
    c.beginPath();
    c.arc(0, 0, 101, b0 - (b0 - b1) * e, b0);
    c.stroke();
    // témoins
    const h = v.harness;
    const arrow = (d: number): void => {
      c.beginPath();
      c.moveTo(d * 62, -40);
      c.lineTo(d * 48, -48);
      c.lineTo(d * 48, -32);
      c.fill();
    };
    c.fillStyle = '#43d17a';
    if (h.relay && h.leftOn) arrow(-1);
    if (h.relay && h.rightOn) arrow(1);
    if (v.handbrakeEff > 0.05) text('P', -46, 60, 17, '#ff6a5e', 800);
    if (v.brakes.absActive.some(Boolean)) text('ABS', 47, 60, 12.5, '#ffb020', 800);
    if (v.electrical.headlights) text('◐', 0, -46, 15, '#8fc7ff');
  }
}

/** Score de dérapage : plus l'angle et la vitesse sont grands, plus il monte ; un choc le fait perdre. */
class Drift {
  readonly el = document.createElement('div');
  private readonly n = document.createElement('b');
  private readonly say = document.createElement('span');
  private readonly bar = document.createElement('u');
  private points = 0;
  private time = 0;
  private grace = 0;
  private show = 0;
  private best = 0;
  enabled = true;

  constructor() {
    this.el.id = 'drift';
    const i = document.createElement('i');
    i.append(this.bar);
    this.el.append(this.n, this.say, i);
    try {
      this.best = Number(localStorage.getItem('driftlab-record')) || 0;
    } catch {
      // navigation privée
    }
  }

  private put(n: string, say: string): void {
    if (this.n.textContent !== n) this.n.textContent = n;
    if (this.say.textContent !== say) this.say.textContent = say;
  }

  update(dt: number, v: Vehicle): void {
    const vel = v.ch.vel;
    const speed = Math.hypot(vel.x, vel.z);
    const beta = speed > 1 ? Math.abs(Math.atan2(vel.dot(v.ch.right), vel.dot(v.ch.fwd))) : 0;
    const down = v.corners.filter((c) => c.inContact).length;
    const on = this.enabled && speed > 7 && beta > 0.19 && beta < 1.5 && down > 2;
    if (v.crash.total > 2500 && this.points > 0) {
      this.finish(true);
    } else if (on) {
      if (this.points === 0) this.time = 0;
      this.time += dt;
      this.grace = 1.1;
      this.points += beta * 57.3 * speed * dt * 0.55 * this.combo;
      if (this.points > 60) {
        this.show = 0.3;
        this.el.className = 'on';
        this.put(Math.round(this.points).toLocaleString('fr-FR'), `${Math.round(beta * 57.3)}° ${this.combo > 1 ? `· ×${String(this.combo).replace('.', ',')}` : ''}`);
      }
    } else if (this.points > 0 && (this.grace -= dt) < 0) this.finish(false);
    this.bar.style.width = `${on ? 100 : clamp(this.grace / 1.1, 0, 1) * 100}%`;
    if ((this.show -= dt) < 0 && !on && this.points === 0) this.el.classList.remove('on');
    else if (this.points > 0) this.show = Math.max(this.show, 0.1);
  }

  /** Un dérapage qui dure rapporte de plus en plus, jusqu'à trois fois. */
  private get combo(): number {
    return 1 + Math.min(4, Math.floor(this.time / 2.2)) * 0.5;
  }

  private finish(lost: boolean): void {
    const p = Math.round(this.points);
    this.points = 0;
    if (p < 250) {
      this.show = 0;
      return;
    }
    const record = !lost && p > this.best;
    if (record) {
      this.best = p;
      try {
        localStorage.setItem('driftlab-record', String(p));
      } catch {
        // navigation privée
      }
    }
    this.el.className = `on ${lost ? 'lost' : 'won'}`;
    this.put(lost ? 'Perdu' : `+ ${p.toLocaleString('fr-FR')}`, lost ? 'Le choc efface le dérapage' : record ? 'Nouveau record' : `Record : ${this.best.toLocaleString('fr-FR')}`);
    this.show = 2.4;
  }
}

/** Affichage des versions General et mobile. */
export class PlayHud {
  private readonly root = document.createElement('div');
  private readonly gauge = new Gauge();
  readonly drift = new Drift();
  private acc = 0;

  constructor() {
    this.root.id = 'play';
    this.root.append(this.gauge.el, this.drift.el);
    document.body.append(this.root);
  }

  /** @param dt temps réel ; @param sim temps de la voiture (0 en pause). */
  update(dt: number, sim: number, v: Vehicle, drive: boolean): void {
    if (drive && sim > 0) this.drift.update(sim, v);
    if ((this.acc += dt) < 0.03) return;
    this.gauge.draw(this.acc, v);
    this.acc = 0;
  }
}
