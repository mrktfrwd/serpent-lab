/**
 * SERPENT LAB — 1:1 ONE-TAKE environment showcase (1080x1080, 60 fps, H.264 MP4)
 * A single unbroken camera move, no cuts: from the whole floating island high above, down over the
 * downstream gorge and falls, up the river at canopy height, and settling on the hero cypress bough coil.
 *
 * Clean-air settings for the take: gorge mist density 0 (Lab tools > Optics), overview island wisps off,
 * full oblique sun-break, gentle DoF (no focus breathing at range), live sim running throughout.
 *
 * Usage (requires `vite preview --port 4210`):
 *   node tools/capture_env_onetake.mjs [out.mp4]           full take
 *   KEYS=1 node tools/capture_env_onetake.mjs out.jpg      stills at each keyframe (framing check)
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const KEYS_ONLY = !!process.env.KEYS;
const out = process.argv[2] ?? 'artifacts/env_onetake_square.mp4';
mkdirSync(dirname(out), { recursive: true });
const BASE = process.env.URL ?? 'http://localhost:4210/';
const S = +(process.env.SIZE ?? 1080), FPS = 60;

// Keyframes on a uniform time grid (seconds). dist is interpolated in log space so the descent reads as
// constant perceived speed; yaw is unwrapped (continuous).
const KEYS = [
  { t: 0,  target: [-44, 0.5, 25],    yaw: 0.20, pitch: 0.90, dist: 210, fov: 45 },
  { t: 5,  target: [-34, 0.8, 20],    yaw: 0.34, pitch: 0.66, dist: 125, fov: 46 },
  { t: 10, target: [-17, 0.0, 15],    yaw: 0.36, pitch: 0.42, dist: 58,  fov: 50 },
  { t: 15, target: [-6, 1.2, 5],      yaw: 0.22, pitch: 0.20, dist: 24,  fov: 52 },
  { t: 20, target: [-1.0, 2.3, -1.8], yaw: 0.10, pitch: 0.07, dist: 12,  fov: 52 },
  { t: 24, target: [-1.1, 2.8, -1.2], yaw: 0.17, pitch: 0.04, dist: 7.6, fov: 48 },
];
const DUR = KEYS[KEYS.length - 1].t;

const flat = (k) => [k.target[0], k.target[1], k.target[2], k.yaw, k.pitch, Math.log(k.dist), k.fov];
const P = KEYS.map(flat);
/** uniform Catmull-Rom over the key grid (C1), endpoints mirrored so the take starts / ends at rest */
function sample(time) {
  const seg = DUR / (KEYS.length - 1);
  const s = Math.min(KEYS.length - 1 - 1e-9, Math.max(0, time / seg));
  const i = Math.floor(s), u = s - i;
  const p1 = P[i], p2 = P[i + 1];
  const p0 = i > 0 ? P[i - 1] : p1.map((v, k) => 2 * v - p2[k]);
  const p3 = i + 2 < P.length ? P[i + 2] : p2.map((v, k) => 2 * v - p1[k]);
  const u2 = u * u, u3 = u2 * u;
  const v = p1.map((_, k) => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3));
  return { target: [v[0], v[1], v[2]], yaw: v[3], pitch: v[4], dist: Math.exp(v[5]), fov: v[6] };
}
/** ease the whole take in / out (first and last ~1.5 s), linear in between */
function easeTime(t) {
  const e = 1.5;
  if (t < e) return (t * t) / (2 * e);
  if (t > DUR - e) { const r = DUR - t; return (DUR - e) - (r * r) / (2 * e); }
  return t - e / 2;
}
// normalise eased time back onto [0, DUR]
const ET_MAX = easeTime(DUR);
const camAt = (t) => sample(easeTime(t) / ET_MAX * DUR);

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  protocolTimeout: 600000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', `--window-size=${S},${S}`],
  defaultViewport: { width: S, height: S },
});
const page = await browser.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(`${BASE}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });

await page.evaluate(() => {
  const L = window.__lab;
  L.scenario('bough_coil', false);
  L.setMist(0);
  L.qOverride({ islandMist: 0 });
  L.setSun(0, 0.92);
  L.setDof(0.45);
});

if (KEYS_ONLY) {
  for (let k = 0; k < KEYS.length; k++) {
    const t = KEYS[k].t;
    await page.evaluate((c) => { for (let w = 0; w < 4; w++) { window.__lab.setCam(c); window.__lab.stepOne(1 / 60); } }, sample(t));
    const p = out.replace(/\.jpg$/, `_k${k}.jpg`);
    await page.screenshot({ path: p, type: 'jpeg', quality: 90 });
    console.log('wrote', p);
  }
  await browser.close();
  process.exit(0);
}

const N = Math.round(DUR * FPS);
const ff = spawn('ffmpeg', [
  '-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-r', String(FPS), '-i', '-',
  '-vf', `fade=t=in:st=0:d=0.6,fade=t=out:st=${(DUR - 0.7).toFixed(2)}:d=0.7`,
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', '-preset', 'medium', '-movflags', '+faststart',
  out,
], { stdio: ['pipe', 'ignore', 'pipe'] });
let ffErr = '';
ff.stderr.on('data', (d) => { ffErr += d.toString(); });

// settle on the first frame (shadow cascades / temporal state) before recording
for (let w = 0; w < 30; w++) await page.evaluate((c) => { window.__lab.setCam(c); window.__lab.stepOne(1 / 60); }, camAt(0));
for (let f = 0; f < N; f++) {
  await page.evaluate((c) => { window.__lab.setCam(c); window.__lab.stepOne(1 / 60); }, camAt(f / FPS));
  const buf = await page.screenshot({ type: 'jpeg', quality: 94 });
  if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  if (f % 240 === 0) console.log(`frame ${f}/${N}`);
}
ff.stdin.end();
const code = await new Promise((r) => ff.on('close', r));
await browser.close();
if (errs.length) console.log('ERRORS', errs.slice(0, 5));
if (code !== 0) { console.error('ffmpeg failed:', ffErr.slice(-600)); process.exit(1); }
console.log(`wrote ${out} (${S}x${S}, ${N} f @ ${FPS} fps, one take)`);
