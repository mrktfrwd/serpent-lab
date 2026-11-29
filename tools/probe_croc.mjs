/**
 * Croc probe: steps a scenario at 60 Hz and records the croc's spine rings, head clearance and tail
 * kinematics every frame. Reports per-frame jerk spikes (tail "glitches") and snout/jaw ground penetration.
 *   node tools/probe_croc.mjs [scenario ...]   (env: SEC=20, URL)
 */
import puppeteer from 'puppeteer-core';
const BASE = process.env.URL ?? 'http://localhost:4210/';
const SEC = +(process.env.SEC ?? 20);
const scenarios = process.argv.slice(2).length ? process.argv.slice(2) : ['prey_constriction', 'ambush_hunt'];
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--window-size=800,450'], defaultViewport: { width: 800, height: 450 },
});
const page = await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(`${BASE}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });
for (const sc of scenarios) {
  const res = await page.evaluate(async (sc, SEC) => {
    const L = window.__lab, S = window.__serpent;
    L.scenario(sc, true);
    const prey = S.prey, b = prey.body;
    const SAMPLES = [1.2, 2.2, 2.8, 3.4, 3.86];
    const N = b.ringP.length;
    const at = (s) => b.ringP[Math.min(N - 1, Math.round(s / 0.04))];
    const hist = [];
    let worstJerk = 0, worstJerkT = 0, worstJerkS = 0, worstSnout = 0, worstSnoutT = 0, worstJawPen = 0;
    const jerks = [];
    for (let f = 0; f < SEC * 60; f++) {
      L.simOnly(1 / 60);
      const t = (f + 1) / 60;
      const cur = SAMPLES.map((s) => { const p = at(s); return [p.x, p.y, p.z]; });
      hist.push(cur);
      if (hist.length >= 3) {
        const [a, bb, c] = hist.slice(-3);
        for (let k = 0; k < SAMPLES.length; k++) {
          // second difference (m/frame^2) -> acceleration in m/s^2
          const acc = Math.hypot(c[k][0] - 2 * bb[k][0] + a[k][0], c[k][1] - 2 * bb[k][1] + a[k][1], c[k][2] - 2 * bb[k][2] + a[k][2]) * 3600;
          if (acc > worstJerk) { worstJerk = acc; worstJerkT = t; worstJerkS = SAMPLES[k]; }
          if (acc > 60) jerks.push([+t.toFixed(2), SAMPLES[k], +acc.toFixed(0), b.mode, +prey.struggleIntensity.toFixed(2)]);
        }
      }
      // snout / jaw / teeth vs ground (the body's own probe set: lowest head points per 3 cm slice)
      if (b.headPen > worstSnout) { worstSnout = b.headPen; worstSnoutT = t; }
      if (hist.length > 4) hist.shift();
    }
    return { worstJerk: +worstJerk.toFixed(0), worstJerkT, worstJerkS, nJerk: jerks.length, jerks: jerks.slice(0, 40), worstSnout: +worstSnout.toFixed(4), worstSnoutT: +worstSnoutT.toFixed(2) };
  }, sc, SEC);
  console.log(sc, JSON.stringify(res));
}
console.log('errors', errs);
await browser.close();
