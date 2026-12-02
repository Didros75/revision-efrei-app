"""Routes de l'appli PC, branchées dans le pont du mod (pont_claude.py) : /app/…, /api/donnees, /files/…

Tout est relu dans Claude_Modes/Cours à chaque demande de /api/donnees : les fichiers restent la seule source de vérité.
Les PDF à afficher (copies, Word/PowerPoint convertis) vont dans un cache local, refait seulement si le fichier change.
Rien ne sort du PC : le pont n'écoute que 127.0.0.1.
"""

import json
import mimetypes
import os
import re
import subprocess
import sys
import threading
import time
import zlib
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

sys.path.insert(0, str(Path.home() / ".claude" / "mods" / "modes-cours-projet" / "scripts"))
import site_revision  # noqa: E402  (script du mod : même lecture des dossiers que le site public)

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
    racine = racine.resolve()
    p = (racine / rel).resolve()
    if p.is_dir():
        p = p / "index.html"
    if not p.is_relative_to(racine) or not p.is_file():
        return envoyer(h, 404, b"introuvable")
    type_ = TYPES.get(p.suffix.lower()) or mimetypes.guess_type(p.name)[0] or "application/octet-stream"
    if type_.startswith("text/") or type_.startswith("application/json") or type_.endswith("+json"):
        type_ += "; charset=utf-8"
    envoyer(h, 200, p.read_bytes(), type_)


# ---------- données en direct : relues seulement quand un fichier de Claude_Modes/Cours change ----------
_construction = threading.Lock()  # site_revision.construire n'est pas réentrant (listes globales)
_etat = {"empreinte": None, "gen": 0, "donnees": None, "fond": False}


def empreinte(racine: Path) -> str:
    """Résumé de tous les fichiers de Cours (nom, taille, date) : change dès qu'on ajoute, modifie, renomme ou supprime."""
    n, somme, pile = 0, 0, [str(racine / "Cours")]
    while pile:
        try:
            entrees = os.scandir(pile.pop())
        except OSError:
            continue
        with entrees:
            for e in entrees:
                if e.is_dir(follow_symlinks=False):
                    pile.append(e.path)
                elif not e.name.endswith(".tmp"):
                    st = e.stat(follow_symlinks=False)
                    n += 1
                    somme = (somme + zlib.crc32(f"{e.path}|{st.st_size}|{st.st_mtime_ns}".encode("utf-8", "replace"))) % 2**64
    return f"{n}-{somme}"


def version(racine: Path) -> str:
    return f"{empreinte(racine)}:{_etat['gen']}"


def _publier(e: str, d: dict):
    _etat.update(empreinte=e, donnees=d, gen=_etat["gen"] + 1)
    d["v"] = f"{e}:{_etat['gen']}"


def _convertir_en_fond(racine: Path):
    """PowerPoint → PDF en arrière-plan ; l'appli se met à jour toute seule quand c'est fini (la version change)."""
    try:
        with _construction:
            e = empreinte(racine)
            d = site_revision.construire(racine, CACHE, office=True)
        _publier(e, d)
    finally:
        _etat["fond"] = False


def donnees(racine: Path) -> dict:
    e = empreinte(racine)
    if _etat["donnees"] is not None and _etat["empreinte"] == e:
        return _etat["donnees"]
    # Conversion en cours : on rend la version d'avant tout de suite, la nouvelle arrivera à la fin.
    if not _construction.acquire(blocking=_etat["donnees"] is None):
        return _etat["donnees"]
    try:
        d = site_revision.construire(racine, CACHE, office=False)
    finally:
        _construction.release()
    _publier(e, d)
    if d.get("enAttente") and not _etat["fond"]:
        _etat["fond"] = True
        threading.Thread(target=_convertir_en_fond, args=(racine,), daemon=True).start()
    return d


def dossier_matiere(racine: Path, m: str) -> Path | None:
    """« Ingé 1/Maths/Crypto » → son dossier dans Claude_Modes/Cours, s'il existe (et seulement là)."""
    morceaux = m.split("/")
    if len(m) > 200 or len(morceaux) != 3 or any(x in ("", ".", "..") or re.search(r'[\\:*?"<>|]', x) for x in morceaux):
        return None
    cours = (racine / "Cours").resolve()
    d = cours.joinpath(*morceaux).resolve()
    return d if d.is_relative_to(cours) and d.is_dir() else None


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
}
OUTILS = {"Fiches", "QCM", "Flashcards", "Consignes", "Copies modèles", "DE", "DE entraînement", "Plannings", "Résumés", "Mes cours"}
APP_CLAUDE = r"shell:AppsFolder\Claude_pzs8sxrjxfjjc!Claude"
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
    os.replace(tmp, d / "_liens.json")  # jamais de fichier à moitié écrit


def ajouter(h, racine: Path):
    """POST /api/ajouter?m=&nom=&type=&dossier=&chap=&chapNouveau=&x=&preparer=1, corps = le fichier."""
    q = parse_qs(urlparse(h.path).query)
    v = lambda k: (q.get(k) or [""])[0]  # noqa: E731
    d = dossier_matiere(racine, v("m"))
    genre, taille = v("type"), int(h.headers.get("Content-Length") or 0)
    nom = re.sub(r'[\\/:*?"<>|]+', "-", v("nom")).strip(" .")[:150]
    ext = Path(nom).suffix.lower()
    if not d or genre not in AJOUTS or not nom or ext not in AJOUTS[genre][1] or not 0 < taille <= 200_000_000:
        return 400, {"ok": False, "erreur": "fichier, type ou matière refusé"}
    sous = AJOUTS[genre][0]
    if sous is None:  # cours du prof : un dossier de cours existant (ou « Cours »), jamais un dossier d'outils
        sous = v("dossier") or "Cours"
        if sous in OUTILS or sous.startswith(("_", ".")) or re.search(r'[\\/:*?"<>|]|\.\.', sous):
            return 400, {"ok": False, "erreur": "dossier refusé"}
    donnees = h.rfile.read(taille)
    with _verrou:
        liens = lire_liens(d)
        if liens is None:
            return 409, {"ok": False, "erreur": "_liens.json illisible : rien n'a été ajouté (corrige-le ou supprime-le)"}
        dossier = d / sous
        dossier.mkdir(parents=True, exist_ok=True)
        cible, n = dossier / nom, 2
        while cible.exists():
            cible = dossier / f"{Path(nom).stem} ({n}){ext}"
            n += 1
        cible.write_bytes(donnees)
        relatif = cible.relative_to(d).as_posix()
        chap, nouveau = v("chap")[:300], v("chapNouveau").strip()[:120]
        if nouveau:
            chap = "perso:" + (re.sub(r"[^a-z0-9]+", "-", nouveau.lower()).strip("-")[:50] or "chapitre")
            perso = liens.setdefault("chapitresPerso", [])
            if not any(c.get("id") == chap for c in perso if isinstance(c, dict)):
                perso.append({"id": chap, "titre": nouveau})
        exos = [x[:300] for x in q.get("x", [])][:10]
        if genre != "fiche" and (chap or exos):
            liens.setdefault("documents", {})[relatif] = {"chapitre": chap, "exercices": exos}
            ecrire_liens(d, liens)
    if v("preparer") == "1" and ext in (".pdf", ".docx", ".pptx"):  # découpage en chapitres pour le mode Cours, 0 token
        subprocess.Popen([sys.executable, str(IMPORTER), "extraire", str(cible)], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if genre == "onenote":  # Claude transcrit le manuscrit
        (racine / "_demande-claude.json").write_text(json.dumps({"type": "transcrire", "matiere": v("m"), "fichier": relatif,
                                                                  "quand": int(time.time() * 1000)}, ensure_ascii=False), encoding="utf-8")
        subprocess.Popen(["explorer.exe", APP_CLAUDE])
    return 200, {"ok": True, "fichier": relatif}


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
        p = (d / r).resolve()
        if not p.is_relative_to(d) or p == d or not p.is_file() or p.name == "_liens.json":
            return 400, {"ok": False, "erreur": f"fichier refusé : {r}"}
        chemins.append(p)
    with _verrou:
        if not vers_corbeille(chemins):
            return 500, {"ok": False, "erreur": "Windows n'a pas pu mettre le fichier à la Corbeille"}
        liens = lire_liens(d)
        if liens and isinstance(liens.get("documents"), dict) and any(r in liens["documents"] for r in rels):
            for r in rels:
                liens["documents"].pop(r, None)
            ecrire_liens(d, liens)
    return 200, {"ok": True}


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
    elif chemin in ("/api/chapitres", "/api/ajouter", "/api/corbeille") and h.command == "POST":
        code, rep = {"/api/chapitres": enregistrer_chapitres, "/api/ajouter": ajouter, "/api/corbeille": corbeille}[chemin](h, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif h.command != "GET":
        envoyer(h, 405, b"methode refusee")
    elif chemin == "/api/version":
        envoyer(h, 200, json.dumps({"v": version(racine)}).encode(), "application/json; charset=utf-8")
    elif chemin == "/api/donnees":
        try:
            envoyer(h, 200, json.dumps(donnees(racine), ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
        except Exception as e:
            envoyer(h, 500, json.dumps({"ok": False, "erreur": f"{type(e).__name__}: {e}"}, ensure_ascii=False).encode("utf-8"),
                    "application/json; charset=utf-8")
    else:
        envoyer(h, 404, b"introuvable")
    return True
