import * as THREE from 'three';
import type { PhysicsWorld } from '../sim/world';
import type { Vehicle } from '../sim/vehicle';
import { CityShadow } from '../render/cityShadow';
import { LIGHT } from '../render/hdr';
import { buildBuildings, buildSigns } from './buildings';
import { animateMachines, buildFixtures, buildMachines, type Machines } from './fixtures';
import { cape, lakeAt } from './country';
import { kitMaterial } from './kit';
import { planCity, type CityPlan, type Place } from './layout';
import { Life } from './life';
import { DrapedMesh, LAND } from './relief';
import { facadeMaterial, groundMaterial, signMaterial, type CityUniforms, type Fineness, type Skin } from './materials';
import { buildCityPhysics } from './physics';
import { Quarters } from './quarters';
import { Soup } from './soup';
import { buildStreets } from './streets';
import { bend, placed, unbend } from './warp';
import { Crowd } from '../town/crowd';
import { Pictures, lighterOf } from '../town/pictures';
import { Skyline } from '../town/skyline';

/** Même colonne de nombres, tenue à part, sans la recopier. */
const hold = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute | THREE.InterleavedBufferAttribute => (a instanceof THREE.BufferAttribute && !(a instanceof THREE.Float16BufferAttribute) ? new THREE.BufferAttribute(a.array, a.itemSize, a.normalized) : a);

/** La ville : un seul plan, dessiné et posé dans le moteur physique. */
export class City {
  readonly group = new THREE.Group();
  /** Rues, bâtiments, terrains : rien n'y bouge. Ces centaines de pièces ne sont ni repositionnées à chaque image, ni parcourues par les vues qui n'en dessinent aucune. */
  readonly still = new THREE.Group();
  readonly plan: CityPlan = planCity();
  readonly uniforms: CityUniforms = { uNight: { value: 0 }, uDim: { value: 0 }, uTime: { value: 0 }, uRooms: { value: 1 } };
  readonly life: Life;
  readonly shadow: CityShadow;
  /** Portée des objets, d'après le réglage de distance. */
  scale = 1;
  private readonly signs: THREE.MeshStandardMaterial;
  /** Assise sous les sols, de la teinte de l'asphalte à la lumière du moment. */
  private readonly seat = new THREE.ShaderMaterial({
    polygonOffset: true,
    polygonOffsetFactor: 6,
    polygonOffsetUnits: 60,
    uniforms: LIGHT,
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 uSunLight, uSkyLight; void main() { gl_FragColor = vec4(vec3(0.05, 0.049, 0.047) * (uSunLight * 0.12 + uSkyLight), 1.0); }',
  });
  private readonly machines: Machines;
  private readonly quarters: Quarters[];
  private readonly skins: Skin[];
  /** Définition et richesse des textures de la ville (0 simples à 3 très fines). */
  textures(q: Fineness, slim = false): void {
    for (const _ of this.steps(q, slim)) void _;
  }
  /** Même chose en plusieurs temps, pour montrer l'avancement (0 à 1). Jusqu'aux textures moyennes, murs, rues et arbres sont des images collées. */
  *steps(q: Fineness, slim = false): Generator<number, void> {
    let i = 0;
    for (const k of this.skins) {
      k.set(q, slim);
      yield ++i / (this.skins.length + 1);
    }
    this.pictures.set(q > 1 ? 0 : slim ? 192 : 256);
    this.shadow.plain = q < 2;
    yield 1;
  }
  private readonly pictures: Pictures;
  /** Morceaux de ville cachés par les immeubles. */
  readonly skyline: Skyline;
  /** Vérifie, pendant le chargement, que rien de visible n'est tenu pour caché (0 à 1). */
  *check(r: THREE.WebGLRenderer): Generator<number, void> {
    yield* this.skyline.check(r, this.still, (x, z) => {
      for (const q of this.quarters) q.update(x, z, this.fine);
    });
  }
  /** Ce que la ville montre en ce moment, pour « Mesurer ce qui bloque ». */
  get report(): string {
    const { lumps, hidden, walls } = this.skyline.count;
    const c = this.skyline.checked;
    return [
      this.skyline.enabled ? `${hidden} morceaux cachés par les immeubles sur ${lumps} (${walls} murs relevés${c ? `, vérifié depuis ${c.eyes} rues, ${c.wrong} écart${c.wrong > 1 ? 's' : ''}` : ''})` : 'immeubles : rien de caché, la vérification a échoué',
      `${this.crowd.kept} objets dessinés sur ${this.crowd.total} à portée`,
      this.pictures.on ? `arbres et façades en images (${this.pictures.count[0]} espèces)` : 'vrais arbres et vraies façades',
    ].join(' ; ');
  }
  /** Arbres, voitures garées et mobilier : ceux que l'on voit, et eux seuls. */
  readonly crowd: Crowd;
  /** À appeler une fois la caméra à sa place pour l'image : ce qu'elle ne peut pas voir n'est pas dessiné. */
  hide(camera: THREE.Camera): void {
    this.skyline.update(this.look.setFromMatrixPosition(camera.matrixWorld));
    this.crowd.sort(camera, this.skyline.enabled ? this.skyline.roofs : null);
  }
  /** Avant un rétroviseur ou un reflet : ils n'auront que le mobilier et les voitures garées des environs. */
  around(at: THREE.Vector3): void {
    this.crowd.gather(at, 85, this.skyline.enabled ? this.skyline.roofs : null);
  }
  /** Rayon (m) où la ville garde tout son dessin ; au-delà, elle est simplifiée. */
  fine = 520;
  /** Le décor détaillé est préparé devant la voiture plutôt que tout autour d'elle : 0 jamais, 1 dès que l'on roule, 2 toujours (vue du siège). */
  ahead: 0 | 1 | 2 = 0;
  private lead = 0;
  private bearing = 0;
  private bend = 0;
  private readonly spot = new THREE.Vector2();
  /**
   * Centre du cercle détaillé. La voiture dit où elle va : son cap, et la vitesse à laquelle le coup de volant la fait tourner. Le cercle glisse donc
   * vers la route des prochaines secondes ; derrière elle, la ville passe en version simple.
   * @returns le rayon à utiliser.
   */
  private foresee(dt: number, v: Vehicle, ex: number, ez: number): number {
    const f = v.ch.fwd;
    const a = Math.atan2(f.z, f.x);
    if (dt > 0) {
      const d = Math.atan2(Math.sin(a - this.bearing), Math.cos(a - this.bearing)) / dt;
      this.bend += (Math.min(1.2, Math.max(-1.2, d)) - this.bend) * (1 - Math.exp(-dt / 0.25));
      this.bearing = a;
      const go = v.speed < -1 ? 0 : this.ahead === 2 ? 1 : this.ahead ? Math.min(1, Math.max(0, (v.speed - 3) / 12)) : 0;
      this.lead += (go - this.lead) * (1 - Math.exp(-dt / 1.2));
    }
    const to = a + this.bend * 0.9;
    const r = this.fine * (1 - 0.3 * this.lead);
    const s = this.fine * 0.42 * this.lead;
    this.spot.set(ex + Math.cos(to) * s, ez + Math.sin(to) * s);
    return r;
  }
  /** Dessin des rues et feux tricolores : ce que lit le pilote automatique pour connaître les voies (voir `pilot/survey.ts`). */
  roads: THREE.BufferGeometry[] = [];
  readonly signals: { x: number; y: number; z: number; rot: number }[];
  /** Assises des sols, inutiles au loin. */
  private readonly seats: { m: THREE.Mesh; x: number; z: number; r: number }[] = [];
  private readonly look = new THREE.Vector3();

  /** @param shadowSize côté de la grande carte d'ombres de la ville. */
  constructor(private readonly physics: PhysicsWorld, renderer: THREE.WebGLRenderer, sun: THREE.Vector3, textureSize = 1024, shadowSize = 4096) {
    const aniso = renderer.capabilities.getMaxAnisotropy();
    buildCityPhysics(physics, this.plan);
    const { material: facade, skin: walls } = facadeMaterial(this.uniforms, aniso, renderer);
    const { material: ground, skin: soils } = groundMaterial(this.uniforms, aniso, textureSize, renderer);
    this.still.matrixAutoUpdate = false;
    this.still.updateMatrixWorld = () => undefined;
    this.group.add(this.still);
    // ordre de dessin : ce qui cache le plus d'abord (voir `front` dans pipeline.ts)
    facade.userData.rank = 2;
    ground.userData.rank = 3;
    this.seat.userData.rank = 5;
    this.skins = [walls, soils];
    const solid = buildBuildings(this.plan);
    const streets = buildStreets(this.plan, solid);
    buildFixtures(this.plan, solid);
    const { board, frame } = buildSigns(this.plan);
    const casters: THREE.BufferGeometry[] = [];
    // chaque quartier existe en deux finesses : ce qui est loin est dessiné plus simplement, et par grands blocs
    this.quarters = [new Quarters(streets, ground, 0.55, 15), new Quarters(solid, facade, 1.5, 0)];
    for (const q of this.quarters) {
      this.still.add(...q.meshes);
      casters.push(...q.full);
    }
    // les mêmes tableaux, sans copie : ils restent lisibles même si la carte graphique rend les siens
    this.roads = [...this.quarters[0].full].map((g) => {
      const same = new THREE.BufferGeometry();
      for (const name of ['position', 'aRoad', 'aSol']) if (g.hasAttribute(name)) same.setAttribute(name, hold(g.getAttribute(name)));
      if (g.index) same.setIndex(new THREE.BufferAttribute(g.index.array, 1));
      return same;
    });
    this.signals = this.plan.props.filter((p) => (p.kind as string) === 'feu').map(placed).map(({ x, y, z, rot }) => ({ x, y, z, rot }));
    this.signs = signMaterial(aniso);
    const add = (s: Soup, mat: THREE.Material): void => {
      const m = new THREE.Mesh(s.build(), mat);
      m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false;
      this.still.add(m);
      casters.push(m.geometry);
    };
    add(board, this.signs);
    add(frame, facade);
    // assise sous les sols : bouche les coutures d'un pixel entre deux morceaux
    for (const [x0, x1, z0, z1] of [[-574, 612, -1231, -237], [-599, 612, -236, 340], [LAND.cw, 612, 340, 958], [668, LAND.cx, -1231, 958], [LAND.cx, LAND.ce, -1231, -237], [612, 668, 152, 958]] as const) {
      const [nx, nz] = [Math.max(1, Math.round((x1 - x0) / 420)), Math.max(1, Math.round((z1 - z0) / 420))];
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < nz; j++) {
          const d = new DrapedMesh();
          d.rect(x0 + ((x1 - x0) * i) / nx, x0 + ((x1 - x0) * (i + 1)) / nx, z0 + ((z1 - z0) * j) / nz, z0 + ((z1 - z0) * (j + 1)) / nz, -0.14);
          for (let k = 0; k < d.pos.length; k += 3) [d.pos[k], d.pos[k + 2]] = bend(d.pos[k], d.pos[k + 2]);
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(d.pos), 3));
          g.setIndex(d.idx);
          const m = new THREE.Mesh(g, this.seat);
          m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false;
          this.still.add(m);
          g.computeBoundingSphere();
          this.seats.push({ m, x: g.boundingSphere!.center.x, z: g.boundingSphere!.center.z, r: g.boundingSphere!.radius });
        }
    }
    this.life = new Life({ ...this.plan, props: this.plan.props.map(placed), cars: this.plan.cars.map(placed) }, physics, this.uniforms);
    this.machines = buildMachines(this.plan, kitMaterial(this.uniforms));
    this.group.add(this.life.group, this.machines.beams!, this.machines.wheel, this.machines.rotors, this.machines.beacon);

    this.shadow = new CityShadow(renderer, sun, { x0: -700, x1: 1500, z0: -2150, z1: 500, top: 235 }, this.life.leafMap, shadowSize);
    for (const g of casters) {
      this.shadow.addStatic(g);
      this.shadow.addNear(g);
    }
    for (const { pool, leaf } of this.life.casters) this.shadow.addSeries(pool.near.geometry, leaf, 520, (m, x, z, r) => pool.fill(m, x, z, r), lighterOf(pool.near, this.life.group));
    // ce que les immeubles cachent n'est pas dessiné : rues, quartiers, et l'assise sous les sols
    this.skyline = new Skyline([...this.quarters.flatMap((q) => q.meshes), ...this.seats.map((q) => q.m)], new Set(this.quarters.flatMap((q) => [...q.full])), this.quarters[1].full, (x, z) => this.floor(x, z));
    this.crowd = new Crowd(this.life.group);
    this.group.add(this.crowd.group);
    this.pictures = new Pictures(renderer, this.life.group, this.life.leafMap, this.uniforms, (o) => this.shadow.patch(o, 0.5));
  }

  place(id: string): Place {
    return this.plan.places.find((p) => p.id === id) ?? this.plan.places[0];
  }

  setNight(on: boolean): void {
    this.uniforms.uNight.value = on ? 1 : 0;
    this.signs.emissiveIntensity = on ? 0.95 : 0.12;
    this.machines.beacon.visible = on;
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
  mood(X: number, Z: number): { town: number; shore: number } {
    const [x, z] = unbend(X, Z);
    const box = (x0: number, x1: number, z0: number, z1: number): number => Math.min(x - x0, x1 - x, z - z0, z1 - z);
    const inside = Math.max(box(-560, 1000, -1200, -230), box(960, LAND.ce, -1200, -260) - 25, box(-290, LAND.cx, 200, 930) - 25, box(1500, 1880, -2420, -2050) - 40);
    const wet = z < -1240 ? x + 590 + cape(z) : z < -236 ? x + 634 : x + 600;
    return { town: Math.min(1, Math.max(0, (inside + 60) / 160)), shore: Math.min(wet, 160 * Math.max(0, lakeAt(x, z) - 1)) };
  }

  floor(x: number, z: number): number {
    return this.physics.terrain.height(x, z);
  }

  update(dt: number, v: Vehicle, pos: THREE.Vector3, camera: THREE.Camera): void {
    this.uniforms.uTime.value += dt;
    camera.getWorldDirection(this.look);
    const { x: ex, z: ez } = camera.position;
    const r = this.foresee(dt, v, ex, ez);
    for (const q of this.quarters) q.update(this.spot.x, this.spot.y, r);
    for (const q of this.seats) q.m.visible = Math.hypot(q.x - ex, q.z - ez) - q.r < 1300;
    // vue technique : le fond sombre cache tout au-delà de cent mètres
    this.life.traffic.nose.copy(v.ch.fwd).multiplyScalar(v.spec.length / 2 - 0.9);
    this.life.update(dt, pos, v.ch.vel, camera, this.look, this.uniforms.uDim.value > 0.5 ? Math.min(this.scale, 0.3) : this.scale);
    animateMachines(this.machines, this.uniforms.uTime.value);
    this.shadow.update(pos);
  }
}
