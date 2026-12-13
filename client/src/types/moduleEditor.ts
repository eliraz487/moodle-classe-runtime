export type ModuleEditableFieldKind =
  | "questiontext"
  | "introduction"
  | "answer"
  | "subquestion"
  | "subanswer"
  | "responsetemplate"
  | "wordselect_answer"
  | "dragbox"
  | "drag";

export type ModuleEditableField = {
  id: string;
  questionIndex: number;
  questionType: string;
  questionName: string;
  label: string;
  kind: ModuleEditableFieldKind;
  route: number[];
  value: string;
};

export type ModuleEditableQuestion = {
  key: string;
  questionIndex: number;
  questionType: string;
  questionName: string;
  fields: ModuleEditableField[];
};

export type ModuleEditableModel = {
  questions: ModuleEditableQuestion[];
  fields: ModuleEditableField[];
  parseErrors: string[];
};

export type ModuleEditMap = Record<string, string>;
