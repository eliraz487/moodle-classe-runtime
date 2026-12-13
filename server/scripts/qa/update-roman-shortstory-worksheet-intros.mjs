import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { chromium, request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/update-roman-shortstory-worksheet-intros-2026-06-22",
);
const COLORS_PATH = path.resolve(
  process.env.COLORS_PATH ?? "output/qa/live/genre-color-audit-2026-06-22/colors.json",
);
const DRY_RUN = process.env.DRY_RUN === "1";
const LIMIT = Number.parseInt(process.env.LIMIT ?? "0", 10) || 0;
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS =
  String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() === "true";
const TARGET_CMIDS = new Set(
  (process.env.TARGET_CMIDS ?? "")
    .split(/\s*,\s*/u)
    .map((value) => value.trim())
    .filter(Boolean),
);
const TARGET_GENRE = cleanText(process.env.TARGET_GENRE ?? "");
const TARGET_META_LABEL = cleanText(process.env.TARGET_META_LABEL ?? "");
const TARGET_WORK_NAME = cleanText(process.env.TARGET_WORK_NAME ?? "");

const DEFAULT_TARGET_SECTION_URLS = [
  "https://artzi.lms.education.gov.il/course/view.php?id=16790&sectionid=216826",
  "https://artzi.lms.education.gov.il/course/view.php?id=16790&sectionid=216829",
  "https://artzi.lms.education.gov.il/course/view.php?id=16790&sectionid=216830",
  "https://artzi.lms.education.gov.il/course/view.php?id=16790&sectionid=216831",
];

const TARGET_SECTION_URLS = (process.env.TARGET_SECTION_URLS ?? "")
  .split(/\s*,\s*/u)
  .map((value) => value.trim())
  .filter(Boolean);

const PALETTES = {
  roman: {
    accent: "#AC9C24",
    bannerBackground: "#f8f5e2",
    border: "#ded28d",
    headerImageUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/uploads/6533/FILE-20220918-0912FP6ENHD5TQU1.jpg",
    label: "רומן",
    softBackground: "#fcf9ea",
    text: "#5A4D00",
  },
  "short-story": {
    accent: "#649464",
    bannerBackground: "#eef7ee",
    border: "#b7d7b7",
    headerImageUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/uploads/6533/FILE-20220918-0926ZTHA3EH6Y1PQ.jpg",
    label: "סיפור קצר",
    softBackground: "#f5fbf5",
    text: "#285B2F",
  },
  poetry: {
    accent: "#c88484",
    bannerBackground: "#f4dada",
    border: "#e2b8b8",
    headerImageUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/uploads/6533/FILE-20220901-1213HPWR9PYSUJNV.jpg",
    label: "שירה",
    softBackground: "#fdf5f5",
    text: "#a33535",
  },
};

fs.mkdirSync(OUT_DIR, { recursive: true });

function cleanText(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function writeJson(fileName, value) {
  fs.writeFileSync(path.join(OUT_DIR, fileName), JSON.stringify(value, null, 2), "utf8");
}

function writeText(fileName, value) {
  fs.writeFileSync(path.join(OUT_DIR, fileName), value, "utf8");
}

function isElement(node, tagName) {
  return node?.tagName?.toUpperCase() === tagName;
}

function assertAuthenticated(url, body) {
  if (/lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|id=["']userName["']|EduCombinedAuthUidPwd/iu.test(`${url}\n${body}`)) {
    throw new Error(`Moodle session is not authenticated: ${url}`);
  }
}

async function readHtml(context, url, label) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  if (!response.ok()) {
    throw new Error(`${label} failed: HTTP ${response.status()} ${response.url()}`);
  }

  return {
    body,
    doc: new JSDOM(body, { url: response.url() }).window.document,
    url: response.url(),
  };
}

function isSsoOrLoginUrl(url) {
  return /\/login\//iu.test(url) || /\/saml2\//iu.test(url) || /\/nidp\//iu.test(url);
}

function isSsoHtml(body) {
  return /name=["']SAMLResponse["']|auth\/saml2\/sp\/saml2-acs|lgn\.edu\.gov\.il\/nidp|EduCombinedAuthUidPwd/iu.test(body);
}

async function safeGoto(page, url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: REQUEST_TIMEOUT_MS });
      return;
    } catch (error) {
      lastError = error;
      console.log(`[retry] ${label} attempt ${attempt}/5 failed`);
      await page.waitForTimeout(1200);
    }
  }
  throw lastError ?? new Error(`Failed to navigate: ${url}`);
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
  await page.waitForLoadState("domcontentloaded", { timeout: REQUEST_TIMEOUT_MS });
  await page.waitForTimeout(1200);
}

async function ensureFreshStorageState(url) {
  if (!MOODLE_USERNAME || !MOODLE_PASSWORD) {
    return false;
  }

  const browser = await chromium.launch({ headless: MOODLE_HEADLESS });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: fs.existsSync(STORAGE_STATE_PATH) ? STORAGE_STATE_PATH : undefined,
    });
    try {
      const page = await context.newPage();
      await safeGoto(page, url, "refresh-storage-state");
      await loginIfNeeded(page);
      await safeGoto(page, url, "refresh-storage-state-final");
      await loginIfNeeded(page);
      const html = await page.content();
      if (isSsoHtml(html) || (await isLoginPage(page))) {
        throw new Error("Could not refresh Moodle storage state; still on SSO/login page.");
      }
      fs.mkdirSync(path.dirname(STORAGE_STATE_PATH), { recursive: true });
      await context.storageState({ path: STORAGE_STATE_PATH });
      return true;
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

function resolvePreferredSubmitButton(form, fallback) {
  for (const name of ["submitbutton", "submitbutton2"]) {
    const node = form.querySelector(`input[name='${name}'], button[name='${name}']`);
    if (!node) {
      continue;
    }
    return {
      name,
      value: node.getAttribute("value") ?? node.textContent?.trim() ?? "1",
    };
  }

  return fallback ?? { name: "submitbutton", value: "שמירת השינויים והצגתם" };
}

function extractMoodleForm(form, pageUrl) {
  const fields = {};
  let submitButton = null;

  for (const element of Array.from(form.elements)) {
    if (
      !isElement(element, "INPUT") &&
      !isElement(element, "TEXTAREA") &&
      !isElement(element, "SELECT") &&
      !isElement(element, "BUTTON")
    ) {
      continue;
    }

    const name = element.getAttribute("name")?.trim();
    if (!name || element.hasAttribute("disabled")) {
      continue;
    }

    if (isElement(element, "INPUT")) {
      const type = (element.getAttribute("type") ?? "text").toLowerCase();
      if (type === "file") {
        continue;
      }
      if ((type === "checkbox" || type === "radio") && !element.checked) {
        continue;
      }
      if (type === "submit" || type === "button" || type === "image" || type === "reset") {
        if (!submitButton && (type === "submit" || type === "image")) {
          submitButton = { name, value: element.value || "1" };
        }
        continue;
      }
    }

    if (isElement(element, "BUTTON")) {
      const type = (element.getAttribute("type") ?? "submit").toLowerCase();
      if (type === "submit" && !submitButton) {
        submitButton = {
          name,
          value: element.getAttribute("value") ?? element.textContent?.trim() ?? "1",
        };
      }
      continue;
    }

    if (isElement(element, "SELECT")) {
      fields[name] =
        element.value || element.querySelector("option[selected]")?.getAttribute("value") || "";
      continue;
    }

    fields[name] = element.value ?? element.textContent ?? "";
  }

  return {
    actionUrl: new URL(form.getAttribute("action") || pageUrl, pageUrl).toString(),
    fields,
    submitButton: resolvePreferredSubmitButton(form, submitButton),
  };
}

function collectWorksheetsFromSectionDoc(doc, pageUrl, sourceUrl) {
  const sourceTitle = cleanText(doc.title);
  const courseCategoryTitle = cleanText(
    sourceTitle.match(/Section:\s*([^|]+)/u)?.[1] ?? "",
  );
  return Array.from(doc.querySelectorAll("li.section[data-id][data-sectionid]"))
    .flatMap((section) => {
      const sectionTitle = cleanText(
        section.querySelector(".sectionname")?.textContent ??
        section.querySelector("[data-for='section_title']")?.textContent ??
        "",
      );
      const sectionId = section.getAttribute("data-id")?.trim() ?? "";
      const sectionNumber = section.getAttribute("data-sectionid")?.trim() ?? "";
      return Array.from(section.querySelectorAll("a[href*='/mod/moeworksheets/view.php?id=']"))
        .map((anchor) => {
          const url = new URL(anchor.href, pageUrl);
          const cmid = url.searchParams.get("id")?.trim() ?? "";
          if (!cmid) {
            return null;
          }
          return {
            cmid,
            courseId: new URL(sourceUrl).searchParams.get("id") ?? "",
            name: cleanText(anchor.textContent).replace(/\s*דפי עבודה\s*$/u, "").trim(),
            sectionId,
            sectionNumber,
            sectionTitle,
            courseCategoryTitle,
            sourceSectionUrl: sourceUrl,
            worksheetUrl: `${ORIGIN}/mod/moeworksheets/view.php?id=${cmid}`,
          };
        })
        .filter(Boolean);
    });
}

async function collectTargetWorksheets(context, sectionUrls) {
  const byCmid = new Map();
  const sectionSummaries = [];

  for (const sectionUrl of sectionUrls) {
    const page = await readHtml(context, sectionUrl, `Course section ${sectionUrl}`);
    const worksheets = collectWorksheetsFromSectionDoc(page.doc, page.url, sectionUrl);
    sectionSummaries.push({
      sectionUrl,
      title: page.doc.title,
      worksheetCount: worksheets.length,
    });
    for (const worksheet of worksheets) {
      byCmid.set(worksheet.cmid, worksheet);
    }
  }

  let worksheets = Array.from(byCmid.values()).sort((left, right) => {
    const sectionCompare = Number(left.sectionNumber) - Number(right.sectionNumber);
    if (sectionCompare !== 0) {
      return sectionCompare;
    }
    return Number(left.cmid) - Number(right.cmid);
  });

  if (TARGET_CMIDS.size > 0) {
    worksheets = worksheets.filter((worksheet) => TARGET_CMIDS.has(worksheet.cmid));
  }

  if (LIMIT > 0) {
    worksheets = worksheets.slice(0, LIMIT);
  }

  return {
    sectionSummaries,
    worksheets,
  };
}

function normalizeKey(value) {
  return cleanText(value)
    .replace(/[״"׳'`]/gu, "")
    .replace(/[.,:;!?()\[\]{}<>/\\|_-]/gu, "")
    .replace(/\u05F3|\u05F4/gu, "")
    .replace(/וואדי/gu, "ואדי")
    .replace(/\s+/gu, "")
    .toLowerCase();
}

function loadImageRows() {
  const rows = JSON.parse(fs.readFileSync(COLORS_PATH, "utf8").replace(/^\uFEFF/u, ""));
  const byTitle = new Map();

  for (const row of rows) {
    const title = cleanText(row.title);
    if (!title) {
      continue;
    }
    byTitle.set(normalizeKey(title), row);
    const withoutCreator = cleanText(title.split("/")[0]);
    if (withoutCreator) {
      byTitle.set(normalizeKey(withoutCreator), row);
    }
  }

  return {
    byTitle,
    rows,
  };
}

function parseWorksheetName(worksheet) {
  const sectionTitle = cleanText(worksheet.sectionTitle);
  const name = cleanText(worksheet.name).replace(/\s*דפי עבודה\s*$/u, "").trim();
  const match = name.match(/^(\d+)\.?\s*(.*)$/u);
  const numbering = match?.[1] ?? "";
  let title = cleanText(match?.[2] ?? name);
  const suffixMatch = title.match(/^(.*?)\s*\(([^()]+)\)\s*$/u);
  const suffixWorkName = cleanText(suffixMatch?.[2] ?? "");
  if (suffixMatch?.[1]) {
    title = cleanText(suffixMatch[1]);
  }
  const workName = TARGET_WORK_NAME || sectionTitle || suffixWorkName;

  return {
    numbering,
    title: title || name,
    workName,
  };
}

function resolveWorksheetGenre(worksheet) {
  if (/^(?:poetry|shira|שירה)$/iu.test(TARGET_GENRE)) {
    return "poetry";
  }
  if (/^(?:roman|רומאן|רומן)$/iu.test(TARGET_GENRE)) {
    return "roman";
  }
  if (/^(?:short-story|story|סיפור\s+קצר)$/iu.test(TARGET_GENRE)) {
    return "short-story";
  }

  const source = worksheet.sourceSectionUrl ?? "";
  if (source.includes("sectionid=216826")) {
    return "roman";
  }
  return "short-story";
}

function buildTenLamlimHeaderImageHtml(palette) {
  return `<p dir="rtl"><img class="img-fluid" src="${escapeHtml(palette.headerImageUrl)}" alt="${escapeHtml(palette.label)}" width="1200" height="100"></p>`;
}

function resolveImageRow(worksheet, parsed, imageRows) {
  const keys = [
    parsed.workName,
    worksheet.sectionTitle,
    parsed.workName?.split("/")[0],
    worksheet.sectionTitle?.split("/")[0],
  ]
    .map(normalizeKey)
    .filter(Boolean);

  for (const key of keys) {
    const row = imageRows.byTitle.get(key);
    if (row) {
      return row;
    }
  }

  return null;
}

function extractBadgeFromIntro(introHtml) {
  const text = cleanText(new JSDOM(`<body>${introHtml ?? ""}</body>`).window.document.body.textContent ?? "");
  if (/שאלת\s+בגרות/u.test(text)) return "❔ שאלת בגרות";
  if (/הדהוד/u.test(text)) return "🎤 הדהוד";
  if (/הרחבה\s+והעמקה/u.test(text)) return "🔍 הרחבה והעמקה";
  if (/עיון\s+וניתוח/u.test(text)) return "📖 עיון וניתוח";
  if (/קריאה\s+ועיון/u.test(text)) return "📖 קריאה ועיון";
  if (/הקדמה\s+ומבוא|פתיחה\s+ומבוא/u.test(text)) return "🌱 פתיחה ומבוא";
  return null;
}

function resolveLegacyBadge(numbering) {
  const numeric = Number.parseInt(numbering ?? "", 10);
  if (numeric === 1 || numeric === 2) return "🌱 פתיחה ומבוא";
  if (numeric === 3) return "📖 קריאה ועיון";
  if (numeric === 4 || numeric === 5) return "🔍 הרחבה והעמקה";
  return "🌱 פתיחה ומבוא";
}

function buildLiteratureIntroHtml({ badge, genre, metaLabel, numbering, title, workName }) {
  const palette = PALETTES[genre];
  const displayMetaLabel = metaLabel || palette.label;

  return [
    `<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">`,
    buildTenLamlimHeaderImageHtml(palette),
    `<div class="banner-container nolink" style="width: 100%; max-width: 900px; height: 320px; background-color: ${palette.bannerBackground}; border-radius: 0px 0px 40px 40px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.1); position: relative; display: flex; flex-direction: column;" dir="rtl">`,
    `<div class="background-overlay" style="position: absolute; top: 0; right: 0; bottom: 0; left: 0; background-image: url('https://images.unsplash.com/photo-1519791883288-dc8bd696e667?auto=format&amp;fit=crop&amp;q=80&amp;w=1000'); background-size: cover; background-position: left center; opacity: 0.35; z-index: 0; -webkit-mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); pointer-events: none;">&nbsp;</div>`,
    `<div class="content" style="flex: 1; display: flex; align-items: center; justify-content: flex-start; padding: 0 60px; position: relative; z-index: 1;">`,
    `<div class="lesson-num" style="font-size: 150px; font-weight: bold; color: ${palette.text}; margin-left: 30px; font-family: 'Times New Roman', serif; line-height: 1;">${escapeHtml(numbering || "\u00a0")}</div>`,
    `<div class="text-group" style="display: flex; flex-direction: column; text-align: right; min-width: 0;">`,
    `<div class="sub-title" style="font-size: 14pt;"><span style="color: #595959;"><strong>${escapeHtml(displayMetaLabel)}</strong></span></div>`,
    `<div class="sub-title nolink" style="font-size: 34px; font-weight: 400; color: ${palette.text}; margin-bottom: -5px;"><span class="nolink">${escapeHtml(workName)}</span></div>`,
    `<div class="main-title nolink" style="font-size: 68px; font-weight: 800; color: ${palette.text}; line-height: 1; overflow-wrap: break-word;"><span class="nolink">${escapeHtml(title)}</span></div>`,
    `</div>`,
    `</div>`,
    `<div class="badge nolink" style="position: absolute; bottom: 20px; right: 40px; background-color: #fff !important; border: 1px solid #ddd !important; padding: 5px 15px !important; border-radius: 5px !important; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 600 !important; color: #333 !important; box-shadow: 0 2px 5px rgba(0,0,0,0.05); z-index: 2;"><strong><span class="nolink" style="color: #333 !important;">${escapeHtml(badge)}</span></strong></div>`,
    `</div>`,
    `<div class="nolink" dir="rtl" style="width: 100%; max-width: 850px; margin: 40px auto; font-family: 'Assistant', Arial, sans-serif; text-align: right; overflow: visible; position: relative; padding-top: 30px;">`,
    `<div style="display: block; margin-bottom: -28px; margin-right: 30px; position: relative; z-index: 10;">`,
    `<div style="width: 56px; height: 56px; background-color: #ffffff; border-radius: 50%; box-shadow: 0 4px 10px rgba(0,0,0,0.12); border: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: center;">`,
    `<span style="font-size: 26px;" role="img" aria-label="נורה">💡</span>`,
    `</div>`,
    `</div>`,
    `<div style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #cbd5e1 0%, #f1f5f9 100%);">`,
    `<div style="background-color: #ffffff; padding: 45px 35px 35px 35px; border-radius: 18px; box-sizing: border-box;">`,
    `<h2 style="color: #0f172a; font-size: 24px; font-weight: 800; margin: 0 0 25px 0; border-bottom: 2px solid #f1f5f9; padding-bottom: 10px;">הנחיות לביצוע השיעור</h2>`,
    `<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 30px; margin-bottom: 30px;">`,
    `<div style="font-size: 17px; color: #1e293b; line-height: 1.6;">`,
    `<div style="font-weight: 800; color: #1d4ed8; margin-bottom: 12px; font-size: 19px; display: flex; align-items: center; gap: 8px;"><span aria-hidden="true">📓</span> תיעוד במחברת דיגיטלית</div>`,
    `<ul style="margin: 0; padding-right: 20px; list-style-type: none;">`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #1d4ed8;">•</span><strong>תיעוד:</strong> סכמו משימות ותובנות. הקפידו על כותרת ברורה: שם היצירה + שם השיעור.</li>`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #1d4ed8;">•</span><strong>מרחב אישי:</strong> רק אתם והמורה שותפים לכתיבה ולצפייה בתוצרים.</li>`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #1d4ed8;">•</span><strong>סיכום עצמאי:</strong> סכמו במילים שלכם. ניתן לצטט מהיצירה עצמה בעת הצורך.</li>`,
    `</ul>`,
    `</div>`,
    `<div style="font-size: 17px; color: #1e293b; line-height: 1.6;">`,
    `<div style="font-weight: 800; color: #15803d; margin-bottom: 12px; font-size: 19px; display: flex; align-items: center; gap: 8px;"><span aria-hidden="true">🎯</span> משימות וציונים</div>`,
    `<ul style="margin: 0; padding-right: 20px; list-style-type: none;">`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #15803d;">•</span><strong>סיום שיעור:</strong> ודאו שכל המשימות הושלמו לקבלת משוב מילולי כללי.</li>`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #15803d;">•</span><strong>שיפור תשובות:</strong> ניתן לתקן פעם אחת לאחר השליחה. הניסיון האחרון קובע.</li>`,
    `</ul>`,
    `</div>`,
    `</div>`,
    `<div style="border-top: 1px solid #f1f5f9; padding-top: 20px; font-size: 16px; color: #1e293b; line-height: 1.5; font-weight: bold; display: flex; align-items: flex-start; gap: 10px;">`,
    `<span style="color: #92400e; font-size: 1.2em;">🔔</span> השיעור עשוי להיחסם לאחר מענה עליו, לכן מומלץ לתעד חלקים חשובים במחברת הדיגיטלית.`,
    `</div>`,
    `</div>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function normalizeHtmlForComparison(value) {
  return cleanText(String(value ?? ""))
    .replace(/&nbsp;/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/gu, " ");
}

function countDivBalance(value) {
  const html = String(value ?? "");
  const opens = (html.match(/<div\b/giu) ?? []).length;
  const closes = (html.match(/<\/div>/giu) ?? []).length;
  return {
    opens,
    closes,
    delta: opens - closes,
  };
}

function parseHexColor(value) {
  const match = String(value ?? "").trim().match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/iu);
  if (!match) {
    throw new Error(`Invalid color: ${value}`);
  }
  return [match[1], match[2], match[3]].map((part) => Number.parseInt(part, 16) / 255);
}

function toLinear(channel) {
  return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function luminance(hex) {
  const [r, g, b] = parseHexColor(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(left, right) {
  const a = luminance(left);
  const b = luminance(right);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function validatePaletteContrast(genre) {
  const palette = PALETTES[genre];
  const ratios = {
    textOnBanner: contrastRatio(palette.text, palette.bannerBackground),
    textOnSoft: contrastRatio(palette.text, palette.softBackground),
    textOnWhite: contrastRatio(palette.text, "#ffffff"),
  };
  const ok = Object.values(ratios).every((ratio) => ratio >= 4.5);
  return {
    ok,
    ratios,
  };
}

function validateIntroHtml(html, parsed, genre) {
  const text = cleanText(new JSDOM(`<body>${html}</body>`).window.document.body.textContent ?? "");
  const palette = PALETTES[genre];
  const displayMetaLabel = TARGET_META_LABEL || palette.label;
  const missing = [];
  if (!html.includes(palette.headerImageUrl)) missing.push("tenlamilim-header-image");
  if (!html.includes('width="1200"')) missing.push("header-width");
  if (!html.includes('height="100"')) missing.push("header-height");
  if (!html.includes("banner-container")) missing.push("banner-container");
  if (!text.includes(displayMetaLabel)) missing.push("genre");
  if (!text.includes("הנחיות לביצוע השיעור")) missing.push("guidance-title");
  if (!text.includes("מחברת דיגיטלית")) missing.push("digital-notebook");
  if (parsed.workName && !text.includes(parsed.workName)) missing.push("work-name");
  if (parsed.title && !text.includes(parsed.title)) missing.push("lesson-title");
  if (html.includes(`color: ${palette.accent}`)) missing.push("accent-used-as-text");
  const divBalance = countDivBalance(html);
  if (divBalance.delta !== 0) missing.push(`div-balance-${divBalance.delta}`);
  const contrast = validatePaletteContrast(genre);
  if (!contrast.ok) missing.push("contrast");
  return {
    contrast,
    divBalance,
    missing,
    ok: missing.length === 0,
  };
}

async function fetchSettingsForm(context, cmid) {
  const page = await readHtml(
    context,
    `${ORIGIN}/course/modedit.php?update=${cmid}&return=1`,
    `Settings ${cmid}`,
  );
  const form =
    page.doc.querySelector("form#mform1") ??
    page.doc.querySelector("form[action*='modedit.php']");
  if (!form) {
    writeText(`settings-no-form-${cmid}.html`, page.body);
    throw new Error(`Could not find settings form for ${cmid}`);
  }
  return {
    extracted: extractMoodleForm(form, page.url),
    pageUrl: page.url,
    title: page.doc.title,
  };
}

function extractMoodleFormError(doc) {
  return Array.from(
    doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"),
  )
    .map((node) => cleanText(node.textContent))
    .filter(Boolean)
    .join(" | ");
}

async function saveSettings(context, settings) {
  const fields = { ...settings.extracted.fields };
  const submit = settings.extracted.submitButton;
  if (submit?.name) {
    fields[submit.name] = submit.value ?? "1";
  }

  const response = await context.post(settings.extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: ORIGIN,
      referer: settings.pageUrl,
    },
    data: new URLSearchParams(fields).toString(),
    timeout: 120_000,
  });
  const body = await response.text();
  assertAuthenticated(response.url(), body);

  if (response.ok() && response.url().includes("/course/modedit.php")) {
    const doc = new JSDOM(body, { url: response.url() }).window.document;
    const formError = extractMoodleFormError(doc);
    if (formError) {
      throw new Error(`Settings save form error: ${formError}`);
    }
  }

  if (!response.ok() && response.status() !== 404) {
    writeText(
      `settings-save-error-${settings.cmid ?? "unknown"}.html`,
      `URL: ${response.url()}\nSTATUS: ${response.status()}\n\n${body}`,
    );
    throw new Error(`Settings save failed: HTTP ${response.status()} ${response.url()}`);
  }

  return {
    ok: response.ok(),
    status: response.status(),
    url: response.url(),
  };
}

async function inspectContentList(context, worksheet) {
  const page = await readHtml(
    context,
    `${ORIGIN}/mod/moeworksheets/additionalcontentlist.php?cmid=${worksheet.cmid}`,
    `Content list ${worksheet.cmid}`,
  );
  const list = page.doc.querySelector("#additionalcontentlist");
  const contentNames = Array.from(page.doc.querySelectorAll("#additionalcontentlist .contentname"))
    .map((node) => cleanText(node.textContent))
    .filter(Boolean);
  const roleMain = page.doc.querySelector("div[role='main']");
  const broken =
    Boolean(list?.closest(".activity-header")) ||
    Boolean(roleMain?.closest(".activity-header"));
  return {
    broken,
    contentCount: contentNames.length,
    contentNames,
    listFound: Boolean(list),
    listInsideActivityHeader: Boolean(list?.closest(".activity-header")),
    roleMainInsideActivityHeader: Boolean(roleMain?.closest(".activity-header")),
    url: page.url,
  };
}

async function updateWorksheet(context, worksheet, imageRows, index, total) {
  const settings = await fetchSettingsForm(context, worksheet.cmid);
  const currentIntro = String(settings.extracted.fields["introeditor[text]"] ?? "");
  const parsed = parseWorksheetName(worksheet);
  const genre = resolveWorksheetGenre(worksheet);
  const imageRow = resolveImageRow(worksheet, parsed, imageRows);
  const imageUrl = cleanText(imageRow?.imageUrl);
  const badge = extractBadgeFromIntro(currentIntro) ?? resolveLegacyBadge(parsed.numbering);
  const expectedIntro = buildLiteratureIntroHtml({
    ...parsed,
    badge,
    genre,
    metaLabel: TARGET_META_LABEL,
  });
  const beforeValidation = validateIntroHtml(currentIntro, parsed, genre);
  const expectedValidation = validateIntroHtml(expectedIntro, parsed, genre);
  const introChanged =
    normalizeHtmlForComparison(currentIntro) !== normalizeHtmlForComparison(expectedIntro);

  const base = {
    index,
    total,
    ...worksheet,
    parsed,
    badge,
    beforeValidation,
    expectedValidation,
    genre,
    imageMatchedTitle: imageRow?.title ?? null,
    imageUrl: imageUrl || null,
    introChanged,
    dryRun: DRY_RUN,
  };

  if (!expectedValidation.ok) {
    return {
      ...base,
      changed: false,
      ok: false,
      skippedReason: `generated-intro-invalid:${expectedValidation.missing.join(",")}`,
    };
  }

  if (!introChanged) {
    const afterInspection = await inspectContentList(context, worksheet);
    return {
      ...base,
      afterInspection,
      changed: false,
      ok: beforeValidation.ok && !afterInspection.broken,
      skippedReason: beforeValidation.ok ? null : "intro-already-same-but-validation-failed",
    };
  }

  if (DRY_RUN) {
    return {
      ...base,
      changed: false,
      ok: beforeValidation.ok || expectedValidation.ok,
      skippedReason: "dry-run",
    };
  }

  settings.cmid = worksheet.cmid;
  settings.extracted.fields["introeditor[text]"] = expectedIntro;
  settings.extracted.fields["introeditor[format]"] =
    settings.extracted.fields["introeditor[format]"] || "1";
  const saveResult = await saveSettings(context, settings);
  const afterSettings = await fetchSettingsForm(context, worksheet.cmid);
  const savedIntro = String(afterSettings.extracted.fields["introeditor[text]"] ?? "");
  const afterValidation = validateIntroHtml(savedIntro, parsed, genre);
  const introSaved =
    normalizeHtmlForComparison(savedIntro) === normalizeHtmlForComparison(expectedIntro);
  const afterInspection = await inspectContentList(context, worksheet);

  return {
    ...base,
    afterInspection,
    afterValidation,
    changed: true,
    introSaved,
    ok: afterValidation.ok && !afterInspection.broken,
    saveResult,
    skippedReason: null,
  };
}

async function main() {
  if (!fs.existsSync(STORAGE_STATE_PATH)) {
    throw new Error(`Missing Moodle storage state: ${STORAGE_STATE_PATH}`);
  }
  if (!fs.existsSync(COLORS_PATH)) {
    throw new Error(`Missing genre color audit: ${COLORS_PATH}`);
  }

  const imageRows = loadImageRows();
  const sectionUrls = TARGET_SECTION_URLS.length > 0
    ? TARGET_SECTION_URLS
    : DEFAULT_TARGET_SECTION_URLS;
  const refreshedStorageState = await ensureFreshStorageState(sectionUrls[0]);
  const context = await request.newContext({
    storageState: STORAGE_STATE_PATH,
    ignoreHTTPSErrors: true,
  });

  const results = [];
  const failures = [];

  try {
    const collected = await collectTargetWorksheets(context, sectionUrls);
    writeJson("target-worksheets.json", collected);
    writeJson("image-rows-used.json", imageRows.rows);
    console.log(
      JSON.stringify({
        dryRun: DRY_RUN,
        sectionCount: sectionUrls.length,
        refreshedStorageState,
        worksheetCount: collected.worksheets.length,
        outputDir: OUT_DIR,
      }),
    );

    for (let index = 0; index < collected.worksheets.length; index += 1) {
      const worksheet = collected.worksheets[index];
      try {
        const result = await updateWorksheet(
          context,
          worksheet,
          imageRows,
          index + 1,
          collected.worksheets.length,
        );
        results.push(result);
        console.log(
          JSON.stringify({
            action: result.changed ? "updated" : "checked",
            cmid: worksheet.cmid,
            name: worksheet.name,
            sectionTitle: worksheet.sectionTitle,
            genre: result.genre,
            imageMatched: Boolean(result.imageUrl),
            introChanged: result.introChanged,
            ok: result.ok,
            contentListBroken: result.afterInspection?.broken ?? null,
            skippedReason: result.skippedReason ?? null,
          }),
        );
      } catch (error) {
        const failure = {
          ...worksheet,
          error: error instanceof Error ? error.message : String(error),
        };
        failures.push(failure);
        console.error(
          JSON.stringify({
            action: "failure",
            cmid: worksheet.cmid,
            name: worksheet.name,
            error: failure.error,
          }),
        );
      }

      writeJson("progress.json", {
        generatedAt: new Date().toISOString(),
        dryRun: DRY_RUN,
        processed: results.length + failures.length,
        total: collected.worksheets.length,
        changed: results.filter((row) => row.changed).length,
        ok: results.filter((row) => row.ok).length,
        failureCount: failures.length,
        results,
        failures,
      });
    }

    const summary = {
      generatedAt: new Date().toISOString(),
      dryRun: DRY_RUN,
      refreshedStorageState,
      sectionCount: sectionUrls.length,
      worksheetCount: collected.worksheets.length,
      changed: results.filter((row) => row.changed).length,
      alreadyOk: results.filter((row) => !row.changed && row.ok).length,
      ok: results.filter((row) => row.ok).length,
      unresolved: results.filter((row) => !row.ok).length,
      failureCount: failures.length,
      legacyImageMatchedCount: results.filter((row) => row.imageUrl).length,
      brokenContentListAfterCount: results.filter((row) => row.afterInspection?.broken).length,
      paletteContrast: {
        roman: validatePaletteContrast("roman"),
        shortStory: validatePaletteContrast("short-story"),
        poetry: validatePaletteContrast("poetry"),
      },
      sectionSummaries: collected.sectionSummaries,
      outputDir: OUT_DIR,
    };
    writeJson("results.json", results);
    writeJson("failures.json", failures);
    writeJson("summary.json", summary);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await context.dispose();
  }
}

await main();
