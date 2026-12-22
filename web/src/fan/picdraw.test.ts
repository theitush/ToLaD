// A picture that loads or fades in draws the 2D layer again, not the tree (ToLaD#502): the frame it asks for makes the same 2D
// calls a whole draw makes, and leaves the GPU layer, the fold and the labels' places alone; anything else asks for a whole one.
import { beforeAll, describe, expect, it } from 'vitest';
import { Batches } from './meshgl';
import { CARNIVORA } from './panthera';
import { CARNIVORA_TREE } from './splits';
import { FanView } from './view';

let now = 1000;
let rafs: ((t: number) => void)[] = [];
let calls: string[] = [];
const images: { ok: (v?: unknown) => void; bad: (e?: unknown) => void }[] = [];

/** The calls that put pixels down, or make the path or the transform they are put down by. */
const PAINT = /^(clearRect|fillRect|strokeRect|fill|stroke|fillText|strokeText|drawImage|clip)$/;
/**
 * A 2D context that writes down what it paints: each painting call with the state it paints in (font, inks, alpha: save and restore
 * kept), and the path and transform calls between. A font set only to measure a text paints nothing, and is not written down.
 */
function recorder(): Record<string, unknown> {
  const name = (a: unknown) => (typeof a === 'number' || typeof a === 'string' || Array.isArray(a) ? JSON.stringify(a) : typeof a === 'object' && a && 'made' in a ? String(a.made) : typeof a);
  let state: Record<string, unknown> = { globalAlpha: 1 };
  const kept: Record<string, unknown>[] = [];
  return new Proxy({} as Record<string, unknown>, {
    get: (_, k) => {
      const f = String(k);
      if (f === 'measureText') return (t: string) => ({ width: t.length * 7.5 });
      if (f === 'createLinearGradient')
        return (...a: unknown[]) => {
          const g = { made: `gradient ${a.map(name)}`, addColorStop: (...b: unknown[]) => void (g.made += ` ${b.map(name)}`) };
          return g;
        };
      if (f in state) return state[f];
      if (f === 'save') return () => void kept.push({ ...state });
      if (f === 'restore') return () => void (state = kept.pop() ?? state);
      return (...a: unknown[]) => void calls.push(`${f} ${a.map(name)}${PAINT.test(f) ? ` | ${Object.keys(state).sort().map((q) => `${q}=${name(state[q])}`)}` : ''}`);
    },
    set: (_, k, v) => ((state[String(k)] = v), true),
  });
}

function view(): { v: FanView; ends: () => number } {
  const g = globalThis as Record<string, unknown>;
  const none = () => {};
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
  g.requestAnimationFrame = (f: (t: number) => void) => rafs.push(f);
  g.cancelAnimationFrame = none;
  g.Image = class {
    naturalWidth = 250;
    naturalHeight = 200;
    decode() {
      return new Promise((ok, bad) => images.push({ ok, bad }));
    }
  };
  const ctx = recorder();
  const canvas = { width: 0, height: 0, style: {}, parentElement: null, getContext: () => ctx, getBoundingClientRect: () => ({ width: 390, height: 780, left: 0, top: 0, right: 390, bottom: 780 }), addEventListener: none, removeEventListener: none };
  const v = new FanView(canvas as unknown as HTMLCanvasElement, CARNIVORA, CARNIVORA_TREE, true);
  let ends = 0;
  (v as unknown as { gl: unknown }).gl = Object.assign(new Batches(), { lost: false, end: () => void ends++ });
  // (A context that reads as not lost: the recorder answers any name with a function.)
  Object.defineProperty(v, 'contextLost', { value: false });
  return { v, ends: () => ends };
}
/** The frames asked for, run until none is (or `most`), the clock on by 16 ms each. */
function run(most = 100): number {
  let n = 0;
  for (; rafs.length && n < most; n++) {
    now += 16;
    const f = rafs;
    rafs = [];
    for (const g of f) g(now);
  }
  return n;
}
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('a picture that loads (ToLaD#502)', () => {
  let v: FanView;
  let ends: () => number;
  beforeAll(async () => {
    performance.now = () => now;
    ({ v, ends } = view());
    v.request();
    run();
    // (The fold's rest frame, on its timer; and the level's, at most every LEVEL_MS.)
    await wait(600);
    now += 1000;
    v.request();
    run();
    await wait(600);
    run();
  });

  it('draws the 2D layer alone, one frame at a time, with the calls of a whole draw', async () => {
    expect(v.cutLast!.pics.length).toBeGreaterThan(0);
    expect(images.length).toBeGreaterThan(1);
    const drawn = ends();
    // Two load before the next frame: one frame for both.
    images.shift()!.ok();
    images.shift()!.ok();
    await wait();
    expect(rafs.length).toBe(1);
    calls = [];
    run(1);
    const alone = calls;
    expect(ends()).toBe(drawn);
    expect(alone.some((c) => c.startsWith('drawImage'))).toBe(true);
    calls = [];
    v.draw();
    expect(ends()).toBe(drawn + 1);
    expect(calls).toEqual(alone);
    // (That draw asked for the fade's next frame too: the rest of the fade, the 2D layer alone, then at rest.)
    const n = run();
    expect(n).toBeGreaterThan(3);
    expect(n).toBeLessThan(20);
    expect(ends()).toBe(drawn + 1);
  });

  it('draws whole for anything else: asked for beside a picture, the camera moved, a picture that failed', async () => {
    const pics = () => (v as unknown as { requestPics(): void }).requestPics();
    let e = ends();
    pics();
    v.request();
    run(1);
    expect(ends()).toBe(e + 1);
    run();
    e = ends();
    v.cam = { ...v.cam, cx: v.cam.cx + 1 / v.cam.sx };
    pics();
    run(1);
    expect(ends()).toBe(e + 1);
    run();
    await wait(600);
    run();
    e = ends();
    // (Each URL fails in turn: the small one, then the stored one.)
    while (images.length) {
      images.shift()!.bad();
      await wait();
    }
    run(1);
    expect(ends()).toBe(e + 1);
  });
});
