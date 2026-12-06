import unittest

import latex_verif


class TestLatexVerif(unittest.TestCase):
    def test_katex_connu(self):
        c = latex_verif.commandes()
        self.assertIn("frac", c)
        self.assertIn("underbrace", c)
        self.assertNotIn("rotatebox", c)

    def test_rotatebox_avec_dollars_imbriques(self):
        # le cas réel : les « $ » intérieurs coupaient la formule en deux
        md = r"$\begin{matrix} \rotatebox[origin=c]{-90}{$\rightarrow$} & \rotatebox[origin=c]{-90}{$\rightarrow$} \\ \text{coef} & \text{var} \end{matrix}$"
        res, pb = latex_verif.nettoyer(md)
        self.assertEqual(pb, [])
        self.assertNotIn("rotatebox", res)
        self.assertEqual(res.count("$"), 2)
        self.assertEqual(res.count(r"\rightarrow"), 2)

    def test_commandes_inventees_remplacees(self):
        res, pb = latex_verif.nettoyer(r"$a \hspace{1cm} b \vspace{2mm} \includegraphics{x.png}$ et $\rotatebox{180}{\Lsh}$")
        self.assertEqual(pb, [])
        self.assertIn(r"\quad", res)
        self.assertNotIn("hspace", res)
        self.assertNotIn("includegraphics", res)
        self.assertIn(r"\text{↳}", res)

    def test_marque_orpheline_retiree(self):
        res, pb = latex_verif.nettoyer(r"avec $\begin{matrix} {rouge}x_3 & x_4 \end{matrix}$ et {bleu}ok{/bleu} puis {/vert} fin")
        self.assertNotIn("{rouge}", res)
        self.assertNotIn("{/vert}", res)
        self.assertIn("{bleu}ok{/bleu}", res)

    def test_structure_fermee_et_signalee(self):
        res, pb = latex_verif.nettoyer(r"$\frac{1}{2 + \left( x$ et $\begin{pmatrix} 1 & 2 \\ 3 & 4$")
        self.assertIn(r"\right.", res)
        self.assertIn(r"\end{pmatrix}", res)
        self.assertTrue(any("accolade" in p for p in pb))
        self.assertTrue(any("\\begin{pmatrix}" in p for p in pb))
        self.assertTrue(all(p.startswith("ligne 1") for p in pb))

    def test_commande_inconnue_signalee(self):
        _, pb = latex_verif.nettoyer("ok\n\n" + r"$\frac{1}{2} + \inventee{3}$")
        self.assertEqual(len(pb), 1)
        self.assertIn(r"\inventee", pb[0])
        self.assertIn("ligne 3", pb[0])

    def test_code_et_formules_correctes_intacts(self):
        md = "```latex\n$\\rotatebox{1}{x}$ {rouge}\n```\n\nVoici `\\vspace{1}` et $\\left\\{ \\frac{1}{2} \\right\\}$ et $$\\sum_{i=1}^{n} a_i$$\n"
        res, pb = latex_verif.nettoyer(md)
        self.assertEqual(res, md)
        self.assertEqual(pb, [])

    def test_idempotent(self):
        md = r"$\begin{cases} {rouge}x{/rouge} = 1 \\ y = 2 \end{cases}$ $\underbrace{t}_{\text{homogène}} \overset{x_2}{1}$"
        une, _ = latex_verif.nettoyer(md)
        deux, pb = latex_verif.nettoyer(une)
        self.assertEqual((une, pb), (md, []))
        self.assertEqual(deux, md)


if __name__ == "__main__":
    unittest.main()
