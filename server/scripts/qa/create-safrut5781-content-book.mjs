import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { chromium } from "playwright";

dotenv.config({ path: path.resolve(".env"), quiet: true });
dotenv.config({ path: path.resolve("..", "..", "New folder", "server", ".env"), quiet: true });

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = String(process.env.COURSE_ID ?? "").trim();
const SECTION_NUMBER = String(process.env.SECTION_NUMBER ?? "").trim();
const BEFOREMOD = String(process.env.BEFOREMOD ?? "").trim();
const BOOK_NAME = String(process.env.BOOK_NAME ?? "").trim();
const BOOK_INTRO = String(process.env.BOOK_INTRO ?? BOOK_NAME).trim();
const BOOK_CHAPTER_TITLE = String(process.env.BOOK_CHAPTER_TITLE ?? BOOK_NAME).trim();
const BOOK_CONTENT_HTML_PATH = path.resolve(String(process.env.BOOK_CONTENT_HTML_PATH ?? ""));
const OUT_DIR = path.resolve(process.env.OUT_DIR ?? "output/qa/live/safrut5781-content-book");
const SUMMARY_PATH = path.resolve(process.env.SUMMARY_PATH ?? path.join(OUT_DIR, "summary.json"));
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const TOPIC_URL = String(process.env.TOPIC_URL ?? "").trim();
const VISIBLE = String(process.env.VISIBLE ?? "").trim();
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const REQUEST_TIMEOUT_MS = Math.max(
  60_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "120000", 10) || 120_000,
);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function writeJson(filePath, value) {
  writeText(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

async function writePageContentSnapshot(page, filePath) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      writeText(filePath, await page.content());
      return;
    } catch (error) {
      if (attempt === 5) {
        writeText(`${filePath}.error.txt`, String(error instanceof Error ? error.message : error));
        return;
      }
      await page.waitForTimeout(1000);
    }
  }
}

function normalizeText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function isSsoOrLoginUrl(url) {
  return /\/login\//iu.test(url) || /\/saml2\//iu.test(url) || /\/nidp\//iu.test(url);
}

function isGeneralSsoErrorUrl(url) {
  return url.includes("lgn.edu.gov.il/nidp/edu/index.html?page=GeneralError");
}

async function isLoginPage(page) {
  if (isSsoOrLoginUrl(page.url())) {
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
  await page.waitForLoadState("domcontentloaded", { timeout: 120_000 });
  await page.waitForTimeout(1000);

  if (!isSsoOrLoginUrl(page.url()) && !isGeneralSsoErrorUrl(page.url())) {
    ensureDirectory(path.dirname(STORAGE_STATE_PATH));
    await page.context().storageState({ path: STORAGE_STATE_PATH });
  }
}

async function gotoAuthenticated(page, url, expectedPrefix, label) {
  let lastUrl = "";
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: REQUEST_TIMEOUT_MS });
    await loginIfNeeded(page);
    lastUrl = page.url();

    if (isGeneralSsoErrorUrl(lastUrl)) {
      throw new Error(`Moodle SSO returned GeneralError while opening ${label}`);
    }

    if (!isSsoOrLoginUrl(lastUrl) && (!expectedPrefix || lastUrl.startsWith(expectedPrefix))) {
      ensureDirectory(path.dirname(STORAGE_STATE_PATH));
      await page.context().storageState({ path: STORAGE_STATE_PATH });
      return;
    }

    await page.waitForTimeout(1000);
  }

  throw new Error(`Moodle session is not authenticated for ${label}: ${lastUrl}`);
}

function extractBookCmidFromUrl(url) {
  try {
    const parsed = new URL(url);
    if (!/\/mod\/book\//u.test(parsed.pathname)) {
      return "";
    }

    return parsed.searchParams.get("id") || parsed.searchParams.get("cmid") || "";
  } catch {
    return "";
  }
}

async function fillTextarea(page, selector, value) {
  await page.locator(selector).evaluate((textarea, text) => {
    textarea.value = text;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    textarea.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function setSelectValue(page, selector, value) {
  if (!value) {
    return;
  }

  const locator = page.locator(selector);
  if ((await locator.count()) === 0) {
    return;
  }

  await locator.selectOption(value);
}

async function resolveBookFromTopic(page) {
  const topicUrl =
    TOPIC_URL ||
    `${ORIGIN}/course/view.php?id=${encodeURIComponent(COURSE_ID)}&section=${encodeURIComponent(SECTION_NUMBER)}`;
  await gotoAuthenticated(page, topicUrl, `${ORIGIN}/course/view.php`, "topic page");

  return page.evaluate((bookName) => {
    const normalize = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
    const expected = normalize(bookName);
    const links = Array.from(
      document.querySelectorAll("a[href*='/mod/book/view.php?id='], a[href*='/mod/book/edit.php?cmid=']"),
    );
    const exact = links.find((link) => normalize(link.textContent).includes(expected));
    if (!exact) {
      return null;
    }

    const url = new URL(exact.href, window.location.href);
    return {
      cmid: url.searchParams.get("id") || url.searchParams.get("cmid") || "",
      name: normalize(exact.textContent),
      url: url.toString().replace("/edit.php", "/view.php").replace("cmid=", "id="),
    };
  }, BOOK_NAME);
}

async function createBook(page) {
  const existing = await resolveBookFromTopic(page);
  if (existing?.cmid) {
    return existing;
  }

  const createUrl =
    `${ORIGIN}/course/modedit.php?add=book&type&course=${encodeURIComponent(COURSE_ID)}`
    + `&section=${encodeURIComponent(SECTION_NUMBER)}&return=0`
    + (BEFOREMOD ? `&beforemod=${encodeURIComponent(BEFOREMOD)}` : "");

  await gotoAuthenticated(page, createUrl, `${ORIGIN}/course/modedit.php`, "book create page");

  await page.locator("#id_name").fill(BOOK_NAME, { timeout: REQUEST_TIMEOUT_MS });
  await fillTextarea(page, "#id_introeditor", BOOK_INTRO);
  await setSelectValue(page, "#id_visible", VISIBLE);
  await writePageContentSnapshot(page, path.join(OUT_DIR, "book-create-form.html"));

  await page.locator("#id_submitbutton").click({ timeout: REQUEST_TIMEOUT_MS, noWaitAfter: true });
  await page.waitForLoadState("domcontentloaded", { timeout: REQUEST_TIMEOUT_MS });
  await page.waitForTimeout(1000);
  await writePageContentSnapshot(page, path.join(OUT_DIR, "book-create-submit.html"));

  const cmidFromUrl = extractBookCmidFromUrl(page.url());
  if (cmidFromUrl) {
    return {
      cmid: cmidFromUrl,
      name: BOOK_NAME,
      url: `${ORIGIN}/mod/book/view.php?id=${encodeURIComponent(cmidFromUrl)}`,
    };
  }

  const fromTopic = await resolveBookFromTopic(page);
  if (!fromTopic?.cmid) {
    throw new Error(`Could not resolve created book cmid from ${page.url()}`);
  }

  return fromTopic;
}

async function addFirstChapter(page, cmid, html) {
  const editUrl = `${ORIGIN}/mod/book/edit.php?cmid=${encodeURIComponent(cmid)}`;
  await gotoAuthenticated(page, editUrl, `${ORIGIN}/mod/book/edit.php`, "book chapter edit page");

  await page.locator("#id_title").fill(BOOK_CHAPTER_TITLE, { timeout: REQUEST_TIMEOUT_MS });
  await fillTextarea(page, "textarea[name='content_editor[text]']", html);
  await writePageContentSnapshot(page, path.join(OUT_DIR, "chapter-create-form.html"));

  await page.locator("#id_submitbutton").click({ timeout: REQUEST_TIMEOUT_MS, noWaitAfter: true });
  await page.waitForLoadState("domcontentloaded", { timeout: REQUEST_TIMEOUT_MS }).catch(() => {});
  await page.waitForTimeout(1000);
  await writePageContentSnapshot(page, path.join(OUT_DIR, "chapter-create-submit.html"));
}

async function main() {
  if (!COURSE_ID || !SECTION_NUMBER || !BOOK_NAME || !BOOK_CONTENT_HTML_PATH) {
    throw new Error("Missing COURSE_ID, SECTION_NUMBER, BOOK_NAME, or BOOK_CONTENT_HTML_PATH");
  }
  if (!fs.existsSync(BOOK_CONTENT_HTML_PATH)) {
    throw new Error(`Book content HTML file does not exist: ${BOOK_CONTENT_HTML_PATH}`);
  }

  ensureDirectory(OUT_DIR);
  const contentHtml = fs.readFileSync(BOOK_CONTENT_HTML_PATH, "utf8");
  if (!normalizeText(contentHtml)) {
    throw new Error("Book content HTML is empty");
  }

  const report = {
    bookName: BOOK_NAME,
    chapterTitle: BOOK_CHAPTER_TITLE,
    cmid: "",
    contentHtmlPath: BOOK_CONTENT_HTML_PATH,
    createdAt: new Date().toISOString(),
    error: null,
    sectionNumber: SECTION_NUMBER,
    status: "started",
  };
  writeJson(SUMMARY_PATH, report);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext(
    fs.existsSync(STORAGE_STATE_PATH) ? { storageState: STORAGE_STATE_PATH } : {},
  );
  const page = await context.newPage();

  try {
    const book = await createBook(page);
    await addFirstChapter(page, book.cmid, contentHtml);
    await page.goto(book.url, { waitUntil: "domcontentloaded", timeout: REQUEST_TIMEOUT_MS });
    await writePageContentSnapshot(page, path.join(OUT_DIR, "book-final-view.html"));

    report.bookUrl = book.url;
    report.cmid = String(book.cmid);
    report.status = "ok";
  } catch (error) {
    report.error = String(error instanceof Error ? error.message : error);
    report.status = "error";
    throw error;
  } finally {
    writeJson(SUMMARY_PATH, report);
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error("create-safrut5781-content-book failed:");
  console.error(error);
  process.exitCode = 1;
});
