import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { chromium, request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const DEFAULT_COURSE_URL = "https://artzi.lms.education.gov.il/course/view.php?id=16829";
const COURSE_URL = (process.env.COURSE_URL ?? DEFAULT_COURSE_URL).trim();
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/modernize-safrut5781-content-pages-2026-06-24",
);
const DRY_RUN = process.env.DRY_RUN !== "0";
const LIMIT = Number.parseInt(process.env.LIMIT ?? "0", 10) || 0;
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();
const MOODLE_HEADLESS =
  String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() === "true";
const MOODLE_MANUAL_LOGIN =
  String(process.env.MOODLE_MANUAL_LOGIN ?? "false").toLowerCase() === "true";
const TARGET_CMIDS = new Set(
  String(process.env.TARGET_CMIDS ?? "")
    .split(/\s*,\s*/u)
    .map((value) => value.trim())
    .filter(Boolean),
);
const EXCLUDED_CMIDS = new Set(
  String(process.env.EXCLUDED_CMIDS ?? "")
    .split(/\s*,\s*/u)
    .map((value) => value.trim())
    .filter(Boolean),
);
const EXCLUDED_TEXT_PATTERNS = [
  /\u05ea\u05d4\u05d9\u05dc\u05d4/u,
  /\u05d2\u05d0\u05d5\u05d5\u05d4/u,
  /\u05d2\u05d0\u05d5\u05d4/u,
  /\u05d3\u05dc\u05d9\u05d4\s+\u05e8\u05d1\u05d9\u05e7\u05d5\u05d1\u05d9\u05e5/u,
  /\u05d0\u05ea\u05dd\s+\u05dc\u05d0\s+\u05de\u05d3\u05d1\u05e8\u05d9\u05dd\s+\u05e2\u05dc\u05d9\u05d9/u,
  /\u05d7\u05db\u05d9\u05de\u05d9/u,
];
const CONTENT_MARKER = "data-classe-content-typography";
const CONTENT_MARKER_VERSION = "2026-06-24";
const ASSISTANT_FONT_LINK =
  '<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">';
const BASE_FONT_FAMILY = "'Assistant', 'Segoe UI', Arial, sans-serif";
const BASE_FONT_SIZE = "1.125rem";
const BASE_LINE_HEIGHT = "1.7";

ensureDirectory(OUT_DIR);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(fileName, value) {
  fs.writeFileSync(path.join(OUT_DIR, fileName), `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function writeText(fileName, value) {
  fs.writeFileSync(path.join(OUT_DIR, fileName), String(value ?? ""), "utf8");
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/<style[\s\S]*?<\/style>/giu, " ")
    .replace(/<script[\s\S]*?<\/script>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeKey(value) {
  return cleanText(value)
    .replace(/[״"׳'`´]/gu, "")
    .replace(/[.,:;!?()[\]{}<>/\\|_-]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

function normalizeHtmlForComparison(value) {
  return String(value ?? "")
    .replace(/\sdata-mce-style=(["'])([\s\S]*?)\1/giu, "")
    .replace(/\s+/gu, " ")
    .replace(/>\s+</gu, "><")
    .trim();
}

function isElement(node, tagName) {
  return node?.tagName?.toUpperCase() === tagName;
}

function isAnchorElement(node) {
  return isElement(node, "A") && typeof node.href === "string";
}

function isFormElement(node) {
  return isElement(node, "FORM") && typeof node.querySelector === "function";
}

function isInputElement(node) {
  return isElement(node, "INPUT");
}

function isTextAreaElement(node) {
  return isElement(node, "TEXTAREA");
}

function assertAuthenticated(url, body) {
  if (
    /lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|id=["']userName["']|EduCombinedAuthUidPwd/iu
      .test(`${url}\n${body}`)
  ) {
    throw new Error(`Moodle session is not authenticated: ${url}`);
  }
}

async function readHtml(context, url, label) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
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

function isSsoOrLoginUrl(url) {
  return /\/login\/|\/saml2\/|\/nidp\//iu.test(url);
}

function isSsoHtml(body) {
  return /name=["']SAMLResponse["']|auth\/saml2\/sp\/saml2-acs|lgn\.edu\.gov\.il\/nidp|EduCombinedAuthUidPwd/iu
    .test(body);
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

  if (MOODLE_USERNAME && MOODLE_PASSWORD) {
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
    return;
  }

  if (!MOODLE_MANUAL_LOGIN) {
    throw new Error(
      "Moodle login required. Set MOODLE_USERNAME/MOODLE_PASSWORD or run with MOODLE_MANUAL_LOGIN=true.",
    );
  }

  console.log("Waiting for manual Moodle/SSO login in the opened browser window...");
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    if (!(await isLoginPage(page))) {
      await page.waitForTimeout(1200);
      if (!(await isLoginPage(page))) {
        return;
      }
    }
    await page.waitForTimeout(1000);
  }
  throw new Error("Manual login timeout reached.");
}

async function ensureFreshStorageState(url) {
  if (fs.existsSync(STORAGE_STATE_PATH) && !MOODLE_USERNAME && !MOODLE_PASSWORD && !MOODLE_MANUAL_LOGIN) {
    return false;
  }

  if (!MOODLE_USERNAME && !MOODLE_PASSWORD && !MOODLE_MANUAL_LOGIN && !fs.existsSync(STORAGE_STATE_PATH)) {
    throw new Error(`Missing Moodle storage state: ${STORAGE_STATE_PATH}`);
  }

  if (!MOODLE_USERNAME && !MOODLE_PASSWORD && !MOODLE_MANUAL_LOGIN) {
    return false;
  }

  const browser = await chromium.launch({ headless: MOODLE_MANUAL_LOGIN ? false : MOODLE_HEADLESS });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      storageState: fs.existsSync(STORAGE_STATE_PATH) ? STORAGE_STATE_PATH : undefined,
    });
    try {
      const page = await context.newPage();
      await safeGoto(page, url, "refresh-storage-state");
      await loginIfNeeded(page);
      await safeGoto(page, url, "refresh-storage-state-final");
      await loginIfNeeded(page);
      const html = await page.content();
      if (isSsoHtml(html) || (await isLoginPage(page))) {
        throw new Error("Could not refresh Moodle storage state; still on SSO/login page.");
      }
      ensureDirectory(path.dirname(STORAGE_STATE_PATH));
      await context.storageState({ path: STORAGE_STATE_PATH });
      return true;
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

function resolvePreferredSubmitButton(form, fallback) {
  for (const name of ["submitbutton", "submitbutton2"]) {
    const node = form.querySelector(`input[name='${name}'], button[name='${name}']`);
    if (!node) {
      continue;
    }
    return {
      name,
      value: node.getAttribute("value") ?? node.textContent?.trim() ?? "1",
    };
  }

  return fallback ?? { name: "submitbutton", value: "שמירת השינויים והצגתם" };
}

function extractMoodleForm(form, pageUrl) {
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
      if ((type === "checkbox" || type === "radio") && !element.checked) {
        continue;
      }
      if (type === "submit" || type === "button" || type === "image" || type === "reset") {
        if (!submitButton && (type === "submit" || type === "image")) {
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
    submitButton: resolvePreferredSubmitButton(form, submitButton),
  };
}

function parseNumericQueryParam(url, name) {
  try {
    const value = Number(new URL(url).searchParams.get(name) ?? "0");
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function collectSectionUrls(doc, pageUrl) {
  const urls = new Set([pageUrl]);
  for (const anchor of Array.from(doc.querySelectorAll("a[href*='/course/view.php?id=']"))) {
    if (!isAnchorElement(anchor)) {
      continue;
    }
    const url = new URL(anchor.href, pageUrl);
    if (url.origin !== ORIGIN) {
      continue;
    }
    if (url.pathname !== "/course/view.php") {
      continue;
    }
    if (url.searchParams.get("id") !== new URL(COURSE_URL).searchParams.get("id")) {
      continue;
    }
    if (url.searchParams.has("sectionid")) {
      urls.add(url.toString());
    }
  }
  return Array.from(urls);
}

function collectWorksheetsFromSectionDoc(doc, pageUrl, sourceUrl) {
  const sourceCourseId = new URL(sourceUrl).searchParams.get("id") ?? "";
  return Array.from(doc.querySelectorAll("li.section[data-id], li.section[data-sectionid]"))
    .flatMap((section) => {
      const sectionTitle = cleanText(
        section.querySelector(".sectionname")?.textContent ??
        section.querySelector("[data-for='section_title']")?.textContent ??
        "",
      );
      const sectionId = section.getAttribute("data-id")?.trim() ?? "";
      const sectionNumber = section.getAttribute("data-sectionid")?.trim() ?? "";
      return Array.from(section.querySelectorAll("a[href*='/mod/moeworksheets/view.php?id=']"))
        .map((anchor) => {
          if (!isAnchorElement(anchor)) {
            return null;
          }
          const url = new URL(anchor.href, pageUrl);
          const cmid = url.searchParams.get("id")?.trim() ?? "";
          if (!cmid) {
            return null;
          }
          return {
            cmid,
            courseId: sourceCourseId,
            name: cleanText(anchor.textContent).replace(/\s*דפי עבודה\s*$/u, "").trim(),
            sectionId,
            sectionNumber,
            sectionTitle,
            sourceSectionUrl: sourceUrl,
            worksheetUrl: `${ORIGIN}/mod/moeworksheets/view.php?id=${cmid}`,
          };
        })
        .filter(Boolean);
    });
}

function shouldExcludeWorksheet(worksheet) {
  if (EXCLUDED_CMIDS.has(worksheet.cmid)) {
    return {
      excluded: true,
      reason: "excluded-cmid",
    };
  }

  const haystack = normalizeKey(
    [
      worksheet.name,
      worksheet.sectionTitle,
      worksheet.sourceSectionUrl,
    ].join(" "),
  );
  for (const pattern of EXCLUDED_TEXT_PATTERNS) {
    if (pattern.test(haystack)) {
      return {
        excluded: true,
        reason: `excluded-text:${pattern.source}`,
      };
    }
  }

  return {
    excluded: false,
    reason: null,
  };
}

async function collectTargetWorksheets(context) {
  const initialPage = await readHtml(context, COURSE_URL, "Course page");
  const sectionUrls = collectSectionUrls(initialPage.doc, initialPage.url);
  const byCmid = new Map();
  const sectionSummaries = [];

  for (const sectionUrl of sectionUrls) {
    const page = sectionUrl === initialPage.url
      ? initialPage
      : await readHtml(context, sectionUrl, `Course section ${sectionUrl}`);
    const worksheets = collectWorksheetsFromSectionDoc(page.doc, page.url, sectionUrl);
    sectionSummaries.push({
      sectionUrl,
      title: cleanText(page.doc.title),
      worksheetCount: worksheets.length,
    });
    for (const worksheet of worksheets) {
      byCmid.set(worksheet.cmid, worksheet);
    }
  }

  const excludedWorksheets = [];
  let worksheets = Array.from(byCmid.values()).sort((left, right) => {
    const sectionCompare = Number(left.sectionNumber) - Number(right.sectionNumber);
    if (sectionCompare !== 0) {
      return sectionCompare;
    }
    return Number(left.cmid) - Number(right.cmid);
  });

  worksheets = worksheets.filter((worksheet) => {
    const exclusion = shouldExcludeWorksheet(worksheet);
    if (exclusion.excluded) {
      excludedWorksheets.push({
        ...worksheet,
        excludedReason: exclusion.reason,
      });
      return false;
    }
    return true;
  });

  if (TARGET_CMIDS.size > 0) {
    worksheets = worksheets.filter((worksheet) => TARGET_CMIDS.has(worksheet.cmid));
  }
  if (LIMIT > 0) {
    worksheets = worksheets.slice(0, LIMIT);
  }

  return {
    excludedWorksheets,
    sectionSummaries,
    sectionUrls,
    worksheets,
  };
}

function extractContentPageSummaries(doc, pageUrl) {
  return Array.from(doc.querySelectorAll(".content a[href*='action=delete'][href*='id=']"))
    .map((deleteLinkNode, index) => {
      if (!isAnchorElement(deleteLinkNode)) {
        throw new Error("Content delete link is not an anchor element");
      }

      const contentNode = deleteLinkNode.closest(".content");
      const editLinkNode = contentNode?.querySelector("a[href*='editcontent.php'][href*='id=']");
      const editLink = isAnchorElement(editLinkNode) ? editLinkNode : null;
      const deleteUrl = new URL(deleteLinkNode.href, pageUrl).toString();
      const contentId =
        parseNumericQueryParam(deleteUrl, "id") ??
        (editLink ? parseNumericQueryParam(new URL(editLink.href, pageUrl).toString(), "id") : null);

      if (!contentId) {
        throw new Error("Could not extract content page id from content list");
      }

      return {
        order: index + 1,
        contentId,
        contentName: cleanText(contentNode?.querySelector(".contentname")?.textContent),
        editUrl: editLink ? new URL(editLink.href, pageUrl).toString() : "",
        deleteUrl,
      };
    });
}

function findContentEditForm(doc) {
  const directMatch = doc.querySelector("form[action*='editcontent.php']");
  if (isFormElement(directMatch)) {
    return directMatch;
  }

  const fallback = Array.from(doc.querySelectorAll("form")).find(
    (form) => form.querySelector("input[name='additionalcontentname']") !== null,
  );
  return isFormElement(fallback) ? fallback : null;
}

function extractContentPageDetails(doc, summary, pageUrl) {
  const form = findContentEditForm(doc);
  if (!form) {
    throw new Error(`Could not locate content edit form for contentId=${summary.contentId}`);
  }

  const extracted = extractMoodleForm(form, pageUrl);
  const nameInput = form.querySelector("input[name='additionalcontentname']");
  const htmlTextArea = form.querySelector("textarea[name='html_editor[text]']");
  const checkedContentType = Array.from(
    form.querySelectorAll("input[type='radio'][name='contenttype']"),
  ).find((node) => isInputElement(node) && node.checked);

  return {
    ...summary,
    contentName: isInputElement(nameInput)
      ? nameInput.value?.trim() ?? summary.contentName
      : summary.contentName,
    contentHtml: isTextAreaElement(htmlTextArea)
      ? htmlTextArea.value ?? htmlTextArea.textContent ?? ""
      : "",
    contentType: isInputElement(checkedContentType)
      ? checkedContentType.value?.trim() ?? null
      : null,
    form: extracted,
  };
}

async function listContentPages(context, worksheet) {
  const listPage = await readHtml(
    context,
    `${ORIGIN}/mod/moeworksheets/additionalcontentlist.php?cmid=${worksheet.cmid}`,
    `Content list ${worksheet.cmid}`,
  );
  const summaries = extractContentPageSummaries(listPage.doc, listPage.url);
  const contentPages = [];

  for (const summary of summaries) {
    const editPage = await readHtml(context, summary.editUrl, `Content edit ${summary.contentId}`);
    contentPages.push(extractContentPageDetails(editPage.doc, summary, editPage.url));
  }

  return {
    contentListUrl: listPage.url,
    contentPages,
  };
}

function parseStyle(style) {
  const map = new Map();
  String(style ?? "")
    .split(";")
    .map((declaration) => declaration.trim())
    .filter(Boolean)
    .forEach((declaration) => {
      const index = declaration.indexOf(":");
      if (index < 0) {
        return;
      }
      const key = declaration.slice(0, index).trim().toLowerCase();
      const value = declaration.slice(index + 1).trim();
      if (key && value) {
        map.set(key, value);
      }
    });
  return map;
}

function cleanInlineStyle(style, tagName) {
  const keep = [];
  const parsed = parseStyle(style);
  const mediaTags = new Set(["IMG", "IFRAME", "VIDEO", "AUDIO", "SOURCE", "TRACK"]);
  for (const [key, value] of parsed.entries()) {
    if (
      key === "font" ||
      key.startsWith("font-") ||
      key === "line-height" ||
      key === "letter-spacing" ||
      key === "word-spacing" ||
      key === "text-align" ||
      key === "text-indent" ||
      key === "text-shadow" ||
      key === "text-decoration" ||
      key === "color" ||
      key.endsWith("color") ||
      key.startsWith("background") ||
      key.startsWith("border") ||
      key === "box-shadow" ||
      key === "filter" ||
      key === "opacity"
    ) {
      continue;
    }

    if (!mediaTags.has(tagName.toUpperCase())) {
      if (
        key === "position" ||
        key === "float" ||
        key === "clear" ||
        key === "overflow" ||
        key === "transform" ||
        key === "direction" ||
        key === "unicode-bidi" ||
        key === "white-space" ||
        key.startsWith("margin") ||
        key.startsWith("padding") ||
        key === "width" ||
        key === "height" ||
        key === "min-width" ||
        key === "min-height" ||
        key === "max-width" ||
        key === "max-height"
      ) {
        continue;
      }
    }

    keep.push(`${key}: ${value}`);
  }
  return keep.join("; ");
}

function unwrapNode(node) {
  const parent = node.parentNode;
  if (!parent) {
    return;
  }
  while (node.firstChild) {
    parent.insertBefore(node.firstChild, node);
  }
  parent.removeChild(node);
}

function normalizeContentDom(body) {
  body
    .querySelectorAll("link[href*='fonts.googleapis.com'][href*='Assistant']")
    .forEach((node) => node.parentNode?.removeChild(node));

  body
    .querySelectorAll(`[${CONTENT_MARKER}], [data-classe-default-typography]`)
    .forEach((node) => unwrapNode(node));

  body.querySelectorAll("font").forEach((node) => unwrapNode(node));

  body
    .querySelectorAll("[color], [face], [size], [bgcolor], [align], [data-mce-style], [data-mce-bogus]")
    .forEach((node) => {
      node.removeAttribute("color");
      node.removeAttribute("face");
      node.removeAttribute("size");
      node.removeAttribute("bgcolor");
      node.removeAttribute("align");
      node.removeAttribute("data-mce-style");
      node.removeAttribute("data-mce-bogus");
    });

  body.querySelectorAll("[style]").forEach((node) => {
    const cleaned = cleanInlineStyle(node.getAttribute("style") ?? "", node.tagName);
    if (cleaned) {
      node.setAttribute("style", cleaned);
    } else {
      node.removeAttribute("style");
    }
  });

  body.querySelectorAll("p").forEach((node) => {
    node.setAttribute(
      "style",
      `font-size: ${BASE_FONT_SIZE}; line-height: ${BASE_LINE_HEIGHT}; margin: 0 0 0.85rem 0; color: #374151;`,
    );
  });

  body.querySelectorAll("ul, ol").forEach((node) => {
    node.setAttribute(
      "style",
      `font-size: ${BASE_FONT_SIZE}; line-height: ${BASE_LINE_HEIGHT}; margin: 0 0 1rem 0; padding-right: 1.4rem; color: #374151;`,
    );
  });

  body.querySelectorAll("li").forEach((node) => {
    node.setAttribute(
      "style",
      `font-size: ${BASE_FONT_SIZE}; line-height: ${BASE_LINE_HEIGHT}; margin: 0 0 0.45rem 0; color: #374151;`,
    );
  });

  body.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((node) => {
    const level = Number(node.tagName.slice(1));
    const fontSize = level <= 2 ? "1.45rem" : "1.25rem";
    node.setAttribute(
      "style",
      `font-family: ${BASE_FONT_FAMILY}; font-size: ${fontSize}; line-height: 1.35; margin: 0 0 0.9rem 0; color: #111827; font-weight: 800;`,
    );
  });

  body.querySelectorAll("img").forEach((node) => {
    node.removeAttribute("width");
    node.removeAttribute("height");
    if (!node.getAttribute("alt")) {
      node.setAttribute("alt", "תמונה מתוך חומר הלימוד");
    }
    node.setAttribute(
      "style",
      "max-width: 100%; height: auto; display: block; margin: 1rem auto; object-fit: contain; border-radius: 8px;",
    );
  });

  body.querySelectorAll("iframe, video").forEach((node) => {
    node.removeAttribute("width");
    node.removeAttribute("height");
    if (node.tagName.toUpperCase() === "IFRAME" && !node.getAttribute("title")) {
      node.setAttribute("title", "מדיה משולבת מתוך חומר הלימוד");
    }
    node.setAttribute(
      "style",
      "width: 100%; max-width: 100%; min-height: 320px; display: block; margin: 1rem auto; border: 0; border-radius: 8px;",
    );
  });

  body.querySelectorAll("table").forEach((node) => {
    node.setAttribute(
      "style",
      [
        "width: 100%",
        "border-collapse: collapse",
        "margin: 1rem 0",
        "font-family: 'Assistant', 'Segoe UI', Arial, sans-serif",
        "font-size: 1.125rem",
        "line-height: 1.6",
        "color: #374151",
        "background: #ffffff",
        "border: 1px solid #e5e7eb",
      ].join("; "),
    );
  });

  body.querySelectorAll("td, th").forEach((node) => {
    node.setAttribute(
      "style",
      [
        "padding: 0.75rem",
        "border: 1px solid #e5e7eb",
        "vertical-align: top",
        "font-size: 1.125rem",
        "line-height: 1.6",
        "text-align: right",
      ].join("; "),
    );
  });

  body.querySelectorAll("a").forEach((node) => {
    node.setAttribute(
      "style",
      "color: #2563eb; text-decoration: underline; font-weight: 700; overflow-wrap: anywhere;",
    );
  });

  body.querySelectorAll("*").forEach((node) => {
    if (["SCRIPT", "STYLE", "LINK", "META"].includes(node.tagName.toUpperCase())) {
      return;
    }
    const existing = node.getAttribute("style") ?? "";
    const additions = "max-width: 100%; box-sizing: border-box; overflow-wrap: anywhere;";
    node.setAttribute("style", [existing, additions].filter(Boolean).join("; "));
  });
}

function buildModernContentHtml(originalHtml) {
  const raw = String(originalHtml ?? "").trim();
  if (!raw) {
    return {
      html: "",
      changed: false,
      textLength: 0,
    };
  }

  const dom = new JSDOM(`<body>${raw}</body>`);
  const { document } = dom.window;
  normalizeContentDom(document.body);

  const innerHtml = document.body.innerHTML.trim();
  const textLength = cleanText(innerHtml).length;
  if (!innerHtml) {
    return {
      html: "",
      changed: normalizeHtmlForComparison(raw) !== "",
      textLength,
    };
  }

  const html = `${ASSISTANT_FONT_LINK}
<div class="classe-content-page-modern nolink" dir="rtl" ${CONTENT_MARKER}="${CONTENT_MARKER_VERSION}" style="width: 100%; max-width: 900px; margin: 18px auto 40px; font-family: ${BASE_FONT_FAMILY}; text-align: right; direction: rtl; color: #374151; overflow: visible; box-sizing: border-box;">
  <div style="display: block; margin-bottom: -28px; margin-right: 18px; position: relative; z-index: 10;">
    <div aria-hidden="true" style="width: 54px; height: 54px; background-color: #ffffff; border-radius: 50%; box-shadow: 0 4px 10px rgba(0,0,0,0.14); border: 1px solid #e5e7eb; display: flex; align-items: center; justify-content: center; text-align: center; font-size: 27px; line-height: 1;">📖</div>
  </div>
  <div style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #d1d5db 0%, #f3f4f6 100%);">
    <div style="background-color: #f8fafc; padding: 40px 28px 28px; border-radius: 18px; box-sizing: border-box; font-family: ${BASE_FONT_FAMILY}; font-size: ${BASE_FONT_SIZE}; line-height: ${BASE_LINE_HEIGHT}; color: #374151;">
      <div style="font-family: ${BASE_FONT_FAMILY}; font-size: ${BASE_FONT_SIZE}; line-height: ${BASE_LINE_HEIGHT}; color: #374151; margin: 0; padding: 0; text-align: right; direction: rtl; max-width: 100%; overflow-wrap: anywhere;">
${innerHtml}
      </div>
    </div>
  </div>
</div>`;

  return {
    html,
    changed: normalizeHtmlForComparison(raw) !== normalizeHtmlForComparison(html),
    textLength,
  };
}

function auditContentHtml(html) {
  const value = String(html ?? "");
  const visibleStyleOnly = value.replace(/\sdata-mce-style=(["'])([\s\S]*?)\1/giu, "");
  const dom = new JSDOM(`<body>${value}</body>`);
  const { document } = dom.window;
  return {
    hasAssistant: /Assistant/i.test(value),
    hasModernMarker: value.includes(CONTENT_MARKER),
    hasDefaultRem: /font-size\s*:\s*1\.125rem/i.test(value),
    legacyFontFamilyCount: (
      visibleStyleOnly.match(/font-family\s*:\s*(?:Rubik|David|david|Arial Hebrew)\b/giu) ?? []
    ).length,
    legacyFontSizePxCount: (
      visibleStyleOnly.match(/font-size\s*:\s*(?:1[0-7]|2[0-9]|3[0-9])px/giu) ?? []
    ).length,
    imageWithoutAltCount: Array.from(document.querySelectorAll("img"))
      .filter((node) => !node.getAttribute("alt"))
      .length,
    tableCount: document.querySelectorAll("table").length,
    textLength: cleanText(value).length,
  };
}

async function saveContentPage(context, contentPage, nextHtml) {
  const formBody = {
    ...contentPage.form.fields,
    additionalcontentname: contentPage.contentName,
    "html_editor[text]": nextHtml,
  };
  if (contentPage.contentType !== null) {
    formBody.contenttype = contentPage.contentType;
  }
  const submit = contentPage.form.submitButton;
  if (submit?.name) {
    formBody[submit.name] = submit.value ?? "1";
  }

  const response = await context.post(contentPage.form.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: ORIGIN,
      referer: contentPage.editUrl,
    },
    data: new URLSearchParams(formBody).toString(),
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  assertAuthenticated(response.url(), body);

  if (!response.ok()) {
    writeText(`content-save-error-${contentPage.contentId}.html`, body);
    throw new Error(`Content save failed: HTTP ${response.status()} ${response.url()}`);
  }

  if (response.url().includes("/mod/moeworksheets/editcontent.php")) {
    const doc = new JSDOM(body, { url: response.url() }).window.document;
    const formError = Array.from(
      doc.querySelectorAll(".alert-danger, .error, .invalid-feedback, .form-control-feedback"),
    )
      .map((node) => cleanText(node.textContent))
      .filter(Boolean)
      .join(" | ");
    if (formError) {
      throw new Error(`Content save form error: ${formError}`);
    }
  }

  return {
    ok: response.ok(),
    status: response.status(),
    url: response.url(),
  };
}

async function refetchContentPage(context, contentPage) {
  const editPage = await readHtml(context, contentPage.editUrl, `Content edit after save ${contentPage.contentId}`);
  return extractContentPageDetails(editPage.doc, contentPage, editPage.url);
}

async function processContentPage(context, worksheet, contentPage) {
  const beforeAudit = auditContentHtml(contentPage.contentHtml);
  const modernized = buildModernContentHtml(contentPage.contentHtml);
  const afterAuditExpected = auditContentHtml(modernized.html);
  const base = {
    cmid: worksheet.cmid,
    contentId: contentPage.contentId,
    contentName: contentPage.contentName,
    order: contentPage.order,
    beforeAudit,
    expectedAudit: afterAuditExpected,
    beforeSample: cleanText(contentPage.contentHtml).slice(0, 180),
    changed: modernized.changed,
    dryRun: DRY_RUN,
    status: "pending",
  };

  if (!modernized.html || modernized.textLength === 0) {
    return {
      ...base,
      status: "ok",
      action: "skipped-empty",
    };
  }

  if (!modernized.changed && beforeAudit.hasModernMarker) {
    return {
      ...base,
      status: "ok",
      action: "skipped-already-modern",
    };
  }

  if (DRY_RUN) {
    return {
      ...base,
      status: "ok",
      action: "would-update",
    };
  }

  const saveResult = await saveContentPage(context, contentPage, modernized.html);
  const after = await refetchContentPage(context, contentPage);
  const afterAudit = auditContentHtml(after.contentHtml);
  const saved =
    afterAudit.hasModernMarker &&
    afterAudit.hasAssistant &&
    afterAudit.hasDefaultRem &&
    afterAudit.legacyFontFamilyCount === 0;

  return {
    ...base,
    action: "updated",
    afterAudit,
    afterSample: cleanText(after.contentHtml).slice(0, 180),
    saveResult,
    status: saved ? "ok" : "error",
    error: saved ? null : "Saved content did not pass typography audit",
  };
}

async function processWorksheet(context, worksheet, index, total) {
  const { contentListUrl, contentPages } = await listContentPages(context, worksheet);
  const result = {
    index,
    total,
    ...worksheet,
    contentListUrl,
    contentCount: contentPages.length,
    contentResults: [],
    status: "pending",
  };

  for (const contentPage of contentPages) {
    result.contentResults.push(await processContentPage(context, worksheet, contentPage));
  }

  result.updatedCount = result.contentResults.filter((entry) => entry.action === "updated").length;
  result.wouldUpdateCount = result.contentResults.filter((entry) => entry.action === "would-update").length;
  result.errorCount = result.contentResults.filter((entry) => entry.status === "error").length;
  result.status = result.errorCount > 0 ? "error" : "ok";
  return result;
}

async function main() {
  const refreshedStorageState = await ensureFreshStorageState(COURSE_URL);
  const context = await request.newContext({
    storageState: STORAGE_STATE_PATH,
    ignoreHTTPSErrors: true,
  });

  const report = {
    startedAt: new Date().toISOString(),
    courseUrl: COURSE_URL,
    dryRun: DRY_RUN,
    limit: LIMIT,
    targetCmids: Array.from(TARGET_CMIDS).sort(),
    excludedCmids: Array.from(EXCLUDED_CMIDS).sort(),
    refreshedStorageState,
    outputDir: OUT_DIR,
    sectionSummaries: [],
    excludedWorksheets: [],
    results: [],
  };

  try {
    const collected = await collectTargetWorksheets(context);
    report.sectionSummaries = collected.sectionSummaries;
    report.excludedWorksheets = collected.excludedWorksheets;
    report.targetWorksheetCount = collected.worksheets.length;
    writeJson("target-worksheets.json", collected);

    console.log(JSON.stringify({
      dryRun: DRY_RUN,
      targetWorksheetCount: collected.worksheets.length,
      excludedWorksheetCount: collected.excludedWorksheets.length,
      outputDir: OUT_DIR,
    }));

    for (let index = 0; index < collected.worksheets.length; index += 1) {
      const worksheet = collected.worksheets[index];
      console.log(`[${index + 1}/${collected.worksheets.length}] ${worksheet.cmid} ${worksheet.sectionTitle} / ${worksheet.name}`);
      try {
        report.results.push(await processWorksheet(
          context,
          worksheet,
          index + 1,
          collected.worksheets.length,
        ));
      } catch (error) {
        report.results.push({
          index: index + 1,
          total: collected.worksheets.length,
          ...worksheet,
          status: "error",
          error: error instanceof Error ? error.message : String(error),
        });
      }
      writeJson("report.json", report);
    }
  } finally {
    await context.dispose();
  }

  report.finishedAt = new Date().toISOString();
  report.okCount = report.results.filter((entry) => entry.status === "ok").length;
  report.errorCount = report.results.filter((entry) => entry.status === "error").length;
  report.totalContentPages = report.results.reduce((sum, entry) => sum + (entry.contentCount ?? 0), 0);
  report.totalUpdated = report.results.reduce((sum, entry) => sum + (entry.updatedCount ?? 0), 0);
  report.totalWouldUpdate = report.results.reduce((sum, entry) => sum + (entry.wouldUpdateCount ?? 0), 0);
  report.errorResults = report.results
    .filter((entry) => entry.status === "error")
    .map((entry) => ({
      cmid: entry.cmid,
      name: entry.name,
      sectionTitle: entry.sectionTitle,
      error: entry.error,
      contentErrors: entry.contentResults
        ?.filter((content) => content.status === "error")
        .map((content) => ({
          contentId: content.contentId,
          contentName: content.contentName,
          error: content.error,
        })) ?? [],
    }));

  writeJson("report.json", report);
  writeJson("summary.json", {
    dryRun: report.dryRun,
    excludedWorksheetCount: report.excludedWorksheets.length,
    finishedAt: report.finishedAt,
    okCount: report.okCount,
    errorCount: report.errorCount,
    targetWorksheetCount: report.targetWorksheetCount,
    totalContentPages: report.totalContentPages,
    totalUpdated: report.totalUpdated,
    totalWouldUpdate: report.totalWouldUpdate,
    outputDir: OUT_DIR,
    errorResults: report.errorResults,
  });
  console.log(JSON.stringify({
    dryRun: report.dryRun,
    okCount: report.okCount,
    errorCount: report.errorCount,
    targetWorksheetCount: report.targetWorksheetCount,
    totalContentPages: report.totalContentPages,
    totalUpdated: report.totalUpdated,
    totalWouldUpdate: report.totalWouldUpdate,
    outputDir: OUT_DIR,
  }, null, 2));

  if (report.errorCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("modernize-safrut5781-worksheet-content-pages failed:");
  console.error(error);
  process.exitCode = 1;
});
