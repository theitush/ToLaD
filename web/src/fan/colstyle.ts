// Per-span styles on a species' column in the fan (ToLaD#55): stretches of the
// column drawn differently from a measured span, world-fixed (in years before
// present, so they hold still under zoom). `held`, where the column is held flat
// for want of any figure (cited or modelled), no longer faded (#146); `unknown`
// (ToLaD#507), a column whose count nobody knows, faint as the chart's "no data".

import { kindSpans, NODATA, noDataSpans, type EstKind } from './history';
import type { HistEvent, SpeciesRec } from './panthera';

export type ColumnStyle = 'held' | 'unknown';

export interface ColumnSpan {
  /** Years before present: the span runs from `ago0` (older) up to `ago1`. */
  ago0: number;
  ago1: number;
  style: ColumnStyle;
}

/**
 * How far each style fades its stretch of the lanes towards the background (0: as measured, 1: gone).
 * Held is no longer faded (Ita, ToLaD#146: "what do the diff shades mean? i thought we tabled that"):
 * every column draws in one colour; where a stretch is held, the card's text says so (#171).
 */
export const COLUMN_DIM: Record<ColumnStyle, number> = {
  held: 0,
  // A species nobody knows the number of (FLAG bit 11, ToLaD#507): its whole column faint, as the chart draws "no data"
  // (NODATA's opacity), at the thinnest width a living species gets. The card says "unknown" and why.
  unknown: 1 - NODATA.opacity,
};

/**
 * The styled spans of a living species' column, oldest first, clipped to its
 * start (`startMa`, its split in the fan). Held: before its history's first
 * point back to its start (population.ts holds the oldest level there) and
 * after its last point to now (history.ts
 * noDataSpans); a living species whose counts no history drives is the Red
 * List count held flat over its whole column. Unknown (count nobody knows, ToLaD#507): its whole column. Extinct
 * species: none.
 */
export function columnSpans(sp: SpeciesRec, startMa: number): ColumnSpan[] {
  if (sp.extinct) return [];
  const start = startMa * 1e6;
  if (sp.countUnknown) return start > 0 ? [{ ago0: start, ago1: 0, style: 'unknown' }] : [];
  const h = sp.history;
  if (!sp.births || !h) return start > 0 ? [{ ago0: start, ago1: 0, style: 'held' }] : [];
  const out: ColumnSpan[] = [];
  for (const s of noDataSpans(h)) {
    // (Before: the column holds the first level back to its start, which may be older than the history's.)
    const ago0 = s.side === 'before' ? start : Math.min(start, h.nowYear - s.year);
    const ago1 = s.side === 'before' ? Math.max(0, h.nowYear - s.year) : 0;
    if (ago0 > ago1) out.push({ ago0, ago1, style: 'held' });
  }
  return out;
}

/** A stretch of a living species' column by what its numbers rest on (history.ts EstKind, ToLaD#615), world-fixed as the spans above. */
export interface KindColSpan {
  /** Years before present: from `ago0` (older) up to `ago1`. */
  ago0: number;
  ago1: number;
  kind: Exclude<EstKind, 'held'>;
}

/**
 * The marked stretches of a living species' column (ToLaD#615), oldest first, clipped to its start (`startMa`): its
 * history's stretches by kind but those held flat for want of a figure, which stay unmarked as every species without a
 * history is (its column the Red List count held flat). None for an extinct species, one nobody knows the count of, or one
 * whose column no history drives.
 */
export function kindColSpans(sp: SpeciesRec, startMa: number): KindColSpan[] {
  const h = sp.history;
  // (A history that does not drive the column, shown on the card only, `use: display`: no births, nothing to mark on it.)
  if (sp.extinct || sp.countUnknown || !h || !sp.births) return [];
  const start = startMa * 1e6;
  const out: KindColSpan[] = [];
  for (const s of kindSpans(h)) {
    // (Cited counts are the branch's plain green, ToLaD#615 round 2: only the estimates are marked, in one soft gray.)
    if (s.kind === 'held' || s.kind === 'counts') continue;
    const ago0 = Math.min(start, s.ago0);
    if (ago0 > s.ago1) out.push({ ago0, ago1: s.ago1, kind: s.kind });
  }
  return out;
}

/** A curated event's colour (a bottleneck, ToLaD#141): its band on the card's sparkline. The column itself carries no mark (ToLaD#436). */
export const EVENT_TINT = { css: '#eea045' };

/** An event's window on a species' column, years before present, clipped to the column (`ago0` older). */
export interface EventSpan {
  ago0: number;
  ago1: number;
  /** Index into `sp.history.events`. */
  k: number;
  ev: HistEvent;
}

/**
 * The species' curated events as spans of its own column (above its split at `startMa`), oldest first.
 * Species-wide ones only (ToLaD#149): a regional event (a subpopulation, e.g. India's lions) cannot
 * narrow the whole species' column, so a tap on the column does not open it; the card lists it.
 */
export function eventSpans(sp: SpeciesRec, startMa: number): EventSpan[] {
  const evs = sp.history?.events ?? [];
  const top = sp.t1 * 1e6;
  const start = startMa * 1e6;
  const out: EventSpan[] = [];
  evs.forEach((ev, k) => {
    if (ev.scope === 'regional') return;
    const ago0 = Math.min(start, ev.fromYa);
    const ago1 = Math.max(top, ev.toYa);
    if (ago0 > ago1) out.push({ ago0, ago1, k, ev });
  });
  return out;
}

/** A window's length in log time (a window reaching now counts from 1 year). */
const spanOf = (s: EventSpan) => Math.log(Math.max(1, s.ago0) / Math.max(1, s.ago1));

/**
 * The event a touch hits: the span containing `ago` (years before present), else the nearest one
 * overlapping [agoLo, agoHi] (the touch's reach, a few px, so a window thinner than a finger still
 * answers). Null outside them all: the card is as without events.
 */
export function eventAt(spans: EventSpan[], ago: number, agoLo = ago, agoHi = ago): EventSpan | null {
  let best: EventSpan | null = null;
  let bestD = Infinity;
  for (const s of spans) {
    if (s.ago1 > agoHi || s.ago0 < agoLo) continue;
    // Distance in log time from the touch to the window (0 inside it).
    const d = ago > s.ago0 ? Math.log(ago / s.ago0) : ago < s.ago1 ? Math.log(Math.max(1e-9, s.ago1) / Math.max(1e-9, ago)) : 0;
    // Overlapping windows both holding the touch: the narrower (the more specific) one.
    if (d < bestD || (d === bestD && best && spanOf(s) < spanOf(best))) {
      best = s;
      bestD = d;
    }
  }
  return best;
}
