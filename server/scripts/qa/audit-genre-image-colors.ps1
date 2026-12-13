param(
  [string]$OutDir = "output/qa/live/genre-color-audit-2026-06-22"
)

Add-Type -AssemblyName System.Drawing

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$units = Get-Content -Raw "output/qa/live/classe-live-units-current.json" | ConvertFrom-Json
$roman = Get-Content -Raw "output/qa/live/fix-hidden-worksheet-content-list-2026-06-22-roman-verify/target-worksheets.json" | ConvertFrom-Json
$short = Get-Content -Raw "output/qa/live/fix-hidden-worksheet-content-list-2026-06-22-short-story/target-worksheets.json" | ConvertFrom-Json

function Clean-Title([string]$value) {
  if ($null -eq $value) {
    return ""
  }

  return (($value -replace '[\s"''״׳`/:\-–—()\[\],.]+', '') -replace 'ואדי', 'וואדי').Trim()
}

function Get-WorkPart([string]$value) {
  if ($null -eq $value) {
    return ""
  }

  return (($value -split '/')[0]).Trim()
}

function Find-Unit($title) {
  $titleKey = Clean-Title (Get-WorkPart $title)
  $matches = @(
    $units | Where-Object {
      (Clean-Title $_.name).Contains($titleKey) -or
      $titleKey.Contains((Clean-Title (Get-WorkPart $_.name)))
    }
  )

  if ($matches.Count -eq 0) {
    return $null
  }

  return $matches |
    Sort-Object @{ Expression = { [Math]::Abs((Clean-Title $_.name).Length - $titleKey.Length) } } |
    Select-Object -First 1
}

function Convert-RgbToHsv($r, $g, $b) {
  $rf = $r / 255.0
  $gf = $g / 255.0
  $bf = $b / 255.0
  $max = [Math]::Max($rf, [Math]::Max($gf, $bf))
  $min = [Math]::Min($rf, [Math]::Min($gf, $bf))
  $delta = $max - $min

  if ($delta -eq 0) {
    $hue = 0
  } elseif ($max -eq $rf) {
    $hue = 60 * ((($gf - $bf) / $delta) % 6)
  } elseif ($max -eq $gf) {
    $hue = 60 * ((($bf - $rf) / $delta) + 2)
  } else {
    $hue = 60 * ((($rf - $gf) / $delta) + 4)
  }

  if ($hue -lt 0) {
    $hue += 360
  }

  $saturation = if ($max -eq 0) { 0 } else { $delta / $max }
  return @{
    h = $hue
    s = $saturation
    v = $max
  }
}

function Convert-ToHexColor($r, $g, $b) {
  return ('#{0:X2}{1:X2}{2:X2}' -f [int]$r, [int]$g, [int]$b)
}

function Get-BitmapColorSummary($bitmap) {
  $step = [Math]::Max(1, [int][Math]::Ceiling([Math]::Max($bitmap.Width, $bitmap.Height) / 220.0))
  $sumR = 0.0
  $sumG = 0.0
  $sumB = 0.0
  $count = 0
  $satR = 0.0
  $satG = 0.0
  $satB = 0.0
  $satWeight = 0.0
  $buckets = @{}

  for ($y = 0; $y -lt $bitmap.Height; $y += $step) {
    for ($x = 0; $x -lt $bitmap.Width; $x += $step) {
      $color = $bitmap.GetPixel($x, $y)
      if ($color.A -lt 64) {
        continue
      }

      $hsv = Convert-RgbToHsv $color.R $color.G $color.B
      if ($hsv.v -lt 0.04 -or $hsv.v -gt 0.98) {
        continue
      }

      $sumR += $color.R
      $sumG += $color.G
      $sumB += $color.B
      $count += 1

      if ($hsv.s -gt 0.22 -and $hsv.v -gt 0.16 -and $hsv.v -lt 0.94) {
        $weight = [Math]::Pow($hsv.s, 1.2) * (0.45 + $hsv.v)
        $satR += $color.R * $weight
        $satG += $color.G * $weight
        $satB += $color.B * $weight
        $satWeight += $weight

        $qr = [int]([Math]::Floor($color.R / 16) * 16 + 8)
        $qg = [int]([Math]::Floor($color.G / 16) * 16 + 8)
        $qb = [int]([Math]::Floor($color.B / 16) * 16 + 8)
        $key = "$qr,$qg,$qb"
        if (-not $buckets.ContainsKey($key)) {
          $buckets[$key] = [pscustomobject]@{
            r = $qr
            g = $qg
            b = $qb
            weight = 0.0
            count = 0
          }
        }

        $buckets[$key].weight += $weight
        $buckets[$key].count += 1
      }
    }
  }

  $average = if ($count -gt 0) {
    Convert-ToHexColor ($sumR / $count) ($sumG / $count) ($sumB / $count)
  } else {
    "#000000"
  }

  $saturatedAverage = if ($satWeight -gt 0) {
    Convert-ToHexColor ($satR / $satWeight) ($satG / $satWeight) ($satB / $satWeight)
  } else {
    $average
  }

  $dominant = @(
    $buckets.Values |
      Sort-Object weight -Descending |
      Select-Object -First 5 |
      ForEach-Object {
        [pscustomobject]@{
          hex = Convert-ToHexColor $_.r $_.g $_.b
          weight = [Math]::Round($_.weight, 2)
          count = $_.count
        }
      }
  )

  return [pscustomobject]@{
    average = $average
    saturatedAverage = $saturatedAverage
    dominant = $dominant
  }
}

function Get-RightPanelColorSummary($bitmap) {
  $startX = [int]($bitmap.Width * 0.66)
  $endX = [int]($bitmap.Width * 0.96)
  $startY = [int]($bitmap.Height * 0.12)
  $endY = [int]($bitmap.Height * 0.88)
  $step = [Math]::Max(1, [int][Math]::Ceiling([Math]::Max($bitmap.Width, $bitmap.Height) / 180.0))
  $sumR = 0.0
  $sumG = 0.0
  $sumB = 0.0
  $weightSum = 0.0
  $buckets = @{}

  for ($y = $startY; $y -lt $endY; $y += $step) {
    for ($x = $startX; $x -lt $endX; $x += $step) {
      $color = $bitmap.GetPixel($x, $y)
      if ($color.A -lt 64) {
        continue
      }

      $hsv = Convert-RgbToHsv $color.R $color.G $color.B
      if ($hsv.s -lt 0.18 -or $hsv.v -lt 0.18 -or $hsv.v -gt 0.92) {
        continue
      }

      $weight = [Math]::Pow($hsv.s, 1.15) * (0.5 + $hsv.v)
      $sumR += $color.R * $weight
      $sumG += $color.G * $weight
      $sumB += $color.B * $weight
      $weightSum += $weight

      $qr = [int]([Math]::Floor($color.R / 8) * 8 + 4)
      $qg = [int]([Math]::Floor($color.G / 8) * 8 + 4)
      $qb = [int]([Math]::Floor($color.B / 8) * 8 + 4)
      $key = "$qr,$qg,$qb"
      if (-not $buckets.ContainsKey($key)) {
        $buckets[$key] = [pscustomobject]@{
          r = $qr
          g = $qg
          b = $qb
          weight = 0.0
          count = 0
        }
      }

      $buckets[$key].weight += $weight
      $buckets[$key].count += 1
    }
  }

  $weightedAverage = if ($weightSum -gt 0) {
    Convert-ToHexColor ($sumR / $weightSum) ($sumG / $weightSum) ($sumB / $weightSum)
  } else {
    "#000000"
  }

  $dominant = @(
    $buckets.Values |
      Sort-Object weight -Descending |
      Select-Object -First 5 |
      ForEach-Object {
        [pscustomobject]@{
          hex = Convert-ToHexColor $_.r $_.g $_.b
          weight = [Math]::Round($_.weight, 2)
          count = $_.count
        }
      }
  )

  return [pscustomobject]@{
    weightedAverage = $weightedAverage
    dominant = $dominant
  }
}

$targets = @()
foreach ($group in ($roman.worksheets | Group-Object sectionTitle)) {
  $targets += [pscustomobject]@{
    genre = "roman"
    title = $group.Name
    count = $group.Count
  }
}
foreach ($group in ($short.worksheets | Group-Object sectionTitle)) {
  $targets += [pscustomobject]@{
    genre = "short-story"
    title = $group.Name
    count = $group.Count
  }
}

$client = New-Object System.Net.WebClient
$results = @()
$thumbs = @()

foreach ($target in $targets) {
  $unit = Find-Unit $target.title
  $url = if ($unit) { [string]$unit.imageUrl } else { "" }
  $analysis = $null
  $bitmap = $null

  if ($url) {
    $bytes = $client.DownloadData($url)
    $fileName = "$($target.genre)-$($target.title -replace '[\\/:*?""<>|]', '_').jpg"
    [IO.File]::WriteAllBytes((Join-Path $OutDir $fileName), $bytes)
    $stream = [IO.MemoryStream]::new($bytes)
    $image = [Drawing.Image]::FromStream($stream)
    $bitmap = [Drawing.Bitmap]::new($image)
    $analysis = Get-BitmapColorSummary $bitmap
    $panelAnalysis = Get-RightPanelColorSummary $bitmap
    $thumbs += [pscustomobject]@{
      genre = $target.genre
      title = $target.title
      bitmap = $bitmap
      analysis = $analysis
    }
  }

  $results += [pscustomobject]@{
    genre = $target.genre
    title = $target.title
    worksheetCount = $target.count
    matchedUnitId = if ($unit) { $unit.id } else { $null }
    matchedUnitGenre = if ($unit) { $unit.genre } else { $null }
    imageUrl = $url
    colors = $analysis
    rightPanelColors = if ($url) { $panelAnalysis } else { $null }
  }
}

$cellWidth = 360
$cellHeight = 260
$columns = 3
$rows = [Math]::Ceiling($thumbs.Count / $columns)
$sheet = [Drawing.Bitmap]::new($cellWidth * $columns, $cellHeight * $rows)
$graphics = [Drawing.Graphics]::FromImage($sheet)
$graphics.Clear([Drawing.Color]::White)
$font = [Drawing.Font]::new("Arial", 10)
$smallFont = [Drawing.Font]::new("Arial", 7)
$textBrush = [Drawing.SolidBrush]::new([Drawing.Color]::Black)

for ($index = 0; $index -lt $thumbs.Count; $index += 1) {
  $item = $thumbs[$index]
  $column = $index % $columns
  $row = [Math]::Floor($index / $columns)
  $x = $column * $cellWidth
  $y = $row * $cellHeight
  $graphics.DrawString("$($item.genre) | $($item.title)", $font, $textBrush, $x + 8, $y + 8)

  $ratio = [Math]::Min(320.0 / $item.bitmap.Width, 145.0 / $item.bitmap.Height)
  $width = [int]($item.bitmap.Width * $ratio)
  $height = [int]($item.bitmap.Height * $ratio)
  $graphics.DrawImage($item.bitmap, $x + 8, $y + 32, $width, $height)

  $colors = @($item.analysis.saturatedAverage) + @($item.analysis.dominant | ForEach-Object { $_.hex })
  for ($swatchIndex = 0; $swatchIndex -lt [Math]::Min(6, $colors.Count); $swatchIndex += 1) {
    $hex = $colors[$swatchIndex]
    $color = [Drawing.ColorTranslator]::FromHtml($hex)
    $swatchBrush = [Drawing.SolidBrush]::new($color)
    $graphics.FillRectangle($swatchBrush, $x + 8 + ($swatchIndex * 54), $y + 190, 46, 24)
    $graphics.DrawRectangle([Drawing.Pens]::Black, $x + 8 + ($swatchIndex * 54), $y + 190, 46, 24)
    $graphics.DrawString($hex, $smallFont, $textBrush, $x + 8 + ($swatchIndex * 54), $y + 218)
    $swatchBrush.Dispose()
  }
}

$sheet.Save((Join-Path $OutDir "contact-sheet.jpg"), [Drawing.Imaging.ImageFormat]::Jpeg)
$results | ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8 (Join-Path $OutDir "colors.json")

$genreSummary = @(
  $results | Group-Object genre | ForEach-Object {
    [pscustomobject]@{
      genre = $_.Name
      count = $_.Count
      saturatedAverages = @($_.Group | ForEach-Object { $_.colors.saturatedAverage })
      dominantFirst = @($_.Group | ForEach-Object { $_.colors.dominant[0].hex })
      rightPanelAverages = @($_.Group | ForEach-Object { $_.rightPanelColors.weightedAverage })
      rightPanelDominantFirst = @($_.Group | ForEach-Object { $_.rightPanelColors.dominant[0].hex })
    }
  }
)
$genreSummary | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $OutDir "genre-summary.json")
$genreSummary | ConvertTo-Json -Depth 5
