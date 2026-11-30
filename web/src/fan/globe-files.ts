// The globe's sibling files' names (vite.config.ts emits them next to index.html; pages.yml stages them). Their own
// module, imported by the page (Globe.tsx asks for them, ToLaD#605) and the build alone, never by the drawing chunk
// (globe-draw.ts): a module both imported would land in the page and the chunk would import it from there.

/** Every species' range cells and the land (globe-data.ts GlobeData). */
export const GLOBE_FILE = 'globe.json';
/** The reptiles' cells (ToLaD#601): `{ ranges }` alone, every range `[current]` (or `[current, "Parent"]`, ToLaD#606), on globe.json's grid. */
export const REPTILES_FILE = 'globe-reptiles.json';
