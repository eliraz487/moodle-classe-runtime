import Papa from "papaparse";
import type {
  CsvParseError,
  CsvSourceStats,
  Lesson,
  Task,
  Unit,
} from "../types/domain";

type CsvRow = Record<string, string>;
type RecordLike = Record<string, unknown>;

type UnitBuilder = {
  unit: Unit;
  lessonKeys: Set<string>;
  taskKeys: Set<string>;
};

type LessonBuilder = {
  lesson: Lesson;
  taskKeys: Set<string>;
};

type TaskBuilder = {
  task: Task;
  results: RecordLike[];
  widgetTypes: Set<string>;
  minIndex: number;
};

type ParsedRows = {
  rows: CsvRow[];
  parseErrors: CsvParseError[];
};

export type CsvHierarchy = {
  units: Unit[];
  lessons: Lesson[];
  tasks: Task[];
  stats: CsvSourceStats;
};

const BLANK_HEADER_PATTERN = /^_+\d*$/;
const STRUCTURED_IDENTIFIER_PATTERN = /^[A-Za-z0-9:_-]+$/;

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

function pickNumber(row: CsvRow, keys: string[]): number | null {
  const value = pickValue(row, keys);
  if (!value) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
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

function parseCsvRows(file: File): Promise<ParsedRows> {
  return new Promise((resolve, reject) => {
    Papa.parse<CsvRow>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (header) => normalizeHeaderName(header),
      complete: (result) => {
        const cleanedRows = result.data
          .map((row) => normalizeCsvRow(row))
          .filter(
            (row) =>
              row &&
              Object.values(row).some(
                (value) => typeof value === "string" && value.trim().length > 0,
              ),
          );

        if (cleanedRows.length === 0) {
          const firstError = result.errors[0];
          if (firstError) {
            const row =
              typeof firstError.row === "number"
                ? ` בשורה ${firstError.row + 2}`
                : "";
            reject(new Error(`שגיאה בקריאת CSV${row}: ${firstError.message}`));
            return;
          }

          reject(new Error("הקובץ ריק או שאינו כולל שורות נתונים."));
          return;
        }

        const parseErrors: CsvParseError[] = result.errors.map((error) => ({
          type: error.type,
          code: error.code,
          message: error.message,
          row: typeof error.row === "number" ? error.row : null,
        }));

        resolve({
          rows: cleanedRows,
          parseErrors,
        });
      },
      error: (error) => {
        reject(new Error(`קריאת CSV נכשלה: ${error.message}`));
      },
    });
  });
}

export async function parseCsvHierarchy(file: File): Promise<CsvHierarchy> {
  const parsedRows = await parseCsvRows(file);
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

    const lessonLid = pickNumber(row, ["lid", "lesson_id", "lessonId"]);
    if (lessonLid === null) {
      return;
    }

    const unitName =
      pickValue(row, ["unit_name", "unitName", "unitname"]) || `יחידה ${unitId}`;
    const unitImage = pickValue(row, ["unit_image"]);

    if (!unitMap.has(unitId)) {
      unitMap.set(unitId, {
        unit: {
          id: unitId,
          name: unitName,
          imageUrl: unitImage || undefined,
          raw: rawRow,
        },
        lessonKeys: new Set<string>(),
        taskKeys: new Set<string>(),
      });
    }

    const unitBuilder = unitMap.get(unitId);
    if (!unitBuilder) {
      return;
    }

    const lessonId = pickValue(row, ["lesson_id", "lid"]) || String(lessonLid);
    const lessonName =
      pickValue(row, ["lesson_name", "lessonName"]) || `שיעור ${lessonId}`;
    const lessonImage = pickValue(row, ["lesson_image"]);
    const lessonKey = `${unitId}:${lessonId}`;

    if (!lessonMap.has(lessonKey)) {
        lessonMap.set(lessonKey, {
          lesson: {
            id: lessonId,
            index: lessonLid,
            lid: lessonLid,
            name: lessonName,
            unitId,
            imageUrl: lessonImage || undefined,
          raw: rawRow,
        },
        taskKeys: new Set<string>(),
      });
    }

    unitBuilder.lessonKeys.add(lessonKey);

    const taskId = pickTaskId(row, lessonId, rowIndex);

    const taskKey = `${lessonKey}:${taskId}`;

    if (!taskMap.has(taskKey)) {
      taskMap.set(taskKey, {
        task: {
          id: taskId,
          index: pickNumber(row, ["index", "order"]) ?? rowIndex + 1,
          title: normalizeTaskTitle(row, taskId),
          lessonId,
          raw: rawRow,
        },
        results: [],
        widgetTypes: new Set<string>(),
        minIndex: pickNumber(row, ["index", "order"]) ?? rowIndex + 1,
      });
    }

    unitBuilder.taskKeys.add(taskKey);

    const lessonBuilder = lessonMap.get(lessonKey);
    if (lessonBuilder) {
      lessonBuilder.taskKeys.add(taskKey);
    }

    const taskBuilder = taskMap.get(taskKey);
    if (!taskBuilder) {
      return;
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
    if (isGenericTaskTitle(taskBuilder.task.title, taskId) && normalizedTitle) {
      taskBuilder.task.title = normalizedTitle;
    }
  });

  const units = Array.from(unitMap.values()).map((entry) => ({
    ...entry.unit,
    lessonCount: entry.lessonKeys.size,
    taskCount: entry.taskKeys.size,
  }));

  const lessons = Array.from(lessonMap.values()).map((entry) => ({
    ...entry.lesson,
    taskCount: entry.taskKeys.size,
  }));

  const tasks = Array.from(taskMap.values())
    .map((entry) => {
      const payload = {
        count: entry.results.length,
        results: entry.results,
      };

      const widgetTypes = Array.from(entry.widgetTypes);
      const widgetHint =
        widgetTypes.length > 0 ? ` (${widgetTypes.slice(0, 3).join(", ")})` : "";
      const title =
        isGenericTaskTitle(entry.task.title, entry.task.id) &&
        widgetTypes.length > 0
          ? `${entry.task.title}${widgetHint}`
          : entry.task.title;

      return {
        ...entry.task,
        index: entry.minIndex,
        title,
        widgetTypes,
        payloadItemCount: entry.results.length,
        raw: {
          ...entry.task.raw,
          payload,
        },
      };
    })
    .sort((left, right) => {
      const lessonCompare = String(left.lessonId).localeCompare(String(right.lessonId), "he");
      if (lessonCompare !== 0) {
        return lessonCompare;
      }

      if (left.index !== right.index) {
        return left.index - right.index;
      }

      return String(left.id).localeCompare(String(right.id), "he");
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
