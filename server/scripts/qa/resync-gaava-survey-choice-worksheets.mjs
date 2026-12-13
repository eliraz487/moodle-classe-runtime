import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import * as worksheetSyncArtifactModule from "../../../shared/moodleWorksheetSyncArtifacts.ts";

const {
  buildSafrut5781WorksheetContentSyncOptions,
  buildWorksheetContentSyncPages,
  extractModuleQuestionPageNumbers,
} = worksheetSyncArtifactModule.default ?? worksheetSyncArtifactModule;

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const OUTPUT_DIR = path.resolve(
  process.env.GAAVA_OUTPUT_DIR ?? "output/qa/live/gaava-dalia-ravikovitch-216133",
);
const SOURCE_REPORT_PATH = path.resolve(
  process.env.GAAVA_SOURCE_REPORT_PATH ?? path.join(OUTPUT_DIR, "sync-report.json"),
);
const REPORT_PATH = path.resolve(
  process.env.GAAVA_SURVEY_CHOICE_REPORT_PATH
    ?? path.join(OUTPUT_DIR, "survey-choice-resync-report.json"),
);
const REQUEST_TIMEOUT_MS = Number.parseInt(process.env.QA_REQUEST_TIMEOUT_MS ?? "600000", 10);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }

  return readJson(filePath);
}

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

async function fetchText(url, init) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const body = await response.text();
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${url}: ${body || response.statusText}`);
      }

      return body;
    } catch (error) {
      lastError = error;
      if (attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch ${url}`);
}

async function fetchJson(url, init) {
  const body = await fetchText(url, init);
  return body.trim() ? JSON.parse(body) : null;
}

function parseSplitScreenXmlDetailed(xml) {
  const documentValue = new DOMParser().parseFromString(xml, "application/xml");
  return Array.from(documentValue.getElementsByTagName("page")).map((pageNode) => ({
    pageNumber: Number(pageNode.getAttribute("pageNumber") ?? 0),
    sourcePayloadIndex: Number(pageNode.getAttribute("sourcePayloadIndex") ?? 0),
    sourceSlide: Number(pageNode.getAttribute("sourceSlide") ?? 0),
    items: Array.from(pageNode.getElementsByTagName("item")).map((itemNode) => ({
      area: Number(itemNode.getAttribute("area") ?? 0),
      html: itemNode.getElementsByTagName("html")[0]?.textContent ?? "",
      id: itemNode.getAttribute("id")?.trim() ?? "",
      index: Number(itemNode.getAttribute("index") ?? 0),
      widgetType: itemNode.getAttribute("widgetType")?.trim() ?? "",
    })),
  }));
}

function placeholderForSourceItem(sourceItemId) {
  const safeId = String(sourceItemId ?? "").replace(/[^a-zA-Z0-9_-]/g, "_");
  return `__CLASSE_EXTERNAL_ACTIVITY_URL_${safeId}__`;
}

function forceViewUrl(viewUrl) {
  const parsed = new URL(viewUrl);
  parsed.searchParams.set("forceview", "1");
  return parsed.toString().replaceAll("&", "&amp;");
}

function collectSourceReportExternalUrls(report) {
  const bySourceItemId = new Map();
  for (const lesson of report.lessons ?? []) {
    for (const activity of lesson.createdExternalActivities ?? []) {
      if (!activity?.sourceItemId || !activity?.viewUrl) {
        continue;
      }

      if (activity.activityKind === "survey" || activity.activityType === "forum") {
        continue;
      }

      bySourceItemId.set(String(activity.sourceItemId), String(activity.viewUrl));
    }
  }

  return bySourceItemId;
}

function collectPreviousChoiceUrls(previousReport) {
  const bySourceItemId = new Map();
  for (const target of previousReport?.targets ?? []) {
    for (const activity of target.createdExternalActivities ?? []) {
      if (
        activity?.sourceItemId &&
        activity?.viewUrl &&
        activity.activityType === "choice"
      ) {
        bySourceItemId.set(String(activity.sourceItemId), String(activity.viewUrl));
      }
    }

    for (const activity of target.externalPlaceholderReplacements ?? []) {
      if (
        activity?.sourceItemId &&
        activity?.viewUrl &&
        String(activity.viewUrl).includes("/mod/choice/")
      ) {
        bySourceItemId.set(String(activity.sourceItemId), String(activity.viewUrl));
      }
    }
  }

  return bySourceItemId;
}

function collectPreviousChoiceLessonIds(previousReport) {
  const lessonIds = new Set();
  for (const target of previousReport?.targets ?? []) {
    const hasChoice =
      (target.createdExternalActivities ?? []).some(
        (activity) => activity?.activityType === "choice",
      ) ||
      (target.externalPlaceholderReplacements ?? []).some(
        (activity) => String(activity?.viewUrl ?? "").includes("/mod/choice/"),
      );
    if (hasChoice && target.lessonId) {
      lessonIds.add(String(target.lessonId));
    }
  }

  return lessonIds;
}

function collectOldSurveyForumCmids(sourceReport) {
  const cmids = [];
  for (const lesson of sourceReport.lessons ?? []) {
    for (const activity of lesson.createdExternalActivities ?? []) {
      if (activity?.activityKind !== "survey" && activity?.activityType !== "forum") {
        continue;
      }

      const viewUrl = String(activity?.viewUrl ?? "");
      try {
        const parsed = new URL(viewUrl);
        const id = parsed.searchParams.get("id")?.trim();
        if (id) {
          cmids.push(id);
        }
      } catch {
        // Ignore malformed historical report URLs.
      }
    }
  }

  return Array.from(new Set(cmids));
}

function patchExternalActivityPlaceholders(moduleXml, externalUrlsBySourceItemId) {
  let patched = moduleXml;
  const replacements = [];

  for (const [sourceItemId, viewUrl] of externalUrlsBySourceItemId.entries()) {
    const placeholder = placeholderForSourceItem(sourceItemId);
    if (!patched.includes(placeholder)) {
      continue;
    }

    patched = patched.replaceAll(placeholder, forceViewUrl(viewUrl));
    replacements.push({ sourceItemId, viewUrl });
  }

  return {
    moduleXml: patched,
    replacements,
  };
}

function countChoicePlaceholders(moduleXml) {
  const documentValue = new DOMParser().parseFromString(moduleXml, "application/xml");
  const questionTexts = Array.from(documentValue.getElementsByTagName("questiontext"))
    .map((node) => node.textContent ?? "")
    .join("\n");
  return (questionTexts.match(/data-classe-external-activity="choice"/g) ?? []).length;
}

async function fetchRenderedLesson(sourceReport, lesson) {
  const datasetId = sourceReport.datasetId;
  const unitId = String(sourceReport.unitId);
  const unitName = String(sourceReport.unitName ?? "");
  const lessonId = String(lesson.lessonId);
  const lessonName = String(lesson.lessonName ?? "");

  const tasks = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(datasetId)}/lessons/${encodeURIComponent(lessonId)}/tasks`,
  );
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error(`No tasks found for lesson ${lessonId}`);
  }

  const taskIds = tasks.map((task) => String(task.id)).filter(Boolean);
  const payloadResponse = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(datasetId)}/tasks/payloads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lessonId,
      taskIds,
    }),
  });
  const payloads = Array.isArray(payloadResponse?.payloads) ? payloadResponse.payloads : [];
  if (payloads.length === 0) {
    throw new Error(`No payloads returned for lesson ${lessonId}`);
  }

  const category = `${unitName.trim()} + ${lessonName.trim()}`;
  const moduleXml = await fetchText(`${API_BASE}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      category,
      datasetId,
      lessonId,
      lessonName,
      payloads,
      unitId,
    }),
  });
  const splitXml = await fetchText(`${API_BASE}/renderSplitScreen`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      datasetId,
      lessonId,
      lessonName,
      payloads,
      splitOptions: {
        includeAreaOne: true,
        pageStartIndex: 1,
      },
      unitId,
    }),
  });

  const splitPages = parseSplitScreenXmlDetailed(splitXml);
  const contentPages = buildWorksheetContentSyncPages(
    splitPages,
    buildSafrut5781WorksheetContentSyncOptions({
      allowedPageNumbers: extractModuleQuestionPageNumbers(moduleXml),
      lessonNumber: lesson.numbering,
      lessonTitle: lessonName,
    }),
  );

  return {
    category,
    contentPages,
    moduleXml,
    payloadCount: payloads.length,
    splitXml,
    taskCount: taskIds.length,
  };
}

async function syncWorksheet(worksheetUrl, moduleXml, contentPages, meta) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet/full-sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contentPages,
      moduleXml,
      relaxedMatching: true,
      respectPageNumbers: true,
      worksheetExaminerInstructions: meta,
      worksheetUrl,
    }),
  });
}

function persistRenderedLesson(lesson, rendered, patchedModuleXml) {
  const index = String(lesson.numbering ? Number(lesson.numbering) - 1 : 0).padStart(2, "0");
  const renderDir = path.join(OUTPUT_DIR, "survey-choice-rendered", `${index}-${lesson.lessonId}`);
  writeText(path.join(renderDir, "module.xml"), patchedModuleXml);
  writeText(path.join(renderDir, "split.xml"), rendered.splitXml);
  writeJson(path.join(renderDir, "content-pages.json"), rendered.contentPages);
  writeJson(path.join(renderDir, "meta.json"), {
    category: rendered.category,
    lessonId: lesson.lessonId,
    lessonName: lesson.lessonName,
    numbering: lesson.numbering,
    payloadCount: rendered.payloadCount,
    taskCount: rendered.taskCount,
  });
  return renderDir;
}

function buildAutomationMeta(sourceReport, lesson) {
  return {
    lessonType: lesson.lessonName ?? null,
    numbering: lesson.numbering ? String(lesson.numbering) : null,
    unitName: sourceReport.unitName ?? null,
    workTitle: lesson.lessonName ?? null,
  };
}

async function main() {
  const sourceReport = readJson(SOURCE_REPORT_PATH);
  const previousReport = readJsonIfExists(REPORT_PATH);
  const previousChoiceLessonIds = collectPreviousChoiceLessonIds(previousReport);
  const externalUrlsBySourceItemId = new Map([
    ...collectSourceReportExternalUrls(sourceReport),
    ...collectPreviousChoiceUrls(previousReport),
  ]);

  const lessons = (sourceReport.lessons ?? [])
    .filter((lesson) => lesson.status === "success")
    .filter((lesson) => lesson.kind === "worksheet")
    .filter((lesson) => lesson.createdWorksheetUrl)
    .filter((lesson) => lesson.numbering !== null && lesson.numbering !== undefined)
    .sort((left, right) => Number(left.numbering) - Number(right.numbering));

  const report = {
    startedAt: new Date().toISOString(),
    apiBase: API_BASE,
    sourceReportPath: SOURCE_REPORT_PATH,
    targetCount: lessons.length,
    oldSurveyForumCmids: collectOldSurveyForumCmids(sourceReport),
    targets: [],
  };

  for (let index = 0; index < lessons.length; index += 1) {
    const lesson = lessons[index];
    console.log(`[${index + 1}/${lessons.length}] ${lesson.numbering}. ${lesson.lessonName}`);
    const target = {
      lessonId: lesson.lessonId,
      lessonName: lesson.lessonName,
      numbering: lesson.numbering,
      status: "ok",
      worksheetUrl: lesson.createdWorksheetUrl,
    };

    try {
      const rendered = await fetchRenderedLesson(sourceReport, lesson);
      const patched = patchExternalActivityPlaceholders(
        rendered.moduleXml,
        externalUrlsBySourceItemId,
      );
      const choicePlaceholderCount = countChoicePlaceholders(patched.moduleXml);
      const hadPreviousChoice = previousChoiceLessonIds.has(String(lesson.lessonId));
      if (choicePlaceholderCount === 0 && !hadPreviousChoice) {
        target.status = "skipped";
        Object.assign(target, {
          reason: "no choice survey placeholders",
          choicePlaceholderCount,
          contentPageCount: rendered.contentPages.length,
          externalPlaceholderReplacementCount: patched.replacements.length,
          externalPlaceholderReplacements: patched.replacements,
        });
        report.targets.push(target);
        writeJson(REPORT_PATH, report);
        continue;
      }

      const renderDir = persistRenderedLesson(lesson, rendered, patched.moduleXml);
      const syncResult = await syncWorksheet(
        lesson.createdWorksheetUrl,
        patched.moduleXml,
        rendered.contentPages,
        buildAutomationMeta(sourceReport, lesson),
      );

      for (const activity of syncResult?.createdExternalActivities ?? []) {
        if (activity?.sourceItemId && activity?.viewUrl && activity.activityType === "choice") {
          externalUrlsBySourceItemId.set(String(activity.sourceItemId), String(activity.viewUrl));
        }
      }

      Object.assign(target, {
        choicePlaceholderCount,
        contentPageCount: rendered.contentPages.length,
        createdExternalActivities: syncResult?.createdExternalActivities ?? [],
        removedPreviousChoicePlaceholders: hadPreviousChoice && choicePlaceholderCount === 0,
        externalPlaceholderReplacementCount: patched.replacements.length,
        externalPlaceholderReplacements: patched.replacements,
        finalContentCount: syncResult?.finalContentCount ?? null,
        finalQuestionCount: syncResult?.finalQuestionCount ?? null,
        moduleQuestionCount: syncResult?.moduleQuestionCount ?? null,
        renderDir,
      });
    } catch (error) {
      target.status = "error";
      target.error = error instanceof Error ? error.message : String(error);
    }

    report.targets.push(target);
    writeJson(REPORT_PATH, report);
  }

  report.finishedAt = new Date().toISOString();
  report.okCount = report.targets.filter((target) => target.status === "ok").length;
  report.skippedCount = report.targets.filter((target) => target.status === "skipped").length;
  report.errorCount = report.targets.filter((target) => target.status === "error").length;
  report.createdChoiceCount = report.targets.reduce(
    (sum, target) =>
      sum + (target.createdExternalActivities ?? []).filter((activity) => activity.activityType === "choice" && activity.created).length,
    0,
  );
  report.linkedChoiceCount = report.targets.reduce(
    (sum, target) =>
      sum + (target.createdExternalActivities ?? []).filter((activity) => activity.activityType === "choice").length,
    0,
  );
  writeJson(REPORT_PATH, report);
  console.log(JSON.stringify({
    okCount: report.okCount,
    errorCount: report.errorCount,
    createdChoiceCount: report.createdChoiceCount,
    linkedChoiceCount: report.linkedChoiceCount,
    oldSurveyForumCmids: report.oldSurveyForumCmids,
    reportPath: REPORT_PATH,
  }, null, 2));

  if (report.errorCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("resync-gaava-survey-choice-worksheets failed:");
  console.error(error);
  process.exitCode = 1;
});
