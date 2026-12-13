import { JSDOM } from "jsdom";

/**
 * Converts rich table-based content into card grids.
 * 1) <table> -> grid of cards, where each <td> becomes a card.
 * 2) <div class="effect_texthover"> -> grid of cards, where each block becomes a card.
 *
 * The transformation keeps the layout stable:
 * images stay inside the card bounds, text wraps safely, and RTL flow is preserved.
 * For `.mask` elements we keep only the minimal inline styles that are needed for content layout.
 */

type KeepStyleKey =
  | "background-color"
  | "background"
  | "padding"
  | "color"
  | "font-size"
  | "text-align"
  | "direction";

const CARD_FONT_FAMILY = "'Assistant', 'Segoe UI', Arial, sans-serif";
const CARD_TEXT_COLOR = "#000";
const CARD_FONT_SIZE = "1.125rem";

function normalizeText(value: string): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function countWords(value: string): number {
  const text = normalizeText(value);
  if (!text) return 0;
  return text.split(" ").filter(Boolean).length;
}

function hasLargeHeadingStyle(document: Document): boolean {
  const styledElements = Array.from(document.querySelectorAll("[style]"));
  return styledElements.some((element) => {
    const style = String(element.getAttribute("style") ?? "").toLowerCase();
    if (!style) return false;

    const hasLargePx = /font-size:\s*(2[6-9]|[3-9]\d)px/.test(style);
    const hasLargePt = /font-size:\s*(2[0-9]|[3-9]\d)pt/.test(style);
    const hasLargeEm = /font-size:\s*([2-9](\.\d+)?)em/.test(style);

    return hasLargePx || hasLargePt || hasLargeEm;
  });
}

function shouldWrapAsArticle(html: string): boolean {
  const dom = new JSDOM(`<body>${String(html ?? "")}</body>`);
  const document = dom.window.document;

  const text = normalizeText(document.body.textContent ?? "");
  const wordCount = countWords(text);
  if (wordCount < 18) {
    return false;
  }

  const hasMedia = document.querySelector("img,iframe,video") !== null;
  if (hasMedia && wordCount < 40) {
    return false;
  }

  const headingTags = document.querySelector("h1,h2,h3,h4,h5,h6") !== null;
  const largeHeadingStyle = hasLargeHeadingStyle(document);

  if (wordCount <= 24 && (headingTags || largeHeadingStyle)) {
    return false;
  }

  return true;
}

function parseStyle(style: string): Map<string, string> {
  const map = new Map<string, string>();
  style
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .forEach((decl) => {
      const idx = decl.indexOf(":");
      if (idx === -1) return;
      const key = decl.slice(0, idx).trim().toLowerCase();
      const val = decl.slice(idx + 1).trim();
      if (key && val) map.set(key, val);
    });
  return map;
}

function pickStyle(style: string, keys: KeepStyleKey[]): string {
  if (!style) return "";
  const parsed = parseStyle(style);
  const out: string[] = [];
  for (const k of keys) {
    const v = parsed.get(k);
    if (v) out.push(`${k}: ${v}`);
  }
  return out.join("; ");
}

function createGrid(document: Document): HTMLDivElement {
  const grid = document.createElement("div");
  grid.setAttribute(
    "style",
    `
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 16px;
      align-items: start;
    `
  );
  return grid;
}

function createCard(document: Document): HTMLDivElement {
  const card = document.createElement("div");
  card.setAttribute(
    "style",
    `
      border: 1px solid #ccc;
      border-radius: 10px;
      padding: 12px;
      background: #ffffff;
      background-color: #ffffff;

      box-sizing: border-box;
      overflow: hidden;

      display: flex;
      flex-direction: column;
      align-items: stretch;
      justify-content: flex-start;
      gap: 10px;

      direction: rtl;
      text-align: right;
      color: ${CARD_TEXT_COLOR};
      font-family: ${CARD_FONT_FAMILY};
      font-size: ${CARD_FONT_SIZE};
      line-height: 1.7;
    `
  );
  return card;
}

function stripPresentationalAttributes(element: HTMLElement): void {
  [
    "style",
    "bgcolor",
    "color",
    "face",
    "size",
    "text",
    "link",
    "vlink",
    "alink",
  ].forEach((attribute) => {
    element.removeAttribute(attribute);
  });
}

/**
 * Clones a DOM subtree while controlling inline styles.
 * Most inline styles are stripped, but `.mask` keeps the minimal subset
 * needed to preserve readable hover content.
 */
function cloneWithControlledStyles(document: Document, node: ChildNode): Node {
  if (node.nodeType === 3) return node.cloneNode(true);

  if (node.nodeType === 1) {
    const src = node as HTMLElement;
    const el = src.cloneNode(false) as HTMLElement;

    const className = (src.getAttribute("class") || "").trim();
    const srcStyle = src.getAttribute("style") || "";

    stripPresentationalAttributes(el);

    const isMask = className.split(/\s+/).includes("mask");

    if (isMask) {
      // Keep only spacing and text-flow styles for mask content.
      const kept = pickStyle(srcStyle, [
        "padding",
        "text-align",
        "direction",
      ]);

      if (kept) el.setAttribute("style", kept);
      else el.removeAttribute("style");
    } else {
      // Drop inline styles everywhere else.
      el.removeAttribute("style");
    }

    src.childNodes.forEach((child) => {
      el.appendChild(cloneWithControlledStyles(document, child));
    });

    return el;
  }

  return node.cloneNode(true);
}

function applyCardTheme(element: HTMLElement): void {
  element.style.setProperty("background", "transparent", "important");
  element.style.setProperty("background-color", "transparent", "important");
  element.style.setProperty("color", CARD_TEXT_COLOR, "important");
  element.style.setProperty("font-family", CARD_FONT_FAMILY, "important");
  element.style.setProperty("font-size", CARD_FONT_SIZE, "important");
}

/**
 * Normalizes content inside a card to prevent overflow.
 * - Images are constrained to the card width.
 * - Text nodes are forced to wrap instead of spilling outside the card.
 */
function normalizeCardContent(card: HTMLElement) {
  // Keep images inside the card bounds.
  card.querySelectorAll("img").forEach((img) => {
    const el = img as HTMLElement;

    // Width and height attributes from the source HTML can force a broken layout.
    el.removeAttribute("width");
    el.removeAttribute("height");

    // Re-apply the responsive sizing we want.
    el.setAttribute(
      "style",
      `
        max-width: 100%;
        height: auto;
        display: block;
        object-fit: contain;
      `
    );
  });

  // Force a uniform card theme across all non-media descendants.
  card.querySelectorAll("*").forEach((node) => {
    const el = node as HTMLElement;
    if (["IMG", "VIDEO", "IFRAME", "SVG", "PATH", "SOURCE", "TRACK"].includes(el.tagName)) {
      return;
    }

    applyCardTheme(el);
    el.style.maxWidth = "100%";
    el.style.overflowWrap = "anywhere";
    el.style.wordBreak = "break-word";
  });

  // `.mask` usually needs to stretch to the full card width.
  card.querySelectorAll(".mask").forEach((m) => {
    const el = m as HTMLElement;
    el.style.width = "100%";
    el.style.boxSizing = "border-box";
  });

  // When `.effect_texthover` wraps media and mask content, keep the wrapper predictable too.
  card.querySelectorAll(".effect_texthover").forEach((h) => {
    const el = h as HTMLElement;
    el.style.maxWidth = "100%";
    el.style.boxSizing = "border-box";
    el.style.overflow = "hidden";
  });
}

type ConvertTablesToCardsOptions = {
  wrapArticle?: boolean;
};

export function convertTablesToCards(
  html: string,
  opts: ConvertTablesToCardsOptions = {},
): string {
  const { wrapArticle = true } = opts;
  const dom = new JSDOM(html);
  const document = dom.window.document;

  // 1) Tables -> grid cards
  const tables = Array.from(document.querySelectorAll("table"));
  tables.forEach((table) => {
    const grid = createGrid(document);

    const tds = Array.from(table.querySelectorAll("td"));
    tds.forEach((td) => {
      const card = createCard(document);

      td.childNodes.forEach((child) => {
        card.appendChild(cloneWithControlledStyles(document, child));
      });

      normalizeCardContent(card);
      grid.appendChild(card);
    });

    table.parentNode?.replaceChild(grid, table);
  });

  // 2) `.effect_texthover` blocks -> grid cards
  const hoverEls = Array.from(document.querySelectorAll(".effect_texthover")) as HTMLElement[];

  // Group by parent so each sibling set becomes one grid in the right location.
  const byParent = new Map<HTMLElement, HTMLElement[]>();
  for (const el of hoverEls) {
    const parent = el.parentElement;
    if (!parent) continue;
    const arr = byParent.get(parent) ?? [];
    arr.push(el);
    byParent.set(parent, arr);
  }

  for (const [parent, els] of byParent.entries()) {
    if (els.length === 0) continue;

    const grid = createGrid(document);

    const first = els[0];
    parent.insertBefore(grid, first);

    for (const el of els) {
      const card = createCard(document);

      // Insert each hover block as a controlled card.
      card.appendChild(cloneWithControlledStyles(document, el));

      normalizeCardContent(card);
      grid.appendChild(card);
    }

    // Remove the original nodes after copying them into the new grid.
    for (const el of els) el.remove();
  }

  const hasStructuralCardTransform = tables.length > 0 || hoverEls.length > 0;
  if (!hasStructuralCardTransform) {
    if (!wrapArticle) {
      return html;
    }

    if (!shouldWrapAsArticle(html)) {
      return html;
    }

    return `<!-- קטע טקסט מעוצב עם רקע ורוד בהיר להטמעה במודל -->
<div style="width: 100%; max-width: 900px; margin: 20px auto; padding: 30px; background: #ffffff; background-color: #ffffff; border-radius: 15px; border: 1px solid #e5e7eb; box-shadow: 0 2px 10px rgba(0,0,0,0.05); font-family: 'Assistant', 'Segoe UI', Arial, sans-serif; font-size: 1.125rem; direction: rtl; line-height: 1.8; color: #000;">
<div style="margin: 0; font-size: 1.125rem; text-align: justify; color: #000;">${html}</div>
</div>`;
  }

  return dom.serialize();
}

