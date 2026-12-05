# Construit setup\MyStudies-Setup.exe avec le compilateur C# deja present dans Windows (.NET Framework 4). Rien a telecharger.
$ErrorActionPreference = 'Stop'
$ici = $PSScriptRoot
$app = Join-Path (Split-Path $ici) 'app'
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /target:winexe /codepage:65001 /optimize "/out:$ici\MyStudies-Setup.exe" "/win32icon:$app\icone.ico" `
    "/resource:$app\icone.png,logo.png" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll `
    "$ici\MyStudiesSetup.cs"
if ($LASTEXITCODE) { throw "Compilation ratee." }
Write-Host "OK : $ici\MyStudies-Setup.exe"
