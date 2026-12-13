import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import {
  renderPayloadToHtmlItems,
  type Payload,
  type RenderedItem,
} from "../class-e-to-html/renderPayloadToHtml";
import { createModuleXmlFromClasseHtml } from "../class-e-to-xmlModule/CreateModuleXml";
import {
  isClasseLibrary3Dataset,
  isClasseLibrary3TeacherGuideLesson,
  resolveClasseLibrary3SplitOverrideMode,
} from "./classe-library-3-split-policy";
import { getClasseLiveLessonSectionType } from "../library-data/classeLiveLessonSectionTypes";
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

type OrderedSlide = ClasseLibrary3PolicySlide & {
  contentPageNumber: number | null;
};

type ClasseLibrary3PolicySlide = {
  hasContent: boolean;
  hasQuestion: boolean;
  slide: number;
};

type RecordLike = Record<string, unknown>;
type RenderRequestMeta = {
  datasetId?: string;
  lessonId?: string;
  lessonName?: string;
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
  contentSourceItemIds?: string[];
  pageNumber: number;
  questionSlide: number;
  sourcePayloadIndex: number;
};

type ClasseLibrary3TerminalDescriptionPlan = {
  pageNumber: number;
  sourceSlides: number[];
  sourceItemIds?: string[];
};

type ClasseLibrary3QuestionFlowPlan = {
  questionPageNumbers: Map<string, number>;
  splitPages: ClasseLibrary3SplitPagePlan[];
  terminalDescription: ClasseLibrary3TerminalDescriptionPlan | null;
};

type StandardQuestionFlowPlan = {
  questionPageNumbers: Map<string, number>;
  splitPages: ClasseLibrary3SplitPagePlan[];
  terminalDescriptions: ClasseLibrary3TerminalDescriptionPlan[];
};

type StandardContentPolicy = {
  forcedDescriptionItemIds: string[];
  forcedDescriptionItemIdSet: Set<string>;
  mediaAndSplitOnly: boolean;
};

type ReadingSlideSegment = {
  leadingSharedContentItems: IndexedRenderedItem[];
  questionItems: IndexedRenderedItem[];
  sourcePayloadIndex: number;
};

type ReadingSlidePlan = {
  carrySharedContentItems: IndexedRenderedItem[];
  segments: ReadingSlideSegment[];
  slide: number;
};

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

@Injectable()
export class RenderService {
  private readonly logger = new Logger(RenderService.name);

  async renderModuleXml(
    request: RenderBody,
    queryCategory?: string,
  ): Promise<string> {
    const payloads = this.normalizePayloads(request);
    const requestMeta = this.resolveRequestMeta(request);
    const category = this.resolveCategory(request, queryCategory);

    if (isClasseLibrary3TeacherGuideLesson(requestMeta)) {
      const { indexedItems } = await this.collectRenderedItems(
        payloads,
        {
          pageStartIndex: 1,
          includeAreaOne: true,
        },
        true,
        requestMeta,
      );

      return this.buildClasseLibrary3TeacherGuideModuleXml(indexedItems, category);
    }

    if (!isClasseLibrary3Dataset(requestMeta.datasetId)) {
      const { indexedItems } = await this.collectRenderedItems(
        payloads,
        {
          pageStartIndex: 1,
          includeAreaOne: true,
        },
        true,
      );
      const questionPageNumbers = this.buildQuestionPageNumbers(indexedItems);
      const questionNumbersByPage = new Map<number, number>();

      const titledItems: RenderedItem[] = indexedItems.map(({ item }) => {
        if (item.area !== 1) {
          return item;
        }

        const pageNumber = questionPageNumbers.get(this.pageKey(item.slide)) ?? 1;
        const questionNumber = (questionNumbersByPage.get(pageNumber) ?? 0) + 1;
        questionNumbersByPage.set(pageNumber, questionNumber);
        return {
          ...item,
          title: this.withPageQuestionPrefix(pageNumber, questionNumber, item.title),
        };
      });

      const debugEnabled = this.resolveDebug(request);

      if (debugEnabled) {
        const questionPagePairs = Array.from(questionPageNumbers.entries()).map(
          ([slide, page]) => `${slide}->${page}`,
        );
        this.logger.debug(
          `renderModuleXml payloads=${payloads.length} renderedItems=${titledItems.length} category=${category}`,
        );
        this.logger.debug(`renderModuleXml questionSlideToPage=${questionPagePairs.join(", ")}`);
      }

      return createModuleXmlFromClasseHtml(titledItems, {
        categoryPath: `$course$/Imported/${category}`,
      });
    }

    const { indexedItems } = await this.collectRenderedItems(
      payloads,
      {
        pageStartIndex: 1,
        includeAreaOne: true,
      },
      isClasseLibrary3Dataset(requestMeta.datasetId),
      requestMeta,
    );
    const classeLibrary3Flow = isClasseLibrary3Dataset(requestMeta.datasetId)
      ? this.buildClasseLibrary3QuestionFlow(indexedItems, requestMeta, 1)
      : null;
    const standardContentPolicy =
      !isClasseLibrary3Dataset(requestMeta.datasetId)
        ? this.resolveStandardContentPolicy(indexedItems, requestMeta)
        : null;
    const standardFlow =
      !isClasseLibrary3Dataset(requestMeta.datasetId)
        ? this.buildStandardQuestionFlow(indexedItems, 1, standardContentPolicy)
        : null;
    const questionPageNumbers =
      classeLibrary3Flow?.questionPageNumbers ??
      standardFlow?.questionPageNumbers ??
      this.buildQuestionPageNumbers(indexedItems);
    const questionNumbersByPage = new Map<number, number>();
    const terminalDescriptionHtml = classeLibrary3Flow?.terminalDescription
      ? this.buildClasseLibrary3ContentHtml(
          indexedItems,
          classeLibrary3Flow.terminalDescription.sourceSlides,
        )
      : "";
    const standardTerminalDescriptions =
      standardFlow?.terminalDescriptions.map((description, index) => ({
        idnumber: this.buildClasseLibrary3DescriptionId(
          description.pageNumber,
          description.sourceSlides,
        ),
        name: `Page ${description.pageNumber} - Description ${index + 1}`,
        html: this.buildStandardContentHtml(
          indexedItems,
          description.sourceSlides,
          standardContentPolicy,
          description.sourceItemIds,
        ),
      })) ?? [];

    const titledItems: RenderedItem[] = indexedItems.map(
      ({ item }) => {
        if (!this.isQuestionItem(item)) {
          return item;
        }

        const pageNumber = this.resolveQuestionPageNumber(questionPageNumbers, item);
        const questionNumber = (questionNumbersByPage.get(pageNumber) ?? 0) + 1;
        questionNumbersByPage.set(pageNumber, questionNumber);
        return {
          ...item,
          title: this.withPageQuestionPrefix(pageNumber, questionNumber, item.title),
        };
      },
    );

    const debugEnabled = this.resolveDebug(request);

    if (debugEnabled) {
      const questionPagePairs = Array.from(questionPageNumbers.entries()).map(
        ([slide, page]) => `${slide}->${page}`,
      );
      this.logger.debug(
        `renderModuleXml payloads=${payloads.length} renderedItems=${titledItems.length} category=${category}`,
      );
      this.logger.debug(`renderModuleXml questionSlideToPage=${questionPagePairs.join(", ")}`);
    }

    return createModuleXmlFromClasseHtml(titledItems, {
      categoryPath: `$course$/Imported/${category}`,
      forcedDescriptionItemIds: standardContentPolicy?.forcedDescriptionItemIds,
      appendedDescriptions:
        classeLibrary3Flow?.terminalDescription && terminalDescriptionHtml.trim()
          ? [
              {
                idnumber: this.buildClasseLibrary3DescriptionId(
                  classeLibrary3Flow.terminalDescription.pageNumber,
                  classeLibrary3Flow.terminalDescription.sourceSlides,
                ),
                name: `Page ${classeLibrary3Flow.terminalDescription.pageNumber} - Description 1`,
                html: terminalDescriptionHtml,
              },
            ]
          : standardTerminalDescriptions.length > 0
            ? standardTerminalDescriptions.filter((description) => description.html.trim())
            : undefined,
    });
  }

  async renderSplitScreenXml(request: RenderBody): Promise<string> {
    const payloads = this.normalizePayloads(request);
    const requestMeta = this.resolveRequestMeta(request);
    const options = this.resolveSplitOptions(request);

    if (isClasseLibrary3TeacherGuideLesson(requestMeta)) {
      const { indexedItems } = await this.collectRenderedItems(
        payloads,
        {
          ...options,
          includeAreaOne: true,
        },
        true,
        requestMeta,
      );

      return buildSplitScreenXml(
        this.buildClasseLibrary3TeacherGuideSplitPages(
          indexedItems,
          options.pageStartIndex,
        ),
      );
    }

    const splitOptions: SplitOptions = {
      ...options,
      // area=1 is questionnaire content, not split-screen page content.
      includeAreaOne: false,
    };

    if (!isClasseLibrary3Dataset(requestMeta.datasetId)) {
      const { indexedItems, pageNumbers } = await this.collectRenderedItems(
        payloads,
        splitOptions,
      );
      const pages = this.buildPages(indexedItems, pageNumbers);
      const debugEnabled = this.resolveDebug(request);

      if (debugEnabled) {
        this.logger.debug(
          `renderSplitScreenXml payloads=${payloads.length} pages=${pages.length} startIndex=${splitOptions.pageStartIndex} includeAreaOne=${splitOptions.includeAreaOne}`,
        );
      }

      return buildSplitScreenXml(pages);
    }

    let indexedItems: IndexedRenderedItem[];
    let pageNumbers: Map<string, number>;
    let allIndexedItems: IndexedRenderedItem[] | null = null;

    if (isClasseLibrary3Dataset(requestMeta.datasetId)) {
      const fullRender = await this.collectRenderedItems(
        payloads,
        {
          ...splitOptions,
          includeAreaOne: true,
        },
        true,
        requestMeta,
      );
      indexedItems = fullRender.indexedItems.filter(
        ({ item }) => !this.isQuestionItem(item),
      );
      pageNumbers = fullRender.pageNumbers;
      allIndexedItems = fullRender.indexedItems;
    } else {
      const fullRender = await this.collectRenderedItems(
        payloads,
        {
          ...splitOptions,
          includeAreaOne: true,
        },
        false,
        requestMeta,
      );
      const standardContentPolicy = this.resolveStandardContentPolicy(
        fullRender.indexedItems,
        requestMeta,
      );
      const standardFlow = this.buildStandardQuestionFlow(
        fullRender.indexedItems,
        splitOptions.pageStartIndex,
        standardContentPolicy,
      );
      if (standardFlow) {
        return buildSplitScreenXml(
          this.buildStandardSplitPages(
            standardFlow,
            fullRender.indexedItems,
            standardContentPolicy,
          ),
        );
      }

      indexedItems = fullRender.indexedItems.filter(({ item }) =>
        this.isStandardSharedContentItem(item, standardContentPolicy),
      );
      pageNumbers = fullRender.pageNumbers;
      allIndexedItems = fullRender.indexedItems;
    }

    if (indexedItems.length === 0) {
      return buildSplitScreenXml([]);
    }

    const pages = this.buildPages(
      indexedItems,
      pageNumbers,
      requestMeta,
      allIndexedItems,
      splitOptions.pageStartIndex,
    );
    const debugEnabled = this.resolveDebug(request);

    if (debugEnabled) {
      this.logger.debug(
        `renderSplitScreenXml payloads=${payloads.length} pages=${pages.length} startIndex=${splitOptions.pageStartIndex} includeAreaOne=${splitOptions.includeAreaOne}`,
      );
    }

    return buildSplitScreenXml(pages);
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

  private async collectRenderedItems(
    payloads: Payload[],
    options: SplitOptions,
    preservePayloadOrder = false,
    _requestMeta: RenderRequestMeta = {},
  ): Promise<RenderCollection> {
    const indexedItems: IndexedRenderedItem[] = [];

    for (const [sourcePayloadIndex, payload] of payloads.entries()) {
      const renderedItems = await renderPayloadToHtmlItems(payload);

      renderedItems.forEach((item) => {
        if (!options.includeAreaOne && item.area === 1) {
          return;
        }

        indexedItems.push({ sourcePayloadIndex, item });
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

  private buildPages(
    indexedItems: IndexedRenderedItem[],
    pageNumbers: Map<string, number>,
    requestMeta: RenderRequestMeta = {},
    allIndexedItems: IndexedRenderedItem[] | null = null,
    pageStartIndex = 1,
  ): SplitScreenXmlPage[] {
    if (isClasseLibrary3Dataset(requestMeta.datasetId) && allIndexedItems) {
      return this.buildClasseLibrary3SplitPages(
        indexedItems,
        allIndexedItems,
        requestMeta,
        pageStartIndex,
      );
    }

    const librarySlidePageNumbers = isClasseLibrary3Dataset(requestMeta.datasetId)
      ? this.buildClasseLibrary3PageNumbers(allIndexedItems ?? indexedItems, requestMeta, pageStartIndex)
      : null;
    const byPageNumber = new Map<number, SplitScreenXmlPage>();

    indexedItems.forEach(({ sourcePayloadIndex, item }) => {
      const pageNumber =
        librarySlidePageNumbers?.get(this.pageKey(item.slide)) ??
        pageNumbers.get(this.pageKey(item.slide)) ??
        1;

      const splitItem: SplitScreenXmlItem = {
        id: String(item.id),
        widgetType: item.type,
        area: item.area,
        index: item.index,
        html: item.normalHtml,
      };

      const existingPage = byPageNumber.get(pageNumber);

      if (existingPage) {
        existingPage.items.push(splitItem);
        return;
      }

      byPageNumber.set(pageNumber, {
        pageNumber,
        sourcePayloadIndex,
        sourceSlide: item.slide,
        items: [splitItem],
      });
    });

    const pages = Array.from(byPageNumber.values()).sort((left, right) => {
      if (librarySlidePageNumbers) {
        return (
          left.pageNumber - right.pageNumber ||
          left.sourcePayloadIndex - right.sourcePayloadIndex ||
          left.sourceSlide - right.sourceSlide
        );
      }

      if (left.sourceSlide !== right.sourceSlide) {
        return left.sourceSlide - right.sourceSlide;
      }

      if (left.sourcePayloadIndex !== right.sourcePayloadIndex) {
        return left.sourcePayloadIndex - right.sourcePayloadIndex;
      }

      return left.pageNumber - right.pageNumber;
    });

    if (pages.length > 0 && !librarySlidePageNumbers) {
      let nextPageNumber = pages[0].pageNumber;
      pages.forEach((page) => {
        page.pageNumber = nextPageNumber;
        nextPageNumber += 1;
      });
    }

    pages.forEach((page) => {
      page.items.sort((left, right) => {
        if (left.index !== right.index) {
          return left.index - right.index;
        }

        if (left.area !== right.area) {
          return left.area - right.area;
        }

        return left.id.localeCompare(right.id);
      });
    });

    return pages;
  }

  private buildClasseLibrary3SplitPages(
    _splitIndexedItems: IndexedRenderedItem[],
    allIndexedItems: IndexedRenderedItem[],
    requestMeta: RenderRequestMeta,
    pageStartIndex: number,
  ): SplitScreenXmlPage[] {
    const slideBuckets = this.buildClasseLibrary3SlideBuckets(allIndexedItems);
    const flow = this.buildClasseLibrary3QuestionFlow(
      allIndexedItems,
      requestMeta,
      pageStartIndex,
    );
    const splitItemsBySlide = this.buildSplitItemsBySlide(slideBuckets);

    const pages = flow.splitPages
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

    return pages;
  }

  private buildStandardQuestionFlow(
    indexedItems: IndexedRenderedItem[],
    pageStartIndex: number,
    contentPolicy: StandardContentPolicy | null = null,
  ): StandardQuestionFlowPlan | null {
    if (contentPolicy?.mediaAndSplitOnly === true) {
      return this.buildMediaAndSplitQuestionFlow(
        indexedItems,
        pageStartIndex,
        contentPolicy,
      );
    }

    return this.buildStandardQuestionFlowByItem(
      indexedItems,
      pageStartIndex,
      contentPolicy,
    );
  }

  private buildMediaAndSplitQuestionFlow(
    indexedItems: IndexedRenderedItem[],
    pageStartIndex: number,
    contentPolicy: StandardContentPolicy,
  ): StandardQuestionFlowPlan | null {
    const slides = this.buildReadingSlidePlans(indexedItems, contentPolicy);
    const questionPageNumbers = new Map<string, number>();
    const splitPages: ClasseLibrary3SplitPagePlan[] = [];
    const terminalDescriptions: ClasseLibrary3TerminalDescriptionPlan[] = [];
    let activeContentItems: IndexedRenderedItem[] = [];
    let activePageNumber: number | null = null;
    let lastProcessedSlide: number | null = null;
    let pendingContentItems: IndexedRenderedItem[] = [];
    let nextPageNumber = pageStartIndex - 1;
    let previousSlideHadMultipleSegments = false;

    slides.forEach((slidePlan) => {
      let lastPageNumberForSlide: number | null = null;

      slidePlan.segments.forEach((segment, segmentIndex) => {
        const continuesPreviousPage =
          activePageNumber !== null &&
          lastProcessedSlide !== null &&
          slidePlan.slide !== lastProcessedSlide &&
          previousSlideHadMultipleSegments &&
          segmentIndex === 0 &&
          pendingContentItems.length === 0 &&
          segment.leadingSharedContentItems.length === 0;

        if (!continuesPreviousPage) {
          nextPageNumber += 1;
          activePageNumber = nextPageNumber;
        }

        const pageNumber = activePageNumber ?? pageStartIndex;
        const incomingContentItems = this.mergeIndexedItemLists(
          pendingContentItems,
          segment.leadingSharedContentItems,
        );
        const contentItemsForPage =
          incomingContentItems.length > 0
            ? this.resolveReadingPageContentItems(activeContentItems, incomingContentItems)
            : activeContentItems;

        segment.questionItems.forEach(({ item }) => {
          questionPageNumbers.set(this.questionItemKey(item), pageNumber);
        });

        if (contentItemsForPage.length > 0) {
          splitPages.push({
            pageNumber,
            questionSlide: slidePlan.slide,
            sourcePayloadIndex: segment.sourcePayloadIndex,
            contentSourceSlides: [...new Set(contentItemsForPage.map(({ item }) => item.slide))],
            contentSourceItemIds: contentItemsForPage.map(({ item }) => String(item.id)),
          });
          activeContentItems = contentItemsForPage;
        }

        pendingContentItems = [];
        lastPageNumberForSlide = pageNumber;
      });

      if (slidePlan.carrySharedContentItems.length > 0) {
        if (lastPageNumberForSlide !== null) {
          const carryAugmentedContent = this.resolveReadingPageContentItems(
            activeContentItems,
            slidePlan.carrySharedContentItems,
          );
          const existingSplitPage = splitPages.find(
            (page) => page.pageNumber === lastPageNumberForSlide,
          );
          if (existingSplitPage) {
            existingSplitPage.contentSourceSlides = [
              ...new Set(
                existingSplitPage.contentSourceSlides.concat(
                  carryAugmentedContent.map(({ item }) => item.slide),
                ),
              ),
            ];
            existingSplitPage.contentSourceItemIds = [
              ...new Set(
                (existingSplitPage.contentSourceItemIds ?? []).concat(
                  carryAugmentedContent.map(({ item }) => String(item.id)),
                ),
              ),
            ];
          } else {
            splitPages.push({
              pageNumber: lastPageNumberForSlide,
              questionSlide: slidePlan.slide,
              sourcePayloadIndex: slidePlan.carrySharedContentItems[0]?.sourcePayloadIndex ?? 0,
              contentSourceSlides: [
                ...new Set(carryAugmentedContent.map(({ item }) => item.slide)),
              ],
              contentSourceItemIds: carryAugmentedContent.map(({ item }) => String(item.id)),
            });
          }
          activeContentItems = carryAugmentedContent;
        }

        pendingContentItems = this.mergeIndexedItemLists(
          pendingContentItems,
          slidePlan.carrySharedContentItems,
        );
      }

      previousSlideHadMultipleSegments = slidePlan.segments.length > 1;
      lastProcessedSlide = slidePlan.slide;
    });

    if (questionPageNumbers.size === 0) {
      if (pendingContentItems.length > 0) {
        terminalDescriptions.push({
          pageNumber: nextPageNumber + 1,
          sourceSlides: [...new Set(pendingContentItems.map(({ item }) => item.slide))],
          sourceItemIds: pendingContentItems.map(({ item }) => String(item.id)),
        });
      }
      return null;
    }

    if (pendingContentItems.length > 0) {
      terminalDescriptions.push({
        pageNumber: nextPageNumber + 1,
        sourceSlides: [...new Set(pendingContentItems.map(({ item }) => item.slide))],
        sourceItemIds: pendingContentItems.map(({ item }) => String(item.id)),
      });
    }

    return {
      questionPageNumbers,
      splitPages,
      terminalDescriptions,
    };
  }

  private buildStandardQuestionFlowByItem(
    indexedItems: IndexedRenderedItem[],
    pageStartIndex: number,
    contentPolicy: StandardContentPolicy | null = null,
  ): StandardQuestionFlowPlan | null {
    const questionPageNumbers = new Map<string, number>();
    const splitPagesByPageNumber = new Map<number, ClasseLibrary3SplitPagePlan>();
    const terminalDescriptions: ClasseLibrary3TerminalDescriptionPlan[] = [];
    const deferredComparisonContentBySlide = this.buildDeferredComparisonContentBySlide(
      indexedItems,
      contentPolicy,
    );
    const slideHasSplitScreen = new Map<number, boolean>();
    indexedItems.forEach(({ item }) => {
      if (item.type === "splitScreen") {
        slideHasSplitScreen.set(item.slide, true);
      } else if (!slideHasSplitScreen.has(item.slide)) {
        slideHasSplitScreen.set(item.slide, false);
      }
    });
    const consumedDeferredComparisonSlides = new Set<number>();
    let nextPageNumber = pageStartIndex - 1;
    let activePageNumber: number | null = null;
    let pendingContentItems: IndexedRenderedItem[] = [];
    let pendingContentAfterQuestionOnSameSlide = false;
    let lastQuestionSlide: number | null = null;
    let hasAttachedSharedContent = false;
    let lastQuestionItemType: RenderedItem["type"] | null = null;

    const flushPendingAsTerminalDescription = () => {
      if (pendingContentItems.length === 0) {
        return;
      }

      terminalDescriptions.push({
        pageNumber: nextPageNumber + terminalDescriptions.length + 1,
        sourceSlides: [...new Set(pendingContentItems.map(({ item }) => item.slide))],
        sourceItemIds: pendingContentItems.map(({ item }) => String(item.id)),
      });
      pendingContentItems = [];
      pendingContentAfterQuestionOnSameSlide = false;
    };

    const attachPendingContentToActivePage = (
      questionSlide: number,
      sourcePayloadIndex: number,
    ) => {
      if (activePageNumber === null || pendingContentItems.length === 0) {
        return;
      }

      const sourceSlides = [...new Set(pendingContentItems.map(({ item }) => item.slide))];
      const sourceItemIds = pendingContentItems.map(({ item }) => String(item.id));
      const existing = splitPagesByPageNumber.get(activePageNumber);

      if (existing) {
        existing.contentSourceSlides = [
          ...new Set(existing.contentSourceSlides.concat(sourceSlides)),
        ];
        existing.contentSourceItemIds = [
          ...new Set((existing.contentSourceItemIds ?? []).concat(sourceItemIds)),
        ];
      } else {
        splitPagesByPageNumber.set(activePageNumber, {
          pageNumber: activePageNumber,
          questionSlide,
          sourcePayloadIndex,
          contentSourceSlides: sourceSlides,
          contentSourceItemIds: sourceItemIds,
        });
      }

      pendingContentItems = [];
      pendingContentAfterQuestionOnSameSlide = false;
      hasAttachedSharedContent = true;
    };

    indexedItems.forEach((indexedItem) => {
      const { item, sourcePayloadIndex } = indexedItem;
      if (this.isStandardSharedContentItem(item, contentPolicy)) {
        const deferredIds = deferredComparisonContentBySlide.get(item.slide);
        if (deferredIds?.has(String(item.id)) && item.type === "splitScreen") {
          return;
        }
        if (
          activePageNumber !== null &&
          lastQuestionSlide !== null &&
          item.slide === lastQuestionSlide
        ) {
          pendingContentAfterQuestionOnSameSlide = true;
        }
        pendingContentItems.push(indexedItem);
        return;
      }

      if (!this.isPlannedQuestionItem(item, contentPolicy)) {
        return;
      }

      const deferredComparisonIds = deferredComparisonContentBySlide.get(item.slide);
      const shouldActivateDeferredComparisonPage =
        pendingContentItems.length === 0 &&
        !!deferredComparisonIds &&
        !consumedDeferredComparisonSlides.has(item.slide) &&
        this.isComparisonQuestionItem(item);

      if (shouldActivateDeferredComparisonPage) {
        pendingContentItems = indexedItems.filter(
          (candidate) =>
            candidate.item.slide === item.slide &&
            deferredComparisonIds.has(String(candidate.item.id)),
        );
        consumedDeferredComparisonSlides.add(item.slide);
        pendingContentAfterQuestionOnSameSlide = false;
      }

      const startsNewPage =
        shouldActivateDeferredComparisonPage ||
        activePageNumber === null ||
        this.shouldStartNewStandardPage(
          lastQuestionSlide,
          lastQuestionItemType,
          item.slide,
          pendingContentItems,
          slideHasSplitScreen.get(item.slide) === true,
          pendingContentAfterQuestionOnSameSlide,
          hasAttachedSharedContent,
          item,
        );
      if (startsNewPage) {
        nextPageNumber += 1;
        activePageNumber = nextPageNumber;
      }

      attachPendingContentToActivePage(item.slide, sourcePayloadIndex);

      questionPageNumbers.set(this.questionItemKey(item), activePageNumber ?? pageStartIndex);
      lastQuestionSlide = item.slide;
      lastQuestionItemType = item.type;
    });

    flushPendingAsTerminalDescription();

    if (questionPageNumbers.size === 0) {
      return null;
    }

    return {
      questionPageNumbers,
      splitPages: Array.from(splitPagesByPageNumber.values()).sort(
        (left, right) =>
          left.pageNumber - right.pageNumber ||
          left.sourcePayloadIndex - right.sourcePayloadIndex ||
          left.questionSlide - right.questionSlide,
      ),
      terminalDescriptions,
    };
  }

  private shouldStartNewStandardPage(
    lastQuestionSlide: number | null,
    lastQuestionItemType: RenderedItem["type"] | null,
    currentQuestionSlide: number,
    pendingContentItems: IndexedRenderedItem[],
    currentSlideHasSplitScreen: boolean,
    pendingContentAfterQuestionOnSameSlide: boolean,
    hasAttachedSharedContent: boolean,
    currentQuestionItem: RenderedItem,
  ): boolean {
    if (pendingContentItems.length === 0) {
      return false;
    }

    if (
      !hasAttachedSharedContent &&
      (lastQuestionItemType === "stickyNotes" || lastQuestionItemType === "sharedTable")
    ) {
      return false;
    }

    const pendingSlides = new Set(pendingContentItems.map(({ item }) => item.slide));
    if (
      lastQuestionSlide !== null &&
      [...pendingSlides].some((slide) => slide !== lastQuestionSlide || currentQuestionSlide !== lastQuestionSlide)
    ) {
      return true;
    }

    const pendingHasMedia = pendingContentItems.some(
      ({ item }) => item.type === "videoQuestion" || item.type === "urlLinkQuestion",
    );

    const pendingHasOnlyText =
      pendingContentItems.length > 0 &&
      pendingContentItems.every(
        ({ item }) => item.type === "textParagraph1Question",
      );
    if (
      pendingContentAfterQuestionOnSameSlide &&
      pendingHasOnlyText &&
      currentQuestionItem.type === "studentOpenQuestion"
    ) {
      return true;
    }

    return pendingHasMedia && currentSlideHasSplitScreen;
  }

  private buildDeferredComparisonContentBySlide(
    indexedItems: IndexedRenderedItem[],
    contentPolicy: StandardContentPolicy | null = null,
  ): Map<number, Set<string>> {
    const bySlide = new Map<number, IndexedRenderedItem[]>();
    indexedItems.forEach((indexedItem) => {
      const slide = indexedItem.item.slide;
      const existing = bySlide.get(slide);
      if (existing) {
        existing.push(indexedItem);
      } else {
        bySlide.set(slide, [indexedItem]);
      }
    });

    const deferredBySlide = new Map<number, Set<string>>();

    bySlide.forEach((slideItems, slide) => {
      const hasSplitScreen = slideItems.some(({ item }) => item.type === "splitScreen");
      const hasMediaContent = slideItems.some(
        ({ item }) => item.type === "videoQuestion" || item.type === "urlLinkQuestion",
      );
      if (!hasSplitScreen || !hasMediaContent) {
        return;
      }

      const splitIndex = slideItems.findIndex(({ item }) => item.type === "splitScreen");
      if (splitIndex === -1) {
        return;
      }

      const deferredItems = slideItems.filter(({ item }, index) => {
        if (!this.isStandardSharedContentItem(item, contentPolicy)) {
          return false;
        }

        if (item.type === "videoQuestion" || item.type === "urlLinkQuestion") {
          return false;
        }

        return index <= splitIndex;
      });

      if (deferredItems.length > 0) {
        deferredBySlide.set(
          slide,
          new Set(deferredItems.map(({ item }) => String(item.id))),
        );
      }
    });

    return deferredBySlide;
  }

  private isComparisonQuestionItem(item: RenderedItem): boolean {
    return item.type === "sharedTable";
  }

  private buildStandardSplitPages(
    flow: StandardQuestionFlowPlan,
    allIndexedItems: IndexedRenderedItem[],
    contentPolicy: StandardContentPolicy | null = null,
  ): SplitScreenXmlPage[] {
    const indexedItemById = new Map(
      allIndexedItems.map((indexedItem) => [String(indexedItem.item.id), indexedItem] as const),
    );
    const splitItemsBySlide = this.buildSplitItemsBySlide(
      this.buildStandardSlideBuckets(allIndexedItems, contentPolicy),
    );

    const pages = flow.splitPages
      .map((pagePlan): SplitScreenXmlPage | null => {
        const items =
          pagePlan.contentSourceItemIds && pagePlan.contentSourceItemIds.length > 0
            ? pagePlan.contentSourceItemIds.flatMap((itemId) => {
                const indexedItem = indexedItemById.get(itemId);
                const item = indexedItem?.item;
                if (!item || !item.normalHtml.trim()) {
                  return [];
                }

                return [
                  {
                    id: `${item.id}::page-${pagePlan.pageNumber}::slide-${item.slide}`,
                    widgetType: item.type,
                    area: this.isQuestionItem(item) ? 2 : item.area,
                    index: item.index,
                    html: item.normalHtml,
                  },
                ];
              })
            : pagePlan.contentSourceSlides.flatMap((slide) =>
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

    const normalizedPages =
      contentPolicy?.mediaAndSplitOnly === true
        ? this.normalizeReadingSplitPages(
            pages,
            Array.from(new Set(flow.questionPageNumbers.values())).sort((left, right) => left - right),
          )
        : pages;

    return normalizedPages.filter(
      (page) =>
        !this.isPromotionalCoverSplitPage(page) &&
        !this.isInsignificantTextOnlySplitPage(page),
    );
  }

  private normalizeReadingSplitPages(
    pages: SplitScreenXmlPage[],
    requiredPageNumbers: number[],
  ): SplitScreenXmlPage[] {
    const augmentedPages = pages.map((page) => ({
      ...page,
      items: page.items.map((item) => ({ ...item })),
    }));

    const primaryItemsByPage = augmentedPages.map((page) =>
      page.items.filter((item) => this.isPrimarySharedWidgetType(item.widgetType)),
    );

    const resolveNearestPrimaryPageIndex = (currentIndex: number): number => {
      for (let index = currentIndex - 1; index >= 0; index -= 1) {
        if (primaryItemsByPage[index]?.length) {
          return index;
        }
      }

      for (let index = currentIndex + 1; index < primaryItemsByPage.length; index += 1) {
        if (primaryItemsByPage[index]?.length) {
          return index;
        }
      }

      return -1;
    };

    augmentedPages.forEach((page, index) => {
      if (this.pageHasPrimarySharedContent(page)) {
        return;
      }

      const sourcePageIndex = resolveNearestPrimaryPageIndex(index);
      if (sourcePageIndex < 0) {
        return;
      }

      page.items = this.mergeSplitPageItems(
        page.items,
        primaryItemsByPage[sourcePageIndex] ?? [],
      );
    });

    const pagesByNumber = new Map(
      augmentedPages.map((page) => [page.pageNumber, page] as const),
    );
    const allPrimaryPages = augmentedPages.filter((page) =>
      this.pageHasPrimarySharedContent(page),
    );

    requiredPageNumbers.forEach((pageNumber) => {
      if (pagesByNumber.has(pageNumber) || allPrimaryPages.length === 0) {
        return;
      }

      const sourcePage =
        allPrimaryPages.find((page) => page.pageNumber > pageNumber) ??
        allPrimaryPages[allPrimaryPages.length - 1];
      pagesByNumber.set(pageNumber, {
        ...sourcePage,
        pageNumber,
        items: sourcePage.items.map((item) => ({ ...item })),
      });
    });

    const dedupedPages: SplitScreenXmlPage[] = [];
    Array.from(pagesByNumber.values())
      .sort(
        (left, right) =>
          left.pageNumber - right.pageNumber ||
          left.sourcePayloadIndex - right.sourcePayloadIndex ||
          left.sourceSlide - right.sourceSlide,
      )
      .forEach((page) => {
      const previousPage = dedupedPages[dedupedPages.length - 1] ?? null;
      if (
        previousPage &&
        previousPage.pageNumber === page.pageNumber &&
        this.buildSplitPageSignature(previousPage) === this.buildSplitPageSignature(page)
      ) {
        return;
      }

      dedupedPages.push(page);
      });

    return dedupedPages;
  }

  private pageHasPrimarySharedContent(page: SplitScreenXmlPage): boolean {
    return page.items.some(
      (item) => this.isPrimarySharedWidgetType(item.widgetType),
    );
  }

  private isPrimarySharedWidgetType(widgetType: SplitScreenXmlItem["widgetType"]): boolean {
    return (
      widgetType === "splitScreen" ||
      widgetType === "videoQuestion" ||
      widgetType === "urlLinkQuestion"
    );
  }

  private mergeSplitPageItems(
    currentItems: SplitScreenXmlItem[],
    incomingItems: SplitScreenXmlItem[],
  ): SplitScreenXmlItem[] {
    const byIdentity = new Map<string, SplitScreenXmlItem>();
    [...currentItems, ...incomingItems].forEach((item) => {
      const key = `${item.widgetType}::${item.html.trim()}`;
      byIdentity.set(key, item);
    });
    return Array.from(byIdentity.values());
  }

  private buildSplitPageSignature(page: SplitScreenXmlPage): string {
    return page.items
      .map((item) => `${item.widgetType}::${this.extractPlainTextFromHtml(item.html)}`)
      .join("||");
  }

  private isPromotionalCoverSplitPage(page: SplitScreenXmlPage): boolean {
    if (this.pageHasPrimarySharedContent(page)) {
      return false;
    }

    const pageText = this.extractPlainTextFromHtml(
      page.items.map((item) => item.html).join("\n"),
    );
    return (
      /לרכישה של יצירה זו ושל כל היצירות/u.test(pageText) &&
      pageText.length <= 260
    );
  }

  private isInsignificantTextOnlySplitPage(page: SplitScreenXmlPage): boolean {
    if (this.pageHasPrimarySharedContent(page)) {
      return false;
    }

    if (!page.items.every((item) => item.widgetType === "textParagraph1Question")) {
      return false;
    }

    const pageText = this.extractPlainTextFromHtml(
      page.items.map((item) => item.html).join("\n"),
    );
    if (!pageText) {
      return true;
    }

    const wordCount = pageText.split(/\s+/u).filter(Boolean).length;
    return pageText.length <= 40 && wordCount <= 5;
  }

  private extractPlainTextFromHtml(html: string): string {
    return String(html)
      .replace(/<[^>]+>/gu, " ")
      .replace(/&nbsp;/gu, " ")
      .replace(/&amp;/gu, "&")
      .replace(/&quot;/gu, '"')
      .replace(/&#39;/gu, "'")
      .replace(/[\u0591-\u05C7]/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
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

    return {
      datasetId: typeof datasetId === "string" && datasetId.trim() ? datasetId.trim() : undefined,
      unitId: typeof unitId === "string" && unitId.trim() ? unitId.trim() : undefined,
      lessonId: typeof lessonId === "string" && lessonId.trim() ? lessonId.trim() : undefined,
      lessonName:
        typeof lessonName === "string" && lessonName.trim()
          ? lessonName.trim()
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

  private buildQuestionPageNumbers(
    indexedItems: IndexedRenderedItem[],
  ): Map<string, number> {
    const orderedSlides = this.buildOrderedSlides(indexedItems);
    const contentPages = orderedSlides.filter(
      (slide): slide is OrderedSlide & { contentPageNumber: number } =>
        slide.contentPageNumber !== null,
    );
    const questionPageNumbers = new Map<string, number>();

    if (contentPages.length === 0) {
      let fallbackPageNumber = 0;

      orderedSlides.forEach((slide) => {
        const key = this.pageKey(slide.slide);
        const hasQuestion = indexedItems.some(
          ({ item }) => item.slide === slide.slide && item.area === 1,
        );

        if (!hasQuestion || questionPageNumbers.has(key)) {
          return;
        }

        fallbackPageNumber += 1;
        questionPageNumbers.set(key, fallbackPageNumber);
      });

      return questionPageNumbers;
    }

    orderedSlides.forEach((slide) => {
      const key = this.pageKey(slide.slide);
      const hasQuestion = indexedItems.some(
        ({ item }) => item.slide === slide.slide && item.area === 1,
      );
      if (!hasQuestion || questionPageNumbers.has(key)) {
        return;
      }

      questionPageNumbers.set(
        key,
        this.resolveQuestionPageBySlide(slide.slide, orderedSlides),
      );
    });

    return questionPageNumbers;
  }

  private buildOrderedSlides(
    indexedItems: IndexedRenderedItem[],
  ): OrderedSlide[] {
    const slidesMap = new Map<string, OrderedSlide>();

    indexedItems.forEach(({ item }) => {
      const key = this.pageKey(item.slide);
      const existing = slidesMap.get(key);
      if (existing) {
        if (item.area !== 1) {
          existing.hasContent = true;
        }
        if (item.area === 1) {
          existing.hasQuestion = true;
        }
        return;
      }

      slidesMap.set(key, {
        slide: item.slide,
        hasContent: item.area !== 1,
        hasQuestion: item.area === 1,
        contentPageNumber: null,
      });
    });

    let nextContentPage = 0;
    const orderedSlides = Array.from(slidesMap.values());
    orderedSlides.forEach((slide) => {
      if (!slide.hasContent) {
        return;
      }

      nextContentPage += 1;
      slide.contentPageNumber = nextContentPage;
    });

    return orderedSlides;
  }

  private buildClasseLibrary3PageNumbers(
    indexedItems: IndexedRenderedItem[],
    requestMeta: RenderRequestMeta,
    pageStartIndex: number,
  ): Map<string, number> {
    return this.buildClasseLibrary3QuestionFlow(
      indexedItems,
      requestMeta,
      pageStartIndex,
    ).questionPageNumbers;
  }

  private buildClasseLibrary3QuestionFlow(
    indexedItems: IndexedRenderedItem[],
    requestMeta: RenderRequestMeta,
    pageStartIndex: number,
  ): ClasseLibrary3QuestionFlowPlan {
    const slides = this.buildClasseLibrary3SlideBuckets(indexedItems);
    const questionPageNumbers = new Map<string, number>();
    let nextPageNumber = pageStartIndex - 1;

    slides.forEach((slide) => {
      if (slide.questionItems.length === 0) {
        return;
      }

      nextPageNumber += 1;
      questionPageNumbers.set(this.pageKey(slide.slide), nextPageNumber);
    });

    const nextQuestionSlideByIndex = new Array<number | null>(slides.length).fill(null);
    const nextQuestionPageByIndex = new Array<number | null>(slides.length).fill(null);
    let nextQuestionSlide: number | null = null;
    let nextQuestionPage: number | null = null;

    for (let index = slides.length - 1; index >= 0; index -= 1) {
      nextQuestionSlideByIndex[index] = nextQuestionSlide;
      nextQuestionPageByIndex[index] = nextQuestionPage;

      const slide = slides[index];
      if (slide && slide.questionItems.length > 0) {
        nextQuestionSlide = slide.slide;
        nextQuestionPage = questionPageNumbers.get(this.pageKey(slide.slide)) ?? null;
      }
    }

    const splitPages: ClasseLibrary3SplitPagePlan[] = [];
    let activeContentSlides: number[] = [];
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

      const pageNumber = questionPageNumbers.get(this.pageKey(slide.slide));
      if (!pageNumber) {
        return;
      }

      const mode =
        resolveClasseLibrary3SplitOverrideMode(requestMeta, slide.slide) ??
        "carry-backward";
      let contentSourceSlides: number[] = [];

      if (mode !== "no-split") {
        if (pendingContentSlides.length > 0 && mode === "carry-backward") {
          contentSourceSlides = [...pendingContentSlides];
          if (hasContent) {
            contentSourceSlides.push(slide.slide);
          }
        } else if (hasContent) {
          contentSourceSlides = [slide.slide];
        } else if (mode === "carry-backward") {
          contentSourceSlides = [...activeContentSlides];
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

      if (contentSourceSlides.length > 0) {
        activeContentSlides = [...contentSourceSlides];
      } else if (hasContent && mode !== "no-split") {
        activeContentSlides = [slide.slide];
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

  private buildClasseLibrary3SlideBuckets(
    indexedItems: IndexedRenderedItem[],
    splitScreenOnly = false,
  ): ClasseLibrary3SlideBucket[] {
    const bySlide = new Map<number, ClasseLibrary3SlideBucket>();

    indexedItems.forEach((indexedItem) => {
      const slide = indexedItem.item.slide;
      const isQuestion = this.isQuestionItem(indexedItem.item);
      const isSplitContent = this.isSplitContentItem(
        indexedItem.item,
        splitScreenOnly,
      );
      const existing = bySlide.get(slide);
      if (existing) {
        if (isQuestion) {
          existing.questionItems.push(indexedItem);
        } else if (isSplitContent) {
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

    const slides = Array.from(bySlide.values());

    return slides;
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

  private buildClasseLibrary3ContentHtml(
    indexedItems: IndexedRenderedItem[],
    sourceSlides: number[],
    splitScreenOnly = false,
  ): string {
    const sourceSlideSet = new Set(sourceSlides);
    return indexedItems
      .filter(
        ({ item }) =>
          sourceSlideSet.has(item.slide) &&
          this.isSplitContentItem(item, splitScreenOnly),
      )
      .map(({ item }) => item.normalHtml.trim())
      .filter(Boolean)
      .join("\n");
  }

  private buildStandardContentHtml(
    indexedItems: IndexedRenderedItem[],
    sourceSlides: number[],
    contentPolicy: StandardContentPolicy | null = null,
    sourceItemIds?: string[],
  ): string {
    const sourceItemIdSet =
      sourceItemIds && sourceItemIds.length > 0 ? new Set(sourceItemIds) : null;
    const sourceSlideSet = new Set(sourceSlides);
    return indexedItems
      .filter(
        ({ item }) =>
          (sourceItemIdSet ? sourceItemIdSet.has(String(item.id)) : sourceSlideSet.has(item.slide)) &&
          this.isStandardSharedContentItem(item, contentPolicy),
      )
      .map(({ item }) => item.normalHtml.trim())
      .filter(Boolean)
      .join("\n");
  }

  private resolveStandardContentPolicy(
    indexedItems: IndexedRenderedItem[],
    requestMeta: RenderRequestMeta = {},
  ): StandardContentPolicy {
    const classeLiveSectionType =
      requestMeta.datasetId === "classe-live"
        ? getClasseLiveLessonSectionType(requestMeta.lessonId)?.sectionTypeKey ?? null
        : null;
    const hasSharedMediaCandidate = indexedItems.some(
      ({ item }) =>
        !this.isQuestionItem(item) &&
        this.isAlwaysSharedContentType(item),
    );
    const mediaAndSplitOnly =
      classeLiveSectionType === "reading" && hasSharedMediaCandidate;

    if (!mediaAndSplitOnly) {
      return {
        forcedDescriptionItemIds: [],
        forcedDescriptionItemIdSet: new Set<string>(),
        mediaAndSplitOnly: false,
      };
    }

    const forcedDescriptionItemIds = indexedItems
      .filter(
        ({ item }, index) => {
          if (!item.normalHtml.trim()) {
            return false;
          }

          if (
            !this.isQuestionItem(item) &&
            !this.isAlwaysSharedContentType(item) &&
            !this.isReadingSupplementarySharedTextItem(item)
          ) {
            return true;
          }

          return this.isReadingForcedDescriptionQuestionCandidate(
            indexedItems,
            index,
          );
        },
      )
      .map(({ item }) => String(item.id));

    return {
      forcedDescriptionItemIds,
      forcedDescriptionItemIdSet: new Set(forcedDescriptionItemIds),
      mediaAndSplitOnly: true,
    };
  }

  private buildStandardSlideBuckets(
    indexedItems: IndexedRenderedItem[],
    contentPolicy: StandardContentPolicy | null = null,
  ): ClasseLibrary3SlideBucket[] {
    const bySlide = new Map<number, ClasseLibrary3SlideBucket>();

    indexedItems.forEach((indexedItem) => {
      const slide = indexedItem.item.slide;
      const isQuestion = this.isPlannedQuestionItem(indexedItem.item, contentPolicy);
      const isSharedContent = this.isStandardSharedContentItem(
        indexedItem.item,
        contentPolicy,
      );
      const existing = bySlide.get(slide);

      if (existing) {
        if (isQuestion) {
          existing.questionItems.push(indexedItem);
        } else if (isSharedContent) {
          existing.contentItems.push(indexedItem);
        }
        return;
      }

      bySlide.set(slide, {
        slide,
        sourcePayloadIndex: indexedItem.sourcePayloadIndex,
        contentItems: isSharedContent ? [indexedItem] : [],
        questionItems: isQuestion ? [indexedItem] : [],
      });
    });

    return Array.from(bySlide.values());
  }

  private buildSequentialPageNumbers(
    indexedItems: IndexedRenderedItem[],
    pageStartIndex: number,
  ): Map<string, number> {
    const pageNumbers = new Map<string, number>();
    let currentPage = pageStartIndex - 1;

    indexedItems.forEach(({ item }) => {
      const key = this.pageKey(item.slide);

      if (!pageNumbers.has(key)) {
        currentPage += 1;
        pageNumbers.set(key, currentPage);
      }
    });

    return pageNumbers;
  }

  private isAlwaysSharedContentType(item: RenderedItem): boolean {
    return (
      item.type === "splitScreen" ||
      item.type === "videoQuestion" ||
      item.type === "urlLinkQuestion"
    );
  }

  private isReadingSupplementarySharedTextItem(item: RenderedItem): boolean {
    if (item.type !== "textParagraph1Question") {
      return false;
    }

    const html = String(item.normalHtml ?? "");
    return /<a\b/i.test(html);
  }

  private isReadingForcedDescriptionQuestionCandidate(
    indexedItems: IndexedRenderedItem[],
    currentIndex: number,
  ): boolean {
    const currentItem = indexedItems[currentIndex]?.item;
    if (!currentItem || currentItem.type !== "cloudTag") {
      return false;
    }

    for (let index = currentIndex + 1; index < indexedItems.length; index += 1) {
      const candidate = indexedItems[index]?.item;
      if (!candidate || candidate.slide !== currentItem.slide) {
        break;
      }

      if (
        this.isAlwaysSharedContentType(candidate) ||
        this.isReadingSupplementarySharedTextItem(candidate)
      ) {
        continue;
      }

      if (!this.isQuestionItem(candidate)) {
        continue;
      }

      return candidate.type === "wordBankWidget";
    }

    return false;
  }

  private isStandardSharedContentItem(
    item: RenderedItem,
    contentPolicy: StandardContentPolicy | null = null,
  ): boolean {
    if (this.isQuestionItem(item)) {
      return false;
    }

    if (!item.normalHtml.trim()) {
      return false;
    }

    if (
      contentPolicy?.forcedDescriptionItemIdSet.has(String(item.id))
    ) {
      return false;
    }

    if (contentPolicy?.mediaAndSplitOnly) {
      return (
        this.isAlwaysSharedContentType(item) ||
        this.isReadingSupplementarySharedTextItem(item)
      );
    }

    return true;
  }

  private isQuestionItem(item: RenderedItem): boolean {
    if (item.type === "splitScreen") {
      return false;
    }

    return item.area === 1 || EXPLICIT_QUESTION_ITEM_TYPES.has(item.type);
  }

  private isForcedDescriptionItem(
    item: RenderedItem,
    contentPolicy: StandardContentPolicy | null = null,
  ): boolean {
    return contentPolicy?.forcedDescriptionItemIdSet.has(String(item.id)) ?? false;
  }

  private isPlannedQuestionItem(
    item: RenderedItem,
    contentPolicy: StandardContentPolicy | null = null,
  ): boolean {
    return this.isQuestionItem(item) && !this.isForcedDescriptionItem(item, contentPolicy);
  }

  private mergeIndexedItemLists(
    ...groups: IndexedRenderedItem[][]
  ): IndexedRenderedItem[] {
    const byId = new Map<string, IndexedRenderedItem>();
    groups.flat().forEach((indexedItem) => {
      byId.set(String(indexedItem.item.id), indexedItem);
    });
    return Array.from(byId.values());
  }

  private hasPrimaryReadingContentItem(indexedItem: IndexedRenderedItem): boolean {
    return this.isAlwaysSharedContentType(indexedItem.item);
  }

  private resolveReadingPageContentItems(
    activeContentItems: IndexedRenderedItem[],
    incomingContentItems: IndexedRenderedItem[],
  ): IndexedRenderedItem[] {
    if (incomingContentItems.some((indexedItem) => this.hasPrimaryReadingContentItem(indexedItem))) {
      const primaryIncoming = incomingContentItems.filter((indexedItem) =>
        this.hasPrimaryReadingContentItem(indexedItem),
      );
      const supplementaryIncoming = incomingContentItems.filter(
        (indexedItem) => !this.hasPrimaryReadingContentItem(indexedItem),
      );
      return this.mergeIndexedItemLists(primaryIncoming, supplementaryIncoming);
    }

    return this.mergeIndexedItemLists(activeContentItems, incomingContentItems);
  }

  private buildReadingSlidePlans(
    indexedItems: IndexedRenderedItem[],
    contentPolicy: StandardContentPolicy,
  ): ReadingSlidePlan[] {
    const bySlide = new Map<number, IndexedRenderedItem[]>();
    indexedItems.forEach((indexedItem) => {
      const existing = bySlide.get(indexedItem.item.slide);
      if (existing) {
        existing.push(indexedItem);
      } else {
        bySlide.set(indexedItem.item.slide, [indexedItem]);
      }
    });

    return Array.from(bySlide.entries()).map(([slide, slideItems]) => {
      const segments: ReadingSlideSegment[] = [];
      let leadingSharedContentItems: IndexedRenderedItem[] = [];
      let questionItems: IndexedRenderedItem[] = [];

      slideItems.forEach((indexedItem) => {
        if (this.isStandardSharedContentItem(indexedItem.item, contentPolicy)) {
          if (questionItems.length > 0) {
            segments.push({
              leadingSharedContentItems,
              questionItems,
              sourcePayloadIndex: questionItems[0]?.sourcePayloadIndex ?? indexedItem.sourcePayloadIndex,
            });
            questionItems = [];
            leadingSharedContentItems = [];
          }

          leadingSharedContentItems.push(indexedItem);
          return;
        }

        if (!this.isPlannedQuestionItem(indexedItem.item, contentPolicy)) {
          return;
        }

        questionItems.push(indexedItem);
      });

      if (questionItems.length > 0) {
        segments.push({
          leadingSharedContentItems,
          questionItems,
          sourcePayloadIndex: questionItems[0]?.sourcePayloadIndex ?? slideItems[0]?.sourcePayloadIndex ?? 0,
        });
        leadingSharedContentItems = [];
      }

      return {
        slide,
        segments,
        carrySharedContentItems: leadingSharedContentItems,
      };
    });
  }

  private isSplitContentItem(
    item: RenderedItem,
    splitScreenOnly: boolean,
  ): boolean {
    if (this.isQuestionItem(item)) {
      return false;
    }

    if (splitScreenOnly) {
      return item.type === "splitScreen";
    }

    return true;
  }

  private buildClasseLibrary3DescriptionId(
    pageNumber: number,
    sourceSlides: number[],
  ): string {
    return `w_desc_terminal_page_${pageNumber}_${sourceSlides.join("_")}`;
  }

  private buildClasseLibrary3TeacherGuideModuleXml(
    indexedItems: IndexedRenderedItem[],
    category: string,
  ): Promise<string> {
    const descriptions = this.buildClasseLibrary3TeacherGuideDescriptions(indexedItems);

    return createModuleXmlFromClasseHtml([], {
      categoryPath: `$course$/Imported/${category}`,
      appendedDescriptions: descriptions,
    });
  }

  private buildClasseLibrary3TeacherGuideDescriptions(
    indexedItems: IndexedRenderedItem[],
  ): Array<{ html: string; idnumber: string; name: string }> {
    return this.buildClasseLibrary3TeacherGuideSplitPages(indexedItems, 1).map((page) => ({
      idnumber: `w_desc_teacher_guide_page_${page.pageNumber}_${page.sourceSlide}`,
      name: `Page ${page.pageNumber} - Description 1`,
      html: page.items
        .map((item) => item.html.trim())
        .filter(Boolean)
        .join("\n"),
    }));
  }

  private buildClasseLibrary3TeacherGuideSplitPages(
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

  private resolveQuestionPageBySlide(
    questionSlide: number,
    orderedSlides: OrderedSlide[],
  ): number {
    const questionSlideIndex = orderedSlides.findIndex(
      (slide) => slide.slide === questionSlide,
    );
    if (questionSlideIndex < 0) {
      return 1;
    }

    const exactSlide = orderedSlides[questionSlideIndex];
    if (exactSlide.contentPageNumber !== null) {
      return exactSlide.contentPageNumber;
    }

    let previousContentPage: OrderedSlide | null = null;
    for (let index = questionSlideIndex - 1; index >= 0; index -= 1) {
      const slide = orderedSlides[index];
      if (slide.contentPageNumber !== null) {
        previousContentPage = slide;
        break;
      }
    }

    let nextContentPage: OrderedSlide | null = null;
    for (let index = questionSlideIndex + 1; index < orderedSlides.length; index += 1) {
      const slide = orderedSlides[index];
      if (slide.contentPageNumber !== null) {
        nextContentPage = slide;
        break;
      }
    }

    // When a slide has only questions between two content pages,
    // bind it forward to the upcoming content page to avoid page drift.
    if (previousContentPage && nextContentPage) {
      return nextContentPage.contentPageNumber ?? previousContentPage.contentPageNumber ?? 1;
    }

    return (
      previousContentPage?.contentPageNumber ??
      nextContentPage?.contentPageNumber ??
      1
    );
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
