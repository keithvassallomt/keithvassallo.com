// The AI jobs (docs/blog-admin-plan.md, stage 5): generating, revising and new covers. The API
// records a job and starts blog-ai.yml in the private repository, which runs
// scripts/blog-admin/ai-job.mjs with Keith's private material and reports back on the job.
// Generating an empty post takes Keith's next idea first. The pitches a run didn't write stay
// on the post as cards, and pitchAction is what Keith does with one: has it written instead,
// keeps it for later, or asks for a fresh batch. A post from before the cards, whose run
// stopped to ask him for his angle, still carries on from here once he answers (stage 9).
// Also: which models to offer (from models.dev), the AI settings, and what the runs cost.
import { randomUUID } from 'node:crypto';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { COVER_STYLES, DEFAULT_COVER_STYLE } from '../../../../src/lib/cover-styles.mjs';
import { changedNotes } from '../../../../src/lib/notes-changes.mjs';
import { ideaNotes } from '../../../../src/lib/private-notes.mjs';
import { GitHubError, cancelRun, dispatch } from './github.mjs';
import { keepForLater, recordPick, takeIdea } from './notes.mjs';
import { allPosts, editable, writeFields } from './posts.mjs';
import { AI_KINDS, BUCKET, HttpError, TABLE, busy, db, loadPost, now, s3, setting, update } from './store.mjs';

const { PRIVATE_REPO } = process.env;
const AI_WORKFLOW = 'blog-ai.yml';
// Under DynamoDB's 400 KB an item, with room for the key and attribute names
const JOB_LIMIT = 380_000;
const TIERS = ['luna', 'terra', 'sol', 'astra'];
// Anthropic's models, cheapest first. The job runs any model whose name starts "claude-" on
// Anthropic's API and everything else on OpenAI's (scripts/blog-draft/llm.mjs)
const CLAUDE_TIERS = ['haiku', 'sonnet', 'opus'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** A model a run may be asked to write with: one of OpenAI's or one of Anthropic's. */
export const MODEL_NAME = /^(gpt|claude)-[\w.-]+$/;
export const IMAGE_MODELS = ['gpt-image-2.5-flare', 'gpt-image-2'];

export const AI_DEFAULTS = {
  defaultModel: 'gpt-6.1-sol',
  effort: 'high',
  imageModel: 'gpt-image-2.5-flare',
  // The look of a drawn cover (src/lib/cover-styles.mjs)
  coverStyle: DEFAULT_COVER_STYLE,
  generations: ['gpt-6', 'gpt-5.6'],
  cap: null,
  webSearchRate: null,
  imageRate: null,
};

// A first run's tokens, from the post this admin's predecessor drafted (PR #2), for estimates
// until there are runs of its own
const TYPICAL = { generate: { input: 567_000, cached: 186_000, output: 20_000 }, revise: { input: 201_000, cached: 98_000, output: 7_000 }, cover: { input: 8_000, cached: 0, output: 1_000 } };

export async function aiSettings() {
  return { ...AI_DEFAULTS, ...((await setting('ai')) ?? {}) };
}

// ---- models ----------------------------------------------------------------------------

let catalogue = null;

async function modelsDev() {
  if (catalogue && Date.now() - catalogue.at < 60 * 60 * 1000) return catalogue.data;
  const response = await fetch('https://models.dev/api.json');
  if (!response.ok) throw new HttpError(502, `models.dev didn't answer (${response.status})`);
  catalogue = { data: await response.json(), at: Date.now() };
  return catalogue.data;
}

const generationOf = (id, generations) => generations.find((generation) => id === generation || id.startsWith(`${generation}.`) || id.startsWith(`${generation}-`)) ?? null;
const versionOf = (id) => (id.match(/^gpt-([\d.]+)/)?.[1] ?? '0').split('.').map(Number);
const newer = (a, b) => {
  const [x, y] = [versionOf(a), versionOf(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

function estimate(cost, tokens) {
  if (!cost) return null;
  return ((tokens.input - tokens.cached) * cost.input + tokens.cached * (cost.cache_read ?? cost.input) + tokens.output * cost.output) / 1e6;
}

/** Anthropic's models on models.dev that reason and call tools and aren't deprecated: the newest Haiku, Sonnet and Opus. */
function claudeModels(data) {
  const versionOf = (id) => id.match(/^claude-[a-z]+-([\d-]+)$/)[1].split('-').map(Number);
  const newerClaude = (a, b) => {
    const [x, y] = [versionOf(a), versionOf(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
    return false;
  };
  const picked = new Map();
  for (const model of Object.values(data.anthropic?.models ?? {})) {
    // Dated snapshots and "latest" aliases are left out: the plain name is the one to run
    const tier = model.id.match(/^claude-(haiku|sonnet|opus)-\d{1,2}(-\d{1,2})?$/)?.[1];
    if (!tier || !model.reasoning || !model.tool_call || model.status === 'deprecated') continue;
    const best = picked.get(tier);
    if (!best || newerClaude(model.id, best.id)) picked.set(tier, { ...model, generation: 'claude', tier });
  }
  return CLAUDE_TIERS.map((tier) => picked.get(tier)).filter(Boolean);
}

/**
 * OpenAI's models on models.dev that reason, call tools and return structured output, aren't
 * deprecated and aren't pro, mini, nano, codex or preview variants: the newest of each tier in
 * each generation the settings allow. Then Anthropic's newest Haiku, Sonnet and Opus. Plus any
 * newer OpenAI generation, so Settings can offer it.
 */
export async function listModels() {
  const settings = await aiSettings();
  const data = await modelsDev();
  const usable = Object.values(data.openai?.models ?? {}).filter(
    (model) =>
      model.reasoning &&
      model.tool_call &&
      model.structured_output &&
      model.status !== 'deprecated' &&
      (model.modalities?.output ?? []).includes('text') &&
      /^gpt-\d+(\.\d+)?(-(luna|terra|sol|astra))?$/.test(model.id),
  );
  const tierOf = (model) => model.id.match(/-(luna|terra|sol|astra)$/)?.[1] ?? model.family?.replace(/^gpt-/, '');
  const picked = new Map();
  for (const model of usable) {
    const generation = generationOf(model.id, settings.generations);
    const tier = tierOf(model);
    if (!generation || !TIERS.includes(tier)) continue;
    const key = `${generation}/${tier}`;
    const best = picked.get(key);
    // Newest wins; between equals, the name that says its tier (gpt-5.6-sol over gpt-5.6)
    const better = !best || newer(model.id, best.id) || (!newer(best.id, model.id) && /-(luna|terra|sol|astra)$/.test(model.id) && !/-(luna|terra|sol|astra)$/.test(best.id));
    if (better) picked.set(key, { ...model, generation, tier });
  }
  const typical = await typicalTokens();
  const models = [
    ...[...picked.values()].sort((a, b) => settings.generations.indexOf(a.generation) - settings.generations.indexOf(b.generation) || TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier)),
    ...claudeModels(data),
  ].map((model) => ({
      id: model.id,
      name: model.name,
      tier: model.tier,
      generation: model.generation,
      released: model.release_date,
      cost: model.cost ? { input: model.cost.input, cached: model.cost.cache_read ?? model.cost.input, output: model.cost.output } : null,
      estimate: Object.fromEntries(Object.entries(typical).map(([kind, tokens]) => [kind, estimate(model.cost, tokens)])),
      efforts: model.reasoning_options?.find((option) => option.type === 'effort')?.values ?? EFFORTS,
  }));
  const allowedNewest = settings.generations.reduce((best, generation) => (newer(`${generation}`, best) ? generation : best), 'gpt-0');
  const unlisted = [...new Set(usable.map((model) => model.id.match(/^(gpt-\d+(?:\.\d+)?)/)[1]))].filter(
    (generation) => !generationOf(generation, settings.generations) && newer(generation, allowedNewest),
  );
  return { models, newerGenerations: unlisted.sort((a, b) => (newer(a, b) ? -1 : 1)), imageModels: IMAGE_MODELS, settings };
}

/** Average tokens of past runs by kind, falling back to typical figures. */
async function typicalTokens() {
  const jobs = await recentJobs(90);
  const result = { ...TYPICAL };
  for (const kind of Object.keys(TYPICAL)) {
    const runs = jobs.filter((job) => job.kind === kind && job.status === 'done' && job.usage?.inputTokens);
    if (!runs.length) continue;
    const mean = (key) => Math.round(runs.reduce((sum, job) => sum + job.usage[key], 0) / runs.length);
    result[kind] = { input: mean('inputTokens'), cached: mean('cachedTokens'), output: mean('outputTokens') };
  }
  return result;
}

// ---- settings and spend -----------------------------------------------------------------

export async function saveAiSettings(input = {}) {
  const current = await aiSettings();
  const next = { ...current };
  if (input.defaultModel !== undefined) {
    if (typeof input.defaultModel !== 'string' || !MODEL_NAME.test(input.defaultModel)) throw new HttpError(400, 'That isn’t a model name');
    next.defaultModel = input.defaultModel;
  }
  if (input.effort !== undefined) {
    if (!EFFORTS.includes(input.effort)) throw new HttpError(400, `Reasoning effort is one of ${EFFORTS.join(', ')}`);
    next.effort = input.effort;
  }
  if (input.imageModel !== undefined) {
    if (!IMAGE_MODELS.includes(input.imageModel)) throw new HttpError(400, `The image model is one of ${IMAGE_MODELS.join(', ')}`);
    next.imageModel = input.imageModel;
  }
  if (input.coverStyle !== undefined) {
    if (!Object.hasOwn(COVER_STYLES, input.coverStyle)) throw new HttpError(400, `The cover style is one of ${Object.keys(COVER_STYLES).join(', ')}`);
    next.coverStyle = input.coverStyle;
  }
  if (input.generations !== undefined) {
    const ok = Array.isArray(input.generations) && input.generations.length && input.generations.every((value) => /^gpt-\d+(\.\d+)?$/.test(value));
    if (!ok) throw new HttpError(400, 'Generations look like gpt-6 or gpt-5.6');
    next.generations = [...new Set(input.generations)];
  }
  for (const key of ['cap', 'webSearchRate', 'imageRate']) {
    if (input[key] === undefined) continue;
    if (input[key] !== null && !(typeof input[key] === 'number' && input[key] >= 0)) throw new HttpError(400, `"${key}" must be a number of dollars, or empty`);
    next[key] = input[key];
  }
  await db.send(new PutCommand({ TableName: TABLE, Item: { pk: 'SETTING', sk: 'ai', value: next } }));
  return { settings: next };
}

async function recentJobs(days) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const jobs = [];
  let start;
  do {
    const page = await db.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'pk = :pk',
        FilterExpression: '#created >= :since',
        ExpressionAttributeValues: { ':pk': 'JOB', ':since': since },
        ProjectionExpression: '#id, #kind, #post, #status, #created, #usage, #cost, #params.#model, #dry',
        ExpressionAttributeNames: {
          '#id': 'id', '#kind': 'kind', '#post': 'postId', '#status': 'status', '#created': 'created',
          '#usage': 'usage', '#cost': 'cost', '#params': 'params', '#model': 'model', '#dry': 'dryRun',
        },
        ExclusiveStartKey: start,
      }),
    );
    jobs.push(...(page.Items ?? []));
    start = page.LastEvaluatedKey;
  } while (start);
  return jobs;
}

const ukMonth = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit' }).format(date);

/** The AI runs in a month (YYYY-MM, the current one by default), with what each cost. */
export async function spend({ month } = {}) {
  const which = month && /^\d{4}-\d{2}$/.test(month) ? month : ukMonth();
  const jobs = (await recentJobs(400)).filter((job) => AI_KINDS.has(job.kind) && ukMonth(new Date(job.created)) === which);
  const posts = new Map((await allPosts(['id', 'title'])).map((post) => [post.id, post.title]));
  const runs = jobs
    .sort((a, b) => b.created.localeCompare(a.created))
    .map((job) => ({ ...job, model: job.params?.model ?? null, params: undefined, title: posts.get(job.postId) ?? null }));
  const total = runs.reduce((sum, job) => sum + (job.cost?.total ?? 0), 0);
  const settings = await aiSettings();
  return { month: which, runs, total: Math.round(total * 100) / 100, cap: settings.cap };
}

async function underCap() {
  const { cap } = await aiSettings();
  if (cap === null || cap === undefined) return;
  const { total } = await spend();
  if (total >= cap) throw new HttpError(402, `This month's AI runs have cost $${total.toFixed(2)}, which has reached your $${cap} cap. Raise it in Settings to run more.`);
}

// ---- jobs ------------------------------------------------------------------------------

async function choices(input, settings) {
  const model = input.model ?? settings.defaultModel;
  if (typeof model !== 'string' || !MODEL_NAME.test(model)) throw new HttpError(400, 'Choose a model');
  const effort = input.effort ?? settings.effort;
  if (!EFFORTS.includes(effort)) throw new HttpError(400, `Reasoning effort is one of ${EFFORTS.join(', ')}`);
  const imageModel = input.imageModel ?? settings.imageModel;
  if (!IMAGE_MODELS.includes(imageModel)) throw new HttpError(400, `The image model is one of ${IMAGE_MODELS.join(', ')}`);
  const coverStyle = Object.hasOwn(COVER_STYLES, settings.coverStyle) ? settings.coverStyle : DEFAULT_COVER_STYLE;
  return { model, effort, imageModel, coverStyle };
}

/** What every generate run is told: the models, where it came from and the blog's mix. */
async function generateParams(input, settings) {
  const { takesPerOwn } = (await setting('weekly')) ?? {};
  return { ...(await choices(input, settings)), source: input.source === 'weekly' ? 'weekly' : 'on request', ...(Number.isInteger(takesPerOwn) ? { takesPerOwn } : {}) };
}

/** Whether a job could start on this post now; throws the reason it can't. */
async function preflight(post) {
  if (post.status === 'bin') throw new HttpError(409, 'This post is in the bin. Restore it first.');
  if (busy(post)) throw new HttpError(409, 'Something is already happening to this post. Wait for it to finish.');
  await underCap();
}

/** Records an AI job and starts the private repository's workflow. */
export async function startAiJob(kind, post, params) {
  await preflight(post);
  // The research stage avoids the topics and slugs of the admin's other drafts
  const others = (await allPosts(['id', 'title', 'slug', 'liveSlug', 'repoSlug', 'status'])).filter((other) => other.id !== post.id && other.status !== 'bin');
  const job = {
    id: randomUUID(),
    kind,
    postId: post.id,
    status: 'queued',
    stage: 'queued',
    created: now(),
    updated: now(),
    params: {
      ...params,
      takenSlugs: [...new Set(others.flatMap((other) => [other.slug, other.liveSlug, other.repoSlug]).filter(Boolean))],
      drafts: others.filter((other) => !other.liveSlug && other.title).map((other) => ({ title: other.title, slug: other.slug || null })),
    },
    snapshot: { ...editable(post), version: post.version },
  };
  // Keith's words go to the run whole, so the one limit is DynamoDB's 400 KB an item, which
  // has to hold the whole post as well as what he wrote for this run
  const size = Buffer.byteLength(JSON.stringify(job));
  if (size > JOB_LIMIT) {
    const count = (value) => value.toLocaleString('en-GB');
    throw new HttpError(413, `This run is too big to send: the post and what you wrote for the AI come to about ${count(size)} characters, and a run holds ${count(JOB_LIMIT)}. Nothing was sent, so shorten your notes or comments and try again.`);
  }
  await db.send(new PutCommand({ TableName: TABLE, Item: { pk: 'JOB', sk: job.id, ...job } }));
  const state = { id: job.id, kind, status: 'queued', stage: 'queued', at: job.created };
  await update({ pk: 'POST', sk: post.id }, { job: state });
  try {
    await dispatch(PRIVATE_REPO, AI_WORKFLOW, { job: job.id });
  } catch (error) {
    const message = error instanceof GitHubError ? error.message : 'GitHub didn’t start the AI job.';
    await update({ pk: 'JOB', sk: job.id }, { status: 'failed', error: message, updated: now() });
    await update({ pk: 'POST', sk: post.id }, { job: { ...state, status: 'failed' } });
    if (!(error instanceof GitHubError)) console.error(error);
    throw new HttpError(503, message);
  }
  return { job: state };
}

/**
 * Generates the post. An empty one takes the idea at the top of Keith's queue first, unless
 * `idea` is false: it goes in as the post's notes, and leaves the queue. With `answers`, it's
 * Keith answering a run that stopped to ask him.
 */
export async function generatePost(id, input = {}) {
  const settings = await aiSettings();
  const params = await generateParams(input, settings);
  let post = await loadPost(id);
  if (input.answers) return answerAsk(post, input.answers, params);
  if (!post.notes.trim() && !post.body.trim() && input.idea !== false) {
    // Checked before the idea leaves the queue, so a run that can't start doesn't take it
    await preflight(post);
    const idea = await takeIdea();
    if (idea) {
      // Named after the idea until the AI writes a title, so the posts list shows what it is
      const fields = { notes: ideaNotes(idea), title: post.title.trim() || idea.title };
      const version = await writeFields(id, fields, post.version, { updated: now() });
      post = { ...post, ...fields, version };
    }
  }
  return startAiJob('generate', post, params);
}

const answer = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Keith's answers to a run that stopped to ask him, added to the post's notes in his words, then
 * the writing, which reuses that run's research. With `choose`, the AI picks the angle itself
 * and asks on the draft whether it got his view right.
 */
async function answerAsk(post, answers, params) {
  const { ask } = post;
  if (!ask) throw new HttpError(409, 'This post isn’t waiting for your answers any more.');
  const choose = answers.choose === true;
  const lines = [];
  if (!choose) {
    const own = answer(answers.own);
    const angle = Number.isInteger(answers.angle) ? ask.angles?.[answers.angle] : null;
    if (!own && !angle) throw new HttpError(400, 'Pick an angle, or write your own.');
    lines.push(own ? `My angle: ${own}` : `My angle: ${angle.title}. ${angle.summary}`);
  }
  for (const question of ask.questions ?? []) {
    const reply = answer(answers.replies?.[question.id]);
    if (reply) lines.push(`${question.text}\n${reply}`);
  }
  const notes = [post.notes.trim(), ...lines].filter(Boolean).join('\n\n');
  // The job reads the notes from its snapshot, so they're saved to the post only once it has
  // started: answering again after a failed start doesn't add them twice
  const result = await startAiJob('generate', { ...post, notes }, { ...params, resumeFrom: ask.job, aiChooses: choose });
  try {
    await writeFields(post.id, { notes }, post.version, { updated: now() });
  } catch (error) {
    console.error('The answers started the run but did not save to the notes', error);
  }
  await update({ pk: 'POST', sk: post.id }, {}, { remove: ['ask'] });
  return result;
}

// ---- the cards beside a draft ----------------------------------------------------------

const quoted = (card) => `"${card.title}" (${card.form}${card.from_commits ? ', from his commits' : ''})`;

/** A card as an idea in Keith's queue: its title, then what the pitch said. */
const cardIdea = (card) => ({
  title: card.title.slice(0, 200),
  details: [card.take, card.why_care, card.opening_line ? `Opening line: ${card.opening_line}` : '', card.source ? `Source: ${card.source}` : ''].filter(Boolean).join('\n\n'),
});

const angleLine = (card) => `My angle: ${card.title}. ${card.take}`;

/**
 * What Keith does with a card beside a draft (the pitches a run didn't write, or the other
 * angles his own topic could have taken). `action` is:
 *   write  the card with this `id` is written instead of the draft, which stays in History
 *   later  it joins his ideas, for another week
 *   fresh  the pitches are replaced by a new batch, and the draft is left alone
 * Each is noted for the ideas desk, which learns from it which pitches he goes for.
 */
export async function pitchAction(id, input = {}) {
  const post = await loadPost(id);
  const cards = post.pitches ?? [];
  const settings = await aiSettings();

  if (input.action === 'fresh') {
    if (cards.some((card) => card.kind === 'angle')) throw new HttpError(409, 'These are angles on your own topic, so there is no fresh batch to ask for. Change the brief and generate again.');
    const result = await startAiJob('generate', post, { ...(await generateParams(input, settings)), pitchOnly: true });
    const passed = cards.filter((card) => card.state === 'open');
    if (passed.length) await recordPick(`Asked for a fresh batch. None of these was what he wanted: ${passed.map(quoted).join('; ')}.`);
    return result;
  }

  const card = cards.find((item) => item.id === input.id);
  if (!card) throw new HttpError(409, 'That pitch has gone since the page loaded. Reload to see the ones there now.');
  const written = cards.find((item) => item.state === 'written');

  if (input.action === 'later') {
    if (card.state !== 'open') throw new HttpError(409, card.state === 'later' ? 'That one is already in your ideas.' : 'That one is the draft.');
    const ideaId = await keepForLater(cardIdea(card));
    const pitches = cards.map((item) => (item.id === card.id ? { ...item, state: 'later', ideaId } : item));
    await update({ pk: 'POST', sk: id }, { pitches });
    if (card.kind === 'pitch') await recordPick(`Saved for later: ${quoted(card)}.`);
    return { pitches };
  }

  if (input.action === 'write') {
    if (card.state === 'written') throw new HttpError(409, 'The draft is already this one.');
    const params = { ...(await generateParams(input, settings)), card: card.id };
    let result;
    if (card.kind === 'angle') {
      // His topic again, with this angle in place of the one the draft took
      const others = new Set(cards.filter((item) => item.kind === 'angle').map(angleLine));
      const notes = [...post.notes.split(/\n{2,}/).map((part) => part.trim()).filter((part) => part && !others.has(part)), angleLine(card)].join('\n\n');
      result = await startAiJob('generate', { ...post, notes }, { ...params, ...(post.pitchesJob ? { resumeFrom: post.pitchesJob } : {}) });
      try {
        await writeFields(post.id, { notes }, post.version, { updated: now() });
      } catch (error) {
        console.error('The angle started the run but did not save to the notes', error);
      }
    } else {
      result = await startAiJob('generate', post, params);
      await recordPick(`Had it written instead of ${written ? `the job's pick, ${quoted(written)}` : 'the draft'}: ${quoted(card)}.`);
    }
    // One he had kept for later is being written now, so it leaves his ideas
    if (card.ideaId) {
      try {
        await takeIdea(card.ideaId);
      } catch (error) {
        console.error('The idea stayed in the queue', error);
      }
    }
    return result;
  }
  throw new HttpError(400, 'Choose what to do with the pitch: write, later or fresh.');
}

export async function revisePost(id, input = {}) {
  const post = await loadPost(id);
  if (!post.body.trim()) throw new HttpError(409, 'There is nothing to revise yet. Generate the post, or write some of it, first.');
  const highlights = Array.isArray(input.highlights) ? input.highlights : [];
  const clean = highlights
    .filter((item) => typeof item?.quote === 'string' && typeof item?.note === 'string' && item.note.trim())
    .map((item) => ({ quote: item.quote, note: item.note }));
  const request = typeof input.request === 'string' ? input.request : '';
  // Answers to the draft's questions, or ones Keith left out, are on the post itself
  const answered = (post.questions ?? []).some((question) => question.answer.trim() || question.left);
  const notes = changedNotes(await notesSeen(post), post.notes);
  // A rewrite needs nothing new from him: the brief is enough to start again from
  if (input.scope !== 'rewrite' && !clean.length && !request.trim() && !answered && !notes.length) {
    throw new HttpError(400, 'Say what should change, add a note on a passage, answer a question or change the brief, so the AI knows what to do.');
  }
  const settings = await aiSettings();
  // A touch-up changes what he asked for. A rewrite starts again from his brief
  const scope = input.scope === 'rewrite' ? 'rewrite' : 'touchup';
  return startAiJob('revise', post, { ...(await choices(input, settings)), highlights: clean, request, notes, scope, learn: input.learn !== false });
}

/**
 * The post's notes for the AI as the last Generate or Revise read them. A post drafted before
 * those were kept falls back to the run that generated it, since revisions didn't read them then.
 */
async function notesSeen(post) {
  if (typeof post.notesSeen === 'string') return post.notesSeen;
  if (!post.ai?.brief) return '';
  const { Item } = await db.send(new GetCommand({ TableName: TABLE, Key: { pk: 'JOB', sk: post.ai.brief } }));
  return Item?.snapshot?.notes ?? '';
}

export async function coverPost(id, input = {}) {
  const post = await loadPost(id);
  if (!post.title.trim()) throw new HttpError(409, 'Give the post a title first, so the cover has something to go on.');
  const settings = await aiSettings();
  const instruction = typeof input.instruction === 'string' ? input.instruction : '';
  // Only a direction can stand in for the house style
  const overrideStyle = input.overrideStyle === true && !!instruction.trim();
  // One of the scenes the writer proposed with the draft, by its place in the list
  const scene = !instruction.trim() && Number.isInteger(input.scene) ? ((post.coverScenes ?? [])[input.scene] ?? null) : null;
  if (Number.isInteger(input.scene) && !instruction.trim() && !scene) throw new HttpError(409, 'That scene has gone since the page loaded.');
  return startAiJob('cover', post, { ...(await choices(input, settings)), instruction, overrideStyle, ...(scene ? { scene } : {}) });
}

export async function cancelJob(id) {
  const { Item: job } = await db.send(new GetCommand({ TableName: TABLE, Key: { pk: 'JOB', sk: id } }));
  if (!job) throw new HttpError(404, 'There is no such job');
  if (!AI_KINDS.has(job.kind)) throw new HttpError(409, 'Only AI runs can be cancelled. A publish finishes once it has started.');
  if (!['queued', 'running'].includes(job.status)) return { status: job.status };
  if (job.runId) {
    await cancelRun(PRIVATE_REPO, job.runId);
  }
  // The run marks itself cancelled when it stops; one that hasn't started is marked here
  await update({ pk: 'JOB', sk: id }, { status: 'cancelled', updated: now() });
  await update({ pk: 'POST', sk: job.postId }, { job: { id, kind: job.kind, status: 'cancelled', stage: job.stage, at: now() } });
  return { status: 'cancelled' };
}

// ---- notes -----------------------------------------------------------------------------

async function notesFile(postId, jobId) {
  if (!jobId) return null;
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: `ai/${postId}/${jobId}.json` }));
    return JSON.parse(await object.Body.transformToString());
  } catch (error) {
    if (error.name === 'NoSuchKey') return null;
    throw error;
  }
}

/** What the AI said about the post: its latest run, and the brief from the run that generated it. */
export async function aiNotes(id) {
  const post = await loadPost(id);
  const [latest, briefRun] = await Promise.all([notesFile(id, post.ai?.latest?.job), notesFile(id, post.ai?.brief)]);
  return { latest, brief: briefRun?.brief ?? null, briefRun: briefRun ? { job: briefRun.job, kind: briefRun.kind, at: briefRun.at, model: briefRun.model, models: briefRun.models, cost: briefRun.cost, usage: briefRun.usage, summaries: briefRun.summaries, notesForKeith: briefRun.notesForKeith, problems: briefRun.problems, writingNotes: briefRun.writingNotes, attempts: briefRun.attempts, titleAlternatives: briefRun.titleAlternatives, reviews: briefRun.reviews, punchedUp: briefRun.punchedUp, factCheck: briefRun.factCheck } : null };
}
