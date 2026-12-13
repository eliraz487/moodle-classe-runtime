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

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3000").replace(/\/+$/u, "");
const DATASET_ID = process.env.DATASET_ID ?? "classe-library-3";
const REPORT_PATH = path.resolve(
  process.env.TRANSFER_REPORT_PATH
    ?? "output/qa/live/transfer-tehila-2026-05-25/batch-report.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR
    ?? "output/qa/live/refresh-tehila-content-pages-after-splitscreen-fix-2026-05-25",
);
const DRY_RUN = process.env.DRY_RUN === "1";
const INCLUDE_GAVA_TARGETS =
  String(process.env.INCLUDE_GAVA_TARGETS ?? "false").toLowerCase() === "true";
const TARGET_CMIDS = new Set(
  String(process.env.TARGET_CMIDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

const GAVA_TARGETS = [
  { cmid: "1822865", lessonId: "175617", lessonName: "על המשוררת", numbering: 1 },
  { cmid: "1822887", lessonId: "175642", lessonName: "בין יהירות לענוה", numbering: 2 },
  { cmid: "1822870", lessonId: "175535", lessonName: "קריאה ראשונה", numbering: 3 },
  { cmid: "1822891", lessonId: "175644", lessonName: "תמונת הסלעים בשיר", numbering: 4 },
  { cmid: "1822873", lessonId: "175645", lessonName: "אמצעי עיצוב", numbering: 5 },
  { cmid: "1822874", lessonId: "175646", lessonName: "בסיום הקריאה", numbering: 6 },
  { cmid: "1822893", lessonId: "175621", lessonName: "סלעים", numbering: 7 },
  { cmid: "1822895", lessonId: "175622", lessonName: "מדרש תמונה", numbering: 8 },
  { cmid: "1822897", lessonId: "175620", lessonName: "שיר במתנה", numbering: 9 },
  { cmid: "1822879", lessonId: "1649679", lessonName: "הדהוד משולב כלי AI", numbering: 10 },
  { cmid: "1822880", lessonId: "193812", lessonName: "שאלה מסכמת א", numbering: 11 },
  { cmid: "1822881", lessonId: "976104", lessonName: "שאלה מסכמת ב", numbering: 12 },
  { cmid: "1822882", lessonId: "977325", lessonName: "שאלה מסכמת ג", numbering: 13 },
  { cmid: "1822883", lessonId: "1649300", lessonName: "שאלה מסכמת ד", numbering: 14 },
  { cmid: "1822884", lessonId: "1743910", lessonName: "שאלה מסכמת ה", numbering: 15 },
].map((target) => ({
  ...target,
  source: "gava-manual",
  unitId: "40382",
  unitName: "שירה מודרנית: גאווה / דליה רביקוביץ'",
  worksheetUrl: `https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=${target.cmid}`,
}));

function ensureDirectory(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

async function fetchText(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(600_000),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${url}: ${body.slice(0, 800)}`);
  }
  return body;
}

async function fetchJson(url, init = {}) {
  const body = await fetchText(url, init);
  return body.trim() ? JSON.parse(body) : null;
}

function cmidFromUrl(url) {
  const parsed = new URL(url);
  return parsed.searchParams.get("id")
    ?? parsed.searchParams.get("cmid")
    ?? parsed.searchParams.get("update")
    ?? "";
}

function normalizeText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/id="hotWord-\d+"/gu, "")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&quot;/gu, "\"")
    .replace(/&nbsp;/gu, " ")
    .replace(/&amp;/gu, "&")
    .replace(/[“”„‟"׳״'`´]/gu, " ")
    .replace(/[.,:;!?()[\]{}<>]/gu, " ")
    .replace(/[־–—-]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeHtmlForComparison(value) {
  return String(value ?? "")
    .replace(/\s+/gu, " ")
    .replace(/id="hotWord-\d+"/gu, "")
    .trim();
}

function sampleText(value, length = 140) {
  return normalizeText(value).slice(0, length);
}

function parseSplitScreenXmlDetailed(xml) {
  const documentValue = new DOMParser().parseFromString(xml, "application/xml");
  return Array.from(documentValue.getElementsByTagName("page")).map((pageNode) => ({
    pageNumber: Number(pageNode.getAttribute("pageNumber") ?? 0),
    items: Array.from(pageNode.getElementsByTagName("item")).map((itemNode) => ({
      html: itemNode.getElementsByTagName("html")[0]?.textContent ?? "",
      widgetType: itemNode.getAttribute("widgetType")?.trim() ?? "",
    })),
  }));
}

function loadTargets() {
  const report = JSON.parse(fs.readFileSync(REPORT_PATH, "utf8"));
  const targets = [];
  const seenCmids = new Set();
  for (const unit of report.units ?? []) {
    for (const lesson of unit.lessons ?? []) {
      const lessonName = String(lesson.lessonName ?? "");
      const sectionType = String(lesson.lessonSectionTypeKey ?? "");
      if (sectionType === "teacherGuide" || lessonName.includes("מדריך למורה")) {
        continue;
      }
      if (!lesson.createdWorksheetUrl || !lesson.lessonId) {
        continue;
      }
      const cmid = cmidFromUrl(lesson.createdWorksheetUrl);
      if (TARGET_CMIDS.size > 0 && !TARGET_CMIDS.has(cmid)) {
        continue;
      }
      seenCmids.add(cmid);
      targets.push({
        cmid,
        source: "transfer-report",
        lessonId: String(lesson.lessonId),
        lessonName,
        numbering: Number.isFinite(Number(lesson.numbering)) ? Number(lesson.numbering) : null,
        unitId: String(unit.unitId ?? unit.id ?? ""),
        unitName: String(unit.unitName ?? unit.name ?? ""),
        worksheetUrl: String(lesson.createdWorksheetUrl),
      });
    }
  }
  if (INCLUDE_GAVA_TARGETS) {
    for (const target of GAVA_TARGETS) {
      if (TARGET_CMIDS.size > 0 && !TARGET_CMIDS.has(target.cmid)) {
        continue;
      }
      if (seenCmids.has(target.cmid)) {
        continue;
      }
      seenCmids.add(target.cmid);
      targets.push(target);
    }
  }
  return targets;
}

async function renderDesiredContentPages(target) {
  const tasks = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/lessons/${encodeURIComponent(target.lessonId)}/tasks`,
  );
  const taskIds = (Array.isArray(tasks) ? tasks : [])
    .map((task) => String(task.id ?? ""))
    .filter(Boolean);
  if (taskIds.length === 0) {
    return {
      moduleXml: "",
      splitXml: "",
      contentPages: [],
      taskCount: 0,
      payloadCount: 0,
    };
  }

  const payloadResponse = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/tasks/payloads`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskIds, lessonId: target.lessonId }),
    },
  );
  const payloads = Array.isArray(payloadResponse?.payloads) ? payloadResponse.payloads : [];
  if (payloads.length === 0) {
    return {
      moduleXml: "",
      splitXml: "",
      contentPages: [],
      taskCount: taskIds.length,
      payloadCount: 0,
    };
  }

  const baseBody = {
    payloads,
    datasetId: DATASET_ID,
    lessonId: target.lessonId,
    lessonName: target.lessonName,
    unitId: target.unitId,
  };
  const category = `${target.unitName} + ${target.lessonName}`;
  const moduleXml = await fetchText(`${API_BASE}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...baseBody, category }),
  });
  const splitXml = await fetchText(`${API_BASE}/renderSplitScreen`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...baseBody,
      splitOptions: { includeAreaOne: true, pageStartIndex: 1 },
    }),
  });
  const contentPageOptions = {
    allowedPageNumbers: extractModuleQuestionPageNumbers(moduleXml),
    lessonNumber: target.numbering,
    lessonTitle: target.lessonName,
  };
  const contentPages = buildWorksheetContentSyncPages(
    parseSplitScreenXmlDetailed(splitXml),
    DATASET_ID === "classe-library-3"
      ? buildSafrut5781WorksheetContentSyncOptions(contentPageOptions)
      : contentPageOptions,
  ).filter((page) => normalizeText(page.contentHtml));

  return {
    moduleXml,
    splitXml,
    contentPages,
    taskCount: taskIds.length,
    payloadCount: payloads.length,
  };
}

async function listContentPages(worksheetUrl) {
  const result = await fetchJson(`${API_BASE}/render/moodle-worksheet-content-pages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worksheetUrl }),
  });
  return Array.isArray(result?.contentPages) ? result.contentPages : [];
}

async function deleteContentPages(worksheetUrl) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet-content-pages/delete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worksheetUrl, deleteAll: true }),
  });
}

async function createContentPage(worksheetUrl, contentPage) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet-content-pages/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      worksheetUrl,
      contentHtml: contentPage.contentHtml,
      contentName: contentPage.contentName,
      pageNumber: contentPage.pageNumber,
    }),
  });
}

function contentPagesMatch(currentPages, desiredPages) {
  const current = currentPages
    .map((page) => normalizeHtmlForComparison(page.contentHtml))
    .filter(Boolean)
    .sort();
  const desired = desiredPages
    .map((page) => normalizeHtmlForComparison(page.contentHtml))
    .filter(Boolean)
    .sort();
  return current.length === desired.length && current.every((value, index) => value === desired[index]);
}

function hasMeaningfulExistingContent(pages) {
  return pages.some((page) => sampleText(page.contentHtml, 80).length >= 30);
}

async function processTarget(target) {
  const targetDir = path.join(OUT_DIR, "rendered", `${target.cmid}-${target.lessonId}`);
  const rendered = await renderDesiredContentPages(target);
  writeText(path.join(targetDir, "module.xml"), rendered.moduleXml);
  writeText(path.join(targetDir, "split.xml"), rendered.splitXml);
  writeJson(path.join(targetDir, "content-pages.json"), rendered.contentPages);

  const before = await listContentPages(target.worksheetUrl);
  const result = {
    ...target,
    taskCount: rendered.taskCount,
    payloadCount: rendered.payloadCount,
    beforeContentCount: before.length,
    desiredContentCount: rendered.contentPages.length,
    beforeSamples: before.map((page) => ({
      contentId: page.contentId,
      contentName: page.contentName,
      textSample: sampleText(page.contentHtml),
    })),
    desiredSamples: rendered.contentPages.map((page) => ({
      contentName: page.contentName,
      pageNumber: page.pageNumber,
      textSample: sampleText(page.contentHtml),
    })),
    action: "none",
    status: "pending",
  };

  if (contentPagesMatch(before, rendered.contentPages)) {
    result.action = "skipped_already_correct";
    result.status = "ok";
    return result;
  }

  if (rendered.contentPages.length === 0 && hasMeaningfulExistingContent(before)) {
    result.action = "skipped_preserved_existing_content";
    result.status = "ok";
    result.preservedReason = "Desired render is empty, but Moodle already has meaningful content pages.";
    return result;
  }

  if (DRY_RUN) {
    result.action = "would_refresh";
    result.status = "ok";
    return result;
  }

  const deleteResult = await deleteContentPages(target.worksheetUrl);
  result.deletedContentCount = Number(deleteResult?.deletedCount ?? 0);
  result.createdPages = [];
  for (const desiredPage of rendered.contentPages) {
    const createResult = await createContentPage(target.worksheetUrl, desiredPage);
    result.createdPages.push({
      contentName: desiredPage.contentName,
      pageNumber: desiredPage.pageNumber,
      createdContentIds: Array.isArray(createResult?.createdContentPages)
        ? createResult.createdContentPages.map((entry) => entry.contentId).filter(Boolean)
        : [],
    });
  }

  const after = await listContentPages(target.worksheetUrl);
  result.afterContentCount = after.length;
  result.afterSamples = after.map((page) => ({
    contentId: page.contentId,
    contentName: page.contentName,
    textSample: sampleText(page.contentHtml),
  }));
  result.status = contentPagesMatch(after, rendered.contentPages) ? "ok" : "error";
  result.action = "refreshed";
  if (result.status !== "ok") {
    result.error = "Content pages did not match desired render after refresh";
  }
  return result;
}

async function main() {
  ensureDirectory(OUT_DIR);
  const targets = loadTargets();
  if (targets.length === 0) {
    throw new Error("No Tehila worksheet targets found");
  }

  const report = {
    startedAt: new Date().toISOString(),
    dryRun: DRY_RUN,
    datasetId: DATASET_ID,
    reportPath: REPORT_PATH,
    includeGavaTargets: INCLUDE_GAVA_TARGETS,
    targetCmids: TARGET_CMIDS.size ? Array.from(TARGET_CMIDS).sort() : [],
    results: [],
  };

  for (const [index, target] of targets.entries()) {
    console.log(`[${index + 1}/${targets.length}] ${target.cmid} ${target.lessonName}`);
    try {
      report.results.push(await processTarget(target));
    } catch (error) {
      report.results.push({
        ...target,
        status: "error",
        action: "error",
        error: String(error instanceof Error ? error.message : error),
      });
    }
    writeJson(path.join(OUT_DIR, "report.json"), report);
  }

  const summary = {
    startedAt: report.startedAt,
    finishedAt: new Date().toISOString(),
    dryRun: DRY_RUN,
    targetCount: report.results.length,
    okCount: report.results.filter((result) => result.status === "ok").length,
    errorCount: report.results.filter((result) => result.status === "error").length,
    refreshedCount: report.results.filter((result) => result.action === "refreshed").length,
    wouldRefreshCount: report.results.filter((result) => result.action === "would_refresh").length,
    skippedAlreadyCorrectCount: report.results.filter((result) => result.action === "skipped_already_correct").length,
    emptyDesiredCount: report.results.filter((result) => result.desiredContentCount === 0).length,
    errorResults: report.results
      .filter((result) => result.status === "error")
      .map((result) => ({
        cmid: result.cmid,
        lessonName: result.lessonName,
        error: result.error,
      })),
  };
  writeJson(path.join(OUT_DIR, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
