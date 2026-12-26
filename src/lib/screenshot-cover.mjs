// A cover made from a real screenshot, for posts that show off an app: the screenshot with
// rounded corners and a shadow, on the blog's dark ground, with a glow in the category's
// colour behind it. No image model is involved, so it costs nothing and never invents an
// interface.
//
// Two things draw it from the same layout and the same backdrop: the AI job, with sharp
// (scripts/blog-draft/screenshot-cover.mjs), and the admin's Details panel, on a canvas in
// the browser (src/admin/editor/images.js).

export const COVER_WIDTH = 2048;
export const COVER_HEIGHT = 1024;
const GROUND = '#0b0d12';
const BORDER = '#262c37';
// The most of the cover the screenshot may fill. Cards crop the cover narrower, so the
// sides are left clear.
const MAX_WIDTH = 1480;
const MAX_HEIGHT = 800;
const RADIUS = 22;
// A screenshot narrower than this shows its top slice at this shape, so a squarish window
// fills the cover instead of sitting in the middle of it. One as tall as a phone's is shown whole.
const WIDE = 1.6;
const PHONE = 0.8;
// A small image is enlarged this much at most, since more than that looks soft
const MAX_ENLARGE = 1.25;
// What the AI job takes for a screenshot worth a cover: big enough to stay sharp, and not a
// thin strip. An avatar, an icon or a cropped status bar fails, and the cover is drawn instead.
const MIN_LONG_SIDE = 900;
const MIN_SHORT_SIDE = 500;
const WIDEST = 2.6;

export const coverWorthy = ({ width, height }) =>
  Math.max(width, height) >= MIN_LONG_SIDE && Math.min(width, height) >= MIN_SHORT_SIDE && width / height <= WIDEST;

/**
 * Where the screenshot sits on the cover, from its own size. `source` is the part of it
 * that shows, measured from its top left corner.
 */
export function coverLayout({ width, height }) {
  const shape = width / height;
  const source = shape >= WIDE || shape < PHONE ? { width, height } : { width, height: Math.round(width / WIDE) };
  const scale = Math.min(MAX_WIDTH / source.width, MAX_HEIGHT / source.height, MAX_ENLARGE);
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  return { x: Math.round((COVER_WIDTH - w) / 2), y: Math.round((COVER_HEIGHT - h) / 2), width: w, height: h, radius: RADIUS, source };
}

const svg = (inner, width = COVER_WIDTH, height = COVER_HEIGHT) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${inner}</svg>`;

/** The ground, the glow and the screenshot's shadow. */
function backdrop({ x, y, width, height, radius }, accent) {
  return `<defs>
  <radialGradient id="glow" cx="50%" cy="48%" r="60%">
    <stop offset="0" stop-color="${accent}" stop-opacity="0.38"/>
    <stop offset="0.55" stop-color="${accent}" stop-opacity="0.1"/>
    <stop offset="1" stop-color="${accent}" stop-opacity="0"/>
  </radialGradient>
  <filter id="soft" x="-25%" y="-25%" width="150%" height="160%"><feGaussianBlur stdDeviation="30"/></filter>
</defs>
<rect width="${COVER_WIDTH}" height="${COVER_HEIGHT}" fill="${GROUND}"/>
<rect width="${COVER_WIDTH}" height="${COVER_HEIGHT}" fill="url(#glow)"/>
<rect x="${x + 10}" y="${y + 34}" width="${width - 20}" height="${height}" rx="${radius}" fill="#000" opacity="0.65" filter="url(#soft)"/>`;
}

const outline = ({ x, y, width, height, radius }) =>
  `<rect x="${x + 1}" y="${y + 1}" width="${width - 2}" height="${height - 2}" rx="${radius}" fill="none" stroke="${BORDER}" stroke-width="2"/>`;

/** The cover without its screenshot, for the screenshot to be put on. */
export const coverBackdropSvg = (layout, accent) => svg(backdrop(layout, accent));

/** The line round the screenshot, drawn over it. */
export const coverOutlineSvg = (layout) => svg(outline(layout));

/** A white rounded rectangle the size of the screenshot, to cut its corners with. */
export const coverMaskSvg = ({ width, height, radius }) => svg(`<rect width="${width}" height="${height}" rx="${radius}" fill="#fff"/>`, width, height);
