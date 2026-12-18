# Convertit des fichiers Word / PowerPoint en PDF avec Microsoft Office (pour le site de révision).
# Entrée : un fichier texte (UTF-8) avec une ligne par conversion : <source>|<pdf de sortie>.
param([Parameter(Mandatory = $true)][string]$Liste)

$word = $null
$ppt = $null
try {
  foreach ($ligne in Get-Content -LiteralPath $Liste -Encoding UTF8) {
    if (-not $ligne.Contains('|')) { continue }
    $src, $final = $ligne.Split('|', 2)
    Set-Content -LiteralPath ($Liste + '.cours') -Value $src -Encoding UTF8  # le programme voit ainsi quel document bloque
    # Office refuse parfois d'écrire dans certains dossiers (ex. AppData\Local\...) : on exporte dans TEMP puis on déplace.
    $dest = Join-Path $env:TEMP ([guid]::NewGuid().ToString() + '.pdf')
    try {
      $ext = [IO.Path]::GetExtension($src).ToLower()
      if ($ext -in '.doc', '.docx') {
        if (-not $word) { $word = New-Object -ComObject Word.Application; $word.Visible = $false; $word.DisplayAlerts = 0 }
        $doc = $word.Documents.Open($src, $false, $true)
        $doc.ExportAsFixedFormat($dest, 17)
        $doc.Close(0)
      } elseif ($ext -in '.ppt', '.pptx') {
        if (-not $ppt) { $ppt = New-Object -ComObject PowerPoint.Application }
        $p = $ppt.Presentations.Open($src, $true, $false, $false)
        $p.SaveAs($dest, 32)
        $p.Close()
      }
      Move-Item -LiteralPath $dest -Destination $final -Force
      Write-Output "ok : $src"
    } catch {
      Remove-Item -LiteralPath $dest -ErrorAction SilentlyContinue
      Write-Output "echec : $src : $($_.Exception.Message)"
    }
  }
} finally {
  if ($word) { $word.Quit() }
  if ($ppt) { $ppt.Quit() }
}
