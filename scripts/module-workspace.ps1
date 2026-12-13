[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet("audit", "bootstrap", "restore", "secret-status", "export-secrets", "import-secrets", "provision-secrets", "sync", "snapshot", "validate", "compare", "auth-status", "status")]
    [string]$Command = "status",

    [switch]$DryRun,

    [string]$OtherRoot,

    [string]$BundlePath
)

$ErrorActionPreference = "Stop"
$script:Failures = New-Object System.Collections.Generic.List[string]
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$serverPackagePath = Join-Path $repoRoot "server/package.json"

if (-not (Test-Path -LiteralPath $serverPackagePath -PathType Leaf)) {
    throw "Missing server/package.json under $repoRoot"
}

$serverPackage = Get-Content -Raw -LiteralPath $serverPackagePath | ConvertFrom-Json
$projectName = ([string]$serverPackage.name) -replace '-server$', ''
$localStateRoot = Join-Path $repoRoot ".module-local"
$browserProfileRoot = Join-Path $repoRoot "browser-profiles/ModuleAutomation-$projectName"

function Write-Section {
    param([string]$Title)
    Write-Host ""
    Write-Host "== $Title ==" -ForegroundColor Cyan
}

function Get-CommandVersion {
    param([string]$Name, [string[]]$Arguments = @("--version"))
    $commandInfo = Get-Command $Name -ErrorAction SilentlyContinue
    if (-not $commandInfo) { return $null }
    try {
        return ((& $Name @Arguments 2>&1 | Out-String).Trim())
    }
    catch {
        return "installed-version-unavailable"
    }
}

function Invoke-CheckedCommand {
    param(
        [string]$Label,
        [string]$Executable,
        [string[]]$Arguments,
        [string]$WorkingDirectory = $repoRoot,
        [switch]$ExecuteInDryRun
    )
    Write-Host "[$Label] $Executable $($Arguments -join ' ')"
    if ($DryRun -and -not $ExecuteInDryRun) { return }
    Push-Location $WorkingDirectory
    try {
        & $Executable @Arguments
        if ($LASTEXITCODE -ne 0) {
            throw "$Label failed with exit code $LASTEXITCODE"
        }
    }
    finally {
        Pop-Location
    }
}

function Add-Failure {
    param([string]$Message)
    $script:Failures.Add($Message)
    Write-Host "FAIL: $Message" -ForegroundColor Red
}

function Test-RequiredPath {
    param([string]$RelativePath)
    $fullPath = Join-Path $repoRoot $RelativePath
    if (Test-Path -LiteralPath $fullPath) {
        Write-Verbose "Found $RelativePath"
        return
    }
    Add-Failure "Missing required path: $RelativePath"
}

function Get-GitState {
    Push-Location $repoRoot
    try {
        $status = @(& git status --porcelain=v1)
        return [ordered]@{
            branch = (& git branch --show-current).Trim()
            commit = (& git rev-parse HEAD).Trim()
            upstream = ((& git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>$null) | Out-String).Trim()
            dirty = $status.Count -gt 0
            dirtyPathCount = $status.Count
        }
    }
    finally { Pop-Location }
}

function Get-EnvironmentNameState {
    $schemaPath = Join-Path $repoRoot "manifests/module-environment.schema.json"
    if (-not (Test-Path -LiteralPath $schemaPath)) { return @() }
    $schema = Get-Content -Raw -LiteralPath $schemaPath | ConvertFrom-Json
    $envPath = Join-Path $repoRoot "server/.env"
    $present = @{}
    if (Test-Path -LiteralPath $envPath -PathType Leaf) {
        foreach ($line in Get-Content -LiteralPath $envPath) {
            if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
                $present[$Matches[1]] = -not [string]::IsNullOrWhiteSpace($Matches[2])
            }
        }
    }
    $items = @()
    foreach ($property in $schema.properties.PSObject.Properties) {
        if ($property.Value.'x-sensitivity' -ne 'SECRET') { continue }
        $items += [ordered]@{
            name = $property.Name
            destination = "server/.env"
            present = $present.ContainsKey($property.Name)
            nonEmpty = $present.ContainsKey($property.Name) -and $present[$property.Name]
        }
    }
    return $items
}

function Invoke-Audit {
    $scriptPath = Join-Path $repoRoot "scripts/portability/Export-ModuleInventory.ps1"
    $arguments = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $scriptPath)
    if ($DryRun) { $arguments += "-DryRun" }
    Invoke-CheckedCommand -Label "inventory" -Executable "powershell" -Arguments $arguments -ExecuteInDryRun
}

function Invoke-Bootstrap {
    Write-Section "Bootstrap preflight"
    $requiredTools = @("git", "node", "npm", "codex")
    foreach ($tool in $requiredTools) {
        $version = Get-CommandVersion -Name $tool
        if ($version) { Write-Host "${tool}: $version" }
        else { Add-Failure "Required tool is missing: $tool" }
    }
    if (-not (Get-Command pwsh -ErrorAction SilentlyContinue)) {
        Add-Failure "PowerShell 7 (pwsh) is missing. Installation requires approval."
    }

    Write-Host "Would prepare: $localStateRoot"
    Write-Host "Would prepare: $browserProfileRoot"
    Write-Host "Would install dependencies from client/package-lock.json and server/package-lock.json"
    if ($DryRun) {
        if ($script:Failures.Count -gt 0) { throw "Bootstrap preflight failed." }
        return
    }
    if ($script:Failures.Count -gt 0) { throw "Bootstrap preflight failed." }

    New-Item -ItemType Directory -Force -Path $localStateRoot, $browserProfileRoot | Out-Null
    Invoke-CheckedCommand -Label "server npm ci" -Executable "npm" -Arguments @("ci") -WorkingDirectory (Join-Path $repoRoot "server")
    Invoke-CheckedCommand -Label "client npm ci" -Executable "npm" -Arguments @("ci") -WorkingDirectory (Join-Path $repoRoot "client")
}

function Invoke-Restore {
    Write-Section "Restore project-scoped state"
    Write-Host "Repository config: .codex/config.toml"
    Write-Host "Repository skills: .agents/skills"
    Write-Host "Repository agents: .codex/agents"
    Write-Host "Local browser profile: $browserProfileRoot"
    if ($DryRun) { return }

    New-Item -ItemType Directory -Force -Path $localStateRoot, $browserProfileRoot | Out-Null
    $mappingPath = Join-Path $localStateRoot "paths.json"
    if (Test-Path -LiteralPath $mappingPath) {
        $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
        $backupRoot = Join-Path $env:LOCALAPPDATA "ModulePortabilityBackups/$projectName/$stamp"
        New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
        Copy-Item -LiteralPath $mappingPath -Destination (Join-Path $backupRoot "paths.json")
    }
    $mapping = [ordered]@{
        repositoryRoot = $repoRoot
        browserProfile = $browserProfileRoot
        generatedAt = (Get-Date).ToString("o")
    } | ConvertTo-Json
    [System.IO.File]::WriteAllText($mappingPath, $mapping + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
}

function Invoke-ProvisionSecrets {
    param([ValidateSet("Status", "Export", "Import")][string]$Operation)
    $scriptPath = Join-Path $repoRoot "scripts/Provision-ModuleSecrets.ps1"
    $arguments = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $scriptPath, "-Operation", $Operation)
    if ($DryRun) { $arguments += "-DryRun" }
    if (-not [string]::IsNullOrWhiteSpace($BundlePath)) { $arguments += @("-BundlePath", $BundlePath) }
    Invoke-CheckedCommand -Label "provision secrets" -Executable "powershell" -Arguments $arguments -ExecuteInDryRun
}

function Invoke-Sync {
    $state = Get-GitState
    if ($state.dirty) {
        throw "Sync refused: the working tree has $($state.dirtyPathCount) dirty paths. Preserve or commit them first."
    }
    Write-Host "Would run git pull --ff-only and refresh dependencies only when lockfiles change."
    if ($DryRun) { return }

    $before = @{}
    foreach ($path in @("client/package-lock.json", "server/package-lock.json")) {
        $before[$path] = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $repoRoot $path)).Hash
    }
    Invoke-CheckedCommand -Label "git pull" -Executable "git" -Arguments @("pull", "--ff-only")
    foreach ($path in @("client/package-lock.json", "server/package-lock.json")) {
        $after = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $repoRoot $path)).Hash
        if ($after -ne $before[$path]) {
            $packageRoot = Split-Path -Parent (Join-Path $repoRoot $path)
            Invoke-CheckedCommand -Label "npm ci" -Executable "npm" -Arguments @("ci") -WorkingDirectory $packageRoot
        }
    }
    Invoke-Restore
}

function Test-JsonFiles {
    foreach ($path in Get-ChildItem -LiteralPath (Join-Path $repoRoot "manifests") -File -Filter "*.json") {
        try { $null = Get-Content -Raw -LiteralPath $path.FullName | ConvertFrom-Json }
        catch { Add-Failure "Invalid JSON: $($path.FullName)" }
    }
}

function Test-CodexLayer {
    foreach ($path in @(
        "AGENTS.md",
        ".codex/config.toml",
        "docs/portability/HANDOVER.md",
        "docs/portability/SYSTEM_OVERVIEW.md",
        "docs/portability/ARCHITECTURE.md",
        "docs/portability/CURRENT_STATE.md",
        "docs/portability/KNOWN_ISSUES.md",
        "manifests/module-components.json",
        "manifests/module-environment.schema.json"
    )) { Test-RequiredPath $path }

    foreach ($agent in Get-ChildItem -LiteralPath (Join-Path $repoRoot ".codex/agents") -File -Filter "*.toml") {
        $content = Get-Content -Raw -LiteralPath $agent.FullName
        foreach ($field in @("name", "description", "developer_instructions")) {
            if ($content -notmatch "(?m)^$field\s*=") { Add-Failure "Agent $($agent.Name) is missing $field" }
        }
    }
    foreach ($skill in Get-ChildItem -LiteralPath (Join-Path $repoRoot ".agents/skills") -Recurse -File -Filter "SKILL.md") {
        $content = Get-Content -Raw -LiteralPath $skill.FullName
        if ($content -notmatch '(?s)^---\s*.*?name:\s*[a-z0-9-]+\s*.*?description:\s*.+?\s*---') {
            Add-Failure "Invalid skill frontmatter: $($skill.FullName)"
        }
        if ($content -match 'TODO') { Add-Failure "Skill still contains TODO: $($skill.FullName)" }
    }
    if (Get-Command codex -ErrorAction SilentlyContinue) {
        try { Invoke-CheckedCommand -Label "Codex project config" -Executable "codex" -Arguments @("-C", $repoRoot, "--version") }
        catch { Add-Failure $_.Exception.Message }
    }
}

function Test-GitIgnores {
    foreach ($path in @(".env", "server/.env", "client/.env", "auth.json", "private-state/test", "browser-profiles/test/Cookies")) {
        Push-Location $repoRoot
        try {
            & git check-ignore -q --no-index $path
            if ($LASTEXITCODE -ne 0) { Add-Failure "Sensitive path is not ignored: $path" }
        }
        finally { Pop-Location }
    }
}

function Invoke-ProjectBuilds {
    Invoke-CheckedCommand -Label "server build" -Executable "npm" -Arguments @("run", "build") -WorkingDirectory (Join-Path $repoRoot "server")
    if ($projectName -eq "word-automation") {
        Invoke-CheckedCommand -Label "server tests" -Executable "npm" -Arguments @("test") -WorkingDirectory (Join-Path $repoRoot "server")
    }
    Invoke-CheckedCommand -Label "client build" -Executable "npm" -Arguments @("run", "build") -WorkingDirectory (Join-Path $repoRoot "client")
    Invoke-CheckedCommand -Label "client lint" -Executable "npm" -Arguments @("run", "lint") -WorkingDirectory (Join-Path $repoRoot "client")
}

function Invoke-Validate {
    Write-Section "Repository structure"
    Test-CodexLayer
    Test-JsonFiles
    Test-GitIgnores

    if (-not (Get-Command pwsh -ErrorAction SilentlyContinue)) {
        Add-Failure "PowerShell 7 (pwsh) is required for the target workflow."
    }

    Write-Section "Secret and path safety"
    try { & (Join-Path $repoRoot "tests/portability/Test-NoSecrets.ps1") }
    catch { Add-Failure $_.Exception.Message }
    try { & (Join-Path $repoRoot "tests/portability/Test-PathPortability.ps1") }
    catch { Add-Failure $_.Exception.Message }
    try { & (Join-Path $repoRoot "tests/portability/Test-SecretTransfer.ps1") }
    catch { Add-Failure $_.Exception.Message }

    Write-Section "Build and tests"
    try { Invoke-ProjectBuilds }
    catch { Add-Failure $_.Exception.Message }

    if ($script:Failures.Count -gt 0) {
        Write-Host "Validation failed with $($script:Failures.Count) issue(s)." -ForegroundColor Red
        foreach ($failure in $script:Failures) { Write-Host "- $failure" }
        throw "Module validation failed."
    }
    Write-Host "Validation passed for $projectName." -ForegroundColor Green
}

function Invoke-Snapshot {
    Invoke-Audit
    try { & (Join-Path $repoRoot "tests/portability/Test-NoSecrets.ps1") }
    catch { Add-Failure $_.Exception.Message }
    Write-Section "Proposed Git summary"
    Push-Location $repoRoot
    try {
        & git status --short --branch
        & git diff --stat
    }
    finally { Pop-Location }
    if ($script:Failures.Count -gt 0) { throw "Snapshot safety checks failed." }
}

function Invoke-Compare {
    if ([string]::IsNullOrWhiteSpace($OtherRoot)) { throw "compare requires -OtherRoot <path>." }
    $resolvedOther = (Resolve-Path $OtherRoot).Path
    $otherPackage = Get-Content -Raw -LiteralPath (Join-Path $resolvedOther "server/package.json") | ConvertFrom-Json
    $otherProject = ([string]$otherPackage.name) -replace '-server$', ''
    if ($otherProject -ne $projectName) {
        throw "Project mismatch: $projectName versus $otherProject"
    }
    $thisState = Get-GitState
    Push-Location $resolvedOther
    try {
        $otherState = [ordered]@{
            branch = (& git branch --show-current).Trim()
            commit = (& git rev-parse HEAD).Trim()
            dirty = @(& git status --porcelain=v1).Count -gt 0
        }
    }
    finally { Pop-Location }
    [ordered]@{
        project = $projectName
        source = $thisState
        other = $otherState
        sameCommit = $thisState.commit -eq $otherState.commit
        secretValuesCompared = $false
    } | ConvertTo-Json -Depth 5
}

function Show-AuthStatus {
    $envPath = Join-Path $repoRoot "server/.env"
    $storageState = Join-Path $repoRoot "server/output/qa/live/moodle-storage-state.json"
    [ordered]@{
        project = $projectName
        envFile = [ordered]@{ path = "server/.env"; exists = Test-Path -LiteralPath $envPath; ignored = [bool](& git -C $repoRoot check-ignore "server/.env" 2>$null) }
        storageState = [ordered]@{ path = "server/output/qa/live/moodle-storage-state.json"; exists = Test-Path -LiteralPath $storageState; ignored = [bool](& git -C $repoRoot check-ignore "server/output/qa/live/moodle-storage-state.json" 2>$null) }
        variables = Get-EnvironmentNameState
        valuesDisplayed = $false
    } | ConvertTo-Json -Depth 6
}

function Show-Status {
    $gitState = Get-GitState
    [ordered]@{
        project = $projectName
        repositoryRoot = $repoRoot
        git = $gitState
        tools = [ordered]@{
            git = Get-CommandVersion "git"
            node = Get-CommandVersion "node"
            npm = Get-CommandVersion "npm"
            pwsh = Get-CommandVersion "pwsh"
            codex = Get-CommandVersion "codex"
        }
        envFileExists = Test-Path -LiteralPath (Join-Path $repoRoot "server/.env")
        secretValuesDisplayed = $false
    } | ConvertTo-Json -Depth 6
}

try {
    switch ($Command) {
        "audit" { Invoke-Audit }
        "bootstrap" { Invoke-Bootstrap }
        "restore" { Invoke-Restore }
        "secret-status" { Invoke-ProvisionSecrets -Operation Status }
        "export-secrets" { Invoke-ProvisionSecrets -Operation Export }
        "import-secrets" { Invoke-ProvisionSecrets -Operation Import }
        "provision-secrets" { Invoke-ProvisionSecrets -Operation Import }
        "sync" { Invoke-Sync }
        "snapshot" { Invoke-Snapshot }
        "validate" { Invoke-Validate }
        "compare" { Invoke-Compare }
        "auth-status" { Show-AuthStatus }
        "status" { Show-Status }
    }
}
catch {
    Write-Error $_.Exception.Message
    exit 1
}
