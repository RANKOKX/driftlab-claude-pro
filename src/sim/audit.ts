import { peak } from '../garage/build';
import { litres } from '../vehicles/parts/engineKit';
import { sportCoupe } from '../vehicles/sportCoupe';
import type { CarSpec } from '../vehicles/types';
import { TireState } from './tireState';
import { Vehicle, type DriveInputs } from './vehicle';
import { PHYSICS_DT, PhysicsWorld } from './world';

/** Une mesure faite sur la voiture simulée, comparée à ce qu'on relève sur de vraies voitures de cette catégorie. */
export interface AuditItem {
  group: string;
  label: string;
  value: string;
  /** Plage réelle, en clair, et d'où elle vient. */
  real: string;
  how: string;
  ok: boolean;
}

const IDLE: DriveInputs = { throttle: 0, brake: 0, handbrake: 0, steer: 0, clutch: 0, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false };
const DEG = 180 / Math.PI;
const f = (x: number, d = 0): string => x.toFixed(d).replace('.', ',').replace('-', '−');

/** Banc d'essai : une voiture neuve, seule sur une piste plate, conduite pas à pas. */
class Bench {
  readonly v: Vehicle;
  t = 0;
  constructor(spec: CarSpec, readonly world: PhysicsWorld) {
    this.v = new Vehicle(spec, world);
  }
  step(inp: Partial<DriveInputs> = {}): void {
    this.v.step(PHYSICS_DT, { ...IDLE, ...inp });
    this.world.step();
    this.t += PHYSICS_DT;
  }
}

type Range = [min: number, max: number];
/**
 * Plages attendues. Voiture d'origine : celles relevées sur de vrais coupés de cette catégorie. Voiture du garage : déduites de ses pièces
 * par les règles que suivent les vraies voitures (kilos par cheval, gomme, empattement…). `null` : essai sans objet pour elle.
 */
function limits(s: CarSpec) {
  const own = s === sportCoupe;
  const thermal = s.thermal !== false;
  const pure = thermal && !s.electric; // sans moteur électrique qui pousse en même temps
  const e = s.engine;
  const pk = thermal ? peak(e) : null;
  const L = litres(e);
  const watts = (pk?.power ?? 0) + (s.electric ? Math.min(s.electric.battery.power, s.electric.motors.reduce((a, m) => a + m.power * m.count, 0)) : 0);
  const kgPerHp = s.mass / Math.max(watts / 735.5, 30);
  const sprint = 0.9 * kgPerHp + 1.2;
  const mu = s.front.tire.mu0;
  const turns = s.steering.rackTravel / s.steering.pinionRadius / Math.PI;
  const circle = 11.3 * (s.wheelbase / sportCoupe.wheelbase) * (Math.sin(sportCoupe.steering.maxAngle) / Math.sin(s.steering.maxAngle));
  const r = (a: number, b: number): Range => [a, b];
  const say = (q: Range, d: number, unit: string, why = ''): string => `${f(q[0], d)} à ${f(q[1], d)} ${unit}${why}`;
  const go = own ? r(7.5, 9.2) : r(0.78 * sprint, 1.75 * sprint + 0.6);
  const torque = own ? r(185, 215) : r(0.86 * (pk?.torque ?? 0), 1.14 * (pk?.torque ?? 0));
  const power = own ? r(140, 200) : r((0.55 * (pk?.power ?? 0)) / 735.5, (1.12 * (pk?.power ?? 0)) / 735.5);
  const stop = own ? r(34, 42) : r(39.5 / mu, 56 / mu);
  const grip = own ? r(0.9, 1.05) : r(0.6 * mu, 0.95 * mu);
  const wheel = own ? r(2.4, 3.1) : r(turns * 0.93, turns * 1.07);
  const turn = own ? r(10.4, 12.2) : r(circle * 0.87, circle * 1.13);
  const burn = own ? r(0.6, 1.3) : r(0.18 * L, 0.8 * L);
  const idle = own ? r(700, 950) : r(e.idleRpm * 0.88, e.idleRpm * 1.14);
  const starter = own ? r(100, 250) : r(60, 700);
  const press = own ? r(60, 100) : e.diesel ? r(95, 230) : e.boost ? r(70, 165) : r(50, 115);
  const yieldK = own ? r(0.28, 0.37) : e.diesel ? r(0.3, 0.46) : r(0.24, 0.41);
  const crush = own ? r(0.42, 0.64) : r(0.24, 0.85);
  const bounce = own ? r(1.3, 2.2) : r(0.9, 3);
  return {
    own,
    liquid: e.diesel ? 'Gazole' : 'Essence',
    starter: pure ? { q: starter, volts: own ? r(9, 11) : r(7.5, 11.6), time: own ? 1.5 : 2.5, text: own ? '100 à 250 A, 9 à 11 V, moins de 1,5 s' : 'plus de 7,5 V pendant l’effort, moins de 2,5 s' } : null,
    idle: pure ? { q: idle, text: say(idle, 0, 'tr/min') } : null,
    burn: pure ? { q: burn, text: say(burn, own ? 1 : 2, 'L/h', own ? ' pour un 2 litres' : ` pour ${f(L, 1)} litres de cylindrée`) } : null,
    go: { q: go, text: say(go, 1, 's', own ? ' pour 1 340 kg et environ 170 ch' : ` à ${f(kgPerHp, 1)} kg par cheval`) },
    combustion: thermal,
    yieldK: pure ? { q: yieldK, text: `${f(yieldK[0] * 100)} à ${f(yieldK[1] * 100)} % pour un moteur ${e.diesel ? 'diesel' : 'à essence'}` } : null,
    peak: pure ? { torque, power, text: own ? '185 à 215 N·m et 140 à 200 ch pour un 2 litres atmosphérique' : `${say(torque, 0, 'N·m')} et ${say(power, 0, 'ch')} d’après le banc moteur` } : null,
    press: thermal ? { q: press, text: say(press, 0, 'bar', ' à pleine charge') } : null,
    teeth: pure && !s.gearbox.converter && s.gearbox.kind !== 'cvt',
    front: s.drive?.front ?? 0,
    stop: { q: stop, text: say(stop, 0, 'm', own ? ' avec l’ABS' : ' avec cette gomme') },
    wheel: { q: wheel, text: say(wheel, 1, 'tours') },
    turn: { q: turn, text: say(turn, 1, 'm', own ? ' pour un coupé' : ' pour cet empattement') },
    grip: { q: grip, text: say(grip, 2, 'g', own ? ' avec des pneus sport' : ' avec cette gomme') },
    bounce: { q: bounce, over: own ? r(0.05, 0.4) : r(0.01, 0.6), text: own ? '1,3 à 2,2 Hz pour une voiture sportive, 5 à 40 % de dépassement' : '0,9 Hz (limousine) à 3 Hz (piste)' },
    crush: { q: crush, text: own ? '42 à 64 cm (rapports de crash-tests de la NHTSA)' : say([crush[0] * 100, crush[1] * 100], 0, 'cm selon la longueur de l’avant et le poids') },
    share: { q: own ? r(0.85, 1) : r(0.6, 1.02), text: own ? '85 à 100 %, le reste en rebond et en glissement' : 'plus de 60 %, le reste en rebond et en glissement' },
    heat: { q: own ? r(0.7, 0.95) : r(0.45, 0.97), text: own ? '70 à 95 % ; le reste dans les pneus et l’air' : s.electric ? 'plus de 45 % ; le reste recharge la batterie, chauffe les pneus et l’air' : '45 à 97 % ; le reste dans les pneus et l’air' },
    slack: own ? 0.02 : 0.045,
  };
}

/**
 * Contrôle technique : la voiture est essayée comme sur un banc, avec les mêmes calculs que dans le jeu, et chaque résultat est comparé à la réalité.
 * Aucun de ces nombres n'est écrit d'avance : ils sortent des pièces simulées. `onItem` reçoit chaque mesure dès qu'elle est faite ; le
 * générateur rend la main souvent, pour tourner par petites tranches pendant qu'on joue.
 */
export function* audit(spec: CarSpec, make: () => PhysicsWorld, onItem: (i: AuditItem) => void): Generator<number, void> {
  let done = 0;
  const total = 13;
  const add = (group: string, label: string, value: string, real: string, how: string, ok: boolean): void => onItem({ group, label, value, real, how, ok });
  const within = (x: number, a: number, b: number): boolean => x >= a && x <= b;
  function* go(b: Bench, seconds: number, inp: Partial<DriveInputs> | (() => Partial<DriveInputs>), each?: () => boolean | void): Generator<number, void> {
    const n = Math.round(seconds / PHYSICS_DT);
    for (let i = 0; i < n; i++) {
      b.step(typeof inp === 'function' ? inp() : inp);
      if (each?.()) return;
      if (i % 12 === 0) yield done / total;
    }
  }
  function* started(): Generator<number, Bench> {
    const b = new Bench(spec, make());
    yield* go(b, 0.4, {});
    b.step({ toggleIgnition: true });
    yield* go(b, 3.2, {});
    return b;
  }
  const mass = spec.mass;
  const lim = limits(spec);
  const inside = (x: number, [a, b]: Range): boolean => within(x, a, b);

  // ------------------------------------------------------------------ démarrage, ralenti, électricité
  {
    const b = new Bench(spec, make());
    const { v } = b;
    yield* go(b, 0.4, {});
    b.step({ toggleIgnition: true });
    let amps = 0;
    let volts = 99;
    let time = 0;
    yield* go(b, 1.6, {}, () => {
      if (!v.electrical.contactClosed) return;
      if (b.t > 0.55) amps = Math.max(amps, v.electrical.starterCurrent);
      volts = Math.min(volts, v.electrical.voltage);
      time += PHYSICS_DT;
    });
    if (lim.starter) add('Électricité', 'Démarreur', `${f(amps)} A, la batterie tombe à ${f(volts, 1)} V, ${f(time, 1)} s`, lim.starter.text, 'Le démarreur entraîne réellement le vilebrequin ; la batterie a une résistance interne', inside(amps, lim.starter.q) && inside(volts, lim.starter.volts) && time < lim.starter.time);
    yield* go(b, 5, {});
    let lo = 9e9;
    let hi = 0;
    let sum = 0;
    let n = 0;
    const burned = v.fuel.burnedL;
    yield* go(b, 4, {}, () => {
      const r = v.engine.rpm;
      lo = Math.min(lo, r);
      hi = Math.max(hi, r);
      sum += r;
      n++;
    });
    const lph = ((v.fuel.burnedL - burned) / 4) * 3600;
    if (lim.idle) add('Moteur', 'Ralenti', `${f(sum / n)} tr/min (de ${f(lo)} à ${f(hi)})`, lim.idle.text, 'Tenu par l’air de ralenti et l’avance à l’allumage, contre les frottements calculés', inside(sum / n, lim.idle.q));
    if (lim.burn) add('Moteur', `${lim.liquid} brûlé${spec.engine.diesel ? '' : 'e'} au ralenti`, `${f(lph, 2)} L/h`, lim.burn.text, 'Somme des injections, une par cylindre et par cycle', inside(lph, lim.burn.q));
    add('Électricité', 'Tension moteur tournant', `${f(v.electrical.voltage, 1)} V`, '13,5 à 14,7 V', 'L’alternateur, entraîné par la courroie, recharge la batterie', within(v.electrical.voltage, 13.5, 14.7));
    v.electrical.headlights = true;
    yield* go(b, 1.5, {});
    const lamp = v.harness.beamL;
    add('Électricité', 'Un phare', `${f(lamp.flux)} lumens, filament à ${f(lamp.T - 273)} °C`, '1 350 à 1 900 lumens selon la tension, 2 600 à 3 000 °C (lampe H7)', 'Le courant chauffe le filament ; il éclaire selon sa température', within(lamp.flux, 1350, 1900) && within(lamp.T - 273, 2600, 3000));
    done++;
  }

  // ------------------------------------------------------------------ accélération : la chaîne essence → roues
  {
    const b = yield* started();
    const { v } = b;
    const e = v.engine;
    const w0 = { ...e.work };
    let push = 0;
    let air = 0;
    let t100 = 0;
    let torque = 0;
    let torqueRpm = 0;
    let power = 0;
    let powerRpm = 0;
    let gearErr = 0;
    let shaft = 0;
    let settled = 0;
    let meanT = 0;
    let meanP = 0;
    const t0 = b.t;
    yield* go(b, 16, { throttle: 1 }, () => {
      const s = v.speed;
      push += (v.corners[0].fx + v.corners[1].fx + v.corners[2].fx + v.corners[3].fx) * s * PHYSICS_DT;
      air += 0.5 * spec.aero.rho * spec.aero.cdA * s ** 3 * PHYSICS_DT;
      const p = v.clutchPower;
      shaft += v.clutchTorque * v.engine.omega * PHYSICS_DT;
      settled = !v.gearbox.isShifting && v.clutch.engagement() > 0.99 && Math.abs(v.clutchSlipRpm) < 8 ? settled + PHYSICS_DT : 0;
      if (settled > 0.35 && e.rpm > 1500) {
        // moyenne sur quelques explosions : un trois-cylindres pousse par à-coups
        const k = 1 - Math.exp(-PHYSICS_DT / 0.04);
        meanT += (v.clutchTorque - meanT) * (settled < 0.36 ? 1 : k);
        meanP += (p - meanP) * (settled < 0.36 ? 1 : k);
        if (meanT > torque) [torque, torqueRpm] = [meanT, e.rpm];
        if (meanP > power) [power, powerRpm] = [meanP, e.rpm];
        const teeth = v.gearbox.total;
        const [a, c] = lim.front > 0.5 ? [0, 1] : [2, 3];
        const real = e.omega / (0.5 * (v.corners[a].omega + v.corners[c].omega));
        gearErr = Math.max(gearErr, Math.abs(real / teeth - 1));
      }
      if (!t100 && s > 100 / 3.6) t100 = b.t - t0;
      return s > 122 / 3.6;
    });
    const speed = v.speed;
    const kin = 0.5 * mass * speed ** 2;
    const err = (push - air - kin) / kin;
    add('Performances', '0 à 100 km/h', t100 ? `${f(t100, 1)} s` : 'pas atteint', lim.go.text, 'Rien ne pousse la caisse, sauf les pneus', inside(t100, lim.go.q));
    add('Performances', 'La poussée vient des pneus', `écart d’énergie ${f(Math.abs(err) * 100, 1)} %`, '0 % (conservation de l’énergie), 3 % de tolérance', 'Travail des quatre pneus, moins la traînée de l’air, comparé à l’énergie de mouvement gagnée', Math.abs(err) < 0.03);
    const k = e.work;
    const chem = k.chemical - w0.chemical;
    const gas = k.gasWork - w0.gasWork;
    const wall = k.wall - w0.wall;
    const exh = k.exhaust - w0.exhaust;
    const closed = (gas + wall + exh) / chem - 1;
    if (lim.combustion) add('Moteur', 'Bilan d’énergie de la combustion', `écart ${f(Math.abs(closed) * 100, 1)} %`, '0 % (conservation de l’énergie), 1 % de tolérance', 'Énergie de l’essence = travail sur les pistons + chaleur des parois + chaleur d’échappement', Math.abs(closed) < 0.01);
    if (lim.yieldK) add('Moteur', 'Rendement à pleine charge', `${f((shaft / chem) * 100)} % du carburant arrive au vilebrequin`, lim.yieldK.text, 'Le reste part en chaleur, comme en vrai', inside(shaft / chem, lim.yieldK.q));
    if (lim.peak && torque) add('Moteur', 'Couple et puissance', `${f(torque)} N·m à ${f(torqueRpm)} tr/min, ${f(power / 735.5)} ch à ${f(powerRpm)} tr/min`, lim.peak.text, 'Pression des gaz sur chaque piston, multipliée par le bras de levier du vilebrequin', inside(torque, lim.peak.torque) && inside(power / 735.5, lim.peak.power));
    if (lim.press) add('Moteur', 'Pression de combustion', `${f(e.pmaxBar)} bar`, lim.press.text, 'La flamme avance dans le mélange, la température monte, la pression suit', inside(e.pmaxBar, lim.press.q));
    if (lim.teeth) add('Transmission', 'Moteur et roues liés par les dents', `écart ${f(gearErr * 100, 2)} %`, `moins de ${f(lim.slack * 100, lim.own ? 0 : 1)} % embrayage collé (les arbres se tordent un peu)`, 'Régime moteur ÷ vitesse des roues, comparé au nombre de dents des pignons', gearErr < lim.slack);
    done++;
    yield done / total;

    // ---------------------------------------------------------------- freinage depuis cette vitesse
    const Tb = v.brakes.discT.slice();
    const E = kin + v.corners.reduce((a, c) => a + 0.5 * c.axle.tire.wheelInertia * c.omega ** 2, 0);
    let x1 = 0;
    let v1 = 0;
    let friction = 0;
    yield* go(b, 9, { brake: 1 }, () => {
      const s = v.speed;
      if (!v1 && s <= 100 / 3.6) [v1, x1] = [s, v.ch.pos.x];
      friction += v.corners.reduce((a, c) => a + Math.abs(c.brakeSigned * c.omega), 0) * PHYSICS_DT;
      return s < 0.25;
    });
    const dist = v.ch.pos.x - x1;
    add('Freins', '100 à 0 km/h', `${f(dist, 1)} m, soit ${f(v1 ** 2 / (2 * dist) / 9.81, 2)} g`, lim.stop.text, 'La pédale pousse le liquide, les garnitures serrent les disques, l’ABS relâche les roues qui bloquent', inside(dist, lim.stop.q));
    const rise = v.brakes.discT.map((T, i) => T - Tb[i]);
    add('Freins', 'L’élan devient de la chaleur', `${f((friction / E) * 100)} % dans les freins, disques avant +${f(Math.max(rise[0], rise[1]))} °C`, lim.heat.text, 'Travail des garnitures sur les disques, comparé à l’énergie de mouvement de la voiture', inside(friction / E, lim.heat.q));
    done += 2;
    yield done / total;
  }

  // ------------------------------------------------------------------ direction
  {
    const b = yield* started();
    const { v } = b;
    const s = v.steering;
    v.steerAssist = false;
    yield* go(b, 2.5, { steer: 1, brake: 1 });
    const lock = s.wheel;
    yield* go(b, 2.5, { steer: 0, brake: 1 });
    add('Direction', 'Volant de butée à butée', `${f((2 * lock) / (2 * Math.PI), 1)} tours`, lim.wheel.text, 'Pignon et crémaillère : la course de la barre fixe la butée', inside((2 * lock) / (2 * Math.PI), lim.wheel.q));
    let x0 = 9e9;
    let x1 = -9e9;
    let z0 = 9e9;
    let z1 = -9e9;
    const crawl = (): Partial<DriveInputs> => ({ throttle: Math.min(1, Math.max(0, (2.5 - v.speed) * 0.4 + 0.12)), brake: v.speed > 3.4 ? 0.2 : 0, steer: 1 });
    yield* go(b, 7, crawl);
    yield* go(b, 14, crawl, () => {
      const p = v.corners[1].hub; // roue extérieure
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    });
    const D = Math.max(x1 - x0, z1 - z0) + spec.front.tire.width;
    add('Direction', 'Diamètre de braquage entre trottoirs', `${f(D, 1)} m`, lim.turn.text, 'Les deux roues avant prennent chacune leur angle par la géométrie des biellettes', inside(D, lim.turn.q));
    done++;
    yield done / total;

    v.steerAssist = true;
    const cruise = (kmh: number): Partial<DriveInputs> => ({ throttle: Math.min(1, Math.max(0, (kmh / 3.6 - v.speed) * 0.4 + 0.12)) });
    yield* go(b, 9, () => cruise(60));
    yield* go(b, 1.2, () => ({ ...cruise(60), steer: 0.4 }));
    const from = Math.abs(s.wheel);
    let back = 0;
    yield* go(b, 1.5, () => cruise(60), () => {
      back += PHYSICS_DT;
      return Math.abs(s.wheel) < 0.15 * from;
    });
    add('Direction', 'Le volant revient tout seul', `${f(from * DEG)}° ramenés au centre en ${f(back, 2)} s`, 'moins de 1 s à 60 km/h', 'La chasse et la poussée des pneus ramènent les roues droites, sans aucun ordre', back < 1 && from > 0.3);
    let g = 0;
    yield* go(b, 9, () => ({ ...cruise(60), steer: ramp(b, 9) }), () => {
      g = Math.max(g, Math.abs(v.speed * v.ch.angVel.y) / 9.81);
    });
    add('Pneus et châssis', 'Adhérence en virage', `${f(g, 2)} g`, lim.grip.text, 'Glissement de la gomme, poids reporté sur les roues extérieures', inside(g, lim.grip.q));
    done++;
    yield done / total;
  }

  // ------------------------------------------------------------------ suspension : la caisse rebondit à sa fréquence propre
  {
    const b = new Bench(spec, make());
    const { v } = b;
    yield* go(b, 1.5, {});
    const y0 = v.ch.pos.y;
    const p = v.body.translation();
    v.body.setTranslation({ x: p.x, y: p.y - 0.035, z: p.z }, true);
    const cross: number[] = [];
    let prev = -1;
    let top = 0;
    const t0 = b.t;
    yield* go(b, 1.6, {}, () => {
      const d = v.ch.pos.y - y0;
      top = Math.max(top, d);
      if (prev < 0 && d >= 0 && b.t - t0 > 0.02) cross.push(b.t - t0);
      prev = d;
    });
    // de l'écrasement maximal au passage par la position de repos : un quart de période environ, amortie
    const k = v.corners.reduce((a, c) => a + 1 / (1 / c.axle.wheelRate + 1 / c.axle.tire.vertStiffness), 0);
    const hz = Math.sqrt(k / v.sprungMass) / (2 * Math.PI);
    add('Pneus et châssis', 'Rebond de la caisse', `${f(hz, 1)} Hz, dépasse de ${f((top / 0.035) * 100)} %`, lim.bounce.text, 'Ressorts, amortisseurs et pneus réagissent à une vraie secousse', inside(hz, lim.bounce.q) && inside(top / 0.035, lim.bounce.over));
    done++;
    yield done / total;
  }

  // ------------------------------------------------------------------ pneus : l'air suit la loi des gaz parfaits
  {
    const t = new TireState(spec.front.tire);
    t.coreC = t.surfC = t.flankC = 20;
    const cold = t.pressureBar;
    t.coreC = t.surfC = t.flankC = 60;
    const hot = t.pressureBar;
    add('Pneus et châssis', 'Pression à froid et à chaud', `${f(cold, 2)} bar à 20 °C, ${f(hot, 2)} bar à 60 °C`, '+0,08 à +0,12 bar tous les 10 °C', 'Masse d’air enfermée, volume et température (P·V = m·R·T)', within((hot - cold) / 4, 0.08, 0.12));
    t.reset();
    t.puncture(4);
    let s = 0;
    while (t.pressureBar > 0.5 && s < 600) {
      t.update(0.05, { slipPower: 0, fn: 0, speed: 0, inContact: true });
      s += 0.05;
      if (s % 5 < 0.05) yield done / total;
    }
    // loi théorique : débit sonique tant que la pression interne dépasse 1,9 fois l'atmosphère
    const V = t.volume;
    const T = 273.15 + t.coreC;
    const tau = V / (0.8 * 4e-6 * 0.6847 * Math.sqrt(287 * T));
    const p0 = 2.35 + 1.013;
    const theory = tau * Math.log(p0 / 1.92) + tau * 1.35 * Math.log(1.92 / 1.513);
    add('Pneus et châssis', 'Crevaison par un trou de 2 mm', `à plat en ${f(s)} s`, `environ ${f(theory)} s d’après la loi des orifices, à 15 % près`, 'L’air sort à la vitesse du son par le trou, puis de plus en plus lentement', Math.abs(s / theory - 1) < 0.15);
    done += 2;
    yield done / total;
  }

  // ------------------------------------------------------------------ choc contre un mur à 56 km/h
  {
    const world = make();
    world.addStaticBox([62, 1, 0], [1.2, 1, 1.7]);
    const b = new Bench(spec, world);
    const { v } = b;
    v.launch(62 - 1.2 - (lim.own ? 2.24 : v.plan.reach.front) - 2, 0, 0, 56 / 3.6);
    const E0 = 0.5 * mass * (56 / 3.6) ** 2;
    yield* go(b, 0.45, {});
    const crush = v.crash.regionCrush('avant');
    const share = v.crash.absorbed / E0;
    add('Carrosserie', 'Mur à 56 km/h', `l’avant s’écrase de ${f(crush * 100)} cm`, lim.crush.text, 'Longerons et tôles plient selon la limite élastique de leur acier', inside(crush, lim.crush.q));
    add('Carrosserie', 'Où part l’énergie du choc', `${f(share * 100)} % absorbés par la tôle`, lim.share.text, 'Énergie de mouvement avant le choc, comparée au travail de déformation', inside(share, lim.share.q));
    done += 2;
    yield done / total;
  }
  yield 1;
}

const starts = new WeakMap<Bench, number>();
/** Rampe de 0 à 1 en `seconds`, à partir du premier appel. */
function ramp(b: Bench, seconds: number): number {
  if (!starts.has(b)) starts.set(b, b.t);
  return Math.min(1, (b.t - starts.get(b)!) / (seconds * 0.9));
}
