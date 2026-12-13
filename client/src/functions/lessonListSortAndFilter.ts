import type { Lesson } from "../types/domain";
import {
  compareByNameWithFallback,
  comparePreferredId,
  filterByName,
  normalizePositiveInteger,
  sortByOption,
} from "./listSortShared";

export type LessonSortOption =
  | "lesson_site_order"
  | "lesson_id_asc"
  | "lesson_id_desc"
  | "lesson_name_asc"
  | "lesson_name_desc";

export const DEFAULT_LESSON_SORT: LessonSortOption = "lesson_site_order";

function compareLessonsByBusinessId(left: Lesson, right: Lesson): number {
  const leftLid = normalizePositiveInteger(left.lid);
  const rightLid = normalizePositiveInteger(right.lid);

  if (leftLid !== null && rightLid !== null) {
    if (leftLid !== rightLid) {
      return leftLid - rightLid;
    }
  } else if (leftLid !== null) {
    return -1;
  } else if (rightLid !== null) {
    return 1;
  }

  return comparePreferredId(
    left.externalLessonId,
    left.id,
    right.externalLessonId,
    right.id,
  );
}

function compareLessonsBySiteOrder(left: Lesson, right: Lesson): number {
  const leftIndex = normalizePositiveInteger(left.index);
  const rightIndex = normalizePositiveInteger(right.index);

  if (leftIndex !== null && rightIndex !== null) {
    if (leftIndex !== rightIndex) {
      return leftIndex - rightIndex;
    }
  } else if (leftIndex !== null) {
    return -1;
  } else if (rightIndex !== null) {
    return 1;
  }

  return compareLessonsByBusinessId(left, right);
}

const sortComparators: Record<LessonSortOption, (left: Lesson, right: Lesson) => number> = {
  lesson_site_order: (left, right) => compareLessonsBySiteOrder(left, right),
  lesson_id_asc: (left, right) => compareLessonsByBusinessId(left, right),
  lesson_id_desc: (left, right) => compareLessonsByBusinessId(right, left),
  lesson_name_asc: (left, right) =>
    compareByNameWithFallback(left.name, right.name, compareLessonsByBusinessId(left, right)),
  lesson_name_desc: (left, right) =>
    compareByNameWithFallback(right.name, left.name, compareLessonsByBusinessId(right, left)),
};

export function normalizeLessonSortOption(value: string | null | undefined): LessonSortOption {
  switch (value) {
    case "lesson_site_order":
    case "lesson_id_desc":
    case "lesson_name_asc":
    case "lesson_name_desc":
    case "lesson_id_asc":
      return value;
    default:
      return DEFAULT_LESSON_SORT;
  }
}

export function filterLessonsByName(lessons: Lesson[], query: string): Lesson[] {
  return filterByName(lessons, query, (lesson) => lesson.name);
}

export function sortLessons(lessons: Lesson[], sortOption: LessonSortOption): Lesson[] {
  return sortByOption(lessons, sortOption, sortComparators);
}
