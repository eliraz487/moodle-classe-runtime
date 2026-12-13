import type { RenderPayload } from "../types/domain";

type RecordLike = Record<string, unknown>;

const CANDIDATE_KEYS = [
  "payloads",
  "payload",
  "sourcePayloads",
  "sourcePayload",
  "taskPayload",
  "task_payload",
  "payload_json",
  "payloadJson",
  "json_payload",
  "content",
  "body",
  "data",
  "items",
  "widgets",
  "slides",
] as const;

function asRecord(value: unknown): RecordLike | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  return value as RecordLike;
}

function isRenderableResultItem(value: unknown): value is RecordLike {
  const record = asRecord(value);
  if (!record) {
    return false;
  }

  const data = asRecord(record.data);
  return Boolean(data && typeof data.type === "string" && data.type.trim());
}

function normalizeDirectPayload(value: unknown): RenderPayload | null {
  const record = asRecord(value);
  if (!record || !Array.isArray(record.results)) {
    return null;
  }

  const results = record.results.filter((item): item is RecordLike => asRecord(item) !== null);
  if (results.length === 0) {
    return null;
  }

  return {
    ...record,
    count:
      typeof record.count === "number" && Number.isFinite(record.count)
        ? record.count
        : results.length,
    next: typeof record.next === "string" || record.next === null ? record.next : null,
    previous:
      typeof record.previous === "string" || record.previous === null ? record.previous : null,
    results,
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function toParagraphHtml(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return "<p></p>";
  }

  return trimmed
    .split(/\r?\n\r?\n/g)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\r?\n/g, "<br>")}</p>`)
    .join("");
}

function isWidgetLike(value: unknown): value is RecordLike {
  const record = asRecord(value);
  if (!record) {
    return false;
  }

  const embeddedData = asRecord(record.data);
  if (embeddedData && typeof embeddedData.type === "string" && embeddedData.type.trim()) {
    return true;
  }

  if (typeof record.type === "string" && record.type.trim()) {
    return true;
  }

  return (
    typeof record.html === "string" ||
    typeof record.text === "string" ||
    typeof record.markerText === "string"
  );
}

function toFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function buildWidgetData(record: RecordLike): RecordLike {
  const embeddedData = asRecord(record.data);
  if (embeddedData && typeof embeddedData.type === "string" && embeddedData.type.trim()) {
    return embeddedData;
  }

  if (typeof record.type === "string" && record.type.trim()) {
    return record;
  }

  const text =
    typeof record.html === "string"
      ? record.html
      : typeof record.text === "string"
        ? toParagraphHtml(record.text)
        : typeof record.markerText === "string"
          ? record.markerText
          : "<p></p>";

  const title =
    typeof record.title === "string" && record.title.trim() ? record.title.trim() : undefined;

  return {
    type: "textParagraph1Question",
    html: text,
    ...(title ? { title } : {}),
  };
}

function buildPayloadFromWidgetArray(items: RecordLike[]): RenderPayload {
  return {
    count: items.length,
    next: null,
    previous: null,
    results: items.map((item, index) => ({
      ...item,
      id: item.id ?? `manual-${index + 1}`,
      index: toFiniteNumber(item.index, index + 1),
      area: toFiniteNumber(item.area, 1),
      slide: toFiniteNumber(item.slide ?? item.page, 1),
      data: buildWidgetData(item),
    })),
  };
}

function collectPayloads(value: unknown, depth = 0): RenderPayload[] {
  if (depth > 5 || value === null || value === undefined) {
    return [];
  }

  const directPayload = normalizeDirectPayload(value);
  if (directPayload) {
    return [directPayload];
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return [];
    }

    if (value.every(isWidgetLike)) {
      return [buildPayloadFromWidgetArray(value)];
    }

    return value.flatMap((entry) => collectPayloads(entry, depth + 1));
  }

  const record = asRecord(value);
  if (!record) {
    return [];
  }

  const collected = CANDIDATE_KEYS.flatMap((key) => collectPayloads(record[key], depth + 1));
  if (collected.length > 0) {
    return collected;
  }

  return [];
}

function assertRenderablePayloads(payloads: RenderPayload[]): RenderPayload[] {
  if (payloads.length === 0) {
    throw new Error(
      "לא זוהה מבנה נתמך. ציפיתי ל-payload/results, payloads[] או מערך של widgets עם type/html.",
    );
  }

  payloads.forEach((payload, payloadIndex) => {
    if (!Array.isArray(payload.results) || payload.results.length === 0) {
      throw new Error(`payload #${payloadIndex + 1} לא מכיל results[] תקין.`);
    }

    payload.results.forEach((item, itemIndex) => {
      if (!isRenderableResultItem(item)) {
        throw new Error(
          `payload #${payloadIndex + 1}, item #${itemIndex + 1} לא מכיל data.type תקין.`,
        );
      }
    });
  });

  return payloads;
}

export function parseManualPayloadSource(rawJson: string): RenderPayload[] {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    throw new Error("יש להדביק או להעלות JSON לפני הטעינה.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    throw new Error("הקלט אינו JSON תקין.");
  }

  return assertRenderablePayloads(collectPayloads(parsed));
}
