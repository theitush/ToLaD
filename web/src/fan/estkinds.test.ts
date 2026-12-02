// The estimate kinds' marks on the GPU (ToLaD#615): a chord's kind and share packed into SegBatch's floats, unpacked by
// SEG_VS (expandChords, its arithmetic in JS): the geometry and every alpha as the chord unmarked, only the living lanes'
// colour moved towards the kind's.
import { expect, it } from 'vitest';
import { Batches, expandChords, RectBatch } from './meshgl';
import { CHORD_STYLE } from './view';
it('packs a kind and its share and unpacks them as SEG_VS does', () => {
  for (const [kind, share, dim, gray] of [[0, 0, 0, true], [3, 1, 0, false], [2, 0.5, 0.6, true], [4, 0.05, 0.6, false], [1, 0.999, 0.3, true]] as const) {
    const b = new Batches();
    b.lanes().push(10, 20, 15, 0, 12, 20, 15, 30, gray, dim, kind, share);
    const plain = new Batches();
    plain.lanes().push(10, 20, 15, 0, 12, 20, 15, 30, gray, dim);
    const A = expandChords(b, 390, CHORD_STYLE, new RectBatch());
    const P = expandChords(plain, 390, CHORD_STYLE, new RectBatch());
    expect(A.n).toBe(P.n);
    const q = Math.round(share * 255);
    for (let i = 0; i < A.n; i++) {
      const a = [...A.f.subarray(12 * i, 12 * i + 12)];
      const p = [...P.f.subarray(12 * i, 12 * i + 12)];
      // geometry and alpha the same; colour moved toward the kind's where marked
      expect([a[0], a[1], a[2], a[3], a[7], a[8], a[9]]).toEqual([p[0], p[1], p[2], p[3], p[7], p[8], p[9]]);
      if (!q || (gray && i === 0)) expect(a.slice(4, 7)).toEqual(p.slice(4, 7));
      else expect(a.slice(4, 7)).not.toEqual(p.slice(4, 7));
    }
  }
});
