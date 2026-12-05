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
