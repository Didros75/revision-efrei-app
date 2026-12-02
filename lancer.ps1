# Ce que lance l'icone : demarre le pont s'il ne tourne pas, puis ouvre l'appli dans une fenetre Edge.
$port = 47321
$pont = "$env:USERPROFILE\.claude\mods\modes-cours-projet\scripts\pont_claude.py"

function Test-Pont { try { Invoke-RestMethod "http://127.0.0.1:$port/ping" -TimeoutSec 1 | Out-Null; $true } catch { $false } }

if (-not (Test-Pont)) {
    $pythonw = Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\pythonw.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
    if (-not $pythonw -or -not (Test-Path $pont)) {
        Add-Type -AssemblyName PresentationFramework
        [System.Windows.MessageBox]::Show("Python ou le pont du mod est introuvable :`n$pont", 'Revision Efrei') | Out-Null
        exit 1
    }
    Start-Process $pythonw "`"$pont`"" -WorkingDirectory "$env:USERPROFILE\OneDrive\Documents\Claude_Modes" -WindowStyle Hidden
    foreach ($i in 1..20) { if (Test-Pont) { break }; Start-Sleep -Milliseconds 250 }
}

$url = "http://127.0.0.1:$port/app/"
$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
if (Test-Path $edge) { Start-Process $edge "--app=$url" } else { Start-Process $url }
