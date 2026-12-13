const idCollator = new Intl.Collator("he", {
  numeric: true,
  sensitivity: "base",
});

function normalizeSortValue(value: string | undefined): string {
  return value?.trim() ?? "";
}

function normalizeText(value: string | undefined): string {
  return value?.trim().toLocaleLowerCase("he") ?? "";
}

export function compareSortValues(left: string, right: string): number {
  if (!left && !right) {
    return 0;
  }

  if (!left) {
    return 1;
  }

  if (!right) {
    return -1;
  }

  const leftAsNumber = Number(left);
  const rightAsNumber = Number(right);

  if (Number.isFinite(leftAsNumber) && Number.isFinite(rightAsNumber)) {
    return leftAsNumber - rightAsNumber;
  }

  return idCollator.compare(left, right);
}

export function comparePreferredId(
  leftPreferred: string | undefined,
  leftFallback: string,
  rightPreferred: string | undefined,
  rightFallback: string,
): number {
  const leftPreferredValue = normalizeSortValue(leftPreferred);
  const rightPreferredValue = normalizeSortValue(rightPreferred);

  if (leftPreferredValue && rightPreferredValue) {
    const byPreferredId = compareSortValues(leftPreferredValue, rightPreferredValue);
    if (byPreferredId !== 0) {
      return byPreferredId;
    }

    return compareSortValues(
      normalizeSortValue(leftFallback),
      normalizeSortValue(rightFallback),
    );
  }

  if (leftPreferredValue && !rightPreferredValue) {
    return -1;
  }

  if (!leftPreferredValue && rightPreferredValue) {
    return 1;
  }

  return compareSortValues(
    normalizeSortValue(leftFallback),
    normalizeSortValue(rightFallback),
  );
}

export function compareByNameWithFallback(
  leftName: string,
  rightName: string,
  tieBreaker: number,
): number {
  const byName = idCollator.compare(normalizeSortValue(leftName), normalizeSortValue(rightName));
  if (byName !== 0) {
    return byName;
  }

  return tieBreaker;
}

export function normalizePositiveInteger(value: number | undefined): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    return null;
  }

  return value;
}

export function filterByName<T>(
  items: T[],
  query: string,
  readText: (item: T) => string | undefined,
): T[] {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) {
    return items;
  }

  return items.filter((item) => normalizeText(readText(item)).includes(normalizedQuery));
}

export function sortByOption<T, TSortOption extends string>(
  items: T[],
  sortOption: TSortOption,
  comparators: Record<TSortOption, (left: T, right: T) => number>,
): T[] {
  return [...items].sort(comparators[sortOption]);
}
