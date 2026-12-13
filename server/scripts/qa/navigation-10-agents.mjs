import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const BASE_WEB = (process.env.QA_BASE_WEB ?? "http://127.0.0.1:5175").replace(/\/+$/, "");
const BASE_API = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");

const timestamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
const outputDir = path.resolve("output", "qa", "navigation", timestamp);
const screenshotDir = path.join(outputDir, "screenshots");
const reportJsonPath = path.join(outputDir, "report.json");
const reportMdPath = path.join(outputDir, "report.md");

function toSlug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function assertOrThrow(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function routeToRegex(routePattern) {
  return new RegExp(`^${BASE_WEB}${routePattern}$`);
}

function isHtmlResponse(response) {
  const contentType = response.headers()["content-type"] ?? "";
  return contentType.includes("text/html");
}

function isXmlText(value) {
  if (!value) {
    return false;
  }

  return (
    value.includes("<?xml") ||
    value.includes("<module") ||
    value.includes("<mod>") ||
    value.includes("<splitScreen") ||
    value.includes("<page ")
  );
}

async function ensureOutputDirs() {
  await fs.mkdir(screenshotDir, { recursive: true });
}

async function fetchJson(url, init) {
  const response = await fetch(url, init);
  const body = await response.text();

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}: ${body || response.statusText}`);
  }

  return body.trim() ? JSON.parse(body) : null;
}

async function fetchText(url, init) {
  const response = await fetch(url, init);
  const body = await response.text();

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}: ${body || response.statusText}`);
  }

  return body;
}

async function resolveSeed() {
  const datasets = await fetchJson(`${BASE_API}/datasets`);
  assertOrThrow(Array.isArray(datasets) && datasets.length > 0, "No datasets found for QA");

  const dataset =
    datasets.find((entry) => entry.status === "ready") ??
    datasets[0];

  const units = await fetchJson(
    `${BASE_API}/datasets/${encodeURIComponent(dataset.id)}/units`,
  );
  assertOrThrow(Array.isArray(units) && units.length > 0, "No units found for selected dataset");

  let selectedUnit = units[0];
  let selectedLesson = null;
  let selectedTasks = [];

  for (const unit of units) {
    const lessons = await fetchJson(
      `${BASE_API}/datasets/${encodeURIComponent(dataset.id)}/units/${encodeURIComponent(unit.id)}/lessons`,
    );

    if (!Array.isArray(lessons) || lessons.length === 0) {
      continue;
    }

    for (const lesson of lessons) {
      const tasks = await fetchJson(
        `${BASE_API}/datasets/${encodeURIComponent(dataset.id)}/lessons/${encodeURIComponent(lesson.id)}/tasks`,
      );

      if (Array.isArray(tasks) && tasks.length > 0) {
        selectedUnit = unit;
        selectedLesson = lesson;
        selectedTasks = tasks.slice(0, 3);
        break;
      }
    }

    if (selectedLesson) {
      break;
    }
  }

  if (!selectedLesson) {
    const lessons = await fetchJson(
      `${BASE_API}/datasets/${encodeURIComponent(dataset.id)}/units/${encodeURIComponent(selectedUnit.id)}/lessons`,
    );
    assertOrThrow(Array.isArray(lessons) && lessons.length > 0, "No lessons found for fallback unit");
    selectedLesson = lessons[0];
    selectedTasks = [];
  }

  return {
    datasetId: dataset.id,
    datasetName: dataset.originalFileName ?? dataset.id,
    unitId: selectedUnit.id,
    unitExternalId: selectedUnit.externalUnitId ?? "",
    lessonId: selectedLesson.id,
    lessonLid: selectedLesson.lid ?? "",
    taskIds: selectedTasks.map((task) => task.id),
  };
}

async function checkNamespaceBoundaries() {
  const uiResponse = await fetch(`${BASE_WEB}/datasets`);
  const uiBody = await uiResponse.text();

  const apiResponse = await fetch(`${BASE_WEB}/api/datasets`);
  const apiBody = await apiResponse.text();

  let apiIsJson = false;
  try {
    const parsed = JSON.parse(apiBody);
    apiIsJson = Array.isArray(parsed);
  } catch {
    apiIsJson = false;
  }

  return {
    uiRoute: {
      url: `${BASE_WEB}/datasets`,
      status: uiResponse.status,
      contentType: uiResponse.headers.get("content-type") ?? "",
      looksLikeSpaHtml:
        (uiResponse.headers.get("content-type") ?? "").includes("text/html") &&
        uiBody.includes("<div id=\"root\"></div>"),
    },
    apiRoute: {
      url: `${BASE_WEB}/api/datasets`,
      status: apiResponse.status,
      contentType: apiResponse.headers.get("content-type") ?? "",
      isJsonArray: apiIsJson,
    },
  };
}

async function runRenderSanity(seed) {
  if (seed.taskIds.length === 0) {
    return {
      checked: false,
      ok: false,
      reason: "No tasks available to validate render endpoints",
    };
  }

  const payloadResponse = await fetchJson(
    `${BASE_API}/datasets/${encodeURIComponent(seed.datasetId)}/tasks/payloads`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ taskIds: seed.taskIds }),
    },
  );

  const payloads = payloadResponse.payloads ?? [];
  assertOrThrow(payloads.length > 0, "Render sanity failed: no payloads returned");

  const renderXml = await fetchText(`${BASE_API}/render`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      payloads,
      category: "qa",
      debug: false,
    }),
  });

  const splitXml = await fetchText(`${BASE_API}/renderSplitScreen`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      payloads,
      splitOptions: {
        pageStartIndex: 1,
        includeAreaOne: true,
      },
      debug: false,
    }),
  });

  return {
    checked: true,
    ok: isXmlText(renderXml) && isXmlText(splitXml),
    payloadCount: payloads.length,
    renderChars: renderXml.length,
    splitChars: splitXml.length,
  };
}

async function ensureSpaPage(page, expectedRoutePattern) {
  await page.waitForURL(routeToRegex(expectedRoutePattern), { timeout: 45000 });
  await page.waitForSelector(".page-layout", { timeout: 45000 });
}

async function goToAndValidateHtml(page, route, expectedRoutePattern, selector) {
  const response = await page.goto(`${BASE_WEB}${route}`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });

  assertOrThrow(Boolean(response), `No response for route ${route}`);
  assertOrThrow(isHtmlResponse(response), `Expected text/html for route ${route}`);

  await ensureSpaPage(page, expectedRoutePattern);
  if (selector) {
    await page.waitForSelector(selector, { timeout: 30000 });
  }

  try {
    await page.waitForLoadState("networkidle", { timeout: 5000 });
  } catch {
    // Pages that poll status endpoints may never become fully network-idle.
  }
}

async function getLessonGridColumnsCount(page) {
  await page.waitForSelector(".lesson-list__grid", { timeout: 30000 });

  const template = await page.locator(".lesson-list__grid").evaluate(
    (element) => window.getComputedStyle(element).gridTemplateColumns,
  );

  const columnsCount = template.split(" ").filter((token) => token.trim().length > 0).length;
  return { template, columnsCount };
}

async function scenarioRootFlow(context) {
  const { page, seed, record } = context;

  await goToAndValidateHtml(page, "/", "\\/datasets", ".dataset-card");
  record("opened-root");

  await page
    .locator(".dataset-card .dataset-card__actions .button--secondary")
    .first()
    .click();
  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/units");
  record("navigated-to-units", { url: page.url() });

  const expectedUnitCard = seed.unitExternalId
    ? page.locator(".unit-selector__card").filter({
        hasText: `unitid: ${seed.unitExternalId}`,
      })
    : page.locator(".unit-selector__card");

  if ((await expectedUnitCard.count()) > 0) {
    await expectedUnitCard.first().click();
    await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/units\\/[^/]+\\/lessons");
  } else {
    await goToAndValidateHtml(
      page,
      `/datasets/${seed.datasetId}/units/${seed.unitId}/lessons`,
      `\\/datasets\\/${seed.datasetId}\\/units\\/${seed.unitId}\\/lessons`,
      ".lesson-list__grid",
    );
  }

  record("navigated-to-lessons", { url: page.url() });

  const grid = await getLessonGridColumnsCount(page);
  record("lesson-grid", grid);
  assertOrThrow(
    grid.columnsCount === 3,
    `Expected lessons grid to have 3 columns, got ${grid.columnsCount} (${grid.template})`,
  );

  const lessonByLid = page.locator(".lesson-list__card").filter({
    hasText: String(seed.lessonLid),
  });
  if ((await lessonByLid.count()) > 0) {
    await lessonByLid.first().click();
  } else {
    await page.locator(".lesson-list__card").first().click();
  }

  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/lessons\\/[^/]+\\/tasks");
  await page.waitForSelector(".task-list", { timeout: 30000 });
  record("navigated-to-tasks", { url: page.url() });

  const continueButton = page
    .getByRole("button", { name: /המשך לאוטומציה|continue/i })
    .first();

  await continueButton.waitFor({ state: "visible", timeout: 30000 });
  const enabledDeadline = Date.now() + 15000;
  while (await continueButton.isDisabled()) {
    if (Date.now() > enabledDeadline) {
      throw new Error("Continue to automation button is disabled");
    }
    await page.waitForTimeout(300);
  }

  await continueButton.click();

  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/lessons\\/[^/]+\\/automation.*");
  record("navigated-to-automation", { url: page.url() });

  await page
    .getByRole("button", { name: /חזרה למשימות|back to tasks/i })
    .first()
    .click();
  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/lessons\\/[^/]+\\/tasks");
  record("back-to-tasks", { url: page.url() });
}

async function scenarioDirectWithRefresh(context, route, routePattern, selector) {
  const { page, record } = context;

  await goToAndValidateHtml(page, route, routePattern, selector);
  record("direct-open", { route, url: page.url() });

  const reloadResponse = await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
  assertOrThrow(Boolean(reloadResponse), `No response on reload for ${route}`);
  assertOrThrow(isHtmlResponse(reloadResponse), `Expected html on reload for ${route}`);

  await ensureSpaPage(page, routePattern);
  if (selector) {
    await page.waitForSelector(selector, { timeout: 30000 });
  }

  try {
    await page.waitForLoadState("networkidle", { timeout: 5000 });
  } catch {
    // Pages that poll status endpoints may never become fully network-idle.
  }
  record("refresh-ok", { route, url: page.url() });
}

async function scenarioHistory(context) {
  const { page, seed, record } = context;

  await goToAndValidateHtml(
    page,
    `/datasets/${seed.datasetId}/units`,
    `\\/datasets\\/${seed.datasetId}\\/units`,
    ".unit-selector__card",
  );
  record("history-start-units");

  await page.locator(".unit-selector__card").first().click();
  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/units\\/[^/]+\\/lessons");
  record("history-lessons");

  await page.locator(".lesson-list__card").first().click();
  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/lessons\\/[^/]+\\/tasks");
  record("history-tasks");

  await page.goBack({ waitUntil: "domcontentloaded" });
  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/units\\/[^/]+\\/lessons");
  record("history-back-1");

  await page.goBack({ waitUntil: "domcontentloaded" });
  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/units");
  record("history-back-2");

  await page.goForward({ waitUntil: "domcontentloaded" });
  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/units\\/[^/]+\\/lessons");
  record("history-forward-1");

  await page.goForward({ waitUntil: "domcontentloaded" });
  await ensureSpaPage(page, "\\/datasets\\/[^/]+\\/lessons\\/[^/]+\\/tasks");
  record("history-forward-2");
}

async function scenarioBreadcrumbs(context) {
  const { page, seed, record } = context;

  await goToAndValidateHtml(
    page,
    `/datasets/${seed.datasetId}/lessons/${seed.lessonId}/tasks`,
    `\\/datasets\\/${seed.datasetId}\\/lessons\\/${seed.lessonId}\\/tasks`,
    ".task-list",
  );
  record("breadcrumbs-start");

  const crumbLinks = page.locator(".page-layout__crumb-link");
  assertOrThrow((await crumbLinks.count()) >= 2, "Expected at least 2 breadcrumb links");

  await crumbLinks.nth(1).click();
  await ensureSpaPage(page, `\\/datasets\\/${seed.datasetId}\\/units`);
  record("breadcrumbs-to-units");

  await page.locator(".page-layout__crumb-link").first().click();
  await ensureSpaPage(page, "\\/datasets");
  record("breadcrumbs-to-datasets");
}

async function scenarioInvalidDataset(context) {
  const { page, record } = context;
  const invalidDataset = "00000000-0000-0000-0000-000000000000";

  await goToAndValidateHtml(
    page,
    `/datasets/${invalidDataset}/units`,
    `\\/datasets\\/${invalidDataset}\\/units`,
    ".status-banner--error, .ant-alert-error",
  );
  record("invalid-dataset-opened", { url: page.url() });

  await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
  await ensureSpaPage(page, `\\/datasets\\/${invalidDataset}\\/units`);
  await page.waitForSelector(".status-banner--error, .ant-alert-error", { timeout: 30000 });
  record("invalid-dataset-refresh-ok");
}

async function runScenario(browser, scenario, seed) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();

  const startedAt = Date.now();
  const steps = [];
  const record = (step, details = {}) => {
    steps.push({ step, ...details });
  };

  try {
    await scenario.run({ page, seed, record });

    return {
      agentId: scenario.agentId,
      name: scenario.name,
      ok: true,
      durationMs: Date.now() - startedAt,
      steps,
      screenshot: null,
      error: null,
    };
  } catch (error) {
    const screenshotName = `agent-${scenario.agentId}-${toSlug(scenario.name)}.png`;
    const screenshotPath = path.join(screenshotDir, screenshotName);

    try {
      await page.screenshot({ path: screenshotPath, fullPage: true });
    } catch {
      // Ignore screenshot capture errors to preserve root failure.
    }

    return {
      agentId: scenario.agentId,
      name: scenario.name,
      ok: false,
      durationMs: Date.now() - startedAt,
      steps,
      screenshot: path.join("screenshots", screenshotName),
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await context.close();
  }
}

function buildScenarios(seed) {
  const taskIdsQuery = encodeURIComponent(seed.taskIds.join(","));

  return [
    {
      agentId: 1,
      name: "Root Flow",
      run: scenarioRootFlow,
    },
    {
      agentId: 2,
      name: "Direct /datasets + refresh",
      run: (context) => scenarioDirectWithRefresh(context, "/datasets", "\\/datasets", ".dataset-grid"),
    },
    {
      agentId: 3,
      name: "Direct units + refresh",
      run: (context) =>
        scenarioDirectWithRefresh(
          context,
          `/datasets/${seed.datasetId}/units`,
          `\\/datasets\\/${seed.datasetId}\\/units`,
          ".unit-selector__grid",
        ),
    },
    {
      agentId: 4,
      name: "Direct lessons + refresh",
      run: async (context) => {
        await scenarioDirectWithRefresh(
          context,
          `/datasets/${seed.datasetId}/units/${seed.unitId}/lessons`,
          `\\/datasets\\/${seed.datasetId}\\/units\\/${seed.unitId}\\/lessons`,
          ".lesson-list__grid",
        );

        const grid = await getLessonGridColumnsCount(context.page);
        context.record("lesson-grid", grid);
        assertOrThrow(
          grid.columnsCount === 3,
          `Expected lessons grid to have 3 columns, got ${grid.columnsCount} (${grid.template})`,
        );
      },
    },
    {
      agentId: 5,
      name: "Direct tasks + refresh",
      run: (context) =>
        scenarioDirectWithRefresh(
          context,
          `/datasets/${seed.datasetId}/lessons/${seed.lessonId}/tasks`,
          `\\/datasets\\/${seed.datasetId}\\/lessons\\/${seed.lessonId}\\/tasks`,
          ".task-list",
        ),
    },
    {
      agentId: 6,
      name: "Direct automation + refresh",
      run: (context) =>
        scenarioDirectWithRefresh(
          context,
          `/datasets/${seed.datasetId}/lessons/${seed.lessonId}/automation?taskIds=${taskIdsQuery}`,
          `\\/datasets\\/${seed.datasetId}\\/lessons\\/${seed.lessonId}\\/automation.*`,
          ".automation-page__grid",
        ),
    },
    {
      agentId: 7,
      name: "Back/Forward Flow",
      run: scenarioHistory,
    },
    {
      agentId: 8,
      name: "Breadcrumb Navigation",
      run: scenarioBreadcrumbs,
    },
    {
      agentId: 9,
      name: "Invalid Dataset Path",
      run: scenarioInvalidDataset,
    },
    {
      agentId: 10,
      name: "Concurrency Same Dataset",
      run: scenarioRootFlow,
    },
  ];
}

function buildMarkdownReport(params) {
  const { summary, namespaceChecks, renderSanity, scenarioResults, seed } = params;
  const lines = [];

  lines.push("# Navigation QA - 10 Agents");
  lines.push("");
  lines.push(`- Timestamp: ${new Date().toISOString()}`);
  lines.push(`- Base web: ${BASE_WEB}`);
  lines.push(`- Base api: ${BASE_API}`);
  lines.push(`- Dataset: ${seed.datasetName} (${seed.datasetId})`);
  lines.push(`- Seed unit: ${seed.unitId}`);
  lines.push(`- Seed lesson: ${seed.lessonId}`);
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(`- Total agents: ${summary.totalAgents}`);
  lines.push(`- Passed: ${summary.passedAgents}`);
  lines.push(`- Failed: ${summary.failedAgents}`);
  lines.push(`- Happy flow passed: ${summary.happyFlowPassed ? "yes" : "no"}`);
  lines.push(`- Deep links passed: ${summary.deepLinksPassed ? "yes" : "no"}`);
  lines.push(`- Lesson grid is 3 columns: ${summary.lessonGridThreeColumns ? "yes" : "no"}`);
  lines.push("");
  lines.push("## Namespace checks");
  lines.push("");
  lines.push(
    `- UI route /datasets => status ${namespaceChecks.uiRoute.status}, content-type ${namespaceChecks.uiRoute.contentType}, spa-html ${namespaceChecks.uiRoute.looksLikeSpaHtml}`,
  );
  lines.push(
    `- API route /api/datasets => status ${namespaceChecks.apiRoute.status}, content-type ${namespaceChecks.apiRoute.contentType}, json-array ${namespaceChecks.apiRoute.isJsonArray}`,
  );
  lines.push("");
  lines.push("## Render sanity");
  lines.push("");
  lines.push(`- Checked: ${renderSanity.checked ? "yes" : "no"}`);
  lines.push(`- OK: ${renderSanity.ok ? "yes" : "no"}`);
  if (renderSanity.reason) {
    lines.push(`- Reason: ${renderSanity.reason}`);
  }
  if (renderSanity.payloadCount) {
    lines.push(`- Payload count: ${renderSanity.payloadCount}`);
  }
  lines.push("");
  lines.push("## Agents");
  lines.push("");
  lines.push("| Agent | Scenario | Status | Duration ms | Error | Screenshot |");
  lines.push("| --- | --- | --- | ---: | --- | --- |");

  for (const row of scenarioResults) {
    lines.push(
      `| ${row.agentId} | ${row.name} | ${row.ok ? "PASS" : "FAIL"} | ${row.durationMs} | ${row.error ?? ""} | ${row.screenshot ?? ""} |`,
    );
  }

  return lines.join("\n");
}

async function main() {
  await ensureOutputDirs();

  const seed = await resolveSeed();
  const namespaceChecks = await checkNamespaceBoundaries();
  const renderSanity = await runRenderSanity(seed);

  const browser = await chromium.launch({ headless: true });
  const scenarios = buildScenarios(seed);
  const scenarioResults = await Promise.all(
    scenarios.map((scenario) => runScenario(browser, scenario, seed)),
  );
  await browser.close();

  const failedAgents = scenarioResults.filter((entry) => !entry.ok).length;
  const passedAgents = scenarioResults.length - failedAgents;

  const lessonGridThreeColumns = scenarioResults
    .flatMap((entry) => entry.steps)
    .filter((step) => step.step === "lesson-grid")
    .every((step) => step.columnsCount === 3);

  const summary = {
    totalAgents: scenarioResults.length,
    passedAgents,
    failedAgents,
    happyFlowPassed:
      (scenarioResults.find((entry) => entry.agentId === 1)?.ok ?? false) &&
      (scenarioResults.find((entry) => entry.agentId === 10)?.ok ?? false),
    deepLinksPassed: [2, 3, 4, 5, 6].every(
      (agentId) => scenarioResults.find((entry) => entry.agentId === agentId)?.ok ?? false,
    ),
    lessonGridThreeColumns,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    baseWeb: BASE_WEB,
    baseApi: BASE_API,
    seed,
    namespaceChecks,
    renderSanity,
    summary,
    scenarioResults,
  };

  const markdown = buildMarkdownReport({
    summary,
    namespaceChecks,
    renderSanity,
    scenarioResults,
    seed,
  });

  await fs.writeFile(reportJsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await fs.writeFile(reportMdPath, `${markdown}\n`, "utf8");

  console.log(JSON.stringify({
    outputDir,
    reportJsonPath,
    reportMdPath,
    summary,
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
