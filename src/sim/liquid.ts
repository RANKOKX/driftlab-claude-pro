import { clamp } from './math';

/**
 * Liquide à surface libre dans un réservoir rectangulaire : équations de Saint-Venant (conservation de la masse et de la quantité de
 * mouvement, intégrées sur l'épaisseur) sur une grille décalée. Les vagues, leurs réflexions sur les parois et les zones découvertes
 * résultent du calcul. Le plafond du réservoir agit comme une contre-pression ; les chicanes, comme un frottement.
 */
export class LiquidTank {
  readonly h: Float64Array; // épaisseur au centre des cellules (m)
  private readonly u: Float64Array; // vitesse à la face entre i et i+1
  private readonly w: Float64Array; // vitesse à la face entre j et j+1
  private readonly fx: Float64Array;
  private readonly fz: Float64Array;
  private readonly out: Float64Array;
  readonly dx: number;
  readonly dz: number;
  /** Raideur du plafond (m/s² par m d'excès) : limitée par la stabilité du pas de temps. */
  private readonly roof = 160;
  baffles = 0.12;

  constructor(readonly nx: number, readonly nz: number, readonly lx: number, readonly ly: number, readonly lz: number) {
    const n = nx * nz;
    this.h = new Float64Array(n);
    this.u = new Float64Array(n);
    this.w = new Float64Array(n);
    this.fx = new Float64Array(n);
    this.fz = new Float64Array(n);
    this.out = new Float64Array(n);
    this.dx = lx / nx;
    this.dz = lz / nz;
  }

  get volume(): number {
    let s = 0;
    for (const v of this.h) s += v;
    return s * this.dx * this.dz;
  }

  /** Recale le volume total (m³) sans changer la forme de la surface. */
  setVolume(V: number): void {
    const cur = this.volume;
    if (cur < 1e-9) this.h.fill(V / (this.lx * this.lz));
    else {
      const k = V / cur;
      for (let i = 0; i < this.h.length; i++) this.h[i] *= k;
    }
  }

  /** Ajoute un volume (m³, négatif = prélève) dans la cellule du point (x, z). */
  addAt(x: number, z: number, V: number): void {
    const i = this.cell(x, z);
    this.h[i] = Math.max(0, this.h[i] + V / (this.dx * this.dz));
  }

  private cell(x: number, z: number): number {
    const i = clamp(Math.floor((x + this.lx / 2) / this.dx), 0, this.nx - 1);
    const j = clamp(Math.floor((z + this.lz / 2) / this.dz), 0, this.nz - 1);
    return j * this.nx + i;
  }

  /** Épaisseur interpolée au point (x, z) relatif au centre. */
  depth(x: number, z: number): number {
    const a = clamp((x + this.lx / 2) / this.dx - 0.5, 0, this.nx - 1);
    const b = clamp((z + this.lz / 2) / this.dz - 0.5, 0, this.nz - 1);
    const i = Math.min(Math.floor(a), this.nx - 2);
    const j = Math.min(Math.floor(b), this.nz - 2);
    // extrapolation d'une demi-maille jusqu'aux parois
    const s = clamp((x + this.lx / 2) / this.dx - 0.5 - i, -0.5, 1.5);
    const t = clamp((z + this.lz / 2) / this.dz - 0.5 - j, -0.5, 1.5);
    const k = j * this.nx + i;
    const h = this.h;
    return clamp((h[k] * (1 - s) + h[k + 1] * s) * (1 - t) + (h[k + this.nx] * (1 - s) + h[k + this.nx + 1] * s) * t, 0, this.ly);
  }

  /** @param ax, az accélération apparente horizontale (m/s²) ; `g` : composante qui plaque le liquide au fond. */
  step(dt: number, ax: number, az: number, g: number): void {
    // une onde ne doit pas sauter une maille : dans un réservoir haut et court, elle est suivie en plusieurs sous-pas
    const wave = Math.sqrt(Math.max(this.roof, g) * this.ly) * Math.hypot(1 / this.dx, 1 / this.dz);
    const n = Math.min(6, Math.max(1, Math.ceil((dt * wave) / 0.62)));
    for (let i = 0; i < n; i++) this.flow(dt / n, ax, az, g);
  }

  private flow(dt: number, ax: number, az: number, g: number): void {
    const { nx, nz, h, u, w, fx, fz, out, dx, dz, ly, roof } = this;
    let mean = 0;
    for (const v of h) mean += v;
    mean /= h.length;
    // masse ajoutée d'une nappe épaisse (dispersion) : ω² = g·k·tanh(k·h) au lieu de g·k²·h
    const disp = (L: number): number => {
      const kh = (Math.PI * Math.max(mean, 1e-4)) / L;
      return Math.tanh(kh) / kh;
    };
    const sx = disp(this.lx);
    const sz = disp(this.lz);
    const cx = Math.exp(-2 * this.baffles * Math.sqrt(((Math.PI * g) / this.lx) * Math.tanh((Math.PI * mean) / this.lx)) * dt);
    const cz = Math.exp(-2 * this.baffles * Math.sqrt(((Math.PI * g) / this.lz) * Math.tanh((Math.PI * mean) / this.lz)) * dt);
    const head = (d: number): number => g * d + (d > ly ? roof * (d - ly) : 0); // pression / masse volumique au fond
    out.fill(0);
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (i < nx - 1) {
          u[k] = (u[k] + dt * sx * (ax - (head(h[k + 1]) - head(h[k])) / dx)) * cx;
          const up = u[k] > 0 ? h[k] : h[k + 1];
          fx[k] = (up * u[k] * dt) / dx;
          if (up < 1e-5) u[k] = 0;
          if (fx[k] > 0) out[k] += fx[k];
          else out[k + 1] -= fx[k];
        }
        if (j < nz - 1) {
          const n = k + nx;
          w[k] = (w[k] + dt * sz * (az - (head(h[n]) - head(h[k])) / dz)) * cz;
          const up = w[k] > 0 ? h[k] : h[n];
          fz[k] = (up * w[k] * dt) / dz;
          if (up < 1e-5) w[k] = 0;
          if (fz[k] > 0) out[k] += fz[k];
          else out[n] -= fz[k];
        }
      }
    // une cellule ne peut pas donner plus de liquide qu'elle n'en contient : épaisseur toujours positive, masse conservée
    for (let k = 0; k < h.length; k++) out[k] = out[k] > h[k] ? h[k] / out[k] : 1;
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (i < nx - 1) {
          const f = fx[k] * (fx[k] > 0 ? out[k] : out[k + 1]);
          h[k] -= f;
          h[k + 1] += f;
        }
        if (j < nz - 1) {
          const f = fz[k] * (fz[k] > 0 ? out[k] : out[k + nx]);
          h[k] -= f;
          h[k + nx] += f;
        }
      }
  }

  /** Incline la surface en plan (essais) : pentes dy/dx et dy/dz, volume conservé. */
  tilt(slopeX: number, slopeZ: number): void {
    const V = this.volume;
    const at = (k: number): number => slopeX * (((k % this.nx) + 0.5) * this.dx - this.lx / 2) + slopeZ * ((Math.floor(k / this.nx) + 0.5) * this.dz - this.lz / 2);
    let lo = -2;
    let hi = 2;
    for (let it = 0; it < 40; it++) {
      const m = 0.5 * (lo + hi);
      let s = 0;
      for (let k = 0; k < this.h.length; k++) s += clamp(m + at(k), 0, this.ly);
      if (s * this.dx * this.dz < V) lo = m;
      else hi = m;
    }
    for (let k = 0; k < this.h.length; k++) this.h[k] = clamp(lo + at(k), 0, this.ly);
    this.u.fill(0);
    this.w.fill(0);
  }

  /** Moments de la surface : pentes moyennes (moindres carrés), centre de gravité, fraction de fond mouillée. */
  moments(): { slopeX: number; slopeZ: number; cx: number; cy: number; cz: number; wet: number } {
    let m = 0;
    let sx = 0;
    let sz = 0;
    let sy = 0;
    let xx = 0;
    let zz = 0;
    let wet = 0;
    for (let j = 0; j < this.nz; j++) {
      const z = (j + 0.5) * this.dz - this.lz / 2;
      for (let i = 0; i < this.nx; i++) {
        const x = (i + 0.5) * this.dx - this.lx / 2;
        const d = this.h[j * this.nx + i];
        m += d;
        sx += d * x;
        sz += d * z;
        sy += 0.5 * d * d;
        xx += x * x;
        zz += z * z;
        if (d > 1e-4) wet++;
      }
    }
    if (m < 1e-9) return { slopeX: 0, slopeZ: 0, cx: 0, cy: 0, cz: 0, wet: 0 };
    // pente : là où la surface est libre (ni fond découvert, ni plafond touché) ; à défaut, moindres carrés sur tout le réservoir
    let gx = 0;
    let nx = 0;
    let gz = 0;
    let nz = 0;
    const free = (d: number): boolean => d > 2e-3 && d < this.ly - 5e-4;
    for (let j = 0; j < this.nz; j++)
      for (let i = 0; i < this.nx; i++) {
        const k = j * this.nx + i;
        if (!free(this.h[k])) continue;
        if (i < this.nx - 1 && free(this.h[k + 1])) {
          gx += this.h[k + 1] - this.h[k];
          nx++;
        }
        if (j < this.nz - 1 && free(this.h[k + this.nx])) {
          gz += this.h[k + this.nx] - this.h[k];
          nz++;
        }
      }
    return { slopeX: nx > 4 ? gx / nx / this.dx : sx / xx, slopeZ: nz > 4 ? gz / nz / this.dz : sz / zz, cx: sx / m, cy: sy / m, cz: sz / m, wet: wet / (this.nx * this.nz) };
  }

  still(): void {
    this.u.fill(0);
    this.w.fill(0);
    this.h.fill(this.volume / (this.lx * this.lz));
  }
}
