/** Compteurs d'une voiture. `auto` : écran numérique pour une hybride ou une électrique, aiguilles pour les autres. */
export type Dash = 'auto' | 'aiguilles' | 'numerique';
export const DASHES: readonly (readonly [Dash, string])[] = [
  ['auto', 'Automatique'],
  ['aiguilles', 'Aiguilles'],
  ['numerique', 'Écran numérique'],
];

/** Un choix par voiture, gardé sur l'appareil. */
const KEY = 'driftlab-compteurs';
const read = (): Record<string, Dash> => {
  try {
    const q = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(Object.entries(q ?? {}).filter(([, d]) => d === 'aiguilles' || d === 'numerique')) as Record<string, Dash>;
  } catch {
    return {};
  }
};
let list: Record<string, Dash> | null = null;

export const dashOf = (id: string): Dash => (list ??= read())[id] ?? 'auto';

export function keepDash(id: string, d: Dash): void {
  list ??= read();
  if (d === 'auto') delete list[id];
  else list[id] = d;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // navigation privée : le choix dure le temps de la partie
  }
}

/** Ce que la voiture montre vraiment. @param electric hybride ou électrique. */
export const isDigital = (d: Dash, electric: boolean): boolean => d === 'numerique' || (d === 'auto' && electric);
