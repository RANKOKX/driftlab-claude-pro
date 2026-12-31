import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { clamp, smoothstep } from '../sim/math';
import { SURFACES } from '../sim/surfaces';
import { Field, type FxHost } from './fuelFx';

const NONE = [0, 0, 0, 0];
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

/** Fumée de gomme, débris de pneu, gaz d'échappement, fumée et étincelles de freins, fumée d'embrayage. Lecture seule de la simulation. */
/** Fumée noire d'un diesel (0..1) : trop de gazole pour l'air disponible. */
const clampSoot = (v: Vehicle): number => (v.engine.fuelFlowKgs > 0 ? Math.max(0, Math.min(1, (1.55 - v.engine.lambda) / 0.45)) : 0);

export class DriveFx {
  /** Sorties d'échappement de la voiture en cours (repère châssis). */
  tips: [number, number, number][] = [];
  /** Teinte de la fumée des pneus ('' : naturelle). */
  smokeTint = '';
  private readonly tint = new THREE.Color();
  private pop = 0;
  private was2 = 0;
  readonly group = new THREE.Group();
  private readonly smoke: Field;
  private readonly bits: Field;
  private readonly sparks: Field;
  /** Eau soulevée par les roues sur route mouillée. */
  private readonly spray: Field;
  private readonly acc = [0, 0, 0, 0];
  private readonly hot = [0, 0, 0, 0];
  private readonly rim = [0, 0, 0, 0];
  private readonly dust = [0, 0, 0, 0];
  private readonly was = [1, 1, 1, 1];
  /** Réglages du menu : quantité de fumée (0 = aucune) et étincelles. */
  density = 1;
  sparksOn = true;
  private bitAcc = 0;
  private exhAcc = 0;
  private clutchAcc = 0;
  private steamAcc = 0;
  private grindAcc = 0;
  private readonly t = new THREE.Vector3();

  constructor(private readonly viewportHeight: () => number, host: FxHost) {
    this.smoke = new Field(host, 'fumee', 1500, 128, 3.4);
    this.bits = new Field(host, 'debris', 260, 16, 1);
    this.sparks = new Field(host, 'feu', 420, 48, 2);
    this.spray = new Field(host, 'fumee', 500, 64, 2.2);
    this.group.add(this.smoke.group, this.bits.group, this.sparks.group, this.spray.group);
  }

  /** @param bangs par roue : éclatement (1) ou lambeau qui se détache (0,35) depuis la dernière image. */
  update(dt: number, v: Vehicle, camera: THREE.PerspectiveCamera, bangs: readonly number[] = NONE): void {
    if (this.smokeTint) this.tint.set(this.smokeTint);
    const scale = this.viewportHeight() / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const ground = Math.min(...v.corners.map((c) => (c.inContact ? c.contact.y : v.ch.pos.y - 0.5)));
    this.smoke.group.visible = this.density > 0;
    this.sparks.group.visible = this.sparksOn;
    const speed = Math.abs(v.speed);
    // radiateur percé ou eau qui bout : vapeur blanche à l'avant, gouttes au sol
    const cool = v.cooling;
    if ((cool.leak > 0.004 || cool.boiling) && cool.volume > 0.05 && cool.water > 60) {
      this.steamAcc = Math.min(this.steamAcc + dt * (8 + 60 * Math.min(cool.leak, 0.3)), 5);
      while (this.steamAcc >= 1) {
        this.steamAcc -= 1;
        const nose = v.plan.at(1.7, 0.2, 0);
        this.t.set(nose[0] + rnd(-0.12, 0.12), nose[1], rnd(-0.32, 0.32)).applyQuaternion(v.ch.quat).add(v.ch.pos);
        this.smoke.emit({ x: this.t.x, y: this.t.y, z: this.t.z, vx: v.ch.vel.x * 0.5 + rnd(-0.3, 0.3), vy: rnd(0.8, 1.7), vz: v.ch.vel.z * 0.5 + rnd(-0.3, 0.3), life: rnd(1.2, 2.6), s0: rnd(0.1, 0.18), s1: rnd(0.9, 1.7), c0: [0.95, 0.96, 0.98], c1: [0.9, 0.92, 0.95], a0: 0.34, drag: 1, gravity: -0.6 });
      }
    }
    // tôle qui racle : étincelles au point le plus appuyé
    if (v.crash.total > 3000 && v.ch.vel.length() > 3) {
      this.grindAcc = Math.min(this.grindAcc + dt * Math.min(v.crash.total / 250, 500), 24);
      const F = v.crash.force;
      let m = 0;
      for (let i = 1; i < F.length; i++) if (F[i] > F[m]) m = i;
      const p = v.crash.nodes[m].p;
      while (this.grindAcc >= 1) {
        this.grindAcc -= 1;
        this.t.set(p.x + v.crash.u[3 * m] + rnd(-0.1, 0.1), p.y + v.crash.u[3 * m + 1] + rnd(-0.12, 0.12), p.z + v.crash.u[3 * m + 2] + rnd(-0.12, 0.12)).applyQuaternion(v.ch.quat).add(v.ch.pos);
        this.sparks.emit({ x: this.t.x, y: Math.max(this.t.y, 0.03), z: this.t.z, vx: v.ch.vel.x * 0.7 + rnd(-2.5, 2.5), vy: rnd(0.2, 3), vz: v.ch.vel.z * 0.7 + rnd(-2.5, 2.5), life: rnd(0.2, 0.6), s0: 0.03, s1: 0.008, c0: [1, 0.88, 0.5], c1: [1, 0.35, 0.05], a0: 1, gravity: 9.81, drag: 0.4 });
      }
    }
    const vel = v.ch.vel;
    v.corners.forEach((c, i) => {
      const tire = v.tires[i];
      if (c.inContact) {
        // la gomme fume quand la température de contact dépasse ~130 °C ; le débit suit la puissance de frottement
        const vapor = smoothstep(115, 235, tire.flashC) * smoothstep(4000, 32000, tire.slipPower);
        const rate = this.density * vapor * (28 + 42 * clamp(tire.slipPower / 60000, 0, 1));
        this.acc[i] = Math.min(this.acc[i] + rate * dt, 6);
        // la fumée part dans le sens où la bande de roulement balaie le sol
        const rw = c.omega * c.reff;
        const fx = -c.axleDir.z;
        const fz = c.axleDir.x;
        const along = vel.x * fx + vel.z * fz;
        const throwV = clamp((along - rw) * 0.22, -5, 5);
        while (this.acc[i] >= 1) {
          this.acc[i] -= 1;
          const side = rnd(-0.5, 0.5) * c.axle.tire.width;
          const dense = 0.16 + 0.3 * vapor;
          this.smoke.emit({
            x: c.contact.x + c.axleDir.x * side + rnd(-0.08, 0.08),
            y: c.contact.y + rnd(0.05, 0.16),
            z: c.contact.z + c.axleDir.z * side + rnd(-0.08, 0.08),
            vx: vel.x * 0.32 + fx * throwV + rnd(-0.5, 0.5),
            vy: rnd(0.25, 0.9),
            vz: vel.z * 0.32 + fz * throwV + rnd(-0.5, 0.5),
            life: rnd(1.6, 3.6),
            s0: rnd(0.28, 0.42),
            s1: rnd(2.0, 3.8),
            c0: this.smokeTint ? [this.tint.r * 0.92, this.tint.g * 0.92, this.tint.b * 0.92] : [0.86, 0.87, 0.9],
            c1: this.smokeTint ? [0.12 + this.tint.r * 0.76, 0.12 + this.tint.g * 0.76, 0.12 + this.tint.b * 0.76] : [0.74, 0.76, 0.8],
            a0: dense,
            drag: 1.15,
            gravity: -0.12,
          });
        }
        // miettes de gomme arrachées
        this.bitAcc += smoothstep(12000, 60000, tire.slipPower) * 26 * dt;
        while (this.bitAcc >= 1) {
          this.bitAcc -= 1;
          this.bits.emit({ x: c.contact.x, y: c.contact.y + 0.03, z: c.contact.z, vx: vel.x * 0.4 + fx * throwV * 1.6 + rnd(-1.2, 1.2), vy: rnd(0.6, 2.6), vz: vel.z * 0.4 + fz * throwV * 1.6 + rnd(-1.2, 1.2), life: rnd(0.35, 0.8), s0: 0.028, s1: 0.02, c0: [0.03, 0.03, 0.03], c1: [0.05, 0.05, 0.05], a0: 1, gravity: 9.81, drag: 0.5 });
        }
      }
      this.tyreFx(dt, v, i, bangs[i]);
      if (c.inContact && tire.film > 0.1 && this.density > 0) this.wash(dt, i, c.contact.x, c.contact.y, c.contact.z, vel.x, vel.z, Math.min(1, 0.55 * tire.film + 0.12 * c.water), speed + 0.6 * c.slipSpeed);
      // freins très chauds : fumée de garniture et étincelles en freinant
      const t = c.temp;
      if (t > 500 && c.inContact) {
        this.hot[i] += clamp((t - 500) / 300, 0, 1) * 18 * dt;
        while (this.hot[i] >= 1) {
          this.hot[i] -= 1;
          this.smoke.emit({ x: c.hub.x, y: c.hub.y + 0.15, z: c.hub.z, vx: vel.x * 0.5 + rnd(-0.2, 0.2), vy: rnd(0.4, 1.0), vz: vel.z * 0.5 + rnd(-0.2, 0.2), life: rnd(0.8, 1.6), s0: 0.12, s1: 0.8, c0: [0.35, 0.33, 0.3], c1: [0.55, 0.55, 0.55], a0: 0.4, drag: 1 });
          if (t > 600 && v.brakeEff > 0.3 && speed > 8 && Math.random() < 0.5)
            this.sparks.emit({ x: c.hub.x, y: c.hub.y - 0.15, z: c.hub.z, vx: vel.x * 0.6 + rnd(-1, 1), vy: rnd(-0.5, 1.2), vz: vel.z * 0.6 + rnd(-1, 1), life: rnd(0.15, 0.4), s0: 0.035, s1: 0.01, c0: [1, 0.85, 0.4], c1: [1, 0.35, 0.05], a0: 1, gravity: 9.81, drag: 0.6 });
        }
      }
    });
    this.flames(dt, v, vel);
    // échappement : légère vapeur moteur tournant, proportionnelle au débit d'air réel
    const e = v.engine;
    if (e.running && this.tips.length) {
      // diesel qui pousse : un peu de suie, qui s'efface dès que le turbo suit
      const soot = v.spec.engine.diesel ? clampSoot(v) : 0;
      this.exhAcc += (4 + e.airFlowKgs * 160) * dt;
      while (this.exhAcc >= 1) {
        this.exhAcc -= 1;
        const tip = this.tips[Math.floor(Math.random() * this.tips.length)];
        const p = this.t.set(tip[0] - 0.03, tip[1], tip[2]).applyQuaternion(v.ch.quat).add(v.ch.pos);
        const out = 1.2 + e.airFlowKgs * 60;
        this.smoke.emit({ x: p.x, y: p.y, z: p.z, vx: vel.x - v.ch.fwd.x * out + rnd(-0.1, 0.1), vy: rnd(0.05, 0.35), vz: vel.z - v.ch.fwd.z * out + rnd(-0.1, 0.1), life: rnd(0.5, 1.1), s0: 0.07, s1: rnd(0.4, 0.75), c0: [0.72 - 0.6 * soot, 0.74 - 0.62 * soot, 0.78 - 0.66 * soot], c1: [0.8 - 0.45 * soot, 0.82 - 0.47 * soot, 0.85 - 0.5 * soot], a0: 0.1 + 0.3 * soot, drag: 2.2 });
      }
    }
    // embrayage qui brûle : fumée sous la cloche
    const burn = smoothstep(300, 480, v.clutch.liningC);
    if (burn > 0) {
      this.clutchAcc += burn * 22 * dt;
      while (this.clutchAcc >= 1) {
        this.clutchAcc -= 1;
        const L = v.spec.layout;
        const p = this.t.set(L ? (L.kind === 'transversal' ? L.crank[0] : L.flywheel) : 0.78, L ? 0.04 - v.plan.reach.low : -0.36, rnd(-0.15, 0.15)).applyQuaternion(v.ch.quat).add(v.ch.pos);
        this.smoke.emit({ x: p.x, y: p.y, z: p.z, vx: vel.x * 0.6 + rnd(-0.6, 0.6), vy: rnd(0.2, 0.8), vz: vel.z * 0.6 + rnd(-0.9, 0.9), life: rnd(1, 2.2), s0: 0.16, s1: 1.2, c0: [0.5, 0.48, 0.44], c1: [0.62, 0.62, 0.62], a0: 0.4, drag: 1.2 });
      }
    }
    for (const s of [this.smoke, this.bits, this.sparks, this.spray]) s.update(dt, scale, ground, camera);
  }

  /** Claquements demandés au lâcher de pédale (0 à 1), et retours de flamme : bleus sous protoxyde, orange en rétrogradant. */
  pops = 0;
  /** Prévenu à chaque claquement (son). */
  onPop: (power: number) => void = () => undefined;
  private flames(dt: number, v: Vehicle, vel: THREE.Vector3): void {
    const e = v.engine;
    const hot = e.running && e.rpm > 0.45 * v.spec.engine.limiterRpm;
    if (this.was2 > 0.55 && v.throttleEff < 0.12 && hot && this.pops > 0) this.pop = 0.35 + 0.5 * this.pops;
    this.was2 += (v.throttleEff - this.was2) * (1 - Math.exp(-dt / 0.12));
    this.pop = Math.max(0, this.pop - dt);
    const burst = this.pop > 0 && Math.random() < dt * 26 * this.pops;
    if (burst) this.onPop(this.pops);
    if (!burst && !v.nitroOn) return;
    if (v.nitroOn && Math.random() > dt * 90) return;
    for (const tip of this.tips) {
      const p = this.t.set(tip[0] - 0.05, tip[1], tip[2]).applyQuaternion(v.ch.quat).add(v.ch.pos);
      for (let k = 0; k < (burst ? 5 : 3); k++) {
        const out = rnd(3, 8);
        const c: [number, number, number] = v.nitroOn ? [0.35, 0.6, 1] : [1, 0.62, 0.2];
        this.sparks.emit({ x: p.x, y: p.y, z: p.z, vx: vel.x - v.ch.fwd.x * out + rnd(-0.3, 0.3), vy: vel.y + rnd(-0.2, 0.4), vz: vel.z - v.ch.fwd.z * out + rnd(-0.3, 0.3), life: rnd(0.04, 0.1), s0: rnd(0.07, 0.13), s1: 0.02, c0: c, c1: v.nitroOn ? [0.1, 0.2, 1] : [1, 0.2, 0.02], a0: 1, drag: 3 });
      }
    }
  }

  /** Brouillard d'eau derrière une roue. @param film eau soulevée (0 à 1), @param speed vitesse (m/s). */
  private wash(dt: number, i: number, x: number, y: number, z: number, vx: number, vz: number, film: number, speed: number): void {
    const k = film * smoothstep(6, 32, speed);
    if (k <= 0) return;
    this.wet[i] = Math.min(this.wet[i] + dt * (14 + 46 * k) * k, 5);
    while (this.wet[i] >= 1) {
      this.wet[i] -= 1;
      this.spray.emit({ x: x + rnd(-0.12, 0.12), y: y + rnd(0.05, 0.35), z: z + rnd(-0.12, 0.12), vx: vx * rnd(0.45, 0.75) + rnd(-0.9, 0.9), vy: rnd(0.8, 2.6) * (0.5 + k), vz: vz * rnd(0.45, 0.75) + rnd(-0.9, 0.9), life: rnd(0.5, 1.3), s0: rnd(0.18, 0.3), s1: rnd(1.1, 2.4), c0: [0.86, 0.89, 0.92], c1: [0.84, 0.87, 0.9], a0: 0.05 + 0.13 * k, drag: 1.5, gravity: 1.6 });
    }
  }
  private readonly wet: number[] = new Array<number>(16).fill(0);

  /** Les autres voitures soulèvent aussi l'eau : trois ou quatre des plus proches suffisent. */
  traffic(dt: number, cars: readonly { x: number; y: number; z: number; q: THREE.Quaternion; v: number; hit: boolean }[], wet: number, eye: THREE.Vector3): void {
    if (wet < 0.15) return;
    let n = 0;
    for (const c of cars) {
      if (n >= 6 || c.hit || c.v < 7 || Math.hypot(c.x - eye.x, c.z - eye.z) > 65) continue;
      this.t.set(1, 0, 0).applyQuaternion(c.q);
      this.wash(dt, 4 + n++, c.x - this.t.x * 1.6, c.y, c.z - this.t.z * 1.6, this.t.x * c.v, this.t.z * c.v, wet, c.v * 1.2);
    }
  }

  /** Éclatement, gomme qui part en morceaux, jante qui racle, poussière et éclaboussures des sols meubles. */
  private tyreFx(dt: number, v: Vehicle, i: number, bang: number): void {
    const c = v.corners[i];
    const tire = v.tires[i];
    const vel = v.ch.vel;
    const speed = vel.length();
    const at = c.inContact ? c.contact : c.hub;
    const chunk = (n: number, size: number): void => {
      for (let k = 0; k < n; k++) this.bits.emit({ x: at.x, y: at.y + rnd(0.03, 0.2), z: at.z, vx: vel.x * rnd(0.2, 0.8) + rnd(-3, 3), vy: rnd(0.8, 4.5), vz: vel.z * rnd(0.2, 0.8) + rnd(-3, 3), life: rnd(0.9, 1.9), s0: size * rnd(0.6, 1.4), s1: size * 0.8, c0: [0.03, 0.03, 0.035], c1: [0.05, 0.05, 0.05], a0: 1, gravity: 9.81, drag: 0.35 });
    };
    if (bang > 0) {
      const n = Math.round(26 * bang * Math.max(this.density, 0.3));
      for (let k = 0; k < n; k++) {
        const a = rnd(0, 6.283);
        const s = rnd(1, 5) * bang;
        this.smoke.emit({ x: at.x, y: at.y + rnd(0.04, 0.3), z: at.z, vx: vel.x * 0.5 + Math.cos(a) * s, vy: rnd(0.2, 1.8), vz: vel.z * 0.5 + Math.sin(a) * s, life: rnd(0.7, 1.8), s0: rnd(0.12, 0.3), s1: rnd(0.9, 1.9), c0: [0.88, 0.88, 0.88], c1: [0.72, 0.73, 0.75], a0: 0.5, drag: 2.4 });
      }
      chunk(Math.round(16 * bang), 0.07);
    }
    // la carcasse se déchire : morceaux de gomme projetés en continu
    const torn = this.was[i] - tire.carcass;
    this.was[i] = tire.carcass;
    if (torn > 0 && torn < 0.2) chunk(Math.min(6, Math.floor(torn * 260 + Math.random())), 0.055);
    // métal sur la route : jante nue, jante qui touche à travers le pneu à plat, ou moyeu qui traîne
    const load = c.lost ? (v.ch.pos.y < 1.2 ? 5000 : 0) : c.inContact && tire.carcass < 0.45 ? c.fn : tire.flat ? c.rimForce * 0.25 : 0;
    const slide = c.lost ? speed : Math.max(c.slipSpeed, speed * 0.25);
    if (load > 200 && speed > 1.5) {
      this.rim[i] = Math.min(this.rim[i] + dt * Math.min((load * slide) / 60, 420), 20);
      while (this.rim[i] >= 1) {
        this.rim[i] -= 1;
        this.sparks.emit({ x: at.x + rnd(-0.06, 0.06), y: c.lost ? at.y - 0.17 : at.y + 0.02, z: at.z + rnd(-0.12, 0.12), vx: vel.x * rnd(0.3, 0.9) + rnd(-2, 2), vy: rnd(0.3, 3.4), vz: vel.z * rnd(0.3, 0.9) + rnd(-2, 2), life: rnd(0.25, 0.8), s0: rnd(0.02, 0.045), s1: 0.008, c0: [1, 0.86, 0.45], c1: [1, 0.3, 0.05], a0: 1, gravity: 9.81, drag: 0.35 });
      }
    }
    // sols meubles : poussière ou gerbes d'eau derrière la roue
    if (!c.inContact) return;
    const g = SURFACES[c.surface];
    const wet = c.surface === 'eau';
    const lift = (g.dust * smoothstep(2, 16, speed + 1.5 * c.slipSpeed) + (wet ? smoothstep(2, 10, speed) : 0)) * this.density;
    if (lift <= 0) return;
    this.dust[i] = Math.min(this.dust[i] + dt * lift * (wet ? 60 : 32), 6);
    while (this.dust[i] >= 1) {
      this.dust[i] -= 1;
      this.smoke.emit({ x: at.x + rnd(-0.1, 0.1), y: at.y + 0.06, z: at.z + rnd(-0.12, 0.12), vx: vel.x * 0.35 + rnd(-0.8, 0.8), vy: wet ? rnd(1, 3.2) : rnd(0.3, 1.3), vz: vel.z * 0.35 + rnd(-0.8, 0.8), life: wet ? rnd(0.4, 0.8) : rnd(1.2, 3), s0: rnd(0.15, 0.3), s1: wet ? 0.8 : rnd(1.6, 3.2), c0: g.color, c1: g.color, a0: wet ? 0.4 : 0.3, drag: 1.2, gravity: wet ? 9.81 : 0.05 });
    }
  }

  reset(): void {
    this.was.fill(1);
    this.smoke.clear();
    this.bits.clear();
    this.sparks.clear();
    this.spray.clear();
  }
}
