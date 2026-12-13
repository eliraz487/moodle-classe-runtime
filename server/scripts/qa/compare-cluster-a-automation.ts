import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { RenderService } from "../../src/render/render.service";

const BASE_URL = "http://127.0.0.1:3002";
const OUTPUT_DIR = path.resolve(
  "output/qa/live/cluster-a-identity-compare",
);
const BASELINE_REPORT_PATH = path.resolve(
  "output/qa/live/cluster-a-high-accuracy-compare-2026-04-20/modulexml-page-report.after-fifth-warmup-only-fix.json",
);

type BaselineRow = {
  worksheetUrl: string;
  lessonId: string;
  lessonName: string;
  lessonNumber: number;
  lessonSectionTypeKey: string;
  pair?: string | null;
  unitId: string;
  unitName: string;
  workBaseTitle: string;
};

type MoodleQuestionRow = {
  order?: number;
  pageLabel?: string;
  questionName?: string;
  questionText?: string;
  questionType?: string;
  slotLabel?: string;
};

type GeneratedQuestionRow = {
  family: string;
  id: string;
  index: number;
  page: number | null;
  rawText: string;
  text: string;
  type: string;
};

type ActualQuestionRow = {
  family: string;
  index: number;
  page: number | null;
  rawName: string;
  rawText: string;
  text: string;
  type: string;
};

type QuestionMatch = {
  actual: ActualQuestionRow | null;
  generated: GeneratedQuestionRow;
  score: number;
};

type LessonTask = {
  externalTaskId?: string | number | null;
  id?: string | number | null;
};

type PayloadResponse = {
  payloads?: unknown[];
};

type AuditRow = {
  actualContentCount: number;
  actualDescriptionCount: number;
  actualQuestionCount: number;
  exactContentCountMatch: boolean;
  exactDescriptionCountMatch: boolean;
  exactQuestionCountMatch: boolean;
  generatedContentCount: number;
  generatedDescriptionCount: number;
  generatedQuestionCount: number;
  lessonId: string;
  lessonName: string;
  lessonNumber: number;
  lessonSectionTypeKey: string;
  lowConfidenceMatchCount: number;
  lowConfidenceMatches: Array<{
    actualName: string;
    actualPage: number | null;
    actualText: string;
    generatedPage: number | null;
    generatedText: string;
    score: number;
  }>;
  matchedQuestionCount: number;
  pageMatch: boolean;
  pageMismatchCount: number;
  pageMismatches: Array<{
    actualName: string;
    actualPage: number | null;
    generatedPage: number | null;
    generatedText: string;
    score: number;
  }>;
  pair: string | null;
  unmatchedActualCount: number;
  unmatchedActualQuestions: Array<{
    page: number | null;
    text: string;
    type: string;
  }>;
  unmatchedGeneratedCount: number;
  unmatchedGeneratedQuestions: Array<{
    page: number | null;
    text: string;
    type: string;
  }>;
  unitId: string;
  unitName: string;
  workBaseTitle: string;
  worksheetUrl: string;
};

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[Question Icon\]/gi, " ")
    .replace(/^Page\s+\d+\s*-\s*Question\s+\d+\s*-\s*/i, " ")
    .replace(/^Page\s+\d+\s*-\s*/i, " ")
    .replace(/^שאלה\s+\d+\s*-\s*/i, " ")
    .replace(/^\d+\.\s*/u, " ")
    .replace(/^\d+\s+/u, " ")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/[“”„‟"׳״'`´]/g, " ")
    .replace(/[.,:;!?()[\]{}<>]/g, " ")
    .replace(/[־–—-]/g, " ")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s+/g, " ")
    .trim();
}

function baseWorkTitle(value: string): string {
  const normalized = normalizeText(value);
  return normalized.split("/")[0]?.trim() ?? normalized;
}

function parseExistingWorkTitle(activityText: string): string {
  const normalized = normalizeText(activityText);
  const matches = [...normalized.matchAll(/\(([^()]+)\)/g)].map((match) => match[1]);
  const chosen = matches.length > 0 ? matches[matches.length - 1] : normalized;
  return baseWorkTitle(chosen);
}

function parsePageNumber(pageLabel: string | null | undefined): number | null {
  const match = String(pageLabel ?? "").match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

function isGenericQuestionName(value: string): boolean {
  const normalized = normalizeText(value);
  return (
    normalized.length === 0 ||
    /^שאלה\s+\d+$/u.test(normalized) ||
    /^question\s+\d+$/iu.test(normalized)
  );
}

function questionFamilyFromGeneratedType(type: string): string {
  switch (type) {
    case "americanQuestion":
    case "studentLikeDislike":
    case "studentSekerQuestion":
    case "studentSekerSlider":
      return "choice";
    case "studentOpenQuestion":
    case "stickyNotes":
    case "tricider":
    case "sharedTable":
      return "essay";
    case "studentItemMatchQuestion":
    case "groupMatchQuestion":
    case "markerQuestion":
    case "objectPlacement":
    case "wordBankWidget":
    case "cloudTag":
      return "interactive";
    default:
      return type;
  }
}

function questionFamilyFromActualType(type: string | null | undefined): string {
  switch (String(type ?? "")) {
    case "qtype_multichoice":
      return "choice";
    case "qtype_essay":
    case "qtype_essayautograde":
      return "essay";
    case "qtype_match":
    case "qtype_ddmatch":
    case "qtype_ddwtos":
    case "qtype_gapfill":
    case "qtype_gapselect":
    case "qtype_wordselect":
    case "qtype_ordering":
    case "qtype_ddimageortext":
      return "interactive";
    default:
      return String(type ?? "");
  }
}

function tokenSet(value: string): Set<string> {
  return new Set(
    normalizeText(value)
      .split(" ")
      .map((token) => token.trim())
      .filter((token) => token.length >= 2),
  );
}

function computeMatchScore(
  generated: GeneratedQuestionRow,
  actual: ActualQuestionRow,
): number {
  if (generated.family !== actual.family) {
    return -1;
  }

  const generatedText = generated.text;
  const actualText = actual.text;
  if (!generatedText || !actualText) {
    return -1;
  }

  if (generatedText === actualText) {
    return 1000;
  }

  if (
    generatedText.includes(actualText) ||
    actualText.includes(generatedText)
  ) {
    return 900 - Math.abs(generatedText.length - actualText.length);
  }

  const generatedTokens = tokenSet(generatedText);
  const actualTokens = tokenSet(actualText);
  let overlap = 0;
  generatedTokens.forEach((token) => {
    if (actualTokens.has(token)) {
      overlap += 1;
    }
  });

  const prefixGenerated = generatedText.split(" ").slice(0, 4).join(" ");
  const prefixActual = actualText.split(" ").slice(0, 4).join(" ");
  const prefixMatch =
    prefixGenerated.length > 0 &&
    prefixActual.length > 0 &&
    (prefixGenerated.startsWith(prefixActual) ||
      prefixActual.startsWith(prefixGenerated));

  const overlapScore = overlap * 25;
  const prefixScore = prefixMatch ? 100 : 0;
  const lengthPenalty = Math.min(
    120,
    Math.abs(generatedText.length - actualText.length),
  );
  const indexPenalty = Math.abs(generated.index - actual.index);

  return overlapScore + prefixScore - lengthPenalty - indexPenalty;
}

function buildGeneratedQuestions(
  service: RenderService,
  indexedItems: Array<{ item: { id: unknown; title: string; type: string } }>,
  flow: {
    questionPageNumbers: Map<string, number>;
  } | null,
  contentPolicy: unknown,
): GeneratedQuestionRow[] {
  return indexedItems
    .filter(({ item }) =>
      service["isPlannedQuestionItem"](
        item,
        contentPolicy as never,
      ),
    )
    .map(({ item }, index) => ({
      family: questionFamilyFromGeneratedType(item.type),
      id: String(item.id),
      index,
      page: flow?.questionPageNumbers.get(
        service["questionItemKey"](item),
      ) ?? null,
      rawText: String(item.title ?? ""),
      text: normalizeText(item.title),
      type: item.type,
    }));
}

function buildActualQuestions(
  rows: MoodleQuestionRow[],
): {
  actualDescriptions: number;
  actualQuestions: ActualQuestionRow[];
} {
  const actualDescriptions = rows.filter(
    (row) => row.questionType === "qtype_description",
  ).length;

  const actualQuestions = rows
    .filter((row) => row.questionType !== "qtype_description")
    .map((row, index) => {
      const normalizedName = normalizeText(row.questionName);
      const normalizedText = normalizeText(row.questionText);
      const comparableText =
        !isGenericQuestionName(normalizedName) &&
        normalizedName.length >= normalizedText.length / 2
          ? normalizedName
          : normalizedText || normalizedName;

      return {
        family: questionFamilyFromActualType(row.questionType),
        index,
        page: parsePageNumber(row.pageLabel),
        rawName: String(row.questionName ?? ""),
        rawText: String(row.questionText ?? ""),
        text: comparableText,
        type: String(row.questionType ?? ""),
      };
    });

  return {
    actualDescriptions,
    actualQuestions,
  };
}

function matchQuestions(
  generatedQuestions: GeneratedQuestionRow[],
  actualQuestions: ActualQuestionRow[],
): {
  lowConfidenceMatches: QuestionMatch[];
  matches: QuestionMatch[];
  unmatchedActual: ActualQuestionRow[];
  unmatchedGenerated: GeneratedQuestionRow[];
} {
  const candidates: Array<{
    actualIndex: number;
    generatedIndex: number;
    score: number;
  }> = [];

  generatedQuestions.forEach((generatedQuestion, generatedIndex) => {
    actualQuestions.forEach((actualQuestion, actualIndex) => {
      const score = computeMatchScore(generatedQuestion, actualQuestion);
      if (score >= 25) {
        candidates.push({
          actualIndex,
          generatedIndex,
          score,
        });
      }
    });
  });

  candidates.sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }

    const leftIndexDistance = Math.abs(
      left.generatedIndex - left.actualIndex,
    );
    const rightIndexDistance = Math.abs(
      right.generatedIndex - right.actualIndex,
    );

    return leftIndexDistance - rightIndexDistance;
  });

  const usedActual = new Set<number>();
  const usedGenerated = new Set<number>();
  const matches: QuestionMatch[] = [];

  candidates.forEach((candidate) => {
    if (
      usedActual.has(candidate.actualIndex) ||
      usedGenerated.has(candidate.generatedIndex)
    ) {
      return;
    }

    usedActual.add(candidate.actualIndex);
    usedGenerated.add(candidate.generatedIndex);
    matches.push({
      actual: actualQuestions[candidate.actualIndex] ?? null,
      generated: generatedQuestions[candidate.generatedIndex],
      score: candidate.score,
    });
  });

  generatedQuestions.forEach((generatedQuestion, generatedIndex) => {
    if (usedGenerated.has(generatedIndex)) {
      return;
    }

    matches.push({
      actual: null,
      generated: generatedQuestion,
      score: -1,
    });
  });

  const unmatchedActual = actualQuestions.filter(
    (_, index) => !usedActual.has(index),
  );
  const unmatchedGenerated = matches
    .filter((match) => !match.actual)
    .map((match) => match.generated);
  const lowConfidenceMatches = matches.filter(
    (match) => match.actual && match.score < 100,
  );

  return {
    lowConfidenceMatches,
    matches,
    unmatchedActual,
    unmatchedGenerated,
  };
}

function countGeneratedDescriptions(moduleXml: string): number {
  const doc = new DOMParser().parseFromString(moduleXml, "text/xml");
  return Array.from(doc.getElementsByTagName("question")).filter(
    (question) => question.getAttribute("type") === "description",
  ).length;
}

function countGeneratedContentPages(splitXml: string): number {
  return Array.from(splitXml.matchAll(/<page\b/g)).length;
}

async function getJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${url}`);
  }

  return (await response.json()) as T;
}

async function main() {
  await mkdir(OUTPUT_DIR, { recursive: true });

  const service = new RenderService();
  const baselineReport = JSON.parse(
    await readFile(BASELINE_REPORT_PATH, "utf8"),
  ) as { rows?: BaselineRow[] };
  const baselineRows = baselineReport.rows ?? [];

  const rows: AuditRow[] = [];
  const skipped: Array<{ lessonId: string; reason: string }> = [];

  for (const baselineRow of baselineRows) {
    if (!baselineRow?.worksheetUrl) {
      skipped.push({
        lessonId: String(baselineRow.lessonId),
        reason: "Missing worksheetUrl in baseline rows",
      });
      continue;
    }

    const tasks = await getJson<LessonTask[]>(
      `${BASE_URL}/datasets/classe-live/lessons/${baselineRow.lessonId}/tasks`,
    );
    const taskIds = tasks
      .map((task) => String(task.externalTaskId ?? task.id ?? ""))
      .filter(Boolean);

    const payloadResponse = await getJson<PayloadResponse>(
      `${BASE_URL}/datasets/classe-live/tasks/payloads`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          taskIds,
          lessonId: String(baselineRow.lessonId),
        }),
      },
    );

    const request = {
      datasetId: "classe-live",
      lessonId: String(baselineRow.lessonId),
      lessonName: baselineRow.lessonName,
      payloads: payloadResponse.payloads ?? [],
      unitId: String(baselineRow.unitId),
    };

    const indexedItems = (
      await service["collectRenderedItems"](
        request.payloads,
        {
          includeAreaOne: true,
          pageStartIndex: 1,
        },
        false,
        {
          datasetId: request.datasetId,
          lessonId: request.lessonId,
          lessonName: request.lessonName,
          unitId: request.unitId,
        },
      )
    ).indexedItems;
    const contentPolicy = service["resolveStandardContentPolicy"](
      indexedItems,
      {
        datasetId: request.datasetId,
        lessonId: request.lessonId,
        lessonName: request.lessonName,
        unitId: request.unitId,
      },
    );
    const flow = service["buildStandardQuestionFlow"](
      indexedItems,
      1,
      contentPolicy,
    );
    const generatedQuestions = buildGeneratedQuestions(
      service,
      indexedItems,
      flow,
      contentPolicy,
    );

    const moduleXml = await service.renderModuleXml(request as never);
    const splitXml = await service.renderSplitScreenXml(request as never);
    const generatedDescriptionCount = countGeneratedDescriptions(moduleXml);
    const generatedContentCount = countGeneratedContentPages(splitXml);

    const actualQuestionResponse = await getJson<{
      questions?: MoodleQuestionRow[];
    }>(`${BASE_URL}/render/moodle-worksheet-questions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worksheetUrl: baselineRow.worksheetUrl }),
    });
    const actualContentResponse = await getJson<{
      contentCount?: number;
    }>(`${BASE_URL}/render/moodle-worksheet-content-pages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worksheetUrl: baselineRow.worksheetUrl }),
    });

    const { actualDescriptions, actualQuestions } = buildActualQuestions(
      actualQuestionResponse.questions ?? [],
    );
    const {
      lowConfidenceMatches,
      matches,
      unmatchedActual,
      unmatchedGenerated,
    } = matchQuestions(generatedQuestions, actualQuestions);
    const pageMismatches = matches
      .filter(
        (match) =>
          match.actual &&
          match.generated.page !== match.actual.page,
      )
      .map((match) => ({
        actualName: match.actual?.rawName ?? "",
        actualPage: match.actual?.page ?? null,
        generatedPage: match.generated.page,
        generatedText: match.generated.rawText,
        score: match.score,
      }));

    rows.push({
      actualContentCount: actualContentResponse.contentCount ?? 0,
      actualDescriptionCount: actualDescriptions,
      actualQuestionCount: actualQuestions.length,
      exactContentCountMatch:
        generatedContentCount === (actualContentResponse.contentCount ?? 0),
      exactDescriptionCountMatch:
        generatedDescriptionCount === actualDescriptions,
      exactQuestionCountMatch:
        generatedQuestions.length === actualQuestions.length,
      generatedContentCount,
      generatedDescriptionCount,
      generatedQuestionCount: generatedQuestions.length,
      lessonId: request.lessonId,
      lessonName: baselineRow.lessonName,
      lessonNumber: baselineRow.lessonNumber,
      lessonSectionTypeKey: baselineRow.lessonSectionTypeKey ?? "",
      lowConfidenceMatchCount: lowConfidenceMatches.length,
      lowConfidenceMatches: lowConfidenceMatches.map((match) => ({
        actualName: match.actual?.rawName ?? "",
        actualPage: match.actual?.page ?? null,
        actualText: match.actual?.rawText ?? "",
        generatedPage: match.generated.page,
        generatedText: match.generated.rawText,
        score: match.score,
      })),
      matchedQuestionCount: matches.filter((match) => !!match.actual).length,
      pageMatch:
        generatedQuestions.length === actualQuestions.length &&
        unmatchedActual.length === 0 &&
        unmatchedGenerated.length === 0 &&
        pageMismatches.length === 0,
      pageMismatchCount: pageMismatches.length,
      pageMismatches,
      pair: baselineRow.pair ?? null,
      unmatchedActualCount: unmatchedActual.length,
      unmatchedActualQuestions: unmatchedActual.map((question) => ({
        page: question.page,
        text: question.rawText || question.rawName,
        type: question.type,
      })),
      unmatchedGeneratedCount: unmatchedGenerated.length,
      unmatchedGeneratedQuestions: unmatchedGenerated.map((question) => ({
        page: question.page,
        text: question.rawText,
        type: question.type,
      })),
      unitId: String(baselineRow.unitId),
      unitName: baselineRow.unitName,
      workBaseTitle: baselineRow.workBaseTitle,
      worksheetUrl: baselineRow.worksheetUrl,
    });
  }

  const summary = {
    total: rows.length,
    exactContentCountMatches: rows.filter((row) => row.exactContentCountMatch).length,
    exactDescriptionCountMatches: rows.filter(
      (row) => row.exactDescriptionCountMatch,
    ).length,
    exactQuestionCountMatches: rows.filter((row) => row.exactQuestionCountMatch).length,
    exactPageMatches: rows.filter((row) => row.pageMatch).length,
    lowConfidenceLessons: rows.filter((row) => row.lowConfidenceMatchCount > 0).length,
    byType: ["intro", "reading", "deepening"].reduce<Record<string, unknown>>(
      (accumulator, lessonTypeKey) => {
        const subset = rows.filter(
          (row) => row.lessonSectionTypeKey === lessonTypeKey,
        );
        accumulator[lessonTypeKey] = {
          total: subset.length,
          exactPageMatches: subset.filter((row) => row.pageMatch).length,
          exactQuestionCountMatches: subset.filter(
            (row) => row.exactQuestionCountMatch,
          ).length,
          exactDescriptionCountMatches: subset.filter(
            (row) => row.exactDescriptionCountMatch,
          ).length,
          exactContentCountMatches: subset.filter(
            (row) => row.exactContentCountMatch,
          ).length,
        };
        return accumulator;
      },
      {},
    ),
  };

  const report = {
    generatedAt: new Date().toISOString(),
    summary,
    worstPageMismatches: [...rows]
      .filter((row) => row.pageMismatchCount > 0)
      .sort((left, right) => right.pageMismatchCount - left.pageMismatchCount)
      .slice(0, 15),
    rows,
    skipped,
  };

  await writeFile(
    path.join(OUTPUT_DIR, "report.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
