# OneNote de bureau (Office) : liste les sections et pages, ou exporte une section / une page en PDF.
#   onenote.ps1 liste                     -> JSON [{ id, nom, pages: [{ id, titre }] }]
#   onenote.ps1 exporter <id> <sortie.pdf> -> JSON { ok, message }
param([string]$Action = 'liste', [string]$Id = '', [string]$Sortie = '')

[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
try {
  $on = New-Object -ComObject OneNote.Application
  if ($Action -eq 'liste') {
    $xml = ''
    $on.GetHierarchy('', 4, [ref]$xml)  # 4 = jusqu'aux pages
    $doc = [xml]$xml
    $ns = New-Object Xml.XmlNamespaceManager($doc.NameTable)
    $ns.AddNamespace('one', $doc.DocumentElement.NamespaceURI)
    $sections = @()
    foreach ($s in $doc.SelectNodes('//one:Section', $ns)) {
      if ($s.isInRecycleBin -eq 'true' -or $s.isDeletedPages -eq 'true') { continue }
      $chemin = @()
      $p = $s.ParentNode
      while ($p -and $p.LocalName -ne 'Notebooks') {
        if ($p.LocalName -in 'Notebook', 'SectionGroup' -and $p.isRecycleBin -ne 'true') { $chemin = @($p.name) + $chemin }
        $p = $p.ParentNode
      }
      $pages = @($s.SelectNodes('one:Page', $ns) | Where-Object { $_.isInRecycleBin -ne 'true' } | ForEach-Object { [ordered]@{ id = $_.ID; titre = $_.name; modif = $_.lastModifiedTime } })
      $sections += [ordered]@{ id = $s.ID; nom = (($chemin + $s.name) -join ' / '); pages = $pages }
    }
    ConvertTo-Json -InputObject @($sections) -Depth 5 -Compress
  } elseif ($Action -eq 'exporter') {
    if (Test-Path -LiteralPath $Sortie) { Remove-Item -LiteralPath $Sortie -Force }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Sortie) | Out-Null
    $on.Publish($Id, $Sortie, 3, '')  # 3 = PDF
    ConvertTo-Json -Compress -InputObject ([ordered]@{ ok = (Test-Path -LiteralPath $Sortie); message = $Sortie })
  }
} catch {
  ConvertTo-Json -Compress -InputObject ([ordered]@{ ok = $false; message = "OneNote : $($_.Exception.Message)" })
}

