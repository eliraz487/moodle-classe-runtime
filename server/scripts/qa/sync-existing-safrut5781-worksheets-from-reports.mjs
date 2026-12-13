import fs from "node:fs";
import path from "node:path";

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/u, "");
const REPORT_PATHS = String(process.env.SOURCE_REPORT_PATHS ?? "")
  .split(";")
  .map((value) => value.trim())
  .filter(Boolean);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/sync-existing-safrut5781-worksheets",
);
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.REQUEST_TIMEOUT_MS ?? "900000", 10) || 900_000,
);
const REQUEST_MAX_ATTEMPTS = Math.max(
  1,
  Number.parseInt(process.env.REQUEST_MAX_ATTEMPTS ?? "2", 10) || 2,
);
const PREPARE_EXTERNAL_ACTIVITIES =
  String(process.env.PREPARE_EXTERNAL_ACTIVITIES ?? "false").toLowerCase() === "true";
const SKIP_WORKSHEET_SETTINGS_UPDATE =
  String(process.env.SKIP_WORKSHEET_SETTINGS_UPDATE ?? "false").toLowerCase() === "true";
const SYNC_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.SYNC_CONCURRENCY ?? "1", 10) || 1,
);
const ONLY_LESSON_IDS = new Set(
  String(process.env.ONLY_LESSON_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const TARGET_UNIT_ID = String(
  process.env.TARGET_UNIT_ID
    ?? process.env.UNIT_ID
    ?? process.env.MOODLE_BATCH_UNIT_ID
    ?? "",
).trim();

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function cmidFromUrl(url) {
  const match = String(url ?? "").match(/[?&]id=(\d+)/u);
  return match?.[1] ?? null;
}

function mergeReports(reportPaths) {
  let baseReport = null;
  const lessonsById = new Map();

  for (const reportPath of reportPaths) {
    const report = readJson(reportPath);
    const candidateUnits = Array.isArray(report.units) ? report.units : [];
    const units = TARGET_UNIT_ID
      ? candidateUnits.filter((unit) => String(unit.unitId) === TARGET_UNIT_ID)
      : candidateUnits.slice(0, 1);

    for (const unit of units) {
      if (!unit) {
        continue;
      }
      if (!baseReport) {
        baseReport = {
          ...report,
          endedAt: new Date().toISOString(),
          units: [{
            ...unit,
            lessons: [],
            skippedLessons: [],
          }],
        };
      }
      for (const lesson of unit.lessons ?? []) {
        lessonsById.set(String(lesson.lessonId), {
          ...lesson,
          sourceReportPath: reportPath,
        });
      }
    }
  }

  if (!baseReport) {
    throw new Error(
      TARGET_UNIT_ID
        ? `No unit ${TARGET_UNIT_ID} found in SOURCE_REPORT_PATHS`
        : "No units found in SOURCE_REPORT_PATHS",
    );
  }

  baseReport.units[0].lessons = Array.from(lessonsById.values())
    .sort((left, right) => {
      const leftNumber = Number.isFinite(Number(left.numbering)) ? Number(left.numbering) : 9999;
      const rightNumber = Number.isFinite(Number(right.numbering)) ? Number(right.numbering) : 9999;
      if (leftNumber !== rightNumber) {
        return leftNumber - rightNumber;
      }
      return String(left.lessonName ?? "").localeCompare(String(right.lessonName ?? ""), "he");
    });

  return baseReport;
}

function loadRendered(lesson) {
  const artifactDir = lesson.renderArtifactDir;
  if (!artifactDir) {
    throw new Error(`Missing renderArtifactDir for ${lesson.lessonName}`);
  }
  return {
    contentPages: readJson(path.join(artifactDir, "content-pages.json")),
    moduleXml: fs.readFileSync(path.join(artifactDir, "module.xml"), "utf8"),
    specialWidgets: fs.existsSync(path.join(artifactDir, "special-widgets.json"))
      ? readJson(path.join(artifactDir, "special-widgets.json"))
      : [],
  };
}

function buildWorksheetMeta(unit, lesson) {
  return {
    cluster: unit.cluster ?? null,
    lessonType: lesson.lessonName ?? null,
    lessonModeKey: lesson.lessonModeKey ?? null,
    lessonModeName: lesson.lessonModeName ?? null,
    numbering: lesson.numbering == null ? null : String(lesson.numbering),
    pair: unit.pair ?? null,
    profile: "safrut5781",
    sectionKind: lesson.sectionKind ?? null,
    unitName: unit.unitName ?? null,
    workTitle: unit.workTitle ?? null,
  };
}

async function postJson(url, body) {
  let lastError = null;
  for (let attempt = 1; attempt <= REQUEST_MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${url}: ${text.slice(0, 1000)}`);
      }
      return text.trim() ? JSON.parse(text) : null;
    } catch (error) {
      lastError = error;
      const message = String(error instanceof Error ? error.message : error);
      const shouldRetry =
        attempt < REQUEST_MAX_ATTEMPTS
        && /(HTTP 502|HTTP 503|fetch failed|ECONNRESET|UND_ERR|timeout|TimeoutError)/iu.test(message);
      if (!shouldRetry) {
        throw error;
      }
      const delayMs = 8_000 * attempt;
      process.stdout.write(`retry ${attempt + 1}/${REQUEST_MAX_ATTEMPTS} after transient sync error: ${message.slice(0, 240)}\n`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Unknown sync request failure");
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  if (REPORT_PATHS.length === 0) {
    throw new Error("SOURCE_REPORT_PATHS is required; separate paths with semicolon");
  }
  ensureDirectory(OUT_DIR);
  const report = mergeReports(REPORT_PATHS);
  const unit = report.units[0];
  const progressPath = path.join(OUT_DIR, "sync-progress.json");
  const syncedReportPath = path.join(OUT_DIR, "batch-report.synced.json");
  const auditReportPath = path.join(OUT_DIR, "batch-report.json");
  const actions = fs.existsSync(progressPath) ? readJson(progressPath) : [];
  const doneLessonIds = new Set(
    actions
      .filter((action) => action.ok)
      .map((action) => String(action.lessonId)),
  );

  const pendingLessons = unit.lessons
    .filter((lesson) => lesson.createdWorksheetUrl)
    .filter((lesson) => ONLY_LESSON_IDS.size === 0 || ONLY_LESSON_IDS.has(String(lesson.lessonId)))
    .filter((lesson) => !doneLessonIds.has(String(lesson.lessonId)));

  await mapWithConcurrency(pendingLessons, SYNC_CONCURRENCY, async (lesson) => {
    const startedAt = Date.now();
    const rendered = loadRendered(lesson);
    process.stdout.write(`sync ${lesson.numbering}. ${lesson.lessonName} ${lesson.createdWorksheetUrl}\n`);
    try {
      const result = await postJson(`${API_BASE}/render/moodle-worksheet/full-sync`, {
        worksheetUrl: lesson.createdWorksheetUrl,
        moduleXml: rendered.moduleXml,
        contentPages: rendered.contentPages,
        relaxedMatching: true,
        respectPageNumbers: true,
        prepareExternalActivities: PREPARE_EXTERNAL_ACTIVITIES,
        skipWorksheetSettingsUpdate: SKIP_WORKSHEET_SETTINGS_UPDATE,
        worksheetExaminerInstructions: buildWorksheetMeta(unit, lesson),
      });
      lesson.finalQuestionCount = result.finalQuestionCount;
      lesson.finalContentCount = result.finalContentCount;
      lesson.importedCategory = result.importedCategory ?? null;
      lesson.missingQuestionCount = result.missingQuestionCount ?? null;
      lesson.questionBatchCount = result.questionBatchCount ?? null;
      lesson.worksheetSyncDurationMs = result.durationMs ?? Date.now() - startedAt;
      lesson.worksheetSyncStepDurationsMs = result.syncStepDurationsMs ?? null;
      lesson.syncedExistingWorksheet = true;
      lesson.status = "success";
      delete lesson.error;
      actions.push({
        cmid: cmidFromUrl(lesson.createdWorksheetUrl),
        durationMs: lesson.worksheetSyncDurationMs,
        finalContentCount: lesson.finalContentCount,
        finalQuestionCount: lesson.finalQuestionCount,
        lessonId: lesson.lessonId,
        lessonName: lesson.lessonName,
        ok: true,
        worksheetUrl: lesson.createdWorksheetUrl,
      });
    } catch (error) {
      lesson.status = "error";
      lesson.error = String(error instanceof Error ? error.message : error);
      actions.push({
        cmid: cmidFromUrl(lesson.createdWorksheetUrl),
        durationMs: Date.now() - startedAt,
        error: lesson.error,
        lessonId: lesson.lessonId,
        lessonName: lesson.lessonName,
        ok: false,
        worksheetUrl: lesson.createdWorksheetUrl,
      });
    }
    writeJson(progressPath, actions);
    writeJson(syncedReportPath, report);
    writeJson(auditReportPath, report);
  });

  writeJson(syncedReportPath, report);
  writeJson(auditReportPath, report);
  process.stdout.write(`synced report: ${syncedReportPath}\n`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
