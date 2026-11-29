/**
 * Walk-mode probe: node tools/probe_walk.mjs <outDir>
 * Renders street-view frames along a scripted walk and logs body penetration, eye height, wading depth and frame time.
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , outDir = 'artifacts/probe/walk'] = process.argv;
fs.mkdirSync(outDir, { recursive: true });
const W = +(process.env.W ?? 1920), H = +(process.env.H ?? 1080);
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', `--window-size=${W},${H}`], defaultViewport: { width: W, height: H },
});
const page = await browser.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });
const shot = async (name) => { await page.screenshot({ path: `${outDir}/${name}.jpg`, type: 'jpeg', quality: 90 }); };
const ev = (fn, ...a) => page.evaluate(fn, ...a);
const plan = JSON.parse(process.env.PLAN ?? 'null') ?? [
  { name: 'w00_spawn', scenario: 'bough_coil', walk: null },
  { name: 'w01_walk4s', input: { f: 1 }, sec: 4 },
  { name: 'w02_toCypress', at: { x: -5.6, z: 3.5, yaw: 0, pitch: 0.05 }, input: { f: 1 }, sec: 5 },
  { name: 'w03_lookUpBough', input: { f: 0, pitch: 0.45 }, sec: 0.5 },
  { name: 'w04_intoRiver', at: { x: -3.2, z: -6, yaw: -Math.PI / 2, pitch: -0.1 }, input: { f: 1 }, sec: 7 },
  { name: 'w05_huntCrouch', scenario: 'ambush_hunt', simT: 16, at: { x: -7.6, z: 8.6, yaw: 2.6, pitch: -0.12 }, input: { f: 1, crouch: true }, sec: 2.5 },
  { name: 'w06_walkIntoSnake', scenario: 'prey_constriction', at: { x: -8.6, z: 4.4, yaw: -Math.PI / 2, pitch: -0.2 }, input: { f: 1 }, sec: 5 },
  { name: 'w07_phen', scenario: 'phenacodus_run', simT: 1, at: { x: -1.5, z: 12.5, yaw: 0.2, pitch: -0.05 }, input: { f: 0 }, sec: 0.5 },
];
for (const st of plan) {
  const r = await ev(async (st) => {
    const L = window.__lab;
    if (st.scenario) { L.scenario(st.scenario, true); if (st.simT) L.simOnly(st.simT); }
    if (st.walk !== undefined || st.at || !L.walkState) L.walk(true, st.at ?? undefined);
    else if (st.at) L.walk(true, st.at);
    if (st.at) L.walk(true, st.at);
    L.walkInput(st.input ?? {});
    const out = L.walkStep(st.sec ?? 0.1);
    L.walkInput({});
    out.t = L.state().t;
    return out;
  }, st);
  await shot(st.name);
  console.log(st.name.padEnd(18), JSON.stringify(r));
}
const perf = await ev(() => { const L = window.__lab; L.scenario('ambush_hunt', true); L.simOnly(12); L.walk(true, { x: -7.8, z: 8.2, yaw: 2.7, pitch: -0.1 }); L.walkInput({ f: 0.3 }); const a = L.perf(90); const b = L.perf(90); return [a, b]; });
console.log('perf walk 1080p (hunt)', JSON.stringify(perf));
const nan = await ev(() => window.__lab.checkNaN());
console.log('blackPx', nan, 'errors', errs.length, errs.slice(0, 3));
await browser.close();
