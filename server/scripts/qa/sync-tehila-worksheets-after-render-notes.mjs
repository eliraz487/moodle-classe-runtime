import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import * as worksheetSyncArtifactModule from "../../../shared/moodleWorksheetSyncArtifacts.ts";

const {
  buildSafrut5781WorksheetContentSyncOptions,
  buildWorksheetContentSyncPages,
} = worksheetSyncArtifactModule.default ?? worksheetSyncArtifactModule;

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3000").replace(/\/+$/u, "");
const DATASET_ID = process.env.DATASET_ID ?? "classe-library-3";
const REPORT_PATH = path.resolve(
  process.env.TRANSFER_REPORT_PATH
    ?? "output/qa/live/transfer-tehila-2026-05-25/batch-report.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR
    ?? "output/qa/live/sync-tehila-worksheets-after-render-notes-2026-05-26",
);
const DRY_RUN = process.env.DRY_RUN === "1";
const UPDATE_REPORT_ARTIFACTS = process.env.UPDATE_REPORT_ARTIFACTS !== "0";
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

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function cmidFromUrl(url) {
  const parsed = new URL(url);
  return parsed.searchParams.get("id")
    ?? parsed.searchParams.get("cmid")
    ?? parsed.searchParams.get("update")
    ?? "";
}

async function fetchText(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(900_000),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${url}: ${body.slice(0, 900)}`);
  }
  return body;
}

async function fetchJson(url, init = {}) {
  const body = await fetchText(url, init);
  return body.trim() ? JSON.parse(body) : null;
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

function parseModuleQuestionSummaries(moduleXml) {
  return Array.from(moduleXml.matchAll(/<question type="([^"]+)">([\s\S]*?)<\/question>/gu))
    .filter(([, type]) => type !== "category")
    .map(([, type, block], index) => {
      const rawName = block.match(/<name><text>([\s\S]*?)<\/text><\/name>/u)?.[1] ?? "";
      const text = rawName
        .replace(/<!\[CDATA\[|\]\]>/gu, "")
        .replace(/&quot;/gu, "\"")
        .replace(/&amp;/gu, "&")
        .replace(/\s+/gu, " ")
        .trim();
      return {
        order: index + 1,
        type,
        name: text.slice(0, 220),
      };
    });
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

function loadTargets() {
  const report = JSON.parse(fs.readFileSync(REPORT_PATH, "utf8"));
  const targets = [];

  for (const unit of report.units ?? []) {
    for (const lesson of unit.lessons ?? []) {
      const lessonName = String(lesson.lessonName ?? "");
      if (
        lesson.lessonSectionTypeKey === "teacherGuide" ||
        lessonName.includes("מדריך למורה") ||
        !lesson.createdWorksheetUrl ||
        !lesson.lessonId
      ) {
        continue;
      }

      const cmid = cmidFromUrl(String(lesson.createdWorksheetUrl));
      if (TARGET_CMIDS.size > 0 && !TARGET_CMIDS.has(cmid)) {
        continue;
      }

      targets.push({
        cmid,
        lessonId: String(lesson.lessonId),
        lessonName,
        numbering: Number.isFinite(Number(lesson.numbering)) ? Number(lesson.numbering) : null,
        renderArtifactDir: lesson.renderArtifactDir ? path.resolve(lesson.renderArtifactDir) : null,
        unitId: String(unit.unitId ?? unit.id ?? ""),
        unitName: String(unit.unitName ?? unit.name ?? ""),
        worksheetUrl: String(lesson.createdWorksheetUrl),
      });
    }
  }

  return targets;
}

async function renderTarget(target) {
  const tasks = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/lessons/${encodeURIComponent(target.lessonId)}/tasks`,
  );
  const taskIds = (Array.isArray(tasks) ? tasks : [])
    .map((task) => String(task.id ?? ""))
    .filter(Boolean);
  if (taskIds.length === 0) {
    throw new Error(`No tasks found for ${target.cmid} ${target.lessonName}`);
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
    throw new Error(`No payloads returned for ${target.cmid} ${target.lessonName}`);
  }

  const baseBody = {
    payloads,
    datasetId: DATASET_ID,
    lessonId: target.lessonId,
    lessonName: target.lessonName,
    unitId: target.unitId,
  };
  const moduleXml = await fetchText(`${API_BASE}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...baseBody,
      category: `${target.unitName} + ${target.lessonName}`,
    }),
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
    DATASET_ID === "classe-library-3"
      ? buildSafrut5781WorksheetContentSyncOptions({ preserveSourcePageNumbers: true })
      : { preserveSourcePageNumbers: true },
  ).filter((page) => normalizeText(page.contentHtml));

  return {
    contentPages,
    moduleQuestionSummaries: parseModuleQuestionSummaries(moduleXml),
    moduleXml,
    payloadCount: payloads.length,
    splitXml,
    taskCount: taskIds.length,
  };
}

async function fullSyncTarget(target, rendered) {
  if (DRY_RUN) {
    return {
      dryRun: true,
      skippedSync: true,
    };
  }

  return fetchJson(`${API_BASE}/render/moodle-worksheet/full-sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      worksheetUrl: target.worksheetUrl,
      moduleXml: rendered.moduleXml,
      contentPages: rendered.contentPages,
      relaxedMatching: true,
      respectPageNumbers: true,
    }),
  });
}

function persistArtifacts(target, rendered, resultDir) {
  writeText(path.join(resultDir, "module.xml"), rendered.moduleXml);
  writeText(path.join(resultDir, "split.xml"), rendered.splitXml);
  writeJson(path.join(resultDir, "content-pages.json"), rendered.contentPages);

  if (UPDATE_REPORT_ARTIFACTS && target.renderArtifactDir) {
    writeText(path.join(target.renderArtifactDir, "module.xml"), rendered.moduleXml);
    writeText(path.join(target.renderArtifactDir, "split.xml"), rendered.splitXml);
    writeJson(path.join(target.renderArtifactDir, "content-pages.json"), rendered.contentPages);
  }
}

async function main() {
  ensureDirectory(OUT_DIR);
  const targets = loadTargets();
  const results = [];

  for (const [index, target] of targets.entries()) {
    console.log(`${index + 1}/${targets.length} sync ${target.cmid} ${target.lessonName}`);
    const resultDir = path.join(OUT_DIR, "rendered", `${target.cmid}-${target.lessonId}`);
    const startedAt = Date.now();
    try {
      const rendered = await renderTarget(target);
      persistArtifacts(target, rendered, resultDir);
      const syncResult = await fullSyncTarget(target, rendered);
      const result = {
        ...target,
        dryRun: DRY_RUN,
        durationMs: Date.now() - startedAt,
        taskCount: rendered.taskCount,
        payloadCount: rendered.payloadCount,
        moduleQuestionCount: rendered.moduleQuestionSummaries.length,
        contentPageCount: rendered.contentPages.length,
        moduleQuestionSummaries: rendered.moduleQuestionSummaries,
        syncResult,
        ok: true,
      };
      results.push(result);
      writeJson(path.join(OUT_DIR, "progress.json"), {
        generatedAt: new Date().toISOString(),
        processed: index + 1,
        total: targets.length,
        results,
      });
    } catch (error) {
      const result = {
        ...target,
        dryRun: DRY_RUN,
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
        ok: false,
      };
      results.push(result);
      writeJson(path.join(OUT_DIR, "progress.json"), {
        generatedAt: new Date().toISOString(),
        processed: index + 1,
        total: targets.length,
        results,
      });
      console.error(result.error);
      if (!DRY_RUN) {
        break;
      }
    }
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    dryRun: DRY_RUN,
    total: targets.length,
    ok: results.filter((result) => result.ok).length,
    failed: results.filter((result) => !result.ok).length,
    synced: results.filter((result) => result.ok && !result.dryRun).length,
    rendered: results.filter((result) => result.ok).length,
    results: results.map((result) => ({
      cmid: result.cmid,
      lessonName: result.lessonName,
      ok: result.ok,
      moduleQuestionCount: result.moduleQuestionCount,
      contentPageCount: result.contentPageCount,
      error: result.error,
    })),
  };
  writeJson(path.join(OUT_DIR, "results.json"), results);
  writeJson(path.join(OUT_DIR, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));

  if (summary.failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
