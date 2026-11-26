/**
 * SERPENT LAB — AAA Headless Metal GPU Diagnostic Contact-Sheet Generator (All 7 Scenarios)
 * Usage: node tools/lab_sheet.mjs [m4_aaa|m3_final|ui_snap|ui_e1|ui_hunt] [out.jpg]
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [, , preset = 'm4_aaa', outPath = `artifacts/lab/${preset}.jpg`] = process.argv;
mkdirSync(dirname(outPath), { recursive: true });
const BASE = process.env.URL ?? 'http://localhost:4210/';
const W = 800, H = 450;

const PRESETS = {
  m4_aaa: [
    { label: '01 · Hunt 1/4: Stalk (Croc Hauls Onto Mud Bank)', scenario: 'ambush_hunt', cam: { target: [-4.6, 0.7, 5.1], yaw: 0.28, pitch: 0.24, dist: 6.4, fov: 48 }, play: 1.8 },
    { label: '02 · Hunt 2/4: Ambush Strike + Mud Splash Burst', scenario: 'ambush_hunt', cam: { target: [-5.5, 0.75, 4.4], yaw: 0.20, pitch: 0.20, dist: 4.8, fov: 46 }, play: 3.75 },
    { label: '03 · Hunt 3/4: Live Dynamic Multi-Coil Wrap', scenario: 'ambush_hunt', cam: { target: [-5.6, 0.75, 4.3], yaw: 0.16, pitch: 0.22, dist: 4.1, fov: 44 }, play: 6.8 },
    { label: '04 · Hunt 4/4: Reactive Peristaltic Constriction', scenario: 'ambush_hunt', cam: { target: [-5.65, 0.75, 4.35], yaw: 0.12, pitch: 0.22, dist: 3.75, fov: 44 }, play: 9.8 },
    { label: '05 · C1 Macro Skull v2: Cranial Shields & Droplets', scenario: 'macro_anatomy', headCam: [1.18, 0.08, 1.12, 34], jaw: 0, play: 0.35 },
    { label: '06 · C1 Kinetic Jaw Gape + Eyelid Rim & Fangs', scenario: 'macro_anatomy', headCam: [0.85, 0.06, 1.10, 36], jaw: 0.68, play: 0.25 },
    { label: '07 · B1 Hero Bough Coil, Epiphytes & Ambush S-Neck', scenario: 'bough_coil', preset: 'B1_bough', jaw: 0, play: 0.6 },
    { label: '08 · B1 Kinetic River Ambush Strike Lunge', scenario: 'bough_coil', preset: 'B1_bough', strike: true, play: 0.38 },
    { label: '09 · D1 River Swim, Boulder Haul & Chin Drips', scenario: 'river_emergence', preset: 'D1_emerge', play: 1.0 },
    { label: '10 · D1 Tea-Amber Shallow Tail Refraction & V-Wake', scenario: 'river_emergence', cam: { target: [0.2, 0.0, 5.2], yaw: -0.18, pitch: 0.42, dist: 7.4, fov: 48 }, play: 0.4 },
    { label: '11 · Root Slalom: Anisotropic Slither + Wet Mud Trail', scenario: 'root_slalom', cam: { target: [-3.2, 0.3, 5.2], yaw: 0.45, pitch: 0.34, dist: 8.4, fov: 48 }, play: 3.8 },
    { label: '12 · Tree Climb t=6s: Concertina Trunk -> Bough Wrap', scenario: 'tree_climb', cam: { target: [-1.4, 2.8, -1.4], yaw: 0.14, pitch: 0.04, dist: 9.8, fov: 50 }, play: 6.0 },
  ],
};

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  protocolTimeout: 300000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist', `--window-size=${preset.startsWith('ui_') ? 1600 : W},${preset.startsWith('ui_') ? 900 : H}`],
  defaultViewport: { width: preset.startsWith('ui_') ? 1600 : W, height: preset.startsWith('ui_') ? 900 : H },
});
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push('error: ' + m.text().slice(0, 350)); });
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));

if (preset.startsWith('ui_')) {
  await page.goto(`${BASE}?test`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });
  await page.evaluate((p) => {
    const L = window.__lab;
    if (p === 'ui_hunt') { L.scenario('ambush_hunt', true); L.play(3.75); }
    else if (p === 'ui_e1') { L.scenario('prey_constriction', true); L.triggerStruggle(); L.play(0.8); }
    else { L.scenario('bough_coil', true); L.play(0.8); }
  }, preset);
  await page.screenshot({ path: outPath, type: 'jpeg', quality: 92 });
  console.log(`Wrote UI snapshot -> ${outPath}`);
  if (logs.length) { console.error(logs.join('\n')); process.exitCode = 1; }
  await browser.close();
  process.exit();
}

const shots = PRESETS[preset];
if (!shots) { console.error(`Unknown preset: ${preset}`); process.exit(1); }

await page.goto(`${BASE}?test&clean=1`, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 60000 });

const panels = [];
for (const s of shots) {
  const st = await page.evaluate((step) => {
    const L = window.__lab;
    if (step.scenario) L.scenario(step.scenario, false);
    if (step.shade !== undefined) L.setShade(step.shade);
    if (step.light !== undefined) L.setLight(step.light);
    if (step.water !== undefined) L.setWater(step.water);
    if (step.gizmos !== undefined) L.setGizmos(step.gizmos);
    if (step.sun) L.setSun(step.sun[0], step.sun[1]); else L.setSun(0, 0.92);
    if (step.jaw !== undefined) L.setJaw(step.jaw);
    if (step.strike) L.triggerStrike();
    if (step.struggle) L.triggerStruggle();
    L.play(step.play ?? 0.25);
    if (step.preset) L.preset(step.preset);
    if (step.cam) L.setCam(step.cam);
    if (step.headCam) L.focusHead(...step.headCam);
    return L.state();
  }, s);
  const b64 = await page.screenshot({ encoding: 'base64', type: 'jpeg', quality: 90 });
  panels.push({ label: s.label, st, dataUrl: `data:image/jpeg;base64,${b64}` });
  console.log(`${s.label.padEnd(54)} | seg=${st.maxSegRatio.toFixed(3)}x pen=${st.maxSelfPen.toFixed(3)}/${st.maxBarkPen.toFixed(3)}/${st.maxPreyPen.toFixed(3)}`);
}

const cols = 4, rows = Math.ceil(panels.length / cols), pw = 600, ph = 338, header = 42;
const sp = await browser.newPage();
await sp.setViewport({ width: cols * pw, height: header + rows * ph });
const b64 = await sp.evaluate(async ({ panels, cols, rows, pw, ph, header, preset }) => {
  const cv = document.createElement('canvas');
  cv.width = cols * pw; cv.height = header + rows * ph;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#090e0b'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = '#e8ede6'; ctx.font = 'bold 16px Menlo, monospace';
  ctx.fillText(`SERPENT LAB  ·  ${preset.toUpperCase()}`, 14, 27);
  ctx.fillStyle = '#8fa396'; ctx.font = '12px Menlo, monospace';
  ctx.fillText('AAA Pass: Ambush Hunt, Cranial Shields, Mud Trails & Splashes', cv.width - 490, 27);
  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    const img = new Image(); img.src = p.dataUrl; await img.decode();
    const cx = (i % cols) * pw, cy = header + Math.floor(i / cols) * ph;
    ctx.drawImage(img, cx, cy, pw, ph);
    ctx.strokeStyle = 'rgba(232,237,230,0.18)'; ctx.strokeRect(cx + 0.5, cy + 0.5, pw - 1, ph - 1);
    ctx.fillStyle = 'rgba(6,10,8,0.82)'; ctx.fillRect(cx + 6, cy + 6, pw - 12, 22);
    ctx.fillStyle = '#e8ede6'; ctx.font = 'bold 11px Menlo, monospace';
    ctx.fillText(p.label, cx + 12, cy + 21);
    const ok = p.st.maxSegRatio <= 1.04 && p.st.maxSelfPen < 0.04 && p.st.maxBarkPen < 0.04 && p.st.maxPreyPen < 0.04;
    ctx.fillStyle = ok ? '#9cc9a8' : '#ff8877';
    ctx.font = '10px Menlo, monospace';
    const meta = `seg ${p.st.maxSegRatio.toFixed(3)}x · pen ${p.st.maxSelfPen.toFixed(2)}/${p.st.maxBarkPen.toFixed(2)}/${p.st.maxPreyPen.toFixed(2)}`;
    ctx.fillText(meta, cx + pw - ctx.measureText(meta).width - 12, cy + 21);
  }
  return cv.toDataURL('image/jpeg', 0.92).split(',')[1];
}, { panels, cols, rows, pw, ph, header, preset });

writeFileSync(outPath, Buffer.from(b64, 'base64'));
console.log(`\nWrote ${outPath} (${panels.length} panels)`);
if (logs.length) { console.error('CONSOLE ERRORS:\n' + logs.join('\n')); process.exitCode = 1; }
await browser.close();
