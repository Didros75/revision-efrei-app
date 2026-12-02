"""Claude dans l'appli : chat mode Cours et tâches (transcription…), sans fenêtre, avec le compte Claude de Melvin.

Une tâche tourne dans un fil à part ; l'interface lit son avancement (GET /api/taches/<id>?depuis=N).
Règles (CLAUDE.md) : Claude lit tout Claude_Modes, écrit seulement dans Claude_Modes/Cours, ne lance que les scripts du mod.
Coût : la part de la limite 5 h utilisée est mesurée avant/après chaque tâche (RateLimitEvent) et gardée dans
Claude_Modes/_mesures-appli.json, pour afficher « ≈ N % de la limite 5 h » avant les actions coûteuses.
"""

import json
import re
import shlex
import statistics
import threading
import time
import uuid
from pathlib import Path

RACINE = Path.home() / "OneDrive" / "Documents" / "Claude_Modes"
SCRIPTS = Path.home() / ".claude" / "mods" / "modes-cours-projet" / "scripts"
OUTILS_LECTURE = {"Read", "Glob", "Grep", "LS"}
OUTILS_ECRITURE = {"Write", "Edit", "MultiEdit", "NotebookEdit"}
OUTILS_LIBRES = {"TodoWrite", "Task", "Agent"}

_taches: dict[str, dict] = {}
_verrou = threading.Lock()


# ---------- sécurité : ce que Claude a le droit de faire ----------
def dans(chemin: str, dossier: Path) -> bool:
    try:
        p = Path(chemin)
        p = (RACINE / p if not p.is_absolute() else p).resolve()
        return p.is_relative_to(dossier.resolve())
    except (OSError, ValueError):
        return False


def autorise(outil: str, entree: dict) -> str | None:
    """None si permis, sinon la raison du refus (renvoyée à Claude)."""
    if outil in OUTILS_LIBRES:
        return None
    if outil in OUTILS_LECTURE:
        chemin = entree.get("file_path") or entree.get("path") or str(RACINE)
        return None if dans(chemin, RACINE) else "Lecture permise seulement dans Claude_Modes."
    if outil in OUTILS_ECRITURE:
        chemin = entree.get("file_path") or entree.get("notebook_path") or ""
        return None if chemin and dans(chemin, RACINE / "Cours") else "Écriture permise seulement dans Claude_Modes/Cours."
    if outil in ("Bash", "PowerShell"):  # Claude utilise PowerShell sous Windows : mêmes deux commandes permises
        cmd = str(entree.get("command", ""))
        if re.search(r"[;&|<>`$\n]", cmd):
            return "Une seule commande, sans enchaînement ni redirection."
        try:
            mots = shlex.split(cmd, posix=False)
        except ValueError:
            return "Commande illisible."
        mots = [m.strip('"') for m in mots]
        # Seulement les deux commandes dont l'appli a besoin, sur des fichiers de Cours (pas publier_site, site_revision, ranger… :
        # ils publient, déplacent ou effacent ailleurs).
        script = Path(mots[1]).resolve() if len(mots) >= 2 and mots[0] in ("py", "python") else None
        if script == (SCRIPTS / "exporter.py").resolve() and len(mots) == 3 and dans(mots[2], RACINE / "Cours"):
            return None
        if script == (SCRIPTS / "importer.py").resolve() and len(mots) == 4 and mots[2] == "extraire" and dans(mots[3], RACINE / "Cours"):
            return None
        return (f"Seules ces commandes sont permises, sans « cd » ni « && » : py \"{SCRIPTS / 'exporter.py'}\" \"<fichier .md dans Cours>\" "
                f"et py \"{SCRIPTS / 'importer.py'}\" extraire \"<fichier dans Cours>\".")
    return f"Outil « {outil} » non permis dans l'appli."


# ---------- mesures de coût (part de la limite 5 h) ----------
FICHIER_MESURES = RACINE / "_mesures-appli.json"


def lire_mesures() -> dict:
    try:
        d = json.loads(FICHIER_MESURES.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def ajouter_mesure(d: dict, action: str, cout_usd: float, releve: tuple | None, maintenant: float | None = None) -> dict:
    """Garde le coût exact ($) des 10 dernières tâches par action, et apprend combien de % de la limite 5 h vaut 1 $.
    releve = (resetsAt, utilisation 5 h en %) lu à la fin de la tâche, ou None.
    shortcut: la limite 5 h compte tout le compte (Claude Code, l'app…) ; on n'apprend que sur des relevés à moins de 10 min
    d'écart et à +3 points au moins, ce qui limite sans supprimer l'erreur. À revoir si l'estimation dérive."""
    maintenant = time.time() if maintenant is None else maintenant
    couts = d.setdefault("couts", {})
    couts[action] = (couts.get(action, []) + [round(cout_usd, 4)])[-10:]
    f = d.get("fenetre")
    recent = f is not None and maintenant - f.get("quand", 0) <= 600
    if releve:
        reset, util = releve
        if recent and f.get("reset") == reset:
            f["cout"] = f.get("cout", 0) + cout_usd
            if util - f["util"] >= 3 and f["cout"] > 0:  # la limite est arrondie au % : on attend 3 points pour un facteur fiable
                d["facteurs"] = (d.get("facteurs", []) + [round((util - f["util"]) / f["cout"], 2)])[-10:]
                d["fenetre"] = {"reset": reset, "util": util, "cout": 0, "quand": maintenant}
        else:  # trop ancien ou nouvelle fenêtre de 5 h : on repart de ce relevé
            d["fenetre"] = {"reset": reset, "util": util, "cout": 0, "quand": maintenant}
    elif recent:
        f["cout"] = f.get("cout", 0) + cout_usd
    return d


def noter_mesure(action: str, cout_usd: float, releve: tuple | None):
    with _verrou:
        d = ajouter_mesure(lire_mesures(), action, cout_usd, releve)
        FICHIER_MESURES.write_text(json.dumps(d), encoding="utf-8")


def estimer(d: dict, action: str) -> float | None:
    couts, facteurs = (d.get("couts") or {}).get(action), d.get("facteurs")
    return round(statistics.median(couts) * statistics.median(facteurs), 1) if couts and facteurs else None


def estimation(action: str) -> float | None:
    """« ≈ N % de la limite 5 h » d'après les mesures réelles, ou None tant qu'il n'y en a pas assez."""
    return estimer(lire_mesures(), action)


# ---------- contexte mode Cours ----------
def nom_extrait(stem: str) -> str:
    return stem.strip().rstrip(". ") or "document"


def texte_du_chapitre(dossier_matiere: Path, cle: str) -> str:
    """« dossier|document|n » → chemin du texte extrait de ce chapitre (comme le mod)."""
    d, stem, n = (cle.split("|") + ["", "", ""])[:3]
    base = (dossier_matiere / d if d else dossier_matiere) / "_extraits" / nom_extrait(stem)
    try:
        chaps = json.loads((base / "chapitres.json").read_text(encoding="utf-8")).get("chapitres", [])
        c = next(c for c in chaps if str(c.get("n")) == n)
        return str(base / c["fichier"])
    except (OSError, ValueError, StopIteration, KeyError):
        return ""


def contexte_cours(matiere: str, dossier_matiere: Path, cles: list[str], titres: dict) -> str:
    lignes = [f"[Mode COURS — matière « {matiere} », dossier {dossier_matiere}, mémoire {dossier_matiere / 'notes.md'}.",
              f"Données de l'utilisateur dans {RACINE}. Réponds en français, phrases simples.]"]
    if cles:
        lignes.append("PÉRIMÈTRE = les chapitres cochés (ce que Melvin veut travailler maintenant) :")
        for c in cles:
            t = texte_du_chapitre(dossier_matiere, c)
            lignes.append(f"- « {titres.get(c, c)} »" + (f" — texte du cours : {t}" if t else ""))
    else:
        lignes.append("Aucun chapitre coché : si la question porte sur le cours, demande lequel, ou cherche dans les dossiers _extraits de la matière.")
    lignes.append("Avant de répondre à une question de cours : lis la fiche du chapitre si elle existe (dossier Fiches), puis les pages utiles du texte du cours. "
                  "Base ta réponse sur ces documents, cite [fichier, p. N] ; marque « complément hors cours » ce qui n'y est pas. "
                  "Les exercices et DE servent d'exemples et d'entraînement, pas de source de cours.")
    lignes.append(f"Tu peux lire tout {RACINE}, écrire seulement dans {RACINE / 'Cours'}, et lancer seulement les scripts de {SCRIPTS} avec py.")
    return "\n".join(lignes)


def consigne_transcription(dossier_matiere: Path, relatif: str, chapitre_titre: str, chapitre_texte: str, exos: list[str]) -> str:
    """Mêmes règles que le mod (register.tsx, transcrireManuscrit), sans la publication du site (étape 9)."""
    pdf = dossier_matiere / relatif
    md = dossier_matiere / "Mes cours" / (Path(relatif).stem + ".md")
    return (
        f"Ce document est un cours MANUSCRIT, écrit à la main dans OneNote puis exporté en PDF : {pdf}.\n"
        f"Fais-en une transcription claire et FIDÈLE dans {md}.\n"
        + (f"Il correspond au chapitre « {chapitre_titre} »" + (f" du cours du prof (texte : {chapitre_texte})" if chapitre_texte else "") + " : sers-t'en pour comprendre ce qui est écrit.\n" if chapitre_titre else "")
        + (f"Il traite des exercices de : {', '.join(str(dossier_matiere / e) for e in exos)} (lis-les pour savoir quel exercice est corrigé).\n" if exos else "")
        + "Méthode : regarde les pages avec l'outil Read (paramètre pages, 20 pages au plus par lecture) pour voir l'écriture ; si le document est long, un sous-agent (outil Agent) par lot de pages, puis assemble.\n"
        "Règles :\n"
        "- au DÉBUT de chaque page du manuscrit, une ligne seule « [[page N]] » (N = numéro de page du PDF) : l'appli s'en sert pour faire défiler le manuscrit et la transcription ensemble ;\n"
        "- recopie ce qui est écrit, dans le même ordre, avec les mêmes titres, définitions, exemples et exercices : n'invente rien, ne résume pas ;\n"
        "- tableaux → tableaux Markdown ; schémas et figures → refaits de façon similaire (bloc mermaid, ou tableau / dessin texte si mermaid ne convient pas) ; formules en LaTeX ($…$ et $$…$$) ;\n"
        "- quand le passage reprend clairement une diapo ou une page du cours du prof, ajoute la référence « [nom du fichier du cours, p. N] » ; "
        "quand c'est la correction d'un exercice, cite l'énoncé « [nom du fichier d'exercices, p. N] » : dans l'appli, ces références ouvrent le document à côté ;\n"
        f"- pour un passage difficile à lire, appuie-toi sur le cours lié et les autres cours de la matière (dossiers _extraits de {dossier_matiere}) ; "
        "quand tu complètes ou devines, signale-le en italique entre crochets : *[complété d'après <cours>, p. N]* ; un passage vraiment illisible : *[illisible]* ;\n"
        "- en haut : « Transcription d'un cours manuscrit OneNote », la source et la date.\n"
        f"Ensuite : exporte en PDF avec py \"{SCRIPTS / 'exporter.py'}\" \"{md}\", puis indexe-le comme un cours avec py \"{SCRIPTS / 'importer.py'}\" extraire \"{md.with_suffix('.pdf')}\".\n"
        "Pour finir : seulement le nombre de pages transcrites, et les passages complétés ou illisibles."
    )


# ---------- conversations (fichiers : la seule source de vérité) ----------
def dossier_conversations(dossier_matiere: Path) -> Path:
    return dossier_matiere / "_conversations"


def lire_conversation(dossier_matiere: Path, cid: str) -> dict | None:
    if not re.fullmatch(r"[a-z0-9-]{6,40}", cid or ""):
        return None
    try:
        return json.loads((dossier_conversations(dossier_matiere) / f"{cid}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def ecrire_conversation(dossier_matiere: Path, conv: dict):
    d = dossier_conversations(dossier_matiere)
    d.mkdir(exist_ok=True)
    tmp = d / f"{conv['id']}.json.tmp"
    tmp.write_text(json.dumps(conv, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(d / f"{conv['id']}.json")


def lister_conversations(dossier_matiere: Path) -> list[dict]:
    l = []
    for f in sorted(dossier_conversations(dossier_matiere).glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:50]:
        try:
            c = json.loads(f.read_text(encoding="utf-8"))
            l.append({"id": c["id"], "titre": c.get("titre", ""), "maj": c.get("maj", 0), "messages": len(c.get("messages", []))})
        except (OSError, ValueError, KeyError):
            continue
    return l


# ---------- tâches ----------
def resume_outil(nom: str, entree: dict) -> str:
    chemin = entree.get("file_path") or entree.get("path") or entree.get("pattern") or entree.get("command") or entree.get("description") or ""
    verbe = {"Read": "Lit", "Glob": "Cherche", "Grep": "Cherche", "Write": "Écrit", "Edit": "Modifie", "Bash": "Lance", "Task": "Sous-tâche", "Agent": "Sous-tâche", "TodoWrite": "Plan"}.get(nom, nom)
    return f"{verbe} {Path(str(chemin)).name if nom in OUTILS_LECTURE | OUTILS_ECRITURE else str(chemin)[:120]}".strip()


def lancer(action: str, prompt: str, contexte: str, cwd: Path, session: str | None, fin=None) -> str:
    """Démarre une tâche Claude en arrière-plan ; renvoie son id. fin(tache) est appelé à la fin (ex. enregistrer la conversation)."""
    tid = uuid.uuid4().hex[:12]
    t = {"id": tid, "action": action, "etat": "en-cours", "evenements": [], "texte": "", "session": session, "debut": time.time()}
    _taches[tid] = t
    threading.Thread(target=_executer, args=(t, prompt, contexte, cwd, fin), daemon=True).start()
    return tid


def _executer(t: dict, prompt: str, contexte: str, cwd: Path, fin):
    import anyio
    from claude_agent_sdk import (AssistantMessage, ClaudeAgentOptions, ClaudeSDKClient, HookMatcher, RateLimitEvent,
                                  ResultMessage, TextBlock, ToolUseBlock)

    ev = t["evenements"].append
    releve: list = []  # (resetsAt, % de la limite 5 h), relevé envoyé par Claude Code (un par tâche)
    cout_usd: list[float] = []

    # Chaque appel d'outil passe ici (hook PreToolUse), même ceux que Claude Code jugerait « sans risque » tout seul.
    async def controle(entree, _id, _ctx):
        outil, params = entree.get("tool_name", ""), entree.get("tool_input") or {}
        refus = autorise(outil, params)
        if refus:
            ev({"type": "refus", "texte": f"{outil} refusé : {refus}"})
        return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny" if refus else "allow",
                                       **({"permissionDecisionReason": refus} if refus else {})}}

    async def principal():
        options = ClaudeAgentOptions(
            cwd=str(cwd), resume=t["session"], setting_sources=[],
            hooks={"PreToolUse": [HookMatcher(matcher=None, hooks=[controle], on_failure="block")]},
            system_prompt={"type": "preset", "preset": "claude_code", "append": contexte},
            disallowed_tools=["WebSearch", "WebFetch"],
            # Sans le mod modes-cours-projet : ses règles (mode Projet…) bloquent les lectures ; l'appli a les siennes (controle).
            env={"CLAUDE_CODE_PLUGIN_DIRS": "", "CLAUDE_CODE_PLUGIN_DIR_WATCH": ""},
            max_buffer_size=64 * 1024 * 1024,  # pages de manuscrit lues en images : messages de plusieurs Mo
        )
        async with ClaudeSDKClient(options=options) as client:
            await client.query(prompt)
            async for m in client.receive_response():
                if isinstance(m, AssistantMessage):
                    if m.error == "authentication_failed" or any(isinstance(b, TextBlock) and "Not logged in" in b.text for b in m.content):
                        raise PermissionError("pas connecté")
                    for b in m.content:
                        if isinstance(b, TextBlock) and b.text.strip():
                            t["texte"] += ("\n\n" if t["texte"] else "") + b.text
                            ev({"type": "texte", "texte": b.text})
                        elif isinstance(b, ToolUseBlock):
                            ev({"type": "outil", "texte": resume_outil(b.name, b.input)})
                elif isinstance(m, RateLimitEvent):
                    cinq = ((m.rate_limit_info.raw or {}).get("unifiedWindows") or {}).get("five_hour") or {}
                    if cinq.get("utilization") is not None:
                        releve[:] = [(cinq.get("resetsAt"), float(cinq["utilization"]) * 100)]
                elif isinstance(m, ResultMessage):
                    t["session"] = m.session_id
                    cout_usd.append(m.total_cost_usd or 0.0)
                    if m.is_error:
                        raise RuntimeError(m.result or (m.errors or ["erreur inconnue"])[0])

    etat = "fini"
    try:
        anyio.run(principal)
    except PermissionError:
        etat = "pas-connecte"
        ev({"type": "erreur", "texte": "Claude n'est pas connecté à ton compte dans l'appli. Clique « Me connecter à Claude »."})
    except Exception as e:  # noqa: BLE001 — l'erreur est montrée telle quelle dans l'appli
        etat = "erreur"
        ev({"type": "erreur", "texte": f"{type(e).__name__}: {e}"[:500]})
    if cout_usd and cout_usd[0] > 0:
        if etat == "fini":
            noter_mesure(t["action"], cout_usd[0], releve[0] if releve else None)
        f = lire_mesures().get("facteurs")
        if f:
            t["cout"] = round(cout_usd[0] * statistics.median(f), 1)
    if releve:
        t["limite"] = round(releve[0][1])
    if fin:
        try:
            fin(t)
        except Exception as e:  # noqa: BLE001
            ev({"type": "erreur", "texte": f"Pas enregistré : {e}"})
    ev({"type": "fin", "etat": etat, "cout": t.get("cout"), "limite": t.get("limite")})
    t["etat"] = etat  # en dernier : l'appli arrête de lire l'avancement quand l'état n'est plus « en-cours »


def etat_tache(tid: str, depuis: int) -> dict | None:
    t = _taches.get(tid)
    if not t:
        return None
    return {"etat": t["etat"], "evenements": t["evenements"][depuis:], "n": len(t["evenements"])}
