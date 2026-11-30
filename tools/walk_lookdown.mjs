// Near-camera foliage occlusion probe: walk mode looking straight down (standing + at a jump apex) and level, at
// forest / bank / high-ground spots. node tools/walk_lookdown.mjs <outDir>  -> <spot>_{down,jump,level}.png + sheet.json
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] ?? 'artifacts/probe/lookdown'; fs.mkdirSync(out, { recursive: true });
const SPOTS = [
  { name: 'spawn', x: -9.2, z: 8.8, yaw: -0.9 },
  { name: 'trail', x: -4, z: -10, yaw: 0.3 },
  { name: 'forestW', x: -15, z: 0, yaw: 1.2 },
  { name: 'forestE', x: 10, z: 10, yaw: -2.0 },
  { name: 'forestSW', x: -20, z: -15, yaw: 0.6 },
  { name: 'forestSE', x: 15, z: -20, yaw: 2.4 },
  { name: 'fallsBank', x: 4.49, z: 27.9, yaw: 2.3 },
  { name: 'gully', x: -14, z: 22, yaw: -0.5 },
];
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 720 });
const logs = [];
p.on('console', (m) => { if (m.type() === 'error') logs.push(m.text().slice(0, 300)); });
p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await p.goto((process.env.URL ?? 'http://localhost:4210/') + '?test&clean=1', { waitUntil: 'load' });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const res = [];
for (const s of SPOTS) {
  const st = await p.evaluate((s) => { const L = window.__lab; L.scenario('bough_coil', false); L.walk(true, { x: s.x, z: s.z, yaw: s.yaw, pitch: -1.3 }); L.walkInput({ fov: 58, yaw: s.yaw, pitch: -1.3 }); L.walkStep(0.6); return L.walkState(); }, s);
  await p.screenshot({ path: `${out}/${s.name}_down.png` });
  const sj = await p.evaluate(() => { const L = window.__lab; L.walkInput({ jump: true }); L.walkStep(0.28); return L.walkState(); });
  await p.screenshot({ path: `${out}/${s.name}_jump.png` });
  await p.evaluate((s) => { const L = window.__lab; L.walkStep(1.0); L.walkInput({ jump: false, pitch: -0.15, yaw: s.yaw }); L.walkStep(0.3); }, s);
  await p.screenshot({ path: `${out}/${s.name}_level.png` });
  res.push({ name: s.name, eye: st.eye, groundEye: st.eyeAboveGround, jumpEye: sj.eyeAboveGround, air: sj.air });
}
fs.writeFileSync(`${out}/lookdown.json`, JSON.stringify({ res, logs }, null, 1));
console.log(JSON.stringify(res), 'logs', logs.length);
await b.close();
