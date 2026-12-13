import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_INENI_OUTPUT_DIR
  ?? "output/qa/live/cluster-b-ineni-bernshtain-214592",
);
const SOURCE_REPORT_PATH = path.join(OUTPUT_DIR, "create-report.json");
const REPORT_PATH = path.join(OUTPUT_DIR, "legacy-style-repair-report.json");
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

async function fetchText(url, init) {
  const response = await fetch(url, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${url}: ${body || response.statusText}`);
  }

  return body;
}

async function fetchJson(url, init) {
  const body = await fetchText(url, init);
  return body.trim() ? JSON.parse(body) : null;
}

function buildAutomationMeta(sourceReport, lesson) {
  return {
    cluster: sourceReport.unit?.cluster ?? "מקבץ ב",
    lessonType: lesson.lessonType ?? lesson.lessonName ?? null,
    numbering:
      Number.isInteger(Number(lesson.numbering)) && Number(lesson.numbering) > 0
        ? String(lesson.numbering)
        : null,
    pair: sourceReport.unit?.pair ?? "צמד 6",
    unitName: sourceReport.unit?.name ?? sourceReport.unitName ?? null,
    workTitle: lesson.lessonName ?? null,
  };
}

async function updateLabel(labelUrl, meta) {
  return fetchJson(`${API_BASE}/render/moodle-label-content`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      labelUrl,
      labelAutomationMeta: meta,
    }),
  });
}

async function updateWorksheetInstructions(worksheetUrl, meta) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet/examiner-instructions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      worksheetUrl,
      worksheetExaminerInstructions: meta,
    }),
  });
}

async function withRetries(label, action, attempts = 3) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts) {
        break;
      }
      console.log(`[retry] ${label} attempt ${attempt}/${attempts} failed`);
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }

  throw lastError ?? new Error(`${label} failed`);
}

async function main() {
  const sourceReport = readJson(SOURCE_REPORT_PATH);
  const report = {
    startedAt: new Date().toISOString(),
    apiBase: API_BASE,
    sourceReportPath: SOURCE_REPORT_PATH,
    datasetId: sourceReport.datasetId,
    unit: sourceReport.unit,
    labels: [],
    worksheets: [],
  };

  writeJson(REPORT_PATH, report);

  for (const lesson of sourceReport.results ?? []) {
    const meta = buildAutomationMeta(sourceReport, lesson);

    if (lesson.createdLabelUrl) {
      const labelResult = {
        lessonId: lesson.lessonId,
        lessonName: lesson.lessonName,
        labelUrl: lesson.createdLabelUrl,
        status: "success",
        result: null,
        error: null,
      };
      report.labels.push(labelResult);

      try {
        labelResult.result = await withRetries(
          `update legacy label ${lesson.lessonId}`,
          () => updateLabel(lesson.createdLabelUrl, meta),
        );
      } catch (error) {
        labelResult.status = "error";
        labelResult.error = String(error instanceof Error ? error.message : error);
      }

      writeJson(REPORT_PATH, report);
    }

    if (lesson.createdWorksheetUrl) {
      const worksheetResult = {
        lessonId: lesson.lessonId,
        lessonName: lesson.lessonName,
        worksheetUrl: lesson.createdWorksheetUrl,
        status: "success",
        result: null,
        error: null,
      };
      report.worksheets.push(worksheetResult);

      try {
        worksheetResult.result = await withRetries(
          `update legacy worksheet instructions ${lesson.lessonId}`,
          () => updateWorksheetInstructions(lesson.createdWorksheetUrl, meta),
        );
      } catch (error) {
        worksheetResult.status = "error";
        worksheetResult.error = String(error instanceof Error ? error.message : error);
      }

      writeJson(REPORT_PATH, report);
    }
  }

  report.endedAt = new Date().toISOString();
  writeJson(REPORT_PATH, report);
  console.log(`Report written: ${REPORT_PATH}`);

  if (
    report.labels.some((result) => result.status !== "success") ||
    report.worksheets.some((result) => result.status !== "success")
  ) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("repair-cluster-b-ineni-legacy-style failed:");
  console.error(error);
  process.exitCode = 1;
});
