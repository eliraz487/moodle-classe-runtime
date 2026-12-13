type XmlPreviewProps = {
  title: string;
  xml: string;
  emptyText: string;
  onCopy: () => void;
  eyebrow?: string;
  filename?: string;
};

export function XmlPreview(props: XmlPreviewProps) {
  return (
    <section className="xml-preview">
      <div className="xml-preview__head">
        <div className="xml-preview__heading">
          <span className="xml-preview__eyebrow">{props.eyebrow ?? "Raw Output"}</span>
          <h4>{props.title}</h4>
        </div>
        <button type="button" onClick={props.onCopy} disabled={!props.xml}>
          העתקה
        </button>
      </div>

      {props.xml ? (
        <div className="xml-preview__surface">
          <div className="xml-preview__codebar">
            <span className="xml-preview__dot" />
            <span className="xml-preview__dot" />
            <span className="xml-preview__dot" />
            <span className="xml-preview__filename">{props.filename ?? "output.xml"}</span>
          </div>
          <textarea className="xml-preview__content" readOnly value={props.xml} />
        </div>
      ) : (
        <div className="xml-preview__empty-state">{props.emptyText}</div>
      )}
    </section>
  );
}
