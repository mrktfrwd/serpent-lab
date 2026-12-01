// Free-roam check on its own: node tools/free_roam_check.mjs [outDir]   (preview on :4210)
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { freeRoamChecks } from './free_roam_lib.mjs';
const BASE = process.env.URL ?? 'http://localhost:4210/';
const out = process.argv[2] ?? 'artifacts/probe/roam';
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
  protocolTimeout: 600000, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--window-size=1920,1080'], defaultViewport: { width: 1920, height: 1080 } });
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await page.goto(`${BASE}?test`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });
let fails = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail ?? '')}`); if (!ok) fails++; };
const fresh = async () => {
  const p2 = await browser.newPage();
  await p2.goto(`${BASE}?test`, { waitUntil: 'load', timeout: 120000 });
  await p2.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });
  return p2;
};
const res = await freeRoamChecks(page, check, fresh);
fs.writeFileSync(`${out}/roam.json`, JSON.stringify(res, null, 1));
// screenshots: walker views of everyone out, and an orbit overview
// [name, walker xz, look-at xz, seconds of free roam first]
const views = [
  ['1_walk_clearing', [-8.6, 7.4], [-4.2, 5.0], 20],
  ['2_walk_croc_bank', [8.4, 18.6], [6.2, 13.6], 6],
  ['3_walk_river', [-5.6, 1.0], [0.0, 6.0], 45],
  ['4_walk_bolt_trail', [-11.2, -4.0], [-8.6, 2.0], 70],
];
for (const [name, p, look, sec] of views) {
  const st = await page.evaluate((p, look, sec) => {
    const L = window.__lab; L.freeRoam(false); L.scenario('bough_coil', false); L.freeRoam(true); L.simOnly(sec);
    const at = { x: p[0], z: p[1], yaw: Math.atan2(-(look[0] - p[0]), -(look[1] - p[1])), pitch: -0.12 };
    L.walk(true, at); L.walkInput({ yaw: at.yaw, pitch: at.pitch }); L.walkStep(0.5);
    return { roam: L.freeRoam(), bodies: L.roamBodies() };
  }, p, look, sec);
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 86 });
  console.log(name, JSON.stringify({ s: st.roam.snake, c: st.roam.croc, p: st.roam.phen, ...st.bodies }));
}
await page.evaluate(() => { const L = window.__lab; L.walk(false); L.freeRoam(false); L.scenario('bough_coil', false); L.freeRoam(true); L.simOnly(30);
  L.setCam({ target: [-3.2, 0.4, 5.2], yaw: 2.6, pitch: 0.62, dist: 15, fov: 46 }); });
await new Promise((r) => setTimeout(r, 300));
await page.screenshot({ path: `${out}/5_orbit_overview.jpg`, type: 'jpeg', quality: 86 });
check('roam/no console errors', logs.length === 0, logs.slice(0, 5));
await browser.close();
console.log(fails ? `FAILS ${fails}` : 'ROAM ALL PASS');
process.exit(fails ? 1 : 0);
