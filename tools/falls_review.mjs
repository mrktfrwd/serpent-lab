// Waterfall review renders. node tools/falls_review.mjs <outDir> [viewsJson]
// views: [{name, cam:{target,yaw,pitch,dist,fov}} | {name, preset} | {name, walk:{x,z,yaw,pitch,fov}, steps?:[{f,s,sec}]} , shade?, water?]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] ?? 'artifacts/probe/falls'; fs.mkdirSync(out, { recursive: true });
const DEF = [
  { name: '01_h1_preset', preset: 'H1_falls' },
  { name: '02_orbit_upstream_lip', cam: { target: [-6.5, 0.2, 32], yaw: Math.PI + 0.55, pitch: 0.28, dist: 14, fov: 46 } },
  { name: '03_orbit_side_profile', cam: { target: [-9.0, -6, 34], yaw: Math.PI / 2 + 0.5, pitch: 0.12, dist: 26, fov: 46 } },
  { name: '04_orbit_from_pool_up', cam: { target: [-8.0, -4, 33.5], yaw: -0.98 + Math.PI * 0.0 + 2.55, pitch: -0.05, dist: 14, fov: 55 } },
  { name: '05_overview_top', cam: { target: [-5, -4, 30], yaw: Math.PI + 0.4, pitch: 1.05, dist: 34, fov: 50 } },
  { name: '06_clay_lip', cam: { target: [-6.5, -3, 32.5], yaw: Math.PI + 0.9, pitch: 0.35, dist: 18, fov: 46 }, shade: 'clay' },
  { name: '07_walk_downstream_bank', walk: { x: 3.0, z: 22, yaw: Math.PI + 0.35, pitch: -0.05, fov: 58 } },
  { name: '08_walk_bound_edge', walk: { x: -2.5, z: 26.9, yaw: Math.PI + 0.75, pitch: -0.15, fov: 58 } },
  { name: '09_walk_left_bank', walk: { x: -6.5, z: 24, yaw: Math.PI + 0.1, pitch: -0.12, fov: 58 } },
];
const VIEWS = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : DEF;
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 720 });
const logs = [];
p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text().slice(0, 300)); });
p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await p.goto((process.env.URL ?? 'http://localhost:4210/') + '?test&clean=1', { waitUntil: 'load' });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const res = [];
for (const v of VIEWS) {
  const r = await p.evaluate(async (v) => {
    const L = window.__lab;
    L.setShade(v.shade ?? 'normal'); L.setWater(v.water ?? true);
    if (L.qOverride) L.qOverride({ rays: null, refl: null, sheet: null, mist: null, ...(v.q ?? {}) });
    if (v.walk) {
      L.scenario('bough_coil', false);
      L.walk(true, { x: v.walk.x, z: v.walk.z, yaw: v.walk.yaw, pitch: v.walk.pitch ?? 0 });
      L.walkInput({ fov: v.walk.fov ?? 58, yaw: v.walk.yaw, pitch: v.walk.pitch ?? 0 });
      L.walkStep(0.4);
      for (const s of v.steps ?? []) { L.walkInput({ f: s.f ?? 0, s: s.s ?? 0, yaw: s.yaw ?? v.walk.yaw, pitch: v.walk.pitch ?? 0 }); L.walkStep(s.sec); }
      L.walkInput({ f: 0, s: 0 }); L.walkStep(0.3);
      return L.walkState();
    }
    L.walk(false); L.scenario('bough_coil', false);
    if (v.preset) L.preset(v.preset); else L.setCam(v.cam);
    L.play(0.3);
    return null;
  }, v);
  await p.screenshot({ path: `${out}/${v.name}.jpg`, type: 'jpeg', quality: 88 });
  res.push({ name: v.name, walk: r });
}
const perf = await p.evaluate(() => { const L = window.__lab; L.walk(false); L.preset('H1_falls'); return L.perf(60); });
fs.writeFileSync(`${out}/review.json`, JSON.stringify({ res, perf, logs }, null, 1));
console.log(JSON.stringify({ perf, logs, res: res.map(r => [r.name, r.walk && { feet: r.walk.feet, depth: r.walk.depth, mode: r.walk.mode }]) }, null, 0));
await b.close();
