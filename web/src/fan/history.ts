// Curated population history (data/mammals HIST, format v1.1) as the fan uses
// it: procgen segments (births per generation, whole generations counted back
// from now), the births curve the layout integrates, and how honestly each
// span of it is known (drawn solid, dashed or dotted).

import type { HistoryRec, HistSegment } from './panthera-extract';

export interface GenSegment {
  generations: number;
  startSize: number;
  endSize: number;
}

/**
 * procgen's segments for a history: whole generations, births per generation
 * rounded to integers (≥ 2: two parents). Oldest first, the last one ends now.
 * With `ever`, the sizes are scaled so the births sum to it (the tiles' EVER is
 * this integral, quantized: the scale is within ~0.1% of 1), which keeps
 * width = individuals exact from the base (ever) to the tip.
 */
export function procgenSegments(h: HistoryRec, ever?: number): GenSegment[] {
  const gens = h.segments.map((s) => Math.max(1, Math.round(s.generations)));
  const raw = h.segments.reduce((a, s, k) => a + (gens[k] * (s.startSize + s.endSize)) / 2, 0);
  const k = ever && raw > 0 ? ever / raw : 1;
  return h.segments.map((s, j) => ({
    generations: gens[j],
    startSize: Math.max(2, Math.round(s.startSize * k)),
    endSize: Math.max(2, Math.round(s.endSize * k)),
  }));
}

/**
 * Births curve of a species, counted back from now: `ago[k]` is the age (years
 * before present) where segment k (newest first) starts and `after[k]` the births
 * after it. Integrates procgen's own linear ramps, so it is the model's curve.
 */
export class BirthCurve {
  /** Total births (the procgen model's total ever, before integer flooring). */
  readonly total: number;
  /** Years before present of each segment's start, newest first. */
  private readonly ago: number[] = [];
  private readonly after: number[] = [];
  private readonly segs: GenSegment[];

  constructor(
    segments: GenSegment[],
    readonly genYears: number,
  ) {
    this.segs = segments.slice().reverse();
    let a = 0;
    let n = 0;
    for (const s of this.segs) {
      a += s.generations * genYears;
      n += (s.generations * (s.startSize + s.endSize)) / 2;
      this.ago.push(a);
      this.after.push(n);
    }
    this.total = n;
  }

  /** Span of the curve in years. */
  get years(): number {
    return this.ago[this.ago.length - 1] ?? 0;
  }

  /** Births per generation at `agoYears` before present (the ramp's value there). */
  sizeAt(agoYears: number): number {
    const k = this.segIndex(agoYears);
    const s = this.segs[k];
    const t = (this.ago[k] - Math.min(agoYears, this.ago[k])) / this.genYears / s.generations;
    return s.startSize + (s.endSize - s.startSize) * Math.max(0, Math.min(1, t));
  }

  /** Births after `agoYears` before present (0 at now, total at the curve's start). */
  bornAfter(agoYears: number): number {
    if (!(agoYears > 0)) return 0;
    if (agoYears >= this.years) return this.total;
    const k = this.segIndex(agoYears);
    const s = this.segs[k];
    const L = s.generations;
    // generations from the segment's start to agoYears, and births in them
    const t = (this.ago[k] - agoYears) / this.genYears;
    const before = s.startSize * t + ((s.endSize - s.startSize) * t * t) / (2 * L);
    return this.after[k] - before;
  }

  /**
   * The history's points, newest first: years before present and births per
   * generation there, both ends of every segment (where neighbouring
   * segments meet at different sizes, two points at the same age).
   */
  points(): { ago: number; size: number }[] {
    const out: { ago: number; size: number }[] = [];
    this.segs.forEach((s, k) => {
      const a0 = k ? this.ago[k - 1] : 0;
      const last = out[out.length - 1];
      if (!last || last.ago !== a0 || last.size !== s.endSize) out.push({ ago: a0, size: s.endSize });
      out.push({ ago: this.ago[k], size: s.startSize });
    });
    return out;
  }

  private segIndex(agoYears: number): number {
    let lo = 0;
    let hi = this.ago.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.ago[mid] >= agoYears) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
}

/** Kinds that are the pipeline's model, never a cited figure: drawn dashed, their points hollow. */
export const MODELLED_KINDS = new Set(['natural', 'rangeloss']);

/**
 * "No data": a stretch the chart holds flat for want of figures, faint and finely dashed (HistorySpark), and on the
 * tree a column whose count nobody knows (colstyle.ts, ToLaD#507), drawn as faint.
 */
export const NODATA = { dash: '2 2.5', opacity: 0.4 };

/** How well a span of the curve is known (the card's sparkline draws it so). */
export type SpanStyle = 'solid' | 'dashed' | 'dotted';

/**
 * Spans backed by real points (held at a measured level) are solid; spans
 * interpolated between points, a modelled level held where nothing was
 * measured, or a genomic (PSMC) curve, are dashed; grade D or unverified spans are dotted (and fainter).
 * The natural (pre-human) baseline and the range-loss trend from it (format v1.3) are modelled,
 * always grade D, and draw dashed like `model`.
 */
export function spanStyle(s: Pick<HistSegment, 'grade' | 'kind'>): SpanStyle {
  if (MODELLED_KINDS.has(s.kind)) return 'dashed';
  if (s.grade === 'D' || s.kind === 'unverified') return 'dotted';
  if (s.kind === 'interpolated' || s.kind === 'model' || s.kind === 'genomic') return 'dashed';
  return 'solid';
}

export interface Span {
  /** Years before present: the span runs from `ago0` (older) to `ago1`. */
  ago0: number;
  ago1: number;
  style: SpanStyle;
  grade: string;
  kind: string;
}

/** The history's spans in years before present, consecutive spans of one style merged. */
export function historySpans(h: HistoryRec): Span[] {
  const out: Span[] = [];
  for (const s of h.segments) {
    const ago0 = h.nowYear - s.year0;
    const ago1 = Math.max(0, ago0 - s.generations * h.G);
    const style = spanStyle(s);
    const prev = out[out.length - 1];
    if (prev && prev.style === style && prev.kind === s.kind && prev.grade === s.grade) prev.ago1 = ago1;
    else out.push({ ago0, ago1, style, grade: s.grade, kind: s.kind });
  }
  return out;
}

/** Point and span colours by grade (A best … D worst): the card's sparkline. */
export const GRADE_COLOR: Record<string, string> = {
  A: '#5fb3ff',
  B: '#a99cff',
  C: '#f2b84b',
  D: '#e8706a',
};

/** The grades in plain words, for the sparkline's key (pipeline/history/README.md). */
export const GRADE_WORD: Record<string, string> = {
  A: 'counted',
  B: 'estimated',
  C: 'rough',
  D: 'modelled',
};

/** The same for the chart's dots, which are cited figures only: a cited D is not modelled but one nobody could check (pipeline/history/README.md). */
export const DOT_WORD: Record<string, string> = { ...GRADE_WORD, D: 'unverified' };

/** A stretch of a history held flat for want of figures, as the card's sparkline marks it. */
export interface NoDataSpan {
  /** Before the first point (back to the species' start) or after the last (to now). */
  side: 'before' | 'after';
  /** The calendar year the held stretch meets the data: the first or the last point's. */
  year: number;
  /** Individuals alive over the stretch (the level it is held at). */
  level: number;
  /** Held at today's count (no earlier level is known), not at the adjoining point's. */
  today: boolean;
}

const HELD_KINDS = new Set(['held', 'baseline', 'model']);

/**
 * The stretches of a history that no figure covers but that the curve holds
 * flat: from the species' start to the first point (at the baseline or first
 * point's level, or at today's count where no earlier level is known), and
 * from the last point to now.
 */
export function noDataSpans(h: HistoryRec): NoDataSpan[] {
  const pts = h.points.slice().sort((a, b) => a.year - b.year);
  const out: NoDataSpan[] = [];
  if (pts.length === 0 || h.segments.length === 0) return out;
  const first = h.segments[0];
  const p0 = pts[0];
  // A model that changes before the first point (the domestic cat's growth since domestication) is a
  // modelled curve, not a level held for want of figures.
  const flat = h.segments.every((s) => s.year0 >= p0.year - 0.5 || s.kind !== 'model' || (s.startSize === first.startSize && s.endSize === first.startSize));
  if (first.year0 < p0.year - 0.5 && HELD_KINDS.has(first.kind) && flat) {
    const today = first.kind === 'model';
    out.push({
      side: 'before',
      year: p0.year,
      level: today ? (first.startSize * h.L) / h.G : p0.n,
      today,
    });
  }
  const last = h.segments[h.segments.length - 1];
  const p1 = pts[pts.length - 1];
  if (last.kind === 'held' && p1.year < h.nowYear - 0.5) out.push({ side: 'after', year: p1.year, level: p1.n, today: false });
  return out;
}

/** The style of the history between two calendar years (the compiled segment at their midpoint). */
export function styleBetween(h: HistoryRec, year0: number, year1: number): SpanStyle {
  const mid = (year0 + year1) / 2;
  let seg = h.segments[0];
  for (const s of h.segments) if (s.year0 <= mid) seg = s;
  return seg ? spanStyle(seg) : 'dashed';
}

/**
 * What a stretch of a species' curve rests on (ToLaD#164, #119):
 * - `count`: cited figures, and the interpolation between two of them;
 * - `genome`: the genomic (PSMC) deep past, its kept blind-spot steps ([deep.blind]) included;
 * - `model`: the natural level, the range-loss trend, a modelled count, a level held flat between
 *   the genome curve and the next figure (an unflagged join);
 * - `flagged`: that join where the pipeline flags it (history.deepJoin: beyond 10x, or blind-spot
 *   steps not drawn; the audit's deep class, ToLaD#113);
 * - `held`: held flat for want of any figure, before the first point or after the last (noDataSpans).
 * The card lists the stretches by basis (HistorySpark basisRows); held keeps its no-data fade on the
 * fan (ToLaD#55).
 */
export type Basis = 'count' | 'genome' | 'model' | 'flagged' | 'held';

/** Point kinds that are the pipeline's reconstruction, not a cited figure. */
const RECON_KINDS = new Set(['genomic', 'natural', 'rangeloss', 'model']);

export interface BasisSpan {
  /** Years before present: from `ago0` (older) up to `ago1`. */
  ago0: number;
  ago1: number;
  basis: Basis;
}

type PointKind = { year: number; kind: string };

/** One compiled segment's basis, from its kind or else the points either side of its midpoint. */
function segBasis(h: HistoryRec, s: HistSegment, pts: PointKind[], flaggedJoin: boolean): Basis {
  if (s.kind === 'genomic') return 'genome';
  if (RECON_KINDS.has(s.kind)) return 'model';
  const mid = s.year0 + (s.generations * h.G) / 2;
  let a: PointKind | undefined;
  let b: PointKind | undefined;
  for (const p of pts) {
    if (p.year <= mid) a = p;
    else if (!b) b = p;
  }
  if (!a || !b) return 'held';
  const ga = a.kind === 'genomic';
  const gb = b.kind === 'genomic';
  if (ga && gb) return 'genome';
  // The genome curve held flat to the next level: the join.
  if (ga || gb) return flaggedJoin ? 'flagged' : 'model';
  if (RECON_KINDS.has(a.kind) || RECON_KINDS.has(b.kind)) return 'model';
  return 'count';
}

/** Whether the pipeline flags the history's genome join (history.deepJoin says "flagged", or since ToLaD#172 starts "Flagged join:"). */
export function joinFlagged(h: HistoryRec): boolean {
  return /\bflagged\b/i.test(h.deepJoin ?? '');
}

/**
 * The history's stretches by basis, oldest first, consecutive segments of one basis merged. A
 * history the pipeline modelled whole (`modelled`: a range-loss trend, a bulk genomic past) has no
 * count in it.
 */
export function basisSpans(h: HistoryRec): BasisSpan[] {
  const pts = h.points.slice().sort((a, b) => a.year - b.year);
  const flagged = joinFlagged(h);
  const out: BasisSpan[] = [];
  for (const s of h.segments) {
    const ago0 = h.nowYear - s.year0;
    const ago1 = Math.max(0, ago0 - s.generations * h.G);
    let basis = segBasis(h, s, pts, flagged);
    if (h.modelled && basis === 'count') basis = 'model';
    const prev = out[out.length - 1];
    if (prev && prev.basis === basis) prev.ago1 = ago1;
    else out.push({ ago0, ago1, basis });
  }
  return out;
}

/**
 * What a stretch of a species' numbers rests on, in a reader's words (ToLaD#615, Ita: "mark the diff estimates ... the
 * habitat loss and the genetic diversity"), the same on the card's chart and on the tree's branch, each in its colour and
 * named where it is drawn:
 * - `counts`: cited figures (a census, an agency estimate, an index scaled, a cited back-cast) and the line between two;
 * - `genetic`: the genome (PSMC) curve, its kept blind-spot steps included;
 * - `habitat`: the habitat-loss model, the range lost since 1500 (the natural level's trend to today's count);
 * - `model`: the model's count today, and a level joined to the genome curve or a modelled curve between figures (written
 *   "modelled", the word the card already gives such a count beside "alive today"; ToLaD#637);
 * - `held`: held flat for want of a figure (before the first, after the last; the natural level held back to the start).
 * The curated events (bottlenecks) keep their own named band on the card; the tree carries no mark for them (ToLaD#436).
 */
export type EstKind = 'counts' | 'genetic' | 'habitat' | 'model' | 'held';

/**
 * Each kind's colour and its name as the chart and the tree write it. No kind has a colour of its own (Ita, ToLaD#615 round 2:
 * "drop the colors from the diff estiamtes.. just a soft gray dashed line"): cited counts are the chart's plain line, every
 * estimate (genetic, habitat loss, the model's figure) one soft gray, dashed on the chart, told apart by its name alone.
 */
export const ESTIMATE_GRAY = '#8d9993';
export const EST_KIND: Record<EstKind, { css: string; word: string }> = {
  counts: { css: '#c9d4cd', word: 'counts' },
  genetic: { css: ESTIMATE_GRAY, word: 'genetic' },
  habitat: { css: ESTIMATE_GRAY, word: 'habitat loss' },
  model: { css: ESTIMATE_GRAY, word: 'modelled' },
  held: { css: '#9faba3', word: 'no data' },
};
/** The kinds that are estimates, not cited counts or a held level: the chart's soft gray dashed line. */
export const ESTIMATED = new Set<EstKind>(['genetic', 'habitat', 'model']);

/** Whether the kinds are marked (the page) or not (`?estimates=off`, the old look: the chart's grade dots, no marks on the tree). */
export type EstLook = 'marked' | 'off';
let estNow: EstLook = 'marked';
export const estLook = (): EstLook => estNow;
export const setEstLook = (m: EstLook): void => {
  estNow = m;
};
/**
 * The chart's time axis (ToLaD#637, `?chart=data`): the species' whole life, from its origin to now (an extinct one's own end),
 * in log years before that end; or from its first figure on, the old look.
 */
export type ChartSpan = 'life' | 'data';
let spanNow: ChartSpan = 'life';
export const chartSpan = (): ChartSpan => spanNow;
export const setChartSpan = (m: ChartSpan): void => {
  spanNow = m;
};

/** Individuals alive in a calendar year on the compiled curve (its segments' own ramps); null outside it. */
export function aliveOn(h: HistoryRec, year: number): number | null {
  for (let k = h.segments.length - 1; k >= 0; k--) {
    const s = h.segments[k];
    if (year < s.year0 && k > 0) continue;
    const t = (year - s.year0) / (s.generations * h.G);
    if (t < -1e-6 || (k === h.segments.length - 1 && t > 1 + 1 / s.generations)) return null;
    return ((s.startSize + (s.endSize - s.startSize) * Math.max(0, Math.min(1, t))) * h.L) / h.G;
  }
  return null;
}

/**
 * Whether the tree's branches carry the kinds too (#615's first round: each estimated stretch tinted and named). Off since
 * round 2 (Ita: "drop the colors from the diff estiamtes.. just a soft gray dashed line"): a branch is a filled ribbon, and
 * a gray stretch of it reads as the tree's extinct gray, so only the card's chart marks the estimates now.
 */
export const estOnTree = (): boolean => false;

/** One compiled segment's kind (its basis, segBasis, in the reader's words). */
function segKind(h: HistoryRec, s: HistSegment, pts: PointKind[], flaggedJoin: boolean): EstKind {
  if (s.kind === 'genomic') return 'genetic';
  if (s.kind === 'rangeloss') return 'habitat';
  // (A level held flat before the first figure or after the last, for want of any: noDataSpans'. Between two figures a held
  // span is a join, the genome curve's to the next level: its basis says.)
  const mid = s.year0 + (s.generations * h.G) / 2;
  const outside = !pts.length || mid < pts[0].year || mid > pts[pts.length - 1].year;
  if (outside && (s.kind === 'natural' || s.kind === 'held' || s.kind === 'baseline' || (s.kind === 'model' && s.startSize === s.endSize))) return 'held';
  const b = segBasis(h, s, pts, flaggedJoin);
  if (b === 'genome') return 'genetic';
  if (b === 'held') return 'held';
  if (b === 'count' && !h.modelled) return 'counts';
  return 'model';
}

export interface KindSpan {
  /** Years before present: from `ago0` (older) up to `ago1`. */
  ago0: number;
  ago1: number;
  kind: EstKind;
}

/** The history's stretches by kind, oldest first, consecutive segments of one kind merged. */
export function kindSpans(h: HistoryRec): KindSpan[] {
  const pts = h.points.slice().sort((a, b) => a.year - b.year);
  const flagged = joinFlagged(h);
  const out: KindSpan[] = [];
  for (const s of h.segments) {
    const ago0 = h.nowYear - s.year0;
    const ago1 = Math.max(0, ago0 - s.generations * h.G);
    const kind = segKind(h, s, pts, flagged);
    const prev = out[out.length - 1];
    if (prev && prev.kind === kind) prev.ago1 = ago1;
    else out.push({ ago0, ago1, kind });
  }
  return out;
}

/** The kind of the history between two calendar years (the compiled segment at their midpoint), as styleBetween. */
export function kindBetween(h: HistoryRec, year0: number, year1: number): EstKind {
  const mid = (year0 + year1) / 2;
  let seg = h.segments[0];
  for (const s of h.segments) if (s.year0 <= mid) seg = s;
  if (!seg) return 'model';
  return segKind(
    h,
    seg,
    h.points.slice().sort((a, b) => a.year - b.year),
    joinFlagged(h),
  );
}
