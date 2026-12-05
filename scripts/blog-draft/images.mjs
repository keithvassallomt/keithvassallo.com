// Screenshots and diagrams from Keith's public repositories, for a post's body. The model
// chooses them from what each repository's own docs show (list_images in github.mjs); this
// fetches the chosen files, re-encodes each as WebP at no more than 2,400 px a side, as the
// admin's own uploads are (src/admin/editor/images.js), which also drops any metadata, and
// names it the way the admin names an upload, so the editor and the site jobs treat it as one.

import sharp from 'sharp';

export const MAX_IMAGES = 6;
const MAX_SIZE = 2400;

// Words that ask for images. "Photo" is left out: Keith writes about photo apps, so it turns up
// in feedback that has nothing to do with the post's own images.
const IMAGE_WORDS = /\b(images?|imagery|screen ?shots?|screen ?grabs?|pictures?|pics|visuals?)\b/i;

/** Whether any of Keith's feedback asks for images, so a revision should look for some. */
export const asksForImages = (texts) => texts.some((text) => IMAGE_WORDS.test(text ?? ''));

/** A file name the admin's API accepts, from the image's own name plus a few random letters. */
export function imageName(source) {
  const base = source
    .split('/')
    .pop()
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  return `${base || 'image'}-${suffix}.webp`;
}

/**
 * Fetches and converts the images the model chose, up to MAX_IMAGES. One that can't be used
 * is left out with a note saying why, rather than failing the job.
 * @param {{ repo: string, path: string, alt: string, shows: string, section: string }[]} picks
 * @param {{ imageBytes: (repo: string, path: string) => Promise<Buffer> }} github
 * @param {Set<string>} taken file names the post already has
 * @returns {Promise<{ images: { name: string, data: Buffer, alt: string, shows: string, section: string, source: string }[], notes: string[] }>}
 */
export async function prepareImages(picks, github, taken = new Set()) {
  const images = [];
  const notes = [];
  const seen = new Set();
  for (const pick of picks ?? []) {
    if (images.length >= MAX_IMAGES) break;
    const source = `${pick.repo}/${pick.path}`;
    if (seen.has(source)) continue;
    seen.add(source);
    try {
      const bytes = await github.imageBytes(pick.repo, pick.path);
      const data = await sharp(bytes)
        .rotate()
        .resize({ width: MAX_SIZE, height: MAX_SIZE, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 85 })
        .toBuffer();
      let name = imageName(pick.path);
      while (taken.has(name)) name = imageName(pick.path);
      taken.add(name);
      images.push({ name, data, alt: pick.alt, shows: pick.shows, section: pick.section, source });
    } catch (error) {
      notes.push(`The image ${source} couldn't be used: ${error.message}`);
    }
  }
  if (images.length) console.log(`Images: ${images.map((image) => `${image.source} as ${image.name}`).join(', ')}`);
  return { images, notes };
}

/** The images as the writing stages see them: the file to reference and what it shows. */
export const imagesForPrompt = (images) =>
  images.map(({ name, alt, shows, section, source }) => ({ file: `./${name}`, alt, shows, suggested_section: section, from: source }));

/** The images the body references. */
export const imagesUsed = (body, images) => images.filter((image) => body.includes(`./${image.name}`));

/** A pick as the brief and the image search submit it. */
export const imagePickSchema = (description) => ({
  type: 'array',
  description,
  items: {
    type: 'object',
    properties: {
      repo: { type: 'string', description: 'Repository name under keithvassallomt' },
      path: { type: 'string', description: 'The image path list_images gave' },
      alt: { type: 'string', description: "Alt text describing what the image shows for someone who can't see it, starting from the docs' own" },
      shows: { type: 'string', description: 'What the image shows that the post describes' },
      section: { type: 'string', description: 'Where in the post it belongs' },
    },
    required: ['repo', 'path', 'alt', 'shows', 'section'],
    additionalProperties: false,
  },
});
