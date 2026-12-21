"""Construit le site de révision (une petite appli pour téléphone) à partir des dossiers de cours.

Usage : py site_revision.py <dossier des cours> <dossier de sortie>
Lit, pour chaque matière : Fiches/*.md, Glossaire.md, Flashcards/*.json, Résumés/*.md, Copies modèles/*.md,
les sujets d'exercices et DE (dossier DE + fichiers au nom explicite) avec leur texte extrait.
Écrit : index.html, data.js, sw.js (hors connexion), manifest.webmanifest, icônes, files/ (PDF et images).
Aucune IA : 0 token. Répond une ligne JSON : {"ok": bool, "matieres": n, "fiches": n, "cartes": n, ...}
"""

import hashlib
import os
import json
import re
import shutil
import unicodedata
import sys
from datetime import datetime
from pathlib import Path

OUTILS = {"Fiches", "QCM", "Flashcards", "Consignes", "Copies modèles", "DE", "DE entraînement", "Plannings", "Résumés", "Mes cours", "Corrections", "Formules", "Ressources", "Exercices générés"}
NOM_EXPLICITE_MAJ = re.compile(r"(^|[^A-Za-z])(DE|DS|DST|CE|TD|TP)([^A-Za-z]|$)")
NOM_EXPLICITE = re.compile(
    r"(devoir|examen|exam([^a-z]|$)|mock|mid ?term|partiel|annale|contr[ôo]le|interro|exercices?|exercises?|^exos?([^a-z]|$)|[^a-z]exos?([^a-z]|$))",
    re.I,
)
DOCS = {".pdf", ".docx", ".pptx", ".doc", ".ppt"}
A_CONVERTIR = []  # (source Word/PowerPoint, pdf de sortie) : convertis en une fois à la fin
UTILISES = set()  # fichiers de files/ encore utiles (les autres sont supprimés)  — chemins en abspath, jamais resolve() (redirection MSIX)


def id_carte(recto: str) -> str:
    """Même identifiant que le mod (hooks/flash.ts, idCarte) : clé de la carte dans _flashcards.json."""
    h = 5381
    for ch in recto.strip().lower():
        u = 0xD800 + ((ord(ch) - 0x10000) >> 10) if ord(ch) > 0xFFFF else ord(ch)  # le mod : for…of puis charCodeAt(0)
        h = ((h << 5) + h + u) & 0xFFFFFFFF
    n, b = h, ""
    while True:
        n, r = divmod(n, 36)
        b = "0123456789abcdefghijklmnopqrstuvwxyz"[r] + b
        if not n:
            return b


def explicite(nom: str) -> bool:
    n = Path(nom).stem
    return bool(NOM_EXPLICITE_MAJ.search(n) or NOM_EXPLICITE.search(n))


def nom_extrait(stem: str) -> str:
    return stem.strip().rstrip(". ") or "document"


def lire(p: Path) -> str:
    try:
        return p.read_text(encoding="utf-8")
    except Exception:
        return ""


def slug(t: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", unicodedata.normalize("NFKD", t.lower()).encode("ascii", "ignore").decode())  # « Algèbre » → algebre
    return s.strip("-")[:60] or "x"


def id_unique(annee: str, domaine: str, nom: str, pris: set[str]) -> str:
    """« Électricité » en P1 et en P2 : la première garde « electricite » (pages récentes, plis…), la suivante ajoute son année et son domaine."""
    base = slug(nom)
    if base in pris:
        base = debut = f"{base}-{slug(annee)}-{slug(domaine)}"
        n = 2
        while base in pris:
            base, n = f"{debut}-{n}", n + 1
    pris.add(base)
    return base


def copier(src: Path, dest_dir: Path, sortie: Path) -> str:
    dest_dir.mkdir(parents=True, exist_ok=True)
    cible = dest_dir / src.name
    if not cible.exists() or cible.stat().st_size != src.stat().st_size:
        shutil.copy2(src, cible)
    UTILISES.add(os.path.normcase(os.path.abspath(cible)))
    return cible.relative_to(sortie).as_posix()


def en_pdf(src: Path, dest_dir: Path, sortie: Path) -> str:
    """Le document en PDF dans le site (copié s'il l'est déjà, sinon converti avec Office). Nom de fichier sans espace.
    Les .docx sont copiés tels quels : l'interface les affiche elle-même (mammoth), Word se bloque trop souvent."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    cible = dest_dir / (slug(src.stem) + "-" + hashlib.md5(src.stem.encode("utf-8")).hexdigest()[:6] + ".pdf")
    if src.suffix.lower() == ".docx":
        cible = cible.with_suffix(".docx")
    if os.path.normcase(os.path.abspath(cible)) in UTILISES:  # « TP1.pdf » et « TP1.pptx » : chacun le sien, sinon l'un écrase l'autre et Office repart sans fin
        cible = cible.with_stem(cible.stem + "-" + hashlib.md5(f"{src.parent.name}/{src.name}".encode("utf-8")).hexdigest()[:6])
    if src.suffix.lower() in (".pdf", ".docx"):
        if not cible.exists() or cible.stat().st_size != src.stat().st_size or cible.stat().st_mtime < src.stat().st_mtime:
            shutil.copy2(src, cible)
    elif not cible.exists() or cible.stat().st_mtime < src.stat().st_mtime:
        # shortcut: une conversion ratée n'est retentée que si le document change (ou si on efface le .echec).
        echec = cible.with_suffix(".echec")
        if echec.exists() and echec.stat().st_mtime >= src.stat().st_mtime:
            UTILISES.add(os.path.normcase(os.path.abspath(echec)))
        else:
            A_CONVERTIR.append((src, cible))
    UTILISES.add(os.path.normcase(os.path.abspath(cible)))
    return cible.relative_to(sortie).as_posix()


def images_markdown(md: str, base: Path, sortie: Path, m_slug: str) -> str:
    """Copie les images citées dans le Markdown et réécrit leurs chemins."""
    def remplacer(mo):
        alt, chemin = mo.group(1), mo.group(2)
        if re.match(r"^(https?:|data:)", chemin):
            return mo.group(0)
        src = (base / chemin).resolve()
        if src.exists():
            return f"![{alt}]({copier(src, sortie / 'files' / m_slug / 'img', sortie)})"
        return mo.group(0)
    return re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", remplacer, md)


def type_fiche(nom: str) -> str:
    for prefixe, t in (("Fiche", "Fiche"), ("Formulaire", "Formulaire"), ("Carte mentale", "Carte mentale"), ("Tableau", "Tableau")):
        if nom.startswith(prefixe):
            return t
    return "Fiche"


def lire_ressource(texte: str) -> dict:
    """En-tête simple (lignes « clé: valeur » entre deux ---), puis le contenu ; le premier titre # devient le titre."""
    r, corps = {}, texte.lstrip("\ufeff")
    haut = re.match(r"^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)", corps, re.S)
    if haut:
        for ligne in haut.group(1).splitlines():
            k, _, v = ligne.partition(":")
            if v.strip() and k.strip().lower() in ("notion", "anglais", "chapitre", "type", "titre", "source"):
                r[k.strip().lower()] = v.strip().strip('"')
        corps = corps[haut.end():]
    t = re.match(r"^\s*#\s+(.+?)\s*$", corps, re.M)
    if t and "titre" not in r:
        r["titre"] = t.group(1)
    r["md"] = corps.strip()
    return r


def texte_extrait(fichier: Path) -> str:
    j = fichier.parent / "_extraits" / nom_extrait(fichier.stem) / "chapitres.json"
    try:
        d = json.loads(j.read_text(encoding="utf-8"))
        return "\n\n".join(lire(j.parent / c["fichier"]) for c in d.get("chapitres", []))
    except Exception:
        return ""


def note_tapee(f: Path) -> bool:
    """Note texte (comme Word) : l'appli écrit « type » en premier ; on ne relit pas tout (une note manuscrite pèse des Mo)."""
    try:
        with open(f, "rb") as x:
            return b'"type":"texte"' in x.read(40).replace(b" ", b"")
    except OSError:
        return False


def est_prepare(fichier: Path):
    """True : le texte du document a été extrait pour l'IA (_extraits/<doc>/chapitres.json, fait par importer.py, sans IA).
    "echec" : l'extraction a été tentée et a échoué (échec.txt : la raison) ; False : pas encore tentée."""
    d = fichier.parent / "_extraits" / nom_extrait(fichier.stem)
    if (d / "chapitres.json").exists():
        return True
    e = d / "echec.txt"
    return "echec" if e.exists() and e.stat().st_mtime >= fichier.stat().st_mtime else False


def matiere(dossier: Path, sortie: Path, annee: str = "", domaine: str = "", public: bool = False, ident: str = "") -> dict:
    m_slug = ident or slug(dossier.name)  # aussi le nom du dossier de ses PDF : deux matières ne doivent pas le partager
    res = {"nom": dossier.name, "id": m_slug, "annee": annee, "domaine": domaine, "chemin": f"{annee}/{domaine}/{dossier.name}", "cours": [], "chapitres": [], "mesCours": [], "liens": {}, "fiches": [], "cartes": [], "resumes": [], "exercices": [], "copies": [], "qcm": [], "echeances": [], "planning": [], "corrections": [], "formules": [], "ressources": []}
    try:
        liens = json.loads(lire(dossier / "_liens.json") or "{}")
        liens = liens if isinstance(liens, dict) else {}
    except Exception:
        liens = {}
    # Semestre de la matière (S1 à S10), choisi dans l'appli : _liens.json → "semestre".
    if re.fullmatch(r"S([1-9]|10)", str(liens.get("semestre", ""))):
        res["semestre"] = liens["semestre"]
    # Documents privés (_liens.json → "prives", chemins dans la matière) : montrés dans l'appli, jamais copiés pour le site public.
    prives = {x for x in liens.get("prives", []) if isinstance(x, str)}
    cache = prives if public else set()
    res["prives"] = [] if public else sorted(prives)
    # Fiches : Markdown (texte) et/ou PDF, Word, PowerPoint (montrées en PDF).
    fiches = {}
    for f in sorted((dossier / "Fiches").glob("*")):
        if f.is_file() and (f.suffix.lower() == ".md" or f.suffix.lower() in DOCS) and not f.name.startswith(("~$", ".")):
            fiches.setdefault(f.stem, {})[f.suffix.lower()] = f
    for stem in sorted(fiches):
        if f"Fiches/{stem}" in cache:
            continue
        v = fiches[stem]
        fiche = {"titre": stem, "chemin": f"Fiches/{stem}", "type": type_fiche(stem), "md": images_markdown(lire(v[".md"]), dossier / "Fiches", sortie, m_slug) if ".md" in v else ""}
        doc = next((v[e] for e in (".pdf", ".docx", ".doc", ".pptx", ".ppt") if e in v), None)
        if doc is not None:
            fiche["fichier"] = en_pdf(doc, sortie / "files" / m_slug / "fiches", sortie)
        res["fiches"].append(fiche)
    g = dossier / "Glossaire.md"
    if g.exists():
        res["fiches"].append({"titre": "Glossaire", "type": "Glossaire", "md": lire(g)})
    for f in sorted((dossier / "Flashcards").glob("*.json")):
        try:
            d = json.loads(lire(f).strip().removeprefix("```json").removesuffix("```"))
        except Exception:
            continue
        for c in d.get("cartes", []):
            if isinstance(c, dict) and c.get("recto") and c.get("verso"):
                res["cartes"].append({
                    "id": hashlib.md5((f.stem + "|" + c["recto"]).encode("utf-8")).hexdigest()[:12],
                    "idMod": id_carte(c["recto"]),
                    "paquet": f.stem, "recto": c["recto"], "verso": c["verso"],
                    "genre": str(c.get("type", c.get("genre", ""))), "source": c.get("source", ""),
                })
    for f in sorted((dossier / "Résumés").glob("*.md")):
        if f"Résumés/{f.stem}" not in cache:
            res["resumes"].append({"titre": f.stem, "chemin": f"Résumés/{f.stem}", "md": images_markdown(lire(f), f.parent, sortie, m_slug)})
    for f in sorted((dossier / "QCM").glob("qcm-*.json"), reverse=True):
        try:
            d = json.loads(re.sub(r"^```(?:json)?\s*|```\s*$", "", lire(f).strip()))
        except Exception:
            continue
        qs = [q for q in d.get("questions", []) if isinstance(q, dict) and q.get("question") and isinstance(q.get("choix"), list)
              and isinstance(q.get("bonne"), int) and 0 <= q["bonne"] < len(q["choix"])]
        if not qs:
            continue
        m = re.match(r"qcm-(\d{4})(\d{2})(\d{2})", f.stem)
        quand = f"{m.group(3)}/{m.group(2)}/{m.group(1)}" if m else f.stem
        chaps = sorted({str(q.get("chapitre", "")) for q in qs if q.get("chapitre")})
        res["qcm"].append({
            "id": f.stem, "titre": f"QCM du {quand} ({len(qs)} questions)", "chapitres": chaps,
            "questions": [{"question": q["question"], "choix": [str(c) for c in q["choix"]], "bonne": q["bonne"],
                           "explications": [str(x) for x in q.get("explications", [])], "source": str(q.get("source", ""))} for q in qs],
        })
    # Progression des cartes partagée avec le mod (_flashcards.json). Pas les scores : ce fichier part sur le site public.
    for cle, fichier, defaut in (("etatsCartes", "_flashcards.json", {}),):
        try:
            v = json.loads(lire(dossier / fichier) or "null")
            res[cle] = v if isinstance(v, type(defaut)) else defaut
        except ValueError:
            res[cle] = defaut
    try:
        for e in json.loads(lire(dossier / "_echeances.json") or "[]"):
            if e.get("date") and e.get("titre"):
                res["echeances"].append({"id": str(e.get("id", "")), "titre": e["titre"], "date": e["date"], "type": e.get("type", ""),
                                         "heure": e.get("heure", ""), "cours": e.get("cours", "")})
    except Exception:
        pass
    for f in sorted((dossier / "Plannings").glob("*.md")):
        nom_p = re.sub(r"^Planning - ", "", f.stem)
        for ligne in lire(f).splitlines():
            cases = [c.strip() for c in ligne.split("|") if c.strip()]
            if cases and re.fullmatch(r"\d{4}-\d{2}-\d{2}", cases[0]):
                res["planning"].append({"date": cases[0], "planning": nom_p, "quoi": cases[1:]})
    for f in sorted((dossier / "Copies modèles").glob("*.md")):
        if f"Copies modèles/{f.stem}" not in cache:
            res["copies"].append({"titre": f.stem, "chemin": f"Copies modèles/{f.stem}", "md": lire(f)})
    # Supports de cours (tout ce qui n'est pas un sujet au nom explicite), montrés en PDF.
    for sous in [dossier] + [d for d in sorted(dossier.iterdir()) if d.is_dir() and d.name not in OUTILS and not d.name.startswith(("_", "."))]:
        for f in sorted(sous.glob("*"), key=lambda x: [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", x.name)]):
            if f.is_file() and f.suffix.lower() in DOCS and not explicite(f.name) and not f.name.startswith(("~$", ".")):
                if f.relative_to(dossier).as_posix() in cache:
                    continue
                k = len(res["cours"])
                d_nom = "" if sous == dossier else sous.name
                res["cours"].append({
                    "titre": f.stem.strip().rstrip(". "), "nom": f.name, "dossier": d_nom,
                    "chemin": f.relative_to(dossier).as_posix(),
                    "fichier": en_pdf(f, sortie / "files" / m_slug / "cours", sortie),
                    "prepare": est_prepare(f),
                })
                # Chapitres de ce support (mêmes clés que le mod : « dossier|document|n »).
                try:
                    cj = json.loads((sous / "_extraits" / nom_extrait(f.stem) / "chapitres.json").read_text(encoding="utf-8"))
                    chaps = cj.get("chapitres", [])
                except Exception:
                    chaps = []
                if not chaps:
                    chaps = [{"n": 1, "titre": "Document entier", "debut": 1, "fin": 9999}]
                for c in chaps:
                    res["chapitres"].append({
                        "id": f"{d_nom}|{f.stem}|{c.get('n', 1)}", "titre": str(c.get("titre", "")), "cours": k,
                        "debut": int(c.get("debut", 1) or 1), "fin": int(c.get("fin", 9999) or 9999), "seul": len(chaps) == 1,
                        **({"_texte": sous / "_extraits" / nom_extrait(f.stem) / c["fichier"]} if c.get("fichier") else {}),
                    })
    # DE blancs créés par le mod (« DE entraînement ») : sujet + corrigé, les plus récents d'abord.
    for f in sorted((dossier / "DE entraînement").glob("*.md"), reverse=True):
        if f.stem.endswith(" - corrigé") or f"DE entraînement/{f.stem}" in cache:
            continue
        corrige = f.with_name(f.stem + " - corrigé.md")
        m_d = re.search(r"(\d{4})-(\d{2})-(\d{2}) (\d{2})h(\d{2})", f.stem)
        blanc = {"titre": f"DE blanc du {m_d.group(3)}/{m_d.group(2)}/{m_d.group(1)} à {m_d.group(4)}h{m_d.group(5)}" if m_d else f.stem,
                 "md": images_markdown(lire(f), f.parent, sortie, m_slug), "corrige": lire(corrige) if corrige.exists() else "", "blanc": True, "chemin": f"DE entraînement/{f.stem}"}
        if f.with_suffix(".pdf").exists():
            blanc["fichier"] = en_pdf(f.with_suffix(".pdf"), sortie / "files" / m_slug / "de-blancs", sortie)
        res["exercices"].append(blanc)
    # Exercices d'entraînement générés par Claude (Exercices générés) : feuille + corrigé, les plus récents d'abord.
    for f in sorted((dossier / "Exercices générés").glob("*.md"), reverse=True):
        if f.stem.endswith(" - corrigé") or f"Exercices générés/{f.stem}" in cache:
            continue
        corrige = f.with_name(f.stem + " - corrigé.md")
        res["exercices"].append({"titre": f.stem, "md": lire(f), "corrige": lire(corrige) if corrige.exists() else "", "genere": True,
                                 "chemin": f"Exercices générés/{f.stem}"})
    # Exercices et DE : dossier DE, plus les fichiers au nom explicite rangés ailleurs.
    candidats = [p for p in (dossier / "DE").glob("*") if p.suffix.lower() in DOCS]
    for sous in [dossier] + [d for d in dossier.iterdir() if d.is_dir() and d.name not in OUTILS and not d.name.startswith(("_", "."))]:
        candidats += [p for p in sous.glob("*") if p.suffix.lower() in DOCS and explicite(p.name)]
    vus = set()
    for p in sorted(candidats):
        if p.name in vus:
            continue
        vus.add(p.name)
        if p.relative_to(dossier).as_posix() in cache:
            continue
        lien = en_pdf(p, sortie / "files" / m_slug / "exercices", sortie)
        res["exercices"].append({"titre": p.stem.strip().rstrip(". "), "chemin": p.relative_to(dossier).as_posix(), "fichier": lien, "md": texte_extrait(p), "prepare": est_prepare(p)})
    # Corrections (dossier Corrections) : chacune peut corriger une ou plusieurs feuilles (_liens.json → documents → corrige).
    docs = liens.get("documents") if isinstance(liens.get("documents"), dict) else {}
    for p in sorted((dossier / "Corrections").glob("*")) if (dossier / "Corrections").is_dir() else []:
        rel = p.relative_to(dossier).as_posix()
        if p.suffix.lower() not in DOCS | {".md"} or p.name.startswith(("~$", ".")) or rel in cache:
            continue
        lien = docs.get(rel) if isinstance(docs.get(rel), dict) else {}
        texte = p.suffix.lower() == ".md"  # correction générée par Claude : affichée en texte (formules rendues), pas de PDF
        res["corrections"].append({"titre": p.stem.strip().rstrip(". "), "chemin": rel, "fichier": "" if texte else en_pdf(p, sortie / "files" / m_slug / "corrections", sortie),
                                   "md": lire(p) if texte else texte_extrait(p), "genere": bool(lien.get("genere")),
                                   "corrige": [x for x in lien.get("corrige") or [] if isinstance(x, str) and x not in cache]})
    # Fiches de formules (dossier Formules, .md) : chacune est liée à un cours ou une feuille d'exercices (_liens.json → documents → pour).
    for p in sorted((dossier / "Formules").glob("*.md")) if (dossier / "Formules").is_dir() else []:
        rel = p.relative_to(dossier).as_posix()
        if rel in cache:
            continue
        lien = docs.get(rel) if isinstance(docs.get(rel), dict) else {}
        res["formules"].append({"titre": p.stem.strip().rstrip(". "), "chemin": rel, "fichier": "", "md": lire(p), "genere": bool(lien.get("genere")),
                                "pour": [x for x in lien.get("pour") or [] if isinstance(x, str) and x not in cache]})
    # Ressources (schémas, graphes, dessins) faites par Claude : Ressources/*.md, en-tête « --- notion / chapitre / type --- » facultatif.
    for p in sorted((dossier / "Ressources").glob("*.md")) if (dossier / "Ressources").is_dir() else []:
        rel = p.relative_to(dossier).as_posix()
        if rel in cache:
            continue
        r = lire_ressource(lire(p))
        res["ressources"].append({"titre": r.get("titre") or p.stem, "chemin": rel, "notion": r.get("notion") or r.get("titre") or p.stem, "anglais": r.get("anglais", ""),
                                  "chapitre": r.get("chapitre", ""), "type": r.get("type", ""), "source": r.get("source", ""), "md": r["md"]})
    # Notions qui ont des ressources, trouvées dans le texte .md de chaque chapitre d'un cours du prof (pas dans le PDF).
    # Une notion est aussi cherchée sous son nom anglais (cours en anglais).
    notions = {}
    for r in res["ressources"]:
        if len(r["notion"].strip()) > 2:
            notions.setdefault(r["notion"], set()).update(t.strip().lower() for t in (r["notion"], r["anglais"]) if len(t.strip()) > 2)
    for c in res["chapitres"]:
        chemin = c.pop("_texte", None)
        brut = lire(chemin) if chemin and (notions or not public) else ""
        texte = brut.lower() if notions else ""
        c["notions"] = [n for n, termes in notions.items() if any(t in texte for t in termes)]
        if brut.strip() and not public:  # texte du cours (PDF, PowerPoint…) pour les questions à l'IA sur le téléphone : un fichier par chapitre, lu à la demande
            dest = sortie / "files" / m_slug / "textes" / (slug(c["id"]) + "-" + hashlib.md5(c["id"].encode("utf-8")).hexdigest()[:6] + ".md")
            dest.parent.mkdir(parents=True, exist_ok=True)
            if not dest.exists() or dest.read_text(encoding="utf-8") != brut:
                dest.write_text(brut, encoding="utf-8")
            UTILISES.add(os.path.normcase(os.path.abspath(dest)))
            c["texte"] = dest.relative_to(sortie).as_posix()
    # Liens (chapitre, exercices) choisis au dépôt, et chapitres créés à la main.
    res["liens"] = liens.get("documents", {}) if isinstance(liens.get("documents"), dict) else {}
    if cache:  # site public : aucun chemin de document privé, ni comme document lié, ni comme exercice lié
        res["liens"] = {k: {**v, "exercices": [x for x in v.get("exercices", []) if x not in cache]}
                        for k, v in res["liens"].items() if k not in cache and isinstance(v, dict)}
    res["_organisation"] = liens.get("chapitres") if isinstance(liens.get("chapitres"), list) else []  # rangé à la main (appli)
    for c in liens.get("chapitresPerso", []) or []:
        if isinstance(c, dict) and c.get("id") and c.get("titre"):
            res["chapitres"].append({"id": c["id"], "titre": c["titre"], "cours": -1, "debut": 0, "fin": 0, "seul": True, "perso": True})
    # Mes cours : notes manuscrites (Mes cours/_originaux) + leur transcription, et documents à moi.
    mc = dossier / "Mes cours"

    def cles_note(stem: str) -> list:
        """Chapitres du texte indexé d'une note (clés « Mes cours|note|n », comme le mod) : ce que Claude lit pour elle."""
        try:
            j = json.loads((mc / "_extraits" / nom_extrait(stem) / "chapitres.json").read_text(encoding="utf-8"))
            return [{"cle": f"Mes cours|{stem}|{c['n']}", "titre": str(c.get("titre") or "")} for c in j.get("chapitres", []) if "n" in c]
        except (OSError, ValueError, TypeError, AttributeError):
            return []
    transcrits = set()
    for f in sorted((mc / "_originaux").glob("*")) if (mc / "_originaux").is_dir() else []:
        if f.is_file() and f.suffix.lower() in DOCS and not f.name.startswith(("~$", ".")):
            rel = f.relative_to(dossier).as_posix()
            md = mc / (f.stem + ".md")
            transcrits.add(f.stem)
            if rel in cache:
                continue
            res["mesCours"].append({
                "titre": f.stem, "chemin": rel, "manuscrit": True,
                "original": en_pdf(f, sortie / "files" / m_slug / "mes-cours", sortie),
                "md": images_markdown(lire(md), mc, sortie, m_slug) if md.exists() else "",
                # la transcription de l'autre IA (appli PC seulement), à comparer avec la principale
                "essais": {} if public else {ia: t for ia in ("Claude", "Gemini") if (t := lire(mc / "_essais" / f"{f.stem} ({ia}).md"))},
                "chapitre": (res["liens"].get(rel) or {}).get("chapitre", ""), "exercices": (res["liens"].get(rel) or {}).get("exercices", []),
                "cles": cles_note(f.stem) if md.exists() and not public else [],
            })
    # Notes manuscrites faites dans l'appli (Mes cours/<nom>.note.json) : modifiables sur PC seulement.
    res["notes"] = [] if public or not mc.is_dir() else [{"nom": f.name[:-10], "pdf": (mc / (f.name[:-10] + ".pdf")).exists(), "texte": note_tapee(f)} for f in sorted(mc.glob("*.note.json"))]
    for f in sorted(mc.glob("*")) if mc.is_dir() else []:
        if f.is_file() and f.suffix.lower() in DOCS and f.stem not in transcrits and not f.name.startswith(("~$", ".")):
            rel = f.relative_to(dossier).as_posix()
            if rel in cache:
                continue
            md = mc / (f.stem + ".md")
            note = f.suffix.lower() == ".pdf" and md.exists() and (mc / (f.stem + ".note.json")).exists()  # note écrite dans l'appli, puis transcrite
            res["mesCours"].append({
                "titre": f.stem, "chemin": rel, "manuscrit": note,
                "original": en_pdf(f, sortie / "files" / m_slug / "mes-cours", sortie), "md": images_markdown(lire(md), mc, sortie, m_slug) if note else "",
                "essais": {} if public or not note else {ia: t for ia in ("Claude", "Gemini") if (t := lire(mc / "_essais" / f"{f.stem} ({ia}).md"))},
                "chapitre": (res["liens"].get(rel) or {}).get("chapitre", ""), "exercices": (res["liens"].get(rel) or {}).get("exercices", []),
                "cles": [] if public else cles_note(f.stem),
            })
    # Une note pas encore enregistrée en PDF : dans la même liste, sous le nom du PDF qu'elle aura (son titre et son chapitre y sont rangés).
    for n in res["notes"]:
        rel = f"Mes cours/{n['nom']}.pdf"
        if not n["pdf"]:
            lien = res["liens"].get(rel) if isinstance(res["liens"].get(rel), dict) else {}
            res["mesCours"].append({"titre": n["nom"], "chemin": rel, "manuscrit": False, "sansPdf": True, "original": "", "md": "", "essais": {},
                                    "chapitre": lien.get("chapitre", ""), "exercices": lien.get("exercices", []), "cles": []})
    # Titres changés à la main (bouton crayon, _liens.json → documents → titre) : seul l'affichage change, pas le fichier.
    for k in ("cours", "mesCours", "exercices", "corrections", "formules", "fiches", "resumes", "copies"):
        for d in res.get(k, []):
            t = (res["liens"].get(d.get("chemin")) or {}).get("titre") if isinstance(res["liens"].get(d.get("chemin")), dict) else None
            if isinstance(t, str) and t.strip():
                d["titre"] = t.strip()[:120]
    return res


def convertir(sortie: Path, a_convertir: list):
    if not a_convertir:
        return

    def faite(src: Path, cible: Path) -> bool:
        return cible.exists() and cible.stat().st_mtime >= src.stat().st_mtime
    import subprocess
    import time
    liste = sortie / "_a_convertir.txt"
    suivi = Path(str(liste) + ".cours")
    restants = list(a_convertir)
    debut = time.time()
    # Un document qui bloque Office (fenêtre cachée, fichier OneDrive pas téléchargé…) ne doit pas bloquer tous les autres :
    # sans nouveau document converti pendant 90 s, on coupe Office, on marque celui-là en échec et on continue avec le reste.
    while restants and time.time() - debut < 1800:
        liste.write_text(chr(10).join(f"{s}|{d}" for s, d in restants), encoding="utf-8")
        suivi.unlink(missing_ok=True)
        p = subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(Path(__file__).with_name("vers_pdf.ps1")), str(liste)],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        dernier = time.time()
        vu = None
        while p.poll() is None and time.time() - debut < 1800:
            time.sleep(2)
            m = suivi.stat().st_mtime if suivi.exists() else None
            if m != vu:
                vu, dernier = m, time.time()
            if time.time() - dernier > 90:
                break
        if p.poll() is None:  # bloqué : on coupe Office (seulement ses instances sans fenêtre, celles de la conversion)
            bloque = suivi.read_text(encoding="utf-8-sig").strip() if suivi.exists() else ""
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
            subprocess.run(["powershell.exe", "-NoProfile", "-Command",
                            "Get-Process POWERPNT,WINWORD -ErrorAction SilentlyContinue | Where-Object { -not $_.MainWindowTitle } | Stop-Process -Force"], capture_output=True)
            restants = [(s, d) for s, d in restants if s.exists() and not faite(s, d) and str(s) != bloque]
            continue
        break
    liste.unlink(missing_ok=True)
    suivi.unlink(missing_ok=True)
    for src, cible in a_convertir:
        if src.exists() and not faite(src, cible):
            echec, quand = cible.with_suffix(".echec"), max(time.time(), src.stat().st_mtime)
            UTILISES.add(os.path.normcase(os.path.abspath(echec)))
            echec.touch()
            os.utime(echec, (quand, quand))


# ---------- chapitres de la matière : regroupés tout seuls, puis rangés à la main (_liens.json → "chapitres") ----------
RE_NUM_MOT = re.compile(r"(?<![a-z])(?:chap(?:itre|ter)?s?|chp|ch|cours|lecture|lec|s[ée]ance|session|module|unit[ée]?)\s*[-_.]?\s*(\d{1,2})(?:[._](\d{1,2}))?(?!\d)", re.I)
RE_NUM_TIRETS = re.compile(r"\s[-–]\s*(\d{1,2})(?:[._](\d{1,2}))?\s*[-–]\s")
RE_NUM_DEBUT = re.compile(r"^0*(\d{1,2})(?:[._](\d{1,2}))?(?=[\s._-]|$)")
RE_DATE = re.compile(r"\b(?:janv?|f[ée]vr?|mars|avr|mai|juin|juil|ao[uû]t|sept?|oct|nov|d[ée]c|jan|feb|apr|may|jun|jul|aug|dec)[a-zé]*\.?(?=\W|$)|\b(?:19|20)\d{2}\b|\(\d+\)", re.I)


def numero_chapitre(nom: str):
    """« Chp2.1 », « LAC Chapter 2-sept 2026 », « IML - 1 - Intro » → (2, reste du titre). Sans numéro → (None, nom)."""
    for r in (RE_NUM_MOT, RE_NUM_TIRETS, RE_NUM_DEBUT):
        mo = r.search(nom)
        if mo:
            reste = RE_DATE.sub(" ", nom[mo.end():])
            reste = re.sub(r"\s+", " ", re.sub(r"[()\[\]_]+", " ", reste)).strip(" -–:.,")
            return int(mo.group(1)), reste if len(re.findall(r"[^\W\d]", reste)) >= 3 else ""
    return None, nom


def grouper(m: dict, organisation: list) -> list:
    """Les chapitres de la matière, dans l'ordre : [{id, titre, parties: [clés « dossier|document|n »], perso}].
    D'abord ce que Melvin a rangé à la main, puis les nouvelles parties, regroupées par numéro (2.1, 2.2 → Chapitre 2)."""
    parties = [c for c in m["chapitres"] if c["cours"] >= 0]
    existe = {c["id"] for c in parties}
    groupes, places = [], set()
    for g in organisation:
        if not (isinstance(g, dict) and isinstance(g.get("id"), str) and isinstance(g.get("titre"), str)):
            continue
        ps = [p for p in g.get("parties", []) if isinstance(p, str) and p in existe and p not in places]
        places.update(ps)
        groupes.append({"id": g["id"][:120], "titre": g["titre"][:200], "parties": ps, "perso": g["id"].startswith("perso:")})
    auto = {}
    for c in parties:
        if c["id"] in places:
            continue
        doc = m["cours"][c["cours"]]
        n, reste = numero_chapitre(doc["titre"])
        if n is None and not c["seul"]:  # chapitre d'un gros PDF
            n, reste = numero_chapitre(c["titre"]) if RE_NUM_MOT.match(c["titre"]) else (None, "")
            titre = c["titre"] if not re.fullmatch(r"(default|untitled) section|document entier", c["titre"], re.I) else f"{doc['titre']} (partie {c['id'].split('|')[-1]})"
        else:
            titre = doc["titre"]
        cle = f"auto:{n}" if n is not None else "auto:" + c["id"]
        g = auto.setdefault(cle, {"id": cle, "titre": titre, "parties": [], "perso": False, "n": n, "reste": ""})
        g["parties"].append(c["id"])
        if n is not None and not g["reste"]:
            g["reste"] = reste
    for g in auto.values():
        if g["n"] is not None:
            g["titre"] = f"Chapitre {g['n']}" + (f" : {g['reste']}" if g["reste"] else "")
    deja = {g["id"]: g for g in groupes}
    nouveaux = sorted(auto.values(), key=lambda g: (g["n"] is None, g["n"] or 0))  # tri stable : les sans-numéro gardent l'ordre des fichiers
    for g in nouveaux:
        if g["id"] in deja:
            deja[g["id"]]["parties"] += g["parties"]  # nouveau support d'un chapitre déjà rangé
        else:
            groupes.append({k: g[k] for k in ("id", "titre", "parties", "perso")})
    for c in m["chapitres"]:  # chapitres créés au dépôt d'une note (chapitresPerso)
        if c.get("perso") and c["id"] not in deja and all(g["id"] != c["id"] for g in groupes):
            groupes.append({"id": c["id"], "titre": c["titre"], "parties": [], "perso": True})
    # Chapitre choisi au dépôt (bouton +, _liens.json → documents) : il passe avant le numéro, pas avant le rangement à la main.
    docs = m.get("liens") or {}
    for c in parties:
        ch = c["id"] not in places and (docs.get(m["cours"][c["cours"]].get("chemin", "")) or {}).get("chapitre")
        cible = ch and next((g for g in groupes if g["id"] == ch or ch in g["parties"]), None)
        if cible and c["id"] not in cible["parties"]:
            for g in groupes:
                if c["id"] in g["parties"]:
                    g["parties"].remove(c["id"])
            cible["parties"].append(c["id"])
    return [g for g in groupes if g["parties"] or g["perso"]]


# Dossiers du dossier des cours qui ne sont pas des années (les fichiers de l'appli commencent par « _ »).
RESERVES = {"À ranger"}


def construire(racine: Path, sortie: Path, office: bool = True, public: bool = False) -> dict:
    """Lit toutes les matières de racine/Cours, prépare leurs PDF dans sortie/files et renvoie les données du site.
    Aussi appelé en direct par l'appli PC (revision-efrei-app/serveur_appli.py). office=False : sans les conversions
    PowerPoint (lentes) ; « enAttente » dit combien restent à faire (l'appli les lance ensuite en arrière-plan)."""
    A_CONVERTIR.clear()
    UTILISES.clear()
    sortie.mkdir(parents=True, exist_ok=True)
    matieres, pris = [], set()

    def dossiers(p: Path):
        return [d for d in sorted(p.iterdir()) if d.is_dir() and not d.name.startswith(("_", ".")) and d.name not in RESERVES] if p.is_dir() else []

    # <dossier des cours>/<année>/<domaine>/<matière>
    for a in dossiers(racine):
        for dom in dossiers(a):
            for d in dossiers(dom):
                m = matiere(d, sortie, a.name, dom.name, public, id_unique(a.name, dom.name, d.name, pris))
                # sur le PC, une matière qui vient d'être créée (encore vide) se montre aussi ; pas sur le site public
                if not public or m["fiches"] or m["cartes"] or m["resumes"] or m["exercices"] or m["copies"] or m["qcm"] or m["cours"] or m["mesCours"]:
                    matieres.append(m)
    en_attente = len(A_CONVERTIR)
    if office:
        convertir(sortie, list(A_CONVERTIR))
        en_attente = 0
    # Un document qui n'a pas pu être converti : on garde son texte, sans lien cassé.
    for m in matieres:
        for genre in ("fiches", "exercices", "cours", "mesCours"):
            for x in m[genre]:
                for cle in ("fichier", "original"):
                    if x.get(cle) and not (sortie / x[cle]).exists():
                        del x[cle]
        m["fiches"] = [x for x in m["fiches"] if x.get("md") or x.get("fichier")]
        # Les chapitres pointent sur la position du cours : on les renumérote, et ceux d'un cours retiré partent avec lui.
        garde = {k: i for i, k in enumerate(k for k, x in enumerate(m["cours"]) if x.get("fichier"))}
        m["cours"] = [x for x in m["cours"] if x.get("fichier")]
        m["chapitres"] = [dict(c, cours=garde[c["cours"]]) if c["cours"] >= 0 else c for c in m["chapitres"] if c["cours"] < 0 or c["cours"] in garde]
        m["groupes"] = grouper(m, m.pop("_organisation", []))
    if (sortie / "files").is_dir():
        for f in (sortie / "files").rglob("*"):
            if f.is_file() and os.path.normcase(os.path.abspath(f)) not in UTILISES:
                f.unlink()
    version = datetime.now().strftime("%Y%m%d%H%M%S")
    try:  # années, modules, matières ou documents rangés dans « Mes cours archivés » (chemins depuis le dossier des cours)
        archives = [x for x in json.loads((racine / "_archives.json").read_text(encoding="utf-8")) if isinstance(x, str)]
    except (OSError, ValueError, TypeError):
        archives = []
    try:  # événements sans matière (Cours/_echeances.json)
        evenements = [{"id": str(e.get("id", "")), "titre": e["titre"], "date": e["date"], "type": e.get("type", ""), "heure": e.get("heure", ""), "cours": ""}
                      for e in json.loads((racine / "_echeances.json").read_text(encoding="utf-8")) if isinstance(e, dict) and e.get("date") and e.get("titre")]
    except (OSError, ValueError, TypeError):
        evenements = []
    try:  # modules choisis pour chaque année (Cours/_modules.json) ; sinon Maths, Physique, Informatique, Formation générale
        modules = {a: [x for x in l if isinstance(x, str)] for a, l in json.loads((racine / "_modules.json").read_text(encoding="utf-8")).items() if isinstance(l, list)}
    except (OSError, ValueError, TypeError, AttributeError):
        modules = {}
    return {"version": version, "maj": datetime.now().strftime("%d/%m/%Y à %Hh%M"), "matieres": matieres, "enAttente": en_attente, "archives": archives,
            "evenements": evenements, "modules": modules}


def ecrire_interface(sortie: Path, version: str):
    """L'interface (même code que l'appli PC) dans sortie. Le site public n'a que ça : les cours sont dans le dépôt privé (publier_site.py)."""
    modele = Path(__file__).resolve().parent.parent / "app"
    for f in modele.iterdir():
        if f.is_dir():
            shutil.copytree(f, sortie / f.name, dirs_exist_ok=True)  # vendor/ : PDF.js, KaTeX… (hors connexion)
        elif f.name != "sw.js":
            shutil.copy2(f, sortie / f.name)
    sw = (modele / "sw.js").read_text(encoding="utf-8").replace("__VERSION__", version)
    (sortie / "sw.js").write_text(sw, encoding="utf-8")
    (sortie / ".nojekyll").write_text("", encoding="utf-8")
    (sortie / ".gitignore").write_text("*.echec\n", encoding="utf-8")  # marqueurs de conversion ratée : jamais publiés


def main():
    if sys.argv[1:2] == ["grouper"]:
        # Pour le mod : mêmes chapitres que l'appli. Entrée (stdin) : {cours: [{titre, chemin}], chapitres: [{id, titre, cours, seul, perso?}],
        # liens: {documents}, organisation: [...]}. Sortie : une ligne JSON {ok, groupes}.
        try:
            m = json.loads(sys.stdin.buffer.read().decode("utf-8"))
            print(json.dumps({"ok": True, "groupes": grouper(m, m.get("organisation") or [])}, ensure_ascii=True))
        except Exception as err:
            print(json.dumps({"ok": False, "avertissement": f"{type(err).__name__}: {err}"}, ensure_ascii=True))
        return
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "avertissement": "Usage : site_revision.py <dossier des cours> <sortie>"}))
        return
    racine, sortie = Path(sys.argv[1]), Path(sys.argv[2])
    prive = len(sys.argv) > 3 and sys.argv[3] == "prive"  # seulement les cours (data.json + files/) : ils vont dans le dépôt privé
    try:
        donnees = construire(racine, sortie, public=True)  # sans les documents marqués « Privé »
        matieres, version = donnees["matieres"], donnees["version"]
        if prive:
            (sortie / "data.json").write_text(json.dumps(donnees, ensure_ascii=False), encoding="utf-8")
            (sortie / ".gitignore").write_text("*.echec\n", encoding="utf-8")
        else:
            (sortie / "data.js").write_text("window.DONNEES = " + json.dumps(donnees, ensure_ascii=False) + ";\n", encoding="utf-8")
            ecrire_interface(sortie, version)
        print(json.dumps({
            "ok": True, "version": version, "matieres": len(matieres),
            "fiches": sum(len(m["fiches"]) for m in matieres), "cartes": sum(len(m["cartes"]) for m in matieres), "qcm": sum(len(m["qcm"]) for m in matieres),
            "resumes": sum(len(m["resumes"]) for m in matieres), "cours": sum(len(m["cours"]) for m in matieres), "exercices": sum(len(m["exercices"]) for m in matieres),
        }, ensure_ascii=True))
    except Exception as err:
        print(json.dumps({"ok": False, "avertissement": f"{type(err).__name__}: {err}"}, ensure_ascii=True))


if __name__ == "__main__":
    main()
