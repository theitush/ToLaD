// The merged clades' ribbons (lod.ts) as world-space rows kept per layout (ToLaD#502, step 1).
//
// A merged clade's ribbon at grid row k is its strands' hull there (Fold.extent: a walk over every strand in it) and
// their green share (Lod.greenShareAt: another). Neither depends on the camera, only on the layout (the fold's
// openness, `ver`) and the grid (`gridH`), so they are worked out once a row and kept, in world units, until either
// changes: a pan or a time-only zoom reads them back, and a frame turns them into screen points (view.ts drawMerged,
// through the camera) without walking a single strand. A clade whose rows on screen lie wholly off it to the side is
// known from those rows alone (Rows.hull), before any point is made.
//
// The points stay the canvas path view.ts has always made (screen space: the ribbon's inset, the forks' cuts and the
// peels' steps are measured in pixels), so the look is the same to the bit; what is kept is the world geometry under it.
//
// (The width zoom opens the gaps (fold.ts setScale bumps `ver`), so a pinch that changes the width scale still
// rebuilds the rows on screen once a frame; the rooms answered by range, step 2, is what makes that rebuild cheap.
// A grid change is no layout change: the rows are kept by height across a coarser grid, Ribbons.)

import type { Fold } from './fold';
import type { FanNode } from './layout';
import type { Lod } from './lod';

/** Rows a chunk holds (a clade's rows are kept in chunks of this many, by k). */
const CH = 64;
/**
 * Between two rows of the grid a ribbon's edges are read at rows this many times finer, where its hull does not run straight
 * (Rows.between, ToLaD#647): the grid's rows are ~8 px apart, a power of two that steps as the time zoom doubles, and a hull that turns
 * within a row (a lineage's end, a fork's peel) was drawn as a chord between whichever rows stood there, up to 5 px off and
 * moving with each step. A power of two; at 8, ~1 px of screen: past it nothing shows.
 */
export const ROW_FINE = 8;

/** One merged clade's rows at one layout and grid: per chunk (k / CH), [left, right, green] a row, NaN until asked. */
export class Rows {
  readonly chunks = new Map<number, Float64Array>();
  constructor(
    private readonly owner: Ribbons,
    readonly v: FanNode,
    private readonly i0: number,
    private readonly i1: number,
  ) {}

  /** Row k's chunk (a, made all unasked when new) and its offset in it (j); the last chunk asked kept before the map. */
  private at(k: number): void {
    // (k on the grid drawn; kept by its row on the finest grid since the layout's (Ribbons.step): the same height.)
    k *= this.owner.step;
    const c = Math.floor(k / CH);
    if (c !== this.c || !this.a) {
      let a = this.chunks.get(c);
      if (!a) this.chunks.set(c, (a = this.owner.chunk()));
      this.a = a;
      this.c = c;
    }
    this.j = 3 * (k - c * CH);
  }
  private a: Float64Array | null = null;
  private c = NaN;
  private j = 0;

  /** Row k's [left, right] (world) into out. */
  row(k: number, out: [number, number]): [number, number] {
    this.at(k);
    const a = this.a!;
    const j = this.j;
    if (a[j] !== a[j]) {
      this.owner.fold!.extent(this.i0, this.i1, k, out);
      a[j] = out[0];
      a[j + 1] = out[1];
    } else {
      out[0] = a[j];
      out[1] = a[j + 1];
    }
    return out;
  }

  /** The [left, right] (world) of the row q / ROW_FINE of the way from row k to k + 1, into out. */
  fineRow(k: number, q: number, out: [number, number]): [number, number] {
    if (q === 0) return this.row(k, out);
    if (q === ROW_FINE) return this.row(k + 1, out);
    const a = this.mids(k);
    const j = 2 * q;
    if (a[j] !== a[j]) {
      this.owner.fold!.extent(this.i0, this.i1, k + q / ROW_FINE, out);
      a[j] = out[0];
      a[j + 1] = out[1];
    } else {
      out[0] = a[j];
      out[1] = a[j + 1];
    }
    return out;
  }

  /**
   * The finer rows (1 .. ROW_FINE - 1) between row k and k + 1 that its edges need to be drawn within `tol` (world) of
   * its hull, ascending, into out: a stretch is halved while its middle row strays from its chord, or, its ends apart, while a
   * quarter of it does (an S about its middle crosses its chord there). A function of the layout, the row and the zoom.
   */
  between(k: number, tol: number, out: number[]): void {
    // (Most rows run straight: how far their middle strays, and then their quarters, kept once read, so a frame asks a number.)
    if (this.devStep !== this.owner.step) {
      this.devStep = this.owner.step;
      this.dev.clear();
      this.mid.clear();
    }
    const c = Math.floor(k / CH);
    let D = this.dev.get(c);
    if (!D) this.dev.set(c, (D = new Float64Array(2 * CH).fill(NaN)));
    const j = 2 * (k - c * CH);
    const e = this.ext;
    /** How far the hull at u of the way strays from the row's chord. */
    const stray = (u: number): number => {
      this.row(k, e);
      const [l0, r0] = e;
      this.row(k + 1, e);
      const [l1, r1] = e;
      this.owner.fold!.extent(this.i0, this.i1, k + u, e);
      return Math.max(Math.abs(e[0] - l0 - (l1 - l0) * u), Math.abs(e[1] - r0 - (r1 - r0) * u));
    };
    if (D[j] !== D[j]) {
      D[j] = stray(0.5);
      this.row(k, e);
      const [l0, r0] = e;
      this.row(k + 1, e);
      D[j + 1] = Math.max(Math.abs(e[0] - l0), Math.abs(e[1] - r0));
    }
    // (D[j + 1]: how far apart its ends are, 0 once its quarters are in D[j].)
    if (!(D[j] > tol) && D[j + 1] > tol) {
      D[j] = Math.max(D[j], stray(0.25), stray(0.75));
      D[j + 1] = 0;
    }
    if (D[j] > tol) this.halve(k, 0, ROW_FINE, tol, out);
  }
  private readonly dev = new Map<number, Float64Array>();
  private devStep = NaN;
  private halve(k: number, a: number, b: number, tol: number, out: number[]): void {
    if (b - a < 2) return;
    const e = this.ext;
    this.fineRow(k, a, e);
    const l0 = e[0];
    const r0 = e[1];
    this.fineRow(k, b, e);
    const l1 = e[0];
    const r1 = e[1];
    const off = (q: number) => {
      const u = (q - a) / (b - a);
      this.fineRow(k, q, e);
      return Math.abs(e[0] - l0 - (l1 - l0) * u) > tol || Math.abs(e[1] - r0 - (r1 - r0) * u) > tol;
    };
    const m = (a + b) / 2;
    const apart = b - a >= 4 && (Math.abs(l1 - l0) > tol || Math.abs(r1 - r0) > tol);
    if (!off(m) && !(apart && (off((a + m) / 2) || off((m + b) / 2)))) return;
    this.halve(k, a, m, tol, out);
    out.push(m);
    this.halve(k, m, b, tol, out);
  }
  private readonly ext: [number, number] = [0, 0];
  /** The finer rows' [left, right] between row k and the next, NaN until asked; for the grid drawn (between()). */
  private mids(k: number): Float64Array {
    let a = this.mid.get(k);
    if (!a) this.mid.set(k, (a = new Float64Array(2 * ROW_FINE).fill(NaN)));
    return a;
  }
  private readonly mid = new Map<number, Float64Array>();

  /** Row k's green share (Lod.greenShareAt; asked only of rows drawn, not of those the hull only reads). */
  green(k: number): number {
    this.at(k);
    const a = this.a!;
    const j = this.j + 2;
    if (a[j] !== a[j]) a[j] = this.owner.lod!.greenShareAt(this.v, k, this.owner.fold!.gridH);
    return a[j];
  }

  /** The hull (world [least left, greatest right]) of rows k0..k1 into out, as drawMerged's points span it. */
  hull(k0: number, k1: number, out: [number, number]): [number, number] {
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = k0; k <= k1; k++) {
      this.row(k, out);
      const l = out[0];
      const r = Math.max(l, out[1]);
      if (l < lo) lo = l;
      if (r > hi) hi = r;
    }
    out[0] = lo;
    out[1] = hi;
    return out;
  }
}

/** Rows kept across a grid this many times coarser than the finest asked since the layout's; past it, made again. */
const KEEP_STEPS = 4;
/** Whether the rows outlast a coarser grid (ToLaD#502); off, they are made again at every grid change, as before (tests). */
let keepAcross = true;
export function setRibbonsKeep(on: boolean): void {
  keepAcross = on;
}

/**
 * Every merged clade's rows at the layout they were asked at, by height; dropped (their chunks pooled) when it changes.
 *
 * A row is a height (y = k * gridH), and the grids are powers of two, so a coarser grid's rows are a finer one's. The rows
 * are kept by their place on the finest grid asked since the layout (`H0`): the grid's change at a gesture's start and
 * end (twice as coarse while the fold moves, view.ts applyFold) and a pinch out read the rows already made, where each
 * made every clade's rows on screen again. A finer grid than H0 (a pinch in), or one more than KEEP_STEPS coarser,
 * starts again from it.
 */
export class Ribbons {
  fold: Fold | null = null;
  lod: Lod | null = null;
  private ver = -1;
  private H = NaN;
  /** The finest grid since the layout's, and the grid drawn's rows' step on it (H / H0). */
  private H0 = NaN;
  step = 1;
  private readonly by = new Map<FanNode, Rows>();
  private readonly pool: Float64Array[] = [];

  /** Clade v's rows (strands i0..i1) at fold f's layout and grid. */
  of(f: Fold, lod: Lod, v: FanNode, i0: number, i1: number): Rows {
    if (f !== this.fold || lod !== this.lod || f.ver !== this.ver) this.reset(f, lod);
    else if (f.gridH !== this.H) {
      const s = f.gridH / this.H0;
      if (keepAcross && s >= 1 && s <= KEEP_STEPS) {
        this.H = f.gridH;
        this.step = s;
      } else this.reset(f, lod);
    }
    let r = this.by.get(v);
    if (!r) this.by.set(v, (r = new Rows(this, v, i0, i1)));
    return r;
  }

  /** A chunk of rows, all unasked. */
  chunk(): Float64Array {
    return (this.pool.pop() ?? new Float64Array(3 * CH)).fill(NaN);
  }

  private reset(f: Fold, lod: Lod): void {
    for (const r of this.by.values()) for (const a of r.chunks.values()) this.pool.push(a);
    this.by.clear();
    this.fold = f;
    this.lod = lod;
    this.ver = f.ver;
    this.H = this.H0 = f.gridH;
    this.step = 1;
  }
}
