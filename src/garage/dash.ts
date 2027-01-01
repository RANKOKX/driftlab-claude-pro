/** Compteurs d'une voiture. `auto` : écran numérique pour une hybride ou une électrique, aiguilles pour les autres. */
export type Dash = 'auto' | 'aiguilles' | 'numerique';
export const DASHES: readonly (readonly [Dash, string])[] = [
  ['auto', 'Automatique'],
  ['aiguilles', 'Aiguilles'],
  ['numerique', 'Écran numérique'],
];

/** Ce que montre l'écran numérique. */
export type Face = 'classique' | 'course' | 'carte' | 'energie' | 'epure';
export const FACES: readonly { id: Face; name: string; says: string }[] = [
  { id: 'classique', name: 'Classique', says: 'Deux cadrans, la vitesse au milieu' },
  { id: 'course', name: 'Course', says: 'Barre de régime, rapport en grand, force G' },
  { id: 'energie', name: 'Énergie', says: 'D’où vient la force, et la consommation' },
  { id: 'epure', name: 'Épuré', says: 'La vitesse, presque rien d’autre' },
];

export interface Dials {
  kind: Dash;
  face: Face;
}

/** Un choix par voiture, gardé sur l'appareil. */
const KEY = 'driftlab-compteurs';
const clean = (q: unknown): Dials => {
  // premiers choix enregistrés : le genre de compteurs seul, sans affichage
  const { kind, face } = (typeof q === 'string' ? { kind: q } : (q ?? {})) as Partial<Dials>;
  return { kind: DASHES.some(([d]) => d === kind) ? kind! : 'auto', face: FACES.some((f) => f.id === face) ? face! : 'classique' };
};
let list: Record<string, Dials> | null = null;
const all = (): Record<string, Dials> => {
  if (list) return list;
  list = {};
  try {
    const q = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    for (const [id, d] of Object.entries(q ?? {})) list[id] = clean(d);
  } catch {
    // stockage refusé ou abîmé : tout le monde en automatique
  }
  return list;
};

export const dialsOf = (id: string): Dials => all()[id] ?? { kind: 'auto', face: 'classique' };

export function keepDials(id: string, change: Partial<Dials>): Dials {
  const d = { ...dialsOf(id), ...change };
  all()[id] = d;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // navigation privée : le choix dure le temps de la partie
  }
  return d;
}

/** Ce que la voiture montre vraiment. @param electric hybride ou électrique. */
export const isDigital = (d: Dash, electric: boolean): boolean => d === 'numerique' || (d === 'auto' && electric);
