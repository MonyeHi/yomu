#!/usr/bin/env node
// Strip trailing （…）/(…) annotations from form-kind lemmas into the
// independent `function` field. Dry-run by default: prints a report and
// changes nothing. With --out <file> writes a migrated copy of the input
// backup JSON to that file; the input file is never modified in place.
// Usage: node scripts/migrate-form-annotation.cjs <backup.json> [--out migrated.json]
const fs = require('node:fs');
const C = require('../src/app.js');

const input = process.argv[2];
const outIdx = process.argv.indexOf('--out');
const out = outIdx >= 0 ? process.argv[outIdx + 1] : null;
if (!input) { console.error('usage: migrate-form-annotation.cjs <backup.json> [--out migrated.json]'); process.exit(2); }

const data = JSON.parse(fs.readFileSync(input, 'utf8'));
const rows = Array.isArray(data.learning) ? data.learning : [];
const report = [];
for (const item of rows) {
  if (!C.isFormKind(item.kind)) continue;
  const split = C.splitFormFunction(item.lemma || item.form || '');
  if (!split.annotation) continue;
  const fn = C.normalizeFunction(item.function) || split.function;
  report.push({ id: item.id || '', kind: item.kind, before: item.lemma, after: split.form,
    annotation: split.annotation, function: fn,
    unresolved: !fn, newKey: C.itemKey({ ...item, lemma: split.form, function: fn }) });
  if (out) { item.lemma = split.form; if (fn) item.function = fn; }
}
const unresolved = report.filter(r => r.unresolved);
console.log(JSON.stringify({ total: rows.length, annotated: report.length,
  resolved: report.length - unresolved.length, unresolved: unresolved.length, items: report }, null, 2));
if (out) { fs.writeFileSync(out, JSON.stringify(data, null, 2)); console.error('wrote ' + out); }
else console.error('dry-run: nothing written. Re-run with --out <file> after user confirmation.');
