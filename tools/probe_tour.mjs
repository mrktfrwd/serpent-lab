/**
 * Walk-mode map tour: node tools/probe_tour.mjs <out.jpg> [tag]
 * Stands at 12 points spread over the whole walkable map (both banks, the ford, the far corners and the edges of the
 * set), looks along a set direction and renders each at 1280x720; tiles a labelled 4x3 contact sheet.
 * Env: SCEN (scenario, default bough_coil), SIMT (sim seconds), W/H per tile, ONLY=comma list of indices.
 */
import puppeteer from 'puppeteer-core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [, , out = 'artifacts/probe/tour.jpg'] = process.argv;
const FF = '/Users/joeasare/.local/bin/ffmpeg';
const W = +(process.env.W ?? 1280), H = +(process.env.H ?? 720);
const P = Math.PI;
// x, z, yaw (0 looks down -Z, -pi/2 looks to +X), pitch, label
export const TOUR = [
  [-17, -24, -0.9, 0.02, 'T01 far upstream, left wall'],
  [13, -17, P * 0.45, 0.04, 'T02 right bank upstream, toward river'],
  [-6, -11, -0.35, 0.18, 'T03 under the cypress, river'],
  [7, -2, P * 0.62, -0.06, 'T04 right bank, haul boulders'],
  [0.5, 8.6, 0.05, -0.02, 'T05 on the ford, upstream'],
  [6.5, 9.5, P * 0.85, -0.12, 'T06 by the fallen log'],
  [-10, -6, P * 0.5 + 0.3, 0.0, 'T07 game trail, forest'],
  [-21, 2, 0.3, 0.06, 'T08 west edge, along the wall'],
  [2, 19, 0, 0.0, 'T09 downstream edge'],
  [-13, 14, -2.2, -0.05, 'T10 left bank downstream'],
  [19, 10, -P * 0.5 - 0.2, 0.03, 'T11 right forest, east'],
  [-4, 3.5, P * 0.25, 0.55, 'T12 look up, cypress crown'],
];
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', `--window-size=${W},${H}`], defaultViewport: { width: W, height: H },
});
const page = await browser.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
await page.evaluate((s, t) => { window.__lab.scenario(s, true); if (t) window.__lab.simOnly(t); }, process.env.SCEN ?? 'bough_coil', +(process.env.SIMT ?? 2));
const dir = path.join(path.dirname(out), path.basename(out, '.jpg') + '_tiles');
fs.mkdirSync(dir, { recursive: true });
const only = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null;
const tiles = [];
for (let i = 0; i < TOUR.length; i++) {
  if (only && !only.includes(i + 1)) continue;
  const [x, z, yaw, pitch, label] = TOUR[i];
  const r = await page.evaluate((x, z, yaw, pitch) => {
    const L = window.__lab;
    L.walk(true, { x, z, yaw, pitch });
    L.walkInput({ f: 0, yaw, pitch });
    const s = L.walkStep(1.2);
    const p = L.perf(20);
    return { feet: s.feet, depth: s.depth, ms: p.ms, tris: p.tris, calls: p.calls };
  }, x, z, yaw, pitch);
  const f = path.join(dir, `t${String(i + 1).padStart(2, '0')}.jpg`);
  await page.screenshot({ path: f, type: 'jpeg', quality: 88 });
  tiles.push({ f, label });
  console.log(label.padEnd(32), JSON.stringify(r));
}
console.log('errors', errs.length, errs.slice(0, 3));
await browser.close();
// sheet: 4 columns, labels burned in
const cols = Math.min(4, tiles.length), rows = Math.ceil(tiles.length / cols);
const args = ['-loglevel', 'error', '-y'];
tiles.forEach((t) => args.push('-i', t.f));
const tw = 640, th = 360;
let fc = tiles.map((t, i) => `[${i}:v]scale=${tw}:${th},drawtext=fontfile=/System/Library/Fonts/Supplemental/Arial.ttf:text='${t.label.replace(/[':,]/g, ' ')}':x=10:y=10:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=5[v${i}]`).join(';');
const layout = tiles.map((_, i) => `${(i % cols) * tw}_${Math.floor(i / cols) * th}`).join('|');
fc += `;${tiles.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${tiles.length}:layout=${layout}:fill=black[o]`;
if (tiles.length > 1) execFileSync(FF, [...args, '-filter_complex', fc, '-map', '[o]', '-q:v', '3', out]);
else fs.copyFileSync(tiles[0].f, out);
console.log('wrote', out);
