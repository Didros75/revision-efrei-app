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


class Doublons(unittest.TestCase):
    def test_noms_proches_caches_mais_pas_les_numeros(self):
        connus = {s.base("LAC Chapter 2-sept 2026"), s.base("LAC-Chapter 5(1)"), s.base("Chp 1")}
        self.assertTrue(s.proche("LAC Chapter 2-sept 2026 (1)", connus))  # téléchargé deux fois
        self.assertTrue(s.proche("LAC Chapter 2-sept 2026 - Copie", connus))
        self.assertTrue(s.proche("LAC-Chapter 5", connus))
        self.assertTrue(s.proche("LAC Chapter 2 - sept 2026", connus))  # presque pareil
        self.assertFalse(s.proche("Chp 2", connus))  # un autre chapitre, pas un doublon
        self.assertFalse(s.proche("LAC Chapter 3-sept 2026", connus) and s.base("LAC Chapter 3-sept 2026") == s.base("LAC Chapter 2-sept 2026"))
        self.assertFalse(s.proche("Page sans titre", {s.base("Page sans titre")}))  # titre générique : on ne peut pas savoir

    def test_tri_et_doublons_entre_trouves(self):
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "À ranger"
            d.mkdir()
            import os, time
            for i, nom in enumerate(["IML TD3.pdf", "IML TD3 (1).pdf", "IML cours 9.pdf"]):
                (d / nom).write_bytes(b"%PDF")
                os.utime(d / nom, (time.time() + 1000 - 100 * i,) * 2)
            vrai, s.lister_onenote = s.lister_onenote, lambda: []
            vrai_tel, s.TELECHARGEMENTS = s.TELECHARGEMENTS, racine / "absent"
            try:
                l = s.suggestions(racine, MATIERES, {})
            finally:
                s.lister_onenote, s.TELECHARGEMENTS = vrai, vrai_tel
            self.assertEqual([x["titre"] for x in l], ["IML TD3", "IML cours 9"])  # le plus récent d'abord, le doublon en moins

    def test_telechargement_tout_juste_arrive(self):
        with tempfile.TemporaryDirectory() as t:
            import os, time
            from unittest import mock
            racine, tel = Path(t), Path(t) / "tel"
            tel.mkdir()
            for nom in ("IML vieux.pdf", "Rapport sans rapport.pdf", "Arithmetic notes.pdf"):
                (tel / nom).write_bytes(b"%PDF")
            os.utime(tel / "Arithmetic notes.pdf", (1e9, 1e9))  # vieux fichier, copié à l'instant
            ages = {"IML vieux.pdf": 30, "Rapport sans rapport.pdf": 8, "Arithmetic notes.pdf": 0}
            vraie = s.arrivee
            if os.name == "nt":  # la date de création n'existe pas partout
                self.assertLess(time.time() - vraie(tel / "Arithmetic notes.pdf"), 60)
            with mock.patch.object(s, "lister_onenote", lambda: []), mock.patch.object(s, "TELECHARGEMENTS", tel), \
                    mock.patch.object(s, "arrivee", lambda p: time.time() - ages[p.name] * 86400):
                l = s.suggestions(racine, MATIERES, {})
            # Le nouveau d'abord, même sans matière reconnue ; l'inconnu de plus d'une semaine n'est pas proposé.
            self.assertEqual([(x["titre"], x["matiere"]) for x in l], [("Arithmetic notes", ""), ("IML vieux", "Ingé 1/Informatique/IML")])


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
