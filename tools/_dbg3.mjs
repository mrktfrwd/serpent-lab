import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal'], defaultViewport: { width: 800, height: 450 } });
const page = await browser.newPage();
await page.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load' });
await page.waitForFunction('window.__lab && window.__lab.ready');
const r = await page.evaluate(() => {
  const L = window.__lab, S = window.__serpent; L.scenario('prey_constriction', true);
  const b = S.prey.body, N = b.ringP.length; const out = []; let h = [];
  for (let f = 0; f < 60; f++) {
    L.simOnly(1/60);
    const p = b.ringP[N-1]; h.push([p.x,p.y,p.z]); if (h.length>3) h.shift();
    if (h.length===3 && f>36 && f<52) { const [a,m,c]=h; out.push([f, +(Math.hypot(c[0]-2*m[0]+a[0], c[2]-2*m[2]+a[2])*3600).toFixed(0), +(Math.abs(c[1]-2*m[1]+a[1])*3600).toFixed(0), +p.y.toFixed(3), +S.gorge.heightAt(p.x,p.z).toFixed(3), +S.prey.struggleIntensity.toFixed(2), +b.recoilSide.toFixed(3)]); }
  }
  return out;
});
for (const x of r) console.log(x.join('\t'));
await browser.close();
