import type { Lesson, LessonMeta } from "../types/domain";
import {
  buildContentPageHtml,
  buildMergedPageContentHtml,
  buildSafrut5781WorksheetContentSyncOptions,
  buildWorksheetContentSyncPages,
  extractModuleQuestionPageNumbers,
} from "../../../shared/moodleWorksheetSyncArtifacts";
export type {
  WorksheetContentSyncOptions,
  WorksheetContentSyncPage,
} from "../../../shared/moodleWorksheetSyncArtifacts";

export type WorksheetExaminerInstructionsInput = {
  cluster?: string | null;
  lessonType?: string | null;
  numbering?: string | null;
  pair?: string | null;
  unitName?: string | null;
  workTitle?: string | null;
};

export type LessonSectionLabel = {
  badge: string;
  key: "bagrut" | "deepening" | "echo" | "intro" | "reading";
  name: string;
};
export {
  buildContentPageHtml,
  buildMergedPageContentHtml,
  buildSafrut5781WorksheetContentSyncOptions,
  buildWorksheetContentSyncPages,
  extractModuleQuestionPageNumbers,
};

export function hasModuleQuestions(moduleXml: string): boolean {
  return (
    /<question\s+type="(?!(?:category|description)\b)/i.test(moduleXml)
    || /data-classe-external-activity=/i.test(moduleXml)
  );
}

export function isWorksheetCreateUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.pathname.endsWith("/course/modedit.php")
      && (parsed.searchParams.get("add")?.trim() ?? "") === "moeworksheets"
    );
  } catch {
    return false;
  }
}

export function isLabelCreateUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.pathname.endsWith("/course/modedit.php")
      && (parsed.searchParams.get("add")?.trim() ?? "") === "label"
    );
  } catch {
    return false;
  }
}

export function isPageCreateUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.pathname.endsWith("/course/modedit.php")
      && (parsed.searchParams.get("add")?.trim() ?? "") === "page"
    );
  } catch {
    return false;
  }
}

export function isCourseSectionUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (
      parsed.pathname.endsWith("/course/view.php")
      && (parsed.searchParams.get("id")?.trim() ?? "")
      && (parsed.searchParams.get("sectionid")?.trim() ?? "")
    ) {
      return true;
    }

    return (
      parsed.pathname.endsWith("/course/format/multitopicmoe/_course_editsection.php")
      && (parsed.searchParams.get("id")?.trim() ?? "") !== ""
    );
  } catch {
    return false;
  }
}

export function resolveLessonSectionLabel(
  numbering: string | number | null | undefined,
  lessonType: string | null | undefined,
): LessonSectionLabel | null {
  const normalizedLessonType = normalizeOptionalString(lessonType);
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

  const numericLessonNumber =
    typeof numbering === "number"
      ? numbering
      : Number.parseInt(String(numbering ?? "").trim(), 10);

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

  if (!normalizedLessonType) {
    return null;
  }

  return {
    key: "intro",
    badge: `🌱 ${normalizedLessonType}`,
    name: normalizedLessonType,
  };
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? "";
  return normalized || null;
}

export function shouldSkipLessonInBatchAutomation(
  lesson: Pick<Lesson, "lessonSectionType" | "lessonSectionTypeKey">,
): boolean {
  const normalizedSectionTypeKey = normalizeOptionalString(lesson.lessonSectionTypeKey);
  if (normalizedSectionTypeKey === "evaluation") {
    return true;
  }

  const normalizedSectionType = normalizeOptionalString(lesson.lessonSectionType);
  return normalizedSectionType === "הערכה";
}

export function buildWorksheetExaminerInstructionsInput(
  lessonMeta: LessonMeta | null | undefined,
  fallbacks?: {
    lessonName?: string | null;
    lessonType?: string | null;
    numbering?: string | number | null;
  },
): WorksheetExaminerInstructionsInput | undefined {
  const workTitle =
    normalizeOptionalString(lessonMeta?.lessonName)
    || normalizeOptionalString(fallbacks?.lessonName);
  const numberingRaw = fallbacks?.numbering;
  const numberingFallback =
    typeof numberingRaw === "number"
      ? String(numberingRaw)
      : normalizeOptionalString(numberingRaw);
  const numbering =
    normalizeOptionalString(lessonMeta?.lessonNumber)
    || numberingFallback;
  const cluster = normalizeOptionalString(lessonMeta?.cluster);
  const lessonType =
    normalizeOptionalString(lessonMeta?.lessonType)
    || normalizeOptionalString(fallbacks?.lessonType);
  const pair = normalizeOptionalString(lessonMeta?.pair);
  const unitName = normalizeOptionalString(lessonMeta?.unitName);

  if (!workTitle && !cluster && !lessonType && !pair && !unitName && !numbering) {
    return undefined;
  }

  return {
    workTitle,
    cluster,
    lessonType,
    pair,
    unitName,
    numbering,
  };
}
