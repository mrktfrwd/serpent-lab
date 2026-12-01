// Pause menu / HUD check (pass 3 items 6 + 8): keyboard + gamepad navigation, sections, every Lab tools control
// (the old left rail / telemetry / timeline, item 8) exists and works, overlay, no console errors, screenshots.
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
  railVisible: !!document.querySelector('.lab-rail'),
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
// help reachable
await page.keyboard.press('KeyP');
await page.evaluate(() => document.querySelector('[data-sec=help]').click());
await new Promise((r) => setTimeout(r, 350));
await page.screenshot({ path: `${out}/5_menu_help.jpg`, type: 'jpeg', quality: 85 });
await page.keyboard.press('Escape');
// ---- item 8: the old left rail / telemetry box / timeline bar are gone; every control lives in Lab tools
const gone = await page.evaluate(() => ['.lab-rail', '.lab-bar', '.lab-tel', '.lab-hint', '#btn-walk-exit', '#btn-walk-set', '#walk-set'].filter((q) => document.querySelector(q)));
check('lab/old left rail, telemetry box, timeline bar and walk gear are gone from the DOM', gone.length === 0, gone);
await page.keyboard.press('Backquote'); s = await st();
const tabs = await page.evaluate(() => [...document.querySelectorAll('[data-lt]')].map((b) => b.dataset.lt));
check('lab/` (backquote) opens the pause menu on Lab tools with Shading / Optics / Sim / Telemetry tabs', s.open && s.pane === 'Lab tools' && tabs.join() === 'shading,optics,sim,tel', { ...s, tabs });
const tab = (id) => page.evaluate((i) => document.querySelector(`[data-lt=${i}]`).click(), id);
const click = (id) => page.evaluate((i) => { const b = document.querySelector(`#lb-${i}`); if (!b) return false; b.click(); return true; }, id);
const slide = (id, v) => page.evaluate((i, val) => { const r = document.querySelector(`#lr-${i}`); if (!r) return null; r.value = String(val); r.dispatchEvent(new Event('input', { bubbles: true })); return document.querySelector(`#lo-${i}`).textContent; }, id, v);
const flip = (id) => page.evaluate((i) => { const c = document.querySelector(`#lt-${i}`); if (!c) return null; c.click(); return c.checked; }, id);
const V = () => page.evaluate(() => window.__lab.labVals());
// Shading
await tab('shading');
const shade = [];
for (const k of ['ao', 'clay', 'wire', 'normal']) { const ok = await click(`shade-${k}`); const v = await V(); shade.push([k, ok, v.shade, await page.evaluate((kk) => document.querySelector(`#lb-shade-${kk}`).classList.contains('on'), k)]); }
check('lab/Shading: PBR / AO / Clay / Wire buttons set the shading mode (and light up)', shade.every(([k, ok, m, on]) => ok && m === k && on), shade);
await click('light-studio'); const l1 = (await V()).light; await click('light-forest'); const l2 = (await V()).light;
check('lab/Shading: Forest / Studio lighting', l1 === 'studio' && l2 === 'forest', { l1, l2 });
const w0 = (await V()).water, w1 = await flip('water'), w2 = (await V()).water; await flip('water');
const g0 = (await V()).gizmos, g1 = await flip('gizmo'), g2 = (await V()).gizmos; await flip('gizmo');
check('lab/Shading: river water and gizmo toggles', w2 === !w0 && w1 === w2 && g2 === !g0 && g1 === g2 && (await V()).water === w0 && (await V()).gizmos === g0, { w0, w2, g0, g2 });
await new Promise((r) => setTimeout(r, 250));
await page.screenshot({ path: `${out}/6_lab_shading.jpg`, type: 'jpeg', quality: 85 });
// Optics
await tab('optics');
const opt = {};
for (const [id, val, key] of [['dof', 0.8, 'dof'], ['az', 45, 'az'], ['brk', 0.5, 'brk'], ['mist', 0.03, 'mist'], ['flow', 1.5, 'flow']]) { const o = await slide(id, val); opt[id] = [o, (await V())[key]]; }
check('lab/Optics: DoF, sun azimuth, sun-break, mist and river-flow sliders drive the scene (with readouts)', Object.entries(opt).every(([id, [o, v]]) => o && Math.abs(v - { dof: 0.8, az: 45, brk: 0.5, mist: 0.03, flow: 1.5 }[id]) < 1e-6), opt);
await new Promise((r) => setTimeout(r, 250));
await page.screenshot({ path: `${out}/7_lab_optics.jpg`, type: 'jpeg', quality: 85 });
for (const [id, val] of [['dof', 0.48], ['az', 0], ['brk', 0.92], ['mist', 0.021], ['flow', 1]]) await slide(id, val);
// Sim
await tab('sim');
const sim = {};
await click('spd-025'); sim.speed025 = (await V()).speed; await click('spd-1'); sim.speed1 = (await V()).speed;
let f0 = (await V()).frame; await click('fwd'); sim.fwd = (await V()).frame - f0;
f0 = (await V()).frame; await click('back'); sim.back = (await V()).frame - f0;
await slide('scrub', 3); sim.scrub = +(await V()).t.toFixed(2);
await click('reset'); sim.reset = +(await V()).t.toFixed(2);
await click('beat-strike'); { const v = await V(); sim.beat = [v.scenario, +v.t.toFixed(2)]; }
await click('strike'); sim.strike = await page.evaluate(() => window.__serpent.strikeTimer);
await click('struggle'); sim.struggle = await page.evaluate(() => [window.__serpent.scenario, window.__prey.struggleTimer]);
await click('skull'); sim.skull = (await V()).preset;
sim.jawOut = await slide('jaw', 0.5); sim.jaw = (await V()).jaw; await slide('jaw', 0);
sim.clock = await page.evaluate(() => document.querySelector('#lv-clock')?.textContent ?? '');
const pl0 = await page.evaluate(() => document.querySelector('#lb-play').firstChild.textContent);
await click('play'); const pl1 = await page.evaluate(() => document.querySelector('#lb-play').firstChild.textContent);
await new Promise((r) => setTimeout(r, 250));
await page.screenshot({ path: `${out}/8_lab_sim.jpg`, type: 'jpeg', quality: 85 });
await page.keyboard.press('Escape'); sim.pausedAfter = (await V()).paused;
await page.keyboard.press('Backquote'); await tab('sim'); await click('play'); await page.keyboard.press('Escape'); sim.playingAfter = !(await V()).paused;
check('lab/Sim: speed 0.25× / 1×, ±1 frame, timeline scrub, reset, hunt beat, strike, prey struggle, skull close-up, jaw slider, clock',
  sim.speed025 === 0.25 && sim.speed1 === 1 && sim.fwd === 1 && sim.back === -1 && Math.abs(sim.scrub - 3) < 0.05 && sim.reset < 0.05
  && sim.beat[0] === 'ambush_hunt' && Math.abs(sim.beat[1] - 5) < 0.05 && sim.strike > 0 && sim.struggle[0] === 'prey_constriction' && sim.struggle[1] > 0
  && sim.skull === 'C1_macro' && Math.abs(sim.jaw - 0.5) < 1e-6 && /^t=/.test(sim.clock), sim);
check('lab/Sim: Play / Pause sets what Resume goes back to', pl0 !== pl1 && sim.pausedAfter === true && sim.playingAfter === true, { pl0, pl1, pausedAfter: sim.pausedAfter, playingAfter: sim.playingAfter });
// Telemetry
await page.keyboard.press('Backquote'); await tab('tel');
await new Promise((r) => setTimeout(r, 300));
const reads = await page.evaluate(() => Object.fromEntries(['perf', 'sc', 'seg', 'pen', 'wet', 'roam'].map((k) => [k, document.querySelector(`#lv-${k}`)?.textContent ?? null])));
check('lab/Telemetry: perf, scenario, stretch, penetration, wet/squeeze and free-roam readouts are live', Object.values(reads).every((v) => v && v.length > 1) && /ms/.test(reads.perf), reads);
await click('copycam'); const toast1 = await page.evaluate(() => document.querySelector('#hud-toast').textContent);
await click('png'); const toast2 = await page.evaluate(() => document.querySelector('#hud-toast').textContent);
const cam = await page.evaluate(() => JSON.parse(window.__lab.copyCam()));
check('lab/Telemetry: Copy camera (orbit JSON) and Save PNG', /Camera copied/.test(toast1) && /Saved .*\.png/.test(toast2) && Array.isArray(cam.target) && typeof cam.yaw === 'number', { toast1, toast2, cam });
await new Promise((r) => setTimeout(r, 250));
await page.screenshot({ path: `${out}/9_lab_telemetry.jpg`, type: 'jpeg', quality: 85 });
const ov1 = await flip('overlay');
await page.keyboard.press('Backquote'); s = await st();
await page.evaluate(() => { for (let i = 0; i < 20; i++) window.__lab.walkStep(1 / 60); });
await new Promise((r) => setTimeout(r, 600));
const ov = await page.evaluate(() => { const e = document.querySelector('#hud-tel'); return { shown: getComputedStyle(e).display !== 'none' && e.classList.contains('show'), rows: e.querySelectorAll('div').length, text: e.textContent.slice(0, 120) }; });
check('lab/compact telemetry overlay shows in play when toggled on; ` closes Lab tools', ov1 === true && !s.open && ov.shown && ov.rows >= 3, { ...ov, closed: !s.open });
await page.screenshot({ path: `${out}/10_overlay_play.jpg`, type: 'jpeg', quality: 85 });
await page.keyboard.press('Backquote'); await tab('tel'); await flip('overlay'); await page.keyboard.press('Escape');
const ovOff = await page.evaluate(() => !document.querySelector('#hud-tel').classList.contains('show'));
check('lab/overlay off again', ovOff, { ovOff });
await page.evaluate(() => window.__lab.scenario('bough_coil', true));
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
await page.screenshot({ path: `${out}/11_menu_over_walk.jpg`, type: 'jpeg', quality: 85 });
check('menu/no console errors or warnings', logs.length === 0, logs.slice(0, 5));
await browser.close();
console.log(fails ? `FAILED (${fails})` : 'ALL PASS');
if (fails) process.exit(1);
