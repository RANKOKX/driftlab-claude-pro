# Architecture technique — DriftLab

Simulateur automobile physique dans le navigateur. Rendu **Three.js**, collisions rigides **Rapier** (WASM), tout le reste de la dynamique du véhicule est du code maison (`src/sim`). Technologies 100 % gratuites (MIT / Apache-2.0), aucun service payant.

## 1. Choix techniques et raisons

| Besoin | Choix | Pourquoi |
|---|---|---|
| Rendu 3D | Three.js | Standard WebGL, matériaux PBR, ombres, tout en local, gratuit |
| Collisions / corps rigide | Rapier (`rapier3d-compat`) | Solveur robuste, WASM embarqué (aucun fichier à héberger), CCD, déterministe |
| Dynamique du véhicule | Code maison TypeScript | Un moteur de « raycast vehicle » générique ne simule ni vilebrequin, ni embrayage, ni différentiel : ils sont écrits ici |
| Build / déploiement | Vite + GitHub Actions + GitHub Pages | Gratuit, `base: './'` : fonctionne sous n'importe quel nom de dépôt |
| Vérification | TypeScript strict + Vitest | Vérifications statiques et cohérence des formules sans lancer de partie |

Le châssis est un corps rigide Rapier entouré d'une peau de tôle déformable calculée ici (§18).

## 2. Arborescence

```
src/
  sim/                 simulation (aucune dépendance au rendu)
    math.ts            clamp, interpolation de tables, constantes
    engine.ts          moteur thermique à l'angle vilebrequin
    drivetrain.ts      embrayage, boîte, solveur embrayage→boîte→pont→différentiel→roues
    autoTransmission.ts  conduite assistée (commande seulement, la physique reste la même)
    suspensionGeometry.ts  quadrilatère articulé à double triangle + table de course
    tire.ts            modèle de pneu (glissement combiné normalisé)
    corner.ts          un coin : suspension, masse non suspendue, pneu, frein, roue
    vehicle.ts         assemblage, direction, freins, aéro, impulsions sur le châssis
    world.ts           monde Rapier : sol, obstacles, lancers de rayon
  vehicles/
    types.ts           description de données d'un véhicule
    sportCoupe.ts      première voiture (données uniquement)
  render/
    scene.ts materials.ts cameras.ts carView.ts geo.ts
    parts/             wheelParts (pneu, jante, disque, étrier), suspensionParts,
                       powertrainParts (moteur, boîte, pont, échappement), bodyParts (coque, habitacle)
  input/controls.ts    clavier AZERTY/QWERTY avec lissage des pédales
  audio/               voix de la voiture (AudioWorklet), fond sonore de la ville
  city/                plan de la ville, sols, bâtiments, mobilier, circulation, matières, carte (§23)
  ui/                  affichage tête haute, vue technique, réglages, carte, contrôle technique
  main.ts              boucle : pas fixe 240 Hz + interpolation visuelle
tests/                 formules physiques, géométries, assemblage statique
```

Règle de dépendance : `sim` ne connaît ni Three.js (sauf ses types de vecteurs) ni le DOM. Tout véhicule futur est une nouvelle `CarSpec` (données), pas du code.

## 3. Boucle et conventions

- Pas physique fixe **1/240 s** ; la vue est interpolée entre deux pas. Au plus 24 pas par image.
- Ordre d'un pas (`Vehicle.step`) : lecture du châssis → contact/démarreur → pédales/boîte/embrayage → direction → freins → **4 coins** (rayon, pneu, suspension) → aéro → **moteur + chaîne cinématique** (solveur couplé) → réactions de couple sur le châssis → impulsions → `world.step()` (Rapier : gravité, collisions châssis/obstacles).
- Repère châssis : **X avant, Y haut, Z droite**, origine = centre de gravité (sol à y = −0,5 au repos). Angle de braquage positif = virage à gauche. Une roue qui avance tourne autour de −Z.
- Les forces sont appliquées en **impulsions** (F·dt) pour ne dépendre d'aucune sémantique de force persistante de Rapier.

## 4. Moteur (`engine.ts`) — version initiale remplacée, voir §13

- 4 cylindres en ligne, ordre 1-3-4-2, manetons à 0°/180°. Cinématique bielle-manivelle **exacte** : `drop(θ) = r(1−cosθ) + l − √(l²−r²sin²θ)`.
- Couple de gaz de chaque cylindre = forme de pression (compression/détente polytropiques + dégagement de chaleur de Wiebe) × `dDrop/dθ`. La forme est étalonnée pour que le couple **moyen** sur un cycle égale la courbe de couple indiquée (courbe nette + frottement). Elle fournit les oscillations intra-cycle (ralenti irrégulier).
- Le couple est moyenné sur la fenêtre d'angle balayée pendant le pas (le pas physique ne résout pas une impulsion à 7 000 tr/min). Au-dessus de ~4 000 tr/min les pulsations sont donc filtrées ; en dessous elles sont résolues.
- Couple d'inertie des masses alternatives `−m·ω²·x''·x'` inclus.
- Pertes : frottement `c0 + c1·rpm + c2·rpm²`, pompage (frein moteur papillon fermé), remplissage du collecteur (constante 50 ms).
- Ralenti régulé (PI), limiteur avec hystérésis (coupure d'injection), démarreur (couple décroissant jusqu'à 650 tr/min), **calage** sous 280 tr/min.
- La visualisation lit les mêmes grandeurs : angle de cycle `psi`, position de piston `drop(θ_c)`, angle de bielle `asin(r·sinθ/l)`.

## 5. Chaîne cinématique (`drivetrain.ts`)

Moteur → embrayage → boîte à 3 arbres (primaire/secondaire alignés, contre-arbre) → arbre de transmission → pignon d'attaque/couronne → différentiel → 2 demi-arbres → roues arrière.

- **Rapports issus de nombres de dents entiers** (somme constante = entraxe constant), ex. 1re : 43/12, pont : 43/11.
- **Embrayage** : couple « deadbeat » qui égalise les vitesses en un pas, borné par la capacité (fonction de la course de pédale). Collé quand le couple demandé < capacité, patinage sinon. Inclut l'inertie de chaque côté.
- **Boîte** : un passage de rapport passe par le point mort le temps de la synchro. En manuel, passer un rapport embrayage collé est refusé (craquement). Les rapports ne sont jamais « imposés » : un mauvais rapport donne un patinage/calage réel.
- **Différentiel** : décomposition somme (porte-satellites) / différence, résolue en **implicite 2×2** avec la raideur de glissement des pneus (stable quelle que soit la raideur). Types `open` ou `lsd` (précharge + rampes puissance/décélération).
- Inertie ramenée : `I_d = I_arbre·f² + I_primaire·G²`.
- Réactions sur le châssis : couple d'essieu `−(T_entraînement − T_frein)` par roue et réaction du groupe moteur/boîte `T_embrayage·g` (roulis au couple moteur).

## 6. Roues, pneus, suspensions

- **Suspension** : vrai quadrilatère à double triangle (`suspensionGeometry.ts`). La table `z → pose` est précalculée (rapport de motion, gain de carrossage, variation de voie). Le visuel des triangles/fusée utilise la **même table** que la physique.
- **Coin** (`corner.ts`) : lancer de rayon le long de l'axe haut du châssis → pénétration du pneu → `Fz = k·pen + c·pen'`. Masse non suspendue de 32 kg (1 ddl vertical) : sauts de roue possibles. Ressort + amortisseur à 2 pentes + butées + barre anti-roulis. Les forces perpendiculaires à l'axe de suspension et l'effort de suspension sont appliqués au moyeu ; le couple de report contact→moyeu est ajouté.
- **Pneu** (`tire.ts`) : glissement longitudinal borné `κ = (Rω−vx)/max(|vx|,|Rω|,0.5)`, dérive `tanα`, filtrage par longueur de relaxation (0,35 m), glissement combiné normalisé : la force résultante est portée par le vecteur de glissement, courbe `sin(C·atan(Bσ))` (pic en σ=1, chute à 81 %), sensibilité à la charge. L'ellipse de friction est respectée par construction.
- **Roue** : inertie propre, intégration implicite avec la raideur du pneu (stable à l'arrêt), frein à frottement sec régularisé, thermique de disque (fading, rougeoiement visuel).

## 7. Évolution vers la déformation (réalisée à l'étape 7, voir §18 ; notes d'origine)

Prévu, non fait : remplacer le châssis rigide par un maillage de nœuds/poutres (ressorts amortis à rupture plastique) intégré dans le même pas de 240 Hz, avec une transition « rigide pour les roues, poutres pour la carrosserie » ; les points de suspension deviendraient des nœuds. Les `Corner` n'ont besoin que d'un état de châssis (position, vitesse de points) : l'interface `ChassisState` est déjà isolée.

## 8. Rendu

- Géométrie **toujours générée par du code paramétrique** (`render/parts`), séparée par pièce et par matériau ; chaque pièce peut être remplacée plus tard par un GLB sans toucher à la simulation.
- Pneu : profil de section balayé avec **sculpture en géométrie réelle** (rainures longitudinales + lamelles en V, 8 mm de profondeur). Inscriptions de flanc en **relief par normal map** (pas en géométrie).
- Jante : fût de révolution, 5 rayons en Y extrudés avec dish, écrous hexagonaux. Frein : disque ventilé percé (80 perçages, 36 ailettes), cloche, étrier 4 pistons.
- Moteur/boîte/pont : vilebrequin à 5 paliers, pistons à segments, bielles, volant moteur à couronne dentée, pignons à dents trapézoïdales **déphasés pour engrener**, satellites et planétaires.
- Textures : PBR procédurales (albédo + normal + ORM) générées au chargement (aucun fichier binaire dans le dépôt).

## 9. Modèle 3D importé (`render/carModel.ts`)
- `loadCarModel` lit `public/models/car/manifest.json` puis le `.glb` (GLTFLoader + Draco + Meshopt). Absent → carrosserie procédurale inchangée.
- `prepareModel` : (1) matrice modèle→châssis (axes avant/haut, unités, lacet) ; (2) détection des 4 roues par nom (mots entiers, exclusions « steer / arch / well ») et regroupement par quadrant ; (3) **échelle uniforme = empattement physique / empattement du modèle**, alignement des essieux avant/arrière, de la hauteur des centres de roue et du centre latéral ; (4) masquage des roues du modèle ; (5) matériaux : verre du jeu, peinture du jeu (couleur d'origine), le reste conservé ; (6) volant : centre et normale par analyse en composantes principales des sommets, animé avec la direction ; (7) avertissements si échelle, voie ou rayon s'écartent de la physique.
- La physique n'est lue que pour la cible (`FitTarget` : empattement, essieux, hauteur de roue, voie) ; rien n'y est écrit.
- `src/tools/glb.ts` : lecteur/inspecteur GLB sans dépendance (Node), utilisé par `npm run inspect-glb` et les tests.

## 10. Voie, roues et modèle Widebody (étape 1)
**Problème** : le modèle a une voie de 1,62 m (AV) / 1,664 m (AR) pour un empattement de 2,46 m, la physique 1,50 / 1,52 m pour 2,62 m. Recalé sur l'empattement (×1,065), le modèle a 1,725 / 1,772 m de voie et des pneus de rayon 0,357 / 0,373 m, plus larges (0,309 / 0,384 m) que les pneus de la physique : roues rentrées dans les ailes, passages de roue vides.

**Solutions examinées**
1. `trackFit: squash` : écrase la caisse latéralement de 14 % pour rentrer dans la voie physique. Rejeté : déforme la carrosserie (ailes élargies amincies) et ne règle ni le rayon ni la largeur des pneus.
2. Écarter seulement les roues visuelles : rejeté, les triangles, demi-arbres et freins ne seraient plus reliés au châssis et le contact visuel ne correspondrait plus au contact physique.
3. **Retenue : caler la physique sur le modèle** (données dans `sportCoupe.ts`, aucune ligne de code de simulation changée) :
   - voie 1,7254 m (AV) et 1,7722 m (AR), pneus 309/27 R21,5 (AV) et 384/23 R22,5 (AR) mesurés sur le modèle (test `widebody.test.ts` : écart < 5 mm) ;
   - **effets** : transfert de charge latéral ΔFz ∝ 1/voie, donc −13 à −15 % → un peu plus de grip latéral en virage et moins de roulis pour la même accélération ; raideur de roulis (ressorts + barres, ∝ t²) conservée en abaissant les barres antiroulis (6 900 N/m AV, 3 200 N/m AR) ; pneus plus larges (le coefficient d'adhérence maximal reste 1,08, la charge portante et la raideur verticale augmentent) ;
   - rapport final 43/11 → 51/11 : le rapport démultiplication / rayon de roue motrice reste le même (±2 %) donc accélération et vitesse maximale inchangées ;
   - masse totale 1 300 → 1 340 kg (jantes et disques plus grands) : masse suspendue 1 180 kg conservée, fréquences de caisse inchangées ;
   - enveloppe de collision élargie à 1,96 m et allongée au gabarit du modèle.

## 11. Freinage (étape 2, `src/sim/brakes.ts`)
Chaîne simulée de bout en bout : effort de pédale (0..350 N) → servofrein à vide (assistance `1 + gain × vide`, vide du collecteur = 1 − charge moteur, réserve finie de 3 appuis moteur coupé, recharge moteur au ralenti) → maître-cylindre (pression = force / surface, Ø 22,2 mm) → palonnier (répartition avant/arrière réglable, circuits séparés avec retard hydraulique 35 ms à l'application, 60 ms au relâchement) → modulateur ABS par roue → étrier : **force de serrage = (pression − 0,2 bar) × surface des pistons**, **couple = 2 faces × μ(T garniture) × force × rayon effectif**. Frein à main : câble mécanique, couple fixe sur les roues arrière.
- **Thermique** : deux nœuds (piste de friction du disque, garnitures) ; 88 % de la puissance dissipée `|C·ω|` au disque, 12 % aux garnitures ; conduction disque → garniture 18 W/K ; refroidissement convectif `A·(25 + 12·v)` et rayonnement `0,7·σ·A·(T⁴ − T0⁴)`. μ(T) : 0,32 à 20 °C, plateau 0,42–0,43 vers 300–450 °C, fading au-delà de 500 °C (0,18 à 800 °C). Usure de garniture ∝ énergie, plus vite à chaud ; garniture usée jusqu'au métal : μ × 0,3.
- **ABS** : vitesse de référence = roue la plus rapide, ne pouvant décroître que de la décélération mesurée du châssis (accéléromètre) ; par roue : relâche (100 bar/s) si glissement > 17 % ou décélération de roue > 22 m/s², ré-applique (400 bar/s) si < 11 %, sinon maintient. Désactivable (touche B).
- **Visuel** : plaquettes dessinées contre le disque qui s'écartent de 2,5 mm au repos (course réelle ≈ 0,3 mm, amplifiée pour être visible) et se plaquent avec la pression ; épaisseur de garniture visible ; disque qui rougit de 380 à 820 °C.

## 12. Carburant, fuite, incendie, explosion (étape 3, `src/sim/fuel.ts`, `src/sim/damage.ts`)
**Réservoir** : 60 L utiles (69 L géométriques : 13 % d'expansion), en selle derrière l'essieu arrière (0,55 × 0,90 × 0,14 m). La masse de base et la répartition 52/48 sont données pour 30 L ; l'écart de masse est appliqué à Rapier (`setAdditionalMassProperties`) et le couple de pesanteur du carburant `Σ m·r × g − référence` est ajouté au châssis : plein, le nez se cabre légèrement (≈ 390 N·m) et l'essieu arrière est plus chargé, la voiture s'allège de l'arrière en consommant.

**Consommation** (pas de table) : `débit = P_indiquée / (η_ind × PCI)` avec `P_indiquée = couple indiqué moyen × ω`, `η_ind = 0,20 + 0,14·charge^0,6`, PCI 43 MJ/kg. Résultats vérifiés : ≈ 49 L/h et 290 g/kWh à 6 000 tr/min pleine charge, ≈ 0,7 L/h au ralenti ; coupure d'injection en décélération (> 1 500 tr/min pied levé) et au limiteur. *Approximation* : le couple moteur n'est pas encore lié à cette coupure (étape 4 : combustion par pression de cylindre).

**Ballottement** : surface libre plane de pentes (sx, sz), chaque pente suit un oscillateur amorti vers la pente d'équilibre `−g_app,x/g_app,y` (g_app = g − a mesurée sur le châssis), pulsation propre du premier mode d'un réservoir rectangulaire `ω² = (π g/L)·tanh(π h/L)` (≈ 4 rad/s), amortissement 0,12 (chicanes). Le volume est conservé exactement (résolution de la hauteur de référence sur une grille 14 × 10), ce qui donne la profondeur en tout point, le centre de gravité du liquide et la zone mouillée. En chute libre (g_app < 1,5 m/s²) le liquide flotte.

**Pompe** : la crépine est à un point fixe du fond ; si la profondeur au-dessus d'elle < 6 mm (virage serré à bas niveau, freinage, apesanteur) ou si < 0,15 L restent, la pompe aspire de l'air : après 0,6 s de réserve dans les durites le moteur n'est plus alimenté (`Engine.fuelStarved`), il ralentit et cale ; panne sèche = même mécanisme.

**Fuite** : orifices (touche L, ou choc violent : ΔV équivalent > 6 m/s, intégrale des forces de contact Rapier / masse sur 0,15 s) ; débit de Torricelli `Q = 0,62·A·√(2·g_app·h)` avec la profondeur locale ; le carburant tombe au sol à la position monde de l'orifice décalée par la vitesse (traînée derrière la voiture), forme des flaques d'épaisseur 2,5 mm qui s'étalent à 0,5 m/s, s'évaporent à 0,3 L/h/m². Conservation vérifiée : perdu = flaques + évaporé.

**Allumage** : manuel (O), étincelles d'un choc (probabilité jusqu'à 0,6 selon ΔV), échappement brûlant (taux `0,08/s × (T−400)/300`), disque de frein > 700 °C. Une nappe en feu brûle à 0,055 kg/m²/s et allume ses voisines ; une flamme accrochée à la fuite léche le réservoir.

**Explosion** : la fraction du réservoir engloutie par le feu chauffe la paroi du ciel gazeux (seule la partie non mouillée chauffe vite : `C = 7 800·u + 300` J/K, u = fraction vide) ; à 300 °C : explosion si u ≥ 0,15, sinon (réservoir plein) rupture en grosse fuite enflammée. Énergie : masse participante `0,08·m_carburant + 0,0021·V_vide` ; ΔV du souffle `14·√(m/2,9)` m/s (≈ 14 m/s à 45 L) appliqué à la voiture (impulsion + moment, le réservoir étant derrière le CG) et aux corps dynamiques en `(3/r)^1,6` ; rayon de boule de feu `2,9·m^(1/3)`. Dégâts : moteur, pneus (adhérence), durites de frein, carbonisation, selon l'intensité du feu ; l'épave brûle 30 s.

**Ravitaillement** : 0,9 L/s, voiture arrêtée, moteur coupé, pas de feu (touche P).

## 13. Moteur physique (`src/sim/engine.ts`, `gas.ts`, `flame.ts`, `fuelRail.ts`, `liquid.ts`)
Sous-pas ≤ 2° de vilebrequin et ≤ 0,25 ms ; gaz et mécanique avancent ensemble.
1. **Réservoir** (`liquid.ts`) : Saint-Venant sur 14 × 10 cellules, grille décalée, flux limités (épaisseur ≥ 0, masse exacte), plafond par contre-pression, dispersion `tanh(kh)/kh`.
2. **Circuit d'essence** (`fuelRail.ts`) : `dp/dt = (Q_pompe(U, p) − Q_injecteurs) / souplesse`, régulateur 3 bar ; injecteur `ṁ = Cd·A·√(2ρΔp)`, durée calculée par le calculateur d'après l'air du cycle précédent.
3. **Évaporation** : sur la soupape chaude (9 ms), puis des gouttelettes dans le cylindre (d'autant plus vite que le gaz est chaud, 350 kJ/kg prélevés au gaz). Seule la vapeur brûle.
4. **Air** : papillon (orifice compressible) → collecteur → conduits (inertie) → soupapes ; air, vapeur et gaz résiduels suivis séparément, refoulement compris.
5. **Flamme** (`flame.ts`) : noyau à l'étincelle, entraînement `ρ_u·A_f·(u' + S_L)`, combustion à l'échelle de Taylor `τ = λ_T/S_L`, `A_f` = sphère coupée par la culasse, le piston et la chemise ; `S_L(T, p, richesse, résiduels)`.
6. **Chaleur** : `min(essence, air/14,7) × 43 MJ/kg × 0,97`. **Gaz** (`gas.ts`) : énergies NASA, dissociation à l'équilibre (table T × p), deux zones à la même pression.
7. **Parois** : Woschni complet (terme de combustion), coefficient publié. **Cliquetis** : intégrale `∫dt/τ` de Douaud et Eyzat ; le calculateur retarde l'allumage.
8. **Mécanique** : `J(θ)·α = Σ F_gaz·x' − Σ m·x'·x''·ω² − frottements − charge` ; effort de bielle, poussée latérale et couple par cylindre exposés. Travail échangé avec la pression moyenne du sous-pas : énergie conservée.
9. **Échappement** : volume + silencieux, contre-pression et température.
`traces[c]` relève chaque cylindre tous les 4° (affichage) ; `power` et `work` donnent le bilan d'énergie. La courbe de couple de la fiche ne sert qu'aux tests.

## 14. Électricité (`src/sim/electrical.ts`) et démarrage à l'élan
- Batterie 12 V 50 Ah : `U_vide = 10,6 + 2,1·SOC^0,45`, résistance interne `9 mΩ + 50 mΩ·(1−SOC)^2,5`, santé (dégâts) qui réduit tension et capacité.
- Démarreur (moteur CC, couronne/pignon 12) : `I = (U_vide − U_consommateurs − k·12·ω) / (R_induit + R_interne)` ; couple = `k·12·I`. Contacteur à hystérésis : retombe sous 5,5 V en charge (« clic-clic »), recolle au-dessus de 8 V.
- Alternateur (rapport 2,6, 90 A, 14,2 V régulés) : alimente les consommateurs et recharge ; prélève `U·I/0,65/ω` de couple. Consommateurs : contact 8 A, pompe 6 A, injection 6 A, phares 12 A, feux stop 3 A.
- Calculateur : sous 6,5 V plus d'injection ni d'allumage.
- **Démarrage à l'élan** : aucun script. Le solveur de transmission (§5) entraîne le vilebrequin depuis les roues ; dès 90 tr/min avec contact, carburant et tension, injection et allumage sont actifs ; le moteur est « démarré » au-dessus de 420 tr/min. Trop lent : compression qui retient, à-coups, arrêt.

## 15. Alertes de télémétrie (`src/ui/alerts.ts`)
| Grandeur | Orange | Rouge |
|---|---|---|
| Essence | < 7 L | < 3 L, fuite, vidange > 0,3 L/s |
| Pompe | — | à sec |
| Feu / paroi réservoir | nappe en feu / > 80 °C | feu sur la voiture / > 150 °C ou > 30 °C/s |
| Régime | > 7 000 tr/min | rupteur ; < 500 moteur tournant |
| Pression cylindre | > 75 bar | > 90 bar |
| λ (moteur tournant) | hors 0,8–1,15 | hors 0,7–1,4 |
| Échappement | > 1 000 °C | > 1 150 °C |
| Tension (moteur tournant) | hors 13,2–14,8 V | hors 12,4–15,2 V |
| Tension (contact seul / démarreur) | < 12,0 / < 9 V | < 11,5 / < 7 V, chute > 3 V/s |
| Charge batterie | < 50 % | < 25 % |
| Témoin de charge | — | alternateur inactif contact mis |
| Disques | > 450 °C | > 650 °C ou > 60 °C/s |
| Garnitures | > 400 °C ou < 4 mm | > 550 °C ou < 1,5 mm |
| Vide servo | < 40 % | < 15 % |
| Circuits de frein | > 100 bar | circuit perdu (ou > 130 bar) |
| Glissement long. / dérive | > 0,12 / > 8° | > 0,25 / > 14° |
| Patinage embrayage (pédale relâchée) | > 150 tr/min | > 800 tr/min |
| Choc ΔV | > 3 m/s | > 6 m/s |
| Santés moteur / pneus / freins / batterie | < 60 / 70 / 60 / 70 % | < 20 / 40 / 30 / 30 % |
| Carbonisation | > 10 % | > 30 % |
Température des pneus : sera ajoutée avec le modèle thermique des pneus (étape 6).

## 16. Mécanique visible (`src/render/mechanics.ts`, `focus.ts`, `parts/cutawayParts.ts`, `ui/techUi.ts`, `ui/techPanel.ts`)
- **Lecture seule** : le rendu ne modifie jamais la simulation. `Engine.traceP/traceT` relèvent pression et température du cylindre 1 tous les 4° ; les quatre cylindres lisent ce relevé à leur propre phase.
- **`VisualClock`** : intègre les vitesses réelles multipliées par un même facteur k (≤ 1) pour que l'arbre le plus rapide reste sous ~8 rad/s à l'écran. Rapports, phases et engrènements sont donc conservés.
- **`Focus`** : chaque pièce porte la liste de ses systèmes ; hors sujet, elle passe en matière « radiographie » (ou disparaît si `hide`). Passer par `focus.setMaterial` pour changer la matière d'une pièce.
- **`FlowLine`** : billes le long d'une courbe, vitesse et sens = débit ou intensité.
- **`LivePip`** : second rendu (calque 1) limité au groupe moteur, dans un coin de l'écran pendant la conduite.
- **Ajouter une étiquette** : une entrée dans `Mechanics.buildLabels`.

## 17. Transmission et pneus (`src/sim/drivetrain.ts`, `src/sim/tireState.ts`)
- Embrayage : P = C·Δω ; garniture 420 J/K, volant + plateau 3 900 J/K ; μ(T) stable jusqu'à 250 °C, 55 % à 450 °C ; usure accélérée au-delà de 300 °C.
- Synchro : durée = 0,08 s + J·Δω / 55 N·m (davantage s'il est usé). Sans embrayer : −3 % et plus par craquement, passage en force au 3e essai en 2 s (−15 %), rapport perdu à 0 %.
- Pneu : 50 % de la puissance de glissement dans 1 mm de gomme, convection ≈ 10 + 3·v W/(m²·K), conduction vers la carcasse et la route ; P·V = nRT ; μ maximal entre 70 et 105 °C ; usure 0,4 mm par MJ/m².
- Traces (`render/skidMarks.ts`) : noirceur = puissance de glissement / surface balayée (kJ/m²).

## 18. Carrosserie déformable et portières (`src/sim/body.ts`, `materials.ts`, `panels.ts`)
- **Points et structure** : `CrashBody` place ~280 points sur la silhouette de la caisse. Chaque pièce (`Member`) est un tube : poussé en bout, il s'écrase en accordéon avec l'effort moyen de Wierzbicki et Abramowicz `P = 13,06·σ₀·t^(5/3)·b^(1/3)` et un pli tous les `2H = 1,97·(b²·t)^(1/3)` ; poussé au milieu, il plie à `F = 8·Mp/L`.
- **Un pas** : 8 sous-pas (1 920 Hz) sur une copie locale des vitesses. Pour chaque point qui pénètre un obstacle : effort `k·δ` tant qu'il est sous la résistance, sinon le point recule (déformation définitive) et l'effort plafonne. Il entraîne ses voisins (0,95 m en long, 0,5 m en travers). Les impulsions sont ensuite appliquées aux corps Rapier. Les boîtes Rapier du châssis ne sont plus que le noyau rigide.
- **Poteaux** : plus étroits que l'écart entre deux points, ils s'appuient sur la largeur de tôle de chaque point (`poleDepth`).
- **Conséquences** (`Vehicle.consequences`) : déplacement de la tôle à l'endroit de chaque pièce → optique cassée, câble pincé, radiateur percé, batterie, moteur, vitres, réservoir (percé seulement si la tôle l'atteint).
- **Panneaux** : `HingedPanel` intègre l'angle d'ouverture (inertie, pesanteur apparente, vent, crans, butée, main). Arraché, il devient un corps Rapier (`addDebris`).
- **Rendu** : `bodyPanels.ts` découpe le GLB en pièces mobiles, `deform.ts` applique la tôle aux sommets et ajoute les plis (`A = λ·√ε/π` : la tôle comprimée ne raccourcit pas, elle ondule). Recalculé seulement quand `crash.version` change.

## 19. Faisceau, éclairage, refroidissement, arbres (`src/sim/harness.ts`, `cooling.ts`, `ElasticDriveline`)
- **Circuits** : `I = U / (R_appareil + R_câble)`, `R_câble = ρ·L/S`. Fusible : chaleur `(I / 1,35·calibre)²`, constante de temps 0,6 s. Filament : `R ∝ T^1,2`, rayonnement `T⁴`, flux `∝ T^8,8` (soit environ `U^3,4`).
- **Refroidissement** : trois masses (bloc 46 kJ/K, eau, huile) ; radiateur `UA ∝ débit d'air^0,62`. Viscosité d'huile par la loi de Vogel : elle module les frottements du moteur.
- **Demi-arbres** : `τ = k·θ + c·θ̇`, `k = G·π·d⁴/(32·L)`. Couronne, planétaires, roues et embrayage résolus ensemble en implicite (stable avec la raideur des pneus).

## 20. Direction (`src/sim/steering.ts`, `render/linkages.ts`)
- **Inconnue** : la position de la crémaillère. Le volant (inertie, frottement, main) lui est relié par une barre de torsion ; l'assistance suit le couple mesuré dans cette barre et dépend de la vitesse et de la tension du réseau.
- **Roues** : pour chaque position de crémaillère et de suspension, `SteerLinkage.solve` cherche l'angle de braquage qui garde la longueur de la biellette. Ackermann, braquage induit par le débattement et effet d'une biellette pliée en sortent sans formule dédiée.
- **Retour** : chasse mécanique et chasse pneumatique du pneu donnent le couple au pivot, ramené à la crémaillère par le rapport cinématique. 8 sous-pas par pas de 1/240 s.

## 21. Pneus crevés (`src/sim/tireState.ts`, `render/tireShape.ts`)
- La pression vient de la masse d'air et de sa température ; un trou la laisse partir au débit d'un orifice (sonique puis subsonique). À plat, la carcasse chauffe et se déchire selon l'effort et la vitesse, puis la jante porte.
- Le nuanceur du pneu écrase la bande de roulement contre le plan de contact relevé par la physique (bordure comprise) et gonfle le flanc d'autant.

## 22. Habitacle, coupe et son
- `render/cockpit.ts` : planche de bord, instruments à aiguilles, volant sur l'axe de la colonne, pédales, levier relié aux tringles de boîte (`mech.shift`), écran central. `render/seeThrough.ts` : un plan de coupe partagé par toutes les matières de la caisse, un fantôme transparent derrière lui.
- `render/mirrors.ts` : une seule vue arrière, dessinée une image sur deux dans un coin de l'écran puis copiée ; chaque glace y lit la direction réfléchie pour l'œil du conducteur, selon son orientation et sa courbure. Rien n'est calculé hors de la vue intérieure.
- `audio/voice.worklet.js` : la pression sonore du moteur vient du débit des soupapes calculé avec les pressions de cylindre ; pneus, vent, démarreur, chocs. `audio/citySound.ts` : rumeur, vagues, voitures qui passent (Doppler), klaxons.
- `sim/audit.ts` : générateur qui essaie une voiture neuve sur une piste vide, par tranches de moins de 100 ms.

## 23. Ville (`src/city/`)
- **Un seul plan** (`layout.ts`, `roads.ts`) : rues, volumes, enseignes, mobilier, voitures, rubans de route, lieux. Physique, dessin, circulation et carte le lisent tous ; ce qu'on voit est ce qu'on touche. Tirage au sort à graine fixe : la ville est la même à chaque partie.
- **Physique** (`physics.ts`, `sim/world.ts`) : 10 000 obstacles, mais seuls ceux à moins de 70 m existent dans Rapier (`PhysicsWorld.follow`). Relief par fonction (`Terrain`), dalles et maillages pour les sols porteurs. Un poteau cède au-delà de son effort de descellement (`Prop.breaks`, `Vehicle.onSnap`) et devient un corps libre.
- **Sols** (`streets.ts`) : les surfaces au même niveau sont découpées en cases (dernier peint gagnant) puis regroupées, pour éviter le scintillement de deux plans superposés. Marquage au sol, usure, plaques et lumière des lampadaires sont calculés dans le nuanceur (`groundMaterial`) à partir des coordonnées de chaussée.
- **Bâtiments** (`buildings.ts`, `facadeMaterial`) : une matière unique, 19 images de façades et de toits dessinées au lancement dans une texture à étages ; derrière chaque vitre, le nuanceur calcule une pièce en perspective.
- **Instances** (`pools.ts`, `life.ts`) : palmiers, arbres, mobilier et voitures en deux niveaux de détail, liste refaite quand la caméra bouge de 7 m. À moins de 27 m, ce qui peut bouger reçoit un corps endormi. Voitures heurtées : creux et plis dans le nuanceur, selon l'impulsion reçue.
- **Circulation** (`traffic.ts`) : modèle du conducteur intelligent de Treiber, feux décalés, priorité au carrefour. Près du joueur, chaque voiture est un corps de sa vraie masse poussé à la vitesse voulue ; dès qu'un choc l'en écarte, elle devient libre.
- **Ombres** (`render/cityShadow.ts`) : une carte de toute la ville est rendue une fois par heure choisie, et une carte proche (±95 m) quand la voiture a bougé de 26 m. Lues par toutes les matières éclairées via `CITY_SHADOW` ; l'ombre fine de la voiture reste dynamique. Bord doux : 6 à 9 lectures cherchent ce qui cache le soleil, sa distance × `uSunSize` donne la largeur du flou (9 à 16 lectures).
- **Relief** (`relief.ts`) : hauteur choisie pour chaque carrefour, qui reste plat ; entre deux, pente constante et raccords paraboliques de 15 m. La surface est bilinéaire sur un quadrillage dont les lignes suivent les rues : `lift(x, z)`. Sols, trottoirs, physique et bâtiments sont découpés sur ces lignes (`drape`), donc identiques à 2 mm près. Un bâtiment est posé au plus haut de son emprise et descend jusqu'au plus bas (`Volume.foot`). Au nord, `groundHeight` part de l'altitude de la dernière rue ; la route des collines a ses talus (`banked` : 40° au plus en déblai, 33° en remblai), qui rejoignent le terrain sans marche.
- **Ajouter un lieu** : une ligne dans `plan.places` (`layout.ts`) suffit ; il apparaît sur la carte.

## 24. Chaîne d'image (`src/render/pipeline.ts`, `hdr.ts`)
Scène en demi-flottants (anticrénelage 4×) → distance de chaque pixel → occlusion ambiante à demi-définition → brume en volume au quart → composition → objets « en second » (calque `LATE` : mer, pluie, fumée, halos, gouttes) qui lisent image et distance → éclat (pyramide de 6 niveaux) → exposition, courbe ACES, tramage → lissage FXAA → écran.
- **Tout est en lumière de scène** : aucune matière n'écrit une couleur d'écran. Une couleur choisie à l'œil passe par `toScene` / `sceneOf` (inverse exact de la courbe) ; `toneMapped: false` est converti tout seul par `keepScreenColors`.
- **Vues annexes** : rétroviseurs, fenêtre moteur, réflexions ont chacune leur cible ; ne jamais dessiner directement sur le canevas.
- **Lectures dans une boucle** : toujours `textureLod` ou `texelFetch` (Direct3D refuse les gradients dans une boucle).
- **Lumières** : ne jamais en ajouter, retirer ni masquer en cours de jeu (recompilation de toutes les matières) ; mettre l'intensité à zéro.
- Au démarrage, `Pipeline.warm` confie toutes les matières d'un coup à la carte graphique, qui les compile en parallèle derrière l'écran de chargement (avancement affiché) ; sans cela la première image figerait la page.

## 25. Ciel et météo (`atmosphere.ts`, `clouds.ts`, `air.ts`, `weather.ts`, `skies.ts`)
- **Atmosphère** : trois tables (transmission, diffusion multiple, ciel vu du sol), refaites seulement quand l'heure ou les poussières changent. `skyAt(d)` les relit partout.
- **Nuages** : bruit 3D de 64³ calculé au lancement ; voûte hémisphérique refaite par tuiles (une par image), avec fondu entre deux voûtes. Le même champ de densité donne l'ombre au sol (`uShade`).
- **Air** : `airTo(d, t)` rend la lumière ajoutée et la part transmise ; la passe volumétrique y ajoute les ombres, les phares et le lampadaire le plus proche.
- **`Skies.refresh`** dérive toutes les lumières (soleil, ambiance, exposition, liseré) du temps qu'il fait ; `bakeEnv` refait l'éclairage d'ambiance pendant les transitions.
- **Ajouter un temps** : une ligne dans `WEATHERS`.

## 26. Eau (`wet.ts`, `rain.ts`, `planar.ts`, `windshield.ts`, `city/sea.ts`, `city/waves.ts`, `sim/surfaces.ts`, `sim/flotation.ts`)
- **Flaques** : le même bruit entier est écrit en TypeScript (`puddle`) et en GLSL (`PUDDLE_GLSL`) ; le pneu sent la flaque qu'on voit. `wetGrip` : film mince, puis part de charge portée par l'eau `(v / 6,35·√p)²` au-delà de ce que les sculptures évacuent.
- **Pluie** : vue de dessus de la ville (±46 m, refaite tous les 14 m) lue par les gouttes, les éclaboussures et le sol : à l'abri d'un pont, tout reste sec.
- **Réflexion plane** : caméra retournée par le plan des quatre roues (ou de la mer), coupe oblique au ras du miroir, versions réduites pour le flou.
- **Mer** : `waves.ts` est la seule table des vagues (dessin, écume, flottaison, caméra). Caustiques : grille de 150 × 150 rayons déviés, intensité = surface avant / surface après.
- **Flottaison** : 10 colonnes, poussée au centre de la partie immergée, valable à toute inclinaison ; débit d'entrée `√(2gh)`.

## 27. Reflets, matières et particules
- `render/surround.ts` : cube de 128² pris au centre de la voiture, une face par image, puis filtré par rugosité ; donné aux seules matières de la voiture.
- `city/reliefMaps.ts` : normale, rugosité et creux calculés au lancement par la carte graphique, à partir des dessins existants.
- `render/gpuParticles.ts` : quatre textures flottantes par champ (position et âge, vitesse et durée, tailles, couleurs) ; naissances déposées dans une petite texture. `Field` (dans `fuelFx.ts`) choisit carte graphique ou processeur selon la qualité ; ceux qui émettent n'en savent rien.
