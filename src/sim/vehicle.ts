import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { CarSpec } from '../vehicles/types';
import { AutoTransmission } from './autoTransmission';
import { CrashBody, type PanelId, type WheelContact } from './body';
import { BrakeSystem } from './brakes';
import { Cooling } from './cooling';
import { DamageState } from './damage';
import { ElectricalSystem } from './electrical';
import { FuelSystem, type FuelEvent } from './fuel';
import { Corner, type Accumulator, type ChassisState } from './corner';
import { Clutch, ElasticDriveline, Gearbox } from './drivetrain';
import { Engine } from './engine';
import { Harness } from './harness';
import { HingedPanel, PANELS } from './panels';
import { GRAVITY, RAD_TO_RPM, RPM_TO_RAD, TAU, clamp, lerp, wrap } from './math';
import { TireState } from './tireState';
import type { PhysicsWorld } from './world';

export interface DriveInputs {
  throttle: number; // 0..1
  brake: number; // 0..1
  handbrake: number; // 0..1
  steer: number; // -1..1, + = gauche
  clutch: number; // 0..1, pédale (mode manuel)
  shiftUp: boolean;
  shiftDown: boolean;
  gearTarget: number | null; // -1 = R, 0 = N, 1..6
  toggleIgnition: boolean;
  refuel?: boolean; // pistolet de la pompe, maintenu
  puncture?: boolean; // perce le réservoir (test)
  ignite?: boolean; // étincelle (test)
  explode?: boolean; // déclenche l'explosion du réservoir (test)
  ignitionOnly?: boolean; // avec toggleIgnition : met le contact SANS démarreur (démarrage à l'élan)
  push?: boolean; // pousse la voiture (+2,5 m/s) : essai de démarrage à l'élan
  batteryDrain?: boolean; // essai : décharge la batterie d'un palier
  batteryCharge?: boolean; // essai : batterie neuve / rechargée
  toggleHeadlights?: boolean;
  turnLeft?: boolean;
  turnRight?: boolean;
  hazard?: boolean;
  doors?: boolean; // ouvre / ferme les deux portières
}

/** Braquage des roues avant avec géométrie d'Ackermann partielle. delta > 0 = virage à gauche. Retourne [gauche, droite]. */
export function ackermann(delta: number, wheelbase: number, track: number, factor: number): [number, number] {
  const a = Math.abs(delta);
  if (a < 1e-5) return [delta, delta];
  const R = wheelbase / Math.tan(a);
  const inner = lerp(a, Math.atan(wheelbase / (R - track / 2)), factor);
  const outer = lerp(a, Math.atan(wheelbase / (R + track / 2)), factor);
  return delta > 0 ? [inner, outer] : [-outer, -inner];
}

export class Vehicle {
  readonly spec: CarSpec;
  readonly physics: PhysicsWorld;
  readonly body: RAPIER.RigidBody;
  readonly corners: Corner[];
  readonly engine: Engine;
  readonly clutch: Clutch;
  readonly gearbox: Gearbox;
  readonly auto = new AutoTransmission();
  readonly brakes: BrakeSystem;
  readonly fuel: FuelSystem;
  readonly electrical: ElectricalSystem;
  readonly damage = new DamageState();
  /** Tôle et structure déformables, portières, faisceau électrique, refroidissement, arbres élastiques. */
  readonly crash = new CrashBody();
  readonly panels = PANELS.map((p) => new HingedPanel(p));
  readonly harness = new Harness();
  readonly cooling = new Cooling();
  readonly shafts = new ElasticDriveline();
  /** Pièces arrachées, devenues des corps libres. */
  readonly loose: { id: PanelId; body: RAPIER.RigidBody }[] = [];
  /** Vitres : 0 = fermées, 1 = ouvertes (consigne de l'interrupteur). */
  windowTarget = 0;
  windshieldOk = true;
  private crashVersion = 0;
  private readonly wheelBox: WheelContact[];
  private readonly at = new Vector3();
  private readonly disp = new Vector3();
  /** Température, pression et usure de chaque pneu (AVG, AVD, ARG, ARD). */
  readonly tires: TireState[];
  readonly sprungMass: number;

  assisted = true; // boîte et embrayage automatiques
  steerAssist = true;

  readonly ch: ChassisState = {
    pos: new Vector3(),
    quat: new Quaternion(),
    vel: new Vector3(),
    angVel: new Vector3(),
    up: new Vector3(0, 1, 0),
    fwd: new Vector3(1, 0, 0),
    right: new Vector3(0, 0, 1),
  };
  private readonly acc: Accumulator = { force: new Vector3(), torque: new Vector3() };
  private readonly tmp = new Vector3();
  private readonly cast = (o: Vector3, d: Vector3, len: number) => this.physics.castRay(o, d, len);

  // état conducteur / commandes effectives
  speed = 0; // m/s le long de l'axe avant
  private prevSpeed = 0;
  /** Décélération longitudinale filtrée (m/s², > 0 en freinant), mesurée sur le châssis comme le ferait l'accéléromètre de l'ABS. */
  longDecel = 0;
  throttleEff = 0;
  brakeEff = 0;
  steerAngle = 0;
  starterTime = 0;
  // angles d'arbres pour le rendu (intégrés à partir des vraies vitesses)
  inputAngle = 0;
  propAngle = 0;
  carrierAngle = 0;
  readonly gearAngles: number[];
  spiderAngle = 0;
  inputOmega = 0;
  clutchTorque = 0;
  /** Couples délivrés à chaque roue arrière par le pont (N·m) et température d'huile du pont (°C). */
  driveL = 0;
  driveR = 0;
  diffTempC = 20;
  /** Puissances moyennes (W, même filtre que le bilan du moteur) : entrée d'embrayage et roues. */
  clutchPower = 0;
  wheelPower = 0;
  /** Pompe à essence branchée (essai : la débrancher vide la rampe et éteint le moteur). */
  pumpPlugged = true;
  /** Basculement du moteur sur ses supports (rad) : réaction au couple, il tremble si un cylindre ne donne plus. */
  mountAngle = 0;
  private mountRate = 0;
  // carburant / chocs / feu
  exhaustTemp = 20;
  private readonly prevVel = new Vector3();
  private readonly accWorld = new Vector3();
  private readonly accFilt = new Vector3();
  private readonly tmpV = new Vector3();
  private readonly gApp = new Vector3();
  private readonly invQuat = new Quaternion();
  private impactImpulse = 0; // N·s, fenêtre glissante de 0,15 s
  impactDeltaV = 0;
  private lastMass = 0;
  private hardImpactLatched = false;
  /** Événements (fuite, allumage, explosion…) à destination du rendu et de l'interface. */
  readonly events: FuelEvent[] = [];

  constructor(spec: CarSpec, physics: PhysicsWorld) {
    this.spec = spec;
    this.physics = physics;
    const unsprung = 2 * (spec.front.tire.unsprungMass + spec.rear.tire.unsprungMass);
    this.sprungMass = spec.mass - unsprung;
    const L = spec.wheelbase;
    const a = L * (1 - spec.frontWeight); // CG -> essieu avant
    const b = L * spec.frontWeight; // CG -> essieu arrière
    const fLoad = (this.sprungMass * GRAVITY * spec.frontWeight) / 2;
    const rLoad = (this.sprungMass * GRAVITY * (1 - spec.frontWeight)) / 2;
    const mk = (id: 'FL' | 'FR' | 'RL' | 'RR', front: boolean, side: -1 | 1): Corner =>
      new Corner({
        id,
        x: front ? a : -b,
        side,
        axle: front ? spec.front : spec.rear,
        sus: spec.sus,
        staticLoad: front ? fLoad : rLoad,
        cgHeight: spec.cgHeight,
      });
    this.corners = [mk('FL', true, -1), mk('FR', true, 1), mk('RL', false, -1), mk('RR', false, 1)];

    this.tires = this.corners.map((c) => new TireState(c.axle.tire));
    this.engine = new Engine(spec.engine);
    this.clutch = new Clutch(spec.clutch);
    this.gearbox = new Gearbox(spec.gearbox);
    this.gearAngles = new Array(this.gearbox.gearCount).fill(0);
    this.brakes = new BrakeSystem(spec.brakeSystem, spec.front.brake, spec.rear.brake);
    this.fuel = new FuelSystem(spec.fuel);
    this.electrical = new ElectricalSystem(spec.electrical);
    this.wheelBox = this.corners.map((c) => ({ hub: c.hub, axle: new Vector3(), fwd: new Vector3(), radius: c.axle.tire.radius, width: c.axle.tire.width }));

    // châssis : masse et inertie imposées, colliders sans densité ; l'origine du corps est le centre de gravité
    const hw = spec.hull.halfWidth;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 0.62, 0)
      .setCanSleep(false)
      .setCcdEnabled(true)
      .setAdditionalMassProperties(
        this.sprungMass,
        { x: 0, y: 0, z: 0 },
        { x: spec.inertia.roll, y: spec.inertia.yaw, z: spec.inertia.pitch },
        { x: 0, y: 0, z: 0, w: 1 },
      );
    this.body = physics.world.createRigidBody(desc);
    physics.setExcluded(this.body);
    const hull = (hx: number, hy: number, hz: number, x: number, y: number, z: number) => {
      const c = physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setDensity(0).setFriction(0.6).setRestitution(0.05),
        this.body,
      );
      physics.registerChassisCollider(c);
      return c;
    };
    // noyau rigide : moteur, cellule de survie, réservoir. Autour, tout est tôle déformable (CrashBody) et s'écrase avant de l'atteindre
    const x0 = spec.hull.front - 0.72;
    const x1 = -spec.hull.rear + 0.62;
    hull((x0 - x1) / 2, 0.2, hw - 0.42, (x0 + x1) / 2, -0.06, 0);
    hull(0.6, 0.2, hw - 0.5, -0.42, 0.36, 0);
    this.body.recomputeMassPropertiesFromColliders(); // Rapier ne l'actualise sinon qu'au premier pas du monde
    this.readChassis();
  }

  private readChassis(): void {
    const c = this.ch;
    const t = this.body.translation();
    const q = this.body.rotation();
    const v = this.body.linvel();
    const w = this.body.angvel();
    c.pos.set(t.x, t.y, t.z);
    c.quat.set(q.x, q.y, q.z, q.w);
    c.vel.set(v.x, v.y, v.z);
    c.angVel.set(w.x, w.y, w.z);
    c.up.set(0, 1, 0).applyQuaternion(c.quat);
    c.fwd.set(1, 0, 0).applyQuaternion(c.quat);
    c.right.set(0, 0, 1).applyQuaternion(c.quat);
  }

  get rpm(): number {
    return this.engine.rpm;
  }

  /** Patinage d'embrayage (tr/min) : régime moteur - régime de l'arbre primaire (0 quand l'embrayage est collé ou au point mort). */
  get clutchSlipRpm(): number {
    return this.gearbox.total === 0 ? 0 : (this.engine.omega - this.inputOmega) * RAD_TO_RPM;
  }

  /** Vitesse de roue moyenne des roues motrices ramenée au sol (m/s). */
  get drivenWheelSpeed(): number {
    return 0.5 * (this.corners[2].omega + this.corners[3].omega) * this.corners[2].reff;
  }

  /** Écart de vitesse (rad/s, sur l'arbre primaire) que le synchro du rapport visé doit absorber. */
  private syncDelta(gear: number): number {
    const wOut = this.gearbox.finalRatio * 0.5 * (this.corners[2].omega + this.corners[3].omega);
    return Math.abs(this.gearbox.ratioOf(clamp(gear, -1, this.gearbox.gearCount)) * wOut - this.inputOmega);
  }

  /** Remet la voiture au-dessus du sol à (x, z) avec le cap `yaw` ; le moteur reste en marche s'il l'était. */
  reset(x = 0, z = 0, yaw = 0): void {
    const wasRunning = this.engine.running && !this.engine.dead;
    this.body.setTranslation({ x, y: 0.7, z }, true);
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.corners.forEach((c) => c.reset());
    this.brakes.reset();
    this.fuel.reset();
    this.damage.reset();
    this.electrical.reset(this.electrical.soc); // la charge de la batterie est conservée (essais), sa santé est rétablie
    this.exhaustTemp = 20;
    this.impactImpulse = 0;
    this.lastMass = 0; // force la remise à jour de la masse au prochain pas
    this.events.length = 0;
    if (!wasRunning) this.engine.reset(); // un moteur qui tourne continue de tourner : rien n'est relancé artificiellement
    else {
      this.engine.health = 1;
      this.engine.plugs.fill(true);
    }
    this.gearbox.reset();
    this.clutch.reset();
    this.tires.forEach((t) => t.reset());
    this.pumpPlugged = true;
    this.diffTempC = 20;
    this.driveL = this.driveR = 0;
    this.auto.reset();
    this.crash.reset();
    this.crashVersion = this.crash.version;
    this.panels.forEach((p) => p.reset());
    this.harness.reset();
    this.cooling.reset();
    this.shafts.reset();
    this.windowTarget = 0;
    this.windshieldOk = true;
    this.loose.length = 0;
    this.physics.clearDebris();
    this.steerAngle = 0;
    this.readChassis();
  }

  /** Redresse la tôle et remplace les pièces cassées, sans bouger la voiture. */
  repair(): void {
    const p = this.body.translation();
    const { ch, crash: k } = this;
    // la caisse retrouve sa longueur : on l'écarte d'abord de ce qu'elle touche
    const room = (a: number, b: number): number => (a > 0.02 ? -(a + 0.6) : 0) + (b > 0.02 ? b + 0.6 : 0);
    const along = room(k.regionCrush('avant'), k.regionCrush('arrière'));
    const side = along ? 0 : room(k.regionCrush('droite'), k.regionCrush('gauche'));
    const yaw = Math.atan2(-ch.fwd.z, ch.fwd.x);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    this.reset(p.x + c * along + s * side, p.z - s * along + c * side, yaw);
  }

  /** Essai de choc comme au laboratoire : voiture tractée, moteur coupé, au point mort, lâchée à `speed` (m/s, repère châssis). */
  launch(x: number, z: number, yaw: number, forward: number, side = 0): void {
    if (this.engine.ignition) this.engine.ignition = this.engine.starter = false;
    this.engine.reset();
    this.reset(x, z, yaw);
    this.body.setTranslation({ x, y: this.spec.cgHeight, z }, true);
    this.readChassis();
    const v = this.ch.fwd.clone().multiplyScalar(forward).addScaledVector(this.ch.right, side);
    this.body.setLinvel({ x: v.x, y: 0, z: v.z }, true);
    for (const c of this.corners) c.omega = forward / c.reff;
    this.shafts.carrier = 0.5 * (this.corners[2].omega + this.corners[3].omega);
    this.prevSpeed = forward;
    this.readChassis();
    this.prevVel.copy(this.ch.vel);
    this.accFilt.set(0, 0, 0);
    this.lastMass = this.sprungMass;
  }

  panel(id: PanelId): HingedPanel {
    return this.panels.find((p) => p.spec.id === id)!;
  }

  private readonly gone = (id: PanelId): boolean => {
    const p = this.panel(id);
    return p.detached || p.angle > (p.spec.strut ? 0.25 : 0.06);
  };

  private readonly react = (F: Vector3, at: Vector3): void => {
    const h = this.physics.world.timestep;
    this.body.applyImpulse({ x: F.x * h, y: F.y * h, z: F.z * h }, true);
    const t = this.disp.crossVectors(at, F).multiplyScalar(h);
    this.body.applyTorqueImpulse({ x: t.x, y: t.y, z: t.z }, true);
  };

  /** Choc de la tôle et des roues contre les obstacles, portières, puis conséquences sur les pièces. */
  private stepBody(dt: number): void {
    const { ch, crash } = this;
    this.corners.forEach((c, i) => {
      const w = this.wheelBox[i];
      w.axle.copy(c.axleDir);
      w.fwd.crossVectors(ch.up, w.axle).negate();
    });
    const out = crash.step(dt, ch, this.lastMass || this.sprungMass, this.spec.inertia, this.physics.props, this.wheelBox, this.gone);
    if (out) {
      this.body.applyImpulse({ x: out.J.x, y: out.J.y, z: out.J.z }, true);
      this.body.applyTorqueImpulse({ x: out.L.x, y: out.L.y, z: out.L.z }, true);
      // biellette de direction ou bras : il plie quand le moment autour du pivot dépasse ce que le tube supporte
      this.corners.forEach((c, i) => {
        const limit = c.axle.steered ? 3000 : 5000;
        const M = crash.wheelMoment[i];
        // jante écrasée contre un obstacle : le pneu se déchire et se vide
        if (crash.wheelForce[i] > 52000) this.tires[i].burst = true;
        if (Math.abs(M) > limit) c.bent = clamp(c.bent + Math.sign(M) * Math.min((Math.abs(M) - limit) / limit, 2) * 3 * dt, -0.5, 0.5);
      });
    }
    for (const p of this.panels) {
      const power = this.harness.get('vitres').V > 7;
      if (p.spec.id !== 'capot' && p.spec.id !== 'coffre' && power) p.glass = clamp(p.glass + Math.sign(this.windowTarget - p.glass) * Math.min(0.35 * dt, Math.abs(this.windowTarget - p.glass)), 0, 1);
      if (!p.step(dt, ch, crash, this.physics, this.react)) continue;
      // charnière arrachée : le panneau devient un corps libre, avec la vitesse qu'il avait
      const q = new Quaternion().setFromAxisAngle(p.axis, p.angle).premultiply(ch.quat);
      const pos = p.hinge.clone().applyQuaternion(ch.quat).add(ch.pos);
      const spin = p.axis.clone().applyQuaternion(ch.quat).multiplyScalar(p.rate).add(ch.angVel);
      const vel = ch.vel.clone().add(this.disp.crossVectors(ch.angVel, this.at.copy(pos).sub(ch.pos)));
      this.loose.push({ id: p.spec.id, body: this.physics.addDebris(pos, q, p.spec.half, new Vector3(...p.spec.center), p.spec.mass, vel, spin) });
    }
    if (crash.version !== this.crashVersion) {
      this.crashVersion = crash.version;
      this.consequences();
    }
  }

  private shift(x: number, y: number, z: number): number {
    return this.crash.dispAt(this.at.set(x, y, z), this.disp).length();
  }

  /** Ce que la tôle enfoncée abîme derrière elle : phares, câbles, radiateur, batterie, vitres, moteur. */
  private consequences(): void {
    const h = this.harness;
    for (const [side, z] of [['G', -0.7], ['D', 0.7]] as const) {
      const d = this.shift(1.84, 0.2, z);
      const beam = side === 'G' ? h.beamL : h.beamR;
      const turn = side === 'G' ? h.turnL : h.turnR;
      if (d > 0.07) beam.ok = turn[0].ok = false; // l'optique éclate
      const c = h.get(side === 'G' ? 'phareG' : 'phareD');
      if (d > 0.22) c.short = true; // le câble est pincé contre la tôle
      if (this.shift(-2.2, 0.29, z * 1.15) > 0.07) turn[1].ok = false;
    }
    if (this.shift(-2.3, 0.29, 0) > 0.14) h.get('arriere').cut = h.get('stop').cut = true;
    if (this.shift(2.05, 0.1, 0.6) > 0.2) h.get('jour').cut = true;
    const rad = Math.max(this.shift(1.95, -0.05, -0.2), this.shift(1.95, -0.05, 0.2));
    if (rad > 0.1) this.cooling.leak = Math.max(this.cooling.leak, 0.5 * (rad - 0.1));
    if (rad > 0.24) h.get('ventilateur').cut = true;
    const bat = this.shift(1.66, 0.0, 0.34);
    if (bat > 0.12) this.damage.battery = Math.min(this.damage.battery, clamp(1.3 - 2.6 * bat, 0, 1));
    // au-delà d'environ 55 cm, le choc atteint le moteur lui-même
    const block = this.crash.regionCrush('avant');
    if (block > 0.55) this.damage.engine = Math.min(this.damage.engine, clamp(1 - 4 * (block - 0.55), 0, 1));
    if (Math.max(this.shift(0.35, 0.63, 0), this.shift(-0.05, 0.79, 0.5), this.shift(-0.05, 0.79, -0.5), this.shift(0.7, 0.44, 0)) > 0.025 || block > 0.45) this.windshieldOk = false; // la secousse d'un gros choc frontal suffit à le fendre
  }

  /** Souffle d'explosion sur la voiture elle-même : impulsion vers le haut et à l'opposé du réservoir, avec un moment. */
  private applyBlast(center: { x: number; y: number; z: number }, deltaV: number): void {
    const p = this.body.translation();
    const dir = new Vector3(p.x - center.x, p.y - center.y + 1.4, p.z - center.z).normalize();
    const m = this.lastMass || this.sprungMass;
    const J = dir.multiplyScalar(m * deltaV);
    this.body.applyImpulse({ x: J.x, y: J.y, z: J.z }, true);
    // le réservoir est derrière le centre de gravité : le souffle fait basculer la voiture (r × J)
    const r = new Vector3(center.x - p.x, center.y - p.y, center.z - p.z);
    const tq = r.cross(J).multiplyScalar(0.6);
    this.body.applyTorqueImpulse({ x: tq.x, y: tq.y, z: tq.z }, true);
    this.physics.addBlast(center, deltaV);
    this.damage.onExplosion();
  }

  /** Avance la voiture d'un pas de physique. La simulation du monde (`physics.step()`) est appelée ensuite par l'appelant. */
  step(dt: number, inp: DriveInputs): void {
    this.readChassis();
    const ch = this.ch;
    const e = this.engine;
    const spec = this.spec;
    this.speed = ch.vel.dot(ch.fwd);
    const aLong = (this.speed - this.prevSpeed) / dt;
    this.prevSpeed = this.speed;
    this.longDecel += (-Math.sign(this.speed || 1) * aLong - this.longDecel) * (1 - Math.exp(-dt / 0.04));

    // ---- contact / démarreur ----
    if (inp.toggleIgnition) {
      if (e.ignition) {
        e.ignition = false;
        e.starter = false;
      } else {
        e.ignition = true;
        e.starter = !inp.ignitionOnly; // contact seul : pas de démarreur (la voiture peut démarrer à l'élan)
        this.starterTime = 0;
      }
    }
    if (e.starter) {
      this.starterTime += dt;
      if (this.starterTime > 6) e.starter = false;
    }
    // essais électriques et poussée
    if (inp.batteryDrain) {
      const levels = [0.6, 0.35, 0.2, 0.08, 0.0];
      this.electrical.setCharge(levels.find((l) => l < this.electrical.soc - 0.01) ?? 0);
    }
    if (inp.batteryCharge) {
      this.electrical.setCharge(1);
      this.damage.battery = 1;
    }
    if (inp.toggleHeadlights) this.electrical.headlights = !this.electrical.headlights;
    const hs = this.harness;
    if (inp.turnLeft) [hs.leftOn, hs.rightOn] = [!hs.leftOn, false];
    if (inp.turnRight) [hs.rightOn, hs.leftOn] = [!hs.rightOn, false];
    if (inp.hazard) hs.hazard = !hs.hazard;
    if (inp.doors) for (const id of ['porteG', 'porteD'] as const) this.panel(id).toggle();
    if (inp.push) {
      const m = this.lastMass || this.sprungMass;
      const J = ch.fwd.clone().multiplyScalar(m * 2.5);
      this.body.applyImpulse({ x: J.x, y: 0, z: J.z }, true);
    }

    // ---- carburant, chocs, feu ----
    if (this.lastMass === 0) {
      this.prevVel.copy(ch.vel);
      this.lastMass = this.sprungMass;
    }
    this.accWorld.copy(ch.vel).sub(this.prevVel).multiplyScalar(1 / dt);
    this.prevVel.copy(ch.vel);
    this.accFilt.lerp(this.accWorld, 1 - Math.exp(-dt / 0.03));
    this.invQuat.copy(ch.quat).invert();
    this.gApp.set(0, -GRAVITY, 0).sub(this.accFilt).applyQuaternion(this.invQuat); // gravité apparente dans le repère châssis
    this.stepBody(dt);
    this.impactImpulse = this.impactImpulse * Math.exp(-dt / 0.15) + (this.physics.impactForce + this.crash.total) * dt;
    this.impactDeltaV = this.impactImpulse / this.lastMass;
    // le réservoir ne se perce que si la tôle arrive jusqu'à lui (ou si la voiture est frappée de plein fouet par-dessous)
    const t0 = spec.fuel.tank;
    const tankHit = this.impactDeltaV > 6 && this.shift(t0.cx - t0.lx / 2, t0.cy, 0) > 0.22 ? this.impactDeltaV : Math.min(this.impactDeltaV, 5);
    this.exhaustTemp = e.exhaustTempC; // température réelle du collecteur d'échappement (modèle moteur)
    const fctx = {
      dt,
      gApp: { x: this.gApp.x, y: this.gApp.y, z: this.gApp.z },
      engine: { running: e.running, rpm: e.rpm, load: e.load, pedal: e.pedal, fuelCut: e.fuelCut, fuelFlowKgs: e.fuelFlowKgs },
      pos: { x: ch.pos.x, y: ch.pos.y, z: ch.pos.z },
      quat: ch.quat,
      vel: { x: ch.vel.x, y: ch.vel.y, z: ch.vel.z },
      exhaustTemp: this.exhaustTemp,
      maxDiscTemp: Math.max(...this.brakes.discT),
      impactDeltaV: tankHit,
      refuel: !!inp.refuel,
      stationary: ch.vel.length() < 1.5,
    };
    if (inp.puncture) this.fuel.puncture();
    if (inp.ignite) this.fuel.ignite('manuel');
    if (inp.explode) this.fuel.explode(fctx);
    this.fuel.update(fctx);
    for (const ev of this.fuel.drainEvents()) {
      this.events.push(ev);
      if (ev.type === 'explosion') this.applyBlast(ev.center, ev.deltaV);
    }
    if (this.impactDeltaV > 12 && !this.hardImpactLatched) {
      this.hardImpactLatched = true;
      this.damage.onHardImpact();
    } else if (this.impactDeltaV < 3) this.hardImpactLatched = false;
    this.damage.update(dt, this.fuel.carFire);
    // la pompe tourne avec la tension de bord et n'aspire que s'il y a du liquide à la crépine : la suite est affaire de pression
    e.rail.volts = this.harness.get('pompe').V;
    e.rail.wet = !this.fuel.dry;
    e.health = this.damage.engine;
    e.dead = this.damage.engineDead;
    this.brakes.failFront = this.damage.frontLineFailed;
    this.brakes.failRear = this.damage.rearLineFailed;
    const cool = this.cooling;
    cool.step(dt, { wallHeat: Math.max(e.power.wall, 0), frictionHeat: e.power.friction, rpm: e.rpm, speed: this.speed, fanOmega: this.harness.fanOmega });
    e.wallK = cool.wallK;
    e.oilDrag = cool.drag;
    if (e.running) this.damage.engine = Math.max(0, this.damage.engine - cool.wear * dt);
    if (e.rpm > 8300) this.damage.onOverrev(dt, e.rpm);
    this.corners.forEach((c, i) => (c.gripScale = this.damage.gripScale(i) * this.tires[i].grip()));

    // ---- pédales, boîte, embrayage ----
    let throttle = inp.throttle;
    let brake = inp.brake;
    if (this.assisted) {
      const out = this.auto.update(dt, {
        rawThrottle: inp.throttle,
        rawBrake: inp.brake,
        speed: this.speed,
        rpm: e.rpm,
        running: e.running,
        gear: this.gearbox.gear,
        targetGear: this.gearbox.targetGear,
        isShifting: this.gearbox.isShifting,
        gearCount: this.gearbox.gearCount,
        ratioOf: (g) => this.gearbox.ratioOf(g),
        shiftTime: spec.gearbox.shiftTime,
      });
      if (out.gearRequest !== null) this.gearbox.request(out.gearRequest, this.clutch.engagement(), true, this.syncDelta(out.gearRequest));
      const target = this.clutch.pedalForEngagement(out.clutchEngagement);
      const d = target - this.clutch.pedal;
      this.clutch.pedal += clamp(d, -3.5 * dt, 10 * dt);
      if (out.reverse) {
        throttle = inp.brake;
        brake = inp.throttle;
      }
      if (out.throttleCut) throttle = 0;
    } else {
      this.clutch.pedal = inp.clutch;
      let target: number | null = null;
      if (inp.gearTarget !== null) target = inp.gearTarget;
      else if (inp.shiftUp) target = this.gearbox.targetGear + 1;
      else if (inp.shiftDown) target = this.gearbox.targetGear - 1;
      if (target !== null && !(target === -1 && Math.abs(this.speed) > 2)) {
        this.gearbox.request(target, this.clutch.engagement(), false, this.syncDelta(target));
      }
    }
    this.gearbox.update(dt);
    this.throttleEff = throttle;
    this.brakeEff = brake;
    e.pedal = throttle;

    // ---- direction ----
    const speedAbs = Math.abs(this.speed);
    const maxA = this.steerAssist
      ? (spec.steering.maxAngle - 0.09) / (1 + (speedAbs / 9) * (speedAbs / 9)) + 0.09
      : spec.steering.maxAngle;
    const target = inp.steer * maxA;
    this.steerAngle += clamp(target - this.steerAngle, -3 * dt, 3 * dt);
    const [sl, sr] = ackermann(this.steerAngle, spec.wheelbase, 2 * spec.front.trackHalf, spec.steering.ackermann);
    this.corners[0].steer = sl;
    this.corners[1].steer = sr;

    // ---- freins ----
    const [fl, fr, rl, rr] = this.corners;
    const wheelStates = this.corners.map((c) => ({ omega: c.omega, radius: c.reff }));
    this.brakes.hydraulics(dt, { brake, handbrake: inp.handbrake, engineRunning: e.running, manifoldLoad: e.load, longDecel: this.longDecel }, wheelStates);
    this.corners.forEach((c, i) => (c.brakeCmd = this.brakes.torque[i]));

    // ---- coins : contact, pneus, suspensions ----
    this.acc.force.set(0, 0, 0);
    this.acc.torque.set(0, 0, 0);
    fl.update(dt, ch, this.cast, fr.z, this.acc);
    fr.update(dt, ch, this.cast, fl.z, this.acc);
    rl.update(dt, ch, this.cast, rr.z, this.acc);
    rr.update(dt, ch, this.cast, rl.z, this.acc);

    // ---- aérodynamique ----
    const v2 = ch.vel.length();
    this.acc.force.addScaledVector(ch.vel, -0.5 * spec.aero.rho * spec.aero.cdA * v2);
    this.acc.force.addScaledVector(ch.up, -0.5 * spec.aero.rho * spec.aero.clA * v2 * v2);

    // ---- circuit électrique : démarreur, alternateur, consommateurs, calculateur ----
    const el = this.electrical;
    const moving = this.panels.filter((p) => (p.spec.id === 'porteG' || p.spec.id === 'porteD') && !p.detached && Math.abs(p.glass - this.windowTarget) > 0.002).length;
    const amps = this.harness.step(dt, {
      volts: el.voltage,
      ignition: e.ignition,
      running: e.running,
      ecuOn: el.ecuPowered,
      lights: el.headlights,
      braking: brake > 0.05,
      left: this.harness.leftOn,
      right: this.harness.rightOn,
      pump: this.pumpPlugged,
      fan: this.cooling.fan && e.ignition,
      abs: this.brakes.absActive.some(Boolean),
      windows: moving,
    });
    el.step(dt, { harness: amps, ignition: e.ignition, starterCmd: e.starter, engineOmega: e.omega, running: e.running, braking: brake > 0.1, health: this.damage.battery });
    const ecu = this.harness.get('calculateur');
    e.ecuPowered = el.ecuPowered && !ecu.blown && !ecu.cut;
    e.starterTorque = this.electrical.starterTorque;
    e.alternatorTorque = this.electrical.alternatorTorque;

    // ---- moteur + chaîne cinématique ----
    const Te = e.computeNetTorque(dt);
    const gb = spec.gearbox;
    const G = this.gearbox.total;
    const out = this.shafts.step({
      dt,
      engineOmega: e.omega,
      engineInertia: spec.engine.inertia,
      engineTorque: Te,
      clutchCapacity: this.clutch.capacity(),
      ratio: G,
      finalRatio: this.gearbox.finalRatio,
      efficiency: gb.efficiency,
      inputInertia: gb.inputInertia,
      propInertia: gb.propInertia,
      wheelInertia: rl.axle.tire.wheelInertia,
      wL: rl.omega,
      wR: rr.omega,
      resistL: rl.resist0,
      resistR: rr.resist0,
      kL: rl.kImpl,
      kR: rr.kImpl,
      diff: spec.diff,
    });
    this.clutchTorque = out.clutchTorque;
    this.driveL = out.driveL;
    this.driveR = out.driveR;
    this.clutch.heat(dt, out.clutchTorque, G !== 0 ? e.omega - out.inputOmega : 0);
    // huile du pont : disques de l'autobloquant qui glissent + pertes d'engrènement ; ≈ 18 kg d'acier et d'huile
    const diffHeat = Math.abs(0.5 * (out.driveL - out.driveR) * (rl.omega - rr.omega)) + 0.35 * (1 - gb.efficiency) * Math.abs(out.clutchTorque * out.inputOmega);
    this.diffTempC += ((diffHeat - (10 + 1.5 * speedAbs) * (this.diffTempC - 20)) * dt) / 9000;
    const speedMs = ch.vel.length();
    const wLold = rl.omega;
    const wRold = rr.omega;
    rl.commitSpin(dt, wLold + out.dWL);
    rr.commitSpin(dt, wRold + out.dWR);
    for (const c of [fl, fr]) {
      const dw = -c.resist0 / (c.axle.tire.wheelInertia / dt + c.kImpl);
      c.commitSpin(dt, c.omega + dw);
    }
    e.integrate(dt, out.clutchTorque);
    const kp = 1 - Math.exp(-dt / 0.35);
    this.clutchPower += (out.clutchTorque * e.omega - this.clutchPower) * kp;
    this.wheelPower += (out.driveL * rl.omega + out.driveR * rr.omega - this.wheelPower) * kp;
    // supports élastiques : bloc de 9 kg·m², 9 Hz, amorti à 15 %
    const wm = 2 * Math.PI * 9;
    this.mountRate += dt * (e.netTorque / 9 - wm * wm * this.mountAngle - 2 * 0.15 * wm * this.mountRate);
    this.mountAngle += dt * this.mountRate;
    // échauffement des freins : énergie réellement dissipée par le frottement de garniture
    this.brakes.thermal(dt, this.corners.map((c) => ({ omega: c.omega, radius: c.reff })), this.corners.map((c) => c.brakeSigned), speedMs);
    this.corners.forEach((c, i) => (c.temp = this.brakes.discT[i]));
    this.corners.forEach((c, i) => this.tires[i].update(dt, { slipPower: c.slipPower, fn: c.fn, speed: speedMs, inContact: c.inContact }));

    // réactions sur le châssis : couples d'essieu (entraînement - frein) et réaction du groupe moteur/boîte
    const tq = this.tmp;
    const axleTorque = [-fl.brakeSigned, -fr.brakeSigned, out.driveL - rl.brakeSigned, out.driveR - rr.brakeSigned];
    this.corners.forEach((c, i) => {
      tq.copy(c.axleDir).multiplyScalar(-axleTorque[i]);
      this.acc.torque.add(tq);
    });
    tq.copy(ch.fwd).multiplyScalar(out.clutchTorque * this.gearbox.ratio);
    this.acc.torque.add(tq);

    // ---- angles d'arbres pour le rendu ----
    const wC = this.shafts.carrier;
    const wIn = G !== 0 ? G * this.shafts.carrier : e.omega * this.clutch.engagement();
    this.inputOmega = wIn;
    this.inputAngle = wrap(this.inputAngle + wIn * dt, TAU);
    this.carrierAngle = wrap(this.carrierAngle + wC * dt, TAU);
    this.propAngle = wrap(this.propAngle + this.gearbox.finalRatio * wC * dt, TAU);
    this.spiderAngle = wrap(this.spiderAngle + 0.5 * (rl.omega - rr.omega) * dt, TAU);
    for (let k = 0; k < this.gearAngles.length; k++) {
      this.gearAngles[k] = wrap(this.gearAngles[k] + (wIn / this.gearbox.forward[k]) * dt, TAU);
    }

    // ---- carburant : masse variable et couple dû au déport du carburant (réservoir derrière l'essieu, ballottement) ----
    const mTot = this.sprungMass + this.fuel.massDelta - this.panels.reduce((m, p) => m + (p.detached ? p.spec.mass : 0), 0);
    if (Math.abs(mTot - this.lastMass) > 0.4) {
      this.body.setAdditionalMassProperties(mTot, { x: 0, y: 0, z: 0 }, { x: spec.inertia.roll, y: spec.inertia.yaw, z: spec.inertia.pitch }, { x: 0, y: 0, z: 0, w: 1 }, true);
      this.lastMass = mTot;
    }
    const gCh = this.tmpV.set(0, -GRAVITY, 0).applyQuaternion(this.invQuat);
    const wt = this.fuel.weightTorque({ x: gCh.x, y: gCh.y, z: gCh.z });
    this.acc.torque.add(this.tmpV.set(wt.x, wt.y, wt.z).applyQuaternion(ch.quat));

    // ---- application au châssis ----
    const F = this.acc.force;
    const T = this.acc.torque;
    this.body.applyImpulse({ x: F.x * dt, y: F.y * dt, z: F.z * dt }, true);
    this.body.applyTorqueImpulse({ x: T.x * dt, y: T.y * dt, z: T.z * dt }, true);
  }
}
