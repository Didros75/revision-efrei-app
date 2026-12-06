"""Gemini (Google AI Studio, clé gratuite) : transcription des cours manuscrits, sans toucher à la limite Claude.

La clé est saisie dans Réglages et gardée sur ce PC seulement (%LOCALAPPDATA%\\RevisionEfrei\\gemini.json),
hors OneDrive et hors git. Elle part dans l'en-tête x-goog-api-key, jamais dans une adresse (ni dans le journal).
Le PDF est envoyé par lots de pages ; l'appli écrit elle-même les repères [[page N]] qui synchronisent le défilement.
"""

import base64
import hashlib
import io
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

import claude_appli
import latex_verif

CONFIG = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "RevisionEfrei" / "gemini.json"
API = "https://generativelanguage.googleapis.com/v1beta"
PAGES_PAR_LOT = 4

CONSIGNE = r"""Tu transcris un cours MANUSCRIT (notes d'étudiant écrites à la main, exportées de OneNote en PDF) en Markdown.
Règles strictes :
- Recopie fidèlement ce qui est écrit, dans le même ordre, avec les mêmes titres, définitions, théorèmes, exemples et exercices. N'invente rien, ne résume pas, ne corrige pas le fond.
- Garde exactement les notations de l'auteur (indices, lettres grecques, ordre des termes). Chaque annotation (note de marge, étiquette, flèche et son texte, mot écrit à côté) est recopiée : n'en perds aucune.
- Titres → titres Markdown ; listes → listes ; tableaux → tableaux Markdown ; schémas → refaits simplement (bloc ```mermaid, ou tableau / dessin texte).
- Mises en évidence de l'auteur (à ne JAMAIS ignorer, elles signalent ce qui est important), notées ainsi, sans sauter de ligne à l'intérieur :
  {rouge}…{/rouge}, {bleu}…{/bleu}, {vert}…{/vert}, {orange}…{/orange}, {violet}…{/violet} pour ce qui est écrit dans une autre couleur que le reste (uniquement ces cinq noms) ;
  {entoure}…{/entoure} pour ce qui est entouré ou encadré ;
  {souligne}…{/souligne} pour ce qui est souligné ou surligné ;
  {coeur} devant ce qui est marqué d'un cœur, d'une étoile ou de « par cœur » (à apprendre) ;
  Ces marques marchent autour d'une formule ({rouge}$x^2${/rouge}) comme à l'intérieur : mets-les au plus près de ce qui est mis en évidence. Tout ce qui est entre deux marques tient sur UNE ligne.
  Une flèche qui redescend à la ligne s'écrit simplement ↳ (hors formule).
- """ + latex_verif.CONSIGNE_FLECHES.replace("\n", "\n  ") + r"""
- Accents écrits directement (é, è, à), jamais en commande LaTeX.
- """ + latex_verif.CONSIGNE_FORMULES.replace("\n", "\n  ") + r"""
- Un passage que tu ne peux pas lire avec certitude : *[illisible]*. Un mot deviné : *[mot ?]*. Ne comble jamais un trou avec ce qui « devrait » être écrit.
- Pas de phrase d'introduction ni de conclusion à toi : seulement la transcription."""


CONSIGNE_COURS = r"""Tu convertis un cours TAPÉ (PDF d'un professeur : polycopié, diapos, TD) en Markdown fidèle, pour qu'une IA le relise plus tard sans le PDF.
Règles strictes :
- Recopie tout le texte, dans le même ordre, avec les mêmes titres, définitions, théorèmes, exemples, exercices et numéros. N'invente rien, ne résume pas.
- Tableaux → tableaux Markdown. Code → blocs ```.
- Figures et schémas : une ligne *[figure : ce qu'elle montre, en une phrase]* (ou un tableau / bloc ```mermaid si c'est un graphe simple).
- Accents écrits directement. Ignore les en-têtes et pieds de page répétés (nom de l'école, numéro de page).
- """ + latex_verif.CONSIGNE_FORMULES.replace("\n", "\n  ") + r"""
- Pas de phrase d'introduction ni de conclusion à toi : seulement le contenu."""


class ErreurGemini(Exception):
    pass


class Annulee(Exception):
    """Le bouton « Annuler » a été touché."""


# ---------- clé et modèle ----------
def lire_config() -> dict:
    try:
        c = json.loads(CONFIG.read_text(encoding="utf-8"))
        return c if isinstance(c, dict) else {}
    except (OSError, ValueError):
        return {}


def ecrire_config(c: dict):
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    CONFIG.write_text(json.dumps(c), encoding="utf-8")


def etat() -> dict:
    """Ce que l'interface peut voir : jamais la clé, seulement ses 4 derniers caractères."""
    c = lire_config()
    return {"configuree": bool(c.get("cle")), "fin": (c.get("cle") or "")[-4:], "modele": c.get("modele", ""), "modeles": c.get("modeles", []),
            "moteur": moteur()}


def moteur() -> str:
    """Qui transcrit les manuscrits : Gemini dès qu'une clé est enregistrée (sauf si Réglages dit Claude), sinon Claude."""
    c = lire_config()
    return "gemini" if c.get("cle") and c.get("moteur", "gemini") == "gemini" else "claude"


def choisir_moteur(m: str) -> dict:
    c = lire_config()
    if m not in ("claude", "gemini") or (m == "gemini" and not c.get("cle")):
        raise ErreurGemini("ajoute d'abord ta clé Google AI Studio")
    c["moteur"] = m
    ecrire_config(c)
    return etat()


def appel(chemin: str, cle: str, corps: dict | None = None, timeout: int = 300) -> dict:
    req = urllib.request.Request(f"{API}/{chemin}", data=json.dumps(corps).encode("utf-8") if corps is not None else None,
                                 headers={"x-goog-api-key": cle, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode("utf-8")).get("error", {}).get("message", "")
        except (ValueError, OSError):
            msg = ""
        raise ErreurGemini(f"{e.code} {msg}".strip()) from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ErreurGemini(f"pas de réponse de Google ({e})") from None


def modeles(cle: str) -> list[str]:
    """Les modèles Gemini qui savent générer du texte, pour cette clé (la liste change avec le temps : on ne la fige pas)."""
    l = appel("models?pageSize=200", cle, timeout=30).get("models", [])
    noms = [m["name"].removeprefix("models/") for m in l if "generateContent" in m.get("supportedGenerationMethods", [])]
    return sorted((n for n in noms if n.startswith("gemini") and not re.search(r"tts|image|embedding|live|audio|robotics|computer", n)),
                  key=version, reverse=True)


def version(nom: str) -> tuple:
    v = re.search(r"gemini-(\d+(?:\.\d+)?)", nom)
    return (float(v.group(1)) if v else 0, "preview" not in nom and "exp" not in nom, nom)


def modele_defaut(liste: list[str]) -> str:
    """Le « flash » stable le plus récent (quota gratuit large), sinon le premier."""
    stables = [n for n in liste if "flash" in n and "lite" not in n and "preview" not in n and "exp" not in n and not re.search(r"-\d{3}$", n)]
    return (stables or liste or [""])[0]


def enregistrer_cle(cle: str) -> dict:
    cle = cle.strip()
    if not re.fullmatch(r"[A-Za-z0-9_\-]{20,100}", cle):
        raise ErreurGemini("ça ne ressemble pas à une clé Google AI Studio")
    l = modeles(cle)  # vérifie la clé
    if not l:
        raise ErreurGemini("clé acceptée, mais aucun modèle Gemini disponible")
    ecrire_config({"cle": cle, "modele": modele_defaut(l), "modeles": l})
    return etat()


def choisir_modele(modele: str) -> dict:
    c = lire_config()
    if modele not in c.get("modeles", []):
        raise ErreurGemini("modèle inconnu")
    c["modele"] = modele
    ecrire_config(c)
    return etat()


# ---------- transcription ----------
def lots(pdf: Path) -> list[tuple[int, int, bytes]]:
    """Le PDF coupé en lots de pages : (première page, dernière page, PDF du lot)."""
    from pypdf import PdfReader, PdfWriter
    lecteur = PdfReader(str(pdf))
    n, res = len(lecteur.pages), []
    for debut in range(0, n, PAGES_PAR_LOT):
        w = PdfWriter()
        for p in lecteur.pages[debut:debut + PAGES_PAR_LOT]:
            w.add_page(p)
        b = io.BytesIO()
        w.write(b)
        res.append((debut + 1, min(debut + PAGES_PAR_LOT, n), b.getvalue()))
    return res


def lire_reponse(r: dict) -> str:
    cand = (r.get("candidates") or [{}])[0]
    texte = "".join(p.get("text", "") for p in (cand.get("content") or {}).get("parts", []))
    if not texte.strip():
        raise ErreurGemini(f"réponse vide (raison : {cand.get('finishReason') or r.get('promptFeedback', {}).get('blockReason', '?')})")
    return texte.strip()


def secours(c: dict) -> list[str]:
    """Modèles de rechange (chacun a son propre quota gratuit) : des « flash » stables, les plus récents d'abord, les « lite » en dernier."""
    l = [n for n in c.get("modeles", []) if "flash" in n and n != c.get("modele") and not re.search(r"preview|exp|omni|nano|banana|transcribe|latest|-\d{3}$", n)]
    return sorted(l, key=lambda n: "lite" in n)[:3]


def generer(cle: str, modeles, consigne: str, pdf: bytes, attente=time.sleep, systeme: str = CONSIGNE, info=lambda t: None, annule=lambda: False) -> str:
    """Un lot de pages. `modeles` : liste (le premier d'abord). Quota du jour fini → on passe au suivant, et on le retire de la liste (les lots
    suivants ne le retentent pas). Trop de demandes / panne : une seule nouvelle tentative après 20 s, puis le modèle suivant. Pas de réponse en 90 s : le modèle suivant tout de suite."""
    if isinstance(modeles, str):
        modeles = [modeles]
    corps = {"system_instruction": {"parts": [{"text": systeme}]},
             "contents": [{"role": "user", "parts": [{"inline_data": {"mime_type": "application/pdf", "data": base64.b64encode(pdf).decode()}},
                                                     {"text": consigne}]}],
             "generationConfig": {"temperature": 0}}
    jour, saturees, derniere = [], [], ""
    for rang, modele in enumerate(list(modeles)):
        if rang:
            info(f"Je passe au modèle {modele}.")
        reflexion = "flash" in modele  # recopier n'a pas besoin de « réfléchir » : plus rapide, moins de quota
        essais = 0
        while essais < 2:
            if annule():
                raise Annulee()
            c = dict(corps)
            if reflexion:
                c["generationConfig"] = {"temperature": 0, "thinkingConfig": {"thinkingBudget": 0}}
            try:
                texte = lire_reponse(appel(f"models/{modele}:generateContent", cle, c, timeout=90))
                if modele in modeles:  # celui qui répond passe devant : les lots suivants commencent par lui
                    modeles.remove(modele)
                modeles.insert(0, modele)
                return texte
            except ErreurGemini as e:
                m, bas = str(e), str(e).lower()
                derniere = m
                if m.startswith("400") and "think" in bas and reflexion:
                    reflexion = False  # ce modèle n'accepte pas ce réglage : on le retire et on recommence
                    continue
                if m.startswith("429") and ("perday" in bas or "per day" in bas):
                    jour.append(modele)
                    if modele in modeles:
                        modeles.remove(modele)
                    break
                if m.startswith("pas de réponse"):  # délai dépassé : inutile de réattendre autant sur le même modèle
                    saturees.append(modele)
                    break
                if m.startswith(("429", "500", "503")):
                    essais += 1
                    if essais < 2:
                        info(f"Google est occupé ({modele}) : pause de 20 s puis nouvel essai.")
                        attente(20)
                    else:
                        saturees.append(modele)
                    continue
                raise
    if jour and not saturees:
        raise ErreurGemini(f"quota gratuit de Gemini épuisé pour aujourd'hui ({', '.join(jour)}) : réessaie demain, ajoute un autre modèle dans Réglages, ou active la facturation sur Google AI Studio.")
    raise ErreurGemini(f"Google ne répond pas ou est saturé ({', '.join(saturees + jour)}) : réessaie dans quelques minutes (ce qui est déjà transcrit est gardé). " + derniere[:160])


SYSTEME_VERIF = """Tu vérifies la transcription d'un cours manuscrit en regardant les pages. On te donne les flèches que la transcription prétend avoir vues.
Une flèche = un trait dessiné à la main avec une pointe, qui relie deux éléments. Ne sont PAS des flèches : un chiffre ou une lettre entourée (①, ②), un cadre, un soulignement, une accolade, une étiquette posée à côté d'un résultat, un tiret.
Réponds seulement par un tableau JSON, sans autre texte : [{"n": 1, "vraie": true}, {"n": 2, "vraie": false}]. Dans le doute : false."""


def verifier_fleches(cle, modeles, pdf: bytes, fleches: list, attente, info, annule) -> list[int]:
    """Deuxième regard sur les pages, flèche par flèche (oui / non) : l'IA se trompe moins à vérifier qu'à recopier. Rend les numéros des flèches fausses.
    Réponse illisible ou panne : on garde toutes les flèches (le programme ne devine rien)."""
    if not fleches:
        return []
    liste = "\n".join(f"- n={f['n']} : de « {f['de']} » vers « {f['vers']} »" for f in fleches[:30])
    try:
        brut = generer(cle, modeles, "Flèches à vérifier :\n" + liste, pdf, attente, SYSTEME_VERIF, info, annule)
        reponse = json.loads(re.search(r"\[[\s\S]*\]", brut)[0])
        return [int(x["n"]) for x in reponse if isinstance(x, dict) and x.get("vraie") is False and any(x.get("n") == f["n"] for f in fleches)]
    except Annulee:
        raise
    except (ErreurGemini, ValueError, TypeError, KeyError):
        return []


def nettoyer(texte: str) -> str:
    """Enlève un éventuel bloc ```markdown autour de la réponse."""
    t = re.sub(r"^```(?:markdown|md)?\s*\n", "", texte.strip())
    return re.sub(r"\n```\s*$", "", t)


def fichier_reprise(pdf: Path, systeme: str) -> Path:
    """Où sont gardés les lots déjà transcrits de CE pdf (empreinte du contenu) : une panne en cours de route ne fait pas tout recommencer."""
    h = hashlib.sha1(pdf.read_bytes())
    h.update((systeme + str(PAGES_PAR_LOT)).encode("utf-8"))
    return CONFIG.parent / "gemini-reprise" / (h.hexdigest()[:20] + ".json")


def transcrire_pdf(pdf: Path, cle: str, modele: str, contexte: str, ev, attente=time.sleep, systeme: str = CONSIGNE, rechange=(), utilises=None, annule=lambda: False) -> str:
    morceaux = []
    tous = lots(pdf)
    modeles = [modele] + [x for x in rechange if x != modele]
    reprise = fichier_reprise(pdf, systeme)
    try:
        gardes = json.loads(reprise.read_text(encoding="utf-8"))
        gardes = gardes if isinstance(gardes, dict) else {}
    except (OSError, ValueError):
        gardes = {}
    for vieux in reprise.parent.glob("*.json") if reprise.parent.is_dir() else []:  # rien ne traîne plus d'une semaine
        if time.time() - vieux.stat().st_mtime > 7 * 86400:
            vieux.unlink(missing_ok=True)
    for i, (a, b, donnees) in enumerate(tous, 1):
        if annule():
            raise Annulee()
        ev({"type": "progres", "fait": i - 1, "total": len(tous)})  # barre d'avancement (par lot de pages)
        cle_lot = f"{a}-{b}"
        if isinstance(gardes.get(cle_lot), str):
            t = gardes[cle_lot]
            ev({"type": "texte", "texte": f"Pages {a} à {b} : déjà transcrites, gardées."})
        else:
            consigne = (f"Ces pages sont les pages {a} à {b} du document.\n"
                        f"Commence CHAQUE page par une ligne seule « [[page N]] » (N de {a} à {b}), puis sa transcription.\n"
                        + (f"Pour t'aider à lire (sans le recopier) : texte du cours du prof sur ce chapitre :\n{contexte[:12000]}\n" if contexte else ""))
            info = lambda m: ev({"type": "texte", "texte": m})  # noqa: E731
            t, problemes = latex_verif.nettoyer(nettoyer(generer(cle, modeles, consigne, donnees, attente, systeme, info, annule)))
            if problemes:  # ce que les règles fixes n'ont pas pu réparer : une seule nouvelle demande, avec la liste exacte des erreurs
                info(f"Pages {a} à {b} : {len(problemes)} formule(s) à corriger, je redemande une fois.")
                t2, problemes2 = latex_verif.nettoyer(nettoyer(generer(
                    cle, modeles, consigne + "\nATTENTION : ta réponse précédente contenait ces erreurs de LaTeX : " + " ; ".join(problemes[:8])
                    + ". Transcris de nouveau ces pages en les évitant (LaTeX standard KaTeX seulement).", donnees, attente, systeme, info, annule)))
                if len(problemes2) < len(problemes):
                    t, problemes = t2, problemes2
            if problemes:
                info(f"Pages {a} à {b} : {len(problemes)} formule(s) restent à vérifier ({problemes[0]}).")
            fausses = verifier_fleches(cle, modeles, donnees, latex_verif.liste_fleches(t), attente, info, annule)
            if fausses:
                t = latex_verif.retirer_fleches(t, fausses)
                info(f"Pages {a} à {b} : {len(fausses)} flèche(s) retirée(s) (pas de trait dessiné sur la page).")
            if utilises is not None:
                utilises.add(modeles[0] if modeles else modele)
            gardes[cle_lot] = t
            reprise.parent.mkdir(parents=True, exist_ok=True)
            reprise.write_text(json.dumps(gardes), encoding="utf-8")
        # chaque lot renumérote ses flèches à partir de 1 : on les rend uniques dans le document
        # shortcut: une flèche dont les deux bouts sont dans deux lots différents n'est pas dessinée ; à revoir si ça arrive souvent
        t = re.sub(r"\{(de|vers):(\d+)", lambda x: f"{{{x[1]}:{i * 1000 + int(x[2])}", t)
        for n in range(a, b + 1):  # chaque repère doit y être, sinon le défilement synchronisé se décale
            if not re.search(rf"^\s*\[\[\s*page\s+{n}\s*\]\]\s*$", t, re.M | re.I):
                t = (f"[[page {n}]]\n\n" + t) if n == a else t + f"\n\n[[page {n}]]\n\n*[page non séparée par Gemini : son contenu est peut-être au-dessus]*"
        morceaux.append(t)
    ev({"type": "progres", "fait": len(tous), "total": len(tous)})
    reprise.unlink(missing_ok=True)
    return "\n\n".join(morceaux)


_une_a_la_fois = threading.Lock()  # plusieurs transcriptions en même temps épuisent la limite par minute de l'offre gratuite


def lancer(pdf: Path, sortie: Path, contexte: str, apres=None, cours: bool = False) -> str:
    """Transcrit en arrière-plan (même suivi que les tâches Claude : GET /api/taches/<id>). N'écrit `sortie` qu'à la fin.
    cours=True : un cours tapé du prof, converti en Markdown caché que l'IA relira (au lieu du PDF)."""
    c = lire_config()
    if not c.get("cle"):
        raise ErreurGemini("ajoute d'abord ta clé Google AI Studio dans Réglages")
    tid = uuid.uuid4().hex[:12]
    t = {"id": tid, "action": "transcrire-gemini", "etat": "en-cours", "evenements": [], "texte": "", "session": None, "debut": time.time()}
    claude_appli._taches[tid] = t

    def travail():
        ev = t["evenements"].append
        try:
            if _une_a_la_fois.locked():
                ev({"type": "texte", "texte": "En attente : une autre transcription Gemini passe d'abord."})
            with _une_a_la_fois:
                utilises = set()
                md = transcrire_pdf(pdf, c["cle"], c["modele"], contexte, ev, systeme=CONSIGNE_COURS if cours else CONSIGNE, rechange=secours(c), utilises=utilises, annule=lambda: bool(t.get("annule")))
            entete = (f"# {pdf.stem}\n\n*{"Conversion d'un cours tapé" if cours else "Transcription d'un cours manuscrit OneNote"} par Gemini ({', '.join(sorted(utilises)) or c['modele']}). "
                      f"Source : {pdf.name}. Date : {time.strftime('%d/%m/%Y')}.*\n\n")
            if t.get("annule"):
                raise Annulee()  # annulé pendant le dernier lot : rien n'est écrit
            sortie.parent.mkdir(parents=True, exist_ok=True)
            sortie.write_text(entete + md + "\n", encoding="utf-8")
            if apres:
                ev({"type": "texte", "texte": "Indexation…"})
                apres()
            t["etat"] = "fini"
        except Annulee:
            t["etat"] = "annule"
        except Exception as e:  # noqa: BLE001 — l'erreur est montrée dans l'appli (sans la clé : elle n'est jamais dans un message)
            ev({"type": "erreur", "texte": f"Gemini : {e}"[:400]})
            t["etat"] = "erreur"
        ev({"type": "fin", "etat": t["etat"]})

    threading.Thread(target=travail, daemon=True).start()
    return tid
