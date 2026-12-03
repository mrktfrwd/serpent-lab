/**
 * SERPENT LAB — 1:1 ONE-TAKE Free-Roam Wildlife Showcase (1080x1080, 60 fps, H.264 MP4)
 * Captures the emergent 4-animal Paleocene ecosystem in Free Roam (`t = 22..44 s`, 22.0 s @ 60 fps = 1320 frames)
 * in a single unbroken Steadicam documentary move (mist off, clean crisp air):
 *   - 0..6s  (t=22..28s): Low glide over the mirror river tracking the swimming Dyrosaurid croc sliding into lurk
 *                         position while the 13 m Titanoboa slithers onto the mud shore.
 *   - 6..12s (t=28..34s): Sweeps wide over the glassy channel as the River Bird skims over the river and Phenacodus
 *                         walks down the mossy trail toward the drinking bank.
 *   - 12..19s(t=34..41s): Unbroken documentary frame holding Phenacodus, lurking croc, and ambush Titanoboa together
 *                         through the simultaneous climax (t=38s: Phenacodus alerts -> Titanoboa strikes -> croc
 *                         lunges -> bird flushes -> Phenacodus bolts back up the forest bank).
 *   - 19..22s(t=41..44s): Smooth glide as Titanoboa slips into the river and the croc settles along the shallows.
 *
 * Usage (requires `vite preview --port 4210`):
 *   node tools/capture_freeroam_square.mjs [out.mp4]        full 1080x1080 60 fps clip
 *   KEYS=1 node tools/capture_freeroam_square.mjs out.jpg   12-frame live action framing check
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const KEYS_ONLY = !!process.env.KEYS;
const out = process.argv[2] ?? 'artifacts/freeroam_wildlife_square.mp4';
mkdirSync(dirname(out), { recursive: true });
const BASE = process.env.URL ?? 'http://localhost:4210/';
const S = +(process.env.SIZE ?? 1080), FPS = 60;

const T_START = 22.0;
const DUR = 22.0; // t = 22..44 s -> 1320 frames @ 60 fps

// World-space (eye, lookAt, fov) documentary camera rail — low eye-level telephoto feel over the mirror river,
// framing all 4 Free-Roam animals cleanly without cutting off the croc or losing Phenacodus behind boulders.
const KEYS = [
  // t=22.0s: intimate low-angle track behind/beside the swimming Dyrosaurid croc gliding down the amber river
  { t: 0.0,  eye: [ 4.5, 1.25, 13.4], look: [ 1.0, 0.28,  9.0], fov: 44 },
  // t=26.0s: gliding smoothly alongside the croc into lurk position, revealing giant Titanoboa on the bank
  { t: 4.0,  eye: [ 3.8, 1.55, 11.1], look: [-1.4, 0.42,  6.5], fov: 45 },
  // t=30.0s: pulling wide across mirror water — croc full in lower-right third, Titanoboa coiling, River Bird flashing past cypress
  { t: 8.0,  eye: [ 2.9, 1.85, 10.4], look: [-3.3, 0.72,  4.8], fov: 46 },
  // t=34.0s: Phenacodus descends mossy trail toward ambush Titanoboa & lurking croc (all 3 clearly legible!)
  { t: 12.0, eye: [ 2.1, 1.98,  9.9], look: [-3.9, 0.80,  4.5], fov: 47 },
  // t=38.0s: CLIMAX — push-in holding Phenacodus alert/bolt, Titanoboa strike & croc lunge in one crisp frame
  { t: 16.0, eye: [ 1.3, 1.85,  9.5], look: [-3.8, 0.74,  4.7], fov: 46 },
  // t=41.0s: croc turns across shallows, Titanoboa glides off boulders into crystal amber water
  { t: 19.0, eye: [ 1.8, 1.72,  9.1], look: [-3.2, 0.50,  4.3], fov: 45 },
  // t=44.0s: closing glide over glassy river as Titanoboa swims past the croc toward the cypress roots
  { t: 22.0, eye: [ 2.4, 1.52,  8.3], look: [-2.7, 0.38,  3.1], fov: 44 },
];

// Non-uniform time Catmull-Rom over [eyeX,eyeY,eyeZ, lookX,lookY,lookZ, fov]
const P = KEYS.map((k) => [...k.eye, ...k.look, k.fov]);
function camAt(tSec) {
  const t = Math.max(0, Math.min(DUR, tSec));
  let i = 0;
  while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
  const t1 = KEYS[i].t, t2 = KEYS[i + 1].t;
  const u = (t - t1) / Math.max(1e-6, t2 - t1);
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

// Enable Free Roam, turn gorge mist OFF, crisp oblique lighting, and fast-forward deterministically to T_START
await page.evaluate((tStart) => {
  const L = window.__lab;
  L.scenario('bough_coil', false);
  L.freeRoam(true);
  L.setMist(0);
  L.qOverride({ islandMist: 0 });
  L.setSun(12, 0.95);
  L.setDof(0.22);
  const steps = Math.round(tStart * 60);
  for (let f = 0; f < steps; f++) L.simOnly(1 / 60);
}, T_START);

if (KEYS_ONLY) {
  // Sample 12 exact action timestamps across the 22 s Free Roam sequence
  const times = [0.0, 3.0, 6.0, 9.0, 11.5, 13.5, 15.0, 15.8, 16.5, 17.5, 19.5, 22.0];
  let curF = 0;
  for (let idx = 0; idx < times.length; idx++) {
    const tgtF = Math.round(times[idx] * FPS);
    const cam = camAt(times[idx]);
    const info = await page.evaluate((df, c) => {
      const L = window.__lab, R = window.__roam;
      for (let k = 0; k < df; k++) L.simOnly(1 / 60);
      L.setCam(c);
      L.stepOne(1 / 60);
      const st = R.state();
      return { t: +(st.t).toFixed(1), s: st.snake, c: st.croc, p: st.phen, cam: L.camPos() };
    }, Math.max(0, tgtF - curF), cam);
    curF = tgtF + 1;
    const p = out.replace(/\.jpg$/, `_s${String(idx).padStart(2, '0')}.jpg`);
    await page.screenshot({ path: p, type: 'jpeg', quality: 92 });
    console.log(`s${String(idx).padStart(2, '0')} +${times[idx].toFixed(1)}s`, JSON.stringify(info));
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

// Settle shadow cascades on the opening camera without advancing sim time further
await page.evaluate((c) => {
  window.__lab.setCam(c);
  window.__lab.setCam(c);
}, camAt(0));

for (let f = 0; f < N; f++) {
  await page.evaluate((c) => {
    window.__lab.setCam(c);
    window.__lab.stepOne(1 / 60);
  }, camAt(f / FPS));
  const buf = await page.screenshot({ type: 'jpeg', quality: 95 });
  if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  if (f % 220 === 0) console.log(`frame ${f}/${N}`);
}
ff.stdin.end();
const code = await new Promise((r) => ff.on('close', r));
await browser.close();
if (errs.length) console.log('ERRORS', errs.slice(0, 5));
if (code !== 0) { console.error('ffmpeg failed:', ffErr.slice(-600)); process.exit(1); }
console.log(`wrote ${out} (${S}x${S}, ${N} f @ ${FPS} fps, Free Roam one-take)`);
