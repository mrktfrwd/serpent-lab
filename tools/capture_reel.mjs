/**
 * SERPENT LAB — 1080p 60 fps Cinematic Highlight Reel Capture (ffmpeg H.264 MP4)
 * Captures 5 smooth camera shots across the Paleocene River Gorge & live 13 m Titanoboa:
 *   1. A1 -> B1 establishing dolly onto Hero Cypress & overhanging Bough Coil + kinetic ambush strike (3.5s)
 *   2. C1 Macro Skull slow orbit showing cranial shields, amber vertical-slit eye, forked tongue & jaw gape (3.0s)
 *   3. D1 River Swim & Boulder Haul-Out with live V-wake ripples, tea-amber refraction & chin drips (3.0s)
 *   4. Live End-to-End Ambush Hunt: Dyrosaurid swims onto bank -> Titanoboa strikes, wraps & constricts (6.5s)
 * Total: 16.0 s @ 60 fps (960 frames) -> artifacts/serpent_showcase.mp4!
 *
 * Usage (requires `vite preview --port 4210`):
 *   node tools/capture_reel.mjs [out.mp4]
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const outMp4 = process.argv[2] ?? 'artifacts/serpent_showcase.mp4';
mkdirSync(dirname(outMp4), { recursive: true });
const BASE = process.env.URL ?? 'http://localhost:4210/';
const W = 1280, H = 720, FPS = 60;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  protocolTimeout: 600000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', `--window-size=${W},${H}`],
  defaultViewport: { width: W, height: H },
});
const page = await browser.newPage();
await page.goto(`${BASE}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });

const ff = spawn('ffmpeg', [
  '-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-r', String(FPS), '-i', '-',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'fast', '-movflags', '+faststart',
  outMp4,
], { stdio: ['pipe', 'ignore', 'pipe'] });
let ffErr = '';
ff.stderr.on('data', (d) => { ffErr += d.toString(); });

async function writeFrame() {
  const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
  if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
}

const lerp = (a, b, t) => a + (b - a) * t;
const ss = (t) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };

// Shot 1 (3.5s = 210f): Establishing A1 -> smooth push-in to B1 Bough Coil + Ambush Strike!
await page.evaluate(() => { window.__lab.scenario('bough_coil', false); window.__lab.setSun(0, 0.92); });
for (let f = 0; f < 210; f++) {
  const u = ss(f / 209);
  await page.evaluate((u, f) => {
    const L = window.__lab;
    const lr = (a, b, t) => a + (b - a) * t;
    if (f === 125) L.triggerStrike();
    L.setCam({
      target: [lr(-0.8, -1.2, u), lr(1.85, 2.75, u), lr(-2.2, -1.0, u)],
      yaw: lr(0.06, 0.16, u),
      pitch: lr(0.05, 0.04, u),
      dist: lr(13.2, 5.7, u),
      fov: lr(54, 46, u),
    });
    L.stepOne(1 / 60);
  }, u, f);
  await writeFrame();
}
console.log('Captured Shot 1/4 (A1 -> B1 Bough Coil & Strike)');

// Shot 2 (2.5s = 150f): C1 Macro Skull orbit with forked tongue flick -> kinetic jaw gape!
await page.evaluate(() => { window.__lab.scenario('macro_anatomy', false); });
for (let f = 0; f < 150; f++) {
  const u = f / 149;
  const gape = u > 0.45 ? Math.sin(Math.min(1, (u - 0.45) / 0.42) * Math.PI) * 0.65 : 0;
  await page.evaluate((u, gape) => {
    const L = window.__lab;
    L.setJaw(gape);
    L.focusHead(1.25 - u * 0.48, 0.07 + Math.sin(u * Math.PI) * 0.04, 1.18 - u * 0.06, 35);
    L.stepOne(1 / 60);
  }, u, gape);
  await writeFrame();
}
console.log('Captured Shot 2/4 (C1 Macro Skull & Jaw Gape)');

// Shot 3 (2.5s = 150f): D1 River Swim & Boulder Haul-Out with wake ripples & chin drips!
await page.evaluate(() => { window.__lab.scenario('river_emergence', false); window.__lab.setJaw(0); });
for (let f = 0; f < 150; f++) {
  const u = ss(f / 149);
  await page.evaluate((u) => {
    const L = window.__lab;
    L.setCam({
      target: [2.2 - u * 1.2, 0.42 - u * 0.22, 3.0 + u * 1.4],
      yaw: -0.40 + u * 0.24,
      pitch: 0.12 + u * 0.24,
      dist: 6.2 + u * 0.8,
      fov: 46,
    });
    L.stepOne(1 / 60);
  }, u);
  await writeFrame();
}
console.log('Captured Shot 3/4 (D1 River Swim & Refraction)');

// Shot 4 (5.5s = 330f @ 1.9x real-time pace -> 10.5s of full Ambush Hunt: Stalk -> Strike -> Wrap -> Squeeze!)
await page.evaluate(() => { window.__lab.scenario('ambush_hunt', false); });
for (let f = 0; f < 330; f++) {
  const u = ss(f / 329);
  await page.evaluate((u) => {
    const L = window.__lab;
    // Step 2 sim frames per video frame (gentle 1.9x documentary timelapse of full 10.5s hunt!)
    L.stepOne(1 / 60);
    L.stepOne(1 / 60);
    L.setCam({
      target: [-4.6 - u * 1.05, 0.68 + u * 0.08, 4.9 - u * 0.55],
      yaw: 0.05 + u * 0.07,
      pitch: 0.25 - u * 0.03,
      dist: 5.8 - u * 2.05,
      fov: 48 - u * 4,
    });
  }, u);
  await writeFrame();
}
console.log('Captured Shot 4/4 (End-to-End Ambush Hunt -> Constriction)');

ff.stdin.end();
const exitCode = await new Promise((r) => ff.on('close', r));
await browser.close();
if (exitCode !== 0) {
  console.error('ffmpeg failed:', ffErr.slice(-500));
  process.exit(1);
}
console.log(`Wrote 60 fps highlight reel -> ${outMp4}`);
