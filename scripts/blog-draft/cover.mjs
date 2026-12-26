// Generates a draft's cover illustration with the OpenAI Images API: a literal, funny scene
// that shows the post's joke, in one of the house styles (src/lib/cover-styles.mjs). Logos, interfaces, screenshots
// and real people are ruled out, since a generated one could pass for real. Wording appears
// only where the scene gives it in double quotes, such as a slogan on a T-shirt.
// Keith can also have his own direction replace the house style for a cover; the rules still
// apply. A post that shows off an app gets a real screenshot instead (screenshot-cover.mjs).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { COVER_STYLES, DEFAULT_COVER_STYLE } from '../../src/lib/cover-styles.mjs';
import { generateImage } from './openai.mjs';

export { COVER_STYLES, DEFAULT_COVER_STYLE };

export const COVER_FILE = 'cover.webp';
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare';

/** The hex value of a category colour, read from the blog's own palette. */
export function accent(siteDir, color) {
  const palette = readFileSync(path.join(siteDir, 'src/styles/blog-palette.css'), 'utf8');
  return new RegExp(`--c-${color}:\\s*(#[0-9a-f]{6})`, 'i').exec(palette)?.[1] ?? '#8cd49c';
}

const QUOTED = /"[^"]+"|\u201c[^\u201d]+\u201d/;

/** The prompt for a cover. Exported so the styles can be tried side by side. */
export function coverPrompt({ title, idea, accentColor, style = DEFAULT_COVER_STYLE, houseStyle = true }) {
  // Wording is drawn only when the scene itself quotes it
  const rule = QUOTED.test(idea)
    ? 'The only text in the image is the wording the scene gives in quotation marks, spelled exactly as written, on the object the scene puts it on. No other text, letters or numbers, and no logos, brand marks, user interfaces, screenshots or real people.'
    : 'Do not include any text, letters, numbers, logos, brand marks, user interfaces, screenshots or real people.';
  const crop = 'Keep the characters and the gag near the centre, since the image is also cropped to a narrower card.';
  if (!houseStyle) {
    return `A wide cover image for a blog post titled "${title}".

Scene, including its style: ${idea}

${crop}

${rule}`;
  }
  const look = (COVER_STYLES[style] ?? COVER_STYLES[DEFAULT_COVER_STYLE]).look;
  return `A wide cover illustration for a blog post titled "${title}". It shows the post's joke as a scene, so that someone who hasn't read the post smiles at it.

Scene: ${idea}

Style: ${look}. Draw the scene literally: the characters, what they are doing and the props, with nothing abstract or symbolic. The backdrop is dark and uncluttered (deep blue-black, #0b0d12 to #12161d), because the image sits on a dark page, and the characters and props are brightly lit and colourful, with ${accentColor} as the standout colour. ${crop}

${rule}`;
}

/**
 * Without `houseStyle`, the scene alone sets the look.
 * @returns {Promise<Buffer>} a 2048x1024 WebP
 */
export function generateCover({ siteDir, title, idea, color, style = DEFAULT_COVER_STYLE, houseStyle = true }) {
  return generateImage({
    model: IMAGE_MODEL,
    prompt: coverPrompt({ title, idea, accentColor: accent(siteDir, color), style, houseStyle }),
    size: '2048x1024',
    quality: 'high',
    output_format: 'webp',
    output_compression: 85,
  });
}
