#!/usr/bin/env node
//
// A dry run of the generate job: the same stages as the admin's AI job
// (scripts/blog-admin/ai-job.mjs), with the same prompts and models, but nothing is saved to
// the admin, no cover is drawn and the site isn't built. It writes what it made to a folder
// to read: the post with its screenshots, the pitches, the bus test's scores and the fact
// check. For trying a change to the prompts, or a different model, before it runs for real.
//
// Usage:
//   node scripts/blog-draft/try.mjs --private ../blog-private --out /tmp/try
//                                                 no notes: pitches eight posts and writes one
//   ... --pitches                                 stops after the pitches
//   ... --notes notes.md                          Keith's notes for the post, as in the admin
//   ... --draft rough.md                          his rough draft
//   ... --pitch pitch.json                        writes a saved pitch, as when Keith picks a
//                                                 card: { "pitches": [...], "index": 0 }
//   ... --revise /tmp/try/a-slug/run.json --request "Make the opening shorter"
//                                                 revises a post an earlier dry run wrote
//   ... --revise ... --request ... --rewrite      starts that post again instead of touching
//                                                 it up, with the bus test after
//   ... --model claude-opus-5-6 --effort high     the writer (default: BLOG_MODEL, as the job)
//   ... --keys ~/.config/keys                     a folder holding anthropic.key and openai.key,
//                                                 for when the keys aren't in the environment
//
// It needs ANTHROPIC_API_KEY or OPENAI_API_KEY, whichever the models call for, and reads
// GitHub with GITHUB_TOKEN, or failing that with the gh command line's own sign-in.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { SHARE_KEYS } from '../../src/lib/post-checks.mjs';
import { postFile } from '../../src/lib/post-file.mjs';

const { values: args } = parseArgs({
  options: {
    private: { type: 'string' },
    out: { type: 'string' },
    notes: { type: 'string' },
    draft: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    keys: { type: 'string' },
    pitches: { type: 'boolean' },
    pitch: { type: 'string' },
    revise: { type: 'string' },
    request: { type: 'string' },
    rewrite: { type: 'boolean' },
  },
});
if (!args.private || !args.out) throw new Error('Usage: try.mjs --private <dir> --out <dir> [--notes <file>] [--draft <file>] [--pitches] [--pitch <file>] [--revise <run.json> --request <text> [--rewrite]] [--model <id>] [--effort <level>] [--keys <dir>]');
if (args.revise && !args.request?.trim()) throw new Error('--revise needs --request: what Keith asks to be changed');

// Keys from a folder never leave this process: they aren't printed or passed to anything else
for (const [name, file] of [['ANTHROPIC_API_KEY', 'anthropic.key'], ['OPENAI_API_KEY', 'openai.key']]) {
  const keyFile = args.keys ? path.join(path.resolve(args.keys), file) : null;
  if (!process.env[name] && keyFile && existsSync(keyFile)) process.env[name] = readFileSync(keyFile, 'utf8').trim();
}
if (args.model) process.env.BLOG_MODEL = args.model;
if (args.effort) process.env.BLOG_EFFORT = args.effort;

const { loadPrivate, loadSite, model, reasoning, runSummary } = await import('./context.mjs');
const { OWNER, createGitHubTools } = await import('./github.mjs');
const { stageModels } = await import('./llm.mjs');
const { createPipeline, pickPitch, pitchHistory, revisionLimit } = await import('./pipeline.mjs');
const { REVIEW_SCORES } = await import('./prompts.mjs');
const { trace, usage } = await import('./tally.mjs');

if (!process.env.GITHUB_TOKEN) {
  const token = spawnSync('gh', ['auth', 'token', '--user', OWNER], { encoding: 'utf8' });
  if (token.status !== 0 || !token.stdout.trim()) throw new Error('GITHUB_TOKEN is not set, and gh has no sign-in to read GitHub with');
  process.env.GITHUB_TOKEN = token.stdout.trim();
}

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.resolve(args.out);
mkdirSync(outDir, { recursive: true });
const read = (file) => (file ? readFileSync(path.resolve(file), 'utf8').trim() : '');

const { instructions, samples, notes, briefs, excluded } = loadPrivate(path.resolve(args.private));
const { today, siteGuide, projects, categories, categoryIds, catalogue, site } = loadSite(siteDir);
const models = stageModels(model);
console.log(`Models: ${Object.entries(models).map(([stage, id]) => `${stage} ${id}`).join(', ')} (the writer at ${reasoning.effort})`);

// The post is never put in the site's folders, so the checks are told which images it has
let images = [];
site.hasImage = (image) => images.some((file) => `./${file.name}` === image);

const pipeline = createPipeline({
  models,
  effort: reasoning.effort,
  instructions,
  samples,
  notes,
  briefs,
  today,
  siteGuide,
  projects,
  categories,
  categoryIds,
  catalogue,
  site,
  siteDir,
  github: createGitHubTools(excluded),
  stage: async (name) => console.log(`stage: ${name}`),
  useImages(fetched) {
    images = fetched;
  },
  build: false,
});

const bullets = (items) => (items?.length ? items.map((item) => `- ${item}`).join('\n') : '- None');
const pitchLines = (pitches) =>
  pitches.flatMap((pitch, index) => [
    `### ${index + 1}. ${pitch.title}${pitch.picked ? ' (picked)' : ''}`,
    '',
    `- Kind: ${pitch.form}, ${pitch.from_commits ? `from commits${pitch.repo ? ` (${pitch.repo})` : ''}` : 'from the web'}`,
    `- The take: ${pitch.take}`,
    `- Why care: ${pitch.why_care}`,
    `- Opening line: ${pitch.opening_line}`,
    `- Source: ${pitch.source}`,
    `- Needs from Keith: ${pitch.needs_from_keith}`,
    '',
  ]);
const scores = (review) => REVIEW_SCORES.map((key) => `${key} ${review.scores?.[key] ?? '?'}`).join(', ');

function finish(folder, name, text, record) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, name), `${text}\n`);
  writeFileSync(
    path.join(folder, name === 'revised.md' ? 'revision.json' : 'run.json'),
    `${JSON.stringify({ ...record, models, effort: reasoning.effort, summaries: trace.summaries, usage: { ...usage, calls: undefined }, calls: usage.calls }, null, 2)}\n`,
  );
  console.log(runSummary(record.revision?.attempts ?? record.attempts ?? 0));
  console.log(`Written to ${path.join(folder, name)}`);
}

if (args.pitches) {
  const { pitches, whyFirst } = await pipeline.pitch();
  const choice = pickPitch(pitches, pitchHistory(briefs));
  const marked = pitches.map((pitch, index) => ({ ...pitch, picked: index === choice.index }));
  finish(outDir, 'pitches.md', [`# Pitches, ${today.iso}`, '', `Picked: ${choice.why}`, ...(whyFirst ? ['', `The ideas desk on its first choice: ${whyFirst}`] : []), '', ...pitchLines(marked)].join('\n'), { pitches: marked, choice });
} else if (args.revise) {
  // The post as an earlier dry run left it, with its screenshots beside it
  const record = JSON.parse(readFileSync(path.resolve(args.revise), 'utf8'));
  const before = record.post;
  if (!before) throw new Error(`${args.revise} has no post to revise`);
  const folder = path.dirname(path.resolve(args.revise));
  site.ownSlug = before.slug;
  site.hasImage = (image) => existsSync(path.join(folder, image));
  const form = record.brief?.chosen?.form ?? null;
  let revised = null;
  const written = await pipeline.revise({
    original: postFile({ ...before, frontmatter: { draft: true } }, { pubDate: today.iso }),
    slug: before.slug,
    notes: read(args.notes),
    feedback: { requests: [args.request.trim()], review_summaries: [], line_comments: [], answers: [], left_out: [], new_notes: [] },
    openQuestions: before.questions_for_keith ?? [],
    facts: [`The take: ${record.brief?.chosen?.thesis ?? ''}`, '', 'Facts:', ...(record.brief?.evidence ?? []).map((item) => `- ${item.claim} (${item.source})`)].join('\n'),
    form,
    limit: revisionLimit({ form }),
    scope: args.rewrite ? 'rewrite' : 'touchup',
    take: record.brief?.chosen?.thesis ?? '',
    save(post) {
      revised = post;
    },
    discard() {
      revised = null;
    },
  });
  const post = written.post;
  const text = [
    `# ${post.title}`,
    '',
    `> ${post.description}`,
    '',
    post.body,
    '',
    '---',
    '',
    '## About this revision',
    '',
    bullets([`Asked: ${args.request.trim()}`, args.rewrite ? 'A rewrite, not a touch-up' : 'A touch-up', `${post.body.split(/\s+/).filter(Boolean).length} words, was ${before.body.split(/\s+/).filter(Boolean).length}`, `Writing attempts: ${written.attempts}${written.punchedUp ? ', including a punch-up' : ''}`, revised ? 'Passed the checks' : 'Did not pass the checks']),
    '',
    ...(written.reviews.length ? ['## Bus test', '', bullets(written.reviews.map((review, index) => `${index ? 'After the punch-up' : 'The rewrite'}: ${scores(review)}. ${review.verdict}. ${review.one_line}`)), ''] : []),
    ...(written.problems.length ? ['## Checks that still fail', '', bullets(written.problems), ''] : []),
    '## Changes',
    '',
    bullets(post.changes),
    '',
    '## Style lessons',
    '',
    bullets(post.style_lessons),
    '',
    '## Title alternatives',
    '',
    bullets(post.title_alternatives),
    '',
    '## For Keith',
    '',
    bullets([...post.questions_for_keith, ...post.notes_for_keith]),
  ].join('\n');
  finish(folder, 'revised.md', text, { ...record, revision: { request: args.request.trim(), scope: args.rewrite ? 'rewrite' : 'touchup', post, problems: written.problems, attempts: written.attempts, reviews: written.reviews, punchedUp: written.punchedUp } });
} else {
  const topic = read(args.notes);
  const roughDraft = read(args.draft);
  // A saved pitch is written as when Keith picks a card beside a draft
  const chosen = args.pitch ? JSON.parse(read(args.pitch)) : null;
  if (chosen && !chosen.pitches?.[chosen.index]) throw new Error(`${args.pitch} needs "pitches" and the "index" of the one to write`);
  const requested = !chosen && !!(topic || roughDraft);
  // As in the admin: a bare topic gets the angle the research rates best, and the others are offered
  const run = await pipeline.generate({ topic: chosen ? '' : topic, roughDraft: chosen ? '' : roughDraft, mode: { requested, canAsk: requested, resumed: false, aiChooses: false }, chosen });
  const { brief, post } = run;
  const folder = path.join(outDir, post?.slug || 'no-post');
  mkdirSync(folder, { recursive: true });
  for (const image of images) writeFileSync(path.join(folder, image.name), image.data);
  const text = [
    ...(post ? [`# ${post.title}`, '', `> ${post.description}`, '', post.body, '', '---', ''] : [`# No post: ${run.reason}`, '']),
    '## About this run',
    '',
    bullets([
      `Outcome: ${run.outcome}${run.reason ? ` (${run.reason})` : ''}`,
      `Kind of post: ${run.form ?? brief.chosen?.form}, ${post ? `${post.body.split(/\s+/).filter(Boolean).length} words` : 'no words'}`,
      `The take: ${brief.chosen?.thesis}`,
      `Why this post: ${brief.reason}`,
      `Writing attempts: ${run.attempts}${run.punchedUp ? ', including a punch-up' : ''}`,
      runSummary(run.attempts),
    ]),
    '',
    ...(run.problems?.length ? ['## Checks that still fail', '', bullets(run.problems), ''] : []),
    ...(post ? ['## Title alternatives', '', bullets(post.title_alternatives), ''] : []),
    '## Bus test',
    '',
    bullets(run.reviews.flatMap((review, index) => [`${index ? 'After the punch-up' : 'First draft'}: ${scores(review)}. ${review.verdict}. ${review.one_line}`, ...(review.notes ?? []).map((note) => `  Fix: ${note}`)])),
    '',
    '## Fact check',
    '',
    run.facts
      ? bullets([
          `${run.facts.claims} claims checked`,
          ...run.facts.applied.map((fix) => `Corrected "${fix.find}" to "${fix.replace}": ${fix.reason} (${fix.source})`),
          ...run.facts.unplaced.map((fix) => `Couldn't place: "${fix.find}" to "${fix.replace}": ${fix.reason}`),
          ...run.facts.flags.map((flag) => `Flagged: ${flag}`),
        ])
      : '- Not run',
    '',
    '## For Keith',
    '',
    bullets([...(post?.questions_for_keith ?? []), ...(post?.notes_for_keith ?? []), ...run.notes, ...run.imageNotes]),
    '',
    ...(run.angles?.length > 1 ? ['## Other angles offered', '', bullets(run.angles.slice(1).map((angle) => `${angle.title}: ${angle.summary}`)), ''] : []),
    ...(post ? ['## Cover', '', bullets((post.cover_scenes?.length ? post.cover_scenes : [{ scene: post.cover_idea, alt: post.cover_alt }]).map((scene, index) => `${index ? 'Another scene' : 'Scene'}: ${scene.scene} (alt: ${scene.alt})`)), '', '## Details', '', bullets([`Slug: ${post.slug}`, `Category: ${post.category}`, `Tags: ${post.tags.join(', ')}`]), '', '## Share', '', ...SHARE_KEYS.flatMap((key) => [`### ${key}`, '', post.share[key] ?? '', '']), ''] : []),
    '## Facts the research found',
    '',
    bullets((brief.evidence ?? []).map((item) => `${item.claim} (${item.source})`)),
    '',
    ...(brief.pitches?.length ? ['## Pitches', '', ...pitchLines(brief.pitches)] : []),
  ].join('\n');
  finish(folder, 'post.md', text, { outcome: run.outcome, reason: run.reason ?? null, brief, post: post ?? null, problems: run.problems ?? [], attempts: run.attempts, reviews: run.reviews, punchedUp: run.punchedUp, facts: run.facts, notes: run.notes, angles: run.angles ?? [] });
}
