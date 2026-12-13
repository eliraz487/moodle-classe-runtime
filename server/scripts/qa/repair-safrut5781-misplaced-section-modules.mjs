import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { JSDOM } from "jsdom";
import dotenv from "dotenv";
import { chromium, request } from "playwright";

dotenv.config({ path: path.resolve(".env"), quiet: true });

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = String(process.env.COURSE_ID ?? "16829").trim();
const APPLY = process.argv.includes("--apply") || process.env.APPLY === "1";
const LIMIT = Number.parseInt(process.env.LIMIT ?? "0", 10) || 0;
const UNIT_FILTER = new Set(
  String(process.env.UNIT_IDS ?? "")
    .split(/[,\s]+/u)
    .map((value) => value.trim())
    .filter(Boolean),
);
const BASE_DIR = path.resolve(
  process.env.BASE_DIR ?? "output/qa/live/safrut5781-category-agents-2026-06-08",
);
const AUDIT_DIR = path.resolve(
  process.env.AUDIT_DIR ??
    path.join(BASE_DIR, "live-topic-audit-2026-06-10-worksheets-refresh"),
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ??
    path.join(BASE_DIR, `repair-misplaced-section-modules-${new Date().toISOString().slice(0, 10)}`),
);
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS = String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() !== "false";

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function cleanText(value) {
  return String(value ?? "")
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
  if (url.searchParams.has("sesskey")) {
    url.searchParams.delete("sesskey");
  }
  return url.toString();
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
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

function extractCmidFromUrl(url) {
  if (!url) {
    return "";
  }
  const parsed = new URL(String(url), ORIGIN);
  return parsed.searchParams.get("id") ?? parsed.searchParams.get("cmid") ?? "";
}

function addModule(target, module, reason) {
  const cmid = String(module?.cmid ?? extractCmidFromUrl(module?.url) ?? "").trim();
  if (!cmid) {
    return;
  }
  if (target.byCmid.has(cmid)) {
    return;
  }
  target.byCmid.set(cmid, {
    cmid,
    modType: String(module?.modType ?? "").trim(),
    name: cleanText(module?.name),
    url: String(module?.url ?? ""),
    reason,
    order: target.byCmid.size + 1,
  });
}

function parseSettingsStdout(stdout, unitModules) {
  const text = String(stdout ?? "");
  for (const match of text.matchAll(/^\s*\d+\/\d+\s+(\d+)\s+([a-z0-9_]+)\s+(?:CHANGED|OK|SKIPPED|FAILED)\b/giu)) {
    addModule(unitModules, { cmid: match[1], modType: match[2] }, "special-activity-settings");
  }
}

function addLessonModules(unitModules, lesson) {
  addModule(
    unitModules,
    {
      url: lesson.createdPageUrl,
      modType: "page",
      name: lesson.createdPageName ?? lesson.lessonName,
    },
    "lesson-page",
  );
  addModule(
    unitModules,
    {
      url: lesson.createdLabelUrl,
      modType: "label",
      name: lesson.createdLabelName,
    },
    "section-label",
  );
  addModule(
    unitModules,
    {
      cmid: lesson.createdBookCmid,
      url: lesson.createdBookUrl,
      modType: "book",
      name: lesson.createdBookName,
    },
    "teacher-book",
  );
  addModule(
    unitModules,
    {
      cmid: lesson.createdWorksheetCmid,
      url: lesson.createdWorksheetUrl,
      modType: "moeworksheets",
      name: lesson.createdWorksheetName ?? lesson.lessonName,
    },
    "worksheet",
  );
}

function collectUnitModules(unit) {
  const unitModules = { byCmid: new Map() };
  for (const lesson of unit.lessons ?? []) {
    addLessonModules(unitModules, lesson);
  }
  addModule(
    unitModules,
    {
      url: unit.lotteryWorksheet?.createdWorksheetUrl,
      modType: "moeworksheets",
      name: unit.lotteryWorksheet?.createdWorksheetName,
    },
    "lottery-worksheet",
  );
  parseSettingsStdout(unit.specialActivities?.settingsRun?.stdout, unitModules);
  return [...unitModules.byCmid.values()];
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
      if (!unitId) {
        continue;
      }
      const candidate = { ...unit, reportFile };
      const existing = unitById.get(unitId);
      if (!existing) {
        unitById.set(unitId, candidate);
        continue;
      }
      const candidateScore = collectUnitModules(candidate).length;
      const existingScore = collectUnitModules(existing).length;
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
  return unitById;
}

function loadProblems() {
  const problemsPath = path.join(AUDIT_DIR, "cmid-section-placement-problems-summary.json");
  const rows = readJson(problemsPath);
  return rows
    .filter((row) => row?.expectedSectionId)
    .filter((row) => UNIT_FILTER.size === 0 || UNIT_FILTER.has(String(row.unitId)));
}

function parseHtml(html, url) {
  return new JSDOM(html, { url }).window.document;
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
  if ((await page.locator("#password").count()) === 0) {
    await page.locator("#userName").press("Enter");
    await page.waitForTimeout(1_500);
  }
  const password = page.locator("#password");
  await password.click({ timeout: 60_000 });
  await password.evaluate((element) => element.removeAttribute("readonly")).catch(() => undefined);
  await password.fill(MOODLE_PASSWORD, { timeout: 60_000 });
  await page.locator("#password").press("Enter");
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
    await page.waitForLoadState("networkidle", { timeout: 120_000 }).catch(() => undefined);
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

function selectSection(document, sectionId) {
  return (
    document.querySelector(`li.section[data-id="${sectionId}"]`) ??
    document.querySelector(`li.section.sectionid-${sectionId}`) ??
    document.querySelector(`[data-for="section"][data-id="${sectionId}"]`)?.closest("li.section") ??
    document.querySelector(`[data-id="${sectionId}"]`)?.closest("li.section") ??
    null
  );
}

function extractSectionHeading(section) {
  return cleanText(
    section?.querySelector(".sectionname")?.textContent ??
      section?.querySelector("[data-for='section_title']")?.textContent ??
      section?.querySelector("h3, h4")?.textContent ??
      "",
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

function extractActivitiesFromDocument(document, pageUrl) {
  const activities = [];
  const sections = [];
  for (const section of Array.from(document.querySelectorAll("li.section, [data-for='section'][data-id]"))) {
    const sectionId = section.getAttribute("data-id") ?? section.className.match(/sectionid-(\d+)/u)?.[1] ?? "";
    if (!sectionId) {
      continue;
    }
    const sectionNumber = section.id?.match(/^section-(\d+)$/u)?.[1] ?? "";
    const heading = extractSectionHeading(section);
    sections.push({ sectionId, sectionNumber, heading });
    const seenInSection = new Set();
    for (const li of Array.from(section.querySelectorAll("li[id^='module-']"))) {
      const cmid = li.id.replace(/^module-/u, "");
      if (!cmid || seenInSection.has(cmid)) {
        continue;
      }
      seenInSection.add(cmid);
      const className = li.getAttribute("class") ?? "";
      const modType = className.match(/\bmodtype_([^\s]+)/u)?.[1]?.toLowerCase() ?? "";
      const href =
        li.querySelector("a[href*='/mod/'][href*='view.php?id=']")?.getAttribute("href") ??
        li.querySelector("a[href*='/mod/']")?.getAttribute("href") ??
        "";
      activities.push({
        cmid,
        sectionId,
        sectionNumber,
        sectionHeading: heading,
        index: seenInSection.size,
        modType,
        name: extractActivityName(li),
        viewUrl: href ? absoluteUrl(href, pageUrl) : "",
      });
    }
  }
  return { sections, activities };
}

async function fetchCurrentPlacement(context, sectionIds) {
  const sectionMap = new Map();
  const activityMap = new Map();
  for (const sectionId of sectionIds) {
    const page = await getHtml(context, topicUrl(sectionId, true), `section-${sectionId}`);
    const doc = parseHtml(page.body, page.url);
    const extracted = extractActivitiesFromDocument(doc, page.url);
    for (const section of extracted.sections) {
      sectionMap.set(section.sectionId, section);
    }
    for (const activity of extracted.activities) {
      activityMap.set(activity.cmid, activity);
    }
  }
  return { sectionMap, activityMap };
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

function findMoveHereToEnd(html, pageUrl, targetSectionId) {
  const doc = parseHtml(html, pageUrl);
  const section = selectSection(doc, targetSectionId);
  if (!section) {
    return "";
  }
  const links = Array.from(section.querySelectorAll("a.movehere[href], a[href*='movehere'], a[href*='moveto='], a[href*='movetosection=']"))
    .map((link) => link.getAttribute("href"))
    .filter(Boolean);
  const href = links.at(-1) ?? "";
  return href ? absoluteUrl(href, pageUrl) : "";
}

async function moveCmidToSection(context, cmid, targetSectionId, sesskey) {
  const startUrl = `${ORIGIN}/course/mod.php?sr=0&sesskey=${encodeURIComponent(sesskey)}&copy=${encodeURIComponent(cmid)}`;
  await getHtml(context, startUrl, `move-start-${cmid}`);
  const targetPage = await getHtml(context, topicUrl(targetSectionId, true), `move-target-${cmid}`);
  const moveHereUrl = findMoveHereToEnd(targetPage.body, targetPage.url, targetSectionId);
  if (!moveHereUrl) {
    throw new Error(`Could not find movehere target for cmid ${cmid} into section ${targetSectionId}`);
  }
  await getHtml(context, moveHereUrl, `move-apply-${cmid}`);
  return { cmid, targetSectionId, moveHereUrl: sanitizeUrlForReport(moveHereUrl) };
}

function buildRepairPlan(problems, unitById, activityMap) {
  const ownership = new Map();
  const units = [];
  for (const problem of problems) {
    const unitId = String(problem.unitId);
    const unit = unitById.get(unitId);
    if (!unit) {
      units.push({
        unitId,
        name: cleanText(problem.name),
        expectedSectionId: String(problem.expectedSectionId),
        error: "missing-batch-report-unit",
        modules: [],
        moves: [],
      });
      continue;
    }
    const modules = collectUnitModules(unit);
    for (const module of modules) {
      const existing = ownership.get(module.cmid);
      if (existing && existing !== unitId) {
        throw new Error(`cmid ${module.cmid} is owned by both ${existing} and ${unitId}`);
      }
      ownership.set(module.cmid, unitId);
    }
    const expectedSectionId = String(problem.expectedSectionId);
    const moves = modules
      .map((module) => {
        const current = activityMap.get(module.cmid);
        return {
          ...module,
          expectedSectionId,
          currentSectionId: current?.sectionId ?? "",
          currentSectionHeading: current?.sectionHeading ?? "",
          currentIndex: current?.index ?? null,
          currentName: current?.name ?? "",
          foundLive: Boolean(current),
          needsMove: Boolean(current?.sectionId && current.sectionId !== expectedSectionId),
        };
      })
      .filter((module) => module.needsMove);
    units.push({
      unitId,
      name: cleanText(problem.name ?? unit.unitName ?? unit.name),
      category: cleanText(problem.category ?? ""),
      reportFile: unit.reportFile,
      expectedSectionId,
      expectedWorksheetCount: problem.expectedCount,
      collectedModules: modules.length,
      moves,
      missingLive: modules.filter((module) => !activityMap.has(module.cmid)),
    });
  }
  const flatMoves = units.flatMap((unit) => unit.moves.map((move) => ({ ...move, unitId: unit.unitId, unitName: unit.name })));
  return { units, flatMoves };
}

async function verifyMoved(context, plan) {
  const sectionIds = new Set();
  for (const unit of plan.units) {
    if (unit.expectedSectionId) {
      sectionIds.add(unit.expectedSectionId);
    }
    for (const move of unit.moves ?? []) {
      if (move.currentSectionId) {
        sectionIds.add(move.currentSectionId);
      }
    }
  }
  const current = await fetchCurrentPlacement(context, sectionIds);
  const remaining = [];
  for (const move of plan.flatMoves) {
    const activity = current.activityMap.get(move.cmid);
    if (!activity || activity.sectionId !== move.expectedSectionId) {
      remaining.push({
        cmid: move.cmid,
        unitId: move.unitId,
        name: move.currentName || move.name,
        expectedSectionId: move.expectedSectionId,
        actualSectionId: activity?.sectionId ?? "",
        actualHeading: activity?.sectionHeading ?? "",
        foundLive: Boolean(activity),
      });
    }
  }
  return {
    checked: plan.flatMoves.length,
    remaining,
    ok: remaining.length === 0,
  };
}

async function main() {
  ensureDirectory(OUT_DIR);
  const problems = loadProblems();
  const unitById = loadReportUnits();
  const sourceSectionIds = new Set();
  for (const problem of problems) {
    sourceSectionIds.add(String(problem.expectedSectionId));
    for (const item of problem.otherSections ?? []) {
      const [sectionId] = String(item).split("|");
      if (sectionId) {
        sourceSectionIds.add(sectionId);
      }
    }
  }

  const context = await createRequestContextWithFreshAuth(topicUrl([...sourceSectionIds][0], true));

  try {
    const current = await fetchCurrentPlacement(context, sourceSectionIds);
    const plan = buildRepairPlan(problems, unitById, current.activityMap);
    if (LIMIT > 0) {
      plan.flatMoves = plan.flatMoves.slice(0, LIMIT);
      const keep = new Set(plan.flatMoves.map((move) => `${move.unitId}:${move.cmid}`));
      for (const unit of plan.units) {
        unit.moves = unit.moves.filter((move) => keep.has(`${unit.unitId}:${move.cmid}`));
      }
    }
    writeJson(path.join(OUT_DIR, APPLY ? "repair-plan-apply.json" : "repair-plan-dry-run.json"), plan);

    console.log(`${APPLY ? "APPLY" : "DRY_RUN"} plannedMoves=${plan.flatMoves.length}`);
    for (const unit of plan.units) {
      console.log(`${unit.unitId} ${unit.name}: moves=${unit.moves.length} collected=${unit.collectedModules}`);
    }

    const results = [];
    if (APPLY) {
      const sesskey = await ensureEditMode(context, [...sourceSectionIds][0]);
      if (!sesskey) {
        throw new Error("Could not extract Moodle sesskey");
      }
      let index = 0;
      for (const move of plan.flatMoves) {
        index += 1;
        console.log(`${index}/${plan.flatMoves.length} move ${move.cmid} ${move.currentSectionId} -> ${move.expectedSectionId}`);
        try {
          const moved = await moveCmidToSection(context, move.cmid, move.expectedSectionId, sesskey);
          results.push({ ...move, ok: true, moved });
        } catch (error) {
          results.push({ ...move, ok: false, error: error?.stack ?? String(error) });
          writeJson(path.join(OUT_DIR, "repair-results.partial.json"), results);
          throw error;
        }
      }
      writeJson(path.join(OUT_DIR, "repair-results.json"), results);
    }

    const verification = APPLY
      ? await verifyMoved(context, plan)
      : { checked: plan.flatMoves.length, remaining: plan.flatMoves, ok: plan.flatMoves.length === 0 };
    writeJson(path.join(OUT_DIR, APPLY ? "verification-after.json" : "verification-dry-run.json"), verification);
    console.log(`verification ok=${verification.ok} remaining=${verification.remaining.length}`);
  } finally {
    await context.dispose();
  }
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
