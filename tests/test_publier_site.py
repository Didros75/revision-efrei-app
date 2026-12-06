"""Publication : le site public n'a que l'interface, les cours vont dans la branche « cours » du dépôt privé (jamais dans main)."""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import publier_site as p  # noqa: E402

IDENTITE = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}


def git(*a, cwd=None):
    r = subprocess.run(["git", *a], cwd=cwd, capture_output=True, text=True, encoding="utf-8", env={**os.environ, **IDENTITE})
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()


class TestPublier(unittest.TestCase):
    def setUp(self):
        self._env = {k: os.environ.get(k) for k in IDENTITE}
        os.environ.update(IDENTITE)

    def tearDown(self):
        for k, v in self._env.items():
            os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)

    def test_cours_dans_la_branche_cours_sans_toucher_main(self):
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            distant = t / "boite.git"
            git("init", "--bare", "-b", "main", str(distant))
            amorce = t / "amorce"  # la branche main de la boîte : les événements du téléphone
            git("clone", str(distant), str(amorce))
            (amorce / "evenements.json").write_text("[]", encoding="utf-8")
            git("add", "-A", cwd=amorce)
            git("commit", "-m", "evenements", cwd=amorce)
            git("push", "origin", "HEAD:main", cwd=amorce)
            main_avant = git("rev-parse", "main", cwd=distant)

            prive = t / "prive"
            (prive / "files" / "lac").mkdir(parents=True)
            (prive / "data.json").write_text('{"matieres": []}', encoding="utf-8")
            (prive / "files" / "lac" / "cours é.pdf").write_bytes(b"%PDF-1.4")
            (prive / "intrus.txt").write_text("pas un cours", encoding="utf-8")  # jamais envoyé
            ok, msg = p.pousser_prive(prive, str(distant))
            self.assertTrue(ok, msg)
            self.assertEqual(git("rev-parse", "main", cwd=distant), main_avant)  # les événements ne bougent pas
            self.assertEqual(git("rev-list", "--count", "cours", cwd=distant), "1")
            fichiers = git("-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "cours", cwd=distant).splitlines()
            self.assertEqual(sorted(fichiers), ["data.json", "files/lac/cours é.pdf"])

            # Une publication de plus : un document retiré disparaît, il reste un seul commit (pas d'historique).
            (prive / "files" / "lac" / "cours é.pdf").unlink()
            ok, msg = p.pousser_prive(prive, str(distant))
            self.assertTrue(ok, msg)
            self.assertEqual(git("rev-list", "--count", "cours", cwd=distant), "1")
            self.assertNotIn("files/lac/cours", git("-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "cours", cwd=distant))
            self.assertEqual(git("rev-parse", "main", cwd=distant), main_avant)

    def test_cle_ia_seulement_dans_le_prive(self):
        import json
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            config, prive = t / "gemini.json", t / "prive"
            prive.mkdir()
            config.write_text(json.dumps({"cle": "AIza-secrete", "modele": "m"}), encoding="utf-8")
            p.ecrire_cle_ia(prive, config)
            self.assertEqual(json.loads((prive / "cle-ia.json").read_text(encoding="utf-8")), {"cle": "AIza-secrete"})  # que la clé, pas le reste
            self.assertFalse(p.interdit_prive("cle-ia.json"))
            self.assertTrue(p.interdit_public("cle-ia.json"))
            site = t / "site"
            p.construire_public(site, "20260101000000")
            (site / "cle-ia.json").write_text("{}", encoding="utf-8")
            with self.assertRaises(ValueError):
                p.verifier_public(site)  # jamais de clé dans le site public
            config.write_text("{}", encoding="utf-8")  # clé retirée du PC : elle disparaît aussi du dépôt privé
            p.ecrire_cle_ia(prive, config)
            self.assertFalse((prive / "cle-ia.json").exists())

    def test_site_public_sans_cours(self):
        with tempfile.TemporaryDirectory() as t:
            site = Path(t) / "_site"
            (site / "files" / "lac").mkdir(parents=True)  # reste d'une ancienne publication
            (site / "files" / "lac" / "cours.pdf").write_bytes(b"%PDF")
            (site / "data.js").write_text('window.DONNEES = {"matieres": [1]};', encoding="utf-8")
            (site / ".git").mkdir()
            p.construire_public(site, "20260101000000")
            self.assertFalse((site / "files").exists())
            self.assertTrue((site / ".git").exists())
            self.assertTrue((site / "index.html").exists() and (site / "app.js").exists())
            self.assertEqual((site / "data.js").read_text(encoding="utf-8").strip(), "window.SITE_PRIVE = true;")
            p.verifier_public(site)  # ne lève rien
            (site / "files").mkdir()
            with self.assertRaises(ValueError):
                p.verifier_public(site)

    def test_commit_public_repart_de_zero_et_refuse_des_cours(self):
        with tempfile.TemporaryDirectory() as t:
            site = Path(t) / "_site"
            (site / "files").mkdir(parents=True)
            (site / "files" / "cours.pdf").write_bytes(b"%PDF")
            git("init", "-b", "main", str(site))
            git("add", "-A", cwd=site)
            git("commit", "-m", "ancien site avec cours", cwd=site)
            (site / "a.txt").write_text("2", encoding="utf-8")
            git("add", "-A", cwd=site)
            git("commit", "-m", "deuxieme", cwd=site)
            p.construire_public(site, "20260101000000")
            ok, msg = p.commit_unique(site, "interface", p.interdit_public)
            self.assertTrue(ok, msg)
            self.assertEqual(git("rev-list", "--count", "HEAD", cwd=site), "1")  # plus d'historique : l'ancien PDF n'y est plus
            self.assertNotIn("files/", git("ls-files", cwd=site))
            # Un cours qui s'est glissé dans le dossier : le commit est refusé.
            git("checkout", "-q", "-B", "main", cwd=site)
            (site / "files").mkdir()
            (site / "files" / "intrus.pdf").write_bytes(b"%PDF")
            ok, msg = p.commit_unique(site, "interface", p.interdit_public)
            self.assertFalse(ok)
            self.assertIn("inattendu", msg)

    def test_git_add_rate_rien_n_est_envoye(self):
        with tempfile.TemporaryDirectory() as t:
            site = Path(t) / "_site"
            site.mkdir()
            (site / "a.txt").write_text("1", encoding="utf-8")

            def lancer(args, cwd=None, timeout=300, entree=None):
                return (False, "verrouillé") if args[:2] == ["git", "add"] else p.run(args, cwd=cwd, timeout=timeout, entree=entree)
            ok, msg = p.commit_unique(site, "x", p.interdit_public, lancer)
            self.assertFalse(ok)
            self.assertIn("git add", msg)

    def test_site_public_dans_un_dossier_neuf_et_fichiers_en_lecture_seule(self):
        with tempfile.TemporaryDirectory() as t:
            site = Path(t) / "site-public"  # n'existe pas encore (premier envoi)
            p.construire_public(site, "20260101000000")
            ok, msg = p.commit_unique(site, "interface", p.interdit_public)
            self.assertTrue(ok, msg)
            (site / "files").mkdir()
            vieux = site / "files" / "ancien.pdf"
            vieux.write_bytes(b"%PDF")
            os.chmod(vieux, 0o444)  # en lecture seule, comme les copies OneDrive
            p.construire_public(site, "20260101000001")  # ne doit pas planter
            self.assertFalse((site / "files").exists())


if __name__ == "__main__":
    unittest.main()
