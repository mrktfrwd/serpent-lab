/**
 * Walk / constriction feet from outside the body, in PBR and clay, against the production preview.
 * node tools/probe_croc_feet.mjs [out.jpg]  (optional URL / CHROME overrides)
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const out = process.argv[2] ?? 'artifacts/lab/croc_feet_v1.jpg';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME,
  channel: process.env.CHROME ? undefined : 'chrome',
  headless: true,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 800, height: 450 },
});
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load' });
  await page.waitForFunction('window.__lab?.ready', { timeout: 60000 });
  const panels = [];
  for (const shade of ['pbr', 'clay']) {
    for (const [label, scenario, time, leg] of [
      ['Forefoot / high walk', 'ambush_hunt', 1.2, 0],
      ['Hindfoot / high walk', 'ambush_hunt', 1.2, 2],
      ['Forefoot / constriction', 'prey_constriction', 2, 0],
    ]) {
      await page.evaluate(({ scenario, time, leg, shade }) => {
        const L = window.__lab, b = window.__serpent.prey.body;
        L.scenario(scenario);
        L.simOnly(time); L.play(1 / 60);
        const l = b.legs[leg], f = l.foot;
        // The old probes looked inward from inside the torso. Look back toward the foot from its outer side.
        const yaw = Math.atan2(f.x - l.socket.x, f.z - l.socket.z);
        L.setShade(shade);
        L.setCam({ target: [f.x, f.y + 0.12, f.z], yaw, pitch: 0.55, dist: 1, fov: 40 });
        L.setDof(0);
      }, { scenario, time, leg, shade });
      panels.push({ label: `${label} · ${shade}`, image: await page.screenshot({ encoding: 'base64', type: 'jpeg', quality: 94 }) });
    }
  }
  const sheet = await browser.newPage();
  const data = await sheet.evaluate(async (panels) => {
    const c = document.createElement('canvas'); c.width = 2400; c.height = 960;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0d1410'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.font = '18px monospace'; ctx.fillStyle = '#e8ede6';
    ctx.fillText('SERPENT LAB · CROCODILE FEET · WALK + CONSTRICTION', 16, 27);
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i], img = new Image(); img.src = `data:image/jpeg;base64,${p.image}`; await img.decode();
      const x = i % 3 * 800, y = 40 + Math.floor(i / 3) * 460;
      ctx.drawImage(img, x, y, 800, 450);
      ctx.fillStyle = '#0d1410d9'; ctx.fillRect(x + 8, y + 8, 420, 28);
      ctx.fillStyle = '#e8ede6'; ctx.fillText(p.label, x + 16, y + 29);
    }
    return c.toDataURL('image/jpeg', 0.94).split(',')[1];
  }, panels);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.from(data, 'base64'));
  console.log(`Wrote ${out}`);
  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  await browser.close();
}
