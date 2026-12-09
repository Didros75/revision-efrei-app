import unittest

import traduction


class TestTraduction(unittest.TestCase):
    def test_morceaux_ne_coupent_pas_un_bloc(self):
        bloc = "```py\nx = 1\n\ny = 2\n```\n"
        texte = "\n\n".join(["Para " + "a" * 2000] * 4) + "\n\n" + bloc + "\n" + "$$\na\n\nb\n$$\n"
        res = traduction.morceaux(texte)
        self.assertTrue(len(res) >= 2)
        self.assertEqual("".join(res).replace("\n", ""), texte.replace("\n", ""))  # rien de perdu
        self.assertTrue(any("x = 1\n\ny = 2" in r for r in res))  # le bloc de code reste entier
        self.assertTrue(any("a\n\nb" in r for r in res))  # la formule $$ aussi

    def test_langue_refusee(self):
        with self.assertRaises(ValueError):
            traduction.traduire("bonjour", "de")

    def test_consigne_garde_les_marques(self):
        s = traduction.SYSTEME.format(langue="English")
        for x in ("{rouge}", "{de:N}", "[[page N]]", "vector space"):
            self.assertIn(x, s)


if __name__ == "__main__":
    unittest.main()
