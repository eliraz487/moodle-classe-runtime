# Maintenance scripts

These scripts keep the local automation repo usable between large Moodle runs.

## `clean-generated-output.mjs`

Removes bulky generated artifacts from `server/output`, including rendered HTML,
XML, MBZ/ZIP files, screenshots, and logs.

It preserves JSON evidence files by default, including batch reports, audit
reports, verification summaries, access-code summaries, and
`moodle-storage-state.json`.

Commands:

```powershell
npm run maintenance:clean-output
npm run maintenance:clean-output -- --execute
```

The first command is a dry run. The second command performs deletion.
