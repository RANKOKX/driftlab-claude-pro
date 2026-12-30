import { clamp } from '../sim/math';

export type WeatherName = 'clair' | 'nuageux' | 'brume' | 'pluie' | 'orage';
export type Hour = 'matin' | 'jour' | 'soir';

/** Tout ce que le temps qu'il fait change dans l'image, le son et l'adhérence. */
export interface Air0 {
  /** Couverture nuageuse, noirceur des nuages, cirrus (0 à 1). */
  cover: number;
  dark: number;
  cirrus: number;
  /** Poussières dans l'air (1 : montagne, 3 : grande ville l'été). */
  dust: number;
  /** Brume au sol : densité (1/m) et hauteur (m). */
  mist: number;
  height: number;
  /** Pluie (0 à 1 : 25 mm/h), vent au sol (m/s), orage (0 à 1). */
  rain: number;
  wind: number;
  storm: number;
}

export const WEATHERS: Record<WeatherName, Air0> = {
  clair: { cover: 0.36, dark: 0, cirrus: 0.55, dust: 2.8, mist: 0.00006, height: 160, rain: 0, wind: 3, storm: 0 },
  nuageux: { cover: 0.62, dark: 0.35, cirrus: 0.4, dust: 3, mist: 0.0001, height: 200, rain: 0, wind: 6, storm: 0 },
  brume: { cover: 0.42, dark: 0, cirrus: 0.4, dust: 3.4, mist: 0.0165, height: 58, rain: 0, wind: 2, storm: 0 },
  pluie: { cover: 0.97, dark: 0.55, cirrus: 0, dust: 3, mist: 0.0011, height: 420, rain: 0.6, wind: 7, storm: 0 },
  orage: { cover: 1, dark: 1, cirrus: 0, dust: 3, mist: 0.0018, height: 500, rain: 1, wind: 13, storm: 1 },
};

/** Direction du soleil (vers lui) : hauteur et azimut en radians ; la mer est à l'ouest (−x). */
export const HOURS: Record<Hour, [number, number]> = { matin: [0.36, 0.55], jour: [0.66, 2.4], soir: [0.13, 2.86] };

/** Passage progressif d'un temps à l'autre ; l'eau sur la route s'accumule et sèche. */
export class Weather {
  name: WeatherName = 'clair';
  readonly now: Air0 = { ...WEATHERS.clair };
  /** Eau sur la chaussée : 0 sèche, 1 détrempée (1,5 mm). */
  wet = 0;
  /** Éclair en cours (0 à 1) et compte à rebours du tonnerre (s), avec sa force. */
  flash = 0;
  readonly thunder: { in: number; power: number }[] = [];
  private from: Air0 = { ...WEATHERS.clair };
  private k = 1;
  private next = 6;
  private burst: number[] = [];
  private t = 0;

  set(name: WeatherName, instant = false): void {
    if (name === this.name && this.k === 1 && !instant) return;
    this.name = name;
    this.from = { ...this.now };
    this.k = instant ? 1 : 0;
    if (instant) {
      Object.assign(this.now, WEATHERS[name]);
      this.wet = this.now.rain > 0 ? clamp(0.35 + 0.65 * this.now.rain, 0, 1) : 0;
    }
  }
  /** Vrai pendant qu'un temps en remplace un autre. */
  get changing(): boolean {
    return this.k < 1;
  }

  update(dt: number): void {
    this.t += dt;
    if (this.k < 1) {
      this.k = Math.min(1, this.k + dt / 9);
      const s = this.k * this.k * (3 - 2 * this.k);
      const to = WEATHERS[this.name];
      for (const key of Object.keys(to) as (keyof Air0)[]) this.now[key] = this.from[key] + (to[key] - this.from[key]) * s;
    }
    // la pluie mouille en vingt secondes ; la route sèche en une minute et demie, plus vite au vent
    const goal = this.now.rain > 0.02 ? clamp(0.35 + 0.65 * this.now.rain, 0, 1) : 0;
    this.wet += goal > this.wet ? Math.min(goal - this.wet, dt * (0.02 + 0.06 * this.now.rain)) : Math.max(goal - this.wet, -dt * (0.009 + 0.0008 * this.now.wind));
    // éclairs : deux à quatre décharges rapprochées, puis le tonnerre après le trajet du son (340 m/s)
    this.flash *= Math.exp(-dt / 0.07);
    if (this.now.storm > 0.5) {
      this.next -= dt;
      if (this.next <= 0) {
        this.next = 7 + Math.random() * 16;
        const km = 0.6 + Math.random() * 3.4;
        const n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) this.burst.push(this.t + i * (0.05 + Math.random() * 0.11));
        this.power = clamp(1.25 - km * 0.24, 0.3, 1);
        this.thunder.push({ in: km / 0.34, power: this.power });
      }
    }
    while (this.burst.length && this.burst[0] <= this.t) {
      this.burst.shift();
      this.flash = Math.min(1, this.flash + this.power * (0.55 + Math.random() * 0.45));
    }
    for (const b of this.thunder) b.in -= dt;
  }
  private power = 0;
}
