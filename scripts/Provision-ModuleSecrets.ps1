[CmdletBinding()]
param(
    [ValidateSet("Status", "Export", "Import")]
    [string]$Operation = "Status",
    [switch]$DryRun,
    [string]$BackendConfigPath,
    [string]$BundlePath
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$projectName = ((Get-Content -Raw -LiteralPath (Join-Path $repoRoot "server/package.json") | ConvertFrom-Json).name) -replace '-server$', ''
$schemaPath = Join-Path $repoRoot "manifests/module-environment.schema.json"
$destination = Join-Path $repoRoot "server/.env"
$transferScript = Join-Path $repoRoot "scripts/portability/secret-transfer.mjs"

if (-not $BackendConfigPath) {
    $BackendConfigPath = Join-Path $repoRoot ".module-local/secret-backend.json"
}
if (-not (Test-Path -LiteralPath $schemaPath -PathType Leaf)) {
    throw "Missing environment schema: $schemaPath"
}

function Get-SecretNameStatus {
    $schema = Get-Content -Raw -LiteralPath $schemaPath | ConvertFrom-Json
    $existingNames = @{}
    if (Test-Path -LiteralPath $destination -PathType Leaf) {
        foreach ($line in Get-Content -LiteralPath $destination) {
            if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
                $existingNames[$Matches[1]] = -not [string]::IsNullOrWhiteSpace($Matches[2])
            }
        }
    }
    return @($schema.properties.PSObject.Properties |
        Where-Object { $_.Value.'x-sensitivity' -eq 'SECRET' } |
        Sort-Object Name |
        ForEach-Object {
            [pscustomobject]@{
                Variable = $_.Name
                Destination = "server/.env"
                Present = $existingNames.ContainsKey($_.Name)
                NonEmpty = $existingNames.ContainsKey($_.Name) -and $existingNames[$_.Name]
            }
        })
}

function Read-PlaintextPassphrase {
    param([string]$Prompt)
    $secure = Read-Host $Prompt -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    }
    finally {
        if ($bstr -ne [IntPtr]::Zero) {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        }
    }
}

function Invoke-SecretTransfer {
    param(
        [ValidateSet("export", "import")]
        [string]$TransferOperation,
        [string]$ResolvedBundlePath,
        [string]$Passphrase
    )
    $arguments = @(
        $transferScript,
        $TransferOperation,
        "--repo", $repoRoot,
        "--config", $BackendConfigPath,
        "--bundle", $ResolvedBundlePath
    )
    $previousErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        $output = $Passphrase | & node @arguments 2>&1
        $exitCode = $LASTEXITCODE
        $ErrorActionPreference = $previousErrorActionPreference
        if ($exitCode -ne 0) {
            throw (($output | Out-String).Trim())
        }
        $output | Write-Output
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
        $Passphrase = $null
        [GC]::Collect()
    }
}

Get-SecretNameStatus | Format-Table -AutoSize

if (-not (Test-Path -LiteralPath $BackendConfigPath -PathType Leaf)) {
    Write-Host "No approved secret backend is configured for $projectName."
    Write-Host "Copy manifests/secret-backend.example.json to the Git-ignored .module-local/secret-backend.json only after approval."
    Write-Error "APPROVAL_GATE_SECRET_BACKEND"
    exit 2
}

$backend = Get-Content -Raw -LiteralPath $BackendConfigPath | ConvertFrom-Json
if (-not $backend.approved -or $backend.type -ne "one-time-encrypted-transfer") {
    Write-Error "The one-time encrypted transfer backend is not explicitly approved."
    exit 2
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js is required for encrypted secret transfer."
}
if (-not (Test-Path -LiteralPath $transferScript -PathType Leaf)) {
    throw "Missing encrypted transfer implementation: $transferScript"
}

Write-Host "Approved backend type: $($backend.type)"
Write-Host "Secret values displayed: false"

if ($Operation -eq "Status") {
    $backend.includePaths | ForEach-Object {
        [pscustomobject]@{
            RelativePath = $_
            Exists = Test-Path -LiteralPath (Join-Path $repoRoot $_) -PathType Leaf
        }
    } | Format-Table -AutoSize
    exit 0
}

if ($Operation -eq "Export" -and [string]::IsNullOrWhiteSpace($BundlePath)) {
    $transferRoot = Join-Path $env:LOCALAPPDATA "ModuleSecretTransfers/$projectName"
    $BundlePath = Join-Path $transferRoot "$(Get-Date -Format 'yyyyMMdd-HHmmss').module-secrets.enc"
}
if ($Operation -eq "Import" -and [string]::IsNullOrWhiteSpace($BundlePath)) {
    throw "Import requires -BundlePath pointing to the encrypted project bundle."
}
$resolvedBundlePath = [System.IO.Path]::GetFullPath($BundlePath)

if ($DryRun) {
    Write-Host "Dry-run operation: $Operation"
    Write-Host "Encrypted bundle: $resolvedBundlePath"
    if ($Operation -eq "Import") {
        if (-not (Test-Path -LiteralPath $resolvedBundlePath -PathType Leaf)) {
            throw "Encrypted bundle does not exist."
        }
        $header = Get-Content -Raw -LiteralPath $resolvedBundlePath | ConvertFrom-Json
        [pscustomobject]@{
            Format = $header.format
            Version = $header.version
            Project = $header.metadata.project
            FileCount = $header.metadata.fileCount
            IntegrityVerified = $false
            ValuesDisplayed = $false
        } | Format-List
    }
    exit 0
}

if ($Operation -eq "Export") {
    $first = Read-PlaintextPassphrase "Enter a new transfer passphrase (minimum 20 characters)"
    $second = Read-PlaintextPassphrase "Enter the same passphrase again"
    if ($first -cne $second) {
        $first = $null
        $second = $null
        throw "Passphrases do not match."
    }
    $second = $null
    Invoke-SecretTransfer -TransferOperation export -ResolvedBundlePath $resolvedBundlePath -Passphrase $first
    $first = $null
    exit 0
}

if ((Read-Host "Type IMPORT to overwrite approved local secret files after an encrypted rollback is created") -cne "IMPORT") {
    throw "Secret import cancelled."
}
$importPassphrase = Read-PlaintextPassphrase "Enter the transfer passphrase"
Invoke-SecretTransfer -TransferOperation import -ResolvedBundlePath $resolvedBundlePath -Passphrase $importPassphrase
$importPassphrase = $null
