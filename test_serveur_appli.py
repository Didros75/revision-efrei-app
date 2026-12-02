"""Vérifie les protections du serveur de l'appli. Lancer : py test_serveur_appli.py"""

import io
import unittest
from pathlib import Path

import serveur_appli


class FausseRequete:
    def __init__(self, hote="127.0.0.1:47321", origine=None, methode="GET", corps=b"", chemin=""):
        self.headers = {"Host": hote, **({"Origin": origine} if origine else {}), "Content-Length": str(len(corps))}
        self.command, self.path, self.rfile = methode, chemin, io.BytesIO(corps)
        self.wfile = io.BytesIO()
        self.code = None

    def send_response(self, code):
        self.code = code

    def send_header(self, *_):
        pass

    def end_headers(self):
        pass


def code(chemin, **kw):
    h = FausseRequete(**kw)
    assert serveur_appli.traiter(h, chemin, Path("."))
    return h.code


class Tests(unittest.TestCase):
    def test_appli_servie(self):
        self.assertEqual(code("/app/"), 200)
        self.assertEqual(code("/app"), 301)

    def test_pas_de_sortie_du_dossier(self):
        for chemin in ("/app/../serveur_appli.py", "/app/files/../../serveur_appli.py", "/app/..%2fserveur_appli.py", "/files/../../../Windows/win.ini", "/files/C:/Windows/win.ini"):
            self.assertEqual(code(chemin), 404, chemin)

    def test_autres_sites_refuses(self):
        self.assertEqual(code("/app/", hote="evil.com:47321"), 403)
        self.assertEqual(code("/api/donnees", origine="https://evil.com"), 403)
        self.assertEqual(code("/app/", origine="null"), 403)

    def test_enregistrer_chapitres(self):
        import json, tempfile
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Cours" / "Ingé 1" / "Maths" / "Crypto"
            d.mkdir(parents=True)
            (d / "_liens.json").write_text(json.dumps({"documents": {"Mes cours/n.pdf": {"chapitre": "auto:1", "exercices": []}}}), encoding="utf-8")

            def poster(m, corps, origine="http://127.0.0.1:47321"):
                h = FausseRequete(origine=origine, methode="POST", corps=json.dumps(corps).encode(), chemin="/api/chapitres?m=" + m)
                serveur_appli.traiter(h, "/api/chapitres", racine)
                return h.code

            ok = {"chapitres": [{"id": "auto:2", "titre": " Chapitres 1 et 2 ", "parties": ["|a|1", "|b|1"]}], "fusions": {"auto:1": "auto:2"}}
            self.assertEqual(poster("Ingé 1/Maths/Crypto", ok), 200)
            liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["chapitres"][0]["titre"], "Chapitres 1 et 2")
            self.assertEqual(liens["documents"]["Mes cours/n.pdf"]["chapitre"], "auto:2")  # la note a suivi la fusion
            self.assertEqual(poster("Ingé 1/Maths/../../..", ok), 400)
            self.assertEqual(poster("Ingé 1/Maths/Crypto", {"chapitres": [{"id": "x", "titre": "", "parties": []}]}), 400)
            self.assertEqual(poster("Ingé 1/Maths/Crypto", ok, origine=None), 403)
            self.assertEqual(poster("Ingé 1/Maths/Crypto", ok, origine="https://evil.com"), 403)
            (d / "_liens.json").write_text("{abîmé", encoding="utf-8")
            self.assertEqual(poster("Ingé 1/Maths/Crypto", ok), 409)
            self.assertEqual((d / "_liens.json").read_text(encoding="utf-8"), "{abîmé")  # jamais écrasé

    def test_routes_du_pont_non_prises(self):
        self.assertFalse(serveur_appli.traiter(FausseRequete(), "/ouvrir", Path(".")))


if __name__ == "__main__":
    unittest.main()
