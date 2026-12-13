import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DOMParser } from "@xmldom/xmldom";

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const DATASET_ID = "classe-live";
const SOURCE_REPORT_PATH = path.resolve(
  process.env.MOODLE_EXISTING_CLUSTER_D_REPORT_PATH
    ?? "output/qa/live/cluster-d-resync-2026-04-21/report.json",
);
const RETRY_REPORT_PATH = path.resolve(
  process.env.MOODLE_EXISTING_CLUSTER_D_RETRY_REPORT_PATH
    ?? "output/qa/live/cluster-d-resync-2026-04-21/retry-report-2.json",
);
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_CLUSTER_D_FRESH_RESYNC_OUTPUT_DIR
    ?? "output/qa/live/cluster-d-fresh-resync-2026-04-21",
);
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH
    ?? "output/qa/live/moodle-storage-state.json",
);
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const RENDER_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.MOODLE_BATCH_RENDER_CONCURRENCY ?? "4", 10) || 4,
);
const SYNC_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.MOODLE_BATCH_SYNC_CONCURRENCY ?? "3", 10) || 3,
);
const UNIT_ID_FILTER = new Set(
  String(process.env.MOODLE_BATCH_UNIT_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function sanitizeSegment(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "segment";
}

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function sha1(value) {
  return crypto.createHash("sha1").update(String(value ?? ""), "utf8").digest("hex");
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

function parsePairNumber(value) {
  const match = String(value ?? "").match(/(\d+)/);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

function sortUnits(left, right) {
  const byPair = parsePairNumber(left.pair) - parsePairNumber(right.pair);
  if (byPair !== 0) {
    return byPair;
  }

  return String(left.name ?? "").localeCompare(String(right.name ?? ""), "he");
}

function sortLessons(left, right) {
  const leftIndex = Number.isFinite(Number(left.index)) ? Number(left.index) : Number.MAX_SAFE_INTEGER;
  const rightIndex = Number.isFinite(Number(right.index)) ? Number(right.index) : Number.MAX_SAFE_INTEGER;
  if (leftIndex !== rightIndex) {
    return leftIndex - rightIndex;
  }

  return String(left.name ?? "").localeCompare(String(right.name ?? ""), "he");
}

function isTeacherGuideLesson(lesson) {
  return (
    String(lesson.lessonSectionTypeKey ?? "").trim() === "teacherGuide"
    || String(lesson.lessonSectionType ?? "").trim() === "מדריך למורה"
    || String(lesson.name ?? "").includes("מדריך למורה")
    || String(lesson.name ?? "").includes("מבוא למורה")
    || String(lesson.name ?? "").includes("הנחיות למורה")
  );
}

function isEvaluationLesson(lesson) {
  return (
    String(lesson.lessonSectionTypeKey ?? "").trim() === "evaluation"
    || String(lesson.lessonSectionType ?? "").trim() === "הערכה"
  );
}

function parseSplitScreenXml(xml) {
  const documentValue = new DOMParser().parseFromString(xml, "application/xml");
  return Array.from(documentValue.getElementsByTagName("page")).map((pageNode) => ({
    pageNumber: Number(pageNode.getAttribute("pageNumber") ?? 0),
    items: Array.from(pageNode.getElementsByTagName("item")).map((itemNode) => ({
      html: itemNode.getElementsByTagName("html")[0]?.textContent ?? "",
    })),
  }));
}

function buildWorksheetContentSyncPages(splitPages) {
  const pagesByNumber = new Map();

  splitPages
    .slice()
    .sort((left, right) => left.pageNumber - right.pageNumber)
    .forEach((page) => {
      const contentHtml = page.items.map((item) => item.html).join("\n").trim();
      if (!contentHtml) {
        return;
      }

      const existing = pagesByNumber.get(page.pageNumber) ?? [];
      existing.push(contentHtml);
      pagesByNumber.set(page.pageNumber, existing);
    });

  return Array.from(pagesByNumber.entries())
    .sort(([leftPage], [rightPage]) => leftPage - rightPage)
    .map(([pageNumber, htmlChunks]) => ({
      pageNumber,
      contentName: `עמוד ${pageNumber}`,
      contentHtml: htmlChunks.join("\n").trim(),
    }));
}

function buildAutomationMeta(unit, lesson, numbering) {
  return {
    cluster: unit.cluster ?? null,
    lessonType: lesson.lessonSectionType ?? lesson.name ?? null,
    numbering:
      Number.isInteger(numbering) && numbering > 0 ? String(numbering) : null,
    pair: unit.pair ?? null,
    unitName: unit.name ?? null,
    workTitle: lesson.name ?? null,
  };
}

function buildCookieHeaderFromStorageState(storageStatePath, origin) {
  const storageState = JSON.parse(fs.readFileSync(storageStatePath, "utf8"));
  const originUrl = new URL(origin);
  const hostname = originUrl.hostname;

  const cookies = Array.isArray(storageState.cookies) ? storageState.cookies : [];
  const matching = cookies.filter((cookie) => {
    const domain = String(cookie.domain ?? "").replace(/^\./, "");
    return hostname === domain || hostname.endsWith(`.${domain}`);
  });

  if (matching.length === 0) {
    throw new Error(`No cookies for ${hostname} found in ${storageStatePath}`);
  }

  return matching.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

function loadExistingWorksheetMap(reportPath) {
  const byLessonKey = new Map();
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));

  for (const unit of Array.isArray(report.units) ? report.units : []) {
    for (const lesson of Array.isArray(unit.lessons) ? unit.lessons : []) {
      const worksheetUrl = String(lesson.worksheetUrl ?? "").trim();
      if (!worksheetUrl || !/\/mod\/moeworksheets\/edit\.php\?cmid=\d+/i.test(worksheetUrl)) {
        continue;
      }

      byLessonKey.set(`${unit.unitId}:${lesson.lessonId}`, {
        numbering:
          Number.isFinite(Number(lesson.numbering)) ? Number(lesson.numbering) : null,
        previousArtifactDir: String(lesson.artifactDir ?? "").trim() || null,
        worksheetUrl,
      });
    }
  }

  if (fs.existsSync(RETRY_REPORT_PATH)) {
    const retryReport = JSON.parse(fs.readFileSync(RETRY_REPORT_PATH, "utf8"));
    for (const result of Array.isArray(retryReport.results) ? retryReport.results : []) {
      const worksheetUrl = String(result.worksheetUrl ?? "").trim();
      if (!worksheetUrl || !/\/mod\/moeworksheets\/edit\.php\?cmid=\d+/i.test(worksheetUrl)) {
        continue;
      }

      const existing = byLessonKey.get(`${result.unitId}:${result.lessonId}`) ?? {};
      byLessonKey.set(`${result.unitId}:${result.lessonId}`, {
        numbering: existing.numbering ?? null,
        previousArtifactDir: existing.previousArtifactDir ?? null,
        worksheetUrl,
      });
    }
  }

  const liveOutputDir = path.dirname(reportPath);
  const liveParentDir = path.dirname(liveOutputDir);
  const repairDirs = fs
    .readdirSync(liveParentDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith("repair-2026-04-21"));

  for (const repairDir of repairDirs) {
    const repairReportPath = path.join(liveParentDir, repairDir.name, "repair-report.json");
    if (!fs.existsSync(repairReportPath)) {
      continue;
    }

    const repairReport = JSON.parse(fs.readFileSync(repairReportPath, "utf8"));
    for (const repairUnit of Array.isArray(repairReport.repairs) ? repairReport.repairs : []) {
      for (const result of Array.isArray(repairUnit.results) ? repairUnit.results : []) {
        const createdWorksheetUrl = String(result.worksheetCreatedUrl ?? "").trim();
        if (!createdWorksheetUrl) {
          continue;
        }
        const viewMatch = createdWorksheetUrl.match(/[?&]id=(\d+)/);
        if (!viewMatch) {
          continue;
        }

        const worksheetUrl = `https://artzi.lms.education.gov.il/mod/moeworksheets/edit.php?cmid=${viewMatch[1]}`;
        const existing = byLessonKey.get(`${repairUnit.unitId}:${result.lessonId}`) ?? {};
        byLessonKey.set(`${repairUnit.unitId}:${result.lessonId}`, {
          numbering: result.numbering ?? existing.numbering ?? null,
          previousArtifactDir: existing.previousArtifactDir ?? null,
          worksheetUrl,
        });
      }
    }
  }

  return byLessonKey;
}

async function fetchRenderedLesson(unit, lesson) {
  const tasks = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/lessons/${encodeURIComponent(lesson.id)}/tasks`,
  );

  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error(`No tasks found for lesson ${lesson.id}`);
  }

  const taskIds = tasks.map((task) => String(task.id)).filter(Boolean);
  const payloadResponse = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/tasks/payloads`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      taskIds,
      lessonId: String(lesson.id),
    }),
  });

  const payloads = Array.isArray(payloadResponse?.payloads) ? payloadResponse.payloads : [];
  if (payloads.length === 0) {
    throw new Error(`No payloads returned for lesson ${lesson.id}`);
  }

  const category = `${String(unit.name ?? "").trim()} + ${String(lesson.name ?? "").trim()}`;
  const moduleXml = await fetchText(`${API_BASE}/render`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      payloads,
      datasetId: DATASET_ID,
      lessonId: String(lesson.id),
      lessonName: String(lesson.name ?? ""),
      unitId: String(unit.id),
      category,
    }),
  });
  const splitXml = await fetchText(`${API_BASE}/renderSplitScreen`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      payloads,
      datasetId: DATASET_ID,
      lessonId: String(lesson.id),
      lessonName: String(lesson.name ?? ""),
      unitId: String(unit.id),
      splitOptions: {
        includeAreaOne: true,
        pageStartIndex: 1,
      },
    }),
  });

  const contentPages = buildWorksheetContentSyncPages(parseSplitScreenXml(splitXml));
  return {
    payloadCount: payloads.length,
    taskCount: taskIds.length,
    moduleXml,
    splitXml,
    contentPages,
  };
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      if (currentIndex >= items.length) {
        return;
      }

      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), Math.max(1, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function buildLessonArtifactDir(unit, lesson) {
  const unitSegment = `${sanitizeSegment(unit.name)}-${sanitizeSegment(unit.id)}`;
  const lessonSegment = `${sanitizeSegment(lesson.name)}-${sanitizeSegment(lesson.id)}`;
  return path.join(OUTPUT_DIR, "rendered-lessons", unitSegment, lessonSegment);
}

function readPreviousHashes(previousArtifactDir) {
  if (!previousArtifactDir) {
    return null;
  }

  const moduleXmlPath = path.join(previousArtifactDir, "module.xml");
  const splitXmlPath = path.join(previousArtifactDir, "split.xml");
  const contentPagesPath = path.join(previousArtifactDir, "content-pages.json");
  if (!fs.existsSync(moduleXmlPath) || !fs.existsSync(splitXmlPath) || !fs.existsSync(contentPagesPath)) {
    return null;
  }

  return {
    moduleXmlHash: sha1(fs.readFileSync(moduleXmlPath, "utf8")),
    splitXmlHash: sha1(fs.readFileSync(splitXmlPath, "utf8")),
    contentPagesHash: sha1(fs.readFileSync(contentPagesPath, "utf8")),
  };
}

function persistRenderedLesson(unit, lesson, rendered, previousArtifactDir) {
  const artifactDir = buildLessonArtifactDir(unit, lesson);
  const moduleXmlPath = path.join(artifactDir, "module.xml");
  const splitXmlPath = path.join(artifactDir, "split.xml");
  const contentPagesPath = path.join(artifactDir, "content-pages.json");
  const metaPath = path.join(artifactDir, "meta.json");

  writeText(moduleXmlPath, rendered.moduleXml);
  writeText(splitXmlPath, rendered.splitXml);
  writeJson(contentPagesPath, rendered.contentPages);

  const hashes = {
    moduleXmlHash: sha1(rendered.moduleXml),
    splitXmlHash: sha1(rendered.splitXml),
    contentPagesHash: sha1(JSON.stringify(rendered.contentPages)),
  };
  const previousHashes = readPreviousHashes(previousArtifactDir);
  const changedFromPrevious = previousHashes
    ? hashes.moduleXmlHash !== previousHashes.moduleXmlHash
      || hashes.splitXmlHash !== previousHashes.splitXmlHash
      || hashes.contentPagesHash !== previousHashes.contentPagesHash
    : null;

  writeJson(metaPath, {
    lessonId: String(lesson.id),
    lessonName: String(lesson.name ?? ""),
    unitId: String(unit.id),
    unitName: String(unit.name ?? ""),
    payloadCount: rendered.payloadCount,
    taskCount: rendered.taskCount,
    ...hashes,
    previousHashes,
    changedFromPrevious,
  });

  return {
    artifactDir,
    hashes,
    previousHashes,
    changedFromPrevious,
  };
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
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }

  throw lastError ?? new Error(`${label} failed`);
}

async function verifyWorksheetUrlExists(worksheetUrl, cookieHeader) {
  const response = await fetch(worksheetUrl, {
    headers: {
      Cookie: cookieHeader,
    },
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  return response.status < 400;
}

async function syncWorksheet(worksheetUrl, rendered, meta, cookieHeader) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet/full-sync`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      worksheetUrl,
      moduleXml: rendered.moduleXml,
      contentPages: rendered.contentPages,
      cookieHeader,
      relaxedMatching: true,
      respectPageNumbers: true,
      worksheetExaminerInstructions: meta,
    }),
  });
}

async function main() {
  ensureDirectory(OUTPUT_DIR);
  const reportPath = path.join(OUTPUT_DIR, "report.json");
  const existingWorksheetMap = loadExistingWorksheetMap(SOURCE_REPORT_PATH);
  const cookieHeader = buildCookieHeaderFromStorageState(
    STORAGE_STATE_PATH,
    "https://artzi.lms.education.gov.il",
  );

  const report = {
    startedAt: new Date().toISOString(),
    apiBase: API_BASE,
    datasetId: DATASET_ID,
    sourceReportPath: SOURCE_REPORT_PATH,
    storageStatePath: STORAGE_STATE_PATH,
    renderConcurrency: RENDER_CONCURRENCY,
    syncConcurrency: SYNC_CONCURRENCY,
    units: [],
    summary: {
      units: 0,
      targetLessons: 0,
      renderedFresh: 0,
      changedFromPrevious: 0,
      success: 0,
      "missing-existing-worksheet": 0,
      "render-error": 0,
      "sync-error": 0,
    },
  };
  writeJson(reportPath, report);

  const allUnits = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units`);
  const targetUnits = (Array.isArray(allUnits) ? allUnits : [])
    .filter((unit) => String(unit.cluster ?? "").trim() === "מקבץ ד")
    .filter((unit) => UNIT_ID_FILTER.size === 0 || UNIT_ID_FILTER.has(String(unit.id)))
    .sort(sortUnits);

  report.summary.units = targetUnits.length;
  writeJson(reportPath, report);

  for (const unit of targetUnits) {
    console.log(`\n[unit] ${unit.name} (${unit.id})`);
    const unitLessons = await fetchJson(
      `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units/${encodeURIComponent(unit.id)}/lessons`,
    );
    const orderedLessons = (Array.isArray(unitLessons) ? unitLessons : [])
      .slice()
      .sort(sortLessons)
      .filter((lesson) => !isTeacherGuideLesson(lesson))
      .filter((lesson) => !isEvaluationLesson(lesson));

    const targetLessons = orderedLessons
      .map((lesson) => {
        const mapping = existingWorksheetMap.get(`${unit.id}:${lesson.id}`);
        return mapping ? { lesson, mapping } : null;
      })
      .filter(Boolean);

    const unitEntry = {
      unitId: String(unit.id),
      unitName: String(unit.name ?? ""),
      pair: unit.pair ?? null,
      cluster: unit.cluster ?? null,
      lessons: [],
    };
    report.units.push(unitEntry);
    report.summary.targetLessons += targetLessons.length;
    writeJson(reportPath, report);

    const renderedLessons = await mapWithConcurrency(targetLessons, RENDER_CONCURRENCY, async ({ lesson, mapping }) => {
      const numbering = mapping.numbering ?? null;
      const lessonEntry = {
        lessonId: String(lesson.id),
        lessonName: String(lesson.name ?? ""),
        numbering,
        worksheetUrl: mapping.worksheetUrl,
      };

      const worksheetExists = await verifyWorksheetUrlExists(mapping.worksheetUrl, cookieHeader);
      if (!worksheetExists) {
        return {
          ...lessonEntry,
          status: "missing-existing-worksheet",
          error: "worksheet URL returned 4xx/5xx before sync",
        };
      }

      try {
        const rendered = await fetchRenderedLesson(unit, lesson);
        const persisted = persistRenderedLesson(unit, lesson, rendered, mapping.previousArtifactDir);
        return {
          ...lessonEntry,
          status: "rendered",
          payloadCount: rendered.payloadCount,
          taskCount: rendered.taskCount,
          moduleXmlHash: persisted.hashes.moduleXmlHash,
          splitXmlHash: persisted.hashes.splitXmlHash,
          contentPagesHash: persisted.hashes.contentPagesHash,
          changedFromPrevious: persisted.changedFromPrevious,
          artifactDir: persisted.artifactDir,
          rendered,
        };
      } catch (error) {
        return {
          ...lessonEntry,
          status: "render-error",
          error: error instanceof Error ? error.stack ?? error.message : String(error),
        };
      }
    });

    const syncTargets = [];

    for (const renderedResult of renderedLessons) {
      const lessonReport = {
        lessonId: renderedResult.lessonId,
        lessonName: renderedResult.lessonName,
        numbering: renderedResult.numbering,
        worksheetUrl: renderedResult.worksheetUrl,
        status: renderedResult.status,
        payloadCount: renderedResult.payloadCount ?? null,
        taskCount: renderedResult.taskCount ?? null,
        changedFromPrevious:
          typeof renderedResult.changedFromPrevious === "boolean"
            ? renderedResult.changedFromPrevious
            : null,
        artifactDir: renderedResult.artifactDir ?? null,
        error: renderedResult.error ?? null,
      };
      unitEntry.lessons.push(lessonReport);

      if (renderedResult.status === "missing-existing-worksheet") {
        report.summary["missing-existing-worksheet"] += 1;
        continue;
      }

      if (renderedResult.status === "render-error") {
        report.summary["render-error"] += 1;
        continue;
      }

      report.summary.renderedFresh += 1;
      if (renderedResult.changedFromPrevious === true) {
        report.summary.changedFromPrevious += 1;
      }

      syncTargets.push({ lessonReport, renderedResult });
    }

    writeJson(reportPath, report);

    const syncResults = await mapWithConcurrency(syncTargets, SYNC_CONCURRENCY, async ({ lessonReport, renderedResult }) => {
      try {
        const meta = buildAutomationMeta(unit, {
          ...orderedLessons.find((lesson) => String(lesson.id) === renderedResult.lessonId),
        }, renderedResult.numbering);
        const syncResult = await withRetries(
          `sync ${unit.id}/${renderedResult.lessonId}`,
          () => syncWorksheet(renderedResult.worksheetUrl, renderedResult.rendered, meta, cookieHeader),
          3,
        );
        return {
          lessonId: renderedResult.lessonId,
          status: "success",
          finalQuestionCount: syncResult?.finalQuestionCount ?? null,
          finalContentCount: syncResult?.finalContentCount ?? null,
          importedCategory: syncResult?.importedCategory ?? null,
          missingQuestionCount: syncResult?.missingQuestionCount ?? null,
        };
      } catch (error) {
        return {
          lessonId: renderedResult.lessonId,
          status: "sync-error",
          error: error instanceof Error ? error.stack ?? error.message : String(error),
        };
      }
    });

    for (const syncResult of syncResults) {
      const lessonReport = unitEntry.lessons.find((lesson) => lesson.lessonId === syncResult.lessonId);
      if (!lessonReport) {
        continue;
      }

      lessonReport.status = syncResult.status;
      if (syncResult.status === "success") {
        lessonReport.finalQuestionCount = syncResult.finalQuestionCount;
        lessonReport.finalContentCount = syncResult.finalContentCount;
        lessonReport.importedCategory = syncResult.importedCategory;
        lessonReport.missingQuestionCount = syncResult.missingQuestionCount;
        report.summary.success += 1;
      } else {
        lessonReport.error = syncResult.error;
        report.summary["sync-error"] += 1;
      }

      writeJson(reportPath, report);
    }
  }

  report.finishedAt = new Date().toISOString();
  writeJson(reportPath, report);
  console.log(`\nDone. Report: ${reportPath}`);
}

await main();
process.exit(0);
