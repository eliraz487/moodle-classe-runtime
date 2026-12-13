# Server source map

## API and app wiring

- `main.ts` - Nest bootstrap and HTTP server startup.
- `render/` - public render and Moodle sync API. This is where worksheet
  creation, settings updates, content pages, labels, and Moodle question sync
  are coordinated.
- `csv-dataset/` - Classe dataset access and unit/lesson/task loading.
- `external-api/` - thin proxy helpers for Classe API access.

## Rendering pipeline

- `class-e-to-xmlModule/` - converts Classe task payloads into Moodle module XML
  questions.
- `class-e-to-html/` - converts Classe visual/content payloads into HTML.
- `class-e-shared/` - shared HTML helpers used by both renderers.
- `shared/` at the repository root - worksheet artifact helpers shared with
  scripts.

## Library data

- `library-data/` - hand-maintained or exported mappings for Classe Live and
  Safrut 5781 datasets.

## Important style split

The Moodle worksheet settings renderer supports two profiles:

- `legacy` - old Classe Live / Shira / Drama / Mekabetz flows.
- `safrut5781` - the newer Safrut 5781 course flow.

New batch transfers should send the right profile through
`worksheetExaminerInstructions.profile`; the main batch script does this in
`server/scripts/qa/moodle-batch-cluster-units.mjs`.
