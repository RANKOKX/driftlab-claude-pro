import type { Memory } from './store';

/** Panne déjà expliquée avec des mots pour le joueur. */
export class CloudError extends Error {}

/** Un coffre en ligne : où et comment la mémoire du joueur est gardée. */
export interface Vault {
  readonly kind: 'firebase' | 'drive';
  /** Une session a été ouverte (elle peut avoir expiré depuis). */
  readonly opened: boolean;
  /** Charge d'avance ce qu'il faut pour ouvrir la fenêtre de Google sans attendre. */
  warm(): void;
  /** Session encore ouverte depuis la dernière fois ? Rend le prénom, ou null. */
  resume(): Promise<string | null>;
  /** Dans un clic : ouvre la fenêtre de Google et rend le prénom. */
  open(): Promise<string>;
  close(): Promise<void>;
  alive(): boolean;
  pull(): Promise<unknown>;
  push(m: Memory): Promise<void>;
  /** Allège au besoin la mémoire pour qu'elle tienne dans le coffre. */
  fit(m: Memory): Memory;
}
