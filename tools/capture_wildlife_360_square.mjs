/**
 * SERPENT LAB — 1:1 ONE-TAKE Micro-to-Macro 360° Free-Roam Habitat Showcase (1080x1080, 60 fps, H.264 MP4)
 * A single unbroken 360° camera spiral around the live 4-animal Paleocene ecosystem in Free Roam (`t = 24..48 s`,
 * 24.0 s @ 60 fps = 1440 frames, mist off):
 *   - Starts MICRO (~5 m) skimming low over the amber river & wet mossy boulders right alongside the swimming
 *     Dyrosaurid croc and coiling 13 m Titanoboa.
 *   - Orbits smoothly through a full 360° (-2π rad) around the active animals in their natural gorge habitat —
 *     passing behind the approaching Phenacodus on the mossy trail, rising past the 2K hero bald-cypress crown
 *     during the simultaneous strike/lunge climax, and spiraling gracefully up to MACRO mini-world overview showing
 *     the entire sculpted basalt island, winding river, waterfalls, and cloud-forest canopy.
 *
 * Usage (requires `vite preview --port 4210`):
 *   node tools/capture_wildlife_360_square.mjs [out.mp4]        full 1080x1080 60 fps clip
 *   KEYS=1 node tools/capture_wildlife_360_square.mjs out.jpg   12-frame 360° framing & clearance check
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const KEYS_ONLY = !!process.env.KEYS;
const out = process.argv[2] ?? 'artifacts/wildlife_360_square.mp4';
mkdirSync(dirname(out), { recursive: true });
const BASE = process.env.URL ?? 'http://localhost:4210/';
const S = +(process.env.SIZE ?? 1080), FPS = 60;

const T_START = 24.0;
const DUR = 24.0; // t = 24..48 s -> 1440 frames @ 60 fps

// Smooth continuous 360°+ spiral (yaw: +0.92 -> -5.58 rad, Δ = -6.50 rad > 360°!) with log-space distance zoom
// from micro (4.8 m) -> mid-canopy (18 m) -> macro mini-world (178 m). Pitch stays comfortably above terrain & canopy
// at every azimuth so resolveOrbitCamera() never overrides or jolts the path.
const KEYS = [
  // t=24s (SE over river): MICRO close-up on swimming croc & amber water, Titanoboa coiling on shore behind
  { t: 0.0,  target: [-1.4, 0.36,  7.2], yaw:  0.92, pitch: 0.25, dist:   5.2, fov: 46 },
  // t=28s (S over glassy river): sweeping cleanly ABOVE bank Equisetum tips around lurking croc & Titanoboa
  { t: 4.0,  target: [-3.2, 0.58,  5.0], yaw:  0.12, pitch: 0.42, dist:   6.2, fov: 47 },
  // t=32s (SW over mossy clearing): reverse angle cleanly ABOVE tree-fern crown framing Titanoboa, Phenacodus & croc
  { t: 8.0,  target: [-4.0, 0.72,  4.8], yaw: -0.78, pitch: 0.50, dist:   8.0, fov: 48 },
  // t=35.5s (W rising smoothly over mossy bank behind descending Phenacodus -> looking down at snake + croc!)
  { t: 11.5, target: [-4.6, 0.85,  4.4], yaw: -1.78, pitch: 0.54, dist:  10.6, fov: 49 },
  // t=38.5s (NW/N climax strike & lunge! Clearing hero cypress & ferns cleanly, looking down gorge toward waterfalls)
  { t: 14.5, target: [-4.2, 0.90,  4.6], yaw: -2.85, pitch: 0.62, dist:  17.5, fov: 50 },
  // t=41.5s (NE rising cleanly above the 2K cloud-forest canopy, full gorge & waterfall corridor opening up)
  { t: 17.5, target: [-6.5, 1.00,  7.5], yaw: -4.05, pitch: 0.66, dist:  42.0, fov: 48 },
  // t=44.5s (E soaring high over the sculpted gorge, river & triple waterfalls)
  { t: 20.5, target: [-24.0, 0.80, 16.0], yaw: -5.00, pitch: 0.74, dist: 102.0, fov: 46 },
  // t=48.0s (SE full 360° completed! Centered MACRO showcase of the entire floating Paleocene mini-world island)
  { t: 24.0, target: [-44.0, 0.50, 25.0], yaw: -5.62, pitch: 0.78, dist: 208.0, fov: 45 },
];

const P = KEYS.map((k) => [k.target[0], k.target[1], k.target[2], k.yaw, k.pitch, Math.log(k.dist), k.fov]);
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
  return {
    target: [v[0], v[1], v[2]],
    yaw: v[3],
    pitch: v[4],
    dist: Math.exp(v[5]),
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

await page.evaluate((tStart) => {
  const L = window.__lab;
  L.scenario('bough_coil', false);
  L.freeRoam(true);
  L.setMist(0);
  L.qOverride({ islandMist: 0 });
  L.setSun(14, 0.95);
  L.setDof(0.24);
  const steps = Math.round(tStart * 60);
  for (let f = 0; f < steps; f++) L.simOnly(1 / 60);
}, T_START);

if (KEYS_ONLY) {
  // Sample 12 evenly spaced points across the full 360° micro -> macro spiral
  let curF = 0;
  for (let idx = 0; idx < 12; idx++) {
    const tRel = (idx / 11) * DUR;
    const tgtF = Math.round(tRel * FPS);
    const cam = camAt(tRel);
    const info = await page.evaluate((df, c) => {
      const L = window.__lab, R = window.__roam;
      for (let k = 0; k < df; k++) L.simOnly(1 / 60);
      L.setCam(c);
      L.stepOne(1 / 60);
      const st = R.state();
      const p = L.camPos();
      return { t: +st.t.toFixed(1), s: st.snake, c: st.croc, p: st.phen, pos: p, gy: +L.groundAt(p[0], p[2]).toFixed(1) };
    }, Math.max(0, tgtF - curF), cam);
    curF = tgtF + 1;
    const p = out.replace(/\.jpg$/, `_s${String(idx).padStart(2, '0')}.jpg`);
    await page.screenshot({ path: p, type: 'jpeg', quality: 92 });
    console.log(`s${String(idx).padStart(2, '0')} +${tRel.toFixed(1)}s dist=${cam.dist.toFixed(1)}`, JSON.stringify(info));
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
  if (f % 240 === 0) console.log(`frame ${f}/${N}`);
}
ff.stdin.end();
const code = await new Promise((r) => ff.on('close', r));
await browser.close();
if (errs.length) console.log('ERRORS', errs.slice(0, 5));
if (code !== 0) { console.error('ffmpeg failed:', ffErr.slice(-600)); process.exit(1); }
console.log(`wrote ${out} (${S}x${S}, ${N} f @ ${FPS} fps, 360 micro-macro one-take)`);
