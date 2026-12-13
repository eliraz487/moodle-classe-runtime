import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { JSDOM } from "jsdom";
import dotenv from "dotenv";
import { chromium, request } from "playwright";

dotenv.config({ path: path.resolve(".env"), quiet: true });

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = String(process.env.COURSE_ID ?? "16829").trim();
const API_BASE = String(process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/u, "");
const BASE_DIR = path.resolve(
  process.env.BASE_DIR ?? "output/qa/live/safrut5781-category-agents-2026-06-08",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ??
    path.join(BASE_DIR, `repair-activity-blocks-${new Date().toISOString().slice(0, 10)}`),
);
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const APPLY = process.argv.includes("--apply") || process.env.APPLY === "1";
const LIMIT = Number.parseInt(process.env.LIMIT ?? "0", 10) || 0;
const UNIT_FILTER = new Set(
  String(process.env.UNIT_IDS ?? "")
    .split(/[,\s]+/u)
    .map((value) => value.trim())
    .filter(Boolean),
);
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS = String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() !== "false";
const TARGET_LABEL_NAME = "פעילות ביצירה";
const ACTIVITY_LABEL_NAMES = new Set([
  TARGET_LABEL_NAME,
  "פעילויות ביצירה",
  "פעילויות לתלמידים",
]);
const SPECIAL_MOD_TYPES = new Set(["choice", "forum", "stickynotes", "wordcloud"]);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/<style[\s\S]*?<\/style>/giu, " ")
    .replace(/<script[\s\S]*?<\/script>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/giu, " ")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function htmlDecode(value) {
  return String(value ?? "")
    .replace(/&amp;/giu, "&")
    .replace(/&#39;/giu, "'")
    .replace(/&quot;/giu, '"')
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">");
}

function absoluteUrl(value, baseUrl) {
  return new URL(htmlDecode(String(value ?? "")), baseUrl).toString();
}

function sanitizeUrlForReport(value) {
  if (!value) {
    return "";
  }
  const url = new URL(String(value), ORIGIN);
  url.searchParams.delete("sesskey");
  return url.toString();
}

function findFiles(dirPath, fileName, results = []) {
  if (!fs.existsSync(dirPath)) {
    return results;
  }
  let entries = [];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      findFiles(fullPath, fileName, results);
    } else if (entry.isFile() && entry.name === fileName) {
      results.push(fullPath);
    }
  }
  return results;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function extractSesskey(html) {
  return html.match(/"sesskey":"([^"]+)"/u)?.[1] ?? html.match(/[?&]sesskey=([A-Za-z0-9]+)/u)?.[1] ?? "";
}

function isAuthHtml(html, url) {
  return /name=["']SAMLResponse["']/iu.test(html) ||
    /EduCombinedAuthUidPwd|\/nidp\/saml2\/sso/iu.test(html) ||
    /my\.edu\.gov\.il/iu.test(String(url ?? ""));
}

async function getHtml(context, url, label = "") {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await context.get(url, { failOnStatusCode: false, timeout: 120_000 });
    const body = await response.text();
    if (isAuthHtml(body, response.url())) {
      throw new Error(`Moodle auth required while loading ${label || url}: ${response.url()}`);
    }
    if (response.status() < 400) {
      return { url: response.url(), body };
    }
    lastError = new Error(`HTTP ${response.status()} while loading ${label || url}: ${response.url()}`);
    if (![502, 503, 504].includes(response.status()) || attempt === 3) {
      throw lastError;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 3_000));
  }
  throw lastError ?? new Error(`Failed to load ${label || url}`);
}

async function loginIfNeeded(page) {
  if (!/lgn\.edu\.gov\.il\/nidp|\/nidp\/saml2\/sso/iu.test(page.url())) {
    const hasUsername = (await page.locator("#userName").count()) > 0;
    const hasPassword = (await page.locator("#password").count()) > 0;
    if (!hasUsername || !hasPassword) {
      return;
    }
  }
  if (!MOODLE_USERNAME || !MOODLE_PASSWORD) {
    throw new Error("Moodle login required but MOODLE_USERNAME / MOODLE_PASSWORD are missing");
  }
  await page.locator("#userName").fill(MOODLE_USERNAME, { timeout: 60_000 });
  await page.locator("#userName").press("Enter");
  await page.waitForTimeout(1_500);
  const password = page.locator("#password");
  await password.click({ timeout: 60_000 });
  await password.evaluate((element) => element.removeAttribute("readonly")).catch(() => undefined);
  await password.fill(MOODLE_PASSWORD, { timeout: 60_000 });
  await password.press("Enter");
  await page.waitForLoadState("networkidle", { timeout: 120_000 }).catch(() => undefined);
}

async function refreshStorageState(authCheckUrl) {
  ensureDirectory(path.dirname(STORAGE_STATE_PATH));
  const browser = await chromium.launch({ headless: MOODLE_HEADLESS });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    ...(fs.existsSync(STORAGE_STATE_PATH) ? { storageState: STORAGE_STATE_PATH } : {}),
  });
  const page = await context.newPage();
  try {
    await page.goto(authCheckUrl, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await loginIfNeeded(page);
    if (!/artzi\.lms\.education\.gov\.il/iu.test(page.url())) {
      await page.goto(authCheckUrl, { waitUntil: "domcontentloaded", timeout: 120_000 });
      await loginIfNeeded(page);
    }
    if (!/artzi\.lms\.education\.gov\.il/iu.test(page.url())) {
      throw new Error(`Moodle login did not return to Artzi. Final URL: ${page.url()}`);
    }
    await context.storageState({ path: STORAGE_STATE_PATH });
  } finally {
    await context.close();
    await browser.close();
  }
}

async function createRequestContextWithFreshAuth(checkUrl) {
  let context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: fs.existsSync(STORAGE_STATE_PATH) ? STORAGE_STATE_PATH : undefined,
  });
  try {
    await getHtml(context, checkUrl, "auth-check");
    return context;
  } catch (error) {
    await context.dispose();
    if (!/Moodle auth required/iu.test(String(error?.message ?? error))) {
      throw error;
    }
    await refreshStorageState(checkUrl);
    context = await request.newContext({
      ignoreHTTPSErrors: true,
      storageState: STORAGE_STATE_PATH,
    });
    await getHtml(context, checkUrl, "auth-check-after-refresh");
    return context;
  }
}

function topicUrl(sectionId, edit = false) {
  const notify = edit ? "&notifyeditingon=1" : "";
  return `${ORIGIN}/course/view.php?id=${encodeURIComponent(COURSE_ID)}&sectionid=${encodeURIComponent(sectionId)}${notify}`;
}

function parseHtml(html, url) {
  return new JSDOM(html, { url }).window.document;
}

function selectSection(document, sectionId) {
  return (
    document.querySelector(`li.section[data-id="${sectionId}"]`) ??
    document.querySelector(`li.section.sectionid-${sectionId}`) ??
    document.querySelector(`[data-for="section"][data-id="${sectionId}"]`)?.closest("li.section") ??
    document.querySelector(`[data-id="${sectionId}"]`)?.closest("li.section") ??
    null
  );
}

function extractActivityName(li) {
  return cleanText(
    li.querySelector("[data-activityname]")?.getAttribute("data-activityname") ??
      li.querySelector(".instancename")?.textContent ??
      li.querySelector(".activityname")?.textContent ??
      "",
  );
}

function extractSectionActivities(html, pageUrl, sectionId) {
  const doc = parseHtml(html, pageUrl);
  const section = selectSection(doc, sectionId);
  if (!section) {
    return [];
  }
  const activities = [];
  const seen = new Set();
  for (const li of Array.from(section.querySelectorAll("li[id^='module-']"))) {
    const cmid = li.id.replace(/^module-/u, "");
    if (!cmid || seen.has(cmid)) {
      continue;
    }
    seen.add(cmid);
    const className = li.getAttribute("class") ?? "";
    const modType = className.match(/\bmodtype_([^\s]+)/u)?.[1]?.toLowerCase() ?? "";
    const href =
      li.querySelector("a[href*='/mod/'][href*='view.php?id=']")?.getAttribute("href") ??
      li.querySelector("a[href*='/mod/']")?.getAttribute("href") ??
      "";
    activities.push({
      cmid,
      index: activities.length,
      modType,
      name: extractActivityName(li),
      viewUrl: href ? absoluteUrl(href, pageUrl) : "",
    });
  }
  return activities;
}

function extractSectionNumber(html, pageUrl, sectionId) {
  const doc = parseHtml(html, pageUrl);
  const section = selectSection(doc, sectionId);
  return (
    section?.id?.match(/^section-(\d+)$/u)?.[1] ??
    section?.getAttribute("data-number") ??
    section?.getAttribute("data-sectionid") ??
    ""
  );
}

function collectSpecialActivitiesFromText(text) {
  const byCmid = new Map();
  const raw = String(text ?? "");
  for (const match of raw.matchAll(/^\s*\d+\/\d+\s+(\d+)\s+([a-z0-9_]+)\s+(?:CHANGED|OK|SKIPPED|FAILED)\b/gimu)) {
    const modType = String(match[2] ?? "").toLowerCase();
    if (SPECIAL_MOD_TYPES.has(modType)) {
      byCmid.set(match[1], { cmid: match[1], modType });
    }
  }
  for (const match of raw.matchAll(/"cmid"\s*:\s*"(\d+)"[\s\S]{0,160}?"modType"\s*:\s*"(choice|forum|stickynotes|wordcloud)"/gimu)) {
    byCmid.set(match[1], { cmid: match[1], modType: match[2].toLowerCase() });
  }
  return [...byCmid.values()];
}

function collectSpecialActivities(unit) {
  const byCmid = new Map();
  const texts = [
    unit.specialActivities?.settingsRun?.stdout,
    unit.specialActivities?.specialRun?.stdout,
  ];
  for (const text of texts) {
    for (const activity of collectSpecialActivitiesFromText(text)) {
      byCmid.set(activity.cmid, activity);
    }
  }
  return [...byCmid.values()];
}

function loadReportUnits() {
  const unitById = new Map();
  const reportFiles = [
    ...findFiles(BASE_DIR, "batch-report.json"),
    ...findFiles(BASE_DIR, "batch-report.unit.json"),
  ];
  for (const reportFile of reportFiles) {
    let report;
    try {
      report = readJson(reportFile);
    } catch {
      continue;
    }
    for (const unit of report.units ?? []) {
      const unitId = String(unit.unitId ?? "").trim();
      const sectionId = String(unit.topic?.createdTopicSectionId ?? "").trim();
      if (!unitId || !sectionId || (UNIT_FILTER.size > 0 && !UNIT_FILTER.has(unitId))) {
        continue;
      }
      const candidate = {
        ...unit,
        reportFile,
        specialActivitiesList: collectSpecialActivities(unit),
      };
      if (candidate.specialActivitiesList.length === 0) {
        continue;
      }
      const existing = unitById.get(unitId);
      if (!existing) {
        unitById.set(unitId, candidate);
        continue;
      }
      const candidateScore = candidate.specialActivitiesList.length;
      const existingScore = existing.specialActivitiesList.length;
      if (candidateScore > existingScore) {
        unitById.set(unitId, candidate);
        continue;
      }
      if (candidateScore === existingScore) {
        const candidateMtime = fs.statSync(reportFile).mtimeMs;
        const existingMtime = fs.existsSync(existing.reportFile)
          ? fs.statSync(existing.reportFile).mtimeMs
          : 0;
        if (candidateMtime > existingMtime) {
          unitById.set(unitId, candidate);
        }
      }
    }
  }
  return [...unitById.values()];
}

async function ensureEditMode(context, sectionId) {
  const page = await getHtml(context, topicUrl(sectionId), `edit-mode-check-${sectionId}`);
  const doc = parseHtml(page.body, page.url);
  const input = doc.querySelector("input[name='setmode']");
  if (input?.hasAttribute("checked")) {
    return extractSesskey(page.body);
  }
  const form = input?.closest("form");
  if (!form) {
    return extractSesskey(page.body);
  }
  const fields = {};
  for (const element of Array.from(form.querySelectorAll("input[name]"))) {
    const name = element.getAttribute("name");
    fields[name] = name === "setmode" ? "1" : element.getAttribute("value") ?? "";
  }
  await context.post(absoluteUrl(form.getAttribute("action") ?? page.url, page.url), {
    form: fields,
    failOnStatusCode: false,
    timeout: 120_000,
  });
  const refreshed = await getHtml(context, topicUrl(sectionId, true), `edit-mode-on-${sectionId}`);
  return extractSesskey(refreshed.body);
}

function findMoveHereToEnd(html, pageUrl, sectionId) {
  const doc = parseHtml(html, pageUrl);
  const section = selectSection(doc, sectionId);
  if (!section) {
    return "";
  }
  const links = Array.from(section.querySelectorAll("a.movehere[href], a[href*='movehere'], a[href*='moveto='], a[href*='movetosection=']"))
    .map((link) => link.getAttribute("href"))
    .filter(Boolean);
  const href = links.at(-1) ?? "";
  return href ? absoluteUrl(href, pageUrl) : "";
}

function findMoveHereBefore(html, pageUrl, sectionId, beforeCmid) {
  const doc = parseHtml(html, pageUrl);
  const section = selectSection(doc, sectionId);
  if (!section) {
    return "";
  }
  const scopedHtml = section.outerHTML ?? "";
  const marker = `id="module-${beforeCmid}"`;
  const targetIndex = scopedHtml.indexOf(marker);
  if (targetIndex < 0) {
    return "";
  }
  const beforeSlice = scopedHtml.slice(Math.max(0, targetIndex - 50_000), targetIndex);
  const links = Array.from(beforeSlice.matchAll(/href="([^"]*(?:movehere|moveto=|movetosection=)[^"]*)"/giu));
  const href = links.at(-1)?.[1] ?? "";
  return href ? absoluteUrl(href, pageUrl) : "";
}

async function moveCmidToSectionEnd(context, cmid, sectionId, sesskey) {
  await getHtml(
    context,
    `${ORIGIN}/course/mod.php?sr=0&sesskey=${encodeURIComponent(sesskey)}&copy=${encodeURIComponent(cmid)}`,
    `move-start-${cmid}`,
  );
  const targetPage = await getHtml(context, topicUrl(sectionId, true), `move-target-${cmid}`);
  const moveHereUrl = findMoveHereToEnd(targetPage.body, targetPage.url, sectionId);
  if (!moveHereUrl) {
    throw new Error(`Could not find movehere target for cmid ${cmid} in section ${sectionId}`);
  }
  await getHtml(context, moveHereUrl, `move-apply-${cmid}`);
  return { cmid, moveHereUrl: sanitizeUrlForReport(moveHereUrl), moved: true };
}

async function moveCmidBefore(context, cmid, beforeCmid, sectionId, sesskey) {
  if (cmid === beforeCmid) {
    return { cmid, beforeCmid, skipped: true };
  }
  await getHtml(
    context,
    `${ORIGIN}/course/mod.php?sr=0&sesskey=${encodeURIComponent(sesskey)}&copy=${encodeURIComponent(cmid)}`,
    `move-before-start-${cmid}`,
  );
  const targetPage = await getHtml(context, topicUrl(sectionId, true), `move-before-target-${cmid}`);
  const moveHereUrl = findMoveHereBefore(targetPage.body, targetPage.url, sectionId, beforeCmid);
  if (!moveHereUrl) {
    throw new Error(`Could not find movehere before cmid ${beforeCmid} for ${cmid}`);
  }
  await getHtml(context, moveHereUrl, `move-before-apply-${cmid}`);
  return { cmid, beforeCmid, moveHereUrl: sanitizeUrlForReport(moveHereUrl), moved: true };
}

function buildActivityLabelHtml() {
  return `<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">
<div dir="rtl" style="font-family:'Assistant',sans-serif; width:100%; text-align:right; box-sizing:border-box; padding:0; margin:20px 0; overflow:visible;">
  <div style="text-align:right; width:100%; direction:rtl; margin-bottom:10px;">
    <div style="display:inline-flex; align-items:center; padding:8px 14px 8px 20px; background-color:#f8fafc; border:1px solid #cbd5e1; border-right:5px solid #475569; border-radius:999px; font-family:'Assistant',Arial,sans-serif; color:#334155; font-size:17px; gap:10px; box-shadow:0 2px 8px rgba(15,23,42,0.04); line-height:1.2; text-align:right;">
      <span style="width:32px; height:32px; border-radius:50%; background-color:#ffffff; display:flex; align-items:center; justify-content:center; box-shadow:inset 0 0 0 1px #cbd5e1; flex-shrink:0;">
        <span style="font-size:16px; line-height:1;">🎯</span>
      </span>
      <span style="font-weight:800;">פעילות ביצירה</span>
    </div>
  </div>
  <p style="margin:0; font-size:16px; color:#475569; font-style:italic; line-height:1.5; text-align:right; padding:0;">פעילויות באזור זה משולבות בתוך השיעורים, אך מוסתרות לצפייה בעמוד הראשי של הקורס.</p>
</div>`;
}

async function apiPost(endpoint, body) {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${endpoint}: ${text.slice(0, 1000)}`);
  }
  return JSON.parse(text);
}

async function updateActivityLabel(label) {
  return apiPost("/render/moodle-label-content", {
    labelUrl: label.viewUrl || `${ORIGIN}/mod/label/view.php?id=${label.cmid}`,
    labelName: TARGET_LABEL_NAME,
    labelContentHtml: buildActivityLabelHtml(),
  });
}

async function createActivityLabel(sectionId, sectionNumber) {
  if (!sectionNumber) {
    throw new Error(`Cannot create activity label for section ${sectionId}: missing section number`);
  }
  const labelUrl = `${ORIGIN}/course/modedit.php?add=label&type&course=${encodeURIComponent(COURSE_ID)}&section=${encodeURIComponent(sectionNumber)}&return=0&classeSectionId=${encodeURIComponent(sectionId)}`;
  return apiPost("/render/moodle-label-content", {
    labelUrl,
    labelName: TARGET_LABEL_NAME,
    labelContentHtml: buildActivityLabelHtml(),
  });
}

function analyzeUnit(unit, activities) {
  const liveSpecialCmids = new Set(
    activities
      .filter((activity) => SPECIAL_MOD_TYPES.has(activity.modType))
      .map((activity) => activity.cmid),
  );
  const expectedCmids = unit.specialActivitiesList
    .map((activity) => activity.cmid)
    .filter((cmid, index, array) => array.indexOf(cmid) === index)
    .filter((cmid) => liveSpecialCmids.has(cmid));
  const label = activities.find(
    (activity) => activity.modType === "label" && ACTIVITY_LABEL_NAMES.has(cleanText(activity.name)),
  );
  const labelIndex = label ? activities.findIndex((activity) => activity.cmid === label.cmid) : -1;
  const lotteryIndex = activities.findIndex((activity) =>
    /הגרלת\s+שאלה\s+מסכמת/u.test(cleanText(activity.name)),
  );
  const tail = labelIndex >= 0 ? activities.slice(labelIndex + 1) : [];
  const actualTailCmids = tail.map((activity) => activity.cmid);
  const missing = expectedCmids.filter((cmid) => !actualTailCmids.includes(cmid));
  const unexpected = actualTailCmids.filter((cmid) => !expectedCmids.includes(cmid));
  const correct =
    labelIndex >= 0 &&
    (lotteryIndex < 0 || labelIndex > lotteryIndex) &&
    missing.length === 0 &&
    unexpected.length === 0;
  return {
    expectedCmids,
    label,
    labelNeedsUpdate: Boolean(label && cleanText(label.name) !== TARGET_LABEL_NAME),
    lotteryCmid: lotteryIndex >= 0 ? activities[lotteryIndex].cmid : null,
    placementCorrect: correct,
    missing,
    unexpected,
  };
}

async function main() {
  ensureDirectory(OUT_DIR);
  const units = loadReportUnits();
  const limitedUnits = LIMIT > 0 ? units.slice(0, LIMIT) : units;
  if (limitedUnits.length === 0) {
    throw new Error("No units with special activities were found");
  }
  const firstSectionId = String(limitedUnits[0].topic.createdTopicSectionId);
  const context = await createRequestContextWithFreshAuth(topicUrl(firstSectionId, true));
  const plan = [];
  const results = [];
  try {
    let sesskey = "";
    if (APPLY) {
      sesskey = await ensureEditMode(context, firstSectionId);
      if (!sesskey) {
        throw new Error("Could not extract Moodle sesskey");
      }
    }

    for (const unit of limitedUnits) {
      const sectionId = String(unit.topic.createdTopicSectionId);
      const page = await getHtml(context, topicUrl(sectionId, true), `topic-${unit.unitId}`);
      const activities = extractSectionActivities(page.body, page.url, sectionId);
      const sectionNumber = extractSectionNumber(page.body, page.url, sectionId);
      const analysis = analyzeUnit(unit, activities);
      const needsLabelCreate = !analysis.label && analysis.expectedCmids.length > 0;
      const needsPlacement = !analysis.placementCorrect && (Boolean(analysis.label) || needsLabelCreate) && analysis.expectedCmids.length > 0;
      const entry = {
        unitId: String(unit.unitId),
        unitName: unit.unitName ?? unit.name ?? "",
        sectionId,
        sectionNumber,
        reportFile: unit.reportFile,
        expectedCmids: analysis.expectedCmids,
        label: analysis.label ? {
          cmid: analysis.label.cmid,
          name: analysis.label.name,
        } : null,
        labelNeedsUpdate: analysis.labelNeedsUpdate,
        needsLabelCreate,
        lotteryCmid: analysis.lotteryCmid,
        placementCorrect: analysis.placementCorrect,
        needsPlacement,
        missing: analysis.missing,
        unexpected: analysis.unexpected,
      };
      plan.push(entry);

      if (!APPLY || (!entry.labelNeedsUpdate && !entry.needsPlacement)) {
        continue;
      }

      const unitResult = { ...entry, labelUpdate: null, moves: [] };
      let effectiveLabel = analysis.label;
      if (entry.needsLabelCreate) {
        unitResult.labelUpdate = await createActivityLabel(sectionId, sectionNumber);
        const refreshedPage = await getHtml(context, topicUrl(sectionId, true), `topic-after-label-create-${unit.unitId}`);
        const refreshedActivities = extractSectionActivities(refreshedPage.body, refreshedPage.url, sectionId);
        effectiveLabel = refreshedActivities.find(
          (activity) => activity.modType === "label" && ACTIVITY_LABEL_NAMES.has(cleanText(activity.name)),
        ) ?? null;
        if (!effectiveLabel) {
          throw new Error(`Created activity label was not found for unit ${unit.unitId}`);
        }
      } else if (entry.labelNeedsUpdate && analysis.label) {
        unitResult.labelUpdate = await updateActivityLabel(analysis.label);
      }
      if (entry.needsPlacement && effectiveLabel) {
        for (const cmid of analysis.expectedCmids) {
          console.log(`${unit.unitId} move ${cmid} to end`);
          const move = await moveCmidToSectionEnd(context, cmid, sectionId, sesskey);
          unitResult.moves.push(move);
          writeJson(path.join(OUT_DIR, "repair-results.partial.json"), results.concat(unitResult));
        }
        const refreshedPage = await getHtml(context, topicUrl(sectionId, true), `topic-before-label-place-${unit.unitId}`);
        const refreshedActivities = extractSectionActivities(refreshedPage.body, refreshedPage.url, sectionId);
        const firstSpecial = refreshedActivities.find((activity) => analysis.expectedCmids.includes(activity.cmid));
        if (!firstSpecial) {
          throw new Error(`Could not find first special activity after moves for unit ${unit.unitId}`);
        }
        console.log(`${unit.unitId} move label ${effectiveLabel.cmid} before ${firstSpecial.cmid}`);
        const labelMove = await moveCmidBefore(context, effectiveLabel.cmid, firstSpecial.cmid, sectionId, sesskey);
        unitResult.moves.push({ ...labelMove, label: true });
        writeJson(path.join(OUT_DIR, "repair-results.partial.json"), results.concat(unitResult));
      }
      results.push(unitResult);
      writeJson(path.join(OUT_DIR, "repair-results.partial.json"), results);
    }

    writeJson(path.join(OUT_DIR, APPLY ? "repair-plan-apply.json" : "repair-plan-dry-run.json"), plan);
    writeJson(path.join(OUT_DIR, "repair-results.json"), results);

    const remaining = [];
    if (APPLY) {
      for (const unit of limitedUnits) {
        const sectionId = String(unit.topic.createdTopicSectionId);
        const page = await getHtml(context, topicUrl(sectionId, true), `verify-${unit.unitId}`);
        const activities = extractSectionActivities(page.body, page.url, sectionId);
        const analysis = analyzeUnit(unit, activities);
        if (!analysis.placementCorrect || analysis.labelNeedsUpdate || !analysis.label) {
          remaining.push({
            unitId: String(unit.unitId),
            unitName: unit.unitName ?? unit.name ?? "",
            sectionId,
            label: analysis.label ? { cmid: analysis.label.cmid, name: analysis.label.name } : null,
            labelNeedsUpdate: analysis.labelNeedsUpdate,
            placementCorrect: analysis.placementCorrect,
            missing: analysis.missing,
            unexpected: analysis.unexpected,
          });
        }
      }
    } else {
      remaining.push(...plan.filter((entry) => entry.needsPlacement || entry.labelNeedsUpdate || entry.needsLabelCreate));
    }
    writeJson(path.join(OUT_DIR, APPLY ? "verification-after.json" : "verification-dry-run.json"), {
      checked: limitedUnits.length,
      remaining,
      ok: remaining.length === 0,
    });
    console.log(`${APPLY ? "APPLY" : "DRY_RUN"} checked=${limitedUnits.length} remaining=${remaining.length}`);
  } finally {
    await context.dispose();
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
