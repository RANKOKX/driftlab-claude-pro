import { RAD_TO_RPM, clamp, smoothstep } from '../sim/math';
import { valveArea, valveLift } from '../sim/engine';
import type { Vehicle } from '../sim/vehicle';
import { SURFACES } from '../sim/surfaces';
import type { CarConfig } from '../garage/config';
import { EXHAUSTS, HORNS, byId } from '../garage/parts';
import type { Settings } from '../ui/settings';
import { CitySound } from './citySound';

const BINS = 180;
const ATM = 101325;

/** Débit d'un orifice (kg/s) de l'amont vers l'aval, gaz chaud ou froid. */
function flow(area: number, pu: number, T: number, pd: number): number {
  const pr = clamp(pd / pu, 0, 1);
  if (pr >= 0.9999) return 0;
  const g = 1.35;
  const psi = pr < 0.537 ? 0.676 : Math.sqrt(((2 * g) / (g - 1)) * (Math.pow(pr, 2 / g) - Math.pow(pr, (g + 1) / g)));
  return (area * pu * psi) / Math.sqrt(287 * T);
}

/** Où se trouve l'oreille : dans l'habitacle ou dehors, à quelle distance, et de quel côté de la voiture. */
export interface Ear {
  inside: boolean;
  distance: number;
  /** 1 = derrière la voiture, 0 = devant. */
  behind: number;
}

/**
 * Son de la voiture, calculé en direct. Chaque image, le jeu envoie à la voix (voir `voice.worklet.js`) le débit des gaz relevé cylindre par
 * cylindre et l'état des pneus, de l'air et des organes ; rien n'est enregistré ni choisi selon une situation.
 */
export class Sound {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private gain: GainNode | null = null;
  private starting = false;
  /** Fond sonore de la ville (même volume général, même pause). */
  city: CitySound | null = null;
  private acc = 1;
  private hit = 0;
  private relay = false;
  private gear = 0;
  private glass = '';
  private doors = '';
  private readonly gas = [0, 0, 0, 0];

  constructor() {
    // le navigateur n'autorise le son qu'après un premier geste
    const go = (): void => void this.start();
    for (const e of ['pointerdown', 'keydown'] as const) window.addEventListener(e, go, { passive: true });
  }

  private async start(): Promise<void> {
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
    if (this.starting || !('AudioWorkletNode' in window)) return;
    this.starting = true;
    try {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      await ctx.audioWorklet.addModule(new URL('./voice.worklet.js', import.meta.url));
      const node = new AudioWorkletNode(ctx, 'voix-voiture', { numberOfInputs: 0, outputChannelCount: [2] });
      const gain = new GainNode(ctx, { gain: 0 });
      node.connect(gain).connect(ctx.destination);
      this.ctx = ctx;
      this.node = node;
      this.gain = gain;
      this.city = new CitySound(ctx, gain);
      if (this.tune) node.port.postMessage(this.tune);
    } catch (err) {
      console.warn('[son] indisponible :', err);
    }
  }

  /** Voix choisie au garage : volume de l'échappement, claquements, notes du klaxon. */
  private loud = 1;
  dress(c: CarConfig): void {
    this.loud = byId(EXHAUSTS, c.exhaust).loud;
    const h = byId(HORNS, c.horn);
    this.tune = { type: 'horn', notes: h.notes, step: h.step ?? 0 };
    this.node?.port.postMessage(this.tune);
  }
  private tune: { type: 'horn'; notes: number[]; step: number } | null = null;
  /** Claquement dans l'échappement. */
  bang(a: number): void {
    this.play('petarade', a);
  }

  /** Bruits du garage : porte qui se lève, néon qui s'allume, voiture reposée sur ses roues. */
  garage(kind: 'rideau' | 'neon' | 'pose', a = 0.6): void {
    this.play(kind, a);
  }

  /** Gestes du pompiste : pistolet décroché, enclenché, raccroché, trappe. */
  station(what: 'decroche' | 'clic' | 'accroche' | 'trappe'): void {
    this.play(what === 'clic' ? 'relais' : what === 'trappe' ? 'porte' : 'levier', what === 'trappe' ? 0.16 : what === 'clic' ? 0.9 : 0.7);
  }
  private motor: { out: GainNode; tone: OscillatorNode[]; hiss: BiquadFilterNode } | null = null;
  /** Ronron de la pompe et bruit du liquide, ou souffle d'une borne ; `k` de 0 à 1. */
  pump(k: number, electric: boolean): void {
    if (!this.ctx || !this.gain || (!this.motor && k === 0)) return;
    const ctx = this.ctx;
    if (!this.motor) {
      const out = new GainNode(ctx, { gain: 0 });
      const low = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 420 });
      const tone = [98, 196.6, 295].map((f, i) => {
        const o = new OscillatorNode(ctx, { type: i ? 'sine' : 'triangle', frequency: f });
        o.connect(new GainNode(ctx, { gain: [0.3, 0.16, 0.07][i] })).connect(low);
        o.start();
        return o;
      });
      low.connect(out);
      const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = new AudioBufferSourceNode(ctx, { buffer: buf, loop: true });
      const hiss = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 900, Q: 0.7 });
      src.connect(hiss).connect(new GainNode(ctx, { gain: 0.11 })).connect(out);
      src.start();
      out.connect(this.gain);
      this.motor = { out, tone, hiss };
    }
    const { out, tone, hiss } = this.motor;
    const t = ctx.currentTime;
    tone.forEach((o, i) => o.frequency.setTargetAtTime((electric ? [100, 300, 600] : [98, 196.6, 295])[i], t, 0.05));
    hiss.frequency.setTargetAtTime(electric ? 2100 : 900, t, 0.05);
    out.gain.setTargetAtTime(k * (electric ? 0.1 : 0.2), t, 0.12);
  }

  private play(kind: 'choc' | 'verre' | 'pneu' | 'porte' | 'levier' | 'relais' | 'rideau' | 'neon' | 'pose' | 'petarade', a: number): void {
    this.node?.port.postMessage({ type: 'hit', kind, a: clamp(a, 0, 1.6) });
  }

  /** Débit de chaque soupape sur un cycle, à partir des pressions et températures calculées dans les cylindres. */
  private cycle(v: Vehicle): void {
    const e = v.engine;
    if (!v.thermal) {
      this.node?.port.postMessage({ type: 'cycle', ex: [], inl: [], offsets: [], bank: [], size: 1 });
      return;
    }
    const th = v.spec.engine.thermo;
    const ex: Float32Array[] = [];
    const inl: Float32Array[] = [];
    const offsets: number[] = [];
    for (let c = 0; c < v.spec.engine.cylinders; c++) {
      const t = e.traces[c];
      const a = new Float32Array(BINS);
      const b = new Float32Array(BINS);
      for (let i = 0; i < BINS; i++) {
        const deg = 4 * i + 2;
        const ae = valveArea(th.exhaustValve, valveLift(deg, th.exhaustValve.open, th.exhaustValve.close, th.exhaustValve.maxLift));
        const ai = valveArea(th.intakeValve, valveLift(deg, th.intakeValve.open, th.intakeValve.close, th.intakeValve.maxLift));
        a[i] = ae > 0 ? 9 * (t.p[i] > e.pe ? flow(ae, t.p[i], Math.max(t.T[i], 300), e.pe) : -flow(ae, e.pe, 700, t.p[i])) : 0;
        b[i] = ai > 0 ? 12 * (t.p[i] < e.pm ? flow(ai, e.pm, 310, Math.max(t.p[i], 5000)) : -flow(ai, t.p[i], Math.max(t.T[i], 300), e.pm)) : 0;
      }
      ex.push(a);
      inl.push(b);
      offsets.push((e.fireOffset(c) * 180) / Math.PI);
    }
    const lay = v.spec.engine.layout;
    // rangée de chaque cylindre : une ligne d'échappement par côté du V
    const bank = offsets.map((_, c) => (lay && lay.kind !== 'ligne' && lay.axis[c] > 0 ? 1 : 0));
    // un gros cylindre souffle plus fort qu'un petit, mais l'oreille s'y habitue
    const size = Math.pow(0.0005 / Math.max(v.spec.engine.bore ** 2 * v.spec.engine.stroke * 0.785, 1e-4), 0.45);
    this.node?.port.postMessage({ type: 'cycle', ex, inl, offsets, bank, size });
  }

  /** @param rate vitesse du temps : au ralenti, tout descend dans le grave, comme un film ralenti. */
  update(dt: number, rate: number, v: Vehicle, ear: Ear, bangs: readonly number[], s: Settings, paused = false): void {
    if (!this.node || !this.gain || !this.ctx) return;
    this.gain.gain.setTargetAtTime(paused || document.hidden ? 0 : s.volume, this.ctx.currentTime, 0.04);
    this.acc += dt;
    if (this.acc > 0.045) {
      this.acc = 0;
      this.cycle(v);
    }
    const e = v.engine;
    const speed = v.ch.vel.length();
    let squeal = 0;
    let slide = 0;
    let hz = 0;
    let w = 0;
    let flap = 0;
    let wheelHz = 0;
    let grind = 0;
    let hiss = 0;
    let road = 0;
    let rough = 0;
    v.corners.forEach((c, i) => {
      const t = v.tires[i];
      const f = SURFACES[c.surface];
      if (c.inContact) {
        const p = Math.max(t.slipPower, 0);
        const cry = f.marks ? smoothstep(2500, 26000, p) * smoothstep(0.55, 1.25, c.sigma) * clamp(t.carcass * 1.4 - 0.4, 0, 1) : 0;
        squeal += cry * 0.34;
        // plus la gomme est chargée et chaude, plus le cri est grave
        hz += cry * (930 - 0.018 * c.fn - 0.9 * (t.surfC - 60) + 6 * Math.min(c.slipSpeed, 20));
        w += cry;
        slide += smoothstep(1500, 40000, p) * (f.marks ? 0.12 : 0.5);
        road += 0.25 * (f.marks ? 1 : 1.8);
        rough += 0.25 * (f.roll > 1.2 ? 1 : 0.15);
        const limp = clamp(1 - t.pressureBar / 1.2, 0, 1) * smoothstep(0.6, 5, speed);
        if (limp > flap) {
          flap = limp * (0.5 + 0.5 * t.carcass);
          wheelHz = Math.abs(c.omega) / 6.283;
        }
        if (t.carcass < 0.45) grind = Math.max(grind, smoothstep(0.5, 9, speed) * 0.8);
      }
      if (c.lost) grind = Math.max(grind, smoothstep(0.8, 8, speed));
      const lost = Math.max(0, this.gas[i] - t.gas) / Math.max(dt * rate, 1e-4);
      this.gas[i] = t.gas;
      hiss += clamp(lost / 0.006, 0, 1) * 0.5;
      if (bangs[i] > 0) this.play('pneu', bangs[i] * 1.2);
    });
    if (v.crash.total > 2500 && speed > 2) grind = Math.max(grind, 0.5 * smoothstep(2, 12, speed));
    // turbo ou compresseur, moteurs électriques
    const b = v.thermal ? e.boost : null;
    const turbo = b && b.spec.kind === 'turbo';
    let em = 0;
    let emHz = 0;
    let emW = 0;
    for (const u of v.power?.units ?? [])
      for (const m of u.motors) {
        const w0 = Math.abs(m.omega);
        const k = smoothstep(8, 60, w0) * (0.25 + 0.75 * Math.min(1, Math.abs(m.torque) / Math.max(m.spec.torque, 1)));
        em += k;
        emHz += k * w0;
        emW += (k * Math.abs(m.torque)) / Math.max(m.spec.torque, 1);
      }
    const near = ear.inside ? 1 : 1 / (1 + (Math.max(ear.distance - 5, 0) / 9) ** 1.3);
    const g = v.gearbox;
    const p = {
      omega: e.omega * rate,
      load: clamp((e.pm - 30000) / 70000, 0, 1) * (e.running ? 1 : 0.4),
      engine: s.engineSound,
      effect: s.effectSound,
      inside: ear.inside ? 1 : 0,
      near,
      behind: ear.behind,
      starter: v.electrical.contactClosed ? 1 : 0,
      squeal: Math.min(squeal, 1),
      squealHz: (w > 0.01 ? clamp(hz / w, 520, 1150) : 820) * rate,
      slide: Math.min(slide, 1),
      road: road * Math.min(speed / 45, 1) * 0.5,
      rough,
      wind: Math.min((speed / 55) ** 2, 1.4) * 0.55,
      flap,
      wheelHz: wheelHz * rate,
      grind,
      hiss: Math.min(hiss, 1),
      horn: clamp(v.harness.get('klaxon').I / 4, 0, 1),
      loud: this.loud * (v.driveMode === 'sport' ? 1.2 : v.driveMode === 'eco' ? 0.82 : 1) * (v.nitroOn ? 1.25 : 1),
      abs: v.brakes.absActive.some(Boolean) && speed > 1.5 ? 1 : 0,
      whine: (g.gear === -1 ? 1 : 0.22) * smoothstep(40, 260, Math.abs(v.inputOmega)) * clamp(Math.abs(v.clutchTorque) / 160, 0.1, 1),
      whineHz: clamp((Math.abs(v.inputOmega) / 6.283) * g.spec.inputStage[0] * rate, 10, 4200),
      knock: v.thermal && v.spec.engine.diesel && e.running ? 1 : 0,
      whistle: turbo && e.running ? smoothstep(0.02, 1.1, b.bar) * 0.9 + 0.05 : 0,
      whistleHz: turbo ? clamp((b.omega / 6.283) * 2.6 * rate, 60, 9000) : 800,
      vent: turbo ? clamp(b.vent * 1.2, 0, 1) : 0,
      blower: b && !turbo && e.running ? 0.35 + 0.65 * smoothstep(0.05, 0.6, b.bar) : 0,
      blowerHz: b && !turbo ? clamp((b.omega / 6.283) * 4 * rate, 10, 5200) : 100,
      motor: Math.min(em, 1.6) * 0.8,
      motorHz: em > 0.001 ? clamp((emHz / em / 6.283) * 12 * rate, 10, 5200) : 100,
      motorLoad: em > 0.001 ? Math.min(1, emW / em) : 0,
    };
    this.node.port.postMessage({ type: 'state', p });

    // événements : tôle, verre, portes, levier, relais des clignotants
    const F = v.crash.total;
    if (F > 6000 && F > 1.7 * this.hit) this.play('choc', 0.25 + F / 320000);
    this.hit = Math.max(this.hit * Math.exp(-dt * rate * 9), F);
    const glass = [v.harness.beamL.ok, v.harness.beamR.ok, v.panel('porteG').glassOk, v.panel('porteD').glassOk].join();
    if (this.glass && glass !== this.glass && glass.split('false').length > this.glass.split('false').length) this.play('verre', 0.8);
    this.glass = glass;
    const doors = v.panels.map((q) => (q.latched ? 1 : 0)).join('');
    if (this.doors && doors !== this.doors) this.play('porte', doors > this.doors ? 0.5 : 0.2);
    this.doors = doors;
    const gear = g.isShifting ? 99 : g.gear;
    if (gear !== this.gear) this.play('levier', ear.inside ? 0.16 : 0.05);
    this.gear = gear;
    if (v.harness.relay !== this.relay && (v.harness.leftOn || v.harness.rightOn || v.harness.hazard)) this.play('relais', ear.inside ? 0.12 : 0.03);
    this.relay = v.harness.relay;
  }

  /** Régime tel qu'on l'entend (tr/min), pour les vérifications. */
  static rpm(v: Vehicle): number {
    return v.engine.omega * RAD_TO_RPM;
  }
}
