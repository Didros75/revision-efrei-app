# Installe ou met a jour l'appli MyStudies (dossier RevisionEfrei) (relancer = mise a jour).
# Une ligne : gh api repos/Didros75/revision-efrei-app/contents/installer.ps1 -H "Accept: application/vnd.github.raw" | Out-String | iex
$ErrorActionPreference = 'Stop'
$dest = "$env:LOCALAPPDATA\Programs\RevisionEfrei"

foreach ($c in 'git', 'gh', 'py') {
    if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { throw "Il manque $c : installe-le puis relance." }
}
$ErrorActionPreference = 'Continue'  # PowerShell 5 : sinon un message de gh sur stderr arrete tout
gh auth status *> $null
$connecte = $LASTEXITCODE -eq 0
if ($connecte) { gh auth setup-git *> $null }  # git utilise le compte de gh : pas de mot de passe demande (le depot est prive)
$ErrorActionPreference = 'Stop'
if (-not $connecte) { throw "GitHub n'est pas connecte sur ce PC : tape  gh auth login  (GitHub.com, navigateur), puis relance cette ligne." }
$env:GIT_TERMINAL_PROMPT = '0'  # jamais de question cachee qui bloquerait la mise a jour depuis l'appli
$pythonw = Join-Path (Split-Path (py -c "import sys; print(sys.executable)")) 'pythonw.exe'
if (-not (Test-Path $pythonw)) { throw "pythonw.exe introuvable a cote de Python." }

if (Test-Path "$dest\.git") {
    git -C $dest pull --ff-only
} else {
    gh repo clone Didros75/revision-efrei-app $dest
}
if ($LASTEXITCODE) { throw "Telechargement de l'appli rate (code $LASTEXITCODE)." }

# Fenetre de l'appli (pywebview : moteur Edge WebView2 deja dans Windows) et Claude dans l'appli (claude-agent-sdk)
py -m pip install --user --quiet --disable-pip-version-check pywebview claude-agent-sdk
if ($LASTEXITCODE) { throw "Installation de pywebview / claude-agent-sdk ratee (code $LASTEXITCODE)." }

# Icone Bureau + menu Demarrer : pythonw = aucune console qui s'affiche
$nom = "MyStudies"
# Ancien nom de l'appli : on enleve ses raccourcis pour ne pas avoir deux icones
foreach ($dossier in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
    Remove-Item -LiteralPath (Join-Path $dossier "R$([char]0xE9)vision Efrei.lnk") -ErrorAction SilentlyContinue
}
$w = New-Object -ComObject WScript.Shell
foreach ($dossier in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
    $l = $w.CreateShortcut((Join-Path $dossier "$nom.lnk"))
    $l.TargetPath = $pythonw
    $l.Arguments = "`"$dest\lancer.pyw`""
    $l.WorkingDirectory = $dest
    $l.Description = 'MyStudies : mes cours et revisions'
    $l.IconLocation = "$dest\app\icone.ico,0"
    $l.Save()
}

# Le pont tourne en fond des le demarrage de Windows (script du mod, reutilise tel quel)
$demarrage = "$env:USERPROFILE\.claude\mods\modes-cours-projet\scripts\pont_demarrage.ps1"
if (Test-Path $demarrage) { & $demarrage | Out-Null } else { Write-Warning "Mod modes-cours-projet introuvable : pont non ajoute au demarrage." }

# Le pont garde l'ancien serveur_appli.py en memoire : on le redemarre, puis on ouvre l'appli.
Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object CommandLine -like '*pont_claude*' |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
if ($env:REVISION_SANS_FENETRE) {
    # Mise a jour lancee depuis l'appli : on relance seulement le pont, la fenetre deja ouverte se recharge toute seule.
    $pont = "$env:USERPROFILE\.claude\mods\modes-cours-projet\scripts\pont_claude.py"
    Start-Process $pythonw "`"$pont`"" -WorkingDirectory "$env:USERPROFILE\OneDrive\Documents\Claude_Modes" -WindowStyle Hidden
} else {
    Start-Process $pythonw "`"$dest\lancer.pyw`""
}

Write-Host "Appli installee dans $dest. Icone '$nom' sur le Bureau et dans le menu Demarrer."
