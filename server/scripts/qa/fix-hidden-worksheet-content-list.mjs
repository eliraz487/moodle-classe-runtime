import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { request } from "playwright";

const ORIGIN = "https://artzi.lms.education.gov.il";
const STORAGE_STATE_PATH = path.resolve(
  process.env.MOODLE_STORAGE_STATE_PATH ?? "output/qa/live/moodle-storage-state.json",
);
const OUT_DIR = path.resolve(
  process.env.OUT_DIR ?? "output/qa/live/fix-hidden-worksheet-content-list-2026-06-22",
);
const DRY_RUN = process.env.DRY_RUN === "1";
const LIMIT = Number.parseInt(process.env.LIMIT ?? "0", 10) || 0;

const DEFAULT_TARGET_SECTION_URLS = [
  // Course 16861, Drama.
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216287",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216288",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216289",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216290",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216291",
  "https://artzi.lms.education.gov.il/course/view.php?id=16861&sectionid=216292",
  // Course 16790, Roman and short story.
  "https://artzi.lms.education.gov.il/course/view.php?id=16790&sectionid=216826",
  "https://artzi.lms.education.gov.il/course/view.php?id=16790&sectionid=216829",
  "https://artzi.lms.education.gov.il/course/view.php?id=16790&sectionid=216830",
  "https://artzi.lms.education.gov.il/course/view.php?id=16790&sectionid=216831",
];

const TARGET_SECTION_URLS = (process.env.TARGET_SECTION_URLS ?? "")
  .split(/\s*,\s*/u)
  .map((value) => value.trim())
  .filter(Boolean);

fs.mkdirSync(OUT_DIR, { recursive: true });

function cleanText(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function writeJson(fileName, value) {
  fs.writeFileSync(path.join(OUT_DIR, fileName), JSON.stringify(value, null, 2), "utf8");
}

function isElement(node, tagName) {
  return node?.tagName?.toUpperCase() === tagName;
}

function extractMoodleForm(form, pageUrl) {
  const fields = {};
  let submitButton = null;

  for (const element of Array.from(form.elements)) {
    if (
      !isElement(element, "INPUT") &&
      !isElement(element, "TEXTAREA") &&
      !isElement(element, "SELECT") &&
      !isElement(element, "BUTTON")
    ) {
      continue;
    }

    const name = element.getAttribute("name")?.trim();
    if (!name || element.hasAttribute("disabled")) {
      continue;
    }

    if (isElement(element, "INPUT")) {
      const type = (element.getAttribute("type") ?? "text").toLowerCase();
      if (type === "file") {
        continue;
      }
      if ((type === "checkbox" || type === "radio") && !element.checked) {
        continue;
      }
      if (type === "submit" || type === "button" || type === "image" || type === "reset") {
        if (!submitButton && (type === "submit" || type === "image")) {
          submitButton = { name, value: element.value || "1" };
        }
        continue;
      }
    }

    if (isElement(element, "BUTTON")) {
      const type = (element.getAttribute("type") ?? "submit").toLowerCase();
      if (type === "submit" && !submitButton) {
        submitButton = {
          name,
          value: element.getAttribute("value") ?? element.textContent?.trim() ?? "1",
        };
      }
      continue;
    }

    if (isElement(element, "SELECT")) {
      fields[name] = element.value || element.querySelector("option[selected]")?.getAttribute("value") || "";
      continue;
    }

    fields[name] = element.value ?? element.textContent ?? "";
  }

  return {
    actionUrl: new URL(form.getAttribute("action") || pageUrl, pageUrl).toString(),
    fields,
    submitButton: resolvePreferredSubmitButton(form, submitButton),
  };
}

function resolvePreferredSubmitButton(form, fallback) {
  for (const name of ["submitbutton", "submitbutton2"]) {
    const node = form.querySelector(`input[name='${name}'], button[name='${name}']`);
    if (!node) {
      continue;
    }
    return {
      name,
      value: node.getAttribute("value") ?? node.textContent?.trim() ?? "1",
    };
  }

  return fallback ?? { name: "submitbutton", value: "שמירת השינויים והצגתם" };
}

function countDivBalance(value) {
  const opens = (String(value).match(/<div\b/giu) ?? []).length;
  const closes = (String(value).match(/<\/div>/giu) ?? []).length;
  return {
    opens,
    closes,
    delta: opens - closes,
  };
}

function fixIntroHtml(value) {
  const before = String(value ?? "");
  const divBalance = countDivBalance(before);
  if (divBalance.delta <= 0) {
    return {
      after: before,
      divBalance,
      addedClosingDivs: 0,
    };
  }

  return {
    after: `${before}${"\n</div>".repeat(divBalance.delta)}`,
    divBalance,
    addedClosingDivs: divBalance.delta,
  };
}

function assertAuthenticated(url, body) {
  if (/lgn\.edu\.gov\.il\/nidp|name=["']SAMLResponse["']|id=["']userName["']|EduCombinedAuthUidPwd/iu.test(`${url}\n${body}`)) {
    throw new Error(`Moodle session is not authenticated: ${url}`);
  }
}

async function readHtml(context, url, label) {
  const response = await context.get(url, {
    failOnStatusCode: false,
    timeout: 120_000,
  });
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  if (!response.ok()) {
    throw new Error(`${label} failed: HTTP ${response.status()} ${response.url()}`);
  }
  return {
    body,
    doc: new JSDOM(body, { url: response.url() }).window.document,
    url: response.url(),
  };
}

function collectWorksheetsFromSectionDoc(doc, pageUrl, sourceUrl) {
  return Array.from(doc.querySelectorAll("li.section[data-id][data-sectionid]"))
    .flatMap((section) => {
      const sectionTitle = cleanText(
        section.querySelector(".sectionname")?.textContent ??
        section.querySelector("[data-for='section_title']")?.textContent ??
        "",
      );
      const sectionId = section.getAttribute("data-id")?.trim() ?? "";
      const sectionNumber = section.getAttribute("data-sectionid")?.trim() ?? "";
      return Array.from(section.querySelectorAll("a[href*='/mod/moeworksheets/view.php?id=']"))
        .map((anchor) => {
          const url = new URL(anchor.href, pageUrl);
          const cmid = url.searchParams.get("id")?.trim() ?? "";
          if (!cmid) {
            return null;
          }
          return {
            cmid,
            courseId: new URL(sourceUrl).searchParams.get("id") ?? "",
            name: cleanText(anchor.textContent).replace(/\s*דפי עבודה\s*$/u, "").trim(),
            sectionId,
            sectionNumber,
            sectionTitle,
            sourceSectionUrl: sourceUrl,
            worksheetUrl: `${ORIGIN}/mod/moeworksheets/view.php?id=${cmid}`,
          };
        })
        .filter(Boolean);
    });
}

async function collectTargetWorksheets(context, sectionUrls) {
  const byCmid = new Map();
  const sectionSummaries = [];
  for (const sectionUrl of sectionUrls) {
    const page = await readHtml(context, sectionUrl, `Course section ${sectionUrl}`);
    const worksheets = collectWorksheetsFromSectionDoc(page.doc, page.url, sectionUrl);
    sectionSummaries.push({
      sectionUrl,
      title: page.doc.title,
      worksheetCount: worksheets.length,
    });
    for (const worksheet of worksheets) {
      byCmid.set(worksheet.cmid, worksheet);
    }
  }

  return {
    sectionSummaries,
    worksheets: Array.from(byCmid.values()).sort((left, right) => {
      const sectionCompare = Number(left.sectionNumber) - Number(right.sectionNumber);
      if (sectionCompare !== 0) {
        return sectionCompare;
      }
      return Number(left.cmid) - Number(right.cmid);
    }),
  };
}

async function inspectContentList(context, worksheet) {
  const page = await readHtml(
    context,
    `${ORIGIN}/mod/moeworksheets/additionalcontentlist.php?cmid=${worksheet.cmid}`,
    `Content list ${worksheet.cmid}`,
  );
  const list = page.doc.querySelector("#additionalcontentlist");
  const contentNames = Array.from(page.doc.querySelectorAll("#additionalcontentlist .contentname"))
    .map((node) => cleanText(node.textContent))
    .filter(Boolean);
  const roleMain = page.doc.querySelector("div[role='main']");
  const broken =
    Boolean(list?.closest(".activity-header")) ||
    Boolean(roleMain?.closest(".activity-header"));
  return {
    broken,
    contentCount: contentNames.length,
    contentNames,
    listFound: Boolean(list),
    listInsideActivityHeader: Boolean(list?.closest(".activity-header")),
    roleMainInsideActivityHeader: Boolean(roleMain?.closest(".activity-header")),
    url: page.url,
  };
}

async function fetchSettingsForm(context, cmid) {
  const page = await readHtml(
    context,
    `${ORIGIN}/course/modedit.php?update=${cmid}&return=1`,
    `Settings ${cmid}`,
  );
  const form =
    page.doc.querySelector("form#mform1") ??
    page.doc.querySelector("form[action*='modedit.php']");
  if (!form) {
    throw new Error(`Could not find settings form for ${cmid}`);
  }
  const extracted = extractMoodleForm(form, page.url);
  return {
    extracted,
    pageUrl: page.url,
    title: page.doc.title,
  };
}

async function saveSettings(context, settings) {
  const fields = { ...settings.extracted.fields };
  const submit = settings.extracted.submitButton;
  if (submit?.name) {
    fields[submit.name] = submit.value ?? "1";
  }
  const response = await context.post(settings.extracted.actionUrl, {
    failOnStatusCode: false,
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: ORIGIN,
      referer: settings.pageUrl,
    },
    data: new URLSearchParams(fields).toString(),
    timeout: 120_000,
  });
  const body = await response.text();
  assertAuthenticated(response.url(), body);
  return {
    ok: response.ok(),
    status: response.status(),
    url: response.url(),
  };
}

async function repairWorksheet(context, worksheet, inspection) {
  const settings = await fetchSettingsForm(context, worksheet.cmid);
  const currentIntro = String(settings.extracted.fields["introeditor[text]"] ?? "");
  const fixedIntro = fixIntroHtml(currentIntro);
  const beforeBalance = fixedIntro.divBalance;
  const afterBalance = countDivBalance(fixedIntro.after);
  const canRepair = fixedIntro.addedClosingDivs > 0;
  const base = {
    ...worksheet,
    inspection,
    settingsTitle: settings.title,
    beforeBalance,
    afterBalance,
    addedClosingDivs: fixedIntro.addedClosingDivs,
    canRepair,
  };

  if (!canRepair || DRY_RUN) {
    return {
      ...base,
      repaired: false,
      skippedReason: canRepair ? "dry-run" : "intro-div-balance-not-positive",
    };
  }

  settings.extracted.fields["introeditor[text]"] = fixedIntro.after;
  const saveResult = await saveSettings(context, settings);
  const afterInspection = await inspectContentList(context, worksheet);
  const repaired = !afterInspection.broken;
  return {
    ...base,
    afterInspection,
    repaired,
    skippedReason: repaired ? null : `save-did-not-clear-hidden-list-http-${saveResult.status}`,
    saveResult,
  };
}

async function main() {
  const sectionUrls = TARGET_SECTION_URLS.length > 0
    ? TARGET_SECTION_URLS
    : DEFAULT_TARGET_SECTION_URLS;
  const context = await request.newContext({
    storageState: STORAGE_STATE_PATH,
    ignoreHTTPSErrors: true,
  });

  try {
    const collected = await collectTargetWorksheets(context, sectionUrls);
    const worksheets = LIMIT > 0 ? collected.worksheets.slice(0, LIMIT) : collected.worksheets;
    const inspected = [];
    const repaired = [];
    const failures = [];

    console.log(
      JSON.stringify({
        dryRun: DRY_RUN,
        targetSectionCount: sectionUrls.length,
        worksheetCount: worksheets.length,
        outputDir: OUT_DIR,
      }),
    );

    for (let index = 0; index < worksheets.length; index += 1) {
      const worksheet = worksheets[index];
      try {
        const inspection = await inspectContentList(context, worksheet);
        const row = {
          index: index + 1,
          ...worksheet,
          inspection,
        };
        inspected.push(row);
        if (inspection.broken) {
          const repair = await repairWorksheet(context, worksheet, inspection);
          repaired.push(repair);
          console.log(
            JSON.stringify({
              action: repair.repaired ? "repaired" : "candidate",
              cmid: worksheet.cmid,
              name: worksheet.name,
              sectionTitle: worksheet.sectionTitle,
              addedClosingDivs: repair.addedClosingDivs,
              skippedReason: repair.skippedReason ?? null,
              afterBroken: repair.afterInspection?.broken ?? null,
            }),
          );
        } else if ((index + 1) % 25 === 0 || index === worksheets.length - 1) {
          console.log(
            JSON.stringify({
              action: "progress",
              checked: index + 1,
              total: worksheets.length,
              brokenFound: repaired.length,
            }),
          );
        }
      } catch (error) {
        failures.push({
          ...worksheet,
          error: error instanceof Error ? error.message : String(error),
        });
        console.error(
          JSON.stringify({
            action: "failure",
            cmid: worksheet.cmid,
            name: worksheet.name,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }

    const summary = {
      dryRun: DRY_RUN,
      targetSectionCount: sectionUrls.length,
      collectedWorksheetCount: collected.worksheets.length,
      checkedWorksheetCount: worksheets.length,
      brokenCount: repaired.length,
      repairedCount: repaired.filter((row) => row.repaired).length,
      unresolvedAfterRepairCount: repaired.filter((row) => row.afterInspection?.broken).length,
      failureCount: failures.length,
      sectionSummaries: collected.sectionSummaries,
      outputDir: OUT_DIR,
    };

    writeJson("target-worksheets.json", collected);
    writeJson("inspection.json", inspected);
    writeJson("repairs.json", repaired);
    writeJson("failures.json", failures);
    writeJson("summary.json", summary);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await context.dispose();
  }
}

await main();
