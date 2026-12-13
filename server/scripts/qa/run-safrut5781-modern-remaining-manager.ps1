$ErrorActionPreference = 'Stop'

$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$outRoot = Join-Path $root 'output\qa\live\safrut5781-category-agents-2026-06-08'
$managerLog = Join-Path $outRoot 'modern-remaining-manager.log'
$managerStatus = Join-Path $outRoot 'modern-remaining-manager-status.json'

function Write-ManagerLog {
  param([string]$Message)
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz') $Message"
  Add-Content -LiteralPath $managerLog -Value $line -Encoding UTF8
}

function Write-ManagerStatus {
  param(
    [string]$State,
    [string]$CurrentRun,
    [object[]]$Runs
  )
  $payload = [ordered]@{
    updatedAt = (Get-Date).ToString('o')
    state = $State
    currentRun = $CurrentRun
    runs = $Runs
  }
  $payload | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $managerStatus -Encoding UTF8
}

function Get-ActiveBatchCount {
  @(
    Get-CimInstance Win32_Process |
      Where-Object {
        $_.CommandLine -match 'moodle-batch-cluster-units\.mjs|qa:moodle:batch-cluster-units' -and
        $_.CommandLine -notmatch 'Get-CimInstance'
      }
  ).Count
}

New-Item -ItemType Directory -Force -Path $outRoot | Out-Null

$runs = @(
  [ordered]@{
    Name = 'modern-remaining-chunk3-fast'
    ClusterName = 'שירה מודרנית'
    ClusterUrl = 'https://artzi.lms.education.gov.il/course/view.php?id=16829&sectionid=215333'
    UnitIds = '4838,4908'
    State = 'pending'
  },
  [ordered]@{
    Name = 'modern-remaining-chunk4-fast'
    ClusterName = 'שירה מודרנית'
    ClusterUrl = 'https://artzi.lms.education.gov.il/course/view.php?id=16829&sectionid=215333'
    UnitIds = '5856,84940'
    State = 'pending'
  },
  [ordered]@{
    Name = 'modern-remaining-chunk5-fast'
    ClusterName = 'שירה מודרנית'
    ClusterUrl = 'https://artzi.lms.education.gov.il/course/view.php?id=16829&sectionid=215333'
    UnitIds = '186094,4815'
    State = 'pending'
  },
  [ordered]@{
    Name = 'modern-remaining-chunk6-fast'
    ClusterName = 'שירה מודרנית'
    ClusterUrl = 'https://artzi.lms.education.gov.il/course/view.php?id=16829&sectionid=215333'
    UnitIds = '4880'
    State = 'pending'
  }
)

Write-ManagerLog 'manager started'
Write-ManagerStatus -State 'waiting-for-current-batch' -CurrentRun '' -Runs $runs

while ((Get-ActiveBatchCount) -gt 0) {
  Start-Sleep -Seconds 30
}

Set-Location $root

for ($i = 0; $i -lt $runs.Count; $i += 1) {
  $run = $runs[$i]
  $run.State = 'running'
  Write-ManagerLog "starting $($run.Name) units=$($run.UnitIds)"
  Write-ManagerStatus -State 'running' -CurrentRun $run.Name -Runs $runs

  $outDir = Join-Path $outRoot $run.Name
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
  $stdout = Join-Path $outDir 'batch-stdout.log'
  $stderr = Join-Path $outDir 'batch-stderr.log'

  $env:QA_BASE_API = 'http://127.0.0.1:3002'
  $env:MOODLE_CLUSTER_URL = $run.ClusterUrl
  $env:MOODLE_CLUSTER_NAME = $run.ClusterName
  $env:MOODLE_CLUSTER_OUTPUT_DIR = $outDir
  $env:MOODLE_BATCH_UNIT_IDS = $run.UnitIds
  $env:MOODLE_BATCH_DATASET_ID = 'classe-library-3'
  $env:MOODLE_BATCH_SAFRUT5781_MODE = 'true'
  $env:MOODLE_BATCH_DISABLE_CLUSTER_FILTER = '1'
  $env:MOODLE_BATCH_RENDER_CONCURRENCY = '2'
  $env:MOODLE_BATCH_SYNC_CONCURRENCY = '2'
  $env:MOODLE_SPECIAL_WORKSHEET_UPDATE_CONCURRENCY = '2'
  $env:MOODLE_BATCH_TWO_PHASE_WORKSHEET_SYNC = 'true'
  $env:MOODLE_BATCH_CONTENT_ONLY_AS_BOOK = 'true'
  $env:MOODLE_BATCH_CREATE_SUMMARY_LOTTERY = 'true'
  $env:MOODLE_BATCH_RUN_SPECIAL_ACTIVITY_POSTPROCESSOR = 'true'
  $env:MOODLE_BATCH_RUN_WORKSHEET_MARK_FIX = 'true'
  $env:MOODLE_BATCH_RUN_REFERENCE_MODULE_CLONE = 'false'
  $env:MOODLE_BATCH_REQUEST_TIMEOUT_MS = '1800000'
  Remove-Item Env:\MOODLE_BATCH_SCRIPT_TIMEOUT_MS -ErrorAction SilentlyContinue
  $env:MOODLE_STORAGE_STATE_PATH = 'output/qa/live/moodle-storage-state.json'

  $process = Start-Process -FilePath 'npm.cmd' `
    -ArgumentList @('run', 'qa:moodle:batch-cluster-units') `
    -WorkingDirectory $root `
    -RedirectStandardOutput $stdout `
    -RedirectStandardError $stderr `
    -WindowStyle Hidden `
    -PassThru `
    -Wait

  $run.State = if ($process.ExitCode -eq 0) { 'completed' } else { "failed:$($process.ExitCode)" }
  Write-ManagerLog "finished $($run.Name) exitCode=$($process.ExitCode)"
  Write-ManagerStatus -State 'running' -CurrentRun $run.Name -Runs $runs
}

Write-ManagerLog 'manager finished'
Write-ManagerStatus -State 'completed' -CurrentRun '' -Runs $runs
