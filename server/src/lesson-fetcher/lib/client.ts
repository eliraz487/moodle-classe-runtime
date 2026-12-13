import type { Lesson, LessonApiItem, LessonResult } from "./types";

type ClientConfig = {
  baseUrl: string;
  authToken?: string;
};

type RecordLike = Record<string, unknown>;

const isRecord = (value: unknown): value is RecordLike =>
  typeof value === "object" && value !== null;

const asNumber = (value: unknown, fallback = 0): number => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
};

const asString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

const asBoolean = (value: unknown, fallback = false): boolean =>
  typeof value === "boolean" ? value : fallback;

const asNullableNumber = (value: unknown): number | null =>
  value === null ? null : asNumber(value, 0);

const asNullableString = (value: unknown): string | null =>
  value === null ? null : asString(value, "");

const toLessonApiItem = (value: unknown): LessonApiItem | null => {
  if (!isRecord(value)) return null;
  return {
    id: asNumber(value.id),
    tasks_listing: asString(value.tasks_listing),
    typelesson_name: asString(value.typelesson_name),
    lock_answer_after_evaluation: asBoolean(value.lock_answer_after_evaluation),
    skill_taxonomy_id: value.skill_taxonomy_id === null ? null : asNumber(value.skill_taxonomy_id),
    base_assessment_info: value.base_assessment_info ?? null,
    lid: asNumber(value.lid),
    external_url: asNullableString(value.external_url),
    lesson_has_catagorized_skills: asBoolean(value.lesson_has_catagorized_skills),
    is_editable: asBoolean(value.is_editable),
    is_secure_test: asBoolean(value.is_secure_test),
    class_name: asNullableString(value.class_name),
    enable_done_grading_for_autocheck_widgets: asBoolean(
      value.enable_done_grading_for_autocheck_widgets,
    ),
    enable_done_grading_for_non_autocheck_widgets: asBoolean(
      value.enable_done_grading_for_non_autocheck_widgets,
    ),
    cid: value.cid === null ? null : asNumber(value.cid),
    name: asString(value.name),
    description: asNullableString(value.description),
    uidteacher: value.uidteacher === null ? null : asNumber(value.uidteacher),
    istemplate: asNumber(value.istemplate),
    activesid: value.activesid === null ? null : asNumber(value.activesid),
    isactive: asNumber(value.isactive),
    isdelete: asNumber(value.isdelete),
    activedata: asString(value.activedata),
    gradepercentage: value.gradepercentage === null ? null : asNumber(value.gradepercentage),
    computetounitgrade: asNumber(value.computetounitgrade),
    maxgrade: asNumber(value.maxgrade),
    semesterid: value.semesterid === null ? null : asNumber(value.semesterid),
    image: asNullableString(value.image),
    chapterid: value.chapterid === null ? null : asNumber(value.chapterid),
    index: asNumber(value.index),
    finishlesson: asNumber(value.finishlesson),
    startlesson: asNumber(value.startlesson),
    plid: asNumber(value.plid),
    publishType: asNumber(value.publishType),
    isLockToAns: asNumber(value.isLockToAns),
    srclid: asNumber(value.srclid),
    offset_slide: asNumber(value.offset_slide),
    state: asString(value.state),
    new_content_engine: asBoolean(value.new_content_engine),
    typelesson: asNumber(value.typelesson),
    unit: asNumber(value.unit),
  };
};

const toLesson = (apiItem: LessonApiItem): Lesson => ({
  id: apiItem.id,
  index: apiItem.index,
  name: apiItem.name,
  lid: apiItem.lid,
});

export function createClient(config: ClientConfig) {
  const { baseUrl, authToken } = config;

  function getHeaders() {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    return headers;
  }

  async function fetchJson(url: string): Promise<unknown> {
    const res = await fetch(url, { headers: getHeaders() });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status} ${res.statusText} - ${text}`);
    }
    return res.json() as Promise<unknown>;
  }

  async function fetchLessons(lessonId: number): Promise<Lesson[]> {
    const url = `${baseUrl}/lesson/?unit_id=${lessonId}`;
    const data = await fetchJson(url);
    const items = Array.isArray(data) ? data : [];

    return items
      .map(toLessonApiItem)
      .filter((item): item is LessonApiItem => item !== null)
      .map(toLesson);
  }

  async function fetchQuestionsByLid(lid: number): Promise<unknown[]> {
    const url = `${baseUrl}/task/?lesson=${lid}&limit=1000`;
    const data = await fetchJson(url);
    return Array.isArray((data as RecordLike | null)?.results)
      ? ((data as RecordLike).results as unknown[])
      : Array.isArray(data)
        ? data
        : [];
  }

  async function fetchLessonsWithQuestions(lessonId: number): Promise<LessonResult[]> {
    const lessons = await fetchLessons(lessonId);

    const results = await Promise.all(
      lessons.map(async (lesson) => {
        try {
          const questions = await fetchQuestionsByLid(lesson.lid);
          return { lesson, questions } satisfies LessonResult;
        } catch (err) {
          console.error(`Failed lid=${lesson.lid}:`, err);
          return { lesson, questions: [] } satisfies LessonResult;
        }
      }),
    );

    return results;
  }

  return {
    fetchLessonsWithQuestions,
  };
}
