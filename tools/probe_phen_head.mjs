/**
 * Phenacodus head + whole-animal close-ups in PBR and clay against the production preview:
 *   node tools/probe_phen_head.mjs [out.jpg=artifacts/probe/phen_head.jpg]
 * Columns: drink (t 1), alert (t 4), gallop (t 5.6). Rows: whole animal PBR, head PBR, head clay.
 * ROWS may override [label, shade, distance, target (-2=head), yaw offset from heading (default PI/2)].
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2] ?? 'artifacts/probe/phen_head.jpg';
fs.mkdirSync(path.dirname(out), { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--window-size=1200,800'], defaultViewport: { width: 1200, height: 800 },
});
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__lab?.ready', { timeout: 60000 });
  const times = (process.env.TIMES ?? '1,4,5.6').split(',').map(Number);
  const rows = JSON.parse(process.env.ROWS ?? 'null') ?? [['whole', 'pbr', 2.4, -1], ['head', 'pbr', 0.8, -2], ['head', 'clay', 0.8, -2]];
  const panels = [];
  for (const [part, shade, dist, leg, yawOffset = Math.PI / 2] of rows) {
    for (const t of times) {
      await page.evaluate(({ t, shade, dist, leg, yawOffset }) => {
        const L = window.__lab, P = window.__phen, g = window.__serpent.gorge;
        L.scenario('phenacodus_run', true);
        L.simOnly(t); L.play(1 / 60);
        const h = P.heading, yaw = h + yawOffset;
        const tg = leg === -2 ? (() => { const e = P.eyes[0].getWorldPosition(P.eyes[0].position.clone()); return [e.x, e.y - 0.03, e.z]; })() : leg < 0 ? [P.root.x, P.rootY - 0.05, P.root.z]
          : (() => { const l = P.legs[leg]; return [(l.joint.x + l.knee.x) / 2, (l.joint.y + l.knee.y) / 2, (l.joint.z + l.knee.z) / 2]; })();
        let pitch = 0.08;
        for (; pitch < 1.2; pitch += 0.03) {
          const cx = tg[0] + Math.sin(yaw) * Math.cos(pitch) * dist, cz = tg[2] + Math.cos(yaw) * Math.cos(pitch) * dist;
          if (tg[1] + Math.sin(pitch) * dist > g.heightAt(cx, cz) + 0.25) break;
        }
        L.setShade(shade);
        L.setCam({ target: tg, yaw, pitch, dist, fov: 35 });
        L.setDof(0);
      }, { t, shade, dist, leg, yawOffset });
      panels.push({ label: `t${t} ${part} · ${shade}`, image: await page.screenshot({ encoding: 'base64', type: 'jpeg', quality: 92 }) });
    }
  }
  await page.evaluate(() => window.__lab.setShade('normal'));
  const n = times.length, PW = 640, PH = 427;
  const sheet = await browser.newPage();
  const data = await sheet.evaluate(async (panels, n, PW, PH) => {
    const c = document.createElement('canvas'); c.width = PW * n; c.height = 32 + PH * Math.ceil(panels.length / n);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0d1410'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.font = '16px monospace'; ctx.fillStyle = '#e8ede6';
    ctx.fillText('SERPENT LAB · PHENACODUS · head and proportions', 12, 22);
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i], img = new Image(); img.src = `data:image/jpeg;base64,${p.image}`; await img.decode();
      const x = (i % n) * PW, y = 32 + Math.floor(i / n) * PH;
      ctx.drawImage(img, x, y, PW, PH);
      ctx.fillStyle = '#0d1410d9'; ctx.fillRect(x + 6, y + 6, 260, 24);
      ctx.fillStyle = '#e8ede6'; ctx.fillText(p.label, x + 12, y + 23);
    }
    return c.toDataURL('image/jpeg', 0.92).split(',')[1];
  }, panels, n, PW, PH);
  fs.writeFileSync(out, Buffer.from(data, 'base64'));
  console.log(out, errors.length ? `ERRORS ${errors.length}: ${errors.slice(0, 3).join(' | ')}` : '0 errors');
  if (errors.length) process.exitCode = 1;
} finally {
  await browser.close();
}
