import { useState, lazy, Suspense } from "react";
import { Collapse } from "antd";
import type { CollapseProps } from "antd";
import type { ModuleEditMap, ModuleEditableModel } from "../../types/moduleEditor";
import {
  normalizeResponsivePreviewHtml,
  sanitizeEditableHtmlWithMeta,
} from "../../functions/moduleXmlEditor";
import { HtmlPreviewFrame } from "../preview/HtmlPreviewFrame";

const EmbeddedHtmlEditor = lazy(() =>
  import("./EmbeddedHtmlEditor").then((m) => ({ default: m.EmbeddedHtmlEditor }))
);

type ModuleXmlEditorProps = {
  model: ModuleEditableModel;
  edits: ModuleEditMap;
  onEdit: (fieldId: string, value: string) => void;
  onReset: () => void;
  filterQuestionKeys?: string[];
  compact?: boolean;
  hideHeader?: boolean;
  emptyText?: string;
};

type FieldEditMode = "design" | "html";

const EMBED_TAG_PATTERN = /<(iframe|embed|video|audio)\b/i;
const HTML_TAG_PATTERN = /<[^>]+>/;

export function ModuleXmlEditor(props: ModuleXmlEditorProps) {
  const [fieldModes, setFieldModes] = useState<Record<string, FieldEditMode>>({});
  const [sanitizedFieldFlags, setSanitizedFieldFlags] = useState<Record<string, boolean>>({});
  const visibleQuestions = props.filterQuestionKeys
    ? props.model.questions.filter((question) => props.filterQuestionKeys?.includes(question.key))
    : props.model.questions;
  const visibleFieldIds = new Set(
    visibleQuestions.flatMap((question) => question.fields.map((field) => field.id)),
  );
  const changedFieldIds = new Set(
    Object.keys(props.edits).filter((fieldId) => visibleFieldIds.has(fieldId)),
  );
  const changedCount = changedFieldIds.size;
  const filteredFieldCount = Object.entries(sanitizedFieldFlags).filter(
    ([fieldId, isFiltered]) => isFiltered && visibleFieldIds.has(fieldId),
  ).length;
  const sectionClassName = `module-editor${props.compact ? " module-editor--compact" : ""}`;

  if (props.model.parseErrors.length > 0) {
    return (
      <section className={sectionClassName}>
        <div className="module-editor__alert">
          אי אפשר לטעון את עורך המודול עבור ה-XML הנוכחי: {props.model.parseErrors.join(" | ")}
        </div>
      </section>
    );
  }

  if (visibleQuestions.length === 0) {
    return (
      <section className={sectionClassName}>
        <div className="module-editor__empty">
          {props.emptyText ?? "אין שדות עריכה זמינים עבור המודול הנוכחי."}
        </div>
      </section>
    );
  }

  return (
    <section className={sectionClassName}>
      {!props.hideHeader ? (
        <div className="module-editor__head">
          <h4>עריכת Module XML</h4>
          <div className="module-editor__head-actions">
            {changedCount > 0 ? (
              <span className="module-editor__pill">{changedCount} שדות עם שינויים</span>
            ) : null}
            <button type="button" onClick={props.onReset} disabled={changedCount === 0}>
              איפוס עריכות מודול
            </button>
          </div>
        </div>
      ) : null}

      {filteredFieldCount > 0 ? (
        <div className="module-editor__alert">
          תוכן סונן ב-{filteredFieldCount} שדות בגלל מדיניות אבטחה/קישורים.
        </div>
      ) : null}

      <Collapse
        className="module-editor__collapse"
        defaultActiveKey={visibleQuestions[0] ? [visibleQuestions[0].key] : undefined}
        items={visibleQuestions.map<NonNullable<CollapseProps["items"]>[number]>((question) => {
          const questionChangedCount = question.fields.filter((field) =>
            changedFieldIds.has(field.id),
          ).length;

          return (
            {
              key: question.key,
              label: (
                <div className="module-editor__summary-main">
                  <strong>#{question.questionIndex}</strong>
                  <span className="module-editor__type-pill">{question.questionType}</span>
                  <span>{question.questionName}</span>
                </div>
              ),
              extra:
                questionChangedCount > 0 ? (
                  <span className="module-editor__pill">{questionChangedCount} שונו</span>
                ) : undefined,
              children: (
                <div className="module-editor__question-body">
                  {question.fields.map((field) => {
                    const currentValue = props.edits[field.id] ?? field.value;
                    const isChanged = changedFieldIds.has(field.id);
                    const isFiltered = sanitizedFieldFlags[field.id] === true;
                    const mode = fieldModes[field.id] ?? "design";
                    const hasEmbed = EMBED_TAG_PATTERN.test(currentValue);
                    const hasRichContent = hasEmbed || HTML_TAG_PATTERN.test(currentValue);
                    const livePreviewHtml = normalizeResponsivePreviewHtml(currentValue);

                    return (
                      <article key={field.id} className="module-editor__field">
                        <div className="module-editor__field-head">
                          <div className="module-editor__field-copy">
                            <strong>{field.label}</strong>
                            <span>{mode === "design" ? "Structured edit" : "HTML source edit"}</span>
                          </div>
                          <div className="module-editor__field-pills">
                            {isChanged ? <span className="module-editor__pill">נערך</span> : null}
                            {isFiltered ? <span className="module-editor__pill">תוכן סונן</span> : null}
                            {hasEmbed ? <span className="module-editor__pill">Embed</span> : null}
                            {hasRichContent ? <span className="module-editor__pill">Rich</span> : null}
                          </div>
                        </div>

                        <div className="module-editor__field-tools">
                          <div className="module-editor__mode-switch">
                            <button
                              type="button"
                              className={mode === "design" ? "is-active" : ""}
                              onClick={() =>
                                setFieldModes((previous) => ({ ...previous, [field.id]: "design" }))
                              }
                            >
                              עיצוב
                            </button>
                            <button
                              type="button"
                              className={mode === "html" ? "is-active" : ""}
                              onClick={() =>
                                setFieldModes((previous) => ({ ...previous, [field.id]: "html" }))
                              }
                            >
                              HTML מקור
                            </button>
                          </div>
                          <span className="module-editor__hint">לתוכן embed מורכב מומלץ לערוך ב-HTML מקור.</span>
                        </div>

                        {mode === "design" ? (
                          <Suspense fallback={<div className="module-editor__loading-shell" />}>
                            <EmbeddedHtmlEditor
                              className={`module-editor__rich${isChanged ? " module-editor__rich--dirty" : ""}`}
                              value={currentValue}
                              minHeight={220}
                              onChange={(nextValue) => {
                                const sanitizationResult = sanitizeEditableHtmlWithMeta(nextValue);
                                props.onEdit(field.id, sanitizationResult.html);
                                setSanitizedFieldFlags((previous) => ({
                                  ...previous,
                                  [field.id]: sanitizationResult.filteredByPolicy,
                                }));
                              }}
                            />
                          </Suspense>
                        ) : (
                          <div className="module-editor__source-layout">
                            <textarea
                              className="module-editor__source"
                              value={currentValue}
                              onChange={(event) => {
                                const sanitizationResult = sanitizeEditableHtmlWithMeta(event.target.value);
                                props.onEdit(field.id, sanitizationResult.html);
                                setSanitizedFieldFlags((previous) => ({
                                  ...previous,
                                  [field.id]: sanitizationResult.filteredByPolicy,
                                }));
                              }}
                            />
                            <section className="module-editor__source-preview">
                              <strong>תצוגה חיה</strong>
                              {livePreviewHtml ? (
                                <HtmlPreviewFrame
                                  className="module-editor__source-preview-html"
                                  title={`${question.questionName}-${field.label}-live-preview`}
                                  html={livePreviewHtml}
                                />
                              ) : (
                                <span>אין תוכן להצגה.</span>
                              )}
                            </section>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              ),
            }
          );
        })}
      />
    </section>
  );
}
