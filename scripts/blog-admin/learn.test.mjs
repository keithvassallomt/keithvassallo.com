// Run with: node --test scripts/blog-admin/learn.test.mjs

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { PUBLISHED_SAMPLES, loadPrivate } from '../blog-draft/context.mjs';
import { HEAVY_EDIT, LEARN_FROM, dueForLearning, editsWorthLearning, publishedSample, sampleName, shareEdited } from './learn.mjs';

const live = (fields) => ({ liveSlug: 'a-post', livePubDate: LEARN_FROM, publishedVersion: 4, ...fields });

test('a post is learned from once it is live, and again only when the live post changes', () => {
  assert.equal(dueForLearning(live({})), true);
  assert.equal(dueForLearning(live({ learnedVersion: 4 })), false);
  assert.equal(dueForLearning(live({ learnedVersion: 4, publishedVersion: 6 })), true);
  assert.equal(dueForLearning({ publishedVersion: 4 }), false);
});

test('posts published before the new pipeline are left alone', () => {
  assert.equal(dueForLearning(live({ livePubDate: '2026-12-19' })), false);
});

test("his edits teach something when the title changed or two paragraphs differ, and a typo doesn't", () => {
  const draft = { title: 'A title', body: 'One.\n\nTwo.\n\nThree.' };
  assert.equal(editsWorthLearning(draft, { title: 'A title', body: 'One.\n\nTwo.\n\nThree.' }), false);
  // One paragraph reworded counts twice: the old one went and a new one came
  assert.equal(editsWorthLearning(draft, { title: 'A title', body: 'One.\n\nTwo, reworded.\n\nThree.' }), true);
  assert.equal(editsWorthLearning(draft, { title: 'A title', body: 'One.\n\nTwo.' }), false);
  assert.equal(editsWorthLearning(draft, { title: 'A better title', body: draft.body }), true);
  assert.equal(editsWorthLearning(draft, { title: 'A title', body: 'One.\n\n\nTwo.\n\nThree.  ' }), false);
});

test('only a post that is mostly his own words counts as his voice', () => {
  const draft = { body: 'The first sentence is here. The second one follows it.\n\nA third sits in its own paragraph. So does a fourth.' };
  assert.equal(shareEdited(draft, draft), 0);
  // Spacing and line breaks aren't edits
  assert.equal(shareEdited(draft, { body: 'The first sentence is here.   The second one follows it.\n\n\nA third sits in its own paragraph. So does a fourth.\n' }), 0);
  const touched = shareEdited(draft, { body: 'The first sentence is here. The second one follows it.\n\nA third sits in its own paragraph. So does a 4th.' });
  assert.ok(touched > 0 && touched < HEAVY_EDIT);
  const rewritten = shareEdited(draft, { body: 'I wrote this opening myself, start to finish. I wrote this bit too, and at some length.\n\nA third sits in its own paragraph. So does a fourth.' });
  assert.ok(rewritten >= HEAVY_EDIT && rewritten < 1);
  assert.equal(shareEdited(draft, { body: 'Nothing of the draft is left in this one.' }), 1);
  assert.equal(shareEdited(draft, { body: '' }), 0);
});

test('a published post is saved as a sample named by its date, with the post under its title', () => {
  assert.equal(sampleName('2026-12-27', 'a-post'), 'published-2026-12-27-a-post.md');
  const sample = publishedSample({ title: 'A post', description: 'What it says.', pubDate: '2026-12-27', body: 'The body.\n' });
  assert.match(sample, /^# A post\n\nPublished on keithvassallo\.com on 2026-12-27, after Keith's own edits\. What it says\.\n\nThe body\.\n$/);
});

test('the writer reads the voice pack and only the newest published posts', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'blog-private-'));
  for (const folder of ['instructions', 'voice']) mkdirSync(path.join(dir, folder));
  writeFileSync(path.join(dir, 'instructions/brief.md'), 'The brief.');
  writeFileSync(path.join(dir, 'voice/samples.md'), 'His own writing.');
  const days = ['01', '02', '03', '04', '05'];
  for (const day of days) writeFileSync(path.join(dir, `voice/published-2027-01-${day}-post.md`), `Post ${day}.`);
  const names = loadPrivate(dir).samples.map((doc) => doc.name);
  assert.deepEqual(names, [...days.slice(-PUBLISHED_SAMPLES).map((day) => `published-2027-01-${day}-post.md`), 'samples.md']);
});
