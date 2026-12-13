import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const CREATE_URL = (
  process.env.GAAVA_CHOICE_CREATE_URL
  ?? "https://artzi.lms.education.gov.il/course/modedit.php?add=choice&type&course=16742&section=0&return=0&beforemod=0"
).trim();
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUTPUT_DIR = path.resolve(
  process.env.GAAVA_CHOICE_OUTPUT_DIR ?? "output/qa/live/gaava-choice-demo",
);
const DEMO_NAME = (
  process.env.GAAVA_CHOICE_DEMO_NAME
  ?? "בדיקה - סקר בחירה לדוגמה (גאווה)"
).trim();
const QUESTION_HTML = [
  `<div dir="rtl" style="font-family: Assistant, Arial, sans-serif; font-size: 1.125rem; line-height: 1.7; text-align: right;">`,
  `<p><strong>שאלת סקר לדוגמה:</strong> איזו תחושה מרכזית עולה בכם לאחר קריאת השיר "גאווה"?</p>`,
  `</div>`,
].join("");
const OPTIONS = [
  "אמפתיה כלפי הדובר",
  "ביקורת על גאווה ויהירות",
  "תחושת הזדהות עם הקושי",
];

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}

function isLoginPage(url, html) {
  return (
    url.includes("lgn.edu.gov.il/nidp/") ||
    html.includes('id="userName"') ||
    html.includes("id='userName'")
  );
}

function getCourseUrl() {
  const parsed = new URL(CREATE_URL);
  const courseId = parsed.searchParams.get("course");
  if (!courseId) {
    throw new Error(`Create URL is missing course id: ${CREATE_URL}`);
  }

  return `${parsed.origin}/course/view.php?id=${encodeURIComponent(courseId)}`;
}

function getReportUrl() {
  const reportPath = path.join(OUTPUT_DIR, "choice-demo-report.json");
  if (!fs.existsSync(reportPath)) {
    return null;
  }

  try {
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    return typeof report.createdChoiceUrl === "string" ? report.createdChoiceUrl : null;
  } catch {
    return null;
  }
}

async function readPage(page, url, artifactName) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
  const html = await page.content();
  writeText(path.join(OUTPUT_DIR, artifactName), html);

  if (isLoginPage(page.url(), html)) {
    throw new Error("Moodle requires a refreshed storage state.");
  }

  return html;
}

async function verifyChoicePage(page, choiceUrl) {
  const html = await readPage(page, choiceUrl, "choice-view-after.html");
  const bodyText = await page.locator("body").innerText();
  const missingOptions = OPTIONS.filter((option) => !bodyText.includes(option));
  const containsName = bodyText.includes(DEMO_NAME);
  const containsQuestion = bodyText.includes("איזו תחושה מרכזית עולה בכם");

  if (!containsName || !containsQuestion || missingOptions.length > 0 || html.includes("fatalerror")) {
    throw new Error(
      [
        "Choice page verification failed.",
        `containsName=${containsName}`,
        `containsQuestion=${containsQuestion}`,
        `missingOptions=${JSON.stringify(missingOptions)}`,
      ].join(" "),
    );
  }

  await page.screenshot({
    path: path.join(OUTPUT_DIR, "choice-view-after.png"),
    fullPage: true,
  });

  return {
    pageTitle: await page.title(),
    options: OPTIONS,
  };
}

async function setMoodleEditorHtml(page, textareaSelector, html) {
  const editorWasSet = await page.evaluate(({ selector, value }) => {
    const textarea = document.querySelector(selector);
    if (!(textarea instanceof HTMLTextAreaElement)) {
      return false;
    }

    const editor = globalThis.tinymce?.get?.(textarea.id) ?? globalThis.tinyMCE?.get?.(textarea.id);
    if (!editor) {
      return false;
    }

    editor.setContent(value);
    editor.save();
    return true;
  }, { selector: textareaSelector, value: html });

  if (editorWasSet) {
    return;
  }

  const iframeSelector = `${textareaSelector}_ifr`;
  if (await page.locator(iframeSelector).count()) {
    await page.frameLocator(iframeSelector).locator("body").evaluate((element, value) => {
      element.innerHTML = value;
      element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }, html);
  }

  const editableSelector = `${textareaSelector}editable`;
  if (await page.locator(editableSelector).count()) {
    await page.locator(editableSelector).evaluate((element, value) => {
      element.innerHTML = value;
      element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }, html);
  }

  await page.locator(textareaSelector).evaluate((element, value) => {
    element.value = value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }, html);
}

async function findExistingChoiceUrl(page) {
  const reportUrl = getReportUrl();
  if (reportUrl) {
    try {
      await verifyChoicePage(page, reportUrl);
      return reportUrl;
    } catch {
      // Fall back to scanning the course page; the activity may have been moved.
    }
  }

  const courseUrl = getCourseUrl();
  await readPage(page, courseUrl, "course-before-choice-scan.html");
  const matchingUrl = await page
    .locator("a[href*='/mod/choice/view.php?id=']")
    .evaluateAll((anchors, name) => {
      const match = anchors.find((anchor) => anchor.textContent?.includes(name));
      return match?.href ?? null;
    }, DEMO_NAME);

  if (!matchingUrl) {
    return null;
  }

  try {
    await verifyChoicePage(page, matchingUrl);
    return matchingUrl;
  } catch {
    return null;
  }
}

async function createChoice(page) {
  await readPage(page, CREATE_URL, "choice-create-form.html");
  await page.waitForSelector("#id_name", { state: "visible", timeout: 60_000 });
  await page.fill("#id_name", DEMO_NAME);
  await setMoodleEditorHtml(page, "#id_introeditor", QUESTION_HTML);

  for (const [index, option] of OPTIONS.entries()) {
    await page.fill(`#id_option_${index}`, option);
  }

  await page.screenshot({
    path: path.join(OUTPUT_DIR, "choice-create-before-submit.png"),
    fullPage: true,
  });

  await page.locator("#id_submitbutton").click();
  await page.waitForLoadState("domcontentloaded", { timeout: 60_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {});
  const html = await page.content();
  writeText(path.join(OUTPUT_DIR, "choice-create-submit.html"), html);

  if (isLoginPage(page.url(), html)) {
    throw new Error("Choice submit requires a refreshed Moodle storage state.");
  }

  if (html.includes("fatalerror") || html.includes("get_in_or_equal")) {
    throw new Error("Moodle returned a fatal error while saving the choice activity.");
  }

  const parsed = new URL(page.url());
  if (!parsed.pathname.endsWith("/mod/choice/view.php")) {
    throw new Error(`Choice was not opened after submit. Final URL: ${page.url()}`);
  }

  return `${parsed.origin}/mod/choice/view.php?id=${parsed.searchParams.get("id")}&forceview=1`;
}

async function main() {
  ensureDirectory(OUTPUT_DIR);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    storageState: STORAGE_STATE_PATH,
    ignoreHTTPSErrors: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);

  try {
    const existingChoiceUrl = await findExistingChoiceUrl(page);
    const createdChoiceUrl = existingChoiceUrl ?? await createChoice(page);
    const verification = await verifyChoicePage(page, createdChoiceUrl);

    const report = {
      createdAt: new Date().toISOString(),
      createUrl: CREATE_URL,
      createdChoiceName: DEMO_NAME,
      createdChoiceUrl,
      reusedExistingActivity: Boolean(existingChoiceUrl),
      options: verification.options,
      optionCount: verification.options.length,
      artifacts: {
        createForm: path.join(OUTPUT_DIR, "choice-create-form.html"),
        createSubmit: path.join(OUTPUT_DIR, "choice-create-submit.html"),
        viewHtml: path.join(OUTPUT_DIR, "choice-view-after.html"),
        viewScreenshot: path.join(OUTPUT_DIR, "choice-view-after.png"),
      },
    };
    writeJson(path.join(OUTPUT_DIR, "choice-demo-report.json"), report);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error("create-gaava-choice-demo failed:");
  console.error(error);
  process.exitCode = 1;
});
