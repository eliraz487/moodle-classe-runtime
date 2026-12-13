// npm i jsdom
import { JSDOM } from "jsdom";

type ClasseData = { type: string; html: string };

export function renderTextParaQuestion(data: string) {
  const inner = normalizeTinyMceHtml(data);
  return `<section class="rendered-widget">${inner}</section>`;
}

function normalizeTinyMceHtml(html: string) {
  const dom = new JSDOM(`<body>${html}</body>`);
  const doc = dom.window.document;

  // 1) remove TinyMCE noise attributes: data-mce-*
  doc.querySelectorAll<HTMLElement>("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.startsWith("data-mce-")) el.removeAttribute(attr.name);
    }
  });

  // 2) aligncenter => responsive centered image
  doc.querySelectorAll<HTMLImageElement>("img.aligncenter").forEach((img) => {
    // keep existing classes, just add bootstrap-like responsive class
    img.classList.add("img-fluid");

    const existing = (img.getAttribute("style") || "").trim().replace(/;+\s*$/g, "");
    const mustHave = [
      "display:block",
      "margin-left:auto",
      "margin-right:auto",
      "max-width:100%",
      "height:auto",
    ];

    img.setAttribute("style", mergeStyle(existing, mustHave));
  });

  return doc.body.innerHTML;
}

function mergeStyle(existing: string, additions: string[]) {
  const existingMap = new Map<string, string>();

  // parse existing style into map
  existing
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .forEach((decl) => {
      const i = decl.indexOf(":");
      if (i === -1) return;
      const prop = decl.slice(0, i).trim().toLowerCase();
      const val = decl.slice(i + 1).trim();
      if (prop) existingMap.set(prop, val);
    });

  // add only if missing
  additions.forEach((decl) => {
    const i = decl.indexOf(":");
    if (i === -1) return;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (prop && !existingMap.has(prop)) existingMap.set(prop, val);
  });

  // rebuild style
  return Array.from(existingMap.entries())
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
}
