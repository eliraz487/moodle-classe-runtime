// CreateModuleXml.ts
import { JSDOM } from "jsdom";
import {
  htmlToText,
  removeImagesFromHtml,
  removeSpecificTagsKeepContent,
} from "../class-e-shared/htmlUtils";
import type { HtmlMatchPair as Pair } from "../class-e-shared/questionDataTypes";
import type { RenderedItem } from "../class-e-to-html/renderPayloadToHtml";
import { createAmericanQuestion } from "./americanQuestion";
import { createDdmarkerQuestion } from "./ddmarker";
import { createDescriptionQuestion } from "./description";
import { createEssayQuestion } from "./essay";
import { createGapfillQuestionFromInlineText } from "./gapfill";
import { createMatchingQuestion, isOrderingMatchingPairs } from "./matching";
import { createModuleXml, type BuildQuizOptions, type QuizItem } from "./quiz";
import {
  buildWordSelectIntroductionHtml,
  createWordSelectQuestion,
  formatTextMarkQuestion,
  wrapWordSelectPromptForMoodle,
} from "./wordselect";
import sizeOf from "image-size";
/**
 * פונקציית עזר להמרת URL ל-Base64.
 * חיונית עבור Moodle XML כדי שהתמונה תוטמע בתוך הקובץ.
 */

type RenderedItemType = RenderedItem["type"];
type AmericanRenderedItem = Extract<RenderedItem, { type: "americanQuestion" }>;
type SurveyItemType =
  | "studentLikeDislike"
  | "studentSekerQuestion"
  | "studentSekerSlider";
type SurveyRenderedItem = Extract<RenderedItem, { type: SurveyItemType }>;
type ObjectPlacementRenderedItem = Extract<
  RenderedItem,
  { type: "objectPlacement" }
>;
type EssayRenderedItem = Extract<
  RenderedItem,
  {
    type:
      | "markerQuestion"
      | "studentOpenQuestion"
      | "cloudTag"
      | "tricider"
      | "sharedTable"
      | "stickyNotes";
  }
>;
type MatchingRenderedItem = Extract<
  RenderedItem,
  { type: "groupMatchQuestion" | "studentItemMatchQuestion" }
>;
type TextSelectionRenderedItem = Extract<
  RenderedItem,
  { type: "textSelection_27" }
>;
type WordBankRenderedItem = Extract<RenderedItem, { type: "wordBankWidget" }>;

type QuestionBuildContext<T extends RenderedItem = RenderedItem> = {
  item: T;
  index: number;
  idBase: string;
  contentHtml: string;
  finalHtml: string;
  title: string;
  containerOptions: QuestionContainerOptions;
};

type QuestionBuilder = (
  context: QuestionBuildContext,
) => Promise<QuizItem> | QuizItem;

export type QuestionContainerVariant = "default" | "safrut5781";

export type QuestionContainerOptions = {
  variant?: QuestionContainerVariant;
  hideQuestionNumber?: boolean;
};

export type CreateQuizItemOptions = {
  questionContainerVariant?: QuestionContainerVariant;
  hideQuestionNumber?: boolean;
};

const CLASSE_EXTERNAL_ACTIVITY_ATTRIBUTE = "data-classe-external-activity";
const ASSISTANT_FONT_LINK =
  '<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">';
const DEFAULT_TEXT_FONT_FAMILY = "'Assistant', 'Segoe UI', Arial, sans-serif";
const DEFAULT_TEXT_FONT_SIZE = "1.125rem";
const DEFAULT_TEXT_TYPOGRAPHY = `font-family: ${DEFAULT_TEXT_FONT_FAMILY}; font-size: ${DEFAULT_TEXT_FONT_SIZE}; line-height: 1.7;`;

const ICON_URLS = {
  open: "https://lomdot.education.gov.il/sulamot/tenlamilim/pencil.png",
  cloze: "https://lomdot.education.gov.il/sulamot/tenlamilim/cloze.png",
  mark: "https://lomdot.education.gov.il/sulamot/tenlamilim/mark.png",
  survey: "https://lomdot.education.gov.il/sulamot/tenlamilim/survey.png",
  lyrics: "https://lomdot.education.gov.il/sulamot/tenlamilim/book.png",
  match: "https://lomdot.education.gov.il/sulamot/tenlamilim/match.png",
  order: "https://lomdot.education.gov.il/sulamot/tenlamilim/order.png",
  american:
    "https://lomdot.education.gov.il/sulamot/tenlamilim/questionmark.png",
  video: "https://lomdot.education.gov.il/sulamot/tenlamilim/video.png",
} as const;

const ICON_BY_ITEM_TYPE: Record<RenderedItem["type"], string> = {
  americanQuestion: ICON_URLS.american,
  cloudTag: ICON_URLS.open,
  groupMatchQuestion: ICON_URLS.match,
  markerQuestion: ICON_URLS.mark,
  objectPlacement: ICON_URLS.match,
  sharedTable: ICON_URLS.open,
  splitScreen: ICON_URLS.lyrics,
  stickyNotes: ICON_URLS.open,
  studentItemMatchQuestion: ICON_URLS.match,
  studentLikeDislike: ICON_URLS.survey,
  studentOpenQuestion: ICON_URLS.open,
  studentSekerSlider: ICON_URLS.open,
  studentSekerQuestion: ICON_URLS.survey,
  textParagraph1Question: ICON_URLS.lyrics,
  textSelection_27: ICON_URLS.mark,
  tricider: ICON_URLS.open,
  urlLinkQuestion: ICON_URLS.lyrics,
  videoQuestion: ICON_URLS.video,
  wordBankWidget: ICON_URLS.cloze,
};

/**
 * Wraps question content with the shared visual container used in the XML export.
 * @param item Rendered item whose type determines the icon and styling.
 * @param questionNumber Visible running index shown before the question.
 * @param contentHtml HTML content that should appear inside the container body.
 * @returns The final container HTML string.
 */
export function buildQuestionContainerHtml(
  item: RenderedItem,
  questionNumber: number,
  contentHtml = item.normalHtml,
  iconSrcOverride?: string,
  options: QuestionContainerOptions = {},
): string {
  const iconSrc = iconSrcOverride ?? ICON_BY_ITEM_TYPE[item.type] ?? ICON_URLS.open;
  if (options.variant === "safrut5781") {
    return buildSafrut5781QuestionContainerHtml(
      questionNumber,
      contentHtml,
      iconSrc,
      options,
    );
  }

  return `${ASSISTANT_FONT_LINK}
<div dir="rtl"
  style="width: 85%; margin: 15px 0 40px auto; ${DEFAULT_TEXT_TYPOGRAPHY} text-align: right; overflow: visible;">
  <!-- אייקון סימן שאלה - מוצמד לימין ללא מרווח צדדי -->
  <div
    style="display: block; margin-bottom: -28px; margin-right: 15px; position: relative; z-index: 10;">
    <div
      style="width: 54px; height: 54px; background-color: #ffffff; border-radius: 50%; box-shadow: 0 4px 10px rgba(0,0,0,0.15); border: 1px solid #f0f0f0; display: flex; align-items: center; justify-content: center; text-align: center;">
   <img class="img-fluid"
        style="width: 30px; height: 30px; display: inline-block; vertical-align: middle;"
        src="${iconSrc}"
        alt="Question Icon"></div>
  </div>

  <div
    style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #d1d5db 0%, #f3f4f6 100%); margin-right: 0;">
    <div
      style="font-size: ${DEFAULT_TEXT_FONT_SIZE}; color: #374151; margin: 0; line-height: 1.7; font-weight: 400;background-color: #f8f9fa; padding: 40px 25px 25px 25px; border-radius: 18px; box-sizing: border-box;">
      <!-- טקסט השאלה עם מספור -->
      <div
        style="font-size: ${DEFAULT_TEXT_FONT_SIZE}; color: #374151; margin: 0; line-height: 1.7; font-weight: 400; display: flex; align-items: flex-start; gap: 6px;">
               <strong
          style="color: #111827; font-size: 1.1em; margin-left: 5px; line-height: 1.7; flex: 0 0 auto;">${questionNumber}.</strong>
        <div style="flex: 1; min-width: 0;">${normalizeHtmlTypography(normalizeInstructionHtml(contentHtml))}</div>
      </div>
    </div>
  </div>
</div>`;
}

function buildSafrut5781QuestionContainerHtml(
  questionNumber: number,
  contentHtml: string,
  iconSrc: string,
  options: QuestionContainerOptions = {},
): string {
  const bodyHtml = normalizeQuestionContainerBodyHtml(contentHtml);
  const questionNumberHtml = options.hideQuestionNumber
    ? "<br>"
    : `${questionNumber}.`;

  return `<div dir="rtl"
  style="width: 85%; margin: 15px 0 40px auto; font-family: 'Assistant', Arial, sans-serif; text-align: right; overflow: visible;">
  <!-- אייקון סימן שאלה - מוצמד לימין ללא מרווח צדדי -->
  <div
    style="display: block; margin-bottom: -28px; margin-right: 15px; position: relative; z-index: 10;">
    <div
      style="width: 54px; height: 54px; background-color: #ffffff; border-radius: 50%; box-shadow: 0 4px 10px rgba(0,0,0,0.15); border: 1px solid #f0f0f0; display: flex; align-items: center; justify-content: center; text-align: center;">
   <img class="img-fluid"
        style="width: 30px; height: 30px; display: inline-block; vertical-align: middle;"
        src="${iconSrc}"
        alt="Question Icon"></div>
  </div>

  <div
    style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #d1d5db 0%, #f3f4f6 100%); margin-right: 0;">
    <div
      style="font-size: ${DEFAULT_TEXT_FONT_SIZE}; color: #374151; margin: 0; line-height: 1.7; font-weight: 400;background-color: #f8f9fa; padding: 40px 25px 25px 25px; border-radius: 18px; box-sizing: border-box;">
      <!-- טקסט השאלה עם מספור -->
      <div dir="rtl"
        style="display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 6px; align-items: start; width: 100%; margin: 0; padding: 0; background: transparent;">
        <strong
          style="color: #111827; font-size: 1.1em; margin: 0; line-height: 1.7; padding: 0; font-family: ${DEFAULT_TEXT_FONT_FAMILY}; white-space: nowrap;">${questionNumberHtml}</strong>
        <div
          style="min-width: 0; text-align: right; padding: 0; margin: 0; background: transparent; font-size: ${DEFAULT_TEXT_FONT_SIZE}; color: #374151; line-height: 1.7; font-weight: 400; font-family: ${DEFAULT_TEXT_FONT_FAMILY};">
          ${bodyHtml}
        </div>
      </div>
    </div>
  </div>
</div>`;
}

function normalizeQuestionContainerBodyHtml(html: string): string {
  const normalized = normalizeInstructionHtml(html);
  const dom = new JSDOM(`<body>${normalized}</body>`);
  const { document } = dom.window;
  const { body } = document;

  body
    .querySelectorAll("link[href*='fonts.googleapis.com'][href*='Assistant']")
    .forEach((node) => node.parentNode?.removeChild(node));

  body.querySelectorAll("[data-classe-default-typography]").forEach((wrapper) => {
    const parent = wrapper.parentNode;
    if (!parent) {
      return;
    }

    while (wrapper.firstChild) {
      parent.insertBefore(wrapper.firstChild, wrapper);
    }
    parent.removeChild(wrapper);
  });

  const hasElementContent = Array.from(body.children).some(
    (element) => !["SCRIPT", "STYLE"].includes(element.tagName.toUpperCase()),
  );
  if (!hasElementContent && body.textContent?.trim()) {
    const paragraph = document.createElement("p");
    paragraph.textContent = body.textContent.trim();
    body.textContent = "";
    body.appendChild(paragraph);
  }

  const paragraphStyle = `font-size: ${DEFAULT_TEXT_FONT_SIZE}; font-family: ${DEFAULT_TEXT_FONT_FAMILY}; margin: 0 0 0.65rem 0; line-height: 1.7;`;
  const paragraphs = Array.from(body.querySelectorAll("p"));
  paragraphs.forEach((paragraph, index) => {
    const isFirst = index === 0;
    const isLast = index === paragraphs.length - 1;
    paragraph.setAttribute(
      "style",
      `${paragraphStyle}${isFirst ? " margin-top: 0; padding-top: 0;" : ""}${isLast ? " margin-bottom: 0;" : ""}`,
    );
  });

  return body.innerHTML.trim();
}

function hasVisibleText(html: string): boolean {
  return extractTextFromHtml(html).length > 0;
}

function nodeToHtml(node: ChildNode): string {
  if (node.nodeType === node.TEXT_NODE) {
    return node.textContent ?? "";
  }

  return "outerHTML" in node ? String(node.outerHTML ?? "") : "";
}

function splitSafrut5781MarkerTemplateHtml(templateHtml: string): {
  instructionHtml: string;
  markerHtml: string;
} {
  const dom = new JSDOM(
    `<body><div id="__marker_template__">${String(templateHtml ?? "")}</div></body>`,
  );
  const root = dom.window.document.getElementById("__marker_template__");
  if (!root) {
    return { instructionHtml: "", markerHtml: templateHtml };
  }

  const instructionParts: string[] = [];
  const markerParts: string[] = [];
  let reachedMarkerText = false;

  Array.from(root.childNodes).forEach((node) => {
    const text = normalizeComparableText(node.textContent ?? "");
    const element = node.nodeType === node.ELEMENT_NODE ? (node as Element) : null;
    const className = element?.getAttribute("class") ?? "";
    const looksLikeInstructionClass = /\bformatHeader6\b|instruction|question/i.test(
      className,
    );
    const looksLikeMarkedTextClass = /\bformatHeader7\b|marker|lyrics|poem/i.test(
      className,
    );
    const looksLikeInstructionText =
      text.length > 0 &&
      text.length <= 260 &&
      /סמנו|לפניכם|בחרו|מצאו|הדגישו|קראו|עיינו/u.test(text);

    if (!reachedMarkerText && !text) {
      return;
    }

    if (
      !reachedMarkerText &&
      (looksLikeInstructionClass ||
        (!looksLikeMarkedTextClass &&
          instructionParts.length < 3 &&
          looksLikeInstructionText))
    ) {
      instructionParts.push(nodeToHtml(node));
      return;
    }

    reachedMarkerText = true;
    markerParts.push(nodeToHtml(node));
  });

  const markerHtml = markerParts.join("\n").trim();
  if (!markerHtml) {
    return { instructionHtml: "", markerHtml: root.innerHTML.trim() };
  }

  return {
    instructionHtml: instructionParts.join("\n").trim(),
    markerHtml,
  };
}

function wrapSafrut5781MarkerContentBox(markerHtml: string): string {
  const bodyHtml = normalizeQuestionContainerBodyHtml(markerHtml);
  if (!hasVisibleText(bodyHtml)) {
    return "";
  }

  return `<div dir="rtl"
  style="direction: rtl; text-align: right; width: 85%; max-width: 800px; position: relative; box-sizing: border-box; overflow: visible; margin: 15px 0 18px auto; font-family: ${DEFAULT_TEXT_FONT_FAMILY};">
  <div
    style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #d1d5db 0%, #f3f4f6 100%);">
    <div
      style="font-family: ${DEFAULT_TEXT_FONT_FAMILY}; font-size: ${DEFAULT_TEXT_FONT_SIZE}; line-height: 1.7; color: #374151; font-weight: 400; background-color: #f8f9fa; padding: 25px; border-radius: 18px; box-sizing: border-box;">
      ${bodyHtml}
    </div>
  </div>
</div>`;
}

function buildSafrut5781MarkerQuestionHtml(
  context: QuestionBuildContext<EssayRenderedItem>,
  markerTemplateHtml: string,
): string | null {
  if (context.item.type !== "markerQuestion" || !hasVisibleText(markerTemplateHtml)) {
    return null;
  }

  const splitTemplate = splitSafrut5781MarkerTemplateHtml(markerTemplateHtml);
  const existingInstructionHtml = hasVisibleText(context.contentHtml)
    ? context.contentHtml
    : "";
  const instructionHtml =
    existingInstructionHtml || splitTemplate.instructionHtml || markerTemplateHtml;
  const markerHtml =
    splitTemplate.markerHtml && splitTemplate.markerHtml !== instructionHtml
      ? splitTemplate.markerHtml
      : "";

  const parts = [
    buildQuestionContainerHtml(
      context.item,
      context.index,
      instructionHtml,
      undefined,
      context.containerOptions,
    ),
    markerHtml ? wrapSafrut5781MarkerContentBox(markerHtml) : "",
  ].filter(Boolean);

  return parts.length ? parts.join("\n") : null;
}

export function normalizeHtmlTypography(html: string): string {
  const dom = new JSDOM(`<body><div id="__classe_typography_root__">${String(html ?? "")}</div></body>`);
  const { document } = dom.window;
  const root = document.getElementById("__classe_typography_root__");
  if (!root) {
    return "";
  }

  root
    .querySelectorAll("link[href*='fonts.googleapis.com'][href*='Assistant']")
    .forEach((node) => node.parentNode?.removeChild(node));

  Array.from(root.querySelectorAll("[style]")).forEach((el) => {
    const currentStyle = el.getAttribute("style") || "";
    const cleanedStyle = currentStyle
      .replace(/font-size\s*:\s*[^;]+;?/gi, "")
      .replace(/font-family\s*:\s*[^;]+;?/gi, "")
      .replace(/;;+/g, ";")
      .replace(/^\s*;\s*|\s*;\s*$/g, "")
      .trim();

    if (cleanedStyle) {
      el.setAttribute("style", cleanedStyle);
    } else {
      el.removeAttribute("style");
    }
  });

  root.querySelectorAll("font").forEach((font) => {
    font.removeAttribute("face");
    font.removeAttribute("size");
  });

  return `${ASSISTANT_FONT_LINK}
<div dir="rtl" data-classe-default-typography="1" style="${DEFAULT_TEXT_TYPOGRAPHY}">
${root.innerHTML}
</div>`;
}

/**
 * Appends inline CSS to an existing style attribute while keeping valid semicolon separation.
 * @param existingStyle Current inline style value from the element.
 * @param styleToAppend Extra CSS declarations that should be appended.
 * @returns The merged inline-style string.
 */
function appendInlineStyle(
  existingStyle: string | null,
  styleToAppend: string,
): string {
  const normalized = (existingStyle ?? "").trim();
  if (!normalized) {
    return styleToAppend;
  }

  const needsSemicolon = normalized.endsWith(";") ? "" : ";";
  return `${normalized}${needsSemicolon} ${styleToAppend}`;
}

/**
 * Normalizes instruction HTML before it is embedded in the question container.
 * @param html Raw instruction HTML from the renderer.
 * @returns Sanitized instruction HTML with flattened structure and normalized lists.
 */
function normalizeInstructionHtml(html: string): string {
  const flattened = removeImagesFromHtml(
    removeSpecificTagsKeepContent(html, ["div"]),
  );
  return normalizeListStyling(flattened);
}

/**
 * Normalizes answer HTML so list-based answers render consistently in Moodle.
 * @param html Raw answer HTML.
 * @returns Answer HTML with normalized list styling.
 */
function normalizeAnswerHtml(html: string): string {
  return normalizeListStyling(html);
}

/**
 * Removes browser-default list styling from HTML lists by injecting inline CSS.
 * @param html HTML fragment that may contain `ul`, `ol` or `li` elements.
 * @returns HTML with list elements normalized for export.
 */
function normalizeListStyling(html: string): string {
  const dom = new JSDOM(`<body>${html}</body>`);
  const document = dom.window.document;

  document.querySelectorAll("ul, ol").forEach((list) => {
    list.setAttribute(
      "style",
      appendInlineStyle(
        list.getAttribute("style"),
        "list-style: none; margin: 0; padding: 0;",
      ),
    );
  });

  document.querySelectorAll("li").forEach((item) => {
    item.setAttribute(
      "style",
      appendInlineStyle(
        item.getAttribute("style"),
        "list-style: none; margin: 0 0 8px 0; padding: 0;",
      ),
    );
  });

  return document.body.innerHTML;
}

/**
 * Collapses whitespace so two text fragments can be compared reliably.
 * @param value Raw string value to normalize.
 * @returns The normalized comparable string.
 */
function normalizeComparableText(value: string): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extracts plain comparable text from an HTML fragment.
 * @param html HTML fragment whose text content should be compared.
 * @returns The normalized text content of the fragment.
 */
function extractTextFromHtml(html: string): string {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  return normalizeComparableText(dom.window.document.body.textContent ?? "");
}

/**
 * Tokenizes text into comparable lowercase terms for overlap-based similarity checks.
 * @param value Raw text that should be tokenized.
 * @returns Filtered token list used for duplicate-instruction detection.
 */
function tokenizeComparableText(value: string): string[] {
  const cleaned = normalizeComparableText(value)
    .toLowerCase()
    .replace(/[^a-z0-9\u0590-\u05ff\s]/g, " ");
  return cleaned
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
}

/**
 * Heuristically checks whether a block duplicates the question instruction.
 * @param blockText Text extracted from a leading HTML block inside the question.
 * @param instructionText Text extracted from the canonical instruction HTML.
 * @returns `true` when the block is likely just a repeated instruction.
 */
function isLikelyDuplicateInstructionBlock(
  blockText: string,
  instructionText: string,
): boolean {
  const block = normalizeComparableText(blockText);
  const instruction = normalizeComparableText(instructionText);
  if (!block || !instruction) {
    return false;
  }

  if (instruction.includes(block) || block.includes(instruction)) {
    return true;
  }

  const blockTokens = tokenizeComparableText(block);
  const instructionTokens = new Set(tokenizeComparableText(instruction));
  if (blockTokens.length < 3 || instructionTokens.size < 3) {
    return false;
  }

  let common = 0;
  for (const token of blockTokens) {
    if (instructionTokens.has(token)) {
      common += 1;
    }
  }

  const overlap = common / blockTokens.length;
  return common >= 3 && overlap >= 0.72;
}

/**
 * Removes duplicated instruction blocks from the beginning of generated wordselect HTML.
 * @param questionHtml Generated question HTML that may start with repeated instructions.
 * @param instructionHtml Original instruction HTML used as the reference text.
 * @returns Question HTML with duplicated leading instruction blocks removed.
 */
function stripLeadingInstructionFromQuestionHtml(
  questionHtml: string,
  instructionHtml: string,
): string {
  const instructionText = extractTextFromHtml(instructionHtml);
  if (!instructionText || instructionText.length < 24) {
    return questionHtml;
  }

  const dom = new JSDOM(
    `<body><div id="__ws_root__">${String(questionHtml ?? "")}</div></body>`,
  );
  const document = dom.window.document;
  const NodeRef = dom.window.Node;
  const root = document.getElementById("__ws_root__");
  if (!root) {
    return questionHtml;
  }

  let container: Element = root;
  for (let depth = 0; depth < 3; depth += 1) {
    const elementChildren = Array.from(container.children);
    const textNodes = Array.from(container.childNodes).filter(
      (node) =>
        node.nodeType === NodeRef.TEXT_NODE &&
        normalizeComparableText(node.textContent ?? "") !== "",
    );
    if (elementChildren.length === 1 && textNodes.length === 0) {
      container = elementChildren[0];
      continue;
    }
    break;
  }

  let removed = 0;
  const MAX_LEADING_DUPLICATES = 6;

  for (const node of Array.from(container.childNodes)) {
    if (removed >= MAX_LEADING_DUPLICATES) {
      break;
    }

    if (node.nodeType === NodeRef.TEXT_NODE) {
      const text = normalizeComparableText(node.textContent ?? "");
      if (!text) {
        node.parentNode?.removeChild(node);
        continue;
      }
      break;
    }

    if (node.nodeType !== NodeRef.ELEMENT_NODE) {
      break;
    }

    const text = normalizeComparableText(node.textContent ?? "");
    if (!text) {
      node.parentNode?.removeChild(node);
      continue;
    }

    const isDuplicateInstructionBlock =
      text.length >= 12 &&
      isLikelyDuplicateInstructionBlock(text, instructionText);
    if (!isDuplicateInstructionBlock) {
      break;
    }

    node.parentNode?.removeChild(node);
    removed += 1;
  }

  return root.innerHTML;
}

/**
 * Wraps standalone question content in the same styled instruction box used across the export.
 * @param questionHtml Inner HTML that should be displayed inside the box.
 * @returns Styled wrapper HTML for the provided content.
 */
function wrapQuestionContentAsInstructionBox(
  questionHtml: string,
  options: QuestionContainerOptions = {},
): string {
  if (options.variant === "safrut5781") {
    return `<div dir="rtl"
  style="width: 85%; margin: 15px 0 40px auto; font-family: 'Assistant', Arial, sans-serif; text-align: right; overflow: visible;">
  <div
    style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #d1d5db 0%, #f3f4f6 100%); margin-right: 0;">
    <div
      style="font-size: ${DEFAULT_TEXT_FONT_SIZE}; color: #374151; margin: 0; line-height: 1.7; font-weight: 400;background-color: #f8f9fa; padding: 25px; border-radius: 18px; box-sizing: border-box;">
      ${normalizeQuestionContainerBodyHtml(questionHtml)}
    </div>
  </div>
</div>`;
  }

  return `${ASSISTANT_FONT_LINK}
<div dir="rtl"
  style="width: 85%; margin: 15px 0 40px auto; ${DEFAULT_TEXT_TYPOGRAPHY} text-align: right; overflow: visible;">
  <div
    style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #d1d5db 0%, #f3f4f6 100%); margin-right: 0;">
    <div
      style="font-size: ${DEFAULT_TEXT_FONT_SIZE}; color: #374151; margin: 0; line-height: 1.7; font-weight: 400;background-color: #f8f9fa; padding: 25px; border-radius: 18px; box-sizing: border-box;">
      ${normalizeHtmlTypography(questionHtml)}
    </div>
  </div>
</div>`;
}

/**
 * Downloads an image and returns its base64 data together with its measured dimensions.
 * @param url Absolute image URL to fetch.
 * @returns Base64 content plus width and height, or `null` when fetching fails.
 */
const getImageData = async (url: string) => {
  if (!url || !url.startsWith("http")) return null;

  try {
    const response = await fetch(url);
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const dimensions = sizeOf(buffer); // מחלץ width ו-height מה-buffer

    return {
      base64: buffer.toString("base64"),
      width: dimensions.width || 0,
      height: dimensions.height || 0,
    };
  } catch (error) {
    console.error(`Error fetching image: ${url}`, error);
    return null;
  }
};

/**
 * Downloads a remote image and returns only its base64 payload.
 * @param url Absolute image URL to fetch.
 * @returns Base64 string for remote URLs, the original value for non-HTTP input, or an empty string on failure.
 */
const fetchAsBase64 = async (url: string): Promise<string> => {
  if (!url || !url.startsWith("http")) return url;

  try {
    const response = await fetch(url);
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    // מחזירים רק את ה-Base64 הנקי
    return buffer.toString("base64");
  } catch (error) {
    console.error(`Error converting image to Base64 (${url}):`, error);
    return "";
  }
};

/**
 * Builds the common context object passed into all question builders.
 * @param item Rendered item that should become a quiz question.
 * @param index Visible question number in the exported module.
 * @returns Builder context with identifiers and normalized container HTML.
 */
function buildQuestionContext<T extends RenderedItem>(
  item: T,
  index: number,
  contentHtml = item.normalHtml,
  title = item.title,
  options: CreateQuizItemOptions = {},
): QuestionBuildContext<T> {
  const containerOptions: QuestionContainerOptions = {
    variant: options.questionContainerVariant,
    hideQuestionNumber: options.hideQuestionNumber,
  };

  return {
    item,
    index,
    idBase: String(item.id),
    contentHtml,
    finalHtml: buildQuestionContainerHtml(
      item,
      index,
      contentHtml,
      undefined,
      containerOptions,
    ),
    title,
    containerOptions,
  };
}

/**
 * Normalizes answer HTML for multichoice-style questions.
 * @param answers Raw answer records coming from the renderer.
 * @returns Answer records with normalized HTML content.
 */
function buildNormalizedAnswers(
  answers: Array<{ html: string; fraction: number }>,
): Array<{ html: string; fraction: number }> {
  return answers.map((answer) => ({
    html: normalizeAnswerHtml(answer.html),
    fraction: answer.fraction,
  }));
}

/**
 * Builds an essay quiz item while reusing shared defaults from the rendered context.
 * @param context Builder context for an essay-compatible rendered item.
 * @param defaultResponseLines Default number of response lines when the item does not define one.
 * @returns A configured essay `QuizItem`.
 */
function buildEssayQuizItem(
  context: QuestionBuildContext<EssayRenderedItem>,
  defaultResponseLines: number,
): QuizItem {
  let responsetemplate =
    "responsetemplate" in context.item
      ? context.item.responsetemplate
      : undefined;
  let finalHtml = context.finalHtml;
  if (
    context.containerOptions.variant === "safrut5781" &&
    context.item.type === "markerQuestion" &&
    responsetemplate
  ) {
    finalHtml =
      buildSafrut5781MarkerQuestionHtml(context, responsetemplate) ?? finalHtml;
    responsetemplate = "";
  }
  const responsefieldlines =
    "responsefieldlines" in context.item
      ? context.item.responsefieldlines
      : defaultResponseLines;

  return createEssayQuestion(
    `w_essay_${context.idBase}`,
    context.title,
    finalHtml,
    {
      responsetemplate,
      responsefieldlines,
    },
  );
}

/**
 * Builds a standard multichoice quiz item from an american-question payload.
 * @param context Builder context for an `americanQuestion` rendered item.
 * @returns A multichoice `QuizItem`.
 */
function buildAmericanQuizItem(
  context: QuestionBuildContext<AmericanRenderedItem>,
): QuizItem {
  return createAmericanQuestion(
    `w_mc_${context.idBase}`,
    context.title,
    context.finalHtml,
    buildNormalizedAnswers(context.item.answers),
    {
      single: !context.item.allowMultipleAnswers,
    },
  );
}

/**
 * Builds a single-choice survey-style multichoice item with answer shuffling disabled.
 * @param context Builder context for one of the survey rendered-item types.
 * @returns A multichoice `QuizItem` configured for surveys.
 */
function buildSurveyQuizItem(
  context: QuestionBuildContext<SurveyRenderedItem>,
): QuizItem {
  if (context.item.answers.length < 1) {
    return createDescriptionQuestion(
      `w_desc_${context.idBase}`,
      context.title,
      context.finalHtml,
    );
  }

  if (isSafrut5781AiRouteSurvey(context)) {
    return createAmericanQuestion(
      `w_mc_${context.idBase}`,
      context.title,
      buildSafrut5781AiRouteSurveyHtml(),
      buildNormalizedAnswers(context.item.answers),
      {
        single: true,
        shuffleanswers: false,
      },
    );
  }

  return createAmericanQuestion(
    `w_mc_${context.idBase}`,
    context.title,
    context.finalHtml,
    buildNormalizedAnswers(context.item.answers),
    {
      single: true,
      shuffleanswers: false,
    },
  );
}

function isSafrut5781AiRouteSurvey(
  context: QuestionBuildContext<SurveyRenderedItem>,
): boolean {
  if (context.containerOptions.variant !== "safrut5781") {
    return false;
  }

  const answerText = context.item.answers
    .map((answer) => htmlToText(answer.html))
    .join(" ");
  const text = htmlToText(
    [context.contentHtml, context.item.title, answerText].join(" "),
  );
  const hasAiLanguage =
    /בינה\s+מלאכותית/u.test(text) ||
    /כלי\s+בינה/u.test(text) ||
    /\bAI\b/iu.test(text);
  const hasRouteLanguage =
    /שתי\s+אפשרויות/u.test(text) &&
    /מסלול\s+ראשון/u.test(text) &&
    /מסלול\s+שני/u.test(text);

  return hasAiLanguage && hasRouteLanguage;
}

function buildSafrut5781AiRouteSurveyHtml(): string {
  return `<p></p>
<!-- מיכל חיצוני השומר על פונט, מרווח ויישור לימין -->
<div dir="rtl" style="font-family: 'Assistant', sans-serif; width: 100%; max-width: 850px; margin: 30px auto; padding: 0; text-align: right; box-sizing: border-box; color: #1e293b;">
  <div style="border-bottom: 2px solid #ffcccc; padding-bottom: 12px; margin-bottom: 30px; display: inline-block;">
    <h2 style="font-size: 26px; font-weight: 800; color: #9d174d; margin: 0;">משימת הדהוד: שני מסלולי בחירה</h2>
  </div>

  <p style="font-size: 19px; line-height: 1.7; color: #334155; margin: 0 0 30px 0; text-align: justify;">
    שימו לב, במשימה זו עומדות בפניכם שתי אפשרויות מענה. עליכם לבחור במסלול אחד מתוך השניים ולפעול על פי הנחיותיו:
  </p>

  <div style="display: flex; flex-direction: column; gap: 25px; margin-bottom: 35px;">
    <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-right: 5px solid #475569; border-radius: 6px 16px 16px 6px; padding: 25px 30px; box-shadow: 0 4px 10px rgba(0,0,0,0.02);">
      <h3 style="font-size: 20px; font-weight: 800; color: #475569; margin: 0 0 10px 0; display: flex; align-items: center; gap: 8px;">✍🏼 מסלול ראשון – ללא שימוש בכלי בינה מלאכותית</h3>
      <p style="font-size: 18px; line-height: 1.6; color: #334155; margin: 0;">במידה ואתם בוחרים במסלול הראשון – <strong>אין להשתמש כלל</strong> בכלי בינה מלאכותית במהלך הכתיבה והמענה.</p>
    </div>

    <div style="background-color: #fff1f1; border: 1px solid #ffcccc; border-right: 5px solid #9d174d; border-radius: 6px 16px 16px 6px; padding: 25px 30px; box-shadow: 0 4px 10px rgba(157, 23, 77, 0.02);">
      <h3 style="font-size: 20px; font-weight: 800; color: #9d174d; margin: 0 0 12px 0; display: flex; align-items: center; gap: 8px;">🤖 מסלול שני – באמצעות כלי בינה מלאכותית</h3>
      <p style="font-size: 18px; line-height: 1.6; color: #334155; margin: 0 0 20px 0;">במידה ובחרתם במסלול השני, עליכם לשים לב כי <strong>עיקר הציון במטלה זו ניתן על החלקים שבהם הבעתם את ידיעתכם או את חוות דעתכם האישית</strong> ולכן עליכם לפעול לפי הכללים הבאים:</p>
      <div style="display: flex; flex-direction: column; gap: 15px; margin-bottom: 20px; padding-right: 10px;">
        <div style="display: flex; gap: 12px; align-items: flex-start;"><span style="background-color: #ffd2d2; color: #9d174d; font-weight: 800; border-radius: 4px; padding: 2px 8px; font-size: 15px; flex-shrink: 0; margin-top: 2px;">א</span>
          <p style="font-size: 17.5px; line-height: 1.6; color: #1e293b; margin: 0;"><strong>אין להעתיק את נוסח המטלה כלשונה אל כלי הבינה</strong>, אלא עליכם לבקש בקשה מסוימת בהתאם לתוצר אותו תרצו לקבל, המעידה על הבנתכם את היצירה.</p>
        </div>
        <div style="display: flex; gap: 12px; align-items: flex-start;"><span style="background-color: #ffd2d2; color: #9d174d; font-weight: 800; border-radius: 4px; padding: 2px 8px; font-size: 15px; flex-shrink: 0; margin-top: 2px;">ב</span>
          <p style="font-size: 17.5px; line-height: 1.6; color: #1e293b; margin: 0;"><strong>עליכם לבקש מכלי הבינה המלאכותית לערוך שינוי כלשהו בתוצר הראשוני שקיבלתם</strong> – שינוי שיעיד על הבנתכם את היצירה, ועל מחשבה ביקורתית ויצירתית.</p>
        </div>
      </div>
      <div style="background-color: #ffffff; border: 1px dashed #ffcccc; padding: 15px 20px; border-radius: 8px; font-size: 17px; line-height: 1.5; color: #475569;"><strong>💡 תיעוד התהליך:</strong> עליכם לתעד את תהליך השימוש בכלי הבינה (ניתן לצרף קישור או להעתיק את ההתכתבות כולה).</div>
    </div>
  </div>

  <div style="background-color: #fffbeb; border: 1px solid #fef3c7; border-right: 5px solid #d97706; border-radius: 4px; padding: 20px 25px; margin-bottom: 30px; box-sizing: border-box;">
    <p style="font-size: 17.5px; line-height: 1.6; color: #78350f; margin: 0; text-align: justify; font-weight: bold;">⚠️ שימו לב: אתם מתבקשים לציין באיזו מן הדרכים בחרתם לענות על ההדהוד. כל שימוש שלא על פי הכללים הללו הוא עילה לפסילת המטלה.</p>
  </div>

  <div style="text-align: center; margin-top: 20px;">
    <p style="font-size: 20px; font-weight: 800; color: #9d174d; margin: 0;">בהצלחה!</p>
  </div>
</div>`;
}

/**
 * Builds a matching quiz item from precomputed correct pairs.
 * @param context Builder context for a matching-compatible rendered item.
 * @returns A matching `QuizItem`.
 */
function buildMatchingQuizItem(
  context: QuestionBuildContext<MatchingRenderedItem>,
): QuizItem {
  const promptHtml = isOrderingMatchingPairs(context.item.correctPairs)
    ? buildQuestionContainerHtml(
        context.item,
        context.index,
        context.contentHtml,
        ICON_URLS.order,
        context.containerOptions,
      )
    : context.finalHtml;

  return createMatchingQuestion(
    true,
    `w_match_${context.idBase}`,
    context.title,
    promptHtml,
    context.item.correctPairs,
  );
}

/**
 * Builds a wordselect question and strips repeated instructions from its generated body.
 * @param context Builder context for a text-selection rendered item.
 * @returns A wordselect `QuizItem`.
 */
function buildTextSelectionQuizItem(
  context: QuestionBuildContext<TextSelectionRenderedItem>,
): QuizItem {
  let questionHtml: string;
  let answers: string[];

  try {
    ({ questionHtml, answers } = formatTextMarkQuestion(
      {
        markerText: context.item.markerText,
        tempText: context.item.tempText,
        ansWithId: context.item.ansWithId,
      },
      { delimitchars: "[]" },
    ));
  } catch {
    const fallbackHtml =
      context.finalHtml?.trim()
      || wrapWordSelectPromptForMoodle(
        context.item.normalHtml
          || context.item.markerText
          || context.item.tempText
          || context.contentHtml,
        "marker",
      );

    return createEssayQuestion(
      `w_ws_fallback_${context.idBase}`,
      context.title,
      fallbackHtml,
      {
        defaultgrade: 1,
        responsefieldlines: 8,
      },
    );
  }

  const questionWithoutDuplicateInstruction =
    stripLeadingInstructionFromQuestionHtml(
      questionHtml,
      context.item.normalHtml,
    );

  return createWordSelectQuestion(
    `w_ws_${context.idBase}`,
    context.title,
    wrapWordSelectPromptForMoodle(questionWithoutDuplicateInstruction, "marker"),
    buildWordSelectIntroductionHtml(),
    {
      answers,
      delimitchars: "[]",
      skipValidation: true,
    },
  );
}

/**
 * Builds a gapfill word-bank question by combining the main container with the gap text.
 * @param context Builder context for a word-bank rendered item.
 * @returns A gapfill `QuizItem`.
 */
function buildWordBankQuizItem(
  context: QuestionBuildContext<WordBankRenderedItem>,
): QuizItem {
  const wrappedQuestionHtml = wrapQuestionContentAsInstructionBox(
    context.item.questionTextHtml,
    context.containerOptions,
  );

  return createGapfillQuestionFromInlineText(
    `w_gapfill_${context.idBase}`,
    context.title,
    {
      questionHtml: `${context.finalHtml}\n${wrappedQuestionHtml}`,
      dragitems: context.item.drags,
    },
  );
}

/**
 * Builds a description item for rendered types that should remain non-interactive.
 * @param context Builder context for the current rendered item.
 * @returns A description `QuizItem`.
 */
function buildDescriptionQuizItem(context: QuestionBuildContext): QuizItem {
  return createDescriptionQuestion(
    `w_desc_${context.idBase}`,
    context.title,
    context.finalHtml,
  );
}

function isClasseExternalActivityLinkHtml(html: string): boolean {
  return html.includes(CLASSE_EXTERNAL_ACTIVITY_ATTRIBUTE);
}

function buildExternalActivityDescriptionQuizItem(
  context: QuestionBuildContext,
): QuizItem {
  return createDescriptionQuestion(
    `w_ext_${context.idBase}`,
    context.title,
    context.contentHtml,
  );
}

/**
 * Builds the styled prompt HTML used specifically by object-placement questions.
 * @param item Object-placement rendered item whose dedicated `questionHtml` should be wrapped.
 * @param index Visible question number in the export.
 * @returns Styled prompt HTML for the object-placement question.
 */
function buildObjectPlacementQuestionHtml(
  item: ObjectPlacementRenderedItem,
  index: number,
  containerOptions: QuestionContainerOptions = {},
): string {
  return buildQuestionContainerHtml(
    item,
    index,
    item.questionHtml,
    undefined,
    containerOptions,
  );
}

/**
 * Converts object-placement drags into matching pairs for the special fallback image case.
 * @param item Object-placement rendered item that contains the draggable labels.
 * @returns Pair list used to create a matching question fallback.
 */
function buildObjectPlacementMatchingPairs(
  item: ObjectPlacementRenderedItem,
): Pair[] {
  return item.drags.map((drag, index) => ({
    leftHtml: String(index),
    rightHtml: drag.html,
  }));
}

/**
 * Builds either a ddmarker question or a matching fallback for object-placement items.
 * @param context Builder context for an object-placement rendered item.
 * @returns A promise that resolves to the correct quiz item for the object-placement payload.
 */
async function buildObjectPlacementQuizItem(
  context: QuestionBuildContext<ObjectPlacementRenderedItem>,
): Promise<QuizItem> {
  if (
    context.item.backgroundFileName === "FILE-20230702-1123SUKPDVNAGXE7.jpg"
  ) {
    return createMatchingQuestion(
      true,
      `w_match_${context.idBase}`,
      context.title,
      context.finalHtml,
      buildObjectPlacementMatchingPairs(context.item),
    );
  }

  const imageData = await getImageData(context.item.backgroundBase64);
  const base64Content = await fetchAsBase64(context.item.backgroundBase64);
  const imgW = imageData?.width || 800;
  const imgH = imageData?.height || 600;

  const finalDropZones = context.item.dropZones.map((dropZone) => {
    const xPixel = (dropZone.originalX / 100) * imgW;
    const yPixel = (dropZone.originalY / 100) * imgH;

    return {
      ...dropZone,
      xleft: Math.round(xPixel),
      ytop: Math.round(yPixel),
    };
  });

  return createDdmarkerQuestion(
    `w_ddmarker_${context.idBase}`,
    context.title,
    {
      questionHtml: buildObjectPlacementQuestionHtml(
        context.item,
        context.index,
        context.containerOptions,
      ),
      backgroundBase64: base64Content,
      backgroundFileName: context.item.backgroundFileName,
      dropZones: finalDropZones,
      drags: context.item.drags,
    },
  );
}

function buildInstructionReferenceBySlide(
  items: RenderedItem[],
  forcedDescriptionItemIds: Set<string> = new Set(),
): Map<number, string> {
  const bySlide = new Map<number, string>();

  for (const item of items) {
    if (shouldExportAsQuestion(item, forcedDescriptionItemIds)) {
      continue;
    }

    const html = String(item.normalHtml ?? "").trim();
    if (!html) {
      continue;
    }

    const existing = bySlide.get(item.slide);
    bySlide.set(item.slide, existing ? `${existing}\n${html}` : html);
  }

  return bySlide;
}

function stripSameSlideInstructionDuplicate(
  item: RenderedItem,
  instructionReferenceBySlide: Map<number, string>,
): { contentHtml: string; title: string } {
  const fallback = {
    contentHtml: item.normalHtml,
    title: item.title,
  };

  if (item.area !== 1) {
    return fallback;
  }

  const instructionHtml = instructionReferenceBySlide.get(item.slide);
  if (!instructionHtml) {
    return fallback;
  }

  const strippedContentHtml = stripLeadingInstructionFromQuestionHtml(
    item.normalHtml,
    instructionHtml,
  );
  const strippedTitle = htmlToText(strippedContentHtml);

  if (!strippedTitle) {
    return fallback;
  }

  const existingTitlePrefix =
    item.title.match(/^(Page \d+ - Question \d+ - )/)?.[1] ?? "";

  return {
    contentHtml: strippedContentHtml,
    title: `${existingTitlePrefix}${strippedTitle}`,
  };
}

/**
 * Wraps a type-specific builder so it can be stored in the generic handler map.
 * @param type Rendered item type handled by the builder.
 * @param builder Type-safe builder implementation for that item type.
 * @returns Tuple entry ready to insert into `QUESTION_BUILDERS`.
 */
function defineQuestionBuilder<T extends RenderedItemType>(
  type: T,
  builder: (
    context: QuestionBuildContext<Extract<RenderedItem, { type: T }>>,
  ) => Promise<QuizItem> | QuizItem,
): [RenderedItemType, QuestionBuilder] {
  return [
    type,
    (context) =>
      builder(
        context as QuestionBuildContext<Extract<RenderedItem, { type: T }>>,
      ),
  ];
}

const QUESTION_BUILDERS = new Map<RenderedItemType, QuestionBuilder>([
  defineQuestionBuilder("americanQuestion", buildAmericanQuizItem),
  defineQuestionBuilder("studentLikeDislike", buildSurveyQuizItem),
  defineQuestionBuilder("studentSekerQuestion", buildSurveyQuizItem),
  defineQuestionBuilder("studentSekerSlider", buildSurveyQuizItem),
  defineQuestionBuilder("objectPlacement", buildObjectPlacementQuizItem),
  defineQuestionBuilder("markerQuestion", (context) =>
    buildEssayQuizItem(context, 5),
  ),
  defineQuestionBuilder("studentOpenQuestion", (context) =>
    buildEssayQuizItem(context, 5),
  ),
  defineQuestionBuilder("cloudTag", (context) =>
    buildEssayQuizItem(context, 15),
  ),
  defineQuestionBuilder("tricider", (context) =>
    buildEssayQuizItem(context, 15),
  ),
  defineQuestionBuilder("sharedTable", (context) =>
    buildEssayQuizItem(context, 15),
  ),
  defineQuestionBuilder("stickyNotes", (context) =>
    buildEssayQuizItem(context, 15),
  ),
  defineQuestionBuilder("textSelection_27", buildTextSelectionQuizItem),
  defineQuestionBuilder("groupMatchQuestion", buildMatchingQuizItem),
  defineQuestionBuilder("studentItemMatchQuestion", buildMatchingQuizItem),
  defineQuestionBuilder("wordBankWidget", buildWordBankQuizItem),
]);

const ZERO_GRADE_ITEM_TYPES = new Set<RenderedItemType>([
  "cloudTag",
  "sharedTable",
  "stickyNotes",
  "studentOpenQuestion",
  "tricider",
]);

function shouldExportAsQuestion(
  item: RenderedItem,
  _forcedDescriptionItemIds: Set<string> = new Set(),
): boolean {
  if (item.area === 1) {
    return true;
  }

  return item.type === "stickyNotes";
}

/**
 * Dispatches a rendered item to the correct builder according to its type.
 * @param item Rendered item that should be converted into a quiz item.
 * @param index Visible question number in the export.
 * @returns A promise that resolves to the built `QuizItem`.
 */
export async function createQuizItemFromRenderedItem(
  item: RenderedItem,
  index: number,
  options: CreateQuizItemOptions = {},
): Promise<QuizItem> {
  console.log(`Creating question for item type=${item.type}`);
  const context = buildQuestionContext(
    item,
    index,
    item.normalHtml,
    item.title,
    options,
  );
  if (isClasseExternalActivityLinkHtml(context.contentHtml)) {
    return buildExternalActivityDescriptionQuizItem(context);
  }

  const builder = QUESTION_BUILDERS.get(item.type) ?? buildDescriptionQuizItem;

  return builder(context);
}

export type ModuleXmlQuizEntry = {
  sourceType?: RenderedItemType;
  quizItem: QuizItem;
};

export function createModuleXmlFromQuizEntries(
  entries: ModuleXmlQuizEntry[],
  opts: Partial<BuildQuizOptions> = {},
): string {
  const categoryPath = opts.categoryPath ?? "$course$/Imported/Widget";
  const includeCategoryHeader = opts.includeCategoryHeader ?? true;

  for (const { sourceType, quizItem } of entries) {
    if (
      sourceType &&
      quizItem.kind !== "description" &&
      ZERO_GRADE_ITEM_TYPES.has(sourceType)
    ) {
      (quizItem as { defaultgrade?: number }).defaultgrade = 0;
    }
  }

  const gradedItems = entries
    .filter(({ sourceType, quizItem }) => {
      return (
        quizItem.kind !== "description" &&
        !(sourceType && ZERO_GRADE_ITEM_TYPES.has(sourceType))
      );
    })
    .map(({ quizItem }) => quizItem);

  if (gradedItems.length > 0) {
    const perQuestionGrade = 100 / gradedItems.length;
    for (const q of gradedItems) {
      (q as any).defaultgrade = perQuestionGrade;
    }
  }

  return createModuleXml(entries.map(({ quizItem }) => quizItem), {
    categoryPath,
    includeCategoryHeader,
  });
}

/**
 * Converts rendered Classe HTML items into a full Moodle module XML document.
 * @param items Rendered items produced by the HTML renderer.
 * @param opts Export options such as category path and category header behavior.
 * @returns A promise that resolves to the final Moodle XML string.
 */
export async function createModuleXmlFromClasseHtml(
  items: RenderedItem[],
  opts: Partial<BuildQuizOptions> & {
    forcedDescriptionItemIds?: string[];
  } = {},
): Promise<string> {
  const categoryPath = opts.categoryPath ?? "$course$/Imported/Widget";
  const includeCategoryHeader = opts.includeCategoryHeader ?? true;
  const appendedDescriptions = opts.appendedDescriptions ?? [];
  const exportableItems = items.filter((item) => shouldExportAsQuestion(item));
  const builtQuestions = await Promise.all(
    exportableItems.map(async (item, index) => ({
      sourceType: item.type,
      quizItem: await createQuizItemFromRenderedItem(item, index + 1),
    })),
  );

  const extraDescriptionItems = appendedDescriptions.map((description) =>
    createDescriptionQuestion(
      description.idnumber,
      description.name,
      description.html,
    ),
  );

  return createModuleXmlFromQuizEntries([
    ...builtQuestions,
    ...extraDescriptionItems.map((quizItem) => ({ quizItem })),
  ], {
    categoryPath,
    includeCategoryHeader,
  });
}
