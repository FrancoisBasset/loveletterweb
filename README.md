# loveletter — édition 2019

Adaptation du projet Textual de François Basset : https://github.com/FrancoisBasset/loveletter

Source analysée : branche `master`, commit `ea8837fc58d22402bb0b8e9987b9761bf793b9a2`.
Les illustrations, le plateau, les couleurs et les prénoms viennent du projet original. Les PNG originaux sont conservés ; le jeu utilise leurs versions WebP pour réduire les téléchargements.

## Jouer

Site public : https://loveletter.francoistux.chatgpt.site

- **Jouer en solo** ouvre une table locale de 2 à 6 joueurs. Choisissez le nombre de sièges et la difficulté Facile, Normal ou Difficile.
- **Jouer en ligne** permet de créer ou de rejoindre une table privée. Indiquez un pseudo, puis partagez le lien proposé par **Inviter un ami** ou le code de sept caractères. Le lien ouvre le salon directement sur téléphone.
- L’hôte configure les IA individuellement, lance la partie et les manches suivantes. Avec au moins deux sièges occupés, la table accepte toute combinaison comportant au moins un humain. À la fin de la partie, l’hôte peut rejouer avec les mêmes sièges.
- Cliquer la pioche, choisir une carte, puis cliquer directement sur un joueur si une cible est nécessaire.
- La Servante et l’Espionne se jouent immédiatement au clic et se déplacent devant leur propriétaire. La Servante rejoint la défausse au début du prochain tour de ce joueur, dès que sa protection expire. Chaque Espionne reste visible jusqu’à la fin de la manche.
- Le plateau est centré sur mobile et ordinateur. Les noms identifient les joueurs sans badges « IA » ou « Vous ».
- Sur Android, le jeu installé depuis le navigateur demande le plein écran dès le lancement depuis son icône. Dans un onglet ordinaire, le premier appui active le plein écran et conserve son action dans le jeu. Le bouton « Quitter » permet de revenir à l’affichage de l’onglet sans interrompre la partie. Une vue intégrée qui bloque le plein écran propose le lien direct du jeu via le bouton « Plein écran ».
- La liste des personnages apparaît uniquement au moment de la déclaration du Garde, après le choix de sa cible.
- Les informations privées du Prêtre, du Baron et du Roi sont révélées seulement lorsqu’elles concernent le joueur humain.
- Le Chancelier laisse choisir la carte gardée et l’ordre de remise sous la pioche.
- Les préférences et les accès privés aux sièges sont conservés dans le navigateur. Recharger le lien du salon restaure la partie en ligne, y compris un choix de Chancelier en cours.
- Sons, annonces françaises et rythme des bots configurables.
- N : nouvelle partie ; C : nombre de joueurs au salon ; Q : salon ; Échap : fermer une fenêtre.

Une absence de 45 secondes permet à l’hôte de remplacer explicitement la personne par une IA. Après le départ de l’hôte, le premier humain encore connecté dans l’ordre du salon prend le relais. Le remplacement retire définitivement à l’ancien navigateur l’accès à ce siège. Un salon expire après environ sept jours sans activité. Si tous les joueurs ferment le jeu, les IA attendent la prochaine visite d’un participant.
La synthèse vocale utilise les voix disponibles dans le navigateur/appareil, et non les modèles Piper et Supertonic natifs de l’application Python. Le rendu et le choix de voix varient donc selon le navigateur.

## Règles

Moteur basé sur le livret officiel 2019 Z-Man Games :
https://images.zmangames.com/filer_public/5b/6c/5b6c17d7-7e0e-4b70-a311-9a6c32066010/ll-rulebook.pdf

Contrôle complémentaire avec le livret actuel de l’éditeur :
https://cdn.svc.asmodee.net/production-zman/uploads/2026/04/LL_Rulebook_with_Bag.pdf

21 cartes, réserve cachée, seuils 6/5/4/3/3, tous les effets et restrictions de ciblage, bonus Espionne, égalités de manche sans départage par défausse, victoires simultanées. La manche suivante commence avec son gagnant, ou l’un des gagnants tiré au sort. Les paramètres permettent de choisir le premier joueur de la partie ; le choix par défaut est un tirage au sort adapté au jeu numérique.

Variante de cette table : à deux joueurs, les trois cartes supplémentaires écartées sont face cachée, contrairement au livret officiel. Elles ne sont consultables ni par le joueur humain ni par les bots.

## Architecture

Le navigateur exécute le solo localement. Un Worker arbitre les parties en ligne et conserve les salons dans D1. Aucun compte de joueur requis.

- `dist/index.html` : entrée publique.
- `dist/app.js` : interface, sauvegarde, audio et interactions.
- `dist/engine.js` : moteur de règles pur, partagé par tous les modes.
- `dist/observation.js` tient les carnets de chaque siège et construit les vues réseau.
- `dist/strategy.js` utilise exclusivement la vue du joueur. Le calcul de probabilités tient compte des exemplaires qui restent et des attributions possibles aux autres sièges.
- `server/rooms.js` contrôle les sièges et les intentions de jeu. La révision du salon et l’identifiant privé de l’action évitent les doubles coups. Les secrets sont filtrés avant l’envoi de toute réponse, y compris l’historique.
- `dist/online.js` synchronise la vue du salon. Le lien partagé contient uniquement son code. Les identifiants privés restent sur l’appareil.
- `dist/action-sequence.js` : séquences de présentation sans divulgation des mains secrètes.
- `dist/style.css` : responsive, animations, réduction des mouvements.
- `dist/interaction.css` : table centrée, cartes d’effet et déplacements.
- `dist/fullscreen.css` : commande de plein écran et marges adaptées aux bords de l’écran.
- `dist/assets` : illustrations originales et versions WebP.
- `tests/engine.test.mjs` : règles, actions invalides, confidentialité de l’IA et simulations.
- `tests/ui-contract.test.mjs` : interactions du contrôleur et confidentialité entre joueurs.
- `.openai/hosting.json` : configuration de publication.

Les égalités au Baron relient les mains dans le carnet de chaque témoin. Une défausse publique ou un Prêtre peut ensuite identifier les deux cartes. Le Chancelier conserve l’incertitude sur le choix privé. Les cartes sont oubliées à la nouvelle donne. Le niveau Difficile conserve, pendant la partie, la fréquence des annonces de Garde manquées par chaque adversaire. Une nouvelle partie remet ces habitudes à zéro.

La vue de décision des bots exclut les mains adverses, l’ordre de la pioche, la réserve et les cartes écartées face cachée. Elle inclut uniquement leur main, les informations publiques et les cartes légitimement apprises.
En solo, le moteur et les cartes restent dans la mémoire du navigateur. En ligne, seule la vue autorisée du siège arrive dans les réponses HTTP.

## Vérification

Node.js 22.13 ou ultérieur :

```sh
npm ci
npm test
npm run check
npm run build
npm run benchmark
```

Les tests couvrent les effets, les restrictions de ciblage, la confidentialité, les interruptions des animations et 500 parties complètes (100 pour chacun des nombres de joueurs 2–6), avec conservation des 21 cartes après chaque action.

Pour essayer le multijoueur en local, `npm run dev` démarre le même Worker et applique les migrations dans une base SQLite de développement. Pour publier, `npm run build` assemble le Worker en module ESM. Le manifeste déclare la base D1 `DB` et les migrations versionnées sont dans `drizzle/`. Les originaux PNG restent dans le dépôt et le Worker sert les illustrations WebP.

## Évolutions par rapport à Python

Le moteur Python incomplet est remplacé : bots appliquant les effets, comparaison et attribution correctes des victoires, réinitialisation complète à chaque manche, Prince/réserve/Princesse, Chancelier, Roi, Comtesse, Espionne et règles du duel. Interface responsive sans console de logs ni historique technique. Les préférences persistantes et les réglages audio complètent le jeu solo.

## Lecture visuelle des tours

En rythme calme, le Garde, le Prêtre, le Baron, le Prince et le Roi rejoignent la défausse en 0,9 seconde. Le Garde affiche sa supposition près de la cible pendant 1,5 seconde. Une bonne réponse retourne la carte, la laisse visible, puis annonce l’élimination pendant 2,3 secondes. Le rythme « Très lent » allonge de moitié les déplacements et les temps de lecture de ces effets.

Le Prêtre permet à son propriétaire de lire la carte jusqu’à ce qu’il appuie sur « Continuer ». Les deux participants au duel du Baron peuvent prendre le même temps pour comparer les valeurs. En ligne, chacun lit sur son propre écran. Le Roi fait passer les deux cartes d’une main à l’autre et chaque participant découvre sa nouvelle carte à l’arrivée.

Le Prince fait défausser la carte de la cible, puis la carte de remplacement la rejoint depuis la pioche ou la réserve. Si la Princesse est défaussée, la cible est éliminée et ne pioche aucune carte. Le même ordre s’applique lorsque le Prince se cible lui-même.

Une Espionne défaussée rejoint son propriétaire, même si un autre joueur a également une Espionne devant lui. Son déplacement ne crée aucune copie supplémentaire de la carte.

La pause, les fenêtres de paramètres et le masquage de l’onglet suspendent le mouvement et son chronomètre ensemble. Une reprise ou un redimensionnement conserve l’avancement du déplacement. Le mode sans animation et la préférence système de réduction des mouvements montrent directement la carte à sa destination tout en conservant les temps de lecture.

Les tests du contrôleur vérifient la présence permanente des piles, l’origine exacte de la carte, la confidentialité, le séquencement et ces interruptions avec une horloge et des animations simulées.
