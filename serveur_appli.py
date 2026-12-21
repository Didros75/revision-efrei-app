"""Routes de l'appli PC, servies par pont_mystudies.py : /app/…, /api/donnees, /files/…

Tout est relu dans le dossier des cours à chaque demande de /api/donnees : les fichiers restent la seule source de vérité.
Les PDF à afficher (copies, Word/PowerPoint convertis) vont dans un cache local, refait seulement si le fichier change.
Rien ne sort du PC : le pont n'écoute que 127.0.0.1.
"""

import json
import mimetypes
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import zlib
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

sys.path.insert(0, str(Path(__file__).with_name("scripts")))
import site_revision  # noqa: E402  (même lecture des dossiers que le site public)
import claude_appli  # noqa: E402
import gemini_appli  # noqa: E402
import traduction  # noqa: E402
import sources_appli  # noqa: E402

APP = Path(__file__).with_name("app")
CACHE = Path(os.environ["LOCALAPPDATA"]) / "RevisionEfrei" / "cache"
PORT = 47321
HOTES = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
TYPES = {".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
         ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".pdf": "application/pdf"}
_verrou = threading.Lock()


def envoyer(h, code: int, corps: bytes, type_: str = "text/plain; charset=utf-8", entetes: dict | None = None):
    h.send_response(code)
    h.send_header("Content-Type", type_)
    h.send_header("Content-Length", str(len(corps)))
    h.send_header("Cache-Control", "no-cache")
    for k, v in (entetes or {}).items():
        h.send_header(k, v)
    h.end_headers()
    h.wfile.write(corps)


def fichier(h, racine: Path, rel: str):
    # abspath et pas resolve() : lancé depuis l'appli Claude (paquet MSIX), resolve() donne parfois le chemin redirigé
    # (Packages\Claude_…\LocalCache) pour le fichier mais pas pour le dossier, et tout finissait en 404.
    racine = Path(os.path.normcase(os.path.abspath(racine)))
    p = Path(os.path.normcase(os.path.abspath(racine / rel)))
    if p.is_dir():
        p = p / "index.html"
    if not p.is_relative_to(racine) or not p.is_file():
        return envoyer(h, 404, b"introuvable")
    type_ = TYPES.get(p.suffix.lower()) or mimetypes.guess_type(p.name)[0] or "application/octet-stream"
    if type_.startswith("text/") or type_.startswith("application/json") or type_.endswith("+json"):
        type_ += "; charset=utf-8"
    envoyer(h, 200, p.read_bytes(), type_)


# ---------- données en direct : relues seulement quand un fichier du dossier des cours change ----------
_construction = threading.Lock()  # site_revision.construire n'est pas réentrant (listes globales)
_etat = {"empreinte": None, "gen": 0, "donnees": None, "fond": False}


# Fichiers à côté des années qui changent le site public (les autres : réglages, journaux, mesures).
RACINE_PUBLIEE = {"_modules.json", "_archives.json", "_echeances.json"}
PROGRESSION = {"_flashcards.json", "_scores.json", "_selection.json"}
# Écrits par l'appli elle-même et jamais affichés avec les cours : pas de « Tes cours ont changé » après une publication.
SANS_EFFET = {"_selection.json", "_scores.json", "_site-config.json", "_mesures-appli.json", "_onenote-importes.json"}


def empreinte(racine: Path, publie: bool = False) -> str:
    """Résumé de tous les fichiers des cours (nom, taille, date) : change dès qu'on ajoute, modifie, renomme ou supprime.
    publie=True : seulement ce qui change le site public (pas la progression des cartes ni les fichiers de l'appli)."""
    n, somme, pile = 0, 0, [str(racine)]
    while pile:
        try:
            entrees = os.scandir(pile.pop())
        except OSError:
            continue
        with entrees:
            for e in entrees:
                if e.is_dir(follow_symlinks=False):
                    # chat, site construit, fichiers à ranger : pas des cours, l'appli n'a pas à se relire
                    if e.name not in ("_conversations", "_site", "_images-notes", "_annotations", ".git") and not (e.name in site_revision.RESERVES and Path(e.path).parent == racine):
                        pile.append(e.path)
                        # un dossier compte aussi : une matière qui vient d'être créée (vide) doit apparaître
                        somme = (somme + zlib.crc32(f"{e.path}|d".encode("utf-8", "replace"))) % 2**64
                elif not e.name.endswith(".tmp") and e.name not in SANS_EFFET and not (
                        publie and (e.name in PROGRESSION or (Path(e.path).parent == racine and e.name not in RACINE_PUBLIEE))):
                    try:
                        st = e.stat(follow_symlinks=False)
                    except OSError:  # fichier disparu ou tenu par OneDrive pendant le parcours
                        continue
                    n += 1
                    # une note manuscrite s'enregistre toutes les 2 s : seuls sa création et sa suppression comptent
                    cle = e.path if e.name.endswith(".note.json") else f"{e.path}|{st.st_size}|{st.st_mtime_ns}"
                    somme = (somme + zlib.crc32(cle.encode("utf-8", "replace"))) % 2**64
    return f"{n}-{somme}"


def version(racine: Path) -> str:
    return f"{empreinte(racine)}:{_etat['gen']}"


def _publier(e: str, d: dict):
    _etat.update(empreinte=e, donnees=d, gen=_etat["gen"] + 1)
    d["v"] = f"{e}:{_etat['gen']}"


def _convertir_en_fond(liste: list):
    """PowerPoint → PDF en arrière-plan ; l'appli se met à jour toute seule quand c'est fini (la version change).
    Sans le verrou : les cours restent lisibles et à jour pendant les minutes que prend Office."""
    try:
        site_revision.convertir(CACHE, liste)
        _etat.update(empreinte=None, gen=_etat["gen"] + 1)
    finally:
        _etat["fond"] = False


def donnees(racine: Path) -> dict:
    e = empreinte(racine)
    if _etat["donnees"] is not None and _etat["empreinte"] == e:
        return _etat["donnees"]
    # Déjà relu par une autre demande : on rend la version d'avant tout de suite.
    if not _construction.acquire(blocking=_etat["donnees"] is None):
        return _etat["donnees"]
    try:
        d = site_revision.construire(racine, CACHE, office=False)
        a_convertir = list(site_revision.A_CONVERTIR)
    finally:
        _construction.release()
    _publier(e, d)
    if a_convertir and not _etat["fond"]:
        _etat["fond"] = True
        threading.Thread(target=_convertir_en_fond, args=(a_convertir,), daemon=True).start()
    return d


def dossier_matiere(racine: Path, m: str) -> Path | None:
    """« Ingé 1/Maths/Crypto » → son dossier dans le dossier des cours, s'il existe (et seulement là)."""
    morceaux = m.split("/")
    if len(m) > 200 or len(morceaux) != 3 or any(x in ("", ".", "..") or re.search(r'[\\:*?"<>|]', x) for x in morceaux) or not annee_possible(morceaux[0]):
        return None
    cours = racine.resolve()
    d = cours.joinpath(*morceaux).resolve()
    return d if d.is_relative_to(cours) and d.is_dir() else None


def annee_possible(nom: str) -> bool:
    """Une année (P1, Ingé 1…), jamais un dossier de l'appli (_site, À ranger…) qui est à côté."""
    return not nom.startswith(("_", ".")) and nom not in site_revision.RESERVES


def enregistrer_chapitres(h, racine: Path):
    """POST /api/chapitres?m=<matière>, corps {chapitres: [{id, titre, parties}], fusions: {ancien id: nouvel id}}.
    Écrit la clé « chapitres » de <matière>/_liens.json (le reste du fichier est gardé)."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    taille = int(h.headers.get("Content-Length") or 0)
    if not d or not 0 < taille <= 300_000:
        return 400, {"ok": False, "erreur": "matière ou taille refusée"}
    try:
        corps = json.loads(h.rfile.read(taille))
        chaps, fusions = corps["chapitres"], corps.get("fusions") or {}
        assert isinstance(chaps, list) and len(chaps) <= 500 and isinstance(fusions, dict)
        propres = []
        for c in chaps:
            titre = c["titre"].strip()
            assert isinstance(c["id"], str) and 0 < len(c["id"]) <= 300 and 0 < len(titre) <= 200
            assert isinstance(c["parties"], list) and len(c["parties"]) <= 300 and all(isinstance(p, str) and len(p) <= 400 for p in c["parties"])
            propres.append({"id": c["id"], "titre": titre, "parties": c["parties"]})
        assert all(isinstance(k, str) and isinstance(v, str) for k, v in fusions.items())
    except (ValueError, KeyError, TypeError, AttributeError, AssertionError):
        return 400, {"ok": False, "erreur": "chapitres mal formés"}
    with _verrou:
        liens = lire_liens(d)
        if liens is None:
            return 409, {"ok": False, "erreur": "_liens.json illisible : rien n'a été écrit (corrige-le ou supprime-le)"}
        liens["chapitres"] = propres
        if fusions and isinstance(liens.get("chapitresPerso"), list):
            liens["chapitresPerso"] = [c for c in liens["chapitresPerso"] if not (isinstance(c, dict) and c.get("id") in fusions)]
        for doc in (liens.get("documents") or {}).values():  # notes liées à un chapitre fusionné : elles suivent
            if isinstance(doc, dict) and doc.get("chapitre") in fusions:
                doc["chapitre"] = fusions[doc["chapitre"]]
        ecrire_liens(d, liens)
    return 200, {"ok": True}


# ---------- bouton + : déposer un document dans la matière ----------
# type → (dossier dans la matière, formats acceptés). « prof » : le dossier choisi parmi ceux des cours du prof.
AJOUTS = {
    "prof": (None, {".pdf", ".docx", ".pptx"}),
    "exos": ("DE", {".pdf", ".docx", ".pptx"}),
    "onenote": ("Mes cours/_originaux", {".pdf"}),
    "perso": ("Mes cours", {".pdf", ".docx", ".pptx"}),
    "fiche": ("Fiches", {".pdf", ".docx"}),
    "correction": ("Corrections", {".pdf", ".docx", ".pptx"}),
}
OUTILS = {"Fiches", "QCM", "Flashcards", "Consignes", "Copies modèles", "DE", "DE entraînement", "Plannings", "Résumés", "Mes cours", "Corrections", "Formules", "Ressources", "Exercices générés"}
IMPORTER = Path(site_revision.__file__).with_name("importer.py")


def lire_liens(d: Path) -> dict | None:
    """<matière>/_liens.json, ou None s'il existe mais est illisible (on ne l'écrase jamais)."""
    f = d / "_liens.json"
    try:
        liens = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
        return liens if isinstance(liens, dict) else None
    except (ValueError, OSError):
        return None


def ecrire_liens(d: Path, liens: dict):
    tmp = d / "_liens.json.tmp"
    tmp.write_text(json.dumps(liens, ensure_ascii=False, indent=1), encoding="utf-8")
    for essai in range(6):  # OneDrive ou l'antivirus tiennent parfois le fichier une seconde
        try:
            os.replace(tmp, d / "_liens.json")  # jamais de fichier à moitié écrit
            return
        except PermissionError:
            if essai == 5:
                raise
            time.sleep(0.4)


def ajouter(h, racine: Path):
    """POST /api/ajouter?m=&nom=&type=&dossier=&chap=&chapNouveau=&x=&preparer=1, corps = le fichier."""
    q = parse_qs(urlparse(h.path).query)
    taille = int(h.headers.get("Content-Length") or 0)
    if not 0 < taille <= 200_000_000:
        return 400, {"ok": False, "erreur": "fichier trop gros ou vide"}
    params = {k: (q.get(k) or [""])[0] for k in ("type", "dossier", "chap", "chapNouveau", "preparer")}
    params["x"] = q.get("x", [])
    m = (q.get("m") or [""])[0]
    return ranger(racine, m, params, (q.get("nom") or [""])[0], h.rfile.read(taille))


def ranger(racine: Path, m: str, params: dict, nom: str, donnees: bytes):
    """Range un document dans la matière (bouton +, import OneNote, À ranger, Téléchargements) : même règles partout."""
    d = dossier_matiere(racine, m)
    genre = params.get("type", "")
    nom = re.sub(r'[\\/:*?"<>|]+', "-", nom).strip(" .")[:150]
    ext = Path(nom).suffix.lower()
    if not d or genre not in AJOUTS or not nom or ext not in AJOUTS[genre][1] or not 0 < len(donnees) <= 200_000_000:
        return 400, {"ok": False, "erreur": "fichier, type ou matière refusé"}
    sous = AJOUTS[genre][0]
    if sous is None:  # cours du prof : un dossier de cours existant (ou « Cours »), jamais un dossier d'outils
        sous = params.get("dossier") or "Cours"
        if sous in OUTILS or sous.startswith(("_", ".")) or re.search(r'[\\/:*?"<>|]|\.\.', sous):
            return 400, {"ok": False, "erreur": "dossier refusé"}
    with _verrou:
        liens = lire_liens(d)
        if liens is None:
            return 409, {"ok": False, "erreur": "_liens.json illisible : rien n'a été ajouté (corrige-le ou supprime-le)"}
        dossier = d / sous
        dossier.mkdir(parents=True, exist_ok=True)
        cible = dossier / nom
        if cible.exists():  # jamais de doublon « (2) » : le fichier est déjà là
            return 409, {"ok": False, "erreur": f"« {nom} » est déjà dans {sous}", "existe": True}
        cible.write_bytes(donnees)
        relatif = cible.relative_to(d).as_posix()
        chap, nouveau = str(params.get("chap") or "")[:300], str(params.get("chapNouveau") or "").strip()[:120]
        if nouveau:
            chap = "perso:" + (re.sub(r"[^a-z0-9]+", "-", nouveau.lower()).strip("-")[:50] or "chapitre")
            perso = liens.setdefault("chapitresPerso", [])
            if not any(c.get("id") == chap for c in perso if isinstance(c, dict)):
                perso.append({"id": chap, "titre": nouveau})
        exos = [str(x)[:300] for x in params.get("x") or []][:30]
        if genre == "correction":  # les feuilles qu'elle corrige (une ou plusieurs)
            liens.setdefault("documents", {})[relatif] = {"chapitre": chap, "corrige": exos}
            ecrire_liens(d, liens)
        elif genre != "fiche" and (chap or exos):
            liens.setdefault("documents", {})[relatif] = {"chapitre": chap, "exercices": exos}
            ecrire_liens(d, liens)
    # « Préparer pour l'IA » : texte extrait par script, sans IA ni quota (un manuscrit, lui, est transcrit juste après)
    if params.get("preparer") in ("1", True) and ext in (".pdf", ".docx", ".pptx") and genre != "onenote":
        subprocess.Popen([sys.executable, str(IMPORTER), "extraire", str(cible)], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if genre == "onenote":  # l'IA choisie dans Réglages transcrit le manuscrit (avancement visible, relance si coupé)
        if gemini_appli.moteur() == "gemini":
            code, rep = transcrire_manuscrit(racine, {"m": m, "fichier": relatif})
            return 200, {"ok": True, "fichier": relatif, "tache": rep.get("tache"), "moteur": "gemini", **({"erreur_transcription": rep["erreur"]} if code != 200 else {})}
        return 200, {"ok": True, "fichier": relatif, "tache": transcrire(d, m, relatif, chap, exos), "moteur": "claude"}
    return 200, {"ok": True, "fichier": relatif}


# ---------- Claude dans l'appli ----------
def titres_chapitres(m: str) -> dict:
    """clé de partie ou id de chapitre → titre, d'après les dernières données lues."""
    mat = next((x for x in (_etat["donnees"] or {}).get("matieres", []) if x.get("chemin") == m), None)
    if not mat:
        return {}
    t = {c["id"]: c["titre"] for c in mat.get("chapitres", [])}
    for g in mat.get("groupes", []):
        t[g["id"]] = g["titre"]
        for p in g["parties"]:
            t[p] = g["titre"] + ("" if t.get(p) in (None, "Document entier", g["titre"]) else f" — {t[p]}")
    # Mes notes : « chapitre — note » (et la partie si la note en a plusieurs), jamais deux fois le même titre (une fiche par titre).
    pris = set(t.values())
    for doc in mat.get("mesCours", []):
        cles = doc.get("cles") or []
        for c in cles:
            base = " — ".join(x for x in (t.get(doc.get("chapitre"), ""), doc["titre"]) if x)
            titre = base + (f" — {c['titre']}" if len(cles) > 1 and c["titre"] and c["titre"] != "Document entier" else "")
            n, unique = 2, titre
            while unique in pris:
                unique, n = f"{titre} ({n})", n + 1
            t[c["cle"]] = unique
            pris.add(unique)
    return t


def parties_du_chapitre(m: str, chap: str) -> list[str]:
    mat = next((x for x in (_etat["donnees"] or {}).get("matieres", []) if x.get("chemin") == m), {})
    return next((g["parties"] for g in mat.get("groupes", []) if g["id"] == chap), [chap] if "|" in chap else [])


def transcrire(d: Path, m: str, relatif: str, chap: str, exos: list[str], sortie: Path | None = None) -> str:
    titres = titres_chapitres(m)
    parties = parties_du_chapitre(m, chap)
    texte = claude_appli.texte_du_chapitre(d, parties[0]) if parties else ""
    consigne = claude_appli.consigne_transcription(d, relatif, titres.get(chap, ""), texte, exos, sortie)
    tid = claude_appli.lancer("transcrire", consigne, claude_appli.contexte_cours(m, d, parties, titres), d, None)
    noter_transcription(tid, m, relatif, "claude")
    return tid


# ---------- transcriptions des manuscrits : Claude ou Gemini (Réglages), suivies même si on change de page ----------
# La principale : Mes cours/<nom>.md (lue par Claude pour les fiches, corrections…). Celle de l'autre IA, à comparer :
# Mes cours/_essais/<nom> (Gemini|Claude).md. Une transcription en cours est notée dans transcriptions.json :
# si le PC s'éteint ou si l'appli redémarre, elle apparaît « coupée » et se relance d'un clic.
SUIVI = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "RevisionEfrei" / "transcriptions.json"
_verrou_suivi = threading.Lock()
NOM_MOTEUR = {"claude": "Claude", "gemini": "Gemini"}


def version_a_part(d: Path, relatif: str, moteur: str) -> Path:
    return d / "Mes cours" / "_essais" / f"{Path(relatif).stem} ({NOM_MOTEUR[moteur]}).md"


def moteur_de(md: Path) -> str:
    try:
        return "gemini" if "par Gemini (" in md.read_text(encoding="utf-8")[:600] else "claude"
    except OSError:
        return "claude"


def lire_suivi() -> list:
    try:
        l = json.loads(SUIVI.read_text(encoding="utf-8"))
        return [x for x in l if isinstance(x, dict) and x.get("id")] if isinstance(l, list) else []
    except (OSError, ValueError):
        return []


def ecrire_suivi(l: list):
    SUIVI.parent.mkdir(parents=True, exist_ok=True)
    SUIVI.write_text(json.dumps(l, ensure_ascii=False), encoding="utf-8")


def noter_transcription(tid: str, m: str, fichier: str, moteur: str, genre: str = "manuscrit"):
    with _verrou_suivi:
        l = [x for x in lire_suivi() if not (x.get("m") == m and x.get("fichier") == fichier)]
        l.append({"id": tid, "m": m, "fichier": fichier, "titre": Path(fichier).stem, "moteur": moteur, "genre": genre, "etat": "en-cours", "debut": time.time()})
        ecrire_suivi(l)


def etat_transcriptions() -> list:
    """En cours (avec l'avancement) et coupées. Une transcription finie disparaît de la liste."""
    with _verrou_suivi:
        l, garde = lire_suivi(), []
        for x in l:
            t = claude_appli._taches.get(x["id"])
            if x.get("etat") == "en-cours":
                if t is None:
                    x.update(etat="coupee", raison="Le PC s'est éteint ou l'appli a redémarré pendant la transcription.")
                elif t["etat"] in ("fini", "annule"):
                    continue
                elif t["etat"] != "en-cours":
                    erreurs = [e["texte"] for e in t["evenements"] if e.get("type") == "erreur"]
                    x.update(etat="coupee", raison=(erreurs[-1] if erreurs else "Arrêtée avant la fin.")[:300])
                else:
                    p = [e for e in t["evenements"] if e.get("type") == "progres"]
                    if p:
                        x.update(fait=p[-1]["fait"], total=p[-1]["total"])
            garde.append(x)
        if garde != l:
            ecrire_suivi(garde)
        return garde


def suivi(h, racine: Path):
    if h.command == "GET":
        return 200, {"ok": True, "liste": etat_transcriptions()}
    try:
        c = lire_json(h, 2000)
    except (ValueError, TypeError):
        return 400, {"ok": False, "erreur": "demande illisible"}
    x = next((y for y in etat_transcriptions() if y["id"] == str(c.get("id"))), None)
    if x and x["etat"] == "en-cours" and c.get("action") == "annuler":
        t = claude_appli._taches.get(x["id"])
        if t:
            t["annule"] = True  # la tâche s'arrête toute seule (Gemini entre deux appels, Claude tout de suite) et n'écrit rien de plus
        with _verrou_suivi:
            ecrire_suivi([y for y in lire_suivi() if y["id"] != x["id"]])
        return 200, {"ok": True}
    if not x or x["etat"] != "coupee":
        return 404, {"ok": False, "erreur": "transcription introuvable ou encore en cours"}
    if c.get("action") == "relancer" and x.get("genre") == "cours":
        return convertir_cours(racine, {"m": x["m"], "fichier": x["fichier"]})
    if c.get("action") == "relancer":
        return transcrire_manuscrit(racine, {"m": x["m"], "fichier": x["fichier"], "moteur": x["moteur"]})
    with _verrou_suivi:
        ecrire_suivi([y for y in lire_suivi() if y["id"] != x["id"]])
    return 200, {"ok": True}


def gemini(h, chemin: str, racine: Path):
    try:
        if h.command == "GET":
            return 200, {"ok": True, **gemini_appli.etat()}
        c = lire_json(h, 5000)
        if chemin == "/api/transcrire":
            return transcrire_manuscrit(racine, c)
        if chemin == "/api/transcription/principale":
            return garder_version(racine, c)
        if c.get("effacer"):
            gemini_appli.CONFIG.unlink(missing_ok=True)
            return 200, {"ok": True, **gemini_appli.etat()}
        if c.get("cle"):
            return 200, {"ok": True, **gemini_appli.enregistrer_cle(str(c["cle"]))}
        if c.get("moteur"):
            return 200, {"ok": True, **gemini_appli.choisir_moteur(str(c["moteur"]))}
        return 200, {"ok": True, **gemini_appli.choisir_modele(str(c.get("modele") or ""))}
    except gemini_appli.ErreurGemini as e:
        return 400, {"ok": False, "erreur": str(e)}
    except (ValueError, TypeError):
        return 400, {"ok": False, "erreur": "demande illisible"}


def apres_transcription(md: Path):
    """Comme la consigne de Claude : la transcription .md est indexée telle quelle (0 token), c'est ce texte que Claude relit."""
    subprocess.run([sys.executable, str(IMPORTER), "extraire", str(md)], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=600)


def manuscrit(racine: Path, c: dict, deplacer: bool = False):
    """(dossier de la matière, chemin du manuscrit dans la matière, PDF) d'après {m, fichier}, ou None s'il n'est pas dans Mes cours/_originaux.
    deplacer : un PDF posé directement dans Mes cours passe d'abord dans Mes cours/_originaux (il devient un manuscrit transcrit)."""
    d = dossier_matiere(racine, str(c.get("m") or ""))
    pdf = (d / str(c.get("fichier") or "")).resolve() if d else None
    if pdf and pdf.parent == (d / "Mes cours").resolve() and pdf.suffix.lower() == ".pdf" and pdf.is_file() and pdf.with_suffix(".note.json").is_file():
        return d, pdf.relative_to(d.resolve()).as_posix(), pdf  # note écrite dans l'appli : son PDF reste à côté d'elle (il est refait à chaque export)
    if deplacer and pdf and pdf.parent == (d / "Mes cours").resolve() and pdf.suffix.lower() == ".pdf" and pdf.is_file():
        cible = d / "Mes cours" / "_originaux" / pdf.name
        with _verrou:
            liens = lire_liens(d)
            if cible.exists() or liens is None:
                return None
            cible.parent.mkdir(exist_ok=True)
            os.replace(pdf, cible)
            avant, apres = pdf.relative_to(d.resolve()).as_posix(), cible.relative_to(d).as_posix()
            docs = liens.get("documents") or {}
            if avant in docs:
                docs[apres] = docs.pop(avant)
            if avant in liens.get("prives", []):
                liens["prives"] = [apres if x == avant else x for x in liens["prives"]]
            ecrire_liens(d, liens)
        pdf = cible.resolve()
    if not (pdf and pdf.is_relative_to((d / "Mes cours" / "_originaux").resolve()) and pdf.suffix.lower() == ".pdf" and pdf.is_file()):
        return None
    return d, pdf.relative_to(d.resolve()).as_posix(), pdf


def transcrire_manuscrit(racine: Path, c: dict):
    """Transcrire ou retranscrire avec l'IA choisie. Même IA que la principale : on la remplace ; l'autre IA : à part, pour comparer."""
    trouve = manuscrit(racine, c, deplacer=True)
    if not trouve:
        return 400, {"ok": False, "erreur": "manuscrit introuvable"}
    d, relatif, pdf = trouve
    m, moteur = str(c["m"]), str(c.get("moteur") or gemini_appli.moteur())
    if moteur not in NOM_MOTEUR:
        return 400, {"ok": False, "erreur": "IA inconnue"}
    if any(x["m"] == m and x["fichier"] == relatif and x["etat"] == "en-cours" for x in etat_transcriptions()):
        return 409, {"ok": False, "erreur": "ce manuscrit est déjà en train d'être transcrit"}
    principal = d / "Mes cours" / (pdf.stem + ".md")
    sortie = principal if not principal.exists() or moteur_de(principal) == moteur else version_a_part(d, relatif, moteur)
    doc = (lire_liens(d) or {}).get("documents", {}).get(relatif) or {}
    if moteur == "claude":
        return 200, {"ok": True, "moteur": moteur, "fichier": relatif, "tache": transcrire(d, m, relatif, doc.get("chapitre", ""), doc.get("exercices", []), None if sortie == principal else sortie)}
    parties = parties_du_chapitre(m, doc.get("chapitre", ""))
    contexte = claude_appli.texte_du_chapitre(d, parties[0]) if parties else ""
    tid = gemini_appli.lancer(pdf, sortie, contexte, (lambda: apres_transcription(principal)) if sortie == principal else None)
    noter_transcription(tid, m, relatif, moteur)
    return 200, {"ok": True, "moteur": moteur, "fichier": relatif, "tache": tid}


def convertir_cours(racine: Path, c: dict):
    """Cours tapé (PDF du prof, TD…) → Markdown caché fait par Gemini, que l'IA relit au lieu du PDF (formules et tableaux gardés)."""
    d = dossier_matiere(racine, str(c.get("m") or ""))
    pdf = (d / str(c.get("fichier") or "")).resolve() if d else None
    if not (pdf and pdf.is_relative_to(d.resolve()) and pdf.suffix.lower() == ".pdf" and pdf.is_file()
            and not any(x.startswith("_") for x in pdf.relative_to(d.resolve()).parts[:-1])):
        return 400, {"ok": False, "erreur": "cours introuvable"}
    relatif, m = pdf.relative_to(d.resolve()).as_posix(), str(c["m"])
    if any(x["m"] == m and x["fichier"] == relatif and x["etat"] == "en-cours" for x in etat_transcriptions()):
        return 409, {"ok": False, "erreur": "ce cours est déjà en train d'être préparé"}
    sortie = pdf.parent / "_extraits" / site_revision.nom_extrait(pdf.stem) / "version_ia.txt"
    sans = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    tid = gemini_appli.lancer(pdf, sortie, "", lambda: subprocess.run([sys.executable, str(IMPORTER), "extraire", str(pdf)], creationflags=sans, timeout=600), cours=True)
    noter_transcription(tid, m, relatif, "gemini", "cours")
    return 200, {"ok": True, "moteur": "gemini", "tache": tid}


def garder_version(racine: Path, c: dict):
    """« Utiliser cette version » : la version à part devient la principale (lue par Claude), l'ancienne principale passe à part."""
    trouve = manuscrit(racine, c)
    moteur = str(c.get("moteur") or "")
    if not trouve or moteur not in NOM_MOTEUR:
        return 400, {"ok": False, "erreur": "manuscrit introuvable"}
    d, relatif, pdf = trouve
    principal, nouvelle = d / "Mes cours" / (pdf.stem + ".md"), version_a_part(d, relatif, moteur)
    if not nouvelle.exists():
        return 404, {"ok": False, "erreur": "pas de version " + NOM_MOTEUR[moteur]}
    with _verrou:
        if principal.exists():
            os.replace(principal, version_a_part(d, relatif, moteur_de(principal)))
        os.replace(nouvelle, principal)
    threading.Thread(target=apres_transcription, args=(principal,), daemon=True).start()
    return 200, {"ok": True}


def corriger(d: Path, m: str, feuille: str):
    """« Générer une correction » d'une feuille d'exercices ou d'un DE : Claude écrit Corrections/<feuille> - correction générée.md,
    puis le serveur (pas Claude) la relie à la feuille dans _liens.json."""
    f = (d / feuille).resolve()
    if not (feuille and f.is_relative_to(d.resolve()) and f.is_file() and f.suffix.lower() in site_revision.DOCS
            and not any(x.startswith("_") for x in f.relative_to(d.resolve()).parts)):
        return 400, {"ok": False, "erreur": "feuille introuvable"}
    feuille = f.relative_to(d.resolve()).as_posix()
    # Toujours refait (0 token, quelques secondes) : une feuille préparée avant n'a pas ses images repérées.
    subprocess.run([sys.executable, str(IMPORTER), "extraire", str(f)], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=600)
    mat = next((x for x in (_etat["donnees"] or {}).get("matieres", []) if x.get("chemin") == m), {})
    liens = lire_liens(d) or {}
    docs = liens.get("documents") if isinstance(liens.get("documents"), dict) else {}
    chap = (docs.get(feuille) or {}).get("chapitre", "") if isinstance(docs.get(feuille), dict) else ""
    corrections = [c["chemin"] for c in mat.get("corrections", []) if c.get("fichier") and not (docs.get(c["chemin"]) or {}).get("genere")][:6]
    autres = [e["chemin"] for e in mat.get("exercices", []) if e.get("chemin") and not e.get("blanc") and not e.get("genere") and e["chemin"] != feuille
              and chap and (docs.get(e["chemin"]) or {}).get("chapitre") == chap][:6]
    chap_textes = [t for t in (claude_appli.texte_du_chapitre(d, p) for p in parties_du_chapitre(m, chap)) if t] if chap else []
    sortie = claude_appli.sortie_correction(d, feuille)
    rel_sortie = sortie.relative_to(d).as_posix()

    def fin(t):
        if not sortie.exists():
            return
        with _verrou:
            l = lire_liens(d)
            if l is not None:
                l.setdefault("documents", {})[rel_sortie] = {"corrige": [feuille], "genere": True}
                ecrire_liens(d, l)

    consigne = claude_appli.consigne_correction(d, m, feuille, corrections, autres, chap_textes)
    return 200, {"ok": True, "tache": claude_appli.lancer("correction", consigne, claude_appli.contexte_cours(m, d, [], {}), d, None, fin)}


# ---------- préparer pour l'IA : texte extrait par le script importer.py (pypdf, python-pptx, docx : sans IA, 0 token) ----------
_preparation = {"etat": "", "fait": 0, "total": 0}


def a_preparer(racine: Path) -> list[Path]:
    """Cours et feuilles d'exercices (PDF, Word, PowerPoint) dont le texte n'est pas encore extrait."""
    l = []
    for m in (_etat["donnees"] or {}).get("matieres", []):
        for g in ("cours", "exercices"):
            for d in m.get(g, []):
                f = (racine / m["chemin"] / d["chemin"]) if d.get("chemin") else None
                if d.get("prepare") is False and f and f.suffix.lower() in (".pdf", ".docx", ".pptx") and f.is_file():
                    l.append(f)
    return l


def preparer_tout(racine: Path):
    if _preparation["etat"] == "en-cours":
        return 409, {"ok": False, "erreur": "préparation déjà en cours"}
    fichiers = a_preparer(racine)
    _preparation.update(etat="en-cours", fait=0, total=len(fichiers))

    def tache():
        try:
            for f in fichiers:
                raison = ""
                try:
                    r = subprocess.run([sys.executable, str(IMPORTER), "extraire", str(f)], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                                       timeout=600, capture_output=True, text=True, encoding="utf-8", errors="replace")
                    rep = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
                    if not rep.get("ok"):
                        raison = str(rep.get("avertissement") or rep.get("erreur") or "extraction impossible")
                except (OSError, subprocess.TimeoutExpired, ValueError) as e:
                    raison = f"{type(e).__name__}"
                if raison and not site_revision.est_prepare(f):  # on s'en souvient : sinon le même message reviendrait à chaque fois
                    dossier = f.parent / "_extraits" / site_revision.nom_extrait(f.stem)
                    dossier.mkdir(parents=True, exist_ok=True)
                    (dossier / "echec.txt").write_text(raison, encoding="utf-8")
                _preparation["fait"] += 1
        finally:
            _preparation["etat"] = "fini"

    threading.Thread(target=tache, daemon=True).start()
    return 200, {"ok": True, "total": len(fichiers)}


def formules_chapitre(d: Path, m: str, chap: str, titre: str, pour: list[str]):
    """Fiche de formules d'un chapitre entier (plusieurs supports possibles) : liée à ses documents de cours."""
    textes = [t for t in (claude_appli.texte_du_chapitre(d, p) for p in parties_du_chapitre(m, chap)) if t]
    pour = [p for p in pour if isinstance(p, str) and (d / p).resolve().is_relative_to(d.resolve()) and (d / p).is_file()][:10]
    if not textes or not pour:
        return 400, {"ok": False, "erreur": "ce chapitre n'a pas de texte extrait (« Préparer pour l'IA »)"}
    nom = claude_appli.propre(titre or "Chapitre")[:80] + ".md"
    sortie = claude_appli.sortie_formules(d, nom)
    rel_sortie = sortie.relative_to(d).as_posix()

    def fin(t):
        if not sortie.exists():
            return
        with _verrou:
            l = lire_liens(d)
            if l is not None:
                l.setdefault("documents", {})[rel_sortie] = {"pour": pour, "genere": True}
                ecrire_liens(d, l)

    consigne = claude_appli.consigne_formules(d, m, nom, False, [], sortie, textes)
    return 200, {"ok": True, "tache": claude_appli.lancer("formules", consigne, claude_appli.contexte_cours(m, d, [], {}), d, None, fin)}


def formules(d: Path, m: str, doc: str):
    """« Générer les formules » d'un cours ou d'une feuille d'exercices : Claude écrit Formules/<doc> - formules.md (tableau),
    puis le serveur la relie au document dans _liens.json (documents → pour)."""
    f = (d / doc).resolve()
    if not (doc and f.is_relative_to(d.resolve()) and f.is_file() and f.suffix.lower() in site_revision.DOCS
            and not any(x.startswith("_") for x in f.relative_to(d.resolve()).parts)):
        return 400, {"ok": False, "erreur": "document introuvable"}
    doc = f.relative_to(d.resolve()).as_posix()
    if not (claude_appli.extraits(d, doc) / "sommaire.md").exists():  # texte pas encore extrait : on le fait (0 token)
        subprocess.run([sys.executable, str(IMPORTER), "extraire", str(f)], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=600)
    mat = next((x for x in (_etat["donnees"] or {}).get("matieres", []) if x.get("chemin") == m), {})
    liens = lire_liens(d) or {}
    docs = liens.get("documents") if isinstance(liens.get("documents"), dict) else {}
    exo = any(e.get("chemin") == doc for e in mat.get("exercices", []))
    sources: list[str] = []
    if exo:
        chap = (docs.get(doc) or {}).get("chapitre", "") if isinstance(docs.get(doc), dict) else ""
        sources += [t for t in (claude_appli.texte_du_chapitre(d, p) for p in parties_du_chapitre(m, chap)) if t] if chap else []
        sources += [str(d / c["chemin"]) if c["chemin"].endswith(".md") else str(claude_appli.extraits(d, c["chemin"]))
                    for c in mat.get("corrections", []) if doc in (c.get("corrige") or [])][:3]
    sortie = claude_appli.sortie_formules(d, doc)
    rel_sortie = sortie.relative_to(d).as_posix()

    def fin(t):
        if not sortie.exists():
            return
        with _verrou:
            l = lire_liens(d)
            if l is not None:
                l.setdefault("documents", {})[rel_sortie] = {"pour": [doc], "genere": True}
                ecrire_liens(d, l)

    consigne = claude_appli.consigne_formules(d, m, doc, exo, sources, sortie)
    return 200, {"ok": True, "tache": claude_appli.lancer("formules", consigne, claude_appli.contexte_cours(m, d, [], {}), d, None, fin)}


def traduire_texte(h):
    """POST /api/traduire {texte, vers: "en"|"fr"} : le texte traduit (Gemini), rien n'est écrit dans les cours."""
    try:
        corps = lire_json(h, 400_000)
        texte, vers = str(corps["texte"]), str(corps["vers"])
        if vers not in traduction.LANGUES:
            raise ValueError("langue")
    except (ValueError, KeyError, TypeError):
        return 400, {"ok": False, "erreur": "demande illisible"}
    try:
        return 200, {"ok": True, "texte": traduction.traduire(texte, vers)}
    except gemini_appli.ErreurGemini as e:
        return 502, {"ok": False, "erreur": str(e)}


# ---------- notes manuscrites : Mes cours/<nom>.note.json (modifiable, enregistré en direct) et Mes cours/<nom>.pdf (« Enregistrer en PDF ») ----------
def nom_note(nom: str) -> str | None:
    nom = (nom or "").strip()
    if not nom or len(nom) > 120 or nom.startswith(("_", ".")) or nom.endswith(".") or ".." in nom or re.search(r'[\\/:*?"<>|\x00-\x1f]', nom):
        return None
    return nom


def ecrire_sur(f: Path, data: bytes):
    """Écrit d'un coup (fichier .tmp puis remplacement) ; OneDrive bloque parfois le fichier : on réessaie."""
    tmp = f.with_name(f.name + ".tmp")
    tmp.write_bytes(data)
    for i in range(6):
        try:
            os.replace(tmp, f)
            return
        except PermissionError:
            if i == 5:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(0.5)


def note(h, chemin: str, racine: Path):
    q = parse_qs(urlparse(h.path).query)
    d = dossier_matiere(racine, (q.get("m") or [""])[0])
    nom = nom_note((q.get("nom") or [""])[0])
    if not d or not nom:
        return 400, {"ok": False, "erreur": "matière ou nom refusé"}
    mc = d / "Mes cours"
    jf = mc / f"{nom}.note.json"
    try:
        if chemin == "/api/note-nouvelle":
            # Jamais le nom d'un document qui existe déjà : « Enregistrer en PDF » ne doit écraser que le PDF de cette note.
            base, n = nom, 2
            while any((mc / f"{nom}{x}").exists() for x in (".note.json", ".pdf", ".md", ".docx", ".pptx")) or ((mc / "_originaux").is_dir() and any((mc / "_originaux").glob(f"{nom}.*"))):
                nom, n = f"{base} ({n})", n + 1
            corps = lire_json(h, 200_000)
            chap, nouveau = (q.get("chap") or [""])[0][:300], (q.get("chapNouveau") or [""])[0].strip()[:120]
            with _verrou:
                liens = lire_liens(d) if chap or nouveau else {}
                if liens is None:
                    return 409, {"ok": False, "erreur": "_liens.json illisible : corrige-le ou supprime-le"}
                mc.mkdir(exist_ok=True)
                ecrire_sur(mc / f"{nom}.note.json", json.dumps(corps, ensure_ascii=False).encode("utf-8"))
                if nouveau:  # même règle que le bouton + : un chapitre fait à la main
                    chap = "perso:" + (re.sub(r"[^a-z0-9]+", "-", nouveau.lower()).strip("-")[:50] or "chapitre")
                    perso = liens.setdefault("chapitresPerso", [])
                    if not any(c.get("id") == chap for c in perso if isinstance(c, dict)):
                        perso.append({"id": chap, "titre": nouveau})
                if chap:  # le PDF de la note sera rangé dans ce chapitre
                    liens.setdefault("documents", {})[f"Mes cours/{nom}.pdf"] = {"chapitre": chap, "exercices": []}
                    ecrire_liens(d, liens)
            return 200, {"ok": True, "nom": nom}
        if not jf.is_file():
            return 404, {"ok": False, "erreur": "note introuvable"}
        if h.command == "GET":
            return 200, {"ok": True, "note": json.loads(jf.read_text(encoding="utf-8"))}
        if chemin == "/api/note-coller":
            corps, seq = lire_json(h), version_presse_papiers()
            if corps.get("copier"):  # une sélection de la note vient d'être copiée (gardée par l'appli)
                return 200, {"ok": True, "seq": seq}
            if corps.get("seq") == seq:  # rien de copié ailleurs depuis : c'est elle qu'on colle
                de = dossier_matiere(racine, str(corps.get("de") or ""))
                for f in corps.get("images") or []:  # collée dans une autre matière : ses images suivent
                    src, dest = (de or d) / "Mes cours" / "_images-notes" / f, mc / "_images-notes" / f
                    if re.fullmatch(r"[0-9a-f]{40}\.png", f) and src.is_file() and not dest.exists():
                        dest.parent.mkdir(exist_ok=True)
                        ecrire_sur(dest, src.read_bytes())
                return 200, {"ok": True, "selection": True}
            return coller_image(mc)
        if chemin == "/api/note":
            corps = lire_json(h, 30_000_000)
            assert isinstance(corps.get("traits"), list) and len(corps["traits"]) <= 500_000 and isinstance(corps.get("images", []), list)
            ecrire_sur(jf, json.dumps(corps, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
            return 200, {"ok": True}
        if chemin == "/api/note-image":  # réponse de l'IA, déjà dessinée par l'appli
            import base64
            import io
            from PIL import Image
            im = Image.open(io.BytesIO(base64.b64decode(str(lire_json(h, 40_000_000)["image"]).split(",", 1)[1], validate=True)))
            return garder_image(mc, im.convert("RGBA" if im.mode == "RGBA" else "RGB"))
        if chemin == "/api/note-pdf":
            import base64
            import io
            from PIL import Image
            corps = lire_json(h, 120_000_000)
            pages, md = corps.get("pages"), corps.get("md")
            assert isinstance(pages, list) and 0 < len(pages) <= 500 and (md is None or isinstance(md, str) and len(md) <= 5_000_000)
            images = [Image.open(io.BytesIO(base64.b64decode(p.split(",", 1)[1], validate=True))).convert("RGB") for p in pages]
            sortie = io.BytesIO()
            images[0].save(sortie, "PDF", save_all=True, append_images=images[1:], resolution=150)  # 1240 px de large à 150 dpi = A4
            ecrire_sur(mc / f"{nom}.pdf", sortie.getvalue())
            if md is not None:  # note tapée : son texte pour l'IA, sans transcription
                ecrire_sur(mc / f"{nom}.md", md.encode("utf-8"))
            return 200, {"ok": True, "chemin": f"Mes cours/{nom}.pdf"}
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, AssertionError) as e:
        return 400, {"ok": False, "erreur": f"note mal formée ({type(e).__name__})"}
    except OSError as e:
        return 500, {"ok": False, "erreur": f"écriture impossible : {e}"}
    return 404, {"ok": False, "erreur": "route inconnue"}


def annotations(h, racine: Path):
    """Dessins faits sur un document (bouton Annoter) : <matière>/_annotations/<chemin du document>.json, jamais dans le document du prof.
    shortcut: un document déplacé ou renommé perd ses annotations ; à suivre comme _extraits si ça gêne."""
    q = parse_qs(urlparse(h.path).query)
    d, doc = dossier_matiere(racine, (q.get("m") or [""])[0]), (q.get("doc") or [""])[0]
    f = (d / doc).resolve() if d and doc else None
    if not f or not f.is_relative_to(d.resolve()) or not f.is_file() or any(x.startswith("_") for x in f.relative_to(d.resolve()).parts):
        return 400, {"ok": False, "erreur": "document refusé"}
    jf = d / "_annotations" / (f.relative_to(d.resolve()).as_posix().replace("/", " ~ ") + ".json")
    if h.command == "GET":
        try:
            return 200, {"ok": True, "pages": json.loads(jf.read_text(encoding="utf-8")).get("pages", {})}
        except (OSError, ValueError):
            return 200, {"ok": True, "pages": {}}
    try:
        pages = lire_json(h, 20_000_000)["pages"]
        assert isinstance(pages, dict) and all(isinstance(v, list) for v in pages.values())
    except (ValueError, KeyError, TypeError, AssertionError):
        return 400, {"ok": False, "erreur": "annotations illisibles"}
    jf.parent.mkdir(exist_ok=True)
    ecrire_sur(jf, json.dumps({"pages": pages}, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    return 200, {"ok": True}


def version_presse_papiers() -> int:
    """Numéro de Windows qui change à chaque copie, dans n'importe quel programme."""
    import ctypes
    return ctypes.windll.user32.GetClipboardSequenceNumber()


def coller_image(mc: Path):
    """Image du presse-papiers de Windows (capture, ou fichier image copié) → Mes cours/_images-notes/<empreinte>.png."""
    from PIL import Image, ImageGrab
    try:
        im = ImageGrab.grabclipboard()
        if isinstance(im, list):  # fichiers copiés dans l'explorateur
            im = next((Image.open(f) for f in im if Path(f).suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif")), None)
        if im is None:
            return 409, {"ok": False, "erreur": "Pas d'image à coller : fais d'abord une capture (Windows + Maj + S)."}
        im = im.convert("RGBA")
        if im.getextrema()[3][1]:  # transparence : sur du blanc (une capture a parfois une couche vide : ignorée)
            im = Image.alpha_composite(Image.new("RGBA", im.size, "white"), im)
        im = im.convert("RGB")
        im.thumbnail((3000, 3000))
    except (OSError, ValueError, Image.DecompressionBombError):
        return 409, {"ok": False, "erreur": "Image du presse-papiers illisible : refais la capture."}
    return garder_image(mc, im)


def garder_image(mc: Path, im):
    import hashlib
    import io
    sortie = io.BytesIO()
    im.save(sortie, "PNG")
    nom = hashlib.sha1(sortie.getvalue()).hexdigest() + ".png"
    # shortcut: une image retirée d'une note reste dans ce dossier (Annuler, note remise de la Corbeille), à nettoyer si le dossier devient gros
    (mc / "_images-notes").mkdir(exist_ok=True)
    ecrire_sur(mc / "_images-notes" / nom, sortie.getvalue())
    return 200, {"ok": True, "img": nom, "l": im.width, "h": im.height}


def lire_json(h, limite=100_000):
    taille = int(h.headers.get("Content-Length") or 0)
    if not 0 < taille <= limite:
        raise ValueError("taille")
    corps = json.loads(h.rfile.read(taille))
    if not isinstance(corps, dict):
        raise ValueError("forme")
    return corps


def route_claude(h, chemin: str, racine: Path):
    q = parse_qs(urlparse(h.path).query)
    m = (q.get("m") or [""])[0]
    if chemin == "/api/claude/etat":
        return 200, {"connecte": (Path.home() / ".claude" / ".credentials.json").exists(),
                     "estimations": {a: claude_appli.estimation(a) for a in ("transcrire", "chat", "chat-long", "correction", "note", *claude_appli.TYPES_GENERES)}}
    if chemin == "/api/claude/connexion" and h.command == "POST":
        import claude_agent_sdk
        cli = Path(claude_agent_sdk.__file__).parent / "_bundled" / "claude.exe"
        subprocess.Popen([str(cli), "auth", "login"], creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
        return 200, {"ok": True}
    if chemin.startswith("/api/taches/"):
        e = claude_appli.etat_tache(chemin.rsplit("/", 1)[1], int((q.get("depuis") or ["0"])[0] or 0))
        return (200, e) if e else (404, {"ok": False})
    d = dossier_matiere(racine, m)
    if not d:
        return 400, {"ok": False, "erreur": "matière inconnue"}
    if chemin == "/api/claude/conversations":
        try:  # chapitres cochés la dernière fois (_selection.json) : le périmètre de départ du chat
            sel = json.loads((d / "_selection.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            sel = []
        return 200, {"conversations": claude_appli.lister_conversations(d), "selection": sel if isinstance(sel, list) else []}
    if chemin == "/api/claude/conversation":
        c = claude_appli.lire_conversation(d, (q.get("id") or [""])[0])
        return (200, c) if c else (404, {"ok": False})
    if chemin == "/api/claude/note" and h.command == "POST":  # passage entouré dans une note manuscrite
        import base64
        try:
            corps = lire_json(h, 12_000_000)
            action, question = str(corps["action"]), str(corps.get("question") or "").strip()[:500]
            texte = str(corps.get("texte") or "").strip()[:20_000]  # note tapée : le passage choisi, en texte
            image = "" if texte else str(corps["image"]).removeprefix("data:image/jpeg;base64,")
            assert action in claude_appli.ACTIONS_NOTE and (question or action != "question")
            assert texte or base64.b64decode(image, validate=True).startswith(b"\xff\xd8")
            textes = [x for x in (claude_appli.texte_du_chapitre(d, str(c)[:400]) for c in (corps.get("chapitres") or [])[:30]) if x]
        except (ValueError, KeyError, TypeError, AssertionError):
            return 400, {"ok": False, "erreur": "demande illisible"}
        demande = claude_appli.ACTIONS_NOTE[action] + question + (f"\n\nPassage choisi par l'élève :\n<<<\n{texte}\n>>>" if texte else "")
        return 200, {"ok": True, "tache": claude_appli.lancer("note", demande, claude_appli.contexte_note(m, textes, bool(texte), [] if textes else claude_appli.index_chapitres(d)), d, None, image=image)}
    if chemin == "/api/claude/corriger" and h.command == "POST":
        try:
            return corriger(d, m, str(lire_json(h, 5000)["fichier"]))
        except (ValueError, KeyError, TypeError):
            return 400, {"ok": False, "erreur": "demande illisible"}
    if chemin == "/api/claude/formules" and h.command == "POST":
        try:
            c = lire_json(h, 5000)
            if c.get("chapitre"):
                return formules_chapitre(d, m, str(c["chapitre"]), str(c.get("titre") or ""), list(c.get("pour") or []))
            return formules(d, m, str(c["fichier"]))
        except (ValueError, KeyError, TypeError):
            return 400, {"ok": False, "erreur": "demande illisible"}
    if chemin == "/api/claude/generer" and h.command == "POST":
        try:
            corps = lire_json(h)
            typ = str(corps["type"])
            cles = [str(c)[:400] for c in corps.get("chapitres") or []][:30]
            n = max(1, min(int(corps.get("n") or 0) or (20 if typ == "cartes" else 10), 60))
            minutes = max(10, min(int(corps.get("minutes") or 60), 240))
            niveau = corps.get("niveau") if corps.get("niveau") in claude_appli.NIVEAUX else "Moyen"
            assert typ in claude_appli.TYPES_GENERES and (cles or typ == "ressource")
        except (ValueError, KeyError, TypeError, AssertionError):
            return 400, {"ok": False, "erreur": "coche au moins un chapitre"}
        titres = titres_chapitres(m)
        chaps = [{"cle": c, "titre": titres.get(c, c.split("|")[-1]), "texte": claude_appli.texte_du_chapitre(d, c)} for c in cles]
        chaps = [c for c in chaps if c["texte"]]
        if not chaps and typ != "ressource":  # un schéma : Claude cherche lui-même la notion dans la matière
            return 400, {"ok": False, "erreur": "ces chapitres n'ont pas de texte extrait (« Préparer pour l'IA »)"}
        mat = next((x for x in (_etat["donnees"] or {}).get("matieres", []) if x.get("chemin") == m), {})
        exos = [e["chemin"] for e in mat.get("exercices", []) if e.get("chemin") and not e.get("blanc") and not e.get("genere")][:8]
        consigne = claude_appli.consigne_generer(typ, d, m, chaps, exos, n=n, niveau=niveau, minutes=minutes, demande=str(corps.get("demande") or "").strip()[:1000])
        consigne += claude_appli.regle_sources(chaps)
        return 200, {"ok": True, "tache": claude_appli.lancer(typ, consigne, claude_appli.contexte_cours(m, d, cles, titres), d, None)}
    if chemin == "/api/claude/message" and h.command == "POST":
        try:
            corps = lire_json(h)
            texte = str(corps["texte"]).strip()[:20_000]
            cles = [str(c)[:400] for c in corps.get("chapitres") or []][:50]
            assert texte
        except (ValueError, KeyError, AssertionError):
            return 400, {"ok": False, "erreur": "message vide ou mal formé"}
        conv = claude_appli.lire_conversation(d, str(corps.get("conversation") or "")) or             {"id": f"{time.strftime('%Y%m%d-%H%M%S')}-{os.urandom(2).hex()}", "titre": texte[:60], "session": None, "messages": []}
        conv["messages"].append({"role": "moi", "texte": texte, "quand": int(time.time())})
        conv["maj"] = int(time.time())
        claude_appli.ecrire_conversation(d, conv)
        with _verrou:  # gardé pour la prochaine fois
            (d / "_selection.json").write_text(json.dumps(cles, ensure_ascii=False), encoding="utf-8")

        def fin(t):
            c = claude_appli.lire_conversation(d, conv["id"]) or conv
            c["session"] = t.get("session") or c.get("session")
            erreur = next((e["texte"] for e in reversed(t["evenements"]) if e["type"] == "erreur"), "")
            c["messages"].append({"role": "claude", "texte": t["texte"] or (f"*Pas de réponse : {erreur}*" if erreur else "*Pas de réponse.*"),
                                  "quand": int(time.time()), "cout": t.get("cout")})
            c["maj"] = int(time.time())
            claude_appli.ecrire_conversation(d, c)
        action = "chat-long" if len(conv["messages"]) > 12 else "chat"
        tid = claude_appli.lancer(action, texte, claude_appli.contexte_cours(m, d, cles, titres_chapitres(m)), d, conv.get("session"), fin)
        return 200, {"ok": True, "tache": tid, "conversation": conv["id"]}
    return 404, {"ok": False}


# ---------- Corbeille : un document supprimé va dans la Corbeille de Windows (récupérable) ----------
def vers_corbeille(fichiers: list[Path]) -> bool:
    import ctypes
    from ctypes import wintypes

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", wintypes.LPCWSTR), ("pTo", wintypes.LPCWSTR),
                    ("fFlags", ctypes.c_ushort), ("fAnyOperationsAborted", wintypes.BOOL), ("hNameMappings", ctypes.c_void_p),
                    ("lpszProgressTitle", wintypes.LPCWSTR)]
    op = SHFILEOPSTRUCTW(wFunc=3, pFrom="\0".join(str(f) for f in fichiers) + "\0\0",  # 3 = suppression
                         fFlags=0x40 | 0x10 | 0x4 | 0x400)  # Corbeille, sans question, sans fenêtre, sans erreur affichée
    return ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op)) == 0 and not op.fAnyOperationsAborted


def elements_corbeille(dossier: Path) -> list[dict]:
    """Ce qui est dans la Corbeille de Windows et venait de `dossier` : lu dans les fichiers $I (chemin d'origine, date), le plus récent d'abord.
    Corbeille de ce compte = le seul sous-dossier de $Recycle.Bin qu'on peut ouvrir sans droits d'administrateur."""
    base, dedans, res = Path(dossier.anchor) / "$Recycle.Bin", os.path.normcase(str(dossier)) + os.sep, []
    try:
        comptes = [c for c in base.iterdir() if c.is_dir()]
    except OSError:
        return []
    for compte in comptes:
        try:
            infos = list(compte.glob("$I*"))
        except OSError:
            continue
        for i in infos:
            try:
                b = i.read_bytes()
                version, taille, quand = struct.unpack_from("<qqq", b)
                if version == 2:
                    n = struct.unpack_from("<i", b, 24)[0]
                    origine = b[28:28 + 2 * n].decode("utf-16-le").rstrip("\0")
                else:  # Windows Vista à 8 : chemin de taille fixe
                    origine = b[24:24 + 520].decode("utf-16-le").split("\0")[0]
            except (OSError, struct.error, UnicodeDecodeError):
                continue
            r = i.with_name("$R" + i.name[2:])
            if not os.path.normcase(origine).startswith(dedans) or not r.exists() or any(p.startswith("_") for p in Path(origine).parts[-3:]):
                continue
            res.append({"id": i.name, "dossier_corbeille": compte, "origine": origine, "rel": Path(origine).relative_to(dossier).as_posix(),
                        "quand": (quand - 116444736000000000) / 10_000_000, "taille": taille, "est_dossier": r.is_dir()})
    return sorted(res, key=lambda e: -e["quand"])


def corbeille_liste(h, racine: Path):
    """GET /api/corbeille-liste?m= : les 30 derniers éléments de cette matière mis à la Corbeille."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    if not d:
        return 400, {"ok": False, "erreur": "matière inconnue"}
    return 200, {"ok": True, "elements": [{k: e[k] for k in ("id", "rel", "quand", "taille", "est_dossier")} for e in elements_corbeille(d)[:30]]}


def restaurer(h, racine: Path):
    """POST /api/restaurer?m=, corps {id: "$I…"} : remet l'élément de la Corbeille à sa place d'origine dans la matière."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    taille = int(h.headers.get("Content-Length") or 0)
    try:
        ident = json.loads(h.rfile.read(taille))["id"] if d and 0 < taille <= 2_000 else None
        assert isinstance(ident, str) and re.fullmatch(r"\$I[A-Za-z0-9]{6}(\.[^\\/:*?\"<>|]{1,40})?", ident)
    except (ValueError, KeyError, TypeError, AssertionError):
        return 400, {"ok": False, "erreur": "demande refusée"}
    with _verrou:
        e = next((x for x in elements_corbeille(d) if x["id"] == ident), None)  # seulement ce qui venait de cette matière
        if not e:
            return 404, {"ok": False, "erreur": "plus dans la Corbeille"}
        dest = Path(e["origine"])
        if dest.exists():
            return 409, {"ok": False, "erreur": f"« {dest.name} » existe déjà à cet endroit"}
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(e["dossier_corbeille"] / ("$R" + ident[2:])), str(dest))
        (e["dossier_corbeille"] / ident).unlink(missing_ok=True)
    return 200, {"ok": True, "rel": e["rel"]}


def graphe_valide(g, notion: str) -> dict:
    """Le graphe envoyé par l'appli, vérifié champ par champ (tracé plus tard par l'appli, mot à mot, jamais exécuté). Lève AssertionError sinon."""
    assert isinstance(g, dict)
    fonctions = [str(f).strip() for f in g.get("fonctions") or []]
    verticales = g.get("verticales") or []
    assert 0 < len(fonctions) + len(verticales) <= 5 and len(fonctions) <= 5 and len(verticales) <= 5
    assert all(0 < len(f) <= 300 and re.fullmatch(r"[0-9a-zA-Z+\-*/^().,\s]+", f) for f in fonctions)
    def nombre_ou_expr(v):  # un nombre, ou une expression en x, y, u, v, w (curseurs) que l'appli lira mot à mot
        return (isinstance(v, (int, float)) and abs(v) < 1e6) or (isinstance(v, str) and 0 < len(v) <= 300 and re.fullmatch(r"[0-9a-zA-Z+\-*/^().,\s]+", v) is not None)
    assert all(nombre_ou_expr(v) for v in verticales)
    # Jamais de « \ » dans le bloc : le texte du cours passe par le rendu des formules (\quad, \( … y sont réécrits) avant d'être lu comme du JSON.
    noms = [str(n).replace("\\", "")[:120] for n in g.get("noms") or []][:5]
    res = {"titre": "Courbe", "fonctions": fonctions, "noms": noms or ["f(x) = " + f for f in fonctions]}
    if verticales:
        res["verticales"] = list(verticales)
    x = g.get("x")
    if x is not None:
        assert isinstance(x, list) and len(x) == 2 and all(isinstance(v, (int, float)) and abs(v) < 1e6 for v in x) and x[0] < x[1]
        res["x"] = x
    axes = g.get("axes")
    if axes is not None:
        assert isinstance(axes, list) and len(axes) == 2 and all(isinstance(a, str) and 0 < len(a) <= 12 for a in axes)
        res["axes"] = axes
    curseurs = g.get("curseurs") or []
    assert isinstance(curseurs, list) and len(curseurs) <= 3
    for i, c in enumerate(curseurs):
        assert isinstance(c, dict) and c.get("id") == "uvw"[i] and isinstance(c.get("nom"), str)
        nombres = [c.get(k) for k in ("min", "max", "val", "pas")]
        assert all(isinstance(v, (int, float)) and abs(v) < 1e6 for v in nombres) and c["min"] < c["max"] and c["min"] <= c["val"] <= c["max"] and c["pas"] > 0
    if curseurs:
        res["curseurs"] = [{"id": c["id"], "nom": c["nom"].replace("\\", "")[:12], "min": c["min"], "max": c["max"], "val": c["val"], "pas": c["pas"]} for c in curseurs]
    points = g.get("points") or []
    assert isinstance(points, list) and len(points) <= 10
    res["points"] = []
    for p in points:
        assert isinstance(p, list) and len(p) in (2, 3) and all(nombre_ou_expr(v) for v in p[:2])
        res["points"].append(p[:2] + ([str(p[2])[:30]] if len(p) == 3 else []))
    return res


def enregistrer_courbe(h, racine: Path):
    """POST /api/courbe?m=, corps {notion, graphe: {fonctions, verticales?, noms?, x?, axes?, points?}, tex?: bool} (ou, plus simple, {notion, expr}).
    Une formule sélectionnée devient la ressource Ressources/courbe-<empreinte>.md (bloc ```graphe, tracé par l'appli : aucun token).
    La notion = le texte de la formule : c'est elle qui devient un lien dans les cours."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    taille = int(h.headers.get("Content-Length") or 0)
    try:
        corps = json.loads(h.rfile.read(taille)) if d and 0 < taille <= 8_000 else None
        notion = " ".join(str(corps["notion"]).split()).strip('"')
        assert 2 < len(notion) <= 300 and not notion.startswith("---")
        brut = corps["graphe"] if "graphe" in corps else {"fonctions": [corps["expr"]], "x": corps.get("x")}
        graphe = graphe_valide(brut, notion)
    except (ValueError, KeyError, TypeError, AttributeError, AssertionError):
        return 400, {"ok": False, "erreur": "formule refusée"}
    rel = f"Ressources/courbe-{zlib.crc32((notion + chr(0) + json.dumps(graphe, sort_keys=True)).encode('utf-8')):08x}.md"
    with _verrou:
        (d / "Ressources").mkdir(exist_ok=True)
        formule = f"${notion}$\n\n" if corps.get("tex") is True else ""
        contenu = f"---\nnotion: {notion}\ntype: graphe\n---\n# Courbe\n\n{formule}```graphe\n{json.dumps(graphe, ensure_ascii=False)}\n```\n"
        (d / rel).write_text(contenu, encoding="utf-8")
    return 200, {"ok": True, "chemin": rel}


def fichiers_doc(d: Path, rel: str) -> list[Path]:
    """Les fichiers d'un document de la matière ; liste vide si le chemin est refusé ou n'existe pas."""
    p, d = (d / rel).resolve(), d.resolve()
    if not rel or len(rel) > 400 or not p.is_relative_to(d) or p == d:
        return []
    # « Fiches/x » (sans extension) = toutes ses versions : x.md, x.pdf…
    trouves = [p] if p.is_file() else [f for f in p.parent.glob("*") if f.is_file() and f.stem == p.name] if p.parent.is_dir() else []
    return [] if any(f.name.startswith("_") for f in trouves) else trouves


def document_connu(d: Path, rel: str) -> bool:
    """Vrai aussi pour « Mes cours/x.pdf » d'une note manuscrite pas encore enregistrée en PDF."""
    return bool(fichiers_doc(d, rel) or (re.fullmatch(r"Mes cours/[^/]+\.pdf", rel) and fichiers_doc(d, rel[:-4] + ".note.json")))


def ouvrir_document(h, racine: Path):
    """POST /api/ouvrir?m=, corps {chemin} : l'explorateur Windows, avec le fichier sélectionné."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    try:
        trouves = fichiers_doc(d, str(lire_json(h, 5000)["chemin"])) if d else []
    except (ValueError, KeyError, OSError):
        trouves = []
    if not trouves:
        return 404, {"ok": False, "erreur": "fichier introuvable"}
    subprocess.Popen(f'explorer /select,"{trouves[0]}"')  # pas une liste : l'explorateur veut les guillemets autour du chemin seul
    return 200, {"ok": True}


def deplacer_document(h, racine: Path):
    """POST /api/deplacer?m=, corps {fichiers (dans la matière), vers (matière), type ("" : le même)}.
    Son texte préparé, ses transcriptions et ses images suivent. Jamais d'écrasement ; si un fichier bloque, tout revient à sa place."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    try:
        corps = lire_json(h, 20_000)
        rels, genre = corps["fichiers"], str(corps.get("type") or "")
        vers = dossier_matiere(racine, str(corps.get("vers") or ""))
        assert d and vers and isinstance(rels, list) and 0 < len(rels) <= 5 and all(isinstance(r, str) for r in rels)
        groupes = {r: fichiers_doc(d, r) for r in rels}
        assert all(groupes.values()) and genre in ("", "prof", "exos", "perso", "fiche", "correction")
    except (ValueError, KeyError, AssertionError, OSError):
        return 400, {"ok": False, "erreur": "document ou matière refusé"}
    d, vers = d.resolve(), vers.resolve()
    tous = [f for l in groupes.values() for f in l]
    if any(x["m"] == str((parse_qs(urlparse(h.path).query).get("m") or [""])[0]) and x["fichier"] in rels and x["etat"] == "en-cours" for x in etat_transcriptions()):
        return 409, {"ok": False, "erreur": "il est en train d'être lu par l'IA : attends la fin"}
    if genre:
        if len(rels) > 1 or any(f.suffix.lower() not in AJOUTS[genre][1] for f in tous):
            return 400, {"ok": False, "erreur": "ce document ne peut pas changer de type"}
        if genre == "prof" and site_revision.explicite(tous[0].name):  # l'appli classe ces noms dans Exercices, où qu'ils soient
            return 409, {"ok": False, "erreur": "son nom (TD, TP, DE…) le classe toujours dans Exercices : renomme d'abord le fichier sur ton PC"}
        sous = AJOUTS[genre][0]
        if sous is None:  # le dossier de cours que la matière a déjà
            mat = next((x for x in (_etat["donnees"] or {}).get("matieres", []) if (racine / x["chemin"]).resolve() == vers), {})
            sous = next((c["dossier"] for c in mat.get("cours", []) if c.get("dossier")), "Cours")

    def place(f: Path) -> Path:
        return vers / sous / f.name if genre else vers / f.relative_to(d)
    paires = [(f, place(f)) for f in tous]
    copies = []
    for f in tous:
        ex = f.parent / "_extraits" / site_revision.nom_extrait(f.stem)
        seul = not any(x.is_file() and x.stem == f.stem and x not in tous for x in f.parent.iterdir())  # TD2.docx et TD2.pdf partagent leur texte préparé
        if ex.is_dir() and seul and (ex, place(f).parent / "_extraits" / ex.name) not in paires:
            paires.append((ex, place(f).parent / "_extraits" / ex.name))
        if f.parent == d / "Mes cours" or f.parent == d / "Mes cours" / "_originaux":
            for ia in NOM_MOTEUR:
                essai = version_a_part(d, f.name, ia)
                if not genre and essai.is_file() and (essai, vers / essai.relative_to(d)) not in paires:
                    paires.append((essai, vers / essai.relative_to(d)))
        if f.name.endswith(".note.json"):  # ses images (captures) : copiées, une autre note peut s'en servir
            for nom in set(re.findall(r"[0-9a-f]{40}\.png", f.read_text(encoding="utf-8"))):
                copies.append((d / "Mes cours" / "_images-notes" / nom, vers / "Mes cours" / "_images-notes" / nom))
    if all(a == b for a, b in paires):
        return 400, {"ok": False, "erreur": "il est déjà là"}
    pris = next((b for a, b in paires if b.exists() and a.is_file()), None)
    if pris:
        return 409, {"ok": False, "erreur": f"« {pris.name} » existe déjà là-bas"}
    paires = [(a, b) for a, b in paires if not b.exists()]  # vieux texte préparé d'un document du même nom : il sera refait
    with _verrou:
        liens, liens2 = lire_liens(d), lire_liens(vers)
        if liens is None or liens2 is None:
            return 409, {"ok": False, "erreur": "_liens.json illisible : rien n'a été déplacé"}
        faits = []
        try:
            for a, b in copies:
                if a.is_file() and not b.exists():
                    b.parent.mkdir(parents=True, exist_ok=True)
                    ecrire_sur(b, a.read_bytes())
            for a, b in paires:
                b.parent.mkdir(parents=True, exist_ok=True)
                os.replace(a, b)
                faits.append((a, b))
        except OSError as e:
            for a, b in reversed(faits):
                os.replace(b, a)
            return 500, {"ok": False, "erreur": f"fichier bloqué (ouvert dans un autre programme, ou OneDrive) : rien n'a été déplacé ({type(e).__name__})"}
        noms = {}
        for r, l in groupes.items():
            nouveau = place(l[0]).relative_to(vers).as_posix()
            noms[r] = nouveau if l[0].relative_to(d).as_posix() == r else Path(nouveau).with_suffix("").as_posix()
            if r.endswith(".note.json"):  # titre et chapitre d'une note sont rangés sous le nom de son PDF
                noms[r[:-10] + ".pdf"] = nouveau[:-10] + ".pdf"
        if vers == d:
            liens2 = liens
        docs = liens.get("documents") if isinstance(liens.get("documents"), dict) else {}
        for a, b in noms.items():
            entree = docs.pop(a, None)
            if isinstance(entree, dict):
                if vers != d:  # chapitre et feuilles liées : ceux de l'ancienne matière
                    entree = {k: v for k, v in entree.items() if k not in ("chapitre", "exercices", "corrige", "pour")}
                if entree:
                    liens2.setdefault("documents", {})[b] = entree
            if a in liens.get("prives", []):  # un document privé le reste
                liens["prives"] = [x for x in liens["prives"] if x != a]
                liens2.setdefault("prives", []).append(b)
        if vers == d:
            for e in docs.values():
                for k in ("exercices", "corrige", "pour") if isinstance(e, dict) else ():
                    if isinstance(e.get(k), list):
                        e[k] = [noms.get(x, x) for x in e[k]]
        else:
            ecrire_liens(vers, liens2)
        ecrire_liens(d, liens)
    return 200, {"ok": True, "chemin": noms[rels[0]]}


def corbeille(h, racine: Path):
    """POST /api/corbeille?m=, corps {fichiers: [chemins dans la matière]}. Retire aussi leurs liens dans _liens.json."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    taille = int(h.headers.get("Content-Length") or 0)
    try:
        rels = json.loads(h.rfile.read(taille))["fichiers"] if d and 0 < taille <= 20_000 else None
        assert isinstance(rels, list) and 0 < len(rels) <= 5 and all(isinstance(r, str) for r in rels)
    except (ValueError, KeyError, TypeError, AssertionError):
        return 400, {"ok": False, "erreur": "demande refusée"}
    chemins = []
    for r in rels:
        trouves = fichiers_doc(d, r)
        if not trouves:
            return 400, {"ok": False, "erreur": f"fichier refusé : {r}"}
        chemins += trouves
    with _verrou:
        if not vers_corbeille(chemins):
            return 500, {"ok": False, "erreur": "Windows n'a pas pu mettre le fichier à la Corbeille"}
        liens = lire_liens(d)
        if liens and isinstance(liens.get("documents"), dict) and any(r in liens["documents"] for r in rels):
            for r in rels:
                liens["documents"].pop(r, None)
            ecrire_liens(d, liens)
    return 200, {"ok": True}


def supprimer_matiere(h, racine: Path):
    """POST /api/supprimer-matiere?m= : tout le dossier de la matière à la Corbeille (les modules et années restent)."""
    m = (parse_qs(urlparse(h.path).query).get("m") or [""])[0]
    d = dossier_matiere(racine, m)
    if not d:
        return 400, {"ok": False, "erreur": "matière inconnue"}
    with _verrou:
        if not vers_corbeille([d]):
            return 500, {"ok": False, "erreur": "Windows n'a pas pu mettre la matière à la Corbeille"}
        archives = lire_archives(racine)
        reste = [x for x in archives if x != m and not x.startswith(m + "/")]
        if reste != archives:
            ecrire_json(racine / "_archives.json", reste)
    return 200, {"ok": True}


def lire_archives(racine: Path) -> list:
    try:
        a = json.loads((racine / "_archives.json").read_text(encoding="utf-8"))
        return [x for x in a if isinstance(x, str)] if isinstance(a, list) else []
    except (OSError, ValueError):
        return []


def archiver(h, racine: Path):
    """POST /api/archiver, corps {chemin: « année[/module[/matière[/document]]] » depuis le dossier des cours, archive: bool}."""
    try:
        corps = lire_json(h, 5000)
        rel = str(corps["chemin"]).strip("/")
        morceaux = rel.split("/")
        assert 0 < len(rel) <= 500 and not any(x in ("", ".", "..") or re.search(r'[\\:*?"<>|]', x) for x in morceaux) and annee_possible(morceaux[0])
    except (ValueError, KeyError, AssertionError):
        return 400, {"ok": False, "erreur": "chemin refusé"}
    cours = racine.resolve()
    p = cours.joinpath(*morceaux).resolve()
    if not p.is_relative_to(cours) or p == cours or not p.exists():
        return 400, {"ok": False, "erreur": "introuvable"}
    with _verrou:
        archives = [x for x in lire_archives(racine) if x != rel]
        ecrire_json(racine / "_archives.json", archives + ([rel] if corps.get("archive") else []))
    if apres_evenement:
        apres_evenement()  # les matières proposées au téléphone changent
    return 200, {"ok": True}


RE_SEMESTRE = re.compile(r"S([1-9]|10)")


def matieres_cours(racine: Path) -> list[tuple[str, str]]:
    """[(« année/domaine/matière », semestre ou "")] de toutes les matières du dossier des cours."""
    l = []
    for d in sorted(racine.glob("*/*/*")):
        if d.is_dir() and annee_possible(d.parent.parent.name) and not d.parent.name.startswith(("_", ".")) and not d.name.startswith(("_", ".")):
            sem = str((lire_liens(d) or {}).get("semestre") or "")
            l.append((d.relative_to(racine).as_posix(), sem if RE_SEMESTRE.fullmatch(sem) else ""))
    return l


def semestre_actuel() -> str:
    s = str(claude_appli.reglages().get("semestre") or "")
    return s if RE_SEMESTRE.fullmatch(s) else ""


def choisir_semestre(racine: Path, sem: str):
    """Semestre actuel : ses matières sortent des archives, celles des autres semestres y vont. Les matières sans semestre ne bougent pas."""
    with _verrou:
        archives = lire_archives(racine)
        for chemin, s in matieres_cours(racine):
            if s:
                archives = [x for x in archives if x != chemin] + ([chemin] if s != sem else [])
        ecrire_json(racine / "_archives.json", archives)


def matieres_du_semestre(racine: Path) -> list[dict]:
    """Pour le téléphone : les matières non archivées du semestre actuel (et celles sans semestre)."""
    sem, archives = semestre_actuel(), lire_archives(racine)
    return [{"chemin": c, "nom": c.rsplit("/", 1)[1], "semestre": s} for c, s in matieres_cours(racine)
            if (not sem or not s or s == sem) and not any(c == x or c.startswith(x + "/") for x in archives)]


def changer_semestre(h, racine: Path):
    """POST /api/semestre?m=, corps {semestre: "S1"…"S10"} : le semestre de la matière (_liens.json → semestre)."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    try:
        sem = str(lire_json(h, 1000)["semestre"])
        assert d and RE_SEMESTRE.fullmatch(sem)
    except (ValueError, KeyError, TypeError, AssertionError):
        return 400, {"ok": False, "erreur": "semestre refusé"}
    with _verrou:
        liens = lire_liens(d)
        if liens is None:
            return 409, {"ok": False, "erreur": "_liens.json illisible : rien n'a été changé"}
        try:
            ecrire_liens(d, {**liens, "semestre": sem})
        except OSError as e:
            return 500, {"ok": False, "erreur": f"écriture impossible ({e.strerror or e}) : un autre programme tient le fichier"}
    return 200, {"ok": True}


def enregistrer_modules(h, racine: Path):
    """POST /api/modules, corps {annee, modules: [{ancien, nom}]} : modules d'une année, dans l'ordre (Cours/_modules.json).
    Un module renommé renomme son dossier ; un module retiré doit être vide de matières."""
    try:
        corps = lire_json(h, 20_000)
        annee = str(corps["annee"]).strip()
        mods = [(str(x.get("ancien") or "").strip(), str(x["nom"]).strip()) for x in corps["modules"]]
        noms = [n for _, n in mods]
        assert nom_valide(annee) and 1 <= len(mods) <= 12 and all(nom_valide(n) for n in noms)
        assert all(not a or nom_valide(a) for a, _ in mods)
        assert len({n.lower() for n in noms}) == len(noms)
    except (ValueError, KeyError, TypeError, AttributeError, AssertionError):
        return 400, {"ok": False, "erreur": "noms refusés (pas vides, pas deux fois le même, pas de / \\ : * ? \" < > |)"}
    dossier = racine / annee
    gardes = {a for a, _ in mods if a}

    def matieres_de(nom):
        d = dossier / nom
        return [x for x in d.iterdir() if x.is_dir() and not x.name.startswith(("_", "."))] if d.is_dir() else []
    with _verrou:
        try:
            tout = json.loads((racine / "_modules.json").read_text(encoding="utf-8"))
            tout = tout if isinstance(tout, dict) else {}
        except (OSError, ValueError):
            tout = {}
        avant = tout.get(annee) if isinstance(tout.get(annee), list) else []
        existants = [d.name for d in dossier.iterdir() if d.is_dir() and not d.name.startswith(("_", "."))] if dossier.is_dir() else []
        for nom in set(avant) | set(existants):
            if nom not in gardes and matieres_de(nom):
                return 409, {"ok": False, "erreur": f"« {nom} » contient encore des matières : déplace-les ou archive-les d'abord."}
        for ancien, nom in mods:  # vérifié avant de toucher au disque
            if ancien and ancien != nom and (dossier / ancien).is_dir() and (dossier / nom).exists() and ancien.lower() != nom.lower():
                return 409, {"ok": False, "erreur": f"Un dossier « {nom} » existe déjà en {annee}."}
        archives, change = lire_archives(racine), False
        for ancien, nom in mods:
            if ancien and ancien != nom and (dossier / ancien).is_dir():
                (dossier / ancien).rename(dossier / nom)
                vieux = f"{annee}/{ancien}"
                archives = [f"{annee}/{nom}" + x[len(vieux):] if x == vieux or x.startswith(vieux + "/") else x for x in archives]
                change = True
        if change:
            ecrire_json(racine / "_archives.json", archives)
        tout[annee] = [n for _, n in mods]
        ecrire_json(racine / "_modules.json", tout)
    return 200, {"ok": True}


def ranger_document(h, racine: Path):
    """POST /api/document?m=, corps {chemin (dans la matière), chapitre: id ou "", chapitreNouveau: titre}. Écrit _liens.json → documents."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    try:
        corps = lire_json(h, 5000)
        rel, chap, nouveau = str(corps["chemin"]), str(corps.get("chapitre") or "")[:300], str(corps.get("chapitreNouveau") or "").strip()[:120]
        assert d and document_connu(d, rel)
    except (ValueError, KeyError, AssertionError, OSError):
        return 400, {"ok": False, "erreur": "document refusé"}
    with _verrou:
        liens = lire_liens(d)
        if liens is None:
            return 409, {"ok": False, "erreur": "_liens.json illisible : rien n'a été changé"}
        if nouveau:  # même forme que les chapitres créés au dépôt (bouton +)
            chap = "perso:" + (re.sub(r"[^a-z0-9]+", "-", nouveau.lower()).strip("-")[:60] or uuid_court())
            perso = liens.setdefault("chapitresPerso", [])
            if not any(isinstance(c, dict) and c.get("id") == chap for c in perso):
                perso.append({"id": chap, "titre": nouveau})
        docs = liens.setdefault("documents", {})
        avant = docs.get(rel) if isinstance(docs.get(rel), dict) else {}
        if isinstance(corps.get("corrige"), list):  # seulement les feuilles corrigées ; le chapitre ne bouge pas
            docs[rel] = {**avant, "corrige": [str(x)[:400] for x in corps["corrige"]][:30]}
        else:
            docs[rel] = {**avant, "chapitre": chap}
        ecrire_liens(d, liens)
    return 200, {"ok": True, "chapitre": chap}


def renommer_document(h, racine: Path):
    """POST /api/renommer?m=, corps {chemin (dans la matière), titre ("" = remettre le nom du fichier)}. Seul le titre affiché change : _liens.json → documents → titre."""
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    try:
        corps = lire_json(h, 5000)
        rel, titre = str(corps["chemin"]), str(corps.get("titre") or "").strip()[:120]
        assert d and document_connu(d, rel)
    except (ValueError, KeyError, AssertionError, OSError):
        return 400, {"ok": False, "erreur": "document refusé"}
    with _verrou:
        liens = lire_liens(d)
        if liens is None:
            return 409, {"ok": False, "erreur": "_liens.json illisible : rien n'a été changé"}
        docs = liens.setdefault("documents", {})
        entree = dict(docs.get(rel)) if isinstance(docs.get(rel), dict) else {}
        if titre:
            entree["titre"] = titre
        else:
            entree.pop("titre", None)
        docs[rel] = entree
        ecrire_liens(d, liens)
    return 200, {"ok": True, "titre": titre}


def uuid_court() -> str:
    return format(int(time.time() * 1000), "x")


# ---------- événements (contrôles, rendus, examens) ----------
# Ceux d'une matière dans <matière>/_echeances.json , les autres dans <dossier des cours>/_echeances.json.
# GET /api/evenements : la liste. POST {id?, supprimer?, titre, type, date, heure, matiere, cours} : ajouter, modifier, supprimer.
# Un autre programme du PC (domotique…) peut l'appeler en envoyant l'en-tête Origin: http://127.0.0.1:47321.
TYPES_EVENEMENT = ("TP", "Contrôle de cours", "CE", "DE", "Présentation", "Autre")


def fichiers_evenements(racine: Path) -> list[Path]:
    return [racine / "_echeances.json"] + sorted(f for f in racine.glob("*/*/*/_echeances.json") if annee_possible(f.parent.parent.parent.name))


def lire_liste(f: Path) -> list | None:
    """La liste du fichier ([] s'il n'existe pas), ou None s'il est illisible (on ne l'écrase jamais)."""
    try:
        v = json.loads(f.read_text(encoding="utf-8"))
        return v if isinstance(v, list) else None
    except FileNotFoundError:
        return []
    except (OSError, ValueError):
        return None


def liste_evenements(racine: Path) -> list[dict]:
    l = []
    for f in fichiers_evenements(racine):
        m = "" if f.parent == racine else f.parent.relative_to(racine).as_posix()
        for e in lire_liste(f) or []:
            if isinstance(e, dict) and e.get("date") and e.get("titre"):
                l.append({"id": str(e.get("id", "")), "titre": str(e["titre"]), "date": str(e["date"]), "heure": str(e.get("heure", "")),
                          "type": str(e.get("type", "")), "matiere": m, "cours": str(e.get("cours", ""))})
    return sorted(l, key=lambda e: (e["date"], e["heure"]))


def evenements(h, racine: Path):
    if h.command == "GET":
        return 200, {"ok": True, "types": TYPES_EVENEMENT, "evenements": liste_evenements(racine)}
    try:
        c = lire_json(h, 5000)
    except (ValueError, TypeError):
        return 400, {"ok": False, "erreur": "événement refusé (nom, date ou matière)"}
    statut, rep = enregistrer_evenement(racine, c)
    if statut == 200 and apres_evenement:
        apres_evenement()  # la boîte GitHub envoie la liste au téléphone
    return statut, rep


apres_evenement = None  # branché par boite_github.demarrer


def enregistrer_evenement(racine: Path, c) -> tuple[int, dict]:
    """Ajouter, modifier (même id) ou supprimer un événement. Sert à l'API et à la boîte GitHub du téléphone."""
    import datetime
    try:
        eid = str(c.get("id") or "")[:40]
        supprimer = bool(c.get("supprimer"))
        assert re.fullmatch(r"[0-9A-Za-z_-]{0,40}", eid) and (eid or not supprimer)
        if not supprimer:
            titre, typ, date = str(c["titre"]).strip()[:120], str(c.get("type") or "Autre").strip()[:60], str(c["date"])
            heure, matiere, cours = str(c.get("heure") or ""), str(c.get("matiere") or ""), str(c.get("cours") or "")[:400]
            datetime.date.fromisoformat(date)
            assert titre and re.fullmatch(r"\d{4}-\d{2}-\d{2}", date) and re.fullmatch(r"(\d{2}:\d{2})?", heure) and ".." not in cours.split("/")
            cible = (dossier_matiere(racine, matiere) if matiere else racine)
            assert cible and cible.is_dir()
    except (ValueError, KeyError, AssertionError, TypeError, AttributeError):
        return 400, {"ok": False, "erreur": "événement refusé (nom, date ou matière)"}
    with _verrou:
        if not supprimer and lire_liste(cible / "_echeances.json") is None:
            return 409, {"ok": False, "erreur": "_echeances.json illisible : rien n'a été changé"}
        ancien = {}
        for f in fichiers_evenements(racine) if eid else []:
            l = lire_liste(f)
            if not l:
                continue
            garde = [e for e in l if not (isinstance(e, dict) and str(e.get("id")) == eid)]
            if len(garde) != len(l):
                ancien = next(e for e in l if isinstance(e, dict) and str(e.get("id")) == eid)
                ecrire_json(f, garde)
        if supprimer:
            return 200, {"ok": True}
        eid = eid or str(int(time.time() * 1000))
        e = {"chapitres": [], "titres": [], **ancien, "id": eid, "titre": titre, "date": date, "heure": heure, "type": typ, "cours": cours}
        ecrire_json(cible / "_echeances.json", lire_liste(cible / "_echeances.json") + [e])
    return 200, {"ok": True, "id": eid}


# ---------- progression : _flashcards.json (cartes) et _scores.json (QCM) ----------
INTERVALLES = [0, 1, 3, 7, 14, 30]  # jours avant de revoir une carte, selon sa boîte


def apres(e: dict | None, savait: bool, aujourdhui=None) -> dict:
    import datetime
    jour = aujourdhui or datetime.date.today()
    boite = min(int((e or {}).get("boite", 0)) + 1, 5) if savait else 1
    return {"boite": boite, "prochaine": (jour + datetime.timedelta(days=INTERVALLES[boite])).isoformat()}


def ecrire_json(f: Path, v):
    tmp = f.with_name(f.name + ".tmp")
    tmp.write_text(json.dumps(v, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, f)


def progression(h, chemin: str, racine: Path):
    d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
    try:
        corps = lire_json(h, 20_000)
    except ValueError:
        return 400, {"ok": False}
    if not d:
        return 400, {"ok": False, "erreur": "matière inconnue"}
    with _verrou:
        if chemin == "/api/carte":
            cid = str(corps.get("id", ""))
            if not re.fullmatch(r"[0-9a-z]{1,13}", cid):
                return 400, {"ok": False}
            f = d / "_flashcards.json"
            try:
                etats = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
                assert isinstance(etats, dict)
            except (ValueError, OSError, AssertionError):
                return 409, {"ok": False, "erreur": "_flashcards.json illisible : rien n'a été écrit"}
            etats[cid] = apres(etats.get(cid), bool(corps.get("savait")))
            ecrire_json(f, etats)
            # La nouvelle version (avec cette carte) : l'appli la garde, pour ne pas se recharger sur sa propre écriture.
            return 200, {"ok": True, "etat": etats[cid], "v": version(racine)}
        try:  # /api/score
            score = {"date": time.strftime("%Y-%m-%d %Hh%M"), "chapitres": [str(x)[:200] for x in corps.get("chapitres") or []][:20],
                     "difficulte": str(corps.get("difficulte") or "QCM")[:30], "score": int(corps["score"]), "total": int(corps["total"])}
            f = d / "_scores.json"
            tous = json.loads(f.read_text(encoding="utf-8")) if f.exists() else []
            assert isinstance(tous, list) and 0 <= score["score"] <= score["total"] <= 500
        except (ValueError, KeyError, TypeError, OSError, AssertionError):
            return 400, {"ok": False}
        ecrire_json(f, tous + [score])
        return 200, {"ok": True}


# ---------- documents privés, publication du site, mise à jour de l'appli ----------
_publication = {"etat": "", "message": ""}


def python_console() -> str:
    """python.exe (pas pythonw, qui n'a pas de sortie) pour lancer les scripts et lire leur réponse."""
    p = Path(sys.executable).with_name("python.exe")
    return str(p if p.exists() else sys.executable)


redemarrer = None  # posé par pont_mystudies : relance le serveur sur le nouveau dossier des cours


def dossier_cours(h, racine: Path):
    """GET : le dossier des cours. POST {choisir: true} : fenêtre Windows pour en choisir un (rien n'est changé).
    POST {racine} : le garder (le dossier qui contient les années P1, P2…), puis relancer le serveur."""
    if h.command != "POST":
        return 200, {"racine": str(racine), "defaut": str(claude_appli.RACINE_DEFAUT), "force": bool(os.environ.get("MYSTUDIES_RACINE")),
                      "prenom": claude_appli.prenom(), "anglais": claude_appli.en_anglais(), "semestre": semestre_actuel()}
    try:
        corps = lire_json(h, 5000)
    except ValueError:
        return 400, {"ok": False, "erreur": "demande illisible"}
    if corps.get("choisir"):
        code = ("import sys, tkinter as t; from tkinter import filedialog as f; r = t.Tk(); r.withdraw(); r.attributes('-topmost', 1); "
                "print(f.askdirectory(initialdir=sys.argv[1], title='Dossier de tes cours (celui qui contient P1, P2…)'))")
        try:
            r = subprocess.run([python_console(), "-c", code, str(racine)], capture_output=True, text=True, encoding="utf-8",
                               timeout=900, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.TimeoutExpired):
            return 500, {"ok": False, "erreur": "la fenêtre de choix n'a pas pu s'ouvrir : colle le chemin à la main"}
        return 200, {"ok": True, "chemin": str(Path(r.stdout.strip())) if r.stdout.strip() else ""}
    if "anglais" in corps:
        claude_appli.DOSSIER_CONFIG.parent.mkdir(parents=True, exist_ok=True)
        ecrire_json(claude_appli.DOSSIER_CONFIG, {**claude_appli.reglages(), "anglais": bool(corps["anglais"])})
        return 200, {"ok": True, "anglais": bool(corps["anglais"])}
    if "semestre" in corps:
        sem = str(corps["semestre"] or "")
        if not RE_SEMESTRE.fullmatch(sem):
            return 400, {"ok": False, "erreur": "semestre refusé"}
        claude_appli.DOSSIER_CONFIG.parent.mkdir(parents=True, exist_ok=True)
        ecrire_json(claude_appli.DOSSIER_CONFIG, {**claude_appli.reglages(), "semestre": sem})
        choisir_semestre(racine, sem)
        if apres_evenement:
            apres_evenement()  # la boîte GitHub envoie la nouvelle liste des matières au téléphone
        return 200, {"ok": True, "semestre": sem}
    if "prenom" in corps:
        p = str(corps["prenom"] or "").strip()
        if len(p) > 40 or any(c in p for c in "<>\"\\/"):
            return 400, {"ok": False, "erreur": "prénom trop long ou avec des signes interdits"}
        claude_appli.DOSSIER_CONFIG.parent.mkdir(parents=True, exist_ok=True)
        ecrire_json(claude_appli.DOSSIER_CONFIG, {**claude_appli.reglages(), "prenom": p})
        return 200, {"ok": True, "prenom": p}
    d = Path(str(corps.get("racine") or "").strip().strip('"'))
    if not d.is_absolute() or not d.is_dir():
        return 400, {"ok": False, "erreur": "ce dossier n'existe pas (colle un chemin complet, ex. C:\\Users\\…\\CoursMyStudies)"}
    claude_appli.DOSSIER_CONFIG.parent.mkdir(parents=True, exist_ok=True)
    ecrire_json(claude_appli.DOSSIER_CONFIG, {**claude_appli.reglages(), "racine": str(d.resolve())})  # garde le prénom
    if redemarrer:
        redemarrer()
    return 200, {"ok": True, "racine": str(d.resolve()), "relance": bool(redemarrer)}


def lire_config_site(racine: Path) -> dict:
    try:
        c = json.loads((racine / "_site-config.json").read_text(encoding="utf-8"))
        return c if isinstance(c, dict) else {}
    except (OSError, ValueError):
        return {}


def _publier_site(racine: Path):
    """Publie ; quoi qu'il arrive, l'état sort de « en-cours » (sinon « Publication en cours » restait affiché et « Mettre à jour » refusé)."""
    try:
        _publier_site_1(racine)
    except Exception as e:  # noqa: BLE001
        _publication.update(etat="erreur", message=f"{type(e).__name__}: {e}"[:300])


def _publier_site_1(racine: Path):
    conf = lire_config_site(racine)
    publiee = empreinte(racine, publie=True)  # avant : un changement pendant la publication sera publié au tour suivant
    depot = conf.get("depot") or "Revision-Efrei"
    r = None
    try:
        r = subprocess.run([python_console(), str(Path(site_revision.__file__).with_name("publier_site.py")), str(racine), depot],
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900,
                           env={**os.environ, "REVISION_EFREI_APP": str(APP.parent), "GIT_TERMINAL_PROMPT": "0"},
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        res = json.loads((r.stdout.strip().splitlines() or ["{}"])[-1])
    except (OSError, ValueError, subprocess.TimeoutExpired) as e:
        res = {"ok": False, "message": f"{type(e).__name__}: {e}"[:300]}
    if not res.get("ok") and not res.get("message") and r is not None:  # le script a planté sans répondre : on montre ce qu'il a dit
        res["message"] = (r.stderr or r.stdout or "").strip()[-300:]
    if res.get("ok"):
        conf = {"depot": depot, "url": res.get("url") or conf.get("url", ""), "maj": time.strftime("%d/%m/%Y à %Hh%M"), "empreinte": publiee}
        ecrire_json(racine / "_site-config.json", conf)
        _publication.update(etat="fini", message=res.get("message", ""))
    else:
        _publication.update(etat="erreur", message=res.get("message") or "erreur inconnue")


# ---------- publication automatique : le site du téléphone suit les cours ----------
CALME, ATTENTE_ERREUR = 90, 600  # secondes sans changement avant de publier ; pause après un échec (pas de réseau…)


def tour_publication(racine: Path, etat: dict, maintenant: float) -> bool:
    """Un passage de la surveillance. Rend True s'il faut publier maintenant.
    Seulement si le site a déjà été publié une fois (le premier « Publier » reste un choix), et quand les cours ne bougent plus
    depuis CALME secondes : un ajout de 9 fichiers donne une seule publication."""
    conf = lire_config_site(racine)
    if not conf.get("url") or _publication["etat"] == "en-cours" or maintenant < etat.get("pause", 0):
        return False
    e = empreinte(racine, publie=True)
    if e == conf.get("empreinte"):
        etat.pop("vu", None)
        return False
    if etat.get("vu", (None,))[0] != e:
        etat["vu"] = (e, maintenant)
        return False
    return maintenant - etat["vu"][1] >= CALME


def demarrer_publication_auto(racine: Path):
    def boucle():
        etat = {}
        while True:
            time.sleep(30)
            try:
                if tour_publication(racine, etat, time.time()):
                    _publication.update(etat="en-cours", message="")
                    _publier_site(racine)
                    if _publication["etat"] == "erreur":
                        etat["pause"] = time.time() + ATTENTE_ERREUR
            except Exception:  # noqa: BLE001 — la surveillance ne doit jamais s'arrêter
                etat["pause"] = time.time() + ATTENTE_ERREUR

    threading.Thread(target=boucle, daemon=True, name="publication-auto").start()


def gestion(h, chemin: str, racine: Path):
    if chemin == "/api/site":
        return 200, {**lire_config_site(racine), **_publication}
    if chemin == "/api/appli":
        r = subprocess.run(["git", "-C", str(APP.parent), "log", "-1", "--format=%h|%cd", "--date=format:%d/%m/%Y à %Hh%M"],
                           capture_output=True, text=True, encoding="utf-8", errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        v, _, date = r.stdout.strip().partition("|")
        return 200, {"version": v, "date": date}
    if chemin == "/api/preparer-etat":
        return 200, {**_preparation, "restants": len(a_preparer(racine))}
    if chemin == "/api/dossier":
        return dossier_cours(h, racine)
    if h.command != "POST":
        return 405, {"ok": False}
    if chemin == "/api/preparer-tout":
        return preparer_tout(racine)
    if chemin == "/api/publier":
        if _publication["etat"] == "en-cours":
            return 409, {"ok": False, "erreur": "publication déjà en cours"}
        _publication.update(etat="en-cours", message="")
        threading.Thread(target=_publier_site, args=(racine,), daemon=True).start()
        return 200, {"ok": True}
    if chemin == "/api/mise-a-jour":
        if any(t["etat"] == "en-cours" for t in claude_appli._taches.values()) or _publication["etat"] == "en-cours":
            return 409, {"ok": False, "erreur": "Claude ou la publication travaille encore : attends la fin, puis réessaie."}
        # L'installateur met à jour, puis relance le pont (qui coupe celui-ci) ; la fenêtre attend le pont et se recharge.
        subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(APP.parent / "installer.ps1")],
                         env={**os.environ, "REVISION_SANS_FENETRE": "1", "GIT_TERMINAL_PROMPT": "0"},
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))  # sans DETACHED_PROCESS : sinon git/gh/py ouvrent chacun une fenêtre
        return 200, {"ok": True}
    if chemin == "/api/desinstaller":
        if any(t["etat"] == "en-cours" for t in claude_appli._taches.values()) or _publication["etat"] == "en-cours":
            return 409, {"ok": False, "erreur": "Claude ou la publication travaille encore : attends la fin, puis réessaie."}
        # Copie dans %TEMP% : le script supprime le dossier de l'appli. Les cours (racine) ne sont jamais touchés.
        script = Path(tempfile.gettempdir()) / "desinstaller_mystudies.ps1"
        shutil.copyfile(APP.parent / "desinstaller.ps1", script)
        subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script), "-Racine", str(racine)],
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
        return 200, {"ok": True}
    if chemin == "/api/prive":
        d = dossier_matiere(racine, (parse_qs(urlparse(h.path).query).get("m") or [""])[0])
        try:
            corps = lire_json(h, 5000)
            rel = str(corps["chemin"])
            assert d and rel and len(rel) <= 400 and ".." not in rel.split("/")
        except (ValueError, KeyError, AssertionError):
            return 400, {"ok": False}
        with _verrou:
            liens = lire_liens(d)
            if liens is None:
                return 409, {"ok": False, "erreur": "_liens.json illisible : rien n'a été changé"}
            prives = [x for x in liens.get("prives", []) if isinstance(x, str) and x != rel]
            liens["prives"] = prives + ([rel] if corps.get("prive") else [])
            ecrire_liens(d, liens)
        return 200, {"ok": True, "prives": liens["prives"]}
    return 404, {"ok": False}


# ---------- cours trouvés sur le PC (OneNote, À ranger, Téléchargements) ----------
def lire_importes(racine: Path) -> dict:
    try:
        d = json.loads((racine / "_onenote-importes.json").read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def nom_valide(x: str) -> bool:
    return bool(x) and len(x) <= 80 and x not in (".", "..") and not x.startswith(("_", ".")) and not re.search(r'[\\/:*?"<>|]', x)


def sources(h, chemin: str, racine: Path):
    if chemin == "/api/suggestions":
        mats = (donnees(racine) or {}).get("matieres", [])
        return 200, {"suggestions": sources_appli.suggestions(racine, mats, lire_importes(racine))}
    if h.command != "POST":
        return 405, {"ok": False}
    try:
        corps = lire_json(h, 20_000)
    except ValueError:
        return 400, {"ok": False}
    if chemin == "/api/matiere":  # nouvelle matière : <dossier des cours>/<année>/<domaine>/<nom>, et son semestre
        parts = [str(corps.get(k, "")).strip() for k in ("annee", "domaine", "nom")]
        sem = str(corps.get("semestre") or "")
        if not all(nom_valide(x) for x in parts) or not annee_possible(parts[0]) or (sem and not RE_SEMESTRE.fullmatch(sem)):
            return 400, {"ok": False, "erreur": "nom refusé (pas de / \\ : * ? \" < > |)"}
        d = racine.joinpath(*parts)
        d.mkdir(parents=True, exist_ok=True)
        if sem:
            with _verrou:
                liens = lire_liens(d)
                if liens is not None:
                    ecrire_liens(d, {**liens, "semestre": sem})
        return 200, {"ok": True, "chemin": "/".join(parts)}
    # /api/importer : une page OneNote ou un fichier trouvé, rangé comme un ajout du bouton +
    source, ident, m = str(corps.get("source", "")), str(corps.get("id", "")), str(corps.get("m", ""))
    params = {k: corps.get(k) for k in ("type", "dossier", "chap", "chapNouveau", "x", "preparer")}
    try:
        if source == "onenote":
            donnees_pdf, nom = sources_appli.exporter_onenote(ident), (str(corps.get("titre") or "OneNote").strip()[:120] or "OneNote") + ".pdf"
            original = None
        else:
            original = sources_appli.fichier_source(racine, source, ident)
            if not original:
                return 404, {"ok": False, "erreur": "fichier introuvable (déjà rangé ?)"}
            donnees_pdf, nom = original.read_bytes(), original.name
    except (OSError, ValueError) as e:
        return 400, {"ok": False, "erreur": str(e)[:300]}
    code, rep = ranger(racine, m, params, nom, donnees_pdf)
    if rep.get("ok"):
        if source == "onenote":
            with _verrou:
                imp = lire_importes(racine)
                imp[ident] = f"{m}/{rep['fichier']}"
                ecrire_json(racine / "_onenote-importes.json", imp)
        elif source == "a-ranger":  # rangé : l'original quitte « À ranger » (Corbeille, récupérable)
            vers_corbeille([original])
    return code, rep


def traiter(h, chemin: str, racine: Path) -> bool:
    """Renvoie True si la demande était pour l'appli (et y a répondu)."""
    if not (chemin == "/app" or chemin.startswith(("/app/", "/api/", "/files/"))):
        return False
    # Seule l'appli elle-même (même adresse) peut lire : bloque les autres sites et le « DNS rebinding ».
    origine = h.headers.get("Origin")
    if h.headers.get("Host") not in HOTES or (origine and origine.removeprefix("http://") not in HOTES) or (h.command != "GET" and not origine):
        envoyer(h, 403, b"interdit")
    elif chemin == "/app":
        envoyer(h, 301, b"", entetes={"Location": "/app/"})
    elif chemin.startswith(("/files/", "/app/files/")):  # l'interface cite les PDF en « files/… » (comme le site public)
        fichier(h, CACHE / "files", unquote(chemin.split("/files/", 1)[1]))
    elif chemin.startswith("/app/"):
        fichier(h, APP, unquote(chemin[len("/app/"):]))
    elif chemin.startswith(("/api/claude/", "/api/taches/")):
        code, rep = route_claude(h, chemin, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin in ("/api/suggestions", "/api/importer", "/api/matiere"):
        code, rep = sources(h, chemin, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin in ("/api/gemini", "/api/transcrire", "/api/transcription/principale"):
        code, rep = gemini(h, chemin, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin == "/api/transcriptions":
        code, rep = suivi(h, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin in ("/api/site", "/api/appli", "/api/preparer-tout", "/api/preparer-etat", "/api/dossier", "/api/publier", "/api/mise-a-jour", "/api/desinstaller", "/api/prive"):
        code, rep = gestion(h, chemin, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin == "/api/traduire" and h.command == "POST":
        code, rep = traduire_texte(h)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin in ("/api/carte", "/api/score") and h.command == "POST":
        code, rep = progression(h, chemin, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin in ("/api/chapitres", "/api/ajouter", "/api/corbeille", "/api/archiver", "/api/supprimer-matiere", "/api/document", "/api/renommer", "/api/modules", "/api/semestre", "/api/courbe", "/api/restaurer", "/api/ouvrir", "/api/deplacer") and h.command == "POST":
        code, rep = {"/api/courbe": enregistrer_courbe, "/api/chapitres": enregistrer_chapitres, "/api/ajouter": ajouter, "/api/corbeille": corbeille, "/api/archiver": archiver,
                     "/api/supprimer-matiere": supprimer_matiere, "/api/document": ranger_document, "/api/renommer": renommer_document, "/api/modules": enregistrer_modules, "/api/semestre": changer_semestre, "/api/restaurer": restaurer, "/api/ouvrir": ouvrir_document, "/api/deplacer": deplacer_document}[chemin](h, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin == "/api/note-image" and h.command == "GET":
        q = parse_qs(urlparse(h.path).query)
        d, f = dossier_matiere(racine, (q.get("m") or [""])[0]), (q.get("f") or [""])[0]
        if d and re.fullmatch(r"[0-9a-f]{40}\.png", f):
            fichier(h, d / "Mes cours" / "_images-notes", f)
        else:
            envoyer(h, 400, b"image refusee")
    elif chemin in ("/api/note", "/api/note-nouvelle", "/api/note-pdf", "/api/note-coller", "/api/note-image"):
        code, rep = note(h, chemin, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin == "/api/annotations":
        code, rep = annotations(h, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin == "/api/evenements":
        code, rep = evenements(h, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif h.command != "GET":
        envoyer(h, 405, b"methode refusee")
    elif chemin == "/api/corbeille-liste":
        code, rep = corbeille_liste(h, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif chemin == "/api/version":
        envoyer(h, 200, json.dumps({"v": version(racine)}).encode(), "application/json; charset=utf-8")
    elif chemin == "/api/donnees":
        try:
            envoyer(h, 200, json.dumps({**donnees(racine), "prenom": claude_appli.prenom()}, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
        except Exception as e:
            envoyer(h, 500, json.dumps({"ok": False, "erreur": f"{type(e).__name__}: {e}"}, ensure_ascii=False).encode("utf-8"),
                    "application/json; charset=utf-8")
    else:
        envoyer(h, 404, b"introuvable")
    return True
