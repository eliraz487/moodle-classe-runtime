import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { JSDOM } from "jsdom";
import {
  renderPayloadToHtmlItems,
  type Payload,
  type RenderedItem,
} from "../class-e-to-html/renderPayloadToHtml";
import { normalizeHtmlBlockSpacing } from "../class-e-shared/htmlUtils";
import {
  buildQuestionContainerHtml,
  createModuleXmlFromQuizEntries,
  createModuleXmlFromClasseHtml,
  createQuizItemFromRenderedItem,
  normalizeHtmlTypography,
} from "../class-e-to-xmlModule/CreateModuleXml";
import { createDescriptionQuestion } from "../class-e-to-xmlModule/description";
import {
  isClasseLibrary3Dataset,
  isClasseLibrary3TeacherGuideLesson,
  resolveClasseLibrary3SplitOverrideMode,
} from "./classe-library-3-split-policy";
import type { RenderBody, SplitOptions } from "./dto/render-request.dto";
import {
  buildSplitScreenXml,
  type SplitScreenXmlItem,
  type SplitScreenXmlPage,
} from "./split-screen-xml";

type IndexedRenderedItem = {
  sourcePayloadIndex: number;
  item: RenderedItem;
};

type RenderCollection = {
  indexedItems: IndexedRenderedItem[];
  pageNumbers: Map<string, number>;
};

type RecordLike = Record<string, unknown>;

type RenderRequestMeta = {
  datasetId?: string;
  lessonId?: string;
  lessonName?: string;
  lessonSectionType?: string;
  lessonSectionTypeKey?: string;
  sectionKind?: string;
  unitId?: string;
};

type ClasseLibrary3SlideBucket = {
  contentItems: IndexedRenderedItem[];
  questionItems: IndexedRenderedItem[];
  slide: number;
  sourcePayloadIndex: number;
};

type ClasseLibrary3SplitPagePlan = {
  contentSourceSlides: number[];
  pageNumber: number;
  questionSlide: number;
  sourcePayloadIndex: number;
};

type ClasseLibrary3TerminalDescriptionPlan = {
  pageNumber: number;
  sourceSlides: number[];
};

type ClasseLibrary3QuestionFlowPlan = {
  questionPageNumbers: Map<string, number>;
  splitPages: ClasseLibrary3SplitPagePlan[];
  terminalDescription: ClasseLibrary3TerminalDescriptionPlan | null;
};

type ClasseExternalActivityType = "choice" | "forum" | "stickynotes" | "wordcloud";

type ClasseExternalActivityKind =
  | "forum"
  | "stickynotes"
  | "survey"
  | "wordcloud";

type ClasseExternalActivityConfig = {
  activityKind: ClasseExternalActivityKind;
  activityLabel: string;
  activityType: ClasseExternalActivityType;
  buttonColor: string;
  buttonIcon: string;
  buttonText: string;
  fallbackPrompt: string;
  noticeText: string;
  options?: string[];
};

const CLASSE_DEFAULT_TEXT_STYLE =
  "font-family: 'Assistant', 'Segoe UI', Arial, sans-serif; font-size: 1.125rem; line-height: 1.7;";

const CLASSE_LIBRARY_3_DATASET_ID = "classe-library-3";
const CLASSE_EXTERNAL_ACTIVITY_PLACEHOLDER_PREFIX = "__CLASSE_EXTERNAL_ACTIVITY_URL_";

const EXPLICIT_QUESTION_ITEM_TYPES = new Set<RenderedItem["type"]>([
  "americanQuestion",
  "cloudTag",
  "groupMatchQuestion",
  "markerQuestion",
  "objectPlacement",
  "sharedTable",
  "stickyNotes",
  "studentItemMatchQuestion",
  "studentLikeDislike",
  "studentOpenQuestion",
  "studentSekerQuestion",
  "studentSekerSlider",
  "textSelection_27",
  "tricider",
  "wordBankWidget",
]);

const CLASSE_LIBRARY_3_CONTEXT_SPLIT_ITEM_TYPES = new Set<RenderedItem["type"]>([
  "americanQuestion",
  "groupMatchQuestion",
  "objectPlacement",
  "sharedTable",
  "studentItemMatchQuestion",
  "studentOpenQuestion",
  "studentSekerQuestion",
  "studentSekerSlider",
  "textSelection_27",
  "wordBankWidget",
]);

@Injectable()
export class ClasseLibrary3RenderService {
  private readonly logger = new Logger(ClasseLibrary3RenderService.name);

  shouldHandle(request: RenderBody): boolean {
    return isClasseLibrary3Dataset(this.resolveRequestMeta(request).datasetId);
  }

  async renderModuleXml(
    request: RenderBody,
    queryCategory?: string,
  ): Promise<string> {
    const payloads = this.normalizePayloads(request);
    const requestMeta = this.resolveRequestMeta(request);
    const category = this.resolveCategory(request, queryCategory);

    if (!isClasseLibrary3Dataset(requestMeta.datasetId)) {
      throw new BadRequestException("Classe library 3 renderer received a non-library-3 request");
    }

    const { indexedItems } = await this.collectRenderedItems(
      payloads,
      {
        pageStartIndex: 1,
        includeAreaOne: true,
      },
      true,
      requestMeta,
    );

    if (isClasseLibrary3TeacherGuideLesson(requestMeta)) {
      return this.buildTeacherGuideModuleXml(indexedItems, category);
    }

    const flow = this.buildQuestionFlow(indexedItems, requestMeta, 1);
    if (this.resolveDebug(request)) {
      const questionPagePairs = Array.from(flow.questionPageNumbers.entries()).map(
        ([slide, page]) => `${slide}->${page}`,
      );
      this.logger.debug(
        `renderModuleXml payloads=${payloads.length} renderedItems=${indexedItems.length} category=${category}`,
      );
      this.logger.debug(`renderModuleXml questionSlideToPage=${questionPagePairs.join(", ")}`);
    }

    return this.buildStudentModuleXml(indexedItems, flow, category, requestMeta);
  }

  async renderSplitScreenXml(request: RenderBody): Promise<string> {
    const payloads = this.normalizePayloads(request);
    const requestMeta = this.resolveRequestMeta(request);
    const options = this.resolveSplitOptions(request);

    if (!isClasseLibrary3Dataset(requestMeta.datasetId)) {
      throw new BadRequestException("Classe library 3 renderer received a non-library-3 request");
    }

    const { indexedItems } = await this.collectRenderedItems(
      payloads,
      {
        ...options,
        includeAreaOne: true,
      },
      true,
      requestMeta,
    );

    const pages = isClasseLibrary3TeacherGuideLesson(requestMeta)
      ? this.buildTeacherGuideSplitPages(indexedItems, options.pageStartIndex)
      : this.buildSplitPages(indexedItems, requestMeta, options.pageStartIndex);

    if (this.resolveDebug(request)) {
      this.logger.debug(
        `renderSplitScreenXml payloads=${payloads.length} pages=${pages.length} startIndex=${options.pageStartIndex}`,
      );
    }

    return buildSplitScreenXml(pages);
  }

  async renderLessonArtifacts(
    request: RenderBody,
    queryCategory?: string,
  ): Promise<{ moduleXml: string; splitXml: string }> {
    const payloads = this.normalizePayloads(request);
    const requestMeta = this.resolveRequestMeta(request);
    const category = this.resolveCategory(request, queryCategory);
    const options = this.resolveSplitOptions(request);

    if (!isClasseLibrary3Dataset(requestMeta.datasetId)) {
      throw new BadRequestException("Classe library 3 renderer received a non-library-3 request");
    }

    const { indexedItems } = await this.collectRenderedItems(
      payloads,
      {
        ...options,
        includeAreaOne: true,
      },
      true,
      requestMeta,
    );

    if (isClasseLibrary3TeacherGuideLesson(requestMeta)) {
      const [moduleXml, splitXml] = await Promise.all([
        this.buildTeacherGuideModuleXml(indexedItems, category),
        Promise.resolve(
          buildSplitScreenXml(
            this.buildTeacherGuideSplitPages(indexedItems, options.pageStartIndex),
          ),
        ),
      ]);
      return { moduleXml, splitXml };
    }

    const flow = this.buildQuestionFlow(indexedItems, requestMeta, 1);
    const moduleXml = await this.buildStudentModuleXml(
      indexedItems,
      flow,
      category,
      requestMeta,
    );
    const splitXml = buildSplitScreenXml(
      this.buildSplitPages(
        indexedItems,
        requestMeta,
        options.pageStartIndex,
        flow,
      ),
    );

    return { moduleXml, splitXml };
  }

  private async collectRenderedItems(
    payloads: Payload[],
    options: SplitOptions,
    preservePayloadOrder = false,
    requestMeta: RenderRequestMeta = {},
  ): Promise<RenderCollection> {
    const indexedItems: IndexedRenderedItem[] = [];
    const datasetId = requestMeta.datasetId ?? CLASSE_LIBRARY_3_DATASET_ID;

    for (const [sourcePayloadIndex, payload] of payloads.entries()) {
      const renderedItems = await renderPayloadToHtmlItems(payload, {
        datasetId,
      });

      renderedItems.forEach((item) => {
        if (!options.includeAreaOne && item.area === 1) {
          return;
        }

        const normalizedItem = this.normalizeRenderedItem(item);
        indexedItems.push({
          sourcePayloadIndex,
          item: normalizedItem,
        });
      });
    }

    if (indexedItems.length === 0) {
      throw new BadRequestException("No renderable items were found");
    }

    if (!preservePayloadOrder) {
      indexedItems.sort((left, right) => {
        if (left.item.slide !== right.item.slide) {
          return left.item.slide - right.item.slide;
        }

        if (left.sourcePayloadIndex !== right.sourcePayloadIndex) {
          return left.sourcePayloadIndex - right.sourcePayloadIndex;
        }

        if (left.item.area !== right.item.area) {
          return left.item.area - right.item.area;
        }

        if (left.item.index !== right.item.index) {
          return left.item.index - right.item.index;
        }

        const widgetOrder = this.compareWidgetIds(
          left.item.widgetId,
          right.item.widgetId,
        );
        if (widgetOrder !== 0) {
          return widgetOrder;
        }

        return String(left.item.id).localeCompare(String(right.item.id));
      });
    }

    const pageNumbers = new Map<string, number>();
    let currentPage = options.pageStartIndex - 1;

    indexedItems.forEach(({ item }) => {
      const key = this.pageKey(item.slide);

      if (!pageNumbers.has(key)) {
        currentPage += 1;
        pageNumbers.set(key, currentPage);
      }
    });

    return { indexedItems, pageNumbers };
  }

  private buildSplitPages(
    indexedItems: IndexedRenderedItem[],
    requestMeta: RenderRequestMeta,
    pageStartIndex: number,
    flow = this.buildQuestionFlow(indexedItems, requestMeta, pageStartIndex),
  ): SplitScreenXmlPage[] {
    const slideBuckets = this.buildSlideBuckets(indexedItems, requestMeta);
    const splitItemsBySlide = this.buildSplitItemsBySlide(slideBuckets);

    return flow.splitPages
      .map((pagePlan): SplitScreenXmlPage | null => {
        const items = pagePlan.contentSourceSlides.flatMap((slide) =>
          (splitItemsBySlide.get(slide) ?? []).map((item) => ({
            ...item,
            id: `${item.id}::page-${pagePlan.pageNumber}::slide-${slide}`,
          })),
        );

        if (items.length === 0) {
          return null;
        }

        return {
          pageNumber: pagePlan.pageNumber,
          sourcePayloadIndex: pagePlan.sourcePayloadIndex,
          sourceSlide: pagePlan.questionSlide,
          items,
        };
      })
      .filter((page): page is SplitScreenXmlPage => page !== null)
      .sort(
        (left, right) =>
          left.pageNumber - right.pageNumber ||
          left.sourcePayloadIndex - right.sourcePayloadIndex ||
          left.sourceSlide - right.sourceSlide,
      );
  }

  private normalizeRenderedItem(item: RenderedItem): RenderedItem {
    if (item.type === "studentOpenQuestion") {
      return {
        ...item,
        normalHtml: normalizeHtmlBlockSpacing(item.normalHtml, {
          removeImages: true,
        }),
      } as RenderedItem;
    }

    if (item.type !== "splitScreen") {
      return item;
    }

    const normalHtml = this.normalizeSplitScreenHtml(item.normalHtml);
    if (normalHtml === item.normalHtml) {
      return item;
    }

    return {
      ...item,
      normalHtml,
    } as RenderedItem;
  }

  private normalizeSplitScreenHtml(html: string): string {
    if (!html.trim()) {
      return html;
    }

    try {
      const dom = new JSDOM(`<body>${html}</body>`);
      const { document } = dom.window;

      document.querySelectorAll("[data-mce-src], [data-mce-href], [data-mce-style], [data-uw-rm-alt-original]").forEach((element) => {
        element.removeAttribute("data-mce-src");
        element.removeAttribute("data-mce-href");
        element.removeAttribute("data-mce-style");
        element.removeAttribute("data-uw-rm-alt-original");
      });

      document.querySelectorAll("img").forEach((image) => {
        image.setAttribute(
          "style",
          this.mergeInlineStyle(
            this.removeInlineStyleProperties(image.getAttribute("style"), [
              "float",
            ]),
            "max-width: 100%; height: auto; display: block; margin: 0 auto; border-radius: 8px;",
          ),
        );

        if (!image.getAttribute("alt")?.trim()) {
          image.setAttribute("alt", "תוכן חזותי");
        }
      });

      document.querySelectorAll("a").forEach((anchor) => {
        const hasImage = anchor.querySelector("img") !== null;
        const text = this.normalizePlainText(anchor.textContent ?? "");
        if (hasImage && !text) {
          anchor.setAttribute(
            "style",
            this.mergeInlineStyle(
              anchor.getAttribute("style"),
              "display: block; text-align: center;",
            ),
          );
        }
      });

      Array.from(document.body.querySelectorAll("p, div")).forEach((element) => {
        const hasMedia = element.querySelector("img, iframe, video, audio, object, embed") !== null;
        const text = this.normalizePlainText(element.textContent ?? "");
        if (!hasMedia && !text) {
          element.remove();
        }
      });

      return document.body.innerHTML.trim();
    } catch {
      return html;
    }
  }

  private removeInlineStyleProperties(
    style: string | null,
    propertyNames: string[],
  ): string {
    const propertyNameSet = new Set(propertyNames.map((name) => name.toLowerCase()));
    return String(style ?? "")
      .split(";")
      .map((declaration) => declaration.trim())
      .filter((declaration) => {
        const property = declaration.split(":")[0]?.trim().toLowerCase();
        return property ? !propertyNameSet.has(property) : false;
      })
      .join("; ");
  }

  private mergeInlineStyle(existingStyle: string | null, styleToAppend: string): string {
    const normalized = String(existingStyle ?? "").trim();
    if (!normalized) {
      return styleToAppend;
    }

    return `${normalized}${normalized.endsWith(";") ? "" : ";"} ${styleToAppend}`;
  }

  private normalizePlainText(value: string): string {
    return String(value ?? "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  private applyExternalActivityLink(item: RenderedItem): RenderedItem {
    const config = this.resolveExternalActivityConfig(item);
    if (!config) {
      return item;
    }

    const promptHtml = this.resolveExternalActivityPromptHtml(item, config);

    return {
      ...item,
      normalHtml: this.buildExternalActivityLinkHtml(item, config, promptHtml),
    } as RenderedItem;
  }

  private isAiSurveyItem(item: RenderedItem): boolean {
    if (
      item.type !== "studentLikeDislike" &&
      item.type !== "studentSekerQuestion" &&
      item.type !== "studentSekerSlider"
    ) {
      return false;
    }

    const options = this.resolveExternalActivityOptions(item);
    const combinedText = this.normalizePlainText([
      item.title,
      this.htmlToPlainText(item.normalHtml),
      options.join(" "),
    ].join(" "));
    const hasAiUsageLanguage =
      /בינה\s+מלאכותית/u.test(combinedText) ||
      /כלי\s+בינה/u.test(combinedText) ||
      /\bAI\b/iu.test(combinedText);
    if (!hasAiUsageLanguage) {
      return false;
    }

    return true;
  }

  private isAiRouteSurveyItem(item: RenderedItem): boolean {
    if (!this.isAiSurveyItem(item)) {
      return false;
    }

    const options = this.resolveExternalActivityOptions(item);
    const combinedText = this.normalizePlainText([
      item.title,
      this.htmlToPlainText(item.normalHtml),
      options.join(" "),
    ].join(" "));

    return (
      /שתי\s+אפשרויות/u.test(combinedText) &&
      /מסלול\s+ראשון/u.test(combinedText) &&
      /מסלול\s+שני/u.test(combinedText)
    );
  }

  private isNoAiDeclarationSurveyItem(item: RenderedItem): boolean {
    if (!this.isAiSurveyItem(item) || this.isAiRouteSurveyItem(item)) {
      return false;
    }

    const options = this.resolveExternalActivityOptions(item);
    const combinedText = this.normalizePlainText([
      item.title,
      this.htmlToPlainText(item.normalHtml),
      options.join(" "),
    ].join(" "));

    return (
      /מתחייב(?:ים)?\s+שלא\s+השתמש/u.test(combinedText) ||
      /לא\s+השתמש/u.test(combinedText) ||
      /שלא\s+השתמש/u.test(combinedText) ||
      /אין\s+להשתמש/u.test(combinedText) ||
      /ללא\s+שימוש/u.test(combinedText)
    );
  }

  private resolveExternalActivityConfig(
    item: RenderedItem,
  ): ClasseExternalActivityConfig | null {
    if (this.isAiSurveyItem(item)) {
      return null;
    }

    if (item.type === "cloudTag") {
      return {
        activityKind: "wordcloud",
        activityLabel: "ענן מילים",
        activityType: "wordcloud",
        buttonColor: "#832BAB",
        buttonIcon: "☁️",
        buttonText: "מעבר לענן מילים",
        fallbackPrompt: "הוסיפו מילים לענן המילים.",
        noticeText: "ענן המילים ייפתח בלשונית חדשה. לאחר הוספת המילים יש לחזור ללשונית זאת.",
      };
    }

    if (item.type === "stickyNotes") {
      return {
        activityKind: "stickynotes",
        activityLabel: "לוח פתקים",
        activityType: "stickynotes",
        buttonColor: "#2522C3",
        buttonIcon: "📄",
        buttonText: "מעבר ללוח הפתקים",
        fallbackPrompt: "הוסיפו פתק ללוח הפתקים.",
        noticeText: "לוח הפתקים ייפתח בלשונית חדשה. לאחר הוספת הפתק יש לחזור ללשונית זאת.",
      };
    }

    if (
      item.type === "tricider" ||
      item.type === "studentLikeDislike" ||
      item.type === "studentSekerQuestion" ||
      item.type === "studentSekerSlider"
    ) {
      return {
        activityKind: item.type === "tricider" ? "forum" : "survey",
        activityLabel: item.type === "tricider" ? "פורום" : "סקר",
        activityType: item.type === "tricider" ? "forum" : "choice",
        buttonColor: item.type === "tricider" ? "#AE641E" : "#268731",
        buttonIcon: item.type === "tricider" ? "💬" : "📊",
        buttonText: item.type === "tricider" ? "מעבר לפורום" : "מעבר לסקר",
        fallbackPrompt:
          item.type === "tricider"
            ? "הוסיפו את דעתכם לפורום."
            : "בחרו את התשובה המתאימה לכם בסקר.",
        noticeText:
          item.type === "tricider"
            ? "הפורום ייפתח בלשונית חדשה. לאחר כתיבת הדעה יש לחזור ללשונית זאת."
            : "הסקר ייפתח בלשונית חדשה. לאחר שמירת הבחירה יש לחזור ללשונית זאת.",
        options:
          item.type === "tricider"
            ? undefined
            : this.resolveExternalActivityOptions(item),
      };
    }

    return null;
  }

  private resolveExternalActivityPromptHtml(
    item: RenderedItem,
    config: ClasseExternalActivityConfig,
  ): string {
    const normalized = normalizeHtmlBlockSpacing(item.normalHtml, {
      removeImages: true,
    }).trim();

    if (normalized) {
      return normalized;
    }

    const fallback = this.stripPageQuestionPrefix(item.title) || config.fallbackPrompt;
    return `<p>${this.escapeHtml(fallback)}</p>`;
  }

  private buildExternalActivityLinkHtml(
    item: RenderedItem,
    config: ClasseExternalActivityConfig,
    promptHtml: string,
  ): string {
    const sourceItemId = String(item.id);
    const placeholder = this.buildExternalActivityPlaceholder(sourceItemId);
    const activityName = this.buildExternalActivityName(item, config, promptHtml);
    const activityPromptHtml = this.buildExternalActivityPromptHtml(item, promptHtml);
    const questionNumber = this.extractQuestionNumber(item.title);
    const numberedPromptHtml = this.buildExternalActivityNumberedPromptHtml(
      questionNumber,
      promptHtml,
    );
    const optionsAttribute = config.options?.length
      ? `\n  data-classe-external-options="${this.escapeAttr(JSON.stringify(config.options))}"`
      : "";

    return `<link href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;700;800&display=swap" rel="stylesheet">

<div
  dir="rtl"
  data-classe-external-activity="${this.escapeAttr(config.activityType)}"
  data-classe-external-kind="${this.escapeAttr(config.activityKind)}"
  data-classe-external-label="${this.escapeAttr(config.activityLabel)}"
  data-classe-external-name="${this.escapeAttr(activityName)}"
  data-classe-external-placeholder="${this.escapeAttr(placeholder)}"
  data-classe-source-item-id="${this.escapeAttr(sourceItemId)}"${optionsAttribute}
  style="${CLASSE_DEFAULT_TEXT_STYLE} max-width: 800px; margin: 30px auto; padding: 20px; direction: rtl; text-align: right; color: #1e293b;">
  <div data-classe-external-prompt="1" style="font-size: 1.125rem; line-height: 1.7; margin-bottom: 25px; text-align: right;">
    ${numberedPromptHtml}
  </div>
  <div data-classe-external-activity-prompt="1" style="display: none !important;">
    ${activityPromptHtml}
  </div>

  <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; padding: 15px 20px; border-radius: 12px; margin-bottom: 35px; box-shadow: 0 2px 8px rgba(0,0,0,0.02);">
    <div style="display: flex; align-items: flex-start; gap: 10px;">
      <span style="font-size: 1.25rem;">👈</span>
      <div style="font-size: 1.125rem; line-height: 1.5;">
        <strong>שימו לב:</strong><br>
        ${this.escapeHtml(config.noticeText)}
      </div>
    </div>
  </div>

  <div class="moodle-button-wrapper" style="text-align: right;">
    <a href="${this.escapeAttr(placeholder)}"
       target="_blank"
       rel="noopener noreferrer"
       title="${this.escapeAttr(config.buttonText)}"
       style="display: inline-flex; align-items: center; justify-content: center; padding: 14px 32px; background-color: ${config.buttonColor}; color: #ffffff !important; text-decoration: none !important; border-radius: 50px; font-size: 1.125rem; font-weight: bold; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18); transition: all 0.2s ease; cursor: pointer;">
      <span style="margin-left: 12px; font-size: 1.25rem;">${config.buttonIcon}</span>
      ${this.escapeHtml(config.buttonText)}
    </a>
  </div>
</div>`;
  }

  private buildExternalActivityNumberedPromptHtml(
    questionNumber: number,
    promptHtml: string,
  ): string {
    const promptBodyHtml = this.normalizeExternalActivityInlinePromptHtml(promptHtml);
    return `<div data-classe-external-numbered-prompt="1" style="display: flex; align-items: flex-start; gap: 6px; direction: rtl; text-align: right;">
      <span style="font-weight: 800; color: #111827; line-height: 1.7; flex: 0 0 auto;">${questionNumber}.</span>
      <div style="flex: 1; min-width: 0; text-align: right;">${promptBodyHtml}</div>
    </div>`;
  }

  private normalizeExternalActivityInlinePromptHtml(promptHtml: string): string {
    const normalized = normalizeHtmlTypography(promptHtml);
    const dom = new JSDOM(`<body><div id="__external_prompt__">${normalized}</div></body>`);
    const root = dom.window.document.getElementById("__external_prompt__");
    if (!root) {
      return normalized;
    }

    root
      .querySelectorAll("link[href*='fonts.googleapis.com'][href*='Assistant']")
      .forEach((node) => node.parentNode?.removeChild(node));

    this.stripClassePromptSourceStyling(root);
    this.unwrapSingleCellPromptTables(root);

    root.querySelectorAll("[align]").forEach((node) => {
      if ((node.getAttribute("align") ?? "").toLowerCase() === "center") {
        node.removeAttribute("align");
      }
    });

    root.querySelectorAll("[style]").forEach((node) => {
      const currentStyle = node.getAttribute("style") ?? "";
      const cleanedStyle = currentStyle
        .replace(/text-align\s*:\s*center\s*;?/gi, "")
        .replace(/;;+/g, ";")
        .replace(/^\s*;\s*|\s*;\s*$/g, "")
        .trim();
      if (cleanedStyle) {
        node.setAttribute("style", cleanedStyle);
      } else {
        node.removeAttribute("style");
      }
    });

    const typographyWrapper = root.querySelector("[data-classe-default-typography]");
    if (typographyWrapper) {
      typographyWrapper.setAttribute(
        "style",
        this.mergeInlineStyle(
          typographyWrapper.getAttribute("style"),
          "text-align: right; margin: 0;",
        ),
      );
    }

    const firstBlock = root.querySelector("p, div, ul, ol");
    if (firstBlock) {
      firstBlock.setAttribute(
        "style",
        this.mergeInlineStyle(firstBlock.getAttribute("style"), "margin-top: 0;"),
      );
    }

    return root.innerHTML.trim();
  }

  private stripClassePromptSourceStyling(root: Element): void {
    root
      .querySelectorAll(
        "[color], [face], [size], [bgcolor], [align], [class], [data-mce-style], [data-mce-bogus]",
      )
      .forEach((node) => {
        node.removeAttribute("color");
        node.removeAttribute("face");
        node.removeAttribute("size");
        node.removeAttribute("bgcolor");
        node.removeAttribute("align");
        node.removeAttribute("class");
        node.removeAttribute("data-mce-style");
        node.removeAttribute("data-mce-bogus");
      });

    root.querySelectorAll("font").forEach((fontElement) => {
      fontElement.replaceWith(...Array.from(fontElement.childNodes));
    });

    root.querySelectorAll("[style]").forEach((node) => {
      const cleanedStyle = this.cleanClassePromptInlineStyle(
        node.getAttribute("style") ?? "",
        node.tagName.toLowerCase(),
      );
      if (cleanedStyle) {
        node.setAttribute("style", cleanedStyle);
      } else {
        node.removeAttribute("style");
      }
    });
  }

  private cleanClassePromptInlineStyle(style: string, tagName: string): string {
    return String(style ?? "")
      .split(";")
      .map((declaration) => declaration.trim())
      .filter(Boolean)
      .filter((declaration) => {
        const property = declaration.split(":")[0]?.trim().toLowerCase();
        if (!property) {
          return false;
        }

        if (
          property === "color" ||
          property.endsWith("color") ||
          property.startsWith("background") ||
          property === "font" ||
          property.startsWith("font-") ||
          property === "line-height" ||
          property === "letter-spacing" ||
          property === "word-spacing" ||
          property === "text-align" ||
          property === "text-indent" ||
          property === "text-transform" ||
          property === "text-shadow" ||
          property === "text-decoration" ||
          property === "text-decoration-line" ||
          property.startsWith("border") ||
          property === "box-shadow" ||
          property === "outline" ||
          property.startsWith("outline-") ||
          property === "filter" ||
          property === "opacity"
        ) {
          return false;
        }

        if (
          tagName !== "img" &&
          (property === "display" ||
            property === "position" ||
            property === "top" ||
            property === "right" ||
            property === "bottom" ||
            property === "left" ||
            property === "float" ||
            property === "clear" ||
            property === "overflow" ||
            property === "transform" ||
            property === "direction" ||
            property === "unicode-bidi" ||
            property === "white-space" ||
            property.startsWith("margin") ||
            property.startsWith("padding") ||
            property === "width" ||
            property === "height" ||
            property === "min-width" ||
            property === "min-height" ||
            property === "max-width" ||
            property === "max-height" ||
            property.startsWith("flex") ||
            property.startsWith("grid") ||
            property === "gap")
        ) {
          return false;
        }

        return true;
      })
      .join("; ");
  }

  private unwrapSingleCellPromptTables(root: Element): void {
    root.querySelectorAll("table").forEach((table) => {
      const cells = Array.from(table.rows ?? []).flatMap((row) =>
        Array.from(row.cells ?? []),
      );
      if (cells.length !== 1) {
        return;
      }

      const block = root.ownerDocument.createElement("div");
      block.setAttribute(
        "style",
        [
          "margin: 0.75rem 0",
          "padding: 0",
          "direction: rtl",
          "text-align: right",
          "font-size: 1.125rem",
          "font-family: 'Assistant', 'Segoe UI', Arial, sans-serif",
          "line-height: 1.7",
          "color: #374151",
        ].join("; "),
      );

      Array.from(cells[0].childNodes).forEach((child) => {
        block.appendChild(child);
      });
      table.replaceWith(block);
    });
  }

  private resolveExternalActivityOptions(item: RenderedItem): string[] {
    const answers = (item as { answers?: Array<{ html?: string }> }).answers ?? [];
    const options: string[] = [];
    const seen = new Set<string>();

    for (const answer of answers) {
      const normalized = this.htmlToPlainText(String(answer?.html ?? ""));
      if (!normalized || seen.has(normalized)) {
        continue;
      }

      seen.add(normalized);
      options.push(normalized);
    }

    return options;
  }

  private buildExternalActivityPromptHtml(
    item: RenderedItem,
    promptHtml: string,
  ): string {
    return buildQuestionContainerHtml(
      item,
      this.extractQuestionNumber(item.title),
      promptHtml,
      undefined,
      { variant: "safrut5781" },
    );
  }

  private extractQuestionNumber(title: string): number {
    const match = title.match(/\bQuestion\s+(\d+)/i);
    const questionNumber = Number.parseInt(match?.[1] ?? "", 10);
    return Number.isFinite(questionNumber) && questionNumber > 0 ? questionNumber : 1;
  }

  private buildExternalActivityName(
    item: RenderedItem,
    config: ClasseExternalActivityConfig,
    promptHtml: string,
  ): string {
    const questionPrefix = item.title.match(/^(Page\s+\d+\s+-\s+Question\s+\d+)/i)?.[1] ?? "";
    const promptText =
      this.htmlToPlainText(promptHtml) ||
      this.stripPageQuestionPrefix(item.title) ||
      config.activityLabel;
    const baseName = questionPrefix
      ? `${questionPrefix} - ${config.activityLabel}: ${promptText}`
      : `${config.activityLabel}: ${promptText}`;

    return this.truncateText(baseName, 120);
  }

  private buildExternalActivityPlaceholder(sourceItemId: string): string {
    const safeId = sourceItemId.replace(/[^a-zA-Z0-9_-]/g, "_");
    return `${CLASSE_EXTERNAL_ACTIVITY_PLACEHOLDER_PREFIX}${safeId}__`;
  }

  private stripPageQuestionPrefix(value: string): string {
    return this.normalizePlainText(value).replace(
      /^Page\s+\d+\s+-\s+Question\s+\d+(?:\s+-\s+)?/i,
      "",
    );
  }

  private htmlToPlainText(html: string): string {
    try {
      const dom = new JSDOM(`<body>${html}</body>`);
      return this.normalizePlainText(dom.window.document.body.textContent ?? "");
    } catch {
      return this.normalizePlainText(html.replace(/<[^>]*>/g, " "));
    }
  }

  private resolveStudentQuestionHtml(
    item: RenderedItem,
    requestMeta: RenderRequestMeta,
  ): string {
    const split = this.extractClasseLibrary3QuestionContextSplit(
      item,
      requestMeta,
    );
    return split?.questionHtml ?? item.normalHtml;
  }

  private extractClasseLibrary3QuestionContextSplit(
    item: RenderedItem,
    requestMeta: RenderRequestMeta,
  ): { questionHtml: string } | null {
    if (!isClasseLibrary3Dataset(requestMeta.datasetId)) {
      return null;
    }

    if (!CLASSE_LIBRARY_3_CONTEXT_SPLIT_ITEM_TYPES.has(item.type)) {
      return null;
    }

    if (this.isExamLesson(requestMeta)) {
      return null;
    }

    const text = this.htmlToPlainText(item.normalHtml);
    if (text.length < 260) {
      return null;
    }

    const questionText = this.extractClasseLibrary3QuestionSentence(text);
    if (!questionText) {
      return null;
    }

    const offset = text.lastIndexOf(questionText);
    if (offset < 100) {
      return null;
    }

    return {
      questionHtml: `<p>${this.escapeHtml(questionText)}</p>`,
    };
  }

  private extractClasseLibrary3QuestionSentence(text: string): string | null {
    const normalized = this.normalizePlainText(text);
    if (!normalized) {
      return null;
    }

    const patterns = [
      /(?:האם|כיצד|מדוע|למה|איזו|איזה|אילו|מהי|מהו|מהם|מהן|מה)\s+[^?!.\u05C3]{12,220}[?]/gu,
      /(?:כתבו|כתבי|סמנו|סמני|השלימו|השלימי|התאימו|התאימי|מיינו|מייני|בחרו|בחרי|סדרו|סדרי|גררו|גררי|ענו|עני|ציינו|צייני|הסבירו|הסבירי|נמקו|נמקי)\s+[^?!.\u05C3]{12,220}[.?!]?/gu,
    ];

    let best: string | null = null;
    for (const pattern of patterns) {
      for (const match of normalized.matchAll(pattern)) {
        const candidate = this.normalizePlainText(match[0] ?? "");
        if (candidate.length >= 18) {
          best = candidate;
        }
      }
    }

    return best;
  }

  private truncateText(value: string, maxLength: number): string {
    const normalized = this.normalizePlainText(value);
    if (normalized.length <= maxLength) {
      return normalized;
    }

    return `${normalized.slice(0, maxLength - 1).trim()}…`;
  }

  private escapeHtml(value: string): string {
    return value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\"", "&quot;")
      .replaceAll("'", "&#39;");
  }

  private escapeAttr(value: string): string {
    return this.escapeHtml(value);
  }

  private buildQuestionFlow(
    indexedItems: IndexedRenderedItem[],
    requestMeta: RenderRequestMeta,
    pageStartIndex: number,
  ): ClasseLibrary3QuestionFlowPlan {
    const slides = this.buildSlideBuckets(indexedItems, requestMeta);
    const questionPageNumbers = new Map<string, number>();
    let nextPageNumber = pageStartIndex - 1;

    const nextQuestionPageByIndex = new Array<number | null>(slides.length).fill(null);
    let nextQuestionPage: number | null = null;

    for (let index = slides.length - 1; index >= 0; index -= 1) {
      nextQuestionPageByIndex[index] = nextQuestionPage;

      const slide = slides[index];
      if (slide && slide.questionItems.length > 0) {
        nextQuestionPage = 1;
      }
    }

    const splitPages: ClasseLibrary3SplitPagePlan[] = [];
    let activeQuestionPageNumber: number | null = null;
    let pendingContentSlides: number[] = [];
    const trailingDescriptionSlides: number[] = [];

    slides.forEach((slide, index) => {
      const hasContent = slide.contentItems.length > 0;
      const hasQuestion = slide.questionItems.length > 0;

      if (hasContent && !hasQuestion) {
        if (nextQuestionPageByIndex[index] !== null) {
          pendingContentSlides.push(slide.slide);
        } else {
          trailingDescriptionSlides.push(slide.slide);
        }
        return;
      }

      if (!hasQuestion) {
        return;
      }

      const mode =
        this.isExamLesson(requestMeta)
          ? "no-split"
          : resolveClasseLibrary3SplitOverrideMode(requestMeta, slide.slide) ??
            "carry-backward";
      const attachToPreviousPage = false;
      const pageNumber: number = attachToPreviousPage
        ? activeQuestionPageNumber!
        : nextPageNumber + 1;

      if (!attachToPreviousPage) {
        nextPageNumber = pageNumber;
        activeQuestionPageNumber = pageNumber;
      }

      questionPageNumbers.set(this.pageKey(slide.slide), pageNumber);

      let contentSourceSlides: number[] = [];

      if (mode !== "no-split") {
        if (pendingContentSlides.length > 0 && mode === "carry-backward") {
          contentSourceSlides = [...pendingContentSlides];
          if (hasContent) {
            contentSourceSlides.push(slide.slide);
          }
        } else if (hasContent) {
          contentSourceSlides = [slide.slide];
        }
      }

      if (contentSourceSlides.length > 0) {
        splitPages.push({
          pageNumber,
          questionSlide: slide.slide,
          contentSourceSlides,
          sourcePayloadIndex: slide.sourcePayloadIndex,
        });
      }

      if (pendingContentSlides.length > 0 && mode === "carry-backward") {
        pendingContentSlides = [];
      }
    });

    const unresolvedTrailingSlides = [
      ...pendingContentSlides,
      ...trailingDescriptionSlides,
    ];
    const terminalDescription =
      unresolvedTrailingSlides.length > 0
        ? {
            pageNumber: nextPageNumber + 1,
            sourceSlides: unresolvedTrailingSlides,
          }
        : null;

    return {
      questionPageNumbers,
      splitPages,
      terminalDescription,
    };
  }

  private buildSlideBuckets(
    indexedItems: IndexedRenderedItem[],
    requestMeta: RenderRequestMeta,
    splitScreenOnly = false,
  ): ClasseLibrary3SlideBucket[] {
    const bySlide = new Map<number, ClasseLibrary3SlideBucket>();

    indexedItems.forEach((indexedItem) => {
      const slide = indexedItem.item.slide;
      const isQuestion = this.isQuestionItem(indexedItem.item);
      const isSplitContent = this.isSplitContentItem(
        indexedItem.item,
        requestMeta,
        splitScreenOnly,
      );
      const existing = bySlide.get(slide);

      if (existing) {
        if (isQuestion) {
          existing.questionItems.push(indexedItem);
        }

        if (isSplitContent) {
          existing.contentItems.push(indexedItem);
        }
        return;
      }

      bySlide.set(slide, {
        slide,
        sourcePayloadIndex: indexedItem.sourcePayloadIndex,
        contentItems: isSplitContent ? [indexedItem] : [],
        questionItems: isQuestion ? [indexedItem] : [],
      });
    });

    return Array.from(bySlide.values());
  }

  private buildSplitItemsBySlide(
    slides: ClasseLibrary3SlideBucket[],
  ): Map<number, SplitScreenXmlItem[]> {
    const splitItemsBySlide = new Map<number, SplitScreenXmlItem[]>();

    slides.forEach((slide) => {
      const splitItems = slide.contentItems.reduce<SplitScreenXmlItem[]>(
        (items, { item }) => {
          const html = item.normalHtml;
          if (!html.trim()) {
            return items;
          }

          items.push({
            id: String(item.id),
            widgetType: item.type,
            area: this.isQuestionItem(item) ? 2 : item.area,
            index: item.index,
            html,
          });

          return items;
        },
        [],
      );

      if (splitItems.length > 0) {
        splitItemsBySlide.set(slide.slide, splitItems);
      }
    });

    return splitItemsBySlide;
  }

  private buildContentHtml(
    indexedItems: IndexedRenderedItem[],
    sourceSlides: number[],
    requestMeta: RenderRequestMeta = {},
    splitScreenOnly = false,
  ): string {
    const sourceSlideSet = new Set(sourceSlides);
    return indexedItems
      .filter(
        ({ item }) =>
          sourceSlideSet.has(item.slide) &&
          this.isSplitContentItem(item, requestMeta, splitScreenOnly),
      )
      .map(({ item }) => item.normalHtml.trim())
      .filter(Boolean)
      .join("\n");
  }

  private buildNextQuestionPageByItemIndex(
    indexedItems: IndexedRenderedItem[],
    flow: ClasseLibrary3QuestionFlowPlan,
  ): Array<number | null> {
    const nextQuestionPages = new Array<number | null>(indexedItems.length).fill(null);
    let nextPageNumber: number | null = null;

    for (let index = indexedItems.length - 1; index >= 0; index -= 1) {
      nextQuestionPages[index] = nextPageNumber;

      const { item } = indexedItems[index];
      if (this.isQuestionItem(item)) {
        nextPageNumber = this.resolveQuestionPageNumber(
          flow.questionPageNumbers,
          item,
        );
      }
    }

    return nextQuestionPages;
  }

  private shouldHandleTextParagraphContent(item: RenderedItem): boolean {
    return item.type === "textParagraph1Question" && !this.isQuestionItem(item);
  }

  private isEchoLesson(requestMeta: RenderRequestMeta): boolean {
    return /הדהוד|\becho\b/iu.test(
      `${requestMeta.lessonSectionTypeKey ?? ""} ${requestMeta.lessonSectionType ?? ""}`,
    );
  }

  private isExamLesson(requestMeta: RenderRequestMeta): boolean {
    return (
      requestMeta.sectionKind === "exam" ||
      /שאל(?:ת|ות)\s+בגרות|שאלה\s+מסכמת/iu.test(
        `${requestMeta.lessonSectionTypeKey ?? ""} ${requestMeta.lessonSectionType ?? ""} ${requestMeta.lessonName ?? ""}`,
      )
    );
  }

  private isRubricContent(item: RenderedItem): boolean {
    return /מחוון/u.test(
      `${item.title ?? ""} ${this.htmlToPlainText(item.normalHtml)}`,
    );
  }

  private shouldExportTextParagraphDescription(
    item: RenderedItem,
    requestMeta: RenderRequestMeta,
  ): boolean {
    if (this.isEchoLesson(requestMeta)) {
      return this.isRubricContent(item);
    }

    const text = this.htmlToPlainText(item.normalHtml);
    if (text.length < 140) {
      return false;
    }

    if (item.normalHtml.includes("<iframe") || item.normalHtml.includes("<video")) {
      return false;
    }

    return true;
  }

  private shouldAttachTextParagraphToNextQuestion(
    item: RenderedItem,
    targetQuestion: RenderedItem,
    pendingItemCount: number,
  ): boolean {
    if (pendingItemCount !== 1) {
      return false;
    }

    const text = this.htmlToPlainText(item.normalHtml);
    if (!text) {
      return false;
    }

    if (targetQuestion.type === "stickyNotes") {
      return true;
    }

    return text.length < 260;
  }

  private buildQuestionPrefixHtml(
    prefixItems: RenderedItem[],
    targetQuestion: RenderedItem,
    requestMeta: RenderRequestMeta,
  ): string[] {
    if (prefixItems.length === 0) {
      return [];
    }

    if (this.isExamLesson(requestMeta)) {
      return prefixItems
        .map((prefixItem) => this.normalizeDescriptionHtml(prefixItem.normalHtml))
        .filter(Boolean);
    }

    if (
      prefixItems.length === 1 &&
      this.shouldAttachTextParagraphToNextQuestion(
        prefixItems[0],
        targetQuestion,
        prefixItems.length,
      )
    ) {
      return [this.normalizeDescriptionHtml(prefixItems[0].normalHtml)];
    }

    return [];
  }

  private shouldExportTerminalContentDescription(
    item: RenderedItem,
    requestMeta: RenderRequestMeta,
  ): boolean {
    if (this.isEchoLesson(requestMeta)) {
      return this.isRubricContent(item);
    }

    const text = this.htmlToPlainText(item.normalHtml);
    if (text.length < 140) {
      return false;
    }

    return item.type === "videoQuestion" || item.type === "urlLinkQuestion";
  }

  private normalizeDescriptionHtml(html: string): string {
    return normalizeHtmlTypography(this.normalizeSplitScreenHtml(html));
  }

  private sanitizeIdSegment(value: unknown): string {
    return String(value ?? "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "item";
  }

  private resolveDescriptionTitle(
    item: RenderedItem,
    pageNumber: number,
    descriptionNumber: number,
  ): string {
    if (this.isRubricContent(item)) {
      return `Page ${pageNumber} - Description ${descriptionNumber}`;
    }

    const candidate = this.normalizePlainText(item.title);
    if (candidate && candidate.length <= 70) {
      return candidate;
    }

    try {
      const dom = new JSDOM(`<body>${item.normalHtml}</body>`);
      const heading =
        Array.from(dom.window.document.querySelectorAll("h1, h2, h3, h4, strong, b"))
          .map((node) => this.normalizePlainText(node.textContent ?? ""))
          .find((text) => text.length > 0 && text.length <= 70) ?? "";
      if (heading) {
        return heading;
      }
    } catch {
      // Fall back to the stable page-based Moodle name below.
    }

    return `Page ${pageNumber} - Description ${descriptionNumber}`;
  }

  private async buildStudentModuleXml(
    indexedItems: IndexedRenderedItem[],
    flow: ClasseLibrary3QuestionFlowPlan,
    category: string,
    requestMeta: RenderRequestMeta,
  ): Promise<string> {
    const questionNumbersByPage = new Map<number, number>();
    const descriptionNumbersByPage = new Map<number, number>();
    const nextQuestionPageByIndex = this.buildNextQuestionPageByItemIndex(
      indexedItems,
      flow,
    );
    const entries: Array<{
      sourceType?: RenderedItem["type"];
      quizItem: Awaited<ReturnType<typeof createQuizItemFromRenderedItem>>;
    }> = [];
    const pendingPrefixItemsBySlide = new Map<number, RenderedItem[]>();
    const lastQuestionPageBySlide = new Map<number, number>();
    const questionCountBySlide = new Map<number, number>();
    let visibleQuestionIndex = 0;
    let lastQuestionPageNumber: number | null = null;
    let hideNumberForNextAiRouteQuestion = false;

    indexedItems.forEach(({ item }) => {
      if (!this.isQuestionItem(item)) {
        return;
      }

      questionCountBySlide.set(
        item.slide,
        (questionCountBySlide.get(item.slide) ?? 0) + 1,
      );
    });

    for (const [itemIndex, { item }] of indexedItems.entries()) {
      if (this.isQuestionItem(item)) {
        if (this.isNoAiDeclarationSurveyItem(item)) {
          continue;
        }

        const pageNumber = this.resolveQuestionPageNumber(
          flow.questionPageNumbers,
          item,
        );
        const questionNumber = (questionNumbersByPage.get(pageNumber) ?? 0) + 1;
        questionNumbersByPage.set(pageNumber, questionNumber);

        const prefixItems = pendingPrefixItemsBySlide.get(item.slide) ?? [];
        pendingPrefixItemsBySlide.delete(item.slide);
        const prefixHtml = this.buildQuestionPrefixHtml(
          prefixItems,
          item,
          requestMeta,
        );
        visibleQuestionIndex += 1;
        const hideQuestionNumber =
          hideNumberForNextAiRouteQuestion && this.isEchoLesson(requestMeta);
        const questionHtml =
          this.resolveExternalActivityConfig(item) === null
            ? this.resolveStudentQuestionHtml(item, requestMeta)
            : item.normalHtml;
        const titledItem = this.applyExternalActivityLink({
          ...item,
          area: 1,
          normalHtml: [...prefixHtml, questionHtml.trim()]
            .filter(Boolean)
            .join("\n"),
          title: this.withPageQuestionPrefix(
            pageNumber,
            questionNumber,
            item.title,
          ),
        } as RenderedItem);

        entries.push({
          sourceType: titledItem.type,
          quizItem: await createQuizItemFromRenderedItem(
            titledItem,
            visibleQuestionIndex,
            {
              questionContainerVariant: "safrut5781",
              hideQuestionNumber,
            },
          ),
        });
        hideNumberForNextAiRouteQuestion = this.isAiRouteSurveyItem(item);
        lastQuestionPageBySlide.set(item.slide, pageNumber);
        lastQuestionPageNumber = pageNumber;
        continue;
      }

      if (!this.shouldHandleTextParagraphContent(item)) {
        if (
          nextQuestionPageByIndex[itemIndex] === null &&
          lastQuestionPageNumber !== null &&
          this.shouldExportTerminalContentDescription(item, requestMeta)
        ) {
          const pageNumber = lastQuestionPageNumber + 1;
          const descriptionNumber =
            (descriptionNumbersByPage.get(pageNumber) ?? 0) + 1;
          descriptionNumbersByPage.set(pageNumber, descriptionNumber);
          entries.push({
            quizItem: createDescriptionQuestion(
              `w_desc_terminal_page_${pageNumber}_${this.sanitizeIdSegment(item.id)}`,
              this.resolveDescriptionTitle(item, pageNumber, descriptionNumber),
              this.normalizeDescriptionHtml(item.normalHtml),
            ),
          });
        }
        continue;
      }

      const hasQuestionOnSameSlide = (questionCountBySlide.get(item.slide) ?? 0) > 0;
      const hasPreviousQuestionOnSameSlide = lastQuestionPageBySlide.has(item.slide);

      if (hasQuestionOnSameSlide && !hasPreviousQuestionOnSameSlide) {
        const existing = pendingPrefixItemsBySlide.get(item.slide) ?? [];
        existing.push(item);
        pendingPrefixItemsBySlide.set(item.slide, existing);
        continue;
      }

      if (this.shouldExportTextParagraphDescription(item, requestMeta)) {
        const pageNumber =
          this.isEchoLesson(requestMeta) &&
          this.isRubricContent(item) &&
          lastQuestionPageNumber !== null
            ? lastQuestionPageNumber + 1
            : lastQuestionPageBySlide.get(item.slide) ??
              nextQuestionPageByIndex[itemIndex] ??
              lastQuestionPageNumber ??
              1;
        const descriptionNumber =
          (descriptionNumbersByPage.get(pageNumber) ?? 0) + 1;
        descriptionNumbersByPage.set(pageNumber, descriptionNumber);
        entries.push({
          quizItem: createDescriptionQuestion(
            `w_desc_inline_page_${pageNumber}_${this.sanitizeIdSegment(item.id)}`,
            this.resolveDescriptionTitle(item, pageNumber, descriptionNumber),
            this.normalizeDescriptionHtml(item.normalHtml),
          ),
        });
      }
    }

    return createModuleXmlFromQuizEntries(entries, {
      categoryPath: `$course$/Imported/${category}`,
    });
  }

  private buildTeacherGuideModuleXml(
    indexedItems: IndexedRenderedItem[],
    category: string,
  ): Promise<string> {
    const descriptions = this.buildTeacherGuideDescriptions(indexedItems);

    return createModuleXmlFromClasseHtml([], {
      categoryPath: `$course$/Imported/${category}`,
      appendedDescriptions: descriptions,
    });
  }

  private buildTeacherGuideDescriptions(
    indexedItems: IndexedRenderedItem[],
  ): Array<{ html: string; idnumber: string; name: string }> {
    return this.buildTeacherGuideSplitPages(indexedItems, 1).map((page) => ({
      idnumber: `w_desc_teacher_guide_page_${page.pageNumber}_${page.sourceSlide}`,
      name: `Page ${page.pageNumber} - Description 1`,
      html: normalizeHtmlTypography(
        page.items
          .map((item) => item.html.trim())
          .filter(Boolean)
          .join("\n"),
      ),
    }));
  }

  private buildTeacherGuideSplitPages(
    indexedItems: IndexedRenderedItem[],
    pageStartIndex: number,
  ): SplitScreenXmlPage[] {
    const bySlide = new Map<number, SplitScreenXmlPage>();
    let nextPageNumber = Math.max(1, pageStartIndex);

    indexedItems.forEach(({ sourcePayloadIndex, item }) => {
      const html = item.normalHtml.trim();
      if (!html) {
        return;
      }

      const existingPage = bySlide.get(item.slide);
      const splitItem: SplitScreenXmlItem = {
        id: String(item.id),
        widgetType: item.type,
        area: 2,
        index: item.index,
        html,
      };

      if (existingPage) {
        existingPage.items.push(splitItem);
        return;
      }

      bySlide.set(item.slide, {
        pageNumber: nextPageNumber,
        sourcePayloadIndex,
        sourceSlide: item.slide,
        items: [splitItem],
      });
      nextPageNumber += 1;
    });

    return Array.from(bySlide.values());
  }

  private normalizePayloads(request: RenderBody): Payload[] {
    if (this.isPayload(request)) {
      return [request];
    }

    if (Array.isArray(request)) {
      return this.assertPayloadArray(request);
    }

    if (this.isRecord(request)) {
      if (Array.isArray(request.payloads)) {
        return this.assertPayloadArray(request.payloads);
      }

      if (request.payload !== undefined) {
        return this.normalizePayloads(request.payload as RenderBody);
      }
    }

    throw new BadRequestException(
      "Body must be a payload, payload array, or object with payload/payloads",
    );
  }

  private assertPayloadArray(values: unknown[]): Payload[] {
    if (values.length === 0) {
      throw new BadRequestException("At least one payload is required");
    }

    return values.map((value, index) => {
      if (!this.isPayload(value)) {
        throw new BadRequestException(
          `Invalid payload at index ${index}: missing results array`,
        );
      }

      return value;
    });
  }

  private resolveCategory(request: RenderBody, queryCategory?: string): string {
    if (typeof queryCategory === "string" && queryCategory.trim()) {
      return queryCategory.trim();
    }

    if (this.isRecord(request)) {
      const requestRecord = request as RecordLike;
      const category = requestRecord["category"];
      if (typeof category === "string" && category.trim()) {
        return category.trim();
      }
    }

    return "General";
  }

  private resolveSplitOptions(request: RenderBody): SplitOptions {
    const defaults: SplitOptions = {
      pageStartIndex: 1,
      includeAreaOne: true,
    };

    if (!this.isRecord(request)) {
      return defaults;
    }

    const requestRecord = request as RecordLike;
    const rawSplitOptions = requestRecord["splitOptions"];
    if (!this.isRecord(rawSplitOptions)) {
      return defaults;
    }

    const pageStartIndex = Number(rawSplitOptions["pageStartIndex"]);
    const includeAreaOne = rawSplitOptions["includeAreaOne"];

    return {
      pageStartIndex:
        Number.isInteger(pageStartIndex) && pageStartIndex >= 1
          ? pageStartIndex
          : defaults.pageStartIndex,
      includeAreaOne:
        typeof includeAreaOne === "boolean"
          ? includeAreaOne
          : defaults.includeAreaOne,
    };
  }

  private resolveDebug(request: RenderBody): boolean {
    if (!this.isRecord(request)) {
      return false;
    }

    const requestRecord = request as RecordLike;
    return requestRecord["debug"] === true;
  }

  private resolveRequestMeta(request: RenderBody): RenderRequestMeta {
    if (!this.isRecord(request)) {
      return {};
    }

    const requestRecord = request as RecordLike;
    const datasetId = requestRecord["datasetId"];
    const unitId = requestRecord["unitId"];
    const lessonId = requestRecord["lessonId"];
    const lessonName = requestRecord["lessonName"];
    const lessonSectionType = requestRecord["lessonSectionType"];
    const lessonSectionTypeKey = requestRecord["lessonSectionTypeKey"];
    const sectionKind = requestRecord["sectionKind"];

    return {
      datasetId: typeof datasetId === "string" && datasetId.trim() ? datasetId.trim() : undefined,
      unitId: typeof unitId === "string" && unitId.trim() ? unitId.trim() : undefined,
      lessonId: typeof lessonId === "string" && lessonId.trim() ? lessonId.trim() : undefined,
      lessonName:
        typeof lessonName === "string" && lessonName.trim()
          ? lessonName.trim()
          : undefined,
      lessonSectionType:
        typeof lessonSectionType === "string" && lessonSectionType.trim()
          ? lessonSectionType.trim()
          : undefined,
      lessonSectionTypeKey:
        typeof lessonSectionTypeKey === "string" && lessonSectionTypeKey.trim()
          ? lessonSectionTypeKey.trim()
          : undefined,
      sectionKind:
        typeof sectionKind === "string" && sectionKind.trim()
          ? sectionKind.trim()
          : undefined,
    };
  }

  private withPageQuestionPrefix(
    pageNumber: number,
    questionNumber: number,
    title: string,
  ): string {
    const prefix = `Page ${pageNumber} - Question ${questionNumber}`;

    if (!title.trim()) {
      return prefix;
    }

    return `${prefix} - ${title}`;
  }

  private isQuestionItem(item: RenderedItem): boolean {
    if (item.type === "splitScreen") {
      return false;
    }

    if (item.type === "textParagraph1Question" && this.isRubricContent(item)) {
      return false;
    }

    return item.area === 1 || EXPLICIT_QUESTION_ITEM_TYPES.has(item.type);
  }

  private isSplitContentItem(
    item: RenderedItem,
    requestMeta: RenderRequestMeta,
    splitScreenOnly: boolean,
  ): boolean {
    if (
      !splitScreenOnly
      && this.shouldMirrorQuestionPromptAsContentPage(item, requestMeta)
    ) {
      return true;
    }

    if (this.isQuestionItem(item)) {
      return false;
    }

    if (splitScreenOnly) {
      return item.type === "splitScreen";
    }

    return true;
  }

  private shouldMirrorQuestionPromptAsContentPage(
    item: RenderedItem,
    requestMeta: RenderRequestMeta,
  ): boolean {
    if (isClasseLibrary3Dataset(requestMeta.datasetId)) {
      return (
        CLASSE_LIBRARY_3_CONTEXT_SPLIT_ITEM_TYPES.has(item.type) &&
        this.extractClasseLibrary3QuestionContextSplit(item, requestMeta) !== null
      );
    }

    if (item.type !== "studentOpenQuestion") {
      return false;
    }

    return this.htmlToPlainText(item.normalHtml).length >= 650;
  }

  private buildDescriptionId(pageNumber: number, sourceSlides: number[]): string {
    return `w_desc_terminal_page_${pageNumber}_${sourceSlides.join("_")}`;
  }

  private pageKey(sourceSlide: number): string {
    return String(sourceSlide);
  }

  private questionItemKey(item: RenderedItem): string {
    return `item:${item.id}`;
  }

  private resolveQuestionPageNumber(
    questionPageNumbers: Map<string, number>,
    item: RenderedItem,
  ): number {
    return (
      questionPageNumbers.get(this.questionItemKey(item)) ??
      questionPageNumbers.get(this.pageKey(item.slide)) ??
      1
    );
  }

  private compareWidgetIds(left: unknown, right: unknown): number {
    const leftWidgetId = this.toNumberOrNull(left);
    const rightWidgetId = this.toNumberOrNull(right);

    if (leftWidgetId === null && rightWidgetId === null) {
      return 0;
    }

    if (leftWidgetId === null) {
      return 1;
    }

    if (rightWidgetId === null) {
      return -1;
    }

    return leftWidgetId - rightWidgetId;
  }

  private toNumberOrNull(value: unknown): number | null {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private isRecord(value: unknown): value is RecordLike {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  private isPayload(value: unknown): value is Payload {
    return this.isRecord(value) && Array.isArray(value.results);
  }
}
