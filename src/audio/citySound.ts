import type { Vector3 } from 'three';
import type { TrafficCar } from '../city/traffic';
import { clamp, smoothstep } from '../sim/math';

/** Une voiture qui passe : roulement des pneus (bruit filtré) et moteur (deux sinus graves), placés à gauche ou à droite. */
interface Voice {
  car: TrafficCar | null;
  tyre: BiquadFilterNode;
  roll: GainNode;
  osc: OscillatorNode;
  osc2: OscillatorNode;
  engine: GainNode;
  pan: StereoPannerNode;
}

/** Ce qu'entend l'oreille : où elle est, sa droite, et si elle est dans l'habitacle. */
export interface CityEar {
  pos: Vector3;
  right: Vector3;
  inside: boolean;
}

/** Fond sonore de la ville : rumeur lointaine, vagues près du sable, voitures qui croisent la nôtre et qui klaxonnent quand on les bloque. */
export class CitySound {
  private readonly hum: GainNode;
  private readonly sea: GainNode;
  private readonly swell: GainNode;
  private readonly voices: Voice[] = [];
  private readonly mix: GainNode;
  private readonly last = new Map<TrafficCar, number>();

  constructor(private readonly ctx: BaseAudioContext, out: AudioNode) {
    const mix = new GainNode(ctx, { gain: 1 });
    mix.connect(out);
    this.mix = mix;
    // quatre secondes de bruit, bouclées et lues à des vitesses différentes
    const buf = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = (rate: number): AudioBufferSourceNode => {
      const s = new AudioBufferSourceNode(ctx, { buffer: buf, loop: true, playbackRate: rate });
      s.start(0, Math.random() * 3);
      return s;
    };
    const chain = (src: AudioNode, ...nodes: AudioNode[]): void => void nodes.reduce((a, b) => a.connect(b), src);
    this.hum = new GainNode(ctx, { gain: 0 });
    chain(noise(0.6), new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 190, Q: 0.3 }), this.hum, mix);
    // houle : le bruit enfle et retombe toutes les huit secondes
    this.sea = new GainNode(ctx, { gain: 0 });
    this.swell = new GainNode(ctx, { gain: 0.55 });
    const lfo = new OscillatorNode(ctx, { frequency: 0.122 });
    const depth = new GainNode(ctx, { gain: 0.4 });
    lfo.connect(depth).connect(this.swell.gain);
    lfo.start();
    chain(noise(0.9), new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 520, Q: 0.45 }), this.swell, this.sea, mix);
    for (let i = 0; i < 4; i++) {
      const pan = new StereoPannerNode(ctx, { pan: 0 });
      pan.connect(mix);
      const tyre = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 650, Q: 0.7 });
      const roll = new GainNode(ctx, { gain: 0 });
      chain(noise(0.8 + 0.13 * i), tyre, roll, pan);
      const engine = new GainNode(ctx, { gain: 0 });
      const osc = new OscillatorNode(ctx, { type: 'triangle', frequency: 60 });
      const osc2 = new OscillatorNode(ctx, { type: 'sine', frequency: 120 });
      osc.connect(engine);
      osc2.connect(engine);
      engine.connect(pan);
      osc.start();
      osc2.start();
      this.voices.push({ car: null, tyre, roll, osc, osc2, engine, pan });
    }
  }

  /** Coup de klaxon d'une voiture bloquée. */
  private honk(level: number, side: number, pitch: number): void {
    const { ctx } = this;
    const t = ctx.currentTime;
    const len = 0.28 + 0.4 * Math.random();
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.02);
    g.gain.setValueAtTime(level, t + len);
    g.gain.linearRampToValueAtTime(0, t + len + 0.05);
    const f = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1700, Q: 0.6 });
    const p = new StereoPannerNode(ctx, { pan: side });
    f.connect(g).connect(p).connect(this.mix);
    for (const k of [1, 1.26]) {
      const o = new OscillatorNode(ctx, { type: 'sawtooth', frequency: 392 * pitch * k });
      o.connect(f);
      o.start(t);
      o.stop(t + len + 0.08);
    }
  }

  /** @param town de 0 (nature) à 1 (rues). @param shore distance au bord de l'eau (m). */
  update(cars: readonly TrafficCar[], ear: CityEar, player: Vector3, town: number, shore: number, level: number, rate: number): void {
    const t = this.ctx.currentTime;
    const k = level * (ear.inside ? 0.38 : 1);
    this.hum.gain.setTargetAtTime(0.16 * (0.25 + 0.75 * town) * k, t, 0.6);
    this.sea.gain.setTargetAtTime(0.42 * Math.exp(-Math.max(shore, 0) / 65) * k, t, 0.4);
    // les quatre plus proches ont chacune leur voix ; une voix ne change de voiture que lorsque la sienne s'éloigne
    const near = cars
      .map((c) => ({ c, d: Math.hypot(c.x - ear.pos.x, c.y + 0.6 - ear.pos.y, c.z - ear.pos.z) }))
      .filter((q) => q.d < 75 && !q.c.hit)
      .sort((a, b) => a.d - b.d)
      .slice(0, 4);
    for (const v of this.voices) if (v.car && !near.some((q) => q.c === v.car)) v.car = null;
    for (const q of near) {
      if (this.voices.some((v) => v.car === q.c)) continue;
      const free = this.voices.find((v) => !v.car);
      if (free) free.car = q.c;
    }
    for (const v of this.voices) {
      const q = near.find((n) => n.c === v.car);
      if (!q) {
        v.roll.gain.setTargetAtTime(0, t, 0.12);
        v.engine.gain.setTargetAtTime(0, t, 0.12);
        continue;
      }
      const { c, d } = q;
      const [dx, dz] = [(c.x - ear.pos.x) / (d || 1), (c.z - ear.pos.z) / (d || 1)];
      // effet Doppler : vitesse d'éloignement de la source
      const away = (Math.cos(c.yaw) * dx - Math.sin(c.yaw) * dz) * c.v;
      const shift = (343 / (343 + clamp(away, -60, 60))) * rate;
      const fall = 1 / (1 + (d / 8) ** 2);
      v.roll.gain.setTargetAtTime(0.5 * k * fall * Math.min(c.v / 14, 1.6) ** 1.4, t, 0.06);
      v.tyre.frequency.setTargetAtTime(clamp((420 + 26 * c.v) * shift, 60, 3000), t, 0.08);
      const hz = clamp((26 + ((c.v * 5.4) % 34) + (c.v > 0.5 ? 8 : 0)) * shift, 8, 140);
      v.osc.frequency.setTargetAtTime(hz, t, 0.18);
      v.osc2.frequency.setTargetAtTime(hz * 2, t, 0.18);
      v.engine.gain.setTargetAtTime(0.1 * k * fall, t, 0.1);
      v.pan.pan.setTargetAtTime(clamp(0.85 * (dx * ear.right.x + dz * ear.right.z), -0.85, 0.85), t, 0.08);
    }
    // bloquées derrière la nôtre depuis un moment : elles s'impatientent
    for (const { c, d } of near) {
      const ahead = (player.x - c.x) * Math.cos(c.yaw) - (player.z - c.z) * Math.sin(c.yaw);
      if (c.wait < 6 || ahead < 0 || Math.hypot(player.x - c.x, player.z - c.z) > 11) continue;
      if (t < (this.last.get(c) ?? 0)) continue;
      this.last.set(c, t + 2.5 + 5 * Math.random());
      this.honk(0.2 * k * (1 - smoothstep(4, 60, d)), clamp((c.x - ear.pos.x) * ear.right.x + (c.z - ear.pos.z) * ear.right.z, -8, 8) / 10, 0.86 + 0.09 * c.type);
    }
    if (this.last.size > 80) this.last.clear();
  }
}
