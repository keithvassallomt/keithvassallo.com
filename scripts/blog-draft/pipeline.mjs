// How a post gets generated, stage by stage. The admin's job (scripts/blog-admin/ai-job.mjs)
// and the dry run (scripts/blog-draft/try.mjs) both run this, so what is tried locally is
// what runs for real:
//
//   pitching     only when Keith gave no topic: a cheap model pitches eight posts, best first,
//                from a digest of his recent commits and a look at the week's tech news. Code,
//                not the model, then picks which gets written, so the blog keeps its mix.
//   researching  a short fact sheet for the writer, or the files that describe the app
//   drafting     one pass, in Keith's voice from the first word, repaired until it passes the checks
//   reviewing    the bus test: a different model reads it as a bored tech person would
//   punching     below the bar, the writer gets the reader's notes and one go at fixing it
//   factchecking facts only: a wrong one is corrected in place, a doubtful one is flagged for Keith
//
// A revision is one stage, on the same writer: the post, Keith's feedback and the same checks.

import { MAX_WORDS } from '../../src/lib/post-checks.mjs';
import { buildSite, checkPost, checkSlug, formRules, shingles } from './checks.mjs';
import { prepareImages } from './images.mjs';
import { createChat, untilSubmitted } from './llm.mjs';
import * as prompts from './prompts.mjs';
import { trace } from './tally.mjs';
import { writeUntilClean } from './writer.mjs';

const MAX_TOOL_CALLS = 24;
// A run that carries on after Keith answered already has most of its research
const RESUMED_TOOL_CALLS = 12;
const PITCH_SEARCHES = 8;
const RESEARCH_SEARCHES = 10;
const CHECK_SEARCHES = 8;
// How far back the digest of Keith's commits and releases goes
const ACTIVITY_DAYS = 28;
// The blog's mix: this many posts that aren't about Keith's own work for each one that is
const TAKES_PER_COMMIT_POST = 2;
const SOURCE_FILES = 4;
// How far past its kind's word range a revision may run, since Keith may have asked for more
const REVISION_SLACK = 400;

/** The most words a revision of a post may run to: its own limit where Keith's points set one, otherwise its kind's range and some slack. */
export function revisionLimit({ form = null, maxWords = 0 } = {}) {
  if (maxWords > MAX_WORDS) return maxWords;
  const kind = prompts.FORMS[form];
  return kind ? Math.min(kind.words[1] + REVISION_SLACK, MAX_WORDS) : MAX_WORDS;
}

const DASH = /[\u2013\u2014]/;
const clean = (result) => !result.problems.length && !result.leaks.length;
const total = (review) => prompts.REVIEW_SCORES.reduce((sum, key) => sum + (review.scores?.[key] ?? 0), 0);

const postPublicText = (post) =>
  [post.title, post.description, post.cover_alt, ...Object.values(post.share), post.body, ...(post.title_alternatives ?? []), ...(post.notes_for_keith ?? []), ...(post.questions_for_keith ?? []), ...(post.changes ?? [])].join('\n');

function daysBefore(iso, days) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

// ---- the mix ---------------------------------------------------------------------------

/** What is wrong with a set of pitches, for the ideas desk to fix, or null. */
export function pitchProblems(pitches, { commitPitches = prompts.COMMIT_PITCHES } = {}) {
  const wrong = [];
  if (pitches.length !== prompts.PITCHES) wrong.push(`You submitted ${pitches.length} pitches. Submit exactly ${prompts.PITCHES}.`);
  const fromCommits = pitches.filter((pitch) => pitch.from_commits).length;
  if (fromCommits !== commitPitches) {
    wrong.push(`${fromCommits} of your pitches are from recent_work. Exactly ${commitPitches} must be, and the other ${prompts.PITCHES - commitPitches} must come from the web.`);
  }
  const long = pitches.filter((pitch) => pitch.title.length > 70).map((pitch) => `"${pitch.title}"`);
  if (long.length) wrong.push(`These titles are over 70 characters: ${long.join(', ')}.`);
  if (pitches.some((pitch) => DASH.test(`${pitch.title} ${pitch.take} ${pitch.opening_line}`))) wrong.push('There is an em or en dash in a title, take or opening line. Use a comma, a colon or a new sentence.');
  return wrong.length ? `${wrong.join(' ')} Keep your best pitches, fix or replace the rest, and call submit_pitches again with all ${prompts.PITCHES}, best first.` : null;
}

/**
 * The posts the AI chose and wrote before, newest first, from the briefs kept in the private
 * repository. Only a brief that records where its pitch came from counts, so posts from
 * before the pitches, and posts Keith asked for, don't.
 */
export function pitchHistory(briefs) {
  return [...briefs]
    .reverse()
    .map((doc) => ({ outcome: /^- Outcome: (\w+)/m.exec(doc.text)?.[1], fromCommits: /^- From commits: (yes|no)\b/m.exec(doc.text)?.[1] }))
    .filter((brief) => brief.outcome === 'draft' && brief.fromCommits)
    .map((brief) => ({ fromCommits: brief.fromCommits === 'yes' }));
}

/** The pitches of the last few runs, so the ideas desk doesn't make them again. */
export function earlierPitches(briefs, runs = 6) {
  return briefs.slice(-runs).flatMap((doc) => {
    const date = /^- Date: (\S+)/m.exec(doc.text)?.[1] ?? doc.name.slice(0, 10);
    const listed = /^## Pitches\n([\s\S]*?)(?=^## )/m.exec(`${doc.text}\n## `)?.[1] ?? '';
    return [...listed.matchAll(/^\d+\. (.+)$/gm)].map((match) => `- ${date}: ${match[1]}`);
  });
}

/**
 * Which pitch gets written: the best-ranked one the mix allows. Never two posts about Keith's
 * own work running, and one of those is due once the last few weren't. Left to its ranking
 * alone, a model handed a digest of commits picks a commit most weeks.
 * @returns {{ index: number, why: string }}
 */
export function pickPitch(pitches, history) {
  const recent = history.slice(0, TAKES_PER_COMMIT_POST);
  const due = recent.length === TAKES_PER_COMMIT_POST && recent.every((post) => !post.fromCommits);
  const want = !history.length ? null : history[0].fromCommits ? false : due;
  const found = want === null ? 0 : pitches.findIndex((pitch) => !!pitch.from_commits === want);
  const index = Math.max(found, 0);
  const rank = index === 0 ? 'the pitch ranked first' : `ranked ${index + 1} of ${pitches.length}`;
  if (want === null) return { index, why: 'It was ranked first, and no earlier pick is on record to balance it against.' };
  if (found === -1) return { index, why: `It was ranked first. The mix wanted a post ${want ? "from Keith's own work" : "that isn't about his own work"}, but no pitch was one.` };
  if (want) return { index, why: `The last ${TAKES_PER_COMMIT_POST} posts the AI chose weren't about Keith's own work, so this one is: ${rank}, and the best from his commits.` };
  if (history[0].fromCommits) return { index, why: `The last post the AI chose was about Keith's own work, so this one isn't: ${rank}, and the best from the web.` };
  return { index, why: `${rank[0].toUpperCase()}${rank.slice(1)}, and the best that isn't about Keith's own work. A post from his commits is due after ${TAKES_PER_COMMIT_POST} that aren't.` };
}

// ---- the fact check's corrections ------------------------------------------------------

const count = (text, part) => (part ? text.split(part).length - 1 : 0);

/**
 * Puts the fact check's corrections into the post: each replaces a passage that appears
 * exactly once in the body, or failing that in the description or the title. One that
 * can't be placed is returned for Keith to make by hand.
 */
export function applyCorrections(post, corrections) {
  const corrected = { ...post };
  const applied = [];
  const unplaced = [];
  for (const fix of corrections ?? []) {
    const field = ['body', 'description', 'title'].find((key) => count(corrected[key], fix.find) === 1);
    if (!field || !fix.replace?.trim() || fix.find === fix.replace) {
      unplaced.push(fix);
      continue;
    }
    corrected[field] = corrected[field].replace(fix.find, () => fix.replace);
    applied.push(fix);
  }
  return { post: corrected, applied, unplaced };
}

// ---- the pipeline ----------------------------------------------------------------------

/**
 * @param {object} context
 *   models, effort: the model for each stage (stageModels in llm.mjs) and the writer's effort.
 *   instructions, samples, notes, briefs: Keith's private material (loadPrivate).
 *   today, siteGuide, projects, categories, categoryIds, catalogue, site, siteDir: the site (loadSite).
 *   drafts: the admin's drafts waiting for Keith.
 *   github: createGitHubTools().
 *   stage(name, label): told each stage the run reaches, to report it.
 *   savePost(post), discardPost(): put a post where the build can check it, and take it away.
 *   useImages(images): told which screenshots were fetched, before the post is written.
 *   build: false to skip the site build (a dry run).
 */
export function createPipeline(context) {
  const { models, effort, instructions, samples, notes, briefs, today, siteGuide, projects, categories, categoryIds, catalogue, site, siteDir, drafts = [], github } = context;
  const { stage = async () => {}, savePost = () => {}, discardPost = () => {}, useImages = () => {}, build = true } = context;

  /** Moves the run on a stage: the models' reasoning is filed under its label from here. */
  async function enter(name, label) {
    trace.stage = label;
    await stage(name, label);
  }

  // Public material the checks let a post repeat, which grows as the run reads more
  const publicTexts = [siteGuide, projects];
  const privateShingles = shingles([...instructions, ...samples].map((doc) => doc.text));
  // The brief and the personality say what to look for. The lessons are about writing
  const deskDocs = instructions.filter((doc) => !/feedback/i.test(doc.name));

  async function runTool(name, args) {
    const output = await github.run(name, args);
    publicTexts.push(output);
    return output;
  }

  async function pitch() {
    await enter('pitching', 'Pitches');
    const activity = await github.recentActivity({ since: daysBefore(today.iso, ACTIVITY_DAYS) });
    publicTexts.push(activity);
    // With nothing of Keith's to pitch from, every pitch comes from the web
    const commitPitches = activity.trim() ? prompts.COMMIT_PITCHES : 0;
    console.log(`Pitching on ${models.pitch} (${activity.length} characters of recent work)`);
    let sentBack = false;
    const submitted = await untilSubmitted({
      chat: createChat({
        model: models.pitch,
        effort: 'high',
        system: prompts.pitchInstructions({ instructions: deskDocs, searches: PITCH_SEARCHES }),
        tools: [prompts.pitchTool()],
        webSearch: PITCH_SEARCHES,
      }),
      content: prompts.pitchInput({ today, catalogue, categories, drafts, activity, earlier: earlierPitches(briefs), notes }),
      submit: 'submit_pitches',
      // Sent back once if the mix is off, then taken as it comes
      accept(args) {
        if (sentBack) return null;
        sentBack = true;
        return pitchProblems(args.pitches ?? [], { commitPitches });
      },
    });
    if (!submitted?.pitches?.length) throw new Error('The ideas desk never submitted its pitches');
    return { pitches: submitted.pitches.slice(0, prompts.PITCHES), whyFirst: submitted.why_first ?? '' };
  }

  async function research({ topic, roughDraft, pitchText = null, mode, earlier = null }) {
    await enter('researching', 'Research');
    const maxToolCalls = mode.resumed ? RESUMED_TOOL_CALLS : MAX_TOOL_CALLS;
    console.log(`Researching on ${models.research}`);
    const found = await untilSubmitted({
      chat: createChat({
        model: models.research,
        effort: 'medium',
        system: prompts.researchInstructions({ instructions: deskDocs, maxToolCalls, ...mode }),
        tools: [...github.definitions, prompts.researchTool(categoryIds, prompts.researchDecisions(mode))],
        webSearch: RESEARCH_SEARCHES,
      }),
      content: prompts.researchInput({ today, catalogue, categories, notes, topic, roughDraft, pitch: pitchText, earlier }),
      submit: 'submit_research',
      run: runTool,
      maxToolCalls,
    });
    if (!found) throw new Error('The research stage never submitted its findings');
    return found;
  }

  /** The files the research named, read in full for the writer. */
  async function readSources(found) {
    const sources = [];
    for (const { repo, path } of (found.source_files ?? []).slice(0, SOURCE_FILES)) {
      const text = await runTool('read_file', { repo, path });
      // A failed read comes back as a JSON error, which is no use to the writer
      if (!/^\{"error":/.test(text)) sources.push({ name: `${repo}/${path}`, text });
    }
    return sources;
  }

  /** One reader's scores for a draft, or null if the reader never answered: the draft stands either way. */
  async function review({ post, found, topic, pitchText }) {
    try {
      return await untilSubmitted({
        chat: createChat({ model: models.judge, effort: 'medium', system: prompts.reviewInstructions({ instructions: deskDocs }), tools: [prompts.reviewTool()] }),
        content: prompts.reviewInput({ post, research: found, notes: topic, pitch: pitchText }),
        submit: 'submit_review',
        mustSubmit: true,
      });
    } catch (error) {
      console.error('The bus test failed:', error.message);
      return null;
    }
  }

  async function factCheck({ post, found, sources, topic }) {
    try {
      return await untilSubmitted({
        chat: createChat({
          model: models.check,
          effort: 'medium',
          system: prompts.factCheckInstructions({ searches: CHECK_SEARCHES }),
          tools: [prompts.factCheckTool()],
          webSearch: CHECK_SEARCHES,
        }),
        content: prompts.factCheckInput({ today, post, research: found, sources, notes: topic }),
        submit: 'submit_fact_check',
      });
    } catch (error) {
      console.error('The fact check failed:', error.message);
      return null;
    }
  }

  /** The record of the run the admin shows and later runs read (AiNotes.vue, briefMarkdown in ai-job.mjs). */
  function briefOf(found, pitched) {
    const picked = pitched ? pitched.pitches[pitched.index] : null;
    return {
      decision: found.decision,
      reason: pitched ? [pitched.why, pitched.whyFirst].filter(Boolean).join(' ') : "Keith's own topic.",
      chosen: {
        working_title: found.working_title,
        thesis: found.take,
        form: found.form,
        site_category: found.site_category,
        keiths_structure: found.keiths_structure,
        max_words: found.max_words,
        from_commits: picked ? !!picked.from_commits : null,
        repo: picked?.repo || null,
      },
      pitches: pitched ? pitched.pitches.map((item, index) => ({ ...item, picked: index === pitched.index })) : [],
      evidence: (found.facts ?? []).map(({ claim, source }) => ({ status: 'verified', claim, source })),
      source_files: found.source_files ?? [],
      images: found.images ?? [],
      questions_for_keith: found.questions_for_keith ?? [],
      ask: found.ask ?? null,
    };
  }

  /**
   * @param {{ topic: string, roughDraft: string, mode: { requested: boolean, canAsk: boolean, resumed: boolean, aiChooses: boolean }, earlier?: object | null }} run
   * @returns {Promise<object>} `outcome` is "ask" (the research needs Keith's angle first),
   *   "failed" (no usable draft: `reason` says why) or "draft", with the post, what the
   *   checks still say, the bus test, the fact check and notes for Keith.
   */
  async function generate({ topic, roughDraft, mode, earlier = null }) {
    let pitched = null;
    if (!mode.requested) {
      const { pitches, whyFirst } = await pitch();
      const choice = pickPitch(pitches, pitchHistory(briefs));
      pitched = { pitches, whyFirst: choice.index === 0 ? whyFirst : '', ...choice };
      console.log(`Pitches:\n${pitches.map((item, index) => `  ${index === choice.index ? '>' : ' '} ${index + 1}. ${item.title} (${item.form}${item.from_commits ? ', from commits' : ''})`).join('\n')}`);
      console.log(`Picked: ${choice.why}`);
    }
    const pitchText = pitched ? prompts.pitchAsTopic(pitched.pitches[pitched.index]) : null;

    const found = await research({ topic, roughDraft, pitchText, mode, earlier });
    const brief = briefOf(found, pitched);
    if (found.decision === 'ask' && found.ask?.angles?.length) return { outcome: 'ask', brief };

    console.log(`Researched: ${found.working_title} (${found.form}, ${found.facts?.length ?? 0} facts, ${found.source_files?.length ?? 0} files, ${found.images?.length ?? 0} images)`);
    const sources = await readSources(found);
    const fetched = await prepareImages(found.images ?? [], github);
    useImages(fetched.images);

    await enter('drafting', 'Writing');
    console.log(`Writing on ${models.write}`);
    const limit = prompts.wordLimit(found);
    const rules = formRules({
      form: found.form,
      limit,
      structured: !!found.keiths_structure,
      // Keith's own notes or rough draft showing code means the post may
      codeAllowed: /^\s*(`{3,}|~{3,})/m.test(`${topic}\n${roughDraft}`),
      images: fetched.images.length,
    });
    const chat = createChat({ model: models.write, effort, system: prompts.writerInstructions({ instructions, siteGuide }) });
    const loop = {
      chat,
      check: (post) => [...checkPost(post, site, rules.options), ...rules.problems(post)],
      publicText: postPublicText,
      privateShingles,
      // Keith's own notes and rough draft can be repeated, of course, and so can the facts
      publicShingles: shingles([...publicTexts, roughDraft, topic, pitchText ?? '', ...(found.facts ?? []).map((fact) => fact.claim)]),
      save: savePost,
      discard: discardPost,
      siteDir,
      build,
    };
    const first = await writeUntilClean({
      ...loop,
      content: prompts.writingInput({ today, catalogue, categories, projects, samples, notes: topic, images: fetched.images, research: found, sources, roughDraft, pitch: pitchText }),
    });
    let attempts = first.attempts;
    const result = { brief, form: found.form, limit, imageNotes: fetched.notes, images: fetched.images, reviews: [], punchedUp: false, facts: null, notes: [] };

    if (!clean(first)) {
      const unreadable = !first.post.title.trim() || !first.post.body.trim();
      if (first.leaks.length || unreadable || checkSlug(first.post.slug, site)) {
        const reason = first.leaks.length
          ? `${first.leaks.length} passages still repeated the private material after ${attempts} attempts, so the draft was discarded.`
          : unreadable
            ? `The writer's reply couldn't be read as a post after ${attempts} attempts: ${first.problems[0] ?? 'it had no title or no body'}`
            : `The draft never had a usable slug: ${checkSlug(first.post.slug, site)}`;
        return { ...result, outcome: 'failed', reason, attempts, problems: first.problems };
      }
      // A draft that only fails style or build checks is kept, for Keith to fix by hand
      savePost(first.post);
      return { ...result, outcome: 'draft', post: first.post, problems: first.problems, attempts };
    }

    let post = first.post;
    await enter('reviewing', 'Bus test');
    const verdict = await review({ post, found, topic, pitchText });
    if (!verdict) result.notes.push("The bus test didn't finish, so nobody read this draft before you.");
    else result.reviews.push(verdict);

    if (verdict && prompts.needsPunchUp(verdict) && verdict.notes?.length) {
      await enter('punching', 'Punch-up');
      console.log(`Below the bar (${prompts.REVIEW_SCORES.map((key) => `${key} ${verdict.scores[key]}`).join(', ')}). Punching up.`);
      const second = await writeUntilClean({ ...loop, content: prompts.punchUpRequest(verdict) });
      attempts += second.attempts;
      const again = clean(second) ? await review({ post: second.post, found, topic, pitchText }) : null;
      // The rewrite stands unless it failed the checks or the reader liked it less
      if (clean(second) && (!again || total(again) >= total(verdict))) {
        post = second.post;
        result.punchedUp = true;
        if (again) result.reviews.push(again);
      } else {
        savePost(first.post);
        result.notes.push(clean(second) ? 'The punch-up scored lower with the reader than the first draft, so the first draft stands.' : "The punch-up couldn't pass the checks, so the first draft stands.");
      }
    }
    const last = result.reviews.at(-1);
    if (last?.better_title?.trim() && last.better_title.trim() !== post.title) result.notes.push(`The bus test's reader preferred this title: ${last.better_title.trim()}`);

    await enter('factchecking', 'Fact check');
    const checked = await factCheck({ post, found, sources, topic });
    if (!checked) {
      result.notes.push("The fact check didn't finish. Check the facts yourself before publishing.");
    } else {
      const fixed = applyCorrections(post, checked.corrections);
      let applied = fixed.applied;
      if (applied.length) {
        // A correction must leave the post passing everything it passed before
        const problems = loop.check(fixed.post);
        savePost(fixed.post);
        const failure = problems[0] ?? (build ? buildSite(siteDir) : null);
        if (failure) {
          savePost(post);
          applied = [];
          fixed.unplaced.push(...fixed.applied);
        } else {
          post = fixed.post;
        }
      }
      result.facts = { claims: checked.claims_checked ?? 0, applied, unplaced: fixed.unplaced, flags: checked.flags ?? [] };
      console.log(`Fact check: ${result.facts.claims} claims, ${applied.length} corrected, ${fixed.unplaced.length} to correct by hand, ${result.facts.flags.length} flagged`);
    }

    return { ...result, outcome: 'draft', post, problems: [], attempts };
  }

  /**
   * Rewrites a post from Keith's feedback, until it passes the checks and the build.
   * @param {object} run
   *   original: the post as it stands, as its index.md. slug: its slug, which a revision keeps.
   *   notes: Keith's notes for the post. feedback: his requests, comments and answers.
   *   openQuestions: the draft's questions he hasn't answered.
   *   facts: the take and the facts from the run that wrote the post, for the writer.
   *   reasons: why that run chose the topic, which a post must never repeat.
   *   form, limit: the kind of post and the most words it may run to (revisionLimit).
   *   images: screenshots fetched for this revision. save(post), discard(): as savePost and discardPost.
   * @returns the last attempt, as writeUntilClean returns it
   */
  function revise({ original, slug, notes: postNotes = '', feedback, openQuestions = [], facts = '', reasons = '', form = null, limit, images = [], save, discard }) {
    console.log(`Revising on ${models.write}`);
    return writeUntilClean({
      chat: createChat({ model: models.write, effort, system: prompts.writerInstructions({ instructions, siteGuide, revision: true }) }),
      content: prompts.revisionInput({ today, catalogue, categories, projects, samples, notes: postNotes, images, research: facts, current: original, slug, feedback, openQuestions, form, limit }),
      revision: true,
      check: (post) => checkPost({ ...post, slug }, site, { maxWords: limit }),
      publicText: postPublicText,
      privateShingles: reasons ? shingles([...instructions, ...samples].map((doc) => doc.text).concat(reasons)) : privateShingles,
      // Keith's own post, notes and feedback can be repeated
      publicShingles: shingles([siteGuide, projects, original, postNotes, facts, JSON.stringify(feedback)]),
      save,
      discard,
      siteDir,
      build,
    });
  }

  return { generate, pitch, revise, runTool };
}
