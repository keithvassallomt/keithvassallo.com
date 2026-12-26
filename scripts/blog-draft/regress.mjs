#!/usr/bin/env node
//
// The regression set: a handful of saved briefs, each written again by the pipeline as it
// stands, with the bus test's scores set beside the ones on record. For checking that a
// change to the prompts, the editorial brief or the models didn't make the posts worse
// before it goes live. Each case is a dry run (try.mjs), so nothing is saved to the admin.
//
// The cases live in the private repository's regression/ folder, since they are Keith's own
// notes: <name>.md is his notes for a post, <name>.pitch.json is a saved pitch
// ({ "pitches": [...], "index": 0 }). baseline.json there holds the scores to beat.
//
// Usage:
//   node scripts/blog-draft/regress.mjs --private ../blog-private --out /tmp/regress
//   ... --only ai-bubble,mags        just these cases
//   ... --save-baseline              records this run's scores as the ones to beat
//   ... --model claude-sonnet-5-6     another writer (default: the one the baseline was written by)
//   ... --effort, --keys             passed on to try.mjs
//
// A case costs about what a draft does, so the whole set is around five dollars.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    private: { type: 'string' },
    out: { type: 'string' },
    only: { type: 'string' },
    'save-baseline': { type: 'boolean' },
    model: { type: 'string' },
    effort: { type: 'string' },
    keys: { type: 'string' },
  },
});
if (!args.private || !args.out) throw new Error('Usage: regress.mjs --private <dir> --out <dir> [--only <names>] [--save-baseline] [--model <id>] [--effort <level>] [--keys <dir>]');

const SCORES = ['hook', 'take', 'funny', 'plain', 'spine', 'form', 'title'];
// What counts as worse: one score down by this much, or the total down by this much
const SCORE_DROP = 2;
const TOTAL_DROP = 3;

const setDir = path.join(path.resolve(args.private), 'regression');
const outDir = path.resolve(args.out);
const baselineFile = path.join(setDir, 'baseline.json');
const tryScript = path.join(path.dirname(fileURLToPath(import.meta.url)), 'try.mjs');

if (!existsSync(setDir)) throw new Error(`No regression set at ${setDir}`);
const wanted = args.only ? new Set(args.only.split(',').map((name) => name.trim())) : null;
const cases = readdirSync(setDir)
  .map((file) => ({ file, name: file.replace(/\.pitch\.json$|\.md$/, ''), pitch: file.endsWith('.pitch.json') }))
  .filter(({ file, name }) => (/\.pitch\.json$/.test(file) || (/\.md$/.test(file) && file.toLowerCase() !== 'readme.md')) && (!wanted || wanted.has(name)))
  .sort((a, b) => a.name.localeCompare(b.name));
if (!cases.length) throw new Error(wanted ? `No case in ${setDir} is named ${[...wanted].join(' or ')}` : `No cases in ${setDir}`);

const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : {};
const total = (scores) => SCORES.reduce((sum, key) => sum + (scores?.[key] ?? 0), 0);
// Like is compared with like: a case is written by the model its baseline was written by,
// and a case with no baseline by the model the others used. --model overrides both.
const usualWriter = Object.values(baseline).map((entry) => entry.writer).find(Boolean);
const writerFor = (name) => args.model ?? baseline[name]?.writer ?? usualWriter;

/** The run.json a dry run left in its folder: the newest, if the folder holds earlier runs. */
function runRecord(folder) {
  if (!existsSync(folder)) return null;
  const records = readdirSync(folder)
    .map((name) => path.join(folder, name, 'run.json'))
    .filter((file) => existsSync(file))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return records.length ? JSON.parse(readFileSync(records[0], 'utf8')) : null;
}

const results = {};
for (const item of cases) {
  console.log(`\n==== ${item.name} ====`);
  const folder = path.join(outDir, item.name);
  const passed = ['--private', args.private, '--out', folder, item.pitch ? '--pitch' : '--notes', path.join(setDir, item.file)];
  if (writerFor(item.name)) passed.push('--model', writerFor(item.name));
  for (const option of ['effort', 'keys']) if (args[option]) passed.push(`--${option}`, args[option]);
  const started = Date.now();
  const run = spawnSync(process.execPath, [tryScript, ...passed], { stdio: 'inherit' });
  const record = run.status === 0 ? runRecord(folder) : null;
  const review = record?.reviews?.at(-1) ?? null;
  results[item.name] = {
    title: record?.post?.title ?? null,
    words: record?.post ? record.post.body.split(/\s+/).filter(Boolean).length : null,
    scores: review?.scores ?? null,
    total: review ? total(review.scores) : null,
    verdict: review?.verdict ?? null,
    punchedUp: !!record?.punchedUp,
    problems: record?.problems?.length ?? null,
    writer: record?.models?.write ?? null,
    failed: run.status !== 0 ? `the dry run stopped (exit ${run.status})` : !record ? 'the dry run left no record' : !record.post ? (record.reason ?? 'no post') : !review ? 'the bus test never ran' : null,
    minutes: Math.round((Date.now() - started) / 6000) / 10,
  };
}

// ---- the report ------------------------------------------------------------------------

const worse = [];
const lines = ['', '==== Regression report ====', ''];
for (const [name, result] of Object.entries(results)) {
  const before = baseline[name];
  lines.push(`${name}: ${result.title ?? 'no post'}`);
  if (result.failed) {
    lines.push(`  FAILED: ${result.failed}`, '');
    worse.push(`${name} failed: ${result.failed}`);
    continue;
  }
  const cells = SCORES.map((key) => {
    const now = result.scores[key];
    const was = before?.scores?.[key];
    if (was !== undefined && was - now >= SCORE_DROP) worse.push(`${name}: ${key} fell from ${was} to ${now}`);
    return `${key} ${now}${was === undefined || was === now ? '' : ` (was ${was})`}`;
  });
  lines.push(`  ${cells.join(', ')}`);
  const totals = before?.total === undefined ? `total ${result.total} of ${SCORES.length * 5}, with nothing on record to compare` : `total ${result.total} of ${SCORES.length * 5}, was ${before.total}`;
  if (before?.total !== undefined && before.total - result.total >= TOTAL_DROP) worse.push(`${name}: the total fell from ${before.total} to ${result.total}`);
  lines.push(`  ${totals}. ${result.words} words, ${result.verdict}${result.punchedUp ? ', after a punch-up' : ''}${result.problems ? `, ${result.problems} checks still failing` : ''}, ${result.minutes} minutes.`);
  if (before?.writer && result.writer && before.writer !== result.writer) lines.push(`  Written by ${result.writer}; the scores on record are ${before.writer}'s.`);
  lines.push('');
}
lines.push(worse.length ? `WORSE than the baseline:\n${worse.map((line) => `  - ${line}`).join('\n')}` : 'Nothing is worse than the baseline.');
lines.push('', 'The scores are one reader\'s, and move a point either way between runs of the same post. Read the posts before trusting a small change.');
console.log(lines.join('\n'));
writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify({ at: new Date().toISOString(), results, worse }, null, 2)}\n`);
console.log(`\nThe posts are in ${outDir}, one folder for each case.`);

if (args['save-baseline']) {
  const kept = { ...baseline };
  for (const [name, result] of Object.entries(results)) {
    if (!result.failed) kept[name] = { scores: result.scores, total: result.total, title: result.title, writer: result.writer, at: new Date().toISOString().slice(0, 10) };
  }
  writeFileSync(baselineFile, `${JSON.stringify(kept, null, 2)}\n`);
  console.log(`Baseline saved to ${baselineFile}. Commit it to keep it.`);
}
process.exitCode = worse.length ? 1 : 0;
