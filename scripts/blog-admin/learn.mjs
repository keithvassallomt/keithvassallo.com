// The learning loop. What Keith publishes is the best evidence of how he wants his blog to
// read, so before each new draft the job catches up on the posts that have gone live since
// it last looked:
//
//   - A post that is mostly his own words joins his voice samples, as
//     voice/published-<date>-<slug>.md in blog-private: one he wrote himself, or an AI draft
//     he edited heavily (HEAVY_EDIT). A draft he published much as the AI left it doesn't,
//     since it would teach the writer its own voice back. The writer reads the newest few
//     (loadPrivate in scripts/blog-draft/context.mjs).
//   - Where the AI drafted the post, what Keith changed by hand before publishing becomes
//     style lessons, once for each post.
//
// Only posts published from LEARN_FROM on count: older ones came from the pipeline this one
// replaced. Both files are saved through GitHub's API, so each is a commit Keith can read or
// undo, and the checkout is then brought up to date so this run already reads them.
// Learning must never cost Keith a draft: every failure here is logged and the run carries on.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parsePost } from '../../src/lib/post-file.mjs';
import { LESSONS_FILE, addLessons, editRepoFile } from '../../src/lib/private-notes.mjs';
import { createChat, untilSubmitted } from '../blog-draft/llm.mjs';
import * as prompts from '../blog-draft/prompts.mjs';
import { trace } from '../blog-draft/tally.mjs';
import { now, queryItems, update } from './store.mjs';

/** Posts published before this day are left alone. */
export const LEARN_FROM = '2026-12-27';
const MAX_LESSONS = 3;
/** How much of a post the AI drafted must be Keith's own words before it counts as his voice. */
export const HEAVY_EDIT = 0.5;

export const sampleName = (pubDate, slug) => `published-${pubDate}-${slug}.md`;

/** A published post as a voice sample: what it is, then the post as its readers got it. */
export function publishedSample({ title, description, pubDate, body }) {
  return `# ${title}\n\nPublished on keithvassallo.com on ${pubDate}, after Keith's own edits. ${description}\n\n${body.trim()}\n`;
}

const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const paragraphs = (text) => String(text ?? '').split(/\n{2,}/).map(squash).filter(Boolean);

/**
 * Whether Keith changed enough of the AI's draft for the edits to teach anything: a new
 * title, or at least two paragraphs that differ between the versions.
 */
export function editsWorthLearning(draft, published) {
  if (squash(draft.title) !== squash(published.title)) return true;
  const before = paragraphs(draft.body);
  const after = paragraphs(published.body);
  const was = new Set(before);
  const is = new Set(after);
  return after.filter((part) => !was.has(part)).length + before.filter((part) => !is.has(part)).length >= 2;
}

const sentences = (text) => paragraphs(text).flatMap((part) => part.split(/(?<=[.!?])\s+/)).filter(Boolean);

/**
 * The share of the published post, by length, that Keith wrote or changed: the sentences
 * that aren't in the AI's draft word for word. From 0 (published as drafted) to 1.
 */
export function shareEdited(draft, published) {
  const drafted = new Set(sentences(draft.body));
  const live = sentences(published.body);
  const length = (list) => list.reduce((sum, sentence) => sum + sentence.length, 0);
  return length(live) ? length(live.filter((sentence) => !drafted.has(sentence))) / length(live) : 0;
}

/** Whether a post is due: live, published since LEARN_FROM, and changed since it was last learned from. */
export const dueForLearning = (post) => !!post.liveSlug && (post.livePubDate ?? '') >= LEARN_FROM && post.learnedVersion !== post.publishedVersion;

/** The post as the AI last left it before Keith published: its latest draft or revision in History. */
async function lastAiVersion(postId, publishedVersion) {
  const written = (item) => (item.kind === 'revised' || (item.kind === 'generated' && /^Generated/.test(item.label ?? ''))) && item.version <= publishedVersion;
  const [found] = await queryItems(`VERSIONS#${postId}`, ['kind', 'label', 'version', 'post'], { until: written });
  return found ? { title: found.post.title, body: found.post.body } : null;
}

async function lessonsFrom({ draft, published, existing, model }) {
  const reply = await untilSubmitted({
    chat: createChat({ model, effort: 'medium', system: prompts.editLessonsInstructions(), tools: [prompts.editLessonsTool()] }),
    content: prompts.editLessonsInput({ draft, published, lessons: existing }),
    submit: 'submit_lessons',
    mustSubmit: true,
  });
  if (reply?.what_changed) console.log(`Learning: ${squash(reply.what_changed)}`);
  return (reply?.lessons ?? []).map(squash).filter(Boolean).slice(0, MAX_LESSONS);
}

/**
 * @param {{ siteDir: string, privateDir: string, repo: string, token: string, model: string, day: string }} run
 *   the two checkouts, the private repository and a token that may write to it, the model
 *   that reads Keith's edits, and today's date for the lessons' heading
 * @returns {Promise<string[]>} what was learned, as notes for Keith
 */
export async function learnFromPublished({ siteDir, privateDir, repo, token, model, day }) {
  const learned = [];
  let due = [];
  try {
    const posts = await queryItems('POST', ['sk', 'title', 'liveSlug', 'livePubDate', 'publishedVersion', 'learnedVersion', 'lessonsLearned', 'ai']);
    due = posts.filter(dueForLearning);
  } catch (error) {
    console.error("Learning: couldn't look for newly published posts:", error.message);
    return learned;
  }
  if (!due.length) return learned;
  trace.stage = 'Learning';

  for (const post of due) {
    try {
      const file = path.join(siteDir, 'src/content/blog', post.liveSlug, 'index.md');
      // Not on main yet: the next run will find it
      if (!existsSync(file)) continue;
      const { data, body } = parsePost(readFileSync(file, 'utf8'));
      if (data.draft) continue;
      const published = { title: String(data.title ?? post.title ?? ''), description: String(data.description ?? ''), pubDate: post.livePubDate, body };
      const aiDrafted = !!post.ai?.brief;
      const draft = aiDrafted ? await lastAiVersion(post.sk, post.publishedVersion) : null;

      // His voice only: a post he wrote himself, or enough of the AI's draft rewritten by hand.
      // With no draft on record for a post the AI wrote, there is no telling, so it is left out
      const share = !aiDrafted ? 1 : draft ? shareEdited(draft, published) : 0;
      if (share >= HEAVY_EDIT) {
        const sample = publishedSample(published);
        await editRepoFile({ repo, path: `voice/${sampleName(post.livePubDate, post.liveSlug)}`, token, message: `Added "${published.title}" to the voice samples, as published`, change: () => sample });
        learned.push(aiDrafted
          ? `"${published.title}" joined your voice samples: about ${Math.round(share * 100)}% of what you published is your own rewriting.`
          : `"${published.title}" joined your voice samples, since you wrote it yourself.`);
      }

      // His edits teach once: a later update to the live post is only looked at as a sample
      let lessonsLearned = !!post.lessonsLearned;
      if (!lessonsLearned && aiDrafted) {
        if (draft && editsWorthLearning(draft, published)) {
          const lessonsFile = path.join(privateDir, LESSONS_FILE);
          const lessons = await lessonsFrom({ draft, published, existing: existsSync(lessonsFile) ? readFileSync(lessonsFile, 'utf8') : '', model });
          if (lessons.length) {
            await editRepoFile({
              repo,
              path: LESSONS_FILE,
              token,
              message: `Saved style lessons from Keith's edits to "${published.title}"`,
              change: (text) => addLessons(text, { day, title: `${squash(published.title) || 'Untitled'} (your edits before publishing)`, lessons }),
            });
            learned.push(`${lessons.length} style ${lessons.length === 1 ? 'lesson' : 'lessons'} from your edits to "${published.title}" before you published it. They're in Style lessons, where you can change or delete them.`);
          }
        }
        lessonsLearned = true;
      }
      await update({ pk: 'POST', sk: post.sk }, { learnedVersion: post.publishedVersion, lessonsLearned, learnedAt: now() });
    } catch (error) {
      console.error(`Learning: "${post.title ?? post.sk}" was left for the next run:`, error.message);
    }
  }

  // Brings what was just saved into this run's checkout. Without it, the next run reads it
  if (learned.length) {
    try {
      execFileSync('git', ['-C', privateDir, 'pull', '--ff-only', '--quiet'], { stdio: 'pipe', timeout: 60_000 });
    } catch (error) {
      console.error("Learning: the private checkout couldn't be brought up to date, so the next run reads what was learned:", error.message.slice(0, 300));
    }
  }
  return learned;
}
