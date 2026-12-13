import { chromium } from "playwright";
import fs from "node:fs";

const STORAGE_STATE_PATH = process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json";
const URL = process.env.MOODLE_INSPECT_URL ?? "https://artzi.lms.education.gov.il/course/view.php?id=16789";
const CMID = String(process.env.MOODLE_INSPECT_CMID ?? "").trim();
const SAVE_PATH = String(process.env.MOODLE_INSPECT_SAVE ?? "").trim();
const LIST_MODULES = String(process.env.MOODLE_INSPECT_LIST ?? "") === "1";

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH });
  const page = await context.newPage();
  await page.goto(URL, { waitUntil: "networkidle", timeout: 120_000 }).catch(async () => {
    await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  });
  await page.waitForTimeout(1000);
  if (SAVE_PATH) {
    fs.writeFileSync(SAVE_PATH, await page.content(), "utf8");
  }

  const result = await page.evaluate(({ cmid, listModules }) => {
    const normalize = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
    const modules = Array.from(document.querySelectorAll("[id^='module-'], li.activity, .activity-wrapper"));
    const byCmid = cmid
      ? modules.filter((node) => node.id === `module-${cmid}` || node.getAttribute("data-cmid") === cmid)
      : [];
    const bookLinks = Array.from(document.querySelectorAll("a[href*='/mod/book/view.php?id='], a[href*='/mod/book/edit.php?cmid=']"))
      .map((link) => {
        const module = link.closest("[id^='module-'], li.activity, .activity-wrapper");
        const section = link.closest("[id^='section-'], li.section, .course-section");
        return {
          text: normalize(link.textContent),
          href: link.href,
          moduleId: module?.id ?? "",
          moduleCmid: module?.getAttribute("data-cmid") ?? "",
          moduleText: normalize(module?.textContent).slice(0, 220),
          sectionId: section?.id ?? "",
          sectionDataId: section?.getAttribute("data-sectionid") ?? "",
          ancestors: Array.from(link.closest("body") ? [] : []),
          parentChain: (() => {
            const chain = [];
            let node = link.parentElement;
            while (node && chain.length < 8) {
              chain.push({
                tag: node.tagName,
                id: node.id,
                classes: String(node.className ?? "").slice(0, 140),
              });
              node = node.parentElement;
            }
            return chain;
          })(),
          index: module ? modules.indexOf(module) : -1,
        };
      });

    return {
      url: location.href,
      moduleCount: modules.length,
      modules: listModules
        ? modules.map((node, index) => ({
          index,
          id: node.id,
          cmid: node.getAttribute("data-cmid") ?? node.getAttribute("data-id") ?? "",
          classes: String(node.className ?? ""),
          sectionId: node.closest("[id^='section-'], li.section, .course-section")?.id ?? "",
          sectionDataId: node.closest("[id^='section-'], li.section, .course-section")?.getAttribute("data-sectionid") ?? "",
          text: normalize(node.textContent).slice(0, 180),
        }))
        : [],
      matchingModules: byCmid.map((node) => ({
        id: node.id,
        cmid: node.getAttribute("data-cmid") ?? "",
        text: normalize(node.textContent).slice(0, 300),
        sectionId: node.closest("[id^='section-'], li.section, .course-section")?.id ?? "",
        index: modules.indexOf(node),
      })),
      bookLinks,
      formFields: Array.from(document.querySelectorAll("select, input[type='hidden'], input[type='text'], input[type='checkbox'], input[type='radio']"))
        .filter((field) => /section|course|cmid|module|name|visible|availability|show|hide/u.test(field.name || field.id || ""))
        .map((field) => ({
          tag: field.tagName,
          id: field.id,
          name: field.name,
          value: field.value,
          selectedText: field.tagName === "SELECT"
            ? normalize(field.options[field.selectedIndex]?.textContent)
            : "",
        })),
    };
  }, { cmid: CMID, listModules: LIST_MODULES });

  console.log(JSON.stringify(result, null, 2));
  await context.close();
} finally {
  await browser.close();
}
