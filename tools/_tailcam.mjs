import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal'], defaultViewport: { width: 1200, height: 700 } });
const page = await browser.newPage();
await page.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load' });
await page.waitForFunction('window.__lab && window.__lab.ready');
for (const [sc, t] of [['prey_constriction', 2], ['ambush_hunt', 2.2]]) {
  const info = await page.evaluate((sc, t) => {
    const L = window.__lab, S = window.__serpent; L.scenario(sc, true); L.simOnly(t); L.play(1/60);
    const b = S.prey.body; const k = Math.round(2.6 / 0.04); const p = b.ringP[k], U = b.ringU[k];
    L.setCam({ target: [p.x, p.y + 0.1, p.z], yaw: S.prey.body.heading + 1.2, pitch: 0.45, dist: 1.6, fov: 40 }); L.setDof(0);
    return { p: [p.x, p.y, p.z], U: [U.x, U.y, U.z], roll: b.rollAngle };
  }, sc, t);
  console.log(sc, JSON.stringify(info));
  await page.screenshot({ path: `${process.argv[2]}/tail_${sc}.jpg`, type: 'jpeg', quality: 88 });
}
await browser.close();
