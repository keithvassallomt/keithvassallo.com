// Images from the editor: shrunk and re-encoded in the browser, then uploaded straight to the
// admin's bucket. Re-encoding through a canvas also drops the photo's metadata, so a phone
// picture's location never leaves the phone. A screenshot can also be made into a cover here,
// on the same backdrop the AI job uses (src/lib/screenshot-cover.mjs).
import { COVER_HEIGHT, COVER_WIDTH, coverBackdropSvg, coverLayout, coverOutlineSvg } from '../../lib/screenshot-cover.mjs';
import { api } from '../api.js';

const MAX_SIZE = 2400;

/** Draws the file at no more than 2,400 px a side and encodes it as WebP (JPEG where unsupported). */
export async function prepareImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIZE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await encode('image/webp', 0.85);
  if (webp?.type === 'image/webp') return { blob: webp, extension: 'webp' };
  return { blob: await encode('image/jpeg', 0.88), extension: 'jpg' };
}

/** Encodes a canvas as WebP, or as JPEG where the browser can't. */
async function encoded(canvas) {
  const encode = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await encode('image/webp', 0.88);
  if (webp?.type === 'image/webp') return { blob: webp, extension: 'webp' };
  return { blob: await encode('image/jpeg', 0.9), extension: 'jpg' };
}

/** An SVG as an image a canvas can draw. */
function svgImage(markup) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("the cover's backdrop couldn't be drawn"));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  });
}

/**
 * A cover made from a screenshot: the image with rounded corners on the blog's dark ground,
 * with a glow in the category's colour (`accent`, a hex value) behind it.
 */
export async function screenshotCover(source, accent) {
  const bitmap = await createImageBitmap(source);
  const layout = coverLayout({ width: bitmap.width, height: bitmap.height });
  const canvas = document.createElement('canvas');
  canvas.width = COVER_WIDTH;
  canvas.height = COVER_HEIGHT;
  const context = canvas.getContext('2d');
  context.drawImage(await svgImage(coverBackdropSvg(layout, accent)), 0, 0, COVER_WIDTH, COVER_HEIGHT);
  context.save();
  context.beginPath();
  if (context.roundRect) context.roundRect(layout.x, layout.y, layout.width, layout.height, layout.radius);
  else context.rect(layout.x, layout.y, layout.width, layout.height);
  context.clip();
  context.drawImage(bitmap, 0, 0, layout.source.width, layout.source.height, layout.x, layout.y, layout.width, layout.height);
  context.restore();
  bitmap.close();
  context.drawImage(await svgImage(coverOutlineSvg(layout)), 0, 0, COVER_WIDTH, COVER_HEIGHT);
  return encoded(canvas);
}

/** A file name the API accepts, from the original name plus a few random letters. */
export function imageName(file, extension) {
  const base = file.name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base || 'image'}-${suffix}.${extension}`;
}

export async function uploadImage(postId, blob, name) {
  const { url } = await api(`/posts/${postId}/images`, { method: 'POST', body: { name, type: blob.type } });
  const response = await fetch(url, { method: 'PUT', headers: { 'content-type': blob.type }, body: blob });
  if (!response.ok) throw new Error(`The image didn't upload (${response.status})`);
  return name;
}
