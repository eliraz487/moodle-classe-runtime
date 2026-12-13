import type {
  DatasetStatusDetails,
  DatasetSummary,
  Lesson,
  Task,
  TaskPayloadResponse,
  Unit,
} from "../../types/domain";

type DatasetApiClientConfig = {
  baseUrl: string;
};

type FetchUnitsOptions = {
  externalUnitIdQuery?: string;
};

type TaskPayloadFetchOptions = {
  useClasseLive?: boolean;
  classeUsername?: string;
  classePassword?: string;
  lessonId?: string;
};

const API_NAMESPACE = "/api";
const idCollator = new Intl.Collator("he", {
  numeric: true,
  sensitivity: "base",
});

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`Internal API error ${response.status}: ${text || response.statusText}`);
  }

  if (!text.trim()) {
    return null as T;
  }

  return JSON.parse(text) as T;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return {};
}

function pickFirstValue(
  recordValue: Record<string, unknown>,
  keys: string[],
): unknown {
  for (const key of keys) {
    if (key in recordValue) {
      return recordValue[key];
    }
  }

  return undefined;
}

function normalizeImageUrl(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  if (!trimmed) {
    return undefined;
  }

  const withProtocol = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;

  try {
    const parsed = new URL(withProtocol);

    if (
      parsed.protocol === "http:" &&
      /(^|\.)classe\.world$/i.test(parsed.hostname)
    ) {
      parsed.protocol = "https:";
    }

    return parsed.toString();
  } catch {
    return undefined;
  }
}

function normalizeSortValue(value: string | undefined): string {
  return value?.trim() ?? "";
}

function compareSortValues(left: string, right: string): number {
  if (!left && !right) {
    return 0;
  }

  if (!left) {
    return 1;
  }

  if (!right) {
    return -1;
  }

  const leftAsNumber = Number(left);
  const rightAsNumber = Number(right);

  if (Number.isFinite(leftAsNumber) && Number.isFinite(rightAsNumber)) {
    return leftAsNumber - rightAsNumber;
  }

  return idCollator.compare(left, right);
}

function comparePreferredId(
  leftPreferred: string | undefined,
  leftFallback: string,
  rightPreferred: string | undefined,
  rightFallback: string,
): number {
  const leftPreferredValue = normalizeSortValue(leftPreferred);
  const rightPreferredValue = normalizeSortValue(rightPreferred);

  if (leftPreferredValue && rightPreferredValue) {
    const byPreferredId = compareSortValues(leftPreferredValue, rightPreferredValue);
    if (byPreferredId !== 0) {
      return byPreferredId;
    }

    return compareSortValues(
      normalizeSortValue(leftFallback),
      normalizeSortValue(rightFallback),
    );
  }

  if (leftPreferredValue && !rightPreferredValue) {
    return -1;
  }

  if (!leftPreferredValue && rightPreferredValue) {
    return 1;
  }

  return compareSortValues(
    normalizeSortValue(leftFallback),
    normalizeSortValue(rightFallback),
  );
}

function normalizePositiveInteger(value: number | undefined): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    return null;
  }

  return value;
}

function normalizeNullableCount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }

  return parsed;
}

function compareLessonsByBusinessId(left: Lesson, right: Lesson): number {
  const leftLid = normalizePositiveInteger(left.lid);
  const rightLid = normalizePositiveInteger(right.lid);

  if (leftLid !== null && rightLid !== null) {
    if (leftLid !== rightLid) {
      return leftLid - rightLid;
    }
  } else if (leftLid !== null) {
    return -1;
  } else if (rightLid !== null) {
    return 1;
  }

  return comparePreferredId(
    left.externalLessonId,
    left.id,
    right.externalLessonId,
    right.id,
  );
}

function compareLessonsBySiteOrder(left: Lesson, right: Lesson): number {
  const leftIndex = normalizePositiveInteger(left.index);
  const rightIndex = normalizePositiveInteger(right.index);

  if (leftIndex !== null && rightIndex !== null) {
    if (leftIndex !== rightIndex) {
      return leftIndex - rightIndex;
    }
  } else if (leftIndex !== null) {
    return -1;
  } else if (rightIndex !== null) {
    return 1;
  }

  return compareLessonsByBusinessId(left, right);
}

function normalizeUnit(value: unknown): Unit | null {
  const recordValue = asRecord(value);
  const id = String(recordValue.id ?? "");
  if (!id) {
    return null;
  }

  const rawGenre = pickFirstValue(recordValue, ["genre"]);
  const genre = typeof rawGenre === "string" ? rawGenre.trim() : "";
  const rawCategoryName = pickFirstValue(recordValue, [
    "categoryName",
    "category_name",
    "category",
  ]);
  const categoryName =
    typeof rawCategoryName === "string" && rawCategoryName.trim()
      ? rawCategoryName.trim()
      : "";
  const rawWorkTitle = pickFirstValue(recordValue, ["workTitle", "work_title"]);
  const workTitle =
    typeof rawWorkTitle === "string" && rawWorkTitle.trim()
      ? rawWorkTitle.trim()
      : "";

  return {
    categoryName: categoryName || undefined,
    cluster:
      typeof recordValue.cluster === "string" && recordValue.cluster.trim()
        ? recordValue.cluster.trim()
        : undefined,
    id,
    externalUnitId: String(recordValue.externalUnitId ?? ""),
    genre: genre || undefined,
    pair:
      typeof recordValue.pair === "string" && recordValue.pair.trim()
        ? recordValue.pair.trim()
        : undefined,
    name: String(recordValue.name ?? `יחידה ${id}`),
    workTitle: workTitle || undefined,
    imageUrl: normalizeImageUrl(
      pickFirstValue(recordValue, ["imageUrl", "image_url", "unit_image", "image"]),
    ),
    lessonCount: normalizeNullableCount(recordValue.lessonCount),
    taskCount: normalizeNullableCount(recordValue.taskCount),
    raw: recordValue,
  };
}

function normalizeLesson(value: unknown): Lesson | null {
  const recordValue = asRecord(value);
  const id = String(recordValue.id ?? "");
  if (!id) {
    return null;
  }

  const lidParsed = Number(recordValue.lid ?? 0);
  const indexParsed = Number(recordValue.index ?? lidParsed);

  return {
    id,
    unitId:
      typeof recordValue.unitId === "string" && recordValue.unitId.trim()
        ? String(recordValue.unitId)
        : undefined,
    externalLessonId: String(recordValue.externalLessonId ?? ""),
    index: Number.isFinite(indexParsed) ? indexParsed : 0,
    lid: Number.isFinite(lidParsed) ? lidParsed : 0,
    lessonSectionType:
      typeof recordValue.lessonSectionType === "string" &&
      recordValue.lessonSectionType.trim()
        ? recordValue.lessonSectionType.trim()
        : null,
    lessonSectionTypeKey:
      typeof recordValue.lessonSectionTypeKey === "string" &&
      recordValue.lessonSectionTypeKey.trim()
        ? recordValue.lessonSectionTypeKey.trim()
        : null,
    name: String(recordValue.name ?? `שיעור ${id}`),
    imageUrl: normalizeImageUrl(
      pickFirstValue(recordValue, [
        "imageUrl",
        "image_url",
        "lesson_image",
        "unit_image",
        "image",
      ]),
    ),
    taskCount: normalizeNullableCount(recordValue.taskCount),
    raw: recordValue,
  };
}

function normalizeTask(value: unknown): Task | null {
  const recordValue = asRecord(value);
  const id = String(recordValue.id ?? "");
  if (!id) {
    return null;
  }

  const indexParsed = Number(recordValue.index ?? 0);

  return {
    id,
    externalTaskId: String(recordValue.externalTaskId ?? ""),
    index: Number.isFinite(indexParsed) ? indexParsed : 0,
    title: String(recordValue.title ?? `משימה ${id}`),
    taskType: String(recordValue.taskType ?? "unknown"),
    widgetTypes: Array.isArray(recordValue.widgetTypes)
      ? recordValue.widgetTypes.map((entry) => String(entry))
      : [],
    payloadItemCount: Number(recordValue.payloadItemCount ?? 0),
    raw: recordValue,
  };
}

export function createDatasetsApiClient(config: DatasetApiClientConfig) {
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

  async function listDatasets(): Promise<DatasetSummary[]> {
    const response = await fetch(buildApiPath("/datasets"));
    return parseJsonResponse<DatasetSummary[]>(response);
  }

  async function getDatasetStatus(datasetId: string): Promise<DatasetStatusDetails> {
    const response = await fetch(
      buildApiPath(`/datasets/${encodeURIComponent(datasetId)}/status`),
    );
    return parseJsonResponse<DatasetStatusDetails>(response);
  }

  async function deleteDataset(datasetId: string): Promise<void> {
    const response = await fetch(
      buildApiPath(`/datasets/${encodeURIComponent(datasetId)}`),
      {
        method: "DELETE",
      },
    );

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Internal API error ${response.status}: ${text || response.statusText}`);
    }
  }

  async function fetchUnits(
    datasetId: string,
    options?: FetchUnitsOptions,
  ): Promise<Unit[]> {
    const searchParams = new URLSearchParams();
    const normalizedExternalUnitId = (options?.externalUnitIdQuery ?? "").trim();
    if (normalizedExternalUnitId) {
      searchParams.set("externalUnitId", normalizedExternalUnitId);
    }

    const unitsPath = `/datasets/${encodeURIComponent(datasetId)}/units`;
    const unitsEndpoint = searchParams.size > 0
      ? `${unitsPath}?${searchParams.toString()}`
      : unitsPath;

    const response = await fetch(
      buildApiPath(unitsEndpoint),
    );
    const raw = await parseJsonResponse<unknown[]>(response);
    const units = raw.map(normalizeUnit).filter((unit): unit is Unit => unit !== null);

    return units.sort((left, right) => {
      const byUnitId = comparePreferredId(
        left.externalUnitId,
        left.id,
        right.externalUnitId,
        right.id,
      );

      if (byUnitId !== 0) {
        return byUnitId;
      }
      return 0;
    });
  }

  async function fetchLessons(datasetId: string, unitId: string): Promise<Lesson[]> {
    const response = await fetch(
      buildApiPath(
        `/datasets/${encodeURIComponent(datasetId)}/units/${encodeURIComponent(unitId)}/lessons`,
      ),
    );
    const raw = await parseJsonResponse<unknown[]>(response);
    const lessons = raw
      .map(normalizeLesson)
      .filter((lesson): lesson is Lesson => lesson !== null);

    return lessons.sort(compareLessonsBySiteOrder);
  }

  async function fetchLesson(datasetId: string, lessonId: string): Promise<Lesson> {
    const response = await fetch(
      buildApiPath(
        `/datasets/${encodeURIComponent(datasetId)}/lessons/${encodeURIComponent(lessonId)}`,
      ),
    );
    const raw = await parseJsonResponse<unknown>(response);
    const lesson = normalizeLesson(raw);

    if (!lesson) {
      throw new Error("השיעור לא נמצא");
    }

    return lesson;
  }

  async function fetchTasks(datasetId: string, lessonId: string): Promise<Task[]> {
    const response = await fetch(
      buildApiPath(
        `/datasets/${encodeURIComponent(datasetId)}/lessons/${encodeURIComponent(lessonId)}/tasks`,
      ),
    );
    const raw = await parseJsonResponse<unknown[]>(response);
    const tasks = raw.map(normalizeTask).filter((task): task is Task => task !== null);

    return tasks.sort((left, right) => {
      const byTaskId = comparePreferredId(
        left.externalTaskId,
        left.id,
        right.externalTaskId,
        right.id,
      );

      if (byTaskId !== 0) {
        return byTaskId;
      }

      return left.index - right.index;
    });
  }

  async function fetchTaskPayloads(
    datasetId: string,
    taskIds: string[],
    options?: TaskPayloadFetchOptions,
  ): Promise<TaskPayloadResponse> {
    const response = await fetch(
      buildApiPath(`/datasets/${encodeURIComponent(datasetId)}/tasks/payloads`),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          taskIds,
          useClasseLive: options?.useClasseLive ?? true,
          classeUsername: options?.classeUsername,
          classePassword: options?.classePassword,
          lessonId: options?.lessonId,
        }),
      },
    );

    return parseJsonResponse<TaskPayloadResponse>(response);
  }

  return {
    listDatasets,
    getDatasetStatus,
    deleteDataset,
    fetchUnits,
    fetchLessons,
    fetchLesson,
    fetchTasks,
    fetchTaskPayloads,
  };
}
