import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SAFRUTMM_WORKS } from "../../src/library-data/safrutmmWorks";

type LoginResponse = {
  access_token?: string;
};

type AddToMyUnitsResponse = {
  unit_id?: number;
};

type AddResult = {
  workId: number;
  title: string;
  unitId: number | null;
  success: boolean;
  error: string | null;
};

const AUTH_BASE_URL = "https://www.classe.world/auth/dj-rest-auth";
const LIBRARY_BASE_URL = "https://www.classe.world/library-be";
const CURRENT_PAGE_URL = "https://www.classe.world/library/safrutmm/base/";
const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const OUTPUT_FILE = path.resolve(
  REPO_ROOT,
  "server",
  "output",
  "automation",
  "safrutmm-add-to-my-units-report.json",
);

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

async function addWorkToMyUnits(jwt: string, workId: number): Promise<AddToMyUnitsResponse> {
  const response = await fetch(`${LIBRARY_BASE_URL}/collection-entries/${workId}/add-my-units/`, {
    method: "POST",
    headers: {
      Authorization: `JWT ${jwt}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ currentPageUrl: CURRENT_PAGE_URL }),
  });
  const body = (await response.json().catch(() => ({}))) as AddToMyUnitsResponse;
  if (!response.ok) {
    throw new Error(`add-my-units failed (${response.status})`);
  }

  return body;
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
  const results: AddResult[] = [];

  for (const work of SAFRUTMM_WORKS) {
    try {
      const response = await addWorkToMyUnits(jwt, work.id);
      results.push({
        workId: work.id,
        title: work.title,
        unitId:
          typeof response.unit_id === "number" && Number.isFinite(response.unit_id)
            ? response.unit_id
            : null,
        success: true,
        error: null,
      });
    } catch (error) {
      results.push({
        workId: work.id,
        title: work.title,
        unitId: null,
        success: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    attempted: results.length,
    succeeded: results.filter((result) => result.success).length,
    failed: results.filter((result) => !result.success).length,
    uniqueUnitIds: new Set(
      results
        .map((result) => result.unitId)
        .filter((value): value is number => typeof value === "number"),
    ).size,
  };

  mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  writeFileSync(
    OUTPUT_FILE,
    JSON.stringify(
      {
        summary,
        results,
      },
      null,
      2,
    ),
    "utf8",
  );

  console.log(`Added ${summary.succeeded}/${summary.attempted} works to my units.`);
  console.log(`Unique unit ids returned: ${summary.uniqueUnitIds}`);
  if (summary.failed > 0) {
    console.log(`Failures: ${summary.failed}`);
  }
  console.log(`Report written to ${OUTPUT_FILE}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
