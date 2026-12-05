"""Vérifie Gemini sans internet ni vraie clé. Lancer : py test_gemini_appli.py"""

import io
import json
import tempfile
import unittest
from pathlib import Path

import gemini_appli as g


def pdf(n: int, f: Path):
    from pypdf import PdfWriter
    w = PdfWriter()
    for _ in range(n):
        w.add_blank_page(200, 200)
    w.write(str(f))


class Tests(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        import serveur_appli
        self.vrai = (g.CONFIG, g.appel, serveur_appli.SUIVI)
        g.CONFIG = Path(self.t.name) / "gemini.json"
        serveur_appli.SUIVI = Path(self.t.name) / "transcriptions.json"  # jamais le vrai suivi

    def tearDown(self):
        import serveur_appli
        g.CONFIG, g.appel, serveur_appli.SUIVI = self.vrai
        self.t.cleanup()

    def test_modele_par_defaut(self):
        l = sorted(["gemini-2.5-pro", "gemini-3.0-flash-preview", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash-001"], key=g.version, reverse=True)
        self.assertEqual(g.modele_defaut(l), "gemini-2.5-flash")
        self.assertEqual(g.modele_defaut(["gemini-9-pro"]), "gemini-9-pro")

    def test_cle_jamais_rendue(self):
        cle = "AIzaFAUSSECLE_pour_les_tests_1234"
        g.appel = lambda chemin, c, corps=None, timeout=300: {"models": [
            {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-2.5-flash-preview-tts", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/text-embedding-004", "supportedGenerationMethods": ["embedContent"]}]}
        e = g.enregistrer_cle(cle)
        self.assertNotIn(cle, json.dumps(e))
        self.assertEqual((e["fin"], e["modele"], e["modeles"]), ("1234", "gemini-2.5-flash", ["gemini-2.5-flash"]))
        with self.assertRaises(g.ErreurGemini):
            g.enregistrer_cle("pas une clé")
        with self.assertRaises(g.ErreurGemini):
            g.choisir_modele("autre")

    def test_transcription_par_lots_et_reperes(self):
        f = Path(self.t.name) / "m.pdf"
        pdf(6, f)
        appels, attentes = [], []

        def faux(chemin, cle, corps=None, timeout=300):
            appels.append(corps["contents"][0]["parts"][1]["text"])
            if len(appels) == 1:
                raise g.ErreurGemini("429 Resource exhausted")  # trop de demandes à la minute : on réessaie
            if "pages 1 à 4" in appels[-1]:
                return {"candidates": [{"content": {"parts": [{"text": "```markdown\n[[page 1]]\nA\n[[page 2]]\nB\n[[page 4]]\nD {de:1}x{/de} {vers:1}y{/vers}\n```"}]}}]}
            return {"candidates": [{"content": {"parts": [{"text": "E et F sans repères {de:1}z{/de}"}]}}]}
        g.appel = faux
        md = g.transcrire_pdf(f, "k", "gemini-x", "", lambda e: None, attentes.append)
        self.assertEqual(attentes, [20])
        self.assertNotIn("```", md)
        for n in range(1, 7):
            self.assertEqual(md.count(f"[[page {n}]]"), 1, n)
        self.assertLess(md.index("[[page 5]]"), md.index("E et F"))
        self.assertEqual((md.count("{de:1001}"), md.count("{vers:1001}"), md.count("{de:2001}"), md.count("{/de}")), (1, 1, 1, 2))  # flèches uniques par lot

    def test_quota_du_jour(self):
        f = Path(self.t.name) / "m.pdf"
        pdf(1, f)

        def faux(*a, **k):
            raise g.ErreurGemini("429 Quota exceeded for metric: GenerateRequestsPerDay")
        g.appel = faux
        with self.assertRaisesRegex(g.ErreurGemini, "quota gratuit"):
            g.transcrire_pdf(f, "k", "m", "", lambda e: None, lambda s: None)

    def test_routes_serveur(self):
        import serveur_appli
        from test_serveur_appli import FausseRequete
        racine = Path(self.t.name)
        d = racine / "Cours" / "P2" / "Maths" / "Algo"
        (d / "Mes cours" / "_originaux").mkdir(parents=True)
        (d / "secret.pdf").write_bytes(b"%PDF")
        g.ecrire_config({"cle": "AIzaFAUSSECLE_pour_les_tests_9999", "modele": "m", "modeles": ["m"]})
        h = FausseRequete(chemin="/api/gemini")
        serveur_appli.traiter(h, "/api/gemini", racine)
        self.assertNotIn(b"AIzaFAUSSE", h.wfile.getvalue())
        for fichier in ("secret.pdf", "Mes cours/_originaux/../../secret.pdf", "Mes cours/_originaux/absent.pdf"):
            corps = json.dumps({"m": "P2/Maths/Algo", "fichier": fichier}).encode()
            h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", chemin="/api/transcrire", corps=corps)
            serveur_appli.traiter(h, "/api/transcrire", racine)
            self.assertEqual(h.code, 400, fichier)
        # Gemini : sans transcription, il écrit la principale ; la principale de Claude reste, la sienne va à part
        pdf(1, d / "Mes cours" / "_originaux" / "EV.pdf")
        lances, claude = [], []
        vrais = (g.lancer, serveur_appli.transcrire)
        g.lancer = lambda p, sortie, ctx, apres=None: lances.append((sortie.relative_to(d).as_posix(), apres is not None)) or f"g{len(lances)}"
        serveur_appli.transcrire = lambda d_, m, rel, chap, exos, sortie=None: claude.append(sortie and sortie.relative_to(d).as_posix()) or "c1"
        ev = {"m": "P2/Maths/Algo", "fichier": "Mes cours/_originaux/EV.pdf"}
        try:
            self.assertEqual(serveur_appli.transcrire_manuscrit(racine, ev)[0], 200)
            (d / "Mes cours" / "EV.md").write_text("# EV *Transcription d'un cours manuscrit OneNote.*", encoding="utf-8")  # faite par Claude
            self.assertEqual(serveur_appli.transcrire_manuscrit(racine, ev)[0], 200)
            self.assertEqual(serveur_appli.transcrire_manuscrit(racine, {**ev, "moteur": "claude"})[0], 200)  # Claude retranscrit la sienne
        finally:
            g.lancer, serveur_appli.transcrire = vrais
        self.assertEqual(lances, [("Mes cours/EV.md", True), ("Mes cours/_essais/EV (Gemini).md", False)])
        self.assertEqual(claude, [None])
        # suivi : sans tâche vivante (PC éteint, appli relancée), une transcription en cours devient « coupée »
        l = serveur_appli.etat_transcriptions()
        self.assertEqual([(x["moteur"], x["etat"]) for x in l], [("gemini", "coupee")])  # une seule ligne par manuscrit
        h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", chemin="/api/transcriptions", corps=json.dumps({"id": l[0]["id"], "action": "annuler"}).encode())
        serveur_appli.traiter(h, "/api/transcriptions", racine)
        self.assertEqual((h.code, serveur_appli.etat_transcriptions()), (200, []))
        # « Utiliser la version Gemini » : les deux fichiers s'échangent
        (d / "Mes cours" / "_essais" / "EV (Gemini).md").parent.mkdir(exist_ok=True)
        (d / "Mes cours" / "_essais" / "EV (Gemini).md").write_text("# EV *… par Gemini (m) …*", encoding="utf-8")
        vrai_apres = serveur_appli.apres_transcription
        serveur_appli.apres_transcription = lambda md: None
        try:
            self.assertEqual(serveur_appli.garder_version(racine, {**ev, "moteur": "gemini"})[0], 200)
        finally:
            serveur_appli.apres_transcription = vrai_apres
        self.assertEqual(serveur_appli.moteur_de(d / "Mes cours" / "EV.md"), "gemini")
        self.assertEqual(serveur_appli.moteur_de(d / "Mes cours" / "_essais" / "EV (Claude).md"), "claude")
        self.assertFalse((d / "Mes cours" / "_essais" / "EV (Gemini).md").exists())

    def test_cours_et_pdf_de_mes_cours(self):
        import serveur_appli
        import importer
        racine = Path(self.t.name)
        d = racine / "Cours" / "P2" / "Maths" / "Algo"
        (d / "Cours").mkdir(parents=True)
        (d / "Mes cours").mkdir()
        pdf(2, d / "Cours" / "Ch1.pdf")
        lances = []
        vrai = g.lancer
        g.lancer = lambda p, sortie, ctx, apres=None, cours=False: lances.append((sortie.relative_to(d).as_posix(), cours)) or "g1"
        try:
            # cours du prof : sa version Markdown (cachée, dans _extraits) est faite par Gemini
            self.assertEqual(serveur_appli.convertir_cours(racine, {"m": "P2/Maths/Algo", "fichier": "Cours/Ch1.pdf"})[0], 200)
            self.assertEqual(serveur_appli.convertir_cours(racine, {"m": "P2/Maths/Algo", "fichier": "../secret.pdf"})[0], 400)
            self.assertEqual(serveur_appli.etat_transcriptions()[0]["genre"], "cours")
            # un PDF posé directement dans Mes cours passe dans _originaux quand on le transcrit
            pdf(1, d / "Mes cours" / "Notes.pdf")
            (d / "_liens.json").write_text(json.dumps({"documents": {"Mes cours/Notes.pdf": {"chapitre": "c1"}}, "prives": ["Mes cours/Notes.pdf"]}), encoding="utf-8")
            code, rep = serveur_appli.transcrire_manuscrit(racine, {"m": "P2/Maths/Algo", "fichier": "Mes cours/Notes.pdf", "moteur": "gemini"})
        finally:
            g.lancer = vrai
        self.assertEqual((code, rep["fichier"]), (200, "Mes cours/_originaux/Notes.pdf"))
        self.assertEqual(lances, [("Cours/_extraits/Ch1/version_ia.txt", True), ("Mes cours/Notes.md", False)])
        liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
        self.assertEqual((liens["documents"], liens["prives"]), ({"Mes cours/_originaux/Notes.pdf": {"chapitre": "c1"}}, ["Mes cours/_originaux/Notes.pdf"]))
        # l'indexation garde la version de l'IA, même relancée sans elle
        importer.extraire(d / "Cours" / "Ch1.pdf", "[[page 1]]\n$x^2$ propre\n[[page 2]]\nfin")
        importer.extraire(d / "Cours" / "Ch1.pdf")
        texte = "".join(f.read_text(encoding="utf-8") for f in (d / "Cours" / "_extraits" / "Ch1").rglob("*.md"))
        self.assertIn("$x^2$ propre", texte)

    def test_moteur(self):
        self.assertEqual(g.moteur(), "claude")  # pas de clé : Claude
        g.ecrire_config({"cle": "AIzaFAUSSECLE_pour_les_tests_9999", "modele": "m", "modeles": ["m"]})
        self.assertEqual(g.moteur(), "gemini")  # une clé : Gemini par défaut
        self.assertEqual(g.choisir_moteur("claude")["moteur"], "claude")
        with self.assertRaises(g.ErreurGemini):
            g.choisir_moteur("autre")
        g.CONFIG.unlink()
        with self.assertRaises(g.ErreurGemini):
            g.choisir_moteur("gemini")


if __name__ == "__main__":
    unittest.main()
