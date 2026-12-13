import { useEffect, useMemo, useRef } from "react";

type HtmlPreviewFrameProps = {
  html: string;
  title: string;
  className?: string;
  direction?: "rtl" | "ltr";
  minHeight?: number;
  maxHeight?: number;
};

function buildPreviewMarkup(html: string, direction: "rtl" | "ltr"): string {
  return `
    <link rel="stylesheet" href="/preview-content.css" />
    <main class="preview-document__root" dir="${direction}">${html}</main>
  `;
}

export function HtmlPreviewFrame({
  html,
  title,
  className,
  direction = "rtl",
}: HtmlPreviewFrameProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const markup = useMemo(() => buildPreviewMarkup(html, direction), [direction, html]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    const shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    shadowRoot.innerHTML = markup;
  }, [markup]);

  return (
    <div className={`html-preview-frame${className ? ` ${className}` : ""}`} aria-label={title}>
      <div ref={hostRef} className="html-preview-frame__host" />
    </div>
  );
}
