"""Serveur local de MyStudies (127.0.0.1 seulement, invisible depuis internet) : sert l'appli et ses /api/.
Lancé par l'icône (lancer.pyw) ou au démarrage de Windows (pythonw, sans fenêtre). Remplace le pont du mod.
"""

import os
import socket
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import boite_github
import serveur_appli
from claude_appli import RACINE

PORT = serveur_appli.PORT


def sans_fenetre():
    """Le pont tourne sans console : sans ça, Windows ouvre une fenêtre de terminal vide pour chaque programme qu'il lance
    (Claude, ses commandes, les scripts du mod). Un lancement qui choisit lui-même sa fenêtre (connexion à Claude) n'est pas touché."""
    if sys.platform != "win32":
        return
    avant = subprocess.Popen.__init__

    def init(self, *a, **k):
        if not k.get("creationflags"):
            k["creationflags"] = subprocess.CREATE_NO_WINDOW
        avant(self, *a, **k)
    subprocess.Popen.__init__ = init


class Pont(BaseHTTPRequestHandler):
    def repondre(self):
        chemin = self.path.split("?", 1)[0]
        if chemin == "/ping":  # lancer.pyw vérifie que le serveur tourne
            return serveur_appli.envoyer(self, 200, b'{"ok": true}', "application/json")
        if not serveur_appli.traiter(self, chemin, RACINE):
            serveur_appli.envoyer(self, 404, b"introuvable")

    do_GET = do_POST = repondre

    def log_message(self, *args):
        pass


class Serveur(ThreadingHTTPServer):
    # Un seul serveur à la fois : sous Windows, la réutilisation d'adresse laisserait plusieurs serveurs sur le même port.
    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


if __name__ == "__main__":
    try:
        serveur = Serveur(("127.0.0.1", PORT), Pont)
    except OSError:
        raise SystemExit(0)  # déjà lancé
    sans_fenetre()
    os.chdir(RACINE)
    boite_github.demarrer(RACINE)  # événements ajoutés depuis le téléphone
    serveur.serve_forever()
