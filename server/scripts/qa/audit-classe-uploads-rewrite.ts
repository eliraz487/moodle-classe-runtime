import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  renderPayloadToHtmlItems,
  type Payload,
} from "../../src/class-e-to-html/renderPayloadToHtml";

type DatasetTarget = {
  datasetId: "classe-live" | "classe-library-3";
  expectedUploadsBase: string;
  lessonsPerUnit: number;
  unitLimit: number;
};

type UnitEntry = {
  id: string;
  name: string;
};

type LessonEntry = {
  id: string;
  name: string;
  taskCount: number | null;
};

type TaskEntry = {
  id: string;
};

type PayloadResponse = {
  payloads?: Payload[];
  rejected?: Array<{ taskId: string; reason: string }>;
  sourcePayloads?: unknown[];
};

type LessonAudit = {
  datasetId: string;
  unitId: string;
  unitName: string;
  lessonId: string;
  lessonName: string;
  taskCount: number;
  payloadCount: number;
  rejectedCount: number;
  renderedItemCount: number;
  renderedQuestionItemCount: number;
  renderedContentItemCount: number;
  sourceOldCount: number;
  renderedQuestionOldCount: number;
  renderedContentOldCount: number;
  renderedExpectedBaseCount: number;
  passed: boolean;
  failureExamples: string[];
};

type DatasetAuditSummary = {
  datasetId: string;
  unitCountScanned: number;
  lessonCountScanned: number;
  lessonCountPassed: number;
  lessonCountFailed: number;
  lessonsWithSourceOldUploads: number;
  sourceOldCount: number;
  renderedOldCount: number;
  renderedExpectedBaseCount: number;
};

type AuditReport = {
  generatedAt: string;
  apiBaseUrl: string;
  targets: DatasetTarget[];
  summary: {
    lessonCountScanned: number;
    lessonCountPassed: number;
    lessonCountFailed: number;
    sourceOldCount: number;
    renderedOldCount: number;
    renderedExpectedBaseCount: number;
  };
  datasets: DatasetAuditSummary[];
  lessons: LessonAudit[];
};

const API_BASE_URL = String(process.env.QA_API_BASE_URL ?? "http://127.0.0.1:3002").replace(
  /\/+$/,
  "",
);
const TARGETS: DatasetTarget[] = [
  {
    datasetId: "classe-live",
    expectedUploadsBase: "https://lomdot.education.gov.il/sulamot/tenlamilim/uploads/",
    unitLimit: Number(process.env.QA_UPLOADS_AUDIT_LIVE_UNITS ?? "5"),
    lessonsPerUnit: Number(process.env.QA_UPLOADS_AUDIT_LIVE_LESSONS_PER_UNIT ?? "2"),
  },
  {
    datasetId: "classe-library-3",
    expectedUploadsBase: "https://lomdot.education.gov.il/sulamot/glishatruach/uploads/",
    unitLimit: Number(process.env.QA_UPLOADS_AUDIT_LIBRARY_UNITS ?? "5"),
    lessonsPerUnit: Number(process.env.QA_UPLOADS_AUDIT_LIBRARY_LESSONS_PER_UNIT ?? "2"),
  },
];
const OLD_UPLOADS_PATTERN = /https?:\/\/www\.classe\.world\/uploads\//gi;
const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const OUTPUT_FILE = path.resolve(
  REPO_ROOT,
  "server",
  "output",
  "automation",
  "classe-uploads-rewrite-audit.json",
);

function createCountPattern(input: string | RegExp): RegExp {
  if (input instanceof RegExp) {
    return new RegExp(input.source, input.flags.includes("g") ? input.flags : `${input.flags}g`);
  }

  const escaped = input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escaped, "gi");
}

function countMatches(text: string, input: string | RegExp): number {
  if (!text) {
    return 0;
  }

  return text.match(createCountPattern(input))?.length ?? 0;
}

function collectStringOccurrences(value: unknown, input: string | RegExp): number {
  if (typeof value === "string") {
    return countMatches(value, input);
  }

  if (Array.isArray(value)) {
    return value.reduce((total, entry) => total + collectStringOccurrences(entry, input), 0);
  }

  if (value && typeof value === "object") {
    return Object.values(value).reduce(
      (total, entry) => total + collectStringOccurrences(entry, input),
      0,
    );
  }

  return 0;
}

function collectFailureExamples(renderedHtml: string): string[] {
  const matches = renderedHtml.match(createCountPattern(OLD_UPLOADS_PATTERN)) ?? [];
  return matches.slice(0, 5);
}

async function fetchJson<T>(pathname: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${pathname}`, init);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to reach ${API_BASE_URL}. Start the server first. ${message}`);
  }

  const text = await response.text();
  const body = text ? (JSON.parse(text) as T) : (null as T);
  if (!response.ok) {
    throw new Error(`Request failed ${response.status} for ${pathname}: ${text}`);
  }

  return body;
}

async function listUnits(datasetId: string): Promise<UnitEntry[]> {
  const body = await fetchJson<Array<Record<string, unknown>>>(
    `/datasets/${encodeURIComponent(datasetId)}/units`,
  );

  return body
    .map((entry) => ({
      id: String(entry.id ?? "").trim(),
      name: String(entry.name ?? `Unit ${String(entry.id ?? "").trim()}`),
    }))
    .filter((entry) => entry.id);
}

async function listLessons(datasetId: string, unitId: string): Promise<LessonEntry[]> {
  const body = await fetchJson<Array<Record<string, unknown>>>(
    `/datasets/${encodeURIComponent(datasetId)}/units/${encodeURIComponent(unitId)}/lessons`,
  );

  return body
    .map((entry) => ({
      id: String(entry.id ?? "").trim(),
      name: String(entry.name ?? `Lesson ${String(entry.id ?? "").trim()}`),
      taskCount:
        typeof entry.taskCount === "number" && Number.isFinite(entry.taskCount)
          ? entry.taskCount
          : null,
    }))
    .filter((entry) => entry.id);
}

async function listTasks(datasetId: string, lessonId: string): Promise<TaskEntry[]> {
  const body = await fetchJson<Array<Record<string, unknown>>>(
    `/datasets/${encodeURIComponent(datasetId)}/lessons/${encodeURIComponent(lessonId)}/tasks`,
  );

  return body
    .map((entry) => ({
      id: String(entry.id ?? "").trim(),
    }))
    .filter((entry) => entry.id);
}

async function getTaskPayloads(datasetId: string, lessonId: string, taskIds: string[]) {
  return fetchJson<PayloadResponse>(
    `/datasets/${encodeURIComponent(datasetId)}/tasks/payloads`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        taskIds,
        lessonId,
        useClasseLive: datasetId === "classe-live",
      }),
    },
  );
}

async function auditLesson(
  target: DatasetTarget,
  unit: UnitEntry,
  lesson: LessonEntry,
): Promise<LessonAudit | null> {
  try {
    const tasks = await listTasks(target.datasetId, lesson.id);
    if (!tasks.length) {
      return null;
    }

    const payloadResponse = await getTaskPayloads(
      target.datasetId,
      lesson.id,
      tasks.map((task) => task.id),
    );
    const payloads = Array.isArray(payloadResponse.payloads) ? payloadResponse.payloads : [];
    if (!payloads.length) {
      return null;
    }

    const sourcePayloads = Array.isArray(payloadResponse.sourcePayloads)
      ? payloadResponse.sourcePayloads
      : payloads;
    const renderedItems = (
      await Promise.all(
        payloads.map((payload) => renderPayloadToHtmlItems(payload, { datasetId: target.datasetId })),
      )
    ).flat();

    const renderedQuestionHtml = renderedItems
      .filter((item) => item.area === 1)
      .map((item) => item.normalHtml)
      .join("\n");
    const renderedContentHtml = renderedItems
      .filter((item) => item.area !== 1)
      .map((item) => item.normalHtml)
      .join("\n");
    const renderedCombinedHtml = [renderedQuestionHtml, renderedContentHtml]
      .filter(Boolean)
      .join("\n");

    const renderedQuestionOldCount = countMatches(renderedQuestionHtml, OLD_UPLOADS_PATTERN);
    const renderedContentOldCount = countMatches(renderedContentHtml, OLD_UPLOADS_PATTERN);
    const renderedExpectedBaseCount = countMatches(
      renderedCombinedHtml,
      target.expectedUploadsBase,
    );

    return {
      datasetId: target.datasetId,
      unitId: unit.id,
      unitName: unit.name,
      lessonId: lesson.id,
      lessonName: lesson.name,
      taskCount: tasks.length,
      payloadCount: payloads.length,
      rejectedCount: Array.isArray(payloadResponse.rejected) ? payloadResponse.rejected.length : 0,
      renderedItemCount: renderedItems.length,
      renderedQuestionItemCount: renderedItems.filter((item) => item.area === 1).length,
      renderedContentItemCount: renderedItems.filter((item) => item.area !== 1).length,
      sourceOldCount: collectStringOccurrences(sourcePayloads, OLD_UPLOADS_PATTERN),
      renderedQuestionOldCount,
      renderedContentOldCount,
      renderedExpectedBaseCount,
      passed: renderedQuestionOldCount === 0 && renderedContentOldCount === 0,
      failureExamples: collectFailureExamples(renderedCombinedHtml),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(
      `Skipping ${target.datasetId} unit=${unit.id} lesson=${lesson.id}: ${message}`,
    );
    return null;
  }
}

async function collectDatasetLessons(target: DatasetTarget): Promise<LessonAudit[]> {
  const units = await listUnits(target.datasetId);
  const collected: LessonAudit[] = [];
  let acceptedUnits = 0;

  for (const unit of units) {
    if (acceptedUnits >= target.unitLimit) {
      break;
    }

    let lessons: LessonEntry[] = [];
    try {
      lessons = await listLessons(target.datasetId, unit.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Skipping unit ${target.datasetId}:${unit.id}: ${message}`);
      continue;
    }
    const eligibleLessons = lessons.filter(
      (lesson) => lesson.taskCount === null || lesson.taskCount > 0,
    );
    const sampledLessons: LessonAudit[] = [];

    for (const lesson of eligibleLessons) {
      if (sampledLessons.length >= target.lessonsPerUnit) {
        break;
      }

      const audit = await auditLesson(target, unit, lesson);
      if (!audit) {
        continue;
      }

      sampledLessons.push(audit);
    }

    if (sampledLessons.length > 0) {
      acceptedUnits += 1;
      collected.push(...sampledLessons);
    }
  }

  return collected;
}

function buildDatasetSummary(target: DatasetTarget, lessons: LessonAudit[]): DatasetAuditSummary {
  return {
    datasetId: target.datasetId,
    unitCountScanned: new Set(lessons.map((lesson) => lesson.unitId)).size,
    lessonCountScanned: lessons.length,
    lessonCountPassed: lessons.filter((lesson) => lesson.passed).length,
    lessonCountFailed: lessons.filter((lesson) => !lesson.passed).length,
    lessonsWithSourceOldUploads: lessons.filter((lesson) => lesson.sourceOldCount > 0).length,
    sourceOldCount: lessons.reduce((total, lesson) => total + lesson.sourceOldCount, 0),
    renderedOldCount: lessons.reduce(
      (total, lesson) => total + lesson.renderedQuestionOldCount + lesson.renderedContentOldCount,
      0,
    ),
    renderedExpectedBaseCount: lessons.reduce(
      (total, lesson) => total + lesson.renderedExpectedBaseCount,
      0,
    ),
  };
}

async function main(): Promise<void> {
  await fetchJson("/datasets");

  const allLessons: LessonAudit[] = [];
  const datasetSummaries: DatasetAuditSummary[] = [];

  for (const target of TARGETS) {
    const lessons = await collectDatasetLessons(target);
    allLessons.push(...lessons);
    datasetSummaries.push(buildDatasetSummary(target, lessons));
  }

  const report: AuditReport = {
    generatedAt: new Date().toISOString(),
    apiBaseUrl: API_BASE_URL,
    targets: TARGETS,
    summary: {
      lessonCountScanned: allLessons.length,
      lessonCountPassed: allLessons.filter((lesson) => lesson.passed).length,
      lessonCountFailed: allLessons.filter((lesson) => !lesson.passed).length,
      sourceOldCount: allLessons.reduce((total, lesson) => total + lesson.sourceOldCount, 0),
      renderedOldCount: allLessons.reduce(
        (total, lesson) => total + lesson.renderedQuestionOldCount + lesson.renderedContentOldCount,
        0,
      ),
      renderedExpectedBaseCount: allLessons.reduce(
        (total, lesson) => total + lesson.renderedExpectedBaseCount,
        0,
      ),
    },
    datasets: datasetSummaries,
    lessons: allLessons,
  };

  mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  writeFileSync(OUTPUT_FILE, JSON.stringify(report, null, 2), "utf8");

  console.log(`Uploads rewrite audit written to ${OUTPUT_FILE}`);
  console.log(JSON.stringify(report.summary, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
