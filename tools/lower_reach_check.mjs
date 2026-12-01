// Lower reach (pass 2 item 5): the basking turtle slides off the log when you walk up, the sand turtle tucks its
// head, dragonflies are live; and the walker can stand on the point bar. node tools/lower_reach_check.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 300000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 960, height: 540 });
const errs = [];
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
await p.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load' });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const s0 = await p.evaluate(() => { const L = window.__lab; L.scenario('bough_coil', false); L.walk(true, { x: -48.6, z: 44.6, yaw: -1.18 }); L.walkStep(0.4); return { lr: L.lowerReach(), w: L.walkState() }; });
const s1 = await p.evaluate(() => { window.__lab.play(1.5); return window.__lab.lowerReach(); });
// walk up to the log turtle (it is ~6 m off): 3 s forward
const s2 = await p.evaluate(() => { const L = window.__lab; L.walkInput({ f: 1, yaw: -1.18 }); L.walkStep(3.0); L.walkInput({ f: 0 }); L.walkStep(0.2); return L.walkState(); });
const s3 = await p.evaluate(() => { window.__lab.play(2.5); return window.__lab.lowerReach(); });
await p.screenshot({ path: process.argv[2] ?? 'artifacts/probe/lower_reach_check.jpg', type: 'jpeg', quality: 85 });
console.log(JSON.stringify({ start: s0, idle: s1, walked: { feet: s2.feet, depth: s2.depth }, after: s3, errs }));
await b.close();
