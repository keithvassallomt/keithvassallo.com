// node --test scripts/blog-draft
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readReply } from './post-format.mjs';

const REPLY = `# The AI is fine. It's the money people

> The bubble has burst in China. Don't blame the technology,
> blame the people who bet the house on a sales pitch.

The opening.

## A section

1. Watch a demo.
2. Look surprised.

---

A rule inside the post, then more of it.

---

## Title alternatives

- "Blame the business people"
- Venture capitalists have learned nothing

## Details

- Slug: ai-is-fine-money-people
- Category: \`opinion\`
- Tags: AI, Venture capital

## Share

### LinkedIn

First paragraph.

Second paragraph. #AI #Tech #Money

### X

Short one.

### Bluesky

Blue.

### Threads

Threads.

### Mastodon

Masto. #AiBubble #Tech #Money

### Facebook

Face.

## Cover

- Scene: Investors shouting at a baguette.
- Alt: A crowd of investors in suits shouting at a baguette.

## For Keith

- Has a tool you relied on ever vanished on you?
- Confirm the $693 million figure.
`;

test('reads a complete reply', () => {
  const { post, problems } = readReply(REPLY);
  assert.deepEqual(problems, []);
  assert.equal(post.title, "The AI is fine. It's the money people");
  assert.equal(post.description, "The bubble has burst in China. Don't blame the technology, blame the people who bet the house on a sales pitch.");
  assert.match(post.body, /^The opening\./);
  assert.match(post.body, /more of it\.$/);
  assert.equal(post.body.includes('Title alternatives'), false);
  assert.deepEqual(post.title_alternatives, ['Blame the business people', 'Venture capitalists have learned nothing']);
  assert.equal(post.slug, 'ai-is-fine-money-people');
  assert.equal(post.category, 'opinion');
  assert.deepEqual(post.tags, ['AI', 'Venture capital']);
  assert.equal(post.share.linkedin, 'First paragraph.\n\nSecond paragraph. #AI #Tech #Money');
  assert.equal(post.share.facebook, 'Face.');
  assert.equal(post.cover_idea, 'Investors shouting at a baguette.');
  assert.equal(post.cover_alt, 'A crowd of investors in suits shouting at a baguette.');
  assert.deepEqual(post.questions_for_keith, ['Has a tool you relied on ever vanished on you?']);
  assert.deepEqual(post.notes_for_keith, ['Confirm the $693 million figure.']);
});

test('unwraps a fenced reply and treats "None" as empty', () => {
  const { post, problems } = readReply(`\`\`\`markdown\n${REPLY.replace(/## For Keith[\s\S]*$/, '## For Keith\n\n- None\n')}\n\`\`\``);
  assert.deepEqual(problems, []);
  assert.deepEqual(post.questions_for_keith, []);
  assert.deepEqual(post.notes_for_keith, []);
});

test('a revision says what changed and needs no cover', () => {
  const reply = `${REPLY.replace(/## Cover[\s\S]*?(?=## For Keith)/, '')}\n## Changes\n\n- Cut the second section.\n\n## Style lessons\n\n- None\n`;
  const { post, problems } = readReply(reply, { revision: true });
  assert.deepEqual(problems, []);
  assert.deepEqual(post.changes, ['Cut the second section.']);
  assert.deepEqual(post.style_lessons, []);
  assert.equal('cover_idea' in post, false);
});

test('says what is missing', () => {
  const { problems } = readReply('Just some prose with no shape.');
  assert.equal(problems.length >= 4, true);
  assert.match(problems.join('\n'), /Title alternatives/);
  assert.match(problems.join('\n'), /Slug/);
});

test('a reply can propose three cover scenes, and the first is the one drawn', () => {
  const three = REPLY.replace(
    '- Scene: Investors shouting at a baguette.\n- Alt: A crowd of investors in suits shouting at a baguette.',
    ['One', 'Two', 'Three'].map((name) => `- Scene: ${name} scene.\n- Alt: ${name} alt.`).join('\n'),
  );
  const { post, problems } = readReply(three);
  assert.deepEqual(problems, []);
  assert.deepEqual(post.cover_scenes, [
    { scene: 'One scene.', alt: 'One alt.' },
    { scene: 'Two scene.', alt: 'Two alt.' },
    { scene: 'Three scene.', alt: 'Three alt.' },
  ]);
  assert.equal(post.cover_idea, 'One scene.');
  assert.equal(post.cover_alt, 'One alt.');
});
