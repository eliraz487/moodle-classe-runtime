import { JSDOM } from "jsdom";

type WrapOptions = {
  groupConsecutive?: boolean;
};

type HighlightTheme = "default" | "pink";

const CONTENT_FONT_FAMILY = "'Assistant', 'Segoe UI', Arial, sans-serif";
const CONTENT_TEXT_COLOR = "#000";
const CONTENT_FONT_SIZE = "1.125rem";

const DEFAULT_WRAPPER_STYLE =
  "width: 100%; max-width: 900px; margin: 20px auto; padding: 30px; " +
  "background: #ffffff; background-color: #ffffff; border-radius: 15px; border: 1px solid #e5e7eb; " +
  "box-shadow: 0 2px 10px rgba(0,0,0,0.05); " +
  `font-family: ${CONTENT_FONT_FAMILY}; font-size: ${CONTENT_FONT_SIZE}; ` +
  `direction: rtl; line-height: 1.8; color: ${CONTENT_TEXT_COLOR};`;

const PINK_WRAPPER_STYLE =
  "width: 100%; max-width: 900px; margin: 20px auto; padding: 30px; " +
  "background: #fff1f1; background-color: #fff1f1; border-radius: 15px; border: 1px solid #ffcccc; " +
  "box-shadow: 0 2px 10px rgba(0,0,0,0.05); " +
  `font-family: ${CONTENT_FONT_FAMILY}; font-size: ${CONTENT_FONT_SIZE}; ` +
  `direction: rtl; line-height: 1.8; color: ${CONTENT_TEXT_COLOR};`;

const P_STYLE =
  `margin: 0; font-size: ${CONTENT_FONT_SIZE}; text-align: justify; color: ${CONTENT_TEXT_COLOR}; font-family: ${CONTENT_FONT_FAMILY};`;

function normalizeText(value: string): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function countWords(value: string): number {
  const text = normalizeText(value);
  if (!text) return 0;
  return text.split(" ").filter(Boolean).length;
}

function containsHeadingTag(p: Element): boolean {
  return p.querySelector("h1,h2,h3,h4,h5,h6") !== null;
}

function hasImage(p: Element): boolean {
  return p.querySelector("img") !== null;
}

function styleLooksLikeHeading(styleText: string): boolean {
  const s = String(styleText ?? "").toLowerCase();
  if (!s) return false;

  const compact = s.replace(/\s+/g, "");
  const centered = compact.includes("text-align:center");
  const largePx = /font-size:\s*(2[6-9]|[3-9]\d)px/.test(s);
  const largePt = /font-size:\s*(2[0-9]|[3-9]\d)pt/.test(s);

  return centered || largePx || largePt;
}

function paragraphLooksLikeTitle(p: Element): boolean {
  if (containsHeadingTag(p) || hasImage(p)) return true;

  const text = normalizeText(p.textContent ?? "");
  if (!text) return false;

  const wordCount = countWords(text);
  const textShort = text.length <= 80 || wordCount <= 12;

  const ownStyle = p.getAttribute("style") ?? "";
  const ownLooksHeading = styleLooksLikeHeading(ownStyle);

  const emphasized = p.querySelector("strong,b") !== null;
  const inlineTags = Array.from(p.children).every((el) =>
    ["STRONG", "B", "SPAN", "EM", "U", "A", "SUB", "SUP", "BR"].includes(
      el.tagName,
    ),
  );

  // Short+emphasized/centered blocks are usually titles/instructions, not article paragraphs.
  if (textShort && (ownLooksHeading || emphasized || inlineTags)) return true;

  // A paragraph whose first styled child looks like heading is likely a title row.
  const firstStyledChild = p.querySelector("[style]");
  if (textShort && firstStyledChild) {
    const childStyle = firstStyledChild.getAttribute("style") ?? "";
    if (styleLooksLikeHeading(childStyle)) return true;
  }

  return false;
}

function hasBackgroundColorStyle(styleText: string): boolean {
  if (!styleText) return false;
  const s = styleText.toLowerCase().replace(/\s+/g, "");
  const hasBg = s.includes("background-color:") || s.includes("background:");
  if (!hasBg) return false;
  if (s.includes("transparent")) return false;
  return true;
}

function normalizeBackgroundToken(value: string): string {
  return String(value ?? "").toLowerCase().replace(/\s+/g, "");
}

function extractBackgroundColorValue(styleText: string): string | null {
  if (!styleText) return null;

  const normalizedStyle = normalizeBackgroundToken(styleText);

  const backgroundColorMatch = normalizedStyle.match(
    /background-color:([^;]+)/,
  );
  if (backgroundColorMatch?.[1]) {
    return backgroundColorMatch[1];
  }

  const backgroundMatch = normalizedStyle.match(/background:([^;]+)/);
  if (backgroundMatch?.[1] && !backgroundMatch[1].includes("transparent")) {
    return backgroundMatch[1];
  }

  return null;
}

function isPinkHighlightBackground(value: string | null): boolean {
  if (!value) return false;

  const normalized = normalizeBackgroundToken(value);
  return (
    normalized.includes("#ffe3e3") ||
    normalized.includes("rgb(255,227,227)") ||
    normalized.includes("rgba(255,227,227,1)")
  );
}

function getParagraphHighlightTheme(p: Element): HighlightTheme | null {
  const ownStyle = p.getAttribute("style") ?? "";
  const ownBackground = extractBackgroundColorValue(ownStyle);

  if (hasBackgroundColorStyle(ownStyle)) {
    return isPinkHighlightBackground(ownBackground) ? "pink" : "default";
  }

  const inner = p.querySelectorAll("[style]");
  for (const el of Array.from(inner)) {
    const styleText = el.getAttribute("style") ?? "";
    if (!hasBackgroundColorStyle(styleText)) continue;

    const background = extractBackgroundColorValue(styleText);
    return isPinkHighlightBackground(background) ? "pink" : "default";
  }

  return null;
}

function paragraphHasColoredBackground(p: Element): boolean {
  return getParagraphHighlightTheme(p) !== null;
}

function stripVisualThemeStyles(root: Element): void {
  const styled = root.querySelectorAll("[style]");
  styled.forEach((el) => {
    const style = el.getAttribute("style") || "";
    const cleaned = style
      .split(";")
      .map((x) => x.trim())
      .filter(Boolean)
      .filter((decl) => {
        const d = decl.toLowerCase().replace(/\s+/g, "");
        return !(
          d.startsWith("background-color:") ||
          d.startsWith("background:") ||
          d.startsWith("color:") ||
          d.startsWith("font-size:") ||
          d.startsWith("font-family:") ||
          d.startsWith("font:")
        );
      })
      .join("; ");
    if (cleaned) el.setAttribute("style", cleaned);
    else el.removeAttribute("style");
  });
}

export function wrapColoredBackgroundParagraphsNode(
  html: string,
  opts: WrapOptions = {}
): string {
  const { groupConsecutive = true } = opts;

  const dom = new JSDOM(`<div id="__root__">${html}</div>`);
  const document = dom.window.document;
  const root = document.getElementById("__root__");
  if (!root) return html;

  const paragraphs = Array.from(root.querySelectorAll("p"));
  if (paragraphs.length === 0) return root.innerHTML;

  const highlighted = new Map<Element, HighlightTheme>();
  paragraphs.forEach((p) => {
    const theme = getParagraphHighlightTheme(p);
    const shouldWrap =
      theme === "pink" || (theme !== null && !paragraphLooksLikeTitle(p));

    if (theme && shouldWrap) {
      highlighted.set(p, theme);
    }
  });

  if (highlighted.size === 0) return root.innerHTML;

  const blocks: Array<{ theme: HighlightTheme; paragraphs: Element[] }> = [];

  if (!groupConsecutive) {
    highlighted.forEach((theme, p) => blocks.push({ theme, paragraphs: [p] }));
  } else {
    let current: Element[] = [];
    let currentTheme: HighlightTheme | null = null;
    for (const p of paragraphs) {
      const theme = highlighted.get(p);
      if (theme) {
        if (currentTheme && currentTheme !== theme && current.length) {
          blocks.push({ theme: currentTheme, paragraphs: current });
          current = [];
        }
        current.push(p);
        currentTheme = theme;
      } else if (current.length) {
        blocks.push({ theme: currentTheme ?? "default", paragraphs: current });
        current = [];
        currentTheme = null;
      }
    }
    if (current.length) {
      blocks.push({ theme: currentTheme ?? "default", paragraphs: current });
    }
  }

  blocks.forEach(({ theme, paragraphs: block }) => {
    const wrapper = document.createElement("div");
    wrapper.setAttribute(
      "style",
      theme === "pink" ? PINK_WRAPPER_STYLE : DEFAULT_WRAPPER_STYLE,
    );

    block.forEach((p, idx) => {
      const clone = p.cloneNode(true) as Element;

      stripVisualThemeStyles(clone);

      clone.setAttribute(
        "style",
        idx === 0 ? P_STYLE : `${P_STYLE} margin-top: 20px;`
      );

      wrapper.appendChild(clone);
    });

    const first = block[0];
    first.replaceWith(wrapper);
    for (let i = 1; i < block.length; i++) block[i].remove();
  });

  return root.innerHTML;
}
