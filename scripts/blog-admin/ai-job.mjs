#!/usr/bin/env node
//
// Runs one of the blog admin's AI jobs (docs/blog-admin-plan.md, stage 5), with Keith's
// private material. The writer is the model Keith chose in the admin, from OpenAI or
// Anthropic; the other stages run on models that suit them (stageModels in
// scripts/blog-draft/llm.mjs).
//
//   generate   writes a post, then draws its cover (the stages are in
//              scripts/blog-draft/pipeline.mjs). What it starts from is the post's notes for
//              the AI and its body: neither (the ideas desk pitches eight posts and the best
//              that fits the blog's mix gets written), notes (Keith's topic, often the idea
//              the API took from the top of his queue), a body (Keith's rough draft, which it
//              keeps and builds on) or both. The pitches the job didn't write stay beside
//              the draft as cards, and so do the other angles a bare topic of his could
//              have taken: with params.card, the run writes that card instead. With
//              params.pitchOnly it only makes a fresh batch of cards. The draft can leave
//              gaps for his own words, and questions for him beside it.
//   revise     changes the post from Keith's request, his notes on passages, his answers to
//              the draft's questions and whatever he changed in its brief since the last run
//              read it. A touch-up changes what he asked for; a rewrite starts again from
//              his brief. Each revision joins the post's thread, which the next one reads.
//   cover      draws a new cover: from a direction of his, from one of the scenes the writer
//              proposed, or from a scene it picks
//
// The admin's API records the job and starts blog-ai.yml in the private repository, which
// runs this with a checkout of that repository at --private. Each stage is reported on the
// job. The result is saved to the post as a new version, with History snapshots either side,
// and the AI's notes go to ai/<post>/<job>.json in the bucket, never into the site repo.
// --out receives brief.md (for briefs/ in the private repo) and result.json. Style lessons are
// saved to the private repository through GitHub's API as the job runs, so an edit made in the
// admin meanwhile can't clash with them.
//
// Usage: TABLE=... BUCKET=... JOB=<id> OPENAI_API_KEY=... ANTHROPIC_API_KEY=... GITHUB_TOKEN=... \
//   node scripts/blog-admin/ai-job.mjs --private ../private --out /tmp/ai-job
//   node scripts/blog-admin/ai-job.mjs --failed | --cancelled     after a crash or a cancel

import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { postFile as postText } from '../../src/lib/post-file.mjs';
import { MAX_WORDS, findGaps } from '../../src/lib/post-checks.mjs';
import { LESSONS_FILE, editRepoFile, reviseLessons } from '../../src/lib/private-notes.mjs';
import { JOB, failJob, finishJob, getItem, getJson, now, postFiles, putItem, putObject, reportStage, update } from './store.mjs';

const { values: args } = parseArgs({
  options: { private: { type: 'string' }, out: { type: 'string' }, failed: { type: 'boolean' }, cancelled: { type: 'boolean' } },
});

if (args.failed || args.cancelled) {
  await failJob(new Error(args.cancelled ? 'Cancelled.' : 'The AI job stopped unexpectedly. The log has the details.'), args.cancelled ? 'cancelled' : 'failed');
  process.exit(0);
}
if (!args.private || !args.out) throw new Error('Usage: ai-job.mjs --private <dir> --out <dir>');

const job = await getItem({ pk: 'JOB', sk: JOB });
if (!job) throw new Error(`There is no job ${JOB}`);

// The model choices travel with the job; the pipeline's modules read them when imported
const choice = job.params ?? {};
if (choice.model) process.env.BLOG_MODEL = choice.model;
if (choice.effort) process.env.BLOG_EFFORT = choice.effort;
if (choice.imageModel) process.env.OPENAI_IMAGE_MODEL = choice.imageModel;

const { buildSite, checkSlug } = await import('../blog-draft/checks.mjs');
const { bullets, loadPrivate, loadSite, model, postFile, reasoning, requireEnv, runSummary } = await import('../blog-draft/context.mjs');
const { COVER_FILE, accent, generateCover } = await import('../blog-draft/cover.mjs');
const { coverShot, screenshotCover } = await import('../blog-draft/screenshot-cover.mjs');
const { createGitHubTools } = await import('../blog-draft/github.mjs');
const { asksForImages, imagesUsed, prepareImages } = await import('../blog-draft/images.mjs');
const { createChat, providerOf, stageModels, untilSubmitted } = await import('../blog-draft/llm.mjs');
const { createPipeline, revisionLimit } = await import('../blog-draft/pipeline.mjs');
const prompts = await import('../blog-draft/prompts.mjs');
const { modelsUsed, trace, usage } = await import('../blog-draft/tally.mjs');

// The cover is always drawn by OpenAI's image model, whichever model writes
requireEnv('GITHUB_TOKEN', ...(providerOf(model) === 'openai' || job.kind === 'cover' ? ['OPENAI_API_KEY'] : []));
// Throws if the writer is a Claude model and there is no key for it
const models = stageModels(model);

const PRIVATE_REPO = process.env.GITHUB_REPOSITORY ?? 'keithvassallomt/blog-private';
const EDITABLE = ['title', 'slug', 'slugTouched', 'description', 'category', 'tags', 'cover', 'coverAlt', 'share', 'notes', 'body', 'questions'];

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const privateDir = path.resolve(args.private);
const outDir = path.resolve(args.out);
mkdirSync(outDir, { recursive: true });

const { today, siteGuide, projects, categories, categoryIds, catalogue, site } = loadSite(siteDir);
// Before a new draft, what Keith has published since the last one teaches this one: the
// posts join his voice samples and his edits become style lessons (learn.mjs)
const learned = job.kind === 'generate'
  ? await (await import('./learn.mjs')).learnFromPublished({ siteDir, privateDir, repo: PRIVATE_REPO, token: process.env.GITHUB_TOKEN, model: models.check, day: today.iso })
  : [];
const { instructions, samples, notes, briefs, excluded } = loadPrivate(privateDir);
// Slugs the admin's other posts hold count as taken, as folders on main already do
const taken = new Set(choice.takenSlugs ?? []);
site.slugTaken = (slug) => taken.has(slug);

const github = createGitHubTools(excluded);

let current = await getItem({ pk: 'POST', sk: job.postId });
const stage = (name, label) => {
  trace.stage = label;
  return reportStage(job, name);
};

// ---- the post folder the build checks --------------------------------------------------

let writtenDir = null;
// Screenshots this run fetched from Keith's repositories for the body (scripts/blog-draft/images.mjs)
let fetchedImages = [];

function removePost() {
  if (writtenDir) rmSync(writtenDir, { recursive: true, force: true });
  writtenDir = null;
}

/** Puts the model's post in the site checkout, as a draft, with any files it should have. */
function writePost(post, { cover = false, files = [], frontmatter = {} } = {}) {
  removePost();
  writtenDir = path.dirname(postFile(siteDir, post.slug));
  mkdirSync(writtenDir, { recursive: true });
  for (const file of [...files, ...fetchedImages]) writeFileSync(path.join(writtenDir, file.name), file.data);
  const fields = {
    ...post,
    cover: cover ? COVER_FILE : (post.cover ?? null),
    coverAlt: cover ? post.cover_alt : (post.coverAlt ?? ''),
    frontmatter: { ...frontmatter, draft: true },
  };
  writeFileSync(path.join(writtenDir, 'index.md'), postText(fields, { pubDate: today.iso }));
}

// ---- the stages ------------------------------------------------------------------------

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
  drafts: choice.drafts ?? [],
  github,
  // The blog's mix, when Keith has set it on the Weekly page
  ...(Number.isInteger(choice.takesPerOwn) ? { takesPerOwn: choice.takesPerOwn } : {}),
  stage: (name) => reportStage(job, name),
  savePost: (post) => writePost(post),
  discardPost: removePost,
  useImages(images) {
    fetchedImages = images;
  },
});

const IMAGE_SEARCH_TOOL_CALLS = 12;

/**
 * For a revision whose feedback asks for images: finds them in Keith's repositories and
 * fetches them. Returns notes for Keith; a failure here leaves the revision without new images
 * rather than stopping it.
 */
async function findImages({ title, body, feedback, notes: postNotes, taken }) {
  trace.stage = 'Images';
  console.log('Finding images, since the feedback asks for them');
  try {
    const found = await untilSubmitted({
      chat: createChat({
        model: models.research,
        effort: 'low',
        system: prompts.imageSearchInstructions({ maxToolCalls: IMAGE_SEARCH_TOOL_CALLS }),
        tools: [...github.definitions, prompts.imagesTool()],
      }),
      content: prompts.imageSearchInput({ title, body, feedback, notes: postNotes }),
      submit: 'submit_images',
      run: pipeline.runTool,
      maxToolCalls: IMAGE_SEARCH_TOOL_CALLS,
    });
    if (!found) return ['The image search never finished, so no images were added.'];
    const prepared = await prepareImages(found.images, github, taken);
    fetchedImages = prepared.images;
    return [...(found.note?.trim() ? [found.note.trim()] : []), ...prepared.notes];
  } catch (error) {
    return [`The image search failed (${error.message.slice(0, 200)}), so no images were added.`];
  } finally {
    trace.stage = 'Revision';
  }
}

/** Puts the images the body uses in the post's files, and says which were used, for Keith. */
async function saveImages(body) {
  const used = imagesUsed(body, fetchedImages);
  for (const image of used) await putObject(`posts/${job.postId}/${image.name}`, image.data, 'image/webp');
  const unused = fetchedImages.length - used.length;
  return [
    ...used.map((image) => `Added ${image.source} from GitHub as ./${image.name}. Check its alt text.`),
    ...(unused ? [`${unused} of the ${fetchedImages.length} images fetched from GitHub weren't used.`] : []),
  ];
}

// ---- the cover -------------------------------------------------------------------------

const categoryColour = (id) => categories.find((category) => category.id === id)?.color ?? 'green';

/**
 * The cover's bytes and alt text, after checking the site builds with it, or a note saying
 * why there is none. A showcase gets a real screenshot, the first the post shows that is big
 * enough to be one, put on the blog's ground by code. Every other post, and a showcase with
 * no such screenshot, gets an illustration of the writer's first scene.
 */
async function addCover(post, form) {
  await stage('cover', 'Cover');
  try {
    const shot = form === 'showcase' ? await coverShot(post.body, fetchedImages) : null;
    const image = shot
      ? await screenshotCover(shot.data, accent(siteDir, categoryColour(post.category)))
      : await generateCover({ siteDir, title: post.title, idea: post.cover_idea, color: categoryColour(post.category), style: choice.coverStyle });
    const alt = shot ? shot.alt : post.cover_alt;
    writePost({ ...post, cover_alt: alt }, { cover: true });
    writeFileSync(path.join(writtenDir, COVER_FILE), image);
    await stage('checking', 'Checks');
    if (buildSite(siteDir)) return { note: 'No cover: the site would not build with the cover image, so it was left out.' };
    return { image, alt, note: shot ? `The cover is the screenshot ${shot.source}, not an illustration. Draw one from Details if you'd rather.` : null };
  } catch (error) {
    return { note: `No cover: making it failed (${error.message.slice(0, 200)}).` };
  }
}

// ---- saving to the admin ---------------------------------------------------------------

const editable = (post) => Object.fromEntries(EDITABLE.map((key) => [key, post[key]]));

/** Keeps a copy of the post in History, for good, and returns its id. */
async function snapshot(post, kind, label) {
  const at = now();
  const id = `${at}#${randomUUID().slice(0, 8)}`;
  await putItem({ pk: `VERSIONS#${post.id}`, sk: id, kind, label, at, version: post.version, post: editable(post) });
  return id;
}

/** Saves new fields to the post as a new version, keeping what it replaces in History. */
async function save(fields, { before, after, kind }) {
  current = await getItem({ pk: 'POST', sk: job.postId });
  const beforeId = await snapshot(current, 'before', before);
  const version = current.version + 1;
  const at = now();
  // The brief stays with the run that generated the post; the latest notes are this run's
  const ai = { brief: job.kind === 'generate' ? job.id : (current.ai?.brief ?? null), latest: { job: job.id, kind: job.kind, at } };
  // The notes for the AI as this run read them, so the next revision sends only what changed
  const seen = job.kind === 'cover' ? {} : { notesSeen: job.snapshot.notes };
  await update({ pk: 'POST', sk: job.postId }, { ...fields, ...seen, version, updated: at, checkpointAt: at, ai }, { expected: current.version });
  await snapshot({ ...current, ...fields, version }, kind, after);
  return { version, beforeId };
}

/** Prices the run from models.dev, each request at its own model's rates, plus web searches and images at the rates in Settings. */
async function cost() {
  const rates = (await getItem({ pk: 'SETTING', sk: 'ai' }))?.value ?? {};
  let catalogue = null;
  try {
    catalogue = await (await fetch('https://models.dev/api.json')).json();
  } catch {
    // Priced as unknown below
  }
  let tokens = 0;
  let unpriced = 0;
  for (const call of usage.calls) {
    const prices = catalogue?.[providerOf(call.model)]?.models?.[call.model]?.cost;
    if (!prices) {
      unpriced += 1;
      continue;
    }
    // Some models charge more for the whole request once its context passes a size
    const tier = (prices.tiers ?? []).filter((entry) => entry.tier?.type === 'context' && call.input > entry.tier.size).at(-1);
    const price = tier ?? prices;
    // Anthropic charges extra to write to its cache; OpenAI reports no cache writes
    const written = call.cacheWrite ?? 0;
    const fresh = call.input - call.cached - written;
    tokens += (fresh * price.input + call.cached * (price.cache_read ?? price.input) + written * (price.cache_write ?? price.input) + call.output * price.output) / 1e6;
  }
  const priced = usage.calls.length > unpriced || !usage.calls.length;
  const searches = rates.webSearchRate ? (usage.webSearches * rates.webSearchRate) / 1000 : null;
  const images = rates.imageRate ? usage.images * rates.imageRate : null;
  const known = [priced ? tokens : null, searches, images].filter((value) => value !== null);
  const round = (value) => (value === null ? null : Math.round(value * 10000) / 10000);
  return {
    tokens: priced ? round(tokens) : null,
    searches: usage.webSearches ? round(searches) : 0,
    images: usage.images ? round(images) : 0,
    total: round(known.reduce((sum, value) => sum + value, 0)),
    complete: priced && !unpriced && (!usage.webSearches || searches !== null) && (!usage.images || images !== null),
  };
}

async function writeNotes(extra) {
  const notesFile = {
    job: job.id,
    kind: job.kind,
    at: now(),
    model,
    // Every model the run used: the writer, and whichever did the pitching, research and checking
    models: modelsUsed(),
    effort: reasoning.effort,
    imageModel: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare',
    summaries: trace.summaries,
    usage: { requests: usage.requests, inputTokens: usage.inputTokens, cachedTokens: usage.cachedTokens, outputTokens: usage.outputTokens, webSearches: usage.webSearches, images: usage.images },
    cost: await cost(),
    runSummary: runSummary(extra.attempts ?? 0),
    ...extra,
  };
  await putObject(`ai/${job.postId}/${job.id}.json`, JSON.stringify(notesFile, null, 2), 'application/json');
  return notesFile;
}

/**
 * The private record for briefs/ in blog-private. Later runs read it: the pitches, so the
 * ideas desk doesn't make them again, and "From commits", so the blog keeps its mix
 * (pitchHistory and earlierPitches in scripts/blog-draft/pipeline.mjs).
 */
function briefMarkdown(brief, outcome, post, problems, run = {}) {
  const chosen = brief.chosen;
  const scores = (review) => prompts.REVIEW_SCORES.map((key) => `${key} ${review.scores?.[key] ?? '?'}`).join(', ');
  const lines = [
    `# ${post?.title ?? chosen?.working_title ?? 'No post this time'}`,
    '',
    `- Date: ${today.iso}`,
    `- Outcome: ${outcome}`,
    `- Source: ${choice.source ?? 'on request'}`,
    chosen ? `- Form: ${chosen.form}, site category \`${chosen.site_category}\`` : null,
    // Only a post the ideas desk pitched says where it came from
    chosen && typeof chosen.from_commits === 'boolean' ? `- From commits: ${chosen.from_commits ? `yes${chosen.repo ? ` (${chosen.repo})` : ''}` : 'no'}` : null,
    chosen && typeof chosen.from_commits === 'boolean' ? `- Picked by: ${choice.card ? 'Keith, from the cards' : 'the job'}` : null,
    post ? `- Slug: \`${post.slug}\`` : null,
    `- Admin post: ${job.postId}`,
    `- Run: ${runSummary()}`,
    '',
    '## Decision',
    '',
    brief.reason,
    '',
  ];
  if (brief.pitches?.length) {
    lines.push(
      '## Pitches',
      '',
      ...brief.pitches.flatMap((pitch, index) => [
        `${index + 1}. ${pitch.title} (${pitch.form}, ${pitch.from_commits ? 'from commits' : 'from the web'})${pitch.picked ? ' [written]' : ''}`,
        `   - Take: ${pitch.take}`,
        `   - Source: ${pitch.source}`,
      ]),
      '',
    );
  }
  if (brief.ask) {
    lines.push(
      '## Angles offered to Keith',
      '',
      brief.ask.why,
      '',
      bullets(brief.ask.angles.map((angle, index) => `${angle.title} (${angle.site_category}): ${angle.summary}${index ? '' : ' [written]'}`)),
      '',
    );
  }
  if (chosen) {
    lines.push(
      '## Brief',
      '',
      `- Form: ${chosen.form}`,
      `- The take: ${chosen.thesis}`,
      `- Keith's structure: ${chosen.keiths_structure ? `yes, up to ${prompts.wordLimit(chosen)} words` : 'no'}`,
      '',
    );
  }
  lines.push(
    '## Facts',
    '',
    bullets((brief.evidence ?? []).map((item) => `${item.claim}: ${item.source}`)),
    '',
    ...(brief.images?.length ? ['## Images', '', bullets(brief.images.map((image) => `${image.repo}/${image.path} (${image.section}): ${image.shows}`)), ''] : []),
    ...(run.reviews?.length
      ? ['## Bus test', '', bullets(run.reviews.map((review, index) => `${index ? 'After the punch-up' : 'First draft'}: ${scores(review)}. ${review.one_line ?? ''}`)), '']
      : []),
    ...(run.facts
      ? [
          '## Fact check',
          '',
          bullets([
            `${run.facts.claims} claims checked, ${run.facts.applied.length} corrected`,
            ...run.facts.applied.map((fix) => `Corrected: ${fix.reason} (${fix.source})`),
            ...run.facts.flags.map((flag) => `Flagged: ${flag}`),
          ]),
          '',
        ]
      : []),
    '## Questions for Keith',
    '',
    bullets([...(brief.questions_for_keith ?? []), ...(post?.questions_for_keith ?? []), ...(post?.notes_for_keith ?? [])]),
    '',
  );
  if (problems.length) lines.push('## Checks that still fail', '', bullets(problems), '');
  return lines.filter((line) => line !== null).join('\n');
}

function result(outcome, extra = {}) {
  const full = { outcome, ...extra };
  writeFileSync(path.join(outDir, 'result.json'), `${JSON.stringify(full, null, 2)}\n`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(full).map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : value}\n`).join(''));
  }
  console.log(`${outcome}${extra.title ? `: ${extra.title}` : ''}`);
  console.log(runSummary(extra.attempts ?? 0));
}

/** Edits a file in the private repository. A failure is logged and returned, not thrown: the post is saved by then. */
async function editPrivate(file, message, change) {
  try {
    const { changed } = await editRepoFile({ repo: PRIVATE_REPO, path: file, token: process.env.GITHUB_TOKEN, message, change });
    return { changed, error: null };
  } catch (error) {
    console.error(`Couldn't save ${file}:`, error.message);
    return { changed: false, error: `${file} couldn't be saved: ${error.message}` };
  }
}

// ---- the jobs --------------------------------------------------------------------------

/** The draft's questions for Keith, each with an empty answer. */
const newQuestions = (texts) => texts.filter((text) => text.trim()).slice(0, 20).map((text) => ({ id: randomUUID().slice(0, 8), text: text.trim(), answer: '', left: false }));

// What a pitch is, without what a card adds to it
const PITCH_FIELDS = ['title', 'form', 'take', 'why_care', 'opening_line', 'source', 'from_commits', 'repo', 'needs_from_keith'];
const rawPitch = (card) => Object.fromEntries(PITCH_FIELDS.map((key) => [key, card[key] ?? (key === 'from_commits' ? false : '')]));

/**
 * Pitches as the cards beside a draft (src/admin/editor/PitchesPanel.vue): each can be written
 * instead, or kept for later. One Keith already sent to his ideas stays marked.
 */
function pitchCards(pitches, written, previous = []) {
  const later = new Set(previous.filter((card) => card.state === 'later').map((card) => card.title));
  return pitches.map((pitch, index) => ({ id: randomUUID().slice(0, 8), kind: 'pitch', ...rawPitch(pitch), state: index === written ? 'written' : later.has(pitch.title) ? 'later' : 'open' }));
}

/** The takes a bare topic of Keith's could have had, as cards: the first is the one written. */
const angleCards = (angles, form) =>
  angles.slice(0, 4).map((angle, index) => ({ id: randomUUID().slice(0, 8), kind: 'angle', title: angle.title, take: angle.summary, form, site_category: angle.site_category, state: index === 0 ? 'written' : 'open' }));

/** A fresh batch of pitches for the cards, without writing anything. The draft stays as it is. */
async function freshPitches() {
  const { pitches } = await pipeline.pitch();
  await stage('saving', 'Saving');
  current = await getItem({ pk: 'POST', sk: job.postId });
  // The card the draft came from stays, so it can still be told apart from the new ones
  const written = (current.pitches ?? []).filter((card) => card.kind === 'pitch' && card.state === 'written');
  const cards = [...written, ...pitchCards(pitches, -1)];
  await update({ pk: 'POST', sk: job.postId }, { pitches: cards, pitchesAt: now() });
  const brief = { reason: 'Keith asked for a fresh batch of pitches. None was written.', pitches: pitches.map((pitch) => ({ ...rawPitch(pitch), picked: false })), evidence: [] };
  await writeNotes({ brief, outcome: 'pitches' });
  writeFileSync(path.join(outDir, 'brief.md'), briefMarkdown(brief, 'pitches', null, []));
  result('pitches', { pitches: pitches.length, brief_file: `${today.iso}-pitches-${job.id.slice(0, 8)}.md` });
  return { status: 'done', stage: 'done', outcome: 'pitches' };
}

async function generate() {
  if (choice.pitchOnly) return freshPitches();
  const snap = job.snapshot;
  const topic = snap.notes.trim();
  const roughDraft = snap.body.trim();
  // A card Keith chose to have written instead of the draft beside it
  const cards = current.pitches ?? [];
  const card = choice.card ? (cards.find((item) => item.id === choice.card) ?? null) : null;
  if (choice.card && !card) throw new Error('The pitch this run was asked to write is no longer on the post');
  const pitchList = cards.filter((item) => item.kind === 'pitch');
  const chosen = card?.kind === 'pitch' ? { pitches: pitchList.map(rawPitch), index: pitchList.indexOf(card) } : null;
  // A pitch is written from the pitch alone: the draft it replaces is not a rough draft
  const requested = !chosen && !!(topic || roughDraft);
  const resumed = !!choice.resumeFrom;
  const aiChooses = !!choice.aiChooses;
  const mode = { requested, canAsk: requested && !resumed && !aiChooses, resumed, aiChooses };
  // A run on another angle starts from the facts the run that offered the angles gathered
  const asked = resumed ? ((await getJson(`ai/${job.postId}/${choice.resumeFrom}.json`))?.brief ?? null) : null;
  const earlier = asked ? { facts: asked.evidence, source_files: asked.source_files ?? [], images: asked.images ?? [], angles_offered: asked.ask?.angles ?? [], best_guess: asked.chosen } : null;
  console.log(`Generating (${catalogue.length} posts, ${notes.length} notes${topic ? ', with notes for this post' : ''}${roughDraft && !chosen ? ', from a rough draft' : ''}${earlier ? ', on another angle' : ''}${chosen ? ', from a pitch Keith picked' : requested ? '' : ', from pitches'})`);

  const run = await pipeline.generate({ topic: chosen ? '' : topic, roughDraft: chosen ? '' : roughDraft, mode, earlier, chosen });
  const { brief } = run;
  const briefFile = (post, outcome, problems = []) => {
    const name = `${today.iso}-${post?.slug ?? outcome}.md`;
    writeFileSync(path.join(outDir, 'brief.md'), briefMarkdown(brief, outcome, post, problems, run));
    return name;
  };

  if (run.outcome === 'failed') {
    await writeNotes({ brief, outcome: 'failed', reason: run.reason, attempts: run.attempts });
    result('failed', { reason: run.reason, brief_file: briefFile(null, 'failed', [run.reason]) });
    return { status: 'failed', stage: 'drafting', error: run.reason };
  }

  const post = run.post;
  const covered = run.problems.length ? { note: null } : await addCover(post, run.form);
  await stage('saving', 'Saving');
  if (covered.image) await putObject(`posts/${job.postId}/${COVER_FILE}`, covered.image, 'image/webp');
  const imageNotes = [...run.imageNotes, ...(await saveImages(post.body))];
  // The cards beside the draft: this run's pitches or angles, or the ones it was picked from
  const nextCards = card
    ? cards.map((item) => ({ ...item, state: item.id === card.id ? 'written' : item.state === 'written' ? 'open' : item.state }))
    : brief.pitches.length
      ? pitchCards(brief.pitches, brief.pitches.findIndex((pitch) => pitch.picked))
      : run.angles.length > 1
        ? angleCards(run.angles, run.form)
        : [];
  const fields = {
    title: post.title,
    slug: snap.slugTouched && snap.slug ? snap.slug : post.slug,
    slugTouched: !!snap.slugTouched,
    description: post.description,
    category: post.category,
    tags: post.tags,
    share: post.share,
    body: post.body,
    questions: newQuestions(post.questions_for_keith ?? []),
    gaps: findGaps(post.body).length,
    // The kind of post, for later revisions. Its own word range binds the AI only: in the
    // editor Keith may write to the site's limit, or past it where his own points need it.
    form: run.form,
    maxWords: Math.max(run.limit, MAX_WORDS),
    pitches: nextCards,
    pitchesAt: now(),
    // The run whose research another angle starts from
    pitchesJob: card?.kind === 'angle' ? (current.pitchesJob ?? null) : run.angles.length > 1 ? job.id : null,
    // The scenes the writer proposed for the cover: the first is drawn unless a screenshot was used
    coverScenes: (post.cover_scenes ?? []).slice(0, 3),
    // A new draft starts a new thread of revisions
    thread: [],
    ...(covered.image ? { cover: COVER_FILE, coverAlt: covered.alt } : {}),
  };
  const { version, beforeId } = await save(fields, { before: 'Before generating', after: `Generated by ${model}`, kind: 'generated' });
  const facts = run.facts;
  const writingNotes = [
    ...run.notes,
    ...(run.punchedUp ? ["The first draft didn't hold the bus test's reader, so the writer punched it up once."] : []),
    ...(facts?.applied.length ? [`The fact check corrected ${facts.applied.length} ${facts.applied.length === 1 ? 'fact' : 'facts'} in place. Check the share blurbs don't repeat the old ${facts.applied.length === 1 ? 'one' : 'ones'}.`] : []),
    ...imageNotes,
    ...(covered.note ? [covered.note] : []),
    ...learned.map((line) => `Learned before this run: ${line}`),
  ];
  // What only Keith can settle: the writer's notes, then what the fact check couldn't
  const notesForKeith = [
    ...(post.notes_for_keith ?? []),
    ...(facts?.flags ?? []).map((flag) => `Fact check: ${flag}`),
    ...(facts?.unplaced ?? []).map((fix) => `Fact check: "${fix.find}" should read "${fix.replace}" (${fix.reason}). It couldn't be changed automatically, so change it by hand if that's right.`),
  ];
  await writeNotes({
    brief,
    outcome: 'draft',
    form: run.form,
    titleAlternatives: post.title_alternatives ?? [],
    coverIdea: post.cover_idea,
    reviews: run.reviews,
    punchedUp: run.punchedUp,
    factCheck: facts,
    notesForKeith,
    problems: run.problems,
    attempts: run.attempts,
    writingNotes,
  });
  result('draft', { title: post.title, slug: fields.slug, attempts: run.attempts, brief_file: briefFile({ ...post, slug: fields.slug }, 'draft', run.problems) });
  return { status: 'done', stage: 'done', outcome: 'draft', version, beforeId, problems: run.problems };
}

/** The brief of the run that generated this post, split into what may reach the model and what stays out. */
async function earlierBrief() {
  if (!current.ai?.brief) return { forPost: '', reasons: '', take: '' };
  const brief = (await getJson(`ai/${job.postId}/${current.ai.brief}.json`))?.brief ?? null;
  if (!brief) return { forPost: '', reasons: '', take: '' };
  // Why the topic was chosen, and what else was on the table, is never for the post
  const reasons = JSON.stringify({ reason: brief.reason, shortlist: brief.shortlist ?? [], pitches: (brief.pitches ?? []).filter((pitch) => !pitch.picked) });
  if (!brief.chosen) return { forPost: '', reasons, take: '' };
  const facts = (brief.evidence ?? []).map((item) => `- ${item.status && item.status !== 'verified' ? `[${item.status}] ` : ''}${item.claim} (${item.source})`);
  return { forPost: [`The take: ${brief.chosen.thesis}`, '', 'Facts:', ...(facts.length ? facts : ['- None'])].join('\n'), reasons, take: brief.chosen.thesis ?? '' };
}

// How much of one revision the post's thread keeps
const THREAD_ENTRIES = 20;
const THREAD_REQUEST = 4000;

async function revise() {
  await stage('revising', 'Revision');
  const snap = job.snapshot;
  const scope = choice.scope === 'rewrite' ? 'rewrite' : 'touchup';
  // The build needs a folder; a post without a usable slug yet borrows one for the check
  const slug = snap.slug && !checkSlug(snap.slug, { ...site, ownSlug: snap.slug }) ? snap.slug : 'admin-revision-in-progress';
  site.ownSlug = slug;
  const files = (await postFiles(job.postId)).filter((file) => file.name !== 'index.md');
  const base = { ...snap, slug, cover_alt: snap.coverAlt };
  writePost(base, { files, frontmatter: current.frontmatter ?? {} });
  const original = readFileSync(path.join(writtenDir, 'index.md'), 'utf8');
  // The draft's questions: answered ones are Keith's words, left-out ones are settled
  const questions = snap.questions ?? [];
  const answeredQuestions = questions.filter((question) => question.answer.trim() && !question.left);
  const leftOut = questions.filter((question) => question.left);
  const stillOpen = questions.filter((question) => !question.answer.trim() && !question.left);
  const feedback = {
    requests: [choice.request].filter((text) => text?.trim()),
    review_summaries: [],
    line_comments: (choice.highlights ?? []).map((item) => ({ on: item.quote, comment: item.note })),
    answers: answeredQuestions.map((question) => ({ question: question.text, answer: question.answer.trim() })),
    left_out: leftOut.map((question) => question.text),
    new_notes: choice.notes ?? [],
  };
  // Without a research stage, a revision searches Keith's repositories only when he asks for images
  const imageFeedback = [...feedback.requests, ...feedback.line_comments.map((item) => item.comment), ...feedback.answers.map((item) => item.answer), ...feedback.new_notes];
  const searchNotes = asksForImages(imageFeedback)
    ? await findImages({ title: snap.title, body: snap.body, feedback, notes: snap.notes, taken: new Set(files.map((file) => file.name)) })
    : [];
  const { forPost, reasons, take } = await earlierBrief();
  const thread = current.thread ?? [];
  const merged = (post) => ({ ...base, title: post.title, description: post.description, category: post.category, tags: post.tags, share: post.share, body: post.body });
  const written = await pipeline.revise({
    original,
    slug,
    notes: snap.notes,
    feedback,
    openQuestions: stillOpen.map((question) => question.text),
    facts: forPost,
    reasons,
    form: current.form ?? null,
    limit: revisionLimit(current),
    scope,
    take,
    thread,
    images: fetchedImages,
    save: (post) => writePost(merged(post), { files, frontmatter: current.frontmatter ?? {} }),
    discard: () => writePost(base, { files, frontmatter: current.frontmatter ?? {} }),
  });
  // A reply that can't be read as a post must never replace the post
  const unreadable = !written.post.title.trim() || !written.post.body.trim();
  if (written.leaks.length || unreadable) {
    const reason = unreadable
      ? `The revision's reply couldn't be read as a post after ${written.attempts} attempts, so the post is unchanged. Running it again may be enough.`
      : "The revision kept repeating private material word for word, so the post is unchanged. Rewording the request may help.";
    await writeNotes({ outcome: 'failed', reason, attempts: written.attempts });
    result('failed', { reason });
    return { status: 'failed', stage: 'revising', error: reason };
  }
  const post = written.post;
  await stage('saving', 'Saving');
  const imageNotes = [...searchNotes, ...(await saveImages(post.body))];
  const count = (await getItem({ pk: 'POST', sk: job.postId })).revisions ?? 0;
  // Questions that stayed open keep their ids; any the revision settled drop out
  const settled = new Set([...answeredQuestions, ...leftOut].map((question) => question.text));
  const open = new Map(stillOpen.map((question) => [question.text, question]));
  const remaining = post.questions_for_keith.map((text) => text.trim()).filter((text) => text && !settled.has(text));
  const nextQuestions = remaining.map((text) => open.get(text) ?? newQuestions([text])[0]);
  const fields = {
    title: post.title,
    description: post.description,
    category: post.category,
    tags: post.tags,
    share: post.share,
    body: post.body,
    questions: nextQuestions,
    gaps: findGaps(post.body).length,
    revisions: count + 1,
    // What Keith asked for and what changed, for the Revise panel and for the next revision
    thread: [
      ...thread,
      {
        job: job.id,
        at: now(),
        scope,
        request: (choice.request ?? '').trim().slice(0, THREAD_REQUEST),
        notes: (choice.highlights ?? []).map((item) => ({ quote: item.quote.slice(0, 300), note: item.note.slice(0, 1000) })),
        answers: answeredQuestions.length,
        briefChanged: (choice.notes ?? []).length > 0,
        changes: post.changes.slice(0, 12),
      },
    ].slice(-THREAD_ENTRIES),
  };
  const { version, beforeId } = await save(fields, { before: scope === 'rewrite' ? 'Before the rewrite' : 'Before revision', after: scope === 'rewrite' ? `Rewrite (revision ${count + 1})` : `Revision ${count + 1}`, kind: 'revised' });
  const lessons = choice.learn === false ? [] : post.style_lessons;
  const saved = lessons.length
    ? await editPrivate(LESSONS_FILE, `Saved style lessons from the revision of "${post.title}"`, (text) => reviseLessons(text, today.iso, post.title, lessons))
    : { error: null };
  await writeNotes({
    outcome: 'revised',
    scope,
    changes: post.changes,
    lessons,
    titleAlternatives: post.title_alternatives ?? [],
    reviews: written.reviews,
    punchedUp: written.punchedUp,
    writingNotes: [
      ...(written.punchedUp ? ["The rewrite didn't hold the bus test's reader at first, so the writer punched it up once."] : []),
      ...imageNotes,
      ...(saved.error ? [saved.error] : []),
    ],
    notesForKeith: post.notes_for_keith,
    problems: written.problems,
    attempts: written.attempts,
  });
  result('revised', { title: post.title, lessons: lessons.length, attempts: written.attempts });
  return { status: 'done', stage: 'done', outcome: 'revised', version, beforeId, changes: post.changes, lessons, problems: written.problems };
}

async function newCover() {
  await stage('cover', 'Cover');
  const snap = job.snapshot;
  // Keith's direction is the scene itself, word for word, so the model only writes its alt text.
  // Without one, the model picks a scene from the post.
  const direction = choice.instruction?.trim();
  // One of the scenes the writer proposed with the draft already has its alt text
  const proposed = !direction && choice.scene?.scene?.trim() ? choice.scene : null;
  const reply = proposed
    ? { cover_idea: proposed.scene.trim(), cover_alt: (proposed.alt || proposed.scene).trim() }
    : await untilSubmitted({
        chat: createChat({ model: models.small, effort: 'low', system: prompts.coverInstructions(direction), tools: [prompts.coverTool()] }),
        content: direction ? `The scene: ${direction}` : `Title: ${snap.title}\nDescription: ${snap.description}\n\nThe post:\n${snap.body.slice(0, 6000)}`,
        submit: 'submit_cover',
        mustSubmit: true,
      });
  if (!reply) throw new Error('The cover scene was never submitted');
  const cover_idea = direction || reply.cover_idea;
  const { cover_alt } = reply;
  const image = await generateCover({
    siteDir,
    title: snap.title,
    idea: cover_idea,
    color: categoryColour(snap.category),
    style: choice.coverStyle,
    houseStyle: !(direction && choice.overrideStyle),
  });
  await stage('saving', 'Saving');
  await putObject(`posts/${job.postId}/${COVER_FILE}`, image, 'image/webp');
  const { version, beforeId } = await save({ cover: COVER_FILE, coverAlt: cover_alt }, { before: 'Before the new cover', after: 'New cover', kind: 'generated' });
  await writeNotes({ outcome: 'cover', coverIdea: cover_idea });
  result('cover', {});
  return { status: 'done', stage: 'done', outcome: 'cover', version, beforeId };
}

try {
  // Cancelled before the run got going
  if (job.status === 'cancelled') process.exit(0);
  await reportStage(job, 'starting', { runId: process.env.RUN_ID });
  const run = { generate, revise, cover: newCover }[job.kind];
  if (!run) throw new Error(`Unknown job kind "${job.kind}"`);
  const outcome = await run();
  removePost();
  const cost = (await getJson(`ai/${job.postId}/${job.id}.json`))?.cost ?? null;
  await finishJob(job, { ...outcome, cost, usage: { requests: usage.requests, inputTokens: usage.inputTokens, cachedTokens: usage.cachedTokens, outputTokens: usage.outputTokens, webSearches: usage.webSearches, images: usage.images } });
} catch (error) {
  removePost();
  await failJob(error);
  process.exitCode = 1;
}
