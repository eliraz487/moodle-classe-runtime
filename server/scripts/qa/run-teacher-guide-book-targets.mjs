import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const SUMMARY_PATH = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_TARGETS_SUMMARY
    ?? "output/qa/live/teacher-guide-books-all/targets-summary.json",
);
const RUN_OUTPUT_DIR = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_RUN_OUTPUT_DIR
    ?? "output/qa/live/teacher-guide-books-all/batch-run",
);
const RUN_REPORT_PATH = path.join(RUN_OUTPUT_DIR, "run-report.json");
const SKIP_DONE = String(process.env.MOODLE_TEACHER_BOOK_SKIP_DONE ?? "true").toLowerCase() !== "false";
const OFFSET = Number(process.env.MOODLE_TEACHER_BOOK_OFFSET ?? 0);
const LIMIT = Number(process.env.MOODLE_TEACHER_BOOK_LIMIT ?? 0);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}

function existsJson(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }

  try {
    return readJson(filePath);
  } catch {
    return null;
  }
}

function sanitizeFileSegment(value) {
  return String(value ?? "")
    .replace(/[\\/:*?"<>|]/gu, "-")
    .replace(/\s+/gu, "-")
    .slice(0, 90) || "target";
}

function getReportPath(target) {
  return path.resolve(target.outputDir, "create-book-report.json");
}

function hasCompletedReport(report) {
  return Boolean(
    report?.cmid
    && report?.endedAt
    && Array.isArray(report?.finalChapterTitles)
    && report.finalChapterTitles.length > 0,
  );
}

function updateTargetCmid(targetPath, target, report) {
  if (!report?.cmid || String(target.bookCmid ?? "") === String(report.cmid)) {
    return false;
  }

  const nextTarget = { ...target, bookCmid: String(report.cmid) };
  writeJson(targetPath, nextTarget);
  target.bookCmid = nextTarget.bookCmid;
  return true;
}

function loadTargets() {
  const explicit = String(process.env.MOODLE_TEACHER_BOOK_TARGET_PATHS ?? "")
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);

  if (explicit.length) {
    return explicit.map((targetPath) => ({
      targetPath: path.resolve(targetPath),
      target: readJson(path.resolve(targetPath)),
    }));
  }

  const summary = readJson(SUMMARY_PATH);
  let items = summary.targets.map((item) => ({
    targetPath: path.resolve(item.targetPath),
    target: readJson(path.resolve(item.targetPath)),
  }));

  if (OFFSET > 0) {
    items = items.slice(OFFSET);
  }
  if (LIMIT > 0) {
    items = items.slice(0, LIMIT);
  }

  return items;
}

function elapsedSeconds(startMs) {
  return ((Date.now() - startMs) / 1000).toFixed(1);
}

const startedAt = new Date().toISOString();
const targets = loadTargets();
const report = {
  startedAt,
  summaryPath: SUMMARY_PATH,
  total: targets.length,
  skipDone: SKIP_DONE,
  items: [],
};
writeJson(RUN_REPORT_PATH, report);

console.log(`[batch] start total=${targets.length} skipDone=${SKIP_DONE}`);

let failures = 0;
for (const [index, item] of targets.entries()) {
  const targetPath = item.targetPath;
  const target = item.target;
  const label = `${target.sectionNumber ?? "?"}-${target.workShortTitle ?? target.workTitle ?? path.basename(targetPath)}`;
  const safeLabel = sanitizeFileSegment(label);
  const targetReportPath = getReportPath(target);
  const existingReport = existsJson(targetReportPath);

  if (existingReport?.cmid) {
    updateTargetCmid(targetPath, target, existingReport);
  }

  if (SKIP_DONE && hasCompletedReport(existingReport)) {
    const row = {
      targetPath,
      workTitle: target.workTitle,
      sectionNumber: target.sectionNumber,
      status: "skipped-done",
      cmid: String(existingReport.cmid),
      reportPath: targetReportPath,
    };
    report.items.push(row);
    writeJson(RUN_REPORT_PATH, report);
    console.log(`[batch] ${index + 1}/${targets.length} skipped ${label} cmid=${row.cmid}`);
    continue;
  }

  const startedMs = Date.now();
  console.log(`[batch] ${index + 1}/${targets.length} run ${label}`);
  const result = spawnSync(process.execPath, ["scripts/qa/create-yeshena-teacher-guide-book.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      MOODLE_TEACHER_BOOK_TARGET_CONFIG: targetPath,
    },
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });

  fs.mkdirSync(path.join(RUN_OUTPUT_DIR, "logs"), { recursive: true });
  fs.writeFileSync(path.join(RUN_OUTPUT_DIR, "logs", `${safeLabel}.stdout.log`), result.stdout ?? "", "utf8");
  fs.writeFileSync(path.join(RUN_OUTPUT_DIR, "logs", `${safeLabel}.stderr.log`), result.stderr ?? "", "utf8");

  const currentReport = existsJson(targetReportPath);
  if (currentReport?.cmid) {
    updateTargetCmid(targetPath, target, currentReport);
  }

  const row = {
    targetPath,
    workTitle: target.workTitle,
    sectionNumber: target.sectionNumber,
    status: result.status === 0 ? "ok" : "failed",
    exitCode: result.status,
    cmid: currentReport?.cmid ? String(currentReport.cmid) : "",
    reportPath: targetReportPath,
    elapsedSeconds: Number(elapsedSeconds(startedMs)),
  };
  if (result.status !== 0) {
    failures += 1;
    row.stderrTail = String(result.stderr ?? "").slice(-4000);
  }
  report.items.push(row);
  writeJson(RUN_REPORT_PATH, report);

  console.log(
    `[batch] ${index + 1}/${targets.length} ${row.status} ${label} cmid=${row.cmid || "-"} elapsed=${row.elapsedSeconds}s`,
  );
}

report.endedAt = new Date().toISOString();
report.failures = failures;
writeJson(RUN_REPORT_PATH, report);
console.log(`[batch] done failures=${failures} report=${RUN_REPORT_PATH}`);

if (failures > 0) {
  process.exitCode = 1;
}
