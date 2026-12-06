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
ENVIRONNEMENTS = {"array", "darray", "subarray", "matrix", "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "smallmatrix", "cases", "dcases", "rcases", "drcases",
                  "aligned", "alignedat", "align", "alignat", "gathered", "gather", "equation", "split", "CD", "eqnarray", "multline", "flalign"}  # ceux de KaTeX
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


CONSIGNE_FLECHES = r"""Flèches dessinées à la main :
- Entre deux éléments précis (mot, formule, morceau de formule), droite, courbe ou en diagonale, dans n'importe quel sens : {de:N}départ{/de} … {vers:N}arrivée{/vers}. Texte écrit sur la flèche : {de:N: texte}départ{/de}. L'appli dessine la flèche.
- N = 1, 2, 3… : un numéro par flèche, jamais réutilisé ; le départ et l'arrivée sont sur la même page. Plusieurs flèches qui partent du même élément : une paire de numéros par flèche, départs imbriqués ({de:1}{de:2}élément{/de}{/de}). Flèche vers une note de marge : la note est entourée de {vers:N}…{/vers}.
- Une flèche dessinée n'est JAMAIS écrite comme un symbole (\swarrow, \searrow, \nearrow, \nwarrow, ↙ ↘ ↗ ↖, → seul) : sans {de}/{vers} elle ne pointe nulle part. Un → qui fait partie du texte (« donc → … ») s'écrit →.
- Une flèche entre deux lignes entières, sans cible plus précise : une ligne seule {fleche} (ou {fleche: texte}).
- Une flèche = un TRAIT dessiné avec une POINTE. Ne sont PAS des flèches : un chiffre ou une lettre entourée, un cadre, un soulignement, une accolade, un tiret, une étiquette posée à côté d'un résultat. Un chiffre entouré d'un cercle s'écrit ①, ②, ③ (caractères Unicode, ① + ② pour une somme), un résultat encadré {entoure}…{/entoure}. Dans le doute : pas de flèche (une flèche inventée est pire qu'une flèche oubliée)."""

_FLECHE = re.compile(r"\{(de|vers):(\d+)(?::[^{}]*)?\}|\{/(de|vers)\}")


def _fleches(md: str, notes: list) -> str:
    """Flèches {de:N}…{/de} → {vers:N}…{/vers} : chaque départ est relié à l'arrivée du même numéro la plus proche (même page ou page voisine), puis
    tout est renuméroté 1, 2, 3… Une flèche sans partenaire, ou un numéro réutilisé loin de là (qui ferait traverser la page), est retiré et signalé."""
    piles, spans, retirer = {"de": [], "vers": []}, {"de": [], "vers": []}, []
    for m in _FLECHE.finditer(md):
        if m[1]:
            piles[m[1]].append(m)
        elif piles[m[3]]:
            spans[m[3]].append((m, piles[m[3]].pop(), m))
        else:
            retirer.append(m)
    for k in piles:
        retirer += piles[k]  # ouvertures jamais fermées
    libres = sorted(spans["vers"], key=lambda s: s[1].start())
    paires = []
    for _, o, c in sorted(spans["de"], key=lambda s: s[1].start()):
        proches = [v for v in libres if v[1][2] == o[2] and abs(v[1].start() - o.start()) <= 4000
                   and len(re.findall(r"\[\[\s*page", md[min(o.start(), v[1].start()):max(o.start(), v[1].start())], re.I)) <= 1]
        if proches:
            v = min(proches, key=lambda s: abs(s[1].start() - o.start()))
            libres.remove(v)
            paires.append(((o, c), (v[1], v[2])))
        else:
            notes.append(("", f"flèche {{de:{o[2]}}} sans arrivée {{vers:{o[2]}}} proche : retirée"))
            retirer += [o, c]
    for _, o, c in libres:
        notes.append(("", f"flèche {{vers:{o[2]}}} sans départ {{de:{o[2]}}} proche : retirée"))
        retirer += [o, c]
    sub = {m.start(): "" for m in retirer}  # par position dans le texte
    for k, (d, v) in enumerate(sorted(paires, key=lambda p: p[0][0].start()), 1):
        for m in (d[0], v[0]):
            sub[m.start()] = re.sub(r"^\{(de|vers):\d+", lambda x: "{" + x[1] + ":" + str(k), m[0])
    sortie, pos = [], 0
    for m in _FLECHE.finditer(md):
        sortie.append(md[pos:m.start()])
        sortie.append(sub.get(m.start(), m[0]))
        pos = m.end()
    return "".join(sortie) + md[pos:]


def _spans(md: str) -> list:
    """Les marques de flèche fermées : [(sorte, n, ouverture, fermeture)] (ouvertures / fermetures = objets re.Match)."""
    piles, res = {"de": [], "vers": []}, []
    for m in _FLECHE.finditer(md):
        if m[1]:
            piles[m[1]].append(m)
        elif piles[m[3]]:
            o = piles[m[3]].pop()
            res.append((m[3], o[2], o, m))
    return res


def liste_fleches(md: str) -> list[dict]:
    """Les flèches d'un texte déjà nettoyé : [{n, de, vers}] (texte du départ et de l'arrivée), pour que l'IA vérifie chacune sur la page."""
    sp = _spans(md)
    arrivees = {n: md[o.end():c.start()] for k, n, o, c in sp if k == "vers"}
    return [{"n": int(n), "de": md[o.end():c.start()].strip()[:80], "vers": arrivees[n].strip()[:80]} for k, n, o, c in sp if k == "de" and n in arrivees]


def retirer_fleches(md: str, numeros) -> str:
    """Retire les marques des flèches `numeros` (le texte qu'elles entouraient reste)."""
    voulus = {str(n) for n in numeros}
    coupes = sorted([(m.start(), m.end()) for k, n, o, c in _spans(md) if n in voulus for m in (o, c)], reverse=True)
    for a, b in coupes:
        md = md[:a] + md[b:]
    return md


def _math_dans_text(tex: str) -> str:
    """\\text{car L_3 \\leftarrow L_3} : du calcul écrit dans \\text{} (KaTeX refuse « _ » en mode texte) → les mots de calcul sortent du \\text{}."""
    out, i = [], 0
    for m in re.finditer(r"\\text\{", tex):
        if m.start() < i:
            continue
        prof, j = 1, m.end()
        while j < len(tex) and prof:
            prof += {"{": 1, "}": -1}.get(tex[j], 0) if tex[j - 1] != "\\" else 0
            j += 1
        if prof:
            continue
        contenu = tex[m.end():j - 1]
        if not re.search(r"[_^]|\\(?!textcolor|textbf|textit|emph|text\b)[A-Za-z]+", contenu):
            continue
        mots = re.findall(r"\\textcolor\{[^{}]*\}\{[^{}]*\}|\{(?:rouge|bleu|vert|orange|violet|couleur|entoure|souligne)\}[\s\S]*?\{/(?:rouge|bleu|vert|orange|violet|couleur|entoure|souligne)\}|\S+", contenu)
        calcul = [bool(re.search(r"[_^]|\\(?!textcolor|textbf|textit|emph|text\b)[A-Za-z]+", w)) for w in mots]
        for k, w in enumerate(mots):  # « - », « = » entre deux mots de calcul : du calcul aussi
            if not calcul[k] and re.fullmatch(r"[-+=]", w) and 0 < k < len(mots) - 1 and calcul[k - 1] and calcul[k + 1]:
                calcul[k] = True
        morceaux, k = [], 0
        while k < len(mots):
            g = [mots[k]]
            while k + len(g) < len(mots) and calcul[k + len(g)] == calcul[k]:
                g.append(mots[k + len(g)])
            morceaux.append(" ".join(g) if calcul[k] else "\\text{" + " ".join(g) + "}")
            k += len(g)
        out.append((m.start(), j, " ".join(morceaux)))
        i = j
    for a, b, nouveau in reversed(out):
        tex = tex[:a] + nouveau + tex[b:]
    return tex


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
    # \begin{l} … \end{l} : l'IA a confondu l'alignement de \begin{array}{l} avec le nom de l'environnement
    t = re.sub(r"\\begin\{([lcr]{1,6})\}", r"\\begin{array}{\1}", t)
    t = re.sub(r"\\end\{[lcr]{1,6}\}", r"\\end{array}", t)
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
    tex = _math_dans_text(tex)
    notes: list = []
    tex = _equilibrer(tex, notes)
    for env in sorted({e for e in re.findall(r"\\begin\{([^{}]*)\}", tex) if e.rstrip("*") not in ENVIRONNEMENTS}):
        notes.append(f"environnement inconnu de KaTeX : {env}")
    if re.search(r"\\(?:swarrow|searrow|nearrow|nwarrow)(?![A-Za-z])", tex):
        notes.append("flèche écrite comme un symbole : utiliser {de:N}…{/de} {vers:N}…{/vers}")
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
    res = _fleches("".join(morceaux), brut)
    for m in re.finditer(r"[↙↘↗↖]", re.sub(r"```[\s\S]*?```|`[^`\n]+`", "", res)):  # (hors code)
        brut.append((res[max(0, m.start() - 15):m.start() + 1] if m.start() < len(res) else "", "flèche écrite comme un symbole : utiliser {de:N}…{/de} {vers:N}…{/vers}"))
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
