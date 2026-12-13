import { SAFRUT_GENARAL_PROGRAM } from "./safrut.constants";

export type GenreMapBuildResult = {
  genreByPunitid: Map<string, string>;
  conflictsByPunitid: Map<string, string[]>;
  genreByNormalizedUnitTitle: Map<string, string>;
  conflictsByNormalizedUnitTitle: Map<string, string[]>;
  genreByNormalizedAuthor: Map<string, string>;
  conflictsByNormalizedAuthor: Map<string, string[]>;
};

export function canonicalizeGenreLabel(value: string): string {
  const genre = String(value ?? "").trim();
  if (!genre) {
    return "";
  }

  if (genre.includes("סיפור") && genre.includes("קצר")) {
    return "סיפור קצר";
  }

  if (genre.includes("רומאן") || genre.includes("רומן")) {
    return "רומאן";
  }

  if (genre.includes("שירה")) {
    return "שירה";
  }

  if (genre.includes("דרמה")) {
    return "דרמה";
  }

  if (
    genre.includes("הדרכ") ||
    genre.includes("רפלקט") ||
    genre.includes("מיומנ") ||
    genre.includes("כלים")
  ) {
    return "הדרכה";
  }

  return genre;
}

function normalizePunitid(value: unknown): string {
  const numericValue = typeof value === "number" ? value : Number(String(value ?? ""));
  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return "";
  }

  return String(Math.trunc(numericValue));
}

export function normalizeUnitTitleForMatching(value: string): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/\[[^\]]*]/g, " ")
    .split("/")[0]
    .replace(/["'`\u05F3\u05F4]/g, " ")
    .replace(/[-\u2013\u2014]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractAuthorFromUnitTitle(value: string): string {
  const raw = String(value ?? "");
  if (!raw) {
    return "";
  }

  const normalizedSeparators = raw.replace(/[|\\]/g, "/");
  const separatorIndex = normalizedSeparators.indexOf("/");
  if (separatorIndex < 0) {
    return "";
  }

  return normalizedSeparators
    .slice(separatorIndex + 1)
    .replace(/^\s*מאת\s+/u, "")
    .trim();
}

export function normalizeAuthorNameForMatching(value: string): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["'`\u05F3\u05F4]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildGenreMapFromSafrutConstants(): GenreMapBuildResult {
  const genreByPunitid = new Map<string, string>();
  const conflictSetsByPunitid = new Map<string, Set<string>>();
  const genreByNormalizedUnitTitle = new Map<string, string>();
  const conflictSetsByTitle = new Map<string, Set<string>>();
  const genreByNormalizedAuthor = new Map<string, string>();
  const conflictSetsByAuthor = new Map<string, Set<string>>();

  const subSubjects = SAFRUT_GENARAL_PROGRAM.subSubjects as Record<
    string,
    { units?: ReadonlyArray<Record<string, unknown>> }
  >;

  Object.entries(subSubjects).forEach(([genre, config]) => {
    const canonicalGenre = canonicalizeGenreLabel(genre);
    if (!canonicalGenre) {
      return;
    }

    const units = Array.isArray(config?.units) ? config.units : [];
    units.forEach((unit) => {
      const punitid = normalizePunitid(unit?.punitid);
      if (punitid) {
        const existingGenreByPunitid = genreByPunitid.get(punitid);
        if (!existingGenreByPunitid) {
          genreByPunitid.set(punitid, canonicalGenre);
        } else if (existingGenreByPunitid !== canonicalGenre) {
          const set =
            conflictSetsByPunitid.get(punitid) ??
            new Set<string>([existingGenreByPunitid]);
          set.add(canonicalGenre);
          conflictSetsByPunitid.set(punitid, set);
        }
      }

      const normalizedTitle = normalizeUnitTitleForMatching(String(unit?.name ?? ""));
      if (!normalizedTitle) {
        return;
      }

      const existingGenreByTitle = genreByNormalizedUnitTitle.get(normalizedTitle);
      if (!existingGenreByTitle) {
        genreByNormalizedUnitTitle.set(normalizedTitle, canonicalGenre);
      } else if (existingGenreByTitle !== canonicalGenre) {
        const set =
          conflictSetsByTitle.get(normalizedTitle) ??
          new Set<string>([existingGenreByTitle]);
        set.add(canonicalGenre);
        conflictSetsByTitle.set(normalizedTitle, set);
      }

      const normalizedAuthor = normalizeAuthorNameForMatching(
        extractAuthorFromUnitTitle(String(unit?.name ?? "")),
      );
      if (!normalizedAuthor) {
        return;
      }

      const existingGenreByAuthor = genreByNormalizedAuthor.get(normalizedAuthor);
      if (!existingGenreByAuthor) {
        genreByNormalizedAuthor.set(normalizedAuthor, canonicalGenre);
      } else if (existingGenreByAuthor !== canonicalGenre) {
        const set =
          conflictSetsByAuthor.get(normalizedAuthor) ??
          new Set<string>([existingGenreByAuthor]);
        set.add(canonicalGenre);
        conflictSetsByAuthor.set(normalizedAuthor, set);
      }
    });
  });

  const conflictsByPunitid = new Map<string, string[]>(
    Array.from(conflictSetsByPunitid.entries()).map(([punitid, genres]) => [
      punitid,
      Array.from(genres).sort((left, right) => left.localeCompare(right, "he")),
    ]),
  );

  const conflictsByNormalizedUnitTitle = new Map<string, string[]>(
    Array.from(conflictSetsByTitle.entries()).map(([title, genres]) => [
      title,
      Array.from(genres).sort((left, right) => left.localeCompare(right, "he")),
    ]),
  );

  const conflictsByNormalizedAuthor = new Map<string, string[]>(
    Array.from(conflictSetsByAuthor.entries()).map(([author, genres]) => [
      author,
      Array.from(genres).sort((left, right) => left.localeCompare(right, "he")),
    ]),
  );

  return {
    genreByPunitid,
    conflictsByPunitid,
    genreByNormalizedUnitTitle,
    conflictsByNormalizedUnitTitle,
    genreByNormalizedAuthor,
    conflictsByNormalizedAuthor,
  };
}
