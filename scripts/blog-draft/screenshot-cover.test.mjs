// Run with: node --test scripts/blog-draft/screenshot-cover.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { COVER_HEIGHT, COVER_WIDTH, coverBackdropSvg, coverLayout, coverOutlineSvg, coverWorthy } from '../../src/lib/screenshot-cover.mjs';
import { accent } from './cover.mjs';
import { coverShot, screenshotCover, shownImages } from './screenshot-cover.mjs';

const inside = (layout) => layout.x >= 0 && layout.y >= 0 && layout.x + layout.width <= COVER_WIDTH && layout.y + layout.height <= COVER_HEIGHT;

test('a wide screenshot is shown whole and centred', () => {
  const layout = coverLayout({ width: 2880, height: 1620 });
  assert.deepEqual(layout.source, { width: 2880, height: 1620 });
  assert.ok(inside(layout));
  assert.equal(layout.x, Math.round((COVER_WIDTH - layout.width) / 2));
  assert.ok(Math.abs(layout.width / layout.height - 2880 / 1620) < 0.01);
});

test('a squarish screenshot shows its top slice, wide', () => {
  const layout = coverLayout({ width: 1939, height: 1904 });
  assert.equal(layout.source.width, 1939);
  assert.ok(layout.source.height < 1904);
  assert.ok(Math.abs(layout.width / layout.height - 1.6) < 0.01);
  assert.ok(inside(layout));
});

test("a phone's screenshot is shown whole", () => {
  const layout = coverLayout({ width: 1170, height: 2532 });
  assert.deepEqual(layout.source, { width: 1170, height: 2532 });
  assert.ok(inside(layout));
});

test('a small image is not blown up past a quarter more', () => {
  const layout = coverLayout({ width: 400, height: 200 });
  assert.equal(layout.width, 500);
});

test('the cover is a 2048 by 1024 WebP', async () => {
  const shot = await sharp({ create: { width: 1200, height: 1100, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const cover = await screenshotCover(shot, '#8cd49c');
  const meta = await sharp(cover).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format], [COVER_WIDTH, COVER_HEIGHT, 'webp']);
  // The middle is the white screenshot and the corner is the dark ground
  const { data } = await sharp(cover).raw().toBuffer({ resolveWithObject: true });
  const pixel = (x, y) => [...data.subarray((y * COVER_WIDTH + x) * meta.channels, (y * COVER_WIDTH + x) * meta.channels + 3)];
  assert.ok(pixel(COVER_WIDTH / 2, COVER_HEIGHT / 2).every((value) => value > 240));
  assert.ok(pixel(8, 8).every((value) => value < 40));
});

test('the backdrop and the outline are the size of the cover and follow the layout', () => {
  const layout = coverLayout({ width: 1600, height: 900 });
  const backdrop = coverBackdropSvg(layout, '#79c0ff');
  assert.match(backdrop, new RegExp(`^<svg [^>]*width="${COVER_WIDTH}" height="${COVER_HEIGHT}"`));
  assert.match(backdrop, /#79c0ff/);
  assert.match(coverOutlineSvg(layout), new RegExp(`<rect x="${layout.x + 1}" y="${layout.y + 1}"`));
});

test('the images come in the order the body shows them', () => {
  const images = [{ name: 'b.webp' }, { name: 'a.webp' }, { name: 'unused.webp' }];
  assert.deepEqual(shownImages('Text ![x](./a.webp) more ![y](./b.webp)', images).map((image) => image.name), ['a.webp', 'b.webp']);
  assert.deepEqual(shownImages('No images here', images), []);
});

test('an avatar, an icon or a thin strip is not a screenshot worth a cover', () => {
  assert.equal(coverWorthy({ width: 512, height: 512 }), false);
  assert.equal(coverWorthy({ width: 1960, height: 497 }), false);
  assert.equal(coverWorthy({ width: 3000, height: 900 }), false);
  assert.equal(coverWorthy({ width: 2400, height: 1500 }), true);
  assert.equal(coverWorthy({ width: 980, height: 511 }), true);
  assert.equal(coverWorthy({ width: 720, height: 1600 }), true);
});

test('the cover comes from the first real screenshot the body shows', async () => {
  const picture = (width, height) => sharp({ create: { width, height, channels: 3, background: '#335577' } }).png().toBuffer();
  const images = [
    { name: 'avatar.png', data: await picture(512, 512) },
    { name: 'window.png', data: await picture(1600, 1000) },
    { name: 'later.png', data: await picture(2000, 1200) },
    { name: 'broken.png', data: Buffer.from('not an image') },
  ];
  const body = '![a](./broken.png) ![b](./avatar.png) ![c](./window.png) ![d](./later.png)';
  assert.equal((await coverShot(body, images)).name, 'window.png');
  assert.equal(await coverShot('![b](./avatar.png)', images), null);
  assert.equal(await coverShot('No images here', images), null);
});

test('a category colour comes from the blog\'s palette, with green for one it lacks', () => {
  const siteDir = fileURLToPath(new URL('../..', import.meta.url));
  assert.equal(accent(siteDir, 'purple'), '#d2a8ff');
  assert.equal(accent(siteDir, 'blue'), '#79c0ff');
  assert.equal(accent(siteDir, 'no-such-colour'), '#8cd49c');
});
