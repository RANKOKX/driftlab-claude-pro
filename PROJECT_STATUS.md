# État du projet

_Dernière mise à jour : 30 décembre 2026 — session 6._

## Session 3 — physique réelle, par étapes (chantier demandé après publication du Widebody)
| Étape | Contenu | État |
|---|---|---|
| 1 | Défauts visuels + voie/roues calées sur le modèle | ✅ fait |
| 2 | Freinage réel : hydraulique, servofrein à vide, thermique, fading, usure, ABS, frein à main | ✅ fait |
| 3 | Carburant : réservoir, consommation, ballottement, fuite, flaque, incendie/explosion, ravitaillement | ✅ fait |
| 4 | Moteur par pression de cylindre + électricité (batterie, démarreur, alternateur, démarrage à l'élan) + alertes rouges + retours visuels | ✅ fait |
| 4 bis | Mécanique visible : vue technique, moteur écorché, circuits, traces de gomme, fumée | ✅ fait |
| 4 ter | Moteur entièrement physique : liquide, pompe, injection, flamme, pistons, vilebrequin ; chaîne visible jusqu'aux roues | ✅ fait |
| 5 | Transmission : embrayage thermique, synchros, forçage avec dégâts, différentiel visible et échauffement du pont | ✅ fait |
| 6 | Pneus (température, usure, pression), transfert de charge visible | ✅ fait |
| 7 | Carrosserie déformable, portières, faisceau électrique complet, phares réels, refroidissement et huile, arbres élastiques, roues contre obstacles | ✅ fait |
| 8 | Direction à crémaillère, crevaisons, habitacle relié à la mécanique, coupe « voir à travers », son, manette, réglages, contrôle technique, ville | ✅ fait |
| 9 | Image en lumière réelle, ciel et météo calculés, mer, reflets, matières en relief, particules de la carte graphique, relief sous la ville, route mouillée | ✅ fait |

### Étape 9 — faite : l'image, le ciel, l'eau et le relief
| Demandé | Ce qui a été fait |
|---|---|
| Normal mapping, roughness map, ambient occlusion (matières) | Cartes de normales, de rugosité et de creux tirées des 19 façades et des 8 sols ; embrasures de fenêtre en vraie profondeur |
| Ambient occlusion (écran) | Calculée à partir de la profondeur, de quelques centimètres sur une pièce à 1,7 m au coin d'une rue |
| Soft directional shadows | Le bord d'une ombre s'élargit avec la distance à ce qui la projette, d'après la taille apparente du soleil ; encore plus dans la brume |
| Surface scattering | Soleil à travers les feuilles, les crêtes des vagues, les nuages et la fumée |
| Planar reflection | La scène est redessinée sous la route détrempée ou sous la mer ; en plus, la rue réelle se reflète dans la carrosserie |
| Water caustics | Les rayons du soleil sont réellement déviés par les vaguelettes ; là où ils se resserrent, le fond s'éclaire |
| Fresnel rim light | Liseré de ciel en vue rasante, et liseré de soleil à contre-jour |
| Volumetric meteo : fog, rain, cloud | Brume en volume avec rayons de lumière et faisceaux des phares ; pluie arrêtée par les toits et les ponts, éclaboussures, gouttes sur les vitres et la peinture ; nuages en volume, avec leur ombre au sol |
| Emissive bloom | Les sources plus fortes que le blanc débordent, elles seules |
| ACES Filmic | Une seule courbe, appliquée à la fin d'une image calculée en lumière réelle |
| Atmospheric scattering | Air, poussières et ozone sur une planète ronde (méthode de Hillaire) : ciel, couchers de soleil, voile des lointains |
| Gerstner waves | Six vagues ; la même table sert au dessin et à la flottaison |
| GPU particles en qualité haute | Position, vitesse et âge dans des textures ; elles suivent les tourbillons de l'air et les étincelles rebondissent sur ce que montre l'écran ; flammes, boule de feu et suie redessinées |
| Relief réaliste | Rues en pente, carrefours à plat, montagnes à l'est et au sud ; route des collines en déblai et en remblai ; dessin et physique partagent les mêmes lignes |

- **Côté voiture** : adhérence sur sol mouillé et aquaplanage (loi de Horne), eau qui freine les roues et refroidit gomme et freins, essuie-glaces menés par un moteur électrique du faisceau, coque qui flotte puis se remplit.
- **Vérifié** : tests (`npm test`, dont neuf nouveaux sur la pluie, la mer et les essuie-glaces), construction, images de chaque temps, de chaque heure et de chaque qualité.
- **Non vérifié** : fluidité sur une vraie carte graphique (ici le rendu est logiciel) ; sons de pluie, de vent et de tonnerre jamais écoutés.
- **Simplifié** : les nuages sont calculés comme une voûte (on ne les traverse pas) ; la réflexion de la route suit un seul plan, celui des roues ; les autres voitures ne glissent pas davantage sous la pluie ; pas de lumière rebondie d'un mur à l'autre.

### Étape 8 — faite : tout est relié, et il y a où rouler
| Avant | Maintenant |
|---|---|
| Angle des roues imposé (Ackermann) | Volant → colonne et barre de torsion → pignon → crémaillère → biellettes de longueur fixe → pivots ; l'assistance électrique pousse selon la torsion ; l'autoalignement des pneus ramène le volant ; une biellette peut casser |
| Pneu = pression et usure | Masse d'air enfermée, trou, carcasse : crevaison lente, éclatement, lambeaux, jante nue, roue arrachée ; le pneu dessiné s'écrase sur le vrai plan de contact |
| Tableau de bord du modèle 3D, figé | Poste de conduite construit pour la simulation : aiguilles, voyants, volant, pédales, levier, frein à main, écran, rétroviseurs qui reflètent la route |
| Deux vues séparées | Une seule mécanique ; un plan de coupe avance dans la voiture (curseur), dans toutes les vues |
| Muet | Son calculé à partir du débit des soupapes, des pneus, du vent et des chocs ; circulation et vagues |
| Plaine quadrillée | Ville d'environ 1,7 × 1,4 km, collines, plage, port : 88 pâtés de maisons, 13 × 9 rues, autoroute, ponts, parking à étages, circulation, nuit |

- **Contrôle technique** : 23 mesures sur 23 dans les plages de vraies voitures (démarreur 238 A, ralenti 859 tr/min, 171 ch, 83 bar, 0-100 en 8,9 s, 100-0 en 40,1 m, 0,96 g, mur à 56 km/h écrasé de 60 cm, trou de 2 mm à plat en 49 s…). Les seuils du programme sont ceux affichés.
- **Défauts trouvés dans la version précédente, corrigés** : ABS qui restait relâché à basse vitesse et boîte automatique qui poussait au freinage (100-0 en 64,6 m) ; masse des roues oubliée à l'horizontale (la voiture accélérait et freinait comme si elle pesait 160 kg de moins, 11,6 % d'écart d'énergie, 0,8 % aujourd'hui) ; alternateur trop faible au ralenti (12,5 V, 14,1 V aujourd'hui) ; silencieux qui dépassait sous le bouclier au lieu de finir dans les canules. L'adhérence des pneus a été relevée (μ 1,08 → 1,19) pour garder des performances réalistes avec la vraie masse.
- **Vérifié** : tests (`npm test`), pilote automatique sur le boulevard, la bretelle, l'autoroute, la rivière, la jetée, les collines et la rampe du parking sans que la tôle touche ; images de chaque lieu, de jour et de nuit.
- **Non vérifié** : le son n'a été que mesuré (niveaux, spectres), jamais écouté ; la fluidité sur une vraie carte graphique n'a pas pu être mesurée (rendu logiciel ici).
- **Simplifié** : pas de piétons ; les autres voitures suivent leur voie et n'ont pas de moteur simulé (masse, élan et froissement seulement) ; tôle qui ne se déchire pas ; gaz sans mouvement 3D ; l'eau ne noie le moteur qu'en tombant à la mer.

### Étape 7 — faite : la caisse est faite de matière
| Avant | Maintenant |
|---|---|
| Caisse = une boîte rigide | 280 points de tôle reliés à 27 pièces de structure (longerons, absorbeurs, pieds, barres de portières…) ; l'effort vient du pliage de chaque tube, calculé avec sa section, son épaisseur et sa nuance d'acier |
| Choc = rebond du moteur physique | La tôle s'enfonce, garde ses plis et absorbe l'énergie ; le noyau rigide (moteur, habitacle) n'intervient qu'ensuite |
| Portières, capot, coffre dessinés | Quatre panneaux avec masse, charnière, crans, serrure, vitre ; ils s'ouvrent, claquent, se coincent ou s'arrachent |
| Consommation électrique forfaitaire | 13 circuits : fusible, section et longueur de câble, chute de tension, filament des ampoules, court-circuit, fil coupé |
| Phares décoratifs | Lumière proportionnelle au flux de chaque ampoule ; mode nuit |
| Parois du moteur à température fixe | Bloc, eau et huile échangent leur chaleur ; radiateur, thermostat, ventilateur ; radiateur percé → surchauffe → casse |
| Transmission infiniment rigide | Demi-arbres qui se tordent (raideur d'un arbre plein de 27 mm) |
| Roues qui traversent les murs | Contact de roue latéral, biellette qui plie (roue faussée), pneu qui éclate |

- **Comparaison au réel** : mur rigide à 56 km/h → 57 cm d'écrasement ; les rapports de crash-tests NCAP de la NHTSA consultés donnent 42 à 64 cm selon les modèles. Serrures : résistance au-dessus du minimum légal FMVSS 206 (11 000 N en long, 8 900 N en travers).
- **Vérifié** : 172 tests, énergie absorbée par la tôle entre 75 et 105 % de l'énergie du choc, 0-100 km/h 8,0 s, coût de calcul inchangé.
- **Pas simulé** : tôle qui se déchire, fluage du plastique, occupants. (Pare-chocs détachables et son : étape 8.)

### Étape 4 ter — faite : plus aucun raccourci entre l'essence et les roues
| Avant | Maintenant |
|---|---|
| Durée de combustion imposée (loi de Wiebe) | Front de flamme qui se propage : vitesse chimique × turbulence × surface réelle dans la chambre |
| Chaleur ajoutée à un gaz « moyen » | cp réels (polynômes NASA), dissociation de CO2 et H2O, deux zones (gaz frais / brûlés), réaction limitée par l'oxygène |
| Essence ajoutée en proportion de l'air | Pompe → rampe à 3 bar → injecteur (Bernoulli) → évaporation (soupape chaude, puis cylindre) |
| Réservoir : plan incliné oscillant + ondulation décorative | Équations de Saint-Venant : vraies vagues, fond découvert, plafond ; volume exact |
| Couple moyen par pas, régime constant pendant le pas | Newton sur chaque piston → effort de bielle → couple sur le vilebrequin, par sous-pas de 2° au plus |
| Coupure scriptée « plus d'essence » | La crépine aspire de l'air, la pression tombe, le mélange s'appauvrit, la flamme s'éteint |
| Réinitialiser relançait le moteur au ralenti | Un moteur qui tourne continue de tourner, sinon il faut le démarrer |

- **Essais** : boutons Bougie 1–4 et Pompe dans la vue technique. Le cliquetis, l'avance optimale, le ralenti irrégulier avec trop de croisement de soupapes sortent du calcul.
- **Vérifié** : 1er principe fermé à mieux que 1 % (0,01 % sur un 0-150 km/h), flamme adiabatique dans la plage publiée (≈ 2 270 K), couple à ±12 % de la fiche de 1 500 à 6 500 tr/min, ralenti 851 tr/min, 0-100 km/h 8,1 s (8,2 s avant), même coût de calcul.
- **Corrélations empiriques conservées** (publiées, comme dans les logiciels de motoristes) : vitesse laminaire (Metghalchi et Keck), échange aux parois (Woschni), délai d'auto-inflammation (Douaud et Eyzat), frottements. Un seul réglage de combustion : turbulence = 0,5 × vitesse du piston. La respiration (soupapes, silencieux) est calée sur la courbe de couple.
- **Pas simulé** : mouvement 3D des gaz (CFD). (Refroidissement, huile et torsion des arbres : ajoutés à l'étape 7.)

### Étapes 4 bis, 5 et 6 — faites (retours de Monsieur Pezzoli : « on ne voit ni moteur, ni carburant, ni éléments techniques »)
**Pourquoi on ne voyait rien** : pistons et bielles étaient dessinés 1,05 m trop en avant et 24 cm trop bas (position du moteur ajoutée deux fois) ; l'arbre intermédiaire de la boîte tournait autour du mauvais axe ; les nervures du réservoir étaient posées au milieu de l'habitacle ; tout le reste était gris translucide, caché derrière la touche `X`. Corrigé.
- **Vue technique** (`Entrée`, ouverte au lancement) : 7 onglets, étiquettes reliées aux pièces, panneau avec schéma animé et valeurs, zoom au clic, ralenti général (`9`).
- **Moteur** : bloc coupé, gaz colorés d'après la pression et la température calculées, étincelle, injection, papillon, chaîne de distribution, courroie, collecteur qui rougit ; courbe de pression réelle du cylindre 1.
- **Carburant** : pompe, conduite, rampe, injecteurs ; vitesse des billes = débit. **Électricité** : batterie (niveau de charge), démarreur avec pignon lanceur, alternateur bobiné, câbles avec sens et intensité du courant. **Freins** : servofrein, maître-cylindre, bloc ABS, conduites éclairées par la pression, flexibles, pistons d'étrier, garnitures.
- **Transmission** : disque qui se décolle, repères jaunes de patinage, manchons de synchro, chemin du couple en vert, marche arrière à pignon intermédiaire, différentiel ouvert à pignons coniques. Physique : température et usure de garniture, durée de synchronisation selon l'écart de vitesse, synchros qui s'abîment, passage en force au 3e essai, surrégime mécanique, huile de pont.
- **Pneus** : température de surface et de carcasse, pression (gaz parfaits), usure, éclatement ; adhérence qui en dépend. Flèches de charge et d'adhérence sur chaque roue.
- **Réalisme** : traces de gomme dont la noirceur suit l'énergie de frottement au sol, fumée en volutes selon la température de contact, miettes de gomme, vapeur d'échappement, feux stop.
- **Vérifié** : tests, build, captures d'écran de chaque vue ; 0-100 km/h, freinage 150-0 et virage comparés à la version précédente (écart < 1 %).
- **Approximations** : ralenti d'affichage des pièces tournantes (facteur affiché) ; jeux d'embrayage et de garnitures agrandis ; pas de refroidissement liquide ni de circuit d'huile (donc non dessinés) ; pneu à une seule zone de température sur la largeur ; collisions de roue latérales toujours absentes.
- **Non vérifié** : fluidité sur une vraie carte graphique (captures faites sans GPU).

### Étape 1 — fait
- **Roues dans les ailes** (cause : voie du modèle 1,64 m pour 2,46 m d'empattement, recalée à 2,62 m = 1,725/1,772 m de voie, pneus 0,357/0,373 m de rayon contre 0,317 m en physique). Solution : **la physique est calée sur le modèle** (voie, pneus AV 309/27 R21,5 et AR 384/23 R22,5, rapport final 43/11 → 51/11 pour garder accélération et vitesse maxi, barres antiroulis abaissées pour garder la raideur de roulis, masse 1 340 kg pour garder 1 180 kg suspendus). Détail et effets dans TECHNICAL_ARCHITECTURE.md §10 ; test `widebody.test.ts` mesure le fichier GLB et exige un écart < 5 mm.
- **Échappement, crochet avant, éléments du capot** : toute la mécanique procédurale (moteur, boîte, arbre, pont, échappement, traverses) est masquée sous le modèle en vue normale ; elle réapparaît en vues fantôme / sans carrosserie / mécanique (X).
- **Pièces mécaniques en doublon dans le modèle** (étriers jaunes, ressorts, amortisseurs, bras, boulons : matériaux `Pad, Caliper_Yellow, Spring, Damper, Steel, Bolt, Cast, Chassis`) masquées par `hideMaterials`.
- **Aileron** : identifié par sa position (matériau `Carbon`, y 1,09–1,22 m, z −2,09…−1,72 m) ; remplacé par le carbone vernis du jeu. Si l'aileron gris est en réalité un autre matériau, dites-le-moi : c'est une ligne du manifeste (`materialOverrides`).
- **Ombre** : ombre de contact (caisse + 4 pneus) qui suit la voiture et s'estompe au décollage ; ombre portée resserrée et calée sur la grille de texels (plus de décalage ni de scintillement).

### Étape 2 — fait
Pédale → servofrein (vide du collecteur, réserve finie : moteur coupé la pédale devient dure) → maître-cylindre (pression = force / surface) → circuits AV/AR avec palonnier réglable et retard hydraulique → ABS par roue (désactivable) → étrier : force de serrage = pression × surface des pistons, couple = 2 × μ(T) × force × rayon effectif. Échauffement disque/garniture selon l'énergie dissipée, refroidissement selon la vitesse + rayonnement, fading au-delà de ~500 °C, usure de garniture, frein à main mécanique arrière. Visuel : plaquettes qui se rapprochent du disque, disques qui rougissent.
**Approximations** : course visuelle des plaquettes amplifiée ×8 ; thermique à 2 nœuds par roue (pas de gradient dans le disque) ; pas d'ébullition du liquide de frein ; ABS = logique à seuils (pas de pompe détaillée) ; μ de garniture constant en pression.
**Nouvelles touches** : `B` ABS, `[` `]` répartition avant/arrière (aide `K`). Télémétrie `G` : pédale, vide servo, pressions maître-cylindre/circuits/étriers, couple, températures disque et garniture, épaisseur de garniture, ABS par roue.

### Étape 4 — fait (moteur, électricité, retours de Gabriel)
- **Moteur** : thermodynamique par cylindre (papillon → air → conduits → soupapes → injection → allumage → combustion → pression → couple), ralenti régulé, rupteur, coupure en décélération, calage ; pistons, soupapes, ressorts et arbres à cames animés ; consommation = carburant réellement injecté ; température d'échappement réelle.
- **Électricité** : batterie (charge, tension, résistance), démarreur avec appel de courant, chute de tension, lancement plus lent si faible et « clic-clic » si morte, alternateur avec couple prélevé, consommateurs, calculateur qui décroche, dégâts batterie (feu, explosion, choc), témoin au combiné.
- **Démarrage à l'élan** : par la physique (roues → transmission → moteur), en manuel.
- **Alertes** : télémétrie colorée (orange/rouge), seuils dans l'aide et dans TECHNICAL_ARCHITECTURE §15.
- **Retours visuels** : `M` découpe le capot pour voir le moteur en vue normale (il est aussi visible en vues `X`, carrosserie fantôme plus transparente) ; culasse et cache translucides ; fuite : jet continu, éclaboussures, traînée reliée, repère rouge sur l'orifice (vue X) ; plaquettes claires avec course amplifiée ; disques qui rougissent dès ~250 °C ; fumée et étincelles de freins très chauds ; fumée de pneu selon le glissement ; phares.
- **Nouvelles touches** : `M` capot, `J` phares, `U` décharger la batterie, `Y` batterie neuve, `Tab` pousser, `Maj+I` contact seul.
- **Approximations** : modèle zéro-dimensionnel par cylindre (pas de gradients ni de cliquetis simulé) ; batterie sans température ; la découpe du capot est une coupe droite de la carrosserie (le modèle publié est d'un seul bloc) ; les pièces mécaniques étant dans un modèle paramétrique, certaines peuvent traverser légèrement la carrosserie, capot ouvert.

### Comment tester l'étape 4
1. `I` : démarreur (tension qui chute à ~9 V en `G`), ralenti ~850 tr/min ; `M` puis `C` (inspection) : moteur, soupapes et cames.
2. Batterie : `U` plusieurs fois puis `I` (deux fois si besoin) : démarreur lent puis clics ; `Y` pour une batterie neuve.
3. Élan : `T` (manuel), `U` jusqu'à 0 %, `Maj+I`, maintenir `Maj`, `Tab` deux ou trois fois, `2`, relâcher `Maj` : le moteur démarre par les roues. Trop lentement : à-coups puis arrêt.
4. `G` : valeurs orange/rouges quand essence basse (`driftlab.vehicle.fuel.volumeL = 2`), fuite (`L`), freins chauds, rupteur, batterie faible.
5. Fuite (`L`) à l'arrêt puis en roulant : jet et traînée. Freinages répétés : disques qui rougissent, fumée. Dérapage : fumée de pneu.

### Étape 3 — fait
Réservoir de 60 L derrière l'essieu arrière, niveau réel en litres, consommation calculée depuis la puissance indiquée du moteur (≈ 49 L/h plein gaz, ≈ 0,7 L/h au ralenti), masse et répartition de poids qui varient avec le niveau, ballottement (oscillateur du premier mode, conservation du volume), crépine de pompe (famine en virage serré à bas niveau, panne sèche, apesanteur), fuite par orifice (Torricelli) avec flaques et traînée sur la route, allumage (manuel, étincelles de choc, échappement brûlant), nappes qui brûlent et se propagent, échauffement du réservoir, explosion (boule de feu, onde de choc, souffle qui projette la voiture et les caisses, caméra qui tremble), dégâts du feu (moteur, pneus, durites de frein, carbonisation), ravitaillement. Visuel : réservoir transparent avec surface du carburant animée (vues X), flaques brillantes, flammes, fumée, gouttes, boule de feu, lumière vacillante, combiné avec jauge d'essence et voyant de réserve, HUD, télémétrie (G).
**Nouvelles touches** : `P` plein (maintenir, à l'arrêt moteur coupé), `L` perce le réservoir, `O` étincelle, `Retour arrière` explosion forcée, `R` réinitialise tout (réservoir réparé et rempli à 45 L, feu éteint, flaques effacées).
**Approximations** : le couple moteur n'est pas encore relié à la coupure d'injection (étape 4) ; ballottement à surface plane (pas de vagues ni de projections) ; l'inertie du liquide mobile n'est pas rendue au châssis (effet < 60 N sur 33 kg) ; pas de déformation de carrosserie ni de pièces arrachées (dégâts = état de santé) ; l'explosion n'est pas modélisée par CFD (formule d'énergie + ΔV) ; le feu n'allume pas les caisses.

### Comment tester l'étape 3 (à vous de jouer)
1. **Consommation** : `G` : « carburant » (litres, débit L/h). Ralenti ≈ 0,7 L/h, plein gaz ≈ 40–50 L/h, ~0 en décélération pied levé au-dessus de 1 500 tr/min. Pour aller vite : console du navigateur `driftlab.vehicle.fuel.volumeL = 3`.
2. **Panne sèche** : laissez descendre sous 7 L (« RÉSERVE » au combiné et au HUD) puis jusqu'à 0 : le moteur s'étouffe et cale ; `P` (arrêt, moteur coupé `I`) refait le plein à 0,9 L/s.
3. **Ballottement** : `G` puis slalom : pentes et centre de gravité du liquide dans la télémétrie ; vue `X` (vue mécanique) : la surface du carburant bouge dans le réservoir. Avec 4–5 L et un virage serré à haute vitesse, la crépine se dénoie (« Pompe à sec ») et le moteur s'étouffe.
4. **Poids** : plein/vide, le comportement change légèrement (surtout au freinage/lancer) car le réservoir est derrière l'essieu.
5. **Fuite** : `L` : message « Réservoir percé », flaque brillante qui s'élargit, traînée derrière la voiture en roulant, gouttes à l'orifice (vue arrière), débit en télémétrie.
6. **Incendie** : `O` (étincelle) sur une fuite : l'essence s'enflamme, flammes et fumée, intensité et température de paroi en télémétrie, pneus arrière puis moteur qui se dégradent. Sinon, laissez la fuite vous rouler dessus moteur chaud : allumage spontané possible.
7. **Explosion** : laissez brûler sous la voiture arrêtée (paroi à 300 °C) ou `Retour arrière` : boule de feu, souffle qui projette la voiture et le mur de caisses (à 80 m), moteur détruit, freins endommagés. `R` pour recommencer.
8. **Choc** : heurtez violemment le flanc d'une rampe (≥ 80 km/h) : « Réservoir percé », parfois allumage.

### Comment tester l'étape 1 et 2 (à vous de jouer)
1. **Voie** : vue arrière et trois-quarts (`C`) : les 4 roues doivent remplir les ailes ; `X` pour la vue mécanique.
2. **Freinage normal** : roulez à ~100 km/h, freinez à fond avec ABS (`B` pour le couper) : sans ABS les roues se bloquent (fumée absente pour l'instant, glissement lisible en `G`), avec ABS la voiture s'arrête plus court et `ABS ACTIF` s'affiche.
3. **Servofrein** : coupez le moteur (`I`) en roulant et freinez : pédale dure, pression de moitié ; plusieurs appuis vident encore la réserve (`G` : « vide servo »).
4. **Fading** : enchaînez 4–5 freinages de 200 à 20 km/h : les disques rougissent (> 400 °C), le message « fading » apparaît et la décélération chute.
5. **Répartition** : `]` vers l'avant = survirage au freinage réduit mais blocage avant ; `[` vers l'arrière = l'arrière bloque en premier (la voiture se met en travers).
6. **Frein à main** : Espace bloque les roues arrière (drift) ; les disques arrière chauffent.

## Session 2 — retour des essais (publié sur GitHub Pages)
- **Retour** : physique, moteur, transmission, suspensions **conservés tels quels**. Visuel insuffisant : voiture « bloc » vue de dos, arrière plat, roues à peine visibles, environnement vide.
- **Fait** : pipeline d'intégration d'un modèle GLB (chargeur, recalage sur les essieux physiques, masquage des roues du modèle, repeinture, vitres, volant animé, crédit CC BY affiché, `npm run inspect-glb`, cahier des charges `docs/MODELS.md`). **Aucun fichier de physique modifié.** Sans modèle déposé, le jeu se comporte exactement comme avant.
- **En attente** : le modèle lui-même (candidat n°1 : « Widebody Drift Coupe », CC BY 4.0, vinish.dev) ; mesure réelle de sa voie avant de choisir entre `squash`, voie physique élargie (accord requis) ou autre candidat.
- **Pas encore fait** : environnement (décor, bâtiments, arbres, route), demandé comme second chantier.
- Vérifié : 68 tests (dont recalage et inspecteur sur un GLB jouet généré). **Non vérifié** : rendu réel d'un vrai modèle (je ne vois pas les images), état du modèle une fois dans la scène.

## Ce qui a été **vérifié** (session 1) (par outils, sans lancer de partie)
- `tsc --noEmit` (TypeScript strict) : aucune erreur.
- `vite build` : build de production OK (~5 Mo, dont ~2 Mo de WASM Rapier).
- **50 tests Vitest** (formules, géométrie, assemblage statique) :
  - bielle-manivelle (dérivées, cylindrée ≈ 2,0 L), couple de gaz moyen = courbe de couple, puissance max ≈ 140 kW, ordre d'allumage ;
  - rapports issus des dents, vitesse maxi (aéro) 215–265 km/h, synchros, embrayage ;
  - solveur de chaîne cinématique : embrayage collé → égalité des vitesses, conservation du moment cinétique, différentiel ouvert/autobloquant ;
  - pneu : pic en σ=1, ellipse de friction, sensibilité à la charge, rigidité de dérive plausible ;
  - suspension : longueurs de triangles conservées, rapport de motion 0,55–0,95, carrossage négatif en compression ;
  - géométries : dimensions du pneu/jante/disque, normales orientées vers l'extérieur, carrosserie au gabarit (4,45 × 1,8 × 1,3 m), vitrages, passages de roue ;
  - assemblage : le ressort porte exactement la charge statique de chaque coin, fréquences propres 1,2–1,9 Hz, masse du châssis Rapier, lancer de rayon sur le sol.
- Cranking : le démarreur franchit le point de compression (vérifié par les formules).

## Ce qui n'a **pas** été fait ni vérifié
- **Aucune partie n'a été lancée, aucun rendu n'a été vu, aucun test de conduite n'a été fait** (consigne du projet : les essais sont faits par le propriétaire). Je ne sais donc pas :
  - si la voiture est agréable ou stable à conduire (réglages de ressorts, pneus, embrayage, direction **non étalonnés**) ;
  - à quoi ressemblent la carrosserie, les matériaux, l'éclairage (jamais regardés) ;
  - les performances d'affichage sur votre machine (≈ 300 k triangles de pneus + mécanique).
- Pas de son moteur. Pas de manette. Pas de frein ABS ni de contrôle de traction.

## Fonctionnalités terminées (code écrit et vérifié statiquement)
- Moteur thermique crank-angle, ralenti, limiteur, démarreur, calage.
- Embrayage, boîte 6 rapports + marche arrière, pont, différentiel ouvert/autobloquant, demi-arbres ; mode assisté ou manuel avec craquement des synchros.
- 4 roues individuelles, double triangle, masse non suspendue, barres anti-roulis, freins thermiques, frein à main, direction Ackermann.
- Rendu : pneus sculptés, jantes, disques/étriers, triangles/fusées/ressorts/amortisseurs/biellettes/demi-arbres à cardans, moteur/boîte/pont animés par la physique, carrosserie lofée, habitacle, combiné d'instruments dynamique.
- Sol gris quadrillé (12 km), ciel, ombres, rampes, dos d'âne, mur de caisses.
- 4 caméras (poursuite, intérieur, orbite, libre) ; mode carrosserie ⇄ fantôme ⇄ mécanique seule (touche X).
- Dépôt, CI/CD GitHub Pages préparés.

## Limites connues (honnêtes)
- **Pas de déformation ni de dommages** : châssis rigide.
- Les roues ne collisionnent pas latéralement (rayon vertical uniquement) : un trottoir de côté n'est pas vu par les roues.
- Pas de poussée de carrossage ni d'échauffement de pneu ; pas de couple d'auto-alignement.
- Pulsations de couple moteur filtrées au-dessus de ~4 000 tr/min (pas physique de 240 Hz).
- Marche arrière : non représentée visuellement dans la boîte (physique correcte).
- Pas de barre anti-roulis visible ; arbre de direction simplifié ; pont : couronne droite au lieu d'une couronne hypoïde (rotation et rapport corrects).
- Texte de flanc de pneu = relief par normal map, pas par géométrie.
- Carrosserie : coque paramétrique v0, à remplacer/affiner (voir ROADMAP).

## Problèmes rencontrés
- Rapier n'actualise la masse du corps qu'au premier pas du monde ; corrigé par `recomputeMassPropertiesFromColliders()` à la construction.
- Un test de rayons de jante utilisait le coin de la boîte englobante au lieu du rayon réel : corrigé.
- Géométrie de suspension initiale avec gain de carrossage **positif** en compression (mauvais signe) : détecté par test, corrigé (triangle supérieur horizontal/montant).

## Prochaine tâche exacte
1. Ouvrir le jeu (voir README) et **faire les essais de conduite** : le propriétaire note ce qui ne va pas.
2. En fonction des retours : étalonnage (raideurs, μ pneu, embrayage, assistances clavier), correction des artefacts visuels.
3. Puis Phase suivante de ROADMAP.md : **collisions de roue**, puis **déformation (poutres)**.

## Configuration de reprise
`npm ci && npm run dev` ; contrôles : `npm run typecheck && npm test && npm run build`. Dépôt GitHub : **non connecté** (en attente de la connexion GitHub, voir ci-dessous) — le projet est prêt à être poussé tel quel.
