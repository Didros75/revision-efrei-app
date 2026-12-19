# Feuille de route MyStudies

Ordre de travail. Un bloc = un commit testé (PC + téléphone). ✅ = fait.

## 0. Petites choses
- ✅ Espace entre les fiches et la case « Ajouter une fiche ».
- ✅ Skill ui-ux-pro-max installé dans le projet (`.claude/skills/`, hors git).
- Erreur 129 sur « Question ouverte » : attendre qu'elle revienne (le détail est dans `CoursMyStudies/_journal-appli.txt`).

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

## 6. Transcriptions `.md` (en cours)
- Point de retour : tag git `avant-markitdown` + copie des extraits et transcriptions dans `%LOCALAPPDATA%\RevisionEfrei\sauvegardes\avant-markitdown.zip`.
- MarkItDown : testé, pas branché. Tes Word/PowerPoint (LAC) n'ont aucune formule ; les maths sont en PDF et manuscrits, où il n'apporte rien. Gain réel : titres de diapo et description des images. À reprendre seulement si tu le veux.
- ✅ Gemini : clé dans Réglages (gardée sur le PC, hors OneDrive et git), choix du modèle, bouton « Transcrire avec Gemini » sur un manuscrit. Le résultat va dans `Mes cours/_essais/<nom> (Gemini).md`, jamais à la place de celui de Claude ; boutons Claude | Gemini pour comparer ; « Réessayer » si ça rate.
- ✅ Réglages : « Qui transcrit tes manuscrits : Claude | Gemini » (Gemini dès qu'une clé est enregistrée, Claude sinon), utilisé à chaque ajout. Zone « Claude » pour se connecter.
- ✅ Marques des transcriptions (consignes Claude et Gemini, affichage) : {rouge}, {entoure}, {souligne}, {coeur}, {fleche: texte}.
- ✅ Page d'un document : un seul menu « ⋯ » (aller au cours, transcrire, masquer la transcription, ranger, privé, archiver, supprimer).
- ✅ « Transcrire » / « Retranscrire » avec l'IA choisie ; la version de l'autre IA reste à part (boutons Claude | Gemini) ; « Utiliser la version … » choisit celle que Claude lit.
- ✅ Barre d'avancement ; icône en bas à droite : transcriptions en cours, et coupées (PC éteint, appli relancée, quota) à relancer ↻ ou annuler ✕.
- ✅ Marques aussi dans les formules (couleur, entouré, souligné), couleurs rouge, bleu, vert, orange, violet.
- ✅ L'IA ne relit jamais les PDF : la transcription `.md` est indexée telle quelle dans `_extraits` (plus de mise en PDF). Un PDF du prof ajouté (case « préparer ») est converti en Markdown caché par Gemini (`_extraits/<nom>/version_ia.txt`, gardé même si on ré-indexe) ; sans clé Gemini, texte brut du PDF (0 token).
- ✅ « Transcrire » aussi pour un PDF posé directement dans Mes cours : il passe dans `Mes cours/_originaux`.
- ✅ Menu « ⋯ » sous le haut de page ; l'appli s'ouvre en plein écran.
- ✅ Flèches entre deux mots ou formules : l'IA écrit {de:N}…{/de} et {vers:N}…{/vers} (texte possible : {de:N: texte}), l'appli dessine une flèche courbe par-dessus. `\textit`, `\textbf` hors formule remis en italique / gras.
- À faire si besoin : « Préparer pour l'IA » sur les cours déjà ajoutés (aujourd'hui : seulement à l'ajout).
- Pas de rattrapage des anciens manuscrits (ce sont des essais).
- Plus tard (partage aux amis) : Gemini pour toutes les actions IA quand Claude n'est pas connecté.

## 7. Génération (en cours)
- ✅ « Générer une correction » sur une feuille d'exercices ou un DE sans correction (appli PC). Claude lit les textes `_extraits` (jamais les PDF) : corrections fournies, puis TD/TP du même chapitre, puis le cours du chapitre. Il écrit `Corrections/<feuille> - correction générée.md` ; le serveur la relie à la feuille (`_liens.json`, `genere: true`). Affichée à côté de la feuille, étiquette « générée », bouton ⎙ « Imprimer en PDF ». Coût « ≈ N % » affiché dès la première mesure.
- ✅ QCM, DE blancs, transcriptions : les exercices modèles sont aussi lus dans `_extraits`, plus en PDF.
- ✅ Panneau Claude : un chapitre qui n'a que mes notes (sans cours du prof) se coche ; Claude lit alors mes transcriptions (clés `Mes cours|note|n`, comme le mod). Titre « chapitre — note », jamais deux fois le même.
- ✅ Mode Prof (Révisions et panneau Claude) : mêmes règles que le mod ; tout le chapitre, l'essentiel ou une partie précise. Les schémas Mermaid s'affichent dans le chat.
- ✅ Ressources : « Créer un schéma ou un graphe ». Claude écrit `Ressources/<notion> - <type>.md` (en-tête notion / chapitre / type). Schémas en Mermaid, graphes de fonctions tracés par l'appli (bloc `graphe` en JSON, expressions lues sans eval), dessins en SVG affichés comme image. Rubrique « Ressources » dans Révisions ; dans une fiche ou un résumé, la notion devient un lien (à chaque fois qu'elle apparaît) qui ouvre une fenêtre avec toutes ses ressources (← →). Sur un cours du prof, un bouton « Schémas (N) » en haut à droite ouvre un menu des notions du chapitre lu (cherchées dans son texte `.md`, pas le PDF) qui ont des ressources ; elle suit la page lue. Chaque notion a aussi son nom anglais (`anglais:` dans l'en-tête) pour les cours en anglais.
- ✅ « Générer des exercices » (onglet Exercices) : 4, 6 ou 10 exercices sur les chapitres cochés, indications libres. Inspirés des anciens DE, CE, TD (lus dans `_extraits`), valeurs changées, ligne « inspiré de : … », corrigé joint. Rangés dans `Exercices générés/`, affichés dans Exercices avec l'étiquette « Exercices générés ».
- ✅ Format : `.md` affiché dans l'appli (formules rendues), « Imprimer en PDF » pour les corrections générées.
- À faire : « Imprimer en PDF » aussi pour les exercices générés et les fiches ; essai réel avec Claude (coût mesuré à la première fois).

## 8. Design
- ✅ Réglages : 4 thèmes clairs de plus (Pêche, Ciel, Rose, Sable) ; « Ambiance du fond » Uni | Pastel | Dégradé | Aurore (d'après la couleur de l'appli ; haut de page flouté) ; « Style des cartes » Plat | Arrondi | Contour | Verre ; « Effets légers » Activés | Désactivés (fondu en changeant de page, cartes et boutons qui bougent un peu au survol), toujours coupés si Windows demande de réduire les animations.
- ✅ Réglages, en bas : « Dossier de tes cours » (chemin collé ou « Parcourir… » ; gardé dans `%LOCALAPPDATA%\RevisionEfrei\dossier.json` ; le serveur se relance dessus ; le mod garde son propre réglage), puis « Site public » (Publier), puis « Désinstaller l’appli » (`desinstaller.ps1` : raccourcis, serveur, code de l’appli et ses fichiers techniques ; ne touche jamais aux cours ni aux documents, ni à `sauvegardes`). Fenêtre + : plus de numéros 1, 2, 3 ni de phrase « Pas encore de matière ici ».
- ✅ Cours sortis de Claude_Modes (06/12/2026) : tout est dans `OneDrive\Documents\CoursMyStudies`, années directement dedans (`P2\Maths\Algo`…), avec À ranger, _site et les fichiers de l’appli à côté (jamais pris pour des années). Le mod n’a plus que le mode Projet (Projets restent dans Claude_Modes) ; un projet scolaire lit sa matière dans CoursMyStudies.
- ✅ Pour d’autres personnes (06/12/2026) : assistant `setup/MyStudies-Setup.exe` (programmes, compte GitHub, prénom, dossier des cours, boîte du téléphone, puis `installer.ps1`) ; prénom dans `dossier.json` (Réglages → Ton prénom), « Bonjour » sans nom sur le site public ; boîte GitHub = `<compte connecté>/mystudies-boite` (téléphone : d’après `<compte>.github.io`) ; dossier par défaut `Documents\CoursMyStudies` si pas de OneDrive. Nouveau logo (hibou) partout. Ancien pont du site public (/ouvrir, /deposer) enlevé.
- ✅ Bouton + : plusieurs fichiers d’un coup (sélection multiple, dossier entier, glisser-déposer de fichiers ou dossiers) ; rangés tout seuls si le nom dit le chapitre (Chp1, Chapitre 2.1…), sinon chapitre à choisir sur la ligne du fichier.
- ✅ Site du téléphone mis à jour tout seul : le serveur publie 90 s après le dernier changement des cours (cours, exercices, fiches, nouvelle matière, modules, archives, événements), seulement si le site a déjà été publié une fois ; pas pour la progression des cartes ; pause de 10 min après un échec (pas de réseau). « Publier » reste pour publier tout de suite. Jeton du téléphone : page GitHub pré-remplie sans expiration + QR code (Réglages → Site public). Bouton « Passer en S… » enlevé des cartes des matières.
- Pas de maquettes à part : les réglages se voient tout de suite dans l'appli. À ajuster selon ce que tu en penses.
- ✅ Panneau Claude : boutons « Mode Prof » et « Générer un schéma » au début d'une conversation.
- ✅ Page « Mes cours » : case de l'année (menu), barre des 4 modules (celui choisi s'élargit et s'éclaire), cartes des matières qui glissent en changeant de module. Chaque carte : contenu, urgence (DE proche ou cartes à revoir), dernier chapitre ouvert (gardé sur l'appareil) et frise des chapitres. Archiver une matière : sur sa carte. Menu de l'année : P1, P2, Ingé 1, Ingé 2, Ingé 3 (toujours là, même vides) ; « ⋯ » → « Modifier les modules » (renommer = renommer le dossier, ajouter, retirer s'il est vide, ordre ; gardé dans `Cours/_modules.json`) et « Archiver l'année ». Bouton + hors d'une matière : année (la dernière vue dans Mes cours), puis module, puis matière, le formulaire s'ouvre dessous. Carte en pointillé « Nouvelle matière » (même taille qu’une matière) après la dernière du module, dans Mes cours et le bouton + ; une matière vide se montre sur le PC. « Mes cours archivés » en bas de la page, au milieu. Semestres S1 à S10 (2 par année) : un clic sur l'année propose ses 2 semestres ; une matière est dans un seul semestre (`_liens.json` → `semestre`), choisi sur sa carte (« Quel semestre ? », « Passer en S6 ») ou à sa création ; sans semestre, elle se voit dans les deux. Semestre par défaut : septembre à janvier = le 1er.
- ✅ Clic droit sur un texte sélectionné : « Demander à l'IA » (le texte est mis entre « » dans la question), « Générer un schéma » (le texte devient la demande), « Copier ». Marche aussi sur les PDF (couche de texte invisible de PDF.js ; rien à sélectionner sur un scan).
- ✅ Clic droit sur une formule de maths (fiches, transcriptions, exercices générés ; aussi du texte de PDF) : « Tracer la courbe », proposé seulement si la sélection est une fonction de x. Le tracé est fait par l'appli (0 token) et enregistré comme ressource (`Ressources/courbe-….md`) ; la formule rendue devient un lien qui rouvre la courbe. Dans un PDF la courbe est créée mais le PDF ne peut pas avoir de lien.
- ✅ Clic droit sur une formule : aussi `x ↦ f(x)` et les équations / systèmes à 2 inconnues (α,β ou x,y) → droites + point solution. 3 inconnues ou plus, vecteurs, matrices : pas proposé. Correction du calcul des expressions enchaînées (x/2 + y + 3).
- ✅ Équations à 3 inconnues ou plus (jusqu'à 5) : deux inconnues sur les axes, chaque autre = un curseur (−5 à 5), le tracé et le point « solution » (2 équations) suivent en direct. Le curseur est dans le bloc ```graphe (`curseurs`), 0 token.
- ✅ Calcul écrit à la suite (a = b = c) : on trace « a = c ». Équation en x seul (x² = 2x + 3) : les deux côtés sont tracés et les croisements marqués « x = … ».
- ✅ Transcriptions : `latex_verif.py` répare les formules par règles fixes (\rotatebox, $ imbriqués, marques {rouge} orphelines, accolades/\begin/\left non fermés) et signale toute commande inconnue de la KaTeX embarquée. Gemini : réparé après chaque lot, SANS nouvel appel (décision : peu de tokens, tant pis pour la précision) ; ce qui reste est seulement signalé. Claude : lance le vérificateur lui-même avant d'indexer. Un seul texte de règles de formules pour les deux IA (`CONSIGNE_FORMULES`).
- ✅ Flèches des transcriptions : l'appli relie chaque départ à l'arrivée du même numéro la plus proche (≤ 1200 px), plus de flèche qui traverse la fiche ; `latex_verif.py` renumérote 1, 2, 3… par proximité (même page ou voisine), retire et signale les flèches sans partenaire ou écrites comme symbole (\swarrow, ↘…). Règles de flèches communes à Gemini et Claude (`CONSIGNE_FLECHES`).
- ✅ Notions liées (schémas, graphes) sur TOUTES les pages de texte : la liaison est dans diagrammes() (transcription à côté du PDF, version texte, corrigé, chat), plus seulement dans les fiches. `\begin{l}` (alignement pris pour un environnement) réparé en `\begin{array}{l}`, environnements inconnus signalés. Téléphone : le jeton est gardé dans localStorage + cookie + IndexedDB et restauré au démarrage, stockage durable demandé (non testé sur iPhone).
- ✅ Flèches inventées (chiffre entouré pris pour une flèche) : pas de deuxième regard payant (retiré, trop de tokens) ; consignes raccourcies (formules ~700 caractères, flèches ~400) : « une flèche = un trait avec une pointe », annotation compliquée = une phrase en italique sous la formule. `	ext{… L_3 …}` : le calcul sort du 	ext.
- ✅ Réglages → Téléphone : « Raccourci iPhone » réduit à un lien (#/ajouter) qui ouvre le formulaire d’ajout du site ; raccourci = une action « Ouvrir des URL ». Ancienne version (PUT GitHub) retirée : trop fragile. Non testé sur un iPhone.
- ✅ Téléphone : bouton « Demander à Claude » en haut (roue crantée tout à droite) = questions de dernière minute sur les chapitres cochés. Répond Gemini depuis le navigateur du téléphone, d'après les fiches, résumés, notes transcrites et exercices (pas le texte brut des cours du prof). La clé Gemini du PC part avec la publication dans `cle-ia.json` de la branche `cours` du dépôt PRIVÉ (jamais dans le site public : garde-fou dans `publier_site.py`) ; le téléphone la lit avec son jeton. Bascule de modèle si quota atteint.
- ✅ Plus de phrase « Touche une référence… » en haut des fiches.

## 8 bis. Note manuscrite (branche `note-manuscrite`, pas encore dans main)
- ✅ V1 : note à gauche, 1 ou 2 documents à droite ; stylo (pression), surligneur, gomme (et bout gomme du stylet), couleurs, épaisseurs, règle (déplacer, tourner, trait droit le long du bord), types de page (blanc, lignes, petits/grands carreaux, points, millimétré ; papier ; espacement ; marge), zoom, annuler/rétablir, enregistrement en direct (`Mes cours/<nom>.note.json`), « Enregistrer en PDF » (`Mes cours/<nom>.pdf`), « Modifier la note » depuis le PDF.
- ✅ V1.1 : une seule feuille sans fin (grandit en bas et à droite ; anciennes notes en pages converties), rien à droite au départ (bouton pour ajouter 1 puis 2 cours), formes comme OneNote (stylo gardé appuyé 0,6 s : droite, ovale ou rectangle, qu'on agrandit tant qu'il est posé), plein écran, fenêtre « Nouvelle note » (nom, matière, chapitre ou nouveau chapitre) et icône cahier en haut.
- ✅ V1.2 : captures collées (appui simple au doigt ou clic droit → Coller, Ctrl+V), rangées dans `Mes cours/_images-notes` ; sélection (appui sur une image, ou lasso) : déplacer, agrandir par le coin, copier (aussi vers une autre note), supprimer. Ovales reconnus plus largement.
- ✅ V1.3 : « Demander à l'IA » sur une sélection : expliquer, corriger, schéma, indice, résoudre, exercice semblable, mettre au propre, question libre. La réponse est posée sous la zone, sinon à droite, sinon plus bas (une image, comme une capture).
- ✅ V1.4 : tableaux (grille 8 × 8 au départ ; + et − à droite et en bas, tirer une colonne, une ligne ou le coin, insérer ou supprimer au milieu, 1re ligne colorée ; l'écriture suit sa case) et graphiques (bornes, pas avec 50 graduations au plus, π, quadrillage, même échelle, équations y = f(x), x² + y² = 9, x = 2, points A(1 ; 2)). Rangés dans `images` de la note (`tab`, `plan`).
- ✅ V1.5 : PDF coupé entre les tableaux, images et lignes ; une note se transcrit et garde son PDF ; menu ⋯ sur chaque document (renommer, déplacer, chapitre, ouvrir dans les fichiers, transcrire, supprimer) ; plus de % affiché sur les notes.
- Images des feuilles (Word, PowerPoint, PDF de 20 pages au plus) : sorties en fichiers à la préparation (0 token), lues par Claude seulement pour une correction.
- ✅ V1.6 : zoom de la feuille seule (Ctrl + molette, pincement, Ctrl +/-/0) ; même zoom sur les PDF (celui sous la souris) ; le zoom de l'appli se règle seulement avec le curseur de Réglages.
- Réglages par catégories (Général, Style, IA, Téléphone, Appli) ; explications dans un petit « ? ».
- V2 : texte au clavier dans les cases.
- V3 : transcription, recherche.
- À vérifier par Melvin sur sa tablette : latence et pression du stylet, paume, règle au doigt.

## 9. Tests et guide
- Tests Playwright PC + téléphone, guide d'une page.

## 10. Partage aux amis (on décide à la fin)
- Le repo de l'appli ne contient que du code : tes cours sont dans OneDrive, pas dans le repo. Le rendre public n'expose donc rien, à condition de vérifier qu'aucune clé n'y traîne.
- Chaque ami a ses cours chez lui, sa clé Google AI Studio, et Claude Code s'il l'a.
- Comptes + cloud : possible mais lourd (serveur, sécurité, coût). À éviter sauf besoin réel.

## En attente
- Gemini / ChatGPT comme IA de chat, routage par tâche : en pause.
- ✅ Cours privés sur le téléphone (06/12/2026) : le site public GitHub Pages n'a plus que l'interface ; les cours (`data.json` + `files/`) vont dans la branche `cours` du dépôt privé `mystudies-boite` (même dépôt que les événements, branche `main` jamais touchée) ; le téléphone les lit avec le jeton (QR code ou collé), PDF et images via l'API GitHub. Réglages → « Téléphone » (ex-« Site public »). Publier = deux envois (cours, puis interface) ; garde-fous : boîte privée obligatoire, pas de `files/` ni de données dans le site public. Les amis ne lisent plus les cours avec un simple lien.
