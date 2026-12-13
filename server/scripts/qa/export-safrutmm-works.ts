import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type LoginResponse = {
  access_token?: string;
};

type LibraryClassification = {
  key?: string;
  value?: string;
};

type RootCollectionEntry = {
  data?: {
    id?: number;
    title?: string;
    classifications?: LibraryClassification[];
  };
};

type RootCollectionsResponse = Array<{
  entries?: RootCollectionEntry[];
}>;

type SafrutmmGenre = "שירה" | "דרמה" | "רומאן" | "סיפור קצר";

type SafrutmmWork = {
  id: number;
  title: string;
  genre: SafrutmmGenre;
  cluster: string | null;
  pair: string | null;
  classificationValues: string[];
};

const LIBRARY_SLUG = "safrutmm";
const AUTH_BASE_URL = "https://www.classe.world/auth/dj-rest-auth";
const LIBRARY_BASE_URL = "https://www.classe.world/library-be";
const GENRE_ORDER: SafrutmmGenre[] = ["שירה", "דרמה", "רומאן", "סיפור קצר"];
const GENRE_SET = new Set<SafrutmmGenre>(GENRE_ORDER);
const CLUSTER_PREFIX = "מקבץ ";
const PAIR_PREFIX = "צמד ";
const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const OUTPUT_FILE = path.resolve(REPO_ROOT, "server", "src", "library-data", "safrutmmWorks.ts");

function escapeTypeScriptString(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
}

async function login(username: string, password: string): Promise<string> {
  const response = await fetch(`${AUTH_BASE_URL}/login/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const body = (await response.json().catch(() => ({}))) as LoginResponse;
  if (!response.ok || !body.access_token) {
    throw new Error(`Classe login failed (${response.status})`);
  }

  return body.access_token;
}

async function fetchRootCollectionEntries(jwt: string): Promise<RootCollectionEntry[]> {
  const response = await fetch(`${LIBRARY_BASE_URL}/library/${LIBRARY_SLUG}/root-collections/`, {
    headers: { Authorization: `JWT ${jwt}` },
  });
  const body = (await response.json().catch(() => [])) as RootCollectionsResponse;
  if (!response.ok) {
    throw new Error(`Fetching root collections failed (${response.status})`);
  }

  return Array.isArray(body?.[0]?.entries) ? body[0].entries : [];
}

function mapWork(entry: RootCollectionEntry): SafrutmmWork | null {
  const id = entry.data?.id;
  const title = String(entry.data?.title ?? "").trim();
  const classifications = Array.isArray(entry.data?.classifications)
    ? entry.data.classifications
        .map((classification) => ({
          key: String(classification.key ?? "").trim(),
          value: String(classification.value ?? "").trim(),
        }))
        .filter((classification) => classification.key && classification.value)
    : [];

  if (!Number.isFinite(id) || !title || classifications.length === 0) {
    return null;
  }

  const genreClassification = classifications.find((classification) =>
    GENRE_SET.has(classification.key as SafrutmmGenre),
  );
  if (!genreClassification) {
    return null;
  }

  const classificationValues = classifications.map((classification) => classification.value);
  const cluster =
    classificationValues.find((value) => value.startsWith(CLUSTER_PREFIX)) ?? null;
  const pair = classificationValues.find((value) => value.startsWith(PAIR_PREFIX)) ?? null;

  return {
    id,
    title,
    genre: genreClassification.key as SafrutmmGenre,
    cluster,
    pair,
    classificationValues,
  };
}

function compareWorks(left: SafrutmmWork, right: SafrutmmWork): number {
  const leftGenreIndex = GENRE_ORDER.indexOf(left.genre);
  const rightGenreIndex = GENRE_ORDER.indexOf(right.genre);
  if (leftGenreIndex !== rightGenreIndex) {
    return leftGenreIndex - rightGenreIndex;
  }

  const leftCluster = left.cluster ?? "";
  const rightCluster = right.cluster ?? "";
  if (leftCluster !== rightCluster) {
    return leftCluster.localeCompare(rightCluster, "he");
  }

  const leftPair = left.pair ?? "";
  const rightPair = right.pair ?? "";
  if (leftPair !== rightPair) {
    return leftPair.localeCompare(rightPair, "he");
  }

  return left.title.localeCompare(right.title, "he");
}

function renderTypeScriptFile(works: SafrutmmWork[]): string {
  const entries = works
    .map((work) => {
      const classificationValues = work.classificationValues
        .map((value) => `'${escapeTypeScriptString(value)}'`)
        .join(", ");

      return [
        "  {",
        `    id: ${work.id},`,
        `    title: '${escapeTypeScriptString(work.title)}',`,
        `    genre: '${escapeTypeScriptString(work.genre)}',`,
        `    cluster: ${work.cluster ? `'${escapeTypeScriptString(work.cluster)}'` : "null"},`,
        `    pair: ${work.pair ? `'${escapeTypeScriptString(work.pair)}'` : "null"},`,
        `    classificationValues: [${classificationValues}],`,
        "  },",
      ].join("\n");
    })
    .join("\n");

  return `export type SafrutmmGenre = "שירה" | "דרמה" | "רומאן" | "סיפור קצר";

export type SafrutmmWork = {
  id: number;
  title: string;
  genre: SafrutmmGenre;
  cluster: string | null;
  pair: string | null;
  classificationValues: string[];
};

export type SafrutmmWorkPlacement = Pick<SafrutmmWork, "genre" | "cluster" | "pair">;

export function normalizeSafrutmmWorkTitle(title: string): string {
  return String(title ?? "")
    .replace(/\\u00a0/g, " ")
    .replace(/\\u05be/g, "-")
    .replace(/ח["”״]נ/g, "חיים נחמן")
    .replace(/\\s*\\/\\s*/g, "/")
    .replace(/\\s+/g, " ")
    .trim();
}

// Generated from https://www.classe.world/library/${LIBRARY_SLUG}/home-page using user p20.
export const SAFRUTMM_WORKS: readonly SafrutmmWork[] = [
${entries}
];

export const SAFRUTMM_WORKS_COUNT = SAFRUTMM_WORKS.length;

export const SAFRUTMM_WORKS_BY_ID = Object.freeze(
  Object.fromEntries(SAFRUTMM_WORKS.map((work) => [String(work.id), work])),
) as Readonly<Record<string, SafrutmmWork>>;

export const SAFRUTMM_WORKS_BY_TITLE = Object.freeze(
  Object.fromEntries(SAFRUTMM_WORKS.map((work) => [work.title, work])),
) as Readonly<Record<string, SafrutmmWork>>;

export const SAFRUTMM_WORKS_BY_NORMALIZED_TITLE = Object.freeze(
  Object.fromEntries(
    SAFRUTMM_WORKS.map((work) => [normalizeSafrutmmWorkTitle(work.title), work]),
  ),
) as Readonly<Record<string, SafrutmmWork>>;

export function getSafrutmmWorkByTitle(title: string): SafrutmmWork | null {
  if (!title) {
    return null;
  }

  return (
    SAFRUTMM_WORKS_BY_TITLE[title] ??
    SAFRUTMM_WORKS_BY_NORMALIZED_TITLE[normalizeSafrutmmWorkTitle(title)] ??
    null
  );
}

export function getSafrutmmWorkPlacementByTitle(title: string): SafrutmmWorkPlacement | null {
  const work = getSafrutmmWorkByTitle(title);
  if (!work) {
    return null;
  }

  return {
    genre: work.genre,
    cluster: work.cluster,
    pair: work.pair,
  };
}
`;
}

async function main(): Promise<void> {
  const username = String(
    process.env.SAFRUTMM_USERNAME ?? process.env.CLASSE_USERNAME ?? "p20",
  ).trim();
  const password = String(
    process.env.SAFRUTMM_PASSWORD ?? process.env.CLASSE_PASSWORD ?? "",
  ).trim();
  if (!username || !password) {
    throw new Error("Missing SAFRUTMM_USERNAME / SAFRUTMM_PASSWORD credentials");
  }

  const jwt = await login(username, password);
  const entries = await fetchRootCollectionEntries(jwt);
  const works = entries.map(mapWork).filter((work): work is SafrutmmWork => work !== null);
  works.sort(compareWorks);

  mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  writeFileSync(OUTPUT_FILE, renderTypeScriptFile(works), "utf8");

  console.log(
    `Generated ${works.length} works for ${LIBRARY_SLUG} -> ${OUTPUT_FILE}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
