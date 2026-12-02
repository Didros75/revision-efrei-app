"""Routes de l'appli PC, branchées dans le pont du mod (pont_claude.py) : /app/…, /api/donnees, /files/…

Tout est relu dans Claude_Modes/Cours à chaque demande de /api/donnees : les fichiers restent la seule source de vérité.
Les PDF à afficher (copies, Word/PowerPoint convertis) vont dans un cache local, refait seulement si le fichier change.
Rien ne sort du PC : le pont n'écoute que 127.0.0.1.
"""

import json
import mimetypes
import os
import sys
import threading
from pathlib import Path
from urllib.parse import unquote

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


def traiter(h, chemin: str, racine: Path) -> bool:
    """Renvoie True si la demande était pour l'appli (et y a répondu)."""
    if not (chemin == "/app" or chemin.startswith(("/app/", "/api/", "/files/"))):
        return False
    # Seule l'appli elle-même (même adresse) peut lire : bloque les autres sites et le « DNS rebinding ».
    origine = h.headers.get("Origin")
    if h.headers.get("Host") not in HOTES or (origine and origine.removeprefix("http://") not in HOTES):
        envoyer(h, 403, b"interdit")
    elif chemin == "/app":
        envoyer(h, 301, b"", entetes={"Location": "/app/"})
    elif chemin.startswith(("/files/", "/app/files/")):  # l'interface cite les PDF en « files/… » (comme le site public)
        fichier(h, CACHE / "files", unquote(chemin.split("/files/", 1)[1]))
    elif chemin.startswith("/app/"):
        fichier(h, APP, unquote(chemin[len("/app/"):]))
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
