# Reims Bus Simulator

Simulateur de conduite 3D du réseau **Grand Reims Mobilités**, dans le navigateur. On conduit la **ligne O1** (Danemark ↔ Moulin de la Housse) ou le **tram A/B**. Les arrêts et horaires viennent du flux GTFS officiel. Les bâtiments viennent de la BD TOPO de l'IGN (vraies hauteurs, étages, matériaux, forme des toits), les rues et les parcs d'OpenStreetMap, le relief du LiDAR HD de l'IGN. Le long de la O1, le sol est la photo aérienne de l'IGN, débarrassée des voitures, et les toits et cheminées suivent les relevés LiDAR.

> Jeu non officiel, sans lien avec Grand Reims Mobilités ni Transdev.

## Jouer en ligne

**https://narusly.github.io/reims-bus-sim/** dans Chrome ou Edge, sur ordinateur. Rien à installer. La manette PS5 ou Xbox se branche en USB ou en Bluetooth : appuyer sur une touche dans le menu pour la faire détecter, puis cliquer une fois dans la page pour activer le son. La version en ligne joue les jingles Citura, mais dit les noms d'arrêts en synthèse vocale : la voix enregistrée n'est pas publiée.

## Lancer le jeu sur son PC

1. Brancher la manette PS5 en USB (facultatif, le clavier marche aussi).
2. Double-cliquer sur **`jouer.bat`**. Il démarre un petit serveur local et ouvre le jeu dans une fenêtre Edge dédiée (profil séparé, lecture automatique autorisée : le son démarre sans clic). Sans Edge, le jeu s'ouvre dans le navigateur par défaut, et il faut cliquer une fois dans la fenêtre pour activer le son : un navigateur ne compte pas la manette comme une interaction.
3. Dans le menu, appuyer sur une touche de la manette pour la faire détecter.

Navigateur conseillé : **Edge ou Chrome** (lecture fiable de la manette). Il faut Python 3 installé.

**Son trop faible ?** Le réglage **Volume** est dans le menu et dans la pause. Si le son sort de la manette, c'est que Windows a pris le haut-parleur de la DualSense comme sortie audio quand elle est branchée en USB : choisir les haut-parleurs du PC via l'icône de son de la barre des tâches.

## Commandes

| Action | Manette PS5 | Clavier (AZERTY) |
|---|---|---|
| Accélérer / freiner | R2 / L2 (progressifs) | Z / S |
| Volant | stick gauche | Q / D |
| Portes | ✕ | Espace |
| Marche arrière | □ | R |
| Caméra (poursuite, cabine, vue haute) | △ | C |
| Klaxon (gong pour le tram) | ○ | K |
| Clignotants | L1 / R1 | A / E |
| Regarder autour | stick droit | – |
| Guidage au sol | ↑ | G |
| Couper / remettre la musique (O1) | ↓ | M (ou le bouton Musique en bas à droite) |
| Revenir sur l'itinéraire (−5) | Create | Retour arrière |
| Pause | Options | Échap |

## Gameplay

- **Horaires réels**. Chaque départ est un vrai service du jour de référence (un mardi). L'horloge du jeu tourne en temps réel. Partir en avance est pénalisé, comme le retard de plus de 2 min 30.
- **Arrêts**. Arrêtez la porte avant sur le cadre jaune, ouvrez les portes, attendez la descente puis la montée, refermez et repartez à l'heure. Un arrêt sans voyageur ni demande peut être sauté.
- **Demandes d'arrêt**. Les voyageurs à bord sonnent avant leur arrêt. Les voyageurs qui attendent sont visibles sur le trottoir.
- **Pénalités** : arrêt manqué, départ en avance, retard, freinage brusque avec des voyageurs, excès de vitesse (50 km/h ; 30 km/h pour le tram dans l'hyper-centre), accrochage, collision avec un tram.
- **Note sur 20** en fin de service. On peut ensuite enchaîner le service retour au départ du terminus.
- **Jour et nuit** selon l'heure du service (fenêtres allumées et phares la nuit).
- **Annonces des arrêts façon Citura** : jingle, nom de l'arrêt, carillon, et « Terminus » avant le nom du terminus, avec la voix et les jingles du tram Citura de 2018. 22 des 24 stations du tram sont dites par la vraie voix, ainsi que Gare Centre et Opéra sur la O1. Les autres arrêts sont nommés par la synthèse vocale entre les mêmes jingles. Les deux jingles (`game/audio/jingles`, 2,5 s chacun) sont fournis. La voix n'est pas fournie (voir *Régénérer les données*) : sans elle, tous les noms passent en synthèse vocale, toujours entre les jingles.
- **Musique de bord sur la O1** : « Rois sans couronne » tourne en boucle pendant le service, s'efface pendant les annonces et les paroles des personnages, et baisse de moitié en pause. Un bouton en bas à droite de l'écran la coupe ou la remet à tout moment (comme M ou ↓), et le réglage **Musique (O1)** du menu et de la pause règle son volume. Le morceau et son `manifest.json` (`{"titre": "...", "fichier": "....mp3"}`) sont dans `game/audio/musique/` : pour changer de musique, il suffit de remplacer le fichier et le manifeste. Sans manifeste, le réglage n'apparaît pas.
- **Le sosie de l'auteur** : cheveux bruns courts, sweat anthracite imprimé « VICTORY », cordon et badge, cargo kaki, baskets blanches, téléphone vert. Environ un voyageur sur douze est lui (les yeux sur son téléphone, ou qui attend), et il fait un selfie devant le moulin de la Housse. Le modèle et son visage sont dessinés dans le code (`game/js/sosie.js`) d'après une photo, qui n'est pas publiée.
- Les **trams** circulent aux heures réelles du GTFS. Le gong sonne quand un tram arrive sur vous.
- **Le moulin de la Housse**, à 74 m du terminus de la O1 : la sculpture de Jacques-Victor André (1997, acier inoxydable) à sa place réelle sur le campus, avec sa flèche octogonale évasée, son moyeu ovale et sa longue barre rayée en hélice, immobile comme la vraie. Un panneau raconte son histoire. Le moulin à vent d'origine se dressait à l'emplacement de l'actuel château d'eau, modélisé lui aussi.
- **Des « futurs présidents » perdus au terminus** : cinq personnages génériques en costume (attaché-case, plan déplié, téléphone, écharpe tricolore) errent sur la pelouse derrière l'abribus Moulin de la Housse. Ils répètent « Je suis perdu(e) dans la banlieue », en bulle et à voix haute quand le bus est à l'arrêt près d'eux.
- **Le moulin de 1618** : en ajoutant `?moulin=1618` à l'adresse, le jeu affiche à la place une restitution du moulin à vent sur pivot d'origine, d'après le plan de Reims gravé par Hugues Picart en 1618 : ailes qui tournent et maison du meunier.

## Graphismes

Trois niveaux dans le menu : **Basse** (PC lents, résolution réduite, moins d'arbres, photo aérienne chargée moins loin), **Normale**, **Haute** (ombres). Le compteur `i/s` en haut à gauche donne les images par seconde.

### Rendu réaliste

- **Bâtiments IGN** : hauteur et nombre d'étages réels. Le style de façade est déduit du matériau des murs, de l'année de construction, de l'usage et de la hauteur : pierre des années 1920 (reconstruction), brique et pierre, crépi, béton des grands ensembles, mur-rideau, bardage industriel, annexe, église. Les rez-de-chaussée commerciaux ont des vitrines.
- **Relief** : modèle de terrain LiDAR HD de l'IGN au pas de 8 m. La O1 monte de 54 m entre Danemark et le Moulin de la Housse, dont 35 m après Saint-Timothée. Le bus penche dans les pentes, peine en montée et prend de l'élan en descente. Les ponts (OpenStreetMap) ont leur tablier : la O1 passe sous les voies ferrées avant la gare.
- **Toits** : à deux pans (pignons) pour les maisons rectangulaires, à quatre pans, mansardés pour les plans complexes, ou en terrasse, selon la hauteur de toit mesurée par l'IGN. Leur couleur vient du matériau (tuile, ardoise, zinc) ou, le long de la O1, de la photo aérienne. Tuiles, ardoises, joints de zinc et gravillons sont dessinés par le shader.
- **Le long de la O1** :
  - Le sol est la photo aérienne IGN à 20 cm (marquages, passages piétons), fondue sur les bords du couloir et chargée autour de la caméra.
  - Plus de voitures sur la chaussée ni sur les parkings : ils sont repavés avec un enrobé propre, de la teinte locale de la photo (les grandes ombres des façades restent). Seuls les marquages au sol (lignes, passages piétons, flèches) sont repris de la photo.
  - Les 2 300 bâtiments à moins de 110 m de la ligne sont comparés au relevé LiDAR HD (50 cm). Quand une forme simple colle à la mesure (terrasse, deux pans, croupes, mansarde), environ 800 toits, le toit est reconstruit avec son orientation et ses hauteurs réelles. Les plus de 5 000 cheminées relevées sont posées une à une sur les toits.
  - Les immeubles en pierre, en brique ou en crépi reconstruits ont une corniche sous l'égout.
  - Les arbres sont placés là où la photo en montre. Des lampadaires bordent la ligne.
- **La nuit**, chaque fenêtre s'allume ou non au hasard, et les vitrines restent éclairées.
- Les façades passent par un seul matériau : un atlas de textures dessiné au chargement, lu par un petit ajout au shader Lambert de three.js. Les arbres sont regroupés par cases de 400 m pour que seules les cases visibles soient dessinées.

## Données et licences

- Arrêts, tracés et horaires : flux GTFS « Grand Reims Mobilités » sur [transport.data.gouv.fr](https://transport.data.gouv.fr), licence ouverte Etalab.
- Bâtiments : BD TOPO © [IGN](https://geoservices.ign.fr/bdtopo), licence ouverte Etalab 2.0 (WFS de la Géoplateforme, sans clé).
- Photo aérienne le long de la O1 : BD ORTHO © [IGN](https://geoservices.ign.fr/bdortho), licence ouverte Etalab 2.0 (WMTS de la Géoplateforme).
- Relief et toits : LiDAR HD (modèles numériques de terrain et de surface) © [IGN](https://geoservices.ign.fr/lidarhd), licence ouverte Etalab 2.0 (WMS de la Géoplateforme).
- Rues, parcs, arbres hors O1, voies ferrées, cathédrale et châteaux d'eau : © contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright), licence ODbL.
- Moteur 3D : [three.js](https://threejs.org) r160 (MIT), fourni dans `game/vendor/`.
- Jingles des annonces (`game/audio/jingles`) : extraits des annonces du tram Citura de 2018. Droits réservés à leurs titulaires, utilisés sans but commercial, et retirés sur simple demande.
- Musique de bord (`game/audio/musique`) : « Rois sans couronne », morceau généré avec Gemini (Google).
- Sculpture « Moulin de la Housse » : emplacement et socle d'après OpenStreetMap (way 557011995). Les proportions sont estimées d'après une vidéo, faute de dimensions publiées.
- Moulin de 1618 : restitué d'après le *Pourtraict de la ville, cité et université de Reims*, gravé par Hugues Picart en 1618 (Bibliothèque municipale de Reims, XXXI III C 1, [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:XXXI_III_c1_BMR22_245_plan_Reims_par_Picart_(moulin).jpg)).

## Droits d'auteur

© 2026 Maxime Fruntes. Tous droits réservés.

Le code, les modèles 3D et les outils de ce dépôt sont visibles pour être lus, et le jeu pour être joué, mais aucune licence n'est accordée. Télécharger le jeu pour y jouer est permis. Réutiliser, modifier ou redistribuer le code demande l'accord de l'auteur.

Les éléments listés ci-dessus (données IGN, OpenStreetMap et GTFS, three.js, jingles, musique) gardent leurs propres licences et droits, de même que les données qui en sont tirées dans `game/data/`.

## Régénérer les données

```bash
# 1. GTFS (à mettre à jour quand le réseau change)
curl -L -o data/raw/gtfs.zip https://transport.data.gouv.fr/resources/80594/download
unzip -o data/raw/gtfs.zip -d data/raw/gtfs
python -I tools/build_network.py data/raw/gtfs game/data/network.json 2026-12-08

# 2. Ville : rues OSM + bâtiments BD TOPO (tuiles d'1 km autour de la O1 et du tram, mises en cache)
python -I tools/build_city.py game/data/network.json data/raw/osm game/data/city.json

# 2 bis. Relief LiDAR HD et ponts OSM (après build_city.py, qui fixe l'emprise)
python -I tools/build_terrain.py game/data/network.json game/data/city.json data/raw game/data

# 2 ter. Photo aérienne le long de la O1 sans voitures, arbres repérés sur la photo, couleur des toits
#        (à relancer après build_city.py, qui réécrit les couleurs de toits)
python -I tools/build_ortho.py game/data/network.json data/raw/ign/ortho game/data

# 2 quater. Toits LiDAR le long de la O1 (après les trois précédents ; réécrit la clé "roofs" de city.json)
python -I tools/build_roofs.py game/data/network.json game/data/city.json data/raw
```

Avec `--osm-buildings`, `build_city.py` reprend les bâtiments OSM et leurs hauteurs estimées au lieu de la BD TOPO.

La date passée à `build_network.py` choisit le jour de référence des horaires. Il doit être dans la période de validité du GTFS.

```bash
# 3. Annonces vocales Citura (facultatif) : extraits découpés dans la vidéo
#    « Annonce Vocal tramway Omsi citura 2018.mp4 », que chacun se procure lui-même
python -I tools/cut_citura.py "chemin/vers/Annonce Vocal tramway Omsi citura 2018.mp4" game/audio/citura
```

Les arrêts absents de la vidéo (la plupart de la O1, Schneiter, Polyclinique) peuvent recevoir un extrait fourni à part, par exemple généré avec la voix Acapela « Claire » :
- un fichier par arrêt dans `game/audio/voix/`, nommé comme dans `game/audio/voix/A_GENERER.txt` ;
- puis `maj_annonces.bat`, ou la commande ci-dessus avec `game/audio/voix` en troisième argument.

Si Claire est installée comme voix Windows, la synthèse du jeu la choisit en priorité.

Les extraits (`game/audio/citura/`, `game/audio/voix/`) ne sont pas versionnés, car les enregistrements ne sont pas sous licence libre. Les temps de découpe ont été relevés par détection des silences, comparaison avec les deux jingles, puis reconnaissance vocale contrainte aux noms des stations.

## Organisation du code

```
tools/build_network.py   GTFS -> network.json (ligne O1, tram, horaires du jour)
tools/build_city.py      Overpass/OSM + BD TOPO -> city.json (rues, sens uniques, bâtiments et styles)
tools/build_terrain.py   LiDAR HD (terrain) + ponts OSM -> terrain.bin / terrain.json
tools/build_ortho.py     BD ORTHO -> carrés de photo aérienne sans voitures, arbres repérés, couleur des toits
tools/build_roofs.py     LiDAR HD (surface) -> formes de toits mesurées et cheminées le long de la O1
tools/cut_citura.py      vidéo des annonces Citura -> jingles (publiés) + voix et manifeste (non versionnés)
tools/serve.py           serveur local sans cache
game/js/city.js          ville 3D : bâtiments fusionnés par blocs, rues, arbres instanciés par cases
game/js/buildings.js     façades (atlas + shader), toits à pans, terrasses ou LiDAR, motifs de toiture, fenêtres la nuit
game/js/terrain.js       relief : hauteur du sol, tabliers des ponts, sol maillé chargé autour de la caméra
game/js/ortho.js         photo aérienne de la O1, posée sur le relief, chargée autour de la caméra
game/js/network.js       tracés recalés sur les rues OSM, abribus, voies et stations du tram, trams en circulation
game/js/vehicles.js      physique du bus (modèle bicyclette, braquage ~49°, pente, collisions) et du tram
game/js/mission.js       service voyageurs : arrêts, horaires, voyageurs, pénalités, note
game/js/input.js         manette (API Gamepad, PS5) et clavier
game/js/audio.js         sons synthétisés (diesel à boîte automatique, tram électrique), limiteur, annonces Citura ou synthèse, musique de bord
game/js/landmarks.js     moulin de la Housse (sculpture de 1997, ou moulin de 1618), châteaux d'eau
game/js/presidents.js    personnages du terminus Moulin de la Housse (errance, bulles, voix)
game/js/sosie.js         sosie de l'auteur : modèle articulé, visage et visuel du sweat peints au chargement
game/js/hud.js           tableau de bord, mini-carte, messages
game/js/main.js          chargement, menus, caméras, éclairage jour/nuit, boucle de jeu
```

### Tests automatiques

Le mode `debug` renvoie les messages du jeu dans le journal du serveur. Le mode `sim` fait conduire le service par un pilote automatique, sans rendu, en accéléré :

```
http://localhost:8765/?auto=bus&t=12:30&debug=1&sim=2400
http://localhost:8765/?auto=tram&dir=0&t=12:30&debug=1&sim=3600
```

Les services complets passent sur le relief : la O1 dans les deux sens (14 et 15 arrêts) et le tram (21 stations), sans accrochage ni freinage brusque.

En mode `debug`, le paramètre `shot=angle,distance,hauteur,cible[,x,z]` fixe la caméra autour du moulin, ou autour du point `x,z` s'il est donné (angle en degrés, 0 = est, 90 = sud ; hauteurs au-dessus du sol ; cible = hauteur visée). `at=s` pose le véhicule à `s` mètres du début du tracé (le journal donne la position de chaque arrêt). `bulles=1` affiche en permanence les bulles des personnages du terminus. `nohud=1` masque le tableau de bord, `sosie=1` remplace tous les voyageurs par le sosie, `pose=telephone` ou `pose=attente` change la pose du sosie du moulin :

```
http://localhost:8765/?auto=bus&dir=1&t=12:30&debug=1&shot=191,20,14,17
http://localhost:8765/?auto=bus&dir=1&t=12:30&debug=1&moulin=1618&shot=115,36,3.5,7
http://localhost:8765/?auto=bus&dir=1&t=12:30&debug=1&bulles=1&shot=-75,11,2.2,1.6,1901.3,1219.7
http://localhost:8765/?auto=bus&dir=1&t=12:30&debug=1&nohud=1&shot=103,1.5,1.65,1.5,1970.47,1248.14
```

## Pistes pour la suite

- Feux tricolores et circulation automobile
- Autres lignes (U1 à U8, etc.)
- Géométrie des rails reprise d'OSM (`railway=tram`), plus fine que les tracés GTFS
- Autres modèles détaillés (cathédrale, gare, Opéra)
- Photo aérienne sur le parcours du tram
- Choix du jour (semaine, samedi, dimanche)
