import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  renderPayloadToHtmlItems,
  type Payload,
} from "../../src/class-e-to-html/renderPayloadToHtml";
import {
  assignClasseLibrary3SlidePages,
  resolveClasseLibrary3SplitOverrideMode,
  type ClasseLibrary3PolicySlide,
} from "../../src/render/classe-library-3-split-policy";

type RecordLike = Record<string, unknown>;

type AuditSlide = {
  activeContentPageNumber: number | null;
  activeContentSlide: number | null;
  configuredOverride: string | null;
  contentExcerpt: string;
  hasRenderableContent: boolean;
  hasRenderableQuestion: boolean;
  pageNumber: number | null;
  slide: number;
  standalonePage: boolean;
  suspectOverride: boolean;
  suspectReason: string | null;
  taskTypes: string[];
};

type AuditLesson = {
  lessonId: string;
  lessonName: string;
  slides: AuditSlide[];
  splitTaskCount: number;
  standaloneQuestionPages: number;
};

type AuditUnit = {
  lessonCount: number;
  lessons: AuditLesson[];
  unitId: string;
  unitName: string;
};

const DATASET_ID = "classe-library-3";
const TARGET_UNIT_IDS = ["4942", "6016"];
const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const OUTPUT_FILE = path.resolve(
  REPO_ROOT,
  "output",
  "automation",
  "classe-library-3-split-audit.json",
);

function stripHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getTaskType(task: RecordLike): string {
  const data = (task.data ?? {}) as RecordLike;
  const widget = (task.widget ?? {}) as RecordLike;
  return String(data.type ?? widget.jstype ?? task.type ?? "unknown").trim() || "unknown";
}

function createJwtLoginBody(username: string, password: string): string {
  return JSON.stringify({ username, password });
}

async function getJwtToken(): Promise<string> {
  const authBase = (process.env.CLASSE_AUTH_BASE_URL ?? "https://www.classe.world").replace(
    /\/+$/,
    "",
  );
  const username = (process.env.CLASSE_USERNAME ?? "").trim();
  const password = (process.env.CLASSE_PASSWORD ?? "").trim();
  if (!username || !password) {
    throw new Error("Missing CLASSE_USERNAME / CLASSE_PASSWORD");
  }

  const response = await fetch(`${authBase}/auth/dj-rest-auth/login/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: createJwtLoginBody(username, password),
  });
  const body = (await response.json().catch(() => ({}))) as RecordLike;
  if (!response.ok) {
    throw new Error(`Classe login failed (${response.status}): ${JSON.stringify(body)}`);
  }

  const token = String(body.access_token ?? body.token ?? "").trim();
  if (!token) {
    throw new Error("Classe login did not return a token");
  }

  return token;
}

async function fetchJson(pathname: string, token: string): Promise<RecordLike> {
  const apiBase = (process.env.CLASSE_API_BASE_URL ?? "https://www.classe.world/api").replace(
    /\/+$/,
    "",
  );
  const response = await fetch(`${apiBase}${pathname}`, {
    headers: { Authorization: `JWT ${token}` },
  });
  const body = (await response.json().catch(() => ({}))) as RecordLike;
  if (!response.ok) {
    throw new Error(`Classe request failed (${response.status}) for ${pathname}`);
  }

  return body;
}

async function fetchUnitLessons(unitId: string, token: string): Promise<RecordLike[]> {
  const unit = await fetchJson(`/unit/${encodeURIComponent(unitId)}/`, token);
  return Array.isArray(unit.lessons)
    ? unit.lessons.filter(
        (lesson): lesson is RecordLike =>
          typeof lesson === "object" && lesson !== null && !Array.isArray(lesson),
      )
    : [];
}

async function fetchLessonTasks(lessonId: string, token: string): Promise<RecordLike[]> {
  const payload = await fetchJson(
    `/task/?lesson=${encodeURIComponent(lessonId)}&limit=1000`,
    token,
  );
  return Array.isArray(payload.results)
    ? payload.results.filter(
        (task): task is RecordLike =>
          typeof task === "object" && task !== null && !Array.isArray(task),
      )
    : [];
}

async function renderPayloadQuietly(payload: Payload) {
  const originalLog = console.log;
  console.log = (...args: unknown[]) => {
    if (args[0] === "SKIP empty html" || args[0] === "SKIP unknown type") {
      return;
    }
    originalLog(...args);
  };

  try {
    return await renderPayloadToHtmlItems(payload, {
      datasetId: DATASET_ID,
    });
  } finally {
    console.log = originalLog;
  }
}

async function buildSlidesFromTasks(
  tasks: RecordLike[],
  meta: { lessonId: string; unitId: string },
): Promise<AuditSlide[]> {
  const slidesMap = new Map<
    number,
    {
      contentExcerpt: string;
      hasRenderableContent: boolean;
      hasRenderableQuestion: boolean;
      taskTypes: string[];
    }
  >();

  tasks.forEach((task) => {
    const slide = Number(task.slide);
    if (!Number.isFinite(slide)) {
      return;
    }

    const type = getTaskType(task);
    const existing = slidesMap.get(slide) ?? {
      contentExcerpt: "",
      hasRenderableContent: false,
      hasRenderableQuestion: false,
      taskTypes: [],
    };
    existing.taskTypes.push(type);

    slidesMap.set(slide, existing);
  });

  for (const task of tasks) {
    const payload: Payload = {
      count: 1,
      results: [task],
    };
    const renderedItems = await renderPayloadQuietly(payload);

    renderedItems.forEach((item) => {
      const existing = slidesMap.get(item.slide);
      if (!existing) {
        return;
      }

      if (item.area !== 1) {
        existing.hasRenderableContent = true;
        if (!existing.contentExcerpt) {
          existing.contentExcerpt = stripHtml(item.normalHtml).slice(0, 220);
        }
      } else {
        existing.hasRenderableQuestion = true;
      }
    });
  }

  const policySlides: ClasseLibrary3PolicySlide[] = Array.from(slidesMap.entries()).map(
    ([slide, value]) => ({
      slide,
      hasContent: value.hasRenderableContent,
      hasQuestion: value.hasRenderableQuestion,
    }),
  );

  const assignments = assignClasseLibrary3SlidePages(
    policySlides,
    {
      datasetId: DATASET_ID,
      unitId: meta.unitId,
      lessonId: meta.lessonId,
    },
    1,
  );
  const assignmentBySlide = new Map(assignments.map((assignment) => [assignment.slide, assignment]));

  return Array.from(slidesMap.entries()).map(([slide, value]) => {
    const assignment = assignmentBySlide.get(slide);
    const sourceSplit =
      assignment?.activeContentSlide !== null
        ? slidesMap.get(assignment.activeContentSlide)
        : null;
    const suspectOverride =
      !value.hasRenderableContent &&
      assignment?.pageNumber !== null &&
      assignment.activeContentSlide !== null &&
      assignment.standalonePage === false &&
      sourceSplit?.hasRenderableContent === false;

    return {
      slide,
      taskTypes: value.taskTypes,
      contentExcerpt: value.contentExcerpt,
      hasRenderableContent: value.hasRenderableContent,
      hasRenderableQuestion: value.hasRenderableQuestion,
      pageNumber: assignment?.pageNumber ?? null,
      activeContentSlide: assignment?.activeContentSlide ?? null,
      activeContentPageNumber: assignment?.activeContentPageNumber ?? null,
      standalonePage: assignment?.standalonePage ?? false,
      configuredOverride: null,
      suspectOverride,
      suspectReason: suspectOverride
        ? "Slide inherits previous split although no meaningful split content exists on its source slide."
        : null,
    };
  });
}

async function main(): Promise<void> {
  const token = await getJwtToken();
  const units: AuditUnit[] = [];

  for (const unitId of TARGET_UNIT_IDS) {
    const unit = await fetchJson(`/unit/${encodeURIComponent(unitId)}/`, token);
    const lessons = await fetchUnitLessons(unitId, token);
    const auditLessons: AuditLesson[] = [];

    for (const lesson of lessons) {
      const lessonId = String(lesson.id ?? "").trim();
      if (!lessonId) {
        continue;
      }

      const tasks = await fetchLessonTasks(lessonId, token);
      const slides = (await buildSlidesFromTasks(tasks, {
        unitId,
        lessonId,
      })).map((slide) => ({
        ...slide,
        configuredOverride:
          resolveClasseLibrary3SplitOverrideMode(
            {
              datasetId: DATASET_ID,
              unitId,
              lessonId,
            },
            slide.slide,
          ) ?? null,
      }));

      auditLessons.push({
        lessonId,
        lessonName: String(lesson.name ?? `שיעור ${lessonId}`),
        splitTaskCount: tasks.filter((task) => getTaskType(task) === "splitScreen").length,
        standaloneQuestionPages: slides.filter((slide) => slide.standalonePage).length,
        slides,
      });
    }

    units.push({
      unitId,
      unitName: String(unit.nameunit ?? `יחידה ${unitId}`),
      lessonCount: auditLessons.length,
      lessons: auditLessons,
    });
  }

  const suggestedOverrides = units.flatMap((unit) =>
    unit.lessons.flatMap((lesson) =>
      lesson.slides
        .filter((slide) => slide.suspectOverride)
        .map((slide) => ({
          unitId: unit.unitId,
          lessonId: lesson.lessonId,
          slide: slide.slide,
          suggestedMode: "no-split",
          reason: slide.suspectReason,
        })),
    ),
  );

  mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  writeFileSync(
    OUTPUT_FILE,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        datasetId: DATASET_ID,
        units,
        suggestedOverrides,
      },
      null,
      2,
    ),
    "utf8",
  );

  console.log(`Audit written to ${OUTPUT_FILE}`);
  console.log(`Suggested overrides: ${suggestedOverrides.length}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
