import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import dotenv from "dotenv";
import { request } from "playwright";
import { JSDOM } from "jsdom";

dotenv.config({ path: path.resolve("server", ".env"), quiet: true });
dotenv.config({ path: path.resolve(".env"), quiet: true });

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = process.env.COURSE_ID ?? "16829";
const ORIGINAL_SECTION_ID = process.env.ORIGINAL_SECTION_ID ?? "216310";
const COPY_SECTION_ID = process.env.COPY_SECTION_ID ?? "216419";
const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/u, "");
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH
    ?? (fs.existsSync("server/output/qa/live/moodle-storage-state.json")
      ? "server/output/qa/live/moodle-storage-state.json"
      : "output/qa/live/moodle-storage-state.json"),
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR
    ?? "server/output/qa/live/audit-tehila-worksheet-deep-content-2026-06-02",
);
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.REQUEST_TIMEOUT_MS ?? "180000", 10) || 180_000,
);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function writeJson(filePath, value) {
  writeText(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function hash(value) {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}

function normalizeWhitespace(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeUrl(value) {
  try {
    const parsed = new URL(value, ORIGIN);
    for (const key of [
      "id",
      "cmid",
      "update",
      "chapterid",
      "attempt",
      "slot",
      "questionid",
      "sectionid",
      "sesskey",
      "contentid",
      "category",
      "courseid",
    ]) {
      if (parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, "#");
      }
    }
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return normalizeComparableText(value);
  }
}

function normalizeComparableText(value) {
  return normalizeWhitespace(value)
    .replace(/sectionid=\d+/giu, "sectionid=#")
    .replace(/(?:\?|&)(?:id|cmid|update|chapterid|attempt|slot|questionid|contentid|category|courseid)=\d+/giu, "$1#=#")
    .replace(/\b\d{5,}\b/gu, "#")
    .replace(/[A-Za-z0-9_-]{24,}/gu, "#")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeComparableName(value) {
  return normalizeComparableText(value)
    .replace(/\s*(?:דפי עבודה|ספר|תוכן אינטראקטיבי H5P)\s*$/u, "")
    .trim();
}

function normalizeHtmlForCompare(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;
  document.querySelectorAll("script, style, noscript, svg").forEach((node) => node.remove());
  document.querySelectorAll(".accesshide, .sr-only").forEach((node) => node.remove());
  document.querySelectorAll("*").forEach((node) => {
    for (const attr of Array.from(node.attributes)) {
      if (/^on/iu.test(attr.name) || attr.name === "id" || attr.name.startsWith("data-")) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (["href", "src", "action"].includes(attr.name)) {
        node.setAttribute(attr.name, normalizeUrl(attr.value));
      }
    }
  });

  return normalizeComparableText(document.body.innerHTML);
}

function htmlToComparableText(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;
  document.querySelectorAll("script, style, noscript, svg").forEach((node) => node.remove());
  document.querySelectorAll(".accesshide, .sr-only").forEach((node) => node.remove());
  return normalizeComparableText(document.body.textContent ?? "");
}

function compactHtmlContent(html) {
  const normalizedHtml = normalizeHtmlForCompare(html);
  const text = htmlToComparableText(html);
  return {
    htmlHash: hash(normalizedHtml),
    htmlLength: normalizedHtml.length,
    textHash: hash(text),
    textLength: text.length,
    textSample: text.slice(0, 300),
  };
}

function isLoginPageHtml(html) {
  return /name=["']SAMLResponse["']|lgn\.edu\.gov\.il\/nidp|id=["']userName["']|EduCombinedAuthUidPwd/iu.test(
    html,
  );
}

function storageCookieHeader(storageStatePath, origin) {
  const storage = JSON.parse(fs.readFileSync(storageStatePath, "utf8"));
  const hostname = new URL(origin).hostname;
  const cookies = Array.isArray(storage.cookies) ? storage.cookies : [];
  const matchingCookies = cookies.filter((cookie) => {
    const domain = String(cookie.domain ?? "").replace(/^\./u, "");
    return hostname === domain || hostname.endsWith(`.${domain}`);
  });
  if (matchingCookies.length === 0) {
    throw new Error(`No Moodle cookies found in ${storageStatePath}`);
  }
  return matchingCookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

async function fetchPage(context, url, artifactName) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  if (artifactName) {
    writeText(path.join(OUT_DIR, "html", artifactName), body);
  }
  if (!response.ok()) {
    throw new Error(`HTTP ${response.status()} for ${url}: ${body.slice(0, 500)}`);
  }
  if (isLoginPageHtml(body)) {
    throw new Error(`Moodle session is not authenticated for ${url}`);
  }
  return { body, url: response.url() };
}

function removeAccesshideText(node) {
  const clone = node.cloneNode(true);
  clone.querySelectorAll(".accesshide, .sr-only").forEach((child) => child.remove());
  return normalizeWhitespace(clone.textContent ?? "");
}

function extractTopicActivities(html, sectionId) {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const section =
    document.querySelector(`[data-for="section"][data-id="${sectionId}"]`)
    ?? document.querySelector(`.sectionid-${sectionId}`)
    ?? document;
  return Array.from(
    section.querySelectorAll("li.activity-wrapper[id^='module-'], li[id^='module-'].activity"),
  )
    .map((node, index) => {
      const className = node.className ?? "";
      const modType = className.match(/\bmodtype_([^\s]+)/u)?.[1] ?? "";
      const cmid = node.getAttribute("data-id") || node.id.replace(/^module-/u, "");
      const activityCard = node.querySelector("[data-activityname]");
      const rawName =
        activityCard?.getAttribute("data-activityname")
        || removeAccesshideText(
          node.querySelector(".instancename") ?? node.querySelector(".activityname") ?? node,
        )
        || "";
      const anchor = node.querySelector("a[href*='/mod/']");
      return {
        cmid,
        comparableName: normalizeComparableName(rawName),
        index: index + 1,
        modType,
        name: normalizeWhitespace(rawName),
        orderKey: `${modType}|${normalizeComparableName(rawName)}`,
        viewUrl: anchor ? new URL(anchor.getAttribute("href"), ORIGIN).toString() : "",
      };
    })
    .filter((activity) => activity.cmid && activity.modType && activity.name);
}

function pairWorksheets(originalActivities, copyActivities) {
  const copyWorksheets = copyActivities.filter((activity) => activity.modType === "moeworksheets");
  const copyByKey = new Map();
  for (const copy of copyWorksheets) {
    const current = copyByKey.get(copy.orderKey) ?? [];
    current.push(copy);
    copyByKey.set(copy.orderKey, current);
  }

  return originalActivities
    .filter((activity) => activity.modType === "moeworksheets")
    .map((original) => {
      const matches = copyByKey.get(original.orderKey) ?? [];
      const copy = matches.shift() ?? null;
      if (matches.length > 0) {
        copyByKey.set(original.orderKey, matches);
      } else {
        copyByKey.delete(original.orderKey);
      }
      return { copy, original };
    });
}

function extractSlots(editHtml, pageUrl) {
  const dom = new JSDOM(editHtml, { url: pageUrl });
  const { document } = dom.window;
  return Array.from(document.querySelectorAll(".slot"))
    .map((slot, index) => {
      const editLink = slot.querySelector("a[href*='/question/bank/editquestion/question.php']");
      if (!editLink) {
        return null;
      }
      const classes = Array.from(slot.classList);
      const questionName =
        normalizeWhitespace(slot.querySelector(".questionname")?.textContent ?? "")
        || normalizeWhitespace(slot.querySelector(".activityinstance")?.textContent ?? "");
      const pageNode = slot.closest("li.page, .page");
      const pageText = pageNode ? normalizeWhitespace(pageNode.textContent ?? "") : "";
      const pageMatch = pageText.match(/(?:עמוד|Page)\s*(\d+)/iu);
      return {
        editUrl: new URL(editLink.getAttribute("href"), pageUrl).toString(),
        order: index + 1,
        pageNumber: pageMatch ? Number.parseInt(pageMatch[1], 10) : null,
        questionName,
        qtype: classes.find((name) => name.startsWith("qtype_"))?.replace(/^qtype_/u, "") ?? "",
      };
    })
    .filter(Boolean);
}

function extractFormFields(form) {
  const fields = {};
  for (const element of Array.from(form.elements ?? [])) {
    if (!["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName)) {
      continue;
    }
    const name = element.getAttribute("name")?.trim() ?? "";
    if (!name || element.hasAttribute("disabled")) {
      continue;
    }
    const type = (element.getAttribute("type") ?? "").toLowerCase();
    if (["hidden", "submit", "button", "file", "reset", "checkbox", "radio"].includes(type)) {
      continue;
    }
    const shouldKeep =
      name === "questiontext[text]"
      || name === "responsetemplate[text]"
      || name === "responsetemplate"
      || name === "generalfeedback[text]"
      || /^answer\[\d+\]\[text\]$/u.test(name)
      || /^subquestions\[\d+\]\[text\]$/u.test(name)
      || /^subanswers\[\d+\]$/u.test(name)
      || /^hint\[\d+\]$/u.test(name);
    if (!shouldKeep) {
      continue;
    }
    fields[name] = element.value ?? element.textContent ?? "";
  }
  return fields;
}

async function loadQuestionDetails(context, slot, artifactPrefix) {
  const questionPage = await fetchPage(context, slot.editUrl, `${artifactPrefix}-slot-${slot.order}.html`);
  const dom = new JSDOM(questionPage.body, { url: questionPage.url });
  const form =
    dom.window.document.querySelector("form#questionform")
    ?? dom.window.document.querySelector("form.mform")
    ?? dom.window.document.querySelector("form");
  if (!form) {
    throw new Error(`Could not locate question form for ${slot.editUrl}`);
  }

  const fields = extractFormFields(form);
  const fieldSummaries = Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [name, compactHtmlContent(value)]),
  );
  const canonical = Object.entries(fields)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}=${normalizeHtmlForCompare(value)}`)
    .join("\n");
  const textCanonical = Object.entries(fields)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => `${name}=${htmlToComparableText(value)}`)
    .join("\n");

  return {
    ...slot,
    canonicalHash: hash(canonical),
    fieldCount: Object.keys(fields).length,
    fields: fieldSummaries,
    textHash: hash(textCanonical),
    textSample: textCanonical.slice(0, 450),
  };
}

function selectedContentIdFromConnectHtml(html) {
  const dom = new JSDOM(html);
  const select = dom.window.document.querySelector("select[name='contents'], select[name='contentid']");
  const value = Number.parseInt(select?.value ?? "0", 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function pageNumbersFromEditHtml(editHtml, pageUrl) {
  const dom = new JSDOM(editHtml, { url: pageUrl });
  const values = Array.from(
    dom.window.document.querySelectorAll("a[href*='connect.php'][href*='page=']"),
  )
    .map((link) => {
      try {
        const parsed = new URL(link.getAttribute("href") ?? "", pageUrl);
        return Number.parseInt(parsed.searchParams.get("page") ?? "", 10);
      } catch {
        return null;
      }
    })
    .filter((value) => Number.isInteger(value) && value > 0);
  return Array.from(new Set(values)).sort((left, right) => left - right);
}

async function listContentPages(worksheetUrl, cookieHeader) {
  const response = await fetch(`${API_BASE}/render/moodle-worksheet-content-pages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worksheetUrl, cookieHeader }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Content page list failed ${response.status}: ${body.slice(0, 500)}`);
  }
  return body.trim() ? JSON.parse(body) : null;
}

async function loadWorksheetState(context, activity, side, cookieHeader) {
  const editUrl = `${ORIGIN}/mod/moeworksheets/edit.php?cmid=${encodeURIComponent(activity.cmid)}`;
  const editPage = await fetchPage(context, editUrl, `${side}-worksheet-${activity.cmid}-edit.html`);
  const slots = extractSlots(editPage.body, editPage.url);
  const questions = [];
  for (const slot of slots) {
    questions.push(await loadQuestionDetails(context, slot, `${side}-worksheet-${activity.cmid}`));
  }

  const worksheetUrl = `${ORIGIN}/mod/moeworksheets/view.php?id=${encodeURIComponent(activity.cmid)}`;
  const contentList = await listContentPages(worksheetUrl, cookieHeader);
  const contentPages = Array.isArray(contentList?.contentPages) ? contentList.contentPages : [];
  const contentById = new Map(
    contentPages.map((contentPage) => [Number(contentPage.contentId), contentPage]),
  );
  const pageNumbers = pageNumbersFromEditHtml(editPage.body, editPage.url);
  const pageSelections = [];
  for (const pageNumber of pageNumbers) {
    const connectUrl = `${ORIGIN}/mod/moeworksheets/connect.php?cmid=${encodeURIComponent(activity.cmid)}&page=${encodeURIComponent(pageNumber)}`;
    const connectPage = await fetchPage(
      context,
      connectUrl,
      `${side}-worksheet-${activity.cmid}-connect-page-${pageNumber}.html`,
    );
    const selectedContentId = selectedContentIdFromConnectHtml(connectPage.body);
    const selectedContent = selectedContentId ? contentById.get(selectedContentId) ?? null : null;
    pageSelections.push({
      content: selectedContent ? compactHtmlContent(selectedContent.contentHtml ?? "") : null,
      pageNumber,
      selectedContentId,
      selectedContentName: selectedContent?.contentName ?? "",
    });
  }

  return {
    activity,
    contentPages: contentPages.map((contentPage) => ({
      contentId: contentPage.contentId ?? null,
      contentName: normalizeWhitespace(contentPage.contentName ?? ""),
      order: contentPage.order ?? null,
      ...compactHtmlContent(contentPage.contentHtml ?? ""),
    })),
    pageSelections,
    questions,
  };
}

function compareQuestionStates(originalQuestions, copyQuestions) {
  const comparisons = [];
  const max = Math.max(originalQuestions.length, copyQuestions.length);
  for (let index = 0; index < max; index += 1) {
    const original = originalQuestions[index] ?? null;
    const copy = copyQuestions[index] ?? null;
    comparisons.push({
      canonicalMatches: Boolean(original && copy && original.canonicalHash === copy.canonicalHash),
      copy,
      nameMatches: Boolean(original && copy && normalizeComparableName(original.questionName) === normalizeComparableName(copy.questionName)),
      original,
      order: index + 1,
      qtypeMatches: Boolean(original && copy && original.qtype === copy.qtype),
      textMatches: Boolean(original && copy && original.textHash === copy.textHash),
    });
  }
  return comparisons;
}

function compareContentPageSets(originalPages, copyPages) {
  const originalSet = originalPages.map((page) => `${page.textHash}:${page.htmlHash}`).sort();
  const copySet = copyPages.map((page) => `${page.textHash}:${page.htmlHash}`).sort();
  return {
    countMatches: originalPages.length === copyPages.length,
    hashSetMatches:
      originalSet.length === copySet.length
      && originalSet.every((value, index) => value === copySet[index]),
    originalCount: originalPages.length,
    copyCount: copyPages.length,
  };
}

function comparePageSelections(originalSelections, copySelections) {
  const originalByPage = new Map(originalSelections.map((item) => [item.pageNumber, item]));
  const copyByPage = new Map(copySelections.map((item) => [item.pageNumber, item]));
  const pages = Array.from(new Set([...originalByPage.keys(), ...copyByPage.keys()]))
    .sort((left, right) => left - right);
  return pages.map((pageNumber) => {
    const original = originalByPage.get(pageNumber) ?? null;
    const copy = copyByPage.get(pageNumber) ?? null;
    const originalContent = original?.content ?? null;
    const copyContent = copy?.content ?? null;
    return {
      contentMatches: Boolean(
        originalContent
        && copyContent
        && originalContent.htmlHash === copyContent.htmlHash
        && originalContent.textHash === copyContent.textHash,
      ) || (!originalContent && !copyContent),
      copy,
      original,
      pageNumber,
      selectedPresenceMatches: Boolean(original?.selectedContentId) === Boolean(copy?.selectedContentId),
    };
  });
}

async function main() {
  ensureDirectory(OUT_DIR);
  const storageState = fs.existsSync(STORAGE_STATE_PATH)
    ? JSON.parse(fs.readFileSync(STORAGE_STATE_PATH, "utf8"))
    : undefined;
  const cookieHeader = storageCookieHeader(STORAGE_STATE_PATH, ORIGIN);
  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState,
  });

  try {
    const originalTopicUrl = `${ORIGIN}/course/view.php?id=${encodeURIComponent(COURSE_ID)}&sectionid=${encodeURIComponent(ORIGINAL_SECTION_ID)}`;
    const copyTopicUrl = `${ORIGIN}/course/view.php?id=${encodeURIComponent(COURSE_ID)}&sectionid=${encodeURIComponent(COPY_SECTION_ID)}`;
    const [originalTopic, copyTopic] = await Promise.all([
      fetchPage(context, originalTopicUrl, "original-topic.html"),
      fetchPage(context, copyTopicUrl, "copy-topic.html"),
    ]);
    const originalActivities = extractTopicActivities(originalTopic.body, ORIGINAL_SECTION_ID);
    const copyActivities = extractTopicActivities(copyTopic.body, COPY_SECTION_ID);
    writeJson(path.join(OUT_DIR, "original-activities.json"), originalActivities);
    writeJson(path.join(OUT_DIR, "copy-activities.json"), copyActivities);

    const pairs = pairWorksheets(originalActivities, copyActivities);
    const worksheets = [];
    for (const [index, pair] of pairs.entries()) {
      if (!pair.copy) {
        worksheets.push({
          copy: null,
          error: "missing copy worksheet",
          original: pair.original,
        });
        continue;
      }
      console.log(`[worksheet] ${index + 1}/${pairs.length} ${pair.original.name}`);
      try {
        const [originalState, copyState] = await Promise.all([
          loadWorksheetState(context, pair.original, "original", cookieHeader),
          loadWorksheetState(context, pair.copy, "copy", cookieHeader),
        ]);
        const questionComparisons = compareQuestionStates(
          originalState.questions,
          copyState.questions,
        );
        const contentPageSet = compareContentPageSets(
          originalState.contentPages,
          copyState.contentPages,
        );
        const pageSelectionComparisons = comparePageSelections(
          originalState.pageSelections,
          copyState.pageSelections,
        );
        worksheets.push({
          contentPageSet,
          contentPagesMatch:
            contentPageSet.countMatches
            && contentPageSet.hashSetMatches
            && pageSelectionComparisons.every(
              (page) => page.contentMatches && page.selectedPresenceMatches,
            ),
          copy: {
            cmid: pair.copy.cmid,
            contentPageCount: copyState.contentPages.length,
            name: pair.copy.name,
            questionCount: copyState.questions.length,
          },
          error: null,
          original: {
            cmid: pair.original.cmid,
            contentPageCount: originalState.contentPages.length,
            name: pair.original.name,
            questionCount: originalState.questions.length,
          },
          pageSelectionComparisons,
          questionsMatch:
            originalState.questions.length === copyState.questions.length
            && questionComparisons.every(
              (item) => item.qtypeMatches && item.nameMatches && item.textMatches && item.canonicalMatches,
            ),
          questionComparisons,
        });
      } catch (error) {
        worksheets.push({
          copy: pair.copy,
          error: error instanceof Error ? error.message : String(error),
          original: pair.original,
        });
      }
      writeJson(path.join(OUT_DIR, "worksheets.partial.json"), worksheets);
    }

    const questionMismatches = worksheets.flatMap((worksheet) =>
      (worksheet.questionComparisons ?? [])
        .filter((item) => !item.qtypeMatches || !item.nameMatches || !item.textMatches || !item.canonicalMatches)
        .map((item) => ({
          copy: worksheet.copy,
          canonicalMatches: item.canonicalMatches,
          nameMatches: item.nameMatches,
          original: worksheet.original,
          order: item.order,
          qtypeMatches: item.qtypeMatches,
          textMatches: item.textMatches,
        })),
    );
    const contentMismatches = worksheets
      .filter((worksheet) => worksheet.error || !worksheet.contentPagesMatch)
      .map((worksheet) => ({
        contentPageSet: worksheet.contentPageSet ?? null,
        copy: worksheet.copy,
        error: worksheet.error,
        original: worksheet.original,
        pageSelectionMismatches: (worksheet.pageSelectionComparisons ?? [])
          .filter((page) => !page.contentMatches || !page.selectedPresenceMatches)
          .map((page) => ({
            contentMatches: page.contentMatches,
            copy: page.copy,
            original: page.original,
            pageNumber: page.pageNumber,
            selectedPresenceMatches: page.selectedPresenceMatches,
          })),
      }));
    const summary = {
      copySectionId: COPY_SECTION_ID,
      contentMismatchCount: contentMismatches.length,
      generatedAt: new Date().toISOString(),
      originalSectionId: ORIGINAL_SECTION_ID,
      questionMismatchCount: questionMismatches.length,
      worksheetCount: worksheets.length,
      worksheetErrorCount: worksheets.filter((worksheet) => worksheet.error).length,
      worksheetsWithContentMismatchCount: worksheets.filter((worksheet) => !worksheet.error && !worksheet.contentPagesMatch).length,
      worksheetsWithQuestionMismatchCount: worksheets.filter((worksheet) => !worksheet.error && !worksheet.questionsMatch).length,
    };

    writeJson(path.join(OUT_DIR, "summary.json"), summary);
    writeJson(path.join(OUT_DIR, "question-mismatches.json"), questionMismatches);
    writeJson(path.join(OUT_DIR, "content-mismatches.json"), contentMismatches);
    writeJson(path.join(OUT_DIR, "worksheets.json"), worksheets);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await context.dispose();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
