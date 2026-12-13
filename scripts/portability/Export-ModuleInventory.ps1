[CmdletBinding()]
param(
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

function Get-RepositoryRoot {
    $root = (& git rev-parse --show-toplevel 2>$null)
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($root)) {
        throw "The script must run inside a Git repository."
    }
    return $root.Trim()
}

function Get-ProjectFiles {
    param([string]$Root)
    Push-Location $Root
    try {
        $tracked = @(& git ls-files)
        $untracked = @(& git ls-files --others --exclude-standard)
        return @($tracked + $untracked | Where-Object { $_ -and $_ -notmatch '(^|/)(node_modules|dist|output|coverage|\.git)/' -and $_ -notmatch '(^|/)\.env($|\.)' } | Sort-Object -Unique)
    }
    finally { Pop-Location }
}

function Test-TextProjectFile {
    param([string]$Path)
    return $Path -match '\.(ts|tsx|js|jsx|mjs|cjs|json|md|ps1|py|yml|yaml|toml|example)$'
}

function Get-EnvironmentInventory {
    param([string]$Root, [string[]]$Files)
    $sources = @{}
    $patterns = @('process\.env\.([A-Z][A-Z0-9_]*)', 'import\.meta\.env\.([A-Z][A-Z0-9_]*)')
    foreach ($relativePath in $Files) {
        if (-not (Test-TextProjectFile $relativePath)) { continue }
        $fullPath = Join-Path $Root $relativePath
        if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) { continue }
        $content = Get-Content -Raw -LiteralPath $fullPath -ErrorAction SilentlyContinue
        if ($null -eq $content) { continue }
        foreach ($pattern in $patterns) {
            foreach ($match in [regex]::Matches($content, $pattern)) {
                $name = $match.Groups[1].Value
                if (-not $sources.ContainsKey($name)) { $sources[$name] = New-Object System.Collections.Generic.HashSet[string] }
                [void]$sources[$name].Add($relativePath.Replace('\', '/'))
            }
        }
        if ($relativePath -match '\.env\..*example$|\.env\.example$|(^|/)\.env\.example$') {
            foreach ($line in ($content -split "`r?`n")) {
                if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=') {
                    $name = $Matches[1]
                    if (-not $sources.ContainsKey($name)) { $sources[$name] = New-Object System.Collections.Generic.HashSet[string] }
                    [void]$sources[$name].Add($relativePath.Replace('\', '/'))
                }
            }
        }
    }
    $result = @()
    foreach ($name in @($sources.Keys | Sort-Object)) {
        $secret = $name -match '(PASSWORD|TOKEN|COOKIE|SECRET|API_KEY|LICENSE_KEY|CREDENTIAL)'
        $result += [ordered]@{ name = $name; sensitivity = if ($secret) { "SECRET" } else { "NON_SECRET_OR_CONFIGURATION" }; sources = @($sources[$name] | Sort-Object) }
    }
    return $result
}

function Get-AutomationInventory {
    param([string]$Root, [string[]]$Files)
    $items = @()
    foreach ($path in @($Files | Where-Object { $_ -match '^server/scripts/' } | Sort-Object)) {
        $name = [System.IO.Path]::GetFileName($path)
        $capability = "LOCAL_OR_READ_ONLY"
        if ($name -match '(delete|restore|create|fix|update|sync|transfer|move|resync|repair|batch|clone|add-)') { $capability = "EXTERNAL_WRITE_CAPABLE" }
        elseif ($name -match '(maintenance|clean)') { $capability = "LOCAL_DESTRUCTIVE_CAPABLE" }
        $items += [ordered]@{ id = ($path -replace '[^A-Za-z0-9._/-]', '-'); path = $path; classification = "MODULE_REQUIRED"; capability = $capability; validation = if ($capability -eq "EXTERNAL_WRITE_CAPABLE") { "Dry-run or read-only inspection required before approval" } else { "Local execution or static inspection" } }
    }
    return $items
}

function Get-BrowserInventory {
    param([string]$Root, [string[]]$Files)
    $items = @()
    foreach ($path in $Files) {
        if (-not (Test-TextProjectFile $path)) { continue }
        $fullPath = Join-Path $Root $path
        if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) { continue }
        if (Select-String -LiteralPath $fullPath -Pattern 'playwright|storageState|chromium|firefox|webkit' -Quiet -ErrorAction SilentlyContinue) {
            $items += [ordered]@{ path = $path; classification = "MODULE_REQUIRED"; sensitivity = if ($path -match 'storage|state') { "MAY_REFERENCE_PRIVATE_STATE" } else { "NORMAL" } }
        }
    }
    return @($items | Sort-Object { $_.path })
}

function Get-ExternalHosts {
    param([string]$Root, [string[]]$Files)
    $hosts = New-Object System.Collections.Generic.HashSet[string]
    foreach ($path in $Files) {
        if (-not (Test-TextProjectFile $path)) { continue }
        $fullPath = Join-Path $Root $path
        if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) { continue }
        $content = Get-Content -Raw -LiteralPath $fullPath -ErrorAction SilentlyContinue
        if ($null -eq $content) { continue }
        foreach ($match in [regex]::Matches($content, 'https?://[A-Za-z0-9.-]+')) {
            try { [void]$hosts.Add(([uri]$match.Value).Host.ToLowerInvariant()) } catch { }
        }
    }
    return @($hosts | Sort-Object)
}

function Get-HardCodedPathFiles {
    param([string]$Root, [string[]]$Files)
    $hits = @()
    foreach ($path in $Files) {
        if (-not (Test-TextProjectFile $path)) { continue }
        $fullPath = Join-Path $Root $path
        if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) { continue }
        if (Select-String -LiteralPath $fullPath -Pattern '[A-Za-z]:[\\/](Users|Documents|Downloads)[\\/]' -Quiet -ErrorAction SilentlyContinue) { $hits += $path }
    }
    return @($hits | Sort-Object -Unique)
}

function Backup-ExistingFile {
    param([string]$ProjectName, [string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backupRoot = Join-Path $env:LOCALAPPDATA "ModulePortabilityBackups/$ProjectName/$stamp"
    New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
    Copy-Item -LiteralPath $Path -Destination (Join-Path $backupRoot ([System.IO.Path]::GetFileName($Path)))
}

function Write-JsonSafely {
    param([string]$ProjectName, [string]$Path, [object]$Value)
    $json = $Value | ConvertTo-Json -Depth 20
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
        $existing = Get-Content -Raw -LiteralPath $Path
        if ($existing.Trim() -eq $json.Trim()) { return }
        if (-not $DryRun) { Backup-ExistingFile -ProjectName $ProjectName -Path $Path }
    }
    if ($DryRun) { Write-Host "DRY-RUN would write $Path"; return }
    [System.IO.File]::WriteAllText($Path, $json + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
}

$repoRoot = Get-RepositoryRoot
$serverPackagePath = Join-Path $repoRoot 'server/package.json'
if (-not (Test-Path -LiteralPath $serverPackagePath)) { throw "Missing server/package.json." }
$serverPackage = Get-Content -Raw -LiteralPath $serverPackagePath | ConvertFrom-Json
$projectName = [string]$serverPackage.name -replace '-server$', ''
$files = Get-ProjectFiles -Root $repoRoot
$environment = Get-EnvironmentInventory -Root $repoRoot -Files $files
$automations = Get-AutomationInventory -Root $repoRoot -Files $files
$browser = Get-BrowserInventory -Root $repoRoot -Files $files
$hosts = Get-ExternalHosts -Root $repoRoot -Files $files
$hardPaths = Get-HardCodedPathFiles -Root $repoRoot -Files $files
$manifestRoot = Join-Path $repoRoot 'manifests'
if (-not $DryRun) { New-Item -ItemType Directory -Force -Path $manifestRoot | Out-Null }
$schemaProperties = [ordered]@{}
foreach ($item in $environment) { $schemaProperties[$item.name] = [ordered]@{ type = "string"; description = "Discovered in: $($item.sources -join ', ')"; "x-sensitivity" = $item.sensitivity } }
$environmentSchema = [ordered]@{ '$schema' = 'https://json-schema.org/draft/2020-12/schema'; title = "$projectName environment variables"; type = "object"; additionalProperties = $false; properties = $schemaProperties; required = @(); "x-note" = "Required variables depend on the selected workflow. Values are never stored in this manifest." }
$packageScripts = [ordered]@{}
foreach ($relativePackage in @('client/package.json', 'server/package.json')) { $fullPackage = Join-Path $repoRoot $relativePackage; if (Test-Path -LiteralPath $fullPackage) { $package = Get-Content -Raw -LiteralPath $fullPackage | ConvertFrom-Json; $packageScripts[$relativePackage] = $package.scripts } }
$components = [ordered]@{ project = $projectName; classification = "MODULE_REQUIRED"; repositoryRoot = "."; components = @([ordered]@{ id = "client"; path = "client"; purpose = "React/Vite user interface"; classification = "MODULE_REQUIRED" }, [ordered]@{ id = "server"; path = "server"; purpose = "Nest-based API and automation services"; classification = "MODULE_REQUIRED" }, [ordered]@{ id = "shared"; path = "shared"; purpose = "Cross-package TypeScript contracts and helpers"; classification = "MODULE_REQUIRED" }); externalHosts = $hosts; hardCodedPathFiles = $hardPaths }
$tools = [ordered]@{ project = $projectName; packageManager = "npm"; lockfiles = @("client/package-lock.json", "server/package-lock.json"); required = @("git", "node", "npm", "PowerShell 7", "Codex CLI"); conditional = @("Docker Desktop", "Python", "Chromium/Playwright"); packageScripts = $packageScripts }
$secretItems = @($environment | Where-Object { $_.sensitivity -eq 'SECRET' } | ForEach-Object { [ordered]@{ variable = $_.name; value = "[REDACTED]"; sources = $_.sources; destination = "local ignored environment file" } })
Write-JsonSafely -ProjectName $projectName -Path (Join-Path $manifestRoot 'module-environment.schema.json') -Value $environmentSchema
Write-JsonSafely -ProjectName $projectName -Path (Join-Path $manifestRoot 'module-automations.json') -Value ([ordered]@{ project = $projectName; items = $automations })
Write-JsonSafely -ProjectName $projectName -Path (Join-Path $manifestRoot 'module-browser.json') -Value ([ordered]@{ project = $projectName; dedicatedProfile = "ModuleAutomation-$projectName"; files = $browser })
Write-JsonSafely -ProjectName $projectName -Path (Join-Path $manifestRoot 'module-components.json') -Value $components
Write-JsonSafely -ProjectName $projectName -Path (Join-Path $manifestRoot 'module-tools.json') -Value $tools
Write-JsonSafely -ProjectName $projectName -Path (Join-Path $manifestRoot 'module-secrets.json') -Value ([ordered]@{ project = $projectName; valuesStored = $false; items = $secretItems })
Write-Host "Inventory complete for $projectName. Files inspected: $($files.Count); environment names: $($environment.Count); automations: $($automations.Count)."
