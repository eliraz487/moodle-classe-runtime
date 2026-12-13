param(
  [Parameter(Mandatory = $true)]
  [string]$UnitId,

  [string]$OutputRoot = "output\qa\live\safrut5781-category-agents-2026-06-08",
  [string]$CourseId = "16829",
  [string]$ApiBase = "http://127.0.0.1:3002",
  [string]$StorageStatePath = "output/qa/live/moodle-storage-state.json",
  [int]$RequestTimeoutMs = 120000,
  [int]$WorksheetConcurrency = 2
)

$ErrorActionPreference = "Stop"

$outRootPath = Resolve-Path $OutputRoot
$auditPath = Join-Path $outRootPath "supervisor-best-unit-audit.json"
if (-not (Test-Path $auditPath)) {
  throw "Missing audit file: $auditPath"
}

$audit = Get-Content $auditPath -Raw | ConvertFrom-Json
$row = @($audit | Where-Object { [string]$_.unitId -eq $UnitId })[0]
if (-not $row) {
  throw "Unit $UnitId was not found in $auditPath"
}

$report = Get-Content $row.reportPath -Raw | ConvertFrom-Json
$unit = @($report.units | Where-Object { [string]$_.unitId -eq $UnitId })[0]
if (-not $unit) {
  throw "Unit $UnitId was not found in report $($row.reportPath)"
}

$outDir = Join-Path $outRootPath "repair-special-$UnitId"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$env:QA_BASE_API = $ApiBase
$env:COURSE_ID = $CourseId
$env:SECTION_ID = [string]$row.section
$env:SECTION_NUMBER = [string]$unit.topic.createdTopicSectionNumber
$env:WORK_TITLE = [string]$unit.workTitle
$env:OUTPUT_SLUG = "repair-special-$UnitId"
$env:TRANSFER_REPORT_PATH = [string]$row.reportPath
$env:SOURCE_WIDGETS_PATH = [string]$unit.specialActivities.sourceWidgetsPath
$env:OUT_DIR = $outDir
$env:MOODLE_BATCH_REQUEST_TIMEOUT_MS = [string]$RequestTimeoutMs
$env:MOODLE_SPECIAL_WORKSHEET_UPDATE_CONCURRENCY = [string]$WorksheetConcurrency
$env:MOODLE_STORAGE_STATE_PATH = $StorageStatePath

$progressPath = Join-Path $outDir "activity-create-progress.json"
if (Test-Path $progressPath) {
  $env:MOODLE_SPECIAL_ACTIVITY_RESUME_FROM_PROGRESS = $progressPath
} else {
  Remove-Item Env:\MOODLE_SPECIAL_ACTIVITY_RESUME_FROM_PROGRESS -ErrorAction SilentlyContinue
}

Remove-Item Env:\MOODLE_SPECIAL_ACTIVITY_UPDATE_EXISTING_LABEL -ErrorAction SilentlyContinue

node scripts/qa/fix-tehila-special-activities.mjs
