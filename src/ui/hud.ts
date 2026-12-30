import type { FuelEvent } from '../sim/fuel';
import { RAD_TO_RPM } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { AlertTracker, RULES, evaluate, trackedValues, type Level } from './alerts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const fr = (v: number, d = 1): string => v.toFixed(d).replace('.', ',');

/** Message du pneu le plus mal en point, s'il y en a un. */
function tyreMessage(v: Vehicle): string {
  const where = ['avant gauche', 'avant droit', 'arrière gauche', 'arrière droit'];
  const lost = v.corners.findIndex((c) => c.lost);
  if (lost >= 0) return `Roue ${where[lost].replace('droit', 'droite')} arrachée — R pour réparer`;
  let k = -1;
  let worst = 0;
  v.tires.forEach((t, i) => {
    const s = t.carcass <= 0 ? 5 : t.carcass < 0.5 ? 4 : t.flat ? 3 : t.hole > 0 && t.pressureBar < 2.2 ? 1 + (2.2 - t.pressureBar) / 3 : 0;
    if (s > worst) {
      worst = s;
      k = i;
    }
  });
  if (k < 0) return '';
  if (worst >= 5) return `Tu roules sur la jante ${where[k].replace('droit', 'droite')} — R pour réparer`;
  if (worst >= 4) return `Le pneu ${where[k]} part en lambeaux`;
  if (worst >= 3) return `Pneu ${where[k]} à plat : lève le pied, il va se déchirer`;
  return `Le pneu ${where[k]} perd de l’air : ${fr(v.tires[k].pressureBar)} bar`;
}

/** Affichage tête haute et panneau de télémétrie (valeurs lues directement dans l'état de la simulation, alertes en couleur). */
export class Hud {
  private readonly el = {
    spd: $('spd'),
    gear: $('gear'),
    rpmFill: $('rpmfill'),
    rpmText: $('rpmtext'),
    clutch: $('p-clutch'),
    brake: $('p-brake'),
    throttle: $('p-throttle'),
    status: $('status'),
    msg: $('msg'),
    debug: $('debug'),
    help: $('help'),
    cam: $('camname'),
    credit: $('credit'),
    fuel: $('fuel'),
    battery: $('battery'),
  };
  private notice = { text: '', until: 0 };
  private readonly tracker = new AlertTracker();
  private levels: Record<string, Level> = {};
  private acc = 0;
  private fps = 60;
  private lastClicks = 0;
  debugOn = false;

  /** Mention de crédit (licence CC BY) affichée en permanence. */
  setCredit(text: string): void {
    this.el.credit.textContent = text;
    this.el.credit.style.display = 'block';
  }

  /** Notification brève (4 s) sur un événement du carburant. */
  onFuelEvent(ev: FuelEvent): void {
    const text: Partial<Record<FuelEvent['type'], string>> = {
      puncture: 'Réservoir percé : l’essence fuit',
      ignition: 'L’essence s’enflamme !',
      rupture: 'Réservoir déchiré par le feu : fuite enflammée',
      explosion: 'EXPLOSION — R pour réinitialiser',
      empty: 'Panne sèche',
    };
    const t = text[ev.type];
    if (t) this.notice = { text: t, until: performance.now() + 4500 };
  }

  notify(text: string, ms = 3000): void {
    this.notice = { text, until: performance.now() + ms };
  }

  reset(): void {
    this.tracker.reset();
    this.notice.until = 0;
  }

  toggleDebug(): void {
    this.debugOn = !this.debugOn;
    this.el.debug.style.display = this.debugOn ? 'block' : 'none';
  }

  toggleHelp(): void {
    this.el.help.classList.toggle('hidden');
  }

  update(dt: number, v: Vehicle, cameraName: string, bodyMode: number): void {
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
    this.acc += dt;
    if (this.acc < 0.05) return;
    this.tracker.update(this.acc, trackedValues(v));
    this.acc = 0;
    this.levels = evaluate(v, this.tracker);

    const e = v.engine;
    const el = v.electrical;
    const rpm = e.omega * RAD_TO_RPM;
    this.el.spd.textContent = Math.round(Math.abs(v.speed) * 3.6).toString();
    const g = v.gearbox;
    this.el.gear.textContent = g.isShifting ? '·' : g.gear === 0 ? 'N' : g.gear === -1 ? 'R' : String(g.gear);
    this.el.gear.classList.toggle('grind', g.grindTimer > 0);
    this.el.rpmFill.style.width = `${Math.min(rpm / 8000, 1) * 100}%`;
    this.el.rpmFill.classList.toggle('red', rpm > 7000);
    this.el.rpmText.textContent = `${Math.round(rpm)} tr/min`;
    this.el.clutch.style.height = `${v.clutch.pedal * 100}%`;
    this.el.brake.style.height = `${v.brakeEff * 100}%`;
    this.el.throttle.style.height = `${v.throttleEff * 100}%`;
    const modes = ['carrosserie', 'sans carrosserie', 'mécanique'];
    const bk = v.brakes;
    const absNow = bk.absActive.some(Boolean);
    this.el.status.textContent = `${v.assisted ? 'AUTO' : 'MANUEL'} · direction ${v.steerAssist ? 'assistée' : 'brute'} · ABS ${bk.absEnabled ? (absNow ? 'ACTIF' : 'prêt') : 'coupé'} · freins ${(bk.biasFront * 100).toFixed(0)}/${(100 - bk.biasFront * 100).toFixed(0)} · vue ${modes[bodyMode]} · ${cameraName}`;

    const fu = v.fuel;
    this.el.fuel.textContent = `Essence ${fr(fu.volumeL)} L · ${fr(fu.flowLph)} L/h${fu.leakLps > 0.001 ? ' · FUITE' : ''}${fu.refueling ? ' · plein en cours' : ''}`;
    this.el.fuel.className = this.levels.fuel === 'ok' ? '' : this.levels.fuel;
    this.el.battery.textContent = `${el.chargeWarning ? '🔋⚠ ' : '🔋 '}${fr(el.voltage)} V · ${(el.soc * 100).toFixed(0)} %${el.headlights ? ' · phares' : ''}`;
    const vl = this.levels.volt === 'bad' || this.levels.soc === 'bad' ? 'bad' : el.chargeWarning || this.levels.soc === 'warn' || this.levels.volt === 'warn' ? 'warn' : '';
    this.el.battery.className = vl;

    const clicking = el.clicks > this.lastClicks || el.clickFlash > 0;
    this.lastClicks = el.clicks;
    const tyre = tyreMessage(v);
    let msg = '';
    if (fu.exploded) msg = 'Voiture détruite — R pour réinitialiser';
    else if (performance.now() < this.notice.until) msg = this.notice.text;
    else if (fu.carFire > 0.05) msg = 'INCENDIE ! Éloignez-vous ou R pour réinitialiser';
    else if (fu.leakLps > 0.001) msg = `Fuite d’essence : ${fr(fu.leakLps, 2)} L/s`;
    else if (e.dead) msg = 'Moteur détruit — R pour réinitialiser';
    else if (e.starter && clicking) msg = 'Clic-clic… batterie trop faible (Y : batterie neuve, ou démarrage à l’élan)';
    else if (!e.ecuPowered && e.ignition) msg = 'Calculateur sans tension : injection et allumage coupés';
    else if (!v.pumpPlugged) msg = `Pompe à essence débranchée : ${fr(e.rail.bar)} bar dans la rampe`;
    else if (e.plugs.some((p) => !p)) msg = `Bougie ${e.plugs.map((p, i) => (p ? '' : i + 1)).filter(Boolean).join(', ')} débranchée : le mélange ne brûle plus dans ce cylindre`;
    else if (fu.starved && fu.volumeL < 0.3) msg = 'Panne sèche — P pour faire le plein (à l’arrêt, moteur coupé)';
    else if (fu.starved) msg = 'Pompe à sec (carburant ballotté) : le moteur s’étouffe';
    else if (g.brokenTimer > 0) msg = 'Synchro détruit : ce rapport n’entre plus — R pour réparer';
    else if (g.forcedTimer > 0) msg = 'Rapport passé en force : synchro très abîmé';
    else if (g.grindTimer > 0) msg = 'Craquement ! Enfoncez l’embrayage (Maj) avant de changer de rapport';
    else if (tyre) msg = tyre;
    else if (v.rpm > 8300) msg = 'Surrégime mécanique : les roues emballent le moteur';
    else if (v.clutch.liningC > 320) msg = 'L’embrayage brûle : lâchez-le ou levez le pied';
    else if (!e.ignition) msg = 'Contact coupé — I : démarrer (Maj+I : contact seul)';
    else if (e.starter) msg = `Démarreur… ${fr(el.voltage)} V`;
    else if (!e.running) msg = 'Moteur arrêté, contact mis — I deux fois pour relancer, ou démarrage à l’élan (T, rapport, relâcher l’embrayage)';
    else if (Math.max(...bk.discT) > 650) msg = 'Freins en surchauffe : fading (la garniture perd son frottement)';
    else if (fu.volumeL < fu.spec.lowFuelL) msg = `Réserve : ${fr(fu.volumeL)} L`;
    else if (e.fuelCut) msg = 'Limiteur de régime';
    else if (v.auto.intent === 'R' && v.assisted) msg = 'Marche arrière : S accélère, Z/W freine';
    this.el.msg.textContent = msg;
    const bad = RULES.filter((r) => this.levels[r.id] === 'bad').map((r) => r.label);
    this.el.status.classList.toggle('bad', bad.length > 0);
    if (this.debugOn) this.el.debug.innerHTML = this.telemetry(v, bad);
  }

  private c(id: string, text: string): string {
    const l = this.levels[id];
    return l && l !== 'ok' ? `<span class="${l}">${text}</span>` : text;
  }

  private telemetry(v: Vehicle, bad: string[]): string {
    const e = v.engine;
    const el = v.electrical;
    const fu = v.fuel;
    const bk = v.brakes;
    const dm = v.damage;
    const c = this.c.bind(this);
    const L: string[] = [];
    L.push(bad.length ? `<span class="bad">ALERTES : ${bad.join(', ')}</span>` : 'Aucune alerte rouge');
    L.push(`IPS ${this.fps.toFixed(0)}   vitesse ${fr(v.speed * 3.6)} km/h   ${c('impact', `choc ΔV ${fr(v.impactDeltaV)} m/s`)}`);
    L.push('');
    L.push(`MOTEUR  ${c('rpm', `${(e.omega * RAD_TO_RPM).toFixed(0)} tr/min`)}  couple net ${e.netTorque.toFixed(0)} N·m  ${e.running ? 'tourne' : 'arrêté'}${e.dfco ? '  coupure décél.' : ''}`);
    L.push(`  papillon ${fr(e.throttleAngle)}°  collecteur ${fr(e.pm / 1e5, 2)} bar  air ${fr(e.airFlowKgs * 1000)} g/s  remplissage ${(e.volEff * 100).toFixed(0)} %  ${c('lambda', `λ ${fr(e.lambda, 2)}`)}  avance ${e.sparkAdv.toFixed(0)}°`);
    L.push(`  ${c('pmax', `pression cyl. max ${e.pmaxBar.toFixed(0)} bar`)}  PMI ${fr(e.imepBar)} bar  échappement ${fr(e.pe / 1e5, 2)} bar  ${c('exh', `${e.exhaustTempC.toFixed(0)} °C`)}`);
    L.push(`  combustion ${e.burnDeg.toFixed(0)}° (10–90 %)  ${c('knock', `cliquetis ${e.knockCount}, retard ${fr(e.knockRetard)}°`)}  ${c('rail', `rampe ${fr(e.rail.bar, 2)} bar`)}  essence ${(e.power.chemical / 1000).toFixed(0)} kW → travail ${(e.power.gasWork / 1000).toFixed(0)} kW`);
    L.push(`  ${c('clutch', `patinage embrayage ${v.clutchSlipRpm.toFixed(0)} tr/min`)}  embrayage ${(v.clutch.engagement() * 100).toFixed(0)} % collé  couple ${v.clutchTorque.toFixed(0)} N·m  rapport ${fr(v.gearbox.total, 2)}`);
    L.push('');
    L.push(`ÉLECTRIQUE  ${c('volt', `${fr(el.voltage, 2)} V`)}  ${c('soc', `charge ${(el.soc * 100).toFixed(0)} %`)}  courant batterie ${el.batteryCurrent.toFixed(0)} A  ${c('dmgBattery', `santé ${(dm.battery * 100).toFixed(0)} %`)}`);
    L.push(`  démarreur ${el.starterCurrent.toFixed(0)} A${el.contactClosed ? ' (collé)' : ''}  clics ${el.clicks}  alternateur ${el.alternatorCurrent.toFixed(0)} A (${fr(el.alternatorTorque)} N·m)  consommateurs ${el.loadCurrent.toFixed(0)} A  ${c('chg', el.chargeWarning ? 'TÉMOIN DE CHARGE' : 'témoin éteint')}`);
    L.push('');
    L.push(`CARBURANT  ${c('fuel', `${fr(fu.volumeL, 2)} L (${((fu.volumeL / fu.spec.capacityL) * 100).toFixed(0)} %)`)}  débit ${fr(fu.flowLph)} L/h  consommé ${fr(fu.burnedL, 2)} L  ${c('pump', `crépine ${(fu.pickupDepth * 1000).toFixed(0)} mm`)}`);
    L.push(`  ballottement AV/AR ${fr((Math.atan(fu.slopeX) * 180) / Math.PI)}°  G/D ${fr((Math.atan(fu.slopeZ) * 180) / Math.PI)}°`);
    const pud = fu.puddles.reduce((a, p) => a + p.volumeL, 0);
    L.push(`  ${c('fuel', `fuite ${fr(fu.leakLps, 3)} L/s`)} (${fu.holes.length} orifice(s))  flaques ${fu.puddles.length} / ${fr(pud, 2)} L  ${c('fire', fu.ignited ? `FEU ${(fu.carFire * 100).toFixed(0)} %` : 'pas de feu')}  ${c('wall', `paroi ${fu.wallTemp.toFixed(0)} °C`)}`);
    L.push('');
    L.push(`TRANSMISSION  ${c('clutchT', `embrayage ${v.clutch.liningC.toFixed(0)} °C`)}  garniture ${(v.clutch.lining * 100).toFixed(0)} %  synchros ${v.gearbox.synchro.map((x) => (x * 100).toFixed(0)).join('/')} %  pont ${v.diffTempC.toFixed(0)} °C`);
    L.push(`PNEUS  ${c('tireT', `surface ${v.tires.map((t) => t.surfC.toFixed(0)).join('/')} °C`)}  pression ${v.tires.map((t) => fr(t.pressureBar)).join('/')} bar  ${c('tread', `gomme ${v.tires.map((t) => fr(t.treadMm)).join('/')} mm`)}`);
    L.push(`DÉGÂTS  ${c('dmgEngine', `moteur ${(dm.engine * 100).toFixed(0)} %`)}  ${c('dmgTires', `pneus ${dm.tires.map((x) => (x * 100).toFixed(0)).join('/')} %`)}  ${c('dmgBrakes', `freins AV ${(dm.brakeFront * 100).toFixed(0)} AR ${(dm.brakeRear * 100).toFixed(0)} %`)}  ${c('char', `carbonisation ${(dm.body * 100).toFixed(0)} %`)}`);
    L.push('');
    L.push(`FREINS  pédale ${bk.pedalForce.toFixed(0)} N  ${c('vac', `vide ${(bk.vacuum * 100).toFixed(0)} %`)}  maître-cyl. ${(bk.mcPressure / 1e5).toFixed(0)} bar  ${c('line', `circuits AV ${(bk.lineF / 1e5).toFixed(0)} / AR ${(bk.lineR / 1e5).toFixed(0)} bar`)}  ${(bk.biasFront * 100).toFixed(0)} % AV  ABS ${bk.absEnabled ? 'oui' : 'non'}`);
    L.push('roue  Fz(N)  glis.long  dérive(°)  course(mm)  P(bar)  disque(°C)  garn.(°C)  garn.(mm)  ω(rad/s)');
    v.corners.forEach((k, i) => {
      const cell = (rule: string, s: string, val: number, warn: number, badv: number, lowIsBad = false): string => {
        const lv: Level = lowIsBad ? (val <= badv ? 'bad' : val <= warn ? 'warn' : 'ok') : val >= badv ? 'bad' : val >= warn ? 'warn' : 'ok';
        void rule;
        return lv === 'ok' ? s : `<span class="${lv}">${s}</span>`;
      };
      L.push(
        `${k.cfg.id}  ${k.fn.toFixed(0).padStart(6)}  ${cell('slip', k.slipRatio.toFixed(3).padStart(8), Math.abs(k.slipRatio), 0.12, 0.25)}  ${cell('alpha', ((k.slipAngle * 180) / Math.PI).toFixed(1).padStart(8), Math.abs((k.slipAngle * 180) / Math.PI), 8, 14)}  ${(k.z * 1000).toFixed(0).padStart(9)}  ${(bk.wheelP[i] / 1e5).toFixed(0).padStart(6)}${bk.absActive[i] ? '●' : ' '}  ${cell('disc', k.temp.toFixed(0).padStart(9), k.temp, 450, 650)}  ${cell('pad', bk.padT[i].toFixed(0).padStart(8), bk.padT[i], 400, 550)}  ${cell('padmm', (bk.padThickness[i] * 1000).toFixed(1).padStart(8), bk.padThickness[i] * 1000, 4, 1.5, true)}  ${k.omega.toFixed(1).padStart(8)}`,
      );
    });
    return L.join('\n');
  }
}
