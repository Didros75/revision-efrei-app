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
        self.vrai = (g.CONFIG, g.appel)
        g.CONFIG = Path(self.t.name) / "gemini.json"

    def tearDown(self):
        g.CONFIG, g.appel = self.vrai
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
                return {"candidates": [{"content": {"parts": [{"text": "```markdown\n[[page 1]]\nA\n[[page 2]]\nB\n[[page 4]]\nD\n```"}]}}]}
            return {"candidates": [{"content": {"parts": [{"text": "E et F sans repères"}]}}]}
        g.appel = faux
        md = g.transcrire_pdf(f, "k", "gemini-x", "", lambda e: None, attentes.append)
        self.assertEqual(attentes, [20])
        self.assertNotIn("```", md)
        for n in range(1, 7):
            self.assertEqual(md.count(f"[[page {n}]]"), 1, n)
        self.assertLess(md.index("[[page 5]]"), md.index("E et F"))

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
        # Gemini : sans transcription, il écrit la principale ; s'il y en a une, la sienne va à part (essai)
        pdf(1, d / "Mes cours" / "_originaux" / "EV.pdf")
        lances = []
        vrai = g.lancer
        g.lancer = lambda p, sortie, ctx, apres=None: lances.append((sortie.relative_to(d).as_posix(), apres is not None)) or "t"
        try:
            for _ in range(2):
                c, r = serveur_appli.transcrire_manuscrit(racine, {"m": "P2/Maths/Algo", "fichier": "Mes cours/_originaux/EV.pdf"})
                self.assertEqual(c, 200)
                (d / "Mes cours" / "EV.md").write_text("# EV", encoding="utf-8")
            c, r = serveur_appli.transcrire_manuscrit(racine, {"m": "P2/Maths/Algo", "fichier": "Mes cours/_originaux/EV.pdf", "moteur": "claude"})
            self.assertEqual(c, 400)  # Claude ne réécrit pas une transcription existante
        finally:
            g.lancer = vrai
        self.assertEqual(lances, [("Mes cours/EV.md", True), ("Mes cours/_essais/EV (Gemini).md", False)])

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
