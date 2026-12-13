import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const DEFAULT_API_BASE = (
  process.env.QA_BASE_API ?? "http://127.0.0.1:3002"
).replace(/\/+$/, "");
const DEFAULT_DATASET_ID = (process.env.MOODLE_BATCH_DATASET_ID ?? "classe-live").trim();
const DEFAULT_UNIT_ID = (process.env.CLASSE_UNIT_ID ?? "246048").trim();
const DEFAULT_DISCOVERY_PATH = path.resolve(
  process.env.MOODLE_CMID_DISCOVERY_PATH ?? "output/qa/live/hayim-yesh-lecha-cmids.json",
);
const DEFAULT_OUTPUT_DIR = path.resolve(
  process.env.MOODLE_BATCH_OUTPUT_DIR ?? "output/qa/live/hayim-batch",
);
const DEFAULT_STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ??
    path.join(DEFAULT_OUTPUT_DIR, "moodle-storage-state.json"),
);
const RUN_IMPORT =
  String(process.env.MOODLE_BATCH_RUN_IMPORT ?? "true").toLowerCase() === "true";
const ONLY_CMIDS = String(process.env.MOODLE_BATCH_ONLY_CMIDS ?? "")
  .split(",")
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isInteger(value) && value > 0);

function ensureDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function readJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

function writeJsonFile(filePath, payload) {
  ensureDirectory(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
}

function sanitizeFileName(input) {
  return String(input ?? "")
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function extractOrdinalFromTitle(title) {
  const match = String(title ?? "").trim().match(/^(\d+)\s*[.)-]?/);
  if (!match) {
    return null;
  }

  const value = Number(match[1]);
  return Number.isInteger(value) && value >= 1 ? value : null;
}

function extractOriginFromEditUrl(editUrl) {
  try {
    return new URL(editUrl).origin;
  } catch {
    return "https://artzi.lms.education.gov.il";
  }
}

async function fetchJson(url, init) {
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${url}: ${body || response.statusText}`);
  }

  return body.trim() ? JSON.parse(body) : null;
}

async function fetchText(url, init) {
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${url}: ${body || response.statusText}`);
  }
  return body;
}

function buildLessonMappings(discoveredLessons, classeLessons) {
  const worksheetEntries = discoveredLessons
    .map((entry, index0) => ({
      ...entry,
      order: index0,
      ordinal: extractOrdinalFromTitle(entry.title),
    }))
    .sort((left, right) => left.order - right.order);

  const uniqueByOrdinal = new Map();
  const skipped = [];

  worksheetEntries.forEach((worksheet) => {
    if (worksheet.ordinal === null) {
      skipped.push({
        cmid: worksheet.cmid,
        title: worksheet.title,
        reason: "No leading lesson number in worksheet title",
      });
      return;
    }

    if (uniqueByOrdinal.has(worksheet.ordinal)) {
      skipped.push({
        cmid: worksheet.cmid,
        title: worksheet.title,
        reason: `Duplicate lesson number ${worksheet.ordinal}`,
      });
      return;
    }

    uniqueByOrdinal.set(worksheet.ordinal, worksheet);
  });

  const classContentLessons = classeLessons.filter(
    (lesson) => !String(lesson.name ?? "").includes("מדריך למורה"),
  );

  const mappings = [];
  for (const [ordinal, worksheet] of Array.from(uniqueByOrdinal.entries()).sort(
    (left, right) => left[0] - right[0],
  )) {
    const classeLesson = classContentLessons[ordinal - 1];
    if (!classeLesson) {
      skipped.push({
        cmid: worksheet.cmid,
        title: worksheet.title,
        reason: `No Classe lesson found at ordinal ${ordinal}`,
      });
      continue;
    }

    mappings.push({
      ordinal,
      cmid: Number(worksheet.cmid),
      worksheetTitle: String(worksheet.title ?? ""),
      classeLessonId: String(classeLesson.id),
      classeLessonName: String(classeLesson.name ?? `Lesson ${classeLesson.id}`),
    });
  }

  return { mappings, skipped, classContentLessons };
}

async function generateXmlFilesForLesson({
  apiBase,
  datasetId,
  unitName,
  mapping,
  outputDir,
}) {
  const tasks = await fetchJson(
    `${apiBase}/datasets/${encodeURIComponent(datasetId)}/lessons/${encodeURIComponent(mapping.classeLessonId)}/tasks`,
  );
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error(
      `No tasks found for lessonId=${mapping.classeLessonId} (${mapping.classeLessonName})`,
    );
  }

  const taskIds = tasks.map((task) => String(task.id)).filter(Boolean);
  const payloadResponse = await fetchJson(
    `${apiBase}/datasets/${encodeURIComponent(datasetId)}/tasks/payloads`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        taskIds,
        lessonId: mapping.classeLessonId,
      }),
    },
  );

  const payloads = Array.isArray(payloadResponse?.payloads) ? payloadResponse.payloads : [];
  if (payloads.length === 0) {
    throw new Error(
      `No payloads returned for lessonId=${mapping.classeLessonId} (${mapping.classeLessonName})`,
    );
  }

  const category = `${unitName} + ${mapping.classeLessonName}`;
  const moduleXml = await fetchText(
    `${apiBase}/render?category=${encodeURIComponent(category)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        payloads,
        datasetId,
        lessonId: mapping.classeLessonId,
        lessonName: mapping.classeLessonName,
        unitId: mapping.classeUnitId,
        category,
      }),
    },
  );

  const splitXml = await fetchText(`${apiBase}/renderSplitScreen`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      payloads,
      datasetId,
      lessonId: mapping.classeLessonId,
      lessonName: mapping.classeLessonName,
      unitId: mapping.classeUnitId,
      splitOptions: {
        pageStartIndex: 1,
        includeAreaOne: false,
      },
    }),
  });

  const baseName = sanitizeFileName(
    `${String(mapping.ordinal).padStart(2, "0")}-${mapping.classeLessonName}-cmid-${mapping.cmid}`,
  );
  const lessonDir = path.join(outputDir, `cmid-${mapping.cmid}`);
  ensureDirectory(lessonDir);
  const modulePath = path.join(lessonDir, `${baseName}.module.xml`);
  const splitPath = path.join(lessonDir, `${baseName}.split.xml`);
  fs.writeFileSync(modulePath, moduleXml, "utf8");
  fs.writeFileSync(splitPath, splitXml, "utf8");

  return {
    modulePath,
    splitPath,
    taskCount: taskIds.length,
    payloadCount: payloads.length,
  };
}

function runMoodleSingleLesson({
  moodleOrigin,
  mapping,
  modulePath,
  splitPath,
  outputDir,
  storageStatePath,
}) {
  const moodleScriptPath = path.resolve("scripts/qa/moodle-edit-live-demo.mjs");
  const lessonArtifactDir = path.join(outputDir, `cmid-${mapping.cmid}`, "artifacts");
  ensureDirectory(lessonArtifactDir);

  const runEnv = {
    ...process.env,
    MOODLE_EDIT_URL: `${moodleOrigin}/mod/moeworksheets/edit.php?cmid=${mapping.cmid}`,
    MOODLE_MODULE_XML_PATH: modulePath,
    MOODLE_SPLIT_XML_PATH: splitPath,
    MOODLE_ARTIFACT_DIR: lessonArtifactDir,
    MOODLE_STORAGE_STATE_PATH: storageStatePath,
    MOODLE_CLEAR_EXISTING: "false",
    MOODLE_LINK_QUESTIONS_TO_PAGES: "false",
    MOODLE_SKIP_CONTENT_VALIDATION: "true",
    MOODLE_RELAXED_MATCHING: "true",
    MOODLE_KEEP_OPEN: "false",
  };

  const startedAt = new Date().toISOString();
  const result = spawnSync(process.execPath, [moodleScriptPath], {
    env: runEnv,
    stdio: "inherit",
  });
  const endedAt = new Date().toISOString();

  const summaryPath = path.join(lessonArtifactDir, "moodle-live-run-summary.json");
  const summary = fs.existsSync(summaryPath) ? readJsonFile(summaryPath) : null;

  return {
    startedAt,
    endedAt,
    exitCode: result.status ?? null,
    signal: result.signal ?? null,
    summaryPath: fs.existsSync(summaryPath) ? summaryPath : null,
    summary,
  };
}

async function main() {
  if (!fs.existsSync(DEFAULT_DISCOVERY_PATH)) {
    throw new Error(`Discovery file not found: ${DEFAULT_DISCOVERY_PATH}`);
  }

  ensureDirectory(DEFAULT_OUTPUT_DIR);
  const discovered = readJsonFile(DEFAULT_DISCOVERY_PATH);
  const discoveredLessons = Array.isArray(discovered?.lessons) ? discovered.lessons : [];
  if (discoveredLessons.length === 0) {
    throw new Error("Discovery file does not include lessons");
  }

  const units = await fetchJson(
    `${DEFAULT_API_BASE}/datasets/${encodeURIComponent(DEFAULT_DATASET_ID)}/units`,
  );
  const unit = Array.isArray(units)
    ? units.find((entry) => String(entry.id) === DEFAULT_UNIT_ID)
    : null;
  if (!unit) {
    throw new Error(`Unit ${DEFAULT_UNIT_ID} not found in dataset ${DEFAULT_DATASET_ID}`);
  }

  const classeLessons = await fetchJson(
    `${DEFAULT_API_BASE}/datasets/${encodeURIComponent(DEFAULT_DATASET_ID)}/units/${encodeURIComponent(DEFAULT_UNIT_ID)}/lessons`,
  );
  if (!Array.isArray(classeLessons) || classeLessons.length === 0) {
    throw new Error(
      `No lessons found for unit ${DEFAULT_UNIT_ID} in dataset ${DEFAULT_DATASET_ID}`,
    );
  }

  const { mappings, skipped, classContentLessons } = buildLessonMappings(
    discoveredLessons,
    classeLessons,
  );
  const filteredMappings =
    ONLY_CMIDS.length === 0
      ? mappings
      : mappings.filter((mapping) => ONLY_CMIDS.includes(mapping.cmid));
  if (filteredMappings.length === 0) {
    throw new Error("No worksheet/lesson mappings were created");
  }

  const moodleOrigin = extractOriginFromEditUrl(
    process.env.MOODLE_EDIT_URL ?? discovered.seedEditUrl ?? "",
  );
  const batchStartedAt = new Date().toISOString();
  const results = [];

  console.log("Batch mapping:");
  filteredMappings.forEach((mapping) => {
    console.log(
      `- #${mapping.ordinal}: cmid=${mapping.cmid} <= lessonId=${mapping.classeLessonId} (${mapping.classeLessonName})`,
    );
  });
  if (skipped.length > 0) {
    console.log(`Skipped worksheets: ${skipped.length}`);
    skipped.forEach((entry) => {
      console.log(`  - cmid=${entry.cmid}: ${entry.reason}`);
    });
  }

  for (const mapping of filteredMappings) {
    const lessonResult = {
      mapping,
      generated: null,
      importRun: null,
      error: null,
    };

    try {
      console.log(`\n=== Prepare lesson #${mapping.ordinal} (cmid=${mapping.cmid}) ===`);
      const generated = await generateXmlFilesForLesson({
        apiBase: DEFAULT_API_BASE,
        datasetId: DEFAULT_DATASET_ID,
        unitName: String(unit.name ?? "יחידה"),
        mapping,
        outputDir: DEFAULT_OUTPUT_DIR,
      });
      lessonResult.generated = generated;
      console.log(`XML ready:`);
      console.log(`- module: ${generated.modulePath}`);
      console.log(`- split : ${generated.splitPath}`);

      if (RUN_IMPORT) {
        console.log(`Run Moodle import for cmid=${mapping.cmid}...`);
        lessonResult.importRun = runMoodleSingleLesson({
          moodleOrigin,
          mapping,
          modulePath: generated.modulePath,
          splitPath: generated.splitPath,
          outputDir: DEFAULT_OUTPUT_DIR,
          storageStatePath: DEFAULT_STORAGE_STATE_PATH,
        });

        if (lessonResult.importRun.exitCode !== 0) {
          throw new Error(
            `Moodle sync failed for cmid=${mapping.cmid} (exitCode=${lessonResult.importRun.exitCode})`,
          );
        }
      }
    } catch (error) {
      lessonResult.error = String(error instanceof Error ? error.message : error);
      results.push(lessonResult);
      continue;
    }

    results.push(lessonResult);
  }

  const batchSummary = {
    startedAt: batchStartedAt,
    endedAt: new Date().toISOString(),
    runImport: RUN_IMPORT,
    datasetId: DEFAULT_DATASET_ID,
    unitId: DEFAULT_UNIT_ID,
    unitName: String(unit.name ?? ""),
    discoveryPath: DEFAULT_DISCOVERY_PATH,
    storageStatePath: DEFAULT_STORAGE_STATE_PATH,
    classContentLessonCount: classContentLessons.length,
    skipped,
    mappings: filteredMappings,
    results,
  };

  const summaryPath = path.join(DEFAULT_OUTPUT_DIR, "batch-summary.json");
  writeJsonFile(summaryPath, batchSummary);
  console.log(`\nBatch summary written: ${summaryPath}`);

  const hasFailure = results.some((result) => result.error);
  if (hasFailure) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("moodle-batch-hayim-lessons failed:");
  console.error(error);
  process.exitCode = 1;
});
