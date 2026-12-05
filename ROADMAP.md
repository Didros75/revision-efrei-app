# Feuille de route MyStudies

Ordre de travail. Un bloc = un commit testé (PC + téléphone). ✅ = fait.

## 0. Petites choses
- ✅ Espace entre les fiches et la case « Ajouter une fiche ».
- ✅ Skill ui-ux-pro-max installé dans le projet (`.claude/skills/`, hors git).
- Erreur 129 sur « Question ouverte » : attendre qu'elle revienne (le détail est dans `Claude_Modes/_journal-appli.txt`).

## 1. ✅ Appli autonome (sans le mod)
- ✅ Scripts du mode Cours copiés dans `scripts/` ; serveur propre `pont_mystudies.py` (lancé au démarrage de Windows). Le mod garde ses copies (le mode Projet s'en sert).
- Si le pont du mod tourne encore, il charge le même code de l'appli : les deux marchent.
- Les consignes du mode Cours (transcription, fiches, cartes, résumés, QCM, DE) sont déjà dans `claude_appli.py`.
- Le mode Projet n'est pas touché. Décider ensuite : garder le mode Cours du mod, ou le retirer.
- Pourquoi d'abord : les blocs suivants ne modifient alors qu'un seul code, et le partage aux amis devient possible.

## 2. ✅ Ergonomie
- L'appli retient le zoom (Ctrl + molette) et prend toute la largeur.
- Icône livre à côté de « MyStudies » : ouvre directement les cours rangés.
- Cartes par module avec icône : Maths, Physique, Informatique, Formation générale.
- Renommer le dossier `Autre` en `Formation générale` (et mettre à jour `_liens.json`).

## 3. ✅ Organisation
- Supprimer une matière, un chapitre ou un document (confirmation, Corbeille Windows). Les modules ne se suppriment pas.
- Supprimer un chapitre : ses fichiers deviennent « sans chapitre ».
- Ranger un fichier sans chapitre dans un chapitre (ou en créer un).
- Archiver un document, une matière, un module ou une année. Bouton « Mes cours archivés » en bas de la page des cours.

## 4. ✅ Corrections
- Catégorie « Correction » dans le +, dossier `Corrections` de la matière.
- Lien correction → une ou plusieurs feuilles (dans `_liens.json`). La correction apparaît aussi à côté de chaque feuille liée.
- « Afficher la correction » en écran partagé ; s'il y en a plusieurs, on choisit.

## 5. ✅ Événements
- Types : TP, Contrôle de cours, CE, DE, Présentation, Autre (nom libre).
- Ajouter, modifier, supprimer ; lier à une matière et/ou un cours ; mini-calendrier à l'accueil.
- API simple (`/api/evenements`) pour un futur projet domotique.
- Ajout depuis le téléphone, même PC éteint : boîte GitHub privée `mystudies-boite`, relevée par le PC toutes les 5 min.

## 6. Transcriptions `.md`
- MarkItDown pour Word, PowerPoint et PDF texte.
- Google AI Studio (Gemini, clé gratuite) pour le manuscrit et les PDF pleins de formules, avec une consigne stricte : fidèle, rien d'inventé, passages illisibles signalés `[illisible]`, structure gardée, formules en LaTeX.
- Test d'abord : Gemini contre Claude sur « Espaces vectoriels ».
- À chaque ajout + une fois pour les anciens cours. Bouton « Réessayer » si ça rate.
- Clé saisie dans Paramètres, gardée sur le PC hors OneDrive et hors git.

## 7. Génération
- « Générer une correction » à côté des feuilles d'exercices et des DE. Priorité : corrections, TD et TP fournis ; puis les `.md` du cours. Étiquette « générée ».
- Fiches d'exercices d'entraînement par chapitre, avec indications libres. S'inspirent d'anciens DE, CE et exercices, valeurs changées, correction jointe, lien vers l'exercice source. Rangées dans Exercices avec l'étiquette « généré ».
- Format : `.md` affiché dans l'appli (formules rendues), bouton « Imprimer en PDF ».

## 8. Design
- Maquettes rapides avec ui-ux-pro-max, puis dans Paramètres : plus de fonds (pastels, dégradés), styles de cartes, effets légers avec un interrupteur (et respect de « réduire les animations » de Windows).

## 9. Tests et guide
- Tests Playwright PC + téléphone, guide d'une page.

## 10. Partage aux amis (on décide à la fin)
- Le repo de l'appli ne contient que du code : tes cours sont dans OneDrive, pas dans le repo. Le rendre public n'expose donc rien, à condition de vérifier qu'aucune clé n'y traîne.
- Chaque ami a ses cours chez lui, sa clé Google AI Studio, et Claude Code s'il l'a.
- Comptes + cloud : possible mais lourd (serveur, sécurité, coût). À éviter sauf besoin réel.

## En attente
- Gemini / ChatGPT comme IA de chat, routage par tâche : en pause.
