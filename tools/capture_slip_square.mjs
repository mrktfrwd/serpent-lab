/**
 * SERPENT LAB — 1:1 ONE-TAKE Lower Water-Slot Showcase (1080x1080, 60 fps, H.264 MP4)
 * Single unbroken low-level Steadicam glide past the waterfalls (away from the upper-gorge animals),
 * focused on the wet dark basalt rock, glistening J1 Point Bar, golden tea-amber caustic shallows,
 * glassy mirror river reflections, lush 2K ferns/canopy, and culminating at the triple waterfall plunge pool.
 *
 * Settings: gorge mist density 0, overview island wisps off, sun azimuth +42 deg (sculpted raking light on
 * rock & water), subtle optical DoF (0.24), smooth world-space Catmull-Rom (eye, lookAt) rail, 60 fps.
 *
 * Usage (requires `vite preview --port 4210`):
 *   node tools/capture_slip_square.mjs [out.mp4]        full 1080x1080 60 fps clip
 *   KEYS=1 node tools/capture_slip_square.mjs out.jpg   keyframe + midpoint framing contact sheet
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const KEYS_ONLY = !!process.env.KEYS;
const out = process.argv[2] ?? 'artifacts/water_slip_square.mp4';
mkdirSync(dirname(out), { recursive: true });
const BASE = process.env.URL ?? 'http://localhost:4210/';
const S = +(process.env.SIZE ?? 1080), FPS = 60;

// World-space (eye, lookAt, fov) rail following the exact lower-river water channel & J1 Point Bar.
// Distance |eye - look| stays in [10..17 m] (< 24 m) so resolveOrbitCamera() applies exact placement with zero pitch override.
const KEYS = [
  // 0. Glass-mirror lower valley channel & amber shallow shelf, basalt slot & falls ahead
  { eye: [-63.5, -4.45, 51.8], look: [-48.5, -5.25, 45.2], fov: 47 },
  // 1. Golden caustic shallows & wet sculpted dark basalt wall on left
  { eye: [-56.0, -4.55, 48.0], look: [-42.5, -5.25, 42.4], fov: 46 },
  // 2. Intimate skim right along the glistening J1 Point Bar rock & amber waterline
  { eye: [-48.8, -4.50, 44.8], look: [-36.0, -5.15, 40.8], fov: 45 },
  // 3. Banking cleanly over open water past the rock point bar nose (clear of bank ferns)
  { eye: [-41.2, -4.45, 44.4], look: [-27.0, -4.80, 40.4], fov: 45 },
  // 4. Gliding through the steep basalt outflow slot over the mirror channel
  { eye: [-32.5, -4.38, 42.8], look: [-18.5, -4.15, 37.2], fov: 46 },
  // 5. Emerging into the sunlit basalt amphitheatre above the mirror plunge pool
  { eye: [-23.5, -4.20, 40.4], look: [-10.0, -3.40, 33.4], fov: 46 },
  // 6. Settling smoothly over the mirror plunge pool facing all three waterfall ribbons symmetrically
  { eye: [-15.8, -3.98, 36.8], look: [-4.4, -2.70, 29.9], fov: 47 },
];
const DUR = 20.0; // 20.0 s @ 60 fps = 1200 frames — unhurried, documentary Steadicam pace

const P = KEYS.map((k) => [...k.eye, ...k.look, k.fov]);
/** Uniform Catmull-Rom spline over world-space [eyeX,eyeY,eyeZ, lookX,lookY,lookZ, fov] */
function sample(uNorm) {
  const n = P.length - 1;
  const s = Math.min(n - 1e-9, Math.max(0, uNorm * n));
  const i = Math.floor(s), u = s - i;
  const p1 = P[i], p2 = P[i + 1];
  const p0 = i > 0 ? P[i - 1] : p1.map((v, k) => 2 * v - p2[k]);
  const p3 = i + 2 < P.length ? P[i + 2] : p2.map((v, k) => 2 * v - p1[k]);
  const u2 = u * u, u3 = u2 * u;
  const v = p1.map((_, k) => 0.5 * (
    2 * p1[k]
    + (-p0[k] + p2[k]) * u
    + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2
    + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3
  ));
  const dx = v[0] - v[3], dy = v[1] - v[4], dz = v[2] - v[5];
  const dist = Math.hypot(dx, dy, dz);
  return {
    target: [v[3], v[4], v[5]],
    yaw: Math.atan2(dx, dz),
    pitch: Math.asin(Math.max(-0.98, Math.min(0.98, dy / dist))),
    dist,
    fov: v[6],
  };
}

/** Smooth ease-in / ease-out (first & last 1.6 s) with constant glide velocity in between */
function easeNorm(t) {
  const e = 1.6;
  const raw = (x) => {
    if (x < e) return (x * x) / (2 * e);
    if (x > DUR - e) { const r = DUR - x; return (DUR - e) - (r * r) / (2 * e); }
    return x - e / 2;
  };
  return raw(t) / raw(DUR);
}
const camAt = (t) => sample(easeNorm(t));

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
  L.setSun(42, 0.94);
  L.setDof(0.24);
});

if (KEYS_ONLY) {
  // Sample 12 evenly spaced points along the actual spline (catches midpoints between keys too!)
  for (let i = 0; i < 12; i++) {
    const u = i / 11;
    const cam = sample(u);
    const info = await page.evaluate((c) => {
      for (let w = 0; w < 4; w++) { window.__lab.setCam(c); window.__lab.stepOne(1 / 60); }
      const p = window.__lab.camPos();
      return { p, gy: +window.__lab.groundAt(p[0], p[2]).toFixed(2) };
    }, cam);
    const p = out.replace(/\.jpg$/, `_s${String(i).padStart(2, '0')}.jpg`);
    await page.screenshot({ path: p, type: 'jpeg', quality: 92 });
    console.log(`s${String(i).padStart(2, '0')} u=${u.toFixed(2)}`, JSON.stringify(info));
  }
  await browser.close();
  process.exit(0);
}

const N = Math.round(DUR * FPS);
const ff = spawn('ffmpeg', [
  '-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-r', String(FPS), '-i', '-',
  '-vf', `fade=t=in:st=0:d=0.6,fade=t=out:st=${(DUR - 0.7).toFixed(2)}:d=0.7`,
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', '-preset', 'medium', '-movflags', '+faststart',
  out,
], { stdio: ['pipe', 'ignore', 'pipe'] });
let ffErr = '';
ff.stderr.on('data', (d) => { ffErr += d.toString(); });

// Settle shadow cascades & ripples on the opening frame before recording
for (let w = 0; w < 30; w++) {
  await page.evaluate((c) => { window.__lab.setCam(c); window.__lab.stepOne(1 / 60); }, camAt(0));
}
for (let f = 0; f < N; f++) {
  await page.evaluate((c) => { window.__lab.setCam(c); window.__lab.stepOne(1 / 60); }, camAt(f / FPS));
  const buf = await page.screenshot({ type: 'jpeg', quality: 95 });
  if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  if (f % 200 === 0) console.log(`frame ${f}/${N}`);
}
ff.stdin.end();
const code = await new Promise((r) => ff.on('close', r));
await browser.close();
if (errs.length) console.log('ERRORS', errs.slice(0, 5));
if (code !== 0) { console.error('ffmpeg failed:', ffErr.slice(-600)); process.exit(1); }
console.log(`wrote ${out} (${S}x${S}, ${N} f @ ${FPS} fps, one take)`);
