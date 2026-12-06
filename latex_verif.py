"""Vérifie et répare le LaTeX d'une transcription, sans compter sur l'IA : mêmes règles que le rendu de l'appli (KaTeX).

Réparé d'office (règles fixes) : commandes que KaTeX ne connaît pas mais que les IA écrivent (\\rotatebox, \\vspace…), `$` imbriqués,
marques {rouge}… jamais fermées, accolades / \\begin / \\left non fermés.
Signalé (à corriger par l'IA ou à la main) : toute autre commande absente de la version de KaTeX embarquée dans l'appli.

Ligne de commande : py latex_verif.py fichier.md   → répare le fichier sur place et liste ce qui reste à vérifier.
"""
import re
import sys
from functools import lru_cache
from pathlib import Path

KATEX = Path(__file__).resolve().parent / "app" / "vendor" / "katex" / "katex.min.js"
MARQUES = ("rouge", "bleu", "vert", "orange", "violet", "couleur", "entoure", "souligne")

# Ce que les IA doivent savoir sur les formules : un seul texte pour Gemini et pour Claude (même précision des deux côtés).
CONSIGNE_FORMULES = r"""Formules (rendues par KaTeX : seulement du LaTeX standard) :
- Une formule = $…$ dans le texte, ou $$…$$ seule sur sa ligne. Ouverte et fermée sur la MÊME ligne, jamais de ligne vide à l'intérieur, jamais de $ dans une formule (texte dans une formule : \text{…}).
- Interdit, car inconnu de KaTeX : \rotatebox, \hspace, \vspace, \includegraphics, \newcommand, \usepackage, \begin{tabular}, \begin{figure}. À la place : espace = \quad ; flèche qui redescend = \text{↳} ; tableau = \begin{array}{cc}…\end{array} ou tableau Markdown.
- Chaque { a son }, chaque \begin{x} son \end{x}, chaque \left son \right (\right. si rien à fermer). Système d'équations : \begin{cases} a \\ b \end{cases}. Matrice : \begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}.
- Un texte commenté / une étiquette qui désigne UN MORCEAU de formule (flèche vers un vecteur, un terme, une colonne) va DANS la formule, jamais sur une ligne à part :
  étiquette dessous \underbrace{morceau}_{\text{étiquette}} ; dessus \overbrace{morceau}^{\text{étiquette}} ; petit nom au-dessus d'un terme \overset{x_2}{1} ; flèche ou mot sous un terme \underset{\uparrow}{0}.
  Garde la position vue sur la page (dessus ou dessous). Une flèche entre deux lignes entières : une ligne seule {fleche} (ou {fleche: texte}).
- Les marques de couleur marchent dans une formule : $\begin{pmatrix} {rouge}1{/rouge} & 0 \end{pmatrix}$ ; chaque {rouge} est fermé par {/rouge} sur la même ligne, jamais de marque ouverte et oubliée.
- Hors des $…$ : aucune commande LaTeX (pas de \rightarrow, \quad, \text… : écris → directement ; italique *…*, gras **…**).
- Avant de répondre, relis chaque formule : accolades, \begin/\end et \left/\right équilibrés, aucune commande de la liste interdite."""


@lru_cache(maxsize=1)
def commandes() -> frozenset | None:
    """Les commandes (\\frac, \\alpha…) que la KaTeX de l'appli connaît, lues dans son fichier : toujours à jour avec la version embarquée. None si le fichier manque."""
    try:
        js = KATEX.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return None
    return frozenset(re.findall(r"\\\\([A-Za-z]+)", js)) | {"htmlData"}


def _versions_ia(t: str) -> str:
    """Remplacements fixes de ce que les IA écrivent et que KaTeX ne comprend pas (aussi utilisé hors formule : le `$` imbriqué casserait la détection)."""
    t = re.sub(r"\\rotatebox(?:\[[^\]]*\])?\{[^{}]*\}\{\s*\$?\s*\\Lsh\s*\$?\s*\}", r"\\text{↳}\\;", t)
    t = re.sub(r"\\rotatebox(?:\[[^\]]*\])?\{[^{}]*\}\{([^{}]*)\}", lambda m: m[1].replace("$", ""), t)
    t = re.sub(r"\\hspace\*?\{[^{}]*\}", r"\\quad ", t)
    t = re.sub(r"\\vspace\*?\{[^{}]*\}", " ", t)
    t = re.sub(r"\\includegraphics(?:\[[^\]]*\])?\{[^{}]*\}", "", t)
    t = re.sub(r"\\(?:label|tag)\{[^{}]*\}|\\(?:nonumber|notag)\b", "", t)
    return re.sub(r"\\mbox\{", r"\\text{", t)


def _marques(ligne: str) -> str:
    """{rouge} sans {/rouge} (ou l'inverse) : la marque orpheline est retirée (sinon « rouge » s'affiche dans la formule)."""
    for nom in MARQUES:
        ouv, fer = "{" + nom + "}", "{/" + nom + "}"
        if ouv not in ligne and fer not in ligne:
            continue
        morceaux = re.split("(" + re.escape(ouv) + "|" + re.escape(fer) + ")", ligne)
        pile, orphelins = [], set()
        for k, m in enumerate(morceaux):
            if m == ouv:
                pile.append(k)
            elif m == fer:
                if pile:
                    pile.pop()
                else:
                    orphelins.add(k)
        orphelins.update(pile)
        ligne = "".join("" if k in orphelins else m for k, m in enumerate(morceaux))
    return ligne


def _equilibrer(tex: str, notes: list) -> str:
    """Accolades, \\begin/\\end et \\left/\\right : ce qui manque est fermé à la fin, ce qui est en trop retiré. Chaque correction est une devinette : elle est notée."""
    # accolades (\{ et \} sont des symboles, pas des groupes)
    prof, sortie, i = 0, [], 0
    while i < len(tex):
        c = tex[i]
        if c == "\\" and i + 1 < len(tex):
            sortie.append(tex[i:i + 2])
            i += 2
            continue
        if c == "{":
            prof += 1
        elif c == "}":
            if prof == 0:
                notes.append("accolade « } » en trop retirée")
                i += 1
                continue
            prof -= 1
        sortie.append(c)
        i += 1
    tex = "".join(sortie)
    if prof:
        notes.append("accolade « { » jamais fermée")
        tex += "}" * prof
    # \begin / \end
    pile, retirer = [], []
    for m in re.finditer(r"\\(begin|end)\{([A-Za-z*]+)\}", tex):
        if m[1] == "begin":
            pile.append(m[2])
        elif pile and pile[-1] == m[2]:
            pile.pop()
        else:
            retirer.append(m.span())
    for a, b in reversed(retirer):
        notes.append("\\end sans \\begin retiré")
        tex = tex[:a] + tex[b:]
    for nom in reversed(pile):
        notes.append(f"\\begin{{{nom}}} jamais fermé")
        tex += f"\\end{{{nom}}}"
    # \left / \right
    ouverts, extra = 0, []
    for m in re.finditer(r"\\(left|right)(?![A-Za-z])", tex):
        if m[1] == "left":
            ouverts += 1
        elif ouverts:
            ouverts -= 1
        else:
            extra.append(m.span())
    for a, b in reversed(extra):
        notes.append("\\right sans \\left retiré")
        tex = tex[:a] + tex[b:]
    if ouverts:
        notes.append("\\left jamais fermé")
        tex += "\\right." * ouverts
    return tex


def verifier_formule(tex: str) -> tuple[str, list]:
    """Rend (formule réparée, problèmes restants)."""
    tex = _versions_ia(tex)
    tex = re.sub(r"(?<!\\)\$", "", tex)  # un $ dans une formule : texte mal découpé
    notes: list = []
    tex = _equilibrer(tex, notes)
    connues = commandes()
    if connues is not None:
        inconnues = sorted({c for c in re.findall(r"(?<!\\)\\([A-Za-z]+)", tex) if c not in connues})
        notes += [f"commande inconnue de KaTeX : \\{c}" for c in inconnues]
    return tex, notes


_FORMULE = re.compile(r"\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$")


def _texte(texte: str, problemes: list) -> str:
    codes: list = []  # le code en ligne (`…`) est mis de côté, intact
    texte = re.sub(r"`[^`\n]+`", lambda m: codes.append(m[0]) or f"\u0001{len(codes) - 1}\u0001", texte)
    texte = _versions_ia(texte)
    texte = "\n".join(_marques(l) for l in texte.split("\n"))

    def une(m):
        n = next(i for i in range(1, 5) if m[i] is not None)
        ouv, fer = ("$$", "$$") if n == 1 else ("\\[", "\\]") if n == 2 else ("\\(", "\\)") if n == 3 else ("$", "$")
        tex, notes = verifier_formule(m[n])
        for note in notes:
            problemes.append((tex.strip()[:60], note))
        return ouv + tex + fer

    return re.sub("\u0001(\\d+)\u0001", lambda m: codes[int(m[1])], _FORMULE.sub(une, texte))


def nettoyer(md: str) -> tuple[str, list[str]]:
    """Répare un texte Markdown. Rend (texte, problèmes) ; chaque problème : « ligne N : … ». Les blocs de code ne sont jamais touchés."""
    brut: list = []
    morceaux = re.split(r"(```[\s\S]*?```|~~~[\s\S]*?~~~)", md)
    for k in range(0, len(morceaux), 2):
        morceaux[k] = _texte(morceaux[k], brut)
    res = "".join(morceaux)
    problemes = []
    for extrait, note in brut:
        pos = res.find(extrait) if extrait else -1
        problemes.append((f"ligne {res[:pos].count(chr(10)) + 1} : " if pos >= 0 else "") + note + (f" (… {extrait[:40]})" if extrait else ""))
    return res, problemes


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage : py latex_verif.py fichier.md")
    cible = Path(sys.argv[1])
    avant = cible.read_text(encoding="utf-8")
    apres, restes = nettoyer(avant)
    if apres != avant:
        cible.write_text(apres, encoding="utf-8")
        print("Formules réparées dans le fichier.")
    print(f"{len(restes)} point(s) à vérifier." if restes else "Aucun problème de formule.")
    for r in restes:
        print("-", r)
