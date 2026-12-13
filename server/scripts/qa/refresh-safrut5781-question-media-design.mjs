import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? `output/qa/live/refresh-safrut5781-question-media-design-${new Date().toISOString().slice(0, 10)}`,
);
const DRY_RUN = String(process.env.DRY_RUN ?? "true").toLowerCase() !== "false";
const TARGET_CMIDS = String(process.env.TARGET_CMIDS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const REQUEST_TIMEOUT_MS = Math.max(
  30_000,
  Number.parseInt(process.env.MOODLE_BATCH_REQUEST_TIMEOUT_MS ?? "600000", 10) || 600_000,
);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function assertAuthenticated(url, body) {
  if (/\/login\/|\/saml2\/|\/nidp\//iu.test(url) || /name=["']SAMLResponse["']|lgn\.edu\.gov\.il\/nidp/iu.test(body)) {
    throw new Error(`Moodle request is not authenticated: ${url}`);
  }
}

async function getHtml(context, url, label) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: REQUEST_TIMEOUT_MS,
  });
  const body = await response.text();
  if (!response.ok()) {
    throw new Error(`${label} failed: HTTP ${response.status()} ${body.slice(0, 500)}`);
  }
  assertAuthenticated(response.url(), body);
  return {
    body,
    doc: new JSDOM(body, { url: response.url() }).window.document,
    url: response.url(),
  };
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function escapeAttr(value) {
  return String(value ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/"/gu, "&quot;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;");
}

function extractHtmlAttribute(tagHtml, attributeName) {
  const pattern = new RegExp(`${attributeName}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "iu");
  return tagHtml.match(pattern)?.[2]?.trim() ?? "";
}

function isInlineEmbeddableMediaSource(src) {
  const normalized = String(src ?? "").toLowerCase();
  return /(?:youtube\.com\/embed|youtu\.be\/|player\.vimeo\.com|\/mod\/hvp\/embed\.php|h5p|hvp)/u
    .test(normalized);
}

function buildExternalSourceCard(src, title) {
  const safeTitle = title.trim() || "פתיחת המקור";
  return `<a href="${escapeAttr(src)}" target="_blank" rel="noopener noreferrer" style="display:flex;align-items:center;gap:14px;background:#fff7ed;border:1px solid #fed7aa;border-radius:16px;padding:16px 18px;margin:1.1rem auto;text-decoration:none!important;color:#7c2d12!important;box-shadow:0 8px 20px rgba(124,45,18,0.08);max-width:640px;">
  <span aria-hidden="true" style="width:44px;height:44px;border-radius:14px;background:#ffedd5;display:inline-flex;align-items:center;justify-content:center;font-size:24px;flex:0 0 auto;">↗</span>
  <span>
    <span style="display:block;font-weight:800;font-size:1.05rem;color:#7c2d12;">${escapeAttr(safeTitle)}</span>
    <span style="display:block;font-size:0.95rem;color:#9a3412;margin-top:2px;">המקור יפתח בלשונית חדשה כדי לשמור על תצוגה נקייה בדף העבודה.</span>
  </span>
</a>`;
}

function buildMediaFrame(src, title) {
  return `<div dir="rtl" style="font-family:'Assistant',Arial,sans-serif;width:100%;max-width:660px;margin:22px auto;text-align:right;">
  <div style="display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:10px;color:#475569;font-size:1rem;font-weight:800;">
    <img class="img-fluid" src="https://lomdot.education.gov.il/sulamot/tenlamilim/video.png" alt="" style="width:30px;height:30px;object-fit:contain;">
    <span>צפייה / האזנה</span>
  </div>
  <div style="width:100%;aspect-ratio:16/9;border-radius:16px;overflow:hidden;background:#0f172a;box-shadow:0 12px 28px rgba(15,23,42,0.16);border:1px solid #e2e8f0;">
    <iframe style="width:100%;height:100%;min-height:315px;display:block;border:0;" title="${escapeAttr(title || "Video")}" src="${escapeAttr(src)}" width="640" height="360" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share;" allowfullscreen="allowfullscreen" loading="lazy"></iframe>
  </div>
</div>`;
}

function normalizeQuestionMedia(html) {
  return String(html ?? "").replace(/<iframe\b[\s\S]*?<\/iframe>/giu, (iframeHtml) => {
    const src = extractHtmlAttribute(iframeHtml, "src");
    if (!src) {
      return "";
    }
    const title = extractHtmlAttribute(iframeHtml, "title") || "Video";
    return buildMediaFrame(src, title);
  });
}

function stripLegacyQuestionTypography(html) {
  return String(html ?? "")
    .replace(/\sclass=(["'])(?:formatHeader\d+|MsoNormal|Normal|classe-[\w-]+|moodle-accordion-container|accordion[\w-]*)(?:\s+[^"']*)?\1/giu, "")
    .replace(/\sdata-mce-(?:src|style)=(["'])[\s\S]*?\1/giu, "")
    .replace(/<table\b[^>]*>/giu, "<div>")
    .replace(/<\/table>/giu, "</div>")
    .replace(/<tbody\b[^>]*>|<\/tbody>/giu, "")
    .replace(/<tr\b[^>]*>/giu, "<div>")
    .replace(/<\/tr>/giu, "</div>")
    .replace(/<t[dh]\b[^>]*>/giu, "<div>")
    .replace(/<\/t[dh]>/giu, "</div>")
    .replace(/\sstyle=(["'])([\s\S]*?)\1/giu, (_match, quote, style) => {
      const cleaned = String(style ?? "")
        .replace(/font-size\s*:\s*[^;]+;?/giu, "")
        .replace(/font-family\s*:\s*[^;]+;?/giu, "")
        .replace(/line-height\s*:\s*[^;]+;?/giu, "")
        .replace(/color\s*:\s*[^;]+;?/giu, "")
        .replace(/background(?:-[\w-]+)?\s*:\s*[^;]+;?/giu, "")
        .replace(/box-shadow\s*:\s*[^;]+;?/giu, "")
        .replace(/border(?:-[\w-]+)?\s*:\s*[^;]+;?/giu, "")
        .replace(/border-radius\s*:\s*[^;]+;?/giu, "")
        .replace(/animation(?:-[\w-]+)?\s*:\s*[^;]+;?/giu, "")
        .replace(/transition(?:-[\w-]+)?\s*:\s*[^;]+;?/giu, "")
        .replace(/\bbackground-\s*;?/giu, "")
        .replace(/;;+/g, ";")
        .replace(/^\s*;\s*|\s*;\s*$/g, "")
        .trim();
      return cleaned ? ` style=${quote}${cleaned}${quote}` : "";
    })
    .replace(/<p\b([^>]*)>\s*<br\s*\/?>\s*<\/p>/giu, "")
    .replace(/<(?:div|p)\b[^>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/(?:div|p)>/giu, "");
}

function normalizeQuestionHtml(html) {
  const cleaned = normalizeQuestionMedia(stripLegacyQuestionTypography(html)).trim();
  if (!cleaned) {
    return "";
  }
  if (/data-safrut5781-question-media-design=["']1["']/u.test(cleaned)) {
    return cleaned;
  }
  return `<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">
<style>
[data-safrut5781-question-media-design="1"],[data-safrut5781-question-media-design="1"] *{font-family:'Assistant',Arial,sans-serif!important;font-size:1.125rem;line-height:1.7;color:#1e293b;box-sizing:border-box;}
[data-safrut5781-question-media-design="1"] p{margin:0 0 .85rem 0;}
[data-safrut5781-question-media-design="1"] p:last-child{margin-bottom:0;}
[data-safrut5781-question-media-design="1"] img{max-width:100%;height:auto;}
[data-safrut5781-question-media-design="1"] a{color:#a33535!important;font-weight:800;text-decoration:underline;}
</style>
<div dir="rtl" data-safrut5781-question-media-design="1" style="font-family:'Assistant',Arial,sans-serif;font-size:1.125rem;line-height:1.7;color:#1e293b;text-align:right;">
${cleaned}
</div>`;
}

function shouldNormalizeQuestionHtml(html) {
  return /<iframe\b|<table\b|formatHeader\d+|data-mce-style|data-mce-src|moodle-accordion-container|videoicon\.png|#(?:c14242|ffcccc)/iu
    .test(String(html ?? ""));
}

function extractQuestionEditLinks(doc, pageUrl) {
  const links = new Map();
  for (const link of Array.from(doc.querySelectorAll("a[href*='question/bank/editquestion/question.php'][href*='id=']"))) {
    const href = new URL(link.href, pageUrl).toString();
    const questionId = new URL(href).searchParams.get("id");
    if (questionId) {
      links.set(questionId, {
        editUrl: href,
        questionId,
        text: cleanText(link.textContent).slice(0, 180),
      });
    }
  }
  return Array.from(links.values());
}

function findQuestionForm(doc) {
  return Array.from(doc.querySelectorAll("form")).find((form) =>
    form.querySelector("textarea[name='questiontext[text]']"),
  ) ?? null;
}

function appendFormControl(params, node) {
  const name = node.getAttribute("name")?.trim();
  if (!name) {
    return;
  }
  const tag = node.tagName.toLowerCase();
  if (tag === "textarea") {
    params.append(name, node.value ?? node.textContent ?? "");
    return;
  }
  if (tag === "select") {
    const selectedOptions = Array.from(node.querySelectorAll("option")).filter((option) => option.selected);
    if (node.hasAttribute("multiple")) {
      for (const option of selectedOptions) {
        params.append(name, option.getAttribute("value") ?? option.value ?? "");
      }
      return;
    }
    const selected = selectedOptions[0] ?? node.querySelector("option");
    params.append(name, selected?.getAttribute("value") ?? node.value ?? "");
    return;
  }
  const type = (node.getAttribute("type") ?? "text").toLowerCase();
  if (type === "file" || type === "submit" || type === "button" || type === "reset") {
    return;
  }
  if ((type === "checkbox" || type === "radio") && !node.checked) {
    return;
  }
  params.append(name, node.getAttribute("value") ?? node.value ?? "");
}

function extractQuestionFormPayload(form, pageUrl, nextQuestionHtml) {
  const params = new URLSearchParams();
  for (const node of Array.from(form.querySelectorAll("input[name], textarea[name], select[name]"))) {
    appendFormControl(params, node);
  }
  params.set("questiontext[text]", nextQuestionHtml);
  params.set("submitbutton", form.querySelector("input[name='submitbutton']")?.getAttribute("value") ?? "שמירת שינויים");
  return {
    actionUrl: new URL(form.getAttribute("action") ?? pageUrl, pageUrl).toString(),
    body: params.toString(),
  };
}

async function postQuestionForm(context, editPage, form, nextQuestionHtml) {
  const payload = extractQuestionFormPayload(form, editPage.url, nextQuestionHtml);
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const response = await context.post(payload.actionUrl, {
      data: payload.body,
      failOnStatusCode: false,
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        origin: ORIGIN,
        referer: editPage.url,
      },
      timeout: REQUEST_TIMEOUT_MS,
    });
    const body = await response.text();
    try {
      if (!response.ok()) {
        throw new Error(`HTTP ${response.status()} ${body.slice(0, 500)}`);
      }
      assertAuthenticated(response.url(), body);
      if (response.url().includes("/question/bank/editquestion/question.php")) {
        const doc = new JSDOM(body, { url: response.url() }).window.document;
        const errorText = cleanText(
          Array.from(doc.querySelectorAll(".invalid-feedback, .error, .alert-danger, [id^='id_error_']"))
            .map((node) => node.textContent)
            .join(" "),
        );
        throw new Error(errorText || "Moodle kept question editor open after submit");
      }
      return;
    } catch (error) {
      lastError = error;
      process.stdout.write(`[retry] question submit ${attempt}/4 ${String(error.message ?? error).slice(0, 160)}\n`);
      await sleep(1500 * attempt);
    }
  }
  throw lastError ?? new Error("Question submit failed");
}

async function main() {
  if (TARGET_CMIDS.length === 0) {
    throw new Error("TARGET_CMIDS is required");
  }
  ensureDirectory(OUT_DIR);
  const context = await request.newContext({
    ignoreHTTPSErrors: true,
    storageState: STORAGE_STATE_PATH,
  });
  const report = {
    dryRun: DRY_RUN,
    results: [],
    startedAt: new Date().toISOString(),
    targetCmids: TARGET_CMIDS,
  };
  try {
    for (const [index, cmid] of TARGET_CMIDS.entries()) {
      process.stdout.write(`[${index + 1}/${TARGET_CMIDS.length}] ${cmid}\n`);
      const worksheet = {
        cmid,
        questions: [],
      };
      try {
        const editPage = await getHtml(
          context,
          `${ORIGIN}/mod/moeworksheets/edit.php?cmid=${encodeURIComponent(cmid)}`,
          `worksheet edit ${cmid}`,
        );
        const questionLinks = extractQuestionEditLinks(editPage.doc, editPage.url);
        for (const question of questionLinks) {
          const questionResult = {
            ...question,
            action: "skipped",
          };
          try {
            const questionEditPage = await getHtml(context, question.editUrl, `question ${question.questionId}`);
            const form = findQuestionForm(questionEditPage.doc);
            if (!form) {
              throw new Error("question edit form not found");
            }
            const textarea = form.querySelector("textarea[name='questiontext[text]']");
            const currentHtml = textarea?.value ?? textarea?.textContent ?? "";
            questionResult.currentLength = currentHtml.length;
            questionResult.hasIframe = /<iframe\b/iu.test(currentHtml);
            questionResult.hasLegacyTypography = /formatHeader\d+|data-mce-style|data-mce-src/iu.test(currentHtml);
            if (!shouldNormalizeQuestionHtml(currentHtml)) {
              worksheet.questions.push(questionResult);
              continue;
            }
            const nextHtml = normalizeQuestionHtml(currentHtml);
            questionResult.nextLength = nextHtml.length;
            questionResult.action = DRY_RUN ? "would_update" : "updated";
            if (!DRY_RUN) {
              await postQuestionForm(context, questionEditPage, form, nextHtml);
            }
          } catch (error) {
            questionResult.action = "error";
            questionResult.error = String(error instanceof Error ? error.message : error);
          }
          worksheet.questions.push(questionResult);
          writeJson(path.join(OUT_DIR, "report.progress.json"), report);
        }
      } catch (error) {
        worksheet.action = "error";
        worksheet.error = String(error instanceof Error ? error.message : error);
      }
      report.results.push(worksheet);
      writeJson(path.join(OUT_DIR, "report.progress.json"), report);
    }
    report.endedAt = new Date().toISOString();
    report.summary = {
      targetWorksheetCount: report.results.length,
      questionCount: report.results.reduce((sum, item) => sum + item.questions.length, 0),
      updatedQuestionCount: report.results.reduce((sum, item) => sum + item.questions.filter((question) => question.action === "updated").length, 0),
      wouldUpdateQuestionCount: report.results.reduce((sum, item) => sum + item.questions.filter((question) => question.action === "would_update").length, 0),
      errorCount: report.results.reduce((sum, item) => sum + item.questions.filter((question) => question.action === "error").length, 0),
    };
    writeJson(path.join(OUT_DIR, "report.json"), report);
    console.log(JSON.stringify(report.summary, null, 2));
  } finally {
    await context.dispose();
  }
}

main().catch((error) => {
  console.error("refresh-safrut5781-question-media-design failed:");
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
