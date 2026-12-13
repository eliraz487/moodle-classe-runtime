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
const REFRESH_REPORT_PATH = path.resolve(
  process.env.REFRESH_REPORT_PATH
    ?? "output/qa/live/refresh-safrut5781-transferred-content-pages-2026-05-25/report.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/audit-safrut5781-content-page-gaps-2026-05-26",
);
const TARGET_CMIDS = new Set(
  String(process.env.TARGET_CMIDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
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

function normalizeText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/<script[\s\S]*?<\/script>/giu, " ")
    .replace(/<style[\s\S]*?<\/style>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/gu, " ")
    .replace(/&amp;/gu, "&")
    .replace(/&quot;/gu, "\"")
    .replace(/\s+/gu, " ")
    .trim();
}

function sampleText(value, length = 180) {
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
  const report = JSON.parse(fs.readFileSync(REFRESH_REPORT_PATH, "utf8"));
  return (Array.isArray(report.results) ? report.results : [])
    .filter((target) => target.cmid && target.lessonId && target.worksheetUrl)
    .filter((target) => TARGET_CMIDS.size === 0 || TARGET_CMIDS.has(String(target.cmid)))
    .map((target) => ({
      cmid: String(target.cmid),
      lessonId: String(target.lessonId),
      lessonName: String(target.lessonName ?? ""),
      numbering: target.numbering ?? null,
      unitId: String(target.unitId ?? ""),
      unitName: String(target.unitName ?? ""),
      worksheetUrl: String(target.worksheetUrl),
      source: String(target.source ?? ""),
    }));
}

async function listCurrentContentPages(worksheetUrl) {
  const result = await fetchJson(`${API_BASE}/render/moodle-worksheet-content-pages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worksheetUrl }),
  });
  return Array.isArray(result?.contentPages) ? result.contentPages : [];
}

async function renderLesson(target) {
  const tasks = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/lessons/${encodeURIComponent(target.lessonId)}/tasks`,
  );
  const taskIds = (Array.isArray(tasks) ? tasks : [])
    .map((task) => String(task.id ?? ""))
    .filter(Boolean);
  if (taskIds.length === 0) {
    return {
      taskCount: 0,
      payloadCount: 0,
      moduleXml: "",
      splitXml: "",
      splitPages: [],
      currentDesiredPages: [],
      sourcePreservedPages: [],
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
      taskCount: taskIds.length,
      payloadCount: 0,
      moduleXml: "",
      splitXml: "",
      splitPages: [],
      currentDesiredPages: [],
      sourcePreservedPages: [],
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
  const splitPages = parseSplitScreenXmlDetailed(splitXml);
  const currentDesiredPages = buildWorksheetContentSyncPages(
    splitPages,
    buildSafrut5781WorksheetContentSyncOptions({
      allowedPageNumbers: extractModuleQuestionPageNumbers(moduleXml),
      lessonNumber: target.numbering,
    }),
  ).filter((page) => normalizeText(page.contentHtml));
  const sourcePreservedPages = buildWorksheetContentSyncPages(
    splitPages,
    buildSafrut5781WorksheetContentSyncOptions({ preserveSourcePageNumbers: true }),
  ).filter((page) => normalizeText(page.contentHtml));

  return {
    taskCount: taskIds.length,
    payloadCount: payloads.length,
    moduleXml,
    splitXml,
    splitPages,
    currentDesiredPages,
    sourcePreservedPages,
  };
}

async function processTarget(target) {
  const currentContentPages = await listCurrentContentPages(target.worksheetUrl);
  const rendered = await renderLesson(target);

  return {
    ...target,
    taskCount: rendered.taskCount,
    payloadCount: rendered.payloadCount,
    currentContentCount: currentContentPages.length,
    currentDesiredCount: rendered.currentDesiredPages.length,
    sourcePreservedCount: rendered.sourcePreservedPages.length,
    splitPageCount: rendered.splitPages.length,
    currentContentSamples: currentContentPages.map((page) => ({
      contentId: page.contentId,
      contentName: page.contentName,
      textSample: sampleText(page.contentHtml),
    })),
    currentDesiredSamples: rendered.currentDesiredPages.map((page) => ({
      pageNumber: page.pageNumber,
      contentName: page.contentName,
      textSample: sampleText(page.contentHtml),
    })),
    sourcePreservedSamples: rendered.sourcePreservedPages.map((page) => ({
      pageNumber: page.pageNumber,
      contentName: page.contentName,
      textSample: sampleText(page.contentHtml),
    })),
    needsRepair:
      currentContentPages.length === 0
      && rendered.currentDesiredPages.length === 0
      && rendered.sourcePreservedPages.length > 0,
    desiredDropsSourceContent:
      rendered.currentDesiredPages.length === 0
      && rendered.sourcePreservedPages.length > 0,
  };
}

async function main() {
  ensureDirectory(OUT_DIR);
  const targets = loadTargets();
  const report = {
    startedAt: new Date().toISOString(),
    apiBase: API_BASE,
    datasetId: DATASET_ID,
    refreshReportPath: REFRESH_REPORT_PATH,
    targetCount: targets.length,
    results: [],
  };

  for (const [index, target] of targets.entries()) {
    console.log(`[${index + 1}/${targets.length}] audit ${target.cmid} ${target.lessonName}`);
    try {
      report.results.push(await processTarget(target));
    } catch (error) {
      report.results.push({
        ...target,
        status: "error",
        error: String(error instanceof Error ? error.message : error),
      });
    }
    writeJson(path.join(OUT_DIR, "report.json"), report);
  }

  const summary = {
    startedAt: report.startedAt,
    finishedAt: new Date().toISOString(),
    targetCount: report.results.length,
    errorCount: report.results.filter((result) => result.status === "error").length,
    currentEmptyCount: report.results.filter((result) => result.currentContentCount === 0).length,
    currentDesiredEmptyCount: report.results.filter((result) => result.currentDesiredCount === 0).length,
    sourcePreservedNonEmptyCount: report.results.filter((result) => result.sourcePreservedCount > 0).length,
    desiredDropsSourceContentCount: report.results.filter((result) => result.desiredDropsSourceContent).length,
    needsRepairCount: report.results.filter((result) => result.needsRepair).length,
    needsRepair: report.results
      .filter((result) => result.needsRepair)
      .map((result) => ({
        cmid: result.cmid,
        lessonId: result.lessonId,
        lessonName: result.lessonName,
        numbering: result.numbering,
        sourcePreservedCount: result.sourcePreservedCount,
        sourcePreservedSamples: result.sourcePreservedSamples,
      })),
  };
  writeJson(path.join(OUT_DIR, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
