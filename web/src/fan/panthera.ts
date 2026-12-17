// The cat family (Felidae) subtree of data/mammals, decoded at build time with the v1
// decoder (panthera-extract.ts, served by vite.config.ts as
// `virtual:panthera-data`): counts, ranges, grades, dates and the curated
// population histories (HIST, format v1.1) are the dataset's own values
// (EVER/ALIV are dequantized, so they are the numbers the river shows too).
// The species are listed here flat; the fan's topology and split dates are the
// dataset's dated tree (splits.ts, format 1.6), and only the species it places
// are kept (the tiles also hold subspecies and synonyms as rows, ToLaD#116).
//
// Per species, from the data too (ToLaD#145): the English common name (IUCN Red
// List 2026-1's preferred English name; a few fossils' from pipeline/overrides.toml)
// and the generation length the model uses (COMBINE, Soria et al. 2021, reported or
// imputed; else the model's body-mass fit, for fossils). Species whose history
// drives their counts (`use = "counts"`) take the history's own generation length,
// which its segments are counted in.

import raw, { naturalMeta } from 'virtual:panthera-data';
import carnivora from 'virtual:carnivora-data';
import { mammalCardLoaded, mammalData, onMammalCard } from './mammals-data';
import { unpackGenealogies } from './packed';
import { AMNIOTE_EN } from './amniote-names';
import { genealogiesAhead } from './population';
import type { LayoutSeed } from './layout';
import { BirthCurve, procgenSegments, type GenSegment } from './history';
import { CARNIVORA_TREE, FELIDAE_TREE, mammaliaTree, sentenceCase, speciesUnder, type Split } from './splits';

export { sentenceCase };
import type { CountRec, Grade, HistoryRec, LossRec, LostBy, NaturalMeta, NaturalRec, RawClade, RawSpecies, RedListRec, SeenRec } from './panthera-extract';

export type { CountRec, Grade, HistEvent, HistoryRec, HistPoint, HistSegment, LossRec, LostBy, NaturalMeta, NaturalRec, SeenRec } from './panthera-extract';

export interface SpeciesRec {
  gid: number;
  sci: string;
  common: string;
  /** Individuals ever lived (central estimate) and its range. */
  ever: number;
  everLo: number;
  everHi: number;
  /** Individuals alive now. */
  alive: number;
  grade: Grade;
  /** First and last appearance, millions of years ago (t1 = 0: still alive). */
  t0: number;
  t1: number;
  extinct: boolean;
  dateSource: string;
  /** Today's count is anchored (FLAG bit 8: a census, a domestic stock, humans, or a history that drives the counts). */
  anchored: boolean;
  /** Nobody knows how many there are (FLAG bit 11, ToLaD#507): `alive` is the thinnest width a living species gets, never a figure to show. */
  countUnknown: boolean;
  /** IUCN codes its whole mapped range Extinct or Possibly Extinct (FLAG bit 12, ToLaD#507). */
  rangeExPe: boolean;
  /** Generation length in years. */
  genYears: number;
  genSource: string;
  /** Sister group index, from the tree (species sharing it are sisters). */
  clade: number;
  /** Curated population history, if any (points with citations, compiled segments). */
  history: HistoryRec | null;
  /**
   * The births curve procgen and the layout follow when the history drives the
   * counts (`use = "counts"`): procgen segments and their integral. Null: births
   * are spread evenly over the species' span.
   */
  births: { segments: GenSegment[]; curve: BirthCurve; lifespan: number } | null;
  /** IUCN Red List status from the data (ToLaD#48); null for fossils. status.ts reads it. */
  redList?: RedListRec | null;
  /** The natural (pre-human) baseline from the data (format v1.2), always modelled; null if none. */
  natural?: NaturalRec | null;
  /** What dates its range loss (format v1.8, ToLaD#507): the card's line beside the change since 1500; null: none. */
  loss?: LossRec | null;
  /** Adult body mass (kg) and where it came from (the pipeline's mass column, ToLaD#276); null in data before it. */
  massKg?: number | null;
  massHow?: string;
  /** A reptile's published count, what it counts and its source (ToLaD#578); null: none. The card says it. */
  count?: CountRec | null;
  /** Who says this bird or reptile was lost since 1500 CE (ToLaD#607); null: none. status.ts reads it. */
  lost?: LostBy[] | null;
  /** When a lost species was last seen, its band's end (the Red List's yearLastSeen, ToLaD#624); null: none on file. */
  seen?: SeenRec | null;
  /** A fossil the data grafts on by taxonomy only (RawSpecies.placed, ToLaD#279): on its genus, or its family; absent: a phylogeny or an override placed it. The card says so. */
  placed?: 'genus' | 'family';
}

export interface CladeRec {
  gid: number;
  sci: string;
  common: string;
  ever: number;
  everLo: number;
  everHi: number;
  alive: number;
  grade: Grade;
  t0: number;
  t1: number;
  species: SpeciesRec[];
  /** The dated tree the species sit in: the layout's unless it is given another. */
  tree: Split;
  /** The default design's layout, worked out at build time (layout.ts LayoutSeed, ToLaD#255): the mammal level's. */
  seed?: LayoutSeed;
}

export function speciesRec(r: RawSpecies, clade: number): SpeciesRec {
  // generation length: the model's (COMBINE, else its mass fit); a history's G is the same, twice the model's L
  // (pipeline history.py), so its source stays the model's (ToLaD#508: "curated history" was never where it came from)
  const x = { common: r.common ? sentenceCase(r.common) : r.sci, gen: r.gen?.years ?? 7, src: r.gen?.how ?? 'assumed' };
  const h = r.history;
  const counts = !!h && h.use === 'counts' && h.segments.length > 0 && !r.extinct;
  const genYears = counts ? Math.round(h!.G * 1000) / 1000 : x.gen;
  let births: SpeciesRec['births'] = null;
  if (counts) {
    // (A domestic stock's segments cover its own span only; the leaf's EVER also holds its wild ancestors, so no rescale.)
    const segments = procgenSegments(h!, h!.component === 'domestic' ? undefined : r.ever);
    births = { segments, curve: new BirthCurve(segments, genYears), lifespan: h!.L };
  }
  // A domestic stock's own births since domestication (the model's segments), not the dataset's
  // total for the leaf, which also counts its wild ancestors back to the species' start.
  const own = births && h!.component === 'domestic' ? Math.round(births.curve.total) : null;
  return {
    gid: r.gid,
    sci: r.sci,
    common: h && 'common' in h ? String((h as { common?: string }).common ?? x.common) : x.common,
    ever: own ?? r.ever,
    everLo: own ?? r.everLo,
    everHi: own ?? r.everHi,
    alive: r.alive,
    grade: r.grade,
    t0: r.t0,
    t1: r.t1,
    extinct: r.extinct,
    dateSource: r.dateSource,
    anchored: !!r.anchored,
    countUnknown: !!r.countUnknown,
    rangeExPe: !!r.rangeExPe,
    genYears,
    genSource: x.src,
    clade,
    history: h,
    births,
    redList: r.redList ?? null,
    natural: r.natural ?? null,
    loss: r.loss ?? null,
    massKg: r.mass ? r.mass.g / 1000 : null,
    massHow: r.mass?.how ?? '',
    count: r.count ?? null,
    lost: r.lost ?? null,
    seen: r.seen ?? null,
    ...(r.placed ? { placed: r.placed } : {}),
  };
}

/** Sister groups: species sharing a parent node; each child of the root on its own. */
function clades(species: RawSpecies[], rootGid: number): number[] {
  const ids = new Map<number, number>();
  let next = 0;
  return species.map((s) => {
    if (s.parentGid === rootGid) return next++;
    let c = ids.get(s.parentGid);
    if (c === undefined) ids.set(s.parentGid, (c = next++));
    return c;
  });
}

/** What every natural baseline is: label, grade, citation (skeleton META.natural). */
export const NATURAL_META: NaturalMeta | null = naturalMeta;

/**
 * A clade as the fan shows it: the species its dated tree places, in the tiles' order; its totals are the sums over
 * them (the tiles' row also counts the fossil genera and synonym rows left out).
 */
export function cladeOf(r: RawClade, tree: Split, common: string): CladeRec {
  const placed = new Set(speciesUnder(tree));
  const kept = r.species.filter((s) => placed.has(s.sci));
  const cl = clades(kept, r.gid);
  const species = kept.map((s, i) => speciesRec(s, cl[i]));
  return {
    gid: r.gid,
    sci: r.sci,
    common,
    ...cladeSums(species),
    grade: r.grade,
    t0: r.t0,
    t1: r.t1,
    species,
    tree,
  };
}

/** A clade's totals: the sums over its species. */
function cladeSums(species: SpeciesRec[]): Pick<CladeRec, 'ever' | 'everLo' | 'everHi' | 'alive'> {
  const sum = (f: (s: SpeciesRec) => number) => species.reduce((a, s) => a + f(s), 0);
  return { ever: sum((s) => s.ever), everLo: sum((s) => s.everLo), everHi: sum((s) => s.everHi), alive: sum((s) => s.alive) };
}

/**
 * The clade's species again once mammals-card.json's kinds are in their rows (ToLaD#502): each field as speciesRec makes
 * it, in place; a record it already holds (the history, merged in place, and the births) kept, so nothing the layout
 * holds changes.
 */
function cardIn(c: CladeRec, rows: RawSpecies[]): void {
  const raw = new Map(rows.map((r) => [r.gid, r]));
  for (const sp of c.species) {
    const r = raw.get(sp.gid);
    if (!r) continue;
    const fresh = speciesRec(r, sp.clade) as unknown as Record<string, unknown>;
    const was = sp as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(fresh)) if (was[k] === null || was[k] === undefined || typeof v !== 'object' || v === null) was[k] = v;
  }
  Object.assign(c, cladeSums(c.species));
}

/** The cat family. */
export const FELIDAE: CladeRec = /* @__PURE__ */ cladeOf(raw, FELIDAE_TREE, 'Cats');

/** The order the cats sit in (ToLaD#146): 284 living species and the dated fossils. */
export const CARNIVORA: CladeRec = /* @__PURE__ */ cladeOf(carnivora, CARNIVORA_TREE, 'Carnivores');


let mamm: CladeRec | null = null;
/** Every mammal (ToLaD#247): ~5,850 living species and the dated fossils, built when the level is first shown (after loadMammals, mammals-data.ts). */
export function mammaliaClade(): CladeRec {
  if (mamm) return mamm;
  const d = mammalData();
  // (Its title the root's English name (ToLaD#539): "Mammals", or "Amniotes" for data/amniotes.)
  const m: CladeRec = (mamm = { ...cladeOf(d.clade, mammaliaTree(), AMNIOTE_EN[d.clade.sci] ?? d.clade.sci), seed: d.seed });
  // Its genealogies, worked out at build time (mammals-seed.ts, ToLaD#255), for these species.
  if (d.gen) genealogiesAhead(unpackGenealogies(d.gen), m.species);
  // (The card's kinds come after the open, ToLaD#502: then its species take them.)
  if (!mammalCardLoaded()) onMammalCard(() => cardIn(m, d.clade.species));
  return m;
}
