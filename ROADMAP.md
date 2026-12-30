# Feuille de route

## Phase 1 — Architecture ✅
Choix des technologies, structure du dépôt, CI/CD, conventions (TECHNICAL_ARCHITECTURE.md).

## Phase 2–3 — Première voiture + physique ✅ (non étalonnée)
Moteur, embrayage, boîte, pont, différentiel, suspension, pneus, freins, aéro.

## Phase 4–5 — Modélisation et intégration ✅ (visuels jamais vus par le développeur)
Pièces paramétriques séparées, animation par l'état physique réel.

## Phase 6 — Conduite ✅
ZQSD/WASD, Espace, R, C, I, T, H, X, G, K, embrayage/boîte manuels et assistés.

## Phase 7 — Essais (à faire par le propriétaire)
- [ ] Démarrage, ralenti, calage
- [ ] Décollage (assisté et manuel), passages de rapports, craquements
- [ ] Direction, sous-virage / survirage, frein à main, dérapages
- [ ] Freinage, fading, rougeoiement des disques
- [ ] Rampes, dos d'âne, caisses (collisions du châssis)
- [ ] Performances d'affichage

## Phase 8 — Déploiement
- [x] Workflow GitHub Pages écrit
- [ ] Dépôt GitHub connecté et premier déploiement

## Chantier physique réaliste (session 3)
- [x] Étape 1 : défauts visuels, voie et roues calées sur le modèle
- [x] Étape 2 : freinage hydraulique, thermique, ABS, frein à main
- [x] Étape 3 : carburant, ballottement, fuite, incendie/explosion, ravitaillement
- [x] Étape 4 : moteur thermodynamique, électricité, démarrage à l'élan, alertes, retours visuels
- [x] Étape 4 ter : moteur entièrement physique (liquide, injection, flamme, pistons, vilebrequin) et chaîne visible
- [x] Étape 5 : transmission (synchros, embrayage thermique, forçage avec dégâts, différentiel) — conserver le démarrage à l'élan et le frein moteur par le solveur bidirectionnel ; alertes de température d'embrayage
- [x] Étape 4 bis : mécanique visible (vue technique, écorché, circuits, traces de gomme)
- [x] Étape 6 : pneus (température, usure, pression + alertes), transfert de charge visible
- [x] Étape 7 : carrosserie déformable, portières, électricité complète, refroidissement et huile, arbres élastiques, collisions de roue
- [x] Étape 8 : direction à crémaillère, crevaisons, habitacle réactif, coupe commune aux deux vues, son, manette, réglages, contrôle technique, pièces détachables (pare-chocs, roue), ville
- [x] Étape 9 : image (lumière réelle, atmosphère, nuages, brume, pluie, mer, reflets, matières en relief, particules de la carte graphique), relief sous toute la ville, route mouillée
- [ ] Étape 10 (proposée) : étalonnage d'après les essais, son à l'oreille, fluidité mesurée sur de vraies cartes graphiques

## Visuel (retour de session 2)
- [x] Pipeline d'intégration GLB + cahier des charges (docs/MODELS.md)
- [x] Modèle retenu intégré et recalé
- [x] Environnement : ville procédurale (aucun fichier téléchargé)
- [ ] Vue arrière / arches : vérification visuelle par le propriétaire

## Après les essais (priorités proposées)
1. **Étalonnage** d'après les retours (raideurs, adhérence, embrayage, assistances).
2. ~~Son moteur~~ fait (étape 8) ; reste : l'écouter et le régler.
3. ~~Collisions de roue, roues arrachables~~ fait (étapes 7 et 8).
4. ~~Déformation de la carrosserie~~ faite (étape 7, voir TECHNICAL_ARCHITECTURE.md §18) ; reste : déchirure de la tôle.
5. **Modèles Blender/GLB** à la place des pièces paramétriques (carrosserie en premier), pipeline de remplacement pièce par pièce.
6. Pneus avancés : ~~température, usure, surfaces~~ faits ; ~~route mouillée~~ (étape 9) ; reste : carrossage.
7. Différentiel central / transmission intégrale, autres moteurs (V6, turbo), boîte robotisée.
8. ~~Carte avec relief et routes~~ faite (étape 8) ; plusieurs véhicules — **seulement quand la première voiture sera jugée suffisante**.
