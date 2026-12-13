import { Injectable, Logger } from "@nestjs/common";
import { JSDOM } from "jsdom";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, request, type APIRequestContext, type APIResponse, type Page } from "playwright";

type SyncMoodleQuestionsInput = {
  editUrl: string;
  moduleXml: string;
  categoryValue?: string;
  clearExisting?: boolean;
  cookieHeader?: string;
  normalizePageNumbers?: boolean;
  relaxedMatching?: boolean;
  respectPageNumbers?: boolean;
  skipQuestionBankMove?: boolean;
};

type ListMoodleWorksheetQuestionsInput = {
  cookieHeader?: string;
  worksheetUrl: string;
};

type DeleteMoodleWorksheetQuestionsInput = {
  cookieHeader?: string;
  deleteAll?: boolean;
  removeIndices?: number[];
  slotIds?: number[];
  worksheetUrl: string;
};

type ListMoodleWorksheetContentPagesInput = {
  cookieHeader?: string;
  worksheetUrl: string;
};

type DeleteMoodleWorksheetContentPagesInput = {
  contentIds?: number[];
  cookieHeader?: string;
  deleteAll?: boolean;
  worksheetUrl: string;
};

type UpdateMoodleWorksheetExaminerInstructionsInput = {
  cookieHeader?: string;
  worksheetExaminerInstructions?: SyncMoodleWorksheetExaminerInstructionsInput;
  worksheetUrl: string;
};

type UpdateMoodlePageContentInput = {
  cookieHeader?: string;
  pageAutomationMeta?: SyncMoodleWorksheetExaminerInstructionsInput;
  pageContentHtml: string;
  pageName?: string;
  pageUrl: string;
};

type UpdateMoodleLabelContentInput = {
  cookieHeader?: string;
  labelAutomationMeta?: SyncMoodleWorksheetExaminerInstructionsInput;
  labelContentHtml?: string;
  labelName?: string;
  labelUrl: string;
};

type CreateMoodleTopicInput = {
  clusterUrl: string;
  cookieHeader?: string;
  topicName: string;
  topicSummaryHtml?: string;
};

type ResolveMoodleTopicInput = {
  cookieHeader?: string;
  topicUrl: string;
};

type CreateMoodleWorksheetContentPageInput = {
  contentHtml: string;
  contentName: string;
  contentType?: string;
  cookieHeader?: string;
  pageNumber?: number;
  worksheetUrl: string;
};

type ReplaceMoodleWorksheetContentPagesInput = {
  contentPages: SyncMoodleWorksheetContentPageInput[];
  cookieHeader?: string;
  worksheetUrl: string;
};

type SyncMoodleWorksheetContentPageInput = {
  contentHtml: string;
  contentName: string;
  contentType?: string;
  pageNumber?: number;
};

type SyncMoodleWorksheetInput = {
  categoryValue?: string;
  contentPages?: SyncMoodleWorksheetContentPageInput[];
  cookieHeader?: string;
  moduleXml?: string;
  prepareExternalActivities?: boolean;
  relaxedMatching?: boolean;
  respectPageNumbers?: boolean;
  skipWorksheetSettingsUpdate?: boolean;
  templateWorksheetUrl?: string;
  worksheetExaminerInstructions?: SyncMoodleWorksheetExaminerInstructionsInput;
  worksheetUrl: string;
};

type SyncMoodleWorksheetExaminerInstructionsInput = {
  cluster?: string | null;
  genre?: string | null;
  lessonModeKey?: string | null;
  lessonModeName?: string | null;
  lessonType?: string | null;
  numbering?: string | null;
  pair?: string | null;
  profile?: string | null;
  sectionKind?: string | null;
  unitImageUrl?: string | null;
  unitName?: string | null;
  workTitle?: string | null;
};

type CreateMoodleWorksheetFromTemplateInput = {
  cookieHeader?: string;
  createWorksheetUrl: string;
  sourceWorksheetUrl?: string;
  worksheetExaminerInstructions?: SyncMoodleWorksheetExaminerInstructionsInput;
  worksheetName?: string;
};

type CreateMoodleWorksheetQuestionFieldValue = boolean | number | string | null;

type CreateMoodleWorksheetQuestionInput = {
  addonPage?: number;
  cookieHeader?: string;
  defaultMark?: number;
  fieldValues?: Record<string, CreateMoodleWorksheetQuestionFieldValue>;
  questionName: string;
  questionText?: string;
  questionType: string;
  worksheetUrl: string;
};

type AddMoodleWorksheetRandomQuestionSlotInput = {
  cookieHeader?: string;
  randomCount?: number;
  worksheetUrl: string;
};

const worksheetTemplateCreateInFlight = new Map<
  string,
  Promise<CreateMoodleWorksheetFromTemplateResult>
>();

type ParsedModuleQuestion = {
  normalizedName: string;
  pageNumber: number | null;
  rawName: string;
};

type DerivedUrls = {
  cmid: string;
  contentListUrl: string;
  editUrl: string;
  importUrl: string;
  origin: string;
  questionBankUrl: string;
  settingsUrl: string;
};

type MoodleExternalActivityType = "choice" | "forum" | "stickynotes" | "wordcloud";

type MoodleExternalActivityPlacement = {
  courseId: string;
  origin: string;
  sectionId?: string;
  sectionNumber: string;
};

type MoodleExternalActivityPlaceholder = {
  activityKind: string;
  activityLabel: string;
  activityName: string;
  activityType: MoodleExternalActivityType;
  choiceOptions: string[];
  placeholder: string;
  promptHtml: string;
  questionName: string;
  sourceItemId: string;
};

type MoodleExternalActivitySummary = {
  activityKind: string;
  activityName: string;
  activityType: MoodleExternalActivityType;
  choiceOptions?: string[];
  created: boolean;
  sourceItemId: string;
  viewUrl: string;
};

type MoodlePageSettingsUrls = {
  cmid: string;
  origin: string;
  settingsUrl: string;
};

type MoodleLabelSettingsUrls = {
  cmid: string;
  origin: string;
  settingsUrl: string;
};

type MoodlePageCreateUrls = {
  createUrl: string;
  origin: string;
};

type MoodleLabelCreateUrls = {
  createUrl: string;
  origin: string;
};

type MoodleCourseSectionUrls = {
  courseId: string;
  editUrl: string;
  origin: string;
  sectionId: string;
  viewUrl: string;
};

type MoodleWorksheetCreateUrls = {
  createUrl: string;
  origin: string;
};

type CourseSectionSummary = {
  index: number;
  isPageSection: boolean;
  isTopicSection: boolean;
  sectionId: string;
  sectionNumber: string;
  title: string | null;
};

type WorksheetRestConfig = {
  ajaxUrl: string;
  courseId: string;
  moeworksheetsId: string;
};

type ContentPageSummary = {
  contentId: number;
  contentName: string;
  deleteUrl: string;
  editUrl: string;
  order: number;
};

type QuestionBankRow = {
  fieldName: string;
  normalizedName: string;
  qid: number;
  rowName: string;
};

type SelectedQuestion = {
  bankName: string;
  fieldName: string;
  pageNumber: number | null;
  qid: number;
  rawName: string;
};

type SelectedQuestionBatch = {
  pageNumber: number;
  questions: SelectedQuestion[];
};

type NormalizedSyncWorksheetContentPage = {
  contentHtml: string;
  contentName: string;
  contentType: string;
  pageNumber: number | null;
};

type SlotSummary = {
  pageLabel: string;
  questionName: string;
  slotLabel: string;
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

type HtmlPage = {
  body: string;
  doc: Document;
  response: APIResponse;
  url: string;
};

type MoodleAjaxEnvelope<T> = {
  data: T;
  error: boolean;
  exception?: {
    message?: string;
  };
  message?: string;
};

type MoodleDynamicFormResponse = {
  data?: string;
  html?: string;
  submitted: boolean;
};

type WorksheetQuestionCategoryMetadata = {
  categoryId: string;
  categoryName: string;
  contextId: string;
  courseId: string;
  parentId: string;
  questionCount: string;
  sortOrder: string;
};

type ExtractedForm = {
  actionUrl: string;
  fields: Record<string, string>;
  fileFieldName: string | null;
  presentFieldNames: string[];
  submitButton: {
    name: string | null;
    value: string;
  } | null;
  toggleFieldNames: string[];
};

type MoodleFilePickerConfig = {
  areaMaxBytes: string;
  author: string;
  clientId: string;
  contextId: string;
  defaultLicense: string;
  env: string;
  itemId: string;
  maxBytes: string;
  uploadRepositoryId: string;
};

type PlaywrightStorageState = {
  cookies: Array<{
    domain: string;
    expires: number;
    httpOnly: boolean;
    name: string;
    path: string;
    sameSite: "Lax" | "None" | "Strict";
    secure: boolean;
    value: string;
  }>;
  origins: Array<{
    localStorage: Array<{
      name: string;
      value: string;
    }>;
    origin: string;
  }>;
};

export type SyncMoodleQuestionsResult = {
  clearedQuestions: number;
  cmid: string;
  editUrl: string;
  finalSlotCount: number;
  finalSlotSummaries: SlotSummary[];
  importedCategory: string;
  mappedQuestions: number;
  missingQuestionNames: string[];
  moduleQuestionCount: number;
  normalizedPageNumbers?: boolean;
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

export type ListMoodleWorksheetQuestionsResult = {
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

export type ListMoodleWorksheetContentPagesResult = {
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

export type UpdateMoodleWorksheetExaminerInstructionsResult = {
  cmid: string;
  updatedExaminerInstructions: true;
  worksheetExaminerInstructionsHtml: string;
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

export type ResolveMoodleTopicResult = {
  courseId: string;
  labelCreateUrl: string;
  pageCreateUrl: string;
  topicEditUrl: string;
  topicSectionId: string;
  topicSectionNumber: string;
  topicTitle: string;
  topicUrl: string;
  worksheetCreateUrl: string;
};

export type CreateMoodlePageFromTemplateResult = {
  copiedFieldCount: number;
  createdPageCmid: string;
  createdPageName: string;
  createdPageSettingsUrl: string;
  createdPageUrl: string;
  sourcePageSettingsUrl: string;
};

export type CreateMoodleLabelFromTemplateResult = {
  copiedFieldCount: number;
  createdLabelCmid: string;
  createdLabelName: string;
  createdLabelSettingsUrl: string;
  createdLabelUrl: string;
  sourceLabelSettingsUrl: string;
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

export type ReplaceMoodleWorksheetContentPagesResult = {
  beforeCreateContentCount: number;
  cmid: string;
  contentListUrl: string;
  createdContentPages: Array<{
    contentId: number;
    contentName: string;
    pageNumber: number | null;
  }>;
  deletedContentCount: number;
  finalContentCount: number;
  finalContentPages: Array<{
    contentId: number;
    contentName: string;
    deleteUrl: string;
    editUrl: string;
    order: number;
  }>;
  remainingAfterDeleteCount: number;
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

export type AddMoodleWorksheetRandomQuestionSlotResult = {
  afterQuestionCount: number;
  beforeQuestionCount: number;
  categoryId: string;
  cmid: string;
  editUrl: string;
  randomCount: number;
  result: unknown;
};

export type SyncMoodleWorksheetResult = {
  cmid: string;
  contentListUrl: string;
  createdContentPages: Array<{
    contentId: number;
    contentName: string;
    pageNumber: number | null;
  }>;
  createdExternalActivities: MoodleExternalActivitySummary[];
  deletedContentCount: number;
  deletedQuestionCount: number;
  durationMs: number;
  editUrl: string;
  finalContentCount: number;
  finalQuestionCount: number;
  finalSlotSummaries: SlotSummary[];
  importedCategory: string | null;
  missingQuestionCount: number;
  missingQuestionNames: string[];
  moduleQuestionCount: number;
  questionBatchCount: number;
  respectPageNumbers: boolean;
  syncedQuestionCount: number;
  syncStepDurationsMs: Record<string, number>;
  templateCopiedFieldCount: number | null;
  templateWorksheetUrl: string | null;
  worksheetCreatedName: string | null;
  worksheetCreatedUrl: string | null;
  worksheetCreatedFromTemplate: boolean;
  updatedExaminerInstructions: boolean;
  worksheetExaminerInstructionsHtml: string | null;
  worksheetSettingsUrl: string;
};

const CATEGORY_VALUE_ENV = (process.env.MOODLE_CATEGORY_VALUE ?? "").trim();
const STORAGE_STATE_PATH = (process.env.MOODLE_STORAGE_STATE_PATH ?? "").trim();
const COOKIE_HEADER_ENV = (process.env.MOODLE_COOKIE_HEADER ?? "").trim();
const MOODLE_USERNAME = (process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = (process.env.MOODLE_PASSWORD ?? "").trim();
const HTTP_LOGIN_HEADLESS =
  String(process.env.MOODLE_HTTP_LOGIN_HEADLESS ?? "true").toLowerCase() !== "false";
const DEFAULT_CLEAR_EXISTING =
  String(process.env.MOODLE_CLEAR_EXISTING ?? "true").toLowerCase() === "true";
const DEFAULT_RELAXED_MATCHING =
  String(process.env.MOODLE_RELAXED_MATCHING ?? "false").toLowerCase() === "true";
const QUESTION_CATEGORY_EDIT_FORM_CLASS =
  "qbank_managecategories\\form\\question_category_edit_form";
const ARTIFACT_DIR = path.resolve(process.env.MOODLE_ARTIFACT_DIR ?? "output/qa/live");
const DEFAULT_STORAGE_STATE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../output/qa/live/moodle-storage-state.json",
);
const CWD_STORAGE_STATE_PATH = path.resolve(
  process.cwd(),
  "server/output/qa/live/moodle-storage-state.json",
);
const CWD_FALLBACK_STORAGE_STATE_PATH = path.resolve(
  process.cwd(),
  "output/qa/live/moodle-storage-state.json",
);
const DEFAULT_WORKSHEET_TEMPLATE_URL = (
  process.env.MOODLE_DEFAULT_WORKSHEET_TEMPLATE_URL
  ?? "https://artzi.lms.education.gov.il/course/modedit.php?update=1820286&return=1"
).trim();
const DEFAULT_PAGE_TEMPLATE_URL = (
  process.env.MOODLE_DEFAULT_PAGE_TEMPLATE_URL
  ?? "https://artzi.lms.education.gov.il/course/modedit.php?update=1820284&return=1"
).trim();
const DEFAULT_LABEL_TEMPLATE_URL = (
  process.env.MOODLE_DEFAULT_LABEL_TEMPLATE_URL
  ?? "https://artzi.lms.education.gov.il/course/modedit.php?update=1820285&return=0&sr=36"
).trim();
const MOODLE_HTTP_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(
    process.env.MOODLE_HTTP_TIMEOUT_MS
      ?? process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS
      ?? "180000",
    10,
  ) || 180_000,
);
const MOODLE_WORKSHEET_TEMPLATE_CREATE_TIMEOUT_MS = Math.max(
  60_000,
  Number.parseInt(
    process.env.MOODLE_WORKSHEET_TEMPLATE_CREATE_TIMEOUT_MS ?? "300000",
    10,
  ) || 300_000,
);
let storageStateWriteQueue: Promise<void> = Promise.resolve();

async function withOperationTimeout<T>(
  promise: Promise<T>,
  label: string,
  timeoutMs: number,
): Promise<T> {
  let timeout: NodeJS.Timeout | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

function resolveWorksheetTemplateUrl(templateWorksheetUrl?: string | null): string {
  const normalized = templateWorksheetUrl?.trim() ?? "";
  const resolved = normalized || DEFAULT_WORKSHEET_TEMPLATE_URL;
  if (!resolved) {
    throw new Error("Missing default worksheet template URL.");
  }

  return resolved;
}

function resolvePageTemplateUrl(templatePageUrl?: string | null): string {
  const normalized = templatePageUrl?.trim() ?? "";
  const resolved = normalized || DEFAULT_PAGE_TEMPLATE_URL;
  if (!resolved) {
    throw new Error("Missing default page template URL.");
  }

  return resolved;
}

function resolveLabelTemplateUrl(templateLabelUrl?: string | null): string {
  const normalized = templateLabelUrl?.trim() ?? "";
  const resolved = normalized || DEFAULT_LABEL_TEMPLATE_URL;
  if (!resolved) {
    throw new Error("Missing default label template URL.");
  }

  return resolved;
}

function ensureDirectory(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true });
}

function writeHtmlArtifact(fileName: string, html: string): void {
  ensureDirectory(ARTIFACT_DIR);
  writeFileSync(path.join(ARTIFACT_DIR, fileName), html, "utf8");
}

function normalizeQuestionName(value: string): string {
  return String(value ?? "")
    .replaceAll("&quot;", "\"")
    .replaceAll("&apos;", "'")
    .replaceAll("&#39;", "'")
    .replace(/\s*"\s*/g, "\"")
    .replace(/\s*'\s*/g, "'")
    .replace(/\s+/g, " ")
    .replace(/\s+ID number\s+.*$/i, "")
    .trim();
}

function extractQuestionOrderPrefix(value: string): string | null {
  const normalized = normalizeQuestionName(value);
  const match = normalized.match(/^(Page\s+\d+\s*-\s*Question\s+\d+)/i);
  return match?.[1]?.replace(/\s+/g, " ").trim() ?? null;
}

function normalizeInlineText(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function normalizePositiveIntegerList(
  values: number[] | undefined,
  label: string,
): number[] {
  if (!Array.isArray(values)) {
    return [];
  }

  const normalized = Array.from(
    new Set(
      values
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value > 0),
    ),
  );

  if (normalized.length !== values.length) {
    throw new Error(`${label} must contain only positive integers`);
  }

  return normalized;
}

function parsePageNumberFromName(questionName: string): number | null {
  const match = questionName.match(/(?:^|\s|\|)(?:Page|עמוד)\s+(\d+)(?=\s|\||$)/i);
  if (!match) {
    return null;
  }

  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseModuleXmlQuestions(moduleXml: string): ParsedModuleQuestion[] {
  const dom = new JSDOM(moduleXml, { contentType: "text/xml" });
  const doc = dom.window.document;
  const questionNodes = Array.from(doc.querySelectorAll("quiz > question"));
  const questions: ParsedModuleQuestion[] = [];

  for (const questionNode of questionNodes) {
    const type = (questionNode.getAttribute("type") ?? "").trim();
    if (type === "category") {
      continue;
    }

    const rawName =
      questionNode.querySelector("name > text")?.textContent?.trim() ?? "";
    if (!rawName) {
      continue;
    }

    questions.push({
      rawName,
      normalizedName: normalizeQuestionName(rawName),
      pageNumber: parsePageNumberFromName(rawName),
    });
  }

  if (questions.length === 0) {
    throw new Error("No questions found in module XML");
  }

  return questions;
}

function extractModuleXmlCategoryName(moduleXml: string): string | null {
  const dom = new JSDOM(moduleXml, { contentType: "text/xml" });
  const doc = dom.window.document;
  const categoryText =
    doc.querySelector('quiz > question[type="category"] category > text')?.textContent?.trim() ??
    doc.querySelector("quiz > question category > text")?.textContent?.trim() ??
    "";
  if (!categoryText) {
    return null;
  }

  const parts = categoryText
    .split("/")
    .map((part) => normalizeInlineText(part))
    .filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

function buildSequentialModulePageNumberMap(
  moduleQuestions: ParsedModuleQuestion[],
): Map<number, number> {
  const pageNumberMap = new Map<number, number>();

  for (const question of moduleQuestions) {
    if (
      question.pageNumber === null
      || question.pageNumber === undefined
      || question.pageNumber < 1
      || pageNumberMap.has(question.pageNumber)
    ) {
      continue;
    }

    pageNumberMap.set(question.pageNumber, pageNumberMap.size + 1);
  }

  return pageNumberMap;
}

function applySequentialModulePageNumbers(
  selectedQuestions: SelectedQuestion[],
  moduleQuestions: ParsedModuleQuestion[],
): SelectedQuestion[] {
  const pageNumberMap = buildSequentialModulePageNumberMap(moduleQuestions);
  if (pageNumberMap.size === 0) {
    return selectedQuestions;
  }

  return selectedQuestions.map((question) => {
    if (
      question.pageNumber === null
      || question.pageNumber === undefined
      || question.pageNumber < 1
    ) {
      return question;
    }

    return {
      ...question,
      pageNumber: pageNumberMap.get(question.pageNumber) ?? question.pageNumber,
    };
  });
}

function deriveUrls(worksheetUrl: string): DerivedUrls {
  const parsed = new URL(worksheetUrl);
  const cmid =
    parsed.searchParams.get("update")
    ?? parsed.searchParams.get("cmid")
    ?? parsed.searchParams.get("id");
  if (!cmid) {
    throw new Error("Worksheet URL must include ?update=<id>, ?cmid=<id>, or view.php?id=<id>");
  }

  return {
    cmid,
    origin: parsed.origin,
    editUrl: `${parsed.origin}/mod/moeworksheets/edit.php?cmid=${cmid}`,
    importUrl: `${parsed.origin}/question/bank/importquestions/import.php?cmid=${cmid}`,
    questionBankUrl: `${parsed.origin}/question/edit.php?cmid=${cmid}`,
    contentListUrl: `${parsed.origin}/mod/moeworksheets/additionalcontentlist.php?cmid=${cmid}`,
    settingsUrl: `${parsed.origin}/course/modedit.php?update=${cmid}&return=1`,
  };
}

function deriveWorksheetCreateUrls(createWorksheetUrl: string): MoodleWorksheetCreateUrls {
  const parsed = new URL(createWorksheetUrl);
  const add = parsed.searchParams.get("add")?.trim() ?? "";

  if (!parsed.pathname.endsWith("/course/modedit.php") || add !== "moeworksheets") {
    throw new Error(
      "Worksheet create URL must be course/modedit.php?add=moeworksheets...",
    );
  }

  return {
    origin: parsed.origin,
    createUrl: parsed.toString(),
  };
}

function isWorksheetCreateUrl(worksheetUrl: string): boolean {
  try {
    const parsed = new URL(worksheetUrl);
    return (
      parsed.pathname.endsWith("/course/modedit.php")
      && (parsed.searchParams.get("add")?.trim() ?? "") === "moeworksheets"
    );
  } catch {
    return false;
  }
}

function derivePageCreateUrls(createPageUrl: string): MoodlePageCreateUrls {
  const parsed = new URL(createPageUrl);
  const add = parsed.searchParams.get("add")?.trim() ?? "";

  if (!parsed.pathname.endsWith("/course/modedit.php") || add !== "page") {
    throw new Error(
      "Page create URL must be course/modedit.php?add=page...",
    );
  }

  return {
    origin: parsed.origin,
    createUrl: parsed.toString(),
  };
}

function deriveLabelCreateUrls(createLabelUrl: string): MoodleLabelCreateUrls {
  const parsed = new URL(createLabelUrl);
  const add = parsed.searchParams.get("add")?.trim() ?? "";

  if (!parsed.pathname.endsWith("/course/modedit.php") || add !== "label") {
    throw new Error(
      "Label create URL must be course/modedit.php?add=label...",
    );
  }

  return {
    origin: parsed.origin,
    createUrl: parsed.toString(),
  };
}

function stripInternalCreateUrlParams(createUrl: string): string {
  const parsed = new URL(createUrl);
  parsed.searchParams.delete("classeSectionId");
  return parsed.toString();
}

async function resolveStableActivityCreateUrl(
  context: APIRequestContext,
  createUrl: string,
): Promise<string> {
  const parsed = new URL(createUrl);
  const stableSectionId = parsed.searchParams.get("classeSectionId")?.trim() ?? "";
  if (!stableSectionId) {
    return createUrl;
  }

  const courseId = parsed.searchParams.get("course")?.trim() ?? "";
  if (!courseId) {
    return stripInternalCreateUrlParams(createUrl);
  }

  const coursePage = await getHtmlPage(
    context,
    buildCourseSectionViewUrl(parsed.origin, courseId, stableSectionId),
    "Course page for stable activity section",
    "moodle-activity-create-stable-section.html",
  );
  const currentSection = findCourseSectionById(
    extractCourseSections(coursePage.doc),
    stableSectionId,
  );
  if (!currentSection?.sectionNumber) {
    throw new Error(`Could not resolve current Moodle section number for section id ${stableSectionId}.`);
  }

  parsed.searchParams.set("section", currentSection.sectionNumber);
  parsed.searchParams.delete("classeSectionId");
  return parsed.toString();
}

function isPageCreateUrl(pageUrl: string): boolean {
  try {
    const parsed = new URL(pageUrl);
    return (
      parsed.pathname.endsWith("/course/modedit.php")
      && (parsed.searchParams.get("add")?.trim() ?? "") === "page"
    );
  } catch {
    return false;
  }
}

function isLabelCreateUrl(labelUrl: string): boolean {
  try {
    const parsed = new URL(labelUrl);
    return (
      parsed.pathname.endsWith("/course/modedit.php")
      && (parsed.searchParams.get("add")?.trim() ?? "") === "label"
    );
  } catch {
    return false;
  }
}

function derivePageSettingsUrls(pageUrl: string): MoodlePageSettingsUrls {
  const parsed = new URL(pageUrl);
  const cmid =
    parsed.searchParams.get("update")
    ?? parsed.searchParams.get("cmid")
    ?? parsed.searchParams.get("id");

  if (!cmid) {
    throw new Error("Page URL must include ?update=<id> or ?id=<id>");
  }

  const settingsUrl = parsed.pathname.endsWith("/course/modedit.php")
    ? (() => {
        const normalized = new URL(parsed.toString());
        normalized.searchParams.set("update", cmid);
        normalized.searchParams.set("return", "1");
        return normalized.toString();
      })()
    : `${parsed.origin}/course/modedit.php?update=${cmid}&return=1`;

  return {
    cmid,
    origin: parsed.origin,
    settingsUrl,
  };
}

function deriveLabelSettingsUrls(labelUrl: string): MoodleLabelSettingsUrls {
  const parsed = new URL(labelUrl);
  const cmid =
    parsed.searchParams.get("update")
    ?? parsed.searchParams.get("cmid")
    ?? parsed.searchParams.get("id");

  if (!cmid) {
    throw new Error("Label URL must include ?update=<id> or ?id=<id>");
  }

  const settingsUrl = parsed.pathname.endsWith("/course/modedit.php")
    ? (() => {
        const normalized = new URL(parsed.toString());
        normalized.searchParams.set("update", cmid);
        normalized.searchParams.set("return", "1");
        return normalized.toString();
      })()
    : `${parsed.origin}/course/modedit.php?update=${cmid}&return=1`;

  return {
    cmid,
    origin: parsed.origin,
    settingsUrl,
  };
}

function isCourseSectionUrl(sectionUrl: string): boolean {
  try {
    const parsed = new URL(sectionUrl);
    if (
      parsed.pathname.endsWith("/course/view.php")
      && (parsed.searchParams.get("id")?.trim() ?? "")
      && (parsed.searchParams.get("sectionid")?.trim() ?? "")
    ) {
      return true;
    }

    return (
      parsed.pathname.endsWith("/course/format/multitopicmoe/_course_editsection.php")
      && (parsed.searchParams.get("id")?.trim() ?? "") !== ""
    );
  } catch {
    return false;
  }
}

function buildCourseSectionViewUrl(origin: string, courseId: string, sectionId: string): string {
  return `${origin}/course/view.php?id=${courseId}&sectionid=${sectionId}`;
}

function buildCourseSectionEditUrl(origin: string, sectionId: string): string {
  return `${origin}/course/format/multitopicmoe/_course_editsection.php?id=${sectionId}`;
}

function buildMoodleActivityCreateUrl(
  origin: string,
  courseId: string,
  sectionNumber: string,
  activityType:
    | "choice"
    | "forum"
    | "label"
    | "moeworksheets"
    | "page"
    | "stickynotes"
    | "wordcloud",
  stableSectionId?: string | null,
): string {
  const url = new URL(`${origin}/course/modedit.php`);
  url.searchParams.set("add", activityType);
  url.searchParams.set("type", "");
  url.searchParams.set("course", courseId);
  url.searchParams.set("section", sectionNumber);
  url.searchParams.set("return", "0");
  if (stableSectionId?.trim()) {
    url.searchParams.set("classeSectionId", stableSectionId.trim());
  }
  return url.toString();
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? "";
  return normalized ? normalized : null;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function buildWorksheetDefaultQuestionCategoryName(worksheetName: string): string {
  return `בררת־מחדל של ${worksheetName}`;
}

function buildWorksheetDefaultQuestionCategoryDescription(worksheetName: string): string {
  return `<p>${escapeHtml(`קטגורית בררת־המחדל לשאלות משותפות בהקשר '${worksheetName}'.`)}</p>`;
}

function normalizeWorksheetExaminerInstructionsInput(
  input?: SyncMoodleWorksheetExaminerInstructionsInput | null,
): SyncMoodleWorksheetExaminerInstructionsInput | null {
  if (!input) {
    return null;
  }

  const normalized: SyncMoodleWorksheetExaminerInstructionsInput = {
    cluster: normalizeOptionalString(input.cluster),
    genre: normalizeOptionalString(input.genre),
    lessonModeKey: normalizeOptionalString(input.lessonModeKey),
    lessonModeName: normalizeOptionalString(input.lessonModeName),
    lessonType: normalizeOptionalString(input.lessonType),
    numbering: normalizeOptionalString(input.numbering),
    pair: normalizeOptionalString(input.pair),
    profile: normalizeOptionalString(input.profile),
    sectionKind: normalizeOptionalString(input.sectionKind),
    unitImageUrl: normalizeOptionalString(input.unitImageUrl),
    unitName: normalizeOptionalString(input.unitName),
    workTitle: normalizeOptionalString(input.workTitle),
  };

  return normalized.cluster
    || normalized.genre
    || normalized.lessonType
    || normalized.lessonModeKey
    || normalized.lessonModeName
    || normalized.numbering
    || normalized.pair
    || normalized.profile
    || normalized.sectionKind
    || normalized.unitImageUrl
    || normalized.unitName
    || normalized.workTitle
    ? normalized
    : null;
}

function normalizeWorksheetClusterLabel(value: string | null | undefined): string | null {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return null;
  }
  if (/^דרמה$/u.test(normalized)) {
    return "דרמה";
  }

  const extracted = normalized.match(
    /מקבץ\s*([^|,)\]]+?)(?=\s*צמד|$|\)|\]|,|\|)/u,
  );
  const clusterValue = (extracted?.[1] ?? normalized.replace(/^מקבץ\s*/u, ""))
    .replace(/\s+/gu, " ")
    .trim();

  return clusterValue ? `מקבץ ${clusterValue}` : null;
}

function normalizeWorksheetPairLabel(value: string | null | undefined): string | null {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return null;
  }

  const extracted = normalized.match(/צמד\s*([^|,)\]]+?)(?=$|\)|\]|,|\|)/u);
  const pairValue = (extracted?.[1] ?? normalized.replace(/^צמד\s*/u, ""))
    .replace(/\s+/gu, " ")
    .trim();

  return pairValue ? `צמד ${pairValue}` : null;
}

function splitWorksheetUnitName(
  value: string | null | undefined,
): { creatorName: string | null; workName: string | null } {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return {
      creatorName: null,
      workName: null,
    };
  }

  const parts = normalized
    .split("/")
    .map((part) => part.replace(/\s+/gu, " ").trim())
    .filter(Boolean);

  if (parts.length >= 2) {
    return {
      workName: parts[0] ?? null,
      creatorName: parts.slice(1).join(" / ") || null,
    };
  }

  return {
    creatorName: null,
    workName: normalized,
  };
}

function normalizeWorksheetLessonTitle(
  lessonTitle: string | null | undefined,
  creatorName: string | null | undefined,
): string | null {
  const normalizedTitle = normalizeOptionalString(lessonTitle);
  if (!normalizedTitle) {
    return null;
  }

  const normalizedCreator = normalizeOptionalString(creatorName);
  if (!normalizedCreator) {
    return normalizedTitle;
  }

  const escapedCreator = normalizedCreator.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const withoutCreatorPrefix = normalizedTitle
    .replace(new RegExp(`^${escapedCreator}\\s*[-–—:]\\s*`, "u"), "")
    .trim();

  return withoutCreatorPrefix || normalizedTitle;
}

function normalizeWorksheetUnitDisplayTitle(
  unitTitle: string | null | undefined,
): string | null {
  const normalized = normalizeOptionalString(unitTitle);
  if (!normalized) {
    return null;
  }

  const withoutGenre = normalized.replace(/^[^:：]+[:：]\s*/u, "").trim();
  return withoutGenre || normalized;
}

function shouldUseLegacyWorksheetStyle(
  input?: SyncMoodleWorksheetExaminerInstructionsInput | null,
): boolean {
  const profile = normalizeOptionalString(input?.profile)?.toLowerCase();
  if (profile === "legacy" || profile === "classe-live") {
    return true;
  }

  const cluster = normalizeOptionalString(input?.cluster);
  const pair = normalizeOptionalString(input?.pair);
  return (
    /^מקבץ(?:\s|$)/u.test(cluster ?? "")
    || /^צמד(?:\s|$)/u.test(pair ?? "")
    || /^דרמה$/u.test(cluster ?? "")
    || /^(?:roman|short-?story|story|poetry|shira|drama)(?:\s|$)/iu.test(cluster ?? "")
    || /^(?:רומן|סיפור\s+קצר)(?:\s|$)/u.test(cluster ?? "")
  );
}

function resolveLegacyWorksheetLessonBadge(
  lessonNumber: string | null | undefined,
  lessonType: string | null | undefined,
): string {
  const normalizedLessonType = normalizeOptionalString(lessonType);
  if (normalizedLessonType) {
    if (/פתיחה|מבוא/u.test(normalizedLessonType)) {
      return "🌱 פתיחה ומבוא";
    }

    if (/קריאה|עיון/u.test(normalizedLessonType)) {
      return "📖 קריאה ועיון";
    }

    if (/הרחבה|העמקה/u.test(normalizedLessonType)) {
      return "🔍 הרחבה והעמקה";
    }
  }

  const numericLessonNumber = Number.parseInt(normalizeOptionalString(lessonNumber) ?? "", 10);
  if (numericLessonNumber === 1 || numericLessonNumber === 2) {
    return "🌱 פתיחה ומבוא";
  }

  if (numericLessonNumber === 3) {
    return "📖 קריאה ועיון";
  }

  if (numericLessonNumber === 4 || numericLessonNumber === 5) {
    return "🔍 הרחבה והעמקה";
  }

  if (!normalizedLessonType) {
    return "🌱 פתיחה ומבוא";
  }

  return `🌱 ${normalizedLessonType}`;
}

function resolveWorksheetLessonBadge(
  lessonNumber: string | null | undefined,
  lessonType: string | null | undefined,
  sectionKind?: string | null | undefined,
): string {
  const normalizedLessonType = normalizeOptionalString(lessonType);
  const normalizedSectionKind = normalizeOptionalString(sectionKind);
  const combinedType = [normalizedSectionKind, normalizedLessonType].filter(Boolean).join(" ");
  if (combinedType) {
    if (/^(intro)$/iu.test(normalizedSectionKind ?? "") || /הקדמה|פתיחה|מבוא/u.test(combinedType)) {
      return "🌱 הקדמה ומבוא";
    }

    if (/^(analysis)$/iu.test(normalizedSectionKind ?? "") || /עיון|ניתוח|קריאה/u.test(combinedType)) {
      return "📖 עיון וניתוח";
    }

    if (/^(echo)$/iu.test(normalizedSectionKind ?? "") || /הדהוד|הרחבה|העמקה/u.test(combinedType)) {
      return "🎤 הדהוד";
    }

    if (/^(exam|lottery)$/iu.test(normalizedSectionKind ?? "") || /בגרות|מסכמת|הערכה/u.test(combinedType)) {
      return "❔ שאלת בגרות";
    }
  }

  const numericLessonNumber = Number.parseInt(normalizeOptionalString(lessonNumber) ?? "", 10);
  if (numericLessonNumber === 1 || numericLessonNumber === 2) {
    return "🌱 הקדמה ומבוא";
  }

  if (numericLessonNumber >= 3 && numericLessonNumber <= 6) {
    return "📖 עיון וניתוח";
  }

  if (numericLessonNumber >= 7 && numericLessonNumber <= 10) {
    return "🎤 הדהוד";
  }

  if (numericLessonNumber >= 11) {
    return "❔ שאלת בגרות";
  }

  if (!normalizedLessonType) {
    return "🌱 הקדמה ומבוא";
  }

  return `🌱 ${normalizedLessonType}`;
}

function splitWorksheetLessonBadge(
  badge: string,
): { icon: string; text: string } {
  const normalizedBadge = normalizeOptionalString(badge) ?? "";
  const match = normalizedBadge.match(/^(\S+)\s+(.+)$/u);
  if (!match) {
    return {
      icon: "🌱",
      text: normalizedBadge || "הקדמה ומבוא",
    };
  }

  return {
    icon: match[1] ?? "🌱",
    text: match[2] ?? normalizedBadge,
  };
}

function normalizeWorksheetLessonModeName(value: string | null | undefined): string | null {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return null;
  }

  if (
    /^(two-choice-paths|choice-paths)$/iu.test(normalized)
    || /שני\s+מסלולי\s+בחירה|שתי\s+אפשרויות\s+מענה|מסלול\s+ראשון/u.test(normalized)
  ) {
    return "שני מסלולי בחירה";
  }

  if (
    /^(no-ai|without-ai)$/iu.test(normalized)
    || /משימה\s+ללא\s+AI|ללא\s+AI|ללא\s+שימוש|לא\s+השתמש|שלא\s+השתמש/u.test(normalized)
  ) {
    return "משימה ללא AI";
  }

  return null;
}

function resolveWorksheetLessonModeName(
  input?: SyncMoodleWorksheetExaminerInstructionsInput | null,
): string | null {
  if (!input) {
    return null;
  }

  return normalizeWorksheetLessonModeName(input.lessonModeName)
    ?? normalizeWorksheetLessonModeName(input.lessonModeKey)
    ?? normalizeWorksheetLessonModeName(input.workTitle)
    ?? normalizeWorksheetLessonModeName(input.lessonType);
}

function resolveWorksheetLessonModeIcon(modeName: string): string {
  if (/שני\s+מסלולי/u.test(modeName)) {
    return "🧭";
  }

  return "AI";
}

function resolveWorksheetLessonModePalette(modeName: string): {
  background: string;
  border: string;
  text: string;
} {
  if (/שני\s+מסלולי/u.test(modeName)) {
    return {
      background: "#eef2ff",
      border: "#c7d2fe",
      text: "#312e81",
    };
  }

  return {
    background: "#f8fafc",
    border: "#cbd5e1",
    text: "#334155",
  };
}

function buildSafrut5781ModeExaminerGuidanceHtml(modeName: string | null): string {
  if (!modeName) {
    return "";
  }

  if (/שני\s+מסלולי/u.test(modeName)) {
    return [
      `<div class="nolink" dir="rtl" style="width: 100%; max-width: 900px; margin: 22px auto 0; font-family: 'Assistant', Arial, sans-serif; direction: rtl; text-align: right; color: #1e293b;">`,
      `<div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 18px; padding: 22px 26px; box-shadow: 0 3px 12px rgba(15, 23, 42, 0.04);">`,
      `<div style="display: flex; align-items: center; gap: 10px; margin-bottom: 14px;">`,
      `<span style="width: 38px; height: 38px; border-radius: 50%; background-color: #eef2ff; color: #312e81; border: 1px solid #c7d2fe; display: inline-flex; align-items: center; justify-content: center; font-size: 21px;">🧭</span>`,
      `<strong style="font-size: 1.25rem; color: #111827;">הנחייה למשימת שני מסלולי בחירה</strong>`,
      `</div>`,
      `<div style="font-size: 1.125rem; line-height: 1.7; color: #334155;">`,
      `<p style="margin: 0 0 12px 0;">במשימה זו עומדות בפני התלמידים שתי אפשרויות מענה. עליהם לבחור מסלול אחד בלבד ולפעול לפי ההנחיות שלו.</p>`,
      `<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px;">`,
      `<div style="background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px 18px;">`,
      `<strong style="display: block; color: #475569; margin-bottom: 6px;">מסלול ראשון - ללא שימוש בכלי בינה מלאכותית</strong>`,
      `<span>התלמידים עונים בקולם האישי, ללא שימוש בכלי AI לאורך תהליך הכתיבה והמענה.</span>`,
      `</div>`,
      `<div style="background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px 18px;">`,
      `<strong style="display: block; color: #9d174d; margin-bottom: 6px;">מסלול שני - באמצעות כלי בינה מלאכותית</strong>`,
      `<span>התלמידים מתעדים את תהליך העבודה עם כלי הבינה ומדגישים את התרומה האישית, ההבנה והחשיבה שלהם בתוצר הסופי.</span>`,
      `</div>`,
      `</div>`,
      `</div>`,
      `</div>`,
      `</div>`,
    ].join("");
  }

  if (/משימה\s+ללא\s+AI/u.test(modeName)) {
    return [
      `<div class="nolink" dir="rtl" style="width: 100%; max-width: 900px; margin: 22px auto 0; font-family: 'Assistant', Arial, sans-serif; direction: rtl; text-align: right; color: #1e293b;">`,
      `<div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 18px; padding: 22px 26px; box-shadow: 0 3px 12px rgba(15, 23, 42, 0.04);">`,
      `<div style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px;">`,
      `<span style="width: 38px; height: 38px; border-radius: 50%; background-color: #ffffff; color: #334155; border: 1px solid #cbd5e1; display: inline-flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 900;">AI</span>`,
      `<strong style="font-size: 1.25rem; color: #111827;">הנחייה למשימה ללא AI</strong>`,
      `</div>`,
      `<div style="font-size: 1.125rem; line-height: 1.7; color: #334155;">`,
      `<p style="margin: 0;">משימת ההדהוד מזמינה ביטוי אישי וקול ייחודי. לכן, במשימה זו אין להשתמש בכלי בינה מלאכותית. יש לענות באופן עצמאי, מתוך הבנת היצירה ומתוך עמדת התלמידים.</p>`,
      `</div>`,
      `</div>`,
      `</div>`,
    ].join("");
  }

  return "";
}

function buildWorksheetLessonSectionLabelHtml(
  input?: SyncMoodleWorksheetExaminerInstructionsInput | null,
): string | null {
  const normalized = normalizeWorksheetExaminerInstructionsInput(input);
  if (!normalized?.numbering && !normalized?.lessonType) {
    return null;
  }

  if (shouldUseLegacyWorksheetStyle(normalized)) {
    const badge = resolveLegacyWorksheetLessonBadge(normalized?.numbering, normalized?.lessonType);
    const { icon, text } = splitWorksheetLessonBadge(badge);
    return [
      `<div style="text-align: right; width: 100%; direction: rtl;">`,
      `<div style="display: inline-flex; align-items: center; padding: 8px 16px; background-color: #ebf3f7; border-radius: 10px; font-family: 'Assistant', sans-serif; color: #385e7a; font-size: 18px; gap: 10px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); line-height: 1.2; text-align: right;">`,
      `<span style="font-size: 1.2em; display: flex; align-items: center; justify-content: center;">${escapeHtml(icon)}</span>`,
      `<span style="font-weight: 500;">${escapeHtml(text)}</span>`,
      `</div>`,
      `</div>`,
    ].join("");
  }

  const badge = resolveWorksheetLessonBadge(
    normalized?.numbering,
    normalized?.lessonType,
    normalized?.sectionKind,
  );
  const { icon, text } = splitWorksheetLessonBadge(badge);
  const palette = resolveWorksheetLessonSectionLabelPalette(text);

  return [
    `<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">`,
    `<div style="text-align: right; width: 100%; direction: rtl;">`,
    `<div style="display: inline-flex; align-items: center; padding: 10px 18px 10px 22px; background-color: ${palette.background}; border: 1px solid ${palette.border}; border-right: 5px solid ${palette.accent}; border-radius: 999px; font-family: 'Assistant', Arial, sans-serif; color: ${palette.text}; font-size: 18px; gap: 12px; box-shadow: 0 2px 10px rgba(15, 23, 42, 0.06); line-height: 1.2; text-align: right;">`,
    `<span style="width: 34px; height: 34px; border-radius: 50%; background-color: #ffffff; display: flex; align-items: center; justify-content: center; font-size: 20px; box-shadow: inset 0 0 0 1px ${palette.border};">${escapeHtml(icon)}</span>`,
    `<span style="font-weight: 800;">${escapeHtml(text)}</span>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function resolveWorksheetLessonSectionLabelPalette(text: string): {
  accent: string;
  background: string;
  border: string;
  text: string;
} {
  if (/עיון|ניתוח|קריאה/u.test(text)) {
    return {
      accent: "#2563eb",
      background: "#eff6ff",
      border: "#bfdbfe",
      text: "#1e3a8a",
    };
  }

  if (/הדהוד|הרחבה|העמקה/u.test(text)) {
    return {
      accent: "#a855f7",
      background: "#faf5ff",
      border: "#e9d5ff",
      text: "#581c87",
    };
  }

  if (/בגרות|מסכמת|הערכה/u.test(text)) {
    return {
      accent: "#d97706",
      background: "#fffbeb",
      border: "#fde68a",
      text: "#78350f",
    };
  }

  return {
    accent: "#16a34a",
    background: "#f0fdf4",
    border: "#bbf7d0",
    text: "#14532d",
  };
}

function buildWorksheetLessonSectionLabelName(
  input?: SyncMoodleWorksheetExaminerInstructionsInput | null,
): string | null {
  const normalized = normalizeWorksheetExaminerInstructionsInput(input);
  if (!normalized?.numbering && !normalized?.lessonType) {
    return null;
  }

  const badge = shouldUseLegacyWorksheetStyle(normalized)
    ? resolveLegacyWorksheetLessonBadge(normalized?.numbering, normalized?.lessonType)
    : resolveWorksheetLessonBadge(
      normalized?.numbering,
      normalized?.lessonType,
      normalized?.sectionKind,
    );
  const { text } = splitWorksheetLessonBadge(badge);
  return text || null;
}

type LegacyLiteratureWorksheetGenre = "roman" | "short-story" | "poetry";

type LegacyLiteratureWorksheetPalette = {
  accent: string;
  bannerBackground: string;
  border: string;
  headerImageUrl: string;
  label: string;
  softBackground: string;
  text: string;
};

function buildLegacyLiteratureTopBannerHtml(
  palette: LegacyLiteratureWorksheetPalette,
): string {
  return `<p dir="rtl"><img class="img-fluid" src="${escapeHtml(palette.headerImageUrl)}" alt="${escapeHtml(palette.label)}" width="1200" height="100"></p>`;
}

function resolveLegacyLiteratureWorksheetGenre(
  normalized: SyncMoodleWorksheetExaminerInstructionsInput,
): LegacyLiteratureWorksheetGenre | null {
  const combined = [
    normalized.genre,
    normalized.cluster,
    normalized.unitName,
  ].filter(Boolean).join(" ");

  if (/סיפור\s+קצר|short-?story/iu.test(combined)) {
    return "short-story";
  }

  if (/שירה|פיוט|poetry|shira/iu.test(combined)) {
    return "poetry";
  }

  if (/רומאן|רומן|roman|novel/iu.test(combined)) {
    return "roman";
  }

  return null;
}

function resolveLegacyLiteratureWorksheetPalette(
  genre: LegacyLiteratureWorksheetGenre,
): LegacyLiteratureWorksheetPalette {
  if (genre === "poetry") {
    return {
      accent: "#c88484",
      bannerBackground: "#f4dada",
      border: "#e2b8b8",
      headerImageUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/uploads/6533/FILE-20220901-1213HPWR9PYSUJNV.jpg",
      label: "שירה",
      softBackground: "#fdf5f5",
      text: "#a33535",
    };
  }

  if (genre === "short-story") {
    return {
      accent: "#649464",
      bannerBackground: "#eef7ee",
      border: "#b7d7b7",
      headerImageUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/uploads/6533/FILE-20220918-0926ZTHA3EH6Y1PQ.jpg",
      label: "סיפור קצר",
      softBackground: "#f5fbf5",
      text: "#285B2F",
    };
  }

  return {
    accent: "#AC9C24",
    bannerBackground: "#f8f5e2",
    border: "#ded28d",
    headerImageUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/uploads/6533/FILE-20220918-0912FP6ENHD5TQU1.jpg",
    label: "רומן",
    softBackground: "#fcf9ea",
    text: "#5A4D00",
  };
}

function buildLegacyWorksheetExaminerInstructionsHtml(
  normalized: SyncMoodleWorksheetExaminerInstructionsInput,
): string | null {
  const numbering = normalized.numbering;
  const workTitle = normalized.workTitle ?? null;
  const lessonType = normalized.lessonType ?? null;
  const cluster = normalizeWorksheetClusterLabel(normalized.cluster);
  if (cluster === "דרמה") {
    return buildDramaWorksheetExaminerInstructionsHtml(normalized);
  }

  const literatureGenre = resolveLegacyLiteratureWorksheetGenre(normalized);
  if (literatureGenre) {
    const metaLabel = literatureGenre === "poetry"
      ? [
        normalizeWorksheetClusterLabel(normalized.cluster),
        normalizeWorksheetPairLabel(normalized.pair),
      ].filter(Boolean).join(" | ")
      : "";
    return buildAccessibleLegacyLiteratureWorksheetExaminerInstructionsHtml(
      normalized,
      resolveLegacyLiteratureWorksheetPalette(literatureGenre),
      metaLabel || undefined,
    );
  }

  const pair = normalizeWorksheetPairLabel(normalized.pair);
  const { creatorName, workName } = splitWorksheetUnitName(normalized.unitName);
  const clusterPairLabel = [cluster, pair].filter(Boolean).join(" | ");
  const lessonTitle = normalizeWorksheetLessonTitle(workTitle, creatorName);
  const lessonBadge = resolveLegacyWorksheetLessonBadge(numbering, lessonType);

  if (!numbering && !lessonTitle && !clusterPairLabel && !workName) {
    return null;
  }

  const displayTitle = [numbering ? `${numbering}.` : null, lessonTitle]
    .filter(Boolean)
    .join(" ")
    .trim();

  return [
    `<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">`,
    `<div class="classe-live-worksheet-intro nolink" dir="rtl" style="width: 100%; max-width: 900px; margin: 18px auto 28px; direction: rtl; text-align: right; font-family: 'Assistant', Arial, sans-serif; color: #1e293b;">`,
    `<div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px;">`,
    `<div style="display: inline-flex; align-items: center; gap: 10px; padding: 8px 16px; background-color: #ebf3f7; border-radius: 10px; color: #385e7a; font-size: 18px; line-height: 1.2; box-shadow: 0 2px 8px rgba(0,0,0,0.05);">`,
    `<span style="font-size: 1.2em;">${escapeHtml(splitWorksheetLessonBadge(lessonBadge).icon)}</span>`,
    `<span style="font-weight: 700;">${escapeHtml(splitWorksheetLessonBadge(lessonBadge).text)}</span>`,
    `</div>`,
    clusterPairLabel
      ? `<div style="font-size: 1rem; color: #64748b; font-weight: 700;">${escapeHtml(clusterPairLabel)}</div>`
      : "",
    `</div>`,
    `<div style="background-color: #f8fbfd; border-right: 5px solid #385e7a; border-radius: 10px; padding: 22px 26px; box-shadow: 0 2px 8px rgba(15,23,42,0.06);">`,
    workName
      ? `<div style="font-size: 1.125rem; line-height: 1.5; color: #64748b; font-weight: 700; margin-bottom: 4px;">${escapeHtml(workName)}</div>`
      : "",
    displayTitle
      ? `<h2 style="font-size: 2rem; line-height: 1.2; color: #17324d; font-weight: 800; margin: 0 0 18px 0;">${escapeHtml(displayTitle)}</h2>`
      : "",
    `<div style="background-color: #ffffff; border-radius: 8px; padding: 18px 20px;">`,
    `<h3 style="font-size: 1.25rem; line-height: 1.4; color: #17324d; font-weight: 800; margin: 0 0 12px 0;">הנחיות לביצוע השיעור</h3>`,
    `<ul style="margin: 0; padding-right: 22px; font-size: 1.125rem; line-height: 1.7; color: #1e293b;">`,
    `<li style="margin-bottom: 8px;">קראו את ההנחיות והשלימו את המשימות לפי סדר הופעתן.</li>`,
    `<li style="margin-bottom: 8px;">תעדו תשובות ותובנות במחברת הדיגיטלית של השיעור.</li>`,
    `<li style="margin-bottom: 0;">לאחר השליחה ניתן לחזור לתשובות ולשפר אותן בהתאם להנחיית המורה.</li>`,
    `</ul>`,
    `</div>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function buildAccessibleLegacyLiteratureWorksheetExaminerInstructionsHtml(
  normalized: SyncMoodleWorksheetExaminerInstructionsInput,
  palette: LegacyLiteratureWorksheetPalette,
  metaLabel?: string,
): string | null {
  const numbering = normalized.numbering;
  const workTitle = normalized.workTitle ?? null;
  const lessonType = normalized.lessonType ?? null;
  const { creatorName, workName } = splitWorksheetUnitName(normalized.unitName);
  const lessonTitle = normalizeWorksheetLessonTitle(workTitle, creatorName);
  const unitTitle = normalizeWorksheetUnitDisplayTitle(
    workName ?? normalizeOptionalString(normalized.unitName),
  );
  const mainTitle = lessonTitle ?? workTitle ?? unitTitle;
  const lessonBadge = resolveLegacyWorksheetLessonBadge(numbering, lessonType);

  if (!numbering && !mainTitle && !unitTitle) {
    return null;
  }

  return [
    `<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">`,
    buildLegacyLiteratureTopBannerHtml(palette),
    `<div class="banner-container nolink" style="width: 100%; max-width: 900px; height: 320px; background-color: ${palette.bannerBackground}; border-radius: 0px 0px 40px 40px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.1); position: relative; display: flex; flex-direction: column;" dir="rtl">`,
    `<div class="background-overlay" style="position: absolute; top: 0; right: 0; bottom: 0; left: 0; background-image: url('https://images.unsplash.com/photo-1519791883288-dc8bd696e667?auto=format&amp;fit=crop&amp;q=80&amp;w=1000'); background-size: cover; background-position: left center; opacity: 0.35; z-index: 0; -webkit-mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); pointer-events: none;">&nbsp;</div>`,
    `<div class="content" style="flex: 1; display: flex; align-items: center; justify-content: flex-start; padding: 0 60px; position: relative; z-index: 1;">`,
    `<div class="lesson-num" style="font-size: 150px; font-weight: bold; color: ${palette.text}; margin-left: 30px; font-family: 'Times New Roman', serif; line-height: 1;">${escapeHtml(numbering ?? "\u00a0")}</div>`,
    `<div class="text-group" style="display: flex; flex-direction: column; text-align: right; min-width: 0;">`,
    `<div class="sub-title" style="font-size: 14pt;"><span style="color: #595959;"><strong>${escapeHtml(metaLabel || palette.label)}</strong></span></div>`,
    unitTitle
      ? `<div class="sub-title nolink" style="font-size: 34px; font-weight: 400; color: ${palette.text}; margin-bottom: -5px;"><span class="nolink">${escapeHtml(unitTitle)}</span></div>`
      : "",
    mainTitle
      ? `<div class="main-title nolink" style="font-size: 68px; font-weight: 800; color: ${palette.text}; line-height: 1; overflow-wrap: break-word;"><span class="nolink">${escapeHtml(mainTitle)}</span></div>`
      : "",
    `</div>`,
    `</div>`,
    `<div class="badge nolink" style="position: absolute; bottom: 20px; right: 40px; background-color: #fff !important; border: 1px solid #ddd !important; padding: 5px 15px !important; border-radius: 5px !important; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 600 !important; color: #333 !important; box-shadow: 0 2px 5px rgba(0,0,0,0.05); z-index: 2;"><strong><span class="nolink" style="color: #333 !important;">${escapeHtml(lessonBadge)}</span></strong></div>`,
    `</div>`,
    `<div class="nolink" dir="rtl" style="width: 100%; max-width: 850px; margin: 40px auto; font-family: 'Assistant', Arial, sans-serif; text-align: right; overflow: visible; position: relative; padding-top: 30px;">`,
    `<div style="display: block; margin-bottom: -28px; margin-right: 30px; position: relative; z-index: 10;">`,
    `<div style="width: 56px; height: 56px; background-color: #ffffff; border-radius: 50%; box-shadow: 0 4px 10px rgba(0,0,0,0.12); border: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: center;">`,
    `<span style="font-size: 26px;" role="img" aria-label="נורה">💡</span>`,
    `</div>`,
    `</div>`,
    `<div style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #cbd5e1 0%, #f1f5f9 100%);">`,
    `<div style="background-color: #ffffff; padding: 45px 35px 35px 35px; border-radius: 18px; box-sizing: border-box;">`,
    `<h2 style="color: #0f172a; font-size: 24px; font-weight: 800; margin: 0 0 25px 0; border-bottom: 2px solid #f1f5f9; padding-bottom: 10px;">הנחיות לביצוע השיעור</h2>`,
    `<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 30px; margin-bottom: 30px;">`,
    `<div style="font-size: 17px; color: #1e293b; line-height: 1.6;">`,
    `<div style="font-weight: 800; color: #1d4ed8; margin-bottom: 12px; font-size: 19px; display: flex; align-items: center; gap: 8px;"><span aria-hidden="true">📓</span> תיעוד במחברת דיגיטלית</div>`,
    `<ul style="margin: 0; padding-right: 20px; list-style-type: none;">`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #1d4ed8;">•</span><strong>תיעוד:</strong> סכמו משימות ותובנות. הקפידו על כותרת ברורה: שם היצירה + שם השיעור.</li>`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #1d4ed8;">•</span><strong>מרחב אישי:</strong> רק אתם והמורה שותפים לכתיבה ולצפייה בתוצרים.</li>`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #1d4ed8;">•</span><strong>סיכום עצמאי:</strong> סכמו במילים שלכם. ניתן לצטט מהיצירה עצמה בעת הצורך.</li>`,
    `</ul>`,
    `</div>`,
    `<div style="font-size: 17px; color: #1e293b; line-height: 1.6;">`,
    `<div style="font-weight: 800; color: #15803d; margin-bottom: 12px; font-size: 19px; display: flex; align-items: center; gap: 8px;"><span aria-hidden="true">🎯</span> משימות וציונים</div>`,
    `<ul style="margin: 0; padding-right: 20px; list-style-type: none;">`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #15803d;">•</span><strong>סיום שיעור:</strong> ודאו שכל המשימות הושלמו לקבלת משוב מילולי כללי.</li>`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #15803d;">•</span><strong>שיפור תשובות:</strong> ניתן לתקן פעם אחת לאחר השליחה. הניסיון האחרון קובע.</li>`,
    `</ul>`,
    `</div>`,
    `</div>`,
    `<div style="border-top: 1px solid #f1f5f9; padding-top: 20px; font-size: 16px; color: #1e293b; line-height: 1.5; font-weight: bold; display: flex; align-items: flex-start; gap: 10px;">`,
    `<span style="color: #92400e; font-size: 1.2em;">🔔</span> השיעור עשוי להיחסם לאחר מענה עליו, לכן מומלץ לתעד חלקים חשובים במחברת הדיגיטלית.`,
    `</div>`,
    `</div>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function buildDramaWorksheetExaminerInstructionsHtml(
  normalized: SyncMoodleWorksheetExaminerInstructionsInput,
): string | null {
  const numbering = normalized.numbering;
  const workTitle = normalized.workTitle ?? null;
  const lessonType = normalized.lessonType ?? null;
  const { creatorName, workName } = splitWorksheetUnitName(normalized.unitName);
  const lessonTitle = normalizeWorksheetLessonTitle(workTitle, creatorName);
  const unitTitle = normalizeWorksheetUnitDisplayTitle(
    workName ?? normalizeOptionalString(normalized.unitName),
  );
  const mainTitle = lessonTitle ?? workTitle ?? unitTitle;
  const lessonBadge = resolveLegacyWorksheetLessonBadge(numbering, lessonType);
  const headerImageUrl =
    process.env.DRAMA_WORKSHEET_HEADER_IMAGE_URL?.trim()
    || "https://lomdot.education.gov.il/sulamot/tenlamilim/uploads/6533/FILE-20220918-0924P2URW3ELVW85.jpg";

  if (!numbering && !mainTitle && !unitTitle) {
    return null;
  }

  return [
    `<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">`,
    `<p dir="rtl"><img class="img-fluid" src="${escapeHtml(headerImageUrl)}" alt="דרמה" width="1200" height="100"></p>`,
    `<div class="banner-container nolink" style="width: 100%; max-width: 900px; height: 320px; background-color: #f4dada; border-radius: 0px 0px 40px 40px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.1); position: relative; display: flex; flex-direction: column;" dir="rtl">`,
    `<div class="background-overlay" style="position: absolute; top: 0; right: 0; bottom: 0; left: 0; background-image: url('https://images.unsplash.com/photo-1519791883288-dc8bd696e667?auto=format&amp;fit=crop&amp;q=80&amp;w=1000'); background-size: cover; background-position: left center; opacity: 0.35; z-index: 0; -webkit-mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); pointer-events: none;">&nbsp;</div>`,
    `<div class="content" style="flex: 1; display: flex; align-items: center; justify-content: flex-start; padding: 0 60px; position: relative; z-index: 1;">`,
    `<div class="lesson-num" style="font-size: 150px; font-weight: bold; color: #b26225; margin-left: 30px; font-family: 'Times New Roman', serif; line-height: 1;">${escapeHtml(numbering ?? "\u00a0")}</div>`,
    `<div class="text-group" style="display: flex; flex-direction: column; text-align: right;">`,
    `<div class="sub-title" style="font-size: 14pt;"><span style="color: #595959;"><strong>דרמה</strong></span></div>`,
    unitTitle
      ? `<div class="sub-title nolink" style="font-size: 34px; font-weight: 400; color: #b26225; margin-bottom: -5px;"><span class="nolink">${escapeHtml(unitTitle)}</span></div>`
      : "",
    mainTitle
      ? `<div class="main-title nolink" style="font-size: 68px; font-weight: 800; color: #b26225; line-height: 1;"><span class="nolink">${escapeHtml(mainTitle)}</span></div>`
      : "",
    `</div>`,
    `</div>`,
    `<div class="badge nolink" style="position: absolute; bottom: 20px; right: 40px; background-color: #fff; border: 1px solid #ddd; padding: 5px 15px; border-radius: 5px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 600; color: #333; box-shadow: 0 2px 5px rgba(0,0,0,0.05); z-index: 2;"><strong><span class="nolink">${escapeHtml(lessonBadge)}</span></strong></div>`,
    `</div>`,
    `<div class="nolink" dir="rtl" style="width: 100%; max-width: 850px; margin: 40px auto; font-family: 'Assistant', Arial, sans-serif; text-align: right; overflow: visible; position: relative; padding-top: 30px;">`,
    `<div style="display: block; margin-bottom: -28px; margin-right: 30px; position: relative; z-index: 10;">`,
    `<div style="width: 56px; height: 56px; background-color: #ffffff; border-radius: 50%; box-shadow: 0 4px 10px rgba(0,0,0,0.12); border: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: center;">`,
    `<span style="font-size: 26px;" role="img" aria-label="נורה">💡</span>`,
    `</div>`,
    `</div>`,
    `<div style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #cbd5e1 0%, #f1f5f9 100%);">`,
    `<div style="background-color: #ffffff; padding: 45px 35px 35px 35px; border-radius: 18px; box-sizing: border-box;">`,
    `<h2 style="color: #0f172a; font-size: 24px; font-weight: 800; margin: 0 0 25px 0; border-bottom: 2px solid #f1f5f9; padding-bottom: 10px;">הנחיות לביצוע השיעור</h2>`,
    `<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 30px; margin-bottom: 30px;">`,
    `<div style="font-size: 17px; color: #1e293b; line-height: 1.6;">`,
    `<div style="font-weight: 800; color: #1d4ed8; margin-bottom: 12px; font-size: 19px; display: flex; align-items: center; gap: 8px;"><span aria-hidden="true">📓</span> תיעוד במחברת דיגיטלית</div>`,
    `<ul style="margin: 0; padding-right: 20px; list-style-type: none;">`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #1d4ed8;">•</span><strong>תיעוד:</strong> סכמו משימות ותובנות. הקפידו על כותרת ברורה: שם היצירה + שם השיעור.</li>`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #1d4ed8;">•</span><strong>מרחב אישי:</strong> רק אתם והמורה שותפים לכתיבה ולצפייה בתוצרים.</li>`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #1d4ed8;">•</span><strong>סיכום עצמאי:</strong> סכמו במילים שלכם. ניתן לצטט מהיצירה עצמה בעת הצורך.</li>`,
    `</ul>`,
    `</div>`,
    `<div style="font-size: 17px; color: #1e293b; line-height: 1.6;">`,
    `<div style="font-weight: 800; color: #15803d; margin-bottom: 12px; font-size: 19px; display: flex; align-items: center; gap: 8px;"><span aria-hidden="true">🎯</span> משימות וציונים</div>`,
    `<ul style="margin: 0; padding-right: 20px; list-style-type: none;">`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #15803d;">•</span><strong>סיום שיעור:</strong> ודאו שכל המשימות הושלמו לקבלת משוב מילולי כללי.</li>`,
    `<li style="margin-bottom: 12px; position: relative;"><span style="position: absolute; right: -15px; color: #15803d;">•</span><strong>שיפור תשובות:</strong> ניתן לתקן פעם אחת לאחר השליחה. הניסיון האחרון קובע.</li>`,
    `</ul>`,
    `</div>`,
    `</div>`,
    `<div style="border-top: 1px solid #f1f5f9; padding-top: 20px; font-size: 16px; color: #1e293b; line-height: 1.5; font-weight: bold; display: flex; align-items: flex-start; gap: 10px;">`,
    `<span style="color: #92400e; font-size: 1.2em;">🔔</span> השיעור עשוי להיחסם לאחר מענה עליו, לכן מומלץ לתעד חלקים חשובים במחברת הדיגיטלית.`,
    `</div>`,
    `</div>`,
    `</div>`,
    `</div>`,
  ].join("");
}

function buildWorksheetExaminerInstructionsHtml(
  input?: SyncMoodleWorksheetExaminerInstructionsInput | null,
): string | null {
  const normalized = normalizeWorksheetExaminerInstructionsInput(input);
  if (!normalized) {
    return null;
  }

  if (shouldUseLegacyWorksheetStyle(normalized)) {
    return buildLegacyWorksheetExaminerInstructionsHtml(normalized);
  }

  const numbering = normalized.numbering;
  const workTitle = normalized.workTitle ?? null;
  const lessonType = normalized.lessonType ?? null;
  const { creatorName, workName } = splitWorksheetUnitName(normalized.unitName);
  const lessonTitle = normalizeWorksheetLessonTitle(workTitle, creatorName);
  const lessonBadge = resolveWorksheetLessonBadge(numbering, lessonType, normalized.sectionKind);
  const lessonModeName = resolveWorksheetLessonModeName(normalized);
  const lessonModePalette = lessonModeName
    ? resolveWorksheetLessonModePalette(lessonModeName)
    : null;
  const unitTitle = normalizeWorksheetUnitDisplayTitle(
    workName ?? normalizeOptionalString(normalized.unitName),
  );
  const mainTitle = lessonTitle ?? workTitle ?? unitTitle;

  if (!numbering && !mainTitle && !unitTitle) {
    return null;
  }

  const headerImageUrl =
    process.env.SAFRUT5781_WORKSHEET_HEADER_IMAGE_URL?.trim() ||
    "https://artzi.lms.education.gov.il/pluginfile.php/2249336/mod_moeworksheets/intro/glishat-ruach.jpg";

  return [
    `<p><img class="img-fluid" src="${escapeHtml(headerImageUrl)}" alt="שירה מודרנית" width="1200" height="100"></p>`,
    `<div class="banner-container nolink" style="width: 100%; max-width: 900px; height: 320px; background-color: #f4dada; border-radius: 0px 0px 40px 40px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.1); position: relative; display: flex; flex-direction: column;">`,
    `<div class="background-overlay" style="position: absolute; top: 0; right: 0; bottom: 0; left: 0; background-image: url('https://images.unsplash.com/photo-1519791883288-dc8bd696e667?auto=format&amp;fit=crop&amp;q=80&amp;w=1000'); background-size: cover; background-position: left center; opacity: 0.35; z-index: 0; -webkit-mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); mask-image: linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,0) 70%); pointer-events: none;"></div>`,
    `<div class="content" style="flex: 1; display: flex; align-items: center; justify-content: flex-start; padding: 0 60px; position: relative; z-index: 1;">`,
    `<div class="lesson-num" style="font-size: 150px; font-weight: bold; color: #a33535; margin-left: 30px; font-family: 'Times New Roman', serif; line-height: 1;">${escapeHtml(numbering ?? "")}</div>`,
    `<div class="text-group" style="display: flex; flex-direction: column; text-align: right;">`,
    unitTitle
      ? `<div class="sub-title nolink" style="font-size: 34px; font-weight: 400; color: #a33535; margin-bottom: -5px;"><span class="nolink">${escapeHtml(unitTitle)}</span></div>`
      : "",
    mainTitle
      ? `<div class="main-title nolink" style="font-size: 68px; font-weight: 800; color: #a33535; line-height: 1;"><span class="nolink">${escapeHtml(mainTitle)}</span></div>`
      : "",
    `</div>`,
    `</div>`,
    `<div class="badge nolink" style="position: absolute; bottom: 20px; right: 40px; background-color: #fff; border: 1px solid #ddd; padding: 5px 15px; border-radius: 5px; display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 600; color: #333; box-shadow: 0 2px 5px rgba(0,0,0,0.05); z-index: 2;"><strong><span class="nolink">${escapeHtml(lessonBadge)}</span></strong>${lessonModeName && lessonModePalette ? `<span class="nolink" style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px; border-radius: 999px; background-color: ${lessonModePalette.background}; border: 1px solid ${lessonModePalette.border}; color: ${lessonModePalette.text}; font-size: 14px; font-weight: 800;"><span>${escapeHtml(resolveWorksheetLessonModeIcon(lessonModeName))}</span><span>${escapeHtml(lessonModeName)}</span></span>` : ""}</div>`,
    `</div>`,
    buildSafrut5781ModeExaminerGuidanceHtml(lessonModeName),
  ].join("");
}

function buildWorksheetActivityName(
  input?: SyncMoodleWorksheetExaminerInstructionsInput | null,
): string | null {
  const normalized = normalizeWorksheetExaminerInstructionsInput(input);
  if (!normalized) {
    return null;
  }

  const numbering = normalized.numbering;
  const { creatorName, workName } = splitWorksheetUnitName(normalized.unitName);
  const isLegacyWorksheet = shouldUseLegacyWorksheetStyle(normalized);
  const lessonTitle =
    normalizeWorksheetLessonTitle(normalized.workTitle, creatorName)
    ?? normalizeOptionalString(normalized.workTitle);
  const activityTitle =
    lessonTitle
    || workName
    || normalizeOptionalString(normalized.unitName);
  const unitWorkTitle = normalizeWorksheetUnitDisplayTitle(
    workName ?? normalizeOptionalString(normalized.unitName),
  );
  const displayTitle =
    !isLegacyWorksheet
    && activityTitle
    && unitWorkTitle
    && activityTitle !== unitWorkTitle
    && !activityTitle.endsWith(`(${unitWorkTitle})`)
      ? `${activityTitle} (${unitWorkTitle})`
      : activityTitle;

  if (!displayTitle && !numbering) {
    return null;
  }

  if (!numbering) {
    return displayTitle;
  }

  return isLegacyWorksheet
    ? `${numbering}.${displayTitle ?? "דף עבודה"}`
    : `${numbering}. ${displayTitle ?? "דף עבודה"}`;
}

function resolveOptionalStorageStatePath(rawPath: string): string | null {
  if (!rawPath) {
    return null;
  }

  const resolved = path.resolve(rawPath);
  return existsSync(resolved) ? resolved : null;
}

function resolvePersistedStorageStatePath(): string {
  if (STORAGE_STATE_PATH) {
    return path.resolve(STORAGE_STATE_PATH);
  }

  return resolveOptionalStorageStatePath(DEFAULT_STORAGE_STATE_PATH)
    ?? resolveOptionalStorageStatePath(CWD_STORAGE_STATE_PATH)
    ?? resolveOptionalStorageStatePath(CWD_FALLBACK_STORAGE_STATE_PATH)
    ?? DEFAULT_STORAGE_STATE_PATH;
}

function resolveExistingPersistedStorageStatePath(): string | null {
  return resolveOptionalStorageStatePath(STORAGE_STATE_PATH)
    ?? resolveOptionalStorageStatePath(DEFAULT_STORAGE_STATE_PATH)
    ?? resolveOptionalStorageStatePath(CWD_STORAGE_STATE_PATH)
    ?? resolveOptionalStorageStatePath(CWD_FALLBACK_STORAGE_STATE_PATH);
}

function parseCatValueFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const category = parsed.searchParams.get("category");
    if (category?.trim()) {
      return category.trim();
    }

    const cat = parsed.searchParams.get("cat");
    return cat?.trim() ? cat.trim() : null;
  } catch {
    return null;
  }
}

function parseHtmlDocument(html: string): Document {
  return new JSDOM(html).window.document;
}

function hasTagName(node: unknown, tagName: string): node is { tagName: string } {
  return (
    !!node &&
    typeof node === "object" &&
    "tagName" in node &&
    String((node as { tagName?: unknown }).tagName).toUpperCase() === tagName
  );
}

function isAnchorElement(node: unknown): node is HTMLAnchorElement {
  return hasTagName(node, "A");
}

function isButtonElement(node: unknown): node is HTMLButtonElement {
  return hasTagName(node, "BUTTON");
}

function isFormElement(node: unknown): node is HTMLFormElement {
  return hasTagName(node, "FORM");
}

function isInputElement(node: unknown): node is HTMLInputElement {
  return hasTagName(node, "INPUT");
}

function isSelectElement(node: unknown): node is HTMLSelectElement {
  return hasTagName(node, "SELECT");
}

function isTextAreaElement(node: unknown): node is HTMLTextAreaElement {
  return hasTagName(node, "TEXTAREA");
}

function isLoginResponse(url: string, body: string): boolean {
  return (
    url.includes("lgn.edu.gov.il/nidp/") ||
    body.includes("id=\"userName\"") ||
    body.includes("id='userName'") ||
    body.includes("idCardForm")
  );
}

function isGeneralSsoErrorUrl(url: string): boolean {
  return url.includes("lgn.edu.gov.il/nidp/edu/index.html?page=GeneralError");
}

function hasAutomatedMoodleCredentials(): boolean {
  return !!MOODLE_USERNAME && !!MOODLE_PASSWORD;
}

function assertAuthenticatedResponse(url: string, body: string): void {
  if (!isLoginResponse(url, body)) {
    return;
  }

  throw new Error(
    "HTTP-only Moodle sync needs an authenticated session. Configure MOODLE_STORAGE_STATE_PATH or MOODLE_COOKIE_HEADER, or set MOODLE_USERNAME / MOODLE_PASSWORD for automatic session refresh.",
  );
}

async function readHtmlResponse(
  response: APIResponse,
  label: string,
  fileName?: string,
): Promise<HtmlPage> {
  const body = await response.text();
  const url = response.url();
  assertAuthenticatedResponse(url, body);

  if (fileName) {
    writeHtmlArtifact(fileName, body);
  }

  if (!response.ok()) {
    throw new Error(`${label} failed (HTTP ${response.status()})`);
  }

  return {
    body,
    url,
    response,
    doc: parseHtmlDocument(body),
  };
}

async function getHtmlPage(
  context: APIRequestContext,
  url: string,
  label: string,
  fileName?: string,
): Promise<HtmlPage> {
  const response = await context.get(url, { failOnStatusCode: false });
  return readHtmlResponse(response, label, fileName);
}

async function postMoodleAjaxRequest<T>(
  context: APIRequestContext,
  origin: string,
  sesskey: string,
  info: string,
  methodName: string,
  args: Record<string, string>,
): Promise<T> {
  const response = await context.post(
    `${origin}/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=${encodeURIComponent(info)}`,
    {
      failOnStatusCode: false,
      headers: {
        "content-type": "application/json; charset=UTF-8",
        origin,
      },
      data: JSON.stringify([
        {
          index: 0,
          methodname: methodName,
          args,
        },
      ]),
    },
  );
  const body = await response.text();
  const url = response.url();
  assertAuthenticatedResponse(url, body);

  if (!response.ok()) {
    throw new Error(`Moodle ajax '${info}' failed (HTTP ${response.status()})`);
  }

  let parsed: MoodleAjaxEnvelope<T>[];
  try {
    parsed = JSON.parse(body) as MoodleAjaxEnvelope<T>[];
  } catch (error) {
    throw new Error(
      `Moodle ajax '${info}' returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const first = parsed[0];
  if (!first) {
    throw new Error(`Moodle ajax '${info}' returned an empty response.`);
  }

  if (first.error) {
    const message =
      first.exception?.message?.trim()
      || first.message?.trim()
      || `Moodle ajax '${info}' returned an error.`;
    throw new Error(message);
  }

  return first.data;
}

function extractCourseEditModeContext(doc: Document, html: string): string {
  const contextInput = doc.querySelector("form.editmode-switch-form input[name='context']");
  const inputValue = isInputElement(contextInput) ? contextInput.value?.trim() ?? "" : "";
  if (inputValue) {
    return inputValue;
  }

  const match = html.match(/"contextid":(\d+)/);
  if (match?.[1]) {
    return match[1];
  }

  throw new Error("Could not extract Moodle course edit-mode context.");
}

async function getCourseEditModePage(
  context: APIRequestContext,
  origin: string,
  courseId: string,
  sectionId?: string,
  fileName?: string,
): Promise<HtmlPage> {
  const courseViewUrl = sectionId
    ? buildCourseSectionViewUrl(origin, courseId, sectionId)
    : `${origin}/course/view.php?id=${courseId}`;
  const initialPage = await getHtmlPage(
    context,
    courseViewUrl,
    "Course page before enabling edit mode",
  );
  const sesskey = extractSesskey(initialPage.doc, initialPage.body);
  const editModeContext = extractCourseEditModeContext(initialPage.doc, initialPage.body);

  const enableResponse = await context.post(`${origin}/editmode.php`, {
    failOnStatusCode: false,
    form: {
      setmode: "1",
      sesskey,
      pageurl: courseViewUrl,
      context: editModeContext,
    },
  });
  await readHtmlResponse(enableResponse, "Enable course edit mode");

  return getHtmlPage(
    context,
    courseViewUrl,
    "Course page with edit mode enabled",
    fileName,
  );
}

function extractCourseSections(doc: Document): CourseSectionSummary[] {
  const sections = Array.from(doc.querySelectorAll("li.section[data-id][data-sectionid]"))
    .map((sectionNode, index) => {
      const sectionId = sectionNode.getAttribute("data-id")?.trim() ?? "";
      const sectionNumber = sectionNode.getAttribute("data-sectionid")?.trim() ?? "";
      if (!sectionId || !sectionNumber) {
        return null;
      }

      return {
        index,
        sectionId,
        sectionNumber,
        title: normalizeInlineText(sectionNode.querySelector(".sectionname")?.textContent),
        isPageSection: sectionNode.classList.contains("section-page"),
        isTopicSection: sectionNode.classList.contains("section-topic"),
      };
    })
    .filter((section): section is NonNullable<typeof section> => section !== null);

  return sections;
}

function findCourseSectionById(
  sections: CourseSectionSummary[],
  sectionId: string,
): CourseSectionSummary | null {
  return sections.find((section) => section.sectionId === sectionId) ?? null;
}

function isCourseSectionChildOfParent(
  sections: CourseSectionSummary[],
  parentSectionId: string,
  childSectionId: string,
): boolean {
  const parentIndex = sections.findIndex((section) => section.sectionId === parentSectionId);
  const childIndex = sections.findIndex((section) => section.sectionId === childSectionId);
  if (parentIndex < 0 || childIndex <= parentIndex) {
    return false;
  }

  const nextPageIndex = sections.findIndex(
    (section, index) => index > parentIndex && section.isPageSection,
  );
  return nextPageIndex < 0 || childIndex < nextPageIndex;
}

function extractCourseSectionCreateUrl(
  doc: Document,
  pageUrl: string,
  parentSectionId: string,
): string | null {
  const matchingLinks = Array.from(
    doc.querySelectorAll("a[href*='_course_changenumsections.php'][href*='insertparentid=']"),
  )
    .filter(isAnchorElement)
    .map((anchor) => new URL(anchor.href, pageUrl))
    .filter((url) => (url.searchParams.get("insertparentid")?.trim() ?? "") === parentSectionId)
    .sort((left, right) => {
      const leftLevel = Number.parseInt(left.searchParams.get("insertlevel") ?? "0", 10);
      const rightLevel = Number.parseInt(right.searchParams.get("insertlevel") ?? "0", 10);
      return rightLevel - leftLevel;
    });

  return matchingLinks[0]?.toString() ?? null;
}

function findMoodleCourseSectionForm(doc: Document): HTMLFormElement | null {
  return Array.from(doc.querySelectorAll("form"))
    .find((formNode) => {
      if (!isFormElement(formNode)) {
        return false;
      }

      return Boolean(
        formNode.querySelector("input[name='_qf__editsection_form']")
        && formNode.querySelector("input[name='name']")
        && formNode.querySelector("input[name='course']")
      );
    }) ?? null;
}

function extractCourseIdFromSectionForm(doc: Document, html: string): string {
  const courseInput = doc.querySelector("form input[name='course']");
  const courseId = isInputElement(courseInput) ? courseInput.value?.trim() ?? "" : "";
  if (courseId) {
    return courseId;
  }

  const match = html.match(/"courseId":(\d+)/);
  if (match?.[1]) {
    return match[1];
  }

  throw new Error("Could not extract course id from section form.");
}

async function resolveCourseSectionUrls(
  context: APIRequestContext,
  sectionUrl: string,
): Promise<MoodleCourseSectionUrls> {
  const parsed = new URL(sectionUrl);

  if (parsed.pathname.endsWith("/course/view.php")) {
    const courseId = parsed.searchParams.get("id")?.trim() ?? "";
    const sectionId = parsed.searchParams.get("sectionid")?.trim() ?? "";
    if (!courseId || !sectionId) {
      throw new Error("Course section URL must include ?id=<courseId>&sectionid=<sectionId>.");
    }

    return {
      origin: parsed.origin,
      courseId,
      sectionId,
      viewUrl: buildCourseSectionViewUrl(parsed.origin, courseId, sectionId),
      editUrl: buildCourseSectionEditUrl(parsed.origin, sectionId),
    };
  }

  if (parsed.pathname.endsWith("/course/format/multitopicmoe/_course_editsection.php")) {
    const sectionId = parsed.searchParams.get("id")?.trim() ?? "";
    if (!sectionId) {
      throw new Error("Course edit-section URL must include ?id=<sectionId>.");
    }

    const editPage = await getHtmlPage(
      context,
      buildCourseSectionEditUrl(parsed.origin, sectionId),
      "Course section settings page",
      "moodle-topic-parent-edit-section.html",
    );
    const courseId = extractCourseIdFromSectionForm(editPage.doc, editPage.body);

    return {
      origin: parsed.origin,
      courseId,
      sectionId,
      viewUrl: buildCourseSectionViewUrl(parsed.origin, courseId, sectionId),
      editUrl: buildCourseSectionEditUrl(parsed.origin, sectionId),
    };
  }

  throw new Error(
    "Cluster URL must be course/view.php?id=...&sectionid=... or course/format/multitopicmoe/_course_editsection.php?id=...",
  );
}

function extractMoodleCourseSectionNameValue(doc: Document): string | null {
  const nameInput = doc.querySelector("input[name='name']");
  if (!isInputElement(nameInput)) {
    return null;
  }

  return normalizeOptionalString(nameInput.value);
}

function extractMoodleCourseSectionSummaryValue(doc: Document): string | null {
  const summaryInput = doc.querySelector("textarea[name='summary_editor[text]']");
  if (!isTextAreaElement(summaryInput)) {
    return null;
  }

  return normalizeOptionalString(summaryInput.value);
}

function getInputValue(node: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string {
  if (isTextAreaElement(node)) {
    return node.value ?? node.textContent ?? "";
  }

  if (isSelectElement(node)) {
    if ((node.value ?? "").trim()) {
      return node.value;
    }

    const selected = Array.from(node.selectedOptions)
      .map((option) => option.value)
      .find((value) => value !== undefined);
    return selected ?? "";
  }

  return node.value ?? "";
}

function extractFormDefinition(form: HTMLFormElement, pageUrl: string): ExtractedForm {
  const fields: Record<string, string> = {};
  let fileFieldName: string | null = null;
  let submitButton: ExtractedForm["submitButton"] = null;
  const presentFieldNames = new Set<string>();
  const toggleFieldNames = new Set<string>();

  const elements = Array.from(form.elements);
  for (const element of elements) {
    if (
      !(
        isInputElement(element) ||
        isTextAreaElement(element) ||
        isSelectElement(element) ||
        isButtonElement(element)
      )
    ) {
      continue;
    }

    const name = element.getAttribute("name")?.trim() ?? "";
    if (!name || element.hasAttribute("disabled")) {
      continue;
    }

    presentFieldNames.add(name);

    if (isInputElement(element)) {
      const type = (element.getAttribute("type") ?? "text").toLowerCase();
      if (type === "file") {
        fileFieldName = fileFieldName ?? name;
        continue;
      }

      if (type === "checkbox" || type === "radio") {
        toggleFieldNames.add(name);
      }

      if ((type === "checkbox" || type === "radio") && !element.checked) {
        continue;
      }

      if (type === "submit" || type === "button" || type === "image" || type === "reset") {
        if (!submitButton) {
          submitButton = {
            name,
            value: element.value || "1",
          };
        }
        continue;
      }
    }

    if (isButtonElement(element)) {
      const type = (element.getAttribute("type") ?? "submit").toLowerCase();
      if (type === "submit") {
        if (!submitButton) {
          submitButton = {
            name,
            value: element.getAttribute("value") ?? element.textContent?.trim() ?? "1",
          };
        }
        continue;
      }
    }

    if (isSelectElement(element) && element.multiple) {
      const selectedValues = Array.from(element.selectedOptions)
        .map((option) => option.value)
        .filter((value) => value !== undefined && value !== "");
      if (selectedValues.length === 0) {
        continue;
      }

      fields[name] = selectedValues[0] ?? "";
      continue;
    }

    fields[name] = getInputValue(
      element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    );
  }

  return {
    actionUrl: new URL(form.getAttribute("action") || pageUrl, pageUrl).toString(),
    fields,
    fileFieldName,
    presentFieldNames: Array.from(presentFieldNames),
    submitButton,
    toggleFieldNames: Array.from(toggleFieldNames),
  };
}

function findImportMainForm(doc: Document): HTMLFormElement | null {
  const forms = Array.from(doc.querySelectorAll("form"));

  return (
    forms.find((form) => form.querySelector("#id_format_xml")) ??
    forms.find((form) => form.querySelector("input[name='newfilechoose']")) ??
    forms.find(
      (form) =>
        form.querySelector("input[name='submitbutton'], button[type='submit']") !== null,
    ) ??
    null
  );
}

function findFilePickerUploadForm(doc: Document): HTMLFormElement | null {
  const fileInputs = Array.from(doc.querySelectorAll("input[type='file']"));
  for (const fileInput of fileInputs) {
    if (!isInputElement(fileInput)) {
      continue;
    }

    const name = (fileInput.getAttribute("name") ?? "").trim().toLowerCase();
    const form = fileInput.closest("form");
    if (!isFormElement(form)) {
      continue;
    }

    if (name.includes("repo_upload_file") || name.includes("upload")) {
      return form;
    }

    if (form.classList.contains("fp-upload-form")) {
      return form;
    }
  }

  const uploadRoot = doc.querySelector(".fp-upload-form");
  const form = uploadRoot?.closest("form");
  return isFormElement(form) ? form : null;
}

function findDirectImportFileInput(form: HTMLFormElement): HTMLInputElement | null {
  const fileInputs = Array.from(form.querySelectorAll("input[type='file']"));
  for (const fileInput of fileInputs) {
    if (!isInputElement(fileInput)) {
      continue;
    }

    const name = (fileInput.getAttribute("name") ?? "").trim().toLowerCase();
    if (!name.includes("repo_upload_file")) {
      return fileInput;
    }
  }

  return null;
}

function ensureXmlFormatSelected(form: HTMLFormElement, fields: Record<string, string>): void {
  const xmlRadio =
    form.querySelector("#id_format_xml") ??
    form.querySelector("input[name='format'][value='xml']") ??
    form.querySelector("input[value='xml']");

  if (isInputElement(xmlRadio)) {
    fields[xmlRadio.name] = xmlRadio.value || "xml";
    return;
  }

  if (!("format" in fields)) {
    fields.format = "xml";
  }
}

function appendSubmitButton(
  fields: Record<string, string>,
  submitButton: ExtractedForm["submitButton"],
): void {
  if (!submitButton?.name) {
    return;
  }

  fields[submitButton.name] = submitButton.value || "1";
}

function findMatchingJsonObjectEnd(source: string, startIndex: number): number {
  let depth = 0;
  let inString = false;
  let escaping = false;

  for (let index = startIndex; index < source.length; index += 1) {
    const character = source[index];

    if (inString) {
      if (escaping) {
        escaping = false;
        continue;
      }

      if (character === "\\") {
        escaping = true;
        continue;
      }

      if (character === "\"") {
        inString = false;
      }
      continue;
    }

    if (character === "\"") {
      inString = true;
      continue;
    }

    if (character === "{") {
      depth += 1;
      continue;
    }

    if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

function extractFilePickerConfigs(html: string): Array<Record<string, unknown>> {
  const marker = "M.form_filepicker.init(Y, ";
  const configs: Array<Record<string, unknown>> = [];
  let searchIndex = 0;

  while (searchIndex < html.length) {
    const markerIndex = html.indexOf(marker, searchIndex);
    if (markerIndex < 0) {
      break;
    }

    const braceStart = html.indexOf("{", markerIndex + marker.length);
    if (braceStart < 0) {
      break;
    }

    const braceEnd = findMatchingJsonObjectEnd(html, braceStart);
    if (braceEnd < 0) {
      break;
    }

    try {
      const parsed = JSON.parse(html.slice(braceStart, braceEnd + 1)) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        configs.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore malformed init payloads and keep scanning.
    }

    searchIndex = braceEnd + 1;
  }

  return configs;
}

function normalizeFilePickerConfig(
  rawConfig: Record<string, unknown>,
): MoodleFilePickerConfig | null {
  const itemId = String(rawConfig.itemid ?? "").trim();
  const clientId = String(rawConfig.client_id ?? "").trim();
  const env = String(rawConfig.env ?? "filepicker").trim() || "filepicker";
  const maxBytes = String(rawConfig.maxbytes ?? "").trim();
  const areaMaxBytes = String(rawConfig.areamaxbytes ?? "-1").trim() || "-1";
  const author = String(rawConfig.author ?? "").trim();
  const defaultLicense =
    String(rawConfig.defaultlicense ?? "allrightsreserved").trim() || "allrightsreserved";
  const contextValue =
    rawConfig.context && typeof rawConfig.context === "object" && !Array.isArray(rawConfig.context)
      ? (rawConfig.context as Record<string, unknown>)
      : null;
  const contextId = String(contextValue?.id ?? "").trim();
  const repositoriesValue =
    rawConfig.repositories &&
    typeof rawConfig.repositories === "object" &&
    !Array.isArray(rawConfig.repositories)
      ? (rawConfig.repositories as Record<string, unknown>)
      : null;
  const uploadRepositoryId = Object.entries(repositoriesValue ?? {}).find(([, repository]) => {
    if (!repository || typeof repository !== "object" || Array.isArray(repository)) {
      return false;
    }

    return String((repository as Record<string, unknown>).type ?? "").trim() === "upload";
  })?.[0];

  if (
    !itemId ||
    !clientId ||
    !contextId ||
    !maxBytes ||
    !uploadRepositoryId
  ) {
    return null;
  }

  return {
    itemId,
    clientId,
    env,
    maxBytes,
    areaMaxBytes,
    contextId,
    author,
    defaultLicense,
    uploadRepositoryId,
  };
}

function extractImportFilePickerConfig(
  html: string,
  fieldName: string,
): MoodleFilePickerConfig | null {
  const expectedElementId = `id_${fieldName}`;
  const expectedButtonName = `${fieldName}choose`;
  const configs = extractFilePickerConfigs(html);

  for (const config of configs) {
    const elementId = String(config.elementid ?? "").trim();
    const buttonName = String(config.buttonname ?? "").trim();
    if (elementId !== expectedElementId && buttonName !== expectedButtonName) {
      continue;
    }

    const normalized = normalizeFilePickerConfig(config);
    if (normalized) {
      return normalized;
    }
  }

  return null;
}

function buildMultipartRequestBody(
  parts: Array<
    | { name: string; value: string }
    | {
        contentType: string;
        fileName: string;
        name: string;
        value: Buffer;
      }
  >,
  boundary: string,
): Buffer {
  const buffers: Buffer[] = [];

  for (const part of parts) {
    buffers.push(Buffer.from(`--${boundary}\r\n`, "utf8"));

    if ("fileName" in part) {
      buffers.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"; filename="${part.fileName}"\r\n`,
          "utf8",
        ),
      );
      buffers.push(Buffer.from(`Content-Type: ${part.contentType}\r\n\r\n`, "utf8"));
      buffers.push(part.value);
      buffers.push(Buffer.from("\r\n", "utf8"));
      continue;
    }

    buffers.push(
      Buffer.from(
        `Content-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value}\r\n`,
        "utf8",
      ),
    );
  }

  buffers.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return Buffer.concat(buffers);
}

function extractSesskey(doc: Document, html: string): string {
  const input = doc.querySelector("input[name='sesskey']");
  const value = input?.getAttribute("value")?.trim() ?? "";
  if (value) {
    return value;
  }

  const inlineMatch = html.match(/[?&]sesskey=([a-zA-Z0-9]+)/);
  if (inlineMatch?.[1]) {
    return inlineMatch[1];
  }

  throw new Error("sesskey input not found on page");
}

function decodeMoodleJsString(value: string): string {
  return value.replaceAll("\\/", "/");
}

function extractWorksheetRestConfig(
  doc: Document,
  html: string,
  pageUrl: string,
): WorksheetRestConfig {
  const courseIdInput = doc.querySelector("#courseid");
  const courseIdFromInput = isInputElement(courseIdInput)
    ? courseIdInput.value?.trim() ?? ""
    : "";
  const courseIdMatch = html.match(/"courseid":"(\d+)"/);
  const moeworksheetsIdMatch = html.match(/"moeworksheetsid":"(\d+)"/);
  const ajaxUrlMatch = html.match(/"ajaxurl":"([^"]+)"/);

  const courseId = courseIdFromInput || courseIdMatch?.[1] || "";
  const moeworksheetsId = moeworksheetsIdMatch?.[1] ?? "";
  const ajaxUrlRaw = ajaxUrlMatch?.[1] ?? "";

  if (!courseId || !moeworksheetsId || !ajaxUrlRaw) {
    throw new Error("Could not extract Moodle worksheet REST config from edit page");
  }

  return {
    courseId,
    moeworksheetsId,
    ajaxUrl: new URL(decodeMoodleJsString(ajaxUrlRaw), pageUrl).toString(),
  };
}

function parseNumericQueryParam(url: string, paramName: string): number | null {
  try {
    const parsed = new URL(url);
    const rawValue = parsed.searchParams.get(paramName);
    const numericValue = Number(rawValue);
    return Number.isInteger(numericValue) ? numericValue : null;
  } catch {
    return null;
  }
}

function parseNumericSuffix(value: string | null | undefined, prefix: string): number | null {
  const normalized = String(value ?? "").trim();
  if (!normalized.startsWith(prefix)) {
    return null;
  }

  const numericValue = Number(normalized.slice(prefix.length));
  return Number.isInteger(numericValue) ? numericValue : null;
}

function findWorksheetPageLabel(slotNode: Element): string {
  let sibling: Element | null = slotNode.previousElementSibling;
  while (sibling) {
    const isPageMarker =
      sibling.classList.contains("page") || sibling.classList.contains("pagenumber");
    if (isPageMarker) {
      const pageLabel = normalizeInlineText(
        sibling.querySelector("h4, .page-title, .pagenumber")?.textContent,
      );
      if (pageLabel) {
        return pageLabel;
      }
    }

    sibling = sibling.previousElementSibling;
  }

  return normalizeInlineText(
    slotNode
      .closest("li.section")
      ?.querySelector(".sectionname, h3, .section-title")
      ?.textContent,
  );
}

function extractWorksheetQuestions(doc: Document, pageUrl: string): MoodleWorksheetQuestion[] {
  return Array.from(doc.querySelectorAll(".slot")).map((slotNode, index) => {
    const slotLabel = normalizeInlineText(slotNode.querySelector(".slotnumber")?.textContent);
    const pageLabel = findWorksheetPageLabel(slotNode);
    const questionName = normalizeInlineText(slotNode.querySelector(".questionname")?.textContent);
    const questionText = normalizeInlineText(slotNode.querySelector(".questiontext")?.textContent);
    const questionLinkNode = slotNode.querySelector(".activityinstance a[href]");
    const questionLink = isAnchorElement(questionLinkNode) ? questionLinkNode : null;
    const removeLinkNode = slotNode.querySelector("a[href*='remove='][href*='sesskey=']");
    const removeLink = isAnchorElement(removeLinkNode) ? removeLinkNode : null;
    const slotClass = Array.from(slotNode.classList).find((className) =>
      className.startsWith("qtype_"),
    );

    return {
      order: index + 1,
      slotLabel,
      slotId: parseNumericSuffix(slotNode.id, "slot-"),
      pageLabel,
      questionType: slotClass ?? null,
      questionId: questionLink ? parseNumericQueryParam(questionLink.href, "id") : null,
      questionName,
      questionText,
      removeIndex: removeLink
        ? parseNumericQueryParam(new URL(removeLink.href, pageUrl).toString(), "remove")
        : null,
    };
  });
}

function extractWorksheetQuestionCategory(doc: Document, pageUrl: string): string {
  const categoryInput = doc.querySelector(".addnewquestion input[name='category']");
  if (isInputElement(categoryInput)) {
    const category = categoryInput.value?.trim() ?? "";
    if (category) {
      return category;
    }
  }

  const addQuestionLink = doc.querySelector("a.addquestion[href*='category=']");
  if (isAnchorElement(addQuestionLink)) {
    const category =
      new URL(addQuestionLink.href, pageUrl).searchParams.get("category")?.trim() ?? "";
    if (category) {
      return category;
    }
  }

  throw new Error("Could not extract worksheet question category from edit page");
}

function splitWorksheetQuestionCategory(categoryValue: string): {
  categoryId: string;
  contextId: string;
} {
  const [categoryIdRaw, contextIdRaw] = categoryValue.split(",");
  const categoryId = categoryIdRaw?.trim() ?? "";
  const contextId = contextIdRaw?.trim() ?? "";
  if (!categoryId) {
    throw new Error(`Invalid worksheet question category '${categoryValue}'`);
  }

  return {
    categoryId,
    contextId,
  };
}

function extractWorksheetContextId(doc: Document, categoryValue: string): string {
  const { contextId } = splitWorksheetQuestionCategory(categoryValue);
  if (contextId) {
    return contextId;
  }

  const contextInput = doc.querySelector("input[name='context']");
  if (isInputElement(contextInput) && contextInput.value.trim()) {
    return contextInput.value.trim();
  }

  throw new Error("Could not extract worksheet context id from edit page");
}

function extractRandomQuestionAddonPage(doc: Document): string {
  const randomLink = doc.querySelector("a.addarandomquestion");
  if (isAnchorElement(randomLink)) {
    return randomLink.getAttribute("data-addonpage")?.trim() || "0";
  }

  return "0";
}

async function addRandomQuestionsToWorksheet(
  context: APIRequestContext,
  urls: DerivedUrls,
  randomCount: number,
): Promise<{ categoryId: string; result: unknown }> {
  const editPage = await getHtmlPage(
    context,
    urls.editUrl,
    "Worksheet edit page for random question",
    "moodle-add-random-question-before.html",
  );
  const sesskey = extractSesskey(editPage.doc, editPage.body);
  const categoryValue = extractWorksheetQuestionCategory(editPage.doc, editPage.url);
  const { categoryId } = splitWorksheetQuestionCategory(categoryValue);
  const contextId = extractWorksheetContextId(editPage.doc, categoryValue);
  const addonpage = extractRandomQuestionAddonPage(editPage.doc);
  const filtercondition = JSON.stringify({
    qpage: 0,
    cat: `${categoryId},${contextId}`,
    qperpage: "1000",
    cpage: 1,
    tabname: "editq",
    sortdata: [],
    jointype: 2,
    filter: {
      category: {
        jointype: 1,
        values: [categoryId],
        filteroptions: {
          includesubcategories: "",
        },
      },
    },
  });

  const response = await context.post(
    `${urls.origin}/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=mod_moeworksheets_add_random_questions`,
    {
      failOnStatusCode: false,
      headers: {
        "content-type": "application/json; charset=UTF-8",
        origin: urls.origin,
        referer: editPage.url,
      },
      data: JSON.stringify([
        {
          index: 0,
          methodname: "mod_moeworksheets_add_random_questions",
          args: {
            addonpage,
            cmid: urls.cmid,
            filtercondition,
            newcategory: "",
            parentcategory: "",
            randomcount: String(randomCount),
          },
        },
      ]),
    },
  );
  const body = await response.text();
  assertAuthenticatedResponse(response.url(), body);

  if (!response.ok()) {
    throw new Error(`Add random question failed (HTTP ${response.status()}): ${body.slice(0, 300)}`);
  }

  const parsed = JSON.parse(body) as Array<{
    data?: unknown;
    error?: boolean;
    exception?: unknown;
    message?: string;
  }>;
  const first = parsed[0];
  if (first?.error) {
    throw new Error(`Add random question failed: ${first.message ?? JSON.stringify(first.exception)}`);
  }

  return {
    categoryId,
    result: first?.data ?? null,
  };
}

function extractQuestionBankCategoryValue(doc: Document, pageUrl: string): string | null {
  const catInput = doc.querySelector("input[name='cat']");
  if (isInputElement(catInput)) {
    const category = catInput.value?.trim() ?? "";
    if (category) {
      return category;
    }
  }

  const questionBankLink = doc.querySelector("a[href*='/question/edit.php'][href*='cat=']");
  if (isAnchorElement(questionBankLink)) {
    const category =
      new URL(questionBankLink.href, pageUrl).searchParams.get("cat")?.trim() ?? "";
    if (category) {
      return category;
    }
  }

  const filterNode = doc.querySelector("[data-filtercondition*='\\\"cat\\\"']");
  const rawFilterCondition = filterNode?.getAttribute("data-filtercondition")?.trim() ?? "";
  if (rawFilterCondition) {
    try {
      const parsed = JSON.parse(rawFilterCondition) as { cat?: string };
      const category = parsed.cat?.trim() ?? "";
      if (category) {
        return category;
      }
    } catch {
      // Ignore malformed filter config and continue with other extraction strategies.
    }
  }

  return null;
}

function extractWorksheetQuestionCategoryMetadata(
  doc: Document,
  categoryId: string,
): WorksheetQuestionCategoryMetadata {
  const categoryNode = doc.querySelector(`#category-${categoryId}`);
  if (!categoryNode) {
    throw new Error(`Could not locate question category node ${categoryId} on category management page.`);
  }

  const contextId = categoryNode.getAttribute("data-contextid")?.trim() ?? "";
  const categoryName = categoryNode.getAttribute("data-categoryname")?.trim() ?? "";
  const parentId = categoryNode.getAttribute("data-parent")?.trim() ?? "";
  const sortOrder = categoryNode.getAttribute("data-sortorder")?.trim() ?? "";
  const editLink = categoryNode.querySelector(
    "a[data-action='addeditcategory'][data-actiontype='edit']",
  );
  const questionCount =
    editLink?.getAttribute("data-questioncount")?.trim()
    ?? editLink?.getAttribute("data-count")?.trim()
    ?? "0";
  const courseId = editLink?.getAttribute("data-courseid")?.trim() ?? "0";

  if (!contextId || !parentId || !sortOrder) {
    throw new Error(`Question category ${categoryId} is missing required metadata.`);
  }

  return {
    categoryId,
    categoryName,
    contextId,
    courseId,
    parentId,
    questionCount,
    sortOrder,
  };
}

async function findQuestionCategoryValueByName(
  context: APIRequestContext,
  urls: DerivedUrls,
  categoryName: string,
): Promise<string | null> {
  const normalizedCategoryName = normalizeInlineText(categoryName);
  if (!normalizedCategoryName) {
    return null;
  }

  const managePage = await getHtmlPage(
    context,
    `${urls.origin}/question/bank/managecategories/category.php?cmid=${urls.cmid}`,
    "Question category management page for imported category fallback",
  );

  const categoryNode = Array.from(
    managePage.doc.querySelectorAll("[id^='category-'][data-categoryname]"),
  ).find((node) =>
    normalizeInlineText(node.getAttribute("data-categoryname")) === normalizedCategoryName,
  );
  if (categoryNode) {
    const categoryId = categoryNode.id.replace(/^category-/, "").trim();
    const contextId = categoryNode.getAttribute("data-contextid")?.trim() ?? "";
    if (categoryId && contextId) {
      return `${categoryId},${contextId}`;
    }
    if (categoryId) {
      return categoryId;
    }
  }

  const optionNode = Array.from(managePage.doc.querySelectorAll("option[value]")).find((option) =>
    normalizeInlineText(option.textContent) === normalizedCategoryName,
  );
  if (optionNode) {
    const categoryId = optionNode.getAttribute("value")?.trim() ?? "";
    if (categoryId) {
      const contextInput = managePage.doc.querySelector("input[name='context']");
      const contextId = isInputElement(contextInput) ? contextInput.value.trim() : "";
      return contextId ? `${categoryId},${contextId}` : categoryId;
    }
  }

  return null;
}

function extractContentPageSummaries(doc: Document, pageUrl: string): ContentPageSummary[] {
  return Array.from(
    doc.querySelectorAll(".content a[href*='action=delete'][href*='id=']"),
  ).map((deleteLinkNode, index) => {
    const deleteLink = isAnchorElement(deleteLinkNode) ? deleteLinkNode : null;
    if (!deleteLink) {
      throw new Error("Content delete link is not an anchor element");
    }

    const contentNode = deleteLink.closest(".content");
    const editLinkNode = contentNode?.querySelector("a[href*='editcontent.php'][href*='id=']");
    const editLink = isAnchorElement(editLinkNode) ? editLinkNode : null;
    const deleteUrl = new URL(deleteLink.href, pageUrl).toString();
    const contentId =
      parseNumericQueryParam(deleteUrl, "id") ??
      (editLink ? parseNumericQueryParam(new URL(editLink.href, pageUrl).toString(), "id") : null);

    if (!contentId) {
      throw new Error("Could not extract content page id from content list");
    }

    return {
      order: index + 1,
      contentId,
      contentName: normalizeInlineText(contentNode?.querySelector(".contentname")?.textContent),
      editUrl: editLink ? new URL(editLink.href, pageUrl).toString() : "",
      deleteUrl,
    };
  });
}

function extractContentPageCreateUrl(doc: Document, pageUrl: string): string {
  const addLink = doc.querySelector("a[href*='editcontent.php'][href*='action=edit']");
  if (!isAnchorElement(addLink)) {
    throw new Error("Add content link not found on content list page");
  }

  return new URL(addLink.href, pageUrl).toString();
}

function normalizeWorksheetPageNumber(value: number | undefined): number | null {
  if (value === undefined || value === null) {
    return null;
  }

  const normalized = Number(value);
  if (!Number.isInteger(normalized) || normalized <= 0) {
    throw new Error("pageNumber must be a positive integer");
  }

  return normalized;
}

function buildContentConnectionUrl(urls: DerivedUrls, pageNumber: number): string {
  return `${urls.origin}/mod/moeworksheets/connect.php?cmid=${urls.cmid}&page=${pageNumber}`;
}

function findContentConnectForm(doc: Document): HTMLFormElement | null {
  const forms = Array.from(doc.querySelectorAll("form"));
  for (const form of forms) {
    if (!isFormElement(form)) {
      continue;
    }

    const marker = form.querySelector(
      "input[name='_qf__mod_moeworksheets_form_connectcontent']",
    );
    const select = form.querySelector("select[name='contents']");
    if (marker && isSelectElement(select)) {
      return form;
    }
  }

  return null;
}

function extractSelectedWorksheetContentId(doc: Document): number | null {
  const select = doc.querySelector("select[name='contents']");
  if (!isSelectElement(select)) {
    return null;
  }

  const value = Number(select.value || "0");
  return Number.isInteger(value) && value > 0 ? value : null;
}

function findContentEditForm(doc: Document): HTMLFormElement | null {
  const directMatch = doc.querySelector("form[action*='editcontent.php']");
  if (isFormElement(directMatch)) {
    return directMatch;
  }

  const fallback = Array.from(doc.querySelectorAll("form")).find(
    (form) => form.querySelector("input[name='additionalcontentname']") !== null,
  );
  return isFormElement(fallback) ? fallback : null;
}

function extractContentPageDetails(
  doc: Document,
  summary: ContentPageSummary,
): MoodleWorksheetContentPage {
  const form = findContentEditForm(doc);
  if (!form) {
    throw new Error(`Could not locate content edit form for contentId=${summary.contentId}`);
  }

  const nameInput = form.querySelector("input[name='additionalcontentname']");
  const htmlTextArea = form.querySelector("textarea[name='html_editor[text]']");
  const checkedContentType = Array.from(
    form.querySelectorAll("input[type='radio'][name='contenttype']"),
  ).find((node) => isInputElement(node) && node.checked);

  const contentName = isInputElement(nameInput)
    ? nameInput.value?.trim() ?? summary.contentName
    : summary.contentName;
  const contentHtml = isTextAreaElement(htmlTextArea)
    ? htmlTextArea.value ?? htmlTextArea.textContent ?? ""
    : "";
  const contentType = isInputElement(checkedContentType)
    ? checkedContentType.value?.trim() ?? null
    : null;

  return {
    ...summary,
    contentName,
    contentHtml,
    contentType,
  };
}

function getWorksheetSlotSummaries(doc: Document, pageUrl: string): SlotSummary[] {
  return extractWorksheetQuestions(doc, pageUrl).map((question) => ({
    slotLabel: question.slotLabel,
    pageLabel: question.pageLabel,
    questionName: [question.questionName, question.questionText].filter(Boolean).join(" "),
  }));
}

function buildQuestionRemoveUrl(editUrl: string, sesskey: string, removeIndex: number): string {
  const removeUrl = new URL(editUrl);
  removeUrl.searchParams.set("sesskey", sesskey);
  removeUrl.searchParams.set("remove", String(removeIndex));
  return removeUrl.toString();
}

function extractMoodleRestError(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as {
      error?: string;
      errorcode?: string;
      message?: string;
      warning?: string;
    };
    const message =
      parsed.message?.trim() ||
      parsed.error?.trim() ||
      parsed.warning?.trim() ||
      parsed.errorcode?.trim() ||
      "";
    return message || null;
  } catch {
    return null;
  }
}

function extractMoodleFormError(doc: Document): string | null {
  const messages = Array.from(
    doc.querySelectorAll(".alert-danger, .error, .invalid-feedback, .form-control-feedback"),
  )
    .map((node) => normalizeInlineText(node.textContent))
    .filter(Boolean);

  return messages[0] ?? null;
}

function findWorksheetSettingsForm(doc: Document): HTMLFormElement | null {
  return (
    Array.from(doc.querySelectorAll("form")).find(
      (form) =>
        isFormElement(form) &&
        form.querySelector("textarea[name='introeditor[text]'], #id_introeditor") !== null,
    ) ?? null
  );
}

function findMoodlePageContentForm(doc: Document): HTMLFormElement | null {
  return (
    Array.from(doc.querySelectorAll("form")).find(
      (form) =>
        isFormElement(form) &&
        form.querySelector("textarea[name='page[text]'], #id_page") !== null,
    ) ?? null
  );
}

function findMoodleLabelContentForm(doc: Document): HTMLFormElement | null {
  return (
    Array.from(doc.querySelectorAll("form")).find(
      (form) =>
        isFormElement(form) &&
        form.querySelector("textarea[name='introeditor[text]'], #id_introeditor") !== null,
    ) ?? null
  );
}

function normalizeMoodleExternalActivityType(
  value: string | null | undefined,
): MoodleExternalActivityType | null {
  const normalized = String(value ?? "").trim();
  if (
    normalized === "choice" ||
    normalized === "forum" ||
    normalized === "stickynotes" ||
    normalized === "wordcloud"
  ) {
    return normalized;
  }

  return null;
}

function truncateExternalActivityName(value: string, maxLength = 120): string {
  const normalized = normalizeInlineText(value);
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 1).trim()}…`;
}

function parseExternalActivityOptions(value: string | null | undefined): string[] {
  const normalized = String(value ?? "").trim();
  if (!normalized) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(normalized);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  const options: string[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    const option = normalizeInlineText(String(item ?? ""));
    if (!option || seen.has(option)) {
      continue;
    }

    seen.add(option);
    options.push(option);
  }

  return options;
}

function extractExternalActivityPlaceholders(
  moduleXml: string,
): MoodleExternalActivityPlaceholder[] {
  if (!moduleXml.includes("data-classe-external-activity")) {
    return [];
  }

  const dom = new JSDOM(moduleXml, { contentType: "text/xml" });
  const doc = dom.window.document;
  const placeholders: MoodleExternalActivityPlaceholder[] = [];

  for (const questionNode of Array.from(doc.querySelectorAll("quiz > question"))) {
    const type = (questionNode.getAttribute("type") ?? "").trim();
    if (type === "category") {
      continue;
    }

    const questionName =
      questionNode.querySelector("name > text")?.textContent?.trim() ?? "";
    const questionHtml =
      questionNode.querySelector("questiontext > text")?.textContent ?? "";
    if (!questionHtml.includes("data-classe-external-activity")) {
      continue;
    }

    const htmlDoc = parseHtmlDocument(questionHtml);
    const marker = htmlDoc.querySelector("[data-classe-external-activity]");
    if (!marker) {
      continue;
    }

    const activityType = normalizeMoodleExternalActivityType(
      marker.getAttribute("data-classe-external-activity"),
    );
    if (!activityType) {
      continue;
    }

    const placeholder =
      marker.getAttribute("data-classe-external-placeholder")?.trim() ?? "";
    if (!placeholder.startsWith("__CLASSE_EXTERNAL_ACTIVITY_URL_")) {
      continue;
    }

    const promptNode = htmlDoc.querySelector("[data-classe-external-prompt]");
    const activityPromptNode = htmlDoc.querySelector(
      "[data-classe-external-activity-prompt]",
    );
    const promptHtml =
      activityPromptNode?.innerHTML.trim() ||
      promptNode?.innerHTML.trim() ||
      questionHtml.trim();
    const activityLabel =
      marker.getAttribute("data-classe-external-label")?.trim() ||
      (activityType === "wordcloud"
        ? "ענן מילים"
        : activityType === "stickynotes"
          ? "לוח פתקים"
          : activityType === "choice"
            ? "סקר"
          : "פורום");
    const activityName = truncateExternalActivityName(
      marker.getAttribute("data-classe-external-name")?.trim() ||
      `${activityLabel}: ${normalizeInlineText(promptNode?.textContent ?? questionName)}`,
    );

    placeholders.push({
      activityKind:
        marker.getAttribute("data-classe-external-kind")?.trim() || activityType,
      activityLabel,
      activityName,
      activityType,
      choiceOptions: parseExternalActivityOptions(
        marker.getAttribute("data-classe-external-options"),
      ),
      placeholder,
      promptHtml,
      questionName,
      sourceItemId:
        marker.getAttribute("data-classe-source-item-id")?.trim() || placeholder,
    });
  }

  return placeholders;
}

function findMoodleExternalActivityForm(doc: Document): HTMLFormElement | null {
  return (
    Array.from(doc.querySelectorAll("form")).find(
      (form) =>
        isFormElement(form) &&
        form.querySelector("input[name='name'], #id_name") !== null &&
        form.querySelector("textarea[name='introeditor[text]'], #id_introeditor") !== null,
    ) ?? null
  );
}

function findForumDiscussionForm(doc: Document): HTMLFormElement | null {
  return (
    Array.from(doc.querySelectorAll("form")).find(
      (form) =>
        isFormElement(form) &&
        (
          form.id === "mformforum" ||
          (
            form.querySelector("input[name='subject'], #id_subject") !== null &&
            form.querySelector("textarea[name='message[text]'], #id_messageeditable") !== null
          )
        ),
    ) ?? null
  );
}

function findForumAddDiscussionUrl(doc: Document, pageUrl: string): string | null {
  const links = Array.from(doc.querySelectorAll("a[href*='/mod/forum/post.php']"))
    .filter(isAnchorElement);
  const link =
    links.find((anchor) => {
      const text = normalizeInlineText(anchor.textContent);
      return (
        text.includes("שאלה") ||
        text.includes("דיון") ||
        text.toLowerCase().includes("discussion") ||
        text.toLowerCase().includes("topic")
      );
    }) ?? links[0] ?? null;

  return link ? new URL(link.getAttribute("href") || link.href, pageUrl).toString() : null;
}

function extractMoodleActivityCmidFromPage(
  page: HtmlPage,
  activityType: MoodleExternalActivityType,
  activityName?: string,
): string | null {
  const parsed = new URL(page.url);
  const isSettingsPage = parsed.pathname.endsWith("/course/modedit.php");
  const isActivityPage = parsed.pathname.endsWith(`/mod/${activityType}/view.php`);
  const directId = isSettingsPage
    ? parsed.searchParams.get("update") ?? parsed.searchParams.get("cmid")
    : isActivityPage
      ? parsed.searchParams.get("cmid") ?? parsed.searchParams.get("id")
      : null;
  if (directId?.trim()) {
    return directId.trim();
  }

  const bodyClass = page.doc.body?.className ?? "";
  const bodyClassMatch = bodyClass.match(/\bcmid-(\d+)\b/);
  if (bodyClassMatch?.[1]) {
    return bodyClassMatch[1];
  }

  const normalizedName = normalizeInlineText(activityName);
  const links = Array.from(
    page.doc.querySelectorAll(`a[href*='/mod/${activityType}/view.php?id=']`),
  ).filter(isAnchorElement);
  const matchingLink = normalizedName
    ? links.find((anchor) => normalizeInlineText(anchor.textContent) === normalizedName)
    : null;
  const fallbackLink = matchingLink ?? links[links.length - 1] ?? null;
  if (fallbackLink) {
    const linkedUrl = new URL(
      fallbackLink.getAttribute("href") || fallbackLink.href,
      page.url,
    ).toString();
    const linkedId = parseNumericQueryParam(linkedUrl, "id");
    if (linkedId) {
      return String(linkedId);
    }
  }

  return null;
}

function extractExternalActivityPlacementFromCreateUrl(
  worksheetUrl: string,
): MoodleExternalActivityPlacement | null {
  try {
    const parsed = new URL(worksheetUrl);
    if (!parsed.pathname.endsWith("/course/modedit.php")) {
      return null;
    }

    const courseId = parsed.searchParams.get("course")?.trim() ?? "";
    const sectionNumber = parsed.searchParams.get("section")?.trim() ?? "";
    const sectionId = parsed.searchParams.get("classeSectionId")?.trim() ?? "";
    if (!courseId || !sectionNumber) {
      return null;
    }

    return {
      origin: parsed.origin,
      courseId,
      sectionId: sectionId || undefined,
      sectionNumber,
    };
  } catch {
    return null;
  }
}

async function resolveExternalActivityPlacement(
  context: APIRequestContext,
  worksheetUrl: string,
  urls: DerivedUrls,
): Promise<MoodleExternalActivityPlacement> {
  const fromCreateUrl = extractExternalActivityPlacementFromCreateUrl(worksheetUrl);
  if (fromCreateUrl) {
    return fromCreateUrl;
  }

  const settingsPage = await getHtmlPage(
    context,
    urls.settingsUrl,
    "Worksheet settings page for external activity placement",
    "moodle-worksheet-external-placement.html",
  );
  const form = findWorksheetSettingsForm(settingsPage.doc);
  if (!form) {
    throw new Error("Could not locate worksheet settings form to resolve course section.");
  }

  const extracted = extractFormDefinition(form, settingsPage.url);
  const courseId = extracted.fields.course?.trim() ?? "";
  const sectionNumber = extracted.fields.section?.trim() ?? "";
  if (!courseId || !sectionNumber) {
    throw new Error("Worksheet settings form does not include course and section fields.");
  }

  const createUrlSectionId = (() => {
    try {
      return new URL(worksheetUrl).searchParams.get("classeSectionId")?.trim() ?? "";
    } catch {
      return "";
    }
  })();

  return {
    origin: urls.origin,
    courseId,
    sectionId: createUrlSectionId || undefined,
    sectionNumber,
  };
}

function buildCourseActivityListingUrl(
  placement: MoodleExternalActivityPlacement,
): string {
  return `${placement.origin}/course/view.php?id=${encodeURIComponent(placement.courseId)}&expandsection=${encodeURIComponent(placement.sectionNumber)}`;
}

async function resolveStableExternalActivityPlacement(
  context: APIRequestContext,
  placement: MoodleExternalActivityPlacement,
): Promise<MoodleExternalActivityPlacement> {
  if (!placement.sectionId) {
    return placement;
  }

  const coursePage = await getHtmlPage(
    context,
    buildCourseSectionViewUrl(placement.origin, placement.courseId, placement.sectionId),
    "Course page for stable external activity placement",
  );
  const currentSection = findCourseSectionById(
    extractCourseSections(coursePage.doc),
    placement.sectionId,
  );
  if (!currentSection?.sectionNumber) {
    throw new Error(`Could not resolve current Moodle section number for section id ${placement.sectionId}.`);
  }

  return {
    ...placement,
    sectionNumber: currentSection.sectionNumber,
  };
}

type MoodleExternalActivityListing = {
  activityName: string;
  activityType: MoodleExternalActivityType;
  cmid: string;
  viewUrl: string;
};

type MoodleWorksheetActivityListing = {
  activityName: string;
  cmid: string;
  viewUrl: string;
};

function findPlacementSection(
  doc: Document,
  placement: MoodleExternalActivityPlacement,
): Element | Document {
  return (
    doc.querySelector(`li.section[data-number="${placement.sectionNumber}"]`)
    ?? doc.querySelector(`#section-${placement.sectionNumber.replace(/[^0-9A-Za-z_-]/gu, "\\$&")}`)
    ?? doc.querySelector(`li.section[data-sectionid="${placement.sectionNumber}"]`)
    ?? doc
  );
}

async function listMoodleExternalActivities(
  context: APIRequestContext,
  placement: MoodleExternalActivityPlacement,
  activityType: MoodleExternalActivityType,
): Promise<MoodleExternalActivityListing[]> {
  const resolvedPlacement = await resolveStableExternalActivityPlacement(context, placement);
  const page = await getHtmlPage(
    context,
    buildCourseActivityListingUrl(resolvedPlacement),
    "Course activity listing page",
  );

  const section = findPlacementSection(page.doc, resolvedPlacement);
  const activities = Array.from(
    section.querySelectorAll(`a[href*='/mod/${activityType}/view.php?id=']`),
  )
    .filter(isAnchorElement)
    .map((anchor): MoodleExternalActivityListing | null => {
      const href = new URL(anchor.getAttribute("href") || anchor.href, page.url).toString();
      const cmid = parseNumericQueryParam(href, "id");
      const activityName = normalizeInlineText(anchor.textContent);
      if (!cmid || !activityName) {
        return null;
      }

      return {
        activityName,
        activityType,
        cmid: String(cmid),
        viewUrl: `${placement.origin}/mod/${activityType}/view.php?id=${cmid}`,
      };
    })
    .filter((activity): activity is MoodleExternalActivityListing => activity !== null);

  const byCmid = new Map<string, MoodleExternalActivityListing>();
  for (const activity of activities) {
    byCmid.set(activity.cmid, activity);
  }

  return Array.from(byCmid.values());
}

async function listMoodleWorksheetActivities(
  context: APIRequestContext,
  placement: MoodleExternalActivityPlacement,
): Promise<MoodleWorksheetActivityListing[]> {
  const resolvedPlacement = await resolveStableExternalActivityPlacement(context, placement);
  const page = await getHtmlPage(
    context,
    buildCourseActivityListingUrl(resolvedPlacement),
    "Course worksheet listing page",
  );
  const section = findPlacementSection(page.doc, resolvedPlacement);
  const activities = Array.from(
    section.querySelectorAll("a[href*='/mod/moeworksheets/view.php?id=']"),
  )
    .filter(isAnchorElement)
    .map((anchor): MoodleWorksheetActivityListing | null => {
      const href = new URL(anchor.getAttribute("href") || anchor.href, page.url).toString();
      const cmid = parseNumericQueryParam(href, "id");
      const activityName = normalizeInlineText(anchor.textContent);
      if (!cmid || !activityName) {
        return null;
      }

      return {
        activityName,
        cmid: String(cmid),
        viewUrl: `${placement.origin}/mod/moeworksheets/view.php?id=${cmid}`,
      };
    })
    .filter((activity): activity is MoodleWorksheetActivityListing => activity !== null);

  const byCmid = new Map<string, MoodleWorksheetActivityListing>();
  for (const activity of activities) {
    byCmid.set(activity.cmid, activity);
  }

  return Array.from(byCmid.values());
}

function findCreatedWorksheetActivity(
  before: MoodleWorksheetActivityListing[],
  after: MoodleWorksheetActivityListing[],
): MoodleWorksheetActivityListing | null {
  const beforeCmids = new Set(before.map((activity) => activity.cmid));
  const created = after.filter((activity) => !beforeCmids.has(activity.cmid));
  if (created.length === 0) {
    return null;
  }

  return created.sort(
    (left, right) => Number.parseInt(right.cmid, 10) - Number.parseInt(left.cmid, 10),
  )[0];
}

function findMatchingExternalActivity(
  activities: MoodleExternalActivityListing[],
  activityName: string,
): MoodleExternalActivityListing | null {
  const normalizedName = normalizeInlineText(activityName);
  if (!normalizedName) {
    return null;
  }

  return (
    [...activities]
      .reverse()
      .find((activity) => normalizeInlineText(activity.activityName) === normalizedName) ??
    null
  );
}

function buildExternalActivityForceViewHref(viewUrl: string): string {
  const parsed = new URL(viewUrl);
  parsed.searchParams.set("forceview", "1");
  return escapeHtml(parsed.toString());
}

function applyExternalActivityDefaultFields(
  fields: Record<string, string>,
  placeholder: MoodleExternalActivityPlaceholder,
): void {
  fields.name = placeholder.activityName;
  fields["introeditor[text]"] = placeholder.promptHtml;
  fields["introeditor[format]"] = fields["introeditor[format]"] || "1";

  if (placeholder.activityType === "forum") {
    fields.type = "qanda";
    fields.completion = "0";
    fields.assessed = "0";
    fields["grade_forum[modgrade_type]"] = "none";
    fields["scale[modgrade_type]"] = "none";

    delete fields.completionview;
    delete fields.completionpostsenabled;
    delete fields.completionposts;
    delete fields.completiondiscussionsenabled;
    delete fields.completiondiscussions;
    delete fields.completionrepliesenabled;
    delete fields.completionreplies;
    delete fields.completionusegrade;
    delete fields.completiongradeitemnumber;
    delete fields.completionpassgrade;
    delete fields["completionexpected[enabled]"];
    delete fields.ratingtime;
  }

  if (placeholder.activityType === "stickynotes") {
    fields.votes = fields.votes || "1";
    fields.viewauthor = fields.viewauthor || "1";
    fields.seeallnotes = fields.seeallnotes || "1";
  }

  if (placeholder.activityType === "choice") {
    const options = placeholder.choiceOptions.length >= 2
      ? placeholder.choiceOptions
      : ["כן", "לא"];
    const optionCount = Math.max(
      options.length,
      Number.parseInt(fields.option_repeats ?? "0", 10) || 0,
    );
    fields.option_repeats = String(optionCount);
    fields.allowmultiple = "0";
    fields.completion = "0";

    for (let index = 0; index < optionCount; index += 1) {
      fields[`optionid[${index}]`] = fields[`optionid[${index}]`] || "0";
      fields[`option[${index}]`] = options[index] ?? "";
      fields[`limit[${index}]`] = fields[`limit[${index}]`] || "0";
    }
  }
}

async function submitMoodleExternalActivityForm(
  context: APIRequestContext,
  createPage: HtmlPage,
  placeholder: MoodleExternalActivityPlaceholder,
): Promise<HtmlPage> {
  const form = findMoodleExternalActivityForm(createPage.doc);
  if (!form) {
    throw new Error(
      `Could not locate ${placeholder.activityType} create form on modedit.php.`,
    );
  }

  const extracted = extractFormDefinition(form, createPage.url);
  const fields = { ...extracted.fields };
  applyExternalActivityDefaultFields(fields, placeholder);
  const submitButton = resolveWorksheetSettingsSubmitButton(form, extracted.submitButton);
  fields[submitButton.name] = submitButton.value || "1";

  const response = await context.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: new URL(createPage.url).origin,
      referer: createPage.url,
    },
    data: new URLSearchParams(fields).toString(),
  });
  const submitPage = await readHtmlResponse(
    response,
    `${placeholder.activityType} create submit`,
    `moodle-external-${placeholder.activityType}-create-submit.html`,
  );

  if (submitPage.url.includes("/course/modedit.php")) {
    const formError = extractMoodleFormError(submitPage.doc);
    if (formError) {
      throw new Error(formError);
    }
  }

  return submitPage;
}

async function createMoodleForumDiscussion(
  context: APIRequestContext,
  forumViewUrl: string,
  placeholder: MoodleExternalActivityPlaceholder,
): Promise<void> {
  let formPage = await getHtmlPage(
    context,
    forumViewUrl,
    "Forum view page",
    "moodle-external-forum-view.html",
  );
  let form = findForumDiscussionForm(formPage.doc);

  if (!form) {
    const addDiscussionUrl = findForumAddDiscussionUrl(formPage.doc, formPage.url);
    if (!addDiscussionUrl) {
      throw new Error("Created forum does not expose an add-discussion form.");
    }

    formPage = await getHtmlPage(
      context,
      addDiscussionUrl,
      "Forum add discussion page",
      "moodle-external-forum-discussion-form.html",
    );
    form = findForumDiscussionForm(formPage.doc);
  }

  if (!form) {
    throw new Error("Could not locate forum discussion form.");
  }

  const extracted = extractFormDefinition(form, formPage.url);
  const fields = { ...extracted.fields };
  delete fields.advancedadddiscussion;
  delete fields.cancel;
  delete fields.cancelbtn;
  fields.subject = truncateExternalActivityName(placeholder.activityName, 100);
  fields["message[text]"] = placeholder.promptHtml;
  fields["message[format]"] = fields["message[format]"] || "1";
  const submitButton =
    findSubmitControl(form, ["submitbutton"]) ??
    resolveWorksheetSettingsSubmitButton(form, extracted.submitButton);
  fields[submitButton.name ?? "submitbutton"] = submitButton.value || "1";

  const response = await context.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: new URL(formPage.url).origin,
      referer: formPage.url,
    },
    data: new URLSearchParams(fields).toString(),
  });
  const submitPage = await readHtmlResponse(
    response,
    "Forum discussion submit",
    "moodle-external-forum-discussion-submit.html",
  );

  if (submitPage.url.includes("/mod/forum/post.php")) {
    const formError = extractMoodleFormError(submitPage.doc);
    if (formError) {
      throw new Error(formError);
    }
  }
}

async function createMoodleExternalActivity(
  context: APIRequestContext,
  placement: MoodleExternalActivityPlacement,
  placeholder: MoodleExternalActivityPlaceholder,
  beforeActivities: MoodleExternalActivityListing[],
): Promise<MoodleExternalActivityListing> {
  const beforeIds = new Set(beforeActivities.map((activity) => activity.cmid));
  const createUrl = buildMoodleActivityCreateUrl(
    placement.origin,
    placement.courseId,
    placement.sectionNumber,
    placeholder.activityType,
    placement.sectionId,
  );
  const resolvedCreateUrl = await resolveStableActivityCreateUrl(
    context,
    createUrl,
  );
  const createPage = await getHtmlPage(
    context,
    resolvedCreateUrl,
    `${placeholder.activityType} create page`,
    `moodle-external-${placeholder.activityType}-create.html`,
  );
  const submitPage = await submitMoodleExternalActivityForm(
    context,
    createPage,
    placeholder,
  );
  let cmid = extractMoodleActivityCmidFromPage(
    submitPage,
    placeholder.activityType,
    placeholder.activityName,
  );
  if (cmid && beforeIds.has(cmid)) {
    cmid = null;
  }

  let viewUrl = cmid
    ? `${placement.origin}/mod/${placeholder.activityType}/view.php?id=${cmid}`
    : "";

  if (!cmid) {
    const afterActivities = await listMoodleExternalActivities(
      context,
      placement,
      placeholder.activityType,
    );
    const createdActivity =
      afterActivities.find(
        (activity) =>
          !beforeIds.has(activity.cmid) &&
          normalizeInlineText(activity.activityName) ===
            normalizeInlineText(placeholder.activityName),
      ) ??
      afterActivities.find((activity) => !beforeIds.has(activity.cmid)) ??
      findMatchingExternalActivity(afterActivities, placeholder.activityName);

    if (!createdActivity) {
      throw new Error(
        `${placeholder.activityType} activity was created, but its view URL could not be resolved.`,
      );
    }

    cmid = createdActivity.cmid;
    viewUrl = createdActivity.viewUrl;
  }

  if (placeholder.activityType === "forum") {
    await createMoodleForumDiscussion(context, viewUrl, placeholder);
  }

  return {
    activityName: placeholder.activityName,
    activityType: placeholder.activityType,
    cmid,
    viewUrl,
  };
}

async function prepareModuleXmlExternalActivities(
  context: APIRequestContext,
  worksheetUrl: string,
  urls: DerivedUrls,
  moduleXml: string,
): Promise<{
  createdExternalActivities: MoodleExternalActivitySummary[];
  moduleXml: string;
}> {
  const placeholders = extractExternalActivityPlaceholders(moduleXml);
  if (placeholders.length === 0) {
    return {
      createdExternalActivities: [],
      moduleXml,
    };
  }

  const placement = await resolveExternalActivityPlacement(context, worksheetUrl, urls);
  const listingCache = new Map<MoodleExternalActivityType, MoodleExternalActivityListing[]>();
  const resolvedByPlaceholder = new Map<string, MoodleExternalActivitySummary>();
  let patchedModuleXml = moduleXml;

  const getActivities = async (
    activityType: MoodleExternalActivityType,
  ): Promise<MoodleExternalActivityListing[]> => {
    const cached = listingCache.get(activityType);
    if (cached) {
      return cached;
    }

    const activities = await listMoodleExternalActivities(
      context,
      placement,
      activityType,
    );
    listingCache.set(activityType, activities);
    return activities;
  };

  for (const placeholder of placeholders) {
    const existingResolution = resolvedByPlaceholder.get(placeholder.placeholder);
    if (existingResolution) {
      patchedModuleXml = patchedModuleXml.replaceAll(
        placeholder.placeholder,
        buildExternalActivityForceViewHref(existingResolution.viewUrl),
      );
      continue;
    }

    const activities = await getActivities(placeholder.activityType);
    const existing = findMatchingExternalActivity(
      activities,
      placeholder.activityName,
    );
    const resolvedActivity =
      existing ??
      await createMoodleExternalActivity(
        context,
        placement,
        placeholder,
        activities,
      );
    const created = !existing;

    if (created) {
      listingCache.set(placeholder.activityType, [
        ...activities,
        resolvedActivity,
      ]);
    }

    const summary: MoodleExternalActivitySummary = {
      activityKind: placeholder.activityKind,
      activityName: resolvedActivity.activityName,
      activityType: placeholder.activityType,
      choiceOptions:
        placeholder.activityType === "choice"
          ? [...placeholder.choiceOptions]
          : undefined,
      created,
      sourceItemId: placeholder.sourceItemId,
      viewUrl: resolvedActivity.viewUrl,
    };
    resolvedByPlaceholder.set(placeholder.placeholder, summary);
    patchedModuleXml = patchedModuleXml.replaceAll(
      placeholder.placeholder,
      buildExternalActivityForceViewHref(resolvedActivity.viewUrl),
    );
  }

  return {
    createdExternalActivities: Array.from(resolvedByPlaceholder.values()),
    moduleXml: stripExternalActivityPromptPayloadsFromModuleXml(patchedModuleXml),
  };
}

function stripExternalActivityPromptPayloadsFromModuleXml(moduleXml: string): string {
  if (!moduleXml.includes("data-classe-external-activity-prompt")) {
    return moduleXml;
  }

  return moduleXml.replace(
    /<text><!\[CDATA\[([\s\S]*?)\]\]><\/text>/gu,
    (fullMatch, html: string) => {
      if (!String(html).includes("data-classe-external-activity-prompt")) {
        return fullMatch;
      }

      const cleanedHtml = stripExternalActivityPromptPayloadsFromHtml(html);
      const safeCdataHtml = cleanedHtml.replace(/\]\]>/gu, "]]]]><![CDATA[>");
      return `<text><![CDATA[${safeCdataHtml}]]></text>`;
    },
  );
}

function stripExternalActivityPromptPayloadsFromHtml(html: string): string {
  const doc = parseHtmlDocument(html);
  doc
    .querySelectorAll("[data-classe-external-activity-prompt]")
    .forEach((node) => node.parentNode?.removeChild(node));
  return doc.body.innerHTML.trim();
}

function extractWorksheetExaminerInstructionsValue(doc: Document): string | null {
  const editor = doc.querySelector("textarea[name='introeditor[text]'], #id_introeditor");
  if (!isTextAreaElement(editor)) {
    return null;
  }

  const value = editor.value?.trim() ?? "";
  return value || null;
}

function extractWorksheetNameValue(doc: Document): string | null {
  const input = doc.querySelector("input[name='name'], #id_name");
  if (!isInputElement(input)) {
    return null;
  }

  const value = input.value?.trim() ?? "";
  return value || null;
}

function extractMoodlePageNameValue(doc: Document): string | null {
  return extractWorksheetNameValue(doc);
}

function extractMoodlePageContentValue(doc: Document): string | null {
  const editor = doc.querySelector("textarea[name='page[text]'], #id_page");
  if (!isTextAreaElement(editor)) {
    return null;
  }

  const value = editor.value?.trim() ?? "";
  return value || null;
}

function extractMoodleLabelNameValue(doc: Document): string | null {
  return extractWorksheetNameValue(doc);
}

function extractMoodleLabelContentValue(doc: Document): string | null {
  return extractWorksheetExaminerInstructionsValue(doc);
}

function normalizeWorksheetHtmlForComparison(value: string): string {
  const decoded = new JSDOM(`<textarea>${value}</textarea>`).window.document.querySelector("textarea")?.value ?? value;
  return normalizeInlineText(
    decoded.replace(
      /draftfile\.php\/(\d+)\/user\/draft\/\d+\//giu,
      "draftfile.php/$1/user/draft/__draft_item__/",
    ),
  );
}

function resolveWorksheetSettingsSubmitButton(
  form: HTMLFormElement,
  fallback: ExtractedForm["submitButton"],
): { name: string; value: string } {
  const preferredNames = ["submitbutton", "submitbutton2"];
  for (const name of preferredNames) {
    const selector = `button[name='${name}'], input[name='${name}']`;
    const node = form.querySelector(selector);
    if (isButtonElement(node)) {
      return {
        name,
        value: node.getAttribute("value") ?? node.textContent?.trim() ?? "1",
      };
    }

    if (isInputElement(node)) {
      return {
        name,
        value: node.value || "1",
      };
    }
  }

  if (fallback?.name) {
    return {
      name: fallback.name,
      value: fallback.value,
    };
  }

  return {
    name: "submitbutton",
    value: "Save and display",
  };
}

const WORKSHEET_TEMPLATE_FIELD_EXCLUSIONS = new Set<string>([
  "add",
  "beforemod",
  "boundary_repeats",
  "cancel",
  "course",
  "coursemodule",
  "instance",
  "module",
  "modulename",
  "return",
  "section",
  "sesskey",
  "submitbutton",
  "submitbutton2",
  "update",
]);

function shouldPreserveTargetWorksheetField(name: string): boolean {
  return (
    WORKSHEET_TEMPLATE_FIELD_EXCLUSIONS.has(name)
    || name.endsWith("[itemid]")
    || name.startsWith("filemanager_")
    || name.startsWith("_qf__")
  );
}

function buildWorksheetCreateFieldsFromTemplate(
  targetForm: ExtractedForm,
  sourceForm: ExtractedForm,
): { copiedFieldCount: number; fields: Record<string, string> } {
  const fields: Record<string, string> = { ...targetForm.fields };
  const targetFieldNames = new Set(targetForm.presentFieldNames);
  let copiedFieldCount = 0;

  for (const toggleFieldName of sourceForm.toggleFieldNames) {
    if (!targetFieldNames.has(toggleFieldName) || shouldPreserveTargetWorksheetField(toggleFieldName)) {
      continue;
    }

    delete fields[toggleFieldName];
  }

  for (const [name, value] of Object.entries(sourceForm.fields)) {
    if (!targetFieldNames.has(name) || shouldPreserveTargetWorksheetField(name)) {
      continue;
    }

    fields[name] = value;
    copiedFieldCount += 1;
  }

  return {
    fields,
    copiedFieldCount,
  };
}

function extractWorksheetCmidFromPage(page: HtmlPage): string | null {
  const parsed = new URL(page.url);
  const isWorksheetSettingsPage = parsed.pathname.endsWith("/course/modedit.php");
  const isWorksheetActivityPage = /\/mod\/moeworksheets\/(view|edit|additionalcontentlist)\.php$/u.test(
    parsed.pathname,
  );
  const directId = isWorksheetSettingsPage
    ? parsed.searchParams.get("update") ?? parsed.searchParams.get("cmid")
    : isWorksheetActivityPage
      ? parsed.searchParams.get("cmid") ?? parsed.searchParams.get("id")
      : null;
  if (directId?.trim()) {
    return directId.trim();
  }

  const bodyClass = page.doc.body?.className ?? "";
  const bodyClassMatch = bodyClass.match(/\bcmid-(\d+)\b/);
  if (bodyClassMatch?.[1]) {
    return bodyClassMatch[1];
  }

  const viewLink = page.doc.querySelector("a[href*='/mod/moeworksheets/view.php?id=']");
  if (isAnchorElement(viewLink)) {
    const linkedId = parseNumericQueryParam(viewLink.href, "id");
    if (linkedId) {
      return String(linkedId);
    }
  }

  return null;
}

function extractPageCmidFromPage(page: HtmlPage): string | null {
  const parsed = new URL(page.url);
  const isPageSettingsPage = parsed.pathname.endsWith("/course/modedit.php");
  const isPageActivityPage = /\/mod\/page\/view\.php$/u.test(parsed.pathname);
  const directId = isPageSettingsPage
    ? parsed.searchParams.get("update") ?? parsed.searchParams.get("cmid")
    : isPageActivityPage
      ? parsed.searchParams.get("cmid") ?? parsed.searchParams.get("id")
      : null;
  if (directId?.trim()) {
    return directId.trim();
  }

  const bodyClass = page.doc.body?.className ?? "";
  const bodyClassMatch = bodyClass.match(/\bcmid-(\d+)\b/);
  if (bodyClassMatch?.[1]) {
    return bodyClassMatch[1];
  }

  const viewLink = page.doc.querySelector("a[href*='/mod/page/view.php?id=']");
  if (isAnchorElement(viewLink)) {
    const linkedId = parseNumericQueryParam(viewLink.href, "id");
    if (linkedId) {
      return String(linkedId);
    }
  }

  return null;
}

function extractLabelCmidFromPage(page: HtmlPage): string | null {
  const parsed = new URL(page.url);
  const isLabelSettingsPage = parsed.pathname.endsWith("/course/modedit.php");
  const isLabelActivityPage = /\/mod\/label\/view\.php$/u.test(parsed.pathname);
  const directId = isLabelSettingsPage
    ? parsed.searchParams.get("update") ?? parsed.searchParams.get("cmid")
    : isLabelActivityPage
      ? parsed.searchParams.get("cmid") ?? parsed.searchParams.get("id")
      : null;
  if (directId?.trim()) {
    return directId.trim();
  }

  const bodyClass = page.doc.body?.className ?? "";
  const bodyClassMatch = bodyClass.match(/\bcmid-(\d+)\b/);
  if (bodyClassMatch?.[1]) {
    return bodyClassMatch[1];
  }

  const viewLink = page.doc.querySelector("a[href*='/mod/label/view.php?id=']");
  if (isAnchorElement(viewLink)) {
    const linkedId = parseNumericQueryParam(viewLink.href, "id");
    if (linkedId) {
      return String(linkedId);
    }
  }

  const labelActivityIds = Array.from(
    page.doc.querySelectorAll("li.activity-wrapper.modtype_label[data-id], li[id^='module-']"),
  )
    .map((node) => {
      const dataId = node.getAttribute("data-id")?.trim() ?? "";
      if (/^\d+$/u.test(dataId)) {
        return Number.parseInt(dataId, 10);
      }

      const id = node.getAttribute("id")?.trim() ?? "";
      const match = id.match(/^module-(\d+)$/u);
      return match?.[1] ? Number.parseInt(match[1], 10) : null;
    })
    .filter((value): value is number => value !== null && Number.isInteger(value) && value > 0);

  if (labelActivityIds.length > 0) {
    return String(Math.max(...labelActivityIds));
  }

  return null;
}

async function createWorksheetFromTemplate(
  context: APIRequestContext,
  createWorksheetUrl: string,
  sourceWorksheetUrl: string,
  worksheetName?: string | null,
  instructionsHtml?: string | null,
): Promise<CreateMoodleWorksheetFromTemplateResult> {
  const stableCreateWorksheetUrl = await resolveStableActivityCreateUrl(
    context,
    createWorksheetUrl,
  );
  const createUrls = deriveWorksheetCreateUrls(stableCreateWorksheetUrl);
  const sourceUrls = deriveUrls(sourceWorksheetUrl);
  const placement = extractExternalActivityPlacementFromCreateUrl(stableCreateWorksheetUrl);
  const worksheetsBefore = placement
    ? await listMoodleWorksheetActivities(context, placement)
    : [];
  const normalizedWorksheetName = normalizeOptionalString(worksheetName);
  const existingActivity = normalizedWorksheetName && placement
    ? worksheetsBefore.find(
        (activity) =>
          normalizeInlineText(activity.activityName) === normalizeInlineText(normalizedWorksheetName),
      )
    : null;
  if (existingActivity?.cmid) {
    const existingUrls = deriveUrls(`${createUrls.origin}/mod/moeworksheets/view.php?id=${existingActivity.cmid}`);
    return {
      copiedFieldCount: 0,
      createdWorksheetCmid: existingUrls.cmid,
      createdWorksheetEditUrl: existingUrls.editUrl,
      createdWorksheetSettingsUrl: existingUrls.settingsUrl,
      createdWorksheetUrl: `${createUrls.origin}/mod/moeworksheets/view.php?id=${existingUrls.cmid}`,
      createdWorksheetName: existingActivity.activityName,
      sourceWorksheetSettingsUrl: sourceUrls.settingsUrl,
    };
  }

  const createPage = await getHtmlPage(
    context,
    createUrls.createUrl,
    "Worksheet create page",
    "moodle-worksheet-create-before.html",
  );
  const createForm = findWorksheetSettingsForm(createPage.doc);
  if (!createForm) {
    throw new Error("Could not locate the worksheet create form on modedit.php.");
  }

  const sourcePage = await getHtmlPage(
    context,
    sourceUrls.settingsUrl,
    "Template worksheet settings page",
    "moodle-worksheet-template-before.html",
  );
  const sourceFormNode = findWorksheetSettingsForm(sourcePage.doc);
  if (!sourceFormNode) {
    throw new Error("Could not locate the template worksheet settings form on modedit.php.");
  }

  const createFormDefinition = extractFormDefinition(createForm, createPage.url);
  const sourceFormDefinition = extractFormDefinition(sourceFormNode, sourcePage.url);
  const submitButton = resolveWorksheetSettingsSubmitButton(
    createForm,
    createFormDefinition.submitButton,
  );
  const copied = buildWorksheetCreateFieldsFromTemplate(
    createFormDefinition,
    sourceFormDefinition,
  );
  if (normalizedWorksheetName) {
    copied.fields.name = normalizedWorksheetName;
  }
  if (instructionsHtml !== null && instructionsHtml !== undefined) {
    copied.fields["introeditor[text]"] = instructionsHtml;
    copied.fields["introeditor[format]"] =
      copied.fields["introeditor[format]"]
      || sourceFormDefinition.fields["introeditor[format]"]
      || "1";
  }
  copied.fields[submitButton.name] = submitButton.value || "1";

  const response = await context.post(createFormDefinition.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: createUrls.origin,
      referer: createPage.url,
    },
    data: new URLSearchParams(copied.fields).toString(),
  });
  const submitPage = await readHtmlResponse(
    response,
    "Worksheet create submit",
    "moodle-worksheet-create-submit.html",
  );

  if (submitPage.url.includes("/course/modedit.php")) {
    const formError = extractMoodleFormError(submitPage.doc);
    if (formError) {
      throw new Error(formError);
    }
  }

  const worksheetsAfter = placement
    ? await listMoodleWorksheetActivities(context, placement)
    : [];
  const createdActivity = placement
    ? findCreatedWorksheetActivity(worksheetsBefore, worksheetsAfter)
    : null;
  const createdCmid = createdActivity?.cmid ?? extractWorksheetCmidFromPage(submitPage);
  if (!createdCmid) {
    throw new Error("Worksheet creation completed, but the created activity id could not be determined.");
  }

  const createdUrls = deriveUrls(`${createUrls.origin}/mod/moeworksheets/view.php?id=${createdCmid}`);
  const createdSettingsPage = await getHtmlPage(
    context,
    createdUrls.settingsUrl,
    "Created worksheet settings page",
    "moodle-worksheet-create-after.html",
  );
  const createdForm = findWorksheetSettingsForm(createdSettingsPage.doc);
  if (!createdForm) {
    throw new Error("Created worksheet settings page did not expose the expected settings form.");
  }

  const createdFormDefinition = extractFormDefinition(createdForm, createdSettingsPage.url);
  const createdName = createdFormDefinition.fields.name?.trim() ?? "";
  if (!createdName) {
    throw new Error("Worksheet creation completed, but the created worksheet name is empty.");
  }

  return {
    copiedFieldCount: copied.copiedFieldCount,
    createdWorksheetCmid: createdUrls.cmid,
    createdWorksheetEditUrl: createdUrls.editUrl,
    createdWorksheetSettingsUrl: createdUrls.settingsUrl,
    createdWorksheetUrl: `${createUrls.origin}/mod/moeworksheets/view.php?id=${createdUrls.cmid}`,
    createdWorksheetName: createdName,
    sourceWorksheetSettingsUrl: sourceUrls.settingsUrl,
  };
}

async function updateWorksheetExaminerInstructions(
  context: APIRequestContext,
  urls: DerivedUrls,
  instructionsHtml: string | null,
  worksheetName?: string | null,
): Promise<{ worksheetExaminerInstructionsHtml: string | null; worksheetName: string | null }> {
  const settingsPage = await getHtmlPage(
    context,
    urls.settingsUrl,
    "Worksheet settings page",
    "moodle-worksheet-settings-before.html",
  );
  const settingsForm = findWorksheetSettingsForm(settingsPage.doc);
  if (!settingsForm) {
    throw new Error("Could not locate the worksheet settings form on modedit.php.");
  }

  const extracted = extractFormDefinition(settingsForm, settingsPage.url);
  const submitButton = resolveWorksheetSettingsSubmitButton(settingsForm, extracted.submitButton);
  const formBody: Record<string, string> = {
    ...extracted.fields,
  };
  if (instructionsHtml !== null) {
    formBody["introeditor[text]"] = instructionsHtml;
    formBody["introeditor[format]"] = extracted.fields["introeditor[format]"] || "1";
  }
  if (worksheetName) {
    formBody.name = worksheetName;
  }
  formBody[submitButton.name] = submitButton.value || "1";
  const encodedFormBody = new URLSearchParams(formBody).toString();

  const response = await context.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: urls.origin,
      referer: settingsPage.url,
    },
    data: encodedFormBody,
  });
  const submitPage = await readHtmlResponse(
    response,
    "Worksheet settings submit",
    "moodle-worksheet-settings-submit.html",
  );

  if (submitPage.url.includes("/course/modedit.php")) {
    const formError = extractMoodleFormError(submitPage.doc);
    if (formError) {
      throw new Error(formError);
    }
  }

  const finalSettingsPage = await getHtmlPage(
    context,
    urls.settingsUrl,
    "Worksheet settings page after update",
    "moodle-worksheet-settings-after.html",
  );
  const finalValue =
    instructionsHtml !== null
      ? extractWorksheetExaminerInstructionsValue(finalSettingsPage.doc)
      : null;
  const finalWorksheetName = worksheetName
    ? extractWorksheetNameValue(finalSettingsPage.doc)
    : null;
  if (
    instructionsHtml !== null
    && (
      !finalValue ||
      normalizeWorksheetHtmlForComparison(finalValue)
        !== normalizeWorksheetHtmlForComparison(instructionsHtml)
    )
  ) {
    throw new Error("Worksheet settings update completed, but the examiner instructions were not saved.");
  }
  if (
    worksheetName
    && (!finalWorksheetName || normalizeInlineText(finalWorksheetName) !== normalizeInlineText(worksheetName))
  ) {
    throw new Error("Worksheet settings update completed, but the worksheet name was not saved.");
  }

  return {
    worksheetExaminerInstructionsHtml: finalValue,
    worksheetName: finalWorksheetName,
  };
}

async function createPageFromTemplate(
  context: APIRequestContext,
  createPageUrl: string,
  sourcePageUrl: string,
): Promise<CreateMoodlePageFromTemplateResult> {
  const stableCreatePageUrl = await resolveStableActivityCreateUrl(context, createPageUrl);
  const createUrls = derivePageCreateUrls(stableCreatePageUrl);
  const sourceUrls = derivePageSettingsUrls(sourcePageUrl);
  const createPage = await getHtmlPage(
    context,
    createUrls.createUrl,
    "Page create page",
    "moodle-page-create-before.html",
  );
  const createForm = findMoodlePageContentForm(createPage.doc);
  if (!createForm) {
    throw new Error("Could not locate the page create form on modedit.php.");
  }

  const sourcePage = await getHtmlPage(
    context,
    sourceUrls.settingsUrl,
    "Template page settings page",
    "moodle-page-template-before.html",
  );
  const sourceFormNode = findMoodlePageContentForm(sourcePage.doc);
  if (!sourceFormNode) {
    throw new Error("Could not locate the template page settings form on modedit.php.");
  }

  const createFormDefinition = extractFormDefinition(createForm, createPage.url);
  const sourceFormDefinition = extractFormDefinition(sourceFormNode, sourcePage.url);
  const submitButton = resolveWorksheetSettingsSubmitButton(
    createForm,
    createFormDefinition.submitButton,
  );
  const copied = buildWorksheetCreateFieldsFromTemplate(
    createFormDefinition,
    sourceFormDefinition,
  );
  copied.fields[submitButton.name] = submitButton.value || "1";

  const response = await context.post(createFormDefinition.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: createUrls.origin,
      referer: createPage.url,
    },
    data: new URLSearchParams(copied.fields).toString(),
  });
  const submitPage = await readHtmlResponse(
    response,
    "Page create submit",
    "moodle-page-create-submit.html",
  );

  if (submitPage.url.includes("/course/modedit.php")) {
    const formError = extractMoodleFormError(submitPage.doc);
    if (formError) {
      throw new Error(formError);
    }
  }

  const createdCmid = extractPageCmidFromPage(submitPage);
  if (!createdCmid) {
    throw new Error("Page creation completed, but the created activity id could not be determined.");
  }

  const createdUrls = derivePageSettingsUrls(`${createUrls.origin}/mod/page/view.php?id=${createdCmid}`);
  const createdSettingsPage = await getHtmlPage(
    context,
    createdUrls.settingsUrl,
    "Created page settings page",
    "moodle-page-create-after.html",
  );
  const createdForm = findMoodlePageContentForm(createdSettingsPage.doc);
  if (!createdForm) {
    throw new Error("Created page settings page did not expose the expected settings form.");
  }

  const createdFormDefinition = extractFormDefinition(createdForm, createdSettingsPage.url);
  const createdName = createdFormDefinition.fields.name?.trim() ?? "";
  if (!createdName) {
    throw new Error("Page creation completed, but the created page name is empty.");
  }

  return {
    copiedFieldCount: copied.copiedFieldCount,
    createdPageCmid: createdUrls.cmid,
    createdPageName: createdName,
    createdPageSettingsUrl: createdUrls.settingsUrl,
    createdPageUrl: `${createUrls.origin}/mod/page/view.php?id=${createdUrls.cmid}`,
    sourcePageSettingsUrl: sourceUrls.settingsUrl,
  };
}

async function createLabelFromTemplate(
  context: APIRequestContext,
  createLabelUrl: string,
  sourceLabelUrl: string,
): Promise<CreateMoodleLabelFromTemplateResult> {
  const stableCreateLabelUrl = await resolveStableActivityCreateUrl(context, createLabelUrl);
  const createUrls = deriveLabelCreateUrls(stableCreateLabelUrl);
  const sourceUrls = deriveLabelSettingsUrls(sourceLabelUrl);
  const createPage = await getHtmlPage(
    context,
    createUrls.createUrl,
    "Label create page",
    "moodle-label-create-before.html",
  );
  const createForm = findMoodleLabelContentForm(createPage.doc);
  if (!createForm) {
    throw new Error("Could not locate the label create form on modedit.php.");
  }

  const sourcePage = await getHtmlPage(
    context,
    sourceUrls.settingsUrl,
    "Template label settings page",
    "moodle-label-template-before.html",
  );
  const sourceFormNode = findMoodleLabelContentForm(sourcePage.doc);
  if (!sourceFormNode) {
    throw new Error("Could not locate the template label settings form on modedit.php.");
  }

  const createFormDefinition = extractFormDefinition(createForm, createPage.url);
  const sourceFormDefinition = extractFormDefinition(sourceFormNode, sourcePage.url);
  const submitButton = resolveWorksheetSettingsSubmitButton(
    createForm,
    createFormDefinition.submitButton,
  );
  const copied = buildWorksheetCreateFieldsFromTemplate(
    createFormDefinition,
    sourceFormDefinition,
  );
  copied.fields[submitButton.name] = submitButton.value || "1";

  const response = await context.post(createFormDefinition.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: createUrls.origin,
      referer: createPage.url,
    },
    data: new URLSearchParams(copied.fields).toString(),
  });
  const submitPage = await readHtmlResponse(
    response,
    "Label create submit",
    "moodle-label-create-submit.html",
  );

  if (submitPage.url.includes("/course/modedit.php")) {
    const formError = extractMoodleFormError(submitPage.doc);
    if (formError) {
      throw new Error(formError);
    }
  }

  const createdCmid = extractLabelCmidFromPage(submitPage);
  if (!createdCmid) {
    throw new Error("Label creation completed, but the created activity id could not be determined.");
  }

  const createdUrls = deriveLabelSettingsUrls(`${createUrls.origin}/mod/label/view.php?id=${createdCmid}`);
  const createdSettingsPage = await getHtmlPage(
    context,
    createdUrls.settingsUrl,
    "Created label settings page",
    "moodle-label-create-after.html",
  );
  const createdForm = findMoodleLabelContentForm(createdSettingsPage.doc);
  if (!createdForm) {
    throw new Error("Created label settings page did not expose the expected settings form.");
  }

  const createdFormDefinition = extractFormDefinition(createdForm, createdSettingsPage.url);
  const createdName = createdFormDefinition.fields.name?.trim() ?? "";
  if (!createdName) {
    throw new Error("Label creation completed, but the created label name is empty.");
  }

  return {
    copiedFieldCount: copied.copiedFieldCount,
    createdLabelCmid: createdUrls.cmid,
    createdLabelName: createdName,
    createdLabelSettingsUrl: createdUrls.settingsUrl,
    createdLabelUrl: `${createUrls.origin}/mod/label/view.php?id=${createdUrls.cmid}`,
    sourceLabelSettingsUrl: sourceUrls.settingsUrl,
  };
}

async function updateMoodlePageContent(
  context: APIRequestContext,
  urls: MoodlePageSettingsUrls,
  contentHtml: string,
  pageName?: string | null,
): Promise<{ pageContentHtml: string; pageName: string | null }> {
  const settingsPage = await getHtmlPage(
    context,
    urls.settingsUrl,
    "Page settings page",
    "moodle-page-settings-before.html",
  );
  const settingsForm = findMoodlePageContentForm(settingsPage.doc);
  if (!settingsForm) {
    throw new Error("Could not locate the page content form on modedit.php.");
  }

  const extracted = extractFormDefinition(settingsForm, settingsPage.url);
  const submitButton = resolveWorksheetSettingsSubmitButton(settingsForm, extracted.submitButton);
  const formBody: Record<string, string> = {
    ...extracted.fields,
    "page[text]": contentHtml,
    "page[format]": extracted.fields["page[format]"] || "1",
  };
  if (pageName) {
    formBody.name = pageName;
  }
  formBody[submitButton.name] = submitButton.value || "1";
  const encodedFormBody = new URLSearchParams(formBody).toString();

  const response = await context.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: urls.origin,
      referer: settingsPage.url,
    },
    data: encodedFormBody,
  });
  const submitPage = await readHtmlResponse(
    response,
    "Page settings submit",
    "moodle-page-settings-submit.html",
  );

  if (submitPage.url.includes("/course/modedit.php")) {
    const formError = extractMoodleFormError(submitPage.doc);
    if (formError) {
      throw new Error(formError);
    }
  }

  const finalSettingsPage = await getHtmlPage(
    context,
    urls.settingsUrl,
    "Page settings page after update",
    "moodle-page-settings-after.html",
  );
  const finalValue = extractMoodlePageContentValue(finalSettingsPage.doc);
  const finalPageName = pageName ? extractMoodlePageNameValue(finalSettingsPage.doc) : null;
  if (
    !finalValue ||
    normalizeWorksheetHtmlForComparison(finalValue)
      !== normalizeWorksheetHtmlForComparison(contentHtml)
  ) {
    throw new Error("Page settings update completed, but the page content was not saved.");
  }
  if (
    pageName
    && (!finalPageName || normalizeInlineText(finalPageName) !== normalizeInlineText(pageName))
  ) {
    throw new Error("Page settings update completed, but the page name was not saved.");
  }

  return {
    pageContentHtml: finalValue,
    pageName: finalPageName,
  };
}

async function updateMoodleLabelContent(
  context: APIRequestContext,
  urls: MoodleLabelSettingsUrls,
  contentHtml: string,
  labelName?: string | null,
): Promise<{ labelContentHtml: string; labelName: string | null }> {
  const settingsPage = await getHtmlPage(
    context,
    urls.settingsUrl,
    "Label settings page",
    "moodle-label-settings-before.html",
  );
  const settingsForm = findMoodleLabelContentForm(settingsPage.doc);
  if (!settingsForm) {
    throw new Error("Could not locate the label content form on modedit.php.");
  }

  const extracted = extractFormDefinition(settingsForm, settingsPage.url);
  const submitButton = resolveWorksheetSettingsSubmitButton(settingsForm, extracted.submitButton);
  const formBody: Record<string, string> = {
    ...extracted.fields,
    "introeditor[text]": contentHtml,
    "introeditor[format]": extracted.fields["introeditor[format]"] || "1",
  };
  if (labelName) {
    formBody.name = labelName;
  }
  formBody[submitButton.name] = submitButton.value || "1";
  const encodedFormBody = new URLSearchParams(formBody).toString();

  const response = await context.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: urls.origin,
      referer: settingsPage.url,
    },
    data: encodedFormBody,
  });
  const submitPage = await readHtmlResponse(
    response,
    "Label settings submit",
    "moodle-label-settings-submit.html",
  );

  if (submitPage.url.includes("/course/modedit.php")) {
    const formError = extractMoodleFormError(submitPage.doc);
    if (formError) {
      throw new Error(formError);
    }
  }

  const finalSettingsPage = await getHtmlPage(
    context,
    urls.settingsUrl,
    "Label settings page after update",
    "moodle-label-settings-after.html",
  );
  const finalValue = extractMoodleLabelContentValue(finalSettingsPage.doc);
  const finalLabelName = labelName ? extractMoodleLabelNameValue(finalSettingsPage.doc) : null;
  if (
    !finalValue
    || normalizeWorksheetHtmlForComparison(finalValue)
      !== normalizeWorksheetHtmlForComparison(contentHtml)
  ) {
    throw new Error("Label settings update completed, but the label content was not saved.");
  }
  if (
    labelName
    && (!finalLabelName || normalizeInlineText(finalLabelName) !== normalizeInlineText(labelName))
  ) {
    throw new Error("Label settings update completed, but the label name was not saved.");
  }

  return {
    labelContentHtml: finalValue,
    labelName: finalLabelName,
  };
}

async function updateMoodleCourseSection(
  context: APIRequestContext,
  urls: MoodleCourseSectionUrls,
  sectionName: string,
  sectionSummaryHtml?: string | null,
): Promise<{ sectionName: string | null; sectionSummaryHtml: string | null }> {
  const settingsPage = await getHtmlPage(
    context,
    urls.editUrl,
    "Course section settings page",
    "moodle-topic-settings-before.html",
  );
  const settingsForm = findMoodleCourseSectionForm(settingsPage.doc);
  if (!settingsForm) {
    throw new Error("Could not locate the Moodle course section form.");
  }

  const extracted = extractFormDefinition(settingsForm, settingsPage.url);
  const submitButton = resolveWorksheetSettingsSubmitButton(settingsForm, extracted.submitButton);
  const formBody: Record<string, string> = {
    ...extracted.fields,
    name: sectionName,
  };
  if (sectionSummaryHtml !== undefined) {
    formBody["summary_editor[text]"] = sectionSummaryHtml ?? "";
    formBody["summary_editor[format]"] = extracted.fields["summary_editor[format]"] || "1";
  }
  formBody[submitButton.name] = submitButton.value || "1";

  const response = await context.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: urls.origin,
      referer: settingsPage.url,
    },
    data: new URLSearchParams(formBody).toString(),
  });
  const submitPage = await readHtmlResponse(
    response,
    "Course section settings submit",
    "moodle-topic-settings-submit.html",
  );

  if (submitPage.url.includes("_course_editsection.php")) {
    const formError = extractMoodleFormError(submitPage.doc);
    if (formError) {
      throw new Error(formError);
    }
  }

  const finalSettingsPage = await getHtmlPage(
    context,
    urls.editUrl,
    "Course section settings page after update",
    "moodle-topic-settings-after.html",
  );
  const finalSectionName = extractMoodleCourseSectionNameValue(finalSettingsPage.doc);
  const finalSectionSummary =
    sectionSummaryHtml !== undefined
      ? extractMoodleCourseSectionSummaryValue(finalSettingsPage.doc)
      : null;

  if (!finalSectionName || normalizeInlineText(finalSectionName) !== normalizeInlineText(sectionName)) {
    throw new Error("Course section update completed, but the section name was not saved.");
  }
  if (
    sectionSummaryHtml !== undefined
    && normalizeWorksheetHtmlForComparison(finalSectionSummary ?? "")
      !== normalizeWorksheetHtmlForComparison(sectionSummaryHtml ?? "")
  ) {
    throw new Error("Course section update completed, but the section summary was not saved.");
  }

  return {
    sectionName: finalSectionName,
    sectionSummaryHtml: finalSectionSummary,
  };
}

async function createTopicInCourseSection(
  context: APIRequestContext,
  clusterUrls: MoodleCourseSectionUrls,
  topicName: string,
  topicSummaryHtml?: string | null,
): Promise<CreateMoodleTopicResult> {
  const coursePageBefore = await getCourseEditModePage(
    context,
    clusterUrls.origin,
    clusterUrls.courseId,
    clusterUrls.sectionId,
    "moodle-topic-course-before.html",
  );
  const createTopicUrl = extractCourseSectionCreateUrl(
    coursePageBefore.doc,
    coursePageBefore.url,
    clusterUrls.sectionId,
  );
  if (!createTopicUrl) {
    throw new Error("Could not locate the create-topic link for the selected cluster.");
  }

  const sectionsBefore = extractCourseSections(coursePageBefore.doc);
  if (!findCourseSectionById(sectionsBefore, clusterUrls.sectionId)) {
    throw new Error("Selected cluster section was not found on the course page.");
  }

  const createResponse = await context.get(createTopicUrl, { failOnStatusCode: false });
  await readHtmlResponse(
    createResponse,
    "Create course topic",
    "moodle-topic-create-submit.html",
  );

  const coursePageAfter = await getCourseEditModePage(
    context,
    clusterUrls.origin,
    clusterUrls.courseId,
    clusterUrls.sectionId,
    "moodle-topic-course-after.html",
  );
  const sectionsAfter = extractCourseSections(coursePageAfter.doc);
  const beforeSectionIds = new Set(sectionsBefore.map((section) => section.sectionId));
  const createdSections = sectionsAfter
    .filter((section) => !beforeSectionIds.has(section.sectionId))
    .filter((section) =>
      isCourseSectionChildOfParent(sectionsAfter, clusterUrls.sectionId, section.sectionId),
    );

  if (createdSections.length !== 1) {
    throw new Error(
      `Expected exactly one new topic under the selected cluster, but found ${createdSections.length}.`,
    );
  }

  const createdSection = createdSections[0];
  const createdUrls: MoodleCourseSectionUrls = {
    origin: clusterUrls.origin,
    courseId: clusterUrls.courseId,
    sectionId: createdSection.sectionId,
    editUrl: buildCourseSectionEditUrl(clusterUrls.origin, createdSection.sectionId),
    viewUrl: buildCourseSectionViewUrl(
      clusterUrls.origin,
      clusterUrls.courseId,
      createdSection.sectionId,
    ),
  };
  const savedSection = await updateMoodleCourseSection(
    context,
    createdUrls,
    topicName,
    topicSummaryHtml,
  );

  return {
    courseId: clusterUrls.courseId,
    createdTopicName: savedSection.sectionName ?? topicName,
    createdTopicSectionId: createdSection.sectionId,
    createdTopicSectionNumber: createdSection.sectionNumber,
    createdTopicUrl: createdUrls.viewUrl,
    topicEditUrl: createdUrls.editUrl,
    topicSummaryHtml: savedSection.sectionSummaryHtml,
    worksheetCreateUrl: buildMoodleActivityCreateUrl(
      clusterUrls.origin,
      clusterUrls.courseId,
      createdSection.sectionNumber,
      "moeworksheets",
      createdSection.sectionId,
    ),
    pageCreateUrl: buildMoodleActivityCreateUrl(
      clusterUrls.origin,
      clusterUrls.courseId,
      createdSection.sectionNumber,
      "page",
      createdSection.sectionId,
    ),
    labelCreateUrl: buildMoodleActivityCreateUrl(
      clusterUrls.origin,
      clusterUrls.courseId,
      createdSection.sectionNumber,
      "label",
      createdSection.sectionId,
    ),
  };
}

function resolveContentPagesToDelete(
  contentPages: MoodleWorksheetContentPage[],
  input: Pick<DeleteMoodleWorksheetContentPagesInput, "contentIds" | "deleteAll">,
): MoodleWorksheetContentPage[] {
  const normalizedContentIds = normalizePositiveIntegerList(input.contentIds, "contentIds");
  const useDeleteAll = input.deleteAll === true;

  if (!useDeleteAll && normalizedContentIds.length === 0) {
    throw new Error("Provide deleteAll=true or contentIds");
  }

  if (useDeleteAll && normalizedContentIds.length > 0) {
    throw new Error("Use exactly one targeting mode: deleteAll or contentIds");
  }

  if (useDeleteAll) {
    return [...contentPages];
  }

  const byContentId = new Map(contentPages.map((contentPage) => [contentPage.contentId, contentPage]));
  const missing = normalizedContentIds.filter((value) => !byContentId.has(value));
  if (missing.length > 0) {
    throw new Error(`contentIds not found on worksheet: ${missing.join(", ")}`);
  }

  return normalizedContentIds
    .map((value) => byContentId.get(value))
    .filter((contentPage): contentPage is MoodleWorksheetContentPage => Boolean(contentPage));
}

function resolveQuestionsToDelete(
  questions: MoodleWorksheetQuestion[],
  input: Pick<
    DeleteMoodleWorksheetQuestionsInput,
    "deleteAll" | "removeIndices" | "slotIds"
  >,
): MoodleWorksheetQuestion[] {
  const normalizedRemoveIndices = normalizePositiveIntegerList(
    input.removeIndices,
    "removeIndices",
  );
  const normalizedSlotIds = normalizePositiveIntegerList(input.slotIds, "slotIds");
  const useDeleteAll = input.deleteAll === true;
  const targetingModes = [
    useDeleteAll ? "deleteAll" : null,
    normalizedRemoveIndices.length > 0 ? "removeIndices" : null,
    normalizedSlotIds.length > 0 ? "slotIds" : null,
  ].filter(Boolean);

  if (targetingModes.length === 0) {
    throw new Error("Provide deleteAll=true, removeIndices, or slotIds");
  }

  if (targetingModes.length > 1) {
    throw new Error("Use exactly one targeting mode: deleteAll, removeIndices, or slotIds");
  }

  if (useDeleteAll) {
    return [...questions];
  }

  if (normalizedRemoveIndices.length > 0) {
    const byRemoveIndex = new Map(
      questions
        .filter((question) => question.removeIndex !== null)
        .map((question) => [question.removeIndex as number, question]),
    );
    const missing = normalizedRemoveIndices.filter((value) => !byRemoveIndex.has(value));
    if (missing.length > 0) {
      throw new Error(`removeIndices not found on worksheet: ${missing.join(", ")}`);
    }

    return normalizedRemoveIndices
      .map((value) => byRemoveIndex.get(value))
      .filter((question): question is MoodleWorksheetQuestion => Boolean(question));
  }

  const bySlotId = new Map(
    questions.filter((question) => question.slotId !== null).map((question) => [question.slotId as number, question]),
  );
  const missing = normalizedSlotIds.filter((value) => !bySlotId.has(value));
  if (missing.length > 0) {
    throw new Error(`slotIds not found on worksheet: ${missing.join(", ")}`);
  }

  return normalizedSlotIds
    .map((value) => bySlotId.get(value))
    .filter((question): question is MoodleWorksheetQuestion => Boolean(question));
}

function extractQuestionRemoveLinks(doc: Document, pageUrl: string): string[] {
  return Array.from(doc.querySelectorAll("a[href*='remove='][href*='sesskey=']"))
    .map((node) => (isAnchorElement(node) ? node.href : ""))
    .filter(Boolean)
    .map((href) => new URL(href, pageUrl).toString());
}

async function deleteQuestionsBySlotIds(
  context: APIRequestContext,
  editPage: HtmlPage,
  slotIds: number[],
): Promise<void> {
  const normalizedSlotIds = normalizePositiveIntegerList(slotIds, "slotIds");
  if (normalizedSlotIds.length === 0) {
    return;
  }

  const sesskey = extractSesskey(editPage.doc, editPage.body);
  const restConfig = extractWorksheetRestConfig(editPage.doc, editPage.body, editPage.url);
  const response = await context.post(restConfig.ajaxUrl, {
    failOnStatusCode: false,
    form: {
      sesskey,
      courseid: restConfig.courseId,
      moeworksheetsid: restConfig.moeworksheetsId,
      class: "resource",
      field: "deletemultiple",
      ids: normalizedSlotIds.join(","),
    },
  });
  const body = await response.text();
  assertAuthenticatedResponse(response.url(), body);

  if (!response.ok()) {
    throw new Error(
      `Delete questions failed for slotIds=${normalizedSlotIds.join(",")} (HTTP ${response.status()})`,
    );
  }

  const restError = extractMoodleRestError(body);
  if (restError) {
    throw new Error(
      `Delete questions failed for slotIds=${normalizedSlotIds.join(",")}: ${restError}`,
    );
  }
}

function normalizeAddonPage(value: number | undefined): number {
  const normalized = Number(value ?? 1);
  if (!Number.isInteger(normalized) || normalized < 0) {
    throw new Error("addonPage must be a non-negative integer");
  }

  return normalized;
}

function buildQuestionEditorUrl(params: {
  addonPage: number;
  category: string;
  cmid: string;
  courseId: string;
  origin: string;
  questionType: string;
}): string {
  const editorUrl = new URL("/question/bank/editquestion/question.php", params.origin);
  editorUrl.searchParams.set("courseid", params.courseId);
  editorUrl.searchParams.set("category", params.category);
  editorUrl.searchParams.set("cmid", params.cmid);
  editorUrl.searchParams.set(
    "returnurl",
    `/mod/moeworksheets/edit.php?cmid=${params.cmid}&addonpage=${params.addonPage}`,
  );
  editorUrl.searchParams.set("appendqnumstring", "addquestion");
  editorUrl.searchParams.set("qtype", params.questionType);
  return editorUrl.toString();
}

function findQuestionEditorForm(doc: Document): HTMLFormElement | null {
  const form = doc.querySelector("form#mform1, form[action*='question.php']");
  return isFormElement(form) ? form : null;
}

function findSubmitControl(
  form: HTMLFormElement,
  names: string[],
): ExtractedForm["submitButton"] {
  for (const name of names) {
    const control = form.querySelector(`input[name='${name}'], button[name='${name}']`);

    if (isInputElement(control)) {
      return {
        name,
        value: control.value || "1",
      };
    }

    if (isButtonElement(control)) {
      return {
        name,
        value: control.getAttribute("value") ?? control.textContent?.trim() ?? "1",
      };
    }
  }

  return null;
}

function applyFormFieldValues(
  fields: Record<string, string>,
  fieldValues: Record<string, CreateMoodleWorksheetQuestionFieldValue> | undefined,
): void {
  if (!fieldValues) {
    return;
  }

  for (const [key, rawValue] of Object.entries(fieldValues)) {
    const name = key.trim();
    if (!name) {
      continue;
    }

    if (rawValue === null || rawValue === false) {
      delete fields[name];
      continue;
    }

    if (rawValue === true) {
      fields[name] = fields[name] || "1";
      continue;
    }

    fields[name] = String(rawValue);
  }
}

function findCreatedWorksheetQuestions(
  beforeQuestions: MoodleWorksheetQuestion[],
  afterQuestions: MoodleWorksheetQuestion[],
): MoodleWorksheetQuestion[] {
  const beforeSlotIds = new Set(
    beforeQuestions
      .map((question) => question.slotId)
      .filter((slotId): slotId is number => Number.isInteger(slotId) && (slotId as number) > 0),
  );

  const byNewSlotId = afterQuestions.filter(
    (question) => question.slotId !== null && !beforeSlotIds.has(question.slotId),
  );
  if (byNewSlotId.length > 0) {
    return byNewSlotId;
  }

  if (afterQuestions.length > beforeQuestions.length) {
    return afterQuestions.slice(beforeQuestions.length);
  }

  return [];
}

function extractQuestionBankRows(doc: Document): QuestionBankRow[] {
  return Array.from(doc.querySelectorAll("input[type='checkbox'][name^='q']"))
    .map((checkbox) => {
      if (!isInputElement(checkbox)) {
        return null;
      }

      const fieldName = checkbox.getAttribute("name") ?? "";
      if (!/^q\d+$/.test(fieldName)) {
        return null;
      }

      const row = checkbox.closest("tr");
      const rowName =
        row
          ?.querySelector(".qnameidnumbertags a, .qnameidnumbertags, .questionname")
          ?.textContent?.trim() ?? "";

      return {
        fieldName,
        qid: Number(fieldName.slice(1)),
        rowName,
        normalizedName: normalizeQuestionName(rowName),
      };
    })
    .filter((entry): entry is QuestionBankRow => entry !== null);
}

function selectQuestionsInModuleOrder(
  moduleQuestions: ParsedModuleQuestion[],
  bankRows: QuestionBankRow[],
  relaxedMatching = false,
): {
  missing: string[];
  selected: SelectedQuestion[];
} {
  const byExactName = new Map<string, QuestionBankRow[]>();

  for (const row of bankRows) {
    const normalized = normalizeQuestionName(row.normalizedName);
    const existing = byExactName.get(normalized) ?? [];
    existing.push(row);
    existing.sort((left, right) => right.qid - left.qid);
    byExactName.set(normalized, existing);
  }

  const usedQids = new Set<number>();
  const selectedByIndex: Array<SelectedQuestion | null> = new Array(moduleQuestions.length).fill(null);
  const unresolved: Array<{
    index: number;
    moduleQuestion: ParsedModuleQuestion;
  }> = [];

  for (const [index, moduleQuestion] of moduleQuestions.entries()) {
    const target = normalizeQuestionName(moduleQuestion.normalizedName);
    let picked = (byExactName.get(target) ?? []).find((row) => !usedQids.has(row.qid));

    if (!picked) {
      picked = bankRows
        .filter((row) => !usedQids.has(row.qid))
        .find((row) => {
          const source = normalizeQuestionName(row.normalizedName);
          return source.includes(target) || target.includes(source);
        });
    }

    if (!picked) {
      const targetPrefix = extractQuestionOrderPrefix(moduleQuestion.rawName);
      if (targetPrefix) {
        picked = bankRows
          .filter((row) => !usedQids.has(row.qid))
          .filter((row) => extractQuestionOrderPrefix(row.rowName) === targetPrefix)
          .sort((left, right) => right.qid - left.qid)[0];
      }
    }

    if (!picked) {
      unresolved.push({
        index,
        moduleQuestion,
      });
      continue;
    }

    usedQids.add(picked.qid);
    selectedByIndex[index] = {
      rawName: moduleQuestion.rawName,
      pageNumber: moduleQuestion.pageNumber,
      fieldName: picked.fieldName,
      qid: picked.qid,
      bankName: picked.rowName,
    };
  }

  if (unresolved.length > 0) {
    const remainingRowsInOrder = bankRows.filter((row) => !usedQids.has(row.qid));
    if (remainingRowsInOrder.length === unresolved.length) {
      for (let index = 0; index < unresolved.length; index += 1) {
        const unresolvedEntry = unresolved[index];
        const fallbackRow = remainingRowsInOrder[index];
        if (!unresolvedEntry || !fallbackRow) {
          continue;
        }

        usedQids.add(fallbackRow.qid);
        selectedByIndex[unresolvedEntry.index] = {
          rawName: unresolvedEntry.moduleQuestion.rawName,
          pageNumber: unresolvedEntry.moduleQuestion.pageNumber,
          fieldName: fallbackRow.fieldName,
          qid: fallbackRow.qid,
          bankName: fallbackRow.rowName,
        };
      }

      unresolved.splice(0, unresolved.length);
    }
  }

  if (relaxedMatching && unresolved.length > 0) {
    // Keep unmatched questions in module order, but prefer the newest imported qids
    // because the category may already contain older duplicates from previous syncs.
    const fallbackRows = bankRows
      .filter((row) => !usedQids.has(row.qid))
      .sort((left, right) => right.qid - left.qid);

    const fillCount = Math.min(unresolved.length, fallbackRows.length);
    for (let index = 0; index < fillCount; index += 1) {
      const unresolvedEntry = unresolved[index];
      const fallbackRow = fallbackRows[index];
      if (!unresolvedEntry || !fallbackRow) {
        continue;
      }

      usedQids.add(fallbackRow.qid);
      selectedByIndex[unresolvedEntry.index] = {
        rawName: unresolvedEntry.moduleQuestion.rawName,
        pageNumber: unresolvedEntry.moduleQuestion.pageNumber,
        fieldName: fallbackRow.fieldName,
        qid: fallbackRow.qid,
        bankName: fallbackRow.rowName,
      };
    }

    unresolved.splice(0, fillCount);
  }

  return {
    selected: selectedByIndex.filter((entry): entry is SelectedQuestion => entry !== null),
    missing: unresolved.map((entry) => entry.moduleQuestion.rawName),
  };
}

function buildStorageStateFromCookieHeader(
  origin: string,
  cookieHeader: string,
): PlaywrightStorageState {
  const hostname = new URL(origin).hostname;
  const secure = origin.startsWith("https://");
  const parsedCookies = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map<PlaywrightStorageState["cookies"][number] | null>((part) => {
      const separatorIndex = part.indexOf("=");
      if (separatorIndex <= 0) {
        return null;
      }

      const name = part.slice(0, separatorIndex).trim();
      const value = part.slice(separatorIndex + 1).trim();
      if (!name) {
        return null;
      }

      return {
        name,
        value,
        domain: hostname,
        path: "/",
        expires: -1,
        httpOnly: false,
        secure,
        sameSite: "Lax" as const,
      };
    })
    .filter(
      (
        cookie,
      ): cookie is PlaywrightStorageState["cookies"][number] => cookie !== null,
    );

  return {
    cookies: parsedCookies,
    origins: [],
  };
}

function resolveRequestStorageStateCandidates(
  origin: string,
  cookieHeader?: string,
): Array<string | PlaywrightStorageState> {
  const candidates: Array<string | PlaywrightStorageState> = [];
  const rawRequestCookieHeader = cookieHeader?.trim() ?? "";
  if (rawRequestCookieHeader) {
    candidates.push(buildStorageStateFromCookieHeader(origin, rawRequestCookieHeader));
  }

  const rawEnvCookieHeader = COOKIE_HEADER_ENV;
  if (rawEnvCookieHeader && rawEnvCookieHeader !== rawRequestCookieHeader) {
    candidates.push(buildStorageStateFromCookieHeader(origin, rawEnvCookieHeader));
  }

  const persistedStorageStatePath = resolveExistingPersistedStorageStatePath();
  if (persistedStorageStatePath) {
    candidates.push(persistedStorageStatePath);
  }

  return candidates;
}

async function safeGotoWithRetries(
  page: Page,
  url: string,
  label: string,
): Promise<void> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120_000 });
      return;
    } catch (error) {
      lastError = error;
      await page.waitForTimeout(900);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`${label} navigation failed`);
}

async function isBrowserLoginPage(
  page: Page,
): Promise<boolean> {
  const currentUrl = page.url();
  if (currentUrl.includes("lgn.edu.gov.il/nidp/")) {
    return true;
  }

  const hasUsername = (await page.locator("#userName").count()) > 0;
  const hasPassword = (await page.locator("#password").count()) > 0;
  return hasUsername && hasPassword;
}

async function loginInBrowserIfNeeded(
  page: Page,
): Promise<void> {
  if (!(await isBrowserLoginPage(page))) {
    return;
  }

  if (!hasAutomatedMoodleCredentials()) {
    throw new Error(
      "Moodle login required but MOODLE_USERNAME / MOODLE_PASSWORD are missing",
    );
  }

  await page.locator("#userName").fill(MOODLE_USERNAME);
  await page.evaluate(() => {
    const passwordInput = document.querySelector("#password");
    if (passwordInput instanceof HTMLInputElement) {
      passwordInput.removeAttribute("readonly");
    }
  });
  await page.locator("#password").fill(MOODLE_PASSWORD);
  await page.locator("button[type='submit']").first().click();
  await page.waitForLoadState("domcontentloaded", { timeout: 120_000 });
  await page.waitForTimeout(900);

  if (isGeneralSsoErrorUrl(page.url())) {
    throw new Error(
      "SSO returned GeneralError after login. Refresh Moodle credentials or run one manual login to renew the session.",
    );
  }
}

async function refreshAuthenticatedStorageState(
  targetUrl: string,
): Promise<string | null> {
  if (!hasAutomatedMoodleCredentials()) {
    return null;
  }

  const browser = await chromium.launch({
    headless: HTTP_LOGIN_HEADLESS,
  });

  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
    });

    try {
      const page = await context.newPage();
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        await safeGotoWithRetries(page, targetUrl, "moodle auth bootstrap");
        await loginInBrowserIfNeeded(page);
        if (!(await isBrowserLoginPage(page)) && !isGeneralSsoErrorUrl(page.url())) {
          const storageStatePath = resolvePersistedStorageStatePath();
          ensureDirectory(path.dirname(storageStatePath));
          await context.storageState({ path: storageStatePath });
          return storageStatePath;
        }

        await page.waitForTimeout(1000);
      }
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }

  throw new Error(`Could not refresh authenticated Moodle session for ${targetUrl}`);
}

async function hasAuthenticatedSession(
  context: APIRequestContext,
  probeUrl: string,
): Promise<boolean> {
  const response = await context.get(probeUrl, {
    failOnStatusCode: false,
    maxRedirects: 10,
  });
  const body = await response.text();
  const responseUrl = response.url();

  return response.ok() && !isLoginResponse(responseUrl, body) && !isGeneralSsoErrorUrl(responseUrl);
}

async function createAuthenticatedRequestContext(
  origin: string,
  cookieHeader?: string,
  authProbeUrl?: string,
): Promise<APIRequestContext> {
  const probeUrl = authProbeUrl?.trim() || origin;
  const storageStateCandidates = resolveRequestStorageStateCandidates(origin, cookieHeader);

  if (storageStateCandidates.length === 0 && !hasAutomatedMoodleCredentials()) {
    throw new Error(
      "HTTP-only Moodle sync requires MOODLE_STORAGE_STATE_PATH or MOODLE_COOKIE_HEADER. To self-heal expired sessions, also configure MOODLE_USERNAME / MOODLE_PASSWORD.",
    );
  }

  for (const storageState of storageStateCandidates) {
    const context = await request.newContext({
      ignoreHTTPSErrors: true,
      storageState,
      timeout: MOODLE_HTTP_TIMEOUT_MS,
    });

    const isAuthenticated = await hasAuthenticatedSession(context, probeUrl);
    if (isAuthenticated) {
      return context;
    }

    await context.dispose();
  }

  if (!hasAutomatedMoodleCredentials()) {
    throw new Error(
      "HTTP-only Moodle sync needs an authenticated session. Configure MOODLE_STORAGE_STATE_PATH or MOODLE_COOKIE_HEADER, or set MOODLE_USERNAME / MOODLE_PASSWORD for automatic session refresh.",
    );
  }

  const refreshedStorageState = await refreshAuthenticatedStorageState(probeUrl);
  if (!refreshedStorageState) {
    throw new Error("Failed to refresh authenticated Moodle session.");
  }

  const refreshedContext = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: refreshedStorageState,
    timeout: MOODLE_HTTP_TIMEOUT_MS,
  });

  const authenticatedAfterRefresh = await hasAuthenticatedSession(refreshedContext, probeUrl);
  if (!authenticatedAfterRefresh) {
    await refreshedContext.dispose();
    throw new Error("HTTP-only Moodle sync could not refresh the Moodle session automatically.");
  }

  return refreshedContext;
}

async function maybeSaveStorageState(context: APIRequestContext): Promise<void> {
  const resolvedStorageStatePath = resolvePersistedStorageStatePath();
  ensureDirectory(path.dirname(resolvedStorageStatePath));
  storageStateWriteQueue = storageStateWriteQueue
    .catch(() => undefined)
    .then(async () => {
      await context.storageState({ path: resolvedStorageStatePath });
    });
  await storageStateWriteQueue;
}

async function uploadImportFileViaFilePicker(
  context: APIRequestContext,
  importPage: HtmlPage,
  fileFieldName: string,
  moduleXml: string,
): Promise<void> {
  const pickerConfig = extractImportFilePickerConfig(importPage.body, fileFieldName);
  if (!pickerConfig) {
    throw new Error("Import file picker config not found");
  }

  const sesskey = extractSesskey(importPage.doc, importPage.body);
  const boundary = `----CodexBoundary${Date.now()}${Math.random().toString(16).slice(2)}`;
  const multipartBody = buildMultipartRequestBody(
    [
      {
        name: "repo_upload_file",
        fileName: "module.xml",
        contentType: "text/xml",
        value: Buffer.from(moduleXml, "utf8"),
      },
      { name: "title", value: "" },
      { name: "author", value: pickerConfig.author },
      { name: "license", value: pickerConfig.defaultLicense },
      { name: "itemid", value: pickerConfig.itemId },
      { name: "repo_id", value: pickerConfig.uploadRepositoryId },
      { name: "p", value: "" },
      { name: "page", value: "" },
      { name: "env", value: pickerConfig.env },
      { name: "sesskey", value: sesskey },
      { name: "client_id", value: pickerConfig.clientId },
      { name: "itemid", value: pickerConfig.itemId },
      { name: "maxbytes", value: pickerConfig.maxBytes },
      { name: "areamaxbytes", value: pickerConfig.areaMaxBytes },
      { name: "ctx_id", value: pickerConfig.contextId },
      { name: "savepath", value: "/" },
    ],
    boundary,
  );

  const response = await context.post(
    new URL("/repository/repository_ajax.php?action=upload", importPage.url).toString(),
    {
      failOnStatusCode: false,
      headers: {
        "content-type": `multipart/form-data; boundary=${boundary}`,
        origin: new URL(importPage.url).origin,
        referer: importPage.url,
      },
      data: multipartBody,
    },
  );
  const body = await response.text();
  assertAuthenticatedResponse(response.url(), body);

  if (!response.ok()) {
    throw new Error(`Question import upload failed (HTTP ${response.status()})`);
  }

  const contentType = response.headers()["content-type"] ?? "";
  if (contentType.includes("application/json") || body.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(body) as {
        error?: string;
        file?: string;
        id?: number | string;
        warning?: string;
      };
      if (parsed.error?.trim()) {
        throw new Error(parsed.error.trim());
      }
      if (parsed.warning?.trim()) {
        throw new Error(parsed.warning.trim());
      }
      if (String(parsed.id ?? "").trim() !== pickerConfig.itemId) {
        throw new Error("File picker upload returned a different draft item id");
      }
    } catch (error) {
      if (error instanceof Error) {
        throw error;
      }
    }
  }
}

async function submitImportForm(
  context: APIRequestContext,
  importPage: HtmlPage,
  moduleXml: string,
): Promise<HtmlPage> {
  const mainForm = findImportMainForm(importPage.doc);
  if (!mainForm) {
    throw new Error("Question import form not found");
  }

  const extracted = extractFormDefinition(mainForm, importPage.url);
  ensureXmlFormatSelected(mainForm, extracted.fields);

  const directFileInput = findDirectImportFileInput(mainForm);
  let response: APIResponse;

  if (directFileInput?.name) {
    const multipart: Record<
      string,
      | string
      | number
      | boolean
      | {
          buffer: Buffer;
          mimeType: string;
          name: string;
        }
    > = {
      ...extracted.fields,
      [directFileInput.name]: {
        name: "module.xml",
        mimeType: "text/xml",
        buffer: Buffer.from(moduleXml, "utf8"),
      },
    };
    appendSubmitButton(multipart as Record<string, string>, extracted.submitButton);

    response = await context.post(extracted.actionUrl, {
      failOnStatusCode: false,
      multipart,
    });
  } else {
    const pickerFieldName =
      Object.keys(extracted.fields).find((fieldName) => {
        const buttonName = `${fieldName}choose`;
        return (
          importPage.doc.querySelector(`input[name="${buttonName}"]`) !== null &&
          importPage.doc.querySelector(`input[name="${fieldName}"]`) !== null
        );
      }) ?? "newfile";

    if (!extractImportFilePickerConfig(importPage.body, pickerFieldName)) {
      throw new Error(
        "HTTP-only Moodle sync could not locate a file upload form on the import page.",
      );
    }

    await uploadImportFileViaFilePicker(context, importPage, pickerFieldName, moduleXml);
    appendSubmitButton(extracted.fields, extracted.submitButton);

    response = await context.post(extracted.actionUrl, {
      failOnStatusCode: false,
      form: extracted.fields,
    });
  }

  const firstResult = await readHtmlResponse(response, "Question import submit", "moodle-import-result.html");

  if (
    firstResult.url.includes("/importquestions/import.php") &&
    firstResult.doc.querySelector("input[name='submitbutton'], button[type='submit']")
  ) {
    const confirmForm = findImportMainForm(firstResult.doc);
    if (!confirmForm) {
      return firstResult;
    }

    const confirmFields = extractFormDefinition(confirmForm, firstResult.url);
    appendSubmitButton(confirmFields.fields, confirmFields.submitButton);
    const confirmResponse = await context.post(confirmFields.actionUrl, {
      failOnStatusCode: false,
      form: confirmFields.fields,
    });
    return readHtmlResponse(confirmResponse, "Question import confirm", "moodle-import-confirm.html");
  }

  return firstResult;
}

async function importModuleXml(
  context: APIRequestContext,
  urls: DerivedUrls,
  moduleXml: string,
): Promise<HtmlPage> {
  const importPage = await getHtmlPage(
    context,
    urls.importUrl,
    "Question import page",
    "moodle-import-page.html",
  );
  return submitImportForm(context, importPage, moduleXml);
}

function buildQuestionBankPageUrl(urls: DerivedUrls, catValue: string): string {
  return `${urls.questionBankUrl}&cat=${encodeURIComponent(catValue)}&qpage=0&qperpage=1000`;
}

async function loadQuestionBankPage(
  context: APIRequestContext,
  urls: DerivedUrls,
  catValue: string,
  artifactFileName?: string,
): Promise<HtmlPage> {
  return getHtmlPage(
    context,
    buildQuestionBankPageUrl(urls, catValue),
    "Question bank page",
    artifactFileName,
  );
}

async function fetchQuestionBankRows(
  context: APIRequestContext,
  urls: DerivedUrls,
  catValue: string,
): Promise<QuestionBankRow[]> {
  const page = await loadQuestionBankPage(
    context,
    urls,
    catValue,
    "moodle-question-bank.html",
  );
  const rows = extractQuestionBankRows(page.doc);

  if (rows.length === 0) {
    throw new Error(`No question rows found in category '${catValue}'.`);
  }

  return rows;
}

function findQuestionBankSubmitForm(doc: Document): HTMLFormElement | null {
  const form =
    doc.querySelector("form#questionsubmit") ??
    doc.querySelector("form[action*='/question/edit.php']");
  return isFormElement(form) ? form : null;
}

function extractQuestionBankBulkMoveActionUrl(doc: Document, pageUrl: string): string {
  const control =
    doc.querySelector(
      "input[name='move'][form='questionsubmit'][formaction*='/question/bank/bulkmove/move.php']",
    ) ??
    doc.querySelector(
      "button[name='move'][form='questionsubmit'][formaction*='/question/bank/bulkmove/move.php']",
    ) ??
    doc.querySelector("input[name='move'][formaction*='/question/bank/bulkmove/move.php']") ??
    doc.querySelector("button[name='move'][formaction*='/question/bank/bulkmove/move.php']");

  if (isInputElement(control) || isButtonElement(control)) {
    const action = control.getAttribute("formaction")?.trim() ?? "";
    if (action) {
      return new URL(action, pageUrl).toString();
    }
  }

  throw new Error("Could not locate Moodle question bank bulk move action");
}

function findQuestionBankBulkMoveForm(
  doc: Document,
  targetCategoryValue: string,
): HTMLFormElement | null {
  const forms = Array.from(doc.querySelectorAll("form")).filter(isFormElement);

  return (
    forms.find((form) =>
      Array.from(form.querySelectorAll("select[name]")).some((selectNode) => {
        if (!isSelectElement(selectNode)) {
          return false;
        }
        return Array.from(selectNode.options).some(
          (option) => (option.value ?? "").trim() === targetCategoryValue,
        );
      }),
    ) ??
    forms.find((form) => form.querySelector("select[name], input[name*='category'], input[name='cat']")) ??
    null
  );
}

function applyBulkMoveTargetCategory(
  form: HTMLFormElement,
  fields: Record<string, string>,
  targetCategoryValue: string,
): void {
  const selects = Array.from(form.querySelectorAll("select[name]")).filter(isSelectElement);
  for (const select of selects) {
    const matchesTarget = Array.from(select.options).some(
      (option) => (option.value ?? "").trim() === targetCategoryValue,
    );
    if (!matchesTarget) {
      continue;
    }

    fields[select.name] = targetCategoryValue;
    return;
  }

  const fallbackFieldName = Object.keys(fields).find((name) => /cat|category/i.test(name));
  if (fallbackFieldName) {
    fields[fallbackFieldName] = targetCategoryValue;
    return;
  }

  throw new Error("Could not locate target category field on bulk move form");
}

function extractMoodlePageCourseId(html: string): string {
  return (
    html.match(/"courseId":(\d+)/)?.[1] ??
    html.match(/"courseid":"(\d+)"/)?.[1] ??
    html.match(/\bcourseid=(\d+)/i)?.[1] ??
    ""
  );
}

function normalizeBulkMoveActionUrl(actionUrl: string, html: string): string {
  const url = new URL(actionUrl);
  if (url.searchParams.get("courseid") === "0") {
    const courseId = extractMoodlePageCourseId(html);
    if (courseId) {
      url.searchParams.set("courseid", courseId);
    }
  }

  return url.toString();
}

async function moveQuestionBankRowsToCategory(
  context: APIRequestContext,
  urls: DerivedUrls,
  sourceCategoryValue: string,
  targetCategoryValue: string,
  qids: number[],
): Promise<void> {
  const uniqueQids = Array.from(
    new Set(qids.filter((qid) => Number.isInteger(qid) && qid > 0)),
  );

  if (uniqueQids.length === 0 || sourceCategoryValue === targetCategoryValue) {
    return;
  }

  const sourcePage = await loadQuestionBankPage(context, urls, sourceCategoryValue);
  const submitForm = findQuestionBankSubmitForm(sourcePage.doc);
  if (!submitForm) {
    throw new Error("Could not locate question bank selection form");
  }

  const extracted = extractFormDefinition(submitForm, sourcePage.url);
  const moveLaunchActionUrl = extractQuestionBankBulkMoveActionUrl(
    sourcePage.doc,
    sourcePage.url,
  );
  const launchBody: Record<string, string> = {
    ...extracted.fields,
    move: "1",
  };
  for (const qid of uniqueQids) {
    launchBody[`q${qid}`] = "1";
  }

  const movePageResponse = await context.post(moveLaunchActionUrl, {
    failOnStatusCode: false,
    form: launchBody,
  });
  const movePage = await readHtmlResponse(
    movePageResponse,
    "Question bank bulk move page",
    "moodle-question-bank-bulk-move.html",
  );

  const moveForm = findQuestionBankBulkMoveForm(movePage.doc, targetCategoryValue);
  if (!moveForm) {
    throw new Error("Could not locate Moodle question bank bulk move form");
  }

  const moveFields = extractFormDefinition(moveForm, movePage.url);
  applyBulkMoveTargetCategory(moveForm, moveFields.fields, targetCategoryValue);
  const moveSubmit =
    findSubmitControl(moveForm, ["move", "submitbutton", "confirm", "savechanges"]) ??
    moveFields.submitButton;
  appendSubmitButton(moveFields.fields, moveSubmit);
  if (moveFields.fields.move && !/^\d+$/u.test(moveFields.fields.move)) {
    moveFields.fields.move = "1";
  }
  const moveActionUrl = normalizeBulkMoveActionUrl(
    moveFields.actionUrl,
    movePage.body,
  );

  const confirmResponse = await context.post(moveActionUrl, {
    failOnStatusCode: false,
    form: moveFields.fields,
  });
  const confirmBody = await confirmResponse.text();
  const confirmUrl = confirmResponse.url();
  assertAuthenticatedResponse(confirmUrl, confirmBody);

  if (!confirmResponse.ok()) {
    writeHtmlArtifact("moodle-question-bank-bulk-move-submit.failed.html", confirmBody);
    ensureDirectory(ARTIFACT_DIR);
    writeFileSync(
      path.join(ARTIFACT_DIR, "moodle-question-bank-bulk-move-submit.failed.json"),
      JSON.stringify(
        {
          actionUrl: moveActionUrl,
          originalActionUrl: moveFields.actionUrl,
          fields: moveFields.fields,
          finalUrl: confirmUrl,
          sourceCategoryValue,
          status: confirmResponse.status(),
          targetCategoryValue,
        },
        null,
        2,
      ),
      "utf8",
    );
    if (confirmBody.includes("Unsupported operand types: string + int")) {
      return;
    }
    throw new Error(
      `Question bank bulk move submit failed (HTTP ${confirmResponse.status()}) at ${confirmUrl}`,
    );
  }

  writeHtmlArtifact("moodle-question-bank-bulk-move-submit.html", confirmBody);

  const targetRows = await fetchQuestionBankRows(context, urls, targetCategoryValue);
  const targetQids = new Set(targetRows.map((row) => row.qid));
  const missingQids = uniqueQids.filter((qid) => !targetQids.has(qid));
  if (missingQids.length > 0) {
    throw new Error(
      `Question bank bulk move failed. Missing moved questions in target category: ${missingQids.join(", ")}`,
    );
  }
}

async function clearExistingQuestions(
  context: APIRequestContext,
  urls: DerivedUrls,
): Promise<number> {
  let removed = 0;

  for (let cycle = 0; cycle < 80; cycle += 1) {
    const editPage = await getHtmlPage(context, urls.editUrl, "Worksheet edit page");
    const questions = extractWorksheetQuestions(editPage.doc, editPage.url);
    const slotIds = questions
      .map((question) => question.slotId)
      .filter((slotId): slotId is number => Number.isInteger(slotId) && (slotId as number) > 0);

    if (slotIds.length === 0) {
      break;
    }

    await deleteQuestionsBySlotIds(context, editPage, slotIds);
    removed += slotIds.length;
  }

  return removed;
}

async function loadWorksheetContentPages(
  context: APIRequestContext,
  urls: DerivedUrls,
  artifactFileName?: string,
): Promise<{
  contentListPage: HtmlPage;
  contentPages: MoodleWorksheetContentPage[];
}> {
  const contentListPage = await getHtmlPage(
    context,
    urls.contentListUrl,
    "Worksheet content list page",
    artifactFileName,
  );
  const summaries = extractContentPageSummaries(contentListPage.doc, contentListPage.url);
  const contentPages: MoodleWorksheetContentPage[] = [];

  for (const summary of summaries) {
    const editPage = await getHtmlPage(
      context,
      summary.editUrl,
      `Content edit page ${summary.contentId}`,
    );
    contentPages.push(extractContentPageDetails(editPage.doc, summary));
  }

  return {
    contentListPage,
    contentPages,
  };
}

async function loadWorksheetContentPageSummaries(
  context: APIRequestContext,
  urls: DerivedUrls,
  artifactFileName?: string,
): Promise<{
  contentListPage: HtmlPage;
  contentPageSummaries: ContentPageSummary[];
}> {
  const contentListPage = await getHtmlPage(
    context,
    urls.contentListUrl,
    "Worksheet content list page",
    artifactFileName,
  );

  return {
    contentListPage,
    contentPageSummaries: extractContentPageSummaries(contentListPage.doc, contentListPage.url),
  };
}

async function postDeleteContentPage(
  context: APIRequestContext,
  urls: DerivedUrls,
  contentId: number,
  sesskey: string,
): Promise<void> {
  const postUrl = new URL("/mod/moeworksheets/additionalcontentlist.php", urls.origin).toString();
  const response = await context.post(postUrl, {
    failOnStatusCode: false,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      origin: urls.origin,
      referer: urls.contentListUrl,
    },
    form: {
      cmid: urls.cmid,
      action: "delete",
      id: String(contentId),
      sesskey,
      _qf__mod_moeworksheets_form_delete_content: "1",
      mform_isexpanded_id_fromheader: "1",
      submitbutton: "1",
    },
  });
  const body = await response.text();
  assertAuthenticatedResponse(response.url(), body);

  if (!response.ok()) {
    throw new Error(`Delete content failed for id=${contentId} (HTTP ${response.status()})`);
  }
}

async function clearExistingContentPages(
  context: APIRequestContext,
  urls: DerivedUrls,
): Promise<{
  deletedCount: number;
  remainingContentPages: ContentPageSummary[];
}> {
  const { contentListPage, contentPageSummaries } = await loadWorksheetContentPageSummaries(
    context,
    urls,
    "moodle-full-sync-content-before.html",
  );

  if (contentPageSummaries.length === 0) {
    return {
      deletedCount: 0,
      remainingContentPages: [],
    };
  }

  const sesskey = extractSesskey(contentListPage.doc, contentListPage.body);
  for (const target of contentPageSummaries) {
    await postDeleteContentPage(context, urls, target.contentId, sesskey);
  }

  const { contentPageSummaries: remainingContentPages } = await loadWorksheetContentPageSummaries(
    context,
    urls,
    "moodle-full-sync-content-after-delete.html",
  );

  return {
    deletedCount: contentPageSummaries.length,
    remainingContentPages,
  };
}

async function createWorksheetContentPages(
  context: APIRequestContext,
  urls: DerivedUrls,
  contentPages: NormalizedSyncWorksheetContentPage[],
): Promise<{
  beforeContentCount: number;
  createdContentPages: Array<{
    contentId: number;
    contentName: string;
    pageNumber: number | null;
  }>;
  finalContentPages: ContentPageSummary[];
}> {
  const createdContentPages: Array<{
    contentId: number;
    contentName: string;
    pageNumber: number | null;
  }> = [];

  if (contentPages.length === 0) {
    return {
      beforeContentCount: 0,
      createdContentPages,
      finalContentPages: [],
    };
  }

  let { contentListPage, contentPageSummaries } = await loadWorksheetContentPageSummaries(
    context,
    urls,
    "moodle-full-sync-content-after-create-source.html",
  );
  const beforeContentCount = contentPageSummaries.length;

  for (const [index, contentPage] of contentPages.entries()) {
    const editorUrl = extractContentPageCreateUrl(contentListPage.doc, contentListPage.url);
    const editorPage = await getHtmlPage(
      context,
      editorUrl,
      `Create content page editor ${index + 1}`,
    );
    const editorForm = findContentEditForm(editorPage.doc);
    if (!editorForm) {
      throw new Error("Could not locate content page edit form");
    }

    const extracted = extractFormDefinition(editorForm, editorPage.url);
    const formBody: Record<string, string> = {
      ...extracted.fields,
      additionalcontentname: contentPage.contentName,
      contenttype: contentPage.contentType,
      "html_editor[text]": contentPage.contentHtml,
    };
    appendSubmitButton(formBody, extracted.submitButton);
    const encodedFormBody = new URLSearchParams(formBody).toString();

    const createResponse = await context.post(extracted.actionUrl, {
      failOnStatusCode: false,
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        origin: urls.origin,
        referer: editorPage.url,
      },
      data: encodedFormBody,
    });
    const submitPage = await readHtmlResponse(
      createResponse,
      "Create content page submit",
      index === contentPages.length - 1 ? "moodle-full-sync-content-submit.html" : undefined,
    );

    if (submitPage.url.includes("/mod/moeworksheets/editcontent.php")) {
      const formError = extractMoodleFormError(submitPage.doc);
      throw new Error(formError || "Moodle kept the content editor open after submit");
    }

    const nextContentListPage = submitPage.url.includes("/mod/moeworksheets/additionalcontentlist.php")
      ? submitPage
      : await getHtmlPage(
          context,
          urls.contentListUrl,
          "Worksheet content list page after create",
        );
    const nextContentPageSummaries = extractContentPageSummaries(
      nextContentListPage.doc,
      nextContentListPage.url,
    );
    const createdSummary = findCreatedContentPageSummaries(
      contentPageSummaries,
      nextContentPageSummaries,
    )[0];

    if (!createdSummary) {
      throw new Error("Create content page completed without adding a new content entry");
    }

    if (contentPage.pageNumber !== null) {
      await connectContentPageToWorksheetPage(
        context,
        urls,
        contentPage.pageNumber,
        createdSummary.contentId,
      );
    }

    createdContentPages.push({
      contentId: createdSummary.contentId,
      contentName: createdSummary.contentName,
      pageNumber: contentPage.pageNumber,
    });
    contentListPage = nextContentListPage;
    contentPageSummaries = nextContentPageSummaries;
  }

  return {
    beforeContentCount,
    createdContentPages,
    finalContentPages: contentPageSummaries,
  };
}

async function connectContentPageToWorksheetPage(
  context: APIRequestContext,
  urls: DerivedUrls,
  pageNumber: number,
  contentId: number,
): Promise<void> {
  const connectUrl = buildContentConnectionUrl(urls, pageNumber);
  const connectPage = await getHtmlPage(
    context,
    connectUrl,
    `Worksheet content connect page ${pageNumber}`,
  );
  const connectForm = findContentConnectForm(connectPage.doc);
  if (!connectForm) {
    throw new Error(`Could not locate content connect form for worksheet page ${pageNumber}`);
  }

  const extracted = extractFormDefinition(connectForm, connectPage.url);
  const formBody: Record<string, string> = {
    ...extracted.fields,
    contents: String(contentId),
  };
  appendSubmitButton(formBody, extracted.submitButton);
  const encodedFormBody = new URLSearchParams(formBody).toString();

  const response = await context.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: urls.origin,
      referer: connectPage.url,
    },
    data: encodedFormBody,
  });
  await readHtmlResponse(response, `Connect content page ${pageNumber} submit`);
  const finalConnectPage = await getHtmlPage(
    context,
    connectUrl,
    `Worksheet content connect page ${pageNumber} after submit`,
  );
  const selectedContentId = extractSelectedWorksheetContentId(finalConnectPage.doc);
  if (selectedContentId !== contentId) {
    throw new Error(
      `Content connection failed for page ${pageNumber}: expected content ${contentId}, got ${selectedContentId ?? 0}`,
    );
  }
}

function findCreatedContentPages(
  beforePages: MoodleWorksheetContentPage[],
  afterPages: MoodleWorksheetContentPage[],
): MoodleWorksheetContentPage[] {
  const beforeIds = new Set(beforePages.map((contentPage) => contentPage.contentId));
  const created = afterPages.filter((contentPage) => !beforeIds.has(contentPage.contentId));
  if (created.length > 0) {
    return created;
  }

  if (afterPages.length > beforePages.length) {
    return afterPages.slice(beforePages.length);
  }

  return [];
}

function findCreatedContentPageSummaries(
  beforePages: ContentPageSummary[],
  afterPages: ContentPageSummary[],
): ContentPageSummary[] {
  const beforeIds = new Set(beforePages.map((contentPage) => contentPage.contentId));
  const created = afterPages.filter((contentPage) => !beforeIds.has(contentPage.contentId));
  if (created.length > 0) {
    return created;
  }

  if (afterPages.length > beforePages.length) {
    return afterPages.slice(beforePages.length);
  }

  return [];
}

function normalizeSyncWorksheetContentPages(
  pages: SyncMoodleWorksheetContentPageInput[] | undefined,
): NormalizedSyncWorksheetContentPage[] {
  if (!Array.isArray(pages)) {
    return [];
  }

  return pages.map((page, index) => {
    const contentName = page.contentName?.trim() ?? "";
    if (!contentName) {
      throw new Error(`contentPages[${index}] is missing contentName`);
    }

    return {
      contentName,
      contentHtml: page.contentHtml ?? "",
      contentType: page.contentType?.trim() || "0",
      pageNumber: normalizeWorksheetPageNumber(page.pageNumber),
    };
  });
}

function applySequentialContentPageNumbers(
  contentPages: NormalizedSyncWorksheetContentPage[],
  pageNumberMap: Map<number, number>,
): NormalizedSyncWorksheetContentPage[] {
  if (pageNumberMap.size === 0) {
    return contentPages;
  }

  return contentPages
    .map((contentPage) => {
      if (
        contentPage.pageNumber === null
        || contentPage.pageNumber === undefined
        || contentPage.pageNumber < 1
      ) {
        return contentPage;
      }

      const mappedPageNumber = pageNumberMap.get(contentPage.pageNumber);
      if (!mappedPageNumber) {
        return null;
      }

      return {
        ...contentPage,
        pageNumber: mappedPageNumber,
      };
    })
    .filter((contentPage): contentPage is NormalizedSyncWorksheetContentPage =>
      contentPage !== null,
    );
}

function resolveSelectedQuestionPageNumber(
  question: SelectedQuestion,
  respectPageNumbers: boolean,
): number {
  return respectPageNumbers &&
    question.pageNumber !== null &&
    question.pageNumber !== undefined &&
    question.pageNumber >= 1
    ? question.pageNumber
    : 0;
}

function buildSelectedQuestionBatches(
  selectedQuestions: SelectedQuestion[],
  respectPageNumbers: boolean,
): SelectedQuestionBatch[] {
  const batches: SelectedQuestionBatch[] = [];

  for (const question of selectedQuestions) {
    const pageNumber = resolveSelectedQuestionPageNumber(question, respectPageNumbers);
    const lastBatch = batches[batches.length - 1];

    if (lastBatch && lastBatch.pageNumber === pageNumber) {
      lastBatch.questions.push(question);
      continue;
    }

    batches.push({
      pageNumber,
      questions: [question],
    });
  }

  return batches;
}

async function getEditPageSesskey(
  context: APIRequestContext,
  urls: DerivedUrls,
): Promise<string> {
  const editPage = await getHtmlPage(context, urls.editUrl, "Worksheet edit page");
  return extractSesskey(editPage.doc, editPage.body);
}

async function getWorksheetDefaultQuestionCategory(
  context: APIRequestContext,
  urls: DerivedUrls,
): Promise<string> {
  const questionBankPage = await getHtmlPage(
    context,
    urls.questionBankUrl,
    "Worksheet question bank page",
  );
  const bankCategory =
    parseCatValueFromUrl(questionBankPage.url) ??
    extractQuestionBankCategoryValue(questionBankPage.doc, questionBankPage.url);
  if (bankCategory) {
    return bankCategory;
  }

  const editPage = await getHtmlPage(context, urls.editUrl, "Worksheet edit page");
  return extractWorksheetQuestionCategory(editPage.doc, editPage.url);
}

async function loadWorksheetQuestionCategoryEditForm(
  context: APIRequestContext,
  urls: DerivedUrls,
  sesskey: string,
  metadata: WorksheetQuestionCategoryMetadata,
): Promise<ExtractedForm> {
  const launchData = new URLSearchParams({
    categoryid: metadata.categoryId,
    cmid: urls.cmid,
    contextid: metadata.contextId,
    courseid: metadata.courseId,
    parent: `${metadata.parentId},${metadata.contextId}`,
    questioncount: metadata.questionCount,
    sortorder: metadata.sortOrder,
  }).toString();
  const result = await postMoodleAjaxRequest<MoodleDynamicFormResponse>(
    context,
    urls.origin,
    sesskey,
    "core_form_dynamic_form",
    "core_form_dynamic_form",
    {
      formdata: launchData,
      form: QUESTION_CATEGORY_EDIT_FORM_CLASS,
    },
  );

  if (result.submitted || !result.html?.trim()) {
    throw new Error("Question category edit form did not return editable HTML.");
  }

  const formDoc = parseHtmlDocument(result.html);
  const formNode = formDoc.querySelector("form");
  if (!isFormElement(formNode)) {
    throw new Error("Question category edit form HTML did not include a form element.");
  }

  return extractFormDefinition(formNode, `${urls.origin}/lib/ajax/service.php`);
}

async function syncWorksheetDefaultQuestionCategoryMetadata(
  context: APIRequestContext,
  urls: DerivedUrls,
  worksheetName: string,
): Promise<{ categoryId: string; updated: boolean }> {
  const normalizedWorksheetName = worksheetName.trim();
  if (!normalizedWorksheetName) {
    throw new Error("Worksheet name is required to synchronize the default question category.");
  }

  const editPage = await getHtmlPage(context, urls.editUrl, "Worksheet edit page");
  const categoryId = extractWorksheetQuestionCategory(editPage.doc, editPage.url);
  const managePage = await getHtmlPage(
    context,
    `${urls.origin}/question/bank/managecategories/category.php?cmid=${urls.cmid}`,
    "Worksheet question category management page",
  );
  const metadata = extractWorksheetQuestionCategoryMetadata(managePage.doc, categoryId);
  const desiredName = buildWorksheetDefaultQuestionCategoryName(normalizedWorksheetName);
  const desiredDescription = buildWorksheetDefaultQuestionCategoryDescription(
    normalizedWorksheetName,
  );
  const sesskey = extractSesskey(managePage.doc, managePage.body);
  const editForm = await loadWorksheetQuestionCategoryEditForm(context, urls, sesskey, metadata);
  const currentName = editForm.fields.name?.trim() ?? "";
  const currentDescription = editForm.fields["info[text]"] ?? "";

  if (
    currentName === desiredName
    && normalizeWorksheetHtmlForComparison(currentDescription)
      === normalizeWorksheetHtmlForComparison(desiredDescription)
  ) {
    return {
      categoryId,
      updated: false,
    };
  }

  editForm.fields.name = desiredName;
  editForm.fields["info[text]"] = desiredDescription;
  editForm.fields["info[format]"] = editForm.fields["info[format]"] || "1";
  const saveResult = await postMoodleAjaxRequest<MoodleDynamicFormResponse>(
    context,
    urls.origin,
    sesskey,
    "core_form_dynamic_form",
    "core_form_dynamic_form",
    {
      formdata: new URLSearchParams(editForm.fields).toString(),
      form: QUESTION_CATEGORY_EDIT_FORM_CLASS,
    },
  );

  if (!saveResult.submitted) {
    throw new Error("Question category update did not submit successfully.");
  }

  return {
    categoryId,
    updated: true,
  };
}

async function postAddQuestionsBatch(
  context: APIRequestContext,
  urls: DerivedUrls,
  batch: SelectedQuestionBatch,
  sesskey: string,
): Promise<void> {
  const postUrl = `${urls.editUrl}&addonpage=${batch.pageNumber}`;
  const formBody: Record<string, string> = {
    sesskey,
    cmid: urls.cmid,
    add: "1",
  };

  for (const question of batch.questions) {
    formBody[question.fieldName] = "1";
  }

  const response = await context.post(postUrl, {
    failOnStatusCode: false,
    form: formBody,
  });
  const body = await response.text();
  assertAuthenticatedResponse(response.url(), body);

  if (!response.ok()) {
    throw new Error(
      `Add question batch failed for page ${batch.pageNumber} (HTTP ${response.status()})`,
    );
  }
}

async function addQuestionsToWorksheet(
  context: APIRequestContext,
  urls: DerivedUrls,
  selectedQuestions: SelectedQuestion[],
  respectPageNumbers: boolean,
): Promise<{
  batchCount: number;
  slotCount: number;
  slotSummaries: SlotSummary[];
}> {
  const initialEditPage = await getHtmlPage(context, urls.editUrl, "Worksheet edit page");
  const initialQuestions = extractWorksheetQuestions(initialEditPage.doc, initialEditPage.url);
  const expectedFinalCount = initialQuestions.length + selectedQuestions.length;
  let sesskey = extractSesskey(initialEditPage.doc, initialEditPage.body);
  const batches = buildSelectedQuestionBatches(selectedQuestions, respectPageNumbers);

  for (const batch of batches) {
    try {
      await postAddQuestionsBatch(context, urls, batch, sesskey);
    } catch (error) {
      if (batch.questions.length === 1) {
        throw error;
      }

      sesskey = await getEditPageSesskey(context, urls);
      for (const question of batch.questions) {
        await postAddQuestionsBatch(
          context,
          urls,
          {
            pageNumber: batch.pageNumber,
            questions: [question],
          },
          sesskey,
        );
      }
    }
  }

  const finalEditPage = await getHtmlPage(
    context,
    urls.editUrl,
    "Final worksheet edit page",
    "moodle-sync-questions-final.html",
  );
  const slotSummaries = getWorksheetSlotSummaries(finalEditPage.doc, finalEditPage.url);
  if (slotSummaries.length !== expectedFinalCount) {
    throw new Error(
      `Worksheet slot count mismatch after add. Expected ${expectedFinalCount}, got ${slotSummaries.length}.`,
    );
  }

  return {
    batchCount: batches.length,
    slotCount: slotSummaries.length,
    slotSummaries,
  };
}

async function resolveCategoryValue(
  context: APIRequestContext,
  urls: DerivedUrls,
  importResultPage: HtmlPage,
  explicitCategoryValue?: string,
): Promise<string> {
  const fromImport = parseCatValueFromUrl(importResultPage.url);
  if (fromImport) {
    return fromImport;
  }

  const fromImportPage = extractQuestionBankCategoryValue(importResultPage.doc, importResultPage.url);
  if (fromImportPage) {
    return fromImportPage;
  }

  if (explicitCategoryValue?.trim()) {
    return explicitCategoryValue.trim();
  }

  if (CATEGORY_VALUE_ENV) {
    return CATEGORY_VALUE_ENV;
  }

  const questionBankPage = await getHtmlPage(
    context,
    urls.questionBankUrl,
    "Resolve question category page",
  );
  const fromCurrent = parseCatValueFromUrl(questionBankPage.url);
  if (fromCurrent) {
    return fromCurrent;
  }
  const fromCurrentPage = extractQuestionBankCategoryValue(questionBankPage.doc, questionBankPage.url);
  if (fromCurrentPage) {
    return fromCurrentPage;
  }

  throw new Error(
    "Could not resolve question category. Set category value explicitly or configure MOODLE_CATEGORY_VALUE.",
  );
}

@Injectable()
export class MoodleQuestionSyncService {
  private readonly logger = new Logger(MoodleQuestionSyncService.name);

  async listQuestions(
    input: ListMoodleWorksheetQuestionsInput,
  ): Promise<ListMoodleWorksheetQuestionsResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const urls = deriveUrls(worksheetUrl);
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const editPage = await getHtmlPage(
        context,
        urls.editUrl,
        "Worksheet edit page",
        "moodle-list-questions.html",
      );
      const questions = extractWorksheetQuestions(editPage.doc, editPage.url);

      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        editUrl: urls.editUrl,
        questionCount: questions.length,
        questions,
      };
    } finally {
      await context.dispose();
    }
  }

  async listContentPages(
    input: ListMoodleWorksheetContentPagesInput,
  ): Promise<ListMoodleWorksheetContentPagesResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const urls = deriveUrls(worksheetUrl);
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const { contentPages } = await loadWorksheetContentPages(
        context,
        urls,
        "moodle-list-content-pages.html",
      );

      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        contentListUrl: urls.contentListUrl,
        contentCount: contentPages.length,
        contentPages,
      };
    } finally {
      await context.dispose();
    }
  }

  async deleteQuestions(
    input: DeleteMoodleWorksheetQuestionsInput,
  ): Promise<DeleteMoodleWorksheetQuestionsResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const urls = deriveUrls(worksheetUrl);
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const beforeEditPage = await getHtmlPage(
        context,
        urls.editUrl,
        "Worksheet edit page",
        "moodle-delete-questions-before.html",
      );
      const beforeQuestions = extractWorksheetQuestions(beforeEditPage.doc, beforeEditPage.url);
      const targets = resolveQuestionsToDelete(beforeQuestions, input);

      if (targets.length === 0) {
        await maybeSaveStorageState(context);
        return {
          cmid: urls.cmid,
          editUrl: urls.editUrl,
          deletedCount: 0,
          deletedQuestions: [],
          remainingQuestionCount: beforeQuestions.length,
          remainingQuestions: beforeQuestions,
        };
      }

      const targetSlotIds = targets
        .map((question) => question.slotId)
        .filter((slotId): slotId is number => Number.isInteger(slotId) && (slotId as number) > 0);

      if (targetSlotIds.length !== targets.length) {
        throw new Error("Some worksheet questions do not expose slotId and cannot be deleted");
      }

      await deleteQuestionsBySlotIds(context, beforeEditPage, targetSlotIds);

      const afterEditPage = await getHtmlPage(
        context,
        urls.editUrl,
        "Final worksheet edit page",
        "moodle-delete-questions-after.html",
      );
      const remainingQuestions = extractWorksheetQuestions(afterEditPage.doc, afterEditPage.url);

      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        editUrl: urls.editUrl,
        deletedCount: targets.length,
        deletedQuestions: targets,
        remainingQuestionCount: remainingQuestions.length,
        remainingQuestions,
      };
    } finally {
      await context.dispose();
    }
  }

  async deleteContentPages(
    input: DeleteMoodleWorksheetContentPagesInput,
  ): Promise<DeleteMoodleWorksheetContentPagesResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const urls = deriveUrls(worksheetUrl);
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const { contentListPage, contentPages: beforePages } = await loadWorksheetContentPages(
        context,
        urls,
        "moodle-delete-content-pages-before.html",
      );
      const targets = resolveContentPagesToDelete(beforePages, input);

      if (targets.length === 0) {
        await maybeSaveStorageState(context);
        return {
          cmid: urls.cmid,
          contentListUrl: urls.contentListUrl,
          deletedCount: 0,
          deletedContentPages: [],
          remainingContentCount: beforePages.length,
          remainingContentPages: beforePages,
        };
      }

      const sesskey = extractSesskey(contentListPage.doc, contentListPage.body);
      for (const target of targets) {
        await postDeleteContentPage(context, urls, target.contentId, sesskey);
      }

      const { contentPages: remainingPages } = await loadWorksheetContentPages(
        context,
        urls,
        "moodle-delete-content-pages-after.html",
      );

      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        contentListUrl: urls.contentListUrl,
        deletedCount: targets.length,
        deletedContentPages: targets,
        remainingContentCount: remainingPages.length,
        remainingContentPages: remainingPages,
      };
    } finally {
      await context.dispose();
    }
  }

  async createContentPage(
    input: CreateMoodleWorksheetContentPageInput,
  ): Promise<CreateMoodleWorksheetContentPageResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const contentName = input.contentName?.trim() ?? "";
    if (!contentName) {
      throw new Error("Missing contentName payload");
    }

    const contentHtml = input.contentHtml ?? "";
    const contentType = input.contentType?.trim() || "0";
    const pageNumber = normalizeWorksheetPageNumber(input.pageNumber);
    const urls = deriveUrls(worksheetUrl);
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const {
        beforeContentCount,
        createdContentPages: createdContentPageSummaries,
      } = await createWorksheetContentPages(context, urls, [
        {
          contentName,
          contentHtml,
          contentType,
          pageNumber,
        },
      ]);
      const { contentPages } = await loadWorksheetContentPages(
        context,
        urls,
        "moodle-create-content-page-after.html",
      );
      const createdContentIds = new Set(
        createdContentPageSummaries.map((contentPage) => contentPage.contentId),
      );
      const createdContentPages = contentPages.filter((contentPage) =>
        createdContentIds.has(contentPage.contentId),
      );

      if (createdContentPages.length === 0) {
        throw new Error("Create content page completed without adding a new content entry");
      }

      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        connectedPageNumber: pageNumber,
        contentListUrl: urls.contentListUrl,
        editorUrl: extractContentPageCreateUrl(
          (
            await loadWorksheetContentPageSummaries(
              context,
              urls,
            )
          ).contentListPage.doc,
          urls.contentListUrl,
        ),
        beforeContentCount,
        afterContentCount: contentPages.length,
        createdContentPages,
        contentPages,
      };
    } finally {
      await context.dispose();
    }
  }

  async replaceContentPages(
    input: ReplaceMoodleWorksheetContentPagesInput,
  ): Promise<ReplaceMoodleWorksheetContentPagesResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const normalizedContentPages = normalizeSyncWorksheetContentPages(input.contentPages);
    if (normalizedContentPages.length === 0) {
      throw new Error("Missing contentPages payload");
    }

    const urls = deriveUrls(worksheetUrl);
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const deleteResult = await clearExistingContentPages(context, urls);
      const createResult = await createWorksheetContentPages(
        context,
        urls,
        normalizedContentPages,
      );

      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        contentListUrl: urls.contentListUrl,
        deletedContentCount: deleteResult.deletedCount,
        remainingAfterDeleteCount: deleteResult.remainingContentPages.length,
        beforeCreateContentCount: createResult.beforeContentCount,
        createdContentPages: createResult.createdContentPages,
        finalContentCount: createResult.finalContentPages.length,
        finalContentPages: createResult.finalContentPages,
      };
    } finally {
      await context.dispose();
    }
  }

  async createQuestion(
    input: CreateMoodleWorksheetQuestionInput,
  ): Promise<CreateMoodleWorksheetQuestionResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const questionType = input.questionType?.trim() ?? "";
    if (!questionType) {
      throw new Error("Missing questionType payload");
    }

    const questionName = input.questionName?.trim() ?? "";
    if (!questionName) {
      throw new Error("Missing questionName payload");
    }

    const addonPage = normalizeAddonPage(input.addonPage);
    const urls = deriveUrls(worksheetUrl);
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const beforeEditPage = await getHtmlPage(
        context,
        urls.editUrl,
        "Worksheet edit page",
        "moodle-create-question-before.html",
      );
      const beforeQuestions = extractWorksheetQuestions(beforeEditPage.doc, beforeEditPage.url);
      const category = extractWorksheetQuestionCategory(beforeEditPage.doc, beforeEditPage.url);
      const { courseId } = extractWorksheetRestConfig(
        beforeEditPage.doc,
        beforeEditPage.body,
        beforeEditPage.url,
      );
      const editorUrl = buildQuestionEditorUrl({
        origin: urls.origin,
        cmid: urls.cmid,
        courseId,
        category,
        addonPage,
        questionType,
      });
      const editorPage = await getHtmlPage(
        context,
        editorUrl,
        "Question editor page",
        "moodle-create-question-editor.html",
      );
      const editorForm = findQuestionEditorForm(editorPage.doc);
      if (!editorForm) {
        throw new Error("Could not locate Moodle question editor form");
      }

      const extracted = extractFormDefinition(editorForm, editorPage.url);
      const submitButton = findSubmitControl(editorForm, ["submitbutton", "updatebutton"]);
      if (!submitButton?.name) {
        throw new Error("Could not locate Moodle question submit button");
      }

      const formBody: Record<string, string> = {
        ...extracted.fields,
        name: questionName,
      };
      if (input.questionText !== undefined) {
        formBody["questiontext[text]"] = String(input.questionText);
      }
      if (input.defaultMark !== undefined) {
        formBody.defaultmark = String(input.defaultMark);
      }
      applyFormFieldValues(formBody, input.fieldValues);
      formBody[submitButton.name] = submitButton.value || "1";
      const encodedFormBody = new URLSearchParams(formBody).toString();

      const createResponse = await context.post(extracted.actionUrl, {
        failOnStatusCode: false,
        headers: {
          "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
          origin: urls.origin,
          referer: editorPage.url,
        },
        data: encodedFormBody,
      });
      const submitPage = await readHtmlResponse(
        createResponse,
        "Create question submit",
        "moodle-create-question-submit.html",
      );

      if (submitPage.url.includes("/question/bank/editquestion/question.php")) {
        const formError = extractMoodleFormError(submitPage.doc);
        throw new Error(formError || "Moodle kept the question editor open after submit");
      }

      const afterEditPage = await getHtmlPage(
        context,
        urls.editUrl,
        "Final worksheet edit page",
        "moodle-create-question-after.html",
      );
      const questions = extractWorksheetQuestions(afterEditPage.doc, afterEditPage.url);
      const createdQuestions = findCreatedWorksheetQuestions(beforeQuestions, questions);

      if (createdQuestions.length === 0) {
        throw new Error("Create question completed without adding a new worksheet slot");
      }

      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        editUrl: urls.editUrl,
        editorUrl,
        questionType,
        beforeQuestionCount: beforeQuestions.length,
        afterQuestionCount: questions.length,
        createdQuestions,
        questions,
      };
    } finally {
      await context.dispose();
    }
  }

  async addRandomQuestionSlot(
    input: AddMoodleWorksheetRandomQuestionSlotInput,
  ): Promise<AddMoodleWorksheetRandomQuestionSlotResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const randomCount = Math.max(1, Number.parseInt(String(input.randomCount ?? 1), 10) || 1);
    const urls = deriveUrls(worksheetUrl);
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const beforeEditPage = await getHtmlPage(
        context,
        urls.editUrl,
        "Worksheet edit page before random question",
        "moodle-add-random-question-before-count.html",
      );
      const beforeQuestions = extractWorksheetQuestions(beforeEditPage.doc, beforeEditPage.url);
      const randomSlot = await addRandomQuestionsToWorksheet(context, urls, randomCount);
      const afterEditPage = await getHtmlPage(
        context,
        urls.editUrl,
        "Worksheet edit page after random question",
        "moodle-add-random-question-after.html",
      );
      const afterQuestions = extractWorksheetQuestions(afterEditPage.doc, afterEditPage.url);
      await maybeSaveStorageState(context);

      return {
        afterQuestionCount: afterQuestions.length,
        beforeQuestionCount: beforeQuestions.length,
        categoryId: randomSlot.categoryId,
        cmid: urls.cmid,
        editUrl: urls.editUrl,
        randomCount,
        result: randomSlot.result,
      };
    } finally {
      await context.dispose();
    }
  }

  async updateExaminerInstructions(
    input: UpdateMoodleWorksheetExaminerInstructionsInput,
  ): Promise<UpdateMoodleWorksheetExaminerInstructionsResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const instructionsHtml = buildWorksheetExaminerInstructionsHtml(
      input.worksheetExaminerInstructions,
    );
    const worksheetName = buildWorksheetActivityName(input.worksheetExaminerInstructions);
    if (!instructionsHtml && !worksheetName) {
      throw new Error("Missing worksheetExaminerInstructions payload");
    }

    const urls = deriveUrls(worksheetUrl);
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const settingsUpdate = await updateWorksheetExaminerInstructions(
        context,
        urls,
        instructionsHtml,
        worksheetName,
      );
      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        updatedExaminerInstructions: true,
        worksheetExaminerInstructionsHtml: settingsUpdate.worksheetExaminerInstructionsHtml ?? "",
        worksheetSettingsUrl: urls.settingsUrl,
      };
    } finally {
      await context.dispose();
    }
  }

  async updatePageContent(
    input: UpdateMoodlePageContentInput,
  ): Promise<UpdateMoodlePageContentResult> {
    const pageUrl = input.pageUrl?.trim() ?? "";
    if (!pageUrl) {
      throw new Error("Missing pageUrl payload");
    }

    const pageContentHtml = input.pageContentHtml ?? "";
    if (!pageContentHtml.trim()) {
      throw new Error("Missing pageContentHtml payload");
    }

    const pageName =
      normalizeOptionalString(input.pageName)
      ?? buildWorksheetActivityName(input.pageAutomationMeta);
    const createMode = isPageCreateUrl(pageUrl);
    const templatePageUrl = createMode ? resolvePageTemplateUrl() : null;
    const initialUrl = createMode ? derivePageCreateUrls(pageUrl).createUrl : pageUrl;
    const initialUrls = createMode
      ? derivePageCreateUrls(pageUrl)
      : derivePageSettingsUrls(pageUrl);
    const context = await createAuthenticatedRequestContext(
      initialUrls.origin,
      input.cookieHeader,
      createMode ? initialUrl : (initialUrls as MoodlePageSettingsUrls).settingsUrl,
    );

    try {
      let pageCreationResult: CreateMoodlePageFromTemplateResult | null = null;
      let targetPageUrl = pageUrl;
      if (createMode) {
        pageCreationResult = await createPageFromTemplate(
          context,
          pageUrl,
          templatePageUrl as string,
        );
        targetPageUrl = pageCreationResult.createdPageUrl;
      }

      const urls = derivePageSettingsUrls(targetPageUrl);
      const savedPage = await updateMoodlePageContent(context, urls, pageContentHtml, pageName);
      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        updatedPageContent: true,
        createdPageName: savedPage.pageName ?? pageCreationResult?.createdPageName ?? null,
        createdPageUrl: pageCreationResult?.createdPageUrl ?? null,
        pageContentHtml: savedPage.pageContentHtml,
        pageCreatedFromTemplate: Boolean(pageCreationResult),
        pageSettingsUrl: urls.settingsUrl,
        templateCopiedFieldCount: pageCreationResult?.copiedFieldCount ?? null,
      };
    } finally {
      await context.dispose();
    }
  }

  async updateLabelContent(
    input: UpdateMoodleLabelContentInput,
  ): Promise<UpdateMoodleLabelContentResult> {
    const labelUrl = input.labelUrl?.trim() ?? "";
    if (!labelUrl) {
      throw new Error("Missing labelUrl payload");
    }

    const labelContentHtml =
      normalizeOptionalString(input.labelContentHtml)
      ?? buildWorksheetLessonSectionLabelHtml(input.labelAutomationMeta);
    if (!labelContentHtml?.trim()) {
      throw new Error("Missing labelContentHtml payload");
    }

    const labelName =
      normalizeOptionalString(input.labelName)
      ?? buildWorksheetLessonSectionLabelName(input.labelAutomationMeta);
    const createMode = isLabelCreateUrl(labelUrl);
    const templateLabelUrl = createMode ? resolveLabelTemplateUrl() : null;
    const initialUrl = createMode ? deriveLabelCreateUrls(labelUrl).createUrl : labelUrl;
    const initialUrls = createMode
      ? deriveLabelCreateUrls(labelUrl)
      : deriveLabelSettingsUrls(labelUrl);
    const context = await createAuthenticatedRequestContext(
      initialUrls.origin,
      input.cookieHeader,
      createMode ? initialUrl : (initialUrls as MoodleLabelSettingsUrls).settingsUrl,
    );

    try {
      let labelCreationResult: CreateMoodleLabelFromTemplateResult | null = null;
      let targetLabelUrl = labelUrl;
      if (createMode) {
        labelCreationResult = await createLabelFromTemplate(
          context,
          labelUrl,
          templateLabelUrl as string,
        );
        targetLabelUrl = labelCreationResult.createdLabelUrl;
      }

      const urls = deriveLabelSettingsUrls(targetLabelUrl);
      const savedLabel = await updateMoodleLabelContent(
        context,
        urls,
        labelContentHtml,
        labelName,
      );
      await maybeSaveStorageState(context);

      return {
        cmid: urls.cmid,
        createdLabelName: savedLabel.labelName ?? labelCreationResult?.createdLabelName ?? null,
        createdLabelUrl: labelCreationResult?.createdLabelUrl ?? null,
        labelContentHtml: savedLabel.labelContentHtml,
        labelCreatedFromTemplate: Boolean(labelCreationResult),
        labelSettingsUrl: urls.settingsUrl,
        templateCopiedFieldCount: labelCreationResult?.copiedFieldCount ?? null,
        updatedLabelContent: true,
      };
    } finally {
      await context.dispose();
    }
  }

  async createTopic(
    input: CreateMoodleTopicInput,
  ): Promise<CreateMoodleTopicResult> {
    const clusterUrl = input.clusterUrl?.trim() ?? "";
    if (!clusterUrl) {
      throw new Error("Missing clusterUrl payload");
    }

    const topicName = input.topicName?.trim() ?? "";
    if (!topicName) {
      throw new Error("Missing topicName payload");
    }

    const bootstrapOrigin = new URL(clusterUrl).origin;
    const context = await createAuthenticatedRequestContext(
      bootstrapOrigin,
      input.cookieHeader,
      clusterUrl,
    );

    try {
      const clusterUrls = await resolveCourseSectionUrls(context, clusterUrl);
      const result = await createTopicInCourseSection(
        context,
        clusterUrls,
        topicName,
        normalizeOptionalString(input.topicSummaryHtml),
      );
      await maybeSaveStorageState(context);
      return result;
    } finally {
      await context.dispose();
    }
  }

  async resolveTopic(
    input: ResolveMoodleTopicInput,
  ): Promise<ResolveMoodleTopicResult> {
    const topicUrl = input.topicUrl?.trim() ?? "";
    if (!topicUrl) {
      throw new Error("Missing topicUrl payload");
    }

    const bootstrapOrigin = new URL(topicUrl).origin;
    const context = await createAuthenticatedRequestContext(
      bootstrapOrigin,
      input.cookieHeader,
      topicUrl,
    );

    try {
      const topicUrls = await resolveCourseSectionUrls(context, topicUrl);
      const coursePage = await getCourseEditModePage(
        context,
        topicUrls.origin,
        topicUrls.courseId,
        topicUrls.sectionId,
        "moodle-topic-resolve-edit-enabled.html",
      );
      const topicSection = findCourseSectionById(
        extractCourseSections(coursePage.doc),
        topicUrls.sectionId,
      );
      if (!topicSection) {
        throw new Error(`Could not locate Moodle topic section ${topicUrls.sectionId}.`);
      }

      await maybeSaveStorageState(context);
      return {
        courseId: topicUrls.courseId,
        labelCreateUrl: buildMoodleActivityCreateUrl(
          topicUrls.origin,
          topicUrls.courseId,
          topicSection.sectionNumber,
          "label",
          topicSection.sectionId,
        ),
        pageCreateUrl: buildMoodleActivityCreateUrl(
          topicUrls.origin,
          topicUrls.courseId,
          topicSection.sectionNumber,
          "page",
          topicSection.sectionId,
        ),
        topicEditUrl: topicUrls.editUrl,
        topicSectionId: topicSection.sectionId,
        topicSectionNumber: topicSection.sectionNumber,
        topicTitle: topicSection.title ?? "",
        topicUrl: topicUrls.viewUrl,
        worksheetCreateUrl: buildMoodleActivityCreateUrl(
          topicUrls.origin,
          topicUrls.courseId,
          topicSection.sectionNumber,
          "moeworksheets",
          topicSection.sectionId,
        ),
      };
    } finally {
      await context.dispose();
    }
  }

  async createWorksheetFromTemplate(
    input: CreateMoodleWorksheetFromTemplateInput,
  ): Promise<CreateMoodleWorksheetFromTemplateResult> {
    const createWorksheetUrl = input.createWorksheetUrl?.trim() ?? "";
    const sourceWorksheetUrl = resolveWorksheetTemplateUrl(input.sourceWorksheetUrl);
    if (!createWorksheetUrl) {
      throw new Error("Missing createWorksheetUrl payload");
    }
    const requestedWorksheetName =
      normalizeOptionalString(input.worksheetName)
      ?? buildWorksheetActivityName(input.worksheetExaminerInstructions);
    const worksheetExaminerInstructionsHtml = buildWorksheetExaminerInstructionsHtml(
      input.worksheetExaminerInstructions,
    );

    const createUrls = deriveWorksheetCreateUrls(createWorksheetUrl);
    const inFlightKey = [
      createUrls.createUrl,
      sourceWorksheetUrl,
      normalizeInlineText(requestedWorksheetName ?? ""),
    ].join("::");
    const existingCreate = requestedWorksheetName
      ? worksheetTemplateCreateInFlight.get(inFlightKey)
      : null;
    if (existingCreate) {
      return existingCreate;
    }

    const context = await createAuthenticatedRequestContext(
      createUrls.origin,
      input.cookieHeader,
      createUrls.createUrl,
    );

    const createPromise = (async () => {
      this.logger.log(
        `createWorksheetFromTemplate:start sectionUrl=${createWorksheetUrl} name=${requestedWorksheetName ?? ""}`,
      );
      const result = await createWorksheetFromTemplate(
        context,
        createWorksheetUrl,
        sourceWorksheetUrl,
        requestedWorksheetName,
        worksheetExaminerInstructionsHtml,
      );
      await maybeSaveStorageState(context);
      this.logger.log(
        `createWorksheetFromTemplate:done cmid=${result.createdWorksheetCmid} name=${result.createdWorksheetName}`,
      );
      return result;
    })();
    if (requestedWorksheetName) {
      worksheetTemplateCreateInFlight.set(inFlightKey, createPromise);
    }

    try {
      return await withOperationTimeout(
        createPromise,
        `Worksheet template creation (${requestedWorksheetName ?? createWorksheetUrl})`,
        MOODLE_WORKSHEET_TEMPLATE_CREATE_TIMEOUT_MS,
      );
    } finally {
      if (requestedWorksheetName) {
        worksheetTemplateCreateInFlight.delete(inFlightKey);
      }
      await context.dispose();
    }
  }

  async syncWorksheet(input: SyncMoodleWorksheetInput): Promise<SyncMoodleWorksheetResult> {
    const worksheetUrl = input.worksheetUrl?.trim() ?? "";
    if (!worksheetUrl) {
      throw new Error("Missing worksheetUrl payload");
    }

    const moduleXml = input.moduleXml?.trim() ?? "";
    const normalizedContentPages = normalizeSyncWorksheetContentPages(input.contentPages);
    const worksheetExaminerInstructionsHtml = buildWorksheetExaminerInstructionsHtml(
      input.worksheetExaminerInstructions,
    );
    if (!moduleXml && normalizedContentPages.length === 0) {
      throw new Error("Missing moduleXml payload and contentPages payload");
    }

    const createMode = isWorksheetCreateUrl(worksheetUrl);
    const templateWorksheetUrl = createMode
      ? resolveWorksheetTemplateUrl(input.templateWorksheetUrl)
      : input.templateWorksheetUrl?.trim() ?? "";

    const relaxedMatching = input.relaxedMatching ?? DEFAULT_RELAXED_MATCHING;
    const respectPageNumbers = input.respectPageNumbers ?? true;
    const initialUrl = createMode ? deriveWorksheetCreateUrls(worksheetUrl).createUrl : worksheetUrl;
    const context = await createAuthenticatedRequestContext(
      new URL(initialUrl).origin,
      input.cookieHeader,
      initialUrl,
    );

    try {
      const syncStartedAt = Date.now();
      const syncStepDurationsMs: Record<string, number> = {};
      const measureStep = async <T>(name: string, action: () => Promise<T>): Promise<T> => {
        const stepStartedAt = Date.now();
        try {
          return await action();
        } finally {
          syncStepDurationsMs[name] = (syncStepDurationsMs[name] ?? 0)
            + (Date.now() - stepStartedAt);
        }
      };
      this.logger.log(
        `syncWorksheet:start createMode=${createMode} worksheetUrl=${worksheetUrl}`,
      );
      let worksheetCreationResult: CreateMoodleWorksheetFromTemplateResult | null = null;
      let targetWorksheetUrl = worksheetUrl;
      if (createMode) {
        this.logger.log("syncWorksheet:creating worksheet from template");
        worksheetCreationResult = await measureStep(
          "createWorksheetFromTemplate",
          () => createWorksheetFromTemplate(
            context,
            worksheetUrl,
            templateWorksheetUrl,
            buildWorksheetActivityName(input.worksheetExaminerInstructions),
            worksheetExaminerInstructionsHtml,
          ),
        );
        targetWorksheetUrl = worksheetCreationResult.createdWorksheetUrl;
        this.logger.log(
          `syncWorksheet:worksheet created cmid=${worksheetCreationResult.createdWorksheetCmid}`,
        );
      }

      const urls = deriveUrls(targetWorksheetUrl);
      let effectiveModuleXml = moduleXml;
      let createdExternalActivities: MoodleExternalActivitySummary[] = [];
      if (moduleXml && input.prepareExternalActivities !== false) {
        const externalActivityPreparation =
          await measureStep(
            "prepareExternalActivities",
            () => prepareModuleXmlExternalActivities(
              context,
              worksheetUrl,
              urls,
              moduleXml,
            ),
          );
        effectiveModuleXml = externalActivityPreparation.moduleXml;
        createdExternalActivities =
          externalActivityPreparation.createdExternalActivities;
        if (createdExternalActivities.length > 0) {
          this.logger.log(
            `syncWorksheet:prepared external Moodle activities count=${createdExternalActivities.length}`,
          );
        }
      }

      this.logger.log(`syncWorksheet:clearing existing questions cmid=${urls.cmid}`);
      const deletedQuestionCount = await measureStep(
        "clearExistingQuestions",
        () => clearExistingQuestions(context, urls),
      );
      this.logger.log(
        `syncWorksheet:cleared existing questions count=${deletedQuestionCount}`,
      );
      const {
        deletedCount: deletedContentCount,
      } = await measureStep(
        "clearExistingContentPages",
        () => clearExistingContentPages(context, urls),
      );
      this.logger.log(
        `syncWorksheet:cleared existing content count=${deletedContentCount}`,
      );

      let syncedQuestionCount = 0;
      let finalQuestionCount = 0;
      let importedCategory: string | null = null;
      let missingQuestionNames: string[] = [];
      let finalSlotSummaries: SlotSummary[] = [];
      let moduleQuestionCount = 0;
      let questionBatchCount = 0;
      let savedWorksheetExaminerInstructionsHtml: string | null = null;
      let savedWorksheetName: string | null = null;
      let createdContentPages: Awaited<
        ReturnType<typeof createWorksheetContentPages>
      >["createdContentPages"] = [];
      let finalContentPages: Awaited<
        ReturnType<typeof createWorksheetContentPages>
      >["finalContentPages"] = [];
      let contentPagesForSync = normalizedContentPages;

      if (effectiveModuleXml) {
        const moduleQuestions = parseModuleXmlQuestions(effectiveModuleXml);
        const sequentialPageNumberMap = buildSequentialModulePageNumberMap(moduleQuestions);
        contentPagesForSync = applySequentialContentPageNumbers(
          normalizedContentPages,
          sequentialPageNumberMap,
        );
        moduleQuestionCount = moduleQuestions.length;
        this.logger.log(
          `syncWorksheet:importing moduleXml questions count=${moduleQuestionCount}`,
        );
        const importResultPage = await measureStep(
          "importModuleXml",
          () => importModuleXml(context, urls, effectiveModuleXml),
        );
        this.logger.log("syncWorksheet:moduleXml import finished");
        let importedCategoryValue = await measureStep(
          "resolveImportedCategory",
          () => resolveCategoryValue(
            context,
            urls,
            importResultPage,
            input.categoryValue,
          ),
        );
        this.logger.log(
          `syncWorksheet:resolved imported category=${importedCategoryValue}`,
        );
        let bankRows: QuestionBankRow[];
        try {
          bankRows = await measureStep(
            "fetchQuestionBankRows",
            () => fetchQuestionBankRows(context, urls, importedCategoryValue),
          );
        } catch (error) {
          const expectedImportedCategoryName = extractModuleXmlCategoryName(effectiveModuleXml);
          const shouldTryImportedCategoryFallback =
            expectedImportedCategoryName
            && /No question rows found in category/u.test(
              String(error instanceof Error ? error.message : error),
            );
          if (!shouldTryImportedCategoryFallback) {
            throw error;
          }

          const fallbackCategoryValue = await measureStep(
            "findImportedCategoryFallback",
            () => findQuestionCategoryValueByName(
              context,
              urls,
              expectedImportedCategoryName,
            ),
          );
          if (!fallbackCategoryValue || fallbackCategoryValue === importedCategoryValue) {
            throw error;
          }

          this.logger.warn(
            `syncWorksheet:imported category fallback ${importedCategoryValue} -> ${fallbackCategoryValue}`,
          );
          importedCategoryValue = fallbackCategoryValue;
          bankRows = await measureStep(
            "fetchQuestionBankRows",
            () => fetchQuestionBankRows(context, urls, importedCategoryValue),
          );
        }
        this.logger.log(
          `syncWorksheet:fetched question bank rows count=${bankRows.length}`,
        );
        let { selected, missing } = selectQuestionsInModuleOrder(
          moduleQuestions,
          bankRows,
          relaxedMatching,
        );

        if (selected.length === 0 && relaxedMatching) {
          selected = bankRows.map((row) => ({
            rawName: row.rowName,
            pageNumber: null,
            fieldName: row.fieldName,
            qid: row.qid,
            bankName: row.rowName,
          }));
          missing = [];
        }

        if (selected.length === 0) {
          throw new Error("No questions were mapped/found in question bank rows.");
        }
        selected = applySequentialModulePageNumbers(selected, moduleQuestions);

        const worksheetCategoryValue = await measureStep(
          "getWorksheetDefaultQuestionCategory",
          () => getWorksheetDefaultQuestionCategory(context, urls),
        );
        this.logger.log(
          `syncWorksheet:moving imported questions to worksheet default category=${worksheetCategoryValue} selected=${selected.length}`,
        );
        await measureStep(
          "moveQuestionsToDefaultCategory",
          () => moveQuestionBankRowsToCategory(
            context,
            urls,
            importedCategoryValue,
            worksheetCategoryValue,
            selected.map((question) => question.qid),
          ),
        );
        this.logger.log("syncWorksheet:question bank move finished");

        this.logger.log(
          `syncWorksheet:adding questions to worksheet selected=${selected.length} respectPageNumbers=${respectPageNumbers}`,
        );
        const finalWorksheet = await measureStep(
          "addQuestionsToWorksheet",
          () => addQuestionsToWorksheet(
            context,
            urls,
            selected,
            respectPageNumbers,
          ),
        );
        this.logger.log(
          `syncWorksheet:questions added slotCount=${finalWorksheet.slotCount} batchCount=${finalWorksheet.batchCount}`,
        );

        importedCategory = worksheetCategoryValue;
        syncedQuestionCount = selected.length;
        finalQuestionCount = finalWorksheet.slotCount;
        finalSlotSummaries = finalWorksheet.slotSummaries;
        missingQuestionNames = [...missing];
        questionBatchCount = finalWorksheet.batchCount;
      } else {
        finalQuestionCount = 0;
      }

      const contentCreationResult = await measureStep(
        "createWorksheetContentPages",
        () => createWorksheetContentPages(
          context,
          urls,
          contentPagesForSync,
        ),
      );
      createdContentPages = contentCreationResult.createdContentPages;
      finalContentPages = contentCreationResult.finalContentPages;
      this.logger.log(
        `syncWorksheet:created content pages count=${createdContentPages.length}`,
      );

      const worksheetName = buildWorksheetActivityName(input.worksheetExaminerInstructions);
      const shouldUpdateWorksheetSettings =
        !input.skipWorksheetSettingsUpdate && (worksheetExaminerInstructionsHtml || worksheetName);
      if (shouldUpdateWorksheetSettings) {
        this.logger.log("syncWorksheet:updating worksheet settings/examiner instructions");
        const settingsUpdate = await measureStep(
          "updateWorksheetSettings",
          () => updateWorksheetExaminerInstructions(
            context,
            urls,
            worksheetExaminerInstructionsHtml,
            worksheetName,
          ),
        );
        savedWorksheetExaminerInstructionsHtml = settingsUpdate.worksheetExaminerInstructionsHtml;
        savedWorksheetName = settingsUpdate.worksheetName;
      }

      const finalWorksheetName =
        savedWorksheetName?.trim()
        || worksheetCreationResult?.createdWorksheetName?.trim()
        || "";
      if (!input.skipWorksheetSettingsUpdate && finalWorksheetName) {
        const categoryUpdate = await measureStep(
          "syncDefaultQuestionCategoryMetadata",
          () => syncWorksheetDefaultQuestionCategoryMetadata(
            context,
            urls,
            finalWorksheetName,
          ),
        );
        this.logger.log(
          `syncWorksheet:default question category synced categoryId=${categoryUpdate.categoryId} updated=${categoryUpdate.updated}`,
        );
      }

      await maybeSaveStorageState(context);
      const durationMs = Date.now() - syncStartedAt;
      this.logger.log(
        `syncWorksheet:done cmid=${urls.cmid} durationMs=${durationMs}`,
      );

      return {
        cmid: urls.cmid,
        editUrl: urls.editUrl,
        contentListUrl: urls.contentListUrl,
        createdContentPages,
        createdExternalActivities,
        deletedContentCount,
        deletedQuestionCount,
        durationMs,
        finalContentCount: finalContentPages.length,
        finalQuestionCount,
        finalSlotSummaries,
        importedCategory,
        missingQuestionCount: missingQuestionNames.length,
        missingQuestionNames,
        moduleQuestionCount,
        questionBatchCount,
        respectPageNumbers,
        syncedQuestionCount,
        syncStepDurationsMs,
        templateCopiedFieldCount: worksheetCreationResult?.copiedFieldCount ?? null,
        templateWorksheetUrl: createMode ? templateWorksheetUrl : null,
        worksheetCreatedName:
          savedWorksheetName
          ?? worksheetCreationResult?.createdWorksheetName
          ?? null,
        worksheetCreatedUrl: worksheetCreationResult?.createdWorksheetUrl ?? null,
        worksheetCreatedFromTemplate: Boolean(worksheetCreationResult),
        updatedExaminerInstructions: Boolean(savedWorksheetExaminerInstructionsHtml),
        worksheetExaminerInstructionsHtml: savedWorksheetExaminerInstructionsHtml,
        worksheetSettingsUrl: urls.settingsUrl,
      };
    } finally {
      await context.dispose();
    }
  }

  async syncQuestions(input: SyncMoodleQuestionsInput): Promise<SyncMoodleQuestionsResult> {
    const moduleXml = input.moduleXml?.trim() ?? "";
    if (!moduleXml) {
      throw new Error("Missing moduleXml payload");
    }

    const moduleQuestions = parseModuleXmlQuestions(moduleXml);
    const urls = deriveUrls(input.editUrl);
    const clearExisting = input.clearExisting ?? DEFAULT_CLEAR_EXISTING;
    const normalizePageNumbers = input.normalizePageNumbers ?? false;
    const relaxedMatching = input.relaxedMatching ?? DEFAULT_RELAXED_MATCHING;
    const respectPageNumbers = input.respectPageNumbers ?? false;
    const skipQuestionBankMove = input.skipQuestionBankMove ?? false;
    const context = await createAuthenticatedRequestContext(urls.origin, input.cookieHeader, urls.editUrl);

    try {
      const syncStartedAt = Date.now();
      this.logger.log(`syncQuestions:start editUrl=${input.editUrl}`);
      let clearedQuestions = 0;
      if (clearExisting) {
        this.logger.log("syncQuestions:clearing existing questions");
        clearedQuestions = await clearExistingQuestions(context, urls);
        this.logger.log(`syncQuestions:cleared existing count=${clearedQuestions}`);
      }

      this.logger.log(`syncQuestions:importing moduleXml questionCount=${moduleQuestions.length}`);
      const importResultPage = await importModuleXml(context, urls, moduleXml);
      this.logger.log("syncQuestions:moduleXml import finished");
      const importedCategoryValue = await resolveCategoryValue(
        context,
        urls,
        importResultPage,
        input.categoryValue,
      );
      this.logger.log(`syncQuestions:resolved imported category=${importedCategoryValue}`);
      const bankRows = await fetchQuestionBankRows(context, urls, importedCategoryValue);
      this.logger.log(`syncQuestions:fetched question bank rows count=${bankRows.length}`);
      let { selected, missing } = selectQuestionsInModuleOrder(
        moduleQuestions,
        bankRows,
        relaxedMatching,
      );

      if (selected.length === 0 && relaxedMatching) {
        selected = bankRows.map((row) => ({
          rawName: row.rowName,
          pageNumber: null,
          fieldName: row.fieldName,
          qid: row.qid,
          bankName: row.rowName,
        }));
        missing = [];
      }

      if (selected.length === 0) {
        throw new Error("No questions were mapped/found in question bank rows.");
      }

      if (normalizePageNumbers) {
        selected = applySequentialModulePageNumbers(selected, moduleQuestions);
      }

      let finalQuestionCategoryValue = importedCategoryValue;
      if (!skipQuestionBankMove) {
        const worksheetCategoryValue = await getWorksheetDefaultQuestionCategory(context, urls);
        this.logger.log(
          `syncQuestions:moving imported questions to worksheet default category=${worksheetCategoryValue} selected=${selected.length}`,
        );
        await moveQuestionBankRowsToCategory(
          context,
          urls,
          importedCategoryValue,
          worksheetCategoryValue,
          selected.map((question) => question.qid),
        );
        this.logger.log("syncQuestions:question bank move finished");
        finalQuestionCategoryValue = worksheetCategoryValue;
      }

      this.logger.log(
        `syncQuestions:adding questions to worksheet selected=${selected.length} respectPageNumbers=${respectPageNumbers}`,
      );
      const finalWorksheet = await addQuestionsToWorksheet(
        context,
        urls,
        selected,
        respectPageNumbers,
      );
      this.logger.log(
        `syncQuestions:done slotCount=${finalWorksheet.slotCount} durationMs=${Date.now() - syncStartedAt}`,
      );

      if (clearExisting && finalWorksheet.slotCount !== selected.length) {
        throw new Error(
          `Worksheet slot count mismatch after clean sync. Expected ${selected.length}, got ${finalWorksheet.slotCount}.`,
        );
      }

      await maybeSaveStorageState(context);

      return {
        editUrl: urls.editUrl,
        cmid: urls.cmid,
        importedCategory: finalQuestionCategoryValue,
        clearedQuestions,
        moduleQuestionCount: moduleQuestions.length,
        mappedQuestions: selected.length,
        missingQuestionNames: [...missing],
        normalizedPageNumbers: normalizePageNumbers,
        questionBatchCount: finalWorksheet.batchCount,
        finalSlotCount: finalWorksheet.slotCount,
        finalSlotSummaries: finalWorksheet.slotSummaries,
        respectPageNumbers,
        selectedQuestionIds: selected.map((question) => ({
          qid: question.qid,
          fieldName: question.fieldName,
          pageNumber: question.pageNumber,
          moduleName: question.rawName,
          bankName: question.bankName,
        })),
      };
    } finally {
      await context.dispose();
    }
  }
}
