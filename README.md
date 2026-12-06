# MyStudies (dépôt revision-efrei-app) — appli PC

## Installer

Lance **`setup/MyStudies-Setup.exe`** (téléchargé depuis ce dépôt). L'assistant :
1. vérifie Git, GitHub CLI et Python, et propose de les installer (winget) ;
2. connecte ton compte GitHub (le dépôt est privé : ton compte doit y avoir accès) ;
3. demande ton prénom et le dossier de tes cours (par défaut `Documents\CoursMyStudies`, ou celui de OneDrive) ;
4. peut créer ta boîte `mystudies-boite` (événements ajoutés depuis le téléphone) ;
5. télécharge l'appli et ses modules Python (`installer.ps1`), puis l'ouvre.

L'appli va dans `%LOCALAPPDATA%\Programs\RevisionEfrei`, avec une icône sur le Bureau et dans le menu Démarrer.
Le serveur local tourne en fond dès le démarrage de Windows. Mise à jour : bouton « Mettre à jour l'appli » dans Réglages.
Réglages du PC (dossier des cours, prénom) : `%LOCALAPPDATA%\RevisionEfrei\dossier.json`.

## Téléphone et confidentialité

Un seul dépôt privé : `<compte>/mystudies-boite`. Sa branche `main` reçoit les événements du téléphone ; sa branche `cours`
(un seul commit, refait à chaque publication) contient `data.json` et `files/` : tes cours, sans les documents cochés « Privé ».
Le site public GitHub Pages (`<compte>.github.io/Revision-Efrei`) n'a que l'**interface** (aucun cours, aucun PDF).
Le téléphone lit les cours dans le dépôt privé avec le jeton du QR code (Réglages → Téléphone) ; sans jeton, il n'affiche rien.
`scripts/publier_site.py` refuse d'envoyer des cours si la boîte n'est pas privée ; le site public est refait de zéro à chaque fois.

Sans l'assistant (Git, gh connecté et Python déjà là) :

```powershell
gh api repos/Didros75/revision-efrei-app/contents/installer.ps1 -H "Accept: application/vnd.github.raw" | Out-String | iex
```

Reconstruire l'assistant après une modification de `setup/MyStudiesSetup.cs` : `setup/construire.ps1` (compilateur C# de Windows, rien à télécharger).
Options utiles : `/apercu <dossier>` (une image par page), `/essai` (parcours sans rien installer).

## Dossiers

- `app/` : l'interface (HTML/JS), servie par le serveur local sur http://127.0.0.1:47321/app/ ; la même sert au site public.
- `serveur_appli.py` : routes de l'appli (`/app/`, `/api/…`, `/files/`), servies par `pont_mystudies.py`.
- `claude_appli.py` : Claude dans l'appli (chat, transcriptions, fiches…), limité au dossier des cours.
- `scripts/` : construction et publication du site, découpage en chapitres, export PDF, OneNote.
- `lancer.pyw` : ce que lance l'icône (démarre le serveur si besoin, ouvre la fenêtre).
- `installer.ps1`, `desinstaller.ps1` : installation / mise à jour, désinstallation (les cours ne sont jamais touchés).
- `setup/` : l'assistant d'installation.
- `tests/` : tests automatiques, à lancer depuis la racine : `py -m unittest discover -s tests -t .`

## Événements depuis un autre programme (domotique…)
Le serveur local accepte, depuis le PC seulement :
- `GET http://127.0.0.1:47321/api/evenements` : la liste.
- `POST http://127.0.0.1:47321/api/evenements` avec l'en-tête `Origin: http://127.0.0.1:47321` et un corps JSON
  `{"titre": "TP noté", "type": "TP", "date": "2026-12-15", "heure": "10:30", "matiere": "P2/Maths/Algo"}`
  (`matiere` vide = sans matière ; ajouter `"id"` pour modifier, `"id"` + `"supprimer": true` pour supprimer).
  Types : TP, Contrôle de cours, CE, DE, Présentation, Autre.

## Événements depuis le téléphone (PC éteint possible)
Le site du téléphone (`<compte>.github.io/…`) dépose chaque événement dans le repo privé `<compte>/mystudies-boite` (`evenements/<id>.json`).
Le serveur du PC relève cette boîte toutes les 5 minutes avec `gh` (compte connecté), range les événements, puis efface les fichiers (`boite_github.py`).
Sur le téléphone : Réglages → coller un jeton GitHub « fine-grained » limité à ce repo (Contents : lecture et écriture).
Dans l'autre sens, le PC dépose `evenements.json` (tous les événements) dans la boîte dès qu'ils changent : le téléphone le lit, sans « Publier ».
