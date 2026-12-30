import * as THREE from 'three';
import { RAD_TO_RPM } from '../../sim/math';
import type { Vehicle } from '../../sim/vehicle';
import type { GearboxKind } from '../../vehicles/types';
import { v3 } from '../geo';
import type { Label } from '../mechShared';
import type { ModularMechanics } from './mechanics';

const f = (x: number, d = 0): string => (Math.abs(x) < 0.5 * 10 ** -d ? (0).toFixed(d) : x.toFixed(d)).replace('.', ',').replace('-', '−');
const kW = (w: number): string => `${f(w / 1000, Math.abs(w) < 9950 ? 1 : 0)} kW`;

export const BOX_NAME: Record<GearboxKind, string> = { manuelle: 'Boîte manuelle', sequentielle: 'Boîte séquentielle', double: 'Double embrayage', automatique: 'Boîte automatique', cvt: 'Variateur à courroie', reducteur: 'Réducteur' };
const PLACE: Record<string, string> = { vilebrequin: 'Moteur électrique du vilebrequin', boite: 'Moteur électrique de boîte', avant: 'Moteur électrique avant', arriere: 'Moteur électrique arrière' };

export function gearText(v: Vehicle): string {
  const g = v.gearbox;
  if (g.kind === 'cvt') return g.gear > 0 ? `×${f(Math.abs(g.ratio), 2)}` : g.gear < 0 ? 'marche arrière' : 'point mort';
  return g.isShifting && g.kind !== 'double' && g.kind !== 'automatique' ? 'synchronisation…' : g.gear === 0 ? 'point mort' : g.gear === -1 ? 'marche arrière' : `${g.gear} · ×${f(Math.abs(g.ratio), 2)}`;
}

/** Étiquettes reliées aux pièces d'une voiture du garage : seulement celles qu'elle possède. */
export function buildLabels(m: ModularMechanics, v: Vehicle): Label[] {
  const L: Label[] = [];
  const { at, unit } = m;
  const e = v.engine;
  const spec = v.spec;
  const kind = v.gearbox.kind;
  const mech = kind !== 'reducteur';
  const ch = (p: THREE.Vector3): THREE.Vector3 => p.clone().applyEuler(new THREE.Euler(0, m.engine.rotation.y, 0)).add(m.engine.position);
  const cor = (i: number, dy = 0): (() => THREE.Vector3) => {
    const c = v.corners[i];
    const q = v3(0, 0, 0);
    return () => q.set(c.x, c.pose.wheel[1] + dy, c.side * (c.pose.wheel[0] - 0.02));
  };
  const driven = v.corners.map((c, i) => (c.axle.driven ? i : -1)).filter((i) => i >= 0);
  const wheel = driven[driven.length - 1] ?? 3;
  const drive = (x: Vehicle, i: number): number => (i === 0 ? x.driveFL : i === 1 ? x.driveFR : i === 2 ? x.driveL : x.driveR);
  const sum = (x: Vehicle): number => driven.reduce((s, i) => s + drive(x, i), 0);
  const p = v.power;
  const motors = p ? p.units.flatMap((u) => u.motors.map((q, k) => ({ u, q, k }))) : [];
  const elec = (): number => motors.reduce((s, x) => s + x.q.torque * x.q.omega, 0);

  // ------------------------------------------------------------------ vue d'ensemble
  if (unit) {
    const crown = v3(0, 0, 0);
    L.push({ title: spec.engine.diesel ? 'Moteur diesel' : 'Moteur 4 temps', tabs: ['ensemble'], goto: 'moteur', at: ch(v3(0, unit.marks.deck * 0.9, 0.05)), value: (x) => (x.engine.running ? `${f(x.rpm)} tr/min` : p ? 'en veille' : 'arrêté') });
    // ---------------------------------------------------------------- moteur
    const c0 = 0;
    const c1 = Math.min(1, spec.engine.cylinders - 1);
    const burning = (x: Vehicle): boolean => x.engine.power.chemical > 300;
    const az = m.engine.rotation.y ? 180 : 86;
    L.push(
      { title: 'Flamme', tabs: ['moteur'], zoom: [az, 2, 0.5], at: ch(unit.marks.cylinder(c0)), value: (x) => (burning(x) ? `${f(Math.max(...x.engine.traces[0].Tb) - 273)} °C · ${f(x.engine.burnDeg)}° de vilebrequin` : 'éteinte') },
      { title: 'Pistons', tabs: ['moteur'], at: () => ch(unit.crown(c1, crown)), value: (x) => `${f(x.engine.pmaxBar)} bar · ${f(Math.max(...x.engine.traces[0].gas) / 1000, 1)} kN` },
      { title: 'Vilebrequin', tabs: ['moteur'], at: ch(v3(0, -0.04, 0.03)), value: (x) => `${f(x.rpm)} tr/min` },
      { title: 'Distribution', tabs: ['moteur'], at: ch(v3(unit.marks.front - 0.05, unit.marks.top * 0.9, 0.02)), value: () => 'demi-régime · bleu : admission, orange : échappement' },
      { title: 'Volant moteur', tabs: ['moteur'], at: ch(v3(unit.marks.fly - 0.01, -0.1, 0.05)), value: () => 'régularise la rotation' },
    );
    if (unit.marks.throttle) L.push({ title: 'Papillon des gaz', tabs: ['moteur'], at: ch(unit.marks.throttle), value: (x) => `${f(x.engine.throttleAngle)}° · ${f(x.engine.airFlowKgs * 1000, 1)} g/s d’air` });
    unit.marks.turbos.slice(0, 2).forEach((q, i) => L.push({ title: unit.marks.turbos.length > 1 ? `Turbo ${i + 1}` : spec.engine.boost?.vanes ? 'Turbo à ailettes mobiles' : 'Turbo', tabs: ['moteur'], zoom: [az, 12, 0.6], at: ch(q), value: (x) => `${f((x.engine.boost?.rpm ?? 0) / 1000)} 000 tr/min · ${f(x.engine.boost?.bar ?? 0, 2)} bar` }));
    if (spec.engine.boost?.kind === 'compresseur') L.push({ title: 'Compresseur', tabs: ['moteur'], at: ch(v3(0, unit.marks.top, 0)), value: (x) => `${f(x.engine.boost?.rpm ?? 0)} tr/min · ${f(x.engine.boost?.bar ?? 0, 2)} bar` });
    L.push({ title: 'Collecteur d’échappement', tabs: ['moteur'], at: ch(unit.marks.outlets[0]), value: (x) => `${f(x.engine.exhaustTempC)} °C` });
  }
  L.push({ title: 'Batterie 12 V', tabs: ['ensemble'], goto: 'electricite', at: at.bat, value: (x) => `${f(x.electrical.voltage, 1)} V · ${f(x.electrical.soc * 100)} %` });
  if (at.hv && p) L.push({ title: 'Batterie haute tension', tabs: ['ensemble'], goto: 'traction', at: at.hv, value: () => `${f(p.battery.soc * 100)} % · ${f(p.battery.energyKWh, 1)} kWh` });
  const tk = spec.fuel.tank;
  if (unit) L.push({ title: spec.engine.diesel ? 'Réservoir de gazole' : 'Réservoir d’essence', tabs: ['ensemble'], goto: 'carburant', at: v3(tk.cx, tk.cy + 0.06, tk.cz + 0.25 * Math.sign(tk.cz || 1)), value: (x) => `${f(x.fuel.volumeL, 1)} L` });
  if (mech && at.gearbox) L.push({ title: BOX_NAME[kind], tabs: ['ensemble'], goto: 'transmission', at: at.gearbox(2), value: gearText });
  const seen = new Set<string>();
  for (const q of at.motors) {
    if (seen.has(q.place)) continue;
    seen.add(q.place);
    L.push({ title: PLACE[q.place], tabs: ['ensemble'], goto: 'traction', at: q.at, value: () => kW(motors.filter((x) => x.u.place === q.place).reduce((s, x) => s + x.q.torque * x.q.omega, 0)) });
  }
  if (at.diffR) L.push({ title: 'Différentiel arrière', tabs: ['ensemble'], goto: 'transmission', at: at.diffR, value: (x) => `${f(x.diffTempC)} °C` });
  if (at.diffF) L.push({ title: 'Différentiel avant', tabs: ['ensemble'], goto: 'transmission', at: at.diffF, value: (x) => `écart ${f(Math.abs(x.corners[0].omega - x.corners[1].omega) * RAD_TO_RPM)} tr/min` });
  L.push(
    { title: 'Freins', tabs: ['ensemble'], goto: 'freins', at: cor(1, 0.12), value: (x) => `${f(Math.max(...x.brakes.discT))} °C` },
    { title: 'Pneus et suspension', tabs: ['ensemble'], goto: 'chassis', at: cor(3, 0.3), value: (x) => `${f(Math.max(...x.tires.map((q) => q.surfC)))} °C` },
  );

  // ------------------------------------------------------------------ chaîne, dans l'ordre où l'énergie circule
  let n = 1;
  const step = (title: string, goto: Label['goto'], where: Label['at'], value: Label['value']): void => void L.push({ title: `${n++}. ${title}`, tabs: ['chaine'], goto, at: where, value });
  if (unit) {
    const crown = v3(0, 0, 0);
    step(spec.engine.diesel ? 'Gazole' : 'Essence', 'carburant', v3(tk.cx, tk.cy + 0.05, tk.cz + 0.2 * Math.sign(tk.cz || 1)), (x) => `${f(x.engine.fuelFlowKgs * 1000, 2)} g/s à ${f(x.engine.rail.bar)} bar`);
    step('Combustion', 'moteur', ch(unit.marks.cylinder(0)), (x) => (x.engine.power.chemical > 300 ? `${f(x.engine.pmaxBar)} bar · ${f(Math.max(...x.engine.traces[0].Tb) - 273)} °C` : 'pas de flamme'));
    step('Poussée sur un piston', 'moteur', () => ch(unit.crown(Math.min(1, spec.engine.cylinders - 1), crown)), (x) => `${f(Math.max(...x.engine.traces[Math.min(1, spec.engine.cylinders - 1)].gas) / 1000, 1)} kN max`);
    step('Vilebrequin', 'moteur', ch(v3(-0.05, -0.03, 0.03)), (x) => `${f(x.engine.gasMean)} N·m à ${f(x.rpm)} tr/min`);
  }
  if (p && at.hv) step('Batterie haute tension', 'traction', at.hv, () => (Math.abs(p.power) < 60 ? 'au repos' : p.power > 0 ? `donne ${kW(p.power)}` : `reçoit ${kW(-p.power)}`));
  if (at.motors.length) step('Moteurs électriques', 'traction', at.motors[at.motors.length - 1].at, () => `${kW(elec())} · ${f(motors.reduce((s, x) => s + x.q.torque, 0))} N·m`);
  if (mech) {
    if (at.coupler) step(kind === 'automatique' || kind === 'cvt' ? 'Convertisseur' : kind === 'double' ? 'Double embrayage' : 'Embrayage', 'transmission', at.coupler, (x) => `${f(x.clutchTorque)} N·m`);
    step(kind === 'cvt' ? 'Variateur' : 'Boîte de vitesses', 'transmission', at.gearbox!(1), (x) => (x.gearbox.ratio === 0 ? 'point mort' : `×${f(Math.abs(x.gearbox.ratio), 2)} → ${f(x.clutchTorque * Math.abs(x.gearbox.ratio))} N·m`));
  }
  step('Roues motrices', 'transmission', at.diffR ?? at.diffF ?? cor(wheel), (x) => `${f(sum(x))} N·m`);
  step('Poussée des pneus', 'chassis', cor(wheel, -0.3), (x) => `${f(driven.reduce((s, i) => s + x.corners[i].fx, 0))} N · ${f(-x.longDecel * (Math.sign(x.speed) || 1), 1)} m/s²`);

  // ------------------------------------------------------------------ traction électrique
  if (p && at.hv) {
    const b = p.battery;
    L.push({ title: 'Batterie', tabs: ['traction'], at: at.hv, value: () => `${f(b.soc * 100)} % · ${f(b.volts)} V · ${Math.abs(b.amps) < 1 ? 'au repos' : `${b.amps > 0 ? 'débite' : 'reçoit'} ${f(Math.abs(b.amps))} A`} · ${f(b.temp)} °C` });
    at.motors.slice(0, 4).forEach((q) => {
      const x = motors[q.index];
      if (!x) return;
      const twin = x.u.count === 2;
      const name = twin ? `${PLACE[q.place]} ${x.k ? 'droit' : 'gauche'}` : PLACE[q.place];
      L.push({ title: name, tabs: ['traction'], zoom: [q.place === 'avant' ? 42 : 138, 24, 1.05], at: q.at, value: () => `${f(Math.abs(x.q.rpm))} tr/min · ${f(x.q.torque)} N·m · ${f(x.q.winding)} °C` });
    });
    const first = motors[at.motors[0]?.index ?? 0];
    if (first) L.push({ title: 'Champ tournant', tabs: ['traction'], at: at.motors[0].at.clone().add(v3(0, -0.06, 0)), value: () => (first.q.spec.kind === 'asynchrone' ? `glisse de ${f((Math.abs(first.q.slip) * RAD_TO_RPM) / first.q.poles)} tr/min devant le rotor` : `calé sur le rotor · ${f(Math.abs(first.q.iq))} A`) });
    at.inverters.slice(0, 2).forEach((q, i) => L.push({ title: at.inverters.length > 1 ? `Onduleur ${i + 1}` : 'Onduleur', tabs: ['traction'], at: q, value: () => `continu ${f(b.volts)} V → alternatif` }));
    L.push({ title: 'Récupération', tabs: ['traction'], at: cor(wheel, 0.2), value: () => (p.power < -120 ? `${kW(-p.power)} rendus à la batterie` : 'au lever de pied et au freinage') });
  }

  // ------------------------------------------------------------------ carburant
  if (unit && at.pump && at.rail)
    L.push(
      { title: 'Réservoir', tabs: ['carburant'], at: v3(tk.cx - 0.1, tk.cy + 0.03, tk.cz + (tk.lz / 2 - 0.05) * (Math.sign(tk.cz) || 1)), value: (x) => `${f(x.fuel.volumeL, 1)} L sur ${f(x.fuel.spec.capacityL)}` },
      { title: 'Pompe', tabs: ['carburant'], at: at.pump.clone().add(v3(0, 0.04, 0)), value: (x) => (x.fuel.dry ? 'aspire de l’air' : x.engine.rail.volts > 4 ? `${f(x.engine.rail.pumpFlow * 3.6e6)} L/h` : 'arrêtée') },
      { title: 'Rampe et injecteurs', tabs: ['carburant'], at: at.rail, value: (x) => `${f(x.engine.rail.bar)} bar · ${x.engine.dfco ? 'injection coupée' : x.engine.fuelFlowKgs > 0 ? `λ ${f(x.engine.lambda, 2)}` : 'fermés'}` },
    );
  // ------------------------------------------------------------------ circuit 12 V
  L.push({ title: 'Batterie 12 V', tabs: ['electricite'], at: at.bat.clone().add(v3(0, 0.06, 0.05)), value: (x) => `${f(x.electrical.voltage, 1)} V · ${x.electrical.batteryCurrent > 0.5 ? `débite ${f(x.electrical.batteryCurrent)} A` : x.electrical.batteryCurrent < -0.5 ? `reçoit ${f(-x.electrical.batteryCurrent)} A` : 'au repos'}` });
  if (unit && at.starter && !p) L.push({ title: 'Démarreur', tabs: ['electricite'], at: at.starter, value: (x) => (x.electrical.contactClosed ? `${f(x.electrical.starterCurrent)} A · pignon engagé` : 'pignon au repos') });
  if (at.alt) L.push({ title: unit && !p ? 'Alternateur' : unit ? 'Alternateur et convertisseur' : 'Convertisseur 12 V', tabs: ['electricite'], at: at.alt, value: (x) => (x.electrical.alternatorCurrent > 0.5 ? `${f(x.electrical.alternatorCurrent)} A` : 'ne charge pas') });
  L.push({ title: 'Calculateur', tabs: ['electricite'], at: at.ecu, value: (x) => (x.engine.ignition ? (x.engine.ecuPowered || !unit ? 'alimenté' : 'sans tension') : 'contact coupé') });
  if (unit && !spec.engine.diesel) L.push({ title: 'Bougies', tabs: ['electricite'], at: ch(unit.marks.cylinder(Math.min(1, spec.engine.cylinders - 1)).add(v3(0, 0.09, 0))), value: (x) => `avance ${f(x.engine.sparkAdv)}°` });

  // ------------------------------------------------------------------ freins
  const disc = (i: number) => (x: Vehicle): string => `${f(x.brakes.wheelP[i] / 1e5)} bar · ${f(x.brakes.discT[i])} °C${x.brakes.absActive[i] ? ' · ABS' : ''}`;
  L.push(
    { title: 'Servofrein', tabs: ['freins'], at: at.booster, value: (x) => `vide ${f(x.brakes.vacuum * 100)} %` },
    { title: 'Bloc ABS', tabs: ['freins'], at: at.abs, value: (x) => (x.brakes.absEnabled ? (x.brakes.absActive.some(Boolean) ? 'en action' : 'prêt') : 'coupé') },
    { title: 'Disque avant gauche', tabs: ['freins'], zoom: [-150, 24, 1.15], at: cor(0, 0.1), value: disc(0) },
    { title: 'Disque avant droit', tabs: ['freins'], zoom: [150, 24, 1.15], at: cor(1, 0.1), value: disc(1) },
    { title: 'Disque arrière gauche', tabs: ['freins'], zoom: [-150, 24, 1.15], at: cor(2, 0.1), value: disc(2) },
    { title: 'Disque arrière droit', tabs: ['freins'], zoom: [150, 24, 1.15], at: cor(3, 0.1), value: disc(3) },
  );
  if (p) L.push({ title: 'Freinage électrique', tabs: ['freins'], at: at.motors[at.motors.length - 1]?.at ?? cor(3), value: () => `${f(100 * Math.max(p.regenF, p.regenR))} % du freinage récupéré` });

  // ------------------------------------------------------------------ transmission
  if (mech && at.gearbox) {
    if (at.coupler) L.push({ title: kind === 'automatique' || kind === 'cvt' ? 'Convertisseur de couple' : kind === 'double' ? 'Deux embrayages' : 'Embrayage', tabs: ['transmission'], at: at.coupler, value: (x) => (kind === 'automatique' || kind === 'cvt' ? `glissement ${f(Math.abs(x.engine.omega - x.inputOmega) * RAD_TO_RPM)} tr/min · ${f(x.fluidC)} °C` : `${f(x.clutch.engagement() * 100)} % serré · ${f(x.clutch.liningC)} °C`) });
    L.push({ title: kind === 'cvt' ? 'Poulies et courroie' : 'Rapport engagé', tabs: ['transmission'], at: () => at.gearbox!(Math.max(v.gearbox.targetGear, 1)), value: gearText });
    if (kind === 'double') L.push({ title: 'Rapport préparé', tabs: ['transmission'], at: () => at.gearbox!(clampGear(v.gearbox.nextGear || v.gearbox.gear + 1, v.gearbox.gearCount)), value: (x) => (x.gearbox.nextGear ? `${x.gearbox.nextGear} prend le relais` : 'l’autre arbre attend') });
    if (kind === 'automatique') L.push({ title: 'Trains planétaires', tabs: ['transmission'], at: at.gearbox(3), value: () => 'vert : embrayages serrés' });
  }
  if (at.prop) L.push({ title: 'Arbre de transmission', tabs: ['transmission'], at: at.prop, value: (x) => `${f(x.gearbox.finalRatio * x.shafts.carrier * RAD_TO_RPM)} tr/min` });
  if (at.transfer) L.push({ title: 'Boîte de transfert', tabs: ['transmission'], at: at.transfer, value: (x) => `${f(x.centerTorque)} N·m passés à l’avant` });
  if (at.diffR) L.push({ title: 'Différentiel arrière', tabs: ['transmission'], at: at.diffR.clone().add(v3(0, 0.02, 0)), value: (x) => `écart G/D ${f(Math.abs(x.corners[2].omega - x.corners[3].omega) * RAD_TO_RPM)} tr/min` });
  if (at.diffF) L.push({ title: 'Différentiel avant', tabs: ['transmission'], at: at.diffF.clone().add(v3(0, 0.02, 0)), value: (x) => `écart G/D ${f(Math.abs(x.corners[0].omega - x.corners[1].omega) * RAD_TO_RPM)} tr/min` });
  const W = ['Roue avant gauche', 'Roue avant droite', 'Roue arrière gauche', 'Roue arrière droite'];
  for (const i of driven) L.push({ title: W[i], tabs: ['transmission'], at: cor(i), value: (x) => `${f(drive(x, i))} N·m` });

  // ------------------------------------------------------------------ pneus et châssis
  ['Avant gauche', 'Avant droit', 'Arrière gauche', 'Arrière droit'].forEach((title, i) => L.push({ title, tabs: ['chassis'], at: cor(i, 0.34), value: (x) => (x.corners[i].lost ? '⚠ roue arrachée' : x.tires[i].hole > 0 || x.tires[i].carcass < 1 ? `⚠ ${x.tires[i].condition} · ${f(x.tires[i].pressureBar, 1)} bar` : `${f(x.corners[i].fn / 9.81)} kg · ${f(x.tires[i].surfC)} °C · ${f(x.tires[i].pressureBar, 1)} bar`) }));
  return L;
}
const clampGear = (g: number, n: number): number => Math.min(Math.max(g, 1), n);
