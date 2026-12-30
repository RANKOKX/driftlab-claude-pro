import type { Chemistry, Compound, DiffSpec, GearboxKind, HvBatterySpec, MotorPlace, MotorSpec } from '../vehicles/types';

/**
 * Magasin de pièces du garage. Chaque pièce porte ses vraies caractéristiques : c'est avec elles que la voiture est calculée ensuite,
 * rien n'est un simple « bonus ». Les moteurs thermiques sont dans `vehicles/parts/engines.ts`, les carrosseries dans `bodies/catalog.ts`.
 */
export interface Part {
  id: string;
  name: string;
  text: string;
}

// ================================================================ boîtes de vitesses
export interface GearboxPart extends Part {
  kind: GearboxKind;
  speeds: number;
  mass: number;
  /** Temps de passage (s) et rendement. */
  shift: number;
  efficiency: number;
  /** Couple d'entrée maximal (N·m) : au-delà le garage prend la version renforcée, plus lourde. */
  torque: number;
  /** Étagement : vitesse du dernier rapport au régime maximal / vitesse maximale de la voiture. */
  over: number;
}

const G = (id: string, name: string, kind: GearboxKind, speeds: number, mass: number, shift: number, efficiency: number, torque: number, over: number, text: string): GearboxPart => ({ id, name, kind, speeds, mass, shift, efficiency, torque, over, text });
export const GEARBOXES: GearboxPart[] = [
  G('man5', 'Manuelle 5 rapports', 'manuelle', 5, 36, 0.2, 0.95, 260, 1.12, 'Pédale d’embrayage et levier : simple, légère, increvable.'),
  G('man6', 'Manuelle 6 rapports', 'manuelle', 6, 46, 0.16, 0.94, 480, 1.18, 'Le choix du conducteur : on passe chaque rapport soi-même.'),
  G('man7', 'Manuelle 7 rapports', 'manuelle', 7, 54, 0.17, 0.94, 650, 1.35, 'Un septième rapport très long pour l’autoroute.'),
  G('seq6', 'Séquentielle 6 rapports', 'sequentielle', 6, 44, 0.055, 0.95, 900, 1.02, 'Boîte de course à crabots : on tire, ça claque, le rapport est passé.'),
  G('dct6', 'Double embrayage 6 rapports', 'double', 6, 78, 0.13, 0.93, 420, 1.15, 'Le rapport suivant est déjà engagé sur l’autre embrayage : aucun trou d’accélération.'),
  G('dct7', 'Double embrayage 7 rapports', 'double', 7, 88, 0.1, 0.94, 850, 1.3, 'Deux embrayages, deux arbres : elle passe les vitesses plus vite que l’œil.'),
  G('dct8', 'Double embrayage 8 rapports', 'double', 8, 104, 0.085, 0.94, 1200, 1.42, 'La plus rapide des boîtes de route, prévue pour les moteurs énormes.'),
  G('auto6', 'Automatique 6 rapports', 'automatique', 6, 82, 0.3, 0.9, 500, 1.35, 'Convertisseur hydraulique et trains épicycloïdaux : souple et solide.'),
  G('auto8', 'Automatique 8 rapports', 'automatique', 8, 90, 0.2, 0.92, 900, 1.6, 'Le confort sans perdre en rapidité.'),
  G('auto10', 'Automatique 10 rapports', 'automatique', 10, 104, 0.18, 0.92, 1100, 1.85, 'Dix rapports : le moteur reste toujours au bon régime.'),
  G('cvt', 'Variation continue', 'cvt', 1, 74, 0.1, 0.87, 280, 1.9, 'Deux poulies et une courroie d’acier : une infinité de rapports, aucun à-coup.'),
];

// ================================================================ moteurs électriques
export interface MotorPart extends Part {
  places: MotorPlace[];
  spec: Omit<MotorSpec, 'place'>;
}
const M = (id: string, name: string, places: MotorPlace[], count: 1 | 2, kind: MotorSpec['kind'], power: number, torque: number, maxRpm: number, ratio: number, inertia: number, mass: number, text: string): MotorPart => ({ id, name, places, text, spec: { count, kind, power: power * 1000, torque, maxRpm, ratio, inertia, mass } });
const AXLE: MotorPlace[] = ['avant', 'arriere'];
export const MOTORS: MotorPart[] = [
  M('v-48', 'Alterno-démarreur 48 V · 12 kW', ['vilebrequin'], 1, 'asynchrone', 12, 55, 18000, 2.7, 0.004, 9, 'Petit coup de pouce au vilebrequin : il relance le moteur en silence et récupère un peu au freinage.'),
  M('v-70', 'Disque 70 kW en bout de vilebrequin', ['vilebrequin'], 1, 'axial', 70, 210, 9000, 1, 0.045, 28, 'Galette glissée entre moteur et boîte : elle comble les trous du turbo.'),
  M('b-90', 'Moteur de boîte 90 kW', ['boite'], 1, 'aimants', 90, 290, 8000, 1, 0.05, 36, 'Logé à l’entrée de la boîte : il profite de tous ses rapports et roule sans le moteur thermique.'),
  M('b-145', 'Moteur de boîte 145 kW', ['boite'], 1, 'aimants', 145, 420, 8500, 1, 0.07, 48, 'La version des grosses hybrides rechargeables.'),
  M('e-70', 'Pont électrique 70 kW', AXLE, 1, 'aimants', 70, 160, 15000, 10.2, 0.022, 48, 'Compact et discret, idéal pour ajouter deux roues motrices.'),
  M('e-120', 'Pont électrique 120 kW', AXLE, 1, 'aimants', 120, 280, 16000, 9.6, 0.034, 64, 'Le moteur des voitures électriques de tous les jours.'),
  M('e-160a', 'Pont asynchrone 160 kW', AXLE, 1, 'asynchrone', 160, 330, 17000, 9.2, 0.06, 78, 'Sans aimants : il ne freine pas quand il est au repos.'),
  M('e-220', 'Pont sport 220 kW', AXLE, 1, 'aimants', 220, 400, 18000, 9, 0.05, 82, 'Couple immédiat dès l’arrêt.'),
  M('e-axial', 'Flux axial 270 kW', AXLE, 1, 'axial', 270, 830, 9500, 4.1, 0.085, 58, 'Rotor en forme de disque : deux fois plus de couple à poids égal.'),
  M('e-320', 'Pont performance 320 kW', AXLE, 1, 'aimants', 320, 470, 20000, 9.4, 0.055, 96, 'Vingt mille tours par minute et une gaine en carbone autour du rotor.'),
  M('e-2x130', 'Deux moteurs 2 × 130 kW', AXLE, 2, 'aimants', 130, 260, 18000, 9.6, 0.026, 56, 'Un moteur par roue : chacune reçoit exactement le couple qu’il lui faut.'),
  M('e-2x250', 'Deux moteurs 2 × 250 kW', AXLE, 2, 'aimants', 250, 380, 21000, 9.8, 0.036, 74, 'Le train arrière des hypercars électriques.'),
  M('e-2x350', 'Deux moteurs 2 × 350 kW', AXLE, 2, 'axial', 350, 900, 11000, 4.4, 0.09, 72, 'Sept cents kilowatts sur un seul essieu. À manier avec respect.'),
];

// ================================================================ batteries haute tension
export interface BatteryPart extends Part {
  spec: HvBatterySpec;
  /** Encombrement : 'coffre' (petite) ou 'plancher' (toute la longueur entre les roues). */
  floor: boolean;
}
const H = (id: string, name: string, chemistry: Chemistry, kWh: number, volts: number, power: number, charge: number, mass: number, floor: boolean, text: string): BatteryPart => ({ id, name, text, floor, spec: { chemistry, kWh, volts, power: power * 1000, charge: charge * 1000, mass } });
export const HV_BATTERIES: BatteryPart[] = [
  H('h-48', '48 V lithium 0,9 kWh', 'NMC', 0.9, 48, 16, 14, 14, false, 'Tient sous un siège : pour l’hybride légère.'),
  H('h-nimh', 'Nickel 1,4 kWh', 'NiMH', 1.4, 202, 30, 26, 46, false, 'La chimie des premières hybrides : lourde mais presque inusable.'),
  H('h-super', 'Supercondensateurs 0,4 kWh', 'supercondensateur', 0.4, 380, 330, 330, 52, false, 'Presque rien en réserve, mais elle se vide et se remplit en quelques secondes. Pour les relances.'),
  H('h-2', 'Lithium 2 kWh', 'NMC', 2, 270, 75, 60, 42, false, 'Assez pour récupérer chaque freinage en ville.'),
  H('h-8', 'Lithium course 8 kWh', 'NMC', 8, 640, 420, 300, 92, false, 'Cellules de puissance refroidies : celle des hybrides de compétition.'),
  H('h-14', 'Rechargeable 14 kWh', 'NMC', 14, 350, 150, 60, 132, false, 'Une cinquantaine de kilomètres sans une goutte d’essence.'),
  H('h-25', 'Rechargeable 25 kWh', 'NMC', 25, 380, 270, 110, 196, false, 'Une petite voiture électrique cachée dans une hybride.'),
  H('p-52', 'LFP 52 kWh', 'LFP', 52, 350, 190, 130, 340, true, 'Fer-phosphate : endurante, stable, un peu lourde.'),
  H('p-77', 'NMC 77 kWh', 'NMC', 77, 400, 330, 180, 445, true, 'Le format habituel des électriques polyvalentes.'),
  H('p-60s', 'NMC piste 60 kWh', 'NMC', 60, 800, 900, 300, 395, true, 'Cellules de puissance en 800 volts : elle encaisse tour après tour.'),
  H('p-100', 'NMC 100 kWh', 'NMC', 100, 800, 760, 320, 580, true, 'Grande autonomie et grande puissance.'),
  H('p-125', 'État solide 125 kWh', 'solide', 125, 800, 1050, 500, 445, true, 'Électrolyte solide : plus d’énergie, moins de poids, charge éclair.'),
  H('p-190', 'LFP pick-up 190 kWh', 'LFP', 190, 700, 700, 300, 980, true, 'Près d’une tonne de batterie, pour les engins qui remorquent.'),
];

// ================================================================ batterie de bord
export interface AuxPart extends Part {
  ah: number;
  r: number; // Ω, résistance interne pleine
  mass: number;
}
export const AUX_BATTERIES: AuxPart[] = [
  { id: 'a-50', name: 'Plomb 50 Ah', text: 'La batterie d’origine.', ah: 50, r: 0.009, mass: 14 },
  { id: 'a-80', name: 'AGM 80 Ah', text: 'Plaques serrées dans un buvard : elle démarre les gros moteurs par grand froid.', ah: 80, r: 0.0052, mass: 23 },
  { id: 'a-120', name: 'Double plomb 120 Ah', text: 'Deux batteries en parallèle, pour les gros diesels.', ah: 120, r: 0.0036, mass: 36 },
  { id: 'a-li', name: 'Lithium 40 Ah', text: 'Trois fois plus légère, très puissante.', ah: 40, r: 0.0048, mass: 5 },
  { id: 'a-12', name: 'Course 12 Ah', text: 'Minuscule : juste de quoi lancer le moteur deux ou trois fois.', ah: 12, r: 0.0105, mass: 2.4 },
];

// ================================================================ différentiels
export interface DiffPart extends Part {
  spec: DiffSpec;
  mass: number;
}
export const DIFFS: DiffPart[] = [
  { id: 'libre', name: 'Différentiel libre', text: 'Les roues tournent librement : la moins chargée patine la première.', mass: 0, spec: { type: 'open', preload: 0, powerRamp: 0, coastRamp: 0 } },
  { id: 'lsd', name: 'Autobloquant à disques', text: 'Il se serre avec le couple et pousse les deux roues.', mass: 4, spec: { type: 'lsd', preload: 60, powerRamp: 0.35, coastRamp: 0.2 } },
  { id: 'vis', name: 'Autobloquant à vis', text: 'Tout en engrenages, progressif, sans entretien.', mass: 3, spec: { type: 'lsd', preload: 15, powerRamp: 0.45, coastRamp: 0.4 } },
  { id: 'piste', name: 'Autobloquant piste', text: 'Très serré à l’accélération et au lever de pied.', mass: 5, spec: { type: 'lsd', preload: 140, powerRamp: 0.6, coastRamp: 0.4 } },
  { id: 'soude', name: 'Différentiel soudé', text: 'Les deux roues tournent toujours ensemble : fait pour le drift, pénible pour se garer.', mass: 0, spec: { type: 'lsd', preload: 6000, powerRamp: 0.9, coastRamp: 0.9 } },
];

// ================================================================ pneus
export interface TirePart extends Part {
  mu: number;
  load: number; // sensibilité à la charge
  kappa: number;
  alpha: number;
  relax: number;
  rr: number;
  mass: number; // facteur de masse
  compound: Compound;
  /** Dessin de la bande de roulement. */
  tread: 'eco' | 'route' | 'sport' | 'semi' | 'slick' | 'pluie' | 'hiver' | 'boue';
}
const ROAD: [number, number][] = [[0, 0.93], [20, 0.97], [50, 1], [95, 1], [120, 0.93], [160, 0.8], [220, 0.64]];
const SPORT: [number, number][] = [[0, 0.9], [20, 0.94], [50, 0.99], [70, 1], [105, 1], [130, 0.95], [160, 0.86], [200, 0.75], [260, 0.62]];
const TRACK: [number, number][] = [[0, 0.72], [20, 0.8], [50, 0.92], [75, 1], [115, 1], [140, 0.95], [180, 0.84], [260, 0.66]];
const COLD: [number, number][] = [[0, 1.02], [20, 1.02], [50, 1], [75, 0.94], [100, 0.86], [150, 0.7]];
export const TIRES: TirePart[] = [
  { id: 'eco', name: 'Éco', text: 'Roule presque sans frottement : pour consommer moins.', mu: 0.98, load: 0.17, kappa: 0.11, alpha: 0.13, relax: 0.42, rr: 0.0072, mass: 0.92, tread: 'eco', compound: { temps: ROAD, wear: 0.6, grooves: 1, wet: 0.97, loose: 0.95 } },
  { id: 'route', name: 'Route', text: 'Silencieux, endurant, à l’aise sous la pluie.', mu: 1.08, load: 0.165, kappa: 0.12, alpha: 0.15, relax: 0.38, rr: 0.0098, mass: 1, tread: 'route', compound: { temps: ROAD, wear: 0.75, grooves: 1.1, wet: 1.06, loose: 1 } },
  { id: 'sport', name: 'Sport', text: 'Le pneu d’origine de Driftlab : précis et collant une fois chaud.', mu: 1.19, load: 0.16, kappa: 0.14, alpha: 0.17, relax: 0.35, rr: 0.011, mass: 1.04, tread: 'sport', compound: { temps: SPORT, wear: 1, grooves: 1, wet: 1, loose: 1 } },
  { id: 'semi', name: 'Semi-slick', text: 'Homologué route, pensé pour la piste. À chauffer avant d’attaquer.', mu: 1.36, load: 0.15, kappa: 0.12, alpha: 0.145, relax: 0.3, rr: 0.0128, mass: 1.02, tread: 'semi', compound: { temps: TRACK, wear: 1.7, grooves: 0.45, wet: 0.86, loose: 0.9 } },
  { id: 'slick', name: 'Slick', text: 'Aucune sculpture : adhérence maximale au sec, savonnette sous la pluie.', mu: 1.6, load: 0.14, kappa: 0.11, alpha: 0.13, relax: 0.26, rr: 0.0145, mass: 0.96, tread: 'slick', compound: { temps: TRACK, wear: 2.6, grooves: 0.02, wet: 0.62, loose: 0.8 } },
  { id: 'pluie', name: 'Pluie', text: 'Profondes gouttières : il avale l’eau des flaques.', mu: 1.1, load: 0.165, kappa: 0.14, alpha: 0.165, relax: 0.36, rr: 0.0125, mass: 1.02, tread: 'pluie', compound: { temps: COLD, wear: 2.2, grooves: 1.7, wet: 1.24, loose: 1.08 } },
  { id: 'hiver', name: 'Hiver', text: 'Gomme souple par temps froid, milliers de lamelles.', mu: 1.0, load: 0.17, kappa: 0.15, alpha: 0.17, relax: 0.42, rr: 0.0115, mass: 1.02, tread: 'hiver', compound: { temps: COLD, wear: 1.1, grooves: 1.35, wet: 1.12, loose: 1.16 } },
  { id: 'boue', name: 'Tout-terrain', text: 'Gros crampons : ils mordent la terre, le sable et l’herbe, mais flottent sur le bitume.', mu: 0.96, load: 0.18, kappa: 0.17, alpha: 0.2, relax: 0.48, rr: 0.0165, mass: 1.22, tread: 'boue', compound: { temps: ROAD, wear: 0.9, grooves: 1.6, wet: 0.95, loose: 1.45 } },
  { id: 'drift', name: 'Drift', text: 'Gomme dure et très progressive : beaucoup de fumée, longue durée.', mu: 1.02, load: 0.15, kappa: 0.2, alpha: 0.24, relax: 0.33, rr: 0.0115, mass: 1.04, tread: 'sport', compound: { temps: [[0, 0.95], [60, 1], [180, 1], [240, 0.9], [320, 0.78]], wear: 0.55, grooves: 0.9, wet: 0.92, loose: 1 } },
];

// ================================================================ jantes
export type RimStyle = 'dix' | 'cinq' | 'cinqdouble' | 'multi' | 'turbine' | 'toile' | 'aero' | 'acier' | 'course' | 'croise' | 'etoile' | 'blade' | 'monobloc' | 'classique';
export interface RimPart extends Part {
  style: RimStyle;
  /** Masse d'une jante de 19 pouces (kg). */
  mass: number;
}
export const RIMS: RimPart[] = [
  { id: 'dix', style: 'dix', name: 'Dix branches', text: 'La jante d’origine.', mass: 11 },
  { id: 'cinq', style: 'cinq', name: 'Cinq branches', text: 'Large et sobre.', mass: 11.5 },
  { id: 'cinqdouble', style: 'cinqdouble', name: 'Cinq branches doubles', text: 'Dix rayons groupés deux par deux.', mass: 11 },
  { id: 'multi', style: 'multi', name: 'Multibranche', text: 'Vingt rayons fins comme une dentelle.', mass: 10.5 },
  { id: 'turbine', style: 'turbine', name: 'Turbine', text: 'Des pales inclinées qui aspirent l’air chaud des freins.', mass: 12 },
  { id: 'croise', style: 'croise', name: 'Croisillons', text: 'Maillage serré, esprit courses d’endurance.', mass: 10.8 },
  { id: 'etoile', style: 'etoile', name: 'Étoile', text: 'Six branches qui s’ouvrent en Y.', mass: 11.2 },
  { id: 'blade', style: 'blade', name: 'Lames', text: 'Sept lames asymétriques, comme taillées au sabre.', mass: 11.4 },
  { id: 'course', style: 'course', name: 'Écrou central', text: 'Forgée, un seul écrou : pour changer de roue en trois secondes.', mass: 8.2 },
  { id: 'monobloc', style: 'monobloc', name: 'Monobloc carbone', text: 'Tout en fibre de carbone : la plus légère.', mass: 6.4 },
  { id: 'aero', style: 'aero', name: 'Aéro pleine', text: 'Presque lisse : l’air glisse dessus. Idéale pour l’autonomie.', mass: 11.8 },
  { id: 'toile', style: 'toile', name: 'Palace', text: 'Grand disque à fines nervures, pour les limousines.', mass: 14.5 },
  { id: 'classique', style: 'classique', name: 'Rayons fil', text: 'Des dizaines de rayons en acier, comme autrefois.', mass: 12.6 },
  { id: 'acier', style: 'acier', name: 'Tôle percée', text: 'Acier embouti : lourde, indestructible.', mass: 15 },
];

// ================================================================ freins
export interface BrakePart extends Part {
  /** Rayon de disque visé (part du rayon de jante), facteurs de serrage, de masse thermique et de poids. */
  size: number;
  clamp: number;
  heat: number;
  mass: number;
  ceramic?: boolean;
}
export const BRAKES: BrakePart[] = [
  { id: 'serie', name: 'Disques de série', text: 'Bien assez pour rouler tous les jours.', size: 0.72, clamp: 0.92, heat: 0.9, mass: 9 },
  { id: 'sport', name: 'Sport ventilés', text: 'Grands disques et étriers à quatre pistons.', size: 0.8, clamp: 1, heat: 1, mass: 10.5 },
  { id: 'percees', name: 'Percés et rainurés', text: 'Les trous évacuent l’eau et les gaz des garnitures.', size: 0.84, clamp: 1.08, heat: 1.08, mass: 10.8 },
  { id: 'ceramique', name: 'Carbone-céramique', text: 'Deux fois plus légers, ils ne faiblissent presque jamais.', size: 0.88, clamp: 1.12, heat: 1.5, mass: 5.6, ceramic: true },
];

// ================================================================ suspensions
export interface SuspensionPart extends Part {
  /** Fréquence propre (Hz), amortissement (détente), répartition anti-roulis, garde au sol (m), débattement. */
  hz: number;
  zeta: number;
  roll: number;
  lift: number;
  travel: number;
  mass: number;
}
export const SUSPENSIONS: SuspensionPart[] = [
  { id: 'confort', name: 'Confort', text: 'Ressorts souples : elle flotte au-dessus des bosses.', hz: 1.25, zeta: 0.3, roll: 0.75, lift: 0, travel: 1.12, mass: 0 },
  { id: 'route', name: 'Route', text: 'Le bon compromis.', hz: 1.5, zeta: 0.36, roll: 1, lift: 0, travel: 1, mass: 0 },
  { id: 'sport', name: 'Sport', text: 'Plus ferme et plus basse de 15 mm.', hz: 1.85, zeta: 0.42, roll: 1.2, lift: -0.015, travel: 0.92, mass: -2 },
  { id: 'piste', name: 'Combinés filetés piste', text: 'Très raide, 30 mm plus basse : elle ne prend plus de roulis.', hz: 2.5, zeta: 0.5, roll: 1.5, lift: -0.03, travel: 0.8, mass: -6 },
  { id: 'drift', name: 'Drift', text: 'Avant ferme et arrière souple : elle se met en travers et s’y tient.', hz: 2.05, zeta: 0.46, roll: 1.1, lift: -0.02, travel: 0.9, mass: -4 },
  { id: 'air', name: 'Pneumatique pilotée', text: 'Des coussins d’air à la place des ressorts : douceur et hauteur constante.', hz: 1.1, zeta: 0.42, roll: 1.25, lift: 0, travel: 1.1, mass: 14 },
  { id: 'rehausse', name: 'Tout-terrain rehaussée', text: '50 mm de garde au sol en plus et de très grands débattements.', hz: 1.4, zeta: 0.34, roll: 0.8, lift: 0.05, travel: 1.4, mass: 18 },
];

// ================================================================ directions, réservoirs, aides
export interface SteeringPart extends Part {
  /** Braquage maximal (rad), démultiplication relative, assistance. */
  lock: number;
  quick: number;
  assist: number;
}
export const STEERINGS: SteeringPart[] = [
  { id: 'route', name: 'Route', text: 'Deux tours et demi de butée à butée.', lock: 0.56, quick: 1, assist: 1 },
  { id: 'sport', name: 'Directe', text: 'Moins de volant à tourner, plus de sensations.', lock: 0.56, quick: 1.22, assist: 0.85 },
  { id: 'douce', name: 'Légère', text: 'Très assistée : on se gare du bout des doigts.', lock: 0.62, quick: 0.95, assist: 1.5 },
  { id: 'drift', name: 'Grand angle', text: 'Les roues braquent beaucoup plus : indispensable pour rester en travers.', lock: 0.78, quick: 1.3, assist: 1.1 },
];

export interface TankPart extends Part {
  litres: number;
}
export const TANKS: TankPart[] = [
  { id: 't-35', name: '35 litres', text: 'Léger : pour la ville ou la piste.', litres: 35 },
  { id: 't-55', name: '55 litres', text: 'La taille habituelle.', litres: 55 },
  { id: 't-80', name: '80 litres', text: 'Pour traverser le pays.', litres: 80 },
  { id: 't-130', name: '130 litres', text: 'Grand voyageur, gros moteur ou longue piste.', litres: 130 },
];

export interface AidPart extends Part {
  abs: boolean;
  traction?: number;
  stability?: number;
}
export const AIDS: AidPart[] = [
  { id: 'route', name: 'Route', text: 'Antipatinage et correcteur de trajectoire vigilants : la voiture reste sage.', abs: true, traction: 0.1, stability: 0.08 },
  { id: 'sport', name: 'Sport', text: 'Ils laissent glisser un peu avant d’intervenir.', abs: true, traction: 0.18, stability: 0.16 },
  { id: 'piste', name: 'Piste', text: 'Antipatinage très permissif, plus de correcteur.', abs: true, traction: 0.28 },
  { id: 'abs', name: 'ABS seul', text: 'Tout le reste, c’est vous.', abs: true },
  { id: 'aucune', name: 'Aucune', text: 'Pas d’ABS, rien : comme en 1970.', abs: false },
];

/** Force de la récupération quand on lève le pied (m/s²). */
export interface RegenPart extends Part {
  lift: number;
}
export const REGENS: RegenPart[] = [
  { id: 'roue-libre', name: 'Roue libre', text: 'La voiture file quand on lève le pied.', lift: 0.25 },
  { id: 'normale', name: 'Normale', text: 'Comme un frein moteur.', lift: 1.1 },
  { id: 'forte', name: 'Une pédale', text: 'Lever le pied suffit presque toujours pour s’arrêter.', lift: 2.6 },
];

// ================================================================ aérodynamique
export type AeroId = 'origine' | 'aucun' | 'becquet' | 'lèvre' | 'aileron';
export interface AeroPart extends Part {
  id: AeroId;
  /** Appui (m²) et traînée (m²) ajoutés. */
  lift: number;
  drag: number;
  mass: number;
}
export const AEROS: AeroPart[] = [
  { id: 'origine', name: 'D’origine', text: 'Celui dessiné avec la carrosserie.', lift: 0, drag: 0, mass: 0 },
  { id: 'aucun', name: 'Aucun', text: 'Ligne pure.', lift: 0, drag: -0.005, mass: 0 },
  { id: 'lèvre', name: 'Lèvre de coffre', text: 'Discrète, un peu d’appui à l’arrière.', lift: 0.1, drag: 0.008, mass: 1.5 },
  { id: 'becquet', name: 'Becquet de toit', text: 'Au bout du toit, pour les voitures à hayon.', lift: 0.08, drag: 0.004, mass: 2 },
  { id: 'aileron', name: 'Grand aileron', text: 'Il plaque l’arrière au sol à haute vitesse, mais freine un peu en ligne droite.', lift: 0.75, drag: 0.075, mass: 6 },
];

// ================================================================ peinture et intérieur
export type Finish = 'uni' | 'metal' | 'nacre' | 'candy' | 'satin' | 'mat' | 'chrome' | 'camouflage' | 'carbone';
export const FINISHES: { id: Finish; name: string; text: string }[] = [
  { id: 'uni', name: 'Uni', text: 'Couleur franche et vernis brillant.' },
  { id: 'metal', name: 'Métallisé', text: 'Des paillettes d’aluminium qui accrochent le soleil.' },
  { id: 'nacre', name: 'Nacré', text: 'La teinte change avec l’angle de vue.' },
  { id: 'candy', name: 'Laque profonde', text: 'Vernis coloré sur fond métallique.' },
  { id: 'satin', name: 'Satiné', text: 'Reflets adoucis.' },
  { id: 'mat', name: 'Mat', text: 'Aucun reflet.' },
  { id: 'chrome', name: 'Chrome', text: 'Un miroir sur roues.' },
  { id: 'carbone', name: 'Carbone apparent', text: 'La fibre tressée sous un vernis teinté.' },
  { id: 'camouflage', name: 'Camouflage d’essai', text: 'Les spirales noir et blanc des prototypes secrets.' },
];
export const PAINTS: [string, string][] = [
  ['#c8102e', 'Rouge course'], ['#7a0f1c', 'Bordeaux'], ['#ff5a00', 'Orange vif'], ['#f7b500', 'Jaune soleil'], ['#d8e04a', 'Citron acide'], ['#1f8a4c', 'Vert circuit'], ['#0b3d2e', 'Vert anglais'], ['#7c8f6a', 'Vert sauge'],
  ['#00a3a1', 'Turquoise'], ['#7ec8e3', 'Bleu ciel'], ['#0067b1', 'Bleu France'], ['#12225c', 'Bleu nuit'], ['#5b2a86', 'Violet'], ['#c86bb8', 'Rose bonbon'], ['#6b4a2f', 'Cuivre brun'], ['#b08d57', 'Bronze'],
  ['#c9b037', 'Or'], ['#e8e2d2', 'Ivoire'], ['#f4f5f6', 'Blanc'], ['#c3c7cc', 'Argent'], ['#7f858c', 'Gris acier'], ['#4b5056', 'Gris foncé'], ['#8d9a99', 'Gris nardo'], ['#0c0d0f', 'Noir'],
];
export const RIM_COLORS: [string, string][] = [
  ['#c9ccd1', 'Argent'], ['#8b9097', 'Gris acier'], ['#43474d', 'Anthracite'], ['#111214', 'Noir'], ['#b0813c', 'Or'], ['#7d5a34', 'Bronze'], ['#eceef0', 'Blanc'], ['#c01822', 'Rouge'], ['#1f5fbf', 'Bleu'], ['chrome', 'Chrome'],
];
export const CALIPER_COLORS: [string, string][] = [['#c01822', 'Rouge'], ['#e8b400', 'Jaune'], ['#1f5fbf', 'Bleu'], ['#2e9e4f', 'Vert'], ['#e2661a', 'Orange'], ['#d8dade', 'Argent'], ['#15161a', 'Noir']];
export const LEATHERS: [string, string][] = [['#26272b', 'Noir'], ['#5a5e66', 'Gris'], ['#8a4f2c', 'Cognac'], ['#b8996f', 'Sable'], ['#e6ded0', 'Crème'], ['#7a1420', 'Rouge'], ['#1f3557', 'Bleu marine'], ['#24452f', 'Vert forêt'], ['#d8641e', 'Orange']];

export type LedStyle = 'origine' | 'contour' | 'barre' | 'double' | 'anneau' | 'points' | 'virgule' | 'croix';
export const LEDS: [LedStyle, string][] = [['origine', 'D’origine'], ['contour', 'Contour'], ['barre', 'Barre'], ['double', 'Double trait'], ['anneau', 'Anneau'], ['points', 'Points'], ['virgule', 'Virgule'], ['croix', 'Croix']];
export type GrilleStyle = 'origine' | 'nid' | 'barres' | 'lames' | 'maille' | 'plein';
export const GRILLES: [GrilleStyle, string][] = [['origine', 'D’origine'], ['nid', 'Nid d’abeille'], ['barres', 'Barres horizontales'], ['lames', 'Lames verticales'], ['maille', 'Maille fine'], ['plein', 'Pleine']];

export const byId = <T extends { id: string }>(list: readonly T[], id: string): T => list.find((p) => p.id === id) ?? list[0];
