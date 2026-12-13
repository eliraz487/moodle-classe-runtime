import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { JSDOM } from "jsdom";
import { chromium } from "playwright";

dotenv.config({ path: path.resolve(".env"), quiet: true });
dotenv.config({ path: path.resolve("..", "..", "New folder", "server", ".env"), quiet: true });

function readJsonIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return null;
  }

  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

const TARGET_CONFIG_PATH = process.env.MOODLE_TEACHER_BOOK_TARGET_CONFIG
  ? path.resolve(process.env.MOODLE_TEACHER_BOOK_TARGET_CONFIG)
  : "";
const TARGET_CONFIG = readJsonIfExists(TARGET_CONFIG_PATH) ?? {};
const API_BASE = (process.env.QA_BASE_API ?? "http://127.0.0.1:3002").replace(/\/+$/u, "");
const GENERATE_ONLY =
  String(process.env.MOODLE_TEACHER_BOOK_GENERATE_ONLY ?? "false").toLowerCase() === "true";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUTPUT_DIR = path.resolve(TARGET_CONFIG.outputDir ?? "output/qa/live/yeshena-book-teacher-guide");

const COURSE_ID = String(TARGET_CONFIG.courseId ?? "16789");
const SECTION_NUMBER = String(TARGET_CONFIG.sectionNumber ?? "20");
const DEFAULT_CMID = TARGET_CONFIG_PATH ? "" : "1823216";
let CMID = String(
  TARGET_CONFIG.bookCmid
    ?? process.env.MOODLE_TEACHER_BOOK_CMID
    ?? process.env.MOODLE_YESHENA_BOOK_CMID
    ?? DEFAULT_CMID,
).trim();
const WORK_TITLE = String(TARGET_CONFIG.workTitle ?? "ישנה בחיק ילדות / יהודה הלוי").trim();
const WORK_SHORT_TITLE = String(TARGET_CONFIG.workShortTitle ?? "ישנה בחיק ילדות").trim();
const BOOK_NAME = String(TARGET_CONFIG.bookName ?? `מדריך למורה - ${WORK_SHORT_TITLE} (ספר)`).trim();
const BOOK_INTRO = String(
  TARGET_CONFIG.bookIntro
    ?? `מדריך למורה ותשובות למורה עבור דפי העבודה של היצירה ${WORK_TITLE}.`,
).trim();
const TOPIC_URL = String(
  TARGET_CONFIG.topicUrl ?? `https://artzi.lms.education.gov.il/course/view.php?id=${COURSE_ID}&sectionid=216006`,
).trim();
let BOOK_VIEW_URL = CMID ? `https://artzi.lms.education.gov.il/mod/book/view.php?id=${CMID}` : "";
let CHAPTER_EDIT_URL = CMID ? `https://artzi.lms.education.gov.il/mod/book/edit.php?cmid=${CMID}` : "";
const TEACHER_GUIDE_PAGE_URL = String(
  TARGET_CONFIG.teacherGuidePageUrl ?? "https://artzi.lms.education.gov.il/mod/page/view.php?id=1821862",
).trim();
const TEACHER_GUIDE_PAGE_CMID = String(TARGET_CONFIG.teacherGuidePageCmid ?? "1821862").trim();
let BOOK_VISIBLE = String(TARGET_CONFIG.visible ?? process.env.MOODLE_TEACHER_BOOK_VISIBLE ?? "").trim();
const REFRESH_EXISTING_CHAPTERS =
  String(process.env.MOODLE_YESHENA_BOOK_REFRESH_EXISTING ?? "true").toLowerCase() !== "false";

const UNIT_ID = String(TARGET_CONFIG.unitId ?? "251302");
const DATASET_ID = String(TARGET_CONFIG.datasetId ?? "classe-live");

const DEFAULT_LESSONS = [
  {
    number: 1,
    id: "2175307",
    name: "מבוא לשירת ימי הביניים",
    worksheetUrl: "https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=1821864",
  },
  {
    number: 2,
    id: "2175308",
    name: "התבגרות",
    worksheetUrl: "https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=1821865",
  },
  {
    number: 3,
    id: "2175309",
    name: "קריאה בשיר",
    worksheetUrl: "https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=1821867",
  },
  {
    number: 4,
    id: "2175310",
    name: "חמקה לה ילדותי",
    worksheetUrl: "https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=1821869",
  },
  {
    number: 5,
    id: "2175311",
    name: "פריחת תרבות הפיוט",
    worksheetUrl: "https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=1821870",
  },
];
const LESSONS = Array.isArray(TARGET_CONFIG.lessons) && TARGET_CONFIG.lessons.length > 0
  ? TARGET_CONFIG.lessons
  : DEFAULT_LESSONS;

function refreshBookUrls() {
  BOOK_VIEW_URL = CMID ? `https://artzi.lms.education.gov.il/mod/book/view.php?id=${CMID}` : "";
  CHAPTER_EDIT_URL = CMID ? `https://artzi.lms.education.gov.il/mod/book/edit.php?cmid=${CMID}` : "";
}

const ASSISTANT_FONT_LINK =
  '<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">';
const DEFAULT_TEXT_STYLE =
  "font-family: 'Assistant', 'Segoe UI', Arial, sans-serif; font-size: 1.125rem; line-height: 1.7;";
const ICON_URLS = {
  americanQuestion: "https://lomdot.education.gov.il/sulamot/tenlamilim/questionmark.png",
  cloudTag: "https://lomdot.education.gov.il/sulamot/tenlamilim/pencil.png",
  groupMatchQuestion: "https://lomdot.education.gov.il/sulamot/tenlamilim/match.png",
  sharedTable: "https://lomdot.education.gov.il/sulamot/tenlamilim/pencil.png",
  stickyNotes: "https://lomdot.education.gov.il/sulamot/tenlamilim/pencil.png",
  studentItemMatchQuestion: "https://lomdot.education.gov.il/sulamot/tenlamilim/match.png",
  studentLikeDislike: "https://lomdot.education.gov.il/sulamot/tenlamilim/survey.png",
  studentOpenQuestion: "https://lomdot.education.gov.il/sulamot/tenlamilim/pencil.png",
  textSelection_27: "https://lomdot.education.gov.il/sulamot/tenlamilim/mark.png",
  tricider: "https://lomdot.education.gov.il/sulamot/tenlamilim/pencil.png",
  wordBankWidget: "https://lomdot.education.gov.il/sulamot/tenlamilim/cloze.png",
};

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeText(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

function writeJson(filePath, value) {
  writeText(filePath, JSON.stringify(value, null, 2));
}

function normalizeWhitespace(value) {
  return String(value ?? "")
    .replace(/\u00a0/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function sanitizeFileSegment(value) {
  return normalizeWhitespace(value)
    .replace(/[\\/:*?"<>|]/gu, "-")
    .replace(/\s+/gu, "-")
    .slice(0, 80) || "segment";
}

function isSsoOrLoginUrl(url) {
  return /\/login\//iu.test(url) || /\/saml2\//iu.test(url) || /\/nidp\//iu.test(url);
}

function getTextFromHtml(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;
  document.querySelectorAll("script, style, svg").forEach((node) => node.remove());
  return normalizeWhitespace(document.body.textContent ?? "");
}

function cleanInlineHtml(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;

  document.querySelectorAll("script, style, iframe").forEach((node) => node.remove());
  document.querySelectorAll("*").forEach((node) => {
    for (const attr of Array.from(node.attributes)) {
      if (/^on/iu.test(attr.name) || attr.name.startsWith("data-mce-")) {
        node.removeAttribute(attr.name);
      }
    }
  });

  return document.body.innerHTML.trim();
}

function cleanPromptHtml(html) {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const { document } = dom.window;

  document.querySelectorAll("script, style, iframe, img").forEach((node) => node.remove());
  document.querySelectorAll("*").forEach((node) => {
    for (const attr of Array.from(node.attributes)) {
      if (/^on/iu.test(attr.name) || attr.name.startsWith("data-mce-")) {
        node.removeAttribute(attr.name);
      }
    }

    const style = node.getAttribute("style") ?? "";
    const cleanedStyle = style
      .replace(/font-size\s*:\s*[^;]+;?/giu, "")
      .replace(/font-family\s*:\s*[^;]+;?/giu, "")
      .replace(/text-align\s*:\s*center\s*;?/giu, "")
      .replace(/;;+/gu, ";")
      .replace(/^\s*;\s*|\s*;\s*$/gu, "")
      .trim();
    if (cleanedStyle) {
      node.setAttribute("style", cleanedStyle);
    } else {
      node.removeAttribute("style");
    }
  });

  return document.body.innerHTML.trim();
}

function normalizeOpenQuestionPromptHtml(html) {
  return cleanPromptHtml(html)
    .replace(/נסו לאפיין את העולם הזה במילה אחת או שתיים בענן המילים הכיתתי\.?/gu, "נסו לאפיין את העולם הזה במילה אחת או שתיים.")
    .replace(/הוסיפו את תשובותיכם במילה אחת לענן המילים הכיתתי\.?/gu, "כתבו תשובה במילה אחת.")
    .replace(/הוסיפו את תשובותיכם לענן המילים הכיתתי\.?/gu, "כתבו תשובה קצרה.")
    .replace(/הוסיפו את תשובותיכם ללוח הכיתתי השיתופי\.?/gu, "כתבו תשובה מנומקת.")
    .replace(/הוסיפו את תשובתכם ללוח הכיתתי השיתופי\.?/gu, "כתבו תשובה מנומקת.")
    .replace(/צרפו את התמונות שמצאתם ללוח הכיתתי השיתופי\.?/gu, "תארו בקצרה איזו תמונה בחרתם ומדוע היא מתאימה.")
    .replace(/צרפו את תשובותיכם לטבלה השיתופית\.?/gu, "כתבו את התשובה לפי הסעיפים.")
    .replace(/\s+<\/div>/gu, "</div>")
    .trim();
}

function hasMeaningfulHtml(html) {
  return Boolean(getTextFromHtml(html).replace(/\s+/gu, ""));
}

function fillWordBankHtml(data) {
  const source = String(data?.text ?? "");
  if (!source.trim()) {
    return "";
  }

  const dom = new JSDOM(`<body>${source}</body>`);
  const { document } = dom.window;
  document.querySelectorAll(".blank_word").forEach((node) => {
    const word = node.getAttribute("id") || getTextFromHtml(node.innerHTML);
    const span = document.createElement("span");
    span.setAttribute(
      "style",
      "display:inline-block;background:#fff7ed;border:1px solid #fed7aa;border-radius:6px;padding:1px 8px;margin:0 3px;font-weight:700;color:#9a3412;",
    );
    span.textContent = word;
    node.replaceWith(span);
  });

  return cleanInlineHtml(document.body.innerHTML);
}

function renderHtmlList(values) {
  const items = values
    .map((value) => cleanInlineHtml(value))
    .filter((value) => getTextFromHtml(value))
    .map((value) => `<li>${value}</li>`);

  if (!items.length) {
    return "";
  }

  return `<ol style="margin:8px 0 0; padding-right:22px;">${items.join("")}</ol>`;
}

function buildAutomationQuestionContainerHtml(type, questionNumber, contentHtml) {
  const iconSrc = ICON_URLS[type] ?? ICON_URLS.studentOpenQuestion;
  return `${ASSISTANT_FONT_LINK}
<div dir="rtl"
  style="width: 85%; margin: 15px 0 40px auto; ${DEFAULT_TEXT_STYLE} text-align: right; overflow: visible;">
  <div style="display: block; margin-bottom: -28px; margin-right: 15px; position: relative; z-index: 10;">
    <div style="width: 54px; height: 54px; background-color: #ffffff; border-radius: 50%; box-shadow: 0 4px 10px rgba(0,0,0,0.15); border: 1px solid #f0f0f0; display: flex; align-items: center; justify-content: center; text-align: center;">
      <img class="img-fluid"
        style="width: 30px; height: 30px; display: inline-block; vertical-align: middle;"
        src="${iconSrc}"
        alt="">
    </div>
  </div>

  <div style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #d1d5db 0%, #f3f4f6 100%); margin-right: 0;">
    <div style="font-size: 1.125rem; color: #374151; margin: 0; line-height: 1.7; font-weight: 400; background-color: #f8f9fa; padding: 40px 25px 25px 25px; border-radius: 18px; box-sizing: border-box;">
      <div style="font-size: 1.125rem; color: #374151; margin: 0; line-height: 1.7; font-weight: 400; display: flex; align-items: flex-start; gap: 6px;">
        <strong style="color: #111827; font-size: 1.1em; margin-left: 5px; line-height: 1.7; flex: 0 0 auto;">${questionNumber}.</strong>
        <div style="flex: 1; min-width: 0;">${contentHtml}</div>
      </div>
    </div>
  </div>
</div>`;
}

function buildTeacherAnswerPanel(innerHtml, tone = "answer") {
  const styles = {
    answer: {
      border: "#bbf7d0",
      background: "#f0fdf4",
      color: "#166534",
      title: "תשובת מורה",
    },
    note: {
      border: "#cbd5e1",
      background: "#f8fafc",
      color: "#475569",
      title: "הערה למורה",
    },
    options: {
      border: "#bfdbfe",
      background: "#eff6ff",
      color: "#1d4ed8",
      title: "אפשרויות",
    },
    sample: {
      border: "#ddd6fe",
      background: "#f5f3ff",
      color: "#6d28d9",
      title: "תשובה לדוגמה",
    },
  };
  const style = styles[tone] ?? styles.answer;
  return `<div style="margin-top: 16px; background: ${style.background}; border: 1px solid ${style.border}; border-right: 5px solid ${style.color}; border-radius: 12px; padding: 12px 16px; color: #1e293b;">
    <div style="font-weight: 800; color: ${style.color}; margin-bottom: 6px;">${style.title}</div>
    <div>${innerHtml}</div>
  </div>`;
}

function renderQuestionPrompt(data) {
  const html =
    data?.title
    ?? data?.text
    ?? data?.description
    ?? data?.question
    ?? data?.html
    ?? "";

  return cleanInlineHtml(html);
}

function collectOpenAnswerCandidates(data) {
  const rawCandidates = [
    data?.correctAnswer,
    data?.teacherAnswer,
    data?.sampleAnswer,
    data?.responsesample,
    data?.responseSample,
    data?.graderinfo,
    ...(Array.isArray(data?.teachersAnswers) ? data.teachersAnswers : []),
    ...(Array.isArray(data?.correctAnswers) ? data.correctAnswers : []),
  ];

  return rawCandidates
    .map((candidate) => cleanInlineHtml(candidate))
    .filter(hasMeaningfulHtml);
}

function buildSampleAnswerForOpenQuestion(type, promptHtml) {
  const text = getTextFromHtml(promptHtml);

  if (/מעבר שבין ילדות ובגרות|מעבר בין ילדות לבגרות/u.test(text)) {
    return `<p>המעבר בין ילדות לבגרות מתאפיין במעבר מתלות ומוגנות לעצמאות ואחריות. בילדות יש יותר חופש, משחק ותמימות, ואילו בבגרות האדם נדרש לקבל החלטות, להתמודד עם מורכבות ולגבש זהות עצמאית.</p>`;
  }

  if (/פיטר פן|עולם הילדות/u.test(text)) {
    return `<p>חופש ודמיון.</p>`;
  }

  if (/חיק ילדות/u.test(text)) {
    return `<p>חום וביטחון.</p>`;
  }

  if (/ציור הלשוני|תמונה/u.test(text)) {
    return `<p>אפשר לבחור תמונה של ציפור המתנערת מטיפות לילה. התמונה ממחישה את הציור הלשוני של הנשמה שצריכה להתנער מן הזמן ומכבלי הילדות, כמו ציפור המתעוררת ומתחילה לעוף.</p>`;
  }

  if (/בשורה השלישית מתאר הדובר|הסבירו את דבריו/u.test(text)) {
    return `<p>הדובר מתאר מצב שבו הילדות כבר חלפה, וכעת האדם ניצב מול חיי הבגרות. המשמעות היא שהאדם אינו יכול להישאר בעולם של תמימות וחוסר אחריות, אלא צריך להתעורר, להתבגר ולבחור את דרכו.</p>`;
  }

  if (/נקודת דמיון|נקודות דמיון ושוני|נקודת שוני/u.test(text)) {
    return `<p><strong>דמיון:</strong> בשני השירים הילדות מוצגת כתקופה שחלפה ואינה חוזרת.</p>
<p><strong>שוני:</strong> אצל יהודה הלוי המעבר מן הילדות מוצג כקריאה להתעוררות רוחנית ולהתקרבות לאל, ואילו אצל פגיס מורגשים יותר געגוע ואובדן מול הילדות שנעלמה.</p>`;
  }

  if (/בחרו באחד מהשירים והגיבו/u.test(text)) {
    return `<p>אפשר להגיב לשירו של יהודה הלוי ולומר שהעמדה בו מציגה את ההתבגרות כשלב הכרחי. האדם אינו אמור להישאר שקוע בילדות, אלא להתעורר, לקחת אחריות ולכוון את חייו אל מטרה רוחנית ומשמעותית יותר.</p>`;
  }

  if (/הגורמים שהביאו לפריחה תרבותית|פריחה תרבותית/u.test(text)) {
    return `<p>גורמים אפשריים לפריחה התרבותית הם מפגש עם תרבויות אחרות, מרכזים יהודיים משגשגים, השכלה רחבה של המשוררים וחיבור בין לימוד תורה, פילוסופיה, מדע ואומנות. האומנים בוחרים לעסוק בתכנים אלה משום שהם מרגישים שהפיוט והשירה מחברים בין זהות יהודית, יצירה אישית וחוויה רוחנית.</p>`;
  }

  if (/יתרונות וחסרונות|יתרון אחד וחסרון אחד/u.test(text)) {
    return `<table style="width:100%;border-collapse:collapse;margin-top:8px;">
      <tbody>
        <tr><th style="border:1px solid #dbe4ef;padding:8px;text-align:right;background:#fff;">יתרונות הילדות</th><td style="border:1px solid #dbe4ef;padding:8px;">דמיון, משחק, תחושת הגנה וחופש מדאגות רבות.</td></tr>
        <tr><th style="border:1px solid #dbe4ef;padding:8px;text-align:right;background:#fff;">חסרונות הילדות</th><td style="border:1px solid #dbe4ef;padding:8px;">תלות במבוגרים וחוסר יכולת לקבל את כל ההחלטות לבד.</td></tr>
        <tr><th style="border:1px solid #dbe4ef;padding:8px;text-align:right;background:#fff;">יתרונות הבגרות</th><td style="border:1px solid #dbe4ef;padding:8px;">עצמאות, אחריות ויכולת לבחור דרך אישית.</td></tr>
        <tr><th style="border:1px solid #dbe4ef;padding:8px;text-align:right;background:#fff;">חסרונות הבגרות</th><td style="border:1px solid #dbe4ef;padding:8px;">לחץ, מחויבויות והתמודדות עם החלטות מורכבות.</td></tr>
      </tbody>
    </table>`;
  }

  if (type === "cloudTag") {
    return `<p>תשובה אפשרית קצרה: געגוע, תמימות, חופש או ביטחון.</p>`;
  }

  return `<p>התשובה צריכה לכלול עמדה ברורה או הסבר קצר, ולבסס אותו על פרט מן השאלה או מן היצירה.</p>`;
}

function buildOpenQuestionAnswerHtml(data, type, promptHtml) {
  const candidates = collectOpenAnswerCandidates(data);
  if (candidates.length === 1) {
    return buildTeacherAnswerPanel(candidates[0], "answer");
  }

  if (candidates.length > 1) {
    return buildTeacherAnswerPanel(`<strong>תשובות אפשריות:</strong>${renderHtmlList(candidates)}`, "answer");
  }

  return buildTeacherAnswerPanel(buildSampleAnswerForOpenQuestion(type, promptHtml), "sample");
}

function renderTeacherAnswer(result) {
  const data = result?.data ?? {};
  const type = String(data.type ?? result?.widget?.jstype ?? "");
  const prompt = renderQuestionPrompt(data);
  const response = {
    type,
    prompt,
    answerHtml: "",
    include: true,
  };

  if (type === "americanQuestion") {
    const choices = Array.isArray(data.answers) ? data.answers : [];
    const correctAnswers = Array.isArray(data.correctAnswers)
      ? data.correctAnswers
      : data.correctAnswer
        ? [data.correctAnswer]
        : [];

    const cleanCorrect = correctAnswers.map((answer) => cleanInlineHtml(answer)).filter(hasMeaningfulHtml);
    const choicesHtml = choices.length
      ? buildTeacherAnswerPanel(renderHtmlList(choices), "options")
      : "";
    const correctHtml = cleanCorrect.length
      ? buildTeacherAnswerPanel(
          `<strong>${data.allowMultipleAnswers ? "תשובות נכונות" : "תשובה נכונה"}:</strong>${renderHtmlList(cleanCorrect)}`,
          "answer",
        )
      : buildTeacherAnswerPanel("לא מוגדרת תשובה נכונה בנתוני Classe.", "note");
    response.answerHtml = `${choicesHtml}${correctHtml}`;
    return response;
  }

  if (type === "wordBankWidget") {
    const words = Array.isArray(data.word) ? data.word : [];
    const filled = fillWordBankHtml(data);
    response.answerHtml = [
      words.length
        ? buildTeacherAnswerPanel(`<strong>סדר המילים:</strong> ${words.map((word) => `<span style="display:inline-block;background:#ffffff;border:1px solid #bbf7d0;border-radius:999px;padding:2px 9px;margin:2px;color:#166534;font-weight:700;">${getTextFromHtml(word)}</span>`).join(" ")}`, "answer")
        : "",
      filled ? buildTeacherAnswerPanel(`<strong>טקסט מלא:</strong><div style="background:#ffffff;border:1px solid #dbe4ef;border-radius:8px;padding:10px 12px;margin-top:8px;">${filled}</div>`, "options") : "",
    ].join("");
    return response;
  }

  if (type === "textSelection_27") {
    const answers = Array.isArray(data.ansWithId) ? data.ansWithId.map((answer) => answer?.ans) : [];
    response.answerHtml = [
      answers.length
        ? buildTeacherAnswerPanel(`<strong>סימונים נכונים:</strong>${renderHtmlList(answers)}`, "answer")
        : "",
      hasMeaningfulHtml(data.tempText)
        ? buildTeacherAnswerPanel(`<strong>טקסט מסומן:</strong><div style="background:#ffffff;border:1px solid #dbe4ef;border-radius:8px;padding:10px 12px;margin-top:8px;">${cleanInlineHtml(data.tempText)}</div>`, "options")
        : "",
    ].join("");
    return response;
  }

  if (type === "studentItemMatchQuestion") {
    const leftItems = Array.isArray(data.leftText) ? data.leftText : [];
    const rightItems = Array.isArray(data.rightText) ? data.rightText : [];
    const rows = leftItems
      .map((leftItem, index) => {
        const leftHtml = cleanInlineHtml(
          typeof leftItem === "object" && leftItem !== null ? leftItem.text : leftItem,
        );
        const rightItem = rightItems[index];
        const rightHtml = cleanInlineHtml(
          typeof rightItem === "object" && rightItem !== null ? rightItem.text : rightItem,
        );
        if (!hasMeaningfulHtml(leftHtml) || !hasMeaningfulHtml(rightHtml)) {
          return "";
        }

        return `
          <tr>
            <th style="width:40%;background:#ffffff;border:1px solid #dbe4ef;padding:8px 10px;vertical-align:top;text-align:right;">${leftHtml}</th>
            <td style="border:1px solid #dbe4ef;padding:8px 10px;vertical-align:top;text-align:right;">${rightHtml}</td>
          </tr>`;
      })
      .filter(Boolean)
      .join("");
    response.answerHtml = rows
      ? buildTeacherAnswerPanel(
          `<strong>התאמות נכונות:</strong><table style="width:100%;border-collapse:collapse;margin-top:8px;"><tbody>${rows}</tbody></table>`,
          "answer",
        )
      : buildTeacherAnswerPanel("לא נמצאו זוגות התאמה מוגדרים בנתוני Classe.", "note");
    return response;
  }

  if (type === "groupMatchQuestion") {
    const groups = Array.isArray(data.groups) ? data.groups : [];
    const choices = Array.isArray(data.listSelect) ? data.listSelect : [];
    const grouped = new Map();
    for (const pair of Array.isArray(data.answer) ? data.answer : []) {
      const [choiceIndex, groupIndex] = Array.isArray(pair) ? pair : [];
      const groupHtml = cleanInlineHtml(groups[Number(groupIndex)] ?? "");
      const choiceHtml = cleanInlineHtml(choices[Number(choiceIndex) - 1]?.text ?? "");
      if (!hasMeaningfulHtml(groupHtml) || !hasMeaningfulHtml(choiceHtml)) {
        continue;
      }
      const existing = grouped.get(groupHtml) ?? [];
      existing.push(choiceHtml);
      grouped.set(groupHtml, existing);
    }

    const rows = Array.from(grouped.entries())
      .map(
        ([group, items]) => `
          <tr>
            <th style="width:34%;background:#ffffff;border:1px solid #dbe4ef;padding:8px 10px;vertical-align:top;text-align:right;">${group}</th>
            <td style="border:1px solid #dbe4ef;padding:8px 10px;vertical-align:top;text-align:right;">${renderHtmlList(items)}</td>
          </tr>`,
      )
      .join("");
    response.answerHtml = rows
      ? buildTeacherAnswerPanel(`<strong>מיון נכון:</strong><table style="width:100%;border-collapse:collapse;margin-top:8px;"><tbody>${rows}</tbody></table>`, "answer")
      : buildTeacherAnswerPanel("לא נמצאו שיוכים מוגדרים בנתוני Classe.", "note");
    return response;
  }

  if (type === "studentLikeDislike") {
    const like = normalizeWhitespace(data.textForLikeButton);
    const dislike = normalizeWhitespace(data.textForDislikeButton);
    response.answerHtml = [
      buildTeacherAnswerPanel("שאלת סקר - אין תשובה נכונה. מטרת הפעילות היא איסוף עמדות התלמידים.", "note"),
      buildTeacherAnswerPanel(`<strong>אפשרויות:</strong>
        <ul style="margin:8px 0 0; padding-right:22px;">
          ${like ? `<li>${like}</li>` : ""}
          ${dislike ? `<li>${dislike}</li>` : ""}
        </ul>`, "options"),
    ].join("");
    return response;
  }

  if (type === "cloudTag") {
    response.type = "studentOpenQuestion";
    response.prompt = normalizeOpenQuestionPromptHtml(prompt);
    response.answerHtml = buildOpenQuestionAnswerHtml(data, type, response.prompt);
    return response;
  }

  if (type === "stickyNotes") {
    response.type = "studentOpenQuestion";
    response.prompt = normalizeOpenQuestionPromptHtml(prompt);
    response.answerHtml = buildOpenQuestionAnswerHtml(data, type, response.prompt);
    return response;
  }

  if (type === "sharedTable") {
    const columns = Array.isArray(data.table) ? data.table.map((column) => column?.name).filter(Boolean) : [];
    response.answerHtml = [
      columns.length ? buildTeacherAnswerPanel(`<strong>עמודות:</strong>${renderHtmlList(columns)}`, "options") : "",
      buildOpenQuestionAnswerHtml(data, type, normalizeOpenQuestionPromptHtml(prompt)),
    ].join("");
    response.prompt = normalizeOpenQuestionPromptHtml(prompt);
    return response;
  }

  if (type === "studentOpenQuestion") {
    response.prompt = normalizeOpenQuestionPromptHtml(prompt);
    response.answerHtml = buildOpenQuestionAnswerHtml(data, type, response.prompt);
    return response;
  }

  if (type === "tricider") {
    response.type = "studentOpenQuestion";
    response.prompt = normalizeOpenQuestionPromptHtml(prompt);
    response.answerHtml = buildOpenQuestionAnswerHtml(data, type, response.prompt);
    return response;
  }

  response.include = false;
  return response;
}

function buildChapterShell(title, bodyHtml, options = {}) {
  const titleHtml = options.includeTitle === false
    ? ""
    : `<h2 style="font-size:1.65rem;line-height:1.25;margin:0 0 18px;font-weight:800;color:#16213a;">${title}</h2>`;

  return `
    <div dir="rtl" style="direction:rtl;text-align:right;${DEFAULT_TEXT_STYLE}color:#1e293b;max-width:980px;margin:0 auto;">
      ${ASSISTANT_FONT_LINK}
      ${titleHtml}
      ${bodyHtml}
    </div>`;
}

async function fetchJson(url, init) {
  let lastError = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(180_000),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${url}: ${text.slice(0, 500)}`);
      }
      return text.trim() ? JSON.parse(text) : null;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      const causeCode = error?.cause?.code ? String(error.cause.code) : "";
      const retryable =
        /fetch failed|network|timeout|terminated|socket|ECONNRESET|ETIMEDOUT|EPIPE/iu.test(message)
        || /ECONNRESET|ETIMEDOUT|EPIPE/iu.test(causeCode);
      if (!retryable || attempt === 5) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError;
}

async function buildTeacherGuideChapter(browser) {
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH });
  const page = await context.newPage();
  await page.goto(TEACHER_GUIDE_PAGE_URL, { waitUntil: "domcontentloaded", timeout: 120_000 });
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }
  const html = await page.content();
  await context.close();

  writeText(path.join(OUTPUT_DIR, "teacher-guide-page-current.html"), html);

  const doc = new JSDOM(html).window.document;
  const contentNode =
    doc.querySelector(".box.generalbox")
    ?? doc.querySelector("#region-main .no-overflow")
    ?? doc.querySelector("section#region-main");
  if (!contentNode) {
    throw new Error("Could not extract teacher guide page content from Moodle page.");
  }

  contentNode.querySelectorAll("script, style, .modified").forEach((node) => node.remove());
  const guideHtml = cleanInlineHtml(contentNode.innerHTML);

  return {
    title: "מדריך למורה",
    content: buildChapterShell("מדריך למורה", guideHtml),
  };
}

async function fetchLessonPayloads(lesson) {
  const tasks = await fetchJson(
    `${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/lessons/${encodeURIComponent(lesson.id)}/tasks`,
  );
  const orderedTasks = Array.isArray(tasks)
    ? tasks
    : Array.isArray(tasks?.tasks)
      ? tasks.tasks
      : [];
  const taskIds = orderedTasks.map((task) => String(task.id ?? task.externalTaskId ?? "")).filter(Boolean);
  if (!taskIds.length) {
    throw new Error(`No tasks found for lesson ${lesson.id}`);
  }

  const payloadResponse = await fetchJson(`${API_BASE}/datasets/${encodeURIComponent(DATASET_ID)}/tasks/payloads`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      taskIds,
      lessonId: String(lesson.id),
    }),
  });

  const payloads = Array.isArray(payloadResponse?.payloads) ? payloadResponse.payloads : [];
  writeJson(path.join(OUTPUT_DIR, "payloads", `${lesson.number}-${sanitizeFileSegment(lesson.name)}.json`), {
    lesson,
    taskIds,
    payloads,
  });

  return payloads;
}

function flattenPayloadResults(payloads) {
  return payloads.flatMap((payload) => (Array.isArray(payload?.results) ? payload.results : []));
}

async function buildAnswersChapter(lesson) {
  const payloads = await fetchLessonPayloads(lesson);
  const answerItems = flattenPayloadResults(payloads)
    .map(renderTeacherAnswer)
    .filter((item) => item.include && (hasMeaningfulHtml(item.prompt) || hasMeaningfulHtml(item.answerHtml)));

  const cards = answerItems
    .map(
      (item, index) =>
        buildAutomationQuestionContainerHtml(
          item.type,
          index + 1,
          `<div style="font-weight:700;margin-bottom:4px;">${cleanPromptHtml(item.prompt)}</div>${item.answerHtml}`,
        ),
    )
    .join("");

  const body = `
    <div style="display:flex;align-items:center;justify-content:flex-start;gap:12px;flex-wrap:wrap;margin:0 0 18px;">
      <a href="${lesson.worksheetUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;justify-content:center;border-radius:999px;background:#2563eb;color:#fff;text-decoration:none;padding:8px 16px;font-weight:700;">פתיחת השיעור</a>
    </div>
    ${cards || buildTeacherAnswerPanel("לא נמצאו שאלות עם תשובות מורה עבור דף עבודה זה.", "note")}`;

  const title = `תשובות למורה - ${lesson.number}. ${lesson.name}`;
  return {
    title,
    content: buildChapterShell(title, body, { includeTitle: false }),
    questionCount: answerItems.length,
  };
}

function normalizeChapterTitle(value) {
  return normalizeWhitespace(value).replace(/^\d+\.\s*/u, "");
}

async function collectExistingChapters(page) {
  await page.goto(BOOK_VIEW_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }

  const sesskey = await page.evaluate(() => window.M?.cfg?.sesskey ?? "");
  await page.goto(`${BOOK_VIEW_URL}&edit=on&sesskey=${encodeURIComponent(sesskey)}`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  const html = await page.content();
  writeText(path.join(OUTPUT_DIR, "book-view-current.html"), html);
  const doc = new JSDOM(html).window.document;
  const chapters = [];

  for (const item of Array.from(doc.querySelectorAll(".book_toc li"))) {
    const titleNode = item.querySelector("a[href*='chapterid='], strong");
    const editLink = item.querySelector("a[href*='edit.php?'][href*='id=']");
    const title = normalizeChapterTitle(titleNode?.getAttribute("title") || titleNode?.textContent || "");
    const href = editLink?.getAttribute("href") ?? "";
    const id = href ? new URL(href, "https://artzi.lms.education.gov.il/mod/book/").searchParams.get("id") : "";
    if (title && id) {
      chapters.push({ id, title });
    }
  }

  return chapters;
}

async function existingChapterTitles(page) {
  return (await collectExistingChapters(page)).map((chapter) => chapter.title);
}

function extractBookCmidFromUrl(url) {
  const parsed = new URL(url, "https://artzi.lms.education.gov.il/");
  if (!/\/mod\/book\//u.test(parsed.pathname)) {
    return "";
  }
  return (
    parsed.searchParams.get("cmid")
    ?? parsed.searchParams.get("id")
    ?? ""
  ).trim();
}

async function resolveBookCmidFromTopic(page) {
  await page.goto(TOPIC_URL, { waitUntil: "networkidle", timeout: 120_000 }).catch(async () => {
    await page.goto(TOPIC_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  });
  await page.waitForTimeout(1000);
  writeText(path.join(OUTPUT_DIR, "book-create-topic.html"), await page.content());

  return page.evaluate(({ bookName, sectionNumber, teacherGuidePageCmid }) => {
    const normalize = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
    const extract = (href) => {
      const parsed = new URL(href, window.location.origin);
      if (!/\/mod\/book\//u.test(parsed.pathname)) {
        return "";
      }
      return parsed.searchParams.get("cmid") ?? parsed.searchParams.get("id") ?? "";
    };
    const section =
      document.querySelector(`#section-${CSS.escape(sectionNumber)}`)
      ?? document.querySelector(`[data-sectionid="${CSS.escape(sectionNumber)}"]`)
      ?? document;
    const links = Array.from(
      section.querySelectorAll("a[href*='/mod/book/view.php?id='], a[href*='/mod/book/edit.php?cmid=']"),
    );

    const exact = links.find((link) => normalize(link.textContent).includes(bookName));
    if (exact) {
      return extract(exact.href);
    }

    const teacherGuide = section.querySelector(`#module-${CSS.escape(teacherGuidePageCmid)}`);
    if (teacherGuide) {
      let current = teacherGuide.previousElementSibling;
      while (current) {
        const link = current.querySelector?.("a[href*='/mod/book/view.php?id='], a[href*='/mod/book/edit.php?cmid=']");
        const cmid = link ? extract(link.href) : "";
        if (cmid) {
          return cmid;
        }
        current = current.previousElementSibling;
      }
    }

    return "";
  }, { bookName: BOOK_NAME, sectionNumber: SECTION_NUMBER, teacherGuidePageCmid: TEACHER_GUIDE_PAGE_CMID });
}

async function createBookActivity(page) {
  const createUrl =
    `https://artzi.lms.education.gov.il/course/modedit.php?add=book&type&course=${encodeURIComponent(COURSE_ID)}`
    + `&section=${encodeURIComponent(SECTION_NUMBER)}&return=0`
    + (TEACHER_GUIDE_PAGE_CMID ? `&beforemod=${encodeURIComponent(TEACHER_GUIDE_PAGE_CMID)}` : "");

  await page.goto(createUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }

  await page.locator("#id_name").fill(BOOK_NAME);
  await page.locator("#id_introeditor").evaluate((textarea, value) => {
    textarea.value = value;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    textarea.dispatchEvent(new Event("change", { bubbles: true }));
  }, BOOK_INTRO);
  await setSelectValue(page, "#id_visible", BOOK_VISIBLE);
  await page.locator("#id_submitbutton").click();
  await page.waitForLoadState("domcontentloaded", { timeout: 60_000 });
  await page.waitForTimeout(1000);
  writeText(path.join(OUTPUT_DIR, "book-create-submit.html"), await page.content());

  const createdCmid = extractBookCmidFromUrl(page.url()) || await resolveBookCmidFromTopic(page);

  if (!createdCmid) {
    throw new Error(`Could not resolve created book cmid from ${page.url()}`);
  }

  CMID = String(createdCmid);
  refreshBookUrls();
}

async function ensureBookActivity(page) {
  if (CMID) {
    refreshBookUrls();
    return "existing";
  }

  await createBookActivity(page);
  return "created";
}

async function updateBookSettings(page) {
  await page.goto(TOPIC_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }

  const result = await page.evaluate(async ({ bookName, cmid }) => {
    const sesskey = window.M?.cfg?.sesskey;
    if (!sesskey) {
      throw new Error("Missing Moodle sesskey for in-place activity rename.");
    }

    const response = await fetch(
      `/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=core_update_inplace_editable`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify([
          {
            index: 0,
            methodname: "core_update_inplace_editable",
            args: {
              component: "core_course",
              itemtype: "activityname",
              itemid: cmid,
              value: bookName,
            },
          },
        ]),
      },
    );
    return response.json();
  }, { bookName: BOOK_NAME, cmid: CMID });

  if (result?.[0]?.error) {
    throw new Error(`Could not rename book activity: ${JSON.stringify(result[0])}`);
  }
}

async function setSelectValue(page, selector, value) {
  if (!value || !(await page.locator(selector).count())) {
    return;
  }

  await page.locator(selector).evaluate((select, nextValue) => {
    select.value = nextValue;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function getActivityVisibleValue(page, cmid) {
  if (!cmid) {
    return "";
  }

  await page.goto(`https://artzi.lms.education.gov.il/course/modedit.php?update=${encodeURIComponent(cmid)}&return=1`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }

  return page.locator("#id_visible").inputValue().catch(() => "");
}

async function updateBookIntro(page) {
  await page.goto(`https://artzi.lms.education.gov.il/course/modedit.php?update=${CMID}&return=1`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }

  await page.locator("#id_introeditor").evaluate((textarea, value) => {
    textarea.value = value;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    textarea.dispatchEvent(new Event("change", { bubbles: true }));
  }, BOOK_INTRO);
  await setSelectValue(page, "#id_visible", BOOK_VISIBLE);
  await page.locator("#id_submitbutton").click();
  await page.waitForLoadState("domcontentloaded", { timeout: 60_000 });
  await page.waitForTimeout(750);
  await updateBookSettings(page);
}

async function moveBookBeforeTeacherGuide(page) {
  if (!CMID || !TEACHER_GUIDE_PAGE_CMID) {
    return { moved: false, reason: "missing-cmid" };
  }

  await page.goto(TOPIC_URL, { waitUntil: "networkidle", timeout: 120_000 }).catch(() => {});
  await page.waitForTimeout(1000);

  const state = await page.evaluate(({ bookCmid, teacherGuidePageCmid, sectionNumber }) => {
    const section =
      document.querySelector(`#section-${CSS.escape(sectionNumber)}`)
      ?? document.querySelector(`li.section[data-sectionid="${sectionNumber}"]`);
    const scope = section ?? document;
    const book = scope.querySelector(`#module-${CSS.escape(bookCmid)}`);
    const teacherGuide = scope.querySelector(`#module-${CSS.escape(teacherGuidePageCmid)}`);
    const moveHref = scope.querySelector(`[data-cmid="${bookCmid}"] a[data-action='moveCm']`)?.href
      ?? document.querySelector(`[data-cmid="${bookCmid}"] a[data-action='moveCm']`)?.href
      ?? "";
    const sesskey = window.M?.cfg?.sesskey ?? "";
    const alreadyBefore = Boolean(
      book
      && teacherGuide
      && (book.compareDocumentPosition(teacherGuide) & Node.DOCUMENT_POSITION_FOLLOWING),
    );

    return {
      foundBook: Boolean(book),
      foundTeacherGuide: Boolean(teacherGuide),
      alreadyBefore,
      moveHref,
      sesskey,
    };
  }, { bookCmid: CMID, teacherGuidePageCmid: TEACHER_GUIDE_PAGE_CMID, sectionNumber: SECTION_NUMBER });

  if (state.alreadyBefore) {
    return { moved: false, reason: "already-before" };
  }

  if (!state.foundTeacherGuide) {
    return { moved: false, reason: "missing-teacher-guide", state };
  }

  const fallbackMoveHref = state.sesskey
    ? `https://artzi.lms.education.gov.il/course/mod.php?sr=${Math.max(Number(SECTION_NUMBER) - 1, 0)}&sesskey=${encodeURIComponent(state.sesskey)}&copy=${encodeURIComponent(CMID)}`
    : "";
  const moveHref = state.moveHref || fallbackMoveHref;
  if (!moveHref) {
    return { moved: false, reason: "missing-move-control", state };
  }

  await page.goto(moveHref, { waitUntil: "networkidle", timeout: 120_000 }).catch(() => {});
  await page.waitForTimeout(1000);
  const moveHere = page.locator(`#section-${SECTION_NUMBER} a.movehere`).first();
  if (!(await moveHere.count())) {
    return { moved: false, reason: "missing-movehere" };
  }

  await moveHere.click();
  await page.waitForLoadState("domcontentloaded", { timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(1000);
  return { moved: true, reason: "moved-before-teacher-guide" };
}

async function addChapter(page, chapter, pagenum) {
  const targetUrl = pagenum > 1 ? `${CHAPTER_EDIT_URL}&pagenum=${pagenum}` : CHAPTER_EDIT_URL;
  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }

  await page.locator("#id_title").fill(chapter.title, { timeout: 60_000 });
  await page.locator("textarea[name='content_editor[text]']").evaluate((textarea, html) => {
    textarea.value = html;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    textarea.dispatchEvent(new Event("change", { bubbles: true }));
  }, chapter.content);
  await page.locator("#id_submitbutton").click();
  await page.waitForLoadState("domcontentloaded", { timeout: 60_000 });
  await page.waitForTimeout(1000);
}

async function updateChapter(page, chapterId, chapter) {
  await page.goto(`${CHAPTER_EDIT_URL}&id=${encodeURIComponent(chapterId)}`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  if (isSsoOrLoginUrl(page.url())) {
    throw new Error(`Moodle session is not authenticated: ${page.url()}`);
  }

  await page.locator("#id_title").fill(chapter.title, { timeout: 60_000 });
  await page.locator("textarea[name='content_editor[text]']").evaluate((textarea, html) => {
    textarea.value = html;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    textarea.dispatchEvent(new Event("change", { bubbles: true }));
  }, chapter.content);
  await page.locator("#id_submitbutton").click();
  await page.waitForLoadState("domcontentloaded", { timeout: 60_000 });
  await page.waitForTimeout(1000);
}

async function main() {
  ensureDirectory(OUTPUT_DIR);
  const report = {
    startedAt: new Date().toISOString(),
    apiBase: API_BASE,
    topicUrl: TOPIC_URL,
    cmid: CMID,
    bookUrl: BOOK_VIEW_URL,
    targetConfigPath: TARGET_CONFIG_PATH || null,
    workTitle: WORK_TITLE,
    unitId: UNIT_ID,
    sectionNumber: SECTION_NUMBER,
    bookName: BOOK_NAME,
    chapters: [],
  };

  if (GENERATE_ONLY) {
    const answerChapters = [];
    for (const lesson of LESSONS) {
      answerChapters.push(await buildAnswersChapter(lesson));
    }
    answerChapters.forEach((chapter) => {
      writeText(path.join(OUTPUT_DIR, "chapters", `${sanitizeFileSegment(chapter.title)}.html`), chapter.content);
      report.chapters.push({
        title: chapter.title,
        status: "generated-only",
        chapterId: null,
        questionCount: chapter.questionCount ?? null,
      });
    });
    report.generatedOnly = true;
    report.endedAt = new Date().toISOString();
    writeJson(path.join(OUTPUT_DIR, "create-book-report.json"), report);
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const browser = await chromium.launch({ headless: true });
  try {
    const guideChapter = await buildTeacherGuideChapter(browser);
    const answerChapters = [];
    for (const lesson of LESSONS) {
      answerChapters.push(await buildAnswersChapter(lesson));
    }
    const chapters = [guideChapter, ...answerChapters];
    chapters.forEach((chapter) => {
      writeText(path.join(OUTPUT_DIR, "chapters", `${sanitizeFileSegment(chapter.title)}.html`), chapter.content);
    });

    const context = await browser.newContext({ storageState: STORAGE_STATE_PATH });
    const page = await context.newPage();

    if (!BOOK_VISIBLE) {
      BOOK_VISIBLE = await getActivityVisibleValue(page, TEACHER_GUIDE_PAGE_CMID) || "1";
    }
    report.visible = BOOK_VISIBLE;

    report.bookActivityStatus = await ensureBookActivity(page);
    report.cmid = CMID;
    report.bookUrl = BOOK_VIEW_URL;
    writeJson(path.join(OUTPUT_DIR, "create-book-report.json"), report);

    await updateBookSettings(page);
    await updateBookIntro(page);
    let existingChapters = await collectExistingChapters(page);
    let titles = existingChapters.map((chapter) => chapter.title);

    for (const chapter of chapters) {
      const existingChapter = existingChapters.find((candidate) => candidate.title === chapter.title);
      const exists = Boolean(existingChapter);
      const item = {
        title: chapter.title,
        status: exists ? (REFRESH_EXISTING_CHAPTERS ? "updated-existing" : "skipped-existing") : "created",
        chapterId: existingChapter?.id ?? null,
        questionCount: chapter.questionCount ?? null,
      };
      report.chapters.push(item);

      if (exists && REFRESH_EXISTING_CHAPTERS) {
        await updateChapter(page, existingChapter.id, chapter);
        existingChapters = await collectExistingChapters(page);
        titles = existingChapters.map((candidate) => candidate.title);
      } else if (!exists) {
        await addChapter(page, chapter, titles.length + 1);
        titles.push(normalizeChapterTitle(chapter.title));
      }

      writeJson(path.join(OUTPUT_DIR, "create-book-report.json"), report);
    }

    report.placement = await moveBookBeforeTeacherGuide(page);
    await page.goto(BOOK_VIEW_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
    report.finalUrl = page.url();
    report.finalChapterTitles = await existingChapterTitles(page);
    report.endedAt = new Date().toISOString();
    writeText(path.join(OUTPUT_DIR, "book-final-view.html"), await page.content());
    await context.close();
  } finally {
    await browser.close();
  }

  writeJson(path.join(OUTPUT_DIR, "create-book-report.json"), report);
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error("create-yeshena-teacher-guide-book failed:");
  console.error(error);
  process.exitCode = 1;
});
