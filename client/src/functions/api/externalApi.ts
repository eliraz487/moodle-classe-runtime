import type { Lesson, Task, Unit } from "../../types/domain";

type ExternalApiClientConfig = {
  baseUrl: string;
  getJwt: () => string;
};

type RecordLike = Record<string, unknown>;

function asRecord(value: unknown): RecordLike | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  return value as RecordLike;
}

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }

  const recordValue = asRecord(value);
  if (recordValue && Array.isArray(recordValue.results)) {
    return recordValue.results;
  }

  return [];
}

function normalizeUnit(value: unknown): Unit | null {
  const recordValue = asRecord(value);
  if (!recordValue) {
    return null;
  }

  const idRaw = recordValue.id ?? recordValue.unit_id;
  const id = String(idRaw ?? "");
  if (!id) {
    return null;
  }

  const nameCandidates = [
    recordValue.name,
    recordValue.title,
    recordValue.unit_name,
    recordValue.display_name,
  ];
  const name =
    nameCandidates.find((candidate) => typeof candidate === "string") ??
    `יחידה ${id}`;

  return {
    id,
    name,
    raw: recordValue,
  };
}

function normalizeLesson(value: unknown): Lesson | null {
  const recordValue = asRecord(value);
  if (!recordValue) {
    return null;
  }

  const idRaw = recordValue.id ?? recordValue.lid;
  const lidRaw = recordValue.lid ?? recordValue.id;
  const id = String(idRaw ?? "");
  const lid = Number(lidRaw);

  if (!id || Number.isNaN(lid)) {
    return null;
  }

  const nameCandidates = [
    recordValue.name,
    recordValue.title,
    recordValue.lesson_name,
    recordValue.display_name,
  ];
  const name =
    nameCandidates.find((candidate) => typeof candidate === "string") ??
    `שיעור ${id}`;

  return {
    id,
    index: Number.isInteger(Number(recordValue.index)) ? Number(recordValue.index) : lid,
    lid,
    name,
    raw: recordValue,
  };
}

function normalizeTask(value: unknown): Task | null {
  const recordValue = asRecord(value);
  if (!recordValue) {
    return null;
  }

  const idRaw = recordValue.id ?? recordValue.task_id ?? recordValue.index;
  const id = String(idRaw ?? "");
  if (!id) {
    return null;
  }

  const indexRaw = recordValue.index ?? recordValue.order ?? 0;
  const index = Number(indexRaw);

  const titleCandidates = [
    recordValue.title,
    recordValue.name,
    recordValue.task_name,
    recordValue.description,
  ];
  const title =
    titleCandidates.find((candidate) => typeof candidate === "string") ??
    `משימה ${id}`;

  return {
    id,
    index: Number.isNaN(index) ? 0 : index,
    title,
    raw: recordValue,
  };
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`שגיאת API חיצוני ${response.status}: ${text || response.statusText}`);
  }

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("ה-API החיצוני החזיר תגובה שאינה JSON");
  }
}

export function createExternalApiClient(config: ExternalApiClientConfig) {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");

  async function request(pathname: string): Promise<unknown> {
    const jwt = config.getJwt().trim();
    if (!jwt) {
      throw new Error("נדרש JWT לצורך קריאה ל-API החיצוני");
    }

    const response = await fetch(`${baseUrl}${pathname}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/json",
      },
    });

    return parseResponse(response);
  }

  async function fetchUnits(): Promise<Unit[]> {
    const rawData = await request("/units");
    return asArray(rawData).map(normalizeUnit).filter((unit): unit is Unit => unit !== null);
  }

  async function fetchLessons(unitId: string): Promise<Lesson[]> {
    const rawData = await request(`/lesson?unit_id=${encodeURIComponent(unitId)}`);
    return asArray(rawData).map(normalizeLesson).filter((lesson): lesson is Lesson => lesson !== null);
  }

  async function fetchTasks(lessonId: number): Promise<Task[]> {
    const rawData = await request(`/task?lesson=${lessonId}&limit=1000`);
    return asArray(rawData).map(normalizeTask).filter((task): task is Task => task !== null);
  }

  return {
    fetchUnits,
    fetchLessons,
    fetchTasks,
  };
}
