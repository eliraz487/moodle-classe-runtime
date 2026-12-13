import fs from "node:fs";
import path from "node:path";

const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/u, "");
const COURSE_ID = "16789";
const SOURCE_MAP_PATH = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_SOURCE_MAP
    ?? "output/qa/live/teacher-guide-books-all/all-cluster-course-sections-with-links.json",
);
const OUTPUT_DIR = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_TARGETS_DIR
    ?? "output/qa/live/teacher-guide-books-all/targets",
);
const SUMMARY_PATH = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_TARGETS_SUMMARY
    ?? "output/qa/live/teacher-guide-books-all/targets-summary.json",
);
const MANUAL_UNIT_BY_SECTION_ID = new Map([
  ["215443", "247253"],
  ["215447", "247252"],
  ["215475", "250520"],
  ["216023", "250526"],
]);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

function sanitizeSegment(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/gu, "-")
    .replace(/\s+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-|-$/gu, "")
    .slice(0, 80) || "target";
}

function normalizeTitle(value) {
  return String(value ?? "")
    .replace(/[\u0591-\u05c7]/gu, "")
    .replace(/\u00a0/gu, " ")
    .replace(/\u05be/gu, "-")
    .replace(/ח["”״]?נ/gu, "חיים נחמן")
    .replace(/רשב["”״]?ג/gu, "שלמה אבן גבירול")
    .replace(/שימברוסקה/gu, "שימבורסקה")
    .replace(/[()[\]"'“”׳״,]/gu, " ")
    .replace(/\s*-\s*צמד\s*\d+\s*$/gu, "")
    .replace(/\s*\/\s*/gu, "/")
    .replace(/\s+/gu, " ")
    .trim();
}

function stripPairSuffix(value) {
  return String(value ?? "").replace(/\s*-\s*צמד\s*\d+\s*$/u, "").trim();
}

function extractWorkShortTitle(value) {
  const normalized = stripPairSuffix(value);
  const [beforeSlash] = normalized.split("/");
  return beforeSlash?.trim() || normalized;
}

function parseLeadingNumber(value, fallback) {
  const match = String(value ?? "").match(/^\s*(\d+)/u);
  return match ? Number(match[1]) : fallback;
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

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${url}: ${text.slice(0, 300)}`);
  }

  return text.trim() ? JSON.parse(text) : null;
}

function buildUnitIndex(units) {
  const byNormalizedTitle = new Map();
  for (const unit of units) {
    const key = normalizeTitle(unit.name);
    const entries = byNormalizedTitle.get(key) ?? [];
    entries.push(unit);
    byNormalizedTitle.set(key, entries);
  }

  return byNormalizedTitle;
}

function matchUnit(section, units, byNormalizedTitle) {
  const manualUnitId = MANUAL_UNIT_BY_SECTION_ID.get(String(section.id));
  if (manualUnitId) {
    const manualUnit = units.find((unit) => String(unit.id) === manualUnitId) ?? null;
    return {
      unit: manualUnit,
      candidates: manualUnit ? [manualUnit] : [],
      normalizedSectionTitle: normalizeTitle(stripPairSuffix(section.title)),
    };
  }

  const normalizedSectionTitle = normalizeTitle(stripPairSuffix(section.title));
  const exact = byNormalizedTitle.get(normalizedSectionTitle) ?? [];
  if (exact.length === 1) {
    return { unit: exact[0], candidates: exact, normalizedSectionTitle };
  }

  if (exact.length > 1) {
    const chosen = exact
      .slice()
      .sort((left, right) => Number(right.id) - Number(left.id))[0];
    return { unit: chosen, candidates: exact, normalizedSectionTitle };
  }

  const fuzzy = units.filter((unit) => {
    const normalizedUnitName = normalizeTitle(unit.name);
    return normalizedUnitName.includes(normalizedSectionTitle)
      || normalizedSectionTitle.includes(normalizedUnitName);
  });

  if (fuzzy.length > 1) {
    const chosen = fuzzy
      .slice()
      .sort((left, right) => Number(right.id) - Number(left.id))[0];
    return { unit: chosen, candidates: fuzzy, normalizedSectionTitle };
  }

  return {
    unit: fuzzy.length === 1 ? fuzzy[0] : null,
    candidates: exact.length ? exact : fuzzy,
    normalizedSectionTitle,
  };
}

function buildTarget(section, unit, lessons) {
  const worksheets = section.links
    .filter((link) => link.module === "moeworksheets")
    .map((link, index) => ({
      number: parseLeadingNumber(link.text, index + 1),
      text: link.text,
      cmid: String(link.cmid),
      url: `https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=${link.cmid}`,
    }))
    .sort((left, right) => left.number - right.number);

  const teacherGuidePage = section.links.find((link) => link.module === "page") ?? null;
  const existingBook = section.links.find((link) => link.module === "book") ?? null;
  const orderedLessons = lessons
    .filter((lesson) => !isTeacherGuideLesson(lesson))
    .filter((lesson) => !isEvaluationLesson(lesson))
    .sort(sortLessons);

  const targetLessons = worksheets.map((worksheet, index) => {
    const lesson = orderedLessons[index];
    return lesson
      ? {
          number: worksheet.number,
          id: String(lesson.id),
          name: String(lesson.name ?? worksheet.text),
          worksheetUrl: worksheet.url,
          worksheetCmid: worksheet.cmid,
        }
      : null;
  }).filter(Boolean);

  const workTitle = stripPairSuffix(section.title);
  const workShortTitle = extractWorkShortTitle(section.title);
  const outputDir = `output/qa/live/teacher-guide-books-all/books/${String(section.number).padStart(2, "0")}-${sanitizeSegment(workShortTitle)}`;

  return {
    courseId: COURSE_ID,
    datasetId: "classe-live",
    sectionId: String(section.id),
    sectionNumber: String(section.number),
    topicUrl: `https://artzi.lms.education.gov.il/course/view.php?id=${COURSE_ID}&sectionid=${section.id}`,
    unitId: String(unit.id),
    unitName: String(unit.name ?? ""),
    workTitle,
    workShortTitle,
    bookName: `מדריך למורה - ${workShortTitle} (ספר)`,
    bookIntro: `מדריך למורה ותשובות למורה עבור דפי העבודה של היצירה ${workTitle}.`,
    bookCmid: existingBook ? String(existingBook.cmid) : "",
    teacherGuidePageCmid: teacherGuidePage ? String(teacherGuidePage.cmid) : "",
    teacherGuidePageUrl: teacherGuidePage
      ? `https://artzi.lms.education.gov.il/mod/page/view.php?id=${teacherGuidePage.cmid}`
      : "",
    outputDir,
    worksheets,
    lessons: targetLessons,
    source: {
      sectionTitle: section.title,
      existingBookText: existingBook?.text ?? "",
      teacherGuidePageText: teacherGuidePage?.text ?? "",
    },
    checks: {
      worksheetCount: worksheets.length,
      classeLessonCount: orderedLessons.length,
      mappedLessonCount: targetLessons.length,
    },
  };
}

async function main() {
  const sections = JSON.parse(fs.readFileSync(SOURCE_MAP_PATH, "utf8"))
    .filter((section) => section.links?.some((link) => link.module === "page"))
    .filter((section) => section.links?.some((link) => link.module === "moeworksheets"));
  const units = await fetchJson(`${API_BASE}/datasets/classe-live/units`);
  const byNormalizedTitle = buildUnitIndex(units);
  const targets = [];
  const skipped = [];

  for (const section of sections) {
    const match = matchUnit(section, units, byNormalizedTitle);
    if (!match.unit) {
      skipped.push({
        sectionId: section.id,
        sectionNumber: section.number,
        title: section.title,
        reason: "unit-match-failed",
        normalizedSectionTitle: match.normalizedSectionTitle,
        candidates: match.candidates.slice(0, 8).map((unit) => ({
          id: unit.id,
          name: unit.name,
          cluster: unit.cluster,
          pair: unit.pair,
        })),
      });
      continue;
    }

    const lessons = await fetchJson(
      `${API_BASE}/datasets/classe-live/units/${encodeURIComponent(match.unit.id)}/lessons`,
    );
    const target = buildTarget(section, match.unit, Array.isArray(lessons) ? lessons : []);
    if (!target.teacherGuidePageCmid) {
      skipped.push({
        sectionId: section.id,
        sectionNumber: section.number,
        title: section.title,
        unitId: match.unit.id,
        reason: "missing-teacher-guide-page",
      });
      continue;
    }

    if (
      target.checks.worksheetCount === 0
      || target.checks.worksheetCount !== target.checks.mappedLessonCount
    ) {
      skipped.push({
        sectionId: section.id,
        sectionNumber: section.number,
        title: section.title,
        unitId: match.unit.id,
        reason: "worksheet-lesson-count-mismatch",
        checks: target.checks,
      });
      continue;
    }

    const targetPath = path.join(OUTPUT_DIR, `${String(section.number).padStart(2, "0")}-${sanitizeSegment(target.workShortTitle)}.json`);
    writeJson(targetPath, target);
    targets.push({ targetPath, ...target });
  }

  const summary = {
    createdAt: new Date().toISOString(),
    apiBase: API_BASE,
    sourceMapPath: SOURCE_MAP_PATH,
    outputDir: OUTPUT_DIR,
    totalSections: sections.length,
    targetCount: targets.length,
    skippedCount: skipped.length,
    targets,
    skipped,
  };
  writeJson(SUMMARY_PATH, summary);
  console.log(JSON.stringify({
    targetCount: targets.length,
    skippedCount: skipped.length,
    skipped,
    targets: targets.map((target) => ({
      sectionNumber: target.sectionNumber,
      sectionId: target.sectionId,
      unitId: target.unitId,
      workTitle: target.workTitle,
      bookCmid: target.bookCmid,
      lessonCount: target.lessons.length,
      targetPath: target.targetPath,
    })),
  }, null, 2));
}

main().catch((error) => {
  console.error("prepare-teacher-guide-book-targets failed:");
  console.error(error);
  process.exitCode = 1;
});
