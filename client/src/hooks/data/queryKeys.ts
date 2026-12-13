export function createTaskIdsKey(taskIds: readonly string[]): string {
  const normalized = [...new Set(taskIds.map((taskId) => taskId.trim()).filter(Boolean))];
  normalized.sort((left, right) => left.localeCompare(right, "he", { sensitivity: "base" }));
  return normalized.join(",");
}

function datasetScopeKey(datasetId: string) {
  return ["datasets", "dataset", datasetId] as const;
}

export const datasetsQueryKeys = {
  all: () => ["datasets"] as const,
  list: () => ["datasets", "list"] as const,
  scope: datasetScopeKey,
  status: (datasetId: string) =>
    [...datasetScopeKey(datasetId), "status"] as const,
  units: (datasetId: string, externalUnitIdQuery: string) =>
    [...datasetScopeKey(datasetId), "units", externalUnitIdQuery] as const,
  lessons: (datasetId: string, unitId: string) =>
    [...datasetScopeKey(datasetId), "units", unitId, "lessons"] as const,
  lesson: (datasetId: string, lessonId: string) =>
    [...datasetScopeKey(datasetId), "lessons", lessonId] as const,
  tasks: (datasetId: string, lessonId: string) =>
    [...datasetScopeKey(datasetId), "lessons", lessonId, "tasks"] as const,
  taskPayloads: (datasetId: string, taskIdsKey: string) =>
    [...datasetScopeKey(datasetId), "taskPayloads", taskIdsKey] as const,
};
