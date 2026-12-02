"""Vérifie les protections du serveur de l'appli. Lancer : py test_serveur_appli.py"""

import io
import unittest
from pathlib import Path

import serveur_appli


class FausseRequete:
    def __init__(self, hote="127.0.0.1:47321", origine=None):
        self.headers = {"Host": hote, **({"Origin": origine} if origine else {})}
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

    def test_routes_du_pont_non_prises(self):
        self.assertFalse(serveur_appli.traiter(FausseRequete(), "/ouvrir", Path(".")))


if __name__ == "__main__":
    unittest.main()
