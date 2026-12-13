import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { chromium, request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = String(process.env.MOODLE_DELETE_COURSE_ID ?? "16829").trim();
const SECTION_IDS = String(process.env.MOODLE_DELETE_SECTION_IDS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const DRY_RUN = process.env.DRY_RUN === "1";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_DELETE_SECTION_OUTPUT_DIR
    ?? `output/qa/live/delete-moodle-sections-fast-${new Date().toISOString().slice(0, 10)}`,
);
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS =
  String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() === "true";

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function cleanText(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function parseHtmlDocument(html, url) {
  return new JSDOM(html, { url }).window.document;
}

function assertAuthenticated(url, body) {
  if (/name=["']SAMLResponse["']|auth\/saml2\/sp\/saml2-acs|lgn\.edu\.gov\.il\/nidp/iu.test(`${url}\n${body}`)) {
    throw new Error(`Moodle storage state is not authenticated: ${url}`);
  }
}

function isSsoOrLoginUrl(url) {
  return /\/login\//iu.test(url) || /\/saml2\//iu.test(url) || /\/nidp\//iu.test(url);
}

function isSsoHtml(body) {
  return /name=["']SAMLResponse["']|auth\/saml2\/sp\/saml2-acs|lgn\.edu\.gov\.il\/nidp/iu.test(body);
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

async function ensureFreshStorageState(courseUrl) {
  const browser = await chromium.launch({ headless: MOODLE_HEADLESS });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: fs.existsSync(STORAGE_STATE_PATH) ? STORAGE_STATE_PATH : undefined,
    });
    try {
      const page = await context.newPage();
      await safeGoto(page, courseUrl, "refresh-storage-state");
      await loginIfNeeded(page);
      await safeGoto(page, courseUrl, "refresh-storage-state-final");
      await loginIfNeeded(page);
      const html = await page.content();
      if (isSsoHtml(html) || (await isLoginPage(page))) {
        throw new Error("Could not refresh Moodle storage state; still on SSO/login page.");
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

async function getHtmlPage(context, url) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`HTTP ${response.status()} ${url}: ${body.slice(0, 500)}`);
  }
  assertAuthenticated(response.url(), body);
  return {
    body,
    doc: parseHtmlDocument(body, response.url()),
    url: response.url(),
  };
}

function extractSesskey(doc, html) {
  const inputValue = doc.querySelector("input[name='sesskey']")?.getAttribute("value")?.trim() ?? "";
  if (inputValue) {
    return inputValue;
  }
  const match = html.match(/"sesskey":"([^"]+)"/u);
  if (match?.[1]) {
    return match[1];
  }
  throw new Error("Could not extract sesskey.");
}

function extractCourseEditModeContext(doc, html) {
  const inputValue = doc.querySelector("form.editmode-switch-form input[name='context']")?.getAttribute("value")?.trim() ?? "";
  if (inputValue) {
    return inputValue;
  }
  const match = html.match(/"contextid":(\d+)/u);
  if (match?.[1]) {
    return match[1];
  }
  throw new Error("Could not extract edit-mode context.");
}

async function enableEditMode(context, courseUrl) {
  const page = await getHtmlPage(context, courseUrl);
  const sesskey = extractSesskey(page.doc, page.body);
  const editModeContext = extractCourseEditModeContext(page.doc, page.body);
  const response = await context.post(`${ORIGIN}/editmode.php`, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
    form: {
      context: editModeContext,
      pageurl: courseUrl,
      sesskey,
      setmode: "1",
    },
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`Enable edit mode failed: HTTP ${response.status()} ${body.slice(0, 500)}`);
  }
}

function selectSection(doc, sectionId) {
  return (
    doc.querySelector(`li.section[data-id="${sectionId}"]`)
    ?? doc.querySelector(`[data-for="section"][data-id="${sectionId}"]`)
    ?? doc.querySelector(`li.section.sectionid-${sectionId}`)
    ?? doc.querySelector(`.sectionid-${sectionId}`)
  );
}

function sectionTitle(sectionNode) {
  return cleanText(
    sectionNode?.querySelector(".sectionname, .sectionname a, [data-for='section_title']")?.textContent
    ?? sectionNode?.textContent
    ?? "",
  );
}

function extractDeleteUrl(sectionNode, pageUrl) {
  const anchor = sectionNode?.querySelector(
    "a[data-action='deleteSection'], a[href*='_course_editsection.php'][href*='delete=1'][href*='sesskey=']",
  );
  if (!anchor?.href) {
    return null;
  }
  return new URL(anchor.href, pageUrl).toString();
}

async function confirmDeleteSection(context, deleteUrl, label) {
  const confirmPage = await getHtmlPage(context, deleteUrl);
  const confirmForm = Array.from(confirmPage.doc.querySelectorAll("form")).find((formNode) => {
    const hasConfirmField = Boolean(formNode.querySelector("input[name='confirm'][value='1']"));
    const hasDeleteField = Boolean(formNode.querySelector("input[name='delete'][value='1']"));
    return hasConfirmField && hasDeleteField;
  });

  let actionUrl = "";
  let fields = {};
  if (confirmForm) {
    actionUrl = new URL(confirmForm.getAttribute("action") ?? "", confirmPage.url).toString();
    for (const input of Array.from(confirmForm.querySelectorAll("input[name]"))) {
      const name = input.getAttribute("name")?.trim() ?? "";
      if (name) {
        fields[name] = input.getAttribute("value") ?? "";
      }
    }
  } else {
    const parsed = new URL(deleteUrl);
    const sectionId = parsed.searchParams.get("id")?.trim() ?? "";
    const sesskey = parsed.searchParams.get("sesskey")?.trim() ?? "";
    if (!sectionId || !sesskey) {
      throw new Error(`Delete confirmation form not found for ${label}`);
    }
    actionUrl = `${parsed.origin}${parsed.pathname}`;
    fields = {
      confirm: "1",
      delete: "1",
      id: sectionId,
      sesskey,
    };
  }

  const response = await context.post(actionUrl, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
    form: fields,
  });
  const body = await response.text();
  if (!response.ok() && response.status() !== 404) {
    throw new Error(`Delete submit failed for ${label}: HTTP ${response.status()} ${body.slice(0, 500)}`);
  }
  return { deleted: true, status: response.status() };
}

async function main() {
  ensureDirectory(OUTPUT_DIR);
  if (!SECTION_IDS.length) {
    throw new Error("MOODLE_DELETE_SECTION_IDS is required.");
  }

  const courseUrl = `${ORIGIN}/course/view.php?id=${encodeURIComponent(COURSE_ID)}`;
  await ensureFreshStorageState(courseUrl);
  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });
  const report = {
    courseId: COURSE_ID,
    deletedSections: [],
    dryRun: DRY_RUN,
    missingSections: [],
    remainingSections: [],
    skippedSections: [],
    startedAt: new Date().toISOString(),
    storageStatePath: STORAGE_STATE_PATH,
    targetSectionIds: SECTION_IDS,
  };

  try {
    await enableEditMode(context, courseUrl);
    const editPage = await getHtmlPage(context, courseUrl);

    const targets = SECTION_IDS.map((sectionId) => {
      const sectionNode = selectSection(editPage.doc, sectionId);
      if (!sectionNode) {
        return {
          sectionId,
          url: `${courseUrl}&sectionid=${encodeURIComponent(sectionId)}`,
          missing: true,
        };
      }
      return {
        deleteUrl: extractDeleteUrl(sectionNode, editPage.url),
        sectionId,
        title: sectionTitle(sectionNode),
        url: `${courseUrl}&sectionid=${encodeURIComponent(sectionId)}`,
      };
    });

    for (const target of targets) {
      if (target.missing) {
        report.missingSections.push(target);
        continue;
      }
      if (!target.deleteUrl) {
        report.skippedSections.push({ ...target, reason: "delete_url_not_found" });
        continue;
      }
      if (DRY_RUN) {
        report.skippedSections.push({ ...target, reason: "dry_run" });
        continue;
      }
      const result = await confirmDeleteSection(context, target.deleteUrl, `${target.title || target.sectionId}`);
      report.deletedSections.push({ ...target, ...result });
      writeJson(path.join(OUTPUT_DIR, "delete-report.progress.json"), report);
    }

    if (!DRY_RUN) {
      const verifyPage = await getHtmlPage(context, courseUrl);
      for (const sectionId of SECTION_IDS) {
        const sectionNode = selectSection(verifyPage.doc, sectionId);
        if (sectionNode) {
          report.remainingSections.push({
            sectionId,
            title: sectionTitle(sectionNode),
            url: `${courseUrl}&sectionid=${encodeURIComponent(sectionId)}`,
          });
        }
      }
    } else {
      report.remainingSections = targets
        .filter((target) => !target.missing)
        .map((target) => ({
          sectionId: target.sectionId,
          title: target.title,
          url: target.url,
        }));
    }

    report.endedAt = new Date().toISOString();
    writeJson(path.join(OUTPUT_DIR, "delete-report.json"), report);
    console.log(JSON.stringify({
      deletedCount: report.deletedSections.length,
      dryRun: report.dryRun,
      missingCount: report.missingSections.length,
      outputDir: OUTPUT_DIR,
      remainingCount: report.remainingSections.length,
      skippedCount: report.skippedSections.length,
    }, null, 2));
  } finally {
    await context.dispose();
  }
}

main().catch((error) => {
  console.error("delete-moodle-sections-fast failed:");
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
