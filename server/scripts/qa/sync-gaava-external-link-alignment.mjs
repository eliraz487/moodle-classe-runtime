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
const CHOICE_REPORT_PATH = path.resolve(
  process.env.GAAVA_CHOICE_REPORT_PATH ?? path.join(OUTPUT_DIR, "survey-choice-resync-report.json"),
);
const REPORT_PATH = path.resolve(
  process.env.GAAVA_EXTERNAL_LINK_ALIGNMENT_REPORT_PATH
    ?? path.join(OUTPUT_DIR, "external-link-alignment-sync-report.json"),
);
const REQUEST_TIMEOUT_MS = Number.parseInt(process.env.QA_REQUEST_TIMEOUT_MS ?? "600000", 10);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readJsonIfExists(filePath) {
  return fs.existsSync(filePath) ? readJson(filePath) : null;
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

function collectChoiceUrls(choiceReport) {
  const bySourceItemId = new Map();
  for (const target of choiceReport?.targets ?? []) {
    for (const activity of target.createdExternalActivities ?? []) {
      if (activity?.sourceItemId && activity?.viewUrl && activity.activityType === "choice") {
        bySourceItemId.set(String(activity.sourceItemId), String(activity.viewUrl));
      }
    }

    for (const replacement of target.externalPlaceholderReplacements ?? []) {
      if (replacement?.sourceItemId && String(replacement?.viewUrl ?? "").includes("/mod/choice/")) {
        bySourceItemId.set(String(replacement.sourceItemId), String(replacement.viewUrl));
      }
    }
  }

  return bySourceItemId;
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
    unresolvedPlaceholderCount: (
      patched.match(/__CLASSE_EXTERNAL_ACTIVITY_URL_[A-Za-z0-9_-]+__/g) ?? []
    ).length,
  };
}

function auditExternalLinkHtml(moduleXml) {
  const documentValue = new DOMParser().parseFromString(moduleXml, "application/xml");
  const questionTexts = Array.from(documentValue.getElementsByTagName("questiontext"))
    .map((node) => node.textContent ?? "")
    .filter((html) => html.includes("data-classe-external-activity"));
  const markerCounts = {
    externalQuestionCount: questionTexts.length,
    numberedFlexPromptCount: 0,
    centeredButtonWrapperCount: 0,
    legacyLooseNumberCount: 0,
    placeholderCount: 0,
  };

  for (const html of questionTexts) {
    if (html.includes("data-classe-external-numbered-prompt")) {
      markerCounts.numberedFlexPromptCount += 1;
    }
    if (/moodle-button-wrapper[^>]+text-align\s*:\s*center/i.test(html)) {
      markerCounts.centeredButtonWrapperCount += 1;
    }
    if (/<span[^>]*font-weight:\s*800[^>]*>\d+\.\s*<\/span>\s*<link/i.test(html)) {
      markerCounts.legacyLooseNumberCount += 1;
    }
    markerCounts.placeholderCount += (
      html.match(/__CLASSE_EXTERNAL_ACTIVITY_URL_[A-Za-z0-9_-]+__/g) ?? []
    ).length;
  }

  return markerCounts;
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
    body: JSON.stringify({ lessonId, taskIds }),
  });
  const payloads = Array.isArray(payloadResponse?.payloads) ? payloadResponse.payloads : [];
  if (payloads.length === 0) {
    throw new Error(`No payloads returned for lesson ${lessonId}`);
  }

  const category = `${unitName.trim()} + ${lessonName.trim()}`;
  const moduleXml = await fetchText(`${API_BASE}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category, datasetId, lessonId, lessonName, payloads, unitId }),
  });
  const splitXml = await fetchText(`${API_BASE}/renderSplitScreen`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      datasetId,
      lessonId,
      lessonName,
      payloads,
      splitOptions: { includeAreaOne: true, pageStartIndex: 1 },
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

  return { category, contentPages, moduleXml, payloadCount: payloads.length, splitXml, taskCount: taskIds.length };
}

async function syncWorksheet(worksheetUrl, moduleXml, contentPages, sourceReport, lesson) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet/full-sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contentPages,
      moduleXml,
      relaxedMatching: true,
      respectPageNumbers: true,
      worksheetExaminerInstructions: {
        lessonType: lesson.lessonName ?? null,
        numbering: lesson.numbering ? String(lesson.numbering) : null,
        unitName: sourceReport.unitName ?? null,
        workTitle: lesson.lessonName ?? null,
      },
      worksheetUrl,
    }),
  });
}

function persistRenderedLesson(lesson, rendered, patchedModuleXml) {
  const index = String(lesson.numbering ? Number(lesson.numbering) - 1 : 0).padStart(2, "0");
  const renderDir = path.join(OUTPUT_DIR, "external-link-alignment-rendered", `${index}-${lesson.lessonId}`);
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

async function main() {
  const sourceReport = readJson(SOURCE_REPORT_PATH);
  const choiceReport = readJsonIfExists(CHOICE_REPORT_PATH);
  const externalUrlsBySourceItemId = new Map([
    ...collectSourceReportExternalUrls(sourceReport),
    ...collectChoiceUrls(choiceReport),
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
    choiceReportPath: CHOICE_REPORT_PATH,
    availableExternalUrlCount: externalUrlsBySourceItemId.size,
    targetCount: lessons.length,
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
      const patched = patchExternalActivityPlaceholders(rendered.moduleXml, externalUrlsBySourceItemId);
      const htmlAudit = auditExternalLinkHtml(patched.moduleXml);

      if (htmlAudit.externalQuestionCount === 0) {
        target.status = "skipped";
        Object.assign(target, {
          reason: "no external activity questions",
          contentPageCount: rendered.contentPages.length,
          htmlAudit,
        });
        report.targets.push(target);
        writeJson(REPORT_PATH, report);
        continue;
      }

      if (patched.unresolvedPlaceholderCount > 0) {
        throw new Error(`Unresolved external activity placeholders: ${patched.unresolvedPlaceholderCount}`);
      }

      const renderDir = persistRenderedLesson(lesson, rendered, patched.moduleXml);
      const syncResult = await syncWorksheet(
        lesson.createdWorksheetUrl,
        patched.moduleXml,
        rendered.contentPages,
        sourceReport,
        lesson,
      );

      Object.assign(target, {
        contentPageCount: rendered.contentPages.length,
        externalPlaceholderReplacementCount: patched.replacements.length,
        externalPlaceholderReplacements: patched.replacements,
        finalContentCount: syncResult?.finalContentCount ?? null,
        finalQuestionCount: syncResult?.finalQuestionCount ?? null,
        htmlAudit,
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
  report.externalQuestionCount = report.targets.reduce(
    (sum, target) => sum + (target.htmlAudit?.externalQuestionCount ?? 0),
    0,
  );
  report.centeredButtonWrapperCount = report.targets.reduce(
    (sum, target) => sum + (target.htmlAudit?.centeredButtonWrapperCount ?? 0),
    0,
  );
  report.legacyLooseNumberCount = report.targets.reduce(
    (sum, target) => sum + (target.htmlAudit?.legacyLooseNumberCount ?? 0),
    0,
  );
  report.unresolvedPlaceholderCount = report.targets.reduce(
    (sum, target) => sum + (target.htmlAudit?.placeholderCount ?? 0),
    0,
  );
  writeJson(REPORT_PATH, report);
  console.log(JSON.stringify({
    okCount: report.okCount,
    skippedCount: report.skippedCount,
    errorCount: report.errorCount,
    externalQuestionCount: report.externalQuestionCount,
    centeredButtonWrapperCount: report.centeredButtonWrapperCount,
    legacyLooseNumberCount: report.legacyLooseNumberCount,
    unresolvedPlaceholderCount: report.unresolvedPlaceholderCount,
    reportPath: REPORT_PATH,
  }, null, 2));

  if (
    report.errorCount > 0 ||
    report.centeredButtonWrapperCount > 0 ||
    report.legacyLooseNumberCount > 0 ||
    report.unresolvedPlaceholderCount > 0
  ) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("sync-gaava-external-link-alignment failed:");
  console.error(error);
  process.exitCode = 1;
});
