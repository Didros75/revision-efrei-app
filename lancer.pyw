"""Ce que lance l'icône « Révision Efrei » (avec pythonw : aucune console).

Démarre le pont s'il ne tourne pas (il reste en fond après), puis ouvre l'appli dans sa propre fenêtre (pywebview,
moteur Edge WebView2 de Windows) avec son icône dans la barre des tâches.
"""

import ctypes
import os
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

import webview

PORT = 47321
ICI = Path(__file__).resolve().parent
PONT = Path.home() / ".claude" / "mods" / "modes-cours-projet" / "scripts" / "pont_claude.py"
DONNEES = Path(os.environ["LOCALAPPDATA"]) / "RevisionEfrei" / "fenetre"  # progression, réglages (localStorage)


def pont_ok() -> bool:
    try:
        urlopen(f"http://127.0.0.1:{PORT}/ping", timeout=1)
        return True
    except OSError:
        return False


def message(texte: str):
    ctypes.windll.user32.MessageBoxW(None, texte, "Révision Efrei", 0x10)


if not pont_ok():
    if not PONT.exists():
        message(f"Le mod modes-cours-projet est introuvable :\n{PONT}")
        sys.exit(1)
    subprocess.Popen([sys.executable, str(PONT)], cwd=str(PONT.parent),
                     creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NO_WINDOW)
    for _ in range(40):
        if pont_ok():
            break
        time.sleep(0.25)
    else:
        message("Le pont ne démarre pas (port 47321). Redémarre le PC puis réessaie.")
        sys.exit(1)

# Notre propre identité dans la barre des tâches (sinon Windows regroupe la fenêtre avec Python).
ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Efrei.RevisionEfrei")
webview.create_window("Révision Efrei", f"http://127.0.0.1:{PORT}/app/", width=1280, height=860, min_size=(380, 500),
                      text_select=True, zoomable=True, background_color="#F6F7F9")
DONNEES.mkdir(parents=True, exist_ok=True)
webview.start(private_mode=False, storage_path=str(DONNEES), icon=str(ICI / "app" / "icone.ico"))
