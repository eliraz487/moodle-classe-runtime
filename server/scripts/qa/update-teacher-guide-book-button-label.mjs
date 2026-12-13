import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { JSDOM } from "jsdom";
import { chromium } from "playwright";

dotenv.config({ path: path.resolve(".env"), quiet: true });
dotenv.config({ path: path.resolve("..", "..", "New folder", "server", ".env"), quiet: true });

const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const PLACEMENT_REPORT_PATH = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_PLACEMENT_REPORT
    ?? "output/qa/live/teacher-guide-books-all/placement-verification-processed.json",
);
const SUMMARY_PATH = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_TARGETS_SUMMARY
    ?? "output/qa/live/teacher-guide-books-all/targets-summary.json",
);
const OUTPUT_PATH = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_BUTTON_LABEL_OUTPUT
    ?? "output/qa/live/teacher-guide-books-all/button-label-update-report.json",
);
const PREVIOUS_REPORT_PATH = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_BUTTON_LABEL_PREVIOUS_REPORT
    ?? "output/qa/live/teacher-guide-books-all/button-label-update-report.json",
);
const SKIP_OK_FROM_PREVIOUS =
  String(process.env.MOODLE_TEACHER_BOOK_BUTTON_LABEL_SKIP_PREVIOUS_OK ?? "false").toLowerCase() === "true";
const OLD_LABEL = process.env.MOODLE_TEACHER_BOOK_OLD_BUTTON_LABEL ?? "פתיחת דף העבודה";
const NEW_LABEL = process.env.MOODLE_TEACHER_BOOK_NEW_BUTTON_LABEL ?? "פתיחת השיעור";
const REQUEST_TIMEOUT_MS = Math.max(
  60_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS =
  String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() !== "false";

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

  try {
    return readJson(filePath);
  } catch {
    return null;
  }
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}

function normalizeWhitespace(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function isSsoOrLoginUrl(url) {
  return /\/login\//iu.test(url) || /\/saml2\//iu.test(url) || /\/nidp\//iu.test(url);
}

function isSsoHtml(body) {
  return /name="SAMLResponse"/iu.test(body) || /auth\/saml2\/sp\/saml2-acs/iu.test(body);
}

async function isLoginPage(page) {
  if (isSsoOrLoginUrl(page.url())) {
    return true;
  }
  const hasUsername = (await page.locator("#userName").count()) > 0;
  const hasPassword = (await page.locator("#password").count()) > 0;
  return hasUsername && hasPassword;
}

async function loginIfNeeded(page) {
  if (!(await isLoginPage(page))) {
    return false;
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
  return true;
}

async function safeGoto(page, url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: REQUEST_TIMEOUT_MS });
      await loginIfNeeded(page);
      return;
    } catch (error) {
      lastError = error;
      console.log(`[retry] ${label} attempt ${attempt}/5 failed`);
      await page.waitForTimeout(1500);
    }
  }
  throw lastError ?? new Error(`Failed to navigate: ${url}`);
}

async function ensureFreshStorageState(authCheckUrl) {
  const browser = await chromium.launch({ headless: MOODLE_HEADLESS });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: fs.existsSync(STORAGE_STATE_PATH) ? STORAGE_STATE_PATH : undefined,
    });
    try {
      const page = await context.newPage();
      await safeGoto(page, authCheckUrl, "refresh-storage-state");
      await safeGoto(page, authCheckUrl, "refresh-storage-state-final");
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

function loadTargetPaths() {
  const explicit = String(process.env.MOODLE_TEACHER_BOOK_TARGET_PATHS ?? "")
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);
  if (explicit.length) {
    return explicit.map((item) => path.resolve(item));
  }

  if (fs.existsSync(PLACEMENT_REPORT_PATH)) {
    const report = readJson(PLACEMENT_REPORT_PATH);
    const fromReport = Array.isArray(report.items)
      ? report.items.map((item) => item.targetPath).filter(Boolean)
      : [];
    if (fromReport.length) {
      return fromReport.map((item) => path.resolve(item));
    }
  }

  const summary = readJson(SUMMARY_PATH);
  return (summary.targets ?? []).map((item) => path.resolve(item.targetPath));
}

function loadTargets() {
  const previousReport = SKIP_OK_FROM_PREVIOUS ? readJsonIfExists(PREVIOUS_REPORT_PATH) : null;
  const completedCmids = new Set(
    Array.isArray(previousReport?.books)
      ? previousReport.books
          .filter((book) => book.status === "ok")
          .map((book) => String(book.bookCmid ?? "").trim())
          .filter(Boolean)
      : [],
  );
  const seen = new Set();
  const targets = [];
  for (const targetPath of loadTargetPaths()) {
    const target = readJson(targetPath);
    const bookCmid = String(target.bookCmid ?? "").trim();
    if (!bookCmid || seen.has(bookCmid) || completedCmids.has(bookCmid)) {
      continue;
    }
    seen.add(bookCmid);
    targets.push({ targetPath, target, bookCmid });
  }
  return targets;
}

function normalizeChapterTitle(value) {
  return normalizeWhitespace(value).replace(/^\d+\.\s*/u, "");
}

async function collectChapterEditLinks(page, bookCmid) {
  const bookViewUrl = `https://artzi.lms.education.gov.il/mod/book/view.php?id=${encodeURIComponent(bookCmid)}`;
  await safeGoto(page, bookViewUrl, `book-view-${bookCmid}`);
  const sesskey = await page.evaluate(() => window.M?.cfg?.sesskey ?? "");
  await safeGoto(
    page,
    `${bookViewUrl}&edit=on&sesskey=${encodeURIComponent(sesskey)}`,
    `book-edit-mode-${bookCmid}`,
  );
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }

  const html = await page.content();
  const doc = new JSDOM(html).window.document;
  const chapters = [];
  for (const item of Array.from(doc.querySelectorAll(".book_toc li"))) {
    const titleNode = item.querySelector("a[href*='chapterid='], strong");
    const editLink = item.querySelector("a[href*='edit.php?'][href*='id=']");
    const title = normalizeChapterTitle(titleNode?.getAttribute("title") || titleNode?.textContent || "");
    const href = editLink?.getAttribute("href") ?? "";
    const id = href ? new URL(href, "https://artzi.lms.education.gov.il/mod/book/").searchParams.get("id") : "";
    if (title && id && href) {
      chapters.push({
        id,
        title,
        editUrl: new URL(href, "https://artzi.lms.education.gov.il/mod/book/").toString(),
      });
    }
  }
  return chapters;
}

async function replaceLabelInChapter(page, chapter) {
  if (!chapter.title.startsWith("תשובות למורה")) {
    return {
      status: "skipped-non-answer-chapter",
      oldCount: 0,
      newCountBefore: 0,
    };
  }

  await safeGoto(page, chapter.editUrl, `chapter-edit-${chapter.id}`);
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }

  const textareaSelector = "textarea[name='content_editor[text]']";
  await page.waitForSelector(textareaSelector, { state: "attached", timeout: 120_000 });
  const content = await page.evaluate((selector) => {
    const textarea = document.querySelector(selector);
    return textarea instanceof HTMLTextAreaElement ? textarea.value : "";
  }, textareaSelector);
  const oldCount = content.split(OLD_LABEL).length - 1;
  const newCountBefore = content.split(NEW_LABEL).length - 1;
  if (!oldCount) {
    return {
      status: newCountBefore ? "already-updated" : "unchanged-no-label",
      oldCount,
      newCountBefore,
    };
  }

  const nextContent = content.split(OLD_LABEL).join(NEW_LABEL);
  await page.evaluate(({ selector, value }) => {
    const node = document.querySelector(selector);
    if (!(node instanceof HTMLTextAreaElement)) {
      throw new Error(`Textarea not found: ${selector}`);
    }
    node.value = value;
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }, { selector: textareaSelector, value: nextContent });
  await page.locator("#id_submitbutton").click({ timeout: 120_000 });
  await page.waitForLoadState("domcontentloaded", { timeout: REQUEST_TIMEOUT_MS }).catch(() => {});
  await page.waitForTimeout(600);
  return {
    status: "updated",
    oldCount,
    newCountBefore,
  };
}

const targets = loadTargets();
if (!targets.length) {
  throw new Error("No target books found.");
}

const report = {
  startedAt: new Date().toISOString(),
  storageStatePath: STORAGE_STATE_PATH,
  oldLabel: OLD_LABEL,
  newLabel: NEW_LABEL,
  skipOkFromPrevious: SKIP_OK_FROM_PREVIOUS,
  previousReportPath: SKIP_OK_FROM_PREVIOUS ? PREVIOUS_REPORT_PATH : null,
  totalBooks: targets.length,
  books: [],
};
writeJson(OUTPUT_PATH, report);

await ensureFreshStorageState(targets[0].target.topicUrl ?? `https://artzi.lms.education.gov.il/mod/book/view.php?id=${targets[0].bookCmid}`);

const browser = await chromium.launch({ headless: MOODLE_HEADLESS });
try {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });
  try {
    const page = await context.newPage();
    for (const [bookIndex, { targetPath, target, bookCmid }] of targets.entries()) {
      const label = `${target.sectionNumber ?? "?"}-${target.workShortTitle ?? target.workTitle ?? bookCmid}`;
      console.log(`[button-label] ${bookIndex + 1}/${targets.length} ${label} cmid=${bookCmid}`);
      const bookReport = {
        targetPath,
        bookCmid,
        sectionNumber: target.sectionNumber,
        workTitle: target.workTitle,
        status: "ok",
        chaptersFound: 0,
        chaptersUpdated: 0,
        chaptersAlreadyUpdated: 0,
        chaptersWithoutLabel: 0,
        oldLabelOccurrencesReplaced: 0,
        chapters: [],
      };

      try {
        const chapters = await collectChapterEditLinks(page, bookCmid);
        bookReport.chaptersFound = chapters.length;
        for (const chapter of chapters) {
          const result = await replaceLabelInChapter(page, chapter);
          const chapterReport = { ...chapter, ...result };
          bookReport.chapters.push(chapterReport);
          if (result.status === "updated") {
            bookReport.chaptersUpdated += 1;
            bookReport.oldLabelOccurrencesReplaced += result.oldCount;
          } else if (result.status === "already-updated") {
            bookReport.chaptersAlreadyUpdated += 1;
          } else {
            bookReport.chaptersWithoutLabel += 1;
          }
        }
      } catch (error) {
        bookReport.status = "failed";
        bookReport.error = error instanceof Error ? error.message : String(error);
      }

      report.books.push(bookReport);
      report.updatedBooks = report.books.filter((book) => book.chaptersUpdated > 0).length;
      report.failedBooks = report.books.filter((book) => book.status === "failed").length;
      report.updatedChapters = report.books.reduce((sum, book) => sum + book.chaptersUpdated, 0);
      report.oldLabelOccurrencesReplaced = report.books.reduce(
        (sum, book) => sum + book.oldLabelOccurrencesReplaced,
        0,
      );
      writeJson(OUTPUT_PATH, report);
    }
    await context.storageState({ path: STORAGE_STATE_PATH });
    await context.close();
  } finally {
    await context.close().catch(() => {});
  }
} finally {
  await browser.close();
}

report.endedAt = new Date().toISOString();
writeJson(OUTPUT_PATH, report);
console.log(
  `[button-label] done updatedBooks=${report.updatedBooks ?? 0} updatedChapters=${report.updatedChapters ?? 0} failures=${report.failedBooks ?? 0} report=${OUTPUT_PATH}`,
);
if ((report.failedBooks ?? 0) > 0) {
  process.exitCode = 1;
}
