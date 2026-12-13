import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = "16829";
const SECTION_ID = "216310";
const SECTION_NUMBER = "13";
const WORK_TITLE = "תהילה";
const TOPIC_URL = `${ORIGIN}/course/view.php?id=${COURSE_ID}&sectionid=${SECTION_ID}`;
const API_BASE = process.env.API_BASE ?? "http://127.0.0.1:3000";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const REPORT_PATH = path.resolve(
  process.env.REPORT_PATH ?? "output/qa/live/transfer-tehila-2026-05-25/batch-report.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/fix-tehila-topic-structure-2026-05-25",
);
const DRY_RUN = process.env.DRY_RUN === "1";
const FORCE_LOTTERY_REBUILD = process.env.FORCE_LOTTERY_REBUILD === "1";
const ONLY_LOTTERY = process.env.ONLY_LOTTERY === "1";
const ACCESS_CODES_PATH = path.resolve(
  process.env.ACCESS_CODES_PATH ?? path.join(OUT_DIR, "summary-access-codes.json"),
);

const SOURCE_LOTTERY_WORKSHEET_URL =
  "https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=1822904";

const LABELS = {
  intro: {
    title: "הקדמה ומבוא",
    icon: "🌱",
    color: "#166534",
    bg: "#f0fdf4",
    border: "#bbf7d0",
  },
  analysis: {
    title: "עיון וניתוח",
    icon: "📖",
    color: "#1d4ed8",
    bg: "#eff6ff",
    border: "#bfdbfe",
  },
  echo: {
    title: "הדהוד",
    icon: "🎤",
    color: "#7e22ce",
    bg: "#faf5ff",
    border: "#e9d5ff",
  },
  exam: {
    title: "שאלת בגרות",
    icon: "❔",
    color: "#a16207",
    bg: "#fefce8",
    border: "#fde68a",
  },
};

const SUMMARY_RE = /^שאלה מסכמת/u;

fs.mkdirSync(OUT_DIR, { recursive: true });

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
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

function htmlDecode(value) {
  return String(value ?? "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function cmidFromUrl(url) {
  const match = String(url ?? "").match(/[?&]id=(\d+)/);
  if (!match) {
    throw new Error(`Could not extract cmid from URL: ${url}`);
  }
  return match[1];
}

function worksheetNameForLesson(lessonName) {
  return `${cleanText(lessonName)} (${WORK_TITLE})`;
}

function labelHtml(label) {
  return [
    `<div dir="rtl" style="font-family: 'Assistant', Arial, sans-serif; direction: rtl; text-align: right; width: 100%; margin: 18px 0 12px auto;">`,
    `<div style="display: inline-flex; align-items: center; gap: 10px; padding: 10px 18px; border-radius: 12px; background: ${label.bg}; border: 1px solid ${label.border}; color: ${label.color}; font-size: 1.125rem; line-height: 1.4; font-weight: 800;">`,
    `<span style="font-size: 1.35rem; line-height: 1;" aria-hidden="true">${label.icon}</span>`,
    `<span>${escapeHtml(label.title)}</span>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function accessCode() {
  const marks = ["ְ", "ֱ", "ֲ", "ֳ", "ִ", "ֵ", "ֶ", "ַ", "ָ", "ֹ", "ּ"];
  const letters = "אבגדהוזחטיכלמנסעפצקרשת";
  const bytes = crypto.randomBytes(24);
  const chunks = [];
  for (let i = 0; i < 7; i += 1) {
    const letter = letters[bytes[i] % letters.length];
    const mark = marks[bytes[i + 7] % marks.length];
    chunks.push(`${letter}${mark}${bytes[i + 14].toString(16).padStart(2, "0")}`);
  }
  return `תְּהִלָּה-${chunks.join("־")}`;
}

function loadExistingCodes(summaryWorksheets) {
  const byCmid = new Map();
  if (fs.existsSync(ACCESS_CODES_PATH)) {
    for (const row of readJson(ACCESS_CODES_PATH)) {
      if (row?.cmid && row?.accessCode) {
        byCmid.set(String(row.cmid), String(row.accessCode));
      }
    }
  }

  const rows = summaryWorksheets.map((worksheet) => ({
    cmid: worksheet.cmid,
    worksheetUrl: worksheet.url,
    worksheetName: worksheet.desiredName,
    accessCode: byCmid.get(worksheet.cmid) ?? accessCode(),
  }));
  writeJson(ACCESS_CODES_PATH, rows);
  writeJson(path.join(OUT_DIR, "summary-access-codes.used.json"), rows);
  return new Map(rows.map((row) => [row.cmid, row.accessCode]));
}

function buildLotteryQuestionHtml(summary, code) {
  const title = summary.desiredName;
  return [
    `<div dir="rtl" style="font-family: 'Assistant', Arial, sans-serif; max-width: 760px; margin: 20px auto; direction: rtl; text-align: right; color: #1e293b;">`,
    `<div style="font-size: 1.125rem; line-height: 1.7; margin-bottom: 18px;">`,
    `השאלה המסכמת הוגרלה. פתחו את השיעור בקישור המצורף והזינו את קוד הגישה שמופיע כאן.`,
    `</div>`,
    `<div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 18px; margin-bottom: 22px;">`,
    `<div style="font-weight: 800; font-size: 1.125rem; margin-bottom: 8px;">${escapeHtml(title)}</div>`,
    `<div style="font-size: 1.125rem; line-height: 1.6;">קוד גישה: <strong style="direction: ltr; unicode-bidi: embed;">${escapeHtml(code)}</strong></div>`,
    `</div>`,
    `<div style="text-align: center;">`,
    `<a href="${escapeHtml(summary.url)}" target="_blank" rel="noopener noreferrer" title="פתיחת השיעור" style="display: inline-flex; align-items: center; justify-content: center; padding: 13px 30px; background: #AE641E; color: #ffffff !important; text-decoration: none !important; border-radius: 50px; font-size: 1.125rem; font-weight: 800; box-shadow: 0 4px 12px rgba(174, 100, 30, 0.25);">`,
    `<span style="margin-left: 10px; font-size: 22px;" aria-hidden="true">❔</span>פתיחת השיעור`,
    `</a>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function extractReportData() {
  const report = readJson(REPORT_PATH);
  const unit = report.units?.[0];
  if (!unit) {
    throw new Error(`No unit was found in ${REPORT_PATH}`);
  }
  const topic = unit.topic;
  const allLessons = unit.lessons ?? [];
  const teacherPage = {
    cmid: "1824375",
    name: "מדריך למורה",
    modType: "page",
  };

  const worksheets = allLessons
    .filter((lesson) => lesson.status === "success")
    .filter((lesson) => lesson.kind === "worksheet")
    .filter((lesson) => !/מדריך למורה/u.test(String(lesson.lessonName ?? "")))
    .map((lesson) => ({
      lessonId: String(lesson.lessonId),
      lessonName: cleanText(lesson.lessonName),
      numbering: Number(lesson.numbering),
      url: lesson.createdWorksheetUrl,
      cmid: cmidFromUrl(lesson.createdWorksheetUrl),
      desiredName: worksheetNameForLesson(lesson.lessonName),
    }));

  const labels = allLessons
    .filter((lesson) => lesson.createdLabelUrl)
    .map((lesson) => ({
      lessonId: String(lesson.lessonId),
      lessonName: cleanText(lesson.lessonName),
      cmid: cmidFromUrl(lesson.createdLabelUrl),
      url: lesson.createdLabelUrl,
    }));

  return {
    topic,
    teacherPage,
    worksheets,
    labels,
  };
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${url}: ${text.slice(0, 500)}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON from ${url}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function apiPost(pathname, body) {
  if (DRY_RUN) {
    return { dryRun: true, pathname, body };
  }
  return fetchJson(`${API_BASE}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body),
  });
}

async function newContext() {
  if (!fs.existsSync(STORAGE_STATE_PATH)) {
    throw new Error(`Missing Moodle storage state: ${STORAGE_STATE_PATH}`);
  }
  return request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });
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

async function getHtml(context, url, label) {
  const response = await context.get(url, { failOnStatusCode: false, timeout: 120_000 });
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  if (!response.ok()) {
    throw new Error(`${label} failed with HTTP ${response.status()} for ${url}`);
  }
  return {
    body,
    url: response.url(),
    doc: new JSDOM(body, { url: response.url() }).window.document,
  };
}

function isElement(node, tag) {
  return node && node.tagName?.toUpperCase() === tag;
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
      if (type === "submit") {
        if (!submitButton) {
          submitButton = { name, value: element.getAttribute("value") ?? "1" };
        }
        continue;
      }
    }
    if (isElement(element, "SELECT")) {
      fields[name] = element.value || element.querySelector("option[selected]")?.getAttribute("value") || "";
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
  return fallback;
}

function formError(doc) {
  const nodes = Array.from(
    doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"),
  )
    .map((node) => cleanText(node.textContent))
    .filter(Boolean);
  return nodes.join(" | ");
}

async function updateWorksheetSettings(context, cmid, updates) {
  const page = await getHtml(
    context,
    `${ORIGIN}/course/modedit.php?update=${encodeURIComponent(cmid)}&return=1`,
    `settings ${cmid}`,
  );
  const form = page.doc.querySelector("form#mform1, form[action*='modedit.php']");
  if (!form) {
    throw new Error(`Could not find settings form for ${cmid}`);
  }
  const extracted = extractForm(form, page.url);
  const submitButton = preferredSubmitButton(
    form,
    extracted.submitButton ?? { name: "submitbutton", value: "שמירת שינויים וחזרה לקורס" },
  );
  const fields = { ...extracted.fields };
  if (updates.name !== undefined) {
    fields.name = updates.name;
  }
  if (updates.attempts !== undefined) {
    fields.attempts = String(updates.attempts);
  }
  if (updates.password !== undefined) {
    fields.moeworksheetspassword = updates.password;
  }
  fields[submitButton.name] = submitButton.value || "1";

  if (DRY_RUN) {
    return { cmid, settingsUrl: page.url, updates };
  }

  const response = await context.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: ORIGIN,
      referer: page.url,
    },
    data: new URLSearchParams(fields).toString(),
    timeout: 120_000,
  });
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  if (!response.ok()) {
    if (response.status() === 404) {
      const verify = await getHtml(
        context,
        `${ORIGIN}/course/modedit.php?update=${encodeURIComponent(cmid)}&return=1`,
        `verify settings ${cmid}`,
      );
      const currentName =
        verify.doc.querySelector('input[name="name"]')?.getAttribute("value") ??
        verify.doc.querySelector('input[name="name"]')?.value ??
        "";
      const currentAttempts =
        verify.doc.querySelector('select[name="attempts"]')?.value ??
        verify.doc.querySelector('select[name="attempts"] option[selected]')?.getAttribute("value") ??
        "";
      const nameOk = updates.name === undefined || cleanText(currentName) === cleanText(updates.name);
      const attemptsOk =
        updates.attempts === undefined || String(currentAttempts) === String(updates.attempts);
      if (nameOk && attemptsOk) {
        return { cmid, settingsUrl: page.url, updates, postStatus: 404, verifiedAfterRedirectError: true };
      }
    }
    writeText(
      path.join(OUT_DIR, `settings-save-error-${cmid}.html`),
      `URL: ${response.url()}\nSTATUS: ${response.status()}\n\n${body}`,
    );
    throw new Error(`Settings save failed for ${cmid}: HTTP ${response.status()}`);
  }
  const submitDoc = new JSDOM(body, { url: response.url() }).window.document;
  const error = formError(submitDoc);
  if (response.url().includes("/course/modedit.php") && error) {
    throw new Error(`Settings save failed for ${cmid}: ${error}`);
  }
  return { cmid, settingsUrl: page.url, updates };
}

function extractActivities(html) {
  const doc = new JSDOM(html, { url: TOPIC_URL }).window.document;
  return Array.from(doc.querySelectorAll("li[id^='module-']")).map((li) => {
    const cmid = li.id.replace(/^module-/, "");
    const className = li.getAttribute("class") ?? "";
    const modType = className.match(/\bmodtype_([^\s]+)/)?.[1] ?? null;
    const name =
      li.querySelector("[data-activityname]")?.getAttribute("data-activityname") ??
      li.querySelector(".instancename")?.textContent ??
      "";
    const viewUrl = li.querySelector("a[href*='/mod/'][href*='view.php?id=']")?.href ?? null;
    return { cmid, modType, name: cleanText(name), viewUrl };
  });
}

function findMoveCopyLink(html, cmid) {
  const doc = new JSDOM(html, { url: TOPIC_URL }).window.document;
  const li = doc.querySelector(`li#module-${cmid}`);
  const href =
    li?.querySelector(`a.editing_movecm[href*='copy=${cmid}'], a[href*='copy=${cmid}']`)?.href ??
    null;
  if (!href) {
    throw new Error(`Could not find move/copy link for cmid ${cmid}`);
  }
  return href;
}

function findMoveHereBefore(html, beforeCmid) {
  const marker = `id="module-${beforeCmid}"`;
  const targetIndex = html.indexOf(marker);
  if (targetIndex < 0) {
    throw new Error(`Could not find target cmid ${beforeCmid} while moving`);
  }
  const beforeSlice = html.slice(Math.max(0, targetIndex - 30_000), targetIndex);
  const links = Array.from(beforeSlice.matchAll(/href="([^"]*(?:movehere|moveto=)[^"]*)"/gi));
  const last = links.at(-1)?.[1];
  if (!last) {
    throw new Error(`Could not find movehere link before cmid ${beforeCmid}`);
  }
  return new URL(htmlDecode(last), TOPIC_URL).toString();
}

async function moveCmidBefore(context, cmid, beforeCmid) {
  if (cmid === beforeCmid) {
    return { cmid, beforeCmid, skipped: true };
  }
  const initial = await getHtml(context, TOPIC_URL, `topic before move ${cmid}`);
  const activities = extractActivities(initial.body);
  const currentIndex = activities.findIndex((activity) => activity.cmid === cmid);
  const targetIndex = activities.findIndex((activity) => activity.cmid === beforeCmid);
  if (currentIndex >= 0 && targetIndex === currentIndex + 1) {
    return { cmid, beforeCmid, skipped: true };
  }
  const copyLink = findMoveCopyLink(initial.body, cmid);
  if (DRY_RUN) {
    return { cmid, beforeCmid, copyLink, dryRun: true };
  }
  await getHtml(context, copyLink, `start move ${cmid}`);
  const movePage = await getHtml(context, TOPIC_URL, `move target ${cmid}`);
  const moveHereLink = findMoveHereBefore(movePage.body, beforeCmid);
  await getHtml(context, moveHereLink, `finish move ${cmid}`);
  return { cmid, beforeCmid, moved: true };
}

function extractSesskey(doc, body) {
  return (
    doc.querySelector("input[name='sesskey']")?.getAttribute("value") ??
    body.match(/[?&]sesskey=([a-zA-Z0-9]+)/)?.[1] ??
    null
  );
}

function extractDefaultCategoryId(doc) {
  const href = doc.querySelector("a.addquestion[href*='category=']")?.href;
  if (href) {
    const category = new URL(href).searchParams.get("category");
    if (category) return category;
  }
  const hidden = doc.querySelector("form.addnewquestion input[name='category']")?.getAttribute("value");
  if (hidden) return hidden;
  throw new Error("Could not find default question category in worksheet edit page");
}

function extractContextId(doc) {
  const contextId = doc.querySelector('input[name="context"]')?.getAttribute("value");
  if (contextId) return contextId;
  throw new Error("Could not find worksheet context id in edit page");
}

function extractRandomAddonPage(doc) {
  const addonPage =
    doc.querySelector("a.addarandomquestion")?.getAttribute("data-addonpage") ??
    "0";
  return addonPage;
}

async function addRandomQuestionSlot(context, worksheetUrl) {
  const cmid = cmidFromUrl(worksheetUrl);
  const editPage = await getHtml(
    context,
    `${ORIGIN}/mod/moeworksheets/edit.php?cmid=${cmid}`,
    `lottery edit ${cmid}`,
  );
  const sesskey = extractSesskey(editPage.doc, editPage.body);
  if (!sesskey) {
    throw new Error(`Could not extract sesskey for ${cmid}`);
  }
  const categoryId = extractDefaultCategoryId(editPage.doc);
  const contextId = extractContextId(editPage.doc);
  const addonpage = extractRandomAddonPage(editPage.doc);
  const filtercondition = JSON.stringify({
    qpage: 0,
    cat: `${categoryId},${contextId}`,
    qperpage: "1000",
    cpage: 1,
    tabname: "editq",
    sortdata: [],
    jointype: 2,
    filter: {
      category: {
        jointype: 1,
        values: [categoryId],
        filteroptions: {
          includesubcategories: "",
        },
      },
    },
  });

  if (DRY_RUN) {
    return { cmid, categoryId, filtercondition, dryRun: true };
  }

  const response = await context.post(
    `${ORIGIN}/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=mod_moeworksheets_add_random_questions`,
    {
      failOnStatusCode: false,
      headers: {
        "content-type": "application/json; charset=UTF-8",
        origin: ORIGIN,
      },
      data: JSON.stringify([
        {
          index: 0,
          methodname: "mod_moeworksheets_add_random_questions",
          args: {
            cmid,
            addonpage,
            randomcount: "1",
            filtercondition,
            newcategory: "",
            parentcategory: "",
          },
        },
      ]),
      timeout: 120_000,
    },
  );
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  if (!response.ok()) {
    throw new Error(`Add random slot failed for ${cmid}: HTTP ${response.status()} ${body.slice(0, 300)}`);
  }
  const parsed = JSON.parse(body);
  const first = parsed[0];
  if (first?.error) {
    throw new Error(`Add random slot failed for ${cmid}: ${first.message ?? JSON.stringify(first.exception)}`);
  }
  return { cmid, categoryId, result: first?.data ?? null };
}

async function listWorksheetQuestions(worksheetUrl) {
  return apiPost("/render/moodle-worksheet-questions", { worksheetUrl });
}

async function createLotteryOpenQuestion(worksheetUrl, summary, code) {
  return apiPost("/render/moodle-worksheet-questions/create", {
    worksheetUrl,
    addonPage: 1,
    questionType: "essay",
    questionName: `הגרלת שאלה מסכמת - ${summary.desiredName}`,
    questionText: buildLotteryQuestionHtml(summary, code),
    defaultMark: 1,
    fieldValues: {
      responseformat: "editor",
      responserequired: "0",
      responsefieldlines: "5",
      attachments: "0",
      attachmentsrequired: "0",
    },
  });
}

async function deleteWorksheetSlots(worksheetUrl) {
  return apiPost("/render/moodle-worksheet-questions/delete", {
    worksheetUrl,
    deleteAll: true,
  });
}

async function ensureLotteryWorksheet(context, topic, currentActivities, summaryWorksheets, codeByCmid) {
  const existing = currentActivities.find(
    (activity) =>
      activity.modType === "moeworksheets" && /הגרלת שאלה מסכמת/u.test(activity.name),
  );

  let worksheetUrl = existing?.viewUrl ?? null;
  let cmid = existing?.cmid ?? null;
  let created = false;
  if (!worksheetUrl) {
    if (DRY_RUN) {
      return {
        cmid: "DRY_LOTTERY",
        worksheetUrl: `${ORIGIN}/mod/moeworksheets/view.php?id=DRY_LOTTERY`,
        desiredName: worksheetNameForLesson("הגרלת שאלה מסכמת"),
        created: true,
        hadRandomBefore: false,
        createdOpenQuestionCount: summaryWorksheets.length,
        randomSlot: { dryRun: true },
      };
    }
    const result = await apiPost("/render/moodle-worksheet/create-from-template", {
      createWorksheetUrl: topic.worksheetCreateUrl,
      sourceWorksheetUrl: SOURCE_LOTTERY_WORKSHEET_URL,
    });
    worksheetUrl = result.createdWorksheetUrl;
    cmid = result.createdWorksheetCmid ?? cmidFromUrl(worksheetUrl);
    created = true;
  }

  const desiredName = worksheetNameForLesson("הגרלת שאלה מסכמת");
  await updateWorksheetSettings(context, cmid, { name: desiredName, attempts: 1 });

  const beforeQuestions = created ? { questionCount: 0, questions: [] } : await listWorksheetQuestions(worksheetUrl);
  const hasRandom = (beforeQuestions.questions ?? []).some(
    (question) => question.questionType === "qtype_random",
  );

  const createdOpenQuestions = [];
  let randomSlot = null;
  if (!hasRandom || FORCE_LOTTERY_REBUILD) {
    for (const summary of summaryWorksheets) {
      const code = codeByCmid.get(summary.cmid);
      createdOpenQuestions.push(await createLotteryOpenQuestion(worksheetUrl, summary, code));
    }
    await deleteWorksheetSlots(worksheetUrl);
    randomSlot = await addRandomQuestionSlot(context, worksheetUrl);
  }

  return {
    cmid,
    worksheetUrl,
    desiredName,
    created,
    hadRandomBefore: hasRandom,
    forceRebuild: FORCE_LOTTERY_REBUILD,
    createdOpenQuestionCount: createdOpenQuestions.length,
    randomSlot,
  };
}

async function ensureLabels(topic, reportLabels, currentActivities) {
  const introLabel = reportLabels[0];
  const analysisLabel = reportLabels[1];
  const echoLabel = reportLabels[2];
  if (!introLabel || !analysisLabel || !echoLabel) {
    throw new Error("Expected three existing labels from the transfer report");
  }

  const labelPlan = {
    intro: { ...introLabel, desired: LABELS.intro },
    analysis: { ...analysisLabel, desired: LABELS.analysis },
    echo: { ...echoLabel, desired: LABELS.echo },
  };

  const updated = {};
  for (const [key, value] of Object.entries(labelPlan)) {
    await apiPost("/render/moodle-label-content", {
      labelUrl: value.url,
      labelName: value.desired.title,
      labelContentHtml: labelHtml(value.desired),
    });
    updated[key] = {
      cmid: value.cmid,
      name: value.desired.title,
      url: value.url,
    };
  }

  const existingExam = currentActivities.find(
    (activity) => activity.modType === "label" && /שאל(?:ת|ות) בגרות/u.test(activity.name),
  );
  if (existingExam) {
    await apiPost("/render/moodle-label-content", {
      labelUrl: `${ORIGIN}/mod/label/view.php?id=${existingExam.cmid}`,
      labelName: LABELS.exam.title,
      labelContentHtml: labelHtml(LABELS.exam),
    });
    updated.exam = {
      cmid: existingExam.cmid,
      name: LABELS.exam.title,
      url: `${ORIGIN}/mod/label/view.php?id=${existingExam.cmid}`,
    };
  } else {
    const result = await apiPost("/render/moodle-label-content", {
      labelUrl: topic.labelCreateUrl,
      labelName: LABELS.exam.title,
      labelContentHtml: labelHtml(LABELS.exam),
    });
    updated.exam = {
      cmid: String(result.cmid),
      name: LABELS.exam.title,
      url: result.createdLabelUrl ?? `${ORIGIN}/mod/label/view.php?id=${result.cmid}`,
    };
  }

  return updated;
}

function groupWorksheets(worksheets) {
  const intro = worksheets.filter((worksheet) => worksheet.numbering >= 1 && worksheet.numbering <= 4);
  const analysis = worksheets.filter((worksheet) => worksheet.numbering >= 5 && worksheet.numbering <= 13);
  const echo = worksheets.filter((worksheet) => worksheet.numbering >= 14 && worksheet.numbering <= 18);
  const exam = worksheets.filter((worksheet) => SUMMARY_RE.test(worksheet.lessonName));
  return { intro, analysis, echo, exam };
}

async function main() {
  const data = extractReportData();
  const groups = groupWorksheets(data.worksheets);
  const codeByCmid = loadExistingCodes(groups.exam);

  const context = await newContext();
  const actions = {
    renamedWorksheets: [],
    labels: null,
    lottery: null,
    moves: [],
    finalOrder: [],
  };

  try {
    const topicBefore = await getHtml(context, TOPIC_URL, "topic before");
    writeText(path.join(OUT_DIR, "topic-before.html"), topicBefore.body);
    const currentActivities = extractActivities(topicBefore.body);
    writeJson(path.join(OUT_DIR, "activities-before.json"), currentActivities);

    if (ONLY_LOTTERY) {
      actions.lottery = await ensureLotteryWorksheet(
        context,
        data.topic,
        currentActivities,
        groups.exam,
        codeByCmid,
      );
      const finalLotteryQuestions = await listWorksheetQuestions(actions.lottery.worksheetUrl);
      writeJson(path.join(OUT_DIR, "lottery-questions-after.json"), finalLotteryQuestions);
      const lotteryAudit = {
        dryRun: DRY_RUN,
        onlyLottery: true,
        forceRebuild: FORCE_LOTTERY_REBUILD,
        lottery: actions.lottery,
        lotteryQuestionCount: finalLotteryQuestions.questionCount,
        lotteryHasRandom: (finalLotteryQuestions.questions ?? []).some(
          (question) => question.questionType === "qtype_random",
        ),
      };
      writeJson(path.join(OUT_DIR, "final-audit.json"), lotteryAudit);
      writeJson(path.join(OUT_DIR, "actions.json"), actions);
      console.log(JSON.stringify(lotteryAudit, null, 2));
      if (!DRY_RUN && !lotteryAudit.lotteryHasRandom) {
        throw new Error(`Lottery audit failed: ${JSON.stringify(lotteryAudit)}`);
      }
      return;
    }

    actions.labels = await ensureLabels(data.topic, data.labels, currentActivities);

    for (const worksheet of data.worksheets) {
      const updates = { name: worksheet.desiredName };
      if (SUMMARY_RE.test(worksheet.lessonName)) {
        updates.password = codeByCmid.get(worksheet.cmid);
      }
      actions.renamedWorksheets.push(await updateWorksheetSettings(context, worksheet.cmid, updates));
    }

    const topicAfterLabels = await getHtml(context, TOPIC_URL, "topic after labels");
    const afterLabelActivities = extractActivities(topicAfterLabels.body);
    actions.lottery = await ensureLotteryWorksheet(
      context,
      data.topic,
      afterLabelActivities,
      groups.exam,
      codeByCmid,
    );

    const desiredOrder = [
      data.teacherPage.cmid,
      actions.labels.intro.cmid,
      ...groups.intro.map((worksheet) => worksheet.cmid),
      actions.labels.analysis.cmid,
      ...groups.analysis.map((worksheet) => worksheet.cmid),
      actions.labels.echo.cmid,
      ...groups.echo.map((worksheet) => worksheet.cmid),
      actions.labels.exam.cmid,
      actions.lottery.cmid,
      ...groups.exam.map((worksheet) => worksheet.cmid),
    ];
    writeJson(path.join(OUT_DIR, "desired-order.json"), desiredOrder);

    if (DRY_RUN) {
      const dryAudit = {
        dryRun: true,
        topicUrl: TOPIC_URL,
        worksheetCount: data.worksheets.length,
        summaryWorksheetCount: groups.exam.length,
        desiredOrder,
        labels: actions.labels,
        lottery: actions.lottery,
      };
      writeJson(path.join(OUT_DIR, "dry-run-audit.json"), dryAudit);
      writeJson(path.join(OUT_DIR, "actions.json"), actions);
      console.log(JSON.stringify(dryAudit, null, 2));
      return;
    }

    for (let i = desiredOrder.length - 2; i >= 0; i -= 1) {
      const cmid = desiredOrder[i];
      const beforeCmid = desiredOrder[i + 1];
      actions.moves.push(await moveCmidBefore(context, cmid, beforeCmid));
    }

    const topicAfter = await getHtml(context, TOPIC_URL, "topic after");
    writeText(path.join(OUT_DIR, "topic-after.html"), topicAfter.body);
    const finalActivities = extractActivities(topicAfter.body);
    actions.finalOrder = finalActivities;
    writeJson(path.join(OUT_DIR, "activities-after.json"), finalActivities);

    const finalLotteryQuestions = await listWorksheetQuestions(actions.lottery.worksheetUrl);
    writeJson(path.join(OUT_DIR, "lottery-questions-after.json"), finalLotteryQuestions);

    const expectedPrefix = desiredOrder;
    const actualPrefix = finalActivities.slice(0, expectedPrefix.length).map((activity) => activity.cmid);
    const orderMatches = expectedPrefix.every((cmid, index) => actualPrefix[index] === cmid);
    const worksheetNameIssues = finalActivities
      .filter((activity) => activity.modType === "moeworksheets")
      .filter((activity) => !activity.name.endsWith(`(${WORK_TITLE})`))
      .map((activity) => ({ cmid: activity.cmid, name: activity.name }));
    const labelPositions = {
      intro: actualPrefix.indexOf(actions.labels.intro.cmid),
      analysis: actualPrefix.indexOf(actions.labels.analysis.cmid),
      echo: actualPrefix.indexOf(actions.labels.echo.cmid),
      exam: actualPrefix.indexOf(actions.labels.exam.cmid),
      lottery: actualPrefix.indexOf(actions.lottery.cmid),
    };
    const finalAudit = {
      dryRun: DRY_RUN,
      topicUrl: TOPIC_URL,
      orderMatches,
      labelPositions,
      worksheetNameIssues,
      lotteryQuestionCount: finalLotteryQuestions.questionCount,
      lotteryHasRandom: (finalLotteryQuestions.questions ?? []).some(
        (question) => question.questionType === "qtype_random",
      ),
      activityCounts: finalActivities.reduce((acc, activity) => {
        acc[activity.modType ?? "unknown"] = (acc[activity.modType ?? "unknown"] ?? 0) + 1;
        return acc;
      }, {}),
    };
    writeJson(path.join(OUT_DIR, "final-audit.json"), finalAudit);
    writeJson(path.join(OUT_DIR, "actions.json"), actions);

    console.log(JSON.stringify(finalAudit, null, 2));
    if (!DRY_RUN && (!orderMatches || worksheetNameIssues.length > 0 || !finalAudit.lotteryHasRandom)) {
      throw new Error(`Final audit failed: ${JSON.stringify(finalAudit)}`);
    }
  } finally {
    await context.dispose();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
