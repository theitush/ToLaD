import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { RangeMap, SpeciesCard } from './FanApp';
import type { ReactElement, ReactNode } from 'react';
import { Alone, AloneView } from './Alone';
import { loadGlobeCode, RangeGlobe } from './Globe';
import { hookHarness } from './hookharness';
import { drawGlobe, GLOBE_COLORS, MARK_PX } from './globe-draw';
import { globeData, loadGlobe, loadReptiles, reptilesIn, speciesRange, unpackRuns, type GlobeData } from './globe-data';
import { FELIDAE } from './panthera';

const here = dirname(fileURLToPath(import.meta.url));
const DATA = resolve(here, '..', '..', '..', 'data', 'mammals');
const AMNIOTES = resolve(here, '..', '..', '..', 'data', 'amniotes');

// What vite.config.ts globeJson() serves as globe.json.
beforeAll(async () => {
  await loadGlobe(async () => {
    const r = JSON.parse(readFileSync(join(DATA, 'ranges.json'), 'utf8'));
    const land = JSON.parse(readFileSync(join(here, 'globe-land.json'), 'utf8'));
    return { grid: r.grid, land, ranges: r.ranges } as GlobeData;
  });
  await loadGlobeCode(); // what a card does first: the drawing chunk, the data (already in, here)
});

/**
 * A 2D context that records what is filled: per fill, its colour and how many rings were drawn into it; and per stroke
 * of circles (arcs: the rings round a tiny range, ToLaD#605), its colour and the circles [x, y, radius].
 */
function recorder() {
  const fills: { color: string; rings: number }[] = [];
  const circles: { color: string; at: number[][] }[] = [];
  let rings = 0;
  let arcs: number[][] = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    clearRect() {},
    beginPath: () => {
      rings = 0;
      arcs = [];
    },
    moveTo: () => rings++,
    lineTo() {},
    closePath() {},
    arc: (x: number, y: number, r: number) => {
      rings++;
      arcs.push([x, y, r]);
    },
    fill() {
      fills.push({ color: ctx.fillStyle, rings });
    },
    stroke() {
      if (arcs.length) circles.push({ color: ctx.strokeStyle, at: arcs });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, circles };
}

// The living cats only the Mammal Diversity Database gives (ToLaD#278: split or described since Upham 2019): COMBINE has no
// generation length for them (allometric), PHYLACINE no range, and the Red List has assessed only Felis lybica (the rest NE).
const MDD_CATS = ['Felis lybica', 'Prionailurus javanensis', 'Leopardus braccatus', 'Leopardus pajeros', 'Leopardus fasciatus', 'Leopardus garleppi', 'Leopardus pardinoides'];

describe('range globe data (ToLaD#267)', () => {
  it('decodes the run-length cells', () => {
    expect(unpackRuns([])).toEqual([]);
    expect(unpackRuns([0, 3, 356, 2])).toEqual([0, 1, 2, 359, 360]);
  });

  it("the lion: PHYLACINE's 496 current cells, the rest of its natural range lost, facing Africa", () => {
    const r = speciesRange('Panthera leo')!;
    expect(r.cur).toBe(496);
    const raw = globeData()!.ranges['Panthera leo'];
    const cur = new Set(unpackRuns(raw[0]));
    expect(r.lost).toBe(unpackRuns(raw[1] as number[]).filter((i) => !cur.has(i)).length);
    expect(r.lost).toBeGreaterThan(2000);
    expect(r.centre[0]).toBeGreaterThan(0);
    expect(r.centre[0]).toBeLessThan(60);
    expect(r.centre[1]).toBeGreaterThan(-10);
    expect(r.centre[1]).toBeLessThan(40);
    expect(r.curShape.coordinates.length).toBeGreaterThan(20); // runs of cells, not single cells
    expect(r.curShape.coordinates.length).toBeLessThan(r.cur);
  });

  it('an extinct species has only the range it lost', () => {
    const r = speciesRange('Mammuthus primigenius')!;
    expect(r.cur).toBe(0);
    expect(r.lost).toBe(3294);
    expect(r.centre[1]).toBeGreaterThan(40); // the mammoth steppe
  });

  it('no PHYLACINE map, no range', () => {
    expect(speciesRange('Not a species')).toBeNull();
  });

  it('draws ocean, land, the range lost and the current range, in that order', () => {
    const d = globeData()!;
    const r = speciesRange('Panthera leo')!;
    const { ctx, fills } = recorder();
    drawGlobe(ctx, d, r, 240, r.centre);
    expect(fills.map((f) => f.color)).toEqual([GLOBE_COLORS.ocean, GLOBE_COLORS.land, GLOBE_COLORS.lost, GLOBE_COLORS.cur]);
    expect(fills[2].rings).toBeGreaterThan(50);
    expect(fills[3].rings).toBeGreaterThan(20);
    // The far side is clipped: turned to the Pacific, none of the lion's current range shows.
    const back = recorder();
    drawGlobe(back.ctx, d, r, 240, [-160, 0]);
    expect(back.fills.find((f) => f.color === GLOBE_COLORS.cur)?.rings ?? 0).toBe(0);
    // The mammoth: no current range to fill.
    const m = recorder();
    drawGlobe(m.ctx, d, speciesRange('Mammuthus primigenius')!, 240, [90, 60]);
    expect(m.fills.map((f) => f.color)).toEqual([GLOBE_COLORS.ocean, GLOBE_COLORS.land, GLOBE_COLORS.lost]);
  });
});

describe('range globe in the card (ToLaD#267)', () => {
  const w = {
    range: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/M.svg/500px-M.svg.png',
    rangeFile: 'https://commons.wikimedia.org/wiki/File:M.svg',
  };

  it("the lion's card shows the globe under the name, with its credit, not the Wikimedia map", () => {
    const lion = FELIDAE.species.find((s) => s.sci === 'Panthera leo')!;
    const html = renderToStaticMarkup(<SpeciesCard sp={lion} onClose={() => {}} />);
    expect(html.indexOf('class="globe"')).toBeGreaterThan(html.indexOf('class="t"'));
    expect(html).toContain('<canvas');
    expect(html).toContain('Range · PHYLACINE 1.2');
    expect(html).not.toContain('class="range');
  });

  it('credits the map drawn, never PHYLACINE before a range is in: a bird on the amniotes page (ToLaD#615)', () => {
    // (The pink-headed duck: no range in globe.json, the reptiles' file asked for: the globe still loading.)
    const html = renderToStaticMarkup(<RangeGlobe sci="Rhodonessa caryophyllacea" tree="amniotes" />);
    expect(html).not.toContain('PHYLACINE');
    expect(html).not.toContain('GARD');
    expect(html).toMatch(/<span class="cap">Range(<\/span>| not known)/);
  });

  it("a tap on the globe shows it alone, facing as the card's was turned; a tap there closes it (ToLaD#506)", () => {
    const { render } = hookHarness();
    type AloneProps = { credit: ReactNode; onClose: () => void; children: ReactNode };
    type Canvas = ReactElement<{ onTap: () => void; onTurn?: (r: [number, number]) => void; start?: [number, number] | null }>;
    type Fig = ReactElement<{ className: string; children: [Canvas, ReactElement, ReactElement<AloneProps> | false] }>;
    const globe = () => render(() => RangeGlobe({ sci: 'Panthera leo' })) as Fig;
    expect(globe().props.children[2]).toBe(false);
    const card = globe().props.children[0];
    card.props.onTurn!([30, 5]); // turned in the card
    card.props.onTap(); // a tap: alone
    const alone = globe().props.children[2] as ReactElement<AloneProps>;
    expect(alone.type).toBe(Alone);
    expect(globe().props.className).toBe('globe');
    expect((alone.props.children as Canvas).props.start).toEqual([30, 5]);
    // The globe and its credit, nothing of the card.
    const html = renderToStaticMarkup(<AloneView {...alone.props} />);
    expect(html).toMatch(/^<div class="alone"><div class="alone-it"><canvas><\/canvas><\/div><div class="alone-credit"><a [^>]*>Range · PHYLACINE 1.2<\/a><\/div><\/div>$/);
    alone.props.onClose(); // a tap on it (no history here): back to the card
    expect(globe().props.children[2]).toBe(false);
  });

  it('a species split since PHYLACINE draws the range before the split, and its credit says whose (ToLaD#486)', () => {
    expect(speciesRange('Panthera leo')!.from).toBeUndefined();
    const r = speciesRange('Loxodonta cyclotis')!;
    expect(r.from).toBe('Loxodonta africana');
    expect(r.cur).toBe(speciesRange('Loxodonta africana')!.cur);
    const html = renderToStaticMarkup(<RangeGlobe sci="Loxodonta cyclotis" />);
    expect(html).toContain('<canvas');
    expect(html).toContain('Range of <i>Loxodonta africana</i> before the split · PHYLACINE 1.2'); // 1.2 never wraps alone
  });

  it('a species PHYLACINE has no map of falls back to the Wikimedia map, or to the bare globe (ToLaD#492)', () => {
    const fb = renderToStaticMarkup(<RangeGlobe sci="Not a species" fallback={(none) => <RangeMap w={w} none={none} />} />);
    expect(fb).toContain('class="range loading"');
    expect(fb).toContain(`src="${w.range}"`);
    expect(fb).not.toContain('globe');
    const bare = '<figure class="globe none"><canvas></canvas><span class="cap">Range not known</span></figure>';
    expect(renderToStaticMarkup(<RangeGlobe sci="Not a species" />)).toBe(bare);
    // The map failing: the bare globe in its box.
    expect(renderToStaticMarkup(<RangeGlobe sci="Not a species" fallback={(none) => <RangeMap w={w} initial="failed" none={none} />} />)).toBe(bare);
  });

  it("a placeholder map is no range: 'Range not known', not the Wikimedia map (ToLaD#507)", () => {
    const bare = '<figure class="globe none"><canvas></canvas><span class="cap">Range not known</span></figure>';
    for (const sci of ['Gerbillus agag', 'Oryzomys curasoae', 'Rhinopoma macinnesi']) {
      expect(globeData()!.ranges[sci]).toEqual([[], []]);
      expect(renderToStaticMarkup(<RangeGlobe sci={sci} fallback={(none) => <RangeMap w={w} none={none} />} />)).toBe(bare);
    }
  });

  it("the night monkeys: Colombia is A. jorgehernandezi's, green, and nothing of the move grey (ToLaD#507)", () => {
    const z = speciesRange('Aotus zonalis')!;
    const j = speciesRange('Aotus jorgehernandezi')!;
    expect([z.cur, z.lost, j.cur, j.lost]).toEqual([20, 0, 25, 0]);
    const zc = new Set(unpackRuns(globeData()!.ranges['Aotus zonalis'][0]));
    // 22 cells of Colombia are A. jorgehernandezi's alone; 3 at the border both maps hold
    expect(unpackRuns(globeData()!.ranges['Aotus jorgehernandezi'][0]).filter((i) => !zc.has(i)).length).toBe(22);
  });

  it('a card with neither picture nor range shows both boxes, saying what is missing (ToLaD#492)', () => {
    const lion = FELIDAE.species.find((s) => s.sci === 'Panthera leo')!;
    const html = renderToStaticMarkup(<SpeciesCard sp={{ ...lion, sci: 'Not a species', common: 'Nothing' }} onClose={() => {}} />);
    expect(html).toContain('<div class="media"><figure class="pic stub">');
    expect(html).toContain('No photo');
    expect(html).toContain('class="globe none"');
    expect(html).toContain('Range not known');
  });

  it('nearly every living cat has a globe', () => {
    // (The fossil cats are in the cat list too, ToLaD#279, #607: no range map is drawn for them.)
    const cats = FELIDAE.species.filter((s) => !s.extinct && !MDD_CATS.includes(s.sci));
    const n = cats.filter((s) => speciesRange(s.sci)).length;
    expect(n).toBeGreaterThan(cats.length * 0.9);
  });
});

describe('the reptiles: GARD 1.7, today only (ToLaD#601)', () => {
  const w = {
    range: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/M.svg/500px-M.svg.png',
    rangeFile: 'https://commons.wikimedia.org/wiki/File:M.svg',
  };
  const croc = 'Crocodylus niloticus';

  it("not in globe.json: the mammals' page falls back as before; the amniotes' asks for the reptiles' file, its disc loading", () => {
    expect(reptilesIn()).toBe(false);
    expect(speciesRange(croc)).toBeNull();
    const fb = renderToStaticMarkup(<RangeGlobe sci={croc} tree="mammals" fallback={(none) => <RangeMap w={w} none={none} />} />);
    expect(fb).toContain('class="range loading"');
    const amn = renderToStaticMarkup(<RangeGlobe sci={croc} tree="amniotes" fallback={(none) => <RangeMap w={w} none={none} />} />);
    expect(amn).toMatch(/^<figure class="globe loading"><div class="disc"><\/div>/);
    expect(amn).not.toContain('class="range');
  });

  it("once in: a reptile's range is today's alone, drawn green with nothing grey, its credit GARD's", async () => {
    const lion = speciesRange('Panthera leo');
    const lionCells = globeData()!.ranges['Panthera leo'];
    await loadReptiles(async () => JSON.parse(readFileSync(join(AMNIOTES, 'ranges.json'), 'utf8')));
    expect(reptilesIn()).toBe(true);
    // The mammals' ranges as they were.
    expect(globeData()!.ranges['Panthera leo']).toBe(lionCells);
    expect(speciesRange('Panthera leo')).toEqual(lion);
    const raw = globeData()!.ranges[croc];
    expect(raw).toHaveLength(1);
    const r = speciesRange(croc)!;
    expect(r.today).toBe(true);
    expect(r.lost).toBe(0);
    expect(r.cur).toBe(unpackRuns(raw[0]).length);
    expect(r.cur).toBeGreaterThan(1000);
    expect(r.centre[0]).toBeGreaterThan(0); // Africa
    expect(r.centre[0]).toBeLessThan(50);
    const { ctx, fills } = recorder();
    drawGlobe(ctx, globeData()!, r, 240, r.centre);
    expect(fills.map((f) => f.color)).toEqual([GLOBE_COLORS.ocean, GLOBE_COLORS.land, GLOBE_COLORS.cur]);
    const html = renderToStaticMarkup(<RangeGlobe sci={croc} tree="amniotes" fallback={(none) => <RangeMap w={w} none={none} />} />);
    expect(html).toMatch(/^<figure class="globe"><canvas><\/canvas><a href="https:\/\/doi.org\/10.1038\/s41559-017-0332-2"[^>]*>Range today · GARD\u00a01.7<\/a><\/figure>$/);
    // A mammal's card on the amniotes' page: PHYLACINE's, as on the mammals'.
    expect(renderToStaticMarkup(<RangeGlobe sci="Panthera leo" tree="amniotes" />)).toBe(renderToStaticMarkup(<RangeGlobe sci="Panthera leo" />));
    // A species no source maps (a bird) falls back once the file is in.
    const bird = renderToStaticMarkup(<RangeGlobe sci="Struthio camelus" tree="amniotes" fallback={(none) => <RangeMap w={w} none={none} />} />);
    expect(bird).toContain('class="range loading"');
    for (const sci of ['Aldabrachelys gigantea', 'Varanus komodoensis', 'Sphenodon punctatus']) expect(speciesRange(sci)?.today, sci).toBe(true);
  });

  it('a reptile GARD does not map: another published map, today only, credited as its own (ToLaD#635)', () => {
    for (const [sci, name, url, least] of [
      ['Chelonia mydas', 'FAO', 'https://www.fao.org/fishery/geoserver/factsheets/species.html', 10000],
      ['Dermochelys coriacea', 'IUCN Red List\u00a02022', 'https://www.iucnredlist.org/resources/spatial-data-download', 10000],
      ['Natator depressus', 'FAO', 'https://www.fao.org/fishery/geoserver/factsheets/species.html', 100],
      ['Rhinophis melanoleucus', 'Shinde et al.\u00a02026', 'https://doi.org/10.5281/zenodo.19173224', 0],
      ['Hydrophis platurus', 'IUCN Red List\u00a02022', 'https://www.iucnredlist.org/resources/spatial-data-download', 1000],
    ] as const) {
      const r = speciesRange(sci)!;
      expect(r.today, sci).toBe(true);
      expect(r.lost, sci).toBe(0);
      expect(r.cur, sci).toBeGreaterThan(least);
      const html = renderToStaticMarkup(<RangeGlobe sci={sci} tree="amniotes" />);
      expect(html, sci).toContain(`href="${url}"`);
      expect(html, sci).toContain(`>Range today · ${name}</a>`);
    }
  });

  it("a reptile split from one GARD maps: that one's range today, credited as its range before the split (ToLaD#606)", () => {
    const sci = 'Pseudemys floridana';
    expect(globeData()!.ranges[sci]).toEqual([globeData()!.ranges['Pseudemys concinna'][0], 'Pseudemys concinna']);
    const r = speciesRange(sci)!;
    expect(r.today).toBe(true);
    expect(r.from).toBe('Pseudemys concinna');
    expect(r.lost).toBe(0);
    expect(r.cur).toBe(speciesRange('Pseudemys concinna')!.cur);
    const html = renderToStaticMarkup(<RangeGlobe sci={sci} tree="amniotes" />);
    expect(html).toContain('>Range of <i>Pseudemys concinna</i> before the split · GARD 1.7</a>');
    expect(html).toContain('href="https://doi.org/10.1038/s41559-017-0332-2"');
  });
});

describe('a range too small to find is ringed (ToLaD#605)', () => {
  /** The rings drawn round `sci`'s range on a globe `css` CSS px across, at 2 px per CSS px, facing `rot` (else the range). */
  const ringsOf = (sci: string, css: number, rot?: [number, number]) => {
    const r = speciesRange(sci)!;
    const { ctx, circles } = recorder();
    drawGlobe(ctx, globeData()!, r, 2 * css, rot ?? r.centre, 2);
    return circles.filter((c) => c.color === GLOBE_COLORS.ring).flatMap((c) => c.at);
  };

  it('one rule from the size drawn: the specks ringed on the card, the big ranges never', async () => {
    await loadReptiles(async () => JSON.parse(readFileSync(join(AMNIOTES, 'ranges.json'), 'utf8')));
    // On the card's globe (120 CSS px): the Aldabra tortoise (one cell), the Komodo dragon (two), the pygmy sloth (one).
    for (const sci of ['Aldabrachelys gigantea', 'Varanus komodoensis', 'Bradypus pygmaeus']) {
      const at = ringsOf(sci, 120);
      expect(at, sci).toHaveLength(1);
      // Round the range: the globe faces it, so the ring is at the centre, at least the smallest ring (7 CSS px) wide.
      expect(Math.hypot(at[0][0] - 120, at[0][1] - 120), sci).toBeLessThan(8);
      expect(at[0][2], sci).toBeGreaterThanOrEqual(14);
      expect(at[0][2], sci).toBeLessThan(30);
    }
    for (const sci of ['Panthera leo', 'Panthera tigris', 'Crocodylus niloticus', 'Dasyurus hallucatus']) expect(ringsOf(sci, 120), sci).toEqual([]);
    // A borrowed range (ToLaD#606: a skink split from one GARD maps, its one cell) is ringed the same way.
    expect(speciesRange('Gongylomorphus borbonicus')!.from).toBe('Gongylomorphus bojerii');
    expect(ringsOf('Gongylomorphus borbonicus', 120)).toHaveLength(1);
  });

  it('the same rule at every size: the one alone (390 CSS px) rings only what is a speck there too', () => {
    // Aotus zonalis, 20 cells: under the mark on the card, over it alone (the cells' area facing, MARK_PX across).
    expect(ringsOf('Aotus zonalis', 120)).toHaveLength(1);
    expect(ringsOf('Aotus zonalis', 390)).toEqual([]);
    expect(ringsOf('Aldabrachelys gigantea', 390)).toHaveLength(1);
    // Twice the px per CSS px, twice the ring: sized on screen, not in the canvas's px.
    const r = speciesRange('Aldabrachelys gigantea')!;
    const one = recorder();
    drawGlobe(one.ctx, globeData()!, r, 120, r.centre, 1);
    expect(ringsOf('Aldabrachelys gigantea', 120)[0][2]).toBeCloseTo(2 * one.circles[0].at[0][2], 6);
    expect(MARK_PX).toBeGreaterThan(0);
  });

  it('turned away, no ring: the far side shows none of it', () => {
    expect(ringsOf('Aldabrachelys gigantea', 120, [-120, 0])).toEqual([]);
  });
});
