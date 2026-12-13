# QA and Moodle automation scripts

This folder contains live Moodle utilities. Most scripts are intentionally kept
flat because older commands and runbooks reference their current paths.

## Primary transfer script

- `moodle-batch-cluster-units.mjs` - main Classe-to-Moodle batch transfer. It
  supports both legacy Classe Live flows and the Safrut 5781 flow.

## Legacy Classe Live transfer and repair

- `repair-cluster-d-existing-topics.mjs`
- `resync-cluster-d-existing-fresh.mjs`
- `create-cluster-b-ineni-bernshtain-existing-topic.mjs`
- `repair-cluster-b-ineni-legacy-style.mjs`
- `moodle-batch-hayim-lessons.mjs`

Use these only for old Shira/Drama or Classe Live course material. They should
use the legacy Moodle worksheet style, not the Safrut 5781 worksheet style.

## Safrut 5781 transfer and repair

- `create-safrut5781-content-book.mjs`
- `fix-tehila-topic-structure.mjs`
- `fix-tehila-special-activities.mjs`
- `fix-tehila-special-activity-settings-like-gava.mjs`
- `repair-safrut5781-activity-blocks.mjs`
- `repair-safrut5781-misplaced-section-modules.mjs`
- `sync-existing-safrut5781-worksheets-from-reports.mjs`

Use these only for `classe-library-3` / Safrut 5781 style transfers.

## Moodle maintenance

- `fix-moodle-default-question-categories.mjs`
- `fix-moodle-worksheet-content-assignments.mjs`
- `fix-moodle-worksheet-page-alignment.mjs`
- `fix-moodle-worksheet-equal-question-marks.mjs`
- `delete-moodle-cluster-topics.mjs`
- `delete-moodle-cmids.mjs`
- `restore-moodle-recyclebin-items.mjs`

These mutate live Moodle state. Always run a targeted audit or dry-run mode
first when the script supports it.

## Audit and export

- `audit-classe-library-3-split.ts`
- `audit-classe-uploads-rewrite.ts`
- `audit-safrut5781-category-agents.mjs`
- `audit-safrut5781-content-page-gaps.mjs`
- `inspect-moodle-module.mjs`
- `export-safrutmm-works.ts`
- `export-classe-live-lesson-section-types.py`

These should not mutate Moodle unless explicitly documented in the script.
