/** Version du jeu choisie au lancement : elle décide des commandes, des affichages et des boutons, jamais de la physique. */
export type Edition = 'general' | 'labo' | 'telephone' | 'tablette';

export const EDITIONS: Record<Edition, { name: string; short: string }> = {
  general: { name: 'GENERAL', short: 'PC, GENERAL' },
  labo: { name: 'EXPERIMENTAL FOR DEVELOPER', short: 'PC, EXPERIMENTAL FOR DEVELOPER' },
  telephone: { name: 'Mobile, téléphone', short: 'Mobile, téléphone' },
  tablette: { name: 'Mobile, tablette', short: 'Mobile, tablette' },
};

const KEY = 'driftlab-version';
const known = (x: string | null | undefined): Edition | null => (x && x in EDITIONS ? (x as Edition) : null);

/** Dernière version jouée sur cet appareil. */
export function lastEdition(): Edition | null {
  try {
    return known(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}
export function keepEdition(e: Edition): void {
  try {
    localStorage.setItem(KEY, e);
  } catch {
    // navigation privée : on redemandera la prochaine fois
  }
}
/** Lien direct : `?version=labo` saute le menu de lancement. */
export const askedEdition = (): Edition | null => known(new URLSearchParams(location.search).get('version'));

/** Version en cours. Fixée une seule fois, avant la fabrication du jeu. */
export const PLAY = {
  edition: 'labo' as Edition,
  /** Boutons à l'écran, sans clavier. */
  touch: false,
  /** Télémétrie, pannes, essais et curseurs. */
  lab: true,
};
export function startEdition(e: Edition): void {
  PLAY.edition = e;
  PLAY.touch = e === 'telephone' || e === 'tablette';
  PLAY.lab = e === 'labo';
  document.body.classList.add(`v-${e}`, PLAY.lab ? 'v-labo' : 'v-jeu');
  if (PLAY.touch) document.body.classList.add('v-tactile');
}
