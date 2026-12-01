// walk-map / placement timing benchmark (preview :4210): node tools/walkmap_perf.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 120000, args: ['--use-angle=metal'] });
const p = await b.newPage(); await p.setViewport({ width: 640, height: 360 });
await p.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load' });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const r = await p.evaluate(() => {
  const L = window.__lab; const t0 = performance.now();
  const out = {};
  for (const res of [3, 2, 1.5]) { const t1 = performance.now(); const m = L.walkMap(res); out["map" + res] = [Math.round(performance.now() - t1), m.nx * m.nz]; }
  let t = performance.now();
  for (let i = 0; i < 200; i++) L.walk(true, { x: -30 + (i % 20) * 3, z: -33 + Math.floor(i / 20) * 6, yaw: 0 });
  out.place200 = performance.now() - t;
  return out;
});
console.log(JSON.stringify(r));
await b.close();
