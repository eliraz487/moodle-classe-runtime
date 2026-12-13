import type { DragItem } from "../class-e-shared/ddwtosTypes";
import { htmlToText } from "../class-e-shared/htmlUtils";
import { cdata, num, xmlEscapeText } from "./quiz";

export type GapfillQuestion = {
  kind: "gapfill";
  idnumber: string;
  name: string;
  questionHtml: string;
  answers: string[];

  defaultgrade?: number;
  penalty?: number;
  hidden?: 0 | 1;

  answerdisplay?: "dragdrop" | "dropdown" | "plain";
  delimitchars?: string;
  casesensitive?: 0 | 1;
  noduplicates?: 0 | 1;
  disableregex?: 0 | 1;
  fixedgapsize?: number;
  optionsaftertext?: 0 | 1;
  letterhints?: 0 | 1;
  singleuse?: 0 | 1;

  generalfeedbackHtml?: string;
  correctfeedbackHtml?: string;
  partiallycorrectfeedbackHtml?: string;
  incorrectfeedbackHtml?: string;

  toXml: (categoryPath: string) => string;
};

export type GapfillInlinePayload = {
  questionHtml: string;
  dragitems: DragItem[];
};

function normalizeGapfillAnswer(rawValue: string): string {
  const plainText = htmlToText(String(rawValue ?? ""))
    .replaceAll("[", "")
    .replaceAll("]", "")
    .trim();

  if (!plainText) {
    throw new Error("gapfill-inline: answer text must not be empty");
  }

  return plainText;
}

function replaceIndexedPlaceholders(
  questionHtml: string,
  dragitems: DragItem[],
): { questionHtml: string; answers: string[] } {
  const answerByIndex = new Map<number, string>();

  dragitems.forEach((dragItem, index) => {
    const answerIndex = Number(dragItem?.no ?? index + 1);
    if (!Number.isInteger(answerIndex) || answerIndex < 1) {
      throw new Error(`gapfill-inline: invalid drag item index "${String(dragItem?.no)}"`);
    }

    answerByIndex.set(answerIndex, normalizeGapfillAnswer(dragItem?.html ?? ""));
  });

  const answers: string[] = [];
  const nextQuestionHtml = questionHtml.replace(/\[\[(\d+)\]\]/g, (match, rawIndex) => {
    const answerIndex = Number(rawIndex);
    const answer = answerByIndex.get(answerIndex);

    if (!answer) {
      throw new Error(
        `gapfill-inline: missing answer text for placeholder index ${answerIndex}`,
      );
    }

    answers.push(answer);
    return `[${answer}]`;
  });

  if (answers.length === 0) {
    throw new Error("gapfill-inline: payload.questionHtml must include at least one [[n]] placeholder");
  }

  return {
    questionHtml: nextQuestionHtml,
    answers,
  };
}

export function createGapfillQuestionFromInlineText(
  idnumber: string,
  name: string,
  payload: GapfillInlinePayload,
  opts?: Omit<
    GapfillQuestion,
    "kind" | "idnumber" | "name" | "questionHtml" | "answers" | "toXml"
  >,
): GapfillQuestion {
  if (!payload?.questionHtml?.trim()) {
    throw new Error("gapfill-inline: payload.questionHtml is required");
  }

  if (!payload?.dragitems?.length) {
    throw new Error("gapfill-inline: payload.dragitems must be non-empty");
  }

  const normalizedInlinePayload = replaceIndexedPlaceholders(
    payload.questionHtml,
    payload.dragitems,
  );

  const q: GapfillQuestion = {
    kind: "gapfill",
    idnumber,
    name,
    questionHtml: normalizedInlinePayload.questionHtml,
    answers: normalizedInlinePayload.answers,

    defaultgrade: opts?.defaultgrade ?? 1,
    penalty: opts?.penalty ?? 0.3333333,
    hidden: opts?.hidden ?? 0,

    answerdisplay: opts?.answerdisplay ?? "dragdrop",
    delimitchars: opts?.delimitchars ?? "[]",
    casesensitive: opts?.casesensitive ?? 0,
    noduplicates: opts?.noduplicates ?? 0,
    disableregex: opts?.disableregex ?? 0,
    fixedgapsize: opts?.fixedgapsize ?? 0,
    optionsaftertext: opts?.optionsaftertext ?? 0,
    letterhints: opts?.letterhints ?? 0,
    singleuse: opts?.singleuse ?? 0,

    generalfeedbackHtml: opts?.generalfeedbackHtml ?? "",
    correctfeedbackHtml: opts?.correctfeedbackHtml ?? "<p>תשובתך נכונה.</p>",
    partiallycorrectfeedbackHtml:
      opts?.partiallycorrectfeedbackHtml ?? "<p>תשובתך נכונה חלקית.</p>",
    incorrectfeedbackHtml:
      opts?.incorrectfeedbackHtml ?? "<p>תשובתך אינה נכונה.</p>",

    toXml(categoryPath: string) {
      const answersXml = q.answers
        .map((answer) =>
          [
            `    <answer fraction="100" format="moodle_auto_format">`,
            `      <text>${xmlEscapeText(answer)}</text>`,
            `      <feedback format="moodle_auto_format"><text></text></feedback>`,
            `    </answer>`,
          ].join("\n"),
        )
        .join("\n");

      return [
        `  <question type="gapfill">`,
        `    <category><text>${xmlEscapeText(categoryPath)}</text></category>`,
        `    <name><text>${xmlEscapeText(q.name)}</text></name>`,
        `    <questiontext format="html"><text>${cdata(q.questionHtml)}</text></questiontext>`,
        `    <generalfeedback format="html"><text>${q.generalfeedbackHtml?.trim() ? cdata(q.generalfeedbackHtml) : ""}</text></generalfeedback>`,
        `    <defaultgrade>${num(q.defaultgrade!)}</defaultgrade>`,
        `    <penalty>${num(q.penalty!)}</penalty>`,
        `    <hidden>${q.hidden}</hidden>`,
        `    <idnumber>${xmlEscapeText(q.idnumber ?? "")}</idnumber>`,
        `    <answerdisplay>${xmlEscapeText(q.answerdisplay ?? "dragdrop")}</answerdisplay>`,
        `    <delimitchars>${xmlEscapeText(q.delimitchars ?? "[]")}</delimitchars>`,
        `    <casesensitive>${q.casesensitive}</casesensitive>`,
        `    <noduplicates>${q.noduplicates}</noduplicates>`,
        `    <disableregex>${q.disableregex}</disableregex>`,
        `    <fixedgapsize>${num(q.fixedgapsize ?? 0, 0)}</fixedgapsize>`,
        `    <optionsaftertext>${q.optionsaftertext}</optionsaftertext>`,
        `    <letterhints>${q.letterhints}</letterhints>`,
        `    <singleuse>${q.singleuse}</singleuse>`,
        `    <correctfeedback format="html"><text>${cdata(q.correctfeedbackHtml ?? "")}</text></correctfeedback>`,
        `    <partiallycorrectfeedback format="html"><text>${cdata(q.partiallycorrectfeedbackHtml ?? "")}</text></partiallycorrectfeedback>`,
        `    <incorrectfeedback format="html"><text>${cdata(q.incorrectfeedbackHtml ?? "")}</text></incorrectfeedback>`,
        answersXml,
        `  </question>`,
      ].join("\n");
    },
  };

  return q;
}
