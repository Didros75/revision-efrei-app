"""Range un fichier de cours et extrait son texte page par page (PDF) ou diapo par diapo (PPTX).

Usage :
  py importer.py ranger   <fichier source> <dossier du chapitre>
  py importer.py extraire <fichier déjà rangé>

Écrit l'extrait dans <dossier du chapitre>/_extraits/<nom>.md, chaque page/diapo
marquée [source: fichier, p. N] pour que les fiches puissent citer leurs sources.
Répond une ligne JSON : {"ok": bool, "fichier": ..., "unites": n, "avertissement": ...}
"""

import json
import re
import shutil
import sys
from pathlib import Path

IMAGES = {".png", ".jpg", ".jpeg", ".webp", ".heic", ".bmp", ".gif"}


def nom_extrait(stem: str) -> str:
    """Windows refuse un dossier dont le nom finit par un espace ou un point."""
    return stem.strip().rstrip(". ") or "document"


def repondre(**kw):
    print(json.dumps(kw, ensure_ascii=True))


# Le texte extrait ne contient pas les images : on les signale (0 token), l'IA les ouvre quand elle en a besoin (toujours pour une correction).
IMAGE_MIN = 12_000  # en pixels : en dessous, une flèche, une puce ou un symbole


def garder_image(dossier: Path, n: int, donnees: bytes) -> str:
    """Image d'un Word ou d'un PowerPoint (l'IA ne sait pas ouvrir ces formats) → _extraits/<doc>/images/. Renvoie la ligne à mettre dans le texte."""
    from PIL import Image
    import io
    try:
        im = Image.open(io.BytesIO(donnees))
        if im.width * im.height < IMAGE_MIN:
            return ""
        im = im.convert("RGBA")
        im = Image.alpha_composite(Image.new("RGBA", im.size, "white"), im).convert("RGB")
        im.thumbnail((1600, 1600))
        cible = dossier / "images" / f"image-{n:03d}.png"
        cible.parent.mkdir(parents=True, exist_ok=True)
        im.save(cible)
    except (OSError, ValueError, Image.DecompressionBombError):  # dessin Windows (wmf, emf)…
        return "(image illisible par l'appli : à voir dans le document)"
    return f"(image à regarder si le texte ne suffit pas : {cible.relative_to(dossier.parent.parent).as_posix()})"


def pages_avec_image(lecteur) -> set:
    """Pages d'un PDF qui montrent une vraie image, sans les logos (la même image sur 3 pages ou plus).
    shortcut: un schéma dessiné en traits (pas une image) n'est pas vu ; à revoir si l'IA en rate."""
    ou = {}

    def voir(ressources, page, niveau=0):
        for x in ((ressources or {}).get("/XObject") or {}).values():
            o = x.get_object()
            if o.get("/Subtype") == "/Image" and int(o.get("/Width", 0)) * int(o.get("/Height", 0)) >= IMAGE_MIN:
                ou.setdefault(getattr(x, "idnum", id(o)), set()).add(page)
            elif o.get("/Subtype") == "/Form" and niveau < 3:
                voir(o.get("/Resources"), page, niveau + 1)
    for i, page in enumerate(lecteur.pages, start=1):
        try:
            voir(page.get("/Resources"), i)
        except Exception:  # page abîmée : on continue
            pass
    return {p for pages in ou.values() if len(pages) < 3 for p in pages}


def marquer_pages(morceaux: list, lecteur, f: Path) -> list:
    """Images d'un PDF. Jusqu'à 20 pages (une feuille) elles sont sorties en fichiers : Claude ne peut pas afficher un PDF sans un outil
    que le PC n'a pas forcément. Au-delà (gros cours), la page est seulement signalée."""
    pages, dossier, vues, res = pages_avec_image(lecteur), vider_images(f), set(), []
    rendu = None
    for i, m in enumerate(morceaux, start=1):
        lignes = []
        if "pas de texte lisible" in m and len(morceaux) <= 20 and f.suffix.lower() == ".pdf":
            # Page sans texte (scannée, énoncé dessiné) : la page entière en image, Claude la lit sans outil PDF.
            try:
                import pymupdf
                rendu = rendu or pymupdf.open(str(f))
                cible = dossier / "images" / f"image-{500 + i:03d}.png"
                cible.parent.mkdir(parents=True, exist_ok=True)
                rendu[i - 1].get_pixmap(dpi=110).save(str(cible))
                lignes.append(f"(image à regarder (page {i} entière, à lire) : {cible.relative_to(dossier.parent.parent).as_posix()})")
            except Exception:  # shortcut: sans PyMuPDF (pas dans toutes les installations), la page reste à lire dans le PDF
                pass
        if i in pages and len(morceaux) <= 20 and not lignes:
            try:
                for im in lecteur.pages[i - 1].images:
                    if im.data not in vues:
                        vues.add(im.data)
                        lignes.append(garder_image(dossier, len(vues), im.data))
            except Exception:  # format d'image inconnu de pypdf
                pass
        lignes = [x for x in lignes if x]
        if i in pages and not lignes and "pas de texte lisible" not in m:
            lignes = ["(image sur cette page : à voir dans le PDF)"]
        res.append(m + "".join(f"\n{x}\n" for x in lignes))
    return res


def extraire_pdf(f: Path):
    from pypdf import PdfReader

    lecteur = PdfReader(str(f))
    morceaux, vides = [], 0
    for i, page in enumerate(lecteur.pages, start=1):
        try:
            texte = (page.extract_text() or "").strip()
        except Exception:  # page abîmée : on continue
            texte = ""
        # Seulement le n° de page (énoncé dessiné en traits ou scanné) : à lire en image comme une page vide.
        if len(re.findall(r"[^\W\d_]", re.sub(r"(?i)\bpage\s*\d+\s*/\s*\d+", "", texte))) < 20:
            vides += 1
            texte = (texte + "\n" if texte else "") + "(pas de texte lisible sur cette page : à lire en image)"
        morceaux.append(f"## Page {i}  [source: {f.name}, p. {i}]\n\n{texte}\n")
    n = len(lecteur.pages)
    avert = None
    if n and vides / n > 0.5:
        avert = "PDF surtout scanné (images) : Claude lira les pages en image quand il en aura besoin."
    return marquer_pages(morceaux, lecteur, f), n, avert, plan_signets_pdf(lecteur)


def plan_signets_pdf(lecteur):
    """Chapitres d'après les signets du PDF : [(titre, page de début, [sous-titres], [(sous-titre, page)])]."""
    plan = []
    try:
        signets = lecteur.outline
    except Exception:
        return plan

    def page_de(x):
        try:
            return lecteur.get_destination_page_number(x) + 1
        except Exception:
            return None

    dernier = None
    for x in signets:
        if isinstance(x, list):  # sous-signets du chapitre précédent
            if dernier is not None:
                for s in x:
                    if isinstance(s, list):
                        continue
                    dernier[2].append(str(s.title).strip())
                    p = page_de(s)
                    if p is not None:
                        dernier[3].append((str(s.title).strip(), p))
            continue
        page = page_de(x)
        if page is None:
            continue
        dernier = (str(x.title).strip(), page, [], [])
        plan.append(dernier)
    return plan


# ─── Tri intelligent : cours, exercices, DE blancs ───────────────────────────
NOM_DE = re.compile(
    r"(^|[^a-z])(de|ds|dst|devoir|examen|exam|partiel|annale|contr[ôo]le|blanc|midterm|final|interro)([^a-z]|$)", re.I
)
NOM_EXOS = re.compile(r"(exo|exercice|exercise|^td|[^a-z]td[^a-z]|^tp|[^a-z]tp[^a-z]|feuille|sheet|probl[èe]me)", re.I)
DEBUT_EXO = re.compile(r"^\s*(exercice|exercise|exo|probl[èe]me|question)\s*[0-9IVX]*\b", re.I)
SIGNET_EXOS = re.compile(r"(exercis|exercice|travaux dirig|probl[èe]mes|^td\b|^tp\b)", re.I)
SIGNES_DE = re.compile(r"(dur[ée]e\s*:|bar[èe]me|/\s*20\b|\bpoints?\b|calculatrice|documents?\s+(non\s+)?autoris)", re.I)


def page_exercice(m: str) -> bool:
    lignes = [l.strip().lstrip("-#| ").strip() for l in m.splitlines()[1:] if l.strip()]
    return any(DEBUT_EXO.match(l) for l in lignes[:4])


def type_document(f: Path, morceaux: list) -> str:
    """« de » (devoir/examen blanc), « exercices » ou « cours », d'après le nom puis le contenu."""
    nom = f.stem.replace("_", " ").replace("-", " ")
    if NOM_DE.search(nom):
        return "de"
    if NOM_EXOS.search(nom):
        return "exercices"
    debut = "\n".join(morceaux[:2])
    if len(SIGNES_DE.findall(debut)) >= 2:
        return "de"
    if morceaux and sum(page_exercice(m) for m in morceaux) / len(morceaux) >= 0.4:
        return "exercices"
    return "cours"


MOTS_CHAPITRE = re.compile(
    r"^\s*(chapitre|chapter|partie|part|le[çc]on|s[ée]ance|th[èe]me|module|unit[ée]?)\s*([0-9]+|[IVXLC]+)\b", re.I
)


def plan_par_titres(morceaux):
    """Sans signets : repère les pages/diapos qui commencent par « Chapitre 2 », « Partie III »…"""
    plan = []
    for i, m in enumerate(morceaux, start=1):
        lignes = [l.strip().lstrip("-# ").strip() for l in m.splitlines()[1:] if l.strip()]
        for k, l in enumerate(lignes[:3]):
            if MOTS_CHAPITRE.match(l):
                suite = lignes[k + 1] if k + 1 < len(lignes) else ""
                titre = l if len(l) > 14 or not suite else f"{l} — {suite}"
                plan.append((titre[:100], i, []))
                break
    return plan


def vider_images(f: Path) -> Path:
    """_extraits/<doc>, sans les images de la préparation d'avant."""
    dossier = f.parent / "_extraits" / nom_extrait(f.stem)
    for vieille in (dossier / "images").glob("image-*.png"):  # pages rendues comprises (image-5NN)
        vieille.unlink()
    return dossier


def extraire_pptx(f: Path):
    from pptx import Presentation

    pres = Presentation(str(f))
    morceaux, images = [], vider_images(f)
    n = 0
    for i, diapo in enumerate(pres.slides, start=1):
        lignes = []
        for forme in diapo.shapes:
            if getattr(forme, "has_text_frame", False) and forme.has_text_frame:
                for para in forme.text_frame.paragraphs:
                    t = "".join(r.text for r in para.runs).strip()
                    if t:
                        lignes.append(("  " * para.level) + "- " + t)
            if getattr(forme, "has_table", False) and forme.has_table:
                for ligne in forme.table.rows:
                    lignes.append("| " + " | ".join(c.text.strip() for c in ligne.cells) + " |")
            try:
                image = forme.image.blob
            except (AttributeError, KeyError, ValueError):  # pas une image, ou une image liée qui n'est pas dans le fichier
                image = None
            if image:
                n += 1
                lignes.append(garder_image(images, n, image) or "(petite image sur la diapo)")
            elif forme.shape_type == 13:
                lignes.append("(image sur la diapo)")
        if diapo.has_notes_slide:
            cadre = diapo.notes_slide.notes_text_frame  # None si la diapo a des notes sans zone de texte
            notes = cadre.text.strip() if cadre is not None else ""
            if notes:
                lignes.append(f"\nNotes de l'orateur : {notes}")
        corps = "\n".join(lignes) or "(diapo sans texte : à lire en image)"
        morceaux.append(f"## Diapo {i}  [source: {f.name}, diapo {i}]\n\n{corps}\n")
    return morceaux, len(pres.slides), None, plan_sections_pptx(pres)


def plan_sections_pptx(pres):
    """Chapitres d'après les sections PowerPoint (si l'auteur en a mis)."""
    try:
        ordre = {sid.get("id"): i for i, sid in enumerate(pres.slides._sldIdLst, start=1)}
        plan = []
        for el in pres.part._element.iter():
            if el.tag.endswith("}section") and el.get("name"):
                ids = [s.get("id") for s in el.iter() if s.tag.endswith("}sldId")]
                debuts = [ordre[i] for i in ids if i in ordre]
                if debuts:
                    plan.append((el.get("name").strip(), min(debuts), []))
        return sorted(plan, key=lambda p: p[1]) if len(plan) > 1 else []
    except Exception:
        return []


def extraire_docx(f: Path):
    """Word : une « section » par titre (Titre 1 / Titre 2), tableaux compris. Chapitres = Titre 1."""
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    d = docx.Document(str(f))
    sections, plan = [], []
    images, vues = vider_images(f), set()
    courant = {"titre": "Début du document", "lignes": []}

    def niveau(par):
        nom = (par.style.name or "").lower() if par.style is not None else ""
        for k in ("1", "2"):
            if nom in (f"heading {k}", f"titre {k}"):
                return int(k)
        return 0

    for bloc in d.element.body.iterchildren():
        for rid in bloc.xpath(".//a:blip/@r:embed") if bloc.tag.endswith(("}p", "}tbl")) else []:
            if rid in d.part.related_parts and rid not in vues:
                vues.add(rid)
                ligne = garder_image(images, len(vues), d.part.related_parts[rid].blob)
                if ligne:
                    courant["lignes"].append(ligne)
        if bloc.tag.endswith("}p"):
            par = Paragraph(bloc, d)
            t = par.text.strip()
            if not t:
                continue
            n = niveau(par)
            if n in (1, 2):
                if courant["lignes"] or sections:
                    sections.append(courant)
                courant = {"titre": t, "lignes": [], "niveau": n}
                if n == 1:
                    plan.append((t, len(sections) + 1, [], []))
                elif plan:
                    plan[-1][2].append(t)
                    plan[-1][3].append((t, len(sections) + 1))
            else:
                courant["lignes"].append(t)
        elif bloc.tag.endswith("}tbl"):
            for ligne in Table(bloc, d).rows:
                courant["lignes"].append("| " + " | ".join(c.text.strip() for c in ligne.cells) + " |")
    sections.append(courant)
    morceaux = [
        f"## Section {i}  [source: {f.name}, section {i}]\n\n### {s['titre']}\n\n" + "\n".join(s["lignes"]) + "\n"
        for i, s in enumerate(sections, start=1)
    ]
    return morceaux, len(morceaux), None, plan


PAGE_MD = re.compile(r"^\s*\[\[\s*page\s+(\d+)\s*\]\]\s*$", re.M | re.I)


def morceaux_markdown(texte: str, source: str, n_pages: int = 0) -> list:
    """Un Markdown déjà propre (transcription, ou conversion d'un PDF par Gemini) coupé en pages sur ses repères [[page N]] :
    le texte que Claude lit garde les formules LaTeX telles quelles (pas de passage par un PDF)."""
    bouts = PAGE_MD.split(texte)
    pages = {}
    for n, t in zip(bouts[1::2], bouts[2::2]):
        pages[int(n)] = (pages.get(int(n), "") + "\n" + t).strip()
    if not pages:
        return [f"## Page 1  [source: {source}, p. 1]\n\n{texte.strip()}\n"]
    return [f"## Page {i}  [source: {source}, p. {i}]\n\n{pages.get(i) or '(page vide)'}\n" for i in range(1, max(n_pages, max(pages)) + 1)]


def extraire(f: Path, texte_md: str | None = None):
    """texte_md : la version Markdown d'un PDF faite par une IA (remplace l'extraction brute du texte, qui abîme les formules)."""
    ext = f.suffix.lower()
    dossier_extraits = f.parent / "_extraits"
    dossier_extraits.mkdir(exist_ok=True)
    sortie = dossier_extraits / (nom_extrait(f.stem) + ".md")
    version_ia = dossier_extraits / nom_extrait(f.stem) / "version_ia.txt"  # gardée : une ré-extraction ne revient pas au texte brut
    if ext == ".pdf" and texte_md is None and version_ia.exists():
        texte_md = version_ia.read_text(encoding="utf-8")

    if ext == ".md":  # transcription d'un manuscrit : citée avec le nom du manuscrit (le PDF de Mes cours/_originaux)
        original = next((x for x in (f.parent / "_originaux" / (f.stem + ".pdf"), f.with_suffix(".pdf")) if x.exists()), f)  # le 2e : note écrite dans l'appli
        morceaux = morceaux_markdown(f.read_text(encoding="utf-8"), original.name)
        n, avert, plan = len(morceaux), None, []
    elif ext == ".pdf" and texte_md:
        from pypdf import PdfReader
        lecteur = PdfReader(str(f))
        morceaux = marquer_pages(morceaux_markdown(texte_md, f.name, len(lecteur.pages)), lecteur, f)
        n, avert, plan = len(morceaux), None, plan_signets_pdf(lecteur)
    elif ext == ".pdf":
        morceaux, n, avert, plan = extraire_pdf(f)
    elif ext == ".pptx":
        morceaux, n, avert, plan = extraire_pptx(f)
    elif ext == ".docx":
        morceaux, n, avert, plan = extraire_docx(f)
    elif ext == ".doc":
        sortie.write_text(f"# {f.name}\n\nAncien format .doc : texte non extrait.\n", encoding="utf-8")
        return 0, "Ancien format .doc : ouvre-le dans Word et enregistre-le en .docx (ou .pdf), puis range-le à nouveau."
    elif ext == ".ppt":
        sortie.write_text(f"# {f.name}\n\nAncien format .ppt : texte non extrait.\n", encoding="utf-8")
        return 0, "Ancien format .ppt : ouvre-le dans PowerPoint et enregistre-le en .pptx ou .pdf, puis range-le à nouveau."
    elif ext in IMAGES:
        sortie.write_text(
            f"# {f.name}\n\nPhoto ou schéma : à transcrire. Claude lira l'image directement.\n", encoding="utf-8"
        )
        return 1, None
    else:
        return 0, f"Format {ext} non pris en charge (PDF, PPTX, DOCX ou image)."

    ecrire_parties(f, morceaux, sortie)
    ecrire_chapitres(f, morceaux, plan or plan_par_titres(morceaux))
    if ext == ".pdf" and texte_md:
        version_ia.write_text(texte_md, encoding="utf-8")
    return n, avert


def ecrire_chapitres(f: Path, morceaux: list, plan: list):
    """Écrit _extraits/<doc>/chapitres.json et un fichier de texte par chapitre."""
    dossier = f.parent / "_extraits" / nom_extrait(f.stem)
    chap_dir = dossier / "chapitres"
    if chap_dir.exists():
        for vieux in chap_dir.glob("*.md"):
            vieux.unlink()
    chap_dir.mkdir(parents=True, exist_ok=True)
    total = len(morceaux)
    plan = [p for p in plan if 1 <= p[1] <= total]
    # Pages avant le premier chapitre (couverture, sommaire) : ignorées si courtes.
    if not plan:
        plan = [("Document entier", 1, [], [])]
    ext = f.suffix.lower()
    unite = "diapo" if ext == ".pptx" else "section" if ext == ".docx" else "p."
    type_doc = type_document(f, morceaux)
    ex_dir = dossier / "exercices"
    if ex_dir.exists():
        for vieux in ex_dir.glob("*.md"):
            vieux.unlink()
    chapitres = []
    for k, chap in enumerate(plan):
        titre, debut = chap[0], chap[1]
        sous = chap[2] if len(chap) > 2 else []
        sous_pages = chap[3] if len(chap) > 3 else []
        fin = (plan[k + 1][1] - 1) if k + 1 < len(plan) else total
        fin = max(fin, debut)
        # Parties d'exercices du chapitre : signets « Exercises/TD… », sinon pages qui commencent par « Exercice N ».
        pages_ex = set()
        for j, (st, sp) in enumerate(sous_pages):
            if SIGNET_EXOS.search(st):
                sfin = (sous_pages[j + 1][1] - 1) if j + 1 < len(sous_pages) else fin
                pages_ex.update(range(sp, max(sfin, sp) + 1))
        if not pages_ex and type_doc == "cours":
            pages_ex = {i for i in range(debut, fin + 1) if page_exercice(morceaux[i - 1])}
        fichier_ex = None
        if pages_ex:
            ex_dir.mkdir(parents=True, exist_ok=True)
            fichier_ex = f"exercices/ch{k + 1:02d}-exercices.md"
            (dossier / fichier_ex).write_text(
                f"# Exercices — {f.name}, chapitre {k + 1} : {titre}\n\n" + "\n".join(morceaux[i - 1] for i in sorted(pages_ex)),
                encoding="utf-8",
            )
        notions = [x for x in sous if not SIGNET_EXOS.search(x)]
        nom = f"ch{k + 1:02d}.md"
        texte = "\n".join(morceaux[debut - 1 : fin])
        (chap_dir / nom).write_text(
            f"# {f.name} — chapitre {k + 1} : {titre} ({unite} {debut} à {fin})\n\n{texte}", encoding="utf-8"
        )
        chapitres.append({
            "n": k + 1, "titre": titre, "debut": debut, "fin": fin, "sous": notions[:20], "fichier": f"chapitres/{nom}",
            "exercices": fichier_ex, "pagesExercices": sorted(pages_ex),
        })
    (dossier / "chapitres.json").write_text(
        json.dumps({"document": f.name, "unite": unite, "type": type_doc, "chapitres": chapitres}, ensure_ascii=False, indent=1),
        encoding="utf-8",
    )


# Une partie reste petite pour que Claude la lise en entier d'un coup
# (environ 5 000 tokens), sans saturer la conversation.
PAGES_MAX = 15
CARACTERES_MAX = 20_000


def titre_de(morceau: str) -> str:
    """Première ligne utile d'une page/diapo, pour le sommaire."""
    for ligne in morceau.splitlines()[1:]:
        t = ligne.strip().lstrip("-|# ").strip()
        if len(t) >= 3 and not t.startswith("(pas de texte"):
            return t[:90]
    return "(sans texte)"


def ecrire_parties(f: Path, morceaux: list, ancien: Path):
    """Écrit _extraits/<nom>/sommaire.md + des parties de ~15 pages."""
    dossier = f.parent / "_extraits" / nom_extrait(f.stem)
    if dossier.exists():
        for vieux in dossier.glob("*.md"):
            vieux.unlink()
    dossier.mkdir(parents=True, exist_ok=True)
    if ancien.exists():  # ancien format (un seul gros fichier)
        ancien.unlink()

    unite = "diapo" if f.suffix.lower() == ".pptx" else "p."
    parties, courante, taille = [], [], 0
    for i, m in enumerate(morceaux, start=1):
        if courante and (len(courante) >= PAGES_MAX or taille + len(m) > CARACTERES_MAX):
            parties.append(courante)
            courante, taille = [], 0
        courante.append((i, m))
        taille += len(m)
    if courante:
        parties.append(courante)

    lignes_sommaire = [
        f"# Sommaire de {f.name}",
        "",
        f"{len(morceaux)} {'diapos' if unite == 'diapo' else 'pages'}, découpées en {len(parties)} partie(s).",
        "Lis ce sommaire d'abord, puis seulement les parties utiles.",
        "",
        "## Parties",
    ]
    for partie in parties:
        a, b = partie[0][0], partie[-1][0]
        nom = f"{unite.rstrip('.')}{a:03d}-{b:03d}.md".replace("p", "p", 1)
        (dossier / nom).write_text(
            f"# {f.name} — {unite} {a} à {b}\n\n" + "\n".join(m for _, m in partie), encoding="utf-8"
        )
        lignes_sommaire.append(f"- `{nom}` : {unite} {a} à {b}")
    lignes_sommaire += ["", "## Contenu page par page"]
    lignes_sommaire += [f"- {unite} {i} : {titre_de(m)}" for i, m in enumerate(morceaux, start=1)]
    (dossier / "sommaire.md").write_text("\n".join(lignes_sommaire) + "\n", encoding="utf-8")


def destination_libre(dossier: Path, nom: str) -> Path:
    cible = dossier / nom
    k = 2
    while cible.exists():
        cible = dossier / f"{Path(nom).stem} ({k}){Path(nom).suffix}"
        k += 1
    return cible


def main():
    if len(sys.argv) < 3:
        repondre(ok=False, avertissement="Arguments manquants.")
        return
    action = sys.argv[1]
    try:
        if action == "ranger":
            src, dossier = Path(sys.argv[2]), Path(sys.argv[3])
            if not src.is_file():
                repondre(ok=False, avertissement=f"Fichier introuvable : {src.name}")
                return
            dossier.mkdir(parents=True, exist_ok=True)
            cible = destination_libre(dossier, src.name)
            shutil.move(str(src), str(cible))
            n, avert = extraire(cible)
            type_doc = None
            try:
                type_doc = json.loads((cible.parent / "_extraits" / nom_extrait(cible.stem) / "chapitres.json").read_text(encoding="utf-8")).get("type")
            except Exception:
                pass
            repondre(ok=True, fichier=cible.name, unites=n, avertissement=avert, type=type_doc)
        elif action == "extraire":
            f = Path(sys.argv[2])
            n, avert = extraire(f)
            repondre(ok=True, fichier=f.name, unites=n, avertissement=avert)
        else:
            repondre(ok=False, avertissement=f"Action inconnue : {action}")
    except Exception as err:  # on renvoie toujours une réponse lisible
        repondre(ok=False, avertissement=f"Erreur : {type(err).__name__}: {err}")


if __name__ == "__main__":
    main()
