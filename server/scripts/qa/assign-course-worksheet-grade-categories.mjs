import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(__dirname, "../..");

const COURSE_ID = String(process.env.MOODLE_COURSE_ID ?? "16790");
const ORIGIN = process.env.MOODLE_ORIGIN ?? "https://artzi.lms.education.gov.il";
const STORAGE_STATE = process.env.MOODLE_STORAGE_STATE
  ? path.resolve(process.env.MOODLE_STORAGE_STATE)
  : path.join(SERVER_ROOT, "output/qa/live/moodle-storage-state.json");
const OUTPUT_DIR = process.env.OUT_DIR
  ? path.resolve(process.env.OUT_DIR)
  : path.join(
    SERVER_ROOT,
    "output/qa/live/assign-grade-categories-16790-2026-07-01",
  );
const DRY_RUN = /^(?:1|true|yes)$/iu.test(process.env.DRY_RUN ?? "");
const TARGET_SECTION_IDS = new Set(
  String(process.env.TARGET_SECTION_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

const START_SECTION_IDS = [
  "",
  "216826",
  "216828",
  "216829",
  "216830",
  "216831",
];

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

const COOKIE_HEADER = readCookieHeader();

function courseUrl(sectionId = "") {
  const url = new URL("/course/view.php", ORIGIN);
  url.searchParams.set("id", COURSE_ID);
  if (sectionId) {
    url.searchParams.set("sectionid", sectionId);
  }
  return url.toString();
}

async function getHtml(url) {
  const response = await fetch(url, {
    headers: {
      cookie: COOKIE_HEADER,
      "user-agent": "Mozilla/5.0",
    },
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`GET ${url} failed: HTTP ${response.status}`);
  }
  if (/lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|EduCombinedAuthUidPwd/iu.test(body)) {
    throw new Error(`Moodle session is not authenticated for ${url}`);
  }
  return { body, url: response.url };
}

function extractSectionId(section) {
  const fromClass = String(section.className ?? "").match(/\bsectionid-(\d+)\b/u)?.[1];
  if (fromClass) return fromClass;
  const fromTitle = section.querySelector("[id^='sectionid-'][id$='-title']")?.id.match(/sectionid-(\d+)-title/u)?.[1];
  if (fromTitle) return fromTitle;
  return "";
}

function extractSectionTitle(section) {
  return cleanText(
    section.querySelector("h3.sectionname, .sectionname [data-inplaceeditable], .sectionname")?.textContent
      ?? "",
  );
}

function extractWorksheetLinks(section) {
  const links = [];
  for (const activity of Array.from(section.querySelectorAll("li.activity, [id^='module-']"))) {
    if (!String(activity.className ?? "").includes("modtype_moeworksheets")) {
      continue;
    }
    const link = Array.from(activity.querySelectorAll("a"))
      .find((anchor) => String(anchor.href ?? "").includes("/mod/moeworksheets/view.php?id="));
    if (!link) {
      continue;
    }
    const cmid = String(link.href).match(/[?&]id=(\d+)/u)?.[1];
    if (!cmid) {
      continue;
    }
    const activityName = cleanText(
      activity.querySelector(".activityname .instancename, .activityname, .activitytitle")?.textContent
        ?? link.textContent
        ?? "",
    ).replace(/\s*דפי עבודה\s*$/u, "").trim();
    links.push({
      cmid,
      name: activityName,
      viewUrl: new URL(`/mod/moeworksheets/view.php?id=${cmid}`, ORIGIN).toString(),
    });
  }
  return links;
}

function normalizeCategoryName(sectionTitle) {
  let name = cleanText(sectionTitle)
    .replace(/^[\u200e\u200f"'״“”]+/u, "")
    .replace(/[\u200e\u200f"'״“”]+$/u, "")
    .trim();
  if (name.includes("/")) {
    name = cleanText(name.split("/")[0])
      .replace(/^[\u200e\u200f"'״“”]+/u, "")
      .replace(/[\u200e\u200f"'״“”]+$/u, "")
      .trim();
  }
  return name;
}

function isWorkSection(sectionTitle, worksheets) {
  if (worksheets.length === 0) return false;
  const title = cleanText(sectionTitle);
  if (!title) return false;
  if (/^(?:כללי|רומן|סיפור קצר|Section \d+)$/iu.test(title)) return false;
  return true;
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
      // Ignore malformed Moodle action URLs.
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
      const worksheets = extractWorksheetLinks(section);
      if (!id || !isWorkSection(title, worksheets)) {
        continue;
      }
      if (TARGET_SECTION_IDS.size > 0 && !TARGET_SECTION_IDS.has(id)) {
        continue;
      }
      if (!bySectionId.has(id)) {
        bySectionId.set(id, {
          categoryName: normalizeCategoryName(title),
          sectionId: id,
          sectionTitle: title,
          sourcePageUrl: url,
          worksheets,
        });
      }
    }
  }

  return Array.from(bySectionId.values())
    .sort((left, right) => Number(left.sectionId) - Number(right.sectionId));
}

function findDuplicateCategoryNames(works) {
  const buckets = new Map();
  for (const work of works) {
    if (!buckets.has(work.categoryName)) buckets.set(work.categoryName, []);
    buckets.get(work.categoryName).push(work.sectionTitle);
  }
  return Array.from(buckets.entries())
    .filter(([, names]) => names.length > 1)
    .map(([categoryName, sectionTitles]) => ({ categoryName, sectionTitles }));
}

async function readGradeTree() {
  const { body, url } = await getHtml(`${ORIGIN}/grade/edit/tree/index.php?id=${COURSE_ID}`);
  const doc = new JSDOM(body, { url }).window.document;
  const categories = new Map();
  for (const option of Array.from(doc.querySelectorAll("tr.category, tr.coursecategory, tr[id^='grade-item-cg']"))) {
    const categoryId = option.id.match(/grade-item-cg(\d+)/u)?.[1] ?? "";
    const text = cleanText(
      option.querySelector(".rowtitle")?.textContent
        ?? option.querySelector(".column-name")?.textContent
        ?? option.textContent
        ?? "",
    );
    const name = cleanText(text.split("ממוצע")[0]).replace(/^הכל\s*/u, "").trim();
    if (categoryId && name) {
      categories.set(name, categoryId);
    }
  }
  const gradeItems = new Map();
  for (const row of Array.from(doc.querySelectorAll("tr[id^='grade-item-ig']"))) {
    const link = Array.from(row.querySelectorAll("a"))
      .find((anchor) => String(anchor.href ?? "").includes("/mod/moeworksheets/view.php?id="));
    const cmid = String(link?.href ?? "").match(/[?&]id=(\d+)/u)?.[1];
    if (!cmid) continue;
    gradeItems.set(cmid, {
      cmid,
      parentCategory: String(row.getAttribute("data-parent-category") ?? "").replace(/^cg/u, ""),
      title: cleanText(link.textContent ?? ""),
    });
  }
  return { categories, gradeItems };
}

function extractFormFields(form) {
  const fields = {};
  for (const element of Array.from(form.elements)) {
    if (
      !element.getAttribute
      || !["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(element.tagName)
    ) {
      continue;
    }

    const name = element.getAttribute("name")?.trim();
    if (!name || element.hasAttribute("disabled")) {
      continue;
    }

    if (element.tagName === "INPUT") {
      const type = (element.getAttribute("type") ?? "text").toLowerCase();
      if (type === "file") continue;
      if (["checkbox", "radio"].includes(type) && !element.checked) continue;
      if (["submit", "button", "image", "reset"].includes(type)) continue;
    }

    if (element.tagName === "BUTTON") {
      continue;
    }

    if (element.tagName === "SELECT") {
      fields[name] =
        element.value || element.querySelector("option[selected]")?.getAttribute("value") || "";
    } else {
      fields[name] = element.value ?? element.textContent ?? "";
    }
  }
  return fields;
}

async function createGradeCategory(categoryName) {
  const createUrl = `${ORIGIN}/grade/edit/tree/category.php?courseid=${COURSE_ID}`;
  const { body, url } = await getHtml(createUrl);
  const doc = new JSDOM(body, { url }).window.document;
  const form = Array.from(doc.querySelectorAll("form"))
    .find((candidate) => candidate.querySelector("input[name='_qf__edit_category_form']"));
  if (!form) {
    throw new Error(`Could not find grade category form for ${categoryName}`);
  }

  const fields = extractFormFields(form);
  fields.fullname = categoryName;
  fields.submitbutton = "שמירת שינויים";

  const response = await fetch(new URL(form.getAttribute("action") || url, url).toString(), {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      cookie: COOKIE_HEADER,
      origin: ORIGIN,
      referer: createUrl,
      "user-agent": "Mozilla/5.0",
    },
    body: new URLSearchParams(fields).toString(),
    redirect: "follow",
  });
  const responseBody = await response.text();
  if (!response.ok) {
    throw new Error(`Create category ${categoryName} failed: HTTP ${response.status}`);
  }
  if (/lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|EduCombinedAuthUidPwd/iu.test(responseBody)) {
    throw new Error(`Moodle session expired while creating ${categoryName}`);
  }
}

async function ensureCategories(works) {
  const created = [];
  let { categories } = await readGradeTree();
  for (const work of works) {
    if (categories.has(work.categoryName)) {
      work.categoryId = categories.get(work.categoryName);
      work.categoryAction = "existing";
      continue;
    }
    if (DRY_RUN) {
      work.categoryId = null;
      work.categoryAction = "would-create";
      continue;
    }
    await createGradeCategory(work.categoryName);
    created.push(work.categoryName);
    categories = (await readGradeTree()).categories;
    const categoryId = categories.get(work.categoryName);
    if (!categoryId) {
      throw new Error(`Category ${work.categoryName} was not visible after creation`);
    }
    work.categoryId = categoryId;
    work.categoryAction = "created";
  }
  return created;
}

async function assignWorksheetsWithBrowser(works) {
  const results = [];
  if (DRY_RUN) {
    return results;
  }

  const browser = await launchBrowser();
  const context = await browser.newContext({ storageState: STORAGE_STATE });
  const page = await context.newPage();
  try {
    for (const work of works) {
      for (const worksheet of work.worksheets) {
        const settingsUrl = `${ORIGIN}/course/modedit.php?update=${worksheet.cmid}&return=1`;
        await page.goto(settingsUrl, { waitUntil: "domcontentloaded", timeout: 120_000 });
        const select = page.locator("select[name='gradecat']");
        const before = await select.locator("option:checked")
          .evaluate((option) => ({ value: option.value, text: option.textContent?.trim() ?? "" }));
        if (before.value !== work.categoryId) {
          await select.evaluate((element, value) => {
            element.value = value;
            element.dispatchEvent(new Event("change", { bubbles: true }));
          }, work.categoryId);
          await Promise.all([
            page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 120_000 }).catch(() => null),
            page.locator("input[name='submitbutton2']").click({ timeout: 30_000 }),
          ]);
        }
        await page.goto(settingsUrl, { waitUntil: "domcontentloaded", timeout: 120_000 });
        const after = await page.locator("select[name='gradecat'] option:checked")
          .evaluate((option) => ({ value: option.value, text: option.textContent?.trim() ?? "" }));
        results.push({
          after,
          before,
          categoryId: work.categoryId,
          categoryName: work.categoryName,
          cmid: worksheet.cmid,
          ok: after.value === work.categoryId,
          sectionId: work.sectionId,
          worksheetName: worksheet.name,
        });
        if (after.value !== work.categoryId) {
          throw new Error(`Worksheet ${worksheet.cmid} did not move to ${work.categoryName}`);
        }
      }
      writeJson("progress.json", results);
    }
    await context.storageState({ path: STORAGE_STATE }).catch(() => null);
  } finally {
    await browser.close();
  }
  return results;
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    const fallbackPath = [
      process.env.PLAYWRIGHT_CHROME_EXECUTABLE,
      path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright/chromium-1228/chrome-win64/chrome.exe"),
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
      "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    ].find((candidate) => candidate && fs.existsSync(candidate));
    if (!fallbackPath) {
      throw error;
    }
    return chromium.launch({
      executablePath: fallbackPath,
      headless: true,
    });
  }
}

async function verify(works) {
  const { gradeItems, categories } = await readGradeTree();
  const categoryById = new Map(Array.from(categories.entries()).map(([name, id]) => [id, name]));
  const rows = [];
  for (const work of works) {
    const expectedCategoryId = work.categoryId ?? categories.get(work.categoryName) ?? null;
    for (const worksheet of work.worksheets) {
      const item = gradeItems.get(worksheet.cmid);
      rows.push({
        actualCategoryId: item?.parentCategory ?? null,
        actualCategoryName: categoryById.get(item?.parentCategory ?? "") ?? null,
        cmid: worksheet.cmid,
        expectedCategoryId,
        expectedCategoryName: work.categoryName,
        ok: Boolean(item && expectedCategoryId && item.parentCategory === expectedCategoryId),
        sectionId: work.sectionId,
        sectionTitle: work.sectionTitle,
        worksheetName: worksheet.name,
      });
    }
  }
  return rows;
}

async function main() {
  const works = await discoverWorkSections();
  const duplicates = findDuplicateCategoryNames(works);
  if (duplicates.length > 0) {
    writeJson("duplicate-category-names.json", duplicates);
    throw new Error(`Duplicate category names detected: ${duplicates.map((entry) => entry.categoryName).join(", ")}`);
  }

  writeJson("discovered-works.json", works);

  const created = await ensureCategories(works);
  writeJson("works-with-categories.json", works);

  const assignmentResults = await assignWorksheetsWithBrowser(works);
  writeJson("assignment-results.json", assignmentResults);

  const verificationRows = await verify(works);
  writeJson("verification.json", verificationRows);

  const summary = {
    categoryCount: new Set(works.map((work) => work.categoryName)).size,
    createdCategoryCount: created.length,
    createdCategories: created,
    dryRun: DRY_RUN,
    failedVerificationCount: verificationRows.filter((row) => !row.ok).length,
    generatedAt: new Date().toISOString(),
    outputDir: OUTPUT_DIR,
    sectionCount: works.length,
    targetSectionIds: Array.from(TARGET_SECTION_IDS),
    verifiedWorksheetCount: verificationRows.filter((row) => row.ok).length,
    worksheetCount: works.reduce((sum, work) => sum + work.worksheets.length, 0),
  };
  writeJson("summary.json", summary);
  console.log(JSON.stringify(summary, null, 2));
  if (summary.failedVerificationCount > 0) {
    process.exitCode = 2;
  }
}

await main().catch((error) => {
  writeJson("error.json", {
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  console.error(error);
  process.exit(1);
});
