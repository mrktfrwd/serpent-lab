/**
 * Titanoboa head-body join and scale detail close-ups: node tools/probe_snake_join.mjs [out.jpg]
 * Rows: PBR, clay. Columns: side of the neck join, three-quarter from behind, scales at 0.5 m mid-body.
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
const out = process.argv[2] ?? 'artifacts/probe/snake_join.jpg';
fs.mkdirSync(path.dirname(out), { recursive: true });
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, protocolTimeout: 600000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const errors = [];
try {
const p = await b.newPage(); await p.setViewport({ width: 960, height: 640 });
p.on('pageerror', (e) => errors.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await p.goto(`${process.env.URL ?? 'http://localhost:4210/'}?test&clean=1`, { waitUntil: 'load' });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
const panels = [];
for (const shade of ['normal', 'clay']) {
  for (const [name, joint, yawOff, pitch, dist] of [['join_side', 2, 1.57, 0.15, 0.75], ['join_back', 3, 2.5, 0.35, 0.8], ['scales', 28, 1.4, 0.3, 0.5]]) {
    await p.evaluate((shade, joint, yawOff, pitch, dist) => {
      const L = window.__lab, S = window.__serpent; L.walk(false); L.scenario('macro_anatomy', false); L.simOnly(2); L.setShade(shade);
      const a = S.pos[joint], f = S.fwd[joint];
      L.setCam({ target: [a.x, a.y, a.z], yaw: Math.atan2(f.x, f.z) + yawOff, pitch, dist, fov: 40 }); L.setDof(0); L.play(1 / 60);
    }, shade, joint, yawOff, pitch, dist);
    panels.push({ label: `${shade === 'normal' ? 'PBR' : 'Clay'} · ${name.replaceAll('_', ' ')}`, image: await p.screenshot({ encoding: 'base64', type: 'jpeg', quality: 92 }) });
  }
}
await p.evaluate(() => window.__lab.setShade('normal'));
const sheet = await b.newPage();
const data = await sheet.evaluate(async (panels) => {
  const c = document.createElement('canvas'); c.width = 1920; c.height = 886;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0d1410'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.font = '16px monospace'; ctx.fillStyle = '#e8ede6';
  ctx.fillText('SERPENT LAB · TITANOBOA · neck join and scales at 0.5 m', 12, 22);
  for (let i = 0; i < panels.length; i++) {
    const panel = panels[i], img = new Image();
    img.src = `data:image/jpeg;base64,${panel.image}`; await img.decode();
    const x = (i % 3) * 640, y = 32 + Math.floor(i / 3) * 427;
    ctx.drawImage(img, x, y, 640, 427);
    ctx.fillStyle = '#0d1410d9'; ctx.fillRect(x + 6, y + 6, 250, 24);
    ctx.fillStyle = '#e8ede6'; ctx.fillText(panel.label, x + 12, y + 23);
  }
  return c.toDataURL('image/jpeg', 0.92).split(',')[1];
}, panels);
fs.writeFileSync(out, Buffer.from(data, 'base64'));
console.log(out, errors.length ? `ERRORS ${errors.length}: ${errors.slice(0, 3).join(' | ')}` : '0 errors');
if (errors.length) process.exitCode = 1;
} finally {
await b.close();
}
