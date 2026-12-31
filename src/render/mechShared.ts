import * as THREE from 'three';
import { TAU, clamp, smoothstep, wrap } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { ARROWS, type System } from './focus';

/**
 * Horloge d'affichage : à 850 tr/min le vilebrequin fait déjà 85° par image, l'œil ne verrait que du scintillement. En vue technique,
 * TOUTES les pièces tournantes liées au moteur sont donc affichées avec le même facteur de ralenti (k), affiché à l'écran.
 * Rapports de transmission, phases et engrènements restent exacts ; les vitesses viennent de la simulation.
 */
export class VisualClock {
  psi = 0; // angle de cycle moteur 0..4π
  dPsi = 0;
  input = 0;
  counter = 0;
  prop = 0;
  carrier = 0;
  left = 0;
  right = 0;
  spider = 0;
  pinion = 0;
  alternator = 0;
  readonly gears: number[] = [];
  /** Roues et couronne avant, rotors électriques (un angle par moteur, dans l'ordre du calculateur), second arbre d'une boîte à double embrayage. */
  frontLeft = 0;
  frontRight = 0;
  carrierF = 0;
  readonly rotors: number[] = [];
  readonly fields: number[] = [];
  next = 0;
  /** Temps d'affichage écoulé depuis l'image précédente (s, déjà ralenti). */
  h = 0;
  k = 1;

  /** @param dt temps simulé écoulé (s) ; `rate` = temps simulé / temps réel ; `slow` = limiter la vitesse visible. */
  update(v: Vehicle, dt: number, rate: number, slow: boolean): void {
    const e = v.engine;
    const gb = v.gearbox;
    const wL = v.corners[2].omega;
    const wR = v.corners[3].omega;
    const wC = v.shafts.carrier;
    const wP = gb.finalRatio * wC;
    let ref = Math.max(Math.abs(e.omega), Math.abs(v.inputOmega), Math.abs(wP) * 0.8);
    if (v.power) for (const u of v.power.units) for (const m of u.motors) ref = Math.max(ref, Math.abs(m.omega));
    ref *= rate;
    const target = slow ? Math.min(1, (4 + 4 * clamp(e.rpm / 7500, 0, 1)) / Math.max(ref, 1e-3)) : 1;
    this.k += (target - this.k) * (rate > 0 ? 1 - Math.exp(-dt / rate / 0.2) : 0);
    const h = (this.h = dt * this.k);
    this.dPsi = e.omega * h;
    this.psi = wrap(this.psi + this.dPsi, 2 * TAU);
    const di = v.inputOmega * h;
    const [a, b] = gb.spec.inputStage;
    this.input = wrap(this.input + di, TAU);
    this.counter = wrap(this.counter + (di * a) / b, TAU);
    this.prop = wrap(this.prop + wP * h, TAU);
    this.carrier = wrap(this.carrier + wC * h, TAU);
    this.left = wrap(this.left + wL * h, TAU);
    this.right = wrap(this.right + wR * h, TAU);
    this.spider = wrap(this.spider + 0.5 * (wL - wR) * h, TAU);
    this.pinion = wrap(this.pinion + e.omega * 12 * h, TAU);
    this.alternator = wrap(this.alternator + e.omega * v.electrical.spec.alternator.ratio * h, TAU);
    this.frontLeft = wrap(this.frontLeft + v.corners[0].omega * h, TAU);
    this.frontRight = wrap(this.frontRight + v.corners[1].omega * h, TAU);
    this.carrierF = wrap(this.carrierF + (v.axleF?.carrier ?? 0) * h, TAU);
    this.next = wrap(this.next + (gb.nextTotal ? wC * gb.nextTotal : 0) * h, TAU);
    if (v.power) {
      let i = 0;
      for (const u of v.power.units) for (const m of u.motors) {
        this.rotors[i] = wrap((this.rotors[i] ?? 0) + m.omega * h, TAU);
        this.fields[i] = wrap((this.fields[i] ?? 0) + (m.omega * m.poles + m.slip) * h, TAU);
        i++;
      }
    }
    for (let i = 0; i < gb.gearCount; i++) this.gears[i] = wrap((this.gears[i] ?? 0) + di / gb.forward[i], TAU);
  }
}

export type Stroke = 'admission' | 'compression' | 'combustion' | 'échappement';
/** Temps du cycle à la phase φ (°, 0 = PMH d'allumage). */
export const strokeAt = (deg: number): Stroke => (deg < 180 ? 'combustion' : deg < 360 ? 'échappement' : deg < 540 ? 'admission' : 'compression');

export interface Label {
  title: string;
  tabs: System[];
  /** Système ouvert au clic (vue d'ensemble). */
  goto?: System;
  at: THREE.Vector3 | (() => THREE.Vector3);
  value: (v: Vehicle) => string;
  /** Cadrage du zoom au clic (azimut, élévation, distance) ; par défaut, celui du système, rapproché. */
  zoom?: [az: number, el: number, dist: number];
}

/** Flèche d'effort : tige et pointe, longueur ajustée à chaque image. */
export class Arrow {
  readonly group = new THREE.Group();
  private readonly shaft: THREE.Mesh;
  private readonly tip: THREE.Mesh;
  private readonly head: number;
  private static readonly Y = new THREE.Vector3(0, 1, 0);
  private readonly d = new THREE.Vector3();

  constructor(mat: THREE.Material, r: number) {
    this.head = r * 5;
    this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 14).translate(0, 0.5, 0), mat);
    this.tip = new THREE.Mesh(new THREE.ConeGeometry(r * 2.5, r * 5, 18).translate(0, r * 2.5, 0), mat);
    this.group.add(this.shaft, this.tip);
  }

  /** Pointe en (x, y, z) si la flèche appuie (dy < 0), départ en (x, y, z) sinon ; `len` = 0 : cachée. */
  set(x: number, y: number, z: number, dx: number, dy: number, dz: number, len: number): void {
    const on = ARROWS.on && len > 0.004 && !this.shaft.userData.off;
    this.shaft.visible = this.tip.visible = on;
    if (!on) return;
    this.group.quaternion.setFromUnitVectors(Arrow.Y, this.d.set(dx, dy, dz));
    const back = dy < 0 ? len : 0;
    this.group.position.set(x - dx * back, y - dy * back, z - dz * back);
    const h = Math.min(this.head, len * 0.6);
    this.tip.scale.setScalar(h / this.head);
    this.shaft.scale.y = Math.max(len - h, 1e-3);
    this.tip.position.y = len - h;
  }
}

/** Flèche courbe autour d'un arbre : sa longueur suit le couple, son sens aussi. */
export class TorqueArc {
  readonly group = new THREE.Group();
  private readonly tube: THREE.Mesh;
  private readonly tip: THREE.Mesh;
  private readonly N = 60;

  constructor(mat: THREE.Material, private readonly R: number, private readonly wheel: boolean) {
    const at = (u: number): THREE.Vector3 => this.point(u);
    class Arc extends THREE.Curve<THREE.Vector3> {
      constructor() {
        super();
      }
      getPoint(u: number, target = new THREE.Vector3()): THREE.Vector3 {
        return target.copy(at(u));
      }
    }
    const r = R * 0.06 + 0.003;
    this.tube = new THREE.Mesh(new THREE.TubeGeometry(new Arc(), this.N, r, 8, false), mat);
    this.tip = new THREE.Mesh(new THREE.ConeGeometry(r * 2.6, r * 5.5, 16).translate(0, r * 2, 0), mat);
    this.group.add(this.tube, this.tip);
  }

  /** Point à la fraction u du tour (300°), dans le sens de marche : arbre longitudinal (axe X) ou roue (axe Z). */
  private point(u: number): THREE.Vector3 {
    const a = u * 5.2;
    return this.wheel ? new THREE.Vector3(this.R * Math.sin(a), this.R * Math.cos(a), 0) : new THREE.Vector3(0, this.R * Math.cos(a), -this.R * Math.sin(a));
  }

  set(f: number): void {
    const on = ARROWS.on && Math.abs(f) > 0.015 && !this.tube.userData.off;
    this.tube.visible = this.tip.visible = on;
    if (!on) return;
    const u = clamp(Math.abs(f), 0.05, 0.98);
    this.tube.geometry.setDrawRange(0, Math.max(1, Math.round(u * this.N)) * 48);
    const p = this.point(u);
    const q = this.point(u - 0.01);
    this.tip.position.copy(p);
    this.tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().sub(q).normalize());
    if (this.wheel) this.group.scale.x = Math.sign(f);
    else this.group.scale.z = Math.sign(f);
  }
}

/** Couleur d'un gaz qui rayonne, selon sa température (K). */
export function flameColor(T: number, out: THREE.Color): THREE.Color {
  return out.copy(C_EX).lerp(C_HOT, smoothstep(800, 1500, T)).lerp(C_WHITE, 0.75 * smoothstep(1500, 2700, T));
}

export const C_IN = new THREE.Color(0x3d8df0);
export const C_COMP = new THREE.Color(0x22b98a);
const C_HOT = new THREE.Color(0xff5a12);
const C_WHITE = new THREE.Color(0xfff0b8);
export const C_EX = new THREE.Color(0x8d8178);


/** Ce que le reste du jeu attend d'une mécanique dessinée, qu'elle soit celle de la voiture d'origine ou d'une voiture du garage. */
export interface MechView {
  /** À appeler à la place de `update` quand la caisse cache tout : seul le levier bouge. */
  idle(dt: number, rate: number): void;
  readonly clock: VisualClock;
  /** Groupe qui porte le moteur (il bascule sur ses supports). */
  readonly engine: THREE.Group;
  readonly labels: Label[];
  readonly onBody: THREE.BufferGeometry[];
  readonly carried: { g: THREE.Object3D; p: THREE.Vector3 }[];
  /** Pièces visibles de l'extérieur, caisse fermée (sorties d'échappement). */
  readonly outer: THREE.Object3D[];
  /** Bouts des tuyaux d'échappement (repère châssis). */
  readonly tips: [number, number, number][];
  readonly shift: { col: number; row: number };
  readonly hoseStart: THREE.Vector3[];
  readonly hoseMaterials: THREE.Material[];
  /** Cardan intérieur du demi-arbre de la roue i (repère châssis) et son angle d'affichage. */
  joint(i: number): THREE.Vector3;
  wheelAngle(i: number): number;
  /** Points où se raccordent câbles, durites et tringles (repère châssis) ; `null` : la pièce n'existe pas sur cette voiture. */
  readonly ports: {
    throttle: THREE.Vector3 | null;
    /** Plan de la butée d'embrayage. */
    clutch: THREE.Vector3 | null;
    coolant: [THREE.Vector3, THREE.Vector3] | null;
    block: THREE.Vector3;
    sump: THREE.Vector3;
  };
  update(dt: number, rate: number, slow: boolean): void;
}
