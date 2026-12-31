// Description purement "données" d'un véhicule : tout ce qui est physique est ici, rien n'est codé en dur dans le simulateur.

import type { BodyPlan } from '../sim/bodyPlan';
import type { FuelSpec } from '../sim/fuel';

/** Disposition des cylindres : elle fixe la forme du bloc et du vilebrequin ; la physique des gaz est la même pour chacun. */
export interface EngineLayout {
  kind: 'ligne' | 'v' | 'plat' | 'w';
  /** Axe de chaque cylindre (° depuis la verticale, + vers la gauche de la voiture). */
  axis: number[];
  /** Place de chaque cylindre le long du vilebrequin (0 = avant du moteur), en nombre d'entraxes. */
  row: number[];
}

/** Turbo ou compresseur mécanique. */
export interface BoostSpec {
  kind: 'turbo' | 'compresseur';
  count: number; // nombre de turbos (en parallèle)
  maxRatio: number; // pression visée / pression atmosphérique
  /** Au-dessus de ce régime (tr/min), le calculateur réduit la pression de cette part. */
  taper: number;
  taperFrom: number;
  wheel: number; // m, rayon de la roue de compresseur
  flow: number; // turbo : kg/s maximal par roue à 420 m/s ; compresseur : m³ par tour
  inertia: number; // kg·m² par arbre
  maxU: number; // m/s, vitesse limite en bout de pale
  turbineArea: number; // m², section de l'ensemble des turbines
  gate: number; // section de la soupape de décharge grande ouverte / section des turbines
  /** Turbine à géométrie variable : les ailettes s'ouvrent, tous les gaz passent toujours par la roue (diesel). */
  vanes?: boolean;
  etaT: number;
  cooler: number; // efficacité de l'échangeur (0..1)
  volume: number; // m³ entre compresseur et papillon
  ratio: number; // compresseur : tours de rotor par tour de vilebrequin
}

/** Moteur diesel : injection directe à très haute pression dans l'air que la compression a rendu brûlant. */
export interface DieselSpec {
  /** Gazole injecté par cylindre et par cycle à pleine charge (kg), selon le régime. */
  fuelMap: [number, number][];
  /** Début d'injection (° avant PMH) selon le régime. */
  timing: [number, number][];
  /** Richesse à ne pas dépasser, sinon il fume (air / carburant relatif). */
  smokeLambda: number;
  /** Temps de mélange du jet avec l'air (s) à 1 000 bar : c'est lui qui limite la vitesse de combustion. */
  mixing: number;
  /** Énergie déposée par injection pilote avant la principale (part de la quantité). */
  pilot: number;
}

export interface EngineSpec {
  cylinders: number;
  /** Absent : moteur à essence en ligne et atmosphérique. */
  layout?: EngineLayout;
  boost?: BoostSpec;
  diesel?: DieselSpec;
  bore: number; // m
  stroke: number; // m
  rodLength: number; // m (entraxe bielle)
  reciprocatingMass: number; // kg par cylindre (piston + segments + 1/3 bielle)
  compressionRatio: number;
  inertia: number; // kg·m² (vilebrequin + volant moteur + plateau d'embrayage)
  torqueCurve: [number, number][]; // [tr/min, N·m] couple net pleine charge
  idleRpm: number;
  limiterRpm: number;
  limiterHysteresis: number;
  stallRpm: number;
  starterCutoffRpm: number; // régime au-delà duquel le lanceur se désaccouple (roue libre)
  /** Régime au-dessus duquel le moteur est considéré démarré (se maintient seul). */
  startedRpm: number;
  friction: [number, number, number]; // N·m = c0 + c1·rpm + c2·rpm²
  firingOrder: number[]; // ex. [1,3,4,2]
  thermo: EngineThermoSpec;
}

/** Paramètres du modèle thermodynamique (aucune courbe de couple : le couple résulte de la pression dans les cylindres). */
export interface ValveSpec {
  count: number;
  diameter: number; // m
  maxLift: number; // m
  open: number; // ° de cycle depuis le PMH d'allumage (0..720)
  close: number;
  cd: number; // coefficient de décharge
}

export interface InjectionSpec {
  pressure: number; // Pa, relative (régulateur)
  staticFlow: number; // kg/s d'un injecteur ouvert à cette pression
  pumpFlow: number; // m³/s à vide sous 12,5 V
  pumpStall: number; // Pa, pression qui arrête la pompe sous 12,5 V
  compliance: number; // m³/Pa, souplesse de la conduite et de l'amortisseur de rampe
  density: number; // kg/m³
  /** Injection directe : le carburant entre dans le cylindre, pas dans le conduit ; en s'évaporant il refroidit l'air. */
  direct?: boolean;
}

export interface EngineThermoSpec {
  intakeValve: ValveSpec;
  exhaustValve: ValveSpec;
  /** Arbre à cames d'admission à calage variable : retard (° de cycle) à faible charge, pour ne pas ravaler les gaz brûlés au ralenti. */
  camShift?: number;
  runner: { length: number; area: number; portVolume: number; lossCoeff: number };
  plenumVolume: number; // m³
  throttle: { bore: number; cd: number; minAngleDeg: number; pedalExponent: number; leakArea: number; iacMaxArea: number };
  exhaust: { plenumVolume: number; mufflerArea: number };
  /** `turbulence` = vitesse des tourbillons / vitesse moyenne du piston ; `octane` = résistance au cliquetis ; aucune durée de combustion n'est donnée. */
  combustion: { efficiency: number; wallTemp: number; lambdaWot: number; heatTransfer: number; turbulence: number; octane: number };
  injection: InjectionSpec;
  /** Frottement segments + jupe : effort constant (N), part de la poussée latérale, terme visqueux (N·s/m). */
  pistonFriction: { ring: number; side: number; viscous: number };
  /** Avance à l'allumage pleine charge (° avant PMH) en fonction du régime, + gain à charge partielle (mélange moins dense, combustion plus lente). */
  spark: { map: [number, number][]; lightLoadGain: number };
}

/** Famille de boîte : elle décide de la façon dont le couple passe d'un rapport à l'autre. */
export type GearboxKind = 'manuelle' | 'sequentielle' | 'double' | 'automatique' | 'cvt' | 'reducteur';

export interface GearboxSpec {
  /** Absent : boîte manuelle. */
  kind?: GearboxKind;
  /** Convertisseur de couple hydraulique (boîte automatique) : multiplication à l'arrêt et capacité (N·m par (rad/s)²). */
  converter?: { stall: number; capacity: number };
  /** Variation continue : rapport le plus court et le plus long. */
  span?: [number, number];
  /** Étage d'entrée à prise constante : [dents du pignon de l'arbre primaire, dents du pignon du contre-arbre] (rapport 1 : 28/28). */
  inputStage: [number, number];
  /** Boîte à 3 arbres (primaire et secondaire alignés, contre-arbre décalé) : [dents du pignon du contre-arbre, dents du pignon de l'arbre secondaire] ; rapport = secondaire / contre-arbre. */
  forwardPairs: [number, number][];
  /** Marche arrière : [pignon d'entrée, pignon intermédiaire, pignon de sortie]. */
  reverse: [number, number, number];
  /** Pont : [dents du pignon d'attaque, dents de la couronne]. */
  finalDrive: [number, number];
  inputInertia: number; // arbre primaire + disque
  propInertia: number; // arbre de transmission + pignon d'attaque
  efficiency: number;
  shiftTime: number; // s (temps de synchronisation)
}

export interface ClutchSpec {
  maxTorque: number; // N·m
  biteStart: number; // course de pédale où l'embrayage commence à patiner (0..1)
  biteEnd: number; // course où il est complètement débrayé
}

/** Qui entraîne quoi : part du couple mécanique envoyée à l'avant (1 = traction, 0 = propulsion) et verrouillage entre les deux ponts. */
export interface DriveSpec {
  front: number;
  /** Couple maximal que l'embrayage central peut faire passer d'un pont à l'autre (N·m), et sa progressivité (N·m par rad/s d'écart). */
  lock: number;
  gain: number;
}

export type MotorKind = 'aimants' | 'asynchrone' | 'axial';
/** Où le moteur électrique est monté : bout de vilebrequin, entrée de boîte, pont avant, pont arrière. */
export type MotorPlace = 'vilebrequin' | 'boite' | 'avant' | 'arriere';

export interface MotorSpec {
  place: MotorPlace;
  /** 2 : un moteur par roue, couples indépendants. */
  count: 1 | 2;
  kind: MotorKind;
  torque: number; // N·m par moteur, sur l'arbre du rotor
  power: number; // W par moteur
  maxRpm: number;
  ratio: number; // tours de rotor par tour de roue (ou de vilebrequin / d'arbre primaire)
  inertia: number; // kg·m² par rotor
  mass: number; // kg par moteur, réducteur et onduleur compris
}

export type Chemistry = 'NMC' | 'LFP' | 'solide' | 'NiMH' | 'supercondensateur';

/** Batterie haute tension : elle alimente les moteurs électriques. */
export interface HvBatterySpec {
  chemistry: Chemistry;
  kWh: number;
  volts: number; // tension nominale
  power: number; // W, décharge maximale
  charge: number; // W, charge maximale (freinage récupératif, borne)
  mass: number;
}

export interface ElectricSpec {
  motors: MotorSpec[];
  battery: HvBatterySpec;
  /** Décélération pied levé (m/s²) obtenue par la récupération. */
  lift: number;
  /** Le moteur thermique n'est relié à aucune roue : il ne fait que produire du courant. */
  series?: boolean;
}

export interface DiffSpec {
  /** Diamètre des demi-arbres (m) : plus gros pour un moteur coupleux. */
  shaft?: number;
  type: 'open' | 'lsd';
  preload: number; // N·m
  powerRamp: number; // fraction du couple d'entrée verrouillée en accélération
  coastRamp: number;
}

/** Direction à crémaillère avec assistance électrique. Longueurs en m, dans le repère du coin (x avant, y haut, s vers l'extérieur). */
export interface SteeringSpec {
  /** Braquage moyen des roues avec la crémaillère en butée (rad). */
  maxAngle: number;
  /** Angle de chasse du pivot (rad) : le point de contact traîne derrière l'axe, la roue se recentre seule. */
  caster: number;
  /** Rotule extérieure depuis l'axe du pivot, à hauteur de moyeu : [avance, hauteur, écart vers l'extérieur]. */
  arm: [number, number, number];
  /** Demi-écart des rotules intérieures et décalage de hauteur par rapport aux rotules extérieures. */
  innerHalf: number;
  innerDrop: number;
  /** Crémaillère en avant (+) ou en retrait (−) des rotules extérieures : règle l'écart d'angle entre les deux roues en virage. */
  innerSet: number;
  pinionRadius: number;
  rackTravel: number; // course de chaque côté
  rackMass: number;
  rackFriction: number; // N
  rackDamping: number; // N·s/m
  wheelYawInertia: number; // kg·m² autour du pivot (par roue)
  wheelInertia: number; // volant (kg·m²)
  torsionBar: number; // N·m/rad
  columnDamping: number;
  columnFriction: number;
  assistGain: number; // couple d'assistance / couple de torsion, à l'arrêt
  assistFade: number; // m/s
  assistMax: number; // N à la crémaillère
  rodBuckle: number; // N, flambage de la biellette
  rodPull: number; // N, arrachement de la rotule
}

export interface TireSpec {
  radius: number; // rayon à vide (m)
  width: number; // m
  aspect: number; // % (flanc)
  rimDiameter: number; // pouces (diamètre nominal)
  rimWidth: number; // m (largeur de jante)
  mu0: number; // adhérence pic à Fz0
  fz0: number; // charge de référence (N)
  loadSensitivity: number; // perte relative de μ pour +100 % de charge
  kappaPeak: number; // glissement longitudinal au pic
  alphaPeak: number; // dérive au pic (rad)
  relaxLength: number; // m
  vertStiffness: number; // N/m
  vertDamping: number; // N·s/m
  rollingResistance: number; // coefficient
  wheelInertia: number; // kg·m² (roue + pneu + disque + demi-arbre)
  unsprungMass: number; // kg par coin
  /** Absent : gomme sport de la voiture d'origine. */
  compound?: Compound;
}

/** Gomme et sculptures : ce qui distingue un pneu pluie d'un pneu de course à dimensions égales. */
export interface Compound {
  /** Adhérence relative selon la température de surface (°C). */
  temps: [number, number][];
  wear: number; // usure relative
  grooves: number; // eau évacuée par les sculptures : 0 = lisse, 1 = route
  wet: number; // adhérence relative sur un film d'eau
  loose: number; // adhérence relative sur terre, herbe, sable et gravier
}

/** Frein d'une roue : disque ventilé + étrier à pistons hydrauliques. */
export interface BrakeSpec {
  discRadius: number; // m, rayon extérieur du disque
  padEffRadius: number; // m, rayon effectif de la garniture (centre de pression)
  pistonArea: number; // m², surface de pistons de CHAQUE côté du disque (force de serrage = pression × surface)
  padArea: number; // m²
  padThickness: number; // m, garniture neuve
  discThermalMass: number; // J/K (masse du disque × chaleur massique)
  padThermalMass: number; // J/K, pour l'ensemble des garnitures de la roue
  coolingArea: number; // m², surface d'échange du disque (faces + ailettes)
}

/** Circuit hydraulique, servofrein et frein à main. */
export interface BrakeSystemSpec {
  masterBore: number; // m, alésage du maître-cylindre (un par circuit)
  pedalRatio: number; // démultiplication de la pédale
  maxPedalForce: number; // N, effort maximal du conducteur
  boosterGain: number; // surcroît d'assistance avec le vide plein (pression = effort × rapport × (1 + gain × vide))
  boosterVacuumVolume: number; // nombre d'appuis pleins que l'accumulateur de vide fournit moteur coupé
  biasFront: number; // 0..1, répartition par palonnier (0,5 = pressions égales)
  lineLagApply: number; // s, constante de temps (compliance des flexibles, inertie du fluide)
  lineLagRelease: number; // s
  handbrake: { maxTorque: number }; // N·m par roue arrière à la tension maximale du câble
  absDefault: boolean;
  absSlipRelease: number; // glissement au-delà duquel l'ABS relâche
  absSlipApply: number; // en dessous, il ré-applique
  absReleaseRate: number; // Pa/s, vitesse de baisse de pression par l'électrovanne d'échappement
  absApplyRate: number; // Pa/s, vitesse de remontée (admission, plus lente)
  /** ABS moderne : les deux roues arrière reçoivent la même pression, celle de la roue qui adhère le moins (la voiture reste droite). */
  selectLow?: boolean;
  /** Seuils de glissement propres à l'essieu arrière [relâche, ré-applique] : plus bas, il garde sa tenue latérale. */
  absRear?: [number, number];
}

export interface AxleSpec {
  trackHalf: number; // m
  wheelRate: number; // N/m, raideur ressort ramenée à la roue
  damperBump: number; // N·s/m à la roue (compression)
  damperRebound: number; // N·s/m à la roue (détente)
  antiRoll: number; // N/m (raideur de barre anti-roulis ramenée à la roue)
  bumpTravel: number; // m, début de butée de compression
  droopTravel: number; // m, début de butée de détente
  staticCamber: number; // rad
  toeIn: number; // rad
  steered: boolean;
  driven: boolean;
  tire: TireSpec;
  brake: BrakeSpec;
}

/** Points durs d'une suspension à double triangle, relatifs au centre de roue : [Δs latéral vers l'extérieur, Δy vertical]. */
export interface SusHardpoints {
  lowerBall: [number, number];
  upperBall: [number, number];
  lowerInner: [number, number];
  upperInner: [number, number];
  springTop: [number, number];
  springArmT: number; // position de l'ancrage bas du ressort sur le triangle inférieur (0 = pivot, 1 = rotule)
}

/** Circuit électrique : batterie plomb 12 V, démarreur, alternateur, consommateurs. */
export interface ElectricalSpec {
  battery: { capacityAh: number; ocvEmpty: number; ocvSpan: number; rIntFull: number; rIntEmptyExtra: number };
  starter: {
    motorR: number; // Ω, résistance de l'induit + câbles
    kt: number; // N·m/A = V·s/rad (constante de couple = de force contre-électromotrice)
    ratio: number; // couronne de volant / pignon
    solenoidDropV: number; // le contacteur retombe sous cette tension en charge
    solenoidPullV: number; // il ne colle qu'au-dessus de cette tension à vide
    releaseTime: number; // s, temps de retombée avant un nouveau collage (le « clic »)
  };
  alternator: { ratio: number; maxA: number; cutInRpm: number; fullRpm: number; regulatedV: number; efficiency: number };
  loads: { ignitionA: number; pumpA: number; runningA: number; headlightsA: number; brakeLightsA: number };
  ecuMinV: number; // sous cette tension le calculateur décroche (coupure d'injection et d'allumage)
}

/** Où sont posés les organes (repère châssis) : la même place sert au calcul des masses et au dessin. */
export interface PowerLayout {
  /** Moteur en long devant avec arbre de transmission, en long au centre avec boîte-pont, ou en travers devant. */
  kind: 'long' | 'central' | 'transversal' | 'aucun';
  crank: [number, number, number];
  /** Entraxe des cylindres et longueur du bloc (m). */
  pitch: number;
  length: number;
  /** Volant moteur : abscisse (moteur en long) ou écart à gauche de l'axe (moteur en travers). */
  flywheel: number;
  /** Taille du volant moteur, de l'embrayage et de la cloche (1 = 34 cm de diamètre) : petits sur une supercar au moteur posé bas. */
  bell?: number;
  /** Hauteur des ponts avant et arrière. */
  diffF: number;
  diffR: number;
  /** Batterie haute tension : centre et dimensions. */
  hv: { at: [number, number, number]; size: [number, number, number]; floor: boolean } | null;
  aux: [number, number, number];
}

export interface CarSpec {
  name: string;
  mass: number; // masse totale (kg)
  cgHeight: number; // m au-dessus du sol
  wheelbase: number;
  frontWeight: number; // fraction de masse sur l'essieu avant
  inertia: { roll: number; yaw: number; pitch: number }; // masse suspendue, kg·m²
  length: number;
  width: number;
  height: number;
  engine: EngineSpec;
  gearbox: GearboxSpec;
  clutch: ClutchSpec;
  diff: DiffSpec;
  front: AxleSpec;
  rear: AxleSpec;
  sus: SusHardpoints;
  steering: SteeringSpec;
  brakeSystem: BrakeSystemSpec;
  fuel: FuelSpec;
  electrical: ElectricalSpec;
  /** Absent : propulsion mécanique. */
  drive?: DriveSpec;
  electric?: ElectricSpec;
  /** false : voiture tout électrique, sans moteur thermique. */
  thermal?: boolean;
  /** Antipatinage : glissement toléré des roues motrices (0,1 = route, 0,25 = sport) ; absent : aucun. */
  traction?: number;
  /** Correcteur de trajectoire : écart de lacet toléré avant de freiner une roue (rad/s) ; absent : aucun. */
  stability?: number;
  layout?: PowerLayout;
  /** Carrosserie : peau, portières, structure ; absent : le coupé d'origine. */
  plan?: BodyPlan;
  /** Enveloppe de collision du châssis dans le repère CG (m). */
  hull: { front: number; rear: number; halfWidth: number };
  /** Pression ajoutée aux quatre pneus (bar, à froid). */
  tirePressure?: number;
  /** Protoxyde d'azote : contenu des bouteilles et part d'air équivalente ajoutée à chaque cylindrée. */
  nitro?: { kg: number; shot: number };
  /** Amortisseurs pilotés : leur fermeté suit le mode de conduite. */
  activeDampers?: boolean;
  aero: { cdA: number; clA: number; rho: number };
}
