import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import moodleWorksheetSyncArtifacts from "../../../shared/moodleWorksheetSyncArtifacts.ts";

const {
  buildSafrut5781WorksheetContentSyncOptions,
  buildWorksheetContentSyncPages,
  extractModuleQuestionPageNumbers,
} = moodleWorksheetSyncArtifacts;

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const OUTPUT_DIR = path.resolve(
  process.env.GAAVA_OUTPUT_DIR ?? "output/qa/live/gaava-dalia-ravikovitch-216133",
);
const SOURCE_REPORT_PATH = path.join(OUTPUT_DIR, "sync-report.json");
const REPORT_PATH = path.join(OUTPUT_DIR, "content-names-typography-sync-report.json");
const REQUEST_TIMEOUT_MS = Number.parseInt(process.env.QA_REQUEST_TIMEOUT_MS ?? "600000", 10);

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

function collectExternalActivityUrls(report) {
  const bySourceItemId = new Map();
  for (const lesson of report.lessons ?? []) {
    for (const activity of lesson.createdExternalActivities ?? []) {
      if (activity?.sourceItemId && activity?.viewUrl) {
        bySourceItemId.set(String(activity.sourceItemId), String(activity.viewUrl));
      }
    }
  }

  return bySourceItemId;
}

function patchExternalActivityPlaceholders(moduleXml, externalUrlsBySourceItemId) {
  let patched = moduleXml;
  let replacementCount = 0;

  for (const [sourceItemId, viewUrl] of externalUrlsBySourceItemId.entries()) {
    const placeholder = placeholderForSourceItem(sourceItemId);
    if (!patched.includes(placeholder)) {
      continue;
    }

    patched = patched.replaceAll(placeholder, forceViewUrl(viewUrl));
    replacementCount += 1;
  }

  return {
    moduleXml: patched,
    replacementCount,
  };
}

function auditHtmlTypography(html) {
  const value = String(html ?? "");
  const visibleStyleOnly = value.replace(/\sdata-mce-style=(["'])([\s\S]*?)\1/giu, "");
  return {
    hasAssistant: /Assistant/i.test(value),
    hasDefaultRem: /font-size\s*:\s*1\.125rem/i.test(value),
    forbiddenFontSizeCount: (
      visibleStyleOnly.match(/font-size\s*:\s*(?:18|19|20|21|22|23|24)px/giu) ?? []
    ).length,
    forbiddenFontFamilyCount: (
      visibleStyleOnly.match(/font-family\s*:\s*(?:Rubik|David|david)\b/giu) ?? []
    ).length,
  };
}

function auditModuleXmlTypography(moduleXml) {
  const documentValue = new DOMParser().parseFromString(moduleXml, "application/xml");
  const questions = Array.from(documentValue.getElementsByTagName("question"))
    .filter((questionNode) => questionNode.getAttribute("type") !== "category");
  const failures = [];

  questions.forEach((questionNode, index) => {
    const type = questionNode.getAttribute("type") ?? "";
    const name = questionNode.getElementsByTagName("name")[0]?.textContent?.trim() ?? "";
    const html = questionNode.getElementsByTagName("questiontext")[0]?.textContent ?? "";
    const audit = auditHtmlTypography(html);
    if (
      !audit.hasAssistant ||
      !audit.hasDefaultRem ||
      audit.forbiddenFontSizeCount > 0 ||
      audit.forbiddenFontFamilyCount > 0
    ) {
      failures.push({
        index: index + 1,
        type,
        name,
        ...audit,
      });
    }
  });

  return {
    questionCount: questions.length,
    failures,
  };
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

async function syncWorksheet(worksheetUrl, moduleXml, contentPages) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet/full-sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contentPages,
      moduleXml,
      relaxedMatching: true,
      respectPageNumbers: true,
      worksheetUrl,
    }),
  });
}

async function listLiveContentPages(worksheetUrl) {
  const response = await fetchJson(`${API_BASE}/render/moodle-worksheet-content-pages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worksheetUrl }),
  });

  return Array.isArray(response?.contentPages) ? response.contentPages : [];
}

function persistRenderedLesson(lesson, rendered, patchedModuleXml) {
  const index = String(lesson.numbering ? Number(lesson.numbering) - 1 : 0).padStart(2, "0");
  const renderDir = path.join(OUTPUT_DIR, "rendered", `${index}-${lesson.lessonId}`);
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
  const externalUrlsBySourceItemId = collectExternalActivityUrls(sourceReport);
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
      const renderDir = persistRenderedLesson(lesson, rendered, patched.moduleXml);
      const syncResult = await syncWorksheet(
        lesson.createdWorksheetUrl,
        patched.moduleXml,
        rendered.contentPages,
      );
      const liveContentPages = await listLiveContentPages(lesson.createdWorksheetUrl);
      const moduleTypography = auditModuleXmlTypography(patched.moduleXml);
      const contentTypographyFailures = liveContentPages
        .map((contentPage) => ({
          contentId: contentPage.contentId,
          contentName: contentPage.contentName,
          ...auditHtmlTypography(contentPage.contentHtml ?? ""),
        }))
        .filter(
          (contentPage) =>
            !contentPage.hasAssistant ||
            !contentPage.hasDefaultRem ||
            contentPage.forbiddenFontSizeCount > 0 ||
            contentPage.forbiddenFontFamilyCount > 0,
        );
      const expectedNames = rendered.contentPages.map((contentPage) => contentPage.contentName);
      const liveNames = liveContentPages.map((contentPage) => contentPage.contentName);

      Object.assign(target, {
        contentPageCount: rendered.contentPages.length,
        expectedNames,
        externalPlaceholderReplacementCount: patched.replacementCount,
        finalContentCount: syncResult?.finalContentCount ?? null,
        finalQuestionCount: syncResult?.finalQuestionCount ?? null,
        liveNames,
        moduleQuestionCount: moduleTypography.questionCount,
        moduleTypographyFailureCount: moduleTypography.failures.length,
        moduleTypographyFailures: moduleTypography.failures,
        contentTypographyFailureCount: contentTypographyFailures.length,
        contentTypographyFailures,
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
  report.errorCount = report.targets.filter((target) => target.status === "error").length;
  report.totalContentPages = report.targets.reduce(
    (sum, target) => sum + (target.contentPageCount ?? 0),
    0,
  );
  report.totalModuleTypographyFailures = report.targets.reduce(
    (sum, target) => sum + (target.moduleTypographyFailureCount ?? 0),
    0,
  );
  report.totalContentTypographyFailures = report.targets.reduce(
    (sum, target) => sum + (target.contentTypographyFailureCount ?? 0),
    0,
  );
  writeJson(REPORT_PATH, report);
  console.log(JSON.stringify({
    okCount: report.okCount,
    errorCount: report.errorCount,
    totalContentPages: report.totalContentPages,
    totalContentTypographyFailures: report.totalContentTypographyFailures,
    totalModuleTypographyFailures: report.totalModuleTypographyFailures,
  }, null, 2));
}

main().catch((error) => {
  console.error("refresh-gaava-content-names-typography failed:");
  console.error(error);
  process.exitCode = 1;
});
