export type Safrut5781UnitTitleParts = {
  categoryName: string | null;
  fullTitle: string;
  hasCategoryPrefix: boolean;
  workTitle: string;
};

function normalizeTitle(value: string): string {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\u05be/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseSafrut5781UnitTitle(
  unitName: string,
): Safrut5781UnitTitleParts {
  const fullTitle = normalizeTitle(unitName);
  const withoutDatasetPrefix = fullTitle.replace(
    /^ספרות\s+תשפ[״"']?א\s*[:|-]\s*/u,
    "",
  );
  const colonIndex = withoutDatasetPrefix.indexOf(":");

  if (colonIndex <= 0) {
    return {
      categoryName: null,
      fullTitle,
      hasCategoryPrefix: false,
      workTitle: withoutDatasetPrefix || fullTitle,
    };
  }

  const categoryName = normalizeTitle(withoutDatasetPrefix.slice(0, colonIndex));
  const workTitle = normalizeTitle(withoutDatasetPrefix.slice(colonIndex + 1));

  return {
    categoryName: categoryName || null,
    fullTitle,
    hasCategoryPrefix: Boolean(categoryName && workTitle),
    workTitle: workTitle || withoutDatasetPrefix,
  };
}
