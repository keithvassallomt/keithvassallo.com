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
// If the job's own pick is still below the bar after its punch-up, the runner-up gets the
// same treatment and the better of the two is kept. Keith can also have any other pitch
// written instead, from its card in the admin: that run skips the pitching.
//
// A revision is one stage, on the same writer: the post, Keith's feedback and the same checks.
// A touch-up changes what he asked for. A rewrite starts again from his notes, and gets the
// bus test and a punch-up, as a first draft does.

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
// The blog's mix: this many posts that aren't about Keith's own work for each one that is.
// Keith can change it on the admin's Weekly page.
export const TAKES_PER_OWN = 2;
export const TAKES_PER_OWN_RANGE = [1, 4];
const SOURCE_FILES = 4;
// How far past its kind's word range a revision may run, since Keith may have asked for more
const REVISION_SLACK = 400;

/** The most words a revision of a post may run to: its own limit where Keith's points set one, otherwise its kind's range and some slack. */
export function revisionLimit({ form = null, maxWords = 0 } = {}) {
  if (maxWords > MAX_WORDS) return maxWords;
  const kind = prompts.FORMS[form];
  return kind ? Math.min(kind.words[1] + REVISION_SLACK, MAX_WORDS) : MAX_WORDS;
}

// The note in the private repository's notes/ that records what Keith did with pitches
// (infrastructure/blog-admin/lambda/api/ai.mjs writes it)
export const PICKS_NOTE = 'pitch-picks.md';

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
 * @param {object[]} pitches best first
 * @param {{ fromCommits: boolean }[]} history the earlier picks, newest first
 * @param {{ takesPerOwn?: number, exclude?: Set<number> }} options how many posts that aren't
 *   about his own work for each one that is, and pitches that are out of the running
 * @returns {{ index: number, why: string } | null} null when every pitch is excluded
 */
export function pickPitch(pitches, history, { takesPerOwn = TAKES_PER_OWN, exclude = new Set() } = {}) {
  const open = pitches.map((_, index) => index).filter((index) => !exclude.has(index));
  if (!open.length) return null;
  const recent = history.slice(0, takesPerOwn);
  const due = recent.length === takesPerOwn && recent.every((post) => !post.fromCommits);
  const want = !history.length ? null : history[0].fromCommits ? false : due;
  const found = want === null ? open[0] : (open.find((index) => !!pitches[index].from_commits === want) ?? -1);
  const index = found === -1 ? open[0] : found;
  const first = index === open[0] ? (exclude.size ? 'the best of the pitches left' : 'the pitch ranked first') : null;
  const rank = first ?? `ranked ${index + 1} of ${pitches.length}`;
  const sentence = `${rank[0].toUpperCase()}${rank.slice(1)}`;
  if (want === null) return { index, why: `It was ${rank}, and no earlier pick is on record to balance it against.` };
  if (found === -1) return { index, why: `It was ${rank}. The mix wanted a post ${want ? "from Keith's own work" : "that isn't about his own work"}, but no pitch was one.` };
  if (want) return { index, why: `The last ${takesPerOwn === 1 ? 'post' : `${takesPerOwn} posts`} the AI chose ${takesPerOwn === 1 ? "wasn't" : "weren't"} about Keith's own work, so this one is: ${rank}, and the best from his commits.` };
  if (history[0].fromCommits) return { index, why: `The last post the AI chose was about Keith's own work, so this one isn't: ${rank}, and the best from the web.` };
  return { index, why: `${sentence}, and the best that isn't about Keith's own work. A post from his commits is due after ${takesPerOwn} that ${takesPerOwn === 1 ? "isn't" : "aren't"}.` };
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
 *   takesPerOwn: the blog's mix, when Keith has set it (TAKES_PER_OWN otherwise).
 */
export function createPipeline(context) {
  const { models, effort, instructions, samples, notes, briefs, today, siteGuide, projects, categories, categoryIds, catalogue, site, siteDir, drafts = [], github } = context;
  const { stage = async () => {}, savePost = () => {}, discardPost = () => {}, useImages = () => {}, build = true, takesPerOwn = TAKES_PER_OWN } = context;
  // What Keith did with earlier pitches is for the ideas desk alone
  const researchNotes = notes.filter((doc) => doc.name !== PICKS_NOTE);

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
      content: prompts.researchInput({ today, catalogue, categories, notes: researchNotes, topic, roughDraft, pitch: pitchText, earlier }),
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
   * Research, one writing pass and the bus test for one post, with a punch-up if the reader
   * wasn't held. Stops short of the fact check, so a run that tries a second post pays for
   * one.
   */
  async function draft({ topic, roughDraft, mode, earlier = null, pitched = null }) {
    const pitchText = pitched ? prompts.pitchAsTopic(pitched.pitches[pitched.index]) : null;
    const found = await research({ topic, roughDraft, pitchText, mode, earlier });
    const brief = briefOf(found, pitched);
    // A bare topic of Keith's: the first angle is the take, and he is offered the others
    const angles = found.decision === 'ask' ? (found.ask?.angles ?? []) : [];

    console.log(`Researched: ${found.working_title} (${found.form}, ${found.facts?.length ?? 0} facts, ${found.source_files?.length ?? 0} files, ${found.images?.length ?? 0} images${angles.length ? `, ${angles.length} angles` : ''})`);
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
    const result = { brief, angles, form: found.form, limit, imageNotes: fetched.notes, images: fetched.images, reviews: [], punchedUp: false, facts: null, notes: [], found, sources, topic, check: loop.check, passed: false };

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
    return { ...result, outcome: 'draft', post, problems: [], attempts, passed: true };
  }

  /** The fact check, on the draft that is being kept. */
  async function finish(run) {
    const { found, sources, topic, check, passed, ...result } = run;
    if (run.outcome !== 'draft' || !passed) return result;
    let { post } = run;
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
        const problems = check(fixed.post);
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
    return { ...result, post };
  }

  /**
   * @param {{ topic: string, roughDraft: string, mode: { requested: boolean, canAsk: boolean, resumed: boolean, aiChooses: boolean }, earlier?: object | null, chosen?: { pitches: object[], index: number } | null }} run
   *   `chosen` is a pitch Keith picked from an earlier run's cards: it is written without
   *   pitching again.
   * @returns {Promise<object>} `outcome` is "failed" (no usable draft: `reason` says why) or
   *   "draft", with the post, what the checks still say, the bus test, the fact check and
   *   notes for Keith. `angles` holds the takes a bare topic of his could have had, the one
   *   written first.
   */
  async function generate({ topic, roughDraft, mode, earlier = null, chosen = null }) {
    let pitched = null;
    const history = pitchHistory(briefs);
    if (chosen) {
      pitched = { pitches: chosen.pitches, index: chosen.index, why: 'Keith picked this pitch from the cards beside an earlier draft.', whyFirst: '', byKeith: true };
    } else if (!mode.requested) {
      const { pitches, whyFirst } = await pitch();
      const choice = pickPitch(pitches, history, { takesPerOwn });
      pitched = { pitches, whyFirst: choice.index === 0 ? whyFirst : '', ...choice };
      console.log(`Pitches:\n${pitches.map((item, index) => `  ${index === choice.index ? '>' : ' '} ${index + 1}. ${item.title} (${item.form}${item.from_commits ? ', from commits' : ''})`).join('\n')}`);
      console.log(`Picked: ${choice.why}`);
    }

    let run = await draft({ topic, roughDraft, mode, earlier, pitched });

    // The job's own pick, still below the bar after its punch-up: the runner-up gets a go
    const reader = run.reviews.at(-1);
    if (pitched && !pitched.byKeith && run.outcome === 'draft' && run.passed && reader && prompts.belowBar(reader)) {
      const next = pickPitch(pitched.pitches, history, { takesPerOwn, exclude: new Set([pitched.index]) });
      if (next) {
        const firstTitle = pitched.pitches[pitched.index].title;
        const nextTitle = pitched.pitches[next.index].title;
        console.log(`"${firstTitle}" is still below the bar. Trying the runner-up: ${nextTitle}`);
        const why = `The first pick, "${firstTitle}", didn't hold the bus test's reader even after a punch-up, so the runner-up was written.`;
        const second = await draft({ topic, roughDraft, mode, earlier, pitched: { ...pitched, ...next, why: `${why} ${next.why}`, whyFirst: '' } });
        const better = second.outcome === 'draft' && second.passed && second.reviews.at(-1) && total(second.reviews.at(-1)) > total(reader);
        if (better) {
          run = { ...second, attempts: run.attempts + second.attempts, notes: [...second.notes, why] };
        } else {
          // Back to the first draft, and to its screenshots
          useImages(run.images);
          savePost(run.post);
          run = { ...run, attempts: run.attempts + second.attempts, notes: [...run.notes, `The runner-up, "${nextTitle}", was written too, since this draft scored low with the bus test's reader. It did no better, so this one stands.`] };
        }
      }
    }
    return finish(run);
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
   *   scope: "touchup" changes what he asked for; "rewrite" starts again from his notes, and
   *   gets the bus test and one punch-up. take: the post's take, for that reader.
   *   thread: his earlier requests and what each changed, so a revision doesn't undo one.
   *   images: screenshots fetched for this revision. save(post), discard(): as savePost and discardPost.
   * @returns the last attempt, as writeUntilClean returns it, with `reviews` and `punchedUp`
   */
  async function revise({ original, slug, notes: postNotes = '', feedback, openQuestions = [], facts = '', reasons = '', form = null, limit, scope = 'touchup', take = '', thread = [], images = [], save, discard }) {
    const rewrite = scope === 'rewrite';
    console.log(`${rewrite ? 'Rewriting' : 'Revising'} on ${models.write}`);
    const loop = {
      chat: createChat({ model: models.write, effort, system: prompts.writerInstructions({ instructions, siteGuide, revision: true }) }),
      revision: true,
      check: (post) => checkPost({ ...post, slug }, site, { maxWords: limit }),
      publicText: postPublicText,
      privateShingles: reasons ? shingles([...instructions, ...samples].map((doc) => doc.text).concat(reasons)) : privateShingles,
      // Keith's own post, notes and feedback can be repeated
      publicShingles: shingles([siteGuide, projects, original, postNotes, facts, JSON.stringify(feedback), JSON.stringify(thread)]),
      save,
      discard,
      siteDir,
      build,
    };
    const first = await writeUntilClean({
      ...loop,
      content: prompts.revisionInput({ today, catalogue, categories, projects, samples, notes: postNotes, images, research: facts, current: original, slug, feedback, openQuestions, form, limit, scope, thread }),
    });
    const result = { ...first, reviews: [], punchedUp: false };
    if (!rewrite || !clean(first)) return result;

    // A rewrite is a new draft, so it meets the same reader a first draft does
    await enter('reviewing', 'Bus test');
    const research = { form: prompts.FORMS[form] ? form : 'take', take };
    const verdict = await review({ post: first.post, found: research, topic: postNotes, pitchText: null });
    if (!verdict) return result;
    result.reviews.push(verdict);
    if (!prompts.needsPunchUp(verdict) || !verdict.notes?.length) return result;

    await enter('punching', 'Punch-up');
    const second = await writeUntilClean({ ...loop, content: prompts.punchUpRequest(verdict) });
    const again = clean(second) ? await review({ post: second.post, found: research, topic: postNotes, pitchText: null }) : null;
    if (clean(second) && (!again || total(again) >= total(verdict))) {
      return { ...second, attempts: first.attempts + second.attempts, reviews: again ? [verdict, again] : [verdict], punchedUp: true };
    }
    save(first.post);
    return { ...result, attempts: first.attempts + second.attempts };
  }

  return { generate, pitch, revise, runTool };
}
