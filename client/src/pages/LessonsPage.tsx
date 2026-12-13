import { useCallback, useMemo } from "react";
import { Alert, Button, Space, Tag, Typography } from "antd";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useLessonsQuery, useUnitsQuery } from "../hooks/data/useDatasets";
import { LessonList } from "../components/selection/LessonList";
import { PageLayout } from "../components/layout/PageLayout";
import { normalizeNameQuery } from "../functions/listQuery";
import {
  DEFAULT_LESSON_SORT,
  filterLessonsByName,
  normalizeLessonSortOption,
  sortLessons,
  type LessonSortOption,
} from "../functions/lessonListSortAndFilter";
import {
  shouldSkipLessonInBatchAutomation,
} from "../functions/moodleWorksheetAutomation";

function getMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "שגיאה לא ידועה";
}

export function LessonsPage() {
  const navigate = useNavigate();
  const params = useParams<{ datasetId: string; unitId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const datasetId = params.datasetId ?? "";
  const unitId = params.unitId ?? "";

  const searchQuery = normalizeNameQuery(searchParams.get("q"));
  const sortOption = normalizeLessonSortOption(searchParams.get("sort"));

  const unitsQuery = useUnitsQuery(datasetId, undefined, {
    enabled: Boolean(datasetId),
  });

  const lessonsQuery = useLessonsQuery(datasetId, unitId, {
    enabled: Boolean(datasetId && unitId),
  });

  const unit = useMemo(() => {
    return (unitsQuery.data ?? []).find((entry) => entry.id === unitId) ?? null;
  }, [unitId, unitsQuery.data]);

  const updateListParams = useCallback(
    (updates: { q?: string; sort?: LessonSortOption }) => {
      const nextSearchParams = new URLSearchParams(searchParams);

      const nextQuery = normalizeNameQuery(updates.q ?? searchQuery);
      if (nextQuery) {
        nextSearchParams.set("q", nextQuery);
      } else {
        nextSearchParams.delete("q");
      }

      const nextSort = updates.sort ?? sortOption;
      if (nextSort === DEFAULT_LESSON_SORT) {
        nextSearchParams.delete("sort");
      } else {
        nextSearchParams.set("sort", nextSort);
      }

      setSearchParams(nextSearchParams, { replace: true });
    },
    [searchParams, searchQuery, setSearchParams, sortOption],
  );

  const displayedLessons = useMemo(() => {
    return sortLessons(filterLessonsByName(lessonsQuery.data ?? [], searchQuery), sortOption);
  }, [lessonsQuery.data, searchQuery, sortOption]);

  const batchLessons = useMemo(() => lessonsQuery.data ?? [], [lessonsQuery.data]);
  const skippedEvaluationLessonCount = useMemo(
    () => batchLessons.filter((lesson) => shouldSkipLessonInBatchAutomation(lesson)).length,
    [batchLessons],
  );
  const totalTaskCount = useMemo(
    () => batchLessons.reduce((total, lesson) => total + (lesson.taskCount ?? 0), 0),
    [batchLessons],
  );
  const errorMessage =
    (unitsQuery.isError ? getMessage(unitsQuery.error) : "") ||
    (lessonsQuery.isError ? getMessage(lessonsQuery.error) : "");

  return (
    <PageLayout
      title="שיעורי Classe"
      subtitle={unit?.name ?? "בחירת שיעור מתוך יחידת Classe"}
      breadcrumbs={[
        { label: "מקורות Classe", to: "/datasets" },
        { label: "יחידות", to: `/datasets/${datasetId}/units` },
        { label: "שיעורים" },
      ]}
      actions={<Button onClick={() => navigate(`/datasets/${datasetId}/units`)}>חזרה ליחידות</Button>}
    >
      {unitsQuery.isLoading || lessonsQuery.isLoading ? (
        <Alert type="info" showIcon title="טוען שיעורים..." />
      ) : null}
      {errorMessage ? <Alert type="error" showIcon title={errorMessage} /> : null}

      <section className="lessons-page__console panel">
        <div className="panel__head">
          <div className="lessons-page__console-head">
            <Typography.Title level={4} className="panel__title">
              בחירת שיעור לעיבוד Classe
            </Typography.Title>
            <Typography.Text className="lessons-page__console-copy">
              במסך Classe בוחרים שיעור מתוך היחידה, בודקים את כמות המשימות שלו,
              ורק אז עוברים למסך בחירת המשימות והפקת Moodle.
            </Typography.Text>
          </div>
          <Space wrap>
            <Tag color="blue">{`${batchLessons.length} שיעורים ביחידה`}</Tag>
            {skippedEvaluationLessonCount > 0 ? (
              <Tag color="gold">{`${skippedEvaluationLessonCount} שיעורי הערכה`}</Tag>
            ) : null}
            <Tag color="cyan">{`${totalTaskCount} משימות זמינות`}</Tag>
          </Space>
        </div>

        <div className="lessons-page__workflow">
          <article>
            <span>1</span>
            <strong>פותחים שיעור</strong>
            <p>הרשימה בנויה כשורות עבודה עם תמונה, סוג שיעור, מזהה וכמות משימות.</p>
          </article>
          <article>
            <span>2</span>
            <strong>מסננים משימות</strong>
            <p>בוחרים רק את המשימות שצריך להעביר לאוטומציית Moodle.</p>
          </article>
          <article>
            <span>3</span>
            <strong>מפיקים Moodle</strong>
            <p>המסך הבא מתמקד בעיבוד שיעור אחד ובבדיקה לפני יצירה.</p>
          </article>
        </div>
      </section>

      <LessonList
        lessons={displayedLessons}
        selectedLessonId=""
        selectedUnitName={unit?.name ?? ""}
        loading={unitsQuery.isLoading || lessonsQuery.isLoading}
        searchQuery={searchQuery}
        sortOption={sortOption}
        onSearchQueryChange={(nextQuery) => updateListParams({ q: nextQuery })}
        onSortOptionChange={(nextSort) => updateListParams({ sort: nextSort })}
        onSelectLesson={(lessonId) => navigate(`/datasets/${datasetId}/lessons/${lessonId}/tasks`)}
      />
    </PageLayout>
  );
}
