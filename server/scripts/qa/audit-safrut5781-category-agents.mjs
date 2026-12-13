import fs from "node:fs";
import path from "node:path";

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const DATASET_ID = process.env.MOODLE_BATCH_DATASET_ID ?? "classe-library-3";
const OUTPUT_ROOT = path.resolve(
  process.env.SAFRUT5781_AGENT_ROOT ?? "output/qa/live/safrut5781-category-agents-2026-06-08",
);

const EXCLUDED_UNIT_IDS = new Set(
  String(process.env.SAFRUT5781_EXCLUDED_UNIT_IDS ?? "40382,5855,23578,157201")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }

  try {
    return readJson(filePath);
  } catch (error) {
    console.warn(`Skipping unreadable json ${filePath}: ${error.message}`);
    return null;
  }
}

function readSpecialRepairSummary(unitId) {
  return readJsonIfExists(path.join(OUTPUT_ROOT, `repair-special-${unitId}`, "summary.json"));
}

function listMarkRepairReports() {
  if (!fs.existsSync(OUTPUT_ROOT)) {
    return [];
  }

  const reports = [];
  for (const entry of fs.readdirSync(OUTPUT_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith("repair-mark-fix-")) {
      continue;
    }
    const reportPath = path.join(OUTPUT_ROOT, entry.name, "fix", "report.json");
    const report = readJsonIfExists(reportPath);
    if (!report) {
      continue;
    }
    reports.push({
      mtimeMs: fs.statSync(reportPath).mtimeMs,
      report,
      reportPath,
    });
  }
  return reports.sort((left, right) => right.mtimeMs - left.mtimeMs);
}

function isMarkRepairOk(markRepairReports, unitId) {
  const relevant = [];
  for (const entry of markRepairReports) {
    for (const result of entry.report?.results ?? []) {
      if (String(result?.unitId ?? "") === String(unitId)) {
        relevant.push(result);
      }
    }
  }

  return relevant.length > 0 && relevant.every((result) => result.status === "ok");
}

function readExternalLessonRepair(unitId, lessonId) {
  const candidates = [
    path.join(OUTPUT_ROOT, `repair-content-book-${unitId}-${lessonId}`, "summary.json"),
    path.join(OUTPUT_ROOT, `repair-worksheet-sync-${unitId}-${lessonId}`, "summary.json"),
  ];

  for (const filePath of candidates) {
    const summary = readJsonIfExists(filePath);
    if (!summary) {
      continue;
    }
    if (summary.status === "ok" || summary.ok === true) {
      return summary;
    }
  }

  return null;
}

function isSpecialRepairOk(summary) {
  if (!summary?.endedAt) {
    return false;
  }

  const activities = Array.isArray(summary.activities) ? summary.activities : [];
  const eligibleCount = Number(summary.activityEligibleCount ?? activities.length);
  const missing = Array.isArray(summary.activityPlacement?.missing) ? summary.activityPlacement.missing : [];
  const unexpected = Array.isArray(summary.activityPlacement?.unexpected) ? summary.activityPlacement.unexpected : [];

  return (
    activities.length >= eligibleCount
    && missing.length === 0
    && unexpected.length === 0
  );
}

function isSpecialRepairSettingsOk(summary) {
  return isSpecialRepairOk(summary)
    && (summary.activities ?? []).every((activity) =>
      activity.action === "created"
      || activity.action === "resumed"
      || activity.introUpdated !== false
    );
}

function listBatchReports() {
  if (!fs.existsSync(OUTPUT_ROOT)) {
    return [];
  }

  const reports = [];
  for (const entry of fs.readdirSync(OUTPUT_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }

    const reportPath = path.join(OUTPUT_ROOT, entry.name, "batch-report.json");
    if (!fs.existsSync(reportPath)) {
      continue;
    }

    try {
      const report = readJson(reportPath);
      const mtimeMs = fs.statSync(reportPath).mtimeMs;
      for (const unit of report.units ?? []) {
        reports.push({
          dir: entry.name,
          ended: Boolean(report.endedAt),
          mtimeMs,
          reportPath,
          unit,
        });
      }
    } catch (error) {
      console.warn(`Skipping unreadable report ${reportPath}: ${error.message}`);
    }
  }
  return reports;
}

function repairedLessonErrors(unit) {
  return (unit.lessons ?? []).filter((lesson) => {
    if (!(lesson.status === "error" || lesson.error)) {
      return false;
    }
    return !readExternalLessonRepair(unit.unitId, lesson.lessonId);
  });
}

function isEffectivelyComplete(entry, unrepairedLessonErrors) {
  const unit = entry.unit ?? {};
  const lessons = unit.lessons ?? [];
  const worksheets = lessons.filter((lesson) => lesson.kind === "worksheet").length;
  const synced = lessons.filter((lesson) => lesson.worksheetSyncDurationMs).length;

  return Boolean(unit.topic?.createdTopicSectionId)
    && lessons.length > 0
    && unrepairedLessonErrors.length === 0
    && worksheets === synced
    && Boolean(unit.lotteryWorksheet?.createdWorksheetUrl)
    && !unit.error;
}

function unitScore(entry, markRepairReports) {
  const unit = entry.unit ?? {};
  const specialRepairSummary = readSpecialRepairSummary(unit.unitId);
  const markRepairOk = isMarkRepairOk(markRepairReports, unit.unitId);
  const lessons = unit.lessons ?? [];
  const lessonErrors = repairedLessonErrors(unit).length;
  const unitError = unit.error ? 1 : 0;
  const successCount = lessons.filter((lesson) => lesson.status === "success").length;
  const worksheetCount = lessons.filter((lesson) => lesson.kind === "worksheet").length;
  const syncedWorksheetCount = lessons.filter((lesson) => lesson.worksheetSyncDurationMs).length;
  const hasSection = Boolean(unit.topic?.createdTopicSectionId);

  return (
    (hasSection ? 100_000 : 0)
    + (entry.ended || isEffectivelyComplete(entry, repairedLessonErrors(unit)) ? 10_000 : 0)
    + syncedWorksheetCount * 100
    + (worksheetCount > 0 && worksheetCount === syncedWorksheetCount ? 2_000 : 0)
    + (unit.lotteryWorksheet?.createdWorksheetUrl ? 500 : 0)
    + (isSpecialRepairOk(specialRepairSummary) ? 400 : 0)
    + (unit.specialActivities?.specialRun?.ok ? 300 : 0)
    + (isSpecialRepairSettingsOk(specialRepairSummary) ? 250 : 0)
    + (unit.specialActivities?.settingsRun?.ok ? 200 : 0)
    + (markRepairOk || unit.worksheetMarkFix?.markFixRun?.ok ? 200 : 0)
    + successCount * 10
    + lessons.length
    - (lessonErrors + unitError) * 500
    + entry.mtimeMs / 1e13
  );
}

function inspectUnit(unit, bestEntry, markRepairReports) {
  if (!bestEntry) {
    return {
      unitId: String(unit.id),
      category: unit.categoryName ?? null,
      name: unit.name ?? "",
      status: "missing",
      problems: "missing transfer report",
    };
  }

  const result = bestEntry.unit ?? {};
  const lessons = result.lessons ?? [];
  const lessonErrors = lessons
    .filter((lesson) => lesson.status === "error" || lesson.error)
    .filter((lesson) => !readExternalLessonRepair(result.unitId, lesson.lessonId))
    .map((lesson) => `${lesson.lessonId}:${lesson.lessonName}:${lesson.error || lesson.status}`);
  const specialRepairSummary = readSpecialRepairSummary(unit.id);
  const specialRepairOk = isSpecialRepairOk(specialRepairSummary);
  const specialRepairSettingsOk = isSpecialRepairSettingsOk(specialRepairSummary);
  const markRepairOk = isMarkRepairOk(markRepairReports, unit.id);
  const worksheets = lessons.filter((lesson) => lesson.kind === "worksheet").length;
  const synced = lessons.filter((lesson) => lesson.worksheetSyncDurationMs).length;
  const problems = [];

  if (!result.topic?.createdTopicSectionId) {
    problems.push("no section");
  }
  if (!bestEntry.ended && !isEffectivelyComplete(bestEntry, lessonErrors)) {
    problems.push("report not ended");
  }
  if (result.error) {
    problems.push(`unit error: ${result.error}`);
  }
  if (!lessons.length) {
    problems.push("no lessons");
  }
  if (lessonErrors.length) {
    problems.push(`${lessonErrors.length} lesson errors`);
  }
  if (worksheets !== synced) {
    problems.push(`synced ${synced}/${worksheets} worksheets`);
  }
  if (!result.lotteryWorksheet?.createdWorksheetUrl) {
    problems.push("missing lottery worksheet");
  }
  if (result.specialActivities?.specialRun?.ok === false && !specialRepairOk) {
    problems.push("special activity postprocessor failed");
  }
  if (result.specialActivities?.settingsRun?.ok === false && !specialRepairSettingsOk) {
    problems.push("special activity settings failed");
  }
  if (result.worksheetMarkFix?.markFixRun?.ok === false && !markRepairOk) {
    problems.push("worksheet mark fix failed");
  }

  return {
    unitId: String(unit.id),
    category: unit.categoryName ?? null,
    name: unit.name ?? "",
    dir: bestEntry.dir,
    reportPath: bestEntry.reportPath,
    section: result.topic?.createdTopicSectionId ?? "",
    lessons: lessons.length,
    success: lessons.filter((lesson) => lesson.status === "success").length,
    errors: lessonErrors.length,
    worksheets,
    synced,
    lottery: Boolean(result.lotteryWorksheet?.createdWorksheetUrl),
    special: specialRepairOk || (result.specialActivities?.specialRun?.ok ?? false),
    specialRepair: specialRepairOk,
    settings: specialRepairSettingsOk || (result.specialActivities?.settingsRun?.ok ?? false),
    mark: markRepairOk || (result.worksheetMarkFix?.markFixRun?.ok ?? null),
    markRepair: markRepairOk,
    status: problems.length ? "needs-fix" : "ok",
    problems: problems.join("; "),
    lessonErrors,
  };
}

async function main() {
  const response = await fetch(`${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units`);
  if (!response.ok) {
    throw new Error(`GET /datasets/${DATASET_ID}/units failed ${response.status}: ${await response.text()}`);
  }

  const units = await response.json();
  const expectedUnits = units.filter((unit) => unit.categoryName && !EXCLUDED_UNIT_IDS.has(String(unit.id)));
  const reports = listBatchReports();
  const markRepairReports = listMarkRepairReports();
  const rows = [];

  for (const unit of expectedUnits) {
    const candidates = reports
      .filter((entry) => String(entry.unit?.unitId) === String(unit.id))
      .sort((left, right) => unitScore(right, markRepairReports) - unitScore(left, markRepairReports));
    rows.push(inspectUnit(unit, candidates[0], markRepairReports));
  }

  rows.sort((left, right) => {
    const byCategory = String(left.category ?? "").localeCompare(String(right.category ?? ""), "he");
    if (byCategory !== 0) {
      return byCategory;
    }
    return String(left.name ?? "").localeCompare(String(right.name ?? ""), "he");
  });

  fs.mkdirSync(OUTPUT_ROOT, { recursive: true });
  const outPath = path.join(OUTPUT_ROOT, "supervisor-best-unit-audit.json");
  fs.writeFileSync(outPath, `${JSON.stringify(rows, null, 2)}\n`, "utf8");

  const okCount = rows.filter((row) => row.status === "ok").length;
  const needsFix = rows.filter((row) => row.status !== "ok");
  console.log(`expected ${expectedUnits.length} ok ${okCount} needsFix ${needsFix.length}`);
  console.log(`wrote ${outPath}`);
  console.table(
    needsFix.map((row) => ({
      unitId: row.unitId,
      cat: row.category,
      name: String(row.name ?? "").slice(0, 38),
      dir: String(row.dir ?? "").slice(0, 36),
      section: row.section,
      lessons: row.lessons,
      success: row.success,
      errors: row.errors,
      synced: `${row.synced ?? 0}/${row.worksheets ?? 0}`,
      problems: String(row.problems ?? "").slice(0, 120),
    })),
  );
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
