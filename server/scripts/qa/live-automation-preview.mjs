import { chromium } from "playwright";

const BASE_WEB = (process.env.QA_BASE_WEB ?? "http://127.0.0.1:5175").replace(/\/+$/, "");
const BASE_API = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/, "");

function assertOrThrow(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function fetchJson(url, init) {
  const response = await fetch(url, init);
  const body = await response.text();

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}: ${body || response.statusText}`);
  }

  return body.trim() ? JSON.parse(body) : null;
}

async function resolveSeed() {
  const datasets = await fetchJson(`${BASE_API}/datasets`);
  assertOrThrow(Array.isArray(datasets) && datasets.length > 0, "No datasets found");

  const dataset = datasets.find((entry) => entry.status === "ready") ?? datasets[0];
  const units = await fetchJson(`${BASE_API}/datasets/${encodeURIComponent(dataset.id)}/units`);
  assertOrThrow(Array.isArray(units) && units.length > 0, "No units found");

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
        return {
          datasetId: dataset.id,
          lessonId: lesson.id,
          taskIds: tasks.slice(0, 12).map((task) => task.id),
        };
      }
    }
  }

  throw new Error("No lesson with tasks found for preview");
}

async function waitForClient() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_WEB}/`);
      if (res.ok) {
        return;
      }
    } catch {
      // Keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Client is not reachable at ${BASE_WEB}`);
}

async function safeClickByText(page, text) {
  const candidate = page.getByRole("button", { name: text }).first();
  if ((await candidate.count()) === 0) {
    return false;
  }
  await candidate.click();
  return true;
}

async function main() {
  await waitForClient();
  const seed = await resolveSeed();
  const taskIdsQuery = encodeURIComponent(seed.taskIds.join(","));

  const browser = await chromium.launch({
    headless: false,
    slowMo: 260,
  });

  const context = await browser.newContext({
    viewport: { width: 1700, height: 960 },
    acceptDownloads: true,
  });
  const page = await context.newPage();

  try {
    const targetUrl = `${BASE_WEB}/datasets/${seed.datasetId}/lessons/${seed.lessonId}/automation?taskIds=${taskIdsQuery}`;
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForSelector(".automation-page__grid", { timeout: 60_000 });

    // Auto-render runs on page enter. Give it time to settle.
    await page.waitForTimeout(3500);

    await page.locator(".ant-tabs-tab[data-node-key='module']").click();
    await page.waitForTimeout(1300);

    await safeClickByText(page, /הורד Module XML/i);
    await page.waitForTimeout(1300);

    await page.locator(".ant-tabs-tab[data-node-key='split']").click();
    await page.waitForTimeout(1600);

    await page.locator(".ant-tabs-tab[data-node-key='moodle']").click();
    await page.waitForSelector(".moodle-guide", { timeout: 20_000 });
    await page.waitForTimeout(1500);

    // Show the guide area with a short scroll to make motion visible.
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(1200);
    await page.mouse.wheel(0, -700);

    // Keep the browser open for manual visual inspection.
    // Close window manually when done.
    // If window is not closed, exit after 7 minutes.
    const closeOrTimeout = await Promise.race([
      page.waitForEvent("close").then(() => "closed"),
      new Promise((resolve) => setTimeout(() => resolve("timeout"), 7 * 60_000)),
    ]);

    if (closeOrTimeout !== "closed") {
      await context.close();
      await browser.close();
    }
  } catch (error) {
    console.error("Live automation preview failed:", error);
    await context.close();
    await browser.close();
    process.exitCode = 1;
  }
}

main();
