"""Publie le site de révision pour le téléphone, avec TON compte GitHub (gh déjà connecté).

Usage : py publier_site.py <dossier des cours> <nom du dépôt du site>
Deux dépôts, deux contenus :
- le site public (GitHub Pages, <compte>/<nom du dépôt>) n'a que l'INTERFACE : aucun cours, aucune fiche, aucun PDF ;
- les cours (data.json + files/) et la clé Gemini (cle-ia.json) vont dans la branche « cours » du dépôt PRIVÉ <compte>/mystudies-boite, le même qui
  reçoit les événements du téléphone (branche main, jamais touchée ici). Le téléphone les lit avec son jeton (QR code).
Les commits sont faits sous ton identité git, sans co-auteur. Aucune IA : 0 token.
Répond une ligne JSON : {"ok": bool, "url": "...", "message": "..."}.
"""

import base64
import json
import os
import shutil
import stat
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import site_revision  # noqa: E402

GH = r"C:\Program Files\GitHub CLI\gh.exe"
BASE = os.environ.get("MYSTUDIES_GITHUB", "https://github.com")  # remplacé dans les tests par des dépôts locaux
ATELIER = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "RevisionEfrei"  # hors du dossier des cours : OneDrive verrouille les suppressions
PRIVE = ATELIER / "site-prive"
PUBLIC = ATELIER / "site-public"
BOITE = "mystudies-boite"
BRANCHE = "cours"
AUTORISES = {"data.json", "cle-ia.json", "files", ".gitignore"}  # tout ce qui peut aller dans le dépôt privé


def run(args, cwd=None, timeout=300, entree=None):
    try:
        r = subprocess.run(args, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout, input=entree)
    except subprocess.TimeoutExpired:
        return False, f"délai dépassé ({timeout} s)"
    return r.returncode == 0, (r.stdout + r.stderr).strip()


def fin(ok, **k):
    print(json.dumps({"ok": ok, **k}, ensure_ascii=True))
    sys.exit(0)


def _ecriture(fonction, chemin, _):
    os.chmod(chemin, stat.S_IWRITE)  # fichier en lecture seule : on lève la protection et on réessaie
    fonction(chemin)


def effacer(f: Path):
    shutil.rmtree(f, onerror=_ecriture) if f.is_dir() else (os.chmod(f, stat.S_IWRITE), f.unlink())


def ecrire_cle_ia(prive: Path, config: Path):
    """La clé Gemini du PC, dans le dépôt PRIVÉ seulement (le téléphone la lit avec son jeton, pour les questions de dernière minute). Sans clé : le fichier disparaît."""
    cible = prive / "cle-ia.json"
    try:
        cle = str(json.loads(config.read_text(encoding="utf-8")).get("cle") or "").strip()
    except (OSError, ValueError, AttributeError):
        cle = ""
    if cle:
        cible.write_text(json.dumps({"cle": cle}), encoding="utf-8")
    else:
        cible.unlink(missing_ok=True)


def construire_public(site: Path, version: str):
    """Le site public refait de zéro avec l'interface seule : rien d'ancien (cours, PDF) ne peut y rester."""
    site.mkdir(parents=True, exist_ok=True)
    for f in site.iterdir():
        if f.name != ".git":
            effacer(f)
    site_revision.ecrire_interface(site, version)
    (site / "data.js").write_text("window.SITE_PRIVE = true;\n", encoding="utf-8")  # dit à l'interface d'aller chercher les cours dans le dépôt privé


def verifier_public(site: Path):
    """Garde-fou avant l'envoi : le site public ne contient aucun cours. Lève ValueError sinon."""
    if (site / "files").exists() or (site / "data.json").exists() or (site / "cle-ia.json").exists():
        raise ValueError("des cours sont dans le site public")
    marqueur = (site / "data.js").read_text(encoding="utf-8") if (site / "data.js").exists() else ""
    if "matieres" in marqueur or len(marqueur) > 200:
        raise ValueError("data.js contient des données")


def commit_unique(d: Path, message: str, interdit, lancer=run) -> tuple[bool, str]:
    """Un seul commit, sans historique, de tout le dossier d. Vérifie le COMMIT (pas seulement le dossier) : `interdit(chemin)` ne doit
    rien trouver dedans, et il ne doit y avoir qu'un commit. Sans ça, un `git add` raté republierait l'ancien contenu."""
    if not (d / ".git").exists():
        lancer(["git", "init"], cwd=d)
    if lancer(["git", "rev-parse", "--verify", "HEAD"], cwd=d)[0]:  # déjà des commits : on repart d'une branche vide
        lancer(["git", "branch", "-D", "publication"], cwd=d)
        ok, s = lancer(["git", "checkout", "--orphan", "publication"], cwd=d)
        if not ok:
            return False, "Git n'a pas pu repartir de zéro : " + s[-200:]
    ok, s = lancer(["git", "add", "-A"], cwd=d)
    if not ok:
        return False, "git add impossible (un fichier est-il ouvert ou verrouillé ?) : " + s[-200:]
    ok, fichiers = lancer(["git", "ls-files", "-z"], cwd=d)
    if not ok or any(interdit(l) for l in fichiers.split("\0") if l):
        return False, "fichier inattendu dans ce qui allait être envoyé"
    ok, s = lancer(["git", "commit", "-m", message], cwd=d)
    if not ok:
        return False, "Commit impossible : " + s[-250:]
    ok, n = lancer(["git", "rev-list", "--count", "HEAD"], cwd=d)
    if not ok or n.strip() != "1":
        return False, "l'historique n'est pas vide : rien n'est envoyé"
    return True, ""


def interdit_prive(chemin: str) -> bool:
    return chemin.split("/")[0] not in AUTORISES


def interdit_public(chemin: str) -> bool:
    return chemin.split("/")[0] == "files" or chemin in ("data.json", "cle-ia.json")


def pousser_prive(prive: Path, adresse: str, lancer=run) -> tuple[bool, str]:
    """data.json + files/ dans la branche « cours » de `adresse`, rien d'autre. La branche main (les événements) n'est jamais touchée."""
    for f in prive.iterdir():
        if f.name not in AUTORISES and f.name != ".git":
            effacer(f)
    ok, s = commit_unique(prive, "Mise à jour des cours", interdit_prive, lancer)
    if not ok:
        return False, s
    lancer(["git", "branch", "-D", BRANCHE], cwd=prive)
    lancer(["git", "branch", "-m", BRANCHE], cwd=prive)
    for essai in range(4):  # « cannot lock ref » : GitHub traitait encore un envoi précédent ; on attend et on réessaie
        ok, s = lancer(["git", "push", adresse, f"{BRANCHE}:refs/heads/{BRANCHE}", "--force"], cwd=prive, timeout=900)
        if ok or "cannot lock ref" not in s or essai == 3:
            break
        time.sleep(5 * (essai + 1))
    return ok, "" if ok else "Envoi des cours impossible : " + s[-250:]


def preparer_boite(compte: str) -> str:
    """Le dépôt privé existe, est bien privé, et a une branche principale (les événements y vivent). Rend '' si tout va bien, sinon l'erreur."""
    boite = f"{compte}/{BOITE}"
    existe, _ = run([GH, "repo", "view", boite, "--json", "name"])
    if not existe:
        ok, s = run([GH, "repo", "create", BOITE, "--private"])
        if not ok:
            return "Création du dépôt privé impossible : " + s[-250:]
    ok, prive = run([GH, "api", f"repos/{boite}", "--jq", ".private"])
    if not ok or prive.strip() != "true":
        return f"{boite} n'est pas privé : les cours ne sont pas envoyés"  # jamais de cours dans un dépôt public
    ok, _ = run([GH, "api", f"repos/{boite}/branches/main", "--jq", ".name"])
    if not ok:  # dépôt vide : sans branche principale, la première branche poussée deviendrait celle des événements
        ok, s = run([GH, "api", "-X", "PUT", f"repos/{boite}/contents/LISEZMOI.md", "-f", "message=Boîte MyStudies",
                     "-f", "content=" + base64.b64encode("Dépôt privé de MyStudies : événements du téléphone (main) et cours (branche cours).\n".encode()).decode()])
        if not ok:
            return "Dépôt privé pas prêt : " + s[-250:]
    return ""


def main():
    if len(sys.argv) < 3:
        fin(False, message="Usage : publier_site.py <dossier des cours> <depot>")
    racine, depot = Path(sys.argv[1]), sys.argv[2].strip()
    site = PUBLIC
    ancien = racine / "_site" / "files"  # ancienne version du site (dans OneDrive) : seulement lue, pour réutiliser les PDF déjà convertis

    ok, nom = run(["git", "config", "user.name"])
    if not ok or not nom:
        fin(False, message='Git ne connaît pas ton nom : tape git config --global user.name "Ton nom" dans un terminal.')
    ok, compte = run([GH, "api", "user", "--jq", ".login"])
    if not ok or not compte:
        fin(False, message="GitHub n'est pas connecté : mode Projet, « Me connecter à GitHub », puis réessaie.")

    # 1. Les cours, dans un dossier à part (hors OneDrive).
    PRIVE.mkdir(parents=True, exist_ok=True)
    if ancien.is_dir() and not (PRIVE / "files").exists():  # première fois : les PDF déjà convertis (dates gardées) ne le sont pas deux fois
        shutil.copytree(ancien, PRIVE / "files")
    ok, sortie = run([sys.executable, str(Path(site_revision.__file__)), str(racine), str(PRIVE), "prive"], timeout=800)
    try:
        bilan = json.loads(sortie.splitlines()[-1])
    except Exception:
        bilan = {"ok": False, "avertissement": sortie[-300:]}
    if not bilan.get("ok"):
        fin(False, message="Construction impossible : " + str(bilan.get("avertissement", "")))

    ecrire_cle_ia(PRIVE, ATELIER / "gemini.json")
    # 2. Le dépôt privé : les cours (branche cours). Avant le site public : si ça échoue, l'ancien site reste tel quel.
    erreur = preparer_boite(compte)
    if erreur:
        fin(False, message=erreur)
    ok, message = pousser_prive(PRIVE, f"{BASE}/{compte}/{BOITE}.git")
    if not ok:
        fin(False, message=message)

    # 3. Le site public : l'interface seulement.
    construire_public(site, bilan["version"])
    try:
        verifier_public(site)
    except ValueError as e:
        fin(False, message=f"Site public pas envoyé : {e}")
    ok, s = commit_unique(site, "Mise à jour de l'interface", interdit_public)
    if not ok:
        fin(False, message="Site public pas envoyé : " + s)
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
        f"{bilan.get('exercices', 0)} exercices, envoyés dans ton dépôt privé"
    ))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001 — l'appli doit toujours recevoir une vraie raison, jamais « erreur inconnue »
        fin(False, message=f"{type(e).__name__}: {e}"[:300])
