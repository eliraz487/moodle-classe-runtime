import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { request } from "playwright";
import { JSDOM } from "jsdom";

const ORIGIN = "https://artzi.lms.education.gov.il";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_SHARING_COPY_OUTPUT_DIR
    ?? `output/qa/live/clone-moodle-modules-via-sharing-cart-${new Date().toISOString().slice(0, 10)}`,
);
const SOURCE_COURSE_ID = String(process.env.SOURCE_COURSE_ID ?? "16789").trim();
const TARGET_COURSE_ID = String(process.env.TARGET_COURSE_ID ?? "16861").trim();
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const POLL_MS = Math.max(2_000, Number.parseInt(process.env.MOODLE_SHARING_COPY_POLL_MS ?? "10000", 10) || 10_000);
const MAX_POLLS = Math.max(3, Number.parseInt(process.env.MOODLE_SHARING_COPY_MAX_POLLS ?? "24", 10) || 24);

const DEFAULT_PAIRS = [
  { sourceSectionId: "216032", targetSectionId: "217090" },
  { sourceSectionId: "216033", targetSectionId: "217086" },
  { sourceSectionId: "216035", targetSectionId: "217087" },
  { sourceSectionId: "216036", targetSectionId: "217088" },
];

const PAIRS = process.env.MOODLE_SHARING_COPY_PAIRS
  ? JSON.parse(process.env.MOODLE_SHARING_COPY_PAIRS)
  : DEFAULT_PAIRS;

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

function parseHtmlDocument(html, url) {
  return new JSDOM(html, { url }).window.document;
}

function extractSesskey(html) {
  return (
    html.match(/"sesskey":"([^"]+)"/u)?.[1]
    ?? html.match(/[?&]sesskey=([A-Za-z0-9]+)/u)?.[1]
    ?? html.match(/name="sesskey" value="([^"]+)"/u)?.[1]
    ?? ""
  );
}

function extractContextId(html) {
  return (
    html.match(/"contextid":(\d+)/u)?.[1]
    ?? html.match(/data-contextid="(\d+)"/u)?.[1]
    ?? html.match(/data-context="(\d+)"/u)?.[1]
    ?? ""
  );
}

function selectSection(document, sectionId) {
  return (
    document.querySelector(`[data-for="section"][data-id="${sectionId}"]`)
    ?? document.querySelector(`li.section[data-id="${sectionId}"]`)
    ?? document.querySelector(`.sectionid-${sectionId}`)
    ?? document.querySelector("[data-for='section']")
    ?? document
  );
}

function extractActivities(html, sectionId) {
  const document = parseHtmlDocument(html, ORIGIN).window?.document ?? parseHtmlDocument(html, ORIGIN);
  const section = selectSection(document, sectionId);
  const seen = new Set();
  return Array.from(section.querySelectorAll("li[id^='module-'], li.activity-wrapper[id^='module-']"))
    .map((node, index) => {
      const cmid = node.id.replace(/^module-/u, "");
      if (!cmid || seen.has(cmid)) {
        return null;
      }
      seen.add(cmid);
      const className = node.getAttribute("class") ?? "";
      return {
        cmid,
        index: index + 1,
        modType: className.match(/\bmodtype_([^\s]+)/u)?.[1]?.toLowerCase() ?? "",
        name: cleanText(
          node.querySelector("[data-activityname]")?.getAttribute("data-activityname")
            ?? node.querySelector(".instancename")?.textContent
            ?? node.querySelector(".activityname")?.textContent
            ?? "",
        ),
      };
    })
    .filter(Boolean);
}

function courseSectionUrl(courseId, sectionId, edit = true) {
  const editParam = edit ? "&notifyeditingon=1" : "";
  return `${ORIGIN}/course/view.php?id=${encodeURIComponent(courseId)}&sectionid=${encodeURIComponent(sectionId)}${editParam}`;
}

async function getHtmlPage(context, url, fileName = "") {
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
  if (/name=["']SAMLResponse["']|auth\/saml2\/sp\/saml2-acs|lgn\.edu\.gov\.il\/nidp/iu.test(body)) {
    throw new Error(`Moodle storage state is not authenticated for ${url}`);
  }
  return { body, url: response.url() };
}

async function ajax(context, sesskey, methodName, args, label) {
  const response = await context.post(
    `${ORIGIN}/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=${encodeURIComponent(methodName)}`,
    {
      failOnStatusCode: false,
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      data: JSON.stringify([{ index: 0, methodname: methodName, args }]),
    },
  );
  const text = await response.text();
  if (label) {
    writeText(path.join(OUTPUT_DIR, "ajax", `${label}.json`), text);
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`AJAX ${methodName} did not return JSON: ${text.slice(0, 500)}`);
  }
  if (!response.ok() || payload?.[0]?.error) {
    throw new Error(`AJAX ${methodName} failed: ${JSON.stringify(payload).slice(0, 1000)}`);
  }
  return payload[0]?.data;
}

async function delay(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchActivities(context, courseId, sectionId, fileName = "") {
  const page = await getHtmlPage(context, courseSectionUrl(courseId, sectionId, true), fileName);
  return extractActivities(page.body, sectionId);
}

async function waitForRestoreForm(context, sesskey, contextId, itemId, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_POLLS; attempt += 1) {
    try {
      await ajax(
        context,
        sesskey,
        "core_get_fragment",
        {
          component: "block_sharing_cart",
          callback: "item_restore_form",
          contextid: contextId,
          args: [{ name: "item_id", value: itemId }],
        },
        `${label}-restore-form-${attempt}`,
      );
      return;
    } catch (error) {
      lastError = error;
      await delay(POLL_MS);
    }
  }
  throw lastError ?? new Error(`Restore form was not ready for item ${itemId}`);
}

function extractQueueTasks(html, sectionId) {
  return Array.from(html.matchAll(/queue-item[^>]*data-id="(\d+)"[^>]*data-to-section-id="(\d+)"/giu))
    .map((match) => ({ taskId: match[1], sectionId: match[2] }))
    .filter((task) => String(task.sectionId) === String(sectionId));
}

async function runPendingRestoreTasks(context, sesskey, contextId, sectionId, label) {
  const fragment = await ajax(
    context,
    sesskey,
    "core_get_fragment",
    {
      component: "block_sharing_cart",
      callback: "item_queue",
      contextid: contextId,
      args: [],
    },
    `${label}-queue`,
  );
  const tasks = extractQueueTasks(fragment?.html ?? "", sectionId);
  for (const task of tasks) {
    await ajax(
      context,
      sesskey,
      "block_sharing_cart_run_task_now",
      { task_id: String(task.taskId) },
      `${label}-run-restore-task-${task.taskId}`,
    );
  }
  return tasks;
}

async function waitForTargetGrowth(context, sesskey, contextId, sectionId, previousIds, label) {
  for (let attempt = 1; attempt <= MAX_POLLS; attempt += 1) {
    await runPendingRestoreTasks(context, sesskey, contextId, sectionId, `${label}-poll-${attempt}`);
    await delay(POLL_MS);
    const activities = await fetchActivities(context, TARGET_COURSE_ID, sectionId);
    const created = activities.filter((activity) => !previousIds.has(activity.cmid));
    if (created.length > 0) {
      return { activities, created };
    }
  }
  throw new Error(`Timed out waiting for copied module in target section ${sectionId}`);
}

async function copyActivity(context, sesskey, contextId, sourceActivity, targetSectionId, pairLabel) {
  const label = `${pairLabel}-${sourceActivity.index}-${sourceActivity.cmid}`;
  const backupItem = await ajax(
    context,
    sesskey,
    "block_sharing_cart_backup_course_module_into_sharing_cart",
    {
      course_module_id: String(sourceActivity.cmid),
      settings: { users: false, anonymize: false },
    },
    `${label}-backup`,
  );
  if (!backupItem?.id) {
    throw new Error(`Backup did not return sharing cart item id for cmid ${sourceActivity.cmid}`);
  }
  if (backupItem.task_id) {
    await ajax(
      context,
      sesskey,
      "block_sharing_cart_run_task_now",
      { task_id: String(backupItem.task_id) },
      `${label}-run-backup-task-${backupItem.task_id}`,
    );
  }
  await waitForRestoreForm(context, sesskey, contextId, backupItem.id, label);

  const before = await fetchActivities(context, TARGET_COURSE_ID, targetSectionId);
  const beforeIds = new Set(before.map((activity) => activity.cmid));
  await ajax(
    context,
    sesskey,
    "block_sharing_cart_restore_item_from_sharing_cart_into_section",
    {
      item_id: backupItem.id,
      section_id: String(targetSectionId),
      course_modules_to_include: [String(sourceActivity.cmid)],
    },
    `${label}-restore`,
  );
  const result = await waitForTargetGrowth(context, sesskey, contextId, targetSectionId, beforeIds, label);

  await ajax(
    context,
    sesskey,
    "block_sharing_cart_delete_item_from_sharing_cart",
    { item_id: backupItem.id },
    `${label}-delete-sharing-item`,
  ).catch(() => null);

  return {
    source: sourceActivity,
    created: result.created,
  };
}

async function main() {
  ensureDirectory(OUTPUT_DIR);
  const storageState = JSON.parse(fs.readFileSync(STORAGE_STATE_PATH, "utf8"));
  const context = await request.newContext({
    storageState,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: {
      "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
    },
  });

  const report = [];
  try {
    const targetPage = await getHtmlPage(context, courseSectionUrl(TARGET_COURSE_ID, PAIRS[0].targetSectionId, true));
    const sesskey = extractSesskey(targetPage.body);
    const contextId = extractContextId(targetPage.body);
    if (!sesskey || !contextId) {
      throw new Error("Could not extract Moodle sesskey/context id from target course page");
    }

    for (const [pairIndex, pair] of PAIRS.entries()) {
      const pairLabel = `${pairIndex + 1}-${pair.sourceSectionId}-to-${pair.targetSectionId}`;
      const sourceActivities = await fetchActivities(
        context,
        SOURCE_COURSE_ID,
        pair.sourceSectionId,
        `${pairLabel}-source.html`,
      );
      const targetBefore = await fetchActivities(
        context,
        TARGET_COURSE_ID,
        pair.targetSectionId,
        `${pairLabel}-target-before.html`,
      );
      const pairReport = {
        ...pair,
        sourceCount: sourceActivities.length,
        targetBeforeCount: targetBefore.length,
        copied: [],
      };
      console.log(`[pair] ${pair.sourceSectionId} -> ${pair.targetSectionId}: ${sourceActivities.length} modules`);
      for (const sourceActivity of sourceActivities) {
        console.log(`  [copy] ${sourceActivity.index}/${sourceActivities.length} ${sourceActivity.cmid} ${sourceActivity.modType} ${sourceActivity.name}`);
        const copyResult = await copyActivity(context, sesskey, contextId, sourceActivity, pair.targetSectionId, pairLabel);
        pairReport.copied.push(copyResult);
      }
      const targetAfter = await fetchActivities(
        context,
        TARGET_COURSE_ID,
        pair.targetSectionId,
        `${pairLabel}-target-after.html`,
      );
      pairReport.targetAfterCount = targetAfter.length;
      pairReport.targetAfter = targetAfter;
      report.push(pairReport);
      writeJson(path.join(OUTPUT_DIR, "report.partial.json"), report);
    }
  } finally {
    await context.dispose();
  }

  writeJson(path.join(OUTPUT_DIR, "report.json"), report);
  console.log(JSON.stringify({
    pairCount: report.length,
    copiedCount: report.reduce((sum, pair) => sum + pair.copied.length, 0),
    targets: report.map((pair) => ({
      sourceSectionId: pair.sourceSectionId,
      targetSectionId: pair.targetSectionId,
      sourceCount: pair.sourceCount,
      targetAfterCount: pair.targetAfterCount,
    })),
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
