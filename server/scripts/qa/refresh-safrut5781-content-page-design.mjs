import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { chromium, request } from "playwright";
import * as worksheetSyncArtifactModule from "../../../shared/moodleWorksheetSyncArtifacts.ts";

const { buildContentPageHtml } =
  worksheetSyncArtifactModule.default ?? worksheetSyncArtifactModule;

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = String(process.env.COURSE_ID ?? "16829").trim();
const COURSE_URL = `${ORIGIN}/course/view.php?id=${encodeURIComponent(COURSE_ID)}`;
const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/u, "");
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? `output/qa/live/refresh-safrut5781-content-page-design-${new Date().toISOString().slice(0, 10)}`,
);
const DRY_RUN = String(process.env.DRY_RUN ?? "true").toLowerCase() !== "false";
const FORCE_REFRESH = String(process.env.FORCE_REFRESH ?? "false").toLowerCase() === "true";
const VERIFY_AFTER_UPDATE =
  String(process.env.VERIFY_AFTER_UPDATE ?? "false").toLowerCase() === "true";
const RESUME_FROM_PROGRESS =
  String(process.env.RESUME_FROM_PROGRESS ?? "true").toLowerCase() !== "false";
const WORKSHEET_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.WORKSHEET_CONCURRENCY ?? (DRY_RUN ? "6" : "2"), 10) || 1,
);
const CONTENT_PAGE_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.CONTENT_PAGE_CONCURRENCY ?? "4", 10) || 1,
);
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
const SKIP_NO_CONTENT_NAME_PATTERN_TEXT = String(
  process.env.SKIP_NO_CONTENT_NAME_PATTERN ?? "שאלה מסכמת|הגרלת שאלה מסכמת",
).trim();
const SKIP_NO_CONTENT_NAME_PATTERN = SKIP_NO_CONTENT_NAME_PATTERN_TEXT
  ? new RegExp(SKIP_NO_CONTENT_NAME_PATTERN_TEXT, "u")
  : null;
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS =
  String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() !== "false";

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function htmlToText(html) {
  return cleanText(
    String(html ?? "")
      .replace(/<script[\s\S]*?<\/script>/giu, " ")
      .replace(/<style[\s\S]*?<\/style>/giu, " ")
      .replace(/<[^>]+>/gu, " ")
      .replace(/&nbsp;/giu, " ")
      .replace(/&amp;/giu, "&")
      .replace(/&quot;/giu, "\"")
      .replace(/&#39;|&apos;/giu, "'"),
  );
}

function sampleText(html, length = 180) {
  return htmlToText(html).slice(0, length);
}

function isLoginUrl(url) {
  return /\/login\//iu.test(url) || /\/saml2\//iu.test(url) || /\/nidp\//iu.test(url);
}

function isSsoHtml(body) {
  return /name=["']SAMLResponse["']|auth\/saml2\/sp\/saml2-acs|lgn\.edu\.gov\.il\/nidp/iu.test(body);
}

async function safeGoto(page, url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: REQUEST_TIMEOUT_MS });
      return;
    } catch (error) {
      lastError = error;
      process.stdout.write(`[retry] ${label} ${attempt}/4\n`);
      await page.waitForTimeout(1200);
    }
  }
  throw lastError ?? new Error(`Failed to navigate to ${url}`);
}

async function isLoginPage(page) {
  if (isLoginUrl(page.url())) {
    return true;
  }
  return (await page.locator("#userName").count()) > 0
    && (await page.locator("#password").count()) > 0;
}

async function loginIfNeeded(page) {
  if (!(await isLoginPage(page))) {
    return;
  }
  if (!MOODLE_USERNAME || !MOODLE_PASSWORD) {
    throw new Error("Moodle login required but MOODLE_USERNAME / MOODLE_PASSWORD are missing");
  }
  await page.locator("#userName").fill(MOODLE_USERNAME, { timeout: 60_000 });
  await page.evaluate(() => {
    const passwordInput = document.querySelector("#password");
    if (passwordInput instanceof HTMLInputElement) {
      passwordInput.removeAttribute("readonly");
    }
  });
  await page.locator("#password").fill(MOODLE_PASSWORD, { timeout: 60_000 });
  await page.locator("button[type='submit']").first().click();
  await page.waitForLoadState("domcontentloaded", { timeout: REQUEST_TIMEOUT_MS }).catch(() => {});
  await page.waitForTimeout(1200);
}

async function ensureFreshStorageState() {
  const browser = await chromium.launch({ headless: MOODLE_HEADLESS });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: fs.existsSync(STORAGE_STATE_PATH) ? STORAGE_STATE_PATH : undefined,
    });
    try {
      const page = await context.newPage();
      await safeGoto(page, COURSE_URL, "storage-refresh");
      await loginIfNeeded(page);
      await safeGoto(page, COURSE_URL, "storage-refresh-final");
      await loginIfNeeded(page);
      const html = await page.content();
      if (isSsoHtml(html) || (await isLoginPage(page))) {
        throw new Error("Could not refresh Moodle storage state; still on SSO/login page.");
      }
      ensureDirectory(path.dirname(STORAGE_STATE_PATH));
      await context.storageState({ path: STORAGE_STATE_PATH });
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

function assertAuthenticated(url, body) {
  if (isLoginUrl(url) || isSsoHtml(body)) {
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
    throw new Error(`${label} failed: HTTP ${response.status()} ${body.slice(0, 600)}`);
  }
  assertAuthenticated(response.url(), body);
  return {
    body,
    doc: new JSDOM(body, { url: response.url() }).window.document,
    url: response.url(),
  };
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function getHtmlWithRetry(context, url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await getHtml(context, url, label);
    } catch (error) {
      lastError = error;
      process.stdout.write(`[retry] ${label} ${attempt}/3\n`);
      await sleep(800 * attempt);
    }
  }
  throw lastError ?? new Error(`Failed to load ${label}`);
}

function extractCourseWorksheets(doc, pageUrl) {
  const worksheets = [];
  const seen = new Set();
  for (const moduleNode of Array.from(doc.querySelectorAll("li[id^='module-']"))) {
    const link = moduleNode.querySelector("a[href*='/mod/moeworksheets/']");
    if (!link?.href) {
      continue;
    }
    const href = new URL(link.href, pageUrl).toString();
    const cmid = new URL(href).searchParams.get("id")
      ?? moduleNode.id.replace(/^module-/u, "");
    if (!cmid || seen.has(cmid)) {
      continue;
    }
    seen.add(cmid);
    const section = moduleNode.closest("li.section, [data-for='section'], .course-section");
    const sectionId =
      section?.getAttribute("data-id")
      ?? section?.id?.match(/\d+/u)?.[0]
      ?? "";
    const sectionName = cleanText(
      section?.querySelector(".sectionname, [data-for='section_title'], .section-title, h3, h4")
        ?.textContent,
    );
    const name = cleanText(
      moduleNode.querySelector(".activityname, .instancename, [data-activityname]")?.textContent
        ?? link.textContent,
    );
    const combined = `${sectionName} ${name}`;
    worksheets.push({
      cmid,
      excluded: EXCLUDED_WORK_PATTERN.test(combined),
      name,
      sectionId,
      sectionName,
      url: `${ORIGIN}/mod/moeworksheets/view.php?id=${cmid}`,
    });
  }
  return worksheets;
}

function extractCourseSectionUrls(doc, pageUrl) {
  const urls = new Map();
  for (const link of Array.from(doc.querySelectorAll("a[href*='course/view.php'][href*='sectionid=']"))) {
    const href = new URL(link.href, pageUrl);
    if (href.searchParams.get("id") !== COURSE_ID) {
      continue;
    }
    const sectionId = href.searchParams.get("sectionid")?.trim() ?? "";
    if (!sectionId) {
      continue;
    }
    urls.set(sectionId, href.toString());
  }
  return Array.from(urls.entries()).map(([sectionId, url]) => ({
    sectionId,
    url,
  }));
}

function dedupeWorksheets(worksheets) {
  const byCmid = new Map();
  for (const worksheet of worksheets) {
    const existing = byCmid.get(worksheet.cmid);
    if (!existing) {
      byCmid.set(worksheet.cmid, worksheet);
      continue;
    }
    const existingScore = Number(Boolean(existing.sectionName)) + Number(Boolean(existing.sourceSectionId));
    const nextScore = Number(Boolean(worksheet.sectionName)) + Number(Boolean(worksheet.sourceSectionId));
    if (nextScore > existingScore) {
      byCmid.set(worksheet.cmid, worksheet);
    }
  }
  return Array.from(byCmid.values());
}

function deriveWorksheetUrls(cmid) {
  return {
    contentListUrl: `${ORIGIN}/mod/moeworksheets/additionalcontentlist.php?cmid=${encodeURIComponent(cmid)}`,
  };
}

function extractNumericQueryParam(url, name) {
  const value = new URL(url, ORIGIN).searchParams.get(name);
  if (!value || !/^\d+$/u.test(value)) {
    return null;
  }
  return Number(value);
}

function extractContentPageSummaries(doc, pageUrl) {
  return Array.from(
    doc.querySelectorAll(".content a[href*='action=delete'][href*='id=']"),
  ).map((deleteLinkNode, index) => {
    const contentNode = deleteLinkNode.closest(".content");
    const editLinkNode = contentNode?.querySelector("a[href*='editcontent.php'][href*='id=']");
    const deleteUrl = new URL(deleteLinkNode.href, pageUrl).toString();
    const editUrl = editLinkNode?.href ? new URL(editLinkNode.href, pageUrl).toString() : "";
    const contentId =
      extractNumericQueryParam(deleteUrl, "id") ??
      (editUrl ? extractNumericQueryParam(editUrl, "id") : null);

    if (!contentId || !editUrl) {
      throw new Error("Could not extract content page id/edit URL from content list");
    }

    return {
      contentId,
      contentName: cleanText(contentNode?.querySelector(".contentname")?.textContent),
      deleteUrl,
      editUrl,
      order: index + 1,
    };
  });
}

function extractContentPageDetails(doc, summary) {
  const form = findContentEditForm(doc);
  if (!form) {
    throw new Error(`Could not locate content edit form for contentId=${summary.contentId}`);
  }

  const nameInput = form.querySelector("input[name='additionalcontentname']");
  const htmlTextArea = form.querySelector("textarea[name='html_editor[text]']");
  const checkedContentType = Array.from(
    form.querySelectorAll("input[type='radio'][name='contenttype']"),
  ).find((node) => node.checked);

  return {
    ...summary,
    contentHtml: htmlTextArea?.value ?? htmlTextArea?.textContent ?? "",
    contentName: nameInput?.value?.trim() || summary.contentName,
    contentType: checkedContentType?.value?.trim() || null,
  };
}

async function loadContentPageDetails(context, summary) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const editPage = await getHtmlWithRetry(
        context,
        summary.editUrl,
        `content edit ${summary.contentId}`,
      );
      return extractContentPageDetails(editPage.doc, summary);
    } catch (error) {
      lastError = error;
      process.stdout.write(`[retry] parse content edit ${summary.contentId} ${attempt}/3\n`);
      await sleep(800 * attempt);
    }
  }
  throw lastError ?? new Error(`Failed to parse content edit ${summary.contentId}`);
}

async function listContentPages(context, worksheet) {
  const urls = deriveWorksheetUrls(worksheet.cmid);
  const contentListPage = await getHtmlWithRetry(
    context,
    urls.contentListUrl,
    `content list ${worksheet.cmid}`,
  );
  const summaries = extractContentPageSummaries(contentListPage.doc, contentListPage.url);
  const contentPages = new Array(summaries.length);
  await runWithConcurrency(summaries, CONTENT_PAGE_CONCURRENCY, async (summary, index) => {
    contentPages[index] = await loadContentPageDetails(context, summary);
  });
  return contentPages;
}

function isDesignedContent(html) {
  return /data-safrut5781-content-design=["']1["']/u.test(String(html ?? ""));
}

function buildDesignedContentPageHtml(contentPage) {
  return buildContentPageHtml({
    items: [{
      html: contentPage.contentHtml,
      widgetType: "existingContentPage",
    }],
    pageNumber: Number(contentPage.pageNumber ?? contentPage.order ?? 1),
  });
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

  const actionUrl = new URL(form.getAttribute("action") ?? pageUrl, pageUrl).toString();
  return { actionUrl, fields, submitButton };
}

function findContentEditForm(doc) {
  return doc.querySelector("form[action*='editcontent.php']")
    ?? Array.from(doc.querySelectorAll("form")).find((form) =>
      form.querySelector("input[name='additionalcontentname']"),
    )
    ?? null;
}

async function updateContentPageOnce(context, contentPage, nextHtml) {
  const editPage = await getHtmlWithRetry(context, contentPage.editUrl, `content edit ${contentPage.contentId}`);
  const form = findContentEditForm(editPage.doc);
  if (!form) {
    throw new Error(`Could not find edit form for contentId=${contentPage.contentId}`);
  }
  const extracted = extractForm(form, editPage.url);
  const fields = {
    ...extracted.fields,
    additionalcontentname: contentPage.contentName,
    contenttype: contentPage.contentType ?? extracted.fields.contenttype ?? "0",
    "html_editor[text]": nextHtml,
  };
  const submit = extracted.submitButton ?? { name: "submitbutton", value: "1" };
  fields[submit.name] = submit.value || "1";
  const response = await context.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: ORIGIN,
      referer: editPage.url,
    },
    data: new URLSearchParams(fields).toString(),
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`Content update failed for ${contentPage.contentId}: HTTP ${response.status()} ${body.slice(0, 600)}`);
  }
  assertAuthenticated(response.url(), body);
  if (response.url().includes("/mod/moeworksheets/editcontent.php")) {
    const doc = new JSDOM(body, { url: response.url() }).window.document;
    const errorText = cleanText(
      Array.from(doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"))
        .map((node) => node.textContent)
        .join(" "),
    );
    throw new Error(errorText || `Moodle kept content editor open for ${contentPage.contentId}`);
  }
}

async function updateContentPage(context, contentPage, nextHtml) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await updateContentPageOnce(context, contentPage, nextHtml);
      return;
    } catch (error) {
      lastError = error;
      process.stdout.write(`[retry] update content ${contentPage.contentId} ${attempt}/4\n`);
      await sleep(1500 * attempt);
    }
  }
  throw lastError ?? new Error(`Failed to update content ${contentPage.contentId}`);
}

function summarizeReport(report) {
  return {
    targetWorksheetCount: report.targetWorksheetCount,
    excludedWorksheetCount: report.excludedWorksheetCount,
    worksheetWithContentCount: report.results.filter((item) => item.contentCount > 0).length,
    wouldUpdateCount: report.results.filter((item) => item.action === "would_update").length,
    updatedWorksheetCount: report.results.filter((item) => item.action === "updated").length,
    updatedContentPageCount: report.results.reduce((sum, item) => sum + Number(item.updatedCount ?? 0), 0),
    errorCount: report.results.filter((item) => item.action === "error").length,
    noContentPageCount: report.results.filter((item) => item.action === "skipped_no_content_pages").length,
    alreadyDesignedCount: report.results.filter((item) => item.action === "skipped_already_designed").length,
    skippedExcludedCount: report.results.filter((item) => item.action === "skipped_excluded_work").length,
    skippedByNameNoContentCount: report.results.filter((item) =>
      item.action === "skipped_assumed_no_content_by_name",
    ).length,
  };
}

async function runWithConcurrency(items, concurrency, handler) {
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        await handler(items[index], index);
      }
    }),
  );
}

async function main() {
  ensureDirectory(OUT_DIR);
  const progressPath = path.join(OUT_DIR, "report.progress.json");
  await ensureFreshStorageState();

  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });
  const report = {
    apiBase: API_BASE,
    courseId: COURSE_ID,
    dryRun: DRY_RUN,
    excludedWorkPattern: String(EXCLUDED_WORK_PATTERN),
    forceRefresh: FORCE_REFRESH,
    listMode: "direct_moodle",
    results: [],
    resumeFromProgress: RESUME_FROM_PROGRESS,
    skipNoContentNamePattern: SKIP_NO_CONTENT_NAME_PATTERN_TEXT,
    startedAt: new Date().toISOString(),
    storageStatePath: STORAGE_STATE_PATH,
    targetCmids: TARGET_CMIDS.size ? Array.from(TARGET_CMIDS).sort() : [],
    contentPageConcurrency: CONTENT_PAGE_CONCURRENCY,
    verifyAfterUpdate: VERIFY_AFTER_UPDATE,
    worksheetConcurrency: WORKSHEET_CONCURRENCY,
  };

  try {
    const previousProgress = RESUME_FROM_PROGRESS ? readJsonIfExists(progressPath) : null;
    if (Array.isArray(previousProgress?.results)) {
      report.results = previousProgress.results;
      report.resumedResultCount = report.results.length;
      report.previousStartedAt = previousProgress.startedAt ?? null;
    }

    const coursePage = await getHtml(context, COURSE_URL, "course page");
    const sectionUrls = extractCourseSectionUrls(coursePage.doc, coursePage.url);
    const collectedWorksheets = extractCourseWorksheets(coursePage.doc, coursePage.url).map((worksheet) => ({
      ...worksheet,
      sourceSectionId: "",
      sourceSectionUrl: COURSE_URL,
    }));
    for (const section of sectionUrls) {
      const sectionPage = await getHtml(context, section.url, `course section ${section.sectionId}`);
      collectedWorksheets.push(
        ...extractCourseWorksheets(sectionPage.doc, sectionPage.url).map((worksheet) => ({
          ...worksheet,
          sourceSectionId: section.sectionId,
          sourceSectionUrl: section.url,
        })),
      );
    }
    const allWorksheets = dedupeWorksheets(collectedWorksheets);
    const targetWorksheets = allWorksheets
      .filter((worksheet) => TARGET_CMIDS.size === 0 || TARGET_CMIDS.has(worksheet.cmid));

    report.courseSectionCount = sectionUrls.length;
    report.courseWorksheetCount = allWorksheets.length;
    report.targetWorksheetCount = targetWorksheets.length;
    report.excludedWorksheetCount = targetWorksheets.filter((worksheet) => worksheet.excluded).length;

    const completedCmids = new Set(report.results.map((item) => String(item.cmid)));
    const pendingWorksheets = targetWorksheets.filter((worksheet) => !completedCmids.has(String(worksheet.cmid)));
    report.pendingWorksheetCount = pendingWorksheets.length;

    const recordResult = (item) => {
      const existingIndex = report.results.findIndex((result) => String(result.cmid) === String(item.cmid));
      if (existingIndex >= 0) {
        report.results[existingIndex] = item;
      } else {
        report.results.push(item);
      }
      report.summary = summarizeReport(report);
      writeJson(progressPath, report);
    };

    await runWithConcurrency(pendingWorksheets, WORKSHEET_CONCURRENCY, async (worksheet, index) => {
      process.stdout.write(`[${index + 1}/${pendingWorksheets.length}] ${worksheet.excluded ? "skip" : "scan"} ${worksheet.cmid} ${worksheet.name}\n`);
      const item = {
        ...worksheet,
        action: worksheet.excluded ? "skipped_excluded_work" : "pending",
        contentPages: [],
        contentCount: 0,
        updatedCount: 0,
      };
      try {
        if (worksheet.excluded) {
          recordResult(item);
          return;
        }

        if (SKIP_NO_CONTENT_NAME_PATTERN?.test(worksheet.name)) {
          item.action = "skipped_assumed_no_content_by_name";
          item.assumption = "worksheet name usually has no content pages";
          recordResult(item);
          return;
        }

        const contentPages = await listContentPages(context, worksheet);
        item.contentCount = contentPages.length;
        item.contentPages = contentPages.map((page) => ({
          alreadyDesigned: isDesignedContent(page.contentHtml),
          contentId: page.contentId,
          contentName: page.contentName,
          order: page.order,
          sample: sampleText(page.contentHtml),
          textLength: htmlToText(page.contentHtml).length,
        }));

        const pagesToUpdate = contentPages.filter((page) =>
          htmlToText(page.contentHtml).length > 0
          && (FORCE_REFRESH || !isDesignedContent(page.contentHtml)),
        );
        item.pagesToUpdate = pagesToUpdate.length;
        if (pagesToUpdate.length === 0) {
          item.action = contentPages.length === 0 ? "skipped_no_content_pages" : "skipped_already_designed";
          recordResult(item);
          return;
        }

        if (DRY_RUN) {
          item.action = "would_update";
          recordResult(item);
          return;
        }

        for (const page of pagesToUpdate) {
          const nextHtml = buildDesignedContentPageHtml(page);
          await updateContentPage(context, page, nextHtml);
          item.updatedCount += 1;
        }
        if (VERIFY_AFTER_UPDATE) {
          const afterPages = await listContentPages(context, worksheet);
          item.afterDesignedCount = afterPages.filter((page) => isDesignedContent(page.contentHtml)).length;
        } else {
          item.afterDesignedCount = contentPages.filter((page) => isDesignedContent(page.contentHtml)).length
            + item.updatedCount;
        }
        item.action = "updated";
      } catch (error) {
        item.action = "error";
        item.error = String(error instanceof Error ? error.message : error);
      }
      recordResult(item);
    });

    report.endedAt = new Date().toISOString();
    report.summary = summarizeReport(report);
    writeJson(path.join(OUT_DIR, "report.json"), report);
    console.log(JSON.stringify(report.summary, null, 2));
  } finally {
    await context.storageState({ path: STORAGE_STATE_PATH }).catch(() => {});
    await context.dispose();
  }
}

main().catch((error) => {
  console.error("refresh-safrut5781-content-page-design failed:");
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
