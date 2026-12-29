import * as THREE from 'three';
import { Controls } from './input/controls';
import { CarView, type BodyMode } from './render/carView';
import { CameraRig } from './render/cameras';
import { createMaterials } from './render/materials';
import { exportAdjustments, loadCarModel, type FitTarget } from './render/carModel';
import { CRASH_SITE, GameScene } from './render/scene';
import { Shards } from './render/shards';
import { ContactShadow } from './render/contactShadow';
import { DriveFx } from './render/driveFx';
import { FuelFx } from './render/fuelFx';
import { SkidMarks } from './render/skidMarks';
import { SYSTEMS, type System } from './render/focus';
import { LivePip } from './render/livePip';
import { PHYSICS_DT, PhysicsWorld } from './sim/world';
import { Vehicle, type DriveInputs } from './sim/vehicle';
import { DriveBar } from './ui/driveBar';
import { Hud } from './ui/hud';
import { RATES, SHOTS, TechUi } from './ui/techUi';
import { sportCoupe } from './vehicles/sportCoupe';

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

async function boot(): Promise<void> {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const loadMsg = document.getElementById('loadmsg')!;
  try {
    const physics = await PhysicsWorld.create();
    const gs = new GameScene(canvas);
    gs.addProps(physics);
    const vehicle = new Vehicle(sportCoupe, physics);
    loadMsg.textContent = 'Génération des pneus, jantes, freins, suspensions, moteur et carrosserie…';
    await nextFrame();
    const mats = createMaterials(gs.renderer.capabilities.getMaxAnisotropy());
    const view = new CarView(vehicle, mats);
    gs.scene.add(view.root);
    const contact = new ContactShadow();
    gs.scene.add(contact.group);
    const fx = new FuelFx(() => gs.renderer.domElement.height);
    gs.scene.add(fx.group);
    const driveFx = new DriveFx(() => gs.renderer.domElement.height);
    gs.scene.add(driveFx.group);
    const shards = new Shards();
    gs.scene.add(shards.mesh);
    gs.addBeams(view.root);
    const skids = new SkidMarks();
    gs.scene.add(skids.mesh);

    const hud = new Hud();
    // modèle 3D optionnel : déposé dans public/models/car (manifest.json + .glb), sinon la carrosserie procédurale reste en place
    const f = vehicle.corners[0];
    const r = vehicle.corners[2];
    const target: FitTarget = {
      wheelbase: sportCoupe.wheelbase,
      frontX: f.x,
      rearX: r.x,
      wheelCenterY: -sportCoupe.cgHeight + (sportCoupe.front.tire.radius + sportCoupe.rear.tire.radius) / 2,
      trackHalf: (sportCoupe.front.trackHalf + sportCoupe.rear.trackHalf) / 2,
      wheelRadius: (sportCoupe.front.tire.radius + sportCoupe.rear.tire.radius) / 2,
      length: sportCoupe.length,
    };
    let modelRes = null as Awaited<ReturnType<typeof loadCarModel>>;
    try {
      loadMsg.textContent = 'Recherche d’un modèle 3D de voiture…';
      modelRes = await loadCarModel(`${import.meta.env.BASE_URL}models/car/`, target, mats);
      if (modelRes) {
        view.attachModel(modelRes);
        const c = modelRes.manifest.credit;
        if (c) hud.setCredit(`« ${c.title ?? 'Modèle 3D'} » par ${c.author ?? '?'} (${c.source ?? ''}), ${c.license ?? ''}. Modifié : recalé, repeint, roues remplacées par les roues simulées.`);
      }
    } catch (err) {
      console.warn('[modèle 3D] échec du chargement, carrosserie procédurale conservée :', err);
    }

    const controls = new Controls();
    const rig = new CameraRig(gs.camera, canvas, controls);
    const pip = new LivePip(gs.renderer, gs.scene, view);
    let rateIdx = 0;
    let tech: System | null = null;
    canvas.focus();

    // interpolation visuelle entre deux pas physiques (la physique tourne à 240 Hz fixe)
    const prevP = new THREE.Vector3();
    const curP = new THREE.Vector3();
    const prevQ = new THREE.Quaternion();
    const curQ = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const eye = new THREE.Vector3();
    const readBody = (p: THREE.Vector3, q: THREE.Quaternion): void => {
      const t = vehicle.body.translation();
      const r = vehicle.body.rotation();
      p.set(t.x, t.y, t.z);
      q.set(r.x, r.y, r.z, r.w);
    };
    readBody(curP, curQ);
    prevP.copy(curP);
    prevQ.copy(curQ);

    let bodyMode: BodyMode = 0;
    let acc = 0;
    let last = performance.now();

    const setTech = (sys: System | null): void => {
      const from = tech;
      tech = sys;
      ui3d.show(sys);
      if (sys) {
        if (view.hoodOpen) view.setHood(false);
        bodyMode = 1;
        view.setBodyMode(1);
        view.setFocus(sys);
        rig.technical(SHOTS[sys], from === null);
        gs.setStudio(true);
      } else {
        bodyMode = 0;
        view.setBodyMode(0);
        gs.setStudio(false);
        rig.chase();
        rateIdx = 0;
        ui3d.setRate(0);
      }
      contact.group.visible = !sys;
    };
    const cycleRate = (): void => {
      rateIdx = (rateIdx + 1) % RATES.length;
      ui3d.setRate(rateIdx);
    };
    const night = (): void => gs.setNight(!gs.night);
    /** Essai de choc : la voiture est tractée comme au laboratoire puis lâchée ; ralenti automatique au contact. */
    let trial: { t: number; hit: boolean } | null = null;
    const crash = (kind: 'wall' | 'pole' | 'parking'): void => {
      const { wall, pole } = CRASH_SITE;
      const lead = 0.45; // s avant le contact
      if (kind === 'pole') {
        const s = 32 / 3.6;
        vehicle.launch(pole.x + 0.12, pole.z - 0.127 - 1.0 - s * lead * 0.6, 0, 0, s);
      } else {
        const s = (kind === 'wall' ? 56 : 8) / 3.6;
        vehicle.launch(wall.x - 1.2 - 2.24 - s * lead, wall.z, 0, s);
      }
      readBody(curP, curQ);
      prevP.copy(curP);
      prevQ.copy(curQ);
      acc = 0;
      shards.reset();
      trial = { t: 0, hit: false };
      rateIdx = 0;
      ui3d.setRate(0);
      rig.technical(kind === 'pole' ? { target: [0, 0.05, 0.2], az: 116, el: 30, dist: 5.6 } : { target: [1.0, 0.0, 0], az: 74, el: 16, dist: 4.9 }, true);
    };
    const repair = (): void => {
      vehicle.repair();
      shards.reset();
      trial = null;
      if (!tech) rig.chase();
      readBody(curP, curQ);
      prevP.copy(curP);
      prevQ.copy(curQ);
    };
    const ui3d = new TechUi(view.mech, { setTech, cycleRate, ignition: () => controls.tap('i'), zoom: (s) => rig.technical(s), night, isNight: () => gs.night, crash, repair }, canvas);
    const bar = new DriveBar(vehicle, { night, isNight: () => gs.night, crash, repair }, canvas);
    setTech('ensemble'); // on arrive sur la mécanique : « Conduire » (Entrée) pour prendre le volant

    const frame = (now: number): void => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const { drive, ui } = controls.update(dt, Math.abs(vehicle.speed));
      if (ui.reset) {
        vehicle.reset(0, 0, 0);
        fx.reset();
        driveFx.reset();
        skids.reset();
        shards.reset();
        trial = null;
        hud.reset();
      }
      if (ui.camera) {
        if (tech) setTech(null);
        else if (rig.mode === 4) rig.chase();
        else rig.next();
      }
      if (ui.toggleTech) setTech(tech ? null : 'ensemble');
      if (ui.techStep) setTech(tech ? SYSTEMS[(SYSTEMS.indexOf(tech) + ui.techStep + SYSTEMS.length) % SYSTEMS.length] : 'ensemble');
      if (ui.cycleRate) cycleRate();
      if (ui.toggleNight) night();
      if (ui.bodyMode && !tech) {
        bodyMode = ((bodyMode + 1) % 4) as BodyMode;
        view.setBodyMode(bodyMode);
      }
      if (ui.toggleAssist) vehicle.assisted = !vehicle.assisted;
      if (ui.toggleSteerAssist) vehicle.steerAssist = !vehicle.steerAssist;
      if (ui.toggleDebug) hud.toggleDebug();
      if (ui.toggleHelp) hud.toggleHelp();
      if (ui.toggleHood && !tech) view.setHood(!view.hoodOpen);
      if (ui.toggleAbs) vehicle.brakes.absEnabled = !vehicle.brakes.absEnabled;
      if (ui.biasDelta) vehicle.brakes.adjustBias(ui.biasDelta);

      // essai de choc : ralenti ×1/20 pendant que la tôle s'écrase, puis retour au temps réel
      if (trial) {
        if (!trial.hit && vehicle.crash.total > 0) {
          trial.hit = true;
          trial.t = 0;
          rateIdx = 2;
          ui3d.setRate(2);
        } else if (trial.hit) {
          trial.t += dt * RATES[rateIdx];
          if (trial.t > 0.17) {
            trial = null;
            rateIdx = 0;
            ui3d.setRate(0);
          }
        }
      }
      const rate = RATES[rateIdx];
      const simDt = dt * rate;
      acc += simDt;
      let input: DriveInputs = drive;
      let steps = 0;
      while (acc >= PHYSICS_DT && steps < 24) {
        prevP.copy(curP);
        prevQ.copy(curQ);
        vehicle.step(PHYSICS_DT, input);
        physics.step();
        readBody(curP, curQ);
        // les actions ponctuelles (changement de rapport, contact) ne sont appliquées qu'une fois
        input = { ...input, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false, puncture: false, ignite: false, explode: false, push: false, batteryDrain: false, batteryCharge: false, toggleHeadlights: false, turnLeft: false, turnRight: false, hazard: false, doors: false };
        acc -= PHYSICS_DT;
        steps++;
      }
      if (steps === 24) acc = 0;
      const alpha = acc / PHYSICS_DT;
      pos.lerpVectors(prevP, curP, alpha);
      quat.slerpQuaternions(prevQ, curQ, alpha);
      pip.visible = tech === null && rig.mode === 0 && !hud.debugOn;
      view.slowParts = pip.visible;
      view.update(pos, quat, simDt, rate, PHYSICS_DT - acc);
      contact.update(vehicle, pos, quat);
      gs.syncProps();
      gs.followSun(pos);
      eye.copy(view.eye).applyQuaternion(quat).add(pos);
      for (const ev of vehicle.events.splice(0)) {
        fx.onEvent(ev);
        hud.onFuelEvent(ev);
      }
      fx.update(simDt, vehicle, gs.camera);
      driveFx.update(simDt, vehicle, gs.camera);
      skids.update(simDt, vehicle);
      shards.update(simDt, vehicle);
      gs.updateBeams(vehicle);
      bar.update(dt);
      rig.shake = fx.shake;
      rig.shift = window.innerWidth > 900 ? 172 / window.innerWidth : 0; // recentre la voiture à gauche du panneau
      rig.update(dt, pos, quat, vehicle.ch.vel, eye);
      hud.update(dt, vehicle, rig.name, bodyMode, view.hoodOpen);
      gs.followLamp(pos);
      gs.renderer.render(gs.scene, gs.camera);
      ui3d.update(dt, vehicle, gs.camera, view.root);
      pip.render(ui3d.pip);
      requestAnimationFrame(frame);
    };
    (window as unknown as Record<string, unknown>).driftlab = {
      vehicle,
      physics,
      view,
      rig,
      setTech,
      skids,
      gs,
      crash,
      setRate: (i: number) => (rateIdx = i),
      driveFx,
      model: modelRes,
      /** Après avoir déplacé model.pivot à la main (ex. driftlab.model.pivot.position.x += 0.02), affiche les valeurs à reporter dans manifest.json. */
      adjustments: () => (modelRes ? exportAdjustments(modelRes) : null),
    };
    document.getElementById('loading')!.classList.add('done');
    requestAnimationFrame(frame);
  } catch (err) {
    console.error(err);
    loadMsg.textContent = `Erreur au démarrage : ${err instanceof Error ? err.message : String(err)}`;
  }
}

void boot();
