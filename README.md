# MyStudies (dépôt revision-efrei-app) — appli PC

**Installer ou mettre à jour** (coller dans PowerShell) :

```powershell
gh api repos/Didros75/revision-efrei-app/contents/installer.ps1 -H "Accept: application/vnd.github.raw" | Out-String | iex
```

Il faut `git`, `gh` connecté au compte Didros75 (une fois : `gh auth login`, GitHub.com, navigateur), Python (`py`). L'installation ajoute les modules Python (fenêtre, Claude, lecture des PDF / Word / PowerPoint). Le mod `modes-cours-projet` n'est plus nécessaire.
L'appli va dans `%LOCALAPPDATA%\Programs\RevisionEfrei`, avec une icône sur le Bureau et dans le menu Démarrer ;
le pont tourne en fond dès le démarrage de Windows. Relancer la même ligne = mise à jour.

## Dossiers

- `app/` : l'interface (HTML/JS), servie par le pont sur http://127.0.0.1:47321/app/.
- `serveur_appli.py` : routes de l'appli (`/app/`, `/api/donnees`, `/files/`), servies par `pont_mystudies.py` (serveur local).
- `scripts/` : construction du site, publication, import des chapitres, export PDF, OneNote (repris du mode Cours).
- `lancer.pyw` : ce que lance l'icône (démarre le pont si besoin, ouvre l'appli dans sa fenêtre, sans console).
- `installer.ps1` : installation / mise à jour.

## Événements depuis un autre programme (domotique…)
Le serveur local accepte, depuis le PC seulement :
- `GET http://127.0.0.1:47321/api/evenements` : la liste.
- `POST http://127.0.0.1:47321/api/evenements` avec l'en-tête `Origin: http://127.0.0.1:47321` et un corps JSON
  `{"titre": "TP noté", "type": "TP", "date": "2026-12-15", "heure": "10:30", "matiere": "Ingé 1/Maths/Crypto"}`
  (`matiere` vide = sans matière ; ajouter `"id"` pour modifier, `"id"` + `"supprimer": true` pour supprimer).
  Types : TP, Contrôle de cours, CE, DE, Présentation, Autre.

## Événements depuis le téléphone (PC éteint possible)
Le site du téléphone dépose chaque événement dans le repo privé `Didros75/mystudies-boite` (`evenements/<id>.json`).
Le serveur du PC relève cette boîte toutes les 5 minutes avec `gh`, range les événements, puis efface les fichiers (`boite_github.py`).
Sur le téléphone : Réglages → coller un jeton GitHub « fine-grained » limité à ce repo (Contents : lecture et écriture).
Dans l'autre sens, le PC dépose `evenements.json` (tous les événements) dans la boîte dès qu'ils changent : le téléphone le lit, sans « Publier ».
Un domotique peut aussi déposer un fichier dans cette boîte, même format que le POST ci-dessus avec un `"id"`.
