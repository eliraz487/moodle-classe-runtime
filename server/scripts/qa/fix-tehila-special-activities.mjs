import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import process from "node:process";
import { JSDOM } from "jsdom";
import { request } from "playwright";

const API_BASE = process.env.QA_BASE_API ?? "http://127.0.0.1:3000";
const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = process.env.COURSE_ID ?? "16829";
const ALLOW_DEFAULT_TOPIC = process.env.ALLOW_DEFAULT_TOPIC === "1";
const SECTION_ID = process.env.SECTION_ID ?? (ALLOW_DEFAULT_TOPIC ? "216310" : "");
const SECTION_NUMBER = process.env.SECTION_NUMBER ?? (ALLOW_DEFAULT_TOPIC ? "13" : "");
let effectiveSectionNumber = SECTION_NUMBER;
const TOPIC_URL = `${ORIGIN}/course/view.php?id=${COURSE_ID}&sectionid=${SECTION_ID}`;
const TOPIC_EDIT_URL = `${TOPIC_URL}&notifyeditingon=1`;
const WORK_TITLE = process.env.WORK_TITLE ?? "תהילה";
const OUTPUT_SLUG = process.env.OUTPUT_SLUG ?? "tehila";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR
    ?? "output/qa/live/fix-tehila-special-activities-2026-05-25",
);
const REPORT_PATH = path.resolve(
  process.env.TRANSFER_REPORT_PATH
    ?? "output/qa/live/transfer-tehila-2026-05-25/batch-report.json",
);
const SOURCE_WIDGETS_PATH = path.resolve(
  process.env.SOURCE_WIDGETS_PATH ?? path.join(OUT_DIR, "source-special-widgets.json"),
);
const DRY_RUN = process.env.DRY_RUN === "1";
const SPECIAL_ACTIVITY_PLACEMENT = String(
  process.env.MOODLE_SPECIAL_ACTIVITY_PLACEMENT ?? "grouped",
).toLowerCase();
const SKIP_ACTIVITY_ARRANGE =
  String(process.env.MOODLE_SPECIAL_ACTIVITY_SKIP_ARRANGE ?? "false").toLowerCase() === "true"
  || process.env.MOODLE_SPECIAL_ACTIVITY_SKIP_ARRANGE === "1";
const UPDATE_EXISTING_STUDENT_ACTIVITIES_LABEL =
  String(process.env.MOODLE_SPECIAL_ACTIVITY_UPDATE_EXISTING_LABEL ?? "false").toLowerCase() === "true"
  || process.env.MOODLE_SPECIAL_ACTIVITY_UPDATE_EXISTING_LABEL === "1";
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "1800000", 10) || 1_800_000,
);
const WORKSHEET_UPDATE_CONCURRENCY = Math.max(
  1,
  Number.parseInt(process.env.MOODLE_SPECIAL_WORKSHEET_UPDATE_CONCURRENCY ?? "2", 10) || 2,
);
const RESUME_ACTIVITY_PROGRESS_PATH = process.env.MOODLE_SPECIAL_ACTIVITY_RESUME_FROM_PROGRESS
  ? path.resolve(process.env.MOODLE_SPECIAL_ACTIVITY_RESUME_FROM_PROGRESS)
  : "";
const STUDENT_ACTIVITIES_LABEL_NAME = "פעילות ביצירה";
const LEGACY_STUDENT_ACTIVITIES_LABEL_NAMES = new Set([
  STUDENT_ACTIVITIES_LABEL_NAME,
  "פעילויות ביצירה",
  "פעילויות לתלמידים",
]);

// ספרות תשפ"א: רכיבי Classe אינטראקטיביים נשמרים כפעילויות Moodle נפרדות,
// ובדף העבודה נשארת שאלת description עם קישור מעוצב לפעילות.
const ACTIVITY_KINDS = {
  wordcloud: {
    modType: "wordcloud",
    label: "ענן מילים",
    buttonText: "מעבר לענן מילים",
    iconUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/cloud.png",
    iconAlt: "ענן מילים",
    buttonEmoji: "☁️",
    buttonEmojiHtml: "&#9729;&#65039;",
    color: "#832BAB",
  },
  stickynotes: {
    modType: "stickynotes",
    label: "לוח פתקים",
    buttonText: "מעבר ללוח פתקים",
    iconUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/notes.png",
    iconAlt: "לוח פתקים",
    buttonEmoji: "📄",
    buttonEmojiHtml: "&#128196;",
    color: "#2522C3",
  },
  choice: {
    modType: "choice",
    label: "סקר",
    buttonText: "מעבר לסקר",
    iconUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/survey.png",
    iconAlt: "סקר",
    buttonEmoji: "📊",
    buttonEmojiHtml: "&#128202;",
    color: "#268731",
  },
  forum: {
    modType: "forum",
    label: "פורום",
    buttonText: "מעבר לפורום",
    iconUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/forum.png",
    iconAlt: "פורום",
    buttonEmoji: "💬",
    buttonEmojiHtml: "&#128172;",
    color: "#AE641E",
  },
};

function ensureDirectory(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

function readJsonIfExists(filePath, fallback) {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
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

function looseComparableText(value) {
  return cleanText(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function activityIconImageHtml(kind, size) {
  const activityKind = kind ?? ACTIVITY_KINDS.forum;
  return `<img class="img-fluid classe-activity-icon-image" src="${escapeHtml(activityKind.iconUrl)}" alt="${escapeHtml(activityKind.iconAlt ?? activityKind.label)}" style="width:${size}px; height:${size}px; display:inline-block; vertical-align:middle; object-fit:contain;">`;
}

function htmlDecode(value) {
  const dom = new JSDOM(`<!doctype html><textarea>${value}</textarea>`);
  return dom.window.document.querySelector("textarea")?.value ?? value;
}

function appendInlineStyle(existingStyle, styleToAppend) {
  const normalized = String(existingStyle ?? "").trim();
  if (!normalized) {
    return styleToAppend;
  }
  const separator = normalized.endsWith(";") ? "" : ";";
  return `${normalized}${separator} ${styleToAppend}`;
}

function normalizeVisualWhitespace(value) {
  return String(value ?? "").replace(/[\s\u00a0\u1680\u180e\u2000-\u200d\u2028\u2029\u202f\u205f\u3000\ufeff]+/gu, "");
}

function isBlankQuestionEdgeNode(node) {
  if (node.nodeType === 8) {
    return true;
  }
  if (node.nodeType === 3) {
    return normalizeVisualWhitespace(node.textContent ?? "") === "";
  }
  if (node.nodeType !== 1) {
    return false;
  }

  const element = node;
  const tagName = element.tagName.toLowerCase();
  if (tagName === "br") {
    return true;
  }
  if (
    element.querySelector(
      "audio, canvas, iframe, img, input, math, object, ol, select, svg, table, textarea, ul, video",
    )
  ) {
    return false;
  }
  if (normalizeVisualWhitespace(element.textContent ?? "") !== "") {
    return false;
  }
  return Array.from(element.childNodes).every(isBlankQuestionEdgeNode);
}

function stripEdgeBlankQuestionNodes(container) {
  while (container.firstChild && isBlankQuestionEdgeNode(container.firstChild)) {
    container.firstChild.remove();
  }
  while (container.lastChild && isBlankQuestionEdgeNode(container.lastChild)) {
    container.lastChild.remove();
  }
}

function normalizeActivityQuestionHtml(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;

  stripSourceVisualStyling(document);
  unwrapSingleCellLayoutTables(document);

  const textStyle =
    "font-size:1.125rem; font-family:'Assistant','Segoe UI',Arial,sans-serif; color:#374151; line-height:1.7;";
  document.querySelectorAll("div, p, span, li, td, th, strong, em, u").forEach((element) => {
    element.setAttribute(
      "style",
      appendInlineStyle(element.getAttribute("style"), textStyle),
    );
  });

  document.querySelectorAll("p").forEach((paragraph) => {
    paragraph.setAttribute(
      "style",
      appendInlineStyle(paragraph.getAttribute("style"), "margin:0 0 0.65rem 0;"),
    );
  });

  document.querySelectorAll("table").forEach((table) => {
    table.setAttribute(
      "style",
      appendInlineStyle(
        table.getAttribute("style"),
        "width:100%; max-width:100%; border-collapse:collapse; direction:rtl; margin:0.75rem 0;",
      ),
    );
  });

  document.querySelectorAll("td, th").forEach((cell) => {
    cell.setAttribute(
      "style",
      appendInlineStyle(
        cell.getAttribute("style"),
        "border:1px solid #d1d5db; padding:10px 12px; vertical-align:top; text-align:right; background:transparent;",
      ),
    );
  });

  stripEdgeBlankQuestionNodes(document.body);

  const firstElement = document.body.firstElementChild;
  if (firstElement) {
    firstElement.setAttribute(
      "style",
      appendInlineStyle(firstElement.getAttribute("style"), "margin-top:0; padding-top:0;"),
    );
  }
  const lastElement = document.body.lastElementChild;
  if (lastElement) {
    lastElement.setAttribute(
      "style",
      appendInlineStyle(lastElement.getAttribute("style"), "margin-bottom:0;"),
    );
  }

  return document.body.innerHTML.trim();
}

function unwrapSingleCellLayoutTables(document) {
  document.querySelectorAll("table").forEach((table) => {
    const cells = Array.from(table.rows ?? [])
      .flatMap((row) => Array.from(row.cells ?? []));

    if (cells.length !== 1) {
      return;
    }

    const cell = cells[0];
    const block = document.createElement("div");
    block.setAttribute(
      "style",
      [
        "margin:0.75rem 0",
        "padding:0",
        "direction:rtl",
        "text-align:right",
        "font-size:1.125rem",
        "font-family:'Assistant','Segoe UI',Arial,sans-serif",
        "line-height:1.7",
        "color:#374151",
      ].join("; "),
    );

    Array.from(cell.childNodes).forEach((child) => {
      block.appendChild(child);
    });
    stripEdgeBlankQuestionNodes(block);
    table.replaceWith(block);
  });
}

function stripSourceVisualStyling(document) {
  document
    .querySelectorAll("[color], [face], [size], [bgcolor], [align], [class], [data-mce-style], [data-mce-bogus]")
    .forEach((element) => {
      element.removeAttribute("color");
      element.removeAttribute("face");
      element.removeAttribute("size");
      element.removeAttribute("bgcolor");
      element.removeAttribute("align");
      element.removeAttribute("class");
      element.removeAttribute("data-mce-style");
      element.removeAttribute("data-mce-bogus");
    });

  document.querySelectorAll("[style]").forEach((element) => {
    const cleanedStyle = cleanSourceInlineStyle(
      element.getAttribute("style") ?? "",
      element.tagName.toLowerCase(),
    );
    if (cleanedStyle) {
      element.setAttribute("style", cleanedStyle);
    } else {
      element.removeAttribute("style");
    }
  });

  document.querySelectorAll("font").forEach((fontElement) => {
    fontElement.replaceWith(...Array.from(fontElement.childNodes));
  });
}

function cleanSourceInlineStyle(style, tagName) {
  return String(style ?? "")
    .split(";")
    .map((declaration) => declaration.trim())
    .filter(Boolean)
    .filter((declaration) => {
      const property = declaration.split(":")[0]?.trim().toLowerCase();
      return property && !shouldDropSourceStyleProperty(property, tagName);
    })
    .join("; ");
}

function shouldDropSourceStyleProperty(property, tagName) {
  if (
    property === "color" ||
    property.endsWith("color") ||
    property.startsWith("background") ||
    property === "font" ||
    property.startsWith("font-") ||
    property === "line-height" ||
    property === "letter-spacing" ||
    property === "word-spacing" ||
    property === "text-align" ||
    property === "text-indent" ||
    property === "text-transform" ||
    property === "text-shadow" ||
    property === "text-decoration" ||
    property === "text-decoration-line" ||
    property.startsWith("border") ||
    property === "box-shadow" ||
    property === "outline" ||
    property.startsWith("outline-") ||
    property === "filter" ||
    property === "opacity"
  ) {
    return true;
  }

  if (
    tagName !== "img" &&
    (property === "display" ||
      property === "position" ||
      property === "top" ||
      property === "right" ||
      property === "bottom" ||
      property === "left" ||
      property === "float" ||
      property === "clear" ||
      property === "overflow" ||
      property === "transform" ||
      property === "direction" ||
      property === "unicode-bidi" ||
      property === "white-space" ||
      property.startsWith("margin") ||
      property.startsWith("padding") ||
      property === "width" ||
      property === "height" ||
      property === "min-width" ||
      property === "min-height" ||
      property === "max-width" ||
      property === "max-height" ||
      property.startsWith("flex") ||
      property.startsWith("grid") ||
      property === "gap")
  ) {
    return true;
  }

  return false;
}

function isElement(node, tag) {
  return node && node.tagName?.toUpperCase() === tag;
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
      continue;
    }
    if (isElement(element, "SELECT")) {
      if (element.multiple) {
        const selectedValues = Array.from(element.selectedOptions ?? [])
          .map((option) => option.value)
          .filter((value) => value !== "");
        if (selectedValues.length === 0) {
          continue;
        }
        fields[name] = selectedValues.at(-1) ?? "";
        continue;
      }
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
    form.querySelector('input[name="submitbutton"], button[name="submitbutton"]')
    ?? form.querySelector('input[name="submitbutton2"], button[name="submitbutton2"]');
  if (button) {
    return {
      name: button.getAttribute("name"),
      value: button.getAttribute("value") ?? button.textContent?.trim() ?? "1",
    };
  }
  return fallback;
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

async function getHtml(context, url, label) {
  const response = await context.get(url, { failOnStatusCode: false, timeout: REQUEST_TIMEOUT_MS });
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  if (!response.ok()) {
    throw new Error(`${label} failed with HTTP ${response.status()} for ${url}`);
  }
  const result = {
    body,
    url: response.url(),
  };
  Object.defineProperty(result, "doc", {
    configurable: true,
    enumerable: true,
    get() {
      const doc = new JSDOM(body, { url: response.url() }).window.document;
      Object.defineProperty(result, "doc", {
        configurable: true,
        enumerable: true,
        value: doc,
      });
      return doc;
    },
  });
  return result;
}

async function fetchJson(url, options) {
  const response = await requestText(url, options);
  const text = response.body;
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error(`HTTP ${response.statusCode} from ${url}: ${text.slice(0, 500)}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON from ${url}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiPost(pathname, body) {
  if (DRY_RUN) {
    return { dryRun: true, pathname, body };
  }
  const url = `${API_BASE}${pathname}`;
  const options = {
    method: "POST",
    headers: { "content-type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  };
  let lastText = "";
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const response = await requestText(url, options);
    const text = response.body;
    lastText = text;
    if (response.statusCode >= 200 && response.statusCode < 300) {
      try {
        return JSON.parse(text);
      } catch (error) {
        throw new Error(`Invalid JSON from ${url}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const retryable =
      response.statusCode >= 500
      || /HTTP 50[234]|ECONNRESET|ETIMEDOUT|timeout/iu.test(text);
    if (retryable && attempt < 4) {
      await sleep(1200 * attempt);
      continue;
    }

    throw new Error(`HTTP ${response.statusCode} from ${url}: ${text.slice(0, 500)}`);
  }
  throw new Error(`HTTP retry exhausted from ${url}: ${lastText.slice(0, 500)}`);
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

function buildStudentActivitiesLabelHtml() {
  return `<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">
<div dir="rtl" style="font-family:'Assistant',sans-serif; width:100%; text-align:right; box-sizing:border-box; padding:0; margin:20px 0; overflow:visible;">
  <div style="text-align:right; width:100%; direction:rtl; margin-bottom:10px;">
    <div style="display:inline-flex; align-items:center; padding:8px 14px 8px 20px; background-color:#f8fafc; border:1px solid #cbd5e1; border-right:5px solid #475569; border-radius:999px; font-family:'Assistant',Arial,sans-serif; color:#334155; font-size:17px; gap:10px; box-shadow:0 2px 8px rgba(15,23,42,0.04); line-height:1.2; text-align:right;">
      <span style="width:32px; height:32px; border-radius:50%; background-color:#ffffff; display:flex; align-items:center; justify-content:center; box-shadow:inset 0 0 0 1px #cbd5e1; flex-shrink:0;">
        <span style="font-size:16px; line-height:1;">🎯</span>
      </span>
      <span style="font-weight:800;">פעילות ביצירה</span>
    </div>
  </div>
  <p style="margin:0; font-size:16px; color:#475569; font-style:italic; line-height:1.5; text-align:right; padding:0;">פעילויות באזור זה משולבות בתוך השיעורים, אך מוסתרות לצפייה בעמוד הראשי של הקורס.</p>
</div>`;
}

async function createStudentActivitiesLabel(context, reportData) {
  await refreshEffectiveSectionNumber(context);
  const currentSectionNumber = effectiveSectionNumber || SECTION_NUMBER;
  const labelUrl = currentSectionNumber
    ? `${ORIGIN}/course/modedit.php?add=label&type&course=${encodeURIComponent(COURSE_ID)}&section=${encodeURIComponent(currentSectionNumber)}&return=0`
    : reportData.report?.units?.[0]?.topic?.labelCreateUrl;
  if (!labelUrl) {
    throw new Error("Missing labelCreateUrl for student activities label");
  }

  return apiPost("/render/moodle-label-content", {
    labelUrl,
    labelName: STUDENT_ACTIVITIES_LABEL_NAME,
    labelContentHtml: buildStudentActivitiesLabelHtml(),
  });
}

function cmidFromUrl(url) {
  const parsed = new URL(url);
  const cmid = parsed.searchParams.get("id") ?? parsed.searchParams.get("cmid") ?? "";
  if (!cmid) {
    throw new Error(`Could not extract cmid from URL: ${url}`);
  }
  return cmid;
}

function selectTopicSection(document) {
  const byStableSectionId =
    document.querySelector(`li.section[data-id="${SECTION_ID}"]`) ??
    document.querySelector(`li.section.sectionid-${SECTION_ID}`) ??
    document.querySelector(`[data-for="section"][data-id="${SECTION_ID}"]`)?.closest("li.section") ??
    document.querySelector(`[data-id="${SECTION_ID}"]`)?.closest("li.section") ??
    null;
  if (byStableSectionId) {
    return byStableSectionId;
  }

  const sectionNumber = effectiveSectionNumber || SECTION_NUMBER;
  return document.querySelector(`#section-${sectionNumber}`)
    ?? document.querySelector(`li.section[data-number="${sectionNumber}"]`)
    ?? document.querySelector(`li.section[data-sectionid="${sectionNumber}"]`)
    ?? null;
}

function escapeRegExp(value) {
  return String(value ?? "").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function topicSectionHtml(html) {
  const sectionId = escapeRegExp(SECTION_ID);
  const sectionNumber = escapeRegExp(effectiveSectionNumber || SECTION_NUMBER);
  const startPattern = new RegExp(
    `<li\\b(?=[^>]*(?:\\bid=["']section-${sectionNumber}["']|\\bdata-id=["']${sectionId}["']|\\bclass=["'][^"']*\\bsectionid-${sectionId}\\b))[^>]*>`,
    "iu",
  );
  const match = html.match(startPattern);
  if (!match || match.index == null) {
    return html;
  }
  const start = match.index;
  const rest = html.slice(start + match[0].length);
  const nextMatch = rest.match(/<li\b[^>]*\bid=["']section-\d+["']/iu);
  const end = nextMatch?.index == null
    ? html.length
    : start + match[0].length + nextMatch.index;
  return html.slice(start, end);
}

async function refreshEffectiveSectionNumber(context) {
  if (!SECTION_ID) {
    return effectiveSectionNumber;
  }
  const page = await getHtml(context, TOPIC_EDIT_URL, "topic section number resolve");
  const section = selectTopicSection(page.doc);
  const resolved =
    section?.getAttribute("data-number")?.trim()
    || section?.getAttribute("data-sectionid")?.trim()
    || section?.id?.match(/^section-(\d+)$/u)?.[1]
    || effectiveSectionNumber
    || SECTION_NUMBER;
  effectiveSectionNumber = resolved;
  return effectiveSectionNumber;
}

function extractActivities(html) {
  const scopedHtml = topicSectionHtml(html);
  const activities = [];
  const modulePattern = /<li\b(?=[^>]*\bid=["']module-(\d+)["'])([\s\S]*?)(?=<li\b[^>]*\bid=["']module-\d+["']|<\/ul>|<\/section>|$)/giu;
  for (const match of scopedHtml.matchAll(modulePattern)) {
    const cmid = match[1];
    const block = match[0];
    const className = block.match(/\bclass=["']([^"']*)["']/iu)?.[1] ?? "";
    const modType = className.match(/\bmodtype_([^\s"']+)/u)?.[1] ?? null;
    const rawName =
      block.match(/\bdata-activityname=["']([^"']*)["']/iu)?.[1]
      ?? block.match(/<span\b[^>]*class=["'][^"']*\binstancename\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/iu)?.[1]
      ?? "";
    const rawUrl =
      block.match(/\bhref=["']([^"']*\/mod\/[^"']*\/view\.php\?id=\d+[^"']*)["']/iu)?.[1]
      ?? null;
    activities.push({
      cmid,
      modType,
      name: cleanText(htmlDecode(rawName)),
      viewUrl: rawUrl ? new URL(htmlDecode(rawUrl), TOPIC_URL).toString() : null,
    });
  }
  return activities;
}

function findMoveCopyLink(html, cmid) {
  const scopedHtml = topicSectionHtml(html);
  const marker = `id="module-${cmid}"`;
  const targetIndex = scopedHtml.indexOf(marker);
  const liSlice = targetIndex >= 0 ? scopedHtml.slice(targetIndex, targetIndex + 40_000) : "";
  const href =
    liSlice.match(/href=["']([^"']*copy=\d+[^"']*)["']/iu)?.[1]
    ?? null;
  if (href) {
    return new URL(htmlDecode(href), TOPIC_URL).toString();
  }

  const sesskey =
    html.match(/"sesskey":"([^"]+)"/u)?.[1]
    ?? html.match(/[?&]sesskey=([A-Za-z0-9]+)/u)?.[1]
    ?? "";
  const sectionNumber = Number.parseInt(effectiveSectionNumber || SECTION_NUMBER, 10);
  if (sesskey && Number.isFinite(sectionNumber)) {
    return `${ORIGIN}/course/mod.php?sr=${Math.max(sectionNumber - 1, 0)}&sesskey=${encodeURIComponent(sesskey)}&copy=${encodeURIComponent(cmid)}`;
  }

  throw new Error(`Could not find move/copy link for cmid ${cmid}`);
}

function findMoveHereBefore(html, beforeCmid) {
  const scopedHtml = topicSectionHtml(html);
  const marker = `id="module-${beforeCmid}"`;
  const targetIndex = scopedHtml.indexOf(marker);
  if (targetIndex < 0) {
    throw new Error(`Could not find target cmid ${beforeCmid} while moving`);
  }
  const beforeSlice = scopedHtml.slice(Math.max(0, targetIndex - 30_000), targetIndex);
  const links = Array.from(beforeSlice.matchAll(/href="([^"]*(?:movehere|moveto=)[^"]*)"/giu));
  const last = links.at(-1)?.[1];
  if (!last) {
    throw new Error(`Could not find movehere link before cmid ${beforeCmid}`);
  }
  return new URL(htmlDecode(last), TOPIC_URL).toString();
}

function findMoveHereAtEnd(html) {
  const scopedHtml = topicSectionHtml(html);
  const links = Array.from(scopedHtml.matchAll(/href="([^"]*(?:movehere|moveto=|movetosection=)[^"]*)"/giu));
  const last = links.at(-1)?.[1];
  if (!last) {
    throw new Error("Could not find final movehere link while moving to end");
  }
  return new URL(htmlDecode(last), TOPIC_URL).toString();
}

async function moveCmidBefore(context, cmid, beforeCmid) {
  if (cmid === beforeCmid) {
    return { cmid, beforeCmid, skipped: true };
  }
  const initial = await getHtml(context, TOPIC_EDIT_URL, `topic before move ${cmid}`);
  const activities = extractActivities(initial.body);
  const currentIndex = activities.findIndex((activity) => activity.cmid === cmid);
  const targetIndex = activities.findIndex((activity) => activity.cmid === beforeCmid);
  if (currentIndex >= 0 && targetIndex === currentIndex + 1) {
    return { cmid, beforeCmid, skipped: true };
  }
  if (currentIndex < 0 && /class="movehere"/iu.test(initial.body)) {
    const pendingMoveHereLink = findMoveHereBefore(initial.body, beforeCmid);
    if (!DRY_RUN) {
      await getHtml(context, pendingMoveHereLink, `finish pending move ${cmid}`);
    }
    return { cmid, beforeCmid, moved: true, resumedPendingMove: true };
  }
  const copyLink = findMoveCopyLink(initial.body, cmid);
  if (DRY_RUN) {
    return { cmid, beforeCmid, copyLink, dryRun: true };
  }
  await getHtml(context, copyLink, `start move ${cmid}`);
  const movePage = await getHtml(context, TOPIC_EDIT_URL, `move target ${cmid}`);
  const moveHereLink = findMoveHereBefore(movePage.body, beforeCmid);
  await getHtml(context, moveHereLink, `finish move ${cmid}`);
  return { cmid, beforeCmid, moved: true };
}

async function moveCmidToEnd(context, cmid) {
  const initial = await getHtml(context, TOPIC_EDIT_URL, `topic before move ${cmid} to end`);
  const activities = extractActivities(initial.body);
  const currentIndex = activities.findIndex((activity) => activity.cmid === cmid);
  if (currentIndex >= 0 && currentIndex === activities.length - 1) {
    return { cmid, skipped: true, alreadyLast: true, placement: "end" };
  }
  if (currentIndex < 0 && /class="movehere"/iu.test(initial.body)) {
    const pendingMoveHereLink = findMoveHereAtEnd(initial.body);
    if (!DRY_RUN) {
      await getHtml(context, pendingMoveHereLink, `finish pending move ${cmid} to end`);
    }
    return { cmid, moved: true, resumedPendingMove: true, placement: "end" };
  }
  const copyLink = findMoveCopyLink(initial.body, cmid);
  if (DRY_RUN) {
    return { cmid, copyLink, dryRun: true, placement: "end" };
  }
  await getHtml(context, copyLink, `start move ${cmid} to end`);
  const movePage = await getHtml(context, TOPIC_EDIT_URL, `move target ${cmid} to end`);
  const moveHereLink = findMoveHereAtEnd(movePage.body);
  await getHtml(context, moveHereLink, `finish move ${cmid} to end`);
  return { cmid, moved: true, placement: "end" };
}

function activityKindForWidget(row) {
  if (isAiDeclaration(row)) {
    return null;
  }
  switch (row.sourceType) {
    case "cloudTag":
      return ACTIVITY_KINDS.wordcloud;
    case "stickyNotes":
      return ACTIVITY_KINDS.stickynotes;
    case "tricider":
      return ACTIVITY_KINDS.forum;
    case "studentLikeDislike":
    case "studentSekerQuestion":
    case "studentSekerSlider":
      return ACTIVITY_KINDS.choice;
    default:
      return null;
  }
}

function externalActivitySkipReason(row) {
  const kind = activityKindForWidget(row);
  if (!kind) {
    return "";
  }
  if (kind.modType === "choice" && choiceOptions(row).length < 2) {
    return "choice_less_than_two_options";
  }
  return "";
}

function isAiDeclaration(row) {
  const prompt = cleanText(row.promptHtml || row.promptText);
  const options = Array.isArray(row.category)
    ? row.category.map(cleanText).join(" ")
    : "";
  return /בינה מלאכותית/u.test(`${prompt} ${options}`);
}

function findCurrentQuestionForModuleQuestion(currentQuestions, moduleQuestion, sourceRow = null) {
  const targetName = cleanText(moduleQuestion?.name);
  if (!targetName) {
    return null;
  }
  const targetPrefix = targetName.slice(0, Math.min(90, targetName.length));
  const targetLoose = looseComparableText(targetName);
  const targetLoosePrefix = targetLoose.slice(0, Math.min(90, targetLoose.length));
  const directMatch = currentQuestions.find((question) => {
    if (question.questionType === "qtype_description") {
      return false;
    }
    const currentName = cleanText(question.questionName);
    const currentLoose = looseComparableText(question.questionName);
    return currentName === targetName
      || currentName.startsWith(targetPrefix)
      || targetName.startsWith(currentName.slice(0, Math.min(90, currentName.length)))
      || (targetLoosePrefix.length >= 18 && currentLoose.startsWith(targetLoosePrefix))
      || (currentLoose.length >= 18 && targetLoose.startsWith(currentLoose.slice(0, Math.min(90, currentLoose.length))));
  });
  if (directMatch) {
    return directMatch;
  }

  const prompt = cleanText(sourceRow?.promptHtml || sourceRow?.promptText);
  const promptPrefix = prompt.slice(0, Math.min(70, prompt.length));
  const promptLoosePrefix = looseComparableText(prompt).slice(0, 70);
  if ((!promptPrefix || promptPrefix.length < 18) && promptLoosePrefix.length < 18) {
    return null;
  }

  return currentQuestions.find((question) => {
    if (question.questionType === "qtype_description") {
      return false;
    }
    const currentText = cleanText(`${question.questionName} ${question.questionText}`);
    const currentLoose = looseComparableText(currentText);
    return currentText.includes(promptPrefix)
      || (promptLoosePrefix.length >= 18 && currentLoose.includes(promptLoosePrefix));
  }) ?? null;
}

function findCurrentSourceDescriptionForModuleQuestion(currentQuestions, moduleQuestion) {
  const targetName = cleanText(moduleQuestion?.name);
  if (!targetName) {
    return null;
  }

  const targetPrefix = targetName.slice(0, Math.min(90, targetName.length));
  const targetLoose = looseComparableText(targetName);
  const targetLoosePrefix = targetLoose.slice(0, Math.min(90, targetLoose.length));

  return currentQuestions.find((question) => {
    if (question.questionType !== "qtype_description") {
      return false;
    }

    const currentName = cleanText(question.questionName);
    const currentLoose = looseComparableText(question.questionName);
    return currentName === targetName
      || currentName.startsWith(targetPrefix)
      || targetName.startsWith(currentName.slice(0, Math.min(90, currentName.length)))
      || (targetLoosePrefix.length >= 18 && currentLoose.startsWith(targetLoosePrefix))
      || (currentLoose.length >= 18 && targetLoose.startsWith(currentLoose.slice(0, Math.min(90, currentLoose.length))));
  }) ?? null;
}

function shortActivityTitle(row) {
  const base = cleanText(row.lessonName) || `שיעור ${row.numbering}`;
  return base.length > 54 ? `${base.slice(0, 51)}...` : base;
}

function buildOccurrenceKeys(rows) {
  const counters = new Map();
  const keys = new Map();
  for (const row of rows) {
    const kind = activityKindForWidget(row);
    if (!kind || externalActivitySkipReason(row)) {
      continue;
    }
    const key = `${row.worksheetCmid}:${kind.modType}`;
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    keys.set(row.taskId, next);
  }
  return { counters, keys };
}

function buildActivityName(row, occurrenceKeys, totalsByWorksheetKind) {
  const kind = activityKindForWidget(row);
  if (!kind) {
    return "";
  }
  if (row.sourceType === "stickyNotes" && /שאלון\s+בקיאות/u.test(cleanText(row.lessonName))) {
    const numbering = cleanText(row.numbering);
    const prefix = numbering ? `${numbering}. ` : "";
    return `${prefix}${kind.label} (${WORK_TITLE})`;
  }

  const base = `${kind.label}: ${shortActivityTitle(row)}`;
  const total = totalsByWorksheetKind.get(`${row.worksheetCmid}:${kind.modType}`) ?? 1;
  const occurrence = occurrenceKeys.get(row.taskId) ?? 1;
  const suffix = total > 1 ? ` ${occurrence}` : "";
  const numbering = cleanText(row.numbering);
  const prefix = numbering ? `${numbering}. ` : "";
  return `${prefix}${base}${suffix} (${WORK_TITLE})`;
}

function contentPageFallbackHtml(row, moduleQuestion) {
  if (!row.renderArtifactDir || !moduleQuestion?.pageNumber) {
    return "";
  }

  const contentPagesPath = path.join(row.renderArtifactDir, "content-pages.json");
  if (!fs.existsSync(contentPagesPath)) {
    return "";
  }

  const contentPages = JSON.parse(fs.readFileSync(contentPagesPath, "utf8"));
  const page = (Array.isArray(contentPages) ? contentPages : []).find(
    (candidate) => Number(candidate.pageNumber) === Number(moduleQuestion.pageNumber),
  );
  return String(page?.contentHtml ?? "").trim();
}

function resolveQuestionHtml(row, moduleQuestion = null) {
  const html = String(row.promptHtml ?? "").trim();
  if (cleanText(html)) {
    return html;
  }
  const text = cleanText(row.promptText);
  if (text) {
    return `<p>${escapeHtml(text)}</p>`;
  }

  const fallbackHtml = contentPageFallbackHtml(row, moduleQuestion);
  if (cleanText(fallbackHtml)) {
    return fallbackHtml;
  }

  const kind = activityKindForWidget(row);
  const fallback = kind?.label === "לוח פתקים"
    ? "כתבו את תשובתכם בלוח הפתקים."
    : "עברו לפעילות המצורפת וענו שם.";
  return `<p>${escapeHtml(fallback)}</p>`;
}

function normalizeQuestionHtml(row, moduleQuestion = null) {
  return normalizeActivityQuestionHtml(resolveQuestionHtml(row, moduleQuestion));
}

function buildNumberedQuestionRowHtml(questionNumber, questionContentHtml) {
  const numberHtml = questionNumber
    ? `<strong style="color:#111827; font-size:1.1em; margin:0; line-height:1.7; padding:0; font-family:'Assistant','Segoe UI',Arial,sans-serif; white-space:nowrap;">${questionNumber}.</strong>`
    : "";
  const gridColumns = questionNumber ? "max-content minmax(0,1fr)" : "minmax(0,1fr)";
  return `<div dir="rtl" style="display:grid; grid-template-columns:${gridColumns}; column-gap:6px; align-items:start; width:100%; margin:0; padding:0; background:transparent;">
    ${numberHtml}
    <div style="min-width:0; text-align:right; padding:0; margin:0; background:transparent; font-size:1.125rem; color:#374151; line-height:1.7; font-weight:400; font-family:'Assistant','Segoe UI',Arial,sans-serif;">
      ${questionContentHtml}
    </div>
  </div>`;
}

function buildQuestionCardHtml(row, moduleQuestion = null, contentHtml = null) {
  const kind = activityKindForWidget(row);
  const iconHtml = activityIconImageHtml(kind, 30);
  const questionContentHtml = contentHtml ?? normalizeQuestionHtml(row, moduleQuestion);
  const questionNumber = moduleQuestion?.order ?? null;
  return `<div class="classe-special-activity-question" dir="rtl" style="width:85%; margin:15px 0 24px auto; font-family:'Assistant',Arial,sans-serif; text-align:right; overflow:visible; direction:rtl;">
  <div style="display:block; margin-bottom:-28px; margin-right:15px; position:relative; z-index:10;">
    <div style="width:54px; height:54px; background-color:#ffffff; border-radius:50%; box-shadow:0 4px 10px rgba(0,0,0,0.15); border:1px solid #f0f0f0; display:flex; align-items:center; justify-content:center; text-align:center;">
      ${iconHtml}
    </div>
  </div>
  <div style="padding:2px; border-radius:20px; background:linear-gradient(to left, #d1d5db 0%, #f3f4f6 100%); margin-right:0;">
    <div style="font-size:1.125rem; color:#374151; margin:0; line-height:1.7; font-weight:400; background-color:#f8f9fa; padding:40px 25px 25px 25px; border-radius:18px; box-sizing:border-box;">
      ${buildNumberedQuestionRowHtml(questionNumber, questionContentHtml)}
    </div>
  </div>
</div>`;
}

function buildIntroHtml(row, moduleQuestion = null) {
  return [
    '<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">',
    buildQuestionCardHtml(row, moduleQuestion),
  ].join("\n");
}

function choiceOptions(row) {
  if (row.sourceType === "studentLikeDislike") {
    const yes = cleanText(row.like) || "כן";
    const no = cleanText(row.dislike) || "לא";
    return [yes, no];
  }

  if (row.sourceType === "studentSekerSlider") {
    const left = cleanText(row.title2) || "כלל לא";
    const right = cleanText(row.title1) || "מאוד";
    return [
      `1 - ${left}`,
      "2",
      "3",
      "4",
      `5 - ${right}`,
    ];
  }

  if (Array.isArray(row.category)) {
    return row.category
      .map(cleanText)
      .filter(Boolean);
  }

  return [];
}

async function submitModeditForm(context, page, fields, submitButton, failureLabel) {
  fields[submitButton.name] = submitButton.value || "1";

  const response = await context.post(page.extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: ORIGIN,
      referer: page.url,
    },
    data: new URLSearchParams(fields).toString(),
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  if (!response.ok()) {
    writeText(
      path.join(OUT_DIR, `${failureLabel}-failed.html`),
      `URL: ${response.url()}\nSTATUS: ${response.status()}\n\n${body}`,
    );
    throw new Error(`${failureLabel} failed: HTTP ${response.status()}`);
  }
  if (response.url().includes("/course/modedit.php")) {
    const doc = new JSDOM(body, { url: response.url() }).window.document;
    const errors = Array.from(
      doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"),
    )
      .map((node) => cleanText(node.textContent))
      .filter(Boolean);
    if (errors.length > 0) {
      writeText(path.join(OUT_DIR, `${failureLabel}-validation.html`), body);
      throw new Error(`${failureLabel} validation failed: ${errors.join(" | ")}`);
    }
  }
  return { url: response.url(), status: response.status() };
}

function activityNameBase(name) {
  return cleanText(name).replace(/\s*\([^()]*\)\s*$/u, "").trim();
}

function findReusableActivity(activities, kind, activityName) {
  const normalizedName = cleanText(activityName);
  const normalizedBase = activityNameBase(activityName);
  return activities.find(
    (activity) => activity.modType === kind.modType && cleanText(activity.name) === normalizedName,
  ) ?? activities.find(
    (activity) =>
      activity.modType === kind.modType &&
      normalizedBase &&
      activityNameBase(activity.name) === normalizedBase,
  );
}

function isMatchingActivityDescription(question, kind, row) {
  const name = cleanText(question?.questionName);
  return Boolean(
    name &&
    name.includes(`קישור ל${kind.label}`) &&
    name.includes(String(row.taskId)),
  );
}

async function updateExternalActivityIntro(context, row, activity, moduleQuestion, desiredName = "") {
  const kind = activityKindForWidget(row);
  if (!kind || !activity?.cmid) {
    return null;
  }

  if (DRY_RUN) {
    return { dryRun: true, cmid: activity.cmid, modType: kind.modType };
  }

  const editPage = await getHtml(
    context,
    `${ORIGIN}/course/modedit.php?update=${activity.cmid}&return=0`,
    `edit ${kind.modType} ${activity.cmid}`,
  );
  const form = editPage.doc.querySelector("form#mform1, form[action*='modedit.php']");
  if (!form) {
    throw new Error(`Could not find edit form for ${kind.modType} ${activity.cmid}`);
  }

  const extracted = extractForm(form, editPage.url);
  const submitButton = preferredSubmitButton(
    form,
    extracted.submitButton ?? { name: "submitbutton", value: "שמירת שינויים וחזרה לקורס" },
  );
  const fields = { ...extracted.fields };
  if (desiredName) {
    fields.name = desiredName;
  }
  fields["introeditor[text]"] = buildIntroHtml(row, moduleQuestion);
  fields["introeditor[format]"] = fields["introeditor[format]"] || "1";

  if (kind.modType === "forum") {
    fields.type = "general";
    fields.forcesubscribe = "0";
    fields.assessed = "0";
    fields["grade_forum[modgrade_type]"] = "none";
    delete fields.completionusegrade;
    delete fields.completionpassgrade;
    delete fields.completiongradeitemnumber;
  }

  return submitModeditForm(
    context,
    { ...editPage, extracted },
    fields,
    submitButton,
    `update-intro-${kind.modType}-${row.taskId}`,
  );
}

async function createExternalActivity(context, row, activityName, moduleQuestion = null, topicActivities = null) {
  const kind = activityKindForWidget(row);
  if (!kind) {
    return null;
  }

  const beforeActivities = Array.isArray(topicActivities)
    ? topicActivities
    : extractActivities((await getHtml(context, TOPIC_URL, "topic before create activity")).body);
  const existing = findReusableActivity(beforeActivities, kind, activityName);
  if (existing) {
    const introUpdate = await updateExternalActivityIntro(context, row, existing, moduleQuestion, activityName);
    return {
      ...existing,
      name: activityName,
      reused: true,
      kind: kind.modType,
      introUpdated: Boolean(introUpdate),
    };
  }

  await refreshEffectiveSectionNumber(context);
  const createUrl = `${ORIGIN}/course/modedit.php?add=${kind.modType}&type&course=${COURSE_ID}&section=${effectiveSectionNumber || SECTION_NUMBER}&return=0&beforemod=0`;
  const createPage = await getHtml(context, createUrl, `create ${kind.modType}`);
  const form = createPage.doc.querySelector("form#mform1, form[action*='modedit.php']");
  if (!form) {
    throw new Error(`Could not find create form for ${kind.modType}`);
  }

  const extracted = extractForm(form, createPage.url);
  const submitButton = preferredSubmitButton(
    form,
    extracted.submitButton ?? { name: "submitbutton", value: "שמירת שינויים וחזרה לקורס" },
  );
  const fields = { ...extracted.fields };
  fields.name = activityName;
  fields["introeditor[text]"] = buildIntroHtml(row, moduleQuestion);
  fields["introeditor[format]"] = fields["introeditor[format]"] || "1";

  if (kind.modType === "choice") {
    const options = choiceOptions(row);
    if (options.length < 2) {
      throw new Error(`Choice activity ${row.taskId} has fewer than two options`);
    }
    options.slice(0, 5).forEach((option, index) => {
      fields[`option[${index}]`] = option;
    });
    fields.display = "0";
    fields.showunanswered = "0";
  }

  if (kind.modType === "forum") {
    fields.type = "general";
    fields.forcesubscribe = "0";
    fields.completion = "0";
    fields.completionusegrade = "0";
    fields.assessed = "0";
    fields["grade_forum[modgrade_type]"] = "none";
    delete fields.completionpostsenabled;
    delete fields.completionposts;
    delete fields.completiondiscussionsenabled;
    delete fields.completiondiscussions;
    delete fields.completionrepliesenabled;
    delete fields.completionreplies;
    delete fields.completiongradeitemnumber;
    delete fields.completionpassgrade;
  }

  if (DRY_RUN) {
    return {
      cmid: `DRY_${kind.modType}_${row.taskId}`,
      modType: kind.modType,
      name: activityName,
      viewUrl: `${ORIGIN}/mod/${kind.modType}/view.php?id=DRY_${row.taskId}`,
      dryRun: true,
    };
  }

  await submitModeditForm(
    context,
    { ...createPage, extracted },
    fields,
    submitButton,
    `create-${kind.modType}-${row.taskId}`,
  );

  const afterPage = await getHtml(context, TOPIC_URL, "topic after create activity");
  const afterActivities = extractActivities(afterPage.body);
  const beforeCmids = new Set(beforeActivities.map((activity) => activity.cmid));
  const created = afterActivities.find(
    (activity) =>
      !beforeCmids.has(activity.cmid)
      && activity.modType === kind.modType
      && activity.name === activityName,
  ) ?? afterActivities.find(
    (activity) => activity.modType === kind.modType && activity.name === activityName,
  );

  if (!created) {
    writeText(path.join(OUT_DIR, `topic-after-create-${kind.modType}-${row.taskId}.html`), afterPage.body);
    throw new Error(`Created ${kind.modType} activity was not found for ${row.taskId}`);
  }

  const createdActivity = {
    ...created,
    reused: false,
    kind: kind.modType,
  };
  if (Array.isArray(topicActivities)) {
    const existingIndex = topicActivities.findIndex((activity) => activity.cmid === createdActivity.cmid);
    if (existingIndex >= 0) {
      topicActivities[existingIndex] = createdActivity;
    } else {
      topicActivities.push(createdActivity);
    }
  }
  return createdActivity;
}

function parseModuleQuestions(moduleXml) {
  const blocks = Array.from(moduleXml.matchAll(/<question type="([^"]+)">([\s\S]*?)<\/question>/gu));
  const questions = [];
  for (const [, type, block] of blocks) {
    if (type === "category") {
      continue;
    }
    const idnumber = block.match(/<idnumber>([\s\S]*?)<\/idnumber>/u)?.[1]?.trim() ?? "";
    const name = cleanText(
      block.match(/<name><text>([\s\S]*?)<\/text><\/name>/u)?.[1] ?? "",
    );
    const pageNumber = Number(name.match(/^Page\s+(\d+)/iu)?.[1] ?? "");
    questions.push({
      order: questions.length + 1,
      type,
      idnumber,
      sourceTaskId: idnumber.match(/_(\d+)$/u)?.[1] ?? null,
      name,
      pageNumber: Number.isFinite(pageNumber) ? pageNumber : 1,
    });
  }
  return questions;
}

async function listWorksheetQuestions(worksheetUrl) {
  return apiPost("/render/moodle-worksheet-questions", { worksheetUrl });
}

async function createDescriptionQuestion(row, moduleQuestion, activity) {
  const kind = activityKindForWidget(row);
  if (!kind) {
    return null;
  }
  return apiPost("/render/moodle-worksheet-questions/create", {
    worksheetUrl: row.worksheetUrl,
    addonPage: moduleQuestion.pageNumber,
    questionType: "description",
    questionName: `קישור ל${kind.label} - ${WORK_TITLE} - ${row.taskId}`,
    questionText: buildWorksheetLinkHtml(row, moduleQuestion, activity),
    defaultMark: 0,
  });
}

async function deleteWorksheetSlots(worksheetUrl, slotIds) {
  if (slotIds.length === 0) {
    return { deleted: 0 };
  }
  return apiPost("/render/moodle-worksheet-questions/delete", {
    worksheetUrl,
    slotIds,
  });
}

function buildWorksheetLinkHtml(row, moduleQuestion, activity) {
  const kind = activityKindForWidget(row);
  const noteText =
    `${kind.label} יפתח בלשונית חדשה. לאחר השלמת הפעילות יש לחזור ללשונית זאת.`;
  const cardContent = `
          <div style="font-size:1.125rem; line-height:1.7; color:#374151;">${normalizeQuestionHtml(row, moduleQuestion)}</div>
          <div style="background-color:#ffffff; border:1px solid #e2e8f0; padding:14px 18px; border-radius:12px; margin:18px 0 20px 0; box-shadow:0 2px 8px rgba(0,0,0,0.02);">
            <div dir="rtl" style="display:flex; align-items:flex-start; gap:10px; text-align:right;">
              <span style="flex:0 0 auto; font-size:20px; line-height:1.55;">👈</span>
              <div style="flex:1 1 auto; min-width:0; font-size:1.125rem; line-height:1.55; color:#1e293b; font-family:'Assistant','Segoe UI',Arial,sans-serif;">
                <strong style="color:#111827;">שימו לב:</strong><br>
                ${escapeHtml(noteText)}
              </div>
            </div>
          </div>
          <div style="text-align:right;">
            <span class="classe-activity-button-emoji" style="display:inline-flex; align-items:center; justify-content:center; width:42px; height:42px; margin-left:-50px; position:relative; z-index:2; font-size:24px; line-height:1; pointer-events:none; color:#ffffff; vertical-align:middle;">${kind.buttonEmojiHtml}</span>
            <a href="${escapeHtml(activity.viewUrl)}"
               target="_blank"
               rel="noopener noreferrer"
               title="${escapeHtml(kind.buttonText)}"
               style="display:inline-flex; align-items:center; justify-content:center; padding:13px 56px 13px 30px; background:${kind.color}; color:#ffffff !important; text-decoration:none !important; border-radius:50px; font-size:1.125rem; font-weight:800; box-shadow:0 4px 12px rgba(15,23,42,0.18); transition:all 0.2s ease; cursor:pointer; font-family:'Assistant','Segoe UI',Arial,sans-serif; vertical-align:middle;">
              ${escapeHtml(kind.buttonText)}
            </a>
          </div>`;
  return `
<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">
${buildQuestionCardHtml(row, moduleQuestion, cardContent)}`.trim();
}

function loadReport() {
  const report = JSON.parse(fs.readFileSync(REPORT_PATH, "utf8"));
  const lessons = report.units?.[0]?.lessons ?? [];
  const byLessonId = new Map();
  const byCmid = new Map();
  for (const lesson of lessons) {
    if (!lesson.createdWorksheetUrl) {
      continue;
    }
    const cmid = cmidFromUrl(lesson.createdWorksheetUrl);
    const enriched = {
      ...lesson,
      worksheetCmid: cmid,
      worksheetUrl: lesson.createdWorksheetUrl,
    };
    byLessonId.set(String(lesson.lessonId), enriched);
    byCmid.set(cmid, enriched);
  }
  return { report, byLessonId, byCmid };
}

function loadSourceRows(reportData) {
  const rows = JSON.parse(fs.readFileSync(SOURCE_WIDGETS_PATH, "utf8"));
  return rows
    .filter((row) => reportData.byCmid.has(String(row.worksheetCmid)))
    .map((row) => ({
      ...row,
      worksheetCmid: String(row.worksheetCmid),
      worksheetUrl: reportData.byCmid.get(String(row.worksheetCmid)).worksheetUrl,
      renderArtifactDir: reportData.byCmid.get(String(row.worksheetCmid)).renderArtifactDir,
    }));
}

function buildActivityNameMaps(rows) {
  const { counters, keys } = buildOccurrenceKeys(rows);
  const namesByTaskId = new Map();
  for (const row of rows) {
    const kind = activityKindForWidget(row);
    if (!kind || externalActivitySkipReason(row)) {
      continue;
    }
    namesByTaskId.set(row.taskId, buildActivityName(row, keys, counters));
  }
  return namesByTaskId;
}

function buildModuleQuestionMap(reportData, rows) {
  const affectedCmids = new Set(rows.map((row) => row.worksheetCmid));
  const moduleByCmid = new Map();
  for (const cmid of affectedCmids) {
    const lesson = reportData.byCmid.get(cmid);
    if (!lesson?.renderArtifactDir) {
      throw new Error(`Missing render artifact dir for worksheet ${cmid}`);
    }
    const moduleXmlPath = path.join(lesson.renderArtifactDir, "module.xml");
    const moduleXml = fs.readFileSync(moduleXmlPath, "utf8");
    moduleByCmid.set(cmid, parseModuleQuestions(moduleXml));
  }
  return moduleByCmid;
}

function findModuleQuestionForRow(moduleByCmid, row) {
  const moduleQuestions = moduleByCmid.get(row.worksheetCmid) ?? [];
  return moduleQuestions.find(
    (question) => question.sourceTaskId === String(row.taskId),
  ) ?? null;
}

async function createActivities(context, rows, namesByTaskId, moduleByCmid) {
  const activityByTaskId = new Map();
  const actions = [];
  const topicActivities = extractActivities(
    (await getHtml(context, TOPIC_URL, "topic before activity creation pass")).body,
  );
  const resumedByTaskId = new Map();
  if (RESUME_ACTIVITY_PROGRESS_PATH && fs.existsSync(RESUME_ACTIVITY_PROGRESS_PATH)) {
    const resumed = JSON.parse(fs.readFileSync(RESUME_ACTIVITY_PROGRESS_PATH, "utf8"));
    for (const action of Array.isArray(resumed) ? resumed : []) {
      if (action?.taskId == null || !action?.cmid) {
        continue;
      }
      resumedByTaskId.set(String(action.taskId), action);
    }
  }

  for (const row of rows) {
    const kind = activityKindForWidget(row);
    if (!kind) {
      actions.push({
        taskId: row.taskId,
        sourceType: row.sourceType,
        action: "kept_as_worksheet_multichoice",
      });
      writeJson(path.join(OUT_DIR, "activity-create-progress.json"), actions);
      continue;
    }
    const skipReason = externalActivitySkipReason(row);
    if (skipReason) {
      actions.push({
        taskId: row.taskId,
        sourceType: row.sourceType,
        action: "kept_as_worksheet_question",
        reason: skipReason,
        optionCount: choiceOptions(row).length,
      });
      writeJson(path.join(OUT_DIR, "activity-create-progress.json"), actions);
      continue;
    }
    const resumed = resumedByTaskId.get(String(row.taskId));
    if (resumed) {
      const modType = resumed.modType ?? kind.modType;
      const activity = {
        cmid: String(resumed.cmid),
        kind: modType,
        modType,
        name: resumed.name ?? namesByTaskId.get(row.taskId),
        resumed: true,
        viewUrl: resumed.viewUrl ?? `${ORIGIN}/mod/${modType}/view.php?id=${resumed.cmid}`,
      };
      activityByTaskId.set(row.taskId, activity);
      actions.push({
        taskId: row.taskId,
        sourceType: row.sourceType,
        action: "resumed",
        cmid: activity.cmid,
        modType: activity.modType,
        name: activity.name,
        viewUrl: activity.viewUrl,
        introUpdated: false,
      });
      writeJson(path.join(OUT_DIR, "activity-create-progress.json"), actions);
      continue;
    }
    const activityName = namesByTaskId.get(row.taskId);
    const moduleQuestion = findModuleQuestionForRow(moduleByCmid, row);
    const activity = await createExternalActivity(
      context,
      row,
      activityName,
      moduleQuestion,
      topicActivities,
    );
    activityByTaskId.set(row.taskId, activity);
    actions.push({
      taskId: row.taskId,
      sourceType: row.sourceType,
      action: activity.reused ? "reused" : "created",
      cmid: activity.cmid,
      modType: activity.modType,
      name: activity.name,
      viewUrl: activity.viewUrl,
      introUpdated: Boolean(activity.introUpdated),
    });
    writeJson(path.join(OUT_DIR, "activity-create-progress.json"), actions);
  }
  return { activityByTaskId, actions };
}

async function updateWorksheets(rows, moduleByCmid, activityByTaskId) {
  const byWorksheet = new Map();
  for (const row of rows) {
    const list = byWorksheet.get(row.worksheetCmid) ?? [];
    list.push(row);
    byWorksheet.set(row.worksheetCmid, list);
  }

  const worksheetProgressPath = path.join(OUT_DIR, "worksheet-update-progress.json");
  const worksheetCurrentPath = path.join(OUT_DIR, "worksheet-update-current.json");
  const relevantCmids = new Set(Array.from(byWorksheet.keys()).map((cmid) => String(cmid)));
  const previousWorksheetActions = readJsonIfExists(worksheetProgressPath, []);
  const worksheetActions = Array.isArray(previousWorksheetActions)
    ? previousWorksheetActions.filter((action) => relevantCmids.has(String(action?.cmid ?? "")))
    : [];
  const processedCmids = new Set(worksheetActions.map((action) => String(action.cmid)));

  async function processWorksheetUpdate([cmid, worksheetRows]) {
    const worksheetUrl = worksheetRows[0].worksheetUrl;
    const before = await listWorksheetQuestions(worksheetUrl);
    const currentQuestions = before.questions ?? [];
    const moduleQuestions = moduleByCmid.get(cmid) ?? [];
    const existingNames = new Set(currentQuestions.map((question) => cleanText(question.questionName)));
    const created = [];
    const deleteSlotIds = [];
    const skipped = [];

    for (const row of worksheetRows) {
      const moduleQuestion = moduleQuestions.find(
        (question) => question.sourceTaskId === String(row.taskId),
      );
      if (!moduleQuestion) {
        skipped.push({ taskId: row.taskId, reason: "module_question_not_found" });
        continue;
      }

      const kind = activityKindForWidget(row);
      const skipReason = externalActivitySkipReason(row);
      if (skipReason) {
        skipped.push({
          taskId: row.taskId,
          reason: skipReason,
        });
        continue;
      }
      if (kind) {
        const descriptionName = `קישור ל${kind.label} - ${WORK_TITLE} - ${row.taskId}`;
        const normalizedDescriptionName = cleanText(descriptionName);
        const existingDescriptionSlotIds = currentQuestions
          .filter((question) =>
            cleanText(question.questionName) === normalizedDescriptionName ||
            isMatchingActivityDescription(question, kind, row)
          )
          .map((question) => question.slotId)
          .filter(Boolean);
        deleteSlotIds.push(...existingDescriptionSlotIds);

        const activity = activityByTaskId.get(row.taskId);
        if (!activity) {
          skipped.push({ taskId: row.taskId, reason: "activity_not_found" });
          continue;
        }
        created.push(await createDescriptionQuestion(row, moduleQuestion, activity));
        existingNames.add(normalizedDescriptionName);

        const current = moduleQuestion.type === "description"
          ? findCurrentSourceDescriptionForModuleQuestion(currentQuestions, moduleQuestion)
          : findCurrentQuestionForModuleQuestion(currentQuestions, moduleQuestion, row);
        if (current?.slotId) {
          deleteSlotIds.push(current.slotId);
        } else {
          skipped.push({
            taskId: row.taskId,
            reason: existingNames.has(cleanText(descriptionName))
              ? "already_description"
              : "source_question_not_found_for_replacement",
          });
        }
        continue;
      }

      if (isAiDeclaration(row)) {
        skipped.push({
          taskId: row.taskId,
          reason: "kept_as_worksheet_multichoice",
        });
      }
    }

    const deleted = await deleteWorksheetSlots(worksheetUrl, Array.from(new Set(deleteSlotIds)));
    const after = await listWorksheetQuestions(worksheetUrl);
    const action = {
      cmid,
      worksheetUrl,
      beforeCount: before.questionCount,
      afterCount: after.questionCount,
      createdDescriptionCount: created.length,
      deletedSlotIds: Array.from(new Set(deleteSlotIds)),
      deleted,
      skipped,
      remainingQuestions: after.questions,
    };
    return action;
  }

  const pendingWorksheetEntries = Array.from(byWorksheet.entries())
    .filter(([cmid]) => !processedCmids.has(String(cmid)));

  await mapWithConcurrency(
    pendingWorksheetEntries,
    WORKSHEET_UPDATE_CONCURRENCY,
    async (entry) => {
      const [cmid] = entry;
      writeJson(worksheetCurrentPath, {
        cmid,
        startedAt: new Date().toISOString(),
      });
      const action = await processWorksheetUpdate(entry);
      worksheetActions.push(action);
      writeJson(path.join(OUT_DIR, "worksheet-update-progress.json"), worksheetActions);
      writeJson(worksheetCurrentPath, {
        cmid,
        endedAt: new Date().toISOString(),
        status: "completed",
      });
      return action;
    },
  );

  return worksheetActions;
}

async function ensureStudentActivitiesLabel(context, reportData) {
  const topicPage = await getHtml(context, TOPIC_EDIT_URL, "topic before student activities label");
  const existing = extractActivities(topicPage.body).find(
    (activity) =>
      activity.modType === "label" &&
      LEGACY_STUDENT_ACTIVITIES_LABEL_NAMES.has(cleanText(activity.name)),
  );
  if (existing) {
    if (UPDATE_EXISTING_STUDENT_ACTIVITIES_LABEL) {
      await apiPost("/render/moodle-label-content", {
        labelUrl: existing.viewUrl ?? `${ORIGIN}/mod/label/view.php?id=${existing.cmid}`,
        labelName: STUDENT_ACTIVITIES_LABEL_NAME,
        labelContentHtml: buildStudentActivitiesLabelHtml(),
      });
    }
    return existing;
  }

  const created = await createStudentActivitiesLabel(context, reportData);
  const cmid = cmidFromUrl(created.createdLabelUrl);
  return {
    cmid,
    modType: "label",
    name: created.createdLabelName ?? STUDENT_ACTIVITIES_LABEL_NAME,
    viewUrl: created.createdLabelUrl ?? null,
  };
}

async function arrangeActivitiesGrouped(context, rows, activityByTaskId, reportData) {
  const label = await ensureStudentActivitiesLabel(context, reportData);
  const specialCmids = rows
    .map((row) => activityByTaskId.get(row.taskId)?.cmid)
    .filter(Boolean);
  const uniqueSpecialCmids = Array.from(new Set(specialCmids));
  const moves = [];

  const labelMove = await moveCmidToEnd(context, label.cmid);
  moves.push({ ...labelMove, placement: "grouped-end", label: STUDENT_ACTIVITIES_LABEL_NAME });
  writeJson(path.join(OUT_DIR, "activity-move-progress.json"), moves);

  for (const cmid of uniqueSpecialCmids) {
    const move = await moveCmidToEnd(context, cmid);
    moves.push({ ...move, placement: "grouped-end" });
    writeJson(path.join(OUT_DIR, "activity-move-progress.json"), moves);
  }
  return moves;
}

async function arrangeActivities(context, rows, activityByTaskId, reportData) {
  if (DRY_RUN) {
    return Array.from(activityByTaskId.values()).map((activity) => ({
      cmid: activity.cmid,
      skipped: true,
      dryRun: true,
    }));
  }

  if (SPECIAL_ACTIVITY_PLACEMENT === "grouped") {
    return arrangeActivitiesGrouped(context, rows, activityByTaskId, reportData);
  }

  const topicPage = await getHtml(context, TOPIC_EDIT_URL, "topic before arrange");
  const activities = extractActivities(topicPage.body);
  const byWorksheet = new Map();
  for (const row of rows) {
    const activity = activityByTaskId.get(row.taskId);
    if (!activity) {
      continue;
    }
    const list = byWorksheet.get(row.worksheetCmid) ?? [];
    list.push(activity.cmid);
    byWorksheet.set(row.worksheetCmid, list);
  }

  const moves = [];
  for (const [worksheetCmid, specialCmids] of byWorksheet) {
    const baseActivities = activities.filter(
      (activity) => !Array.from(activityByTaskId.values()).some((special) => special?.cmid === activity.cmid),
    );
    const worksheetIndex = baseActivities.findIndex((activity) => activity.cmid === worksheetCmid);
    if (worksheetIndex < 0) {
      moves.push({ worksheetCmid, skipped: true, reason: "worksheet_not_found" });
      continue;
    }
    const beforeCmid = baseActivities[worksheetIndex + 1]?.cmid ?? null;
    if (!beforeCmid) {
      moves.push({ worksheetCmid, skipped: true, reason: "worksheet_is_last" });
      continue;
    }
    let target = beforeCmid;
    for (const cmid of [...specialCmids].reverse()) {
      const move = await moveCmidBefore(context, cmid, target);
      moves.push(move);
      target = cmid;
    }
    writeJson(path.join(OUT_DIR, "activity-move-progress.json"), moves);
  }

  return moves;
}

function validateActivityAdjacency(rows, activityByTaskId, finalActivities) {
  const specialCmids = new Set(
    Array.from(activityByTaskId.values())
      .map((activity) => activity?.cmid)
      .filter(Boolean),
  );
  const indexByCmid = new Map(
    finalActivities.map((activity, index) => [activity.cmid, index]),
  );
  const baseActivities = finalActivities.filter((activity) => !specialCmids.has(activity.cmid));
  const baseIndexByCmid = new Map(
    baseActivities.map((activity, index) => [activity.cmid, index]),
  );
  const byWorksheet = new Map();

  for (const row of rows) {
    const activity = activityByTaskId.get(row.taskId);
    if (!activity?.cmid) {
      continue;
    }
    const list = byWorksheet.get(row.worksheetCmid) ?? [];
    list.push(activity.cmid);
    byWorksheet.set(row.worksheetCmid, list);
  }

  return Array.from(byWorksheet.entries()).map(([worksheetCmid, expectedSpecialCmids]) => {
    const worksheetFinalIndex = indexByCmid.get(worksheetCmid);
    const worksheetBaseIndex = baseIndexByCmid.get(worksheetCmid);
    const nextBaseCmid =
      worksheetBaseIndex === undefined ? null : (baseActivities[worksheetBaseIndex + 1]?.cmid ?? null);
    const nextBaseFinalIndex = nextBaseCmid ? indexByCmid.get(nextBaseCmid) : finalActivities.length;
    const actualBlock =
      worksheetFinalIndex === undefined
        ? []
        : finalActivities
            .slice(worksheetFinalIndex + 1, nextBaseFinalIndex)
            .filter((activity) => specialCmids.has(activity.cmid))
            .map((activity) => activity.cmid);
    const expected = Array.from(new Set(expectedSpecialCmids));
    const missing = expected.filter((cmid) => !actualBlock.includes(cmid));
    const unexpected = actualBlock.filter((cmid) => !expected.includes(cmid));

    return {
      worksheetCmid,
      nextBaseCmid,
      expected,
      actualBlock,
      adjacent: worksheetFinalIndex !== undefined && missing.length === 0 && unexpected.length === 0,
      missing,
      unexpected,
    };
  });
}

function validateActivityGroup(rows, activityByTaskId, finalActivities) {
  const expected = Array.from(
    new Set(
      rows
        .map((row) => activityByTaskId.get(row.taskId)?.cmid)
        .filter(Boolean),
    ),
  );
  const indexByCmid = new Map(
    finalActivities.map((activity, index) => [activity.cmid, index]),
  );
  const label = finalActivities.find(
    (activity) =>
      activity.modType === "label" &&
      LEGACY_STUDENT_ACTIVITIES_LABEL_NAMES.has(cleanText(activity.name)),
  );
  const labelIndex = label ? indexByCmid.get(label.cmid) : undefined;
  const lotteryIndex = finalActivities.findIndex((activity) =>
    /הגרלת\s+שאלה\s+מסכמת/u.test(cleanText(activity.name)),
  );
  const tailCmids =
    labelIndex === undefined
      ? []
      : finalActivities.slice(labelIndex + 1).map((activity) => activity.cmid);
  const actualBlock =
    tailCmids.filter((cmid) => expected.includes(cmid));
  const missing = expected.filter((cmid) => !actualBlock.includes(cmid));
  const unexpected = tailCmids.filter((cmid) => !expected.includes(cmid));

  return {
    actualBlock,
    expected,
    grouped:
      labelIndex !== undefined &&
      (lotteryIndex < 0 || labelIndex > lotteryIndex) &&
      missing.length === 0 &&
      unexpected.length === 0,
    labelCmid: label?.cmid ?? null,
    lotteryCmid: lotteryIndex >= 0 ? finalActivities[lotteryIndex].cmid : null,
    missing,
    placement: "grouped",
    unexpected,
  };
}

async function main() {
  const missingRequiredEnv = [];
  if (!SECTION_ID) {
    missingRequiredEnv.push("SECTION_ID");
  }
  if (!SECTION_NUMBER) {
    missingRequiredEnv.push("SECTION_NUMBER");
  }
  if (!process.env.SOURCE_WIDGETS_PATH) {
    missingRequiredEnv.push("SOURCE_WIDGETS_PATH");
  }
  if (!process.env.TRANSFER_REPORT_PATH) {
    missingRequiredEnv.push("TRANSFER_REPORT_PATH");
  }
  if (!DRY_RUN && !ALLOW_DEFAULT_TOPIC && missingRequiredEnv.length > 0) {
    throw new Error(
      `Refusing to run special activity postprocessor without explicit target env: ${missingRequiredEnv.join(", ")}`,
    );
  }

  ensureDirectory(OUT_DIR);
  if (!fs.existsSync(STORAGE_STATE_PATH)) {
    throw new Error(`Missing Moodle storage state: ${STORAGE_STATE_PATH}`);
  }
  if (!fs.existsSync(SOURCE_WIDGETS_PATH)) {
    throw new Error(`Missing source widget audit: ${SOURCE_WIDGETS_PATH}`);
  }

  const reportData = loadReport();
  const rows = loadSourceRows(reportData);
  const namesByTaskId = buildActivityNameMaps(rows);
  const moduleByCmid = buildModuleQuestionMap(reportData, rows);

  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });
  const resolvedSectionNumber = await refreshEffectiveSectionNumber(context);

  const summary = {
    startedAt: new Date().toISOString(),
    courseId: COURSE_ID,
    dryRun: DRY_RUN,
    reportPath: REPORT_PATH,
    sectionId: SECTION_ID,
    sectionNumber: resolvedSectionNumber,
    sourceWidgetsPath: SOURCE_WIDGETS_PATH,
    topicUrl: TOPIC_URL,
    placement: SPECIAL_ACTIVITY_PLACEMENT,
    sourceWidgetCount: rows.length,
    activityEligibleCount: rows.filter((row) => activityKindForWidget(row)).length,
    aiDeclarationKeptAsWorksheetQuestionCount: rows.filter((row) => isAiDeclaration(row)).length,
    activities: [],
    worksheets: [],
    moves: [],
    finalActivities: [],
    activityPlacement: null,
  };

  try {
    const { activityByTaskId, actions } = await createActivities(
      context,
      rows,
      namesByTaskId,
      moduleByCmid,
    );
    summary.activities = actions;
    writeJson(path.join(OUT_DIR, "summary.progress.json"), summary);

    summary.worksheets = await updateWorksheets(rows, moduleByCmid, activityByTaskId);
    writeJson(path.join(OUT_DIR, "summary.progress.json"), summary);

    summary.arrangeSkipped = SKIP_ACTIVITY_ARRANGE;
    summary.moves = SKIP_ACTIVITY_ARRANGE
      ? [{ skipped: true, reason: "MOODLE_SPECIAL_ACTIVITY_SKIP_ARRANGE" }]
      : await arrangeActivities(context, rows, activityByTaskId, reportData);
    const finalPage = await getHtml(context, TOPIC_URL, "topic final");
    summary.finalActivities = extractActivities(finalPage.body);
    summary.activityPlacement = SKIP_ACTIVITY_ARRANGE
      ? {
          skipped: true,
          reason: "MOODLE_SPECIAL_ACTIVITY_SKIP_ARRANGE",
        }
      : (
          SPECIAL_ACTIVITY_PLACEMENT === "grouped"
            ? validateActivityGroup(rows, activityByTaskId, summary.finalActivities)
            : validateActivityAdjacency(rows, activityByTaskId, summary.finalActivities)
        );
    summary.endedAt = new Date().toISOString();
    writeText(path.join(OUT_DIR, `${OUTPUT_SLUG}-topic-final.html`), finalPage.body);
    writeJson(path.join(OUT_DIR, "summary.json"), summary);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await context.dispose();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
