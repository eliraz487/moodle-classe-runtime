import type { SplitScreenPage } from "../types/domain";
import type { ModuleEditableModel, ModuleEditableQuestion } from "../types/moduleEditor";

export const UNMAPPED_PAGE_KEY = "unmapped";

export type QuestionPlacement = {
  pageNumber: number | null;
  questionNumber: number | null;
};

export type ModuleQuestionPageGroup = {
  key: string;
  pageKey: string;
  pageNumber: number | null;
  questions: ModuleEditableQuestion[];
};

export type AutomationPageOption = {
  key: string;
  pageNumber: number | null;
  label: string;
  questionCount: number;
  splitPageCount: number;
  splitItemCount: number;
};

const PAGE_PATTERN = /(?:^|[\s-])(?:page|עמוד)\s+(\d+)\b/i;
const QUESTION_PATTERN = /(?:^|[\s-])(?:question|שאלה)\s+(\d+)\b/i;

export function getAutomationPageKey(pageNumber: number | null): string {
  return pageNumber === null ? UNMAPPED_PAGE_KEY : `page:${pageNumber}`;
}

export function getAutomationPageLabel(pageNumber: number | null): string {
  return pageNumber === null ? "ללא שיוך" : `עמוד ${pageNumber}`;
}

export function parseQuestionPlacement(questionName: string): QuestionPlacement {
  const normalizedName = questionName.trim();
  if (!normalizedName) {
    return {
      pageNumber: null,
      questionNumber: null,
    };
  }

  const pageMatch = normalizedName.match(PAGE_PATTERN);
  const questionMatch = normalizedName.match(QUESTION_PATTERN);

  const parsedPageNumber = pageMatch ? Number(pageMatch[1]) : Number.NaN;
  const parsedQuestionNumber = questionMatch ? Number(questionMatch[1]) : Number.NaN;

  return {
    pageNumber:
      Number.isInteger(parsedPageNumber) && parsedPageNumber >= 1 ? parsedPageNumber : null,
    questionNumber:
      Number.isInteger(parsedQuestionNumber) && parsedQuestionNumber >= 1
        ? parsedQuestionNumber
        : null,
  };
}

export function groupModuleQuestionsByPage(model: ModuleEditableModel): ModuleQuestionPageGroup[] {
  const groupsByKey = new Map<string, ModuleQuestionPageGroup>();

  model.questions.forEach((question) => {
    const placement = parseQuestionPlacement(question.questionName);
    const pageKey = getAutomationPageKey(placement.pageNumber);
    const existingGroup = groupsByKey.get(pageKey);

    if (existingGroup) {
      existingGroup.questions.push(question);
      return;
    }

    groupsByKey.set(pageKey, {
      key: pageKey,
      pageKey,
      pageNumber: placement.pageNumber,
      questions: [question],
    });
  });

  return Array.from(groupsByKey.values()).sort((left, right) => {
    if (left.pageNumber === null && right.pageNumber === null) return 0;
    if (left.pageNumber === null) return 1;
    if (right.pageNumber === null) return -1;
    return left.pageNumber - right.pageNumber;
  });
}

export function buildAutomationPageOptions(
  pages: SplitScreenPage[],
  groups: ModuleQuestionPageGroup[],
): AutomationPageOption[] {
  const optionsByKey = new Map<string, AutomationPageOption>();

  pages.forEach((page) => {
    const key = getAutomationPageKey(page.pageNumber);
    const existing = optionsByKey.get(key);

    if (existing) {
      existing.splitPageCount += 1;
      existing.splitItemCount += page.items.length;
      return;
    }

    optionsByKey.set(key, {
      key,
      pageNumber: page.pageNumber,
      label: getAutomationPageLabel(page.pageNumber),
      questionCount: 0,
      splitPageCount: 1,
      splitItemCount: page.items.length,
    });
  });

  groups.forEach((group) => {
    const existing = optionsByKey.get(group.pageKey);

    if (existing) {
      existing.questionCount = group.questions.length;
      return;
    }

    optionsByKey.set(group.pageKey, {
      key: group.pageKey,
      pageNumber: group.pageNumber,
      label: getAutomationPageLabel(group.pageNumber),
      questionCount: group.questions.length,
      splitPageCount: 0,
      splitItemCount: 0,
    });
  });

  return Array.from(optionsByKey.values()).sort((left, right) => {
    if (left.pageNumber === null && right.pageNumber === null) return 0;
    if (left.pageNumber === null) return 1;
    if (right.pageNumber === null) return -1;
    return left.pageNumber - right.pageNumber;
  });
}
