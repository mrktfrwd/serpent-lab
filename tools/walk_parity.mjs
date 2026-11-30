// Walk-mode vs orbit-camera quality parity: renders the SAME eye / direction / fov in walk mode and in the orbit
// camera (handed back by setWalk(false)), full frames + 1:1 centre crops. node tools/walk_parity.mjs <outDir>
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] ?? 'artifacts/probe/parity'; fs.mkdirSync(out, { recursive: true });
const VIEWS = [
  { name: 'spawn_floor', x: -9.2, z: 8.8, yaw: -0.9, pitch: -0.32 },
  { name: 'trail_forest', x: -4, z: -10, yaw: 0.3, pitch: -0.18 },
  { name: 'bank_river', x: 4.5, z: -3.0, yaw: 0.9, pitch: -0.12 },
  { name: 'pool_shore', x: -11.18, z: 30.02, yaw: -1.485, pitch: 0.12 },
];
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 1920, height: 1080 });
const logs = [];
p.on('console', (m) => { if (m.type() === 'error') logs.push(m.text().slice(0, 300)); });
p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await p.goto((process.env.URL ?? 'http://localhost:4210/') + '?test&clean=1', { waitUntil: 'load' });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const res = [];
for (const v of VIEWS) {
  const w = await p.evaluate((v) => {
    const L = window.__lab; L.setShade('normal'); L.scenario('bough_coil', false);
    L.walk(true, { x: v.x, z: v.z, yaw: v.yaw, pitch: v.pitch });
    L.walkInput({ fov: 58, yaw: v.yaw, pitch: v.pitch }); L.walkStep(1.0);
    return { st: L.walkState(), perf: L.perf(30), q: L.quality ? L.quality() : null };
  }, v);
  await p.screenshot({ path: `${out}/${v.name}_walk.png` });
  if (process.env.NORAYS) { await p.evaluate(() => { const L = window.__lab; L.qOverride({ rays: 0 }); L.play(0.02); }); await p.screenshot({ path: `${out}/${v.name}_walk_norays.png` }); await p.evaluate(() => window.__lab.qOverride({ rays: null })); }
  const o = await p.evaluate(() => { const L = window.__lab; L.walk(false); L.play(0.05); return { perf: L.perf(30), q: L.quality ? L.quality() : null }; });
  await p.screenshot({ path: `${out}/${v.name}_orbit.png` });
  res.push({ name: v.name, walk: w, orbit: o });
}
fs.writeFileSync(`${out}/parity.json`, JSON.stringify({ res, logs }, null, 1));
console.log(JSON.stringify(res.map((r) => ({ n: r.name, walkMs: r.walk.perf, orbitMs: r.orbit.perf, wq: r.walk.q, oq: r.orbit.q })), null, 0), 'logs', logs.length);
await b.close();
