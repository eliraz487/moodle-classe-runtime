import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const DATASET_ID = "classe-live";
const UNIT_ID = "250531";
const TOPIC_URL = (
  process.env.MOODLE_INENI_TOPIC_URL
  ?? "https://artzi.lms.education.gov.il/course/view.php?id=16789&sectionid=216021"
).trim();
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_INENI_OUTPUT_DIR
  ?? "output/qa/live/cluster-b-ineni-bernshtain-214592",
);
const CREATE_LABELS =
  String(process.env.MOODLE_INENI_CREATE_LABELS ?? "true").toLowerCase() !== "false";
const CREATE_LYRICS_BLOCK =
  String(process.env.MOODLE_INENI_CREATE_LYRICS_BLOCK ?? "true").toLowerCase() !== "false";
const CREATE_TEACHER_GUIDE_PAGE =
  String(process.env.MOODLE_INENI_CREATE_TEACHER_GUIDE_PAGE ?? "false").toLowerCase() === "true";
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);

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
    .slice(0, 80) || "segment";
}

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

async function fetchText(url, init) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const body = await response.text();
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${url}: ${body || response.statusText}`);
      }

      return body;
    } catch (error) {
      lastError = error;
      if (attempt >= 4) {
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Failed to fetch ${url}`);
}

async function fetchJson(url, init) {
  const body = await fetchText(url, init);
  return body.trim() ? JSON.parse(body) : null;
}

function parseSplitScreenXml(xml) {
  const documentValue = new DOMParser().parseFromString(xml, "application/xml");
  return Array.from(documentValue.getElementsByTagName("page")).map((pageNode) => ({
    pageNumber: Number(pageNode.getAttribute("pageNumber") ?? 0),
    items: Array.from(pageNode.getElementsByTagName("item")).map((itemNode) => ({
      html: itemNode.getElementsByTagName("html")[0]?.textContent ?? "",
    })),
  }));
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

function buildWorksheetContentSyncPages(splitPages) {
  const pagesByNumber = new Map();

  splitPages
    .slice()
    .sort((left, right) => left.pageNumber - right.pageNumber)
    .forEach((page) => {
      const contentHtml = page.items.map((item) => item.html).join("\n").trim();
      if (!contentHtml) {
        return;
      }

      const existing = pagesByNumber.get(page.pageNumber) ?? [];
      existing.push(contentHtml);
      pagesByNumber.set(page.pageNumber, existing);
    });

  return Array.from(pagesByNumber.entries())
    .sort(([leftPage], [rightPage]) => leftPage - rightPage)
    .map(([pageNumber, htmlChunks]) => ({
      pageNumber,
      contentName: `עמוד ${pageNumber}`,
      contentHtml: htmlChunks.join("\n").trim(),
    }));
}

function buildMergedPageContentHtml(contentPages) {
  return (Array.isArray(contentPages) ? contentPages : [])
    .map((page) => String(page.contentHtml ?? "").trim())
    .filter(Boolean)
    .join("\n<hr>\n")
    .trim();
}

function normalizeLyricsComparisonHtml(value) {
  return String(value ?? "")
    .replace(/id="hotWord-\d+"/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractLyricsPageHtml(splitXml) {
  const pages = parseSplitScreenXmlDetailed(splitXml);
  const unique = [];
  const seen = new Set();
  const allowedWidgetTypes = ["splitScreen", "videoQuestion", "urlLinkQuestion"];

  for (const page of pages) {
    for (const item of page.items) {
      if (!allowedWidgetTypes.includes(item.widgetType)) {
        continue;
      }

      const html = item.html.trim();
      if (!html) {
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

function buildLyricsLabelHtml() {
  return [
    `<div style="text-align: right; width: 100%; direction: rtl;">`,
    `<div style="display: inline-flex; align-items: center; padding: 8px 16px; background-color: #ebf3f7; border-radius: 10px; font-family: 'Assistant', sans-serif; color: #385e7a; font-size: 18px; gap: 10px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); line-height: 1.2; text-align: right;">`,
    `<span style="font-size: 22px; line-height: 1; display: flex; align-items: center; justify-content: center; flex-shrink: 0; user-select: none;">📚</span>`,
    `<span style="font-size: 18px; font-weight: 500;">מילות השיר</span>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function extractUnitWorkTitle(unitName) {
  const normalized = String(unitName ?? "").trim();
  if (!normalized) {
    return "";
  }

  const [beforeSlash] = normalized.split("/");
  return beforeSlash?.trim() || normalized;
}

function buildAutomationMeta(unit, lesson, numbering) {
  return {
    cluster: unit.cluster ?? null,
    lessonType: lesson.lessonSectionType ?? lesson.name ?? null,
    numbering:
      Number.isInteger(numbering) && numbering > 0 ? String(numbering) : null,
    pair: unit.pair ?? null,
    unitName: unit.name ?? null,
    workTitle: lesson.name ?? null,
  };
}

function resolveLessonSectionLabel(numbering, lessonType) {
  const normalizedLessonType = String(lessonType ?? "").trim();
  if (normalizedLessonType) {
    if (/הקדמה|פתיחה|מבוא/u.test(normalizedLessonType)) {
      return {
        key: "intro",
        badge: "🌱 הקדמה ומבוא",
        name: "הקדמה ומבוא",
      };
    }

    if (/עיון|ניתוח|קריאה/u.test(normalizedLessonType)) {
      return {
        key: "reading",
        badge: "📖 עיון וניתוח",
        name: "עיון וניתוח",
      };
    }

    if (/הדהוד|הרחבה|העמקה/u.test(normalizedLessonType)) {
      return {
        key: "echo",
        badge: "🎤 הדהוד",
        name: "הדהוד",
      };
    }

    if (/בגרות|מסכמת|הערכה/u.test(normalizedLessonType)) {
      return {
        key: "bagrut",
        badge: "❔ שאלת בגרות",
        name: "שאלת בגרות",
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
      badge: "🌱 הקדמה ומבוא",
      name: "הקדמה ומבוא",
    };
  }

  if (numericLessonNumber >= 3 && numericLessonNumber <= 6) {
    return {
      key: "reading",
      badge: "📖 עיון וניתוח",
      name: "עיון וניתוח",
    };
  }

  if (numericLessonNumber >= 7 && numericLessonNumber <= 10) {
    return {
      key: "echo",
      badge: "🎤 הדהוד",
      name: "הדהוד",
    };
  }

  if (numericLessonNumber >= 11) {
    return {
      key: "bagrut",
      badge: "❔ שאלת בגרות",
      name: "שאלת בגרות",
    };
  }

  return null;
}

function hasModuleQuestions(moduleXml) {
  return (
    /<question\s+type="(?!(?:category|description)\b)/i.test(moduleXml)
    || /data-classe-external-activity=/i.test(moduleXml)
  );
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
    || String(lesson.name ?? "").includes("מבוא למורה")
    || String(lesson.name ?? "").includes("הנחיות למורה")
  );
}

function isEvaluationLesson(lesson) {
  return (
    String(lesson.lessonSectionTypeKey ?? "").trim() === "evaluation"
    || String(lesson.lessonSectionType ?? "").trim() === "הערכה"
  );
}

async function resolveTopic(topicUrl) {
  return fetchJson(`${API_BASE}/render/moodle-topic/resolve`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ topicUrl }),
  });
}

async function fetchRenderedLesson(unit, lesson) {
  const tasks = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/lessons/${encodeURIComponent(lesson.id)}/tasks`,
  );

  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error(`No tasks found for lesson ${lesson.id}`);
  }

  const taskIds = tasks.map((task) => String(task.id)).filter(Boolean);
  const payloadResponse = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/tasks/payloads`, {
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
  const moduleXml = await fetchText(`${API_BASE}/render`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      payloads,
      datasetId: DATASET_ID,
      lessonId: String(lesson.id),
      lessonName: String(lesson.name ?? ""),
      unitId: String(unit.id),
      category,
    }),
  });
  const splitXml = await fetchText(`${API_BASE}/renderSplitScreen`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      payloads,
      datasetId: DATASET_ID,
      lessonId: String(lesson.id),
      lessonName: String(lesson.name ?? ""),
      unitId: String(unit.id),
      splitOptions: {
        includeAreaOne: true,
        pageStartIndex: 1,
      },
    }),
  });

  return {
    payloadCount: payloads.length,
    taskCount: taskIds.length,
    moduleXml,
    splitXml,
    contentPages: buildWorksheetContentSyncPages(parseSplitScreenXml(splitXml)),
  };
}

async function createWorksheet(worksheetUrl, moduleXml, contentPages, meta) {
  return fetchJson(`${API_BASE}/render/moodle-worksheet/full-sync`, {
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
      worksheetExaminerInstructions: meta,
    }),
  });
}

async function createSectionLabel(labelUrl, meta) {
  return fetchJson(`${API_BASE}/render/moodle-label-content`, {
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

async function createPage(pageUrl, pageContentHtml, meta) {
  return fetchJson(`${API_BASE}/render/moodle-page-content`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      pageUrl,
      pageContentHtml,
      pageAutomationMeta: meta,
    }),
  });
}

async function createCustomPage(pageUrl, pageName, pageContentHtml) {
  return fetchJson(`${API_BASE}/render/moodle-page-content`, {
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

async function withRetries(label, action, attempts = 3) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts) {
        break;
      }

      console.log(`[retry] ${label} attempt ${attempt}/${attempts} failed`);
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }

  throw lastError ?? new Error(`${label} failed`);
}

function buildArtifactDir(unit, lessonOrKey) {
  const unitSegment = `${sanitizeSegment(unit.name)}-${sanitizeSegment(unit.id)}`;
  const lessonSegment =
    typeof lessonOrKey === "string"
      ? sanitizeSegment(lessonOrKey)
      : `${sanitizeSegment(lessonOrKey.name)}-${sanitizeSegment(lessonOrKey.id)}`;
  return path.join(OUTPUT_DIR, "rendered-lessons", unitSegment, lessonSegment);
}

function persistRenderedArtifacts(unit, lessonOrKey, rendered) {
  const artifactDir = buildArtifactDir(unit, lessonOrKey);
  writeText(path.join(artifactDir, "module.xml"), rendered.moduleXml ?? "");
  writeText(path.join(artifactDir, "split.xml"), rendered.splitXml ?? "");
  writeJson(path.join(artifactDir, "content-pages.json"), rendered.contentPages ?? []);

  return {
    artifactDir,
    moduleXmlPath: path.join(artifactDir, "module.xml"),
    splitXmlPath: path.join(artifactDir, "split.xml"),
    contentPagesPath: path.join(artifactDir, "content-pages.json"),
  };
}

async function main() {
  ensureDirectory(OUTPUT_DIR);
  const reportPath = path.join(OUTPUT_DIR, "create-report.json");
  const report = {
    startedAt: new Date().toISOString(),
    apiBase: API_BASE,
    datasetId: DATASET_ID,
    unitId: UNIT_ID,
    topicUrl: TOPIC_URL,
    createTeacherGuidePage: CREATE_TEACHER_GUIDE_PAGE,
    results: [],
  };

  writeJson(reportPath, report);

  const topic = await withRetries("resolve existing topic", () => resolveTopic(TOPIC_URL), 2);
  report.topic = topic;
  writeJson(reportPath, report);

  if (String(topic?.topicSectionId ?? "") !== "216021") {
    throw new Error(
      `Expected existing work topic section 216021, got ${topic?.topicSectionId ?? "unknown"}`,
    );
  }

  const allUnits = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units`);
  const unit = (Array.isArray(allUnits) ? allUnits : [])
    .find((candidate) => String(candidate.id) === UNIT_ID);
  if (!unit) {
    throw new Error(`Unit ${UNIT_ID} not found in dataset ${DATASET_ID}`);
  }

  report.unit = {
    id: String(unit.id),
    name: String(unit.name ?? ""),
    cluster: unit.cluster ?? null,
    pair: unit.pair ?? null,
  };

  const lessons = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units/${encodeURIComponent(UNIT_ID)}/lessons`,
  );
  const allLessons = (Array.isArray(lessons) ? lessons : []).slice().sort(sortLessons);
  const orderedLessons = allLessons.filter((lesson) => {
    if (isEvaluationLesson(lesson)) {
      return false;
    }

    if (isTeacherGuideLesson(lesson)) {
      return CREATE_TEACHER_GUIDE_PAGE;
    }

    return true;
  });
  const contentLessons = allLessons
    .filter((lesson) => !isTeacherGuideLesson(lesson) && !isEvaluationLesson(lesson));
  const numberingByLessonId = new Map(
    contentLessons.map((lesson, index) => [String(lesson.id), index + 1]),
  );

  report.skippedLessons = allLessons
    .filter((lesson) => !orderedLessons.includes(lesson))
    .map((lesson) => ({
      lessonId: String(lesson.id),
      lessonName: String(lesson.name ?? ""),
      reason: isEvaluationLesson(lesson)
        ? "evaluation lesson skipped by old cluster flow"
        : "teacher guide already exists in the topic",
    }));
  writeJson(reportPath, report);

  let lastSectionLabelKey = null;
  let lyricsBlock = null;

  for (let lessonIndex = 0; lessonIndex < orderedLessons.length; lessonIndex += 1) {
    const lesson = orderedLessons[lessonIndex];
    const numbering = numberingByLessonId.get(String(lesson.id)) ?? null;
    const meta = buildAutomationMeta(unit, lesson, numbering);
    const lessonResult = {
      lessonId: String(lesson.id),
      lessonName: String(lesson.name ?? ""),
      lessonType: lesson.lessonSectionType ?? null,
      lessonTypeKey: lesson.lessonSectionTypeKey ?? null,
      numbering,
      status: "success",
      kind: null,
      payloadCount: 0,
      taskCount: 0,
      finalQuestionCount: 0,
      finalContentCount: 0,
      createdLabelName: null,
      createdLabelUrl: null,
      createdPageName: null,
      createdPageUrl: null,
      createdWorksheetName: null,
      createdWorksheetUrl: null,
      renderArtifactDir: null,
      error: null,
    };
    report.results.push(lessonResult);

    try {
      console.log(`lesson ${lessonIndex + 1}/${orderedLessons.length}: ${lesson.name}`);

      const rendered = await withRetries(
        `render lesson ${lesson.id}`,
        () => fetchRenderedLesson(unit, lesson),
        2,
      );
      const artifactPaths = persistRenderedArtifacts(unit, lesson, rendered);
      lessonResult.payloadCount = rendered.payloadCount;
      lessonResult.taskCount = rendered.taskCount;
      lessonResult.renderArtifactDir = artifactPaths.artifactDir;

      if (CREATE_LABELS && numbering !== null) {
        const sectionLabel = resolveLessonSectionLabel(numbering, lesson.lessonSectionType);
        if (sectionLabel && sectionLabel.key !== lastSectionLabelKey) {
          const labelResult = await withRetries(
            `create section label ${sectionLabel.key}`,
            () => createSectionLabel(topic.labelCreateUrl, meta),
          );
          lessonResult.createdLabelName = labelResult.createdLabelName ?? sectionLabel.name;
          lessonResult.createdLabelUrl = labelResult.createdLabelUrl ?? null;
          lastSectionLabelKey = sectionLabel.key;
        }
      }

      if (CREATE_LYRICS_BLOCK && String(lesson.lessonSectionTypeKey ?? "") === "reading") {
        const lyricsPageHtml = extractLyricsPageHtml(rendered.splitXml);
        if (lyricsPageHtml) {
          lyricsBlock = {
            lessonId: String(lesson.id),
            lessonName: String(lesson.name ?? ""),
            labelHtml: buildLyricsLabelHtml(),
            labelName: "מילות השיר",
            pageHtml: lyricsPageHtml,
            pageName: `מילות השיר ${extractUnitWorkTitle(unit.name)}`.trim(),
          };
        }
      }

      if (!hasModuleQuestions(rendered.moduleXml)) {
        const mergedPageContentHtml = buildMergedPageContentHtml(rendered.contentPages);
        if (!mergedPageContentHtml) {
          throw new Error("Lesson produced no page content and no worksheet questions");
        }

        const pageResult = await withRetries(
          `create content page ${lesson.id}`,
          () => createPage(topic.pageCreateUrl, mergedPageContentHtml, meta),
        );
        lessonResult.kind = "page";
        lessonResult.createdPageName = pageResult.createdPageName ?? null;
        lessonResult.createdPageUrl = pageResult.createdPageUrl ?? null;
        lessonResult.finalContentCount = rendered.contentPages.length;
        writeJson(reportPath, report);
        continue;
      }

      const worksheetResult = await withRetries(
        `create worksheet ${lesson.id}`,
        () => createWorksheet(topic.worksheetCreateUrl, rendered.moduleXml, rendered.contentPages, meta),
      );
      lessonResult.kind = "worksheet";
      lessonResult.createdWorksheetName = worksheetResult.worksheetCreatedName ?? null;
      lessonResult.createdWorksheetUrl = worksheetResult.worksheetCreatedUrl ?? null;
      lessonResult.finalQuestionCount = worksheetResult.finalQuestionCount ?? 0;
      lessonResult.finalContentCount = worksheetResult.finalContentCount ?? 0;
    } catch (error) {
      lessonResult.status = "error";
      lessonResult.error = String(error instanceof Error ? error.message : error);
    }

    writeJson(reportPath, report);
  }

  if (CREATE_LYRICS_BLOCK && lyricsBlock) {
    const lyricsResult = {
      kind: "lyrics",
      sourceLessonId: lyricsBlock.lessonId,
      sourceLessonName: lyricsBlock.lessonName,
      status: "success",
      createdLabelName: null,
      createdLabelUrl: null,
      createdPageName: null,
      createdPageUrl: null,
      error: null,
    };
    report.lyricsBlock = lyricsResult;

    try {
      const labelResult = await withRetries(
        `create lyrics label ${UNIT_ID}`,
        () => createCustomLabel(topic.labelCreateUrl, lyricsBlock.labelName, lyricsBlock.labelHtml),
      );
      const pageResult = await withRetries(
        `create lyrics page ${UNIT_ID}`,
        () => createCustomPage(topic.pageCreateUrl, lyricsBlock.pageName, lyricsBlock.pageHtml),
      );

      lyricsResult.createdLabelName = labelResult.createdLabelName ?? lyricsBlock.labelName;
      lyricsResult.createdLabelUrl = labelResult.createdLabelUrl ?? null;
      lyricsResult.createdPageName = pageResult.createdPageName ?? lyricsBlock.pageName;
      lyricsResult.createdPageUrl = pageResult.createdPageUrl ?? null;
    } catch (error) {
      lyricsResult.status = "error";
      lyricsResult.error = String(error instanceof Error ? error.message : error);
    }
  } else if (CREATE_LYRICS_BLOCK) {
    report.lyricsBlock = {
      status: "error",
      error: "No lyrics block was extracted from reading lesson",
    };
  }

  report.endedAt = new Date().toISOString();
  writeJson(reportPath, report);
  console.log(`Report written: ${reportPath}`);

  const failedLessons = report.results.some((result) => result.status !== "success");
  const failedLyrics = report.lyricsBlock?.status === "error";
  if (failedLessons || failedLyrics) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("create-cluster-b-ineni-bernshtain-existing-topic failed:");
  console.error(error);
  process.exitCode = 1;
});
