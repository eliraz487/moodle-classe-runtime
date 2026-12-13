import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { request } from "playwright";
import { JSDOM } from "jsdom";

const OUTPUT_DIR = path.resolve(
  process.env.GAAVA_MOVE_OUTPUT_DIR
    ?? "output/qa/live/gaava-dalia-ravikovitch-216133/move-survey-choice-activities",
);
const COURSE_URL = (
  process.env.GAAVA_COURSE_URL
  ?? "https://artzi.lms.education.gov.il/course/view.php?id=16829&sectionid=216133"
).trim();
const TARGET_SECTION_ID = (process.env.GAAVA_SECTION_ID ?? "216133").trim();
const SOURCE_REPORT_PATH = path.resolve(
  process.env.GAAVA_SOURCE_REPORT_PATH
    ?? "output/qa/live/gaava-dalia-ravikovitch-216133/sync-report.json",
);
const CHOICE_REPORT_PATH = path.resolve(
  process.env.GAAVA_SURVEY_CHOICE_REPORT_PATH
    ?? "output/qa/live/gaava-dalia-ravikovitch-216133/survey-choice-resync-report.json",
);
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function isSsoHtml(body) {
  return /name="SAMLResponse"/i.test(body) || /auth\/saml2\/sp\/saml2-acs/i.test(body);
}

function normalizeText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function cmidFromViewUrl(viewUrl) {
  try {
    return new URL(String(viewUrl)).searchParams.get("id")?.trim() ?? "";
  } catch {
    return "";
  }
}

function extractSesskey(html) {
  return html.match(/"sesskey":"([^"]+)"/)?.[1] ?? html.match(/sesskey=([^&"']+)/)?.[1] ?? "";
}

function buildChoiceMovePairs(sourceReport, choiceReport) {
  const oldSurveyBySourceItemId = new Map();

  for (const lesson of sourceReport.lessons ?? []) {
    for (const activity of lesson.createdExternalActivities ?? []) {
      if (activity?.activityKind !== "survey" && activity?.activityType !== "forum") {
        continue;
      }

      const sourceItemId = String(activity?.sourceItemId ?? "").trim();
      const oldCmid = cmidFromViewUrl(activity?.viewUrl);
      if (!sourceItemId || !oldCmid) {
        continue;
      }

      oldSurveyBySourceItemId.set(sourceItemId, {
        oldCmid,
        oldUrl: activity.viewUrl,
        oldType: activity.activityType ?? "forum",
      });
    }
  }

  const pairs = [];
  for (const target of choiceReport.targets ?? []) {
    for (const replacement of target.externalPlaceholderReplacements ?? []) {
      const sourceItemId = String(replacement?.sourceItemId ?? "").trim();
      const choiceCmid = cmidFromViewUrl(replacement?.viewUrl);
      if (!sourceItemId || !choiceCmid || !String(replacement?.viewUrl ?? "").includes("/mod/choice/")) {
        continue;
      }

      const oldSurvey = oldSurveyBySourceItemId.get(sourceItemId);
      if (!oldSurvey?.oldCmid) {
        continue;
      }

      pairs.push({
        sourceItemId,
        lessonId: target.lessonId,
        lessonName: target.lessonName,
        choiceCmid,
        choiceUrl: replacement.viewUrl,
        oldCmid: oldSurvey.oldCmid,
        oldUrl: oldSurvey.oldUrl,
      });
    }
  }

  return pairs;
}

function parseTopicItems(html, pageUrl, includeMoveTargets = false) {
  const doc = new JSDOM(html, { url: pageUrl }).window.document;
  const section = doc.querySelector(`li.section[data-id="${TARGET_SECTION_ID}"]`);
  const list = section?.querySelector(":scope ul.section");
  const items = [];
  let currentMoveUrl = "";

  for (const child of Array.from(list?.children ?? [])) {
    if (child.matches("li.movehere")) {
      const link = child.querySelector("a.movehere[href]");
      currentMoveUrl = link ? new URL(link.href, pageUrl).toString() : "";
      continue;
    }

    if (!child.matches("li[id^='module-']")) {
      continue;
    }

    const cmid = child.id.match(/^module-(\d+)$/)?.[1] ?? child.getAttribute("data-id")?.trim() ?? "";
    const modtype = Array.from(child.classList).find((className) => className.startsWith("modtype_")) ?? "";
    const name =
      child.querySelector(".activity-item")?.getAttribute("data-activityname")
      ?? child.querySelector("[data-for='cm_name'], .activityname")?.textContent
      ?? "";

    items.push({
      cmid,
      modtype,
      name: normalizeText(name),
      moveUrlBefore: includeMoveTargets ? currentMoveUrl : "",
    });
    currentMoveUrl = "";
  }

  return items;
}

async function getHtmlPage(context, url, fileName) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  if (fileName) {
    writeText(path.join(OUTPUT_DIR, fileName), body);
  }
  if (!response.ok()) {
    throw new Error(`HTTP ${response.status()} ${url}: ${body.slice(0, 500)}`);
  }
  if (isSsoHtml(body)) {
    throw new Error("Moodle storage state is not authenticated; got redirected to SAML login.");
  }
  return {
    body,
    url: response.url(),
  };
}

async function main() {
  ensureDirectory(OUTPUT_DIR);

  const sourceReport = readJson(SOURCE_REPORT_PATH);
  const choiceReport = readJson(CHOICE_REPORT_PATH);
  const pairs = buildChoiceMovePairs(sourceReport, choiceReport);
  if (!pairs.length) {
    throw new Error("No choice/forum replacement pairs were found.");
  }

  const context = await request.newContext({
    storageState: STORAGE_STATE_PATH,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: {
      "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
    },
  });

  const report = {
    courseUrl: COURSE_URL,
    targetSectionId: TARGET_SECTION_ID,
    pairs,
    moved: [],
    beforeItems: [],
    afterItems: [],
  };

  try {
    const beforePage = await getHtmlPage(context, COURSE_URL, "course-before-move.html");
    report.beforeItems = parseTopicItems(beforePage.body, beforePage.url);
    const sesskey = extractSesskey(beforePage.body);
    if (!sesskey) {
      throw new Error("Could not extract Moodle sesskey from course page.");
    }

    for (const pair of pairs) {
      await getHtmlPage(
        context,
        `https://artzi.lms.education.gov.il/course/mod.php?sr=0&sesskey=${encodeURIComponent(sesskey)}&copy=${encodeURIComponent(pair.choiceCmid)}`,
        `move-enter-choice-${pair.choiceCmid}.html`,
      );

      const moveTargetsPage = await getHtmlPage(
        context,
        COURSE_URL,
        `move-targets-choice-${pair.choiceCmid}.html`,
      );
      const moveItems = parseTopicItems(moveTargetsPage.body, moveTargetsPage.url, true);
      const oldForumItem = moveItems.find((item) => item.cmid === pair.oldCmid);
      if (!oldForumItem?.moveUrlBefore) {
        throw new Error(`Could not find move target before old forum cmid ${pair.oldCmid}`);
      }

      const applyPage = await getHtmlPage(
        context,
        oldForumItem.moveUrlBefore,
        `move-apply-choice-${pair.choiceCmid}-before-${pair.oldCmid}.html`,
      );
      report.moved.push({
        ...pair,
        destinationCmid: pair.oldCmid,
        destinationName: oldForumItem.name,
        responseUrl: applyPage.url,
      });
    }

    const afterPage = await getHtmlPage(context, COURSE_URL, "course-after-move.html");
    report.afterItems = parseTopicItems(afterPage.body, afterPage.url);
  } finally {
    await context.dispose();
  }

  writeJson(path.join(OUTPUT_DIR, "report.json"), report);
  console.log(JSON.stringify({
    movedCount: report.moved.length,
    moved: report.moved.map((entry) => ({
      lessonName: entry.lessonName,
      choiceCmid: entry.choiceCmid,
      beforeOldForumCmid: entry.oldCmid,
    })),
    reportPath: path.join(OUTPUT_DIR, "report.json"),
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
