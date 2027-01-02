import * as THREE from 'three';
import { Sound } from './audio/sound';
import { City } from './city/city';
import { Sea } from './city/sea';
import { LAKE, lakeAt } from './city/country';
import { seaHeight } from './city/waves';
import type { Place } from './city/layout';
import { worldGround } from './city/ground';
import { SEA_Y } from './city/layout';
import { CityMap } from './city/map';
import { Controls } from './input/controls';
import { Force, type Feel } from './input/force';
import { saveProfile } from './input/wheel';
import { TouchPad } from './input/touch';
import { faults } from './faults';
import { AutoQuality } from './render/autoQuality';
import { Dolly } from './render/dolly';
import { HeadUp } from './render/headUp';
import { readGpu } from './render/gpu';
import { GpuClock } from './render/gpuClock';
import { chooseInk } from './render/ink';
import { Pace } from './render/pace';
import { rehearse } from './render/rehearsal';
import { Turns } from './render/turns';
import { forgetLights, lightAllViews } from './render/without';
import type { BodyMode } from './render/carView';
import { TexturePacks } from './render/texturePacks';
import { MESH, type Grade } from './render/thin';
import { CameraRig, type TechShot } from './render/cameras';
import { createMaterials } from './render/materials';
import { exportAdjustments } from './render/carModel';
import { CRASH_SITE, GameScene } from './render/scene';
import { keepScreenColors } from './render/hdr';
import { Pipeline } from './render/pipeline';
import { Planar } from './render/planar';
import { RearCamera } from './render/rearCamera';
import { Rain } from './render/rain';
import { Skies } from './render/skies';
import type { WeatherName } from './render/weather';
import { Surround } from './render/surround';
import { Shards } from './render/shards';
import { ContactShadow } from './render/contactShadow';
import { DriveFx } from './render/driveFx';
import { Field, FuelFx } from './render/fuelFx';
import { LAST } from './render/gpuParticles';
import { SkidMarks } from './render/skidMarks';
import { ARROWS, SYSTEMS, type System } from './render/focus';
import { LivePip } from './render/livePip';
import { clamp } from './sim/math';
import type { HybridMode } from './sim/powerManager';
import { PHYSICS_DT, PhysicsWorld } from './sim/world';
import { DRIVE_MODES, type AllDrive, type DriveInputs, type DriveMode } from './sim/vehicle';
import { EXHAUSTS, byId } from './garage/parts';
import { ORIGINAL, legal, type CarConfig } from './garage/config';
import { GarageRoom, ROOM } from './garage/room';
import { closeUp } from './garage/closeUp';
import { GARAGE_PLACE, GarageSite } from './garage/site';
import { GarageVisit, HOME } from './garage/visit';
import { displayOf, hasOption, sheetOf, total, type CarFacts, type Option } from './garage/extras';
import { Fitting, factsOf } from './garage/fitting';
import { Double, plotOf, type Sight, type Solid } from './net/double';
import { Party, type Sky } from './net/party';
import { LINES } from './pilot/driver';
import { behind, drawNear, drawRear, drawScene } from './pilot/guide';
import { Pilot, SWEEP } from './pilot/pilot';
import { Ride, type Workshop } from './ride';
import { Cloud } from './save/cloud';
import { Store } from './save/store';
import { AuditPanel } from './ui/auditPanel';
import { CloudBox } from './ui/cloudBox';
import { DashPicker } from './ui/dashPicker';
import { Diagnostic, type Fact } from './ui/diagnostic';
import { Deck, type Tile } from './ui/deck';
import { touchDeck } from './ui/deckTouch';
import { Equipment } from './ui/equipment';
import { ExtrasPanel } from './ui/extrasPanel';
import { OptionsTab } from './ui/optionsTab';
import { Loading } from './ui/loading';
import { PanelFit } from './ui/fit';
import { LEAN } from './ui/lean';
import { lockZoom } from './ui/noZoom';
import { QualityPicker, qualities } from './ui/qualityPicker';
import { DriveBar } from './ui/driveBar';
import { FaultNote } from './ui/faultNote';
import { PLAY, startEdition } from './ui/edition';
import { GarageUi, type CatId } from './ui/garageUi';
import { Hud } from './ui/hud';
import { icon } from './ui/icons';
import { Launch } from './ui/launch';
import { MapPanel } from './ui/mapPanel';
import { MateTags } from './ui/mateTags';
import { MultiPanel } from './ui/multiPanel';
import { PlayHud } from './ui/play';
import { MODES as DRIVES, type ScreenPage } from './ui/carScreen';
import { ScreenPanel } from './ui/screenPanel';
import { FillCard } from './ui/fillCard';
import { Stations } from './city/stations';
import { portsOf, type PortKind } from './sim/ports';
import { SeeBar } from './ui/seeBar';
import { SettingsMenu, density, loadSettings, setBase, share, thrift, type Settings } from './ui/settings';
import { RATES, TechUi, viewsOf } from './ui/techUi';
import { WheelNote } from './ui/wheelNote';
import { WheelSetup } from './ui/wheelSetup';

const SKIES: WeatherName[] = ['clair', 'nuageux', 'brume', 'pluie', 'orage'];

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Téléphone, tablette, qualité minimale et version optimisée : tout ce qui peut l'être est encore réduit de moitié. */
const slimmed = (s: Settings): boolean => PLAY.touch || s.quality === 'mini' || !!thrift(s)?.slim;
/** Finesse de la carrosserie, et taille du moteur sous le capot : un palier par qualité (voir `thin.ts` et `bay.ts`). */
const fineness = (s: Settings): Grade => {
  const lean = thrift(s);
  if (lean) return PLAY.touch ? 0 : lean.mesh;
  // téléphone et tablette : le strict nécessaire, et à peine plus si le joueur demande mieux
  if (PLAY.touch) return s.quality === 'auto' || s.details === 0 ? 0 : s.details === 1 ? 1 : 2;
  const own: Partial<Record<Settings['quality'], Grade>> = { mini: 1, basse: 2, moyenne: 3, haute: 4, ultra: 5 };
  return own[s.quality] ?? (s.details === 0 ? 2 : s.details === 1 ? 3 : s.quality === 'perso' && s.textures === 3 ? 5 : 4);
};
const count = (n: number): string => Math.round(n).toLocaleString('fr-FR');
/** Ce que la qualité oblige à refabriquer : rues et façades, images des objets, points de la carrosserie. Tant que ce texte ne change pas, rien n'est à charger. */
const heavy = (s: Settings): string => `${s.textures} ${slimmed(s)} ${fineness(s)}`;

async function boot(): Promise<void> {
  lockZoom();
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const loading = new Loading();
  const load = async (text: string, part: number): Promise<void> => {
    loading.set(text, part);
    await nextFrame();
  };
  // l'écran est mesuré pendant que le menu attend le joueur : c'est le seul moment où rien ne le dérange
  const pace = new Pace();
  pace.listen();
  try {
    // menu de lancement d'abord : rien de lourd ne tourne, et la version choisie décide de ce qui sera fabriqué
    /** Partie à plusieurs : sur PC General seulement, et pas en version optimisée. Le ciel de l'hôte vaut pour tous ; `null`, chacun le sien. */
    let party: Party | null = null;
    let together: Sky | null = null;
    /** Circulation que donnent les réglages, et si on la garde pendant une partie : chaque ordinateur fait rouler la sienne. */
    let folk = 0;
    let crowd = false;
    const store = new Store();
    const cloud = new Cloud(store, import.meta.env.BASE_URL);
    void cloud.init();
    window.setInterval(() => cloud.tick(), 60_000);
    document.addEventListener('visibilitychange', () => document.hidden && cloud.tick());
    // la carte graphique a lâché la page (mémoire pleine, longue veille) : on repart d'une page neuve, la voiture et la place sont gardées
    canvas.addEventListener('webglcontextlost', () => {
      faults.keep('le dessin : le navigateur a perdu la carte graphique');
      const n = Number(sessionStorage.getItem('driftlab-relance') ?? 0);
      if (n >= 3) return;
      sessionStorage.setItem('driftlab-relance', String(n + 1));
      setTimeout(() => location.reload(), 1500);
    });
    const controls = new Controls();
    const force = new Force(controls.wheel);
    const wheelPage = new WheelSetup(controls.wheel, force, () => canvas.focus());
    startEdition(await new Launch(cloud, store, () => wheelPage.show(), () => controls.wheel.newcomer()?.id ?? '').ask());

    /** Téléphone, tablette ou version optimisée : images de départ deux fois plus petites, et trente images par seconde suffisent si elles sont régulières. */
    const small = PLAY.touch || LEAN.on;
    loading.picture();
    pace.least = small ? 28 : 47;
    await load('Chargement de la physique…', 0.06);
    const physics = await PhysicsWorld.create();
    const gs = new GameScene(canvas, small);
    const clock = new GpuClock(gs.renderer);
    // comment confier les écrans de bord à la carte graphique sans la faire attendre : mesuré avant d'en fabriquer un seul
    const ink = PLAY.touch ? null : chooseInk(gs.renderer);
    // la qualité est connue avant de fabriquer quoi que ce soit : en basse et en moyenne, la carrosserie naît avec moins de points
    const gpu = readGpu(gs.renderer);
    const start = setBase(gpu.tier);
    const settings = loadSettings();
    MESH.level = fineness(settings);
    await load('Construction de la ville…', 0.14);
    const city = new City(physics, gs.renderer, gs.sunDir, 1024, small ? 2048 : 4096);
    gs.scene.add(city.group);
    const site = new GarageSite(city, physics);
    const stations = new Stations(city, physics);
    const room = new GarageRoom(gs.renderer, physics);
    gs.scene.add(room.group);
    city.plan.places.push(GARAGE_PLACE);
    const pipe = new Pipeline(gs.renderer);
    pipe.still = city.still;
    const skies = (gs.skies = new Skies(gs, city.shadow, pipe));
    const rain = new Rain(city.shadow, skies.air);
    gs.scene.add(rain.group);
    const planar = new Planar(pipe);
    const sea = new Sea(gs.renderer, skies.air, skies.atmosphere, skies.clouds, city.uniforms.uDim);
    gs.scene.add(sea.mesh, sea.plain);
    gs.addProps(physics);
    await load('Génération des pneus, jantes, freins, suspensions, moteur et carrosserie…', 0.42);
    const mats = createMaterials(gs.renderer.capabilities.getMaxAnisotropy(), small ? 0.5 : 1);
    const packs = new TexturePacks(gs.scene, small);
    const contact = new ContactShadow();
    gs.scene.add(contact.group);
    const host = { renderer: gs.renderer, shade: city.shadow.uniforms, wind: skies.wind, heightAt: (x: number, z: number) => physics.terrain.height(x, z) };
    const fx = new FuelFx(() => gs.renderer.domElement.height * pipe.scale, host);
    gs.scene.add(fx.group);
    const driveFx = new DriveFx(() => gs.renderer.domElement.height * pipe.scale, host);
    gs.scene.add(driveFx.group);
    const shards = new Shards();
    gs.scene.add(shards.mesh);
    const skids = new SkidMarks();
    gs.scene.add(skids.mesh);

    const hud = new Hud();
    const shop: Workshop = { physics, mats, skies, model: `${import.meta.env.BASE_URL}models/car/` };
    await load('Assemblage de la voiture…', 0.6);
    /** La voiture du moment. Elle change au garage : tout le reste du programme la lit ici. */
    let ride = await Ride.build(shop, store.current).catch((err) => {
      console.warn('[garage] voiture enregistrée illisible, retour à celle d’origine :', err);
      return Ride.build(shop, ORIGINAL);
    });
    let { vehicle, view, windshield } = ride;

    const rig = new CameraRig(gs.camera, canvas, controls);
    // la caméra reste au-dessus du sol, et de l'eau
    rig.floor = (x, z) => (x < -575 ? Math.max(worldGround(x, z), seaHeight(x, z, sea.t.value, sea.state.value) + 0.35) : worldGround(x, z));
    rig.room = (from, dir, max) => physics.clearance(from, dir, max);
    /**
     * Travellings. La caméra du jeu est toujours posée d'un coup à l'arrivée, et le chemin est joué par-dessus : c'est le glissement de l'ancienne caméra qui
     * ne menait plus nulle part, au garage comme en vue mécanique. Tout ce qui demande un point de vue passe par ici, d'où que cela vienne.
     */
    const dolly = new Dolly();
    const jump = (Reflect.get(rig, 'technical') as (...a: unknown[]) => unknown).bind(rig);
    Object.assign(rig, {
      technical: (s: TechShot | undefined, cut = false): void => {
        if (!s) return;
        dolly.go(s, cut, gs.camera, pos, quat);
        faults.run('caméra', () => void jump(s, true));
      },
    });
    for (const k of ['chase', 'cabin', 'next'] as const) {
      const go = (Reflect.get(rig, k) as (...a: unknown[]) => unknown).bind(rig);
      Object.assign(rig, { [k]: (...a: unknown[]): unknown => (dolly.release(), go(...a)) });
    }
    // le joueur tourne autour de la voiture ou s'en approche : si c'est la caméra d'ici qui tient la vue, elle obéit comme l'autre
    canvas.addEventListener('pointerdown', () => dolly.turnBy(0, 0));
    canvas.addEventListener('pointermove', (e) => e.buttons && dolly.turnBy(0.3 * e.movementX, 0.3 * e.movementY));
    canvas.addEventListener('wheel', (e) => dolly.zoomBy(Math.exp(0.001 * clamp(e.deltaY, -300, 300))), { passive: true });
    const pip = new LivePip(pipe, gs.renderer, gs.scene, view);
    let drowned = false;
    /** 1 à ciel ouvert, 0 si la voiture est sous un pont ou un toit. */
    let roof = 1;
    let roofAt = 0;
    const surround = new Surround(gs.renderer, view.root);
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
    let home: Place = store.data.spot ?? city.place('boulevard');
    /** L'image rejoint la physique d'un coup, sans glisser depuis l'endroit précédent. */
    const sync = (): void => {
      readBody(curP, curQ);
      prevP.copy(curP);
      prevQ.copy(curQ);
      party?.teleported();
    };
    vehicle.reset(home.x, home.z, home.yaw, home.y);
    sync();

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
    /** Vue d'ensemble, pour un système dont le point de vue manquerait. */
    const WIDE: TechShot = { target: [0, -0.1, 0], az: 48, el: 16, dist: 5.4 };
    const setTech = (sys: System | null): void => {
      const from = tech;
      const step = `la vue mécanique (${sys ?? 'retour'})`;
      // une étape qui a figé la page la dernière fois se fait plus simplement : la caméra y va, les autres pièces ne s'estompent pas
      const careful = sys !== null && faults.careful(step);
      tech = sys;
      bodyMode = 0;
      faults.retry();
      if (sys) faults.enter(step);
      pace.rest();
      if (!careful) faults.run(`${step}, panneau`, () => ui3d.show(sys));
      if (sys) {
        if (from === null) faults.run(`${step}, carrosserie`, () => view.setTechnical(true, 1));
        faults.run(`${step}, pièces`, () => view.setFocus(careful ? 'ensemble' : sys));
        rig.technical(ui3d.shots[sys] ?? WIDE, from === null);
      } else {
        faults.run(`${step}, carrosserie`, () => view.setTechnical(false, seeDrive));
        rig.chase();
        rateIdx = 0;
        ui3d.setRate(0);
      }
      faults.run(`${step}, décor`, mood);
      contact.group.visible = !sys;
      if (sys) void openTech();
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
        vehicle.launch(wall.x - 1.2 - (vehicle.plan.reach.front - 0.18) - s * lead, wall.z, 0, s);
      }
      sync();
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
      sync();
    };
    /** Caméra suivante. La caméra libre ne sert qu'aux essais. */
    const nextCamera = (): void => {
      if (tech) return setTech(null);
      if (rig.mode === 4) return rig.chase();
      do rig.next();
      while (rig.mode === 3 && !PLAY.lab);
    };
    /** Bouton « Garage » : la voiture est amenée devant la porte, puis la visite commence. */
    const toGarage = (): void => {
      if (visit.active) return;
      if (!site.offers(vehicle.ch.pos, vehicle.speed)) travel(GARAGE_PLACE);
      visit.enter();
    };
    const ui3d = new TechUi({ menu: () => menu.toggle(), setTech, cycleRate, ignition: () => controls.tap('i'), zoom: (s) => rig.technical(s), night, isNight: () => gs.night, crash, repair, audit: () => audit.toggle(), map: () => maps.toggle(), garage: () => toGarage() }, canvas);
    const bar = new DriveBar(() => vehicle, { night, isNight: () => gs.night, weather: nextWeather, weatherName: () => skies.weather.name, crash, repair, audit: () => audit.toggle(), map: () => maps.toggle(), garage: () => toGarage(), camera: () => nextCamera(), mode: () => nextMode(), modeName: () => modeName(), drive: () => nextDrive(), driveName: () => DRIVES[driveMode].name, screen: () => screen.toggle(), screenOn: () => screen.open }, canvas);
    const audit = new AuditPanel(vehicle.spec, canvas);
    /** Pose la voiture quelque part : tout ce qui traînait de l'endroit précédent disparaît. */
    /**
     * Frein de maintien, comme sur les voitures récentes : posée sur une pente, la voiture y reste, et il se desserre dès que l'on accélère. Dans les
     * versions de jeu, il se resserre à chaque arrêt ; dans l'atelier, il n'agit qu'à l'arrivée quelque part.
     */
    let held = true;
    let insist = 0;
    const FRAME = { dt: 0.016 };
    const keep = (q: DriveInputs): DriveInputs => {
      const still = Math.abs(vehicle.speed);
      if (held) {
        const live = vehicle.thermal && !vehicle.power ? vehicle.engine.running : vehicle.engine.ignition;
        const go = Math.max(q.throttle, vehicle.assisted && vehicle.auto.intent === 'R' ? q.brake : 0) > 0.04;
        // moteur en panne : on insiste une seconde et demie, et la voiture est rendue à la pente
        insist = go && !live ? insist + FRAME.dt : 0;
        if (insist > 1.5 || q.push || still > 1.5 || (go && (live || PLAY.lab)) || (PLAY.lab && (q.clutch > 0.1 || q.handbrake > 0.1))) held = false;
      } else if (!PLAY.lab && vehicle.assisted && still < 0.15 && q.throttle < 0.04 && q.brake < 0.04) held = true;
      return held ? { ...q, handbrake: 1 } : q;
    };
    /** Pilote automatique : une option de la voiture, qui demande où aller sur la carte et y conduit. Un téléphone envoie moins de rayons de radar. */
    let manual = false;
    let helped = true;
    if (PLAY.touch || LEAN.on) (SWEEP.n = PLAY.touch ? 8 : 12), (LINES.n = PLAY.touch ? 3 : 4);
    const pilot = new Pilot({
      physics,
      town: () => ({ roads: city.roads, signals: city.signals, group: city.life.group, cars: () => city.life.traffic.cars }),
      clear: (from, dir, max) => physics.clearance(from, dir, max),
      say: (text, ms) => hud.notify(text, ms),
      wet: () => physics.wet,
      changed: (on) => {
        // il conduit en boîte automatique et sans l'aide au clavier, qui bride le volant ; il rend la voiture comme il l'a trouvée
        if (on) (manual = !vehicle.assisted), (helped = vehicle.steerAssist), (vehicle.assisted = true), (vehicle.steerAssist = false);
        else {
          if (manual) vehicle.assisted = false;
          vehicle.steerAssist = helped;
        }
        deck.wide = on;
        view.cockpit.refreshDeck();
      },
    });
    /** La carte est ouverte pour choisir où il doit aller, et non pour s'y transporter. */
    let aiming = false;
    let picked = false;
    const aim = document.createElement('div');
    aim.id = 'aim';
    aim.setAttribute('role', 'status');
    document.body.append(aim);
    const choose = (): void => {
      if (visit.active) return hud.notify('Le pilote automatique se lance sur la route, pas au garage.', 2800);
      if (screen.open) screen.toggle(false);
      aiming = true;
      aim.textContent = pilot.net ? 'Pilote automatique : touche l’endroit où aller' : 'Pilote automatique : relevé des rues…';
      if (!maps.open) maps.toggle();
      // la première fois, les rues sont relevées une fois la carte affichée : une à deux secondes sur un téléphone
      window.setTimeout(() => {
        faults.run('pilote automatique', () => void pilot.ready());
        aim.textContent = 'Pilote automatique : touche l’endroit où aller';
      }, 80);
    };

    const travel = (p: Place, clean = true): void => {
      pilot.stop();
      held = true;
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
      sync();
      acc = 0;
      pace.rest();
      if (!tech) rig.chase();
    };
    const map = new CityMap(city.plan);
    const maps = new MapPanel(map, (p) => {
      if (aiming) {
        aiming = false;
        picked = true;
        if (PLAY.lab && !vehicle.engine.ignition) controls.tap('i');
        faults.run('pilote automatique', () => void pilot.go(vehicle, p));
        return;
      }
      travel(p);
      if (tech) setTech(null);
    }, canvas);
    const seeBar = new SeeBar((x) => {
      view.see.target = x;
      if (!tech) seeDrive = x;
    }, canvas);
    const auto = new AutoQuality(pace);
    const turns = new Turns<'retros' | 'rue' | 'ecrans' | 'affichage' | 'recul'>();
    const sound = new Sound();
    /** Applique les réglages à l'instant. Ce qui demande de refabriquer est déjà prêt, sauf au démarrage. */
    const applyNow = (s: Settings): void => {
      loaded = heavy(s);
      const own = `${s.quality} ${s.textures} ${s.shadows} ${s.volumes} ${s.reflections} ${s.steady} ${s.pace}`;
      if (own !== chosen) {
        // nouveau choix du joueur : on repart sans allègement, sauf celui que cette qualité demandait la dernière fois
        auto.reset();
        auto.recall(`${own} ${PLAY.edition} ${LEAN.on}`);
      }
      chosen = own;
      // allègements du moment : aucun ne touche à la définition de l'image, ni à une matière ou une texture (ce serait un à-coup)
      const d = s.quality === 'auto' || s.steady ? auto.drop : 0;
      // image calculée plus petite : c'est la chaîne d'image qui l'agrandit, mieux que ne le ferait le navigateur
      const slim = slimmed(s);
      const lean = thrift(s);
      auto.max = s.details === 0 || slim || gpu.tier === 0 ? 7 : 5;
      auto.free = s.quality === 'auto' || s.steady;
      // un téléphone s'allège entièrement avant de passer à trente images ; un écran rapide change plus tôt de cadence
      auto.first = small ? auto.max : 2;
      pace.mode = s.pace;
      gs.setDensity(density(s));
      pipe.scale = clamp(share(s) * (d > 6 ? 0.72 : d > 5 ? 0.86 : 1), 0.33, 1);
      city.textures(s.textures, slim);
      light = s.details === 0 || PLAY.touch;
      packs.use(packOf(s));
      view.cockpit.light = light;
      lighten();
      gs.setShadows(s.shadows);
      city.shadow.quality(s.shadows);
      contact.gain = s.shadows ? 1 : 1.55;
      const lod = s.details;
      const near = d > 2 ? 0.7 : 1;
      city.scale = clamp(s.distance / 1400, 0.35, 2) * [0.45, 0.75, 1][lod] * near * (d > 3 ? 0.75 : 1);
      // rayon où la ville garde tous ses détails, et finesse des autres voitures
      city.fine = (lean?.slim ? lean.fine : slim ? 80 : [120, 150, 420][lod]) * (s.distance > 2000 ? 1.5 : 1) * near;
      city.life.detail = (lean?.slim ? lean.cars : [0.35, 0.55, s.distance > 2000 ? 1.4 : 1][lod]) * near;
      city.interiors = lod > 0 && d < 3;
      folk = Math.round([0, 14, 34, 58][s.traffic] * (d > 3 ? 0.6 : lod === 0 ? 0.75 : 1));
      city.life.wanted = party?.active && !crowd ? 0 : folk;
      // chaîne d'image : écran très fin, deux mesures par pixel suffisent
      const mega = (gs.renderer.getPixelRatio() ** 2 * window.innerWidth * window.innerHeight) / 1e6;
      pipe.options = { ao: d > 1 ? 0 : s.ao, bloom: s.bloom, samples: s.edges === 2 && d < 2 ? (mega > 2.2 || d > 0 ? 2 : 4) : 0, fxaa: s.edges > 0, light: s.edges < 2, thin: light || s.textures < 2 };
      skies.air.steps = d > 1 || visit.inside ? 0 : [0, 16, 28][s.volumes];
      skies.clouds.quality(slim ? 384 : [512, 768, 1024][s.volumes], slim ? 24 : [32, 52, 76][s.volumes], [100, 64, 100][s.volumes]);
      skies.haze(s.distance * (d > 3 ? 0.8 : 1));
      surround.enabled = s.reflections > 0 && d < 5;
      surround.every = (s.reflections > 1 ? (s.quality === 'ultra' ? 1 : 2) : 3) * (d ? 2 : 1);
      surround.far = lod > 1 ? 480 : 230;
      planarOn = s.reflections > 1 && d < 2;
      floorOn = s.reflections > 0 && d < 2;
      planar.every = d ? 2 : 1;
      planar.scale = s.volumes > 1 && !d ? 0.75 : 0.5;
      sea.fine = s.reflections > 0 && d < 4;
      sea.every = lod > 1 ? 1 : 3;
      rain.amount = lean?.slim ? lean.rain : slim ? 0.18 : [0.3, 0.6, 1][lod];
      Field.gpu = s.gpuParticles;
      weather(s);
      mood();
      driveFx.density = s.smoke * (lean?.smoke ?? 1);
      driveFx.sparksOn = s.sparks;
      view.mirrors.enabled = s.mirrors && d < 5;
      view.mirrors.fine = lod > 1;
      view.mirrors.every = (lod > 1 ? 2 : 3) + (d ? 1 : 0);
      pip.every = lod > 1 && !d ? 1 : 2;
      view.slowParts = s.slowParts;
      ARROWS.on = s.arrows;
      controls.steerSpeed = s.steerSpeed;
      if (touch && touchSteer !== s.touchSteer) touch.steering((touchSteer = s.touchSteer));
      if (play) play.drift.enabled = s.drift;
      document.body.classList.toggle('nolabels', !s.labels);
      levels.sync();
      report(s);
    };
    /** Ce qui a été fabriqué pour la qualité du moment (voir `heavy`). */
    let loaded = '';
    /** Le jeu tourne : avant, les réglages s'appliquent sans écran de chargement. */
    let running = false;
    /** Les matières et les formes de la vue mécanique ont déjà été confiées à la carte graphique dans cette qualité. */
    let techReady = false;
    /** Un chargement est à l'écran : la boucle de jeu attend. Un réglage ou une taille de fenêtre changés entre-temps sont pris juste après. */
    let frozen = false;
    let missed = false;
    const applySettings = (s: Settings): void => {
      if (frozen) missed = true;
      else if (running && heavy(s) !== loaded) void reload();
      else applyNow(s);
    };
    /** Images déjà réduites : la carte graphique les lit maintenant, et non en pleine course. */
    const upload = function* (list: THREE.Texture[]): Generator<number, void> {
      let n = 0;
      for (const t of list) {
        if (t.image) gs.renderer.initTexture(t);
        yield ++n / list.length;
      }
    };
    /** Qualité changée : ce qu'elle oblige à refabriquer l'est derrière un écran de chargement, étape par étape, puis le jeu reprend où il en était. */
    const reload = async (): Promise<void> => {
      frozen = true;
      sound.update(0.016, 1, vehicle, ear, [0, 0, 0, 0], settings, true);
      const s = settings;
      const alive = vehicle.engine.ignition;
      const say = (what: string): string => `${LEAN.on ? 'Version optimisée, niveau' : 'Qualité'} ${(qualities().find(([q]) => q === s.quality)?.[1] ?? (LEAN.on ? 'personnalisé' : 'personnalisée')).toLowerCase()} : ${what}…`;
      try {
        await loading.open(say('préparation'));
        await loading.step(say('rues et façades'), 0.03, 0.22, 1.4);
        await loading.run(city.steps(s.textures, slimmed(s)), 0.03, 0.24);
        await loading.step(say('images des objets'), 0.24);
        await loading.run(packs.steps(packOf(s)), 0.24, 0.42);
        await loading.run(upload(packs.take()), 0.42, 0.5);
        if (MESH.level !== fineness(s)) {
          MESH.level = fineness(s);
          await loading.step(say('carrosserie'), 0.5, 0.66, 1.6);
          // entrée ou sortie du garage, plein en cours : la voiture garde sa finesse du moment, la prochaine aura la nouvelle
          if (visit.active ? visit.phase === 'dedans' : !stations.busy) await swap(null);
        }
        await loading.step(say('lumières et décor'), 0.68);
        applyNow(s);
        await loading.step(say('dernières matières'), 0.72);
        await prime((k) => loading.set(null, 0.72 + 0.26 * k));
        await loading.step(say('c’est prêt').replace('…', ''), 1);
        await pause(140);
      } catch (err) {
        console.warn('[qualité] chargement interrompu :', err);
        applyNow(s);
      }
      controls.flush();
      if (alive && !vehicle.engine.ignition && !visit.active) controls.tap('i'); // elle roulait : elle repart moteur en marche
      last = performance.now();
      faults.retry();
      pace.rest(2500);
      frozen = false;
      await nextFrame();
      await nextFrame();
      loading.close();
      if (missed) {
        missed = false;
        applySettings(settings);
      }
    };
    let chosen = '';
    const packOf = (s: Settings): 0 | 1 | 2 | 3 => (slimmed(s) ? 0 : s.textures === 0 ? 1 : s.textures === 1 ? 2 : 3);
    /** Décor simplifié : la mécanique n'est alors dessinée que si le joueur ouvre la vue mécanique. */
    let light = false;
    /**
     * Ce que la voiture montre. Sur la route, d'après la qualité : en moyenne et plus bas, moteur, batterie, boîte et câbles ne sont chargés qu'en vue
     * mécanique, et un moteur simplifié, plus ou moins riche, les remplace sous le capot. Au garage, tout est vraiment là, dans toutes les qualités : c'est
     * l'endroit où l'on choisit ses pièces, et il n'y a pas de ville à dessiner.
     */
    const lighten = (): void => {
      const whole = visit.active;
      view.smooth = PLAY.touch || !!thrift(settings)?.slim;
      view.coarse = light && !whole;
      view.trimmed = light && !whole; // habitacle allégé : compteurs et écran restent
      view.plain = whole || MESH.level > 4 ? 0 : MESH.level > 3 ? (PLAY.lab ? 0 : 1) : 2;
    };
    /** Sous le choix de qualité : la carte utilisée, ce qu'Auto en a déduit, et la fluidité mesurée. */
    const report = (s: Settings): void => {
      const card = gpu.soft ? '⚠ Le navigateur dessine avec le processeur : active l’accélération matérielle dans ses paramètres, puis relance-le.' : `Carte graphique : ${gpu.name}.`;
      const pick = s.quality === 'auto' ? ` Auto part de la qualité ${start}.` : '';
      const { points, paint } = view.mesh;
      const beat = pace.known ? ` sur un écran qui en montre ${Math.round(pace.hertz)}${pace.every > 1 ? `, une toutes les ${pace.every}, toujours à l’heure` : ''}` : '';
      menu.setAuto(`${card}${pick} ${Math.round(auto.fps)} images par seconde${beat}${auto.drop ? `, décor allégé (${auto.drop} sur ${auto.max})` : ''}. Carrosserie : ${count(paint)} points pour la tôle peinte, ${count(points)} avec l’habitacle et les garnitures.`);
    };
    /** Ce que le jeu sait de lui-même, pour « Mesurer ce qui bloque ». */
    const facts = (): Fact[] => {
      const px = gs.renderer.getDrawingBufferSize(new THREE.Vector2()).multiplyScalar(pipe.scale);
      const { points, triangles, paint } = view.mesh;
      const q = qualities().find(([k]) => k === settings.quality)?.[1] ?? 'Personnalisée';
      return [
        ['DriftLab', document.getElementById('release')?.textContent ?? ''],
        ['Qualité', `${q}${settings.quality === 'auto' ? ` (${start})` : ''}, ${auto.drop ? `décor allégé ${auto.drop} fois sur ${auto.max}` : 'décor complet'}, version ${PLAY.edition}${LEAN.on ? ' optimisée' : ''}`],
        ['Image calculée', `${count(px.x)} × ${count(px.y)}, soit ${((px.x * px.y) / 1e6).toFixed(1).replace('.', ',')} millions de pixels, pour une page de ${count(window.innerWidth)} × ${count(window.innerHeight)}`],
        ['Carrosserie', `${count(paint)} points pour la tôle peinte, ${count(points)} avec l’habitacle et les garnitures (${count(triangles)} triangles), palier ${MESH.level} sur 5`],
        ['Écran', `${pace.known ? `${Math.round(pace.hertz)} rafraîchissements par seconde${pace.steady ? '' : ' (cadence variable)'}` : 'pas encore mesuré'}, une image calculée ${pace.every === 1 ? 'à chaque fois' : `toutes les ${pace.every} fois`}${pace.ahead ? ', avec une image d’avance' : ''}`],
        ...(ink ? [['Écrans de bord', `${ink.card.toFixed(1).replace('.', ',')} ms par la carte graphique, ${ink.core.toFixed(1).replace('.', ',')} ms par le processeur : ${ink.soft ? 'dessinés par le processeur' : 'dessinés par la carte'}`] as const] : []),
        ['Ville', visit.inside ? 'au garage' : city.report],
        ['Pilote automatique', pilot.report],
        ['Écran de la voiture', deck.report],
        ...(party ? [['Multijoueur', party.report] as Fact] : []),
        ['Pièces complémentaires', `${fitting.report}${gear.size ? ` ; options : ${[...gear].join(', ')}` : ''} ; boîte ${fitting.facts.box}, ${fitting.facts.gears} rapports`],
        ['Pannes rattrapées', faults.list.length ? faults.list.map((f) => `${f.where} (${f.count} fois) : ${f.text}`).join(' ; ') : 'aucune'],
      ];
    };
    const diag = new Diagnostic(gs.renderer, gpu, facts, canvas);
    new FaultNote(() => facts().map(([k, v]) => `${k} : ${v}`).join('\n'));
    /** La route mouillée et la mer reflètent la scène ; le sol ciré du garage aussi, dès la qualité moyenne. */
    let planarOn = true;
    let floorOn = true;
    let touchSteer = '';
    /** Temps affiché, et secondes avant le suivant quand il est changeant. */
    let sky = '';
    let spell = 0;
    const weather = (s: Settings, next?: WeatherName): void => {
      const name = (together?.weather as WeatherName | undefined) ?? next ?? (s.weather === 'variable' ? skies.weather.name : s.weather);
      const hour = (together?.hour as Settings['hour'] | undefined) ?? s.hour;
      const key = `${name} ${hour}`;
      if (key === sky) return;
      const first = sky === '';
      sky = key;
      const night = hour === 'nuit';
      if (night !== gs.night) {
        gs.setNight(night);
        city.setNight(night);
      }
      skies.set(name, hour === 'nuit' ? skies.hour : hour, first);
    };
    /** Compteurs à aiguilles ou à écran, et affichage de cet écran, choisis voiture par voiture. */
    const dashes = new DashPicker(() => ({ id: ride.config.id, electric: !!vehicle.power }), (d) => (view.cockpit.gauges = d));
    /** Pièces complémentaires de la voiture du moment, et ses options : choisies au garage, voiture par voiture, par-dessus le catalogue. */
    const factsNow = (): CarFacts => factsOf(vehicle, !!portsOf(vehicle).charge, { made: !!view.gen, roof: view.gen?.roofing ?? 'impossible' });
    let fitting = new Fitting(vehicle, factsNow());
    const gear = new Set<Option>();
    /** Options éteintes d'un appui sur l'écran de la voiture : elles y restent affichées, et se rallument de même. */
    const asleep = new Set<Option>();
    const has = (o: Option): boolean => gear.has(o) && !asleep.has(o);
    const fitAll = (): void => {
      const sheet = sheetOf(ride.config.id);
      fitting.fit(total(sheet, fitting.facts));
      gear.clear();
      for (const o of sheet.options) if (hasOption(sheet, o, fitting.facts)) gear.add(o);
      for (const o of asleep) if (!gear.has(o)) asleep.delete(o);
      equipment.mount(vehicle);
    };
    /** Vitres électrochromes : claires, teintées ou sombres, et où elles en sont ; elles mettent une seconde ou deux à changer. */
    const shades = [0.12, 0.48, 0.9] as const;
    let shade = 0;
    let dim: number = shades[0];
    const tintGlass = (dt: number): void => {
      dim += (shades[shade] - dim) * (1 - Math.exp(-2.5 * dt));
      if (Math.abs(shades[shade] - dim) < 0.004) dim = shades[shade];
      view.dimmed = gear.has('vitres') ? dim : null;
    };
    /** Ce que montre et commande l'écran de la voiture : les options choisies au garage, et elles seules. */
    const tiles = (): Tile[] => {
      const out: Tile[] = [];
      const add = (id: string, name: string, state: string, on: boolean, act: () => void): void => void out.push({ id, name, sign: id, state, on, act: () => (act(), view.cockpit.refreshDeck()) });
      const flip = (id: Option): void => {
        const on = !asleep.has(id);
        if (gear.has(id)) add(id, { 'une-pedale': 'Une pédale', 'tete-haute': 'Tête haute', temoins: 'Témoins' }[id as string] ?? id, on ? 'En marche' : 'Coupé', on, () => void (on ? asleep.add(id) : asleep.delete(id)));
      };
      if (gear.has('pilote')) add('pilote', 'Pilote auto', pilot.goal ? pilot.goal.name || 'En route' : 'Où aller ?', pilot.active, () => (pilot.active ? (deck.wide = true) : choose()));
      if (gear.has('radar')) add('radar', 'Radar 3D', deck.wide ? 'Affiché' : 'Voir autour', deck.wide, () => (deck.wide = !deck.wide));
      const sun = view.gen?.sun;
      if (sun) add('toit-ouvrant', 'Toit ouvrant', sun.target > 0.5 ? 'Ouvert' : sun.target > 0 ? 'Entrouvert' : 'Fermé', sun.target > 0, () => (sun.target = sun.target > 0.5 ? 0 : sun.target > 0 ? 1 : 0.14));
      if (gear.has('vitres')) add('vitres', 'Vitres', ['Claires', 'Teintées', 'Sombres'][shade], shade > 0, () => (shade = (shade + 1) % 3));
      if (gear.has('regulateur')) {
        const { held } = equipment;
        for (const by of ['regulateur', 'limiteur'] as const) add(by, by === 'regulateur' ? 'Régulateur' : 'Limiteur', held?.by === by ? `${Math.round(held.speed * 3.6)} km/h` : 'Coupé', held?.by === by, () => equipment.toggle(by));
      }
      for (const o of ['une-pedale', 'tete-haute', 'temoins'] as const) flip(o);
      // dans les portes et le plancher : rien à commander, mais elle est là
      if (gear.has('insonorisation')) add('insonorisation', 'Insonorisation', 'Toujours active', true, () => undefined);
      return out;
    };
    /** Carte autour de la voiture. Sans grossissement demandé, celui que la carte prend d'elle-même. */
    const chart = (c: CanvasRenderingContext2D, w: number, h: number, v: typeof vehicle, zoom?: number): void => {
      const at = [c, w, h, v.ch.pos.x, v.ch.pos.z, Math.atan2(-v.ch.fwd.z, v.ch.fwd.x)];
      (map.draw as (...a: unknown[]) => void).apply(map, zoom === undefined && map.draw.length < 7 ? at : [...at, zoom ?? 1]);
    };
    /** Caméra de recul, et depuis combien de temps la marche arrière est quittée : en manœuvre, l'image ne clignote pas d'un sens à l'autre. */
    const lens = new RearCamera(PLAY.touch || LEAN.on ? 256 : 480);
    let forward = 9;
    const reversing = (): boolean => gear.has('radar') && forward < 0.8 && !visit.active && !tech;
    const deck: Deck = new Deck({
      tiles,
      map: chart,
      wide: () => void (visit.active || maps.toggle()),
      scene: () => (pilot.active || gear.has('radar') ? (c, w, h) => drawScene(c, w, h, vehicle, pilot.radar, pilot) : null),
      piloting: () => pilot.active,
      halt: () => pilot.stop('Pilote automatique coupé.'),
      back: () => (reversing() ? { camera: (c, w, h) => drawRear(c, w, h, vehicle, pilot.radar, lens), near: (c, w, h) => drawNear(c, w, h, vehicle, pilot.radar) } : null),
    });
    touchDeck({
      deck,
      canvas,
      camera: gs.camera,
      near: () => rig.mode === 1 && (!visit.active || deck.preview) && !menu.open && !maps.open,
      panes: () => [view.cockpit.centre.panel, view.cockpit.centre.lower],
      big: () => [fit.canvas, fit.lower],
      pressed: () => view.cockpit.refreshDeck(),
    });
    const equipment = new Equipment({
      has,
      behind: () => behind(pilot.radar),
      say: (text, ms) => hud.notify(text, ms),
      volume: () => settings.volume * settings.effectSound,
      piloting: () => (pilot.active ? pilot.line : ''),
      takeOver: () => pilot.stop('Pilote automatique coupé : la voiture est à toi.'),
    });
    const headUp = new HeadUp();
    const extras = new ExtrasPanel(
      () => ({ id: ride.config.id, fitting }),
      async () => {
        // la caméra ne doit jamais empêcher la pièce de se poser
        if (visit.inside) await approach(sheet()).catch((err: unknown) => void faults.note('gros plan du garage', err));
      },
      () => void faults.run('pièces complémentaires', fitAll),
    );
    /** Ce qui reste des bruits derrière une insonorisation renforcée. */
    const hushed = { ...settings };
    const heard = (): Settings => {
      const open = ear.inside ? (view.gen?.sun?.open ?? 0) : 0;
      const wall = ear.inside && gear.has('insonorisation');
      if (!wall && !open) return settings;
      // toit ouvert : la ville entre, et l'échappement avec elle
      const k = (shut: number): number => (wall ? shut : 1) * (1 - open) + 1.25 * open;
      return Object.assign(hushed, settings, { engineSound: k(0.5) * settings.engineSound, effectSound: k(0.65) * settings.effectSound, citySound: k(0.45) * settings.citySound });
    };
    /** Onglet Options du garage : l'écran de la voiture, puis ce qu'il commandera. */
    const choices = new OptionsTab({
      car: () => ({ id: ride.config.id, facts: fitting.facts }),
      changed: (what) => {
        if (what === 'ecran') return void (view.cockpit.display = displayOf(ride.config.id));
        const roof = what === 'toit-ouvrant';
        faults.run('options', fitAll);
        view.cockpit.refreshDeck();
        // l'ouverture est découpée dans la tôle : la voiture est refabriquée, et la caméra vient voir son toit
        if (roof) void swap(null).then(() => (peek(), choices.sync())).catch((err: unknown) => void faults.note('toit ouvrant', err));
        else if (rig.mode !== 1) rig.cabin();
      },
      shown: (on) => {
        deck.preview = on;
        if (on) look('options');
        // le garage ne redemande pas la vue de l'onglet qu'il croyait déjà ouvert
        else window.setTimeout(() => shown === 'options' && visit.inside && look((document.getElementById('garage')?.dataset.cat as CatId | undefined) ?? 'accueil'), 0);
        view.cockpit.refreshDeck();
      },
    });
    /** Le toit, vu de trois quarts en hauteur, qui s'ouvre et se referme une fois. */
    const peek = (): void => {
      const sun = view.gen?.sun;
      rig.technical({ target: [-0.05, vehicle.plan.reach.top - 0.1, 0], az: 52, el: 34, dist: 3 });
      if (!sun) return;
      sun.target = 1;
      window.setTimeout(() => (sun.target = 0), 4200);
    };
    // ================================================================ partie à plusieurs
    /** Corps qui suivent les voitures des autres, et voix de leurs moteurs : gardés d'une voiture à l'autre. Ombre au sol de chacune, et sa fiche. */
    const solids = new Map<string, Solid>();
    const voices = new Map<number, { sound: Sound; of: Double | null; rest: number; wait: number }>();
    const blots = new WeakMap<Double, ContactShadow>();
    const sheets = new WeakMap<Double, CarConfig>();
    /** Matières de chacun, à lui seul : avec les miennes, ses phares allumeraient les miens, et sa peinture repeindrait ma voiture. */
    const stuffs = new Map<number, typeof mats>();
    /** Voiture d'un autre joueur : fabriquée comme la mienne, un peu plus simple, et posée dans la ville. */
    const another = (config: unknown, slot: number): Promise<Double> => {
      const made = queue.then(async () => {
        const rest = PhysicsWorld.fresh();
        const own = stuffs.get(slot) ?? createMaterials(gs.renderer.capabilities.getMaxAnisotropy(), 0.5);
        stuffs.set(slot, own);
        const dress = legal({ ...ORIGINAL, ...(config as CarConfig) });
        const grade = MESH.level;
        const less = Math.min(grade, 3) as Grade;
        MESH.level = less;
        const next = await Ride.build({ ...shop, physics: rest, mats: own }, dress).finally(() => {
          if (MESH.level === less) MESH.level = grade;
        });
        const { root, looseWheels, glow } = next.view;
        // une lampe de plus dans la ville changerait la recette de toutes ses matières
        const lamps: THREE.Object3D[] = [];
        root.traverse((o) => {
          if ((o as THREE.Light).isLight) lamps.push(o);
          const m = (o as THREE.Mesh).material;
          for (const q of m ? (Array.isArray(m) ? m : [m]) : []) {
            q.userData.rank = 0;
            if (q.transparent) q.forceSinglePass = true;
          }
        });
        for (const l of lamps) l.removeFromParent();
        const size = Double.size(next.vehicle);
        const key = `${slot} ${size.map((n) => n.toFixed(1)).join(' ')}`;
        if (!solids.has(key)) solids.set(key, physics.addDynamicBox([40 * slot, -900, 0], size, 1400).body as unknown as Solid);
        const d = new Double(next, rest, solids.get(key)!);
        sheets.set(d, dress);
        const blot = new ContactShadow();
        blots.set(d, blot);
        gs.scene.add(root, looseWheels, glow.floor, blot.group);
        city.shadow.patch(root, 1);
        keepScreenColors(root);
        pipe.prepare(gs.scene, gs.camera, root);
        if (d.distant) {
          const { mesh } = d.distant;
          gs.scene.add(mesh);
          city.shadow.patch(mesh, 1);
          // montrée un instant, le temps que la carte graphique apprenne à la dessiner
          mesh.visible = true;
          pipe.prepare(gs.scene, gs.camera, mesh);
          mesh.visible = false;
        }
        const leave = d.dispose.bind(d);
        d.dispose = () => {
          glow.floor.removeFromParent();
          blot.group.removeFromParent();
          leave();
        };
        return d;
      });
      queue = made.then(
        () => undefined,
        () => undefined,
      );
      return made;
    };
    if (PLAY.edition === 'general' && !LEAN.on)
      party = new Party({
        cloud,
        car: () => sheet(),
        sky: () => ({ hour: settings.hour, weather: skies.weather.name }),
        setSky: (s) => {
          const known = s && (SKIES as readonly string[]).includes(s.weather) && ['matin', 'jour', 'soir', 'nuit'].includes(s.hour);
          together = known ? s : null;
          weather(settings);
        },
        build: another,
        say: (text, ms) => hud.notify(text, ms),
        changed: () => {
          city.life.wanted = party?.active && !crowd ? 0 : folk;
          multi?.render();
        },
      });
    const tags = party && new MateTags();
    const multi: MultiPanel | null =
      party &&
      new MultiPanel({
        party,
        login: cloud,
        near: ({ name, double: d }) => {
          if (!d?.here) return;
          // à sa droite, tourné comme lui
          const [f, r] = [new THREE.Vector3(1, 0, 0).applyQuaternion(d.quat), new THREE.Vector3(0, 0, 1).applyQuaternion(d.quat)];
          travel({ ...home, name: `À côté de ${name}`, x: d.pos.x + 3.6 * r.x, y: d.floor, z: d.pos.z + 3.6 * r.z, yaw: Math.atan2(-f.z, f.x) });
          menu.toggle(false);
        },
        traffic: {
          on: () => crowd,
          set: (on) => {
            crowd = on;
            city.life.wanted = party?.active && !crowd ? 0 : folk;
          },
        },
      });
    if (multi) cloud.listeners.push(() => multi.render());
    /** Les autres joueurs, à chaque image : leurs voitures à leur place, et la mienne envoyée. */
    const sightAt = new THREE.Matrix4();
    /** Comment je vois cet endroit : la ville cache le plus souvent un ami dès qu'il tourne au coin de la rue. */
    const frame = new THREE.Frustum();
    const ball = new THREE.Sphere(new THREE.Vector3(), 4);
    const see = (p: THREE.Vector3, far: number): Sight => {
      if (far > 12 && !visit.inside && city.skyline.enabled && city.skyline.roofs.hides(p.x - 3, p.x + 3, p.z - 3, p.z + 3, p.y + 2)) return 'cachée';
      ball.center.copy(p);
      return far < 7 || frame.intersectsSphere(ball) ? 'vue' : 'à côté';
    };
    const meet = (dt: number, floor: number): void => {
      if (!party?.active) return;
      const now = party.tick(last, dt);
      frame.setFromProjectionMatrix(sightAt.multiplyMatrices(gs.camera.projectionMatrix, gs.camera.matrixWorldInverse));
      const reach = [38, 46, 60, 80][settings.textures] ?? 60;
      for (const d of party.doubles.values()) {
        d.update(now, dt, gs.camera.position, gs.night, see, reach);
        const { vehicle: v, view: q } = d.ride;
        const blot = blots.get(d)!;
        blot.group.visible = d.seen && (d.near || d.pos.distanceTo(gs.camera.position) < 130);
        q.glow.floor.visible = d.near;
        if (blot.group.visible) blot.update(v, d.pos, d.quat, d.floor);
        if (d.near) q.glow.update(dt, v, gs.night, d.pos, d.quat, d.floor);
      }
      const { ch, corners, steering, electrical, harness, engine } = vehicle;
      party.send(
        {
          x: pos.x,
          y: pos.y,
          z: pos.z,
          q: [quat.x, quat.y, quat.z, quat.w],
          v: [ch.vel.x, ch.vel.y, ch.vel.z],
          steer: (steering.left.phi + steering.right.phi) / 2,
          spin: [corners[0].omega, corners[1].omega, corners[2].omega, corners[3].omega],
          rpm: vehicle.rpm,
          gas: vehicle.throttleEff,
          brake: vehicle.brakeEff,
          gear: vehicle.gearbox.targetGear,
          low: pos.y - floor,
          lamps: electrical.headlights,
          left: harness.leftOn || harness.hazard,
          right: harness.rightOn || harness.hazard,
          live: engine.ignition,
          nitro: vehicle.nitroOn,
          hand: vehicle.handbrakeEff > 0.1,
          away: visit.active,
        },
        now,
      );
    };
    /** Moteur des autres, d'autant plus faible qu'ils sont loin, et étouffé depuis l'habitacle. */
    const quiet = { ...settings };
    const outside = { ...ear };
    const calm = [0, 0, 0, 0];
    const hearThem = (dt: number, volumes: Settings): void => {
      for (const [slot, d] of party?.doubles ?? []) {
        const far = d.here ? d.pos.distanceTo(gs.camera.position) : Infinity;
        let voice = voices.get(slot);
        if (!voice && far < 120) voices.set(slot, (voice = { sound: new Sound(), of: null, rest: 0, wait: 0 }));
        if (!voice) continue;
        if (voice.of !== d) {
          voice.of = d;
          voice.sound.dress(sheets.get(d)!);
        }
        if (far > 180) continue;
        // de près, à chaque image ; plus loin, un moteur à peine audible se règle quinze fois par seconde
        voice.wait += dt;
        if (voice.wait < (far < 20 ? 0 : far < 60 ? 0.03 : 0.065)) continue;
        const beat = voice.wait;
        voice.wait = 0;
        const k = clamp(9 / (far + 5), 0, 1) * (ear.inside ? 0.45 : 0.8);
        Object.assign(outside, { inside: false, distance: Math.max(far, 3), behind: 0.5 });
        Object.assign(quiet, volumes, { engineSound: volumes.engineSound * k, effectSound: volumes.effectSound * k * 0.5, citySound: 0 });
        voice.sound.update(beat, 1, d.ride.vehicle, outside, calm, quiet, false);
        // la ville, elle, ne s'entend qu'une fois : par mes oreilles
        const air = voice.sound.city as unknown as Record<'update' | 'weather', (...a: unknown[]) => void> | null;
        air?.update([], cityEar, d.pos, 0, 0, 0, 1);
        air?.weather(0, 0, 1, 0, 0, false, 0);
        voice.rest = 1;
      }
      // trop loin, au garage ou parti : sa voix s'éteint, puis ne coûte plus rien
      for (const [slot, voice] of voices) {
        const d = party?.doubles.get(slot);
        if (voice.rest <= 0 || (d && d.here && d.pos.distanceTo(gs.camera.position) <= 180)) continue;
        voice.rest -= dt;
        voice.sound.update(dt, 1, vehicle, outside, calm, quiet, true);
      }
    };

    const menu = new SettingsMenu(settings, applySettings, canvas, [{ label: 'Réparer la voiture', run: repair }], new CloudBox(cloud).el, {
      wheel: () => wheelPage.show(),
      wheelState: () => (!controls.wheel.profile.steer ? 'non réglé' : !controls.wheel.profile.on ? 'désactivé' : !controls.wheel.present ? 'débranché' : { moteur: 'retour de force actif', manette: 'mode manette, sans retour de force', absent: 'branché', impossible: 'branché', 'a activer': 'retour de force à activer', 'sans moteur': 'sans retour de force' }[force.state]),
      version: () => (location.href = location.pathname),
      // la page repart sur ce seul choix : la qualité et la partie restent
      device: () => (location.href = `${location.pathname}?version=optimisee&qualite=${settings.lean}&appareil=choisir`),
      homing: { on: () => controls.wheel.profile.recenter, set: (on) => ((controls.wheel.profile.recenter = on), saveProfile(controls.wheel.profile)) },
      dials: [dashes.chips('kind', 'choice', ''), dashes.chips('face', 'choice', '')],
      diagnose: () => void diag.run(),
      ...(multi ? { multi } : {}),
    });
    /** Qualité d'image, réglable aussi depuis le garage. */
    const levels = new QualityPicker(() => settings.quality, (q) => menu.quality(q));
    const wheelNote = PLAY.touch ? null : new WheelNote(controls.wheel, force, wheelPage);
    const play = PLAY.lab ? null : new PlayHud();
    /** Téléphone et tablette : commandes à l'écran. */
    const touch = PLAY.touch
      ? new TouchPad(
          PLAY.edition === 'tablette',
          [
            { id: 'reglages', name: 'Réglages', act: () => menu.toggle() },
            { id: 'garage', name: 'Garage', act: () => toGarage() },
            { id: 'carte', name: 'Carte', act: () => maps.toggle() },
            { id: 'camera', name: 'Caméra', act: () => nextCamera() },
            { id: 'mecanique', name: 'Mécanique', act: () => setTech(tech ? null : 'ensemble'), on: () => tech !== null },
            { id: 'refaire', name: 'Réparer', act: () => travel(home) },
            { id: 'ecran', name: 'Écran', act: () => screen.toggle(), on: () => screen.open },
            { id: 'nitro', name: 'Nitro', act: () => undefined, show: () => vehicle.nitroKg > 0, on: () => vehicle.nitroOn },
            { id: 'klaxon', name: 'Klaxon', act: () => undefined },
            { id: 'phare', name: 'Phares', act: () => (vehicle.electrical.headlights = !vehicle.electrical.headlights), on: () => vehicle.electrical.headlights, extra: true },
            { id: 'portiere', name: 'Portières', act: () => controls.tap('Minus'), on: () => vehicle.panels.some((p) => p.spec.id.startsWith('porte') && p.isOpen), extra: true },
            { id: 'capot', name: 'Capot', act: () => vehicle.panels.find((p) => p.spec.id === 'capot')?.toggle(), on: () => !!vehicle.panels.find((p) => p.spec.id === 'capot')?.isOpen, extra: true },
            { id: 'boite', name: 'Boîte manuelle', act: () => (vehicle.assisted = !vehicle.assisted), on: () => !vehicle.assisted, extra: true },
            { id: 'essai', name: 'Mode', act: () => (nextDrive(), hud.notify(`Mode ${DRIVES[driveMode].name}`, 1600)), extra: true },
            { id: 'demarrer', name: 'Moteur', act: () => controls.tap('i'), on: () => vehicle.engine.ignition, extra: true },
          ],
          (d) => controls.tap(d > 0 ? 'e' : 'f'),
        )
      : null;
    if (touch) {
      controls.touch = touch.state;
      const r = document.createElement('div');
      r.id = 'rotate';
      r.append(icon('telephone', 74), 'Tourne ton téléphone à l’horizontale pour conduire');
      document.body.append(r);
    }
    /** Branche la voiture du moment sur tout ce qui l'entoure : lumières, ombres, reflets, caméras, étiquettes, sons. */
    const mount = (): void => {
      ({ vehicle, view, windshield } = ride);
      fitting = new Fitting(vehicle, factsNow());
      pilot.stop('Pilote automatique coupé : la voiture vient de changer.');
      faults.run('pièces complémentaires', fitAll);
      extras.sync();
      choices.sync();
      deck.reset();
      pilot.radar.clear();
      view.cockpit.deck = deck;
      view.cockpit.display = displayOf(ride.config.id);
      headUp.mount(view.root, view.eye);
      packs.car(view.stuff);
      dashes.sync();
      setModes();
      gs.scene.add(view.root, view.looseWheels, view.glow.floor);
      gs.tintBeams(ride.config.beam);
      driveFx.smokeTint = ride.config.smoke;
      driveFx.pops = byId(EXHAUSTS, ride.config.exhaust).pops;
      driveFx.onPop = (a) => sound.bang(0.3 + 0.5 * a);
      sound.dress(ride.config);
      gs.attachBeams(view.root, vehicle.plan.lamps.head, vehicle.spec.cgHeight);
      pipe.shade = (on) => {
        view.shade(on);
        for (const d of party?.doubles.values() ?? []) if (d.here) d.ride.view.shade(on);
      };
      // la voiture est dessinée la première : ce qu'elle cache n'est alors pas calculé
      view.root.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        for (const q of m ? (Array.isArray(m) ? m : [m]) : []) {
          q.userData.rank = 0;
          if (q.transparent) q.forceSinglePass = true; // vitre à deux faces : un seul passage au lieu de deux
        }
      });
      surround.collect(view.root);
      city.shadow.patch(view.root, 1);
      keepScreenColors(view.root);
      forgetLights(view.root);
      lightAllViews(gs.scene);
      vehicle.sea = (x, z) => (x < -575 ? seaHeight(x, z, sea.t.value, sea.state.value) : z < -2400 && lakeAt(x, z) < 1.02 ? LAKE.y : -99);
      vehicle.onSnap = (p) => city.life.snap(p, vehicle);
      const car = vehicle;
      const parts = (re: RegExp): typeof car.panels => car.panels.filter((p) => re.test(p.spec.id));
      const flip = (list: typeof car.panels): void => {
        const open = list.some((p) => p.isOpen);
        for (const p of list) if (p.isOpen === open) p.toggle();
      };
      Object.assign(view.cockpit.tablet, { page: page });
      view.cockpit.tablet.link = {
        drawMap: chart,
        drive: () => driveMode,
        setDrive: (m) => ((driveMode = m), setModes()),
        hybrid: () => energyMode,
        setHybrid: (m) => ((energyMode = m), setModes()),
        all: () => (fourWheel() ? allDrive : 'auto'),
        setAll: (m) => {
          // le choix ne se fait qu'entre roues motrices que la voiture possède : une traction reste une traction
          if (!fourWheel()) return hud.notify(`Cette voiture est une ${vehicle.corners[0].axle.driven ? 'traction' : 'propulsion'} : la transmission se change au garage.`, 3000);
          allDrive = m;
          setModes();
        },
        glow: () => ({ on: ride.config.glow !== 'aucune', color: (view.glow.config ?? ride.config).glowColor, fx: (view.glow.config ?? ride.config).glowFx }),
        setGlow: (p) => {
          // la couleur choisie sur l'écran reste dans la fiche de la voiture
          const c = legal({ ...(view.glow.config ?? ride.config), ...(p.color ? { glowColor: p.color } : {}), ...(p.fx ? { glowFx: p.fx as CarConfig['glowFx'] } : {}) });
          view.glow.config = c;
          if (store.data.cars.some((q) => q.config.id === c.id)) store.put(c);
        },
        act: (id) => {
          if (id === 'demarrer') controls.tap('i');
          else if (id === 'phares') car.electrical.headlights = !car.electrical.headlights;
          else if (id === 'portes') flip(parts(/^porte/));
          else if (id === 'coffre' || id === 'capot') flip(parts(new RegExp(`^${id}`)));
          else if (id === 'vitres') car.windowTarget = car.windowTarget ? 0 : 1;
          else if (id === 'warning') car.harness.hazard = !car.harness.hazard;
          else maps.toggle();
        },
        state: (id) => (id === 'phares' ? car.electrical.headlights : id === 'portes' ? parts(/^porte/).some((p) => p.isOpen) : id === 'vitres' ? car.windowTarget > 0 : id === 'warning' ? car.harness.hazard : parts(new RegExp(`^${id}`)).some((p) => p.isOpen)),
      };
      view.cockpit.onDraw = () => {
        page = view.cockpit.tablet.page;
        screen.copy();
        fit.under(view.cockpit.centre.tall ? view.cockpit.below.c.canvas : null);
      };
      pip.attach(view);
      ui3d.attach(vehicle, view.mech);
      driveFx.tips = view.mech.tips;
      rig.size = { long: vehicle.spec.length / 4.6, top: vehicle.plan.reach.top - 0.12 };
      audit.setSpec(vehicle.spec);
      const c = ride.model?.manifest.credit;
      hud.setCredit(c ? `« ${c.title ?? 'Modèle 3D'} » par ${c.author ?? '?'} (${(c.source ?? '').replace(/^https?:\/\//, '')}), ${c.license ?? ''}, modifié` : '');
    };
    /** Choix du conducteur sur l'écran de bord, gardés d'une voiture à l'autre : caractère, énergie d'une hybride, roues motrices, page affichée. */
    let driveMode: DriveMode = 'confort';
    let energyMode: HybridMode = 'auto';
    let allDrive: AllDrive = 'auto';
    let page: ScreenPage = 'conduite';
    /** Les quatre roues sont-elles motrices sur cette voiture ? */
    const fourWheel = (): boolean => vehicle.corners.every((c) => c.axle.driven);
    const setModes = (): void => {
      vehicle.driveMode = driveMode;
      vehicle.allDrive = fourWheel() ? allDrive : 'auto';
      // en sport, une hybride garde ses deux moteurs éveillés
      if (vehicle.power) vehicle.power.mode = energyMode === 'auto' && driveMode === 'sport' ? 'sport' : energyMode;
    };
    const nextMode = (): void => {
      const list: HybridMode[] = ['auto', 'electrique', 'recharge'];
      energyMode = list[(list.indexOf(energyMode) + 1) % list.length];
      setModes();
      view.cockpit.tablet.dirty = true;
    };
    const nextDrive = (): void => {
      driveMode = DRIVE_MODES[(DRIVE_MODES.indexOf(driveMode) + 1) % DRIVE_MODES.length];
      setModes();
      view.cockpit.tablet.dirty = true;
    };
    const modeName = (): string | null => (vehicle.power && vehicle.thermal ? { auto: 'les deux', electrique: 'électrique', sport: 'les deux', recharge: 'recharge' }[energyMode] : null);
    const fit = new PanelFit(() => new ScreenPanel(canvas, gs.camera, () => ({ screen: view.cockpit.tablet, panel: view.cockpit.panel, source: view.cockpit.screen.c.canvas, near: rig.mode === 1 && !visit.active && !menu.open })), PLAY.touch);
    const screen = fit.panel;
    /** Nouvelle couleur, sans reconstruire : tout ce qui se voit, et ce qui s'entend. */
    const repaint = (c: CarConfig): void => {
      packs.lend();
      view.recolor(c);
      packs.car(view.stuff);
      packs.use();
      gs.tintBeams(c.beam);
      driveFx.smokeTint = c.smoke;
      sound.dress(c);
    };
    /** Fiche de la voiture telle qu'on la voit : avec ses dernières couleurs. */
    const sheet = (): CarConfig => view.glow.config ?? ride.config;
    /** Une voiture à la fois : la suivante attend que la précédente soit posée. */
    let queue: Promise<void> = Promise.resolve();
    /**
     * Remplace la voiture, au même endroit. @param config `null` : la même, refabriquée avec une autre finesse ; elle garde son plein et sa charge.
     * @param show au garage, la caméra vient voir de près la pièce qui change.
     */
    const swap = (config: CarConfig | null, show = false): Promise<void> => {
      const mine = queue.then(() => exchange(config, show));
      queue = mine.catch(() => undefined);
      return mine;
    };
    const exchange = async (wanted: CarConfig | null, show: boolean): Promise<void> => {
      const config = wanted ?? sheet();
      // la caméra ne doit jamais empêcher la pièce de changer
      if (show && visit.inside && config.id === sheet().id && config.body === sheet().body) await approach(config).catch((err: unknown) => void faults.note('gros plan du garage', err));
      const was = wanted ? null : { fuel: vehicle.fuel.volumeL, charge: vehicle.electrical.soc, battery: vehicle.power?.battery.soc, nitro: vehicle.nitroKg, lights: vehicle.electrical.headlights, auto: vehicle.assisted };
      const p = vehicle.ch.pos.clone();
      const yaw = Math.atan2(-vehicle.ch.fwd.z, vehicle.ch.fwd.x);
      const ground = p.y - vehicle.spec.cgHeight;
      const sys = tech;
      packs.lend(); // la nouvelle voiture copie des matières entières, pas leur version allégée
      const next = await Ride.build(shop, config).catch((err: unknown) => {
        packs.car(view.stuff);
        packs.use();
        throw err;
      });
      if (sys) setTech(null);
      const old = ride;
      ride = next;
      // l'ancienne quitte l'écran, mais n'est effacée qu'à la fin : la nouvelle reprend ses matières déjà prêtes au lieu de les refabriquer
      old.view.root.removeFromParent();
      old.view.looseWheels.removeFromParent();
      mount();
      applyNow(settings);
      // ses matières sont prêtes : l'ancienne peut rendre la place, avant que la caméra et la vue de l'atelier ne se règlent sur la nouvelle
      pipe.prepare(gs.scene, gs.camera, view.root);
      old.dispose();
      if (visit.inside) vehicle.reset(ROOM.x, ROOM.z, 0, ROOM.y);
      else vehicle.reset(p.x, p.z, yaw, ground);
      if (was) {
        vehicle.fuel.volumeL = was.fuel;
        vehicle.electrical.setCharge(was.charge);
        vehicle.electrical.headlights = was.lights;
        vehicle.assisted = was.auto;
        // sans effet si la voiture calcule ces valeurs elle-même
        Reflect.set(vehicle, 'nitroKg', was.nitro);
        if (vehicle.power && was.battery !== undefined) Reflect.set(vehicle.power.battery, 'soc', was.battery);
      }
      for (const x of [skids, shards, fx, driveFx]) x.reset();
      sync();
      acc = 0;
      faults.retry();
      pace.rest();
      if (visit.inside) {
        surround.fix(room.env, room.level * 0.95);
        // même point de vue pour une pièce ; recadrage pour une autre voiture
        if (shown === 'accueil' || shown === 'caisse') look(shown);
        else study(STUDY[shown] ?? null);
        if (studied) view.see.value = 1;
      } else if (sys) setTech(sys);
      else rig.chase();
    };

    // ================================================================ garage
    /** Ce que montre l'atelier en ce moment, et le système technique ouvert avec lui. */
    let shown: CatId | 'accueil' | 'options' = 'accueil';
    let studied: System | null = null;
    /** Moteur en marche dans l'atelier ? Et est-ce la pièce montrée qui l'a demandé, plutôt que le joueur ? */
    let lively = false;
    let byShow = false;
    let kickAt = 0;
    /** Systèmes techniques montrés avec certaines pièces : on voit ce que l'on choisit, en marche. */
    const STUDY: Partial<Record<CatId | 'accueil', System>> = { moteur: 'moteur', electrique: 'traction', batterie: 'electricite', boite: 'transmission', frein: 'freins', reservoir: 'carburant', chassis: 'chassis' };
    const study = (sys: System | null): void => {
      if (sys === studied && sys === null) return;
      studied = sys;
      const step = `la pièce montrée au garage (${sys ?? 'aucune'})`;
      faults.retry();
      if (sys) faults.enter(step);
      faults.run(step, () => view.setTechnical(sys !== null, 0));
      // la grosse batterie se choisit au même endroit que la petite : les deux se voient
      if (!faults.careful(step)) faults.run(`${step}, pièces`, () => view.setFocus(sys, sys === 'electricite' ? 'traction' : null));
      contact.group.visible = sys === null;
      if (sys) void openTech();
    };
    /** Point de vue d'un onglet ; `null` : depuis le siège. */
    const framing = (cat: CatId | 'accueil' | 'options'): TechShot | null => {
      if (cat === 'interieur' || cat === 'options') return null;
      const k = vehicle.spec.length * clamp(0.52 / ui.room, 1, 1.45);
      const [cf, , cr] = vehicle.corners;
      const wheelY = -vehicle.spec.cgHeight + vehicle.spec.front.tire.radius;
      const sys = STUDY[cat];
      if (sys) {
        // fenêtre étroite entre les panneaux : les vues d'ensemble prennent du recul, les gros plans restent
        const s = ui3d.shots[sys] ?? WIDE;
        return { ...s, dist: s.dist * (sys === 'moteur' || sys === 'transmission' ? 1 : clamp(0.52 / ui.room, 1, 1.55)) };
      }
      const at: Partial<Record<CatId | 'accueil', TechShot>> = {
        accueil: { target: [0.1, -0.12, 0], az: 36, el: 8, dist: 1.5 * k + 0.35 },
        caisse: { target: [0, -0.12, 0], az: 40, el: 9, dist: 1.52 * k + 0.4 },
        peinture: { target: [0, -0.1, 0], az: 58, el: 13, dist: 1.36 * k + 0.4 },
        roue: { target: [cf.x, wheelY + 0.05, 0.6], az: 66, el: 5, dist: 3.1 },
        style: { target: [cf.x * 0.8, wheelY + 0.25, 0], az: 24, el: 8, dist: 1.0 * k + 0.5 },
        essai: { target: [(cf.x + cr.x) / 2, -0.1, 0], az: 90, el: 5, dist: 1.6 * k + 0.4 },
        prepa: { target: [cf.x * 0.6, 0.05, 0], az: 44, el: 16, dist: 1.15 * k + 0.5 },
        echappement: { target: [-vehicle.plan.reach.rear + 0.3, wheelY, 0], az: 158, el: 7, dist: 0.62 * k + 1.2 },
        lumiere: { target: [0, -0.2, 0], az: 48, el: 10, dist: 1.42 * k + 0.4 },
        decor: { target: [0, 1.1, 0], az: 206, el: 9, dist: 13.6 },
      };
      return at[cat] ?? HOME(vehicle);
    };
    /** Gros plan du moment, et secondes avant de reprendre la vue de l'onglet. */
    let close: { key: string; t: number } | null = null;
    // le joueur tourne autour de la voiture lui-même : la caméra ne lui est pas reprise
    canvas.addEventListener('pointerdown', () => (close = null));
    canvas.addEventListener('wheel', () => (close = null), { passive: true });
    /**
     * Une pièce va changer : la caméra vient la voir de près, la regarde se poser, puis reprend sa vue. L'approche est jouée avant la fabrication, qui
     * arrête l'image un instant : elle se cache alors derrière un gros plan immobile. Plusieurs essais de suite de la même pièce : la caméra y reste.
     */
    const approach = async (config: CarConfig): Promise<void> => {
      const wide = framing(shown);
      if (!wide || shown === 'accueil' || shown === 'caisse' || shown === 'decor') return;
      const sys = STUDY[shown];
      const s = (sys && shown !== 'chassis' ? { ...(ui3d.shots[sys] ?? wide), dist: (ui3d.shots[sys] ?? wide).dist * 0.66 } : closeUp(vehicle, sheet(), config, shown)) ?? { ...wide, dist: wide.dist * 0.78 };
      const key = [...s.target, s.az, s.el].map((x) => x.toFixed(1)).join();
      const there = close?.key === key;
      close = { key, t: 1.5 };
      if (there) return;
      rig.technical({ ...s, dist: s.dist * clamp(0.5 / ui.room, 1, 1.3) });
      // la caméra arrive d'abord ; la pièce change ensuite, sous les yeux du joueur
      await pause(frozen ? 0 : dolly.seconds * 1000 + 60);
    };
    const look = (cat: CatId | 'accueil' | 'options'): void => {
      const fromCabin = shown === 'interieur' || shown === 'options';
      shown = cat;
      close = null;
      const sys = (cat !== 'options' && STUDY[cat]) || null;
      study(sys);
      // pour voir un moteur, une boîte ou un pont, autant qu'ils tournent
      const spin = cat === 'moteur' || cat === 'electrique' || cat === 'boite';
      if (spin && !lively) lively = byShow = true;
      else if (!spin && byShow) lively = byShow = false;
      // une hybride à l'arrêt coupe son moteur : pour le montrer, on lui demande de le garder en marche
      if (vehicle.power && vehicle.thermal) vehicle.power.mode = cat === 'moteur' || cat === 'boite' ? 'sport' : energyMode;
      const s = framing(cat);
      if (s) rig.technical(s, fromCabin);
      else rig.cabin();
    };
    const indoors = (on: boolean): void => {
      city.group.visible = sea.mesh.visible = sea.plain.visible = !on;
      room.group.visible = on;
      city.shadow.muted = on;
      if (on) city.shadow.update(vehicle.ch.pos);
      rig.box = on ? room.bounds : null;
      const walls: unknown = on ? room.bounds : null;
      dolly.box = walls instanceof THREE.Box3 ? walls : null;
      faults.retry();
      pace.rest(2000);
      skies.setIndoor(on ? { env: room.base } : null);
      if (on) {
        skies.lampLevel(1);
        gs.scene.updateMatrixWorld();
        if (!room.env) room.capture(gs.scene, view.root);
        skies.lampLevel(0);
      } else {
        surround.fix(null, 1);
        planar.off();
        sky = '';
        weather(settings);
      }
      packs.renew();
      applySettings(settings);
    };
    /** Sol, murs, lumière ou photos de l'atelier changés : ils prennent la qualité choisie. */
    const redecorate = (): void => {
      packs.renew();
      packs.use();
    };
    // stations-service : le pompiste travaille sur la vraie trappe de la voiture
    const fillCard = new FillCard();
    stations.port = (kind: PortKind, at, n) => {
      if (!view.flaps?.spot(kind, at, n)) {
        const p = portsOf(vehicle)[kind];
        if (!p) return false;
        at.set(...p.at);
        n.set(0, 0, p.side);
      }
      at.applyMatrix4(view.root.matrixWorld);
      n.transformDirection(view.root.matrixWorld);
      return true;
    };
    stations.flap = (kind, open) => view.flaps?.set(kind, open);
    stations.lamp = (k) => view.flaps?.glow(k);
    stations.say = (text, ms) => hud.notify(text, ms);
    stations.sound = (what) => sound.station(what);
    const frames = (): void => room.hang(store.data.cars.map((c) => c.photo).filter(Boolean));
    /** Petite photo de la voiture, toujours sous le même angle : rendue et relue sans que l'écran change. */
    const photo = (): string => {
      const cam = gs.camera;
      const keep = { p: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov, see: view.see.value };
      if (keep.see > 0.02 || rig.mode === 1) return '';
      const L = vehicle.spec.length;
      const d = 1.3 * L;
      const o = vehicle.ch.pos;
      cam.clearViewOffset();
      cam.fov = 30;
      cam.position.set(o.x + d * 0.78, o.y + 0.95, o.z + d * 0.66);
      cam.lookAt(o.x + 0.02 * L, o.y - 0.02, o.z);
      const wide = cam.aspect > 16 / 9;
      if (!wide) cam.fov = (2 * 180 * Math.atan((Math.tan((15 * Math.PI) / 180) * 16) / 9 / cam.aspect)) / Math.PI;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      pipe.toWorld.value.copy(cam.matrixWorld);
      planar.off();
      gs.scene.updateMatrixWorld();
      const hold = pipe.hold;
      pipe.hold = false;
      pipe.render(gs.scene, cam);
      const c = document.createElement('canvas');
      c.width = 320;
      c.height = 180;
      const [w, h] = [canvas.width, canvas.height];
      const [sw, sh] = wide ? [(h * 16) / 9, h] : [w, (w * 9) / 16];
      c.getContext('2d')!.drawImage(canvas, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, 320, 180);
      cam.position.copy(keep.p);
      cam.quaternion.copy(keep.q);
      cam.fov = keep.fov;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      if (hold) {
        // l'image qui attendait son tour vient d'être remplacée par la photo : la vraie vue est redessinée tout de suite
        pipe.toWorld.value.copy(cam.matrixWorld);
        pipe.render(gs.scene, cam);
      }
      pipe.hold = hold;
      return c.toDataURL('image/jpeg', 0.82);
    };
    const visit = new GarageVisit({
      rig,
      site,
      room,
      car: () => vehicle,
      place: (x, z, yaw, y) => {
        vehicle.reset(x, z, yaw, y);
        for (const q of [fx, driveFx, skids, shards]) q.reset();
        sync();
        acc = 0;
      },
      indoors,
      swap: (c) => swap(c, true),
      recolor: (c) => repaint(c),
      study,
      shot: (sys) => ui3d.shots[sys],
      reveal: () => {
        if (!studied) view.see.value = 1;
      },
      quiet: (on) => {
        document.body.classList.toggle('visite', on);
        if (on) {
          if (tech) setTech(null);
          maps.toggle(false);
          audit.toggle(false);
          menu.toggle(false);
          rateIdx = 0;
          trial = null;
          bodyMode = 0;
          view.setBodyMode(0);
          view.see.target = 0;
          if (vehicle.crash.total > 0) vehicle.repair();
        } else view.see.target = seeDrive;
      },
      opened: () => {
        shown = 'accueil';
        lively = byShow = false;
        room.dress(store.data.decor);
        frames();
        redecorate();
        ui.show(store.current);
      },
      closed: () => {
        close = null;
        ui.hide();
        lively = true; // on repart moteur en marche
        byShow = false;
      },
      sound: (what) => sound.garage(what === 'porte' ? 'rideau' : what, what === 'neon' ? 0.45 : 0.7),
    });
    const ui = new GarageUi(
      {
        show: (c, fresh) => visit.show(c, fresh),
        recolor: (c) => repaint(c),
        look,
        leave: () => visit.leave(),
        ignition: () => {
          lively = !vehicle.engine.ignition;
          byShow = false;
        },
        rev: (on) => (visit.rev = on ? 0.55 : 0),
        running: () => vehicle.engine.ignition,
        busy: () => visit.busy,
        photo,
        hang: () => frames(),
        decorate: (d) => {
          room.dress(d);
          redecorate();
        },
        honk: () => (vehicle.hornTime = 0.9),
      },
      store,
      cloud,
      canvas,
      import.meta.env.BASE_URL,
    );
    dashes.attach(document.getElementById('garage'));
    extras.attach(document.getElementById('garage'));
    choices.attach(document.getElementById('garage'));
    levels.attach(document.getElementById('garage'));
    const invite = document.createElement('button');
    invite.id = 'gsign';
    invite.type = 'button';
    invite.append('Entrer dans le garage', Object.assign(document.createElement('kbd'), { textContent: 'Entrée' }));
    invite.addEventListener('click', () => visit.enter());
    document.body.append(invite);
    /** Dernier endroit : noté toutes les quatre secondes, quand la voiture roule sur ses roues. */
    let parkAt = 4;
    const remember = (dt: number): void => {
      if ((parkAt -= dt) > 0) return;
      parkAt = 4;
      const { pos: p, fwd } = vehicle.ch;
      if (visit.active || vehicle.flotation.drowned || !vehicle.corners.every((c) => c.inContact) || vehicle.ch.up.y < 0.8) return;
      const o = store.data.spot;
      if (o && Math.hypot(o.x - p.x, o.z - p.z) < 1.5) return;
      const y = Math.min(...vehicle.corners.map((c) => c.contact.y));
      const spot: Place = { id: 'ici', name: 'Dernier endroit', x: Math.round(p.x * 100) / 100, y: Math.round(y * 100) / 100, z: Math.round(p.z * 100) / 100, yaw: Math.round(Math.atan2(-fwd.z, fwd.x) * 1000) / 1000 };
      // toute la sauvegarde est récrite, photos comprises : entre deux images, quand le navigateur n'a rien d'autre à faire
      if ('requestIdleCallback' in window) window.requestIdleCallback(() => store.park(spot), { timeout: 3000 });
      else store.park(spot);
    };
    city.shadow.patch(city.life.group, 0.5);
    city.shadow.patch(gs.scene);
    mount();
    keepScreenColors(gs.scene);
    lightAllViews(gs.scene);
    applySettings(settings);
    // version de développement : on arrive sur la mécanique, « Conduire » (Entrée) pour prendre le volant ; sinon, au volant tout de suite
    // en qualité minimale ou basse, on arrive au volant partout : la vue mécanique ne s'ouvre que si on la demande
    setTech(PLAY.lab && !light ? 'ensemble' : null);
    /** General et mobile : accélérer suffit à lancer le moteur, au départ comme après un calage. */
    let wakeAt = PLAY.lab ? Infinity : performance.now() + 600;
    const wake = (now: number, gas: number): boolean => {
      if (PLAY.lab || visit.active || stations.busy) return false;
      const e = vehicle.engine;
      const alive = vehicle.thermal && !vehicle.power?.ready ? e.running || e.starter : e.ignition;
      const first = wakeAt > 0 && now > wakeAt && !e.ignition;
      if (alive || e.dead || vehicle.fuel.exploded || !(gas > 0.15 || first) || now - wokeAt < 900) return false;
      wokeAt = now;
      wakeAt = -1;
      return true;
    };
    let wokeAt = 0;
    let toldAt = 0;
    /** General et mobile : on n'est jamais bloqué. Panne sèche : un bidon ; batterie 12 V à plat : un booster ; réserve : où aller. */
    const stuck = { dry: 0, flat: 0, low: false };
    const help = (dt: number): void => {
      const { fuel, power, electrical, engine: e, damage } = vehicle;
      if (visit.active || stations.busy || fuel.exploded) return;
      const km = (k: PortKind): string => `${(stations.closest(k, pos) / 1000).toFixed(1).replace('.', ',')} km`;
      const gas = vehicle.thermal ? fuel.volumeL / fuel.spec.capacityL : 1;
      const volt = power && power.battery.spec.kWh >= 5 ? power.battery.soc : vehicle.thermal ? 0 : 1;
      const low = vehicle.thermal ? gas < 0.12 && volt < 0.3 : volt < 0.12;
      if (low && !stuck.low) hud.notify(vehicle.thermal ? `Réserve : station essence à ${km('carburant')}. Ouvre la carte pour la trouver.` : `Batterie faible : station électrique à ${km('charge')}. Ouvre la carte pour la trouver.`, 6000);
      stuck.low = low;
      if (PLAY.lab) return;
      const rest = Math.abs(vehicle.speed) < 0.6;
      stuck.dry = rest && vehicle.thermal && fuel.volumeL < 0.05 && !fuel.holes.length && !(power && power.battery.soc > 0.06) ? stuck.dry + dt : 0;
      if (stuck.dry > 2.5) {
        stuck.dry = 0;
        fuel.volumeL = Math.min(6, fuel.spec.capacityL);
        hud.notify(`Panne sèche : un bidon de 6 L vient d’être versé. Station essence à ${km('carburant')}.`, 6000);
      }
      stuck.flat = rest && !e.running && vehicle.thermal && !power?.ready && e.ignition && electrical.soc < 0.3 ? stuck.flat + dt : 0;
      if (stuck.flat > 2.5) {
        stuck.flat = 0;
        electrical.setCharge(0.75);
        damage.battery = Math.max(damage.battery, 0.75);
        hud.notify('Batterie de démarrage à plat : coup de booster, tu peux redémarrer.', 5000);
      }
    };
    /** Vue du siège : le compteur de l'interface se fait petit, la voiture a les siens. */
    let seated = false;
    /** Le conseil sur l'écran tactile n'est donné qu'une fois. */
    let told = false;
    /** Ce que les mains sentent : couple de la colonne, chocs des roues avant, ABS, limiteur, perte d'adhérence. */
    const loads = [0, 0];
    /** Angle entre l'avant de la voiture et sa vraie trajectoire (rad). */
    const drift = (): number => {
      const { fwd: f, vel: q } = vehicle.ch;
      return Math.hypot(q.x, q.z) < 2 ? 0 : Math.atan2(f.x * q.z - f.z * q.x, f.x * q.x + f.z * q.z);
    };
    const feel = (): Feel => {
      let jolt = 0;
      let slide = 0;
      loads.forEach((was, i) => {
        const c = vehicle.corners[i];
        jolt = Math.max(jolt, Math.abs(c.fn - was));
        loads[i] = c.fn;
        if (Math.abs(vehicle.speed) > 5) slide = Math.max(slide, Math.abs(c.slipAngle));
      });
      const spin = Math.max(...vehicle.corners.map((c) => (c.slipSpeed > 3 ? Math.min(1, c.slipSpeed / 12) : 0)));
      return {
        // pilote automatique : le volant du joueur reste libre, sinon ses propres mouvements passeraient pour une reprise en main
        torque: pilot.active ? 0 : -vehicle.steering.columnTorque,
        speed: vehicle.speed,
        lock: vehicle.steering.lock,
        slide: drift(),
        gas: vehicle.throttleEff,
        heavy: clamp((jolt - 700) / 5200, 0, 1) + clamp((slide - 0.16) / 0.25, 0, 0.35) + (vehicle.crash.total > 2000 ? 1 : 0),
        fine: (vehicle.brakes.absActive.some(Boolean) ? 0.6 : 0) + (vehicle.engine.fuelCut ? 0.4 : 0) + 0.3 * spin,
      };
    };

    /** Secondes depuis la dernière mise à jour des affichages posés sur l'image. */
    let idle = 0;
    /** Le joueur n'est prévenu qu'une fois que son ordinateur peine. */
    let warned = false;
    /** Une image du jeu : commandes, physique, ville, puis dessin. */
    const step = (now: number): void => {
      const raw = (now - last) / 1000;
      const dt = (FRAME.dt = clamp(pace.step(now), 0, 0.05));
      last = now;
      diag.begin();
      // en ville ou à la campagne : chacune garde l'allègement qui lui convient
      const urban = visit.active || tech ? NaN : city.mood(pos.x, pos.z).town;
      const shifted = urban > 0.6 ? auto.enter('ville') : urban < 0.25 ? auto.enter('campagne') : false;
      if ((auto.update(raw) || shifted) && auto.free) applySettings(settings);
      if (!warned && auto.drop >= Math.min(4, auto.max) && auto.fps < 0.8 * Math.min(60, pace.goal) && !visit.active) {
        warned = true;
        const why = gpu.soft ? 'Le navigateur dessine sans ta carte graphique.' : gpu.inner && !PLAY.touch ? `Le jeu est dessiné par « ${gpu.name} », la puce du processeur, pas par une vraie carte graphique.` : 'L’image ralentit.';
        hud.notify(`${why} Échap, puis « Mesurer ce qui bloque » dit quoi faire.`, 9000);
      }
      if (menu.open && now - toldAt > 1000) (toldAt = now), report(settings);
      const { drive, ui: keys } = controls.update(dt, Math.abs(vehicle.speed), vehicle.steering.lock);
      const near = !visit.active && !tech && site.offers(vehicle.ch.pos, vehicle.speed);
      invite.classList.toggle('on', near && !menu.open && !maps.open);
      if (near && keys.toggleTech) {
        visit.enter();
        keys.toggleTech = false;
      } else if (!visit.active && !tech && site.holds(vehicle.ch.pos)) visit.enter();
      if (visit.active) {
        // au garage, seules quelques touches gardent un sens
        if (visit.phase === 'dedans') {
          if (keys.menu && !menu.open && !choices.close() && !ui.back()) visit.leave();
          else if (keys.menu && menu.open) menu.toggle(false);
        } else if (keys.menu || keys.toggleTech) visit.skip();
        for (const k of Object.keys(keys) as (keyof typeof keys)[]) (keys[k] as boolean | number) = typeof keys[k] === 'number' ? 0 : false;
      }
      if (keys.reset) travel(home);
      if (keys.map) maps.toggle();
      if (keys.screen && !visit.active) screen.toggle();
      if (keys.driveMode && !visit.active) {
        nextDrive();
        hud.notify(`Mode ${DRIVES[driveMode].name}`, 1600);
      }
      if (keys.camera) {
        nextCamera();
        if (rig.mode === 1 && !told) {
          told = true;
          hud.notify('Touche l’écran au milieu du tableau de bord : modes, énergie, roues motrices, carte.', 5000);
        }
      }
      if (keys.menu) {
        if (diag.open) diag.hide();
        else if (maps.open) maps.toggle(false);
        else if (screen.open) screen.toggle(false);
        else if (audit.open) audit.toggle(false);
        else menu.toggle();
      }
      if (keys.toggleTech) setTech(tech ? null : 'ensemble');
      if (keys.techStep) {
        const list = SYSTEMS.filter((q) => viewsOf(vehicle).includes(q));
        setTech(tech ? list[(list.indexOf(tech) + keys.techStep + list.length) % list.length] : 'ensemble');
      }
      if (keys.cycleRate) cycleRate();
      if (keys.toggleNight) night();
      if (keys.bodyMode && !tech) {
        // carrosserie → transparente → sans carrosserie → mécanique seule
        if (bodyMode === 0 && seeDrive < 1) seeDrive = 1;
        else {
          bodyMode = ((bodyMode + 1) % 3) as BodyMode;
          seeDrive = 0;
        }
        view.see.target = seeDrive;
        view.setBodyMode(bodyMode);
      }
      if (keys.toggleAssist) {
        vehicle.assisted = !vehicle.assisted;
        if (!PLAY.lab) hud.notify(vehicle.assisted ? 'Boîte automatique' : 'Boîte manuelle : à toi de passer les rapports', 2200);
      }
      if (keys.manual) vehicle.assisted = false;
      // sans pédale d'embrayage, elle s'occupe d'elle-même
      vehicle.autoClutch = pilot.active || (controls.wheelNow ? !controls.wheel.profile.clutch : !PLAY.lab);
      if (wake(now, pilot.active ? 1 : drive.throttle)) drive.toggleIgnition = true;
      if (keys.toggleSteerAssist) vehicle.steerAssist = !vehicle.steerAssist;
      if (keys.toggleDebug) hud.toggleDebug();
      if (keys.toggleHelp) hud.toggleHelp();
      if (keys.toggleHood && !tech) view.toggleHood();
      if (keys.toggleAbs) vehicle.brakes.absEnabled = !vehicle.brakes.absEnabled;
      if (keys.biasDelta) vehicle.brakes.adjustBias(keys.biasDelta);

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
      const rate = party?.active ? 1 : RATES[rateIdx]; // pas de ralenti à plusieurs : les autres n'y seraient pas
      // menu ouvert : pause en roulant ; à l'arrêt le moteur continue, pour voir l'effet des réglages. Au doigt, l'écran de la voiture cache aussi les commandes
      // à plusieurs, le monde ne s'arrête pas : les autres continuent de rouler
      const paused = party?.active ? false : ((menu.open || (PLAY.touch && screen.open)) && Math.abs(vehicle.speed) > 0.8) || maps.open || wheelPage.open;
      const simDt = paused ? 0 : dt * rate;
      acc += simDt;
      // le pompiste fait couper le moteur pendant le plein, et le relance avant de laisser partir
      if (stations.ignition !== null && stations.ignition !== vehicle.engine.ignition && now - kickAt > 700) {
        drive.toggleIgnition = true;
        kickAt = now;
      } else if (stations.hold) drive.toggleIgnition = false;
      if (visit.active) {
        // contact : la touche I et le bouton disent ce que l'on veut, l'atelier s'en charge
        if (drive.toggleIgnition && visit.phase === 'dedans') {
          lively = !lively;
          byShow = false;
        }
        const late = now - kickAt > 700;
        drive.toggleIgnition = late && !visit.busy && visit.phase !== 'entree' && lively !== vehicle.engine.ignition;
        if (drive.toggleIgnition) kickAt = now;
      }
      let input: DriveInputs = visit.active ? visit.inputs(drive) : menu.open || maps.open ? { ...drive, throttle: 0, brake: 0.4, steer: 0, clutch: 0, handbrake: party?.active && Math.abs(vehicle.speed) > 1 ? 0 : 1, toggleIgnition: false } : stations.hold ? { ...keep(drive), throttle: 0, brake: 0.5, handbrake: 1, steer: 0, shiftUp: false, shiftDown: false } : keep(drive);
      // la carte s'est peut-être refermée d'elle-même après le choix ; sinon, c'est fait ici, et le choix abandonné est oublié
      if (picked && maps.open) maps.toggle(false);
      picked = false;
      if (aiming && !maps.open) aiming = false;
      aim.classList.toggle('on', aiming);
      if (pilot.active && (visit.active || stations.hold || !gear.has('pilote'))) pilot.stop();
      // le garage est quitté avec son onglet Options ouvert : l'écran de la voiture redevient celui de tous les jours
      if (!visit.active && choices.open) choices.close();
      forward = vehicle.gearbox.targetGear < 0 ? 0 : forward + dt;
      const scan = !pilot.active && !visit.active && simDt > 0 && (reversing() || (deck.wide && (rig.mode === 1 || screen.open)));
      if (scan) faults.run('radar 3D', () => pilot.radar.update(simDt, vehicle, reversing() ? SWEEP.n + 8 : SWEEP.n, reversing(), pilot.others?.list ?? []));
      // un menu est ouvert, ou l'on fait le plein : le pilote ne touche plus à rien
      const led = pilot.active && !visit.active && !menu.open && !maps.open && !stations.hold;
      if (!visit.active && !menu.open && !maps.open && !stations.hold) input = pilot.active ? (faults.run('pilote automatique', () => void (input = pilot.drive(input, simDt))), input) : equipment.drive(input, simDt);
      let steps = 0;
      diag.mark('commandes');
      while (acc >= PHYSICS_DT && steps < 24) {
        prevP.copy(curP);
        prevQ.copy(curQ);
        visit.pull();
        // le pilote tient son volant à cadence fixe, même quand les images sont rares
        if (led) faults.run('pilote automatique', () => void (input = pilot.hold(PHYSICS_DT, input)));
        vehicle.step(PHYSICS_DT, input);
        if (party?.active) for (const d of party.doubles.values()) d.push(PHYSICS_DT, plotOf(vehicle, curP, curQ));
        physics.step();
        readBody(curP, curQ);
        // les actions ponctuelles (changement de rapport, contact) ne sont appliquées qu'une fois
        input = { ...input, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false, puncture: false, ignite: false, explode: false, push: false, batteryDrain: false, batteryCharge: false, toggleHeadlights: false, turnLeft: false, turnRight: false, hazard: false, doors: false };
        acc -= PHYSICS_DT;
        steps++;
      }
      if (steps === 24) acc = 0;
      diag.mark('physique');
      const alpha = acc / PHYSICS_DT;
      pos.lerpVectors(prevP, curP, alpha);
      quat.slerpQuaternions(prevQ, curQ, alpha);
      faults.run('visite du garage', () => visit.update(dt));
      if (close && !visit.busy && (close.t -= dt) < 0) {
        // la pièce a été vue : retour à la vue de l'onglet
        close = null;
        const wide = visit.inside ? framing(shown) : null;
        if (wide) rig.technical(wide);
      }
      const hall = visit.inside;
      pip.visible = PLAY.lab && !light && settings.engineWindow && tech === null && rig.mode === 0 && !hud.debugOn && !menu.open && !visit.active;
      view.night = gs.night;
      view.live = pip.visible;
      lighten();
      view.cockpit.preview = visit.active && (shown === 'interieur' || shown === 'options');
      city.ahead = rig.mode === 1 ? 2 : light ? 1 : 0;
      // travaux qui ne sont pas refaits à chaque image : à chacun son tour, pour que toutes les images soient aussi longues les unes que les autres
      const mirror = rig.mode === 1 && !tech && view.mirrors.enabled;
      // marche arrière : la caméra filme si quelqu'un peut voir l'écran de la voiture
      const rear = reversing() && (rig.mode === 1 || screen.open);
      if (!rear) lens.rest();
      const street = !hall && !tech && surround.wants(pos);
      turns.next(
        dt,
        {
          ...(mirror ? { retros: (view.mirrors.every / 60) * (rear ? 2 : 1) } : {}),
          ...(rear ? { recul: PLAY.touch ? 1 / 9 : 1 / 16 } : {}),
          ...(street ? { rue: surround.every / 60 } : {}),
          ecrans: rig.mode === 1 ? 1 / 30 : 1 / 12,
          affichage: thrift(settings)?.panels ?? (light ? 0.045 : settings.details < 2 ? 0.033 : 1 / 60),
        },
        city.shadow.busy,
      );
      view.cockpit.turn = turns.has('ecrans');
      view.setDetail(gs.camera.position.distanceTo(pos), rig.mode === 1);
      packs.watch(dt);
      faults.run('voiture', () => view.update(pos, quat, simDt, rate, PHYSICS_DT - acc));
      diag.mark('voiture');
      if (hall) {
        // l'essai des pièces avance un peu à chaque image, sans la retarder
        if (!visit.busy) faults.run('essai des pièces', () => extras.update(small ? 4 : 7));
        room.update(dt);
        skies.lampLevel(room.level);
        surround.fix(room.env, room.level * 0.95);
      } else {
        city.life.rear = rig.mode === 1 && view.mirrors.enabled;
        faults.run('ville', () => city.update(simDt, vehicle, pos, gs.camera));
        site.update(simDt, pos, city.uniforms.uDim.value);
        const charge = vehicle.power?.battery.soc ?? 0;
        if (simDt > 0) stations.update(simDt, vehicle, pos, gs.camera.position, drive.throttle, !visit.active, city.uniforms.uDim.value, gs.night);
        fitting.charged(charge);
      }
      diag.mark('ville');
      gs.street.intensity = gs.night && !tech && !hall ? 46 : 0;
      if (gs.night) city.life.nearestLamp(pos.x, pos.z, gs.street.position);
      // sol sous la voiture : relevé aux pneus, sinon sous la caisse
      let low = Infinity;
      for (const c of vehicle.corners) if (c.inContact) low = Math.min(low, c.contact.y);
      const floor = hall ? ROOM.y : low < Infinity ? low : Math.max(city.floor(pos.x, pos.z), pos.y - 6);
      fx.ground = shards.ground = floor;
      contact.update(vehicle, pos, quat, floor);
      faults.run('autres joueurs', () => meet(dt, floor));
      view.cockpit.screenRate = screen.open ? 14 : rig.mode === 1 ? 10 : light ? 0.5 : 3;
      view.glow.update(dt, vehicle, gs.night || hall, pos, quat, floor);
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
      if (!hall) driveFx.traffic(simDt, city.life.traffic.cars, physics.wet, gs.camera.position);
      driveFx.update(simDt, vehicle, gs.camera, bangs);
      skids.update(simDt, vehicle);
      shards.update(simDt, vehicle);
      gs.updateBeams(vehicle);
      // compteur, boutons et mini-carte : au-delà de vingt à trente fois par seconde, l'œil n'y gagne rien et le processeur y perd
      idle += dt;
      const fresh = turns.has('affichage') || maps.open;
      const since = idle;
      if (fresh) idle = 0;
      if (fresh) bar.update(since);
      remember(dt);
      if (!paused) help(dt);
      if (fresh) fillCard.update(stations.now, tech === null && !visit.active && !menu.open && !maps.open);
      sound.pump(paused || hall || !stations.now ? 0 : stations.now.rate > 0 && stations.now.phase === 'plein' ? 1 : 0, stations.now?.kind === 'charge');
      if (fresh) maps.update(since, vehicle, settings.minimap && tech === null && rig.mode !== 1 && !hud.debugOn && !visit.active);
      const seat = rig.mode === 1 && !tech && !visit.active;
      if (seat !== seated) document.body.classList.toggle('cabine', (seated = seat));
      rig.shake = settings.shake ? fx.shake : 0;
      rig.shift = visit.active ? (ui.open ? ui.shift : 0) : PLAY.lab && window.innerWidth > 900 ? 172 / window.innerWidth : 0; // recentre la voiture à côté des panneaux
      faults.run('caméra', () => {
        rig.update(dt, pos, quat, vehicle.ch.vel, eye);
        visit.camera(gs.camera);
      });
      dolly.asleep = visit.active && visit.phase !== 'dedans';
      dolly.floor = hall ? ROOM.y : worldGround(gs.camera.position.x, gs.camera.position.z);
      dolly.update(dt, gs.camera, pos, quat);
      hud.quiet = stations.hold;
      if (fresh) hud.update(since, vehicle, rig.name, bodyMode);
      equipment.update(dt, tech === null && !visit.active && !menu.open && !maps.open && !screen.open && !stations.hold, fresh);
      headUp.update(dt, seat && has('tete-haute'), vehicle, equipment.held);
      tintGlass(dt);
      const sun = view.gen?.sun;
      if (sun) {
        // un toit oublié ouvert sous la pluie se ferme de lui-même
        if (sun.target > 0 && !hall && skies.weather.now.rain * roof > 0.05) {
          sun.target = 0;
          hud.notify('Il pleut : le toit ouvrant se ferme.', 2600);
          view.cockpit.refreshDeck();
        }
        sun.update(hall ? dt : simDt);
      }
      seeBar.update(view.see.value);
      play?.update(dt, simDt, vehicle, tech === null && !visit.active);
      fit.sync();
      touch?.update(dt, tech === null && !visit.active && !menu.open && !maps.open && !screen.open, !vehicle.assisted && vehicle.gearbox.gearCount > 1);
      if (!wheelPage.open) force.update(dt, controls.wheelNow && !paused && !visit.active ? feel() : null);
      wheelNote?.update(dt, visit.active || menu.open || maps.open || wheelPage.open);
      audit.update();
      gs.followLamp(pos);
      ear.inside = rig.mode === 1;
      ear.distance = gs.camera.position.distanceTo(pos);
      ear.behind = ear.distance > 0.1 ? 0.5 - 0.5 * clamp(gs.camera.position.clone().sub(pos).normalize().dot(vehicle.ch.fwd), -1, 1) : 0.5;
      const volumes = heard();
      sound.update(dt, rate, vehicle, ear, bangs, volumes, paused);
      if (party?.active || voices.size) faults.run('son des autres joueurs', () => hearThem(dt, volumes));
      if (sound.city) {
        cityEar.pos.copy(gs.camera.position);
        cityEar.right.set(1, 0, 0).applyQuaternion(gs.camera.quaternion);
        cityEar.inside = ear.inside;
        const m = city.mood(cityEar.pos.x, cityEar.pos.z);
        const street = hall ? 0 : volumes.citySound;
        sound.city.update(city.life.traffic.cars, cityEar, pos, m.town, m.shore, street, rate);
        const w = skies.weather;
        const wash = vehicle.corners.reduce((a, c, i) => a + (c.inContact ? vehicle.tires[i].film : 0), 0) / 4;
        sound.city.weather(paused || hall ? 0 : w.now.rain, w.now.wind, roof, paused || hall ? 0 : wash * Math.min(1, Math.abs(vehicle.speed) / 26) ** 1.3, Math.abs(vehicle.speed), ear.inside, street);
        while (w.thunder.length && w.thunder[0].in <= 0) sound.city.thunder(w.thunder.shift()!.power, ear.inside, street);
      }
      diag.mark('ecran');
      gs.camera.updateMatrixWorld();
      if (party) tags?.update(party.mates, gs.camera, pos, !menu.open && !maps.open && !visit.active && !tech);
      if (settings.weather === 'variable' && !hall && (spell -= simDt) < 0) {
        // un temps en appelle un autre, sans sauter du grand soleil à l'orage
        const after: Record<WeatherName, WeatherName[]> = { clair: ['nuageux', 'nuageux', 'brume'], nuageux: ['clair', 'pluie', 'pluie'], brume: ['clair', 'nuageux'], pluie: ['orage', 'nuageux', 'brume'], orage: ['pluie', 'nuageux'] };
        const list = after[skies.weather.name];
        if (spell > -1e6) weather(settings, list[Math.floor(Math.random() * list.length)]);
        spell = 90 + Math.random() * 110;
      }
      skies.update(simDt, gs.camera);
      physics.wet = hall ? 0 : skies.weather.wet;
      const raining = hall ? 0 : skies.weather.now.rain;
      if ((roofAt -= dt) < 0) {
        roofAt = 0.3;
        roof = physics.clearance(eye.set(pos.x, pos.y + 1, pos.z), up, 30) > 29 ? 1 : 0;
      }
      gs.lightAir(skies.air.beams, skies.air.lamp.value);
      rain.update(simDt, gs.renderer, raining, physics.wet, skies.wind, gs.camera, pos, view.root);
      if ((tech && settings.studio) || hall) rain.group.visible = false; // en atelier, la pluie ne cache pas les pièces
      // capteur de pluie : petite ou grande vitesse d'essuyage
      const falling = raining * roof;
      vehicle.wipers = falling > 0.75 ? 2 : falling > 0.05 ? 1 : 0;
      windshield?.update(simDt, vehicle.harness, raining, roof, vehicle.speed, !tech && bodyMode === 0 && view.see.value < 0.02 && vehicle.windshieldOk, bodyMode === 0);
      // route détrempée : la scène s'y reflète, dans le plan des quatre roues
      const [fl, fr, rl, rr] = vehicle.corners;
      if (vehicle.corners.every((c) => c.inContact)) {
        side.copy(fr.contact).sub(rl.contact).cross(eye.copy(fl.contact).sub(rr.contact)).normalize();
        if (side.y < 0) side.negate();
        flat.n.lerp(side, 0.25).normalize();
        flat.p.copy(fl.contact).add(fr.contact).add(rl.contact).add(rr.contact).multiplyScalar(0.25);
      }
      if (!hall) sea.update(simDt, gs.camera, skies.weather.now.wind);
      diag.mark('ciel');
      // ce que les immeubles cachent, et ce qui est hors champ, n'est pas dessiné
      if (!hall) faults.run('ville cachée', () => city.hide(gs.camera));
      // tout est à sa place : les positions sont calculées une seule fois, et servent à toutes les vues de cette image
      gs.scene.updateMatrixWorld();
      // rétroviseurs, caméra de recul, rue reflétée dans la peinture : de petites images, qui se contentent de ce qui est proche
      const small = !hall && ((mirror && turns.has('retros')) || (rear && turns.has('recul')) || (street && turns.has('rue')));
      if (small) city.around(pos);
      const aside = (draw: () => void): void => (small ? city.crowd.during(draw, true) : draw());
      aside(() => view.mirrors.render(pipe, gs.renderer, gs.scene, rig.mode === 1 && !tech, turns.has('retros')));
      if (rear && turns.has('recul')) faults.run('caméra de recul', () => aside(() => lens.render(pipe, gs.renderer, gs.scene, view.root, vehicle)));
      aside(() => surround.update(dt, gs.scene, pos, !tech && skies.weather.now.mist < 0.004, gs.scene.environmentIntensity, turns.has('rue')));
      if (hall) {
        if (floorOn && rig.mode !== 1) planar.render(gs.renderer, gs.scene, gs.camera, room.floor, up, view.see.value < 0.02 ? [view.mechGroup] : []);
        else planar.off();
      } else if (gs.camera.position.x < -470 && !tech && planarOn) planar.render(gs.renderer, gs.scene, gs.camera, shore, up, []);
      else if (skies.weather.wet > 0.12 && !tech && planarOn) planar.render(gs.renderer, gs.scene, gs.camera, flat.p, flat.n, bodyMode === 0 && view.see.value < 0.02 ? [view.mechGroup] : []);
      else planar.off();
      diag.mark('reflets');
      pipe.toWorld.value.copy(gs.camera.matrixWorld);
      if (hall) pipe.render(gs.scene, gs.camera);
      else city.crowd.during(() => pipe.render(gs.scene, gs.camera));
      diag.mark('dessin');
      // vue de cette image, pour que les particules sachent à la suivante ce qu'elles touchent
      LAST.uV.value.copy(gs.camera.matrixWorldInverse);
      LAST.uInvV.value.copy(gs.camera.matrixWorld);
      LAST.uVP.value.multiplyMatrices(gs.camera.projectionMatrix, gs.camera.matrixWorldInverse);
      faults.run('panneau du garage', () => ui.update(vehicle.rpm));
      faults.run('étiquettes de la vue mécanique', () => ui3d.update(dt, vehicle, gs.camera, view.root));
      faults.run('moteur en direct', () => pip.render(ui3d.pip));
      dolly.restore(gs.camera);
      diag.mark('ecran');
      diag.end();
    };
    /** Calcule une image. Une panne n'arrête plus le jeu : elle est notée, et la scène est dessinée quand même. */
    const image = (now: number): void => {
      const t0 = performance.now();
      pipe.hold = pace.held && !pip.visible;
      clock.paused = diag.busy;
      clock.begin();
      try {
        step(now);
      } catch (err) {
        faults.note('une image du jeu', err);
        last = now;
        faults.run('dessin de secours', () => {
          gs.camera.updateMatrixWorld();
          gs.scene.updateMatrixWorld();
          pipe.toWorld.value.copy(gs.camera.matrixWorld);
          pipe.render(gs.scene, gs.camera);
        });
        dolly.restore(gs.camera);
      }
      clock.end();
      if (!pipe.hold) clock.mark();
      pace.worked(performance.now() - t0, clock.ms);
      faults.alive();
    };
    /** Heure de l'image à calculer dès que le navigateur aura affiché la précédente ; 0 : aucune. */
    let order = 0;
    const relay = new MessageChannel();
    relay.port1.onmessage = () => {
      const now = order;
      order = 0;
      if (now && !frozen) image(now);
    };
    /** À chaque rafraîchissement de l'écran : montrer ce qui est prêt, puis calculer la suite (voir `Pace`). */
    const beat = (now: number): void => {
      requestAnimationFrame(beat);
      if (frozen) {
        last = now;
        order = 0;
        return pace.idle(now);
      }
      if (order) {
        // le navigateur n'a pas laissé le temps de calculer entre deux rafraîchissements : c'est fait maintenant
        const late = order;
        order = 0;
        image(late);
      }
      const on = clock.done();
      if (on !== null) pace.finished(on);
      const show = pace.due(now);
      const go = pace.tick(now);
      if (pipe.held && (go || show)) {
        if (go && !pace.ahead) pace.slip();
        pipe.show();
      }
      if (!go) return;
      if (!pace.ahead) return image(now);
      order = now;
      relay.port2.postMessage(0);
    };
    /** Les matières de la vue mécanique (pièces estompées, carrosserie en transparence…) sont prêtes : isoler un système ne fait plus rien fabriquer. */
    const tinted = (): void => {
      const dummy = new THREE.Group();
      const g = new THREE.BoxGeometry(0.01, 0.01, 0.01);
      for (const m of Object.values(view.tech) as unknown[]) if (m instanceof THREE.Material) dummy.add(new THREE.Mesh(g, m));
      pipe.prepare(gs.scene, gs.camera, dummy);
      g.dispose();
    };
    /** Première ouverture de la vue mécanique dans une qualité qui ne l'a pas préparée : un court chargement, au lieu d'une image figée plusieurs secondes. */
    const openTech = async (): Promise<void> => {
      if (techReady || frozen || !running) return;
      techReady = frozen = true;
      try {
        await loading.open('Vue mécanique : préparation des pièces…', 4);
        faults.run('voiture', () => view.update(pos, quat, 0.001, 1, 0));
        gs.scene.updateMatrixWorld();
        tinted();
        await pipe.warm(gs.scene, gs.camera, (n, of) => loading.set(null, 0.05 + (0.5 * n) / Math.max(of, 1)));
        await rehearse(gs.renderer, pipe, gs.scene, gs.camera, { root: view.root, most: 6 }, (k) => loading.set(null, 0.55 + 0.45 * k));
      } catch (err) {
        faults.note('préparation de la vue mécanique', err);
      }
      last = performance.now();
      pace.rest(2000);
      frozen = false;
      await nextFrame();
      await nextFrame();
      loading.close();
      if (missed) {
        missed = false;
        applySettings(settings);
      }
    };
    /** Rien de ce que l'on voit n'est-il tenu pour caché ? Vérifié une fois, au premier chargement, sans figer la page. */
    let proved = false;
    const proof = async (tell: (k: number) => void): Promise<void> => {
      if (proved) return;
      proved = true;
      try {
        let t0 = performance.now();
        for (const k of city.check(gs.renderer)) {
          if (performance.now() - t0 < 30) continue;
          tell(k);
          await nextFrame();
          t0 = performance.now();
        }
      } catch (err) {
        // au moindre doute, toute la ville est dessinée, comme avant
        city.skyline.enabled = false;
        faults.note('vérification de la ville cachée', err);
      }
    };
    /** Confie toutes les matières à la carte graphique. Sur la route, l'autre point de vue (mécanique ou conduite) et les rétroviseurs aussi : y passer ne fige pas l'image. */
    const prime = async (tell: (k: number) => void): Promise<void> => {
      const part = (from: number, to: number) => (n: number, of: number): void => tell(from + ((to - from) * n) / Math.max(of, 1));
      techReady = false;
      faults.run('matières de la vue mécanique', tinted);
      await pipe.warm(gs.scene, gs.camera, part(0, 0.45));
      // tout ce que la ville peut montrer est dessiné une fois : plus rien à envoyer à la carte graphique en pleine course. Un téléphone n'a pas la place
      if (!PLAY.touch) {
        faults.run('pneus sculptés', () => view.ready());
        await rehearse(gs.renderer, pipe, gs.scene, gs.camera, { skip: visit.inside ? [city.group, sea.mesh, sea.plain] : [room.group], ...(LEAN.on ? { most: 6 } : {}) }, (k) => tell(0.45 + 0.31 * k)).catch((err: unknown) => void faults.note('répétition générale', err));
      }
      await proof((k) => tell(0.76 + 0.04 * k));
      // relever les rues prend près d'une seconde : fait pendant le chargement, le pilote ne fige plus le jeu la première fois qu'on lui montre la carte
      if (gear.has('pilote') && !pilot.net) {
        await nextFrame();
        faults.run('pilote automatique', () => void pilot.ready());
      }
      if (light || visit.active) return tell(1);
      const ready = async (on: boolean, see: number): Promise<void> => {
        view.see.value = see;
        view.setTechnical(on, see);
        view.setFocus(on ? (tech ?? 'ensemble') : null);
        view.update(pos.copy(curP), quat.copy(curQ), 0.001, 1, 0);
        gs.scene.updateMatrixWorld();
        await pipe.warm(gs.scene, gs.camera, part(0.8, 0.95));
        if (on) techReady = true;
        if (on || !settings.mirrors) return;
        view.mirrors.render(pipe, gs.renderer, gs.scene, true);
        await pipe.warm(gs.scene, gs.camera, part(0.95, 1));
        view.mirrors.render(pipe, gs.renderer, gs.scene, false);
      };
      const inTech = tech !== null;
      await ready(!inTech, inTech ? 0 : 1);
      await ready(inTech, inTech ? 1 : seeDrive);
    };
    gs.scene.onBeforeRender = (_r, _s, camera) => city.shadow.bind(camera);
    gs.scene.updateMatrixWorld();
    gs.scene.matrixWorldAutoUpdate = false;
    // fenêtre agrandie ou réduite : le nombre de pixels calculés est revu
    let resized = 0;
    window.addEventListener('resize', () => {
      window.clearTimeout(resized);
      resized = window.setTimeout(() => applySettings(settings), 200);
    });
    (window as unknown as Record<string, unknown>).driftlab = {
      THREE,
      get vehicle() {
        return vehicle;
      },
      physics,
      get view() {
        return view;
      },
      swap,
      shop,
      visit,
      room,
      site,
      stations,
      store,
      cloud,
      garage: ui,
      rig,
      setTech,
      skids,
      gs,
      skies,
      sea,
      surround,
      planar,
      pipe,
      pace,
      turns,
      dolly,
      faults,
      city,
      crash,
      setRate: (i: number) => (rateIdx = i),
      travel,
      pilot,
      party,
      maps,
      driveFx,
      fx,
      settings,
      menu,
      audit,
      sound,
      controls,
      force,
      wheelPage,
      touch,
      play,
      screen,
      setDrive: (m: DriveMode) => ((driveMode = m), setModes()),
      setHybrid: (m: HybridMode) => ((energyMode = m), setModes()),
      get model() {
        return ride.model;
      },
      /** Après avoir déplacé model.pivot à la main (ex. driftlab.model.pivot.position.x += 0.02), affiche les valeurs à reporter dans manifest.json. */
      adjustments: () => (ride.model ? exportAdjustments(ride.model) : null),
    };
    await load('Préparation des matières et des lumières…', 0.7);
    await prime((k) => loading.set(null, 0.7 + 0.29 * k));
    controls.flush();
    last = performance.now();
    requestAnimationFrame((now) => {
      pace.idle(now - 16);
      image(now);
      pipe.show();
      running = true;
      loading.close();
      pace.rest(2500);
      requestAnimationFrame(beat);
    });
  } catch (err) {
    console.error(err);
    loading.fail(`Erreur au démarrage : ${err instanceof Error ? err.message : String(err)}`);
  }
}

void boot();
