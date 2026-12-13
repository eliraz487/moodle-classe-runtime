import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const part = argv[index];
    if (!part.startsWith("--")) {
      continue;
    }
    const key = part.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      args[key] = "true";
      continue;
    }
    args[key] = value;
    index += 1;
  }
  return args;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function requestText(url, { body, headers = {}, method = "GET", timeoutMs }) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const transport = parsed.protocol === "https:" ? https : http;
    const payload = body == null ? null : Buffer.from(String(body));
    const requestHeaders = { ...headers };
    if (payload && !Object.keys(requestHeaders).some((key) => key.toLowerCase() === "content-length")) {
      requestHeaders["content-length"] = String(payload.length);
    }

    const request = transport.request(
      {
        headers: requestHeaders,
        hostname: parsed.hostname,
        method,
        path: `${parsed.pathname}${parsed.search}`,
        port: parsed.port || undefined,
        protocol: parsed.protocol,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("end", () => {
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            statusCode: response.statusCode ?? 0,
          });
        });
      },
    );

    request.on("error", reject);
    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    if (payload) {
      request.write(payload);
    }
    request.end();
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const auditPath = args["audit-path"] ?? "output/qa/live/safrut5781-category-agents-2026-06-08/supervisor-best-unit-audit.json";
  const unitId = String(args["unit-id"] ?? "");
  const lessonId = String(args["lesson-id"] ?? "");
  const outputDir = args["output-dir"] ?? `output/qa/live/repair-worksheet-sync-${unitId}-${lessonId}`;
  const apiBase = String(args["api-base"] ?? "http://127.0.0.1:3002").replace(/\/+$/u, "");
  const timeoutMs = Math.max(60_000, Number.parseInt(args.timeout ?? "600000", 10) || 600_000);

  if (!unitId || !lessonId) {
    throw new Error("Missing --unit-id or --lesson-id");
  }

  const audit = readJson(auditPath);
  const row = audit.find((entry) => String(entry.unitId) === unitId);
  if (!row?.reportPath) {
    throw new Error(`Could not find reportPath for unit ${unitId}`);
  }

  const report = readJson(row.reportPath);
  const unit = (report.units ?? []).find((entry) => String(entry.unitId) === unitId);
  const lesson = (unit?.lessons ?? []).find((entry) => String(entry.lessonId) === lessonId);
  if (!lesson?.createdWorksheetUrl || !lesson?.renderArtifactDir) {
    throw new Error(`Lesson ${lessonId} is missing createdWorksheetUrl or renderArtifactDir`);
  }

  const startedAt = new Date().toISOString();
  writeJson(path.join(outputDir, "progress.json"), {
    startedAt,
    status: "started",
    unitId,
    lessonId,
    worksheetUrl: lesson.createdWorksheetUrl,
  });

  const body = {
    worksheetUrl: lesson.createdWorksheetUrl,
    moduleXml: fs.readFileSync(path.join(lesson.renderArtifactDir, "module.xml"), "utf8"),
    contentPages: readJson(path.join(lesson.renderArtifactDir, "content-pages.json")),
    relaxedMatching: true,
    respectPageNumbers: true,
    prepareExternalActivities: false,
    skipWorksheetSettingsUpdate: false,
    worksheetExaminerInstructions: readJson(path.join(lesson.renderArtifactDir, "meta.json")),
  };

  const response = await requestText(`${apiBase}/render/moodle-worksheet/full-sync`, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
    timeoutMs,
  });
  const text = response.body;
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, "response.txt"), text, "utf8");
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }

  const summary = {
    endedAt: new Date().toISOString(),
    lessonId,
    ok: response.statusCode >= 200 && response.statusCode < 300,
    parsed,
    status: response.statusCode,
    unitId,
    worksheetUrl: lesson.createdWorksheetUrl,
  };
  writeJson(path.join(outputDir, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
