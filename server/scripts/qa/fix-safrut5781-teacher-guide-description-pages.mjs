import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { request } from "playwright";

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3005").replace(/\/+$/u, "");
const BASE_DIR = path.resolve(
  process.env.BASE_DIR ?? "output/qa/live/safrut5781-all-transfer-2026-06-03/batches",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/fix-safrut5781-teacher-guide-description-pages",
);
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const TARGETS = String(process.env.TARGETS ?? "")
  .split(/[;\n]+/u)
  .map((value) => value.trim())
  .filter(Boolean)
  .map((value) => {
    const [batch, unitId, lessonId] = value.split(":").map((part) => part.trim());
    return { batch, unitId, lessonId };
  });

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function cleanText(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;");
}

function parseSafrut5781UnitNameParts(unitName) {
  const normalized = cleanText(unitName);
  const [rawCategory, ...rest] = normalized.split(":");
  const workAndCreator = cleanText(rest.join(":") || normalized);
  const [rawWork] = workAndCreator.split("/");
  return {
    categoryName: cleanText(rest.length > 0 ? rawCategory : ""),
    workTitle: cleanText(rawWork || workAndCreator),
  };
}

function extractSafrut5781WorkTitle(unitName) {
  return parseSafrut5781UnitNameParts(unitName).workTitle;
}

function buildSafrut5781TeacherGuideTitle(unit) {
  const workTitle = extractSafrut5781WorkTitle(unit?.unitName ?? unit?.name);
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
          property !== "border" &&
          property !== "border-color" &&
          property !== "border-style" &&
          property !== "border-width" &&
          !/^border-(?:top|right|bottom|left)(?:-|$)/u.test(property)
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

  const parts = parseSafrut5781UnitNameParts(unit?.unitName ?? unit?.name ?? "");
  const rawCategoryName = parts.categoryName || extractSafrut5781WorkTitle(unit?.unitName ?? unit?.name ?? "");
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

function extractDescriptionHtmlFromModuleXml(moduleXml) {
  const dom = new JSDOM(String(moduleXml ?? ""), { contentType: "text/xml" });
  return Array.from(dom.window.document.querySelectorAll("quiz > question"))
    .filter((questionNode) => String(questionNode.getAttribute("type") ?? "").trim() === "description")
    .map((questionNode) => questionNode.querySelector("questiontext > text")?.textContent?.trim() ?? "")
    .filter(Boolean)
    .join("\n");
}

async function apiPost(endpoint, body) {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${endpoint}: ${text.slice(0, 1000)}`);
  }
  return JSON.parse(text);
}

function cmidFromUrl(url) {
  const parsed = new URL(url);
  return parsed.searchParams.get("id") ?? parsed.searchParams.get("cmid") ?? "";
}

function selectSection(doc, sectionId) {
  return doc.querySelector(`li.section[data-id="${sectionId}"]`) ??
    doc.querySelector(`li.section.sectionid-${sectionId}`) ??
    doc.querySelector(`[data-for="section"][data-id="${sectionId}"]`)?.closest("li.section") ??
    doc.querySelector(`[data-id="${sectionId}"]`)?.closest("li.section") ??
    doc;
}

function absoluteUrl(url, baseUrl) {
  return new URL(String(url).replaceAll("&amp;", "&"), baseUrl).toString();
}

function extractActivities(html, pageUrl, sectionId) {
  const doc = new JSDOM(html, { url: pageUrl }).window.document;
  const section = selectSection(doc, sectionId);
  return Array.from(section.querySelectorAll("li[id^='module-']")).map((li) => ({
    cmid: li.id.replace(/^module-/, ""),
    name: cleanText(
      li.querySelector("[data-activityname]")?.getAttribute("data-activityname") ??
      li.querySelector(".instancename")?.textContent ?? "",
    ),
  }));
}

function findMoveCopyLink(html, pageUrl, sectionId, cmid) {
  const doc = new JSDOM(html, { url: pageUrl }).window.document;
  const section = selectSection(doc, sectionId);
  const li = section.querySelector(`#module-${cmid}`);
  const href = li?.querySelector(`a.editing_movecm[href*='copy=${cmid}'], a[href*='copy=${cmid}']`)
    ?.getAttribute("href");
  return href ? absoluteUrl(href, pageUrl) : "";
}

function findMoveHereBefore(html, pageUrl, sectionId, beforeCmid) {
  const doc = new JSDOM(html, { url: pageUrl }).window.document;
  const section = selectSection(doc, sectionId);
  const scopedHtml = section.outerHTML ?? html;
  const marker = `id="module-${beforeCmid}"`;
  const targetIndex = scopedHtml.indexOf(marker);
  if (targetIndex < 0) {
    throw new Error(`Could not find target cmid ${beforeCmid}`);
  }
  const beforeSlice = scopedHtml.slice(Math.max(0, targetIndex - 40_000), targetIndex);
  const links = Array.from(beforeSlice.matchAll(/href="([^"]*(?:movehere|moveto=)[^"]*)"/giu));
  const last = links.at(-1)?.[1];
  if (!last) {
    throw new Error(`Could not find movehere before ${beforeCmid}`);
  }
  return absoluteUrl(last, pageUrl);
}

async function ensureEditMode(context, topicUrl) {
  const page = await context.get(topicUrl);
  const html = await page.text();
  const doc = new JSDOM(html, { url: page.url() }).window.document;
  const input = doc.querySelector("input[name='setmode']");
  if (input?.hasAttribute("checked")) {
    return;
  }
  const form = input?.closest("form");
  if (!form) {
    return;
  }
  const fields = {};
  for (const element of Array.from(form.querySelectorAll("input[name]"))) {
    const name = element.getAttribute("name");
    fields[name] = name === "setmode" ? "1" : (element.getAttribute("value") ?? "");
  }
  await context.post(absoluteUrl(form.getAttribute("action") ?? page.url(), page.url()), {
    form: fields,
    failOnStatusCode: false,
  });
}

async function moveCmidBefore(context, topicUrl, sectionId, cmid, beforeCmid) {
  await ensureEditMode(context, topicUrl);
  const initialResponse = await context.get(`${topicUrl}&notifyeditingon=1`);
  const initial = await initialResponse.text();
  const activities = extractActivities(initial, initialResponse.url(), sectionId);
  const currentIndex = activities.findIndex((activity) => activity.cmid === cmid);
  const targetIndex = activities.findIndex((activity) => activity.cmid === beforeCmid);
  if (currentIndex >= 0 && targetIndex === currentIndex + 1) {
    return { cmid, beforeCmid, skipped: true };
  }

  const copyLink = findMoveCopyLink(initial, initialResponse.url(), sectionId, cmid);
  if (!copyLink) {
    throw new Error(`Could not find move link for ${cmid}`);
  }
  await context.get(copyLink);
  const movePageResponse = await context.get(`${topicUrl}&notifyeditingon=1`);
  const movePage = await movePageResponse.text();
  const moveHereLink = findMoveHereBefore(movePage, movePageResponse.url(), sectionId, beforeCmid);
  await context.get(moveHereLink);
  return { cmid, beforeCmid, moved: true };
}

function loadTarget(target) {
  const reportPath = path.join(BASE_DIR, target.batch, "batch-report.json");
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  const unit = report.units.find((candidate) => String(candidate.unitId) === String(target.unitId));
  if (!unit) {
    throw new Error(`Missing unit ${target.unitId} in ${reportPath}`);
  }
  const lesson = unit.lessons.find((candidate) => String(candidate.lessonId) === String(target.lessonId));
  if (!lesson) {
    throw new Error(`Missing lesson ${target.lessonId} in ${reportPath}`);
  }
  return { reportPath, unit, lesson };
}

async function main() {
  ensureDirectory(OUT_DIR);
  if (TARGETS.length === 0) {
    throw new Error("Set TARGETS=batch:unitId:lessonId[;...]");
  }

  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });
  const results = [];

  try {
    for (const target of TARGETS) {
      const loaded = loadTarget(target);
      const { unit, lesson } = loaded;
      const moduleXml = fs.readFileSync(path.join(lesson.renderArtifactDir, "module.xml"), "utf8");
      const descriptionHtml = extractDescriptionHtmlFromModuleXml(moduleXml);
      if (!cleanText(descriptionHtml)) {
        throw new Error(`No description HTML found for ${target.batch}:${target.unitId}:${target.lessonId}`);
      }

      const resolvedTopic = await apiPost("/render/moodle-topic/resolve", {
        topicUrl: unit.topic.createdTopicUrl,
      });
      const pageName = buildSafrut5781TeacherGuideTitle(unit);
      const pageContentHtml = buildSafrut5781TeacherGuideHtml(descriptionHtml, unit);
      const pageResult = await apiPost("/render/moodle-page-content", {
        pageUrl: resolvedTopic.pageCreateUrl,
        pageName,
        pageContentHtml,
      });
      const createdUrl = pageResult.createdPageUrl ?? pageResult.pageUrl ?? "";
      const cmid = cmidFromUrl(createdUrl);

      let moveResult = null;
      if (cmid) {
        const topicPage = await context.get(`${resolvedTopic.topicUrl}&notifyeditingon=1`);
        const topicHtml = await topicPage.text();
        const firstActivity = extractActivities(
          topicHtml,
          topicPage.url(),
          resolvedTopic.topicSectionId,
        ).find((activity) => activity.cmid !== cmid);
        if (firstActivity?.cmid) {
          moveResult = await moveCmidBefore(
            context,
            resolvedTopic.topicUrl,
            resolvedTopic.topicSectionId,
            cmid,
            firstActivity.cmid,
          );
        }
      }

      results.push({
        ...target,
        cmid,
        pageName,
        pageUrl: createdUrl,
        moveResult,
        reportPath: loaded.reportPath,
      });
      fs.writeFileSync(path.join(OUT_DIR, "progress.json"), JSON.stringify(results, null, 2), "utf8");
    }
  } finally {
    await context.dispose();
  }

  fs.writeFileSync(path.join(OUT_DIR, "summary.json"), JSON.stringify(results, null, 2), "utf8");
  console.log(JSON.stringify(results, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
