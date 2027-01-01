/*
 * Pièces ajoutées au garage. Elles se posent par-dessus le moteur, la boîte, la batterie et le réservoir choisis dans le même onglet : elles les règlent,
 * elles n'en remplacent aucun. Comme tout le garage, elles sont gratuites et se posent d'un clic. Chacune donne quelque chose et en retire une autre :
 * aucune n'est la meilleure partout.
 */

/** Emplacements : une pièce à la fois dans chacun. */
export type Slot = 'rapports' | 'nombre' | 'passage' | 'reducteur' | 'moteur' | 'traction' | 'capacite' | 'cellules' | 'recharge' | 'reservoir';
/** Onglets du garage où elles se choisissent. */
export type Tab = 'boite' | 'moteur' | 'electrique' | 'batterie' | 'reservoir';
/** Options : chacune se coche à part, dans l'onglet Options du garage. Une voiture n'en a aucune au départ. */
export type Option = 'pilote' | 'regulateur' | 'radar' | 'une-pedale' | 'toit-ouvrant' | 'vitres' | 'insonorisation' | 'tete-haute' | 'temoins';

/** Ce que les pièces changent à la voiture. Les parts valent 1 quand rien ne change, les quantités 0. */
export interface Effects {
  /** Poids (kg), essence non comprise. */
  kg: number;
  /** Poids (kg) par kWh de la batterie d'origine. */
  kgPerKWh: number;
  /** Couple du moteur thermique à bas, moyen et haut régime. */
  low: number;
  mid: number;
  high: number;
  /** Essence brûlée pour la même force. */
  burn: number;
  /** Démultiplication de tous les rapports ; celle du premier, qui s'efface jusqu'au quatrième. */
  ratio: number;
  first: number;
  /** Rapports ajoutés au-dessus du dernier. */
  gears: number;
  /** Durée d'un passage de rapport. */
  shift: number;
  /** Couple des moteurs électriques, et courant demandé pour la même force. */
  drive: number;
  draw: number;
  /** Énergie et puissance de la batterie de traction, vitesse de recharge. */
  cells: number;
  watts: number;
  charge: number;
  /** Réservoir : part gardée, puis litres ajoutés. */
  tank: number;
  litres: number;
}
export const NEUTRAL: Readonly<Effects> = { kg: 0, kgPerKWh: 0, low: 1, mid: 1, high: 1, burn: 1, ratio: 1, first: 1, gears: 0, shift: 1, drive: 1, draw: 1, cells: 1, watts: 1, charge: 1, tank: 1, litres: 0 };
/** Quantités qui s'additionnent ; tout le reste se multiplie. */
const SUMS: readonly (keyof Effects)[] = ['kg', 'kgPerKWh', 'gears', 'litres'];

export interface Part {
  id: string;
  name: string;
  says: string;
  does?: Partial<Effects>;
}
export interface SlotSpec {
  id: Slot;
  tab: Tab;
  name: string;
  note: string;
  /** La première est toujours celle d'origine. */
  parts: readonly Part[];
}

const PER_KWH = 6;
const stock = (says: string): Part => ({ id: 'origine', name: 'Origine', says });

export const SLOTS: readonly SlotSpec[] = [
  {
    id: 'rapports',
    tab: 'boite',
    name: 'Étagement des rapports',
    note: 'accélération ou vitesse',
    parts: [
      stock('Les rapports de la boîte choisie, sans rien changer'),
      { id: 'courts', name: 'Rapports courts', says: 'Départs et reprises plus vifs ; le moteur tourne plus vite, et boit davantage à vitesse stable', does: { ratio: 1.1 } },
      { id: 'longs', name: 'Rapports longs', says: 'Moteur plus calme et plus sobre à vitesse stable ; reprises plus molles', does: { ratio: 0.9 } },
      { id: 'serres', name: 'Rapports serrés', says: 'Course : première longue, derniers rapports rapprochés ; vive une fois lancée, moins au départ', does: { ratio: 1.09, first: 0.84 } },
    ],
  },
  {
    id: 'nombre',
    tab: 'boite',
    name: 'Rapports en plus',
    note: 'pour la route rapide',
    parts: [
      stock('Le nombre de rapports de la boîte choisie'),
      { id: 'un', name: 'Un rapport de plus', says: 'Un rapport long au-dessus du dernier : moins de tours et moins d’essence à vitesse stable', does: { gears: 1, kg: 5 } },
      { id: 'deux', name: 'Deux rapports de plus', says: 'Encore plus calme à grande vitesse ; la boîte est plus lourde', does: { gears: 2, kg: 10 } },
    ],
  },
  {
    id: 'passage',
    tab: 'boite',
    name: 'Passage des rapports',
    note: 'temps sans force aux roues',
    parts: [
      stock('La commande de la boîte choisie'),
      { id: 'rapide', name: 'Commande rapide', says: 'La force revient plus tôt après chaque passage', does: { shift: 0.7, kg: 2 } },
      { id: 'course', name: 'Commande de course', says: 'Presque pas de coupure ; mécanique renforcée, plus lourde', does: { shift: 0.45, kg: 6 } },
    ],
  },
  {
    id: 'reducteur',
    tab: 'boite',
    name: 'Réducteur',
    note: 'l’unique rapport d’une électrique',
    parts: [
      stock('Le réducteur des moteurs choisis'),
      { id: 'court', name: 'Réducteur court', says: 'Plus de force au démarrage ; les moteurs atteignent plus tôt leur régime maximal', does: { ratio: 1.12 } },
      { id: 'long', name: 'Réducteur long', says: 'Plus d’allonge sur la voie rapide ; démarrages moins vifs', does: { ratio: 0.89 } },
    ],
  },
  {
    id: 'moteur',
    tab: 'moteur',
    name: 'Version du moteur',
    note: 'calculateur et arbre à cames',
    parts: [
      stock('Le moteur choisi, avec sa préparation'),
      { id: 'sobre', name: 'Sobre', says: 'Consomme nettement moins ; un peu moins de force partout', does: { low: 0.97, mid: 0.94, high: 0.9, burn: 0.87 } },
      { id: 'couple', name: 'Couple', says: 'Tire fort dès les bas régimes ; s’essouffle plus tôt en haut', does: { low: 1.12, mid: 1.05, high: 0.92, kg: 4 } },
      { id: 'sport', name: 'Sport', says: 'Plus de puissance en haut ; un peu plus d’essence', does: { low: 0.98, mid: 1.05, high: 1.1, burn: 1.06, kg: 3 } },
      { id: 'course', name: 'Course', says: 'Tout se passe en haut du compte-tours ; creux en bas, et il boit', does: { low: 0.9, mid: 1.05, high: 1.17, burn: 1.14, kg: -6 } },
    ],
  },
  {
    id: 'traction',
    tab: 'electrique',
    name: 'Version des moteurs électriques',
    note: 'bobinage et onduleur',
    parts: [
      stock('Les moteurs choisis, sans rien changer'),
      { id: 'sobre', name: 'Sobre', says: 'Moins de pertes, donc plus d’autonomie ; un peu moins de force', does: { drive: 0.94, draw: 0.91 } },
      { id: 'sport', name: 'Sport', says: 'Plus de force à toutes les vitesses ; un peu plus de courant', does: { drive: 1.12, draw: 1.04, kg: 8 } },
      { id: 'course', name: 'Course', says: 'La plus forte poussée, si la batterie peut la fournir ; gourmande', does: { drive: 1.22, draw: 1.1, kg: 15 } },
    ],
  },
  {
    id: 'capacite',
    tab: 'batterie',
    name: 'Taille de la batterie de traction',
    note: 'autonomie contre poids',
    parts: [
      stock('La batterie de traction choisie'),
      { id: 'legere', name: 'Légère', says: 'Moins de modules : voiture allégée, recharge plus courte ; autonomie et puissance en baisse', does: { cells: 0.7, watts: 0.86, kgPerKWh: -0.3 * PER_KWH } },
      { id: 'grande', name: 'Grande', says: 'Un étage de modules en plus : plus loin, plus lourde', does: { cells: 1.2, watts: 1.05, kgPerKWh: 0.2 * PER_KWH } },
      { id: 'voyage', name: 'Grand voyage', says: 'La plus longue autonomie ; le poids se sent en virage, et la recharge dure plus', does: { cells: 1.45, watts: 1.1, kgPerKWh: 0.45 * PER_KWH } },
    ],
  },
  {
    id: 'cellules',
    tab: 'batterie',
    name: 'Cellules',
    note: 'puissance ou énergie',
    parts: [
      stock('Les cellules de la batterie choisie'),
      { id: 'puissance', name: 'Haute puissance', says: 'Donnent plus de courant d’un coup ; gardent un peu moins d’énergie', does: { watts: 1.2, cells: 0.93 } },
      { id: 'denses', name: 'Haute densité', says: 'Plus d’énergie dans le même poids ; donnent moins de courant d’un coup', does: { watts: 0.86, cells: 1.1 } },
    ],
  },
  {
    id: 'recharge',
    tab: 'batterie',
    name: 'Recharge',
    note: 'temps à la borne',
    parts: [
      stock('Le chargeur et le refroidissement d’origine'),
      { id: 'rapide', name: 'Recharge rapide', says: 'Refroidissement par liquide renforcé', does: { charge: 1.5, kg: 7 } },
      { id: 'ultra', name: 'Recharge ultra-rapide', says: 'Haute tension doublée, câbles et pompe plus gros', does: { charge: 2.2, kg: 15 } },
    ],
  },
  {
    id: 'reservoir',
    tab: 'reservoir',
    name: 'Volume du réservoir',
    note: 'autonomie contre poids',
    parts: [
      stock('Le réservoir choisi'),
      { id: 'course', name: 'Poche de course', says: 'Peu d’essence, peu de poids ; pleins plus fréquents', does: { tank: 0.6, kg: -4 } },
      { id: 'appoint', name: 'Réservoir d’appoint', says: 'Un petit réservoir de plus sous le coffre', does: { litres: 20, kg: 4 } },
      { id: 'endurance', name: 'Endurance', says: 'Un grand réservoir de plus : bien moins d’arrêts, et le poids de l’essence en prime', does: { litres: 45, kg: 8 } },
    ],
  },
];
export const slotOf = (id: Slot): SlotSpec => SLOTS.find((s) => s.id === id)!;
export const TABS: readonly Tab[] = ['boite', 'moteur', 'electrique', 'batterie', 'reservoir'];

export const OPTIONS: readonly { id: Option; group: 'Aide à la conduite' | 'Confort' | 'Affichage'; name: string; says: string; kg: number }[] = [
  { id: 'pilote', group: 'Aide à la conduite', name: 'Pilote automatique', says: 'Depuis l’écran de la voiture : touche l’endroit voulu sur la carte, elle y va seule en suivant le code de la route. Freiner ou tourner le volant la rend au conducteur', kg: 9 },
  { id: 'regulateur', group: 'Aide à la conduite', name: 'Régulateur et limiteur', says: 'Tient la vitesse, ou empêche de la dépasser. Touche < (encore < : limiteur, puis arrêt) ou boutons à l’écran ; freiner coupe le régulateur', kg: 1 },
  { id: 'radar', group: 'Aide à la conduite', name: 'Radar 3D et caméra de recul', says: 'Voit tout ce qui entoure la voiture, en volume, sur son écran ; en marche arrière : caméra, lignes de guidage, distances et bips', kg: 4 },
  { id: 'une-pedale', group: 'Aide à la conduite', name: 'Conduite à une pédale', says: 'Lâcher l’accélérateur freine fort et recharge la batterie', kg: 0 },
  { id: 'toit-ouvrant', group: 'Confort', name: 'Toit ouvrant', says: 'Un panneau de verre qui coulisse vers l’arrière, commandé depuis l’écran de la voiture ; il se ferme seul quand il pleut', kg: 19 },
  { id: 'vitres', group: 'Confort', name: 'Vitres électrochromes', says: 'Claires, teintées ou sombres, d’un appui sur l’écran de la voiture', kg: 4 },
  { id: 'insonorisation', group: 'Confort', name: 'Insonorisation renforcée', says: 'Depuis le siège, le moteur, la route et la ville s’entendent nettement moins', kg: 24 },
  { id: 'tete-haute', group: 'Affichage', name: 'Affichage tête haute', says: 'Vitesse, rapport et régulateur projetés devant la route, dans la vue intérieure', kg: 3 },
  { id: 'temoins', group: 'Affichage', name: 'Témoins de passage', says: 'Une rampe de voyants qui dit quand passer le rapport suivant', kg: 1 },
];

// ---------------------------------------------------------------- compatibilités

/** Ce qu'il faut savoir d'une voiture pour dire quelles pièces lui vont. */
export interface CarFacts {
  /** Moteur à essence ou diesel. */
  thermal: boolean;
  /** Batterie de traction et moteurs électriques. */
  electric: boolean;
  /** Prise de charge : une petite hybride n'en a pas. */
  plug: boolean;
  /** Genre de boîte et nombre de rapports avant toute pièce ajoutée. */
  box: string;
  gears: number;
  /** Batterie de traction (kWh) et réservoir (L) d'origine. */
  kWh: number;
  litres: number;
  /** Carrosserie créée au garage, et non le modèle 3D d'origine. */
  made: boolean;
  /** Toit fixe et libre, absent (cabriolet), déjà chargé d'un accessoire, ou impossible à découper. */
  roof: 'ferme' | 'ouvert' | 'charge' | 'impossible';
}
const single = (c: CarFacts): boolean => c.box === 'reducteur' || c.gears < 2;
const MOST = 10;

/** Pourquoi cet emplacement n'existe pas sur cette voiture ; texte vide s'il existe. */
export function whyNot(slot: Slot, c: CarFacts): string {
  switch (slot) {
    case 'rapports':
    case 'nombre':
    case 'passage':
      if (c.box === 'cvt') return 'Boîte à variation continue : elle glisse d’une démultiplication à l’autre sans palier. Il n’y a ni rapports à étager, ni passage à raccourcir.';
      return single(c) ? 'Cette voiture roule sur un seul rapport : il n’y a rien à étager ni à passer. C’est son réducteur qui se règle.' : '';
    case 'reducteur':
      return single(c) && c.box !== 'cvt' ? '' : 'Le réducteur est la pièce des voitures électriques, qui n’ont qu’un rapport. Celle-ci a une vraie boîte.';
    case 'moteur':
      return c.thermal ? '' : 'Voiture 100 % électrique : pas de moteur à essence ni diesel. Ses pièces sont dans les onglets Électrique et Batterie.';
    case 'traction':
      return c.electric ? '' : 'Voiture 100 % thermique : aucun moteur électrique à améliorer. Il en faut une hybride ou une électrique.';
    case 'capacite':
    case 'cellules':
      return c.electric ? '' : 'Voiture 100 % thermique : pas de batterie de traction. Celle de 12 V, qui lance le moteur, se choisit à part.';
    case 'recharge':
      if (!c.electric) return 'Voiture 100 % thermique : rien à recharger à une borne.';
      return c.plug ? '' : 'Petite batterie d’hybride : elle se remplit toute seule en roulant, et n’a pas de prise.';
    case 'reservoir':
      return c.thermal ? '' : 'Voiture 100 % électrique : pas d’essence, donc pas de réservoir. Son énergie est dans la batterie de traction.';
  }
}
/** Même question pour une pièce précise, dans un emplacement qui existe. */
export function whyNotPart(part: Part, c: CarFacts): string {
  const more = part.does?.gears ?? 0;
  return more && c.gears + more > MOST ? `Cette boîte a déjà ${c.gears} rapports : pas la place pour ${more === 1 ? 'un' : 'deux'} de plus.` : '';
}
export function whyNotOption(o: Option, c: CarFacts): string {
  if (o === 'toit-ouvrant' && c.roof !== 'ferme') return c.roof === 'ouvert' ? 'Cette voiture n’a pas de toit fixe : il n’y a rien à ouvrir.' : c.roof === 'charge' ? 'Le toit porte déjà une galerie, une rampe ou des surfs : le panneau ne pourrait pas coulisser.' : 'Le toit de cette carrosserie ne se découpe pas : il faut une voiture créée au garage, avec un toit assez long.';
  if (o === 'vitres' && !c.made) return 'Les vitres de la voiture d’origine sont celles de son modèle 3D : il faut une voiture créée au garage.';
  if (o === 'une-pedale' && !c.electric) return 'Il faut un moteur électrique pour freiner en rechargeant : hybrides et électriques seulement.';
  if (o === 'temoins' && (single(c) || c.box === 'cvt')) return 'Cette voiture n’a pas de rapport à passer.';
  return '';
}

// ---------------------------------------------------------------- choix de chaque voiture

/** Écran central de la voiture : il se choisit à la fabrication, avec les options. */
export type Form = 'horizontal' | 'vertical';
export type Size = 'compact' | 'normal' | 'grand' | 'geant';
export interface Display {
  form: Form;
  size: Size;
}
export const FORMS: readonly { id: Form; name: string; says: string }[] = [
  { id: 'horizontal', name: 'Horizontal', says: 'Les pages du jeu, en largeur' },
  { id: 'vertical', name: 'Vertical', says: 'Les mêmes pages en haut, et dessous la carte et les options toujours visibles' },
];
/** Diagonale en pouces, et taille par rapport à l'écran d'origine. */
export const SIZES: readonly { id: Size; name: string; inches: Record<Form, number>; k: number }[] = [
  { id: 'compact', name: 'Compact', inches: { horizontal: 12, vertical: 12 }, k: 0.8 },
  { id: 'normal', name: 'Normal', inches: { horizontal: 15, vertical: 15 }, k: 1 },
  { id: 'grand', name: 'Grand', inches: { horizontal: 17, vertical: 17 }, k: 1.14 },
  { id: 'geant', name: 'Géant', inches: { horizontal: 20, vertical: 19 }, k: 1.3 },
];
export const STOCK_DISPLAY: Readonly<Display> = { form: 'horizontal', size: 'normal' };

/** Pièces et options d'une voiture ; ce qui manque est d'origine. */
export interface Sheet {
  parts: Partial<Record<Slot, string>>;
  options: Option[];
  display?: Display;
}
const KEY = 'driftlab-pieces';
/** Une fiche enregistrée ne garde que ce qui existe encore : une pièce inconnue redevient celle d'origine. */
export function clean(q: unknown): Sheet {
  const { parts, options, display } = (typeof q === 'object' && q !== null ? q : {}) as { parts?: Record<string, unknown>; options?: unknown; display?: Partial<Display> };
  const s: Sheet = { parts: {}, options: Array.isArray(options) ? OPTIONS.filter((o) => options.includes(o.id)).map((o) => o.id) : [] };
  for (const { id, parts: list } of SLOTS) {
    const p = list.findIndex((x) => x.id === parts?.[id]);
    if (p > 0) s.parts[id] = list[p].id;
  }
  const form = FORMS.find((f) => f.id === display?.form)?.id ?? STOCK_DISPLAY.form;
  const size = SIZES.find((f) => f.id === display?.size)?.id ?? STOCK_DISPLAY.size;
  if (form !== STOCK_DISPLAY.form || size !== STOCK_DISPLAY.size) s.display = { form, size };
  return s;
}
const read = (): Record<string, Sheet> => {
  try {
    const q = (JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(q).map(([id, x]) => [id, clean(x)]));
  } catch {
    return {}; // stockage refusé ou abîmé : toutes les voitures d'origine
  }
};
let kept: Record<string, Sheet> | null = null;
const all = (): Record<string, Sheet> => (kept ??= read());
export const sheetOf = (car: string): Sheet => all()[car] ?? { parts: {}, options: [] };
function keep(car: string, s: Sheet): Sheet {
  // ce qu'un autre onglet du navigateur a enregistré entre-temps n'est pas perdu
  const list = (kept = { ...kept, ...read() });
  if (s.options.length || s.display || Object.keys(s.parts).length) list[car] = s;
  else delete list[car];
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // navigation privée : le choix dure le temps de la partie
  }
  return s;
}
export const keepPart = (car: string, slot: Slot, part: string): Sheet => keep(car, clean({ ...sheetOf(car), parts: { ...sheetOf(car).parts, [slot]: part } }));
export const keepOption = (car: string, o: Option, on: boolean): Sheet => keep(car, clean({ ...sheetOf(car), options: on ? [...sheetOf(car).options, o] : sheetOf(car).options.filter((x) => x !== o) }));
export const displayOf = (car: string): Display => sheetOf(car).display ?? STOCK_DISPLAY;
export const keepDisplay = (car: string, d: Partial<Display>): Sheet => keep(car, clean({ ...sheetOf(car), display: { ...displayOf(car), ...d } }));
/** Tout remettre d'origine dans ces emplacements. */
export const bare = (car: string, slots: readonly Slot[]): Sheet => keep(car, clean({ ...sheetOf(car), parts: Object.fromEntries(Object.entries(sheetOf(car).parts).filter(([k]) => !slots.includes(k as Slot))) }));

/** Pièce posée à cet emplacement, et celle que la voiture ne peut pas porter : gardée de côté, elle revient si la voiture redevient compatible. */
export function partOf(s: Sheet, slot: Slot, c: CarFacts): { part: Part; aside: Part | null } {
  const list = slotOf(slot).parts;
  const wanted = list.find((p) => p.id === s.parts[slot]) ?? list[0];
  return wanted === list[0] || (!whyNot(slot, c) && !whyNotPart(wanted, c)) ? { part: wanted, aside: null } : { part: list[0], aside: wanted };
}
export const hasOption = (s: Sheet, o: Option, c: CarFacts): boolean => s.options.includes(o) && !whyNotOption(o, c);

/** Effet de toutes les pièces posées, options comprises. */
export function total(s: Sheet, c: CarFacts): Effects {
  const e: Effects = { ...NEUTRAL };
  for (const { id } of SLOTS) for (const [k, x] of Object.entries(partOf(s, id, c).part.does ?? {}) as [keyof Effects, number][]) e[k] = SUMS.includes(k) ? e[k] + x : e[k] * x;
  for (const o of OPTIONS) if (hasOption(s, o.id, c)) e.kg += o.kg;
  return e;
}
/** Poids total ajouté (kg), batterie comprise, sans l'essence. */
export const weightOf = (e: Effects, c: CarFacts): number => e.kg + e.kgPerKWh * (c.electric ? c.kWh : 0);
/** Contenance du réservoir (L) avec ses pièces. */
export const tankOf = (e: Effects, litres: number): number => Math.round(litres * e.tank + e.litres);

// ---------------------------------------------------------------- ce que le garage en dit

const fr = (x: number, digits = 0): string => x.toLocaleString('fr-FR', { maximumFractionDigits: digits });
const signed = (x: number, digits = 0): string => `${x > 0 ? '+' : '−'}${fr(Math.abs(x), digits)}`;
const pct = (k: number): string => `${signed(Math.round((k - 1) * 100))} %`;

/** Chiffres d'une pièce, tirés de ses effets : d'abord l'essentiel, puis le détail. */
export function figures(part: Part, c: CarFacts): string[] {
  const e: Effects = { ...NEUTRAL, ...part.does };
  const out: string[] = [];
  if (e.gears) out.push(`${c.gears + e.gears} rapports`);
  if (e.ratio !== 1) out.push(`${pct(e.ratio)} de force`);
  if (e.first !== 1) out.push(`1re ${pct(e.first)}`);
  if (e.shift !== 1) out.push(`${pct(e.shift)} de temps`);
  if (e.high !== 1) out.push(`${pct(e.high)} en haut`, `${pct(e.low)} en bas`);
  if (e.burn !== 1) out.push(`${pct(e.burn)} d’essence`);
  if (e.drive !== 1) out.push(`${pct(e.drive)} de force`);
  if (e.draw !== 1) out.push(`${pct(e.draw)} de courant`);
  if (e.cells !== 1) out.push(c.kWh ? `${fr(c.kWh * e.cells, c.kWh < 10 ? 1 : 0)} kWh` : `${pct(e.cells)} d’énergie`);
  if (e.watts !== 1) out.push(`${pct(e.watts)} de puissance`);
  if (e.charge !== 1) out.push(`recharge × ${fr(e.charge, 1)}`);
  if (e.tank !== 1 || e.litres) out.push(`${tankOf(e, c.litres)} L`);
  const kg = weightOf(e, c);
  if (Math.abs(kg) >= 0.5) out.push(`${signed(kg)} kg`);
  return out;
}
