/* eslint-disable @typescript-eslint/no-explicit-any */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { JSDOM } from "jsdom";
import type {
  DragItemImage,
  DropZoneImage,
} from "../class-e-shared/ddmarkerTypes";
import type { DragItem } from "../class-e-shared/ddwtosTypes";
import {
  htmlToText,
  normalizeHtmlBlockSpacing,
  removeImagesFromHtml,
  removeSpecificTagsKeepContent,
} from "../class-e-shared/htmlUtils";
import type {
  HtmlAnswerOption,
  HtmlMatchPair,
} from "../class-e-shared/questionDataTypes";
import type { AnsWithIdItem } from "../class-e-shared/wordselectTypes";
import { convertTablesToCards } from "./convertTablesToCards";
import { wrapColoredBackgroundParagraphsNode } from "./pbackground";
export { htmlToText } from "../class-e-shared/htmlUtils";

/** ============ Input Types ============ */

export type Payload = {
  count: number;
  next?: string | null;
  previous?: string | null;
  results: ResultItem[];
};

export type ResultItem = {
  id: number | string;
  index: number;
  area: number;
  slide: number;
  widgetId?: number;

  /** מגיע אצלך בפועל, אז עדיף להצהיר עליו ולא לעבוד עם any */
  side?: number;

  data: WidgetData;
  [k: string]: unknown;
};

export type BaseWidgetData = {
  type: string;
  [k: string]: unknown;
};

/** ============ Widget Types ============ */

export type TextParagraph1QuestionData = BaseWidgetData & {
  type: "textParagraph1Question";
  html: string;
  title?: string;
};

export type VideoQuestionData = BaseWidgetData & {
  type: "videoQuestion";
  title?: string;
  src?: string;
};

export type UrlLinkQuestionData = BaseWidgetData & {
  type: "urlLinkQuestion";
  title?: string;
  src?: string;
};

export type SplitScreenData = BaseWidgetData & {
  type: "splitScreen";
  title?: string;
  html?: string;
  task_reading?: { src?: string; name?: string } | null;
};

export type CloudTagData = BaseWidgetData & {
  type: "cloudTag";
  title?: string;
};

export type SharedTableColumn = {
  name?: string | null;
  instructionForUser?: string | null;
};

export type SharedTableData = BaseWidgetData & {
  type: "sharedTable";

  title?: string;

  // זה השדה האמיתי שמגיע ב-JSON שלך
  table?: SharedTableColumn[];

  // אופציונלי – אם תרצה שורות ריקות להצגה
  addLines?: boolean;
  rows?: number;

  // אופציונלי – fallback אם אין table names
  numOfColumns?: number;
};

export type MarkerTextData = BaseWidgetData & {
  type: "markerQuestion";

  title?: string;

  // זה השדה האמיתי שמגיע ב-JSON שלך
  markerText?: string;
};

export type StudentOpenQuestionData = BaseWidgetData & {
  type: "studentOpenQuestion";
  text?: string;
  size?: string;
  category?: Array<string | null>;
  title?: string;
};

export type stickyNotesData = BaseWidgetData & {
  type: "stickyNotes";
  text?: string;
  category?: Array<string | null>;
  title?: string;
};

export type StudentLikeDislike = BaseWidgetData & {
  type: "studentLikeDislike";
  text?: string;
  title1?: string;
  title2?: string;
  title?: string;
};

export type StudentSekerQuestion = BaseWidgetData & {
  type: "studentSekerQuestion";
  text?: string;
  title1?: string;
  title2?: string;
  title?: string;
  category?: Array<string | null>;
};

export type StudentSekerSliderData = BaseWidgetData & {
  type: "studentSekerSlider";
  text?: string;
  title1?: string;
  title2?: string;
  title?: string;
};

export type StudentItemMatchQuestionData = BaseWidgetData & {
  type: "studentItemMatchQuestion";
  title?: string;
  description?: string;
  leftText?: Array<{ text?: string }>;
  rightText?: Array<{ text?: string }>;
};

export type GroupMatchQuestionQuestionData = BaseWidgetData & {
  type: "groupMatchQuestion";
  title?: string;
  groups: string[];
  listSelect: { text: string }[];
  answer: Array<[number, number]>;
};

export type TriciderData = BaseWidgetData & {
  type: "tricider";
  title?: string;
  textForOpinions?: string;
  textForReactions?: string;
  textForVote?: string;
};

export type TextSelectionQuestionData = BaseWidgetData & {
  type: "textSelection_27";
  title?: string;
  html?: string;
  allText?: string;
  markerText?: string;
};

export type AmericanQuestionData = BaseWidgetData & {
  type: "americanQuestion";
  title?: string;
  html?: string;
  answers?: string[];
  correctAnswer?: string;
  allowMultipleAnswers?: boolean;
  correctAnswers?: string[];
};

export type objectPlacementData = BaseWidgetData & {
  type: "objectPlacement";
  title?: string;
  html?: string;
  answers?: string[];
  correctAnswer?: string;
  allowMultipleAnswers?: boolean;
  correctAnswers?: string[];
};

export type WordBankWidgetData = BaseWidgetData & {
  type: "wordBankWidget";
  title: string;

  box: string[];
  word: string[];
};

export type WidgetData =
  | TextParagraph1QuestionData
  | VideoQuestionData
  | UrlLinkQuestionData
  | SplitScreenData
  | CloudTagData
  | SharedTableData
  | MarkerTextData
  | StudentOpenQuestionData
  | stickyNotesData
  | StudentLikeDislike
  | StudentSekerQuestion
  | StudentSekerSliderData
  | StudentItemMatchQuestionData
  | GroupMatchQuestionQuestionData
  | objectPlacementData
  | TriciderData
  | AmericanQuestionData
  | TextSelectionQuestionData
  | WordBankWidgetData;

/** ============ Output Types (Discriminated Union) ============ */

export type AnswerItem = HtmlAnswerOption;
export type Pair = HtmlMatchPair;

export type RenderedBase = {
  id: number | string;
  type: WidgetData["type"];
  index: number;
  slide: number;
  area: number;
  widgetId?: number;
  allitems: ResultItem;

  normalHtml: string;
  /** normalized title for search/display fallback */
  title: string;
};

type RenderedByType = {
  textParagraph1Question: RenderedBase & {
    type: "textParagraph1Question";
    allText: string;
  };
  urlLinkQuestion: RenderedBase & {
    type: "urlLinkQuestion";
  };

  sharedTable: RenderedBase & {
    type: "sharedTable";
    responsetemplate: string;
  };

  markerQuestion: RenderedBase & {
    type: "markerQuestion";
    responsetemplate: string;
  };

  videoQuestion: RenderedBase & {
    type: "videoQuestion";
  };

  objectPlacement: RenderedBase & {
    type: "objectPlacement";

    questionHtml: string;
    backgroundBase64: string;
    backgroundFileName: string;

    dropZones: DropZoneImage[];
    drags: DragItemImage[];
  };

  splitScreen: RenderedBase & {
    type: "splitScreen";
    allText: string;
  };

  cloudTag: RenderedBase & {
    type: "cloudTag";
    allText: string;
  };

  stickyNotes: RenderedBase & {
    type: "stickyNotes";
    allText: string;
    responsetemplate: string;
  };
  studentOpenQuestion: RenderedBase & {
    type: "studentOpenQuestion";
    responsefieldlines: number;
    allText: string;
  };

  studentSekerSlider: RenderedBase & {
    type: "studentSekerSlider";
    responsefieldlines: number;
    answers: AnswerItem[];
    allText: string;
  };

  studentLikeDislike: RenderedBase & {
    type: "studentLikeDislike";
    allText: string;
    answers: AnswerItem[];
  };

  studentSekerQuestion: RenderedBase & {
    type: "studentSekerQuestion";
    allText: string;
    answers: AnswerItem[];
  };

  studentItemMatchQuestion: RenderedBase & {
    type: "studentItemMatchQuestion";
    allText: string;
    correctPairs: Pair[];
  };

  groupMatchQuestion: RenderedBase & {
    type: "groupMatchQuestion";
    groups: string[];
    listSelect: { text: string }[];
    answer: Array<[number, number]>;
    correctPairs: Pair[];
  };

  tricider: RenderedBase & {
    type: "tricider";
    allText: string;
    responsetemplate: string;
  };

  americanQuestion: RenderedBase & {
    type: "americanQuestion";
    allText: string;
    answers: AnswerItem[];
    allowMultipleAnswers: boolean;
  };

  textSelection_27: RenderedBase & {
    type: "textSelection_27";
    tempText: string;
    ansWithId: AnsWithIdItem[];
    markerText: string;
  };

  wordBankWidget: RenderedBase & {
    type: "wordBankWidget";
    questionTextHtml: string;
    html: string; // הטקסט עם [[n]]
    drags: DragItem[]; // המילים לגרירה
  };
};

export type RenderedItem = RenderedByType[keyof RenderedByType];

type RenderedFor<T extends WidgetData["type"]> = RenderedByType[T];

/** ============ Render pipeline ============ */

export type RenderOptions = {
  sortByIndex?: boolean;
  wrapItem?: boolean;
  sectionClass?: string;
  iframe?: { width: number; height: number };
  datasetId?: string;
};

type RenderContext = Required<Pick<RenderOptions, "iframe">> &
  Pick<RenderOptions, "datasetId">;
type Awaitable<T> = T | Promise<T>;

/**
 * Renderer מחזיר meta לפי type (בלי base fields),
 * ה-pipeline מחבר base + meta -> RenderedItem (וריאנט נכון).
 */
type Renderer<T extends WidgetData> = (
  data: T,
  ctx: RenderContext,
) => Awaitable<
  Omit<RenderedFor<T["type"]>, keyof RenderedBase> & { html: string }
>;

type RendererMap = {
  [K in WidgetData["type"]]: Renderer<Extract<WidgetData, { type: K }>>;
};

type UnknownWidgetSnapshot = {
  detectedAt: string;
  type: string | null;
  widget: ResultItem;
  payloadMeta: {
    count: number;
    next: string | null;
    previous: string | null;
    resultsLength: number;
  };
};

const UNKNOWN_WIDGET_LOG_FILE = resolve(
  process.cwd(),
  "output",
  "automation",
  "unknown-widgets.json",
);

function persistUnknownWidgets(records: UnknownWidgetSnapshot[]): void {
  if (records.length === 0) {
    return;
  }

  try {
    mkdirSync(dirname(UNKNOWN_WIDGET_LOG_FILE), { recursive: true });

    let existing: UnknownWidgetSnapshot[] = [];

    if (existsSync(UNKNOWN_WIDGET_LOG_FILE)) {
      const raw = readFileSync(UNKNOWN_WIDGET_LOG_FILE, "utf8").trim();
      if (raw.length > 0) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          existing = parsed as UnknownWidgetSnapshot[];
        }
      }
    }

    const next = [...existing, ...records];
    writeFileSync(
      UNKNOWN_WIDGET_LOG_FILE,
      JSON.stringify(next, null, 2),
      "utf8",
    );
  } catch (error) {
    console.error("FAILED to persist unknown widgets log", error);
  }
}

export async function renderPayloadToHtmlItems(
  payload: Payload,
  opts: RenderOptions = {},
): Promise<RenderedItem[]> {
  if (!payload || !Array.isArray(payload.results)) {
    throw new TypeError("payload.results must be an array");
  }

  const { sortByIndex = true, iframe = { width: 560, height: 315 } } = opts;
  const ctx: RenderContext = { iframe, datasetId: opts.datasetId };
  const unknownWidgets: UnknownWidgetSnapshot[] = [];

  // key = side, value = items of that side
  const bySide = new Map<number, RenderedItem[]>();

  for (const item of payload.results) {
    const data = item.data as WidgetData;
    const type = data?.type as WidgetData["type"];

    const renderer = RENDERERS[type];
    if (!renderer) {
      console.log("SKIP unknown type", type);
      unknownWidgets.push({
        detectedAt: new Date().toISOString(),
        type: typeof data?.type === "string" ? data.type : null,
        widget: item,
        payloadMeta: {
          count: payload.count,
          next: payload.next ?? null,
          previous: payload.previous ?? null,
          resultsLength: payload.results.length,
        },
      });
      continue;
    }

    const rr = await renderer(data as any, ctx);
    const rawHtml = rr?.html ?? "";

    if (String(rawHtml).trim() === "") {
      console.log("SKIP empty html", {
        id: item.id,
        index: item.index,
        side: item.side,
        slide: item.slide,
        type,
        keys: Object.keys(item.data ?? {}),
      });
      continue;
    }

    // ואז תמשיך לעבוד עם newHtmlן

    const normalizedHtml = applyOptionATooltips(
      normalizeUploadsSrc(fixMissingSpacesAfterSpan(rawHtml), opts.datasetId),
    );
    const html = shouldUseClasseLibrary3ContentDesign(ctx)
      ? wrapColoredBackgroundParagraphsNode(normalizedHtml)
      : normalizedHtml;

    const base: RenderedBase = {
      id: item.id,
      type,
      index: item.index,
      slide: item.slide,
      area: item.area,
      widgetId: typeof item.widgetId === "number" ? item.widgetId : undefined,
      allitems: item,
      normalHtml: html,
      title: htmlToText(html),
    };

    const rendered = { ...base, ...rr } as RenderedItem;

    const sideKey = Number(item.side ?? 0);
    const arr = bySide.get(sideKey) ?? [];
    arr.push(rendered);
    bySide.set(sideKey, arr);
  }

  // סדר קבוצות side (מספרי) + מיון בתוך כל side לפי index
  const sortedSideKeys = Array.from(bySide.keys()).sort((a, b) => a - b);

  const out: RenderedItem[] = [];
  for (const side of sortedSideKeys) {
    const items = bySide.get(side)!;
    if (sortByIndex) items.sort((a, b) => a.index - b.index);
    out.push(...items);
  }

  persistUnknownWidgets(unknownWidgets);

  return out;
}

/** Legacy join-all */
export async function renderPayloadToHtml(
  payload: Payload,
  opts: RenderOptions = {},
): Promise<string> {
  return (await renderPayloadToHtmlItems(payload, opts))
    .map((x) => x.normalHtml)
    .join("\n");
}

/** ============ RENDERERS (each type owns its meta) ============ */

const renderTextParagraph1Question: Renderer<TextParagraph1QuestionData> = (
  data,
  ctx,
) => {
  const textHtml = String(data?.text ?? "").trim();
  const contentHtml = String(data?.html ?? "").trim();
  const combinedHtml = [textHtml, contentHtml].filter(Boolean).join("\n");
  const renderedContentHtml = shouldPreserveClasseLibrary3RubricTables(
    combinedHtml,
    ctx,
  )
    ? normalizeClasseLibrary3RubricTables(combinedHtml)
    : convertTablesToCards(combinedHtml, {
        wrapArticle: shouldUseClasseLibrary3ContentDesign(ctx),
      });
  const styledHtml = `
    <div style="font-size: 20px; color: #374151; margin: 0; line-height: 1.7; font-weight: 400;">
      ${renderedContentHtml}
    </div>
  `;

  return {
    html: styledHtml,
    area: 2,
    allText: htmlToText([String(data?.title ?? ""), textHtml, contentHtml].join(" ")),
  };
};

function shouldUseClasseLibrary3ContentDesign(ctx: Pick<RenderContext, "datasetId">): boolean {
  return normalizeDatasetId(ctx.datasetId) === "classe-library-3";
}

function shouldPreserveClasseLibrary3RubricTables(
  html: string,
  ctx: RenderContext,
): boolean {
  if (normalizeDatasetId(ctx.datasetId) !== "classe-library-3") {
    return false;
  }

  const text = htmlToText(html);
  return /מחוון\s+לשאלת\s+הדהוד/u.test(text) && /<table\b/iu.test(html);
}

function normalizeClasseLibrary3RubricTables(html: string): string {
  const adjustedHtml = normalizeClasseLibrary3RubricScoring(html);
  const dom = new JSDOM(`<body>${adjustedHtml}</body>`);
  const { document } = dom.window;

  document
    .querySelectorAll("[data-mce-src], [data-mce-href], [data-mce-style]")
    .forEach((element) => {
      element.removeAttribute("data-mce-src");
      element.removeAttribute("data-mce-href");
      element.removeAttribute("data-mce-style");
    });

  document.querySelectorAll("br").forEach((br) => {
    const parent = br.parentElement;
    if (!parent || htmlToText(parent.innerHTML).trim()) {
      return;
    }
    br.remove();
  });

  document.querySelectorAll("p").forEach((paragraph) => {
    const text = htmlToText(paragraph.innerHTML);
    if (!text) {
      paragraph.remove();
      return;
    }

    paragraph.setAttribute(
      "style",
      "font-size: 1.125rem; font-family: 'Assistant', 'Segoe UI', Arial, sans-serif; margin: 0 0 0.45rem 0; line-height: 1.7;",
    );
  });

  document.querySelectorAll("ol").forEach((list) => {
    list.setAttribute(
      "style",
      "margin: 0 0 28px 0; padding-right: 26px; font-size: 1.125rem; line-height: 1.8; color: #1e293b;",
    );
  });

  document.querySelectorAll("li").forEach((item) => {
    item.setAttribute("style", "margin-bottom: 8px; font-weight: 400;");
  });

  Array.from(document.querySelectorAll("table")).forEach((table, tableIndex) => {
    table.removeAttribute("class");
    table.setAttribute(
      "style",
      "width: 100%; border-collapse: separate; border-spacing: 0; direction: rtl; font-family: 'Assistant', 'Segoe UI', Arial, sans-serif; font-size: 1.125rem; color: #1e293b; background: #ffffff; border: 1px solid #ffcccc; border-radius: 16px; overflow: hidden; margin: 18px 0 46px 0;",
    );
    table.setAttribute("width", "100%");

    const rows = Array.from(table.querySelectorAll("tr"));
    rows.forEach((row, rowIndex) => {
      const cells = Array.from(row.querySelectorAll("td, th"));
      cells.forEach((cell, cellIndex) => {
        const isHeaderRow = rowIndex === 0;
        const isFirstColumn = cellIndex === 0 && rowIndex > 0;
        const isLastCell = cellIndex === cells.length - 1;
        const isLastRow = rowIndex === rows.length - 1;
        const baseStyle = [
          "font-size: 1.125rem",
          "font-family: 'Assistant', 'Segoe UI', Arial, sans-serif",
          "line-height: 1.65",
          "vertical-align: top",
          "text-align: right",
          "padding: 14px 12px",
          isLastCell ? "" : "border-left: 1px solid #ffcccc",
          isLastRow ? "" : "border-bottom: 1px solid #ffcccc",
        ].filter(Boolean);

        if (isHeaderRow) {
          cell.setAttribute(
            "style",
            [
              ...baseStyle,
              "background-color: #9d174d",
              "color: #ffffff",
              "font-weight: 800",
            ].join("; "),
          );
        } else if (isFirstColumn) {
          cell.setAttribute(
            "style",
            [
              ...baseStyle,
              "background-color: #fff1f1",
              "color: #9d174d",
              "font-weight: 800",
              "width: 18%",
            ].join("; "),
          );
        } else {
          cell.setAttribute(
            "style",
            [
              ...baseStyle,
              `background-color: ${tableIndex === 0 ? "#fffafa" : "#ffffff"}`,
              "color: #334155",
              "font-weight: 400",
            ].join("; "),
          );
        }
      });
    });
  });

  return document.body.innerHTML.trim();
}

function normalizeClasseLibrary3RubricScoring(html: string): string {
  let replacedFirstRubricConnectionScore = false;

  return String(html ?? "").replace(
    /(קשר\s+ליחידה\s+הנלמדת[\s\S]{0,600}?)(?:<span[^>]*>\s*)?20(?:\s*<\/span>)?/u,
    (match, prefix: string) => {
      if (replacedFirstRubricConnectionScore) {
        return match;
      }

      replacedFirstRubricConnectionScore = true;
      return `${prefix}35`;
    },
  )
    .replace(/\(20-15\)/u, "(35-25)")
    .replace(/\(15-10\)([\s\S]{0,220}?אין חיבור משמעותי)/u, "(25-10)$1");
}
function extractUrl(input: string): string | null {
  if (!input) return null;

  const trimmed = input.trim();

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    // not a plain URL, continue to HTML parsing path
  }

  if (!trimmed.includes("<")) return null;

  try {
    const dom = new JSDOM(`<body>${trimmed}</body>`);
    const src = dom.window.document
      .querySelector("iframe[src]")
      ?.getAttribute("src")
      ?.trim();
    return src || null;
  } catch {
    return null;
  }
}

const DEFAULT_IFRAME_ALLOW =
  "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share;";

function buildResponsiveIframeContainer(
  iframeHtml: string,
  width: number,
  height: number,
  marginY = 20,
): string {
  return `
    <div class="embedded-iframe-container" style="display: flex; justify-content: center; margin: ${marginY}px 0; width: 100%;">
      <div style="width: min(100%, ${width}px); aspect-ratio: ${width} / ${height}; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.1); background: #fff;">
        ${iframeHtml}
      </div>
    </div>
  `;
}

function buildStandardIframeHtml(
  src: string,
  title: string,
  ctx: RenderContext,
): string {
  return `<iframe
    style="width: 100%; height: 100%; display: block; border: 0;"
    title="${escapeAttr(title)}"
    src="${escapeAttr(src)}"
    width="${ctx.iframe.width}"
    height="${ctx.iframe.height}"
    frameborder="0"
    allow="${DEFAULT_IFRAME_ALLOW}"
    allowfullscreen="allowfullscreen"></iframe>`;
}

function normalizeEmbeddedIframeHtml(
  rawHtml: string,
  fallbackTitle: string,
  ctx: RenderContext,
): string {
  try {
    const dom = new JSDOM(`<body>${rawHtml}</body>`);
    const iframe = dom.window.document.querySelector("iframe");
    if (!iframe) {
      return rawHtml;
    }

    const existingTitle = iframe.getAttribute("title")?.trim();
    iframe.setAttribute("title", existingTitle || fallbackTitle);
    iframe.setAttribute("width", String(ctx.iframe.width));
    iframe.setAttribute("height", String(ctx.iframe.height));
    iframe.setAttribute("frameborder", "0");
    iframe.setAttribute("allow", iframe.getAttribute("allow")?.trim() || DEFAULT_IFRAME_ALLOW);
    iframe.setAttribute("allowfullscreen", "allowfullscreen");
    if (!iframe.getAttribute("loading")) {
      iframe.setAttribute("loading", "lazy");
    }

    const currentStyle = iframe.getAttribute("style")?.trim() ?? "";
    const styleToAdd = "width: 100%; height: 100%; display: block; border: 0;";
    iframe.setAttribute(
      "style",
      currentStyle
        ? `${currentStyle}${currentStyle.endsWith(";") ? "" : ";"} ${styleToAdd}`
        : styleToAdd,
    );

    return dom.window.document.body.innerHTML;
  } catch {
    return rawHtml;
  }
}

const renderVideoQuestion: Renderer<VideoQuestionData> = (data, ctx) => {
  const parts: string[] = [];
  const videoIconSrc = resolveDatasetIconUrl("video.png", ctx.datasetId);
  const titleHtml =
    normalizeDatasetId(ctx.datasetId) === "classe-library-3"
      ? normalizeHtmlBlockSpacing(String(data.title ?? ""), {
          removeImages: true,
        })
      : removeImagesFromHtml(removeSpecificTagsKeepContent(String(data.title), ["div"]));

  const src = data?.src ? String(data.src) : "";

  if (src) {
    const embedUrl = toVideoEmbedUrl(src);

    if (embedUrl) {
      parts.push(
        buildResponsiveIframeContainer(
          buildStandardIframeHtml(embedUrl, "Video", ctx),
          ctx.iframe.width,
          ctx.iframe.height,
          30,
        ),
      );
    } else {
      parts.push(
        `<a href="${escapeAttr(src)}" target="_blank" rel="noopener">Open video</a>`,
      );
    }
  }
  const finalhmtl = `<!-- מכולה חיצונית שתופסת את כל הרוחב כדי לאפשר הצמדה לימין ומרכוז במקביל -->
<div dir="rtl" style="width: 100%; overflow: visible;">
  <!-- חלק 1: משבצת ההנחיה - יישור מוחלט לימין (margin-right: 0) -->
  <div
    style="width: 85%; max-width: 765px; margin: 15px 0 25px auto; position: relative; overflow: visible;">
    <!-- אייקון וידאו - שימוש בקישור ה-PNG שסיפקת -->
    <div
      style="display: block; margin-bottom: -28px; margin-right: 15px; position: relative; z-index: 10;">
      <div
        style="width: 54px; height: 54px; background-color: #ffffff; border-radius: 50%; box-shadow: 0 4px 10px rgba(0,0,0,0.15); border: 1px solid #f0f0f0; display: flex; align-items: center; justify-content: center; text-align: center;">
        <img class="img-fluid"
          style="max-width: 32px; max-height: 32px; width: auto; height: auto; object-fit: contain; display: inline-block; vertical-align: middle;"
          src="https://lomdot.education.gov.il/sulamot/tenlamilim/video.png"
          alt="Video Icon"></div>
    </div>
    <!-- משבצת הטקסט האפורה -->
    <div
      style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, #d1d5db 0%, #f3f4f6 100%);">
      <div
        style="font-size: 18px; color: #374151; margin: 0; line-height: 1.7; font-weight: 400;background-color: #f8f9fa; padding: 40px 25px 25px 25px; border-radius: 18px; box-sizing: border-box;">
        <p
          style="font-size: 20px; color: #374151; margin: 0; line-height: 1.7; font-weight: 400;">
          ${titleHtml}</p>
      </div>
    </div>
  </div>
  <!-- חלק 2: מיכל הסרטון - ממורכז ביחס למסך (margin: 0 auto) -->
 ${parts.join("\n")}
</div>
`;
  return {
    area: 2,
    html: htmlToText(String(data.title)) === "" ? String(data.title) +parts.join("\n") : finalhmtl,
    allText: String(data?.title ?? ""),
  };
};
const renderurlLinkQuestion: Renderer<UrlLinkQuestionData> = async (
  data,
  ctx,
) => {
  const parts: string[] = [];
  if (data?.title) parts.push(String(data.title));

  const src = data?.src ? String(data.src).trim() : "";

  if (src) {
    const iframeTitle = htmlToText(String(data?.title ?? "Embedded content"));

    // בדיקה האם המקור הוא iframe או URL פשוט
    const isIframe = src.toLowerCase().startsWith("<iframe");
    const embeddableSrc = !isIframe ? await toEmbeddableIframeUrl(src) : null;

    if (isIframe) {
      parts.push(
        buildResponsiveIframeContainer(
          normalizeEmbeddedIframeHtml(src, iframeTitle, ctx),
          ctx.iframe.width,
          ctx.iframe.height,
        ),
      );
    } else if (embeddableSrc) {
      parts.push(
        buildResponsiveIframeContainer(
          buildStandardIframeHtml(embeddableSrc, iframeTitle, ctx),
          ctx.iframe.width,
          ctx.iframe.height,
        ),
      );
    } else {
      // אם זה URL, נשתמש בעיצוב הכרטיס הקיים שלך
      parts.push(`
        <div class="moodle-link-container" style="direction: rtl; font-family: 'Assistant', Arial, sans-serif; margin: 20px 0; max-width: 800px;">
          <a style="display: flex; align-items: center; padding: 20px; background-color: #ffffff; border: 2px solid #007bff; border-radius: 12px; text-decoration: none !important; box-shadow: 0 4px 6px rgba(0,0,0,0.05); transition: all 0.2s ease;"
             href="${src}" target="_blank" rel="noopener">
            <div style="font-size: 40px; margin-left: 20px; background-color: #e7f3ff; width: 70px; height: 70px; display: flex; align-items: center; justify-content: center; border-radius: 50%; flex-shrink: 0;">
              📖
            </div>
            <div style="flex-grow: 1;">
              <span style="display: block; color: #007bff; font-size: 20px; font-weight: bold; margin-bottom: 5px;">
                ${data.title || "צפייה במקור"}
              </span>
              <span style="display: block; color: #555555; font-size: 18px; line-height: 1.4;">
                לחצו כאן לפתיחת המקור בחלון חדש.
              </span>
              <span style="display: inline-block; margin-top: 10px; color: #007bff; font-weight: bold; font-size: 16px;">
                לחצו כאן לפתיחה ←
              </span>
            </div>
          </a>
        </div>
      `);
    }
  }

  return {
    area: 2,
    html: parts.join("\n"),
    allText: String(data?.title ?? ""),
  };
};

type SplitScreenRenderConfig = {
  iconFileName: string;
  titleColor: string;
  gradientFrom: string;
  gradientTo: string;
  panelBackgroundColor: string;
};

const DEFAULT_SPLIT_SCREEN_RENDER_CONFIG: SplitScreenRenderConfig = {
  iconFileName: "book.png",
  titleColor: "#1e40af",
  gradientFrom: "#2563eb",
  gradientTo: "#93c5fd",
  panelBackgroundColor: "#f0f7ff",
};

function htmlContainsMeaningfulMediaOrLink(value: string): boolean {
  const html = String(value ?? "").trim();
  if (!html) {
    return false;
  }

  return /<(img|iframe|video|audio|svg|object|embed)\b/i.test(html) ||
    /<a\b[^>]*href=/i.test(html);
}

function splitScreenHasMeaningfulContent(data: SplitScreenData): boolean {
  const titleText = htmlToText(String(data?.title ?? "")).trim();
  const htmlText = htmlToText(String(data?.html ?? "")).trim();
  const audioSrc = String(data?.task_reading?.src ?? "").trim();
  const titleHasMedia = htmlContainsMeaningfulMediaOrLink(String(data?.title ?? ""));
  const htmlHasMedia = htmlContainsMeaningfulMediaOrLink(String(data?.html ?? ""));

  return Boolean(titleText || htmlText || audioSrc || titleHasMedia || htmlHasMedia);
}

function renderSplitScreenWithConfig(
  data: SplitScreenData,
  ctx: RenderContext,
  config: SplitScreenRenderConfig,
) {
  if (
    normalizeDatasetId(ctx.datasetId) === "classe-library-3" &&
    !splitScreenHasMeaningfulContent(data)
  ) {
    return {
      area: 2,
      html: "",
      allText: "",
    };
  }

  const parts: string[] = [];
  const bookIconSrc = resolveDatasetIconUrl(config.iconFileName, ctx.datasetId);
  const audioSrc = data?.task_reading?.src ? String(data.task_reading.src) : "";
  const rawTitleHtml = String(data?.title ?? "");
  const titleText = htmlToText(rawTitleHtml).trim();
  const titleHasMedia = htmlContainsMeaningfulMediaOrLink(rawTitleHtml);
  if (audioSrc)
    parts.push(`      <div style="margin-bottom: 20px;"><audio
          style="height: 35px; width: 280px; display: block;"
          src="${escapeAttr(audioSrc)}"
          controls="controls"></audio></div>`);
  if (titleHasMedia) {
    parts.push(
      `  <div style="margin-bottom: 25px;">
${rawTitleHtml}
              </div>`,
    );
  } else if (titleText) {
    parts.push(
      `  <div style="margin-bottom: 25px;">
                <h2
                  style="margin: 0 0 15px 0; color: ${escapeAttr(config.titleColor)}; font-size: 22px; font-weight: bold;">` +
        titleText +
        `</h2>
              </div>`,
    );
  }
  if (data?.html)
    parts.push(`<div
        style="display: block; text-align: right; font-size: 19px; line-height: 1.8; color: #334155; max-width: 100%;">
        <p style="margin: 10px 0;">
${String(data.html)}</p>
      </div>
`);

  return {
    area: 2,
    html:
      `<p></p>
<!-- מיכל ראשי - שמירה על העיצוב המקורי עם הגרדיאנט -->
<div dir="rtl"
  style="width: 85%; margin: 15px auto 40px auto; font-family: 'Assistant', Arial, sans-serif; text-align: right; overflow: visible;">
  <!-- אייקון קריאה (ספר) - מוצמד לימין מעל התיבה -->
  <div
    style="display: block; text-align: right; margin-bottom: -28px; position: relative; z-index: 10;">
    <div
      style="width: 56px; height: 56px; background-color: #ffffff; border-radius: 50%; box-shadow: 0 4px 12px rgba(0,0,0,0.15); border: 1px solid #f0f0f0; display: inline-flex; align-items: center; justify-content: center; margin-right: 30px;">
      <!-- התמונה המקורית --> <img class="img-fluid"
        style="width: 32px; height: 32px; display: inline-block; vertical-align: middle;"
        src="${escapeAttr(bookIconSrc)}"
        alt="Book Icon"></div>
  </div>
  <!-- מכולת השיר עם מסגרת גרדיאנט -->
  <div
    style="padding: 2px; border-radius: 20px; background: linear-gradient(to left, ${escapeAttr(config.gradientFrom)} 0%, ${escapeAttr(config.gradientTo)} 100%);">
    <!-- רקע תכלת בהיר - מיושר לימין (text-align: right) -->
    <div
      style="background-color: ${escapeAttr(config.panelBackgroundColor)}; padding: 40px 30px 35px 30px; border-radius: 18px; box-sizing: border-box; text-align: right;">` +
      parts.join("\n") +
      `  </div>
  </div>
</div>`,
    allText: String(data?.title ?? ""),
  };
};


function renderSplitScreenWithoutConfig(
  data: SplitScreenData,
  ctx: RenderContext,
  config: SplitScreenRenderConfig,
) {
  if (
    normalizeDatasetId(ctx.datasetId) === "classe-library-3" &&
    !splitScreenHasMeaningfulContent(data)
  ) {
    return {
      area: 2,
      html: "",
      allText: "",
    };
  }

  const parts: string[] = [];
  const bookIconSrc = resolveDatasetIconUrl(config.iconFileName, ctx.datasetId);
  const audioSrc = data?.task_reading?.src ? String(data.task_reading.src) : "";
  const rawTitleHtml = String(data?.title ?? "");
  const titleText = htmlToText(rawTitleHtml).trim();
  const titleHasMedia = htmlContainsMeaningfulMediaOrLink(rawTitleHtml);
  if (audioSrc)
    parts.push(`      <div style="margin-bottom: 20px;"><audio
          style="height: 35px; width: 280px; display: block;"
          src="${escapeAttr(audioSrc)}"
          controls="controls"></audio></div>`);
  if (titleHasMedia) {
    parts.push(
      `  <div style="margin-bottom: 25px;">
${rawTitleHtml}
              </div>`,
    );
  } else if (titleText) {
    parts.push(
      `  <div style="margin-bottom: 25px;">
                <h2
                  style="margin: 0 0 15px 0; color: ${escapeAttr(config.titleColor)}; font-size: 22px; font-weight: bold;">` +
        titleText +
        `</h2>
              </div>`,
    );
  }
  if (data?.html)
    parts.push(`<div
        style="display: block; text-align: right; font-size: 19px; line-height: 1.8; color: #334155; max-width: 100%;">
        <p style="margin: 10px 0;">
${String(data.html)}</p>
      </div>
`);

  return {
    area: 2,
    html:
      parts.join("\n"),
    allText: String(data?.title ?? ""),
  };
};

const renderDefaultSplitScreen: Renderer<SplitScreenData> = (data, ctx) =>
  renderSplitScreenWithConfig(data, ctx, DEFAULT_SPLIT_SCREEN_RENDER_CONFIG);

const renderGlishatRuachSplitScreen: Renderer<SplitScreenData> = (data, ctx) =>
  renderSplitScreenWithoutConfig(data, ctx, {
    iconFileName: "book.png",
    titleColor: "#0f766e",
    gradientFrom: "#0f766e",
    gradientTo: "#5eead4",
    panelBackgroundColor: "#ecfeff",
  });

const DATASET_SPLIT_SCREEN_RENDERERS: Record<string, Renderer<SplitScreenData>> = {
  "classe-library-3": renderGlishatRuachSplitScreen,
};

const renderSplitScreen: Renderer<SplitScreenData> = (data, ctx) => {
  const normalizedDatasetId = normalizeDatasetId(ctx.datasetId);
  const datasetRenderer = DATASET_SPLIT_SCREEN_RENDERERS[normalizedDatasetId];
  return (datasetRenderer ?? renderDefaultSplitScreen)(data, ctx);
};

const renderCloudTag: Renderer<CloudTagData> = (data) => ({
  html: data?.title ? String(data.title) : "",
  allText: String(data?.title ?? ""),
});

const renderStudentOpenQuestion: Renderer<StudentOpenQuestionData> = (data) => {
  const html = [data?.text ? String(data.text) : ""].filter(Boolean).join("\n");
  const size = String(data?.title ?? "");
  let numberrows = 5;
  if (size === "medium") {
    numberrows = 5;
  }
  if (size === "SHORT") {
    numberrows = 2;
  }
  if (size === "LONG") {
    numberrows = 10;
  }

  return {
    html,
    allText: String(data?.title ?? ""),
    responsefieldlines: numberrows,
  };
};

const renderStudentSekerSlider: Renderer<StudentSekerSliderData> = (data) => {
  const html = [data?.text ? String(data.text) : ""].filter(Boolean).join("\n");
  const star = "⭐";
  const answers: AnswerItem[] = [1, 2, 3, 4, 5].map((t) => ({
    html: `<p dir="rtl" style="font-size: 24pt;">${star.repeat(t)}<strong
    id="docs-internal-guid-ed6d5c7b-7fff-298a-b3c5-f585df78b6fd"></strong>${t === 1 ? htmlToText(data.title2 ?? "") : ""}</p>`,
    fraction: 100,
  }));
  return {
    html,
    allText: htmlToText(html),
    answers,
    responsefieldlines: 5,
  };
};

const renderStickyNotes: Renderer<stickyNotesData> = (data) => {
  const note = `<div
  style="width: 320px; min-height: 200px; direction: rtl; background: linear-gradient(145deg,#fff9c4,#fffde7); border: 1px solid #facc15; border-radius: 16px; padding: 16px 18px; font-family: system-ui,-apple-system,Segoe UI,Roboto,Arial; color: #374151; box-shadow: 0 8px 22px rgba(0,0,0,0.12); position: relative;">
  <!-- כותרת -->
  <div
    style="font-weight: 800; font-size: 16px; margin-bottom: 8px; color: #92400e;">
     </div>
  <!-- תוכן --><!-- פינה מקופלת (אפקט נייר) -->
  <div
    style="position: absolute; bottom: 0; left: 0; width: 40px; height: 40px; background: linear-gradient(135deg,#fef3c7 50%, #fde68a 50%); border-bottom-left-radius: 12px;">
     </div>
</div>`;
  const html = [data?.title ? String(data.title) : ""]
    .filter(Boolean)
    .join("\n");
  return { html, allText: String(data?.title ?? ""), responsetemplate: note };
};
const renderSharedTable: Renderer<SharedTableData> = (data) => {
  const html = [data?.title ? String(data.title) : ""]
    .filter(Boolean)
    .join("\n");

  const colsRaw = Array.isArray(data?.table) ? data.table : [];
  const colNames = colsRaw
    .map((c) => String(c?.name ?? "").trim())
    .filter(Boolean);

  const nColsFromData =
    colNames.length > 0 ? colNames.length : Number(data?.numOfColumns ?? 0);

  const nCols = Math.max(0, Number.isFinite(nColsFromData) ? nColsFromData : 0);

  const headers =
    colNames.length > 0
      ? colNames.slice(0, nCols || colNames.length)
      : Array.from({ length: nCols }, (_, i) => `עמודה ${i + 1}`);

  // כמה שורות ריקות להציג (ברירת מחדל: 3 אם addLines=true)
  const rows = data?.addLines ? Math.max(1, Number(data?.rows ?? 3)) : 0;

  const thStyle =
    "text-align:right;padding:12px 14px;background:#f8fafc;border-bottom:1px solid #e5e7eb;font-weight:700;white-space:nowrap;";
  const tdStyle =
    "padding:10px 12px;border-bottom:1px solid #eef2f7;vertical-align:top;";

  const inputStyle =
    "width:100%;min-height:44px;resize:vertical;direction:rtl;text-align:right;border:1px solid #e5e7eb;border-radius:10px;padding:10px 12px;font:inherit;box-sizing:border-box;background:#fff;";

  const thead = headers.length
    ? `<thead><tr>${headers
        .map((h) => `<th style="${thStyle}">${h}</th>`)
        .join("")}</tr></thead>`
    : "";

  const tbody = rows
    ? `<tbody>${Array.from({ length: rows }, (_, r) => {
        const isAlt = r % 2 === 1;
        const trStyle = isAlt ? ` style="background:#fcfcfd;"` : "";
        return `<tr${trStyle}>${headers
          .map(
            (_h, c) =>
              `<td style="${tdStyle}"><div style="${inputStyle}" aria-label="row ${r + 1} col ${c + 1}"></div></td>`,
          )
          .join("")}</tr>`;
      }).join("")}</tbody>`
    : "<tbody></tbody>";

  const tableHtml =
    headers.length > 0
      ? `<table style="width:100%;border-collapse:separate;border-spacing:0;direction:rtl;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial;font-size:14px;color:#1f2937;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;box-shadow:0 6px 18px rgba(0,0,0,0.06);">${thead}${tbody}</table>`
      : "";

  return {
    html,
    allText: String(data?.title ?? ""),
    responsetemplate: tableHtml,
  };
};

const renderMarkerText: Renderer<MarkerTextData> = (data) => {
  const html = [data?.text ? String(data.text) : ""].filter(Boolean).join("\n");

  const tableHtml = [data?.markerText ? String(data.markerText) : ""]
    .filter(Boolean)
    .join("\n");

  return {
    html,
    allText: String(data?.title ?? ""),
    responsetemplate: tableHtml,
  };
};

const renderStudentLikeDislike: Renderer<StudentLikeDislike> = (data) => {
  const answers: AnswerItem[] = ["כן", "לא"].map((t) => ({
    html: `<p dir="rtl" style="font-size: 24pt;">${t === "כן" ? "👍🏼" : "👎🏼"}<strong
    id="docs-internal-guid-ed6d5c7b-7fff-298a-b3c5-f585df78b6fd"></strong>${t === "כן" ? (data.textForLikeButton ?? t) : (data.textForDislikeButton ?? t)}</p>`,
    fraction: 100,
  }));
  const html = [data?.text ? String(data.text) : ""].filter(Boolean).join("\n");
  return { html, answers, allText: String(data?.title ?? "") };
};

function isClasseLibrary3AiSurveyData(data: StudentSekerQuestion, ctx: RenderContext): boolean {
  if (normalizeDatasetId(ctx.datasetId) !== "classe-library-3") {
    return false;
  }

  const categoryText = Array.isArray(data?.category)
    ? data.category.map((value) => String(value ?? "")).join(" ")
    : "";
  const combinedText = htmlToText(
    [
      data?.text,
      data?.title,
      data?.title1,
      data?.title2,
      categoryText,
    ].join(" "),
  )
    .replace(/\s+/g, " ")
    .trim();

  return /בינה\s+מלאכותית|כלי\s+בינה|\bAI\b/iu.test(combinedText);
}

const renderStudentSekerQuestion: Renderer<StudentSekerQuestion> = (data, ctx) => {
  const category = Array.isArray(data?.category)
    ? data.category.map((x) => String(x ?? ""))
    : [];
  const normalizedCategory = category
    .map((value) => value.trim())
    .filter(Boolean);
  const surveyOptions =
    normalizedCategory.length === 1 && !isClasseLibrary3AiSurveyData(data, ctx)
      ? [...normalizedCategory, "לא מאשר/ת"]
      : normalizedCategory;

  const answers: AnswerItem[] = surveyOptions.map((t) => ({
        html: applyOptionATooltips(t),
    fraction: 100,
  }));
  const html = [data?.text ? String(data.text) : ""].filter(Boolean).join("\n");
  return { html, answers, allText: String(data?.title ?? "") };
};

/**
 * matching:
 * - correctPairs: meta זוגות (left[i] <-> right[i])
 */
const renderStudentItemMatchQuestion: Renderer<StudentItemMatchQuestionData> = (
  data,
) => {
  const title = String(data?.title ?? "");
  const desc = String(data?.description ?? "");

  const leftArr = Array.isArray(data?.leftText) ? data.leftText : [];
  const rightArr = Array.isArray(data?.rightText) ? data.rightText : [];

  const left = leftArr.map((x) => String(x?.text ?? ""));
  const right = rightArr.map((x) => String(x?.text ?? ""));

  const correctPairs: Pair[] = left
    .map((l, i) => ({ leftHtml: l, rightHtml: right[i] ?? "" }))
    .filter((p) => p.rightHtml);

  const html = [
    data?.title ? String(data.title) : "",
    data?.html ? String(data.html) : "",
  ]
    .filter(Boolean)
    .join("\n");

  return { html, correctPairs, allText: title };
};

/**
 * matching:
 * - correctPairs: meta זוגות (left[i] <-> right[i])
 */
const renderGroupMatchQuestionQuestion: Renderer<
  GroupMatchQuestionQuestionData
> = (data) => {
  const groups = Array.isArray(data?.groups)
    ? data.groups.map((x) => String(x))
    : [];

  const listSelect = Array.isArray(data?.listSelect)
    ? data.listSelect
        .filter(
          (x): x is { text: string } =>
            !!x && typeof (x as any).text === "string",
        )
        .map((x) => ({ text: String(x.text) }))
    : [];

  // expected: [number, number][]

  const answer: [number, number][] = Array.isArray(data?.answer)
    ? (data.answer as any[])
        .map((pair) => {
          const a = Number((pair as any)?.[0]);
          const b = Number((pair as any)?.[1]);
          return [a, b] as [number, number];
        })
        .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b))
    : [];
  const correctPairs: Pair[] = answer
    .map(([itemIndexRaw, groupIndexRaw], answerIndex) => {
      const normalizedItemIndex =
        itemIndexRaw >= 1 ? itemIndexRaw - 1 : itemIndexRaw;
      const normalizedGroupIndex =
        groupIndexRaw >= 0 ? groupIndexRaw : groupIndexRaw - 1;

      const leftHtml =
        listSelect[normalizedItemIndex]?.text ??
        listSelect[answerIndex]?.text ??
        "";
      const rightHtml =
        groups[normalizedGroupIndex] ?? groups[groupIndexRaw - 1] ?? "";

      return {
        leftHtml,
        rightHtml,
      };
    })
    .filter((p) => p.rightHtml);

  const html = [
    data?.title ? String(data.title) : "",
    data?.html ? String(data.html) : "",
  ]
    .filter(Boolean)
    .join("\n");

  // IMPORTANT: return keys that match the Rendered type
  return {
    html,
    type: "groupMatchQuestion",
    groups,
    listSelect,
    answer,
    correctPairs,
  };
};

const renderObjectPlacement: Renderer<objectPlacementData> = (data) => {
  const html = [
    data?.text ? String(data.text) : "",
    data?.html ? String(data.html) : "",
  ]
    .filter(Boolean)
    .join("\n");

  const backgroundUrl = data.background ? String(data.background) : "";
  const fileName = backgroundUrl.split("/").pop() || "background_image.jpg";

  const piecesArr = Array.isArray(data.pieces)
    ? (data.pieces as any[])
    : Object.values(data.pieces ?? {});

  // 1. יצירת הגוררים
  const drags: DragItemImage[] = piecesArr.map((p, idx) => ({
    no: idx + 1,
    html: htmlToText(String(p.text ?? "")),
    infinite: !!p.infinite,
  }));

  // 2. יצירת אזורי ההטלה עם התאמה לטיפוס DropZoneImage
  const dropZones: DropZoneImage[] = piecesArr.map(
    (p, idx) =>
      ({
        no: idx + 1,
        choice: idx + 1,
        shape: "rectangle", // חובה לפי הטיפוס
        coords: "0,0,0,0", // חובה לפי הטיפוס - יתעדכן ב-XML Creator
        xleft: Math.round(p.X ?? 0), // נותן ערך ראשוני (אחוזים) כדי למנוע קריסה
        ytop: Math.round(p.Y ?? 0), // נותן ערך ראשוני (אחוזים) כדי למנוע קריסה

        // הוספת השדות שאתה צריך לחישוב ב-XML Creator כ-properties נוספים
        // אם ה-Linter עדיין צועק, נשתמש ב-as any בסוף האובייקט
        originalX: p.X ?? 0,
        originalY: p.Y ?? 0,
        originalW: p.W ?? 0,
        originalH: p.H ?? 0,
      }) as any,
  ); // שימוש ב-as any פותר את אי-ההתאמה מול ה-Interface המקורי
  return {
    html,
    type: "objectPlacement",
    questionHtml: String(data.text ?? data.title ?? ""),
    backgroundBase64: backgroundUrl,
    backgroundFileName: fileName,
    drags,
    dropZones,
  };
};

const renderTricider: Renderer<TriciderData> = (data) => {
  // הכותרת (Title) מכילה HTML ולכן נשאיר אותה כפי שהיא מעל הטבלה
  const title = String(data?.title ?? "");

  const html = title ? title + "\n" : "";

  // חילוץ טקסט נקי עבור allText (כולל הכותרות של הטבלה)
  const allText =
    title +
    " " +
    (data?.textForOpinions ?? "") +
    " " +
    (data?.textForReactions ?? "") +
    " " +
    (data?.textForVote ?? "");

  return { html, allText: htmlToText(allText), responsetemplate: "" };
};

/**
 * americanQuestion:
 * - answers: meta מותאם fractions
 */
const renderAmericanQuestion: Renderer<AmericanQuestionData> = (data) => {
  const correctList = Array.isArray(data?.correctAnswers)
    ? data.correctAnswers.map(String)
    : data?.correctAnswer
      ? [String(data.correctAnswer)]
      : [];

  const correctCount = correctList.length || 0;
  const allowMultipleAnswers = Boolean(data?.allowMultipleAnswers);

  const answers: AnswerItem[] = Array.isArray(data?.answers)
    ? data.answers.map((a) => {
        const raw = String(a);
        const decoded = decodeHtmlQuotes(raw);
        const isCorrect = correctList.includes(raw);
        return {
          html: applyOptionATooltips(decoded),
          fraction: isCorrect && correctCount > 0 ? 100 / correctCount : 0,
        };
      })
    : [];

  const html = [
    data?.title ? String(data.title) : "",
    data?.html ? String(data.html) : "",
  ]
    .filter(Boolean)
    .join("\n");
  return {
    html: html,
    answers,
    allowMultipleAnswers,
    allText: String(data?.title ?? ""),
  };
};

/**
 * textSelection_27:
 * - markerText/allText מה-data אם יש
 */
const renderTextSelectionQuestion: Renderer<TextSelectionQuestionData> = (
  data,
) => {
  const ansWithId = (data?.ansWithId ?? []) as AnsWithIdItem[];
  const markerText = String(data?.markerText ?? "");
  const tempText = String(data?.tempText ?? "");

  const html = [data?.text ? String(data.text) : ""].filter(Boolean).join("\n");

  return { html, markerText, tempText, ansWithId };
};

/**
 * WordBank:
 * - correctPairs: box[i] <-> word[i]
 */
const renderWordBankWidget: Renderer<WordBankWidgetData> = (data) => {
  const box = Array.isArray(data?.box)
    ? data.box.map((x) => String(x ?? ""))
    : [];

  const words = Array.isArray(data?.word)
    ? data.word.map((x) => String(x ?? "").trim()).filter(Boolean)
    : [];

  const n = Math.min(box.length, words.length);

  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const no = i + 1;
    parts.push(
      `<span class="blank_word" data-no="${no}">${box[i] ?? ""}[[${no}]]\n</span>`,
    );
  }
  if (box.length > n) parts.push(box.slice(n).join(""));

  const end = String(data?.end ?? "");
  const endhtml = `<span class="blank_word" >${end}\n</span>`;

  const questionTextHtml = parts.join("") + endhtml;

  // כולם קבוצה 1 (כמו שביקשת) – בלי בדיקת נכונות
  const drags = words.slice(0, n).map((w, idx0) => ({
    no: idx0 + 1,
    html: w,
    group: 1,
  }));

  const html = [data?.title ? String(data.title) : "", "\n"]
    .filter(Boolean)
    .join("\n");

  return {
    html,
    questionTextHtml,
    drags,
  };
};

const RENDERERS: RendererMap = {
  textParagraph1Question: renderTextParagraph1Question,
  urlLinkQuestion: renderurlLinkQuestion,
  videoQuestion: renderVideoQuestion,
  splitScreen: renderSplitScreen,
  cloudTag: renderCloudTag,
  studentOpenQuestion: renderStudentOpenQuestion,
  studentSekerSlider: renderStudentSekerSlider,
  stickyNotes: renderStickyNotes,
  studentLikeDislike: renderStudentLikeDislike,
  studentSekerQuestion: renderStudentSekerQuestion,
  studentItemMatchQuestion: renderStudentItemMatchQuestion,
  groupMatchQuestion: renderGroupMatchQuestionQuestion,
  tricider: renderTricider,
  objectPlacement: renderObjectPlacement,
  americanQuestion: renderAmericanQuestion,
  sharedTable: renderSharedTable,
  markerQuestion: renderMarkerText,
  textSelection_27: renderTextSelectionQuestion,
  wordBankWidget: renderWordBankWidget,
};

/** ============ Utils (kept) ============ */

function decodeHtmlQuotes(input: string): string {
  return fixMissingSpacesAfterSpan(input.replace(/&quot;/g, '"'));
}

function fixMissingSpacesAfterSpan(html: string) {
  if (!html || typeof html !== "string") return "";

  const dom = new JSDOM(`<body><div id="__root__">${html}</div></body>`);
  const { document, Node } = dom.window;
  const root = document.getElementById("__root__");

  if (!root) return html;

  for (const span of Array.from(root.querySelectorAll("span"))) {
    const next = span.nextSibling;
    if (!next || next.nodeType !== Node.TEXT_NODE) continue;

    const text = next.textContent ?? "";
    if (!text) continue;

    const first = text[0];
    if (!first || first.trim() === "") continue;

    const code = first.codePointAt(0) ?? 0;
    const isHebrew = code >= 0x0590 && code <= 0x05ff;
    const isLatinUpper = code >= 0x41 && code <= 0x5a;
    const isLatinLower = code >= 0x61 && code <= 0x7a;
    const isDigit = code >= 0x30 && code <= 0x39;
    const isWordLike =
      isHebrew || isLatinUpper || isLatinLower || isDigit || first === "-";

    if (isWordLike) {
      next.textContent = `\u00A0${text}`;
    }
  }

  return root.innerHTML;
}

function applyOptionATooltips(html: string): string {
  if (!html || typeof html !== "string") return "";

  const dom = new JSDOM(`<body><div id="__root__">${html}</div></body>`);
  const document = dom.window.document;
  const root = document.getElementById("__root__");

  if (!root) return html;

  for (const span of Array.from(root.querySelectorAll("span.hotWord"))) {
    const dataTitle =
      span.getAttribute("data-original-title") ??
      span.getAttribute("data-tooltip");

    if (!dataTitle) {
      const currentStyle = span.getAttribute("style")?.trim() ?? "";
      const styleToAdd =
        "color: #2563eb; text-decoration: underline; cursor: help;";
      span.setAttribute(
        "style",
        currentStyle
          ? `${currentStyle}${currentStyle.endsWith(";") ? "" : ";"} ${styleToAdd}`
          : styleToAdd,
      );
      continue;
    }

    const existingTitle = span.getAttribute("title")?.trim() ?? "";
    if (!existingTitle) {
      span.setAttribute("title", dataTitle);
    }

    const currentStyle = span.getAttribute("style")?.trim() ?? "";
    const styleToAdd = "color: blue; text-decoration: underline; cursor: help;";

    span.setAttribute(
      "style",
      currentStyle
        ? `${currentStyle}${currentStyle.endsWith(";") ? "" : ";"} ${styleToAdd}`
        : styleToAdd,
    );
    span.removeAttribute("data-original-title");
    span.removeAttribute("data-placement");
  }

  return root.innerHTML;
}

export function toVideoEmbedUrl(url: string): string | null {
  const extractedUrl = extractUrl(url);
  if (!extractedUrl) return null;
  try {
    const u = new URL(extractedUrl);

    if (u.hostname.includes("youtube.com")) {
      const v = u.searchParams.get("v");
      if (v) return `https://www.youtube.com/embed/${encodeURIComponent(v)}`;

      const parts = u.pathname.split("/").filter(Boolean);
      const embedIdx = parts.indexOf("embed");
      const id = parts[embedIdx + 1];
      if (embedIdx >= 0 && typeof id === "string" && id.length > 0) {
        return `https://www.youtube.com/embed/${encodeURIComponent(id)}`;
      }
    }

    if (u.hostname === "youtu.be") {
      const id = u.pathname.split("/").filter(Boolean)[0];
      if (id) return `https://www.youtube.com/embed/${encodeURIComponent(id)}`;
    }

    if (u.hostname.includes("vimeo.com")) {
      const id = u.pathname.split("/").filter(Boolean).pop();
      if (id && /^\d+$/.test(id)) return `https://player.vimeo.com/video/${id}`;
    }

    return null;
  } catch {
    return null;
  }
}

type IframeSupportCheck = {
  iframeAllowed: boolean;
  xFrameOptions: string | null;
  csp: string | null;
  finalUrl: string;
  status: number;
};

const IFRAME_CHECK_TIMEOUT_MS = 8000;
const iframeSupportCache = new Map<string, Promise<IframeSupportCheck>>();

export async function checkIframeSupport(
  url: string,
): Promise<IframeSupportCheck> {
  const extractedUrl = extractUrl(url);
  if (!extractedUrl) {
    return {
      iframeAllowed: false,
      xFrameOptions: null,
      csp: null,
      finalUrl: url,
      status: 0,
    };
  }

  const cached = iframeSupportCache.get(extractedUrl);
  if (cached) return cached;

  const pendingCheck = checkIframeSupportUncached(extractedUrl);
  iframeSupportCache.set(extractedUrl, pendingCheck);
  return pendingCheck;
}

async function checkIframeSupportUncached(
  url: string,
): Promise<IframeSupportCheck> {
  try {
    const res = await fetchForIframeCheck(url);
    const xFrameOptions = res.headers.get("x-frame-options");
    const csp = res.headers.get("content-security-policy");
    const hasFrameAncestors =
      typeof csp === "string" && /\bframe-ancestors\b/i.test(csp);

    return {
      iframeAllowed: res.ok && !xFrameOptions && !hasFrameAncestors,
      xFrameOptions,
      csp,
      finalUrl: res.url || url,
      status: res.status,
    };
  } catch {
    return {
      iframeAllowed: false,
      xFrameOptions: null,
      csp: null,
      finalUrl: url,
      status: 0,
    };
  }
}

async function fetchForIframeCheck(url: string): Promise<Response> {
  const res = await fetch(url, {
    method: "HEAD",
    redirect: "follow",
    signal: AbortSignal.timeout(IFRAME_CHECK_TIMEOUT_MS),
  });

  if (![403, 405, 501].includes(res.status)) {
    return res;
  }

  return fetch(url, {
    method: "GET",
    redirect: "follow",
    headers: {
      Range: "bytes=0-0",
    },
    signal: AbortSignal.timeout(IFRAME_CHECK_TIMEOUT_MS),
  });
}

async function toEmbeddableIframeUrl(url: string): Promise<string | null> {
  const extractedUrl = extractUrl(url);
  if (!extractedUrl) return null;

  const videoEmbedUrl = toVideoEmbedUrl(extractedUrl);
  if (videoEmbedUrl) return videoEmbedUrl;

  try {
    const u = new URL(extractedUrl);
    const host = u.hostname.toLowerCase();
    const path = u.pathname;

    if (path.toLowerCase().endsWith(".pdf")) {
      return u.toString();
    }

    if (host === "drive.google.com") {
      const parts = path.split("/").filter(Boolean);
      const fileIndex = parts.indexOf("file");
      const docId = fileIndex >= 0 ? parts[fileIndex + 2] : null;
      if (parts[fileIndex + 1] === "d" && docId) {
        return `https://drive.google.com/file/d/${encodeURIComponent(docId)}/preview`;
      }
    }

    if (host === "docs.google.com") {
      if (path.includes("/document/d/")) {
        return extractedUrl.replace(/\/(?:edit|view)(?:\?.*)?$/i, "/preview");
      }

      if (path.includes("/presentation/d/")) {
        return extractedUrl.replace(
          /\/(?:edit|present|view)(?:\?.*)?$/i,
          "/embed",
        );
      }

      if (path.includes("/spreadsheets/d/")) {
        const embedUrl = new URL(extractedUrl);
        embedUrl.pathname = embedUrl.pathname.replace(
          /\/(?:edit|view)$/i,
          "/pubhtml",
        );
        embedUrl.searchParams.set("widget", "true");
        embedUrl.searchParams.set("headers", "false");
        return embedUrl.toString();
      }

      if (path.includes("/forms/d/e/")) {
        return extractedUrl.replace(
          /\/viewform(?:\?.*)?$/i,
          "/viewform?embedded=true",
        );
      }
    }

    const iframeSupport = await checkIframeSupport(extractedUrl);
    return iframeSupport.iframeAllowed ? iframeSupport.finalUrl : null;
  } catch {
    return null;
  }
}

type DatasetRenderAssets = {
  uploadsBaseUrl: string;
  iconBaseUrl: string;
};

const DEFAULT_DATASET_RENDER_ASSETS: DatasetRenderAssets = {
  uploadsBaseUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/uploads/",
  iconBaseUrl: "https://lomdot.education.gov.il/sulamot/tenlamilim/",
};

const DATASET_RENDER_ASSET_OVERRIDES: Record<string, Partial<DatasetRenderAssets>> = {
  "classe-library-3": {
    uploadsBaseUrl: "https://lomdot.education.gov.il/sulamot/glishatruach/uploads/",
    iconBaseUrl: "https://lomdot.education.gov.il/sulamot/glishatruach/",
  },
};

function normalizeDatasetId(datasetId?: string): string {
  return String(datasetId ?? "").trim();
}

function resolveDatasetRenderAssets(datasetId?: string): DatasetRenderAssets {
  const normalizedDatasetId = normalizeDatasetId(datasetId);
  if (!normalizedDatasetId) {
    return DEFAULT_DATASET_RENDER_ASSETS;
  }

  return {
    ...DEFAULT_DATASET_RENDER_ASSETS,
    ...DATASET_RENDER_ASSET_OVERRIDES[normalizedDatasetId],
  };
}

function resolveUploadsBaseUrl(datasetId?: string): string {
  return resolveDatasetRenderAssets(datasetId).uploadsBaseUrl;
}

function resolveDatasetIconUrl(fileName: string, datasetId?: string): string {
  const normalizedFileName = String(fileName ?? "").trim().replace(/^\/+/, "");
  if (!normalizedFileName) {
    return resolveDatasetRenderAssets(datasetId).iconBaseUrl;
  }

  return new URL(
    normalizedFileName,
    resolveDatasetRenderAssets(datasetId).iconBaseUrl,
  ).toString();
}

function normalizeUploadsSrc(html: string, datasetId?: string): string {
  if (!html || typeof html !== "string") return "";

  const targetBase = resolveUploadsBaseUrl(datasetId);
  const classeUploadsBase = "https://www.classe.world/uploads/";

  return html.replace(
    /\bsrc\s*=\s*(["'])(?:(?:\.\.\/|\/)?uploads\/|https?:\/\/www\.classe\.world\/uploads\/)([^"']+)\1/gi,
    (_m, quote, rest) => {
      const normalizedRest = String(rest ?? "").replace(/^\/+/, "");
      const resolvedBase = /^public\/publishings\/.+\.pdf(?:[?#].*)?$/i.test(normalizedRest)
        ? classeUploadsBase
        : targetBase;

      return `src=${quote}${resolvedBase}${normalizedRest}${quote}`;
    },
  );
}
function inSection(html: string): string {
  const start = `<section class="rendered-widget">`;
  const end = `</section>`;

  return start + "\n" + html + "\n" + end;
}

function escapeHtml(str: unknown): string {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeAttr(str: unknown): string {
  return escapeHtml(str).replaceAll("\n", " ").replaceAll("\r", " ");
}
