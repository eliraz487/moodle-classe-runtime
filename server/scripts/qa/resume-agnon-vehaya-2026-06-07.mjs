import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { request } from "playwright";

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const DATASET_ID = process.env.MOODLE_BATCH_DATASET_ID ?? "classe-library-3";
const UNIT_ID = process.env.MOODLE_BATCH_UNIT_IDS ?? "23578";
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_CLUSTER_OUTPUT_DIR
    ?? "output/qa/live/agnon-refresh-2026-06-07-transfer-run2",
);
const BATCH_REPORT_PATH = path.join(OUTPUT_DIR, "batch-report.json");
const RESUME_REPORT_PATH = path.join(OUTPUT_DIR, "resume-report.json");
const ACCESS_CODES_PATH = path.join(OUTPUT_DIR, "safrut5781-summary-access-codes.json");
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const SOURCE_LOTTERY_WORKSHEET_URL =
  process.env.MOODLE_BATCH_SOURCE_LOTTERY_WORKSHEET_URL
  ?? "https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=1822904";
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "1800000", 10) || 1_800_000,
);
const SCRIPT_TIMEOUT_MS = Math.max(
  REQUEST_TIMEOUT_MS,
  Number.parseInt(process.env.MOODLE_BATCH_SCRIPT_TIMEOUT_MS ?? "3600000", 10) || 3_600_000,
);

const CURRENT_SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SPECIAL_ACTIVITY_SCRIPT_PATH = path.join(CURRENT_SCRIPT_DIR, "fix-tehila-special-activities.mjs");
const SPECIAL_ACTIVITY_SETTINGS_SCRIPT_PATH = path.join(
  CURRENT_SCRIPT_DIR,
  "fix-tehila-special-activity-settings-like-gava.mjs",
);
const WORKSHEET_MARK_FIX_SCRIPT_PATH = path.join(
  CURRENT_SCRIPT_DIR,
  "fix-moodle-worksheet-equal-question-marks.mjs",
);

const SAFRUT_5781_LABELS = {
  intro: {
    badge: "🌱 הקדמה ומבוא",
    key: "intro",
    name: "הקדמה ומבוא",
    sectionKind: "intro",
  },
  analysis: {
    badge: "📖 עיון וניתוח",
    key: "analysis",
    name: "עיון וניתוח",
    sectionKind: "analysis",
  },
  echo: {
    badge: "🎤 הדהוד",
    key: "echo",
    name: "הדהוד",
    sectionKind: "echo",
  },
  exam: {
    badge: "❔ שאלת בגרות",
    key: "exam",
    name: "שאלת בגרות",
    sectionKind: "exam",
  },
};

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return null;
  }
  return readJson(filePath);
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/<style[\s\S]*?<\/style>/giu, " ")
    .replace(/<script[\s\S]*?<\/script>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/gu, " ")
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&#39;/gu, "'")
    .replace(/&amp;/gu, "&")
    .replace(/\s+/gu, " ")
    .trim();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function sanitizeSegment(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "cluster";
}

function cmidFromUrl(url) {
  return String(url ?? "").match(/[?&]id=(\d+)/u)?.[1] ?? null;
}

async function fetchText(url, init) {
  let lastError = null;
  const {
    maxAttempts = 4,
    retryBaseDelayMs = 1000,
    ...fetchInit
  } = init ?? {};
  const attemptCount = Math.max(1, Number.parseInt(String(maxAttempts), 10) || 1);
  const retryDelayMs = Math.max(0, Number.parseInt(String(retryBaseDelayMs), 10) || 0);

  for (let attempt = 1; attempt <= attemptCount; attempt += 1) {
    try {
      return await new Promise((resolve, reject) => {
        const parsed = new URL(url);
        const client = parsed.protocol === "https:" ? https : http;
        const body = fetchInit.body;
        const request = client.request(
          parsed,
          {
            method: fetchInit.method ?? "GET",
            headers: fetchInit.headers,
            timeout: REQUEST_TIMEOUT_MS,
          },
          (response) => {
            let data = "";
            response.setEncoding("utf8");
            response.on("data", (chunk) => {
              data += chunk;
            });
            response.on("end", () => {
              if (response.statusCode && response.statusCode >= 400) {
                reject(new Error(`HTTP ${response.statusCode} ${data.slice(0, 800)}`));
                return;
              }
              resolve(data);
            });
          },
        );
        request.on("timeout", () => {
          request.destroy(new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms`));
        });
        request.on("error", reject);
        if (body) {
          request.write(body);
        }
        request.end();
      });
    } catch (error) {
      lastError = error;
      if (attempt < attemptCount && retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
      }
    }
  }

  throw lastError;
}

async function fetchJson(url, init) {
  const body = await fetchText(url, init);
  return body.trim() ? JSON.parse(body) : null;
}

async function postJson(endpoint, body, init = {}) {
  return fetchJson(`${API_BASE}${endpoint}`, {
    maxAttempts: init.maxAttempts ?? 1,
    retryBaseDelayMs: init.retryBaseDelayMs ?? 5000,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function normalizeSafrut5781Title(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\u05be/gu, "-")
    .replace(/\s+/gu, " ")
    .trim();
}

function parseSafrut5781UnitNameParts(unitName) {
  const normalized = normalizeSafrut5781Title(unitName);
  const withoutPrefix = normalized.replace(/^ספרות\s+תשפ[״"']?א\s*[:|-]\s*/u, "");
  const colonIndex = withoutPrefix.indexOf(":");
  if (colonIndex <= 0) {
    return {
      categoryName: "",
      workTitle: withoutPrefix || normalized,
    };
  }

  return {
    categoryName: normalizeSafrut5781Title(withoutPrefix.slice(0, colonIndex)),
    workTitle: normalizeSafrut5781Title(withoutPrefix.slice(colonIndex + 1)) || withoutPrefix,
  };
}

function extractSafrut5781WorkTitle(unitName) {
  return parseSafrut5781UnitNameParts(unitName).workTitle;
}

function sortLessons(left, right) {
  const leftIndex = Number.isFinite(Number(left.index)) ? Number(left.index) : Number.MAX_SAFE_INTEGER;
  const rightIndex = Number.isFinite(Number(right.index)) ? Number(right.index) : Number.MAX_SAFE_INTEGER;
  if (leftIndex !== rightIndex) {
    return leftIndex - rightIndex;
  }
  return String(left.name ?? "").localeCompare(String(right.name ?? ""), "he");
}

function isTeacherGuideLesson(lesson) {
  return (
    String(lesson.lessonSectionTypeKey ?? "").trim() === "teacherGuide"
    || String(lesson.lessonSectionType ?? "").trim() === "מדריך למורה"
    || String(lesson.name ?? "").includes("מדריך למורה")
  );
}

function hasModuleQuestions(moduleXml) {
  return /<question\s+type="(?!(?:category|description)\b)/iu.test(String(moduleXml ?? ""));
}

function countModuleQuestions(moduleXml) {
  return [...String(moduleXml ?? "").matchAll(/<question\s+type="([^"]+)"/giu)]
    .filter((match) => !["category"].includes(match[1]))
    .length;
}

function countScorableModuleQuestions(moduleXml) {
  return [...String(moduleXml ?? "").matchAll(/<question\s+type="([^"]+)"/giu)]
    .filter((match) => !["category", "description"].includes(match[1]))
    .length;
}

function htmlToPlainText(value) {
  return cleanText(value);
}

function countMatches(value, regex) {
  return [...String(value ?? "").matchAll(regex)].length;
}

function detectInteractiveDocumentCandidate(raw) {
  if (!String(raw ?? "").trim()) {
    return null;
  }

  const value = String(raw ?? "");
  const hasPdf =
    /\.pdf(?:[?#"'\s<>]|$)/iu.test(value)
    || /public\/publishings\/[^"'<>\s]+\.pdf/iu.test(value);
  const hasDocumentEmbed = /<(?:iframe|object|embed)\b[\s\S]{0,500}(?:\.pdf|drive\.google\.com|docs\.google\.com)/iu.test(value);
  const linkLikeCount = countMatches(value, /<a\b|<button\b|role=["']button["']|class=["'][^"']*button/giu);
  const iframeCount = countMatches(value, /<iframe\b/giu);

  if (!hasPdf && !hasDocumentEmbed) {
    return null;
  }

  return {
    hasDocumentEmbed,
    hasPdf,
    iframeCount,
    linkLikeCount,
    reason: linkLikeCount > 1 || iframeCount > 0
      ? "interactive-document-h5p-candidate"
      : "document-embed-candidate",
  };
}

function extractModuleQuestionSummaries(moduleXml) {
  const summaries = [];
  const questionBlocks = String(moduleXml ?? "").matchAll(
    /<question\s+type="([^"]+)"[\s\S]*?<\/question>/giu,
  );
  let index = 0;
  for (const match of questionBlocks) {
    const type = match[1];
    if (type === "category") {
      continue;
    }
    index += 1;
    const name = cleanText(match[0].match(/<name>\s*<text>([\s\S]*?)<\/text>\s*<\/name>/iu)?.[1]);
    const text = cleanText(match[0].match(/<questiontext[^>]*>[\s\S]*?<text>([\s\S]*?)<\/text>/iu)?.[1]);
    summaries.push({
      index,
      name,
      textLength: text.length,
      textSample: text.slice(0, 160),
      type,
    });
  }
  return summaries;
}

function isSuspiciousQuestionText(question) {
  if (question.type === "description") {
    return false;
  }
  if (question.textLength <= 3) {
    return true;
  }
  return /^\d+\.?$/u.test(question.textSample);
}

function buildRenderedLessonQuality(rendered) {
  const moduleXml = String(rendered?.moduleXml ?? "");
  const questionSummaries = extractModuleQuestionSummaries(moduleXml);
  const emptyContentPages = (rendered?.contentPages ?? [])
    .filter((page) =>
      htmlToPlainText(page?.contentHtml ?? "").length === 0
      && !detectInteractiveDocumentCandidate(page?.contentHtml),
    )
    .map((page) => ({
      contentName: String(page?.contentName ?? ""),
      pageNumber: page?.pageNumber ?? null,
    }));
  const interactiveDocumentCandidates = [];

  for (const page of rendered?.contentPages ?? []) {
    const candidate = detectInteractiveDocumentCandidate(page?.contentHtml);
    if (candidate) {
      interactiveDocumentCandidates.push({
        ...candidate,
        contentName: String(page?.contentName ?? ""),
        pageNumber: page?.pageNumber ?? null,
        source: "contentPage",
      });
    }
  }

  const moduleCandidate = detectInteractiveDocumentCandidate(moduleXml);
  if (moduleCandidate) {
    interactiveDocumentCandidates.push({
      ...moduleCandidate,
      source: "moduleXml",
    });
  }

  return {
    contentPageCount: Array.isArray(rendered?.contentPages) ? rendered.contentPages.length : 0,
    emptyContentPages,
    interactiveDocumentCandidates,
    moduleQuestionCount: questionSummaries.length,
    scorableQuestionCount: countScorableModuleQuestions(moduleXml),
    suspiciousQuestions: questionSummaries.filter(isSuspiciousQuestionText),
  };
}

function normalizeSpecialWidgetRowsText(rows) {
  return cleanText(
    (Array.isArray(rows) ? rows : [])
      .flatMap((row) => [
        row?.promptText,
        row?.promptHtml,
        row?.title1,
        row?.title2,
        row?.like,
        row?.dislike,
        ...(Array.isArray(row?.category) ? row.category : []),
      ])
      .join(" "),
  );
}

function resolveSafrut5781LessonMode(specialWidgetRows) {
  const text = normalizeSpecialWidgetRowsText(specialWidgetRows);
  if (!text) {
    return null;
  }

  const hasAiLanguage = /בינה\s+מלאכותית|כלי\s+בינה|\bAI\b/iu.test(text);
  if (!hasAiLanguage) {
    return null;
  }

  const hasTwoChoicePaths =
    /שתי\s+אפשרויות\s+מענה/u.test(text)
    || (/מסלול\s+ראשון/u.test(text) && /מסלול\s+שני/u.test(text))
    || /באיזו\s+מן\s+הדרכים/u.test(text);
  if (hasTwoChoicePaths) {
    return {
      key: "two-choice-paths",
      name: "שני מסלולי בחירה",
      prefix: "שני מסלולי בחירה: ",
    };
  }

  const hasNoAiDeclaration =
    /ללא\s+שימוש/u.test(text)
    || /אין\s+להשתמש/u.test(text)
    || /מתחייב(?:ים)?\s+שלא\s+השתמש/u.test(text)
    || /לא\s+השתמש/u.test(text)
    || /שלא\s+השתמש/u.test(text);
  if (hasNoAiDeclaration) {
    return {
      key: "no-ai",
      name: "משימה ללא AI",
      prefix: "משימה ללא AI: ",
    };
  }

  return null;
}

function buildSafrut5781LessonDisplayName(lesson, specialWidgetRows) {
  const baseName = cleanText(lesson?.name ?? "");
  const mode = resolveSafrut5781LessonMode(specialWidgetRows);
  if (!mode?.prefix || baseName.startsWith(mode.prefix)) {
    return baseName;
  }
  return `${mode.prefix}${baseName}`;
}

function isSafrut5781AiSurveyWidgetRow(row) {
  const text = cleanText(
    [
      row?.promptText,
      row?.promptHtml,
      ...(Array.isArray(row?.category) ? row.category : []),
      row?.title1,
      row?.title2,
      row?.like,
      row?.dislike,
    ].join(" "),
  );
  return /בינה\s+מלאכותית|כלי\s+בינה|\bAI\b/iu.test(text);
}

function shouldQueueSafrut5781SpecialActivity(row) {
  return !isSafrut5781AiSurveyWidgetRow(row);
}

function withSafrut5781LessonModeLabel(baseLabel, lessonMode) {
  return baseLabel;
}

function resolveSafrut5781SectionLabel(lesson, numbering, lessonMode = null) {
  const lessonName = String(lesson?.name ?? "").trim();
  const lessonType = String(lesson?.lessonSectionType ?? "").trim();
  const combined = `${lessonType} ${lessonName}`;

  if (/שאלת\s+בגרות/u.test(combined) || String(lesson?.lessonSectionTypeKey ?? "") === "bagrut") {
    return SAFRUT_5781_LABELS.exam;
  }

  if (/הדהוד/u.test(combined) || String(lesson?.lessonSectionTypeKey ?? "") === "echo") {
    return withSafrut5781LessonModeLabel(SAFRUT_5781_LABELS.echo, lessonMode);
  }

  if (/עיון|ניתוח/u.test(combined) || String(lesson?.lessonSectionTypeKey ?? "") === "reading") {
    return SAFRUT_5781_LABELS.analysis;
  }

  if (/הקדמה|מבוא|פתיחה/u.test(combined) || String(lesson?.lessonSectionTypeKey ?? "") === "intro") {
    return SAFRUT_5781_LABELS.intro;
  }

  const numericLessonNumber = Number.parseInt(String(numbering ?? "").trim(), 10);
  if (numericLessonNumber >= 14 && numericLessonNumber <= 18) {
    return withSafrut5781LessonModeLabel(SAFRUT_5781_LABELS.echo, lessonMode);
  }
  if (numericLessonNumber >= 5 && numericLessonNumber <= 13) {
    return SAFRUT_5781_LABELS.analysis;
  }
  if (numericLessonNumber >= 1 && numericLessonNumber <= 4) {
    return SAFRUT_5781_LABELS.intro;
  }
  return SAFRUT_5781_LABELS.analysis;
}

function resolveSafrut5781SectionKind(lesson, numbering) {
  return resolveSafrut5781SectionLabel(lesson, numbering)?.sectionKind ?? "analysis";
}

function buildSafrut5781AccessCode(workTitle) {
  const marks = ["ְ", "ֱ", "ֲ", "ֳ", "ִ", "ֵ", "ֶ", "ַ", "ָ", "ֹ", "ּ"];
  const letters = "אבגדהוזחטיכלמנסעפצקרשת";
  const bytes = crypto.randomBytes(32);
  const chunks = [];
  for (let index = 0; index < 8; index += 1) {
    const letter = letters[bytes[index] % letters.length];
    const mark = marks[bytes[index + 8] % marks.length];
    chunks.push(`${letter}${mark}${bytes[index + 16].toString(16).padStart(2, "0")}`);
  }
  return `${workTitle || "גישה"}-${chunks.join("־")}`;
}

function buildAutomationMeta(unit, lesson, numbering, options = {}) {
  const sectionKind = options.sectionKind ?? resolveSafrut5781SectionKind(lesson, numbering);
  const meta = {
    cluster: unit.cluster ?? null,
    lessonModeKey: options.lessonMode?.key ?? null,
    lessonModeName: options.lessonMode?.name ?? null,
    lessonType: lesson.lessonSectionType ?? lesson.name ?? null,
    numbering: Number.isInteger(numbering) && numbering > 0 ? String(numbering) : null,
    pair: unit.pair ?? null,
    profile: "safrut5781",
    sectionKind,
    unitName: unit.name ?? null,
    workTitle: options.lessonDisplayName ?? lesson.name ?? null,
  };
  if (options.accessCode) {
    meta.accessCode = options.accessCode;
  }
  return meta;
}

function buildSafrut5781LotteryQuestionHtml(summary) {
  return [
    `<div dir="rtl" style="font-family: 'Assistant', Arial, sans-serif; max-width: 760px; margin: 20px auto; direction: rtl; text-align: right; color: #1e293b;">`,
    `<div style="font-size: 1.125rem; line-height: 1.7; margin-bottom: 18px;">`,
    `השאלה המסכמת הוגרלה. פתחו את השיעור בקישור המצורף והזינו את קוד הגישה שמופיע כאן.`,
    `</div>`,
    `<div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 18px; margin-bottom: 22px;">`,
    `<div style="font-weight: 800; font-size: 1.125rem; margin-bottom: 8px;">${escapeHtml(summary.name)}</div>`,
    `<div style="font-size: 1.125rem; line-height: 1.6;">קוד גישה: <strong style="direction: ltr; unicode-bidi: embed;">${escapeHtml(summary.accessCode)}</strong></div>`,
    `</div>`,
    `<div style="text-align: center;">`,
    `<a href="${escapeHtml(summary.url)}" target="_blank" rel="noopener noreferrer" title="פתיחת השיעור" style="display: inline-flex; align-items: center; justify-content: center; padding: 13px 30px; background: #AE641E; color: #ffffff !important; text-decoration: none !important; border-radius: 50px; font-size: 1.125rem; font-weight: 800; box-shadow: 0 4px 12px rgba(174, 100, 30, 0.25);">`,
    `<span style="margin-left: 10px; font-size: 22px;" aria-hidden="true">❔</span>פתיחת השיעור`,
    `</a>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function cssAttr(value) {
  return String(value ?? "").replace(/["\\]/gu, "\\$&");
}

function selectTopicSection(doc, sectionId, sectionNumber = "") {
  const safeSectionId = cssAttr(sectionId);
  const safeSectionNumber = cssAttr(sectionNumber);
  return (
    doc.querySelector(`li.sectionid-${safeSectionId}`)
    ?? (safeSectionNumber ? doc.querySelector(`li.section[data-sectionid="${safeSectionNumber}"]`) : null)
    ?? (safeSectionNumber ? doc.querySelector(`#section-${safeSectionNumber}`) : null)
    ?? doc.querySelector(`[data-sectionid="${safeSectionId}"]`)
    ?? doc.querySelector(`#section-${safeSectionId}`)
    ?? doc.querySelector("li.section.main")
    ?? doc
  );
}

async function getTopicActivities(topicUrl, sectionId, sectionNumber = "") {
  const context = await request.newContext({
    storageState: fs.existsSync(STORAGE_STATE_PATH) ? STORAGE_STATE_PATH : undefined,
    extraHTTPHeaders: {
      "User-Agent": "classe-automation-qa-resume/1.0",
    },
  });
  try {
    const editUrl = `${topicUrl}${topicUrl.includes("?") ? "&" : "?"}notifyeditingon=1`;
    const response = await context.get(editUrl, { timeout: REQUEST_TIMEOUT_MS });
    const body = await response.text();
    if (!response.ok()) {
      throw new Error(`Moodle topic fetch failed ${response.status()}: ${body.slice(0, 500)}`);
    }
    const doc = new JSDOM(body, { url: topicUrl }).window.document;
    const section = selectTopicSection(
      doc,
      sectionId,
      sectionNumber,
    );
    return Array.from(section.querySelectorAll("li[id^='module-']")).map((li) => {
      const cmid = li.id.replace(/^module-/, "");
      const className = li.getAttribute("class") ?? "";
      const modType = className.match(/\bmodtype_([^\s]+)/u)?.[1] ?? null;
      const rawName =
        li.querySelector("[data-activityname]")?.getAttribute("data-activityname")
        ?? li.querySelector(".instancename")?.textContent
        ?? "";
      const viewUrl = li.querySelector("a[href*='/mod/'][href*='view.php?id=']")?.href ?? null;
      return {
        cmid,
        modType,
        name: cleanText(rawName),
        viewUrl,
      };
    });
  } finally {
    await context.dispose();
  }
}

function findExistingWorksheet(activities, numbering, lessonDisplayName, workTitle) {
  const candidates = activities.filter((activity) => activity.modType === "moeworksheets");
  const nameNeedles = [
    `${numbering}. ${lessonDisplayName}`,
    `${numbering}. ${lessonDisplayName} (${workTitle})`,
  ].map(cleanText);
  return candidates.find((activity) => {
    const name = cleanText(activity.name);
    return nameNeedles.some((needle) => name.includes(needle));
  }) ?? null;
}

function labelExists(activities, labelName) {
  return activities.some((activity) =>
    activity.modType === "label"
    && cleanText(activity.name).includes(cleanText(labelName)),
  );
}

function loadRenderedArtifactsByLessonId() {
  const renderedRoot = path.join(OUTPUT_DIR, "rendered-lessons");
  const unitDirs = fs.readdirSync(renderedRoot)
    .map((entry) => path.join(renderedRoot, entry))
    .filter((entry) => fs.statSync(entry).isDirectory());
  if (unitDirs.length === 0) {
    throw new Error(`No rendered lesson artifacts found under ${renderedRoot}`);
  }

  const artifacts = new Map();
  for (const unitDir of unitDirs) {
    for (const entry of fs.readdirSync(unitDir)) {
      const artifactDir = path.join(unitDir, entry);
      if (!fs.statSync(artifactDir).isDirectory()) {
        continue;
      }
      const metaPath = path.join(artifactDir, "meta.json");
      if (!fs.existsSync(metaPath)) {
        continue;
      }
      const meta = readJson(metaPath);
      artifacts.set(String(meta.lessonId), {
        artifactDir,
        contentPages: readJsonIfExists(path.join(artifactDir, "content-pages.json")) ?? [],
        meta,
        moduleXml: fs.readFileSync(path.join(artifactDir, "module.xml"), "utf8"),
        specialWidgetRows: readJsonIfExists(path.join(artifactDir, "special-widgets.json")) ?? [],
      });
    }
  }
  return artifacts;
}

async function listWorksheetQuestions(worksheetUrl) {
  return postJson("/render/moodle-worksheet-questions", { worksheetUrl }, { maxAttempts: 1 });
}

async function listWorksheetContentPages(worksheetUrl) {
  return postJson("/render/moodle-worksheet-content-pages", { worksheetUrl }, { maxAttempts: 1 });
}

async function verifyWorksheetCounts(worksheetUrl) {
  const [questions, contentPages] = await Promise.all([
    listWorksheetQuestions(worksheetUrl),
    listWorksheetContentPages(worksheetUrl),
  ]);
  return {
    contentPageCount:
      Number(contentPages?.contentCount ?? contentPages?.contentPages?.length ?? 0) || 0,
    questionCount:
      Number(questions?.questionCount ?? questions?.questions?.length ?? 0) || 0,
  };
}

async function createSectionLabel(labelCreateUrl, meta) {
  return postJson(
    "/render/moodle-label-content",
    {
      labelAutomationMeta: meta,
      labelUrl: labelCreateUrl,
    },
    {
      maxAttempts: 4,
      retryBaseDelayMs: 5000,
    },
  );
}

async function createWorksheet(worksheetCreateUrl, rendered, meta) {
  return postJson(
    "/render/moodle-worksheet/full-sync",
    {
      contentPages: rendered.contentPages,
      moduleXml: rendered.moduleXml,
      prepareExternalActivities: false,
      relaxedMatching: true,
      respectPageNumbers: true,
      worksheetExaminerInstructions: meta,
      worksheetUrl: worksheetCreateUrl,
    },
    {
      maxAttempts: 1,
    },
  );
}

async function createWorksheetFromTemplate(createWorksheetUrl, sourceWorksheetUrl, worksheetExaminerInstructions) {
  return postJson(
    "/render/moodle-worksheet/create-from-template",
    {
      createWorksheetUrl,
      sourceWorksheetUrl,
      worksheetExaminerInstructions,
    },
    {
      maxAttempts: 4,
      retryBaseDelayMs: 5000,
    },
  );
}

async function updateWorksheetExaminerInstructions(worksheetUrl, meta) {
  return postJson("/render/moodle-worksheet/examiner-instructions", {
    worksheetExaminerInstructions: meta,
    worksheetUrl,
  });
}

async function createWorksheetQuestion(worksheetUrl, question) {
  return postJson("/render/moodle-worksheet-questions/create", {
    worksheetUrl,
    ...question,
  });
}

async function deleteWorksheetQuestions(worksheetUrl) {
  return postJson("/render/moodle-worksheet-questions/delete", {
    deleteAll: true,
    worksheetUrl,
  });
}

async function addWorksheetRandomQuestion(worksheetUrl) {
  return postJson("/render/moodle-worksheet-questions/add-random", {
    randomCount: 1,
    worksheetUrl,
  });
}

async function createLotteryWorksheet(topic, unit, summaryWorksheets) {
  const lotteryMeta = buildAutomationMeta(
    unit,
    {
      lessonSectionType: "שאלת בגרות",
      name: "הגרלת שאלה מסכמת",
    },
    null,
    {
      sectionKind: "lottery",
    },
  );
  const created = await createWorksheetFromTemplate(
    topic.worksheetCreateUrl,
    SOURCE_LOTTERY_WORKSHEET_URL,
  );
  const worksheetUrl = created.createdWorksheetUrl;
  const settingsUpdate = await updateWorksheetExaminerInstructions(worksheetUrl, lotteryMeta);
  const createdOpenQuestions = [];

  for (const summary of summaryWorksheets) {
    const questionResult = await createWorksheetQuestion(worksheetUrl, {
      addonPage: 1,
      defaultMark: 1,
      fieldValues: {
        attachments: "0",
        attachmentsrequired: "0",
        responsefieldlines: "5",
        responseformat: "editor",
        responserequired: "0",
      },
      questionName: `הגרלת שאלה מסכמת - ${summary.name}`,
      questionText: buildSafrut5781LotteryQuestionHtml(summary),
      questionType: "essay",
    });
    createdOpenQuestions.push({
      afterQuestionCount: questionResult.afterQuestionCount,
      createdQuestions: questionResult.createdQuestions,
      name: summary.name,
    });
  }

  const deleteResult = await deleteWorksheetQuestions(worksheetUrl);
  const randomSlot = await addWorksheetRandomQuestion(worksheetUrl);

  return {
    createdOpenQuestionCount: createdOpenQuestions.length,
    createdOpenQuestions,
    createdWorksheetCmid: created.createdWorksheetCmid,
    createdWorksheetName: settingsUpdate.worksheetName ?? `הגרלת שאלה מסכמת (${extractSafrut5781WorkTitle(unit.name)})`,
    createdWorksheetUrl: worksheetUrl,
    deletedSlotCount: deleteResult.deletedCount,
    randomSlot,
    sourceWorksheetSettingsUrl: created.sourceWorksheetSettingsUrl,
  };
}

function runNodeScript(scriptPath, env, label, args = []) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      ...env,
    },
    timeout: SCRIPT_TIMEOUT_MS,
  });

  return {
    exitCode: result.status,
    label,
    ok: result.status === 0,
    signal: result.signal,
    stderr: String(result.stderr ?? "").slice(-4000),
    stdout: String(result.stdout ?? "").slice(-4000),
  };
}

function buildSourceWidgetsPath(unit) {
  return path.join(
    OUTPUT_DIR,
    "special-activities",
    `${sanitizeSegment(unit.name)}-${sanitizeSegment(unit.id)}`,
    "source-special-widgets.json",
  );
}

function runSpecialActivities(topic, unit, unitResult, sourceRows) {
  const workTitle = extractSafrut5781WorkTitle(unit.name);
  const outputBase = path.dirname(buildSourceWidgetsPath(unit));
  const sourceWidgetsPath = path.join(outputBase, "source-special-widgets.json");
  const miniReportPath = path.join(outputBase, "batch-report.unit.json");
  const specialOutDir = path.join(outputBase, "activities");
  const settingsOutDir = path.join(outputBase, "activity-settings");

  ensureDirectory(outputBase);
  writeJson(sourceWidgetsPath, sourceRows);
  writeJson(miniReportPath, {
    apiBase: API_BASE,
    clusterName: "",
    clusterUrl: "https://artzi.lms.education.gov.il/course/view.php?id=16829&sectionid=215336",
    datasetId: DATASET_ID,
    generatedAt: new Date().toISOString(),
    safrut5781Mode: true,
    unitCount: 1,
    units: [unitResult],
  });

  const specialRun = runNodeScript(
    SPECIAL_ACTIVITY_SCRIPT_PATH,
    {
      COURSE_ID: "16829",
      OUT_DIR: specialOutDir,
      OUTPUT_SLUG: sanitizeSegment(workTitle || unit.name),
      SECTION_ID: topic.createdTopicSectionId,
      SECTION_NUMBER: topic.createdTopicSectionNumber,
      MOODLE_SPECIAL_ACTIVITY_PLACEMENT:
        process.env.MOODLE_SPECIAL_ACTIVITY_PLACEMENT ?? "grouped",
      SOURCE_WIDGETS_PATH: sourceWidgetsPath,
      TRANSFER_REPORT_PATH: miniReportPath,
      WORK_TITLE: workTitle,
    },
    "special-activities-resume",
  );

  const settingsRun = specialRun.ok
    ? runNodeScript(
        SPECIAL_ACTIVITY_SETTINGS_SCRIPT_PATH,
        {
          OUT_DIR: settingsOutDir,
          SPECIAL_ACTIVITIES_PATH: path.join(specialOutDir, "summary.json"),
        },
        "special-activity-settings-resume",
      )
    : null;

  return {
    miniReportPath,
    settingsOutDir,
    settingsRun,
    specialOutDir,
    specialRun,
    sourceWidgetCount: sourceRows.length,
    sourceWidgetsPath,
  };
}

function runWorksheetMarkFix(unit, unitResult) {
  const targets = [];
  for (const lesson of unitResult.lessons ?? []) {
    if (!lesson?.createdWorksheetUrl) {
      continue;
    }
    targets.push({
      cluster: "",
      cmid: cmidFromUrl(lesson.createdWorksheetUrl),
      lessonId: lesson.lessonId ?? null,
      lessonName: lesson.createdWorksheetName ?? lesson.lessonName ?? null,
      numbering: lesson.numbering ?? null,
      unitId: unitResult.unitId ?? unit.id ?? null,
      unitName: unitResult.unitName ?? unit.name ?? null,
      worksheetUrl: lesson.createdWorksheetUrl,
    });
  }

  if (unitResult.lotteryWorksheet?.createdWorksheetUrl) {
    targets.push({
      cluster: "",
      cmid: cmidFromUrl(unitResult.lotteryWorksheet.createdWorksheetUrl),
      lessonId: "summary-lottery",
      lessonName: unitResult.lotteryWorksheet.createdWorksheetName ?? "הגרלת שאלה מסכמת",
      numbering: null,
      unitId: unitResult.unitId ?? unit.id ?? null,
      unitName: unitResult.unitName ?? unit.name ?? null,
      worksheetUrl: unitResult.lotteryWorksheet.createdWorksheetUrl,
    });
  }

  const outputBase = path.join(
    OUTPUT_DIR,
    "worksheet-marks",
    `${sanitizeSegment(unit.name)}-${sanitizeSegment(unit.id)}`,
  );
  const targetsPath = path.join(outputBase, "targets.json");
  const fixOutDir = path.join(outputBase, "fix");
  ensureDirectory(outputBase);
  writeJson(targetsPath, {
    generatedAt: new Date().toISOString(),
    includedClusters: [""],
    targets,
  });

  const markFixRun = runNodeScript(
    WORKSHEET_MARK_FIX_SCRIPT_PATH,
    {
      MOODLE_HEADLESS: process.env.MOODLE_HEADLESS ?? "true",
    },
    "worksheet-mark-fix-resume",
    [
      "--report-path",
      targetsPath,
      "--output-dir",
      fixOutDir,
    ],
  );

  return {
    fixOutDir,
    markFixRun,
    targetCount: targets.length,
    targetsPath,
  };
}

function addQualityIssue(issues, severity, code, message, extra = {}) {
  issues.push({
    code,
    message,
    severity,
    ...extra,
  });
}

function buildUnitAutomationQuality(unitResult) {
  const issues = [];
  for (const lesson of unitResult.lessons ?? []) {
    const expectedScorable = Number(lesson.renderQuality?.scorableQuestionCount ?? 0);
    const expectedContent = Number(lesson.renderQuality?.contentPageCount ?? 0);
    const finalQuestions = Number(lesson.finalQuestionCount ?? 0);
    const finalContent = Number(lesson.finalContentCount ?? 0);
    const lessonRef = {
      lessonId: lesson.lessonId,
      lessonName: lesson.createdWorksheetName ?? lesson.lessonName,
      numbering: lesson.numbering,
    };

    if (lesson.status === "error") {
      addQualityIssue(issues, "error", "lesson-sync-error", lesson.error ?? "Lesson failed", lessonRef);
    }
    if (lesson.kind === "worksheet" && expectedScorable > 0 && finalQuestions === 0) {
      addQualityIssue(issues, "error", "worksheet-empty-after-sync", "Worksheet has no Moodle questions.", {
        ...lessonRef,
        expectedScorable,
        finalQuestions,
      });
    }
    if (lesson.kind === "worksheet" && expectedContent > 0 && finalContent === 0) {
      addQualityIssue(issues, "warning", "worksheet-content-not-created", "Rendered content pages were not created.", {
        ...lessonRef,
        expectedContent,
        finalContent,
      });
    }
    for (const question of lesson.renderQuality?.suspiciousQuestions ?? []) {
      addQualityIssue(issues, "warning", "suspicious-question-text", "Question may be numbering-only.", {
        ...lessonRef,
        question,
      });
    }
    for (const page of lesson.renderQuality?.emptyContentPages ?? []) {
      addQualityIssue(issues, "warning", "empty-rendered-content-page", "Rendered content page is empty.", {
        ...lessonRef,
        page,
      });
    }
    for (const candidate of lesson.renderQuality?.interactiveDocumentCandidates ?? []) {
      addQualityIssue(issues, "info", candidate.reason, "Classe content includes PDF/document embedding that may require H5P-style handling or manual review.", {
        ...lessonRef,
        candidate,
      });
    }
  }

  const special = unitResult.specialActivities;
  if (special?.error || special?.specialRun?.ok === false || special?.settingsRun?.ok === false) {
    addQualityIssue(
      issues,
      "error",
      "special-activities-postprocess-failed",
      special.error || special.specialRun?.stderr || special.settingsRun?.stderr || "Special activity postprocessor failed.",
    );
  }
  const specialSummary = readJsonIfExists(
    special?.specialOutDir ? path.join(special.specialOutDir, "summary.json") : "",
  );
  if (specialSummary) {
    const expected = Number(specialSummary.activityEligibleCount ?? 0);
    const actual = Array.isArray(specialSummary.activities)
      ? specialSummary.activities.filter((activity) => activity?.cmid && !activity?.skipped).length
      : 0;
    if (expected !== actual) {
      addQualityIssue(issues, "warning", "special-activity-count-mismatch", "External activity count differs.", {
        actual,
        expected,
      });
    }
    if (specialSummary.activityPlacement?.grouped === false) {
      addQualityIssue(issues, "warning", "special-activities-placement-mismatch", "External activities were not grouped.", {
        placement: specialSummary.activityPlacement,
      });
    }
  }

  const settingsSummary = readJsonIfExists(
    special?.settingsOutDir ? path.join(special.settingsOutDir, "summary.json") : "",
  );
  if (settingsSummary && Number(settingsSummary.remaining ?? 0) > 0) {
    addQualityIssue(issues, "warning", "special-activity-settings-mismatch", "Some external activity settings still differ.", {
      remaining: settingsSummary.remaining,
    });
  }

  if (unitResult.worksheetMarkFix?.error || unitResult.worksheetMarkFix?.markFixRun?.ok === false) {
    addQualityIssue(
      issues,
      "warning",
      "worksheet-mark-normalization-failed",
      unitResult.worksheetMarkFix.error
        || unitResult.worksheetMarkFix.markFixRun?.stderr
        || "Worksheet mark normalization failed.",
    );
  }

  const countsBySeverity = issues.reduce((acc, issue) => {
    acc[issue.severity] = (acc[issue.severity] ?? 0) + 1;
    return acc;
  }, {});

  return {
    countsBySeverity,
    generatedAt: new Date().toISOString(),
    issueCount: issues.length,
    issues,
    ok: !issues.some((issue) => issue.severity === "error"),
  };
}

async function main() {
  const batchReport = readJson(BATCH_REPORT_PATH);
  const unitResult = batchReport.units?.[0];
  if (!unitResult?.topic) {
    throw new Error(`Missing topic in ${BATCH_REPORT_PATH}`);
  }

  const unit = {
    categoryName: unitResult.categoryName,
    cluster: unitResult.cluster ?? null,
    id: unitResult.unitId,
    name: unitResult.unitName,
    pair: unitResult.pair ?? null,
    workTitle: unitResult.workTitle,
  };
  const workTitle = extractSafrut5781WorkTitle(unit.name);
  const artifactsByLessonId = loadRenderedArtifactsByLessonId();
  const lessons = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units/${encodeURIComponent(UNIT_ID)}/lessons`);
  const orderedLessons = (Array.isArray(lessons) ? lessons : [])
    .filter((lesson) => !isTeacherGuideLesson(lesson))
    .sort(sortLessons);
  const numberingByLessonId = new Map(
    orderedLessons.map((lesson, index) => [String(lesson.id), index + 1]),
  );
  const lessonById = new Map(orderedLessons.map((lesson) => [String(lesson.id), lesson]));

  const report = {
    ...batchReport,
    resumedAt: new Date().toISOString(),
    resumeSourceReportPath: BATCH_REPORT_PATH,
  };
  const resumeUnit = {
    ...unitResult,
    lessons: [...(unitResult.lessons ?? [])],
  };
  report.units = [resumeUnit];

  let activities = await getTopicActivities(
    unitResult.topic.createdTopicUrl,
    unitResult.topic.createdTopicSectionId,
    unitResult.topic.createdTopicSectionNumber,
  );
  let lastSectionLabelKey = "analysis";
  const accessCodes = readJsonIfExists(ACCESS_CODES_PATH) ?? [];
  const accessCodeByLessonId = new Map(
    accessCodes.map((entry) => [String(entry.lessonId), entry.accessCode]),
  );

  const completedLessonIds = new Set(
    resumeUnit.lessons
      .filter((lesson) => lesson.status === "success" && lesson.kind === "worksheet")
      .map((lesson) => String(lesson.lessonId)),
  );
  const sourceRows = [];

  function queueSpecialRowsForLesson(lessonResult, rendered, numbering) {
    const worksheetCmid =
      lessonResult.createdWorksheetCmid
      ?? cmidFromUrl(lessonResult.createdWorksheetUrl);
    const rows = (rendered.specialWidgetRows ?? []).filter(shouldQueueSafrut5781SpecialActivity);
    if (worksheetCmid && rows.length > 0) {
      sourceRows.push(...rows.map((row) => ({
        ...row,
        numbering,
        worksheetCmid,
      })));
      lessonResult.specialWidgetSourceCount = rendered.specialWidgetRows.length;
      lessonResult.specialWidgetCount = rows.length;
    } else if ((rendered.specialWidgetRows ?? []).length > 0) {
      lessonResult.specialWidgetSourceCount = rendered.specialWidgetRows.length;
      lessonResult.specialWidgetCount = 0;
    }
  }

  for (const lessonResult of resumeUnit.lessons) {
    const rendered = artifactsByLessonId.get(String(lessonResult.lessonId));
    if (!rendered || !lessonResult.createdWorksheetUrl) {
      continue;
    }
    queueSpecialRowsForLesson(lessonResult, rendered, lessonResult.numbering);
  }

  for (const lesson of orderedLessons) {
    const lessonId = String(lesson.id);
    const numbering = numberingByLessonId.get(lessonId);
    const rendered = artifactsByLessonId.get(lessonId);
    if (!rendered || !hasModuleQuestions(rendered.moduleXml)) {
      continue;
    }

    const specialWidgetRows = rendered.specialWidgetRows ?? [];
    const lessonMode = resolveSafrut5781LessonMode(specialWidgetRows);
    const lessonDisplayName = buildSafrut5781LessonDisplayName(lesson, specialWidgetRows);
    const sectionKind = resolveSafrut5781SectionKind(lesson, numbering);
    const accessCode = sectionKind === "exam"
      ? accessCodeByLessonId.get(lessonId) ?? buildSafrut5781AccessCode(workTitle)
      : null;
    const meta = buildAutomationMeta(unit, lesson, numbering, {
      accessCode,
      lessonDisplayName,
      lessonMode,
      sectionKind,
    });

    let lessonResult = resumeUnit.lessons.find((entry) => String(entry.lessonId) === lessonId);
    const createdAtStart = Boolean(lessonResult);
    if (createdAtStart && lessonResult?.kind === "worksheet") {
      continue;
    }

    const existing = findExistingWorksheet(activities, numbering, lessonDisplayName, workTitle);
    const startedAt = Date.now();
    lessonResult = {
      lessonId,
      lessonName: lesson.name,
      numbering,
      status: "success",
      kind: "worksheet",
      payloadCount: rendered.meta.payloadCount ?? null,
      taskCount: rendered.meta.taskCount ?? null,
      createdLabelName: null,
      createdLabelUrl: null,
      createdPageName: null,
      createdPageUrl: null,
      createdWorksheetName: null,
      createdWorksheetUrl: null,
      finalQuestionCount: 0,
      finalContentCount: 0,
      durationMs: null,
      renderedFromCache: true,
      renderArtifactDir: rendered.artifactDir,
      worksheetSyncDurationMs: null,
      worksheetSyncStepDurationsMs: null,
      error: null,
      sectionKind,
      renderQuality: buildRenderedLessonQuality(rendered),
    };
    if (lessonMode) {
      lessonResult.lessonMode = lessonMode;
      lessonResult.lessonDisplayName = lessonDisplayName;
    }
    if (accessCode) {
      lessonResult.accessCode = accessCode;
      if (!accessCodeByLessonId.has(lessonId)) {
        accessCodes.push({
          accessCode,
          lessonId,
          lessonName: String(lesson.name ?? ""),
          unitId: String(unit.id ?? ""),
          unitName: String(unit.name ?? ""),
        });
        accessCodeByLessonId.set(lessonId, accessCode);
      }
    }

    try {
      const sectionLabel = resolveSafrut5781SectionLabel(lesson, numbering, lessonMode);
      if (sectionLabel && sectionLabel.key !== lastSectionLabelKey) {
        if (labelExists(activities, sectionLabel.name)) {
          lessonResult.createdLabelName = sectionLabel.name;
          lastSectionLabelKey = sectionLabel.key;
        } else {
          console.log(`label ${sectionLabel.name}`);
          const labelResult = await createSectionLabel(unitResult.topic.labelCreateUrl, meta);
          lessonResult.createdLabelName = labelResult.createdLabelName ?? sectionLabel.name;
          lessonResult.createdLabelUrl = labelResult.createdLabelUrl ?? null;
          lastSectionLabelKey = sectionLabel.key;
          activities = await getTopicActivities(
            unitResult.topic.createdTopicUrl,
            unitResult.topic.createdTopicSectionId,
            unitResult.topic.createdTopicSectionNumber,
          );
        }
      }

      if (existing?.viewUrl) {
        console.log(`reuse existing worksheet ${numbering}. ${lessonDisplayName}`);
        const counts = await verifyWorksheetCounts(existing.viewUrl);
        lessonResult.createdWorksheetName = existing.name;
        lessonResult.createdWorksheetUrl = existing.viewUrl;
        lessonResult.createdWorksheetCmid = existing.cmid;
        lessonResult.finalQuestionCount = counts.questionCount;
        lessonResult.finalContentCount = counts.contentPageCount;
      } else {
        console.log(`create worksheet ${numbering}. ${lessonDisplayName}`);
        const worksheetResult = await createWorksheet(unitResult.topic.worksheetCreateUrl, rendered, meta);
        lessonResult.createdWorksheetName = worksheetResult.worksheetCreatedName;
        lessonResult.createdWorksheetUrl = worksheetResult.worksheetCreatedUrl;
        lessonResult.createdWorksheetCmid = cmidFromUrl(worksheetResult.worksheetCreatedUrl);
        lessonResult.finalQuestionCount = worksheetResult.finalQuestionCount;
        lessonResult.finalContentCount = worksheetResult.finalContentCount;
        lessonResult.worksheetSyncDurationMs = worksheetResult.durationMs ?? null;
        lessonResult.worksheetSyncStepDurationsMs = worksheetResult.syncStepDurationsMs ?? null;
      }

      queueSpecialRowsForLesson(lessonResult, rendered, numbering);
      completedLessonIds.add(lessonId);
    } catch (error) {
      lessonResult.status = "error";
      lessonResult.error = String(error instanceof Error ? error.message : error);
    } finally {
      lessonResult.durationMs = Date.now() - startedAt;
      if (!createdAtStart) {
        resumeUnit.lessons.push(lessonResult);
      }
      resumeUnit.lessons.sort((left, right) => {
        if (left.numbering == null && right.numbering != null) {
          return -1;
        }
        if (left.numbering != null && right.numbering == null) {
          return 1;
        }
        return Number(left.numbering ?? 0) - Number(right.numbering ?? 0);
      });
      writeJson(RESUME_REPORT_PATH, report);
      writeJson(ACCESS_CODES_PATH, accessCodes);
    }
  }

  const summaryWorksheets = resumeUnit.lessons
    .filter((lesson) =>
      lesson.status === "success"
      && lesson.kind === "worksheet"
      && lesson.sectionKind === "exam"
      && lesson.createdWorksheetUrl
      && lesson.accessCode,
    )
    .map((lesson) => ({
      accessCode: lesson.accessCode,
      name: lesson.createdWorksheetName || lesson.lessonName,
      url: lesson.createdWorksheetUrl,
    }));

  activities = await getTopicActivities(
    unitResult.topic.createdTopicUrl,
    unitResult.topic.createdTopicSectionId,
    unitResult.topic.createdTopicSectionNumber,
  );
  const existingLottery = activities.find((activity) =>
    activity.modType === "moeworksheets"
    && /הגרלת\s+שאלה\s+מסכמת/u.test(activity.name),
  );
  if (summaryWorksheets.length > 0 && !resumeUnit.lotteryWorksheet?.createdWorksheetUrl) {
    if (existingLottery?.viewUrl) {
      console.log("reuse existing lottery worksheet");
      resumeUnit.lotteryWorksheet = {
        createdWorksheetCmid: existingLottery.cmid,
        createdWorksheetName: existingLottery.name,
        createdWorksheetUrl: existingLottery.viewUrl,
        reusedExisting: true,
      };
    } else {
      console.log(`create lottery worksheet (${summaryWorksheets.length} questions)`);
      resumeUnit.lotteryWorksheet = await createLotteryWorksheet(
        unitResult.topic,
        unit,
        summaryWorksheets,
      );
    }
    writeJson(RESUME_REPORT_PATH, report);
  }

  if (sourceRows.length > 0) {
    console.log(`special activities ${sourceRows.length}`);
    resumeUnit.specialActivities = runSpecialActivities(unitResult.topic, unit, resumeUnit, sourceRows);
    writeJson(RESUME_REPORT_PATH, report);
  }

  console.log("worksheet mark normalization");
  resumeUnit.worksheetMarkFix = runWorksheetMarkFix(unit, resumeUnit);
  writeJson(RESUME_REPORT_PATH, report);

  resumeUnit.quality = buildUnitAutomationQuality(resumeUnit);
  report.endedAt = new Date().toISOString();
  report.qualitySummary = {
    countsBySeverity: resumeUnit.quality.countsBySeverity,
    generatedAt: new Date().toISOString(),
    issueCount: resumeUnit.quality.issueCount,
    ok: resumeUnit.quality.ok,
    unitCount: 1,
  };
  writeJson(RESUME_REPORT_PATH, report);
  writeJson(BATCH_REPORT_PATH, report);
  writeJson(ACCESS_CODES_PATH, accessCodes);

  console.log(JSON.stringify({
    ok: report.qualitySummary.ok,
    topicUrl: unitResult.topic.createdTopicUrl,
    lessonCount: resumeUnit.lessons.length,
    lottery: Boolean(resumeUnit.lotteryWorksheet?.createdWorksheetUrl),
    specialActivitySourceRows: sourceRows.length,
    quality: report.qualitySummary,
  }, null, 2));

  if (resumeUnit.lessons.some((lesson) => lesson.status === "error")) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
