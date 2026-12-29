# DriftLab

Simulateur automobile physique dans le navigateur : moteur thermique à l'angle vilebrequin, embrayage, boîte, différentiel, suspensions à double triangle, pneus à glissement combiné. Gratuit, open source (MIT).

## Lancer

```bash
npm ci
npm run dev        # http://localhost:5173
npm run typecheck  # TypeScript strict
npm test           # tests de formules et de géométrie (aucune partie lancée)
npm run build      # production dans dist/
```

## Vue technique

Le jeu s'ouvre sur la mécanique : carrosserie en radiographie, moteur et boîte coupés en deux (tranches rouges), étiquettes reliées aux pièces avec leurs valeurs réelles.

- Onglets : Ensemble, Moteur, Carburant, Électricité, Freins, Transmission, Pneus et châssis. Un clic sur une étiquette zoome sur la pièce, un second clic revient.
- Souris : glisser pour tourner autour, molette pour zoomer. La voiture se conduit aussi dans cette vue.
- Les pièces tournantes sont affichées au ralenti (facteur écrit à l'écran), sinon l'œil ne verrait que du scintillement ; rapports et phases restent exacts.
- Onglet **Essence → roues** : toute la chaîne avec ses forces (flèches rouges : poussée sur les pistons ; jaunes : couples ; orange : poussée des pneus), le bilan d'énergie et le cycle pression-volume.
- Boutons **Bougie 1 à 4** et **Pompe** : débrancher un maillon pour voir la chaîne s'arrêter.
- En conduite, une fenêtre montre le moteur en direct (clic pour l'ouvrir en grand).

### Carrosserie, électricité, chocs
- Onglet **Carrosserie** : structure colorée par nuance d'acier, boutons de crash-test (mur 56 km/h, poteau 32 km/h, parking 8 km/h), portières, capot, coffre, réparation. Le choc passe tout seul au ralenti.
- Onglet **Électricité** : 13 circuits ; un clic sur une ligne retire ou remet son fusible.
- Onglet **Eau et huile** : températures, radiateur, ventilateur, pression d'huile.
- En conduite, la barre en haut à gauche commande phares, clignotants, nuit, portières, capot, coffre, vitres et crash-tests. Clavier : `,` `;` clignotants, `:` détresse, `0` nuit, touche à droite du `0` portières, `M` capot.

## Contrôles

| Action | Touches |
|---|---|
| Vue technique ⇄ conduite | Entrée |
| Système précédent / suivant | 7 / 8 |
| Ralenti de toute la simulation (×1, ×1/4, ×1/20) | 9 |
| Accélérer / freiner / tourner | Z Q S D ou W A S D ou flèches |
| Frein à main | Espace |
| Contact / démarreur | I |
| Réinitialiser la voiture | R |
| Automatique ⇄ manuel | T |
| Manuel : embrayage | Maj (maintenir) |
| Manuel : rapport | E / F (suivant / précédent) ou 1–6, N point mort, V marche arrière |
| Direction assistée au clavier | H |
| ABS marche / arrêt | B |
| Contact seul (sans démarreur) | Maj + I |
| Capot (découpe pour voir le moteur) | M |
| Phares | J |
| Essais batterie : décharger / batterie neuve | U / Y |
| Pousser la voiture (démarrage à l'élan) | Tab |
| Faire le plein (maintenir, à l'arrêt, moteur coupé) | P |
| Essais : percer le réservoir / étincelle / explosion forcée | L / O / Retour arrière |
| Répartition de freinage avant/arrière | `]` / `[` (ou pavé `+` / `-`) |
| Caméra | C (poursuite, intérieur, inspection, libre) |
| Carrosserie → fantôme → mécanique | X |
| Télémétrie / aide | G / K |

Caméra libre : clic droit maintenu + ZQSD/WASD, E/F monter-descendre, Maj accélère.

## Déployer sur GitHub Pages
1. Créer un dépôt et pousser ce projet sur `main`.
2. Réglages → Pages → Source : **GitHub Actions**.
3. Chaque push construit et publie (`.github/workflows/deploy.yml`).

## Modèle 3D de voiture
La carrosserie peut être remplacée par un modèle GLB (cahier des charges : `docs/MODELS.md`). `npm run inspect-glb -- fichier.glb` contrôle un fichier avant dépôt.

Voir `PROJECT_STATUS.md`, `ROADMAP.md`, `TECHNICAL_ARCHITECTURE.md`, `CREDITS.md`.
