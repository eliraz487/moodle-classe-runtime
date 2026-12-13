import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = String(process.env.MOODLE_DELETE_COURSE_ID ?? "16829").trim();
const SECTION_IDS = String(process.env.MOODLE_DELETE_SECTION_IDS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const TITLE_REGEX = process.env.MOODLE_DELETE_SECTION_TITLE_REGEX
  ? new RegExp(process.env.MOODLE_DELETE_SECTION_TITLE_REGEX, "u")
  : null;
const DRY_RUN = process.env.DRY_RUN === "1";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_DELETE_SECTION_OUTPUT_DIR
    ?? `output/qa/live/delete-moodle-sections-${new Date().toISOString().slice(0, 10)}`,
);
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function parseHtmlDocument(html, url) {
  return new JSDOM(html, { url }).window.document;
}

function cleanText(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function sectionViewUrl(sectionId) {
  return `${ORIGIN}/course/view.php?id=${encodeURIComponent(COURSE_ID)}&sectionid=${encodeURIComponent(sectionId)}`;
}

function assertAuthenticated(url, body) {
  if (/name=["']SAMLResponse["']|auth\/saml2\/sp\/saml2-acs|lgn\.edu\.gov\.il\/nidp/iu.test(`${url}\n${body}`)) {
    throw new Error(`Moodle storage state is not authenticated: ${url}`);
  }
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

async function getHtmlPage(context, url, fileName = "") {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  if (fileName) {
    writeText(path.join(OUTPUT_DIR, fileName), body);
  }
  if (response.status() === 404) {
    return {
      body,
      doc: parseHtmlDocument(body, response.url()),
      notFound: true,
      status: response.status(),
      url: response.url(),
    };
  }
  if (!response.ok()) {
    throw new Error(`HTTP ${response.status()} ${url}: ${body.slice(0, 500)}`);
  }
  assertAuthenticated(response.url(), body);
  return {
    body,
    doc: parseHtmlDocument(body, response.url()),
    notFound: false,
    status: response.status(),
    url: response.url(),
  };
}

async function getEditModePage(context, url, fileName) {
  const initialPage = await getHtmlPage(context, url);
  if (initialPage.notFound) {
    if (fileName) {
      writeText(path.join(OUTPUT_DIR, fileName), initialPage.body);
    }
    return initialPage;
  }
  const sesskey = extractSesskey(initialPage.doc, initialPage.body);
  const editModeContext = extractCourseEditModeContext(initialPage.doc, initialPage.body);
  const response = await context.post(`${ORIGIN}/editmode.php`, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
    form: {
      context: editModeContext,
      pageurl: url,
      sesskey,
      setmode: "1",
    },
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`Enable edit mode failed: HTTP ${response.status()} ${body.slice(0, 500)}`);
  }
  return getHtmlPage(context, url, fileName);
}

function selectSection(doc, sectionId) {
  return (
    doc.querySelector(`li.section[data-id="${sectionId}"]`)
    ?? doc.querySelector(`[data-for="section"][data-id="${sectionId}"]`)
    ?? doc.querySelector(`.sectionid-${sectionId}`)
  );
}

function sectionTitle(sectionNode) {
  return cleanText(
    sectionNode?.querySelector(".sectionname, .sectionname a, [data-for='section_title']")?.textContent,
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
  if (confirmPage.notFound) {
    return { skipped: true, reason: "not_found" };
  }
  const confirmForm = Array.from(confirmPage.doc.querySelectorAll("form")).find((formNode) => {
    const hasConfirmField = Boolean(formNode.querySelector("input[name='confirm'][value='1']"));
    const hasDeleteField = Boolean(formNode.querySelector("input[name='delete'][value='1']"));
    if (!hasConfirmField || !hasDeleteField) {
      return false;
    }
    const action = formNode.getAttribute("action") ?? "";
    return !action || /_course_editsection\.php/iu.test(action);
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
  if (!fs.existsSync(STORAGE_STATE_PATH)) {
    throw new Error(`Storage state not found: ${STORAGE_STATE_PATH}`);
  }

  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });
  const report = {
    courseId: COURSE_ID,
    deletedSections: [],
    dryRun: DRY_RUN,
    missingSections: [],
    skippedSections: [],
    startedAt: new Date().toISOString(),
    storageStatePath: STORAGE_STATE_PATH,
    targetSectionIds: SECTION_IDS,
    titleRegex: TITLE_REGEX?.source ?? null,
  };

  try {
    for (const sectionId of SECTION_IDS) {
      const url = sectionViewUrl(sectionId);
      const page = await getEditModePage(context, url, `before-${sectionId}.html`);
      const sectionNode = selectSection(page.doc, sectionId);
      if (!sectionNode) {
        report.missingSections.push({ sectionId, url });
        continue;
      }
      const title = sectionTitle(sectionNode);
      const deleteUrl = extractDeleteUrl(sectionNode, page.url);
      const entry = { deleteUrl, sectionId, title, url };
      if (TITLE_REGEX && !TITLE_REGEX.test(title)) {
        report.skippedSections.push({ ...entry, reason: "title_regex_mismatch" });
        continue;
      }
      if (!deleteUrl) {
        report.skippedSections.push({ ...entry, reason: "delete_url_not_found" });
        continue;
      }
      if (DRY_RUN) {
        report.skippedSections.push({ ...entry, reason: "dry_run" });
        continue;
      }
      const result = await confirmDeleteSection(context, deleteUrl, `${title || sectionId}`);
      report.deletedSections.push({ ...entry, ...result });
      writeJson(path.join(OUTPUT_DIR, "delete-report.progress.json"), report);
    }

    report.remainingSections = [];
    for (const sectionId of SECTION_IDS) {
      const verifyPage = await getHtmlPage(context, sectionViewUrl(sectionId), `after-${sectionId}.html`);
      const sectionNode = verifyPage.notFound ? null : selectSection(verifyPage.doc, sectionId);
      if (sectionNode) {
        report.remainingSections.push({
          sectionId,
          title: sectionTitle(sectionNode),
          url: sectionViewUrl(sectionId),
        });
      }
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
  console.error("delete-moodle-sections-by-id failed:");
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
