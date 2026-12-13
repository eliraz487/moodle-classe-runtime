import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(__dirname, "../..");

const COURSE_ID = String(process.env.MOODLE_COURSE_ID ?? "16790");
const ORIGIN = process.env.MOODLE_ORIGIN ?? "https://artzi.lms.education.gov.il";
const TEMPLATE_ASSIGN_CMID = String(process.env.TEMPLATE_ASSIGN_CMID ?? "1827944");
const ASSIGN_NAME = String(process.env.ASSIGN_NAME ?? "תלמידאות");
const FORCE_MARKING_ALLOCATION = process.env.FORCE_MARKING_ALLOCATION;
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS = String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() === "true";
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const STORAGE_STATE = process.env.MOODLE_STORAGE_STATE
  ? path.resolve(process.env.MOODLE_STORAGE_STATE)
  : path.join(SERVER_ROOT, "output/qa/live/moodle-storage-state.json");
const OUTPUT_DIR = process.env.OUT_DIR
  ? path.resolve(process.env.OUT_DIR)
  : path.join(
    SERVER_ROOT,
    `output/qa/live/create-studentmanship-assignments-${COURSE_ID}-2026-07-01`,
  );
const DRY_RUN = /^(?:1|true|yes)$/iu.test(process.env.DRY_RUN ?? "");
const TOUCH_GRADE_CATEGORY = /^(?:1|true|yes)$/iu.test(process.env.TOUCH_GRADE_CATEGORY ?? "");
const REQUIRE_GRADE_CATEGORY = TOUCH_GRADE_CATEGORY
  && /^(?:1|true|yes)$/iu.test(process.env.REQUIRE_GRADE_CATEGORY ?? "");
const TARGET_SECTION_IDS = new Set(
  String(process.env.TARGET_SECTION_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const SKIP_SECTION_IDS = new Set(
  String(process.env.SKIP_SECTION_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const SKIP_SECTION_TITLES = new Set(
  String(process.env.SKIP_SECTION_TITLES ?? "")
    .split("|")
    .map((value) => cleanText(value))
    .filter(Boolean),
);

const START_SECTION_IDS = process.env.START_SECTION_IDS === undefined
  ? ["", "216826", "216828", "216829", "216830", "216831"]
  : String(process.env.START_SECTION_IDS)
    .split(",")
    .map((value) => value.trim())
    .map((value) => (value === "__ROOT__" ? "" : value))
    .filter((value, index, values) => index === values.indexOf(value));

const IDENTIFIER_FIELD_NAMES = new Set([
  "_qf__mod_assign_mod_form",
  "add",
  "beforemod",
  "course",
  "coursemodule",
  "instance",
  "module",
  "modulename",
  "return",
  "section",
  "sesskey",
  "showonly",
  "sr",
  "update",
]);

fs.mkdirSync(OUTPUT_DIR, { recursive: true });

function cleanText(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function writeJson(name, data) {
  fs.writeFileSync(
    path.join(OUTPUT_DIR, name),
    `${JSON.stringify(data, null, 2)}\n`,
    "utf8",
  );
}

function readCookieHeader() {
  const storage = JSON.parse(fs.readFileSync(STORAGE_STATE, "utf8"));
  return storage.cookies
    .filter((cookie) => String(cookie.domain ?? "").includes("artzi.lms.education.gov.il"))
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

let COOKIE_HEADER = readCookieHeader();
let refreshedMoodleSession = false;

function courseUrl(sectionId = "") {
  const url = new URL("/course/view.php", ORIGIN);
  url.searchParams.set("id", COURSE_ID);
  if (sectionId) {
    url.searchParams.set("sectionid", sectionId);
  }
  url.searchParams.set("_qa", String(Date.now()));
  return url.toString();
}

async function getHtml(url) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          cookie: COOKIE_HEADER,
          "cache-control": "no-cache",
          pragma: "no-cache",
          "user-agent": "Mozilla/5.0",
        },
        signal: AbortSignal.timeout(60_000),
      });
      const body = await response.text();
      if (!response.ok) {
        throw new Error(`GET ${url} failed: HTTP ${response.status}`);
      }
      if (/lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|EduCombinedAuthUidPwd/iu.test(body)) {
        if (await refreshMoodleSessionIfPossible(url)) {
          continue;
        }
        throw new Error(`Moodle session is not authenticated for ${url}`);
      }
      return { body, url: response.url };
    } catch (error) {
      lastError = error;
      if (attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
      }
    }
  }
  throw lastError;
}

function isSsoOrLoginUrl(url) {
  return /\/login\/|\/saml2\/|\/nidp\//iu.test(String(url ?? ""));
}

async function isLoginPage(page) {
  if (isSsoOrLoginUrl(page.url())) {
    return true;
  }
  const hasUsername = (await page.locator("#userName").count().catch(() => 0)) > 0;
  const hasPassword = (await page.locator("#password").count().catch(() => 0)) > 0;
  return hasUsername && hasPassword;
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
  await page.locator("button[type='submit']").first().click({ timeout: 60_000 });
  await page.waitForLoadState("domcontentloaded", { timeout: REQUEST_TIMEOUT_MS }).catch(() => {});
  await page.waitForTimeout(1200);
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: MOODLE_HEADLESS });
  } catch (error) {
    const fallbackPath = [
      process.env.PLAYWRIGHT_CHROME_EXECUTABLE,
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
      "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    ].find((candidate) => candidate && fs.existsSync(candidate));
    if (!fallbackPath) throw error;
    return chromium.launch({ executablePath: fallbackPath, headless: MOODLE_HEADLESS });
  }
}

async function refreshMoodleSessionIfPossible(url) {
  if (refreshedMoodleSession || !MOODLE_USERNAME || !MOODLE_PASSWORD) {
    return false;
  }
  refreshedMoodleSession = true;
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: fs.existsSync(STORAGE_STATE) ? STORAGE_STATE : undefined,
    });
    try {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: REQUEST_TIMEOUT_MS });
      await loginIfNeeded(page);
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: REQUEST_TIMEOUT_MS });
      await loginIfNeeded(page);
      const html = await page.content();
      if (/lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|EduCombinedAuthUidPwd/iu.test(html) || await isLoginPage(page)) {
        throw new Error("Could not refresh Moodle storage state; still on login page.");
      }
      await context.storageState({ path: STORAGE_STATE });
      COOKIE_HEADER = readCookieHeader();
      console.log("refreshed Moodle storage state");
      return true;
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

function extractSectionId(section) {
  const fromClass = String(section.className ?? "").match(/\bsectionid-(\d+)\b/u)?.[1];
  if (fromClass) return fromClass;
  const fromTitle = section.querySelector("[id^='sectionid-'][id$='-title']")?.id.match(/sectionid-(\d+)-title/u)?.[1];
  if (fromTitle) return fromTitle;
  return "";
}

function extractSectionNumber(section) {
  const fromId = String(section.id ?? "").match(/^section-(\d+)$/u)?.[1];
  if (fromId) return fromId;
  return section.getAttribute("data-number") ?? "";
}

function extractSectionTitle(section) {
  return cleanText(
    section.querySelector("h3.sectionname, .sectionname [data-inplaceeditable], .sectionname")?.textContent
      ?? "",
  );
}

function normalizeWorkTitle(sectionTitle) {
  let title = cleanText(sectionTitle)
    .replace(/^[\u200e\u200f"'״“”]+/u, "")
    .replace(/[\u200e\u200f"'״“”]+$/u, "")
    .trim();
  if (title.includes("/")) {
    title = cleanText(title.split("/")[0])
      .replace(/^[\u200e\u200f"'״“”]+/u, "")
      .replace(/[\u200e\u200f"'״“”]+$/u, "")
      .trim();
  }
  return title;
}

function isContainerSection(sectionTitle) {
  return /^(?:כללי|רומן|סיפור קצר|Section \d+)$/iu.test(cleanText(sectionTitle));
}

function extractCmidFromHref(href) {
  try {
    const parsed = new URL(href, ORIGIN);
    return (
      parsed.searchParams.get("id")
      ?? parsed.searchParams.get("cmid")
      ?? ""
    ).trim();
  } catch {
    return "";
  }
}

function extractActivityName(activity, fallbackLink) {
  const raw = cleanText(
    activity.querySelector(".activityname .instancename, .activityname, .activitytitle")?.textContent
      ?? fallbackLink?.textContent
      ?? "",
  );
  return raw
    .replace(/\s*(?:דפי עבודה|ספר|מטלה)\s*$/u, "")
    .trim();
}

function extractModuleLinks(section, moduleClass, pathFragment) {
  const links = [];
  for (const activity of Array.from(section.querySelectorAll("li.activity, [id^='module-']"))) {
    if (!String(activity.className ?? "").includes(moduleClass)) {
      continue;
    }
    const link = Array.from(activity.querySelectorAll("a"))
      .find((anchor) => String(anchor.href ?? "").includes(pathFragment));
    if (!link) {
      continue;
    }
    const cmid = extractCmidFromHref(link.href);
    if (!cmid) {
      continue;
    }
    links.push({
      cmid,
      href: new URL(link.href, ORIGIN).toString(),
      moduleId: String(activity.id ?? "").replace(/^module-/u, ""),
      name: extractActivityName(activity, link),
    });
  }
  return links;
}

function extractOrderedActivities(section) {
  const activities = [];
  for (const activity of Array.from(section.querySelectorAll("li.activity, [id^='module-']"))) {
    const className = String(activity.className ?? "");
    const moduleClass = className.match(/\bmodtype_([a-z0-9_]+)\b/iu)?.[1] ?? "";
    const link = Array.from(activity.querySelectorAll("a"))
      .find((anchor) => /\/mod\//u.test(String(anchor.href ?? "")));
    const cmid = extractCmidFromHref(link?.href ?? "");
    if (!cmid) continue;
    activities.push({
      cmid,
      module: moduleClass,
      name: extractActivityName(activity, link),
    });
  }
  return activities;
}

function extractCourseSectionLinks(doc) {
  const ids = new Set();
  for (const anchor of Array.from(doc.querySelectorAll("a[href*='/course/view.php'], a[href*='course/view.php']"))) {
    try {
      const url = new URL(anchor.href, ORIGIN);
      if (url.pathname.endsWith("/course/view.php") && url.searchParams.get("id") === COURSE_ID) {
        const sectionId = url.searchParams.get("sectionid");
        if (sectionId) ids.add(sectionId);
      }
    } catch {
      // Ignore malformed Moodle URLs.
    }
  }
  return ids;
}

async function discoverWorkSections() {
  const queue = [...START_SECTION_IDS];
  const seenPages = new Set();
  const bySectionId = new Map();

  while (queue.length > 0) {
    const sectionId = queue.shift() ?? "";
    if (seenPages.has(sectionId)) continue;
    seenPages.add(sectionId);

    const { body, url } = await getHtml(courseUrl(sectionId));
    const doc = new JSDOM(body, { url }).window.document;

    for (const nextSectionId of extractCourseSectionLinks(doc)) {
      if (!seenPages.has(nextSectionId) && !queue.includes(nextSectionId)) {
        queue.push(nextSectionId);
      }
    }

    for (const section of Array.from(doc.querySelectorAll("li.section.course-section, li.section, .course-section"))) {
      const id = extractSectionId(section);
      const title = extractSectionTitle(section);
      if (!id || !title || isContainerSection(title)) continue;
      if (SKIP_SECTION_IDS.has(id) || SKIP_SECTION_TITLES.has(cleanText(title))) continue;
      if (TARGET_SECTION_IDS.size > 0 && !TARGET_SECTION_IDS.has(id)) continue;

      const books = extractModuleLinks(section, "modtype_book", "/mod/book/");
      const worksheets = extractModuleLinks(section, "modtype_moeworksheets", "/mod/moeworksheets/view.php");
      const assigns = extractModuleLinks(section, "modtype_assign", "/mod/assign/");
      if (worksheets.length === 0) continue;

      if (!bySectionId.has(id)) {
        bySectionId.set(id, {
          assigns,
          books,
          orderedActivities: extractOrderedActivities(section),
          sectionId: id,
          sectionNumber: extractSectionNumber(section),
          sectionTitle: title,
          sourcePageUrl: url,
          workShortTitle: normalizeWorkTitle(title),
          worksheets,
        });
      }
    }
  }

  return Array.from(bySectionId.values())
    .sort((left, right) => Number(left.sectionId) - Number(right.sectionId));
}

function extractFormModel(html, url) {
  const dom = new JSDOM(html, { url });
  const doc = dom.window.document;
  const form = Array.from(doc.querySelectorAll("form"))
    .find((candidate) => candidate.querySelector("input[name='_qf__mod_assign_mod_form']"));
  if (!form) {
    throw new Error(`Could not find assign form at ${url}`);
  }

  const submittedEntries = Array.from(new dom.window.FormData(form).entries())
    .map(([name, value]) => [String(name), String(value)]);
  const enabledNames = new Set();
  for (const element of Array.from(form.querySelectorAll("input,select,textarea"))) {
    const name = element.getAttribute("name")?.trim();
    if (!name || element.hasAttribute("disabled")) continue;
    const type = String(element.getAttribute("type") ?? "").toLowerCase();
    if (["button", "file", "image", "reset", "submit"].includes(type)) continue;
    enabledNames.add(name);
  }

  return {
    action: new URL(form.getAttribute("action") || url, url).toString(),
    enabledNames,
    submittedEntries,
  };
}

function shouldPreserveAddField(name) {
  if (IDENTIFIER_FIELD_NAMES.has(name)) return true;
  if (/\[itemid\]$/u.test(name)) return true;
  if (/attachments$/u.test(name)) return true;
  return false;
}

function setField(entries, name, value) {
  const filtered = entries.filter(([entryName]) => entryName !== name);
  filtered.push([name, value]);
  return filtered;
}

function getLastEntryValue(entries, name, fallback = "") {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index][0] === name) {
      return entries[index][1];
    }
  }
  return fallback;
}

function buildCreateEntries(addForm, templateForm, work) {
  const controlledNames = new Set(
    Array.from(templateForm.enabledNames)
      .filter((name) => !shouldPreserveAddField(name)),
  );

  let entries = addForm.submittedEntries
    .filter(([name]) => !controlledNames.has(name));

  for (const [name, value] of templateForm.submittedEntries) {
    if (controlledNames.has(name)) {
      entries.push([name, value]);
    }
  }

  entries = setField(entries, "name", ASSIGN_NAME);
  if (TOUCH_GRADE_CATEGORY && work.gradeCategoryId) {
    entries = setField(entries, "gradecat", work.gradeCategoryId);
  }
  entries = setField(entries, "markingworkflow", "1");
  if (FORCE_MARKING_ALLOCATION !== undefined) {
    entries = setField(entries, "markingallocation", FORCE_MARKING_ALLOCATION);
  }
  entries = setField(entries, "gradepass", "0.00");
  entries = setField(entries, "submitbutton2", "שמירת שינויים וחזרה למרחב־לימוד");

  return entries;
}

async function readTemplateForm() {
  const url = `${ORIGIN}/course/modedit.php?update=${encodeURIComponent(TEMPLATE_ASSIGN_CMID)}&return=1`;
  const { body } = await getHtml(url);
  return extractFormModel(body, url);
}

function buildAddUrl(work) {
  const book = work.books[0];
  const url = new URL("/course/modedit.php", ORIGIN);
  url.searchParams.set("add", "assign");
  url.searchParams.set("type", "");
  url.searchParams.set("course", COURSE_ID);
  url.searchParams.set("section", work.sectionNumber);
  url.searchParams.set("return", "0");
  if (book?.cmid) {
    url.searchParams.set("beforemod", book.cmid);
  }
  return url.toString();
}

async function readAddForm(work) {
  const url = buildAddUrl(work);
  const { body } = await getHtml(url);
  return {
    form: extractFormModel(body, url),
    url,
  };
}

async function submitCreate(addFormInfo, entries) {
  const response = await fetch(addFormInfo.form.action, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      cookie: COOKIE_HEADER,
      origin: ORIGIN,
      referer: addFormInfo.url,
      "user-agent": "Mozilla/5.0",
    },
    body: new URLSearchParams(entries).toString(),
    redirect: "follow",
    signal: AbortSignal.timeout(120_000),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Create assign failed: HTTP ${response.status} ${body.slice(0, 300)}`);
  }
  if (/lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|EduCombinedAuthUidPwd/iu.test(body)) {
    throw new Error("Moodle session expired while creating assignment");
  }
  if (/id_error_name|class="[^"]*\berror\b[^"]*"|mform\s+error/iu.test(body) && /_qf__mod_assign_mod_form/iu.test(body)) {
    const doc = new JSDOM(body, { url: response.url }).window.document;
    const errors = Array.from(doc.querySelectorAll(".error, [id^='id_error_']"))
      .map((element) => cleanText(element.textContent))
      .filter(Boolean)
      .slice(0, 10);
    throw new Error(`Moodle returned assignment form errors: ${JSON.stringify(errors)}`);
  }
  return {
    finalUrl: response.url,
    responseLength: body.length,
  };
}

async function readGradeCategories() {
  const { body, url } = await getHtml(`${ORIGIN}/grade/edit/tree/index.php?id=${COURSE_ID}`);
  const doc = new JSDOM(body, { url }).window.document;
  const categories = new Map();
  for (const row of Array.from(doc.querySelectorAll("tr.category, tr.coursecategory, tr[id^='grade-item-cg']"))) {
    const categoryId = row.id.match(/grade-item-cg(\d+)/u)?.[1] ?? "";
    const text = cleanText(
      row.querySelector(".rowtitle")?.textContent
        ?? row.querySelector(".column-name")?.textContent
        ?? row.textContent
        ?? "",
    );
    const name = cleanText(text.split("ממוצע")[0]).replace(/^הכל\s*/u, "").trim();
    if (categoryId && name) {
      categories.set(name, categoryId);
    }
  }
  return categories;
}

function attachGradeCategories(works, categories) {
  return works.map((work) => ({
    ...work,
    gradeCategoryId: categories.get(work.workShortTitle) ?? "",
  }));
}

function hasStudentmanshipAssign(work) {
  return work.assigns.find((assign) => {
    const name = cleanText(assign.name);
    return name === ASSIGN_NAME || name.startsWith(`${ASSIGN_NAME} `) || name.startsWith(`${ASSIGN_NAME}(`);
  }) ?? null;
}

function verifyAssignmentOrder(work) {
  const assignIndex = work.orderedActivities.findIndex((activity) => (
    activity.module === "assign" && cleanText(activity.name) === ASSIGN_NAME
  ));
  const bookIndex = work.orderedActivities.findIndex((activity) => (
    activity.module === "book" && String(activity.cmid) === String(work.books[0]?.cmid ?? "")
  ));
  return {
    assignBeforeBook: bookIndex < 0 ? true : assignIndex >= 0 && assignIndex < bookIndex,
    assignIndex,
    bookIndex,
  };
}

async function verifyCreatedAssignments(works, expectedSettings) {
  const afterWorks = await discoverWorkSections();
  const bySectionId = new Map(afterWorks.map((work) => [work.sectionId, work]));
  const results = [];
  for (const beforeWork of works) {
    const work = bySectionId.get(beforeWork.sectionId);
    const assign = work ? hasStudentmanshipAssign(work) : null;
    const order = work ? verifyAssignmentOrder(work) : { assignBeforeBook: false, assignIndex: -1, bookIndex: -1 };
    const settings = assign ? await readAssignSettings(assign.cmid) : null;
    results.push({
      cmid: assign?.cmid ?? "",
      gradeCategoryId: beforeWork.gradeCategoryId,
      gradecatOk: TOUCH_GRADE_CATEGORY && beforeWork.gradeCategoryId
        ? settings?.gradecat === beforeWork.gradeCategoryId
        : true,
      hasAssign: Boolean(assign),
      markingAllocationOk: settings?.markingallocation === expectedSettings.markingallocation,
      markingWorkflowOk: settings?.markingworkflow === expectedSettings.markingworkflow,
      name: assign?.name ?? "",
      order,
      sectionId: beforeWork.sectionId,
      sectionTitle: beforeWork.sectionTitle,
      settings,
      visibleOk: settings?.visible === expectedSettings.visible,
    });
  }
  return results;
}

async function readAssignSettings(cmid) {
  const url = `${ORIGIN}/course/modedit.php?update=${encodeURIComponent(cmid)}&return=1`;
  const { body } = await getHtml(url);
  const doc = new JSDOM(body, { url }).window.document;
  const readValue = (selector) => doc.querySelector(selector)?.value ?? "";
  return {
    gradecat: readValue("select[name='gradecat']"),
    introHasStudentmanshipTitle: /<h1[^>]*>\s*תלמידאות\s*<\/h1>/iu.test(doc.querySelector("#id_introeditor")?.value ?? ""),
    markingallocation: readValue("select[name='markingallocation']"),
    markingworkflow: readValue("select[name='markingworkflow']"),
    name: readValue("input[name='name']"),
    visible: readValue("select[name='visible']"),
  };
}

async function main() {
  const templateForm = await readTemplateForm();
  const expectedSettings = {
    markingallocation: FORCE_MARKING_ALLOCATION ?? getLastEntryValue(templateForm.submittedEntries, "markingallocation"),
    markingworkflow: getLastEntryValue(templateForm.submittedEntries, "markingworkflow"),
    visible: getLastEntryValue(templateForm.submittedEntries, "visible"),
  };
  const discoveredWorks = TOUCH_GRADE_CATEGORY
    ? attachGradeCategories(await discoverWorkSections(), await readGradeCategories())
    : attachGradeCategories(await discoverWorkSections(), new Map());
  const missingCategories = discoveredWorks
    .filter((work) => !work.gradeCategoryId)
    .map((work) => ({ sectionId: work.sectionId, sectionTitle: work.sectionTitle, workShortTitle: work.workShortTitle }));
  if (missingCategories.length > 0 && REQUIRE_GRADE_CATEGORY) {
    writeJson("missing-grade-categories.json", missingCategories);
    throw new Error(`Missing grade categories for ${missingCategories.length} works`);
  }
  writeJson("missing-grade-categories.json", missingCategories);

  const plan = [];
  for (const work of discoveredWorks) {
    const existing = hasStudentmanshipAssign(work);
    plan.push({
      action: existing ? "skip-existing" : "create",
      beforeBookCmid: work.books[0]?.cmid ?? "",
      bookCount: work.books.length,
      existingAssignCmid: existing?.cmid ?? "",
      gradeCategoryId: work.gradeCategoryId,
      sectionId: work.sectionId,
      sectionNumber: work.sectionNumber,
      sectionTitle: work.sectionTitle,
      workShortTitle: work.workShortTitle,
    });
  }
  writeJson("discovered-before.json", discoveredWorks);
  writeJson("plan.json", {
    courseId: COURSE_ID,
    dryRun: DRY_RUN,
    plannedCreateCount: plan.filter((item) => item.action === "create").length,
    skippedExistingCount: plan.filter((item) => item.action === "skip-existing").length,
    expectedSettings,
    forceMarkingAllocation: FORCE_MARKING_ALLOCATION ?? null,
    missingGradeCategoryCount: missingCategories.length,
    requireGradeCategory: REQUIRE_GRADE_CATEGORY,
    skipSectionIds: Array.from(SKIP_SECTION_IDS),
    skipSectionTitles: Array.from(SKIP_SECTION_TITLES),
    touchGradeCategory: TOUCH_GRADE_CATEGORY,
    templateAssignCmid: TEMPLATE_ASSIGN_CMID,
    assignName: ASSIGN_NAME,
    plan,
  });

  const createResults = [];
  if (!DRY_RUN) {
    for (const work of discoveredWorks) {
      const existing = hasStudentmanshipAssign(work);
      if (existing) {
        createResults.push({
          action: "skip-existing",
          cmid: existing.cmid,
          ok: true,
          sectionId: work.sectionId,
          sectionTitle: work.sectionTitle,
        });
        continue;
      }

      try {
        const addFormInfo = await readAddForm(work);
        const entries = buildCreateEntries(addFormInfo.form, templateForm, work);
        const result = await submitCreate(addFormInfo, entries);
        createResults.push({
          action: "created",
          ok: true,
          result,
          sectionId: work.sectionId,
          sectionTitle: work.sectionTitle,
          workShortTitle: work.workShortTitle,
        });
        console.log(`created ${ASSIGN_NAME}: ${work.sectionTitle}`);
      } catch (error) {
        createResults.push({
          action: "create-failed",
          error: error instanceof Error ? error.message : String(error),
          ok: false,
          sectionId: work.sectionId,
          sectionTitle: work.sectionTitle,
          workShortTitle: work.workShortTitle,
        });
        console.error(`failed ${work.sectionTitle}: ${createResults.at(-1).error}`);
      }
      writeJson("progress.json", createResults);
    }
  }

  writeJson("create-results.json", createResults);

  const verify = await verifyCreatedAssignments(discoveredWorks, expectedSettings);
  writeJson("verify.json", verify);

  const summary = {
    assignName: ASSIGN_NAME,
    courseId: COURSE_ID,
    dryRun: DRY_RUN,
    discoveredWorkCount: discoveredWorks.length,
    plannedCreateCount: plan.filter((item) => item.action === "create").length,
    skippedExistingCount: plan.filter((item) => item.action === "skip-existing").length,
    createdCount: createResults.filter((item) => item.action === "created").length,
    failedCreateCount: createResults.filter((item) => !item.ok).length,
    expectedSettings,
    forceMarkingAllocation: FORCE_MARKING_ALLOCATION ?? null,
    missingGradeCategoryCount: missingCategories.length,
    requireGradeCategory: REQUIRE_GRADE_CATEGORY,
    skipSectionIds: Array.from(SKIP_SECTION_IDS),
    skipSectionTitles: Array.from(SKIP_SECTION_TITLES),
    touchGradeCategory: TOUCH_GRADE_CATEGORY,
    verificationCount: verify.length,
    failedVerificationCount: verify.filter((item) => (
      !item.hasAssign
      || !item.gradecatOk
      || !item.markingAllocationOk
      || !item.markingWorkflowOk
      || !item.visibleOk
      || !item.order.assignBeforeBook
    )).length,
    outputDir: OUTPUT_DIR,
  };
  writeJson("summary.json", summary);
  console.log(JSON.stringify(summary, null, 2));

  if (!DRY_RUN && (summary.failedCreateCount > 0 || summary.failedVerificationCount > 0)) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
