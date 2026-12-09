# Bus vers la gare

Webapp statique : tu saisis l'heure de départ de ton train à La Rochelle, elle te dit quel bus Yélo
(lignes 5 ou 19) prendre à l'arrêt **P+R Simone Veil** pour être à l'arrêt
**Gare La Rochelle - Jean Moulin** au moins 10 minutes avant le train.

Pas de base de données, pas d'API Claude, pas de clé : HTML + JS + un fichier `data/horaires.json`.

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html`, `style.css`, `app.js` | L'interface (PC, tablette, téléphone, installable sur l'écran d'accueil) |
| `gtfs.js` | Lecture d'un GTFS (.zip) et calcul du bus à prendre |
| `data/horaires.json` | Horaires extraits du GTFS officiel (≈ 26 Ko) |
| `update.php` | Optionnel : télécharge le GTFS officiel et régénère `data/horaires.json` |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Mode hors ligne et installation sur téléphone |
| `tests/` | Tests (`node tests/test.js`) |

## Source des données

GTFS officiel du réseau Yélo publié sur transport.data.gouv.fr (licence ODbL) :
https://transport.data.gouv.fr/datasets/arrets-horaires-et-parcours-theoriques-des-reseaux-naq-lro-nva-m-1

Fichier téléchargé : `ca_la_rochelle-aggregated-gtfs.zip` sur pigma.org.
Les données actuelles sont valables du 21/11/2026 au 02/07/2027.

## Déploiement

### OVH (hébergement mutualisé)
1. Copier tout le dossier (sauf `tests/`) par FTP, par exemple dans `www/bus/`.
2. Vérifier que le dossier `data/` est modifiable par PHP (droits 755, normalement OK chez OVH).
3. Ouvrir `https://ton-domaine/bus/`.
4. Optionnel : dans l'espace client OVH, *Tâches planifiées – Cron*, lancer `bus/update.php` une fois par semaine.

### NAS
- Avec PHP (Synology Web Station, QNAP, etc.) : même chose qu'OVH ; cron : `php /chemin/bus/update.php`.
- Sans PHP (serveur web statique seul) : tout fonctionne sauf le bouton « Mettre à jour depuis le serveur » ;
  utiliser la mise à jour manuelle ci-dessous.

HTTPS est conseillé : il active le mode hors ligne et l'installation sur l'écran d'accueil.

## Données périmées : ce que fait l'appli

- Bandeau orange 21 jours avant la fin de validité des horaires, bandeau rouge après.
- Alerte si la date choisie est hors période, si une ligne 5 ou 19 a disparu des données,
  ou si aucun bus n'est prévu un jour de semaine (jour férié ou données incohérentes).
- Si `update.php` est présent, l'appli tente une mise à jour automatique (une fois par jour au plus).

## Mise à jour manuelle

1. Télécharger le fichier GTFS sur la page transport.data.gouv.fr ci-dessus.
2. Dans l'appli : *Données horaires* → *Importer un fichier GTFS (.zip)*.
   L'import est fait dans le navigateur et ne vaut que pour cet appareil.
3. Cliquer *Télécharger horaires.json* et remplacer `data/horaires.json` sur le serveur.

Ou, sur une machine avec PHP : `php update.php chemin/vers/gtfs.zip`.

## Réglages (dans l'appli, mémorisés par appareil)

- Marge avant le train (10 min par défaut).
- Temps pour rejoindre l'arrêt Simone Veil (0 par défaut) : l'appli affiche alors l'heure à laquelle partir de chez toi.
- Lignes prises en compte (5 et 19).

Lien direct possible : `index.html?train=08:10&date=2026-12-16`.

## Hypothèses

- Arrêt de départ = « P+R Simone Veil » (seul arrêt du GTFS contenant « Veil »).
- Seuls les bus qui passent à Simone Veil **puis** à Gare Jean Moulin sont retenus (sens gare).
- Horaires théoriques : pas de temps réel (une API SIRI existe mais demande une inscription).
- Les lignes 5 et 19 ne circulent pas le dimanche ni les jours fériés d'après le GTFS.
