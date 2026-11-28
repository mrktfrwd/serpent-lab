/**
 * Behaviour probe: runs scenarios for a long time and measures body-shape pathologies
 * that the per-frame invariants in verify.mjs don't catch (bunching, kinks, vertical
 * zigzag, sinking through the bed). Optional screenshots at a given camera.
 *
 *   node tools/probe_behaviour.mjs [scenario ...]      (env: SEC=30, SHOT=1, CAM='{"target":[..],...}', OUT=dir)
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.URL ?? 'http://localhost:4210/';
const SEC = +(process.env.SEC ?? 30);
const OUT = process.env.OUT ?? join(ROOT, 'artifacts/probe');
const CAM = process.env.CAM ? JSON.parse(process.env.CAM) : null;
const SHOT_EVERY = +(process.env.SHOT ?? 0); // seconds between screenshots (0 = none)
const scenarios = process.argv.slice(2).length ? process.argv.slice(2)
  : ['root_slalom', 'river_emergence', 'ambush_hunt', 'tree_climb', 'bough_coil', 'prey_constriction', 'macro_anatomy'];
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, protocolTimeout: 600000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900 },
});
const page = await browser.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(`${BASE}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });

/** Shape metrics on one spine sample: [x,y,z,r,waterY,groundY][] */
function shape(sp) {
  const n = sp.length;
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let maxTurn = 0, maxTurnAt = -1, minChord = 9, minChordAt = -1, maxZig = 0, maxZigAt = -1, bedPen = 0, bedPenAt = -1, wet = 0;
  for (let i = 1; i < n - 1; i++) {
    const a = [sp[i][0] - sp[i - 1][0], sp[i][1] - sp[i - 1][1], sp[i][2] - sp[i - 1][2]];
    const b = [sp[i + 1][0] - sp[i][0], sp[i + 1][1] - sp[i][1], sp[i + 1][2] - sp[i][2]];
    const la = Math.hypot(...a), lb = Math.hypot(...b);
    const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
    const ang = Math.acos(Math.max(-1, Math.min(1, c)));
    if (ang > maxTurn) { maxTurn = ang; maxTurnAt = i; }
    // vertical zigzag: joint height vs neighbour mean, relative to radius
    const z = Math.abs(sp[i][1] - 0.5 * (sp[i - 1][1] + sp[i + 1][1])) / sp[i][3];
    if (z > maxZig) { maxZig = z; maxZigAt = i; }
  }
  const W = 8;
  for (let i = 0; i + W < n; i++) {
    let arc = 0;
    for (let k = i; k < i + W; k++) arc += d(sp[k], sp[k + 1]);
    const r = d(sp[i], sp[i + W]) / arc;
    if (r < minChord) { minChord = r; minChordAt = i; }
  }
  for (let i = 0; i < n; i++) {
    const pen = sp[i][5] - (sp[i][1] - sp[i][3]);
    if (pen > bedPen) { bedPen = pen; bedPenAt = i; }
    if (sp[i][1] < sp[i][4]) wet++;
  }
  return { maxTurn, maxTurnAt, minChord, minChordAt, maxZig, maxZigAt, bedPen, bedPenAt, wetFrac: wet / n };
}

const report = {};
for (const sc of scenarios) {
  await page.evaluate((id) => window.__lab.scenario(id, true), sc);
  if (CAM) await page.evaluate((c) => window.__lab.setCam(c), CAM);
  if (process.env.GIZMOS) await page.evaluate(() => window.__lab.setGizmos(true));
  const STEP = 0.25;
  const worst = { maxTurn: 0, minChord: 9, maxZig: 0, bedPen: 0 };
  const series = [];
  let lastShot = -1e9, prevHead = null, maxHeadJump = 0, maxSeg = 1, maxSelf = 0, maxBark = 0;
  for (let t = 0; t < SEC; t += STEP) {
    const st = await page.evaluate((s) => window.__lab.simOnly(s), STEP);
    const sp = await page.evaluate(() => window.__lab.spine());
    const m = shape(sp);
    const head = sp[0];
    if (prevHead) maxHeadJump = Math.max(maxHeadJump, Math.hypot(head[0] - prevHead[0], head[1] - prevHead[1], head[2] - prevHead[2]) / STEP);
    prevHead = head;
    maxSeg = Math.max(maxSeg, st.maxSegRatio); maxSelf = Math.max(maxSelf, st.maxSelfPen); maxBark = Math.max(maxBark, st.maxBarkPen);
    const row = { t: +(t + STEP).toFixed(2), stage: st.huntStage || '', head: head.slice(0, 3), ...Object.fromEntries(Object.entries(m).map(([k, v]) => [k, +(+v).toFixed(3)])) };
    series.push(row);
    if (m.maxTurn > worst.maxTurn) Object.assign(worst, { maxTurn: m.maxTurn, maxTurnT: row.t, maxTurnAt: m.maxTurnAt });
    if (m.minChord < worst.minChord) Object.assign(worst, { minChord: m.minChord, minChordT: row.t, minChordAt: m.minChordAt });
    if (m.maxZig > worst.maxZig) Object.assign(worst, { maxZig: m.maxZig, maxZigT: row.t, maxZigAt: m.maxZigAt });
    if (m.bedPen > worst.bedPen) Object.assign(worst, { bedPen: m.bedPen, bedPenT: row.t, bedPenAt: m.bedPenAt });
    if (SHOT_EVERY && row.t - lastShot >= SHOT_EVERY - 1e-6) {
      lastShot = row.t;
      await page.evaluate(() => window.__lab.play(1 / 60));
      if (CAM) await page.evaluate((c) => window.__lab.setCam(c), CAM);
      await page.screenshot({ path: join(OUT, `${sc}_t${String(row.t.toFixed(1)).padStart(5, '0')}.jpg`), quality: 82, type: 'jpeg' });
    }
  }
  for (const k of ['maxTurn', 'minChord', 'maxZig', 'bedPen']) worst[k] = +worst[k].toFixed(3);
  const wetMean = series.reduce((a, r) => a + r.wetFrac, 0) / series.length;
  report[sc] = { worst, wetMean: +wetMean.toFixed(2), maxHeadSpeed: +maxHeadJump.toFixed(2), maxSeg, maxSelf, maxBark };
  writeFileSync(join(OUT, `${sc}_series.json`), JSON.stringify(series));
  console.log(sc, JSON.stringify(report[sc]));
}
console.log('errors', errs.length, errs.slice(0, 3));
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
await browser.close();
