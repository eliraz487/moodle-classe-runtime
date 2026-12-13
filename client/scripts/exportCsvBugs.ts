import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import Papa from "papaparse";

type CsvRow = Record<string, string>;

type ParseErrorSummary = {
  type: string;
  code: string;
  message: string;
  row: number | null;
};

type TaskStats = {
  key: string;
  unitId: string;
  lessonId: string;
  taskId: string;
  rowCount: number;
  validDataTaskRows: number;
  validSharedTaskDataRows: number;
  unknownTypes: Set<string>;
};

type FileReport = {
  file: string;
  fileSizeBytes: number;
  headerCount: number;
  firstHeader: string;
  suspiciousHeaders: string[];
  parseErrorsCount: number;
  parseErrorsSample: ParseErrorSummary[];
  rowCount: number;
  rowsMissingHierarchyIds: number;
  rowsInvalidDataTaskJson: number;
  rowsInvalidSharedTaskDataJson: number;
  tasksTotal: number;
  tasksWithoutValidDataTask: number;
  tasksWithOnlySharedTaskData: number;
  tasksWithoutAnyPayload: number;
  tasksWithUnknownTypes: number;
  topUnknownTypes: Array<{ type: string; count: number }>;
  sampleOnlySharedTasks: string[];
  sampleNoPayloadTasks: string[];
};

const SUPPORTED_TYPES = new Set([
  "textParagraph1Question",
  "urlLinkQuestion",
  "videoQuestion",
  "splitScreen",
  "cloudTag",
  "studentOpenQuestion",
  "stickyNotes",
  "studentLikeDislike",
  "studentSekerQuestion",
  "studentItemMatchQuestion",
  "groupMatchQuestion",
  "tricider",
  "objectPlacement",
  "americanQuestion",
  "sharedTable",
  "markerQuestion",
  "textSelection_27",
  "wordBankWidget",
]);

function safeJson(value: string | undefined): unknown | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

function getString(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatTaskKey(unitId: string, lessonId: string, taskId: string): string {
  return `${unitId}:${lessonId}:${taskId}`;
}

function analyzeFile(filePath: string): FileReport {
  const bytes = readFileSync(filePath);
  const text = bytes.toString("utf8");
  const parsed = Papa.parse<CsvRow>(text, {
    header: true,
    skipEmptyLines: "greedy",
  });

  const rows = parsed.data.filter(
    (row) =>
      row &&
      Object.values(row).some(
        (value) => typeof value === "string" && value.trim().length > 0,
      ),
  );

  const headers = Object.keys(rows[0] ?? {});
  const firstHeader = headers[0] ?? "";
  const suspiciousHeaders = headers.filter(
    (header) =>
      !header ||
      header.includes("�") ||
      /[^\x20-\x7E_]/.test(header) ||
      header.startsWith("\uFEFF"),
  );

  const parseErrorsSample = parsed.errors.slice(0, 12).map((error) => ({
    type: error.type,
    code: error.code,
    message: error.message,
    row: typeof error.row === "number" ? error.row : null,
  }));

  let rowsMissingHierarchyIds = 0;
  let rowsInvalidDataTaskJson = 0;
  let rowsInvalidSharedTaskDataJson = 0;

  const taskMap = new Map<string, TaskStats>();
  const unknownTypeCounts = new Map<string, number>();

  for (const row of rows) {
    const unitId = getString(row.unitid) || getString(row.unitid2) || getString(row.unit_id);
    const lessonId = getString(row.lid) || getString(row.lesson_id) || getString(row.lessonId);
    const taskId =
      getString(row.tid) ||
      getString(row.task_id) ||
      getString(row.taskId) ||
      getString(row.sourceTask) ||
      getString(row.data_fk_id) ||
      getString(row.id);

    if (!unitId || !lessonId || !taskId) {
      rowsMissingHierarchyIds += 1;
      continue;
    }

    const key = formatTaskKey(unitId, lessonId, taskId);
    const current =
      taskMap.get(key) ??
      ({
        key,
        unitId,
        lessonId,
        taskId,
        rowCount: 0,
        validDataTaskRows: 0,
        validSharedTaskDataRows: 0,
        unknownTypes: new Set<string>(),
      } satisfies TaskStats);

    current.rowCount += 1;

    const dataTaskRaw = getString(row.data_task);
    const dataTaskParsed = safeJson(dataTaskRaw);
    const sharedRaw = getString(row.shared_taskdata);
    const sharedParsed = safeJson(sharedRaw);

    if (dataTaskRaw && dataTaskParsed === null) {
      rowsInvalidDataTaskJson += 1;
    }

    if (sharedRaw && sharedParsed === null) {
      rowsInvalidSharedTaskDataJson += 1;
    }

    if (isRecord(dataTaskParsed) && typeof dataTaskParsed.type === "string") {
      current.validDataTaskRows += 1;
      const type = dataTaskParsed.type.trim();
      if (type && !SUPPORTED_TYPES.has(type)) {
        current.unknownTypes.add(type);
        unknownTypeCounts.set(type, (unknownTypeCounts.get(type) ?? 0) + 1);
      }
    }

    if (isRecord(sharedParsed) && typeof sharedParsed.type === "string") {
      current.validSharedTaskDataRows += 1;
    }

    taskMap.set(key, current);
  }

  const tasks = Array.from(taskMap.values());
  const onlySharedTasks = tasks.filter(
    (task) => task.validDataTaskRows === 0 && task.validSharedTaskDataRows > 0,
  );
  const noPayloadTasks = tasks.filter(
    (task) => task.validDataTaskRows === 0 && task.validSharedTaskDataRows === 0,
  );
  const unknownTypeTasks = tasks.filter((task) => task.unknownTypes.size > 0);

  const topUnknownTypes = Array.from(unknownTypeCounts.entries())
    .sort((left, right) => right[1] - left[1])
    .slice(0, 15)
    .map(([type, count]) => ({ type, count }));

  return {
    file: basename(filePath),
    fileSizeBytes: bytes.length,
    headerCount: headers.length,
    firstHeader,
    suspiciousHeaders,
    parseErrorsCount: parsed.errors.length,
    parseErrorsSample,
    rowCount: rows.length,
    rowsMissingHierarchyIds,
    rowsInvalidDataTaskJson,
    rowsInvalidSharedTaskDataJson,
    tasksTotal: tasks.length,
    tasksWithoutValidDataTask: tasks.filter((task) => task.validDataTaskRows === 0).length,
    tasksWithOnlySharedTaskData: onlySharedTasks.length,
    tasksWithoutAnyPayload: noPayloadTasks.length,
    tasksWithUnknownTypes: unknownTypeTasks.length,
    topUnknownTypes,
    sampleOnlySharedTasks: onlySharedTasks.slice(0, 12).map((task) => task.key),
    sampleNoPayloadTasks: noPayloadTasks.slice(0, 12).map((task) => task.key),
  };
}

function buildMarkdown(reports: FileReport[]): string {
  const lines: string[] = [];
  lines.push("# CSV QA Bug Report");
  lines.push("");
  lines.push(`נוצר בתאריך: ${new Date().toISOString()}`);
  lines.push("");

  for (const report of reports) {
    lines.push(`## ${report.file}`);
    lines.push("");
    lines.push("- גודל קובץ (bytes): " + report.fileSizeBytes);
    lines.push("- שורות נתונים: " + report.rowCount);
    lines.push("- מספר כותרות: " + report.headerCount);
    lines.push("- שגיאות parser: " + report.parseErrorsCount);
    lines.push("- שורות עם מזהים חסרים (unit/lid/tid): " + report.rowsMissingHierarchyIds);
    lines.push("- שורות עם JSON לא תקין ב-`data_task`: " + report.rowsInvalidDataTaskJson);
    lines.push("- שורות עם JSON לא תקין ב-`shared_taskdata`: " + report.rowsInvalidSharedTaskDataJson);
    lines.push("- משימות כוללות: " + report.tasksTotal);
    lines.push("- משימות ללא `data_task` תקין: " + report.tasksWithoutValidDataTask);
    lines.push("- משימות שיש להן רק `shared_taskdata`: " + report.tasksWithOnlySharedTaskData);
    lines.push("- משימות ללא payload בכלל: " + report.tasksWithoutAnyPayload);
    lines.push("- משימות עם סוג widget לא נתמך: " + report.tasksWithUnknownTypes);
    lines.push("");

    if (report.suspiciousHeaders.length > 0) {
      lines.push("### Headers חשודים");
      lines.push("");
      report.suspiciousHeaders.slice(0, 12).forEach((header) => {
        lines.push(`- \`${header}\``);
      });
      lines.push("");
    }

    if (report.parseErrorsSample.length > 0) {
      lines.push("### דוגמאות שגיאות parser");
      lines.push("");
      report.parseErrorsSample.forEach((entry) => {
        const rowText = entry.row === null ? "N/A" : String(entry.row + 1);
        lines.push(
          `- row=${rowText} type=${entry.type} code=${entry.code} message=${entry.message}`,
        );
      });
      lines.push("");
    }

    if (report.topUnknownTypes.length > 0) {
      lines.push("### סוגי widget לא נתמכים (Top)");
      lines.push("");
      report.topUnknownTypes.forEach((entry) => {
        lines.push(`- \`${entry.type}\`: ${entry.count}`);
      });
      lines.push("");
    }

    if (report.sampleOnlySharedTasks.length > 0) {
      lines.push("### דוגמאות משימות עם `shared_taskdata` בלבד");
      lines.push("");
      report.sampleOnlySharedTasks.forEach((taskKey) => {
        lines.push(`- ${taskKey}`);
      });
      lines.push("");
    }

    if (report.sampleNoPayloadTasks.length > 0) {
      lines.push("### דוגמאות משימות ללא payload");
      lines.push("");
      report.sampleNoPayloadTasks.forEach((taskKey) => {
        lines.push(`- ${taskKey}`);
      });
      lines.push("");
    }
  }

  return lines.join("\n");
}

function main() {
  const args = process.argv.slice(2);
  const downloadsDir = resolve(homedir(), "Downloads");
  const files =
    args.length > 0
      ? args
      : [
          resolve(downloadsDir, "list_tasks_chemed.csv"),
          resolve(downloadsDir, "list_tasks_mamlachty.csv"),
        ];

  const reports = files.map((filePath) => analyzeFile(filePath));

  const jsonPath = resolve(process.cwd(), "temp", "csv-bugs-report.json");
  const mdPath = resolve(process.cwd(), "temp", "csv-bugs-report.md");

  mkdirSync(dirname(jsonPath), { recursive: true });
  writeFileSync(jsonPath, JSON.stringify(reports, null, 2), "utf8");
  writeFileSync(mdPath, buildMarkdown(reports), "utf8");

  console.log("נוצרו קבצי QA:");
  console.log(jsonPath);
  console.log(mdPath);
}

main();
