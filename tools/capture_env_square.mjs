/**
 * SERPENT LAB — 1:1 environment showcase clip (1080x1080, 60 fps, H.264 MP4)
 * Macro -> micro tour of the rebuilt foliage / canopy:
 *   1. Mini-world orbit: the whole floating island from above (diorama range)
 *   2. Joe's aerial camera (dist 141.4) craning down into the gorge
 *   3. A1 hero cypress dolly: crown, bough coil, mirror river
 *   4. Forest floor: tree ferns and branching boughs at eye level
 *   5. Falls: plunge pool push-in, canopy framing the lip
 *
 * Usage (requires `vite preview --port 4210`):
 *   node tools/capture_env_square.mjs [out.mp4]
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const outMp4 = process.argv[2] ?? 'artifacts/env_showcase_square.mp4';
mkdirSync(dirname(outMp4), { recursive: true });
const BASE = process.env.URL ?? 'http://localhost:4210/';
const S = +(process.env.SIZE ?? 1080), FPS = 60;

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

// Shot definitions: [seconds, scenario, camera(u) as {target,yaw,pitch,dist,fov} endpoints]
const shots = [
  { name: 'mini-world orbit', sec: 4.5, sc: 'bough_coil',
    a: { target: [-44, 0.5, 25], yaw: 0.20, pitch: 0.92, dist: 205, fov: 45 },
    b: { target: [-40, 0.5, 22], yaw: 0.85, pitch: 0.74, dist: 172, fov: 45 } },
  { name: 'aerial crane down', sec: 4.5, sc: 'bough_coil',
    a: { target: [-26.04, 1.48, 15.99], yaw: -7.222, pitch: 0.292, dist: 141.4, fov: 62 },
    b: { target: [-14.0, 1.6, 6.0], yaw: -6.70, pitch: 0.30, dist: 46, fov: 55 } },
  { name: 'hero cypress dolly', sec: 4.5, sc: 'bough_coil',
    a: { target: [-0.8, 2.4, -2.2], yaw: -0.10, pitch: 0.06, dist: 15.5, fov: 56 },
    b: { target: [-1.1, 2.9, -1.2], yaw: 0.22, pitch: 0.03, dist: 8.2, fov: 50 } },
  { name: 'forest floor', sec: 4.0, sc: 'bough_coil',
    a: { target: [-12.5, 5.8, -10.5], yaw: 0.80, pitch: -0.36, dist: 7.0, fov: 60 },
    b: { target: [-12.3, 6.1, -10.3], yaw: 0.45, pitch: -0.40, dist: 6.2, fov: 60 } },
  { name: 'falls', sec: 4.5, sc: 'bough_coil', falls: true },
];
const totalFrames = shots.reduce((n, s) => n + Math.round(s.sec * FPS), 0);
const fadeOut = (totalFrames / FPS - 0.6).toFixed(3);

const ff = spawn('ffmpeg', [
  '-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-r', String(FPS), '-i', '-',
  '-vf', `fade=t=in:st=0:d=0.5,fade=t=out:st=${fadeOut}:d=0.6`,
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', '-preset', 'medium', '-movflags', '+faststart',
  outMp4,
], { stdio: ['pipe', 'ignore', 'pipe'] });
let ffErr = '';
ff.stderr.on('data', (d) => { ffErr += d.toString(); });

async function writeFrame() {
  const buf = await page.screenshot({ type: 'jpeg', quality: 94 });
  if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
}

for (const shot of shots) {
  if (shot.falls) {
    // camera downstream of the plunge pool, looking back up at the lip (orbit yaw = downYaw + PI)
    const F = await page.evaluate(() => { const f = window.__lab.falls(); return { pool: f.pool, downYaw: f.downYaw, poolLevel: f.poolLevel, upLevel: f.upLevel }; });
    const y0 = F.poolLevel + 2.2;
    shot.a = { target: [F.pool[0], y0, F.pool[1]], yaw: F.downYaw + Math.PI - 0.22, pitch: 0.10, dist: 19, fov: 50 };
    shot.b = { target: [F.pool[0], y0 + 0.6, F.pool[1]], yaw: F.downYaw + Math.PI + 0.10, pitch: 0.06, dist: 12.5, fov: 48 };
  }
  const n = Math.round(shot.sec * FPS);
  await page.evaluate((sc) => { window.__lab.scenario(sc, false); window.__lab.setSun(0, 0.92); }, shot.sc);
  // warm-up: let orbit smoothing / overview blend settle on the first camera before recording
  for (let w = 0; w < 20; w++) await page.evaluate((c) => { window.__lab.setCam(c); window.__lab.stepOne(1 / 60); }, shot.a);
  for (let f = 0; f < n; f++) {
    const x = f / (n - 1), u = x * x * (3 - 2 * x);
    await page.evaluate((a, b, u) => {
      const lr = (p, q) => p + (q - p) * u;
      const L = window.__lab;
      L.setCam({ target: [lr(a.target[0], b.target[0]), lr(a.target[1], b.target[1]), lr(a.target[2], b.target[2])],
        yaw: lr(a.yaw, b.yaw), pitch: lr(a.pitch, b.pitch), dist: lr(a.dist, b.dist), fov: lr(a.fov, b.fov) });
      L.stepOne(1 / 60);
    }, shot.a, shot.b, u);
    await writeFrame();
  }
  console.log(`captured ${shot.name} (${n} f)`);
}

ff.stdin.end();
const code = await new Promise((r) => ff.on('close', r));
await browser.close();
if (errs.length) console.log('ERRORS', errs.slice(0, 5));
if (code !== 0) { console.error('ffmpeg failed:', ffErr.slice(-600)); process.exit(1); }
console.log(`wrote ${outMp4} (${S}x${S}, ${totalFrames} f @ ${FPS} fps)`);
