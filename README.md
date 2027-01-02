# DriftLab

Simulateur automobile physique dans le navigateur : moteur thermique à l'angle vilebrequin, embrayage, boîte, différentiel, direction à crémaillère, suspensions à double triangle, pneus qui se crèvent, tôle qui se froisse, et une ville côtière pour rouler. Gratuit, open source (MIT).

## Lancer

```bash
npm ci
npm run dev        # http://localhost:5173
npm run typecheck  # TypeScript strict
npm test           # tests de formules et de géométrie (aucune partie lancée)
npm run build      # production dans dist/
```

## Version Windows

`DriftLab.exe` : un seul fichier, sans installation. Il contient le jeu et l'ouvre dans sa propre fenêtre avec le moteur d'Edge (présent sur tous les Windows 10 et 11) ou de Chrome, donc avec la manette, le volant à retour de force et la carte graphique la plus forte de l'ordinateur. Les voitures et les réglages sont gardés dans `%LOCALAPPDATA%\DriftLab`. `F11` : plein écran.

Pour le fabriquer : double-clic sur **Creer la version Windows.bat** dans le dossier du projet (rien à installer : si [Node.js](https://nodejs.org/fr/download) manque, le fichier en prend une copie officielle et la range dans `%LOCALAPPDATA%\DriftLab-outils`). Le programme arrive dans `windows/pret/`. Le lanceur est écrit en Go (`windows/lanceur/`) ; le jeu, collé à sa suite par `windows/assembler.mjs`.

Le programme n'est pas signé : au premier lancement, Windows affiche « Windows a protégé votre ordinateur ». Cliquer sur « Informations complémentaires », puis « Exécuter quand même ».

## Menu de lancement et versions

À l'arrivée, le jeu propose la connexion Google, puis **PC**, **Version mobile** ou **Version optimisée**.

| Version | Pour qui | Ce qui change |
|---|---|---|
| PC, **GENERAL** | jouer, seul ou à plusieurs | compteur, score de dérapage, moteur qui démarre en accélérant, vue mécanique simplifiée ; ni pannes, ni fuites, ni essais |
| PC, **EXPERIMENTAL FOR DEVELOPER** | tester | tout : vue technique complète, télémétrie (`G`), curseur « Voir à travers », fuites, incendie, pannes, crash-tests, contrôle technique |
| Mobile, **téléphone** | jouer | flèches, gaz, frein, frein à main et huit boutons ; image allégée au départ |
| Mobile, **tablette** | jouer | volant à l'écran, plus de boutons avec leur nom |
| **Optimisée** | les appareils que les autres versions font ramer | le jeu entier, garage et vue mécanique compris, avec trois qualités à elle : Bas, Moyen, Haut |

La physique est la même partout. La dernière version jouée est proposée en premier ; « Changer de version » est en bas des réglages. Lien direct : `?version=general`, `labo`, `telephone`, `tablette` ou `optimisee` (et `&qualite=bas`, `moyen` ou `haut`, `&appareil=ordinateur` ou `tactile`).

### Version optimisée

Deux questions, l'une après l'autre : la qualité (Bas, Moyen, Haut), puis l'appareil (**Ordinateur** ou **Téléphone / tablette**). C'est alors la version GENERAL, téléphone ou tablette, entièrement allégée (`ui/lean.ts`). L'appareil décide des commandes et de la taille de l'interface, jamais de la qualité. Il est retenu : au lancement suivant il vient en premier, et « Reprendre » le garde. Pour en changer : le même écran, ou Réglages → Version du jeu → **Changer d'appareil**. Ses réglages sont gardés à part. **Haut** est la qualité Basse des autres versions ; les deux autres sont en dessous.

| | Pixels calculés, au plus | Textures | Tôle peinte | Circulation au départ (PC) |
|---|---|---|---|---|
| Haut | 2,1 millions | simples | 8 580 points | normale |
| Moyen | 0,9 million | réduites de moitié | 7 532 | calme |
| Bas | 0,45 million | réduites de moitié | 6 288 | aucune |

Au doigt, la tôle est celle de la version mobile dans les trois. Dans toute la version, les images de la voiture naissent deux fois plus petites, et trente images par seconde sont admises si elles sont régulières. Une ligne réglée à la main (Réglages → Image) part de la qualité choisie et y reste attachée.

### Images de chargement

`public/chargement/1.webp` à `10.webp`, et la même en petit (`1-petit.webp`…) pour les petits écrans. Elles passent toutes, dans le désordre, avant qu'une seule ne revienne ; la 4 sert aussi à l'ouverture de la vue mécanique. Pour en changer une, la remplacer sous le même nom : 16/9, sujet un peu à droite, coin bas gauche sombre (le titre y est).

### Petits écrans

La page ne se zoome pas (`ui/noZoom.ts`) : ni à deux doigts, ni d'un double appui, ni avec Ctrl et la molette ; Ctrl + 0 remet toujours la taille normale. Une fenêtre plus grande que l'écran est réduite et recentrée, avec un bouton pour la fermer toujours visible (`ui/fit.ts`) : c'est le cas de l'écran de la voiture sur un téléphone.

## Garage

Un bâtiment de 76 × 44 m au bord du boulevard, 60 m après le départ, avec quatre entrées (ou bouton **Garage**) : la voiture entre par celle qu'on choisit, le rideau se ferme, le hall s'allume.

- **Créer mon véhicule** : 80 carrosseries en 8 types (citadines, berlines et breaks, sportives, supercars, SUV, 4×4, pick-up, limousines), dessinées par le jeu, avec portières, capot, vitres et tôle qui se froisse.
- **Énergie** : essence, diesel, hybride, électrique. 21 moteurs thermiques (du 3 cylindres au W16), 13 moteurs électriques à poser devant, derrière, à l'entrée de la boîte ou au bout du vilebrequin, 13 batteries de traction, 5 batteries de bord.
- **Transmission** : traction, propulsion, intégrale ou hybride série ; 11 boîtes (manuelles, séquentielle, double embrayage, automatiques, variation continue) ; 5 différentiels.
- Pneus, jantes, freins, suspension, direction, réservoir, aides, aileron, feux, calandre, cuir, vitres, plaque.
- **Préparation** : trois étages par moteur (63 moteurs préparés, tous relevés au banc virtuel), protoxyde d'azote, pont court ou long, allègement, arceau.
- **Géométrie** : carrossage, voies, fermeté, équilibre avant/arrière, répartition de freinage, pression des pneus.
- **Style** : kits carrosserie, capot et rétroviseurs à part, coffre, galerie, rampe de LED ou surfs sur le toit, sorties d'échappement, lettrage des pneus, fumée de couleur.
- **Lumières et sons** : LED d'habitacle et sous la caisse, couleur des phares, feux fumés, lignes d'échappement, klaxons.
- **Intérieur** : compteurs à aiguilles ou écran numérique (en automatique, l'écran va aux hybrides et aux électriques), quatre volants, baquets et harnais, surpiqûres.
- **Décor** : le hall aussi se change (sol, murs, lumière, enseigne au néon) ; les voitures enregistrées s'affichent au mur.
- **Peinture** : 24 teintes ou couleur libre, 9 finitions, 28 motifs (bandes, flammes, camouflage, tigre, carbone forgé, bois, rouille, galaxie, néon…) avec deuxième couleur et taille réglable, numéro de course.
- **Pièces complémentaires** et **options** : voir plus bas.
- Quand une pièce change, la caméra vient la voir de près, la regarde se poser, puis reprend sa vue (`garage/closeUp.ts`), dans toutes les qualités ; tourner autour de la voiture à la souris l'interrompt. Ce chemin et ceux de la vue mécanique sont joués par `render/dolly.ts`, par-dessus la caméra du jeu : le point de vue demandé est toujours atteint.
- Chaque pièce porte ses vraies caractéristiques : la fiche de la voiture en est calculée, puis un essai est réellement conduit en arrière-plan (0 à 100, 400 mètres, freinage).

### Pièces complémentaires

Au bas des onglets Boîte, Moteur, Électrique, Batterie et Réservoir. Elles règlent la pièce choisie plus haut sans la remplacer, sont gratuites comme tout le garage, et se posent d'un clic sur la voiture déjà montrée, sans la refabriquer. Chacune donne quelque chose et en retire une autre.

| Onglet | Emplacement | Ce qui change vraiment |
|---|---|---|
| Boîte | étagement (courts, longs, serrés) | force aux roues, régime, consommation, vitesse de pointe |
| | un ou deux rapports de plus | régime et consommation à vitesse stable, poids |
| | commande rapide ou de course | durée des passages, poids |
| | réducteur court ou long (électriques) | force au démarrage, vitesse de pointe |
| Moteur | sobre, couple, sport, course | courbe de couple, consommation, poids |
| Électrique | sobre, sport, course | force, courant demandé, poids |
| Batterie | taille de la batterie de traction | autonomie, poids, puissance, temps de recharge |
| | cellules | puissance contre énergie |
| | recharge rapide ou ultra-rapide | temps à la borne, poids |
| Réservoir | poche de course, appoint, endurance | litres, autonomie, poids de l'essence |

Ce qui ne va pas avec la voiture est expliqué dans l'onglet (pas de réservoir sur une électrique, pas de batterie de traction sur une thermique, pas d'étagement sur une variation continue…). Une pièce devenue impossible est gardée de côté et revient si la voiture redevient compatible.

**Effet mesuré** : dès qu'une pièce est posée, la voiture est essayée en arrière-plan, sans puis avec ses pièces, sur la vraie simulation : 0 à 100, reprise de 80 à 120 dans le même rapport, vitesse de pointe, consommation et autonomie à 110 km/h. La fiche du garage, elle, décrit la voiture sans ces pièces.

Le choix est gardé voiture par voiture sur l'appareil (`driftlab-pieces`), à part des fiches : les anciennes sauvegardes ne changent pas. Il ne suit pas encore la connexion Google.

Dans le code : `garage/extras.ts` (catalogue, compatibilités, sauvegarde), `garage/fitting.ts` (pose sur la voiture), `garage/extrasTrial.ts` (essai), `ui/extrasPanel.ts` (onglets). Pour ajouter une pièce, une ligne dans `extras.ts` suffit : ses chiffres, son effet et son essai suivent.

### Options

Dernier onglet du garage. Une voiture n'en a **aucune au départ** : seules celles choisies ici existent, et elles apparaissent sur son écran. Tout est gratuit et gardé voiture par voiture, avec les pièces complémentaires.

**Écran de la voiture** : horizontal (12, 15, 17 ou 20 pouces) ou vertical (12, 15, 17 ou 19 pouces). Il change tout de suite, sans refabriquer la voiture. Le vertical met les onglets tout en haut, la page dessous, puis, en bas, les options dans l'onglet Voiture et la carte dans les autres. Ce choix ne se fait qu'ici, pas dans les réglages.

| Option | Ce qu'elle fait |
|---|---|
| **Pilote automatique** | conduit jusqu'à l'endroit touché sur la carte (voir plus bas) |
| **Régulateur et limiteur** | touche `<` (une fois : régulateur ; encore : limiteur ; encore : arrêt), boutons à l'écran avec + et −, ou écran de la voiture ; freiner coupe le régulateur, accélérer le dépasse |
| **Radar 3D et caméra de recul** | tout ce qui entoure la voiture, en volume, sur son écran ; en marche arrière : caméra, lignes de guidage qui suivent le volant, distances et bips (voir plus bas) |
| **Conduite à une pédale** | hybrides et électriques : lâcher l'accélérateur freine et recharge |
| **Toit ouvrant** | un panneau de verre qui s'entrouvre, puis coulisse au-dessus du toit ; on entend mieux la ville, et il se ferme seul quand il pleut. Il faut une voiture créée au garage, avec un toit fixe, assez long, et rien dessus |
| **Vitres électrochromes** | claires, teintées ou sombres, à la demande |
| **Insonorisation renforcée** | depuis le siège, moteur, route et ville s'entendent moins |
| **Affichage tête haute** | vitesse, rapport et régulateur projetés devant la route, dans la vue intérieure |
| **Témoins de passage** | rampe de voyants, sur les voitures qui ont des rapports |

Ce qui ne va pas avec la voiture est expliqué dans l'onglet. Dans le code : `garage/extras.ts` (catalogue), `ui/optionsTab.ts` (onglet), `ui/deck.ts`, `ui/pageMap.ts` et `ui/deckTouch.ts` (écran de la voiture), `render/centreScreen.ts` (sens et taille), `render/sunroof.ts` (toit), `ui/equipment.ts` (affichages à l'écran). Une option de plus : une ligne dans `extras.ts`, et sa case dans `tiles` (`main.ts`).

### Pilote automatique

Sur l'écran de la voiture, onglet **Voiture**, case **Pilote auto** : la carte s'ouvre, on touche un lieu ou une rue, elle se referme et la voiture y va. Il reste dans sa voie, tient la limite (50 en ville, 80 sur route, 90 sur voie rapide, 110 sur autoroute), s'arrête aux feux et aux lignes d'arrêt, laisse passer ceux qui ont la priorité, garde ses distances, met ses clignotants et change de voie quand la place est libre. L'écran passe à la vue **Radar 3D** : rues, trajet, feux, voitures, obstacles, limite. **Freiner, tourner le volant ou « Arrêter » rend la voiture** ; il la rend aussi à l'arrivée, au garage, et s'il ne peut plus avancer.

- **Le volant** : il regarde trois secondes de route devant lui et tourne avant le virage, du temps qu'il faut à ses roues pour obéir (`pilot/preview.ts`). En roulant, il mesure le retard et la portée du volant, ce qui le retient (frottement, poids en virage), combien la voiture sous-vire et de combien elle avance de biais quand elle va vite. Direction vive, lourde ou lente, il tient donc le milieu de sa voie ; très lente, il roule moins vite. L'aide de direction au clavier (touche H) est coupée pendant qu'il conduit, puis rendue.
- **Les images** : volant et pédales sont corrigés soixante fois par seconde de temps simulé, dans la boucle physique (`pilot.hold`), que l'image suive ou non. Tenir le même volant pendant un dixième de seconde, quand la ville ramait, le faisait zigzaguer.
- **Les autres** : c'est le radar 3D qui lui dit qui est là. Dix fois par seconde, il prévoit où sera chacun pendant les six secondes qui viennent : sur sa lancée, en comptant qu'il tourne ou qu'il freine, puis le long de sa voie et par toutes les sorties du carrefour où il arrive. Il prend ensuite l'allure la plus vive qui ne touche personne : il lève le pied tôt pour celui qui coupe la route ou qui pile, laisse passer, et n'accélère que si la place restera libre. Quand le frein ne suffirait pas, il s'écarte, s'il reste de la place dans sa voie. Sur l'écran, celui pour qui il ralentit est en **rouge**, et un trait montre où va chacun.
- **Les obstacles** : il passe à côté si la place existe, d'abord dans sa voie, sinon par celle d'en face quand personne n'y vient ; sinon il s'arrête. Trop près pour tourner, il recule un peu, si personne n'arrive derrière. Derrière une voiture arrêtée, il attend ; si elle ne repart pas, il la contourne. Rue barrée : il en cherche une autre. Il ne s'écarte que pour ce qu'il a vu plusieurs fois, et un parcmètre n'est plus pris pour un passant.
- **La carte** : quand la voiture a l'option, les rues sont relevées pendant le chargement ; le jeu ne se fige plus la première fois qu'on lui demande de conduire.
- **Le chemin** : il essaie toutes les voies proches, au départ comme à l'arrivée, et fait demi-tour en plusieurs manœuvres quand il le faut. Deux rues que le dessin ne raccorde pas sont reliées au plus court, et prises au pas. Si rien ne mène à l'endroit touché, il va au plus près.

Il n'a pas de plan à lui. La première fois, il **relève les rues** dans leur dessin : chaque morceau de chaussée porte, pour son marquage, sa position en travers et le long de la rue et son genre (`groundMaterial`), d'où la ligne exacte de chaque voie. Une rue ajoutée à la ville est donc connue d'office. La couleur des feux se lit sur leurs lampes ; un feu illisible est traité comme un stop.

Dans le code : `pilot/survey.ts` (relevé), `pilot/route.ts` (chemin et tracé), `pilot/helm.ts` (volant, et ce qu'il apprend de la voiture), `pilot/preview.ts` (trois secondes d'avance), `pilot/radar.ts` (radar), `pilot/tracks.ts` (suivi de chaque objet), `pilot/outlook.ts` (prévision et allure sûre), `pilot/detour.ts` (passer à côté), `pilot/shuttle.ts` (demi-tour et marche arrière), `pilot/driver.ts` (conduite), `pilot/lamps.ts` (feux), `pilot/others.ts` (circulation), `pilot/guide.ts` (vues à l'écran), `pilot/pilot.ts` (tout ensemble). Échap → « Mesurer ce qui bloque » donne une ligne **Pilote automatique** : voies et feux relevés, circulation reconnue ou non, ce que le radar interroge, retard et portée du volant mesurés.

### Radar 3D et caméra de recul

Le radar regarde de trois façons, pour que rien ne lui échappe :

- il demande au moteur physique tout ce qui est posé à moins de soixante mètres, **de tous les côtés**, même là où la caméra ne regarde pas ;
- il lit, jusqu'à une centaine de mètres, les véhicules et les passants que la ville dessine ;
- il envoie des rayons à plusieurs hauteurs pour les murs et les glissières, dont il garde les points touchés pendant quelques secondes.

Chaque objet est ensuite suivi d'un regard à l'autre : sa place, sa taille, sa vitesse, s'il tourne, s'il freine. Il le reconnaît à l'endroit où il devait être, jamais à son rang dans une liste, parce que le jeu change cet ordre sans cesse. La liste des voitures du jeu ne sert que si elle dit la même chose que lui.


- Onglet **Voiture**, case **Radar 3D** : la voiture vue de derrière, et ce qui l'entoure en volume ; rouge à moins de 1,2 m, orange à moins de 3 m. « ‹ Commandes » y met fin.
- **Marche arrière** : la caméra s'affiche d'elle-même à la place de la page, avec le chemin que prendra la voiture selon le volant, et chaque objet encadré avec sa distance. À côté (ou dessous, sur un écran vertical), la voiture vue de dessus avec les distances dans chaque direction. Toucher un onglet la referme jusqu'à la marche arrière suivante. Les bips viennent du même radar.

La caméra redessine la rue seize fois par seconde (neuf sur téléphone), seulement en marche arrière et si l'écran est visible (`render/rearCamera.ts`).

## Écran de la voiture

L'écran au milieu du tableau de bord se touche : clic dans la vue intérieure, ou touche `ù` (bouton **Écran**) pour l'avoir en grand. Sur téléphone et tablette, il prend la place des commandes, et le jeu se met en pause si la voiture roule ; la croix en haut à droite, ou un appui à côté, le ferme. Contact coupé, il attend avec un bouton **Démarrer**.

- **Conduite** : éco, confort ou sport, sur toutes les voitures (touche `*`). Le mode change la réponse de la pédale, les passages de rapports, l'assistance de direction, la récupération, les aides et le son ; les LED prennent sa couleur si la voiture en est équipée.
- **Énergie** : une hybride choisit entre recharge, électrique ou les deux, avec les flux en direct ; les autres voient leur puissance et leur consommation.
- **Roues** : couple reçu par chaque roue ; avec quatre roues motrices, répartition automatique, ponts bloqués ou deux roues.
- **Carte**, **Voiture** (pneus, phares, portières, vitres, nitro) et **Lumière** (couleur et effet des LED).
- **Options** choisies au garage : dans l'onglet **Voiture**, à côté de ses commandes (dessous, sur un écran vertical). Les onglets restent toujours visibles, et chaque bouton du jeu répond là où il est montré.

Le jeu ne dit pas où sont ses onglets : l'écran les trouve en comparant ses pages entre elles (`ui/pageMap.ts`). S'il n'y arrive pas, les pages sont montrées telles quelles, et les options à côté.

## Compteurs

Au garage, onglet Intérieur, ou dans Réglages → Voiture : **aiguilles**, **écran numérique**, ou **automatique**. Le choix est propre à chaque voiture et s'applique tout de suite ; au garage, les compteurs s'allument même contact coupé, avec des valeurs de route, pour voir ce que l'on choisit. L'écran numérique a quatre affichages :

- **Classique** : régime, ou puissance et énergie récupérée, à gauche ; vitesse au milieu ; carburant, batterie, ou les deux pour une hybride, à droite, avec l'autonomie calculée d'après ce que la voiture consomme vraiment.
- **Course** : barre de régime qui clignote en zone rouge, rapport en grand, force G du moment, chrono de 0 à 100 km/h.
- **Énergie** : d'où vient la force (réservoir, batterie, moteurs, roues), consommation du moment et des cinq derniers kilomètres.
- **Épuré** : la vitesse, presque rien d'autre.

## Stations-service

Deux stations essence (boulevard des Palmiers, et sortie de la voie rapide près de l'aérodrome) et une grande station électrique de douze bornes dans les docks, toutes sur la carte. S'arrêter à côté d'une pompe ou d'une borne suffit : le pompiste fait couper le contact, décroche le pistolet, fait le tour de la voiture s'il le faut, ouvre la trappe, remplit, referme et relance le moteur. Accélérer pendant le plein, c'est repartir tout de suite. Tout est gratuit.

- Un plein complet prend 15 à 20 s selon la taille du réservoir ; une recharge complète, une minute (la puissance baisse au-dessus de 70 %, comme sur une vraie batterie).
- La trappe à carburant et la prise de charge ne sont jamais du même côté ; leur dessin est relevé sur la tôle de chaque carrosserie. En vue mécanique, le goulot part de la trappe, passe au-dessus du pneu et descend dans le réservoir ; pendant le plein, on y voit l'essence descendre, puis tomber dans le réservoir (`render/filling.ts`).
- Tuyaux et câbles de 12 V contournent les roues, débattement et braquage compris, sur toutes les carrosseries, et finissent sur leur vraie lampe ou leur vrai appareil (`render/clearance.ts`).
- Panne sèche loin de tout (General et mobile) : un bidon de 6 L arrive au bout de deux secondes ; batterie 12 V à plat : coup de booster.

## Connexion Google et sauvegarde (Firebase)

Voitures créées, voiture en cours et dernier endroit sont gardés sur l'appareil. Avec la connexion Google, ils suivent le joueur partout. À relier une seule fois, gratuitement :

1. [console.firebase.google.com](https://console.firebase.google.com) : créer un projet.
2. **Authentication → Mode de connexion** : activer **Google**.
3. **Authentication → Paramètres → Domaines autorisés** : ajouter l'adresse du site, sans `https://` ni chemin (ex. `rankokx.github.io`).
4. **Firestore** : créer la base (édition Standard, mode production), coller `firestore.rules` dans l'onglet **Règles**, publier.
5. Enregistrer une application Web et coller le bloc `firebaseConfig` dans `public/firebase-config.js`.

Ces valeurs ne sont pas secrètes : ce sont les règles qui protègent les données. En changeant de version du jeu, garder son `public/firebase-config.js` rempli.

La copie sur Google Drive (bouton dans les réglages) est facultative : activer **Google Drive API** dans le projet Google Cloud du même nom. Sans Firebase, un identifiant client dans `public/google.json` permet aussi d'enregistrer directement sur le Drive.

## Numéro de version

En bas à droite du menu de lancement et des écrans de chargement : **V3.1.1**. Il se change à un seul endroit, à la fin de `index.html`, dans la ligne `<p id="release">`. Il figure aussi en tête de « Mesurer ce qui bloque ».

## Multijoueur

Sur **PC, GENERAL** seulement : ni version optimisée, ni mobile, ni version de test. Quatre joueurs au plus.

1. Chacun se connecte avec son propre compte Google.
2. L'un ouvre **Échap → Multijoueur → Créer et héberger** et reçoit un code à six chiffres, tiré au hasard.
3. L'autre ouvre **Échap → Multijoueur**, entre le code, puis **Rejoindre**.

Si le navigateur demande l'accès aux appareils du réseau local, accepter : c'est ce qui permet à deux ordinateurs de la même maison de se parler.

Le nom de chacun flotte au-dessus de sa voiture ; hors de l'image, une flèche au bord de l'écran dit où il est et à quelle distance. **Aller à côté** pose la voiture près de celle d'un ami. L'heure et la météo sont celles de l'hôte, le menu ne met plus le jeu en pause, et l'on peut se toucher.

### À faire une seule fois : autoriser les salons

Tant que ce n'est pas fait, « Créer et héberger » répond que la base refuse.

1. [console.firebase.google.com](https://console.firebase.google.com) → le projet du jeu → **Firestore Database** → onglet **Règles**.
2. Coller ce bloc juste sous la ligne `match /databases/{database}/documents {`, sans rien effacer d'autre.
3. **Publier**. Recopier aussi le bloc dans `firestore.rules`, pour que le fichier du projet reste à jour.

```
    match /salons/{code} {
      allow get: if request.auth != null;
      allow create: if request.auth != null && code.matches('^[0-9]{6}$') && request.resource.data.hote == request.auth.uid;
      allow update: if request.auth != null && resource.data.hote == request.auth.uid && request.resource.data.hote == request.auth.uid;
      allow delete: if request.auth != null && resource.data.hote == request.auth.uid;
      match /invites/{uid} {
        allow read, write: if request.auth != null && request.auth.uid == uid;
        allow read, write: if request.auth != null && request.auth.uid == get(/databases/$(database)/documents/salons/$(code)).data.hote;
      }
    }
```

### Comment ça marche (`src/net/`)

- **L'hôte est le serveur.** La base Firebase ne sert qu'à se trouver avec le code. Ensuite les jeux se parlent directement, de navigateur à navigateur, et celui de l'hôte fait suivre à chacun les positions des autres.
- **Beaucoup d'actualisations** : à moins de 120 m, une position part à chaque image, jusqu'à 70 par seconde ; trente entre 120 et 300 m, une vingtaine au-delà, où la différence ne se voit pas. Elle pèse 66 octets ; une position perdue n'est jamais attendue, la suivante la remplace.
- **Un mouvement fluide** : plutôt que de montrer la voiture là où elle était, le jeu calcule où elle est maintenant, avec sa vitesse, sa rotation et le temps qu'a mis le message. Chaque nouvelle position corrige l'écart, qui fond en un dixième de seconde (`net/motion.ts`).
- **Les voitures sont les vraies** : la fiche de la voiture passe une fois, et chaque jeu la fabrique, avec sa peinture, ses roues, ses feux et le son de son moteur.
- **Une voiture d'ami ne coûte que ce que l'on en voit** : la vraie de près (jusqu'à 38 m en basse, 46 en moyenne, 60 en haute, 80 en ultra) ; au-delà, une version d'une seule pièce, tirée d'elle, à sa couleur et avec ses feux (`net/distant.ts`) ; rien du tout quand un immeuble la cache. Le son de son moteur et ses circuits sont aussi revus moins souvent de loin.
- **Pourquoi pas tout sur le serveur Firebase ?** Cela n'allégerait pas le jeu : ce qui fait ramer, c'est dessiner la ville, et chaque ordinateur dessine la sienne. Le chemin serait plus long (un aller-retour par un centre de données au lieu d'une liaison directe), donc la voiture de l'ami moins bien placée, et la base gratuite accepte 20 000 écritures par jour : à soixante positions par seconde, cinq minutes de jeu. Firebase garde ce qu'il fait bien : les comptes, les codes des salons, la sauvegarde.

### Limites

- **Certains réseaux refusent la liaison directe** : partage de connexion 4G ou 5G, école, entreprise. Le jeu le dit ; il faut alors un autre réseau. Passer partout demanderait un serveur relais, payant.
- **La partie vit chez l'hôte** : s'il ferme la page, elle s'arrête pour tous.
- **La circulation et les feux tricolores ne sont pas partagés** : chaque ordinateur fait rouler les siens. Les autres voitures sont donc coupées pendant la partie ; « Chacun la sienne » les remet.
- Les bosses et la fumée d'une voiture ne se voient que chez son conducteur, et ses phares n'éclairent pas la route chez les autres.
- Le jeu marque un petit arrêt quand un ami arrive : sa voiture se fabrique.
- La liaison étant directe, chacun peut connaître l'adresse Internet des autres, et voit leur prénom Google : ne donner le code qu'à des amis.

Un souci ? Échap → **Mesurer ce qui bloque** : la ligne « Multijoueur » dit qui est là, en combien de temps il répond, et combien de positions arrivent par seconde.

## Volant, pédales et boîte

Réglages → Commandes → **Volant, pédales et boîte**, ou directement depuis le menu de lancement. Chrome ou Edge, sur ordinateur.

**Mode manette ou mode force.** Beaucoup de volants ont deux modes, et l'ordinateur les voit comme deux appareils différents. En mode manette (X-Input), le volant se durcit tout seul et aucun jeu dans un navigateur ne peut commander son moteur. Le retour de force demande le mode force (D-Input). Sur un Mars Gaming MWH-RSX : garder HOME appuyé 5 secondes, la lumière passe du violet (manette) au rouge (force), puis le volant se recale tout seul d'une butée à l'autre. Le jeu retient un réglage pour chaque mode et prend le bon tout seul.

**Réglage.** Rien ne se valide tout seul : on tourne aussi lentement que l'on veut, le jeu retient le point le plus loin, et on valide avec le bouton à l'écran, la touche Entrée, ou un bouton du volant gardé appuyé une seconde. Un quart de tour suffit au jeu pour trouver la rotation totale du volant (270°, 900°, 1080°…).

**Retour de force.** « Activer le retour de force » ouvre la liste du navigateur : choisir le volant. Le jeu coupe alors le ressort propre du volant et envoie le couple de la colonne de direction simulée. Un essai trouve tout seul le bon sens du moteur. Trois forces (légère, normale, ferme) et un réglage fin ; le volant est libre à l'arrêt, dans les menus, et dès que le jeu ne répond plus. Le navigateur peut redemander l'accord quand on rebranche le volant : un bandeau le propose en jeu. Moteurs compris : norme PID (la plupart des volants récents en D-Input) et Logitech classiques (DFGT, G25, G27, G29…).

**Retour au centre.** Case cochée au départ, sous le retour de force : en roulant, le volant revient tout seul vers le milieu après un virage (plein effet vers 35 km/h, dès 18 km/h en accélérant). La même case est dans Réglages → Commandes. Il reste où il est à l'arrêt, et s'efface en dérapage pour laisser les pneus emmener le contre-braquage. Sa force se règle à part. Il demande le mode force, et une force qui ne soit pas « Coupée ».

**Vibrations.** Coupées au départ. Activées, ce sont de courtes secousses sur les chocs et l'ABS, jamais une vibration tenue.

Si un volant n'est pas reconnu, le bouton « Copier le diagnostic » donne tout ce que le navigateur voit de lui. Sans pédale d'embrayage, l'embrayage s'occupe de lui-même.

## Vue technique

Dans la version de développement, le jeu s'ouvre sur la mécanique : carrosserie en radiographie, moteur et boîte coupés en deux (tranches rouges), étiquettes reliées aux pièces avec leurs valeurs réelles.

- Onglets : Ensemble, Moteur, Carburant, Électricité, Freins, Transmission, Pneus et châssis. Un clic sur une étiquette zoome sur la pièce, un second clic revient.
- Souris : glisser pour tourner autour, molette pour zoomer. La voiture se conduit aussi dans cette vue.
- Les pièces tournantes sont affichées au ralenti (facteur écrit à l'écran), sinon l'œil ne verrait que du scintillement ; rapports et phases restent exacts.
- Onglet **Essence → roues** : toute la chaîne avec ses forces (flèches rouges : poussée sur les pistons ; jaunes : couples ; orange : poussée des pneus), le bilan d'énergie et le cycle pression-volume.
- Boutons **Bougie 1 à 4** et **Pompe** : débrancher un maillon pour voir la chaîne s'arrêter.
- En conduite, une fenêtre montre le moteur en direct (clic pour l'ouvrir en grand).

### Carrosserie, électricité, chocs
- Onglet **Carrosserie** : structure colorée par nuance d'acier, boutons de crash-test (mur 56 km/h, poteau 32 km/h, parking 8 km/h), portières, capot, coffre, réparation. Le choc passe tout seul au ralenti.
- Onglet **Électricité** : 16 circuits ; un clic sur une ligne retire ou remet son fusible.
- Onglet **Eau et huile** : températures, radiateur, ventilateur, pression d'huile.
- En conduite, la barre en haut à gauche commande phares, clignotants, nuit, portières, capot, coffre, vitres et crash-tests. Clavier : `,` `;` clignotants, `:` détresse, `0` nuit, touche à droite du `0` portières, `M` capot.

### Direction, habitacle et coupe
- Onglet **Direction** : volant, colonne, cardans, barre de torsion, pignon, crémaillère, biellettes, assistance. Le volant de l'habitacle et celui de la vue technique sont la même pièce.
- **Voir à travers** (curseur en bas) : une coupe traverse la voiture de l'avant vers l'arrière et découvre la mécanique qui tourne dessous, en conduite, dans l'habitacle ou en vue technique.
- Frein de maintien : à l'arrêt, la voiture reste où elle est, même en pente, et repart dès que l'on accélère (dans l'atelier Experimental, seulement à l'arrivée quelque part).
- Habitacle : aiguilles, voyants, pédales, levier, frein à main, écran central tactile lisent la simulation ; les trois rétroviseurs montrent vraiment ce qu'il y a derrière.
- **Contrôle technique** : la voiture est essayée sur un banc pendant qu'on joue ; 23 mesures sont comparées aux valeurs de vraies voitures.

### Ville
Boulevard de palmiers, centre-ville, plage et jetée, autoroute surélevée, rivière bétonnée, port, parking à étages, banlieues, et l'aire d'essai d'origine (rampes, crash-tests, herse à pneus). Les rues ondulent, aucune n'est droite.

Autour, 27 km de routes de campagne : col et observatoire, lac et chalets, village et son église, corniche et phare, champs, fermes et éoliennes, voie rapide, piste de terre, circuit de 3,2 km et aérodrome. Bouton **Carte**, clic sur la mini-carte ou deuxième touche à droite du `0` : cliquer un lieu ou n'importe quelle rue. Circulation avec feux, voitures garées, poteaux et mobilier qui cèdent ; `0` pour la nuit.

La ville est en relief : rues en pente (jusqu'à 15 %), carrefours à plat, montagnes à l'est et au sud. La voiture roule sur le relief qu'on voit.

### Ciel, météo et mer
- **Temps** : clair, nuageux, brume, pluie, orage, ou changeant tout seul (bouton « Temps » en conduite, ou menu Échap). **Heure** : matin, après-midi, soir, nuit.
- La pluie change la conduite : adhérence réduite d'un quart, flaques dans les creux de la chaussée, et aquaplanage quand on les prend vite (plus tôt avec un pneu usé ou sous-gonflé). Les freins et la gomme refroidissent davantage ; les essuie-glaces ont leur moteur, leur câble et leur fusible.
- La mer a de vraies vagues : la voiture y flotte, se remplit d'eau, puis coule. `R` pour revenir.

### Réglages (Échap)
Qualité (auto, minimale, basse, moyenne, haute, ultra), puis chaque effet séparément : **textures** (simples, moyennes, fines, très fines ; le choix change les images de tous les objets, du trottoir au tableau de bord, et allège l'éclairage du décor), ombres, netteté, distance, détails, rétroviseurs, creux assombris, reflets, brume et nuages, lissage, éclat, particules de la carte graphique ; circulation, mini-carte ; pièces du moteur ralenties ou à leur vraie vitesse ; flèches, étiquettes, fenêtre moteur, fumée, étincelles, secousses ; volumes ; volant au clavier. Chaque qualité a un nombre de pixels à ne pas dépasser (`WORK` dans `ui/settings.ts` : 1,1 million en minimale, 2,1 en basse, 2,6 en moyenne, 6 en haute) : sur un écran 1440p ou 4K, l'image est calculée plus petite puis agrandie avec un ravivage des détails, et un grand écran ne coûte pas plus qu'un 1080p. En minimale, en basse et sur mobile, elle peut encore rétrécir en dernier recours, et la ville est détaillée devant la voiture, là où le volant l'emmène, plutôt que derrière. En qualité auto, ou avec **Priorité à la fluidité**, si l'image ralentit, le jeu allège d'abord les reflets et les rétroviseurs, puis les creux assombris et la brume, puis le détail lointain et la circulation. La carte graphique utilisée, le nombre d'images par seconde et le nombre de points de la carrosserie s'affichent sous le choix de qualité.

Changer de qualité ouvre un **écran de chargement** avec une barre et un pourcentage : textures de la ville et des objets, carrosserie, matières. Le jeu reprend ensuite au même endroit, avec le même plein et la même charge ; la voiture est refabriquée, donc réparée.

**Mesurer ce qui bloque** (sous le choix de qualité) chronomètre huit secondes de jeu, étape par étape, processeur et carte graphique à part, et dit en clair ce qui limite, si les images arrivent à l'heure, et quelle étape allonge celles qui n'y arrivent pas. Le résultat se copie, pour comparer deux ordinateurs (`ui/diagnostic.ts`).

Chaque qualité a son nombre de points, donc de plis possibles, et son moteur sous le capot :

| Voiture d'origine | Tôle peinte | En tout (caisse, habitacle, garnitures) | Triangles | Plus longue arête | Moteur, capot ouvert |
|---|---|---|---|---|---|
| Ultra | 32 357 points | 101 996 | 139 764 | 4,2 cm | le vrai, partout |
| Haute | 23 231 | 92 870 | 122 548 | 5,5 cm | le vrai ; grand, derrière une tôle arrachée |
| Moyenne | 11 500 | 59 431 | 74 352 | 9 cm | grand |
| Basse | 8 580 | 47 825 | 56 856 | 13 cm | moyen |
| Minimale | 7 532 | 41 127 | 46 511 | 19 cm | petit |
| Mobile | 6 288 | 32 720 | 34 375 | 30 cm | petit |

Chaque point est recalculé quand la tôle se froisse. Sous la qualité haute, ceux qui ne changent presque rien à la forme ni aux reflets sont retirés à la fabrication (`render/thin.ts`). Le moteur simplifié est un seul maillage, qui se froisse avec le reste (`render/bay.ts`). Le calcul de la voiture, lui, ne change pas. Roues, disques, étriers et plaquettes restent partout. Vus de la route, les pneus ont eux aussi leur nombre de facettes par palier : 1 344 triangles chacun sur mobile, 2 880 en basse, 12 288 en haute (`render/evenTire.ts`).

En vue mécanique et au garage, toutes les vraies pièces sont là, dans toutes les qualités. Le garage garde la qualité d'image choisie, réglable dans sa barre du haut.

### Ville légère (`src/town/`)

La ville doit coûter le même prix que la campagne. Ce qui s'en occupe :

- **Des images collées** (`plain.ts`, `pictures.ts`). Jusqu'à la qualité moyenne, les façades, les rues et les trottoirs sont des images où le relief est déjà peint : une seule lecture par pixel au lieu de plusieurs. Les arbres et les palmiers sont des photos d'eux-mêmes, prises de seize côtés au chargement. Soleil, ombres, phares, lampadaires, pluie et fenêtres allumées restent. Haute et ultra gardent les vraies matières et les vraies feuilles.
- **Ce que les immeubles cachent n'est plus dessiné**, dans toutes les qualités (`skyline.ts`). Les murs de la ville sont relevés une fois ; à chaque déplacement, le jeu sait jusqu'à quelle hauteur ils bouchent la vue. L'image est exactement la même. Au premier chargement, le jeu le vérifie depuis vingt-quatre rues : au moindre doute, il dessine tout comme avant, et le dit.
- **Le mobilier et les voitures garées** (`crowd.ts`) sont triés de la même façon : seuls ceux que l'on voit partent à la carte graphique. Les rétroviseurs, la caméra de recul et la rue reflétée dans la peinture ont leur propre tri : ce qui est à moins de 85 m.
- **La mémoire des lieux** (`render/autoQuality.ts`). Si le jeu a dû s'alléger en ville, il s'en souvient : à l'entrée suivante, il s'allège tout de suite, au lieu de saccader le temps de s'en apercevoir, et retrouve sa qualité à la sortie.

Échap → « Mesurer ce qui bloque » : la ligne **Ville** dit combien de morceaux sont cachés, combien d'objets sont dessinés, et si la vérification est bonne.

### Images régulières

Un jeu peut montrer 100 images par seconde et saccader quand même : il suffit qu'elles n'arrivent pas toutes à l'heure. Ce qui s'en occupe :

- `render/pace.ts` mesure l'écran (60, 100, 144 images par seconde…), compte le temps en rafraîchissements entiers, et garde une image d'avance quand la machine finit trop près de l'heure. Si elle n'y arrive pas, une image sur deux, mais toujours à l'heure. Réglages → Image → **Cadence** : régulière, ou sans attente.
- `render/turns.ts` répartit les travaux qui ne sont pas refaits à chaque image (rétroviseurs, rue reflétée dans la peinture, écrans de bord, affichages) : un nombre constant par image, à leur propre rythme.
- `render/without.ts` : cacher la voiture pour dessiner un rétroviseur ou un reflet ne cache plus ses phares. Le nombre de lumières changeait, et three.js recalculait alors toutes les matières de la scène, deux fois par photo de la rue. Règle à garder : **jamais de `visible = false` sur un objet qui porte une lampe**.
- `render/cityShadow.ts` prépare les ombres de la ville un morceau par image, dans une carte de rechange.
- `render/rehearsal.ts` : pendant le chargement, tout ce que la ville peut montrer est dessiné une fois ; plus rien n'est envoyé à la carte graphique en pleine course.
- `render/ink.ts` mesure comment envoyer les écrans de bord à la carte graphique sans la faire attendre.

### Pannes

Une étape du jeu qui échoue n'arrête plus les autres (`faults.ts`) : un petit mot apparaît en haut de l'écran, avec un bouton qui copie le message exact. Si la page se fige pendant un changement de vue, le lancement suivant le dit et fait cette étape plus simplement.

## Contrôles

Version de développement. En GENERAL, `K` montre les touches utiles pour jouer.

| Action | Touches |
|---|---|
| Vue technique ⇄ conduite | Entrée |
| Système précédent / suivant | 7 / 8 |
| Ralenti de toute la simulation (×1, ×1/4, ×1/20) | 9 |
| Accélérer / freiner / tourner | Z Q S D ou W A S D ou flèches |
| Frein à main | Espace |
| Contact / démarreur | I |
| Carte de la ville | 2e touche à droite du 0 (ou bouton Carte, ou clic sur la mini-carte) |
| Réglages | Échap |
| Réparer et revenir au dernier endroit choisi | R |
| Klaxon | touche à gauche de Maj droite |
| Écran de la voiture en grand | ù (à droite du M) |
| Mode éco, confort, sport | * (à droite du ù) |
| Nitro (maintenir) | Maj droite |
| Régulateur, puis limiteur, puis arrêt (si la voiture en est équipée) | `<` (à gauche du W) |
| Automatique ⇄ manuel | T |
| Manuel : embrayage | Maj gauche (maintenir) |
| Manuel : rapport | E / F (suivant / précédent) ou 1–6, N point mort, V marche arrière |
| Direction assistée au clavier | H |
| ABS marche / arrêt | B |
| Contact seul (sans démarreur) | Maj + I |
| Capot (découpe pour voir le moteur) | M |
| Phares | J |
| Essais batterie : décharger / batterie neuve | U / Y |
| Pousser la voiture (démarrage à l'élan) | Tab |
| Faire le plein sur place (Experimental ; maintenir, à l'arrêt, moteur coupé) | P |
| Essais : percer le réservoir / étincelle / explosion forcée | L / O / Retour arrière |
| Répartition de freinage avant/arrière | `]` / `[` (ou pavé `+` / `-`) |
| Caméra | C (poursuite, intérieur, inspection, libre) |
| Carrosserie → transparente → sans caisse → mécanique seule | X |
| Télémétrie / aide | G / K |

Caméra libre : clic droit maintenu + ZQSD/WASD, E/F monter-descendre, Maj accélère.

Manette : gâchettes accélérateur et frein, stick gauche volant, A frein à main, B embrayage, gâchettes hautes rapports, X vue technique, Y caméra, Start réglages, Select carte, croix gauche/droite clignotants, croix haut contact, clic du stick gauche klaxon, clic du stick droit nitro.

## Déployer sur GitHub Pages
1. Créer un dépôt et pousser ce projet sur `main`.
2. Réglages → Pages → Source : **GitHub Actions**.
3. Chaque push construit et publie (`.github/workflows/deploy.yml`).

## Modèle 3D de voiture
La carrosserie peut être remplacée par un modèle GLB (cahier des charges : `docs/MODELS.md`). `npm run inspect-glb -- fichier.glb` contrôle un fichier avant dépôt.

Voir `PROJECT_STATUS.md`, `ROADMAP.md`, `TECHNICAL_ARCHITECTURE.md`, `CREDITS.md`.
