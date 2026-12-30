/**
 * Motifs de peinture. Le dessin est calculé sur la voiture entière (repère de la caisse) : il passe d'un panneau à l'autre sans raccord,
 * suit la tôle quand elle se froisse et se combine avec toutes les finitions. `render/motifs.ts` contient les dessins eux-mêmes.
 */
export interface Motif {
  id: string;
  name: string;
  text: string;
  /** Deuxième couleur proposée ; '' : ce motif n'en a pas besoin. */
  second: string;
  /** Teinte de fond sans laquelle le motif ne ressemblerait à rien (bois, léopard…) ; '' : celle déjà choisie. */
  first: string;
  /** Réglage de taille : nom affiché, ou '' s'il n'a pas de sens. */
  size: string;
}
const M = (id: string, name: string, second: string, text: string, size = 'Taille', first = ''): Motif => ({ id, name, second, first, text, size });

export const MOTIFS: Motif[] = [
  M('', 'Aucun', '', 'Une seule couleur', ''),
  M('bandes', 'Bandes de course', '#f4f5f6', 'Deux bandes du capot au coffre', 'Largeur'),
  M('centrale', 'Bande et filets', '#0c0d0f', 'Une large bande, deux filets', 'Largeur'),
  M('filets', 'Filets latéraux', '#f4f5f6', 'Trois traits le long des flancs', 'Épaisseur'),
  M('deuxtons', 'Deux tons', '#e8e2d2', 'Le haut d’une couleur, le bas d’une autre', 'Hauteur'),
  M('moitie', 'Moitié-moitié', '#0067b1', 'Un côté de chaque couleur', ''),
  M('degrade', 'Dégradé', '#5b2a86', 'D’une couleur à l’autre, de l’avant vers l’arrière', 'Douceur'),
  M('flammes', 'Flammes', '#ff8a00', 'Des langues de feu parties de la calandre'),
  M('tigre', 'Tigre', '#0c0d0f', 'Rayures qui s’affinent vers le ventre', 'Taille', '#ff8a1f'),
  M('leopard', 'Léopard', '#1a1208', 'Taches en rosette', 'Taille', '#d9a441'),
  M('camo', 'Camouflage', '#7c8f6a', 'Quatre tons, comme à l’armée', 'Taille', '#4f5a3a'),
  M('pixels', 'Camouflage numérique', '#8d9a99', 'Le même, en petits carrés', 'Taille', '#4b5056'),
  M('damier', 'Damier', '#0c0d0f', 'Des carreaux qui s’effacent vers l’avant'),
  M('hexagones', 'Hexagones', '#0c0d0f', 'Des alvéoles qui grandissent vers l’arrière'),
  M('facettes', 'Facettes', '#12225c', 'Triangles taillés comme une pierre'),
  M('ecailles', 'Écailles', '#0b3d2e', 'Peau de dragon, en relief', 'Taille', '#1f8a4c'),
  M('griffures', 'Griffures', '#0c0d0f', 'Des coups de griffes sur les flancs et le capot'),
  M('eclairs', 'Éclairs', '#f7b500', 'Un éclair de chaque côté'),
  M('coulures', 'Coulures', '#c86bb8', 'La peinture dégouline du toit'),
  M('taches', 'Éclaboussures', '#d8e04a', 'Des taches lancées au pinceau'),
  M('marbre', 'Marbre', '#0c0d0f', 'Des veines dans la pierre', 'Taille', '#f4f5f6'),
  M('niveaux', 'Lignes de niveau', '#f4f5f6', 'Comme le relief sur une carte'),
  M('bois', 'Bois', '#4a2511', 'Veines et lames de bois verni', 'Taille', '#b0763c'),
  M('brosse', 'Métal brossé', '', 'Rayures fines dans le métal', 'Grain'),
  M('forge', 'Carbone forgé', '#0c0d0f', 'Éclats de fibre pressés'),
  M('rouille', 'Rouille', '', 'La peinture part, le fer apparaît', 'Étendue'),
  M('galaxie', 'Galaxie', '#5b2a86', 'Nuages d’étoiles et poussière brillante', 'Taille', '#12225c'),
  M('lave', 'Lave', '#ff4a00', 'Roche fendue qui rougeoie la nuit', 'Taille', '#2a2b2f'),
  M('neon', 'Lignes de néon', '#00c8ff', 'Des lignes qui s’allument', 'Taille', '#0c0d0f'),
];
export const motifOf = (id: string): Motif => MOTIFS.find((m) => m.id === id) ?? MOTIFS[0];
