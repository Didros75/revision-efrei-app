# Révision Efrei — appli PC (cours seulement)

Appli de révision qui tourne sur le PC de Melvin, branchée en direct sur ses dossiers de cours, avec Claude intégré.
Le site public GitHub Pages (`Didros75/Revision-Efrei`) reste la version lecture pour le téléphone et les amis.
Réponses en français, phrases simples. Commits avec le compte Git de Melvin, **jamais Claude en co-auteur**.

## Ce qui existe déjà (ne pas casser)
- Mod Claude Code `modes-cours-projet` : `C:\Users\chaig\.claude\mods\modes-cours-projet` (TS, tests `claude plugin test`). **Ne pas toucher au mode Projet.** Pas de git dans le mod.
- Données : `C:\Users\chaig\OneDrive\Documents\Claude_Modes\Cours\<année>\<domaine>\<matière>\` (Fiches, Flashcards, QCM, Résumés, DE, DE entraînement, Plannings, Mes cours/_originaux, `_extraits/`, `_liens.json`, `_echeances.json`, `_selection.json`).
- Scripts du mod réutilisables : `scripts/site_revision.py` (construit le site), `publier_site.py`, `importer.py` (chapitres, 0 token), `exporter.py`, `vers_pdf.ps1` (Office → PDF), `onenote.ps1`, `pont_claude.py` (serveur local 127.0.0.1:47321), `site_modele/` (interface actuelle du site : PDF.js, écran partagé, références cliquables, défilement synchronisé manuscrit/transcription, cartes, QCM).

## Décisions de Melvin
- Organisation d'une matière (maquette) : barre du haut = nom + icônes `+` (ajouter), logo Claude, loupe, roue crantée.
  Onglets : **Tout | Cours magistraux | Mes cours | Exercices | Révisions | Entraînements**. Révisions et Entraînements n'apparaissent pas dans Tout.
  Tout = chapitres repliables ; dans un chapitre, sous-sections repliables séparées par des traits : Cours magistraux (ressources du prof, plusieurs supports possibles ex. Chp1.1, Chp1.2), Mes cours (écrits par Melvin, souvent OneNote), Exercices (labs, exos, TD du prof).
- Révisions = fiches, cartes, résumés. Entraînements = QCM, DE blancs, questions ouvertes.
- Chapitres formés automatiquement (2.1/2.2 → Chapitre 2 ; chapitres d'un gros PDF), puis modifiables à la souris (renommer, fusionner, déplacer).
- Bouton `+` : cours du prof, PDF OneNote (→ transcription par Claude), exos, autre ; choix du chapitre et du TP lié ; case « préparer pour le mode » (découpage/indexation par script, 0 token).
- Coût : afficher discrètement « ≈ N % de la limite 5 h » **seulement** sur les actions Claude coûteuses (transcription, fiches, résumés, QCM, DE blanc, long chat), estimé d'après les mesures réelles précédentes.
- Chat dans l'appli avec le mode Cours (chapitres cochés, conversations sauvegardées). Claude sans fenêtre : lire tout `Claude_Modes`, écrire seulement dans `Claude_Modes/Cours`, lancer les scripts du mod.
- Mod et appli synchronisés : les fichiers sont la seule source de vérité ; ce qui est ajouté d'un côté apparaît de l'autre.
- Publication : bouton « Publier » ; documents privés possibles. Suppression → Corbeille Windows. L'appli s'ouvre au clic (pas au démarrage) ; le pont tourne en fond.
- Hors connexion sur PC pour tout ce qui est local. Téléphone : lecture seule.
- Installation : repo GitHub **privé**, une ligne PowerShell (icône Bureau + menu Démarrer), bouton « Mettre à jour l'appli ».

## Plan (dans l'ordre)
1. Préparer : repo privé `revision-efrei-app`, structure, script d'installation.
2. Serveur local : le pont sert l'appli et lit les dossiers en direct (plus de `data.js` figé), hors connexion.
3. Interface selon la maquette, responsive PC/téléphone, en reprenant le code du site (PDF, écran partagé, synchro).
4. Chapitres automatiques + modifiables, enregistrés dans `_liens.json` (lus aussi par le mod).
5. Bouton `+` complet, Corbeille, case « préparer pour le mode ».
6. Synchronisation mod ↔ appli (surveillance des fichiers des deux côtés).
7. Claude dans l'appli : `claude-agent-sdk` Python (installer après accord), tâches avec avancement + estimation de coût, chat mode Cours avec historique.
8. Révisions et Entraînements dans l'appli (cartes, QCM, DE blancs, questions ouvertes corrigées).
9. Publication (bouton, documents privés, site public régénéré avec la même interface) + mise à jour de l'appli.
10. Tests Playwright PC + téléphone à chaque étape ; guide d'une page à la fin.

Plugins actifs dans ce dossier seulement (scope local) : frontend-design, playwright, ponytail.
Pour couper ponytail : `claude plugin disable ponytail@ponytail --scope local`.

Suite du travail : voir `ROADMAP.md` (ordre et décisions récentes).
