import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUTPUT_ROOT = path.join(SERVER_ROOT, "output");
const EXECUTE = process.argv.includes("--execute");

const KEEP_FILE_PATTERNS = [
  /(?:^|[-_.])report\.json$/iu,
  /(?:^|[-_.])summary(?:[-_.].*)?\.json$/iu,
  /(?:^|[-_.])audit(?:[-_.].*)?\.json$/iu,
  /(?:^|[-_.])verify(?:[-_.].*)?\.json$/iu,
  /(?:^|[-_.])coverage(?:[-_.].*)?\.json$/iu,
  /(?:^|[-_.])targets(?:[-_.].*)?\.json$/iu,
  /(?:^|[-_.])access[-_.]?codes(?:[-_.].*)?\.json$/iu,
  /(?:^|[-_.])moodle[-_.]?storage[-_.]?state\.json$/iu,
  /^storage-state\.json$/iu,
];

const DELETE_FILE_PATTERNS = [
  /\.html?$/iu,
  /\.xml$/iu,
  /\.zip$/iu,
  /\.mbz$/iu,
  /\.log$/iu,
  /\.tmp$/iu,
  /\.png$/iu,
  /\.jpe?g$/iu,
  /\.webp$/iu,
  /\.txt$/iu,
];

function isInsideOutputRoot(filePath) {
  const relative = path.relative(OUTPUT_ROOT, filePath);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function shouldKeepFile(filePath) {
  const name = path.basename(filePath);
  if (KEEP_FILE_PATTERNS.some((pattern) => pattern.test(name))) {
    return true;
  }
  if (path.extname(name).toLowerCase() === ".json") {
    return true;
  }
  return false;
}

function shouldDeleteFile(filePath) {
  const name = path.basename(filePath);
  if (shouldKeepFile(filePath)) {
    return false;
  }
  return DELETE_FILE_PATTERNS.some((pattern) => pattern.test(name));
}

function walkFiles(dirPath, files = []) {
  if (!fs.existsSync(dirPath)) {
    return files;
  }
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const entryPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkFiles(entryPath, files);
    } else {
      files.push(entryPath);
    }
  }
  return files;
}

function removeEmptyDirectories(dirPath, removed = []) {
  if (!fs.existsSync(dirPath)) {
    return removed;
  }
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      removeEmptyDirectories(path.join(dirPath, entry.name), removed);
    }
  }
  if (dirPath === OUTPUT_ROOT) {
    return removed;
  }
  const remaining = fs.readdirSync(dirPath);
  if (remaining.length === 0 && isInsideOutputRoot(dirPath)) {
    if (EXECUTE) {
      fs.rmdirSync(dirPath);
    }
    removed.push(dirPath);
  }
  return removed;
}

function bytesFor(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

if (!fs.existsSync(OUTPUT_ROOT)) {
  console.log(JSON.stringify({ outputRoot: OUTPUT_ROOT, exists: false }, null, 2));
  process.exit(0);
}

const files = walkFiles(OUTPUT_ROOT);
const deletions = files.filter((filePath) => isInsideOutputRoot(filePath) && shouldDeleteFile(filePath));
const kept = files.length - deletions.length;
const bytes = deletions.reduce((sum, filePath) => sum + bytesFor(filePath), 0);

for (const filePath of deletions) {
  if (EXECUTE) {
    fs.rmSync(filePath, { force: true });
  }
}

const removedDirectories = removeEmptyDirectories(OUTPUT_ROOT);

const summary = {
  execute: EXECUTE,
  outputRoot: OUTPUT_ROOT,
  scannedFiles: files.length,
  keptFiles: kept,
  deletedFiles: deletions.length,
  removedDirectories: removedDirectories.length,
  reclaimedMb: Number((bytes / 1024 / 1024).toFixed(2)),
};

console.log(JSON.stringify(summary, null, 2));
if (!EXECUTE) {
  console.log("Dry run only. Re-run with --execute to delete generated artifacts.");
}
