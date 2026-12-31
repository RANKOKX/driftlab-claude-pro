import * as THREE from 'three';
import type { MovingProp, PhysicsWorld, Prop } from '../sim/world';
import type { Vehicle } from '../sim/vehicle';
import { EXPOSURE, GLOW, LATE, MIST, TO_SCENE } from '../render/hdr';
import { CARS, PAINTS, TYRE_W, carGeometry, farCar, trafficWheel } from './carShapes';
import { Kit, kitMaterial } from './kit';
import { EW, HILLS_Z, NS, type CityPlan, type PropKind } from './layout';
import type { CityUniforms } from './materials';
import { ALL_ROUND, Pool, type Sight } from './pools';
import { LOOSE, SHAPES, WIND, bush, hedge, leafMaterial, leafTexture, palmCrown, palmTrunk, pineCrown, pineTrunk, rock, treeCrown, treeTrunk } from './propShapes';
import { CYCLE, Traffic, lightOffset, type TrafficCar } from './traffic';
import { unbend } from './warp';

/** Objet qu'on peut bousculer : il dort dans le moteur physique tant que la voiture est proche, et prend vie au premier choc. */
interface Mover {
  series: Series;
  index: number;
  body: MovingProp;
  /** Dessiné à part, parce qu'il bouge. */
  free: boolean;
  /** Tôle enfoncée (voitures) : point heurté et profondeur. */
  dent: THREE.Vector4;
}

/** Une sorte d'objet : ses séries instanciées (détail, lointain), et de quoi le faire bouger. */
interface Series {
  kind: string;
  pools: Pool[];
  moving: THREE.InstancedMesh[];
  loose: { half: [number, number, number]; mass: number } | null;
  /** Fixe au sol : ne bouge qu'une fois descellé. */
  rooted: boolean;
  active: Map<number, Mover>;
}

const LIVE = 27;
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const V = new THREE.Vector3();
const V2 = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const C = new THREE.Color();
const LEAF = [0x7d9a52, 0x9aa861, 0xa98bd0]; // ficus, olivier, jacaranda en fleurs
const LEAF_HILL = 0x6f7c47;
const CLOTH = [0xd9412f, 0x2f7f9e, 0xf0b429, 0x3f9b6c, 0xc75b9b];

/** Tout ce qui se trouve dans la rue : arbres, mobilier, voitures garées, circulation, feux. `plan` : objets déjà placés dans le monde. */
export class Life {
  readonly group = new THREE.Group();
  readonly traffic: Traffic;
  /** Nombre de voitures en circulation (réglage). */
  wanted = 34;
  /** Finesse des autres voitures : distance à laquelle elles se simplifient (1 = 95 m). */
  detail = 1;
  readonly casters: { pool: Pool; leaf: boolean }[] = [];
  readonly leafMap: THREE.Texture;
  private readonly series = new Map<string, Series>();
  private readonly movers = new Set<Mover>();
  /** Voitures garées qui ont pris un coup. */
  private readonly bent = new THREE.MeshStandardMaterial();
  private acc = 1;
  private readonly signals: THREE.InstancedMesh;
  private readonly signalAt: { i: number; n: number }[] = [];
  private readonly flow: { body: THREE.InstancedMesh[]; far: THREE.InstancedMesh[]; lit: THREE.InstancedBufferAttribute[]; wheels: THREE.InstancedMesh };
  private readonly blobs: THREE.InstancedMesh;

  constructor(private readonly plan: CityPlan, private readonly physics: PhysicsWorld, readonly uniforms: CityUniforms) {
    const kit = kitMaterial(uniforms);
    const parked = kitMaterial(uniforms, 'parked');
    this.bent.copy(parked);
    this.bent.onBeforeCompile = parked.onBeforeCompile;
    this.bent.customProgramCacheKey = () => 'kit-bent';
    this.bent.defines = { ...parked.defines, DENTS: '' };
    this.leafMap = leafTexture();
    const leaf = leafMaterial(uniforms, this.leafMap);
    const by = new Map<PropKind, typeof plan.props>();
    for (const p of plan.props) {
      const l = by.get(p.kind);
      if (l) l.push(p);
      else by.set(p.kind, [p]);
    }
    const add = (kind: string, pools: Pool[], materials: THREE.Material[], leafy: boolean[], rooted: boolean): void => {
      const loose = LOOSE[kind] ?? null;
      const s: Series = { kind, pools, moving: [], loose, rooted, active: new Map() };
      pools.forEach((p, k) => {
        this.group.add(p.near);
        if (p.far) this.group.add(p.far);
        this.casters.push({ pool: p, leaf: leafy[k] });
        if (!loose) return;
        const car = kind.startsWith('voiture');
        s.moving.push(this.mover(car ? dentable(p.near.geometry, 28) : p.near.geometry, car ? this.bent : materials[k], 28, p.near.instanceColor !== null));
      });
      this.series.set(kind, s);
    };
    // ------------------------------------------------------------ plantations
    const palms = by.get('palmier') ?? [];
    add('palmier', [new Pool(palmTrunk(), palmTrunk(true), kit, palms, [85, 620]), new Pool(palmCrown(), palmCrown(true), leaf, palms, [85, 620])], [kit, leaf], [false, true], true);
    const trees = (by.get('arbre') ?? []).map((p) => ({ ...p, tint: p.v === 2 && p.z < HILLS_Z ? LEAF_HILL : LEAF[p.v % 3] }));
    add('arbre', [new Pool(treeTrunk(), null, kit, trees, [200, 200]), new Pool(treeCrown(), treeCrown(true), leaf, trees, [70, 700], 2600)], [kit, leaf], [false, true], true);
    const hedges = (by.get('haie') ?? []).map((p) => ({ ...p, s: 1, long: p.s, tint: 0xffffff }));
    add('haie', [new Pool(hedge(), null, leaf, hedges, [260, 260])], [leaf], [true], true);
    const scrub = (by.get('buisson') ?? []).map((p) => ({ ...p, tint: [0x66703f, 0x7a7a48, 0x565f3a][p.v] }));
    add('buisson', [new Pool(bush(), bush(true), leaf, scrub, [80, 620], 4200)], [leaf], [true], true);
    const pines = (by.get('sapin') ?? []).map((p) => ({ ...p, tint: [0x7f9a78, 0x6c8a6d, 0x8f9f74][p.v % 3] }));
    add('sapin', [new Pool(pineTrunk(), null, kit, pines, [230, 230], 1200), new Pool(pineCrown(), pineCrown(true), leaf, pines, [75, 760], 3000)], [kit, leaf], [false, true], true);
    const stones = (by.get('rocher') ?? []).map((p) => ({ ...p, tint: [0xa39a8b, 0x8f8a80, 0xb0a18a][p.v % 3] }));
    add('rocher', [new Pool(rock(), null, kit, stones, [260, 260], 1400)], [kit], [false], true);
    // ------------------------------------------------------------ mobilier
    const reach: Record<string, number> = { virage: 260, botte: 320, pneus: 420, lampadaire: 420, feu: 320, abribus: 260, pompe: 200, parasol: 240, cabine: 400, barriere: 220, cone: 140 };
    for (const [kind, draw] of Object.entries(SHAPES)) {
      const list = (by.get(kind as PropKind) ?? []).map((p) => ({ ...p, tint: kind === 'parasol' ? CLOTH[p.v % 5] : undefined }));
      if (!list.length) continue;
      const k = new Kit();
      draw(k);
      const r = reach[kind] ?? 110;
      const rooted = ['lampadaire', 'feu', 'borne', 'parcmetre', 'abribus', 'pompe', 'cabine'].includes(kind);
      add(kind, [new Pool(k.build(), null, kit, list, [r, r], 900)], [kit], [false], rooted);
    }
    // ------------------------------------------------------------ feux tricolores : disques colorés par le temps qui passe
    const masts = by.get('feu') ?? [];
    this.signals = this.lamps(masts);
    this.group.add(this.signals);

    // ------------------------------------------------------------ voitures garées
    const cars = plan.cars;
    for (let t = 0; t < 5; t++) {
      const list = cars.map((c, i) => ({ c, i })).filter(({ c, i }) => kindOf(c.type, i) === t);
      const pool = new Pool(carGeometry(t, true), farCar(t), parked, list.map(({ c }) => ({ x: c.x, y: c.y, z: c.z, rot: c.rot, tilt: c.tilt, s: 1, tint: PAINTS[c.color % PAINTS.length] })), [58, 400], 700);
      LOOSE[`voiture${t}`] = { half: CARS[t].half, mass: CARS[t].mass };
      add(`voiture${t}`, [pool], [parked], [false], false);
    }
    // ------------------------------------------------------------ circulation
    this.traffic = new Traffic(physics);
    const flowMat = kitMaterial(uniforms, 'flow');
    flowMat.defines = { ...flowMat.defines, DENTS: '' };
    const body: THREE.InstancedMesh[] = [];
    const far: THREE.InstancedMesh[] = [];
    const lit: THREE.InstancedBufferAttribute[] = [];
    for (let t = 0; t < 5; t++) {
      const g = dentable(carGeometry(t, false), 64);
      const a = new THREE.InstancedBufferAttribute(new Float32Array(64), 1);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aLit', a);
      const m = this.mover(g, flowMat, 64, true);
      body.push(m);
      far.push(this.mover(farCar(t), parked, 64, true));
      lit.push(a);
    }
    this.flow = { body, far, lit, wheels: this.mover(trafficWheel(), kit, 256, false) };

    // ------------------------------------------------------------ ombre de contact sous les voitures
    const shade = document.createElement('canvas');
    shade.width = 128;
    shade.height = 64;
    const g2 = shade.getContext('2d')!;
    g2.filter = 'blur(7px)';
    g2.fillStyle = '#000';
    g2.fillRect(17, 14, 94, 36);
    const blobMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shade), transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, fog: true });
    this.blobs = new THREE.InstancedMesh(new THREE.PlaneGeometry(5.6, 2.8).rotateX(-Math.PI / 2).translate(0, 0.012, 0), blobMat, 420);
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    this.group.add(this.blobs);

    // ------------------------------------------------------------ nuit : halos des lampes et faisceaux des voitures
    const lamps = by.get('lampadaire') ?? [];
    const heads: number[] = [];
    for (const p of lamps) heads.push(p.x + 2.15 * Math.cos(p.rot), p.y + 8.1, p.z - 2.15 * Math.sin(p.rot));
    this.lampHeads = new Float32Array(heads);
    this.halo = halos(this.lampHeads, 0xffb765, 3.4);
    this.carHalo = halos(new Float32Array(3 * 256), 0xffffff, 1.5);
    this.carHalo.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(3 * 256), 3).setUsage(THREE.DynamicDrawUsage));
    this.carHalo.frustumCulled = false;
    const beam = document.createElement('canvas');
    beam.width = 128;
    beam.height = 64;
    const b2 = beam.getContext('2d')!;
    const im = b2.createImageData(128, 64);
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 128; x++) {
        const u = x / 127;
        const v = (y / 63 - 0.5) / (0.16 + 0.34 * u);
        const a = Math.min(1, u * 9) * (1 - u) ** 1.6 * Math.exp(-v * v * 2.6);
        const k = 4 * (y * 128 + x);
        im.data[k] = 255 * a;
        im.data[k + 1] = 240 * a;
        im.data[k + 2] = 205 * a;
        im.data[k + 3] = 255;
      }
    b2.putImageData(im, 0, 0);
    const beamMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(beam), blending: THREE.AdditiveBlending, transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    this.beams = this.mover(new THREE.PlaneGeometry(15, 7).rotateX(-Math.PI / 2).translate(9.6, 0.02, 0), beamMat, 64, false);
    this.beams.renderOrder = 2;
    this.group.add(this.halo, this.carHalo);
  }
  private readonly lampHeads: Float32Array;
  private readonly halo: THREE.Points;
  private readonly carHalo: THREE.Points;
  private readonly beams: THREE.InstancedMesh;

  /** Lampadaire le plus proche d'un point, pour qu'il éclaire vraiment la voiture. */
  nearestLamp(x: number, z: number, out: THREE.Vector3): number {
    let best = 1e9;
    const h = this.lampHeads;
    for (let i = 0; i < h.length; i += 3) {
      const d = (h[i] - x) ** 2 + (h[i + 2] - z) ** 2;
      if (d < best) {
        best = d;
        out.set(h[i], h[i + 1], h[i + 2]);
      }
    }
    for (let i = 0; i < this.spots.length; i += 3) {
      const d = (this.spots[i] - x) ** 2 + (this.spots[i + 2] - z) ** 2;
      if (d >= best) continue;
      best = d;
      out.set(this.spots[i], this.spots[i + 1], this.spots[i + 2]);
    }
    return Math.sqrt(best);
  }
  /** Autres lampes capables d'éclairer la voiture (auvents des stations) : x, y, z à la suite. */
  addLamps(at: readonly number[]): void {
    this.spots.push(...at);
  }
  private readonly spots: number[] = [];

  private mover(g: THREE.BufferGeometry, m: THREE.Material, cap: number, tint: boolean): THREE.InstancedMesh {
    const q = new THREE.InstancedMesh(g, m, cap);
    q.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (tint) q.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3 * cap).fill(1), 3);
    q.count = 0;
    q.visible = false;
    q.frustumCulled = false;
    q.receiveShadow = true;
    this.group.add(q);
    return q;
  }

  private lamps(masts: CityPlan['props']): THREE.InstancedMesh {
    const pos: number[] = [];
    const phase: number[] = [];
    const g = new THREE.BufferGeometry();
    const seg = 10;
    for (const [x, y, z] of [[-5, 5.55, 0.125], [-2.6, 5.5, 0.125], [0, 3.1, 0.385]])
      for (let c = 0; c < 3; c++)
        for (let s = 0; s < seg; s++) {
          const a = (s / seg) * Math.PI * 2;
          const b = ((s + 1) / seg) * Math.PI * 2;
          const cy = y + 0.33 - c * 0.33;
          pos.push(x, cy, z, x + Math.cos(a) * 0.13, cy + Math.sin(a) * 0.13, z, x + Math.cos(b) * 0.13, cy + Math.sin(b) * 0.13, z);
          phase.push(2 - c, 2 - c, 2 - c); // rouge en haut, vert en bas
        }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aLamp', new THREE.BufferAttribute(new Float32Array(phase), 1));
    const off = new Float32Array(masts.length);
    masts.forEach((p, k) => {
      const [px, pz] = unbend(p.x, p.z);
      const i = nearest(NS.map((s) => s.at), px);
      const j = nearest(EW.map((s) => s.at), pz);
      off[k] = lightOffset(i, j) + p.v * (CYCLE / 2);
      this.signalAt.push({ i: k, n: 0 });
    });
    g.setAttribute('aShift', new THREE.InstancedBufferAttribute(off, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uniforms.uTime, uDim: this.uniforms.uDim, uExposure: EXPOSURE },
      vertexShader: `attribute float aLamp; attribute float aShift; uniform float uTime; varying vec3 vC; varying float vOn;
        void main(){
          float u = mod(uTime + aShift, ${CYCLE.toFixed(1)});
          float st = u < 17.0 ? 0.0 : u < 20.0 ? 1.0 : 2.0;
          float on = 1.0 - step(0.5, abs(st - aLamp));
          vec3 c = aLamp < 0.5 ? vec3(0.1, 1.0, 0.45) : aLamp < 1.5 ? vec3(1.0, 0.6, 0.08) : vec3(1.0, 0.1, 0.06);
          vC = c * mix(0.045, 1.0, on); vOn = on;
          gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uDim; varying vec3 vC; varying float vOn; ${TO_SCENE} void main(){ gl_FragColor = vec4(toScene(vC * (1.0 - 0.5 * uDim)) * (1.0 + 2.2 * vOn), 1.0); }`,
    });
    const mesh = new THREE.InstancedMesh(g, m, Math.max(1, masts.length));
    masts.forEach((p, k) => mesh.setMatrixAt(k, M.compose(V.set(p.x, p.y, p.z), Q.setFromAxisAngle(V2.set(0, 1, 0), p.rot), ONE)));
    mesh.frustumCulled = false;
    return mesh;
  }

  /** Un poteau, une borne ou un feu vient de céder : il quitte le décor et tombe. */
  snap(prop: Prop, v: Vehicle): void {
    const tag = prop.tag;
    if (!tag) return;
    const s = this.series.get(tag.kind);
    const index = this.rank(tag.kind, tag.index);
    this.physics.removeStatic(prop);
    if (!s?.loose || index < 0) return;
    const m = this.wake(s, index);
    if (!m) return;
    if (tag.kind === 'feu') this.signals.setMatrixAt(index, M.makeScale(0, 0, 0)), (this.signals.instanceMatrix.needsUpdate = true);
    // choc à hauteur de pare-chocs : le pied part devant, le haut bascule vers la voiture
    const b = m.body.body;
    b.wakeUp();
    const k = s.loose.mass * 0.36;
    const vel = v.ch.vel;
    b.applyImpulseAtPoint({ x: vel.x * k, y: s.loose.mass * 0.4, z: vel.z * k }, { x: prop.pos.x, y: prop.pos.y - prop.half[1] + 0.45, z: prop.pos.z }, true);
  }

  private readonly ranks = new Map<string, Map<number, number>>();
  /** Rang dans la série d'un objet désigné par son rang dans le plan. */
  private rank(kind: string, index: number): number {
    let m = this.ranks.get(kind);
    if (!m) {
      m = new Map();
      let k = 0;
      this.plan.props.forEach((p, i) => {
        if (p.kind === kind) m!.set(i, k++);
      });
      this.ranks.set(kind, m);
    }
    return m.get(index) ?? -1;
  }

  /** Donne un corps à un objet du décor. */
  private wake(s: Series, i: number): Mover | null {
    if (!s.loose || s.active.has(i)) return s.active.get(i) ?? null;
    s.pools[0].matrix(i, M);
    M.decompose(V, Q, V2);
    const h = s.loose.half;
    // le corps est centré ; le dessin, lui, part du pied
    const c = V2.set(0, h[1] + 0.02, 0).applyQuaternion(Q).add(V);
    const body = this.physics.addDynamicBox([c.x, c.y, c.z], h, s.loose.mass, { x: Q.x, y: Q.y, z: Q.z, w: Q.w }, true);
    const m: Mover = { series: s, index: i, body, free: false, dent: new THREE.Vector4() };
    s.active.set(i, m);
    this.movers.add(m);
    return m;
  }

  /**
   * Froisse une voiture heurtée : le creux se place au point de sa boîte le plus proche du choc, d'autant plus profond que l'impulsion reçue est
   * forte (36 cm pour 10 000 N·s, soit un choc à 50 km/h contre une voiture à l'arrêt).
   */
  private crumple(p: MovingProp, player: THREE.Vector3, dent: THREE.Vector4): void {
    const J = p.struck ?? 0;
    if (J < 250) return;
    p.struck = 0;
    const t = p.body.translation();
    const r = p.body.rotation();
    Q.set(r.x, r.y, r.z, r.w).invert();
    V.set(player.x - t.x, player.y - t.y, player.z - t.z).applyQuaternion(Q);
    const [hx, hy, hz] = p.half;
    const deep = J / 28000;
    if (dent.w < 0.02 || deep > dent.w) dent.set(Math.max(-hx, Math.min(hx, V.x)), hy + Math.max(-0.35, Math.min(0.1, V.y)), Math.max(-hz, Math.min(hz, V.z)), dent.w);
    dent.w = Math.min(0.55, dent.w + deep);
  }

  private pose(m: Mover): THREE.Matrix4 {
    const t = m.body.body.translation();
    const r = m.body.body.rotation();
    Q.set(r.x, r.y, r.z, r.w);
    V2.set(0, -(m.series.loose!.half[1] + 0.02), 0).applyQuaternion(Q);
    return M.compose(V.set(t.x + V2.x, t.y + V2.y, t.z + V2.z), Q, ONE);
  }

  private free(m: Mover, on: boolean): void {
    if (m.free === on) return;
    m.free = on;
    if (on) for (const p of m.series.pools) p.hide(m.index);
    else {
      this.pose(m);
      const k = M.clone();
      for (const p of m.series.pools) p.put(m.index, k);
    }
  }

  /** Fait place nette autour d'un point où l'on va poser la voiture : ni circulation, ni voiture garée dessus. */
  makeRoom(x: number, z: number): void {
    this.traffic.clear(x, z, 16);
    for (const s of this.series.values()) {
      if (!s.loose || s.rooted) continue;
      for (const m of [...s.active.values()]) {
        const t = m.body.body.translation();
        if (Math.hypot(t.x - x, t.z - z) > 4.5) continue;
        for (const p of s.pools) p.hide(m.index);
        this.physics.removeDynamic(m.body);
        s.active.delete(m.index);
        this.movers.delete(m);
      }
      s.pools[0].around(x, z, 4.5, (i) => s.pools.forEach((p) => p.hide(i)));
    }
  }

  /** Champ de vision du moment : devant, et derrière si les rétroviseurs sont regardés. */
  private readonly sight: Sight = { ...ALL_ROUND };
  /** Rétroviseurs dessinés : on garde aussi ce qui est derrière. */
  rear = false;
  private aim(cam: THREE.Camera, look: THREE.Vector3): void {
    const s = this.sight;
    const flat = Math.hypot(look.x, look.z);
    const c = cam as THREE.PerspectiveCamera;
    // vue plongeante : la notion de « devant » disparaît, on garde tout
    if (flat < 0.5 || !c.isPerspectiveCamera) return void Object.assign(s, ALL_ROUND);
    s.x = look.x / flat;
    s.z = look.z / flat;
    // demi-angle horizontal de l'image, élargi par l'inclinaison du regard, plus 14° de marge pour ne pas refaire la liste à chaque degré
    const half = Math.atan((Math.tan((c.fov * Math.PI) / 360) * Math.max(c.aspect, 1)) / flat) + 0.25;
    s.front = half > 2.6 ? -1 : Math.cos(half);
    s.back = this.rear ? 0.72 : 2;
  }

  update(dt: number, player: THREE.Vector3, vel: THREE.Vector3, cam: THREE.Camera, look: THREE.Vector3, scale: number): void {
    const { x, z } = cam.position;
    this.aim(cam, look);
    for (const s of this.series.values()) for (const p of s.pools) p.update(x, z, scale, this.sight);
    // ------------------------------------------------------------ objets à portée de choc
    this.acc += dt;
    if (this.acc > 0.12) {
      this.acc = 0;
      for (const s of this.series.values()) {
        if (!s.loose || s.rooted) continue;
        const list: number[] = [];
        s.pools[0].around(player.x, player.z, LIVE, (i) => {
          if (!s.active.has(i)) list.push(i);
        });
        for (const i of list) this.wake(s, i);
      }
      for (const m of this.movers) {
        const t = m.body.body.translation();
        const d = Math.hypot(t.x - player.x, t.z - player.z);
        const asleep = m.body.body.isSleeping();
        if ((d > LIVE + 14 && asleep) || d > 130 || t.y < -20) {
          if (m.free && t.y > -20) this.free(m, false);
          this.physics.removeDynamic(m.body);
          m.series.active.delete(m.index);
          this.movers.delete(m);
        } else this.free(m, !asleep || m.dent.w > 0.02); // cabossée : elle garde son dessin à elle, même immobile
      }
    }
    for (const s of this.series.values()) for (const q of s.moving) q.count = 0;
    for (const m of this.movers) {
      if (m.series.kind.startsWith('voiture')) this.crumple(m.body, player, m.dent);
      if (!m.free) continue;
      this.pose(m);
      m.series.moving.forEach((q, k) => {
        if (q.count >= q.instanceMatrix.count) return;
        q.setMatrixAt(q.count, M);
        if (q.instanceColor) q.setColorAt(q.count, m.series.pools[k].color(m.index, C));
        setDent(q, q.count, m.dent);
        q.count++;
      });
    }
    for (const s of this.series.values()) for (const q of s.moving) this.flush(q);
    // ------------------------------------------------------------ circulation
    for (const c of this.traffic.cars) if (c.body) {
      c.knock = Math.max(c.knock, c.body.struck ?? 0);
      this.crumple(c.body, player, c.dent);
    }
    this.traffic.update(dt, this.wanted, player.x, player.y, player.z, vel, look);
    this.drawTraffic(x, z);
    this.drawBlobs(cam.position);
  }

  private flush(q: THREE.InstancedMesh): void {
    q.visible = q.count > 0;
    q.instanceMatrix.needsUpdate = q.count > 0;
    if (q.instanceColor) q.instanceColor.needsUpdate = q.count > 0;
  }

  private drawTraffic(x: number, z: number): void {
    const { body, far, lit, wheels } = this.flow;
    for (const m of [...body, ...far]) m.count = 0;
    wheels.count = 0;
    const s = this.sight;
    for (const c of this.traffic.cars) {
      // hors du champ : ni caisse ni roues ; au-delà de 95 m, la même voiture en quelques faces, roues comprises
      const d = Math.hypot(c.x - x, c.z - z);
      if (d > 45 && s.front > -1) {
        const k = ((c.x - x) * s.x + (c.z - z) * s.z) / d;
        if (k < s.front && -k < s.back) continue;
      }
      if (d > 95 * this.detail) {
        const f = far[c.type];
        if (f.count >= 64) continue;
        f.setMatrixAt(f.count, M.compose(V.set(c.x, c.y, c.z), c.q, ONE));
        f.setColorAt(f.count++, C.setHex(c.color));
        continue;
      }
      const m = body[c.type];
      if (m.count >= 64) continue;
      M.compose(V.set(c.x, c.y, c.z), c.q, ONE);
      m.setMatrixAt(m.count, M);
      m.setColorAt(m.count, C.setHex(c.color));
      lit[c.type].setX(m.count, c.braking ? 2 : 1);
      lit[c.type].needsUpdate = true;
      setDent(m, m.count, c.dent);
      m.count++;
      this.drawWheels(c);
    }
    for (const m of body) this.flush(m);
    for (const m of far) this.flush(m);
    this.flush(wheels);
    this.drawLights();
  }

  private drawLights(): void {
    const night = this.uniforms.uNight.value > 0.5 && this.uniforms.uDim.value < 0.5;
    this.halo.visible = this.carHalo.visible = night;
    this.beams.count = 0;
    if (!night) return this.flush(this.beams);
    const p = this.carHalo.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.carHalo.geometry.getAttribute('color') as THREE.BufferAttribute;
    let n = 0;
    for (const c of this.traffic.cars) {
      const S = CARS[c.type];
      if (this.beams.count < 64) {
        M.compose(V.set(c.x, c.y, c.z), c.q, ONE);
        this.beams.setMatrixAt(this.beams.count++, M);
      }
      for (const s of [-1, 1]) for (const f of [1, -1]) {
        if (n >= p.count) break;
        V.set(f * (S.half[0] + 0.02), 0.66 * S.half[1] + 0.2, s * S.half[2] * 0.72).applyQuaternion(c.q);
        p.setXYZ(n, c.x + V.x, c.y + V.y, c.z + V.z);
        const k = f > 0 ? 1 : c.braking ? 1 : 0.42;
        col.setXYZ(n++, k, f > 0 ? 0.9 : 0.06 * k, f > 0 ? 0.7 : 0.03 * k);
      }
    }
    this.carHalo.geometry.setDrawRange(0, n);
    p.needsUpdate = col.needsUpdate = true;
    this.flush(this.beams);
  }
  private readonly w1 = new THREE.Matrix4();
  private readonly w2 = new THREE.Matrix4();
  private drawWheels(c: TrafficCar): void {
    const { wheels } = this.flow;
    const S = CARS[c.type];
    for (let k = 0; k < 4; k++) {
      if (wheels.count >= 256) return;
      const front = k < 2;
      const side = k % 2 ? 1 : -1;
      // la jante est du côté extérieur : la roue gauche est retournée, elle roule donc dans l'autre sens autour de son axe
      this.w1.makeRotationZ(-side * c.roll);
      this.w1.premultiply(this.w2.makeRotationY((front ? c.steer : 0) + (side > 0 ? 0 : Math.PI)));
      this.w1.scale(V.set(S.wheelR, S.wheelR, TYRE_W));
      this.w1.setPosition(front ? S.wheelbase / 2 : -S.wheelbase / 2, S.wheelR, side * (S.half[2] + 0.034 - TYRE_W / 2));
      this.w1.premultiply(M);
      wheels.setMatrixAt(wheels.count++, this.w1);
    }
  }

  /** Taches d'ombre sous les voitures proches : ce que l'ombre du soleil, floue, ne donne pas. */
  private drawBlobs(eye: THREE.Vector3): void {
    const b = this.blobs;
    let n = 0;
    const cap = b.instanceMatrix.count;
    for (let t = 0; t < 5; t++) {
      const s = this.series.get(`voiture${t}`)!;
      s.pools[0].around(eye.x, eye.z, 90, (i) => {
        if (n < cap) b.setMatrixAt(n++, s.pools[0].matrix(i, M));
      });
      const k = s.moving[0];
      for (let i = 0; i < k.count && n < cap; i++) {
        k.getMatrixAt(i, M);
        if (M.elements[5] > 0.9) b.setMatrixAt(n++, M);
      }
    }
    for (const c of this.traffic.cars) {
      if (n >= cap) break;
      M.compose(V.set(c.x, c.y, c.z), c.q, ONE);
      if (M.elements[5] > 0.9) b.setMatrixAt(n++, M);
    }
    b.count = n;
    this.flush(b);
  }

  get time(): number {
    return this.uniforms.uTime.value;
  }
}

/** Géométrie de voiture qui peut se froisser : une bosse par exemplaire. */
function dentable(g: THREE.BufferGeometry, cap: number): THREE.BufferGeometry {
  const q = g.clone();
  q.setAttribute('aDent', new THREE.InstancedBufferAttribute(new Float32Array(4 * cap), 4).setUsage(THREE.DynamicDrawUsage));
  return q;
}
function setDent(m: THREE.InstancedMesh, i: number, d: THREE.Vector4): void {
  const a = m.geometry.getAttribute('aDent') as THREE.InstancedBufferAttribute | undefined;
  if (!a) return;
  a.setXYZW(i, d.x, d.y, d.z, d.w);
  a.needsUpdate = true;
}

/** Halos additifs : ce que l'œil voit autour d'une lampe la nuit. */
function halos(pos: Float32Array, hex: number, size: number): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  const c = new THREE.Color(hex);
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uC: { value: c }, uS: { value: size }, uExposure: EXPOSURE, uMist: MIST },
    vertexShader: `attribute vec3 color; uniform vec3 uC; uniform vec4 uMist; uniform float uS; varying vec3 vC; varying float vK;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); float d = max(-mv.z, 0.1);
        vC = color * uC; float px = uS * projectionMatrix[1][1] * 420.0 / d; gl_PointSize = clamp(px, 2.2, 180.0);
        // au loin le halo se réduit à un point : on garde sa lumière sans la gonfler
        vK = min(1.0, px / 2.2) * (0.35 + 0.65 * smoothstep(2.0, 14.0, d)) * exp(-uMist.x * d); mv.z += 0.35; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: 'uniform float uExposure; varying vec3 vC; varying float vK; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = max(0.0, 1.0 - r); gl_FragColor = vec4(vC * vC * (0.16 * a * a + 2.4 * pow(a, 9.0)) * vK / uExposure, 1.0); }',
  });
  if (!g.getAttribute('color')) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length).fill(1), 3));
  const p = new THREE.Points(g, m);
  p.renderOrder = 3; // avant le feu et la fumée, qui passent devant
  p.visible = false;
  p.layers.set(LATE);
  p.layers.enable(GLOW); // se reflète aussi dans la route mouillée et la carrosserie
  return p;
}

/** Un fourgon de temps en temps parmi les voitures garées. */
const kindOf = (type: number, i: number): number => (i % 17 === 5 ? 4 : type % 4);
const nearest = (v: number[], x: number): number => v.reduce((b, q, i) => (Math.abs(q - x) < Math.abs(v[b] - x) ? i : b), 0);

export { WIND };
