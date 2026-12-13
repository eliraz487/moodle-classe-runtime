import type {
  LessonDiagnostics,
  ParsedLesson,
  RenderPayload,
} from "../../types/domain";

type RenderRequestBase = {
  payloads: RenderPayload[];
  datasetId?: string;
  lessonId?: string;
  lessonName?: string;
  unitId?: string;
  debug?: boolean;
};

type RenderModuleRequest = RenderRequestBase & {
  category?: string;
};

type RenderSplitRequest = RenderRequestBase & {
  splitOptions?: {
    pageStartIndex?: number;
    includeAreaOne?: boolean;
  };
};

export type RenderParsedLessonRequest = {
  category?: string;
  parsedLesson: ParsedLesson;
  splitOptions?: {
    includeAreaOne?: boolean;
    pageStartIndex?: number;
  };
};

export type RenderParsedLessonResult = {
  diagnostics: LessonDiagnostics;
  moduleXml: string;
  splitXml: string;
};

export type TemplateMbzBuildRequest = {
  template: File;
  moduleXml: string;
  splitXml: string;
  title?: string;
  category?: string;
};

export type TemplateMbzBuildResult = {
  blob: Blob;
  fileName: string;
  mode: "quiz" | "moeworksheets" | "carrier";
  warnings: string[];
};

export type MoodleQuestionSyncRequest = {
  editUrl: string;
  moduleXml: string;
  categoryValue?: string;
  clearExisting?: boolean;
  relaxedMatching?: boolean;
  respectPageNumbers?: boolean;
};

export type MoodleQuestionSyncResult = {
  clearedQuestions: number;
  cmid: string;
  editUrl: string;
  finalSlotCount: number;
  finalSlotSummaries: Array<{
    pageLabel: string;
    questionName: string;
    slotLabel: string;
  }>;
  importedCategory: string;
  mappedQuestions: number;
  missingQuestionNames: string[];
  moduleQuestionCount: number;
  questionBatchCount: number;
  respectPageNumbers: boolean;
  selectedQuestionIds: Array<{
    bankName: string;
    fieldName: string;
    moduleName: string;
    pageNumber: number | null;
    qid: number;
  }>;
};

export type MoodleWorksheetQuestionsRequest = {
  worksheetUrl: string;
};

export type DeleteMoodleWorksheetQuestionsRequest = {
  deleteAll?: boolean;
  removeIndices?: number[];
  slotIds?: number[];
  worksheetUrl: string;
};

export type MoodleWorksheetContentPagesRequest = {
  worksheetUrl: string;
};

export type DeleteMoodleWorksheetContentPagesRequest = {
  contentIds?: number[];
  deleteAll?: boolean;
  worksheetUrl: string;
};

export type CreateMoodleWorksheetContentPageRequest = {
  contentHtml: string;
  contentName: string;
  contentType?: string;
  pageNumber?: number;
  worksheetUrl: string;
};

export type SyncMoodleWorksheetContentPageRequest = {
  contentHtml: string;
  contentName: string;
  contentType?: string;
  pageNumber?: number;
};

export type SyncMoodleWorksheetRequest = {
  categoryValue?: string;
  contentPages?: SyncMoodleWorksheetContentPageRequest[];
  moduleXml?: string;
  relaxedMatching?: boolean;
  respectPageNumbers?: boolean;
  templateWorksheetUrl?: string;
  worksheetExaminerInstructions?: {
    cluster?: string | null;
    lessonType?: string | null;
    numbering?: string | null;
    pair?: string | null;
    unitName?: string | null;
    workTitle?: string | null;
  };
  worksheetUrl: string;
};

export type CreateMoodleWorksheetFromTemplateRequest = {
  createWorksheetUrl: string;
  sourceWorksheetUrl?: string;
};

export type UpdateMoodlePageContentRequest = {
  pageAutomationMeta?: {
    cluster?: string | null;
    lessonType?: string | null;
    numbering?: string | null;
    pair?: string | null;
    unitName?: string | null;
    workTitle?: string | null;
  };
  pageContentHtml: string;
  pageUrl: string;
};

export type UpdateMoodleLabelContentRequest = {
  labelAutomationMeta?: {
    cluster?: string | null;
    lessonType?: string | null;
    numbering?: string | null;
    pair?: string | null;
    unitName?: string | null;
    workTitle?: string | null;
  };
  labelContentHtml?: string;
  labelUrl: string;
};

export type CreateMoodleTopicRequest = {
  clusterUrl: string;
  topicName: string;
  topicSummaryHtml?: string;
};

export type CreateMoodleWorksheetQuestionRequest = {
  addonPage?: number;
  defaultMark?: number;
  fieldValues?: Record<string, boolean | number | string | null>;
  questionName: string;
  questionText?: string;
  questionType: string;
  worksheetUrl: string;
};

export type MoodleWorksheetQuestion = {
  order: number;
  pageLabel: string;
  questionId: number | null;
  questionName: string;
  questionText: string;
  questionType: string | null;
  removeIndex: number | null;
  slotId: number | null;
  slotLabel: string;
};

export type MoodleWorksheetContentPage = {
  contentHtml: string;
  contentId: number;
  contentName: string;
  contentType: string | null;
  deleteUrl: string;
  editUrl: string;
  order: number;
};

export type MoodleWorksheetQuestionsResult = {
  cmid: string;
  editUrl: string;
  questionCount: number;
  questions: MoodleWorksheetQuestion[];
};

export type DeleteMoodleWorksheetQuestionsResult = {
  cmid: string;
  deletedCount: number;
  deletedQuestions: MoodleWorksheetQuestion[];
  editUrl: string;
  remainingQuestionCount: number;
  remainingQuestions: MoodleWorksheetQuestion[];
};

export type MoodleWorksheetContentPagesResult = {
  cmid: string;
  contentCount: number;
  contentListUrl: string;
  contentPages: MoodleWorksheetContentPage[];
};

export type DeleteMoodleWorksheetContentPagesResult = {
  cmid: string;
  contentListUrl: string;
  deletedContentPages: MoodleWorksheetContentPage[];
  deletedCount: number;
  remainingContentCount: number;
  remainingContentPages: MoodleWorksheetContentPage[];
};

export type CreateMoodleWorksheetContentPageResult = {
  afterContentCount: number;
  beforeContentCount: number;
  cmid: string;
  connectedPageNumber: number | null;
  contentListUrl: string;
  contentPages: MoodleWorksheetContentPage[];
  createdContentPages: MoodleWorksheetContentPage[];
  editorUrl: string;
};

export type CreateMoodleWorksheetQuestionResult = {
  afterQuestionCount: number;
  beforeQuestionCount: number;
  cmid: string;
  createdQuestions: MoodleWorksheetQuestion[];
  editUrl: string;
  editorUrl: string;
  questionType: string;
  questions: MoodleWorksheetQuestion[];
};

export type SyncMoodleWorksheetResult = {
  cmid: string;
  contentListUrl: string;
  createdContentPages: Array<{
    contentId: number;
    contentName: string;
    pageNumber: number | null;
  }>;
  createdExternalActivities: Array<{
    activityKind: string;
    activityName: string;
    activityType: "forum" | "stickynotes" | "wordcloud";
    created: boolean;
    sourceItemId: string;
    viewUrl: string;
  }>;
  deletedContentCount: number;
  deletedQuestionCount: number;
  editUrl: string;
  finalContentCount: number;
  finalQuestionCount: number;
  finalSlotSummaries: Array<{
    pageLabel: string;
    questionName: string;
    slotLabel: string;
  }>;
  importedCategory: string | null;
  missingQuestionCount: number;
  missingQuestionNames: string[];
  moduleQuestionCount: number;
  questionBatchCount: number;
  respectPageNumbers: boolean;
  syncedQuestionCount: number;
  templateCopiedFieldCount: number | null;
  templateWorksheetUrl: string | null;
  worksheetCreatedName: string | null;
  worksheetCreatedUrl: string | null;
  worksheetCreatedFromTemplate: boolean;
  updatedExaminerInstructions: boolean;
  worksheetExaminerInstructionsHtml: string | null;
  worksheetSettingsUrl: string;
};

export type UpdateMoodlePageContentResult = {
  cmid: string;
  createdPageName: string | null;
  createdPageUrl: string | null;
  pageContentHtml: string;
  pageCreatedFromTemplate: boolean;
  pageSettingsUrl: string;
  templateCopiedFieldCount: number | null;
  updatedPageContent: true;
};

export type UpdateMoodleLabelContentResult = {
  cmid: string;
  createdLabelName: string | null;
  createdLabelUrl: string | null;
  labelContentHtml: string;
  labelCreatedFromTemplate: boolean;
  labelSettingsUrl: string;
  templateCopiedFieldCount: number | null;
  updatedLabelContent: true;
};

export type CreateMoodleWorksheetFromTemplateResult = {
  copiedFieldCount: number;
  createdWorksheetCmid: string;
  createdWorksheetEditUrl: string;
  createdWorksheetSettingsUrl: string;
  createdWorksheetUrl: string;
  createdWorksheetName: string;
  sourceWorksheetSettingsUrl: string;
};

export type CreateMoodleTopicResult = {
  courseId: string;
  createdTopicName: string;
  createdTopicSectionId: string;
  createdTopicSectionNumber: string;
  createdTopicUrl: string;
  labelCreateUrl: string;
  pageCreateUrl: string;
  topicEditUrl: string;
  topicSummaryHtml: string | null;
  worksheetCreateUrl: string;
};

type RenderApiClientConfig = {
  baseUrl: string;
};

const API_NAMESPACE = "/api";

async function readTextResponse(response: Response): Promise<string> {
  const body = await response.text();

  if (!response.ok) {
    throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
  }

  return body;
}

function parseContentDispositionFileName(headerValue: string | null): string | null {
  if (!headerValue) {
    return null;
  }

  const fileNameMatch = headerValue.match(/filename="([^"]+)"/i);
  return fileNameMatch?.[1]?.trim() || null;
}

function parseWarningHeader(headerValue: string | null): string[] {
  if (!headerValue) {
    return [];
  }

  try {
    const decoded = decodeURIComponent(headerValue);
    const parsed = JSON.parse(decoded);
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

export function createRenderApiClient(config: RenderApiClientConfig) {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");

  const buildPath = (path: string): string => {
    if (!baseUrl) {
      return path;
    }

    return `${baseUrl}${path}`;
  };

  const buildApiPath = (endpoint: string): string => {
    const normalizedEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;

    if (!baseUrl) {
      return `${API_NAMESPACE}${normalizedEndpoint}`;
    }

    if (/\/api$/i.test(baseUrl)) {
      return `${baseUrl}${normalizedEndpoint}`;
    }

    return buildPath(normalizedEndpoint);
  };

  async function renderModuleXml(request: RenderModuleRequest): Promise<string> {
    const response = await fetch(buildApiPath("/render"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    return readTextResponse(response);
  }

  async function renderSplitScreenXml(request: RenderSplitRequest): Promise<string> {
    const response = await fetch(buildApiPath("/renderSplitScreen"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    return readTextResponse(response);
  }

  async function renderParsedLesson(
    request: RenderParsedLessonRequest,
  ): Promise<RenderParsedLessonResult> {
    const response = await fetch(buildApiPath("/render/parsed-lesson"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as RenderParsedLessonResult;
  }

  async function buildTemplateMbz(
    request: TemplateMbzBuildRequest,
  ): Promise<TemplateMbzBuildResult> {
    const formData = new FormData();
    formData.append("template", request.template);
    formData.append("moduleXml", request.moduleXml);
    formData.append("splitXml", request.splitXml);

    if (request.title?.trim()) {
      formData.append("title", request.title.trim());
    }

    if (request.category?.trim()) {
      formData.append("category", request.category.trim());
    }

    const response = await fetch(buildApiPath("/render/template-mbz"), {
      method: "POST",
      body: formData,
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    const modeHeader = response.headers.get("X-Mbz-Mode");
    return {
      blob: await response.blob(),
      fileName:
        parseContentDispositionFileName(response.headers.get("Content-Disposition")) ??
        "automation-template.mbz",
      mode:
        modeHeader === "quiz"
          ? "quiz"
          : modeHeader === "moeworksheets"
            ? "moeworksheets"
            : "carrier",
      warnings: parseWarningHeader(response.headers.get("X-Mbz-Warnings")),
    };
  }

  async function syncMoodleQuestions(
    request: MoodleQuestionSyncRequest,
  ): Promise<MoodleQuestionSyncResult> {
    const response = await fetch(buildApiPath("/render/moodle-sync-questions"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as MoodleQuestionSyncResult;
  }

  async function listMoodleWorksheetQuestions(
    request: MoodleWorksheetQuestionsRequest,
  ): Promise<MoodleWorksheetQuestionsResult> {
    const response = await fetch(buildApiPath("/render/moodle-worksheet-questions"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as MoodleWorksheetQuestionsResult;
  }

  async function deleteMoodleWorksheetQuestions(
    request: DeleteMoodleWorksheetQuestionsRequest,
  ): Promise<DeleteMoodleWorksheetQuestionsResult> {
    const response = await fetch(buildApiPath("/render/moodle-worksheet-questions/delete"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as DeleteMoodleWorksheetQuestionsResult;
  }

  async function createMoodleWorksheetQuestion(
    request: CreateMoodleWorksheetQuestionRequest,
  ): Promise<CreateMoodleWorksheetQuestionResult> {
    const response = await fetch(buildApiPath("/render/moodle-worksheet-questions/create"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as CreateMoodleWorksheetQuestionResult;
  }

  async function listMoodleWorksheetContentPages(
    request: MoodleWorksheetContentPagesRequest,
  ): Promise<MoodleWorksheetContentPagesResult> {
    const response = await fetch(buildApiPath("/render/moodle-worksheet-content-pages"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as MoodleWorksheetContentPagesResult;
  }

  async function deleteMoodleWorksheetContentPages(
    request: DeleteMoodleWorksheetContentPagesRequest,
  ): Promise<DeleteMoodleWorksheetContentPagesResult> {
    const response = await fetch(buildApiPath("/render/moodle-worksheet-content-pages/delete"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as DeleteMoodleWorksheetContentPagesResult;
  }

  async function createMoodleWorksheetContentPage(
    request: CreateMoodleWorksheetContentPageRequest,
  ): Promise<CreateMoodleWorksheetContentPageResult> {
    const response = await fetch(buildApiPath("/render/moodle-worksheet-content-pages/create"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as CreateMoodleWorksheetContentPageResult;
  }

  async function syncMoodleWorksheet(
    request: SyncMoodleWorksheetRequest,
  ): Promise<SyncMoodleWorksheetResult> {
    const response = await fetch(buildApiPath("/render/moodle-worksheet/full-sync"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as SyncMoodleWorksheetResult;
  }

  async function createMoodleWorksheetFromTemplate(
    request: CreateMoodleWorksheetFromTemplateRequest,
  ): Promise<CreateMoodleWorksheetFromTemplateResult> {
    const response = await fetch(buildApiPath("/render/moodle-worksheet/create-from-template"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as CreateMoodleWorksheetFromTemplateResult;
  }

  async function updateMoodlePageContent(
    request: UpdateMoodlePageContentRequest,
  ): Promise<UpdateMoodlePageContentResult> {
    const response = await fetch(buildApiPath("/render/moodle-page-content"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as UpdateMoodlePageContentResult;
  }

  async function updateMoodleLabelContent(
    request: UpdateMoodleLabelContentRequest,
  ): Promise<UpdateMoodleLabelContentResult> {
    const response = await fetch(buildApiPath("/render/moodle-label-content"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as UpdateMoodleLabelContentResult;
  }

  async function createMoodleTopic(
    request: CreateMoodleTopicRequest,
  ): Promise<CreateMoodleTopicResult> {
    const response = await fetch(buildApiPath("/render/moodle-topic/create"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    const body = await response.text();
    if (!response.ok) {
      throw new Error(`שגיאת API פנימי ${response.status}: ${body || response.statusText}`);
    }

    return JSON.parse(body) as CreateMoodleTopicResult;
  }

  return {
    buildTemplateMbz,
    createMoodleWorksheetFromTemplate,
    createMoodleWorksheetContentPage,
    createMoodleWorksheetQuestion,
    deleteMoodleWorksheetContentPages,
    deleteMoodleWorksheetQuestions,
    listMoodleWorksheetContentPages,
    renderParsedLesson,
    renderModuleXml,
    renderSplitScreenXml,
    listMoodleWorksheetQuestions,
    syncMoodleWorksheet,
    createMoodleTopic,
    updateMoodleLabelContent,
    updateMoodlePageContent,
    syncMoodleQuestions,
  };
}
