/**
 * Phenacodus run probe: node tools/probe_phen.mjs <outDir> [secs=40]
 * Logs stage / gait / speed / invariants every 0.5 s, then side-profile frames (camera perpendicular to heading)
 * at the listed sim times (SHOTS="1,4.5,6,8,10" env).
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [, , outDir = '.', secsArg = '40'] = process.argv;
fs.mkdirSync(outDir, { recursive: true });
const W = +(process.env.W ?? 1600), H = +(process.env.H ?? 900);
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', `--window-size=${W},${H}`], defaultViewport: { width: W, height: H },
});
const page = await browser.newPage();
if (process.env.TOFF) await page.evaluateOnNewDocument((f) => { globalThis.__TOFF = f; }, +process.env.TOFF);
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });
const log = await page.evaluate((secs) => {
  const L = window.__lab; L.scenario('phenacodus_run', true);
  const rows = [];
  const P = window.__phen, g = window.__serpent.gorge;
  let worstR = 0, ride = 9;
  for (let t = 0.5; t <= secs; t += 0.5) {
    worstR = 0; ride = 9;
    for (let k = 0; k < 30; k++) {
      L.simOnly(1 / 60);
      for (const l of P.legs) if (l.planted) worstR = Math.max(worstR, l.foot.distanceTo(l.joint));
      const gy = g.heightAt(P.root.x, P.root.z);
      ride = Math.min(ride, P.rootY - gy);
    }
    const s = L.phenState();
    rows.push(`${t.toFixed(1).padStart(5)} ${s.stage.padEnd(6)} ${s.gait.padEnd(6)} v${s.speed.toFixed(2)} air${s.airborne ? 1 : 0} p${s.pitch.toFixed(2)} root[${s.root.join(',')}] clr${s.clearance} ride${ride.toFixed(2)} plantR${worstR.toFixed(3)} slip${s.stats.slip.toFixed(3)} reach${s.stats.reach.toFixed(2)} fl${s.stats.flight.toFixed(2)}/${s.stats.gallopT.toFixed(2)}`);
  }
  rows.push(JSON.stringify(L.phenState().stats));
  return rows;
}, +secsArg);
fs.writeFileSync(`${outDir}/log.txt`, log.join('\n'));
console.log(log.join('\n'));
const shots = (process.env.SHOTS ?? '1,4.2,5.5,7,8.5,10,13,18').split(',').map(Number);
for (const t of shots) {
  await page.evaluate((t, dist, side) => {
    const L = window.__lab, P = window.__phen;
    L.scenario('phenacodus_run', true);
    L.simOnly(t);
    const h = P.heading;   // camera on the animal's left (+side) or right
    const yaw = h + side * Math.PI / 2;
    L.play(1 / 60);
    // keep the camera above the bank (raise pitch until the eye clears the ground by 0.35 m)
    const g = window.__serpent.gorge;
    let pitch = 0.06;
    for (; pitch < 1.2; pitch += 0.03) {
      const cx = P.root.x + Math.sin(yaw) * Math.cos(pitch) * dist, cz = P.root.z + Math.cos(yaw) * Math.cos(pitch) * dist;
      if (P.rootY - 0.05 + Math.sin(pitch) * dist > g.heightAt(cx, cz) + 0.35) break;
    }
    const off = +(window.__TOFF ?? 0);   // camera target shifted along the heading (m)
    L.setCam({ target: [P.root.x + Math.sin(h) * off, P.rootY - 0.05, P.root.z + Math.cos(h) * off], yaw, pitch, dist, fov: 35 });
  }, t, +(process.env.DIST ?? 4.0), +(process.env.SIDE ?? 1));
  const p = `${outDir}/t${String(t).replace('.', '_')}.jpg`;
  await page.screenshot({ path: p, type: 'jpeg', quality: 88 });
}
if (errs.length) console.log('ERRORS', errs);
await browser.close();
