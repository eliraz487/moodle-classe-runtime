import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const SUMMARY_PATH = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_TARGETS_SUMMARY
    ?? "output/qa/live/teacher-guide-books-all/targets-summary.json",
);
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUTPUT_PATH = path.resolve(
  process.env.MOODLE_TEACHER_BOOK_VERIFY_OUTPUT
    ?? "output/qa/live/teacher-guide-books-all/placement-verification.json",
);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}

async function gotoTopic(page, url) {
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: 120_000 });
  } catch {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120_000 });
  }
  await page.waitForTimeout(750);
}

function loadTargets() {
  const explicit = String(process.env.MOODLE_TEACHER_BOOK_TARGET_PATHS ?? "")
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);

  if (explicit.length) {
    return {
      summary: { skipped: [] },
      targets: explicit.map((targetPath) => {
        const resolvedTargetPath = path.resolve(targetPath);
        return {
          targetPath: resolvedTargetPath,
          target: readJson(resolvedTargetPath),
        };
      }),
    };
  }

  const summary = readJson(SUMMARY_PATH);
  return {
    summary,
    targets: summary.targets.map((item) => {
      const targetPath = path.resolve(item.targetPath);
      return {
        targetPath,
        target: readJson(targetPath),
      };
    }),
  };
}

async function inspectPlacement(page, target) {
  await gotoTopic(page, target.topicUrl);

  return page.evaluate(({ bookCmid, teacherGuidePageCmid, sectionNumber }) => {
    const normalize = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
    const byCmid = (cmid) => (
      document.getElementById(`module-${cmid}`)
      ?? document.querySelector(`[data-cmid="${CSS.escape(cmid)}"]`)
      ?? document.querySelector(`[data-id="${CSS.escape(cmid)}"]`)
    );
    const moduleId = (node) => {
      if (!node) {
        return "";
      }
      if (node.id?.startsWith("module-")) {
        return node.id;
      }
      return node.closest("[id^='module-']")?.id ?? node.id ?? "";
    };
    const sectionOf = (node) => node?.closest("[id^='section-'], li.section, .course-section") ?? null;
    const sectionIdOf = (node) => sectionOf(node)?.id ?? "";
    const sectionKeyOf = (node) => sectionOf(node)?.getAttribute("data-sectionid") ?? "";
    const section = document.getElementById(`section-${sectionNumber}`)
      ?? document.querySelector(`[data-section="${CSS.escape(sectionNumber)}"]`)
      ?? null;
    const sectionModules = Array.from(
      (section ?? document).querySelectorAll("[id^='module-']"),
    ).filter((node, index, all) => all.indexOf(node) === index);
    const allModules = Array.from(document.querySelectorAll("[id^='module-']"));
    const book = byCmid(bookCmid);
    const guide = byCmid(teacherGuidePageCmid);
    const bookInSection = sectionModules.indexOf(book);
    const guideInSection = sectionModules.indexOf(guide);
    const bookIndex = allModules.indexOf(book);
    const guideIndex = allModules.indexOf(guide);
    const compare = book && guide ? book.compareDocumentPosition(guide) : 0;
    const bookLink = book?.querySelector("a[href*='/mod/book/view.php?id=']")?.href ?? "";

    return {
      url: location.href,
      expectedSectionId: `section-${sectionNumber}`,
      bookFound: Boolean(book),
      guideFound: Boolean(guide),
      bookModuleId: moduleId(book),
      guideModuleId: moduleId(guide),
      bookSectionId: sectionIdOf(book),
      guideSectionId: sectionIdOf(guide),
      bookSectionDataId: sectionKeyOf(book),
      guideSectionDataId: sectionKeyOf(guide),
      sameSection: Boolean(book && guide && sectionOf(book) === sectionOf(guide)),
      bookBeforeGuide: Boolean(book && guide && (compare & Node.DOCUMENT_POSITION_FOLLOWING)),
      bookImmediatelyBeforeGuide: bookInSection >= 0 && guideInSection >= 0 && bookInSection + 1 === guideInSection,
      bookIndex,
      guideIndex,
      bookInSection,
      guideInSection,
      sectionModuleIds: sectionModules.map((node) => node.id),
      bookText: normalize(book?.textContent).slice(0, 220),
      guideText: normalize(guide?.textContent).slice(0, 220),
      bookLink,
      bookIsBookActivity: Boolean(bookLink),
    };
  }, {
    bookCmid: String(target.bookCmid ?? ""),
    teacherGuidePageCmid: String(target.teacherGuidePageCmid ?? ""),
    sectionNumber: String(target.sectionNumber ?? ""),
  });
}

function getErrors(target, placement) {
  const errors = [];
  if (!String(target.bookCmid ?? "").trim()) {
    errors.push("missing bookCmid in target json");
  }
  if (!placement.bookFound) {
    errors.push("book module not found");
  }
  if (!placement.guideFound) {
    errors.push("teacher guide page module not found");
  }
  if (placement.bookFound && !placement.bookIsBookActivity) {
    errors.push("book module is not detected as a Moodle book activity");
  }
  if (placement.bookFound && placement.guideFound && !placement.sameSection) {
    errors.push("book and teacher guide are not in the same section");
  }
  if (placement.bookFound && placement.guideFound && !placement.bookBeforeGuide) {
    errors.push("book is not above teacher guide page");
  }
  if (placement.bookFound && placement.guideFound && placement.sameSection && !placement.bookImmediatelyBeforeGuide) {
    errors.push("book is above teacher guide page but not immediately adjacent");
  }
  return errors;
}

const { summary, targets } = loadTargets();
const report = {
  startedAt: new Date().toISOString(),
  summaryPath: SUMMARY_PATH,
  storageStatePath: STORAGE_STATE_PATH,
  total: targets.length,
  skipped: summary.skipped ?? [],
  items: [],
};
writeJson(OUTPUT_PATH, report);

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH });
  const page = await context.newPage();

  let passed = 0;
  let failed = 0;
  for (const [index, { targetPath, target }] of targets.entries()) {
    const label = `${target.sectionNumber ?? "?"}-${target.workShortTitle ?? target.workTitle ?? path.basename(targetPath)}`;
    console.log(`[verify] ${index + 1}/${targets.length} ${label}`);
    const item = {
      targetPath,
      sectionNumber: target.sectionNumber,
      workTitle: target.workTitle,
      bookCmid: String(target.bookCmid ?? ""),
      teacherGuidePageCmid: String(target.teacherGuidePageCmid ?? ""),
      topicUrl: target.topicUrl,
    };

    try {
      const placement = await inspectPlacement(page, target);
      const errors = getErrors(target, placement);
      item.status = errors.length ? "failed" : "ok";
      item.errors = errors;
      item.placement = placement;
      if (errors.length) {
        failed += 1;
      } else {
        passed += 1;
      }
    } catch (error) {
      failed += 1;
      item.status = "failed";
      item.errors = [error instanceof Error ? error.message : String(error)];
    }

    report.items.push(item);
    report.passed = passed;
    report.failed = failed;
    writeJson(OUTPUT_PATH, report);
  }

  report.endedAt = new Date().toISOString();
  writeJson(OUTPUT_PATH, report);
  console.log(`[verify] done passed=${passed} failed=${failed} report=${OUTPUT_PATH}`);
  if (failed > 0) {
    process.exitCode = 1;
  }
  await context.close();
} finally {
  await browser.close();
}
