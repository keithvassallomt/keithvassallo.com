// Checks a generated post against docs/writing-a-blog-post.md before anyone sees it. The
// rules themselves are src/lib/post-checks.mjs, shared with the admin's editor; this adds the
// parts that need the file system. Each problem is phrased so the model can fix it on the
// next attempt. The site build is the final gate; these catch the common mistakes faster and
// with clearer messages.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { MAX_WORDS, postProblems, slugFormatProblem } from '../../src/lib/post-checks.mjs';
import { FORMS } from './prompts.mjs';

/** A problem with the slug, or null when it is valid and free. */
export function checkSlug(slug, site) {
  const form = slugFormatProblem(slug);
  if (form) return form;
  if (slug === site.ownSlug) return null;
  if (existsSync(path.join(site.siteDir, 'src/content/blog', slug)) || site.slugTaken?.(slug)) {
    return `The slug "${slug}" is already taken. Choose another.`;
  }
  return null;
}

/**
 * @param {object} post the writer's post, as post-format.mjs read it
 * @param {{ siteDir: string, publishedSlugs: Set<string>, projectIds: Set<string>, categoryIds: Set<string>, slugTaken: (slug: string) => boolean, ownSlug: string | null, hasImage?: (image: string) => boolean }} site
 *   `hasImage` says which images exist when the post isn't in the site's folders (a dry run).
 * @param {{ maxWords?: number, minWords?: number, wordAim?: string | null }} options the
 *   post's word range, when it has its own (formRules), and how to tell the writer about it.
 * @returns {string[]} problems, empty when the post passes
 */
export function checkPost(post, site, { maxWords = MAX_WORDS, minWords, wordAim = null } = {}) {
  const { slug } = post;
  const imageExists = site.hasImage ?? ((image) => existsSync(path.join(site.siteDir, 'src/content/blog', slug, image)));
  const problems = postProblems(post, { ...site, imageExists }, { story: true, notesField: '"For Keith"', maxGaps: 3, maxWords, minWords, wordAim });
  return [...new Set([checkSlug(slug, site), ...problems.map((problem) => problem.message)].filter(Boolean))];
}

const number = (value) => value.toLocaleString('en-GB');

/**
 * What the kind of post asks of a draft beyond the site's own rules: its length, no code
 * blocks where the kind has none, and screenshots in a showcase that has some to use.
 * @param {{ form: string, limit: number, structured?: boolean, codeAllowed?: boolean, images?: number }} rules
 *   `limit` is the most words it may run to (wordLimit in prompts.mjs). `structured` is a post
 *   that follows Keith's own list of points, which sets its own length. `codeAllowed` is for a
 *   post whose notes or rough draft show code themselves. `images` is how many were fetched.
 * @returns {{ options: object, problems: (post: object) => string[] }}
 */
export function formRules({ form, limit, structured = false, codeAllowed = false, images = 0 }) {
  const kind = FORMS[form];
  if (!kind) return { options: { maxWords: limit }, problems: () => [] };
  const [low, high] = kind.words;
  const options = structured
    ? { maxWords: limit }
    : { maxWords: limit, minWords: Math.max(500, low - 100), wordAim: `This kind of post runs ${number(low)} to ${number(high)} words.` };
  const wanted = form === 'showcase' ? Math.min(3, images) : 0;
  return {
    options,
    problems(post) {
      const found = [];
      if (!kind.code && !codeAllowed && !structured && /^\s*(`{3,}|~{3,})/m.test(post.body)) {
        found.push(`This kind of post (${form}) has no code blocks. Say what it does in plain words, and link to the repository for anyone who wants the code.`);
      }
      const shown = (post.body.match(/!\[[^\]]*\]\(\.\//g) ?? []).length;
      if (shown < wanted) found.push(`A showcase shows the app. Use at least ${wanted} of the images in available_images, each where the text describes what it shows. This one uses ${shown}.`);
      return found;
    },
  };
}

const SHINGLE = 10;

function words(text) {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .split(/[^a-z0-9']+/)
    .filter(Boolean);
}

/** Every run of ten consecutive words in `texts`. */
export function shingles(texts) {
  const set = new Set();
  for (const text of texts) {
    const list = words(text);
    for (let i = 0; i + SHINGLE <= list.length; i++) set.add(list.slice(i, i + SHINGLE).join(' '));
  }
  return set;
}

/**
 * Passages of `text` that repeat ten or more words of the private material verbatim, unless
 * the same words also appear in public material the research stage read (a README the
 * samples happen to quote, for instance).
 */
export function findLeaks(text, privateShingles, publicShingles) {
  const list = words(text);
  const leaks = [];
  for (let i = 0; i + SHINGLE <= list.length; i++) {
    const shingle = list.slice(i, i + SHINGLE).join(' ');
    if (privateShingles.has(shingle) && !publicShingles.has(shingle)) leaks.push(shingle);
  }
  return leaks;
}

/**
 * Runs `npm run check` and a draft build. The child gets no API keys: nothing the build
 * runs needs them.
 * @returns {string | null} the tail of the failing output, or null on success
 */
export function buildSite(siteDir) {
  const { OPENAI_API_KEY, ANTHROPIC_API_KEY, GITHUB_TOKEN, GH_TOKEN, ...env } = process.env;
  for (const args of [['run', 'check'], ['run', 'build']]) {
    console.log(`npm ${args.join(' ')}`);
    const result = spawnSync('npm', args, {
      cwd: siteDir,
      env: { ...env, BLOG_DRAFTS: 'true' },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.status !== 0) {
      const output = `${result.stdout}\n${result.stderr}`.trim().split('\n');
      return `npm ${args.join(' ')} failed:\n${output.slice(-60).join('\n')}`;
    }
  }
  return null;
}
