[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
$transferScript = Join-Path $repoRoot "scripts/portability/secret-transfer.mjs"
$testId = [Guid]::NewGuid().ToString("N")
$project = "secret-transfer-fixture-$testId"
$testRoot = Join-Path $env:LOCALAPPDATA "ModuleSecretTransferTests/$testId"
$sourceRoot = Join-Path $testRoot "source"
$targetRoot = Join-Path $testRoot "target"
$wrongTargetRoot = Join-Path $testRoot "wrong-passphrase-target"
$bundlePath = Join-Path $testRoot "transfer.module-secrets.enc"
$passphrase = "fixture-$([Guid]::NewGuid().ToString('N'))"
$rollbackDirectories = New-Object System.Collections.Generic.List[string]

function Initialize-FixtureRepository {
    param([string]$Root, [switch]$WithExistingSecret)
    New-Item -ItemType Directory -Force -Path (Join-Path $Root "server") | Out-Null
    [ordered]@{ name = "$project-server" } |
        ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $Root "server/package.json") -Encoding UTF8
    [ordered]@{
        type = "one-time-encrypted-transfer"
        approved = $true
        includePaths = @("server/.env")
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Root "secret-backend.json") -Encoding UTF8
    if ($WithExistingSecret) {
        Set-Content -LiteralPath (Join-Path $Root "server/.env") -Value "DEMO_TOKEN=previous-fixture-value" -Encoding UTF8
    }
}

try {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw "Node.js is required for the secret-transfer test."
    }
    Initialize-FixtureRepository -Root $sourceRoot
    Set-Content -LiteralPath (Join-Path $sourceRoot "server/.env") -Value "DEMO_TOKEN=roundtrip-fixture-value" -Encoding UTF8

    $exportOutput = $passphrase | & node $transferScript export `
        --repo $sourceRoot `
        --config (Join-Path $sourceRoot "secret-backend.json") `
        --bundle $bundlePath 2>&1
    if ($LASTEXITCODE -ne 0) { throw (($exportOutput | Out-String).Trim()) }
    if (-not (Test-Path -LiteralPath $bundlePath -PathType Leaf)) { throw "Encrypted fixture bundle was not created." }
    if ((Get-Content -Raw -LiteralPath $bundlePath) -match "roundtrip-fixture-value") {
        throw "Encrypted bundle leaked fixture plaintext."
    }

    Initialize-FixtureRepository -Root $wrongTargetRoot
    $wrongPassphrase = "fixture-$([Guid]::NewGuid().ToString('N'))"
    $previousErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $null = $wrongPassphrase | & node $transferScript import `
        --repo $wrongTargetRoot `
        --config (Join-Path $wrongTargetRoot "secret-backend.json") `
        --bundle $bundlePath 2>&1
    $wrongPassphraseExitCode = $LASTEXITCODE
    $ErrorActionPreference = $previousErrorActionPreference
    if ($wrongPassphraseExitCode -eq 0) { throw "Import unexpectedly accepted a wrong passphrase." }
    if (Test-Path -LiteralPath (Join-Path $wrongTargetRoot "server/.env")) {
        throw "Wrong-passphrase import wrote a secret file."
    }

    Initialize-FixtureRepository -Root $targetRoot -WithExistingSecret
    $importOutput = $passphrase | & node $transferScript import `
        --repo $targetRoot `
        --config (Join-Path $targetRoot "secret-backend.json") `
        --bundle $bundlePath 2>&1
    if ($LASTEXITCODE -ne 0) { throw (($importOutput | Out-String).Trim()) }
    $importResult = ($importOutput | Out-String) | ConvertFrom-Json
    if ((Get-Content -Raw -LiteralPath (Join-Path $targetRoot "server/.env")).Trim() -ne "DEMO_TOKEN=roundtrip-fixture-value") {
        throw "Imported fixture content does not match the source."
    }
    if (-not $importResult.encryptedRollbackBundle -or -not (Test-Path -LiteralPath $importResult.encryptedRollbackBundle)) {
        throw "Encrypted rollback bundle was not created before overwrite."
    }
    if ((Get-Content -Raw -LiteralPath $importResult.encryptedRollbackBundle) -match "previous-fixture-value") {
        throw "Encrypted rollback bundle leaked fixture plaintext."
    }
    $rollbackDirectories.Add((Split-Path -Parent $importResult.encryptedRollbackBundle))

    $rollbackOutput = $passphrase | & node $transferScript import `
        --repo $targetRoot `
        --config (Join-Path $targetRoot "secret-backend.json") `
        --bundle $importResult.encryptedRollbackBundle 2>&1
    if ($LASTEXITCODE -ne 0) { throw (($rollbackOutput | Out-String).Trim()) }
    $rollbackResult = ($rollbackOutput | Out-String) | ConvertFrom-Json
    if ((Get-Content -Raw -LiteralPath (Join-Path $targetRoot "server/.env")).Trim() -ne "DEMO_TOKEN=previous-fixture-value") {
        throw "Encrypted rollback did not restore the previous fixture content."
    }
    if ($rollbackResult.encryptedRollbackBundle) {
        $rollbackDirectories.Add((Split-Path -Parent $rollbackResult.encryptedRollbackBundle))
    }
    Write-Host "PASS: encrypted one-time secret transfer round-trip, authentication failure and rollback were verified."
}
finally {
    $passphrase = $null
    Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($rollbackDirectory in $rollbackDirectories) {
        if ($rollbackDirectory -like "$(Join-Path $env:LOCALAPPDATA 'ModulePortabilityBackups')*") {
            Remove-Item -LiteralPath $rollbackDirectory -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}
