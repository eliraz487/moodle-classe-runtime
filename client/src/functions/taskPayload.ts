import type { RenderPayload, Task } from "../types/domain";

type PayloadExtractionResult = {
  payloads: RenderPayload[];
  rejected: Array<{ taskId: string; reason: string }>;
};

type RecordLike = Record<string, unknown>;

const CANDIDATE_KEYS = [
  "payload",
  "payload_json",
  "payloadJson",
  "json_payload",
  "task_payload",
  "taskPayload",
  "content",
  "body",
  "data",
];

function asRecord(value: unknown): RecordLike | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  return value as RecordLike;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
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

function normalizePayload(value: unknown): RenderPayload | null {
  const parsed = parseMaybeJson(value);

  if (Array.isArray(parsed)) {
    return {
      count: parsed.length,
      results: parsed,
    };
  }

  const recordValue = asRecord(parsed);
  if (!recordValue) {
    return null;
  }

  if (Array.isArray(recordValue.results)) {
    return {
      ...recordValue,
      count:
        typeof recordValue.count === "number"
          ? recordValue.count
          : recordValue.results.length,
      results: recordValue.results,
    };
  }

  return null;
}

function extractPayloadFromTask(task: Task): RenderPayload | null {
  const direct = normalizePayload(task.raw);
  if (direct) {
    return direct;
  }

  for (const key of CANDIDATE_KEYS) {
    const nextValue = task.raw[key];
    const payload = normalizePayload(nextValue);
    if (payload) {
      return payload;
    }
  }

  return null;
}

export function extractPayloadsFromTasks(tasks: Task[]): PayloadExtractionResult {
  const payloads: RenderPayload[] = [];
  const rejected: PayloadExtractionResult["rejected"] = [];

  tasks.forEach((task) => {
    const payload = extractPayloadFromTask(task);

    if (!payload) {
      rejected.push({
        taskId: task.id,
        reason: "לא נמצא קלט תקין עם results[]",
      });
      return;
    }

    payloads.push(payload);
  });

  return {
    payloads,
    rejected,
  };
}
