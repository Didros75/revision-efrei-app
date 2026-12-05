# Desinstalle l'appli MyStudies : raccourcis, serveur en fond, code de l'appli et ses fichiers techniques.
# Ne touche JAMAIS aux cours ni aux documents (dossier Claude_Modes) : ils restent sur le PC.
# Lance par le bouton de Reglages (copie dans %TEMP%, car le dossier de l'appli va etre supprime).
# -Essai : montre seulement ce qui serait fait.
param([string]$Racine = '', [switch]$Essai)
$ErrorActionPreference = 'Continue'
$appli = "$env:LOCALAPPDATA\Programs\RevisionEfrei"
$donnees = "$env:LOCALAPPDATA\RevisionEfrei"
# Seulement ce que l'appli a cree elle-meme ; le reste de ce dossier (ex. sauvegardes) est garde.
$aEffacer = @("$donnees\cache", "$donnees\fenetre", "$donnees\dossier.json", "$donnees\gemini.json", "$donnees\transcriptions.json", "$donnees\mise-a-jour.txt")

function Faire([string]$quoi, [scriptblock]$action) {
    if ($Essai) { Write-Output "ESSAI : $quoi" } else { & $action }
}

# Securite : si les cours etaient dans un dossier a effacer, on ne fait rien.
if ($Racine) {
    $r = [IO.Path]::GetFullPath($Racine).TrimEnd('\') + '\'
    foreach ($d in @($appli) + $aEffacer) {
        $p = [IO.Path]::GetFullPath($d).TrimEnd('\') + '\'
        if ($r.StartsWith($p, 'OrdinalIgnoreCase') -or $p.StartsWith($r, 'OrdinalIgnoreCase')) {
            Write-Output "ARRET : les cours ($Racine) sont lies a $d. Rien n'a ete supprime."
            exit 1
        }
    }
}

if (-not $Essai) { Start-Sleep -Seconds 2 }  # laisse le serveur repondre a la fenetre avant de le couper

# 1. Couper le serveur et la fenetre de l'appli
Faire 'couper le serveur et la fenetre' {
    Get-CimInstance Win32_Process -Filter "Name like 'python%'" |
        Where-Object { $_.CommandLine -like '*pont_mystudies*' -or $_.CommandLine -like '*lancer.pyw*' -or $_.CommandLine -like '*pont_claude*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 2  # le moteur de la fenetre (WebView2) lache ses fichiers
}

# 2. Raccourcis : Bureau, menu Demarrer, demarrage de Windows
foreach ($l in (Join-Path ([Environment]::GetFolderPath('Desktop')) 'MyStudies.lnk'),
               (Join-Path ([Environment]::GetFolderPath('Programs')) 'MyStudies.lnk'),
               (Join-Path ([Environment]::GetFolderPath('Startup')) 'MyStudies (serveur).lnk')) {
    if (Test-Path -LiteralPath $l) { Faire "supprimer $l" { Remove-Item -LiteralPath $l -Force } }
}

# 3. Code de l'appli (seulement si c'est bien elle) puis fichiers techniques
if (Test-Path -LiteralPath "$appli\lancer.pyw") {
    Faire "supprimer $appli" {
        for ($i = 0; $i -lt 5 -and (Test-Path -LiteralPath $appli); $i++) {
            Remove-Item -LiteralPath $appli -Recurse -Force -ErrorAction SilentlyContinue
            if (Test-Path -LiteralPath $appli) { Start-Sleep -Seconds 2 }
        }
    }
}
foreach ($d in $aEffacer) {
    if (Test-Path -LiteralPath $d) { Faire "supprimer $d" { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue } }
}
if ((Test-Path -LiteralPath $donnees) -and -not (Get-ChildItem -LiteralPath $donnees -Force | Select-Object -First 1)) {
    Faire "supprimer $donnees (vide)" { Remove-Item -LiteralPath $donnees -Force }
}
if (-not $Essai) {
    Add-Type -AssemblyName PresentationFramework
    $texte = if (Test-Path -LiteralPath $appli) { "Desinstallation incomplete : le dossier $appli n'a pas pu etre supprime (redemarre le PC puis supprime-le). Tes cours et tes documents sont intacts." }
             else { "MyStudies est desinstallee. Tes cours et tes documents sont toujours sur le PC." }
    [System.Windows.MessageBox]::Show($texte, 'MyStudies') | Out-Null
}
