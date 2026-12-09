"""Traduction du texte affiché (fiche, note, correction…) en anglais ou en français, avec la clé Gemini de l'appli.
Rien n'est écrit dans les cours : la traduction est gardée à part (cache sur ce PC) pour ne pas être refaite."""
import hashlib
import os
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import gemini_appli

DOSSIER = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "RevisionEfrei" / "traductions"
LANGUES = {"en": "English", "fr": "French"}
MAX_MORCEAU = 5000

SYSTEME = (
    "You are a professional translator of university course material (engineering, mathematics, computer science, languages and culture). "
    "Translate the Markdown text you receive into {langue}. Rules:\n"
    "- Translate technical terms with the standard established term of the field in the target language, never word for word "
    "(e.g. « espace vectoriel » = vector space, « matrice échelonnée » = row echelon matrix, « diapo » = slide, « fonction à sens unique » = one-way function). "
    "If a term is already in the target language, keep it.\n"
    "- Keep EXACTLY as they are: all Markdown structure (headings, lists, tables, emphasis), LaTeX formulas between $…$ or $$…$$, code and code blocks, "
    "URLs, image and link targets, file names, proper names, and these markers: {{rouge}} {{/rouge}} {{bleu}} {{vert}} {{souligne}} {{entoure}} {{fleche}} {{de:N}} {{vers:N}} and lines like [[page N]].\n"
    "- References like [file name, p. 12] : keep the file name, translate nothing inside except « p. » stays « p. ».\n"
    "- Do not add, remove, summarize or comment. Output ONLY the translated text."
)


def morceaux(texte: str) -> list[str]:
    """Coupe aux lignes vides (jamais au milieu d'un bloc de code ou d'une formule $$) en morceaux d'au plus MAX_MORCEAU signes."""
    blocs, courant, dans_code = [], [], False
    for ligne in texte.split("\n"):
        if ligne.strip().startswith(("```", "$$")) and ligne.count("$$") != 2:
            dans_code = not dans_code
        courant.append(ligne)
        if not ligne.strip() and not dans_code:
            blocs.append("\n".join(courant))
            courant = []
    if courant:
        blocs.append("\n".join(courant))
    res, actuel = [], ""
    for b in blocs:
        if actuel and len(actuel) + len(b) > MAX_MORCEAU:
            res.append(actuel)
            actuel = ""
        actuel += b + "\n"
    if actuel.strip():
        res.append(actuel)
    return res


def _un_morceau(cle: str, modeles: list[str], langue: str, texte: str) -> str:
    corps = {"system_instruction": {"parts": [{"text": SYSTEME.format(langue=langue)}]},
             "contents": [{"role": "user", "parts": [{"text": texte}]}],
             "generationConfig": {"temperature": 0, "thinkingConfig": {"thinkingBudget": 0}}}
    derniere = None
    for modele in modeles:
        try:
            return gemini_appli.lire_reponse(gemini_appli.appel(f"models/{modele}:generateContent", cle, corps, timeout=90))
        except gemini_appli.ErreurGemini as e:
            derniere = e
    raise derniere or gemini_appli.ErreurGemini("aucun modèle disponible")


def traduire(texte: str, vers: str) -> str:
    if vers not in LANGUES:
        raise ValueError("langue")
    texte = texte.strip("\n")
    if not texte.strip():
        return texte
    cache = DOSSIER / (hashlib.sha1((vers + "\0" + texte).encode("utf-8")).hexdigest() + ".md")
    try:
        return cache.read_text(encoding="utf-8")
    except OSError:
        pass
    c = gemini_appli.lire_config()
    if not c.get("cle"):
        raise gemini_appli.ErreurGemini("ajoute d'abord ta clé Gemini (Réglages → Gemini) : elle sert à traduire")
    modeles = [m for m in [c.get("modele")] + gemini_appli.secours(c) if m] or [gemini_appli.modele_defaut(c.get("modeles", []))]
    parts = morceaux(texte)
    with ThreadPoolExecutor(max_workers=4) as ex:
        res = list(ex.map(lambda p: _un_morceau(c["cle"], list(modeles), LANGUES[vers], p).strip("\n"), parts))
    out = "\n\n".join(res)
    try:
        DOSSIER.mkdir(parents=True, exist_ok=True)
        cache.write_text(out, encoding="utf-8")
    except OSError:
        pass
    return out
