import { DOMParser } from "@xmldom/xmldom";
import fs from "node:fs/promises";

const LESSON_IDS = [
  "2095209",
  "2165204",
  "2095933",
  "2083298",
  "2066434",
  "2175299",
  "2083297",
  "2095932",
  "2099655",
];

async function fetchJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} for ${url}`);
  }
  return response.json();
}

function findWorksheetUrl(report: Record<string, unknown>, lessonId: string): string | null {
  for (const value of Object.values(report)) {
    if (!Array.isArray(value)) {
      continue;
    }

    const hit = value.find(
      (entry): entry is { lessonId?: string; worksheetUrl?: string } =>
        typeof entry === "object" &&
        entry !== null &&
        "lessonId" in entry &&
        (entry as { lessonId?: string }).lessonId === lessonId &&
        "worksheetUrl" in entry,
    );

    if (hit?.worksheetUrl) {
      return hit.worksheetUrl;
    }
  }

  return null;
}

async function main() {
  const report = JSON.parse(
    await fs.readFile(
      new URL("../../output/qa/live/cluster-a-high-accuracy-compare-2026-04-20/report.json", import.meta.url),
      "utf8",
    ),
  ) as Record<string, unknown>;
  for (const lessonId of LESSON_IDS) {
    const worksheetUrl = findWorksheetUrl(report, lessonId);
    if (!worksheetUrl) {
      console.log(JSON.stringify({ lessonId, error: "Missing worksheetUrl" }));
      continue;
    }

    const tasks = (await fetchJson(
      `http://127.0.0.1:3002/datasets/classe-live/lessons/${lessonId}/tasks`,
    )) as Array<{ externalTaskId?: string; id?: string }>;

    const taskIds = tasks.map((task) => String(task.externalTaskId ?? task.id ?? ""));
    const payloadData = (await fetchJson(
      "http://127.0.0.1:3002/datasets/classe-live/tasks/payloads",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskIds, lessonId }),
      },
    )) as { payloads?: unknown[] };
    const payloads = payloadData.payloads ?? [];

    const moduleXmlResponse = await fetch("http://127.0.0.1:3002/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        payloads,
        datasetId: "classe-live",
        lessonId,
        splitOptions: { includeAreaOne: true, pageStartIndex: 1 },
      }),
    });
    if (!moduleXmlResponse.ok) {
      throw new Error(`render failed for ${lessonId}: ${moduleXmlResponse.status}`);
    }
    const moduleXml = await moduleXmlResponse.text();

    const splitXmlResponse = await fetch("http://127.0.0.1:3002/renderSplitScreen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        payloads,
        datasetId: "classe-live",
        lessonId,
        splitOptions: { includeAreaOne: true, pageStartIndex: 1 },
      }),
    });
    if (!splitXmlResponse.ok) {
      throw new Error(`renderSplit failed for ${lessonId}: ${splitXmlResponse.status}`);
    }
    const splitXml = await splitXmlResponse.text();

    const doc = new DOMParser().parseFromString(moduleXml, "text/xml");
    const generatedQuestions = Array.from(doc.getElementsByTagName("question"))
      .map((question) => ({
        type: question.getAttribute("type") || "",
        name:
          question
            .getElementsByTagName("name")[0]
            ?.textContent?.replace(/\s+/g, " ")
            .trim() || "",
      }))
      .filter((question) => question.type !== "category");

    const generatedQuestionPages = generatedQuestions
      .filter((question) => question.type !== "description")
      .map((question) => Number(question.name.match(/^Page (\d+)/)?.[1] ?? "1"));
    const generatedDescriptionCount = generatedQuestions.filter(
      (question) => question.type === "description",
    ).length;
    const generatedContentCount = Array.from(splitXml.matchAll(/<page\b/g)).length;

    const actualQuestionsRes = (await fetchJson(
      "http://127.0.0.1:3002/render/moodle-worksheet-questions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ worksheetUrl }),
      },
    )) as { questions?: Array<{ pageLabel?: string; questionType?: string }> };
    const actualQuestions = actualQuestionsRes.questions ?? [];
    const actualQuestionPages = actualQuestions
      .filter((question) => question.questionType !== "qtype_description")
      .map((question) => Number(String(question.pageLabel ?? "").match(/(\d+)/)?.[1] ?? "1"));
    const actualDescriptionCount = actualQuestions.filter(
      (question) => question.questionType === "qtype_description",
    ).length;

    const actualContentRes = (await fetchJson(
      "http://127.0.0.1:3002/render/moodle-worksheet-content-pages",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ worksheetUrl }),
      },
    )) as { contentCount?: number };

    console.log(
      JSON.stringify(
        {
          lessonId,
          worksheetUrl,
          generatedQuestionPages,
          actualQuestionPages,
          generatedDescriptionCount,
          actualDescriptionCount,
          generatedContentCount,
          actualContentCount: actualContentRes.contentCount ?? 0,
        },
        null,
        2,
      ),
    );
  }
}

await main();
