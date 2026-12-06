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

    def test_fleches_numeros_reutilises_et_orphelines(self):
        # le cas réel : « {de:1} » page 4 prenait l'arrivée « {vers:1} » de la page 1, et la flèche traversait toute la fiche
        md = ("[[page 1]]\n{vers:1}chiffre{/vers}\n[[page 2]]\n[[page 3]]\n[[page 4]]\n{de:1: texte}a{/de} puis {vers:1}b{/vers}\n"
              "{de:7}seul{/de} et {vers:9}autre{/vers}\n")
        res, pb = latex_verif.nettoyer(md)
        self.assertIn("{de:1: texte}a{/de} puis {vers:1}b{/vers}", res)  # le plus proche, renuméroté
        self.assertIn("chiffre", res)  # le texte reste, seule la marque est retirée
        self.assertNotIn("{vers:1}chiffre", res)
        self.assertNotIn("{vers:9}", res)  # sans départ : retirée (le texte reste)
        self.assertNotIn("{de:7}", res)
        self.assertIn("seul et autre", res)
        self.assertEqual(len(pb), 3)  # chiffre (page 1, trop loin), {de:7}, {vers:9}

    def test_fleches_imbriquees_renumerotees(self):
        res, pb = latex_verif.nettoyer("{de:5}{de:6}A{/de}{/de} {vers:6}B{/vers} {vers:5}C{/vers}")
        self.assertEqual(pb, [])
        self.assertEqual(res, "{de:1}{de:2}A{/de}{/de} {vers:2}B{/vers} {vers:1}C{/vers}")

    def test_fleche_ecrite_comme_symbole_signalee(self):
        _, pb = latex_verif.nettoyer(r"$S \iff A \cdot B \swarrow$ et ↘ ici")
        self.assertEqual(len(pb), 2)
        self.assertTrue(all("{de:N}" in p for p in pb))

    def test_environnement_invente(self):
        # le cas réel : \begin{l}…\end{l} (alignement pris pour un environnement) et une vraie formule du cours
        res, pb = latex_verif.nettoyer(r"$\begin{array}{l} \iff \\ L_3 \leftarrow L_3 - 2L_2 \end{array} \quad \begin{l} \text{on remarque} \\ \text{libre} \end{l}$")
        self.assertEqual(pb, [])
        self.assertNotIn("{l}\n", res)
        self.assertEqual(res.count(r"\begin{array}"), 2)
        self.assertEqual(res.count(r"\end{array}"), 2)
        _, pb = latex_verif.nettoyer(r"$\begin{tabular}{cc} a & b \end{tabular}$")
        self.assertTrue(any("tabular" in p for p in pb))

    def test_calcul_dans_text_sorti(self):
        # le cas réel : « _ » dans \text{} est refusé par KaTeX
        res, pb = latex_verif.nettoyer(r"$\quad \text{\textcolor{#e5484d}{car } L_3 \leftarrow L_3 - 2L_2} \text{ et } \text{(\neq 0) pas de solution}$")
        self.assertEqual(pb, [])
        self.assertIn(r"\text{\textcolor{#e5484d}{car }} L_3 \leftarrow L_3 - 2L_2", res)
        self.assertIn(r"\text{ et }", res)  # texte pur : inchangé
        res, _ = latex_verif.nettoyer(r"$\text{{rouge}car{/rouge} x_1 = 2 donc ok}$")
        self.assertNotIn(r"\text{{rouge}car{/rouge} x_1", res)  # le calcul sort du \text{}, la marque reste avec « car »
        self.assertIn(r"\text{{rouge}car{/rouge}} x_1", res)

    def test_liste_et_retrait_de_fleches(self):
        md = "{de:1}①{/de} puis {vers:1}(0,1,0){/vers} et {de:2}a{/de} {vers:2}b{/vers}"
        self.assertEqual(latex_verif.liste_fleches(md), [{"n": 1, "de": "①", "vers": "(0,1,0)"}, {"n": 2, "de": "a", "vers": "b"}])
        self.assertEqual(latex_verif.retirer_fleches(md, [1]), "① puis (0,1,0) et {de:2}a{/de} {vers:2}b{/vers}")

    def test_idempotent(self):
        md = r"$\begin{cases} {rouge}x{/rouge} = 1 \\ y = 2 \end{cases}$ $\underbrace{t}_{\text{homogène}} \overset{x_2}{1}$"
        une, _ = latex_verif.nettoyer(md)
        deux, pb = latex_verif.nettoyer(une)
        self.assertEqual((une, pb), (md, []))
        self.assertEqual(deux, md)


if __name__ == "__main__":
    unittest.main()
