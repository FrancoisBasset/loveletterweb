# Évaluation des adversaires de Love Letter

## Mémoire des adversaires et difficulté

Un siège Difficile affronte les adversaires Difficile de la version 19 (`9e2419bd`). Chaque version reçoit la vue produite par son propre moteur. La graine de confirmation est `3928471191`. Toutes les rotations d’une distribution utilisent les mêmes tirages initiaux. Une victoire partagée compte pour la fraction revenant au siège.

| Joueurs | Parties complètes | Part des victoires du nouveau siège | Part attendue à forces égales |
| ---: | ---: | ---: | ---: |
| 2 | 6 000 | 52,18 % | 50 % |
| 3 | 2 550 | 37,08 % | 33,33 % |
| 4 | 3 000 | 28,37 % | 25 % |
| 5 | 2 600 | 22,05 % | 20 % |
| 6 | 2 700 | 18,22 % | 16,67 % |

Entre les niveaux actuels, Normal obtient 68,5 % des victoires en 2 000 duels contre Facile. Difficile en obtient 55,1 % en 4 400 duels contre Normal.

## Mesures historiques contre la version 11

Un siège utilise la nouvelle IA et tous les autres utilisent celle de la version 11, issue du commit `e42d8bef652e5477512dd2ee3dccab1f829e151d`. Chaque partie se poursuit jusqu’au score de victoire. Le jeu applique les règles normales, y compris les bonus de l’Espionne et les victoires partagées.

## Résultats du niveau Difficile

| Joueurs | Parties | Victoires seules | Victoires partagées incluant Difficile | Part des victoires de Difficile | Part moyenne d’un ancien adversaire | Faveurs par partie, Difficile / ancien siège |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 600 | 452 | 2 | 75,50 % | 24,50 % | 5,52 / 3,33 |
| 4 | 1 200 | 653 | 9 | 54,79 % | 15,07 % | 3,07 / 1,72 |
| 6 | 1 800 | 489 | 38 | 28,22 % | 14,36 % | 1,59 / 1,18 |

La part des victoires attribue un point à une victoire seule et divise un point entre les gagnants d’une même partie. Les intervalles à 95 % obtenus en rééchantillonnant 2 000 fois les blocs de distributions vont de 71,75 à 79,00 % en duel, de 52,12 à 57,63 % à quatre et de 26,39 à 30,11 % à six.

| Joueurs | Décisions Difficile | Durée moyenne | 95e percentile | Durée moyenne, ancienne IA |
| ---: | ---: | ---: | ---: | ---: |
| 2 | 13 289 | 0,031 ms | 0,070 ms | 0,003 ms |
| 4 | 25 024 | 0,053 ms | 0,156 ms | 0,002 ms |
| 6 | 21 232 | 0,125 ms | 0,355 ms | 0,002 ms |

Les mesures portent sur la fonction de décision pour jouer une carte ou résoudre un Chancelier, sous Node.js v24.22.3. La construction de la vue du siège, le moteur, les animations et le réseau sont en dehors du chronométrage. Les durées varient avec le matériel.

## Comparaison des trois difficultés

Chaque niveau a disputé 3 600 parties contre la référence sur les mêmes distributions, soit 10 800 parties complètes pour la validation finale. Les chiffres de Difficile ci-dessous proviennent des parties du premier tableau.

| Joueurs | Facile, part des victoires | Normal, part des victoires | Difficile, part des victoires |
| ---: | ---: | ---: | ---: |
| 2 | 46,17 % | 74,67 % | 75,50 % |
| 4 | 20,21 % | 51,29 % | 54,79 % |
| 6 | 15,94 % | 24,75 % | 28,22 % |

En duel, Normal et Difficile obtiennent des résultats voisins contre la référence. Le plus grand écart observé entre eux est à six joueurs. Ces résultats mesurent leur performance contre l’ancienne politique de décision. Un tournoi direct entre les nouveaux niveaux ou des parties contre des humains répondraient à d’autres questions.

## Reproduire le tournoi

```sh
for level in easy normal hard; do
  node scripts/benchmark.mjs --difficulty "$level" --blocks 300 --tables 2,4,6 --seed 243128563
done
```

Pour chaque format et chaque niveau, le banc génère 300 blocs. Dans un bloc, chaque siège accueille à son tour la nouvelle IA et reçoit les mêmes distributions initiales que dans les autres rotations. Le premier siège qui joue alterne entre les blocs. Ensuite, la règle du jeu donne l’entame de la manche suivante à l’un des vainqueurs de la manche précédente. Les flux aléatoires des décisions, de la distribution de chaque manche et du départage des vainqueurs sont indépendants. Une décision différente peut modifier les cartes reçues ensuite, notamment avec le Prince ou le Chancelier.

La référence conserve son ancienne façon d’oublier la carte d’un adversaire dès qu’il pioche. Les deux stratégies décident à partir d’une vue de siège. Les valeurs du banc final ont été mesurées après réglage sur une autre graine (`101001`).
