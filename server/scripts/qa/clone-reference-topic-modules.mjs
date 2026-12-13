import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { chromium, request } from "playwright";
import { JSDOM } from "jsdom";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

dotenv.config({ path: path.resolve(".env"), quiet: true });
dotenv.config({ path: path.resolve("server", ".env"), quiet: true });
dotenv.config({ path: path.resolve(SCRIPT_DIR, "..", "..", ".env"), quiet: true });
dotenv.config({ path: path.resolve(SCRIPT_DIR, "..", "..", "..", "..", "New folder", "server", ".env"), quiet: true });

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = String(process.env.COURSE_ID ?? "").trim();
const SOURCE_COURSE_ID = String(process.env.SOURCE_COURSE_ID ?? COURSE_ID).trim();
const TARGET_COURSE_ID = String(process.env.TARGET_COURSE_ID ?? COURSE_ID).trim();
const SOURCE_SECTION_ID = String(process.env.SOURCE_SECTION_ID ?? "").trim();
const TARGET_SECTION_ID = String(process.env.TARGET_SECTION_ID ?? "").trim();
const TARGET_SECTION_NUMBER = String(process.env.TARGET_SECTION_NUMBER ?? "").trim();
const MODULE_TYPES = new Set(
  String(process.env.MODULE_TYPES ?? "hvp")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/clone-reference-topic-modules",
);
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS =
  String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() === "true";
const DRY_RUN = process.env.DRY_RUN === "1";

class MoodleAuthRequiredError extends Error {
  constructor(url) {
    super(`Moodle session is not authenticated for ${url}`);
    this.name = "MoodleAuthRequiredError";
  }
}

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

function cleanText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function htmlDecode(value) {
  const dom = new JSDOM(`<!doctype html><textarea>${value}</textarea>`);
  return dom.window.document.querySelector("textarea")?.value ?? value;
}

function normalizeMoodleActionHref(value) {
  return String(value ?? "")
    .replace(/\u00a9=(\d+)/gu, "&copy=$1")
    .replace(/&amp;/giu, "&");
}

function normalizeComparableName(value) {
  return cleanText(value)
    .replace(/\s*(?:דפי עבודה|ספר|תוכן אינטראקטיבי H5P)\s*$/u, "")
    .trim();
}

function isGeneratedCopyActivityName(value) {
  return /\(\s*העתק\s*\)/u.test(cleanText(value));
}

function cssEscape(value) {
  return String(value ?? "").replace(/["\\]/gu, "\\$&");
}

function orderKey(activity) {
  return `${activity.modType}|${normalizeComparableName(activity.name)}`;
}

function topicUrl(courseId, sectionId, edit = false) {
  const suffix = edit ? "&notifyeditingon=1" : "";
  return `${ORIGIN}/course/view.php?id=${encodeURIComponent(courseId)}&sectionid=${encodeURIComponent(sectionId)}${suffix}`;
}

function sourceTopicUrl(edit = false) {
  return topicUrl(SOURCE_COURSE_ID, SOURCE_SECTION_ID, edit);
}

function targetTopicUrl(edit = false) {
  return topicUrl(TARGET_COURSE_ID, TARGET_SECTION_ID, edit);
}

function selectSection(document, sectionId, sectionNumber = "") {
  return (
    document.querySelector(`[data-for="section"][data-id="${sectionId}"]`)
    ?? document.querySelector(`.sectionid-${sectionId}`)
    ?? document.querySelector(`li.section[data-id="${sectionId}"]`)
    ?? (sectionNumber
      ? document.querySelector(`#section-${cssEscape(sectionNumber)}`)
        ?? document.querySelector(`li.section[data-sectionid="${sectionNumber}"]`)
      : null)
    ?? document
  );
}

function extractActivities(html, sectionId, sectionNumber = "") {
  const dom = new JSDOM(html, { url: ORIGIN });
  const { document } = dom.window;
  const section = selectSection(document, sectionId, sectionNumber);
  const seen = new Set();
  return Array.from(section.querySelectorAll("li[id^='module-'], li.activity-wrapper[id^='module-']"))
    .map((node, index) => {
      const cmid = node.id.replace(/^module-/u, "");
      if (!cmid || seen.has(cmid)) {
        return null;
      }
      seen.add(cmid);
      const className = node.getAttribute("class") ?? "";
      const modType = className.match(/\bmodtype_([^\s]+)/u)?.[1]?.toLowerCase() ?? "";
      const name =
        node.querySelector("[data-activityname]")?.getAttribute("data-activityname")
        ?? node.querySelector(".instancename")?.textContent
        ?? node.querySelector(".activityname")?.textContent
        ?? "";
      const viewUrl = node.querySelector("a[href*='/mod/'][href*='view.php?id=']")?.href ?? "";
      return {
        cmid,
        index: index + 1,
        modType,
        name: cleanText(name),
        viewUrl,
      };
    })
    .filter(Boolean);
}

function findMoveCopyLink(html, sectionId, sectionNumber, cmid, courseId = TARGET_COURSE_ID) {
  const dom = new JSDOM(html, { url: topicUrl(courseId, sectionId, true) });
  const section = selectSection(dom.window.document, sectionId, sectionNumber);
  const node = section.querySelector(`li#module-${cmid}`);
  const href =
    node?.querySelector(`a.editing_movecm[href*='copy=${cmid}'], a[data-action='moveCm'][href*='copy=${cmid}'], a[href*='copy=${cmid}']`)?.href
    ?? "";
  if (!href) {
    throw new Error(`Could not find Moodle copy link for cmid ${cmid}`);
  }
  return new URL(normalizeMoodleActionHref(htmlDecode(href)), ORIGIN).toString();
}

function findDuplicateLink(html, sectionId, sectionNumber, cmid, courseId = TARGET_COURSE_ID) {
  const dom = new JSDOM(html, { url: topicUrl(courseId, sectionId, true) });
  const section = selectSection(dom.window.document, sectionId, sectionNumber);
  const node = section.querySelector(`li#module-${cmid}`);
  const href =
    node?.querySelector(`a.editing_duplicate[href*='duplicate=${cmid}'], a[data-action='cmDuplicate'][href*='duplicate=${cmid}'], a[href*='duplicate=${cmid}']`)?.href
    ?? "";
  if (!href) {
    throw new Error(`Could not find Moodle duplicate link for cmid ${cmid}`);
  }
  return new URL(normalizeMoodleActionHref(htmlDecode(href)), ORIGIN).toString();
}

function findMoveHereInTarget(html, beforeCmid = "") {
  const dom = new JSDOM(html, { url: targetTopicUrl(true) });
  const section = selectSection(dom.window.document, TARGET_SECTION_ID, TARGET_SECTION_NUMBER);
  const sectionHtml = section.outerHTML ?? html;
  if (beforeCmid) {
    const marker = `id="module-${beforeCmid}"`;
    const targetIndex = sectionHtml.indexOf(marker);
    if (targetIndex < 0) {
      throw new Error(`Could not find target cmid ${beforeCmid} while placing cloned module`);
    }
    const beforeSlice = sectionHtml.slice(Math.max(0, targetIndex - 50_000), targetIndex);
    const links = Array.from(beforeSlice.matchAll(/href="([^"]*(?:movehere|moveto=)[^"]*)"/giu));
    const href = links.at(-1)?.[1];
    if (!href) {
      throw new Error(`Could not find movehere before cmid ${beforeCmid}`);
    }
    return new URL(htmlDecode(href), ORIGIN).toString();
  }

  const links = Array.from(sectionHtml.matchAll(/href="([^"]*(?:movehere|moveto=)[^"]*)"/giu));
  const href = links.at(-1)?.[1];
  if (!href) {
    throw new Error("Could not find final movehere link in target section");
  }
  return new URL(htmlDecode(href), ORIGIN).toString();
}

function extractSesskey(html) {
  return (
    html.match(/"sesskey":"([^"]+)"/u)?.[1]
    ?? html.match(/[?&]sesskey=([A-Za-z0-9]+)/u)?.[1]
    ?? ""
  );
}

function isAuthRedirectHtml(html) {
  return /name=["']SAMLResponse["']/iu.test(html)
    || /auth\/saml2\/sp\/saml2-acs/iu.test(html)
    || /\/nidp\/saml2\/sso/iu.test(html)
    || /EduCombinedAuthUidPwd/iu.test(html);
}

function isSsoOrLoginUrl(url) {
  return /lgn\.edu\.gov\.il\/nidp|\/nidp\/saml2\/sso/iu.test(String(url ?? ""));
}

function hasAutomatedMoodleCredentials() {
  return Boolean(MOODLE_USERNAME && MOODLE_PASSWORD);
}

async function loginIfNeeded(page) {
  if (!isSsoOrLoginUrl(page.url())) {
    const hasUsername = (await page.locator("#userName").count()) > 0;
    const hasPassword = (await page.locator("#password").count()) > 0;
    if (!hasUsername || !hasPassword) {
      return;
    }
  }

  if (!hasAutomatedMoodleCredentials()) {
    throw new MoodleAuthRequiredError(page.url());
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
  await page.waitForTimeout(1200);
}

async function refreshStorageState(authCheckUrl) {
  if (!hasAutomatedMoodleCredentials()) {
    throw new MoodleAuthRequiredError(authCheckUrl);
  }

  const browser = await chromium.launch({ headless: MOODLE_HEADLESS });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: fs.existsSync(STORAGE_STATE_PATH) ? STORAGE_STATE_PATH : undefined,
    });
    try {
      const page = await context.newPage();
      await page.goto(authCheckUrl, { waitUntil: "domcontentloaded", timeout: 120_000 });
      await loginIfNeeded(page);
      await page.goto(authCheckUrl, { waitUntil: "domcontentloaded", timeout: 120_000 });
      await loginIfNeeded(page);
      const html = await page.content();
      if (isSsoOrLoginUrl(page.url()) || isAuthRedirectHtml(html)) {
        throw new MoodleAuthRequiredError(authCheckUrl);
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

async function openRequestContext() {
  const storageState = fs.existsSync(STORAGE_STATE_PATH)
    ? JSON.parse(fs.readFileSync(STORAGE_STATE_PATH, "utf8"))
    : undefined;
  return request.newContext({
    ignoreHTTPSErrors: true,
    storageState,
  });
}

async function fetchHtml(context, url, fileName) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: 120_000,
  });
  const body = await response.text();
  writeText(path.join(OUT_DIR, "html", fileName), body);
  if (!response.ok()) {
    throw new Error(`HTTP ${response.status()} for ${url}`);
  }
  if (isAuthRedirectHtml(body)) {
    throw new MoodleAuthRequiredError(url);
  }
  return body;
}

async function renameActivity(context, sesskey, cmid, name) {
  if (!sesskey) {
    throw new Error(`Missing sesskey; cannot rename cloned module ${cmid}`);
  }
  if (DRY_RUN) {
    return { cmid, dryRun: true, name };
  }

  const response = await context.post(
    `${ORIGIN}/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=core_update_inplace_editable`,
    {
      data: [
        {
          index: 0,
          methodname: "core_update_inplace_editable",
          args: {
            component: "core_course",
            itemtype: "activityname",
            itemid: cmid,
            value: name,
          },
        },
      ],
      headers: {
        "Content-Type": "application/json",
      },
      timeout: 120_000,
    },
  );
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`Activity rename failed for ${cmid}: HTTP ${response.status()} ${body.slice(0, 300)}`);
  }
  let json = null;
  try {
    json = JSON.parse(body);
  } catch {
    json = body;
  }
  if (json?.[0]?.error) {
    throw new Error(`Activity rename failed for ${cmid}: ${JSON.stringify(json[0])}`);
  }
  return { cmid, name, result: json };
}

function findNextExistingTargetCmid(sourceActivities, targetActivities, sourceIndex) {
  const targetByKey = new Map(targetActivities.map((activity) => [orderKey(activity), activity]));
  for (let index = sourceIndex + 1; index < sourceActivities.length; index += 1) {
    const match = targetByKey.get(orderKey(sourceActivities[index]));
    if (match) {
      return match.cmid;
    }
  }
  return "";
}

function findNewActivity(beforeActivities, afterActivities, sourceActivity) {
  const beforeCmids = new Set(beforeActivities.map((activity) => activity.cmid));
  const candidates = afterActivities.filter(
    (activity) => !beforeCmids.has(activity.cmid) && activity.modType === sourceActivity.modType,
  );
  if (candidates.length === 0) {
    return null;
  }
  const exact = candidates.find(
    (activity) => normalizeComparableName(activity.name) === normalizeComparableName(sourceActivity.name),
  );
  return exact ?? candidates.at(-1);
}

function findDuplicatedActivity(beforeActivities, afterActivities, sourceActivity) {
  return findNewActivity(beforeActivities, afterActivities, sourceActivity);
}

async function runClone(context, report) {
  const sourceHtml = await fetchHtml(context, sourceTopicUrl(true), "source-edit.html");
  let targetHtml = await fetchHtml(context, targetTopicUrl(true), "target-edit-before.html");
  const sourceActivities = extractActivities(sourceHtml, SOURCE_SECTION_ID);
  const cloneSourceActivities = sourceActivities.filter(
    (activity) => MODULE_TYPES.has(activity.modType) && !isGeneratedCopyActivityName(activity.name),
  );
  let targetActivities = extractActivities(targetHtml, TARGET_SECTION_ID, TARGET_SECTION_NUMBER);
  const targetKeys = () => new Set(targetActivities.map(orderKey));
  const sesskey = extractSesskey(targetHtml) || extractSesskey(sourceHtml);

  for (const [sourceIndex, sourceActivity] of cloneSourceActivities.entries()) {
    if (targetKeys().has(orderKey(sourceActivity))) {
      report.skipped.push({
        reason: "already-exists",
        source: sourceActivity,
      });
      continue;
    }

    const beforeCmid = findNextExistingTargetCmid(sourceActivities, targetActivities, sourceIndex);
    const beforeTargetActivities = targetActivities;
    const duplicateLink = findDuplicateLink(sourceHtml, SOURCE_SECTION_ID, "", sourceActivity.cmid, SOURCE_COURSE_ID);
    const cloneRecord = {
      beforeCmid,
      duplicateLink,
      source: sourceActivity,
    };

    if (!DRY_RUN) {
      await fetchHtml(context, duplicateLink, `duplicate-${sourceActivity.cmid}.html`);
      const sourceAfterDuplicateHtml = await fetchHtml(
        context,
        sourceTopicUrl(true),
        `source-edit-after-duplicate-${sourceActivity.cmid}.html`,
      );
      const sourceAfterDuplicateActivities = extractActivities(sourceAfterDuplicateHtml, SOURCE_SECTION_ID);
      const duplicatedActivity = findDuplicatedActivity(
        sourceActivities,
        sourceAfterDuplicateActivities,
        sourceActivity,
      );
      if (!duplicatedActivity) {
        throw new Error(`Could not find duplicated module for cmid ${sourceActivity.cmid}`);
      }
      cloneRecord.duplicated = duplicatedActivity;

      const copyLink = findMoveCopyLink(sourceAfterDuplicateHtml, SOURCE_SECTION_ID, "", duplicatedActivity.cmid, SOURCE_COURSE_ID);
      cloneRecord.copyLink = copyLink;
      await fetchHtml(context, copyLink, `copy-start-${sourceActivity.cmid}-${duplicatedActivity.cmid}.html`);
      const moveHtml = await fetchHtml(context, targetTopicUrl(true), `move-target-${sourceActivity.cmid}.html`);
      const moveHere = findMoveHereInTarget(moveHtml, beforeCmid);
      cloneRecord.moveHere = moveHere;
      await fetchHtml(context, moveHere, `copy-finish-${sourceActivity.cmid}.html`);
    }

    targetHtml = await fetchHtml(context, targetTopicUrl(true), `target-edit-after-${sourceActivity.cmid}.html`);
    targetActivities = extractActivities(targetHtml, TARGET_SECTION_ID, TARGET_SECTION_NUMBER);
    const newActivity = DRY_RUN ? null : findNewActivity(beforeTargetActivities, targetActivities, sourceActivity);
    cloneRecord.created = newActivity;
    if (newActivity) {
      cloneRecord.rename = await renameActivity(context, sesskey, newActivity.cmid, sourceActivity.name);
      targetHtml = await fetchHtml(context, targetTopicUrl(true), `target-edit-renamed-${sourceActivity.cmid}.html`);
      targetActivities = extractActivities(targetHtml, TARGET_SECTION_ID, TARGET_SECTION_NUMBER);
    }

    report.cloned.push(cloneRecord);
    writeJson(path.join(OUT_DIR, "progress.json"), report);
  }

  report.finalActivities = targetActivities;
  report.endedAt = new Date().toISOString();
  writeJson(path.join(OUT_DIR, "summary.json"), report);
  console.log(JSON.stringify({
    cloned: report.cloned.length,
    skipped: report.skipped.length,
    targetSectionId: TARGET_SECTION_ID,
  }, null, 2));
}

async function main() {
  if (!SOURCE_COURSE_ID || !TARGET_COURSE_ID || !SOURCE_SECTION_ID || !TARGET_SECTION_ID) {
    throw new Error("SOURCE_COURSE_ID/TARGET_COURSE_ID (or COURSE_ID), SOURCE_SECTION_ID and TARGET_SECTION_ID are required");
  }
  ensureDirectory(OUT_DIR);
  const report = {
    cloned: [],
    courseId: COURSE_ID || TARGET_COURSE_ID,
    dryRun: DRY_RUN,
    generatedAt: new Date().toISOString(),
    moduleTypes: Array.from(MODULE_TYPES),
    skipped: [],
    sourceSectionId: SOURCE_SECTION_ID,
    sourceCourseId: SOURCE_COURSE_ID,
    targetSectionId: TARGET_SECTION_ID,
    targetCourseId: TARGET_COURSE_ID,
    targetSectionNumber: TARGET_SECTION_NUMBER,
  };
  let context = await openRequestContext();

  try {
    try {
      await runClone(context, report);
    } catch (error) {
      if (!(error instanceof MoodleAuthRequiredError)) {
        throw error;
      }
      await context.dispose();
      report.authRefreshed = true;
      await refreshStorageState(targetTopicUrl(true));
      context = await openRequestContext();
      await runClone(context, report);
    }
  } finally {
    await context.dispose();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
