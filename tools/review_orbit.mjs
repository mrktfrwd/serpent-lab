// render orbit views. VIEWS env = [[name, scenario, simT, {target,yaw,pitch,dist,fov}, shade?]]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const out = 'artifacts/probe/review'; fs.mkdirSync(out, { recursive: true });
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 720 });
await p.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load' });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
for (const [name, sc, simT, cam, shade] of JSON.parse(process.env.VIEWS)) {
  await p.evaluate((sc, simT, cam, shade) => { const L = window.__lab; L.walk(false); L.scenario(sc, false); if (simT) L.simOnly(simT); L.setShade(shade ?? 'normal'); L.setCam(cam); L.play(0.2); }, sc, simT, cam, shade);
  await p.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 88 });
}
await b.close();
