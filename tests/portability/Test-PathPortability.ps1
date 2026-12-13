[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
$files = @()
Push-Location $repoRoot
try {
    $files = @(& git ls-files) + @(& git ls-files --others --exclude-standard)
}
finally {
    Pop-Location
}
$hits = @()

foreach ($relativePath in @($files | Sort-Object -Unique)) {
    if ($relativePath -match '(^|/)(node_modules|dist|output|coverage)/') { continue }
    if ($relativePath -match '^docs/portability/' -or $relativePath -match '^manifests/old-machine-') { continue }
    if ($relativePath -eq 'tests/portability/Test-PathPortability.ps1') { continue }
    if ($relativePath -notmatch '\.(ts|tsx|js|mjs|cjs|json|md|ps1|py|yml|yaml|toml|example)$') { continue }
    $fullPath = Join-Path $repoRoot $relativePath
    if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) { continue }
    if (Select-String -LiteralPath $fullPath -Pattern '[A-Za-z]:[\\/](Users|Documents|Downloads)[\\/]' -Quiet -ErrorAction SilentlyContinue) {
        $hits += $relativePath
    }
}

if ($hits.Count -gt 0) {
    throw "Machine-specific paths found in: $($hits -join ', ')"
}
Write-Host "Path portability check passed."
