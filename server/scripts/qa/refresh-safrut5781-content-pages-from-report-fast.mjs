import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { request } from "playwright";
import * as worksheetSyncArtifactModule from "../../../shared/moodleWorksheetSyncArtifacts.ts";

const { buildContentPageHtml } =
  worksheetSyncArtifactModule.default ?? worksheetSyncArtifactModule;

const ORIGIN = "https://artzi.lms.education.gov.il";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? `output/qa/live/refresh-safrut5781-content-pages-fast-${new Date().toISOString().slice(0, 10)}`,
);
const DRY_RUN = String(process.env.DRY_RUN ?? "true").toLowerCase() !== "false";
const CONCURRENCY = Math.max(1, Number.parseInt(process.env.CONTENT_PAGE_CONCURRENCY ?? "4", 10) || 4);
const RESUME_FROM_PROGRESS =
  String(process.env.RESUME_FROM_PROGRESS ?? "true").toLowerCase() !== "false";
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const EXCLUDED_WORK_PATTERN = new RegExp(
  process.env.EXCLUDED_WORK_PATTERN ?? "תהילה|גאווה",
  "u",
);
const REPORT_PATHS = String(
  process.env.REPORT_PATHS
    ?? [
      "output/qa/live/refresh-safrut5781-content-page-design-2026-06-24-live/report.json",
      "output/qa/live/refresh-safrut5781-content-page-design-2026-06-24-error-retry/report.json",
      "output/qa/live/refresh-safrut5781-media-content-design-2026-06-24-live-after-source-card-fix/report.json",
    ].join(";"),
)
  .split(";")
  .map((value) => value.trim())
  .filter(Boolean)
  .map((value) => path.resolve(value));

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

function cleanText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function assertAuthenticated(url, body) {
  if (/\/login\/|\/saml2\/|\/nidp\//iu.test(url) || /name=["']SAMLResponse["']|lgn\.edu\.gov\.il\/nidp/iu.test(body)) {
    throw new Error(`Moodle request is not authenticated: ${url}`);
  }
}

async function getHtml(context, url, label) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`${label} failed: HTTP ${response.status()} ${body.slice(0, 500)}`);
  }
  assertAuthenticated(response.url(), body);
  return {
    body,
    doc: new JSDOM(body, { url: response.url() }).window.document,
    url: response.url(),
  };
}

function extractForm(form, pageUrl) {
  const fields = {};
  let submitButton = null;
  for (const node of Array.from(form.querySelectorAll("input[name], textarea[name], select[name], button[name]"))) {
    const name = node.getAttribute("name")?.trim();
    if (!name) {
      continue;
    }
    const tag = node.tagName.toLowerCase();
    if (tag === "button") {
      if (!submitButton && (node.getAttribute("type") ?? "submit").toLowerCase() === "submit") {
        submitButton = {
          name,
          value: node.getAttribute("value") ?? cleanText(node.textContent) ?? "1",
        };
      }
      continue;
    }
    if (tag === "textarea") {
      fields[name] = node.value ?? node.textContent ?? "";
      continue;
    }
    if (tag === "select") {
      const selected = Array.from(node.querySelectorAll("option")).find((option) => option.selected);
      fields[name] = selected?.getAttribute("value") ?? node.value ?? "";
      continue;
    }
    const type = (node.getAttribute("type") ?? "text").toLowerCase();
    if (type === "file") {
      continue;
    }
    if (type === "submit") {
      if (!submitButton) {
        submitButton = {
          name,
          value: node.getAttribute("value") ?? "1",
        };
      }
      continue;
    }
    if ((type === "checkbox" || type === "radio") && !node.checked) {
      continue;
    }
    fields[name] = node.getAttribute("value") ?? node.value ?? "";
  }

  return {
    actionUrl: new URL(form.getAttribute("action") ?? pageUrl, pageUrl).toString(),
    fields,
    submitButton,
  };
}

function findContentEditForm(doc) {
  return doc.querySelector("form[action*='editcontent.php']")
    ?? Array.from(doc.querySelectorAll("form")).find((form) =>
      form.querySelector("input[name='additionalcontentname']"),
    )
    ?? null;
}

function collectTargets() {
  const byKey = new Map();
  for (const reportPath of REPORT_PATHS) {
    if (!fs.existsSync(reportPath)) {
      continue;
    }
    const report = readJson(reportPath);
    for (const worksheet of report.results ?? []) {
      const joinedName = `${worksheet.name ?? ""} ${worksheet.sectionName ?? ""}`;
      if (EXCLUDED_WORK_PATTERN.test(joinedName)) {
        continue;
      }
      for (const page of worksheet.contentPages ?? []) {
        if (!page.contentId) {
          continue;
        }
        const key = `${worksheet.cmid}:${page.contentId}`;
        byKey.set(key, {
          cmid: String(worksheet.cmid),
          contentId: String(page.contentId),
          contentName: page.contentName ?? "",
          editUrl: `${ORIGIN}/mod/moeworksheets/editcontent.php?cmid=${encodeURIComponent(String(worksheet.cmid))}&id=${encodeURIComponent(String(page.contentId))}`,
          sectionName: worksheet.sectionName ?? "",
          worksheetName: worksheet.name ?? "",
        });
      }
    }
  }
  return Array.from(byKey.values());
}

function buildDesignedHtml(currentHtml) {
  return buildContentPageHtml({
    items: [{
      html: currentHtml,
      widgetType: "existingContentPage",
    }],
    pageNumber: 1,
  });
}

async function updateTarget(context, target) {
  const editPage = await getHtml(context, target.editUrl, `content ${target.contentId}`);
  const form = findContentEditForm(editPage.doc);
  if (!form) {
    throw new Error(`Could not find edit form for contentId=${target.contentId}`);
  }

  const extracted = extractForm(form, editPage.url);
  const currentHtml = String(extracted.fields["html_editor[text]"] ?? "");
  const nextHtml = buildDesignedHtml(currentHtml);
  const changed = nextHtml.trim() !== currentHtml.trim();
  const result = {
    ...target,
    action: changed ? (DRY_RUN ? "would_update" : "updated") : "skipped_unchanged",
    changed,
    currentLength: currentHtml.length,
    nextLength: nextHtml.length,
  };

  if (!changed || DRY_RUN) {
    return result;
  }

  const fields = {
    ...extracted.fields,
    additionalcontentname: extracted.fields.additionalcontentname ?? target.contentName,
    "html_editor[text]": nextHtml,
  };
  const submit = extracted.submitButton ?? { name: "submitbutton", value: "1" };
  fields[submit.name] = submit.value || "1";

  const response = await context.post(extracted.actionUrl, {
    data: new URLSearchParams(fields).toString(),
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: ORIGIN,
      referer: editPage.url,
    },
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`Content update failed for ${target.contentId}: HTTP ${response.status()} ${body.slice(0, 600)}`);
  }
  assertAuthenticated(response.url(), body);
  if (response.url().includes("/mod/moeworksheets/editcontent.php")) {
    const doc = new JSDOM(body, { url: response.url() }).window.document;
    const errorText = cleanText(
      Array.from(doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"))
        .map((node) => node.textContent)
        .join(" "),
    );
    throw new Error(errorText || `Moodle kept content editor open for ${target.contentId}`);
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

function recordResult(report, result) {
  const key = `${result.cmid}:${result.contentId}`;
  const existingIndex = report.results.findIndex((item) => `${item.cmid}:${item.contentId}` === key);
  if (existingIndex >= 0) {
    report.results[existingIndex] = result;
    return;
  }

  report.results.push(result);
}

async function main() {
  ensureDirectory(OUT_DIR);
  const targets = collectTargets();
  const progressPath = path.join(OUT_DIR, "report.progress.json");
  const previousProgress =
    RESUME_FROM_PROGRESS && fs.existsSync(progressPath)
      ? readJson(progressPath)
      : null;
  const completedKeys = new Set(
    (previousProgress?.results ?? [])
      .filter((item) => item.action !== "error")
      .map((item) => `${item.cmid}:${item.contentId}`),
  );
  const pendingTargets = targets.filter((target) => !completedKeys.has(`${target.cmid}:${target.contentId}`));
  const report = {
    concurrency: CONCURRENCY,
    dryRun: DRY_RUN,
    excludedWorkPattern: String(EXCLUDED_WORK_PATTERN),
    pendingCount: pendingTargets.length,
    reportPaths: REPORT_PATHS,
    resumedResultCount: previousProgress?.results?.length ?? 0,
    results: [...(previousProgress?.results ?? [])],
    resumeFromProgress: RESUME_FROM_PROGRESS,
    startedAt: new Date().toISOString(),
    targetCount: targets.length,
  };

  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });

  try {
    await runWithConcurrency(pendingTargets, CONCURRENCY, async (target, index) => {
      process.stdout.write(`[${index + 1}/${pendingTargets.length}] ${target.cmid}/${target.contentId}\n`);
      try {
        const result = await updateTarget(context, target);
        recordResult(report, result);
      } catch (error) {
        recordResult(report, {
          ...target,
          action: "error",
          error: String(error instanceof Error ? error.message : error),
        });
      }
      writeJson(progressPath, report);
    });
  } finally {
    await context.storageState({ path: STORAGE_STATE_PATH }).catch(() => {});
    await context.dispose();
  }

  report.endedAt = new Date().toISOString();
  report.summary = {
    targetCount: report.results.length,
    updatedCount: report.results.filter((item) => item.action === "updated").length,
    wouldUpdateCount: report.results.filter((item) => item.action === "would_update").length,
    unchangedCount: report.results.filter((item) => item.action === "skipped_unchanged").length,
    errorCount: report.results.filter((item) => item.action === "error").length,
  };
  writeJson(path.join(OUT_DIR, "report.json"), report);
  console.log(JSON.stringify(report.summary, null, 2));
}

main().catch((error) => {
  console.error("refresh-safrut5781-content-pages-from-report-fast failed:");
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
