// The estimate kinds named on the tree (ToLaD#615, Ita: "mark the diff estimates"): a species' stretch whose numbers rest
// on counts, the genome, the habitat-loss model or the model alone is drawn in that kind's colour (history.ts EST_KIND, the
// card's chart the same), and its name is written in it, in its room, where the stretch starts.
//
// The rule is gapnames.ts's for a species' name in its branch: a name shows when it fits, and nothing else decides. Its room
// across must hold the text's height, its stretch along time the text's length; it fades in as they grow past them
// (fitShare). The colour on the branch follows the same share (kindShare), so a mark is never drawn where its name has no
// room (ToLaD#146, #436: no shade the tree does not explain). The name keeps clear of the pills and pictures, and of the
// names already written, as gapnames.ts's do, sliding along its stretch to the first clear place; in a pan along time it
// stays on screen within its own stretch.

import { upright } from './flip';
import { fitShare } from './gapnames';
import { EST_KIND, type EstKind } from './history';
import type { FanBranch } from './layout';
import type { Steady } from './steady';

/** The names' type (px), a species' name's in its branch (gapnames.ts SPECIES_PX), bolder. */
export const KIND_PX = 11;
export const KIND_FONT = `650 ${KIND_PX}px`;
/** From the stretch's ends and the phone's edges, a share of the text's height (gapnames.ts PAD). */
const PAD = 0.5;
/** Lines across a room stand this many times the text's height apart (gapnames.ts LEAD). */
const LEAD = 1.2;

/** A strand's marked stretches in world y (`top` the younger end), and the kind's index in view.ts MARKED_KINDS from 1. */
export interface KindStrand {
  b: FanBranch;
  spans: { top: number; bot: number; kind: Exclude<EstKind, 'held'>; idx: number }[];
}

/** A kind's name written in its stretch: its box in the view's coordinates (gapnames.ts WrittenName's). */
export interface KindName {
  kind: EstKind;
  /** Its stretch's key (kindKey). */
  key: number;
  box: [number, number, number, number];
  alpha: number;
}

/**
 * How fully a marked stretch shows (0–1): as its name would, its room `roomPx` across against the text's height and its
 * length `lenPx` along time against the text's `tw` and its pads, each faded in as gapnames.ts fades a name (fitShare).
 */
export function kindShare(roomPx: number, lenPx: number, tw: number): number {
  const a = fitShare(roomPx, KIND_PX);
  return a > 0 ? a * fitShare(lenPx, tw + 2 * PAD * KIND_PX) : 0;
}

/** Where strand b's own column starts (world y), peeled off its split: a name stands there or younger, as gapnames.ts's species' name, not on the stem below. */
export function columnBirth(b: FanBranch, fold: Steady): number {
  const PP = b.tess.paths;
  return b.splitY - fold.forkH(PP.nodes[PP.node[b.pAt]]);
}

/** A marked stretch's key: its strand's place (drawn order) and its own among the strand's (a few at most). */
export const kindKey = (strand: number, span: number): number => strand * 16 + span;

interface Cam {
  sx: number;
  sy: number;
  cx: number;
  cy: number;
}

/**
 * The kinds' names that fit on this camera, w x h the view (the tree on its side: x across the strands, y along time, now
 * the least). `width`: a kind's name's px. `covers`: boxes a name must not meet (the pills, the pictures, the names on the gaps).
 */
export function placeKindNames(
  strands: readonly KindStrand[],
  fold: Steady,
  c: Cam,
  w: number,
  h: number,
  width: (kind: EstKind) => number,
  covers: readonly (readonly number[])[],
  out: KindName[] = [],
): KindName[] {
  out.length = 0;
  const { C, R } = fold.rooms();
  const pad = PAD * KIND_PX;
  for (const { b, spans } of strands) {
    const room = R[b.index] * c.sx;
    if (!(room >= KIND_PX)) continue;
    const cx = (C[b.index] - c.cx) * c.sx + w / 2;
    if (cx + KIND_PX / 2 < 0 || cx - KIND_PX / 2 > w) continue;
    const birth = columnBirth(b, fold);
    for (let j = 0; j < spans.length; j++) {
      const s = spans[j];
      const yt = (s.top - c.cy) * c.sy + h / 2;
      const yb = (Math.min(s.bot, birth) - c.cy) * c.sy + h / 2;
      if (yb < 0 || yt > h) continue;
      const tw = width(s.kind);
      const alpha = kindShare(room, yb - yt, tw);
      if (!(alpha > 0)) continue;
      // (Where the stretch starts, its older end, kept on screen while the stretch is: the text reads on from there. Where a
      // pill, a picture or another name stands there, the first place further along the stretch that is clear, in steps of
      // the text's height; none clear, not written.)
      const first = Math.max(Math.min(yb - pad, h - pad), yt + pad + tw);
      const last = Math.max(yt, 0) + pad + tw;
      // (Across, a room taller than a line holds others beside the middle one, as a gap's stack of titles: tried after it.)
      const lines = Math.floor((room - KIND_PX) / (2 * LEAD * KIND_PX));
      put: for (let foot = first; foot >= last - 1e-6; foot -= KIND_PX) {
        if (foot - tw > h || foot < 0) break;
        for (let i = 0; i <= 2 * lines; i++) {
          const x = cx + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * LEAD * KIND_PX;
          const box: [number, number, number, number] = [x - KIND_PX / 2, foot - tw, x + KIND_PX / 2, foot];
          if (box[2] < 0 || box[0] > w) continue;
          if (covers.some((q) => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) continue;
          if (out.some((m) => box[0] < m.box[2] && box[2] > m.box[0] && box[1] < m.box[3] && box[3] > m.box[1])) continue;
          out.push({ kind: s.kind, key: kindKey(b.index, j), box, alpha });
          break put;
        }
      }
    }
  }
  return out;
}

/** On the turned canvas, in the phone's upright coordinates (flip.ts's upright, h the view's), each in its kind's colour on a halo. */
export function drawKindNames(ctx: CanvasRenderingContext2D, names: readonly KindName[], h: number, sans: (spec: string) => string, halo: string): void {
  if (!names.length) return;
  ctx.save();
  upright(ctx, h);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = halo;
  ctx.font = sans(KIND_FONT);
  for (const m of names) {
    ctx.globalAlpha = m.alpha;
    ctx.fillStyle = EST_KIND[m.kind].css;
    const x = h - m.box[3];
    const y = (m.box[0] + m.box[2]) / 2 + 0.5;
    ctx.strokeText(EST_KIND[m.kind].word, x, y);
    ctx.fillText(EST_KIND[m.kind].word, x, y);
  }
  ctx.restore();
}
