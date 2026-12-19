"""Cours pas encore ajoutés, trouvés sur le PC : OneNote (bloc-notes synchronisés par OneDrive), <dossier des cours>/À ranger, Téléchargements.

Rien n'est déplacé ici : on liste, on associe à une matière (d'après les noms), et on lit le contenu au moment d'ajouter.
"""

import difflib
import json
from datetime import datetime
import re
import subprocess
import tempfile
import threading
import time
import unicodedata
import uuid
from pathlib import Path

ONENOTE_PS1 = Path(__file__).resolve().with_name("scripts") / "onenote.ps1"
TELECHARGEMENTS = Path.home() / "Downloads"
RECENT = 7 * 86400  # un téléchargement sans matière reconnue n'est proposé que sa première semaine
FORMATS = {".pdf", ".docx", ".pptx"}
GENERIQUES = {"pagesanstitre", "untitledpage", "nouvellepage", "sanstitre", "page"}
_cache = {"quand": 0.0, "sections": []}
_verrou = threading.Lock()


def cle(t: str) -> str:
    """« Algèbre Linéaire » → « algebrelineaire » : sans accents, sans espaces ni ponctuation."""
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", str(t).lower()).encode("ascii", "ignore").decode())


def mots(t: str) -> set[str]:
    return {cle(m) for m in re.split(r"[^0-9A-Za-zÀ-ÿ]+", str(t)) if len(cle(m)) >= 2}


def associer(nom: str, matieres: list[dict]) -> str:
    """La matière (chemin) dont parle ce nom, ou "" : nom de la matière dedans, sinon un titre de cours du prof qui le contient."""
    n = cle(nom)
    if len(n) < 3:
        return ""
    for m in matieres:
        k = cle(m["nom"])
        if len(k) < 3:
            continue
        if (k in mots(nom)) if len(k) < 5 else (k in n or n in k):  # nom court (« LAC ») : un mot entier, pas un bout de « place »
            return m["chemin"]
    if len(n) >= 6:
        for m in matieres:
            if any(n in cle(c.get("titre", "")) for c in m.get("cours", [])):
                return m["chemin"]
    return ""


def base(t: str) -> str:
    """Le nom sans les marques de doublon : « Cours (1) », « Cours - Copie », « Cours copy » → « cours ». Les numéros (Chp 1, Chp 2) restent."""
    t = re.sub(r"\(\s*\d+\s*\)|[-_ ]+(copie|copy)(\s*\(?\d+\)?)?\s*$", " ", str(t), flags=re.I)
    return cle(t)


def proche(titre: str, connus: set[str]) -> bool:
    """Déjà là sous un nom presque identique (téléchargé deux fois, renommé un peu…)."""
    b = base(titre)
    if not b or b in GENERIQUES:
        return False
    if b in connus:
        return True
    return len(b) >= 12 and any(len(k) >= 12 and difflib.SequenceMatcher(None, b, k).ratio() >= 0.9 for k in connus)


def titres_existants(matieres: list[dict]) -> set[str]:
    t = set()
    for m in matieres:
        for genre in ("cours", "mesCours", "exercices", "fiches"):
            t.update(base(x.get("titre", "")) for x in m.get(genre, []))
    return t - {""}


def lister_onenote() -> list[dict]:
    """Sections et pages OneNote (gardées une minute : OneNote met quelques secondes à répondre)."""
    with _verrou:
        if time.time() - _cache["quand"] < 60:
            return _cache["sections"]
        try:
            r = subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ONENOTE_PS1), "liste"],
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            d = json.loads(r.stdout.strip() or "[]")
            sections = d if isinstance(d, list) else []
        except (OSError, ValueError, subprocess.TimeoutExpired):
            sections = []
        _cache.update(quand=time.time(), sections=sections)
        return sections


def exporter_onenote(page_id: str) -> bytes:
    """La page (ou la section) en PDF, exportée par OneNote dans TEMP puis lue (OneNote refuse parfois certains dossiers)."""
    if not re.fullmatch(r"[{}A-Za-z0-9\-]{10,200}", page_id or ""):
        raise ValueError("identifiant OneNote refusé")
    sortie = Path(tempfile.gettempdir()) / "mystudies-onenote" / f"{uuid.uuid4().hex}.pdf"
    try:
        try:
            r = subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ONENOTE_PS1), "exporter", page_id, str(sortie)],
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except subprocess.TimeoutExpired:
            raise OSError("OneNote ne répond pas (2 min) : ouvre OneNote, ferme les fenêtres qu'il affiche, puis réessaie.") from None
        if not sortie.exists():
            raise OSError(f"OneNote n'a pas produit le PDF. {r.stdout.strip()[-200:]}")
        return sortie.read_bytes()
    finally:
        sortie.unlink(missing_ok=True)


def fichiers(dossier: Path, n: int = 80) -> list[Path]:
    try:
        l = [p for p in dossier.iterdir() if p.is_file() and p.suffix.lower() in FORMATS and not p.name.startswith(("~$", "."))]
    except OSError:
        return []
    return sorted(l, key=arrivee, reverse=True)[:n]


def arrivee(p: Path) -> float:
    """Quand le fichier est arrivé sur le PC : un vieux cours copié ou sorti d'un zip garde sa date de modification, pas sa date de création."""
    s = p.stat()
    return max(s.st_mtime, getattr(s, "st_birthtime", 0))


def dossier_source(racine: Path, source: str) -> Path | None:
    return {"a-ranger": racine / "À ranger", "telechargements": TELECHARGEMENTS}.get(source)


def fichier_source(racine: Path, source: str, nom: str) -> Path | None:
    """Un fichier de « À ranger » ou de Téléchargements, par son nom seul (jamais un chemin)."""
    d = dossier_source(racine, source)
    if not d or not nom or re.search(r'[\\/:*?"<>|]', nom) or nom in (".", ".."):
        return None
    p = d / nom
    return p if p.is_file() and p.suffix.lower() in FORMATS else None


def suggestions(racine: Path, matieres: list[dict], importes: dict) -> list[dict]:
    """Ce qui n'est pas encore dans les cours : pages OneNote, fichiers « À ranger », cours téléchargés (ceux d'une matière, et tout ce qui vient d'arriver)."""
    deja = titres_existants(matieres)
    res = []
    for s in lister_onenote():
        bloc = str(s.get("nom", "")).split(" / ")[0]
        matiere = associer(bloc, matieres)
        for p in s.get("pages") or []:
            titre = str(p.get("titre") or "Page sans titre")
            if p.get("id") in importes:
                continue
            res.append({"source": "onenote", "id": p["id"], "titre": titre, "detail": s.get("nom", ""), "quand": quand_iso(p.get("modif")),
                        "matiere": matiere or associer(titre, matieres), "nouvelle": "" if matiere else bloc})
    for p in fichiers(racine / "À ranger"):
        res.append({"source": "a-ranger", "id": p.name, "titre": p.stem, "detail": "À ranger", "quand": arrivee(p),
                    "matiere": associer(p.stem, matieres), "nouvelle": ""})
    for p in fichiers(TELECHARGEMENTS):
        m = associer(p.stem, matieres)
        if m or time.time() - arrivee(p) < RECENT:  # le reste : sûrement pas des cours
            res.append({"source": "telechargements", "id": p.name, "titre": p.stem, "detail": "Téléchargements", "quand": arrivee(p), "matiere": m, "nouvelle": ""})
    # Du plus récent au plus ancien ; sans ce qui est déjà dans les cours, ni les doublons (même cours téléchargé deux fois).
    res.sort(key=lambda x: x["quand"], reverse=True)
    garde, vus = [], set(deja)
    for x in res:
        if proche(x["titre"], vus):
            continue
        garde.append(x)
        b = base(x["titre"])
        if b not in GENERIQUES:
            vus.add(b)
    return garde


def quand_iso(iso) -> float:
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0
