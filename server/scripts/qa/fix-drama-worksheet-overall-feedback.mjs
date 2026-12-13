import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import { chromium, request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/fix-drama-overall-feedback-2026-07-13",
);
const DRY_RUN = process.env.DRY_RUN !== "0";
const REFERENCE_CMID = String(process.env.REFERENCE_CMID ?? "1823691").trim();
const LIMIT = Number.parseInt(process.env.LIMIT ?? "0", 10) || 0;
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS = String(
  process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true",
).toLowerCase() === "true";
const MOODLE_BROWSER_CHANNEL = String(
  process.env.MOODLE_BROWSER_CHANNEL ?? "chrome",
).trim();
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "120000", 10)
    || 120_000,
);
const TARGET_CMIDS = new Set(
  String(process.env.TARGET_CMIDS ?? "")
    .split(/\s*,\s*/u)
    .map((value) => value.trim())
    .filter(Boolean),
);

const DEFAULT_DRAMA_SECTION_URLS = [
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216287",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216288",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216289",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216290",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216291",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216292",
];

const TARGET_SECTION_URLS = String(process.env.TARGET_SECTION_URLS ?? "")
  .split(/\s*,\s*/u)
  .map((value) => value.trim())
  .filter(Boolean);

fs.mkdirSync(OUT_DIR, { recursive: true });

function cleanText(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function sha256(value) {
  return createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}

function writeJson(fileName, value) {
  fs.writeFileSync(path.join(OUT_DIR, fileName), JSON.stringify(value, null, 2), "utf8");
}

function isElement(node, tagName) {
  return node?.tagName?.toUpperCase() === tagName;
}

function assertAuthenticated(url, body) {
  if (/lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|id=["']userName["']|EduCombinedAuthUidPwd/iu.test(`${url}\n${body}`)) {
    throw new Error(`Moodle session is not authenticated: ${url}`);
  }
}

function isLoginUrl(url) {
  return String(url ?? "").includes("lgn.edu.gov.il/nidp/");
}

function isLoginHtml(html) {
  return /name=["']SAMLResponse["']|id=["']userName["']|EduCombinedAuthUidPwd|auth\/saml2\/sp\/saml2-acs/iu.test(
    String(html ?? ""),
  );
}

function hasAutomatedMoodleCredentials() {
  return Boolean(MOODLE_USERNAME && MOODLE_PASSWORD);
}

async function safeGoto(page, url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: REQUEST_TIMEOUT_MS,
      });
      return;
    } catch (error) {
      lastError = error;
      console.log(JSON.stringify({ action: "navigation-retry", label, attempt }));
      await page.waitForTimeout(1_200);
    }
  }
  throw lastError ?? new Error(`Failed to navigate: ${url}`);
}

async function isLoginPage(page) {
  if (isLoginUrl(page.url())) return true;
  const usernameCount = await page.locator("#userName").count();
  const passwordCount = await page.locator("#password").count();
  return usernameCount > 0 && passwordCount > 0;
}

async function loginIfNeeded(page) {
  if (!(await isLoginPage(page))) return;
  if (!hasAutomatedMoodleCredentials()) {
    throw new Error(
      "Moodle login required but MOODLE_USERNAME / MOODLE_PASSWORD are missing",
    );
  }

  await page.locator("#userName").fill(MOODLE_USERNAME);
  await page.evaluate(() => {
    const input = document.querySelector("#password");
    if (input instanceof HTMLInputElement) input.removeAttribute("readonly");
  });
  await page.locator("#password").fill(MOODLE_PASSWORD);
  await page.locator("button[type='submit']").first().click();
  await page.waitForLoadState("domcontentloaded", { timeout: REQUEST_TIMEOUT_MS });
  await page.waitForTimeout(1_200);
}

async function refreshStorageState(authCheckUrl) {
  if (!hasAutomatedMoodleCredentials()) {
    throw new Error(
      "Moodle session expired and automated credentials are unavailable",
    );
  }

  fs.mkdirSync(path.dirname(STORAGE_STATE_PATH), { recursive: true });
  const browser = await chromium.launch({
    headless: MOODLE_HEADLESS,
    channel: MOODLE_BROWSER_CHANNEL || undefined,
  });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: fs.existsSync(STORAGE_STATE_PATH) ? STORAGE_STATE_PATH : undefined,
    });
    try {
      const page = await context.newPage();
      await safeGoto(page, authCheckUrl, "refresh-storage-state");
      await loginIfNeeded(page);
      await safeGoto(page, authCheckUrl, "refresh-storage-state-final");
      await loginIfNeeded(page);
      const html = await page.content();
      if (isLoginUrl(page.url()) || isLoginHtml(html) || (await isLoginPage(page))) {
        throw new Error("Could not refresh Moodle storage state; still on login page");
      }
      await context.storageState({ path: STORAGE_STATE_PATH });
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

async function storageStateIsAuthenticated(authCheckUrl) {
  if (!fs.existsSync(STORAGE_STATE_PATH)) return false;
  const context = await request.newContext({
    storageState: STORAGE_STATE_PATH,
    ignoreHTTPSErrors: true,
  });
  try {
    const response = await context.get(authCheckUrl, {
      failOnStatusCode: false,
      timeout: REQUEST_TIMEOUT_MS,
    });
    const body = await response.text();
    return response.ok() && !isLoginUrl(response.url()) && !isLoginHtml(body);
  } catch {
    return false;
  } finally {
    await context.dispose();
  }
}

async function ensureAuthenticatedStorageState(authCheckUrl) {
  if (await storageStateIsAuthenticated(authCheckUrl)) return;
  console.log(JSON.stringify({ action: "refresh-authentication" }));
  await refreshStorageState(authCheckUrl);
  if (!(await storageStateIsAuthenticated(authCheckUrl))) {
    throw new Error("Moodle storage state is still unauthenticated after refresh");
  }
}

async function readHtml(context, url, label) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: 120_000,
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

function resolvePreferredSubmitButton(form, fallback) {
  for (const name of ["submitbutton2", "submitbutton"]) {
    const node = form.querySelector(`input[name='${name}'], button[name='${name}']`);
    if (node) {
      return {
        name,
        value: node.getAttribute("value") ?? node.textContent?.trim() ?? "1",
      };
    }
  }
  return fallback ?? { name: "submitbutton2", value: "1" };
}

function extractMoodleForm(form, pageUrl) {
  const fields = {};
  let submitButton = null;

  for (const element of Array.from(form.elements)) {
    if (
      !isElement(element, "INPUT")
      && !isElement(element, "TEXTAREA")
      && !isElement(element, "SELECT")
      && !isElement(element, "BUTTON")
    ) {
      continue;
    }

    const name = element.getAttribute("name")?.trim();
    if (!name || element.hasAttribute("disabled")) {
      continue;
    }

    if (isElement(element, "INPUT")) {
      const type = (element.getAttribute("type") ?? "text").toLowerCase();
      if (type === "file") continue;
      if (["checkbox", "radio"].includes(type) && !element.checked) continue;
      if (["submit", "button", "image", "reset"].includes(type)) {
        if (!submitButton && ["submit", "image"].includes(type)) {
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
      fields[name] = element.value
        || element.querySelector("option[selected]")?.getAttribute("value")
        || "";
      continue;
    }

    fields[name] = element.value ?? element.textContent ?? "";
  }

  const addFieldsNode = form.querySelector(
    "input[name='boundary_add_fields'], button[name='boundary_add_fields']",
  );

  return {
    actionUrl: new URL(form.getAttribute("action") || pageUrl, pageUrl).toString(),
    addFieldsButton: addFieldsNode
      ? {
          name: "boundary_add_fields",
          value: addFieldsNode.getAttribute("value") ?? addFieldsNode.textContent?.trim() ?? "1",
        }
      : null,
    fields,
    submitButton: resolvePreferredSubmitButton(form, submitButton),
  };
}

function findSettingsForm(doc) {
  return doc.querySelector("form#mform1") ?? doc.querySelector("form[action*='modedit.php']");
}

async function fetchSettings(context, cmid) {
  const page = await readHtml(
    context,
    `${ORIGIN}/course/modedit.php?update=${encodeURIComponent(cmid)}&return=1`,
    `Settings ${cmid}`,
  );
  const form = findSettingsForm(page.doc);
  if (!form) throw new Error(`Could not find settings form for ${cmid}`);
  return {
    cmid,
    pageUrl: page.url,
    title: page.doc.title,
    extracted: extractMoodleForm(form, page.url),
  };
}

function collectWorksheetsFromSectionDoc(doc, pageUrl, sourceSectionUrl) {
  const result = [];
  const sectionNodes = Array.from(doc.querySelectorAll("li.section[data-id][data-sectionid]"));
  const scopes = sectionNodes.length > 0 ? sectionNodes : [doc];

  for (const section of scopes) {
    const sectionTitle = cleanText(
      section.querySelector?.(".sectionname, [data-for='section_title']")?.textContent ?? "",
    );
    const anchors = Array.from(
      section.querySelectorAll?.("a[href*='/mod/moeworksheets/view.php?id=']") ?? [],
    );
    for (const anchor of anchors) {
      const url = new URL(anchor.href, pageUrl);
      const cmid = url.searchParams.get("id")?.trim() ?? "";
      if (!cmid) continue;
      result.push({
        cmid,
        name: cleanText(anchor.textContent).replace(/\s*דפי עבודה\s*$/u, "").trim(),
        sectionTitle,
        sourceSectionUrl,
        worksheetUrl: `${ORIGIN}/mod/moeworksheets/view.php?id=${cmid}`,
      });
    }
  }
  return result;
}

async function collectTargetWorksheets(context, sectionUrls) {
  const byCmid = new Map();
  const sections = [];
  for (const sectionUrl of sectionUrls) {
    const page = await readHtml(context, sectionUrl, `Drama section ${sectionUrl}`);
    const worksheets = collectWorksheetsFromSectionDoc(page.doc, page.url, sectionUrl);
    sections.push({ sectionUrl, title: page.doc.title, worksheetCount: worksheets.length });
    for (const worksheet of worksheets) byCmid.set(worksheet.cmid, worksheet);
  }

  let worksheets = Array.from(byCmid.values()).sort(
    (left, right) => Number(left.cmid) - Number(right.cmid),
  );
  if (TARGET_CMIDS.size > 0) {
    worksheets = worksheets.filter((worksheet) => TARGET_CMIDS.has(worksheet.cmid));
  }
  if (LIMIT > 0) worksheets = worksheets.slice(0, LIMIT);
  return { sections, worksheets };
}

function feedbackRows(fields) {
  const indices = Object.keys(fields)
    .map((name) => name.match(/^feedbacktext\[(\d+)\]\[text\]$/u)?.[1])
    .filter((value) => value !== undefined)
    .map(Number)
    .sort((left, right) => left - right);

  return indices.map((index) => ({
    index,
    boundary: String(fields[`feedbackboundaries[${index}]`] ?? "").trim(),
    format: String(fields[`feedbacktext[${index}][format]`] ?? "1"),
    itemid: String(fields[`feedbacktext[${index}][itemid]`] ?? ""),
    text: String(fields[`feedbacktext[${index}][text]`] ?? ""),
  }));
}

function normalizeBoundary(value) {
  return String(value ?? "").replace(/\s+/gu, "").trim();
}

function normalizeFeedbackHtml(value) {
  return cleanText(value)
    .replace(/&nbsp;/giu, " ")
    .replace(/\u00a0/gu, " ")
    .replace(/>\s+</gu, "><")
    .trim();
}

function feedbackSnapshot(fields) {
  return feedbackRows(fields).map((row) => ({
    index: row.index,
    boundary: row.boundary,
    format: row.format,
    itemidPresent: Boolean(row.itemid),
    textLength: row.text.length,
    textHash: sha256(normalizeFeedbackHtml(row.text)),
    textPresent: Boolean(cleanText(row.text)),
  }));
}

function criticalSnapshot(fields) {
  const intro = String(fields["introeditor[text]"] ?? "");
  return {
    name: String(fields.name ?? ""),
    introHash: sha256(intro),
    introLength: intro.length,
    gradecat: String(fields.gradecat ?? ""),
    attempts: String(fields.attempts ?? ""),
    grademethod: String(fields.grademethod ?? ""),
    preferredbehaviour: String(fields.preferredbehaviour ?? ""),
    questionsperpage: String(fields.questionsperpage ?? ""),
    shuffleanswers: String(fields.shuffleanswers ?? ""),
    navmethod: String(fields.navmethod ?? ""),
    password: String(fields.moeworksheetspassword ?? ""),
  };
}

function compareCritical(before, after) {
  return Object.keys(before)
    .filter((name) => String(before[name] ?? "") !== String(after[name] ?? ""))
    .map((name) => ({ field: name, before: before[name], after: after[name] }));
}

function compareFeedback(fields, referenceRows) {
  const actualRows = feedbackRows(fields);
  const actualByIndex = new Map(actualRows.map((row) => [row.index, row]));
  const issues = [];

  for (const reference of referenceRows) {
    const actual = actualByIndex.get(reference.index);
    if (!actual) {
      issues.push({ type: "missing-row", index: reference.index });
      continue;
    }
    if (!cleanText(actual.text)) {
      issues.push({ type: "missing-text", index: reference.index });
    } else if (
      normalizeFeedbackHtml(actual.text) !== normalizeFeedbackHtml(reference.text)
    ) {
      issues.push({ type: "different-text", index: reference.index });
    }
    if (
      reference.index < referenceRows.length - 1
      && normalizeBoundary(actual.boundary) !== normalizeBoundary(reference.boundary)
    ) {
      issues.push({
        type: "different-boundary",
        index: reference.index,
        actual: actual.boundary,
        expected: reference.boundary,
      });
    }
  }

  return {
    actualRowCount: actualRows.length,
    issues,
    needsRepair: issues.length > 0,
  };
}

function parsePostedForm(body, responseUrl, cmid) {
  const doc = new JSDOM(body, { url: responseUrl }).window.document;
  const form = findSettingsForm(doc);
  if (!form) {
    const errors = Array.from(
      doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"),
    ).map((node) => cleanText(node.textContent)).filter(Boolean);
    throw new Error(`Settings form missing after POST for ${cmid}: ${errors.join(" | ")}`);
  }
  return {
    cmid,
    pageUrl: responseUrl,
    title: doc.title,
    extracted: extractMoodleForm(form, responseUrl),
  };
}

async function postForm(context, settings, fields) {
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
  // This Moodle installation can return 404 after a successful modedit save.
  // The caller always refetches the settings and verifies the requested delta.
  if (!response.ok() && response.status() !== 404) {
    const errorText = cleanText(
      new JSDOM(body, { url: response.url() }).window.document.body?.textContent ?? body,
    ).slice(0, 500);
    throw new Error(
      `Settings POST failed for ${settings.cmid}: HTTP ${response.status()} ${response.url()} ${errorText}`,
    );
  }
  return { body, responseUrl: response.url(), status: response.status() };
}

async function addFeedbackFields(context, initialSettings, expectedCount) {
  let settings = initialSettings;
  for (let attempt = 0; feedbackRows(settings.extracted.fields).length < expectedCount; attempt += 1) {
    if (attempt >= 3) {
      throw new Error(`Could not expose ${expectedCount} feedback rows for ${settings.cmid}`);
    }
    const button = settings.extracted.addFieldsButton;
    if (!button) {
      throw new Error(`Missing boundary_add_fields button for ${settings.cmid}`);
    }
    const fields = { ...settings.extracted.fields, [button.name]: button.value || "1" };
    const posted = await postForm(context, settings, fields);
    settings = parsePostedForm(posted.body, posted.responseUrl, settings.cmid);
  }
  return settings;
}

async function saveFeedback(context, settings, referenceRows) {
  const fields = { ...settings.extracted.fields };
  for (const reference of referenceRows) {
    const textName = `feedbacktext[${reference.index}][text]`;
    if (!(textName in fields)) {
      throw new Error(`Feedback row ${reference.index} was not created for ${settings.cmid}`);
    }
    fields[textName] = reference.text;
    fields[`feedbacktext[${reference.index}][format]`] = reference.format || "1";
    if (reference.index < referenceRows.length - 1) {
      fields[`feedbackboundaries[${reference.index}]`] = reference.boundary;
    }
  }
  const submit = settings.extracted.submitButton;
  fields[submit.name] = submit.value || "1";
  return postForm(context, settings, fields);
}

async function repairWorksheet(context, worksheet, referenceRows) {
  const beforeSettings = await fetchSettings(context, worksheet.cmid);
  const beforeFeedback = feedbackSnapshot(beforeSettings.extracted.fields);
  const beforeCritical = criticalSnapshot(beforeSettings.extracted.fields);
  const comparison = compareFeedback(beforeSettings.extracted.fields, referenceRows);

  if (!comparison.needsRepair || DRY_RUN) {
    return {
      ...worksheet,
      beforeFeedback,
      comparison,
      changed: false,
      ok: !comparison.needsRepair || DRY_RUN,
      reason: comparison.needsRepair ? "dry-run" : "already-correct",
    };
  }

  const expandedSettings = await addFeedbackFields(
    context,
    beforeSettings,
    referenceRows.length,
  );
  const saveResult = await saveFeedback(context, expandedSettings, referenceRows);
  const afterSettings = await fetchSettings(context, worksheet.cmid);
  const afterFeedback = feedbackSnapshot(afterSettings.extracted.fields);
  const afterComparison = compareFeedback(afterSettings.extracted.fields, referenceRows);
  const criticalChanges = compareCritical(
    beforeCritical,
    criticalSnapshot(afterSettings.extracted.fields),
  );

  return {
    ...worksheet,
    beforeFeedback,
    afterFeedback,
    comparison,
    afterComparison,
    changed: true,
    criticalChanges,
    ok: !afterComparison.needsRepair && criticalChanges.length === 0,
    reason: null,
    saveResult: { status: saveResult.status, url: saveResult.responseUrl },
  };
}

async function main() {
  if (!REFERENCE_CMID) throw new Error("REFERENCE_CMID is required");

  await ensureAuthenticatedStorageState(
    `${ORIGIN}/course/modedit.php?update=${encodeURIComponent(REFERENCE_CMID)}&return=1`,
  );

  const context = await request.newContext({
    storageState: STORAGE_STATE_PATH,
    ignoreHTTPSErrors: true,
  });
  const results = [];
  const failures = [];

  try {
    const referenceSettings = await fetchSettings(context, REFERENCE_CMID);
    const referenceRows = feedbackRows(referenceSettings.extracted.fields).slice(0, 5);
    if (referenceRows.length !== 5 || referenceRows.some((row) => !cleanText(row.text))) {
      throw new Error(`Reference worksheet ${REFERENCE_CMID} does not contain five complete feedback rows`);
    }

    const sectionUrls = TARGET_SECTION_URLS.length > 0
      ? TARGET_SECTION_URLS
      : DEFAULT_DRAMA_SECTION_URLS;
    const targets = await collectTargetWorksheets(context, sectionUrls);
    writeJson("targets.json", targets);
    writeJson("reference.json", {
      cmid: REFERENCE_CMID,
      title: referenceSettings.title,
      feedback: feedbackSnapshot(referenceSettings.extracted.fields).slice(0, 5),
    });

    console.log(JSON.stringify({
      action: "start",
      dryRun: DRY_RUN,
      referenceCmid: REFERENCE_CMID,
      sectionCount: sectionUrls.length,
      worksheetCount: targets.worksheets.length,
      outputDir: OUT_DIR,
    }));

    for (let index = 0; index < targets.worksheets.length; index += 1) {
      const worksheet = targets.worksheets[index];
      try {
        const result = await repairWorksheet(context, worksheet, referenceRows);
        results.push(result);
        console.log(JSON.stringify({
          action: result.changed ? "updated" : "checked",
          index: index + 1,
          total: targets.worksheets.length,
          cmid: worksheet.cmid,
          name: worksheet.name,
          rowCount: result.comparison.actualRowCount,
          issueCount: result.comparison.issues.length,
          ok: result.ok,
          reason: result.reason,
        }));
      } catch (error) {
        const failure = {
          ...worksheet,
          error: error instanceof Error ? error.message : String(error),
        };
        failures.push(failure);
        console.error(JSON.stringify({ action: "failure", ...failure }));
      }

      writeJson("progress.json", {
        generatedAt: new Date().toISOString(),
        dryRun: DRY_RUN,
        processed: results.length + failures.length,
        total: targets.worksheets.length,
        results,
        failures,
      });
    }

    const summary = {
      generatedAt: new Date().toISOString(),
      dryRun: DRY_RUN,
      referenceCmid: REFERENCE_CMID,
      sectionCount: sectionUrls.length,
      worksheetCount: targets.worksheets.length,
      correctBeforeCount: results.filter((row) => !row.comparison.needsRepair).length,
      repairNeededCount: results.filter((row) => row.comparison.needsRepair).length,
      changedCount: results.filter((row) => row.changed).length,
      okCount: results.filter((row) => row.ok).length,
      failureCount: failures.length,
      issueTypeCounts: results
        .flatMap((row) => row.comparison.issues)
        .reduce((counts, issue) => {
          counts[issue.type] = (counts[issue.type] ?? 0) + 1;
          return counts;
        }, {}),
      outputDir: OUT_DIR,
    };
    writeJson("summary.json", summary);
    console.log(JSON.stringify({ action: "complete", ...summary }));
    if (failures.length > 0 || (!DRY_RUN && results.some((row) => !row.ok))) {
      process.exitCode = 1;
    }
  } finally {
    await context.dispose();
  }
}

await main();
