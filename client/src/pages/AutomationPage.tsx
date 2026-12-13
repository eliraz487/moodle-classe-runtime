import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  useAutoRender,
  useNextLesson,
  useRenderFromSource,
} from "../hooks/useAutomationPage";
import {
  AlertCircle,
  Bug,
  ChevronLeft,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  LoaderCircle,
  PencilLine,
  RefreshCw,
  Settings2,
  SkipForward,
} from "lucide-react";
import { Alert, Modal, Popover } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  getDatasetStatusQueryOptions,
  getLessonQueryOptions,
  getTasksQueryOptions,
  getUnitsQueryOptions,
  useLessonQuery,
  useTaskPayloadsMutation,
} from "../hooks/data/useDatasets";
import {
  useRenderModuleMutation,
  useRenderParsedLessonMutation,
  useRenderSplitMutation,
} from "../hooks/data/useRender";
import { DebugPanel } from "../components/automation/DebugPanel";
import { ModuleXmlEditor } from "../components/editor/ModuleXmlEditor";
import { ModuleQuestionsPreview } from "../components/preview/ModuleQuestionsPreview";
import { MoodleImportGuide } from "../components/automation/MoodleImportGuide";
import { SplitPagesPreview } from "../components/preview/SplitPagesPreview";
import { SplitXmlEditor } from "../components/editor/SplitXmlEditor";
import { XmlPreview } from "../components/preview/XmlPreview";
import type {
  CsvParseError,
  LessonDiagnostics,
  RenderPayload,
  SplitScreenPage,
  Task,
  TaskPayloadResponse,
} from "../types/domain";
import type { ModuleEditMap } from "../types/moduleEditor";
import {
  groupModuleQuestionsByPage,
} from "../functions/automationPageMapping";
import {
  applyModuleEdits,
  parseModuleXmlToEditableModel,
  sanitizeEditableHtml,
} from "../functions/moduleXmlEditor";
import { parseManualPayloadSource } from "../functions/manualPayloadSource";
import { buildSplitScreenXml, parseSplitScreenXml, renumberPages } from "../functions/splitXml";

type XmlMode = "module" | "split" | "json" | "moodle";
type EditorMode = "file" | "edit" | "preview";
type SplitViewMode = "preview" | "edit";
type ParsedLessonSourceState = NonNullable<TaskPayloadResponse["parsedLessonSource"]>;

function getMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "שגיאה לא ידועה";
}

function parseTaskIdsFromQuery(value: string | null): string[] {
  if (!value) {
    return [];
  }

  return [...new Set(value.split(",").map((entry) => entry.trim()).filter(Boolean))];
}

function parseXmlModeFromQuery(value: string | null): XmlMode {
  if (value === "module" || value === "split" || value === "json" || value === "moodle") {
    return value;
  }

  return "split";
}

function downloadXml(filename: string, xml: string): void {
  const blob = new Blob([xml], { type: "text/xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = filename;
  anchor.click();

  URL.revokeObjectURL(url);
}

function buildAutomationCategory(unitName: string, lessonName: string): string {
  const normalizedUnitName = unitName.trim();
  const normalizedLessonName = lessonName.trim();

  if (normalizedUnitName && normalizedLessonName) {
    return `${normalizedUnitName} + ${normalizedLessonName}`;
  }

  return normalizedUnitName || normalizedLessonName || "כללי";
}

function trimForSummary(value: string, maxLength = 88): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildSelectedTaskSummary(tasks: Task[], selectedTaskIds: string[]): string {
  const selectedTasks = tasks.filter((task) => selectedTaskIds.includes(task.id));
  if (selectedTasks.length === 0) {
    return "המשימות שנבחרו יופיעו כאן לאחר טעינת הקלט.";
  }

  const previewTitles = selectedTasks.slice(0, 2).map((task) => trimForSummary(task.title, 56));
  if (selectedTasks.length <= 2) {
    return previewTitles.join(" · ");
  }

  return `${previewTitles.join(" · ")} · ועוד ${selectedTasks.length - 2} משימות`;
}

function cloneSplitPages(pages: SplitScreenPage[]): SplitScreenPage[] {
  return pages.map((page) => ({
    ...page,
    items: page.items.map((item) => ({ ...item })),
  }));
}

function countSplitChanges(basePages: SplitScreenPage[], currentPages: SplitScreenPage[]): number {
  if (basePages.length === 0 && currentPages.length === 0) {
    return 0;
  }

  let changes = 0;
  const maxPages = Math.max(basePages.length, currentPages.length);

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const basePage = basePages[pageIndex];
    const currentPage = currentPages[pageIndex];

    if (!basePage || !currentPage) {
      changes += 1;
      continue;
    }

    if (
      basePage.pageNumber !== currentPage.pageNumber ||
      basePage.sourcePayloadIndex !== currentPage.sourcePayloadIndex ||
      basePage.sourceSlide !== currentPage.sourceSlide
    ) {
      changes += 1;
    }

    const maxItems = Math.max(basePage.items.length, currentPage.items.length);
    for (let itemIndex = 0; itemIndex < maxItems; itemIndex += 1) {
      const baseItem = basePage.items[itemIndex];
      const currentItem = currentPages[pageIndex]?.items[itemIndex];

      if (!baseItem || !currentItem) {
        changes += 1;
        continue;
      }

      if (
        baseItem.id !== currentItem.id ||
        baseItem.widgetType !== currentItem.widgetType ||
        baseItem.area !== currentItem.area ||
        baseItem.index !== currentItem.index ||
        baseItem.html !== currentItem.html
      ) {
        changes += 1;
      }
    }
  }

  return changes;
}

function confirmDiscardEdits(scopeLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    Modal.confirm({
      title: `יש שינויים לא מיוצאים ב-${scopeLabel}`,
      content: "Render חדש ידרוס את העריכות הקיימות. להמשיך?",
      okText: "המשך ודרוס",
      cancelText: "ביטול",
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}

function countRenderInputItems(payloads: RenderPayload[]): number {
  return payloads.reduce((total, payload) => {
    const results = Array.isArray(payload.results) ? payload.results.length : 0;
    return total + results;
  }, 0);
}

function countParsedLessonQuestions(source: ParsedLessonSourceState | null): number {
  if (!source) {
    return 0;
  }

  return source.parsedLesson.pages.reduce((total, page) => total + page.questions.length, 0);
}

function buildDebugBannerMessage(
  errorMessage: string,
  rejectedTasks: Array<{ taskId: string; reason: string }>,
  parseErrors: CsvParseError[],
): { title: string; text: string } | null {
  if (errorMessage) {
    return {
      title: "שגיאת אוטומציה",
      text: errorMessage,
    };
  }

  if (rejectedTasks.length > 0) {
    return {
      title: `משימה ${rejectedTasks[0]?.taskId} נדחתה`,
      text: rejectedTasks[0]?.reason ?? "לא זוהתה סיבה.",
    };
  }

  if (parseErrors.length > 0) {
    return {
      title: `שגיאת parse בשורה ${parseErrors[0]?.row ?? "?"}`,
      text: parseErrors[0]?.message ?? "נכשלה קריאת קלט.",
    };
  }

  return null;
}

export function AutomationPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const params = useParams<{ datasetId: string; lessonId: string }>();
  const datasetId = params.datasetId ?? "";
  const lessonId = params.lessonId ?? "";
  const [searchParams] = useSearchParams();

  const selectedTaskIds = useMemo(
    () => parseTaskIdsFromQuery(searchParams.get("taskIds")),
    [searchParams],
  );
  const xmlModeFromQuery = useMemo(
    () => parseXmlModeFromQuery(searchParams.get("view") ?? searchParams.get("tab")),
    [searchParams],
  );
  const selectedTaskIdsKey = useMemo(() => selectedTaskIds.join(","), [selectedTaskIds]);
  const lessonQuery = useLessonQuery(datasetId, lessonId, {
    enabled: Boolean(datasetId && lessonId),
  });

  const [tasks, setTasks] = useState<Task[]>([]);
  const tasksLoadedRef = useRef<boolean>(false);
  const [category, setCategory] = useState<string>("");
  const [pageStartIndex, setPageStartIndex] = useState<number>(1);
  const [includeAreaOne, setIncludeAreaOne] = useState<boolean>(true);
  const [debugMode, setDebugMode] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

  const [moduleXml, setModuleXml] = useState<string>("");
  const [splitXml, setSplitXml] = useState<string>("");
  const [splitPages, setSplitPages] = useState<SplitScreenPage[]>([]);
  const [splitBasePages, setSplitBasePages] = useState<SplitScreenPage[]>([]);
  const [xmlMode, setXmlMode] = useState<XmlMode>(xmlModeFromQuery);
  const [moduleEditorMode, setModuleEditorMode] = useState<EditorMode>("edit");
  const [splitViewMode, setSplitViewMode] = useState<SplitViewMode>("preview");
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>("");

  const [moduleEdits, setModuleEdits] = useState<ModuleEditMap>({});
  const [debugPayloads, setDebugPayloads] = useState<RenderPayload[]>([]);
  const [debugParsedLessonSource, setDebugParsedLessonSource] = useState<ParsedLessonSourceState | null>(null);
  const [manualPayloads, setManualPayloads] = useState<RenderPayload[]>([]);
  const [manualSourceLabel, setManualSourceLabel] = useState<string>("");
  const [manualJsonDraft, setManualJsonDraft] = useState<string>("");
  const [manualSourceError, setManualSourceError] = useState<string>("");
  const [debugLogs, setDebugLogs] = useState<string[]>([]);
  const [rejectedTasks, setRejectedTasks] = useState<Array<{ taskId: string; reason: string }>>(
    [],
  );
  const [parseErrors, setParseErrors] = useState<CsvParseError[]>([]);
  const { nextLessonId, nextLessonName } = useNextLesson(datasetId, lessonId);
  const [nextLessonLoading, setNextLessonLoading] = useState<boolean>(false);

  const taskPayloadsMutation = useTaskPayloadsMutation();
  const renderModuleMutation = useRenderModuleMutation();
  const renderSplitMutation = useRenderSplitMutation();
  const renderParsedLessonMutation = useRenderParsedLessonMutation();
  const hasManualSource = manualPayloads.length > 0;
  const allowContentOnlyAutomation = false;

  useEffect(() => {
    setTasks([]);
    tasksLoadedRef.current = false;
    setParseErrors([]);
    setCategory("");
  }, [datasetId, lessonId]);

  useEffect(() => {
    setModuleXml("");
    setSplitXml("");
    setSplitPages([]);
    setSplitBasePages([]);
    setModuleEdits({});
    setDebugPayloads([]);
    setDebugParsedLessonSource(null);
    setManualPayloads([]);
    setManualSourceLabel("");
    setManualJsonDraft("");
    setManualSourceError("");
    setRejectedTasks([]);
    setErrorMessage("");
    setXmlMode(xmlModeFromQuery);
    setSplitViewMode("preview");
    setLoading(Boolean(datasetId && lessonId && (selectedTaskIds.length > 0 || allowContentOnlyAutomation)));
  }, [allowContentOnlyAutomation, datasetId, lessonId, selectedTaskIds.length, selectedTaskIdsKey, xmlModeFromQuery]);

  const moduleEditorModel = useMemo(() => parseModuleXmlToEditableModel(moduleXml), [moduleXml]);
  const moduleFieldBaseValueById = useMemo(
    () =>
      new Map(
        moduleEditorModel.fields.map((field) => [field.id, sanitizeEditableHtml(field.value)]),
      ),
    [moduleEditorModel],
  );

  const moduleDirty = Object.keys(moduleEdits).length > 0;
  const moduleEditedXml = useMemo(
    () => applyModuleEdits(moduleXml, moduleEditorModel, moduleEdits),
    [moduleEdits, moduleEditorModel, moduleXml],
  );
  const modulePreviewModel = useMemo(
    () => parseModuleXmlToEditableModel(moduleEditedXml),
    [moduleEditedXml],
  );

  const splitExportXml = useMemo(() => {
    if (splitPages.length > 0) {
      return buildSplitScreenXml(splitPages);
    }

    return splitXml;
  }, [splitPages, splitXml]);

  const splitPreviewState = useMemo(() => {
    if (splitPages.length > 0) {
      return { pages: splitPages, parseError: "" };
    }

    if (!splitExportXml.trim()) {
      return { pages: [] as SplitScreenPage[], parseError: "" };
    }

    try {
      return {
        pages: parseSplitScreenXml(splitExportXml),
        parseError: "",
      };
    } catch (error) {
      return {
        pages: [] as SplitScreenPage[],
        parseError: getMessage(error),
      };
    }
  }, [splitExportXml, splitPages]);

  const splitChangedCount = useMemo(
    () => countSplitChanges(splitBasePages, splitPages),
    [splitBasePages, splitPages],
  );
  const splitDirty = splitChangedCount > 0;
  const hasUnsavedChanges = moduleDirty || splitDirty;
  const restoreDisabled = loading || (!hasManualSource && selectedTaskIds.length === 0 && !allowContentOnlyAutomation);

  const modulePageGroups = useMemo(
    () => groupModuleQuestionsByPage(modulePreviewModel),
    [modulePreviewModel],
  );
  const totalDirtyCount = Object.keys(moduleEdits).length + splitChangedCount;
  const inputPayloadCount = useMemo(
    () =>
      debugParsedLessonSource
        ? countParsedLessonQuestions(debugParsedLessonSource)
        : countRenderInputItems(debugPayloads),
    [debugParsedLessonSource, debugPayloads],
  );
  const manualPayloadCount = useMemo(() => countRenderInputItems(manualPayloads), [manualPayloads]);
  const inputJsonText = useMemo(
    () =>
      debugParsedLessonSource
        ? JSON.stringify(debugParsedLessonSource, null, 2)
        : debugPayloads.length > 0
          ? JSON.stringify(debugPayloads, null, 2)
          : "",
    [debugParsedLessonSource, debugPayloads],
  );
  const hasAutomationOutput =
    moduleXml.trim().length > 0 ||
    splitXml.trim().length > 0 ||
    splitPages.length > 0 ||
    debugPayloads.length > 0;
  const showLoadingState = loading && !hasAutomationOutput;
  const worksheetExaminerInstructions = useMemo(() => {
    const parsedMeta = debugParsedLessonSource?.parsedLesson.meta;
    const workTitle =
      parsedMeta?.lessonName?.trim() ||
      lessonQuery.data?.name?.trim() ||
      "";
    const numbering =
      parsedMeta?.lessonNumber?.trim() ||
      (typeof lessonQuery.data?.index === "number" ? String(lessonQuery.data.index) : "");

    if (
      !workTitle &&
      !(parsedMeta?.cluster?.trim()) &&
      !(parsedMeta?.pair?.trim()) &&
      !numbering
    ) {
      return undefined;
    }

    return {
      workTitle: workTitle || null,
      cluster: parsedMeta?.cluster?.trim() || null,
      lessonType: parsedMeta?.lessonType?.trim() || lessonQuery.data?.lessonSectionType?.trim() || null,
      pair: parsedMeta?.pair?.trim() || null,
      unitName: parsedMeta?.unitName?.trim() || null,
      numbering: numbering || null,
    };
  }, [
    debugParsedLessonSource,
    lessonQuery.data?.index,
    lessonQuery.data?.lessonSectionType,
    lessonQuery.data?.name,
  ]);

  useEffect(() => {
    if (!hasUnsavedChanges) {
      return undefined;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const appendLog = useCallback((message: string) => {
    const now = new Date().toLocaleTimeString("he-IL", { hour12: false });
    setDebugLogs((previous) => [`[${now}] ${message}`, ...previous].slice(0, 120));
  }, []);

  const activateManualSource = useCallback(
    (payloads: RenderPayload[], label: string, rawJson?: string) => {
      setManualPayloads(payloads);
      setManualSourceLabel(label);
      setManualSourceError("");
      setRejectedTasks([]);
      setDebugPayloads(payloads);
      setDebugParsedLessonSource(null);
      if (typeof rawJson === "string") {
        setManualJsonDraft(rawJson);
      }
      appendLog(`נטען מקור JSON ידני: ${label} (${payloads.length} payloads)`);
    },
    [appendLog],
  );

  const clearManualSource = useCallback(() => {
    if (!hasManualSource) {
      return;
    }

    setManualPayloads([]);
    setManualSourceLabel("");
    setManualSourceError("");
    setRejectedTasks([]);
    setDebugPayloads([]);
    setDebugParsedLessonSource(null);
    appendLog("מקור JSON ידני נוקה");
  }, [appendLog, hasManualSource]);

  const loadManualSourceFromText = useCallback(() => {
    setManualSourceError("");
    try {
      const payloads = parseManualPayloadSource(manualJsonDraft);
      activateManualSource(payloads, "JSON מודבק", manualJsonDraft);
    } catch (error) {
      const message = getMessage(error);
      setManualSourceError(message);
      appendLog(`טעינת JSON ידני נכשלה: ${message}`);
    }
  }, [activateManualSource, appendLog, manualJsonDraft]);

  const onManualJsonFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";

      if (!file) {
        return;
      }

      setManualSourceError("");
      try {
        const rawJson = await file.text();
        const payloads = parseManualPayloadSource(rawJson);
        activateManualSource(payloads, file.name, rawJson);
      } catch (error) {
        const message = getMessage(error);
        setManualSourceError(message);
        appendLog(`טעינת הקובץ ${file.name} נכשלה: ${message}`);
      }
    },
    [activateManualSource, appendLog],
  );

  const ensureContext = useCallback(
    async () => {
      if (!datasetId || !lessonId) {
        throw new Error("חסרים datasetId או lessonId בנתיב");
      }

      const [lesson, units] = await Promise.all([
        queryClient.fetchQuery(getLessonQueryOptions(datasetId, lessonId)),
        queryClient.fetchQuery(getUnitsQueryOptions(datasetId)),
      ]);
      if (!hasManualSource && selectedTaskIds.length === 0) {
        throw new Error("לא נבחרו taskIds בנתיב");
      }

      const unitForLesson = units.find(
        (entry) => entry.id === lesson.unitId || entry.externalUnitId === lesson.unitId,
      );
      const resolvedCategory = buildAutomationCategory(
        unitForLesson?.name ?? (lesson.unitId ? `יחידה ${lesson.unitId}` : "יחידה"),
        lesson.name ?? `שיעור ${lessonId}`,
      );
      setCategory(resolvedCategory);

      if (hasManualSource) {
        setDebugPayloads(manualPayloads);
        setDebugParsedLessonSource(null);
        setRejectedTasks([]);

        return {
          mode: "payloads" as const,
          payloads: manualPayloads,
          category: resolvedCategory,
          datasetId,
          lessonId,
          lessonName: lesson.name ?? `שיעור ${lessonId}`,
          unitId: lesson.unitId,
        };
      }

      if (!tasksLoadedRef.current) {
        const [fetchedTasks, datasetStatus] = await Promise.all([
          queryClient.fetchQuery(getTasksQueryOptions(datasetId, lessonId)),
          queryClient.fetchQuery(getDatasetStatusQueryOptions(datasetId)),
        ]);

        setTasks(fetchedTasks);
        setParseErrors(datasetStatus.parseErrors ?? []);
        tasksLoadedRef.current = true;
      }

      const payloadResponse = await taskPayloadsMutation.mutateAsync({
        datasetId,
        taskIds: selectedTaskIds,
        lessonId,
      });
      const parsedLessonSource = payloadResponse.parsedLessonSource ?? null;

      setDebugParsedLessonSource(parsedLessonSource);
      setDebugPayloads(
        payloadResponse.sourcePayloads && payloadResponse.sourcePayloads.length > 0
          ? payloadResponse.sourcePayloads
          : payloadResponse.payloads,
      );
      setRejectedTasks(payloadResponse.rejected);

      if (parsedLessonSource) {
        return {
          mode: "parsedLesson" as const,
          category: resolvedCategory,
          parsedLesson: parsedLessonSource.parsedLesson,
          questionCount:
            parsedLessonSource.selectedQuestionCount ||
            countParsedLessonQuestions(parsedLessonSource),
        };
      }

      if (payloadResponse.payloads.length === 0) {
        throw new Error("לא נמצא קלט תקין במשימות שנבחרו");
      }

      return {
        mode: "payloads" as const,
        payloads: payloadResponse.payloads,
        category: resolvedCategory,
        datasetId,
        lessonId,
        lessonName: lesson.name ?? `שיעור ${lessonId}`,
        unitId: lesson.unitId,
      };
    },
    [datasetId, hasManualSource, lessonId, manualPayloads, queryClient, selectedTaskIds, taskPayloadsMutation],
  );

  const { renderFromSource } = useRenderFromSource(
    ensureContext,
    renderModuleMutation,
    renderSplitMutation,
    renderParsedLessonMutation,
    { moduleDirty, splitDirty, pageStartIndex, includeAreaOne, debugMode },
    {
      setLoading,
      setErrorMessage,
      setModuleXml,
      setModuleEdits,
      setSplitXml,
      setSplitPages,
      setSplitBasePages,
      setXmlMode,
      setSplitViewMode,
      setSettingsOpen,
      appendLog,
      cloneSplitPages,
      parseSplitScreenXml,
      renumberPages,
      confirmDiscardEdits,
    },
  );

  useAutoRender(
    datasetId,
    lessonId,
    selectedTaskIdsKey,
    selectedTaskIds,
    allowContentOnlyAutomation,
    renderFromSource,
  );

  const onExportXml = () => {
    if (!moduleEditedXml) {
      setErrorMessage("אין XML לייצוא");
      return;
    }

    const stamp = new Date().toISOString().replaceAll(":", "-");
    const fileName = `module-export-${stamp}.xml`;
    downloadXml(fileName, moduleEditedXml);
    appendLog(`יוצא קובץ ${fileName}`);
  };

  const onCopyModuleXml = async () => {
    if (!moduleEditedXml) {
      return;
    }

    try {
      await navigator.clipboard.writeText(moduleEditedXml);
      appendLog("XML הועתק ללוח");
    } catch {
      appendLog("העתקה ללוח נכשלה");
    }
  };

  const onCopyInputJson = async () => {
    if (!inputJsonText.trim()) {
      return;
    }

    try {
      await navigator.clipboard.writeText(inputJsonText);
      appendLog("JSON קלט הועתק ללוח");
    } catch {
      appendLog("העתקת JSON קלט נכשלה");
    }
  };

  const onPrepareMoodleSync = useCallback(async () => {
    const result = await renderFromSource({
      confirmDiscard: moduleDirty || splitDirty,
      preserveView: true,
      trigger: "manual",
    });

    if (result.status !== "success") {
      return null;
    }

    return {
      moduleXml: result.moduleXml,
      splitPages: result.splitPages,
    };
  }, [moduleDirty, renderFromSource, splitDirty]);

  const onGoToNextLesson = async () => {
    if (!datasetId || !nextLessonId || nextLessonLoading) {
      return;
    }

    if (hasUnsavedChanges) {
      const confirmed = await confirmDiscardEdits("מסך האוטומציה");
      if (!confirmed) {
        return;
      }
    }

    setNextLessonLoading(true);

    try {
      const nextLessonTasks = await queryClient.fetchQuery(
        getTasksQueryOptions(datasetId, nextLessonId),
      );
      const nextTaskIds = nextLessonTasks.map((task) => task.id).filter(Boolean);
      const query = nextTaskIds.length > 0 ? `?taskIds=${nextTaskIds.join(",")}` : "";
      navigate(`/datasets/${datasetId}/lessons/${nextLessonId}/automation${query}`);
    } catch {
      navigate(`/datasets/${datasetId}/lessons/${nextLessonId}/automation`);
    } finally {
      setNextLessonLoading(false);
    }
  };

  const onModuleFieldEdit = (fieldId: string, nextValue: string) => {
    const baseValue = moduleFieldBaseValueById.get(fieldId);

    setModuleEdits((previous) => {
      const next = { ...previous };
      if (baseValue === undefined || nextValue === baseValue) {
        delete next[fieldId];
      } else {
        next[fieldId] = nextValue;
      }

      return next;
    });
  };

  const onMoveSplitPage = (pageNumber: number, direction: "up" | "down") => {
    setSplitPages((previous) => {
      const currentIndex = previous.findIndex((page) => page.pageNumber === pageNumber);
      if (currentIndex < 0) {
        return previous;
      }

      const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
      if (targetIndex < 0 || targetIndex >= previous.length) {
        return previous;
      }

      const next = [...previous];
      const [movedPage] = next.splice(currentIndex, 1);
      next.splice(targetIndex, 0, movedPage);
      return renumberPages(next, pageStartIndex);
    });
  };

  const debugBanner = buildDebugBannerMessage(errorMessage, rejectedTasks, parseErrors);
  const sourceDiagnostics: LessonDiagnostics | null = debugParsedLessonSource?.diagnostics ?? null;
  const moduleTabCount = modulePreviewModel.questions.length;
  const splitTabCount = splitPreviewState.pages.length;
  const mappedModulePageCount = modulePageGroups.filter((group) => group.pageNumber !== null).length;
  const hasCompareContent = splitTabCount > 0 || moduleTabCount > 0;
  const selectedTaskSummary = hasManualSource
    ? `מקור ידני פעיל: ${manualSourceLabel || "JSON חיצוני"} · ${manualPayloadCount} פריטי קלט`
    : allowContentOnlyAutomation
      ? "אין משימות נבחרות. האוטומציה תפעל על עמודי התוכן של השיעור בלבד."
    : buildSelectedTaskSummary(tasks, selectedTaskIds);
  const sourceQuestionSummary =
    debugParsedLessonSource?.questionCount === 0
      ? "ללא שאלות"
      : debugParsedLessonSource
        ? `${debugParsedLessonSource.selectedQuestionCount}/${debugParsedLessonSource.questionCount} שאלות`
        : "";
  const sourceAnalysisSummary =
    debugParsedLessonSource && sourceDiagnostics
      ? `${sourceQuestionSummary} · ${sourceDiagnostics.stats.totalPages} עמודים · ציון ${sourceDiagnostics.score} · ${sourceDiagnostics.recommendation}`
      : "";
  const datasetContextLabel = `מאגר ${datasetId}`;
  const lessonContextLabel = lessonQuery.data?.lessonSectionType?.trim()
    ? `סוג: ${lessonQuery.data.lessonSectionType.trim()}`
    : typeof lessonQuery.data?.index === "number"
      ? `שיעור ${lessonQuery.data.index + 1}`
      : "שיעור נוכחי";
  const automationStatusLabel = loading
    ? "רץ עכשיו"
    : hasUnsavedChanges
      ? "פלט עם שינויים פתוחים"
      : hasAutomationOutput
        ? "פלט מוכן לבקרה"
        : "ממתין להרצה";
  const automationStatusText = loading
    ? "הקונסולה ממפה את נתוני Classe, מפיקה Split ומרכיבה Module XML."
    : hasUnsavedChanges
      ? "יש עריכות שלא יוצאו. שמור את ה-Module XML לפני מעבר לשלב הבא."
      : hasAutomationOutput
        ? "נתוני הפלט זמינים להשוואה, עריכה וייצוא ל-Moodle."
        : "בחר משימות או מקור ידני והפעל עיבוד כדי לבנות את הפלט.";
  const automationWorkflowSteps = [
    {
      label: "מקור Classe",
      value: hasManualSource
        ? `${manualPayloadCount} payloads`
        : allowContentOnlyAutomation
          ? "תוכן בלבד"
          : `${selectedTaskIds.length} משימות`,
      active: hasManualSource || allowContentOnlyAutomation || selectedTaskIds.length > 0 || inputPayloadCount > 0,
    },
    {
      label: "Split",
      value: splitTabCount > 0 ? `${splitTabCount} עמודים` : "ריק",
      active: splitTabCount > 0,
    },
    {
      label: "Module",
      value: moduleTabCount > 0 ? `${moduleTabCount} שאלות` : "ריק",
      active: moduleTabCount > 0,
    },
    {
      label: "Moodle",
      value: hasUnsavedChanges ? "שמור וייצא" : hasAutomationOutput ? "Ready" : "Idle",
      active: hasAutomationOutput && !hasUnsavedChanges,
    },
  ];
  const loadingStage = (
    <section className="automation-screen__loading-state" aria-live="polite">
      <LoaderCircle size={20} />
      <div>
        <strong>טוען את סביבת האוטומציה</strong>
        <p>מעבד את קלט ה-Classe ובונה מחדש את תצוגות ה-Split והשאלות.</p>
      </div>
    </section>
  );
  const settingsContent = (
    <div className="automation-screen__settings-popover">
      <div className="automation-screen__settings-field">
        <label htmlFor="automation-category">קטגוריה</label>
        <input
          id="automation-category"
          type="text"
          value={category}
          placeholder="בחר קטגוריה"
          readOnly
        />
      </div>

      <div className="automation-screen__settings-field">
        <label htmlFor="automation-page-index">אינדקס התחלה</label>
        <input
          id="automation-page-index"
          type="number"
          min={1}
          value={pageStartIndex}
          onChange={(event) =>
            setPageStartIndex(Math.max(1, Number.parseInt(event.target.value || "1", 10) || 1))
          }
        />
      </div>

      <div className="automation-screen__settings-toggle-row">
        <span>כלול Area 1 ב-Split</span>
        <button
          type="button"
          className={`automation-screen__settings-toggle${includeAreaOne ? " automation-screen__settings-toggle--active" : ""}`}
          onClick={() => setIncludeAreaOne((value) => !value)}
          aria-pressed={includeAreaOne}
        >
          <span />
        </button>
      </div>
    </div>
  );

  return (
    <div className="automation-screen" dir="rtl">
      <header className="automation-screen__topbar">
        <div className="automation-screen__top-copy">
          <div className="automation-screen__breadcrumbs">
            <button
              type="button"
              onClick={async () => {
                if (hasUnsavedChanges) {
                  const confirmed = await confirmDiscardEdits("מסך האוטומציה");
                  if (!confirmed) {
                    return;
                  }
                }

                navigate(`/datasets/${datasetId}/lessons/${lessonId}/tasks`);
              }}
            >
              משימות Classe
            </button>
            <ChevronLeft aria-hidden="true" />
            <span>עיבוד Moodle</span>
          </div>
          <span className="automation-screen__kicker">Classe Console</span>
          <h1 className="automation-screen__title">עיבוד משימות Classe</h1>
          <p className="automation-screen__subtitle">
            {category || "השוואה, עריכה וייצוא של עמודי תוכן ושאלות מודול מאותו קלט."}
          </p>
          <div className="automation-screen__meta">
            <span>{datasetContextLabel}</span>
            <span>{lessonContextLabel}</span>
            <span>
              {hasManualSource
                ? `מקור ידני: ${manualSourceLabel || "JSON"}`
                : allowContentOnlyAutomation
                  ? "תוכן Classe בלבד"
                  : `${selectedTaskIds.length} משימות נבחרו`}
            </span>
          </div>
        </div>

        <aside className="automation-screen__run-card" aria-label="מצב עיבוד Classe">
          <div className="automation-screen__run-status">
            <span>מצב קונסולה</span>
            <strong>{automationStatusLabel}</strong>
            <p>{automationStatusText}</p>
          </div>

          <div className="automation-screen__workflow-strip" aria-label="שלבי העיבוד">
            {automationWorkflowSteps.map((step, index) => (
              <div
                className={`automation-screen__workflow-step${step.active ? " automation-screen__workflow-step--ready" : ""}`}
                key={step.label}
              >
                <span className="automation-screen__workflow-index">{index + 1}</span>
                <div>
                  <strong>{step.label}</strong>
                  <em>{step.value}</em>
                </div>
              </div>
            ))}
          </div>

          <div className="automation-screen__selection-card">
            <span className="automation-screen__selection-card-label">
              {hasManualSource ? "מקור פעיל" : "בחירה פעילה"}
            </span>
            <p className="automation-screen__selection-summary">{selectedTaskSummary}</p>
          </div>

          <div className="automation-screen__top-actions">
            <button
              type="button"
              className="automation-screen__icon-button"
              onClick={() => void onGoToNextLesson()}
              disabled={!nextLessonId || nextLessonLoading}
            >
              <SkipForward size={16} />
              <span>{nextLessonName ? `שיעור הבא: ${nextLessonName}` : "שיעור הבא"}</span>
            </button>

            <button
              type="button"
              className={`automation-screen__icon-button${debugMode ? " automation-screen__icon-button--danger" : ""}`}
              onClick={() => setDebugMode((value) => !value)}
            >
              <Bug size={16} />
              <span>Debug</span>
            </button>
          </div>
        </aside>
      </header>

      {!debugMode && errorMessage ? (
        <Alert
          type="error"
          showIcon
          message="שגיאת אוטומציה"
          description={errorMessage}
        />
      ) : null}

      {debugMode && debugBanner ? (
        <div className="automation-screen__debug-banner">
          <AlertCircle size={18} />
          <div>
            <h4>{debugBanner.title}</h4>
            <p>{debugBanner.text}</p>
          </div>
        </div>
      ) : null}

      {debugParsedLessonSource && sourceDiagnostics ? (
        <div className="automation-screen__debug-banner">
          <AlertCircle size={18} />
          <div>
            <h4>{`אבחון מקור: ${debugParsedLessonSource.lessonName}`}</h4>
            <p>{sourceAnalysisSummary}</p>
          </div>
        </div>
      ) : null}

      <section className="automation-screen__body">
        <div className="automation-screen__content">
          <section className="automation-screen__workspace-toolbar">
            <div className="automation-screen__toolbar-group">
              <span className="automation-screen__toolbar-group-label">פקדי קונסולה</span>
              <div className="automation-screen__toolbar-main">
                <Popover
                  trigger="click"
                  placement="bottomRight"
                  open={settingsOpen}
                  onOpenChange={setSettingsOpen}
                  content={settingsContent}
                  overlayClassName="automation-screen__settings-overlay"
                >
                  <button type="button" className="automation-screen__toolbar-button">
                    <Settings2 size={16} />
                    <span>הגדרות</span>
                  </button>
                </Popover>

                <button
                  type="button"
                  className="automation-screen__toolbar-button"
                  onClick={() =>
                    void renderFromSource({
                      confirmDiscard: moduleDirty || splitDirty,
                      trigger: "manual",
                    })
                  }
                  disabled={restoreDisabled}
                >
                  <RefreshCw size={16} />
                  <span>{loading ? "מעבד..." : hasAutomationOutput ? "הפק מחדש" : "הפק XML"}</span>
                </button>

                <button
                  type="button"
                  className={`automation-screen__toolbar-button automation-screen__toolbar-button--primary${hasUnsavedChanges ? " automation-screen__toolbar-button--dirty" : ""}`}
                  onClick={onExportXml}
                  disabled={!moduleEditedXml}
                >
                  <Download size={16} />
                  <span>ייצא Module XML</span>
                  {hasUnsavedChanges ? <em className="automation-screen__dirty-badge">לא יוצא</em> : null}
                </button>
              </div>
            </div>

            <div className="automation-screen__toolbar-group automation-screen__toolbar-group--status">
              <span className="automation-screen__toolbar-group-label">מדדי עיבוד</span>
              <div className="automation-screen__toolbar-status">
                <span className="automation-screen__counter">
                  {hasManualSource
                    ? `${manualPayloads.length} payloads ידניים`
                    : allowContentOnlyAutomation
                      ? "0 משימות · תוכן בלבד"
                      : `${selectedTaskIds.length} משימות`}
                </span>
                {debugParsedLessonSource ? (
                  <span className="automation-screen__counter">
                    {debugParsedLessonSource.questionCount === 0
                      ? "מקור ללא שאלות"
                      : `${debugParsedLessonSource.selectedQuestionCount}/${debugParsedLessonSource.questionCount} שאלות מקור`}
                  </span>
                ) : null}
                <span className="automation-screen__counter">{moduleTabCount} שאלות</span>
                <span className="automation-screen__counter">{splitTabCount} עמודי Split</span>
                {totalDirtyCount > 0 ? (
                  <span className="automation-screen__counter automation-screen__counter--dirty">
                    {totalDirtyCount} שינויים לא יוצאו
                  </span>
                ) : null}
              </div>
            </div>
          </section>

          <section className="automation-screen__bottom">
            <div className="automation-screen__tabs">
              <button
                type="button"
                className={`automation-screen__tab${xmlMode === "split" ? " automation-screen__tab--active" : ""}`}
                onClick={() => setXmlMode("split")}
              >
                <Code2 size={16} />
                <span>Split XML</span>
                {splitDirty ? <em>נערך</em> : null}
              </button>
              <button
                type="button"
                className={`automation-screen__tab${xmlMode === "module" ? " automation-screen__tab--active" : ""}`}
                onClick={() => setXmlMode("module")}
              >
                <FileCode2 size={16} />
                <span>Module XML</span>
                {moduleDirty ? <em>נערך</em> : null}
              </button>
              <button
                type="button"
                className={`automation-screen__tab${xmlMode === "json" ? " automation-screen__tab--active" : ""}`}
                onClick={() => setXmlMode("json")}
              >
                <Code2 size={16} />
                <span>קלט JSON</span>
              </button>
              <button
                type="button"
                className={`automation-screen__tab${xmlMode === "moodle" ? " automation-screen__tab--active" : ""}`}
                onClick={() => setXmlMode("moodle")}
              >
                <Download size={16} />
                <span>מדריך ייבוא</span>
              </button>
            </div>

            <div className="automation-screen__tab-panel">
              {xmlMode === "split" ? (
                <div className="automation-screen__tab-stage">
                  <div className="automation-screen__modebar">
                    <div className="automation-screen__mode-buttons">
                      <button
                        type="button"
                        className={splitViewMode === "preview" ? "is-active" : ""}
                        onClick={() => setSplitViewMode("preview")}
                      >
                        <Eye size={14} />
                        <span>תצוגה מקדימה</span>
                      </button>
                      <button
                        type="button"
                        className={splitViewMode === "edit" ? "is-active" : ""}
                        onClick={() => setSplitViewMode("edit")}
                      >
                        <PencilLine size={14} />
                        <span>עריכת Split</span>
                      </button>
                    </div>

                    <div className="automation-screen__mode-actions">
                      <span className="automation-screen__counter">{splitTabCount} עמודים</span>
                      {splitDirty ? (
                        <span className="automation-screen__counter automation-screen__counter--dirty">
                          {splitChangedCount} שינויים
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div
                    className={`automation-screen__tab-content${splitViewMode === "preview" ? " automation-screen__tab-content--compare" : ""}`}
                  >
                    {showLoadingState ? (
                      loadingStage
                    ) : splitViewMode === "preview" ? (
                      hasCompareContent ? (
                        <section className="automation-screen__compare-stage">
                          <div className="automation-screen__compare-head">
                            <div className="automation-screen__compare-copy">
                              <span className="automation-screen__section-kicker">תצוגה חיה</span>
                              <h3>עמודי תוכן מול שאלות</h3>
                              <p>גלילה פנימית בכל pane, עם פתיחה וסגירה של קבוצות עמודים ושאלות, כדי לעבוד בנוחות על כל ה-Split.</p>
                            </div>
                            <div className="automation-screen__compare-pane-pills">
                              <span className="automation-screen__counter">{splitTabCount} עמודי Split</span>
                              <span className="automation-screen__counter">{moduleTabCount} שאלות</span>
                              <span className="automation-screen__counter">{mappedModulePageCount} קבוצות שאלות</span>
                            </div>
                          </div>

                          <div className="automation-screen__compare-grid">
                            <section className="automation-screen__compare-pane automation-screen__compare-pane--pages">
                              <div className="automation-screen__compare-pane-head">
                                <div>
                                  <h4>עמודי תוכן</h4>
                                  <p>כל עמודי ה-Split עם אפשרות לסדר, לפתוח ולסגור, ולהעתיק HTML.</p>
                                </div>
                                <div className="automation-screen__compare-pane-pills">
                                  <span className="automation-screen__counter">{splitTabCount} עמודים</span>
                                  <span className="automation-screen__counter">
                                    {splitPages.reduce((total, page) => total + page.items.length, 0)} פריטים
                                  </span>
                                </div>
                              </div>

                              <div className="automation-screen__compare-pane-body">
                                <SplitPagesPreview
                                  pages={splitPages}
                                  hideHeader
                                  showReorderControls
                                  onMovePage={onMoveSplitPage}
                                  emptyText="אין עמודי תוכן זמינים כרגע."
                                />
                              </div>
                            </section>

                            <section className="automation-screen__compare-pane automation-screen__compare-pane--questions">
                              <div className="automation-screen__compare-pane-head">
                                <div>
                                  <h4>שאלות המודול</h4>
                                  <p>כל קבוצות השאלות עם פתיחה וסגירה לפי עמוד, כדי לסרוק את השאלות בנוחות.</p>
                                </div>
                                <div className="automation-screen__compare-pane-pills">
                                  <span className="automation-screen__counter">{moduleTabCount} שאלות</span>
                                  <span className="automation-screen__counter">{mappedModulePageCount} עמודים</span>
                                </div>
                              </div>

                              <div className="automation-screen__compare-pane-body">
                                <ModuleQuestionsPreview
                                  model={modulePreviewModel}
                                  hideHeader
                                  emptyText="אין שאלות זמינות כרגע."
                                />
                              </div>
                            </section>
                          </div>
                        </section>
                      ) : (
                        <section className="automation-screen__empty-state">
                          אין עמודים או שאלות זמינים להשוואה. הפעל אוטומציה כדי להתחיל.
                        </section>
                      )
                    ) : (
                      <SplitXmlEditor
                        pages={splitPages}
                        changedCount={splitChangedCount}
                        onPagesChange={setSplitPages}
                        onReset={() => setSplitPages(cloneSplitPages(splitBasePages))}
                      />
                    )}
                  </div>
                </div>
              ) : null}

              {xmlMode === "module" ? (
                <div className="automation-screen__tab-stage">
                  <div className="automation-screen__modebar">
                    <div className="automation-screen__mode-buttons">
                      <button
                        type="button"
                        className={moduleEditorMode === "file" ? "is-active" : ""}
                        onClick={() => setModuleEditorMode("file")}
                      >
                        <FileCode2 size={14} />
                        <span>Raw XML</span>
                      </button>
                      <button
                        type="button"
                        className={moduleEditorMode === "edit" ? "is-active" : ""}
                        onClick={() => setModuleEditorMode("edit")}
                      >
                        <PencilLine size={14} />
                        <span>עריכה מובנית</span>
                      </button>
                      <button
                        type="button"
                        className={moduleEditorMode === "preview" ? "is-active" : ""}
                        onClick={() => setModuleEditorMode("preview")}
                      >
                        <Eye size={14} />
                        <span>תצוגה מקדימה</span>
                      </button>
                    </div>

                    <div className="automation-screen__mode-actions">
                      <span className="automation-screen__counter">{moduleTabCount} שאלות</span>
                      {moduleDirty ? (
                        <span className="automation-screen__counter automation-screen__counter--dirty">
                          {Object.keys(moduleEdits).length} שדות נערכו
                        </span>
                      ) : null}
                      <button type="button" onClick={() => void onCopyModuleXml()}>
                        <Copy size={14} />
                        <span>העתק</span>
                      </button>
                    </div>
                  </div>

                  <div className="automation-screen__tab-content">
                    {showLoadingState ? (
                      loadingStage
                    ) : moduleEditorMode === "file" ? (
                      <XmlPreview
                        title="תצוגת XML - מודול"
                        xml={moduleEditedXml}
                        emptyText="יש להפעיל אוטומציה כדי להציג XML."
                        onCopy={() => void onCopyModuleXml()}
                        filename="module.xml"
                      />
                    ) : moduleEditorMode === "edit" ? (
                      <ModuleXmlEditor
                        model={moduleEditorModel}
                        edits={moduleEdits}
                        onEdit={onModuleFieldEdit}
                        onReset={() => setModuleEdits({})}
                      />
                    ) : (
                      <ModuleQuestionsPreview model={modulePreviewModel} />
                    )}
                  </div>
                </div>
              ) : null}

              {xmlMode === "json" ? (
                <div className="automation-screen__tab-stage">
                  <div className="automation-screen__modebar">
                    <div className="automation-screen__mode-actions">
                      <span className="automation-screen__counter">{inputPayloadCount} פריטי קלט</span>
                      {hasManualSource ? (
                        <span className="automation-screen__counter automation-screen__counter--dirty">
                          מקור ידני
                        </span>
                      ) : null}
                      <button type="button" onClick={() => void onCopyInputJson()}>
                        <Copy size={14} />
                        <span>העתק</span>
                      </button>
                    </div>
                  </div>
                  <div className="automation-screen__tab-content">
                    {showLoadingState ? (
                      loadingStage
                    ) : (
                      <div className="automation-screen__json-source">
                        <section className="automation-screen__json-source-panel">
                          <div className="automation-screen__json-source-head">
                            <div>
                              <span className="automation-screen__section-kicker">Classe Source</span>
                              <h3>טעינת מקור JSON של Classe</h3>
                              <p>
                                אפשר להדביק JSON או להעלות קובץ JSON של payloads/widgets מתוך Classe.
                                לאחר הטעינה לחץ על "הפק XML".
                              </p>
                            </div>
                            {hasManualSource ? (
                              <div className="automation-screen__json-source-badges">
                                <span className="automation-screen__counter">{manualPayloads.length} payloads</span>
                                <span className="automation-screen__counter">{manualPayloadCount} פריטים</span>
                              </div>
                            ) : null}
                          </div>

                          <div className="automation-screen__json-source-actions">
                            <label className="automation-screen__toolbar-button">
                              <span>העלאת קובץ JSON</span>
                              <input
                                type="file"
                                accept=".json,application/json"
                                onChange={onManualJsonFileChange}
                                hidden
                              />
                            </label>
                            <button
                              type="button"
                              className="automation-screen__toolbar-button"
                              onClick={loadManualSourceFromText}
                            >
                              טען JSON מודבק
                            </button>
                            <button
                              type="button"
                              className="automation-screen__toolbar-button"
                              onClick={clearManualSource}
                              disabled={!hasManualSource}
                            >
                              נקה מקור ידני
                            </button>
                          </div>

                          <textarea
                            className="automation-screen__json-source-input"
                            value={manualJsonDraft}
                            onChange={(event) => setManualJsonDraft(event.target.value)}
                            placeholder='הדבק כאן payload / payloads / widgets JSON מתוך Classe'
                            spellCheck={false}
                          />

                          {manualSourceError ? (
                            <div className="automation-screen__json-source-error">{manualSourceError}</div>
                          ) : null}

                          <div className="automation-screen__json-source-hint">
                            {hasManualSource
                              ? `המקור הפעיל כרגע: ${manualSourceLabel || "JSON ידני"}`
                              : "כרגע אין מקור JSON ידני פעיל. ללא מקור כזה ייעשה שימוש במשימות שנבחרו."}
                          </div>
                        </section>

                        <XmlPreview
                          title="תצוגת JSON - קלט הרינדור"
                          xml={inputJsonText}
                          emptyText="אין JSON קלט להצגה. העלה מקור ידני או הפעל אוטומציה כדי לטעון קלט."
                          onCopy={() => void onCopyInputJson()}
                          eyebrow="קלט JSON"
                          filename="input.json"
                        />
                      </div>
                    )}
                  </div>
                </div>
              ) : null}

              {xmlMode === "moodle" ? (
                <div className="automation-screen__tab-stage">
                  <div className="automation-screen__tab-content">
                    {showLoadingState ? (
                      loadingStage
                    ) : (
                      <MoodleImportGuide
                        category={category}
                        datasetId={datasetId}
                        isPreparingSource={loading}
                        moduleXml={moduleEditedXml}
                        onPrepareForSync={onPrepareMoodleSync}
                        worksheetExaminerInstructions={worksheetExaminerInstructions}
                        splitPages={splitPages}
                        questions={modulePreviewModel.questions}
                        onDownloadModuleXml={onExportXml}
                      />
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        </div>
      </section>

      <DebugPanel
        enabled={debugMode}
        payloads={debugPayloads}
        parsedLessonSource={debugParsedLessonSource}
        logs={debugLogs}
        rejectedTasks={rejectedTasks}
        parseErrors={parseErrors}
      />
    </div>
  );
}
