// The write, check, build and repair loop the blog admin's AI jobs share (scripts/blog-admin/ai-job.mjs).

import { buildSite, findLeaks } from './checks.mjs';
import { readReply } from './post-format.mjs';
import { repairRequest } from './prompts.mjs';

export const ATTEMPTS = 3;

/**
 * Asks the writer for a post until it passes the checks, the private-material check and a
 * draft build, telling it what failed each time. `chat` is the writer's conversation
 * (createChat in llm.mjs), so a later request in the same chat, such as a punch-up, still
 * knows the brief. `save` puts a post on disk and `discard` undoes that. `build` is false for
 * a dry run that has no site to build. Returns the last attempt; if it still fails, it has
 * been discarded.
 */
export async function writeUntilClean({ chat, content, revision = false, check, publicText, privateShingles, publicShingles, save, discard, siteDir, build = true }) {
  let ask = content;
  for (let attempt = 1; ; attempt++) {
    console.log(`Writing, attempt ${attempt}`);
    const reply = await chat.send(ask);
    discard();
    const { post, problems: unread } = readReply(reply.text, { revision });

    // A reply that can't be read as a post has nothing worth checking yet
    let problems = unread.length ? unread : check(post);
    const leaks = findLeaks(publicText(post), privateShingles, publicShingles);
    if (!problems.length && !leaks.length) {
      save(post);
      const buildFailure = build ? buildSite(siteDir) : null;
      if (!buildFailure) return { post, problems, leaks, attempts: attempt };
      problems = [buildFailure];
      discard();
    }
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    console.log(`  ${plural(problems.length, 'problem')}, ${plural(leaks.length, 'passage')} matching private material`);
    for (const problem of problems) console.log(`    ${problem.split('\n')[0]}`);
    if (attempt === ATTEMPTS) return { post, problems, leaks, attempts: attempt };
    ask = repairRequest(problems, leaks);
  }
}
