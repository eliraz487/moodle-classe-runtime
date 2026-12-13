import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const SPECIAL_ACTIVITIES_PATH = path.resolve(
  process.env.SPECIAL_ACTIVITIES_PATH
    ?? "output/qa/live/fix-tehila-special-activities-2026-05-25/summary.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR
    ?? "output/qa/live/fix-tehila-special-activity-settings-like-gava-2026-05-26",
);
const DRY_RUN = process.env.DRY_RUN === "1";

const POLICIES = {
  choice: {
    visible: "-1",
    completion: "2",
    completionview: "0",
    showresults: "1",
    publish: "0",
    showunanswered: "0",
    includeinactive: "0",
    completionsubmit: "1",
  },
  wordcloud: {
    visible: "-1",
    completion: "2",
    completionview: "0",
    completionsubmitsenabled: "1",
    completionsubmits: "1",
  },
  stickynotes: {
    visible: "-1",
    completion: "2",
    completionview: "0",
    limitstickynotes: "0",
    maxstickynotes: "0",
    viewauthor: "1",
    moveallnotes: "0",
    seeallnotes: "0",
    rotate: "0",
    votes: "0",
    limitvotes: "0",
    maxlimitvotes: "1",
    colors: "1",
    displaystickycaption: "0",
    completionstickynotesenabled: "1",
    completionstickynotes: "1",
  },
  forum: {
    visible: "-1",
    completion: "2",
    completionview: "0",
    maxattachments: "2",
    displaywordcount: "0",
    completionpostsenabled: "1",
    completionposts: "1",
    completiondiscussionsenabled: "0",
    completiondiscussions: "1",
    completionrepliesenabled: "1",
    completionreplies: "1",
    completionusegrade: "0",
    completionpassgrade: "0",
  },
};

const CHECKBOX_FIELDS = new Set([
  "completionview",
  "completionsubmit",
  "completionsubmitsenabled",
  "limitstickynotes",
  "viewauthor",
  "moveallnotes",
  "seeallnotes",
  "rotate",
  "limitvotes",
  "colors",
  "displaystickycaption",
  "completionstickynotesenabled",
  "completionpostsenabled",
  "completiondiscussionsenabled",
  "completionrepliesenabled",
  "completionusegrade",
]);

const ZERO_VALUE_FALSE_FIELDS = new Set([
  "limitstickynotes",
  "moveallnotes",
  "seeallnotes",
  "rotate",
  "limitvotes",
  "displaystickycaption",
]);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function cleanText(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function isElement(node, tagName) {
  return node?.tagName?.toUpperCase() === tagName;
}

function assertAuthenticated(url, body) {
  if (
    /lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|id=["']userName["']|EduCombinedAuthUidPwd/iu.test(
      `${url}\n${body}`,
    )
  ) {
    throw new Error(`Moodle session is not authenticated: ${url}`);
  }
}

function loadTargets() {
  const summary = JSON.parse(fs.readFileSync(SPECIAL_ACTIVITIES_PATH, "utf8"));
  const targets = (summary.activities ?? [])
    .filter((activity) => POLICIES[activity.modType])
    .map((activity) => ({
      cmid: String(activity.cmid),
      modType: String(activity.modType),
      name: String(activity.name ?? ""),
      viewUrl: String(activity.viewUrl ?? ""),
    }));

  const seen = new Set();
  return targets.filter((target) => {
    if (!target.cmid || seen.has(target.cmid)) {
      return false;
    }
    seen.add(target.cmid);
    return true;
  });
}

function extractForm(form, pageUrl) {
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

    if (isElement(element, "BUTTON")) {
      const type = (element.getAttribute("type") ?? "submit").toLowerCase();
      if (type === "submit") {
        if (!submitButton) {
          submitButton = {
            name,
            value: element.getAttribute("value") ?? element.textContent?.trim() ?? "1",
          };
        }
        continue;
      }
    }

    if (isElement(element, "SELECT")) {
      fields[name] =
        element.value
        || element.querySelector("option[selected]")?.getAttribute("value")
        || "";
      continue;
    }

    fields[name] = element.value ?? element.textContent ?? "";
  }

  return {
    actionUrl: new URL(form.getAttribute("action") || pageUrl, pageUrl).toString(),
    fields,
    submitButton,
  };
}

function preferredSubmitButton(form, fallback) {
  const button =
    form.querySelector('input[name="submitbutton2"], button[name="submitbutton2"]')
    ?? form.querySelector('input[name="submitbutton"], button[name="submitbutton"]');
  if (button) {
    return {
      name: button.getAttribute("name"),
      value: button.getAttribute("value") ?? button.textContent?.trim() ?? "1",
    };
  }
  return fallback ?? { name: "submitbutton2", value: "שמירת שינויים וחזרה למרחב־לימוד" };
}

function formError(doc) {
  return Array.from(
    doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"),
  )
    .map((node) => cleanText(node.textContent))
    .filter(Boolean)
    .join(" | ");
}

async function getSettingsForm(context, cmid) {
  const response = await context.get(`${ORIGIN}/course/modedit.php?update=${cmid}&return=1`, {
    failOnStatusCode: false,
    timeout: 120_000,
  });
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  if (!response.ok()) {
    throw new Error(`Settings page failed for ${cmid}: HTTP ${response.status()}`);
  }

  const doc = new JSDOM(body, { url: response.url() }).window.document;
  const form = doc.querySelector("form#mform1, form[action*='modedit.php']");
  if (!form) {
    writeText(path.join(OUT_DIR, `settings-no-form-${cmid}.html`), body);
    throw new Error(`Could not find settings form for ${cmid}`);
  }

  return {
    doc,
    form,
    pageUrl: response.url(),
    extracted: extractForm(form, response.url()),
  };
}

function normalizeFieldValue(field, value) {
  const text = String(value ?? "");
  if (CHECKBOX_FIELDS.has(field) && (text === "" || text === "0" || text === "false")) {
    return "0";
  }
  return text;
}

function snapshot(fields, policy) {
  return Object.fromEntries(
    Object.keys(policy).map((field) => [field, normalizeFieldValue(field, fields[field])]),
  );
}

function diffSnapshot(actual, policy) {
  return Object.entries(policy)
    .filter(([field, expected]) => normalizeFieldValue(field, actual[field]) !== String(expected))
    .map(([field, expected]) => ({
      field,
      actual: normalizeFieldValue(field, actual[field]),
      expected: String(expected),
    }));
}

function withPolicyFields(formFields, policy) {
  const fields = { ...formFields };
  for (const [field, expected] of Object.entries(policy)) {
    if (CHECKBOX_FIELDS.has(field) && String(expected) === "0") {
      if (ZERO_VALUE_FALSE_FIELDS.has(field)) {
        fields[field] = "0";
      } else {
        delete fields[field];
      }
      continue;
    }
    fields[field] = String(expected);
  }
  if (String(policy.completionusegrade ?? "") === "0") {
    delete fields.completiongradeitemnumber;
  }
  return fields;
}

async function applyPolicy(context, target) {
  const policy = POLICIES[target.modType];
  const beforeForm = await getSettingsForm(context, target.cmid);
  const before = snapshot(beforeForm.extracted.fields, policy);
  const beforeIssues = diffSnapshot(before, policy);
  const submitButton = preferredSubmitButton(
    beforeForm.form,
    beforeForm.extracted.submitButton,
  );
  const fields = withPolicyFields(beforeForm.extracted.fields, policy);
  fields[submitButton.name] = submitButton.value || "1";

  if (beforeIssues.length > 0 && !DRY_RUN) {
    const response = await context.post(beforeForm.extracted.actionUrl, {
      failOnStatusCode: false,
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        origin: ORIGIN,
        referer: beforeForm.pageUrl,
      },
      data: new URLSearchParams(fields).toString(),
      timeout: 120_000,
    });
    const body = await response.text();
    assertAuthenticated(response.url(), body);
    if (!response.ok() && response.status() !== 404) {
      writeText(
        path.join(OUT_DIR, `settings-save-error-${target.cmid}.html`),
        `URL: ${response.url()}\nSTATUS: ${response.status()}\n\n${body}`,
      );
      throw new Error(`Settings save failed for ${target.cmid}: HTTP ${response.status()}`);
    }

    if (response.ok()) {
      const submitDoc = new JSDOM(body, { url: response.url() }).window.document;
      const error = formError(submitDoc);
      if (response.url().includes("/course/modedit.php") && error) {
        throw new Error(`Settings save failed for ${target.cmid}: ${error}`);
      }
    }
  }

  const afterForm = await getSettingsForm(context, target.cmid);
  const after = snapshot(afterForm.extracted.fields, policy);
  const afterIssues = diffSnapshot(after, policy);

  return {
    ...target,
    dryRun: DRY_RUN,
    before,
    beforeIssues,
    changed: beforeIssues.length > 0,
    after,
    afterIssues,
    ok: DRY_RUN ? true : afterIssues.length === 0,
  };
}

async function main() {
  ensureDirectory(OUT_DIR);
  if (!fs.existsSync(STORAGE_STATE_PATH)) {
    throw new Error(`Missing Moodle storage state: ${STORAGE_STATE_PATH}`);
  }

  const targets = loadTargets();
  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });
  const results = [];
  try {
    for (const [index, target] of targets.entries()) {
      const result = await applyPolicy(context, target);
      results.push(result);
      writeJson(path.join(OUT_DIR, "progress.json"), {
        generatedAt: new Date().toISOString(),
        dryRun: DRY_RUN,
        processed: index + 1,
        total: targets.length,
        results,
      });
      console.log(
        `${index + 1}/${targets.length} ${target.cmid} ${target.modType} ${
          result.changed ? `CHANGED ${result.beforeIssues.length}` : "OK"
        }`,
      );
    }
  } finally {
    await context.dispose();
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    dryRun: DRY_RUN,
    total: results.length,
    changed: results.filter((result) => result.changed).length,
    ok: results.filter((result) => result.ok).length,
    remaining: results.filter((result) => !result.ok).length,
    changedByType: results.reduce((acc, result) => {
      acc[result.modType] ??= { total: 0, changed: 0, ok: 0 };
      acc[result.modType].total += 1;
      if (result.changed) acc[result.modType].changed += 1;
      if (result.ok) acc[result.modType].ok += 1;
      return acc;
    }, {}),
  };
  writeJson(path.join(OUT_DIR, "results.json"), results);
  writeJson(path.join(OUT_DIR, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));

  if (!DRY_RUN && summary.remaining > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
