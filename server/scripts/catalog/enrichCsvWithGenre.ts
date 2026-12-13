import fs from "node:fs/promises";
import path from "node:path";
import Papa from "papaparse";
import { buildGenreMapFromSafrutConstants } from "../../src/csv-dataset/catalog/genre-map";

type CliOptions = {
  inputPath: string;
  outputPath: string;
  unitColumnName: string;
  genreColumnName: string;
};

function parseCliOptions(argv: string[]): CliOptions {
  const args = [...argv];
  let inputPath = "";
  let outputPath = "";
  let unitColumnName = "unitid";
  let genreColumnName = "genre";

  while (args.length > 0) {
    const token = args.shift() ?? "";
    if (token === "--help" || token === "-h") {
      // eslint-disable-next-line no-console
      console.log(
        "Usage: tsx scripts/catalog/enrichCsvWithGenre.ts --input <csv> [--output <csv>] [--unit-column unitid] [--genre-column genre]",
      );
      process.exit(0);
    }

    const value = args.shift() ?? "";
    if (!value) {
      throw new Error(`Missing value for argument: ${token}`);
    }

    if (token === "--input") {
      inputPath = value;
      continue;
    }

    if (token === "--output") {
      outputPath = value;
      continue;
    }

    if (token === "--unit-column") {
      unitColumnName = value;
      continue;
    }

    if (token === "--genre-column") {
      genreColumnName = value;
      continue;
    }

    throw new Error(`Unknown argument: ${token}`);
  }

  if (!inputPath) {
    throw new Error("Missing required --input argument.");
  }

  if (!outputPath) {
    const parsed = path.parse(inputPath);
    outputPath = path.join(parsed.dir, `${parsed.name}.with-genre${parsed.ext || ".csv"}`);
  }

  return {
    inputPath,
    outputPath,
    unitColumnName,
    genreColumnName,
  };
}

function normalizeHeader(header: string): string {
  return String(header ?? "").replace(/^\uFEFF/, "").trim().toLowerCase();
}

function normalizeUnitId(value: string): string {
  const text = String(value ?? "").trim();
  if (!text) {
    return "";
  }

  if (/^\d+(?:\.0+)?$/.test(text)) {
    return String(Math.trunc(Number(text)));
  }

  return text;
}

async function run(): Promise<void> {
  const options = parseCliOptions(process.argv.slice(2));
  const content = await fs.readFile(options.inputPath, "utf8");
  const parsed = Papa.parse<string[]>(content, { skipEmptyLines: false });
  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    throw new Error(`CSV parse error: ${first.message}`);
  }

  const rows = parsed.data;
  if (rows.length === 0) {
    throw new Error("CSV is empty.");
  }

  const header = rows[0] ?? [];
  const normalizedUnitColumnName = normalizeHeader(options.unitColumnName);
  const unitColumnIndexes = header
    .map((columnName, index) => ({ columnName, index }))
    .filter((entry) => normalizeHeader(entry.columnName) === normalizedUnitColumnName)
    .map((entry) => entry.index);

  if (unitColumnIndexes.length === 0) {
    throw new Error(`Could not find unit column '${options.unitColumnName}' in header.`);
  }

  const normalizedGenreColumnName = normalizeHeader(options.genreColumnName);
  let genreColumnIndex = header.findIndex(
    (columnName) => normalizeHeader(columnName) === normalizedGenreColumnName,
  );
  if (genreColumnIndex < 0) {
    header.push(options.genreColumnName);
    genreColumnIndex = header.length - 1;
  }

  const { genreByPunitid, conflictsByPunitid } = buildGenreMapFromSafrutConstants();
  let matchedRows = 0;
  let dataRows = 0;
  const unmatchedUnitIds = new Set<string>();

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex] ?? [];
    if (row.every((cell) => !String(cell ?? "").trim())) {
      row[genreColumnIndex] = "";
      rows[rowIndex] = row;
      continue;
    }

    dataRows += 1;

    let unitId = "";
    for (const columnIndex of unitColumnIndexes) {
      unitId = normalizeUnitId(row[columnIndex] ?? "");
      if (unitId) {
        break;
      }
    }

    const genre = unitId ? genreByPunitid.get(unitId) ?? "" : "";
    if (genre) {
      matchedRows += 1;
    } else if (unitId) {
      unmatchedUnitIds.add(unitId);
    }

    row[genreColumnIndex] = genre;
    rows[rowIndex] = row;
  }

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  await fs.writeFile(
    options.outputPath,
    Papa.unparse(rows, {
      newline: "\n",
    }),
    "utf8",
  );

  // eslint-disable-next-line no-console
  console.log(`Input: ${options.inputPath}`);
  // eslint-disable-next-line no-console
  console.log(`Output: ${options.outputPath}`);
  // eslint-disable-next-line no-console
  console.log(`Rows: ${dataRows}, matched: ${matchedRows}, unmatched: ${dataRows - matchedRows}`);

  if (conflictsByPunitid.size > 0) {
    Array.from(conflictsByPunitid.entries()).forEach(([punitid, genres]) => {
      // eslint-disable-next-line no-console
      console.warn(
        `Conflict for punitid ${punitid}: ${genres.join(" | ")}. Using first genre from constants order.`,
      );
    });
  }

  if (unmatchedUnitIds.size > 0) {
    const preview = Array.from(unmatchedUnitIds).sort().slice(0, 20);
    // eslint-disable-next-line no-console
    console.warn(
      `Unmatched unitids (showing up to 20): ${preview.join(", ")}${unmatchedUnitIds.size > preview.length ? " ..." : ""}`,
    );
  }
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  // eslint-disable-next-line no-console
  console.error(`Failed: ${message}`);
  process.exitCode = 1;
});

