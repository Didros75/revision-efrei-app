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
            d = racine / "Ingé 1" / "Maths" / "Crypto"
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

    def test_note_manuscrite(self):
        import base64, json, tempfile
        from urllib.parse import quote
        from PIL import Image
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            mc = racine / "Ingé 1" / "Maths" / "Crypto" / "Mes cours"
            mc.mkdir(parents=True)
            (mc / "TD 1.pdf").write_bytes(b"%PDF-mien")  # un PDF à lui, déjà là

            def appel(route, nom, corps=None, m="Ingé 1/Maths/Crypto", extra=""):
                b = json.dumps(corps).encode() if corps is not None else b""
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST" if corps is not None else "GET", corps=b,
                                  chemin=f"{route}?m={quote(m)}&nom={quote(nom)}{extra}")
                serveur_appli.traiter(h, route, racine)
                rep = h.wfile.getvalue()
                return h.code, json.loads(rep[rep.index(b"{"):]) if b"{" in rep else {}

            for mauvais in ("../x", "a/b", "_cache", ".x", "a:b", ""):
                self.assertEqual(appel("/api/note-nouvelle", mauvais, {"pages": []})[0], 400, mauvais)
            self.assertEqual(appel("/api/note-nouvelle", "TD 1", {"pages": []}, m="Ingé 1/../..")[0], 400)
            c, r = appel("/api/note-nouvelle", "TD 1", {"traits": []})
            self.assertEqual((c, r["nom"]), (200, "TD 1 (2)"))  # jamais le nom de son PDF existant
            self.assertEqual(appel("/api/note-pdf", "TD 1", {"pages": []})[0], 404)  # pas de note « TD 1 » : son PDF n'est pas touché
            self.assertEqual(appel("/api/note", "TD 1 (2)", {"traits": [{"p": [[1, 2, 0.5]]}]})[0], 200)
            self.assertEqual(appel("/api/note", "TD 1 (2)", {"pages": []})[0], 400)
            self.assertEqual(appel("/api/note", "TD 1 (2)")[1]["note"]["traits"][0]["p"], [[1, 2, 0.5]])
            img = io.BytesIO()
            Image.new("RGB", (124, 175), "white").save(img, "JPEG")
            url = "data:image/jpeg;base64," + base64.b64encode(img.getvalue()).decode()
            self.assertEqual(appel("/api/note-pdf", "TD 1 (2)", {"pages": [url, url]})[0], 200)
            self.assertTrue((mc / "TD 1 (2).pdf").read_bytes().startswith(b"%PDF"))
            self.assertEqual((mc / "TD 1.pdf").read_bytes(), b"%PDF-mien")
            self.assertEqual(appel("/api/note-pdf", "TD 1 (2)", {"pages": ["pas une image"]})[0], 400)
            self.assertEqual(appel("/api/note-nouvelle", "Cours 3", {"traits": []}, extra="&chapNouveau=" + quote("Chapitre 3"))[1]["nom"], "Cours 3")
            liens = json.loads((mc.parent / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["chapitresPerso"], [{"id": "perso:chapitre-3", "titre": "Chapitre 3"}])
            self.assertEqual(liens["documents"]["Mes cours/Cours 3.pdf"]["chapitre"], "perso:chapitre-3")
            v = serveur_appli.empreinte(racine)
            appel("/api/note", "TD 1 (2)", {"traits": [{"p": []}]})
            self.assertEqual(serveur_appli.empreinte(racine), v)  # l'enregistrement en direct ne fait pas relire les cours
            # coller une capture : lue dans le presse-papiers (remplacé ici), gardée dans Mes cours/_images-notes
            from unittest.mock import patch
            capture = Image.new("RGBA", (40, 20), (200, 10, 10, 0))  # couche de transparence vide, comme certaines captures
            with patch("PIL.ImageGrab.grabclipboard", return_value=capture):
                c, r = appel("/api/note-coller", "TD 1 (2)", {})
            self.assertEqual((c, r["l"], r["h"]), (200, 40, 20))
            self.assertEqual(Image.open(mc / "_images-notes" / r["img"]).getpixel((0, 0)), (200, 10, 10))
            # sélection copiée : collée tant que rien d'autre n'a été copié ; ses images suivent dans une autre matière
            (racine / "Ingé 1" / "Maths" / "Algo" / "Mes cours").mkdir(parents=True)
            (racine / "Ingé 1" / "Maths" / "Algo" / "Mes cours" / "N.note.json").write_text('{"traits": []}')
            with patch("PIL.ImageGrab.grabclipboard", return_value=capture), patch("serveur_appli.version_presse_papiers", return_value=7) as seq:
                self.assertEqual(appel("/api/note-coller", "TD 1 (2)", {"copier": True})[1]["seq"], 7)
                demande = {"seq": 7, "de": "Ingé 1/Maths/Crypto", "images": [r["img"], "../x.png"]}
                self.assertTrue(appel("/api/note-coller", "N", demande, m="Ingé 1/Maths/Algo")[1].get("selection"))
                self.assertTrue((racine / "Ingé 1" / "Maths" / "Algo" / "Mes cours" / "_images-notes" / r["img"]).is_file())
                seq.return_value = 8  # une capture depuis
                self.assertEqual(appel("/api/note-coller", "N", demande, m="Ingé 1/Maths/Algo")[1].get("img"), r["img"])
            v = serveur_appli.empreinte(racine)
            # passage envoyé à l'IA (Claude remplacé ici), puis réponse dessinée gardée comme une capture
            with patch("claude_appli.lancer", return_value="t1") as lance:
                self.assertEqual(appel("/api/claude/note", "", {"action": "expliquer", "image": url})[1]["tache"], "t1")
                self.assertTrue(lance.call_args.kwargs["image"].startswith("/9j/"))
                for faux in ({"action": "autre", "image": url}, {"action": "question", "image": url}, {"action": "expliquer", "image": "data:image/jpeg;base64,AAAA"}, {}):
                    self.assertEqual(appel("/api/claude/note", "", faux)[0], 400)
                self.assertEqual(lance.call_count, 1)
            self.assertEqual(appel("/api/note-image", "TD 1 (2)", {"image": url})[1]["l"], 124)
            self.assertEqual(appel("/api/note-image", "TD 1 (2)", {"image": "x,y"})[0], 400)
            with patch("PIL.ImageGrab.grabclipboard", return_value=None):
                self.assertEqual(appel("/api/note-coller", "TD 1 (2)", {})[0], 409)
            self.assertEqual(appel("/api/note-image", "TD 1 (2)", extra="&f=" + r["img"])[0], 200)
            self.assertEqual(appel("/api/note-image", "TD 1 (2)", extra="&f=../TD 1.pdf".replace(" ", "%20"))[0], 400)
            self.assertEqual(serveur_appli.empreinte(racine), v)

    def test_ajouter_et_corbeille(self):
        import json, tempfile
        from urllib.parse import quote
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Ingé 1" / "Info" / "IML"
            d.mkdir(parents=True)
            m = quote("Ingé 1/Info/IML")

            def poster(route, requete, corps):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=corps, chemin=route + "?m=" + m + requete)
                serveur_appli.traiter(h, route, racine)
                return h.code

            def ajouter(requete, corps=b"%PDF-1.4"):
                return poster("/api/ajouter", requete, corps)

            self.assertEqual(ajouter("&type=prof&dossier=Tutorial&nom=Chp2.1%20Regression.pdf&chap=auto%3A2&x=DE%2FTP2.pdf"), 200)
            self.assertTrue((d / "Tutorial" / "Chp2.1 Regression.pdf").exists())
            liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["documents"]["Tutorial/Chp2.1 Regression.pdf"], {"chapitre": "auto:2", "exercices": ["DE/TP2.pdf"]})
            self.assertEqual(ajouter("&type=prof&dossier=Tutorial&nom=Chp2.1%20Regression.pdf"), 409)  # même nom : refusé, rien d'écrit
            self.assertFalse((d / "Tutorial" / "Chp2.1 Regression (2).pdf").exists())
            self.assertEqual(ajouter("&type=exos&nom=TD3.docx&chapNouveau=Annexes"), 200)
            liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["chapitresPerso"], [{"id": "perso:annexes", "titre": "Annexes"}])
            self.assertEqual(liens["documents"]["DE/TD3.docx"]["chapitre"], "perso:annexes")
            for mauvais in ("&type=prof&dossier=..%2F..&nom=x.pdf", "&type=prof&dossier=Fiches&nom=x.pdf", "&type=exos&nom=x.exe", "&type=inconnu&nom=x.pdf"):
                self.assertEqual(ajouter(mauvais), 400, mauvais)
            self.assertEqual(ajouter("&type=prof&nom=..%2F..%2Fx.pdf"), 200)  # nom nettoyé : reste dans la matière
            self.assertEqual(ajouter("&type=prof&nom=..%5C..%5C..%5Cy.pdf"), 200)  # antislash Windows aussi
            self.assertEqual(ajouter("&type=prof&dossier=..%5C..&nom=z.pdf"), 400)
            self.assertTrue(all(p.is_relative_to(d) for p in racine.rglob("*.pdf")))

            jetes = []
            serveur_appli.vers_corbeille, vrai = (lambda fs: jetes.extend(fs) or True), serveur_appli.vers_corbeille
            try:
                corps = lambda *f: json.dumps({"fichiers": list(f)}).encode()  # noqa: E731
                self.assertEqual(poster("/api/corbeille", "", corps("Tutorial/Chp2.1 Regression.pdf")), 200)
                self.assertEqual([p.name for p in jetes], ["Chp2.1 Regression.pdf"])
                liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
                self.assertNotIn("Tutorial/Chp2.1 Regression.pdf", liens["documents"])  # lien retiré
                for mauvais in ("../../../Windows/win.ini", "_liens.json", ".", "Tutorial/absent.pdf"):
                    self.assertEqual(poster("/api/corbeille", "", corps(mauvais)), 400, mauvais)
            finally:
                serveur_appli.vers_corbeille = vrai

    def test_donnees_relues_seulement_si_un_fichier_change(self):
        import tempfile, threading
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Ingé 1" / "Info" / "IML"
            d.mkdir(parents=True)
            (d / "a.pdf").write_bytes(b"1")
            appels, fini = [], threading.Event()

            def faux(r, sortie, office=True):
                appels.append(office)
                serveur_appli.site_revision.A_CONVERTIR[:] = [] if fini.is_set() else [("a.pptx", "a.pdf")]
                return {"matieres": [], "enAttente": 0 if fini.is_set() else 1}

            def faux_convertir(sortie, liste):  # Office travaille : un fichier ajouté pendant ce temps se voit tout de suite, et la version est stable
                (d / "pendant.pdf").write_bytes(b"3")
                pendant.append(serveur_appli.donnees(racine)["v"] == serveur_appli.version(racine))
                fini.set()
            pendant = []
            vrai_convertir, serveur_appli.site_revision.convertir = serveur_appli.site_revision.convertir, faux_convertir
            vrai, serveur_appli.site_revision.construire = serveur_appli.site_revision.construire, faux
            serveur_appli._etat.update(empreinte=None, gen=0, donnees=None, fond=False)
            try:
                v1 = serveur_appli.donnees(racine)["v"]
                self.assertTrue(fini.wait(5))  # conversion PowerPoint lancée en arrière-plan
                while serveur_appli._etat["fond"]:
                    pass
                self.assertEqual((appels, pendant), ([False, False], [True]))
                self.assertNotEqual(serveur_appli.version(racine), v1)  # la fin de la conversion change la version
                v2 = serveur_appli.donnees(racine)["v"]
                self.assertEqual(serveur_appli.donnees(racine)["v"], v2)
                self.assertEqual(serveur_appli.version(racine), v2)  # rien n'a changé : pas de relecture
                self.assertEqual(len(appels), 3)
                for changer in (lambda: (d / "b.pdf").write_bytes(b"2"), lambda: (d / "b.pdf").rename(d / "c.pdf"), lambda: (d / "c.pdf").unlink()):
                    avant = serveur_appli.version(racine)
                    changer()
                    self.assertNotEqual(serveur_appli.version(racine), avant)
            finally:
                serveur_appli.site_revision.construire, serveur_appli.site_revision.convertir = vrai, vrai_convertir
                serveur_appli.site_revision.A_CONVERTIR.clear()

    def test_meme_nom_en_pdf_et_en_powerpoint(self):
        import os, subprocess, tempfile
        import site_revision as s
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            for n in ("TP1.pdf", "TP1.pptx"):
                (t / n).write_bytes(n.encode())
            os.utime(t / "TP1.pdf", (1, 1))  # PDF plus vieux que le PowerPoint

            def passe():
                s.A_CONVERTIR.clear(), s.UTILISES.clear()
                liens = [s.en_pdf(t / n, t / "files", t) for n in ("TP1.pdf", "TP1.pptx")]
                return liens, list(s.A_CONVERTIR)
            liens, a = passe()
            self.assertNotEqual(*liens)
            self.assertEqual(len(a), 1)
            a[0][1].write_bytes(b"converti")
            self.assertEqual(passe(), (liens, []))  # converti une fois pour toutes
            # ancien PDF encore là mais conversion ratée : notée, pas retentée à chaque lecture
            os.utime(a[0][1], (1, 1))
            vrai = subprocess.Popen
            try:
                subprocess.Popen = lambda *x, **k: type("P", (), {"poll": lambda p: 0, "pid": 0})()
                s.convertir(t, a)
            finally:
                subprocess.Popen = vrai
            self.assertEqual(passe()[1], [])
            s.A_CONVERTIR.clear(), s.UTILISES.clear()

    def test_progression_cartes_et_scores(self):
        import datetime, json, tempfile
        j = datetime.date(2026, 12, 3)
        self.assertEqual(serveur_appli.apres(None, True, j), {"boite": 1, "prochaine": "2026-12-04"})
        self.assertEqual(serveur_appli.apres({"boite": 2}, True, j), {"boite": 3, "prochaine": "2026-12-10"})
        self.assertEqual(serveur_appli.apres({"boite": 5}, True, j)["boite"], 5)
        self.assertEqual(serveur_appli.apres({"boite": 4}, False, j), {"boite": 1, "prochaine": "2026-12-04"})
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Ingé 1" / "Info" / "IML"
            d.mkdir(parents=True)

            def poster(route, corps):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps(corps).encode(),
                                  chemin=route + "?m=Ing%C3%A9%201%2FInfo%2FIML")
                serveur_appli.traiter(h, route, racine)
                return h.code
            self.assertEqual(poster("/api/carte", {"id": "13cxvb7", "savait": True}), 200)
            self.assertEqual(poster("/api/carte", {"id": "../x", "savait": True}), 400)
            self.assertEqual(json.loads((d / "_flashcards.json").read_text(encoding="utf-8"))["13cxvb7"]["boite"], 1)
            self.assertEqual(poster("/api/score", {"chapitres": ["RSA"], "score": 7, "total": 10}), 200)
            self.assertEqual(poster("/api/score", {"score": 11, "total": 10}), 400)
            s = json.loads((d / "_scores.json").read_text(encoding="utf-8"))
            self.assertEqual((len(s), s[0]["score"], s[0]["total"], s[0]["difficulte"]), (1, 7, 10, "QCM"))

    def test_carte_revue_visible_apres_rechargement(self):
        """La progression écrite (appli ou mod) doit ressortir de /api/donnees, sinon les cartes reviennent « à revoir »."""
        import json, tempfile
        with tempfile.TemporaryDirectory() as t, tempfile.TemporaryDirectory() as cache:
            racine = Path(t)
            d = racine / "Ingé 1" / "Info" / "IML"
            (d / "Flashcards").mkdir(parents=True)
            (d / "Flashcards" / "p.json").write_text(json.dumps({"cartes": [{"recto": "Qu'est-ce que RSA ?", "verso": "x"}]}), encoding="utf-8")
            vrai_cache, serveur_appli.CACHE = serveur_appli.CACHE, Path(cache)  # jamais le vrai cache : construire y efface les fichiers inconnus
            serveur_appli._etat.update(empreinte=None, gen=0, donnees=None, fond=False)
            try:
                avant = serveur_appli.donnees(racine)
                self.assertEqual(avant["matieres"][0]["etatsCartes"], {})
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps({"id": "13cxvb7", "savait": True}).encode(),
                                  chemin="/api/carte?m=Ing%C3%A9%201%2FInfo%2FIML")
                serveur_appli.traiter(h, "/api/carte", racine)
                self.assertEqual(serveur_appli.donnees(racine)["matieres"][0]["etatsCartes"]["13cxvb7"]["boite"], 1)
                self.assertNotIn("scores", avant["matieres"][0])  # jamais publiés sur le site public
            finally:
                serveur_appli.CACHE = vrai_cache

    def test_document_prive(self):
        import json, tempfile
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Ingé 1" / "Info" / "IML"
            d.mkdir(parents=True)
            (d / "_liens.json").write_text(json.dumps({"chapitres": [{"id": "auto:1", "titre": "A", "parties": []}]}), encoding="utf-8")

            def poster(corps):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps(corps).encode(), chemin="/api/prive?m=Ing%C3%A9%201%2FInfo%2FIML")
                serveur_appli.traiter(h, "/api/prive", racine)
                return h.code
            self.assertEqual(poster({"chemin": "Mes cours/n.pdf", "prive": True}), 200)
            self.assertEqual(poster({"chemin": "Mes cours/n.pdf", "prive": True}), 200)  # pas de doublon
            self.assertEqual(poster({"chemin": "../x", "prive": True}), 400)
            liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["prives"], ["Mes cours/n.pdf"])
            self.assertEqual(liens["chapitres"][0]["titre"], "A")  # le reste du fichier est gardé
            self.assertEqual(poster({"chemin": "Mes cours/n.pdf", "prive": False}), 200)
            self.assertEqual(json.loads((d / "_liens.json").read_text(encoding="utf-8"))["prives"], [])

    def test_nouvelle_matiere_et_noms(self):
        for bon in ("P2", "Maths", "Algèbre linéaire", "Networks_Protocols"):
            self.assertTrue(serveur_appli.nom_valide(bon), bon)
        for mauvais in ("", "..", "a/b", "a\\b", "_cache", ".git", "C:", "x" * 81):
            self.assertFalse(serveur_appli.nom_valide(mauvais), mauvais)

    def test_dossier_des_cours(self):
        import json, os, tempfile
        from unittest import mock
        import claude_appli
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            conf = t / "lad" / "dossier.json"
            (t / "cm" / "P2").mkdir(parents=True)

            def poster(corps):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps(corps).encode(), chemin="/api/dossier")
                serveur_appli.traiter(h, "/api/dossier", t / "cm")
                return (h.code,)

            with mock.patch.object(claude_appli, "DOSSIER_CONFIG", conf), mock.patch.object(serveur_appli, "redemarrer", None):
                self.assertEqual(poster({"racine": str(t / "absent")})[0], 400)
                self.assertEqual(poster({"racine": "relatif"})[0], 400)
                self.assertFalse(conf.exists())
                self.assertEqual(poster({"racine": str(t / "cm")})[0], 200)
                self.assertEqual(json.loads(conf.read_text(encoding="utf-8")), {"racine": str((t / "cm").resolve())})
                with mock.patch.dict(os.environ, {"MYSTUDIES_RACINE": ""}):
                    self.assertEqual(claude_appli.lire_racine(), (t / "cm").resolve())
                self.assertEqual(poster({"prenom": "<script>"})[0], 400)
                self.assertEqual(poster({"prenom": " Léa "})[0], 200)
                self.assertEqual(claude_appli.prenom(), "Léa")
                self.assertEqual(poster({"racine": str(t / "cm")})[0], 200)  # changer de dossier garde le prénom
                self.assertEqual(json.loads(conf.read_text(encoding="utf-8")), {"racine": str((t / "cm").resolve()), "prenom": "Léa"})

    def test_fichiers_de_l_appli_a_cote_des_annees(self):
        import json, tempfile
        import site_revision
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            (racine / "P2" / "Maths" / "Algo").mkdir(parents=True)
            for x in ("À ranger/a/b", "_site/x/y", "_site/.git/z"):
                (racine / x).mkdir(parents=True)
            (racine / "_site-config.json").write_text("{}", encoding="utf-8")
            (racine / "_modules.json").write_text(json.dumps({"P2": ["Maths", "Physique"]}), encoding="utf-8")
            d = site_revision.construire(racine, racine / "_sortie", office=False)
            self.assertEqual([m["chemin"] for m in d["matieres"]], ["P2/Maths/Algo"])
            self.assertEqual(d["modules"], {"P2": ["Maths", "Physique"]})
            self.assertIsNone(serveur_appli.dossier_matiere(racine, "_site/x/y"))
            self.assertIsNone(serveur_appli.dossier_matiere(racine, "À ranger/a/b"))
            self.assertIsNotNone(serveur_appli.dossier_matiere(racine, "P2/Maths/Algo"))
            avant = serveur_appli.empreinte(racine)
            (racine / "_site-config.json").write_text('{"maj": 1}', encoding="utf-8")
            (racine / "_site" / "x" / "nouveau.html").write_text("x", encoding="utf-8")
            (racine / "À ranger" / "doc.pdf").write_text("x", encoding="utf-8")
            self.assertEqual(serveur_appli.empreinte(racine), avant)  # publier ou déposer à ranger ne relit pas les cours

            def poster(route, corps):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps(corps).encode(), chemin=route)
                serveur_appli.traiter(h, route, racine)
                return h.code
            self.assertEqual(poster("/api/matiere", {"annee": "À ranger", "domaine": "Maths", "nom": "X"}), 400)
            self.assertEqual(poster("/api/archiver", {"chemin": "_site/x", "archive": True}), 400)
            self.assertEqual(poster("/api/archiver", {"chemin": "P2/Maths/Algo", "archive": True}), 200)
            self.assertEqual(json.loads((racine / "_archives.json").read_text(encoding="utf-8")), ["P2/Maths/Algo"])

    def test_semestre_d_une_matiere(self):
        import json, tempfile
        import site_revision
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)

            def poster(route, corps, m=""):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps(corps).encode(), chemin=route + "?m=" + m)
                serveur_appli.traiter(h, route, racine)
                return h.code

            self.assertEqual(poster("/api/matiere", {"annee": "Ingé 1", "domaine": "Maths", "nom": "Crypto", "semestre": "S5"}), 200)
            d = racine / "Ingé 1" / "Maths" / "Crypto"
            self.assertEqual(json.loads((d / "_liens.json").read_text(encoding="utf-8")), {"semestre": "S5"})
            self.assertEqual(poster("/api/semestre", {"semestre": "S6"}, "Ingé 1/Maths/Crypto"), 200)
            m = site_revision.construire(racine, racine / "sortie", office=False)["matieres"]
            self.assertEqual([(x["chemin"], x.get("semestre")) for x in m], [("Ingé 1/Maths/Crypto", "S6")])
            for mauvais in ("S11", "S0", "5", ""):
                self.assertEqual(poster("/api/semestre", {"semestre": mauvais}, "Ingé 1/Maths/Crypto"), 400, mauvais)
            self.assertEqual(poster("/api/semestre", {"semestre": "S5"}, "Ingé 1/Maths/.."), 400)

    def test_modules_d_une_annee(self):
        import json, tempfile
        import site_revision
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            (racine / "P2" / "Maths" / "Algo" / "Fiches").mkdir(parents=True)
            (racine / "P2" / "Maths" / "Algo" / "Fiches" / "f.md").write_text("# F", encoding="utf-8")
            (racine / "_archives.json").write_text(json.dumps(["P2/Maths/Algo"]), encoding="utf-8")

            def poster(corps):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps(corps).encode(), chemin="/api/modules")
                serveur_appli.traiter(h, "/api/modules", racine)
                return h.code

            # Maths renommé (dossier et archives suivent), Physique retiré (vide), un module ajouté
            self.assertEqual(poster({"annee": "P2", "modules": [{"ancien": "Maths", "nom": "Mathématiques"}, {"ancien": "", "nom": "Langues"}]}), 200)
            self.assertTrue((racine / "P2" / "Mathématiques" / "Algo").is_dir())
            self.assertEqual(serveur_appli.lire_archives(racine), ["P2/Mathématiques/Algo"])
            d = site_revision.construire(racine, racine / "sortie", office=False)
            self.assertEqual(d["modules"], {"P2": ["Mathématiques", "Langues"]})
            self.assertEqual([m["chemin"] for m in d["matieres"]], ["P2/Mathématiques/Algo"])
            # refusé : retirer un module qui a des matières, deux fois le même nom, un nom interdit
            self.assertEqual(poster({"annee": "P2", "modules": [{"ancien": "Langues", "nom": "Langues"}]}), 409)
            self.assertEqual(poster({"annee": "P2", "modules": [{"ancien": "Mathématiques", "nom": "A"}, {"ancien": "", "nom": "a"}]}), 400)
            self.assertEqual(poster({"annee": "P2", "modules": [{"ancien": "Mathématiques", "nom": "../x"}]}), 400)
            self.assertTrue((racine / "P2" / "Mathématiques" / "Algo").is_dir())

    def test_archiver_et_ranger_document(self):
        import json, tempfile
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Ingé 1" / "Maths" / "Crypto"
            (d / "DE").mkdir(parents=True)
            (d / "DE" / "td.pdf").write_bytes(b"%PDF")
            (d / "_liens.json").write_text(json.dumps({"documents": {"DE/td.pdf": {"chapitre": "", "exercices": ["x"]}}}), encoding="utf-8")

            def poster(route, corps, m=""):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps(corps).encode(), chemin=route + "?m=" + m)
                serveur_appli.traiter(h, route, racine)
                return h.code

            for chemin in ("Ingé 1", "Ingé 1/Maths", "Ingé 1/Maths/Crypto/DE/td.pdf"):
                self.assertEqual(poster("/api/archiver", {"chemin": chemin, "archive": True}), 200, chemin)
            self.assertEqual(poster("/api/archiver", {"chemin": "Ingé 1/Maths", "archive": False}), 200)
            self.assertEqual(serveur_appli.lire_archives(racine), ["Ingé 1", "Ingé 1/Maths/Crypto/DE/td.pdf"])
            for mauvais in ("..", "Ingé 1/../..", "C:/Windows", "Ingé 1/absent", "", r"Ingé 1\.."):
                self.assertEqual(poster("/api/archiver", {"chemin": mauvais, "archive": True}), 400, mauvais)

            m = "Ingé 1/Maths/Crypto"
            self.assertEqual(poster("/api/document", {"chemin": "DE/td.pdf", "chapitreNouveau": "RSA"}, m), 200)
            liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["documents"]["DE/td.pdf"], {"chapitre": "perso:rsa", "exercices": ["x"]})  # le reste est gardé
            self.assertEqual(liens["chapitresPerso"], [{"id": "perso:rsa", "titre": "RSA"}])
            for mauvais in ("../_liens.json", "DE/absent.pdf", "../../../Maths"):
                self.assertEqual(poster("/api/document", {"chemin": mauvais, "chapitre": "a"}, m), 400, mauvais)

            # Renommer : seul le titre affiché change ; vide = nom du fichier.
            self.assertEqual(poster("/api/renommer", {"chemin": "DE/td.pdf", "titre": "TD Chapitre 1"}, m), 200)
            self.assertEqual(json.loads((d / "_liens.json").read_text(encoding="utf-8"))["documents"]["DE/td.pdf"]["titre"], "TD Chapitre 1")
            self.assertEqual(poster("/api/renommer", {"chemin": "DE/td.pdf", "titre": ""}, m), 200)
            self.assertNotIn("titre", json.loads((d / "_liens.json").read_text(encoding="utf-8"))["documents"]["DE/td.pdf"])
            self.assertEqual(poster("/api/renommer", {"chemin": "../_liens.json", "titre": "x"}, m), 400)

            # Supprimer le chapitre (fusion vers « sans-chapitre ») : il quitte chapitresPerso, sa note suit.
            self.assertEqual(poster("/api/chapitres", {"chapitres": [{"id": "sans-chapitre", "titre": "Sans chapitre", "parties": []}], "fusions": {"perso:rsa": "sans-chapitre"}}, m), 200)
            liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["chapitresPerso"], [])
            self.assertEqual(liens["documents"]["DE/td.pdf"]["chapitre"], "sans-chapitre")

            self.assertEqual(poster("/api/supprimer-matiere", {}, "Ingé 1/Maths/.."), 400)

    def test_correction_liee_a_plusieurs_feuilles(self):
        import json, tempfile
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Ingé 1" / "Maths" / "Crypto"
            d.mkdir(parents=True)
            code, rep = serveur_appli.ranger(racine, "Ingé 1/Maths/Crypto", {"type": "correction", "x": ["DE/td1.pdf", "DE/td2.pdf"]}, "Corrigé TD.pdf", b"%PDF")
            self.assertEqual((code, rep["fichier"]), (200, "Corrections/Corrigé TD.pdf"))
            liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["documents"]["Corrections/Corrigé TD.pdf"]["corrige"], ["DE/td1.pdf", "DE/td2.pdf"])
            h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", chemin="/api/document?m=Ingé 1/Maths/Crypto",
                              corps=json.dumps({"chemin": "Corrections/Corrigé TD.pdf", "corrige": ["DE/td2.pdf"]}).encode())
            serveur_appli.traiter(h, "/api/document", racine)
            liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["documents"]["Corrections/Corrigé TD.pdf"], {"chapitre": "", "corrige": ["DE/td2.pdf"]})

    def test_generer_une_correction(self):
        import json, tempfile
        import claude_appli
        import site_revision
        from pypdf import PdfWriter
        with tempfile.TemporaryDirectory() as t:
            d = Path(t) / "P2" / "Maths" / "Algo"
            (d / "DE").mkdir(parents=True)
            w = PdfWriter()
            w.add_blank_page(200, 200)
            w.write(str(d / "DE" / "TD1.pdf"))
            for mauvais in ("../x.pdf", "DE/absent.pdf", "DE/_extraits/TD1/sommaire.md"):
                self.assertEqual(serveur_appli.corriger(d, "P2/Maths/Algo", mauvais)[0], 400, mauvais)
            lances, vrai = [], claude_appli.lancer
            claude_appli.lancer = lambda action, prompt, ctx, cwd, session, fin=None: lances.append((action, prompt, fin)) or "t1"
            try:
                self.assertEqual(serveur_appli.corriger(d, "P2/Maths/Algo", "DE/TD1.pdf")[0], 200)
            finally:
                claude_appli.lancer = vrai
            action, prompt, fin = lances[0]
            self.assertEqual(action, "correction")
            self.assertIn(str(d / "DE" / "_extraits" / "TD1"), prompt)  # le texte extrait de la feuille, fait au besoin
            self.assertTrue((d / "DE" / "_extraits" / "TD1" / "sommaire.md").exists())
            self.assertIn("TD1.pdf", prompt)  # PDF factice sans texte = feuille scannée : Claude lit les pages en image
            fin({})  # Claude n'a rien écrit : rien n'est relié
            self.assertFalse((d / "_liens.json").exists())
            sortie = d / "Corrections" / "TD1 - correction générée.md"
            sortie.parent.mkdir()
            sortie.write_text("# Correction\n\n$x=1$", encoding="utf-8")
            fin({})
            liens = json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            self.assertEqual(liens["documents"]["Corrections/TD1 - correction générée.md"], {"corrige": ["DE/TD1.pdf"], "genere": True})
            c = site_revision.matiere(d, Path(t) / "sortie")["corrections"]
            self.assertEqual([(x["chemin"], x["fichier"], x["genere"], x["corrige"], x["md"][:12]) for x in c],
                             [("Corrections/TD1 - correction générée.md", "", True, ["DE/TD1.pdf"], "# Correction")])

    def test_notes_et_ressources(self):
        import shutil
        import site_revision
        import importer
        racine = Path(__file__).parent / "_essai_notes"
        shutil.rmtree(racine, ignore_errors=True)
        try:
            d = racine / "P2" / "Maths" / "Algo"
            (d / "Mes cours" / "_originaux").mkdir(parents=True)
            (d / "Ressources").mkdir()
            for n in ("A", "B"):
                (d / "Mes cours" / "_originaux" / f"{n}.pdf").write_bytes(b"%PDF")
                (d / "Mes cours" / f"{n}.md").write_text("# Note\n\n[[page 1]]\n\n## Base\ntexte\n\n## Rang\ntexte", encoding="utf-8")
                importer.extraire(d / "Mes cours" / f"{n}.md")
            (d / "_liens.json").write_text('{"chapitresPerso": [{"id": "perso:ev", "titre": "EV"}], "documents": {'
                                           '"Mes cours/_originaux/A.pdf": {"chapitre": "perso:ev"}, "Mes cours/_originaux/B.pdf": {"chapitre": "perso:ev"}}}', encoding="utf-8")
            (d / "Ressources" / "x.md").write_text("---\nnotion: Base\ntype: graphe\n---\n# Courbe\n\n```graphe\n{}\n```", encoding="utf-8")
            (d / "Ressources" / "y.md").write_text("# Sans en-tête\ntexte", encoding="utf-8")
            mat = site_revision.matiere(d, racine / "sortie")
            mat["chemin"] = "P2/Maths/Algo"
            cles = [c["cle"] for doc in mat["mesCours"] for c in doc["cles"]]
            self.assertTrue(cles and all(c.startswith("Mes cours|") for c in cles))  # même forme que le mod
            vrai = serveur_appli._etat["donnees"]
            serveur_appli._etat["donnees"] = {"matieres": [mat]}
            try:
                t = serveur_appli.titres_chapitres("P2/Maths/Algo")
            finally:
                serveur_appli._etat["donnees"] = vrai
            titres = [t[c] for c in cles]
            self.assertEqual(len(set(titres)), len(titres))  # jamais deux fiches au même nom
            self.assertTrue(all(x.startswith("EV — ") for x in titres))
            self.assertTrue(all(serveur_appli.claude_appli.texte_du_chapitre(d, c) for c in cles))
            r = {x["chemin"]: (x["notion"], x["type"], x["titre"]) for x in mat["ressources"]}
            self.assertEqual(r, {"Ressources/x.md": ("Base", "graphe", "Courbe"), "Ressources/y.md": ("Sans en-tête", "", "Sans en-tête")})
            # cours du prof : la notion est cherchée dans le texte .md de chaque chapitre, pas dans le PDF
            ex = d / "_extraits" / "Cours1"
            ex.mkdir(parents=True)
            (d / "Cours1.pdf").write_bytes(b"%PDF base")
            (ex / "c1.md").write_text("Une BASE de l'espace", encoding="utf-8")
            (ex / "c2.md").write_text("The kernel of f", encoding="utf-8")  # cours en anglais : trouvé par le nom anglais
            (d / "Ressources" / "z.md").write_text("---\nnotion: Noyau\nanglais: kernel\n---\n# N", encoding="utf-8")
            (ex / "chapitres.json").write_text('{"chapitres": [{"n": 1, "titre": "Un", "debut": 1, "fin": 2, "fichier": "c1.md"},'
                                               ' {"n": 2, "titre": "Deux", "debut": 3, "fin": 4, "fichier": "c2.md"}]}', encoding="utf-8")
            ch = {c["titre"]: c.get("notions") for c in site_revision.matiere(d, racine / "sortie")["chapitres"] if c["cours"] >= 0}
            self.assertEqual(ch, {"Un": ["Base"], "Deux": ["Noyau"]})
        finally:
            shutil.rmtree(racine, ignore_errors=True)

    def test_exercices_generes(self):
        import tempfile
        import site_revision
        import claude_appli
        with tempfile.TemporaryDirectory() as t:
            d = Path(t) / "Algo"
            (d / "Exercices générés").mkdir(parents=True)
            (d / "Exercices générés" / "Exercices - 2026-12-06 10h00.md").write_text("# Ex\n\n## Exercice 1", encoding="utf-8")
            (d / "Exercices générés" / "Exercices - 2026-12-06 10h00 - corrigé.md").write_text("# Corrigé", encoding="utf-8")
            e = site_revision.matiere(d, Path(t) / "sortie")["exercices"]
            self.assertEqual([(x["chemin"], x["genere"], x["corrige"]) for x in e], [("Exercices générés/Exercices - 2026-12-06 10h00", True, "# Corrigé")])
            consigne = claude_appli.consigne_generer("exos", d, "Algo", [{"cle": "c", "titre": "EV", "texte": "t.md"}], ["DE/TD1.pdf"], n=4, demande="du rang")
            self.assertIn(str(d / "DE" / "_extraits" / "TD1"), consigne)
            self.assertNotIn("TD1.pdf", consigne)
            self.assertIn("du rang", consigne)
            # un schéma sans chapitre coché : Claude cherche la notion dans les .md de la matière et dit où la retrouver
            r = claude_appli.consigne_generer("ressource", d, "Algo", [], [], demande="les sous-espaces")
            self.assertIn("_extraits", r)
            self.assertIn("source:", r)
            self.assertIn("les sous-espaces", r)

    def test_deplacer_ouvrir_et_note(self):
        import json, tempfile
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            a, b = racine / "Ingé 1" / "Maths" / "A", racine / "Ingé 1" / "Maths" / "B"
            for f, x in {"DE/TD 1.pdf": b"td", "DE/_extraits/TD 1/sommaire.md": b"s", "Cours/Chap.pdf": b"c", "Fiches/f.md": b"md", "Fiches/f.pdf": b"pdf", "Mes cours/N.pdf": b"n", "Mes cours/N.md": b"t",
                         "Mes cours/N.note.json": ('{"img":"' + "a" * 40 + '.png"}').encode(), "Mes cours/_images-notes/" + "a" * 40 + ".png": b"i", "Mes cours/_essais/N (Gemini).md": b"g",
                         "Mes cours/Seule.note.json": b"{}", "Mes cours/perso.pdf": b"p", "Corrections/c.md": b"c"}.items():
                (a / f).parent.mkdir(parents=True, exist_ok=True)
                (a / f).write_bytes(x)
            (b / "DE").mkdir(parents=True)
            (a / "_liens.json").write_text(json.dumps({"documents": {"DE/TD 1.pdf": {"chapitre": "c1", "titre": "TD un"}, "Corrections/c.md": {"corrige": ["DE/TD 1.pdf"]}, "Mes cours/N.pdf": {"titre": "Ma note"}},
                                                       "prives": ["DE/TD 1.pdf"]}), encoding="utf-8")

            def appel(route, corps, m="Ingé 1/Maths/A"):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps(corps).encode(), chemin=route + "?m=" + m)
                serveur_appli.traiter(h, route, racine)
                return h.code, json.loads(h.wfile.getvalue().decode())

            def liens(d):
                return json.loads((d / "_liens.json").read_text(encoding="utf-8"))
            ici, la = "Ingé 1/Maths/A", "Ingé 1/Maths/B"
            with patch("serveur_appli.etat_transcriptions", return_value=[]):
                # refusés : hors de la matière, autre matière inconnue, déjà là, type impossible, nom classé dans Exercices
                for corps, attendu in (({"fichiers": ["../B/x"], "vers": la}, 400), ({"fichiers": ["DE/TD 1.pdf"], "vers": "Ingé 1/Maths/Z"}, 400), ({"fichiers": ["DE/TD 1.pdf"], "vers": ici}, 400),
                                       ({"fichiers": ["_liens.json"], "vers": la}, 400), ({"fichiers": ["Corrections/c.md"], "vers": la, "type": "prof"}, 400), ({"fichiers": ["DE/TD 1.pdf"], "vers": ici, "type": "prof"}, 409)):
                    self.assertEqual(appel("/api/deplacer", corps)[0], attendu, corps)
                # même matière, autre type : les liens suivent
                self.assertEqual(appel("/api/deplacer", {"fichiers": ["DE/TD 1.pdf"], "vers": ici, "type": "perso"}), (200, {"ok": True, "chemin": "Mes cours/TD 1.pdf"}))
                l = liens(a)
                self.assertEqual((l["documents"]["Mes cours/TD 1.pdf"]["titre"], l["documents"]["Corrections/c.md"]["corrige"], l["prives"]), ("TD un", ["Mes cours/TD 1.pdf"], ["Mes cours/TD 1.pdf"]))
                self.assertTrue((a / "Mes cours/_extraits/TD 1/sommaire.md").exists() and not (a / "DE/TD 1.pdf").exists())
                # autre matière : titre et « privé » gardés, chapitre oublié ; jamais d'écrasement
                (b / "Mes cours").mkdir()
                (b / "Mes cours/TD 1.pdf").write_bytes(b"autre")
                self.assertEqual(appel("/api/deplacer", {"fichiers": ["Mes cours/TD 1.pdf"], "vers": la})[0], 409)
                (b / "Mes cours/TD 1.pdf").unlink()
                self.assertEqual(appel("/api/deplacer", {"fichiers": ["Mes cours/TD 1.pdf"], "vers": la})[0], 200)
                self.assertEqual((liens(b)["documents"]["Mes cours/TD 1.pdf"], liens(b)["prives"], liens(a)["prives"]), ({"titre": "TD un"}, ["Mes cours/TD 1.pdf"], []))
                # note faite dans l'appli : transcrite sans bouger, puis déplacée avec tout ce qui va avec
                self.assertEqual(serveur_appli.manuscrit(racine, {"m": ici, "fichier": "Mes cours/N.pdf"}, deplacer=True)[1], "Mes cours/N.pdf")
                note = next(x for x in serveur_appli.site_revision.matiere(a, racine / "_s")["mesCours"] if x["chemin"] == "Mes cours/N.pdf")
                self.assertEqual((note["manuscrit"], note["md"], note["titre"], note["essais"]), (True, "t", "Ma note", {"Gemini": "g"}))
                self.assertEqual(appel("/api/renommer", {"chemin": "Mes cours/Seule.pdf", "titre": "Seule au monde"})[0], 200)  # pas encore de PDF
                self.assertEqual(appel("/api/renommer", {"chemin": "Mes cours/rien.pdf", "titre": "x"})[0], 400)
                # un fichier bloqué : tout revient à sa place
                vrai = serveur_appli.os.replace

                def bloque(x, y):
                    if str(x).endswith("N.note.json"):
                        raise PermissionError("bloqué")
                    return vrai(x, y)
                trois = {"fichiers": ["Mes cours/N.pdf", "Mes cours/N.note.json", "Mes cours/N.md"], "vers": la}
                with patch("serveur_appli.os.replace", bloque):
                    self.assertEqual(appel("/api/deplacer", trois)[0], 500)
                self.assertTrue((a / "Mes cours/N.pdf").exists() and not (b / "Mes cours/N.pdf").exists())
                self.assertEqual(appel("/api/deplacer", trois)[0], 200)
                for f in ("N.pdf", "N.note.json", "N.md", "_essais/N (Gemini).md", "_images-notes/" + "a" * 40 + ".png"):
                    self.assertTrue((b / "Mes cours" / f).exists(), f)
                self.assertEqual(liens(b)["documents"]["Mes cours/N.pdf"], {"titre": "Ma note"})
                # fiche : toutes ses versions
                self.assertEqual(appel("/api/deplacer", {"fichiers": ["Fiches/f"], "vers": la}), (200, {"ok": True, "chemin": "Fiches/f"}))
                self.assertTrue((b / "Fiches/f.md").exists() and (b / "Fiches/f.pdf").exists())
            with patch("serveur_appli.subprocess.Popen") as p:
                self.assertEqual(appel("/api/ouvrir", {"chemin": "Cours/Chap.pdf"})[0], 200)
                self.assertIn('/select,"', p.call_args[0][0])
                self.assertEqual(appel("/api/ouvrir", {"chemin": "../../../x"})[0], 404)
                self.assertEqual(p.call_count, 1)

    def test_images_signalees(self):
        import importer, tempfile
        import claude_appli, docx, pptx
        from PIL import Image
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            (d / "DE").mkdir()
            for nom, taille in (("grande", (340, 174)), ("fleche", (90, 51))):
                Image.new("RGB", taille, nom == "grande" and "red" or "blue").save(d / f"{nom}.png")
            w = docx.Document()
            w.add_paragraph("On note T(n) la complexité.")
            w.add_picture(str(d / "grande.png"))
            w.add_picture(str(d / "fleche.png"))
            w.save(d / "DE" / "TD 2 (a).docx")
            importer.extraire(d / "DE" / "TD 2 (a).docx")
            images = claude_appli.images_feuille(d, "DE/TD 2 (a).docx")
            self.assertEqual(len(images), 1)
            with Image.open(images[0]) as im:
                self.assertEqual(im.size, (340, 174))
            self.assertIn(images[0], claude_appli.consigne_correction(d, "m", "DE/TD 2 (a).docx", [], [], []))
            p = pptx.Presentation()
            p.slides.add_slide(p.slide_layouts[6]).shapes.add_picture(str(d / "grande.png"), 0, 0)
            p.save(d / "DE" / "Diapos.pptx")
            importer.extraire(d / "DE" / "Diapos.pptx")
            self.assertEqual(len(claude_appli.images_feuille(d, "DE/Diapos.pptx")), 1)
            # PDF scanné : l'image de la page est sortie, la correction la lit
            Image.open(d / "grande.png").save(d / "DE" / "Scan.pdf")
            importer.extraire(d / "DE" / "Scan.pdf")
            images = claude_appli.images_feuille(d, "DE/Scan.pdf")
            self.assertEqual(len(images), 1)
            self.assertIn(images[0], claude_appli.consigne_correction(d, "m", "DE/Scan.pdf", [], [], []))
            # un logo (même image sur 3 pages) ne compte pas
            class Ref:
                def __init__(self, n, l, h): self.idnum, self.o = n, {"/Subtype": "/Image", "/Width": l, "/Height": h}
                def get_object(self): return self.o
            logo, schema, puce = Ref(1, 300, 300), Ref(2, 300, 300), Ref(3, 20, 20)
            class Lecteur:
                pages = [{"/Resources": {"/XObject": x}} for x in ({"/L": logo, "/P": puce}, {"/L": logo, "/S": schema}, {"/L": logo})]
            self.assertEqual(importer.pages_avec_image(Lecteur), {2})

    def test_corbeille_fiche_sans_extension(self):
        import json, tempfile
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Ingé 1" / "Maths" / "Crypto"
            (d / "Fiches").mkdir(parents=True)
            for n in ("RSA.md", "RSA.pdf", "RSA 2.md"):
                (d / "Fiches" / n).write_text("x", encoding="utf-8")
            vus, vrai = [], serveur_appli.vers_corbeille
            serveur_appli.vers_corbeille = lambda l: vus.extend(l) or True
            try:
                def poster(fichiers):
                    h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", chemin="/api/corbeille?m=Ingé 1/Maths/Crypto",
                                      corps=json.dumps({"fichiers": fichiers}).encode())
                    serveur_appli.traiter(h, "/api/corbeille", racine)
                    return h.code
                self.assertEqual(poster(["Fiches/RSA"]), 200)
                self.assertEqual(sorted(f.name for f in vus), ["RSA.md", "RSA.pdf"])  # pas « RSA 2 »
                for mauvais in (["Fiches/absent"], ["../../Maths"], ["_liens"], ["Fiches/../_liens.json"]):
                    self.assertEqual(poster(mauvais), 400, mauvais)
            finally:
                serveur_appli.vers_corbeille = vrai

    def test_courbe_devient_une_ressource(self):
        import json, tempfile
        import site_revision
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Ingé 1" / "Maths" / "Crypto"
            d.mkdir(parents=True)

            def poster(corps):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", chemin="/api/courbe?m=Ingé 1/Maths/Crypto", corps=json.dumps(corps).encode())
                serveur_appli.traiter(h, "/api/courbe", racine)
                return h.code, h
            code, h = poster({"notion": "x^2 + 1", "expr": "x^2+1", "tex": True})
            self.assertEqual(code, 200)
            for mauvais in ({"notion": "x", "expr": "x^2"}, {"notion": "ok ok", "expr": "__import__('os')"}, {"notion": "--- x", "expr": "x"},
                            {"notion": "ok ok", "expr": "x", "x": [3, 1]}, {"notion": "ok ok"}):
                self.assertEqual(poster(mauvais)[0], 400, mauvais)
            self.assertEqual(poster({"notion": "x^2 + 1", "expr": "x^2+1", "tex": True})[0], 200)  # même formule : même fichier
            # Un système de droites : le graphe vient de l'appli, vérifié champ par champ ; aucun « \ » ne doit entrer dans le bloc (le rendu des formules le casserait).
            bon = {"fonctions": ["((9)-(1)*x)/(3)"], "verticales": [2], "noms": ["\\alpha + 3\\beta = 9", "x = 2"], "axes": ["α", "β"], "x": [-5, 5], "points": [[2, 1, "solution"]]}
            self.assertEqual(poster({"notion": "\\begin{cases} x=2 \\\\ y=1 \\end{cases}", "graphe": bon, "tex": True})[0], 200)
            for mauvais in ({**bon, "fonctions": ["__import__('os')"]}, {**bon, "verticales": ["a$"]}, {**bon, "curseurs": [{"id": "z", "nom": "z", "min": -5, "max": 5, "val": 0, "pas": 0.1}]},
                            {**bon, "curseurs": [{"id": "u", "nom": "z", "min": 5, "max": -5, "val": 0, "pas": 0.1}]}, {**bon, "axes": ["trop long pour un nom d'axe", "b"]},
                            {**bon, "points": [["x;", 1]]}, {"fonctions": [], "verticales": []}, {**bon, "x": [3, 1]}):
                self.assertEqual(poster({"notion": "ok ok", "graphe": mauvais})[0], 400, mauvais)
            # Inconnue en trop : un curseur (u), les droites et le point en dépendent.
            vivant = {"fonctions": ["((-7)-(-2)*u-(1)*x)/(1)"], "verticales": ["((1)-(0)*u)/(1)"], "noms": ["x₁ + x₂ - 2x₃ = -7"], "axes": ["x₁", "x₂"], "x": [-5, 5],
                      "curseurs": [{"id": "u", "nom": "x₃", "min": -5, "max": 5, "val": 0, "pas": 0.1}], "points": [["(-8.5+(6)*u)", "(1.5+(-4)*u)", "solution"]]}
            self.assertEqual(poster({"notion": "x_1 + x_2 - 2x_3 = -7", "graphe": vivant})[0], 200)
            fichiers = list((d / "Ressources").glob("courbe-*.md"))
            self.assertEqual(len(fichiers), 3)
            blocs = {r["notion"]: r["md"] for r in site_revision.matiere(d, racine / "sortie")["ressources"]}
            systeme = "\\begin{cases} x=2 \\\\ y=1 \\end{cases}"
            self.assertEqual(sorted(blocs), sorted([systeme, "x^2 + 1", "x_1 + x_2 - 2x_3 = -7"]))
            self.assertEqual(json.loads(blocs["x_1 + x_2 - 2x_3 = -7"].split("```graphe")[1].split("```")[0])["curseurs"][0]["id"], "u")
            self.assertIn('"fonctions": ["x^2+1"]', blocs["x^2 + 1"])
            graphe = blocs[systeme].split("```graphe")[1].split("```")[0]
            self.assertNotIn(chr(92), graphe)  # aucun antislash dans le bloc
            self.assertEqual(json.loads(graphe)["verticales"], [2])

    def test_evenements(self):
        import json, tempfile
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "Ingé 1" / "Maths" / "Crypto"
            d.mkdir(parents=True)
            (d / "_echeances.json").write_text(json.dumps([{"id": "1", "titre": "Partiel", "date": "2026-12-08", "type": "Examen", "chapitres": ["x"]}]), encoding="utf-8")

            def poster(corps):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", chemin="/api/evenements", corps=json.dumps(corps).encode())
                serveur_appli.traiter(h, "/api/evenements", racine)
                return h.code

            self.assertEqual(poster({"titre": "TP noté", "type": "TP", "date": "2026-12-10", "heure": "14:00", "matiere": ""}), 200)
            # déplacer le partiel vers « sans matière » : il garde ses chapitres (format du mod)
            self.assertEqual(poster({"id": "1", "titre": "Partiel final", "type": "DE", "date": "2026-12-09", "matiere": ""}), 200)
            self.assertEqual(json.loads((d / "_echeances.json").read_text(encoding="utf-8")), [])
            l = serveur_appli.liste_evenements(racine)
            self.assertEqual([(e["titre"], e["matiere"]) for e in l], [("Partiel final", ""), ("TP noté", "")])
            glob = json.loads((racine / "_echeances.json").read_text(encoding="utf-8"))
            self.assertEqual(next(e for e in glob if e["id"] == "1")["chapitres"], ["x"])
            self.assertEqual(poster({"id": "1", "titre": "Partiel final", "date": "2026-12-09", "matiere": "Ingé 1/Maths/Crypto"}), 200)
            self.assertEqual(serveur_appli.liste_evenements(racine)[0]["matiere"], "Ingé 1/Maths/Crypto")
            self.assertEqual(poster({"id": "1", "supprimer": True}), 200)
            self.assertEqual(len(serveur_appli.liste_evenements(racine)), 1)
            for mauvais in ({"titre": "", "date": "2026-12-10"}, {"titre": "a", "date": "2026-13-40"}, {"titre": "a", "date": "2026-12-10", "heure": "9h"},
                            {"titre": "a", "date": "2026-12-10", "matiere": "../x/y"}, {"id": "../x", "supprimer": True}, {"supprimer": True}):
                self.assertEqual(poster(mauvais), 400, mauvais)
            h = FausseRequete(methode="POST", chemin="/api/evenements", corps=b"{}")  # sans Origin : refusé
            serveur_appli.traiter(h, "/api/evenements", racine)
            self.assertEqual(h.code, 403)

    def test_boite_github(self):
        import base64, json, tempfile
        import boite_github
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            depot = {"evenements/a.json": {"id": "a", "titre": "Oral d’anglais", "type": "Autre", "date": "2026-12-11", "supprimer": True},
                     "evenements/b.json": {"titre": "", "date": "2026-12-11"}}
            effaces = []

            def api(*args, entree=None):
                if args[0] == "-X":
                    effaces.append(args[2].split("contents/")[1])
                    return 0, "{}"
                chemin = args[0].split("contents/")[1]
                if chemin == "evenements":
                    return 0, json.dumps([{"type": "file", "name": k.split("/")[1], "path": k, "sha": "s", "size": 100} for k in depot])
                return 0, json.dumps({"content": base64.b64encode(json.dumps(depot[chemin]).encode("utf-8")).decode()})

            self.assertEqual(boite_github.relever(racine, api), 1)
            self.assertEqual(boite_github.relever(racine, api), 1)  # effacement raté : même id, pas de doublon
            l = serveur_appli.liste_evenements(racine)
            self.assertEqual([(e["id"], e["titre"]) for e in l], [("a", "Oral d’anglais")])
            self.assertEqual(sorted(effaces), ["evenements/a.json"] * 2 + ["evenements/b.json"] * 2)
            self.assertIn("refusé", (racine / "_journal-appli.txt").read_text(encoding="utf-8"))
            self.assertEqual(boite_github.relever(racine, lambda *a: (1, "")), 0)  # boîte vide ou hors ligne
            # la liste pour le téléphone : envoyée une fois, puis seulement si elle change
            envois = []

            def api2(*args, entree=None):
                if args[0] == "-X":
                    envois.append(json.loads(entree))
                    return 0, "{}"
                return 1, ""  # pas encore de evenements.json
            etat = {}
            (racine / "Ingé 1" / "Maths" / "Crypto").mkdir(parents=True)
            boite_github.deposer_listes(racine, api2, etat)
            boite_github.deposer_listes(racine, api2, etat)
            self.assertEqual(len(envois), 2)  # une fois chacun, puis seulement s'ils changent
            liste = json.loads(base64.b64decode(envois[0]["content"]).decode("utf-8"))
            self.assertEqual([e["titre"] for e in liste], ["Oral d’anglais"])
            self.assertNotIn("sha", envois[0])
            mats = json.loads(base64.b64decode(envois[1]["content"]).decode("utf-8"))
            self.assertEqual(mats, [{"chemin": "Ingé 1/Maths/Crypto", "nom": "Crypto", "semestre": ""}])

    def test_semestre_actuel(self):
        import json, tempfile
        from unittest import mock
        import claude_appli
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t) / "cm"
            for m, s in (("Ingé 1/Maths/Crypto", "S5"), ("Ingé 1/Maths/Proba", "S6"), ("P2/Maths/Algèbre", "S4"), ("Ingé 1/Formation générale/LAC", "")):
                (racine / m).mkdir(parents=True)
                if s:
                    (racine / m / "_liens.json").write_text(json.dumps({"semestre": s}), encoding="utf-8")
            (racine / "_archives.json").write_text(json.dumps(["Ingé 1/Maths/Crypto", "Ingé 1/Formation générale/LAC"]), encoding="utf-8")

            def poster(corps):
                h = FausseRequete(origine="http://127.0.0.1:47321", methode="POST", corps=json.dumps(corps).encode(), chemin="/api/dossier")
                serveur_appli.traiter(h, "/api/dossier", racine)
                return h.code

            with mock.patch.object(claude_appli, "DOSSIER_CONFIG", Path(t) / "lad" / "dossier.json"), mock.patch.object(serveur_appli, "apres_evenement", None):
                self.assertEqual(poster({"semestre": "S11"}), 400)
                self.assertEqual(poster({"semestre": "S5"}), 200)
                self.assertEqual(serveur_appli.semestre_actuel(), "S5")
                # S5 sort des archives, S4 et S6 y vont, LAC (sans semestre, archivé à la main) ne bouge pas
                self.assertEqual(sorted(serveur_appli.lire_archives(racine)), ["Ingé 1/Formation générale/LAC", "Ingé 1/Maths/Proba", "P2/Maths/Algèbre"])
                self.assertEqual([m["chemin"] for m in serveur_appli.matieres_du_semestre(racine)], ["Ingé 1/Maths/Crypto"])
                self.assertEqual(poster({"semestre": "S6"}), 200)
                self.assertEqual([m["chemin"] for m in serveur_appli.matieres_du_semestre(racine)], ["Ingé 1/Maths/Proba"])

    def test_routes_du_pont_non_prises(self):
        self.assertFalse(serveur_appli.traiter(FausseRequete(), "/ouvrir", Path(".")))


if __name__ == "__main__":
    unittest.main()


class TestPublicationAuto(unittest.TestCase):
    def test_publie_apres_un_moment_calme_seulement_si_deja_publie(self):
        import json, tempfile
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            d = racine / "P2" / "Maths" / "Algo"
            d.mkdir(parents=True)
            etat = {}
            self.assertFalse(serveur_appli.tour_publication(racine, etat, 0))  # jamais publié : rien d'automatique
            (racine / "_site-config.json").write_text(json.dumps({"url": "https://x.github.io/s/", "empreinte": serveur_appli.empreinte(racine, publie=True)}), encoding="utf-8")
            (racine / "_journal-appli.txt").write_text("x", encoding="utf-8")
            (d / "_flashcards.json").write_text("{}", encoding="utf-8")
            self.assertFalse(serveur_appli.tour_publication(racine, etat, 0))  # journal et progression : rien à publier
            self.assertFalse(serveur_appli.tour_publication(racine, etat, 1000))
            (d / "Cours").mkdir()
            (d / "Cours" / "Chp1.pdf").write_bytes(b"%PDF")
            self.assertFalse(serveur_appli.tour_publication(racine, etat, 1000))  # vient de changer : on attend
            self.assertFalse(serveur_appli.tour_publication(racine, etat, 1030))
            (d / "Cours" / "Chp2.pdf").write_bytes(b"%PDF")  # encore un ajout : le délai repart
            self.assertFalse(serveur_appli.tour_publication(racine, etat, 1060))
            self.assertFalse(serveur_appli.tour_publication(racine, etat, 1120))
            self.assertTrue(serveur_appli.tour_publication(racine, etat, 1060 + serveur_appli.CALME))
            etat["pause"] = 5000  # après un échec (pas de réseau)
            self.assertFalse(serveur_appli.tour_publication(racine, etat, 2000))
            self.assertTrue(serveur_appli.tour_publication(racine, etat, 5001 + serveur_appli.CALME) or serveur_appli.tour_publication(racine, etat, 5002 + serveur_appli.CALME))


class Annotations(unittest.TestCase):
    def test_gardees_a_part_et_chemins_refuses(self):
        import json
        import tempfile
        from urllib.parse import quote
        with tempfile.TemporaryDirectory() as t:
            racine = Path(t)
            (racine / "P2" / "Maths" / "Algo" / "Cours").mkdir(parents=True)
            (racine / "P2" / "Maths" / "Algo" / "Cours" / "C1.pdf").write_bytes(b"%PDF")
            q = "/api/annotations?m=" + quote("P2/Maths/Algo") + "&doc="
            corps = json.dumps({"pages": {"1": [{"o": "stylo", "p": [[1, 2]]}]}}).encode()
            h = FausseRequete(methode="POST", corps=corps, chemin=q + quote("Cours/C1.pdf"))
            self.assertEqual(serveur_appli.annotations(h, racine)[0], 200)
            self.assertTrue((racine / "P2/Maths/Algo/_annotations/Cours ~ C1.pdf.json").is_file())
            self.assertEqual(serveur_appli.annotations(FausseRequete(chemin=q + quote("Cours/C1.pdf")), racine)[1]["pages"]["1"][0]["o"], "stylo")
            for mauvais in ("../../../x.pdf", "_annotations/Cours ~ C1.pdf.json", "Cours/absent.pdf"):
                self.assertEqual(serveur_appli.annotations(FausseRequete(methode="POST", corps=corps, chemin=q + quote(mauvais)), racine)[0], 400)
