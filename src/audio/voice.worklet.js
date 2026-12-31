/* global AudioWorkletProcessor, registerProcessor, sampleRate */
/**
 * Voix de la voiture. Aucun enregistrement : le moteur est rejoué échantillon par échantillon à partir du débit réel des gaz à chaque soupape,
 * tel que la simulation l'a calculé pour chaque cylindre. Un cylindre qui ne brûle plus, un régime qui tombe ou un pied levé s'entendent donc
 * d'eux-mêmes. Pneus, vent, chocs et organes électriques sont des bruits filtrés, réglés par les grandeurs physiques correspondantes.
 */
const TAU = Math.PI * 2;
const BINS = 180; // relevé par tranche de 4° sur les 720° du cycle

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** Filtre passe-bande (résonance). */
class Band {
  constructor(f = 1000, q = 1) {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
    this.set(f, q);
  }
  set(f, q) {
    const w = (TAU * clamp(f, 10, sampleRate * 0.45)) / sampleRate;
    const a = Math.sin(w) / (2 * q);
    const a0 = 1 + a;
    this.b0 = a / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - a) / a0;
  }
  run(x) {
    const y = this.b0 * (x - this.x2) - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Passe-bas du premier ordre. */
class Low {
  constructor(f) {
    this.y = 0;
    this.set(f);
  }
  set(f) {
    this.k = 1 - Math.exp((-TAU * f) / sampleRate);
  }
  run(x) {
    this.y += this.k * (x - this.y);
    return this.y;
  }
}

/** Ligne à retard : la colonne de gaz dans un tube. */
class Tube {
  constructor(n) {
    this.b = new Float32Array(n);
    this.i = 0;
  }
  push(x) {
    this.b[this.i] = x;
    this.i = (this.i + 1) % this.b.length;
  }
  at(d) {
    const n = this.b.length;
    const p = (this.i - 1 - d + 2 * n) % n;
    const k = Math.floor(p);
    const f = p - k;
    return this.b[k] * (1 - f) + this.b[(k + 1) % n] * f;
  }
}

/** Grandeurs envoyées par le jeu à chaque image ; elles sont lissées ici pour ne jamais claquer. */
const KEYS = ['omega', 'load', 'engine', 'effect', 'inside', 'near', 'behind', 'starter', 'squeal', 'squealHz', 'slide', 'road', 'wind', 'flap', 'wheelHz', 'grind', 'hiss', 'horn', 'abs', 'whine', 'whineHz', 'rough', 'knock', 'whistle', 'whistleHz', 'vent', 'blower', 'blowerHz', 'motor', 'motorHz', 'motorLoad', 'loud'];

class Voice extends AudioWorkletProcessor {
  constructor() {
    super();
    this.goal = Object.fromEntries(KEYS.map((k) => [k, 0]));
    this.v = { ...this.goal };
    this.goal.squealHz = this.v.squealHz = 800;
    this.goal.loud = this.v.loud = 1;
    this.notes = [415, 522];
    this.hornStep = 0;
    this.hornTime = 0;
    this.deg = 0;
    this.offsets = [0, 540, 180, 360];
    this.ex = [];
    this.inl = [];
    // jusqu'à seize cylindres ; un moteur en V a une ligne d'échappement par rangée, de longueurs un peu différentes
    this.primary = Array.from({ length: 16 }, () => new Tube(256));
    this.bank = [0, 0, 0, 0];
    this.pipe = [new Tube(4096), new Tube(4096)];
    this.pipeLow = [new Low(1500), new Low(1500)];
    this.knockBand = [new Band(1900, 1.4), new Band(3300, 1.8)];
    this.whistlePhase = this.blowerPhase = this.motorPhase = 0;
    this.whistleBand = new Band(6000, 1.2);
    this.ventBand = new Band(2100, 0.8);
    this.blowerLow = new Low(2600);
    this.level = 1;
    this.muffler = [new Low(1400), new Low(2600)];
    this.boom = new Band(72, 1.1);
    this.rasp = new Band(1250, 0.7);
    this.airbox = [new Band(118, 2.2), new Band(236, 2.6), new Band(410, 1.6)];
    this.cabin = [new Low(520), new Low(1500)];
    this.dc = new Low(70);
    this.last = 0;
    this.tick = 0;
    this.tickBand = new Band(4200, 1.2);
    this.sq = [new Band(800, 16), new Band(1180, 18), new Band(1720, 14)];
    this.sqPhase = 0;
    this.sqJit = 0;
    this.slideBand = new Band(1500, 0.6);
    this.roadLow = [new Low(170), new Low(420)];
    this.windBand = new Band(480, 0.45);
    this.grindBand = [new Band(2900, 2.5), new Band(1150, 5), new Band(4700, 3)];
    this.hissLow = new Low(3000);
    this.flapPhase = 0;
    this.flapEnv = 0;
    this.flapLow = new Low(160);
    this.absPhase = 0;
    this.absLow = new Low(300);
    this.horn = new Float64Array(8);
    this.hornLow = new Low(2400);
    this.whinePhase = 0;
    this.starterPhase = 0;
    this.hits = [];
    this.seed = 22222;
    this.port.onmessage = (e) => this.receive(e.data);
  }

  receive(m) {
    if (m.type === 'state') Object.assign(this.goal, m.p);
    else if (m.type === 'horn') {
      this.notes = m.notes.slice(0, 8);
      this.hornStep = m.step;
    }
    else if (m.type === 'cycle') {
      this.ex = m.ex;
      this.inl = m.inl;
      this.offsets = m.offsets;
      this.bank = m.bank;
      // plus il y a de cylindres, plus leurs bouffées se recouvrent : l'oreille entend un son plus plein, pas plus fort
      this.level = Math.sqrt(4 / Math.max(m.ex.length, 3)) * m.size;
    } else if (m.type === 'hit' && this.hits.length < 12) this.hits.push({ kind: m.kind, a: m.a, t: 0, low: new Low(m.kind === 'verre' ? 9000 : 2600), band: new Band(m.kind === 'verre' ? 6200 : 900, m.kind === 'verre' ? 1.5 : 0.8) });
  }

  noise() {
    this.seed = (this.seed * 1664525 + 1013904223) | 0;
    return this.seed / 2147483648;
  }

  /** Débit d'une soupape à l'angle courant (relevé interpolé). */
  read(table, deg) {
    const u = (((deg % 720) + 720) % 720) / 4;
    const k = Math.floor(u);
    const f = u - k;
    return table[k % BINS] * (1 - f) + table[(k + 1) % BINS] * f;
  }

  impact(h) {
    const dt = 1 / sampleRate;
    const n = this.noise();
    h.t += dt;
    const t = h.t;
    let y = 0;
    if (h.kind === 'choc') {
      // tôle : souffle grave, puis froissement qui se referme
      h.low.set(400 + 5200 * Math.exp(-t * 9));
      const crumple = h.low.run(n) * Math.exp(-t * 7) * (0.7 + 0.3 * Math.sin(t * 190 + 9 * Math.sin(t * 47)));
      y = 1.5 * crumple + 0.9 * Math.sin(TAU * (52 + 30 * Math.exp(-t * 20)) * t) * Math.exp(-t * 11) + 0.35 * h.band.run(n) * Math.exp(-t * 4);
    } else if (h.kind === 'verre') y = h.band.run(Math.abs(n) > 0.985 - 0.02 * Math.exp(-t * 3) ? n * 9 : n * 0.25) * Math.exp(-t * 4.5) * 1.6;
    else if (h.kind === 'pneu') y = (n * Math.exp(-t * 55) * 1.5 + h.low.run(n) * Math.exp(-t * 14) * 1.2 + Math.sin(TAU * 74 * t) * Math.exp(-t * 16)) * 1.1;
    else if (h.kind === 'porte') y = Math.sin(TAU * (95 + 60 * Math.exp(-t * 60)) * t) * Math.exp(-t * 26) + h.low.run(n) * Math.exp(-t * 60) * 0.7;
    else if (h.kind === 'rideau') {
      // porte sectionnelle : moteur, galets dans les rails, panneaux qui s'articulent
      const s = Math.min(1, t * 6) * clamp((1.75 - t) * 5, 0, 1);
      y = s * (0.22 * Math.sin(TAU * 96 * t + 0.6 * Math.sin(TAU * 11 * t)) + h.low.run(n) * 0.3 * (0.5 + 0.5 * Math.sin(TAU * 14 * t)) + h.band.run(n) * (Math.sin(TAU * 5.2 * t) > 0.8 ? 0.8 : 0.1)) + (t > 1.68 ? Math.sin(TAU * 70 * t) * Math.exp(-(t - 1.68) * 30) * 0.9 : 0);
    } else if (h.kind === 'neon') y = (h.band.run(n) * 1.2 + Math.sin(TAU * 1150 * t) * 0.3) * Math.exp(-t * 70) + Math.sin(TAU * 100 * t) * (Math.sin(TAU * 200 * t) > 0 ? 1 : -0.4) * 0.07 * Math.exp(-t * 3.2);
    else if (h.kind === 'pose') y = Math.sin(TAU * (48 + 36 * Math.exp(-t * 26)) * t) * Math.exp(-t * 12) * 1.1 + h.low.run(n) * Math.exp(-t * 30) * 0.6 + h.band.run(n) * Math.exp(-t * 18) * 0.25;
    else if (h.kind === 'petarade') y = (Math.tanh(4 * n * Math.exp(-t * 90)) * 0.9 + h.low.run(n) * Math.exp(-t * 38) * 1.6 + Math.sin(TAU * (120 + 160 * Math.exp(-t * 70)) * t) * Math.exp(-t * 42) * 0.9) * 0.9;
    else if (h.kind === 'levier') y = (Math.sin(TAU * 410 * t) * 0.35 + h.band.run(n) * 0.9) * Math.exp(-t * 85) + Math.sin(TAU * 130 * t) * Math.exp(-t * 45) * 0.5;
    else y = (n * 0.5 + Math.sin(TAU * 2300 * t)) * Math.exp(-t * 420); // relais
    return y * h.a;
  }

  process(_in, outputs) {
    const out = outputs[0];
    const L = out[0];
    const v = this.v;
    const g = this.goal;
    const fs = sampleRate;
    const k = 1 - Math.exp(-L.length / (fs * 0.022));
    for (const q of KEYS) v[q] += (g[q] - v[q]) * k;
    const step = (v.omega * 180) / Math.PI / fs;
    const cyl = this.ex.length;
    const on = cyl > 0;
    const twin = this.bank.includes(1);
    const rpm = (v.omega * 30) / Math.PI;
    for (const p of this.pipeLow) p.set(900 + 1500 * v.load);
    this.whistleBand.set(v.whistleHz, 9);
    // une ligne libre laisse passer les aigus, un gros silencieux les étouffe
    const free = Math.max(0.4, v.loud);
    this.muffler[0].set((900 + 2300 * v.load + 0.12 * rpm) * Math.sqrt(free));
    this.muffler[1].set((1500 + 1500 * v.load) * free);
    const sqf = v.squealHz;
    this.sq[0].set(sqf, 16);
    this.sq[1].set(sqf * 1.47, 18);
    this.sq[2].set(sqf * 2.13, 14);
    this.windBand.set(260 + 9 * Math.sqrt(v.wind) * 60, 0.45);
    const engine = v.engine;
    const fx = v.effect;
    const cab = v.inside;
    for (let i = 0; i < L.length; i++) {
      const n = this.noise();
      let eng = 0;
      if (on && v.omega > 0.5) {
        this.deg = (this.deg + step) % 720;
        let ex = 0;
        let ex2 = 0;
        let inl = 0;
        for (let c = 0; c < cyl; c++) {
          const d = this.deg - this.offsets[c];
          const q = this.read(this.ex[c], d);
          // chaque tubulure a sa longueur : les bouffées n'arrivent pas tout à fait ensemble au collecteur
          // une forte bouffée se raidit en avançant dans le tube, comme une petite onde de choc : c'est ce qui donne le grain
          this.primary[c].push(0.5 * q + 0.55 * q * Math.abs(q));
          const o = this.primary[c].at(44 + 11 * (c % 6));
          if (this.bank[c]) ex2 += o;
          else ex += o;
          inl += this.read(this.inl[c], d);
        }
        // ligne d'échappement : l'onde fait des allers-retours, renversée à la sortie du pot
        ex *= this.level;
        inl *= this.level;
        let wave = ex - 0.52 * this.pipeLow[0].run(this.pipe[0].at(560));
        this.pipe[0].push(wave);
        if (twin) {
          ex2 *= this.level;
          const w2 = ex2 - 0.52 * this.pipeLow[1].run(this.pipe[1].at(631));
          this.pipe[1].push(w2);
          wave += w2;
          ex += ex2;
        }
        const hissing = n * Math.min(Math.abs(ex), 2.5);
        let m = this.muffler[1].run(this.muffler[0].run(wave + 0.12 * hissing));
        // ce qu'on entend dehors est la variation du débit
        const rad = (m - this.last) * (fs / 48000) * 13;
        this.last = m;
        m -= this.dc.run(m);
        const edge = rad / (1 + 0.35 * Math.abs(rad));
        const tail = 1.15 * edge + 0.3 * this.boom.run(m) + 0.05 * m + this.rasp.run(hissing) * 0.24 * (0.3 + v.load);
        const inhale = this.airbox[0].run(inl) * 1.1 + this.airbox[1].run(inl) * 0.8 + this.airbox[2].run(inl + n * Math.abs(inl) * 0.4) * 0.8;
        // soupapes et chaîne : quatre petits chocs par cylindre et par cycle
        const s = Math.floor((this.deg * cyl) / 180);
        if (s !== this.tickAt) {
          this.tickAt = s;
          this.tick = 1;
        }
        this.tick *= 0.9965;
        let clatter = this.tickBand.run(n * this.tick * this.tick) * (0.14 + 0.00003 * rpm);
        if (v.knock > 0.01) {
          // gazole : il s'enflamme d'un coup dans l'air brûlant, chaque cylindre claque
          const f = Math.floor((this.deg * cyl) / 720);
          if (f !== this.fireAt) {
            this.fireAt = f;
            this.fire = 0.75 + 0.35 * Math.abs(this.noise());
          }
          this.fire *= 0.9935;
          const bang = n * this.fire * this.fire;
          clatter += (this.knockBand[0].run(bang) * 1.5 + this.knockBand[1].run(bang) * 0.8) * v.knock * (0.5 + 0.7 * v.load);
        }
        const exh = tail * (0.62 + 0.38 * v.behind);
        const front = (inhale * (0.25 + 0.75 * v.load) + clatter) * (1 - 0.55 * v.behind);
        const open = exh + 0.7 * front;
        const shut = this.cabin[1].run(this.cabin[0].run(exh + front * 1.1)) * 0.62 + 0.2 * (exh + front) + 0.2 * clatter;
        eng = (open * (1 - cab) + shut * cab) * 0.9 * (0.45 + 0.55 * v.loud);
      }
      if (v.whine > 0.002) {
        this.whinePhase = (this.whinePhase + v.whineHz / fs) % 1;
        eng += Math.sin(TAU * this.whinePhase) * v.whine * 0.05;
      }
      if (v.whistle > 0.003) {
        // turbo : sifflement des aubes et souffle de l'air comprimé
        this.whistlePhase = (this.whistlePhase + (v.whistleHz * (1 + 0.002 * n)) / fs) % 1;
        eng += v.whistle * (0.045 * Math.sin(TAU * this.whistlePhase) + 0.16 * this.whistleBand.run(n)) * (1 - 0.35 * cab);
      }
      if (v.vent > 0.005) eng += v.vent * (this.ventBand.run(n) * 0.75 + 0.12 * n) * (1 - 0.4 * cab);
      if (v.blower > 0.003) {
        // compresseur : les lobes découpent l'air, un hurlement qui monte avec le régime
        this.blowerPhase = (this.blowerPhase + v.blowerHz / fs) % 1;
        const b = this.blowerPhase;
        eng += v.blower * this.blowerLow.run((2 * b - 1) * 0.16 + 0.1 * Math.sin(TAU * 2 * b) + 0.06 * Math.sin(TAU * 3 * b)) * (1 - 0.3 * cab);
      }
      if (v.motor > 0.002) {
        // moteurs électriques : le champ tournant fait chanter le stator, et l'onduleur découpe le courant plus haut
        this.motorPhase = (this.motorPhase + v.motorHz / fs) % 1;
        const m = this.motorPhase;
        eng += v.motor * (0.05 * Math.sin(TAU * m) + 0.03 * Math.sin(TAU * 2 * m + 0.6) + 0.018 * Math.sin(TAU * 3 * m) * v.motorLoad + 0.009 * Math.sin(TAU * ((i * 9000) / fs + 0.3 * Math.sin(TAU * m))) * v.motorLoad);
      }
      if (v.starter > 0.01) {
        this.starterPhase = (this.starterPhase + ((v.omega / TAU) * 120) / fs) % 1;
        const w = 2 * this.starterPhase - 1;
        eng += v.starter * (0.1 * w + 0.07 * Math.sin(TAU * this.starterPhase * 0.5) + 0.04 * n * Math.abs(w));
      }
      let f = 0;
      if (v.squeal > 0.003) {
        // gomme qui accroche et relâche : une hauteur instable et ses harmoniques
        this.sqJit += (this.noise() * 0.06 - this.sqJit) * 0.002;
        this.sqPhase = (this.sqPhase + (sqf * (1 + this.sqJit * 3)) / fs) % 1;
        const src = 0.5 * (2 * this.sqPhase - 1) + 0.9 * n;
        f += v.squeal * (this.sq[0].run(src) * 0.9 + this.sq[1].run(src) * 0.6 + this.sq[2].run(src) * 0.35);
      }
      if (v.slide > 0.003) f += v.slide * this.slideBand.run(n) * 0.5;
      const rr = this.roadLow[0].run(n) * 1.8 + this.roadLow[1].run(n) * 0.5 * v.rough;
      f += rr * v.road;
      f += this.windBand.run(n) * v.wind * 0.55;
      if (v.flap > 0.003) {
        this.flapPhase += v.wheelHz / fs;
        if (this.flapPhase >= 1) {
          this.flapPhase -= 1;
          this.flapEnv = 1;
        }
        this.flapEnv *= 0.99925;
        f += this.flapLow.run(n * 2.4 + 2.2 * Math.sin(this.flapPhase * TAU * 5)) * this.flapEnv * v.flap * 1.8;
      }
      if (v.grind > 0.003) f += v.grind * (this.grindBand[0].run(n) * 0.9 + this.grindBand[1].run(n) * 1.1 + this.grindBand[2].run(n) * 0.5);
      if (v.hiss > 0.003) f += (n - this.hissLow.run(n)) * v.hiss * 0.3;
      if (v.abs > 0.01) {
        this.absPhase = (this.absPhase + 17 / fs) % 1;
        f += this.absLow.run(this.absPhase < 0.12 ? n * 2 + 1 : 0) * v.abs * 0.5;
      }
      if (v.horn > 0.01) {
        const N = this.notes.length;
        let h = 0;
        if (this.hornStep > 0) {
          // mélodie : une note après l'autre, chacune sur trois trompes
          this.hornTime += 1 / fs;
          const k = Math.floor(this.hornTime / this.hornStep) % N;
          this.horn[0] = (this.horn[0] + this.notes[k] / fs) % 1;
          this.horn[1] = (this.horn[1] + (this.notes[k] * 0.5) / fs) % 1;
          h = Math.tanh(3 * Math.sin(TAU * this.horn[0])) + 0.8 * Math.tanh(3 * Math.sin(TAU * this.horn[1]));
        } else
          for (let q = 0; q < N; q++) {
            this.horn[q] = (this.horn[q] + this.notes[q] / fs) % 1;
            h += Math.tanh(3 * Math.sin(TAU * this.horn[q]));
          }
        f += this.hornLow.run(h / Math.sqrt(N / 2)) * v.horn * 0.2;
      } else this.hornTime = 0;
      for (const h of this.hits) f += this.impact(h) * 0.8;
      f *= 1 - 0.45 * cab;
      const y = (eng * engine + f * fx) * v.near;
      L[i] = Math.tanh(y * 1.1) * 0.82;
    }
    this.hits = this.hits.filter((h) => h.t < 1.95);
    for (let c = 1; c < out.length; c++) out[c].set(L);
    return true;
  }
}

registerProcessor('voix-voiture', Voice);
