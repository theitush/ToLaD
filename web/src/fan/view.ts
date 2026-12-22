// The fan view: the dated tree drawn OneZoom-style with Canvas 2D, and a camera
// with uniform (isotropic) zoom in float64 world coordinates. Height = time.
// Each species is a bundle of its individuals' strands (see layout.ts); zoomed
// in far enough, a branch resolves into the individuals themselves (twigs.ts).
// Gestures come from the shared engine/input.ts.

import { CLASS_TAXA } from './amniote-names';
import { drawPic, hasPic, livePic, PIC_TRIES, prefetchPics } from './wiki';
import { AXIS_ROOM, chainFit, CHAIN_ROOM, flipOn, forkQuiet, FORK_PX as FLIP_FORK_PX, gapLabelsOn, gapNamesOn, LABELS_MA, NOW_PX, toView, turnCanvas, upright } from './flip';
import { CLADE_FONT, CLADE_PX, GapNames, SPECIES_FONT, SPECIES_PX, type WrittenName } from './gapnames';
import { columnGaps, gapCut, gapHands, gapOpens, ownLanes, picAt, picRanges, tier, tipOrder, type Guest, type Member, type PicCand, type PicRange, type Tier } from './gaplabels';
import { GROUP_D, LABEL_AXIS_X, labelMode, PIC_D, PIC_LIFT, PIC_ROOM, PIC_S, picBox, type PicSpot } from './pics';
import { coverLadder, keepOnScreen, placeSlots } from './slide';
import { bandMeets, labelIndexOn, laneSlack, runsOver, slideWindow, TipIndex, tipHeld, tipRoomsKept, WIN_PX } from './labelindex';
import { formatCount, formatMass } from '../data/count';
import { stamp } from '../stamp';
import { DOUBLE_TAP_MS, Input, type InputHandlers } from '../engine/input';
import { clipPoly, FanCamera, LABELS_SHARE, type Camera } from './camera';
import { ease, isNode, laneAt, laneW, layoutFan, leftAt, nearestStrand, nodeLeftAt, nodeQ, segAt, STEM_FADE_MA, typedFrom, type Fan, type FanBranch, type FanNode, type Measure, type WidthMode } from './layout';
import type { CladeRec, SpeciesRec } from './panthera';
import { FanGL, rgb01, SEG_F, type Batches, type ChordStyle } from './meshgl';
import { Ribbons, ROW_FINE } from './ribbons';
import { Lod, lodIndexOn } from './lod';
import type { Fold, FoldState } from './fold';
import { forkMode, grayOn, LABEL_PILL, peelSteps, Steady } from './steady';
import { LADDER, Territories, type CutItem, type Ref, type RowsOf } from './cut';
import { COLUMN_DIM, columnSpans, EVENT_TINT, eventAt, eventSpans, kindColSpans, type EventSpan } from './colstyle';
import { EST_KIND, estLook, estOnTree, type EstKind } from './history';
import { columnBirth, KIND_FONT, kindKey, kindShare, placeKindNames, drawKindNames, type KindName, type KindStrand } from './kindnames';
import { allUnknown, cladeDashes, DASH_OFF, DASH_ON, DASH_PERIOD, DASH_SKIP, DASH_W, dashAt, DashRows, strandDashes, unknownLook } from './dashed';
import { CHORD_TOL_PX, DIM_NARROW, DIM_WIDE, laneDim, LINEAGE, pathFrame, TwigModel } from './twigs';
import type { RectBatch } from './meshgl';
import { FAMILY_EN, familyLabel, HIGHLIGHT_STOPS, ORDER_EN, ORDER_TAXA, taxonKey, type Split } from './splits';
import { Brackets, foldedFrame, forkLeaders, forkNames, latinOf, rankOf, STACK_MOST, TAXON_EN, type ForkLines, type StackAt } from './brackets';
import { axisInset, drawWorldOver, drawWorldUnder, worldFlags, type Box } from './world';

export type { Camera } from './camera';

/** What the widths count when the page opens (ToLaD#276): `?width=mass` (TOLAD_WIDTH=mass in node) weighs the individuals by their adult mass. */
export function initialMeasure(): Measure {
  try {
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('width') === 'mass') return 'mass';
  } catch {
    /* no URL */
  }
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.TOLAD_WIDTH === 'mass' ? 'mass' : 'individuals';
}

/** Alive now: the one luminous colour. */
export const GREEN = '#3fd286';
/** Line ended: a cool slate, darker than both greens (told apart by lightness too, not hue alone). */
export const GRAY = '#67737f';
/** The ground (app.css --ground): spruce at night. */
export const BG = '#0c1714';
/** Text on the canvas (app.css --ink, --ink-2, --ink-3). */
const INK = '#e8f0ea';
const INK2 = '#a9b8ae';
const INK3 = '#7d8e84';
/** A family's label (ToLaD#146): a pale green, the level above the species. */
const FAMILY_INK = '#b9e6c9';
/** Type (app.css): a condensed sans for all that is read at a glance, a serif italic for Latin names. */
export const SANS = "'Sofia Sans Condensed', 'Avenir Next Condensed', 'Roboto Condensed', 'Arial Narrow', system-ui, sans-serif";
export const SERIF = "'Newsreader', 'Iowan Old Style', Georgia, serif";
const font = (spec: string, family = SANS) => `${spec} ${family}`;
/** A species' label: its name, upright on a dark pill LABEL_PILL px across, LABEL_PAD px past each end of the text. */
const LABEL_FONT = '650 15px';
/** The "+x" badge at a pill's top end (ToLaD#197): its type, smaller and quieter than the name; the gap from the name before it. */
const PLUS_FONT = '600 11px';
const PLUS_GAP = 6;
const LABEL_PAD = 8;
/** A level's flight under way (ToLaD#258, #271): the level it lands on and its frame, so a tap or double-tap mid-flight goes on from there. */
type Step = { lv: Level; cam: Camera };
/** Where a tap's flight landed (FanView.tapAt). */
type TapAt = { b: FanBranch | null; v: FanNode | null; cam: Camera };
/** A screen's edge among the strands (FanView.place): t of the way from site i to the next (strandSites), and px of screen past that (past the tree's ends only). */
type StrandEdge = { i: number; t: number; px: number };
/**
 * Where a view is, in terms that hold in any layout of the same tree (FanView.place, ToLaD#412): its level (a clade by
 * its place in fan.nodes, a species by its strand), whether the view sits on that level's frame, and if not the strands
 * at the screen's edges and the time window.
 */
export type Place = { node: number; strand: number; framed: boolean; left: StrandEdge; right: StrandEdge; cam: Camera; card?: boolean };
/** The card open, in terms a reload of the same page finds again (FanView.cardKey, ToLaD#478): its species' strand, the point touched (world x, Ma), whether it shows the lineage there, the event it explains (-1: none). */
export type CardKey = { strand: number; x?: number; ageMa?: number; lineage: boolean; k: number };
/**
 * The view is "inside" a level's frame when it is zoomed in at least this far less than it (15 %), width and time
 * together (the area's scale): levelNow's. (Zoomed in past it, a pinch or a "+x" into part of it, a double-tap still goes
 * up from it, never back to its own frame: ToLaD#301.)
 */
const BACK_SLACK = 1.15;
/** The level the view was at is kept while the view is within half a screen of its frame and zoomed at most this far from it (ToLaD#311). */
const LEVEL_KEEP = 1.6;
/** A touch that has moved this many px is a pan, not a tap (engine/input.ts's tap): a level's flight under it stops (ToLaD#301). */
const TOUCH_SLOP = 12;
/** A tap's next level (ToLaD#258) is one whose frame stands more than this many px off the view's: nearer, it is passed. */
const LEVEL_PX = 12;
/** The level the view is at (levelNow) is worked out at most this often (ms) while the camera moves without a gesture (a wheel). */
const LEVEL_MS = 200;
/**
 * The species card's reach up from the phone's foot, as a share of the phone's height, at most (ToLaD#509: the sheet is held to it, its
 * content scrolling inside, FanApp's `--card-share`), and the room the landings leave it before any card has been laid out on the page
 * (ToLaD#496; cardReach after): most cards fill it (the title, the picture's and the range's boxes, the counts and the history chart).
 */
export const CARD_SHARE = 0.5;
/** The species card's reach up from the phone's foot (px), as last laid out (FanView.cardBox, ToLaD#496): the page's, kept across views (a look's switch builds a new one). 0: none yet. */
let cardReach = 0;
/** The scale bar and legend at the bottom (px): labels fade out over the 30 px above it. */
export const LABEL_BOTTOM_PX = 104;
/** Folded: how far (px) below the order's start its stem fades out (drawStemFade, ToLaD#210). */
const STEM_END_PX = 48;
/** A merged ribbon stands this far (px) inside its hull on each side, a quarter of its width at most: dark shows between neighbours, whose real gaps are sub-pixel (ToLaD#389). */
const RIBBON_INSET_PX = 1;
/** A lane's living glow at full strength from this green width (px) up, thinner ones in proportion: a family of thin columns side by side glows as one (ToLaD#231). */
const GLOW_W = 6;
/** A column with no styled spans on screen (drawStrand): shared, never written. */
const NO_HELD: [number, number, number][] = [];
/** No marked stretches on screen (drawLanes' laneKinds). */
const NO_KIND: number[] = [];
/** A column with no dashed stretch (dashed.ts): its band all along. */
const NO_DASH: number[] = [];
/** No fork cuts (forkMode peel: the lanes run whole through every peel). */
const NO_CUTS: number[] = [];
/** No merged clades (a level with no orders): one array, so Steady.setMerged knows it unchanged. */
const NO_MERGED: FanNode[] = [];
/** The glow fades out across a lean: gone where the lane runs √(1 + s²) - 1 = GLOW_LEAN off straight down (s ≈ 0.75 px per px). */
const GLOW_LEAN = 0.25;

/** camera.frame's fork: this many px up from the screen's foot. */
const FRAME_BOTTOM = 150;
/** A level's start (its fork, a species' split) stands this many px up from the screen's foot, just over the scale bar (ToLaD#288). */
const FORK_PX = LABEL_BOTTOM_PX;
/** The scale bar's top from the screen's foot where it has no element to measure (px; tests). */
const SCALE_PX = 60;
/** Gap (px) between a label's name pill and its picture right under it (ToLaD#358: one unit at the tip; #373: the name on top). */
const LABEL_UNDER = 4;
/**
 * tipLabels' budget a frame (ToLaD#279), in strands read on a row by clearIn (~0.3 µs each in node): past it the rest wait. With the
 * rooms kept per zoom (clearAt, ToLaD#502) only a zoom's first pass reads them all: of 1,261 frames of tiprooms.test's gestures and
 * random cameras it ran out in 0 on the mammals, 2 on the amniotes (a pinch's first frames at home). One fossil's own budget (TIP_TRY,
 * 8,000, "as if crossed") is gone: it ran out in 65 and 45 of them, each a name the rule gives (a pan, reading the kept rooms, found it).
 */
export const TIP_WORK = 150_000;
/** clearScan looks at the clock every so many strands it reads across, so a choice over frames (tipLabels) can stop inside one long scan. */
const SCAN_STEP = 64;
/** What clearScan throws where a choice over frames has run out of this frame's time (tipLabels, ToLaD#631). */
const SCAN_PAUSE = { pause: true };
/** How far (px) a frame's stretches may stand past the ones clearAt kept, and be read from them: a pan's rounding of screen x (ToLaD#502); and of screen y, where two labels touch (ToLaD#279). */
const TIP_HAIR = 1e-6;
/** A fossil group tipLabels names as one (FanView.tipGroupsOf, ToLaD#279). */
type TipGroup = { v: FanNode; f: number; l: number; young: number; c: number; r: number; open: number; sub: TipGroup[] };
/** A fossil named at its tip (FanView.tipChoice): its strand, its name as laid there, its picture's top (screen), its fork's row, whether its name stands in its branch
 * (under its picture), the fossil group it names (tipGroupsOf), if one, and its picture's size and centre across (0 and NaN: none). */
type TipNamed = { k: number; s: LabelSpot; top: number; start: number; under: boolean; one: TipGroup | null; d: number; px: number };
/** Two boxes [x0, y0, x1, y1] share some area (touching is not meeting). */
const boxesMeet = (p: readonly number[], q: readonly number[]): boolean => p[0] < q[2] && p[2] > q[0] && p[1] < q[3] && p[3] > q[1];

/** Keeps the items of `a` that `keep` holds, in place (a frame's lists are shared: picSpots is its pictures'). */
function keepIn<T>(a: T[], keep: (t: T, i: number) => boolean): void {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (keep(a[i], i)) a[n++] = a[i];
  a.length = n;
}

/**
 * A fixed overlay is occupied space (ToLaD#608; map labelling's rule for what stands on the map, as the buttons are here, labelTop): a label meeting one of
 * `over` gives way while they meet, as a name a picture meets does (#469). One label of the cut (spots[i], pics[i], items[i], ToLaD#358) goes whole; the
 * others' names, pills and pictures each on their own.
 */
export function giveWay(cut: CutLabels, over: readonly (readonly number[])[]): void {
  if (!over.length) return;
  const meets = (b: readonly number[]) => over.some((q) => boxesMeet(q, b));
  const n = cut.items.length;
  if (n && cut.spots.length === n && cut.pics.length === n) {
    const go = cut.spots.map((s, i) => meets(s.box) || meets(picBox(cut.pics[i])));
    keepIn(cut.items, (_, i) => !go[i]);
    keepIn(cut.spots, (_, i) => !go[i]);
    keepIn(cut.pics, (_, i) => !go[i]);
  } else {
    keepIn(cut.spots, (s) => !meets(s.box));
    keepIn(cut.pics, (p) => !meets(picBox(p)));
  }
  keepIn(cut.names, (s) => !meets(s.box));
  cut.pics.forEach((p, i) => (p.i = i));
}
/**
 * The longest name pill (px, ToLaD#373): a label's height never depends on its name, a longer one is cut short. About
 * the 90th percentile of the mammals' names and clades (10.5 % cut), past all but 1 % of the carnivores', all the cats'.
 */
const LABEL_CAP = 165;

/**
 * A name pill (ToLaD#333, view.ts cutLabels): the name upright on a dark pill, the same text and size at every zoom,
 * right over its item's picture inside the item's territory (ToLaD#358, #373), its "+x" at its top end.
 */
export interface LabelSpot {
  /** The spot's key: the name's id and the place (`tip`, `in`, `right`, `left`). */
  key: string;
  /** The name's id (cutLabels' key). */
  id: string;
  place: 'tip' | 'in' | 'right' | 'left' | 'fam' | 'over';
  /** Plain text in this font, no pill (ToLaD#458): a title in its gap, a species' name in its branch. */
  plain?: string;
  /** A family's label (`fam`, ToLaD#146): the screen x span of its species, bracketed under the pill. */
  span?: [number, number];
  /**
   * A "+x" label's branches (ToLaD#368, #373): the screen x of its item's first branch's left edge and its last's right
   * edge at the label's foot (the gap under its picture, screen y; with its tip at "now", just above the now line), which
   * a hairline spans there, a tick down on each outer edge, so it wraps them whole (ToLaD#433). Drawn on the old view (`?flip=0`) only: on the tree on its side
   * a group's title stands at its branch's top and the forks say where it splits (ToLaD#482). A look only: no tap or placement reads it.
   */
  over?: [number, number, number];
  /** A cut item's label (ToLaD#359): the item's strands, first and last, which a tap on it goes into (tapItem). */
  run?: Run;
  /** The species (b) or the lineage (v) it names. */
  b?: FanBranch;
  v?: FanNode;
  /** A curated event's label (ToLaD#141): its index in `b.sp.history.events`. */
  ev?: number;
  text: string;
  rank: Rank;
  /** Centre x of the pill and its bottom (screen px): the text reads up from there. */
  x: number;
  y1: number;
  /** The pill [x0, y0, x1, y1]. */
  box: [number, number, number, number];
  /** A level's name over other columns (ToLaD#262): taken only when no clear spot is. */
  loose?: boolean;
  /** 0–1: how fully this spot is there (see above). */
  fit: number;
  /** A species' pill on its tip: the px kept at its top end for its "+x" badge (ToLaD#197), part of `box`. */
  plus?: number;
  /** A family's pill (ToLaD#212): the family it names (a `fam` spot's, or a species' pill standing for its family). */
  fam?: FanNode;
  /** The species whose picture it carries, when not its own `b` (a family's: its commonest living species, ToLaD#212). */
  pic?: FanBranch | null;
  /**
   * A name alone's picture (ToLaD#400): its disc, PIC_D across like any, centred at (x, y), under its pill. Then `y1` is
   * the pill's foot and `box` holds the pill and the disc together, the disc's width: what the placing, the taps and the brackets go by.
   */
  disc?: { y: number; lv: Level };
}

/** A frame's labels from the cut (ToLaD#333, #358): one per item, its name pill and its picture, and its "+x" species. */
export interface CutLabels {
  spots: LabelSpot[];
  groups: Map<string, FanBranch[][]>;
  /** (`held`: a label of several branches, held on screen; else of one branch, staying with it, placeX.) */
  pics: (PicSpot & { lv: Level; face: FanBranch; run?: Run; held: boolean })[];
  /** The cut (tests read it), and per shown item its pill and picture (`spots[i]`, `pics[i]`: one label, ToLaD#358). */
  items: CutItem[];
  /** The whole cut meeting the screen, its labels shown or not (tapItem's next split counts its pieces on it). */
  all: CutItem[];
  /** The second tier (ToLaD#396): names alone, on pieces of the items with room for a pill but not a picture. The screen's frame only. */
  names: LabelSpot[];
}

/** What an item's label says (ToLaD#358): the clade or species it names, its text, its picture's species, its "+x". */
export interface ItemName {
  lv: Level;
  text: string;
  face: FanBranch;
  hid: FanBranch[][];
}

/** The territories (cut.ts) with what the labels read off a cut item: its youngest tip, its name, the species its "+x" counts. */
class CutTerritories {
  readonly t: Territories;
  /** Per node: its youngest tip (world y, "now" at most), its individuals alive now. */
  private readonly young: Float64Array;
  private readonly alive: Float64Array;
  private readonly now: number;
  constructor(fan: Fan, fold: Steady, w: number) {
    this.t = new Territories(fan, fold, w);
    this.now = fan.time.y(0);
    this.young = typedFrom(Float64Array, fan.nodes, (v) => {
      let y = Infinity;
      for (const b of v.strands) y = Math.min(y, Math.max(b.tipY, this.now));
      return y;
    });
    primeAlive(fan);
    this.alive = typedFrom(Float64Array, fan.nodes, (v) => groupAlive({ v }));
  }
  /** Daughter k's (a node's index, ~ a strand's) youngest tip (world y). */
  youngOf(k: number): number {
    return k >= 0 ? this.young[k] : Math.max(this.t.strands[~k].tipY, this.now);
  }
  /** Daughter k's individuals alive now. */
  aliveOf(k: number): number {
    return k >= 0 ? this.alive[k] : groupAlive({ b: this.t.strands[~k] });
  }
  private readonly best = new Map<number, number>();
  /** Daughter k's most populous named clade or species (itself if named; a node's index, ~ a strand's). Ties: the leftmost. */
  bestNamed(k: number): number {
    if (k < 0 || latinOf(this.t.nodes[k].split)) return k;
    let out = this.best.get(k);
    if (out === undefined) {
      for (const d of this.t.kids[k]) {
        const c = this.bestNamed(d);
        if (out === undefined || this.aliveOf(c) > this.aliveOf(out)) out = c;
      }
      this.best.set(k, out!);
    }
    return out!;
  }
  /**
   * The widest clade daughter k (a node's index, ~ a strand's) is in whose species are all in strands f..l: k climbed
   * while its parent's are. An item's head climbed is the branch its label stands on: the same whether the clade is one
   * item or a daughter of it with her sisters riding on her.
   */
  whole(k: number, f: number, l: number): number {
    const { nodes, strands, first, last, index } = this.t;
    for (let u = k >= 0 ? nodes[k].parent : strands[~k].node; u; u = u.parent) {
      const j = index.get(u)!;
      if (first[j] < f || last[j] > l) break;
      k = j;
    }
    return k;
  }
  private readonly names = new Map<string, ItemName>();
  /**
   * Item r's label (ToLaD#358): the most populous (individuals alive now) named clade or species among those it
   * stands for, by its English name where there is one, else its Latin; its picture that one's most populous living
   * species (a fossil's own); "+x" every species of the item with no label of its own (all but the named species).
   */
  nameOf(r: Ref & { parts?: readonly number[] }): ItemName {
    const key = `${r.f}:${r.l}`;
    let out = this.names.get(key);
    if (out) return out;
    const { nodes, strands } = this.t;
    // (Its whole clades: each part climbed while its parent's species are all the item's.)
    let pick = NaN;
    for (const p of r.parts ?? [r.head]) {
      const c = this.bestNamed(this.whole(p, r.f, r.l));
      if (Number.isNaN(pick) || this.aliveOf(c) > this.aliveOf(pick)) pick = c;
    }
    const lv: Level = pick < 0 ? { b: strands[~pick] } : { v: nodes[pick] };
    const face = lv.b ?? groupFace(lv.v) ?? lv.v.strands[0];
    const hid: FanBranch[][] = [];
    for (let i = r.f; i <= r.l; i++) if (strands[i] !== lv.b) hid.push([strands[i]]);
    out = { lv, text: lv.b ? levelText(lv.b) : levelName(lv.v), face, hid };
    this.names.set(key, out);
    return out;
  }
  /** Per node: its first and last strand standing on its youngest row (ToLaD#417): "now", unless all of it is fossil. */
  private readonly standing = new Map<number, [number, number]>();
  /** Daughter k's branch where its label stands, its youngest row (returned, world y; `out`: world x, its first strand's left to its last's right). */
  branchOf(k: number, out: [number, number]): number {
    const S = this.t.strands;
    const y = this.youngOf(k);
    let ends: [number, number];
    if (k < 0) ends = [~k, ~k];
    else {
      const e = this.standing.get(k);
      if (e) ends = e;
      else {
        const on = (i: number) => Math.max(S[i].tipY, this.now) <= y + 1e-9;
        let [a, b] = [this.t.first[k], this.t.last[k]];
        while (a < b && !on(a)) a++;
        while (b > a && !on(b)) b--;
        this.standing.set(k, (ends = [a, b]));
      }
    }
    out[0] = leftAt(S[ends[0]], y);
    out[1] = leftAt(S[ends[1]], y) + laneAt(S[ends[1]], y).w;
    return y;
  }
  /**
   * Strands f..l's branches at a label's foot (ToLaD#368): the middles (world x) of the first and last of them that
   * reach row `foot` (world y), which place the label, then the first's left edge and the last's right (ToLaD#433),
   * which its line spans; or null. Above the first row any of them is at ("now", or their youngest tip, the foot
   * just over the now line, ToLaD#373) the strands of that row: the tips the ticks come down on, and it moves on
   * continuously as the row comes down past it. The strands stand side by side in drawn order, never crossing, each
   * inside its share of the row, so they are inside the item's share there and no two items' spans meet.
   */
  reach(f: number, l: number, foot: number): [number, number, number, number] | null {
    const S = this.t.strands;
    const now = this.now;
    // (The first row any strand is at: "now" as soon as a living one is met.)
    let first = Infinity;
    for (let i = f; i <= l && first > now; i++) first = Math.min(first, Math.max(S[i].tipY, now));
    const wy = Math.max(foot, first);
    const on = (i: number) => Math.max(S[i].tipY, now) <= wy + 1e-9;
    let a = f;
    while (a <= l && !on(a)) a++;
    if (a > l) return null;
    let b = l;
    while (!on(b)) b--;
    const mid = (s: FanBranch) => leftAt(s, wy) + laneAt(s, wy).w / 2;
    return [mid(S[a]), mid(S[b]), leftAt(S[a], wy), leftAt(S[b], wy) + laneAt(S[b], wy).w];
  }
  /** The smallest clade with all of strands f..l. */
  meet(f: number, l: number): FanNode {
    const { first, last, index, strands } = this.t;
    let u = strands[f].node;
    for (;;) {
      const j = index.get(u)!;
      if ((first[j] <= f && last[j] >= l) || !u.parent) return u;
      u = u.parent;
    }
  }
  /** Clade v's territory (world x) at the layout as it stands. */
  spanOf(v: FanNode): [number, number] | null {
    const j = this.t.index.get(v);
    return j === undefined ? null : this.t.span(j);
  }
}

/** Priority: species before lineages, then the wider column first, then tree order. */
type Rank = [number, number, number];

/** Each branch's styled column spans (colstyle.ts) in world y: [top, bottom, dim]; world-fixed, so built once per layout. */
const colSpanCache = new WeakMap<FanBranch, [number, number, number][]>();
export function colSpansY(fan: Fan, b: FanBranch): [number, number, number][] {
  let out = colSpanCache.get(b);
  if (!out) {
    out = columnSpans(b.sp, b.t0)
      .filter((s) => COLUMN_DIM[s.style] > 0)
      .map((s) => [fan.time.y(s.ago1 / 1e6), fan.time.y(s.ago0 / 1e6), COLUMN_DIM[s.style]]);
    colSpanCache.set(b, out);
  }
  return out;
}

/** The estimate kinds the tree marks, in ChordStyle.kinds' order (index 1 on; ToLaD#615). */
export const MARKED_KINDS: Exclude<EstKind, 'held'>[] = ['counts', 'genetic', 'habitat', 'model'];
/** Each fan's strands with marked stretches (colstyle.ts kindColSpans, ToLaD#615), their spans in world y: built once a layout. */
const kindCache = new WeakMap<Fan, KindStrand[]>();
export function kindStrands(fan: Fan): KindStrand[] {
  let out = kindCache.get(fan);
  if (!out) {
    out = [];
    for (const b of fan.branches) {
      const spans = kindColSpans(b.sp, b.t0);
      if (spans.length) out.push({ b, spans: spans.map((s) => ({ top: fan.time.y(s.ago1 / 1e6), bot: fan.time.y(s.ago0 / 1e6), kind: s.kind, idx: MARKED_KINDS.indexOf(s.kind) + 1 })) });
    }
    kindCache.set(fan, out);
  }
  return out;
}
const kindOfBranch = new WeakMap<Fan, Map<FanBranch, KindStrand>>();
/** Branch b's marked stretches (kindStrands), or none. */
function kindsOf(fan: Fan, b: FanBranch): KindStrand | undefined {
  let m = kindOfBranch.get(fan);
  if (!m) kindOfBranch.set(fan, (m = new Map(kindStrands(fan).map((k) => [k.b, k]))));
  return m.get(b);
}

/** Each branch's curated events (colstyle.ts eventSpans, ToLaD#141) in world y: `top` (younger) to `bot`; world-fixed. */
export interface EventY extends EventSpan {
  top: number;
  bot: number;
}
const colEventCache = new WeakMap<FanBranch, EventY[]>();
export function colEventsY(fan: Fan, b: FanBranch): EventY[] {
  let out = colEventCache.get(b);
  if (!out) {
    out = eventSpans(b.sp, b.t0).map((s) => ({ ...s, top: fan.time.y(s.ago1 / 1e6), bot: fan.time.y(s.ago0 / 1e6) }));
    colEventCache.set(b, out);
  }
  return out;
}
/** How far (px) above or below a window a touch still opens it. */
const EVENT_REACH_PX = 10;

/** How long (ms) after the fold last moved the columns' edges are made exact (FanView.applyFold). */
const FOLD_REST_MS = 120;
/**
 * The columns' models keep at most about this many bytes of samples (FanView.trimModels, ToLaD#502), more only while
 * one frame reads more: the least recently read go first.
 */
const MODEL_BYTES = 64 * 2 ** 20;
/** The fold's rows at a level with orders above its families (the mammals: every row folds ~5,900 strands): about this many px apart (else 3), ToLaD#247. */
const GRID_PX_ORDERS = 8;

/** How much a flight zooms out to pan (ToLaD#246): van Wijk–Nuij's ρ (√2 theirs; less, a long trip zooms out less). */
export const FLY_RHO = 1.2;
/** A flight's time (ms, ToLaD#246): this much ... */
const FLY_MS0 = 650;
/** ... and this much per unit of path (flightPath S: a screen panned, or e^ρ zoomed), ... */
const FLY_MS_PER = 220;
/** ... within these. */
const FLY_MS_MIN = 900;
const FLY_MS_MAX = 1800;

/** A flight's duration (ms) for a path S long (flightPath, ToLaD#246): longer the farther it goes, 0.9–1.8 s. */
export function flightMs(S: number): number {
  return Math.min(FLY_MS_MAX, Math.max(FLY_MS_MIN, FLY_MS0 + FLY_MS_PER * (Number.isFinite(S) ? S : 0)));
}

/** The shortest share of a flight its ease speeds up over (and slows down over, at the end): see flightEase. */
const FLY_RAMP_MIN = 0.15;

/**
 * A flight's ease (ToLaD#246, #293): u (time, 0 to 1) to e (share of its path). Up to the time cap it is the sine ease
 * (slow in, fastest midway, slow out). A flight the cap cuts short (flightMs) cruises instead: it speeds up over the
 * first share r of its time on the sine's quarter, keeps that speed, and slows over the last r, so its fastest frame is
 * no faster than it must be (a cross-order flight at species depth zooms out ~10^4 and back in, ToLaD#293). r = ½ is
 * the sine ease itself.
 */
export function flightEase(S: number, ms: number): (u: number) => number {
  const want = FLY_MS0 + FLY_MS_PER * (Number.isFinite(S) ? S : 0);
  // (The speed at the sine's peak, π/2, as much slower as the cap made the flight shorter; the ramps from it.)
  const c = 1 - 2 / Math.PI;
  const V = Math.max(1 / (1 - 2 * FLY_RAMP_MIN * c), (Math.PI / 2) * Math.min(1, ms / want));
  const r = Math.min(0.5, (1 - 1 / V) / (2 * c));
  if (r >= 0.5) return (u) => (1 - Math.cos(Math.PI * u)) / 2;
  const ramp = (u: number) => V * ((2 * r) / Math.PI) * (1 - Math.cos((Math.PI * u) / (2 * r)));
  const mid = V * ((2 * r) / Math.PI);
  return (u) => (u <= r ? ramp(u) : u >= 1 - r ? 1 - ramp(1 - u) : mid + V * (u - r));
}

/** ln cosh x, without overflow. */
function lnCosh(x: number): number {
  const a = Math.abs(x);
  return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2;
}

/**
 * One axis of a flight (ToLaD#246): van Wijk & Nuij's smooth zoom-and-pan from a view `w0` wide (world) to one `w1`
 * wide, `d` away (world). S: its length (log-zoom ÷ ρ plus pan in screens, as the eye sees it). at(e), e from 0 to 1
 * along it at even speed: the view's width there and the share of the pan done (0 to 1). A long trip zooms out to
 * see both ends, pans, zooms in. Two views that overlap need no such climb (ToLaD#413): the flight is the plain zoom
 * between them, about the one point of the world that stands at the same place on screen in both (or a plain pan, at
 * one zoom), so each thing on screen goes straight from where it is to where it lands, never back. Its length, so its
 * time, stays the trip's.
 */
export function flightPath(w0: number, w1: number, d: number): { S: number; at(e: number): [number, number] } {
  const rho = FLY_RHO;
  const r2 = rho * rho;
  if (!(w0 > 0) || !(w1 > 0) || !Number.isFinite(w0) || !Number.isFinite(w1)) return { S: 0, at: (e) => [w1, e] };
  if (!(d > 1e-6 * Math.max(w0, w1))) {
    // (No pan to speak of: log-zoom, any pan kept to a fixed point on screen.)
    const S = Math.abs(Math.log(w1 / w0)) / rho;
    return { S, at: (e) => { const w = w0 * Math.pow(w1 / w0, e); return [w, w0 === w1 ? e : (w0 - w) / (w0 - w1)]; } };
  }
  const b0 = (w1 * w1 - w0 * w0 + r2 * r2 * d * d) / (2 * w0 * r2 * d);
  const b1 = (w1 * w1 - w0 * w0 - r2 * r2 * d * d) / (2 * w1 * r2 * d);
  const r0 = -Math.asinh(b0);
  const r1 = -Math.asinh(b1);
  const S = (r1 - r0) / rho;
  if (d < (w0 + w1) / 2) {
    const q = Math.log(w1 / w0);
    return { S, at: (e) => { const w = w0 * Math.exp(q * e); return [w, q === 0 ? e : (w0 - w) / (w0 - w1)]; } };
  }
  return {
    S,
    at: (e) => {
      const s = e * S;
      const w = w0 * Math.exp(lnCosh(r0) - lnCosh(rho * s + r0));
      const u = (w0 / r2) * Math.exp(Math.log(Math.abs(Math.sinh(rho * s)) || 1e-300) - lnCosh(rho * s + r0));
      return [w, Math.min(1, Math.max(0, u / d))];
    },
  };
}

/** A lineage's species' rooms, side by side above its split: their world x span [x0, x1]. */
const spanCache = new WeakMap<FanNode, [number, number]>();
export function familySpan(v: FanNode): [number, number] {
  if (isFolded(v.strands)) return spanOf(v.strands);
  let s = spanCache.get(v);
  if (!s) spanCache.set(v, (s = spanOf(v.strands)));
  return s;
}

const isFolded = (bs: readonly FanBranch[]): boolean => {
  const fold = bs[0]?.tess.fold;
  return !!fold && fold.left(0, bs[0].tess.time.y(0)) !== null;
};

/** A level's fossils are dwarfed when its span at "now" is more than this many times what they and their kin stood in. */
export const FIT_DWARF = 3;

/**
 * Where a level's fossils lived (Fit fossils, ToLaD#289): the world x its columns took (each at its own width
 * there) from the level's start up to its youngest fossil group's end (fossilEnd), or null when it has no fossil or its span at "now"
 * (familySpan) is under FIT_DWARF times that: the living columns' widening since is left to run off the screen. A frame whose time
 * runs on to world y `top`, younger than that (a highlight's stop, stopFrame: the Hominins' to Neanderthals' ~40 kya), holds its
 * fossils' columns to there too, each to its own end, so every fossil's tip in its time stands on it (ToLaD#279: Neanderthals,
 * H. erectus and H. floresiensis had theirs off the screen's edges); the living's widening since is still left out.
 */
export function fossilSpan(fan: Fan, v: FanNode, top = Infinity): [number, number] | null {
  const yEnd = fossilEnd(fan, v);
  if (yEnd === null) return null;
  const s: [number, number] = [Infinity, -Infinity];
  const take = (b: FanBranch, lo: number, hi: number) => {
    for (let k = 0; k <= 32; k++) {
      const y = lo + ((hi - lo) * k) / 32 - (k === 32 ? 1e-9 : 0);
      const w = laneAt(b, y).w;
      const l = leftAt(b, y, w);
      s[0] = Math.min(s[0], l);
      s[1] = Math.max(s[1], l + w);
    }
  };
  for (const b of v.strands) {
    const hi = Math.min(b.splitY, v.yBot);
    const lo = Math.max(b.tipY, yEnd);
    if (hi > lo) take(b, lo, hi);
  }
  if (!(s[1] > s[0])) return null;
  const [a, z] = familySpan(v);
  if (!(z - a > FIT_DWARF * (s[1] - s[0]))) return null;
  for (const b of v.strands) {
    const [lo, hi] = [Math.max(b.tipY, top), Math.min(b.splitY, v.yBot, yEnd)];
    if (hi > lo && (b.sp.extinct || !(b.pop.aliveAt(0) > 0))) take(b, lo, hi);
  }
  return s;
}

/**
 * World y of a level's youngest fossil group's end (ToLaD#298): of its groups one level down (nextLevels) with no
 * member alive now, the one whose last member died nearest "now"; null when every group has one alive. (At the
 * Hominins the Homo group, the humans in it, is no fossil: its fossils' ~40 kya would leave the australopiths and
 * Paranthropus, the level's own fossils, at the screen's foot.)
 *
 * Null too when its fossil groups are fewer than its living ones (ToLaD#352): a group's label stands at its tip, a
 * living group's at "now", a fossil's in the past, and a level is framed where most of its groups' labels stand. A
 * frame on the fossils' era puts "now" above the screen, and with it every living group's name and picture: at the
 * Great apes one stem fossil (Sahelanthropus) framed the screen on its own sliver of a column, the chimpanzees,
 * gorillas, orangutans and hominins all off it.
 */
function fossilEnd(fan: Fan, v: FanNode): number | null {
  const gone = (b: FanBranch) => b.sp.extinct || !(b.pop.aliveAt(0) > 0);
  let y = Infinity;
  let fossil = 0;
  let living = 0;
  for (const g of nextLevels(fan, v)) {
    const bs = g.b ? [g.b] : g.v.strands;
    // (A group of fossils placed by name, a fossil genus the data grafts by taxonomy, has no place in the tree to frame a level on (keptOf, ToLaD#279): at
    // Rodentia some fifty such genera beside three living groups.)
    if (bs.every((b) => b.sp.placed)) continue;
    if (bs.every(gone)) {
      fossil++;
      for (const b of bs) y = Math.min(y, b.tipY);
    } else living++;
  }
  return y < Infinity && fossil >= living ? y : null;
}

/**
 * The world y a level's frame puts where "now" would stand (ToLaD#298): a level framed on its
 * fossils (fossilSpan) has its youngest fossil group's end there, "now" (and the living columns' last ~40 kyr, which
 * log time gives most of the screen) above the screen; otherwise null ("now" there).
 */
export function fossilTop(fan: Fan, v: FanNode): number | null {
  // (A level with nothing alive (a fossil family placed by name, as the pangolins' Patriomanidae): its fossils are all it holds, so it is framed on their time, to its
  // youngest's end, whatever its kin did since, ToLaD#279. To "now", its three fossils stood at the screen's foot under 17 Myr of nothing.)
  let young = Infinity;
  for (const b of v.strands) {
    if (!b.sp.extinct && b.pop.aliveAt(0) > 0) {
      young = NaN;
      break;
    }
    young = Math.min(young, b.tipY);
  }
  if (young < Infinity) return young;
  return fossilSpan(fan, v) ? fossilEnd(fan, v) : null;
}

/** The world x a level is framed on: its span at "now" (familySpan), or where its dwarfed fossils lived (fossilSpan, ToLaD#289). */
export function levelSpan(fan: Fan, v: FanNode): [number, number] {
  return fossilSpan(fan, v) || familySpan(v);
}

/** Species' rooms side by side: their world x span [x0, x1] (folded, fold.ts: where the fold has them, at "now", an extinct one's at its tip). */
export function spanOf(bs: readonly FanBranch[]): [number, number] {
  const s: [number, number] = [Infinity, -Infinity];
  if (isFolded(bs)) {
    const now = bs[0].tess.time.y(0);
    for (const b of bs) {
      const y = Math.max(b.tipY, now);
      const c = leftAt(b, y) + laneAt(b, y).w / 2;
      s[0] = Math.min(s[0], c - b.width / 2);
      s[1] = Math.max(s[1], c + b.width / 2);
    }
    return s;
  }
  for (const b of bs) {
    s[0] = Math.min(s[0], b.colLeft);
    s[1] = Math.max(s[1], b.colLeft + b.width);
  }
  return s;
}

/** The fan's families (splits founding a taxon ending in -idae, splits.ts familyLabel; not the root: the clade's own label names it), with their labels. */
const famCache = new WeakMap<Fan, { v: FanNode; vi: number; text: string }[]>();
export function families(fan: Fan): { v: FanNode; vi: number; text: string }[] {
  let out = famCache.get(fan);
  if (!out) {
    out = [];
    fan.nodes.forEach((v, vi) => {
      const text = v.parent ? familyLabel(v.split) : null;
      if (text) out!.push({ v, vi, text });
    });
    famCache.set(fan, out);
  }
  return out;
}

/** Each species' family (its innermost, families()): kept per fan. */
const sfCache = new WeakMap<Fan, Map<FanBranch, FanNode>>();
export function familyOf(fan: Fan, b: FanBranch): FanNode | undefined {
  let m = sfCache.get(fan);
  if (!m) {
    m = new Map();
    // The widest first, so an inner family (were there one) wins.
    for (const { v } of [...families(fan)].sort((p, q) => q.v.strands.length - p.v.strands.length)) for (const s of v.strands) m.set(s, v);
    sfCache.set(fan, m);
  }
  return m.get(b);
}

/** A family's commonest living species (ToLaD#212): the most individuals alive today (population.ts), from the data. */
const commonCache = new WeakMap<FanNode, FanBranch | null>();
export function commonest(v: FanNode): FanBranch | null {
  let out = commonCache.get(v);
  if (out === undefined) {
    out = null;
    let most = 0;
    for (const b of v.strands) {
      if (b.sp.extinct) continue;
      const n = b.pop.aliveAt(0);
      if (n > most) [most, out] = [n, b];
    }
    commonCache.set(v, out);
  }
  return out;
}

/**
 * A level (ToLaD#258): what a tap goes one deeper into and a double-tap one out of. A named group (a clade with a rank,
 * isLevel), or a single species.
 */
export type Level = { v: FanNode; b?: undefined } | { b: FanBranch; v?: undefined };
/** A group of the cover (ToLaD#440): its level, node index, strands, its youngest row and the branch's world x there. */
export interface CoverGroup {
  lv: Level;
  k: number;
  f: number;
  l: number;
  wy: number;
  a: number;
  b: number;
}
/** A member of the cover on the tree on its side (ToLaD#458): `on`, the strand its label stands over, -1 for none on the labels' column. */
export interface GapMember extends CoverGroup, Member {
  on: number;
  tier?: Tier;
  /** Its band handed down to its parts at this zoom (ToLaD#483, gapCut): its name in its gap only, no picture. */
  heads?: boolean;
  /** Its picture's diameter (px) at this zoom, PIC_D or PIC_S; 0 for none (ToLaD#464). */
  pic?: number;
  /** A title its gap cannot hold yet: the member it stands in the band of, beside that one's own label (ToLaD#500, gapHands' guests). */
  host?: GapMember;
}
/** How far (px) a title's foot stands above its member's top, its gap `gapPx` wide (gapLabels): a quarter of its size, or the middle of a gap too tight for that; the title's own size above it. */
export const titleLift = (gapPx: number): number => Math.min((gapPx - CLADE_PX) / 2, CLADE_PX / 4);
/** A cut item's strands (drawn order): first and last. */
export type Run = [number, number];
/** The cover's ladder on the tree on its side (gapCoverAt), once a layout and screen width: its zooms, guests and pictures' tips, and what the window needs (labelindex.ts). */
type GapLadder = {
  T: CutTerritories;
  root: GapMember;
  parts: (g: GapMember) => GapMember[];
  opens: Map<GapMember, number>;
  hands: Map<GapMember, number>;
  guests: Map<GapMember, Guest<GapMember>>;
  tips: number[];
  /** Per strand, its own lane on the column (ownLanes), and the rooms the bands were taken from. */
  own: boolean[];
  C: Float64Array;
  R: Float64Array;
  /** How far the own lanes stand out of drawn order (laneSlack): the windows widen by it. */
  slack: number;
  tipIx: TipIndex;
};

/**
 * The clades above an order (ToLaD#258): a superordinal one (Theria, Glires…) is no level, so mammal home opens on the orders. A class
 * (CLASS_TAXA, ToLaD#539: the mammals and the birds among the amniotes) is not one of them: a level, so amniote home opens on the classes
 * and the reptiles' orders. Kept per fan.
 */
const aboveCache = new WeakMap<Fan, Set<FanNode>>();
function aboveOrders(fan: Fan): Set<FanNode> {
  let out = aboveCache.get(fan);
  if (!out) {
    out = new Set();
    for (const v of fan.nodes)
      if (ORDER_TAXA.has(taxonKey(v.split.taxon ?? ''))) for (let p = v.parent; p; p = p.parent) if (!CLASS_TAXA.has(taxonKey(p.split.taxon ?? ''))) out.add(p);
    aboveCache.set(fan, out);
  }
  return out;
}

/** The clades inside an order (ToLaD#279: where a fossil group may be a level). Kept per fan. */
const inOrderCache = new WeakMap<Fan, Set<FanNode>>();
function inOrders(fan: Fan): Set<FanNode> {
  let out = inOrderCache.get(fan);
  if (!out) {
    out = new Set();
    const go = (v: FanNode, inside: boolean) => {
      if (inside) out!.add(v);
      for (const k of v.kids) if (!('sp' in k)) go(k, inside || ORDER_TAXA.has(taxonKey(v.split.taxon ?? '')));
    };
    go(fan.root, false);
    inOrderCache.set(fan, out);
  }
  return out;
}

/**
 * Whether clade v is a level (ToLaD#258): the root, or a ranked clade (rankOf: order, suborder, family, …, genus) not above an order. A clade of
 * fossils placed by name (splits.ts nameGrafts: a fossil genus) only inside an order (ToLaD#279): one grafted on the stem beside the orders is no
 * home group, as home opens on the orders.
 */
const levelCache = new WeakMap<FanNode, boolean>();
export function isLevel(fan: Fan, v: FanNode): boolean {
  if (!v.parent) return true;
  let out = levelCache.get(v);
  if (out === undefined) {
    out = !!rankOf(latinOf(v.split)) && !aboveOrders(fan).has(v) && (!v.strands[0].sp.placed || keptOf(v) > 0 || inOrders(fan).has(v));
    levelCache.set(v, out);
  }
  return out;
}

/** A level's name on its pill (ToLaD#258): its English name where there is one (TAXON_EN: the orders', families' …), else its Latin. */
export function levelName(v: FanNode): string {
  const latin = latinOf(v.split);
  return TAXON_EN[latin] ?? (latin || v.name);
}

/**
 * A group label's name (ToLaD#417): its English name, or where it has none (the suborders and subfamilies few have one
 * for) what it is told by: its largest part with one, down the largest parts, that one's first name and "& kin" ("Vesper bats & kin"). No English
 * name down there: its Latin. One rule at every level; its fork keeps the Latin, levelName. A fork with no name of its own (a label's group since
 * ToLaD#440, labelParts) goes by the same rule, and with no part to tell it, by the one on its picture ("Leopard & kin").
 */
const kinCache = new WeakMap<FanNode, string>();
export function groupName(fan: Fan, v: FanNode): string {
  let out = kinCache.get(v);
  if (out === undefined) {
    const latin = latinOf(v.split);
    out = latin ? levelName(v) : '';
    // (The first part down the largest parts with a rank name of its own, for a group whose face has no English name.)
    let ranked: FanNode | undefined;
    // (A stem round a class, ToLaD#539: every living species of v in one class is told by that class, "Mammals & kin"; down the largest parts
    // the synapsids would be told by the mammals' largest order.)
    const cls = out === latin && !familiar(v) ? classCrown(v) : undefined;
    if (cls) out = `${levelName(cls)} & kin`;
    else if (out === latin && !familiar(v)) {
      for (let u: FanNode | undefined = v; u; ) {
        let big: FanNode | undefined;
        // (Its largest part by what it is today, ToLaD#279: by living species, then by strands; with every fossil on the tree a part's fossils outnumbered its living.)
        for (const g of nextLevels(fan, u)) if (g.v && (!big || (livingOf(g.v).length - livingOf(big).length || g.v.strands.length - big.strands.length) > 0)) big = g.v;
        if (big && familiar(big)) {
          out = `${levelName(big).split(/,| & /)[0]} & kin`;
          break;
        }
        if (big && !ranked && latinOf(big.split)) ranked = big;
        u = big;
      }
    }
    if (!out) {
      // (Told by its picture's species; one with no English name (its common its Latin, ToLaD#539: most reptiles, many fossils) tells it by a rank name, not a
      // binomial: that first ranked part's ("Natricinae & kin"), else that species' genus ("Regina & kin").)
      const face = groupFace(v) ?? v.strands[0];
      out = face.sp.common !== face.sp.sci ? `${levelText(face)} & kin` : `${ranked ? latinOf(ranked.split) : face.sp.sci.split(' ')[0]} & kin`;
    }
    kinCache.set(v, out);
  }
  return out;
}

/** The class (CLASS_TAXA) below clade v holding every living species of v, if one does (ToLaD#539): v a stem round it. */
function classCrown(v: FanNode): FanNode | undefined {
  const n = livingOf(v).length;
  for (let u = v; n > 0; ) {
    const k = u.kids.find((k): k is FanNode => !('sp' in k) && livingOf(k).length === n);
    if (!k || CLASS_TAXA.has(taxonKey(k.split.taxon ?? ''))) return k;
    u = k;
  }
  return undefined;
}

/**
 * Clade v's strands that make up its groups (ToLaD#279): all but the fossils placed by name (SpeciesRec.placed: hung on their genus or family by
 * taxonomy at first appearance, no family-tree data). Such a fossil has no place in the tree of its own, so it is no group one level down, and a daughter
 * of only such fossils is none either unless it has a rank name of its own (isLevel): they are drawn, and named at their tips where room allows. Where v
 * holds nothing else (a fossil genus of its own), its fossils are its groups. With the page's default data (no fossil placed by name) every strand counts.
 */
const keptCache = new WeakMap<FanNode, number>();
function keptOf(v: FanNode): number {
  let n = keptCache.get(v);
  if (n === undefined) {
    n = 0;
    for (const b of v.strands) if (!b.sp.placed) n++;
    keptCache.set(v, n);
  }
  return n;
}
/** A daughter's strands as v's groups count them (keptOf; all of them where v holds only fossils placed by name). */
const countBy = (v: FanNode): ((u: FanNode) => number) => (keptOf(v) ? keptOf : (u: FanNode) => u.strands.length);
/** Whether daughter k of v is no group of v's (keptOf): only fossils placed by name, where v holds others. */
const byNameOnly = (v: FanNode, k: FanNode | FanBranch): boolean => keptOf(v) > 0 && ('sp' in k ? !!k.sp.placed : keptOf(k) === 0);

/**
 * The groups one level down from clade v (ToLaD#258), left to right: each daughter that is a level or a species, an
 * unnamed daughter's own groups in its place. A group with all of v's species (v's one named daughter) opens to its own;
 * a named group of a single species is that species. Fossils placed by name count only where v holds nothing else (keptOf, ToLaD#279).
 */
export function nextLevels(fan: Fan, v: FanNode): Level[] {
  const out: Level[] = [];
  const n = countBy(v);
  const go = (u: FanNode) => {
    for (const k of u.kids) {
      if (byNameOnly(v, k) && ('sp' in k || !isLevel(fan, k))) continue;
      if ('sp' in k) out.push({ b: k });
      else if (k.strands.length === 1) out.push({ b: k.strands[0] });
      else if (isLevel(fan, k) && n(k) < n(v)) out.push({ v: k });
      else go(k);
    }
  };
  go(v);
  return out;
}

/**
 * The parts of clade v for a group label (ToLaD#440), left to right: its daughters, every fork a group, named or not (groupName), so a
 * group opens one fork at a time and a tight pair stays together under their own small fork rather than holding the whole of v up.
 * Frames and taps step through fewer of them (isLevel). A daughter with all of v's species opens to its own. Fossils placed by name, as
 * nextLevels (keptOf, ToLaD#279): a daughter of only those is no part where v holds others, unless it has a rank name of its own.
 */
export function labelParts(v: FanNode, fan?: Fan): Level[] {
  const out: Level[] = [];
  const n = countBy(v);
  // (A part with no rank name of its own, where a clade under it with one holds all its groups' species (the rest fossils placed by name only, keptOf), is that clade: the same
  // groups, by their name. ToLaD#279: two unnamed forks over the carnivores and pangolins, Miacidae and two fossils placed by name beside them, stood for Ferae at home as
  // "Carnivores & kin". A part with a rank name keeps it: Marsupials, Monotremes.)
  const own = (k: FanNode): FanNode => {
    if (!fan || isLevel(fan, k) || !(n(k) > 0)) return k;
    for (let u = k; ; ) {
      const d = u.kids.find((q) => isNode(q) && n(q) === n(k));
      if (!d || !isNode(d)) return k;
      if (isLevel(fan, d)) return d;
      u = d;
    }
  };
  const go = (u: FanNode) => {
    for (const k of u.kids) {
      if (byNameOnly(v, k) && ('sp' in k || !fan || !isLevel(fan, k))) continue;
      if ('sp' in k) out.push({ b: k });
      else if (k.strands.length === 1) out.push({ b: k.strands[0] });
      else if (n(k) < n(v)) {
        const c = own(k);
        out.push(c.strands.length === 1 ? { b: c.strands[0] } : { v: c });
      } else go(k);
    }
  };
  go(v);
  return out;
}

/**
 * Home's clade (ToLaD#279): the least clade holding every living species, the crown of the living. Home frames it, from its split to "now"
 * (homeCamera); the stem's fossils branching off below it (with every fossil on the tree, the Triassic's, 205 Ma) are drawn beside and before it,
 * there when the view pans or zooms out to them. With the page's default data the root.
 */
const homeCache = new WeakMap<Fan, FanNode>();
/** The fan's highlights' strands (HIGHLIGHT_STOPS, ToLaD#497, #539), in fan.branches' order, kept per fan (ToLaD#502). */
const highlightCache = new WeakMap<Fan, FanBranch[]>();
function highlightsOf(fan: Fan): FanBranch[] {
  let out = highlightCache.get(fan);
  if (!out) highlightCache.set(fan, (out = fan.branches.filter((b) => HIGHLIGHT_STOPS[b.sp.sci])));
  return out;
}
export function homeOf(fan: Fan): FanNode {
  let out = homeCache.get(fan);
  if (!out) {
    let v: FanNode = fan.root;
    for (;;) {
      const live: (FanNode | FanBranch)[] = v.kids.filter((k) => ('sp' in k ? !k.sp.extinct : livingOf(k).length > 0));
      const k = live.length === 1 ? live[0] : null;
      if (!k || 'sp' in k) break;
      v = k;
    }
    homeCache.set(fan, (out = v));
  }
  return out;
}

/** The nearest level clade v sits in, from v itself (`self`) or its parent up (ToLaD#258); null past the root. */
export function levelUp(fan: Fan, v: FanNode | null, self = false): FanNode | null {
  for (let p = self ? v : (v?.parent ?? null); p; p = p.parent) if (isLevel(fan, p)) return p;
  return null;
}

/**
 * The level species b sits in (ToLaD#258): the nearest level over it (levelUp); for a highlight's species, its stop clade (HIGHLIGHT_STOPS, ToLaD#497),
 * where a tap on it stops first. Human's is the Hominins, not Humans (Homo): its chain ends "Hominins", and a double tap or the stack's "…" from it
 * goes there (levelsAbove). Ita, 2026-11-17: "double clicking on humans should return to hominins".
 */
export function speciesLevel(fan: Fan, b: FanBranch): FanNode | null {
  const stop = HIGHLIGHT_STOPS[b.sp.sci];
  if (stop) for (let u: FanNode | null = b.node; u; u = u.parent) if (latinOf(u.split) === stop) return u;
  return levelUp(fan, b.node, true);
}

/** The chain of groups clade v stands in (ToLaD#452), outermost first: the named levels from the root down to the level at v (levelUp), each by levelName, the root by its clade's English name. */
export function chainOf(fan: Fan, v: FanNode): string[] {
  const out: string[] = [];
  for (let u = levelUp(fan, v, true); u; u = levelUp(fan, u)) out.unshift(u.parent ? levelName(u) : fan.clade.common);
  return out;
}

/** Whether clade v has a familiar name (ToLaD#288): an English one (TAXON_EN, ORDER_EN, FAMILY_EN), or is the root. */
export function familiar(v: FanNode): boolean {
  const latin = latinOf(v.split);
  return !v.parent || !!(TAXON_EN[latin] ?? ORDER_EN[latin] ?? FAMILY_EN[latin]);
}

/**
 * What the brackets' stack shows at level clade v (ToLaD#288): its groups one level down (nextLevels' clades), then v
 * and every familiar level up from it (levelUp; a Latin-only one, as Theria, gets no row), innermost first. Kept per fan.
 */
const stackCache = new WeakMap<Fan, Map<FanNode, StackAt>>();
export function stackAt(fan: Fan, v: FanNode): StackAt {
  let m = stackCache.get(fan);
  if (!m) stackCache.set(fan, (m = new Map()));
  let out = m.get(v);
  if (!out) {
    const groups = nextLevels(fan, v).flatMap((g) => (g.v ? [g.v] : []));
    const up = [v];
    for (let u = levelUp(fan, v); u; u = levelUp(fan, u)) if (familiar(u)) up.push(u);
    m.set(v, (out = { groups, up }));
  }
  return out;
}

/** A level's clade (ToLaD#288): itself, a species' the level it sits in (speciesLevel), the root's last. */
export function levelClade(fan: Fan, lv: Level): FanNode {
  return lv.v ?? speciesLevel(fan, lv.b) ?? fan.root;
}

/** Whether level a holds level x (itself or inside it). */
export function holds(a: Level, x: Level): boolean {
  if (a.b) return a.b === x.b;
  if (x.b) return a.v.strands.includes(x.b);
  for (let u: FanNode | null = x.v; u; u = u.parent) if (u === a.v) return true;
  return false;
}

/**
 * The groups named at level `at` (ToLaD#258): the groups one level down in it (nextLevels), and around it, each level
 * it sits in's other groups (the neighbours at the screen's edges); `at` itself when a species. Each clade as
 * groups ({ v, vi, text }), each species in `species`.
 */
export interface LabelGroups {
  groups: { v: FanNode; vi: number; text: string }[];
  species: Set<FanBranch>;
  /** The level's clade (ToLaD#312: its own unnamed columns carry no lineage name; a species' level, the one it sits in). */
  at?: FanNode | null;
  /** The species that are groups of the level itself, not its neighbours' (ToLaD#297: named first). */
  own?: Set<FanBranch>;
}
const groupCache = new WeakMap<object, LabelGroups>();
export function labelGroups(fan: Fan, at: Level): LabelGroups {
  const key = at.v ?? at.b;
  let out = groupCache.get(key);
  if (out) return out;
  const index = new Map(fan.nodes.map((v, i) => [v, i]));
  const o: LabelGroups = { groups: [], species: new Set<FanBranch>(), at: at.v ?? levelUp(fan, at.b.node, true) };
  const add = (g: Level) => (g.b ? o.species.add(g.b) : o.groups.push({ v: g.v, vi: index.get(g.v)!, text: levelName(g.v) }));
  let u: FanNode | null;
  if (at.b) {
    add(at);
    u = levelUp(fan, at.b.node, true);
  } else {
    nextLevels(fan, at.v).forEach(add);
    u = levelUp(fan, at.v);
  }
  o.own = new Set(o.species);
  for (let inner: Level = at; u; inner = { v: u }, u = levelUp(fan, u)) for (const g of nextLevels(fan, u)) if (!holds(g, inner) && !holds(inner, g)) add(g);
  groupCache.set(key, (out = o));
  return out;
}

/** A group's picture (ToLaD#258, #358): its species with the most individuals alive now, photo or not (what its disc draws: groupPics). */
const faceCache = new WeakMap<FanNode, FanBranch | null>();
export function groupFace(v: FanNode): FanBranch | null {
  let out = faceCache.get(v);
  if (out === undefined) {
    const alive = v.strands.filter((b) => !b.sp.extinct && b.pop.aliveAt(0) > 0).sort((p, q) => q.pop.aliveAt(0) - p.pop.aliveAt(0));
    out = alive[0] ?? null;
    faceCache.set(v, out);
  }
  return out;
}

/**
 * The relatives a group's disc may show when its face has no photo (ToLaD#400): its members with a photo, the most
 * individuals alive now first, a fossil only where nobody living has one. The first PIC_TRIES, worked out once.
 */
const picsCache = new WeakMap<FanNode, string[]>();
export function groupPics(v: FanNode): string[] {
  let out = picsCache.get(v);
  if (!out) {
    const alive = (b: FanBranch) => (b.sp.extinct ? 0 : b.pop.aliveAt(0));
    out = v.strands.filter((b) => hasPic(b.sp.sci)).sort((p, q) => alive(q) - alive(p)).slice(0, PIC_TRIES).map((b) => b.sp.sci);
    picsCache.set(v, out);
  }
  return out;
}
/**
 * The species a label's disc draws (ToLaD#400): its face, unless the label stands for a group and its face has no photo
 * (or that photo failed): then the first relative whose photo has not failed. Back to its face, for its stub, when none
 * is left. Draw only: a label's name, place and tap stay its face's.
 */
export function discSci(lv: Level, face: FanBranch): string {
  const own = face.sp.sci;
  if (!lv.v || livePic(own)) return own;
  for (const s of groupPics(lv.v)) if (livePic(s)) return s;
  return own;
}

/** The species whose pictures a tap on group v would show (its next level's faces, ToLaD#351: fetched ahead). */
const nextFaceCache = new WeakMap<FanNode, string[]>();
function nextFaces(fan: Fan, v: FanNode): string[] {
  let out = nextFaceCache.get(v);
  if (!out) nextFaceCache.set(v, (out = nextLevels(fan, v).flatMap((g) => (g.b ? g.b.sp.sci : (groupPics(g.v)[0] ?? [])))));
  return out;
}

/** A level's group's individuals alive now (ToLaD#266: whose picture stays, and on top, when they crowd). */
const aliveCache = new WeakMap<FanNode, number>();
/**
 * Every node's groupAlive at once (ToLaD#502): each strand's alive now read once, then each node's summed over its strands in their order, as
 * groupAlive sums them (the same additions, so the same number): not each strand's population read again for every node over it, 1.6M reads
 * on the amniotes.
 */
function primeAlive(fan: Fan): void {
  const S = fan.root.strands;
  const A = typedFrom(Float64Array, S, (b) => (b.sp.extinct ? 0 : b.pop.aliveAt(0)));
  for (const v of fan.nodes) {
    if (aliveCache.has(v)) continue;
    let n = 0;
    for (const b of v.strands) n += A[b.index];
    aliveCache.set(v, n);
  }
}

export function groupAlive(g: Level): number {
  if (g.b) return g.b.sp.extinct ? 0 : g.b.pop.aliveAt(0);
  let n = aliveCache.get(g.v);
  if (n === undefined) aliveCache.set(g.v, (n = g.v.strands.reduce((s, b) => s + (b.sp.extinct ? 0 : b.pop.aliveAt(0)), 0)));
  return n;
}

/** Strand b's middle (world x) at "now", an extinct one's at its tip. */
export function stripMid(b: FanBranch): number {
  const y = Math.max(b.tipY, b.tess.time.y(0));
  return leftAt(b, y) + laneAt(b, y).w / 2;
}

/**
 * A level's group's centre (world x, ToLaD#262): the middle of its columns at "now" (its living species'; an extinct
 * group's at their tips). Its picture stands exactly over it.
 */
const extentCache = new WeakMap<FanNode, { ver: number; s: [number, number] }>();
export function groupCentre(g: Level): number {
  if (g.b) return stripMid(g.b);
  const [lo, hi] = groupExtent(g.v);
  return (lo + hi) / 2;
}

/** Clade v's columns at "now" (world x): its living species' (their tips', if none lives). Kept while the fold stands. */
export function groupExtent(v: FanNode): [number, number] {
  const ver = v.strands[0].tess.fold?.ver ?? 0;
  const hit = extentCache.get(v);
  if (hit && hit.ver === ver) return hit.s;
  const live = livingOf(v);
  let s: [number, number];
  if (live.length) {
    // (Side by side at "now" in tree order, columns never crossing: its first's left edge to its last's right.)
    const y = v.strands[0].tess.time.y(0);
    const last = live[live.length - 1];
    s = [leftAt(live[0], y), leftAt(last, y) + laneAt(last, y).w];
  } else {
    s = [Infinity, -Infinity];
    for (const b of v.strands) {
      const l = leftAt(b, b.tipY);
      s = [Math.min(s[0], l), Math.max(s[1], l + laneAt(b, b.tipY).w)];
    }
  }
  extentCache.set(v, { ver, s });
  return s;
}

/** Strand b has no living descendants, no green anywhere on its column: what stays gray with the line ended off (ToLaD#410). (By extinct, not by who is alive now: the domestic species' counts today are 0, their columns green.) */
export const allGray = (b: FanBranch): boolean => b.sp.extinct;
/** Nor anyone in clade v. */
export const cladeAllGray = (v: FanNode): boolean => v.strands.every(allGray);
/** Gray off (ToLaD#410): how far down an all-gray column is drawn, from `y`, its foot in parent column `v`: on down the parent columns as long as they are all gray; the first with a living descendant is not. */
export const grayFoot = (v: FanNode | null, y: number): number => {
  for (; v && cladeAllGray(v); v = v.parent) y = v.yBot;
  return y;
};

/** Clade v's species alive now, in tree order (left to right). Kept per clade. */
const livingCache = new WeakMap<FanNode, FanBranch[]>();
export function livingOf(v: FanNode): FanBranch[] {
  let out = livingCache.get(v);
  if (!out) livingCache.set(v, (out = v.strands.filter((b) => !b.sp.extinct && b.pop.aliveAt(0) > 0)));
  return out;
}

/**
 * A level's species' name (ToLaD#297): a fossil known only by its Latin binomial with its genus abbreviated, as the
 * paleontologists write it ("A. afarensis", "H. erectus"), so the hominins' pills fit beside their narrow columns.
 */
export function levelText(b: FanBranch): string {
  // (Its name a binomial with its Latin's epithet: the tree's Latin may file it in another genus, "Ardipithecus ramidus"
  // under Australopithecus.)
  const t = b.sp.common;
  const m = b.sp.extinct ? /^([A-Z])[a-z]+ ([a-z-]+)$/.exec(t) : null;
  // (Ardipithecus as "Ar.", the australopiths' "A." being taken.)
  return m && b.sp.sci.endsWith(` ${m[2]}`) ? `${t.startsWith('Ardipithecus ') ? 'Ar' : m[1]}. ${m[2]}` : t;
}

/** The first index of ascending `a` at or past x. */
function lowerBound(a: Float64Array, x: number): number {
  let [lo, hi] = [0, a.length];
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}


export interface Selection {
  sp: SpeciesRec;
  /** The time touched (Ma), within the species' column: the card shows the population then. */
  ageMa?: number;
  /** The species' start (Ma): its split, where its own column begins (the card's numbers are the column's). */
  startMa?: number;
  /** A parent column touched (below the species' split): the lineage there, its numbers at the time touched. */
  lineage?: Lineage;
  /** A curated event touched (its window on the column, or its label): the card explains it (ToLaD#141). */
  event?: EventSpan;
}

/** A parent column at a time: the daughters' shared ancestors. */
export interface Lineage {
  node: FanNode;
  name: string;
  ageMa: number;
  /** Individuals alive then (model; by mass, ToLaD#276: their mass, kg) and the share with living descendants today. */
  alive: number;
  green: number;
  /** What `alive` counts (the fan's widths). */
  measure: Measure;
  /** The species it is the ancestor of, left to right (common names). */
  of: string[];
}

/** The lineage in the column strand b is in at age `ageMa` (at or below its split). */
export function lineageAt(b: FanBranch, fan: Fan, ageMa: number): Lineage {
  const v = segAt(b, fan.time.y(ageMa)).node;
  return { node: v, name: v.name, ageMa, alive: v.n, green: nodeQ(v, ageMa), measure: fan.measure, of: v.strands.map((s) => s.sp.common) };
}

/**
 * A column's lane points on screen, bottom up (lanePoints, drawMerged): x the spine's left edge (px), y (px), w the
 * lanes' width (world), f the green's share of it. Flat and pooled, written afresh by each column: no objects a
 * point (a frame at the mammal level samples ~1M, ToLaD#255). Read only until the next column is written.
 */
class LanePts {
  x = new Float64Array(256);
  y = new Float64Array(256);
  w = new Float64Array(256);
  f = new Float64Array(256);
  n = 0;
  push(x: number, y: number, w: number, f: number): void {
    if (this.n === this.x.length) {
      const grow = (a: Float64Array) => {
        const b = new Float64Array(2 * a.length);
        b.set(a);
        return b;
      };
      this.x = grow(this.x);
      this.y = grow(this.y);
      this.w = grow(this.w);
      this.f = grow(this.f);
    }
    const i = this.n++;
    this.x[i] = x;
    this.y[i] = y;
    this.w[i] = w;
    this.f[i] = f;
  }
  /** Points i0..i1 (inclusive) copied out (the 2D path's held runs, kept past the next column). */
  slice(i0: number, i1: number): LanePts {
    const r = new LanePts();
    for (let i = i0; i <= i1; i++) r.push(this.x[i], this.y[i], this.w[i], this.f[i]);
    return r;
  }
}

export class FanView implements InputHandlers {
  readonly ctx: CanvasRenderingContext2D;
  readonly input: Input;
  readonly camera: FanCamera;
  mode: WidthMode = 'linear';
  /** What the widths count (ToLaD#276): individuals, or their mass. */
  measure: Measure = initialMeasure();
  dpr = 1;
  selected: SpeciesRec | null = null;
  /** The point touched on the selected column (world x, age in Ma): marked on the graph, the card's numbers are for it. */
  touch: { x: number; ageMa: number } | null = null;
  onSelect: (sel: Selection | null) => void = () => {};
  /** The width scale bar (a DOM element above the legend / cards): its bar and label are set each frame. */
  scaleEl: HTMLElement | null = null;
  /** The buttons (a DOM element over the canvas): labels never go under them. */
  barEl: HTMLElement | null = null;
  /** The chain of groups under the buttons (flip, ToLaD#452): found by the stage's turn, written by chainFrame. */
  chainEl: HTMLElement | null = null;
  private scaleKey = '';
  /** `?debug`: a readout of the zooms, years on screen and individuals per px. */
  /** The tree on its side (flip.ts, ToLaD#452): `w` is the phone's height, `h` its width. */
  readonly flip = flipOn();
  readonly debug = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');
  /** Without the GPU layer: this frame's styled column stretches, faded once the individuals are drawn. */
  private heldRuns: { run: LanePts; hw: number; d: number }[] = [];
  /** The lane points (lanePoints, drawMerged), pooled. */
  private lanePts = new LanePts();
  /** drawStem's chords on screen (their left edges, their rows). */
  private stemXs = new Float64Array(64);
  private stemSy = new Float64Array(64);
  /** The event labels shown last frame (screen boxes): a tap on one opens its event. */
  private eventLabels: { box: [number, number, number, number]; b: FanBranch; k: number }[] = [];
  /**
   * The species' pictures as last drawn (ToLaD#193): [x, y, radius, its column, the family a family pill's picture
   * stands for]. A tap on one flies to its species' branch (ToLaD#230; a family pill's, to the family).
   */
  thumbHits: [number, number, number, FanBranch, FanNode?, Run?][] = [];
  /** The species' name pills drawn (ToLaD#230): a tap flies to the species' branch, as a bracket's to its clade. */
  nameHits: { box: [number, number, number, number]; b: FanBranch; run?: Run }[] = [];
  /**
   * Where the last tap on a pill, a picture or a bracket flew (ToLaD#230): the species tapped (`b`, null for a clade's),
   * the clade framed (`v`, null for the species' own frame) and the camera it landed at. Tapped again there, with
   * nothing moved since, it goes one level out.
   */
  private tapAt: TapAt | null = null;
  /** The family pills drawn (ToLaD#212): a tap flies to the family, as its bracket's. */
  famHits: { box: [number, number, number, number]; v: FanNode; run?: Run }[] = [];
  /** The chips with a "+x" drawn (ToLaD#197, #262): `box` the whole chip (a tap on its name or its badge alike, ToLaD#287), `badge` the badge's end. */
  plusHits: { box: [number, number, number, number]; badge: [number, number, number, number]; bs: FanBranch[]; run?: Run }[] = [];
  /**
   * The columns' models (twigs.ts TwigModel: each column's kept samples, CutMemo and ColumnPath), least recently read
   * first: model() moves one to the end the first time a frame reads it, and trimModels() drops from the front, past
   * MODEL_BYTES, those no frame has read since (an LRU cache with a byte budget, ToLaD#502: kept for every column ever
   * drawn, their buffers as large as the deepest zoom ever made them, two mammal views held ~9 GB).
   */
  private models = new Map<string, TwigModel>();
  /** The models' bytes as last counted (trimModels), the frame model() stamps them with, and those read this frame. */
  private modelBytes = 0;
  private modelFrame = 0;
  private readonly modelsNow: TwigModel[] = [];
  private raf = 0;
  private anim: ((t: number) => boolean) | null = null;
  private ro: ResizeObserver;
  /** The WebGL2 layer under the canvas: lanes and the individuals mesh (null: Canvas 2D only). */
  readonly gl: FanGL | null = null;
  /** The world on the time axis (world.ts): its layers on or off, and the axis labels it keeps clear of. */
  world = worldFlags(typeof location !== 'undefined' ? location.search : '');
  readonly axisBoxes: Box[] = [];
  /** Frame times (ms, CPU side of draw()), for perf runs. */
  readonly frameMs: number[] = [];

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly clade: CladeRec,
    readonly tree: Split = clade.tree,
    /** The fold (fold.ts, ToLaD#146): the order one branch from afar, its splits opening as you zoom in. */
    readonly folds = false,
  ) {
    stamp('clade');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No 2D canvas context');
    this.ctx = ctx;
    // The GPU layer sits right under the 2D canvas (same box) and takes no input.
    if (canvas.parentElement && typeof document !== 'undefined' && !new URLSearchParams(location.search).has('nogl')) {
      const glc = document.createElement('canvas');
      glc.className = canvas.className;
      glc.style.pointerEvents = 'none';
      glc.setAttribute('aria-hidden', 'true');
      canvas.parentElement.insertBefore(glc, canvas);
      try {
        this.gl = new FanGL(glc);
        this.gl.style = CHORD_STYLE;
        this.gl.onRestored = this.redraw;
      } catch (e) {
        console.warn('fan: no WebGL2, drawing with Canvas 2D', e);
        glc.remove();
      }
    }
    stamp('gl');
    // (A 2D canvas's context can be dropped too, and comes back blank: ToLaD#478.)
    canvas.addEventListener('contextrestored', this.redraw);
    const laid = layoutFan(clade, this.mode, tree, this.measure);
    stamp('layout');
    this.camera = new FanCamera(this.withFold(laid), (b) => this.model(b));
    // (On its side "now" stands NOW_PX in from the edge, no pan taking it further, ToLaD#480.)
    if (this.flip) this.camera.nowPx = NOW_PX;
    stamp('fold');
    // Width and time zoom separately (#138): a sideways pinch zooms width, an upright one time, a diagonal both.
    this.input = new Input(canvas, this, true);
    this.input.turned = this.flip;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    // (Turned, the canvas's size is set from its parent's.)
    if (this.flip && canvas.parentElement) this.ro.observe(canvas.parentElement);
    this.resize();
    this.camera.cam = this.homeCamera();
    this.camera.settle();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.foldRestT);
    this.input.destroy();
    this.ro.disconnect();
    this.canvas.removeEventListener('contextrestored', this.redraw);
    this.gl?.canvas.remove();
  }

  /** The frame drawn again as it stands: a context restored, or the page shown again (ToLaD#478). */
  readonly redraw = (): void => {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.request();
  };

  /** A canvas's context lost and not back (ToLaD#478): the page cannot draw until it is. */
  get contextLost(): boolean {
    const ctx = this.ctx as CanvasRenderingContext2D & { isContextLost?: () => boolean };
    return !!this.gl?.lost || !!ctx.isContextLost?.();
  }

  resize(): void {
    const r = this.flip ? this.turnStage() : this.canvas.getBoundingClientRect();
    const first = this.w === 1;
    this.camera.w = Math.max(1, r.width);
    this.camera.h = Math.max(1, r.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.stageW * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    if (first) this.cam = this.homeCamera();
    this.camera.settle();
    this.request();
  }

  /** The canvas's width: the view's, and turned, the time axis's band past it. */
  private get stageW(): number {
    return this.flip && this.canvas.parentElement ? this.w + AXIS_ROOM : this.w;
  }
  /** The phone's foot the DOM holds, under the turned canvas (flip): measured once, before any card opens in it. */
  private flipFoot = -1;
  /** The turned canvas's top on the phone (under the buttons and the chain of groups) and the phone's height, px from the page's box (turnStage). */
  private stage: { top: number; h: number } | null = null;
  /** The species whose card the last species flight opened (ToLaD#496): its landing (speciesCamera, landOf) is framed in the room the card leaves. */
  private carded: FanBranch | null = null;

  /** The species whose landing just opened its card (flyToSpecies), till the card is laid out (cardBox). */
  private cardDue: FanBranch | null = null;

  /**
   * The species card `el` as laid out (FanApp's ResizeObserver on it, ToLaD#496): its reach up from the page's foot, for the landings' room (cardRoom).
   * A landing flies with the last card's (no second move where the cards match); its own card standing higher or lower (the lion's, its events listed,
   * 135 px taller than the human's), the column is re-centred in the room it leaves, a short move, where the view still stands at that landing.
   */
  cardBox(el: HTMLElement): void {
    const p = this.canvas.parentElement?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!p || r.height <= 0) return;
    cardReach = p.bottom - r.top;
    const b = this.cardDue;
    this.cardDue = null;
    if (!b || this.carded !== b || this.selected !== b.sp || !this.landedHere() || this.tapAt?.b !== b) return;
    const to = this.frameOf({ b });
    if (this.offBy(to, this.cam) <= LEVEL_PX) return;
    this.flyTo(() => this.speciesCamera(b, true), FLY_MS0, () => {
      this.tapAt = { b, v: null, cam: { ...this.cam } };
      this.request();
    });
    this.backing = { lv: { b }, cam: to };
  }

  /**
   * The room a species' card leaves on the tree on its side (ToLaD#496): the view's lanes (its w, the phone's height) from its edge under the chain of
   * groups to the card's top, in px; the card's top where the last one laid out stood (cardReach), else where its layout puts it (CARD_SHARE).
   */
  private cardRoom(): number {
    const s = this.stage ?? { top: 0, h: this.w };
    const reach = cardReach > 0 ? cardReach : CARD_SHARE * s.h;
    return Math.min(this.w, Math.max(Math.min(this.w, 80), s.h - reach - s.top));
  }
  /** Turn the canvases (flip.ts) to fill the phone between the buttons and the foot: the view's size, its `w` the phone's height. */
  private turnStage(): { width: number; height: number } {
    const p = this.canvas.parentElement;
    if (!p) {
      const r = this.canvas.getBoundingClientRect();
      return { width: r.width, height: r.height };
    }
    const r = p.getBoundingClientRect();
    const bar = p.querySelector?.('.bar')?.getBoundingClientRect();
    const foot = p.querySelector?.('.foot')?.getBoundingClientRect();
    const under = bar && bar.height > 0 ? bar.bottom - r.top : 0;
    const top = under + CHAIN_ROOM;
    this.chainEl = p.querySelector?.('.chain') ?? null;
    if (this.chainEl) {
      this.chainEl.style.top = `${under}px`;
      this.chainEl.style.height = `${CHAIN_ROOM}px`;
    }
    if (this.flipFoot < 0) this.flipFoot = foot && foot.height > 0 ? r.bottom - foot.top : 0;
    if (r.height > 0) this.stage = { top, h: r.height };
    const w = Math.max(1, r.height - top - this.flipFoot - AXIS_ROOM);
    turnCanvas(this.canvas, r.width, top, w + AXIS_ROOM);
    if (this.gl) turnCanvas(this.gl.canvas, r.width, top, w + AXIS_ROOM);
    return { width: w, height: r.width };
  }

  get cam(): Camera {
    return this.camera.cam;
  }
  set cam(c: Camera) {
    this.camera.cam = c;
  }
  get fan(): Fan {
    return this.camera.fan;
  }
  get w(): number {
    return this.camera.w;
  }
  get h(): number {
    return this.camera.h;
  }

  /** The whole fan: "now" near the top, the stem entering from the bottom edge. */
  homeCamera(): Camera {
    // (The crown of the living, homeOf, ToLaD#279: the stem's fossils before it are off the frame, a pan or zoom out away.)
    const v = homeOf(this.fan);
    const [f, l] = [v.strands[0].index, v.strands[v.strands.length - 1].index];
    // (A highlight's picture whole on home (ToLaD#539): on the amniotes the human is home's last strand, and its picture, wider than its band, stood on its centre half
    // under the time axis. The highlights only, as CLAUDE.md allows: the frame's far end holds it; on the mammals, where it stands first, nothing changes.)
    // (The highlights' strands kept per fan: home is framed on every flight frame and on each level's ladder, and a walk of every species there cost a tenth of a frame on the amniotes, ToLaD#502.)
    const keep = highlightsOf(this.fan).filter((b) => b.index >= f && b.index <= l);
    return this.fan.tess.fold ? this.runFrame(f, l, v === this.fan.root ? 0 : v.y, this.fan.root, this.yNow, false, false, keep) : this.withBand(this.camera.home());
  }

  /**
   * The clades' brackets above "now" (brackets.ts, ToLaD#193): this frame's stack, or null.
   * The species' pills stand on it.
   */
  private readonly brackets: Brackets | null = new Brackets(font('600 11px'), font('italic 400 11px', SERIF));
  private layoutBrackets(): Brackets | null {
    const br = this.brackets;
    if (!br) return null;
    const nowS = this.toScreen(0, this.yNow)[1];
    const top = this.labelTop();
    // (Named at their forks, ToLaD#373: the pinned rows come once the labels' row has made way for them, heldRow.)
    const fit = forkNames() ? (this.labelBand().now - nowS < STACK_MOST ? 1 : 0) : clamp01((nowS - top) / 24);
    const measure = (f: string, t: string) => {
      this.ctx.save();
      this.ctx.font = f;
      const w = this.ctx.measureText(t).width;
      this.ctx.restore();
      return w;
    };
    // (The mammal level, lod.ts: nothing inside a clade drawn as one branch is bracketed.)
    const lod = this.lodNow();
    br.hide = lod ? (v) => lod.hidden(v) : null;
    br.hideKey = lod ? String(lod.gen) : '';
    br.pillRoom = this.labelBand().room;
    // (The fork names' foot: the scale bar's top.)
    br.forkFoot = this.scaleTop();
    // (The stack at the level the view is at, ToLaD#288: its groups, it and the familiar levels up, "…" over three rows.)
    br.layout(this.camera, this.fan, nowS, LABEL_AXIS_X, fit, measure, top, stackAt(this.fan, levelClade(this.fan, this.levelNow())));
    // The groups the view is inside, pinned under the buttons as the stack scrolls off (ToLaD#233): the familiar levels.
    // On its side none (ToLaD#494): the breadcrumb says where the view is, and the names stand at the forks.
    if (this.flip) br.unpin(top);
    else br.pin(top, this.camera.toWorld(0, 0)[1], measure, br.fit < 1 ? (this.centreLine()?.node ?? null) : null, (v) => isLevel(this.fan, v) && familiar(v));
    return br;
  }

  /** The branch whose column at screen (px, py) is nearest it (ToLaD#233: the lineage the view is in), null for none there. */
  private lineAt(px: number, py: number): FanBranch | null {
    const [wx, wy] = this.toWorld(px, py);
    if (wy > this.fan.trunkBottom.y) return null;
    // (Folded: a search on the strands in order, not every species a frame, ToLaD#255.)
    const near = nearestStrand(this.fan, wx, wy);
    if (near !== undefined) return near;
    let best: FanBranch | null = null;
    let bd = Infinity;
    for (const b of this.fan.branches) {
      if (wy < b.tipY) continue;
      const left = leftAt(b, wy);
      const d = Math.max(0, left - wx, wx - left - laneAt(b, wy).w);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    return best;
  }

  /**
   * The labels' band (screen y, ToLaD#373), a constant per screen: `top` under the buttons and the brackets' stack or
   * the pinned rows at their most, whatever a frame has of them; `cap` the longest name pill it holds, less on a short
   * screen, where "now" stays within LABELS_SHARE of the height (never under a picture's room); `row` the top of the
   * pictures' rooms; `now` where every frame stands "now", a picture's room and lift
   * under that row; `room` the stack's foot to "now" (Brackets.pillRoom).
   */
  private labelBand(): { top: number; cap: number; row: number; now: number; room: number } {
    if (this.flip) {
      const row = this.flipPicY() + PIC_D / 2 - PIC_ROOM;
      return { top: 0, cap: LABEL_CAP, row, now: NOW_PX, room: LABEL_CAP };
    }
    // (Named at their forks, ToLaD#373: no stack to keep rows for, the tree has them; heldRow makes way for the pinned rows.)
    const top = this.labelTop() + (this.brackets && !forkNames() ? STACK_MOST : 0);
    const under = LABEL_UNDER + PIC_ROOM + PIC_LIFT;
    const cap = Math.max(PIC_ROOM, Math.min(LABEL_CAP, this.h * LABELS_SHARE - top - under));
    const row = top + cap + LABEL_UNDER;
    const now = row + PIC_ROOM + PIC_LIFT;
    return { top, cap, row, now, room: now - 4 - top };
  }

  /**
   * Turned (flip.ts): where the labels' pictures' centres stand, on 100 kya. Off screen in time, at the edge it left by,
   * so that a picture and its pill stay on screen, as keepOnScreen keeps them at the sides. (No pinned rows come in at
   * the right edge as "now" leaves it, ToLaD#494: no room kept for them.)
   */
  private flipPicY(): number {
    const y = this.toScreen(0, this.fan.time.y(LABELS_MA))[1];
    const r = PIC_D / 2;
    return Math.max(this.labelTop() + LABEL_CAP + LABEL_UNDER + r, Math.min(this.h - r, y));
  }

  /**
   * The row the labels are held on this frame (labelBand's). With the names at their forks the band reserves no rows
   * for the pinned ones, so as "now" scrolls up past where it stands the row comes down as far as those rows' most, and they come in over it.
   */
  private heldRow(): number {
    const { row, now } = this.labelBand();
    if (this.flip) return row;
    return forkNames() ? row + Math.min(STACK_MOST, Math.max(0, now - this.toScreen(0, this.yNow)[1])) : row;
  }

  /** The scale bar's top (screen y), the foot of what stands on the tree. */
  private scaleTop(): number {
    if (this.flip) return this.h;
    const r = this.scaleEl?.getBoundingClientRect?.();
    return r && r.height > 0 ? r.top - this.canvas.getBoundingClientRect().top : this.h - SCALE_PX;
  }

  /**
   * How far up from the screen's foot every frame puts its start, a level's fork (withBand) and a species' split (speciesCamera) alike: on the tree on its
   * side its FORK_PX (flip.ts), else over the scale bar. One for both, so a species' life is framed on the band its group's is, and its group's frame,
   * from an older fork, takes in at least its time: a species' landing is never wider in time than its group's (ToLaD#481: the bears' fork 28 px from the
   * foot, the Asiatic black bear's split 104, so every group up to Carnivora's landed tighter in time than the bear's and a double tap went home).
   */
  private forkPx(): number {
    return this.flip ? FLIP_FORK_PX : FORK_PX;
  }

  /**
   * A level's frame spans the clade's life (ToLaD#288): "now" at the labels' band's foot (labelBand); its start (the
   * fork camera.frame puts FRAME_BOTTOM px up from the screen's foot) down at FORK_PX from the foot, over the scale bar.
   * Only the time is moved: the width (and with it the stack) stays as framed. `top`: the world y put where "now"
   * would stand, "now" itself by default (Fit fossils, ToLaD#298: a level framed on its fossils, its youngest fossil's end, fossilTop).
   */
  private withBand(cam: Camera, top = this.yNow): Camera {
    const sn = this.h / 2 + (this.yNow - cam.cy) * cam.sy;
    const yFork = cam.cy + (this.h - FRAME_BOTTOM - this.h / 2) / cam.sy;
    // (Its top at the band's foot as held there (topPx), "now" that far above it at the frame's zoom: a few rounds, the zoom moving with it.)
    let [nowS, sy] = [this.brackets ? this.labelBand().now : sn, 0];
    for (let k = 0; k < 4; k++) {
      sy = Math.max(1e-300, this.h - this.forkPx() - nowS) / Math.max(1e-300, yFork - top);
      const next = this.brackets ? this.topPx((top - this.yNow) * sy) : nowS;
      if (next === nowS || k === 3) break;
      nowS = next;
    }
    return { ...cam, sy, ty: sy, cy: top + (this.h / 2 - nowS) / sy };
  }

  /**
   * Where a frame stands its top (screen y, ToLaD#373): the labels' band's foot as held there (heldRow), "now" `lead` px above it. A level or a species framed on its fossils
   * (fossilTop, ToLaD#279) has "now" above the screen, so its row is down with the pinned rows in: its top that far down too, so its labels stand on its tips as everyone's on
   * "now". (heldRow there: its row down min(STACK_MOST, lead - x) for a top x px down, so x = min(STACK_MOST, lead / 2).)
   */
  private topPx(lead: number): number {
    const { now } = this.labelBand();
    return this.flip || !forkNames() ? now : now + Math.min(STACK_MOST, Math.max(0, lead / 2));
  }

  /** Name `text` as its pill shows it: whole, or past `max` (px) cut short with an ellipsis. */
  private pillText(text: string, max: number): string {
    if (this.nameWidth(text) <= max) return text;
    let [lo, hi] = [0, text.length];
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (this.nameWidth(`${text.slice(0, m).trimEnd()}…`) <= max) lo = m;
      else hi = m;
    }
    return `${text.slice(0, lo).trimEnd()}…`;
  }

  /**
   * The one frame (ToLaD#359, research/scalable-tree.md §4): strands f..l's territory (runSpan: the rooms of the whole
   * clades they make up, half the open gap past each end) across the labels' width of the screen, from LABEL_AXIS_X to
   * its edge, at the zoom where it fills it (foldedFrame's bisection: the territory widens as the zoom opens its gaps),
   * "now" (or `top`) down to `yFork` in time. Its labels are the cut at that zoom; each stands inside a territory inside
   * this one, so none is cut off by the time axis or the screen's edge, with no padding. Home, a level, a bracket's tap,
   * a label's. `fossils`: a level whose living columns dwarf its fossils framed on where they lived (ToLaD#289). `own`:
   * clade v by its own width (Territories.frameSpan, `clades` only).
   * Kept per screen size (a bisection at the mammals is ~40 refolds of ~6,000 strands, ToLaD#255), the fold put where
   * it leaves it.
   */
  private runFrame(f: number, l: number, yFork: number, v: FanNode, top = this.yNow, fossils = false, own = false, keep: FanBranch[] = []): Camera {
    const fold = this.fan.tess.fold;
    const key = `${this.w}x${this.h}:${f}:${l}:${yFork}:${top}:${fossils}:${own}:${keep.map((b) => b.index).join(',')}`;
    if (this.framesFan !== this.fan) [this.framesFan, this.frames] = [this.fan, new Map()];
    const hit = this.frames.get(key);
    if (hit) {
      fold?.setScale(hit.sx, this.w);
      return { ...hit };
    }
    const s: [number, number] = [0, 0];
    const cam = foldedFrame(this.fan, this.w, () => {
      const T = this.territories().t;
      const [a, b0] = (fossils && fossilSpan(this.fan, v, top)) || (own ? T.frameSpan(T.index.get(v)!, s) : this.runSpan(f, l, s));
      const x0 = LABEL_AXIS_X;
      // (`keep`: strands whose picture stands whole in the frame, its far end stretched past one nearer it than half a picture: c + r / sx = b at sx = W / (b - a). Its near end has LABEL_AXIS_X.)
      let b = b0;
      const [W, r] = [this.w - LABEL_AXIS_X, PIC_D / 2];
      const C = keep.length ? (fold as Steady | undefined)?.rooms?.().C : undefined;
      for (const k of keep) {
        const c = C ? C[k.index] : k.cx;
        if (c > a && (b - c) * (W / Math.max(1e-300, b - a)) < r) b = Math.max(b, (c - (a * r) / W) / (1 - r / W));
      }
      const sx = W / Math.max(1e-300, b - a);
      return this.withBand({ ...this.camera.frame(a, b, yFork, true), sx, cx: a + (this.w / 2 - x0) / sx }, top);
    });
    this.frames.set(key, { ...cam });
    return cam;
  }
  /**
   * Strands f..l's territory (world x, at the layout as it stands): the union of the territories (Territories.span) of
   * the whole clades and species they make up, so a clade's is its own (rooms by life: the hull its columns stand in at
   * every time, not only its first and last strand's).
   */
  private runSpan(f: number, l: number, out: [number, number]): [number, number] {
    const T = this.territories().t;
    const s: [number, number] = [0, 0];
    out[0] = Infinity;
    out[1] = -Infinity;
    const go = (k: number) => {
      const r = T.refOf(k);
      if (r.l < f || r.f > l) return;
      if (r.f < f || r.l > l) {
        for (const q of T.kids[k]) go(q);
        return;
      }
      T.span(k, s);
      out[0] = Math.min(out[0], s[0]);
      out[1] = Math.max(out[1], s[1]);
    };
    go(T.index.get(this.fan.root)!);
    return out;
  }
  private framesFan: Fan | null = null;
  private frames = new Map<string, Camera>();

  /** Strands f..l's clade where they meet: the least clade holding them all. */
  private meetOf(f: number, l: number): FanNode {
    const T = this.territories().t;
    let u: FanNode = T.strands[f].node;
    while (u.parent && (u.strands[0].index > f || u.strands[u.strands.length - 1].index < l)) u = u.parent;
    return u;
  }

  /** A clade's frame (runFrame: its territory, from its split to "now"; a level framed on its fossils, from their end). */
  cladeCamera(v: FanNode): Camera {
    if (!v.parent) return this.homeCamera();
    const top = fossilTop(this.fan, v);
    return this.runFrame(v.strands[0].index, v.strands[v.strands.length - 1].index, v.y, v, top ?? this.yNow, top !== null, this.fan.tess.fold?.gaps === 'clades');
  }

  /**
   * Where a tap lands on clade v on the tree on its side (ToLaD#465, #468): its first branch the first thing under the header, the view on v alone, as a
   * zoomable UI's zoom to an object (Pad++, a zoomable icicle's click): its room (the hull of its strands at every time) filling the screen from the top to the
   * foot, with only the room its parts' labels need past it (labelsOut: above, its first part's title); nothing of the groups beside it on screen. Where v
   * opens only deeper than that (gapHands: its band its parts' once one of them has room, ToLaD#500), there, its first branch at the top all the same and the rest of it below, a scroll away. Its time window its frame's
   * (cladeCamera). So a tap always opens what it names, at its start, and never moves without. (The root: home.)
   */
  openCamera(v: FanNode, deep = false, past = 0): Camera {
    const fr = this.frameOf({ v });
    if (!v.parent) return fr;
    const fold = this.fan.tess.fold as Steady;
    const T = this.territories();
    const j = T.t.index.get(v)!;
    const key = `open:${this.w}x${this.h}:${j}${deep ? `:deep:${past}` : ''}`;
    if (this.framesFan !== this.fan) [this.framesFan, this.frames] = [this.fan, new Map()];
    const hit = this.frames.get(key);
    if (hit) {
      fold.setScale(hit.sx, this.w);
      return { ...hit };
    }
    const L = this.gapLadderOf(T);
    const [vf, vl] = [v.strands[0].index, v.strands[v.strands.length - 1].index];
    let g: GapMember | undefined = L.root;
    while (g && g.lv.v !== v) g = L.parts(g).find((p) => p.f <= vf && p.l >= vl);
    // (Open from where its band is its parts', each labelled where it fits, ToLaD#500: a group opens part by part. `deep`, a second tap on it: from where every part has room (gapOpens), its
    // thin parts, till then under its title alone, named.)
    const hands = g && L.parts(g).length ? (L.hands.get(g) ?? Infinity) : Infinity;
    // (Deep: where each part has a label of its own (room for its name) or its own title (it has split too), the next step in; at its opening if that is no step.)
    const reach = (g: GapMember) =>
      Math.max(hands, ...L.parts(g).map((p) => Math.min(p.on >= 0 && Math.max(p.gap, p.band) > 0 ? CLADE_PX / Math.max(p.gap, p.band) : Infinity, L.parts(p).length ? (L.hands.get(p) ?? Infinity) : Infinity)));
    const opens = !g || !deep || hands === Infinity ? hands : reach(g) > hands * 1.05 ? reach(g) : (L.opens.get(g) ?? hands);
    // (Its room filling the screen, less its labels' room past it; that room as at the zoom, a few rounds: it moves by a px or two at most.)
    const fit = foldedFrame(this.fan, this.w, () => {
      const W = fold.rooms().roomW[j];
      let sx = this.w / W;
      for (let k = 0; k < 3; k++) {
        const [up, down] = this.labelsOut(v, sx);
        sx = (this.w - up - down) / W;
      }
      return { ...fr, sx };
    });
    // (A hair past its opening, so it has surely opened whatever the rounding.)
    let sx = opens < Infinity && opens * (1 + 1e-6) > fit.sx ? opens * (1 + 1e-6) : fit.sx;
    // (Deep from a view at zoom `past` already as deep or deeper (an ancestor's title over a lineage's view: its parts each labelled there, its room wider than the
    // screen; ToLaD#279, Greater spear-nosed bat & kin's at an inner one's opening went out x0.93): the ladder's next rung inside it past the view's, where its
    // cover next changes. So a tap always moves, and in.)
    if (deep && g && sx <= past * (1 + 1e-6)) {
      const z = this.nextRung(L, g, past * (1 + 1e-6));
      if (z < Infinity) sx = z * (1 + 1e-6);
    }
    // (A fossil group named at its tip (tipGroupsOf, ToLaD#279) has no band on the column: it opens where each of its parts has a name's room, its fossil groups and its fossils at
    // their tips. That zoom read at the rooms there, a few rounds, as the fold's rooms move with the zoom.)
    for (let k = 0; k < 4; k++) {
      fold.setScale(sx, this.w);
      const o = this.tipOpen(v) * (1 + 1e-6);
      if (!(o > sx)) break;
      sx = o;
    }
    fold.setScale(sx, this.w);
    const cam = { ...fr, sx, cx: fold.rooms().roomL[j] + (this.w / 2 - this.labelsOut(v, sx)[0]) / sx };
    this.frames.set(key, { ...cam });
    return cam;
  }

  /** The least zoom past `past` at which the cover inside ladder member g changes (a member's handing or opening zoom, gapHands, gapOpens); Infinity if none. */
  private nextRung(L: GapLadder, g: GapMember, past: number): number {
    let best = Infinity;
    const stack = [g];
    while (stack.length) {
      const p = stack.pop()!;
      const [h, o] = [L.hands.get(p) ?? Infinity, L.opens.get(p) ?? Infinity];
      for (const z of [h, o]) if (z > past && z < best) best = z;
      // (A part hands down no sooner than its group, and opens no sooner than it hands down: past a member handed down later than `past`, nothing comes sooner.)
      if (h <= past) stack.push(...L.parts(p));
    }
    return best;
  }

  /**
   * How far (px, at zoom sx) the labels of clade v's members there (gapCoverAt) stand past its room, above and below (ToLaD#468): a title over its member's top
   * by its foot and its own size (titleLift, CLADE_PX); a name in the free gap above its band (ToLaD#279), what it takes there; a picture wider than its band, on its band's centre, half of it (gapLabels).
   */
  private labelsOut(v: FanNode, sx: number): [number, number] {
    const T = this.territories();
    const j = T.t.index.get(v)!;
    const { roomL, roomW } = (this.fan.tess.fold as Steady).rooms();
    const [a, b] = [roomL[j], roomL[j] + roomW[j]];
    const [vf, vl] = [v.strands[0].index, v.strands[v.strands.length - 1].index];
    let [up, down] = [0, 0];
    // (Its members' bands are inside its own: the cover over that, labelindex.ts.)
    const band = labelIndexOn() ? this.bandOf(T, v) : undefined;
    if (band === null) return [0, 0];
    for (const m of this.gapCoverAt(T, sx, band)) {
      if (m.f < vf || m.l > vl) continue;
      if (m.tier === 'title' && !m.host) up = Math.max(up, (a - m.top) * sx + titleLift(m.gap * sx) + CLADE_PX);
      // (A name in a band too thin for it, in the free gap above too (ToLaD#279, gapLabels): what it takes there.)
      const textPx = m.lv.b ? SPECIES_PX : CLADE_PX;
      if (m.tier === 'in' && m.band * sx < textPx) up = Math.max(up, (a - m.top) * sx + textPx - m.band * sx);
      if (m.pic && m.band * sx <= m.pic) {
        up = Math.max(up, (a - m.at) * sx + m.pic / 2);
        down = Math.max(down, (m.at - b) * sx + m.pic / 2);
      }
    }
    return [up, down];
  }

  /** Where a tap on level lv lands (ToLaD#468): a clade on the tree on its side with its names in the gaps, openCamera; else its frame (frameOf). The fold put back after. */
  private landOf(lv: Level): Camera {
    if (!lv.v || !this.flip || !gapLabelsOn()) return this.frameOf(lv);
    const restore = this.fan.tess.fold?.keep();
    const cam = this.stopFrame(lv.v) ?? this.openCamera(lv.v);
    restore?.();
    return cam;
  }

  /**
   * A bracket's tap: fly to its clade (cladeCamera), any card closed for the flight. Folded, the flight tracks the
   * frame as the fold moves and lands on it computed there (flyTo, ToLaD#246).
   */
  flyToClade(v: FanNode, landed?: () => void): Camera {
    this.selected = null;
    this.touch = null;
    this.onSelect(null);
    // (On the tree on its side, where a tap lands on it, ToLaD#468.)
    return this.flyTo(() => (this.flip && gapLabelsOn() && v.parent ? (this.stopFrame(v) ?? this.openCamera(v)) : this.cladeCamera(v)), undefined, landed);
  }

  /** One level out from clade v (ToLaD#230): the nearest ranked clade it sits in, the root last; null from the root. */
  outOf(v: FanNode): FanNode | null {
    return levelUp(this.fan, v);
  }

  /** Whether the last pill/picture/bracket flight landed where the camera still is (ToLaD#230): nothing moved since. */
  private landedHere(): boolean {
    const t = this.tapAt;
    if (!t || this.anim) return false;
    const c = this.cam;
    const d = t.cam;
    return (
      Math.abs(Math.log(c.sx / d.sx)) < 1e-3 &&
      Math.abs(Math.log(c.sy / d.sy)) < 1e-3 &&
      Math.abs(c.cx - d.cx) * c.sx < 0.5 &&
      Math.abs(c.cy - d.cy) * c.sy < 0.5
    );
  }

  /** Fly to clade v from a tap (ToLaD#230), remembering where it lands (`b` the species tapped, if any). */
  private flyLevel(b: FanBranch | null, v: FanNode): Camera {
    return this.flyToClade(v, () => (this.tapAt = { b, v, cam: { ...this.cam } }));
  }

  /** A tap on a species' name pill or picture (ToLaD#230): fly to its branch (speciesCamera) and open its card (ToLaD#241). */
  tapSpecies(b: FanBranch): void {
    this.flyToSpecies(b.sp);
  }

  /** A tap on a clade's bracket or family pill (ToLaD#193, #212): fly to it; already framed on it, to the clade above (ToLaD#230). */
  tapClade(v: FanNode): void {
    const t = this.landedHere() ? this.tapAt : null;
    if (t && t.v === v) this.flyLevel(t.b, this.outOf(v) ?? v);
    else this.flyLevel(null, v);
  }

  /** Where a "+x" tap lands (ToLaD#197, #359): the frame of the species it stands for, from where they meet (runFrame). */
  groupCamera(bs: readonly FanBranch[]): Camera {
    const f = Math.min(...bs.map((b) => b.index));
    const l = Math.max(...bs.map((b) => b.index));
    const v = this.meetOf(f, l);
    return this.runFrame(f, l, v.y, v);
  }

  flyToGroup(bs: readonly FanBranch[]): void {
    // (One species: a landing on it, its card open, ToLaD#266.)
    if (bs.length === 1) return this.flyToSpecies(bs[0].sp);
    this.selected = null;
    this.touch = null;
    this.onSelect(null);
    const to = this.flyTo(() => this.groupCamera(bs));
    // (A level's flight (ToLaD#301): the level its groups sit in, so a tap or double-tap mid-way goes on from there.)
    let v: FanNode | null = bs[0].node;
    while (v?.parent && !bs.every((b) => v!.strands.includes(b))) v = v.parent;
    this.backing = { lv: { v: levelUp(this.fan, v, true) ?? this.fan.root }, cam: to };
  }

  /** The screen point of clade `latin`'s bracket as last drawn, if it is wide enough to tap (designshot), or null. */
  bracketAt(latin: string): [number, number] | null {
    const br = this.brackets;
    if (br && forkNames()) {
      for (let k = 0; k < br.forkN; k++) if (br.list[br.forks[k].i].latin === latin) return [br.forks[k].x, br.forks[k].y];
      return null;
    }
    const p = br?.placed.find((q) => br.list[q.i].latin === latin);
    return br && p && p.b - p.a >= 6 ? [(p.a + p.b) / 2, br.rowY(p.row)] : null;
  }

  setMode(mode: WidthMode): void {
    this.mode = mode;
    this.relayout();
  }

  /** What the widths count (the toggle, ToLaD#276): the same tree and order, the camera stays put; `?width=mass` kept in step. */
  setMeasure(measure: Measure): void {
    if (measure === this.measure) return;
    this.measure = measure;
    this.relayout();
    try {
      const u = new URL(window.location.href);
      if (measure === 'mass') u.searchParams.set('width', 'mass');
      else u.searchParams.delete('width');
      window.history.replaceState(null, '', u.toString());
    } catch {
      /* no URL */
    }
  }

  private relayout(): void {
    this.camera.fan = this.withFold(layoutFan(this.clade, this.mode, this.tree, this.measure));
    this.camera.settle();
    this.request();
  }

  resetView(): void {
    this.flyTo(() => this.homeCamera());
  }

  /** Where the view is, for a view of the same tree in another look to stand at (goToPlace). A level's flight under way, where it lands. */
  place(): Place {
    const flight = this.anim ? this.backing : null;
    const lv = flight ? flight.lv : this.levelNow(true);
    const framed = !!flight || this.offBy(this.frameOf(lv), this.cam) <= LEVEL_PX;
    this.fan.tess.fold?.setScale(this.cam.sx, this.w);
    const S = this.strandSites();
    const edge = (px: number): StrandEdge => {
      const x = this.toWorld(px, 0)[0];
      const n = S.length;
      if (x < S[0]) return { i: 0, t: 0, px: (x - S[0]) * this.cam.sx };
      if (x >= S[n - 1]) return { i: n - 1, t: 0, px: (x - S[n - 1]) * this.cam.sx };
      // (The packed fossils' rooms overlap a little, so the sites are not quite sorted; S[lo] <= x < S[hi] holds all the same.)
      let [lo, hi] = [0, n - 1];
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (S[m] <= x) lo = m;
        else hi = m;
      }
      return { i: lo, t: (x - S[lo]) / (S[hi] - S[lo]), px: 0 };
    };
    return { node: lv.v ? this.fan.nodes.indexOf(lv.v) : -1, strand: lv.b ? lv.b.index : -1, framed, left: edge(0), right: edge(this.w), cam: { ...this.cam }, card: !!lv.b && this.carded === lv.b };
  }

  /** The card `sel` (open in this view) as a CardKey (ToLaD#478). */
  cardKey(sel: Selection): CardKey | null {
    const b = this.fan.branches.find((c) => c.sp === sel.sp);
    return b ? { strand: b.index, x: this.touch?.x, ageMa: sel.ageMa, lineage: !!sel.lineage, k: sel.event?.k ?? -1 } : null;
  }

  /** Open the card a CardKey kept, as the tap on its column did (tap). */
  openCard(k: CardKey): void {
    const b = this.fan.branches.find((c) => c.index === k.strand);
    if (!b) return;
    this.selected = b.sp;
    this.touch = k.x !== undefined && k.ageMa !== undefined ? { x: k.x, ageMa: k.ageMa } : null;
    const lineage = k.lineage && k.ageMa !== undefined ? lineageAt(b, this.fan, k.ageMa) : undefined;
    const event = k.k >= 0 ? colEventsY(this.fan, b).find((s) => s.k === k.k) : undefined;
    this.onSelect({ sp: b.sp, ageMa: k.ageMa, startMa: b.t0, lineage, event });
    this.request();
  }

  /** The strands' rooms' ends, left to right (world x, the layout as it stands): strand i's room from site 2i to 2i + 1, a gap to the next. A look moves the gaps, not the rooms: an edge inside a room stays there at the same zoom. */
  private strandSites(): Float64Array {
    const { C, R } = (this.fan.tess.fold as Steady).rooms();
    const out = new Float64Array(2 * C.length);
    for (let i = 0; i < C.length; i++) {
      out[2 * i] = C[i] - R[i] / 2;
      out[2 * i + 1] = C[i] + R[i] / 2;
    }
    return out;
  }

  /**
   * Stand at a place another look's view left (place), at once: on its level's frame in this layout if it sat on the
   * frame, else with the same strands at the screen's edges and the same time window (the zoom where they stand there:
   * foldedFrame's, the gaps opening with the zoom). No taps to go back by: a double tap goes up from the level.
   */
  goToPlace(p: Place): void {
    const fold = this.fan.tess.fold as Steady;
    const lv: Level = p.node >= 0 ? { v: this.fan.nodes[p.node] } : { b: this.territories().t.strands[p.strand] };
    // (A species framed in its card's room stays so, ToLaD#496.)
    this.carded = lv.b && p.card ? lv.b : null;
    const at = (e: StrandEdge, S: Float64Array) => S[e.i] + e.t * (S[Math.min(e.i + 1, S.length - 1)] - S[e.i]);
    const cam = p.framed
      ? this.frameOf(lv)
      : foldedFrame(this.fan, this.w, () => {
          const S = this.strandSites();
          const [a, b] = [at(p.left, S), at(p.right, S)];
          // (The screen wholly past the tree's end, no strands between its edges: the zoom as it was.)
          const sx = b > a ? (this.w + p.left.px - p.right.px) / (b - a) : p.cam.sx;
          return { ...p.cam, sx, cx: a + (p.left.px + this.w / 2) / sx };
        });
    fold.setScale(cam.sx, this.w);
    this.cam = { ...cam };
    this.camera.settle();
    if (p.framed) this.tapAt = { b: lv.b ?? null, v: lv.v ?? null, cam: { ...this.cam } };
    this.lvAt = { fan: this.fan, cam: { ...this.cam }, lv, t: performance.now() };
    this.request();
  }

  /** Stand on the frame of the split founding taxon `name`, at once (an old `?level=` link, ToLaD#418); no such split, stay. */
  goToClade(name: string): void {
    const node = this.fan.nodes.findIndex((n) => n.split.taxon === name);
    const edge = { i: 0, t: 0, px: 0 };
    if (node >= 0) this.goToPlace({ node, strand: -1, framed: true, left: edge, right: edge, cam: this.cam });
  }

  /**
   * A level inside the fan (ToLaD#146): the split founding taxon `name` ("Felidae") framed as home frames the
   * whole fan, its species across the screen and its split near the bottom. Null if the tree has no such split.
   */
  levelCamera(name: string, zoom?: number): Camera | null {
    if (zoom !== undefined) {
      // The level's frame in time, its clade centred at `zoom` × home's width zoom (folded: as it opens there).
      const fr = this.levelCamera(name);
      const v = this.fan.nodes.find((n) => n.split.taxon === name);
      if (!fr || !v) return fr;
      const sx = this.homeCamera().sx * zoom;
      const f = this.fan.tess.fold;
      f?.setScale(sx, this.w);
      const [a, b] = this.territories().t.span(this.fan.nodes.indexOf(v));
      // (The fold stays at the frame's zoom: the camera taking the frame finds it there, nothing to follow.)
      return { ...fr, sx, cx: (a + b) / 2 - 22 / sx };
    }
    const v = this.fan.nodes.find((n) => n.split.taxon === name);
    return v ? this.cladeCamera(v) : null;
  }

  /** Fly to a level (levelCamera), or home if the tree has no such split. */
  flyToLevel(name: string): void {
    this.flyTo(() => this.levelCamera(name) ?? this.homeCamera());
  }

  private withFold(fan: Fan): Fan {
    // (The steady layout, ToLaD#259: rooms fixed between each branch's own splits, steady.ts; at the cats' level every split open.)
    const f = new Steady(fan, !this.folds);
    f.setAll(0);
    fan.tess.fold = f;
    return fan;
  }

  private foldKey = '';
  /**
   * The fold's grid (about 3 px of screen between rows) and openness at the camera's zoom: functions of the zoom alone, the
   * same moving and at rest (twice as coarse while the fold moved, till ToLaD#647: every merged clade's ribbon stepped by up
   * to 5 px and back, several times a second in a pan).
   */
  private foldTo(f: Fold): void {
    f.setGrid(Math.pow(2, Math.round(Math.log2((f.ordShare.length ? GRID_PX_ORDERS : 3) / this.cam.sy))));
    f.setScale(this.cam.sx, this.w);
  }
  /** The fold at this frame's zoom: its grid (about 3 px of screen between rows) and openness; the columns sampled anew if they moved. */
  private applyFold(): void {
    const f = this.fan.tess.fold;
    if (!f) return;
    // (The mammal level, ~5,900 strands a row: rows further apart, GRID_PX_ORDERS, ToLaD#247.)
    this.foldTo(f);
    const key = `${f.ver}:${f.gridH}`;
    if (key === this.foldKey) {
      // (A frame with the fold at rest after it moved: the columns' edges exact again, ColumnPath.exact.)
      if (this.foldMoving) for (const m of this.models.values()) m.foldRest();
      this.foldMoving = false;
      return;
    }
    this.foldKey = key;
    const moved = f.ver !== this.foldVer;
    this.foldVer = f.ver;
    for (const m of this.models.values()) m.refold();
    if (!moved && f.ordShare.length) {
      // (Only the grid changed: the edges exact at once. The fold's rest frame, if already due (the timer fired while this
      // frame was pending, its ask lost to it), is asked for now: a fold that stopped always comes to rest, ToLaD#591.)
      for (const m of this.models.values()) m.foldRest();
      if (this.foldMoving && this.foldRestT === undefined) this.request();
      return;
    }
    this.foldMoving = true;
    // (One frame more once it rests, FOLD_REST_MS on: the edges exact.)
    clearTimeout(this.foldRestT);
    this.foldRestT = setTimeout(() => ((this.foldRestT = undefined), this.request()), FOLD_REST_MS);
  }
  private foldMoving = false;
  private foldVer = -1;
  /** The fold's rest frame's timer (applyFold), undefined once it has fired. */
  private foldRestT: ReturnType<typeof setTimeout> | undefined;

  model(b: FanBranch): TwigModel {
    const key = `${b.sp.gid}:${this.mode}`;
    let m = this.models.get(key);
    if (!m || m.b !== b) {
      if (m) {
        this.modelBytes -= m.counted;
        m.used = -2;
      }
      m = new TwigModel(b, this.fan.time, this.mode);
      this.models.delete(key);
      this.models.set(key, m);
    } else if (m.used !== this.modelFrame) {
      // (The first read this frame: to the end, the most recently read.)
      this.models.delete(key);
      this.models.set(key, m);
    }
    if (m.used !== this.modelFrame) {
      m.used = this.modelFrame;
      this.modelsNow.push(m);
    }
    return m;
  }

  /** After a frame: the models it read counted again, and past MODEL_BYTES the least recently read dropped (never one this frame read). */
  private trimModels(): void {
    for (const m of this.modelsNow) {
      // (Not one replaced since it was read: a new layout's.)
      if (m.used !== this.modelFrame) continue;
      const n = m.bytes();
      this.modelBytes += n - m.counted;
      m.counted = n;
    }
    this.modelsNow.length = 0;
    if (this.modelBytes > MODEL_BYTES)
      for (const [k, m] of this.models) {
        if (this.modelBytes <= MODEL_BYTES || m.used === this.modelFrame) break;
        this.models.delete(k);
        this.modelBytes -= m.counted;
      }
    this.modelFrame++;
  }

  // ---- camera helpers -------------------------------------------------------

  get sx(): number {
    return this.cam.sx;
  }
  get sy(): number {
    return this.cam.sy;
  }

  get yNow(): number {
    return this.fan.time.y(0);
  }

  toScreen(x: number, y: number): [number, number] {
    return this.camera.toScreen(x, y);
  }

  toWorld(px: number, py: number): [number, number] {
    return this.camera.toWorld(px, py);
  }

  /** Zoom about a screen point by factors fx (width) and fy (time), within the camera's limits. */
  zoomAbout(px: number, py: number, fx: number, fy = fx): void {
    this.camera.zoomAbout(px, py, fx, fy);
  }

  /**
   * Fly the camera to the frame `aim` computes (ToLaD#246): slow and smooth, in and out, so the eye can follow. Each axis
   * (width, time) takes a van Wijk–Nuij path (flightPath: a long trip zooms out a little, pans, zooms in), on one sine
   * ease, over a time by how far it goes (flightMs, 0.9–1.8 s, or `ms`). Laid out, the frame's world moves as the
   * splits open and close: the start and the frame are tracked through it (fold.ts follow) and the camera aims
   * between them each step, landing on the frame computed again there (so nothing snaps at the end). `done` runs when
   * it lands (not if a gesture takes over first). Returns the frame aimed at (computed now).
   */
  flyTo(aim: Camera | (() => Camera), ms?: number, done?: () => void): Camera {
    // (A level's flight, backing, is set again after this by what flies it: a tap, a double-tap, a search pick, ToLaD#258.)
    this.backing = null;
    this.cardDue = null;
    const fo = this.fan.tess.fold;
    const from = { ...this.cam };
    // (The frame computed moves the fold to it, ToLaD#211: its state kept, the fold put back where the view stands.)
    const restore = fo?.keep();
    const frame = typeof aim === 'function' ? aim : () => aim;
    const to = frame();
    const toSnap = fo?.snapshot();
    restore?.();
    const fromSnap = fo?.snapshot();
    // A frame that leaves the fold as it is (home): computed again each step where the fold then stands, the flight
    // aiming at it as it moves. One that moves it (foldedFrame's, a level's): its point followed there (fold.ts follow).
    const same = (p: FoldState, q: FoldState) => p.a.every((x, i) => x === q.a[i]);
    const live = !!fo && !!toSnap && !!fromSnap && same(toSnap, fromSnap);
    // (The frame's x where the fold stands now, for the path's length.)
    const tx0 = fo && toSnap && !live ? fo.follow(to.cx, to.cy, toSnap) : to.cx;
    // (The pan as it stands at the flight's widest (ToLaD#293): the gaps the zoom opened between the two ends close as it
    // zooms out, so a trip measured where it starts zoomed out far past both ends, and the far end raced in as they closed.)
    let dx = Math.abs(tx0 - from.cx);
    if (fo && toSnap && fromSnap) {
      const back = fo.keep();
      for (let i = 0; i < 2; i++) {
        const p = flightPath(this.w / from.sx, this.w / to.sx, dx);
        const wTop = Math.max(...Array.from({ length: 33 }, (_, k) => p.at(k / 32)[0]));
        if (!(wTop > 1.01 * Math.max(this.w / from.sx, this.w / to.sx))) break;
        fo.setScale(this.w / wTop, this.w);
        dx = Math.min(dx, Math.abs(fo.follow(tx0, to.cy, fromSnap) - fo.follow(from.cx, from.cy, fromSnap)));
      }
      back();
    }
    const px = flightPath(this.w / from.sx, this.w / to.sx, dx);
    const py = flightPath(this.h / from.sy, this.h / to.ty, Math.abs(to.cy - from.cy));
    const dur = ms ?? flightMs(Math.max(px.S, py.S));
    const ease = flightEase(Math.max(px.S, py.S), ms == null ? dur : Infinity);
    const t0 = performance.now();
    let x0 = from.cx;
    let x1 = tx0;
    let at = to;
    this.anim = (now) => {
      const u = Math.min(1, Math.max(0, (now - t0) / dur));
      const e = ease(u);
      if (u >= 1) {
        // Landing: the frame computed where the fold now stands (as the flight has tracked it all the way).
        this.cam = { ...(fo ? frame() : to) };
        this.camera.settle();
        done?.();
        return false;
      }
      const [wx, kx] = px.at(e);
      const [wy, ky] = py.at(e);
      // (A live frame's zoom and height as it now stands, eased in.)
      const sx = (this.w / wx) * Math.pow(at.sx / to.sx, e);
      const sy = (this.h / wy) * Math.pow(at.ty / to.ty, e);
      this.cam = { sx, sy, ty: sy, cx: x0 + (x1 - x0) * kx, cy: from.cy + (at.cy - from.cy) * ky };
      this.camera.settle();
      if (fo && fromSnap && toSnap) {
        // The start and the frame where the fold now has them; the camera between, as far along as the path is.
        x0 = fo.follow(from.cx, from.cy, fromSnap);
        if (live) at = frame();
        x1 = live ? at.cx : fo.follow(to.cx, to.cy, toSnap);
        this.cam.cx = x0 + (x1 - x0) * kx;
      }
      return true;
    };
    this.request();
    return to;
  }

  /**
   * Where a search pick lands (ToLaD#157): the species' column centred, its tip (now for the living,
   * the last appearance for a fossil) at a fifth of the way down so its label stands above it, and
   * its own stretch (tip to split) filling the band above the card. Width and time are framed apart
   * (#138): the column about half the screen wide, within the width limit.
   */
  speciesCamera(b: FanBranch, card = this.carded === b): Camera {
    const h = this.homeCamera();
    // (Its tip where every frame stands "now", ToLaD#373, the band's foot as held there (topPx: a fossil's, "now" above it, ToLaD#279); its own split down where every frame's start
    // stands (forkPx): its whole life on screen. A few rounds, the zoom moving with it.)
    let [tipPx, s] = [this.labelBand().now, 0];
    for (let k = 0; k < 4; k++) {
      const band = Math.max(80, this.h - this.forkPx() - tipPx);
      const sy = Math.max(h.sy, band / Math.max(1e-300, b.splitY - b.tipY));
      // Within the time limit (MIN_YEARS on screen) about the tip, where it will sit.
      s = this.camera.timeCap(b.tipY, tipPx, sy, h.sy);
      const next = this.topPx((b.tipY - this.yNow) * s);
      if (next === tipPx || k === 3) break;
      tipPx = next;
    }
    const inTime = { cy: b.tipY + (this.h / 2 - tipPx) / s, sy: s, ty: s };
    // (Its card open on the tree on its side (ToLaD#496): framed in the room the card leaves above it, not the whole screen, the card's top hiding
    // the column's lower half else: about half that room across, centred in it.)
    const room = card && this.flip ? this.cardRoom() : this.w;
    const sx = Math.min(Math.max(h.sx, (0.5 * room) / Math.max(1e-300, b.width)), Math.max(h.sx, this.camera.sxCap(b.cx, b.tipY)));
    // Laid out (steady.ts): its column where the layout has it at that zoom (brackets.ts foldedFrame, ToLaD#211: the
    // layout stays there for the camera taking it, so it lands centred).
    const f = this.fan.tess.fold;
    const mid = (this.w - room) / 2 / sx;
    const cx = () => (f && f.left(b.index, b.tipY) !== null ? leftAt(b, b.tipY) + laneAt(b, b.tipY).w / 2 : b.cx) + mid;
    return foldedFrame(this.fan, this.w, () => ({ cx: cx(), sx, ...inTime }));
  }

  /**
   * A search pick or a tap landing on a species (ToLaD#266): fly to the species' column, then open its card at its tip,
   * as a tap there would. Without `card` (a double-tap stepping back to it, ToLaD#241): no card. The landing remembered (tapAt). With the card, the
   * column framed in the room it leaves (speciesCamera, ToLaD#496), as the species' landing is (landOf) till another species flight.
   */
  flyToSpecies(sp: SpeciesRec, card = true): void {
    const b = this.fan.branches.find((x) => x.sp === sp);
    if (!b) return;
    // The card open now closes for the flight (the column stays in view under it).
    this.selected = null;
    this.touch = null;
    this.onSelect(null);
    this.carded = card ? b : null;
    const to = this.flyTo(() => this.speciesCamera(b, card), undefined, () => {
      this.tapAt = { b, v: null, cam: { ...this.cam } };
      if (!card) {
        this.request();
        return;
      }
      const wy = b.tipY;
      this.cardDue = b;
      this.selected = sp;
        this.touch = { x: leftAt(b, wy) + laneAt(b, wy).w / 2, ageMa: sp.t1 };
      this.onSelect({ sp, ageMa: sp.t1, startMa: b.t0 });
      this.request();
    });
    // (A level's flight: a double-tap mid-way goes up from the species, ToLaD#271.)
    this.backing = { lv: { b }, cam: to };
  }

  /** Branch (column part) under a screen point, with a finger-sized slop. */
  hitBranch(px: number, py: number): FanBranch | null {
    const [wx, wy] = this.toWorld(px, py);
    const slop = 16 / this.cam.sx;
    const slopY = 16 / this.cam.sy;
    let best: FanBranch | null = null;
    let bd = Infinity;
    const yb = this.fan.trunkBottom.y;
    for (const b of this.fan.branches) {
      if (wy > yb + slopY || wy < b.tipY - slopY) continue;
      const yc = Math.min(yb, Math.max(b.tipY, wy));
      const left = leftAt(b, yc);
      const d = Math.max(0, left - wx, wx - left - laneAt(b, yc).w);
      if (d <= slop && d < bd) {
        bd = d;
        best = b;
      }
    }
    return best;
  }

  // ---- InputHandlers --------------------------------------------------------

  /** Fling velocity: pan (px/ms), width (z) and time (t) log-zoom (/ms), about (px, py). */
  private vel = { x: 0, y: 0, z: 0, t: 0, px: 0, py: 0 };

  gestureStart(): void {
    // (A level's flight goes on under a touch until it pans or pinches (ToLaD#301): a tap or double-tap mid-flight goes
    // on from where it lands, not from where the touch stopped it. A fling or any other flight stops.)
    if (!this.backing) this.anim = null;
    this.panned = 0;
    this.gesturing = true;
  }
  /** How far (px) the touch under way has panned (ToLaD#301): a level's flight stops once it is a pan (TOUCH_SLOP). */
  private panned = 0;
  /** A level's flight stops under a pan or pinch: the view is the user's. */
  private stopFlight(): void {
    this.anim = null;
    this.backing = null;
  }
  gestureEnd(): void {
    this.gesturing = false;
    this.request();
  }
  pan(dx: number, dy: number): void {
    if (this.gesturing && this.anim && this.backing) {
      // (A tap's jitter leaves the flight be; a pan takes the view.)
      if ((this.panned += Math.abs(dx) + Math.abs(dy)) < TOUCH_SLOP) return;
      this.stopFlight();
    }
    if (dx || dy) this.tapAt = null;
    this.camera.pan(dx, dy);
    this.request();
  }
  zoom(px: number, py: number, fx: number, ft: number): void {
    if (fx !== 1 || ft !== 1) {
      this.tapAt = null;
      if (this.backing) this.stopFlight();
    }
    this.zoomAbout(px, py, fx, ft);
    this.request();
  }
  fling(vx: number, vy: number, vz: number, px: number, py: number, vt = vz): void {
    this.vel = { x: vx, y: vy, z: vz, t: vt, px, py };
    let last = performance.now();
    this.anim = (now) => {
      const dt = Math.min(50, now - last);
      last = now;
      const v = this.vel;
      this.pan(v.x * dt, v.y * dt);
      if (v.z || v.t) this.zoomAbout(v.px, v.py, Math.exp(v.z * dt), Math.exp(v.t * dt));
      const d = Math.exp(-dt / 260);
      v.x *= d;
      v.y *= d;
      v.z *= d;
      v.t *= d;
      return Math.abs(v.x) + Math.abs(v.y) > 0.01 || Math.abs(v.z) + Math.abs(v.t) > 1e-5;
    };
    this.request();
  }
  /**
   * A double tap goes exactly one level up (ToLaD#472, #301, #376): from the level on screen, the one the chain of groups
   * shows (levelNow), to the level it sits in (upOne: the chain's parent; from a species, the group it is in), landing as
   * a tap on that level lands (goLevel). Never two levels, whatever came before: a tap that went several levels down, a
   * pan, a pinch, a search pick. A level's flight under way, from where it lands. `firstRan` (ToLaD#301): its first tap
   * already ran as a single tap (a level deeper, a "+x"), not a step the user meant: from where that tap found the view, so
   * that tap is undone too. Where one up would zoom in, the nearest level up that zooms out (upOut, ToLaD#416); at home, nothing. The card closes for the flight.
   */
  doubleTap(_x: number, _y: number, firstRan = false): void {
    const pre = firstRan && this.preTap && performance.now() - this.preTap.t < 4 * DOUBLE_TAP_MS ? this.preTap : null;
    const on = !pre && this.anim && this.backing;
    const cam = pre ? pre.cam : on ? this.backing!.cam : this.cam;
    const up = this.upOut(pre ? pre.lv : on ? this.backing!.lv : this.levelNow(true), cam);
    if (up) this.goLevel(up.lv, up.cam, false);
    // (Nowhere up: nothing, so the first tap's flight is put back.)
    else if (pre && (this.anim || this.offBy(pre.cam, this.cam) > 0.5)) this.goLevel(pre.lv, pre.cam, false);
  }
  /** Fly one level up from level `from`, the view at camera c (upOne), the card closing for the flight: the stack's "…"'s. Nowhere up, nothing, and false. */
  private goUp(from: Level, c: Camera): boolean {
    const step = this.upOut(from, c);
    if (step) this.goLevel(step.lv, step.cam, false);
    return !!step;
  }
  /** Where the last single tap found the view (ToLaD#301): its level (a flight's under way, where it lands) and frame, when, and its step if it moved the view. */
  private preTap: (Step & { t: number }) | null = null;

  /**
   * Whether flying from the view at camera c to frame a zooms out (ToLaD#416): it visibly moves (more than LEVEL_PX off),
   * neither axis tighter, and one wider, each by more than LEVEL_PX of the view's span there. A frame wider on one axis
   * and tighter on the other does not: the domestic cat's is wider than its genus', the genus' longer in time.
   */
  private zoomsOut(a: Camera, c: Camera): boolean {
    const [x, y] = this.spanChange(a, c);
    return x <= LEVEL_PX && y <= LEVEL_PX && (x < -LEVEL_PX || y < -LEVEL_PX) && this.offBy(a, c) > LEVEL_PX;
  }
  /** What frame a does to the view at camera c, in px of the screen: how much tighter on width and on time (negative: wider). */
  private spanChange(a: Camera, c: Camera): [number, number] {
    return [this.w * (a.sx / c.sx - 1), this.h * (a.sy / c.sy - 1)];
  }
  /**
   * One level up from level `from`, the view at camera c (ToLaD#472): the level `from` sits in (levelsAbove's first: the
   * chain of groups' parent, levelUp's; from a species, its group; from a group the chain does not name, the one it does),
   * where a tap on it lands (landOf). Never in (ToLaD#416): a landing tighter than the view on width or on time, by more
   * than LEVEL_PX of the screen, is nowhere up, and null; so is home's level (none above it) unless the view is off home
   * (by any amount, ToLaD#446) and home is not tighter (zoomsOut's), or wider on width whatever it does to time, home's last resort since ToLaD#416.
   */
  private upOne(from: Level, c: Camera): Step | null {
    const u = this.levelAbove(from);
    const lv: Level = { v: u ?? this.fan.root };
    const cam = this.landOf(lv);
    const [x, y] = this.spanChange(cam, c);
    // (Home's level: home, wherever the view is off it at all, as long as home is not tighter; a frame nearly home's (Theria's, 5 px off it
    // under `clades`, ToLaD#446) is a level all the same, and a double tap from it goes home. Home itself: nothing.)
    if (lv.v === this.fan.root) return this.zoomsOut(cam, c) || (x <= LEVEL_PX && y <= LEVEL_PX && (u || this.offBy(cam, c) > 0.5)) || (x < -LEVEL_PX && this.offBy(cam, c) > LEVEL_PX) ? { lv, cam } : null;
    return x <= LEVEL_PX && y <= LEVEL_PX ? { lv, cam } : null;
  }

  /**
   * Where a double tap (or the stack's "…") goes from level `from`, the view at camera c: one level up (upOne); where that
   * would zoom in, the nearest level up that zooms out (ToLaD#416, Ita: "double tap always zooms out to the nearest thing
   * that makes sense"). Only a view wider than every level above it but home's gets there: a search pick of the human,
   * framed on 8 billion at "now", wider than Homo's frame by 7,300x and than Primates' by 1.2x. Null at home's level.
   * From a species, the view at its landing (a tap's, a search pick's, its card open or not), its group whatever its landing does (ToLaD#481): the
   * species stands in it by the tree, and the walk took a wide one's double tap several levels up. A group's landing opens it where its thinnest part has
   * room (openCamera), so a species framed on its column at half the screen (speciesCamera) can be wider than its group's landing (the house mouse's, 4x
   * Murini's on width; the human's, 7,300x Homo's): that double tap zooms in on width, one level up all the same. A view off the species' landing (a pan,
   * a pinch) is never zoomed in on (ToLaD#416): the walk.
   */
  private upOut(from: Level, c: Camera): Step | null {
    const u = from.b ? this.levelAbove(from) : null;
    if (u && !this.upOne(from, c) && this.offBy(this.landOf(from), c) <= LEVEL_PX) return { lv: { v: u }, cam: this.landOf({ v: u }) };
    for (let at = from; ; ) {
      const step = this.upOne(at, c);
      if (step) return step;
      const u = this.levelAbove(at);
      if (!u) return null;
      at = { v: u };
    }
  }

  /**
   * The level one up from level `from` (ToLaD#472): the chain of groups' parent (chainOf of levelClade: a group the chain does not name, as "Vesper
   * bats & kin", stands at the one it does, Yangochiroptera, so up is the bats); from a species, the group it is in. Null at home's level.
   */
  levelAbove(from: Level): FanNode | null {
    if (from.b) return this.levelsAbove(from)[0] ?? null;
    const at = levelUp(this.fan, from.v, true);
    return at ? levelUp(this.fan, at) : null;
  }

  /** The levels level `from` sits in (levelUp's tree, ToLaD#258), nearest first, home's root last. */
  levelsAbove(from: Level): FanNode[] {
    const out: FanNode[] = [];
    for (let u = from.b ? speciesLevel(this.fan, from.b) : levelUp(this.fan, from.v); u; u = levelUp(this.fan, u)) out.push(u);
    return out;
  }

  /**
   * The level the view is at (ToLaD#258): the innermost level of the ladder over the lineage at the screen's centre
   * (its species, then each level it sits in, levelUp's, home's root last) whose landing (landOf: where a tap on it lands, ToLaD#472; on the
   * unturned tree its frame) the view is zoomed in at least as far as. Worked out again once the camera
   * has moved and is still (no flight, fling or gesture under way), at most every LEVEL_MS; the last one meanwhile.
   * `now`: worked out now whatever the view is doing (a tap's).
   */
  levelNow(now = false): Level {
    // (Where a level's flight landed, nothing moved since: that level. From the camera, a wide species' frame, as the
    // domestic dog's, can take in its clade's.)
    const at = this.landedHere() ? this.tapAt! : null;
    if (at) return at.v ? { v: at.v } : { b: at.b! };
    const k = this.lvAt;
    const c = this.cam;
    if (k && k.fan === this.fan && k.cam.cx === c.cx && k.cam.cy === c.cy && k.cam.sx === c.sx && k.cam.sy === c.sy) return k.lv;
    const t = performance.now();
    if (k && k.fan === this.fan && !now && (this.anim || this.gesturing || t - k.t < LEVEL_MS)) {
      if (!this.anim && !this.gesturing && !this.lvTimer) this.lvTimer = setTimeout(() => ((this.lvTimer = 0), this.request()), LEVEL_MS);
      return k.lv;
    }
    const lv = this.levelFrom(k && k.fan === this.fan ? k.lv : null);
    this.lvAt = { fan: this.fan, cam: { ...c }, lv, t };
    return lv;
  }
  /** The level the camera stands at, worked out from it: levelNow's, `was` the level the view was at, kept while the view is near its frame. */
  private levelFrom(was: Level | null): Level {
    const c = this.cam;
    const b = this.centreLine();
    const z = (f: Camera) => Math.log(c.sx / f.sx) + Math.log(c.sy / f.sy);
    const ladder: { lv: Level; at?: Camera }[] = [];
    // (Each level by where a tap on it lands (landOf, ToLaD#472): on the tree on its side deeper than its frame (openCamera, #468), so the view a
    // tap leaves is read as the level it landed on, a pan keeps it, and the level above lands wider: a double tap never holds.)
    // (Each landing worked out when first read, ToLaD#502: at home the outermost is the view's, and the levels inside it, each a layout at
    // another zoom, were 2 s of the amniotes' open.)
    const push = (lv: Level) => ladder.push({ lv });
    const cam = (i: number): Camera => (ladder[i].at ??= this.landOf(ladder[i].lv));
    if (b) push({ b });
    for (let u = b ? levelUp(this.fan, b.node, true) : null; u; u = levelUp(this.fan, u)) push({ v: u });
    if (ladder[ladder.length - 1]?.lv.v !== this.fan.root) push({ v: this.fan.root });
    // At a frame (within LEVEL_PX, as a tap passes them): the outermost there. Else from home in, while the view is
    // inside each (a wide species' frame, as the house cat's, can take in its group's, even home's).
    let on: { lv: Level } | undefined;
    for (let i = ladder.length - 1; i >= 0 && !on; i--) if (this.offBy(cam(i), c) <= LEVEL_PX) on = ladder[i];
    // (The level the view was at, while it is still near its frame: a pan of a third of the screen at the Hominins put
    // the centre on a gibbon's line, or the human's, and the level flipped to theirs, the names and pictures with it, ToLaD#311.)
    const near = (lv: Level) => {
      const f = this.landOf(lv);
      return this.offBy(f, c) <= this.w / 2 && Math.abs(z(f)) <= Math.log(LEVEL_KEEP);
    };
    // (At a level's landing (on), or near the level the view was at (near): that level, whatever its level above does (ToLaD#312: a pan
    // keeps the level). Where the level above lands tighter, as Hominini's does at Homo's (#289), a double tap goes on up (upOut, #476).)
    if (on) return on.lv;
    if (was && near(was)) return was;
    let lv: Level = { v: this.fan.root };
    let offLv = this.offBy(cam(ladder.length - 1), c);
    for (let i = ladder.length - 2; i >= 0; i--) {
      const zi = z(cam(i));
      if (zi < -Math.log(BACK_SLACK)) {
        // (A frame tighter than the next one in, Fit fossils: the great apes framed on "now", the hominins' wider on
        // their fossils. Passed over, not where the walk ends: else a pan off the Hominins' frame read the view as at
        // the Catarrhini, the pictures and names gone, ToLaD#311.)
        if (i > 0 && z(cam(i - 1)) >= zi) continue;
        break;
      }
      // (A level whose frame stands further off the view than the one it sits in is not where the view is, however
      // far in: a species', the human, its column filling the Hominins' and Homo's frames, else read as the level
      // there, ToLaD#302; a fossil genus' a pan away from the Hominins' frame, Paranthropus', ToLaD#311. A clade's only
      // while the view is within a screen of the one it sits in: far from every frame, the outer ones stand further
      // off the deeper they go.)
      const off = this.offBy(cam(i), c);
      if (ladder[i].lv.b && off > offLv + LEVEL_PX) break;
      lv = ladder[i].lv;
      offLv = off;
    }
    // (The walk reads no level whose level above lands tighter than the view (ToLaD#472): the view is not zoomed in as far as that one, so not
    // in this one either; out a level till the one above zooms out (upOne). The walk weighs width and time together: a view off every landing
    // read a level whose parent's landing is tighter on width, and a double tap went two levels up by the chain.)
    for (let u = this.levelAbove(lv); u && !this.upOne(lv, c); u = this.levelAbove(lv)) lv = { v: u };
    return lv;
  }
  private lvAt: { fan: Fan; cam: Camera; lv: Level; t: number } | null = null;

  /**
   * The chain of groups under the buttons (flip, ToLaD#452), kept with the view once a frame: the groups the level the view
   * is at stands in. On a free scroll the screen holds several, and the level's own rule says which: the lineage at the screen's
   * centre, and the innermost frame on its way up the view is zoomed in as far as. Under a finger or in a flight, where
   * levelNow holds the last one, the same rule at most every LEVEL_MS, what levelNow would say if the view stopped there, the
   * labels' level left alone. Text only when the group changes: every other frame a comparison.
   */
  private chainFrame(): void {
    const el = this.chainEl;
    if (!el) return;
    let lv: Level;
    if (this.gesturing || this.anim) {
      const t = performance.now();
      if (t - this.chainT < LEVEL_MS) return;
      this.chainT = t;
      const k = this.lvAt;
      lv = this.levelFrom(k && k.fan === this.fan ? k.lv : null);
    } else lv = this.levelNow();
    const v = levelClade(this.fan, lv);
    if (v === this.chainV && this.h === this.chainH) return;
    this.chainV = v;
    this.chainH = this.h;
    const write = (parts: string[]) => {
      const last = document.createElement('b');
      last.textContent = parts[parts.length - 1];
      el.replaceChildren(
        parts
          .slice(0, -1)
          .map((n) => `${n} › `)
          .join(''),
        last,
      );
    };
    write(
      chainFit(chainOf(this.fan, v), (parts) => {
        write(parts);
        return el.scrollWidth <= el.clientWidth;
      }),
    );
  }
  private chainT = 0;
  private chainV: FanNode | null = null;
  private chainH = 0;
  /** The page's type has come: the chain fitted again on the next frame. */
  fontsIn(): void {
    this.chainV = null;
    this.request();
  }
  private lvTimer: ReturnType<typeof setTimeout> | 0 = 0;
  /** A pinch or drag under way (InputHandlers' gestureStart to gestureEnd): the level is worked out once it ends. */
  private gesturing = false;

  /**
   * Where a highlight's clade lands on the tree on its side (HIGHLIGHT_STOPS, ToLaD#497), in place of openCamera, whose room (the hull of its strands
   * at every time, humans' ~8 billion at "now" in it) on the fossils' time window left the Hominins' screen empty: its fossil frame (cladeCamera's
   * across, where its fossils lived, fossilSpan, ToLaD#289) with its time window run on to its youngest fossil's end (Neanderthals', ~40 kya), no
   * older than the labels' line (LABELS_MA): its fossils spread across the screen from the fork, and the species stands in view among them, its
   * name and picture on the labels' line, its column running past the screen's edge. (Run on to "now", log time gave the last 40 kyr most of the
   * screen and the fossils a quarter of it, ToLaD#497's measures.) Null for any other clade.
   */
  private stopFrame(v: FanNode): Camera | null {
    if (!v.parent || !Object.values(HIGHLIGHT_STOPS).includes(latinOf(v.split))) return null;
    let top = this.fan.time.y(LABELS_MA);
    for (const b of v.strands) if (b.sp.extinct || !(b.pop.aliveAt(0) > 0)) top = Math.min(top, b.tipY);
    return this.runFrame(v.strands[0].index, v.strands[v.strands.length - 1].index, v.y, v, top, true, this.fan.tess.fold?.gaps === 'clades');
  }

  /**
   * A highlight's stop (HIGHLIGHT_STOPS, ToLaD#497, the one place a highlight's taps are tuned): a tap on its species, `to` (its name or picture; a
   * column: the species' own or a lineage of its, inside the clade), from a level outside its clade, lands at the clade's level (goLevel: as a tap on
   * the clade lands); at that level, on the species, its card open. True when it flew; false where the highlight has no say, the tap as any.
   */
  private stopAt(to: Level, col: boolean): boolean {
    for (const [sci, latin] of Object.entries(HIGHLIGHT_STOPS)) {
      const b = this.fan.branches.find((q) => q.sp.sci === sci);
      let u: FanNode | null = b ? b.node : null;
      while (u && latinOf(u.split) !== latin) u = u.parent;
      if (!b || !u || !(to.b === b || (col && to.v && to.v.strands.includes(b))) || !holds({ v: u }, to)) continue;
      const from = this.anim && this.backing ? this.backing.lv : this.levelNow(true);
      const stop: Level | null = !holds({ v: u }, from) ? { v: u } : from.v === u && to.b === b ? { b } : null;
      if (!stop) return false;
      this.goLevel(stop, this.landOf(stop));
      return true;
    }
    return false;
  }

  /**
   * A tap on a branch, a group's pill, picture, bracket or pinned row (ToLaD#258): one level deeper, to the next level
   * on the way from the level the view is at to what was tapped (`to`: a species, or a clade, an ancestral stretch's
   * lineage among them). From the level holding both, down: the first whose frame is more than LEVEL_PX off the view's
   * (so every tap visibly moves). Already at a species: false, for its card. A clade that holds the view's level (a
   * pinned group, an ancestor's bracket): out to it, unless a column's stretch (`col`: false, its card). `inward` (a
   * label's tap, ToLaD#446): never out, its own landing too passed over where it is wider than the view, or where it is
   * the level the view is at (a pan off its frame is no reason to go back: on in).
   */
  private tapInto(to: Level, col: boolean, inward = false): boolean {
    const on = this.anim && this.backing;
    const from = on ? this.backing!.lv : this.levelNow(true);
    const cur = on ? this.backing!.cam : this.cam;
    // What was tapped, then each level it sits in, the root last.
    const chain: Level[] = [to];
    for (let u = to.v ? levelUp(this.fan, to.v) : levelUp(this.fan, to.b.node, true); u; u = levelUp(this.fan, u)) chain.push({ v: u });
    const k = Math.max(0, chain.findIndex((a) => holds(a, from)));
    for (const lv of k ? chain.slice(0, k).reverse() : col ? [] : [to]) {
      const cam = this.landOf(lv);
      // (Deeper is never further out (ToLaD#352): a level framed wider than the view is passed over on the way in. A
      // signpost's pill (an unnamed clade named for its largest named one, as "Primates" for the primates, treeshrews and
      // colugos) frames that clade at its narrowest group's fit zoom, tighter than the Primates' own frame of two wide
      // groups: a tap on the humans' picture there flew out to the Primates, the bats and rodents beside them.)
      if ((k || inward) && this.outward(cam, cur)) continue;
      if (!k && inward && holds(from, lv)) continue;
      if (this.offBy(cam, cur) > LEVEL_PX) {
        this.goLevel(lv, cam);
        return true;
      }
    }
    // A group whose frame is the view's (a wide species', as the house cat's in the small cats; the level the view is
    // at, a label standing for all of it, as "Cats +49" at the cats' home, ToLaD#358): on, towards its widest species.
    if (to.v && !col) {
      const w = to.v.strands.reduce((p, q) => (q.width > p.width ? q : p));
      return this.tapInto({ b: w }, false);
    }
    // At it already: a species' pill or picture opens its card (a column, the card where it was tapped: false).
    if (to.b && !col) {
      this.flyToSpecies(to.b.sp);
      return true;
    }
    return !col;
  }

  /** Whether frame a is wider than the view at camera c, width and time weighed together, past BACK_SLACK: a flight there zooms out. */
  private outward(a: Camera, c: Camera): boolean {
    return Math.log(a.sx / c.sx) + Math.log(a.sy / c.sy) < -Math.log(BACK_SLACK);
  }

  /** Level lv's frame: a species' (speciesCamera) or a clade's (cladeCamera; the root's, home), the fold put back after. */
  private frameOf(lv: Level): Camera {
    const restore = this.fan.tess.fold?.keep();
    const cam = lv.b ? this.speciesCamera(lv.b) : lv.v.parent ? this.cladeCamera(lv.v) : this.homeCamera();
    restore?.();
    return cam;
  }

  /** How far (px) frame a's edges stand from the screen's, the view at camera c: the most of its four. */
  private offBy(a: Camera, c: Camera): number {
    const hw = this.w / 2;
    const hh = this.h / 2;
    const x = (wx: number) => (wx - c.cx) * c.sx + hw;
    const y = (wy: number) => (wy - c.cy) * c.sy + hh;
    return Math.max(Math.abs(x(a.cx - hw / a.sx)), Math.abs(x(a.cx + hw / a.sx) - this.w), Math.abs(y(a.cy - hh / a.sy)), Math.abs(y(a.cy + hh / a.sy) - this.h));
  }

  /**
   * Fly to level lv's frame `cam`, remembered as the step under way (backing), so a tap or double-tap mid-flight goes on
   * from there. Landing on a species, its card opens (ToLaD#266), unless `card` is false (a double-tap's).
   */
  /**
   * A tap on a cut item's label, strands f..l (ToLaD#359): into exactly the item it stands for, its frame (runFrame:
   * its territory filling the screen, from where its strands meet to "now"), where the cut one step finer shows its
   * labels; one species, its landing and card.
   *
   * An item that does not split at its own frame (one label there: as "Cats +50" at the cats' home, the house cat's
   * column taking the width; or the one the view already frames) goes to its next split, the zoom where the cut first
   * makes it two or more items (its active range's end, Been et al.), its pieces' labels (where each stands there)
   * centred on the screen: no padding, no side. Every tap goes one step finer, and every species is reached by taps on
   * names.
   */
  tapItem(f: number, l: number): void {
    const T = this.territories().t;
    const cur = this.anim && this.backing ? this.backing.cam : this.cam;
    const go = (cam: Camera, again: () => Camera, v: FanNode) => {
      this.selected = null;
      this.touch = null;
      this.onSelect(null);
      this.flyTo(again, undefined, () => (this.tapAt = { b: null, v, cam: { ...this.cam } }));
      this.backing = { lv: { v }, cam };
    };
    if (f === l) {
      const b = T.strands[f];
      this.goLevel({ b }, this.frameOf({ b }));
      return;
    }
    const v = this.meetOf(f, l);
    // (A whole clade has one frame, its own (cladeCamera), the one its fork name and its level land on: a second frame of its
    // strands' runSpan, a step wider under `clades`, made "already here" false at the first and a second tap moved, ToLaD#446.)
    const whole = v.strands[0].index === f && v.strands[v.strands.length - 1].index === l;
    const frame = () => (whole ? this.cladeCamera(v) : this.runFrame(f, l, v.y, v));
    const keep = this.fan.tess.fold?.keep();
    const cam = frame();
    if (this.offBy(cam, cur) > LEVEL_PX && this.labelsCover(cam, f, l)) {
      keep?.();
      go(cam, frame, v);
      return;
    }
    // (Its next split (its active range's end): the least rung of the cut's ladder (LADDER) past its frame's zoom where
    // the cut makes it two or more items, each rung tried a cut of the item alone (piecesAt: its own nodes and a path
    // down to them, never the tree). The cut only splits items as the zoom grows, so it is a search on a bracket, a
    // rung known whole (a) and one known split (b). Each rung found whole says where it surely splits: a territory on
    // screen only widens with the zoom (a daughter whose territory is w world wide holds the label by zoom PIC_ROOM / w),
    // and the item splits once a sister riding with it fits or two of its head's daughters do. That rung tried, then the
    // one under it: two cuts where the guess is tight; a gallop up and a bisection back where it is not.)
    const kMax = Math.floor(Math.log2(cam.sx) * LADDER) + 64 * LADDER;
    let [a, b, dk, g, tight] = [kMax - 64 * LADDER, kMax + 1, 1, Infinity, false];
    const splits = (k: number): boolean => {
      const P = this.piecesAt(f, l, v, Math.pow(2, k / LADDER));
      if (P.length !== 1) return P.length > 1;
      const it = P[0];
      const at = (q: number) => {
        const t = T.terr.get(q);
        return t && t[1] > t[0] ? PIC_ROOM / (t[1] - t[0]) : Infinity;
      };
      const kids = it.head >= 0 ? Array.from(T.kids[it.head], at).sort((p, q) => p - q) : [];
      g = Math.ceil(Math.log2(Math.min(kids[1] ?? Infinity, ...it.parts.filter((q) => q !== it.head).map(at))) * LADDER);
      return false;
    };
    while (b - a > 1) {
      let m: number;
      if (tight) m = b - 1;
      else if (g > a && g < b) m = g;
      else if (b > kMax) [m, dk] = [Math.min(kMax, a + dk), dk * 2];
      else m = (a + b) >> 1;
      if (splits(m)) [b, tight] = [m, m === g && !tight];
      else [a, tight] = [m, false];
    }
    if (b > kMax) {
      // (No zoom splits it (a fossil too short-lived for a label of its own beside its sister): the species that never
      // gets one, its least populous (its name is its most populous's), landed on.)
      keep?.();
      let nb = f;
      for (let i = f; i <= l; i++) if (groupAlive({ b: T.strands[i] }) < groupAlive({ b: T.strands[nb] })) nb = i;
      const sp = T.strands[nb];
      this.goLevel({ b: sp }, this.frameOf({ b: sp }));
      return;
    }
    // (Its pieces there framed: a label of several branches shows where its territory's part on screen holds it, a label
    // of one branch only at its own place, on its branch (cutLabels, ToLaD#373). So the screen's span L..L + W shows a
    // piece for L in [x0 + d - W, x1 - d], its territory, or, one branch at world x p, in [p + d / 2 - W, p - d / 2]. The
    // most pieces (then species) some L shows, at the middle of the L's that show them all: where the void between them
    // is wider than the screen, as much of the item a step finer as one screen holds. One rung past the split: at the
    // split itself a piece just holds its label, and the landing's cut can lose it. The L its pieces' territories alone
    // give stands, moved only as far as those labels need.)
    const zs = Math.pow(2, (b + 1) / LADDER);
    const W = (this.w - LABEL_AXIS_X) / zs;
    const d = PIC_ROOM / zs;
    const at = this.labelsFrame(f, l, v, zs, 0);
    const c = this.labelsAt(at, true, this.runSpan(f, l, [0, 0]));
    const Q = c.items.filter((q) => q.l >= f && q.f <= l);
    const most = (lo: (q: CutItem) => number, hi: (q: CutItem) => number): [number, number] => {
      let [from, to, best, n] = [0, 0, 0, 0];
      for (const p of Q) {
        const L1 = hi(p);
        const S = Q.filter((q) => hi(q) >= L1 && lo(q) <= L1);
        const m = S.reduce((s, q) => s + q.l - q.f + 1, 0);
        if (S.length > best || (S.length === best && m > n)) {
          [best, n] = [S.length, m];
          [from, to] = [Math.max(...S.map(lo)), Math.min(...S.map(hi))];
        }
      }
      return [from, to];
    };
    const own = (q: CutItem): number | null => {
      const pic = c.pics[c.items.indexOf(q)];
      return pic.held ? null : at.cx + (pic.x - this.w / 2) / zs;
    };
    const [t0, t1] = most((q) => q.x0 + d - W, (q) => q.x1 - d);
    const [p0, p1] = most(
      (q) => {
        const x = own(q);
        return x === null ? q.x0 + d - W : x + d / 2 - W;
      },
      (q) => {
        const x = own(q);
        return x === null ? q.x1 - d : x - d / 2;
      },
    );
    const mid = Math.min(Math.max((t0 + t1) / 2, p0), p1) + W / 2;
    const again = () => this.labelsFrame(f, l, v, zs, mid);
    const ecam = again();
    keep?.();
    go(ecam, again, v);
  }

  /**
   * The labels camera `cam` would show (cutLabels; `whole`: the whole cut, not only the screen's, or with `win` only
   * what meets world x win[0]..win[1]), measured as its
   * landing draws them: the fold at its zoom and on its rows' grid (foldTo; the territories over rows are the
   * grid's), the fold's grid and the view put back after, its zoom left at cam's.
   */
  private labelsAt(cam: Camera, whole = false, win?: [number, number]): CutLabels {
    const [keep, pics] = [this.cam, this.picSpots];
    const fold = this.fan.tess.fold;
    const grid = fold?.gridH;
    this.cam = cam;
    if (fold) this.foldTo(fold);
    const c = this.cutLabels(this.territories(), this.labelBand().row, whole, win);
    if (fold && grid !== undefined) fold.setGrid(grid);
    [this.cam, this.picSpots] = [keep, pics];
    return c;
  }

  /** The cut items strands f..l make at zoom `z` (the whole cut, not only the screen's; the fold left at z), left to right. */
  private piecesAt(f: number, l: number, v: FanNode, z: number): CutItem[] {
    const cam = this.labelsFrame(f, l, v, z, 0);
    // (The cut over the item's own territory only (its pieces' are inside it): what the whole cut makes of it, at the
    // cost of its own nodes and a path down to them, Territories.cut.)
    return this.labelsAt(cam, true, this.runSpan(f, l, [0, 0])).all.filter((it) => it.l >= f && it.f <= l);
  }

  /** Strands f..l at width zoom `z`, world x `mid` at the middle of the labels' width (LABEL_AXIS_X to the edge), from where they meet in clade v to "now". */
  private labelsFrame(f: number, l: number, v: FanNode, z: number, mid: number): Camera {
    this.fan.tess.fold?.setScale(z, this.w);
    const [a, b] = this.runSpan(f, l, [0, 0]);
    // (Its band in time as at the middle of its territory, wherever `mid` puts it: the labels' rows, and so their
    // territories and the cut, are the same at every mid, so its pieces measured at one are its landing's at another.)
    const cam = this.withBand({ ...this.camera.frame(a, b, v.y, true), sx: z, cx: (a + b) / 2 - LABEL_AXIS_X / 2 / z });
    return { ...cam, cx: mid - LABEL_AXIS_X / 2 / z };
  }

  /** Whether camera `cam` shows strands f..l split, two labels or more, every strand under one (the cut there, on screen; the fold at cam's zoom). */
  private labelsCover(cam: Camera, f: number, l: number): boolean {
    let [n, species] = [0, 0];
    const c = this.labelsAt(cam);
    c.items.forEach((it, i) => {
      // (Whole on screen, right of the axis: a label sliding off the edge is no label of this frame.)
      const x = c.pics[i].x;
      if (it.f >= f && it.l <= l && x - PIC_ROOM / 2 >= LABEL_AXIS_X - 1e-6 && x + PIC_ROOM / 2 <= this.w + 1e-6) {
        n++;
        species += it.l - it.f + 1;
      }
    });
    return n > 1 && species === l - f + 1;
  }

  private goLevel(lv: Level, cam: Camera, card = true): void {
    // (A species' flight is the step under way, where it lands (flyToSpecies: with its card or not, ToLaD#496).)
    if (lv.b) return this.flyToSpecies(lv.b.sp, card);
    // (A clade's flight lands where a tap lands on it, on the tree on its side openCamera: that, the step under way, ToLaD#468.)
    cam = this.flyLevel(null, lv.v);
    this.backing = { lv, cam };
  }

  /** Fly to where clade v opens (openCamera, ToLaD#465), a level as any: a double tap comes back, the landing is where a second tap goes on from. */
  private goOpen(v: FanNode): void {
    this.selected = null;
    this.touch = null;
    this.onSelect(null);
    // (A tap where it would land already (a second tap on it, or one on a part that splits where its group did), or out of where the view is: on, to where each part has a label, ToLaD#500; its
    // thin parts are under its title alone till then. So a tap always moves, and in.)
    const restore = this.fan.tess.fold?.keep();
    const first = this.stopFrame(v) ? null : this.openCamera(v);
    const deep = !!first && (this.offBy(first, this.cam) <= LEVEL_PX || first.sx < this.cam.sx);
    restore?.();
    const past = this.cam.sx;
    const cam = this.flyTo(() => this.stopFrame(v) ?? this.openCamera(v, deep, past), undefined, () => (this.tapAt = { b: null, v, cam: { ...this.cam } }));
    this.backing = { lv: { v }, cam };
  }

  /** The level's flight under way (ToLaD#258): where it lands, so a tap or double-tap mid-flight goes on from there (a search pick's too). */
  private backing: Step | null = null;

  /** The lineage at the screen's centre (ToLaD#233): the pinned groups' and levelNow's. */
  private centreLine(): FanBranch | null {
    return this.lineAt((LABEL_AXIS_X + this.w) / 2, this.h / 2);
  }

  /**
   * Whether a single tap here waits out the double-tap window (engine/input.ts, ToLaD#241): a double-tap anywhere is
   * one level out (ToLaD#258), so every tap that flies or opens a card waits (a double-tap's first tap does nothing);
   * a tap on nothing (closing the card) never.
   */
  tapWaits(x: number, y: number): boolean {
    return this.tapKind(x, y) !== null;
  }

  /** What a tap at (x, y) does: flies somewhere, opens a card, or neither (as tap() decides it). */
  private tapKind(x: number, y: number): 'fly' | 'card' | null {
    if (this.brackets?.moreHit(x, y) || this.brackets?.pinHit(x, y) || this.plusAt(x, y) || this.pillAt(x, y) || this.picAt(x, y) || this.brackets?.hit(x, y)) return 'fly';
    return this.eventLabelAt(x, y) || this.hitBranch(x, y) ? 'card' : null;
  }

  /** The "+x" badge under (x, y) (ToLaD#197): its own part of the pill (the name before it is the group's, a level deeper). */
  private plusAt(x: number, y: number) {
    return this.plusHits.find(({ badge: q }) => x >= q[0] - 8 && x <= q[2] + 8 && y >= q[1] - 4 && y <= q[3] + 4);
  }

  /** The species' or family's name pill nearest (x, y) within a finger's slack (ToLaD#230, #212), the one under it first. */
  private pillAt(x: number, y: number): { b?: FanBranch; v?: FanNode; run?: Run } | null {
    let pill: { b?: FanBranch; v?: FanNode; run?: Run } | null = null;
    let pd = Infinity;
    for (const h of [...this.nameHits, ...this.famHits]) {
      const dx = Math.max(h.box[0] - x, x - h.box[2], 0);
      const dy = Math.max(h.box[1] - y, y - h.box[3], 0);
      if (dx <= 6 && dy <= 6 && dx + dy < pd) [pill, pd] = [h, dx + dy];
    }
    return pill;
  }

  /** The species' (or family pill's) picture under (x, y) (ToLaD#193). */
  private picAt(x: number, y: number) {
    return this.thumbHits.find(([px, py, r]) => (x - px) ** 2 + (y - py) ** 2 <= (r + 3) ** 2);
  }

  /** The span of strand b at world y: its own column above its split, the parent column below ([left, width]). */
  private spanAt(b: FanBranch, wy: number): [number, number] {
    const y = Math.min(this.fan.trunkBottom.y, Math.max(b.tipY, wy));
    if (y < b.splitY) return [leftAt(b, y), laneAt(b, y).w];
    const v = segAt(b, y).node;
    return [nodeLeftAt(v, y), v.width];
  }

  /** The event label under (x, y). */
  private eventLabelAt(x: number, y: number) {
    return this.eventLabels.find(({ box }) => x >= box[0] - 4 && x <= box[2] + 4 && y >= box[1] - 4 && y <= box[3] + 4);
  }

  tap(x: number, y: number): void {
    // Where this tap finds the view (a flight's under way, where it lands): a double-tap whose first tap this was goes
    // up from here (ToLaD#301).
    const start: Step = this.anim && this.backing ? { ...this.backing } : { lv: this.levelNow(true), cam: { ...this.cam } };
    this.preTap = { ...start, t: performance.now() };
    // The stack's "…": one level up (ToLaD#288), as a double tap goes (upOne, ToLaD#472).
    if (this.brackets?.moreHit(x, y)) this.goUp(start.lv, start.cam);
    else this.tapHere(x, y);
  }

  /** What a single tap at (x, y) does. */
  private tapHere(x: number, y: number): void {
    // One level deeper (ToLaD#258), towards what was tapped: a pinned group (ToLaD#233), a species' or group's pill
    // (ToLaD#230, #212) or picture (ToLaD#193), a clade's bracket.
    const pinned = this.brackets?.pinHit(x, y);
    // A "+x" (ToLaD#262): the smallest frame holding the groups whose names it stands for.
    const plus = pinned ? null : this.plusAt(x, y);
    if (plus) {
      // (Into what it counts: a name on a piece of its item takes that piece's species out of its "+x" (labelsAt, every species counted once), so a
      // chip counting fewer than its item's others stands for those alone, their run (ToLaD#279: with every fossil a "+1" on an item of six strands
      // went into all six, a step finer, its one species still unnamed). One: its landing, its card.)
      const ix = plus.bs.map((b) => b.index);
      const run: Run | undefined = plus.run && ix.length && ix.length < plus.run[1] - plus.run[0] ? [Math.min(...ix), Math.max(...ix)] : plus.run;
      if (run) this.tapItem(...run);
      else this.flyToGroup(plus.bs);
      return;
    }
    const pill = pinned ? null : this.pillAt(x, y);
    const pic = pinned || pill ? null : this.picAt(x, y);
    // A cut item's label (ToLaD#359): into the item it stands for.
    const run = pill?.run ?? pic?.[5];
    if (run) {
      this.tapItem(...run);
      return;
    }
    const brk = pinned || pill || pic ? null : this.brackets?.hit(x, y);
    // A name at its fork (ToLaD#390): that clade's own frame, its fork over the scale bar, not a level on the way to it;
    // framed already, it stays. (A flight that moves nothing is no step, tap().) A clade its own frame does not show
    // split (as the solenodons, their branches a sliver of their territory) goes where a tap on its picture goes, its
    // next split (tapItem), and stays there too, the same frame computed again; unless its fork is not on that frame,
    // which the name is for: then its own. At its own frame already (within LEVEL_PX, as a tap passes a level), it stays
    // there: the next split is where its picture goes, a step finer (ToLaD#446).
    if (brk && forkNames()) {
      const v = brk.v;
      const [f, l] = [v.strands[0].index, v.strands[v.strands.length - 1].index];
      const fold = this.fan.tess.fold;
      const keep = fold?.keep();
      const cam = v.parent ? this.cladeCamera(v) : this.homeCamera();
      const shown = this.offBy(cam, this.anim && this.backing ? this.backing.cam : this.cam) <= LEVEL_PX || this.labelsCover(cam, f, l);
      keep?.();
      if (!shown) {
        this.tapItem(f, l);
        const at = this.backing!.cam;
        fold?.setScale(at.sx, this.w);
        const x = (nodeLeftAt(v, v.y) + v.width / 2 - at.cx) * at.sx + this.w / 2;
        keep?.();
        if (x >= LABEL_AXIS_X && x <= this.w) return;
      }
      this.goLevel({ v }, cam);
      return;
    }
    const to: Level | null = pinned ? { v: pinned.v } : pill?.v ? { v: pill.v } : pill?.b ? { b: pill.b } : pic ? (pic[4] ? { v: pic[4] } : { b: pic[3] }) : brk ? { v: brk.v } : null;
    if (to) {
      // (A highlight's species, ToLaD#497: its clade first.)
      if (to.b && this.stopAt(to, false)) return;
      const label = !!(pill || pic);
      // (A group's name on the tree on its side, ToLaD#465: where it opens, its parts named, openCamera; there, at that opening already
      // or out of where the view is, its deep opening, ToLaD#500. An ancestor's title over a lineage's view (Murinae's over the herb field
      // mouse's) opens deeper than the view already, where the view's own level would not move: its own rule, as it was.)
      if (to.v && label && this.flip && gapLabelsOn()) {
        this.goOpen(to.v);
        return;
      }
      // (A label always goes one level deeper, never out (ToLaD#258, #446): one naming a group the view's level sits in, wider
      // than the view (the one label holding the screen, as "Carnivores" at the dog-like carnivores with every fossil), is a
      // tap on the view's level; and one on the view's level goes on in from there, a pan off its frame no step back to it.)
      const on = this.anim && this.backing ? this.backing : null;
      const at = label && to.v ? (on ? on.lv : this.levelNow(true)) : null;
      const into = at && at.v !== to.v && holds(to, at) ? at : to;
      // (A group label, ToLaD#417: its group's own frame, as a fork name's, ToLaD#390.)
      // (Its frame already the view's (within LEVEL_PX, as a tap passes a level: Theria's 5 px off home's under `clades`), the one
      // label holding the screen, ToLaD#440, #446: on, a level deeper, as any tap. Its frame wider than the view: on in, too.)
      const cur = on ? on.cam : this.cam;
      const f = labelMode() === 'groups' && label && !(at && holds(into, at)) ? this.frameOf(into) : null;
      if (f && this.offBy(f, cur) > LEVEL_PX && !this.outward(f, cur)) this.goLevel(into, f);
      else this.tapInto(into, false, label);
      return;
    }
    // An event's label: opens its event, the touch at the middle of its window on the column.
    const lab = this.eventLabelAt(x, y);
    const ev = lab && colEventsY(this.fan, lab.b).find((s) => s.k === lab.k);
    if (lab && ev) {
      const ageMa = Math.sqrt(Math.max(1, ev.ago0) * Math.max(1, ev.ago1)) / 1e6;
      const wy = this.fan.time.y(ageMa);
      this.selected = lab.b.sp;
        this.touch = { x: leftAt(lab.b, wy) + laneAt(lab.b, wy).w / 2, ageMa };
      this.onSelect({ sp: lab.b.sp, ageMa, startMa: lab.b.t0, event: ev });
      this.request();
      return;
    }
    const b = this.hitBranch(x, y);
    // A column (ToLaD#258): one level deeper towards its species, or below its split towards the lineage there; at it, its card.
    if (b) {
      const wy = Math.min(this.fan.trunkBottom.y, this.toWorld(x, y)[1]);
      const into: Level = wy >= b.splitY ? { v: segAt(b, wy).node } : { b };
      if (this.stopAt(into, true) || this.tapInto(into, true)) return;
    }
    this.selected = b ? b.sp : null;
    // The time touched, kept within the strand (from its tip down to the bottom of the world).
    const wy = Math.min(this.fan.trunkBottom.y, this.toWorld(x, y)[1]);
    const ageMa = b ? Math.max(b.sp.t1, this.fan.time.ageAt(wy)) : undefined;
    this.touch = b && ageMa !== undefined ? { x: this.toWorld(x, y)[0], ageMa } : null;
    // Below its split: the parent column, the lineage there (unless an individual was hit).
    const lineage = b && ageMa !== undefined && wy >= b.splitY ? lineageAt(b, this.fan, ageMa) : undefined;
    // Inside a curated event's window on its own column (or within a finger's reach of it): the card explains it.
    let event: EventSpan | undefined;
    if (b && ageMa !== undefined && !lineage) {
      const r = EVENT_REACH_PX / this.cam.sy;
      const a0 = this.fan.time.ageAt(Math.max(b.tipY, wy - r)) * 1e6;
      const a1 = this.fan.time.ageAt(Math.min(this.fan.trunkBottom.y, wy + r)) * 1e6;
      event = eventAt(colEventsY(this.fan, b), ageMa * 1e6, Math.min(a0, a1), Math.max(a0, a1)) ?? undefined;
    }
    this.onSelect(b ? { sp: b.sp, ageMa, startMa: b.t0, lineage, event } : null);
    this.request();
  }

  // ---- drawing ----------------------------------------------------------------

  /** The next frame, drawn whole (draw). However many ask before it, one frame. */
  request(): void {
    this.whole = true;
    this.frame();
  }
  /**
   * The next frame for a picture that loaded or is fading in (ToLaD#502): only the 2D layer drawn again (repaint), where nothing
   * else asked for a frame and the last one left nothing to do; else that frame draws it, whole.
   */
  private requestPics(): void {
    this.frame();
  }
  private frame(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame((t) => {
      this.raf = 0;
      if (this.anim && !this.anim(t)) this.anim = null;
      if (this.whole || !this.repaint()) this.draw();
      if (this.anim) this.request();
    });
  }
  /** Whether the next frame is drawn whole: something other than a picture asked for it (request), or none was drawn yet. */
  private whole = true;

  /** A flat rectangle under everything else (the GPU layer, or the 2D canvas without it). */
  under(x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number], a = 1): void {
    if (this.gl) {
      this.gl.under.push(x0, y0, x1, y1, rgb[0], rgb[1], rgb[2], a);
      return;
    }
    this.ctx.fillStyle = `rgba(${Math.round(rgb[0] * 255)},${Math.round(rgb[1] * 255)},${Math.round(rgb[2] * 255)},${a})`;
    this.ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }

  /**
   * The last frame's 2D layer drawn again, its pictures as they are now (ToLaD#502): the tree under it (the GPU layer, its canvas
   * left as it stands), the fold, and the labels' places are that frame's, for a picture's loading moves none of them. The same
   * 2D calls draw() makes. False, nothing drawn, unless that frame was at rest, whole and at this camera: draw() then.
   */
  private repaint(): boolean {
    const c = this.cam;
    const L = this.stillCam;
    if (!this.gl || this.contextLost || !this.cutLast || this.anim || this.gesturing || this.settling || this.foldMoving || pathFrame.inexact > 0) return false;
    if (L[0] !== c.cx || L[1] !== c.cy || L[2] !== c.sx || L[3] !== c.sy || L[4] !== this.w || L[5] !== this.h) return false;
    this.clear2D();
    this.drawTimeAxis(false);
    this.drawOver();
    this.drawTop(this.cutLast, this.brLast);
    return true;
  }
  /** The 2D layer cleared, its transform set. */
  private clear2D(): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.gl) ctx.clearRect(0, 0, this.stageW, this.h);
    else {
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, this.stageW, this.h);
    }
  }
  /** Over the tree, under the labels. */
  private drawOver(): void {
    this.drawStemFade();
    this.drawGutter();
    this.drawTouch();
  }
  /** The labels and all over them. */
  private drawTop(cut: CutLabels, br: Brackets | null): void {
    this.drawLabels(cut, br);
    br?.drawPins(this.ctx, FAMILY_INK, INK3, BG);
    this.drawWidthScale();
    if (this.debug) this.drawDebug();
    this.drawTrunkLabel();
    this.drawTimeAxis(true);
    drawWorldOver(this);
  }

  draw(): void {
    const t0 = (this.frameT0 = performance.now());
    this.whole = false;
    // (The columns' paths made again a few a frame while the view moves, all at once at rest: ToLaD#313. Once it holds
    // still, the paths drawn that were chosen for another view are made again for this one, a share of each frame,
    // ToLaD#591.)
    const moving = this.gesturing || !!this.anim;
    const c = this.cam;
    const L = this.stillCam;
    const held = !moving && L[0] === c.cx && L[1] === c.cy && L[2] === c.sx && L[3] === c.sy && L[4] === this.w && L[5] === this.h;
    this.applyFold();
    // (Still: the camera as last frame's and the fold at rest, its frames on its fine grid.)
    const still = held && !this.foldMoving;
    pathFrame.start(moving, still);
    this.chainFrame();
    this.gl?.begin();
    this.clear2D();
    drawWorldUnder(this);
    this.drawTimeAxis(false);
    // (The mammal level, lod.ts: a closed clade of hairline strands drawn as its one branch, its columns inside it not drawn.)
    const lod = this.lodNow();
    const sf = this.fan.tess.fold;
    if (sf instanceof Steady) sf.setMerged(lod ? lod.merged : NO_MERGED, (_, m) => lod!.mTop[m], lod?.mIdx);
    this.drawStem(lod);
    {
      this.drawStrands(lod);
      this.drawCorners(lod);
    }
    this.drawHeld();
    this.drawOver();
    const tl = performance.now();
    // (The labels on the same frame as the tree, the first one too: the cut decides them each frame, ToLaD#333.)
    const { br, cut } = this.labelsNow();
    this.brLast = br;
    this.unmarkKinds();
    this.drawTop(cut, br);
    this.labelAllMs.push(performance.now() - tl);
    if (this.labelAllMs.length > 600) this.labelAllMs.shift();
    if (this.gl) {
      this.gl.laneW = this.w;
      this.gl.end(this.stageW, this.h, this.dpr);
    }
    this.trimModels();
    this.settleNext(moving, still);
    this.frameMs.push(performance.now() - t0);
    if (this.frameMs.length > 600) this.frameMs.shift();
    if (this.frameMs.length <= 2) stamp(this.frameMs.length === 1 ? 'first' : 'second');
  }

  /** When this frame's draw began (performance.now(); a choice over frames takes a share of it, tipLabels). */
  private frameT0 = 0;
  /** The camera of the last frame drawn (draw: whether the view holds still), and w, h. */
  private readonly stillCam = [NaN, NaN, NaN, NaN, NaN, NaN];
  /** Whether frames are asked for while paths drawn are still chosen for another view (ColumnPath's settle), and one was asked for by a frame that did not hold still. */
  settling = false;
  private settleAsked = false;
  /**
   * After a frame (ToLaD#591): while a path it drew is still chosen for another view, another frame. One that held still
   * made some of them again (its share of the frame, pathFrame.settleWork), so each such frame gets nearer, and the next
   * holds still too unless the view moves. One that did not hold still asks for one frame, the first still one; never
   * two in a row, so a view that moves by a hair every frame asks for none past it.
   */
  private settleNext(moving: boolean, still: boolean): void {
    const c = this.cam;
    const L = this.stillCam;
    L[0] = c.cx;
    L[1] = c.cy;
    L[2] = c.sx;
    L[3] = c.sy;
    L[4] = this.w;
    L[5] = this.h;
    this.settling = !moving && pathFrame.inexact > 0 && (still ? pathFrame.settled > 0 : !this.settleAsked);
    this.settleAsked = this.settling && !still;
    // (A fossils' choice under way at rest (tipLabels): each frame takes it further, the next one asked for till it is done.)
    // (Only while this frame drew them: a view whose labels no longer read the fossils owes nothing.)
    if (!this.tipDrawn) this.tipOwed = false;
    this.tipDrawn = false;
    if (!moving && this.tipOwed && tipHeld()) this.settling = true;
    if (this.settling) this.request();
  }

  /**
   * The labels' spots and the brackets' stack this frame (ToLaD#333): from the cut, every frame. No carry, no pass at
   * rest, no hysteresis: what shows and where is a function of the camera alone.
   */
  private labelsNow(): { br: Brackets | null; cut: CutLabels } {
    const t0 = performance.now();
    const T = this.territories();
    if (this.brackets) this.brackets.spanOf = (v) => T.spanOf(v);
    const br = this.layoutBrackets();
    const row = this.heldRow();
    const cut = (this.cutLast = labelMode() !== 'groups' ? this.cutLabels(T, row) : gapLabelsOn() ? this.gapLabels(T, row) : this.groupLabels(T, row));
    // (What stands over the tree on the page is occupied space, ToLaD#608: the labels meeting it give way.)
    const over = this.overlayBoxes();
    giveWay(cut, over);
    this.rowLast = row;
    // (The names at their forks clear of the labels and the axis's labels as last drawn; its origin note reaches past the gutter.)
    const onGaps = this.flip && gapNamesOn();
    if (br && !onGaps && this.flip && forkQuiet()) br.noForks();
    else if (onGaps || (br && forkNames())) {
      const covers = [...[...cut.spots, ...cut.names].filter((s) => s.fit > 0.3).map((s) => s.box), ...cut.pics.map(picBox), ...this.axisBoxes, ...over];
      if (onGaps) this.gapNames().place(this.cam, this.w, this.h, covers, this.gapLast);
      else br!.placeForks(covers, forkLeaders() ? this.forkLinesNow() : null);
    }
    // The estimate kinds' names in their stretches (ToLaD#615), clear of the labels, the pictures, the axis's labels and the names on the gaps.
    this.kindLast.length = 0;
    const sf = this.fan.tess.fold;
    if (this.flip && estLook() === 'marked' && estOnTree() && sf instanceof Steady) {
      const ks = kindStrands(this.fan);
      if (ks.length) {
        const covers = [...[...cut.spots, ...cut.names].filter((s) => s.fit > 0.3).map((s) => s.box), ...cut.pics.map(picBox), ...this.axisBoxes, ...over];
        if (onGaps) for (const m of this.gapLast) covers.push(m.box);
        placeKindNames(ks, sf, this.cam, this.w, this.h, (k) => this.kindWidth(k), covers, this.kindLast);
      }
    }
    this.labelMs.push(performance.now() - t0);
    if (this.labelMs.length > 600) this.labelMs.shift();
    return { br, cut };
  }
  /**
   * What stands over the tree, fixed on the page (ToLaD#608), in the view's px [x0, y0, x1, y1]: the foot's parts, the width scale bar and the card, key or
   * sources under it, each its own box (not the foot's scrim between them). A card carries the scale bar up over the tree; on the tree on its side the foot is
   * otherwise under the canvas and nothing here meets a label. Occupied space, as the buttons are (labelTop): the labels keep clear of it (giveWay).
   */
  overlayBoxes(): number[][] {
    const foot = this.scaleEl?.parentElement;
    const c = this.canvas.getBoundingClientRect?.();
    if (!foot || !c || !(c.width > 0)) return [];
    const out: number[][] = [];
    for (const el of Array.from(foot.children)) {
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) continue;
      const [x0, y0, x1, y1] = [r.left - c.left, r.top - c.top, r.right - c.left, r.bottom - c.top];
      if (!this.flip) {
        out.push([x0, y0, x1, y1]);
        continue;
      }
      // (Turned, flip.ts: the phone's y is the view's x, its x from the right the view's y.)
      const [a, b] = toView(x0, y0, c.width);
      const [p, q] = toView(x1, y1, c.width);
      out.push([Math.min(a, p), Math.min(b, q), Math.max(a, p), Math.max(b, q)]);
    }
    return out;
  }
  /** This frame's names on the gaps and in the branches (ToLaD#455). */
  readonly gapLast: WrittenName[] = [];
  /** This frame's estimate kinds' names in their stretches (ToLaD#615). */
  readonly kindLast: KindName[] = [];
  private gapN: { fan: Fan; fold: unknown; g: GapNames } | null = null;
  private gapNames(): GapNames {
    const f = this.fan.tess.fold as Steady;
    const P = this.gapN;
    if (P && P.fan === this.fan && P.fold === f) return P.g;
    const measure = (spec: string, text: string) => {
      this.ctx.font = font(spec);
      return this.ctx.measureText(text).width;
    };
    const g = new GapNames(this.fan, f, (v) => (v.parent ? (latinOf(v.split) ? groupName(this.fan, v) : '') : this.fan.clade.common), (b) => levelText(b) || b.sp.sci, measure);
    this.gapN = { fan: this.fan, fold: f, g };
    return g;
  }
  /** This fan's territories at this screen width (ToLaD#333; the fold is always the steady one, withFold). */
  private terr: { fan: Fan; fold: unknown; w: number; t: CutTerritories } | null = null;
  private territories(): CutTerritories {
    const f = this.fan.tess.fold as Steady;
    const P = this.terr;
    if (P && P.fan === this.fan && P.fold === f && P.w === this.w) return P.t;
    const t = new CutTerritories(this.fan, f, this.w);
    this.terr = { fan: this.fan, fold: f, w: this.w, t };
    return t;
  }
  /** The last labels from the cut (tests read it). */
  cutLast: CutLabels | null = null;
  /** ...and the brackets drawn with them. */
  private brLast: Brackets | null = null;
  /** ...and the row it held the pictures on (screen y, labelBand; tests read it). */
  rowLast = 0;
  /** The labels over the whole tree at this camera, nothing culled for the screen (ToLaD#358's invariants, tests). */
  wholeLabels(): CutLabels {
    const f = this.fan.tess.fold;
    if (f) this.foldTo(f);
    return this.cutLabels(this.territories(), -Infinity, true);
  }

  /** The level the group labels are of this frame (ToLaD#417; tests read it): what holds all the strands on screen. */

  /**
   * The groups the tree is cut into at width zoom sx (ToLaD#440, Ita: "zooming changes the levels but moving around the
   * graphs shouldnt"): a cover of the whole tree from the root, one fork at a time (labelParts), each
   * group's window its whole branch at its youngest row, world x times sx (slide.ts coverLadder): a function of sx alone,
   * not of where the view stands, nor how high, and a zoom in only ever splits. Kept for the last sx, so a pan costs nothing.
   */
  coverAt(T: CutTerritories, sx: number): CoverGroup[] {
    const had = this.coverLast;
    if (had && had.T === T && had.sx === sx) return had.list;
    let L = this.ladder;
    if (!L || L.T !== T) {
      const { index, first, last } = T.t;
      const span: [number, number] = [0, 0];
      const of = (lv: Level): CoverGroup => {
        const k = lv.b ? ~lv.b.index : index.get(lv.v)!;
        const wy = T.branchOf(k, span);
        return { lv, k, f: k < 0 ? ~k : first[k], l: k < 0 ? ~k : last[k], wy, a: span[0], b: span[1] };
      };
      const parts = new Map<FanNode, CoverGroup[]>();
      const root = of({ v: this.fan.root });
      L = this.ladder = {
        T,
        at: coverLadder(
          root,
          root.b - root.a,
          (g, s) => [g.a * s, g.b * s],
          (g) => {
            if (!g.lv.v) return [];
            let gs = parts.get(g.lv.v);
            if (!gs) parts.set(g.lv.v, (gs = labelParts(g.lv.v, this.fan).map(of).sort((p, q) => p.f - q.f)));
            return gs;
          },
          (p, q) => T.aliveOf(p.k) - T.aliveOf(q.k) || p.l - p.f - (q.l - q.f) || q.f - p.f,
          GROUP_D,
        ),
      };
    }
    const { list, at } = L.at(sx);
    this.coverLast = { T, sx, at, list };
    return list;
  }
  /** The last cut (tests read it): at its zoom sx, the cut of the ladder's step `at`. */
  coverLast: { T: CutTerritories; sx: number; at: number; list: CoverGroup[] } | null = null;
  private ladder: { T: CutTerritories; at: (sx: number) => { list: CoverGroup[]; at: number } } | null = null;

  /**
   * The cover on the tree on its side (ToLaD#458, gaplabels.ts): the groups and species labelled at zoom sx, where each one's name goes and whether it has a picture, from the zoom alone.
   * Kept for the last sx, so a pan costs nothing.
   */
  gapCoverAt(T: CutTerritories, sx: number, win?: readonly [number, number], pad = 0): GapMember[] {
    const L = this.gapLadderOf(T);
    // (`win`, world x: only the members whose band on the column meets it, a slack wider (laneSlack), and what they read, labelindex.ts. Kept for the
    // last zoom and window, `pad` wider each side: a cover over a window holds any window inside it (who meets the inner one is in, with its neighbours),
    // so a pan inside it costs nothing, as the whole cover's did.)
    const had = win ? this.gapWinLast : this.gapCoverLast;
    if (had && had.T === T && had.sx === sx && (!win || (had.win![0] <= win[0] && had.win![1] >= win[1]))) return had.list;
    if (win && pad) win = [win[0] - pad, win[1] + pad];
    const at = win && ([win[0] - L.slack, win[1] + L.slack] as const);
    let list = this.coverOf(L, sx, at || undefined);
    // (The pictures the window's first and last shown ones slide against, gapLabels: one step wider.)
    const wider = at && slideWindow(list.filter((m) => m.pic), at[0], at[1], (PIC_D / 2 + GROUP_D - PIC_D + 1) / sx + 3 * L.slack);
    if (wider) list = this.coverOf(L, sx, wider);
    if (win) this.gapWinLast = { T, sx, win: [win[0], win[1]], list };
    else this.gapCoverLast = { T, sx, list };
    return list;
  }
  /** The cover's ladder, once a layout and screen width (gapCoverAt). */
  private gapLadderOf(T: CutTerritories): GapLadder {
    let L = this.gapLadder;
    const same = (g: GapMember, p: GapMember) => p.on === g.on;
    if (!L || L.T !== T) {
      const f = this.fan.tess.fold as Steady;
      const { C, R } = f.rooms();
      const yCol = this.fan.time.y(LABELS_MA);
      // (The column names the tree's lineages there. A fossil placed by name (no tree data, drawn on its genus, SpeciesRec.placed) is named at its own tip, as one gone by then
      // (tipOrder, tipGroupsOf), wherever its date ends: its lane is a hair (its rooms by life ~1e-4 px at home), and a part with no room holds its group's opening back, gapOpens.
      // ToLaD#279: the subfossil sloth lemurs (to ~500 years ago) and an undated Proconsul (the pipeline's end-Pleistocene, merge.py LAD_PLEISTOCENE) held Primates and all
      // under it shut to 86,562x, their titles over every ape's band at every zoom.)
      const own = ownLanes({ C, R }, (k) => f.strands[k].tipY <= yCol && !f.strands[k].sp.placed);
      const there = (b: FanBranch) => own[b.index];
      const gaps = columnGaps({ C, R }, (k) => own[k]);
      const { index, first, last } = T.t;
      const span: [number, number] = [0, 0];
      const memo = new Map<FanNode | FanBranch, GapMember>();
      const of = (lv: Level): GapMember => {
        const key = lv.b ?? lv.v!;
        let m = memo.get(key);
        if (!m) {
          const k = lv.b ? ~lv.b.index : index.get(lv.v)!;
          const wy = T.branchOf(k, span);
          // (Its band: the room of its strands still there on the column, end to end.)
          let [on, lo, hi] = [-1, Infinity, -Infinity];
          for (const b of lv.b ? [lv.b] : lv.v.strands) {
            if (!there(b)) continue;
            const c = C[b.index];
            const r = R[b.index];
            if (on < 0 || c - r / 2 < lo) on = b.index;
            lo = Math.min(lo, c - r / 2);
            hi = Math.max(hi, c + r / 2);
          }
          memo.set(key, (m = { lv, k, f: k < 0 ? ~k : first[k], l: k < 0 ? ~k : last[k], wy, a: span[0], b: span[1], on, species: !!lv.b, top: on < 0 ? 0 : lo, at: on < 0 ? 0 : (lo + hi) / 2, band: on < 0 ? 0 : hi - lo, gap: on < 0 ? 0 : gaps[on] }));
        }
        return m;
      };
      const kids = new Map<GapMember, GapMember[]>();
      const parts = (g: GapMember) => {
        if (!g.lv.v) return [];
        let gs = kids.get(g);
        if (!gs) kids.set(g, (gs = labelParts(g.lv.v, this.fan).map(of).sort((p, q) => p.f - q.f)));
        return gs;
      };
      const root = of({ v: this.fan.root });
      const room = (g: GapMember) => (g.on < 0 ? 0 : Math.max(g.gap, g.band));
      // (The highlights' lineages, HIGHLIGHT_STOPS: a band holding one is its own label's before a title's, gapHands' `dear`.)
      const lineage = new Set<FanNode | FanBranch>();
      for (const b of this.fan.branches)
        if (HIGHLIGHT_STOPS[b.sp.sci]) {
          lineage.add(b);
          for (let u: FanNode | null = b.node; u; u = u.parent) lineage.add(u);
        }
      const dear = (g: GapMember) => lineage.has(g.lv.b ?? g.lv.v!);
      // (An order's band goes to a highlight's label before its own name (`dear`: Primates' to Human's, ToLaD#500), and then its name waits for its gap: so for its group's
      // opening, an order on a highlight's lineage has only its gap for its name. Its group's title stands over it till that gap holds it, and the order is named at every zoom, by
      // its own title or its group's, whichever side of its group's fork it falls (ToLaD#279: with every fossil Primates fell second in Euarchonta's, 0.4 px of gap at home, and
      // had no name there; with the default data it falls first, under Euarchonta's title, as before).)
      // (Its widest part's, as gapHands' host: the first of a tie.)
      const yields = (g: GapMember) => {
        if (!g.lv.v || !ORDER_TAXA.has(taxonKey(g.lv.v.split.taxon ?? ''))) return false;
        let [host, w] = [null as GapMember | null, 0];
        for (const p of parts(g)) if ((p.on < 0 ? 0 : p.band) > w) [host, w] = [p, p.band];
        return !!host && dear(host);
      };
      const opens = gapOpens(root, parts, (g) => (yields(g) ? (g.on < 0 ? 0 : g.gap) : room(g)), CLADE_PX);
      const guests = new Map<GapMember, Guest<GapMember>>();
      const hands = gapHands(root, parts, opens, (g) => (g.on < 0 ? 0 : g.gap), (g) => (g.on < 0 ? 0 : g.band), room, CLADE_PX, GROUP_D - PIC_D, guests, same, dear);
      const tips = tipOrder(own, R);
      L = this.gapLadder = { T, root, parts, opens, hands, guests, tips, own, C, R, slack: laneSlack(own, C, R), tipIx: new TipIndex(tips, C, R) };
    }
    return L;
  }
  /** Clade v's band on the column (world x, as its member's in the cover), null for none: its own lanes' hull. */
  private bandOf(T: CutTerritories, v: FanNode): [number, number] | null {
    const { own, C, R } = this.gapLadderOf(T);
    let [lo, hi] = [Infinity, -Infinity];
    for (const b of v.strands) {
      if (!own[b.index]) continue;
      lo = Math.min(lo, C[b.index] - R[b.index] / 2);
      hi = Math.max(hi, C[b.index] + R[b.index] / 2);
    }
    return lo <= hi ? [lo, hi] : null;
  }
  /** The cover at zoom sx (gapCoverAt), the whole of it or the members whose band meets world x `win`. */
  private coverOf(L: GapLadder, sx: number, win?: readonly [number, number]): GapMember[] {
    const same = (g: GapMember, p: GapMember) => p.on === g.on;
    // (A title over its parts' labels, ToLaD#483: the cut below the titles, each title before its parts; a gap a title's is no one else's, a band handed down holds no name of its owner's.)
    // (A window, labelindex.ts: the branches whose band meets it and where something can show at this zoom.)
    const shows = win && this.gapShowsOf(L);
    const pics = this.gapPicsOf(L);
    const [tiers, picd]: [Tier[], number[]] = [[], []];
    const list = gapCut(L.root, L.parts, L.opens, L.hands, same, sx, L.guests, shows ? (g) => bandMeets(g, win[0], win[1]) && sx >= shows.get(g)! : undefined)
      .filter(({ g }) => g.on >= 0)
      .sort((p, q) => p.g.on - q.g.on || +q.heads - +p.heads)
      .filter(({ g, heads, taken }) => {
        // (A group below the titles has not its name in its gap, by the cut: its band, or none. A title in its gap once that holds it, till then in its widest part's band, a guest, ToLaD#500.
        // A name in its band may take the free gap above it too (ToLaD#279, tier): its own, no title's: not one its group's title's (`taken`), which that title takes once it fits there,
        // so a name in it would go on the way in.)
        const gap = taken ? 0 : g.gap;
        const t = tier({ species: g.species, top: g.top, at: g.at, band: heads ? 0 : g.band, gap: heads || g.lv.b ? gap : 0, free: heads ? 0 : gap }, sx, CLADE_PX, SPECIES_PX);
        const pic = heads ? 0 : picAt(pics.get(g), sx, PIC_D, PIC_S);
        // (A window keeps no member with nothing to show: no name, no picture, no title over parts.)
        if (win && !heads && !t && !pic) return false;
        tiers.push(t);
        picd.push(pic);
        return true;
      });
    const out = list.map(({ g, heads, taken }, i): GapMember => ({ ...g, heads, gap: taken ? 0 : g.gap, tier: tiers[i], pic: picd[i] }));
    // (A title its gap cannot hold yet, a guest: in the band of its widest part, or of that one's widest part once it has handed its band down too, and so on, ToLaD#500; while that band holds
    // both names, side by side, a hair between; else that part's own label stands and the title waits for its gap.)
    const at = new Map(list.map(({ g }, i) => [g, out[i]]));
    // (A host off the window, labelindex.ts: a member of the cut, not handed down; only its band is read, and one object a host, as the whole cover's.)
    const hostOf = (h: GapMember) => {
      let m = at.get(h);
      if (!m && win && h.on >= 0) at.set(h, (m = { ...h, heads: false }));
      return m;
    };
    const both = 2 * CLADE_PX + GROUP_D - PIC_D;
    out.forEach((m, i) => {
      const guest = L.guests.get(list[i].g);
      if (!m.heads || m.tier === 'title' || !guest || sx >= guest.until) return;
      let h: GapMember | undefined = guest.host;
      while (h && (L.hands.get(h) ?? Infinity) <= sx) h = L.guests.get(h)?.host;
      const host = h && hostOf(h);
      if (host && host.band * sx >= both) Object.assign(m, { tier: 'title', host });
    });
    // (One guest a band, ToLaD#500: the outermost of its chain still standing; the inner ones have no name there, a tap going one level deeper to each: of a band's guests, the widest.)
    const guested = new Map<GapMember, GapMember>();
    for (const m of out) {
      const o = m.host && guested.get(m.host);
      if (m.host && (!o || m.l - m.f > o.l - o.f)) guested.set(m.host, m);
    }
    for (const m of out) if (m.host && guested.get(m.host) !== m) Object.assign(m, { tier: null, host: undefined });
    // (No name twice side by side, ToLaD#500: groupName names a group for its best-known species, so a group and a part of it can read the same. A name reading as a title over it that it stands
    // beside (a guest of the same band, or that band's own label; under a title in its gap, its first strand that title's; or its band's top two slots or less from that title's) is shown once, as the outermost group's; a tap on it goes to that group.)
    const text = (m: GapMember) => (m.lv.b ? levelText(m.lv.b) : groupName(this.fan, m.lv.v!));
    const titles = out.filter((m) => m.heads && m.tier === 'title').sort((p, q) => q.l - q.f - (p.l - p.f) || p.f - q.f);
    const named = [...titles, ...out.filter((m) => m.tier && !m.heads)];
    // (Of the titles, only those over its run can be over it: theirs, labelindex.ts runsOver, not all the cover's; all of them as before, the index off.)
    const over = labelIndexOn() ? runsOver(titles, named) : null;
    for (const m of named) {
      if (!m.tier) continue;
      const t = text(m);
      const beside = (o: GapMember) => (o.host ? m.host === o.host || m === o.host : m.f === o.f) || Math.abs((m.host ?? m).top - (o.host ?? o).top) * sx <= 2 * (CLADE_PX + GROUP_D - PIC_D);
      if ((over ? over.get(m)! : titles).some((o) => o !== m && o.tier && o.f <= m.f && o.l >= m.l && o.l - o.f > m.l - m.f && beside(o) && text(o) === t)) Object.assign(m, { tier: null, host: undefined });
    }
    return out;
  }

  /**
   * Every member's pictures as zoom ranges (ToLaD#464, gaplabels.ts picRanges), once a cover ladder: each member of any cover with a strand on the column a candidate, from the zoom its parent hands its band down at
   * to its own (gapHands, ToLaD#483: a title has no picture, its parts have theirs). Priority: the wider band on the column, then the more individuals alive now, then the first: the band is the branch's room by life as the eye sees it there, so the biggest branch in
   * sight has its face first and a thin one never takes it from a fat neighbour. Rooms: a picture and a hair to the next, as GROUP_D for a full one.
   */
  private gapPicsOf(L: { T: CutTerritories; root: GapMember; parts: (g: GapMember) => GapMember[]; hands: Map<GapMember, number> }): Map<GapMember, PicRange> {
    if (this.gapPicsLast?.L === L) return this.gapPicsLast.ranges;
    const ms: GapMember[] = [];
    const cands: (PicCand & { m: GapMember; alive: number })[] = [];
    const stack: [GapMember, number][] = [[L.root, 0]];
    while (stack.length) {
      const [g, enter] = stack.pop()!;
      const ps = L.parts(g);
      const exit = ps.length ? (L.hands.get(g) ?? Infinity) : Infinity;
      if (g.on >= 0 && enter < exit) cands.push({ m: g, at: g.at, enter, exit, alive: L.T.aliveOf(g.k) });
      for (const p of ps) stack.push([p, exit]);
    }
    cands.sort((p, q) => q.m.band - p.m.band || q.alive - p.alive || p.m.on - q.m.on);
    for (const c of cands) ms.push(c.m);
    const hair = GROUP_D - PIC_D;
    const rs = picRanges(cands, GROUP_D, PIC_S + hair);
    const ranges = new Map(ms.map((m, i) => [m, rs[i]]));
    this.gapPicsLast = { L, ranges };
    return ranges;
  }
  private gapPicsLast: { L: object; ranges: Map<GapMember, PicRange> } | null = null;
  /**
   * The least zoom anything in each member's branch can show at (labelindex.ts, a window's cover skips a branch below it): a name needs its band and gap SPECIES_PX across at least, a guest title
   * its host's band more, a picture its range's start (gapPicsOf). Once a ladder.
   */
  private gapShowsOf(L: GapLadder): Map<GapMember, number> {
    if (this.gapShowsLast?.L === L) return this.gapShowsLast.z;
    const pics = this.gapPicsOf(L);
    const order: GapMember[] = [];
    for (const stack = [L.root]; stack.length; ) {
      const g = stack.pop()!;
      order.push(g);
      for (const p of L.parts(g)) stack.push(p);
    }
    const z = new Map<GapMember, number>();
    for (let i = order.length - 1; i >= 0; i--) {
      const g = order[i];
      let s = Math.min(g.on >= 0 ? SPECIES_PX / (g.band + g.gap) : Infinity, pics.get(g)?.small ?? Infinity);
      for (const p of L.parts(g)) s = Math.min(s, z.get(p)!);
      z.set(g, s);
    }
    this.gapShowsLast = { L, z };
    return z;
  }
  private gapShowsLast: { L: GapLadder; z: Map<GapMember, number> } | null = null;
  private gapCoverLast: { T: CutTerritories; sx: number; win?: [number, number]; list: GapMember[] } | null = null;
  private gapWinLast: { T: CutTerritories; sx: number; win: [number, number]; list: GapMember[] } | null = null;
  private gapLadder: GapLadder | null = null;

  /** A text's width in a font, once a text. */
  private titleWidths = new Map<string, number>();
  private titleWidth(spec: string, text: string): number {
    const key = `${spec}|${text}`;
    let tw = this.titleWidths.get(key);
    if (tw === undefined) {
      this.ctx.font = font(spec);
      this.titleWidths.set(key, (tw = this.ctx.measureText(text).width));
    }
    return tw;
  }

  /**
   * This frame's labels by one rule (ToLaD#458, gaplabels.ts): a name in the gap above its branch, else in its own band, no line on its branches (ToLaD#482); a picture for anyone
   * the zoom gives one (ToLaD#464, picRanges), full or small, on its band's centre on the column, wider than its band or not, a species' name then its pill where that stands in its own room (its gap
   * and its band), else by its tier. All on the 100 kya column (labelBand), held on screen as labels are (flipPicY), but no older than where the member's branch begins: past that it leaves with its
   * branch, a sticky header stopping at its section's end (Ita: "they should[n't] go left past the beginning of their branchs"). Across, a title stands at its branch's top and leaves with it; a
   * picture slides inside its band's part on screen, never into a neighbour's picture; anything in a band stays inside that band. `names` holds the text alone, `spots` the pills, `pics` the pictures.
   */
  private gapLabels(T: CutTerritories, row: number): CutLabels {
    const out: CutLabels = { spots: [], groups: new Map(), pics: [], items: [], all: [], names: [] };
    // (Where each label stands in the world at this zoom, ToLaD#279: on 100 kya (LABELS_MA), as at rest where the screen holds none, gone off the screen or not, a name
    // a picture meets there given way as below. The fossils at their tips are judged against that (tipLabels): which fossils show is the zoom's, a pan only moves them,
    // as in dynamic map labelling (Been, Daiches & Yap 2006); the screen's holds decide where they are drawn, not whether.)
    const world: { key: string; pic: boolean; box: number[] }[] = [];
    const was = (key: string, pic: boolean, b: readonly number[], dv: number) => world.push({ key, pic, box: [b[0], b[1] + dv, b[2], b[3] + dv] });
    const gone: CutLabels = { spots: [], groups: new Map(), pics: [], items: [], all: [], names: [] };
    this.picSpots = out.pics;
    const X = (x: number) => this.toScreen(x, 0)[0];
    const Y = (y: number) => this.toScreen(0, y)[1];
    const { sx } = this.cam;
    const { cap } = this.labelBand();
    const half = LABEL_PILL / 2;
    const hold = row + PIC_ROOM - PIC_D / 2;
    const col = Y(this.fan.time.y(LABELS_MA));
    const hair = GROUP_D - PIC_D;
    // (The screen's members only, labelindex.ts: the screen and WIN_PX each side, world x.)
    const win = labelIndexOn() ? ([this.toWorld(-WIN_PX, 0)[0], this.toWorld(this.w + WIN_PX, 0)[0]] as const) : undefined;
    const list = this.gapCoverAt(T, sx, win, this.w / 2 / sx);
    const L = this.gapLadder!;
    const tips = win ? L.tipIx.within(win[0], win[1]) : L.tips;
    // (Guest titles, ToLaD#500: in their host's band, one at most (gapCoverAt), at the top of that band's part on screen, then the host's own labels, a hair between; gapCoverAt gave it a band
    // holding both.)
    const guestAt = new Map<GapMember, number>();
    const ceded = new Map<GapMember, number>();
    const guests = new Map<GapMember, GapMember[]>();
    for (const g of list) if (g.host) guests.set(g.host, [...(guests.get(g.host) ?? []), g]);
    for (const [h, gs] of guests) {
      gs.sort((p, q) => q.l - q.f - (p.l - p.f) || p.f - q.f);
      const step = CLADE_PX + hair;
      const x0 = Math.min(Math.max(X(h.top), 0), X(h.top + h.band) - (gs.length + 1) * step + hair);
      gs.forEach((g, i) => guestAt.set(g, x0 + i * step + CLADE_PX / 2));
      ceded.set(h, x0 + gs.length * step);
    }
    // (Where each picture may slide across, screen x: inside its band's part on screen, clear of the next pictures' centres by both their rooms, as far as picRanges keeps them apart; one wider than
    // its band stands on its centre. So a hold at the screen's edge never pushes one into another.)
    const shown = list.filter((g) => g.pic);
    const own: string[] = [];
    const slide = new Map<GapMember, [number, number]>();
    shown.forEach((g, i) => {
      const [d, c] = [g.pic!, X(g.at)];
      let [lo, hi] = [c, c];
      if (g.band * sx > d) {
        [lo, hi] = [Math.max(X(g.at - g.band / 2), ceded.get(g) ?? -Infinity) + d / 2, X(g.at + g.band / 2) - d / 2];
        const [p, q] = [shown[i - 1], shown[i + 1]];
        if (p) lo = Math.max(lo, X(p.at) + (p.pic! + d) / 2 + hair);
        if (q) hi = Math.min(hi, X(q.at) - (q.pic! + d) / 2 - hair);
      }
      slide.set(g, [Math.min(lo, c), Math.max(hi, c)]);
    });
    for (const g of list) {
      if (!g.tier && !g.pic) continue;
      // (Its own room across, its gap and its band, nobody else's: all its labels stand in it but a picture, on its centre. Off screen: nothing to do.)
      const cede = ceded.get(g) ?? -Infinity;
      const [ra, rb] = [Math.max(X(g.top - g.gap), cede), X(g.top + g.band)];
      const c = X(g.at);
      if (Math.max(rb, c + PIC_D / 2) < -CLADE_PX || Math.min(ra, c - PIC_D / 2) > this.w + CLADE_PX) continue;
      const { lv } = g;
      const key = `g${g.k}`;
      const name = lv.b ? levelText(lv.b) : groupName(this.fan, lv.v);
      const face = lv.b ?? groupFace(lv.v) ?? lv.v.strands[0];
      // (Its row: held as everyone's, but its pictures' slot no older than its branch's start, the fork it splits from its sister at.)
      const start = Y(lv.b ? lv.b.splitY : lv.v.yBot);
      const at = start > col ? Math.min(hold, Math.max(col, start - PIC_D / 2)) : Math.max(hold, Math.min(col, start + PIC_D / 2));
      // (Gone off the screen's edge with its branch: the names stand younger still. In the world, on 100 kya still: `dv` takes it there.)
      const off = at + PIC_D / 2 < 0;
      const to = off ? gone : out;
      const dv = col - at;
      const y1 = at - PIC_D / 2 - LABEL_UNDER;
      const s: LabelSpot = { key, id: key, place: 'tip', text: name, rank: [0, 0, g.k], x: 0, y1, box: [0, 0, 0, 0], fit: 1, plus: 0, pic: face };
      if (lv.b) s.b = lv.b;
      else Object.assign(s, { v: lv.v, fam: lv.v });
      // (In its band's part on screen; narrower than the label: on its centre.)
      const [a, b] = [Math.max(X(g.at - g.band / 2), cede), X(g.at + g.band / 2)];
      const inBand = (need: number) => (b - a < 2 * need ? (a + b) / 2 : Math.max(a + need, Math.min(b - need, Math.max(need, Math.min(this.w - need, (a + b) / 2)))));
      const seen = b >= 0 && a <= this.w;
      const d = g.pic ?? 0;
      const [lo, hi] = slide.get(g) ?? [0, 0];
      const picX = d ? Math.max(lo, Math.min(hi, Math.max(d / 2, Math.min(this.w - d / 2, c)))) : 0;
      if (d && picX + d / 2 >= 0 && picX - d / 2 <= this.w) {
        const p = { x: picX, y: at - PIC_D / 2 + d / 2, i: out.pics.length, lv, face, held: true };
        const q = d === PIC_D ? p : { ...p, d };
        to.pics.push(q);
        was(key, true, picBox(q), dv);
        if (!off) own.push(key);
      }
      if (d && lv.b && lo - half >= ra && hi + half <= rb) {
        // (A species' name a pill, on its picture, where the pill stands in its own room wherever the picture slides.)
        if (!seen) continue;
        s.x = picX;
        s.text = this.pillText(name, cap - 2 * LABEL_PAD);
        s.box = [picX - half, y1 - this.nameWidth(s.text) - 2 * LABEL_PAD, picX + half, y1];
        to.spots.push(s);
        was(key, false, s.box, dv);
        continue;
      }
      if (!g.tier) continue;
      // (Text: a group's, or a species' in the gap, the size of a title; a species' in its band its own. In the band, on the picture's line, along time from it.)
      const small = g.tier === 'in' && !!lv.b;
      const textPx = small ? SPECIES_PX : CLADE_PX;
      let x = guestAt.get(g) ?? X(g.top) - titleLift(g.gap * sx) - CLADE_PX / 2;
      // (A title a screen away, its band on screen and holding it: in its band, as "a name in its gap, else in its band" says; a wide first lane keeps its name after a tap. Not one over its parts'
      // labels, ToLaD#483: that band is theirs.)
      if (g.host) {
        // (A guest, in its host's band: there, or nowhere.)
        if (x < -CLADE_PX || x > this.w + CLADE_PX) continue;
      } else if (g.tier !== 'title' || (!g.heads && (x < -CLADE_PX || x > this.w + CLADE_PX) && b - a >= textPx)) {
        if (!seen) continue;
        // (Its band too thin for its name: it takes the free gap above it too (ToLaD#279, tier), only what it needs, its foot at its band's end.)
        if (g.tier === 'in' && b - a < textPx) x = Math.max(Math.max(X(g.top - g.gap), cede) + textPx / 2, b - textPx / 2);
        else x = d ? Math.max(a + textPx / 2, Math.min(b - textPx / 2, picX)) : inBand(textPx / 2);
      } else if (x < -CLADE_PX || x > this.w + CLADE_PX) continue;
      s.x = x;
      s.plain = small ? SPECIES_FONT : CLADE_FONT;
      s.text = small || this.titleWidth(s.plain, name) <= cap ? name : this.pillText(name, cap);
      s.box = [x - textPx / 2, y1 - LABEL_PAD - this.titleWidth(s.plain, s.text), x + textPx / 2, y1];
      to.names.push(s);
      was(key, false, s.box, dv);
    }
    // (No picture just goes, ToLaD#469 (Ita: "pics shouldnt dispapper from the left! just stop at the fork"): one stopped at its branch's start keeps its slot as it leaves with its branch, through
    // the names held on the row, and a name it meets there gives way while they meet, so that a picture never meets a name (#464). Its place is the zoom's (picRanges), the name's what is left.)
    const meets = (s: LabelSpot) => out.pics.some((p, i) => own[i] !== s.key && boxesMeet(picBox(p), s.box));
    out.names = out.names.filter((s) => !meets(s));
    out.spots = out.spots.filter((s) => !meets(s));
    const worldPics = world.filter((q) => q.pic);
    this.tipLabels(out, tips, world.filter((q) => q.pic || !worldPics.some((p) => p.key !== q.key && boxesMeet(p.box, q.box))).map((q) => q.box));
    return out;
  }

  /**
   * The fossils at their own tip (ToLaD#279, #497; gaplabels.ts tipOrder): a strand the labels' column cannot name (gone by then, or a hair inside a wider lane there) is named where its
   * line ends, the way the upright tree names a tip: its picture (or its stub) on its tip as the column's are on the column, no older than its branch's start; its name from there toward
   * "now" as the column's names stand, or, where that has no room, in its own branch up to its picture (full, else small: the name before the picture's size), as a species' name stands
   * in its band (point labelling's fixed candidate positions, the first free, greedy by priority). Across, its room is its band, or, where the band is narrower than a name, wherever the
   * name still covers its line (Ita, ToLaD#279: "the text can go on the branch even if the branch is too small to fit it. just make sure it doesnt sit on other branches or other
   * text"): there the name stands clear of every other species' column drawn across the rows it takes (clearIn: past its tip, a later lineage may stand in its room), at the clear
   * stretch nearest its line, on screen, and meeting no label standing, the column's first, then the fossils' in their order. The thin fork lines are no column: it reads across them
   * as the column's names do. Its picture on the name's line by the same rule, full where that meets no other column and no label, else small, else none. Only tips across the
   * screen are tried. The living keep the column: the fossils fill what it leaves.
   * Which fossils show, and how, is the zoom's, not the pan's (ToLaD#279; dynamic map labelling, Been, Daiches & Yap 2006): judged in the world, every tip across the screen
   * whatever its time, against the column's labels as laid in the world (`world`, gapLabels: on 100 kya) and "now" where it is, so a pan only moves them. The screen decides where
   * they are drawn (see below): each held at its top edge till its fork takes it along (Ita, option 1, as #469 for the column's pictures), never on a picture or a name.
   */
  private tipChoice(tips: readonly number[], world: number[][]): TipNamed[] {
    const { named, name, pic } = this.tipTries(tips, world, this.tipMissed);
    for (let t = 0; t < tips.length; t++) if (!name(t)) break;
    for (const n of named) pic(n);
    return named;
  }
  /**
   * tipChoice over frames (ToLaD#631; tipLabels: scanUntil): the same tries, at the camera it began at, yielding between them past the frame's time, and inside one long scan
   * (clearScan's SCAN_PAUSE), that fossil's try then made again.
   */
  private *tipSteps(tips: readonly number[], world: number[][], missed: Map<number, 'crossed' | 'meets'>): Generator<void, TipNamed[], void> {
    // (None of a choice given up midway: its scans were another zoom's or layout's.)
    this.scanSaves.clear();
    const { named, name, pic, undo } = this.tipTries(tips, world, missed);
    for (let t = 0; t < tips.length; t++) {
      const w0 = this.tipWork;
      let go = true;
      for (;;)
        try {
          go = name(t);
          break;
        } catch (e) {
          if (e !== SCAN_PAUSE) throw e;
          this.tipWork = w0;
          undo();
          yield;
        }
      if (this.scanSaves.size) this.scanSaves.clear();
      if (!go) break;
      if (performance.now() >= this.scanUntil) yield;
    }
    for (const n of named) {
      const w0 = this.tipWork;
      for (;;)
        try {
          pic(n);
          break;
        } catch (e) {
          if (e !== SCAN_PAUSE) throw e;
          this.tipWork = w0;
          yield;
        }
      if (this.scanSaves.size) this.scanSaves.clear();
      if (performance.now() >= this.scanUntil) yield;
    }
    return named;
  }
  /**
   * A choice's tries, each plain code: `name` a fossil's (tips[t]; false where the frame's budget stops them), then `pic` its picture, in the same order; `named` those named so
   * far. `undo`: the last `name`, stopped by SCAN_PAUSE, as if not begun.
   */
  private tipTries(tips: readonly number[], world: number[][], missed: Map<number, 'crossed' | 'meets'>): { named: TipNamed[]; name: (t: number) => boolean; pic: (n: TipNamed) => void; undo: () => void } {
    const f = this.fan.tess.fold as Steady;
    const { C, R } = f.rooms();
    const { sx } = this.cam;
    // (toScreen's and toWorld's, with no pair made: at home some 11,000 fossils are read a frame, ToLaD#502.)
    const cam = this.camera;
    const X = (x: number) => cam.screenX(x);
    const Y = (y: number) => cam.screenY(y);
    const Wy = (y: number) => cam.worldY(y);
    // (The screen across, in the world: a tip off it costs a compare.)
    const [xa, xb] = [this.toWorld(0, 0)[0], this.toWorld(this.w, this.h)[0]];
    const [x0, x1] = [Math.min(xa, xb), Math.max(xa, xb)];
    const { cap } = this.labelBand();
    this.clearRows.now = C;
    const TT = this.tipTexts;
    if (TT.fan !== this.fan || TT.cap !== cap) [TT.fan, TT.cap, TT.m] = [this.fan, cap, new Map()];
    // (The column's labels as laid in the world (gapLabels), and the axis's labels as last drawn (its era and event notes), as the names at the forks keep clear of them.)
    const taken: number[][] = [...world, ...this.axisBoxes];
    const half = SPECIES_PX / 2;
    const clear: number[] = [];
    /** The fossils named, in order. */
    const named: TipNamed[] = [];
    // (The strands a name or picture is about, kLo..kHi in drawn order: one fossil's, or a fossil group's, whose own columns are no blockers to it.)
    let [kLo, kHi] = [0, 0];
    const groups = this.tipGroupsOf(C, R);
    const done = new Set<TipGroup>();
    let why: 'crossed' | 'meets' = 'crossed';
    // (The zoom's memo of the fossils' rooms across, ToLaD#502 (clearAt): kept while the zoom and the layout hold, so a pan reads no column again, from the zoom's second
    // pass on (a pinch's every frame is a new zoom: nothing kept there that no frame reads); the fossil at hand's key there.)
    const kept = tipRoomsKept() && this.tipRoomsAt(C);
    const scr = this.camera.screenX(0);
    let tk = 0;
    /**
     * Where strands kLo..kHi's name or picture, `size` px across over screen rows y0..y1, stands in [lo, hi] (screen): clear of the labels standing (unless `labels` is false), then of the
     * other species' columns (clearIn; through the zoom's memo for `slot` >= 0, clearAt), its centre nearest `near`; NaN where
     * nowhere, `why` saying what was in the way.
     */
    const spot = (lo: number, hi: number, y0: number, y1: number, size: number, near: number, labels = true, slot = -1): number => {
      clear.length = 2;
      clear[0] = lo;
      clear[1] = hi;
      // (Its rooms kept at this zoom for the whole stretch (clearAt): the columns first, then the labels; where the columns leave nothing it is crossed, whatever stands there.)
      const first = kept && slot >= 0 && labels && this.clearAt(tk, slot, kLo, kHi, Wy(y0), Wy(y1), size, clear, scr, true);
      if (first && !clear.length) return NaN;
      if (labels)
        for (let i = 0; i < taken.length; i++) {
          const q = taken[i];
          // (Touching is not meeting, to a pan's rounding of screen y (TIP_HAIR): two labels laid flush, as a small picture on its tip over the name under a full one at the
          // same date (PIC_S = PIC_D / 2 + LABEL_UNDER), are not decided by it, ToLaD#279.)
          if (q[1] < y1 - TIP_HAIR && q[3] > y0 + TIP_HAIR && q[0] < hi && q[2] > lo && clear.length) this.cutOut(clear, q[0], q[2], size);
        }
      if (!clear.length) {
        why = 'meets';
        return NaN;
      }
      if (first) {
        // (Done: the columns are out.)
      } else if (kept && slot >= 0) this.clearAt(tk, slot, kLo, kHi, Wy(y0), Wy(y1), size, clear, scr);
      else this.clearIn(kLo, Wy(y0), Wy(y1), size, clear, kHi);
      let xs = NaN;
      for (let i = 0; i < clear.length; i += 2) {
        const xi = Math.max(clear[i] + size / 2, Math.min(clear[i + 1] - size / 2, near));
        if (!(Math.abs(xi - near) >= Math.abs(xs - near))) xs = xi;
      }
      return xs;
    };
    this.tipWork = 0;
    this.tipCut = 0;
    // (The names never past "now", where it is, on screen or above it: the screen's top is no margin to the choice, ToLaD#279.)
    const nowY = Y(this.yNow);
    // (One fossil's try (its name), plain code: false where the frame's budget stops the tries. `added`: the group it marked done, unmarked where a pause makes it try again.)
    let added: TipGroup | null = null;
    const tipOne = (t: number): boolean => {
      added = null;
      // (A fossil group with a rank name (a fossil genus, tipGroupsOf) is named as one, at its youngest tip, over its band, with a picture of its own, until the zoom
      // gives each of its fossils a name's room across (its `open`): as the column's groups open into their parts, ToLaD#279.)
      let one = groups.get(tips[t]) ?? null;
      while (one && sx >= one.open) one = one.sub.find((q) => q.f <= tips[t] && tips[t] <= q.l) ?? null;
      if (one) {
        if (done.has(one)) return true;
        done.add((added = one));
      }
      const k = one ? one.young : tips[t];
      const b = f.strands[k];
      const cx = one ? one.c : C[k];
      const splitY = one ? one.v.yBot : b.splitY;
      // (Its tip across the screen, at any time: one off the screen's top or foot is judged too, so that a pan, which brings it on or takes it off, changes no one's
      // choice, ToLaD#279.)
      if (cx < x0 || cx > x1) return true;
      kLo = one ? one.f : k;
      kHi = one ? one.l : k;
      // (A frame's budget, in strands read on a row (clearIn): past it the rest wait for a closer view, the narrower rooms last in tipOrder. Every
      // tip is still tried where few are on screen; at home, with every fossil, ~8,000 are and a frame would read millions, ToLaD#279.)
      if (this.tipWork > TIP_WORK) {
        this.tipCut = tips.length - t;
        return false;
      }
      const c = X(cx);
      const line = Y(b.tipY);
      tk = one ? 2 * k + 1 : 2 * k;
      // (Its room across, on screen: its band, or where that is narrower, wherever the name still covers its line: centred on it, else slid off it by up to its half.)
      const span = Math.max((one ? one.r : R[k]) * sx, 2 * SPECIES_PX);
      const lo = Math.max(0, Math.min(c - span / 2, this.w - SPECIES_PX));
      const hi = Math.min(this.w, Math.max(c + span / 2, SPECIES_PX));
      const start = Y(splitY);
      const at = Math.min(line, start - PIC_D / 2);
      // (Its picture's top: on its tip; else, where even a small one there sits on a later lineage standing in its room past its tip (humans over Neanderthals'), just inside its
      // own branch, its young edge on its tip, where its branch holds one; the name laid from there.)
      let pt = at - PIC_D / 2;
      if (line + PIC_S <= start && Number.isNaN(spot(Math.max(0, c - PIC_S), Math.min(this.w, c + PIC_S), pt, pt + PIC_S, PIC_S, c, false, 0))) pt = line;
      const onLine = pt === line ? 3 : 0;
      // (Its name and its length along time, kept per strand (a group's by its youngest's, ~) and band: at home, with every fossil, ~9,000 are tried a frame.)
      const tx = one ? ~k : k;
      let tt = TT.m.get(tx);
      if (!tt) {
        const name = one ? levelName(one.v) : levelText(b);
        const text = this.titleWidth(SPECIES_FONT, name) <= cap ? name : this.pillText(name, cap);
        TT.m.set(tx, (tt = { text, len: LABEL_PAD + this.titleWidth(SPECIES_FONT, text) }));
      }
      const { text, len } = tt;
      // (Past its tip toward "now", as the column's names stand; else in its own branch, up to its picture, full, else small (the name before the picture's size, as a label's name comes
      // before its picture), as a species' name in its band; the first with room, on screen, where it meets no label.)
      let x = NaN;
      let box: [number, number, number, number] | null = null;
      why = 'crossed';
      for (let slot = 1; slot <= 3; slot++) {
        const past = slot === 1;
        const y1 = past ? pt - LABEL_UNDER : pt + (slot === 2 ? PIC_D : PIC_S) + LABEL_UNDER + len;
        const y0 = y1 - len;
        // (On the tree: from "now" back, as the column's names stand, never past it into the margin; ToLaD#279: Heptaxodontidae's ran to the screen's edge at home.)
        if ((!past && y1 > start) || y0 < nowY) continue;
        const xs = spot(lo, hi, y0, y1, SPECIES_PX, c, true, slot + onLine);
        if (Number.isNaN(xs)) continue;
        x = xs;
        box = [xs - half, y0, xs + half, y1];
        break;
      }
      if (!box) {
        missed.set(k, why);
        return true;
      }
      const y1 = box[3];
      const key = one ? `tg${k}` : `t${k}`;
      const s: LabelSpot = { key, id: key, place: 'tip', text, rank: [0, 0, k], x, y1, box, fit: 1, plus: 0, pic: b, ...(one ? { v: one.v, fam: one.v } : { b }), plain: SPECIES_FONT };
      taken.push(box);
      named.push({ k, s, top: pt, start, under: box[1] > pt, one, d: 0, px: NaN });
      return true;
    };
    // (Then their pictures, in the same order: every fossil's name before any fossil's picture, as a label's name comes before its picture.)
    const picOne = (n: TipNamed): void => {
      const { k, one } = n;
      const [x, y0] = [n.s.x, n.top];
      [kLo, kHi] = one ? [one.f, one.l] : [k, k];
      // (On its name's line, else off it by up to its half, still over it: the first size the other species' columns and the labels standing leave it, the smaller where a label is in
      // the way; whole on screen across, as the column's are, slid onto it, or none: never a smaller one for the screen's edge, so a pan at one zoom changes no picture (gaplabels.test).)
      for (const d of [PIC_D, PIC_S]) {
        const p0 = spot(x - d, x + d, y0, y0 + d, d, x, false);
        if (Number.isNaN(p0)) continue;
        // (Where that spot meets no label it is the one with the labels too, the nearest clear: the columns not read again.)
        const [lo, hi] = [p0 - d / 2, p0 + d / 2];
        let px = !taken.some((q) => q[1] < y0 + d - TIP_HAIR && q[3] > y0 + TIP_HAIR && q[0] < hi && q[2] > lo) ? p0 : spot(x - d, x + d, y0, y0 + d, d, x);
        if (Number.isNaN(px)) continue;
        // (Off the screen's edge: slid onto it at that size, where it still has room, else none.)
        if (px - d / 2 < 0 || px + d / 2 > this.w) px = spot(Math.max(0, x - d), Math.min(this.w, x + d), y0, y0 + d, d, x);
        if (Number.isNaN(px)) break;
        [n.d, n.px] = [d, px];
        taken.push(picBox({ x: px, y: y0 + d / 2, d }));
        break;
      }
    };
    const undo = () => {
      if (added) done.delete(added);
      added = null;
    };
    return { named, name: tipOne, pic: picOne, undo };
  }
  /**
   * The fossils at their own tip, drawn (ToLaD#279): tipChoice's choice, worked out once at a zoom and place across and kept, so a pan along time only moves it (as
   * a map's labels are chosen per scale, Been, Daiches & Yap 2006), then placed on the screen (below).
   */
  private tipLabels(out: CutLabels, tips: readonly number[], world: number[][]): void {
    this.tipMissed.clear();
    const f = this.fan.tess.fold as Steady;
    const { C, R } = f.rooms();
    const cam = this.camera;
    const at0 = cam.screenY(0);
    const key = [this.fan, C, R, this.cam.sx, this.cam.sy, cam.screenX(0), this.w, this.h, this.labelBand().cap, this.gapLadder, labelIndexOn(), tipRoomsKept()];
    // (The layout as last frame's: a choice worked out over frames reads one layout throughout.)
    const steady = this.tipLayLast === C;
    // (And the zoom as last frame's too: no zoom moving, so nothing to hold (below).)
    const still = steady && this.tipZoomLast[0] === this.cam.sx && this.tipZoomLast[1] === this.cam.sy;
    this.tipLayLast = C;
    [this.tipZoomLast[0], this.tipZoomLast[1]] = [this.cam.sx, this.cam.sy];
    const moving = this.gesturing || !!this.anim;
    if (moving) this.tipOwed = true;
    // (A choice under way at this zoom and layout (a rest's, cut short by a pan): the pan goes on holding while it is worked out, not all of it in its first frame.)
    const runHere = !!this.tipRun && this.tipRun.C === C && this.tipRun.cam.sx === this.cam.sx && this.tipRun.cam.sy === this.cam.sy;
    this.tipDrawn = true;
    const kept = (S: NonNullable<typeof this.tipSel>, named: TipNamed[]) => {
      for (const [k, w] of S.missed) this.tipMissed.set(k, w);
      [this.tipWork, this.tipCut] = [S.work, S.cut];
      return named;
    };
    let S = this.tipSel;
    let named: TipNamed[];
    // (Whether they are a choice held from another camera (below), not this frame's own.)
    let held = false;
    if (S && S.key.every((q, i) => q === key[i])) {
      const dy = at0 - S.at0;
      this.tipOwed = false;
      this.tipRun = null;
      named = kept(S, S.named.map((n) => ({ ...n, top: n.top + dy, start: n.start + dy, s: { ...n.s, box: [n.s.box[0], n.s.box[1] + dy, n.s.box[2], n.s.box[3] + dy], y1: n.s.y1 + dy } })));
    } else if (!this.tipOwed || !tipHeld() || !S || ![0, 6, 7, 8, 9, 10, 11].every((i) => S!.key[i] === key[i]) || (still && moving && !runHere)) {
      // (At rest and owing nothing to a move, or nothing to hold: worked out at once, as every frame did before ToLaD#631. So too in a move that keeps last frame's zoom
      // and layout (a pan): only a zoom or a layout moving frame to frame is held, as a map's labels through a zoom; a pan at one zoom reads its rooms kept (clearAt) and
      // costs what it did before, the same names as before. At rest after a zoom, the rest's choice is worked out over the next frames (below), not in one long frame.)
      this.tipRun = null;
      this.tipOwed = false;
      named = this.tipChoice(tips, world);
      this.tipSel = { key, at0, cam: { ...this.cam }, named: named.map((n) => ({ ...n, s: { ...n.s, box: [...n.s.box] } })), missed: [...this.tipMissed], work: this.tipWork, cut: this.tipCut };
    } else {
      // (Moving, or at rest just after (ToLaD#631): a choice is a few hundred ms in node at the birds, the lizards and the mammals with every fossil, and a pinch or a flight asked for one every
      // frame. So, as the columns' paths (twigs.ts pathFrame) and as a map's labels through a zoom (Been, Daiches & Yap 2006: chosen per scale, held between), the last choice
      // is held, each name and picture moved with its strand (its tip and its column's centre), while the next one is worked out for the camera it begins at, a fossil at a
      // time, a share of each frame: no more time than the frame took till now, one fossil at least. Done, it is held in turn. A layout that moves (a flight's fold) voids
      // the one under way; a new one begins once the layout holds a frame. Once the view rests after a zoom, the choice for its camera is worked out so over the
      // next frames, the frames asked for (as the paths' settle, ToLaD#591); then it is the camera's own, as before.)
      let P = this.tipRun;
      // (At rest after a move the camera holds: the one under way for another camera gives way to one for this one, the frames asked for till it is done (settleNext).)
      if (P && (P.C !== C || (!moving && ![3, 4, 5].every((i) => P!.key[i] === key[i])))) P = this.tipRun = null;
      if (!P && steady) {
        const missed = new Map<number, 'crossed' | 'meets'>();
        P = this.tipRun = { key, at0, C, cam: { ...this.cam }, g: this.tipSteps(tips, world, missed), missed, work: 0, cut: 0 };
      }
      if (P) {
        const live = this.camera.cam;
        const [w0, c0] = [this.tipWork, this.tipCut];
        // (Its share: the time the frame took till now, but no more than a usual frame's (the median of the last few): a frame long for another reason (a merged clade
        // parting, its parts' ribbons made at once, ribbons.ts) is not made longer still.)
        const now = performance.now();
        const R0 = this.preTipMs;
        R0.push(now - this.frameT0);
        if (R0.length > 9) R0.shift();
        const until = now + Math.max(0, Math.min(now - this.frameT0, [...R0].sort((p, q) => p - q)[R0.length >> 1]));
        for (;;) {
          let r: IteratorResult<void, TipNamed[]>;
          this.camera.cam = P.cam;
          this.clearRows.now = C;
          [this.tipWork, this.tipCut] = [P.work, P.cut];
          this.scanUntil = until;
          try {
            do r = P.g.next();
            while (!r.done && performance.now() < until);
          } finally {
            this.scanUntil = Infinity;
            [P.work, P.cut] = [this.tipWork, this.tipCut];
            [this.tipWork, this.tipCut] = [w0, c0];
            this.camera.cam = live;
          }
          if (!r.done) break;
          this.tipRun = null;
          S = this.tipSel = { key: P.key, at0: P.at0, cam: P.cam, named: r.value.map((n) => ({ ...n, s: { ...n.s, box: [...n.s.box] } })), missed: [...P.missed], work: P.work, cut: P.cut };
          // (Done with its share not spent: the next begins at once, at this frame's camera, so a choice that fits in a frame's share is the frame's own, as before (no name a
          // frame behind its camera's), and only a long one is held.)
          // (Not where the zoom holds (a pan, a rest): the next frame works this camera's out at once, or reads it.)
          if (still || P.key.every((q, i) => q === key[i]) || performance.now() >= until) break;
          const missed = new Map<number, 'crossed' | 'meets'>();
          P = this.tipRun = { key, at0, C, cam: { ...this.cam }, g: this.tipSteps(tips, world, missed), missed, work: 0, cut: 0 };
        }
      }
      // (Each held one where its strand now stands: across by its column's centre, along time by its tip; its fork's row the camera's.)
      const was = S.cam;
      const Cw = S.key[1] as Float64Array;
      const [hw, hh] = [this.w / 2, this.h / 2];
      held = S.key !== key;
      named = kept(
        S,
        S.named.map((n) => {
          const b = f.strands[n.k];
          const dx = cam.screenX(C[n.k]) - ((Cw[n.k] - was.cx) * was.sx + hw);
          const dy = cam.screenY(b.tipY) - ((b.tipY - was.cy) * was.sy + hh);
          const box: [number, number, number, number] = [n.s.box[0] + dx, n.s.box[1] + dy, n.s.box[2] + dx, n.s.box[3] + dy];
          return { ...n, top: n.top + dy, start: cam.screenY(n.one ? n.one.v.yBot : b.splitY), px: n.px + dx, s: { ...n.s, x: n.s.x + dx, box, y1: n.s.y1 + dy } };
        }),
      );
    }
    // (Where they are drawn: as laid, moved only by the screen, ToLaD#279 (Ita, option 1, as #469 for the column's pictures: "pics shouldnt dispapper from the left! just stop at
    // the fork"). A fossil's picture is held at the screen's top edge, till its fork takes it along: never older than its fork (#464), a sticky header in its branch (a
    // name that stands past it toward "now" goes off the top first, as the world does). A picture never stands on another: it waits under it, in its place across, the
    // column's first, then the fossils' in the order their forks leave (sticky headers stacked: the one whose branch ends first at the edge), till its fork comes up under it
    // and takes it over; only where the edge is too crowded for that does it wait under it past its fork, till its fork leaves. A name a picture meets gives way while they
    // meet (#469), the column's too; a fossil's name goes with its picture, and gives way where it meets a label standing or would leave its branch past its fork. Where
    // nothing is held, each stands as laid: the choice kept them apart.)
    const hair = GROUP_D - PIC_D;
    const meet = (p: readonly number[], q: readonly number[]) => p[0] < q[2] && p[2] > q[0] && p[1] < q[3] - TIP_HAIR && p[3] > q[1] + TIP_HAIR;
    const stand = out.pics.map(picBox);
    const order = named.map((_, i) => i).filter((i) => named[i].d);
    order.sort((i, j) => named[i].start - named[j].start || i - j);
    // (Each one's picture as drawn, listed in the fossils' order, and how far it moved from where it was laid; NaN: none drawn, nor its name.)
    const pics: (CutLabels['pics'][number] | undefined)[] = [];
    const dys = named.map(() => 0);
    for (const i of order) {
      const n = named[i];
      const d = n.d;
      // (Held at the edge, by no more than its branch has left below its picture; gone with its fork.)
      let y0 = n.top + Math.min(Math.max(0, -n.top), Math.max(0, n.start - n.top - d));
      dys[i] = NaN;
      if (y0 + d <= 0) continue;
      const at = (y: number) => (q: readonly number[]) => q[0] < n.px + d / 2 && q[2] > n.px - d / 2 && q[1] < y + d - TIP_HAIR && q[3] > y + TIP_HAIR;
      const on = (q: readonly number[]) => at(y0)(q);
      // (Under a picture it meets while its branch holds it there; else over it, its fork taking it past (never older than its fork, #464), where that is free and on screen;
      // else, crowded at the edge, under it still till its fork leaves: no picture goes while its fork is on screen.)
      for (let moved = true, pass = 0; moved && pass <= stand.length; pass++) {
        moved = false;
        for (const q of stand)
          if (on(q)) {
            const over = q[1] - hair - d;
            y0 = q[3] + hair + d <= n.start + TIP_HAIR || over + d <= 0 || stand.some(at(over)) ? q[3] + hair : over;
            moved = true;
          }
      }
      // (A held one's picture (another camera's choice, moved with its strand) that now stands as laid on one of the column's labels gives way to it, not it to the picture: the
      // column's are this frame's own, ToLaD#631; a picture held at the edge still takes the column's names' place, as ever.)
      if (y0 + d <= 0 || stand.some(on) || (held && y0 === n.top && [...out.spots, ...out.names].some((s) => on(s.box)))) {
        this.tipMissed.set(n.k, 'meets');
        continue;
      }
      dys[i] = y0 - n.top;
      if (y0 >= this.h) continue;
      const b = f.strands[n.k];
      // (A group's: its youngest fossil's face, and its disc a member's photo where that has none, discSci.)
      const p = { x: n.px, y: y0 + d / 2, i: 0, lv: (n.one ? { v: n.one.v } : { b }) as Level, face: b, held: false };
      pics[i] = d === PIC_D ? p : { ...p, d };
      stand.push(picBox(pics[i]!));
    }
    const fos = pics.filter((p) => p).map((p) => picBox(p!));
    const given = (s: LabelSpot) => !fos.some((q) => meet(q, s.box));
    out.names = out.names.filter(given);
    out.spots = out.spots.filter(given);
    for (const p of pics) if (p) out.pics.push({ ...p, i: out.pics.length });
    stand.push(...[...out.spots, ...out.names].map((s) => s.box));
    named.forEach((n, i) => {
      const dy = dys[i];
      const s = n.s;
      if (Number.isNaN(dy)) return;
      if (dy) {
        if (n.under && s.box[3] + dy > n.start) {
          this.tipMissed.set(n.k, 'crossed');
          return;
        }
        s.box = [s.box[0], s.box[1] + dy, s.box[2], s.box[3] + dy];
        s.y1 += dy;
      }
      if (s.box[3] <= 0 || s.box[1] >= this.h) return;
      if (stand.some((q) => meet(q, s.box))) {
        this.tipMissed.set(n.k, 'meets');
        return;
      }
      out.names.push(s);
      stand.push(s.box);
    });
  }
  /**
   * The fossil groups tipLabels names as one (ToLaD#279), per strand: each outermost clade with a rank name of its own (isLevel) that is only fossils placed by name
   * (splits.ts nameGrafts: a fossil genus, as Smilodon), with its strands f..l in drawn order, its youngest fossil, its band's centre and width (world x, its strands'
   * rooms side by side), and `open`, the zoom from which each of its parts has a name's room across (SPECIES_PX), where they are named instead: the fossil groups right under
   * it (`sub`, named as one in turn till their own `open`) and each of its fossils in none of them at its own tip. So a fossil family opens genus by genus, as the cover's
   * groups do (gapOpens), not only once its thinnest fossil has room (ToLaD#279: Eomyidae's ~80 fossils, one name till ~30,000x). Kept per layout (its rooms).
   */
  private tipGroupsOf(C: Float64Array, R: Float64Array): Map<number, TipGroup> {
    const had = this.tipGroups;
    if (had.C === C && had.R === R && had.fan === this.fan && had.own === this.gapLadder?.own) return had.m;
    const m = new Map<number, TipGroup>();
    const own = this.gapLadder?.own;
    // (Only a group wholly gone by the labels' line: one with a lane there is the column's to name, the cover's, ToLaD#279: Cuvieronius, to ~10 kya, was named twice.)
    const fossil = (v: FanNode) => v.strands.length >= 2 && isLevel(this.fan, v) && v.strands.every((b) => b.sp.placed && !own?.[b.index]);
    /** Fossil group v's, its parts' opening from `up` (its group's) on, as the cover's (gapOpens: each part a name's room). */
    const make = (v: FanNode, up: number): TipGroup => {
      let [a, z, young] = [Infinity, -Infinity, v.strands[0]];
      for (const b of v.strands) {
        const k = b.index;
        [a, z] = [Math.min(a, C[k] - R[k] / 2), Math.max(z, C[k] + R[k] / 2)];
        if (b.sp.t1 < young.sp.t1) young = b;
      }
      // (Its parts: the fossil groups right under it, and its fossils in none of them.)
      const subs: FanNode[] = [];
      let open = up;
      const walk = (u: FanNode) => {
        for (const k of u.kids)
          if (!isNode(k)) open = Math.max(open, SPECIES_PX / Math.max(1e-300, R[k.index]));
          else if (fossil(k)) {
            subs.push(k);
            let [ka, kz] = [Infinity, -Infinity];
            for (const b of k.strands) [ka, kz] = [Math.min(ka, C[b.index] - R[b.index] / 2), Math.max(kz, C[b.index] + R[b.index] / 2)];
            open = Math.max(open, SPECIES_PX / Math.max(1e-300, kz - ka));
          } else walk(k);
      };
      walk(v);
      return { v, f: v.strands[0].index, l: v.strands[v.strands.length - 1].index, young: young.index, c: (a + z) / 2, r: z - a, open, sub: subs.map((k) => make(k, open)) };
    };
    for (const v of this.fan.nodes) {
      if (m.has(v.strands[0].index) || !fossil(v)) continue;
      const g = make(v, 0);
      for (const b of v.strands) m.set(b.index, g);
    }
    Object.assign(had, { C, R, fan: this.fan, own, m });
    return m;
  }
  /** Where fossil group v (tipGroupsOf) opens into its parts, at the rooms as they stand; NaN for a clade that is none. */
  private tipOpen(v: FanNode): number {
    const { C, R } = (this.fan.tess.fold as Steady).rooms();
    const [vf, vl] = [v.strands[0].index, v.strands[v.strands.length - 1].index];
    let g = this.tipGroupsOf(C, R).get(vf) ?? null;
    while (g && g.v !== v) g = g.sub.find((q) => q.f <= vf && vl <= q.l) ?? null;
    return g ? g.open : NaN;
  }
  private readonly tipGroups: { C: Float64Array | null; R: Float64Array | null; fan: Fan | null; own?: boolean[]; m: Map<number, TipGroup> } = { C: null, R: null, fan: null, m: new Map() };
  /** tipLabels' names and their lengths (px), per strand (a group's by ~ its youngest's), at a fan and a band's cap. */
  private readonly tipTexts = { fan: null as Fan | null, cap: NaN, m: new Map<number, { text: string; len: number }>() };
  /** tipLabels' work this frame (strands read on a row, clearIn), and the tips it left untried at TIP_WORK (from where it stopped in tipOrder, on screen or not). */
  tipWork = 0;
  tipCut = 0;
  /** (Tests.) The last frame's fossils with a tip on screen that went unnamed (tipLabels): another species' column across every place for the name, or a label in the way. */
  readonly tipMissed = new Map<number, 'crossed' | 'meets'>();
  /** tipChoice's last choice, at the zoom and place across it was worked out for (its key), with the screen's row of world 0 then (`at0`), ToLaD#279. */
  private tipSel: { key: unknown[]; at0: number; cam: Camera; named: TipNamed[]; missed: [number, 'crossed' | 'meets'][]; work: number; cut: number } | null = null;
  /** The choice being worked out over frames while the view moves (tipLabels, ToLaD#631): at its camera and layout (C), a fossil a step. */
  private tipRun: { key: unknown[]; at0: number; C: Float64Array; cam: Camera; g: Generator<void, TipNamed[], void>; missed: Map<number, 'crossed' | 'meets'>; work: number; cut: number } | null = null;
  /** The time (ms) the last frames that worked on a choice over frames took before it (tipLabels: its share). */
  private readonly preTipMs: number[] = [];
  /** Whether the view has moved since the fossils' choice drawn was its camera's own (tipLabels: at rest, it is then worked out over frames). */
  private tipOwed = false;
  /** Whether this frame drew the fossils at their tips (tipLabels; settleNext). */
  private tipDrawn = false;
  /** The layout (its rooms' centres) the last frame's fossils read (tipLabels). */
  private tipLayLast: Float64Array | null = null;
  /** The zoom (sx, sy) the last frame's fossils read (tipLabels). */
  private readonly tipZoomLast = [NaN, NaN];

  /**
   * Of the stretches of screen x in `out` ([from, to] pairs, in order), what stays clear over world y [ya, yb], strand k's aside (ToLaD#279: where a fossil's name and picture may stand):
   * no other species' own column drawn there at any row, a row every screen px; each piece kept at least `min` px wide, none once none is left, the rest unread. A parent
   * column's stretch, its forks, is not one: drawn a fine line where it is wider than tall, which a name's halo reads over as the column's names do. The columns and slots at a row
   * stand in drawn order, never crossing (Steady), so from k the scan outward ends on each side, row by row, at the first one past what is left; a strand gone before every row
   * is passed over at once.
   */
  private clearIn(k: number, ya: number, yb: number, min: number, out: number[], kHi = k): number[] {
    // (Its rows on the screen's whole px (ToLaD#279): the same rows for every fossil a frame, so a strand's place on a row is worked out once a frame
    // (clearRows), not once a fossil: at home some 8,000 fossils' names are tried, all among the same few thousand strands.)
    const sy = Math.abs(this.cam.sy);
    const [p0, p1] = [Math.floor(Math.min(ya, yb) * sy), Math.ceil(Math.max(ya, yb) * sy)];
    const n = Math.max(2, p1 - p0 + 1);
    this.clearRowsAt(n);
    const scr = this.camera.screenX(0);
    // (Its two end rows first, each alone: what is clear over every row is clear on each, so where one end leaves no room the rest is unread. Most tries that
    // fail, fail there: a neighbour's column across the name's whole length, ToLaD#279. Then every row, the ends again read from clearRows.)
    this.clearScan(k, kHi, p0, 0, 0, sy, min, out, scr);
    if (out.length) this.clearScan(k, kHi, p0, n - 1, n - 1, sy, min, out, scr);
    if (n > 2 && out.length) this.clearScan(k, kHi, p0, 0, n - 1, sy, min, out, scr);
    return out;
  }
  /** clearRows at this zoom and layout, its scan's rows `n` at least. */
  private clearRowsAt(n: number): void {
    const C = this.clearRows;
    const c = this.cam;
    // (Kept per zoom and layout (by its rooms: a frame worked out for another view puts the fold's version up, not its layout), not per camera: its rows are the world's at this
    // zoom and its columns world x, so a pan reads none again, ToLaD#279. tipLabels reads the layout once a frame, `C.now`.)
    if (C.sx !== c.sx || C.sy !== c.sy || C.lay !== C.now) {
      [C.sx, C.sy, C.lay] = [c.sx, c.sy, C.now];
      C.at.clear();
      C.len = 0;
    }
    if (C.open.length < n) C.open = new Uint8Array(2 * n);
  }
  /**
   * clearIn through the zoom's memo (ToLaD#502): what a fossil's slot keeps clear of the other species' columns over its rows, worked out once a zoom and layout for the
   * stretches a frame asks of it (`out`, screen: its room less the labels standing), kept in screen x less the pan's (`scr`), and read again by a later frame at that zoom
   * whose stretches lie inside those (to a rounding's TIP_HAIR px), else worked out anew. The same as clearIn's answer: a stretch keeps what no column takes, in pieces
   * `min` wide at least, whatever order the columns are taken out in, so a narrower stretch keeps its overlaps with a wider one's answer, and a piece's end that was the
   * stretch's own is the frame's stretch's. So a pan at one zoom reads no column: at home with every fossil some 6,000 fossils are tried a frame. `kept`: only where
   * kept, false where not (out untouched).
   */
  private clearAt(tk: number, slot: number, kLo: number, kHi: number, ya: number, yb: number, min: number, out: number[], scr: number, kept = false): boolean {
    const sy = Math.abs(this.cam.sy);
    const p0 = Math.floor(Math.min(ya, yb) * sy);
    const p1 = Math.ceil(Math.max(ya, yb) * sy);
    const n = Math.max(2, p1 - p0 + 1);
    const len = out.length;
    // (A stretch narrower than a piece, as the screen's edge can leave one, clearIn keeps where no column meets it: worked out as it does.)
    for (let i = 0; i < len; i += 2)
      if (out[i + 1] - out[i] < min) {
        if (!kept) this.clearIn(kLo, ya, yb, min, out, kHi);
        return !kept;
      }
    const M = this.tipRooms;
    let e = M.m.get(tk);
    if (!e || e.kLo !== kLo || e.kHi !== kHi) M.m.set(tk, (e = { kLo, kHi, s: [] }));
    let s = e.s[slot];
    // (Kept for these rows, and every stretch inside one it was worked out for.)
    let ok = !!s && s.p0 === p0 && s.n === n;
    for (let i = 0, j = 0; ok && i < len; i += 2) {
      const w = s!.w;
      while (j < w.length && w[j + 1] + scr < out[i + 1] - TIP_HAIR) j += 2;
      ok = j < w.length && w[j] + scr <= out[i] + TIP_HAIR;
    }
    if (!ok) {
      if (kept) return false;
      this.clearRowsAt(n);
      const w = out.map((x) => x - scr);
      const v = w.slice();
      this.clearScan(kLo, kHi, p0, 0, 0, sy, min, v, 0);
      if (v.length) this.clearScan(kLo, kHi, p0, n - 1, n - 1, sy, min, v, 0);
      if (n > 2 && v.length) this.clearScan(kLo, kHi, p0, 0, n - 1, sy, min, v, 0);
      // (Which ends are the stretch's own, no column's: 1 its start, 2 its end.)
      const own = new Uint8Array(v.length / 2);
      for (let q = 0, j = 0; q < v.length; q += 2) {
        while (w[j + 1] < v[q + 1]) j += 2;
        own[q / 2] = (v[q] === w[j] ? 1 : 0) | (v[q + 1] === w[j + 1] ? 2 : 0);
      }
      e.s[slot] = s = { p0, n, w, v, own };
    }
    // (Each stretch less what the columns take: its overlaps with the kept pieces, a piece narrower than `min` gone, as clearIn's cutOut leaves them.)
    const v = s!.v;
    const own = s!.own;
    let j = 0;
    for (let i = 0; i < len; i += 2) {
      const f = out[i];
      const t = out[i + 1];
      while (j < v.length && v[j + 1] + scr <= f) j += 2;
      for (let q = j; q < v.length && v[q] + scr < t; q += 2) {
        const va = v[q] + scr;
        const vz = v[q + 1] + scr;
        const a = own[q / 2] & 1 && va <= f + TIP_HAIR ? f : Math.max(f, va);
        const z = own[q / 2] & 2 && vz >= t - TIP_HAIR ? t : Math.min(t, vz);
        if (z - a >= min || (a === f && z === t)) out.push(a, z);
      }
    }
    out.copyWithin(0, len);
    out.length -= len;
    return true;
  }
  /** clearAt's memo at this zoom and layout, emptied where they changed: whether it is kept, from the second pass at them on. */
  private tipRoomsAt(lay: Float64Array): boolean {
    const M = this.tipRooms;
    const c = this.cam;
    if (M.sx !== c.sx || M.sy !== c.sy || M.lay !== lay || M.fan !== this.fan) [M.sx, M.sy, M.lay, M.fan, M.m, M.passes] = [c.sx, c.sy, lay, this.fan, new Map(), 0];
    return ++M.passes > 1;
  }
  /** clearAt's memo, at the zoom and layout it was worked out for: per fossil (2k, a fossil group's 2k + 1) its strands, and per slot its rows and its pieces across. */
  private tipRooms = {
    passes: 0,
    sx: NaN,
    sy: NaN,
    lay: null as Float64Array | null,
    fan: null as Fan | null,
    m: new Map<number, { kLo: number; kHi: number; s: ({ p0: number; n: number; w: number[]; v: number[]; own: Uint8Array } | undefined)[] }>(),
  };
  /**
   * The heights of strand b's own column's features, ascending (Tess.bounds' own part: its tip, its peel's 49 steps from its split to its lean's end, its population's
   * features below its split), kept per fan: what clearIn reads inside a row's band. (Not Tess.bounds itself: that also walks every column below it, a few thousand
   * heights a strand, and at home with every fossil some 9,000 strands are read: 1.1 s of the first frame.)
   */
  private ownFeatures(b: FanBranch): Float64Array {
    const M = this.ownFeat;
    if (M.fan !== this.fan) [M.fan, M.m] = [this.fan, new Map()];
    let v = M.m.get(b);
    if (!v) {
      const out = [b.tipY];
      if (b.leanY < b.splitY) for (let i = 0; i <= 48; i++) out.push(b.splitY - ((b.splitY - b.leanY) * i) / 48);
      for (const a of b.pop.features()) {
        const y = this.fan.time.y(a / 1e6);
        if (y >= b.tipY && y < b.splitY) out.push(y);
      }
      out.sort((p, q) => p - q);
      M.m.set(b, (v = Float64Array.from(out)));
    }
    return v;
  }
  private readonly ownFeat = { fan: null as Fan | null, m: new Map<FanBranch, Float64Array>() };
  /**
   * The first strand from i on, in direction dir (drawn order), whose tip is at or below world y `t` (not gone by then), or -1: a min tree over the strands' tips, kept per fold's
   * strands, walked up to the first subtree holding one and down into it (O(log n)).
   */
  private liveFrom(i: number, dir: number, t: number): number {
    const S = (this.fan.tess.fold as Steady).strands;
    let T = this.tipTree;
    if (T.S !== S) {
      let N = 1;
      while (N < S.length) N <<= 1;
      const m = new Float64Array(2 * N).fill(Infinity);
      for (let j = 0; j < S.length; j++) m[N + j] = S[j].tipY;
      for (let j = N - 1; j >= 1; j--) m[j] = Math.min(m[2 * j], m[2 * j + 1]);
      T = this.tipTree = { S, N, m };
    }
    if (i < 0 || i >= S.length) return -1;
    const { N, m } = T;
    let p = N + i;
    if (m[p] <= t) return i;
    // (Up: the first sibling past p, that way, holding one.)
    for (;;) {
      if (p === 1) return -1;
      const sib = dir > 0 ? p + 1 : p - 1;
      if ((dir > 0 ? (p & 1) === 0 : (p & 1) === 1) && m[sib] <= t) {
        p = sib;
        break;
      }
      p >>= 1;
    }
    // (Down: its nearest child that way holding one.)
    while (p < N) {
      p = dir > 0 ? 2 * p : 2 * p + 1;
      if (m[p] > t) p += dir > 0 ? 1 : -1;
    }
    return p - N;
  }
  private tipTree: { S: readonly FanBranch[] | null; N: number; m: Float64Array } = { S: null, N: 0, m: new Float64Array(0) };
  /**
   * The first strand from i on, that way (dir), whose own column (or tip) reaches below world y (its split under it): -1 or S.length where none. A max tree on
   * the strands' splits (and tips) in drawn order (clearScan's runs, ToLaD#502), as liveFrom's min tree on their tips.
   */
  private splitFrom(i: number, dir: number, y: number): number {
    const S = (this.fan.tess.fold as Steady).strands;
    let T = this.splitTree;
    if (T.S !== S) {
      let N = 1;
      while (N < S.length) N <<= 1;
      const m = new Float64Array(2 * N).fill(-Infinity);
      for (let j = 0; j < S.length; j++) m[N + j] = Math.max(S[j].splitY, S[j].tipY);
      for (let j = N - 1; j >= 1; j--) m[j] = Math.max(m[2 * j], m[2 * j + 1]);
      T = this.splitTree = { S, N, m };
    }
    if (i < 0 || i >= S.length) return dir < 0 ? -1 : S.length;
    const { N, m } = T;
    let p = N + i;
    if (m[p] > y) return i;
    for (;;) {
      if (p === 1) return dir < 0 ? -1 : S.length;
      const sib = dir > 0 ? p + 1 : p - 1;
      if ((dir > 0 ? (p & 1) === 0 : (p & 1) === 1) && m[sib] > y) {
        p = sib;
        break;
      }
      p >>= 1;
    }
    while (p < N) {
      p = dir > 0 ? 2 * p : 2 * p + 1;
      if (!(m[p] > y)) p += dir > 0 ? 1 : -1;
    }
    return p - N;
  }
  private splitTree: { S: readonly FanBranch[] | null; N: number; m: Float64Array } = { S: null, N: 0, m: new Float64Array(0) };
  /** clearIn's rows r0..r1 (from world row p0, `sy` rows a world unit) read: from strands k..kHi outward on each side, a row closed at the first strand past what is left. */
  private clearScan(k: number, kHi: number, p0: number, r0: number, r1: number, sy: number, min: number, out: number[], scr: number): void {
    const S = (this.fan.tess.fold as Steady).strands;
    const C = this.clearRows;
    const open = C.open;
    const yTop = (p0 + r1 + 1) / sy;
    // (A choice over frames (tipLabels, ToLaD#631: scanUntil): every SCAN_STEP strands past its time the scan stops, its state kept under its call (scanSaves), and throws
    // SCAN_PAUSE; the fossil's try is made again next frame, and this scan, asked again the same, goes on from there (a long one done is answered from its end, a short one read again). At once: none of it.)
    const P = this.scanUntil < Infinity ? this.scanSaves : null;
    // (Its call, as the key's text only where a scan is kept or looked for; no closure over the rows' numbers, which the loop below reads for each strand.)
    const call = P ? [k, kHi, p0, r0, r1, min, scr, ...out] : null;
    const sv = P?.size ? P.get(call!.join()) : undefined;
    let read = 0;
    const w0 = this.tipWork;
    if (sv) {
      out.length = 0;
      out.push(...sv.out);
      this.tipWork += sv.work;
      if (sv.done) return;
      open.set(sv.open, r0);
    }
    for (let dir = sv ? sv.dir : -1; dir <= 1 && out.length; dir += 2) {
      const on = sv && dir === sv.dir;
      if (!on) open.fill(1, r0, r1 + 1);
      let rows = on ? sv.rows : r1 - r0 + 1;
      // (Only strands not gone before every row: the next one each way from a min tree on their tips, not a strand at a time, ToLaD#279: at home with every fossil a name's
      // neighbours in drawn order are mostly fossils gone long before.)
      let rlo = on ? sv.rlo : r0;
      for (let i = on ? sv.i : this.liveFrom((dir < 0 ? k : kHi) + dir, dir, yTop); i >= 0 && rows && out.length; i = this.liveFrom(i + dir, dir, yTop)) {
        if (P && ++read % SCAN_STEP === 0 && performance.now() >= this.scanUntil) {
          P.set(call!.join(), { done: false, dir, i, rows, rlo, out: out.slice(), open: open.slice(r0, r1 + 1), work: this.tipWork - w0 });
          throw SCAN_PAUSE;
        }
        const b = S[i];
        // (A run of strands whose own columns all end above the first open row (split there or before): on every open row each is there and in a parent's
        // column, never its own, so it takes nothing out and only a column past what is left closes a row. In drawn order they never cross, so on each row
        // the first that closes it is found by bisection, not a strand at a time; the work counted as the strand at a time read it, ToLaD#502: a lizard's
        // name read 670,000 such rows a frame, the skinks' thousands of columns in their parents'.)
        while (!open[rlo]) rlo++;
        if (Math.max(b.splitY, b.tipY) <= (p0 + rlo) / sy) {
          i = this.runPast(i, this.splitFrom(i, dir, (p0 + rlo) / sy), dir, p0, rlo, r1, sy, out, scr) - dir;
          rows = 0;
          for (let r = rlo; r <= r1; r++) rows += open[r];
          continue;
        }
        for (let r = r0; r <= r1 && out.length; r++) {
          if (!open[r]) continue;
          // (Row p is the band from it to the next row: a strand there anywhere in it is read, at its start or at its tip, and at its own column's end, its split, where that falls
          // inside the band, so a column whose own stretch is shorter than a px, or steps across at its split between two rows, is not passed over (ToLaD#279: Ar. ramidus'
          // 3 px own column leans toward Ar. kadabba's picture in its last px).)
          if ((p0 + r + 1) / sy <= b.tipY) continue;
          this.tipWork++;
          const j = this.colAt(i, p0 + r, sy);
          const a = C.buf[j] + scr;
          const z = C.buf[j + 1] + scr;
          if (dir < 0 ? z <= out[0] : a >= out[out.length - 1]) {
            open[r] = 0;
            rows--;
          } else if (C.buf[j + 2] && a < out[out.length - 1] && z > out[0]) this.cutOut(out, a, z, min);
        }
      }
    }
    if (P && (sv || read >= SCAN_STEP)) P.set(call!.join(), { done: true, dir: 2, i: -1, rows: 0, rlo: 0, out: out.slice(), open: open.subarray(0, 0), work: this.tipWork - w0 });
  }
  /** clearScan's paused and finished scans in the fossil's try under way, by call (a choice over frames, ToLaD#631); emptied at each fossil's end. */
  private readonly scanSaves = new Map<string, { done: boolean; dir: number; i: number; rows: number; rlo: number; out: number[]; open: Uint8Array; work: number }>();
  /** When (performance.now()) a choice over frames stops for this frame (tipLabels; clearScan reads it), Infinity at once. */
  private scanUntil = Infinity;
  /**
   * clearScan's run of strands from..to (to not included; drawn order, that way: dir), none an own column on rows rlo..r1: on each open row, the first of them
   * past what is left in `out` (all are there, in their parents' columns, in drawn order) closes it, bisected; tipWork counts the rows' reads up to it, or the
   * whole run's, as a strand at a time. Returns `to`.
   */
  private runPast(from: number, to: number, dir: number, p0: number, rlo: number, r1: number, sy: number, out: number[], scr: number): number {
    const C = this.clearRows;
    const open = C.open;
    const E = (to - from) * dir;
    const past = (q: number, row: number) => {
      const j = this.colAt(from + q * dir, row, sy);
      return dir < 0 ? C.buf[j + 1] + scr <= out[0] : C.buf[j] + scr >= out[out.length - 1];
    };
    for (let r = rlo; r <= r1; r++) {
      if (!open[r]) continue;
      if (!past(E - 1, p0 + r)) {
        this.tipWork += E;
        continue;
      }
      let lo = -1;
      let hi = E - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (past(m, p0 + r)) hi = m;
        else lo = m;
      }
      this.tipWork += hi + 1;
      open[r] = 0;
    }
    return to;
  }
  /** Strand i on world row p (clearRows, kept): its column's [a, z] (screen x less the pan's) and whether it is its own column there (a parent column's stretch is no column), at buf[j..j + 2]. */
  private colAt(i: number, p: number, sy: number): number {
    const C = this.clearRows;
    const S = (this.fan.tess.fold as Steady).strands;
    const key = p * S.length + i;
    let j = C.at.get(key);
    if (j === undefined) {
      const b = S[i];
      const y = p / sy;
      const y1 = (p + 1) / sy;
      const ys = Math.max(y, b.tipY);
      const w = laneW(b, ys);
      let l = leftAt(b, ys, w);
      let [r2, own] = [l + w, ys < b.splitY && w > 0];
      // (Its own column inside the band, where its shape's features fall (its own of Tess.bounds': its population's history points, its peel's steps, its split), as
      // drawn: between them its edges are as smooth as a row's px.)
      const ye = Math.min(y1, b.splitY);
      if (ye > ys) {
        const B = this.ownFeatures(b);
        let q = lowerBound(B, ys);
        for (; q < B.length && B[q] < ye; q++) {
          const yq = B[q] > ys ? B[q] : ys;
          const wq = laneW(b, yq);
          const lq = leftAt(b, yq, wq);
          if (wq > 0) [l, r2, own] = [own ? Math.min(l, lq) : lq, own ? Math.max(r2, lq + wq) : lq + wq, true];
        }
        if (b.splitY < y1) {
          const yq = b.splitY - (b.splitY - ys) * 1e-9;
          const wq = laneW(b, yq);
          const lq = leftAt(b, yq, wq);
          if (wq > 0) [l, r2, own] = [own ? Math.min(l, lq) : lq, own ? Math.max(r2, lq + wq) : lq + wq, true];
        }
      }
      if (C.len + 3 > C.buf.length) {
        const g = new Float64Array(C.buf.length * 2);
        g.set(C.buf);
        C.buf = g;
      }
      j = C.len;
      C.buf[j] = l * this.cam.sx;
      C.buf[j + 1] = r2 * this.cam.sx;
      C.buf[j + 2] = own ? 1 : 0;
      C.len += 3;
      C.at.set(key, j);
    }
    return j;
  }
  /** clearIn's strands on the world's rows at a zoom and layout: row * strands + strand -> [a, z, own column] at buf[j..j + 2], a and z its column's edges, world x times the zoom (screen x less the pan's). */
  private readonly clearRows = { sx: NaN, sy: NaN, lay: null as Float64Array | null, now: null as Float64Array | null, at: new Map<number, number>(), buf: new Float64Array(3 << 12), len: 0, open: new Uint8Array(256) };

  /** Takes [a, z] out of the stretches in `out` ([from, to] pairs, in order), keeping the pieces at least `min` wide. */
  private cutOut(out: number[], a: number, z: number, min: number): void {
    const len = out.length;
    for (let j = 0; j < len; j += 2) {
      const f = out[j];
      const t = out[j + 1];
      if (z <= f || a >= t) out.push(f, t);
      else {
        if (a - f >= min) out.push(f, a);
        if (t - z >= min) out.push(z, t);
      }
    }
    out.copyWithin(0, len);
    out.length -= len;
  }

  /**
   * This frame's labels under `?labels=groups` (ToLaD#417, #440): which groups comes from the zoom alone (coverAt); a pan
   * changes which of them are on screen, never which they are. Of that list, each group with its branch on screen has a
   * label: its picture at its branch's youngest row, "now" for anyone living, inside its branch's part on screen (slide.ts placeSlots), so a wide group
   * stays on screen. Two places have none, neither deciding the cut: at the side, a group going off an edge with too little left to stand
   * beside the next one in gives way (keepOnScreen: all of it within GROUP_D + a picture's half of that edge); at the foot, a fossil group
   * whose tips are under the row a picture fits on (`fit`).
   * One label as anywhere: name pill over picture, a tap on either going to the group's
   * own frame, and over it, for more than one branch, the hairline around them, the first's left edge to the last's right (LabelSpot.over, drawn on the old view only).
   */
  private groupLabels(T: CutTerritories, row: number): CutLabels {
    const out: CutLabels = { spots: [], groups: new Map(), pics: [], items: [], all: [], names: [] };
    this.picSpots = out.pics;
    const X = (x: number) => this.toScreen(x, 0)[0];
    const Y = (y: number) => this.toScreen(0, y)[1];
    const Wy = (y: number) => this.toWorld(0, y)[1];
    const r0 = PIC_D / 2;
    const bottom = this.h - LABEL_BOTTOM_PX + 30;
    const here: { g: CoverGroup; d0: number; fit: number }[] = [];
    const wins: [number, number][] = [];
    for (const g of this.coverAt(T, this.cam.sx)) {
      const [a, b] = [X(g.a), X(g.b)];
      if (b < 0 || a > this.w) continue;
      // (Turned, every label on the one line, whoever's branch ended earlier: labelBand. Upright, held on the row, but its picture no older than its branch's start, the fork it
      // splits from its sister at, as gapLabels': past that it leaves with its branch, a sticky header stopping at its section's end, and off the screen's top it has none.)
      const d0 = this.flip ? row : Math.min(Math.max(Y(g.wy) - PIC_LIFT - PIC_ROOM, row), Y(g.lv.b ? g.lv.b.splitY : g.lv.v.yBot) - PIC_ROOM);
      if (d0 + PIC_ROOM < 0) continue;
      const fit = this.flip ? 1 : clamp01((bottom - (d0 + PIC_ROOM + PIC_LIFT)) / 30);
      if (!(fit > 0)) continue;
      here.push({ g, d0, fit });
      wins.push([a, b]);
    }
    const { first: from, slots } = keepOnScreen(wins, r0, this.w - r0, GROUP_D);
    const list = here.slice(from, from + slots.length);
    const xs = placeSlots(slots, list.map((_, i) => i), GROUP_D);
    const { cap } = this.labelBand();
    const half = LABEL_PILL / 2;
    list.forEach(({ g, d0, fit }, i) => {
      const x = xs[i];
      const slot = slots[i];
      const { lv } = g;
      const face = lv.b ?? groupFace(lv.v) ?? lv.v.strands[0];
      const text = this.pillText(lv.b ? levelText(lv.b) : groupName(this.fan, lv.v), cap - 2 * LABEL_PAD);
      const y1 = d0 + PIC_ROOM - PIC_D - LABEL_UNDER;
      const key = `g${g.k}`;
      const s: LabelSpot = { key, id: key, place: 'tip', text, rank: [0, slot.hi - slot.lo, g.k], x, y1, box: [x - half, y1 - this.nameWidth(text) - 2 * LABEL_PAD, x + half, y1], fit, plus: 0, pic: face };
      if (lv.b) s.b = lv.b;
      else Object.assign(s, { v: lv.v, fam: lv.v });
      // (Its branches, as a cut label's: in the gap under its picture. One branch, none.)
      const foot = d0 + PIC_ROOM + PIC_LIFT / 2;
      const ends = T.reach(g.f, g.l, Wy(foot));
      if (ends && ends[1] > ends[0]) s.over = [X(ends[2]), X(ends[3]), foot];
      out.spots.push(s);
      out.pics.push({ x, y: d0 + PIC_ROOM - PIC_D / 2, i, lv, face, held: true });
    });
    return out;
  }

  /**
   * This frame's labels (ToLaD#358, research/scalable-tree.md §3): one cut through the tree at the room a label reserves
   * (PIC_ROOM, what frames and taps go by), one label per item: top to bottom its name pill (ToLaD#373, Ita: "so that they
   * dont cover the branches"), its picture (PIC_D across, at the room's foot), the gap its "+x" hairline runs in, the
   * item's youngest tip: one rigid unit, the pill always right on the picture, the room on its tip or held on the band's row (`row`, labelBand) above it,
   * over one x (faceX), inside the item's territory over the rows the unit may take (Territories.over: the row's lineages
   * split x between them, a lineage keeping its place the band's height over its tip), whatever name it carries, so
   * labels of different items never meet, by construction. With "now" on screen nothing of a label on a living item lies
   * over the branches. The label names the most populous clade or species the item stands
   * for (CutTerritories.nameOf), its picture that one's most populous living species (a placeholder disc where it has
   * no photo), its "+x" the item's other species. It stays, sliding off with its territory, until it is wholly off the
   * screen's edge. `whole`: over the whole tree, nothing culled for the screen (tests).
   */
  private cutLabels(T: CutTerritories, row: number, whole = false, win?: [number, number]): CutLabels {
    const half = LABEL_PILL / 2;
    const X = (x: number) => this.toScreen(x, 0)[0];
    const Y = (y: number) => this.toScreen(0, y)[1];
    const Wy = (y: number) => this.toWorld(0, y)[1];
    const left = whole ? -Infinity : LABEL_AXIS_X;
    const right = whole ? Infinity : this.w;
    // (The whole screen, the axis's strip too: a label stays inside its territory, so any label on screen is of a territory that meets it.)
    const vx0 = win ? win[0] : whole ? -Infinity : this.toWorld(0, 0)[0];
    const vx1 = win ? win[1] : whole ? Infinity : this.toWorld(right, 0)[0];
    const sx = this.cam.sx;
    const spots: LabelSpot[] = [];
    const pics: CutLabels['pics'] = [];
    const shown: CutItem[] = [];
    const groups = new Map<string, FanBranch[][]>();
    const bottom = whole ? Infinity : this.h - LABEL_BOTTOM_PX + 30;
    // (A lineage keeps its place over its tip as high as a label reaches: a label's rows above "now" have no column to bound it.)
    const { cap } = this.labelBand();
    const ghost = (PIC_LIFT + PIC_ROOM + LABEL_UNDER + cap) / this.cam.sy;
    /**
     * An item's centre (screen x) for a box `d` wide: at `cx` (screen x), the territory [x0, x1] (world) only bounding
     * it, a function of the world alone, so a pan moves it 1:1 and it leaves with its branch (ToLaD#373, Ita: "the label
     * shouldnt move when its showing just one branch"). `held` (a label of several branches, none of which is its
     * place): on screen as well, where the territory's part on screen holds it.
     */
    const placeX = (x0: number, x1: number, d: number, cx: number, held: boolean): number => {
      const l = X(x0) + d / 2;
      const r = X(x1) - d / 2;
      let x = cx;
      if (held) {
        const lo = Math.max(l, left + d / 2);
        const hi = Math.min(r, right - d / 2);
        x = lo <= hi ? Math.min(Math.max(cx, lo), hi) : Math.min(Math.max(cx, hi), lo);
      }
      return Math.min(Math.max(x, l), r);
    };
    /**
     * Item r's room's top (screen y; its picture at the room's foot): its unit stands on the youngest tip of its head climbed (CutTerritories.whole:
     * a clade's own, whether it is one item or her daughter with her sisters riding on her), PIC_LIFT over it, held on
     * the band's row when the tip is less than that under it. A fixed offset from the tip: the time zoom and pan move
     * the unit rigidly, and nothing in it depends on the branch's part on screen or on the name it carries.
     */
    const tops = new Map<number, number>();
    const roomTop = (r: Ref): number => {
      const k = T.whole(r.head, r.f, r.l);
      let d0 = tops.get(k);
      if (d0 === undefined) tops.set(k, (d0 = Math.max(Y(T.youngOf(k)) - PIC_LIFT - PIC_ROOM, row)));
      return d0;
    };
    // (A label's rows: the band a pill may take over its room, and the room's, for every name alike.)
    const rows: RowsOf = (r) => {
      const d0 = roomTop(r);
      return [Wy(d0 - LABEL_UNDER - cap), Wy(d0 - LABEL_UNDER), Wy(d0), Wy(d0 + PIC_ROOM)];
    };
    /**
     * Item it's label's place (screen x) before its territory and the screen bound it: its picture's species' column at
     * "now", walked up from that species through the item's clades it is in to the first whose territory holds the
     * label (each over its own label's rows, as the cut tries it), clamped into that; each narrower one on the way
     * gives its middle. A clade starts to fit, and is cut off as an item of its own, when its territory is just the
     * label's width: the place is its middle on both sides of the cut, so a label moves with the zoom continuously
     * through a split (ToLaD#333's handoff, #358; exactly where territories nest, under widest rooms).
     */
    const cell: [number, number] = [0, 0];
    const faceX = (it: CutItem, face: FanBranch): number => {
      const { index, first, last } = T.t;
      let cx = X(groupCentre({ b: face }));
      let r = T.t.refOf(~face.index);
      for (let u: FanNode | null = face.node; ; ) {
        T.t.over(r, rows, ghost, cell);
        if (cell[1] >= cell[0]) {
          const l = X(cell[0]) + PIC_ROOM / 2;
          const h = X(cell[1]) - PIC_ROOM / 2;
          if (l <= h) return Math.min(Math.max(cx, l), h);
          cx = (l + h) / 2;
        }
        const j = u ? index.get(u) : undefined;
        if (!u || j === undefined || first[j] < it.f || last[j] > it.l) return cx;
        r = T.t.refOf(j);
        u = u.parent;
      }
    };
    const cut = T.t.cut(sx, PIC_ROOM, vx0, vx1, rows, ghost);
    for (const it of cut) {
      // (Only the root, before anything fits, does not hold its label.)
      if (!it.fits) continue;
      const d0 = roomTop(it);
      if (d0 > this.h && !whole) continue;
      const fit = clamp01((bottom - (d0 + PIC_ROOM + PIC_LIFT)) / 30);
      if (!(fit > 0)) continue;
      const name = T.nameOf(it);
      // (A "+x" at the middle of its branches at its foot, ToLaD#368, clamped into its territory as any; a species' at
      // its face's place. Its foot: in the gap under its picture, ToLaD#373.)
      const foot = d0 + PIC_ROOM + PIC_LIFT / 2;
      const span = name.hid.length ? T.reach(it.f, it.l, Wy(foot)) : null;
      // (One branch, a species or an item with one strand at its foot: it stays with that branch; several: held on screen.)
      const one = !name.hid.length || (!!span && span[1] <= span[0]);
      const x = placeX(it.x0, it.x1, PIC_ROOM, span ? X((span[0] + span[1]) / 2) : faceX(it, name.face), !one);
      // (Wholly off the screen's edge, and only then: until there it slides off with its branch or its territory.)
      if (!whole && (x + PIC_ROOM / 2 < 0 || x - PIC_ROOM / 2 > this.w)) continue;
      const key = `c${it.f}:${it.l}`;
      if (name.hid.length) groups.set(key, name.hid);
      // (Its pill right on its picture, the "+x" chip whole, the name cut to what is left of the cap.)
      const plus = this.plusPx(name.hid.length);
      const text = this.pillText(name.text, cap - 2 * LABEL_PAD - plus);
      const y1 = d0 + PIC_ROOM - PIC_D - LABEL_UNDER;
      const s: LabelSpot = { key, id: key, run: [it.f, it.l], place: 'tip', text, rank: [0, it.x1 - it.x0, it.head], x, y1, box: [x - half, y1 - this.nameWidth(text) - 2 * LABEL_PAD - plus, x + half, y1], fit, plus, pic: name.face };
      // (What it opens, its head climbed: the clade or species of the tree it is; a tap on it, name, picture or "+x",
      // goes into the item itself, tapItem, ToLaD#359.)
      const k = T.whole(it.head, it.f, it.l);
      const lv: Level = k < 0 ? { b: T.t.strands[~k] } : { v: T.t.nodes[k] };
      if (lv.b) s.b = lv.b;
      else Object.assign(s, { v: lv.v, fam: lv.v });
      if (span && span[1] > span[0]) s.over = [X(span[2]), X(span[3]), foot];
      spots.push(s);
      pics.push({ x, y: d0 + PIC_ROOM - PIC_D / 2, i: pics.length, lv, face: name.face, run: [it.f, it.l], held: !one });
      shown.push(it);
    }
    if (!whole) this.picSpots = pics;
    // (The second tier on the frame drawn only: taps and frames ask of the pictures' labels alone.)
    const names: LabelSpot[] = [];
    if (whole || win) return { spots, groups, pics, items: shown, all: cut, names };
    /**
     * The names alone (ToLaD#396): the cut again at a disc's width, on the same rows, so its pieces are inside the
     * items and inside their own territories. Each piece but the one carrying its item's picture is a candidate: its
     * disc stands where any stands in the unit, its pill the same gap over it, over the middle of its branches. Greedy placement, most individuals alive first, against the
     * pictures with their pills and the names already placed (the slider model: a name of several branches slides
     * inside its territory to the nearest free stretch, a name of one stays on its branch); what has no free place is
     * not drawn. Its species leave its item's "+x" and go on its own. It comes in as its free stretch opens: a function
     * of the camera alone, so a pinch fades it instead of popping it.
     */
    const boxes: (readonly number[])[] = [...spots.map((s) => s.box), ...pics.map(picBox)];
    const r0 = PIC_D / 2;
    const pieces: { it: CutItem; o: CutItem; alive: number }[] = [];
    let q = 0;
    for (const it of T.t.cut(sx, PIC_D, vx0, vx1, rows, ghost, T.t.terr)) {
      while (q < cut.length && cut[q].l < it.f) q++;
      const o = cut[q];
      // (A piece not inside one item, which a fossil riding differently can make, stays with the pictures' "+x".)
      if (!o || !it.fits || o.f > it.f || o.l < it.l) continue;
      const fi = T.nameOf(o).face.index;
      if (fi >= it.f && fi <= it.l) continue;
      let alive = 0;
      for (const p of it.parts) alive += T.aliveOf(p);
      pieces.push({ it, o, alive });
    }
    pieces.sort((a, b) => b.alive - a.alive || a.it.f - b.it.f);
    const named = new Map<CutItem, [number, number][]>();
    for (const { it, o } of pieces) {
      const d0 = roomTop(it);
      if (d0 > this.h) continue;
      const y1 = d0 + PIC_ROOM;
      const fit = clamp01((bottom - (y1 + PIC_LIFT)) / 30);
      if (!(fit > 0)) continue;
      const name = T.nameOf(it);
      const foot = y1 + PIC_LIFT / 2;
      const span = name.hid.length ? T.reach(it.f, it.l, Wy(foot)) : null;
      const one = !name.hid.length || (!!span && span[1] <= span[0]);
      let x = placeX(it.x0, it.x1, PIC_D, span ? X((span[0] + span[1]) / 2) : X(groupCentre({ b: name.face })), !one);
      if (x + r0 < 0 || x - r0 > this.w) continue;
      const plus = this.plusPx(name.hid.length);
      const text = this.pillText(name.text, cap - 2 * LABEL_PAD - plus);
      const pillFoot = y1 - PIC_D - LABEL_UNDER;
      const y0 = pillFoot - this.nameWidth(text) - 2 * LABEL_PAD - plus;
      // (Where its centre is free of what stands across its rows, in its territory: the free stretch nearest its place.)
      const lo = one ? X(it.x0) + r0 : Math.max(X(it.x0) + r0, left + r0);
      const hi = one ? X(it.x1) - r0 : Math.min(X(it.x1) - r0, right - r0);
      const blocks = boxes.filter((b) => b[1] < y1 && b[3] > y0).map((b) => [b[0] - r0, b[2] + r0]).sort((p, r) => p[0] - r[0]);
      let [g0, g1, gd] = [0, -1, Infinity];
      let from = lo;
      for (let i = 0; i <= blocks.length; i++) {
        const to = i < blocks.length ? Math.min(blocks[i][0], hi) : hi;
        if (to >= from) {
          const d = Math.max(from - x, x - to, 0);
          if (d < gd) [g0, g1, gd] = [from, to, d];
        }
        if (i < blocks.length) from = Math.max(from, blocks[i][1]);
      }
      // (One branch: only at its own place, so a pan keeps it on its branch. Several: slid along the free stretch.)
      if (gd === Infinity || (one && gd > 0)) continue;
      if (!one) x = Math.min(Math.max(x, g0), g1);
      const clear = one ? 2 * Math.min(x - g0, g1 - x) : g1 - g0;
      const box: LabelSpot['box'] = [x - r0, y0, x + r0, y1];
      boxes.push(box);
      const key = `n${it.f}:${it.l}`;
      if (name.hid.length) groups.set(key, name.hid);
      const s: LabelSpot = { key, id: key, run: [it.f, it.l], place: 'tip', text, rank: [1, it.x1 - it.x0, it.head], x, y1: pillFoot, box, fit: fit * clamp01(clear / LABEL_UNDER), plus, pic: name.face };
      const k = T.whole(it.head, it.f, it.l);
      const lv: Level = k < 0 ? { b: T.t.strands[~k] } : { v: T.t.nodes[k] };
      if (lv.b) s.b = lv.b;
      else Object.assign(s, { v: lv.v, fam: lv.v });
      s.disc = { y: y1 - r0, lv };
      if (span && span[1] > span[0]) s.over = [X(span[2]), X(span[3]), foot];
      names.push(s);
      const r = named.get(o);
      if (r) r.push([it.f, it.l]);
      else named.set(o, [[it.f, it.l]]);
    }
    // (Every species counted once: what a name now names leaves its item's "+x". The pill keeps its size, its chip's count smaller.)
    for (const [o, runs] of named) {
      const key = `c${o.f}:${o.l}`;
      const hid = groups.get(key);
      if (!hid) continue;
      const left = hid.filter(([b]) => !runs.some(([f, l]) => b.index >= f && b.index <= l));
      if (left.length) groups.set(key, left);
      else groups.delete(key);
    }
    return { spots, groups, pics, items: shown, all: cut, names };
  }

  /** The labels' and brackets' work per frame (ms, labelsNow; the pictures' and fades' in drawLabels not counted). */
  readonly labelMs: number[] = [];
  /** ...and with drawLabels' (the fades, the pictures, the "+x", the pills drawn) and the pinned rows'. */
  readonly labelAllMs: number[] = [];

  /**
   * The parent columns below each split (the stem below the oldest): their
   * daughters' strands side by side with no gaps; a dark backdrop under each,
   * so a column reads as one without seams passing for lanes. It follows the
   * column's curve where it peels off its parent (chords a few px tall).
   */
  /** drawStem's heights, pooled. */
  private stemYs: number[] = [];
  /** drawStem's nodes (Lod.stemNodes), pooled. */
  private stemWalk = { at: new Int32Array(256), n: 0 };
  private drawStem(lod: Lod | null = null): void {
    const c = rgb01(this.gl ? mix(GRAY, '#131c19', 0.86) : GRAY);
    const cam = this.camera;
    const wTop = cam.worldY(-8);
    const wBot = cam.worldY(this.h + 8);
    const nodes = this.fan.nodes;
    const ys = this.stemYs;
    const steady = this.fan.tess.fold instanceof Steady ? this.fan.tess.fold : null;
    const corners = !!steady && forkMode() !== 'peel';
    const gray = grayOn();
    // (Only the nodes it may draw, ToLaD#502: none inside a merged clade, none with no gray in it (gray off), none off
    // the screen's heights, from a walk down to the merged clades; in the order of fan.nodes from the end, as ever.)
    const walk = lod && lodIndexOn() ? this.stemWalk : null;
    if (walk) lod!.stemNodes(gray, wTop, wBot, walk);
    // (A column with no count in it is its dashed line, ToLaD#565: no backdrop its width.)
    const dashK = unknownLook() === 'dashed';
    for (let q = 0, n = walk ? walk.n : nodes.length; q < n; q++) {
      const ni = walk ? walk.at[q] : nodes.length - 1 - q;
      const v = nodes[ni];
      if (!walk && (lod?.hidden(v) || (!gray && !cladeAllGray(v)))) continue;
      if (dashK && allUnknown(this.fan, v)) continue;
      const ya = Math.max(v.y, wTop);
      // (Its peel no whole ribbon, ToLaD#377: the backdrop stops where its column does.)
      const cutH = corners ? steady!.footCut(ni, this.cam.sx, this.cam.sy) : 0;
      const yb = Math.min(v.yBot - cutH, wBot);
      if (!(yb > ya)) continue;
      // (A stem going to a line, ToLaD#402: its backdrop goes with it.)
      const alpha = corners ? steady!.stemAt(ni, this.cam.sx, this.cam.sy) : 1;
      if (!(alpha > 0)) continue;
      // Straight below its peel: one piece; the peel in chords.
      const peel = v.leanY;
      ys.length = 0;
      ys.push(ya);
      if (peel > ya && peel < yb && !this.fan.tess.fold) ys.push(peel);
      // (Folded, fold.ts: the column moves with its neighbours' widths at every height: chords all the way.)
      const p0 = this.fan.tess.fold ? ya : Math.max(ya, peel);
      if (yb > p0) {
        const n = Math.min(400, Math.max(1, Math.ceil(((yb - p0) * this.cam.sy) / 4)));
        for (let i = 1; i < n; i++) ys.push(p0 + ((yb - p0) * i) / n);
      }
      ys.push(yb);
      const n = ys.length - 1;
      const xs = this.stemXs.length > n ? this.stemXs : (this.stemXs = new Float64Array(2 * n + 2));
      const sy = this.stemSy.length > n ? this.stemSy : (this.stemSy = new Float64Array(2 * n + 2));
      for (let i = 0; i <= n; i++) {
        xs[i] = cam.screenX(nodeLeftAt(v, ys[i]));
        sy[i] = cam.screenY(ys[i]);
      }
      const w = v.width * this.cam.sx;
      for (let i = 0; i < n; i++) {
        const l0 = xs[i];
        const t = sy[i];
        const l1 = xs[i + 1];
        const b = sy[i + 1];
        if (!(b > t) || Math.max(l0, l1) > this.w + 8 || Math.min(l0, l1) + w < -8) continue;
        if (this.gl) this.gl.under.push(l0, t, l0 + w, b, c[0], c[1], c[2], alpha, l1 - l0, l1 - l0);
        else {
          this.ctx.fillStyle = `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${alpha})`;
          this.ctx.beginPath();
          this.ctx.moveTo(l0, t);
          this.ctx.lineTo(l0 + w, t);
          this.ctx.lineTo(l1 + w, b);
          this.ctx.lineTo(l1, b);
          this.ctx.fill();
        }
      }
    }
  }

  /** The stem fades out over its last stretch (from STEM_FADE_MA down to the bottom of the world): nothing ends abruptly. */
  /**
   * Folded (the carnivores, ToLaD#210): the order's stem below its start is no slab of its founders down to the
   * bottom of the world (its width there is the founders', its grey their lines that ended, not the order's): it
   * fades out over STEM_END_PX below the root, and one thin line, the order's lineage, goes on down to the bottom.
   */
  private drawStemFade(): void {
    const f = this.fan;
    const folded = !!f.tess.fold;
    const [, yr] = this.toScreen(0, f.root.y);
    const [, ya] = folded ? [0, yr] : this.toScreen(0, f.time.y(STEM_FADE_MA));
    const [, yBot] = this.toScreen(0, f.trunkBottom.y);
    const yb = folded ? Math.min(yBot, ya + STEM_END_PX) : yBot;
    if (yBot < 0 || ya > this.h) return;
    const ctx = this.ctx;
    const g = ctx.createLinearGradient(0, ya, 0, yb);
    g.addColorStop(0, 'rgba(11,19,17,0)');
    g.addColorStop(1, BG);
    ctx.fillStyle = g;
    const t = Math.max(-8, ya);
    const b = Math.min(this.h + 8, yb + 2);
    if (b > t) ctx.fillRect(0, t, this.w, b - t);
    if (!folded) return;
    // (Below the fade: the ground, and the lineage's line from the root's centre down, itself fading out at the bottom.)
    const t2 = Math.max(-8, yb + 2);
    const b2 = Math.min(this.h + 8, yBot + 2);
    if (b2 > t2) {
      ctx.fillStyle = BG;
      ctx.fillRect(0, t2, this.w, b2 - t2);
    }
    const cx = this.toScreen(nodeLeftAt(f.root, f.root.y) + f.root.width / 2, 0)[0];
    if (cx < -4 || cx > this.w + 4) return;
    const [, yf] = this.toScreen(0, f.time.y(STEM_FADE_MA));
    const l0 = Math.max(-8, yr);
    const l1 = Math.min(this.h + 8, yBot);
    if (!(l1 > l0)) return;
    const lg = ctx.createLinearGradient(0, Math.max(yr, yf), 0, yBot);
    lg.addColorStop(0, LINEAGE);
    lg.addColorStop(1, 'rgba(11,19,17,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(cx - 0.75, l0, 1.5, l1 - l0);
  }

  /**
   * Fill a ribbon between offsets a(p) and b(p) (world width units along the
   * left normal, scaled by the width zoom), at least minPx thick (negative:
   * towards the right). The polygon is clipped to the screen in float64 before
   * it reaches the canvas, which mishandles coordinates far off screen.
   */
  private ribbon(pts: LanePts, a: (i: number) => number, bOff: (i: number) => number, minPx = 0): void {
    const k = this.cam.sx;
    const xs: number[] = [];
    const ys: number[] = [];
    // (The lanes run down the screen: their normal is (-1, 0).)
    for (let i = 0; i < pts.n; i++) {
      const off = a(i) * k;
      xs.push(pts.x[i] - off);
      ys.push(pts.y[i]);
    }
    for (let i = pts.n - 1; i >= 0; i--) {
      const ao = a(i) * k;
      const bo = bOff(i) * k;
      const off = minPx >= 0 ? Math.max(bo, ao + minPx) : Math.min(bo, ao + minPx);
      xs.push(pts.x[i] - off);
      ys.push(pts.y[i]);
    }
    const [cx, cy] = clipPoly(xs, ys, -8, -8, this.w + 8, this.h + 8);
    if (cx.length < 3) return;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(cx[0], cy[0]);
    for (let i = 1; i < cx.length; i++) ctx.lineTo(cx[i], cy[i]);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * One species' strand bundle, drawn whole from the bottom of the world
   * up through the parent columns of the splits it passes and its own column
   * to its tip. A parent column is just its daughters' strands side by side
   * (widths adding up to its width), its green one prefix across them.
   *
   * Smooth curves (layout.ts): its slices of the parent columns, its peel off
   * each fork along an S-curve, its column about its centre line; sampled
   * at world-fixed heights a few px apart on screen (lanePoints), straight
   * chords between them.
   */
  private drawStrand(b: FanBranch): void {
    const yb = this.fan.trunkBottom.y;
    const cam = this.camera;
    const ayTip = cam.screenY(b.tipY);
    const byBot = cam.screenY(yb);
    if (byBot < 0 || ayTip > this.h) return;
    // Wholly left or right of the screen (zoomed in, most strands are): nothing to sample.
    const sTop = cam.worldY(-20);
    const sBot = cam.worldY(this.h + 20);
    // (Off to one side over the whole span, known from the rooms' bounds before its rows are read, ToLaD#502.)
    const sf = this.fan.tess.fold;
    const xm = (this.w / 2 + 13) / this.cam.sx;
    if (sf instanceof Steady && sf.offSide(b.index, sTop, sBot, this.cam.cx - xm, this.cam.cx + xm)) return;
    const xr = this.fan.tess.xRange(b, sTop, sBot);
    if (cam.screenX(xr[1]) < -12 || cam.screenX(xr[0]) > this.w + 12) return;
    const forks = sf instanceof Steady && forkMode() !== 'peel';
    if (forks) sf.strandForks(b.index, this.cam.sx, this.cam.sy, sTop, sBot, this.forkCuts);
    // (Its reach taken stretch by stretch (ToLaD#591): a path that steps across the screen at a split, from one side to the
    // other, meets it nowhere. The window is offSide's (and drawStrands' lod.see), widened by its lanes' reach past its
    // edge, its widest, and a dashed line's from its column's centre.)
    if (sf instanceof Steady) {
      const r = xm + Math.max(b.baseW, b.width) + this.dashReach(b);
      if (!sf.meets(b.index, sTop, sBot, this.cam.cx - r, this.cam.cx + r, forks ? this.forkCuts : NO_CUTS)) return;
    }
    const hw = b.width / 2;
    let pts = this.lanePoints(b, hw);
    if (pts.n < 2) return;
    if (forks && this.forkCuts.length) pts = this.cutForks(pts, (y) => leftAt(b, y) + hw);
    // The column's styled spans on screen ([top, bottom, dim]), clipped to it: none for most strands.
    // (A count nobody has drawn as one dashed line, ToLaD#565: no faint band, its dashed stretches on screen instead.)
    const dashed = b.sp.countUnknown && unknownLook() === 'dashed';
    let held = NO_HELD;
    if (!dashed)
      for (const [t, bt, d] of colSpansY(this.fan, b)) {
        const st = cam.screenY(t);
        const sb = cam.screenY(bt);
        if (sb > -20 && st < this.h + 20) (held === NO_HELD ? (held = []) : held).push([st, sb, d]);
      }
    const dash = dashed ? this.dashOn(strandDashes(this.fan, b)) : NO_DASH;
    // Its marked stretches on screen (ToLaD#615): [top, bottom, kind's index, share], each as fully as its name fits there.
    this.laneKinds = sf instanceof Steady ? this.kindsOn(b, sf) : NO_KIND;
    // As the strands fade in (twigs.ts), the lanes dim to a backdrop under them: the same
    // lanes, the same geometry, never a switch.
    // (Gray off, ToLaD#410: the gray stays on an extinct species' column, down to where it joins a line that lives.)
    if (grayOn()) this.drawLanes(pts, hw, held, true, dash);
    else this.drawLanesOff(pts, hw, held, allGray(b), allGray(b) ? cam.screenY(grayFoot(b.node, b.splitY)) : 0, dash);
    this.laneKinds = NO_KIND;
  }

  /** The marked stretches drawLanes is drawing (drawStrand's, on screen: [top, bottom, kind's index, share, key] each); none for a merged clade. */
  private laneKinds = NO_KIND;
  /** This frame's marked chords: [chord's index in the batch, its stretch's key] each (drawLanes). */
  private kindChords: number[] = [];
  /**
   * A marked chord whose stretch's name found no place this frame (a pill or a picture over all of it) loses its colour
   * before the batch goes to the GPU: no mark on the tree without its name (ToLaD#146, #436).
   */
  private unmarkKinds(): void {
    const C = this.kindChords;
    if (!C.length) return;
    const gl = this.gl as Partial<Batches> | null;
    const named = new Set(this.kindLast.map((m) => m.key));
    if (gl?.segs)
      for (let k = 0; k < C.length; k += 2)
        if (!named.has(C[k + 1])) {
          const o = C[k] * SEG_F + 13;
          gl.segs.f[o] %= 2;
        }
    C.length = 0;
  }
  private kindScr: number[] = [];
  /** px of each kind's name (KIND_FONT), measured once. */
  private kindW = new Map<EstKind, number>();
  kindWidth(kind: EstKind): number {
    let w = this.kindW.get(kind);
    if (w === undefined) {
      this.ctx.font = font(KIND_FONT);
      this.kindW.set(kind, (w = this.ctx.measureText(EST_KIND[kind].word).width));
    }
    return w;
  }
  /** Strand b's marked stretches on screen (ToLaD#615), each as fully as its name fits in its room and along it (kindShare); none off, or with the tree upright. */
  private kindsOn(b: FanBranch, sf: Steady): number[] {
    if (!this.flip || estLook() !== 'marked' || !estOnTree()) return NO_KIND;
    const ks = kindsOf(this.fan, b);
    if (!ks) return NO_KIND;
    const room = sf.rooms().R[b.index] * this.cam.sx;
    const cam = this.camera;
    const out = this.kindScr;
    out.length = 0;
    // (Its length where its name may stand, its own column's: placeKindNames'.)
    const birth = cam.screenY(columnBirth(b, sf));
    for (let j = 0; j < ks.spans.length; j++) {
      const s = ks.spans[j];
      const st = cam.screenY(s.top);
      const sb = cam.screenY(s.bot);
      if (sb < -20 || st > this.h + 20) continue;
      const share = kindShare(room, Math.min(sb, birth) - st, this.kindWidth(s.kind));
      if (share > 0) out.push(st, sb, s.idx, share, kindKey(b.index, j));
    }
    return out.length ? out : NO_KIND;
  }

  /** How far (world x) strand b's dashed line strays from its own lane: the most of its stretches' offsets (dashed.ts; 0 drawn as a band). */
  private dashReach(b: FanBranch): number {
    if (!b.sp.countUnknown || unknownLook() !== 'dashed') return 0;
    const s = strandDashes(this.fan, b);
    let r = 0;
    for (let k = 2; k < s.length; k += 3) if (s[k] !== DASH_SKIP && Math.abs(s[k]) > r) r = Math.abs(s[k]);
    return r;
  }

  private dashScr: number[] = [];
  /** A column's dashed stretches (dashed.ts, world [top, bottom, off]) on screen, those that meet it: their offsets in px. */
  private dashOn(spans: readonly number[]): number[] {
    if (!spans.length) return NO_DASH;
    const out = this.dashScr;
    out.length = 0;
    const cam = this.camera;
    for (let k = 0; k < spans.length; k += 3) {
      const t = spans[k] === -Infinity ? -Infinity : cam.screenY(spans[k]);
      const bt = cam.screenY(spans[k + 1]);
      const o = spans[k + 2];
      if (bt > -20 && t < this.h + 20) out.push(t, bt, o === DASH_SKIP ? o : o * this.cam.sx);
    }
    return out.length ? out : NO_DASH;
  }

  /**
   * Gray off (ToLaD#410, #444): a column with no gray in it, its silhouette the one with it on, so that anyone alive then is still shown.
   * All a living column's width is green; an extinct one (`ended`) is gray down to `foot` (screen y), where it joins a line that lives, and green below it: part of that line.
   */
  private drawLanesOff(pts: LanePts, hw: number, held: [number, number, number][], ended: boolean, foot: number, dash = NO_DASH): void {
    if (ended) {
      this.drawLanes(this.ptsAbove(pts, foot), hw, held, true, dash);
      pts = this.ptsBelow(pts, foot);
    }
    pts.f.fill(1, 0, pts.n);
    this.drawLanes(pts, hw, held, false, dash);
  }

  /** drawStrands' strands, by their place in fan.branches. */
  private strandsOn = new Int32Array(256);
  /**
   * The strands drawn one by one (those in no merged clade), then the merged clades, in their orders as ever; only those
   * that may show (ToLaD#502): the strands of the runs offSide's walk passed by whole are never asked, nor a merged
   * clade inside one of them (offSideRun's answer), nor the strands of a merged clade.
   */
  private drawStrands(lod: Lod | null): void {
    this.kindChords.length = 0;
    this.dashRows.clear(-24, this.h + 48);
    const B = this.fan.branches;
    const sf = this.fan.tess.fold;
    const cam = this.camera;
    const xm = (this.w / 2 + 13) / this.cam.sx;
    // (The clades whose strands are not asked: the merged ones, and those the window sees nothing of, ToLaD#591.)
    lod?.see(sf instanceof Steady ? sf : null, cam.worldY(-20), cam.worldY(this.h + 20), this.cam.cx - xm, this.cam.cx + xm, this.cam.sx, this.cam.sy);
    const off = lod && lodIndexOn() && sf instanceof Steady ? sf.offRunsOn(cam.worldY(-20), cam.worldY(this.h + 20), this.cam.cx - xm, this.cam.cx + xm) : null;
    if (!lod || !off) {
      for (const b of B) if (!lod || lod.cutOf(b.index) < 0) this.drawStrand(b);
      if (lod) for (let m = 0; m < lod.merged.length; m++) this.drawMerged(lod.merged[m], lod.mTop[m]);
      return;
    }
    const { runs: R, n: nR } = off;
    const S = B.length;
    const C = lod.cut.length;
    const pos = lod.bPos;
    let at = this.strandsOn;
    let c = 0;
    // (The runs between those passed by, each less its cut clades' strands: both lists ascending.)
    for (let r = 0; r <= nR; r++) {
      const a = r === 0 ? 0 : R[2 * r - 1] + 1;
      const b = r < nR ? R[2 * r] - 1 : S - 1;
      if (a > b) continue;
      let m = lod.cutFrom(a);
      for (let i = a; i <= b; ) {
        if (m < C && lod.cS0[m] <= i) {
          i = lod.cS1[m++] + 1;
          continue;
        }
        const stop = m < C ? Math.min(b, lod.cS0[m] - 1) : b;
        if (c + stop - i + 1 > at.length) {
          const n = new Int32Array(Math.max(2 * at.length, c + stop - i + 1));
          n.set(at.subarray(0, c));
          at = this.strandsOn = n;
        }
        for (; i <= stop; i++) at[c++] = pos[i];
      }
    }
    const on = at.subarray(0, c).sort();
    for (let q = 0; q < c; q++) this.drawStrand(B[on[q]]);
    // (Every merged clade but those inside one run passed by: before each run, those starting before it; in it, past those it holds.)
    const M = lod.merged.length;
    let m = 0;
    for (let r = 0; r < nR; r++) {
      for (; m < M && lod.mS0[m] < R[2 * r]; m++) this.drawMerged(lod.merged[m], lod.mTop[m]);
      m = lod.mergedFrom(R[2 * r + 1] + 1, m);
    }
    for (; m < M; m++) this.drawMerged(lod.merged[m], lod.mTop[m]);
  }

  private lod: Lod | null = null;
  /** The mammal level's merged clades at this frame's zoom (lod.ts), after applyFold; null at a level with no orders. */
  lodNow(): Lod | null {
    const f = this.fan.tess.fold;
    if (!f || !f.ordShare.length) return (this.lod = null);
    if (this.lod?.fan !== this.fan) this.lod = new Lod(this.fan);
    this.lod.update(f, this.cam.sx);
    return this.lod;
  }

  /** A merged clade (lod.ts): one ribbon over the grid's rows on screen, its extent the fold's, its green its strands' share of their widths (ToLaD#389). */
  private mergedPeels: number[] = [];
  private midRows: number[] = [];
  /** (top: its top, Lod.top, kept by the Lod: drawStrands passes it.) */
  private drawMerged(v: FanNode, top = this.lod!.topOf(v)): void {
    const f = this.fan.tess.fold!;
    const H = f.gridH;
    if (!(H > 0)) return;
    const [, sTop] = this.toWorld(0, -20);
    const [, sBot] = this.toWorld(0, this.h + 20);
    const y0 = Math.max(top, sTop);
    const y1 = Math.min(this.fan.trunkBottom.y, sBot);
    if (!(y1 > y0)) return;
    const i0 = v.strands[0].index;
    const i1 = v.strands[v.strands.length - 1].index;
    // (Off to one side over the whole span, known from the rooms' bounds before any row is read, ToLaD#502.)
    const xm = (this.w / 2 + 13) / this.cam.sx;
    if (f instanceof Steady && f.offSideRun(i0, i1, sTop, sBot, this.cam.cx - xm, this.cam.cx + xm)) return;
    const k0 = Math.ceil(y0 / H);
    const k1 = Math.floor(y1 / H);
    const pts = this.lanePts;
    pts.n = 0;
    const ext = this.mergedExt;
    let lo = Infinity;
    let hi = -Infinity;
    const cam = this.camera;
    const push = (k: number, y: number, l: number, r: number, g = this.lod!.greenShareAt(v, k, H)) => {
      const w = Math.max(0, r - l);
      const px = cam.screenX(l);
      lo = Math.min(lo, px);
      hi = Math.max(hi, px + w * this.cam.sx);
      const inset = Math.min(RIBBON_INSET_PX, (w * this.cam.sx) / 4);
      pts.push(px + inset, cam.screenY(y), w - (2 * inset) / this.cam.sx, g);
    };
    // (Its rows kept in world units while the layout and grid stand, ribbons.ts, ToLaD#502: no strand walked a frame.)
    const rows = this.ribbons.of(f, this.lod!, v, i0, i1);
    const row = (k: number, y: number) => {
      const [l, r] = rows.row(k, ext);
      push(k, y, l, r, rows.green(k));
    };
    // (`forks: peel`, ToLaD#461: each peel its own heights, fixed fractions of it, never the rows': rows ~8 px apart cut a
    // shorter peel to a chord from wherever they fell, and every grid step of a pinch moved it, by up to its whole width.)
    const P = this.mergedPeels;
    if (f instanceof Steady && forkMode() === 'peel') f.peelsOn(v, y0, y1, P);
    else P.length = 0;
    const fine = !P.length;
    const tol = CHORD_TOL_PX / this.cam.sx;
    // (Off screen to the side, known from its kept rows' hull: no points made.)
    if (!P.length) {
      const [xl, xr] = rows.hull(k0, y1 > k1 * H ? Math.min(k1 + 1, Math.ceil(y1 / H)) : k1, ext);
      if (!(xr >= xl) || cam.screenX(xr) < -12 || cam.screenX(xl) > this.w + 12) return;
    }
    /** One peel from its foot up (those heights inside (y0, y1), and an end of the span that falls in it). */
    const peel = (s: number) => {
      const foot = P[s];
      const top = P[s + 1];
      const [lb, rb] = f.extent(i0, i1, foot / H, ext);
      const [lt, rt] = f.extent(i0, i1, top / H, ext);
      const n = peelSteps(Math.max(Math.abs(lt - lb), Math.abs(rt - rb)) * this.cam.sx);
      const at = (y: number) => {
        const u = ease((foot - y) / (foot - top));
        push(Math.ceil(y / H), y, lb + (lt - lb) * u, rb + (rt - rb) * u);
      };
      if (y1 < foot) at(y1);
      for (let q = 0; q <= n; q++) {
        const y = foot - ((foot - top) * q) / n;
        if (y < y1 && y > y0) at(y);
      }
      if (y0 > top) at(y0);
    };
    /** Between row k and the row under it, bottom up, the finer rows where its edges bend, under its top (Rows.between, ToLaD#647); green as row g's. */
    const bends = (k: number, g: number) => {
      const M = this.midRows;
      M.length = 0;
      rows.between(k, tol, M);
      for (let q = M.length - 1; q >= 0; q--) {
        const y = (k + M[q] / ROW_FINE) * H;
        if (!(y > y0)) break;
        const [l, r] = rows.fineRow(k, M[q], ext);
        push(g, y, l, r, rows.green(g));
      }
    };
    // (The rows, each peel at and under one before it; a row inside a peel is no point of it.)
    let s = 0;
    let done = Infinity;
    // (Bottom up, as lanePoints: its last point at its top, read off the row under it.)
    if (y1 > k1 * H && !(P.length && y1 <= P[0] && y1 >= P[1])) row(Math.min(k1 + 1, Math.ceil(y1 / H)), y1);
    for (let k = k1; k >= k0; k--) {
      const y = k * H;
      for (; s < P.length && P[s] >= y; s += 2) {
        peel(s);
        done = P[s + 1];
      }
      if (y < done) {
        if (fine && k < k1) bends(k, k);
        row(k, y);
      }
    }
    for (; s < P.length; s += 2) {
      peel(s);
      done = P[s + 1];
    }
    if (y0 < k0 * H && y0 < done) {
      if (fine) {
        // (Up to its top the same: the finer rows under it, and the one right under it at its top.)
        bends(k0 - 1, k0);
        const [l, r] = rows.fineRow(k0 - 1, Math.min(ROW_FINE, Math.ceil((y0 / H - k0 + 1) * ROW_FINE)), ext);
        push(k0, y0, l, r, rows.green(k0));
      } else row(k0, y0);
    }
    if (pts.n < 2 || hi < -12 || lo > this.w + 12) return;
    let out = pts;
    if (f instanceof Steady && forkMode() !== 'peel') {
      f.nodeForks(v, this.cam.sx, this.cam.sy, sTop, sBot, this.forkCuts);
      if (this.forkCuts.length) out = this.cutForks(pts, (y) => f.left(i0, y)! + RIBBON_INSET_PX / this.cam.sx);
    }
    // (A clade none of whose species has a count, ToLaD#565: one dashed line, as one such species'.)
    const dash = unknownLook() === 'dashed' ? this.dashOn(cladeDashes(this.fan, v)) : NO_DASH;
    // (Gray off, ToLaD#410: a ribbon with anyone living in it is a branch with living descendants, its gray goes, its fossils' with it.)
    if (grayOn()) this.drawLanes(out, 0, NO_HELD, true, dash);
    else {
      const ended = cladeAllGray(v);
      this.drawLanesOff(out, 0, NO_HELD, ended, ended ? cam.screenY(grayFoot(v.parent, v.yBot)) : 0, dash);
    }
  }

  private abovePts = new LanePts();
  /** Column points (bottom up) from screen height ys upwards. */
  private ptsAbove(pts: LanePts, ys: number): LanePts {
    const { x: X, y: Y, w: W, f: F, n } = pts;
    if (!(n > 0 && Y[0] > ys)) return pts;
    const out = this.abovePts;
    out.n = 0;
    let i = 0;
    while (i < n && Y[i] > ys) i++;
    if (i === n) return out;
    const u = (Y[i - 1] - ys) / (Y[i - 1] - Y[i]);
    out.push(X[i - 1] + (X[i] - X[i - 1]) * u, ys, W[i - 1] + (W[i] - W[i - 1]) * u, F[i - 1] + (F[i] - F[i - 1]) * u);
    for (; i < n; i++) out.push(X[i], Y[i], W[i], F[i]);
    return out;
  }

  private belowPts = new LanePts();
  /** Column points (bottom up) from screen height ys downwards. */
  private ptsBelow(pts: LanePts, ys: number): LanePts {
    const { x: X, y: Y, w: W, f: F, n } = pts;
    const out = this.belowPts;
    out.n = 0;
    for (let i = 0; i < n && Y[i] > ys; i++) {
      out.push(X[i], Y[i], W[i], F[i]);
      if (i + 1 < n && !(Y[i + 1] > ys)) {
        const u = (Y[i] - ys) / (Y[i] - Y[i + 1]);
        out.push(X[i] + (X[i + 1] - X[i]) * u, ys, W[i] + (W[i + 1] - W[i]) * u, F[i] + (F[i + 1] - F[i]) * u);
      }
    }
    return out;
  }

  /** The peels the column being drawn runs through that are no whole ribbons (Steady.strandForks), and the column's points cut at them. */
  private forkCuts: number[] = [];
  private cutPts = new LanePts();
  /**
   * Column points (bottom up) with its ribbon narrowed through each of forkCuts' peels (ToLaD#377): its width stands
   * for animals up to the peel's foot and from its top on, flat-ended; inside it is its ribbon's share about its middle,
   * nil at a corner, whose line drawCorners draws. x: the column's left at a height (world). Its positions are not touched.
   */
  private cutForks(pts: LanePts, x: (y: number) => number): LanePts {
    const out = this.cutPts;
    out.n = 0;
    const B = this.forkCuts;
    const k = this.cam.sx;
    const cam = this.camera;
    const { x: X, y: Y, w: W, f: F } = pts;
    let q = B.length - 3;
    let inside = false;
    for (let i = 0; i < pts.n; i++) {
      const y = Y[i];
      while (q >= 0) {
        const yw = inside ? B[q] : B[q + 1];
        const ys = cam.screenY(yw);
        if (y > ys) break;
        const t = B[q + 2];
        const below = Math.max(0, i - 1);
        const u = Y[below] > y ? Math.max(0, Math.min(1, (Y[below] - ys) / (Y[below] - y))) : 1;
        const w = W[below] + (W[i] - W[below]) * u;
        const g = F[below] + (F[i] - F[below]) * u;
        const xs = cam.screenX(x(yw));
        if (inside) out.push(xs + (w * (1 - t) * k) / 2, ys, w * t, g);
        out.push(xs, ys, w, g);
        if (!inside) out.push(xs + (w * (1 - t) * k) / 2, ys, w * t, g);
        else q -= 3;
        inside = !inside;
      }
      if (inside) {
        const t = B[q + 2];
        out.push(X[i] + (W[i] * (1 - t) * k) / 2, y, W[i] * t, F[i]);
      } else out.push(X[i], y, W[i], F[i]);
    }
    return out;
  }

  /** drawCorners' daughters, pooled. */
  private cornerOut: number[] = [];
  private cornerStems: number[] = [];
  /**
   * Where a peel has too little height for its move, a rectangular tree's corner (ToLaD#377): at the split a flat line
   * from the parent's column to the daughter's, and up from it a line to where the daughter's column starts. Nested
   * rooms, so no two cross. A line's width says nothing (a column's does); green if the daughter holds any living descendants.
   */
  private drawCorners(lod: Lod | null): void {
    const f = this.fan.tess.fold;
    if (!(f instanceof Steady) || forkMode() === 'peel') return;
    const { sx, sy } = this.cam;
    const cam = this.camera;
    const out = this.cornerOut;
    const stems = this.cornerStems;
    const rect = (x0: number, y0: number, x1: number, y1: number, c: readonly number[]) => {
      if (x1 < -8 || x0 > this.w + 8) return;
      if (this.gl) this.gl.under.push(Math.max(-8, x0), y0, Math.min(this.w + 8, x1), y1, c[0], c[1], c[2], 1, 0, 0);
      else {
        this.ctx.fillStyle = `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
        this.ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    };
    const nodes = this.fan.nodes;
    const dashK = unknownLook() === 'dashed';
    f.splitsOn(cam.worldY(-4), cam.worldY(this.h + 4), this.toWorld(-8, 0)[0], this.toWorld(this.w + 8, 0)[0], (j, top) => {
      const v = nodes[j];
      if (lod && (lod.hidden(v) || lod.isMerged(v))) return;
      const y0 = cam.screenY(v.y);
      const yt = cam.screenY(top);
      const pc = cam.screenX(f.corner(v, sx, sy, out, stems));
      // (Gray first: where the lines overlap, the living's shows. Gray off, ToLaD#410: only a line to what has no one living is gray.)
      const gray = grayOn();
      for (const live of [false, true]) {
        const c = live ? mixInto(EC_MIX, GREEN01, GREEN_DARK01, laneDim(1) * 0.9) : mixInto(GC_MIX, GRAY01, GRAY_DARK01, laneDim(1) * 0.82);
        for (let q = 0; q < v.kids.length; q++) {
          if (out[2 * q + 1] > 0) continue;
          const kid = v.kids[q];
          // (Gray off, ToLaD#444: a line to anyone with a living descendant is green, whatever the share at this height.)
          const has = gray ? (isNode(kid) ? nodeQ(kid, v.ageMa) > 0 : laneAt(kid, Math.max(kid.tipY, top)).gw > 0) : !(isNode(kid) ? cladeAllGray(kid) : allGray(kid));
          if (has !== live) continue;
          const dc = cam.screenX(out[2 * q]);
          rect(Math.min(pc, dc) - 0.5, y0 - 0.5, Math.max(pc, dc) + 0.5, y0 + 0.5, c);
          // (Its stem a line too, ToLaD#402: on up from the fork to its own split, whose corners start from there. A
          // daughter with no count in it, ToLaD#565: dashed, as its column above.)
          const st = stems[2 * q] > 0 ? yt : cam.screenY(stems[2 * q + 1]);
          if (dashK && (isNode(kid) ? allUnknown(this.fan, kid) : kid.sp.countUnknown)) this.dashStem(dc, st, y0, live);
          else rect(dc - 0.5, st, dc + 0.5, y0, c);
        }
      }
    }, lod ? (j) => lod.isMergedAt(j) : undefined);
  }
  /** A fork's stem as a dashed line (drawCorners, ToLaD#565): straight up at x from bot to top (screen), its dashes from "now" as a column's. */
  private dashStem(x: number, top: number, bot: number, live: boolean): void {
    if (x < -10 || x > this.w + 10) return;
    const anchor = this.camera.screenY(this.fan.time.y(0));
    const t = Math.max(-8, top);
    const b = Math.min(this.h + 8, bot);
    if (!(b > t)) return;
    if (this.gl) {
      this.dashChord(x, t, x, b, live, t - anchor);
      return;
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.setLineDash([DASH_ON, DASH_OFF]);
    ctx.lineDashOffset = (((t - anchor) % DASH_PERIOD) + DASH_PERIOD) % DASH_PERIOD;
    ctx.lineWidth = DASH_W;
    ctx.strokeStyle = live ? DASH_GREEN_CSS : DASH_GRAY_CSS;
    ctx.beginPath();
    ctx.moveTo(x, t);
    ctx.lineTo(x, b);
    ctx.stroke();
    ctx.restore();
  }
  private forkLines: ForkLines = { n: 0, xy: [], at: new Map() };
  /** The horizontals drawCorners draws this frame, for the leaders (ToLaD#434); none under `peel`, which draws none. */
  private forkLinesNow(): ForkLines {
    const L = this.forkLines;
    L.n = 0;
    L.at.clear();
    const f = this.fan.tess.fold;
    if (!(f instanceof Steady) || forkMode() === 'peel') return L;
    const lod = this.lodNow();
    const { sx, sy } = this.cam;
    const cam = this.camera;
    const out = this.cornerOut;
    const stems = this.cornerStems;
    const nodes = this.fan.nodes;
    f.splitsOn(cam.worldY(-4), cam.worldY(this.h + 4), this.toWorld(-8, 0)[0], this.toWorld(this.w + 8, 0)[0], (j) => {
      const v = nodes[j];
      if (lod && (lod.hidden(v) || lod.isMerged(v))) return;
      const c = cam.screenX(f.corner(v, sx, sy, out, stems));
      let a = c;
      let b = c;
      for (let q = 0; q < v.kids.length; q++) {
        if (out[2 * q + 1] > 0) continue;
        const dc = cam.screenX(out[2 * q]);
        a = Math.min(a, dc);
        b = Math.max(b, dc);
      }
      const k = L.n++;
      L.xy[4 * k] = a;
      L.xy[4 * k + 1] = b;
      L.xy[4 * k + 2] = cam.screenY(v.y);
      L.xy[4 * k + 3] = c;
      L.at.set(v, k);
    }, lod ? (j) => lod.isMergedAt(j) : undefined);
    return L;
  }
  private mergedExt: [number, number] = [0, 0];
  private ribbons = new Ribbons();

  /** A column's lanes (drawStrand's, or a merged clade's, lod.ts): its points, spine offset hw, styled spans and twig fade; its dashed stretches (dashOn: a line, no band). */
  private drawLanes(pts: LanePts, hw: number, held: [number, number, number][], gray: boolean, dash = NO_DASH): void {
    if (pts.n < 2) return;
    const kinds = this.laneKinds;
    // On the GPU layer each stretch sinks to a dark tint of itself by its own lanes' widths (twigs.ts laneDim).
    if (this.gl) {
      // Between neighbouring samples each lane is a trapezoid (the curve's chord, a few px at most):
      // the whole lane gray (at least 0.6 px), the green lane over its left edge (at least 1 px).
      const k = this.cam.sx;
      const L = this.w;
      // ([cl, cr]: clipped along the row, so a lane's least width across a steep lean reaches only
      // as far as its chord does.)
      const trap = (batch: RectBatch, l0: number, r0: number, l1: number, r1: number, y0: number, y1: number, c: [number, number, number], a: number, cl = -8, cr = L + 8) => {
        // Lanes wholly off screen are dropped; an edge wholly off screen is pinned just outside it (float32 stays exact).
        if ((r0 < -8 && r1 < -8) || (l0 > L + 8 && l1 > L + 8)) return;
        cl = Math.max(-8, cl);
        cr = Math.min(L + 8, cr);
        if (l0 < -8 && l1 < -8) l0 = l1 = -8;
        if (r0 > L + 8 && r1 > L + 8) r0 = r1 = L + 8;
        batch.push(l0, y0, r0, y1, c[0], c[1], c[2], a, l1 - l0, r1 - r0, cl, cr);
      };
      const gl = this.gl;
      // (The chords sent as they are, each spread into its trapezoids on the GPU, SEG_VS, ToLaD#502: piece()'s work
      // per chord off the CPU, a fifth of the data sent. A batch with no chords' (a test's stub): piece() here.)
      const segs = (gl as Partial<Batches>).lanes ? gl.lanes() : null;
      // A stretch: q's row (top) to p's.
      const piece = (xq: number, wq: number, gq: number, xp: number, wp: number, gp: number, y0: number, y1: number) => {
        const wm = (wq + wp) / 2;
        const gm = (gq + gp) / 2;
        const gc = mixInto(GC_MIX, GRAY01, GRAY_DARK01, laneDim(wm - gm) * 0.82);
        const ec = mixInto(EC_MIX, GREEN01, GREEN_DARK01, laneDim(gm) * 0.9);
        // A marked stretch (ToLaD#615): its living lanes in its kind's colour, as SEG_VS mixes it.
        const kk = kinds.length ? kindAt(kinds, (y0 + y1) / 2) : -1;
        if (kk >= 0) {
          const K = CHORD_STYLE.kinds[kinds[kk + 2]];
          const t = Math.round(kinds[kk + 3] * 255) / 255;
          const kc = mixInto(KC_MIX, K, KIND_DARK01[kinds[kk + 2]], laneDim(gm) * 0.9);
          for (let c = 0; c < 3; c++) ec[c] = Math.round((ec[c] * (1 - t) + kc[c] * t) * 255) / 255;
        }
        // A styled stretch of the column (held flat for want of figures: colstyle.ts) fades towards the
        // background: the background over the whole lane, lanes and individuals alike (drawn after the mesh).
        const dim = held.length ? dimAt(held, (y0 + y1) / 2) : 0;
        // The least widths across the lane, not along the row: a thin branch-out leaning s px per px
        // is √(1 + s²) px of the row per px across (else a hairline lean breaks into dashes).
        const sq = Math.sqrt(1 + ((xp + wp / 2 - xq - wq / 2) / (y1 - y0)) ** 2);
        const xa = Math.min(xq, xp);
        const xr = Math.max(xq + Math.max(0.6, wq), xp + Math.max(0.6, wp)) + 0.5;
        if (gray) trap(gl.under, xq, xq + Math.max(0.6 * sq, wq), xp, xp + Math.max(0.6 * sq, wp), y0, y1, gc, 1, xa - 0.5, xr);
        if (dim > 0) trap(gl.over, xq, xq + Math.max(sq, wq), xp, xp + Math.max(sq, wp), y0, y1, BG01, dim, xa - 0.5, xr + 0.5);
        if (gq > 0 || gp > 0) {
          const g1q = xq + Math.max(sq, gq);
          const g1p = xp + Math.max(sq, gp);
          const xb = Math.max(xq + Math.max(1, gq), xp + Math.max(1, gp));
          // The living glow faintly (fading as their lane resolves into individuals). Zoomed out a family is
          // dozens of thin columns side by side, each its own strand: each glows by its own width (full from
          // GLOW_W px), so the family glows about as one strand as wide as all of them, not as a stack of
          // dozens of halos (a wide soft smear, ToLaD#231). And only where the lane runs near-straight
          // down: a halo is a row-flat slab per sample, so across a lean (a branch leaving its parent) it
          // breaks into steps; it fades out by the lean (GLOW_LEAN), and there the branch is its crisp lane.
          const glow = (1 - dim) * Math.min(1, gm / GLOW_W) * Math.max(0, 1 - (sq - 1) / GLOW_LEAN);
          if (glow > 0.01) {
            trap(gl.under, xq - 4 * sq, g1q + 4 * sq, xp - 4 * sq, g1p + 4 * sq, y0, y1, ec, 0.06 * glow, xa - 4 * sq, xb + 4 * sq);
            trap(gl.under, xq - 1.5 * sq, g1q + 1.5 * sq, xp - 1.5 * sq, g1p + 1.5 * sq, y0, y1, ec, 0.14 * glow, xa - 1.5 * sq, xb + 1.5 * sq);
          }
          trap(gl.under, xq, g1q, xp, g1p, y0, y1, ec, 1, xa - 0.5, xb + 0.5);
        }
      };
      const { x: X, y: Y, w: W, f: F } = pts;
      const hk = hw * k;
      for (let i = 0; i + 1 < pts.n; i++) {
        // p (i) below q (i + 1) on screen: the trapezoid from q's row (top) to p's.
        const y0 = Y[i + 1];
        const y1 = Y[i];
        if (!(y1 > y0) || y1 < -4 || y0 > this.h + 4) continue;
        // (A dashed stretch, or one another column's line holds: no band; its line drawDashes'.)
        if (dash.length && !Number.isNaN(dashAt(dash, (y0 + y1) / 2))) continue;
        const xq = X[i + 1] - hk;
        const xp = X[i] - hk;
        const wq = W[i + 1] * k;
        const wp = W[i] * k;
        if (!(wq > 0) && !(wp > 0)) continue;
        // Wholly off screen, every trapezoid piece() would send dropped by trap() (zoomed out most are, ToLaD#255):
        // its widest reach is the glow's, 4 px a unit of lean past the lane's floored width.
        const gq = wq * F[i + 1];
        const gp = wp * F[i];
        const sq = Math.sqrt(1 + ((xp + wp / 2 - xq - wq / 2) / (y1 - y0)) ** 2);
        if ((xq + Math.max(wq, gq, sq) + 4 * sq < -8 && xp + Math.max(wp, gp, sq) + 4 * sq < -8) || (xq - 4 * sq > L + 8 && xp - 4 * sq > L + 8)) continue;
        if (!segs) {
          piece(xq, wq, gq, xp, wp, gp, y0, y1);
          continue;
        }
        // (A styled stretch's fade over it stays a rect over the lanes, as piece() makes it.)
        const dim = held.length ? dimAt(held, (y0 + y1) / 2) : 0;
        if (dim > 0) {
          const xr = Math.max(xq + Math.max(0.6, wq), xp + Math.max(0.6, wp)) + 0.5;
          trap(gl.over, xq, xq + Math.max(sq, wq), xp, xp + Math.max(sq, wp), y0, y1, BG01, dim, Math.min(xq, xp) - 0.5, xr + 0.5);
        }
        const kk = kinds.length ? kindAt(kinds, (y0 + y1) / 2) : -1;
        if (kk >= 0) {
          segs.push(xq, wq, gq, y0, xp, wp, gp, y1, gray, dim, kinds[kk + 2], kinds[kk + 3]);
          // (Kept back from the GPU if its name finds no place this frame: unmarkKinds.)
          this.kindChords.push(segs.n - 1, kinds[kk + 4]);
        }
        else segs.push(xq, wq, gq, y0, xp, wp, gp, y1, gray, dim);
      }
    } else if (!dash.length) this.bandRun(pts, hw, held, gray);
    else {
      // (The runs of band between the dashed stretches, each drawn whole.)
      let a = 0;
      for (let i = 0; i + 1 <= pts.n; i++) {
        const lined = i + 1 < pts.n && !Number.isNaN(dashAt(dash, (pts.y[i] + pts.y[i + 1]) / 2));
        if (!lined && i + 1 < pts.n) continue;
        if (i > a) this.bandRun(pts.slice(a, i), hw, held, gray);
        a = i + 1;
      }
    }
    if (dash.length) this.drawDashes(pts, hw, dash, gray);
  }

  /** drawLanes without the GPU layer: a run of band drawn whole. */
  private bandRun(pts: LanePts, hw: number, held: [number, number, number][], gray: boolean): void {
    const ctx = this.ctx;
    if (gray) {
      ctx.fillStyle = GRAY;
      this.ribbon(pts, (i) => hw - pts.w[i], () => hw, 0.6);
    }
    if (pts.f.subarray(0, pts.n).some((f) => f > 0)) {
      // Green lane on the left, floored at 1 px.
      ctx.fillStyle = GREEN;
      this.ribbon(pts, () => hw, (i) => hw - pts.w[i] * pts.f[i], -1);
      // Its marked stretches (ToLaD#615): the green in its kind's colour over them, as fully as their share.
      const K = this.laneKinds;
      for (let k = 0; k < K.length; k += KIND_STRIDE) {
        let i1 = 0;
        while (i1 < pts.n && !(pts.y[i1] <= K[k + 1] + 0.5)) i1++;
        let i0 = i1;
        while (i0 < pts.n && pts.y[i0] >= K[k] - 0.5) i0++;
        if (i0 - i1 < 2) continue;
        const run = pts.slice(i1, i0 - 1);
        ctx.save();
        ctx.globalAlpha = K[k + 3];
        ctx.fillStyle = EST_KIND[MARKED_KINDS[K[k + 2] - 1]].css;
        this.ribbon(run, () => hw, (i) => hw - run.w[i] * run.f[i], -1);
        ctx.restore();
      }
    }
    // Its styled stretches: faded over the individuals too, once they are drawn (drawHeld).
    for (const [t, bt, d] of held) {
      // (The points are bottom up: y falls along them.)
      let i1 = 0;
      while (i1 < pts.n && !(pts.y[i1] <= bt + 0.5)) i1++;
      let i0 = i1;
      while (i0 < pts.n && pts.y[i0] >= t - 0.5) i0++;
      if (i0 - i1 > 1) this.heldRuns.push({ run: pts.slice(i1, i0 - 1), hw, d });
    }
  }

  /**
   * A column's dashed stretches (dashed.ts, ToLaD#565; drawLanes' points, spine offset hw, its stretches on screen):
   * one line DASH_W px across at the centre of the column it stands for, wherever the band would have width, green
   * where any of it lives (else gray, if drawn). Its dashes run along it from "now" (straight down to where it starts
   * on screen, then along it), so they hold still as the view pans and are the same px at every zoom.
   */
  private drawDashes(pts: LanePts, hw: number, dash: number[], gray: boolean): void {
    // (Another column's line within DASH_SPACE over the rows they share holds this one's there: dashed.ts DashRows.)
    const rows = this.dashRows;
    const col = rows.column();
    const k = this.cam.sx;
    const hk = hw * k;
    const { x: X, y: Y, w: W, f: F } = pts;
    const anchor = this.camera.screenY(this.fan.time.y(0));
    const L = this.w;
    const ctx = this.ctx;
    const twoD = !this.gl;
    if (twoD) {
      ctx.save();
      ctx.setLineDash([DASH_ON, DASH_OFF]);
      ctx.lineWidth = DASH_W;
      ctx.lineCap = 'butt';
    }
    let open = false;
    let was = false;
    const end = () => {
      if (open) ctx.stroke();
      open = false;
    };
    // (Top down: its run along the line so far, NaN where none runs on.)
    let s = NaN;
    for (let i = pts.n - 2; i >= 0; i--) {
      const y0 = Y[i + 1];
      const y1 = Y[i];
      if (!(y1 > y0)) continue;
      const off = dashAt(dash, (y0 + y1) / 2);
      const wq = W[i + 1] * k;
      const wp = W[i] * k;
      if (Number.isNaN(off) || off === DASH_SKIP || (!(wq > 0) && !(wp > 0))) {
        s = NaN;
        end();
        continue;
      }
      const cq = X[i + 1] - hk + wq / 2 + off;
      const cp = X[i] - hk + wp / 2 + off;
      if (Number.isNaN(s)) s = y0 - anchor;
      const len = Math.hypot(cp - cq, y1 - y0);
      const live = F[i + 1] > 0 || F[i] > 0;
      const on = (live || gray) && y1 >= -4 && y0 <= this.h + 4 && Math.max(cq, cp) + 2 >= -8 && Math.min(cq, cp) - 2 <= L + 8;
      const held = on ? rows.near(col, cq, y0, cp, y1) : -1;
      if (held >= 0) {
        // (Held: not drawn, the holder green if this one lives.)
        end();
        if (live && !rows.live(held)) this.livenDash(held);
      } else if (!on) end();
      else if (!twoD) rows.add(col, cq, y0, cp, y1, live, this.dashChord(cq, y0, cp, y1, live, s), s);
      else {
        rows.add(col, cq, y0, cp, y1, live, -1, s);
        if (!open || was !== live) {
          end();
          ctx.strokeStyle = live ? DASH_GREEN_CSS : DASH_GRAY_CSS;
          ctx.lineDashOffset = ((s % DASH_PERIOD) + DASH_PERIOD) % DASH_PERIOD;
          ctx.beginPath();
          ctx.moveTo(cq, y0);
          open = true;
          was = live;
        }
        ctx.lineTo(cp, y1);
      }
      s += len;
    }
    end();
    if (twoD) ctx.restore();
  }

  /**
   * One chord of a dashed line on the GPU layer (SegBatch.dash), s its run along the line at its top (px from where the
   * dashes start); with a batch that takes no chords (a test's stub), the trapezoid SEG_VS makes of it.
   */
  private dashChord(cq: number, y0: number, cp: number, y1: number, live: boolean, s: number): number {
    const gl = this.gl!;
    const phase = ((s % DASH_PERIOD) + DASH_PERIOD) % DASH_PERIOD;
    if ((gl as Partial<Batches>).lanes) {
      const segs = gl.lanes();
      segs.dash(cq, y0, cp, y1, live, phase);
      return segs.n - 1;
    }
    const hw = (DASH_W / 2) * Math.sqrt(1 + ((cp - cq) / (y1 - y0)) ** 2);
    const c = live ? DASH_GREEN01 : DASH_GRAY01;
    const R = this.w + 8;
    let l0 = cq - hw;
    let r0 = cq + hw;
    let l1 = cp - hw;
    let r1 = cp + hw;
    if ((r0 < -8 && r1 < -8) || (l0 > R && l1 > R)) return -1;
    const cl = Math.max(-8, Math.min(l0, l1) - 0.5);
    const cr = Math.min(R, Math.max(r0, r1) + 0.5);
    if (l0 < -8 && l1 < -8) l0 = l1 = -8;
    if (r0 > R && r1 > R) r0 = r1 = R;
    gl.under.push(l0, y0, r0, y1, c[0], c[1], c[2], 1, l1 - l0, r1 - r0, cl, cr);
    return gl.under.n - 1;
  }

  /** The dashed lines drawn this frame by rows (drawDashes): one line where two pack closer than DASH_SPACE. */
  private readonly dashRows = new DashRows();
  /** Kept dashed chord k green (DashRows: it holds a living line's): in its batch, or drawn again so on the canvas. */
  private livenDash(k: number): void {
    const ref = this.dashRows.liven(k);
    const gl = this.gl;
    if (gl && (gl as Partial<Batches>).lanes) {
      if (ref >= 0) (gl as Batches).segs.liven(ref);
    } else if (gl) {
      if (ref >= 0) gl.under.f.set(DASH_GREEN01, 12 * ref + 4);
    } else {
      const [cq, y0, cp, y1, s] = this.dashRows.ends(k);
      const ctx = this.ctx;
      ctx.save();
      ctx.setLineDash([DASH_ON, DASH_OFF]);
      ctx.lineWidth = DASH_W;
      ctx.lineCap = 'butt';
      ctx.strokeStyle = DASH_GREEN_CSS;
      ctx.lineDashOffset = ((s % DASH_PERIOD) + DASH_PERIOD) % DASH_PERIOD;
      ctx.beginPath();
      ctx.moveTo(cq, y0);
      ctx.lineTo(cp, y1);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * Without the GPU layer: the styled stretches of the columns (colstyle.ts) faded towards the
   * background over their lanes and individuals, as the GPU path does with its overlay.
   */
  private drawHeld(): void {
    for (const { run, hw, d } of this.heldRuns) {
      this.ctx.fillStyle = `rgba(12,23,20,${d})`;
      this.ribbon(run, (i) => hw - run.w[i], () => hw, 0.6);
    }
    this.heldRuns.length = 0;
  }

  /**
   * Where the card's numbers are from: on the selected column, a ring at the
   * point touched and a thin line across the column at its time, labelled
   * with that time ("70 yr ago").
   */
  private drawTouch(): void {
    // (No touch, no walk over every strand for the selected one: a frame's whole-tree pass, ToLaD#502.)
    const t = this.touch;
    if (!t || !this.selected) return;
    const b = this.fan.branches.find((x) => x.sp === this.selected);
    if (!b) return;
    const wy = this.fan.time.y(t.ageMa);
    const [, y] = this.toScreen(0, wy);
    if (y < -10 || y > this.h + 10) return;
    const [left, cw] = this.spanAt(b, wy);
    const x0 = this.toScreen(left, wy)[0];
    const x1 = x0 + Math.max(1, cw * this.cam.sx);
    if (x1 < 0 || x0 > this.w) return;
    const rx = Math.min(Math.max(this.toScreen(t.x, wy)[0], x0), x1);
    const ctx = this.ctx;
    ctx.save();
    // The line across the column (a little past its edges), on a dark halo so it reads over the mesh.
    const lx0 = Math.max(-2, x0 - 6);
    const lx1 = Math.min(this.w + 2, x1 + 6);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(12,23,20,0.7)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(lx0, y);
    ctx.lineTo(lx1, y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(232,240,234,0.85)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // The ring.
    ctx.beginPath();
    ctx.arc(rx, y, 6, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(12,23,20,0.8)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.75;
    ctx.stroke();
    // Its time, on a pill above the line: right of the ring if there is room, else left of it.
    const yrs = t.ageMa * 1e6;
    const label = yrs < 0.5 ? 'now' : formatTick(yrs, 0);
    ctx.font = font('650 12.5px');
    const tw = ctx.measureText(label).width + 14;
    let px = rx + 10;
    if (px + tw > this.w - 6) px = rx - 10 - tw;
    px = Math.max(this.w > 200 ? 70 : 4, px);
    let py = y - 26;
    if (this.flip) {
      // (Upright on the phone, over its ring, the same way round.)
      ctx.translate(rx, y);
      ctx.rotate(-Math.PI / 2);
      px = y - 10 - tw > 6 ? 10 : -10 - tw;
      py = -26;
    }
    ctx.fillStyle = 'rgba(12,23,20,0.86)';
    ctx.beginPath();
    ctx.roundRect(px, py, tw, 20, 10);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(label, px + 7, py + 10.5);
    ctx.restore();
  }

  /**
   * A branch's lanes as screen points, bottom to top, one per sample height
   * (layout.ts Tess.cuts: its features and a world-fixed grid a few px apart
   * on screen) over the screen and a little beyond it, each exactly on the
   * edges' curves: the lanes are drawn straight between them.
   */
  lanePoints(b: FanBranch, hw: number): LanePts {
    const yb = this.fan.trunkBottom.y;
    const cam = this.camera;
    const sTop = cam.worldY(-20);
    const sBot = cam.worldY(this.h + 20);
    // The column's kept samples (twigs.ts ColumnPath: those where its chords run straight on screen dropped).
    const P = this.model(b).path;
    const [i0, i1] = P.span(this.cam.sx, this.cam.sy, sTop, Math.min(yb, sBot));
    const ys = P.ys;
    const vals = P.vals;
    // Spine at left + hw: the ribbon spans offsets [hw - w, hw] to its left (nx = -1).
    // (Where the lanes step, as at a split, where the strand leaves its parent's prefix: a point either side.)
    const pts = this.lanePts;
    pts.n = 0;
    for (let i = i1; i >= i0; i--) {
      const py = cam.screenY(ys[i]);
      for (let o = 8 * i, e = P.steps[i] ? o + 4 : o; o <= e; o += 4) {
        const w = vals[o + 1];
        pts.push(cam.screenX(vals[o] + hw), py, w, w > 0 ? vals[o + 2] / w : 0);
      }
    }
    return pts;
  }

  /** The buttons' box in canvas px [x0, y0, x1, y1], if any. */
  private barRect(): number[] | null {
    // (Turned, the canvas stops under the buttons.)
    if (!this.barEl || this.flip) return null;
    const r = this.barEl.getBoundingClientRect();
    const c = this.canvas.getBoundingClientRect();
    if (!(r.width > 0)) return null;
    return [r.left - c.left, r.top - c.top, r.right - c.left, r.bottom - c.top];
  }

  /** The labels' top line (screen y): just under the buttons, the same for every label. */
  private labelTop(): number {
    // (Turned, the buttons are not over the canvas.)
    if (this.flip) return 8;
    const bar = this.barRect();
    return (bar ? bar[3] : 44) + 8;
  }

  /** This frame's pictures (cutLabels), each with the level or species it opens. */
  picSpots: (PicSpot & { lv: Level; face: FanBranch; run?: Run })[] = [];

  /** A picture on screen changed (drawPic): loaded or fading in, its disc alone; failed, the frame whole (its group's face may be another's, livePic). */
  private readonly picsChanged = (failed: boolean): void => (failed ? this.request() : this.requestPics());

  /** One picture, standing upright on the phone when the canvas is turned. */
  private drawDisc(sci: Parameters<typeof drawPic>[1], x: number, y: number, d = PIC_D): void {
    const ctx = this.ctx;
    if (!this.flip) {
      drawPic(ctx, sci, x, y, d, this.picsChanged);
      return;
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-Math.PI / 2);
    drawPic(ctx, sci, 0, 0, d, this.picsChanged);
    ctx.restore();
  }

  /** Draw this frame's pictures (cutLabels). Each a tap to its group. */
  private drawGroupPics(): void {
    const ctx = this.ctx;
    const alpha = 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = INK3;
    ctx.lineWidth = 1;
    // (Hits: the one on top found first.)
    for (const p of [...this.picSpots].reverse()) this.thumbHits.push([p.x, p.y, (p.d ?? PIC_D) / 2, p.face, p.lv.v, p.run]);
    // (Its placeholder at once, the picture fading in when loaded; what a tap would show next fetched ahead, ToLaD#351.)
    for (const p of this.picSpots) this.drawDisc(discSci(p.lv, p.face), p.x, p.y, p.d);
    prefetchPics(this.picSpots.flatMap((p) => (p.lv.v ? nextFaces(this.fan, p.lv.v) : [])));
    ctx.restore();
  }

  /** Length (px) a pill keeps at its top end for a "+n" badge (ToLaD#197): none for 0. */
  private plusPx(n: number): number {
    if (!n) return 0;
    this.ctx.save();
    this.ctx.font = font(PLUS_FONT);
    const w = this.ctx.measureText(`+${n}`).width;
    this.ctx.restore();
    return Math.ceil(w) + PLUS_GAP;
  }

  /** The label font, and while the faces load or not (nameWidth, pillBound). */
  private nameFontKey(): string {
    const f = font(LABEL_FONT);
    return typeof document !== 'undefined' && document.fonts ? `${f}|${document.fonts.status}` : f;
  }

  /** Length (px) of a species' name in the label font (not cached: the web font may arrive after the first frame). */
  private nameWidth(text: string): number {
    // (Kept per font, and while the faces load or not (the canvas measures in system type until then): a layout
    // measures every name it places, ToLaD#255.)
    const f = font(LABEL_FONT);
    const fk = this.nameFontKey();
    if (fk !== this.nameWFont) {
      this.nameW.clear();
      this.nameWFont = fk;
    }
    let w = this.nameW.get(text);
    if (w === undefined) {
      this.ctx.save();
      this.ctx.font = f;
      w = this.ctx.measureText(text).width;
      this.ctx.restore();
      if (this.nameW.size > 20000) this.nameW.clear();
      this.nameW.set(text, w);
    }
    return w;
  }
  private nameW = new Map<string, number>();
  private nameWFont = '';

  /**
   * This frame's labels (cutLabels): the brackets, the pictures, the name and "+x" pills. Each drawn whole where the
   * cut puts it, no fade (a fit fades it only at the legend at the bottom: `fit`).
   */
  private drawLabels(cut: CutLabels, br: Brackets | null): void {
    const ctx = this.ctx;
    const { groups, pics } = cut;
    // (The pictures' pills, then the names alone: spots[i], pics[i] stay one label; the names are drawn the same.)
    const spots = cut.names.length ? [...cut.spots, ...cut.names] : cut.spots;
    this.famHits.length = 0;
    this.nameHits.length = 0;
    this.plusHits.length = 0;
    this.eventLabels.length = 0;
    this.thumbHits.length = 0;
    // The names on the gaps and in the branches (ToLaD#455), under the pills and pictures; a clade's taps as its fork name did.
    if (this.flip && gapNamesOn()) {
      this.gapNames().draw(ctx, this.gapLast, this.h, font, FAMILY_INK, INK, BG);
      for (const m of this.gapLast) if (m.v && m.alpha > 0.5) this.famHits.push({ box: m.box, v: m.v });
    }
    // The estimate kinds' names in their stretches (ToLaD#615), under the pills and pictures as the names on the gaps.
    if (this.flip) drawKindNames(ctx, this.kindLast, this.h, font, BG);
    // The clades' brackets (ToLaD#193) behind the pills: their labels clear of the pills and pictures, their lines behind them.
    br?.draw(ctx, FAMILY_INK, INK3, [...spots.filter((s) => s.fit > 0.3).map((s) => s.box), ...pics.map(picBox)], BG);
    // A "+x" label's branches (ToLaD#368, #373): a hairline at its foot from its first branch to its last, in the gap under its picture,
    // a tick down onto each end branch, as the brackets draw theirs (open-ended past the screen's edge). The old view's only: on the tree
    // on its side the title at the branch's top and the forks say it (ToLaD#482).
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(185,230,201,0.6)';
    for (const s of spots) {
      if (this.flip || !s.over || s.fit < 0.01) continue;
      const [sa, sb, sy] = s.over;
      if (sb < 0 || sa > this.w) continue;
      const y = Math.round(sy) + 0.5;
      const a = Math.round(Math.max(sa, -1)) + 0.5;
      const b = Math.round(Math.min(sb, this.w + 1)) - 0.5;
      ctx.beginPath();
      ctx.globalAlpha = s.fit;
      ctx.moveTo(a, sa >= 0 ? y + PIC_LIFT / 2 : y);
      ctx.lineTo(a, y);
      ctx.lineTo(b, y);
      if (sb <= this.w) ctx.lineTo(b, y + PIC_LIFT / 2);
      ctx.stroke();
    }
    ctx.restore();
    this.drawGroupPics();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = font(LABEL_FONT);
    for (let k = 0; k < spots.length; k++) {
      const s = spots[k];
      const alpha = s.fit;
      const [x0, y0, x1, foot] = s.box;
      if (alpha < 0.01 || x1 < 0 || x0 > this.w || foot < 0 || y0 > this.h) continue;
      if (s.plain) {
        // (Its halo the page's ink over the fine fork lines it may cross; a tap as a group's pill.)
        ctx.save();
        ctx.translate(s.x, s.y1 - LABEL_PAD);
        ctx.rotate(-Math.PI / 2);
        ctx.font = font(s.plain);
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3;
        ctx.strokeStyle = BG;
        ctx.strokeText(s.text, 0, 0.5);
        ctx.fillStyle = s.fam ? FAMILY_INK : INK;
        ctx.fillText(s.text, 0, 0.5);
        ctx.restore();
        if (s.fam) this.famHits.push({ box: s.box, v: s.fam });
        else if (s.b) this.nameHits.push({ box: s.box, b: s.b });
        continue;
      }
      // (A name alone's pill, LABEL_PILL across, ends over its disc; its box, and so its tap, is the two, the disc's width.)
      const y1 = s.disc ? s.y1 : foot;
      const [px0, px1] = s.disc ? [s.x - LABEL_PILL / 2, s.x + LABEL_PILL / 2] : [x0, x1];
      if (s.ev !== undefined && s.b && alpha > 0.5) this.eventLabels.push({ box: [x0, y0, x1, y1], b: s.b, k: s.ev });
      ctx.globalAlpha = alpha;
      if (s.disc) this.drawDisc(discSci(s.disc.lv, s.pic!), s.x, s.disc.y);
      // (Opaque: a bracket's line behind it never shows through the name.)
      ctx.fillStyle = BG;
      ctx.beginPath();
      ctx.roundRect(px0, y0, px1 - px0, y1 - y0, LABEL_PILL / 2);
      ctx.fill();
      if (s.fam) {
        // A family (ToLaD#146, #212): an outlined pill; tapped, it flies to the family.
        ctx.strokeStyle = FAMILY_INK;
        ctx.lineWidth = 1;
        ctx.stroke();
        if (alpha > 0.5) this.famHits.push({ box: [x0, y0, x1, foot], v: s.fam, run: s.run });
      } else if (s.b && s.ev === undefined && !s.v && alpha > 0.5) this.nameHits.push({ box: [x0, y0, x1, foot], b: s.b, run: s.run });
      if (s.span) {
        // ...and a bracket over the species it names, just above "now".
        const a = Math.max(-2, s.span[0]);
        const b = Math.min(this.w + 2, s.span[1]);
        const y = y1 + 2.5;
        ctx.beginPath();
        ctx.moveTo(a + 0.5, y + 3);
        ctx.lineTo(a + 0.5, y);
        ctx.lineTo(b - 0.5, y);
        ctx.lineTo(b - 0.5, y + 3);
        ctx.stroke();
      }
      // Upright, reading up the column.
      ctx.save();
      ctx.translate(s.x, y1 - LABEL_PAD);
      ctx.rotate(-Math.PI / 2);
      // A lineage's name in the second ink: the species' are the tree's names. An event's title in its tint. A family's in its own.
      ctx.fillStyle = s.ev !== undefined ? EVENT_TINT.css : s.fam ? FAMILY_INK : s.v ? INK2 : INK;
      ctx.fillText(s.text, 0, 0.5);
      // Its "+x" badge (ToLaD#197), past the name in the room the pill keeps for it: a quieter chip, tapped to open them.
      const g = groups.get(s.key);
      const pw = g ? this.plusPx(g.length) : 0;
      const bs = g?.flat() ?? [];
      if (g && pw > 0 && (s.plus ?? 0) >= pw) {
        const nx = this.nameWidth(s.text) + PLUS_GAP;
        ctx.font = font(PLUS_FONT);
        ctx.fillStyle = 'rgba(232,240,234,0.1)';
        ctx.beginPath();
        ctx.roundRect(nx - 3, -LABEL_PILL / 2 + 3, pw - PLUS_GAP + 6, LABEL_PILL - 6, (LABEL_PILL - 6) / 2);
        ctx.fill();
        ctx.fillStyle = INK2;
        ctx.fillText(`+${g.length}`, nx, 0.5);
        ctx.font = font(LABEL_FONT);
        // (The whole chip, its name too, is the badge's one tap target, ToLaD#287: "its all the same chip".)
        if (alpha > 0.5) this.plusHits.push({ box: [x0, y0, x1, y1], badge: [x0, y0, x1, y1 - LABEL_PAD - nx + PLUS_GAP / 2], bs, run: s.run });
      }
      ctx.restore();
    }
    ctx.restore();
  }

  /**
   * The width scale, like a map's: a bar and how many individuals alive at
   * the time its width holds at the current zoom (a round 1, 2 or 5 × 10^k).
   * In log widths a width is 1 + log10(individuals) (layout.ts g), so the bar is
   * a column's width, the individuals a column that wide holds: a power of ten,
   * the one whose column comes nearest the bar's length, from 1 to 10 billion (ToLaD#299: a
   * bar of ten to the hundredth was a sum of decades no column has). Zoomed in so far
   * that one individual's column is more than 2.5 bars, the bar is what a column
   * that much wider holds more: a factor near 1.
   */
  widthScale(): { px: number; label: string } {
    const unitPx = this.fan.branches[0].unit * this.cam.sx; // px per individual (linear) or per decade (log); per kg by mass
    const target = 70;
    const mass = this.measure === 'mass';
    // (By mass, ToLaD#276: kg, said in tonnes from one tonne up.)
    const say = (n: number) => (mass ? formatMass(n, { exact: true }) : `${formatCount(n, { exact: true })} ${n === 1 ? 'individual' : 'individuals'}`);
    if (this.mode === 'linear') {
      const per = 1 / unitPx; // individuals (kg) per px
      const n = Math.max(mass ? 0.001 : 1, niceStep(target * per));
      const px = n / per;
      return { px, label: say(n) };
    }
    if (unitPx <= target * 2.5) {
      // (Width 1 + k for 10^k: the k nearest the bar's length in ratio, within 0..10.)
      let k = 0;
      for (let j = 1; j <= 10; j++) if (Math.abs(Math.log((1 + j) * unitPx / target)) < Math.abs(Math.log((1 + k) * unitPx / target))) k = j;
      const n = 10 ** k;
      return { px: (1 + k) * unitPx, label: `${say(n)} · log widths` };
    }
    const fct = Math.pow(10, target / unitPx);
    return { px: target, label: `×${fct < 1.1 ? fct.toFixed(4) : fct.toFixed(2)} ${mass ? 'the mass' : 'individuals'} a bar wider · log widths` };
  }

  private drawWidthScale(): void {
    const el = this.scaleEl;
    if (!el) return;
    const { px, label } = this.widthScale();
    const key = `${px.toFixed(1)}|${label}`;
    if (key === this.scaleKey) return;
    this.scaleKey = key;
    const bar = el.firstElementChild as HTMLElement | null;
    const lab = el.lastElementChild as HTMLElement | null;
    if (bar) bar.style.width = `${px.toFixed(1)}px`;
    if (lab) lab.textContent = label;
  }

  private drawDebug(): void {
    const c = this.cam;
    const h = this.homeCamera();
    const [, yTop] = this.toWorld(0, 0);
    const [, yBot] = this.toWorld(0, this.h);
    const yrs = this.camera.years(yBot) - this.camera.years(yTop);
    const perPx = 1 / this.fan.branches[0].unit / c.sx;
    const lines = [
      `width ×${(c.sx / h.sx).toPrecision(4)}  time ×${(c.sy / h.sy).toPrecision(4)} (asked ×${(c.ty / h.sy).toPrecision(3)})`,
      `screen ${formatYearsAgo(yrs).replace(' ago', '')} · top ${formatYearsAgo(Math.max(0, this.camera.years(yTop)))}`,
      `${this.mode === 'linear' ? `${perPx.toPrecision(3)} ${this.measure === 'mass' ? 'kg' : 'individuals'}/px` : `${perPx.toPrecision(3)} log units/px`}`,
    ];
    const ctx = this.ctx;
    ctx.save();
    // Under the buttons, right-aligned: clear of the axis and of the species' labels at the top.
    ctx.font = font('500 12px');
    const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 12;
    const bar = this.barRect();
    const top = (bar ? bar[3] : 40) + 8;
    ctx.fillStyle = 'rgba(10,16,13,0.85)';
    ctx.fillRect(this.w - 8 - bw, top, bw, 50);
    ctx.fillStyle = '#ffd479';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    lines.forEach((l, k) => ctx.fillText(l, this.w - 14, top + 5 + k * 14));
    ctx.restore();
  }

  /**
   * The time axis, pinned to the left edge at every zoom: ticks adapt to the
   * visible range (round log ticks far out, round linear steps deep in), and
   * "now" is always labelled (pinned to the top edge when it is above the screen).
   */
  private drawTimeAxis(labels: boolean): void {
    const ctx = this.ctx;
    const ts = this.fan.time;
    // (Its origin home's fork, the living's crown (homeOf, ToLaD#279): with every fossil the tree's root is the Triassic stem's, 205 Ma, a hair before it.)
    const origin = homeOf(this.fan).split.ageMa * 1e6;
    // The axis goes on below the origin, down the stem to the bottom of the world.
    const bottom = ts.ageAt(this.fan.trunkBottom.y) * 1e6;
    const yrsAt = (py: number) => ts.ageAt(this.toWorld(0, py)[1]) * 1e6;
    const aTop = Math.min(bottom, yrsAt(-10));
    const aBot = Math.min(bottom, yrsAt(this.h + 10));
    const clear = (yrs: number) => Math.abs(Math.log10(yrs / origin)) > 0.025 && yrs <= bottom * 1.0001;
    const syOf = (yrs: number) => this.toScreen(0, ts.y(yrs / 1e6))[1];
    // Candidates in priority order: origin and now, round log ticks, then linear steps.
    const cands: { yrs: number; step: number }[] = [{ yrs: origin, step: 0 }, { yrs: 0, step: 0 }];
    for (const m of [1, 5, 2]) {
      for (let e = 9; e >= 0; e--) {
        const yrs = m * Math.pow(10, e);
        if (clear(yrs) && yrs >= aTop && yrs <= aBot) cands.push({ yrs, step: yrs });
      }
    }
    const span = aBot - aTop;
    if (span > 0) {
      for (const div of [3, 6, 12]) {
        const step = niceStep(span / div);
        for (let k = Math.ceil(aTop / step); k * step <= aBot && k - Math.ceil(aTop / step) < 40; k++) {
          const yrs = k * step;
          if (yrs > 0 && clear(yrs)) cands.push({ yrs, step });
        }
      }
    }
    const placed: { yrs: number; step: number; sy: number }[] = [];
    for (const c of cands) {
      const sy = syOf(c.yrs);
      if (sy < -10 || sy > this.h + 10) continue;
      const must = c.step === 0;
      if (!must && placed.some((p) => Math.abs(p.sy - sy) < 30)) continue;
      if (placed.some((p) => p.yrs === c.yrs)) continue;
      placed.push({ ...c, sy });
    }
    ctx.save();
    ctx.font = font('500 12px');
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = BG;
    if (!labels) {
      // Grid lines go under the branches; the labels go on top of everything.
      for (const p of placed) {
        const y = Math.round(p.sy);
        if (p.yrs === 0) {
          // "Now": a lit horizon.
          this.under(0, y - 3, this.w, y + 4, rgb01(GREEN), 0.05);
          this.under(0, y, this.w, y + 1, rgb01(GREEN), 0.4);
        } else this.under(0, y, this.w, y + 1, [220 / 255, 235 / 255, 225 / 255], 0.06);
      }
      ctx.restore();
      return;
    }
    if (this.flip) {
      this.drawFlipTicks(placed, origin);
      ctx.restore();
      return;
    }
    // A gutter that fades out from the left edge, and a halo of the ground round each label:
    // the labels read over the branches and the stem.
    // (The gutter itself is drawn under the species' labels: drawGutter.)
    ctx.translate(axisInset(this), 0);
    this.axisBoxes.length = 0;
    const box = (t: string, x: number, y: number) => this.axisBoxes.push([x + axisInset(this), y - 9, x + axisInset(this) + ctx.measureText(t).width, y + 9]);
    ctx.font = font('500 12px');
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(12,23,20,0.9)';
    // "now" above the screen: a marker pinned at the top, and no tick label under it.
    const nowAbove = syOf(0) < 0;
    const nowY = Math.max(12, (this.barRect()?.[1] ?? 10) + 8);
    for (const p of placed) {
      const now = p.yrs === 0;
      if (nowAbove && !now && p.sy - 7 < nowY + 16) continue;
      // (Not under the foot: the scale bar and the key sit there.)
      if (!now && p.sy - 7 > this.h - 74) continue;
      // A short tick at the edge, visible over the branches too.
      ctx.fillStyle = now ? GREEN : '#8d9e93';
      ctx.fillRect(0, Math.round(p.sy), now ? 6 : 4, 1);
      const label = now ? 'now' : p.yrs === origin ? `${formatTick(origin, 0)}, the ${this.clade.common.toLowerCase()} begin` : formatTick(p.yrs, p.step);
      ctx.fillStyle = now ? GREEN : p.yrs === origin ? INK : INK3;
      if (now || p.yrs === origin) ctx.font = font('650 12.5px');
      ctx.strokeText(label, 6, p.sy - 7);
      ctx.fillText(label, 6, p.sy - 7);
      box(label, 6, p.sy - 7);
      ctx.font = font('500 12px');
    }
    if (nowAbove) {
      ctx.font = font('650 12.5px');
      ctx.fillStyle = GREEN;
      ctx.strokeText('↑ now', 6, nowY);
      ctx.fillText('↑ now', 6, nowY);
      box('↑ now', 6, nowY);
      ctx.font = font('500 12px');
    }
    // Honest scale note under the axis labels.
    const oy = syOf(origin);
    if (oy > 0 && oy < this.h - 20) {
      ctx.fillStyle = INK3;
      ctx.font = font('italic 400 12px', SERIF);
      ctx.strokeText('time, log scale', 6, oy + 9);
      ctx.fillText('time, log scale', 6, oy + 9);
      box('time, log scale', 6, oy + 9);
    }
    ctx.restore();
  }

  /**
   * Turned (flip.ts): the time axis in its band along the phone's foot, over the period strip, read across. Ticks by
   * priority, as many as their own text leaves room for. Called inside drawTimeAxis's save, its font and halo set.
   */
  private drawFlipTicks(placed: readonly { yrs: number; step: number; sy: number }[], origin: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = BG;
    ctx.fillRect(this.w, 0, AXIS_ROOM, this.h);
    upright(ctx, this.h);
    // (The fork names keep clear of the trunk's label, as of the axis's labels unturned.)
    this.axisBoxes.length = 0;
    if (this.trunkBox) this.axisBoxes.push(this.trunkBox);
    const py = this.w + 11;
    ctx.textAlign = 'center';
    ctx.lineWidth = 3.5;
    const taken: [number, number][] = [];
    for (const p of placed) {
      const px = this.h - p.sy;
      const now = p.yrs === 0;
      const must = now || p.yrs === origin;
      const label = now ? 'now' : formatTick(p.yrs, p.step);
      ctx.font = must ? font('650 12.5px') : font('500 12px');
      const tw = ctx.measureText(label).width;
      // (Whole on the phone: "now" is near its right edge, so it may stand back from its tick.)
      const cx = Math.max(tw / 2 + 2, Math.min(this.h - tw / 2 - 2, px));
      const span: [number, number] = [cx - tw / 2 - 6, cx + tw / 2 + 6];
      if (taken.some(([a, b]) => span[0] < b && span[1] > a)) continue;
      taken.push(span);
      ctx.fillStyle = now ? GREEN : must ? INK : INK3;
      ctx.fillRect(Math.round(px), py + 8, 1, now ? 6 : 4);
      ctx.strokeText(label, cx, py);
      ctx.fillText(label, cx, py);
    }
    ctx.font = font('500 12px');
  }

  /** The time axis's gutter: the branches fade under it at the left edge; the labels go over it. */
  private drawGutter(): void {
    const ctx = this.ctx;
    // (Turned, the axis has its own band.)
    if (this.flip) return;
    const gut = ctx.createLinearGradient(0, 0, 96, 0);
    gut.addColorStop(0, 'rgba(12,23,20,0.86)');
    gut.addColorStop(0.55, 'rgba(12,23,20,0.5)');
    gut.addColorStop(1, 'rgba(12,23,20,0)');
    ctx.fillStyle = gut;
    ctx.fillRect(0, 0, 96, this.h);
  }

  /** The trunk's label as last drawn, turned (view coordinates). */
  private trunkBox: Box | null = null;

  private drawTrunkLabel(): void {
    const ctx = this.ctx;
    this.trunkBox = null;
    const f = this.fan;
    // Right of the stem, just below the fork (nothing else is drawn there).
    const [sx, sy] = this.toScreen(f.stem[1], 0);
    if (sy > this.h + 20 || sy < -80 || (sx > this.w && !this.flip)) return;
    ctx.save();
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const lines: [string, string, string][] = [
      [f.clade.common, font('650 17px'), INK],
      [f.clade.sci, font('italic 400 14px', SERIF), INK2],
      // The living first; the total born only as an honest secondary line (a model figure, never bare).
      [`${formatCount(f.clade.alive)} alive now`, font('600 13px'), GREEN],
      [`${formatCount(f.clade.ever)} born in total (model, grade ${f.clade.grade})`, font('500 13px'), INK2],
    ];
    let wmax = 0;
    for (const [t, ft] of lines) {
      ctx.font = ft;
      wmax = Math.max(wmax, ctx.measureText(t).width);
    }
    if (this.flip) {
      // Turned: under the stem on the phone, left of the fork; above the stem where it is low; read across, on a halo.
      // Only where it fits there, as unturned it goes at the foot (so not at home or a level's frame, the fork near the edge).
      const px = this.h - sy - wmax - 10;
      const [stemL] = this.toScreen(f.stem[0], 0);
      const py = sx + 8 + 68 <= this.w ? sx + 8 : stemL - 8 - 68;
      const room = clamp01((px - 6) / 16);
      if (!(room > 0) || py + 68 < 0) {
        ctx.restore();
        return;
      }
      this.trunkBox = [py, this.h - px - wmax, py + 68, this.h - px];
      ctx.globalAlpha = room;
      upright(ctx, this.h);
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = BG;
      const rows = [0, 21, 39, 55];
      lines.forEach(([t, ft, c], k) => {
        ctx.font = ft;
        ctx.fillStyle = c;
        ctx.strokeText(t, px, py + rows[k]);
        ctx.fillText(t, px, py + rows[k]);
      });
      ctx.restore();
      return;
    }
    // Right of the stem if it fits; else on the stem itself, just below the fork, on a halo.
    const onStem = sx + 10 + wmax > this.w - 6;
    const [stemL] = this.toScreen(f.stem[0], 0);
    // (Clear of the axis's "time, log scale" note beside the fork.)
    ctx.font = font('italic 400 12px', SERIF);
    const noteR = 6 + ctx.measureText('time, log scale').width + 12;
    // (On the stem: kept on screen, the text clear of its right edge where the stem is far right.)
    const x = onStem ? Math.max(noteR, Math.min(stemL + 10, this.w - 6 - wmax)) : Math.max(noteR, sx + 10);
    const y = sy + 8;
    // Fading out as it nears the width scale and legend at the bottom (a level framed inside the fan puts the fork low).
    const fade = Math.max(0, Math.min(1, (this.h - 46 - (y + 68)) / 16));
    if (!(fade > 0)) {
      ctx.restore();
      return;
    }
    ctx.globalAlpha = fade;
    if (onStem) {
      ctx.shadowColor = 'rgba(12,23,20,0.95)';
      ctx.shadowBlur = 7;
    }
    const dy = [0, 21, 39, 55];
    lines.forEach(([t, ft, c], k) => {
      ctx.font = ft;
      ctx.fillStyle = c;
      ctx.fillText(t, x, y + dy[k]);
      if (onStem) ctx.fillText(t, x, y + dy[k]);
    });
    ctx.restore();
  }

}

/** A round step (1, 2 or 5 × 10^k) near `x`. */
export function niceStep(x: number): number {
  const e = Math.floor(Math.log10(x));
  const f = x / Math.pow(10, e);
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * Math.pow(10, e);
}

/** Compact tick label for `yrs` years ago, with as many decimals as the tick step needs. */
export function formatTick(yrs: number, step: number): string {
  const [div, unit] = yrs >= 1e9 ? [1e9, 'Gya'] : yrs >= 1e6 ? [1e6, 'Mya'] : yrs >= 1e3 ? [1e3, 'kya'] : [1, 'yr ago'];
  const st = step > 0 ? step / div : yrs / div;
  const dec = Math.min(6, Math.max(0, -Math.floor(Math.log10(st) + 1e-9)));
  const v = yrs / div;
  const d = step > 0 ? dec : v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return `${tickFormat(d).format(Number(v.toFixed(d)))} ${unit}`;
}

/** en-US number formats by decimals (made once: toLocaleString makes one per call, the axis's ticks every frame). */
const tickFormats = new Map<number, Intl.NumberFormat>();
function tickFormat(d: number): Intl.NumberFormat {
  let f = tickFormats.get(d);
  if (!f) tickFormats.set(d, (f = new Intl.NumberFormat('en-US', { maximumFractionDigits: d })));
  return f;
}

/** Mix two #rrggbb colours: t = 0 gives a, 1 gives b (#rrggbb). */
function mix(a: string, b: string, t: number): string {
  const p = parseInt(a.slice(1), 16);
  const q = parseInt(b.slice(1), 16);
  const c = (sh: number) => Math.round(((p >> sh) & 255) * (1 - t) + ((q >> sh) & 255) * t);
  return `#${((c(16) << 16) | (c(8) << 8) | c(0)).toString(16).padStart(6, '0')}`;
}

const BG01 = rgb01(BG);
/** The dim of the styled span (screen [top, bottom, dim]) a screen y falls in; 0 in none. */
function dimAt(spans: [number, number, number][], y: number): number {
  for (const s of spans) if (y >= s[0] && y <= s[1]) return s[2];
  return 0;
}

/** A marked stretch on screen (drawStrand's laneKinds): its top, bottom, kind's index, share and key (kindKey). */
const KIND_STRIDE = 5;
/** The marked stretch (flat [top, bottom, kind's index, share, key] each, drawStrand's) a screen y falls in: its offset, or -1. */
function kindAt(kinds: number[], y: number): number {
  for (let k = 0; k < kinds.length; k += KIND_STRIDE) if (y >= kinds[k] && y <= kinds[k + 1]) return k;
  return -1;
}

/** mix() straight to 0–1 channels, as rgb01(mix(a, b, t)) gives them, of parsed colours, into out (no strings, no tuple: it runs per chord, per frame); out returned. */
function mixInto(out: [number, number, number], A: readonly number[], B: readonly number[], t: number): [number, number, number] {
  for (let k = 0; k < 3; k++) out[k] = Math.round((A[k] * (1 - t) + B[k] * t) * 255) / 255;
  return out;
}
const GRAY01 = rgb01(GRAY);
const GRAY_DARK01 = rgb01('#131c19');
const GREEN01 = rgb01(GREEN);
const GREEN_DARK01 = rgb01('#0d2318');
/** The estimate kinds' colours (ToLaD#615), by MARKED_KINDS' index from 1 (0 unused), and their dark ends (as SEG_VS darkens them). */
const KIND01 = [[0, 0, 0], ...MARKED_KINDS.map((k) => rgb01(EST_KIND[k].css))];
const KIND_DARK01 = KIND01.map((c) => c.map((x) => x * 0.22));
const KC_MIX: [number, number, number] = [0, 0, 0];
/** The chords' colours and constants, for SEG_VS (meshgl.ts): piece()'s. */
export const CHORD_STYLE: ChordStyle = {
  gray: GRAY01,
  grayDark: GRAY_DARK01,
  green: GREEN01,
  greenDark: GREEN_DARK01,
  k: [DIM_WIDE, DIM_NARROW, GLOW_W, GLOW_LEAN],
  kinds: KIND01,
};
/** drawLanes' piece colours: written per piece, read at once by trap(). */
const GC_MIX: [number, number, number] = [0, 0, 0];
const EC_MIX: [number, number, number] = [0, 0, 0];
/** A dashed line's colours (ToLaD#565): a fork line's (drawCorners), as SEG_VS mixes them. */
const DASH_GREEN01 = mixInto([0, 0, 0], GREEN01, GREEN_DARK01, laneDim(1) * 0.9);
const DASH_GRAY01 = mixInto([0, 0, 0], GRAY01, GRAY_DARK01, laneDim(1) * 0.82);
const css01 = (c: readonly number[]) => `rgb(${c.map((x) => Math.round(x * 255)).join(',')})`;
const DASH_GREEN_CSS = css01(DASH_GREEN01);
const DASH_GRAY_CSS = css01(DASH_GRAY01);

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function formatYearsAgo(y: number): string {
  if (y < 1) return 'under a year ago';
  if (y < 1e4) return `${fmtInt(y)} years ago`;
  if (y < 999500) return `${(y / 1e3).toFixed(y < 1e5 ? 1 : 0)} thousand years ago`;
  return `${(y / 1e6).toFixed(2)} million years ago`;
}
