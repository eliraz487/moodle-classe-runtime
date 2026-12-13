import type { Task } from "../types/domain";
import { compareByNameWithFallback, comparePreferredId, filterByName, sortByOption } from "./listSortShared";

export type TaskSortOption = "task_id_asc" | "task_id_desc" | "task_name_asc" | "task_name_desc";

export const DEFAULT_TASK_SORT: TaskSortOption = "task_id_asc";

function compareTasksByBusinessId(left: Task, right: Task): number {

  const byTaskId = comparePreferredId(
    left.externalTaskId,
    left.id,
    right.externalTaskId,
    right.id,
  );

  if (byTaskId !== 0) {
    return byTaskId;
  }

  return left.index - right.index;
}

const sortComparators: Record<TaskSortOption, (left: Task, right: Task) => number> = {
  task_id_asc: (left, right) => compareTasksByBusinessId(left, right),
  task_id_desc: (left, right) => compareTasksByBusinessId(right, left),
  task_name_asc: (left, right) =>
    compareByNameWithFallback(left.title, right.title, compareTasksByBusinessId(left, right)),
  task_name_desc: (left, right) =>
    compareByNameWithFallback(right.title, left.title, compareTasksByBusinessId(right, left)),
};

export function normalizeTaskSortOption(value: string | null | undefined): TaskSortOption {
  switch (value) {
    case "task_id_desc":
    case "task_name_asc":
    case "task_name_desc":
    case "task_id_asc":
      return value;
    default:
      return DEFAULT_TASK_SORT;
  }
}

export function filterTasksByName(tasks: Task[], query: string): Task[] {
  return filterByName(tasks, query, (task) => task.title);
}

export function sortTasks(tasks: Task[], sortOption: TaskSortOption): Task[] {
 
  return sortByOption(tasks, sortOption, sortComparators);
}
