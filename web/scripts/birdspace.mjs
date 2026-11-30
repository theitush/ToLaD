// How close neighbouring lineages stand on screen (ToLaD#613): the amniotes' home, the birds and the mammals framed
// as their levels and zoomed in 2×, 4×, 8× across that frame (its time frame kept), a shot of each and the drawn layer's gaps on rows
// just under "now": the runs of drawn pixels (alpha > 0) across the screen, and the gaps between them (CSS px).
//   npm run build:single && node scripts/birdspace.mjs <out-dir> [prefix]     (390×844, DSF 2; Q=… extra query, e.g. tree=mammals)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { pageUrl } from './pageurl.mjs';

const OUT = process.argv[2] || 'perf-out/birdspace';
const PREFIX = process.argv[3] || 'b';
mkdirSync(OUT, { recursive: true });
const q = process.env.Q || 'tree=amniotes';
const mammalsOnly = /tree=mammals/.test(q);
const ZOOMS = (process.env.ZOOMS || '1,2,4,8').split(',').map(Number);
const scenes = [['home', null, 1]];
for (const clade of mammalsOnly ? [] : ['Aves', 'Mammalia']) for (const z of ZOOMS) scenes.push([`${clade.toLowerCase()}-x${z}`, clade, z]);
if (mammalsOnly) for (const c of ['Rodentia', 'Chiroptera']) for (const z of ZOOMS) scenes.push([`${c.toLowerCase()}-x${z}`, c, z]);

const browser = await chromium.launch({ headless: true });
const served = await pageUrl(q);
const rows = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', String(e)));
  await page.goto(served.url);
  await page.waitForFunction(() => !!window.__fan, null, { timeout: Number(process.env.LOAD_MS || 600000) });
  for (const [name, clade, z] of scenes) {
    const m = await page.evaluate(
      ([clade, z]) => {
        const f = window.__fan;
        f.tap(-1e6, -1e6);
        // (Zoomed z × the level's own frame across, about its centre, its time frame kept.)
        const fr = clade ? f.levelCamera(clade) : f.homeCamera();
        f.cam = { ...fr, sx: fr.sx * z };
        f.camera.settle();
        f.draw();
        const g = f.gl.gl;
        const [W, H] = [g.drawingBufferWidth, g.drawingBufferHeight];
        const px = new Uint8Array(W * H * 4);
        g.readPixels(0, 0, W, H, g.RGBA, g.UNSIGNED_BYTE, px);
        const dpr = W / f.w;
        const nowS = f.toScreen(0, f.yNow)[1];
        // (Rows 8, 24 and 48 CSS px under "now": the leaves' tops, before the forks below.)
        const out = [];
        for (const dy of [8, 24, 48]) {
          const yc = nowS + dy;
          if (yc < 0 || yc >= f.h) continue;
          const r = H - 1 - Math.round(yc * dpr);
          const runs = [];
          let a = -1;
          for (let x = 0; x <= W; x++) {
            const on = x < W && px[(r * W + x) * 4 + 3] > 8;
            if (on && a < 0) a = x;
            if (!on && a >= 0) {
              runs.push([a / dpr, x / dpr]);
              a = -1;
            }
          }
          const gaps = [];
          for (let i = 1; i < runs.length; i++) gaps.push(runs[i][0] - runs[i - 1][1]);
          const widths = runs.map(([l, r]) => r - l);
          const drawn = widths.reduce((s, w) => s + w, 0);
          const span = runs.length ? runs[runs.length - 1][1] - runs[0][0] : 0;
          out.push({ dy, runs: runs.length, gaps, widths, drawn, span });
        }
        const lod = f.lodNow();
        return { out, merged: lod ? lod.merged.length : -1, sx: f.cam.sx, nowS };
      },
      [clade, z],
    );
    const q2 = (a, p) => {
      if (!a.length) return NaN;
      const s = [...a].sort((x, y) => x - y);
      return s[Math.min(s.length - 1, Math.floor(p * s.length))];
    };
    for (const o of m.out) {
      const row = {
        scene: name,
        dy: o.dy,
        lineages: o.runs,
        gapMin: q2(o.gaps, 0),
        gapP10: q2(o.gaps, 0.1),
        gapMed: q2(o.gaps, 0.5),
        under1: o.gaps.filter((g) => g < 1).length,
        widthMed: q2(o.widths, 0.5),
        drawnShare: o.span ? o.drawn / o.span : NaN,
        merged: m.merged,
      };
      rows.push(row);
      console.log(
        `${name.padEnd(14)} +${String(o.dy).padStart(2)}px  ${String(o.runs).padStart(4)} lineages  gap min ${row.gapMin.toFixed(1)} p10 ${row.gapP10.toFixed(1)} med ${row.gapMed.toFixed(1)}  (${row.under1} under 1 px)  width med ${row.widthMed.toFixed(1)}  drawn ${(100 * row.drawnShare).toFixed(0)}%  merged ${m.merged}`,
      );
    }
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT, `${PREFIX}-${name}.png`), timeout: 300000 });
  }
  writeFileSync(join(OUT, `${PREFIX}-gaps.json`), JSON.stringify(rows, null, 1));
} finally {
  served.close();
  await browser.close();
}
