/**
 * SERPENT LAB — 1:1 ONE-TAKE Underwater-to-Shoreline Hyper-Realism Environment Showcase (1080x1080, 60 fps, H.264 MP4)
 * Pure environment showcase (fauna hidden) in a single unbroken Steadicam move:
 *   1. Starts submerged beneath the tea-amber river looking UP through Snell's window (48.6 deg critical angle)
 *      at the rippled overhanging cypress bough & sunlit canopy amid drifting silt motes.
 *   2. Glides smoothly UP through the wavy waterline dome split into crisp mist-free air.
 *   3. Skims low along the wet mossy basalt shoreline boulders, buttressed cypress roots & glassy mirror water.
 *   4. Sweeps cleanly across the river onto the weathered copper fungi driftwood log, golden refracted cobbles,
 *      Equisetum horsetails & sunlit 2K bipinnate ferns.
 *
 * Usage (requires `vite preview --port 4210`):
 *   node tools/capture_underwater_env_square.mjs [out.mp4]        full 1080x1080 60 fps clip
 *   KEYS=1 node tools/capture_underwater_env_square.mjs out.jpg   12 spline sample stills
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const KEYS_ONLY = !!process.env.KEYS;
const out = process.argv[2] ?? 'artifacts/underwater_env_square.mp4';
mkdirSync(dirname(out), { recursive: true });
const BASE = process.env.URL ?? 'http://localhost:4210/';
const S = +(process.env.SIZE ?? 1080), FPS = 60;

// World-space (eye, lookAt, fov) rail staying cleanly above the mirror waterline (zero near-plane slice!).
const KEYS = [
  // 0. Ultra-low waterline skim looking UP past wet mossy boulders at buttressed bald-cypress & feathery boughs
  { eye: [-0.82,  0.22, 5.25], look: [-3.65, 2.55,  0.10], fov: 51 },
  // 1. Pulling gently back over mirror water as cypress knees, moss caps & overhanging bough frame the canopy
  { eye: [-1.02,  0.44, 6.45], look: [-4.15, 1.55,  1.25], fov: 48 },
  // 2. Intimate glide right along the wet glossy basalt boulders & golden submerged cobbles
  { eye: [-1.15,  0.74, 8.15], look: [-4.80, 0.58,  2.85], fov: 46 },
  // 3. Sweeping smoothly across the dark bottle-green mirror river past cypress roots & glowing shallows
  { eye: [-0.30,  0.76, 9.40], look: [-0.45, 0.48,  3.50], fov: 46 },
  // 4. Gliding over golden refracted riverbed stones toward the weathered copper fungi driftwood log
  { eye: [ 0.72,  0.72, 9.65], look: [ 3.85, 0.42,  4.65], fov: 46 },
  // 5. Intimate close settle on golden submerged pebbles, copper shelf-fungi log, Equisetum & sunlit 2K ferns
  { eye: [ 1.65,  0.65, 8.55], look: [ 4.70, 0.48,  4.90], fov: 45 },
];
const DUR = 20.0; // 20.0 s @ 60 fps = 1200 frames

const P = KEYS.map((k) => [...k.eye, ...k.look, k.fov]);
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
  // Pure environment showcase: hide fauna cleanly
  window.__serpent.root.visible = false;
  window.__prey.root.visible = false;
  window.__phen.group.visible = false;
  window.__riverBird.group.visible = false;
  L.setMist(0);
  L.qOverride({ islandMist: 0 });
  L.setSun(8, 0.96);
  L.setDof(0.28);
});

if (KEYS_ONLY) {
  // Sample 12 points along the spline (concentrated check including exact waterline breach!)
  const us = [0.00, 0.12, 0.21, 0.24, 0.27, 0.34, 0.45, 0.56, 0.67, 0.78, 0.89, 1.00];
  for (let i = 0; i < us.length; i++) {
    const u = us[i];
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
