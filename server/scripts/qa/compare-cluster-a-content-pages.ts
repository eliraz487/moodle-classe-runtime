import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { RenderService } from "../../src/render/render.service";

const BASE_URL = "http://127.0.0.1:3002";
const OUTPUT_DIR = path.resolve(
  "output/qa/live/cluster-a-content-compare",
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

type LessonTask = {
  externalTaskId?: string | number | null;
  id?: string | number | null;
};

type PayloadResponse = {
  payloads?: unknown[];
};

type MoodleContentPage = {
  contentHtml?: string;
  contentName?: string;
  order?: number;
};

type GeneratedContentPage = {
  html: string;
  order: number;
  pageNumber: number;
  text: string;
};

type ActualContentPage = {
  html: string;
  name: string;
  order: number;
  text: string;
};

type ContentRow = {
  actualContentCount: number;
  exactCountMatch: boolean;
  exactPageMatches: number;
  generatedContentCount: number;
  lessonId: string;
  lessonName: string;
  lessonNumber: number;
  lessonSectionTypeKey: string;
  pageComparisons: Array<{
    actualName: string;
    actualOrder: number;
    actualTextSample: string;
    exactTextMatch: boolean;
    generatedOrder: number;
    generatedPageNumber: number;
    generatedTextSample: string;
    score: number;
  }>;
  pair: string | null;
  totalComparedPages: number;
  unmatchedActualCount: number;
  unmatchedActualPages: Array<{
    name: string;
    order: number;
    textSample: string;
  }>;
  unmatchedGeneratedCount: number;
  unmatchedGeneratedPages: Array<{
    order: number;
    pageNumber: number;
    textSample: string;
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
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[“”„‟"׳״'`´]/g, " ")
    .replace(/[.,:;!?()[\]{}<>]/g, " ")
    .replace(/[־–—-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenSet(value: string): Set<string> {
  return new Set(
    normalizeText(value)
      .split(" ")
      .map((token) => token.trim())
      .filter((token) => token.length >= 2),
  );
}

function sampleText(value: string): string {
  return normalizeText(value).slice(0, 180);
}

function computeContentScore(
  generatedPage: GeneratedContentPage,
  actualPage: ActualContentPage,
): number {
  if (!generatedPage.text || !actualPage.text) {
    return -1;
  }

  if (generatedPage.text === actualPage.text) {
    return 1000;
  }

  if (
    generatedPage.text.includes(actualPage.text) ||
    actualPage.text.includes(generatedPage.text)
  ) {
    return 900 - Math.abs(generatedPage.text.length - actualPage.text.length);
  }

  const generatedTokens = tokenSet(generatedPage.text);
  const actualTokens = tokenSet(actualPage.text);
  let overlap = 0;
  generatedTokens.forEach((token) => {
    if (actualTokens.has(token)) {
      overlap += 1;
    }
  });

  const orderPenalty = Math.abs(generatedPage.order - actualPage.order) * 10;
  const lengthPenalty = Math.min(
    120,
    Math.abs(generatedPage.text.length - actualPage.text.length),
  );

  return overlap * 20 - orderPenalty - lengthPenalty;
}

function parseGeneratedContentPages(splitXml: string): GeneratedContentPage[] {
  const documentValue = new DOMParser().parseFromString(splitXml, "application/xml");
  return Array.from(documentValue.getElementsByTagName("page"))
    .map((pageNode, index) => {
      const pageNumber = Number(pageNode.getAttribute("pageNumber") ?? index + 1);
      const html = Array.from(pageNode.getElementsByTagName("item"))
        .map((itemNode) => itemNode.getElementsByTagName("html")[0]?.textContent ?? "")
        .filter(Boolean)
        .join("\n")
        .trim();

      return {
        html,
        order: index + 1,
        pageNumber,
        text: normalizeText(html),
      };
    })
    .filter((page) => page.html.length > 0);
}

function parseActualContentPages(contentPages: MoodleContentPage[]): ActualContentPage[] {
  return [...contentPages]
    .sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
    .map((contentPage, index) => {
      const html = String(contentPage.contentHtml ?? "").trim();
      return {
        html,
        name: String(contentPage.contentName ?? `עמוד ${index + 1}`),
        order: Number(contentPage.order ?? index + 1),
        text: normalizeText(html),
      };
    })
    .filter((page) => page.html.length > 0);
}

function matchContentPages(
  generatedPages: GeneratedContentPage[],
  actualPages: ActualContentPage[],
): {
  matches: Array<{
    actual: ActualContentPage;
    exactTextMatch: boolean;
    generated: GeneratedContentPage;
    score: number;
  }>;
  unmatchedActual: ActualContentPage[];
  unmatchedGenerated: GeneratedContentPage[];
} {
  const candidates: Array<{
    actualIndex: number;
    generatedIndex: number;
    score: number;
  }> = [];

  generatedPages.forEach((generatedPage, generatedIndex) => {
    actualPages.forEach((actualPage, actualIndex) => {
      const score = computeContentScore(generatedPage, actualPage);
      if (score >= 20) {
        candidates.push({
          actualIndex,
          generatedIndex,
          score,
        });
      }
    });
  });

  candidates.sort((left, right) => right.score - left.score);

  const usedActual = new Set<number>();
  const usedGenerated = new Set<number>();
  const matches: Array<{
    actual: ActualContentPage;
    exactTextMatch: boolean;
    generated: GeneratedContentPage;
    score: number;
  }> = [];

  candidates.forEach((candidate) => {
    if (
      usedActual.has(candidate.actualIndex) ||
      usedGenerated.has(candidate.generatedIndex)
    ) {
      return;
    }

    usedActual.add(candidate.actualIndex);
    usedGenerated.add(candidate.generatedIndex);
    const generatedPage = generatedPages[candidate.generatedIndex];
    const actualPage = actualPages[candidate.actualIndex];
    matches.push({
      actual: actualPage,
      exactTextMatch: generatedPage.text === actualPage.text,
      generated: generatedPage,
      score: candidate.score,
    });
  });

  return {
    matches,
    unmatchedActual: actualPages.filter((_, index) => !usedActual.has(index)),
    unmatchedGenerated: generatedPages.filter((_, index) => !usedGenerated.has(index)),
  };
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

  const rows: ContentRow[] = [];

  for (const baselineRow of baselineRows) {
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

    const splitXml = await service.renderSplitScreenXml(request as never);
    const generatedPages = parseGeneratedContentPages(splitXml);

    const actualContentResponse = await getJson<{
      contentPages?: MoodleContentPage[];
    }>(`${BASE_URL}/render/moodle-worksheet-content-pages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ worksheetUrl: baselineRow.worksheetUrl }),
    });

    const actualPages = parseActualContentPages(
      actualContentResponse.contentPages ?? [],
    );
    const { matches, unmatchedActual, unmatchedGenerated } = matchContentPages(
      generatedPages,
      actualPages,
    );

    rows.push({
      actualContentCount: actualPages.length,
      exactCountMatch: generatedPages.length === actualPages.length,
      exactPageMatches: matches.filter((match) => match.exactTextMatch).length,
      generatedContentCount: generatedPages.length,
      lessonId: baselineRow.lessonId,
      lessonName: baselineRow.lessonName,
      lessonNumber: baselineRow.lessonNumber,
      lessonSectionTypeKey: baselineRow.lessonSectionTypeKey,
      pageComparisons: matches.map((match) => ({
        actualName: match.actual.name,
        actualOrder: match.actual.order,
        actualTextSample: sampleText(match.actual.text),
        exactTextMatch: match.exactTextMatch,
        generatedOrder: match.generated.order,
        generatedPageNumber: match.generated.pageNumber,
        generatedTextSample: sampleText(match.generated.text),
        score: match.score,
      })),
      pair: baselineRow.pair ?? null,
      totalComparedPages: matches.length,
      unmatchedActualCount: unmatchedActual.length,
      unmatchedActualPages: unmatchedActual.map((page) => ({
        name: page.name,
        order: page.order,
        textSample: sampleText(page.text),
      })),
      unmatchedGeneratedCount: unmatchedGenerated.length,
      unmatchedGeneratedPages: unmatchedGenerated.map((page) => ({
        order: page.order,
        pageNumber: page.pageNumber,
        textSample: sampleText(page.text),
      })),
      unitId: baselineRow.unitId,
      unitName: baselineRow.unitName,
      workBaseTitle: baselineRow.workBaseTitle,
      worksheetUrl: baselineRow.worksheetUrl,
    });
  }

  const summary = {
    total: rows.length,
    exactCountMatches: rows.filter((row) => row.exactCountMatch).length,
    fullExactTextMatches: rows.filter(
      (row) =>
        row.exactCountMatch &&
        row.unmatchedActualCount === 0 &&
        row.unmatchedGeneratedCount === 0 &&
        row.totalComparedPages === row.exactPageMatches,
    ).length,
    byType: ["intro", "reading", "deepening"].reduce<Record<string, unknown>>(
      (accumulator, lessonTypeKey) => {
        const subset = rows.filter(
          (row) => row.lessonSectionTypeKey === lessonTypeKey,
        );
        accumulator[lessonTypeKey] = {
          total: subset.length,
          exactCountMatches: subset.filter((row) => row.exactCountMatch).length,
          fullExactTextMatches: subset.filter(
            (row) =>
              row.exactCountMatch &&
              row.unmatchedActualCount === 0 &&
              row.unmatchedGeneratedCount === 0 &&
              row.totalComparedPages === row.exactPageMatches,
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
    worstRows: [...rows]
      .sort((left, right) => {
        const leftPenalty =
          left.unmatchedActualCount +
          left.unmatchedGeneratedCount +
          (left.totalComparedPages - left.exactPageMatches);
        const rightPenalty =
          right.unmatchedActualCount +
          right.unmatchedGeneratedCount +
          (right.totalComparedPages - right.exactPageMatches);
        return rightPenalty - leftPenalty;
      })
      .slice(0, 20),
    rows,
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
