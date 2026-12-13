import "dotenv/config";
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import archiver from "archiver";
import { JSDOM } from "jsdom";
import { CsvDatasetService } from "../../src/csv-dataset/csv-dataset.service";
import { RenderService } from "../../src/render/render.service";

type ParsedModuleQuestion = {
  name: string;
  html: string;
  pageNumber: number | null;
};

type ParsedSplitPage = {
  pageNumber: number;
  sourceSlide: number;
  html: string;
};

type MbzQuizEntry = {
  name: string;
  html: string;
  pageNumber: number | null;
  kind: "content" | "question";
};

type CliOptions = {
  lessonId: string;
  datasetId: string;
  outputPath: string;
  quizTitle: string;
  categoryPath: string;
  templatePath: string;
};

type QuizTemplateMeta = {
  activityDirName: string;
  activityDirPath: string;
  moduleId: number;
  activityId: number;
  quizId: number;
  contextId: number;
  categoryId: number;
  categoryContextId: number;
  categoryContextLevel: number;
  categoryContextInstanceId: number;
};

function xmlEscapeText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function cdata(value: string): string {
  return `<![CDATA[${value.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
}

function xmlDocToString(doc: Document): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${doc.documentElement.outerHTML}\n`;
}

function numericOr(value: string | null | undefined, fallback: number): number {
  const parsed = Number(value ?? "");
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

function parsePageNumber(questionName: string): number | null {
  const match = questionName.match(/\bPage\s+(\d+)\b/i);
  if (!match) {
    return null;
  }

  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

function parseModuleXmlQuestions(moduleXml: string): ParsedModuleQuestion[] {
  const dom = new JSDOM(moduleXml, { contentType: "text/xml" });
  const doc = dom.window.document;
  const questionNodes = Array.from(doc.querySelectorAll("quiz > question"));

  const out: ParsedModuleQuestion[] = [];
  questionNodes.forEach((questionNode) => {
    const type = (questionNode.getAttribute("type") ?? "").trim();
    if (type === "category") {
      return;
    }

    const name =
      questionNode.querySelector("name > text")?.textContent?.trim() ||
      `Question ${out.length + 1}`;
    const html = questionNode.querySelector("questiontext > text")?.textContent ?? "";

    out.push({
      name,
      html,
      pageNumber: parsePageNumber(name),
    });
  });

  return out;
}

function parseSplitPages(splitXml: string): ParsedSplitPage[] {
  const dom = new JSDOM(splitXml, { contentType: "text/xml" });
  const doc = dom.window.document;
  const pageNodes = Array.from(doc.querySelectorAll("splitScreenModule > page"));

  const pages: ParsedSplitPage[] = [];
  pageNodes.forEach((pageNode) => {
    const pageNumber = Number(pageNode.getAttribute("pageNumber"));
    const sourceSlide = Number(pageNode.getAttribute("sourceSlide"));
    if (!Number.isFinite(pageNumber)) {
      return;
    }

    const itemHtmlParts = Array.from(pageNode.querySelectorAll("item > html"))
      .map((htmlNode) => htmlNode.textContent ?? "")
      .map((part) => part.trim())
      .filter(Boolean);

    if (itemHtmlParts.length === 0) {
      return;
    }

    pages.push({
      pageNumber,
      sourceSlide: Number.isFinite(sourceSlide) ? sourceSlide : 0,
      html: itemHtmlParts.join("\n"),
    });
  });

  return pages.sort((left, right) => left.pageNumber - right.pageNumber);
}

function buildQuizEntries(
  splitPages: ParsedSplitPage[],
  moduleQuestions: ParsedModuleQuestion[],
): MbzQuizEntry[] {
  const entries: MbzQuizEntry[] = [];
  const questionsByPage = new Map<number, ParsedModuleQuestion[]>();
  const unpagedQuestions: ParsedModuleQuestion[] = [];

  moduleQuestions.forEach((question) => {
    if (question.pageNumber === null) {
      unpagedQuestions.push(question);
      return;
    }

    const existing = questionsByPage.get(question.pageNumber) ?? [];
    existing.push(question);
    questionsByPage.set(question.pageNumber, existing);
  });

  const contentPages = [...splitPages].sort((left, right) => left.pageNumber - right.pageNumber);
  const pagesWithContent = new Set<number>();

  contentPages.forEach((page) => {
    pagesWithContent.add(page.pageNumber);
    entries.push({
      name: `Page ${page.pageNumber} - Content`,
      html: page.html,
      pageNumber: page.pageNumber,
      kind: "content",
    });

    const pageQuestions = questionsByPage.get(page.pageNumber) ?? [];
    pageQuestions.forEach((question) => {
      entries.push({
        name: question.name,
        html: question.html,
        pageNumber: question.pageNumber,
        kind: "question",
      });
    });
  });

  const pagesWithoutContent = Array.from(questionsByPage.keys())
    .filter((pageNumber) => !pagesWithContent.has(pageNumber))
    .sort((left, right) => left - right);

  pagesWithoutContent.forEach((pageNumber) => {
    const pageQuestions = questionsByPage.get(pageNumber) ?? [];
    pageQuestions.forEach((question) => {
      entries.push({
        name: question.name,
        html: question.html,
        pageNumber: question.pageNumber,
        kind: "question",
      });
    });
  });

  unpagedQuestions.forEach((question) => {
    entries.push({
      name: question.name,
      html: question.html,
      pageNumber: null,
      kind: "question",
    });
  });

  return entries;
}

function buildQuestionsXml(
  entries: MbzQuizEntry[],
  stampBase: string,
  timestamp: number,
  categoryPath: string,
  meta: QuizTemplateMeta,
): string {
  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  lines.push(`<question_categories>`);
  lines.push(`  <question_category id="${meta.categoryId}">`);
  lines.push(`    <name>${xmlEscapeText(categoryPath)}</name>`);
  lines.push(`    <contextid>${meta.categoryContextId}</contextid>`);
  lines.push(`    <contextlevel>${meta.categoryContextLevel}</contextlevel>`);
  lines.push(`    <contextinstanceid>${meta.categoryContextInstanceId}</contextinstanceid>`);
  lines.push(`    <info></info>`);
  lines.push(`    <infoformat>1</infoformat>`);
  lines.push(`    <stamp>${xmlEscapeText(stampBase)}</stamp>`);
  lines.push(`    <parent>0</parent>`);
  lines.push(`    <sortorder>1</sortorder>`);
  lines.push(`    <idnumber></idnumber>`);
  lines.push(`    <question_bank_entries>`);

  entries.forEach((entry, index0) => {
    const id = index0 + 1;
    const stamp = `${stampBase}_q_${id}`;
    lines.push(`      <question_bank_entry id="${id}">`);
    lines.push(`        <questioncategoryid>${meta.categoryId}</questioncategoryid>`);
    lines.push(`        <idnumber></idnumber>`);
    lines.push(`        <ownerid>$@NULL@$</ownerid>`);
    lines.push(`        <question_version>`);
    lines.push(`          <question_versions id="${id}">`);
    lines.push(`            <version>1</version>`);
    lines.push(`            <status>ready</status>`);
    lines.push(`            <questions>`);
    lines.push(`              <question id="${id}">`);
    lines.push(`                <parent>0</parent>`);
    lines.push(`                <name>${xmlEscapeText(entry.name)}</name>`);
                lines.push(`                <questiontext>${cdata(entry.html)}</questiontext>`);
                lines.push(`                <questiontextformat>1</questiontextformat>`);
                lines.push(`                <generalfeedback></generalfeedback>`);
                lines.push(`                <generalfeedbackformat>1</generalfeedbackformat>`);
                lines.push(`                <defaultmark>0.0000000</defaultmark>`);
                lines.push(`                <penalty>0.0000000</penalty>`);
                lines.push(`                <qtype>description</qtype>`);
                lines.push(`                <length>0</length>`);
                lines.push(`                <stamp>${xmlEscapeText(stamp)}</stamp>`);
                lines.push(`                <timecreated>${timestamp}</timecreated>`);
                lines.push(`                <timemodified>${timestamp}</timemodified>`);
                lines.push(`                <createdby>$@NULL@$</createdby>`);
                lines.push(`                <modifiedby>$@NULL@$</modifiedby>`);
                lines.push(`                <plugin_qbank_comment_question>`);
                lines.push(`                  <comments>`);
                lines.push(`                  </comments>`);
                lines.push(`                </plugin_qbank_comment_question>`);
                lines.push(`                <plugin_qbank_customfields_question>`);
                lines.push(`                  <customfields>`);
                lines.push(`                  </customfields>`);
                lines.push(`                </plugin_qbank_customfields_question>`);
                lines.push(`                <question_hints></question_hints>`);
                lines.push(`                <tags></tags>`);
              lines.push(`              </question>`);
    lines.push(`            </questions>`);
    lines.push(`          </question_versions>`);
    lines.push(`        </question_version>`);
    lines.push(`      </question_bank_entry>`);
  });

  lines.push(`    </question_bank_entries>`);
  lines.push(`  </question_category>`);
  lines.push(`</question_categories>`);
  return lines.join("\n");
}

function buildInforefXml(categoryId: number): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<inforef>`,
  `  <question_categoryref>`,
    `    <question_category><id>${categoryId}</id></question_category>`,
  `  </question_categoryref>`,
    `</inforef>`,
  ].join("\n");
}

function buildQuizXml(
  entryCount: number,
  quizTitle: string,
  timestamp: number,
  meta: QuizTemplateMeta,
): string {
  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  lines.push(
    `<activity id="${meta.activityId}" moduleid="${meta.moduleId}" modulename="quiz" contextid="${meta.contextId}">`,
  );
  lines.push(`  <quiz id="${meta.quizId}">`);
  lines.push(`    <name>${xmlEscapeText(quizTitle)}</name>`);
  lines.push(`    <intro>${cdata("<p>Generated by automation MBZ builder</p>")}</intro>`);
  lines.push(`    <introformat>1</introformat>`);
  lines.push(`    <timeopen>0</timeopen>`);
  lines.push(`    <timeclose>0</timeclose>`);
  lines.push(`    <timelimit>0</timelimit>`);
  lines.push(`    <overduehandling>autosubmit</overduehandling>`);
  lines.push(`    <graceperiod>0</graceperiod>`);
  lines.push(`    <preferredbehaviour>deferredfeedback</preferredbehaviour>`);
  lines.push(`    <canredoquestions>0</canredoquestions>`);
  lines.push(`    <attempts_number>0</attempts_number>`);
  lines.push(`    <attemptonlast>0</attemptonlast>`);
  lines.push(`    <grademethod>1</grademethod>`);
  lines.push(`    <decimalpoints>2</decimalpoints>`);
  lines.push(`    <questiondecimalpoints>-1</questiondecimalpoints>`);
  lines.push(`    <reviewattempt>69888</reviewattempt>`);
  lines.push(`    <reviewcorrectness>4352</reviewcorrectness>`);
  lines.push(`    <reviewmaxmarks>4352</reviewmaxmarks>`);
  lines.push(`    <reviewmarks>4352</reviewmarks>`);
  lines.push(`    <reviewspecificfeedback>4352</reviewspecificfeedback>`);
  lines.push(`    <reviewgeneralfeedback>4352</reviewgeneralfeedback>`);
  lines.push(`    <reviewrightanswer>4352</reviewrightanswer>`);
  lines.push(`    <reviewoverallfeedback>4352</reviewoverallfeedback>`);
  lines.push(`    <questionsperpage>1</questionsperpage>`);
  lines.push(`    <navmethod>free</navmethod>`);
  lines.push(`    <shuffleanswers>0</shuffleanswers>`);
  lines.push(`    <sumgrades>0.00000</sumgrades>`);
  lines.push(`    <grade>100.00000</grade>`);
  lines.push(`    <timecreated>${timestamp}</timecreated>`);
  lines.push(`    <timemodified>${timestamp}</timemodified>`);
  lines.push(`    <password></password>`);
  lines.push(`    <subnet></subnet>`);
  lines.push(`    <browsersecurity>-</browsersecurity>`);
  lines.push(`    <delay1>0</delay1>`);
  lines.push(`    <delay2>0</delay2>`);
  lines.push(`    <showuserpicture>0</showuserpicture>`);
  lines.push(`    <showblocks>0</showblocks>`);
  lines.push(`    <completionattemptsexhausted>0</completionattemptsexhausted>`);
  lines.push(`    <completionminattempts>0</completionminattempts>`);
  lines.push(`    <allowofflineattempts>0</allowofflineattempts>`);
  lines.push(`    <quiz_grade_items></quiz_grade_items>`);
  lines.push(`    <question_instances>`);

  for (let i = 1; i <= entryCount; i += 1) {
    lines.push(`      <question_instance id="${i}">`);
    lines.push(`        <quizid>${meta.quizId}</quizid>`);
    lines.push(`        <slot>${i}</slot>`);
    lines.push(`        <page>${i}</page>`);
    lines.push(`        <displaynumber>$@NULL@$</displaynumber>`);
    lines.push(`        <requireprevious>0</requireprevious>`);
    lines.push(`        <maxmark>0.0000000</maxmark>`);
    lines.push(`        <quizgradeitemid>$@NULL@$</quizgradeitemid>`);
    lines.push(`        <question_reference id="${i}">`);
    lines.push(`          <usingcontextid>${meta.contextId}</usingcontextid>`);
    lines.push(`          <component>mod_quiz</component>`);
    lines.push(`          <questionarea>slot</questionarea>`);
    lines.push(`          <questionbankentryid>${i}</questionbankentryid>`);
    lines.push(`          <version>$@NULL@$</version>`);
    lines.push(`        </question_reference>`);
    lines.push(`      </question_instance>`);
  }

  lines.push(`    </question_instances>`);
  lines.push(`    <sections>`);
  lines.push(`      <section id="1">`);
  lines.push(`        <firstslot>1</firstslot>`);
  lines.push(`        <heading></heading>`);
  lines.push(`        <shufflequestions>0</shufflequestions>`);
  lines.push(`      </section>`);
  lines.push(`    </sections>`);
  lines.push(`    <feedbacks>`);
  lines.push(`      <feedback id="1">`);
  lines.push(`        <feedbacktext></feedbacktext>`);
  lines.push(`        <feedbacktextformat>1</feedbacktextformat>`);
  lines.push(`        <mingrade>0.00000</mingrade>`);
  lines.push(`        <maxgrade>101.00000</maxgrade>`);
  lines.push(`      </feedback>`);
  lines.push(`    </feedbacks>`);
  lines.push(`    <overrides>`);
  lines.push(`    </overrides>`);
  lines.push(`    <grades>`);
  lines.push(`    </grades>`);
  lines.push(`    <attempts>`);
  lines.push(`    </attempts>`);
  lines.push(`  </quiz>`);
  lines.push(`</activity>`);
  return lines.join("\n");
}

function updateMoodleBackupXml(
  buildDir: string,
  quizTitle: string,
  outputPath: string,
  timestamp: number,
  meta: QuizTemplateMeta,
): void {
  const filePath = join(buildDir, "moodle_backup.xml");
  if (!existsSync(filePath)) {
    return;
  }

  const raw = readFileSync(filePath, "utf8");
  const dom = new JSDOM(raw, { contentType: "text/xml" });
  const doc = dom.window.document;

  const setText = (selector: string, value: string): void => {
    const node = doc.querySelector(selector);
    if (node) {
      node.textContent = value;
    }
  };

  setText("moodle_backup > information > name", basename(outputPath));
  setText("moodle_backup > information > backup_date", String(timestamp));
  setText("moodle_backup > information > contents > activities > activity > modulename", "quiz");
  setText("moodle_backup > information > contents > activities > activity > moduleid", String(meta.moduleId));
  setText("moodle_backup > information > contents > activities > activity > title", quizTitle);
  setText(
    "moodle_backup > information > contents > activities > activity > directory",
    `activities/${meta.activityDirName}`,
  );

  const settings = Array.from(
    doc.querySelectorAll("moodle_backup > information > settings > setting"),
  );
  const filenameSetting = settings.find(
    (setting) => setting.querySelector("name")?.textContent?.trim() === "filename",
  );
  if (filenameSetting) {
    const valueNode = filenameSetting.querySelector("value");
    if (valueNode) {
      valueNode.textContent = basename(outputPath);
    }
  }

  writeFileSync(filePath, xmlDocToString(doc), "utf8");
}

async function createTarGzFromDirectory(inputDir: string, outputFile: string): Promise<void> {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    mkdirSync(dirname(outputFile), { recursive: true });

    const output = createWriteStream(outputFile);
    const archive = archiver("tar", {
      gzip: true,
      gzipOptions: { level: 9 },
    });

    output.on("close", () => resolvePromise());
    output.on("error", (error) => rejectPromise(error));
    archive.on("error", (error) => rejectPromise(error));

    archive.pipe(output);
    archive.directory(inputDir, false);
    void archive.finalize();
  });
}

function findNewestQuizTemplateFromPlaywright(): string | null {
  const dir = resolve(process.cwd(), ".playwright-cli");
  if (!existsSync(dir)) {
    return null;
  }

  const candidates = readdirSync(dir)
    .filter(
      (name) =>
        name.startsWith("backup-moodle2-activity-") &&
        name.includes("-quiz") &&
        name.endsWith(".mbz"),
    )
    .map((name) => join(dir, name))
    .filter((absPath) => existsSync(absPath));

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs);
  return candidates[0] ?? null;
}

function resolveTemplatePath(cliTemplateArg: string | undefined): string {
  const fromCli = (cliTemplateArg ?? "").trim();
  const fromEnv = (process.env.MBZ_TEMPLATE_PATH ?? "").trim();

  const chosen = fromCli || fromEnv || findNewestQuizTemplateFromPlaywright() || "";
  if (!chosen) {
    throw new Error(
      "Missing MBZ template. Provide --template <path> or MBZ_TEMPLATE_PATH in env (quiz activity backup).",
    );
  }

  const resolved = resolve(process.cwd(), chosen);
  if (!existsSync(resolved)) {
    throw new Error(`Template MBZ not found: ${resolved}`);
  }
  return resolved;
}

function extractMbzTemplate(templatePath: string, buildDir: string): void {
  const tempTemplatePath = join(
    tmpdir(),
    `mbz-template-${Date.now()}-${randomBytes(4).toString("hex")}.mbz`,
  );
  copyFileSync(templatePath, tempTemplatePath);

  const escapedTemplate = tempTemplatePath.replaceAll("'", "''");
  const escapedBuildDir = buildDir.replaceAll("'", "''");
  const command = `$template='${escapedTemplate}'; $dest='${escapedBuildDir}'; tar -xf $template -C $dest`;

  execFileSync("powershell", ["-NoProfile", "-Command", command], {
    stdio: "pipe",
  });
  rmSync(tempTemplatePath, { force: true });
}

function loadQuizTemplateMeta(buildDir: string): QuizTemplateMeta {
  const activitiesDir = join(buildDir, "activities");
  if (!existsSync(activitiesDir)) {
    throw new Error(`Template MBZ has no activities directory: ${activitiesDir}`);
  }

  const quizActivityDirs = readdirSync(activitiesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("quiz_"))
    .map((entry) => entry.name);
  if (quizActivityDirs.length === 0) {
    throw new Error("Template MBZ does not include a quiz activity directory (activities/quiz_*)");
  }

  const activityDirName = quizActivityDirs[0]!;
  const activityDirPath = join(activitiesDir, activityDirName);

  const quizXml = readFileSync(join(activityDirPath, "quiz.xml"), "utf8");
  const moduleXml = readFileSync(join(activityDirPath, "module.xml"), "utf8");
  const questionsXml = readFileSync(join(buildDir, "questions.xml"), "utf8");

  const quizDoc = new JSDOM(quizXml, { contentType: "text/xml" }).window.document;
  const moduleDoc = new JSDOM(moduleXml, { contentType: "text/xml" }).window.document;
  const questionsDoc = new JSDOM(questionsXml, { contentType: "text/xml" }).window.document;

  const activityNode = quizDoc.querySelector("activity");
  const quizNode = quizDoc.querySelector("activity > quiz");
  const moduleNode = moduleDoc.querySelector("module");
  if (!activityNode || !quizNode || !moduleNode) {
    throw new Error("Template quiz/module XML is missing required nodes");
  }

  const categories = Array.from(
    questionsDoc.querySelectorAll("question_categories > question_category"),
  );
  if (categories.length === 0) {
    throw new Error("Template questions.xml has no question_category");
  }
  const nonTopCategory =
    categories.find((categoryNode) => {
      const parentText = categoryNode.querySelector("parent")?.textContent?.trim();
      return parentText && parentText !== "0";
    }) ?? categories[0]!;

  return {
    activityDirName,
    activityDirPath,
    moduleId: numericOr(moduleNode.getAttribute("id"), 1),
    activityId: numericOr(activityNode.getAttribute("id"), 1),
    quizId: numericOr(quizNode.getAttribute("id"), 1),
    contextId: numericOr(activityNode.getAttribute("contextid"), 1),
    categoryId: numericOr(nonTopCategory.getAttribute("id"), 1),
    categoryContextId: numericOr(nonTopCategory.querySelector("contextid")?.textContent, 1),
    categoryContextLevel: numericOr(
      nonTopCategory.querySelector("contextlevel")?.textContent,
      70,
    ),
    categoryContextInstanceId: numericOr(
      nonTopCategory.querySelector("contextinstanceid")?.textContent,
      1,
    ),
  };
}

function parseCliOptions(): CliOptions {
  const args = process.argv.slice(2);
  const getArg = (key: string): string | undefined => {
    const index = args.indexOf(key);
    if (index < 0 || index + 1 >= args.length) {
      return undefined;
    }
    return args[index + 1];
  };

  const lessonId = (getArg("--lesson") ?? "").trim();
  if (!lessonId) {
    throw new Error(
      "Usage: tsx scripts/mbz/buildLessonMbz.ts --lesson <lessonId> [--dataset classe-live] [--out output/mbz/lesson-<id>.mbz] [--title \"...\"]",
    );
  }

  const datasetId = (getArg("--dataset") ?? "classe-live").trim();
  const outputPath = resolve(
    process.cwd(),
    getArg("--out") ?? `output/mbz/lesson-${lessonId}.mbz`,
  );
  const quizTitle = (getArg("--title") ?? `Classe ${lessonId} - Questions and Pages`).trim();
  const categoryPath = (getArg("--category") ?? "$course$/top/Imported/Automation MBZ").trim();
  const templatePath = resolveTemplatePath(getArg("--template"));

  return {
    lessonId,
    datasetId,
    outputPath,
    quizTitle,
    categoryPath,
    templatePath,
  };
}

async function main(): Promise<void> {
  const options = parseCliOptions();
  const csvDatasetService = new CsvDatasetService();
  const renderService = new RenderService();

  const tasks = await csvDatasetService.listTasks(options.datasetId, options.lessonId);
  if (tasks.length === 0) {
    throw new Error(
      `No tasks found for datasetId=${options.datasetId} lessonId=${options.lessonId}`,
    );
  }

  const selectedTaskIds = tasks.map((task) => task.id);
  const payloadResponse = await csvDatasetService.getTaskPayloads(
    options.datasetId,
    selectedTaskIds,
    { lessonId: options.lessonId },
  );
  if (payloadResponse.payloads.length === 0) {
    throw new Error("No payloads returned from Classe API for selected lesson");
  }

  const moduleXml = await renderService.renderModuleXml({
    payloads: payloadResponse.payloads,
    category: "General",
  });
  const splitXml = renderService.renderSplitScreenXml({
    payloads: payloadResponse.payloads,
    splitOptions: {
      pageStartIndex: 1,
      includeAreaOne: false,
    },
  });

  const moduleQuestions = parseModuleXmlQuestions(moduleXml);
  const splitPages = parseSplitPages(splitXml);
  const entries = buildQuizEntries(splitPages, moduleQuestions);
  if (entries.length === 0) {
    throw new Error("No quiz entries were produced");
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const backupId = `${timestamp}${randomBytes(8).toString("hex")}`;
  const buildDir = mkdtempSync(join(tmpdir(), "mbz-build-"));
  extractMbzTemplate(options.templatePath, buildDir);

  const archiveIndexPath = join(buildDir, ".ARCHIVE_INDEX");
  if (existsSync(archiveIndexPath)) {
    rmSync(archiveIndexPath, { force: true });
  }

  const templateMeta = loadQuizTemplateMeta(buildDir);

  const questionsXml = buildQuestionsXml(
    entries,
    backupId,
    timestamp,
    options.categoryPath,
    templateMeta,
  );
  const quizXml = buildQuizXml(entries.length, options.quizTitle, timestamp, templateMeta);
  const inforefXml = buildInforefXml(templateMeta.categoryId);

  updateMoodleBackupXml(buildDir, options.quizTitle, options.outputPath, timestamp, templateMeta);

  writeFileSync(join(buildDir, "questions.xml"), questionsXml, "utf8");
  writeFileSync(join(buildDir, "module_import.xml"), moduleXml, "utf8");
  writeFileSync(join(buildDir, "split_pages.xml"), splitXml, "utf8");
  writeFileSync(
    join(
      buildDir,
      "README_POC.txt",
    ),
    `MBZ package generated by automation.\nLesson: ${options.lessonId}\nEntries: ${entries.length}\n`,
    "utf8",
  );

  writeFileSync(join(templateMeta.activityDirPath, "inforef.xml"), inforefXml, "utf8");
  writeFileSync(join(templateMeta.activityDirPath, "quiz.xml"), quizXml, "utf8");

  const outputStem = basename(options.outputPath, extname(options.outputPath));
  const outputDir = dirname(options.outputPath);
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, `${outputStem}.module.xml`), moduleXml, "utf8");
  writeFileSync(join(outputDir, `${outputStem}.split.xml`), splitXml, "utf8");

  await createTarGzFromDirectory(buildDir, options.outputPath);
  rmSync(buildDir, { recursive: true, force: true });

  const contentCount = entries.filter((entry) => entry.kind === "content").length;
  const questionCount = entries.length - contentCount;
  console.log(`MBZ created: ${options.outputPath}`);
  console.log(`Template: ${options.templatePath}`);
  console.log(
    `Entries: ${entries.length} (content=${contentCount}, questions=${questionCount})`,
  );
}

void main();
