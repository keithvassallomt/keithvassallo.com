// Builds a cover from a real screenshot, with sharp: the layout is src/lib/screenshot-cover.mjs,
// which the admin's Details panel also draws from, in the browser.

import sharp from 'sharp';
import { COVER_HEIGHT, COVER_WIDTH, coverBackdropSvg, coverLayout, coverMaskSvg, coverOutlineSvg, coverWorthy } from '../../src/lib/screenshot-cover.mjs';

/**
 * @param {Buffer} image the screenshot, in any format sharp reads
 * @param {string} accent the category's colour, as a hex value
 * @returns {Promise<Buffer>} a 2048x1024 WebP
 */
export async function screenshotCover(image, accent) {
  // Turned the right way up first, so the sizes below are the ones a viewer sees
  const upright = await sharp(image).rotate().png().toBuffer();
  const { width, height } = await sharp(upright).metadata();
  if (!width || !height) throw new Error("the screenshot's size couldn't be read");
  const layout = coverLayout({ width, height });
  const shot = await sharp(upright)
    .extract({ left: 0, top: 0, width: layout.source.width, height: layout.source.height })
    .resize(layout.width, layout.height, { fit: 'fill' })
    .composite([{ input: Buffer.from(coverMaskSvg(layout)), blend: 'dest-in' }])
    .png()
    .toBuffer();
  return sharp(Buffer.from(coverBackdropSvg(layout, accent)))
    .resize(COVER_WIDTH, COVER_HEIGHT)
    .composite([
      { input: shot, left: layout.x, top: layout.y },
      { input: Buffer.from(coverOutlineSvg(layout)), left: 0, top: 0 },
    ])
    .webp({ quality: 88 })
    .toBuffer();
}

/** The images the body shows, in the order it shows them. */
export const shownImages = (body, images) =>
  images
    .map((image) => ({ image, at: body.indexOf(`./${image.name}`) }))
    .filter((entry) => entry.at !== -1)
    .sort((a, b) => a.at - b.at)
    .map((entry) => entry.image);

/**
 * The image a showcase's cover is made from: the first one its body shows that is a real
 * screenshot (coverWorthy), or null when there is none and the cover is drawn instead.
 * @param {{ name: string, data: Buffer }[]} images
 */
export async function coverShot(body, images) {
  for (const image of shownImages(body, images)) {
    try {
      const { width, height } = await sharp(image.data).metadata();
      if (width && height && coverWorthy({ width, height })) return image;
    } catch {
      // Not an image sharp reads, so not a cover either
    }
  }
  return null;
}
