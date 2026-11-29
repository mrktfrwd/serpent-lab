import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal'], defaultViewport: { width: 400, height: 300 } });
const page = await browser.newPage();
await page.goto('http://localhost:4210/?test&clean=1', { waitUntil: 'load' });
await page.waitForFunction('window.__lab && window.__lab.ready');
const rows = await page.evaluate(() => {
  const G = window.__serpent.gorge; const out = [];
  for (let z = 14; z >= -14; z -= 1) {
    let r = String(z).padStart(4) + ' ';
    for (let x = -16; x <= 0; x += 0.5) {
      const h = G.heightAt(x, z), t = G.surfaceTopAt(x, z);
      let c;
      if (t - h > 0.15) c = '#'; else if (h < -0.05) c = '~'; else c = h > 1.6 ? '^' : h > 0.8 ? ':' : '.';
      r += c;
    }
    out.push(r);
  }
  return out;
});
console.log('     x=-16 ... 0 (0.5 m)  . <0.8m : <1.6m ^ higher  # obstacle  ~ water');
console.log(rows.join('\n'));
await browser.close();
