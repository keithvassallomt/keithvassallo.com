// The shape the writer replies in, and how that reply is read back into a post's fields.
//
// The writer returns one Markdown document, not JSON: prose written inside a JSON string comes
// out stiffer, and this is the shape the drafts Keith preferred were written in (26 December
// 2026). The post comes first, then a rule, then the fields the site needs, each under a fixed
// heading. Anything missing is reported as a problem, so the writer can be asked to fix it.

import { SHARE_KEYS } from '../../src/lib/post-checks.mjs';

const SHARE_NAMES = { linkedin: 'LinkedIn', x: 'X', bluesky: 'Bluesky', threads: 'Threads', mastodon: 'Mastodon', facebook: 'Facebook' };
const TAIL = ['title alternatives', 'details', 'share', 'cover', 'for keith', 'changes', 'style lessons'];

/** The reply format, for the writer's instructions. A revision also says what it changed. */
export function replyFormat({ revision = false } = {}) {
  const extra = revision
    ? `
## Changes

- <what you changed, in a short list, for Keith>

## Style lessons

- <a general rule about Keith's voice that his comments reveal, for future posts. Usually none: write "None">
`
    : '';
  const cover = revision
    ? ''
    : `
## Cover

- Scene: <one sentence: a literal, funny scene for the cover illustration that shows the post's joke. No text, logos or screenshots in it>
- Alt: <that scene described for someone who can't see it>
`;
  return `\`\`\`
# <the title>

> <the description: one or two sentences, 120 to 160 characters, that stand on their own>

<the post>

---

## Title alternatives

- <five other titles Keith could pick instead, each 70 characters or fewer>

## Details

- Slug: <three to six lowercase words joined by hyphens>
- Category: <one id from site_categories>
- Tags: <two to five, separated by commas, written as the names are normally written>

## Share

### LinkedIn

<up to about 2,800 characters; the hook first; ends with three to five hashtags>

### X

<250 characters at most>

### Bluesky

<about 200 characters>

### Threads

<about 400 characters; one hashtag at most>

### Mastodon

<about 450 characters; ends with three to five CamelCase hashtags>

### Facebook

<under 300 characters>
${cover}
## For Keith

- <at most three bullets: a fact he should confirm, or a question only he can answer. "None" if there is nothing>
${extra}\`\`\``;
}

/** The items of a Markdown list, with wrapped lines joined. "None" on its own is no items. */
function listItems(text) {
  const items = [];
  for (const row of (text ?? '').split('\n')) {
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(row);
    if (item) items.push(item[1].trim());
    else if (row.trim() && items.length) items[items.length - 1] += ` ${row.trim()}`;
    else if (row.trim()) items.push(row.trim());
  }
  return items.filter((item) => item && !/^(none|nothing|n\/a)\.?$/i.test(item));
}

/** "Key: value" lines, with or without a list marker, keyed in lower case. */
function fields(text) {
  const found = {};
  for (const item of listItems(text)) {
    const pair = /^\**([A-Za-z ]+?)\**\s*:\s*(.*)$/.exec(item);
    if (pair) found[pair[1].trim().toLowerCase()] = pair[2].trim().replace(/^`(.*)`$/, '$1');
  }
  return found;
}

/** Splits text at headings of one level into { lower-case heading: what follows it }. */
function sections(text, level) {
  const found = {};
  let name = null;
  for (const row of text.split('\n')) {
    const heading = new RegExp(`^#{${level}}\\s+(.+?)\\s*#*\\s*$`).exec(row);
    if (heading) {
      name = heading[1].toLowerCase();
      found[name] = '';
    } else if (name) {
      found[name] += `${row}\n`;
    }
  }
  return Object.fromEntries(Object.entries(found).map(([key, value]) => [key, value.trim()]));
}

/**
 * Reads the writer's reply.
 * @returns {{ post: object, problems: string[] }} The post has the fields the checks and the
 *   admin use. `problems` says what the reply left out, phrased for the writer to fix.
 */
export function readReply(reply, { revision = false } = {}) {
  let text = (reply ?? '').replace(/\r\n/g, '\n').trim();
  // Some models wrap the whole document in a code fence
  const fenced = /^(`{3,})[a-z]*\n([\s\S]*)\n\1$/i.exec(text);
  if (fenced) text = fenced[2].trim();

  const rows = text.split('\n');
  // The rule that ends the post is the last one followed by one of the headings above. A rule
  // inside the post is followed by more of the post.
  let cut = -1;
  for (let index = 0; index < rows.length; index++) {
    if (!/^-{3,}\s*$/.test(rows[index])) continue;
    const next = rows.slice(index + 1).find((row) => row.trim());
    const heading = /^##\s+(.+?)\s*$/.exec(next ?? '');
    if (heading && TAIL.includes(heading[1].toLowerCase())) cut = index;
  }
  const problems = [];
  if (cut === -1) problems.push('The reply has no "---" line followed by "## Title alternatives" after the post. Use the reply format exactly.');
  const head = (cut === -1 ? rows : rows.slice(0, cut)).join('\n').trim();
  const tail = sections(cut === -1 ? '' : rows.slice(cut + 1).join('\n'), 2);

  const titleRow = /^#\s+(.+?)\s*$/m.exec(head);
  if (!titleRow) problems.push('The reply must start with the title as a "# " heading.');
  const afterTitle = titleRow ? head.slice(titleRow.index + titleRow[0].length).replace(/^\n+/, '') : head;
  const quoted = [];
  const bodyRows = afterTitle.split('\n');
  while (bodyRows.length && /^\s*>/.test(bodyRows[0])) quoted.push(bodyRows.shift().replace(/^\s*>\s?/, '').trim());
  const description = quoted.filter(Boolean).join(' ');
  if (!description) problems.push('The description is missing: put it straight after the title, as a blockquote ("> ...").');
  const body = bodyRows.join('\n').trim();
  if (!body) problems.push('The post itself is missing.');

  const details = fields(tail.details);
  for (const key of ['slug', 'category', 'tags']) {
    if (!details[key]) problems.push(`"## Details" needs a "- ${key[0].toUpperCase()}${key.slice(1)}: ..." line.`);
  }
  const shareText = sections(tail.share ?? '', 3);
  const share = Object.fromEntries(SHARE_KEYS.map((key) => [key, shareText[SHARE_NAMES[key].toLowerCase()] ?? '']));
  const cover = fields(tail.cover);
  if (!revision && !cover.scene) problems.push('"## Cover" needs a "- Scene: ..." line and a "- Alt: ..." line.');
  const forKeith = listItems(tail['for keith']);

  const post = {
    slug: (details.slug ?? '').toLowerCase(),
    title: titleRow?.[1].trim() ?? '',
    description,
    category: (details.category ?? '').toLowerCase(),
    tags: (details.tags ?? '').split(',').map((tag) => tag.trim()).filter(Boolean),
    share,
    body,
    title_alternatives: listItems(tail['title alternatives']).map((title) => title.replace(/^["\u201c](.*)["\u201d]$/, '$1')),
    // A question goes beside the draft with a box for his answer; the rest go in the AI notes
    questions_for_keith: forKeith.filter((item) => item.endsWith('?')),
    notes_for_keith: forKeith.filter((item) => !item.endsWith('?')),
    ...(revision
      ? { changes: listItems(tail.changes), style_lessons: listItems(tail['style lessons']) }
      : { cover_idea: cover.scene ?? '', cover_alt: cover.alt ?? cover.scene ?? '' }),
  };
  return { post, problems };
}
