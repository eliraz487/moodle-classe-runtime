export type ClasseLibrary3SplitOverrideMode =
  | "carry-backward"
  | "same-slide-only"
  | "no-split";

export type ClasseLibrary3SplitPolicyMeta = {
  datasetId?: string;
  lessonId?: string;
  lessonName?: string;
  unitId?: string;
};

export type ClasseLibrary3PolicySlide = {
  hasContent: boolean;
  hasQuestion: boolean;
  slide: number;
};

export type ClasseLibrary3SlideAssignment = {
  activeContentPageNumber: number | null;
  activeContentSlide: number | null;
  contentSourceSlide: number | null;
  hasContent: boolean;
  hasQuestion: boolean;
  mode: ClasseLibrary3SplitOverrideMode;
  pageNumber: number | null;
  slide: number;
  standalonePage: boolean;
};

type ClasseLibrary3SplitOverrides = Record<
  string,
  Record<string, Record<string, ClasseLibrary3SplitOverrideMode>>
>;

export const CLASSE_LIBRARY_3_SPLIT_OVERRIDES: ClasseLibrary3SplitOverrides = {
  "4942": {},
  "6016": {},
};

const CLASSE_LIBRARY_3_TEACHER_GUIDE_LESSON_IDS = new Set([
  "12019",
  "62294",
  "193811",
  "2181701",
]);

export function normalizeDatasetId(datasetId?: string): string {
  return String(datasetId ?? "").trim();
}

export function isClasseLibrary3Dataset(datasetId?: string): boolean {
  return normalizeDatasetId(datasetId) === "classe-library-3";
}

export function isClasseLibrary3TeacherGuideLesson(
  meta: ClasseLibrary3SplitPolicyMeta,
): boolean {
  if (!isClasseLibrary3Dataset(meta.datasetId)) {
    return false;
  }

  const lessonName = String(meta.lessonName ?? "").trim();
  if (
    lessonName.includes("מדריך למורה") ||
    lessonName.includes("מבוא למורה") ||
    lessonName.includes("הנחיות למורה")
  ) {
    return true;
  }

  const lessonId = String(meta.lessonId ?? "").trim();
  return CLASSE_LIBRARY_3_TEACHER_GUIDE_LESSON_IDS.has(lessonId);
}

export function resolveClasseLibrary3SplitOverrideMode(
  meta: ClasseLibrary3SplitPolicyMeta,
  slide: number,
): ClasseLibrary3SplitOverrideMode | null {
  if (!isClasseLibrary3Dataset(meta.datasetId)) {
    return null;
  }

  const unitId = String(meta.unitId ?? "").trim();
  const lessonId = String(meta.lessonId ?? "").trim();
  if (!unitId || !lessonId) {
    return null;
  }

  return (
    CLASSE_LIBRARY_3_SPLIT_OVERRIDES[unitId]?.[lessonId]?.[String(slide)] ?? null
  );
}

export function assignClasseLibrary3SlidePages(
  slides: ClasseLibrary3PolicySlide[],
  meta: ClasseLibrary3SplitPolicyMeta,
  pageStartIndex = 1,
): ClasseLibrary3SlideAssignment[] {
  const assignments: ClasseLibrary3SlideAssignment[] = [];
  let nextPageNumber = Math.max(1, pageStartIndex) - 1;
  let activeContentPageNumber: number | null = null;
  let activeContentSlide: number | null = null;

  slides.forEach((slide) => {
    const mode =
      resolveClasseLibrary3SplitOverrideMode(meta, slide.slide) ?? "carry-backward";

    if (slide.hasContent) {
      nextPageNumber += 1;
      activeContentPageNumber = nextPageNumber;
      activeContentSlide = slide.slide;
      assignments.push({
        slide: slide.slide,
        hasQuestion: slide.hasQuestion,
        hasContent: true,
        mode,
        pageNumber: nextPageNumber,
        activeContentPageNumber,
        activeContentSlide,
        contentSourceSlide: slide.slide,
        standalonePage: false,
      });
      return;
    }

    if (!slide.hasQuestion) {
      assignments.push({
        slide: slide.slide,
        hasQuestion: false,
        hasContent: false,
        mode,
        pageNumber: null,
        activeContentPageNumber,
        activeContentSlide,
        contentSourceSlide: null,
        standalonePage: false,
      });
      return;
    }

    nextPageNumber += 1;
    assignments.push({
      slide: slide.slide,
      hasQuestion: true,
      hasContent: false,
      mode,
      pageNumber: nextPageNumber,
      activeContentPageNumber,
      activeContentSlide,
      contentSourceSlide:
        mode === "carry-backward" && activeContentSlide !== null
          ? activeContentSlide
          : null,
      standalonePage:
        mode !== "carry-backward" || activeContentSlide === null,
    });
  });

  return assignments;
}
