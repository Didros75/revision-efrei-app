"""Vérifie l'association des cours trouvés (OneNote, À ranger, Téléchargements) aux matières. Lancer : py test_sources_appli.py"""

import tempfile
import unittest
from pathlib import Path

import sources_appli as s

MATIERES = [
    {"nom": "LAC", "chemin": "Ingé 1/Autre/LAC", "cours": [{"titre": "LAC Chapter 2-sept 2026"}], "mesCours": [], "exercices": [], "fiches": []},
    {"nom": "IML", "chemin": "Ingé 1/Informatique/IML", "cours": [{"titre": "CX016-2.5-3-IML - 2 - Introduction to Machine Learning"}],
     "mesCours": [], "exercices": [], "fiches": []},
    {"nom": "Crypto", "chemin": "Ingé 1/Maths/Crypto", "cours": [{"titre": "Lectures2627_S5"}], "mesCours": [], "exercices": [], "fiches": []},
    {"nom": "Algèbre linéaire", "chemin": "P2/Maths/Algèbre linéaire", "cours": [],
     "mesCours": [{"titre": "Espaces vectoriels"}], "exercices": [], "fiches": []},
]


class Associer(unittest.TestCase):
    def test_noms_reels_onenote(self):
        self.assertEqual(s.associer("crypto", MATIERES), "Ingé 1/Maths/Crypto")
        self.assertEqual(s.associer("Algèbre Linéaire", MATIERES), "P2/Maths/Algèbre linéaire")
        self.assertEqual(s.associer("MachineLearning", MATIERES), "Ingé 1/Informatique/IML")  # par les titres des cours
        self.assertEqual(s.associer("Networks_Protocols", MATIERES), "")

    def test_nom_court_mot_entier(self):
        self.assertEqual(s.associer("LAC chapter 8 - Food", MATIERES), "Ingé 1/Autre/LAC")
        self.assertEqual(s.associer("Place de la Bastille", MATIERES), "")  # « lac » dans « place » : non
        self.assertEqual(s.associer("CX016-2.5-3-IML - 13 - PCA", MATIERES), "Ingé 1/Informatique/IML")

    def test_deja_ajoute(self):
        t = s.titres_existants(MATIERES)
        self.assertIn(s.cle("Espaces vectoriels"), t)
        self.assertIn(s.cle("lac chapter 2 - sept 2026"), t)


class Fichiers(unittest.TestCase):
    def test_seulement_un_nom_dans_le_bon_dossier(self):
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            (racine / "À ranger").mkdir()
            (racine / "À ranger" / "cours.pdf").write_bytes(b"%PDF")
            (racine / "secret.pdf").write_bytes(b"%PDF")
            self.assertIsNotNone(s.fichier_source(racine, "a-ranger", "cours.pdf"))
            for mauvais in ("../secret.pdf", "..\\secret.pdf", "C:/Windows/win.ini", "..", "absent.pdf"):
                self.assertIsNone(s.fichier_source(racine, "a-ranger", mauvais), mauvais)
            self.assertIsNone(s.fichier_source(racine, "ailleurs", "cours.pdf"))

    def test_identifiant_onenote_verifie(self):
        with self.assertRaises(ValueError):
            s.exporter_onenote('x" ; Remove-Item C:\\ ; "')


if __name__ == "__main__":
    unittest.main()
