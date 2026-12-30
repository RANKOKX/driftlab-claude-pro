import * as THREE from 'three';
import { Sound } from './audio/sound';
import { City } from './city/city';
import { Sea } from './city/sea';
import { seaHeight } from './city/waves';
import type { Place } from './city/layout';
import { groundHeight, SEA_Y } from './city/layout';
import { CityMap } from './city/map';
import { Controls } from './input/controls';
import { AutoQuality } from './render/autoQuality';
import { CarView, type BodyMode } from './render/carView';
import { CameraRig } from './render/cameras';
import { createMaterials } from './render/materials';
import { exportAdjustments, loadCarModel, type FitTarget } from './render/carModel';
import { CRASH_SITE, GameScene } from './render/scene';
import { keepScreenColors } from './render/hdr';
import { Pipeline } from './render/pipeline';
import { Planar } from './render/planar';
import { Rain } from './render/rain';
import { Skies } from './render/skies';
import type { WeatherName } from './render/weather';
import { Surround } from './render/surround';
import { Windshield } from './render/windshield';
import { Shards } from './render/shards';
import { ContactShadow } from './render/contactShadow';
import { DriveFx } from './render/driveFx';
import { Field, FuelFx } from './render/fuelFx';
import { LAST } from './render/gpuParticles';
import { SkidMarks } from './render/skidMarks';
import { ARROWS, SYSTEMS, type System } from './render/focus';
import { LivePip } from './render/livePip';
import { clamp } from './sim/math';
import { PHYSICS_DT, PhysicsWorld } from './sim/world';
import { Vehicle, type DriveInputs } from './sim/vehicle';
import { AuditPanel } from './ui/auditPanel';
import { DriveBar } from './ui/driveBar';
import { Hud } from './ui/hud';
import { MapPanel } from './ui/mapPanel';
import { SeeBar } from './ui/seeBar';
import { SettingsMenu, loadSettings, type Settings } from './ui/settings';
import { RATES, SHOTS, TechUi } from './ui/techUi';
import { sportCoupe } from './vehicles/sportCoupe';

const SKIES: WeatherName[] = ['clair', 'nuageux', 'brume', 'pluie', 'orage'];

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

async function boot(): Promise<void> {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const loadMsg = document.getElementById('loadmsg')!;
  try {
    const physics = await PhysicsWorld.create();
    const gs = new GameScene(canvas);
    loadMsg.textContent = 'Construction de la ville…';
    await nextFrame();
    const city = new City(physics, gs.renderer, gs.sunDir);
    gs.scene.add(city.group);
    const pipe = new Pipeline(gs.renderer);
    const skies = (gs.skies = new Skies(gs, city.shadow, pipe));
    const rain = new Rain(city.shadow, skies.air);
    gs.scene.add(rain.group);
    const planar = new Planar(pipe);
    const sea = new Sea(gs.renderer, skies.air, skies.atmosphere, skies.clouds, city.uniforms.uDim);
    gs.scene.add(sea.mesh, sea.plain);
    gs.addProps(physics);
    const vehicle = new Vehicle(sportCoupe, physics);
    loadMsg.textContent = 'Génération des pneus, jantes, freins, suspensions, moteur et carrosserie…';
    await nextFrame();
    const mats = createMaterials(gs.renderer.capabilities.getMaxAnisotropy());
    const view = new CarView(vehicle, mats);
    gs.scene.add(view.root, view.looseWheels);
    const contact = new ContactShadow();
    gs.scene.add(contact.group);
    const host = { renderer: gs.renderer, shade: city.shadow.uniforms, wind: skies.wind, heightAt: (x: number, z: number) => physics.terrain.height(x, z) };
    const fx = new FuelFx(() => gs.renderer.domElement.height, host);
    gs.scene.add(fx.group);
    const driveFx = new DriveFx(() => gs.renderer.domElement.height, host);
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
        if (c) hud.setCredit(`« ${c.title ?? 'Modèle 3D'} » par ${c.author ?? '?'} (${(c.source ?? '').replace(/^https?:\/\//, '')}), ${c.license ?? ''}, modifié`);
      }
    } catch (err) {
      console.warn('[modèle 3D] échec du chargement, carrosserie procédurale conservée :', err);
    }

    const panes = view.glazing;
    const windshield = panes ? new Windshield(panes.windshield, panes.windows, panes.wipers, view.root, view.see, skies.air, mats.rubber, (m) => view.adopt(m, ['electricite', 'carrosserie'])) : null;

    const controls = new Controls();
    const rig = new CameraRig(gs.camera, canvas, controls);
    // la caméra reste au-dessus du sol, et de l'eau
    rig.floor = (x, z) => (x < -575 ? Math.max(groundHeight(x, z), seaHeight(x, z, sea.t.value, sea.state.value) + 0.35) : groundHeight(x, z));
    rig.room = (from, dir, max) => physics.clearance(from, dir, max);
    const pip = new LivePip(pipe, gs.renderer, gs.scene, view);
    let drowned = false;
    vehicle.sea = (x, z) => (x < -575 ? seaHeight(x, z, sea.t.value, sea.state.value) : -99);
    /** 1 à ciel ouvert, 0 si la voiture est sous un pont ou un toit. */
    let roof = 1;
    let roofAt = 0;
    const surround = new Surround(gs.renderer, view.root);
    surround.collect();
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
    const side = new THREE.Vector3();
    const shore = new THREE.Vector3(0, SEA_Y, 0);
    const up = new THREE.Vector3(0, 1, 0);
    /** Plan de la route sous la voiture, pour la réflexion. */
    const flat = { p: new THREE.Vector3(), n: new THREE.Vector3(0, 1, 0) };
    const readBody = (p: THREE.Vector3, q: THREE.Quaternion): void => {
      const t = vehicle.body.translation();
      const r = vehicle.body.rotation();
      p.set(t.x, t.y, t.z);
      q.set(r.x, r.y, r.z, r.w);
    };
    /** Dernier endroit choisi sur la carte : R y ramène. */
    let home: Place = city.place('boulevard');
    vehicle.reset(home.x, home.z, home.yaw, home.y);
    readBody(curP, curQ);
    prevP.copy(curP);
    prevQ.copy(curQ);

    let bodyMode: BodyMode = 0;
    /** Réglage « voir à travers » choisi en conduite, retrouvé en sortant de la vue technique. */
    let seeDrive = 0;
    let acc = 0;
    /** Éclatements de pneus depuis la dernière image, lus par la fumée et le son. */
    const bangs = [0, 0, 0, 0];
    const ear = { inside: false, distance: 6, behind: 1 };
    const cityEar = { pos: new THREE.Vector3(), right: new THREE.Vector3(), inside: false };
    let last = performance.now();

    /** Vue technique : décor assombri façon atelier (réglage), la ville reste visible derrière. */
    const mood = (): void => {
      const on = tech !== null && settings.studio;
      gs.setStudio(on);
      city.setDim(on ? 1 : 0);
    };
    const setTech = (sys: System | null): void => {
      const from = tech;
      tech = sys;
      ui3d.show(sys);
      bodyMode = 0;
      if (sys) {
        if (from === null) view.setTechnical(true, 1);
        view.setFocus(sys);
        rig.technical(SHOTS[sys], from === null);
        mood();
      } else {
        view.setTechnical(false, seeDrive);
        mood();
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
    let day: Settings['hour'] = 'jour';
    const night = (): void => {
      if (!gs.night) day = settings.hour;
      menu.set('hour', gs.night ? (day === 'nuit' ? 'jour' : day) : 'nuit');
    };
    const nextWeather = (): void => menu.set('weather', SKIES[(SKIES.indexOf(skies.weather.name) + 1) % SKIES.length]);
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
    const ui3d = new TechUi(view.mech, { menu: () => menu.toggle(), setTech, cycleRate, ignition: () => controls.tap('i'), zoom: (s) => rig.technical(s), night, isNight: () => gs.night, crash, repair, audit: () => audit.toggle(), map: () => maps.toggle() }, canvas);
    const bar = new DriveBar(vehicle, { night, isNight: () => gs.night, weather: nextWeather, weatherName: () => skies.weather.name, crash, repair, audit: () => audit.toggle(), map: () => maps.toggle() }, canvas);
    const audit = new AuditPanel(sportCoupe, canvas);
    /** Pose la voiture quelque part : tout ce qui traînait de l'endroit précédent disparaît. */
    const travel = (p: Place, clean = true): void => {
      home = p;
      city.life.makeRoom(p.x, p.z);
      vehicle.reset(p.x, p.z, p.yaw, p.y);
      if (clean) {
        fx.reset();
        driveFx.reset();
        skids.reset();
        shards.reset();
        hud.reset();
      }
      trial = null;
      readBody(curP, curQ);
      prevP.copy(curP);
      prevQ.copy(curQ);
      acc = 0;
      if (!tech) rig.chase();
    };
    const map = new CityMap(city.plan);
    const maps = new MapPanel(map, (p) => {
      travel(p);
      if (tech) setTech(null);
    }, canvas);
    view.cockpit.drawMap = (c, w, h, v) => map.draw(c, w, h, v.ch.pos.x, v.ch.pos.z, Math.atan2(-v.ch.fwd.z, v.ch.fwd.x), 420);
    const seeBar = new SeeBar((x) => {
      view.see.target = x;
      if (!tech) seeDrive = x;
    }, canvas);
    const settings = loadSettings();
    const auto = new AutoQuality();
    const sound = new Sound();
    const applySettings = (s: Settings): void => {
      if (s.quality !== 'auto') auto.reset();
      const d = auto.drop;
      gs.setSharpness(s.sharpness * auto.scale);
      const shadows = d > 2 ? (Math.min(s.shadows, 1) as Settings['shadows']) : s.shadows;
      gs.setShadows(shadows);
      city.shadow.quality(shadows);
      const lod = Math.max(0, s.details - Math.max(0, d - 2));
      city.scale = clamp(s.distance / 1400, 0.35, 2) * [0.45, 0.75, 1][lod];
      city.interiors = lod > 0;
      city.life.wanted = [0, 14, 34, 58][s.traffic];
      // chaîne d'image : écran très fin, deux mesures par pixel suffisent
      pipe.options = { ao: d > 3 ? 0 : d > 0 && s.ao > 1 ? 1 : s.ao, bloom: s.bloom, samples: s.edges === 2 && d < 1 ? (gs.renderer.getPixelRatio() > 1.4 ? 2 : 4) : 0, fxaa: s.edges > 0 };
      skies.air.steps = d > 1 ? 0 : [0, 16, 28][s.volumes];
      skies.clouds.quality([512, 768, 1024][s.volumes], [40, 52, 76][s.volumes], [64, 64, 100][s.volumes]);
      skies.haze(s.distance * (d > 2 ? 0.7 : 1));
      surround.enabled = s.reflections > 0 && d < 4;
      planarOn = s.reflections > 1 && d < 2;
      planar.every = d ? 2 : 1;
      planar.scale = s.volumes > 1 && !d ? 0.75 : 0.5;
      sea.fine = d < 4;
      rain.amount = [0.3, 0.6, 1][lod];
      Field.gpu = s.gpuParticles && d < 2;
      weather(s);
      mood();
      driveFx.density = s.smoke;
      driveFx.sparksOn = s.sparks;
      view.mirrors.enabled = s.mirrors && d < 4;
      view.mirrors.every = d ? 3 : 2;
      view.slowParts = s.slowParts;
      ARROWS.on = s.arrows;
      controls.steerSpeed = s.steerSpeed;
      document.body.classList.toggle('nolabels', !s.labels);
      menu.setAuto(s.quality === 'auto' ? 'Si l’image ralentit, le jeu allège d’abord le lissage, puis la brume et les reflets, puis la ville, et enfin la netteté.' : '');
    };
    let planarOn = true;
    /** Temps affiché, et secondes avant le suivant quand il est changeant. */
    let sky = '';
    let spell = 0;
    const weather = (s: Settings, next?: WeatherName): void => {
      const name = next ?? (s.weather === 'variable' ? skies.weather.name : s.weather);
      const key = `${name} ${s.hour}`;
      if (key === sky) return;
      const first = sky === '';
      sky = key;
      const night = s.hour === 'nuit';
      if (night !== gs.night) {
        gs.setNight(night);
        city.setNight(night);
      }
      skies.set(name, s.hour === 'nuit' ? skies.hour : s.hour, first);
    };
    const menu = new SettingsMenu(settings, applySettings, canvas, [{ label: 'Réparer la voiture', run: repair }]);
    city.shadow.patch(view.root, 1);
    city.shadow.patch(city.life.group, 0.5);
    city.shadow.patch(gs.scene);
    keepScreenColors(gs.scene);
    applySettings(settings);
    setTech('ensemble'); // on arrive sur la mécanique : « Conduire » (Entrée) pour prendre le volant

    const frame = (now: number): void => {
      const raw = (now - last) / 1000;
      const dt = clamp(raw, 0, 0.05);
      last = now;
      if (settings.quality === 'auto' && auto.update(raw)) applySettings(settings);
      const { drive, ui } = controls.update(dt, Math.abs(vehicle.speed));
      if (ui.reset) travel(home);
      if (ui.map) maps.toggle();
      if (ui.camera) {
        if (tech) setTech(null);
        else if (rig.mode === 4) rig.chase();
        else rig.next();
      }
      if (ui.menu) {
        if (maps.open) maps.toggle(false);
        else if (audit.open) audit.toggle(false);
        else menu.toggle();
      }
      if (ui.toggleTech) setTech(tech ? null : 'ensemble');
      if (ui.techStep) setTech(tech ? SYSTEMS[(SYSTEMS.indexOf(tech) + ui.techStep + SYSTEMS.length) % SYSTEMS.length] : 'ensemble');
      if (ui.cycleRate) cycleRate();
      if (ui.toggleNight) night();
      if (ui.bodyMode && !tech) {
        // carrosserie → transparente → sans carrosserie → mécanique seule
        if (bodyMode === 0 && seeDrive < 1) seeDrive = 1;
        else {
          bodyMode = ((bodyMode + 1) % 3) as BodyMode;
          seeDrive = 0;
        }
        view.see.target = seeDrive;
        view.setBodyMode(bodyMode);
      }
      if (ui.toggleAssist) vehicle.assisted = !vehicle.assisted;
      if (ui.toggleSteerAssist) vehicle.steerAssist = !vehicle.steerAssist;
      if (ui.toggleDebug) hud.toggleDebug();
      if (ui.toggleHelp) hud.toggleHelp();
      if (ui.toggleHood && !tech) view.toggleHood();
      if (ui.toggleAbs) vehicle.brakes.absEnabled = !vehicle.brakes.absEnabled;
      if (ui.biasDelta) vehicle.brakes.adjustBias(ui.biasDelta);

      // essai de choc : ralenti ×1/20 pendant que la tôle s'écrase, puis retour au temps réel
      if (trial) {
        if (!trial.hit && vehicle.crash.total > 0) {
          trial.hit = true;
          trial.t = 0;
          if (settings.crashSlow) {
            rateIdx = 2;
            ui3d.setRate(2);
          }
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
      // menu ouvert : pause en roulant ; à l'arrêt le moteur continue, pour voir l'effet des réglages
      const paused = (menu.open && Math.abs(vehicle.speed) > 0.8) || maps.open;
      const simDt = paused ? 0 : dt * rate;
      acc += simDt;
      let input: DriveInputs = menu.open || maps.open ? { ...drive, throttle: 0, brake: 0.4, steer: 0, clutch: 0, handbrake: 1, toggleIgnition: false } : drive;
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
      pip.visible = settings.engineWindow && tech === null && rig.mode === 0 && !hud.debugOn && !menu.open;
      view.night = gs.night;
      view.setDetail(gs.camera.position.distanceTo(pos), rig.mode === 1);
      view.update(pos, quat, simDt, rate, PHYSICS_DT - acc);
      city.update(simDt, vehicle, pos, gs.camera);
      gs.street.intensity = gs.night && !tech ? 46 : 0;
      if (gs.night) city.life.nearestLamp(pos.x, pos.z, gs.street.position);
      // sol sous la voiture : relevé aux pneus, sinon sous la caisse
      let low = Infinity;
      for (const c of vehicle.corners) if (c.inContact) low = Math.min(low, c.contact.y);
      const floor = low < Infinity ? low : Math.max(city.floor(pos.x, pos.z), pos.y - 6);
      fx.ground = shards.ground = floor;
      contact.update(vehicle, pos, quat, floor);
      // tombée à l'eau ou sortie du monde
      if (vehicle.flotation.drowned !== drowned) {
        drowned = vehicle.flotation.drowned;
        if (drowned) hud.notify('À l’eau : le moteur est noyé. La voiture flotte tant qu’elle ne se remplit pas. R pour revenir sur la route.', 7000);
      }
      if (pos.y < -40 || Math.abs(pos.x) > 4800 || Math.abs(pos.z) > 4800) travel(home);
      gs.syncProps();
      gs.followSun(pos);
      eye.copy(view.eye).applyQuaternion(quat).add(pos);
      for (const ev of vehicle.events.splice(0)) {
        fx.onEvent(ev);
        hud.onFuelEvent(ev);
      }
      fx.update(simDt, vehicle, gs.camera);
      vehicle.tires.forEach((t, i) => {
        bangs[i] = t.bang;
        t.bang = 0;
      });
      driveFx.traffic(simDt, city.life.traffic.cars, physics.wet, gs.camera.position);
      driveFx.update(simDt, vehicle, gs.camera, bangs);
      skids.update(simDt, vehicle);
      shards.update(simDt, vehicle);
      gs.updateBeams(vehicle);
      bar.update(dt);
      maps.update(dt, vehicle, settings.minimap && tech === null && rig.mode !== 1 && !hud.debugOn);
      rig.shake = settings.shake ? fx.shake : 0;
      rig.shift = window.innerWidth > 900 ? 172 / window.innerWidth : 0; // recentre la voiture à gauche du panneau
      rig.update(dt, pos, quat, vehicle.ch.vel, eye);
      hud.update(dt, vehicle, rig.name, bodyMode);
      seeBar.update(view.see.value);
      audit.update();
      gs.followLamp(pos);
      ear.inside = rig.mode === 1;
      ear.distance = gs.camera.position.distanceTo(pos);
      ear.behind = ear.distance > 0.1 ? 0.5 - 0.5 * clamp(gs.camera.position.clone().sub(pos).normalize().dot(vehicle.ch.fwd), -1, 1) : 0.5;
      sound.update(dt, rate, vehicle, ear, bangs, settings, paused);
      if (sound.city) {
        cityEar.pos.copy(gs.camera.position);
        cityEar.right.set(1, 0, 0).applyQuaternion(gs.camera.quaternion);
        cityEar.inside = ear.inside;
        const m = city.mood(cityEar.pos.x, cityEar.pos.z);
        sound.city.update(city.life.traffic.cars, cityEar, pos, m.town, m.shore, settings.citySound, rate);
        const w = skies.weather;
        const wash = vehicle.corners.reduce((a, c, i) => a + (c.inContact ? vehicle.tires[i].film : 0), 0) / 4;
        sound.city.weather(paused ? 0 : w.now.rain, w.now.wind, roof, paused ? 0 : wash * Math.min(1, Math.abs(vehicle.speed) / 26) ** 1.3, Math.abs(vehicle.speed), ear.inside, settings.citySound);
        while (w.thunder.length && w.thunder[0].in <= 0) sound.city.thunder(w.thunder.shift()!.power, ear.inside, settings.citySound);
      }
      view.mirrors.render(pipe, gs.renderer, gs.scene, rig.mode === 1 && !tech);
      gs.camera.updateMatrixWorld();
      if (settings.weather === 'variable' && (spell -= simDt) < 0) {
        // un temps en appelle un autre, sans sauter du grand soleil à l'orage
        const after: Record<WeatherName, WeatherName[]> = { clair: ['nuageux', 'nuageux', 'brume'], nuageux: ['clair', 'pluie', 'pluie'], brume: ['clair', 'nuageux'], pluie: ['orage', 'nuageux', 'brume'], orage: ['pluie', 'nuageux'] };
        const list = after[skies.weather.name];
        if (spell > -1e6) weather(settings, list[Math.floor(Math.random() * list.length)]);
        spell = 90 + Math.random() * 110;
      }
      skies.update(simDt, gs.camera);
      physics.wet = skies.weather.wet;
      if ((roofAt -= dt) < 0) {
        roofAt = 0.3;
        roof = physics.clearance(eye.set(pos.x, pos.y + 1, pos.z), up, 30) > 29 ? 1 : 0;
      }
      gs.lightAir(skies.air.beams, skies.air.lamp.value);
      rain.update(simDt, gs.renderer, skies.weather.now.rain, skies.weather.wet, skies.wind, gs.camera, pos, view.root);
      if (tech && settings.studio) rain.group.visible = false; // en atelier, la pluie ne cache pas les pièces
      surround.update(dt, gs.scene, pos, !tech && skies.weather.now.mist < 0.004, gs.scene.environmentIntensity);
      // capteur de pluie : petite ou grande vitesse d'essuyage
      const falling = skies.weather.now.rain * roof;
      vehicle.wipers = falling > 0.75 ? 2 : falling > 0.05 ? 1 : 0;
      windshield?.update(simDt, vehicle.harness, skies.weather.now.rain, roof, vehicle.speed, !tech && bodyMode === 0 && view.see.value < 0.02 && vehicle.windshieldOk, bodyMode === 0);
      // route détrempée : la scène s'y reflète, dans le plan des quatre roues
      const [fl, fr, rl, rr] = vehicle.corners;
      if (vehicle.corners.every((c) => c.inContact)) {
        side.copy(fr.contact).sub(rl.contact).cross(eye.copy(fl.contact).sub(rr.contact)).normalize();
        if (side.y < 0) side.negate();
        flat.n.lerp(side, 0.25).normalize();
        flat.p.copy(fl.contact).add(fr.contact).add(rl.contact).add(rr.contact).multiplyScalar(0.25);
      }
      sea.update(simDt, gs.camera, skies.weather.now.wind);
      if (gs.camera.position.x < -470 && !tech && planarOn) planar.render(gs.renderer, gs.scene, gs.camera, shore, up, []);
      else if (skies.weather.wet > 0.12 && !tech && planarOn) planar.render(gs.renderer, gs.scene, gs.camera, flat.p, flat.n, bodyMode === 0 && view.see.value < 0.02 ? [view.mechGroup] : []);
      else planar.off();
      pipe.toWorld.value.copy(gs.camera.matrixWorld);
      pipe.render(gs.scene, gs.camera);
      // vue de cette image, pour que les particules sachent à la suivante ce qu'elles touchent
      LAST.uV.value.copy(gs.camera.matrixWorldInverse);
      LAST.uInvV.value.copy(gs.camera.matrixWorld);
      LAST.uVP.value.multiplyMatrices(gs.camera.projectionMatrix, gs.camera.matrixWorldInverse);
      ui3d.update(dt, vehicle, gs.camera, view.root);
      pip.render(ui3d.pip);
      requestAnimationFrame(frame);
    };
    vehicle.onSnap = (p) => city.life.snap(p, vehicle);
    gs.scene.onBeforeRender = (_r, _s, camera) => city.shadow.bind(camera);
    (window as unknown as Record<string, unknown>).driftlab = {
      THREE,
      vehicle,
      physics,
      view,
      rig,
      setTech,
      skids,
      gs,
      skies,
      sea,
      surround,
      planar,
      pipe,
      city,
      crash,
      setRate: (i: number) => (rateIdx = i),
      travel,
      maps,
      driveFx,
      fx,
      settings,
      menu,
      audit,
      sound,
      model: modelRes,
      /** Après avoir déplacé model.pivot à la main (ex. driftlab.model.pivot.position.x += 0.02), affiche les valeurs à reporter dans manifest.json. */
      adjustments: () => (modelRes ? exportAdjustments(modelRes) : null),
    };
    loadMsg.textContent = 'Préparation des matières et des lumières…';
    await nextFrame();
    await pipe.warm(gs.scene, gs.camera, (n, of) => (loadMsg.textContent = `Préparation des matières et des lumières… ${Math.round((100 * n) / Math.max(of, 1))} %`));
    last = performance.now();
    requestAnimationFrame((now) => {
      frame(now);
      document.getElementById('loading')!.classList.add('done');
    });
  } catch (err) {
    console.error(err);
    loadMsg.textContent = `Erreur au démarrage : ${err instanceof Error ? err.message : String(err)}`;
  }
}

void boot();
