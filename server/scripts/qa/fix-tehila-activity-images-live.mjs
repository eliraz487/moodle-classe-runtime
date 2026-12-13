import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { chromium } from "playwright";
import { JSDOM } from "jsdom";

dotenv.config({ quiet: true });
dotenv.config({ path: path.resolve("server/.env"), override: false, quiet: true });

const MOODLE_BASE_URL = "https://artzi.lms.education.gov.il";
const SUMMARY_PATH = path.resolve(
  process.env.SUMMARY_PATH
    ?? "server/output/qa/live/fix-tehila-special-activities-question-card-live3-2026-05-26/summary.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "server/output/qa/live/fix-tehila-activity-images-2026-05-27",
);
const STORAGE_STATE = path.resolve(
  process.env.MOODLE_STORAGE_STATE ?? "server/output/qa/live/moodle-storage-state.json",
);
const DRY_RUN = process.env.DRY_RUN === "1";
const MOODLE_USERNAME = String(process.env.MOODLE_USERNAME ?? "").trim();
const MOODLE_PASSWORD = String(process.env.MOODLE_PASSWORD ?? "").trim();

const ACTIVITY_IMAGES = {
  wordcloud: {
    label: "ענן מילים",
    buttonText: "מעבר לענן מילים",
    modPath: "/mod/wordcloud/view.php",
    color: "#832BAB",
    url: "https://lomdot.education.gov.il/sulamot/tenlamilim/cloud.png",
    buttonEmoji: "☁️",
    buttonEmojiHtml: "&#9729;&#65039;",
    emojis: ["☁️", "☁"],
  },
  stickynotes: {
    label: "לוח פתקים",
    buttonText: "מעבר ללוח פתקים",
    modPath: "/mod/stickynotes/view.php",
    color: "#2522C3",
    url: "https://lomdot.education.gov.il/sulamot/tenlamilim/notes.png",
    buttonEmoji: "📄",
    buttonEmojiHtml: "&#128196;",
    emojis: ["📄"],
  },
  choice: {
    label: "סקר",
    buttonText: "מעבר לסקר",
    modPath: "/mod/choice/view.php",
    color: "#268731",
    url: "https://lomdot.education.gov.il/sulamot/tenlamilim/survey.png",
    buttonEmoji: "📊",
    buttonEmojiHtml: "&#128202;",
    emojis: ["📊"],
  },
  forum: {
    label: "פורום",
    buttonText: "מעבר לפורום",
    modPath: "/mod/forum/view.php",
    color: "#AE641E",
    url: "https://lomdot.education.gov.il/sulamot/tenlamilim/forum.png",
    buttonEmoji: "💬",
    buttonEmojiHtml: "&#128172;",
    emojis: ["💬"],
  },
};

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

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function imageHtml(kindKey, size) {
  const image = ACTIVITY_IMAGES[kindKey];
  return `<img class="img-fluid classe-activity-icon-image" src="${escapeHtml(image.url)}" alt="${escapeHtml(image.label)}" style="width:${size}px; height:${size}px; display:inline-block; vertical-align:middle; object-fit:contain;">`;
}

function countOldEmojiIcons(value) {
  const text = String(value ?? "");
  return Object.values(ACTIVITY_IMAGES)
    .flatMap((image) => image.emojis)
    .reduce((count, emoji) => count + (text.match(new RegExp(escapeRegExp(emoji), "gu"))?.length ?? 0), 0);
}

function countImageUrls(value) {
  const text = String(value ?? "");
  return Object.values(ACTIVITY_IMAGES)
    .reduce((count, image) => count + (text.includes(image.url) ? 1 : 0), 0);
}

function detectActivityKindKey(value, fallbackKindKey = null) {
  const html = String(value ?? "");
  const text = cleanText(html);
  for (const [kindKey, image] of Object.entries(ACTIVITY_IMAGES)) {
    if (html.includes(image.url)) {
      return kindKey;
    }
    if (text.includes(image.label)) {
      return kindKey;
    }
    if (image.emojis.some((emoji) => html.includes(emoji))) {
      return kindKey;
    }
  }
  if (/\/mod\/wordcloud\//iu.test(html)) return "wordcloud";
  if (/\/mod\/stickynotes\//iu.test(html)) return "stickynotes";
  if (/\/mod\/choice\//iu.test(html)) return "choice";
  if (/\/mod\/forum\//iu.test(html)) return "forum";
  return fallbackKindKey;
}

function countUnexpectedEmojiIcons(value) {
  const dom = new JSDOM(`<body>${String(value ?? "")}</body>`);
  for (const anchor of Array.from(dom.window.document.querySelectorAll("a[href]"))) {
    anchor.textContent = "";
  }
  return countOldEmojiIcons(dom.window.document.body.innerHTML);
}

function setElementHtml(element, html) {
  if (element.innerHTML.trim() === html.trim()) {
    return false;
  }
  element.innerHTML = html;
  return true;
}

function normalizeButtonEmoji(button, kindKey) {
  const image = ACTIVITY_IMAGES[kindKey];
  const buttonText =
    cleanText(button.textContent)
      .replace(/^(?:☁️|☁|📄|📊|💬)\s*/u, "")
    || button.getAttribute("title")
    || `מעבר ל${image.label}`;
  const expectedText = `${image.buttonEmoji} ${buttonText}`;
  if (cleanText(button.textContent) === expectedText && !button.querySelector("img")) {
    return false;
  }
  button.textContent = ` ${expectedText} `;
  return true;
}

function replaceActivityIcons(value, options = {}) {
  const originalHtml = String(value ?? "");
  const fallbackKindKey = options.kindKey ?? null;
  const buttonIconMode = options.buttonIconMode ?? "none";
  const dom = new JSDOM(`<body>${originalHtml}</body>`);
  const { document } = dom.window;
  let changed = false;
  const cards = Array.from(document.querySelectorAll(".classe-special-activity-question"));

  for (const card of cards) {
    const kindKey = detectActivityKindKey(card.outerHTML, fallbackKindKey);
    if (!kindKey) {
      continue;
    }
    const firstWrapper = card.firstElementChild;
    const iconCircle = firstWrapper?.querySelector("div");
    if (iconCircle) {
      changed = setElementHtml(iconCircle, imageHtml(kindKey, 30)) || changed;
    }

    const button = card.querySelector("a[href]");
    if (button && buttonIconMode === "emoji") {
      changed = normalizeButtonEmoji(button, kindKey) || changed;
    }
  }

  if (cards.length === 0) {
    for (const [kindKey, image] of Object.entries(ACTIVITY_IMAGES)) {
      for (const emoji of image.emojis) {
        const nextHtml = document.body.innerHTML.replace(
          new RegExp(escapeRegExp(emoji), "gu"),
          imageHtml(kindKey, 30),
        );
        if (nextHtml !== document.body.innerHTML) {
          document.body.innerHTML = nextHtml;
          changed = true;
        }
      }
    }
  }

  const html = document.body.innerHTML;
  return {
    html,
    changed,
    beforeEmojiCount: countUnexpectedEmojiIcons(originalHtml),
    afterEmojiCount: countUnexpectedEmojiIcons(html),
    imageUrlCount: countImageUrls(html),
  };
}

function ensureWorksheetLinkButtonEmoji(value) {
  const original = String(value ?? "");
  const dom = new JSDOM(`<!doctype html><body>${original}</body>`);
  const { document } = dom.window;
  let changed = false;

  for (const image of Object.values(ACTIVITY_IMAGES)) {
    for (const anchor of Array.from(document.querySelectorAll(`a[href*="${image.modPath}"]`))) {
      let icon = anchor.previousElementSibling?.matches(".classe-activity-button-emoji")
        ? anchor.previousElementSibling
        : null;
      if (!icon) {
        icon = document.createElement("span");
        icon.setAttribute("class", "classe-activity-button-emoji");
        anchor.before(icon);
        changed = true;
      }
      const iconStyle = "display:inline-flex; align-items:center; justify-content:center; width:42px; height:42px; margin-left:-50px; position:relative; z-index:2; font-size:24px; line-height:1; pointer-events:none; color:#ffffff; vertical-align:middle;";
      if ((icon.getAttribute("style") ?? "") !== iconStyle) {
        icon.setAttribute("style", iconStyle);
        changed = true;
      }
      if (icon.innerHTML !== image.buttonEmojiHtml) {
        icon.innerHTML = image.buttonEmojiHtml;
        changed = true;
      }

      if (cleanText(anchor.textContent) !== image.buttonText) {
        anchor.textContent = ` ${image.buttonText} `;
        changed = true;
      }
      const anchorStyle = `display:inline-flex; align-items:center; justify-content:center; padding:13px 56px 13px 30px; background:${image.color}; color:#ffffff !important; text-decoration:none !important; border-radius:50px; font-size:1.125rem; font-weight:800; box-shadow:0 4px 12px rgba(15,23,42,0.18); transition:all 0.2s ease; cursor:pointer; font-family:'Assistant','Segoe UI',Arial,sans-serif; vertical-align:middle;`;
      if ((anchor.getAttribute("style") ?? "") !== anchorStyle) {
        anchor.setAttribute("style", anchorStyle);
        changed = true;
      }
      anchor.setAttribute("title", image.buttonText);
    }
  }

  const html = document.body.innerHTML;
  return {
    html,
    changed,
  };
}

function removeWorksheetButtonIcons(value) {
  const original = String(value ?? "");
  const dom = new JSDOM(`<!doctype html><body>${original}</body>`);
  const { document } = dom.window;
  let removedButtonIconCount = 0;

  for (const card of Array.from(document.querySelectorAll(".classe-special-activity-question"))) {
    for (const anchor of Array.from(card.querySelectorAll("a[href]"))) {
      for (const child of Array.from(anchor.children)) {
        const hasActivityImage =
          child.matches("img.classe-activity-icon-image")
          || child.querySelector?.("img.classe-activity-icon-image");
        const hasOldEmoji = countOldEmojiIcons(child.textContent ?? "") > 0;
        if (hasActivityImage || hasOldEmoji) {
          child.remove();
          removedButtonIconCount += 1;
        }
      }
    }
  }

  const html = document.body.innerHTML;
  return {
    html,
    changed: html !== original,
    removedButtonIconCount,
  };
}

function isLoginPageHtml(body, url = "") {
  return /lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|id=["']userName["']|EduCombinedAuthUidPwd/iu.test(
    `${url}\n${body}`,
  );
}

async function safeGoto(page, url, label) {
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120_000 });
      return;
    } catch (error) {
      lastError = error;
      console.log(`[retry] ${label} ${attempt}/4`);
      await page.waitForTimeout(1000);
    }
  }
  throw lastError ?? new Error(`Failed to navigate to ${url}`);
}

async function isLoginPage(page) {
  if (page.url().includes("lgn.edu.gov.il/nidp/")) {
    return true;
  }
  const username = await page.locator("#userName").count();
  const password = await page.locator("#password").count();
  return username > 0 && password > 0;
}

async function loginIfNeeded(page) {
  if (!(await isLoginPage(page))) {
    return;
  }
  if (!MOODLE_USERNAME || !MOODLE_PASSWORD) {
    throw new Error("Moodle login required but MOODLE_USERNAME / MOODLE_PASSWORD are missing.");
  }

  await page.locator("#userName").fill(MOODLE_USERNAME);
  await page.evaluate(() => {
    const passwordInput = document.querySelector("#password");
    if (passwordInput instanceof HTMLInputElement) {
      passwordInput.removeAttribute("readonly");
    }
  });
  await page.locator("#password").fill(MOODLE_PASSWORD);
  await page.locator("button[type='submit'], input[type='submit']").first().click();
  await page.waitForLoadState("domcontentloaded", { timeout: 120_000 }).catch(() => null);
  await page.waitForTimeout(1000);
  if (page.url().includes("lgn.edu.gov.il/nidp/edu/index.html?page=GeneralError")) {
    throw new Error("SSO returned GeneralError after Moodle login.");
  }
}

async function ensureLoggedInAt(page, url, label) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await safeGoto(page, url, `${label} ${attempt}`);
    await loginIfNeeded(page);
    if (!(await isLoginPage(page))) {
      await safeGoto(page, url, `${label} final ${attempt}`);
      await loginIfNeeded(page);
      if (!(await isLoginPage(page))) {
        return;
      }
    }
    await page.waitForTimeout(1000);
  }
  throw new Error(`Could not reach ${url} as logged-in user.`);
}

async function createAuthenticatedContext(browser, probeUrl) {
  const context = await browser.newContext({
    ...(fs.existsSync(STORAGE_STATE) ? { storageState: STORAGE_STATE } : {}),
  });
  const page = await context.newPage();
  try {
    await ensureLoggedInAt(page, probeUrl, "Moodle login probe");
    ensureDirectory(path.dirname(STORAGE_STATE));
    await context.storageState({ path: STORAGE_STATE });
  } finally {
    await page.close().catch(() => null);
  }
  return context;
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

function validationErrors(body, url) {
  const doc = new JSDOM(body, { url }).window.document;
  return Array.from(
    doc.querySelectorAll(".error, .invalid-feedback, .form-control-feedback.invalid-feedback"),
  )
    .map((node) => cleanText(node.textContent))
    .filter(Boolean);
}

async function submitForm(context, pageUrl, extracted, submitButton, fields, label) {
  fields[submitButton.name] = submitButton.value || "1";
  const response = await context.request.post(extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: new URL(pageUrl).origin,
      referer: pageUrl,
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

  const errors = validationErrors(body, response.url());
  if (
    (response.url().includes("editquestion/question.php") || response.url().includes("modedit.php"))
    && errors.length > 0
  ) {
    fs.writeFileSync(path.join(OUT_DIR, `${label}-validation.html`), body, "utf8");
    throw new Error(`${label} validation failed: ${errors.join(" | ")}`);
  }

  return {
    status: response.status(),
    url: response.url(),
    validationErrors: errors,
  };
}

async function submitActivityIntroWithPage(context, editUrl, fieldName, html, label) {
  const page = await context.newPage();
  try {
    await safeGoto(page, editUrl, label);
    await loginIfNeeded(page);
    const fieldUpdated = await page.evaluate(
      ({ targetFieldName, targetHtml }) => {
        const field = document.getElementsByName(targetFieldName)[0];
        if (!field) {
          return false;
        }
        field.value = targetHtml;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));

        const editable =
          document.querySelector("#id_introeditoreditable")
          ?? document.querySelector("[contenteditable='true'][id*='introeditor']");
        if (editable) {
          editable.innerHTML = targetHtml;
          editable.dispatchEvent(new Event("input", { bubbles: true }));
          editable.dispatchEvent(new Event("change", { bubbles: true }));
        }

        const tinyMce = window.tinyMCE ?? window.tinymce;
        const editor = tinyMce?.get?.("id_introeditor");
        if (editor) {
          editor.setContent(targetHtml);
          editor.save();
        }

        return true;
      },
      { targetFieldName: fieldName, targetHtml: html },
    );
    if (!fieldUpdated) {
      throw new Error(`Could not find ${fieldName} on ${editUrl}`);
    }

    const primarySubmit = page.locator('input[name="submitbutton"], button[name="submitbutton"]').first();
    const submitButton = (await primarySubmit.count()) > 0
      ? primarySubmit
      : page.locator('input[name="submitbutton2"], button[name="submitbutton2"]').first();
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 120_000 }).catch(() => null),
      submitButton.click({ timeout: 120_000 }),
    ]);
    await page.waitForLoadState("domcontentloaded", { timeout: 120_000 }).catch(() => null);
    await page.waitForTimeout(500);
    const body = await page.content();
    if (isLoginPageHtml(body, page.url())) {
      throw new Error(`Moodle session expired while submitting ${label}`);
    }
    const errors = validationErrors(body, page.url());
    if (page.url().includes("modedit.php") && errors.length > 0) {
      fs.writeFileSync(path.join(OUT_DIR, `${label}-validation.html`), body, "utf8");
      throw new Error(`${label} validation failed: ${errors.join(" | ")}`);
    }
    return {
      url: page.url(),
      validationErrors: errors,
    };
  } finally {
    await page.close().catch(() => null);
  }
}

function loadTargets() {
  const summary = JSON.parse(fs.readFileSync(SUMMARY_PATH, "utf8"));
  const activityModTypes = new Set(["wordcloud", "stickynotes", "choice", "forum"]);
  const activities = (summary.activities ?? [])
    .filter((activity) => activity.cmid && activityModTypes.has(activity.modType))
    .map((activity) => ({
      cmid: String(activity.cmid),
      modType: activity.modType,
      name: activity.name,
      viewUrl: activity.viewUrl,
    }));
  const worksheetCmids = new Set();
  for (const worksheet of summary.worksheets ?? []) {
    if (worksheet.cmid) {
      worksheetCmids.add(String(worksheet.cmid));
    }
  }
  for (const adjacency of summary.activityAdjacency ?? []) {
    if (adjacency.worksheetCmid) {
      worksheetCmids.add(String(adjacency.worksheetCmid));
    }
  }

  return {
    activities,
    worksheetCmids: Array.from(worksheetCmids),
  };
}

async function processActivity(context, activity) {
  const editUrl = `${MOODLE_BASE_URL}/course/modedit.php?update=${activity.cmid}&return=0`;
  const page = await getHtml(context, editUrl, `activity ${activity.cmid}`);
  const form = page.doc.querySelector("form#mform1, form[action*='modedit.php']");
  if (!form) {
    throw new Error(`Could not find modedit form for activity ${activity.cmid}`);
  }
  const extracted = extractForm(form, page.url);
  const fieldName =
    extracted.fields["introeditor[text]"] !== undefined
      ? "introeditor[text]"
      : extracted.fields.intro !== undefined
        ? "intro"
        : null;
  if (!fieldName) {
    return {
      cmid: activity.cmid,
      modType: activity.modType,
      name: activity.name,
      action: "skipped",
      reason: "intro_field_not_found",
    };
  }

  const replacement = replaceActivityIcons(extracted.fields[fieldName], {
    kindKey: activity.modType === "stickynotes" ? "stickynotes" : activity.modType,
    buttonIconMode: "none",
  });
  if (!replacement.changed) {
    return {
      cmid: activity.cmid,
      modType: activity.modType,
      name: activity.name,
      action: replacement.beforeEmojiCount > 0 ? "would_not_change" : "unchanged",
      beforeEmojiCount: replacement.beforeEmojiCount,
      afterEmojiCount: replacement.afterEmojiCount,
      imageUrlCount: replacement.imageUrlCount,
    };
  }

  const fields = { ...extracted.fields, [fieldName]: replacement.html };
  if (activity.modType === "forum") {
    fields.type = fields.type || "general";
    fields.forcesubscribe = fields.forcesubscribe || "0";
    fields.assessed = "0";
    fields["grade_forum[modgrade_type]"] = "none";
    fields.completionusegrade = "0";
    fields.completionpassgrade = "0";
    delete fields.completiongradeitemnumber;
  }
  if (DRY_RUN) {
    return {
      cmid: activity.cmid,
      modType: activity.modType,
      name: activity.name,
      action: "would_update",
      fieldName,
      beforeEmojiCount: replacement.beforeEmojiCount,
      afterEmojiCount: replacement.afterEmojiCount,
      imageUrlCount: replacement.imageUrlCount,
    };
  }

  const submitButton = preferredSubmitButton(
    form,
    extracted.submitButton ?? { name: "submitbutton", value: "שמירת שינויים" },
  );
  const submitResult = await submitForm(
    context,
    page.url,
    extracted,
    submitButton,
    fields,
    `activity-${activity.cmid}`,
  );
  return {
    cmid: activity.cmid,
    modType: activity.modType,
    name: activity.name,
    action: "updated",
    fieldName,
    beforeEmojiCount: replacement.beforeEmojiCount,
    afterEmojiCount: replacement.afterEmojiCount,
    imageUrlCount: replacement.imageUrlCount,
    submitResult,
  };
}

async function processWorksheet(context, cmid) {
  const editUrl = `${MOODLE_BASE_URL}/mod/moeworksheets/edit.php?cmid=${cmid}`;
  const editPage = await getHtml(context, editUrl, `worksheet ${cmid}`);
  const slots = extractSlots(editPage);
  const rows = [];

  for (const slot of slots) {
    if (slot.qtype !== "qtype_description") {
      continue;
    }
    const editorPage = await getHtml(context, slot.editUrl, `worksheet ${cmid} description ${slot.order}`);
    const form = editorPage.doc.querySelector("form#mform1, form[action*='question.php']");
    if (!form) {
      throw new Error(`Could not find question form for ${slot.editUrl}`);
    }
    const extracted = extractForm(form, editorPage.url);
    const questionName = cleanText(extracted.fields.name);
    const currentQuestionText = String(extracted.fields["questiontext[text]"] ?? "");
    const replacement = replaceActivityIcons(currentQuestionText, {
      buttonIconMode: "none",
    });
    const buttonEmoji = ensureWorksheetLinkButtonEmoji(replacement.html);
    const changed = replacement.changed || buttonEmoji.changed;

    if (!changed) {
      rows.push({
        order: slot.order,
        questionName,
        action: replacement.beforeEmojiCount > 0 ? "would_not_change" : "unchanged",
        beforeEmojiCount: replacement.beforeEmojiCount,
        afterEmojiCount: replacement.afterEmojiCount,
        imageUrlCount: replacement.imageUrlCount,
        removedButtonIconCount: 0,
      });
      continue;
    }

    const fields = { ...extracted.fields, "questiontext[text]": buttonEmoji.html };
    if (DRY_RUN) {
      rows.push({
        order: slot.order,
        questionName,
        action: "would_update",
        beforeEmojiCount: replacement.beforeEmojiCount,
        afterEmojiCount: replacement.afterEmojiCount,
        imageUrlCount: replacement.imageUrlCount,
        removedButtonIconCount: 0,
      });
      continue;
    }

    const submitButton = preferredSubmitButton(
      form,
      extracted.submitButton ?? { name: "submitbutton", value: "שמירת שינויים" },
    );
    const submitResult = await submitForm(
      context,
      editorPage.url,
      extracted,
      submitButton,
      fields,
      `worksheet-${cmid}-description-${slot.order}`,
    );
    rows.push({
      order: slot.order,
      questionName,
      action: "updated",
      beforeEmojiCount: replacement.beforeEmojiCount,
      afterEmojiCount: replacement.afterEmojiCount,
      imageUrlCount: replacement.imageUrlCount,
      removedButtonIconCount: 0,
      submitResult,
    });
  }

  return {
    cmid,
    descriptionCount: rows.length,
    updated: rows.filter((row) => row.action === "updated").length,
    wouldUpdate: rows.filter((row) => row.action === "would_update").length,
    remainingEmojiCount: rows.reduce((sum, row) => sum + (row.afterEmojiCount ?? 0), 0),
    removedButtonIconCount: rows.reduce((sum, row) => sum + (row.removedButtonIconCount ?? 0), 0),
    rows,
  };
}

async function main() {
  ensureDirectory(OUT_DIR);
  const targets = loadTargets();
  const browser = await chromium.launch({ headless: true });
  const context = await createAuthenticatedContext(
    browser,
    targets.activities[0]?.viewUrl ?? `${MOODLE_BASE_URL}/course/view.php?id=16829`,
  );
  const startedAt = new Date().toISOString();
  try {
    const activities = [];
    for (const activity of targets.activities) {
      const result = await processActivity(context, activity);
      activities.push(result);
      writeJson(path.join(OUT_DIR, "activity-progress.json"), activities);
    }

    const worksheets = [];
    for (const cmid of targets.worksheetCmids) {
      const result = await processWorksheet(context, cmid);
      worksheets.push(result);
      writeJson(path.join(OUT_DIR, "worksheet-progress.json"), worksheets);
    }

    const summary = {
      startedAt,
      endedAt: new Date().toISOString(),
      dryRun: DRY_RUN,
      summaryPath: SUMMARY_PATH,
      activityTargetCount: targets.activities.length,
      worksheetTargetCount: targets.worksheetCmids.length,
      activityUpdatedCount: activities.filter((row) => row.action === "updated").length,
      activityWouldUpdateCount: activities.filter((row) => row.action === "would_update").length,
      worksheetQuestionUpdatedCount: worksheets.reduce((sum, row) => sum + row.updated, 0),
      worksheetQuestionWouldUpdateCount: worksheets.reduce((sum, row) => sum + row.wouldUpdate, 0),
      worksheetButtonIconRemovedCount: worksheets.reduce(
        (sum, row) => sum + row.removedButtonIconCount,
        0,
      ),
      remainingEmojiCount:
        activities.reduce((sum, row) => sum + (row.afterEmojiCount ?? 0), 0)
        + worksheets.reduce((sum, row) => sum + row.remainingEmojiCount, 0),
      activities,
      worksheets,
    };
    writeJson(path.join(OUT_DIR, "summary.json"), summary);
    console.log(JSON.stringify({
      dryRun: DRY_RUN,
      activityUpdatedCount: summary.activityUpdatedCount,
      activityWouldUpdateCount: summary.activityWouldUpdateCount,
      worksheetQuestionUpdatedCount: summary.worksheetQuestionUpdatedCount,
      worksheetQuestionWouldUpdateCount: summary.worksheetQuestionWouldUpdateCount,
      worksheetButtonIconRemovedCount: summary.worksheetButtonIconRemovedCount,
      remainingEmojiCount: summary.remainingEmojiCount,
      outDir: OUT_DIR,
    }, null, 2));
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
