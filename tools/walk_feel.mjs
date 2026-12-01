// Walk-feel probe (pass 3 item 4): camera jerk, step-height snapping, look smoothing, run FOV / roll.
// node tools/walk_feel.mjs [out.json]   (preview on :4210). Records the walk camera every 60 Hz frame (L.walkTrace).
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const BASE = process.env.URL ?? 'http://localhost:4210/';
const out = process.argv[2];
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, protocolTimeout: 300000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--window-size=1280,720'], defaultViewport: { width: 1280, height: 720 },
});
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { Object.defineProperty(navigator, 'getGamepads', { value: () => [] }); });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await page.goto(`${BASE}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });

const res = await page.evaluate(() => {
  const L = window.__lab, F = L.falls();
  const H = 1 / 60;
  // stats over a trace: eye jerk (3rd difference, m/s^3), worst per-frame vertical eye step (m), vertical accel (m/s^2)
  const stats = (t) => {
    const e = t.eye, j = [], ay = [];
    let maxDy = 0;
    for (let i = 1; i < e.length; i++) maxDy = Math.max(maxDy, Math.abs(e[i][1] - e[i - 1][1]));
    for (let i = 2; i < e.length; i++) ay.push(Math.abs(e[i][1] - 2 * e[i - 1][1] + e[i - 2][1]) / (H * H));
    for (let i = 3; i < e.length; i++) {
      const d = [0, 1, 2].map((k) => (e[i][k] - 3 * e[i - 1][k] + 3 * e[i - 2][k] - e[i - 3][k]) / (H * H * H));
      j.push(Math.hypot(...d));
    }
    let ki = 0; for (let i = 1; i < ay.length; i++) if (ay[i] > ay[ki]) ki = i;
    const at = ki + 2, worst = { frame: at, eyeY: +e[at][1].toFixed(3), dEye: [-2, -1, 0, 1].map((o) => +(e[at + o] && e[at + o - 1] ? e[at + o][1] - e[at + o - 1][1] : 0).toFixed(4)),
      dFeet: [-2, -1, 0, 1].map((o) => +(t.feetY[at + o] !== undefined && t.feetY[at + o - 1] !== undefined ? t.feetY[at + o] - t.feetY[at + o - 1] : 0).toFixed(4)), air: t.air[at] };
    const s = [...j].sort((a, b) => a - b), sa = [...ay].sort((a, b) => a - b);
    const rms = Math.sqrt(j.reduce((a, v) => a + v * v, 0) / j.length);
    return { jerkRms: +rms.toFixed(1), jerkP99: +s[Math.floor(s.length * 0.99)].toFixed(1), jerkMax: +s[s.length - 1].toFixed(1),
      maxDyFrame: +maxDy.toFixed(4), accYP99: +sa[Math.floor(sa.length * 0.99)].toFixed(2), accYMax: +sa[sa.length - 1].toFixed(2),
      fovMax: +Math.max(...t.fov).toFixed(1), rollMaxDeg: +(Math.max(...t.roll.map(Math.abs)) * 57.3).toFixed(2), worst };
  };
  const cat = (a, b) => ({ eye: a.eye.concat(b.eye), yaw: a.yaw.concat(b.yaw), pitch: a.pitch.concat(b.pitch), roll: a.roll.concat(b.roll), fov: a.fov.concat(b.fov), feetY: a.feetY.concat(b.feetY), air: a.air.concat(b.air) });
  const walkRun = (sc, at, inp, secs) => {
    L.scenario(sc, true); L.walk(true, at); L.walkInput({ yaw: at.yaw, pitch: at.pitch ?? 0 }); L.walkTrace(0.5);
    let t = null;
    for (const [i, s] of [[{}, 0.4], [inp, secs], [{}, 1.2]]) { L.walkInput({ ...i, yaw: undefined }); const r = L.walkTrace(s); t = t ? cat(t, r) : r; }
    return t;
  };
  const R = {};
  R.flat_walk = stats(walkRun('bough_coil', { x: -16, z: -20, yaw: Math.PI * 0.85 }, { f: 1 }, 2.5));
  R.flat_run = stats(walkRun('bough_coil', { x: -16, z: -20, yaw: Math.PI * 0.85 }, { f: 1, run: true }, 2.5));
  R.up_bank = stats(walkRun('bough_coil', { x: 4, z: 2, yaw: -Math.PI / 2 }, { f: 1 }, 5));
  R.gully_down = stats(walkRun('bough_coil', { x: F.rampTop[0], z: F.rampTop[1], yaw: F.downYaw }, { f: 1 }, 7));
  R.wade = stats(walkRun('bough_coil', { x: -6.5, z: -6, yaw: -Math.PI / 2 }, { f: 1 }, 5));
  { // jump in place + landing
    L.scenario('bough_coil', true); L.walk(true, { x: -9.2, z: 8.8, yaw: 0 }); L.walkInput({}); L.walkTrace(0.5);
    const a = L.walkTrace(0.2); L.walkInput({ jump: true }); const b = L.walkTrace(1.6); L.walkInput({});
    const t = cat(a, b); const fy = t.feetY; R.jump = { ...stats(t), apex: +(Math.max(...fy) - fy[0]).toFixed(3), minEyeDip: +(Math.min(...t.eye.slice(20).map((p, i) => p[1] - t.feetY[i + 20]))).toFixed(3) };
  }
  { // look smoothing: irregular mouse packets (mean 12 px / frame) while standing; then one 100 px flick
    L.scenario('bough_coil', true); L.walk(true, { x: -16, z: -20, yaw: 0 }); L.walkInput({}); L.walkTrace(0.5);
    const t = L.walkTrace(2.0, [0, 24, 0, 0, 36, 12, 0, 24]);
    const d = []; for (let i = 1; i < t.yaw.length; i++) d.push(Math.abs(t.yaw[i] - t.yaw[i - 1]));
    const mean = d.reduce((a, v) => a + v, 0) / d.length, sd = Math.sqrt(d.reduce((a, v) => a + (v - mean) ** 2, 0) / d.length);
    L.walkTrace(1.0);
    const y0 = L.walkTrace(1 / 60).yaw[0];
    const f = L.walkTrace(0.5, [100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const full = f.yaw[f.yaw.length - 1] - y0; let k90 = f.yaw.findIndex((y) => Math.abs(y - y0) >= 0.9 * Math.abs(full));
    R.look = { jitter: +(sd / mean).toFixed(3), lag90ms: Math.round((k90 + 1) * 1000 / 60), flick: +full.toFixed(4) };
  }
  L.walk(false);
  return R;
});
console.log(JSON.stringify(res, null, 1));
if (logs.length) console.log('console errors:', logs.slice(0, 5));
if (out) fs.writeFileSync(out, JSON.stringify(res, null, 1));
await browser.close();
