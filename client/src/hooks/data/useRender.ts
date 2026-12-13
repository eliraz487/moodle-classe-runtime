import { useMutation } from "@tanstack/react-query";
import type { RenderPayload } from "../../types/domain";
import type {
  MoodleQuestionSyncRequest,
  MoodleQuestionSyncResult,
  RenderParsedLessonResult,
  TemplateMbzBuildRequest,
  TemplateMbzBuildResult,
} from "../../functions/api/renderApi";
import { renderApi } from "../../functions/api/internalClients";
import type { RenderParsedLessonRequest } from "../../functions/api/renderApi";

type RenderModuleMutationInput = {
  payloads: RenderPayload[];
  datasetId?: string;
  lessonId?: string;
  lessonName?: string;
  unitId?: string;
  category?: string;
  debug?: boolean;
};

type RenderSplitMutationInput = {
  payloads: RenderPayload[];
  datasetId?: string;
  lessonId?: string;
  lessonName?: string;
  unitId?: string;
  debug?: boolean;
  splitOptions?: {
    pageStartIndex?: number;
    includeAreaOne?: boolean;
  };
};

export function useRenderModuleMutation() {
  return useMutation<string, Error, RenderModuleMutationInput>({
    mutationFn: (request) => renderApi.renderModuleXml(request),
  });
}

export function useRenderSplitMutation() {
  return useMutation<string, Error, RenderSplitMutationInput>({
    mutationFn: (request) => renderApi.renderSplitScreenXml(request),
  });
}

export function useRenderParsedLessonMutation() {
  return useMutation<RenderParsedLessonResult, Error, RenderParsedLessonRequest>({
    mutationFn: (request) => renderApi.renderParsedLesson(request),
  });
}

export function useBuildTemplateMbzMutation() {
  return useMutation<TemplateMbzBuildResult, Error, TemplateMbzBuildRequest>({
    mutationFn: (request) => renderApi.buildTemplateMbz(request),
  });
}

export function useSyncMoodleQuestionsMutation() {
  return useMutation<MoodleQuestionSyncResult, Error, MoodleQuestionSyncRequest>({
    mutationFn: (request) => renderApi.syncMoodleQuestions(request),
  });
}
