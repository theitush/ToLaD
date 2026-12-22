// A fold that stops always comes to rest, whatever the frames' timing (ToLaD#591). Its rest frame is asked for by a timer
// FOLD_REST_MS after it last moved; the timer can fire while a frame is already pending (on a slow phone, or a SwiftShader
// page: frames 0.4-0.8 s apart), its ask lost to that frame: the view was left with the fold "moving" till the next touch.
// And what the fold does not move, no frame moves (ToLaD#647): the level worked out while a finger pans (the chain of groups,
// five times a second) laid the fold out at other zooms and put it back, which was read as a move, and a moving fold drew
// its merged clades on a grid twice as coarse: thin ribbons stepped by up to 5 px and back all through a pan.
// Frames (requestAnimationFrame) and timers are run by hand here.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setFlip } from './flip';
import { loadMammalsFromFiles } from './mammals-node';
import { RectBatch } from './meshgl';
import { mammaliaClade } from './panthera';
import { mammaliaTree } from './splits';
import type { Camera } from './camera';
import type { FanNode } from './layout';
import { Lod } from './lod';
import { Ribbons, ROW_FINE } from './ribbons';
import { CHORD_TOL_PX } from './twigs';
import { FanView } from './view';

/** The frames asked for (requestAnimationFrame's callbacks), run by hand. */
const asked: FrameRequestCallback[] = [];

function stubView(): FanView {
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
  g.requestAnimationFrame = (cb: FrameRequestCallback) => asked.push(cb);
  g.cancelAnimationFrame = noop;
  g.document = { createElement: () => ({ textContent: '' }) };
  const ctx = new Proxy({ measureText: (t: string) => ({ width: t.length * 7.5 }), getTransform: () => ({ a: 1, d: 1, e: 0, f: 0 }), createLinearGradient: () => ({ addColorStop: noop }) } as Record<string, unknown>, {
    get: (o, k) => (k in o ? o[k as string] : typeof k === 'string' && /^[a-z]/.test(k) && !['font', 'fillStyle', 'strokeStyle'].includes(k) ? noop : o[k as string]),
    set: (o, k, v) => ((o[k as string] = v), true),
  });
  const canvas = {
    width: 0,
    height: 0,
    style: {},
    parentElement: null,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ width: 390, height: 844, left: 0, top: 0, right: 390, bottom: 844 }),
    addEventListener: noop,
    removeEventListener: noop,
  };
  return new FanView(canvas as unknown as HTMLCanvasElement, mammaliaClade(), mammaliaTree(), true);
}

type LanePts = { n: number; x: ArrayLike<number>; y: ArrayLike<number> };
type Inner = {
  cam: Camera;
  w: number;
  h: number;
  foldMoving: boolean;
  gl: unknown;
  homeCamera(): Camera;
};

describe('the fold comes to rest whatever the frames\' timing', () => {
  let v: FanView;
  const I = () => v as unknown as Inner;
  beforeAll(async () => {
    await loadMammalsFromFiles();
    setFlip(true);
    v = stubView();
    const under = new RectBatch();
    const over = new RectBatch();
    I().gl = {
      under,
      over,
      begin() {
        under.n = over.n = 0;
      },
      end() {},
    };
  }, 600000);
  afterAll(() => {
    vi.useRealTimers();
    setFlip(false);
  });

  /** The next frame asked for, drawn. */
  const frame = () => asked.shift()!(performance.now());
  /** Frames and timers run till none is left (at most `max` rounds): the view as it stands once nothing more happens. */
  const idle = (max = 400) => {
    for (let k = 0; k < max && (asked.length || vi.getTimerCount()); k++) {
      if (asked.length) frame();
      else vi.advanceTimersToNextTimer();
    }
    expect(asked.length + vi.getTimerCount()).toBe(0);
  };

  it('its rest frame asked for again when its timer fired while a frame was pending', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    I().cam = I().homeCamera();
    v.request();
    idle();
    expect(I().foldMoving).toBe(false);
    for (const k of [1, 2, 3]) {
      // (The fold moves: here its version alone; one frame, its rest frame's timer armed.)
      v.fan.tess.fold!.ver++;
      v.request();
      frame();
      expect(I().foldMoving).toBe(true);
      // (A frame pending (the settle's, a picture's, any), the timer firing before it is drawn: its ask lost to it.)
      v.request();
      vi.advanceTimersByTime(1000);
      // (Whatever comes, at rest.)
      frame();
      idle();
      expect(I().foldMoving, `move ${k}`).toBe(false);
    }
  }, 600000);

  /** Every merged clade's points as drawMerged makes them, in world units, by clade (its first strand): [x, y] each. */
  const drawn = (): Map<number, number[]> => {
    const out = new Map<number, number[]>();
    const P = v as unknown as { drawMerged(n: FanNode, top?: number): void; drawLanesOff(pts: LanePts): void };
    const { cam, w, h } = I();
    const [dm, dl] = [P.drawMerged, P.drawLanesOff];
    let at = -1;
    P.drawMerged = (n, top) => ((at = n.strands[0].index), dm.call(v, n, top), (at = -1), undefined);
    P.drawLanesOff = (pts) => {
      if (at < 0) return;
      const a: number[] = [];
      for (let i = 0; i < pts.n; i++) a.push((pts.x[i] - w / 2) / cam.sx + cam.cx, (pts.y[i] - h / 2) / cam.sy + cam.cy);
      out.set(at, a);
    };
    v.draw();
    P.drawMerged = dm;
    P.drawLanesOff = dl;
    return out;
  };
  /** Ita's view: the even-toed mammals and the bats, some way in. */
  const near = () => {
    const c = v.levelCamera('Mammalia')!;
    I().cam = { ...c, sx: c.sx * 4 };
    v.request();
    idle();
  };

  it('a pan with the level worked out under it moves no merged clade in the world', () => {
    near();
    const fold = v.fan.tess.fold!;
    const grid = fold.gridH;
    const was = drawn();
    expect(was.size).toBeGreaterThan(50);
    v.gestureStart();
    for (let k = 0; k < 4; k++) {
      v.pan(3.3, 0);
      v.levelNow(true);
      const now = drawn();
      expect(fold.gridH).toBe(grid);
      let n = 0;
      let off = 0;
      for (const [i, a] of now) {
        const b = was.get(i);
        if (!b) continue;
        n++;
        if (a.length !== b.length) off = Infinity;
        else for (let q = 0; q < a.length; q += 2) off = Math.max(off, Math.abs(a[q] - b[q]) * I().cam.sx, Math.abs(a[q + 1] - b[q + 1]) * I().cam.sy);
      }
      expect(n).toBeGreaterThan(50);
      expect(off, `frame ${k}`).toBeLessThan(1e-3);
    }
    v.gestureEnd();
    idle();
  }, 600000);

  it("a merged clade's edge stands where its hull does, whatever the grid: a chord's tolerance, or a finest row off", () => {
    near();
    const { cam } = I();
    const fold = v.fan.tess.fold!;
    const H = fold.gridH;
    const lod = v.lodNow()!;
    for (const grid of [H, 2 * H]) {
      fold.setGrid(grid);
      const rows = new Ribbons();
      const tol = CHORD_TOL_PX / cam.sx;
      let worst = 0;
      for (const n of lod.merged) {
        const [i0, i1] = [n.strands[0].index, n.strands[n.strands.length - 1].index];
        const R = rows.of(fold, lod, n, i0, i1);
        const k0 = Math.ceil(Lod.top(n) / grid);
        for (let k = k0; k < k0 + 12; k++) {
          const M: number[] = [];
          R.between(k, tol, M);
          const at = [0, ...M, ROW_FINE];
          for (let s = 0; s + 1 < at.length; s++) {
            // (A stretch one finest row tall holds what turns inside it.)
            if (at[s + 1] - at[s] < 2) continue;
            const a = R.fineRow(k, at[s], [0, 0]);
            const b = R.fineRow(k, at[s + 1], [0, 0]);
            for (let q = at[s] + 1; q < at[s + 1]; q++) {
              const u = (q - at[s]) / (at[s + 1] - at[s]);
              const e = fold.extent(i0, i1, k + q / ROW_FINE);
              worst = Math.max(worst, Math.abs(e[0] - a[0] - (b[0] - a[0]) * u) * cam.sx, Math.abs(e[1] - a[1] - (b[1] - a[1]) * u) * cam.sx);
            }
          }
        }
      }
      expect(worst, `grid ${grid}`).toBeLessThan(1);
    }
    fold.setGrid(H);
  }, 600000);
});
