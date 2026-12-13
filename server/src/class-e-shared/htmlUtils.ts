import { JSDOM } from "jsdom";

export function removeImagesFromHtml(html: string): string {
  const dom = new JSDOM(html);
  const document = dom.window.document;

  document.querySelectorAll("img").forEach((image) => {
    image.remove();
  });

  return document.body.innerHTML;
}

export function removeSpecificTagsKeepContent(
  html: string,
  tagsToRemove: string[],
): string {
  const dom = new JSDOM(html);
  const document = dom.window.document;

  tagsToRemove.forEach((tag) => {
    const elements = Array.from(document.querySelectorAll(tag));

    elements.forEach((element) => {
      const parent = element.parentNode;
      if (!parent) {
        return;
      }

      while (element.firstChild) {
        parent.insertBefore(element.firstChild, element);
      }

      parent.removeChild(element);
    });
  });

  return document.body.innerHTML;
}

type NormalizeHtmlBlockSpacingOptions = {
  removeImages?: boolean;
};

const BLOCK_TAG_NAMES = new Set([
  "ARTICLE",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "P",
  "SECTION",
  "TD",
  "TH",
  "TR",
]);

export function normalizeHtmlBlockSpacing(
  html: string,
  options: NormalizeHtmlBlockSpacingOptions = {},
): string {
  if (!html || typeof html !== "string") {
    return "";
  }

  const dom = new JSDOM(`<body>${html}</body>`);
  const { document } = dom.window;

  document.querySelectorAll("script, style").forEach((element) => {
    element.remove();
  });

  document
    .querySelectorAll(
      "[data-mce-src], [data-mce-href], [data-mce-style], [data-uw-rm-alt-original]",
    )
    .forEach((element) => {
      element.removeAttribute("data-mce-src");
      element.removeAttribute("data-mce-href");
      element.removeAttribute("data-mce-style");
      element.removeAttribute("data-uw-rm-alt-original");
    });

  if (options.removeImages) {
    document.querySelectorAll("img").forEach((image) => {
      image.remove();
    });
  }

  const blockSelector = Array.from(BLOCK_TAG_NAMES)
    .map((tagName) => tagName.toLowerCase())
    .join(",");
  const blocks = Array.from(document.body.querySelectorAll(blockSelector));
  const leafBlocks = blocks.filter(
    (element) =>
      !Array.from(element.children).some((child) =>
        BLOCK_TAG_NAMES.has(child.tagName),
      ),
  );
  const sourceBlocks = leafBlocks.length > 0 ? leafBlocks : [document.body];
  const fragments = sourceBlocks
    .map((element) => element.innerHTML.trim())
    .filter((fragment) => {
      const text = htmlToText(fragment);
      const hasMedia = /<(img|iframe|video|audio|object|embed)\b/i.test(fragment);
      return Boolean(text || hasMedia);
    });

  if (fragments.length === 0) {
    return "";
  }

  return fragments.join("<br>\n");
}

export function htmlToText(html: string): string {
  if (!html || typeof html !== "string") {
    return "";
  }

  const dom = new JSDOM(`<body>${html}</body>`);
  const { document, Node } = dom.window;

  document.querySelectorAll("script, style").forEach((element) => {
    element.remove();
  });

  const blockBreakTags = new Set([
    "DIV",
    "P",
    "LI",
    "TR",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "SECTION",
    "ARTICLE",
  ]);

  const chunks: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      chunks.push(node.textContent ?? "");
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }

    const element = node as Element;
    if (element.tagName === "BR") {
      chunks.push("\n");
      return;
    }

    for (const child of Array.from(element.childNodes)) {
      walk(child);
    }

    if (blockBreakTags.has(element.tagName)) {
      chunks.push("\n");
    }
  };

  for (const child of Array.from(document.body.childNodes)) {
    walk(child);
  }

  return chunks.join("").replaceAll("\u00A0", " ").replace(/\s+/g, " ").trim();
}
