export type QuestionPlacement = {
  pageNumber: number | null;
  questionNumber: number | null;
};

export type SyncSplitScreenItem = {
  html: string;
  widgetType: string;
};

export type SyncSplitScreenPage = {
  items: SyncSplitScreenItem[];
  pageNumber: number;
};

export type WorksheetContentSyncPage = {
  contentHtml: string;
  contentName: string;
  pageNumber: number;
};

export type WorksheetContentSyncOptions = {
  allowedPageNumbers?: Iterable<number> | null;
  dedupeContentHtml?: boolean;
  lessonNumber?: string | number | null;
  lessonTitle?: string | null;
  minTextLengthForTextOnlyPage?: number;
  preserveSourcePageNumbers?: boolean;
  skipShortTextOnlyPages?: boolean;
};

export function buildSafrut5781WorksheetContentSyncOptions(
  options: WorksheetContentSyncOptions = {},
): WorksheetContentSyncOptions {
  return {
    ...options,
    dedupeContentHtml: options.dedupeContentHtml ?? true,
    minTextLengthForTextOnlyPage: options.minTextLengthForTextOnlyPage ?? 80,
    preserveSourcePageNumbers: options.preserveSourcePageNumbers ?? true,
    skipShortTextOnlyPages: options.skipShortTextOnlyPages ?? true,
  };
}

const PAGE_PATTERN = /(?:^|[\s-])(?:page|עמוד)\s+(\d+)\b/iu;
const QUESTION_PATTERN = /(?:^|[\s-])(?:question|שאלה)\s+(\d+)\b/iu;
const ASSISTANT_FONT_LINK =
  '<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">';
const DEFAULT_TYPOGRAPHY_STYLE =
  "font-family: 'Assistant', 'Segoe UI', Arial, sans-serif; font-size: 1.125rem; line-height: 1.7;";
const SAFRUT_5781_CONTENT_STYLE = [
  "<style>",
  ".safrut5781-content-page *{box-sizing:border-box;}",
  ".safrut5781-content-page p{margin:0 0 0.85rem 0;}",
  ".safrut5781-content-page p:last-child{margin-bottom:0;}",
  ".safrut5781-content-page img{max-width:100%;height:auto;border-radius:10px;display:block;margin:1rem auto;}",
  ".safrut5781-content-page table{width:100%;border-collapse:collapse;margin:1rem 0;background:#fff;}",
  ".safrut5781-content-page th,.safrut5781-content-page td{border:1px solid #e2e8f0;padding:0.65rem 0.8rem;vertical-align:top;}",
  ".safrut5781-content-page th{background:#f8fafc;font-weight:800;color:#0f172a;}",
  ".safrut5781-content-page ul,.safrut5781-content-page ol{margin:0.7rem 0 1rem 0;padding-right:1.4rem;}",
  ".safrut5781-content-page li{margin:0.25rem 0;}",
  ".safrut5781-content-page a{color:#a33535;font-weight:700;text-decoration:underline;}",
  ".safrut5781-content-page .embedded-iframe-container{display:flex;justify-content:center;margin:1.35rem 0;width:100%;}",
  ".safrut5781-content-page .embedded-iframe-container>div{width:min(100%,640px)!important;aspect-ratio:16/9;border-radius:16px;overflow:hidden;background:#0f172a;box-shadow:0 12px 28px rgba(15,23,42,0.16);border:1px solid #e2e8f0;}",
  ".safrut5781-content-page iframe,.safrut5781-content-page video,.safrut5781-content-page embed,.safrut5781-content-page object{max-width:100%;border:0;border-radius:16px;}",
  ".safrut5781-content-page .safrut5781-source-link{display:flex;align-items:center;gap:14px;background:#fff7ed;border:1px solid #fed7aa;border-radius:16px;padding:16px 18px;margin:1.1rem 0;text-decoration:none!important;color:#7c2d12!important;box-shadow:0 8px 20px rgba(124,45,18,0.08);}",
  ".safrut5781-content-page .safrut5781-source-link__icon{width:44px;height:44px;border-radius:14px;background:#ffedd5;display:inline-flex;align-items:center;justify-content:center;font-size:24px;flex:0 0 auto;}",
  ".safrut5781-content-page .safrut5781-source-link__title{display:block;font-weight:800;font-size:1.05rem;color:#7c2d12;}",
  ".safrut5781-content-page .safrut5781-source-link__meta{display:block;font-size:0.95rem;color:#9a3412;margin-top:2px;}",
  "</style>",
].join("");

export function parseQuestionPlacement(questionName: string): QuestionPlacement {
  const normalizedName = questionName.trim();
  if (!normalizedName) {
    return {
      pageNumber: null,
      questionNumber: null,
    };
  }

  const pageMatch = normalizedName.match(PAGE_PATTERN);
  const questionMatch = normalizedName.match(QUESTION_PATTERN);

  const parsedPageNumber = pageMatch ? Number(pageMatch[1]) : Number.NaN;
  const parsedQuestionNumber = questionMatch ? Number(questionMatch[1]) : Number.NaN;

  return {
    pageNumber:
      Number.isInteger(parsedPageNumber) && parsedPageNumber >= 1 ? parsedPageNumber : null,
    questionNumber:
      Number.isInteger(parsedQuestionNumber) && parsedQuestionNumber >= 1
        ? parsedQuestionNumber
        : null,
  };
}

function stripInlineTypography(html: string): string {
  return String(html ?? "")
    .replace(/\sstyle=(["'])([\s\S]*?)\1/giu, (_match, quote: string, style: string) => {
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
    .replace(/(<font\b[^>]*?)\s(?:face|size)=(["'])[\s\S]*?\2/giu, "$1");
}

function escapeAttr(value: string): string {
  return String(value ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/"/gu, "&quot;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;");
}

function extractHtmlAttribute(tagHtml: string, attributeName: string): string {
  const pattern = new RegExp(`${attributeName}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "iu");
  return tagHtml.match(pattern)?.[2]?.trim() ?? "";
}

function buildEmbeddedIframe(src: string, title: string): string {
  return `<div class="embedded-iframe-container">
  <div>
    ${buildRawIframe(src, title)}
  </div>
</div>`;
}

function buildRawIframe(src: string, title: string): string {
  return `<iframe style="width: 100%; height: 100%; min-height: 315px; display: block; border: 0;" title="${escapeAttr(title || "תוכן מקושר")}" src="${escapeAttr(src)}" width="640" height="360" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share;" allowfullscreen="allowfullscreen" loading="lazy"></iframe>`;
}

function normalizeContentMedia(html: string): string {
  return String(html ?? "")
    .replace(
      /<a\b(?=[^>]*class=(["'])[^"']*\bsafrut5781-source-link\b[^"']*\1)(?=[^>]*href=(["'])([\s\S]*?)\2)[\s\S]*?<\/a>/giu,
      (sourceLinkHtml, _classQuote, _hrefQuote, href) => {
        const title = htmlToComparableText(sourceLinkHtml).slice(0, 120) || "תוכן מקושר";
        return buildRawIframe(String(href ?? "").trim(), title);
      },
    )
    .replace(/<iframe\b[\s\S]*?<\/iframe>/giu, (iframeHtml) => {
      const src = extractHtmlAttribute(iframeHtml, "src");
      if (!src) {
        return "";
      }

      const title = extractHtmlAttribute(iframeHtml, "title") || "תוכן מקושר";
      return buildEmbeddedIframe(src, title);
    });
}

function normalizeContentItemHtmlForContentPage(item: SyncSplitScreenItem): string {
  const rawHtml = String(item.html ?? "").trim();
  if (!rawHtml) {
    return "";
  }

  return rawHtml;
}

function findMatchingDiv(
  html: string,
  openStart: number,
): { closeEnd: number; closeStart: number; openEnd: number; openingTag: string } | null {
  const tagPattern = /<\/?div\b[^>]*>/giu;
  tagPattern.lastIndex = openStart;
  let depth = 0;
  let openingTag = "";
  let openEnd = -1;
  let match: RegExpExecArray | null;

  while ((match = tagPattern.exec(html)) !== null) {
    const tag = match[0];
    const isClosing = /^<\//u.test(tag);
    if (!isClosing) {
      depth += 1;
      if (depth === 1) {
        openingTag = tag;
        openEnd = tagPattern.lastIndex;
      }
    } else {
      depth -= 1;
      if (depth === 0) {
        return {
          closeEnd: tagPattern.lastIndex,
          closeStart: match.index,
          openEnd,
          openingTag,
        };
      }
    }
  }

  return null;
}

function replaceMatchingDivs(
  html: string,
  predicate: (segment: string, openingTag: string) => boolean,
  replacement: (innerHtml: string, segment: string, openingTag: string) => string,
): string {
  let current = String(html ?? "");
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const openPattern = /<div\b[^>]*>/giu;
    let changed = false;
    let match: RegExpExecArray | null;

    while ((match = openPattern.exec(current)) !== null) {
      const bounds = findMatchingDiv(current, match.index);
      if (!bounds) {
        continue;
      }

      const segment = current.slice(match.index, bounds.closeEnd);
      if (!predicate(segment, bounds.openingTag)) {
        continue;
      }

      const innerHtml = current.slice(bounds.openEnd, bounds.closeStart);
      current =
        current.slice(0, match.index)
        + replacement(innerHtml, segment, bounds.openingTag)
        + current.slice(bounds.closeEnd);
      changed = true;
      break;
    }

    if (!changed) {
      break;
    }
  }

  return current;
}

function removeContentHeaderDivs(html: string): string {
  return replaceMatchingDivs(
    html,
    (segment, openingTag) =>
      /display\s*:\s*flex/iu.test(openingTag)
      && htmlToComparableText(segment).replace(/^📖\s*/u, "").trim() === "תוכן השיעור",
    () => "",
  );
}

function unwrapSafrutContentBodyDivs(html: string): string {
  return replaceMatchingDivs(
    html,
    (_segment, openingTag) => /border-right\s*:\s*4px\s+solid\s+#a33535/iu.test(openingTag),
    (innerHtml) => innerHtml,
  );
}

function unwrapSafrutContentShellDivs(html: string): string {
  return replaceMatchingDivs(
    html,
    (_segment, openingTag) =>
      /data-(?:classe-default-typography|safrut5781-content-design)=["']1["']/iu.test(openingTag),
    (innerHtml) => innerHtml,
  );
}

function stripLegacyClasseContentShells(html: string): string {
  return String(html ?? "")
    .replace(/\sclass=(["'])(?:formatHeader\d+|MsoNormal|Normal|classe-[\w-]+)(?:\s+[^"']*)?\1/giu, "")
    .replace(/<table\b[^>]*>/giu, "<div>")
    .replace(/<\/table>/giu, "</div>")
    .replace(/<tbody\b[^>]*>|<\/tbody>/giu, "")
    .replace(/<tr\b[^>]*>/giu, "<div>")
    .replace(/<\/tr>/giu, "</div>")
    .replace(/<td\b[^>]*>/giu, "<div>")
    .replace(/<\/td>/giu, "</div>")
    .replace(/\s(?:bgcolor|background|border|cellpadding|cellspacing|width|height|align|valign)=(["'])[\s\S]*?\1/giu, "")
    .replace(/<p\b([^>]*)>\s*<br\s*\/?>\s*<\/p>/giu, "")
    .replace(/\sdata-mce-(?:src|style)=(["'])[\s\S]*?\1/giu, "");
}

function stripKnownContentWrappers(html: string): string {
  let cleaned = String(html ?? "")
    .replace(/<link\b[^>]*fonts\.googleapis\.com\/css2\?family=Assistant[^>]*>/giu, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, "")
    .trim();

  cleaned = removeContentHeaderDivs(cleaned);
  cleaned = unwrapSafrutContentShellDivs(cleaned);
  cleaned = removeContentHeaderDivs(cleaned);
  cleaned = unwrapSafrutContentBodyDivs(cleaned);
  cleaned = removeContentHeaderDivs(cleaned);

  return cleaned
    .replace(
      /<div\b(?=[^>]*class=(["'])[^"']*\bembedded-iframe-container\b[^"']*\1)[^>]*>\s*<div\b[^>]*>\s*(<a\b(?=[^>]*class=(["'])[^"']*\bsafrut5781-source-link\b[^"']*\3)[\s\S]*?<\/a>)\s*<\/div>\s*<\/div>/giu,
      "$2",
    )
    .replace(/<(?:p|div)\b[^>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/(?:p|div)>/giu, "")
    .replace(/(?:<br\s*\/?>\s*){3,}/giu, "<br><br>")
    .trim();
}

function buildDefaultTypographyHtml(html: string): string {
  const cleaned = normalizeContentMedia(
    stripLegacyClasseContentShells(stripInlineTypography(stripKnownContentWrappers(html))),
  ).trim();
  if (!cleaned) {
    return "";
  }

  return `${ASSISTANT_FONT_LINK}
${SAFRUT_5781_CONTENT_STYLE}
<div class="safrut5781-content-page" dir="rtl" data-safrut5781-content-design="1" style="${DEFAULT_TYPOGRAPHY_STYLE} direction: rtl; text-align: right; max-width: 900px; margin: 26px auto; color: #1e293b;">
  <div style="border-right: 4px solid #a33535; background: #ffffff; padding: 22px 26px; border-radius: 16px; box-shadow: 0 10px 24px rgba(15, 23, 42, 0.06); overflow-wrap: anywhere;">
    ${cleaned}
  </div>
</div>`;
}

function decodeBasicEntities(value: string): string {
  return String(value ?? "")
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, "\"")
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">");
}

function htmlToComparableText(html: string): string {
  return decodeBasicEntities(html)
    .replace(/<script[\s\S]*?<\/script>/giu, " ")
    .replace(/<style[\s\S]*?<\/style>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeContentHtmlForDedupe(html: string): string {
  return decodeBasicEntities(html)
    .replace(/\s(?:id|data-[\w:-]+)=(["'])[\s\S]*?\1/giu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function hasEmbeddedMediaOrLink(html: string): boolean {
  return /<(?:img|iframe|video|audio|object|embed|a)\b/iu.test(html);
}

function isClasseDictionaryPlaceholderPage(
  rawHtml: string,
  pageItems: SyncSplitScreenItem[],
): boolean {
  if (pageItems.length === 0 || !pageItems.every((item) => item.widgetType === "splitScreen")) {
    return false;
  }

  const comparableText = htmlToComparableText(rawHtml);
  if (comparableText.length > 0) {
    return false;
  }

  return /glishatRooachDictionary\.html|gdWv7bNbZtgGzOL\.png/iu.test(rawHtml);
}

export function buildContentPageHtml(page: SyncSplitScreenPage): string {
  return buildDefaultTypographyHtml(page.items.map((item) => item.html).join("\n"));
}

function deriveContentPageName(
  page: SyncSplitScreenPage | null,
  pageNumber: number,
  options?: {
    lessonNumber?: string | number | null;
    lessonTitle?: string | null;
    pageCount?: number;
  },
): string {
  const lessonNumber =
    options?.lessonNumber !== null && options?.lessonNumber !== undefined
      ? String(options.lessonNumber).trim()
      : "";
  const lessonTitle = String(options?.lessonTitle ?? "").replace(/\s+/g, " ").trim();
  const prefix = [lessonNumber ? `${lessonNumber}.` : "", lessonTitle].filter(Boolean).join(" ");
  const pageLabel =
    page && page.items.length > 0 && page.items.every((item) => item.widgetType === "splitScreen")
      ? "השיר"
      : "תוכן";
  const suffix =
    (options?.pageCount ?? 0) > 1 || !prefix ? `${pageLabel} ${pageNumber}` : pageLabel;
  const name = prefix ? `${prefix} - ${suffix}` : suffix;

  if (name.length <= 120) {
    return name;
  }

  return `${name.slice(0, 119).trim()}…`;
}

export function buildWorksheetContentSyncPages(
  pages: SyncSplitScreenPage[],
  options?: WorksheetContentSyncOptions,
): WorksheetContentSyncPage[] {
  const pagesByNumber = new Map<number, string[]>();
  const pageItemsByNumber = new Map<number, SyncSplitScreenItem[]>();
  const allowedPageNumbers = options?.allowedPageNumbers
    ? new Set(
        Array.from(options.allowedPageNumbers).filter(
          (pageNumber) => Number.isInteger(pageNumber) && pageNumber >= 1,
        ),
      )
    : null;

  pages
    .slice()
    .sort((left, right) => left.pageNumber - right.pageNumber)
    .forEach((page) => {
      const normalizedItems = page.items
        .map((item) => ({
          ...item,
          html: normalizeContentItemHtmlForContentPage(item),
        }))
        .filter((item) => item.html.trim());
      const pageHtml = normalizedItems.map((item) => item.html).join("\n").trim();
      if (!pageHtml) {
        return;
      }

      const existing = pagesByNumber.get(page.pageNumber) ?? [];
      existing.push(pageHtml);
      pagesByNumber.set(page.pageNumber, existing);
      pageItemsByNumber.set(page.pageNumber, [
        ...(pageItemsByNumber.get(page.pageNumber) ?? []),
        ...normalizedItems,
      ]);
    });

  const sortedPages = Array.from(pagesByNumber.entries())
    .sort(([leftPage], [rightPage]) => leftPage - rightPage);
  const filteredPagesBeforeDedupe = sortedPages.filter(
    ([pageNumber]) =>
      !allowedPageNumbers
      || allowedPageNumbers.size === 0
      || allowedPageNumbers.has(pageNumber),
  );
  const seenContentHtml = new Set<string>();
  const filteredPages = filteredPagesBeforeDedupe.filter(([pageNumber, htmlChunks]) => {
    const rawHtml = htmlChunks.join("\n").trim();
    if (!rawHtml) {
      return false;
    }
    const pageItems = pageItemsByNumber.get(pageNumber) ?? [];

    if (isClasseDictionaryPlaceholderPage(rawHtml, pageItems)) {
      return false;
    }

    if (options?.skipShortTextOnlyPages) {
      const minTextLength = Math.max(1, options.minTextLengthForTextOnlyPage ?? 80);
      const textLength = htmlToComparableText(rawHtml).length;
      const isTextOnly =
        pageItems.length > 0
        && pageItems.every((item) => item.widgetType === "textParagraph1Question");

      if (isTextOnly && !hasEmbeddedMediaOrLink(rawHtml) && textLength < minTextLength) {
        return false;
      }
    }

    if (options?.dedupeContentHtml) {
      const normalizedHtml = normalizeContentHtmlForDedupe(rawHtml);
      if (seenContentHtml.has(normalizedHtml)) {
        return false;
      }
      seenContentHtml.add(normalizedHtml);
    }

    return true;
  });
  const sequentialPageNumbers = new Map(
    filteredPages.map(([pageNumber], index) => [pageNumber, index + 1]),
  );
  const shouldPreserveSourcePageNumbers =
    options?.preserveSourcePageNumbers === true || !allowedPageNumbers;

  return filteredPages.map(([pageNumber, htmlChunks]) => {
    const page = pages.find((candidate) => candidate.pageNumber === pageNumber) ?? null;
    const worksheetPageNumber = shouldPreserveSourcePageNumbers
      ? pageNumber
      : sequentialPageNumbers.get(pageNumber) ?? pageNumber;

    return {
      pageNumber: worksheetPageNumber,
      contentName: deriveContentPageName(page, worksheetPageNumber, {
        lessonNumber: options?.lessonNumber,
        lessonTitle: options?.lessonTitle,
        pageCount: filteredPages.length,
      }),
      contentHtml: buildDefaultTypographyHtml(htmlChunks.join("\n")),
    };
  });
}

export function extractModuleQuestionPageNumbers(moduleXml: string): Set<number> {
  const normalizedXml = moduleXml.trim();
  if (!normalizedXml) {
    return new Set();
  }

  return new Set(
    Array.from(
      normalizedXml.matchAll(
        /<name>\s*<text>([\s\S]*?)<\/text>\s*<\/name>/giu,
      ),
    )
      .map((match) =>
        (match[1] ?? "")
          .replace(/^<!\[CDATA\[/u, "")
          .replace(/\]\]>$/u, ""),
      )
      .map((questionName) => parseQuestionPlacement(questionName).pageNumber)
      .filter((pageNumber): pageNumber is number => pageNumber !== null),
  );
}

export function buildMergedPageContentHtml(pages: WorksheetContentSyncPage[]): string {
  return pages
    .map((page) => page.contentHtml.trim())
    .filter(Boolean)
    .join("\n");
}
