// The looks a drawn cover can have. Keith picks one in the admin's Settings, the API checks
// the choice against this list, and the AI job draws with it (scripts/blog-draft/cover.mjs).
// Each sits on the blog's dark page: a dark, uncluttered backdrop, with the scene brightly lit.

export const COVER_STYLES = {
  cartoon: {
    name: 'Cartoon',
    look: 'a bold editorial cartoon, hand-drawn: thick confident ink outlines, flat saturated colours with simple cel shading, and expressive characters with big, readable faces and body language. One clear gag, staged like a newspaper cartoon, with a few props drawn in loving detail',
  },
  comic: {
    name: 'Comic album',
    look: 'a single panel from a European comic album, in the clear-line style: clean even outlines, flat colour, no hatching, and characters with simple dot eyes caught mid-action. The props and the setting are tidy and precisely drawn, and the humour is deadpan',
  },
  clay: {
    name: 'Clay models',
    look: 'a still from a stop-motion animation made of modelling clay: chunky, slightly lopsided characters with thumbprints in the clay, handmade miniature props, and soft studio lighting with gentle shadows. It looks photographed on a small tabletop set',
  },
  flat: {
    name: 'Flat shapes',
    look: 'a flat, modern editorial illustration with subtle grain, simple geometric shapes and generous negative space. Calm and quietly playful rather than dramatic',
  },
};

// Keith's pick of the four, from candidates drawn on 26 December 2026
export const DEFAULT_COVER_STYLE = 'clay';
