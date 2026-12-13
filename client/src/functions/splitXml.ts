import type { SplitScreenItem, SplitScreenPage } from "../types/domain";

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function cdata(value: string): string {
  return `<![CDATA[${value.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
}

function asNumber(value: string | null, fallback = 0): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeItem(item: SplitScreenItem): SplitScreenItem {
  return {
    id: item.id,
    widgetType: item.widgetType,
    area: item.area,
    index: item.index,
    html: item.html,
  };
}

function normalizePage(page: SplitScreenPage): SplitScreenPage {
  return {
    pageNumber: page.pageNumber,
    sourcePayloadIndex: page.sourcePayloadIndex,
    sourceSlide: page.sourceSlide,
    items: page.items.map(normalizeItem),
  };
}

export function parseSplitScreenXml(xml: string): SplitScreenPage[] {
  if (!xml.trim()) {
    return [];
  }

  const parser = new DOMParser();
  const documentValue = parser.parseFromString(xml, "application/xml");
  const parseError = documentValue.querySelector("parsererror");

  if (parseError) {
    throw new Error("קובץ ה-XML המפוצל אינו תקין");
  }

  const pages = Array.from(documentValue.querySelectorAll("page")).map((pageNode) => {
    const items = Array.from(pageNode.querySelectorAll(":scope > item")).map((itemNode) => ({
      id: itemNode.getAttribute("id") ?? "",
      widgetType: itemNode.getAttribute("widgetType") ?? "לא ידוע",
      area: asNumber(itemNode.getAttribute("area"), 0),
      index: asNumber(itemNode.getAttribute("index"), 0),
      html: itemNode.querySelector("html")?.textContent ?? "",
    }));

    return {
      pageNumber: asNumber(pageNode.getAttribute("pageNumber"), 0),
      sourcePayloadIndex: asNumber(pageNode.getAttribute("sourcePayloadIndex"), 0),
      sourceSlide: asNumber(pageNode.getAttribute("sourceSlide"), 0),
      items,
    };
  });

  return pages.sort((left, right) => left.pageNumber - right.pageNumber).map(normalizePage);
}

export function renumberPages(
  pages: SplitScreenPage[],
  startIndex = 1,
): SplitScreenPage[] {
  return pages.map((page, index) => ({
    ...page,
    pageNumber: startIndex + index,
  }));
}

export function buildSplitScreenXml(pages: SplitScreenPage[]): string {
  const parts: string[] = [];

  parts.push('<?xml version="1.0" encoding="UTF-8"?>');
  parts.push("<splitScreenModule>");

  pages.forEach((page) => {
    parts.push(
      `  <page pageNumber="${page.pageNumber}" sourcePayloadIndex="${page.sourcePayloadIndex}" sourceSlide="${page.sourceSlide}">`,
    );

    page.items.forEach((item) => {
      parts.push(
        `    <item id="${escapeAttribute(item.id)}" widgetType="${escapeAttribute(item.widgetType)}" area="${item.area}" index="${item.index}">`,
      );
      parts.push(`      <html>${cdata(item.html)}</html>`);
      parts.push("    </item>");
    });

    parts.push("  </page>");
  });

  parts.push("</splitScreenModule>");
  return parts.join("\n");
}
