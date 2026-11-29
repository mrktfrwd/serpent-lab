/**
 * Single-frame captures for look-dev: node tools/shot.mjs out.jpg '<json list of shots>'
 * shot = { scenario, t (s of sim), cam: {target,yaw,pitch,dist,fov}, w?, h?, croc?: 'head' (cam relative to croc head) }
 */
import puppeteer from 'puppeteer-core';
const [, , out = 'shot.jpg', json = '[]'] = process.argv;
const shots = JSON.parse(json);
const W = +(process.env.W ?? 1600), H = +(process.env.H ?? 900);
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
let i = 0;
for (const s of shots) {
  await page.evaluate(async (s) => {
    const L = window.__lab, S = window.__serpent;
    L.scenario(s.scenario, true);
    if (s.t) L.simOnly(s.t);
    if (s.jaw !== undefined && S.prey?.body) S.prey.body.jawOpen = s.jaw;
    let cam = s.cam;
    if (s.croc === 'head' && S.prey?.body) {
      const ha = S.prey.body.headAnchor.position;
      cam = { ...cam, target: [ha.x + (cam.target?.[0] ?? 0), ha.y + (cam.target?.[1] ?? 0), ha.z + (cam.target?.[2] ?? 0)] };
    }
    L.play(1 / 60);
    if (cam) L.setCam(cam);
    if (s.dof !== undefined) L.setDof(s.dof);
    if (s.shade) L.setShade(s.shade);
  }, s);
  const p = shots.length > 1 ? out.replace(/\.jpg$/, `_${String(i).padStart(2, '0')}.jpg`) : out;
  await page.screenshot({ path: p, type: 'jpeg', quality: 90 });
  console.log('wrote', p);
  i++;
}
if (errs.length) console.log('ERRORS', errs);
await browser.close();
