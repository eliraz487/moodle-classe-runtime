import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  DatasetStatusDetails,
  DatasetSummary,
  Lesson,
  Task,
  TaskPayloadResponse,
  Unit,
} from "../../types/domain";
import { datasetsApi } from "../../functions/api/internalClients";
import { datasetsQueryKeys } from "./queryKeys";

type QueryRefetchInterval =
  | number
  | false
  | ((query: unknown) => number | false | undefined);

type BaseQueryOptions = {
  enabled?: boolean;
  refetchInterval?: QueryRefetchInterval;
};

export function getDatasetsListQueryOptions() {
  return {
    queryKey: datasetsQueryKeys.list(),
    queryFn: () => datasetsApi.listDatasets(),
  };
}

export function getDatasetStatusQueryOptions(datasetId: string) {
  return {
    queryKey: datasetsQueryKeys.status(datasetId),
    queryFn: () => datasetsApi.getDatasetStatus(datasetId),
  };
}

export function getUnitsQueryOptions(datasetId: string, externalUnitIdQuery?: string) {
  const normalizedExternalUnitIdQuery = (externalUnitIdQuery ?? "").trim();

  return {
    queryKey: datasetsQueryKeys.units(datasetId, normalizedExternalUnitIdQuery),
    queryFn: () =>
      datasetsApi.fetchUnits(datasetId, {
        externalUnitIdQuery: normalizedExternalUnitIdQuery,
      }),
  };
}

export function getLessonsQueryOptions(datasetId: string, unitId: string) {
  return {
    queryKey: datasetsQueryKeys.lessons(datasetId, unitId),
    queryFn: () => datasetsApi.fetchLessons(datasetId, unitId),
  };
}

export function getLessonQueryOptions(datasetId: string, lessonId: string) {
  return {
    queryKey: datasetsQueryKeys.lesson(datasetId, lessonId),
    queryFn: () => datasetsApi.fetchLesson(datasetId, lessonId),
  };
}

export function getTasksQueryOptions(datasetId: string, lessonId: string) {
  return {
    queryKey: datasetsQueryKeys.tasks(datasetId, lessonId),
    queryFn: () => datasetsApi.fetchTasks(datasetId, lessonId),
  };
}

export function useDatasetsQuery(options?: BaseQueryOptions) {
  return useQuery<DatasetSummary[], Error>({
    ...getDatasetsListQueryOptions(),
    enabled: options?.enabled ?? true,
    refetchInterval: options?.refetchInterval,
  });
}

export function useDatasetStatusQuery(datasetId: string, options?: BaseQueryOptions) {
  return useQuery<DatasetStatusDetails, Error>({
    ...getDatasetStatusQueryOptions(datasetId),
    enabled: options?.enabled ?? Boolean(datasetId),
    refetchInterval: options?.refetchInterval,
  });
}

export function useUnitsQuery(
  datasetId: string,
  externalUnitIdQuery?: string,
  options?: BaseQueryOptions,
) {
  return useQuery<Unit[], Error>({
    ...getUnitsQueryOptions(datasetId, externalUnitIdQuery),
    enabled: options?.enabled ?? Boolean(datasetId),
    refetchInterval: options?.refetchInterval,
  });
}

export function useLessonsQuery(datasetId: string, unitId: string, options?: BaseQueryOptions) {
  return useQuery<Lesson[], Error>({
    ...getLessonsQueryOptions(datasetId, unitId),
    enabled: options?.enabled ?? Boolean(datasetId && unitId),
    refetchInterval: options?.refetchInterval,
  });
}

export function useLessonQuery(datasetId: string, lessonId: string, options?: BaseQueryOptions) {
  return useQuery<Lesson, Error>({
    ...getLessonQueryOptions(datasetId, lessonId),
    enabled: options?.enabled ?? Boolean(datasetId && lessonId),
    refetchInterval: options?.refetchInterval,
  });
}

export function useTasksQuery(datasetId: string, lessonId: string, options?: BaseQueryOptions) {
  return useQuery<Task[], Error>({
    ...getTasksQueryOptions(datasetId, lessonId),
    enabled: options?.enabled ?? Boolean(datasetId && lessonId),
    refetchInterval: options?.refetchInterval,
  });
}

export function useDeleteDatasetMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (datasetId: string) => datasetsApi.deleteDataset(datasetId),
    onSuccess: async (_result, datasetId) => {
      await queryClient.invalidateQueries({
        queryKey: datasetsQueryKeys.list(),
      });
      queryClient.removeQueries({
        queryKey: datasetsQueryKeys.scope(datasetId),
      });
    },
  });
}

type TaskPayloadMutationInput = {
  datasetId: string;
  taskIds: string[];
  lessonId?: string;
};

export function useTaskPayloadsMutation() {
  return useMutation<TaskPayloadResponse, Error, TaskPayloadMutationInput>({
    mutationFn: ({ datasetId, taskIds, lessonId }) =>
      datasetsApi.fetchTaskPayloads(datasetId, taskIds, { lessonId }),
  });
}

export function getImportStatusPollingInterval(query: unknown) {
  const data = (query as { state?: { data?: DatasetStatusDetails } })?.state?.data;
  if (!data) {
    return 2000;
  }

  if (data.status === "failed") {
    return false;
  }

  if (data.status !== "ready") {
    return 2000;
  }

  return false;
}
