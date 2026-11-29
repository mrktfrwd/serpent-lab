import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal'], defaultViewport: { width: 800, height: 450 } });
const page = await browser.newPage();
await page.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load' });
await page.waitForFunction('window.__lab && window.__lab.ready');
const r = await page.evaluate(() => {
  const L = window.__lab, S = window.__serpent; L.scenario('ambush_hunt', true); L.simOnly(2.2);
  const b = S.prey.body, g = S.gorge;
  const rows = [];
  for (const s of [0, 0.2, 0.4, 0.6, 1.0, 1.6, 2.0]) { const k = Math.round(s / 0.04); const p = b.ringP[k]; rows.push([s, +p.y.toFixed(3), +g.heightAt(p.x, p.z).toFixed(3), +(p.y - g.heightAt(p.x, p.z)).toFixed(3), +b.ringF[k].y.toFixed(3)]); }
  return { mode: b.mode, headPitch: b.headPitch, clearPitch: b.clearPitch, clearLift: b.clearLift, rows, hq: b.headAnchor.quaternion.toArray() };
});
console.log(JSON.stringify(r));
await browser.close();
