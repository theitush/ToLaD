// The heights a strand is sampled at and its samples there (ToLaD#502): the list as it was first written, a height no feature stands at
// sampled once for both its sides, and a sample kept from an earlier view the same, to the bit, as one worked out now.
import { describe, expect, it } from 'vitest';
import { layoutFan, type FanBranch, type Tess } from './layout';
import { CARNIVORA } from './panthera';
import { CARNIVORA_TREE } from './splits';
import { CutMemo, TwigModel } from './twigs';

/** Tess.cuts as first written: the features kept, listed, then merged with the grid. */
function listed(t: Tess, b: FanBranch, y0: number, y1: number, sy: number, maxPx: number): number[] {
  const lo = Math.max(y0, b.tipY);
  const hi = Math.min(y1, t.bottom);
  if (!(hi > lo)) return [];
  const cell = 2 ** Math.floor(Math.log2(maxPx / 4 / sy));
  const splits = new Set(t.paths.y.subarray(b.pAt, b.pAt + b.pN));
  const feat: number[] = [];
  let last = NaN;
  for (const y of t.bounds(b)) {
    if (y <= lo || y >= hi) continue;
    const c = Math.floor(y / cell);
    if (c === last && !splits.has(y)) continue;
    last = c;
    feat.push(y);
  }
  const step = 2 ** Math.floor(Math.log2(maxPx / sy));
  const u = [lo];
  const put = (y: number) => {
    if (y - u[u.length - 1] > 1e-9 * Math.max(1, Math.abs(y))) u.push(y);
  };
  let j = 0;
  for (let y = Math.floor(lo / step + 1) * step; y < hi; y += step) {
    while (j < feat.length && feat[j] <= y) put(feat[j++]);
    put(y);
  }
  while (j < feat.length) put(feat[j++]);
  put(hi);
  if (u[u.length - 1] < hi) u.push(hi);
  return u;
}

describe('the heights a strand is sampled at (ToLaD#502)', () => {
  const fan = layoutFan(CARNIVORA, 'linear', CARNIVORA_TREE);
  const t = fan.tess;
  const some = fan.branches.filter((_, i) => i % 9 === 0);
  // (Whole, then nearer the tip and finer, then back out: each view shares heights with the one before.)
  const views = (b: FanBranch): [number, number, number][] => [
    [-1e9, 1e9, 1],
    [b.tipY - 5, b.tipY + 200, 4],
    [b.tipY + 1, b.tipY + 60, 23],
    [b.tipY - 5, b.tipY + 200, 4],
    [b.splitY - 3, b.splitY + 3, 190],
    [-1e9, 1e9, 1],
  ];

  it('are the list as first written', () => {
    for (const b of some) for (const [y0, y1, sy] of views(b)) expect(t.cuts(b, y0, y1, sy, 4)).toEqual(listed(t, b, y0, y1, sy, 4));
  });

  it('are sampled as sample() samples each side, once where no feature stands', () => {
    let once = 0;
    let twice = 0;
    const a = new Float64Array(8);
    const s = new Float64Array(8);
    const wide = new Float64Array(8);
    for (const b of some) {
      const m = new TwigModel(b, fan.time, 'linear');
      for (const [y0, y1, sy] of views(b)) {
        const { ys, plain } = t.cutsInto(b, y0, y1, sy, 4);
        for (let k = 0; k < ys.length; k++) {
          const y = ys[k];
          const e = 1e-9 * Math.max(1, Math.abs(y));
          m.pair(y, plain[k] === 1, a, 0);
          m.sample(y + e, s, 0);
          m.sample(y - e, s, 4);
          m.leftPair(y, s, 0);
          // (Just below it always to the bit; just above too at a feature. Elsewhere the lanes run on through it: between its two sides,
          // 2e apart, they move no more than their slope takes them, about a fifth of the way they go over 10e. A step goes all of it.)
          for (let i = 0; i < 4; i++) if (a[i] !== s[i]) throw new Error(`${b.sp.sci} at ${y}, below ${i}: ${a[i]}, not ${s[i]}`);
          m.sample(y + 5 * e, wide, 0);
          m.sample(y - 5 * e, wide, 4);
          for (let i = 4; i < 8; i++) {
            const off = Math.abs(a[i] - s[i]);
            // (The left edge from its centre and its width: as far as either takes it.)
            const goes = Math.max(Math.abs(wide[i] - wide[i - 4]), i === 4 ? Math.abs(wide[5] - wide[1]) : 0);
            if (off > (plain[k] ? 0.6 * goes + 1e-10 * Math.abs(s[i]) : 0)) throw new Error(`${b.sp.sci} at ${y}, above ${i}: ${a[i]}, not ${s[i]} (plain ${plain[k]})`);
          }
          if (plain[k]) once++;
          else twice++;
        }
      }
    }
    expect(once).toBeGreaterThan(1000);
    expect(twice).toBeGreaterThan(1000);
  });

  it('keep their samples from view to view, the same as worked out now', () => {
    for (const b of some) {
      const m = new TwigModel(b, fan.time, 'linear');
      const kept = new CutMemo(m);
      let n = 0;
      for (const [y0, y1, sy] of views(b)) {
        const c = t.cutsInto(b, y0, y1, sy, 4);
        const v = kept.update(c.ys, c.plain);
        n += kept.n - kept.fresh;
        const now = new CutMemo(m);
        const w = now.update(c.ys, c.plain);
        expect(kept.n).toBe(c.ys.length);
        expect(now.fresh).toBe(now.n);
        for (let i = 0; i < 8 * now.n; i++) if (v[i] !== w[i]) throw new Error(`${b.sp.sci} at ${c.ys[i >> 3]}, ${i % 8}: kept ${v[i]}, now ${w[i]}`);
      }
      expect(n).toBeGreaterThan(0);
    }
  });
});
