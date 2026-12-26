// Run with: node --test scripts/blog-draft/pipeline.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formRules } from './checks.mjs';
import { applyCorrections, earlierPitches, pickPitch, pitchHistory, pitchProblems } from './pipeline.mjs';
import { addPick } from '../../src/lib/private-notes.mjs';
import { belowBar, needsPunchUp, revisionInput, wordLimit } from './prompts.mjs';

const pitch = (title, fromCommits) => ({ title, form: fromCommits ? 'showcase' : 'take', take: 'A take.', opening_line: 'An opening.', from_commits: fromCommits });
// Ranked: a commit pitch first, then two takes, as a model handed a commit digest tends to
const ranked = [pitch('App', true), pitch('Take one', false), pitch('Take two', false), pitch('Feature', true)];

const brief = (date, fromCommits, pitches = []) => ({
  name: `${date}-a-post.md`,
  text: [
    '# A post',
    '',
    `- Date: ${date}`,
    '- Outcome: draft',
    '- Source: weekly',
    ...(fromCommits === null ? [] : [`- From commits: ${fromCommits ? 'yes (an-app)' : 'no'}`]),
    '',
    '## Decision',
    '',
    'Because.',
    '',
    ...(pitches.length ? ['## Pitches', '', ...pitches.flatMap((title, index) => [`${index + 1}. ${title} (take, from the web)`, '   - Take: Something.']), ''] : []),
    '## Facts',
    '',
    '1. Not a pitch',
  ].join('\n'),
});

test('with no earlier pick on record, the pitch ranked first is written', () => {
  assert.equal(pickPitch(ranked, []).index, 0);
});

test('a post about his own work is never followed by another', () => {
  const picked = pickPitch(ranked, [{ fromCommits: true }, { fromCommits: false }]);
  assert.equal(ranked[picked.index].title, 'Take one');
});

test('one post that was not about his work is followed by another', () => {
  const picked = pickPitch(ranked, [{ fromCommits: false }, { fromCommits: true }]);
  assert.equal(ranked[picked.index].title, 'Take one');
});

test('after two posts that were not about his work, one from his commits is due', () => {
  const takesFirst = [pitch('Take one', false), pitch('Take two', false), pitch('App', true)];
  const picked = pickPitch(takesFirst, [{ fromCommits: false }, { fromCommits: false }, { fromCommits: true }]);
  assert.equal(takesFirst[picked.index].title, 'App');
});

test('when no pitch fits the mix, the one ranked first is written and the reason says so', () => {
  const onlyTakes = [pitch('Take one', false), pitch('Take two', false)];
  const picked = pickPitch(onlyTakes, [{ fromCommits: false }, { fromCommits: false }]);
  assert.equal(picked.index, 0);
  assert.match(picked.why, /no pitch was one/);
});

test('the history counts only pitched posts, newest first', () => {
  const briefs = [brief('2026-12-05', null), brief('2026-12-12', true), brief('2026-12-19', false)];
  assert.deepEqual(pitchHistory(briefs), [{ fromCommits: false }, { fromCommits: true }]);
});

test('earlier pitches are read from the briefs, and nothing else numbered is', () => {
  const briefs = [brief('2026-12-12', true, ['First idea', 'Second idea']), brief('2026-12-19', null)];
  assert.deepEqual(earlierPitches(briefs), ['- 2026-12-12: First idea (take, from the web)', '- 2026-12-12: Second idea (take, from the web)']);
});

test('pitches are sent back unless exactly three of eight come from his commits', () => {
  const eight = (fromCommits) => Array.from({ length: 8 }, (_, index) => pitch(`Pitch ${index}`, index < fromCommits));
  assert.equal(pitchProblems(eight(3)), null);
  assert.match(pitchProblems(eight(5)), /5 of your pitches are from recent_work/);
  assert.match(pitchProblems(eight(3).slice(0, 6)), /You submitted 6 pitches/);
  assert.match(pitchProblems([...eight(3).slice(0, 7), pitch('A title with a dash \u2014 in it', false)]), /em or en dash/);
});

test('a correction replaces a passage that appears once, and is handed back when it does not', () => {
  const post = { title: 'A title', description: 'It shipped in 2024.', body: 'It has 40 users. It has 40 fans.\n\nIt costs $5 a month.' };
  const { post: corrected, applied, unplaced } = applyCorrections(post, [
    { find: 'costs $5 a month', replace: 'costs $8 a month' },
    { find: 'It has 40', replace: 'It has 50' },
    { find: 'shipped in 2024', replace: 'shipped in 2025' },
    { find: 'not there', replace: 'anything' },
  ]);
  assert.equal(corrected.body, 'It has 40 users. It has 40 fans.\n\nIt costs $8 a month.');
  assert.equal(corrected.description, 'It shipped in 2025.');
  assert.equal(applied.length, 2);
  assert.deepEqual(unplaced.map((fix) => fix.find), ['It has 40', 'not there']);
  assert.equal(post.body.includes('$5'), true);
});

test('a showcase needs screenshots and no code, and a take has its own word range', () => {
  const showcase = formRules({ form: 'showcase', limit: wordLimit({ form: 'showcase' }), images: 5 });
  const image = (n) => `![A screen](./screen-${n}.webp)`;
  assert.equal(showcase.problems({ body: `${image(1)}\n\n${image(2)}\n\n${image(3)}` }).length, 0);
  assert.match(showcase.problems({ body: image(1) })[0], /at least 3/);
  assert.match(showcase.problems({ body: `${image(1)}\n${image(2)}\n${image(3)}\n\n\`\`\`bash\nls\n\`\`\`` })[0], /no code blocks/);
  // With one screenshot to use, one is enough
  assert.equal(formRules({ form: 'showcase', limit: 1100, images: 1 }).problems({ body: image(1) }).length, 0);
  const take = formRules({ form: 'take', limit: wordLimit({ form: 'take' }) });
  assert.deepEqual(take.options, { maxWords: 1200, minWords: 500, wordAim: 'This kind of post runs 600 to 1,100 words.' });
  // Keith's own list of points sets the length, up to the limit his points need
  assert.equal(wordLimit({ form: 'take', keiths_structure: true, max_words: 3000 }), 3000);
});

test('a draft goes back for a punch-up on a low score, a low average or the reader saying so', () => {
  const review = (scores, verdict = 'publish') => ({ verdict, scores: { hook: 4, take: 4, funny: 4, plain: 4, spine: 4, form: 4, title: 4, ...scores } });
  assert.equal(needsPunchUp(review({})), false);
  assert.equal(needsPunchUp(review({ funny: 2 })), true);
  assert.equal(needsPunchUp(review({ hook: 3, take: 3, funny: 3, plain: 3 })), true);
  assert.equal(needsPunchUp(review({}, 'punch_up')), true);
});

test('the runner-up is the best pitch left, and there is none when every pitch is out', () => {
  const next = pickPitch(ranked, [], { exclude: new Set([0]) });
  assert.equal(ranked[next.index].title, 'Take one');
  assert.match(next.why, /best of the pitches left/);
  assert.equal(pickPitch(ranked, [], { exclude: new Set([0, 1, 2, 3]) }), null);
});

test('the mix follows the setting: with one take for each post of his own, his work is due after one', () => {
  const takesFirst = [pitch('Take one', false), pitch('App', true)];
  assert.equal(takesFirst[pickPitch(takesFirst, [{ fromCommits: false }], { takesPerOwn: 1 }).index].title, 'App');
  assert.equal(takesFirst[pickPitch(takesFirst, [{ fromCommits: false }], { takesPerOwn: 3 }).index].title, 'Take one');
});

test('a draft is below the bar on one low score or a low average, whatever the reader said', () => {
  const scores = (value, low = {}) => ({ verdict: 'publish', scores: { hook: value, take: value, funny: value, plain: value, spine: value, form: value, title: value, ...low } });
  assert.equal(belowBar(scores(4)), false);
  assert.equal(belowBar(scores(4, { funny: 2 })), true);
  assert.equal(belowBar(scores(3)), true);
});

const revision = (extra) =>
  revisionInput({
    today: { long: '26 December 2026', iso: '2026-12-26' },
    catalogue: [],
    categories: [{ id: 'ai', description: 'AI' }],
    projects: 'projects: []',
    samples: [],
    notes: 'Make it about greed.',
    research: 'The take: greed did it.',
    current: 'The post.',
    slug: 'a-post',
    feedback: { requests: ['Angrier.'] },
    limit: 900,
    ...extra,
  });

test('a rewrite starts again from the notes, and a touch-up changes what was asked', () => {
  assert.match(revision({ scope: 'rewrite' }), /written again, not touched up/);
  assert.doesNotMatch(revision({}), /written again, not touched up/);
});

test('a revision is told what Keith asked for before, and what changed', () => {
  const thread = [{ at: '2026-12-20T10:00:00.000Z', scope: 'touchup', request: 'Lose the hedging.', notes: [{ quote: 'It may be', note: 'Say it straight.' }], changes: ['Cut the caveats.'] }];
  const input = revision({ thread });
  assert.match(input, /<earlier_requests>/);
  assert.match(input, /2026-12-20 \(a touch-up\)\nAsked: Lose the hedging\.\nOn "It may be": Say it straight\.\nChanged:\n- Cut the caveats\./);
  assert.doesNotMatch(revision({}), /<earlier_requests>/);
});

test('what Keith did with a pitch is kept as one line a day, newest last', () => {
  const once = addPick('', '2026-12-26', 'Saved for later:  "A take" (take).');
  const twice = addPick(once, '2026-12-27', 'Asked for a fresh batch.');
  assert.match(twice, /^# What Keith did with the pitches/);
  assert.deepEqual(twice.trim().split('\n').slice(-2), ['- 2026-12-26: Saved for later: "A take" (take).', '- 2026-12-27: Asked for a fresh batch.']);
});
