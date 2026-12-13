import { Collapse } from "antd";
import type { CollapseProps } from "antd";
import type {
  ModuleEditableFieldKind,
  ModuleEditableModel,
  ModuleEditableQuestion,
} from "../../types/moduleEditor";
import {
  getAutomationPageLabel,
  groupModuleQuestionsByPage,
} from "../../functions/automationPageMapping";
import { normalizeResponsivePreviewHtml } from "../../functions/moduleXmlEditor";
import { HtmlPreviewFrame } from "./HtmlPreviewFrame";

type ModuleQuestionsPreviewProps = {
  model: ModuleEditableModel;
  filterPageKeys?: string[];
  title?: string;
  hideHeader?: boolean;
  emptyText?: string;
  compact?: boolean;
};

type PreviewField = {
  key: string;
  kind: ModuleEditableFieldKind;
  label: string;
  value: string;
};

function buildPreviewFields(question: ModuleEditableQuestion): PreviewField[] {
  if (question.questionType !== "wordselect") {
    return question.fields
      .filter((field) => field.kind !== "responsetemplate" || Boolean(field.value?.trim()))
      .map((field) => ({
        key: field.id,
        kind: field.kind,
        label: field.label,
        value: field.value ?? "",
      }));
  }

  const introductionField = question.fields.find((field) => field.kind === "introduction");
  const questionTextField = question.fields.find((field) => field.kind === "questiontext");
  const combinedStemParts = [introductionField?.value?.trim(), questionTextField?.value?.trim()].filter(
    Boolean,
  );

  const remainingFields = question.fields
    .filter((field) => field.kind !== "introduction" && field.kind !== "questiontext")
    .map((field) => ({
      key: field.id,
      kind: field.kind,
      label: field.label,
      value: field.value ?? "",
    }));

  if (combinedStemParts.length === 0) {
    return remainingFields;
  }

  return [
    {
      key: `${question.key}:wordselect-stem`,
      kind: "questiontext",
      label: "תצוגת שאלה",
      value: combinedStemParts.join("\n"),
    },
    ...remainingFields,
  ];
}

function renderQuestionCard(question: ModuleEditableQuestion) {
  const previewFields = buildPreviewFields(question);

  return (
    <article key={question.key} className="module-preview__question">
      <div className="module-preview__question-head">
        <strong>#{question.questionIndex}</strong>
        <span>{question.questionType}</span>
        <span className="module-preview__question-name">{question.questionName}</span>
      </div>

      <div className="module-preview__fields">
        {previewFields.map((field) => {
          const html = normalizeResponsivePreviewHtml(field.value ?? "");
          const className = [
            "module-preview__field",
            field.kind === "responsetemplate" ? "module-preview__field--response-template" : "",
          ].filter(Boolean).join(" ");

          return (
            <article key={field.key} className={className}>
              <strong>{field.label}</strong>
              {html ? (
                <HtmlPreviewFrame
                  className="module-preview__field-html"
                  title={`${question.questionName}-${field.label}`}
                  html={html}
                  maxHeight={320}
                />
              ) : (
                <span className="module-preview__field-empty">אין תוכן</span>
              )}
            </article>
          );
        })}
      </div>
    </article>
  );
}

export function ModuleQuestionsPreview(props: ModuleQuestionsPreviewProps) {
  if (props.model.parseErrors.length > 0) {
    return (
      <section className="module-preview">
        <div className="module-preview__alert">
          אי אפשר להציג תצוגה מקדימה עבור ה-XML הנוכחי: {props.model.parseErrors.join(" | ")}
        </div>
      </section>
    );
  }

  const pageGroups = groupModuleQuestionsByPage(props.model);
  const visibleGroups = props.filterPageKeys
    ? pageGroups.filter((group) => props.filterPageKeys?.includes(group.pageKey))
    : pageGroups;

  if (visibleGroups.length === 0) {
    return (
      <section className="module-preview__empty-state">
        {props.emptyText ?? "אין שאלות להצגה בתצוגה מקדימה."}
      </section>
    );
  }

  const mappedGroups = pageGroups.filter((group) => group.pageNumber !== null).length;

  return (
    <section className={`module-preview${props.compact ? " module-preview--compact" : ""}`}>
      {!props.hideHeader ? (
        <div className="module-preview__head">
          <h4>{props.title ?? "תצוגה מקדימה - שאלות מודול"}</h4>
          <div className="module-preview__head-pills">
            <span>{props.model.questions.length} שאלות</span>
            <span>{mappedGroups} עמודים</span>
          </div>
        </div>
      ) : null}

      <Collapse
        className="module-preview__collapse"
        defaultActiveKey={visibleGroups[0] ? [visibleGroups[0].key] : undefined}
        items={visibleGroups.map<NonNullable<CollapseProps["items"]>[number]>((group) => ({
          key: group.key,
          label: (
            <div className="module-preview__group-summary-main">
              <strong>{getAutomationPageLabel(group.pageNumber)}</strong>
              <span>{group.questions.length} שאלות</span>
            </div>
          ),
          children: (
            <div className="module-preview__list">
              {group.questions.map((question) => renderQuestionCard(question))}
            </div>
          ),
        }))}
      />
    </section>
  );
}
