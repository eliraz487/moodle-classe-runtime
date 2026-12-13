import { useCallback, useMemo, useState } from "react";
import {
  ArrowUpDown,
  CheckSquare2,
  ChevronLeft,
  Filter,
  PlayCircle,
  Search,
  Square,
} from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useLessonQuery, useTasksQuery } from "../hooks/data/useDatasets";
import { normalizeNameQuery } from "../functions/listQuery";
import {
  DEFAULT_TASK_SORT,
  filterTasksByName,
  normalizeTaskSortOption,
  sortTasks,
  type TaskSortOption,
} from "../functions/taskListSortAndFilter";
import { formatWidgetTypeLabel } from "../functions/widgetTypeLabel";

function getMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "שגיאה לא ידועה";
}

type TaskSelectionState = {
  key: string;
  ids: Set<string>;
};

const sortOptions: Array<{ label: string; value: TaskSortOption }> = [
  { label: "ID משימה עולה", value: "task_id_asc" },
  { label: "ID משימה יורד", value: "task_id_desc" },
  { label: "כותרת א-ת", value: "task_name_asc" },
  { label: "כותרת ת-א", value: "task_name_desc" },
];

export function TasksPage() {
  const navigate = useNavigate();
  const params = useParams<{ datasetId: string; lessonId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const datasetId = params.datasetId ?? "";
  const lessonId = params.lessonId ?? "";

  const searchQuery = normalizeNameQuery(searchParams.get("q"));
  const sortOption = normalizeTaskSortOption(searchParams.get("sort"));

  const tasksQuery = useTasksQuery(datasetId, lessonId, {
    enabled: Boolean(datasetId && lessonId),
  });

  const lessonQuery = useLessonQuery(datasetId, lessonId, {
    enabled: Boolean(datasetId && lessonId),
  });

  const selectionKey = `${datasetId}:${lessonId}`;
  const [selectionState, setSelectionState] = useState<TaskSelectionState>({
    key: "",
    ids: new Set(),
  });

  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const displayedTasks = useMemo(
    () => sortTasks(filterTasksByName(tasks, searchQuery), sortOption),
    [searchQuery, sortOption, tasks],
  );

  const defaultSelectedTaskIds = useMemo(() => new Set(tasks.map((task) => task.id)), [tasks]);
  const selectedTaskIds =
    selectionState.key === selectionKey ? selectionState.ids : defaultSelectedTaskIds;

  const selectedCount = selectedTaskIds.size;
  const visibleTaskIds = useMemo(
    () => displayedTasks.map((task) => task.id),
    [displayedTasks],
  );
  const visibleSelectedCount = useMemo(
    () => visibleTaskIds.filter((taskId) => selectedTaskIds.has(taskId)).length,
    [selectedTaskIds, visibleTaskIds],
  );
  const allVisibleSelected = visibleTaskIds.length > 0 && visibleSelectedCount === visibleTaskIds.length;
  const isFilteredView = displayedTasks.length !== tasks.length || Boolean(searchQuery);
  const selectedLessonName = lessonQuery.data?.name ?? lessonId;
  const lessonsPath = lessonQuery.data?.unitId
    ? `/datasets/${datasetId}/units/${lessonQuery.data.unitId}/lessons`
    : `/datasets/${datasetId}/units`;

  const updateSelectionFromCurrentBase = (updater: (base: Set<string>) => Set<string>) => {
    setSelectionState((previous) => {
      const base = previous.key === selectionKey ? previous.ids : new Set(defaultSelectedTaskIds);

      return {
        key: selectionKey,
        ids: updater(new Set(base)),
      };
    });
  };

  const updateListParams = useCallback(
    (updates: { q?: string; sort?: TaskSortOption }) => {
      const nextSearchParams = new URLSearchParams(searchParams);

      const nextQuery = normalizeNameQuery(updates.q ?? searchQuery);
      if (nextQuery) {
        nextSearchParams.set("q", nextQuery);
      } else {
        nextSearchParams.delete("q");
      }

      const nextSort = updates.sort ?? sortOption;
      if (nextSort === DEFAULT_TASK_SORT) {
        nextSearchParams.delete("sort");
      } else {
        nextSearchParams.set("sort", nextSort);
      }

      setSearchParams(nextSearchParams, { replace: true });
    },
    [searchParams, searchQuery, setSearchParams, sortOption],
  );

  const errorMessage =
    (tasksQuery.isError ? getMessage(tasksQuery.error) : "") ||
    (lessonQuery.isError ? getMessage(lessonQuery.error) : "");

  const onContinue = () => {
    const selectedIds = [...selectedTaskIds].join(",");
    const query = selectedIds ? `?taskIds=${encodeURIComponent(selectedIds)}` : "";
    navigate(`/datasets/${datasetId}/lessons/${lessonId}/automation${query}`);
  };

  const toggleAll = () => {
    if (visibleTaskIds.length === 0) {
      return;
    }

    updateSelectionFromCurrentBase((next) => {
      if (allVisibleSelected) {
        for (const taskId of visibleTaskIds) {
          next.delete(taskId);
        }
        return next;
      }

      for (const taskId of visibleTaskIds) {
        next.add(taskId);
      }
      return next;
    });
  };

  return (
    <div className="tasks-screen" dir="rtl">
      <header className="tasks-screen__header">
        <div className="tasks-screen__breadcrumbs">
          <button type="button" onClick={() => navigate("/datasets")}>
            מקורות Classe
          </button>
          <ChevronLeft aria-hidden="true" />
          <button type="button" onClick={() => navigate(`/datasets/${datasetId}/units`)}>
            יחידות לימוד
          </button>
          <ChevronLeft aria-hidden="true" />
          <button type="button" onClick={() => navigate(lessonsPath)}>
            שיעורים
          </button>
          <ChevronLeft aria-hidden="true" />
          <span>{selectedLessonName || "שיעור"}</span>
        </div>

        <div className="tasks-screen__topline">
          <div className="tasks-screen__title-block">
            <h1>בחירת משימות Classe</h1>
            <p>
              {selectedCount > 0
                ? `${selectedCount} משימות נבחרו`
                : "בחר משימות לעיבוד"}
            </p>
          </div>

          {selectedCount > 0 ? (
            <button type="button" className="tasks-screen__primary-action" onClick={onContinue}>
              <PlayCircle size={16} />
              <span>המשך לאוטומציה</span>
            </button>
          ) : null}
        </div>

        <div className="tasks-screen__search-row">
          <label className="tasks-screen__search-field">
            <Search size={16} />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => updateListParams({ q: event.target.value })}
              placeholder="חיפוש משימות..."
            />
          </label>

          <label className="tasks-screen__control-button tasks-screen__control-button--select">
            <ArrowUpDown size={16} />
            <span>מיון</span>
            <select
              aria-label="מיון משימות"
              value={sortOption}
              onChange={(event) =>
                updateListParams({ sort: event.target.value as TaskSortOption })
              }
            >
              {sortOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <button type="button" className="tasks-screen__control-button" disabled>
            <Filter size={16} />
            <span>סינון</span>
          </button>
        </div>
      </header>

      <main className="tasks-screen__content">
        {tasksQuery.isLoading || lessonQuery.isLoading ? (
          <div className="tasks-screen__notice">טוען משימות...</div>
        ) : null}

        {errorMessage ? <div className="tasks-screen__notice tasks-screen__notice--error">{errorMessage}</div> : null}

        <div className="tasks-screen__controls-bar">
          <button type="button" className="tasks-screen__toggle-all" onClick={toggleAll}>
            {allVisibleSelected ? (
              <>
                <CheckSquare2 size={16} />
                <span>{isFilteredView ? "בטל בחירה מהמוצגות" : "בטל בחירה מהכל"}</span>
              </>
            ) : (
              <>
                <Square size={16} />
                <span>{isFilteredView ? "בחר את המוצגות" : "בחר הכל"}</span>
              </>
            )}
          </button>

          <span className="tasks-screen__available-count">
            {displayedTasks.length === tasks.length
              ? `${tasks.length} משימות זמינות`
              : `${displayedTasks.length} מתוך ${tasks.length} מוצגות · ${visibleSelectedCount} נבחרו מתוך המוצגות`}
          </span>
        </div>

        <div className="tasks-screen__list">
          {displayedTasks.map((task) => {
            const isSelected = selectedTaskIds.has(task.id);
            const displayIndex =
              typeof task.index === "number" && Number.isFinite(task.index) ? task.index + 1 : "?";

            return (
              <article
                key={task.id}
                className={`tasks-screen__task-row${isSelected ? " tasks-screen__task-row--selected" : ""}`}
                onClick={() =>
                  updateSelectionFromCurrentBase((next) => {
                    if (next.has(task.id)) {
                      next.delete(task.id);
                    } else {
                      next.add(task.id);
                    }

                    return next;
                  })
                }
              >
                <button
                  type="button"
                  className="tasks-screen__checkbox"
                  onClick={(event) => {
                    event.stopPropagation();
                    updateSelectionFromCurrentBase((next) => {
                      if (next.has(task.id)) {
                        next.delete(task.id);
                      } else {
                        next.add(task.id);
                      }

                      return next;
                    });
                  }}
                  aria-label={isSelected ? "בטל בחירת משימה" : "בחר משימה"}
                >
                  {isSelected ? (
                    <CheckSquare2 size={20} className="tasks-screen__checkbox-icon tasks-screen__checkbox-icon--active" />
                  ) : (
                    <Square size={20} className="tasks-screen__checkbox-icon" />
                  )}
                </button>

                <div className="tasks-screen__task-index">{displayIndex}</div>

                <div className="tasks-screen__task-copy">
                  <h4>{task.title}</h4>
                  <p>מזהה: {task.externalTaskId || task.id}</p>
                </div>

                <div className="tasks-screen__task-primary">
                  <span>{formatWidgetTypeLabel(task.taskType || "unknown")}</span>
                </div>

                <div className="tasks-screen__task-payload">
                  <strong>{task.payloadItemCount ?? 0}</strong>
                  <span>פריטים</span>
                </div>

                <div className="tasks-screen__task-widgets">
                  {(task.widgetTypes ?? []).map((type) => (
                    <span key={`${task.id}:${type}`} className="tasks-screen__widget-chip">
                      {formatWidgetTypeLabel(type)}
                    </span>
                  ))}
                </div>
              </article>
            );
          })}

          {!tasksQuery.isLoading && displayedTasks.length === 0 ? (
            <div className="tasks-screen__empty">
              לא נמצאו משימות עבור הסינון הנוכחי.
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
