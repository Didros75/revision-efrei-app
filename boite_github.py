"""Boîte aux lettres GitHub : le téléphone y dépose des événements (evenements/<id>.json), même PC éteint.
Le serveur du PC la relève toutes les 5 minutes avec `gh` (déjà connecté), range chaque événement, puis efface le fichier.
Un même id remplace au lieu de doubler : si l'effacement rate, le relevé suivant ne crée pas de doublon.
Dans l'autre sens, le PC dépose la liste de tous les événements (evenements.json) et les matières du semestre actuel
(matieres.json) dès qu'elles changent : le téléphone les lit.
"""

import base64
import json
import shutil
import subprocess
import threading
import time
from pathlib import Path

import serveur_appli

BOITE = ""  # <compte GitHub connecté>/mystudies-boite, posé par demarrer()
DOSSIER = "evenements"
PAUSE = 300


def trouver_gh() -> str | None:
    gh = shutil.which("gh") or r"C:\Program Files\GitHub CLI\gh.exe"
    return gh if Path(gh).exists() else None


def gh_api(gh: str, *args, entree: str | None = None) -> tuple[int, str]:
    r = subprocess.run([gh, "api", *args], input=entree, capture_output=True, text=True, encoding="utf-8", timeout=60,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return r.returncode, r.stdout


def noter(racine: Path, texte: str):
    try:
        with open(racine / "_journal-appli.txt", "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} boîte GitHub : {texte}\n")
    except OSError:
        pass


def relever(racine: Path, api) -> int:
    """Range les événements de la boîte. `api(*args) -> (code, stdout)` (remplacé dans les tests). Rend le nombre rangé."""
    code, sortie = api(f"repos/{BOITE}/contents/{DOSSIER}")
    if code != 0:
        return 0  # dossier absent (boîte vide), pas de réseau, ou gh déconnecté : on réessaiera
    ranges = 0
    for f in json.loads(sortie):
        if not (isinstance(f, dict) and f.get("type") == "file" and str(f.get("name", "")).endswith(".json")):
            continue
        chemin, sha = f["path"], f["sha"]
        if f.get("size", 0) > 5000:
            c = None
        else:
            code, sortie = api(f"repos/{BOITE}/contents/{chemin}")
            if code != 0:
                continue
            try:
                c = json.loads(base64.b64decode(json.loads(sortie)["content"]).decode("utf-8"))
            except (ValueError, KeyError, TypeError):
                c = None
        if isinstance(c, dict):
            c.pop("supprimer", None)  # le téléphone ne fait qu'ajouter
            statut, rep = serveur_appli.enregistrer_evenement(racine, c)
        else:
            statut, rep = 400, {"erreur": "fichier illisible"}
        if statut == 409:
            continue  # _echeances.json illisible : on garde le fichier pour plus tard
        if statut != 200:
            noter(racine, f"{chemin} refusé ({rep.get('erreur')}) : effacé de la boîte")
        else:
            ranges += 1
        api("-X", "DELETE", f"repos/{BOITE}/contents/{chemin}", "-f", "message=rangé par le PC", "-f", f"sha={sha}")
    return ranges


def deposer(api, etat: dict, nom: str, valeur) -> bool:
    """Met <nom> à jour dans la boîte s'il a changé. Rend True si un envoi a été fait."""
    contenu = json.dumps(valeur, ensure_ascii=False, indent=1)
    if contenu == etat.get(nom):
        return False
    code, sortie = api(f"repos/{BOITE}/contents/{nom}")
    corps = {"message": f"{nom} (PC)", "content": base64.b64encode(contenu.encode("utf-8")).decode()}
    if code == 0:
        f = json.loads(sortie)
        if base64.b64decode(f.get("content", "")).decode("utf-8") == contenu:
            etat[nom] = contenu
            return False
        corps["sha"] = f["sha"]
    code, _ = api("-X", "PUT", f"repos/{BOITE}/contents/{nom}", "--input", "-", entree=json.dumps(corps))
    if code == 0:
        etat[nom] = contenu
    return code == 0


def deposer_listes(racine: Path, api, etat: dict):
    """evenements.json (le calendrier) et matieres.json (les matières du semestre actuel, pour le + du téléphone)."""
    deposer(api, etat, "evenements.json", serveur_appli.liste_evenements(racine))
    deposer(api, etat, "matieres.json", serveur_appli.matieres_du_semestre(racine))


reveil = threading.Event()  # mis par le serveur après un changement d'événement : envoi tout de suite


def demarrer(racine: Path):
    gh = trouver_gh()
    if not gh:
        return
    serveur_appli.apres_evenement = reveil.set

    def boucle():
        global BOITE
        etat = {}
        while True:
            try:
                api = lambda *a, entree=None: gh_api(gh, *a, entree=entree)  # noqa: E731
                if not BOITE:  # dans la boucle : au démarrage de Windows, le réseau n'est souvent pas encore là
                    code, login = api("user", "--jq", ".login")
                    if code == 0 and login.strip():
                        BOITE = login.strip() + "/mystudies-boite"
                if BOITE:
                    relever(racine, api)
                    deposer_listes(racine, api, etat)
            except Exception as e:  # noqa: BLE001 — le relevé ne doit jamais s'arrêter pour de bon
                noter(racine, f"{type(e).__name__}: {e}")
            reveil.wait(PAUSE)
            reveil.clear()

    threading.Thread(target=boucle, daemon=True, name="boite-github").start()
