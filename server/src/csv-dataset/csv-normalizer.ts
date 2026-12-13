import Papa from "papaparse";
import type { DatasetParseError } from "./entities/dataset.entity";

type CsvRow = Record<string, string>;
type RecordLike = Record<string, unknown>;

type UnitBuilder = {
  externalUnitId: string;
  name: string;
  nameScore: number;
  imageUrl: string | null;
  imageScore: number;
  raw: RecordLike;
  lessonKeys: Set<string>;
  taskKeys: Set<string>;
};

type LessonBuilder = {
  externalLessonId: string;
  unitExternalId: string;
  lid: number;
  name: string;
  nameScore: number;
  imageUrl: string | null;
  imageScore: number;
  raw: RecordLike;
  taskKeys: Set<string>;
};

type TaskBuilder = {
  externalTaskId: string;
  unitExternalId: string;
  externalLessonId: string;
  index: number;
  title: string;
  taskTypeHint: string;
  results: RecordLike[];
  widgetTypes: Set<string>;
  minIndex: number;
  raw: RecordLike;
};

type ParsedRows = {
  rows: CsvRow[];
  parseErrors: DatasetParseError[];
};

const BLANK_HEADER_PATTERN = /^_+\d*$/;
const STRUCTURED_IDENTIFIER_PATTERN = /^[A-Za-z0-9:_-]+$/;
const DISPLAY_NAME_MAX_LENGTH = 120;
const IMAGE_URL_MAX_LENGTH = 2048;

export type NormalizedUnit = {
  externalUnitId: string;
  name: string;
  imageUrl: string | null;
  genre: string | null;
  raw: RecordLike;
  lessonCount: number;
  taskCount: number;
};

export type NormalizedLesson = {
  externalLessonId: string;
  unitExternalId: string;
  lid: number;
  name: string;
  imageUrl: string | null;
  raw: RecordLike;
  taskCount: number;
};

export type NormalizedTask = {
  externalTaskId: string;
  unitExternalId: string;
  externalLessonId: string;
  index: number;
  title: string;
  taskType: string;
  widgetTypes: string[];
  payloadItemCount: number;
  payload: {
    count: number;
    results: RecordLike[];
  };
  raw: RecordLike;
};

export type NormalizedCsvDataset = {
  units: NormalizedUnit[];
  lessons: NormalizedLesson[];
  tasks: NormalizedTask[];
  stats: {
    rowCount: number;
    unitCount: number;
    lessonCount: number;
    taskCount: number;
    parseErrorCount: number;
    parseErrors: DatasetParseError[];
  };
};

function normalizeHeaderName(header: string): string {
  const trimmed = String(header ?? "").trim().replace(/^\uFEFF/, "");
  return trimmed.replace(/^[^A-Za-z0-9_]+/, "");
}

function normalizeCsvRow(row: CsvRow): CsvRow {
  return Object.entries(row).reduce<CsvRow>((accumulator, [rawKey, rawValue]) => {
    const key = normalizeHeaderName(rawKey);
    if (!key || BLANK_HEADER_PATTERN.test(key)) {
      return accumulator;
    }

    const value = typeof rawValue === "string" ? rawValue : "";
    const current = accumulator[key];

    if (typeof current === "string" && current.trim()) {
      return accumulator;
    }

    accumulator[key] = value;
    return accumulator;
  }, {});
}

function asRowRecord(row: CsvRow): RecordLike {
  return Object.entries(row).reduce<RecordLike>((accumulator, [key, value]) => {
    if (!key || BLANK_HEADER_PATTERN.test(key)) {
      return accumulator;
    }

    const normalizedValue = typeof value === "string" ? value.trim() : "";
    if (!normalizedValue) {
      return accumulator;
    }

    accumulator[key] = normalizedValue;
    return accumulator;
  }, {});
}

function isStructuredIdentifier(value: string, maxLength = 80): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) {
    return false;
  }

  return STRUCTURED_IDENTIFIER_PATTERN.test(trimmed);
}

function pickValue(row: CsvRow, keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return "";
}

function pickValueWithFallbackKeys(
  row: CsvRow,
  keys: string[],
  fallbackPrefixes: string[],
): string {
  const direct = pickValue(row, keys);
  if (direct) {
    return direct;
  }

  for (const [key, value] of Object.entries(row)) {
    if (typeof value !== "string" || !value.trim()) {
      continue;
    }

    const normalizedKey = key.trim().toLowerCase();
    if (fallbackPrefixes.some((prefix) => normalizedKey === prefix || normalizedKey.startsWith(`${prefix}_`))) {
      return value.trim();
    }
  }

  return "";
}

function cleanText(value: string): string {
  return value.replace(/\u0000/g, "").replace(/\s+/g, " ").trim();
}

function isLikelyMojibake(value: string): boolean {
  if (!value) {
    return false;
  }

  if (value.includes("�")) {
    return true;
  }

  return (value.match(/×/g) ?? []).length >= 3;
}

function scoreDisplayName(value: string): number {
  const text = cleanText(value);
  if (!text) {
    return Number.NEGATIVE_INFINITY;
  }

  let score = 0;

  if (text.length >= 2 && text.length <= 60) {
    score += 4;
  } else if (text.length <= DISPLAY_NAME_MAX_LENGTH) {
    score += 1;
  } else {
    score -= 6;
  }

  if (/https?:\/\//i.test(text) || /^www\./i.test(text)) {
    score -= 8;
  }

  if (/[<>]/.test(text)) {
    score -= 6;
  }

  if (/[\r\n]/.test(text)) {
    score -= 2;
  }

  if (isLikelyMojibake(text)) {
    score -= 6;
  }

  if (/[\p{L}\p{N}]/u.test(text)) {
    score += 3;
  } else {
    score -= 3;
  }

  const punctuationCount = (text.match(/[^\p{L}\p{N}\s]/gu) ?? []).length;
  if (punctuationCount > text.length * 0.35) {
    score -= 2;
  }

  return score;
}

function normalizeDisplayName(candidate: string, fallback: string): { name: string; score: number } {
  const text = cleanText(candidate);
  const score = scoreDisplayName(text);

  if (score < 1) {
    return {
      name: fallback,
      score: 0,
    };
  }

  return {
    name: text,
    score,
  };
}

function normalizeImageUrl(candidate: string): { url: string | null; score: number } {
  const text = cleanText(candidate);
  if (!text) {
    return { url: null, score: 0 };
  }

  if (
    text.length > IMAGE_URL_MAX_LENGTH ||
    /\s/.test(text) ||
    /[<>]/.test(text) ||
    isLikelyMojibake(text)
  ) {
    return { url: null, score: -1 };
  }

  let normalized = text;
  if (normalized.startsWith("//")) {
    normalized = `https:${normalized}`;
  } else if (/^www\./i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { url: null, score: -1 };
    }

    return {
      url: parsed.toString(),
      score: 3,
    };
  } catch {
    return { url: null, score: -1 };
  }
}

function pickNumber(row: CsvRow, keys: string[]): number | null {
  const value = pickValue(row, keys);
  if (!value) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseObject(value: string): RecordLike | null {
  if (!value.trim()) {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as RecordLike;
    }
  } catch {
    return null;
  }

  return null;
}

function isGenericTaskTitle(title: string, taskId: string): boolean {
  return title === `משימה ${taskId}`;
}

function normalizeTaskTitle(row: CsvRow, taskId: string): string {
  const explicitTitle = pickValue(row, ["task_name", "title", "name"]);
  if (explicitTitle) {
    return explicitTitle;
  }

  const widgetType = pickValue(row, ["jstype", "type", "widget_type"]);
  if (widgetType) {
    return `משימה ${taskId} (${widgetType})`;
  }

  return `משימה ${taskId}`;
}

function buildResultItem(
  row: CsvRow,
  taskId: string,
  fallbackIndex: number,
): RecordLike | null {
  const dataTaskRaw = pickValue(row, ["data_task", "payload", "data"]);
  const data = parseObject(dataTaskRaw);
  if (!data) {
    return null;
  }

  const typeFromColumns = pickValue(row, ["jstype", "type", "widget_type"]);
  if (typeof data.type !== "string" && typeFromColumns) {
    data.type = typeFromColumns;
  }

  if (typeof data.type !== "string" || !data.type.trim()) {
    return null;
  }

  const idRawCandidate = pickValue(row, ["id", "data_fk_id", "widgetId"]);
  const idRaw = isStructuredIdentifier(idRawCandidate, 96) ? idRawCandidate : "";
  const idNumeric = Number(idRaw);
  const itemId: string | number =
    idRaw && Number.isFinite(idNumeric) ? idNumeric : (idRaw || `${taskId}:${fallbackIndex}`);

  const itemIndex = pickNumber(row, ["index", "order"]) ?? fallbackIndex;
  const itemArea = pickNumber(row, ["area"]) ?? 0;
  const itemSlide = pickNumber(row, ["slideId", "slide"]) ?? 0;
  const itemSide = pickNumber(row, ["side", "group"]);
  const itemWidgetId = pickNumber(row, ["widgetId", "widget_id", "widgetid"]);

  const resultItem: RecordLike = {
    id: itemId,
    index: itemIndex,
    area: itemArea,
    slide: itemSlide,
    data,
  };

  if (itemSide !== null) {
    resultItem.side = itemSide;
  }

  if (itemWidgetId !== null) {
    resultItem.widgetId = itemWidgetId;
  }

  return resultItem;
}

function pickTaskId(row: CsvRow, lessonId: string, rowIndex: number): string {
  const candidates = [
    pickValue(row, ["tid"]),
    pickValue(row, ["task_id"]),
    pickValue(row, ["taskId"]),
    pickValue(row, ["data_fk_id"]),
    pickValue(row, ["id"]),
    pickValue(row, ["sourceTask"]),
  ];

  for (const candidate of candidates) {
    if (isStructuredIdentifier(candidate, 64)) {
      return candidate;
    }
  }

  return `${lessonId}:${rowIndex + 1}`;
}

function parseCsvRows(buffer: Buffer): ParsedRows {
  const parsed = Papa.parse<CsvRow>(buffer.toString("utf8"), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (header) => normalizeHeaderName(header),
  });

  const cleanedRows = parsed.data
    .map((row) => normalizeCsvRow(row))
    .filter(
      (row) =>
        row &&
        Object.values(row).some(
          (value) => typeof value === "string" && value.trim().length > 0,
        ),
    );

  if (cleanedRows.length === 0) {
    const firstError = parsed.errors[0];
    if (firstError) {
      const row = typeof firstError.row === "number" ? ` בשורה ${firstError.row + 2}` : "";
      throw new Error(`שגיאה בקריאת CSV${row}: ${firstError.message}`);
    }

    throw new Error("הקובץ ריק או שאינו כולל שורות נתונים.");
  }

  const parseErrors: DatasetParseError[] = parsed.errors.map((error) => ({
    type: error.type,
    code: error.code,
    message: error.message,
    row: typeof error.row === "number" ? error.row : null,
  }));

  return {
    rows: cleanedRows,
    parseErrors,
  };
}

function resolveTaskType(taskTypeHint: string, widgetTypes: string[]): string {
  const hint = taskTypeHint.trim();
  if (hint) {
    return hint;
  }

  if (widgetTypes.length > 0) {
    return widgetTypes[0];
  }

  return "unknown";
}

export function normalizeCsvBuffer(buffer: Buffer): NormalizedCsvDataset {
  const parsedRows = parseCsvRows(buffer);
  const rows = parsedRows.rows;

  const unitMap = new Map<string, UnitBuilder>();
  const lessonMap = new Map<string, LessonBuilder>();
  const taskMap = new Map<string, TaskBuilder>();

  rows.forEach((row, rowIndex) => {
    const rawRow = asRowRecord(row);

    const unitId = pickValue(row, ["unitid", "unitid2", "unitid_1", "unit_id"]);
    if (!unitId) {
      return;
    }

    const lessonOrderIndex = pickNumber(row, [
      "lesson index",
      "lesson_index",
      "lessonIndex",
      "lesson_order",
      "lessonOrder",
    ]);
    const lessonLid = lessonOrderIndex ?? pickNumber(row, ["lid", "lesson_id", "lessonId"]);
    if (lessonLid === null) {
      return;
    }

    const unitNameCandidate = pickValueWithFallbackKeys(
      row,
      [
        "nameUnit",
        "unit_name",
        "unitName",
        "unitname",
        "name_unit",
        "unitTitle",
        "title",
        "name",
      ],
      ["nameunit", "unit_name", "unitname", "name_unit"],
    );
    const normalizedUnitName = normalizeDisplayName(unitNameCandidate, `יחידה ${unitId}`);
    const unitImageCandidate = pickValueWithFallbackKeys(
      row,
      ["unit_image", "unitImage", "image_url", "image"],
      ["unit_image", "image_url"],
    );
    const normalizedUnitImage = normalizeImageUrl(unitImageCandidate);

    if (!unitMap.has(unitId)) {
      unitMap.set(unitId, {
        externalUnitId: unitId,
        name: normalizedUnitName.name,
        nameScore: normalizedUnitName.score,
        imageUrl: normalizedUnitImage.url,
        imageScore: normalizedUnitImage.score,
        raw: rawRow,
        lessonKeys: new Set<string>(),
        taskKeys: new Set<string>(),
      });
    }

    const unitBuilder = unitMap.get(unitId);
    if (!unitBuilder) {
      return;
    }

    if (normalizedUnitName.score > unitBuilder.nameScore) {
      unitBuilder.name = normalizedUnitName.name;
      unitBuilder.nameScore = normalizedUnitName.score;
    }

    if (normalizedUnitImage.score > unitBuilder.imageScore) {
      unitBuilder.imageUrl = normalizedUnitImage.url;
      unitBuilder.imageScore = normalizedUnitImage.score;
    }

    const lessonId = pickValue(row, ["lesson_id", "lid"]) || String(lessonLid);
    const lessonNameCandidate = pickValueWithFallbackKeys(
      row,
      ["lesson_name", "lessonName", "title", "name"],
      ["lesson_name", "lessonname"],
    );
    const normalizedLessonName = normalizeDisplayName(lessonNameCandidate, `שיעור ${lessonId}`);
    const lessonImageCandidate = pickValueWithFallbackKeys(
      row,
      [
        "lesson_image",
        "lessonImage",
        "lesson_image_url",
        "image_1",
        "image_2",
        "image_url",
        "image",
      ],
      ["lesson_image", "lessonimage", "lesson_image_url", "image_1", "image_url"],
    );
    const normalizedLessonImage = normalizeImageUrl(lessonImageCandidate);
    const lessonKey = `${unitId}:${lessonId}`;

    if (!lessonMap.has(lessonKey)) {
      lessonMap.set(lessonKey, {
        externalLessonId: lessonId,
        unitExternalId: unitId,
        lid: lessonLid,
        name: normalizedLessonName.name,
        nameScore: normalizedLessonName.score,
        imageUrl: normalizedLessonImage.url,
        imageScore: normalizedLessonImage.score,
        raw: rawRow,
        taskKeys: new Set<string>(),
      });
    }

    const lessonBuilder = lessonMap.get(lessonKey);
    if (lessonBuilder) {
      if (normalizedLessonName.score > lessonBuilder.nameScore) {
        lessonBuilder.name = normalizedLessonName.name;
        lessonBuilder.nameScore = normalizedLessonName.score;
      }

      if (normalizedLessonImage.score > lessonBuilder.imageScore) {
        lessonBuilder.imageUrl = normalizedLessonImage.url;
        lessonBuilder.imageScore = normalizedLessonImage.score;
      }
    }

    unitBuilder.lessonKeys.add(lessonKey);

    const taskId = pickTaskId(row, lessonId, rowIndex);
    const taskKey = `${lessonKey}:${taskId}`;

    if (!taskMap.has(taskKey)) {
      const taskTypeHint = pickValue(row, ["jstype", "type", "widget_type"]);
      taskMap.set(taskKey, {
        externalTaskId: taskId,
        unitExternalId: unitId,
        externalLessonId: lessonId,
        index: pickNumber(row, ["index", "order"]) ?? rowIndex + 1,
        title: normalizeTaskTitle(row, taskId),
        taskTypeHint,
        results: [],
        widgetTypes: new Set<string>(),
        minIndex: pickNumber(row, ["index", "order"]) ?? rowIndex + 1,
        raw: rawRow,
      });
    }

    unitBuilder.taskKeys.add(taskKey);

    if (lessonBuilder) {
      lessonBuilder.taskKeys.add(taskKey);
    }

    const taskBuilder = taskMap.get(taskKey);
    if (!taskBuilder) {
      return;
    }

    if (!taskBuilder.taskTypeHint) {
      taskBuilder.taskTypeHint = pickValue(row, ["jstype", "type", "widget_type"]);
    }

    const resultItem = buildResultItem(row, taskId, taskBuilder.results.length + 1);
    if (resultItem) {
      taskBuilder.results.push(resultItem);
    }

    const widgetType =
      typeof resultItem?.data === "object" &&
      resultItem.data !== null &&
      !Array.isArray(resultItem.data) &&
      typeof (resultItem.data as RecordLike).type === "string"
        ? String((resultItem.data as RecordLike).type)
        : "";

    if (widgetType) {
      taskBuilder.widgetTypes.add(widgetType);
    }

    const rowIndexValue = pickNumber(row, ["index", "order"]);
    if (rowIndexValue !== null) {
      taskBuilder.minIndex = Math.min(taskBuilder.minIndex, rowIndexValue);
    }

    const normalizedTitle = normalizeTaskTitle(row, taskId);
    if (isGenericTaskTitle(taskBuilder.title, taskId) && normalizedTitle) {
      taskBuilder.title = normalizedTitle;
    }
  });

  const units: NormalizedUnit[] = Array.from(unitMap.values()).map((entry) => ({
    externalUnitId: entry.externalUnitId,
    name: entry.name,
    imageUrl: entry.imageUrl,
    genre: null,
    raw: entry.raw,
    lessonCount: entry.lessonKeys.size,
    taskCount: entry.taskKeys.size,
  }));

  const lessons: NormalizedLesson[] = Array.from(lessonMap.values()).map((entry) => ({
    externalLessonId: entry.externalLessonId,
    unitExternalId: entry.unitExternalId,
    lid: entry.lid,
    name: entry.name,
    imageUrl: entry.imageUrl,
    raw: entry.raw,
    taskCount: entry.taskKeys.size,
  }));

  const tasks: NormalizedTask[] = Array.from(taskMap.values())
    .map((entry) => {
      const payload = {
        count: entry.results.length,
        results: entry.results,
      };

      const widgetTypes = Array.from(entry.widgetTypes);
      const widgetHint = widgetTypes.length > 0 ? ` (${widgetTypes.slice(0, 3).join(", ")})` : "";
      const title =
        isGenericTaskTitle(entry.title, entry.externalTaskId) && widgetTypes.length > 0
          ? `${entry.title}${widgetHint}`
          : entry.title;

      return {
        externalTaskId: entry.externalTaskId,
        unitExternalId: entry.unitExternalId,
        externalLessonId: entry.externalLessonId,
        index: entry.minIndex,
        title,
        taskType: resolveTaskType(entry.taskTypeHint, widgetTypes),
        widgetTypes,
        payloadItemCount: entry.results.length,
        payload,
        raw: {
          ...entry.raw,
          payload,
        },
      };
    })
    .sort((left, right) => {
      const lessonCompare = left.externalLessonId.localeCompare(right.externalLessonId, "he");
      if (lessonCompare !== 0) {
        return lessonCompare;
      }

      if (left.index !== right.index) {
        return left.index - right.index;
      }

      return left.externalTaskId.localeCompare(right.externalTaskId, "he");
    });

  if (units.length === 0 || lessons.length === 0 || tasks.length === 0) {
    throw new Error("לא זוהו מספיק נתונים ליצירת היררכיה (יחידות/שיעורים/משימות).");
  }

  return {
    units,
    lessons,
    tasks,
    stats: {
      rowCount: rows.length,
      unitCount: units.length,
      lessonCount: lessons.length,
      taskCount: tasks.length,
      parseErrorCount: parsedRows.parseErrors.length,
      parseErrors: parsedRows.parseErrors,
    },
  };
}
