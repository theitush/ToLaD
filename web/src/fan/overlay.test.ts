// A fixed overlay is occupied space (ToLaD#608): the width scale bar a card carries up over the tree on its side, and the card itself, are the labels' obstacles,
// as the buttons are: no name, pill or picture drawn meets them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setFlip, toView } from './flip';
import { mammaliaClade } from './panthera';
import { mammaliaTree } from './splits';
import { loadMammalsFromFiles } from './mammals-node';
import { FanView, giveWay, type CutLabels } from './view';
import { picBox } from './pics';

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };
const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height, right: left + width, bottom: top + height });

function stubView(canvasRect: Rect): FanView {
  const noop = () => {};
  const g = globalThis as Record<string, unknown>;
  g.Path2D = class {
    moveTo() {}
    lineTo() {}
    arc() {}
    bezierCurveTo() {}
    quadraticCurveTo() {}
    closePath() {}
    rect() {}
  };
  g.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  g.window = { devicePixelRatio: 2 };
  g.requestAnimationFrame = () => 1;
  g.cancelAnimationFrame = noop;
  g.document = { createElement: () => ({ textContent: '' }) };
  const ctx = new Proxy({ measureText: (t: string) => ({ width: t.length * 7.5 }), createLinearGradient: () => ({ addColorStop: noop }) } as Record<string, unknown>, {
    get: (o, k) => (k in o ? o[k as string] : typeof k === 'string' && /^[a-z]/.test(k) && !['font', 'fillStyle', 'strokeStyle'].includes(k) ? noop : o[k as string]),
    set: (o, k, v) => ((o[k as string] = v), true),
  });
  const canvas = {
    width: 0,
    height: 0,
    style: {},
    parentElement: null,
    getContext: () => ctx,
    getBoundingClientRect: () => canvasRect,
    addEventListener: noop,
    removeEventListener: noop,
  };
  return new FanView(canvas as unknown as HTMLCanvasElement, mammaliaClade(), mammaliaTree(), true);
}

/** A foot holding `parts` (phone rects), the first the scale bar. */
function foot(parts: Rect[]): HTMLElement {
  const kids = parts.map((r) => ({ getBoundingClientRect: () => r }));
  const el = { children: kids } as unknown as HTMLElement;
  for (const k of kids) (k as unknown as { parentElement: HTMLElement }).parentElement = el;
  return kids[0] as unknown as HTMLElement;
}

const meet = (p: readonly number[], q: readonly number[]) => p[0] < q[2] && p[2] > q[0] && p[1] < q[3] && p[3] > q[1];
const boxes = (c: CutLabels) => [...c.spots.map((s) => s.box), ...c.names.map((s) => s.box), ...c.pics.map(picBox)];

describe('a fixed overlay is occupied space (ToLaD#608)', () => {
  it('giveWay: a cut label goes whole (its pill, picture and item), the others each on their own', () => {
    const spot = (x: number) => ({ box: [x, 0, x + 10, 10] }) as CutLabels['spots'][number];
    const pic = (x: number) => ({ x: x + 5, y: 30, i: 0 }) as CutLabels['pics'][number];
    const item = (k: number) => ({ head: k }) as CutLabels['items'][number];
    // (One label of the cut, pill at 0 and picture at 100: the overlay over its picture alone takes the pill too.)
    const cut: CutLabels = { spots: [spot(0), spot(200)], pics: [pic(100), pic(200)], items: [item(0), item(1)], all: [], groups: new Map(), names: [spot(100)] };
    giveWay(cut, [[95, 0, 120, 50]]);
    expect(cut.items.map((q) => q.head)).toEqual([1]);
    expect(cut.spots.map((s) => s.box[0])).toEqual([200]);
    expect(cut.pics.map((p) => [p.x, p.i])).toEqual([[205, 0]]);
    expect(cut.names).toEqual([]);
    // (No items: each on its own.)
    const gap: CutLabels = { spots: [spot(0), spot(100)], pics: [pic(100), pic(300)], items: [], all: [], groups: new Map(), names: [spot(300)] };
    giveWay(gap, [[95, 0, 120, 12]]);
    expect(gap.spots.map((s) => s.box[0])).toEqual([0]);
    expect(gap.pics.map((p) => p.x)).toEqual([105, 305]);
    expect(gap.names.map((s) => s.box[0])).toEqual([300]);
  });

  describe('on the tree on its side', () => {
    let v: FanView;
    // (The turned canvas's box on the phone: 390 wide, the view's h; under the buttons and the chain at 100.)
    const C = rect(0, 100, 390, 700);
    beforeAll(async () => {
      await loadMammalsFromFiles();
      setFlip(true);
      v = stubView(C);
    }, 120000);
    afterAll(() => setFlip(false));

    it("the foot's parts, turned into the view's px: the scale bar and the card each its own box", () => {
      // (A card's top at 480 on the phone, the scale bar over it, 20..200 across.)
      const bar = rect(20, 450, 180, 22);
      const card = rect(12, 480, 366, 400);
      v.scaleEl = foot([bar, card, rect(0, 0, 0, 0)]);
      const got = v.overlayBoxes();
      const turned = (r: Rect) => {
        const [a, b] = toView(r.left - C.left, r.top - C.top, C.width);
        const [p, q] = toView(r.right - C.left, r.bottom - C.top, C.width);
        return [Math.min(a, p), Math.min(b, q), Math.max(a, p), Math.max(b, q)];
      };
      expect(got).toEqual([turned(bar), turned(card)]);
      // (The view's x is the phone's y under the canvas's top; its y the phone's x from the right.)
      expect(got[0]).toEqual([350, 190, 372, 370]);
    });

    it('no label drawn meets the overlay; without it, some did', () => {
      const inner = v as unknown as { labelsNow(): { cut: CutLabels }; overlayBoxes(): number[][] };
      v.scaleEl = null;
      // (Every frame of a sweep across the tree at a few zooms: where labels stand, an overlay over them.)
      let hit = 0;
      const home = v.cam.sx;
      const C0 = v.cam.cx;
      for (const z of [1, 2, 4, 8])
        for (const dx of [-0.3, 0, 0.3]) {
          v.cam = { ...v.cam, sx: home * z, cx: C0 + (dx * v.w) / (home * z) };
          const free = inner.labelsNow().cut;
          const all = boxes(free);
          if (!all.length) continue;
          // (An overlay as the scale bar stands: across the labels' middle one, 22 px deep and 180 long.)
          const m = all[Math.floor(all.length / 2)];
          const over = [(m[0] + m[2]) / 2 - 11, (m[1] + m[3]) / 2 - 90, (m[0] + m[2]) / 2 + 11, (m[1] + m[3]) / 2 + 90];
          hit += all.filter((b) => meet(b, over)).length;
          inner.overlayBoxes = () => [over];
          const cut = inner.labelsNow().cut;
          delete (inner as { overlayBoxes?: unknown }).overlayBoxes;
          for (const b of boxes(cut)) expect(meet(b, over), `z ${z} dx ${dx}: ${b} meets ${over}`).toBe(false);
          // (The tap targets are the pictures drawn.)
          expect((v as unknown as { picSpots: unknown[] }).picSpots).toBe(cut.pics);
        }
      expect(hit).toBeGreaterThan(0);
    });
  });
});
