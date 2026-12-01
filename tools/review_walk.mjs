// close-up review frames (walk camera) -> artifacts/probe/review/<name>.jpg ; PLAN env = [[name,x,z,yaw,pitch,fov]]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = process.argv[2] ?? 'artifacts/probe/review'; fs.mkdirSync(out, { recursive: true });
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 720 });
await p.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load' });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
await p.evaluate((c) => { window.__lab.scenario('bough_coil', true); window.__clay = c; }, !!process.env.CLAY);
for (const [name, x, z, yaw, pitch, fov] of JSON.parse(process.env.PLAN)) {
  const st = await p.evaluate((x, z, yaw, pitch, fov) => { const L = window.__lab; if (window.__clay) L.setShade('clay'); L.walk(true, { x, z, yaw, pitch }); L.walkInput({ yaw, pitch, fov: fov ?? 58 }); return L.walkStep(0.6).feet; }, x, z, yaw, pitch, fov);
  await p.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88 }); console.log(name, st);
}
await b.close();
