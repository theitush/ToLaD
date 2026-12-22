// A species' column resolved along its height (procgen's model of the species): its lanes and width at any height
// (TwigModel), and the samples its lanes are drawn through (ColumnPath, CutMemo). The individuals' texture inside
// the columns (lines and lives on the GPU, ToLaD#100, #101, #192) was deleted with ?texture=1 (ToLaD#342).

import { Species } from '../../../packages/procgen/src/index.ts';
import { lanesAtAge, leftAt, type FanBranch, type TimeScale, type WidthMode } from './layout';
import type { SpeciesRec } from './panthera';
import type { GenSegment } from './history';

function keyOf(common: string): string {
  return common
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * procgen model of a species from its data. With a curated history that drives
 * the counts (rec.births), procgen follows its compiled segments: births per
 * generation ramp along the real population curve, counted back from now, so
 * the number of strands per generation (and the mesh's width) follows it.
 * Otherwise: G = duration / generation length generations of constant size
 * N = ever / G. Mean lifespan L = alive·duration/ever makes the number alive at
 * the end ≈ N·L/GL = the data's alive count (the pipeline's N_ever ≈ alive ÷
 * lifespan × T read backwards). Extinct species are observed long after their
 * last generation, so nobody is alive.
 *
 * `startMa` is the species' start in the fan (its split): a history that runs
 * on below it (a genomic deep past from its first appearance, ToLaD#60) is
 * clipped there, since below its split its births are the parent column's
 * (whose width is the sum of its daughters' founders), not its own.
 */
export function speciesModel(rec: SpeciesRec, startMa = rec.t0): Species {
  const key = keyOf(rec.common);
  const GL = rec.genYears;
  if (rec.births) {
    return new Species({
      key,
      sexual: true,
      segments: startMa < rec.t0 ? ownSegments(rec.births.segments, Math.floor(((startMa - rec.t1) * 1e6) / GL)) : rec.births.segments,
      generationYears: GL,
      lifespanYears: rec.births.lifespan,
    });
  }
  const years = (rec.t0 - rec.t1) * 1e6;
  const G = Math.max(1, Math.round(years / GL));
  const N = Math.max(2, Math.round(rec.ever / G));
  const lifespan = rec.alive > 0 ? (rec.alive * years) / rec.ever : GL * 0.5;
  return new Species({
    key,
    sexual: true,
    segments: [{ generations: G, startSize: N }],
    generationYears: GL,
    lifespanYears: lifespan,
    now: rec.extinct ? (G + 1000) * GL : undefined,
  });
}

/** procgen segments (oldest first) clipped to their newest `keep` generations; a cut segment starts at its ramp's value there. */
export function ownSegments(segs: readonly GenSegment[], keep: number): GenSegment[] {
  let drop = segs.reduce((a, s) => a + s.generations, 0) - Math.max(1, keep);
  if (drop <= 0) return segs.slice();
  const out: GenSegment[] = [];
  for (const s of segs) {
    if (drop >= s.generations) {
      drop -= s.generations;
      continue;
    }
    if (drop > 0) {
      const B = s.endSize;
      const A = Math.max(2, Math.round(s.startSize + ((B - s.startSize) * drop) / s.generations));
      out.push({ generations: s.generations - drop, startSize: A, endSize: B });
      drop = 0;
    } else out.push(s);
  }
  return out;
}

export class TwigModel {
  readonly sp: Species;
  readonly rec: SpeciesRec;
  readonly G: number;
  readonly T: number;
  readonly GL: number;
  /** Generations a twig can span (lifespans reach up to 2× the mean). */
  readonly span: number;
  /** First generation in which anybody can still be alive (G if extinct). */
  readonly aliveFrom: number;
  /**
   * Age (Ma) of procgen's time 0, the start of generation 0. The species' first
   * appearance, or with a history (counted back from now) the end of its last
   * generation minus all its generations, so the generations land on their
   * real calendar years and the last one ends at the tip.
   */
  readonly origin: number;

  constructor(
    readonly b: FanBranch,
    readonly time: TimeScale,
    readonly mode: WidthMode,
  ) {
    this.rec = b.sp;
    this.sp = speciesModel(b.sp, b.t0);
    this.G = this.sp.generations;
    this.T = Number(this.sp.totalEver);
    this.GL = this.sp.generationYears;
    this.span = Math.ceil((2 * this.sp.lifespanYears) / this.GL) + 1;
    this.aliveFrom = this.rec.extinct ? this.G : Math.max(0, this.G - this.span);
    this.origin = this.rec.births ? this.rec.t1 + (this.G * this.GL) / 1e6 : this.rec.t0;
  }

  size(g: number): number {
    return Number(this.sp.size(g));
  }

  /** Age (Ma) of a moment `tYears` after procgen's time 0 (the species' first appearance). */
  ageOf(tYears: number): number {
    return Math.max(0, this.origin - tYears / 1e6);
  }

  yOf(tYears: number): number {
    return this.time.y(this.ageOf(tYears));
  }

  /** Years before present of the middle of generation g's births. */
  bornAgo(g: number): number {
    return this.ageOf((g + 0.5) * this.GL) * 1e6;
  }

  /** Generation born at world height y (clamped). */
  generationAt(y: number): number {
    const age = this.time.ageAt(y);
    const t = (this.origin - age) * 1e6;
    return Math.min(this.G - 1, Math.max(0, Math.floor(t / this.GL)));
  }

  /** Generation born at world height y, unclamped (negative below the species' first: its ancestors). */
  generationAtRaw(y: number): number {
    const age = this.time.ageAt(y);
    return Math.floor(((this.origin - age) * 1e6) / this.GL);
  }

  /** Branch width at world height y (the fan's width function, layout.ts). */
  widthAt(y: number): number {
    return this.at(y)[1];
  }

  /** Branch width and left edge at the height of generation g's births (row centre). */
  row(g: number): { y: number; left: number; w: number; n: number } {
    const y = this.yOf((g + 0.5) * this.GL);
    const r = this.at(y);
    return { y, left: r[0], w: r[1], n: this.size(g) };
  }

  /**
   * The branch's two lanes at height y, exactly as the fan draws them: the
   * living's green lane on the left (constant width), the dead's gray lane on
   * the right (thinning as they peel off). World units.
   */
  lanes(y: number): { left: number; w: number; gw: number } {
    const r = this.at(y);
    return { left: r[0], w: r[1], gw: r[2] };
  }

  /**
   * [left, w, gw, pitch] at y into out[o..o + 3], worked out (not remembered: at()). (laneAt's lanes at y's age, read
   * once for the lanes and the pitch, into out: no tuple, the same sums, ToLaD#502.)
   */
  sample(y: number, out: Float64Array, o: number): void {
    this.lanesPitch(y, out, o);
    out[o] = leftAt(this.b, y, out[o + 1]);
  }

  /**
   * A height's two samples, just below and just above it (y ± 1e-9 relative), into out[o ..] and out[o + 4 ..]: sample()'s twice, their
   * left edges leftPair's, read once. `plain`: no feature stands at y (Tess.cutsInto), so the lanes run on through it, and the one just
   * below is both (ToLaD#502).
   */
  pair(y: number, plain: boolean, out: Float64Array, o: number): void {
    const e = 1e-9 * Math.max(1, Math.abs(y));
    this.lanesPitch(y + e, out, o);
    if (plain) {
      out[o + 5] = out[o + 1];
      out[o + 6] = out[o + 2];
      out[o + 7] = out[o + 3];
    } else this.lanesPitch(y - e, out, o + 4);
    this.leftPair(y, out, o);
  }
  /** sample() without the left edge. */
  private lanesPitch(y: number, out: Float64Array, o: number): void {
    const b = this.b;
    const age = y < b.tipY ? NaN : b.tess.time.ageAt(y);
    lanesAtAge(b, y, age, out, o + 1);
    out[o + 3] = this.pitchOf(y, out[o + 1], age);
  }

  /** The left edge at y of a column w wide there (sample()'s first value; the fold's alone moves it). */
  left(y: number, w: number): number {
    return leftAt(this.b, y, w);
  }

  /**
   * The left edges just below and just above y (y ± 1e-9 relative) into out[o] and out[o + 4], of a column
   * out[o + 1] and out[o + 5] wide there (left()'s twice, as CutMemo and ColumnPath keep them). Folded on a grid
   * and away from its split (where the fold's edge turns from a slot's left edge into its own column's centre),
   * the fold's edge runs on through y continuously: read once, ToLaD#209.
   */
  leftPair(y: number, out: Float64Array, o: number): void {
    const b = this.b;
    const f = b.tess.fold;
    const h = f ? f.gridH : 0;
    if (!(h > 0) || Math.abs(y - b.splitY) <= 2 * h) {
      const e = 1e-9 * Math.max(1, Math.abs(y));
      out[o] = this.left(y + e, out[o + 1]);
      out[o + 4] = this.left(y - e, out[o + 5]);
      return;
    }
    const l = f!.left(b.index, y)!;
    if (y < b.splitY) {
      out[o] = l - out[o + 1] * 0.5;
      out[o + 4] = l - out[o + 5] * 0.5;
    } else out[o] = out[o + 4] = l;
  }

  /** The lanes at the fan's sample heights (CutMemo), kept from frame to frame. */
  readonly cutMemo = new CutMemo(this);
  /** The column's edges as drawn (ColumnPath). */
  readonly path: ColumnPath = new ColumnPath(this);

  /** at()'s values by height: [left, w, gw, pitch, the fold version its left is for]. */
  private readonly atMemo = new Map<number, Float64Array>();
  /** The frame the view last read this model in, and its bytes as the view last counted them (FanView.model, trimModels). */
  used = -1;
  counted = 0;
  /** The bytes its kept samples hold (CutMemo, ColumnPath, at()'s memo): what FanView's budget for the models counts. */
  bytes(): number {
    return this.cutMemo.bytes() + this.path.bytes() + 64 * this.atMemo.size;
  }
  /** Bumped by refold(): a kept left edge from before it is worked out again (the widths and pitch stand). */
  private foldVer = 0;
  /**
   * The fold moved the columns (fold.ts): their left edges are read again, the
   * rest kept (the widths and the pitch do not depend on where a column stands:
   * ToLaD#146, the fold changes on every pan and pinch).
   */
  refold(): void {
    this.foldVer++;
    this.cutMemo.reset();
    this.path.reset();
  }
  /** The fold came to rest (fold.ts): the column's edges as drawn, exact (ColumnPath.exact). */
  foldRest(): void {
    this.path.exact();
  }
  /**
   * lanes() and pitch() at y: [left, w, gw, pitch], remembered (#32: the fan
   * samples at world-fixed heights, mostly the same ones frame after frame).
   */
  at(y: number): Float64Array {
    let r = this.atMemo.get(y);
    if (r) {
      if (r[4] !== this.foldVer) {
        r[0] = this.left(y, r[1]);
        r[4] = this.foldVer;
      }
      return r;
    }
    if (this.atMemo.size >= 1 << 15) this.atMemo.clear();
    r = new Float64Array(5);
    this.sample(y, r, 0);
    r[4] = this.foldVer;
    this.atMemo.set(y, r);
    return r;
  }

  /**
   * World width of one individual at height y, the same in both lanes: the
   * column is one lattice of slots from its left edge, the green lane's
   * first, then the gray lane's. Linear widths: the fan's fixed width per
   * individual (constant: the lattice is fixed in the world). Log widths: the
   * column's width over the individuals alive there.
   */
  pitch(y: number): number {
    // (By mass, ToLaD#276: one individual is its adult mass wide, pop.weight units.)
    return this.mode === 'linear' ? linearPitch(this.b) : this.at(y)[3];
  }

  /** pitch(y), the column's width there w (age: y's, if known). */
  private pitchOf(y: number, w: number, age = NaN): number {
    const lin = linearPitch(this.b);
    if (this.mode === 'linear') return lin;
    const n = this.b.pop.stepAt(Math.min(this.b.t0, age === age ? age : this.time.ageAt(y))).n / this.b.pop.weight;
    // (Never wider than the column: one slot at least, where the steps count under one alive.)
    return w > 0 && n > 0 ? w / Math.max(1, n) : lin;
  }
}

/** One individual's width with linear widths (TwigModel.pitch): the fan's fixed width per individual, by mass its adult mass's (pop.weight, ToLaD#276), the same at every height. */
export function linearPitch(b: FanBranch): number {
  return b.unit * b.pop.weight;
}

// ---- drawing ------------------------------------------------------------------

/** The living: a deep, saturated green. */
export const LIVING = '#3fd286';
/** Dead, with living descendants: a paler green. */
export const LINEAGE = '#c8efc4';
/** Dead, line ended. */
export const TWIG_GRAY = '#95a2b0';

const smoothstep = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** The lanes' fill dims towards a dark tint of itself (wide lanes)... */
export const DIM_WIDE = 0.72;
/** ...less where a lane is narrow. A lane `px` wide: its dimming (0–1). */
export const DIM_NARROW = 0.3;
export function laneDim(px: number): number {
  return DIM_WIDE + (DIM_NARROW - DIM_WIDE) * (1 - smoothstep((px - 2) / 8));
}

/**
 * A column's lanes at the fan's sample heights (Tess.cuts), just below and
 * just above each (a split steps the green lane there; each chord takes its
 * ends from inside it), kept from frame to frame (#32): the samples are
 * world-fixed, mostly the same ones as last frame, so each frame walks the
 * last one's (both ascending) and works out only the new heights.
 * Per sample k: below at [8k .. 8k + 3], above at [8k + 4 .. 8k + 7] (TwigModel.sample).
 */
export class CutMemo {
  private ys = new Float64Array(0);
  private v = new Float64Array(0);
  /** The heights of the last update(), and their values. */
  n = 0;
  /** How many of the last update()'s heights were new (worked out, not kept): a ColumnPath build's cost, pathFrame. */
  fresh = 0;
  /** Whether the kept left edges are stale (reset(): the fold moved the columns; the widths and pitch stand). */
  private stale = false;
  constructor(private readonly m: Pick<TwigModel, 'pair' | 'leftPair'>) {}
  /** The fold moved the columns (fold.ts): the kept left edges are read again, the rest kept. */
  reset(): void {
    this.stale = true;
  }
  /** The heights of the last update(), ascending (n of them). */
  get heights(): Float64Array {
    return this.ys;
  }
  /** The last update()'s heights again: their left edges read again if the fold moved. */
  again(): Float64Array {
    this.fresh = 0;
    if (this.stale) for (let i = 0; i < this.n; i++) this.m.leftPair(this.ys[i], this.v, 8 * i);
    this.stale = false;
    return this.v;
  }
  /** The samples at `cuts` (ascending), `plain` where no feature stands (Tess.cutsInto). */
  update(cuts: Float64Array, plain: Uint8Array): Float64Array {
    const n = cuts.length;
    const oy = this.ys;
    // (The same heights as last time (a refold's re-choice, the zoom about the same): their left edges read again in place.)
    if (n === this.n) {
      let k = 0;
      while (k < n && oy[k] === cuts[k]) k++;
      if (k === n) return this.again();
    }
    this.fresh = 0;
    // (Into the spare buffers, shared by every CutMemo (one update at a time), then copied into its own, sized to its
    // heights: no garbage a frame, and no spare per column, ToLaD#502.)
    if (CUT_SPARE.length < 8 * n) CUT_SPARE = new Float64Array(8 * (n + (n >> 2)));
    const v = CUT_SPARE;
    const ov = this.v;
    const on = this.n;
    const stale = this.stale;
    let j = 0;
    for (let k = 0; k < n; ) {
      const y = cuts[k];
      while (j < on && oy[j] < y) j++;
      if (j < on && oy[j] === y) {
        // (A run of the same heights in both, copied at once.)
        const k0 = k;
        const j0 = j;
        do {
          k++;
          j++;
        } while (k < n && j < on && oy[j] === cuts[k]);
        if (k - k0 < 8) for (let i = 8 * k0, q = 8 * j0; i < 8 * k; ) v[i++] = ov[q++];
        else v.set(ov.subarray(8 * j0, 8 * j), 8 * k0);
        if (stale) for (let i = k0; i < k; i++) this.m.leftPair(cuts[i], v, 8 * i);
        continue;
      }
      // (Its left edges by the rule a kept height's are read again by (leftPair): a height worked out now and one kept
      // from an earlier frame hold the same values to the bit, so what is drawn never depends on which it is, ToLaD#591.)
      this.m.pair(y, plain[k] === 1, v, 8 * k);
      this.fresh++;
      k++;
    }
    if (!keeps(this.ys.length, n)) {
      this.ys = new Float64Array(n + (n >> 2));
      this.v = new Float64Array(8 * (n + (n >> 2)));
    }
    this.ys.set(cuts);
    this.v.set(v.subarray(0, 8 * n));
    this.n = n;
    this.stale = false;
    return this.v;
  }
  /** The bytes its buffers hold (the spare ones, CUT_SPARE, are all columns'). */
  bytes(): number {
    return 8 * (this.ys.length + this.v.length);
  }
}

/** CutMemo.update's and ColumnPath.build's spare buffers, one for all (ToLaD#502: a pair per column held ~half their bytes). */
let CUT_SPARE = new Float64Array(0);
const PATH_SPARE = { ys: new Float64Array(0), vals: new Float64Array(0), steps: new Uint8Array(0) };
/** Whether a column's own buffer, `cap` long, keeps `n`: long enough, and not past four times as long (made again at n + n / 4). */
function keeps(cap: number, n: number): boolean {
  return cap >= n && cap <= 4 * n + 32;
}

/** How far (screen px) a merged chord may stray from the samples it drops (Sleeve). */
export const CHORD_TOL_PX = 0.2;

/**
 * Merging a polyline's samples into longer chords (#32): a run from its first
 * sample may end at a later one while every sample in between stays within
 * its tolerance of the straight chord, value by value (the sleeve: the
 * slopes from the run's start that keep them all in). Screen px, y monotone.
 */
export class Sleeve {
  private y0 = 0;
  private readonly v0: Float64Array;
  private readonly lo: Float64Array;
  private readonly hi: Float64Array;
  private n = 0;
  constructor(readonly k: number) {
    this.v0 = new Float64Array(k);
    this.lo = new Float64Array(k);
    this.hi = new Float64Array(k);
  }
  /** A new run from (y, v). */
  start(y: number, v: ArrayLike<number>): void {
    this.y0 = y;
    for (let i = 0; i < this.k; i++) {
      this.v0[i] = v[i];
      this.lo[i] = -Infinity;
      this.hi[i] = Infinity;
    }
    this.n = 0;
  }
  /** Take (y, v) in as a sample the run passes (within tol[i] of value i). */
  pass(y: number, v: ArrayLike<number>, tol: ArrayLike<number>): void {
    const du = Math.abs(y - this.y0);
    for (let i = 0; i < this.k; i++) {
      this.lo[i] = Math.max(this.lo[i], (v[i] - tol[i] - this.v0[i]) / du);
      this.hi[i] = Math.min(this.hi[i], (v[i] + tol[i] - this.v0[i]) / du);
    }
    this.n++;
  }
  /** Can the run end at (y, v), keeping every sample passed within its tolerance? */
  fits(y: number, v: ArrayLike<number>): boolean {
    const du = Math.abs(y - this.y0);
    if (!(du > 0)) return false;
    for (let i = 0; i < this.k; i++) {
      const s = (v[i] - this.v0[i]) / du;
      if (!(s >= this.lo[i] && s <= this.hi[i])) return false;
    }
    return true;
  }
}

/**
 * A column's edges as drawn (#32): the fan's samples (Tess.cuts) with those
 * dropped where the chords either side of them run straight on screen (within
 * CHORD_TOL_PX at its left and right edges and its green lane's, its pitch
 * across the slots: Sleeve), over the screen and a screen beyond it either
 * way, kept while the zoom stays within PATH_ZOOM of the one it was made at
 * (the dropped samples stay within the tolerance, scaled) and the cuts' grid
 * is the same: a pinch or a pan mostly redraws the same few chords instead
 * of sampling the column anew every frame. Per kept sample k, in world units:
 * the lanes just below it at vals[8k .. 8k + 3] (the chord from it down),
 * just above it at [8k + 4 .. 8k + 7] (the chord up to it): CutMemo.
 *
 * Progressive refinement (ToLaD#591): kept samples are what an earlier frame chose, and which frames those were is
 * the view's history (which strands each frame drew, the budget's order). While the view moves they stand in for this
 * view's own, within the tolerance; once it holds still (pathFrame.settle) each one drawn is made again for this view
 * exactly, an equal share of each frame's work (pathFrame.settleWork), frames asked for until none drawn is left: the
 * picture at rest is the one a fresh model makes, whatever came before.
 */
export class ColumnPath {
  ys = new Float64Array(0);
  vals = new Float64Array(0);
  /** Per kept sample: 1 where the lanes step (left, width or green width differ just below and just above: a split). */
  steps = new Uint8Array(0);
  n = 0;
  private sxRef = 0;
  private grid = NaN;
  private yLo = 0;
  private yHi = 0;
  /** The span (span()'s lo and hi, clamped) the kept samples were chosen for, with sxRef and grid: the view they are exact for. */
  private forLo = NaN;
  private forHi = NaN;
  constructor(private readonly m: TwigModel) {}
  /** The span and grid of build()'s last cuts (their heights are cutMemo's). */
  private cutsA = NaN;
  private cutsB = NaN;
  private cutsGrid = NaN;

  /** Whether some kept samples' left edges are from an older fold (reset(); read again as span() reaches them). */
  private stale = false;
  /** The fold's moves so far (reset()), and per kept sample the one its left edges were read at. */
  private gen = 0;
  private leftGen = new Int32Array(0);
  /** How many times the fold moved the columns since the kept samples were chosen (reset()), and ever. */
  private moved = 0;
  private ticks = 0;
  /** The bytes its buffers and its cuts hold (the spare ones, PATH_SPARE, are all columns'). */
  bytes(): number {
    return 8 * (this.ys.length + this.vals.length) + this.steps.length + 4 * this.leftGen.length;
  }
  /** The kept samples are due to be chosen afresh (reset()'s turn, exact()): at the next span() the frame's budget allows (pathFrame). */
  private redo = false;

  /**
   * The fold moved the columns (fold.ts, ToLaD#146: on every pan and pinch, folded): the kept samples stay,
   * their left edges read again (the fold moves a column smoothly, by a little a frame), and every
   * PATH_REFOLDS-th time they are chosen afresh (the columns' phases staggered, a few a frame); exact()
   * chooses them afresh once the fold comes to rest.
   */
  reset(): void {
    this.ticks++;
    this.gen++;
    if (this.n === 0) return;
    this.stale = true;
    this.moved++;
    // (Every PATH_REFOLDS-th: chosen afresh, when the frame's budget allows (span(), pathFrame); drawn till then as they
    // are, their left edges read again: ToLaD#313, at the mammal level ~3,000 strands a frame were forgotten in turn.)
    if ((this.ticks + this.m.b.index) % PATH_REFOLDS === 0) this.redo = true;
  }

  /** The fold came to rest: the kept samples chosen afresh if it moved since they were (reset()), as the frame's budget allows. */
  exact(): void {
    if (this.moved > 0) this.redo = true;
  }

  /** The kept samples i0..i1's left edges at the fold as it is now (the widths and pitch stand): those span() hands out, the rest when it reaches them. */
  private releft(i0: number, i1: number): void {
    const v = this.vals;
    const G = this.leftGen;
    for (let k = i0; k <= i1; k++) {
      if (G[k] === this.gen) continue;
      G[k] = this.gen;
      this.m.leftPair(this.ys[k], v, 8 * k);
    }
  }

  /** The kept samples over [lo, hi] (world): [i0, i1], the last at or above lo and the first at or below hi. */
  span(sx: number, sy: number, lo: number, hi: number): [number, number] {
    const b = this.m.b;
    lo = Math.max(lo, b.tipY);
    hi = Math.min(hi, b.tess.bottom);
    if (!(hi > lo)) return [0, -1];
    const grid = Math.floor(Math.log2(4 / Math.max(1e-12, sy)));
    const z = Math.abs(Math.log(sx / this.sxRef));
    // Made again: at once where it must be (none kept, the span past the kept one's, the zoom past PATH_ZOOM twice
    // over or the grid two steps off); else (the zoom past PATH_ZOOM, the grid a step off, due afresh) as the frame's
    // budget allows (pathFrame, ToLaD#313: a pinch across PATH_ZOOM or a grid step made every path again on one frame,
    // seconds at the mammal level), meanwhile drawn as it is: its chords within CHORD_TOL_PX * PATH_ZOOM, its samples
    // at most twice as far apart.
    const must = this.n === 0 || lo < this.yLo || hi > this.yHi || !(z < 2 * Math.log(PATH_ZOOM)) || !(Math.abs(grid - this.grid) <= 1);
    if (must || ((this.redo || !(z < Math.log(PATH_ZOOM)) || grid !== this.grid) && pathFrame.spend())) {
      this.build(sx, sy, lo, hi, grid);
      pathFrame.left -= this.m.cutMemo.n + PATH_FRESH * this.m.cutMemo.fresh;
    } else if (!this.exactFor(sx, lo, hi, grid)) {
      // (Chosen for another view: made again for this one once the view holds still, as its share of the frame allows.)
      if (pathFrame.settle && (pathFrame.settled === 0 || pathFrame.settleWork <= pathFrame.drawn)) {
        this.build(sx, sy, lo, hi, grid);
        pathFrame.settleWork += this.m.cutMemo.n + PATH_FRESH * this.m.cutMemo.fresh;
        pathFrame.settled++;
      } else pathFrame.inexact++;
    }
    // (Bisect: the last kept at or above lo, the first at or below hi.)
    const ys = this.ys;
    let a = 0;
    let e = this.n;
    while (a < e) {
      const h = (a + e) >> 1;
      if (ys[h] <= lo) a = h + 1;
      else e = h;
    }
    const i0 = Math.max(0, a - 1);
    a = i0;
    e = this.n;
    while (a < e) {
      const h = (a + e) >> 1;
      if (ys[h] < hi) a = h + 1;
      else e = h;
    }
    const i1 = Math.min(this.n - 1, a);
    if (this.stale) this.releft(i0, i1);
    pathFrame.drawn += i1 - i0 + 1;
    return [i0, i1];
  }

  /** Whether the kept samples are the ones build() chooses for this view: made at this zoom, span and grid, the fold not moved since. */
  private exactFor(sx: number, lo: number, hi: number, grid: number): boolean {
    return this.n > 0 && sx === this.sxRef && lo === this.forLo && hi === this.forHi && grid === this.grid && this.moved === 0 && !this.redo;
  }

  private build(sx: number, sy: number, lo: number, hi: number, grid: number): void {
    const b = this.m.b;
    const d = hi - lo;
    const A = Math.max(b.tipY, lo - d);
    const B = Math.min(b.tess.bottom, hi + d);
    // (The same span on the same grid as last time (a refold's re-choice at home): the same cuts.)
    const memo = this.m.cutMemo;
    let v: Float64Array;
    if (!(this.cutsA === A && this.cutsB === B && this.cutsGrid === grid)) {
      const c = b.tess.cutsInto(b, A, B, sy, 4);
      v = memo.update(c.ys, c.plain);
      this.cutsA = A;
      this.cutsB = B;
      this.cutsGrid = grid;
    } else v = memo.again();
    const cuts = memo.heights;
    const n = memo.n;
    // (Into the spare buffers, shared by every ColumnPath (PATH_SPARE: one build at a time), then the kept samples copied
    // into its own, sized to them (~1 in 7 of the cuts), ToLaD#502. Its own are read only until the next span().)
    if (PATH_SPARE.ys.length < n) {
      const c = n + (n >> 2);
      PATH_SPARE.ys = new Float64Array(c);
      PATH_SPARE.vals = new Float64Array(8 * c);
      PATH_SPARE.steps = new Uint8Array(c);
    }
    const ys = PATH_SPARE.ys;
    const out = PATH_SPARE.vals;
    const steps = PATH_SPARE.steps;
    // In world units: the tolerance at this zoom, a little under CHORD_TOL_PX (the zoom moves on).
    const tolX = CHORD_TOL_PX / PATH_ZOOM / sx;
    // The lanes step at the splits (the green lane: the strand leaves its parent's prefix there).
    // (Its splits' heights, ascending: its run in the flat paths, ToLaD#502.)
    const splits = b.tess.paths.y;
    const spEnd = b.pAt + b.pN;
    let sp = b.pAt;
    const isSplit = (y: number) => {
      while (sp < spEnd && splits[sp] < y) sp++;
      return sp < spEnd && splits[sp] === y;
    };
    // (The sleeve, Sleeve's sums step for step, in locals, a sample's values read in place, ToLaD#502: a flight makes
    // thousands of paths a frame. Per sample, from the lanes at offset o: left, right and green edges, and the pitch.)
    let y0 = cuts[0];
    let a0 = v[0];
    let a1 = v[0] + v[1];
    let a2 = v[2] > 0 ? v[0] + v[2] : 0;
    let a3 = v[3];
    let lo0 = -Infinity;
    let lo1 = -Infinity;
    let lo2 = -Infinity;
    let lo3 = -Infinity;
    let hi0 = Infinity;
    let hi1 = Infinity;
    let hi2 = Infinity;
    let hi3 = Infinity;
    ys[0] = cuts[0];
    for (let j = 0; j < 8; j++) out[j] = v[j];
    steps[0] = isSplit(cuts[0]) ? 1 : 0;
    let k = 1;
    for (let i = 1; i + 1 < n; i++) {
      const y = cuts[i];
      const o = 8 * i;
      const split = isSplit(y);
      // A sample may go only where the lanes go on through it (not at a split, where the green lane
      // steps), its chords both drawn or both not (a column of no width), green or not alike.
      const w0 = v[o + 1] > 0;
      const g0 = v[o + 2] > 0;
      // (Elsewhere both the lanes just below it and just above it stay within the tolerance.)
      if (!split && w0 === v[o - 8 + 1] > 0 && w0 === v[o + 8 + 4 + 1] > 0 && g0 === v[o - 8 + 2] > 0 && g0 === v[o + 8 + 4 + 2] > 0) {
        // (The pitch within the tolerance over all the column's slots: its lines stay within it.)
        const t3 = (tolX * v[o + 3]) / Math.max(v[o + 3], v[o + 1]);
        const du = Math.abs(y - y0);
        for (let p = o; p <= o + 4; p += 4) {
          const e0 = v[p];
          const e1 = v[p] + v[p + 1];
          const e2 = v[p + 2] > 0 ? v[p] + v[p + 2] : 0;
          const e3 = v[p + 3];
          lo0 = Math.max(lo0, (e0 - tolX - a0) / du);
          hi0 = Math.min(hi0, (e0 + tolX - a0) / du);
          lo1 = Math.max(lo1, (e1 - tolX - a1) / du);
          hi1 = Math.min(hi1, (e1 + tolX - a1) / du);
          lo2 = Math.max(lo2, (e2 - tolX - a2) / du);
          hi2 = Math.min(hi2, (e2 + tolX - a2) / du);
          lo3 = Math.max(lo3, (e3 - t3 - a3) / du);
          hi3 = Math.min(hi3, (e3 + t3 - a3) / du);
        }
        // (Can the run end at the next sample's lanes just above it, keeping every sample passed within its tolerance?)
        const q = o + 8 + 4;
        const dn = Math.abs(cuts[i + 1] - y0);
        if (dn > 0) {
          const s0 = (v[q] - a0) / dn;
          const s1 = (v[q] + v[q + 1] - a1) / dn;
          const s2 = ((v[q + 2] > 0 ? v[q] + v[q + 2] : 0) - a2) / dn;
          const s3 = (v[q + 3] - a3) / dn;
          if (s0 >= lo0 && s0 <= hi0 && s1 >= lo1 && s1 <= hi1 && s2 >= lo2 && s2 <= hi2 && s3 >= lo3 && s3 <= hi3) continue;
        }
      }
      ys[k] = y;
      for (let j = 0; j < 8; j++) out[8 * k + j] = v[o + j];
      steps[k] = split ? 1 : 0;
      k++;
      y0 = y;
      a0 = v[o];
      a1 = v[o] + v[o + 1];
      a2 = v[o + 2] > 0 ? v[o] + v[o + 2] : 0;
      a3 = v[o + 3];
      lo0 = lo1 = lo2 = lo3 = -Infinity;
      hi0 = hi1 = hi2 = hi3 = Infinity;
    }
    if (n > 1) {
      ys[k] = cuts[n - 1];
      for (let j = 0; j < 8; j++) out[8 * k + j] = v[8 * (n - 1) + j];
      steps[k] = isSplit(cuts[n - 1]) ? 1 : 0;
      k++;
    }
    if (!keeps(this.ys.length, k)) {
      const c = k + (k >> 2);
      this.ys = new Float64Array(c);
      this.vals = new Float64Array(8 * c);
      this.steps = new Uint8Array(c);
      this.leftGen = new Int32Array(c);
    }
    this.ys.set(ys.subarray(0, k));
    this.vals.set(out.subarray(0, 8 * k));
    this.steps.set(steps.subarray(0, k));
    this.n = k;
    this.leftGen.fill(this.gen, 0, k);
    this.sxRef = sx;
    this.grid = grid;
    this.yLo = A;
    this.yHi = B;
    this.forLo = lo;
    this.forHi = hi;
    this.stale = false;
    this.moved = 0;
    this.redo = false;
  }
}

/**
 * The ColumnPaths' builds a frame (ToLaD#313), in work: each its cuts, and PATH_FRESH more for each height
 * worked out anew (CutMemo.fresh). While the view moves (a gesture, a flight) a frame spends up to PATH_BUDGET
 * on the builds that can wait (ColumnPath.span), the rest the next frames in turn; at rest, all at once.
 */
export const pathFrame = {
  left: Infinity,
  /** Builds put off this frame. */
  owed: 0,
  /** Whether the view holds still this frame (no gesture, no flight, the camera as last frame's): kept samples chosen for another view are made again for this one (ColumnPath, ToLaD#591). */
  settle: false,
  /**
   * Those builds' work this frame, and the kept samples the frame's paths have handed out so far (span()), in the same
   * units (a cut). The settle takes an equal share: a build goes while its work so far is no more than that, the
   * first always (every frame that holds still makes progress). A frame that settles costs about twice one that does
   * not, never one long frame after a gesture (PATH_BUDGET a frame was 0.42 s at the turtles in the phone proxy, a
   * frame there 0.08, ToLaD#591).
   */
  settleWork: 0,
  drawn: 0,
  /** How many of them this frame made, and how many paths it drew still chosen for another view (the view asks for another frame while any are). */
  settled: 0,
  inexact: 0,
  /** A new frame: moving, the budget; at rest, none. still: the view holds still (settle). */
  start(moving: boolean, still = false): void {
    this.left = moving ? PATH_BUDGET : Infinity;
    this.owed = 0;
    this.settle = still && !moving;
    this.settleWork = 0;
    this.drawn = 0;
    this.settled = 0;
    this.inexact = 0;
  },
  /** Whether a build that can wait goes this frame. */
  spend(): boolean {
    if (this.left > 0) return true;
    this.owed++;
    return false;
  },
};
/** ~30 ms of builds on this machine's node (~0.25 µs a unit), ~120 on a mid phone. */
const PATH_BUDGET = 120_000;
/** A height worked out anew (TwigModel.sample twice) costs about this many cuts. */
const PATH_FRESH = 4;

/** How far the zoom may move from the one a ColumnPath was made at (either way) before it is made again. */
const PATH_ZOOM = 1.4;
/** A ColumnPath chooses its samples afresh every this many moves of the fold (between, it reads their left edges again). */
const PATH_REFOLDS = 8;
