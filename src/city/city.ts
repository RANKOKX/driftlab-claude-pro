import * as THREE from 'three';
import type { PhysicsWorld } from '../sim/world';
import type { Vehicle } from '../sim/vehicle';
import { CityShadow } from '../render/cityShadow';
import { buildBuildings, buildSigns } from './buildings';
import { animateMachines, buildFixtures, buildMachines, type Machines } from './fixtures';
import { kitMaterial } from './kit';
import { planCity, SEA_Y, type CityPlan, type Place } from './layout';
import { Life } from './life';
import { facadeMaterial, groundMaterial, seaMaterial, signMaterial, type CityUniforms } from './materials';
import { buildCityPhysics } from './physics';
import { Soup } from './soup';
import { buildStreets } from './streets';

/** La ville : un seul plan, dessiné et posé dans le moteur physique. */
export class City {
  readonly group = new THREE.Group();
  readonly plan: CityPlan = planCity();
  readonly uniforms: CityUniforms = { uNight: { value: 0 }, uDim: { value: 0 }, uTime: { value: 0 }, uRooms: { value: 1 } };
  readonly life: Life;
  readonly shadow: CityShadow;
  /** Portée des objets, d'après le réglage de distance. */
  scale = 1;
  private readonly signs: THREE.MeshStandardMaterial;
  private readonly machines: Machines;
  private readonly look = new THREE.Vector3();

  constructor(private readonly physics: PhysicsWorld, renderer: THREE.WebGLRenderer, sun: THREE.Vector3, textureSize = 1024) {
    const aniso = renderer.capabilities.getMaxAnisotropy();
    buildCityPhysics(physics, this.plan);
    const facade = facadeMaterial(this.uniforms, aniso);
    const ground = groundMaterial(this.uniforms, aniso, textureSize);
    const solid = buildBuildings(this.plan);
    const streets = buildStreets(this.plan, solid);
    buildFixtures(this.plan, solid);
    const { board, frame } = buildSigns(this.plan);
    const casters: THREE.BufferGeometry[] = [];
    for (const m of streets.meshes(ground, (q) => (q.receiveShadow = true))) (this.group.add(m), casters.push(m.geometry));
    for (const m of solid.meshes(facade, (q) => (q.receiveShadow = true))) (this.group.add(m), casters.push(m.geometry));
    this.signs = signMaterial(aniso);
    const add = (s: Soup, mat: THREE.Material): void => {
      const m = new THREE.Mesh(s.build(), mat);
      m.matrixAutoUpdate = false;
      this.group.add(m);
      casters.push(m.geometry);
    };
    add(board, this.signs);
    add(frame, facade);
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(6000, 12000).rotateX(-Math.PI / 2).translate(-575 - 3000, SEA_Y, 0), seaMaterial(this.uniforms));
    sea.matrixAutoUpdate = false;
    this.group.add(sea);
    // assise sous les sols : bouche les coutures d'un pixel entre deux morceaux
    const base = new THREE.MeshBasicMaterial({ color: 0x5c5a55, polygonOffset: true, polygonOffsetFactor: 6, polygonOffsetUnits: 60 });
    for (const [x0, x1, z0, z1] of [[-574, 612, -1231, -237], [-599, 612, -236, 990], [668, 2400, -1231, 990], [612, 668, 152, 990]]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, -0.12, (z0 + z1) / 2), base);
      m.matrixAutoUpdate = false;
      this.group.add(m);
    }
    this.life = new Life(this.plan, physics, this.uniforms);
    this.machines = buildMachines(this.plan, kitMaterial(this.uniforms));
    this.group.add(this.life.group, this.machines.beams!, this.machines.wheel);

    this.shadow = new CityShadow(renderer, sun, { x0: -700, x1: 1500, z0: -2150, z1: 500, top: 235 }, this.life.leafMap);
    for (const g of casters) {
      this.shadow.addStatic(g);
      this.shadow.addNear(g);
    }
    for (const { pool, leaf } of this.life.casters) this.shadow.addSeries(pool.near.geometry, leaf, 520, (m, x, z, r) => pool.fill(m, x, z, r));
  }

  place(id: string): Place {
    return this.plan.places.find((p) => p.id === id) ?? this.plan.places[0];
  }

  setNight(on: boolean): void {
    this.uniforms.uNight.value = on ? 1 : 0;
    this.signs.emissiveIntensity = on ? 0.95 : 0.12;
  }

  /** Vue technique : la ville reste là, assombrie, pour que les pièces ressortent. */
  setDim(k: number): void {
    this.uniforms.uDim.value = k;
    this.shadow.muted = k > 0;
  }

  /** Pièces visibles derrière les vitres (réglage de détail). */
  set interiors(on: boolean) {
    this.uniforms.uRooms.value = on ? 1 : 0;
  }

  /** Ambiance d'un endroit : part de ville (0 à 1) et distance au bord de l'eau (m). */
  mood(x: number, z: number): { town: number; shore: number } {
    const inside = Math.min(x + 560, 1080 - x, -230 - z, z + 1200);
    return { town: Math.min(1, Math.max(0, (inside + 60) / 160)), shore: z < -236 ? x + 634 : x + 600 };
  }

  floor(x: number, z: number): number {
    return this.physics.terrain.height(x, z);
  }

  update(dt: number, v: Vehicle, pos: THREE.Vector3, camera: THREE.Camera): void {
    this.uniforms.uTime.value += dt;
    camera.getWorldDirection(this.look);
    // vue technique : le fond sombre cache tout au-delà de cent mètres
    this.life.update(dt, pos, v.ch.vel, camera, this.look, this.uniforms.uDim.value > 0.5 ? Math.min(this.scale, 0.3) : this.scale);
    animateMachines(this.machines, this.uniforms.uTime.value);
    this.shadow.update(pos);
  }
}
