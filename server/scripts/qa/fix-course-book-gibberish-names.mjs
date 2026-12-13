import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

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
    "output/qa/live/fix-course-book-gibberish-names-16790-2026-07-01",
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

function extractSesskey(body, doc) {
  const fromInput = doc.querySelector("input[name='sesskey']")?.getAttribute("value");
  if (fromInput) return fromInput;

  const patterns = [
    /"sesskey"\s*:\s*"([^"]+)"/u,
    /sesskey\s*=\s*['"]([^'"]+)['"]/u,
    /M\.cfg\s*=\s*\{[^}]*sesskey['"]?\s*:\s*['"]([^'"]+)['"]/u,
  ];
  for (const pattern of patterns) {
    const match = body.match(pattern);
    if (match?.[1]) return match[1];
  }

  return "";
}

function extractSectionId(section) {
  const fromClass = String(section.className ?? "").match(/\bsectionid-(\d+)\b/u)?.[1];
  if (fromClass) return fromClass;
  const fromTitle = section.querySelector("[id^='sectionid-'][id$='-title']")?.id.match(/sectionid-(\d+)-title/u)?.[1];
  if (fromTitle) return fromTitle;
  return "";
}

function extractSectionNumber(section) {
  const id = String(section.id ?? "");
  const fromId = id.match(/^section-(\d+)$/u)?.[1];
  if (fromId) return fromId;
  const dataNumber = section.getAttribute("data-number");
  if (dataNumber) return dataNumber;
  return "";
}

function extractSectionTitle(section) {
  return cleanText(
    section.querySelector("h3.sectionname, .sectionname [data-inplaceeditable], .sectionname")?.textContent
      ?? "",
  );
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
    .replace(/\s*ספר\s*$/u, "")
    .replace(/\s*Book\s*$/iu, "")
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
      name: extractActivityName(activity, link),
      href: new URL(link.href, ORIGIN).toString(),
      moduleId: String(activity.id ?? "").replace(/^module-/u, ""),
    });
  }
  return links;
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

function shouldUpdateBookName(currentName, expectedName) {
  const current = cleanText(currentName);
  const expected = cleanText(expectedName);
  if (!current) return true;
  if (current === expected) return false;
  if (/[?�]/u.test(current)) return true;
  if ((current.match(/\?/gu) ?? []).length >= 2) return true;
  if (/×[^\s]/u.test(current)) return true;
  if (current.includes("????")) return true;
  return current.includes("מדריך למורה") || current.includes("?????");
}

async function discoverBooks() {
  const queue = [...START_SECTION_IDS];
  const seenPages = new Set();
  const bySectionId = new Map();
  let sesskey = "";

  while (queue.length > 0) {
    const sectionId = queue.shift() ?? "";
    if (seenPages.has(sectionId)) continue;
    seenPages.add(sectionId);

    const { body, url } = await getHtml(courseUrl(sectionId));
    const doc = new JSDOM(body, { url }).window.document;
    sesskey ||= extractSesskey(body, doc);

    for (const nextSectionId of extractCourseSectionLinks(doc)) {
      if (!seenPages.has(nextSectionId) && !queue.includes(nextSectionId)) {
        queue.push(nextSectionId);
      }
    }

    for (const section of Array.from(doc.querySelectorAll("li.section.course-section, li.section, .course-section"))) {
      const id = extractSectionId(section);
      const title = extractSectionTitle(section);
      if (!id || !title || isContainerSection(title)) {
        continue;
      }
      if (TARGET_SECTION_IDS.size > 0 && !TARGET_SECTION_IDS.has(id)) {
        continue;
      }
      const books = extractModuleLinks(section, "modtype_book", "/mod/book/");
      const worksheets = extractModuleLinks(section, "modtype_moeworksheets", "/mod/moeworksheets/view.php");
      if (books.length === 0 || worksheets.length === 0) {
        continue;
      }
      if (!bySectionId.has(id)) {
        const workShortTitle = normalizeWorkTitle(title);
        bySectionId.set(id, {
          sectionId: id,
          sectionNumber: extractSectionNumber(section),
          sectionTitle: title,
          workShortTitle,
          expectedBookName: `מדריך למורה - ${workShortTitle} (ספר)`,
          sourcePageUrl: url,
          books,
          worksheetCount: worksheets.length,
        });
      }
    }
  }

  const sections = Array.from(bySectionId.values())
    .sort((left, right) => Number(left.sectionId) - Number(right.sectionId));

  return { sections, sesskey };
}

async function updateActivityName(sesskey, cmid, nextName) {
  const url = `${ORIGIN}/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=core_update_inplace_editable`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      cookie: COOKIE_HEADER,
      "content-type": "application/json",
      "x-requested-with": "XMLHttpRequest",
      "user-agent": "Mozilla/5.0",
    },
    body: JSON.stringify([
      {
        index: 0,
        methodname: "core_update_inplace_editable",
        args: {
          component: "core_course",
          itemtype: "activityname",
          itemid: String(cmid),
          value: nextName,
        },
      },
    ]),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Keep the raw Moodle response in the thrown error.
  }
  if (!response.ok || data?.[0]?.error) {
    throw new Error(
      `Could not update book ${cmid}: HTTP ${response.status} ${text.slice(0, 500)}`,
    );
  }
  return data;
}

async function main() {
  const before = await discoverBooks();
  if (!before.sesskey) {
    throw new Error("Could not extract Moodle sesskey from course page.");
  }

  const planned = [];
  const skipped = [];
  for (const section of before.sections) {
    if (section.books.length !== 1) {
      skipped.push({
        sectionId: section.sectionId,
        sectionTitle: section.sectionTitle,
        reason: "unexpected-book-count",
        bookCount: section.books.length,
        books: section.books,
      });
      continue;
    }
    const book = section.books[0];
    const expectedName = section.expectedBookName;
    const needsUpdate = shouldUpdateBookName(book.name, expectedName);
    const item = {
      sectionId: section.sectionId,
      sectionNumber: section.sectionNumber,
      sectionTitle: section.sectionTitle,
      workShortTitle: section.workShortTitle,
      cmid: book.cmid,
      beforeName: book.name,
      expectedName,
      needsUpdate,
      worksheetCount: section.worksheetCount,
    };
    if (needsUpdate) {
      planned.push(item);
    } else {
      skipped.push({ ...item, reason: "already-ok" });
    }
  }

  writeJson("discovered-before.json", before.sections);
  writeJson("plan.json", {
    courseId: COURSE_ID,
    dryRun: DRY_RUN,
    discoveredSectionCount: before.sections.length,
    plannedUpdateCount: planned.length,
    skippedCount: skipped.length,
    planned,
    skipped,
  });

  const updates = [];
  if (!DRY_RUN) {
    for (const item of planned) {
      try {
        const result = await updateActivityName(before.sesskey, item.cmid, item.expectedName);
        updates.push({ ...item, ok: true, result });
        console.log(`updated book ${item.cmid}: ${item.beforeName} -> ${item.expectedName}`);
      } catch (error) {
        updates.push({
          ...item,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
        console.error(`failed book ${item.cmid}: ${updates.at(-1).error}`);
      }
    }
  }

  writeJson("updates.json", updates);

  const after = await discoverBooks();
  const verify = [];
  const byCmidAfter = new Map();
  for (const section of after.sections) {
    for (const book of section.books) {
      byCmidAfter.set(String(book.cmid), { section, book });
    }
  }
  for (const item of planned) {
    const found = byCmidAfter.get(String(item.cmid));
    const afterName = found?.book?.name ?? "";
    verify.push({
      cmid: item.cmid,
      sectionId: item.sectionId,
      sectionTitle: item.sectionTitle,
      expectedName: item.expectedName,
      afterName,
      ok: cleanText(afterName) === cleanText(item.expectedName),
    });
  }

  const summary = {
    courseId: COURSE_ID,
    dryRun: DRY_RUN,
    discoveredSectionCount: before.sections.length,
    plannedUpdateCount: planned.length,
    successfulUpdateCount: updates.filter((item) => item.ok).length,
    failedUpdateCount: updates.filter((item) => !item.ok).length,
    verificationCount: verify.length,
    failedVerificationCount: verify.filter((item) => !item.ok).length,
    outputDir: OUTPUT_DIR,
  };
  writeJson("discovered-after.json", after.sections);
  writeJson("verify.json", verify);
  writeJson("summary.json", summary);
  console.log(JSON.stringify(summary, null, 2));

  if (!DRY_RUN && (summary.failedUpdateCount > 0 || summary.failedVerificationCount > 0)) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
