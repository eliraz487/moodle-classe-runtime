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

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/u, "");
const DATASET_ID = process.env.DATASET_ID ?? "classe-library-3";
const SOURCE_MAP_PATH = path.resolve(
  process.env.SOURCE_MAP_PATH ?? "output/qa/live/safrut5781-source-map-2026-06-24-targeted-content-loss.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR
    ?? `output/qa/live/refresh-safrut5781-content-pages-from-source-map-${new Date().toISOString().slice(0, 10)}`,
);
const DRY_RUN = String(process.env.DRY_RUN ?? "true").toLowerCase() !== "false";
const FORCE_REFRESH = String(process.env.FORCE_REFRESH ?? "false").toLowerCase() === "true";
const ASSUME_TARGETS_NEED_REFRESH =
  String(process.env.ASSUME_TARGETS_NEED_REFRESH ?? "false").toLowerCase() === "true";
const VERIFY_AFTER_REFRESH =
  String(process.env.VERIFY_AFTER_REFRESH ?? "true").toLowerCase() !== "false";
const USE_BATCH_REPLACE =
  String(process.env.USE_BATCH_REPLACE ?? "true").toLowerCase() !== "false";
const MIN_COVERAGE = Math.min(
  1,
  Math.max(0, Number.parseFloat(process.env.MIN_COVERAGE ?? "0.78") || 0.78),
);
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.REQUEST_TIMEOUT_MS ?? "900000", 10) || 900_000,
);
const CONCURRENCY = Math.max(1, Number.parseInt(process.env.CONCURRENCY ?? "3", 10) || 3);
const RESUME_FROM_PROGRESS =
  String(process.env.RESUME_FROM_PROGRESS ?? "true").toLowerCase() !== "false";
const TARGET_CMIDS = new Set(
  String(process.env.TARGET_CMIDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const EXCLUDED_WORK_PATTERN = new RegExp(
  String(process.env.EXCLUDED_WORK_PATTERN ?? "תהילה|גאווה"),
  "u",
);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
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
    signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${url}: ${body.slice(0, 1000)}`);
  }
  return body;
}

async function fetchJson(url, init = {}) {
  const body = await fetchText(url, init);
  return body.trim() ? JSON.parse(body) : null;
}

function normalizeText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/<script[\s\S]*?<\/script>/giu, " ")
    .replace(/<style[\s\S]*?<\/style>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, "\"")
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/[“”„‟"׳״'`´]/gu, " ")
    .replace(/[.,:;!?()[\]{}<>]/gu, " ")
    .replace(/[־–—-]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function sampleText(value, length = 180) {
  return normalizeText(value).slice(0, length);
}

function tokenize(value) {
  return normalizeText(value)
    .split(/\s+/gu)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
}

function textCoverage(sourceHtml, candidateHtml) {
  const sourceTokens = tokenize(sourceHtml);
  if (sourceTokens.length === 0) {
    return 1;
  }
  const candidateText = ` ${normalizeText(candidateHtml)} `;
  let hitCount = 0;
  for (const token of sourceTokens) {
    if (candidateText.includes(` ${token} `)) {
      hitCount += 1;
    }
  }
  return hitCount / sourceTokens.length;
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
  const sourceMap = JSON.parse(fs.readFileSync(SOURCE_MAP_PATH, "utf8"));
  return (Array.isArray(sourceMap.results) ? sourceMap.results : [])
    .filter((target) => target.cmid && target.lessonId && target.worksheetUrl)
    .filter((target) => TARGET_CMIDS.size === 0 || TARGET_CMIDS.has(String(target.cmid)))
    .filter((target) => {
      const combined = `${target.unitName ?? ""} ${target.workTitle ?? ""} ${target.lessonName ?? ""}`;
      return !EXCLUDED_WORK_PATTERN.test(combined);
    })
    .map((target) => ({
      cmid: String(target.cmid),
      lessonId: String(target.lessonId),
      lessonName: String(target.lessonName ?? ""),
      numbering: target.numbering ?? null,
      unitId: String(target.unitId ?? ""),
      unitName: String(target.unitName ?? ""),
      worksheetUrl: String(target.worksheetUrl),
      workTitle: String(target.workTitle ?? ""),
    }));
}

async function renderDesiredContentPages(target) {
  const tasks = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/lessons/${encodeURIComponent(target.lessonId)}/tasks`,
  );
  const taskIds = (Array.isArray(tasks) ? tasks : [])
    .map((task) => String(task.id ?? ""))
    .filter(Boolean);
  if (taskIds.length === 0) {
    return { moduleXml: "", splitXml: "", contentPages: [], taskCount: 0, payloadCount: 0 };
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
    return { moduleXml: "", splitXml: "", contentPages: [], taskCount: taskIds.length, payloadCount: 0 };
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
  const contentPages = buildWorksheetContentSyncPages(
    parseSplitScreenXmlDetailed(splitXml),
    buildSafrut5781WorksheetContentSyncOptions({
      allowedPageNumbers: extractModuleQuestionPageNumbers(moduleXml),
      lessonNumber: target.numbering,
      lessonTitle: target.lessonName,
    }),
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

async function replaceContentPages(worksheetUrl, contentPages) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet-content-pages/replace`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worksheetUrl, contentPages }),
  });
}

function compareContentPages(currentPages, desiredPages) {
  const details = desiredPages.map((desiredPage, index) => {
    const currentByIndex = currentPages[index] ?? null;
    const bestCoverage = currentPages.reduce(
      (best, currentPage) => Math.max(best, textCoverage(desiredPage.contentHtml, currentPage.contentHtml)),
      0,
    );
    const indexCoverage = currentByIndex
      ? textCoverage(desiredPage.contentHtml, currentByIndex.contentHtml)
      : 0;
    return {
      desiredContentName: desiredPage.contentName,
      desiredPageNumber: desiredPage.pageNumber,
      desiredTextLength: normalizeText(desiredPage.contentHtml).length,
      currentContentId: currentByIndex?.contentId ?? null,
      currentContentName: currentByIndex?.contentName ?? null,
      currentTextLength: normalizeText(currentByIndex?.contentHtml ?? "").length,
      indexCoverage,
      bestCoverage,
      desiredSample: sampleText(desiredPage.contentHtml),
      currentSample: sampleText(currentByIndex?.contentHtml ?? ""),
    };
  });

  const lowCoverage = details.filter((entry) =>
    entry.desiredTextLength >= 40 && entry.bestCoverage < MIN_COVERAGE,
  );
  return {
    details,
    lowCoverage,
    currentCount: currentPages.length,
    desiredCount: desiredPages.length,
    needsRefresh:
      FORCE_REFRESH
      || (desiredPages.length > 0 && currentPages.length !== desiredPages.length)
      || lowCoverage.length > 0,
  };
}

async function processTarget(target) {
  const targetDir = path.join(OUT_DIR, "rendered", `${target.cmid}-${target.lessonId}`);
  const rendered = await renderDesiredContentPages(target);
  writeText(path.join(targetDir, "module.xml"), rendered.moduleXml);
  writeText(path.join(targetDir, "split.xml"), rendered.splitXml);
  writeJson(path.join(targetDir, "content-pages.json"), rendered.contentPages);

  const before = ASSUME_TARGETS_NEED_REFRESH ? [] : await listContentPages(target.worksheetUrl);
  const comparison = compareContentPages(before, rendered.contentPages);
  const result = {
    ...target,
    taskCount: rendered.taskCount,
    payloadCount: rendered.payloadCount,
    beforeContentCount: before.length,
    desiredContentCount: rendered.contentPages.length,
    comparison,
    action: "skipped_ok",
    status: "ok",
  };

  if (!ASSUME_TARGETS_NEED_REFRESH && (!comparison.needsRefresh || rendered.contentPages.length === 0)) {
    return result;
  }

  if (DRY_RUN) {
    result.action = "would_refresh";
    return result;
  }

  if (USE_BATCH_REPLACE) {
    const replaceResult = await replaceContentPages(target.worksheetUrl, rendered.contentPages);
    result.deletedContentCount = Number(replaceResult?.deletedContentCount ?? 0);
    result.createdPages = Array.isArray(replaceResult?.createdContentPages)
      ? replaceResult.createdContentPages.map((entry) => ({
          contentName: entry.contentName,
          pageNumber: entry.pageNumber,
          createdContentIds: [entry.contentId].filter(Boolean),
        }))
      : [];
    result.replaceResult = replaceResult;
  } else {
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
  }

  result.action = "refreshed";
  if (VERIFY_AFTER_REFRESH) {
    const after = await listContentPages(target.worksheetUrl);
    result.afterContentCount = after.length;
    result.afterComparison = compareContentPages(after, rendered.contentPages);
    result.status = result.afterComparison.lowCoverage.length === 0 ? "ok" : "error";
    if (result.status !== "ok") {
      result.error = "Text coverage is still low after refresh";
    }
  }
  return result;
}

async function runWithConcurrency(items, concurrency, handler) {
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      await handler(items[index], index);
    }
  }));
}

async function main() {
  ensureDirectory(OUT_DIR);
  const progressPath = path.join(OUT_DIR, "report.progress.json");
  const previousProgress =
    RESUME_FROM_PROGRESS && fs.existsSync(progressPath)
      ? JSON.parse(fs.readFileSync(progressPath, "utf8"))
      : null;
  const completedCmids = new Set(
    (previousProgress?.results ?? [])
      .filter((result) => result.action !== "error")
      .map((result) => String(result.cmid)),
  );
  const targets = loadTargets();
  const pendingTargets = targets.filter((target) => !completedCmids.has(target.cmid));
  const report = {
    startedAt: previousProgress?.startedAt ?? new Date().toISOString(),
    apiBase: API_BASE,
    concurrency: CONCURRENCY,
    datasetId: DATASET_ID,
    dryRun: DRY_RUN,
    excludedWorkPattern: String(EXCLUDED_WORK_PATTERN),
    assumeTargetsNeedRefresh: ASSUME_TARGETS_NEED_REFRESH,
    forceRefresh: FORCE_REFRESH,
    minCoverage: MIN_COVERAGE,
    pendingCount: pendingTargets.length,
    verifyAfterRefresh: VERIFY_AFTER_REFRESH,
    useBatchReplace: USE_BATCH_REPLACE,
    resumedResultCount: previousProgress?.results?.length ?? 0,
    resumeFromProgress: RESUME_FROM_PROGRESS,
    sourceMapPath: SOURCE_MAP_PATH,
    targetCount: targets.length,
    targetCmids: TARGET_CMIDS.size ? Array.from(TARGET_CMIDS).sort() : [],
    results: [...(previousProgress?.results ?? [])],
  };

  const recordResult = (result) => {
    const existingIndex = report.results.findIndex((item) => String(item.cmid) === String(result.cmid));
    if (existingIndex >= 0) {
      report.results[existingIndex] = result;
    } else {
      report.results.push(result);
    }
    writeJson(progressPath, report);
  };

  await runWithConcurrency(pendingTargets, CONCURRENCY, async (target, index) => {
    process.stdout.write(`[${index + 1}/${targets.length}] ${target.cmid} ${target.lessonName}\n`);
    try {
      recordResult(await processTarget(target));
    } catch (error) {
      recordResult({
        ...target,
        status: "error",
        action: "error",
        error: String(error instanceof Error ? error.message : error),
      });
    }
  });

  report.endedAt = new Date().toISOString();
  report.summary = {
    targetCount: report.results.length,
    okCount: report.results.filter((result) => result.status === "ok").length,
    errorCount: report.results.filter((result) => result.status === "error").length,
    refreshedCount: report.results.filter((result) => result.action === "refreshed").length,
    wouldRefreshCount: report.results.filter((result) => result.action === "would_refresh").length,
    skippedOkCount: report.results.filter((result) => result.action === "skipped_ok").length,
    lowCoverageCount: report.results.filter((result) =>
      result.comparison?.lowCoverage?.length > 0,
    ).length,
    lowCoverage: report.results
      .filter((result) => result.comparison?.lowCoverage?.length > 0)
      .map((result) => ({
        cmid: result.cmid,
        lessonName: result.lessonName,
        worksheetUrl: result.worksheetUrl,
        lowCoverage: result.comparison.lowCoverage.map((entry) => ({
          desiredContentName: entry.desiredContentName,
          desiredPageNumber: entry.desiredPageNumber,
          bestCoverage: Number(entry.bestCoverage.toFixed(3)),
          currentTextLength: entry.currentTextLength,
          desiredTextLength: entry.desiredTextLength,
          desiredSample: entry.desiredSample,
          currentSample: entry.currentSample,
        })),
      })),
    errorResults: report.results
      .filter((result) => result.status === "error")
      .map((result) => ({
        cmid: result.cmid,
        lessonName: result.lessonName,
        error: result.error,
      })),
  };
  writeJson(path.join(OUT_DIR, "report.json"), report);
  writeJson(path.join(OUT_DIR, "summary.json"), report.summary);
  console.log(JSON.stringify(report.summary, null, 2));
}

main().catch((error) => {
  console.error("refresh-safrut5781-content-pages-from-source-map failed:");
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
