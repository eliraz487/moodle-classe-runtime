import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { chromium } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/fix-tehila-labels-like-gava-2026-05-25",
);
const HEADLESS = process.env.HEADLESS !== "0";
const DRY_RUN = process.env.DRY_RUN === "1";
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();

const LABEL_PAIRS = [
  {
    kind: "intro",
    sourceCmid: "1822864",
    targetCmid: "1824344",
    expectedName: "הקדמה ומבוא",
  },
  {
    kind: "analysis",
    sourceCmid: "1822869",
    targetCmid: "1824347",
    expectedName: "עיון וניתוח",
  },
  {
    kind: "echo",
    sourceCmid: "1822871",
    targetCmid: "1824349",
    expectedName: "הדהוד",
  },
  {
    kind: "exam",
    sourceCmid: "1822901",
    targetCmid: "1824376",
    expectedName: "שאלת בגרות",
  },
];

fs.mkdirSync(OUT_DIR, { recursive: true });

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}

function writeText(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, value, "utf8");
}

function cleanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeHtml(value) {
  return cleanText(value)
    .replace(/\/draft\/\d+\//g, "/draft/DRAFTID/")
    .replace(/&amp;/g, "&");
}

function settingsUrl(cmid) {
  return `${ORIGIN}/course/modedit.php?update=${encodeURIComponent(cmid)}&return=1`;
}

async function safeGoto(page, url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120_000 });
      return;
    } catch (error) {
      lastError = error;
      console.log(`[retry] ${label} ${attempt}/4`);
      await page.waitForTimeout(1000);
    }
  }
  throw lastError ?? new Error(`Failed to navigate to ${url}`);
}

async function isLoginPage(page) {
  const currentUrl = page.url();
  if (currentUrl.includes("lgn.edu.gov.il/nidp/")) {
    return true;
  }
  const username = await page.locator("#userName").count();
  const password = await page.locator("#password").count();
  return username > 0 && password > 0;
}

function isGeneralSsoErrorUrl(url) {
  return url.includes("lgn.edu.gov.il/nidp/edu/index.html?page=GeneralError");
}

async function loginIfNeeded(page) {
  if (!(await isLoginPage(page))) {
    return;
  }
  if (!MOODLE_USERNAME || !MOODLE_PASSWORD) {
    throw new Error("Moodle login required but MOODLE_USERNAME / MOODLE_PASSWORD are missing.");
  }

  await page.locator("#userName").fill(MOODLE_USERNAME);
  await page.evaluate(() => {
    const passwordInput = document.querySelector("#password");
    if (passwordInput instanceof HTMLInputElement) {
      passwordInput.removeAttribute("readonly");
    }
  });
  await page.locator("#password").fill(MOODLE_PASSWORD);
  await page.locator("button[type='submit'], input[type='submit']").first().click();
  await page.waitForLoadState("domcontentloaded", { timeout: 120_000 }).catch(() => null);
  await page.waitForTimeout(1000);

  if (isGeneralSsoErrorUrl(page.url())) {
    throw new Error("SSO returned GeneralError after login.");
  }
}

async function ensureLoggedInAt(page, url, label) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await safeGoto(page, url, label);
    await loginIfNeeded(page);
    if (!(await isLoginPage(page))) {
      await safeGoto(page, url, `${label} final`);
      await loginIfNeeded(page);
      if (!(await isLoginPage(page))) {
        return;
      }
    }
    await page.waitForTimeout(1000);
  }
  throw new Error(`Could not reach ${url} as logged-in user.`);
}

function formErrorFromHtml(html, url) {
  const doc = new JSDOM(html, { url }).window.document;
  return Array.from(
    doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"),
  )
    .map((node) => cleanText(node.textContent))
    .filter(Boolean)
    .join(" | ");
}

async function extractForm(page) {
  return page.evaluate(() => {
    const form = document.querySelector("form#mform1, form[action*='modedit.php']");
    if (!form) {
      return null;
    }
    const fields = {};
    let submitButton = null;
    for (const element of Array.from(form.elements)) {
      if (
        !["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(element.tagName)
        || element.disabled
      ) {
        continue;
      }
      const name = element.getAttribute("name")?.trim();
      if (!name) {
        continue;
      }
      if (element.tagName === "INPUT") {
        const type = (element.getAttribute("type") ?? "text").toLowerCase();
        if (type === "file") {
          continue;
        }
        if (["checkbox", "radio"].includes(type) && !element.checked) {
          continue;
        }
        if (["submit", "button", "image", "reset"].includes(type)) {
          if (!submitButton) {
            submitButton = { name, value: element.value || "1" };
          }
          continue;
        }
      }
      if (element.tagName === "BUTTON") {
        const type = (element.getAttribute("type") ?? "submit").toLowerCase();
        if (type === "submit" && !submitButton) {
          submitButton = {
            name,
            value: element.getAttribute("value") ?? element.textContent?.trim() ?? "1",
          };
        }
        continue;
      }
      if (element.tagName === "SELECT") {
        fields[name] = element.value || "";
      } else {
        fields[name] = element.value ?? element.textContent ?? "";
      }
    }
    const preferredSubmit =
      form.querySelector('input[name="submitbutton"], button[name="submitbutton"]')
      ?? form.querySelector('input[name="submitbutton2"], button[name="submitbutton2"]');
    if (preferredSubmit) {
      submitButton = {
        name: preferredSubmit.getAttribute("name"),
        value: preferredSubmit.getAttribute("value") ?? preferredSubmit.textContent?.trim() ?? "1",
      };
    }
    return {
      actionUrl: new URL(form.getAttribute("action") || window.location.href, window.location.href).toString(),
      fields,
      submitButton,
    };
  });
}

async function readLabel(page, cmid, label) {
  const url = settingsUrl(cmid);
  await ensureLoggedInAt(page, url, `read ${label}`);
  const form = await extractForm(page);
  if (!form) {
    writeText(path.join(OUT_DIR, `no-form-${cmid}.html`), await page.content());
    throw new Error(`Could not locate settings form for ${cmid}`);
  }
  return {
    cmid,
    settingsUrl: page.url(),
    name: form.fields.name ?? "",
    contentHtml: form.fields["introeditor[text]"] ?? "",
    form,
  };
}

async function saveLabel(page, target, nextName, nextHtml) {
  const current = await readLabel(page, target.targetCmid, `target ${target.kind}`);
  const fields = { ...current.form.fields };
  fields.name = nextName;
  fields["introeditor[text]"] = nextHtml;
  fields["introeditor[format]"] = fields["introeditor[format]"] || "1";
  const submitButton = current.form.submitButton ?? {
    name: "submitbutton",
    value: "שמירת שינויים וחזרה לקורס",
  };
  fields[submitButton.name] = submitButton.value || "1";

  const changes = [];
  if (cleanText(current.name) !== cleanText(nextName)) {
    changes.push({ field: "name", from: cleanText(current.name), to: nextName });
  }
  if (normalizeHtml(current.contentHtml) !== normalizeHtml(nextHtml)) {
    changes.push({ field: "introeditor[text]", from: "different", to: "gava-label-html" });
  }

  if (changes.length > 0 && !DRY_RUN) {
    const response = await page.request.post(current.form.actionUrl, {
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        origin: ORIGIN,
        referer: current.settingsUrl,
      },
      form: fields,
      timeout: 120_000,
    });
    const body = await response.text();
    if (
      response.url().includes("lgn.edu.gov.il")
      || body.includes("id=\"userName\"")
      || body.includes("name=\"SAMLResponse\"")
    ) {
      throw new Error(`Session expired while saving label ${target.targetCmid}`);
    }
    if (!response.ok() && response.status() !== 404) {
      writeText(
        path.join(OUT_DIR, `save-error-${target.targetCmid}.html`),
        `URL: ${response.url()}\nSTATUS: ${response.status()}\n\n${body}`,
      );
      throw new Error(`Save failed for label ${target.targetCmid}: HTTP ${response.status()}`);
    }
    const error = response.status() === 404 ? "" : formErrorFromHtml(body, response.url());
    if (response.status() !== 404 && response.url().includes("/course/modedit.php") && error) {
      throw new Error(`Save failed for label ${target.targetCmid}: ${error}`);
    }
  }

  const after = await readLabel(page, target.targetCmid, `verify ${target.kind}`);
  const remaining = [];
  if (cleanText(after.name) !== cleanText(nextName)) {
    remaining.push({ field: "name", actual: cleanText(after.name), expected: nextName });
  }
  if (normalizeHtml(after.contentHtml) !== normalizeHtml(nextHtml)) {
    remaining.push({ field: "introeditor[text]", actual: "different", expected: "gava-label-html" });
  }

  return {
    kind: target.kind,
    sourceCmid: target.sourceCmid,
    targetCmid: target.targetCmid,
    name: nextName,
    changes,
    ok: remaining.length === 0,
    remaining,
    beforeText: cleanText(current.contentHtml),
    afterText: cleanText(after.contentHtml),
  };
}

async function main() {
  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({
    viewport: { width: 1600, height: 950 },
    ...(fs.existsSync(STORAGE_STATE_PATH) ? { storageState: STORAGE_STATE_PATH } : {}),
  });
  const page = await context.newPage();
  const results = [];

  try {
    for (const pair of LABEL_PAIRS) {
      const source = await readLabel(page, pair.sourceCmid, `source ${pair.kind}`);
      if (!source.contentHtml.trim()) {
        throw new Error(`Source label ${pair.sourceCmid} has empty content.`);
      }
      const nextName = cleanText(source.name) || pair.expectedName;
      const result = await saveLabel(page, pair, nextName, source.contentHtml);
      results.push(result);
      writeJson(path.join(OUT_DIR, "progress.json"), {
        generatedAt: new Date().toISOString(),
        dryRun: DRY_RUN,
        processed: results.length,
        total: LABEL_PAIRS.length,
        results,
      });
      console.log(
        `${results.length}/${LABEL_PAIRS.length} ${pair.targetCmid} ${pair.kind} ${
          result.changes.length > 0 ? `CHANGED ${result.changes.length}` : "OK"
        }`,
      );
    }

    if (!DRY_RUN) {
      fs.mkdirSync(path.dirname(STORAGE_STATE_PATH), { recursive: true });
      await context.storageState({ path: STORAGE_STATE_PATH });
    }
  } finally {
    await context.close();
    await browser.close();
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    dryRun: DRY_RUN,
    total: results.length,
    changed: results.filter((result) => result.changes.length > 0).length,
    ok: results.filter((result) => result.ok).length,
    remaining: results.filter((result) => !result.ok).length,
  };
  writeJson(path.join(OUT_DIR, "results.json"), results);
  writeJson(path.join(OUT_DIR, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));
  if (summary.remaining > 0) {
    process.exitCode = DRY_RUN ? 0 : 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
