import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal'], defaultViewport: { width: 800, height: 450 } });
const page = await browser.newPage();
page.on('console', m => console.log('LOG', m.text()));
await page.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load' });
await page.waitForFunction('window.__lab && window.__lab.ready');
const r = await page.evaluate(() => {
  const L = window.__lab, S = window.__serpent; L.scenario('prey_constriction', true);
  const b = S.prey.body; const out = [];
  for (let f = 0; f < 60 * 11; f++) {
    L.simOnly(1/60);
    if (b.headPen > 0.02) out.push([f, +b.headPen.toFixed(3), +b.clearPitch.toFixed(3), +b.clearLift.toFixed(3), +b.jawOpen.toFixed(2), +b.headPitch.toFixed(2), +b.rollAngle.toFixed(2)]);
  }
  return out.slice(0, 30);
});
console.log(JSON.stringify(r));
const r2 = await page.evaluate(() => {
  const L = window.__lab, S = window.__serpent; L.scenario('ambush_hunt', true);
  const b = S.prey.body; const out = []; const N = b.ringP.length; let prev=null, prev2=null;
  for (let f = 0; f < 60 * 5; f++) {
    L.simOnly(1/60);
    const p = b.ringP[55]; const c=[p.x,p.y,p.z];
    if (prev2 && f > 200 && f < 236) out.push([f, b.mode, +(Math.hypot(c[0]-2*prev[0]+prev2[0], c[2]-2*prev[2]+prev2[2])*3600).toFixed(0), +(Math.abs(c[1]-2*prev[1]+prev2[1])*3600).toFixed(0), +b.speed.toFixed(2), +p.y.toFixed(3)]);
    prev2=prev; prev=c;
  }
  return out;
});
console.log(JSON.stringify(r2));
await browser.close();
