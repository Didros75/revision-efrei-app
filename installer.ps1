# Installe ou met a jour l'appli MyStudies (dossier RevisionEfrei) (relancer = mise a jour).
# Premiere installation : setup\MyStudies-Setup.exe (assistant), qui lance ce script. Sinon, une ligne :
# gh api repos/Didros75/revision-efrei-app/contents/installer.ps1 -H "Accept: application/vnd.github.raw" | Out-String | iex
$ErrorActionPreference = 'Stop'
# Mise a jour lancee depuis l'appli (sans fenetre) : tout est note dans un journal, pour voir ce qui a rate.
if ($env:REVISION_SANS_FENETRE) { Start-Transcript -Path "$env:LOCALAPPDATA\RevisionEfrei\mise-a-jour.txt" -Force | Out-Null }
$dest = "$env:LOCALAPPDATA\Programs\RevisionEfrei"

foreach ($c in 'git', 'gh', 'py') {
    if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { throw "Il manque $c : installe-le puis relance." }
}
$ErrorActionPreference = 'Continue'  # PowerShell 5 : sinon un message de gh sur stderr arrete tout
gh auth status *> $null
$connecte = $LASTEXITCODE -eq 0
if ($connecte) { gh auth setup-git *> $null }  # git utilise le compte de gh : pas de mot de passe demande (le depot est prive)
# Sans console (bouton de l'appli), git n'obtient pas le compte via gh : on lui passe le jeton de gh, pour ce processus seulement.
$jeton = (gh auth token 2>$null | Out-String).Trim()
if ($jeton) {
    $env:GIT_CONFIG_COUNT = '1'
    $env:GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader'
    $env:GIT_CONFIG_VALUE_0 = 'AUTHORIZATION: basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$jeton"))
}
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

# Fenetre (pywebview, moteur Edge WebView2 de Windows), Claude (claude-agent-sdk), lecture des PDF / Word / PowerPoint, export en PDF, icones du site
py -m pip install --user --quiet --disable-pip-version-check pywebview claude-agent-sdk pypdf pymupdf python-docx python-pptx markdown pillow
if ($LASTEXITCODE) { throw "Installation des modules Python ratee (code $LASTEXITCODE)." }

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

# Le serveur de l'appli tourne en fond des le demarrage de Windows 
$startup = [Environment]::GetFolderPath('Startup')
Remove-Item -LiteralPath (Join-Path $startup 'Pont Revision Efrei - Claude.lnk') -ErrorAction SilentlyContinue
$l = $w.CreateShortcut((Join-Path $startup 'MyStudies (serveur).lnk'))
$l.TargetPath = $pythonw
$l.Arguments = "`"$dest\pont_mystudies.py`""
$l.WorkingDirectory = $dest
$l.Description = 'Serveur local de MyStudies (127.0.0.1 seulement)'
$l.Save()

# Le serveur garde l'ancien code en memoire : on le redemarre , puis on ouvre l'appli.
Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -like '*pont_claude*' -or $_.CommandLine -like '*pont_mystudies*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
if ($env:REVISION_SANS_FENETRE -or $env:MYSTUDIES_SANS_LANCER) {
    # Mise a jour lancee depuis l'appli (ou par l'assistant, qui ouvre l'appli lui-meme) : on relance seulement le serveur, la fenetre deja ouverte se recharge toute seule.
    Start-Process $pythonw "`"$dest\pont_mystudies.py`"" -WorkingDirectory $dest -WindowStyle Hidden
} else {
    Start-Process $pythonw "`"$dest\lancer.pyw`""
}

Write-Host "Appli installee dans $dest. Icone '$nom' sur le Bureau et dans le menu Demarrer."
