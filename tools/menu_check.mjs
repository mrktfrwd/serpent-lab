// Pause menu / HUD check (pass 3 item 6): keyboard + gamepad navigation, sections, no console errors, screenshots.
// node tools/menu_check.mjs [outDir]   (preview on :4210)
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
const BASE = process.env.URL ?? 'http://localhost:4210/';
const out = process.argv[2] ?? 'artifacts/probe/menu';
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist'], defaultViewport: { width: 1600, height: 900 } });
const page = await browser.newPage();
// a fake standard gamepad the test can press
await page.evaluateOnNewDocument(() => {
  const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  window.__pad = pad;
  Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
});
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await page.goto(`${BASE}?test`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });
const res = {};
let fails = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail ?? '')}`); if (!ok) fails++; };
const st = () => page.evaluate(() => ({
  open: document.querySelector('.pm')?.classList.contains('open') ?? false,
  focus: document.activeElement?.textContent?.trim().slice(0, 40) ?? '',
  pane: document.querySelector('#pm-pane h2')?.textContent ?? '',
  railVisible: getComputedStyle(document.querySelector('.lab-rail')).display !== 'none',
  hud: !!document.querySelector('.hud-menu') && getComputedStyle(document.querySelector('.hud-menu')).display !== 'none',
}));
await new Promise((r) => setTimeout(r, 350));
await page.screenshot({ path: `${out}/1_hud_play.jpg`, type: 'jpeg', quality: 85 });
let s = await st();
check('menu/in-play HUD is minimal (Menu pill, no left rail)', s.hud && !s.railVisible && !s.open, s);
await page.keyboard.press('KeyP'); s = await st();
check('menu/P opens the pause menu, focus on Resume', s.open && /Resume/.test(s.focus), s);
await new Promise((r) => setTimeout(r, 350));
await page.screenshot({ path: `${out}/2_menu_scenarios.jpg`, type: 'jpeg', quality: 85 });
// arrow down to Settings (Resume -> Scenarios -> Walk -> Settings) and open it with Enter
for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
s = await st(); const onSettings = /Settings/.test(s.focus);
await page.keyboard.press('Enter'); s = await st();
check('menu/keyboard: arrows move focus, Enter opens Settings', onSettings && s.pane === 'Settings', s);
await new Promise((r) => setTimeout(r, 350));
await page.screenshot({ path: `${out}/3_menu_settings.jpg`, type: 'jpeg', quality: 85 });
// quality low -> medium -> high round trip through the buttons
const q = await page.evaluate(async () => {
  const L = window.__lab; const r = [];
  for (const k of ['low', 'medium', 'high']) { document.querySelector(`[data-q=${k}]`).click(); r.push([k, L.quality().scale, L.quality().ao]); }
  return r;
});
check('menu/quality presets apply (render scale + AO)', q[0][1] < 0.7 && q[0][2] === 0 && q[2][1] === 1 && q[2][2] > 0.9, q);
await page.keyboard.press('Escape'); s = await st();
check('menu/Esc resumes (menu closed)', !s.open, s);
// gamepad: Start opens, D-pad down + A picks a section, B backs out, Start closes
const pad = async (btn) => { await page.evaluate((b) => { window.__pad.buttons[b].pressed = true; window.__lab.walkStep(1 / 60); window.__pad.buttons[b].pressed = false; window.__lab.walkStep(1 / 60); }, btn); };
await pad(9); s = await st(); const gpOpen = s.open;
await pad(13); await pad(13); await pad(0); s = await st();
check('menu/gamepad: Start opens, D-pad + A selects Walk / Explore', gpOpen && s.pane === 'Walk / Explore', s);
await new Promise((r) => setTimeout(r, 350));
await page.screenshot({ path: `${out}/4_menu_walk.jpg`, type: 'jpeg', quality: 85 });
await pad(9); s = await st();
check('menu/gamepad: Start closes', !s.open, s);
// help + lab tools reachable
await page.keyboard.press('KeyP');
await page.evaluate(() => document.querySelector('[data-sec=help]').click());
await new Promise((r) => setTimeout(r, 350));
await page.screenshot({ path: `${out}/5_menu_help.jpg`, type: 'jpeg', quality: 85 });
await page.evaluate(() => document.querySelector('[data-sec=lab]').click());
await page.evaluate(() => document.querySelector('[data-act=lab]').click());
s = await st();
check('menu/Lab tools opens the studio rail', s.railVisible && !s.open, s);
await new Promise((r) => setTimeout(r, 350));
await page.screenshot({ path: `${out}/6_lab_tools.jpg`, type: 'jpeg', quality: 85 });
await page.keyboard.press('Backquote'); s = await st();
check('menu/` toggles lab tools off again', !s.railVisible, s);
// walking: the menu opens over walk mode and the walker does not move while it is open
const w = await page.evaluate(async () => {
  const L = window.__lab; L.walk(true, { x: -9.2, z: 8.8, yaw: 0 }); L.walkStep(0.2);
  document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true }));
  const a = L.walkState().feet;
  document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
  L.walkStep(0.5);
  const b = L.walkState().feet;
  const open = document.querySelector('.pm').classList.contains('open');
  const pane = document.querySelector('#pm-pane h2')?.textContent;
  document.body.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }));
  return { open, pane, moved: Math.hypot(b[0] - a[0], b[2] - a[2]) };
});
check('menu/in walk mode: opens on the Walk pane, W does nothing underneath', w.open && w.pane === 'Walk / Explore' && w.moved < 0.01, w);
await new Promise((r) => setTimeout(r, 350));
await page.screenshot({ path: `${out}/7_menu_over_walk.jpg`, type: 'jpeg', quality: 85 });
check('menu/no console errors or warnings', logs.length === 0, logs.slice(0, 5));
await browser.close();
console.log(fails ? `FAILED (${fails})` : 'ALL PASS');
if (fails) process.exit(1);
