"""Vérifie ce que Claude a le droit de faire dans l'appli. Lancer : py test_claude_appli.py"""

import unittest

import claude_appli as c

R, S = c.RACINE, c.SCRIPTS


class Permissions(unittest.TestCase):
    def ok(self, outil, entree):
        self.assertIsNone(c.autorise(outil, entree), (outil, entree))

    def non(self, outil, entree):
        self.assertIsNotNone(c.autorise(outil, entree), (outil, entree))

    def test_lecture_seulement_dans_le_dossier_des_cours(self):
        self.ok("Read", {"file_path": str(R / "P2" / "x" / "notes.md")})
        self.ok("Grep", {"pattern": "RSA"})  # sans chemin : le dossier des cours
        self.non("Read", {"file_path": str(R.parent / "Claude_Modes" / "Projets" / "a.md")})  # le mode Projet du mod
        self.non("Read", {"file_path": r"C:\Users\chaig\.ssh\id_rsa"})
        self.non("Read", {"file_path": str(R / ".." / ".." / "secret.txt")})

    def test_ecriture_seulement_dans_le_dossier_des_cours(self):
        self.ok("Write", {"file_path": str(R / "Ingé 1" / "Info" / "IML" / "Fiches" / "f.md")})
        self.ok("Edit", {"file_path": str(R / "a.md")})
        self.non("Write", {"file_path": str(R.parent / "a.md")})
        self.non("Write", {"file_path": str(R / ".." / "a.md")})
        self.non("Edit", {"file_path": r"C:\Windows\win.ini"})
        self.non("Write", {})

    def test_seulement_les_scripts_du_mod(self):
        self.ok("Bash", {"command": f'py "{S / "importer.py"}" extraire "{R / "a.pdf"}"'})
        self.ok("Bash", {"command": f'py "{S / "exporter.py"}" "{R / "a.md"}"'})
        self.ok("PowerShell", {"command": f'py "{S / "exporter.py"}" "{R / "a.md"}"'})
        self.ok("PowerShell", {"command": f'py "{c.LATEX_VERIF}" "{R / "a.md"}"'})  # vérificateur de formules
        self.non("PowerShell", {"command": f'py "{c.LATEX_VERIF}" "{R.parent / "a.md"}"'})
        self.non("PowerShell", {"command": f'py "{c.LATEX_VERIF}" "{R / "a.md"}" x'})
        self.non("PowerShell", {"command": "Get-ChildItem -Recurse C:/Users"})
        self.non("PowerShell", {"command": f'py "{S / "publier_site.py"}" "{R}" x'})
        for mauvais in ("rm -rf C:/", f'py "{S / "importer.py"}" x && del C:\\x', f'py "{S / "importer.py"}" > C:/x',
                        'py C:/autre/script.py', f'powershell -c "{S / "importer.py"}"', f'py "{S / ".." / "evil.py"}"', "py -c \"import os\"",
                        # scripts du mod qui publient, effacent ou déplacent hors de Cours
                        f'py "{S / "publier_site.py"}" "{R}" Revision-Efrei', f'py "{S / "site_revision.py"}" "{R}" C:/Users/chaig/Documents',
                        f'py "{S / "importer.py"}" ranger "{R / "a.pdf"}" C:/Users/chaig',
                        f'py "{S / "importer.py"}" extraire C:/Users/chaig/Documents/a.pdf', f'py "{S / "exporter.py"}" "{R.parent / "a.md"}"',
                        f'cd "{R}" && py "{S / "exporter.py"}" "{R / "a.md"}"'):
            self.non("Bash", {"command": mauvais})

    def test_mode_international(self):
        from unittest import mock
        for anglais, mot in ((False, "Réponds en français"), (True, "Réponds en anglais")):
            with mock.patch.object(c, "en_anglais", return_value=anglais):
                self.assertIn(mot, c.contexte_cours("Crypto", R / "Ingé 1" / "Maths" / "Crypto", [], {}))

    def test_outils_inconnus_refuses(self):
        self.non("WebFetch", {"url": "https://example.com"})
        self.ok("TodoWrite", {"todos": []})


class Couts(unittest.TestCase):
    def test_facteur_appris_par_fenetre_de_5h(self):
        d = {}
        c.ajouter_mesure(d, "chat", 0.10, (1000, 10.0), maintenant=0)  # premier relevé : point de départ, pas encore de facteur
        self.assertIsNone(c.estimer(d, "chat"))
        c.ajouter_mesure(d, "chat", 0.10, (1000, 11.0), maintenant=60)  # +1 point : trop peu (arrondi au %), on attend
        self.assertNotIn("facteurs", d)
        c.ajouter_mesure(d, "transcrire", 0.30, (1000, 14.0), maintenant=120)  # +4 points pour 0,40 $ depuis le départ → 10 % par $
        self.assertEqual(d["facteurs"], [10.0])
        self.assertEqual(c.estimer(d, "transcrire"), 3.0)  # 0,30 $ × 10
        self.assertEqual(c.estimer(d, "chat"), 1.0)
        c.ajouter_mesure(d, "chat", 0.10, (2000, 2.0), maintenant=180)  # nouvelle fenêtre : on repart de zéro, facteur gardé
        self.assertEqual(d["fenetre"], {"reset": 2000, "util": 2.0, "cout": 0, "quand": 180})
        self.assertEqual(d["facteurs"], [10.0])

    def test_releve_trop_ancien_rien_appris(self):
        # Entre deux tâches éloignées, Melvin a pu utiliser Claude ailleurs : +25 points ne viennent pas de l'appli.
        d = c.ajouter_mesure({}, "chat", 0.07, (1000, 17.0), maintenant=0)
        c.ajouter_mesure(d, "chat", 0.15, (1000, 42.0), maintenant=3600)
        self.assertNotIn("facteurs", d)
        self.assertEqual(d["fenetre"]["util"], 42.0)

    def test_sans_releve_le_cout_compte_quand_meme(self):
        d = c.ajouter_mesure({}, "chat", 0.05, (1, 5.0), maintenant=0)
        c.ajouter_mesure(d, "chat", 0.05, None, maintenant=30)
        self.assertAlmostEqual(d["fenetre"]["cout"], 0.05)
        self.assertEqual(len(d["couts"]["chat"]), 2)


class Generer(unittest.TestCase):
    """Les fichiers demandés à Claude ont les noms que site_revision lit (sinon rien ne s'affiche)."""
    D = R / "Ingé 1" / "Maths" / "Crypto"
    CH = [{"cle": "|Lectures2627_S5|3", "titre": "RSA", "texte": "C:/x/ch03.md"}]
    Q = __import__("time").strptime("2026-12-03 14:05:09", "%Y-%m-%d %H:%M:%S")

    def test_noms_de_fichiers(self):
        g = lambda t, **kw: c.consigne_generer(t, self.D, "Ingé 1/Maths/Crypto", self.CH, [], quand=self.Q, **kw)  # noqa: E731
        self.assertIn(str(self.D / "Fiches" / "Fiche - RSA.md"), g("fiche"))
        self.assertIn(str(self.D / "Flashcards" / "RSA.json"), g("cartes"))
        self.assertIn('"chapitre": "|Lectures2627_S5|3"', g("cartes"))
        self.assertIn(str(self.D / "Résumés"), g("resume"))
        self.assertIn(str(self.D / "QCM" / "qcm-20261203-140509.json"), g("qcm", n=5, niveau="Difficile"))
        de = g("de", minutes=45)
        self.assertIn(str(self.D / "DE entraînement" / "DE entraînement - 2026-12-03 14h05.md"), de)
        self.assertIn(str(self.D / "DE entraînement" / "DE entraînement - 2026-12-03 14h05 - corrigé.md"), de)
        self.assertIn("45 minutes", de)

    def test_titres_en_double_ne_s_ecrasent_pas(self):
        ch = [{"cle": "|Cours A|1", "titre": "Document entier", "texte": "a"}, {"cle": "|Cours B|1", "titre": "Document entier", "texte": "b"}]
        t = c.consigne_generer("cartes", self.D, "m", ch, [])
        self.assertIn("Cours A - Document entier.json", t)
        self.assertIn("Cours B - Document entier.json", t)


class CorrectionScannee(unittest.TestCase):
    def test_feuille_scannee_lue_en_image(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            ex = d / "_extraits" / "TD1"
            ex.mkdir(parents=True)
            (ex / "partie-1.md").write_text("## Page 1 [source]\n\n(pas de texte lisible sur cette page : à lire en image)\n", encoding="utf-8")
            self.assertTrue(c.feuille_en_images(d, "TD1.pdf"))
            self.assertIn("Lis ses pages en image", c.consigne_correction(d, "Maths", "TD1.pdf", [], [], []))
            (ex / "partie-1.md").write_text("## Page 1 [source]\n\nUn vrai texte d'exercice assez long.\n", encoding="utf-8")
            self.assertFalse(c.feuille_en_images(d, "TD1.pdf"))
            self.assertIn("Ne lis JAMAIS de PDF", c.consigne_correction(d, "Maths", "TD1.pdf", [], [], []))
            # DE dont seules les questions sont dessinées : page 2 à lire en image, pas la page 1
            (ex / "partie-1.md").write_text("## Page 1 [s]\n\nFeuille de réponse assez longue ici.\n\n## Page 2 [s]\n\n123 - Page 2 / 5\n"
                                            "(pas de texte lisible sur cette page : à lire en image)\n", encoding="utf-8")
            self.assertEqual(c.pages_sans_texte(d, "TD1.pdf"), [2])
            self.assertIn("les pages 2 n'ont pas de texte lisible", c.consigne_correction(d, "Maths", "TD1.pdf", [], [], []))


class Formules(unittest.TestCase):
    def test_noms_et_consigne(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            (d / "Formules").mkdir()
            a = c.sortie_formules(d, "Cours/Chp 1.pdf")
            self.assertEqual(a.name, "Chp 1 - formules.md")
            a.write_text("x", encoding="utf-8")
            self.assertEqual(c.sortie_formules(d, "Cours/Chp 1.pdf").name, "Chp 1 - formules (2).md")
            t1 = c.consigne_formules(d, "Phys", "Cours/Chp 1.pdf", False, [], a)
            for mot in ("Exemple d'utilisation", "unité", "[nom du fichier du cours, p. N]"):
                self.assertIn(mot, t1)
            self.assertIn("utilisées dans les exercices", c.consigne_formules(d, "Phys", "TD1.pdf", True, ["x.md"], a))


if __name__ == "__main__":
    unittest.main()
