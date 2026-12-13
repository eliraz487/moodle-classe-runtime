import type { MouseEvent, ReactNode } from "react";
import { Collapse } from "antd";
import type { CollapseProps } from "antd";
import type { SplitScreenPage } from "../../types/domain";
import { normalizeResponsivePreviewHtml } from "../../functions/moduleXmlEditor";
import { HtmlPreviewFrame } from "./HtmlPreviewFrame";

type SplitPagesPreviewProps = {
  pages: SplitScreenPage[];
  parseError?: string;
  title?: string;
  hideHeader?: boolean;
  emptyText?: string;
  compact?: boolean;
  showReorderControls?: boolean;
  onMovePage?: (pageNumber: number, direction: "up" | "down") => void;
};

function stopCollapseToggle(event: MouseEvent<HTMLElement>) {
  event.preventDefault();
  event.stopPropagation();
}

function renderPageLabel(page: SplitScreenPage): ReactNode {
  return (
    <div className="split-preview__summary-main">
      <strong>עמוד {page.pageNumber}</strong>
      <span>מקור#{page.sourcePayloadIndex}</span>
      <span>שקופית {page.sourceSlide}</span>
      <span>{page.items.length} פריטים</span>
    </div>
  );
}

function renderPageActions(
  page: SplitScreenPage,
  pageIndex: number,
  totalPages: number,
  onMovePage?: (pageNumber: number, direction: "up" | "down") => void,
): ReactNode {
  if (!onMovePage) {
    return null;
  }

  return (
    <div className="split-preview__summary-actions" onClick={stopCollapseToggle}>
      <button
        type="button"
        className="split-preview__summary-button"
        onClick={() => onMovePage(page.pageNumber, "up")}
        disabled={pageIndex === 0}
      >
        למעלה
      </button>
      <button
        type="button"
        className="split-preview__summary-button"
        onClick={() => onMovePage(page.pageNumber, "down")}
        disabled={pageIndex === totalPages - 1}
      >
        למטה
      </button>
    </div>
  );
}

function renderPageContent(
  page: SplitScreenPage,
  onCopyPageHtml: (page: SplitScreenPage) => void,
  onCopyItemHtml: (html: string) => void,
) {
  return (
    <div className="split-preview__items">
      <button type="button" className="split-preview__copy-page" onClick={() => void onCopyPageHtml(page)}>
        העתק HTML של כל העמוד
      </button>

      {page.items.map((item, index) => (
        <article key={`${item.id}:${index}`} className="split-preview__item">
          <div className="split-preview__item-head">
            <div className="split-preview__item-meta">
              <span>id: {item.id}</span>
              <span>type: {item.widgetType}</span>
              <span>area: {item.area}</span>
              <span>index: {item.index}</span>
            </div>
            <button
              type="button"
              className="split-preview__copy-item"
              onClick={() => void onCopyItemHtml(item.html)}
            >
              העתק HTML פריט
            </button>
          </div>
          <HtmlPreviewFrame
            className="split-preview__item-html"
            title={`split-item-${item.id}-${index + 1}`}
            html={normalizeResponsivePreviewHtml(item.html)}
            maxHeight={420}
          />
        </article>
      ))}
    </div>
  );
}

export function SplitPagesPreview(props: SplitPagesPreviewProps) {
  const copyTextSafely = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Ignore clipboard failures to avoid breaking the preview flow.
    }
  };

  const copyPageHtml = async (page: SplitScreenPage) => {
    const pageHtml = page.items.map((item) => item.html).join("\n");
    await copyTextSafely(pageHtml);
  };

  const copyAllSplitHtml = async () => {
    const allHtml = props.pages
      .map(
        (page) =>
          `<!-- Page ${page.pageNumber} (slide ${page.sourceSlide}) -->\n${page.items
            .map((item) => item.html)
            .join("\n")}`,
      )
      .join("\n\n");
    await copyTextSafely(allHtml);
  };

  const copyItemHtml = async (html: string) => {
    await copyTextSafely(html);
  };

  if (props.parseError) {
    return (
      <section className="split-preview">
        <div className="split-preview__alert">
          אי אפשר להציג תצוגה מקדימה ל-XML המפוצל: {props.parseError}
        </div>
      </section>
    );
  }

  if (props.pages.length === 0) {
    return (
      <section className="split-preview__empty-state">
        {props.emptyText ?? "אין דפים להצגה בתצוגה מקדימה."}
      </section>
    );
  }

  return (
    <section className={`split-preview${props.compact ? " split-preview--compact" : ""}`}>
      {!props.hideHeader ? (
        <div className="split-preview__head">
          <h4>{props.title ?? "תצוגה מקדימה - XML מפוצל לפי עמודים"}</h4>
          <button type="button" onClick={() => void copyAllSplitHtml()}>
            העתק HTML של כל ה-Split
          </button>
        </div>
      ) : null}

      <Collapse
        className="split-preview__collapse"
        defaultActiveKey={props.pages[0] ? [`page:${props.pages[0].pageNumber}`] : undefined}
        items={props.pages.map<NonNullable<CollapseProps["items"]>[number]>((page, pageIndex) => ({
          key: `page:${page.pageNumber}`,
          label: renderPageLabel(page),
          extra: props.showReorderControls
            ? renderPageActions(page, pageIndex, props.pages.length, props.onMovePage)
            : undefined,
          children: renderPageContent(page, copyPageHtml, copyItemHtml),
        }))}
      />
    </section>
  );
}
