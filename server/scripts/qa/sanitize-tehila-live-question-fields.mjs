import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { chromium } from "playwright";
import { JSDOM } from "jsdom";

const SYNC_DIR = path.resolve(
  process.env.SYNC_DIR
    ?? "output/qa/live/sanitize-tehila-question-styles-sync-live-2026-05-26",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR
    ?? "output/qa/live/sanitize-tehila-live-question-fields-2026-05-26",
);
const STORAGE_STATE = path.resolve(
  process.env.MOODLE_STORAGE_STATE
    ?? "output/qa/live/moodle-storage-state.json",
);
const DRY_RUN = process.env.DRY_RUN === "1";
const TARGET_CMIDS = new Set(
  String(process.env.TARGET_CMIDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

const FORBIDDEN_PATTERNS = [
  /data-mce-style/iu,
  /data-mce-bogus/iu,
  /class=["']format/iu,
  /<font\b/iu,
  /color\s*:\s*rgb/iu,
  /color\s*:\s*#213165/iu,
  /background-color\s*:\s*#623a66/iu,
  /background-color\s*:\s*#e3c2f9/iu,
  /font-family\s*:\s*Arimo/iu,
];

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeQuestionName(value) {
  return cleanText(value)
    .replace(/\s+/gu, " ")
    .replace(/[״“”]/gu, "\"")
    .trim();
}

function looseQuestionName(value) {
  return normalizeQuestionName(value)
    .replace(/[\s\u00a0\u1680\u180e\u2000-\u200d\u2028\u2029\u202f\u205f\u3000\ufeff]+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .toLowerCase();
}

function findModuleQuestion(moduleByName, moduleByLooseName, moduleQuestions, questionName) {
  const exact = moduleByName.get(questionName);
  if (exact) {
    return exact;
  }

  const loose = looseQuestionName(questionName);
  const looseExact = moduleByLooseName.get(loose);
  if (looseExact) {
    return looseExact;
  }

  if (loose.length < 24) {
    return null;
  }

  return moduleQuestions.find((candidate) => {
    const candidateLoose = looseQuestionName(candidate.name);
    return candidateLoose.startsWith(loose) || loose.startsWith(candidateLoose);
  }) ?? null;
}

function nodeText(node) {
  return node?.textContent ?? "";
}

function firstChildElement(parent, tagName) {
  return Array.from(parent.childNodes).find(
    (node) => node.nodeType === 1 && node.nodeName === tagName,
  );
}

function childElements(parent, tagName) {
  return Array.from(parent.childNodes).filter(
    (node) => node.nodeType === 1 && node.nodeName === tagName,
  );
}

function directTextOf(parent, tagName) {
  const child = firstChildElement(parent, tagName);
  const textNode = child ? firstChildElement(child, "text") : null;
  return nodeText(textNode);
}

function parseModuleQuestions(moduleXml) {
  const doc = new DOMParser().parseFromString(moduleXml, "application/xml");
  return Array.from(doc.getElementsByTagName("question"))
    .filter((questionNode) => questionNode.getAttribute("type") !== "category")
    .map((questionNode, index) => {
      const nameNode = firstChildElement(questionNode, "name");
      const name = nodeText(firstChildElement(nameNode, "text"));
      const questionTextNode = firstChildElement(questionNode, "questiontext");
      const responseTemplateNode = firstChildElement(questionNode, "responsetemplate");
      const directAnswers = childElements(questionNode, "answer").map((answerNode) => ({
        text: nodeText(firstChildElement(answerNode, "text")),
      }));
      const subquestions = childElements(questionNode, "subquestion").map((subquestionNode) => {
        const answerNode = firstChildElement(subquestionNode, "answer");
        return {
          text: nodeText(firstChildElement(subquestionNode, "text")),
          answer: answerNode ? nodeText(firstChildElement(answerNode, "text")) : "",
        };
      });

      return {
        index,
        name: normalizeQuestionName(name),
        rawName: name,
        questionText: questionTextNode
          ? nodeText(firstChildElement(questionTextNode, "text"))
          : "",
        responseTemplate: responseTemplateNode
          ? nodeText(firstChildElement(responseTemplateNode, "text"))
          : "",
        answers: directAnswers,
        subquestions,
      };
    });
}

function loadTargets() {
  const results = JSON.parse(fs.readFileSync(path.join(SYNC_DIR, "results.json"), "utf8"));
  return results
    .filter((result) => result.ok && result.cmid && result.worksheetUrl && result.lessonId)
    .filter((result) => TARGET_CMIDS.size === 0 || TARGET_CMIDS.has(String(result.cmid)))
    .map((result) => {
      const modulePath = path.join(
        SYNC_DIR,
        "rendered",
        `${result.cmid}-${result.lessonId}`,
        "module.xml",
      );
      return {
        cmid: String(result.cmid),
        lessonName: result.lessonName,
        modulePath,
        worksheetEditUrl: `https://artzi.lms.education.gov.il/mod/moeworksheets/edit.php?cmid=${result.cmid}`,
      };
    })
    .filter((target) => fs.existsSync(target.modulePath));
}

function isLoginPageHtml(body, url = "") {
  return /lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|id=["']userName["']|EduCombinedAuthUidPwd/iu.test(
    `${url}\n${body}`,
  );
}

async function getHtml(context, url, label) {
  const response = await context.request.get(url, {
    failOnStatusCode: false,
    timeout: 120_000,
  });
  const body = await response.text();
  if (isLoginPageHtml(body, response.url())) {
    throw new Error(`Moodle session expired while loading ${label}`);
  }
  if (!response.ok()) {
    throw new Error(`${label} failed HTTP ${response.status()}: ${body.slice(0, 500)}`);
  }
  return {
    body,
    url: response.url(),
    doc: new JSDOM(body, { url: response.url() }).window.document,
  };
}

function isElement(node, tag) {
  return node?.tagName?.toUpperCase() === tag;
}

function extractForm(form, pageUrl) {
  const fields = {};
  let submitButton = null;

  for (const element of Array.from(form.elements)) {
    if (
      !isElement(element, "INPUT")
      && !isElement(element, "TEXTAREA")
      && !isElement(element, "SELECT")
      && !isElement(element, "BUTTON")
    ) {
      continue;
    }

    const name = element.getAttribute("name")?.trim();
    if (!name || element.hasAttribute("disabled")) {
      continue;
    }

    if (isElement(element, "INPUT")) {
      const type = (element.getAttribute("type") ?? "text").toLowerCase();
      if (type === "file") {
        continue;
      }
      if (["checkbox", "radio"].includes(type) && !element.checked) {
        continue;
      }
      if (["submit", "button", "image", "reset"].includes(type)) {
        if (!submitButton) {
          submitButton = { name, value: element.value || "1" };
        }
        continue;
      }
    }

    if (isElement(element, "BUTTON")) {
      const type = (element.getAttribute("type") ?? "submit").toLowerCase();
      if (type === "submit" && !submitButton) {
        submitButton = {
          name,
          value: (element.getAttribute("value") ?? cleanText(element.textContent)) || "1",
        };
      }
      continue;
    }

    if (isElement(element, "SELECT")) {
      if (element.multiple) {
        const selectedValues = Array.from(element.selectedOptions ?? [])
          .map((option) => option.value)
          .filter(Boolean);
        if (selectedValues.length > 0) {
          fields[name] = selectedValues.at(-1) ?? "";
        }
        continue;
      }
      fields[name] = element.value || element.querySelector("option[selected]")?.getAttribute("value") || "";
      continue;
    }

    fields[name] = element.value ?? element.textContent ?? "";
  }

  return {
    actionUrl: new URL(form.getAttribute("action") || pageUrl, pageUrl).toString(),
    fields,
    submitButton,
  };
}

function preferredSubmitButton(form, fallback) {
  const button =
    form.querySelector('input[name="submitbutton"], button[name="submitbutton"]')
    ?? form.querySelector('input[name="submitbutton2"], button[name="submitbutton2"]');
  if (!button) {
    return fallback;
  }
  return {
    name: button.getAttribute("name"),
    value: (button.getAttribute("value") ?? cleanText(button.textContent)) || "1",
  };
}

function extractSlots(editPage) {
  return Array.from(editPage.doc.querySelectorAll(".slot"))
    .map((slot, index) => {
      const editLink = slot.querySelector("a[href*='/question/bank/editquestion/question.php']");
      if (!editLink) {
        return null;
      }
      const classes = Array.from(slot.classList);
      return {
        order: index + 1,
        qtype: classes.find((name) => name.startsWith("qtype_")) ?? "",
        editUrl: new URL(editLink.getAttribute("href"), editPage.url).toString(),
      };
    })
    .filter(Boolean);
}

function applyModuleQuestionFields(fields, moduleQuestion) {
  const changed = [];

  if (fields["questiontext[text]"] !== undefined && moduleQuestion.questionText) {
    if (fields["questiontext[text]"] !== moduleQuestion.questionText) {
      fields["questiontext[text]"] = moduleQuestion.questionText;
      changed.push("questiontext[text]");
    }
  }

  if (fields["responsetemplate[text]"] !== undefined) {
    if (fields["responsetemplate[text]"] !== moduleQuestion.responseTemplate) {
      fields["responsetemplate[text]"] = moduleQuestion.responseTemplate;
      changed.push("responsetemplate[text]");
    }
  }

  if (fields.responsetemplate !== undefined) {
    if (fields.responsetemplate !== moduleQuestion.responseTemplate) {
      fields.responsetemplate = moduleQuestion.responseTemplate;
      changed.push("responsetemplate");
    }
  }

  moduleQuestion.subquestions.forEach((subquestion, index) => {
    const textField = `subquestions[${index}][text]`;
    const answerField = `subanswers[${index}]`;
    if (fields[textField] !== undefined && fields[textField] !== subquestion.text) {
      fields[textField] = subquestion.text;
      changed.push(textField);
    }
    if (fields[answerField] !== undefined && fields[answerField] !== subquestion.answer) {
      fields[answerField] = subquestion.answer;
      changed.push(answerField);
    }
  });

  moduleQuestion.answers.forEach((answer, index) => {
    const textField = `answer[${index}][text]`;
    if (fields[textField] !== undefined && fields[textField] !== answer.text) {
      fields[textField] = answer.text;
      changed.push(textField);
    }
  });

  return changed;
}

function forbiddenHits(value) {
  return FORBIDDEN_PATTERNS
    .map((pattern) => pattern.source)
    .filter((_, index) => FORBIDDEN_PATTERNS[index].test(value));
}

function fieldsForStyleCheck(fields) {
  return Object.entries(fields)
    .filter(([name]) =>
      name === "questiontext[text]"
      || name === "responsetemplate[text]"
      || name === "responsetemplate"
      || /^subquestions\[\d+\]\[text\]$/u.test(name)
      || /^subanswers\[\d+\]$/u.test(name)
      || /^answer\[\d+\]\[text\]$/u.test(name),
    )
    .map(([, value]) => String(value ?? ""))
    .join("\n");
}

async function submitQuestionForm(context, editorPage, extracted, submitButton, fields, label) {
  fields[submitButton.name] = submitButton.value || "1";
  const response = await context.request.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: new URL(editorPage.url).origin,
      referer: editorPage.url,
    },
    data: new URLSearchParams(fields).toString(),
    timeout: 120_000,
  });
  const body = await response.text();
  if (isLoginPageHtml(body, response.url())) {
    throw new Error(`Moodle session expired while submitting ${label}`);
  }
  if (!response.ok()) {
    fs.writeFileSync(path.join(OUT_DIR, `${label}-failed.html`), body, "utf8");
    throw new Error(`${label} failed HTTP ${response.status()}`);
  }
  if (response.url().includes("/question/bank/editquestion/question.php")) {
    fs.writeFileSync(path.join(OUT_DIR, `${label}-validation.html`), body, "utf8");
    const doc = new JSDOM(body, { url: response.url() }).window.document;
    const errors = Array.from(
      doc.querySelectorAll(".error, .invalid-feedback, .form-control-feedback.invalid-feedback"),
    )
      .map((node) => cleanText(node.textContent))
      .filter(Boolean);
    throw new Error(`${label} validation failed: ${errors.join(" | ") || "editor stayed open"}`);
  }
  return { status: response.status(), url: response.url() };
}

async function processWorksheet(context, target) {
  const moduleQuestions = parseModuleQuestions(fs.readFileSync(target.modulePath, "utf8"));
  const moduleByName = new Map(moduleQuestions.map((question) => [question.name, question]));
  const moduleByLooseName = new Map(
    moduleQuestions.map((question) => [looseQuestionName(question.name), question]),
  );
  const editPage = await getHtml(context, target.worksheetEditUrl, `worksheet ${target.cmid}`);
  const slots = extractSlots(editPage);
  const rows = [];

  for (const slot of slots) {
    const editorPage = await getHtml(context, slot.editUrl, `question ${target.cmid} #${slot.order}`);
    const form = editorPage.doc.querySelector("form#mform1, form[action*='question.php']");
    if (!form) {
      throw new Error(`Could not find question form for ${slot.editUrl}`);
    }
    const extracted = extractForm(form, editorPage.url);
    const submitButton = preferredSubmitButton(
      form,
      extracted.submitButton ?? { name: "submitbutton", value: "שמירת שינויים" },
    );
    const questionName = normalizeQuestionName(extracted.fields.name);
    const moduleQuestion = findModuleQuestion(
      moduleByName,
      moduleByLooseName,
      moduleQuestions,
      questionName,
    );
    const beforeForbidden = forbiddenHits(fieldsForStyleCheck(extracted.fields));

    if (!moduleQuestion || slot.qtype === "qtype_description") {
      rows.push({
        order: slot.order,
        qtype: slot.qtype,
        questionName,
        action: "skipped",
        reason: !moduleQuestion ? "no_module_match" : "description",
        beforeForbidden,
      });
      continue;
    }

    const fields = { ...extracted.fields };
    const changedFields = applyModuleQuestionFields(fields, moduleQuestion);
    const afterForbidden = forbiddenHits(fieldsForStyleCheck(fields));

    if (DRY_RUN || changedFields.length === 0) {
      rows.push({
        order: slot.order,
        qtype: slot.qtype,
        questionName,
        action: DRY_RUN && changedFields.length > 0 ? "would_update" : "unchanged",
        beforeForbidden,
        afterForbidden,
        changedFields,
      });
      continue;
    }

    const submitResult = await submitQuestionForm(
      context,
      editorPage,
      extracted,
      submitButton,
      fields,
      `question-${target.cmid}-${slot.order}`,
    );
    rows.push({
      order: slot.order,
      qtype: slot.qtype,
      questionName,
      action: "updated",
      beforeForbidden,
      afterForbidden,
      changedFields,
      submitResult,
    });
  }

  return {
    cmid: target.cmid,
    lessonName: target.lessonName,
    questionCount: slots.length,
    updated: rows.filter((row) => row.action === "updated").length,
    wouldUpdate: rows.filter((row) => row.action === "would_update").length,
    badAfter: rows.filter((row) => row.afterForbidden?.length > 0),
    rows,
  };
}

async function main() {
  ensureDirectory(OUT_DIR);
  const targets = loadTargets();
  const browser = await chromium.launch({ headless: true });
  const results = [];

  try {
    const context = await browser.newContext({
      ...(fs.existsSync(STORAGE_STATE) ? { storageState: STORAGE_STATE } : {}),
      ignoreHTTPSErrors: true,
    });

    for (const [index, target] of targets.entries()) {
      console.log(`${index + 1}/${targets.length} sanitize ${target.cmid} ${target.lessonName}`);
      const result = await processWorksheet(context, target);
      results.push(result);
      writeJson(path.join(OUT_DIR, "progress.json"), { processed: index + 1, total: targets.length, results });
    }

    await context.close();
  } finally {
    await browser.close();
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    dryRun: DRY_RUN,
    total: results.length,
    updated: results.reduce((sum, result) => sum + result.updated, 0),
    wouldUpdate: results.reduce((sum, result) => sum + result.wouldUpdate, 0),
    badAfterCount: results.reduce((sum, result) => sum + result.badAfter.length, 0),
    results: results.map((result) => ({
      cmid: result.cmid,
      lessonName: result.lessonName,
      questionCount: result.questionCount,
      updated: result.updated,
      wouldUpdate: result.wouldUpdate,
      badAfter: result.badAfter.length,
    })),
  };
  writeJson(path.join(OUT_DIR, "results.json"), results);
  writeJson(path.join(OUT_DIR, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));

  if (summary.badAfterCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
