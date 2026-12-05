"""Construit le site de révision puis le publie sur GitHub Pages, avec TON compte GitHub (gh déjà connecté).

Usage : py publier_site.py <dossier des cours> <nom du dépôt>
Le site est construit dans <dossier des cours>/_site, qui devient un dépôt git (branche main) relié à
github.com/<toi>/<nom du dépôt>. Les commits sont faits sous ton identité git, sans co-auteur.
Aucune IA : 0 token. Répond une ligne JSON : {"ok": bool, "url": "...", "message": "..."}.
"""

import json
import subprocess
import sys
from pathlib import Path

GH = r"C:\Program Files\GitHub CLI\gh.exe"


def run(args, cwd=None, timeout=300):
    r = subprocess.run(args, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
    return r.returncode == 0, (r.stdout + r.stderr).strip()


def fin(ok, **k):
    print(json.dumps({"ok": ok, **k}, ensure_ascii=True))
    sys.exit(0)


def main():
    if len(sys.argv) < 3:
        fin(False, message="Usage : publier_site.py <dossier des cours> <depot>")
    racine, depot = Path(sys.argv[1]), sys.argv[2].strip()
    site = racine / "_site"

    ok, sortie = run([sys.executable, str(Path(__file__).with_name("site_revision.py")), str(racine), str(site)])
    try:
        bilan = json.loads(sortie.splitlines()[-1])
    except Exception:
        bilan = {"ok": False, "avertissement": sortie[-300:]}
    if not bilan.get("ok"):
        fin(False, message="Construction impossible : " + str(bilan.get("avertissement", "")))

    ok, nom = run(["git", "config", "user.name"], cwd=site)
    if not ok or not nom:
        fin(False, message='Git ne connaît pas ton nom : tape git config --global user.name "Ton nom" dans un terminal.')
    ok, compte = run([GH, "api", "user", "--jq", ".login"])
    if not ok or not compte:
        fin(False, message="GitHub n'est pas connecté : mode Projet, « Me connecter à GitHub », puis réessaie.")

    if not (site / ".git").exists():
        run(["git", "init"], cwd=site)
    # Un seul commit à chaque publication (branche orpheline) : un document devenu privé ne reste pas dans l'historique publié.
    run(["git", "checkout", "--orphan", "publication"], cwd=site)
    run(["git", "add", "-A"], cwd=site)
    ok, s = run(["git", "commit", "-m", "Mise à jour des révisions"], cwd=site)
    if not ok:
        fin(False, message="Commit impossible : " + s[-250:])
    run(["git", "branch", "-D", "main"], cwd=site)
    run(["git", "branch", "-m", "main"], cwd=site)

    existe, _ = run([GH, "repo", "view", f"{compte}/{depot}", "--json", "name"])
    if not existe:
        ok, s = run([GH, "repo", "create", depot, "--public", "--source", str(site), "--remote", "origin", "--push"], cwd=site)
        if not ok:
            fin(False, message="Création du dépôt impossible : " + s[-250:])
    else:
        adresse = f"https://github.com/{compte}/{depot}.git"
        a_remote, _ = run(["git", "remote", "get-url", "origin"], cwd=site)
        run(["git", "remote", "set-url" if a_remote else "add", "origin", adresse], cwd=site)
        ok, s = run(["git", "push", "-u", "origin", "main", "--force"], cwd=site)
        if not ok:
            fin(False, message="Envoi impossible : " + s[-250:])

    # Active GitHub Pages sur la branche main (sans erreur si c'est déjà fait).
    run([GH, "api", "-X", "POST", f"repos/{compte}/{depot}/pages", "-f", "source[branch]=main", "-f", "source[path]=/"])
    ok, url = run([GH, "api", f"repos/{compte}/{depot}/pages", "--jq", ".html_url"])
    url = url if ok and url.startswith("http") else f"https://{compte.lower()}.github.io/{depot}/"
    fin(True, url=url, message=(
        f"{bilan.get('fiches', 0)} fiches, {bilan.get('cartes', 0)} cartes, {bilan.get('resumes', 0)} résumés, "
        f"{bilan.get('exercices', 0)} exercices"
    ))


if __name__ == "__main__":
    main()
