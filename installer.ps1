# Installe ou met a jour l'appli Revision Efrei (relancer = mise a jour).
# Une ligne : gh api repos/Didros75/revision-efrei-app/contents/installer.ps1 -H "Accept: application/vnd.github.raw" | Out-String | iex
$ErrorActionPreference = 'Stop'
$dest = "$env:LOCALAPPDATA\Programs\RevisionEfrei"

foreach ($c in 'git', 'gh') {
    if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { throw "Il manque $c : installe-le puis relance." }
}

if (Test-Path "$dest\.git") {
    git -C $dest pull --ff-only
} else {
    gh repo clone Didros75/revision-efrei-app $dest
}
if ($LASTEXITCODE) { throw "Telechargement de l'appli rate (code $LASTEXITCODE)." }

# Icone Bureau + menu Demarrer
$nom = "R$([char]0xE9)vision Efrei"
$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$w = New-Object -ComObject WScript.Shell
foreach ($dossier in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
    $l = $w.CreateShortcut((Join-Path $dossier "$nom.lnk"))
    $l.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $l.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dest\lancer.ps1`""
    $l.WorkingDirectory = $dest
    $l.Description = 'Appli de revision Efrei'
    if (Test-Path $edge) { $l.IconLocation = "$edge,0" }
    $l.Save()
}

# Le pont tourne en fond des le demarrage de Windows (script du mod, reutilise tel quel)
$demarrage = "$env:USERPROFILE\.claude\mods\modes-cours-projet\scripts\pont_demarrage.ps1"
if (Test-Path $demarrage) { & $demarrage | Out-Null } else { Write-Warning "Mod modes-cours-projet introuvable : pont non ajoute au demarrage." }

# Le pont garde l'ancien serveur_appli.py en memoire : on le redemarre, puis on ouvre l'appli.
Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object CommandLine -like '*pont_claude*' |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
& "$dest\lancer.ps1"

Write-Host "Appli installee dans $dest. Icone '$nom' sur le Bureau et dans le menu Demarrer."
