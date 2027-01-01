import type { TouchSteer } from '../input/touch';
import type { Rhythm } from '../render/pace';
import type { Hour, WeatherName } from '../render/weather';
import { EDITIONS, PLAY } from './edition';
import { DEVICES, LEAN, THRIFT, deviceOf, type Level, type Thrift } from './lean';
import { qualities } from './qualityPicker';

/** Réglages du jeu : gardés dans le navigateur, appliqués aussitôt. */
export interface Settings {
  /** Préréglage choisi ; « perso » dès qu'une ligne d'image est changée à la main. */
  quality: 'auto' | 'mini' | 'basse' | 'moyenne' | 'haute' | 'ultra' | 'perso' | Level;
  /** Version optimisée : sa qualité, gardée aussi quand une ligne est changée à la main. */
  lean: Level;
  /** Netteté : part de la définition de l'écran (0,5 à 1). */
  sharpness: number;
  /** Textures : 0 simples, 1 moyennes, 2 fines, 3 très fines (définition des images, relief, richesse des sols et des murs). */
  textures: 0 | 1 | 2 | 3;
  /** Si l'image ralentit, le lointain, les reflets et la circulation s'allègent d'eux-mêmes ; la définition, seulement en qualité minimale ou basse, sur mobile et sur les petites cartes. */
  steady: boolean;
  /** Cadence : régulière, ou toutes les images que l'écran accepte. */
  pace: Rhythm;
  /** 0 sans, 1 simples, 2 douces (bord plus flou loin de l'objet), 3 très douces. */
  shadows: 0 | 1 | 2 | 3;
  /** Distance d'affichage de la ville (m) et densité des détails (0 à 2). */
  distance: number;
  details: 0 | 1 | 2;
  /** Voitures en circulation : 0 aucune, 1 peu, 2 normale, 3 dense. */
  traffic: 0 | 1 | 2 | 3;
  minimap: boolean;
  /** Rétroviseurs calculés en vue intérieure. */
  mirrors: boolean;
  /** Occlusion ambiante (creux et contacts assombris) : 0 sans, 1 légère, 2 fine. */
  ao: 0 | 1 | 2;
  /** Éclat autour des lumières vives. */
  bloom: boolean;
  /** Bords : 0 bruts, 1 lissage rapide, 2 plusieurs mesures par pixel. */
  edges: 0 | 1 | 2;
  /** Reflets : 0 ciel seul, 1 la rue sur la carrosserie, 2 aussi dans la route mouillée et la mer. */
  reflections: 0 | 1 | 2;
  /** Brume, rayons de lumière et nuages : 0 simples, 1 en volume, 2 fins. */
  volumes: 0 | 1 | 2;
  /** Particules calculées par la carte graphique : bien plus nombreuses, elles rebondissent. */
  gpuParticles: boolean;
  /** Retours visuels. */
  arrows: boolean;
  labels: boolean;
  engineWindow: boolean;
  /** Temps qu'il fait, et heure. */
  weather: WeatherName | 'variable';
  hour: Hour | 'nuit';
  smoke: number;
  sparks: boolean;
  shake: boolean;
  studio: boolean;
  /** Pièces du moteur : ralenties pour être lisibles, ou à leur vraie vitesse. */
  slowParts: boolean;
  /** Ralenti automatique pendant les essais de choc. */
  crashSlow: boolean;
  volume: number;
  engineSound: number;
  effectSound: number;
  citySound: number;
  steerSpeed: number;
  /** Commandes à l'écran : façon de tourner. */
  touchSteer: TouchSteer;
  /** Version General et mobile : compteur de dérapage. */
  drift: boolean;
}

export const DEFAULTS: Settings = {
  quality: 'auto',
  lean: 'moyen',
  sharpness: 1,
  textures: 2,
  steady: true,
  pace: 'auto',
  shadows: 2,
  distance: 1400,
  details: 2,
  traffic: 2,
  minimap: true,
  mirrors: true,
  ao: 2,
  bloom: true,
  edges: 2,
  reflections: 2,
  volumes: 1,
  gpuParticles: true,
  arrows: true,
  labels: true,
  engineWindow: true,
  weather: 'clair',
  hour: 'jour',
  smoke: 1,
  sparks: true,
  shake: true,
  studio: true,
  slowParts: true,
  crashSlow: true,
  volume: 0.7,
  engineSound: 1,
  effectSound: 1,
  citySound: 1,
  steerSpeed: 1,
  touchSteer: 'fleches',
  drift: true,
};

type Preset = Pick<Settings, 'sharpness' | 'textures' | 'shadows' | 'distance' | 'details' | 'mirrors' | 'ao' | 'bloom' | 'edges' | 'reflections' | 'volumes' | 'gpuParticles'>;
export const PRESETS: Record<'mini' | 'basse' | 'moyenne' | 'haute' | 'ultra', Preset> = {
  mini: { sharpness: 1, textures: 0, shadows: 0, distance: 400, details: 0, mirrors: false, ao: 0, bloom: false, edges: 1, reflections: 0, volumes: 0, gpuParticles: false },
  basse: { sharpness: 1, textures: 0, shadows: 0, distance: 500, details: 0, mirrors: false, ao: 0, bloom: false, edges: 1, reflections: 0, volumes: 0, gpuParticles: false },
  moyenne: { sharpness: 1, textures: 1, shadows: 1, distance: 900, details: 1, mirrors: true, ao: 1, bloom: true, edges: 1, reflections: 1, volumes: 0, gpuParticles: false },
  haute: { sharpness: 1, textures: 2, shadows: 2, distance: 1400, details: 2, mirrors: true, ao: 2, bloom: true, edges: 2, reflections: 2, volumes: 1, gpuParticles: true },
  ultra: { sharpness: 1, textures: 3, shadows: 3, distance: 2600, details: 2, mirrors: true, ao: 2, bloom: true, edges: 2, reflections: 2, volumes: 2, gpuParticles: true },
};
export type PresetName = keyof typeof PRESETS;
/** Les trois qualités de la version optimisée. « Haut » est la qualité Basse, ligne pour ligne. */
export const LEAN_PRESETS: Record<Level, Preset & Pick<Settings, 'traffic'>> = {
  bas: { ...PRESETS.mini, traffic: 0 },
  moyen: { ...PRESETS.mini, traffic: 1 },
  haut: { ...PRESETS.basse, traffic: 2 },
};
/** Sur un téléphone ou une tablette, pas plus de circulation au départ que dans la version mobile. */
const leanPreset = (l: Level): Partial<Settings> => ({ ...LEAN_PRESETS[l], ...(PLAY.touch ? { traffic: Math.min(LEAN_PRESETS[l].traffic, PLAY.edition === 'tablette' ? 1 : 0) as 0 | 1 } : {}), quality: l, lean: l });
/** Ce que la version optimisée épargne en plus ; `null` dans les autres versions. */
export const thrift = (s: Settings): Thrift | null => (LEAN.on ? THRIFT[s.lean] : null);

/** Préréglage que la qualité automatique prend au départ, d'après la carte graphique lue par le navigateur. */
let base: PresetName = 'moyenne';
export function setBase(tier: 0 | 1 | 2): PresetName {
  return (base = (['basse', 'moyenne', 'haute'] as const)[tier]);
}

/**
 * Nombre de pixels envoyés à l'écran, au plus (en millions), pour les écrans très denses. Un écran 1080p en compte 2,1 et un 1440p 3,7. Au-delà (4K,
 * Retina), l'image garde au moins un pixel par pixel de page.
 */
const PIXELS: Record<Exclude<Settings['quality'], Level>, number> = { auto: 2.4, mini: 2.1, basse: 2.1, moyenne: 2.4, haute: 3.8, ultra: 8.4, perso: 8.4 };
/**
 * Nombre de pixels vraiment calculés, au plus (en millions) ; la dernière passe agrandit ensuite l'image à la taille de l'écran. Sans cette limite, la même
 * qualité demandait deux fois plus de travail à un écran 1440p qu'à un 1080p, et quatre fois plus à un 4K : une tour ramait là où un portable passait.
 */
const WORK: Record<PresetName, number> = { mini: 1.1, basse: 2.1, moyenne: 2.6, haute: 6, ultra: 99 };
/** Pixels de l'image finale par pixel de page. Seules les deux premières qualités de la version optimisée descendent sous un : le navigateur agrandit le reste. */
export function density(s: Settings): number {
  const lean = thrift(s);
  const area = Math.max(window.innerWidth * window.innerHeight, 1);
  const r = Math.sqrt(((lean ? lean.pixels : PIXELS[s.quality as keyof typeof PIXELS]) * 1e6) / area);
  return Math.min(window.devicePixelRatio || 1, 2, lean?.slim ? Math.max(0.5, r) : Math.max(1, r));
}
/** Netteté réelle (part de la définition de l'écran) : celle du réglage, moins ce que la qualité choisie épargne sur un très grand écran. */
export function share(s: Settings): number {
  if (s.quality === 'perso') return s.sharpness;
  const lean = thrift(s);
  const area = Math.max(window.innerWidth * window.innerHeight, 1);
  const most = lean ? lean.work : WORK[s.quality === 'auto' ? (PLAY.touch ? 'basse' : base) : (s.quality as PresetName)];
  // la qualité minimale calcule toujours une image un peu plus petite, même dans une petite fenêtre
  return Math.min(s.quality === 'mini' ? 0.75 : (lean?.share ?? s.sharpness), Math.sqrt((most * 1e6) / (area * density(s) ** 2)));
}

/** Chaque version et chaque genre d'appareil gardent leurs réglages : essayer la version mobile sur un ordinateur ne change pas ceux du PC. */
const key = (): string => `driftlab-reglages${LEAN.on ? '-optimisee' : ''}${PLAY.touch ? `-${PLAY.edition}` : ''}`;
/** Départ de chaque version : un téléphone n'a pas la carte graphique d'un PC, et General montre d'abord la route. */
const defaults = (): Settings => {
  const s = { ...DEFAULTS };
  if (!PLAY.lab) Object.assign(s, { engineWindow: false, arrows: false });
  if (PLAY.edition === 'telephone') Object.assign(s, PRESETS.mini, { quality: 'auto', sharpness: 0.8, traffic: 0, touchSteer: 'fleches' });
  else if (PLAY.edition === 'tablette') Object.assign(s, PRESETS.basse, { quality: 'auto', sharpness: 0.85, traffic: 1, touchSteer: 'volant' });
  else Object.assign(s, PRESETS[base]);
  if (LEAN.on) Object.assign(s, leanPreset(LEAN.pick ?? s.lean));
  return s;
};

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(key()) ?? '{}') as Partial<Settings>;
    const s = defaults();
    // on ne garde que ce qui a encore le bon type : un vieux réglage ne peut pas casser le jeu
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (typeof raw[k] === typeof DEFAULTS[k]) (s[k] as unknown) = raw[k];
    // un préréglage est toujours pris dans sa version du jour ; les anciens baissaient la netteté, ce que plus aucun ne fait
    if (LEAN.on) return leaner(s);
    if (s.quality in LEAN_PRESETS) s.quality = 'auto';
    if (s.quality in PRESETS) Object.assign(s, PRESETS[s.quality as PresetName]);
    else if (s.quality === 'auto') {
      const d = defaults();
      for (const k of Object.keys(PRESETS.basse) as (keyof Preset)[]) (s[k] as unknown) = d[k];
    } else if (((raw as { rev?: number }).rev ?? 0) < 2) s.sharpness = 1;
    // téléphone et tablette : départ bien plus léger qu'avant
    if (PLAY.touch && ((raw as { rev?: number }).rev ?? 0) < REV) s.traffic = defaults().traffic;
    return s;
  } catch {
    return defaults();
  }
}

/** Version optimisée : la qualité demandée au lancement l'emporte ; sinon, la dernière, avec les lignes réglées à la main. */
function leaner(s: Settings): Settings {
  const { traffic } = s;
  const fresh = LEAN.pick !== null && (LEAN.pick !== s.lean || s.quality !== LEAN.pick);
  if (LEAN.pick) s.lean = LEAN.pick;
  if (!(s.lean in LEAN_PRESETS)) s.lean = DEFAULTS.lean;
  if (!fresh && s.quality === 'perso') return s;
  // la circulation se règle à part : celle que le joueur a choisie dans cette qualité est gardée
  Object.assign(s, leanPreset(s.lean), fresh ? {} : { traffic });
  return s;
}

/** Version des réglages enregistrés : 2, la netteté ne baisse plus d'elle-même ; 3, mobile allégé. */
const REV = 3;
function save(s: Settings): void {
  try {
    localStorage.setItem(key(), JSON.stringify({ ...s, rev: REV }));
  } catch {
    // navigation privée : les réglages durent le temps de la partie
  }
}

type Bool = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];
type Num = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];

/** Menu de réglages (Échap) : image, retours visuels, vitesse des pièces, son, commandes. */
export class SettingsMenu {
  open = false;
  private readonly el = document.createElement('aside');
  private readonly sync: (() => void)[] = [];
  private readonly auto = document.createElement('p');

  constructor(readonly s: Settings, private readonly apply: (s: Settings) => void, private readonly canvas: HTMLCanvasElement, actions: { label: string; run: () => void }[] = [], cloud?: HTMLElement, more: { wheel?: () => void; wheelState?: () => string; version?: () => void; device?: () => void; homing?: { on: () => boolean; set: (on: boolean) => void }; dials?: [HTMLElement, HTMLElement]; diagnose?: () => void; multi?: { el: HTMLElement; render: () => void } } = {}) {
    const { lab, touch } = PLAY;
    this.el.id = 'settings';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Réglages');
    const head = document.createElement('header');
    const h = document.createElement('h2');
    h.textContent = 'Réglages';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Fermer';
    close.append(Object.assign(document.createElement('kbd'), { textContent: 'Échap' }));
    close.addEventListener('click', () => this.toggle(false));
    head.append(h, close);
    this.el.append(head);

    if (more.multi) {
      // en tête : c'est ce que l'on vient chercher quand un ami attend
      const { multi } = more;
      this.section('Multijoueur');
      this.el.append(multi.el);
      this.sync.push(() => multi.render());
    }
    this.section('Image');
    this.choice('Qualité', 'quality', [...qualities()], () => this.preset());
    this.auto.className = 'hint';
    this.el.append(this.auto);
    if (more.diagnose) {
      const r = this.row('Ça rame ?');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Mesurer ce qui bloque';
      b.addEventListener('click', () => {
        this.toggle(false);
        more.diagnose!();
      });
      r.append(b);
    }
    // une ligne changée à la main : la netteté du moment est gardée, l'image ne devient pas d'un coup plus lourde
    const custom = (): void => {
      if (this.s.quality !== 'perso') this.s.sharpness = Math.max(0.5, Math.round(share(this.s) * 20) / 20);
      this.s.quality = 'perso';
    };
    this.choice('Textures', 'textures', [[0, 'Simples'], [1, 'Moyennes'], [2, 'Fines'], [3, 'Très fines']], custom);
    this.hint('Chaque choix change les images de tous les objets : rues, façades, mobilier, arbres, habitacle, mécanique. La carrosserie garde les siennes le plus longtemps.');
    this.choice('Ombres du soleil', 'shadows', [[0, 'Sans'], [1, 'Simples'], [2, 'Douces'], [3, 'Très douces']], custom);
    this.range('Netteté', 'sharpness', 0.5, 1, 0.05, (v) => `${Math.round(v * 100)} %`, () => void (this.s.quality = 'perso'), () => share(this.s));
    this.range('Distance d’affichage', 'distance', 400, 3000, 100, (v) => `${v} m`, custom);
    this.choice('Détails de la ville', 'details', [[0, 'Peu'], [1, 'Moyen'], [2, 'Tous']], custom);
    this.toggleRow('Rétroviseurs en vue intérieure', 'mirrors', custom);
    this.choice('Creux assombris', 'ao', [[0, 'Sans'], [1, 'Légers'], [2, 'Fins']], custom);
    this.choice('Reflets', 'reflections', [[0, 'Ciel seul'], [1, 'Carrosserie'], [2, 'Route et mer aussi']], custom);
    this.choice('Brume et nuages', 'volumes', [[0, 'Simples'], [1, 'En volume'], [2, 'Fins']], custom);
    this.choice('Lissage des bords', 'edges', [[0, 'Sans'], [1, 'Rapide'], [2, 'Précis']], custom);
    this.toggleRow('Éclat autour des lumières vives', 'bloom', custom);
    this.toggleRow('Particules par la carte graphique', 'gpuParticles', custom);

    if (LEAN.on) this.hint('Version optimisée : Haut vaut la qualité Basse des autres versions. Moyen et Bas calculent une image plus petite, puis l’agrandissent, avec des textures et une voiture plus simples. Tout le jeu est là, garage et vue mécanique compris.');
    else this.hint('Chaque qualité a son nombre de plis dans la tôle et son moteur sous le capot : petit en Minimale, moyen en Basse, grand en Moyenne, le vrai en Haute et en Ultra. En vue mécanique et au garage, toutes les vraies pièces sont là dans toutes les qualités. Minimale et Basse simplifient aussi le décor, l’habitacle et la lumière.');
    this.hint('Sur un écran 1440p ou 4K, ces qualités calculent à peu près autant de pixels que sur un écran 1080p, puis agrandissent l’image. La netteté réelle est affichée ci-dessus.');
    this.choice('Cadence', 'pace', [['auto', 'Régulière'], ['max', 'Sans attente']]);
    this.hint('Régulière : chaque image passe à l’écran à son heure, avec une image d’avance si l’ordinateur en a besoin. Sans attente : tout de suite, mais des saccades peuvent se voir.');
    this.toggleRow('Priorité à la fluidité', 'steady');
    this.hint('Si l’image ralentit, le jeu allège ce qui est loin, les reflets et la circulation. En qualité Minimale ou Basse, sur mobile et sur les petites cartes, l’image est aussi calculée un peu plus petite, puis agrandie.');

    this.section('Ciel et météo');
    this.choice('Temps', 'weather', [['clair', 'Clair'], ['nuageux', 'Nuageux'], ['brume', 'Brume'], ['pluie', 'Pluie'], ['orage', 'Orage'], ['variable', 'Changeant']]);
    this.choice('Heure', 'hour', [['matin', 'Matin'], ['jour', 'Après-midi'], ['soir', 'Soir'], ['nuit', 'Nuit']]);
    this.hint('La pluie change la conduite : la route perd un quart de son adhérence, et dans une flaque prise vite les pneus flottent sur l’eau. Les essuie-glaces démarrent seuls, contact mis.');

    this.section('Ville');
    this.choice('Circulation', 'traffic', [[0, 'Aucune'], [1, 'Calme'], [2, 'Normale'], [3, 'Dense']]);
    this.toggleRow('Mini-carte en conduite', 'minimap');

    if (lab) this.section('Vitesse des pièces');
    if (lab) this.choice('Moteur, boîte et arbres', 'slowParts', [[true, 'Ralentis, lisibles'], [false, 'Vraie vitesse']]);
    if (lab) this.hint('À la vraie vitesse, le vilebrequin fait environ un quart de tour par image au ralenti, et plusieurs tours en accélérant : il devient flou, comme en vrai. Pour voir chaque explosion, garde les pièces ralenties ou appuie sur 9.');
    if (lab) this.toggleRow('Ralenti automatique pendant les crash-tests', 'crashSlow');

    this.section('Retours visuels');
    if (lab) this.toggleRow('Flèches d’effort (poids, poussée, couples)', 'arrows');
    this.toggleRow(lab ? 'Étiquettes des pièces en vue technique' : 'Noms des pièces en vue mécanique', 'labels');
    if (lab) this.toggleRow('Fond sombre d’atelier en vue technique', 'studio');
    if (lab) this.toggleRow('Fenêtre « moteur en direct » en conduite', 'engineWindow');
    if (!lab) this.toggleRow('Score de dérapage', 'drift');
    this.toggleRow('Étincelles', 'sparks');
    this.toggleRow('Secousses de caméra', 'shake');
    this.range('Fumée et poussière', 'smoke', 0, 1.5, 0.1, (v) => (v === 0 ? 'aucune' : `${Math.round(v * 100)} %`));

    if (more.dials) {
      this.section('Voiture');
      this.row('Compteurs').append(more.dials[0]);
      this.row('Affichage').append(more.dials[1]);
    }

    this.section('Son');
    this.range('Volume général', 'volume', 0, 1, 0.05, (v) => (v === 0 ? 'coupé' : `${Math.round(v * 100)} %`));
    this.range('Moteur', 'engineSound', 0, 1.5, 0.05, (v) => `${Math.round(v * 100)} %`);
    this.range('Pneus, vent, chocs', 'effectSound', 0, 1.5, 0.05, (v) => `${Math.round(v * 100)} %`);
    this.range('Ville : circulation, vagues', 'citySound', 0, 1.5, 0.05, (v) => (v === 0 ? 'coupé' : `${Math.round(v * 100)} %`));

    this.section('Commandes');
    if (touch) this.choice('Tourner avec', 'touchSteer', [['fleches', 'Flèches'], ['volant', 'Volant'], ['incliner', 'Inclinaison']]);
    else this.range('Rapidité du volant au clavier', 'steerSpeed', 0.4, 2, 0.1, (v) => `${Math.round(v * 100)} %`);
    if (more.wheel && !touch) {
      const r = this.row('Volant, pédales et boîte');
      const say = document.createElement('output');
      say.style.width = 'auto';
      this.sync.push(() => (say.textContent = more.wheelState?.() ?? ''));
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Régler';
      b.addEventListener('click', () => {
        this.toggle(false);
        more.wheel!();
      });
      r.append(say, b);
    }
    if (more.homing && !touch) {
      // même case que dans la page du volant : c'est ici qu'on la cherche d'abord
      const { on, set } = more.homing;
      const l = document.createElement('label');
      l.className = 'row';
      const i = document.createElement('input');
      i.type = 'checkbox';
      i.addEventListener('change', () => set(i.checked));
      this.sync.push(() => (i.checked = on()));
      l.append(Object.assign(document.createElement('span'), { textContent: 'Le volant revient au centre en roulant et en accélérant' }), i);
      this.el.append(l);
    }
    if (!touch) this.hint('Une manette branchée marche toute seule : gâchettes pour accélérer et freiner, stick gauche pour tourner, A frein à main, gâchettes hautes pour les rapports, Y caméra, X vue technique.');

    if (cloud) {
      this.section('Sauvegarde');
      this.el.append(cloud);
    }
    if (more.version) {
      this.section('Version du jeu');
      const line = (name: string, text: string, act: () => void): void => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.addEventListener('click', act);
        this.row(name).append(b);
      };
      line(LEAN.on ? 'Version optimisée' : EDITIONS[PLAY.edition].short, 'Changer de version', more.version);
      if (LEAN.on && more.device) line(`Appareil : ${DEVICES.find((d) => d.id === deviceOf(PLAY.edition))!.name.toLowerCase()}`, 'Changer d’appareil', more.device);
    }

    const foot = document.createElement('footer');
    for (const a of actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = a.label;
      b.addEventListener('click', () => {
        a.run();
        this.toggle(false);
      });
      foot.append(b);
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Remettre les réglages d’origine';
    reset.addEventListener('click', () => {
      Object.assign(this.s, defaults());
      this.changed();
    });
    foot.append(reset);
    this.el.append(foot);
    document.body.append(this.el);
    this.sync.forEach((f) => f());
  }

  /** Choix de jeu à garder quand on revient à la qualité automatique. */
  private keepPlay(): Partial<Settings> {
    const { weather, hour, smoke, sparks, shake, volume, engineSound, effectSound, citySound, traffic, minimap, touchSteer, drift, labels } = this.s;
    return { weather, hour, smoke, sparks, shake, volume, engineSound, effectSound, citySound, traffic, minimap, touchSteer, drift, labels };
  }

  toggle(on = !this.open): void {
    this.open = on;
    this.el.classList.toggle('on', on);
    if (on) this.sync.forEach((f) => f());
    else this.canvas.focus();
  }

  /** Ce que fait le réglage automatique en ce moment. */
  setAuto(text: string): void {
    if (this.auto.textContent !== text) this.auto.textContent = text;
  }

  /** Règle chaque ligne d'image d'après la qualité choisie. */
  private preset(): void {
    const q = this.s.quality;
    if (q in LEAN_PRESETS) Object.assign(this.s, leanPreset(q as Level));
    if (q in PRESETS) Object.assign(this.s, PRESETS[q as PresetName]);
    if (q === 'auto') Object.assign(this.s, PLAY.touch ? { ...defaults(), ...this.keepPlay() } : PRESETS[base]);
  }
  /** Qualité choisie ailleurs que dans le menu : au garage. */
  quality(q: Settings['quality']): void {
    this.s.quality = q;
    this.preset();
    this.changed();
  }

  /** Réglage changé ailleurs que dans le menu (touche, bouton de conduite). */
  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.s[key] = value;
    this.changed();
  }

  private changed(): void {
    save(this.s);
    this.sync.forEach((f) => f());
    this.apply(this.s);
  }

  private section(title: string): void {
    this.el.append(Object.assign(document.createElement('h3'), { textContent: title }));
  }

  private hint(text: string): void {
    this.el.append(Object.assign(document.createElement('p'), { className: 'hint', textContent: text }));
  }

  private row(label: string): HTMLDivElement {
    const r = document.createElement('div');
    r.className = 'row';
    r.append(Object.assign(document.createElement('span'), { textContent: label }));
    this.el.append(r);
    return r;
  }

  private choice<K extends keyof Settings>(label: string, key: K, options: [Settings[K], string][], also?: () => void): void {
    const r = this.row(label);
    const g = document.createElement('div');
    g.className = 'choice';
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', label);
    for (const [value, text] of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.addEventListener('click', () => {
        this.s[key] = value;
        also?.();
        this.changed();
      });
      this.sync.push(() => b.setAttribute('aria-pressed', String(this.s[key] === value)));
      g.append(b);
    }
    r.append(g);
  }

  private toggleRow(label: string, key: Bool, also?: () => void): void {
    const l = document.createElement('label');
    l.className = 'row';
    const i = document.createElement('input');
    i.type = 'checkbox';
    i.addEventListener('change', () => {
      this.s[key] = i.checked;
      also?.();
      this.changed();
    });
    this.sync.push(() => (i.checked = this.s[key]));
    l.append(Object.assign(document.createElement('span'), { textContent: label }), i);
    this.el.append(l);
  }

  /** @param real valeur vraiment appliquée, quand elle peut être plus basse que celle du réglage. */
  private range(label: string, key: Num, min: number, max: number, step: number, text: (v: number) => string, also?: () => void, real?: () => number): void {
    const l = document.createElement('label');
    l.className = 'row';
    const i = document.createElement('input');
    Object.assign(i, { type: 'range', min: String(min), max: String(max), step: String(step) });
    const o = document.createElement('output');
    i.addEventListener('input', () => {
      (this.s[key] as number) = Number(i.value);
      also?.();
      this.changed();
    });
    this.sync.push(() => {
      const v = real?.() ?? this.s[key];
      i.value = String(v);
      o.textContent = text(v);
    });
    l.append(Object.assign(document.createElement('span'), { textContent: label }), i, o);
    this.el.append(l);
  }
}
