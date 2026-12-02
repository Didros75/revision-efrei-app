"""Routes de l'appli PC, branchées dans le pont du mod (pont_claude.py) : /app/…, /api/donnees, /files/…

Tout est relu dans Claude_Modes/Cours à chaque demande de /api/donnees : les fichiers restent la seule source de vérité.
Les PDF à afficher (copies, Word/PowerPoint convertis) vont dans un cache local, refait seulement si le fichier change.
Rien ne sort du PC : le pont n'écoute que 127.0.0.1.
"""

import json
import mimetypes
import os
import re
import sys
import threading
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
    f = d / "_liens.json"
    with _verrou:
        try:
            liens = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
            assert isinstance(liens, dict)
        except (ValueError, OSError, AssertionError):
            return 409, {"ok": False, "erreur": "_liens.json illisible : rien n'a été écrit (corrige-le ou supprime-le)"}
        liens["chapitres"] = propres
        for doc in (liens.get("documents") or {}).values():  # notes liées à un chapitre fusionné : elles suivent
            if isinstance(doc, dict) and doc.get("chapitre") in fusions:
                doc["chapitre"] = fusions[doc["chapitre"]]
        tmp = f.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(liens, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, f)  # jamais de fichier à moitié écrit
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
    elif chemin == "/api/chapitres" and h.command == "POST":
        code, rep = enregistrer_chapitres(h, racine)
        envoyer(h, code, json.dumps(rep, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    elif h.command != "GET":
        envoyer(h, 405, b"methode refusee")
    elif chemin == "/api/donnees":
        try:
            with _verrou:
                d = site_revision.construire(racine, CACHE)
            envoyer(h, 200, json.dumps(d, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
        except Exception as e:
            envoyer(h, 500, json.dumps({"ok": False, "erreur": f"{type(e).__name__}: {e}"}, ensure_ascii=False).encode("utf-8"),
                    "application/json; charset=utf-8")
    else:
        envoyer(h, 404, b"introuvable")
    return True
