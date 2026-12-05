"""Exporte une fiche Markdown en PDF (tableaux, schémas Mermaid, formules).

Usage : py exporter.py <fichier.md>
Crée <fichier>.pdf à côté. Utilise Microsoft Edge en mode invisible pour l'impression.
Répond une ligne JSON : {"ok": bool, "pdf": chemin, "avertissement": ...}
"""

import html
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

EDGES = [
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
]

CSS = """
@page { size: A4; margin: 16mm 15mm; }
body { font-family: 'Segoe UI', system-ui, sans-serif; font-size: 11pt; line-height: 1.5; color: #14233a; }
h1 { font-size: 20pt; border-bottom: 3px solid #2558a8; padding-bottom: 4px; }
h2 { font-size: 15pt; color: #1f4a8a; margin-top: 1.4em; border-bottom: 1px solid #c5d5e8; }
h3 { font-size: 12.5pt; color: #1f4a8a; }
table { border-collapse: collapse; width: 100%; margin: .8em 0; font-size: 10pt; page-break-inside: avoid; }
th, td { border: 1px solid #a9bdd6; padding: 5px 7px; vertical-align: top; text-align: left; }
th { background: #dbe8f6; }
tr:nth-child(even) td { background: #f4f8fd; }
code { background: #eaf2fb; padding: 1px 4px; border-radius: 3px; font-size: 95%; }
pre { background: #eaf2fb; padding: 8px; border-radius: 4px; overflow-x: auto; }
pre.mermaid { background: none; text-align: center; page-break-inside: avoid; }
blockquote { border-left: 4px solid #2558a8; margin: .8em 0; padding: .3em .9em; background: #f4f8fd; }
.source { color: #4f6079; font-size: 9pt; }
"""

TETE = """<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>{titre}</title><base href="{base}">
<style>{css}</style>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css">
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>
<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js"
  onload="renderMathInElement(document.body,{{delimiters:[{{left:'$$',right:'$$',display:true}},{{left:'$',right:'$',display:false}}]}})"></script>
<script src="https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js"></script>
<script>mermaid.initialize({{startOnLoad:true, theme:'neutral'}});</script>
</head><body>
"""


def md_vers_html(texte: str) -> str:
    import markdown

    # Les blocs ```mermaid deviennent des schémas dessinés.
    blocs = {}

    def garder(m):
        cle = f"MERMAID{len(blocs)}FIN"
        blocs[cle] = f'<pre class="mermaid">{html.escape(m.group(1))}</pre>'
        return f"\n\n{cle}\n\n"

    texte = re.sub(r"```mermaid\s*\n(.*?)```", garder, texte, flags=re.S)
    # Protège les formules $…$ du traitement Markdown (les _ et * dedans).
    maths = {}

    def proteger(m):
        cle = f"MATHS{len(maths)}FIN"
        maths[cle] = html.escape(m.group(0))
        return cle

    texte = re.sub(r"\$\$.+?\$\$|\$[^$\n]+?\$", proteger, texte, flags=re.S)
    corps = markdown.markdown(texte, extensions=["tables", "fenced_code", "sane_lists", "toc"])
    for cle, val in {**blocs, **maths}.items():
        corps = corps.replace(f"<p>{cle}</p>", val).replace(cle, val)
    # Les mentions de source [fichier, p. N] en plus discret.
    corps = re.sub(r"\[(source\s*:)?([^\[\]]+?,\s*(p\.|diapo)\s*[\d\-–, ]+)\]", r'<span class="source">[\2]</span>', corps)
    return corps


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "avertissement": "Donne le chemin d'un fichier .md"}))
        return
    md = Path(sys.argv[1])
    try:
        corps = md_vers_html(md.read_text(encoding="utf-8"))
        page = TETE.format(titre=html.escape(md.stem), css=CSS, base=md.parent.resolve().as_uri() + "/") + corps + "</body></html>"
        edge = next((e for e in EDGES if e.exists()), None)
        if edge is None:
            print(json.dumps({"ok": False, "avertissement": "Microsoft Edge introuvable pour l'export PDF."}))
            return
        pdf = md.with_suffix(".pdf")
        with tempfile.TemporaryDirectory() as tmp:
            page_html = Path(tmp) / "fiche.html"
            page_html.write_text(page, encoding="utf-8")
            subprocess.run(
                [
                    str(edge), "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
                    "--virtual-time-budget=15000", f"--user-data-dir={Path(tmp) / 'profil'}",
                    f"--print-to-pdf={pdf}", page_html.as_uri(),
                ],
                capture_output=True, timeout=120,
            )
        if pdf.exists():
            print(json.dumps({"ok": True, "pdf": str(pdf), "avertissement": None}, ensure_ascii=True))
        else:
            print(json.dumps({"ok": False, "avertissement": "Edge n'a pas produit le PDF."}))
    except Exception as err:
        print(json.dumps({"ok": False, "avertissement": f"{type(err).__name__}: {err}"}, ensure_ascii=True))


if __name__ == "__main__":
    main()
