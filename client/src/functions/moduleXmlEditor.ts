import DOMPurify from "dompurify";
import type {
  ModuleEditMap,
  ModuleEditableField,
  ModuleEditableFieldKind,
  ModuleEditableModel,
  ModuleEditableQuestion,
} from "../types/moduleEditor";

const RICH_TEXT_ALLOWED_TAGS = [
  "p",
  "div",
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "mark",
  "small",
  "sub",
  "sup",
  "br",
  "hr",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "code",
  "a",
  "img",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "iframe",
  "embed",
  "param",
  "audio",
  "video",
  "source",
];

const RICH_TEXT_ALLOWED_ATTR = [
  "href",
  "target",
  "rel",
  "src",
  "alt",
  "title",
  "width",
  "height",
  "class",
  "style",
  "dir",
  "colspan",
  "rowspan",
  "scope",
  "controls",
  "allow",
  "allowfullscreen",
  "sandbox",
  "referrerpolicy",
  "loading",
  "poster",
  "autoplay",
  "muted",
  "playsinline",
  "controlslist",
  "frameborder",
  "type",
  "name",
  "value",
  "data-mce-src",
  "data-mce-style",
  "data-placement",
  "data-llm-id",
];

const QUESTION_TYPES_WITH_EDITABLE_ANSWERS = new Set([
  "multichoice",
  "matching",
  "essay",
  "essayautograde",
  "wordselect",
  "gapfill",
  "ddwtos",
  "ddimageortext",
  "description",
]);

const DEFAULT_ALLOWED_EMBED_DOMAINS = [
  "artzi.lms.education.gov.il",
  "haraayonot.com",
  "kodesh.snunit.k12.il",
  "lomdot.education.gov.il",
  "www.lionbooks.co.il",
  "www.youtube.com",
];

export type SanitizedEditableHtmlResult = {
  html: string;
  changed: boolean;
  filteredByPolicy: boolean;
  removedUnsafeCount: number;
  removedBlockedUrlCount: number;
};

type UrlTarget = {
  selector: string;
  attribute: "href" | "src";
};

const URL_TARGETS: UrlTarget[] = [
  { selector: "a[href]", attribute: "href" },
  { selector: "img[src]", attribute: "src" },
  { selector: "iframe[src]", attribute: "src" },
  { selector: "embed[src]", attribute: "src" },
  { selector: "audio[src]", attribute: "src" },
  { selector: "video[src]", attribute: "src" },
  { selector: "source[src]", attribute: "src" },
];
const MEDIA_LAYOUT_SELECTORS = ["img", "iframe", "embed", "object", "video", "audio"];
const MEDIA_LAYOUT_PROPERTIES = [
  "width",
  "max-width",
  "min-width",
  "height",
  "max-height",
  "min-height",
  "float",
];
const TABLE_LAYOUT_PROPERTIES = ["width", "max-width", "min-width"];

type EmbedPolicy = "all_https" | "allowlist";
type HtmlSanitizeMode = "trusted" | "safe";

function readHtmlSanitizeMode(): HtmlSanitizeMode {
  const rawMode =
    typeof import.meta !== "undefined" ? String(import.meta.env.VITE_HTML_SANITIZE_MODE ?? "") : "";

  return rawMode.trim().toLowerCase() === "safe" ? "safe" : "trusted";
}

function readEmbedPolicy(): EmbedPolicy {
  const rawPolicy =
    typeof import.meta !== "undefined" ? String(import.meta.env.VITE_EMBED_POLICY ?? "") : "";

  return rawPolicy.trim().toLowerCase() === "allowlist" ? "allowlist" : "all_https";
}

function readEnvAllowedDomains(): string[] {
  const envValue =
    typeof import.meta !== "undefined"
      ? String(import.meta.env.VITE_EMBED_ALLOWED_DOMAINS ?? "")
      : "";

  if (!envValue.trim()) {
    return [];
  }

  return envValue
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

const ALLOWED_EMBED_DOMAINS = new Set(
  [...DEFAULT_ALLOWED_EMBED_DOMAINS, ...readEnvAllowedDomains()].map((entry) =>
    entry.replace(/^\*\./, "").toLowerCase(),
  ),
);
const EMBED_POLICY = readEmbedPolicy();
const HTML_SANITIZE_MODE = readHtmlSanitizeMode();

function isAllowedDomain(hostname: string): boolean {
  const normalizedHostname = hostname.trim().toLowerCase();
  if (!normalizedHostname) {
    return false;
  }

  for (const allowedDomain of ALLOWED_EMBED_DOMAINS) {
    if (normalizedHostname === allowedDomain) {
      return true;
    }

    if (normalizedHostname.endsWith(`.${allowedDomain}`)) {
      return true;
    }

    if (allowedDomain.startsWith("www.") && normalizedHostname === allowedDomain.slice(4)) {
      return true;
    }
  }

  return false;
}

function isRelativeUrl(urlValue: string): boolean {
  if (!urlValue) {
    return false;
  }

  if (urlValue.startsWith("#")) {
    return true;
  }

  return !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(urlValue) && !urlValue.startsWith("//");
}

function isAllowedUrl(urlValue: string, tagName: string): boolean {
  const trimmedUrl = urlValue.trim();
  if (!trimmedUrl) {
    return false;
  }

  const normalized = trimmedUrl.toLowerCase();

  if (normalized.startsWith("javascript:")) {
    return false;
  }

  if (normalized.startsWith("data:")) {
    return tagName === "img";
  }

  if (normalized === "about:blank") {
    return true;
  }

  if (isRelativeUrl(trimmedUrl)) {
    return true;
  }

  if (trimmedUrl.startsWith("//")) {
    return false;
  }

  const baseOrigin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost";

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmedUrl, baseOrigin);
  } catch {
    return false;
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return false;
  }

  if (EMBED_POLICY === "all_https") {
    return parsedUrl.protocol === "https:";
  }

  return isAllowedDomain(parsedUrl.hostname);
}

function sanitizeUrlsByPolicy(input: string): {
  html: string;
  removedBlockedUrlCount: number;
} {
  if (!input.trim()) {
    return {
      html: "",
      removedBlockedUrlCount: 0,
    };
  }

  const documentRef = new DOMParser().parseFromString(`<div>${input}</div>`, "text/html");
  const root = documentRef.body.firstElementChild;

  if (!root) {
    return {
      html: input,
      removedBlockedUrlCount: 0,
    };
  }

  let removedBlockedUrlCount = 0;

  URL_TARGETS.forEach((target) => {
    root.querySelectorAll<HTMLElement>(target.selector).forEach((element) => {
      const attributeValue = element.getAttribute(target.attribute);
      if (!attributeValue) {
        return;
      }

      const tagName = element.tagName.toLowerCase();
      if (isAllowedUrl(attributeValue, tagName)) {
        return;
      }

      removedBlockedUrlCount += 1;

      if (tagName === "a") {
        element.removeAttribute("href");
        return;
      }

      element.remove();
    });
  });

  return {
    html: root.innerHTML,
    removedBlockedUrlCount,
  };
}

function stripStyleProperties(
  styleValue: string,
  blockedProperties: string[],
): string {
  const blocked = new Set(blockedProperties.map((property) => property.toLowerCase()));

  return styleValue
    .split(";")
    .map((declaration) => declaration.trim())
    .filter(Boolean)
    .filter((declaration) => {
      const [propertyName] = declaration.split(":");
      return !blocked.has(propertyName?.trim().toLowerCase() ?? "");
    })
    .join("; ");
}

function normalizeLayoutForPreview(input: string): string {
  if (!input.trim()) {
    return "";
  }

  const documentRef = new DOMParser().parseFromString(`<div id="__root__">${input}</div>`, "text/html");
  const root = documentRef.getElementById("__root__");

  if (!root) {
    return input;
  }

  root.querySelectorAll<HTMLElement>(MEDIA_LAYOUT_SELECTORS.join(",")).forEach((element) => {
    element.removeAttribute("width");
    element.removeAttribute("height");

    const styleValue = element.getAttribute("style");
    if (!styleValue) {
      return;
    }

    const nextStyleValue = stripStyleProperties(styleValue, MEDIA_LAYOUT_PROPERTIES);
    if (nextStyleValue) {
      element.setAttribute("style", nextStyleValue);
      return;
    }

    element.removeAttribute("style");
  });

  root.querySelectorAll<HTMLElement>("table").forEach((element) => {
    const styleValue = element.getAttribute("style");
    if (!styleValue) {
      return;
    }

    const nextStyleValue = stripStyleProperties(styleValue, TABLE_LAYOUT_PROPERTIES);
    if (nextStyleValue) {
      element.setAttribute("style", nextStyleValue);
      return;
    }

    element.removeAttribute("style");
  });

  return root.innerHTML;
}

function createEmptyModel(): ModuleEditableModel {
  return {
    questions: [],
    fields: [],
    parseErrors: [],
  };
}

function tagNameLowerCase(element: Element | null): string {
  return element?.tagName?.toLowerCase() ?? "";
}

function directChildrenByTag(parent: Element, tagName: string): Element[] {
  const normalizedTag = tagName.toLowerCase();

  return Array.from(parent.children).filter(
    (child) => tagNameLowerCase(child) === normalizedTag,
  );
}

function firstDirectChildByTag(parent: Element, tagName: string): Element | null {
  return directChildrenByTag(parent, tagName)[0] ?? null;
}

function findNestedTextElement(parent: Element, tags: string[]): Element | null {
  if (tags.length === 0) {
    return null;
  }

  let cursor: Element | null = parent;
  for (const tag of tags) {
    if (!cursor) {
      return null;
    }

    cursor = firstDirectChildByTag(cursor, tag);
  }

  return cursor;
}

function findIntroductionEditableElement(questionElement: Element): Element | null {
  const introductionElement = firstDirectChildByTag(questionElement, "introduction");
  if (!introductionElement) {
    return null;
  }

  return firstDirectChildByTag(introductionElement, "text") ?? introductionElement;
}

function readQuestionName(questionElement: Element, fallbackIndex: number): string {
  const textNode = findNestedTextElement(questionElement, ["name", "text"]);
  const name = textNode?.textContent?.trim();

  if (name) {
    return name;
  }

  return `שאלה ${fallbackIndex}`;
}

function buildElementRoute(rootElement: Element, targetElement: Element): number[] {
  const route: number[] = [];
  let cursor: Element | null = targetElement;

  while (cursor && cursor !== rootElement) {
    const parent: Element | null = cursor.parentElement;
    if (!parent) {
      return [];
    }

    const siblings = Array.from(parent.children);
    const childIndex = siblings.indexOf(cursor);

    if (childIndex < 0) {
      return [];
    }

    route.unshift(childIndex);
    cursor = parent;
  }

  return cursor === rootElement ? route : [];
}

function getElementByRoute(rootElement: Element, route: number[]): Element | null {
  let cursor: Element | null = rootElement;

  for (const childIndex of route) {
    if (!cursor || childIndex < 0 || childIndex >= cursor.children.length) {
      return null;
    }

    cursor = cursor.children.item(childIndex);
  }

  return cursor;
}

function buildFieldId(
  questionIndex: number,
  kind: ModuleEditableFieldKind,
  ordinal: number,
): string {
  return `${questionIndex}:${kind}:${ordinal}`;
}

function ensureXmlDeclaration(serializedXml: string): string {
  if (!serializedXml.trim()) {
    return serializedXml;
  }

  if (serializedXml.trimStart().startsWith("<?xml")) {
    return serializedXml;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n${serializedXml}`;
}

function setElementContentAsCdata(
  targetElement: Element,
  content: string,
  documentRef: XMLDocument,
): void {
  while (targetElement.firstChild) {
    targetElement.removeChild(targetElement.firstChild);
  }

  const safeParts = content.split("]]>");

  safeParts.forEach((part, index) => {
    targetElement.appendChild(documentRef.createCDATASection(part));

    if (index < safeParts.length - 1) {
      targetElement.appendChild(documentRef.createTextNode("]]>"));
    }
  });
}

function syncGapfillQuestionText(
  question: ModuleEditableQuestion,
  rootElement: Element,
  documentRef: XMLDocument,
): void {
  const questionTextField = question.fields.find((field) => field.kind === "questiontext");
  if (!questionTextField) {
    return;
  }

  const questionTextElement = getElementByRoute(rootElement, questionTextField.route);
  if (!questionTextElement) {
    return;
  }

  const answers = question.fields
    .filter((field) => field.kind === "answer")
    .map((field) => getElementByRoute(rootElement, field.route)?.textContent?.trim() ?? "");

  if (answers.length === 0) {
    return;
  }

  let answerIndex = 0;
  const currentHtml = questionTextElement.textContent ?? "";
  const nextHtml = currentHtml.replace(/\[(?!\[)[^[]*?\]/g, (placeholder) => {
    if (answerIndex >= answers.length) {
      return placeholder;
    }

    const answer = answers[answerIndex];
    answerIndex += 1;
    return `[${answer}]`;
  });

  if (nextHtml !== currentHtml) {
    setElementContentAsCdata(questionTextElement, nextHtml, documentRef);
  }
}

function parseXml(xml: string): XMLDocument {
  return new DOMParser().parseFromString(xml, "application/xml");
}

function readParseError(documentRef: XMLDocument): string | null {
  const parserError = documentRef.querySelector("parsererror");
  if (!parserError) {
    return null;
  }

  return parserError.textContent?.trim() || "XML parse error";
}

function collectQuestionFields(
  questionElement: Element,
  rootElement: Element,
  questionIndex: number,
  questionType: string,
  questionName: string,
): ModuleEditableField[] {
  const fields: ModuleEditableField[] = [];

  const registerField = (
    kind: ModuleEditableFieldKind,
    label: string,
    targetElement: Element | null,
  ) => {
    if (!targetElement) {
      return;
    }

    const route = buildElementRoute(rootElement, targetElement);
    if (route.length === 0) {
      return;
    }

    const field: ModuleEditableField = {
      id: buildFieldId(questionIndex, kind, fields.length + 1),
      questionIndex,
      questionType,
      questionName,
      label,
      kind,
      route,
      value: targetElement.textContent ?? "",
    };

    fields.push(field);
  };

  registerField(
    "introduction",
    "הנחיה",
    findIntroductionEditableElement(questionElement),
  );

  registerField(
    "questiontext",
    "תוכן שאלה",
    findNestedTextElement(questionElement, ["questiontext", "text"]),
  );

  if (!QUESTION_TYPES_WITH_EDITABLE_ANSWERS.has(questionType)) {
    return fields;
  }

  if (questionType === "multichoice") {
    directChildrenByTag(questionElement, "answer").forEach((answerElement, index) => {
      registerField(
        "answer",
        `תשובה ${index + 1}`,
        firstDirectChildByTag(answerElement, "text"),
      );
    });
  }

  if (questionType === "gapfill") {
    directChildrenByTag(questionElement, "answer").forEach((answerElement, index) => {
      registerField(
        "answer",
        `תשובת פער ${index + 1}`,
        firstDirectChildByTag(answerElement, "text"),
      );
    });
  }

  if (questionType === "matching") {
    directChildrenByTag(questionElement, "subquestion").forEach(
      (subQuestionElement, index) => {
        registerField(
          "subquestion",
          `זוג ${index + 1} - צד שאלה`,
          firstDirectChildByTag(subQuestionElement, "text"),
        );

        const answerElement = firstDirectChildByTag(subQuestionElement, "answer");
        registerField(
          "subanswer",
          `זוג ${index + 1} - צד תשובה`,
          answerElement ? firstDirectChildByTag(answerElement, "text") : null,
        );
      },
    );
  }

  if (questionType === "essay" || questionType === "essayautograde") {
    registerField(
      "responsetemplate",
      "תבנית תשובה",
      findNestedTextElement(questionElement, ["responsetemplate", "text"]),
    );
  }

  if (questionType === "wordselect") {
    directChildrenByTag(questionElement, "answer").forEach((answerElement, index) => {
      registerField(
        "wordselect_answer",
        `תשובה מסומנת ${index + 1}`,
        firstDirectChildByTag(answerElement, "text"),
      );
    });
  }

  if (questionType === "ddwtos") {
    directChildrenByTag(questionElement, "dragbox").forEach((dragBoxElement, index) => {
      registerField(
        "dragbox",
        `פריט גרירה ${index + 1}`,
        firstDirectChildByTag(dragBoxElement, "text"),
      );
    });
  }

  if (questionType === "ddimageortext") {
    directChildrenByTag(questionElement, "drag").forEach((dragElement, index) => {
      registerField(
        "drag",
        `תשובת סימון ${index + 1}`,
        firstDirectChildByTag(dragElement, "text"),
      );
    });
  }

  return fields;
}

export function sanitizeEditableHtmlWithMeta(input: string): SanitizedEditableHtmlResult {
  const rawValue = String(input ?? "");

  if (HTML_SANITIZE_MODE === "trusted") {
    return {
      html: rawValue,
      changed: false,
      filteredByPolicy: false,
      removedUnsafeCount: 0,
      removedBlockedUrlCount: 0,
    };
  }

  const purifiedValue = DOMPurify.sanitize(rawValue, {
    ALLOWED_TAGS: RICH_TEXT_ALLOWED_TAGS,
    ALLOWED_ATTR: RICH_TEXT_ALLOWED_ATTR,
    FORBID_TAGS: ["script", "style", "object"],
    FORBID_ATTR: [
      "onerror",
      "onclick",
      "onload",
      "onmouseover",
      "onmouseenter",
      "onmouseleave",
      "onfocus",
      "onblur",
    ],
    KEEP_CONTENT: true,
  });

  const removedUnsafeCount = Array.isArray((DOMPurify as { removed?: unknown[] }).removed)
    ? ((DOMPurify as { removed?: unknown[] }).removed?.length ?? 0)
    : 0;

  const urlSanitizationResult = sanitizeUrlsByPolicy(String(purifiedValue ?? ""));
  const normalizedValue = urlSanitizationResult.html.trim();

  return {
    html: normalizedValue,
    changed: normalizedValue !== rawValue.trim(),
    filteredByPolicy:
      removedUnsafeCount > 0 || urlSanitizationResult.removedBlockedUrlCount > 0,
    removedUnsafeCount,
    removedBlockedUrlCount: urlSanitizationResult.removedBlockedUrlCount,
  };
}

export function sanitizeEditableHtml(input: string): string {
  return sanitizeEditableHtmlWithMeta(input).html;
}

export function normalizeResponsivePreviewHtml(input: string): string {
  return normalizeLayoutForPreview(sanitizeEditableHtml(input));
}

export function parseModuleXmlToEditableModel(xml: string): ModuleEditableModel {
  const model = createEmptyModel();
  const normalizedXml = xml?.trim() ?? "";

  if (!normalizedXml) {
    return model;
  }

  const documentRef = parseXml(normalizedXml);
  const parseError = readParseError(documentRef);

  if (parseError) {
    model.parseErrors.push(parseError);
    return model;
  }

  const rootElement = documentRef.documentElement;
  if (tagNameLowerCase(rootElement) !== "quiz") {
    model.parseErrors.push("Root node must be <quiz>");
    return model;
  }

  const questionElements = Array.from(rootElement.children).filter(
    (child) => tagNameLowerCase(child) === "question",
  );

  questionElements.forEach((questionElement, index) => {
    const questionType = (questionElement.getAttribute("type") || "unknown").toLowerCase();
    const questionName = readQuestionName(questionElement, index + 1);

    const questionFields = collectQuestionFields(
      questionElement,
      rootElement,
      index + 1,
      questionType,
      questionName,
    );

    if (questionFields.length === 0) {
      return;
    }

    const editableQuestion: ModuleEditableQuestion = {
      key: `${index + 1}:${questionType}`,
      questionIndex: index + 1,
      questionType,
      questionName,
      fields: questionFields,
    };

    model.questions.push(editableQuestion);
    model.fields.push(...questionFields);
  });

  return model;
}

export function applyModuleEdits(
  xml: string,
  model: ModuleEditableModel,
  edits: ModuleEditMap,
): string {
  const normalizedXml = xml?.trim() ?? "";
  const editedEntries = Object.entries(edits).filter(([, value]) => typeof value === "string");

  if (!normalizedXml || !model.fields.length || editedEntries.length === 0) {
    return xml;
  }

  const documentRef = parseXml(normalizedXml);
  const parseError = readParseError(documentRef);
  if (parseError) {
    return xml;
  }

  const rootElement = documentRef.documentElement;
  if (!rootElement) {
    return xml;
  }

  const fieldsById = new Map(model.fields.map((field) => [field.id, field]));
  const gapfillQuestionIndexesNeedingSync = new Set<number>();

  editedEntries.forEach(([fieldId, nextValue]) => {
    const field = fieldsById.get(fieldId);
    if (!field) {
      return;
    }

    const targetElement = getElementByRoute(rootElement, field.route);
    if (!targetElement) {
      return;
    }

    const sanitized = sanitizeEditableHtml(nextValue);
    setElementContentAsCdata(targetElement, sanitized, documentRef);

    if (field.questionType === "gapfill" && field.kind === "answer") {
      gapfillQuestionIndexesNeedingSync.add(field.questionIndex);
    }
  });

  model.questions.forEach((question) => {
    if (
      question.questionType === "gapfill" &&
      gapfillQuestionIndexesNeedingSync.has(question.questionIndex)
    ) {
      syncGapfillQuestionText(question, rootElement, documentRef);
    }
  });

  const serialized = new XMLSerializer().serializeToString(documentRef);
  return ensureXmlDeclaration(serialized);
}
