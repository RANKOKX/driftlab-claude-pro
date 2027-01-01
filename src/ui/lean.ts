import type { Edition } from './edition';

/*
 * Version optimisée : le jeu entier, garage compris, pour les appareils que les autres versions mettent à genoux. Ce n'est pas une version de plus à
 * entretenir : c'est celle de l'ordinateur, du téléphone ou de la tablette, au choix du joueur, avec ses trois qualités à elle.
 */

/** Qualités de la version optimisée. « Haut » vaut la qualité Basse des autres versions ; les deux autres sont en dessous. */
export type Level = 'bas' | 'moyen' | 'haut';

/** Ce qu'une de ces qualités demande à la machine, au-delà des lignes du menu de réglages. */
export interface Thrift {
  /** Millions de pixels calculés, puis envoyés à l'écran, au plus ; et part calculée au plus, pour qu'un petit écran y gagne aussi. */
  work: number;
  pixels: number;
  share: number;
  /** Textures, nuages et pluie réduits de moitié, comme en qualité minimale. */
  slim: boolean;
  /** Finesse de la tôle (voir `thin.ts`). */
  mesh: 0 | 1 | 2;
  /** Rayon (m) où la ville garde son dessin complet, et finesse des autres voitures. */
  fine: number;
  cars: number;
  rain: number;
  smoke: number;
  /** Secondes entre deux mises à jour du compteur, de la mini-carte et des boutons. */
  panels: number;
}

export const THRIFT: Record<Level, Thrift> = {
  bas: { work: 0.45, pixels: 1, share: 0.7, slim: true, mesh: 0, fine: 60, cars: 0.25, rain: 0.1, smoke: 0.5, panels: 0.07 },
  moyen: { work: 0.9, pixels: 1.5, share: 0.82, slim: true, mesh: 1, fine: 90, cars: 0.35, rain: 0.18, smoke: 0.75, panels: 0.055 },
  haut: { work: 2.1, pixels: 2.1, share: 1, slim: false, mesh: 2, fine: 130, cars: 0.35, rain: 0.3, smoke: 1, panels: 0.045 },
};

export const LEVELS: readonly { id: Level; name: string; says: string }[] = [
  { id: 'bas', name: 'Bas', says: 'Le plus léger, pour les appareils anciens ou qui chauffent' },
  { id: 'moyen', name: 'Moyen', says: 'Image plus nette, et plus de détails autour de la voiture' },
  { id: 'haut', name: 'Haut', says: 'La même image que la qualité Basse des autres versions' },
];

/** `on` : le joueur a choisi la version optimisée. `pick` : la qualité demandée au lancement ; `null`, celle de la dernière fois. */
export const LEAN: { on: boolean; pick: Level | null } = { on: false, pick: null };

const KEY = 'driftlab-optimisee';
const isLevel = (q: string | null): q is Level => LEVELS.some((l) => l.id === q);

/** À appeler quand la version est choisie. @param level absent : une version ordinaire ; `null` : optimisée, avec sa dernière qualité. */
export function startLean(level?: Level | null): void {
  LEAN.on = level !== undefined;
  LEAN.pick = level ?? null;
  try {
    localStorage.setItem(KEY, LEAN.on ? '1' : '0');
  } catch {
    // navigation privée : le choix dure le temps de la partie
  }
}

/** La dernière partie était-elle en version optimisée ? */
export function wasLean(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** Lien direct : `?version=optimisee`, et au choix `&qualite=bas`, `moyen` ou `haut`. `undefined` : ce n'est pas demandé. */
export function askedLean(search = location.search): Level | null | undefined {
  const q = new URLSearchParams(search);
  if (q.get('version') !== 'optimisee') return undefined;
  const level = q.get('qualite');
  return isLevel(level) ? level : null;
}

/** Appareil choisi après la qualité : il décide des commandes et de la taille de l'interface, jamais de la qualité. */
export type Device = 'ordinateur' | 'tactile';
export const DEVICES: readonly { id: Device; name: string; says: string }[] = [
  { id: 'ordinateur', name: 'Ordinateur', says: 'Clavier, souris, manette ou volant, et l’affichage d’un grand écran' },
  { id: 'tactile', name: 'Téléphone / tablette', says: 'Boutons à l’écran et affichage de petit écran, à tenir à l’horizontale' },
];
const WITH = 'driftlab-optimisee-appareil';
const isDevice = (q: string | null): q is Device => DEVICES.some((d) => d.id === q);

/** Appareil choisi la dernière fois ; `null` : jamais choisi. */
export function lastDevice(): Device | null {
  try {
    const q = localStorage.getItem(WITH);
    return isDevice(q) ? q : null;
  } catch {
    return null;
  }
}
export function keepDevice(d: Device): void {
  try {
    localStorage.setItem(WITH, d);
  } catch {
    // navigation privée : il sera redemandé
  }
}
/** Ce que l'appareil a l'air d'être : il se commande au doigt, ou non. */
export const likelyDevice = (): Device => (window.matchMedia('(pointer: coarse)').matches ? 'tactile' : 'ordinateur');

/** Lien direct : `&appareil=ordinateur` ou `tactile`. `choisir` ouvre le menu de lancement sur ce choix-là : c'est le bouton des réglages. */
export function askedDevice(search = location.search): Device | 'choisir' | null {
  const q = new URLSearchParams(search).get('appareil');
  return q === 'choisir' || isDevice(q) ? q : null;
}

/** La version dont celle-ci part, sur cet appareil : des boutons à l'écran, à la taille d'un téléphone ou d'une tablette, ou rien de tout cela. */
export function leanEdition(d: Device = lastDevice() ?? likelyDevice()): Edition {
  if (d === 'ordinateur') return 'general';
  return Math.min(screen.width, screen.height) < 600 ? 'telephone' : 'tablette';
}
export const deviceOf = (e: Edition): Device => (e === 'telephone' || e === 'tablette' ? 'tactile' : 'ordinateur');

/** Qualité à conseiller, d'après le peu que le navigateur dit de l'appareil avant que le jeu ne démarre. */
export function advised(): Level {
  const { deviceMemory: memory = 8, hardwareConcurrency: cores = 8 } = navigator as Navigator & { deviceMemory?: number };
  return memory <= 4 || cores <= 4 ? 'bas' : 'moyen';
}
