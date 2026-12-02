# Révision Efrei — appli PC

Appli de révision branchée sur `Claude_Modes\Cours`, avec Claude intégré. Privé.

## Installer (ou mettre à jour)

Dans PowerShell (il faut `git`, `gh` connecté au compte Didros75, et Python) :

```powershell
gh api repos/Didros75/revision-efrei-app/contents/installer.ps1 -H "Accept: application/vnd.github.raw" | Out-String | iex
```

Ça installe l'appli dans `%LOCALAPPDATA%\Programs\RevisionEfrei`, met l'icône sur le Bureau et dans le menu Démarrer,
et lance le pont en fond au démarrage de Windows. Relancer la même ligne = mise à jour.

## Dossiers

- `app/` : l'interface (HTML/JS).
- `lancer.ps1` : ce que lance l'icône (démarre le pont si besoin, ouvre l'appli).
- `installer.ps1` : installation / mise à jour.
