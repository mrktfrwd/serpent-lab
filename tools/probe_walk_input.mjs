/** Walk-mode real input path (no ?test: live rAF loop, real key / mouse / wheel events): node tools/probe_walk_input.mjs */
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal','--ignore-gpu-blocklist','--window-size=1600,900'], defaultViewport: { width: 1600, height: 900 } });
const p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('http://localhost:4210/', { waitUntil: 'load', timeout: 120000 });
await p.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
await new Promise(r => setTimeout(r, 800));
await p.screenshot({ path: 'artifacts/probe/walk/ui_orbit.jpg', type: 'jpeg', quality: 85 });
await p.click('#btn-walk');
await new Promise(r => setTimeout(r, 300));
const s0 = await p.evaluate(() => window.__lab.walkState());
await p.screenshot({ path: 'artifacts/probe/walk/ui_walk_enter.jpg', type: 'jpeg', quality: 85 });
await p.keyboard.down('KeyW'); await new Promise(r => setTimeout(r, 2000)); await p.keyboard.up('KeyW');
const s1 = await p.evaluate(() => window.__lab.walkState());
// drag-look (no pointer lock in headless)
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
await b.close();
