import * as THREE from 'three';
import { clamp } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { FlowLine, type Focus, type System } from './focus';
import { NECK } from './parts/tank';

/** Vitesse de l'essence dans le goulot (m/s) : ralentie, pour qu'on la voie arriver. */
const PACE = 0.75;

/**
 * Plein en cours, vu à travers la mécanique : l'essence entre par la trappe, descend le goulot, tombe en filet dans le réservoir et fait des ronds à la
 * surface. Rien n'est joué d'avance : tout part de la quantité qui entre vraiment dans le réservoir.
 */
export class Filling {
  /** Débit qui entre dans le réservoir (L/s). */
  rate = 0;
  private readonly column: THREE.Mesh<THREE.TubeGeometry>;
  private readonly jet: THREE.Mesh;
  private readonly rings: THREE.Mesh[] = [];
  private readonly flow: FlowLine;
  private readonly end: THREE.Vector3;
  private readonly length: number;
  /** Début et fin de la veine d'essence dans le goulot, de 0 (trappe) à 1 (réservoir). */
  private head = 0;
  private tail = 0;
  private last = NaN;
  private t = 0;

  constructor(private readonly v: Vehicle, path: THREE.CatmullRomCurve3, fuel: THREE.Material, spark: THREE.Material, parent: THREE.Object3D, focus: Focus) {
    const FU: System[] = ['carburant'];
    this.length = path.getLength();
    this.end = path.getPoint(1);
    const add = <G extends THREE.BufferGeometry>(g: G): THREE.Mesh<G> => {
      const m = new THREE.Mesh(g, fuel);
      m.renderOrder = 2;
      parent.add(focus.tag(m, FU, true));
      m.visible = false;
      return m;
    };
    this.column = add(new THREE.TubeGeometry(path, Math.ceil(this.length / 0.015), NECK * 0.74, 10, false));
    this.jet = add(new THREE.CylinderGeometry(0.011, 0.008, 1, 12).translate(0, -0.5, 0));
    for (let i = 0; i < 2; i++) this.rings.push(add(new THREE.TorusGeometry(1, 0.09, 6, 28).rotateX(Math.PI / 2)));
    this.flow = new FlowLine(path, 0.06, NECK * 0.34, spark);
    parent.add(focus.tag(this.flow.mesh, FU, true));
  }

  /** @param shown le réservoir se voit : sinon seule la mesure continue. */
  update(dt: number, shown: boolean): void {
    const { fuel } = this.v;
    if (dt > 0) {
      const into = Number.isNaN(this.last) ? 0 : clamp((fuel.volumeL - this.last) / dt, 0, 12);
      this.rate += (into - this.rate) * (1 - Math.exp(-dt * 5));
      this.last = fuel.volumeL;
    }
    const on = this.rate > 0.1;
    const step = (PACE * dt) / this.length;
    if (on) {
      if (this.tail > 0) this.head = this.tail = 0;
      this.head = Math.min(1, this.head + step);
    } else if (this.head > 0) {
      // pistolet raccroché : ce qui reste dans le goulot finit de descendre
      this.head = Math.min(1, this.head + step);
      if ((this.tail += step) >= 1) this.head = this.tail = 0;
    }
    if (!shown) return;
    const wet = this.head > this.tail;
    this.column.visible = wet;
    this.flow.update(on ? PACE * dt : 0, on && this.head >= 1);
    const pour = wet && this.head >= 1;
    const t = fuel.spec.tank;
    const floor = t.cy - t.ly / 2;
    const level = floor + fuel.depthAt(this.end.x - t.cx, this.end.z - t.cz);
    const drop = this.end.y - level;
    this.jet.visible = pour && drop > 0.004;
    if (wet) {
      const { tubularSegments: n, radialSegments: k } = this.column.geometry.parameters;
      const from = Math.floor(this.tail * n);
      this.column.geometry.setDrawRange(from * k * 6, Math.max(1, Math.ceil(this.head * n) - from) * k * 6);
    }
    if (this.jet.visible) {
      this.jet.position.copy(this.end);
      this.jet.scale.set(1, drop, 1);
    }
    this.t += dt;
    this.rings.forEach((r, i) => {
      const u = (this.t * 1.4 + i / this.rings.length) % 1;
      r.visible = pour;
      r.position.set(this.end.x, Math.min(level, t.cy + t.ly / 2 - 0.004) + 0.002, this.end.z);
      r.scale.setScalar(0.012 + 0.055 * u);
      r.scale.y = 0.03 * (1 - u) + 0.002;
    });
  }
}
