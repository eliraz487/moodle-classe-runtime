import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const DATASET_ID = "classe-live";
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_REPAIR_OUTPUT_DIR ?? "output/qa/live/מקבץ-ד-repair-2026-04-21",
);
const REPAIR_UNIT_ID_FILTER = new Set(
  String(process.env.MOODLE_REPAIR_UNIT_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);

const REPAIR_PLAN = [
  {
    unitId: "251314",
    repairs: [
      {
        kind: "worksheet-update",
        lessonId: "2175423",
        worksheetUrl: "https://artzi.lms.education.gov.il/mod/moeworksheets/edit.php?cmid=1821277",
      },
    ],
  },
  {
    unitId: "251320",
    repairs: [
      {
        kind: "worksheet-create",
        lessonId: "2175478",
        worksheetUrl:
          "https://artzi.lms.education.gov.il/course/modedit.php?add=moeworksheets&type&course=16789&section=47&return=0&beforemod=1821329",
      },
      {
        kind: "worksheet-update",
        lessonId: "2175482",
        worksheetUrl: "https://artzi.lms.education.gov.il/mod/moeworksheets/edit.php?cmid=1821334",
      },
    ],
  },
  {
    unitId: "251321",
    repairs: [
      {
        kind: "lyrics-update",
        sourceLessonId: "2175489",
        labelUrl: "https://artzi.lms.education.gov.il/course/modedit.php?update=1821348&return=1",
        pageUrl: "https://artzi.lms.education.gov.il/course/modedit.php?update=1821349&return=1",
      },
    ],
  },
  {
    unitId: "251318",
    repairs: [
      {
        kind: "create-lesson-sequence",
        initialLastSectionLabelKey: "intro",
        lessonIds: ["2175459", "2175460", "2175461", "2175462", "2175463"],
        worksheetUrl:
          "https://artzi.lms.education.gov.il/course/modedit.php?add=moeworksheets&type&course=16789&section=45&return=0",
        labelUrl:
          "https://artzi.lms.education.gov.il/course/modedit.php?add=label&type&course=16789&section=45&return=0",
        pageUrl:
          "https://artzi.lms.education.gov.il/course/modedit.php?add=page&type&course=16789&section=45&return=0",
        createLyricsBlock: true,
      },
    ],
  },
];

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
  const response = await fetch(url, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${url}: ${body || response.statusText}`);
  }

  return body;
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
}

function parsePairNumber(value) {
  const match = String(value ?? "").match(/(\d+)/);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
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

async function main() {
  ensureDirectory(OUTPUT_DIR);
  const reportPath = path.join(OUTPUT_DIR, "repair-report.json");
  const report = {
    startedAt: new Date().toISOString(),
    apiBase: API_BASE,
    datasetId: DATASET_ID,
    repairUnitIdFilter: Array.from(REPAIR_UNIT_ID_FILTER),
    repairs: [],
  };

  const allUnits = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units`);
  const unitsById = new Map((Array.isArray(allUnits) ? allUnits : []).map((unit) => [String(unit.id), unit]));

  for (const plan of REPAIR_PLAN) {
    if (REPAIR_UNIT_ID_FILTER.size > 0 && !REPAIR_UNIT_ID_FILTER.has(String(plan.unitId))) {
      continue;
    }
    const unit = unitsById.get(String(plan.unitId));
    if (!unit) {
      report.repairs.push({
        unitId: plan.unitId,
        status: "error",
        error: `Unit ${plan.unitId} not found`,
      });
      continue;
    }

    const lessons = await fetchJson(
      `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/units/${encodeURIComponent(unit.id)}/lessons`,
    );
    const orderedLessons = (Array.isArray(lessons) ? lessons : [])
      .slice()
      .sort(sortLessons)
      .filter((lesson) => !isTeacherGuideLesson(lesson) && !isEvaluationLesson(lesson));
    const numberingByLessonId = new Map(
      orderedLessons.map((lesson, index) => [String(lesson.id), index + 1]),
    );
    const lessonsById = new Map((Array.isArray(lessons) ? lessons : []).map((lesson) => [String(lesson.id), lesson]));

    const unitResult = {
      unitId: String(unit.id),
      unitName: String(unit.name ?? ""),
      results: [],
    };
    report.repairs.push(unitResult);

    for (const repair of plan.repairs) {
      try {
        if (repair.kind === "create-lesson-sequence") {
          let lastSectionLabelKey = String(repair.initialLastSectionLabelKey ?? "").trim() || null;
          let lyricsBlock = null;

          for (const lessonId of repair.lessonIds ?? []) {
            const lesson = lessonsById.get(String(lessonId));
            if (!lesson) {
              throw new Error(`Lesson ${lessonId} not found`);
            }

            const numbering = numberingByLessonId.get(String(lesson.id)) ?? null;
            const meta = buildAutomationMeta(unit, lesson, numbering);
            const sectionLabel = resolveLessonSectionLabel(numbering, lesson.lessonSectionType);

            if (sectionLabel && sectionLabel.key !== lastSectionLabelKey) {
              await withRetries(
                `create section label ${sectionLabel.key} for lesson ${lesson.id}`,
                () => createSectionLabel(repair.labelUrl, meta),
              );
              lastSectionLabelKey = sectionLabel.key;
            }

            const rendered = await withRetries(
              `render lesson ${lesson.id}`,
              () => fetchRenderedLesson(unit, lesson),
              2,
            );
            persistRenderedArtifacts(unit, lesson, rendered);

            if (
              repair.createLyricsBlock
              && String(lesson.lessonSectionTypeKey ?? "") === "reading"
            ) {
              const lyricsPageHtml = extractLyricsPageHtml(rendered.splitXml);
              if (lyricsPageHtml) {
                lyricsBlock = {
                  lessonId: String(lesson.id),
                  lessonName: String(lesson.name ?? ""),
                  labelName: "מילות השיר",
                  labelHtml: buildLyricsLabelHtml(),
                  pageName: `מילות השיר ${extractUnitWorkTitle(unit.name)}`.trim(),
                  pageHtml: lyricsPageHtml,
                };
              }
            }

            const worksheetResult = await withRetries(
              `create lesson ${lesson.id}`,
              () => createWorksheet(repair.worksheetUrl, rendered.moduleXml, rendered.contentPages, meta),
            );

            unitResult.results.push({
              kind: "worksheet-create",
              lessonId: String(lesson.id),
              lessonName: String(lesson.name ?? ""),
              numbering,
              status: "success",
              worksheetCreatedName: worksheetResult.worksheetCreatedName ?? null,
              worksheetCreatedUrl: worksheetResult.worksheetCreatedUrl ?? null,
              finalQuestionCount: worksheetResult.finalQuestionCount ?? null,
              finalContentCount: worksheetResult.finalContentCount ?? null,
            });
            writeJson(reportPath, report);
          }

          if (repair.createLyricsBlock && lyricsBlock) {
            const labelResult = await withRetries(
              `create lyrics label ${unit.id}`,
              () => createCustomLabel(repair.labelUrl, lyricsBlock.labelName, lyricsBlock.labelHtml),
            );
            const pageResult = await withRetries(
              `create lyrics page ${unit.id}`,
              () => createCustomPage(repair.pageUrl, lyricsBlock.pageName, lyricsBlock.pageHtml),
            );
            unitResult.results.push({
              kind: "lyrics-create",
              lessonId: lyricsBlock.lessonId,
              lessonName: lyricsBlock.lessonName,
              status: "success",
              createdLabelName: labelResult.createdLabelName ?? lyricsBlock.labelName,
              createdPageName: pageResult.createdPageName ?? lyricsBlock.pageName,
              createdPageUrl: pageResult.createdPageUrl ?? null,
            });
            writeJson(reportPath, report);
          }

          continue;
        }

        if (repair.kind === "lyrics-update") {
          const lesson = lessonsById.get(String(repair.sourceLessonId));
          if (!lesson) {
            throw new Error(`Lesson ${repair.sourceLessonId} not found`);
          }

          const rendered = await withRetries(
            `render lyrics lesson ${lesson.id}`,
            () => fetchRenderedLesson(unit, lesson),
            2,
          );
          persistRenderedArtifacts(unit, `${lesson.id}-lyrics`, rendered);
          const pageHtml = extractLyricsPageHtml(rendered.splitXml);
          if (!pageHtml) {
            throw new Error(`No lyrics content extracted from lesson ${lesson.id}`);
          }

          const labelResult = await withRetries(
            `update lyrics label ${unit.id}`,
            () => createCustomLabel(repair.labelUrl, "מילות השיר", buildLyricsLabelHtml()),
          );
          const pageName = `מילות השיר ${extractUnitWorkTitle(unit.name)}`.trim();
          const pageResult = await withRetries(
            `update lyrics page ${unit.id}`,
            () => createCustomPage(repair.pageUrl, pageName, pageHtml),
          );

          unitResult.results.push({
            kind: repair.kind,
            lessonId: String(lesson.id),
            lessonName: String(lesson.name ?? ""),
            status: "success",
            createdLabelName: labelResult.createdLabelName ?? "מילות השיר",
            createdPageName: pageResult.createdPageName ?? pageName,
            createdPageUrl: pageResult.createdPageUrl ?? null,
          });
          writeJson(reportPath, report);
          continue;
        }

        const lesson = lessonsById.get(String(repair.lessonId));
        if (!lesson) {
          throw new Error(`Lesson ${repair.lessonId} not found`);
        }

        const numbering = numberingByLessonId.get(String(lesson.id)) ?? null;
        const meta = buildAutomationMeta(unit, lesson, numbering);
        const rendered = await withRetries(
          `render lesson ${lesson.id}`,
          () => fetchRenderedLesson(unit, lesson),
          2,
        );
        persistRenderedArtifacts(unit, lesson, rendered);
        const worksheetResult = await withRetries(
          `${repair.kind} ${lesson.id}`,
          () => createWorksheet(repair.worksheetUrl, rendered.moduleXml, rendered.contentPages, meta),
        );

        unitResult.results.push({
          kind: repair.kind,
          lessonId: String(lesson.id),
          lessonName: String(lesson.name ?? ""),
          numbering,
          status: "success",
          worksheetCreatedName: worksheetResult.worksheetCreatedName ?? null,
          worksheetCreatedUrl: worksheetResult.worksheetCreatedUrl ?? null,
          finalQuestionCount: worksheetResult.finalQuestionCount ?? null,
          finalContentCount: worksheetResult.finalContentCount ?? null,
        });
      } catch (error) {
        unitResult.results.push({
          kind: repair.kind,
          lessonId: repair.lessonId ?? repair.sourceLessonId ?? null,
          status: "error",
          error: String(error instanceof Error ? error.message : error),
        });
      }

      writeJson(reportPath, report);
    }
  }

  report.endedAt = new Date().toISOString();
  writeJson(reportPath, report);
  console.log(`Repair report written: ${reportPath}`);

  if (report.repairs.some((unit) => unit.results.some((result) => result.status !== "success"))) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("repair-cluster-d-existing-topics failed:");
  console.error(error);
  process.exitCode = 1;
});
