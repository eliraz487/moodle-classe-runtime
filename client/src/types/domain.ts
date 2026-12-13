export type Identifier = string;

export type Unit = {
  categoryName?: string;
  cluster?: string;
  id: Identifier;
  externalUnitId?: Identifier;
  genre?: string;
  pair?: string;
  name: string;
  workTitle?: string;
  imageUrl?: string;
  lessonCount?: number | null;
  taskCount?: number | null;
  raw: Record<string, unknown>;
};

export type Lesson = {
  id: Identifier;
  externalLessonId?: Identifier;
  index: number;
  lid: number;
  lessonSectionType?: string | null;
  lessonSectionTypeKey?: string | null;
  name: string;
  unitId?: Identifier;
  imageUrl?: string;
  taskCount?: number | null;
  raw: Record<string, unknown>;
};

export type Task = {
  id: Identifier;
  externalTaskId?: Identifier;
  index: number;
  title: string;
  taskType?: string;
  lessonId?: Identifier;
  widgetTypes?: string[];
  payloadItemCount?: number;
  raw: Record<string, unknown>;
};

export type RenderPayload = {
  count?: number;
  next?: string | null;
  previous?: string | null;
  results: unknown[];
  [key: string]: unknown;
};

export type LessonMeta = {
  unitName: string | null;
  cluster: string | null;
  pair: string | null;
  lessonNumber: string | null;
  lessonName: string | null;
  lessonType: string | null;
};

export type ParsedQuestionData = {
  options?: string[];
  correctOptionIndexes?: number[];
  missingWords?: string[];
  markedWords?: string[];
  pairs?: Array<{ right: string; left: string }>;
  items?: string[];
};

export type RunStyle = {
  highlight: string | null;
  color: string | null;
  underline: string | null;
  bold: boolean;
  shading: string | null;
  italic: boolean;
  strike: boolean;
  rtl: boolean;
  font: string | null;
  size: string | null;
};

export type RunInfo = {
  text: string;
  style: RunStyle;
  linkUrl?: string | null;
};

export type ParsedRawParagraph = {
  text: string;
  isListItem: boolean;
  runs: RunInfo[];
  hyperlinkUrls?: string[];
};

export type ParsedQuestionRaw = {
  cellsText: string[];
  tableIndex: number;
  rowIndex: number;
  paragraphs?: ParsedRawParagraph[];
  optionMetadata?: Array<{
    index: number;
    marker: string | null;
    originalText: string;
    normalizedText: string;
  }>;
};

export type ParsedQuestion = {
  questionNumber: number;
  questionType: string | null;
  sourceLink: string | null;
  questionText: string | null;
  parsed: ParsedQuestionData;
  raw: ParsedQuestionRaw;
};

export type ParsedPage = {
  pageNumber: number;
  pageTitle: string | null;
  contentBlocks: Array<{
    kind: "title" | "body" | "instructions" | "unknown";
    text: string;
  }>;
  questions: ParsedQuestion[];
};

export type ParsedLessonFile = {
  lessonIndex: number;
  fileName: string;
  meta: LessonMeta;
  pages: ParsedPage[];
};

export type ParsedLesson = {
  meta: LessonMeta;
  pages: ParsedPage[];
  lessons?: ParsedLessonFile[];
};

export type IssueSeverity = "low" | "medium" | "high";
export type OverallSeverity = "low" | "medium" | "high" | "critical";
export type HandlingRecommendation =
  | "accept"
  | "warn_user"
  | "auto_fix_then_warn"
  | "block_and_report";

export type IntegrityIssue = {
  code: string;
  severity: IssueSeverity;
  message: string;
  pageNumber?: number;
  questionNumber?: number;
};

export type DiagnosticsStats = {
  totalPages: number;
  totalQuestions: number;
  missingMetaFields: number;
  issuesBySeverity: Record<IssueSeverity, number>;
};

export type LessonDiagnostics = {
  score: number;
  overallSeverity: OverallSeverity;
  recommendation: HandlingRecommendation;
  issues: IntegrityIssue[];
  stats: DiagnosticsStats;
};

export type SplitScreenItem = {
  id: string;
  widgetType: string;
  area: number;
  index: number;
  html: string;
};

export type SplitScreenPage = {
  pageNumber: number;
  sourcePayloadIndex: number;
  sourceSlide: number;
  items: SplitScreenItem[];
};

export type LoadingFlags = {
  units: boolean;
  lessons: boolean;
  tasks: boolean;
  render: boolean;
};

export type CsvParseError = {
  type: string;
  code: string;
  message: string;
  row: number | null;
};

export type CsvSourceStats = {
  rowCount: number;
  unitCount: number;
  lessonCount: number;
  taskCount: number;
  parseErrorCount: number;
  parseErrors: CsvParseError[];
};

export type DatasetStatus = "queued" | "processing" | "ready" | "failed";
export type ImportJobStatus = "queued" | "processing" | "completed" | "failed";

export type DatasetSummary = {
  id: string;
  originalFileName: string;
  status: DatasetStatus;
  rowCount: number | null;
  unitCount: number | null;
  lessonCount: number | null;
  taskCount: number | null;
  parseErrorCount: number;
  failedReason: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DatasetStatusDetails = {
  id: string;
  status: DatasetStatus;
  originalFileName: string;
  parseErrorCount: number;
  parseErrors: CsvParseError[];
  rowCount: number | null;
  unitCount: number | null;
  lessonCount: number | null;
  taskCount: number | null;
  failedReason: string | null;
  latestJob: {
    id: string;
    datasetId: string;
    status: ImportJobStatus;
    progressPercent: number;
    error: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    createdAt: string;
    updatedAt: string;
  } | null;
};

export type ImportCsvResponse = {
  datasetId: string;
  jobId: string;
  status: DatasetStatus;
};

export type TaskPayloadResponse = {
  payloads: RenderPayload[];
  rejected: Array<{ taskId: string; reason: string }>;
  parsedLessonSource?: {
    diagnostics: LessonDiagnostics;
    lessonId: string;
    lessonName: string;
    parsedLesson: ParsedLesson;
    questionCount: number;
    selectedQuestionCount: number;
  };
  sourcePayloads?: RenderPayload[];
};
