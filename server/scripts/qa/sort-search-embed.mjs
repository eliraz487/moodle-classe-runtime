import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const BASE_WEB = (process.env.QA_BASE_WEB ?? "http://127.0.0.1:5175").replace(/\/+$/, "");
const BASE_API = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");

const timestamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
const outputDir = path.resolve("output", "qa", "sort-search-embed", timestamp);
const screenshotPath = path.join(outputDir, "failure.png");
const reportJsonPath = path.join(outputDir, "report.json");
const reportMdPath = path.join(outputDir, "report.md");

const PREFERRED_SEED = {
  datasetId: "e974be1e-d51f-4223-9cde-e9d6bed89bc7",
  unitId: "3ffea505-1d89-49bd-b450-01536a0847e9",
  lessonId: "30328dd9-546d-4303-9d91-82eabdcf9fd6",
  taskIds: [
    "6a7831f3-c0f5-4295-b716-0665ea609636",
    "aee9ec4e-f808-4cbc-8663-3067e20caf87",
    "5c770d95-884b-4143-b8b1-34a05e581f31",
  ],
};

function assertOrThrow(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function parseSearch(url) {
  return new URL(url).searchParams;
}

function normalizeText(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

async function ensureOutputDirs() {
  await fs.mkdir(outputDir, { recursive: true });
}

async function fetchJson(url, init) {
  const response = await fetch(url, init);
  const body = await response.text();

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}: ${body || response.statusText}`);
  }

  return body.trim() ? JSON.parse(body) : null;
}

async function waitForQuery(page, predicate, timeoutMs = 12000) {
  const startedAt = Date.now();

  for (;;) {
    const params = parseSearch(page.url());
    if (predicate(params)) {
      return true;
    }

    if (Date.now() - startedAt > timeoutMs) {
      return false;
    }

    await page.waitForTimeout(120);
  }
}

async function resolveSeed() {
  try {
    const tasks = await fetchJson(
      `${BASE_API}/datasets/${encodeURIComponent(PREFERRED_SEED.datasetId)}/lessons/${encodeURIComponent(PREFERRED_SEED.lessonId)}/tasks`,
    );

    if (Array.isArray(tasks) && tasks.length > 0) {
      const taskIds = new Set(tasks.map((task) => String(task.id)));
      if (PREFERRED_SEED.taskIds.every((taskId) => taskIds.has(taskId))) {
        return PREFERRED_SEED;
      }
    }
  } catch {
    // Fallback to dynamic discovery below.
  }

  const datasets = await fetchJson(`${BASE_API}/datasets`);
  assertOrThrow(Array.isArray(datasets) && datasets.length > 0, "No datasets found for QA");

  const dataset = datasets.find((entry) => entry.status === "ready") ?? datasets[0];
  const units = await fetchJson(`${BASE_API}/datasets/${encodeURIComponent(dataset.id)}/units`);
  assertOrThrow(Array.isArray(units) && units.length > 0, "No units found for selected dataset");

  const unit = units[0];
  const lessons = await fetchJson(
    `${BASE_API}/datasets/${encodeURIComponent(dataset.id)}/units/${encodeURIComponent(unit.id)}/lessons`,
  );
  assertOrThrow(Array.isArray(lessons) && lessons.length > 0, "No lessons found for selected unit");

  const lesson = lessons[0];
  const tasks = await fetchJson(
    `${BASE_API}/datasets/${encodeURIComponent(dataset.id)}/lessons/${encodeURIComponent(lesson.id)}/tasks`,
  );
  assertOrThrow(Array.isArray(tasks) && tasks.length > 0, "No tasks found for selected lesson");

  return {
    datasetId: dataset.id,
    unitId: unit.id,
    lessonId: lesson.id,
    taskIds: tasks.slice(0, 3).map((task) => task.id),
  };
}

async function pickSelectOptionByIndex(page, selectClass, optionIndex) {
  const select = page.locator(selectClass).first();
  await select.waitFor({ state: "visible", timeout: 15000 });
  await select.click();

  const option = page.locator(".ant-select-dropdown .ant-select-item-option").nth(optionIndex);
  await option.waitFor({ state: "visible", timeout: 15000 });
  await option.dispatchEvent("click");
}

async function runSortSearchChecks(page, seed, details) {
  await page.goto(`${BASE_WEB}/datasets/${seed.datasetId}/units`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.waitForSelector(".unit-selector__card", { timeout: 30000 });

  const unitName = normalizeText(await page.locator(".unit-selector__card-title").first().textContent());
  const unitQuery = unitName.slice(0, Math.min(3, unitName.length)).trim();

  if (unitQuery) {
    await page.locator(".unit-selector__search input").fill(unitQuery);
    await waitForQuery(page, (params) => params.get("q") === unitQuery);
    await page.locator(".unit-selector__search input").fill("");
  }

  await pickSelectOptionByIndex(page, ".unit-selector__sort", 1);
  const unitSortDescInUrl = await waitForQuery(
    page,
    (params) => params.get("sort") === "unit_id_desc",
  );
  await pickSelectOptionByIndex(page, ".unit-selector__sort", 0);

  await page.goto(`${BASE_WEB}/datasets/${seed.datasetId}/units/${seed.unitId}/lessons`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.waitForSelector(".lesson-list__card", { timeout: 30000 });

  const lessonName = normalizeText(await page.locator(".lesson-list__card-title").first().textContent());
  const lessonQuery = lessonName.slice(0, Math.min(3, lessonName.length)).trim();

  if (lessonQuery) {
    await page.locator(".lesson-list__search input").fill(lessonQuery);
    await waitForQuery(page, (params) => params.get("q") === lessonQuery);
    await page.locator(".lesson-list__search input").fill("");
  }

  await pickSelectOptionByIndex(page, ".lesson-list__sort", 1);
  const lessonSortDescInUrl = await waitForQuery(
    page,
    (params) => params.get("sort") === "lesson_id_desc",
  );
  await pickSelectOptionByIndex(page, ".lesson-list__sort", 0);

  await page.goto(`${BASE_WEB}/datasets/${seed.datasetId}/lessons/${seed.lessonId}/tasks`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.waitForSelector(".task-list__item", { timeout: 30000 });

  const taskName = normalizeText(await page.locator(".task-list__item-title").first().textContent());
  const taskQuery = taskName.slice(0, Math.min(3, taskName.length)).trim();

  if (taskQuery) {
    await page.locator(".task-list__search input").fill(taskQuery);
    await waitForQuery(page, (params) => params.get("q") === taskQuery);
    await page.locator(".task-list__search input").fill("");
  }

  await pickSelectOptionByIndex(page, ".task-list__sort", 1);
  const taskSortDescInUrl = await waitForQuery(
    page,
    (params) => params.get("sort") === "task_id_desc",
  );

  const taskIdTopDesc = normalizeText(
    (await page
      .locator(".task-list__item")
      .first()
      .locator(".task-list__item-tags .ant-tag")
      .first()
      .textContent()) ?? "",
  );

  await pickSelectOptionByIndex(page, ".task-list__sort", 0);

  details.sortSearch = {
    unitQuery,
    lessonQuery,
    taskQuery,
    unitSortDescInUrl,
    lessonSortDescInUrl,
    taskSortDescInUrl,
    taskIdTopDesc,
  };

  assertOrThrow(unitSortDescInUrl, "Unit sort state was not persisted to URL");
  assertOrThrow(lessonSortDescInUrl, "Lesson sort state was not persisted to URL");
  assertOrThrow(taskSortDescInUrl, "Task sort state was not persisted to URL");
}

async function waitVisibleXmlPreview(page, timeout = 60000) {
  const preview = page.locator(".xml-preview__content:visible").first();
  await preview.waitFor({ state: "visible", timeout });
  return preview;
}

async function runModuleEditorChecks(page, seed, details) {
  const taskIds = seed.taskIds.join(",");
  assertOrThrow(Boolean(taskIds), "No task ids for automation QA");

  await page.goto(
    `${BASE_WEB}/datasets/${seed.datasetId}/lessons/${seed.lessonId}/automation?taskIds=${encodeURIComponent(taskIds)}`,
    {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    },
  );

  await page.waitForSelector(".automation-actions__buttons .ant-btn", { timeout: 30000 });

  await page.locator(".automation-actions__buttons .ant-btn").nth(0).click();
  await page.waitForFunction(
    () => !document.querySelector(".automation-actions__buttons .ant-btn.ant-btn-loading"),
    undefined,
    { timeout: 60000 },
  );

  const modulePreview = await waitVisibleXmlPreview(page, 60000);
  const moduleXmlRaw = await modulePreview.inputValue();
  assertOrThrow(moduleXmlRaw.includes("<?xml"), "Module XML was not generated");

  const stageSegmented = page.locator(".automation-page__editor-toolbar .ant-segmented:visible").first();
  await stageSegmented.waitFor({ state: "visible", timeout: 30000 });
  await stageSegmented.locator(".ant-segmented-item").nth(1).click();

  await page.waitForSelector(".module-editor__field", { timeout: 30000 });
  const moduleEditableFieldsCount = await page.locator(".module-editor__field").count();
  assertOrThrow(moduleEditableFieldsCount > 0, "Module editor has no editable fields");

  const fieldModeSegmented = page
    .locator(".module-editor__field .module-editor__mode.ant-segmented:visible")
    .first();
  await fieldModeSegmented.waitFor({ state: "visible", timeout: 30000 });
  await fieldModeSegmented.locator(".ant-segmented-item").nth(1).click();

  const sourceEditor = page.locator(".module-editor__source:visible").first();
  await sourceEditor.waitFor({ state: "visible", timeout: 30000 });

  const htmlProbe =
    '<p>embed-check</p><iframe src="https://www.youtube.com/embed/TEST123"></iframe><iframe src="https://evil.example/embed/blocked"></iframe>';
  await sourceEditor.fill(htmlProbe);

  await page.waitForFunction(
    () => document.querySelectorAll(".module-editor .ant-tag-warning").length > 0,
    undefined,
    { timeout: 15000 },
  );
  const moduleSanitizedTagCount = await page.locator(".module-editor .ant-tag-warning").count();

  await stageSegmented.locator(".ant-segmented-item").nth(0).click();
  const editedPreview = await waitVisibleXmlPreview(page, 30000);
  const editedModuleXml = await editedPreview.inputValue();

  const moduleAllowedDomainRetained = editedModuleXml.includes("youtube.com/embed/TEST123");
  const moduleBlockedDomainRemoved = !editedModuleXml.includes("evil.example/embed/blocked");

  assertOrThrow(moduleAllowedDomainRetained, "Allowed embed domain was not retained in module XML");
  assertOrThrow(moduleBlockedDomainRemoved, "Blocked embed domain was not removed from module XML");

  await page.locator(".automation-actions__buttons .ant-btn").nth(1).click();
  await page.waitForFunction(
    () => !document.querySelector(".automation-actions__buttons .ant-btn.ant-btn-loading"),
    undefined,
    { timeout: 60000 },
  );
  await page.locator(".ant-tabs-tab[data-node-key='split']").click();
  const splitPreview = await waitVisibleXmlPreview(page, 30000);
  const splitXmlRaw = await splitPreview.inputValue();

  details.editor = {
    moduleEditableFieldsCount,
    moduleSanitizedTagCount,
    moduleAllowedDomainRetained,
    moduleBlockedDomainRemoved,
    splitXmlHasPages: /<page\b/i.test(splitXmlRaw),
  };
}

function buildMarkdownReport(report) {
  const lines = [];
  lines.push("# Sort/Search + Module Editor QA");
  lines.push("");
  lines.push(`- Timestamp: ${report.generatedAt}`);
  lines.push(`- Base web: ${report.baseWeb}`);
  lines.push(`- Base api: ${report.baseApi}`);
  lines.push(`- Dataset: ${report.seed.datasetId}`);
  lines.push(`- Lesson: ${report.seed.lessonId}`);
  lines.push(`- Status: ${report.ok ? "PASS" : "FAIL"}`);
  if (!report.ok && report.error) {
    lines.push(`- Error: ${report.error}`);
  }
  lines.push("");
  lines.push("## Details");
  lines.push("");
  lines.push(`- Unit sort persisted: ${report.details.sortSearch?.unitSortDescInUrl ? "yes" : "no"}`);
  lines.push(`- Lesson sort persisted: ${report.details.sortSearch?.lessonSortDescInUrl ? "yes" : "no"}`);
  lines.push(`- Task sort persisted: ${report.details.sortSearch?.taskSortDescInUrl ? "yes" : "no"}`);
  lines.push(`- Module fields: ${report.details.editor?.moduleEditableFieldsCount ?? 0}`);
  lines.push(`- Module sanitize tags: ${report.details.editor?.moduleSanitizedTagCount ?? 0}`);
  lines.push(`- Module allowlist kept youtube: ${report.details.editor?.moduleAllowedDomainRetained ? "yes" : "no"}`);
  lines.push(`- Module blocked domain removed: ${report.details.editor?.moduleBlockedDomainRemoved ? "yes" : "no"}`);
  lines.push(`- Split XML contains pages: ${report.details.editor?.splitXmlHasPages ? "yes" : "no"}`);
  return lines.join("\n");
}

async function main() {
  await ensureOutputDirs();
  const seed = await resolveSeed();

  const report = {
    generatedAt: new Date().toISOString(),
    baseWeb: BASE_WEB,
    baseApi: BASE_API,
    seed,
    ok: false,
    error: null,
    screenshot: null,
    details: {},
  };

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();

  try {
    await runSortSearchChecks(page, seed, report.details);
    await runModuleEditorChecks(page, seed, report.details);
    report.ok = true;
  } catch (error) {
    report.ok = false;
    report.error = error instanceof Error ? error.message : String(error);
    report.screenshot = path.relative(outputDir, screenshotPath);

    try {
      await page.screenshot({ path: screenshotPath, fullPage: true });
    } catch {
      // Ignore screenshot failure.
    }
  } finally {
    await context.close();
    await browser.close();
  }

  await fs.writeFile(reportJsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await fs.writeFile(reportMdPath, `${buildMarkdownReport(report)}\n`, "utf8");

  if (!report.ok) {
    throw new Error(
      JSON.stringify(
        {
          outputDir,
          reportJsonPath,
          reportMdPath,
          error: report.error,
        },
        null,
        2,
      ),
    );
  }

  console.log(
    JSON.stringify(
      {
        outputDir,
        reportJsonPath,
        reportMdPath,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
