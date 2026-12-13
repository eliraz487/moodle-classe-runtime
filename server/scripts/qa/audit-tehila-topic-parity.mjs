import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import dotenv from "dotenv";
import { request } from "playwright";
import { JSDOM } from "jsdom";

dotenv.config({ path: path.resolve(".env"), quiet: true });
dotenv.config({ path: path.resolve("..", "..", "New folder", "server", ".env"), quiet: true });

const ORIGIN = "https://artzi.lms.education.gov.il";
const COURSE_ID = process.env.COURSE_ID ?? "16829";
const ORIGINAL_SECTION_ID = process.env.ORIGINAL_SECTION_ID ?? "216310";
const COPY_SECTION_ID = process.env.COPY_SECTION_ID ?? "216410";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/audit-tehila-topic-parity-2026-06-01",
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

function normalizeWhitespace(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeComparableText(value) {
  return normalizeWhitespace(value)
    .replace(/sectionid=\d+/giu, "sectionid=#")
    .replace(/(?:\?|&)(?:id|cmid|update|chapterid|attempt|slot|questionid)=\d+/giu, "$1#=#")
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

function hash(value) {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}

function htmlToText(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;
  document.querySelectorAll("script, style, noscript, svg").forEach((node) => node.remove());
  document.querySelectorAll(".accesshide, .sr-only").forEach((node) => node.remove());
  return normalizeWhitespace(document.body.textContent ?? "");
}

function normalizeHtmlForHash(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;
  document.querySelectorAll("script, style, noscript, svg").forEach((node) => node.remove());
  document.querySelectorAll(".accesshide, .sr-only").forEach((node) => node.remove());
  document.querySelectorAll("*").forEach((node) => {
    for (const attr of Array.from(node.attributes)) {
      if (/^on/iu.test(attr.name) || attr.name === "id" || attr.name.startsWith("data-")) {
        node.removeAttribute(attr.name);
      }
      if (attr.name === "href" || attr.name === "src" || attr.name === "action") {
        node.setAttribute(attr.name, normalizeUrl(attr.value));
      }
    }
  });
  return normalizeComparableText(document.body.innerHTML);
}

function normalizeUrl(value) {
  try {
    const parsed = new URL(value, ORIGIN);
    for (const key of ["id", "cmid", "update", "chapterid", "attempt", "sesskey", "sectionid"]) {
      if (parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, "#");
      }
    }
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return normalizeComparableText(value);
  }
}

function extractLinksAndImages(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;
  return {
    images: Array.from(document.querySelectorAll("img[src]"))
      .map((node) => normalizeUrl(node.getAttribute("src") ?? ""))
      .filter(Boolean)
      .sort(),
    links: Array.from(document.querySelectorAll("a[href], iframe[src]"))
      .map((node) => normalizeUrl(node.getAttribute("href") ?? node.getAttribute("src") ?? ""))
      .filter(Boolean)
      .sort(),
  };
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
  const nodes = Array.from(
    section.querySelectorAll("li.activity-wrapper[id^='module-'], li[id^='module-'].activity"),
  );

  return nodes
    .map((node, index) => {
      const className = node.className ?? "";
      const modType = className.match(/\bmodtype_([^\s]+)/u)?.[1] ?? "";
      const cmid = node.getAttribute("data-id") || node.id.replace(/^module-/u, "");
      const activityCard = node.querySelector("[data-activityname]");
      const rawName =
        activityCard?.getAttribute("data-activityname")
        || removeAccesshideText(node.querySelector(".instancename") ?? node.querySelector(".activityname") ?? node)
        || "";
      const anchor = node.querySelector("a[href*='/mod/']");
      const altContent = node.querySelector(".activity-altcontent")?.innerHTML ?? "";
      return {
        cmid,
        comparableName: normalizeComparableName(rawName),
        index: index + 1,
        modType,
        name: normalizeWhitespace(rawName),
        orderKey: `${modType}|${normalizeComparableName(rawName)}`,
        topicHtml: altContent,
        viewUrl: anchor ? new URL(anchor.getAttribute("href"), ORIGIN).toString() : "",
      };
    })
    .filter((activity) => activity.cmid && activity.modType && activity.name);
}

async function fetchPage(context, url, fileName) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: 120_000,
  });
  const body = await response.text();
  writeText(path.join(OUT_DIR, "html", fileName), body);
  if (!response.ok()) {
    throw new Error(`HTTP ${response.status()} for ${url}`);
  }
  if (/name="SAMLResponse"|lgn\.edu\.gov\.il\/nidp/iu.test(body)) {
    throw new Error(`Moodle session is not authenticated for ${url}`);
  }
  return body;
}

function extractMainHtml(html) {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const main =
    document.querySelector("#region-main")
    ?? document.querySelector("[role='main']")
    ?? document.body;
  main.querySelectorAll(
    "nav, header, footer, script, style, .breadcrumb, .secondary-navigation, .tertiary-navigation, .activity-navigation, .modified, .completion-info",
  ).forEach((node) => node.remove());
  return main.innerHTML;
}

function extractFormContent(html) {
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const fields = [];
  const wantedNamePattern =
    /(?:^name$|intro|content|summary|option|answer|subject|message|question|title|description|text|html|completion)/iu;
  document.querySelectorAll("input, textarea, select").forEach((node) => {
    const name = node.getAttribute("name") ?? node.getAttribute("id") ?? "";
    const type = node.getAttribute("type") ?? node.tagName.toLowerCase();
    if (["hidden", "submit", "button", "checkbox", "radio", "file"].includes(type)) {
      return;
    }
    if (!wantedNamePattern.test(name)) {
      return;
    }

    let value = "";
    if (node.tagName.toLowerCase() === "select") {
      value = Array.from(node.querySelectorAll("option"))
        .filter((option) => option.hasAttribute("selected"))
        .map((option) => option.textContent ?? option.getAttribute("value") ?? "")
        .join(" ");
    } else {
      value = node.getAttribute("value") ?? node.textContent ?? "";
    }
    const normalizedValue = normalizeWhitespace(value);
    if (normalizedValue) {
      fields.push(`${name}: ${normalizedValue}`);
    }
  });

  return fields.join("\n");
}

async function extractBookContent(context, activity) {
  const firstHtml = await fetchPage(context, activity.viewUrl, `book-${activity.cmid}-view.html`);
  const dom = new JSDOM(firstHtml);
  const chapterLinks = Array.from(dom.window.document.querySelectorAll(".book_toc a[href*='chapterid=']"))
    .map((anchor) => new URL(anchor.getAttribute("href"), activity.viewUrl).toString());
  const urls = chapterLinks.length ? chapterLinks : [activity.viewUrl];
  const chapters = [];

  for (const [index, url] of urls.entries()) {
    const html = index === 0 && url === activity.viewUrl
      ? firstHtml
      : await fetchPage(context, url, `book-${activity.cmid}-chapter-${index + 1}.html`);
    chapters.push(extractMainHtml(html));
  }

  return chapters.join("\n");
}

async function extractActivityContent(context, activity) {
  if (activity.modType === "label") {
    return {
      html: activity.topicHtml,
      source: "topic-label",
    };
  }

  if (activity.modType === "book") {
    return {
      html: await extractBookContent(context, activity),
      source: "book-view",
    };
  }

  if (activity.modType === "moeworksheets") {
    const editUrl = `${ORIGIN}/mod/moeworksheets/edit.php?cmid=${encodeURIComponent(activity.cmid)}`;
    const html = await fetchPage(context, editUrl, `worksheet-${activity.cmid}-edit.html`);
    return {
      html: extractMainHtml(html),
      source: "worksheet-edit",
    };
  }

  const settingsUrl = `${ORIGIN}/course/modedit.php?update=${encodeURIComponent(activity.cmid)}&return=1`;
  const html = await fetchPage(context, settingsUrl, `module-${activity.cmid}-${activity.modType}-settings.html`);
  const formContent = extractFormContent(html);
  return {
    html: formContent || extractMainHtml(html),
    source: "module-settings",
  };
}

function summarizeContent(activity, content) {
  const normalizedHtml = normalizeHtmlForHash(content.html);
  const text = normalizeComparableText(htmlToText(content.html || content.htmlText || ""));
  const assets = extractLinksAndImages(content.html);
  const canonical = [
    `source=${content.source}`,
    `text=${text}`,
    `html=${normalizedHtml}`,
    `links=${assets.links.join("|")}`,
    `images=${assets.images.join("|")}`,
  ].join("\n");
  return {
    cmid: activity.cmid,
    contentHash: hash(canonical),
    imageCount: assets.images.length,
    images: assets.images,
    linkCount: assets.links.length,
    links: assets.links,
    source: content.source,
    textHash: hash(text),
    textLength: text.length,
    textSample: text.slice(0, 450),
  };
}

function pairActivities(originalActivities, copyActivities) {
  const copyByKey = new Map();
  for (const activity of copyActivities) {
    const values = copyByKey.get(activity.orderKey) ?? [];
    values.push(activity);
    copyByKey.set(activity.orderKey, values);
  }

  return originalActivities.map((original) => {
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

async function main() {
  ensureDirectory(OUT_DIR);
  const storageState = fs.existsSync(STORAGE_STATE_PATH)
    ? JSON.parse(fs.readFileSync(STORAGE_STATE_PATH, "utf8"))
    : undefined;
  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState,
  });

  try {
    const originalTopicUrl = `${ORIGIN}/course/view.php?id=${encodeURIComponent(COURSE_ID)}&sectionid=${encodeURIComponent(ORIGINAL_SECTION_ID)}`;
    const copyTopicUrl = `${ORIGIN}/course/view.php?id=${encodeURIComponent(COURSE_ID)}&sectionid=${encodeURIComponent(COPY_SECTION_ID)}`;
    const originalTopicHtml = await fetchPage(context, originalTopicUrl, "original-topic.html");
    const copyTopicHtml = await fetchPage(context, copyTopicUrl, "copy-topic.html");
    const originalActivities = extractTopicActivities(originalTopicHtml, ORIGINAL_SECTION_ID);
    const copyActivities = extractTopicActivities(copyTopicHtml, COPY_SECTION_ID);
    writeJson(path.join(OUT_DIR, "original-activities.json"), originalActivities);
    writeJson(path.join(OUT_DIR, "copy-activities.json"), copyActivities);

    const originalKeys = originalActivities.map((activity) => activity.orderKey);
    const copyKeys = copyActivities.map((activity) => activity.orderKey);
    const missingInCopy = originalKeys.filter((key) => !copyKeys.includes(key));
    const extraInCopy = copyKeys.filter((key) => !originalKeys.includes(key));
    const orderMismatches = [];
    const maxLength = Math.max(originalActivities.length, copyActivities.length);
    for (let index = 0; index < maxLength; index += 1) {
      const original = originalActivities[index] ?? null;
      const copy = copyActivities[index] ?? null;
      if (original?.orderKey !== copy?.orderKey) {
        orderMismatches.push({
          index: index + 1,
          original: original
            ? { cmid: original.cmid, modType: original.modType, name: original.name }
            : null,
          copy: copy ? { cmid: copy.cmid, modType: copy.modType, name: copy.name } : null,
        });
      }
    }

    const contentComparisons = [];
    const pairs = pairActivities(originalActivities, copyActivities);
    for (const [index, pair] of pairs.entries()) {
      if (!pair.copy) {
        continue;
      }
      console.log(`[content] ${index + 1}/${pairs.length} ${pair.original.modType} ${pair.original.name}`);
      try {
        const [originalContent, copyContent] = await Promise.all([
          extractActivityContent(context, pair.original),
          extractActivityContent(context, pair.copy),
        ]);
        const originalSummary = summarizeContent(pair.original, originalContent);
        const copySummary = summarizeContent(pair.copy, copyContent);
        contentComparisons.push({
          contentMatches: originalSummary.contentHash === copySummary.contentHash,
          copy: {
            cmid: pair.copy.cmid,
            name: pair.copy.name,
            ...copySummary,
          },
          original: {
            cmid: pair.original.cmid,
            name: pair.original.name,
            ...originalSummary,
          },
          orderKey: pair.original.orderKey,
          textMatches: originalSummary.textHash === copySummary.textHash,
        });
      } catch (error) {
        contentComparisons.push({
          copy: pair.copy ? { cmid: pair.copy.cmid, name: pair.copy.name } : null,
          error: String(error instanceof Error ? error.message : error),
          original: { cmid: pair.original.cmid, name: pair.original.name },
          orderKey: pair.original.orderKey,
        });
      }
      writeJson(path.join(OUT_DIR, "content-comparisons.partial.json"), contentComparisons);
    }

    const contentMismatches = contentComparisons
      .filter((item) => item.error || !item.contentMatches || !item.textMatches)
      .map((item) => ({
        copy: item.copy,
        error: item.error ?? null,
        original: item.original,
        orderKey: item.orderKey,
        contentMatches: item.contentMatches ?? false,
        textMatches: item.textMatches ?? false,
      }));

    const byType = (activities) =>
      activities.reduce((acc, activity) => {
        acc[activity.modType] = (acc[activity.modType] ?? 0) + 1;
        return acc;
      }, {});

    const summary = {
      activityOrderMatches: orderMismatches.length === 0,
      contentComparisonCount: contentComparisons.length,
      contentMismatchCount: contentMismatches.length,
      copy: {
        activityCount: copyActivities.length,
        byType: byType(copyActivities),
        sectionId: COPY_SECTION_ID,
      },
      extraInCopy,
      generatedAt: new Date().toISOString(),
      missingInCopy,
      orderMismatchCount: orderMismatches.length,
      orderMismatches,
      original: {
        activityCount: originalActivities.length,
        byType: byType(originalActivities),
        sectionId: ORIGINAL_SECTION_ID,
      },
      sequenceMatchesBySet: missingInCopy.length === 0 && extraInCopy.length === 0,
    };

    writeJson(path.join(OUT_DIR, "content-comparisons.json"), contentComparisons);
    writeJson(path.join(OUT_DIR, "content-mismatches.json"), contentMismatches);
    writeJson(path.join(OUT_DIR, "summary.json"), summary);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await context.dispose();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
