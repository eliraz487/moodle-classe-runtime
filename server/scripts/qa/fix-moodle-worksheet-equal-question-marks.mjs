import "dotenv/config";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { JSDOM } from "jsdom";
import { chromium, request } from "playwright";

const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const MOODLE_USERNAME = (process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = (process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS =
  String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() === "true";
const MARK_FIX_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.MOODLE_MARK_FIX_CONCURRENCY ?? "1", 10) || 1,
);

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const part = argv[i];
    if (!part.startsWith("--")) {
      continue;
    }
    const key = part.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = "true";
      continue;
    }
    args[key] = next;
    i += 1;
  }
  return args;
}

function ensureNumber(value, label) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return parsed;
}

function parseHtml(html) {
  return new JSDOM(html).window.document;
}

function isSsoUrl(url) {
  return url.includes("lgn.edu.gov.il/nidp/");
}

function isSsoHtml(html) {
  return /name=["']SAMLResponse["']/iu.test(html)
    || /auth\/saml2\/sp\/saml2-acs/iu.test(html)
    || /\/nidp\/saml2\/sso/iu.test(html);
}

function hasAutomatedMoodleCredentials() {
  return Boolean(MOODLE_USERNAME && MOODLE_PASSWORD);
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
  if (isSsoUrl(page.url())) {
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
  if (!hasAutomatedMoodleCredentials()) {
    throw new Error(
      "Moodle login required but MOODLE_USERNAME / MOODLE_PASSWORD are missing",
    );
  }
  await page.locator("#userName").fill(MOODLE_USERNAME);
  await page.evaluate(() => {
    const passwordInput = document.querySelector("#password");
    if (passwordInput instanceof HTMLInputElement) {
      passwordInput.removeAttribute("readonly");
    }
  });
  await page.locator("#password").fill(MOODLE_PASSWORD);
  await page.locator("button[type='submit']").first().click();
  await page.waitForLoadState("domcontentloaded", { timeout: REQUEST_TIMEOUT_MS });
  await page.waitForTimeout(1200);
}

async function refreshStorageState(storageStatePath, authCheckUrl) {
  const browser = await chromium.launch({ headless: MOODLE_HEADLESS });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: fsSync.existsSync(storageStatePath) ? storageStatePath : undefined,
    });
    try {
      const page = await context.newPage();
      await safeGoto(page, authCheckUrl, "refresh-storage-state");
      await loginIfNeeded(page);
      await safeGoto(page, authCheckUrl, "refresh-storage-state-final");
      await loginIfNeeded(page);
      const html = await page.content();
      if (isSsoHtml(html) || (await isLoginPage(page))) {
        throw new Error("Could not refresh Moodle storage state; still on SSO/login page.");
      }
      await context.storageState({ path: storageStatePath });
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

function parseEditUrl(rawUrl) {
  const url = new URL(rawUrl);
  const cmid =
    url.searchParams.get("cmid")?.trim()
    || url.searchParams.get("id")?.trim()
    || "";
  if (!cmid) {
    throw new Error("Worksheet URL is missing cmid");
  }
  return {
    origin: url.origin,
    cmid,
    editUrl: `${url.origin}/mod/moeworksheets/edit.php?cmid=${cmid}`,
    restUrl: `${url.origin}/mod/moeworksheets/edit_rest.php`,
  };
}

function extractSlotQuestionType(slotNode) {
  const className = String(slotNode.className ?? "");
  return className.match(/\bqtype_([^\s]+)/u)?.[1] ?? "";
}

function isScoredQuestionSlot(slot) {
  return slot.questionType !== "description";
}

function extractRestConfig(doc, html) {
  const sesskey =
    doc.querySelector("input[name='sesskey']")?.getAttribute("value")?.trim()
    || html.match(/"sesskey":"([^"]+)"/u)?.[1]
    || "";
  const moeworksheetsId = html.match(/"moeworksheetsid":"(\d+)"/u)?.[1]
    || new URL(
      doc.querySelector("a[data-action='addpagebreak']")?.getAttribute("href") ?? "",
      "https://artzi.lms.education.gov.il",
    ).searchParams.get("moeworksheetsid")
    || "";
  const courseId = html.match(/"courseid":"(\d+)"/u)?.[1]
    || html.match(/courseid=(\d+)/u)?.[1]
    || "";

  if (!sesskey || !moeworksheetsId || !courseId) {
    throw new Error("Failed to extract Moodle worksheet REST config");
  }

  return { sesskey, moeworksheetsId, courseId };
}

function extractWorksheetState(doc) {
  const maxGradeInput = doc.querySelector("form.moeworksheetssavegradesform input[name='maxgrade']");
  const maxGrade = maxGradeInput?.getAttribute("value")?.trim() ?? "";
  const slots = Array.from(doc.querySelectorAll(".slot")).map((slotNode, index) => {
    const slotIdRaw = slotNode.getAttribute("id")?.trim() ?? "";
    const slotIdMatch = slotIdRaw.match(/^slot-(\d+)$/u);
    const className = String(slotNode.className ?? "");
    const questionType = extractSlotQuestionType(slotNode);
    const editLink = slotNode.querySelector(".activityinstance a[href*='/question/bank/editquestion/question.php']");
    const previewLink = slotNode.querySelector("a.preview[href*='maxmark=']");
    const questionName = slotNode.querySelector(".questionname")?.textContent?.trim() ?? "";
    const visibleMaxMark = slotNode.querySelector(".instancemaxmark")?.textContent?.trim() ?? "";
    const previewUrl = previewLink?.getAttribute("href")?.trim() ?? "";
    const previewMaxMark = previewUrl
      ? new URL(previewUrl, "https://artzi.lms.education.gov.il").searchParams.get("maxmark") ?? ""
      : visibleMaxMark;
    return {
      order: index + 1,
      slotId: slotIdMatch ? ensureNumber(slotIdMatch[1], "slotId") : null,
      className,
      questionType,
      isScoredQuestion: questionType !== "description",
      questionId: editLink
        ? ensureNumber(
          new URL(editLink.getAttribute("href"), "https://artzi.lms.education.gov.il")
            .searchParams.get("id"),
          "questionId",
        )
        : null,
      questionName,
      visibleMaxMark,
      previewMaxMark,
      previewUrl,
    };
  });

  return {
    maxGrade,
    slots,
  };
}

function formatTargetMark(questionCount) {
  return (100 / questionCount).toFixed(7);
}

function marksNeedUpdate(currentValue, targetValue) {
  const current = Number(currentValue);
  const target = Number(targetValue);
  if (!Number.isFinite(current)) {
    return true;
  }
  return Math.abs(current - target) > 0.0000005;
}

async function fetchEditPage(context, editUrl) {
  const response = await context.get(editUrl, { failOnStatusCode: false });
  const html = await response.text();
  if (!response.ok()) {
    throw new Error(`Failed to load worksheet edit page: HTTP ${response.status()}`);
  }
  if (/\/login\//iu.test(response.url()) || isSsoUrl(response.url()) || isSsoHtml(html)) {
    throw new Error("Authentication failed while loading worksheet edit page");
  }
  return {
    url: response.url(),
    html,
    doc: parseHtml(html),
  };
}

async function updateSlotMaxMark(context, restUrl, restConfig, slotId, targetMark) {
  const response = await context.post(restUrl, {
    failOnStatusCode: false,
    form: {
      class: "resource",
      field: "updatemaxmark",
      maxmark: targetMark,
      id: String(slotId),
      sesskey: restConfig.sesskey,
      courseid: restConfig.courseId,
      moeworksheetsid: restConfig.moeworksheetsId,
    },
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`Failed to update slot ${slotId}: HTTP ${response.status()}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error(`Failed to parse slot ${slotId} update response: ${body}`);
  }
  if (!Object.prototype.hasOwnProperty.call(parsed, "instancemaxmark")) {
    throw new Error(`Unexpected slot ${slotId} update response: ${body}`);
  }
  return parsed;
}

function determineTargetTotal(maxGradeRaw, worksheetName = "") {
  if (/הגרלת\s+שאלה\s+מסכמת/u.test(String(worksheetName ?? ""))) {
    return 1;
  }

  const parsed = Number(maxGradeRaw);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return 100;
}

function isApproximatelyEqual(a, b, epsilon = 0.0000005) {
  return Math.abs(a - b) <= epsilon;
}

async function runWorksheetFix(context, worksheetUrl) {
  const urls = parseEditUrl(worksheetUrl);
  const beforePage = await fetchEditPage(context, urls.editUrl);
  const restConfig = extractRestConfig(beforePage.doc, beforePage.html);
  const before = extractWorksheetState(beforePage.doc);
  const worksheetName =
    beforePage.doc.querySelector("input[name='name']")?.getAttribute("value")?.trim()
    || Array.from(beforePage.doc.querySelectorAll("h1, h2"))
      .map((heading) => heading.textContent?.trim() ?? "")
      .find((heading) => /הגרלת\s+שאלה\s+מסכמת/u.test(heading))
    || beforePage.doc.title?.trim()
    || "";
  const totalSlotCount = before.slots.length;
  if (totalSlotCount === 0) {
    throw new Error("Worksheet does not contain questions");
  }
  const scorableQuestionCount = before.slots.filter(isScoredQuestionSlot).length;
  const nonScoringSlotCount = totalSlotCount - scorableQuestionCount;
  if (scorableQuestionCount === 0) {
    throw new Error("Worksheet does not contain scorable questions");
  }

  const targetTotal = determineTargetTotal(
    before.maxGrade,
    [
      worksheetName,
      ...before.slots.map((slot) => slot.questionName),
    ].join(" "),
  );
  const targetMark = (targetTotal / scorableQuestionCount).toFixed(7);
  const nonScoringMark = "0.0000000";
  const updates = [];

  for (const slot of before.slots) {
    if (!slot.slotId) {
      throw new Error(`Question ${slot.order} is missing slotId`);
    }
    const targetSlotMark = isScoredQuestionSlot(slot) ? targetMark : nonScoringMark;
    if (!marksNeedUpdate(slot.previewMaxMark, targetSlotMark)) {
      continue;
    }
    const response = await updateSlotMaxMark(
      context,
      urls.restUrl,
      restConfig,
      slot.slotId,
      targetSlotMark,
    );
    updates.push({
      order: slot.order,
      slotId: slot.slotId,
      questionId: slot.questionId,
      questionType: slot.questionType,
      isScoredQuestion: isScoredQuestionSlot(slot),
      questionName: slot.questionName,
      previousPreviewMaxMark: slot.previewMaxMark,
      targetSlotMark,
      responseInstancemaxmark: response.instancemaxmark ?? null,
      responseNewsummarks: response.newsummarks ?? null,
    });
  }

  const afterPage = await fetchEditPage(context, urls.editUrl);
  const after = extractWorksheetState(afterPage.doc);
  const targetMarkNumber = Number(targetMark);
  const scorableSlots = after.slots.filter(isScoredQuestionSlot);
  const nonScoringSlots = after.slots.filter((slot) => !isScoredQuestionSlot(slot));
  const equalSlots = scorableSlots.filter((slot) =>
    isApproximatelyEqual(Number(slot.previewMaxMark), targetMarkNumber)
  );
  const failedSlots = scorableSlots.filter((slot) =>
    !isApproximatelyEqual(Number(slot.previewMaxMark), targetMarkNumber)
  );
  const failedNonScoringSlots = nonScoringSlots.filter((slot) =>
    !isApproximatelyEqual(Number(slot.previewMaxMark), 0)
  );
  const totalAssigned = after.slots.reduce(
    (sum, slot) => sum + (Number.isFinite(Number(slot.previewMaxMark)) ? Number(slot.previewMaxMark) : 0),
    0,
  );
  const report = {
    worksheetUrl: urls.editUrl,
    cmid: urls.cmid,
    targetTotal,
    targetMark,
    questionCount: scorableQuestionCount,
    scorableQuestionCount,
    nonScoringSlotCount,
    totalSlotCount,
    updatedCount: updates.length,
    unchangedCount: totalSlotCount - updates.length,
    before,
    after,
    updates,
    verification: {
      maxGrade: after.maxGrade,
      expectedMaxGrade: String(targetTotal),
      totalAssigned,
      expectedTotalAssigned: targetTotal,
      allQuestionsHavePositiveMark: scorableSlots.every((slot) => Number(slot.previewMaxMark) > 0),
      allQuestionsEqual: equalSlots.length === scorableQuestionCount && failedSlots.length === 0,
      allNonScoringSlotsZero: failedNonScoringSlots.length === 0,
      totalAssignedMatches: isApproximatelyEqual(totalAssigned, targetTotal, 0.0005),
      failedSlots,
      failedNonScoringSlots,
    },
  };

  if (
    !report.verification.allQuestionsEqual
    || !report.verification.allQuestionsHavePositiveMark
    || !report.verification.allNonScoringSlotsZero
    || !report.verification.totalAssignedMatches
  ) {
    throw new Error("Verification failed after maxmark update");
  }

  return report;
}

async function loadBatchTargets(reportPath, limit) {
  const raw = await fs.readFile(reportPath, "utf8");
  const parsed = JSON.parse(raw);
  const targets = Array.isArray(parsed.targets) ? parsed.targets : [];
  const sliced = Number.isInteger(limit) && limit > 0 ? targets.slice(0, limit) : targets;
  return {
    includedClusters: parsed.includedClusters ?? [],
    excludedWorks: parsed.excludedWorks ?? [],
    startedAt: parsed.startedAt ?? null,
    targets: sliced,
  };
}

async function writeJson(filePath, value) {
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await worker(items[index], index);
      }
    }),
  );
  return results;
}

async function runSingle(args) {
  const worksheetUrl = args["worksheet-url"]?.trim()
    || "https://artzi.lms.education.gov.il/mod/moeworksheets/edit.php?cmid=1822057";
  const storageStatePath = path.resolve(
    args["storage-state"]?.trim() || "output/qa/live/moodle-storage-state.json",
  );
  const urls = parseEditUrl(worksheetUrl);
  const outputDir = path.resolve(
    args["output-dir"]?.trim()
      || `output/qa/live/fix-moodle-worksheet-equal-question-marks-${urls.cmid}-2026-04-28`,
  );

  await fs.mkdir(outputDir, { recursive: true });

  if (hasAutomatedMoodleCredentials()) {
    await refreshStorageState(storageStatePath, urls.editUrl);
  }

  const context = await request.newContext({
    baseURL: urls.origin,
    storageState: storageStatePath,
    timeout: REQUEST_TIMEOUT_MS,
  });

  try {
    const report = await runWorksheetFix(context, worksheetUrl);
    await writeJson(path.join(outputDir, "report.json"), report);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await context.dispose();
  }
}

async function runBatch(args) {
  const reportPath = path.resolve(args["report-path"]);
  const storageStatePath = path.resolve(
    args["storage-state"]?.trim() || "output/qa/live/moodle-storage-state.json",
  );
  const limitRaw = args.limit !== undefined ? Number(args.limit) : null;
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? limitRaw : null;
  const outputDir = path.resolve(
    args["output-dir"]?.trim()
      || "output/qa/live/fix-moodle-worksheet-equal-question-marks-2026-04-28-batch",
  );

  await fs.mkdir(outputDir, { recursive: true });

  const batch = await loadBatchTargets(reportPath, limit);
  if (hasAutomatedMoodleCredentials() && batch.targets[0]?.worksheetUrl) {
    await refreshStorageState(storageStatePath, batch.targets[0].worksheetUrl);
  }

  const context = await request.newContext({
    baseURL: "https://artzi.lms.education.gov.il",
    storageState: storageStatePath,
    timeout: REQUEST_TIMEOUT_MS,
  });

  try {
    let completedCount = 0;
    const progressResults = new Array(batch.targets.length);
    const results = await mapWithConcurrency(batch.targets, MARK_FIX_CONCURRENCY, async (target, index) => {
      const resultBase = {
        cluster: target.cluster ?? null,
        unitId: target.unitId ?? null,
        unitName: target.unitName ?? null,
        lessonId: target.lessonId ?? null,
        lessonName: target.lessonName ?? null,
        numbering: target.numbering ?? null,
        worksheetUrl: target.worksheetUrl ?? null,
        cmid: String(target.cmid ?? ""),
      };

      try {
        const report = await runWorksheetFix(context, target.worksheetUrl);
        const result = {
          ...resultBase,
          status: "ok",
          action: report.updatedCount > 0 ? "updated_existing_marks" : "already_equal",
          report,
          error: null,
        };
        progressResults[index] = result;
        completedCount += 1;
        await writeJson(path.join(outputDir, "progress.json"), {
          completedCount,
          concurrency: MARK_FIX_CONCURRENCY,
          targetCount: batch.targets.length,
          results: progressResults.filter(Boolean),
        });
        return result;
      } catch (error) {
        const result = {
          ...resultBase,
          status: "error",
          action: "error",
          report: null,
          error: error instanceof Error ? error.message : String(error),
        };
        progressResults[index] = result;
        completedCount += 1;
        await writeJson(path.join(outputDir, "progress.json"), {
          completedCount,
          concurrency: MARK_FIX_CONCURRENCY,
          targetCount: batch.targets.length,
          results: progressResults.filter(Boolean),
        });
        return result;
      }
    });

    const summary = {
      startedAt: new Date().toISOString(),
      sourceReportPath: reportPath,
      concurrency: MARK_FIX_CONCURRENCY,
      includedClusters: batch.includedClusters,
      excludedWorks: batch.excludedWorks,
      targetCount: batch.targets.length,
      okCount: results.filter((result) => result.status === "ok").length,
      errorCount: results.filter((result) => result.status === "error").length,
      updatedCount: results.filter((result) => result.action === "updated_existing_marks").length,
      alreadyEqualCount: results.filter((result) => result.action === "already_equal").length,
    };

    await writeJson(path.join(outputDir, "summary.json"), summary);
    await writeJson(path.join(outputDir, "report.json"), { ...summary, results });

    if (summary.errorCount > 0) {
      throw new Error(`Batch completed with ${summary.errorCount} errors`);
    }

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await context.dispose();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args["report-path"]?.trim()) {
    await runBatch(args);
    return;
  }
  await runSingle(args);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
