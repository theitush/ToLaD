// The range globe's drawing (ToLaD#267), d3-geo on a 2D canvas, with the data it draws (globe-data.ts). Its own
// chunk (globe-draw.js beside the page, like globe.json), imported by Globe.tsx when a card first shows a range, so the
// default page carries none of it. It imports nothing the page has (no React), so the chunk stands alone.

import { geoDistance, geoGraticule10, geoOrthographic, geoPath, type GeoPermissibleObjects, type GeoProjection } from 'd3-geo';
import type { MultiPolygon } from 'geojson';
import { landShape, type GlobeData, type SpeciesRange } from './globe-data';

export { RANGE_MAPS, globeData, loadGlobe, loadReptiles, reptilesIn, speciesRange } from './globe-data';

export const GLOBE_COLORS = {
  ocean: '#0b1a24',
  rim: 'rgba(160, 200, 220, 0.28)',
  graticule: 'rgba(150, 190, 210, 0.07)',
  land: '#34413b',
  coast: 'rgba(190, 210, 200, 0.22)',
  lost: '#8b938e',
  cur: '#3fd286',
  /** The ring round a range too small to find (ToLaD#605): the range's green. */
  ring: '#3fd286',
};

let land: { d: GlobeData; shape: MultiPolygon } | null = null;
function landOf(d: GlobeData): MultiPolygon {
  if (land?.d !== d) land = { d, shape: landShape(d) };
  return land.shape;
}

/**
 * Tiny ranges ringed (ToLaD#605). A range whose area at this globe's size is below a mark that reads (MARK_PX across:
 * 6 CSS px, about 1 mm on a phone) is a speck one has to hunt for, so it gets the range atlases' small-range symbol: a
 * circle round it. One rule from the projected size, the same for every species and every globe (the card's, the one
 * alone): the area is the range's own at this scale, its cells' equal area times the globe's radius squared, as it
 * draws facing the viewer, so a ring never comes and goes as the globe turns. Its specks within a ring's width of one
 * another share one ring; specks on the far side get none.
 */
export const MARK_PX = 6;
/** The ring's smallest radius and its gap round the range it marks (CSS px). */
const RING_R = 7;
const RING_GAP = 3;

type Box = [x0: number, y0: number, x1: number, y1: number];

/** The rings round `r`'s current range on this projection, in its units (`unit` of them per CSS px): [x, y, radius]. */
export function rangeRings(proj: GeoProjection, d: GlobeData, r: SpeciesRange, unit: number): [number, number, number][] {
  const g = d.grid;
  const rad = Math.PI / 180;
  // (Equal-area cells: any row's area, in steradians; times the radius squared, in CSS px, its area facing the viewer.)
  const cell = (Math.sin(g.lat[0] * rad) - Math.sin(g.lat[1] * rad)) * ((2 * Math.PI) / g.cols);
  const k = proj.scale() / unit;
  if (!r.cur || r.cur * cell * k * k >= Math.PI * (MARK_PX / 2) ** 2) return [];
  // Each run of cells (a rectangle of curShape): the box of its vertices on the near side, on screen.
  const [lam, phi] = proj.rotate();
  const face: [number, number] = [-lam, -phi];
  const boxes: Box[] = [];
  for (const [ring] of r.curShape.coordinates) {
    const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const v of ring as [number, number][]) {
      if (geoDistance(v, face) >= Math.PI / 2) continue;
      const [x, y] = proj(v)!;
      b[0] = Math.min(b[0], x);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x);
      b[3] = Math.max(b[3], y);
    }
    if (b[0] <= b[2]) boxes.push(b);
  }
  // Boxes nearer each other than a ring's width share one ring (single linkage, each group its boxes' box).
  const near = 2 * RING_R * unit;
  let groups: Box[] = [];
  for (const b of boxes) {
    const gap = (o: Box) => Math.max(o[0] - b[2], b[0] - o[2], o[1] - b[3], b[1] - o[3]);
    const u: Box = [...b];
    for (const o of groups.filter((o) => gap(o) < near)) {
      u[0] = Math.min(u[0], o[0]);
      u[1] = Math.min(u[1], o[1]);
      u[2] = Math.max(u[2], o[2]);
      u[3] = Math.max(u[3], o[3]);
    }
    groups = [...groups.filter((o) => gap(o) >= near), u];
  }
  return groups.map(([x0, y0, x1, y1]) => [(x0 + x1) / 2, (y0 + y1) / 2, Math.max(RING_R * unit, Math.hypot(x1 - x0, y1 - y0) / 2 + RING_GAP * unit)]);
}

/**
 * Draws the globe of `r` on `ctx`, `size` px square, the globe's centre turned to [lon, lat] = `rot`; `unit` is how many
 * of ctx's px make a CSS px on screen (the rings are sized in CSS px). Exported for the tests (a recording context
 * counts what is filled and stroked).
 */
export function drawGlobe(ctx: CanvasRenderingContext2D, d: GlobeData, r: SpeciesRange, size: number, rot: [number, number], unit = 1): void {
  const proj = geoOrthographic()
    .scale(size / 2 - 1)
    .translate([size / 2, size / 2])
    .rotate([-rot[0], -rot[1]])
    .precision(0.5);
  const path = geoPath(proj, ctx);
  const fill = (o: GeoPermissibleObjects, color: string) => {
    ctx.beginPath();
    path(o);
    ctx.fillStyle = color;
    ctx.fill();
  };
  ctx.clearRect(0, 0, size, size);
  fill({ type: 'Sphere' }, GLOBE_COLORS.ocean);
  ctx.beginPath();
  path(geoGraticule10());
  ctx.strokeStyle = GLOBE_COLORS.graticule;
  ctx.lineWidth = 1;
  ctx.stroke();
  const ls = landOf(d);
  fill(ls, GLOBE_COLORS.land);
  // (A range of today alone, GARD's reptiles: none lost, nothing grey, ToLaD#601.)
  if (r.lost) fill(r.lostShape, GLOBE_COLORS.lost);
  if (r.cur) fill(r.curShape, GLOBE_COLORS.cur);
  ctx.beginPath();
  path(ls);
  ctx.strokeStyle = GLOBE_COLORS.coast;
  ctx.lineWidth = 0.75;
  ctx.stroke();
  const rings = rangeRings(proj, d, r, unit);
  if (rings.length) {
    ctx.beginPath();
    for (const [x, y, rr] of rings) {
      ctx.moveTo(x + rr, y);
      ctx.arc(x, y, rr, 0, 2 * Math.PI);
    }
    ctx.strokeStyle = GLOBE_COLORS.ring;
    ctx.lineWidth = 1.5 * unit;
    ctx.stroke();
  }
  ctx.beginPath();
  path({ type: 'Sphere' });
  ctx.strokeStyle = GLOBE_COLORS.rim;
  ctx.lineWidth = 1;
  ctx.stroke();
}
