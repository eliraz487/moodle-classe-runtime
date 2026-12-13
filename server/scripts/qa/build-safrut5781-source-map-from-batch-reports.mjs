import fs from "node:fs";
import path from "node:path";

const DEFAULT_REPORT_ROOTS = [
  "output/qa/live/safrut5781-category-agents-2026-06-08",
  "output/qa/live/safrut5781-all-transfer-2026-06-03",
];

const REPORT_ROOTS = String(process.env.REPORT_ROOTS ?? DEFAULT_REPORT_ROOTS.join(";"))
  .split(";")
  .map((value) => value.trim())
  .filter(Boolean)
  .map((value) => path.resolve(value));

const OUT_PATH = path.resolve(
  process.env.OUT_PATH
    ?? `output/qa/live/safrut5781-source-map-${new Date().toISOString().slice(0, 10)}.json`,
);

const TARGET_CMIDS = new Set(
  String(process.env.TARGET_CMIDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

function walkJsonReports(root) {
  const reports = [];
  if (!fs.existsSync(root)) {
    return reports;
  }

  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(entryPath);
      } else if (/^batch-report(?:\.unit)?\.json$/u.test(entry.name)) {
        reports.push(entryPath);
      }
    }
  }

  return reports.sort((left, right) => left.localeCompare(right));
}

function collectLessonRows(report, reportPath) {
  const rows = [];
  for (const unit of Array.isArray(report.units) ? report.units : []) {
    for (const lesson of Array.isArray(unit.lessons) ? unit.lessons : []) {
      const cmid = String(lesson.createdWorksheetCmid ?? "").trim()
        || String(lesson.createdWorksheetUrl ?? "").match(/[?&]id=(\d+)/u)?.[1]
        || "";
      if (!cmid) {
        continue;
      }
      if (TARGET_CMIDS.size > 0 && !TARGET_CMIDS.has(cmid)) {
        continue;
      }

      rows.push({
        cmid,
        lessonId: String(lesson.lessonId ?? "").trim(),
        lessonName: String(lesson.lessonName ?? "").trim(),
        numbering: lesson.numbering ?? null,
        unitId: String(unit.unitId ?? "").trim(),
        unitName: String(unit.unitName ?? unit.workTitle ?? "").trim(),
        categoryName: String(unit.categoryName ?? "").trim(),
        workTitle: String(unit.workTitle ?? "").trim(),
        worksheetUrl: lesson.createdWorksheetUrl ?? `https://artzi.lms.education.gov.il/mod/moeworksheets/view.php?id=${cmid}`,
        worksheetName: String(lesson.createdWorksheetName ?? "").trim(),
        source: reportPath,
      });
    }
  }
  return rows;
}

function main() {
  const reportPaths = REPORT_ROOTS.flatMap(walkJsonReports);
  const byCmid = new Map();

  for (const reportPath of reportPaths) {
    let report;
    try {
      report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    } catch {
      continue;
    }

    for (const row of collectLessonRows(report, reportPath)) {
      const existing = byCmid.get(row.cmid);
      if (!existing || row.source.length < existing.source.length) {
        byCmid.set(row.cmid, row);
      }
    }
  }

  const results = Array.from(byCmid.values())
    .filter((row) => row.lessonId && row.worksheetUrl)
    .sort((left, right) => {
      const unitCompare = left.unitName.localeCompare(right.unitName, "he");
      if (unitCompare !== 0) {
        return unitCompare;
      }
      return Number(left.numbering ?? 9999) - Number(right.numbering ?? 9999);
    });

  const output = {
    generatedAt: new Date().toISOString(),
    reportRoots: REPORT_ROOTS,
    reportCount: reportPaths.length,
    targetCmids: Array.from(TARGET_CMIDS).sort(),
    resultCount: results.length,
    results,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    outPath: OUT_PATH,
    reportCount: reportPaths.length,
    resultCount: results.length,
  }, null, 2));
}

main();
