"""Vérifie le regroupement automatique des chapitres (site_revision.grouper). Lancer : py test_chapitres.py"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import site_revision as s  # noqa: E402


def matiere(*docs):
    """docs : (titre du fichier, [titres des chapitres extraits] ou None pour un document d'un seul bloc)."""
    m = {"cours": [], "chapitres": []}
    for k, (titre, chaps) in enumerate(docs):
        m["cours"].append({"titre": titre})
        for n, t in enumerate(chaps or ["Document entier"], 1):
            m["chapitres"].append({"id": f"|{titre}|{n}", "titre": t, "cours": k, "seul": not chaps})
    return m


class Numeros(unittest.TestCase):
    def test_noms_reels(self):
        cas = {
            "LAC Chapter 2-sept 2026": (2, ""),
            "000. Introduction and Motivation.pdf": (0, "Introduction and Motivation.pdf"),
            "001. Introduction.pdf": (1, "Introduction.pdf"),
            "Sept 26LAC chapter 3-Contemporary and traditional Music": (3, "Contemporary and traditional Music"),
            "LAC-Chapter 5(1)": (5, ""),
            "EFREI -CHAPTER 6 NATIONAL Attitude": (6, "NATIONAL Attitude"),
            "Sept 26 LAC-Chapter 4 (Movies)": (4, "Movies"),
            "CX016-2.5-3-IML - 1 - Introduction and Module Overview": (1, "Introduction and Module Overview"),
            "CX016-2.5-3-IML - 12 - Introduction to hierarchical clustering": (12, "Introduction to hierarchical clustering"),
            "Chp2.1 Regression": (2, "Regression"),
            "Sept 26 MOVIES BANNED IN MALAYSIA": (None, "Sept 26 MOVIES BANNED IN MALAYSIA"),
            "Lectures2627_S5": (None, "Lectures2627_S5"),
            "Machine Learning basics": (None, "Machine Learning basics"),
        }
        for nom, attendu in cas.items():
            self.assertEqual(s.numero_chapitre(nom), attendu, nom)


class Groupes(unittest.TestCase):
    def test_sous_chapitres_regroupes(self):
        g = s.grouper(matiere(("Chp2.1 Regression", None), ("Chp2.2 Regression suite", None), ("Chp1 Intro", None)), [])
        self.assertEqual([x["titre"] for x in g], ["Chapitre 1 : Intro", "Chapitre 2 : Regression"])
        self.assertEqual(g[1]["parties"], ["|Chp2.1 Regression|1", "|Chp2.2 Regression suite|1"])

    def test_gros_pdf_un_chapitre_par_partie(self):
        g = s.grouper(matiere(("Lectures2627_S5", ["Arithmetics", "RSA"])), [])
        self.assertEqual([x["titre"] for x in g], ["Arithmetics", "RSA"])

    def test_rangement_a_la_main_garde_et_nouveaux_ajoutes(self):
        m = matiere(("Chp1 Intro", None), ("Chp2 Suite", None), ("Annexe", None), ("Chp2.2 Nouveau", None))
        org = [{"id": "auto:2", "titre": "Mon chapitre 2", "parties": ["|Chp2 Suite|1", "|Annexe|1", "|Supprime|1"]},
               {"id": "perso:vide", "titre": "À remplir", "parties": []}]
        g = s.grouper(m, org)
        self.assertEqual(g[0], {"id": "auto:2", "titre": "Mon chapitre 2", "parties": ["|Chp2 Suite|1", "|Annexe|1", "|Chp2.2 Nouveau|1"], "perso": False})
        self.assertEqual(g[1]["id"], "perso:vide")  # chapitre vide créé à la main : gardé
        self.assertEqual([x["titre"] for x in g[2:]], ["Chapitre 1 : Intro"])  # pas encore rangé : ajouté à la fin

    def test_chapitre_choisi_au_depot(self):
        m = matiere(("Chp1 Intro", None), ("Chp2 Suite", None), ("Annexe sans numero", None))
        m["cours"][2]["chemin"] = "Cours/Annexe sans numero.pdf"
        m["liens"] = {"Cours/Annexe sans numero.pdf": {"chapitre": "auto:2", "exercices": []}}
        g = s.grouper(m, [])
        self.assertEqual([x["id"] for x in g], ["auto:1", "auto:2"])
        self.assertEqual(g[1]["parties"], ["|Chp2 Suite|1", "|Annexe sans numero|1"])
        # Chapitre perso créé au dépôt : le cours y va.
        m["chapitres"].append({"id": "perso:annexes", "titre": "Annexes", "cours": -1, "perso": True, "seul": True})
        m["liens"]["Cours/Annexe sans numero.pdf"]["chapitre"] = "perso:annexes"
        g = s.grouper(m, [])
        self.assertEqual(g[-1], {"id": "perso:annexes", "titre": "Annexes", "parties": ["|Annexe sans numero|1"], "perso": True})

    def test_commande_pour_le_mod(self):
        import json, subprocess
        m = matiere(("Chp2.1 Regression", None), ("Chp2.2 Suite", None))
        m["organisation"] = [{"id": "auto:2", "titre": "Régression", "parties": []}]
        r = subprocess.run([sys.executable, s.__file__, "grouper"], input=json.dumps(m).encode("utf-8"), capture_output=True)
        rep = json.loads(r.stdout.decode().splitlines()[-1])
        self.assertTrue(rep["ok"])
        self.assertEqual([(g["titre"], len(g["parties"])) for g in rep["groupes"]], [("Régression", 2)])

    def test_meme_nom_de_matiere_dans_deux_annees(self):
        """P1 et P2 ont chacun « Électricité », avec un fichier du même nom : rien ne se mélange."""
        import tempfile
        with tempfile.TemporaryDirectory() as t:
            racine, sortie = Path(t) / "CM", Path(t) / "site"
            for a, dom in (("P1", "Physique"), ("P2", "Maths"), ("P2", "Physique")):
                (racine / a / dom / "Électricité" / "Cours").mkdir(parents=True)
                (racine / a / dom / "Électricité" / "Cours" / "Chp1.pdf").write_bytes(b"%PDF-1.1\n%" + (a + dom).encode() + b"\n%%EOF")
            for public in (False, True):  # mêmes identifiants sur le PC et sur le téléphone
                ms = s.construire(racine, sortie, office=False, public=public)["matieres"]
                self.assertEqual([m["id"] for m in ms], ["electricite", "electricite-p2-maths", "electricite-p2-physique"])
                for m in ms:
                    self.assertIn((m["annee"] + m["domaine"]).encode(), (sortie / m["cours"][0]["fichier"]).read_bytes())
        pris = set()
        self.assertEqual([s.id_unique("P1", "Info", n, pris) for n in ("C", "C++", "C#")], ["c", "c-p1-info", "c-p1-info-2"])

    def test_site_public_sans_documents_prives(self):
        """Construit le site public (sans le publier) : un document privé n'est ni dans data.js ni dans files/."""
        import json, os, subprocess, tempfile
        with tempfile.TemporaryDirectory() as t:
            racine, sortie = Path(t) / "CM", Path(t) / "site"
            m = racine / "Ingé 1" / "Maths" / "Crypto"
            for rel in ("Cours/Public.pdf", "Cours/SecretProf.pdf", "Mes cours/MaNoteSecrete.pdf", "DE/TD1 secret.pdf"):
                (m / rel).parent.mkdir(parents=True, exist_ok=True)
                (m / rel).write_bytes(b"%PDF-1.1\n%%EOF")
            (m / "Fiches").mkdir()
            (m / "Fiches" / "Fiche - Cachee.md").write_text("# texte prive", encoding="utf-8")
            (m / "Mes cours" / "Publique.pdf").write_bytes(b"%PDF-1.1\n%%EOF")
            (m / "_liens.json").write_text(json.dumps({
                "prives": ["Cours/SecretProf.pdf", "Mes cours/MaNoteSecrete.pdf", "DE/TD1 secret.pdf", "Fiches/Fiche - Cachee"],
                "documents": {"Mes cours/MaNoteSecrete.pdf": {"chapitre": "x", "exercices": ["DE/TD1 secret.pdf"]},
                              "Mes cours/Publique.pdf": {"chapitre": "x", "exercices": ["DE/TD1 secret.pdf"]}}}), encoding="utf-8")
            r = subprocess.run([sys.executable, s.__file__, str(racine), str(sortie)], capture_output=True, text=True, encoding="utf-8",
                               env={**os.environ, "REVISION_EFREI_APP": str(Path(__file__).resolve().parent.parent)})
            self.assertIn('"ok": true', r.stdout, r.stdout + r.stderr)
            data = (sortie / "data.js").read_text(encoding="utf-8")
            fichiers = " ".join(p.name.lower() for p in (sortie / "files").rglob("*"))
            for secret in ("SecretProf", "MaNoteSecrete", "TD1 secret", "Cachee", "texte prive"):
                self.assertNotIn(secret, data)
            for secret in ("secretprof", "manotesecrete", "td1-secret", "td1 secret"):
                self.assertNotIn(secret, fichiers)
            self.assertIn("Public", data)
            self.assertIn('"prives": []', data)  # la liste des noms privés n'est pas publiée non plus
            self.assertTrue((sortie / "vendor" / "pdf.min.js").exists())  # interface de l'appli, hors connexion
            self.assertIn("vendor/pdf.min.js", (sortie / "sw.js").read_text(encoding="utf-8"))
            self.assertNotIn("__VERSION__", (sortie / "sw.js").read_text(encoding="utf-8"))

    def test_organisation_abimee_ignoree(self):
        g = s.grouper(matiere(("Chp1 Intro", None)), [None, "x", {"id": 3}, {"id": "a", "titre": "A", "parties": "pas une liste"}])
        self.assertEqual([x["titre"] for x in g], ["Chapitre 1 : Intro"])


if __name__ == "__main__":
    unittest.main()
