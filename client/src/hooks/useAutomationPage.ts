import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { UseMutationResult } from "@tanstack/react-query";
import {
  getLessonQueryOptions,
  getLessonsQueryOptions,
} from "./data/useDatasets";
import type { ParsedLesson, RenderPayload, SplitScreenPage } from "../types/domain";

// ---------------------------------------------------------------------------
// useNextLesson
// ---------------------------------------------------------------------------

export type UseNextLessonResult = {
  nextLessonId: string;
  nextLessonName: string;
};

export function useNextLesson(
  datasetId: string,
  lessonId: string,
): UseNextLessonResult {
  const queryClient = useQueryClient();
  const [nextLessonId, setNextLessonId] = useState<string>("");
  const [nextLessonName, setNextLessonName] = useState<string>("");

  useEffect(() => {
    let active = true;

    const resolveNextLesson = async () => {
      if (!active) return;
      setNextLessonId("");
      setNextLessonName("");

      if (!datasetId || !lessonId) {
        return;
      }

      try {
        const currentLesson = await queryClient.fetchQuery(
          getLessonQueryOptions(datasetId, lessonId),
        );
        const currentUnitId = currentLesson.unitId?.trim();

        if (!active) return;
        if (!currentUnitId) {
          setNextLessonId("");
          setNextLessonName("");
          return;
        }

        const lessons = await queryClient.fetchQuery(
          getLessonsQueryOptions(datasetId, currentUnitId),
        );
        if (!active) return;

        const orderedLessons = [...lessons];
        const currentIndex = orderedLessons.findIndex(
          (lesson) =>
            lesson.id === currentLesson.id ||
            lesson.id === lessonId ||
            (currentLesson.externalLessonId &&
              lesson.externalLessonId === currentLesson.externalLessonId),
        );

        const nextLesson = currentIndex >= 0 ? orderedLessons[currentIndex + 1] : null;
        setNextLessonId(nextLesson?.id ?? "");
        setNextLessonName(nextLesson?.name ?? "");
      } catch {
        if (!active) return;
        setNextLessonId("");
        setNextLessonName("");
      }
    };

    void resolveNextLesson();

    return () => {
      active = false;
    };
  }, [datasetId, lessonId, queryClient]);

  return { nextLessonId, nextLessonName };
}

// ---------------------------------------------------------------------------
// useAutoRender
// ---------------------------------------------------------------------------

export function useAutoRender(
  datasetId: string,
  lessonId: string,
  selectedTaskIdsKey: string,
  selectedTaskIds: string[],
  allowEmptySelection: boolean,
  renderFromSource: (options: RenderFromSourceOptions) => Promise<RenderFromSourceResponse>,
): void {
  const autoRenderKeyRef = useRef<string>("");

  useEffect(() => {
    if (!datasetId || !lessonId || (selectedTaskIds.length === 0 && !allowEmptySelection)) {
      autoRenderKeyRef.current = "";
      return;
    }

    const autoRenderKey = `${datasetId}:${lessonId}:${selectedTaskIdsKey}`;
    if (autoRenderKeyRef.current === autoRenderKey) {
      return;
    }

    autoRenderKeyRef.current = autoRenderKey;
    void renderFromSource({ confirmDiscard: false, preserveView: true, trigger: "auto" });
  }, [allowEmptySelection, datasetId, lessonId, renderFromSource, selectedTaskIds.length, selectedTaskIdsKey]);
}

// ---------------------------------------------------------------------------
// useRenderFromSource
// ---------------------------------------------------------------------------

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

type RenderParsedLessonMutationInput = {
  category?: string;
  parsedLesson: ParsedLesson;
  splitOptions?: {
    includeAreaOne?: boolean;
    pageStartIndex?: number;
  };
};

type EnsurePayloadContextResult = {
  mode: "payloads";
  payloads: RenderPayload[];
  category: string;
  datasetId?: string;
  lessonId?: string;
  lessonName?: string;
  unitId?: string;
};
type EnsureParsedLessonContextResult = {
  mode: "parsedLesson";
  category: string;
  parsedLesson: ParsedLesson;
  questionCount: number;
};
type EnsureContextResult = EnsurePayloadContextResult | EnsureParsedLessonContextResult;
type EnsureContextFn = () => Promise<EnsureContextResult>;

export type RenderFromSourceDirtyState = {
  moduleDirty: boolean;
  splitDirty: boolean;
  pageStartIndex: number;
  includeAreaOne: boolean;
  debugMode: boolean;
};

export type RenderFromSourceOptions = {
  confirmDiscard: boolean;
  preserveView?: boolean;
  trigger: "auto" | "manual";
};

export type RenderFromSourceResponse =
  | {
      status: "success";
      moduleXml: string;
      splitPages: SplitScreenPage[];
      splitXml: string;
    }
  | {
      status: "cancelled";
    }
  | {
      message: string;
      status: "error";
    };

type UseRenderFromSourceCallbacks = {
  setLoading: Dispatch<SetStateAction<boolean>>;
  setErrorMessage: Dispatch<SetStateAction<string>>;
  setModuleXml: Dispatch<SetStateAction<string>>;
  setModuleEdits: Dispatch<SetStateAction<Record<string, string>>>;
  setSplitXml: Dispatch<SetStateAction<string>>;
  setSplitPages: Dispatch<SetStateAction<SplitScreenPage[]>>;
  setSplitBasePages: Dispatch<SetStateAction<SplitScreenPage[]>>;
  setXmlMode: Dispatch<SetStateAction<"module" | "split" | "json" | "moodle">>;
  setSplitViewMode: Dispatch<SetStateAction<"preview" | "edit">>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  appendLog: (message: string) => void;
  cloneSplitPages: (pages: SplitScreenPage[]) => SplitScreenPage[];
  parseSplitScreenXml: (xml: string) => SplitScreenPage[];
  renumberPages: (pages: SplitScreenPage[], startIndex: number) => SplitScreenPage[];
  confirmDiscardEdits: (scopeLabel: string) => Promise<boolean>;
};

export type UseRenderFromSourceResult = {
  renderFromSource: (options: RenderFromSourceOptions) => Promise<RenderFromSourceResponse>;
};

export function useRenderFromSource(
  ensureContext: EnsureContextFn,
  renderModuleMutation: UseMutationResult<string, Error, RenderModuleMutationInput, unknown>,
  renderSplitMutation: UseMutationResult<string, Error, RenderSplitMutationInput, unknown>,
  renderParsedLessonMutation: UseMutationResult<
    { moduleXml: string; splitXml: string },
    Error,
    RenderParsedLessonMutationInput,
    unknown
  >,
  dirtyState: RenderFromSourceDirtyState,
  callbacks: UseRenderFromSourceCallbacks,
): UseRenderFromSourceResult {
  const renderSettingsRef = useRef({
    pageStartIndex: dirtyState.pageStartIndex,
    includeAreaOne: dirtyState.includeAreaOne,
    debugMode: dirtyState.debugMode,
  });
  renderSettingsRef.current = {
    pageStartIndex: dirtyState.pageStartIndex,
    includeAreaOne: dirtyState.includeAreaOne,
    debugMode: dirtyState.debugMode,
  };

  const dirtyRef = useRef({
    moduleDirty: dirtyState.moduleDirty,
    splitDirty: dirtyState.splitDirty,
  });
  dirtyRef.current = {
    moduleDirty: dirtyState.moduleDirty,
    splitDirty: dirtyState.splitDirty,
  };

  // Stable ref for callbacks — prevents renderFromSource from changing identity
  // every render and thereby re-triggering the auto-render effect.
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const renderFromSource = useCallback(
    async (options: RenderFromSourceOptions): Promise<RenderFromSourceResponse> => {
      const { moduleDirty: currentModuleDirty, splitDirty: currentSplitDirty } = dirtyRef.current;
      const {
        pageStartIndex: currentPageStartIndex,
        includeAreaOne: currentIncludeAreaOne,
        debugMode: currentDebugMode,
      } = renderSettingsRef.current;
      const cb = callbacksRef.current;

      if (options.confirmDiscard && (currentModuleDirty || currentSplitDirty)) {
        const confirmed = await cb.confirmDiscardEdits("מודול/Split");
        if (!confirmed) {
          return { status: "cancelled" };
        }
      }

      cb.setLoading(true);
      cb.setErrorMessage("");

      try {
        const context = await ensureContext();
        let nextModuleXml = "";
        let nextSplitXml = "";
        let logMessage = "";

        if (context.mode === "parsedLesson") {
          const renderedLesson = await renderParsedLessonMutation.mutateAsync({
            category: context.category,
            parsedLesson: context.parsedLesson,
            splitOptions: {
              includeAreaOne: currentIncludeAreaOne,
              pageStartIndex: currentPageStartIndex,
            },
          });

          nextModuleXml = renderedLesson.moduleXml;
          nextSplitXml = renderedLesson.splitXml;
          logMessage =
            options.trigger === "auto"
              ? `הופקו XML מודול ו-Split עבור ${context.questionCount} פריטי מקור`
              : `בוצעה חזרה למקור עבור ${context.questionCount} פריטי מקור`;
        } else {
          const {
            payloads,
            category: resolvedCategory,
            datasetId,
            lessonId,
            lessonName,
            unitId,
          } = context;

          [nextModuleXml, nextSplitXml] = await Promise.all([
            renderModuleMutation.mutateAsync({
              payloads,
              datasetId,
              lessonId,
              lessonName,
              unitId,
              category: resolvedCategory,
              debug: currentDebugMode,
            }),
            renderSplitMutation.mutateAsync({
              payloads,
              datasetId,
              lessonId,
              lessonName,
              unitId,
              debug: currentDebugMode,
              splitOptions: {
                pageStartIndex: currentPageStartIndex,
                includeAreaOne: currentIncludeAreaOne,
              },
            }),
          ]);

          logMessage =
            options.trigger === "auto"
              ? `הופקו XML מודול ו-Split עבור ${payloads.length} payloads`
              : `בוצעה חזרה למקור עבור ${payloads.length} payloads`;
        }

        const parsedPages = cb.renumberPages(
          cb.parseSplitScreenXml(nextSplitXml),
          currentPageStartIndex,
        );
        const clonedPages = cb.cloneSplitPages(parsedPages);

        cb.setModuleXml(nextModuleXml);
        cb.setModuleEdits({});
        cb.setSplitXml(nextSplitXml);
        cb.setSplitPages(clonedPages);
        cb.setSplitBasePages(cb.cloneSplitPages(parsedPages));
        if (!options.preserveView) {
          cb.setXmlMode("split");
          cb.setSplitViewMode("preview");
        }
        cb.setSettingsOpen(false);

        cb.appendLog(logMessage);
        return {
          moduleXml: nextModuleXml,
          splitPages: clonedPages,
          splitXml: nextSplitXml,
          status: "success",
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "שגיאה לא ידועה";
        cb.setErrorMessage(message);
        cb.appendLog(`שגיאת אוטומציה: ${message}`);
        return {
          message,
          status: "error",
        };
      } finally {
        cb.setLoading(false);
      }
    },
    [ensureContext, renderModuleMutation, renderParsedLessonMutation, renderSplitMutation],
  );

  return { renderFromSource };
}
