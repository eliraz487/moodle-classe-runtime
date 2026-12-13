$ErrorActionPreference = 'Stop'

$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$outRoot = Join-Path $root 'output\qa\live\safrut5781-category-agents-2026-06-08'
$summaryPath = Join-Path $outRoot 'targeted-repair-summary.json'
$progressPath = Join-Path $outRoot 'targeted-repair-summary.progress.json'

function Write-JsonFile {
  param(
    [string]$Path,
    [object]$Value
  )
  $Value | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $Path -Encoding UTF8
}

function Invoke-Step {
  param(
    [string]$Label,
    [scriptblock]$Script
  )
  $startedAt = Get-Date
  Write-Host "START $Label $($startedAt.ToString('o'))"
  try {
    & $Script
    $exitCode = $LASTEXITCODE
    if ($null -eq $exitCode) {
      $exitCode = 0
    }
    $status = if ($exitCode -eq 0) { 'completed' } else { "failed:$exitCode" }
    return [ordered]@{
      label = $Label
      startedAt = $startedAt.ToString('o')
      endedAt = (Get-Date).ToString('o')
      status = $status
      exitCode = $exitCode
    }
  } catch {
    return [ordered]@{
      label = $Label
      startedAt = $startedAt.ToString('o')
      endedAt = (Get-Date).ToString('o')
      status = 'error'
      error = $_.Exception.Message
    }
  }
}

function Invoke-WorksheetResync {
  param(
    [string]$UnitId,
    [string]$OutName,
    [string]$Report,
    [string]$Lessons
  )
  $outDir = Join-Path $outRoot $OutName
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null

  $env:QA_BASE_API = 'http://127.0.0.1:3002'
  $env:SOURCE_REPORT_PATHS = $Report
  $env:TARGET_UNIT_ID = $UnitId
  $env:ONLY_LESSON_IDS = $Lessons
  $env:OUT_DIR = $outDir
  $env:REQUEST_TIMEOUT_MS = '1800000'
  $env:REQUEST_MAX_ATTEMPTS = '1'
  $env:SYNC_CONCURRENCY = '1'
  $env:PREPARE_EXTERNAL_ACTIVITIES = 'false'
  $env:SKIP_WORKSHEET_SETTINGS_UPDATE = 'false'

  $stdout = Join-Path $outDir 'stdout.log'
  $stderr = Join-Path $outDir 'stderr.log'
  node scripts/qa/sync-existing-safrut5781-worksheets-from-reports.mjs 1> $stdout 2> $stderr
}

function Invoke-SpecialActivities {
  param(
    [string]$UnitId,
    [string]$OutName,
    [string]$Report,
    [string]$SectionId,
    [string]$SectionNumber,
    [string]$SourceWidgets,
    [string]$WorkTitle
  )
  $outDir = Join-Path $outRoot $OutName
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null

  $env:QA_BASE_API = 'http://127.0.0.1:3002'
  $env:COURSE_ID = '16829'
  $env:SECTION_ID = $SectionId
  $env:SECTION_NUMBER = $SectionNumber
  $env:WORK_TITLE = $WorkTitle
  $env:OUTPUT_SLUG = "repair-special-$UnitId"
  $env:TRANSFER_REPORT_PATH = $Report
  $env:SOURCE_WIDGETS_PATH = $SourceWidgets
  $env:OUT_DIR = $outDir
  $env:MOODLE_BATCH_REQUEST_TIMEOUT_MS = '1800000'
  $env:MOODLE_SPECIAL_WORKSHEET_UPDATE_CONCURRENCY = '2'
  $env:MOODLE_STORAGE_STATE_PATH = 'output/qa/live/moodle-storage-state.json'
  Remove-Item Env:\MOODLE_SPECIAL_ACTIVITY_RESUME_FROM_PROGRESS -ErrorAction SilentlyContinue

  $stdout = Join-Path $outDir 'stdout.log'
  $stderr = Join-Path $outDir 'stderr.log'
  node scripts/qa/fix-tehila-special-activities.mjs 1> $stdout 2> $stderr
}

Set-Location $root
New-Item -ItemType Directory -Force -Path $outRoot | Out-Null

$summary = [ordered]@{
  startedAt = (Get-Date).ToString('o')
  worksheetSteps = @()
  specialSteps = @()
  auditRuns = @()
}

$worksheetSteps = @(
  [ordered]@{ UnitId='154098'; OutName='repair-resync-154098-timeouts-v2'; Report="$outRoot/reading-book-after-settings-fix/batch-report.json"; Lessons='2181870,2181872' },
  [ordered]@{ UnitId='160405'; OutName='repair-resync-160405-2181889-v2'; Report="$outRoot/reading-book-remaining-long-timeout/batch-report.json"; Lessons='2181889' },
  [ordered]@{ UnitId='39781'; OutName='repair-resync-39781-after-settings-errors-v2'; Report="$outRoot/modern-poetry-after-settings-fix/batch-report.json"; Lessons='2181967,2181969,2181979' },
  [ordered]@{ UnitId='5301'; OutName='repair-resync-5301-2181973-v2'; Report="$outRoot/modern-poetry-remaining-long-timeout/batch-report.json"; Lessons='2181973' },
  [ordered]@{ UnitId='5303'; OutName='repair-resync-5303-timeouts-v2'; Report="$outRoot/middle-ages-poetry-after-settings-fix/batch-report.json"; Lessons='2182139,2182140,2182143' },
  [ordered]@{ UnitId='6225'; OutName='repair-resync-6225-errors-v2'; Report="$outRoot/middle-ages-poetry-remaining-long-timeout/batch-report.json"; Lessons='2182155,2182162' },
  [ordered]@{ UnitId='4974'; OutName='repair-resync-4974-errors-v2'; Report="$outRoot/middle-ages-retry-single-4974-fast/batch-report.json"; Lessons='2182179,2182180,2182183' },
  [ordered]@{ UnitId='21883'; OutName='repair-resync-21883-worksheets-v2'; Report="$outRoot/short-story-remaining-long-timeout/batch-report.json"; Lessons='53620,53720' },
  [ordered]@{ UnitId='4884'; OutName='repair-resync-4884-errors-v2'; Report="$outRoot/short-story-retry-round1/batch-report.json"; Lessons='1420281,1420283' },
  [ordered]@{ UnitId='39774'; OutName='repair-resync-39774-timeouts-v2'; Report="$outRoot/short-story-retry-single-39774-fast/batch-report.json"; Lessons='1800980,1800982' },
  [ordered]@{ UnitId='4988'; OutName='repair-resync-4988-1801436-v2'; Report="$outRoot/short-story-retry-round1/batch-report.json"; Lessons='1801436' }
)

foreach ($step in $worksheetSteps) {
  $result = Invoke-Step -Label "worksheet-$($step.UnitId)-$($step.Lessons)" -Script {
    Invoke-WorksheetResync -UnitId $step.UnitId -OutName $step.OutName -Report $step.Report -Lessons $step.Lessons
  }
  $summary.worksheetSteps += $result
  Write-JsonFile -Path $progressPath -Value $summary
}

$auditResult = Invoke-Step -Label 'audit-after-worksheet-resync' -Script {
  node scripts/qa/audit-safrut5781-category-agents.mjs
}
$summary.auditRuns += $auditResult
Write-JsonFile -Path $progressPath -Value $summary

$rows = Get-Content (Join-Path $outRoot 'supervisor-best-unit-audit.json') -Raw | ConvertFrom-Json
$specialTargets = @(
  $rows |
    Where-Object { $_.problems -match 'special activity postprocessor failed' -and $_.reportPath -and $_.section }
)

foreach ($row in $specialTargets) {
  $report = Get-Content $row.reportPath -Raw | ConvertFrom-Json
  $unit = @($report.units | Where-Object { [string]$_.unitId -eq [string]$row.unitId })[0]
  if (-not $unit -or -not $unit.specialActivities -or -not $unit.specialActivities.sourceWidgetsPath) {
    continue
  }
  $sectionNumber = [string]$unit.topic.createdTopicSectionNumber
  if (-not $sectionNumber) {
    continue
  }
  $workTitle = if ($unit.workTitle) { [string]$unit.workTitle } else { [string]$row.name }
  $result = Invoke-Step -Label "special-$($row.unitId)" -Script {
    Invoke-SpecialActivities `
      -UnitId ([string]$row.unitId) `
      -OutName ("repair-special-" + [string]$row.unitId) `
      -Report ([string]$row.reportPath) `
      -SectionId ([string]$row.section) `
      -SectionNumber $sectionNumber `
      -SourceWidgets ([string]$unit.specialActivities.sourceWidgetsPath) `
      -WorkTitle $workTitle
  }
  $summary.specialSteps += $result
  Write-JsonFile -Path $progressPath -Value $summary
}

$auditResult = Invoke-Step -Label 'audit-final' -Script {
  node scripts/qa/audit-safrut5781-category-agents.mjs
}
$summary.auditRuns += $auditResult
$summary.endedAt = (Get-Date).ToString('o')
Write-JsonFile -Path $progressPath -Value $summary
Write-JsonFile -Path $summaryPath -Value $summary
Write-Host "summary: $summaryPath"
