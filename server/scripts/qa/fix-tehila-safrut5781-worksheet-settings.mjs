import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const ACTIVITIES_PATH = path.resolve(
  process.env.ACTIVITIES_PATH ??
    "output/qa/live/fix-tehila-topic-structure-2026-05-25/activities-after.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/fix-tehila-safrut5781-settings-2026-05-25",
);
const DRY_RUN = process.env.DRY_RUN === "1";
const UPDATE_INTRO = process.env.UPDATE_INTRO !== "0";
const HEADER_IMAGE_URL =
  process.env.HEADER_IMAGE_URL ??
  "https://artzi.lms.education.gov.il/pluginfile.php/2249336/mod_moeworksheets/intro/glishat-ruach.jpg";

const INTRO_ANALYSIS_CMIDS = new Set([
  "1824345",
  "1824346",
  "1824348",
  "1824350",
  "1824351",
  "1824352",
  "1824353",
  "1824354",
  "1824355",
  "1824356",
  "1824357",
  "1824358",
  "1824359",
]);

const INTRO_CMIDS = new Set(["1824345", "1824346", "1824348", "1824350"]);
const ANALYSIS_CMIDS = new Set([
  "1824351",
  "1824352",
  "1824353",
  "1824354",
  "1824355",
  "1824356",
  "1824357",
  "1824358",
  "1824359",
]);

const ECHO_CMIDS = new Set([
  "1824360",
  "1824361",
  "1824362",
  "1824363",
  "1824364",
]);

const SUMMARY_CMIDS = new Set([
  "1824365",
  "1824366",
  "1824367",
  "1824368",
  "1824369",
  "1824370",
  "1824371",
  "1824372",
  "1824373",
  "1824374",
]);

const LOTTERY_CMID = "1824377";

const POLICIES = {
  introAnalysis: {
    attempts: "0",
    browsersecurity: "-",
    preferredbehaviour: "adaptivenopenalty",
    shuffleanswers: "1",
    questionsperpage: "1",
    navmethod: "free",
    showblocks: "1",
  },
  echo: {
    attempts: "0",
    browsersecurity: "securewindow",
    preferredbehaviour: "adaptivenopenalty",
    shuffleanswers: "1",
    questionsperpage: "1",
    navmethod: "free",
    showblocks: "1",
  },
  summary: {
    attempts: "0",
    browsersecurity: "securewindow",
    preferredbehaviour: "deferredfeedback",
    shuffleanswers: "1",
    questionsperpage: "1",
    navmethod: "free",
    showblocks: "1",
  },
  lottery: {
    attempts: "1",
    browsersecurity: "securewindow",
    preferredbehaviour: "deferredfeedback",
    shuffleanswers: "0",
    questionsperpage: "1",
    navmethod: "free",
    showblocks: "1",
    visible: "0",
  },
};

fs.mkdirSync(OUT_DIR, { recursive: true });

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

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

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stripWorkSuffix(value) {
  return cleanText(value)
    .replace(/\s*\(תהילה\)\s*$/u, "")
    .replace(/^\d+\.\s*/u, "")
    .trim();
}

function numberingForCmid(cmid) {
  const intro = ["1824345", "1824346", "1824348", "1824350"];
  const analysis = [
    "1824351",
    "1824352",
    "1824353",
    "1824354",
    "1824355",
    "1824356",
    "1824357",
    "1824358",
    "1824359",
  ];
  const echo = ["1824360", "1824361", "1824362", "1824363", "1824364"];
  const summary = [
    "1824365",
    "1824366",
    "1824367",
    "1824368",
    "1824369",
    "1824370",
    "1824371",
    "1824372",
    "1824373",
    "1824374",
  ];
  const ordered = [...intro, ...analysis, ...echo, ...summary];
  const index = ordered.indexOf(cmid);
  return index >= 0 ? String(index + 1) : "";
}

function badgeForCmid(cmid) {
  if (INTRO_CMIDS.has(cmid)) return "🌱 הקדמה ומבוא";
  if (ANALYSIS_CMIDS.has(cmid)) return "📖 עיון וניתוח";
  if (ECHO_CMIDS.has(cmid)) return "🎤 הדהוד";
  return "❔ שאלת בגרות";
}

function buildSafrut5781IntroHtml(target) {
  const numbering = target.cmid === LOTTERY_CMID ? "" : numberingForCmid(target.cmid);
  const mainTitle = stripWorkSuffix(target.name);
  const badge = badgeForCmid(target.cmid);

  return [
    `<p><img class="img-fluid" src="${escapeHtml(HEADER_IMAGE_URL)}" alt="שירה מודרנית" width="1200" height="100"></p>`,
    `<div class="banner-container nolink" style="width: 100%; max-width: 900px; height: 320px; background-color: #f4dada; border-radius: 0px 0px 40px 40px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.1); position: relative; display: flex; flex-direction: column;">`,
    `<div class="background-overlay" style="position: absolute; top: 0; right: 0; bottom: 0; left: 0; background-image: url('https://images.unsplash.com/photo-1519791883288-dc8bd696e667?auto=format&amp;fit=crop&amp;q=80&amp;w=1000'); background-size: cover; background-position: left center; opacity: 0.35; z-index: 0; -webkit-mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); pointer-events: none;"> </div>`,
    `<div class="content" style="flex: 1; display: flex; align-items: center; justify-content: flex-start; padding: 0 60px; position: relative; z-index: 1;">`,
    `<div class="lesson-num" style="font-size: 150px; font-weight: bold; color: #a33535; margin-left: 30px; font-family: 'Times New Roman', serif; line-height: 1;">${escapeHtml(numbering || " ")}</div>`,
    `<div class="text-group" style="display: flex; flex-direction: column; text-align: right;">`,
    `<div class="sub-title nolink" style="font-size: 34px; font-weight: 400; color: #a33535; margin-bottom: -5px;"><span class="nolink">תהילה</span></div>`,
    `<div class="main-title nolink" style="font-size: 68px; font-weight: 800; color: #a33535; line-height: 1;"><span class="nolink">${escapeHtml(mainTitle)}</span></div>`,
    `</div>`,
    `</div>`,
    `<div class="badge" style="position: absolute; bottom: 20px; right: 40px; background-color: #fff; border: 1px solid #ddd; padding: 5px 15px; border-radius: 5px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 600; color: #333; box-shadow: 0 2px 5px rgba(0,0,0,0.05); z-index: 2;"><strong>${escapeHtml(badge)}</strong></div>`,
    `</div>`,
  ].join("\n");
}

function normalizeIntroHtml(value) {
  return cleanText(value)
    .replace(/\/draft\/\d+\//g, "/draft/DRAFTID/")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

function isElement(node, tagName) {
  return node && node.tagName?.toUpperCase() === tagName;
}

function classify(cmid) {
  if (INTRO_ANALYSIS_CMIDS.has(cmid)) return "introAnalysis";
  if (ECHO_CMIDS.has(cmid)) return "echo";
  if (SUMMARY_CMIDS.has(cmid)) return "summary";
  if (cmid === LOTTERY_CMID) return "lottery";
  return null;
}

function loadTargets() {
  const activities = readJson(ACTIVITIES_PATH);
  return activities
    .filter((activity) => activity.modType === "moeworksheets")
    .map((activity) => ({
      cmid: String(activity.cmid),
      name: activity.name,
      kind: classify(String(activity.cmid)),
    }))
    .filter((activity) => activity.kind);
}

function extractForm(form, pageUrl) {
  const fields = {};
  let submitButton = null;

  for (const element of Array.from(form.elements)) {
    if (
      !isElement(element, "INPUT") &&
      !isElement(element, "TEXTAREA") &&
      !isElement(element, "SELECT") &&
      !isElement(element, "BUTTON")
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
      if (type === "submit" && !submitButton) {
        submitButton = {
          name,
          value: element.getAttribute("value") ?? element.textContent?.trim() ?? "1",
        };
      }
      continue;
    }

    if (isElement(element, "SELECT")) {
      fields[name] =
        element.value || element.querySelector("option[selected]")?.getAttribute("value") || "";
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
    form.querySelector('input[name="submitbutton"], button[name="submitbutton"]') ??
    form.querySelector('input[name="submitbutton2"], button[name="submitbutton2"]');
  if (button) {
    return {
      name: button.getAttribute("name"),
      value: button.getAttribute("value") ?? button.textContent?.trim() ?? "1",
    };
  }
  return fallback ?? { name: "submitbutton", value: "שמירת שינויים וחזרה לקורס" };
}

function formError(doc) {
  return Array.from(
    doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"),
  )
    .map((node) => cleanText(node.textContent))
    .filter(Boolean)
    .join(" | ");
}

function assertAuthenticated(url, body) {
  if (
    /lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|id=["']userName["']|EduCombinedAuthUidPwd/i.test(
      `${url}\n${body}`,
    )
  ) {
    throw new Error(`Moodle session is not authenticated: ${url}`);
  }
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
    pageUrl: response.url(),
    form,
    extracted: extractForm(form, response.url()),
  };
}

function settingSnapshot(fields) {
  const normalizedIntro = cleanText(fields["introeditor[text]"]).replace(
    /\/draft\/\d+\//g,
    "/draft/DRAFTID/",
  );
  const intro = String(fields["introeditor[text]"] ?? "");
  return {
    name: cleanText(fields.name),
    introLength: String(fields["introeditor[text]"] ?? "").length,
    introPrefix: normalizedIntro.slice(0, 120),
    attempts: fields.attempts ?? "",
    browsersecurity: fields.browsersecurity ?? "",
    preferredbehaviour: fields.preferredbehaviour ?? "",
    shuffleanswers: fields.shuffleanswers ?? "",
    questionsperpage: fields.questionsperpage ?? "",
    navmethod: fields.navmethod ?? "",
    showblocks: fields.showblocks ?? "",
    visible: fields.visible ?? "",
    gradecat: fields.gradecat ?? "",
    passwordPresent: Boolean(fields.moeworksheetspassword),
    password: fields.moeworksheetspassword ?? "",
    feedbackBoundary0: fields["feedbackboundaries[0]"] ?? "",
    feedbackBoundary1: fields["feedbackboundaries[1]"] ?? "",
    feedbackText0Present: Boolean(cleanText(fields["feedbacktext[0][text]"])),
    feedbackText1Present: Boolean(cleanText(fields["feedbacktext[1][text]"])),
    introHasOldImage: intro.includes("FILE-20220901"),
    introHasGlishatImage: intro.includes("glishat-ruach"),
    introHasGavaText: intro.includes("גאווה"),
    introHasTehilaText: intro.includes("תהילה"),
    introHasSafrutBadge: intro.includes("הקדמה ומבוא")
      || intro.includes("עיון וניתוח")
      || intro.includes("הדהוד")
      || intro.includes("שאלת בגרות"),
  };
}

function diffAgainstPolicy(fields, policy) {
  return Object.entries(policy)
    .filter(([field, value]) => String(fields[field] ?? "") !== String(value))
    .map(([field, expected]) => ({
      field,
      actual: String(fields[field] ?? ""),
      expected,
    }));
}

function unchangedGuard(before, after) {
  const guardedFields = [
    "name",
    "gradecat",
    "password",
    "passwordPresent",
  ];
  return guardedFields
    .filter((field) => String(before[field] ?? "") !== String(after[field] ?? ""))
    .map((field) => ({
      field,
      before: before[field],
      after: after[field],
    }));
}

async function postSettings(context, formData, pageUrl) {
  const response = await context.post(formData.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: ORIGIN,
      referer: pageUrl,
    },
    data: new URLSearchParams(formData.fields).toString(),
    timeout: 120_000,
  });
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  return { response, body };
}

async function applyPolicy(context, target) {
  const policy = POLICIES[target.kind];
  const beforeForm = await getSettingsForm(context, target.cmid);
  const before = settingSnapshot(beforeForm.extracted.fields);
  const beforeIssues = diffAgainstPolicy(beforeForm.extracted.fields, policy);
  const submitButton = preferredSubmitButton(beforeForm.form, beforeForm.extracted.submitButton);
  const fields = { ...beforeForm.extracted.fields };
  const changes = [];

  for (const [field, value] of Object.entries(policy)) {
    if (String(fields[field] ?? "") !== String(value)) {
      changes.push({ field, from: String(fields[field] ?? ""), to: value });
      fields[field] = value;
    }
  }

  if (UPDATE_INTRO) {
    const expectedIntro = buildSafrut5781IntroHtml(target);
    if (
      normalizeIntroHtml(fields["introeditor[text]"] ?? "")
        !== normalizeIntroHtml(expectedIntro)
    ) {
      changes.push({
        field: "introeditor[text]",
        from: before.introHasOldImage ? "old-classe-live-design" : "different",
        to: "safrut-5781-design",
      });
      fields["introeditor[text]"] = expectedIntro;
      fields["introeditor[format]"] = fields["introeditor[format]"] || "1";
    }
  }

  if (changes.length > 0 && !DRY_RUN) {
    fields[submitButton.name] = submitButton.value || "1";
    const submit = await postSettings(
      context,
      { ...beforeForm.extracted, fields },
      beforeForm.pageUrl,
    );
    if (!submit.response.ok() && submit.response.status() !== 404) {
      writeText(
        path.join(OUT_DIR, `settings-save-error-${target.cmid}.html`),
        `URL: ${submit.response.url()}\nSTATUS: ${submit.response.status()}\n\n${submit.body}`,
      );
      throw new Error(`Settings save failed for ${target.cmid}: HTTP ${submit.response.status()}`);
    }

    if (submit.response.ok()) {
      const submitDoc = new JSDOM(submit.body, { url: submit.response.url() }).window.document;
      const error = formError(submitDoc);
      if (submit.response.url().includes("/course/modedit.php") && error) {
        throw new Error(`Settings save failed for ${target.cmid}: ${error}`);
      }
    }
  }

  const afterForm = await getSettingsForm(context, target.cmid);
  const after = settingSnapshot(afterForm.extracted.fields);
  const afterIssues = diffAgainstPolicy(afterForm.extracted.fields, policy);
  if (UPDATE_INTRO) {
    const expectedIntro = buildSafrut5781IntroHtml(target);
    if (
      normalizeIntroHtml(afterForm.extracted.fields["introeditor[text]"] ?? "")
        !== normalizeIntroHtml(expectedIntro)
    ) {
      afterIssues.push({
        field: "introeditor[text]",
        actual: "different",
        expected: "safrut-5781-design",
      });
    }
  }
  const guardIssues = unchangedGuard(before, after);

  return {
    cmid: target.cmid,
    name: target.name || after.name,
    kind: target.kind,
    dryRun: DRY_RUN,
    before,
    after,
    beforeIssues,
    changes,
    afterIssues,
    guardIssues,
    ok: afterIssues.length === 0 && guardIssues.length === 0,
  };
}

async function main() {
  if (!fs.existsSync(STORAGE_STATE_PATH)) {
    throw new Error(`Missing Moodle storage state: ${STORAGE_STATE_PATH}`);
  }
  const targets = loadTargets();
  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });

  const results = [];
  const progressPath = path.join(OUT_DIR, "progress.json");
  try {
    for (const target of targets) {
      const result = await applyPolicy(context, target);
      results.push(result);
      writeJson(progressPath, {
        generatedAt: new Date().toISOString(),
        dryRun: DRY_RUN,
        processed: results.length,
        total: targets.length,
        changed: results.filter((item) => item.changes.length > 0).length,
        ok: results.filter((item) => item.ok).length,
        errors: 0,
        results,
      });
      console.log(
        `${results.length}/${targets.length} ${target.cmid} ${target.kind} ${
          result.changes.length > 0 ? `CHANGED ${result.changes.length}` : "OK"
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
    changed: results.filter((item) => item.changes.length > 0).length,
    ok: results.filter((item) => item.ok).length,
    remaining: results.filter((item) => !item.ok).length,
    changesByKind: results.reduce((acc, item) => {
      acc[item.kind] ??= { total: 0, changed: 0, ok: 0 };
      acc[item.kind].total += 1;
      if (item.changes.length > 0) acc[item.kind].changed += 1;
      if (item.ok) acc[item.kind].ok += 1;
      return acc;
    }, {}),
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
