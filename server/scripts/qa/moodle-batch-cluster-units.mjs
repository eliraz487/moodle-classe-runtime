import "dotenv/config";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DOMParser } from "@xmldom/xmldom";
import { JSDOM } from "jsdom";
import * as worksheetSyncArtifactModule from "../../../shared/moodleWorksheetSyncArtifacts.ts";

const {
  buildMergedPageContentHtml,
  buildSafrut5781WorksheetContentSyncOptions,
  buildWorksheetContentSyncPages,
  extractModuleQuestionPageNumbers,
} = worksheetSyncArtifactModule.default ?? worksheetSyncArtifactModule;

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const CLUSTER_URL = (process.env.MOODLE_CLUSTER_URL ?? "").trim();
const RAW_DATASET_ID = process.env.MOODLE_BATCH_DATASET_ID?.trim();
const DATASET_ID =
  RAW_DATASET_ID ||
  (/artzi\.lms\.education\.gov\.il\/course\/view\.php\?[^#]*\bid=16829\b/i.test(
    CLUSTER_URL,
  )
    ? "classe-library-3"
    : "classe-live");
const SAFRUT_5781_MODE =
  String(
    process.env.MOODLE_BATCH_SAFRUT5781_MODE
      ?? (DATASET_ID === "classe-library-3" ? "true" : "false"),
  ).toLowerCase() !== "false";
const RAW_CLUSTER_NAME = process.env.MOODLE_CLUSTER_NAME;
const CLUSTER_NAME = (RAW_CLUSTER_NAME ?? "מקבץ ז").trim();
const DISABLE_CLUSTER_FILTER =
  String(process.env.MOODLE_BATCH_DISABLE_CLUSTER_FILTER ?? "false").toLowerCase() === "true"
  || process.env.MOODLE_BATCH_DISABLE_CLUSTER_FILTER === "1";
const TARGET_META_CLUSTER_NAME = String(
  process.env.MOODLE_BATCH_META_CLUSTER_NAME
    ?? process.env.MOODLE_BATCH_TARGET_CLUSTER_NAME
    ?? (SAFRUT_5781_MODE ? "" : CLUSTER_NAME)
    ?? "",
).trim();
const TARGET_META_PAIR_NAME = String(
  process.env.MOODLE_BATCH_META_PAIR_NAME
    ?? process.env.MOODLE_BATCH_TARGET_PAIR_NAME
    ?? "",
).trim();
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_CLUSTER_OUTPUT_DIR ?? `output/qa/live/${sanitizeSegment(CLUSTER_NAME)}`,
);
const CREATE_LABELS =
  String(process.env.MOODLE_BATCH_CREATE_LABELS ?? "true").toLowerCase() !== "false";
const CREATE_LYRICS_BLOCK =
  String(process.env.MOODLE_BATCH_CREATE_LYRICS_BLOCK ?? "true").toLowerCase() !== "false";
const CREATE_SUMMARY_LOTTERY =
  String(
    process.env.MOODLE_BATCH_CREATE_SUMMARY_LOTTERY
      ?? (SAFRUT_5781_MODE ? "true" : "false"),
  ).toLowerCase() !== "false";
const SOURCE_LOTTERY_WORKSHEET_URL =
  (process.env.MOODLE_BATCH_SOURCE_LOTTERY_WORKSHEET_URL
    ?? "https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=1822904").trim();
const RUN_SPECIAL_ACTIVITY_POSTPROCESSOR =
  String(
    process.env.MOODLE_BATCH_RUN_SPECIAL_ACTIVITY_POSTPROCESSOR
      ?? (SAFRUT_5781_MODE ? "true" : "false"),
  ).toLowerCase() !== "false";
const CONTENT_ONLY_LESSONS_AS_BOOK =
  String(
    process.env.MOODLE_BATCH_CONTENT_ONLY_AS_BOOK
      ?? (SAFRUT_5781_MODE ? "true" : "false"),
  ).toLowerCase() !== "false";
const RENDER_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.MOODLE_BATCH_RENDER_CONCURRENCY ?? "4", 10) || 4,
);
const SYNC_CONCURRENCY = Math.max(
  1,
  Number.parseInt(
    process.env.MOODLE_BATCH_SYNC_CONCURRENCY ?? (SAFRUT_5781_MODE ? "2" : "1"),
    10,
  ) || (SAFRUT_5781_MODE ? 2 : 1),
);
const TWO_PHASE_WORKSHEET_SYNC =
  String(
    process.env.MOODLE_BATCH_TWO_PHASE_WORKSHEET_SYNC
      ?? (SAFRUT_5781_MODE && SYNC_CONCURRENCY > 1 ? "true" : "false"),
  ).toLowerCase() !== "false";
const REUSE_RENDERED_ARTIFACTS =
  String(
    process.env.MOODLE_BATCH_REUSE_RENDERED_ARTIFACTS
      ?? (SAFRUT_5781_MODE ? "true" : "false"),
  ).toLowerCase() !== "false";
const RENDER_ARTIFACT_CACHE_VERSION = "classe-batch-render-2026-06-04-context-split-v1";
const PLACE_TEACHER_GUIDE_FIRST =
  String(
    process.env.MOODLE_BATCH_TEACHER_GUIDE_FIRST
      ?? (SAFRUT_5781_MODE ? "true" : "false"),
  ).toLowerCase() === "true";
const TOPIC_NAME_SUFFIX = String(process.env.MOODLE_BATCH_TOPIC_NAME_SUFFIX ?? "").trim();
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(
    process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS
      ?? (SAFRUT_5781_MODE ? "1800000" : "600000"),
    10,
  ) || (SAFRUT_5781_MODE ? 1_800_000 : 600_000),
);
const SCRIPT_TIMEOUT_MS = Math.max(
  REQUEST_TIMEOUT_MS,
  Number.parseInt(
    process.env.MOODLE_BATCH_SCRIPT_TIMEOUT_MS
      ?? (SAFRUT_5781_MODE ? "3600000" : String(REQUEST_TIMEOUT_MS)),
    10,
  ) || REQUEST_TIMEOUT_MS,
);
const UNIT_ID_FILTER = new Set(
  String(process.env.MOODLE_BATCH_UNIT_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const UNIT_ID_ALIASES = parseJsonObjectEnv(
  process.env.MOODLE_BATCH_UNIT_ID_ALIASES ?? "",
  "MOODLE_BATCH_UNIT_ID_ALIASES",
);
const EXTRA_UNITS = parseJsonArrayEnv(
  process.env.MOODLE_BATCH_EXTRA_UNITS_JSON ?? "",
  "MOODLE_BATCH_EXTRA_UNITS_JSON",
);
const CATEGORY_NAME_FILTER = new Set(
  String(process.env.MOODLE_BATCH_CATEGORY_NAMES ?? "")
    .split(",")
    .map((value) => value.replace(/\s+/gu, " ").trim())
    .filter(Boolean),
);
const SKIP_LESSON_IDS = new Set(
  String(process.env.MOODLE_SKIP_LESSON_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const SKIP_LESSON_NAME_REGEX = String(process.env.MOODLE_SKIP_LESSON_NAME_REGEX ?? "").trim();
const PRESERVE_NUMBERING_FOR_SKIPPED_LESSONS =
  String(process.env.MOODLE_BATCH_PRESERVE_NUMBERING_FOR_SKIPPED_LESSONS ?? "false").toLowerCase() === "true"
  || process.env.MOODLE_BATCH_PRESERVE_NUMBERING_FOR_SKIPPED_LESSONS === "1";
const CURRENT_SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const CONTENT_BOOK_SCRIPT_PATH = path.join(CURRENT_SCRIPT_DIR, "create-safrut5781-content-book.mjs");
const SPECIAL_ACTIVITY_SCRIPT_PATH = path.join(CURRENT_SCRIPT_DIR, "fix-tehila-special-activities.mjs");
const SPECIAL_ACTIVITY_SETTINGS_SCRIPT_PATH = path.join(
  CURRENT_SCRIPT_DIR,
  "fix-tehila-special-activity-settings-like-gava.mjs",
);
const WORKSHEET_MARK_FIX_SCRIPT_PATH = path.join(
  CURRENT_SCRIPT_DIR,
  "fix-moodle-worksheet-equal-question-marks.mjs",
);
const REFERENCE_MODULE_CLONE_SCRIPT_PATH = path.join(
  CURRENT_SCRIPT_DIR,
  "clone-reference-topic-modules.mjs",
);
const RUN_WORKSHEET_MARK_FIX =
  String(
    process.env.MOODLE_BATCH_RUN_WORKSHEET_MARK_FIX
      ?? (SAFRUT_5781_MODE ? "true" : "false"),
  ).toLowerCase() !== "false";
const REFERENCE_MODULE_TYPES = String(
  process.env.MOODLE_BATCH_REFERENCE_MODULE_TYPES ?? "hvp",
).trim();
const REFERENCE_SECTION_ID = String(
  process.env.MOODLE_BATCH_REFERENCE_SECTION_ID ?? "",
).trim();
const REFERENCE_SECTION_BY_UNIT = parseJsonObjectEnv(
  process.env.MOODLE_BATCH_REFERENCE_SECTION_BY_UNIT ?? "",
  "MOODLE_BATCH_REFERENCE_SECTION_BY_UNIT",
);
const EXISTING_TOPIC_URL_BY_UNIT = parseJsonObjectEnv(
  process.env.MOODLE_BATCH_EXISTING_TOPIC_URL_BY_UNIT ?? "",
  "MOODLE_BATCH_EXISTING_TOPIC_URL_BY_UNIT",
);
const EXISTING_TOPIC_SECTION_NUMBER_BY_UNIT = parseJsonObjectEnv(
  process.env.MOODLE_BATCH_EXISTING_TOPIC_SECTION_NUMBER_BY_UNIT ?? "",
  "MOODLE_BATCH_EXISTING_TOPIC_SECTION_NUMBER_BY_UNIT",
);
const EXISTING_WORKSHEET_URL_BY_LESSON = parseJsonObjectEnv(
  process.env.MOODLE_BATCH_EXISTING_WORKSHEET_URL_BY_LESSON ?? "",
  "MOODLE_BATCH_EXISTING_WORKSHEET_URL_BY_LESSON",
);
const RUN_REFERENCE_MODULE_CLONE =
  String(
    process.env.MOODLE_BATCH_RUN_REFERENCE_MODULE_CLONE
      ?? (SAFRUT_5781_MODE ? "true" : "false"),
  ).toLowerCase() !== "false";

const SAFRUT_5781_LABELS = {
  intro: {
    key: "intro",
    badge: "🌱 הקדמה ומבוא",
    name: "הקדמה ומבוא",
  },
  analysis: {
    key: "analysis",
    badge: "📖 עיון וניתוח",
    name: "עיון וניתוח",
  },
  echo: {
    key: "echo",
    badge: "🎤 הדהוד",
    name: "הדהוד",
  },
  exam: {
    key: "exam",
    badge: "❔ שאלת בגרות",
    name: "שאלת בגרות",
  },
};

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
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

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function parseJsonObjectEnv(value, label) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) {
    return {};
  }
  const parsed = JSON.parse(trimmed);
  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
    throw new Error(`${label} must be a JSON object`);
  }
  return parsed;
}

function parseJsonArrayEnv(value, label) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) {
    return [];
  }
  const parsed = JSON.parse(trimmed);
  if (!Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON array`);
  }
  return parsed;
}

function sourceUnitIdFor(unit) {
  const unitId = String(unit?.id ?? "").trim();
  return String(UNIT_ID_ALIASES[unitId] ?? unitId).trim() || unitId;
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
      const response = await requestText(url, {
        ...fetchInit,
        signal: fetchInit.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`HTTP ${response.statusCode} ${url}: ${response.body || response.statusMessage}`);
      }

      return response.body;
    } catch (error) {
      lastError = error;
      if (attempt >= attemptCount) {
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, attempt * retryDelayMs));
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch ${url}`);
}

function requestText(url, init = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const transport = parsed.protocol === "https:" ? https : http;
    const method = String(init.method ?? "GET").toUpperCase();
    const body = init.body == null
      ? null
      : Buffer.isBuffer(init.body)
        ? init.body
        : Buffer.from(String(init.body));
    const headers = { ...(init.headers ?? {}) };
    if (body && !Object.keys(headers).some((key) => key.toLowerCase() === "content-length")) {
      headers["content-length"] = String(body.length);
    }

    let settled = false;
    const finish = (fn, value) => {
      if (settled) {
        return;
      }
      settled = true;
      fn(value);
    };
    const abortHandler = () => {
      const reason = init.signal?.reason;
      const error = reason instanceof Error ? reason : new Error("Request aborted");
      request.destroy(error);
    };
    const request = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("end", () => {
          init.signal?.removeEventListener?.("abort", abortHandler);
          finish(resolve, {
            body: Buffer.concat(chunks).toString("utf8"),
            headers: response.headers,
            statusCode: response.statusCode ?? 0,
            statusMessage: response.statusMessage ?? "",
            url,
          });
        });
      },
    );

    request.on("error", (error) => {
      init.signal?.removeEventListener?.("abort", abortHandler);
      finish(reject, error);
    });
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms: ${url}`));
    });
    if (init.signal) {
      if (init.signal.aborted) {
        abortHandler();
      } else {
        init.signal.addEventListener("abort", abortHandler, { once: true });
      }
    }
    if (body) {
      request.write(body);
    }
    request.end();
  });
}

async function fetchJson(url, init) {
  const body = await fetchText(url, init);
  return body.trim() ? JSON.parse(body) : null;
}

function parsePairNumber(value) {
  const match = String(value ?? "").match(/(\d+)/);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

function sortUnits(left, right) {
  if (SAFRUT_5781_MODE) {
    const leftCategory =
      normalizeSafrut5781Title(left.categoryName) || extractSafrut5781CategoryName(left.name);
    const rightCategory =
      normalizeSafrut5781Title(right.categoryName) || extractSafrut5781CategoryName(right.name);
    const byCategory = leftCategory.localeCompare(rightCategory, "he");
    if (byCategory !== 0) {
      return byCategory;
    }

    const leftWorkTitle =
      normalizeSafrut5781Title(left.workTitle) || extractSafrut5781WorkTitle(left.name);
    const rightWorkTitle =
      normalizeSafrut5781Title(right.workTitle) || extractSafrut5781WorkTitle(right.name);
    const byWorkTitle = leftWorkTitle.localeCompare(rightWorkTitle, "he");
    if (byWorkTitle !== 0) {
      return byWorkTitle;
    }
  }

  const byPair = parsePairNumber(left.pair) - parsePairNumber(right.pair);
  if (byPair !== 0) {
    return byPair;
  }

  return String(left.name ?? "").localeCompare(String(right.name ?? ""), "he");
}

function normalizeUnitName(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .replace(/\s*\/\s*/g, " / ")
    .trim();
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

function extractSafrut5781CategoryName(unitName) {
  return parseSafrut5781UnitNameParts(unitName).categoryName;
}

function matchesSafrut5781CategoryFilter(unit) {
  if (!SAFRUT_5781_MODE || CATEGORY_NAME_FILTER.size === 0) {
    return true;
  }

  const categoryName = normalizeSafrut5781Title(
    unit.categoryName,
  );
  return CATEGORY_NAME_FILTER.has(categoryName || extractSafrut5781CategoryName(unit.name));
}

function dedupeUnits(units) {
  const chosenByName = new Map();
  for (const unit of units) {
    const normalizedName = normalizeUnitName(unit.name);
    const existing = chosenByName.get(normalizedName);
    if (!existing) {
      chosenByName.set(normalizedName, unit);
      continue;
    }

    const existingId = Number.parseInt(String(existing.id ?? "0"), 10) || 0;
    const nextId = Number.parseInt(String(unit.id ?? "0"), 10) || 0;
    if (nextId >= existingId) {
      chosenByName.set(normalizedName, unit);
    }
  }

  return Array.from(chosenByName.values());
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

function isEvaluationLesson(lesson) {
  return (
    String(lesson.lessonSectionTypeKey ?? "").trim() === "evaluation"
    || String(lesson.lessonSectionType ?? "").trim() === "הערכה"
  );
}

function shouldSkipLesson(lesson) {
  if (isEvaluationLesson(lesson)) {
    return true;
  }

  if (SKIP_LESSON_IDS.has(String(lesson.id))) {
    return true;
  }

  if (SKIP_LESSON_NAME_REGEX) {
    try {
      const pattern = new RegExp(SKIP_LESSON_NAME_REGEX, "u");
      if (pattern.test(String(lesson.name ?? ""))) {
        return true;
      }
    } catch {
      // Ignore invalid regex and keep the script running with explicit ID skips.
    }
  }

  return false;
}

function hasModuleQuestions(moduleXml) {
  return /<question\s+type="(?!(?:category|description)\b)/i.test(moduleXml);
}

function extractDescriptionHtmlFromModuleXml(moduleXml) {
  const normalizedXml = String(moduleXml ?? "").trim();
  if (!normalizedXml) {
    return "";
  }

  const documentValue = new DOMParser().parseFromString(normalizedXml, "application/xml");
  return Array.from(documentValue.getElementsByTagName("question"))
    .filter((questionNode) => String(questionNode.getAttribute("type") ?? "").trim() === "description")
    .map((questionNode) => {
      const questionTextNode = questionNode.getElementsByTagName("questiontext")[0];
      const textNode = questionTextNode?.getElementsByTagName("text")[0];
      return String(textNode?.textContent ?? "").trim();
    })
    .filter(Boolean)
    .join("\n");
}

function buildContentOnlyLessonHtml(rendered) {
  const mergedContentPages = buildMergedPageContentHtml(rendered?.contentPages ?? []);
  if (mergedContentPages.trim()) {
    return mergedContentPages;
  }

  return extractDescriptionHtmlFromModuleXml(rendered?.moduleXml ?? "");
}

function htmlToPlainText(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;
  document.querySelectorAll("script, style, noscript, svg").forEach((node) => node.remove());
  return String(document.body.textContent ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function unwrapXmlText(parentNode, tagName) {
  const node = parentNode?.getElementsByTagName(tagName)?.[0];
  const textNode = node?.getElementsByTagName("text")?.[0];
  return String(textNode?.textContent ?? node?.textContent ?? "").trim();
}

function extractModuleXmlQuestionSummaries(moduleXml) {
  const normalizedXml = String(moduleXml ?? "").trim();
  if (!normalizedXml) {
    return [];
  }

  const documentValue = new DOMParser().parseFromString(normalizedXml, "application/xml");
  return Array.from(documentValue.getElementsByTagName("question"))
    .map((questionNode, index) => {
      const type = String(questionNode.getAttribute("type") ?? "").trim();
      if (!type || type === "category") {
        return null;
      }

      const name = unwrapXmlText(questionNode, "name");
      const html = unwrapXmlText(questionNode, "questiontext");
      const text = htmlToPlainText(html);
      return {
        index: index + 1,
        name: name.slice(0, 180),
        textLength: text.length,
        textSample: text.slice(0, 220),
        type,
      };
    })
    .filter(Boolean);
}

function isScoredModuleQuestion(summary) {
  return summary?.type && summary.type !== "description";
}

function isSuspiciousQuestionText(summary) {
  if (!isScoredModuleQuestion(summary)) {
    return false;
  }

  const text = String(summary.textSample ?? "")
    .replace(/\[?\s*Question Icon\s*\]?/giu, " ")
    .replace(/^\s*\d+[\s.)-]*/u, "")
    .replace(/\s+/gu, " ")
    .trim();

  return text.length < 12;
}

function countMatches(value, pattern) {
  return Array.from(String(value ?? "").matchAll(pattern)).length;
}

function detectInteractiveDocumentCandidate(html) {
  const raw = String(html ?? "");
  if (!raw.trim()) {
    return null;
  }

  const hasPdf = /\.pdf(?:[?#"'\s<>]|$)/iu.test(raw)
    || /public\/publishings\/[^"'<>\s]+\.pdf/iu.test(raw);
  const hasDocumentEmbed = /<(?:iframe|object|embed)\b[\s\S]{0,500}(?:\.pdf|drive\.google\.com|docs\.google\.com)/iu.test(raw);
  const linkLikeCount = countMatches(raw, /<a\b|<button\b|role=["']button["']|class=["'][^"']*button/giu);
  const iframeCount = countMatches(raw, /<iframe\b/giu);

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

function buildRenderedLessonQuality(rendered) {
  const questionSummaries = extractModuleXmlQuestionSummaries(rendered?.moduleXml ?? "");
  const scorableQuestionCount = questionSummaries.filter(isScoredModuleQuestion).length;
  const suspiciousQuestions = questionSummaries
    .filter(isSuspiciousQuestionText)
    .map((question) => ({
      index: question.index,
      name: question.name,
      textLength: question.textLength,
      textSample: question.textSample,
      type: question.type,
    }));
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

  const moduleCandidate = detectInteractiveDocumentCandidate(rendered?.moduleXml ?? "");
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
    scorableQuestionCount,
    suspiciousQuestions,
  };
}

function readJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return null;
  }

  return JSON.parse(fs.readFileSync(filePath, "utf8"));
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
  const lessons = Array.isArray(unitResult?.lessons) ? unitResult.lessons : [];

  if (unitResult?.error) {
    addQualityIssue(issues, "error", "unit-error", unitResult.error);
  }

  for (const lesson of lessons) {
    const lessonRef = {
      lessonId: lesson.lessonId ?? null,
      lessonName: lesson.createdWorksheetName ?? lesson.lessonName ?? "",
      numbering: lesson.numbering ?? null,
    };
    const renderQuality = lesson.renderQuality ?? {};
    const expectedScorable = Number(renderQuality.scorableQuestionCount ?? 0);
    const expectedContent = Number(renderQuality.contentPageCount ?? 0);
    const finalQuestions = Number(lesson.finalQuestionCount ?? 0);
    const finalContent = Number(lesson.finalContentCount ?? 0);

    if (lesson.status === "error") {
      addQualityIssue(
        issues,
        "error",
        "lesson-sync-error",
        lesson.error || "Lesson failed during automation",
        lessonRef,
      );
    }

    if (lesson.kind === "worksheet" && expectedScorable > 0 && finalQuestions === 0) {
      addQualityIssue(
        issues,
        "error",
        "worksheet-empty-after-sync",
        "Worksheet has rendered questions but Moodle ended with zero questions.",
        { ...lessonRef, expectedScorable, finalQuestions },
      );
    }

    if (lesson.kind === "worksheet" && expectedContent > 0 && finalContent === 0) {
      addQualityIssue(
        issues,
        "warning",
        "worksheet-content-not-created",
        "Rendered content pages were not created in Moodle.",
        { ...lessonRef, expectedContent, finalContent },
      );
    }

    for (const question of renderQuality.suspiciousQuestions ?? []) {
      addQualityIssue(
        issues,
        "warning",
        "suspicious-question-text",
        "Rendered question text is very short and may be numbering-only or missing its instruction.",
        { ...lessonRef, question },
      );
    }

    for (const page of renderQuality.emptyContentPages ?? []) {
      addQualityIssue(
        issues,
        "warning",
        "empty-rendered-content-page",
        "Rendered content page is empty before Moodle sync.",
        { ...lessonRef, page },
      );
    }

    for (const candidate of renderQuality.interactiveDocumentCandidates ?? []) {
      addQualityIssue(
        issues,
        "info",
        candidate.reason,
        "Classe content includes PDF/document embedding that may require H5P-style handling or manual review.",
        { ...lessonRef, candidate },
      );
    }
  }

  const special = unitResult?.specialActivities;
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
      addQualityIssue(
        issues,
        "warning",
        "special-activity-count-mismatch",
        "Expected external Moodle activity count differs from created activity count.",
        { actual, expected },
      );
    }
    if (specialSummary.activityPlacement?.grouped === false) {
      addQualityIssue(
        issues,
        "warning",
        "special-activities-placement-mismatch",
        "External Moodle activities were not grouped as expected.",
        { placement: specialSummary.activityPlacement },
      );
    }
  }

  const settingsSummary = readJsonIfExists(
    special?.settingsOutDir ? path.join(special.settingsOutDir, "summary.json") : "",
  );
  if (settingsSummary && Number(settingsSummary.remaining ?? 0) > 0) {
    addQualityIssue(
      issues,
      "warning",
      "special-activity-settings-mismatch",
      "Some external Moodle activities still do not match the expected settings policy.",
      { remaining: settingsSummary.remaining },
    );
  }

  if (unitResult?.worksheetMarkFix?.error || unitResult?.worksheetMarkFix?.markFixRun?.ok === false) {
    addQualityIssue(
      issues,
      "warning",
      "worksheet-mark-normalization-failed",
      unitResult.worksheetMarkFix.error
        || unitResult.worksheetMarkFix.markFixRun?.stderr
        || "Worksheet mark normalization did not complete successfully.",
    );
  }

  const reference = unitResult?.referenceModuleClone;
  if (reference?.error || reference?.cloneRun?.ok === false) {
    addQualityIssue(
      issues,
      "warning",
      "reference-module-clone-failed",
      reference.error || reference.cloneRun?.stderr || "Reference module clone failed.",
      { sourceSectionId: reference.sourceSectionId ?? null },
    );
  }

  const referenceSummary = reference?.summary ?? readJsonIfExists(reference?.summaryPath);
  if (referenceSummary) {
    const copiedCopyModules = (referenceSummary.cloned ?? []).filter((entry) =>
      /\(\s*העתק\s*\)/u.test(String(entry?.source?.name ?? "")),
    );
    if (copiedCopyModules.length > 0) {
      addQualityIssue(
        issues,
        "warning",
        "reference-module-generated-copy-cloned",
        "Reference H5P/module clone copied an already-generated Moodle copy. This usually creates duplicate H5P modules.",
        { copiedCopyModules },
      );
    }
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

function buildReportQualitySummary(report) {
  const unitQualities = (report.units ?? []).map((unit) => unit.quality).filter(Boolean);
  const countsBySeverity = {};
  for (const quality of unitQualities) {
    for (const [severity, count] of Object.entries(quality.countsBySeverity ?? {})) {
      countsBySeverity[severity] = (countsBySeverity[severity] ?? 0) + Number(count);
    }
  }

  return {
    countsBySeverity,
    generatedAt: new Date().toISOString(),
    issueCount: unitQualities.reduce((sum, quality) => sum + Number(quality.issueCount ?? 0), 0),
    ok: !unitQualities.some((quality) => quality.ok === false),
    unitCount: unitQualities.length,
  };
}

function parseSplitScreenXmlDetailed(xml) {
  const documentValue = new DOMParser().parseFromString(xml, "application/xml");
  return Array.from(documentValue.getElementsByTagName("page")).map((pageNode) => ({
    pageNumber: Number(pageNode.getAttribute("pageNumber") ?? 0),
    items: Array.from(pageNode.getElementsByTagName("item")).map((itemNode) => ({
      html: itemNode.getElementsByTagName("html")[0]?.textContent ?? "",
      widgetType: itemNode.getAttribute("widgetType")?.trim() ?? "",
    })),
  }));
}

function buildRenderedLessonsDir() {
  return path.join(OUTPUT_DIR, "rendered-lessons");
}

function buildLessonArtifactBaseDir(unit, lesson) {
  const unitSegment = `${sanitizeSegment(unit.name)}-${sanitizeSegment(unit.id)}`;
  const lessonSegment = `${sanitizeSegment(lesson.name)}-${sanitizeSegment(lesson.id)}`;
  return path.join(buildRenderedLessonsDir(), unitSegment, lessonSegment);
}

function persistRenderedLessonArtifacts(unit, lesson, rendered) {
  const artifactDir = buildLessonArtifactBaseDir(unit, lesson);
  const moduleXmlPath = path.join(artifactDir, "module.xml");
  const splitXmlPath = path.join(artifactDir, "split.xml");
  const contentPagesPath = path.join(artifactDir, "content-pages.json");
  const metaPath = path.join(artifactDir, "meta.json");
  const specialWidgetsPath = path.join(artifactDir, "special-widgets.json");

  writeText(moduleXmlPath, rendered.moduleXml);
  writeText(splitXmlPath, rendered.splitXml);
  writeJson(contentPagesPath, rendered.contentPages);
  writeJson(specialWidgetsPath, rendered.specialWidgetRows ?? []);
  writeJson(metaPath, {
    cacheVersion: RENDER_ARTIFACT_CACHE_VERSION,
    lessonId: String(lesson.id),
    lessonName: String(lesson.name ?? ""),
    unitId: String(unit.id),
    unitName: String(unit.name ?? ""),
    payloadCount: rendered.payloadCount,
    taskCount: rendered.taskCount,
  });

  return {
    artifactDir,
    moduleXmlPath,
    splitXmlPath,
    contentPagesPath,
    metaPath,
    specialWidgetsPath,
  };
}

function loadPersistedRenderedLesson(unit, lesson) {
  const artifactDir = buildLessonArtifactBaseDir(unit, lesson);
  const moduleXmlPath = path.join(artifactDir, "module.xml");
  const splitXmlPath = path.join(artifactDir, "split.xml");
  const contentPagesPath = path.join(artifactDir, "content-pages.json");
  const metaPath = path.join(artifactDir, "meta.json");
  const specialWidgetsPath = path.join(artifactDir, "special-widgets.json");

  if (
    !fs.existsSync(moduleXmlPath)
    || !fs.existsSync(splitXmlPath)
    || !fs.existsSync(contentPagesPath)
    || !fs.existsSync(metaPath)
  ) {
    return null;
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  if (meta.cacheVersion !== RENDER_ARTIFACT_CACHE_VERSION) {
    return null;
  }

  const contentPages = JSON.parse(fs.readFileSync(contentPagesPath, "utf8"));
  const specialWidgetRows = fs.existsSync(specialWidgetsPath)
    ? JSON.parse(fs.readFileSync(specialWidgetsPath, "utf8"))
    : [];

  return {
    payloadCount: Number(meta.payloadCount ?? 0),
    taskCount: Number(meta.taskCount ?? 0),
    moduleXml: fs.readFileSync(moduleXmlPath, "utf8"),
    splitXml: fs.readFileSync(splitXmlPath, "utf8"),
    contentPages: Array.isArray(contentPages) ? contentPages : [],
    specialWidgetRows: Array.isArray(specialWidgetRows) ? specialWidgetRows : [],
    artifactPaths: {
      artifactDir,
      moduleXmlPath,
      splitXmlPath,
      contentPagesPath,
      metaPath,
      specialWidgetsPath,
    },
    fromCache: true,
  };
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      if (currentIndex >= items.length) {
        return;
      }

      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), Math.max(1, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function isDramaUnit(unit) {
  return /דרמה/u.test(
    [
      unit?.genre,
      unit?.cluster,
      TARGET_META_CLUSTER_NAME,
    ].filter(Boolean).join(" "),
  );
}

function isNovelUnit(unit) {
  return /רומאן|רומן/u.test(
    [
      unit?.genre,
      unit?.cluster,
      TARGET_META_CLUSTER_NAME,
      unit?.name,
    ].filter(Boolean).join(" "),
  );
}

function isShortStoryUnit(unit) {
  return /סיפור\s+קצר/u.test(
    [
      unit?.genre,
      unit?.cluster,
      TARGET_META_CLUSTER_NAME,
      unit?.name,
    ].filter(Boolean).join(" "),
  );
}

function resolveTextBlockLabelName(unit) {
  if (isDramaUnit(unit)) {
    return "קטעי המחזה";
  }
  if (isNovelUnit(unit)) {
    return "קטעי הרומן";
  }
  if (isShortStoryUnit(unit)) {
    return "קטעי הסיפור";
  }
  return "מילות השיר";
}

function buildLyricsLabelHtml(labelName = "מילות השיר") {
  return [
    `<div style="text-align: right; width: 100%; direction: rtl;">`,
    `<div style="display: inline-flex; align-items: center; padding: 8px 16px; background-color: #ebf3f7; border-radius: 10px; font-family: 'Assistant', sans-serif; color: #385e7a; font-size: 18px; gap: 10px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); line-height: 1.2; text-align: right;">`,
    `<span style="font-size: 22px; line-height: 1; display: flex; align-items: center; justify-content: center; flex-shrink: 0; user-select: none;">📚</span>`,
    `<span style="font-size: 18px; font-weight: 500;">${escapeHtml(labelName)}</span>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function normalizeLyricsComparisonHtml(value) {
  return String(value ?? "")
    .replace(/id="hotWord-\d+"/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeBasicHtmlEntities(value) {
  return String(value ?? "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function extractHtmlLines(value) {
  return decodeBasicHtmlEntities(
    String(value ?? "")
      .replace(/<\s*br\s*\/?>/giu, "\n")
      .replace(/<\/(p|div|li|h[1-6])\s*>/giu, "\n")
      .replace(/<[^>]+>/gu, " "),
  )
    .replace(/\u00a0/gu, " ")
    .split(/\n+/u)
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .filter(Boolean);
}

function stripClasseLibrary3LyricsChrome(value) {
  return String(value ?? "")
    .replace(/<a\b[^>]*glishatRooachDictionary\.html[^>]*>[\s\S]*?<\/a>/giu, "")
    .replace(/<img\b[^>]*(?:gdWv7bNbZtgGzOL\.png|glishatRooachDictionary)[^>]*>/giu, "");
}

function isLikelyClasseLibrary3LyricsHtml(value) {
  const cleaned = stripClasseLibrary3LyricsChrome(value);
  const lines = extractHtmlLines(cleaned);
  if (lines.length < 4) {
    return false;
  }

  const joined = lines.join(" ");
  if (!/[א-ת]/u.test(joined)) {
    return false;
  }

  if (/(עברו עם העכבר|צפו|לפניכם|בשיעור זה|ענו על|קישור|סרטון|לחצו כאן)/u.test(joined)) {
    return false;
  }

  const shortLineCount = lines.filter((line) => line.length <= 80).length;
  return shortLineCount >= 4 && shortLineCount / lines.length >= 0.55;
}

function extractLyricsPageHtml(splitXml, options = {}) {
  const pages = parseSplitScreenXmlDetailed(splitXml);
  const unique = [];
  const seen = new Set();
  const isClasseLibrary3 = String(options.datasetId ?? "").trim() === "classe-library-3";
  const allowedWidgetTypes = isClasseLibrary3
    ? ["splitScreen"]
    : ["splitScreen", "videoQuestion", "urlLinkQuestion"];

  for (const page of pages) {
    for (const item of page.items) {
      if (!allowedWidgetTypes.includes(item.widgetType)) {
        continue;
      }

      const html = item.html.trim();
      if (!html) {
        continue;
      }

      if (isClasseLibrary3 && !isLikelyClasseLibrary3LyricsHtml(html)) {
        continue;
      }

      const normalized = normalizeLyricsComparisonHtml(html);
      if (seen.has(normalized)) {
        continue;
      }

      seen.add(normalized);
      unique.push(html);
    }
  }

  return unique.join("\n").trim();
}

function extractUnitWorkTitle(unitName) {
  const normalized = String(unitName ?? "").trim();
  if (!normalized) {
    return "";
  }

  const [beforeSlash] = normalized.split("/");
  return beforeSlash?.trim() || normalized;
}

function shouldCreateLyricsBlockForUnit(unit) {
  if (!CREATE_LYRICS_BLOCK) {
    return false;
  }

  if (!SAFRUT_5781_MODE) {
    return true;
  }

  const categoryName = normalizeSafrut5781Title(unit?.categoryName);
  const unitName = normalizeSafrut5781Title(unit?.name);
  return /שירה|פיוט/u.test(`${categoryName} ${unitName}`);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/<style[\s\S]*?<\/style>/giu, " ")
    .replace(/<script[\s\S]*?<\/script>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeSpecialWidgetRowsText(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) =>
      [
        row?.promptText,
        row?.promptHtml,
        ...(Array.isArray(row?.category) ? row.category : []),
        row?.title1,
        row?.title2,
        row?.like,
        row?.dislike,
      ].join(" "),
    )
    .map(cleanText)
    .filter(Boolean)
    .join(" ");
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

function resolveSafrut5781LessonTitlePrefix(specialWidgetRows) {
  return resolveSafrut5781LessonMode(specialWidgetRows)?.prefix ?? "";
}

function buildSafrut5781LessonDisplayName(lesson, specialWidgetRows) {
  const baseName = cleanText(lesson?.name ?? "");
  const prefix = resolveSafrut5781LessonTitlePrefix(specialWidgetRows);
  if (!baseName || !prefix || baseName.startsWith(prefix)) {
    return baseName;
  }

  return `${prefix}${baseName}`;
}

const SAFRUT_5781_SPECIAL_WIDGET_TYPES = new Set([
  "cloudTag",
  "stickyNotes",
  "tricider",
  "studentLikeDislike",
  "studentSekerQuestion",
  "studentSekerSlider",
]);

function firstNonEmptyValue(...values) {
  for (const value of values) {
    const normalized = String(value ?? "").trim();
    if (normalized) {
      return normalized;
    }
  }

  return "";
}

function extractSafrut5781SpecialWidgetRows(payloads, unit, lesson) {
  if (!SAFRUT_5781_MODE) {
    return [];
  }

  const rows = [];
  for (const payload of Array.isArray(payloads) ? payloads : []) {
    for (const result of Array.isArray(payload?.results) ? payload.results : []) {
      const data = result?.data ?? {};
      const sourceType = String(data.type ?? "").trim();
      if (!SAFRUT_5781_SPECIAL_WIDGET_TYPES.has(sourceType)) {
        continue;
      }

      const promptHtml = firstNonEmptyValue(
        data.text,
        data.title,
        data.html,
        data.textForOpinions,
        data.textForReactions,
        data.textForVote,
      );
      rows.push({
        area: Number(result.area ?? 0),
        category: Array.isArray(data.category) ? data.category : [],
        dislike: data.title2 ?? data.dislike ?? null,
        index: Number(result.index ?? rows.length + 1),
        lessonId: String(lesson.id),
        lessonName: String(lesson.name ?? ""),
        like: data.title1 ?? data.like ?? null,
        promptHtml,
        promptText: cleanText(promptHtml),
        slide: Number(result.slide ?? 0),
        sourceType,
        taskId: String(result.id ?? result.widgetId ?? ""),
        title1: data.title1 ?? null,
        title2: data.title2 ?? null,
        unitId: String(unit.id),
        unitName: String(unit.name ?? ""),
        widgetId: result.widgetId ?? null,
      });
    }
  }

  return rows.filter((row) => row.taskId);
}

function extractSafrut5781WorkTitle(unitName) {
  const parts = parseSafrut5781UnitNameParts(unitName);
  const [beforeSlash] = parts.workTitle.split("/");
  return beforeSlash?.trim() || extractUnitWorkTitle(unitName);
}

function isSafrut5781SummaryLesson(lesson) {
  return /^שאלה\s+מסכמת/u.test(String(lesson?.name ?? "").trim());
}

function withSafrut5781LessonModeLabel(baseLabel, lessonMode) {
  return baseLabel;
}

function resolveSafrut5781SectionLabel(lesson, numbering, lessonMode = null) {
  const lessonName = String(lesson?.name ?? "").trim();
  const lessonType = String(lesson?.lessonSectionType ?? "").trim();
  const combined = `${lessonType} ${lessonName}`;

  if (isSafrut5781SummaryLesson(lesson) || /שאלת\s+בגרות/u.test(combined)) {
    return SAFRUT_5781_LABELS.exam;
  }

  if (/הדהוד/u.test(combined)) {
    return withSafrut5781LessonModeLabel(SAFRUT_5781_LABELS.echo, lessonMode);
  }

  if (/עיון|ניתוח/u.test(combined)) {
    return SAFRUT_5781_LABELS.analysis;
  }

  if (/הקדמה|מבוא|פתיחה/u.test(combined)) {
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
  const label = resolveSafrut5781SectionLabel(lesson, numbering);
  return label?.sectionKind ?? label?.key ?? "analysis";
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

function buildSafrut5781TeacherGuideTitle(unit) {
  const workTitle = extractSafrut5781WorkTitle(unit?.name);
  return workTitle ? `מדריך למורה - ${workTitle}` : "מדריך למורה";
}

function stripTeacherGuideBorders(document) {
  document.querySelectorAll("[style]").forEach((element) => {
    const cleaned = String(element.getAttribute("style") ?? "")
      .split(";")
      .map((declaration) => declaration.trim())
      .filter(Boolean)
      .filter((declaration) => {
        const property = declaration.split(":")[0]?.trim().toLowerCase() ?? "";
        return (
          property !== "border"
          && property !== "border-color"
          && property !== "border-style"
          && property !== "border-width"
          && !/^border-(?:top|right|bottom|left)(?:-|$)/u.test(property)
        );
      })
      .join("; ");

    if (cleaned) {
      element.setAttribute("style", cleaned);
    } else {
      element.removeAttribute("style");
    }
  });
}

function normalizeTeacherGuideBlankBlocks(document) {
  let previousBlank = false;
  for (const element of Array.from(document.body.querySelectorAll("p, div"))) {
    if (element.querySelector("audio, canvas, iframe, img, object, svg, table, video")) {
      previousBlank = false;
      continue;
    }

    const text = cleanText(element.innerHTML);
    const isBlank = !text;
    if (isBlank && previousBlank) {
      element.remove();
      continue;
    }

    previousBlank = isBlank;
  }
}

function ensureSafrut5781TeacherGuideHeading(document, title) {
  const headingCandidates = Array.from(
    document.body.querySelectorAll("h1, h2, h3, h4, h5, h6, p, div"),
  ).filter((element) => {
    const text = cleanText(element.textContent);
    return /מדריך\s+למורה/u.test(text) && text.length <= 120;
  });

  if (headingCandidates.length === 0) {
    const heading = document.createElement("p");
    heading.setAttribute("class", "formatHeader6");
    heading.textContent = title;
    document.body.prepend(heading);
    return;
  }

  headingCandidates.forEach((element, index) => {
    if (index === 0) {
      element.textContent = title;
      if (!element.getAttribute("class")) {
        element.setAttribute("class", "formatHeader6");
      }
      return;
    }

    if (cleanText(element.textContent).length <= 80) {
      element.remove();
    }
  });
}

function ensureSafrut5781TeacherGuideIntro(document, unit) {
  const existingText = cleanText(document.body.textContent);
  if (/חומרי\s+למידה.*מערכי\s+שיעור/u.test(existingText)) {
    return;
  }

  const parts = parseSafrut5781UnitNameParts(unit?.name ?? "");
  const rawCategoryName = parts.categoryName || extractSafrut5781WorkTitle(unit?.name ?? "");
  const categoryName = rawCategoryName === "עגנון" ? 'ש"י עגנון' : rawCategoryName;
  const introTitle = document.createElement("p");
  introTitle.textContent = [
    "חומרי למידה, מערכי שיעור, שאלות מסכמות ומחווני הערכה",
    categoryName ? `| ${categoryName}` : "",
  ].filter(Boolean).join(" ");

  const introSubtitle = document.createElement("p");
  introSubtitle.textContent = "הנחיות כלליות ומבוא";

  const heading = Array.from(document.body.querySelectorAll("h1, h2, h3, h4, h5, h6, p, div"))
    .find((element) => cleanText(element.textContent) === buildSafrut5781TeacherGuideTitle(unit));

  if (heading?.parentNode) {
    heading.parentNode.insertBefore(introSubtitle, heading.nextSibling);
    heading.parentNode.insertBefore(introTitle, introSubtitle);
    return;
  }

  document.body.prepend(introSubtitle);
  document.body.prepend(introTitle);
}

function buildSafrut5781TeacherGuideHtml(mergedHtml, unit) {
  const title = buildSafrut5781TeacherGuideTitle(unit);
  const dom = new JSDOM(`<body>${String(mergedHtml ?? "")}</body>`);
  const { document } = dom.window;

  stripTeacherGuideBorders(document);
  ensureSafrut5781TeacherGuideHeading(document, title);
  ensureSafrut5781TeacherGuideIntro(document, unit);
  normalizeTeacherGuideBlankBlocks(document);

  return document.body.innerHTML
    .replace(/(?:<br\b[^>]*>\s*){3,}/giu, "<br><br>")
    .replace(/(?:<p[^>]*>\s*(?:&nbsp;|\u00a0)?\s*<\/p>\s*){2,}/giu, "<p>&nbsp;</p>")
    .trim();
}

function resolveLessonSectionLabel(numbering, lessonType) {
  const normalizedLessonType = String(lessonType ?? "").trim();
  if (normalizedLessonType) {
    if (/פתיחה|מבוא/u.test(normalizedLessonType)) {
      return {
        key: "intro",
        badge: "🌱 פתיחה ומבוא",
        name: "פתיחה ומבוא",
      };
    }

    if (/קריאה|עיון/u.test(normalizedLessonType)) {
      return {
        key: "reading",
        badge: "📖 קריאה ועיון",
        name: "קריאה ועיון",
      };
    }

    if (/הרחבה|העמקה/u.test(normalizedLessonType)) {
      return {
        key: "deepening",
        badge: "🔍 הרחבה והעמקה",
        name: "הרחבה והעמקה",
      };
    }
  }

  const numericLessonNumber = Number.parseInt(String(numbering ?? "").trim(), 10);
  if (!Number.isInteger(numericLessonNumber)) {
    return null;
  }

  if (numericLessonNumber === 1 || numericLessonNumber === 2) {
    return {
      key: "intro",
      badge: "🌱 פתיחה ומבוא",
      name: "פתיחה ומבוא",
    };
  }

  if (numericLessonNumber === 3) {
    return {
      key: "reading",
      badge: "📖 קריאה ועיון",
      name: "קריאה ועיון",
    };
  }

  if (numericLessonNumber === 4 || numericLessonNumber === 5) {
    return {
      key: "deepening",
      badge: "🔍 הרחבה והעמקה",
      name: "הרחבה והעמקה",
    };
  }

  return null;
}

function buildAutomationMeta(unit, lesson, numbering, options = {}) {
  const numberingValue =
    Number.isInteger(numbering) && numbering > 0 ? String(numbering) : null;
  const isSafrut5781Mode = Boolean(options.safrut5781Mode);
  const sectionKind = isSafrut5781Mode
    ? options.sectionKind ?? resolveSafrut5781SectionKind(lesson, numbering)
    : null;
  const resolvedGenre = isDramaUnit(unit)
    ? "דרמה"
    : isNovelUnit(unit)
      ? "רומאן"
      : isShortStoryUnit(unit)
        ? "סיפור קצר"
        : unit.genre ?? null;

  const meta = {
    cluster: (unit.cluster ?? TARGET_META_CLUSTER_NAME) || null,
    genre: resolvedGenre,
    lessonType: lesson.lessonSectionType ?? lesson.name ?? null,
    lessonModeKey: options.lessonMode?.key ?? null,
    lessonModeName: options.lessonMode?.name ?? null,
    numbering: numberingValue,
    pair: (unit.pair ?? TARGET_META_PAIR_NAME) || null,
    profile: isSafrut5781Mode ? "safrut5781" : "legacy",
    unitImageUrl: unit.imageUrl ?? null,
    unitName: unit.name ?? null,
    workTitle: options.lessonDisplayName ?? lesson.name ?? null,
  };

  if (isSafrut5781Mode) {
    meta.sectionKind = sectionKind;
    if (options.accessCode) {
      meta.accessCode = options.accessCode;
    }
  }

  return meta;
}

async function createTopic(clusterUrl, topicName) {
  const resolvedTopicName = [topicName, TOPIC_NAME_SUFFIX].filter(Boolean).join(" ");
  return fetchJson(`${API_BASE}/render/moodle-topic/create`, {
    maxAttempts: 1,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      clusterUrl,
      topicName: resolvedTopicName,
    }),
  });
}

async function resolveExistingTopic(topicUrl) {
  const result = await fetchJson(`${API_BASE}/render/moodle-topic/resolve`, {
    maxAttempts: 1,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      topicUrl,
    }),
  });
  return {
    createdTopicName: result.topicTitle,
    createdTopicUrl: result.topicUrl,
    createdTopicSectionId: result.topicSectionId,
    createdTopicSectionNumber: result.topicSectionNumber,
    labelCreateUrl: result.labelCreateUrl,
    pageCreateUrl: result.pageCreateUrl,
    topicEditUrl: result.topicEditUrl,
    worksheetCreateUrl: result.worksheetCreateUrl,
  };
}

function buildExistingTopicResult(unit, topicUrl, sectionNumber, topicName) {
  const parsed = new URL(topicUrl);
  const courseId = parsed.searchParams.get("id")?.trim() ?? "";
  const sectionId = parsed.searchParams.get("sectionid")?.trim() ?? "";
  if (!courseId || !sectionId || !sectionNumber) {
    throw new Error(`Cannot reuse existing topic without course id, section id and section number: ${topicUrl}`);
  }
  const origin = parsed.origin;
  const buildCreateUrl = (activityType) => {
    const url = new URL(`${origin}/course/modedit.php`);
    url.searchParams.set("add", activityType);
    url.searchParams.set("type", "");
    url.searchParams.set("course", courseId);
    url.searchParams.set("section", String(sectionNumber));
    url.searchParams.set("return", "0");
    url.searchParams.set("classeSectionId", sectionId);
    return url.toString();
  };
  return {
    createdTopicName: topicName,
    createdTopicUrl: `${origin}/course/view.php?id=${courseId}&sectionid=${sectionId}`,
    createdTopicSectionId: sectionId,
    createdTopicSectionNumber: String(sectionNumber),
    labelCreateUrl: buildCreateUrl("label"),
    pageCreateUrl: buildCreateUrl("page"),
    topicEditUrl: `${origin}/course/format/multitopicmoe/_course_editsection.php?id=${sectionId}`,
    worksheetCreateUrl: buildCreateUrl("moeworksheets"),
  };
}

async function createOrResolveTopic(unit, clusterUrl, topicName) {
  const existingTopicUrl = EXISTING_TOPIC_URL_BY_UNIT[String(unit.id)] || "";
  if (existingTopicUrl) {
    const sectionNumber = EXISTING_TOPIC_SECTION_NUMBER_BY_UNIT[String(unit.id)] || "";
    if (sectionNumber) {
      return buildExistingTopicResult(unit, existingTopicUrl, sectionNumber, topicName);
    }
    return resolveExistingTopic(existingTopicUrl);
  }
  return createTopic(clusterUrl, topicName);
}

async function fetchRenderedLesson(datasetId, unit, lesson, numbering = null) {
  const tasks = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(datasetId)}/lessons/${encodeURIComponent(lesson.id)}/tasks`,
  );

  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error(`No tasks found for lesson ${lesson.id}`);
  }

  const taskIds = tasks.map((task) => String(task.id)).filter(Boolean);
  const payloadResponse = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(datasetId)}/tasks/payloads`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      taskIds,
      lessonId: String(lesson.id),
    }),
  });

  const payloads = Array.isArray(payloadResponse?.payloads) ? payloadResponse.payloads : [];
  if (payloads.length === 0) {
    throw new Error(`No payloads returned for lesson ${lesson.id}`);
  }

  const category = `${String(unit.name ?? "").trim()} + ${String(lesson.name ?? "").trim()}`;
  const sectionKind = SAFRUT_5781_MODE
    ? resolveSafrut5781SectionKind(lesson, numbering)
    : null;
  const renderBody = {
    payloads,
    datasetId,
    lessonId: String(lesson.id),
    lessonName: String(lesson.name ?? ""),
    lessonSectionType: String(lesson.lessonSectionType ?? ""),
    lessonSectionTypeKey: String(lesson.lessonSectionTypeKey ?? ""),
    sectionKind,
    unitId: String(unit.id),
    category,
    splitOptions: {
      includeAreaOne: true,
      pageStartIndex: 1,
    },
  };
  let moduleXml;
  let splitXml;
  if (datasetId === "classe-library-3") {
    const artifacts = await fetchJson(`${API_BASE}/render/classe-library-3-artifacts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(renderBody),
    });
    moduleXml = String(artifacts?.moduleXml ?? "");
    splitXml = String(artifacts?.splitXml ?? "");
    if (!moduleXml || !splitXml) {
      throw new Error(`Renderer returned incomplete classe-library-3 artifacts for lesson ${lesson.id}`);
    }
  } else {
    moduleXml = await fetchText(`${API_BASE}/render`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(renderBody),
    });
    splitXml = await fetchText(`${API_BASE}/renderSplitScreen`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(renderBody),
    });
  }

  return {
    payloadCount: payloads.length,
    taskCount: taskIds.length,
    moduleXml,
    splitXml,
    specialWidgetRows: extractSafrut5781SpecialWidgetRows(payloads, unit, lesson),
    contentPages: buildWorksheetContentSyncPages(
      parseSplitScreenXmlDetailed(splitXml),
      buildSafrut5781WorksheetContentSyncOptions({
        allowedPageNumbers: extractModuleQuestionPageNumbers(moduleXml),
        lessonNumber: numbering,
        lessonTitle: String(lesson.name ?? ""),
        dedupeContentHtml: SAFRUT_5781_MODE,
        skipShortTextOnlyPages: SAFRUT_5781_MODE,
      }),
    ),
  };
}

async function prerenderLessonsForUnit(datasetId, unit, lessons, numberingByLessonId) {
  const renderedByLessonId = new Map();

  await mapWithConcurrency(lessons, RENDER_CONCURRENCY, async (lesson, index) => {
    const lessonId = String(lesson.id);
    console.log(
      `    prerender ${index + 1}/${lessons.length}: ${lesson.name}`,
    );

    try {
      const cached = REUSE_RENDERED_ARTIFACTS ? loadPersistedRenderedLesson(unit, lesson) : null;
      if (cached) {
        renderedByLessonId.set(lessonId, {
          ok: true,
          rendered: cached,
        });
        return;
      }

      const rendered = await fetchRenderedLesson(
        datasetId,
        unit,
        lesson,
        numberingByLessonId?.get(lessonId) ?? null,
      );
      const artifactPaths = persistRenderedLessonArtifacts(unit, lesson, rendered);
      renderedByLessonId.set(lessonId, {
        ok: true,
        rendered: {
          ...rendered,
          artifactPaths,
          fromCache: false,
        },
      });
    } catch (error) {
      renderedByLessonId.set(lessonId, {
        ok: false,
        error: String(error instanceof Error ? error.message : error),
      });
    }
  });

  return renderedByLessonId;
}

async function createSectionLabel(labelUrl, meta) {
  return fetchJson(`${API_BASE}/render/moodle-label-content`, {
    maxAttempts: 4,
    retryBaseDelayMs: 5000,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      labelUrl,
      labelAutomationMeta: meta,
    }),
  });
}

async function createCustomLabel(labelUrl, labelName, labelContentHtml) {
  return fetchJson(`${API_BASE}/render/moodle-label-content`, {
    maxAttempts: 4,
    retryBaseDelayMs: 5000,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      labelUrl,
      labelName,
      labelContentHtml,
    }),
  });
}

async function createTeacherGuidePage(pageUrl, mergedHtml, meta) {
  return fetchJson(`${API_BASE}/render/moodle-page-content`, {
    maxAttempts: 1,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      pageUrl,
      pageContentHtml: mergedHtml,
      pageAutomationMeta: meta,
    }),
  });
}

async function createCustomPage(pageUrl, pageName, pageContentHtml) {
  return fetchJson(`${API_BASE}/render/moodle-page-content`, {
    maxAttempts: 1,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      pageUrl,
      pageName,
      pageContentHtml,
    }),
  });
}

function buildSafrut5781ContentBookName(unit, lesson, numbering, lessonDisplayName) {
  const workTitle = extractSafrut5781WorkTitle(unit?.name);
  const baseTitle = cleanText(lessonDisplayName || lesson?.name || "תוכן");
  const enrichmentTitle = /^העשרה\s*:/u.test(baseTitle)
    ? baseTitle
    : `העשרה: ${baseTitle}`;
  const withWorkTitle =
    workTitle && !enrichmentTitle.endsWith(`(${workTitle})`)
      ? `${enrichmentTitle} (${workTitle})`
      : enrichmentTitle;
  const numberingPrefix =
    Number.isInteger(numbering) && numbering > 0 ? `${numbering}. ` : "";

  return `${numberingPrefix}${withWorkTitle}`;
}

function buildSafrut5781ContentBookIntro(unit, lessonDisplayName) {
  const workTitle = extractSafrut5781WorkTitle(unit?.name);
  const title = cleanText(lessonDisplayName);
  return [title, workTitle ? `מתוך היצירה ${workTitle}.` : ""].filter(Boolean).join(" ");
}

async function createSafrut5781ContentBook(topicResult, unit, lesson, numbering, lessonDisplayName, contentHtml) {
  const { courseId, sectionNumber } = parseCourseSectionFromTopic(topicResult);
  const outputBase = path.join(
    OUTPUT_DIR,
    "content-books",
    `${sanitizeSegment(unit.name)}-${sanitizeSegment(unit.id)}`,
    `${String(numbering ?? "content").padStart(2, "0")}-${sanitizeSegment(lessonDisplayName || lesson.name)}`,
  );
  const contentHtmlPath = path.join(outputBase, "content.html");
  const reportPath = path.join(outputBase, "summary.json");
  const bookName = buildSafrut5781ContentBookName(unit, lesson, numbering, lessonDisplayName);

  ensureDirectory(outputBase);
  writeText(contentHtmlPath, contentHtml);

  const run = runNodeScript(
    CONTENT_BOOK_SCRIPT_PATH,
    {
      BOOK_CHAPTER_TITLE: cleanText(lesson?.name ?? lessonDisplayName ?? "תוכן"),
      BOOK_CONTENT_HTML_PATH: contentHtmlPath,
      BOOK_INTRO: buildSafrut5781ContentBookIntro(unit, lessonDisplayName),
      BOOK_NAME: bookName,
      COURSE_ID: courseId,
      OUT_DIR: outputBase,
      SECTION_NUMBER: sectionNumber,
      SUMMARY_PATH: reportPath,
      TOPIC_URL: topicResult.createdTopicUrl ?? "",
    },
    "content-book",
  );

  if (!run.ok) {
    throw new Error(`Content book creation failed: ${run.stderr || run.stdout || "unknown error"}`);
  }

  const report = fs.existsSync(reportPath)
    ? JSON.parse(fs.readFileSync(reportPath, "utf8"))
    : null;

  return {
    ...report,
    bookName,
    contentHtmlPath,
    reportPath,
    run,
  };
}

async function createWorksheet(worksheetUrl, moduleXml, contentPages, meta, options = {}) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet/full-sync`, {
    maxAttempts: 1,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      worksheetUrl,
      moduleXml,
      contentPages,
      relaxedMatching: true,
      respectPageNumbers: true,
      prepareExternalActivities: !(SAFRUT_5781_MODE && RUN_SPECIAL_ACTIVITY_POSTPROCESSOR),
      skipWorksheetSettingsUpdate: Boolean(options.skipWorksheetSettingsUpdate),
      worksheetExaminerInstructions: meta,
    }),
  });
}

async function createWorksheetShell(worksheetCreateUrl, meta) {
  return createWorksheetFromTemplate(worksheetCreateUrl, null, meta);
}

async function createWorksheetFromTemplate(createWorksheetUrl, sourceWorksheetUrl, worksheetExaminerInstructions) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet/create-from-template`, {
    maxAttempts: 4,
    retryBaseDelayMs: 5000,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      createWorksheetUrl,
      sourceWorksheetUrl,
      worksheetExaminerInstructions,
    }),
  });
}

async function updateWorksheetExaminerInstructions(worksheetUrl, meta) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet/examiner-instructions`, {
    maxAttempts: 1,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      worksheetUrl,
      worksheetExaminerInstructions: meta,
    }),
  });
}

async function createWorksheetQuestion(worksheetUrl, question) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet-questions/create`, {
    maxAttempts: 1,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      worksheetUrl,
      ...question,
    }),
  });
}

async function deleteWorksheetQuestions(worksheetUrl) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet-questions/delete`, {
    maxAttempts: 1,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      worksheetUrl,
      deleteAll: true,
    }),
  });
}

async function addWorksheetRandomQuestion(worksheetUrl) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet-questions/add-random`, {
    maxAttempts: 1,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      worksheetUrl,
      randomCount: 1,
    }),
  });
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

function cmidFromUrl(url) {
  const match = String(url ?? "").match(/[?&]id=(\d+)/u);
  return match?.[1] ?? null;
}

function parseCourseSectionFromTopic(topicResult) {
  const viewUrl = String(topicResult.createdTopicUrl ?? "");
  const parsed = new URL(viewUrl);
  return {
    courseId: parsed.searchParams.get("id") ?? "",
    sectionId: parsed.searchParams.get("sectionid") ?? "",
    sectionNumber: String(topicResult.createdTopicSectionNumber ?? ""),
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

async function runSafrut5781SpecialActivityPostprocessor(topicResult, unit, unitResult, sourceRows) {
  if (
    !RUN_SPECIAL_ACTIVITY_POSTPROCESSOR
    || !SAFRUT_5781_MODE
    || sourceRows.length === 0
  ) {
    return null;
  }

  const { courseId, sectionId, sectionNumber } = parseCourseSectionFromTopic(topicResult);
  const workTitle = extractSafrut5781WorkTitle(unit.name);
  const outputBase = path.join(
    OUTPUT_DIR,
    "special-activities",
    `${sanitizeSegment(unit.name)}-${sanitizeSegment(unit.id)}`,
  );
  const sourceWidgetsPath = path.join(outputBase, "source-special-widgets.json");
  const miniReportPath = path.join(outputBase, "batch-report.unit.json");
  const specialOutDir = path.join(outputBase, "activities");
  const settingsOutDir = path.join(outputBase, "activity-settings");

  ensureDirectory(outputBase);
  writeJson(sourceWidgetsPath, sourceRows);
  writeJson(miniReportPath, {
    apiBase: API_BASE,
    clusterName: CLUSTER_NAME,
    clusterUrl: CLUSTER_URL,
    datasetId: DATASET_ID,
    generatedAt: new Date().toISOString(),
    safrut5781Mode: SAFRUT_5781_MODE,
    unitCount: 1,
    units: [unitResult],
  });

  const specialRun = runNodeScript(
    SPECIAL_ACTIVITY_SCRIPT_PATH,
    {
      COURSE_ID: courseId,
      OUT_DIR: specialOutDir,
      OUTPUT_SLUG: sanitizeSegment(workTitle || unit.name),
      SECTION_ID: sectionId,
      SECTION_NUMBER: sectionNumber,
      MOODLE_SPECIAL_ACTIVITY_PLACEMENT:
        process.env.MOODLE_SPECIAL_ACTIVITY_PLACEMENT ?? "grouped",
      MOODLE_SPECIAL_ACTIVITY_RESUME_FROM_PROGRESS:
        path.join(specialOutDir, "activity-create-progress.json"),
      MOODLE_SPECIAL_ACTIVITY_SKIP_ARRANGE:
        process.env.MOODLE_SPECIAL_ACTIVITY_SKIP_ARRANGE ?? "false",
      SOURCE_WIDGETS_PATH: sourceWidgetsPath,
      TRANSFER_REPORT_PATH: miniReportPath,
      WORK_TITLE: workTitle,
    },
    "special-activities",
  );

  const settingsRun = specialRun.ok
    ? runNodeScript(
        SPECIAL_ACTIVITY_SETTINGS_SCRIPT_PATH,
        {
          OUT_DIR: settingsOutDir,
          SPECIAL_ACTIVITIES_PATH: path.join(specialOutDir, "summary.json"),
        },
        "special-activity-settings",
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

async function runSafrut5781WorksheetMarkFix(unit, unitResult) {
  if (!RUN_WORKSHEET_MARK_FIX || !SAFRUT_5781_MODE) {
    return null;
  }

  const targets = [];
  for (const lesson of unitResult.lessons ?? []) {
    if (!lesson?.createdWorksheetUrl) {
      continue;
    }
    targets.push({
      cluster: CLUSTER_NAME,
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
      cluster: CLUSTER_NAME,
      cmid: cmidFromUrl(unitResult.lotteryWorksheet.createdWorksheetUrl),
      lessonId: "summary-lottery",
      lessonName: unitResult.lotteryWorksheet.createdWorksheetName ?? "הגרלת שאלה מסכמת",
      numbering: null,
      unitId: unitResult.unitId ?? unit.id ?? null,
      unitName: unitResult.unitName ?? unit.name ?? null,
      worksheetUrl: unitResult.lotteryWorksheet.createdWorksheetUrl,
    });
  }

  if (targets.length === 0) {
    return null;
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
    includedClusters: [CLUSTER_NAME],
    targets,
  });

  const markFixRun = runNodeScript(
    WORKSHEET_MARK_FIX_SCRIPT_PATH,
    {
      MOODLE_HEADLESS: process.env.MOODLE_HEADLESS ?? "true",
    },
    "worksheet-mark-fix",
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

function resolveReferenceSectionId(unit, unitResult) {
  if (!RUN_REFERENCE_MODULE_CLONE || !SAFRUT_5781_MODE) {
    return "";
  }

  const workTitle = extractSafrut5781WorkTitle(unit?.name);
  const keys = [
    unitResult?.unitId,
    unit?.id,
    unitResult?.unitName,
    unit?.name,
    unitResult?.workTitle,
    unit?.workTitle,
    workTitle,
  ]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);

  for (const key of keys) {
    const mapped = REFERENCE_SECTION_BY_UNIT[key];
    if (mapped) {
      return String(mapped).trim();
    }
  }

  return REFERENCE_SECTION_ID;
}

async function runSafrut5781ReferenceModuleClone(topicResult, unit, unitResult) {
  const sourceSectionId = resolveReferenceSectionId(unit, unitResult);
  if (!sourceSectionId) {
    return null;
  }

  const { courseId, sectionId, sectionNumber } = parseCourseSectionFromTopic(topicResult);
  if (!courseId || !sectionId) {
    throw new Error("Cannot clone reference modules without target course and section id");
  }

  const outputBase = path.join(
    OUTPUT_DIR,
    "reference-module-clone",
    `${sanitizeSegment(unit.name)}-${sanitizeSegment(unit.id)}`,
  );
  const cloneRun = runNodeScript(
    REFERENCE_MODULE_CLONE_SCRIPT_PATH,
    {
      COURSE_ID: courseId,
      MODULE_TYPES: REFERENCE_MODULE_TYPES,
      OUT_DIR: outputBase,
      SOURCE_SECTION_ID: sourceSectionId,
      TARGET_SECTION_ID: sectionId,
      TARGET_SECTION_NUMBER: sectionNumber,
    },
    "reference-module-clone",
  );

  const summaryPath = path.join(outputBase, "summary.json");
  const summary = fs.existsSync(summaryPath)
    ? JSON.parse(fs.readFileSync(summaryPath, "utf8"))
    : null;

  if (!cloneRun.ok) {
    throw new Error(`Reference module clone failed: ${cloneRun.stderr || cloneRun.stdout || "unknown error"}`);
  }

  return {
    cloneRun,
    moduleTypes: REFERENCE_MODULE_TYPES,
    outDir: outputBase,
    sourceSectionId,
    summary,
    summaryPath,
  };
}

async function createSafrut5781LotteryWorksheet(topicResult, unit, summaryWorksheets) {
  if (!CREATE_SUMMARY_LOTTERY || summaryWorksheets.length === 0) {
    return null;
  }

  const workTitle = extractSafrut5781WorkTitle(unit.name);
  const lotteryMeta = buildAutomationMeta(unit, {
    lessonSectionType: "שאלת בגרות",
    name: "הגרלת שאלה מסכמת",
  }, null, {
    safrut5781Mode: true,
    sectionKind: "lottery",
  });
  const created = await createWorksheetFromTemplate(
    topicResult.worksheetCreateUrl,
    SOURCE_LOTTERY_WORKSHEET_URL,
    lotteryMeta,
  );
  const worksheetUrl = created.createdWorksheetUrl;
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
    createdWorksheetName: created.createdWorksheetName ?? `הגרלת שאלה מסכמת (${workTitle})`,
    createdWorksheetUrl: worksheetUrl,
    deletedSlotCount: deleteResult.deletedCount,
    randomSlot,
    sourceWorksheetSettingsUrl: created.sourceWorksheetSettingsUrl,
  };
}

async function main() {
  if (!CLUSTER_URL) {
    throw new Error("Missing MOODLE_CLUSTER_URL");
  }

  ensureDirectory(OUTPUT_DIR);

  const allUnits = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units`);
  const sourceUnits = (Array.isArray(allUnits) ? allUnits : []).concat(EXTRA_UNITS);
  const matchingUnits = dedupeUnits(
    sourceUnits
      .filter((unit) =>
        !DISABLE_CLUSTER_FILTER && CLUSTER_NAME
          ? String(unit.cluster ?? "").trim() === CLUSTER_NAME
          : true,
      )
      .filter((unit) => matchesSafrut5781CategoryFilter(unit))
      .filter((unit) => UNIT_ID_FILTER.size === 0 || UNIT_ID_FILTER.has(String(unit.id))),
  ).sort(sortUnits);

  if (matchingUnits.length === 0) {
    throw new Error(`No units found for cluster '${CLUSTER_NAME}' in dataset '${DATASET_ID}'`);
  }

  const report = {
    startedAt: new Date().toISOString(),
    apiBase: API_BASE,
    datasetId: DATASET_ID,
    clusterName: CLUSTER_NAME,
    disableClusterFilter: DISABLE_CLUSTER_FILTER,
    categoryNameFilter: Array.from(CATEGORY_NAME_FILTER),
    clusterUrl: CLUSTER_URL,
    contentOnlyLessonsAsBook: CONTENT_ONLY_LESSONS_AS_BOOK,
    createLabels: CREATE_LABELS,
    createLyricsBlock: CREATE_LYRICS_BLOCK,
    createSummaryLottery: CREATE_SUMMARY_LOTTERY,
    extraUnitCount: EXTRA_UNITS.length,
    renderConcurrency: RENDER_CONCURRENCY,
    reuseRenderedArtifacts: REUSE_RENDERED_ARTIFACTS,
    safrut5781Mode: SAFRUT_5781_MODE,
    syncConcurrency: SYNC_CONCURRENCY,
    twoPhaseWorksheetSync: TWO_PHASE_WORKSHEET_SYNC,
    unitCount: matchingUnits.length,
    units: [],
  };
  const reportPath = path.join(OUTPUT_DIR, "batch-report.json");
  const safrutAccessCodes = [];
  const safrutAccessCodesPath = path.join(OUTPUT_DIR, "safrut5781-summary-access-codes.json");

  console.log(`Units to automate in ${CLUSTER_NAME}: ${matchingUnits.length}`);

  for (let unitIndex = 0; unitIndex < matchingUnits.length; unitIndex += 1) {
    const unit = matchingUnits[unitIndex];
    console.log(`\n[${unitIndex + 1}/${matchingUnits.length}] Create topic for unit ${unit.name}`);

    const unitResult = {
      unitId: String(unit.id),
      sourceUnitId: sourceUnitIdFor(unit),
      unitName: String(unit.name ?? ""),
      categoryName:
        normalizeSafrut5781Title(unit.categoryName) || extractSafrut5781CategoryName(unit.name) || null,
      workTitle:
        normalizeSafrut5781Title(unit.workTitle) || extractSafrut5781WorkTitle(unit.name) || null,
      cluster: unit.cluster ?? null,
      pair: unit.pair ?? null,
      topic: null,
      lessons: [],
      skippedLessons: [],
      syncConcurrency: SYNC_CONCURRENCY,
      twoPhaseWorksheetSync: TWO_PHASE_WORKSHEET_SYNC,
      error: null,
    };
    report.units.push(unitResult);

    try {
      const topicResult = await createOrResolveTopic(unit, CLUSTER_URL, String(unit.name ?? "").trim());
      unitResult.topic = {
        createdTopicName: topicResult.createdTopicName,
        createdTopicUrl: topicResult.createdTopicUrl,
        createdTopicSectionId: topicResult.createdTopicSectionId,
        createdTopicSectionNumber: topicResult.createdTopicSectionNumber,
        worksheetCreateUrl: topicResult.worksheetCreateUrl,
        pageCreateUrl: topicResult.pageCreateUrl,
        labelCreateUrl: topicResult.labelCreateUrl,
      };

      const lessons = await fetchJson(
        `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units/${encodeURIComponent(sourceUnitIdFor(unit))}/lessons`,
      );
      const allLessons = (Array.isArray(lessons) ? lessons : []).slice().sort(sortLessons);
      const filteredLessons = allLessons.filter((lesson) => !shouldSkipLesson(lesson));
      const orderedLessons = PLACE_TEACHER_GUIDE_FIRST
        ? filteredLessons
            .filter((lesson) => isTeacherGuideLesson(lesson))
            .concat(filteredLessons.filter((lesson) => !isTeacherGuideLesson(lesson)))
        : filteredLessons;
      unitResult.skippedLessons = allLessons
        .filter((lesson) => shouldSkipLesson(lesson))
        .map((lesson) => ({
          lessonId: String(lesson.id),
          lessonName: String(lesson.name ?? ""),
          reason: isEvaluationLesson(lesson)
            ? "classified as evaluation"
            : SKIP_LESSON_IDS.has(String(lesson.id))
            ? "matched lesson id skip list"
            : "matched lesson name skip regex",
        }));
      const contentLessons = orderedLessons.filter((lesson) => !isTeacherGuideLesson(lesson));
      const numberingSourceLessons = PRESERVE_NUMBERING_FOR_SKIPPED_LESSONS
        ? allLessons.filter((lesson) => !isTeacherGuideLesson(lesson) && !isEvaluationLesson(lesson))
        : contentLessons;
      const numberingByLessonId = new Map(
        numberingSourceLessons.map((lesson, index) => [String(lesson.id), index + 1]),
      );
      let lastSectionLabelKey = null;
      let lyricsBlock = null;
      const unitSpecialWidgetRows = [];
      const pendingWorksheetSyncs = [];

      console.log(
        `  - prerender ${orderedLessons.length} lessons (concurrency ${RENDER_CONCURRENCY})`,
      );
      const prerenderedLessons = await prerenderLessonsForUnit(
        DATASET_ID,
        unit,
        orderedLessons,
        numberingByLessonId,
      );

      for (let lessonIndex = 0; lessonIndex < orderedLessons.length; lessonIndex += 1) {
        const lesson = orderedLessons[lessonIndex];
        const lessonStartedAt = Date.now();
        console.log(`  - lesson ${lessonIndex + 1}/${orderedLessons.length}: ${lesson.name}`);
        const numbering = numberingByLessonId.get(String(lesson.id)) ?? null;
        const lessonResult = {
          lessonId: String(lesson.id),
          lessonName: String(lesson.name ?? ""),
          numbering,
          status: "success",
          kind: null,
          payloadCount: 0,
          taskCount: 0,
          createdLabelName: null,
          createdLabelUrl: null,
          createdPageName: null,
          createdPageUrl: null,
          createdWorksheetName: null,
          createdWorksheetUrl: null,
          finalQuestionCount: 0,
          finalContentCount: 0,
          durationMs: null,
          renderedFromCache: false,
          renderArtifactDir: null,
          worksheetSyncDurationMs: null,
          worksheetSyncStepDurationsMs: null,
          error: null,
        };
        unitResult.lessons.push(lessonResult);

        try {
          const renderedEntry = prerenderedLessons.get(String(lesson.id));
          if (!renderedEntry?.ok) {
            throw new Error(renderedEntry?.error ?? `Render failed for lesson ${lesson.id}`);
          }

          const rendered = renderedEntry.rendered;
          const specialWidgetRowsForMeta = Array.isArray(rendered.specialWidgetRows)
            ? rendered.specialWidgetRows
            : [];
          const lessonMode = SAFRUT_5781_MODE
            ? resolveSafrut5781LessonMode(specialWidgetRowsForMeta)
            : null;
          const lessonDisplayName = SAFRUT_5781_MODE
            ? buildSafrut5781LessonDisplayName(lesson, specialWidgetRowsForMeta)
            : cleanText(lesson.name ?? "");
          const sectionKind = SAFRUT_5781_MODE
            ? resolveSafrut5781SectionKind(lesson, numbering)
            : null;
          const summaryAccessCode = SAFRUT_5781_MODE && sectionKind === "exam"
            ? buildSafrut5781AccessCode(extractSafrut5781WorkTitle(unit.name))
            : null;
          const meta = buildAutomationMeta(unit, lesson, numbering, {
            accessCode: summaryAccessCode,
            lessonDisplayName,
            lessonMode,
            safrut5781Mode: SAFRUT_5781_MODE,
            sectionKind,
          });
          lessonResult.sectionKind = sectionKind;
          if (lessonMode) {
            lessonResult.lessonMode = lessonMode;
          }
          if (lessonDisplayName && lessonDisplayName !== cleanText(lesson.name ?? "")) {
            lessonResult.lessonDisplayName = lessonDisplayName;
          }
          if (summaryAccessCode) {
            lessonResult.accessCode = summaryAccessCode;
            safrutAccessCodes.push({
              accessCode: summaryAccessCode,
              lessonId: String(lesson.id),
              lessonName: String(lesson.name ?? ""),
              unitId: String(unit.id),
              unitName: String(unit.name ?? ""),
            });
          }
          lessonResult.payloadCount = rendered.payloadCount;
          lessonResult.taskCount = rendered.taskCount;
          lessonResult.renderedFromCache = Boolean(rendered.fromCache);
          lessonResult.renderArtifactDir = rendered.artifactPaths?.artifactDir ?? null;
          lessonResult.renderQuality = buildRenderedLessonQuality(rendered);

          if (CREATE_LABELS && numbering !== null) {
            const sectionLabel = SAFRUT_5781_MODE
              ? resolveSafrut5781SectionLabel(lesson, numbering, lessonMode)
              : resolveLessonSectionLabel(numbering, lesson.lessonSectionType);
            if (sectionLabel && sectionLabel.key !== lastSectionLabelKey) {
              try {
                const labelResult = await createSectionLabel(topicResult.labelCreateUrl, meta);
                lessonResult.createdLabelName = labelResult.createdLabelName ?? sectionLabel.name;
                lessonResult.createdLabelUrl = labelResult.createdLabelUrl ?? null;
                lastSectionLabelKey = sectionLabel.key;
              } catch (error) {
                lessonResult.sectionLabelError = String(
                  error instanceof Error ? error.message : error,
                );
              }
            }
          }

          if (shouldCreateLyricsBlockForUnit(unit) && String(lesson.lessonSectionTypeKey ?? "") === "reading") {
            const lyricsPageHtml = extractLyricsPageHtml(rendered.splitXml, {
              datasetId: DATASET_ID,
            });
            if (lyricsPageHtml) {
              const textBlockLabelName = resolveTextBlockLabelName(unit);
              lyricsBlock = {
                lessonId: String(lesson.id),
                lessonName: String(lesson.name ?? ""),
                labelHtml: buildLyricsLabelHtml(textBlockLabelName),
                labelName: textBlockLabelName,
                pageHtml: lyricsPageHtml,
                pageName: `${textBlockLabelName} ${extractUnitWorkTitle(unit.name)}`.trim(),
              };
            }
          }

          if (SAFRUT_5781_MODE && isTeacherGuideLesson(lesson)) {
            const mergedPageContentHtml = buildContentOnlyLessonHtml(rendered);
            if (!mergedPageContentHtml) {
              throw new Error("Teacher guide produced no page content");
            }

            const pageName = buildSafrut5781TeacherGuideTitle(unit);
            const pageResult = await createCustomPage(
              topicResult.pageCreateUrl,
              pageName,
              buildSafrut5781TeacherGuideHtml(mergedPageContentHtml, unit),
            );
            lessonResult.kind = "page";
            lessonResult.createdPageName = pageResult.createdPageName;
            lessonResult.createdPageUrl = pageResult.createdPageUrl;
            lessonResult.finalContentCount = rendered.contentPages.length || 1;
            continue;
          }

          if (!hasModuleQuestions(rendered.moduleXml)) {
            const mergedPageContentHtml = buildContentOnlyLessonHtml(rendered);
            if (!mergedPageContentHtml) {
              throw new Error("Content-only lesson produced no page content");
            }

            if (SAFRUT_5781_MODE && CONTENT_ONLY_LESSONS_AS_BOOK) {
              const bookResult = await createSafrut5781ContentBook(
                topicResult,
                unit,
                lesson,
                numbering,
                lessonDisplayName,
                mergedPageContentHtml,
              );
              lessonResult.kind = "book";
              lessonResult.createdBookName = bookResult.bookName ?? null;
              lessonResult.createdBookUrl = bookResult.bookUrl ?? null;
              lessonResult.createdBookCmid = bookResult.cmid ?? null;
              lessonResult.contentBookReportPath = bookResult.reportPath ?? null;
            } else {
              const pageResult = await createTeacherGuidePage(
                topicResult.pageCreateUrl,
                mergedPageContentHtml,
                meta,
              );
              lessonResult.kind = "page";
              lessonResult.createdPageName = pageResult.createdPageName;
              lessonResult.createdPageUrl = pageResult.createdPageUrl;
            }
            lessonResult.finalContentCount = rendered.contentPages.length || 1;
            continue;
          }

          const existingWorksheetUrl = EXISTING_WORKSHEET_URL_BY_LESSON[String(lesson.id)] || "";
          if (existingWorksheetUrl) {
            lessonResult.kind = "worksheet";
            lessonResult.createdWorksheetName = [
              Number.isInteger(numbering) && numbering > 0 ? `${numbering}. ` : "",
              `${lessonDisplayName} (${unitResult.workTitle ?? extractSafrut5781WorkTitle(unit.name)})`,
            ].join("");
            lessonResult.createdWorksheetUrl = existingWorksheetUrl;
            lessonResult.createdWorksheetCmid = cmidFromUrl(existingWorksheetUrl);
            lessonResult.worksheetCreatedFromTemplate = false;
            lessonResult.reusedExistingWorksheet = true;
            pendingWorksheetSyncs.push({
              lessonResult,
              meta,
              numbering,
              rendered,
              skipWorksheetSettingsUpdate: true,
              specialWidgetRows: specialWidgetRowsForMeta,
            });
            continue;
          }

          if (TWO_PHASE_WORKSHEET_SYNC) {
            const worksheetShell = await createWorksheetShell(topicResult.worksheetCreateUrl, meta);
            lessonResult.kind = "worksheet";
            lessonResult.createdWorksheetName = worksheetShell.createdWorksheetName;
            lessonResult.createdWorksheetUrl = worksheetShell.createdWorksheetUrl;
            lessonResult.createdWorksheetCmid = worksheetShell.createdWorksheetCmid ?? null;
            lessonResult.worksheetCreatedFromTemplate = true;
            pendingWorksheetSyncs.push({
              lessonResult,
              meta,
              numbering,
              rendered,
              skipWorksheetSettingsUpdate: true,
              specialWidgetRows: specialWidgetRowsForMeta,
            });
            continue;
          }

          const worksheetResult = await createWorksheet(
            topicResult.worksheetCreateUrl,
            rendered.moduleXml,
            rendered.contentPages,
            meta,
          );
          lessonResult.kind = "worksheet";
          lessonResult.createdWorksheetName = worksheetResult.worksheetCreatedName;
          lessonResult.createdWorksheetUrl = worksheetResult.worksheetCreatedUrl;
          lessonResult.finalQuestionCount = worksheetResult.finalQuestionCount;
          lessonResult.finalContentCount = worksheetResult.finalContentCount;
          lessonResult.worksheetSyncDurationMs = worksheetResult.durationMs ?? null;
          lessonResult.worksheetSyncStepDurationsMs = worksheetResult.syncStepDurationsMs ?? null;
          const worksheetCmid = cmidFromUrl(worksheetResult.worksheetCreatedUrl);
          const specialWidgetRows = specialWidgetRowsForMeta.filter(shouldQueueSafrut5781SpecialActivity);
          if (worksheetCmid && specialWidgetRows.length > 0) {
            unitSpecialWidgetRows.push(
              ...specialWidgetRows.map((row) => ({
                ...row,
                numbering,
                worksheetCmid,
              })),
            );
            lessonResult.specialWidgetSourceCount = specialWidgetRowsForMeta.length;
            lessonResult.specialWidgetCount = specialWidgetRows.length;
          } else if (specialWidgetRowsForMeta.length > 0) {
            lessonResult.specialWidgetSourceCount = specialWidgetRowsForMeta.length;
            lessonResult.specialWidgetCount = 0;
          }
        } catch (error) {
          lessonResult.status = "error";
          lessonResult.error = String(error instanceof Error ? error.message : error);
        } finally {
          lessonResult.durationMs = Date.now() - lessonStartedAt;
          writeJson(reportPath, report);
          if (SAFRUT_5781_MODE) {
            writeJson(safrutAccessCodesPath, safrutAccessCodes);
          }
        }

        writeJson(reportPath, report);
        if (SAFRUT_5781_MODE) {
          writeJson(safrutAccessCodesPath, safrutAccessCodes);
        }
      }

      if (pendingWorksheetSyncs.length > 0) {
        console.log(
          `  - worksheet sync ${pendingWorksheetSyncs.length} worksheets (concurrency ${SYNC_CONCURRENCY})`,
        );
        const syncResults = await mapWithConcurrency(
          pendingWorksheetSyncs,
          SYNC_CONCURRENCY,
          async (target, index) => {
            const syncStartedAt = Date.now();
            console.log(
              `    sync ${index + 1}/${pendingWorksheetSyncs.length}: ${target.lessonResult.lessonName}`,
            );

            try {
              const worksheetResult = await createWorksheet(
                target.lessonResult.createdWorksheetUrl,
                target.rendered.moduleXml,
                target.rendered.contentPages,
                target.meta,
                {
                  skipWorksheetSettingsUpdate: target.skipWorksheetSettingsUpdate,
                },
              );
              return {
                ok: true,
                target,
                worksheetResult,
                durationMs: Date.now() - syncStartedAt,
              };
            } catch (error) {
              return {
                ok: false,
                target,
                error: String(error instanceof Error ? error.message : error),
                durationMs: Date.now() - syncStartedAt,
              };
            }
          },
        );

        for (const syncResult of syncResults) {
          const { lessonResult } = syncResult.target;
          lessonResult.worksheetSyncDurationMs = syncResult.durationMs;

          if (!syncResult.ok) {
            lessonResult.status = "error";
            lessonResult.error = syncResult.error;
            continue;
          }

          const worksheetResult = syncResult.worksheetResult;
          lessonResult.createdWorksheetName =
            worksheetResult.worksheetCreatedName ?? lessonResult.createdWorksheetName;
          lessonResult.createdWorksheetUrl =
            worksheetResult.worksheetCreatedUrl ?? lessonResult.createdWorksheetUrl;
          lessonResult.finalQuestionCount = worksheetResult.finalQuestionCount;
          lessonResult.finalContentCount = worksheetResult.finalContentCount;
          lessonResult.worksheetSyncDurationMs = worksheetResult.durationMs ?? syncResult.durationMs;
          lessonResult.worksheetSyncStepDurationsMs = worksheetResult.syncStepDurationsMs ?? null;
          lessonResult.importedCategory = worksheetResult.importedCategory ?? null;
          lessonResult.missingQuestionCount = worksheetResult.missingQuestionCount ?? null;
          lessonResult.questionBatchCount = worksheetResult.questionBatchCount ?? null;
          lessonResult.templateCopiedFieldCount =
            worksheetResult.templateCopiedFieldCount
            ?? lessonResult.templateCopiedFieldCount
            ?? null;

          const worksheetCmid = cmidFromUrl(lessonResult.createdWorksheetUrl);
          const specialWidgetRows = syncResult.target.specialWidgetRows.filter(
            shouldQueueSafrut5781SpecialActivity,
          );
          if (worksheetCmid && specialWidgetRows.length > 0) {
            unitSpecialWidgetRows.push(
              ...specialWidgetRows.map((row) => ({
                ...row,
                numbering: syncResult.target.numbering,
                worksheetCmid,
              })),
            );
            lessonResult.specialWidgetSourceCount = syncResult.target.specialWidgetRows.length;
            lessonResult.specialWidgetCount = specialWidgetRows.length;
          } else if (syncResult.target.specialWidgetRows.length > 0) {
            lessonResult.specialWidgetSourceCount = syncResult.target.specialWidgetRows.length;
            lessonResult.specialWidgetCount = 0;
          }
        }

        writeJson(reportPath, report);
        if (SAFRUT_5781_MODE) {
          writeJson(safrutAccessCodesPath, safrutAccessCodes);
        }
      }

      if (SAFRUT_5781_MODE && CREATE_SUMMARY_LOTTERY) {
        const summaryWorksheets = unitResult.lessons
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

        if (summaryWorksheets.length > 0) {
          console.log(`  - summary lottery worksheet (${summaryWorksheets.length} questions)`);
          try {
            unitResult.lotteryWorksheet = await createSafrut5781LotteryWorksheet(
              topicResult,
              unit,
              summaryWorksheets,
            );
          } catch (error) {
            unitResult.lotteryWorksheet = {
              error: String(error instanceof Error ? error.message : error),
            };
          }
          writeJson(reportPath, report);
          writeJson(safrutAccessCodesPath, safrutAccessCodes);
        }
      }

      if (SAFRUT_5781_MODE && unitSpecialWidgetRows.length > 0) {
        console.log(`  - special activities (${unitSpecialWidgetRows.length} widgets)`);
        try {
          unitResult.specialActivities = await runSafrut5781SpecialActivityPostprocessor(
            topicResult,
            unit,
            unitResult,
            unitSpecialWidgetRows,
          );
        } catch (error) {
          unitResult.specialActivities = {
            error: String(error instanceof Error ? error.message : error),
            sourceWidgetCount: unitSpecialWidgetRows.length,
          };
        }
        writeJson(reportPath, report);
      }

      if (SAFRUT_5781_MODE && RUN_WORKSHEET_MARK_FIX) {
        console.log("  - worksheet mark normalization");
        try {
          unitResult.worksheetMarkFix = await runSafrut5781WorksheetMarkFix(unit, unitResult);
        } catch (error) {
          unitResult.worksheetMarkFix = {
            error: String(error instanceof Error ? error.message : error),
          };
        }
        writeJson(reportPath, report);
      }

      if (SAFRUT_5781_MODE && RUN_REFERENCE_MODULE_CLONE) {
        const referenceSectionId = resolveReferenceSectionId(unit, unitResult);
        if (referenceSectionId) {
          console.log(`  - reference module clone (${REFERENCE_MODULE_TYPES})`);
          try {
            unitResult.referenceModuleClone = await runSafrut5781ReferenceModuleClone(
              topicResult,
              unit,
              unitResult,
            );
          } catch (error) {
            unitResult.referenceModuleClone = {
              error: String(error instanceof Error ? error.message : error),
              moduleTypes: REFERENCE_MODULE_TYPES,
              sourceSectionId: referenceSectionId,
            };
          }
          writeJson(reportPath, report);
        }
      }

      if (shouldCreateLyricsBlockForUnit(unit) && lyricsBlock) {
        console.log(`  - lyrics block: ${lyricsBlock.pageName}`);
        try {
          const labelResult = await createCustomLabel(
            topicResult.labelCreateUrl,
            lyricsBlock.labelName,
            lyricsBlock.labelHtml,
          );
          const pageResult = await createCustomPage(
            topicResult.pageCreateUrl,
            lyricsBlock.pageName,
            lyricsBlock.pageHtml,
          );
          unitResult.lyricsBlock = {
            sourceLessonId: lyricsBlock.lessonId,
            sourceLessonName: lyricsBlock.lessonName,
            createdLabelName: labelResult.createdLabelName ?? lyricsBlock.labelName,
            createdLabelUrl: labelResult.createdLabelUrl ?? null,
            createdPageName: pageResult.createdPageName ?? lyricsBlock.pageName,
            createdPageUrl: pageResult.createdPageUrl ?? null,
          };
        } catch (error) {
          unitResult.lyricsBlock = {
            sourceLessonId: lyricsBlock.lessonId,
            sourceLessonName: lyricsBlock.lessonName,
            error: String(error instanceof Error ? error.message : error),
          };
        }
      }
    } catch (error) {
      unitResult.error = String(error instanceof Error ? error.message : error);
    }

    unitResult.quality = buildUnitAutomationQuality(unitResult);
    writeJson(reportPath, report);
    if (SAFRUT_5781_MODE) {
      writeJson(safrutAccessCodesPath, safrutAccessCodes);
    }
  }

  report.endedAt = new Date().toISOString();
  report.qualitySummary = buildReportQualitySummary(report);
  writeJson(reportPath, report);
  if (SAFRUT_5781_MODE) {
    writeJson(safrutAccessCodesPath, safrutAccessCodes);
  }
  console.log(`\nReport written: ${reportPath}`);

  const failures = report.units.some(
    (unit) => unit.error || unit.lessons.some((lesson) => lesson.status === "error"),
  );
  if (failures) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("moodle-batch-cluster-units failed:");
  console.error(error);
  process.exitCode = 1;
});
