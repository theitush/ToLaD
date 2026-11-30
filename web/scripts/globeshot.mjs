// The card's range globe (ToLaD#267) at 390×844, default headless (no GPU flags), from the built page (dist-single,
// served over http on a free port, as pages.yml stages it): one card per species (by scientific name, the mammal level
// so every mammal is there), each shot whole and its photo and globe alone (<name>-media.png), then one species' globe
// dragged and shown alone (the lion's; ALONE=Genus species another's, ToLaD#605).
//   npm run build:single && node scripts/globeshot.mjs <out-dir> [Genus species,...]
// Env: TREE=amniotes, the amniotes' page (ToLaD#601: the reptiles' globes).
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { pageUrl } from './pageurl.mjs';

const OUT = process.argv[2] || 'perf-out/globe';
const SPECIES = process.argv[3]
  ? process.argv[3].split(',')
  : ['Panthera leo', 'Panthera uncia', 'Vulpes vulpes', 'Cryptoprocta ferox', 'Panthera spelaea', 'Bos primigenius', 'Balaenoptera musculus'];
const ALONE = process.env.ALONE || 'Panthera leo';
mkdirSync(OUT, { recursive: true });
const served = await pageUrl(process.env.TREE === 'amniotes' ? 'tree=amniotes' : 'level=mammals', 'dist-single');
const browser = await chromium.launch({ headless: true });
let bad = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', String(e)));
  page.on('console', (m) => m.type() === 'error' && console.log('console', m.text().slice(0, 400)));
  const fetched = [];
  page.on('request', (r) => fetched.push(new URL(r.url()).pathname));
  await page.goto(served.url);
  await page.waitForFunction(() => (window.__fan?.fan.branches.length ?? 0) > 3000, null, { timeout: 180000 });
  await page.waitForTimeout(1500);
  console.log('before any card:', fetched.filter((p) => /globe/.test(p)).join(' ') || 'no globe files fetched');
  for (const sci of SPECIES) {
    const ok = await page.evaluate((sci) => {
      const f = window.__fan;
      const b = f.fan.branches.find((b) => b.sp.sci === sci);
      if (!b) return false;
      f.onSelect({ sp: b.sp, ageMa: b.sp.t1 });
      return true;
    }, sci);
    if (!ok) {
      console.log(sci, 'not in the fan');
      bad++;
      continue;
    }
    // (No GPU: a card's globe can take minutes on a loaded machine; wait on what the page shows.)
    await page.waitForSelector('.card-sp .globe:not(.loading) canvas, .card-sp .range', { timeout: 600000 }).catch(() => {});
    await page.waitForTimeout(400);
    const what = await page.evaluate(() => (document.querySelector('.card-sp .globe canvas') ? 'globe' : document.querySelector('.card-sp .range') ? 'wikimedia map' : 'none'));
    const name = sci.toLowerCase().replace(/ /g, '-');
    await page.screenshot({ path: `${OUT}/${name}.png` });
    await (await page.$('.card-sp .media'))?.screenshot({ path: `${OUT}/${name}-media.png` });
    console.log(sci, what);
  }
  console.log('after:', [...new Set(fetched.filter((p) => /globe/.test(p)))].join(' '));
  // ALONE's globe dragged a quarter turn west, then tapped: alone, full screen (ToLaD#506).
  await page.evaluate((sci) => {
    const f = window.__fan;
    const b = f.fan.branches.find((b) => b.sp.sci === sci);
    f.onSelect({ sp: b.sp, ageMa: b.sp.t1 });
  }, ALONE);
  await page.waitForSelector('.card-sp .globe:not(.loading) canvas', { timeout: 600000 });
  await page.waitForTimeout(300);
  const box = await (await page.$('.card-sp .globe canvas')).boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(cx + k * 6, cy - k * 2);
  await page.mouse.up();
  await page.waitForTimeout(200);
  const alone = ALONE.toLowerCase().replace(/ /g, '-');
  await page.screenshot({ path: `${OUT}/${alone}-dragged.png` });
  await page.mouse.click(cx, cy);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${alone}-big.png` });
} finally {
  await browser.close();
  served.close();
}
process.exit(bad ? 1 : 0);
