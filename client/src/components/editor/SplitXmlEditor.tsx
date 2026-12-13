import { useState, lazy, Suspense } from "react";
import { Collapse } from "antd";
import type { CollapseProps } from "antd";
import type { SplitScreenPage } from "../../types/domain";
import {
  normalizeResponsivePreviewHtml,
  sanitizeEditableHtmlWithMeta,
} from "../../functions/moduleXmlEditor";
import { HtmlPreviewFrame } from "../preview/HtmlPreviewFrame";

const EmbeddedHtmlEditor = lazy(() =>
  import("./EmbeddedHtmlEditor").then((m) => ({ default: m.EmbeddedHtmlEditor }))
);

type SplitXmlEditorProps = {
  pages: SplitScreenPage[];
  changedCount: number;
  onPagesChange: (pages: SplitScreenPage[]) => void;
  onReset: () => void;
  filterPageNumbers?: number[];
  compact?: boolean;
  hideHeader?: boolean;
  emptyText?: string;
};

const EMBED_TAG_PATTERN = /<(iframe|embed|video|audio)\b/i;
const HTML_TAG_PATTERN = /<[^>]+>/;

function itemEditorKey(pageNumber: number, index: number): string {
  return `${pageNumber}:${index}`;
}

export function SplitXmlEditor(props: SplitXmlEditorProps) {
  const [sanitizedItemFlags, setSanitizedItemFlags] = useState<Record<string, boolean>>({});
  const visiblePages =
    props.filterPageNumbers !== undefined
      ? props.pages.filter((page) => props.filterPageNumbers?.includes(page.pageNumber))
      : props.pages;
  const visibleItemKeys = new Set(
    visiblePages.flatMap((page) =>
      page.items.map((_item, index) => itemEditorKey(page.pageNumber, index)),
    ),
  );
  const filteredItemCount = Object.entries(sanitizedItemFlags).filter(
    ([itemKey, isFiltered]) => isFiltered && visibleItemKeys.has(itemKey),
  ).length;
  const sectionClassName = `split-editor${props.compact ? " split-editor--compact" : ""}`;

  if (visiblePages.length === 0) {
    return (
      <section className={sectionClassName}>
        <div className="split-editor__empty">
          {props.emptyText ?? "אין XML מפוצל לעריכה. הפק Split XML כדי להתחיל."}
        </div>
      </section>
    );
  }

  const onItemChange = (pageNumber: number, itemIndex: number, nextHtml: string) => {
    const sanitizationResult = sanitizeEditableHtmlWithMeta(nextHtml);
    const itemKey = itemEditorKey(pageNumber, itemIndex);

    setSanitizedItemFlags((previous) => ({
      ...previous,
      [itemKey]: sanitizationResult.filteredByPolicy,
    }));

    props.onPagesChange(
      props.pages.map((page) =>
        page.pageNumber !== pageNumber
          ? page
          : {
              ...page,
              items: page.items.map((item, currentIndex) =>
                currentIndex !== itemIndex
                  ? item
                  : {
                      ...item,
                      html: sanitizationResult.html,
                    },
              ),
            },
      ),
    );
  };

  return (
    <section className={sectionClassName}>
      {!props.hideHeader ? (
        <div className="split-editor__head">
          <h4>עריכת Split XML</h4>
          <div className="split-editor__head-actions">
            {props.changedCount > 0 ? (
              <span className="split-editor__pill">{props.changedCount} שינויים</span>
            ) : null}
            <button type="button" onClick={props.onReset} disabled={props.changedCount === 0}>
              איפוס עריכות Split
            </button>
          </div>
        </div>
      ) : null}

      {filteredItemCount > 0 ? (
        <div className="split-editor__alert">
          תוכן סונן ב-{filteredItemCount} פריטים בגלל מדיניות אבטחה/קישורים.
        </div>
      ) : null}

      <Collapse
        className="split-editor__collapse"
        defaultActiveKey={visiblePages[0] ? [`page:${visiblePages[0].pageNumber}`] : undefined}
        items={visiblePages.map<NonNullable<CollapseProps["items"]>[number]>((page) => ({
          key: `page:${page.pageNumber}`,
          label: (
            <div className="split-editor__summary-main">
              <strong>עמוד {page.pageNumber}</strong>
              <span className="split-editor__pill">מקור#{page.sourcePayloadIndex}</span>
              <span className="split-editor__pill">שקופית {page.sourceSlide}</span>
              <span className="split-editor__pill">{page.items.length} פריטים</span>
            </div>
          ),
          children: (
            <div className="split-editor__page-body">
              {page.items.map((item, index) => {
                const key = itemEditorKey(page.pageNumber, index);
                const isFiltered = sanitizedItemFlags[key] === true;
                const hasEmbed = EMBED_TAG_PATTERN.test(item.html);
                const hasRichContent = hasEmbed || HTML_TAG_PATTERN.test(item.html);
                const livePreviewHtml = normalizeResponsivePreviewHtml(item.html);

                return (
                  <article key={key} className="split-editor__item">
                    <div className="split-editor__item-head">
                      <div className="split-editor__item-copy">
                        <strong>פריט {index + 1}</strong>
                        <span>HTML editor + live preview</span>
                      </div>
                      <div className="split-editor__item-pills">
                        <span className="split-editor__pill">id: {item.id}</span>
                        <span className="split-editor__pill">type: {item.widgetType}</span>
                        <span className="split-editor__pill">area: {item.area}</span>
                        <span className="split-editor__pill">index: {item.index}</span>
                        {isFiltered ? <span className="split-editor__pill">תוכן סונן</span> : null}
                        {hasEmbed ? <span className="split-editor__pill">Embed</span> : null}
                        {hasRichContent ? <span className="split-editor__pill">Rich</span> : null}
                      </div>
                    </div>

                    <span className="split-editor__hint">עריכה ב-RichText משמאל ותצוגה חיה מימין.</span>

                    <div className="split-editor__design-layout">
                      <section className="split-editor__editor-pane">
                        <strong>HTML לעריכה</strong>
                        <Suspense fallback={<div className="split-editor__loading-shell" />}>
                          <EmbeddedHtmlEditor
                            className="split-editor__rich"
                            value={item.html}
                            minHeight={240}
                            onChange={(value) => onItemChange(page.pageNumber, index, value)}
                          />
                        </Suspense>
                      </section>
                      <section className="split-editor__source-preview">
                        <strong>תצוגה חיה</strong>
                        {livePreviewHtml ? (
                          <HtmlPreviewFrame
                            className="split-editor__source-preview-html"
                            title={`split-page-${page.pageNumber}-item-${index + 1}-live-preview`}
                            html={livePreviewHtml}
                          />
                        ) : (
                          <span>אין תוכן להצגה.</span>
                        )}
                      </section>
                    </div>
                  </article>
                );
              })}
            </div>
          ),
        }))}
      />
    </section>
  );
}
