/** Walk-mode real input path (no ?test: live rAF loop, real key / mouse / wheel events): node tools/probe_walk_input.mjs */
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
fs.mkdirSync('artifacts/probe/walk', { recursive: true });
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal','--ignore-gpu-blocklist','--window-size=1600,900'], defaultViewport: { width: 1600, height: 900 } });
try {
const p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'getGamepads', { value: () => [] }));
await p.goto(process.env.URL ?? 'http://localhost:4210/', { waitUntil: 'load', timeout: 120000 });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
await new Promise(r => setTimeout(r, 800));
await p.screenshot({ path: 'artifacts/probe/walk/ui_orbit.jpg', type: 'jpeg', quality: 85 });
await p.click('#hud-menu');
await p.click('[data-sec=walk]');
await p.click('[data-act=walk]');
await new Promise(r => setTimeout(r, 300));
const s0 = await p.evaluate(() => window.__lab.walkState());
await p.screenshot({ path: 'artifacts/probe/walk/ui_walk_enter.jpg', type: 'jpeg', quality: 85 });
await p.keyboard.down('KeyW'); await new Promise(r => setTimeout(r, 2000)); await p.keyboard.up('KeyW');
const s1 = await p.evaluate(() => window.__lab.walkState());
// Send real mouse movement through the canvas look handler.
await p.mouse.move(800, 450); await p.mouse.down(); await p.mouse.move(600, 430, { steps: 10 }); await p.mouse.up();
const s2 = await p.evaluate(() => window.__lab.walkState());
await p.keyboard.down('ShiftLeft'); await p.keyboard.down('KeyD'); await new Promise(r => setTimeout(r, 1200)); await p.keyboard.up('KeyD'); await p.keyboard.up('ShiftLeft');
const s3 = await p.evaluate(() => window.__lab.walkState());
await p.mouse.wheel({ deltaY: -400 });
await new Promise(r => setTimeout(r, 200));
const s4 = await p.evaluate(() => window.__lab.walkState());
await p.screenshot({ path: 'artifacts/probe/walk/ui_walk_after.jpg', type: 'jpeg', quality: 85 });
await p.keyboard.press('KeyV');
await new Promise(r => setTimeout(r, 300));
await p.screenshot({ path: 'artifacts/probe/walk/ui_back_orbit.jpg', type: 'jpeg', quality: 85 });
const walking = await p.evaluate(() => document.getElementById('lab-ui').classList.contains('walking'));
console.log(JSON.stringify({ s0: s0.feet, s1: [s1.feet, s1.speed], s2yaw: [s0.yaw, s2.yaw, s2.pitch], s3: s3.feet, fov: [s3.fov, s4.fov], walkingAfterV: walking, errs }));
assert.ok(Math.hypot(...s1.feet.map((v, i) => v - s0.feet[i])) > 0.2, 'W moves the walker');
assert.ok(Math.abs(s2.yaw - s0.yaw) > 0.1, 'Mouse drag turns the walker');
assert.ok(s4.fov < s3.fov, 'Wheel zoom changes the lens');
assert.equal(walking, false, 'V returns to orbit');

// Exercise the shipped settings form and reload the page to check saved preferences.
await p.keyboard.press('KeyV');
await p.keyboard.press('KeyP');
await p.click('[data-sec=settings]');
for (const [id, value] of [['s-sens', '1.35'], ['s-bob', '0'], ['s-fov', '42']]) {
  await p.$eval(`#${id}`, (el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); }, value);
}
await p.click('#s-inv');
assert.equal((await p.evaluate(() => window.__lab.walkState())).fov, 42, 'Lens setting reaches the live camera');
await p.screenshot({ path: 'artifacts/probe/walk/ui_settings.jpg', type: 'jpeg', quality: 90 });
await p.reload({ waitUntil: 'load', timeout: 120000 });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
await p.click('#hud-menu');
await p.click('[data-sec=settings]');
const settings = await p.evaluate(() => ({
  sens: +document.getElementById('s-sens').value,
  bob: +document.getElementById('s-bob').value,
  fov: +document.getElementById('s-fov').value,
  invertY: document.getElementById('s-inv').checked,
}));
assert.deepEqual(settings, { sens: 1.35, bob: 0, fov: 42, invertY: true }, 'Walk preferences survive reload');
// Change the preferred lens from orbit, then enter Walk through the menu.
await p.focus('#s-fov');
await p.keyboard.press('ArrowRight');
await p.click('[data-sec=walk]');
await p.click('[data-act=walk]');
await p.waitForFunction(() => window.__lab.quality().walk && window.__lab.quality().fov === 43);
assert.deepEqual(errs, [], 'No console or WebGL errors');
console.log('PASS live keyboard / mouse / wheel / walk toggle / settings persistence', JSON.stringify(settings));
} finally {
await b.close();
}
